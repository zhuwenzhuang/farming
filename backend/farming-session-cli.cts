'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { FarmingSessionStore } from './farming-session-store.cjs';
import { settingsFile } from './storage-layout.cjs';
import { getProviderAdapter } from './provider-adapters.cjs';
import { manageSessionTags } from './session-curation-service.cjs';
import { exactCurationSessionExists } from './session-curation-inventory.cjs';
import { encodeProviderSessionKey, decodeProviderSessionKey } from '../shared/provider-session-identity.js';
import { normalizeSessionTags, normalizeSessionNote, parseSessionDisplayPatch, sessionCuration, type SessionDisplayPatch } from '../shared/session-curation.js';
import {
  listAgentSessions,
  normalizeProvider,
  isSafeSessionId,
  type AgentProvider,
  type AgentSession,
} from './agent-session-history.cjs';
import { bearerAuthorizationHeader } from './auth.cjs';
import {
  addRemote,
  loadRemotes,
  removeRemote,
  resolveRemote,
  setDefaultRemote,
  type ResolvedFarmingRemote,
} from './farming-remote-store.cjs';
import {
  TRANSFER_CHUNK_SIZE_BYTES,
  canonicalizeTargetWorkspace,
  defaultProviderHomePath,
  describeTransferFiles,
  isAllowedTransferArtifactRole,
  isSafeTransferSessionId,
  locateTransferSource,
  normalizeTransferProvider,
  probeGitWorkspaceHint,
  sha256File,
  sha256FilePrefix,
  type LocatedTransferSource,
  type TransferArtifactRole,
  type TransferProvider,
  type TransferSourceManifest,
} from './session-transfer-adapters.cjs';
import {
  SessionTransferStore,
  type FileTransferPlan,
  type PullNegotiateFileHint,
  type PullNegotiateResponse,
  type PushCommitResponse,
  type PushNegotiateResponse,
} from './session-transfer-store.cjs';
import {
  analyzeSessionFileParticipation,
  type ArchivePushCommitResponse,
  type ArchivePushNegotiateResponse,
} from './session-archive-store.cjs';
import type {
  ArchiveParticipation,
  SessionArchiveDetailResponse,
  SessionArchiveListResponse,
  SessionArchiveRecord,
} from '../shared/session-archive.js';

const TRANSFER_PROVIDERS: readonly TransferProvider[] = ['codex', 'agy', 'claude', 'opencode'];

export interface SessionCliContext {
  defaultConfigDir: () => string;
  readLocalServer?: (configDir: string) => { baseUrl: string; token: string } | null;
}

interface ParsedCliArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  const booleanFlags = new Set(['default', 'fork', 'force', 'share', 'json', 'help', 'h', 'has-note', 'curated', 'clear-note', 'clear', 'dry-run']);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        const key = arg.slice(2, eq);
        flags.set(key, ['tag', 'add', 'remove', 'set'].includes(key) && flags.has(key) ? `${strFlag(flags, key)},${arg.slice(eq + 1)}` : arg.slice(eq + 1));
      } else {
        const key = arg.slice(2);
        if (booleanFlags.has(key)) {
          flags.set(key, true);
        } else {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith('--')) {
            flags.set(key, true);
          } else {
            flags.set(key, ['tag', 'add', 'remove', 'set'].includes(key) && flags.has(key) ? `${strFlag(flags, key)},${next}` : next);
            i += 1;
          }
        }
      }
      continue;
    }
    if (arg === '-h') {
      flags.set('help', true);
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

function strFlag(flags: Map<string, string | boolean>, key: string): string {
  const val = flags.get(key);
  return typeof val === 'string' ? val.trim() : '';
}

function boolFlag(flags: Map<string, string | boolean>, key: string): boolean {
  return flags.get(key) === true;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseDurationMs(raw: string): number {
  const trimmed = String(raw || '').trim().toLowerCase();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(m|min|h|hr|d|w)$/);
  if (!match) {
    throw new Error(`Invalid duration "${raw}". Examples: 6h, 7d, 14d, 2w.`);
  }
  const value = Number(match[1]);
  const unit = match[2];
  const factor = unit === 'm' || unit === 'min'
    ? 60_000
    : unit === 'h' || unit === 'hr'
      ? 3_600_000
      : unit === 'd'
        ? 86_400_000
        : 604_800_000;
  return Math.round(value * factor);
}

function authHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  const authorization = token
    ? (token.startsWith('ada_') || token.startsWith('Bearer ') ? (token.startsWith('Bearer ') ? token : `Bearer ${token}`) : bearerAuthorizationHeader(token))
    : '';
  return {
    ...(authorization ? { Authorization: authorization } : {}),
    ...extra,
  };
}

async function apiJson<T>(
  remote: ResolvedFarmingRemote,
  apiPath: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const url = `${remote.baseUrl}${apiPath}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    method: options.method || 'GET',
    headers: authHeaders(
      remote.token,
      options.body !== undefined ? { 'Content-Type': 'application/json' } : {},
    ),
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? JSON.parse(text) as Record<string, unknown> : {};
  } catch {
    // non-json response
  }
  if (!res.ok) {
    const errMsg = typeof parsed.error === 'string' && parsed.error
      ? parsed.error
      : `HTTP ${res.status} ${res.statusText}`;
    const reason = typeof parsed.reason === 'string' && parsed.reason ? ` [${parsed.reason}]` : '';
    throw new Error(`${errMsg}${reason}`);
  }
  return parsed as T;
}

async function uploadPushBlob(
  remote: ResolvedFarmingRemote,
  operationId: string,
  query: Record<string, string | number>,
  rawBytes: Buffer,
): Promise<void> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    params.set(k, String(v));
  }
  const gzipped = zlib.gzipSync(rawBytes);
  const url = `${remote.baseUrl}/api/agent-sessions/transfer/${encodeURIComponent(operationId)}/blob?${params.toString()}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: authHeaders(remote.token, {
      'Content-Type': 'application/octet-stream',
      'X-Farming-Content-Encoding': 'gzip',
    }),
    body: new Uint8Array(gzipped),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch { /* ignore */ }
    throw new Error(`Blob upload failed (${query.role}): ${msg}`);
  }
}

async function downloadPullBlob(
  remote: ResolvedFarmingRemote,
  pullId: string,
  query: Record<string, string | number>,
): Promise<{ raw: Buffer; wireBytes: number }> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    params.set(k, String(v));
  }
  const url = `${remote.baseUrl}/api/agent-sessions/transfer/pull/${encodeURIComponent(pullId)}/blob?${params.toString()}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: authHeaders(remote.token),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch { /* ignore */ }
    throw new Error(`Blob download failed (${query.role}): ${msg}`);
  }
  const wire = Buffer.from(await res.arrayBuffer());
  const encoding = (res.headers.get('x-farming-content-encoding') || '').toLowerCase();
  const raw = encoding === 'gzip' ? zlib.gunzipSync(wire) : wire;
  return { raw, wireBytes: wire.length };
}

function inferFromFilePath(filePath: string): {
  provider: TransferProvider;
  sessionId: string;
  providerHomePath: string;
} | null {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return null;
  const base = path.basename(resolved);

  // Agy DB: .../<agyHome>/conversations/<id>.db
  if (base.endsWith('.db') && path.basename(path.dirname(resolved)) === 'conversations') {
    const sid = base.slice(0, -3);
    if (isSafeTransferSessionId(sid)) {
      return { provider: 'agy', sessionId: sid, providerHomePath: path.dirname(path.dirname(resolved)) };
    }
  }
  // Agy brain dir or transcript inside brain/<id>/...
  const brainMatch = resolved.match(/^(.*)[/\\]brain[/\\]([A-Za-z0-9][A-Za-z0-9_-]{0,127})(?:[/\\]|$)/);
  if (brainMatch) {
    return { provider: 'agy', sessionId: brainMatch[2], providerHomePath: brainMatch[1] };
  }
  // Codex rollout: .../<codexHome>/sessions/YYYY/MM/DD/rollout-...-<uuid>.jsonl
  if (base.endsWith('.jsonl')) {
    const codexMatch = base.match(/rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.jsonl$/);
    if (codexMatch) {
      const parts = resolved.split(path.sep);
      const sessIdx = parts.lastIndexOf('sessions');
      const archIdx = parts.lastIndexOf('archived_sessions');
      const rootIdx = sessIdx >= 0 ? sessIdx : archIdx;
      const home = rootIdx > 0 ? parts.slice(0, rootIdx).join(path.sep) : defaultProviderHomePath('codex');
      return { provider: 'codex', sessionId: codexMatch[1], providerHomePath: home };
    }
    // Claude project file: .../<claudeHome>/projects/<encoded-cwd>/<id>.jsonl
    const parentOfParent = path.basename(path.dirname(path.dirname(resolved)));
    if (parentOfParent === 'projects') {
      const sid = base.slice(0, -6);
      if (isSafeTransferSessionId(sid)) {
        return {
          provider: 'claude',
          sessionId: sid,
          providerHomePath: path.dirname(path.dirname(path.dirname(resolved))),
        };
      }
    }
  }
  return null;
}

async function resolveLocalTarget(options: {
  target: string;
  explicitProvider?: string;
  explicitProviderHome?: string;
  tempRoot: string;
  opencodeBin?: string;
}): Promise<LocatedTransferSource> {
  const fromPath = inferFromFilePath(options.target);
  if (fromPath) {
    const provider = (options.explicitProvider ? normalizeTransferProvider(options.explicitProvider) : '') || fromPath.provider;
    const home = options.explicitProviderHome ? path.resolve(options.explicitProviderHome) : fromPath.providerHomePath;
    const located = await locateTransferSource({
      provider,
      sessionId: fromPath.sessionId,
      providerHomePath: home,
      tempRoot: options.tempRoot,
      opencodeBin: options.opencodeBin,
    });
    if (!located) {
      throw new Error(`Could not load ${provider} session ${fromPath.sessionId} from ${home}.`);
    }
    return located;
  }

  const wantedProvider = options.explicitProvider ? normalizeTransferProvider(options.explicitProvider) : '';
  if (options.explicitProvider && !wantedProvider) {
    throw new Error(`Unsupported provider "${options.explicitProvider}". Supported: ${TRANSFER_PROVIDERS.join(', ')}.`);
  }
  const providersToTry: readonly TransferProvider[] = wantedProvider ? [wantedProvider] : TRANSFER_PROVIDERS;
  const targetTrimmed = options.target.trim();

  // 1) Try exact ID match across candidate providers first
  if (isSafeTransferSessionId(targetTrimmed)) {
    const matches: LocatedTransferSource[] = [];
    for (const provider of providersToTry) {
      const home = options.explicitProviderHome ? path.resolve(options.explicitProviderHome) : defaultProviderHomePath(provider);
      const found = await locateTransferSource({
        provider,
        sessionId: targetTrimmed,
        providerHomePath: home,
        tempRoot: options.tempRoot,
        opencodeBin: options.opencodeBin,
      });
      if (found) matches.push(found);
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      for (const m of matches) await m.cleanup();
      throw new Error(
        `Session ID "${targetTrimmed}" matched multiple providers (${matches.map(m => m.provider).join(', ')}). Disambiguate with --provider.`,
      );
    }
  }

  // 2) Prefix match against recent local sessions
  const localSessions = await listLocalTransferableSessions({
    provider: wantedProvider || undefined,
    providerHome: options.explicitProviderHome || undefined,
    limit: 200,
  });
  const prefixMatches = localSessions.filter(s => typeof s.id === 'string' && (s.id === targetTrimmed || s.id.startsWith(targetTrimmed)));
  if (prefixMatches.length === 0) {
    throw new Error(`No local session found matching "${targetTrimmed}". Run \`farming session list\` to inspect available sessions.`);
  }
  if (prefixMatches.length > 1) {
    const summary = prefixMatches.slice(0, 5).map(s => `${s.provider}:${s.id || ''}`).join(', ');
    throw new Error(`Ambiguous session prefix "${targetTrimmed}" matched ${prefixMatches.length} sessions (${summary}). Provide a longer ID or --provider.`);
  }
  const chosen = prefixMatches[0];
  const chosenId = String(chosen.id || '');
  const chosenProvider = normalizeTransferProvider(chosen.provider);
  if (!chosenProvider || !chosenId) {
    throw new Error(`Provider "${chosen.provider}" does not support session transfer yet.`);
  }
  const home = options.explicitProviderHome
    ? path.resolve(options.explicitProviderHome)
    : (chosen.providerHomePath || defaultProviderHomePath(chosenProvider));
  const located = await locateTransferSource({
    provider: chosenProvider,
    sessionId: chosenId,
    providerHomePath: home,
    tempRoot: options.tempRoot,
    opencodeBin: options.opencodeBin,
  });
  if (!located) {
    throw new Error(`Could not locate source files for ${chosenProvider}:${chosenId}.`);
  }
  return located;
}

async function listLocalTransferableSessions(options: {
  provider?: TransferProvider;
  providerHome?: string;
  limit?: number;
}): Promise<AgentSession[]> {
  const providers: AgentProvider[] = options.provider
    ? [options.provider]
    : ['codex', 'agy', 'claude', 'opencode'];
  const listOpts: Record<string, unknown> = {
    providers,
    limit: options.limit || 50,
    providerLimit: options.limit || 50,
  };
  if (options.provider && options.providerHome) {
    const home = path.resolve(options.providerHome);
    if (options.provider === 'codex') listOpts.codexHome = home;
    if (options.provider === 'agy') listOpts.agyHome = home;
    if (options.provider === 'claude') listOpts.claudeHome = home;
    if (options.provider === 'opencode') listOpts.opencodeHome = home;
  }
  return listAgentSessions(listOpts);
}

async function pushLocatedSourceToRemote(options: {
  curation?: TransferSourceManifest['curation'];
  fillNoteOnly?: boolean;
  source: LocatedTransferSource;
  remote: ResolvedFarmingRemote;
  remoteHomeId?: string;
  targetWorkspace?: string;
  fork?: boolean;
  force?: boolean;
  share?: boolean;
}): Promise<{
  commit: PushCommitResponse;
  viewUrl: string;
  shareUrl?: string;
  shareExpiresAt?: number;
}> {
  const { source, remote } = options;
  const descriptors = await describeTransferFiles(source.files);
  const gitHint = await probeGitWorkspaceHint(source.sourceWorkspace);
  const manifest: TransferSourceManifest = {
    ...(options.curation ? { curation: options.curation } : {}),
    provider: source.provider,
    sessionId: source.sessionId,
    title: source.title,
    sourceHost: os.hostname(),
    sourceWorkspace: source.sourceWorkspace,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    ...(gitHint ? { gitHint } : {}),
    files: descriptors,
  };

  const operationId = `op_${crypto.randomBytes(12).toString('hex')}`;
  const negotiated = await apiJson<PushNegotiateResponse>(remote, '/api/agent-sessions/transfer/negotiate', {
    method: 'POST',
    body: {
      operationId,
      fillNoteOnly: options.fillNoteOnly === true,
      manifest,
      providerHomeId: options.remoteHomeId || 'default',
      ...(options.targetWorkspace ? { targetWorkspace: options.targetWorkspace } : {}),
      fork: options.fork === true,
      force: options.force === true,
    },
  });

  let commit: PushCommitResponse;
  if (negotiated.alreadyCommitted && negotiated.commitResult) {
    commit = negotiated.commitResult;
  } else {
    const fileMap = new Map(source.files.map(f => [f.role, f]));
    for (const planItem of negotiated.plan) {
      if (planItem.action === 'skip') continue;
      const located = fileMap.get(planItem.role);
      if (!located) throw new Error(`Missing local source file for role ${planItem.role}`);

      if (planItem.action === 'whole') {
        const bytes = await fsp.readFile(located.filePath);
        await uploadPushBlob(remote, operationId, { role: planItem.role, kind: 'whole' }, bytes);
      } else if (planItem.action === 'append') {
        const baseOffset = Number(planItem.baseSourceOffset || 0);
        const expectedPrefixSha = String(planItem.baseSourceSha256 || '');
        if (baseOffset > 0 && expectedPrefixSha) {
          const actualPrefixSha = await sha256FilePrefix(located.filePath, baseOffset);
          if (actualPrefixSha !== expectedPrefixSha) {
            throw new Error(
              `Local ${planItem.role} prefix [0..${baseOffset}] diverged from remote backup. Use --fork to create a new session or --force to overwrite.`,
            );
          }
        }
        const stat = await fsp.stat(located.filePath);
        const deltaLen = stat.size - baseOffset;
        const deltaBuf = Buffer.alloc(deltaLen);
        if (deltaLen > 0) {
          const fh = await fsp.open(located.filePath, 'r');
          try {
            await fh.read(deltaBuf, 0, deltaLen, baseOffset);
          } finally {
            await fh.close();
          }
        }
        await uploadPushBlob(
          remote,
          operationId,
          { role: planItem.role, kind: 'append', offset: baseOffset },
          deltaBuf,
        );
      } else if (planItem.action === 'chunked') {
        const chunkSize = planItem.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
        const stat = await fsp.stat(located.filePath);
        const fh = await fsp.open(located.filePath, 'r');
        try {
          for (const chunkIdx of planItem.missingChunks || []) {
            const offset = chunkIdx * chunkSize;
            const len = Math.min(chunkSize, stat.size - offset);
            const buf = Buffer.alloc(len);
            await fh.read(buf, 0, len, offset);
            await uploadPushBlob(
              remote,
              operationId,
              { role: planItem.role, kind: 'chunk', chunk: chunkIdx },
              buf,
            );
          }
        } finally {
          await fh.close();
        }
      }
    }

    commit = await apiJson<PushCommitResponse>(
      remote,
      `/api/agent-sessions/transfer/${encodeURIComponent(operationId)}/commit`,
      { method: 'POST' },
    );
  }

  const params = new URLSearchParams({
    ftarget: 'session',
    provider: commit.provider,
    session: commit.sessionId,
  });
  if (commit.providerHomeId && commit.providerHomeId !== 'default') {
    params.set('home', commit.providerHomeId);
  }
  const viewUrl = `${remote.baseUrl}/?${params.toString()}`;

  let shareUrl: string | undefined;
  let shareExpiresAt: number | undefined;
  if (options.share) {
    const shareRes = await apiJson<{ readOnlyUrl?: string; readOnlyExpiresAt?: number }>(
      remote,
      '/api/share/qr-ticket',
      {
        method: 'POST',
        body: {
          target: {
            kind: 'session',
            provider: commit.provider,
            sessionId: commit.sessionId,
            providerHomeId: commit.providerHomeId,
          },
        },
      },
    );
    shareUrl = shareRes.readOnlyUrl;
    shareExpiresAt = shareRes.readOnlyExpiresAt;
  }

  return { commit, viewUrl, shareUrl, shareExpiresAt };
}

async function runPullFromRemote(options: {
  note?: string;
  remote: ResolvedFarmingRemote;
  configDir: string;
  sessionId: string;
  provider?: TransferProvider;
  remoteHomeId: string;
  localProviderHome?: string;
  targetWorkspace?: string;
  fork: boolean;
  force: boolean;
  localServer?: { baseUrl: string; token: string } | null;
  opencodeBin?: string;
}): Promise<PushCommitResponse> {
  // Determine provider if omitted by looking up on remote
  let provider = options.provider;
  if (!provider) {
    const listing = await apiJson<{ sessions?: Array<{ provider: string; id: string }> }>(
      options.remote,
      '/api/agent-sessions?limit=500',
    );
    const matches = (listing.sessions || []).filter(s => s.id === options.sessionId || s.id.startsWith(options.sessionId));
    if (matches.length === 0) {
      throw new Error(`Session "${options.sessionId}" not found on remote ${options.remote.name}. Specify --provider if it is older than recent history.`);
    }
    if (matches.length > 1) {
      throw new Error(`Ambiguous session "${options.sessionId}" on remote (${matches.map(m => `${m.provider}:${m.id}`).join(', ')}). Specify full ID and --provider.`);
    }
    const p = normalizeTransferProvider(matches[0].provider);
    if (!p) throw new Error(`Remote session provider "${matches[0].provider}" is not supported for pull.`);
    provider = p;
    options.sessionId = matches[0].id;
  }

  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-pull-'));
  let pullId = '';
  try {
    const localHomePath = options.localProviderHome
      ? path.resolve(options.localProviderHome)
      : defaultProviderHomePath(provider);

    // Inspect local existing files for incremental pull negotiation
    const localFiles: PullNegotiateFileHint[] = [];
    const existingLocal = !options.fork
      ? await locateTransferSource({
          provider,
          sessionId: options.sessionId,
          providerHomePath: localHomePath,
          tempRoot,
          opencodeBin: options.opencodeBin,
        })
      : null;
    try {
      if (existingLocal) {
        const descs = await describeTransferFiles(existingLocal.files);
        for (const d of descs) {
          localFiles.push({
            role: d.role,
            size: d.size,
            sha256: d.sha256,
            ...(d.chunkSize ? { chunkSize: d.chunkSize } : {}),
            ...(d.chunkHashes ? { chunkHashes: d.chunkHashes } : {}),
          });
        }
      }

      const negotiated = await apiJson<PullNegotiateResponse>(
        options.remote,
        '/api/agent-sessions/transfer/pull-negotiate',
        {
          method: 'POST',
          body: {
            provider,
            sessionId: options.sessionId,
            providerHomeId: options.remoteHomeId,
            localFiles,
          },
        },
      );
      pullId = negotiated.pullId;
      const incomingCuration = negotiated.manifest.curation;
      const localMetadata = new FarmingSessionStore(options.configDir);
      const pullCuration = incomingCuration ? {
        tags: incomingCuration.tags || [],
        ...(options.note !== undefined ? { note: options.note } : (!options.fork && incomingCuration.note ? { note: incomingCuration.note } : {})),
      } : (options.note !== undefined ? { note: options.note } : undefined);
      negotiated.manifest.curation = pullCuration;

      // Download required deltas/files into local temp dir and reconstruct complete source files
      const existingByRole = new Map((existingLocal?.files || []).map(f => [f.role, f.filePath]));
      const assembledDir = path.join(tempRoot, 'assembled');
      await fsp.mkdir(assembledDir, { recursive: true });
      const downloadedFiles: Array<{ role: TransferArtifactRole; mode: 'append' | 'chunked' | 'whole'; filePath: string }> = [];
      let downloadedWireBytes = 0;

      for (const planItem of negotiated.plan) {
        if (!isAllowedTransferArtifactRole(planItem.role)) {
          throw new Error(`Remote returned unsupported artifact role: ${String(planItem.role)}`);
        }
        const desc = negotiated.manifest.files.find(f => f.role === planItem.role);
        if (!desc) continue;
        const outPath = path.join(assembledDir, `${planItem.role}.bin`);
        const existingPath = existingByRole.get(planItem.role);

        if (planItem.action === 'skip' && existingPath) {
          await fsp.copyFile(existingPath, outPath);
        } else if (planItem.action === 'whole') {
          const { raw, wireBytes } = await downloadPullBlob(options.remote, pullId, { role: planItem.role, kind: 'whole' });
          downloadedWireBytes += wireBytes;
          await fsp.writeFile(outPath, raw);
        } else if (planItem.action === 'append' && existingPath) {
          const baseOffset = Number(planItem.baseSourceOffset || 0);
          const { raw, wireBytes } = await downloadPullBlob(options.remote, pullId, {
            role: planItem.role,
            kind: 'append',
            offset: baseOffset,
          });
          downloadedWireBytes += wireBytes;
          const prefix = await fsp.readFile(existingPath);
          await fsp.writeFile(outPath, Buffer.concat([prefix, raw]));
        } else if (planItem.action === 'chunked') {
          const chunkSize = planItem.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
          const totalChunks = desc.chunkHashes?.length || 0;
          const missingSet = new Set(planItem.missingChunks || []);
          const existingHandle = existingPath ? await fsp.open(existingPath, 'r') : null;
          const outHandle = await fsp.open(outPath, 'w');
          try {
            const reuseBuf = Buffer.alloc(chunkSize);
            for (let ci = 0; ci < totalChunks; ci++) {
              if (missingSet.has(ci)) {
                const { raw, wireBytes } = await downloadPullBlob(options.remote, pullId, {
                  role: planItem.role,
                  kind: 'chunk',
                  chunk: ci,
                });
                downloadedWireBytes += wireBytes;
                await outHandle.write(raw);
              } else if (existingHandle) {
                const len = ci === totalChunks - 1 ? (desc.size - ci * chunkSize) : chunkSize;
                await existingHandle.read(reuseBuf, 0, len, ci * chunkSize);
                await outHandle.write(reuseBuf.subarray(0, len));
              }
            }
          } finally {
            await outHandle.close();
            if (existingHandle) await existingHandle.close();
          }
        }

        // Verify reconstructed local file against remote manifest size & SHA-256 BEFORE installing anywhere!
        const verified = await sha256File(outPath);
        if (verified.size !== desc.size || verified.sha256 !== String(desc.sha256 || '').toLowerCase()) {
          throw new Error(
            `Pulled artifact ${planItem.role} failed integrity check (expected ${desc.size}B ${String(desc.sha256 || '').slice(0, 12)}, got ${verified.size}B ${verified.sha256.slice(0, 12)}).`,
          );
        }
        downloadedFiles.push({ role: planItem.role, mode: planItem.mode, filePath: outPath });
      }

      const localSource: LocatedTransferSource = {
        provider,
        sessionId: negotiated.manifest.sessionId,
        providerHomePath: localHomePath,
        title: negotiated.manifest.title,
        sourceWorkspace: negotiated.manifest.sourceWorkspace,
        createdAt: negotiated.manifest.createdAt,
        updatedAt: negotiated.manifest.updatedAt,
        files: downloadedFiles,
        cleanup: async () => {},
      };

      // Route local installation through running local Farming daemon whenever it manages the target home
      // (including explicit --provider-home matching a daemon-configured Agent Home!) so shared admission runs.
      if (options.localServer) {
        const localRemote: ResolvedFarmingRemote = {
          name: 'local',
          baseUrl: options.localServer.baseUrl,
          token: options.localServer.token,
        };
        let matchedDaemonHomeId: string | undefined = options.localProviderHome ? undefined : 'default';
        if (options.localProviderHome) {
          try {
            const { settings } = await apiJson<{ settings: { agentHomes?: Record<string, Array<{ id?: string; path?: string }>> } }>(
              localRemote,
              '/api/settings',
              { method: 'GET' },
            );
            const targetResolved = await fsp.realpath(localHomePath).catch(() => path.resolve(localHomePath));
            const homes = settings.agentHomes?.[provider] || [];
            for (const h of homes) {
              const homeId = h?.id;
              const homePath = h?.path;
              if (!homeId || !homePath) continue;
              const homeResolved = await fsp.realpath(homePath).catch(() => path.resolve(homePath));
              if (homeResolved === targetResolved) {
                matchedDaemonHomeId = homeId;
                break;
              }
            }
          } catch {
            // If settings lookup fails, fall back only when explicit --provider-home is outside daemon control.
          }
        }
        if (matchedDaemonHomeId) {
          const { commit } = await pushLocatedSourceToRemote({
            curation: pullCuration,
            fillNoteOnly: options.note === undefined,
            source: localSource,
            remote: localRemote,
            remoteHomeId: matchedDaemonHomeId,
            targetWorkspace: options.targetWorkspace,
            fork: options.fork,
            force: options.force,
          });
          return { ...commit, uploadedBytes: downloadedWireBytes };
        }
      }

      const localStore = new SessionTransferStore({
        onSessionCommitted: ({ provider: committedProvider, sessionId: committedId, providerHomeId, curation }) => {
          const sessionKey = encodeProviderSessionKey(committedProvider, committedId, providerHomeId);
          const currentNote = sessionCuration(localMetadata.getRecordForProviderSessionKey(sessionKey)).note;
          const writeNote = curation?.note && (options.note !== undefined || !currentNote);
          if (curation && (curation.tags?.length || writeNote)) localMetadata.setProviderSessionDisplayState(sessionKey, {
            ...(curation.tags?.length ? { addTags: curation.tags } : {}),
            ...(writeNote ? { note: curation.note } : {}),
          });
        },
        configDir: options.configDir,
        resolveProviderHome: (p, hid) => ({
          ok: true,
          providerHomeId: hid || 'default',
          providerHomePath: options.localProviderHome ? path.resolve(options.localProviderHome) : defaultProviderHomePath(p),
        }),
        isSessionActive: async () => ({ active: false }),
        runWithSessionAdmission: async (_p, _sid, _hid, op) => op(),
        opencodeBin: options.opencodeBin,
        hostLabel: os.hostname(),
      });
      try {
        await localStore.init();
        const opId = `op_${crypto.randomBytes(12).toString('hex')}`;
        const localNeg = await localStore.negotiatePush({
          operationId: opId,
          manifest: negotiated.manifest,
          targetWorkspace: options.targetWorkspace,
          fork: options.fork,
          force: options.force,
        });
        if (localNeg.alreadyCommitted && localNeg.commitResult) {
          return { ...localNeg.commitResult, uploadedBytes: downloadedWireBytes };
        }
        await stageLocalFilesIntoStore(localStore, opId, localNeg.plan, downloadedFiles);
        const committed = await localStore.commitPush(opId);
        return { ...committed, uploadedBytes: downloadedWireBytes };
      } finally {
        localStore.dispose();
      }
    } finally {
      if (existingLocal) await existingLocal.cleanup();
    }
  } finally {
    if (pullId) {
      await apiJson(options.remote, `/api/agent-sessions/transfer/pull/${encodeURIComponent(pullId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function stageLocalFilesIntoStore(
  store: SessionTransferStore,
  operationId: string,
  plan: FileTransferPlan[],
  files: Array<{ role: TransferArtifactRole; filePath: string }>,
): Promise<void> {
  const byRole = new Map(files.map(f => [f.role, f.filePath]));
  for (const item of plan) {
    if (item.action === 'skip') continue;
    const fp = byRole.get(item.role);
    if (!fp) continue;
    if (item.action === 'whole') {
      await store.writePushBlob({
        operationId,
        role: item.role,
        kind: 'whole',
        body: await fsp.readFile(fp),
      });
    } else if (item.action === 'append') {
      const offset = Number(item.baseSourceOffset || 0);
      const stat = await fsp.stat(fp);
      const len = stat.size - offset;
      const buf = Buffer.alloc(len);
      if (len > 0) {
        const fh = await fsp.open(fp, 'r');
        try { await fh.read(buf, 0, len, offset); } finally { await fh.close(); }
      }
      await store.writePushBlob({
        operationId,
        role: item.role,
        kind: 'append',
        offset,
        body: buf,
      });
    } else if (item.action === 'chunked') {
      const chunkSize = item.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
      const stat = await fsp.stat(fp);
      const fh = await fsp.open(fp, 'r');
      try {
        for (const ci of item.missingChunks || []) {
          const offset = ci * chunkSize;
          const len = Math.min(chunkSize, stat.size - offset);
          const buf = Buffer.alloc(len);
          await fh.read(buf, 0, len, offset);
          await store.writePushBlob({
            operationId,
            role: item.role,
            kind: 'chunk',
            chunkIndex: ci,
            body: buf,
          });
        }
      } finally {
        await fh.close();
      }
    }
  }
}

async function uploadArchiveBlob(
  remote: ResolvedFarmingRemote,
  operationId: string,
  query: Record<string, string | number>,
  rawBytes: Buffer,
): Promise<void> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    params.set(k, String(v));
  }
  const gzipped = zlib.gzipSync(rawBytes);
  const url = `${remote.baseUrl}/api/session-archives/${encodeURIComponent(operationId)}/blob?${params.toString()}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: authHeaders(remote.token, {
      'Content-Type': 'application/octet-stream',
      'X-Farming-Content-Encoding': 'gzip',
    }),
    body: new Uint8Array(gzipped),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch { /* ignore */ }
    throw new Error(`Archive blob upload failed (${query.role}): ${msg}`);
  }
}

async function resolveArchiveTargetRemote(
  configDir: string,
  explicitTarget: string,
  explicitToken: string,
  ctx: SessionCliContext,
): Promise<ResolvedFarmingRemote> {
  if (explicitTarget) {
    return resolveRemote(configDir, explicitTarget, explicitToken || undefined);
  }
  const localDaemon = ctx.readLocalServer?.(configDir);
  if (localDaemon) {
    return { name: 'local', baseUrl: localDaemon.baseUrl, token: explicitToken || localDaemon.token };
  }
  return resolveRemote(configDir, undefined, explicitToken || undefined);
}

async function archiveLocatedSourceToRemote(options: {
  source: LocatedTransferSource;
  remote: ResolvedFarmingRemote;
  sourceHost?: string;
  providerHomeId?: string;
  owner?: string;
  visibility?: 'private' | 'shared';
  scenario?: string;
  participation?: ArchiveParticipation;
  curated?: boolean;
  curation?: { tags?: string[]; note?: string };
  fillNoteOnly?: boolean;
}): Promise<ArchivePushCommitResponse> {
  const { source, remote } = options;
  const descriptors = await describeTransferFiles(source.files);
  const gitHint = await probeGitWorkspaceHint(source.sourceWorkspace);
  const sourceHost = options.sourceHost || os.hostname();
  const manifest: TransferSourceManifest = {
    ...(options.curation ? { curation: options.curation } : {}),
    provider: source.provider,
    sessionId: source.sessionId,
    title: source.title,
    sourceHost,
    sourceWorkspace: source.sourceWorkspace,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    ...(gitHint ? { gitHint } : {}),
    files: descriptors,
  };
  const sourceUpdatedMs = Date.parse(source.updatedAt || source.createdAt || '');

  const negotiateAndUpload = async (forceWhole: boolean): Promise<ArchivePushCommitResponse> => {
    const operationId = `arc_${crypto.randomBytes(12).toString('hex')}`;
    const negotiated = await apiJson<ArchivePushNegotiateResponse>(remote, '/api/session-archives/negotiate', {
      method: 'POST',
      body: {
        operationId,
        manifest,
        providerHomeId: options.providerHomeId || 'default',
        sourceHost,
        ...(options.owner ? { owner: options.owner } : {}),
        ...(options.visibility ? { visibility: options.visibility } : {}),
        ...(options.scenario ? { scenario: options.scenario } : {}),
        ...(options.participation ? { participation: options.participation } : {}),
        ...(typeof options.curated === 'boolean' ? { curated: options.curated } : {}),
        title: source.title,
        ...(options.curation?.tags?.length ? { tags: options.curation.tags } : {}),
        ...(options.curation?.note !== undefined ? { note: options.curation.note } : {}),
        ...(options.fillNoteOnly ? { fillNoteOnly: true } : {}),
        ...(forceWhole ? { forceWhole: true } : {}),
        ...(Number.isFinite(sourceUpdatedMs) ? { sourceUpdatedAt: sourceUpdatedMs } : {}),
      },
    });
    if (negotiated.alreadyCommitted && negotiated.commitResult) {
      return negotiated.commitResult;
    }

    const fileMap = new Map(source.files.map(f => [f.role, f]));
    for (const planItem of negotiated.plan) {
      if (planItem.action === 'skip') continue;
      const located = fileMap.get(planItem.role);
      if (!located) throw new Error(`Missing local source file for role ${planItem.role}`);

      if (planItem.action === 'whole') {
        const bytes = await fsp.readFile(located.filePath);
        await uploadArchiveBlob(remote, operationId, { role: planItem.role, kind: 'whole' }, bytes);
      } else if (planItem.action === 'append') {
        const baseOffset = Number(planItem.baseSourceOffset || 0);
        const expectedPrefixSha = String(planItem.baseSourceSha256 || '');
        if (baseOffset > 0 && expectedPrefixSha) {
          const actualPrefixSha = await sha256FilePrefix(located.filePath, baseOffset);
          if (actualPrefixSha !== expectedPrefixSha) {
            if (!forceWhole) {
              return negotiateAndUpload(true);
            }
            throw new Error(`Prefix diverged for ${planItem.role}`);
          }
        }
        const stat = await fsp.stat(located.filePath);
        const deltaLen = stat.size - baseOffset;
        const deltaBuf = Buffer.alloc(deltaLen);
        if (deltaLen > 0) {
          const fh = await fsp.open(located.filePath, 'r');
          try {
            await fh.read(deltaBuf, 0, deltaLen, baseOffset);
          } finally {
            await fh.close();
          }
        }
        await uploadArchiveBlob(
          remote,
          operationId,
          { role: planItem.role, kind: 'append', offset: baseOffset },
          deltaBuf,
        );
      } else if (planItem.action === 'chunked') {
        const chunkSize = planItem.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
        const stat = await fsp.stat(located.filePath);
        const fh = await fsp.open(located.filePath, 'r');
        try {
          for (const chunkIdx of planItem.missingChunks || []) {
            const offset = chunkIdx * chunkSize;
            const len = Math.min(chunkSize, stat.size - offset);
            const buf = Buffer.alloc(len);
            await fh.read(buf, 0, len, offset);
            await uploadArchiveBlob(
              remote,
              operationId,
              { role: planItem.role, kind: 'chunk', chunk: chunkIdx },
              buf,
            );
          }
        } finally {
          await fh.close();
        }
      }
    }

    return apiJson<ArchivePushCommitResponse>(
      remote,
      `/api/session-archives/${encodeURIComponent(operationId)}/commit`,
      { method: 'POST' },
    );
  };

  return negotiateAndUpload(false);
}

function remoteUsage(): string {
  return `Usage:
  farming remote add <name> <url> [--token <token> | --token-env <VAR>] [--default]
  farming remote list [--json]
  farming remote default <name>
  farming remote remove <name>`;
}

function sessionUsage(): string {
  return `Usage:
  farming session list [--remote <name>] [--provider <p>] [--tag <name>] [--has-note] [--curated] [--limit <n>] [--json]
  farming session tag <id> [--add <a,b>] [--remove <a,b>] [--set <a,b>] [--note <text>] [--clear-note] [--clear] [--provider <p>] [--home <id>] [--remote <name>] [--config-dir <dir>] [--json]
  farming session tags list|rename <old> <new>|delete <tag>|prune [--dry-run] [--remote <name>] [--config-dir <dir>] [--json]
  farming session push <id|path> [--to <remote|url>] [--provider <p>] [--provider-home <dir>] [--remote-home <id>] [--workspace <dir>] [--tag <a,b>] [--note <text>] [--fork] [--force] [--share] [--json]
  farming session push --since <duration> [--to <remote|url>] [--provider <p>] [--provider-home <dir>] [--workspace <dir>] [--json]
  farming session pull <id> [--from <remote|url>] [--provider <p>] [--provider-home <dir>] [--remote-home <id>] [--workspace <dir>] [--fork] [--force] [--json]
  farming session share <id|path> [--to <remote|url>] [--provider <p>] [--provider-home <dir>] [--remote-home <id>] [--workspace <dir>] [--json]
  farming session archive push <id|path> [--to <remote|url>] [--provider <p>] [--provider-home <dir>] [--scenario <id>] [--visibility private|shared] [--participation human|autonomous] [--uncurated] [--owner <id>] [--tag <a,b>] [--note <text>] [--source-host <name>] [--json]
  farming session archive push --file <path> [--provider <p>] [--session-id <id>] [--title <text>] [--workspace <dir>] [--to <remote|url>] [--scenario <id>] [--visibility private|shared] [--participation human|autonomous] [--uncurated] [--owner <id>] [--tag <a,b>] [--note <text>] [--source-host <name>] [--json]
  farming session archive push --since <duration> [--to <remote|url>] [--provider <p>] [--provider-home <dir>] [--workspace <substr>] [--scenario <id>] [--visibility private|shared] [--participation human|autonomous] [--uncurated] [--owner <id>] [--tag <a,b>] [--limit <n>] [--source-host <name>] [--json]
  farming session archive list [--remote <name|url>] [--scenario <id>] [--visibility private|shared|all] [--participation human|autonomous|all] [--provider <p>] [--workspace <substr>] [--tag <a,b>] [--has-note] [--curated|--uncurated] [--sort updated|created|size|turns] [--since <duration>] [--q <text>] [--limit <n>] [--json]
  farming session archive show <archiveId> [--remote <name|url>] [--json]
  farming session archive tag <archiveId> [--add <a,b>] [--remove <a,b>] [--set <a,b>] [--note <text>] [--clear-note] [--clear] [--participation human|autonomous] [--scenario <id>] [--remote <name|url>] [--json]
  farming session archive export <archiveId> --out <dir> [--remote <name|url>] [--json]`;
}

async function localCurationContext(configDir: string) {
  const store = new FarmingSessionStore(configDir);
  let homes: Partial<Record<AgentProvider, Array<{ id: string; path: string }>>> = {};
  try {
    const settings = JSON.parse(await fsp.readFile(settingsFile(configDir), 'utf8')) as { agentHomes?: typeof homes };
    homes = settings.agentHomes || {};
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code !== 'ENOENT') throw caught;
  }
  const homePath = (provider: string, homeId: string) => {
    const normalized = normalizeProvider(provider);
    if (!normalized) throw new Error(`Unknown provider "${provider}"`);
    const configured = homes[normalized]?.find(home => home.id === homeId)?.path;
    if (configured) return path.resolve(configured.replace(/^~(?=\/|$)/, os.homedir()));
    if (homeId !== 'default') throw new Error(`Unknown ${provider} Agent Home "${homeId}"; metadata was not changed`);
    const adapter = getProviderAdapter(provider);
    if (!adapter) throw new Error(`Unknown provider "${provider}"`);
    const envHome = adapter.homeEnvKey ? process.env[adapter.homeEnvKey] : '';
    return envHome || path.join(os.homedir(), adapter.usage.defaultHomeDirectory);
  };
  const listSessions = async (provider?: AgentProvider, providerHome?: string) => {
    const selectedHomes = provider && providerHome ? { ...homes, [provider]: [{ id: homes[provider]?.find(home => path.resolve(home.path) === path.resolve(providerHome))?.id || 'default', path: path.resolve(providerHome) }] } : homes;
    const sessions = await listAgentSessions({ ...(provider ? { providers: [provider] } : {}), providerHomes: selectedHomes, limit: 5000, providerLimit: 5000, scanLimit: 5000 });
    return sessions.map(session => ({ ...session, ...sessionCuration(store.getRecordForProviderSessionKey(encodeProviderSessionKey(session.provider || '', session.id || '', session.providerHomeId || 'default'))) }));
  };
  return {
    store, homes, homePath, listSessions,
    listDisplayRecords: () => store.listAgentRecords(),
    setProviderSessionDisplayState: (key: string, patch: SessionDisplayPatch) => { store.setProviderSessionDisplayState(key, patch); },
    sessionExists: (provider: string, sessionId: string, homeId: string) => exactCurationSessionExists(provider, sessionId, homePath(provider, homeId)),
  };
}

async function listRemoteSessions(remote: ResolvedFarmingRemote, params = new URLSearchParams()): Promise<AgentSession[]> {
  const sessions: AgentSession[] = [];
  params.set('limit', '1000');
  for (;;) {
    const page = await apiJson<{ sessions: AgentSession[]; hasMore: boolean; nextCursor: string }>(remote, `/api/agent-sessions?${params}`);
    sessions.push(...page.sessions);
    if (!page.hasMore) return sessions;
    if (!page.nextCursor || page.nextCursor === params.get('cursor')) throw new Error('Invalid session pagination');
    params.set('cursor', page.nextCursor);
  }
}

function curationFlags(flags: Map<string, string | boolean>): SessionDisplayPatch {
  const patch: SessionDisplayPatch = {};
  for (const [flag, field] of [['set', 'tags'], ['add', 'addTags'], ['remove', 'removeTags']] as const) {
    if (flags.has(flag)) patch[field] = normalizeSessionTags(strFlag(flags, flag) ? strFlag(flags, flag).split(',') : []);
  }
  if (flags.has('note')) patch.note = normalizeSessionNote(strFlag(flags, 'note'));
  if (boolFlag(flags, 'clear-note')) patch.note = '';
  if (boolFlag(flags, 'clear')) patch.clearCuration = true;
  return parseSessionDisplayPatch(patch);
}

async function sourceCuration(configDir: string, source: LocatedTransferSource, flags: Map<string, string | boolean>, fork: boolean): Promise<TransferSourceManifest['curation']> {
  const local = await localCurationContext(configDir);
  const provider = normalizeProvider(source.provider);
  const canonicalHome = await canonicalizeTargetWorkspace(source.providerHomePath);
  if (!canonicalHome) throw new Error('Source Agent Home is unavailable; curation was not transferred');
  let homeId = 'default';
  for (const home of (provider ? local.homes[provider] || [] : [])) {
    if (await canonicalizeTargetWorkspace(home.path.replace(/^~(?=\/|$)/, os.homedir())) === canonicalHome) {
      homeId = home.id;
      break;
    }
  }
  const current = await canonicalizeTargetWorkspace(local.homePath(source.provider, homeId)) === canonicalHome
    ? sessionCuration(local.store.getRecordForProviderSessionKey(encodeProviderSessionKey(source.provider, source.sessionId, homeId))) : { tags: [], note: '' };
  const tags = normalizeSessionTags([...current.tags, ...(strFlag(flags, 'tag') ? strFlag(flags, 'tag').split(',') : [])]);
  const note = flags.has('note') ? normalizeSessionNote(strFlag(flags, 'note')) : (!fork ? current.note : undefined);
  return tags.length || note !== undefined ? { tags, ...(note !== undefined ? { note } : {}) } : undefined;
}

export async function runRemoteCommand(argv: readonly string[], ctx: SessionCliContext): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const sub = positionals[0] || '';
  if (!sub || sub === 'help' || boolFlag(flags, 'help')) {
    console.log(remoteUsage());
    return 0;
  }
  const configDir = strFlag(flags, 'config-dir') || ctx.defaultConfigDir();

  if (sub === 'add') {
    const name = positionals[1] || '';
    const rawUrl = positionals[2] || '';
    if (!name || !rawUrl) throw new Error('Usage: farming remote add <name> <url> [--token <token> | --token-env <VAR>] [--default]');
    const added = await addRemote(configDir, name, rawUrl, {
      token: strFlag(flags, 'token') || undefined,
      tokenEnv: strFlag(flags, 'token-env') || undefined,
      setDefault: boolFlag(flags, 'default'),
    });
    if (boolFlag(flags, 'json')) {
      console.log(JSON.stringify(added, null, 2));
    } else {
      console.log(`Added remote "${added.name}" -> ${added.baseUrl}${added.isDefault ? ' (default)' : ''}`);
    }
    return 0;
  }

  if (sub === 'list' || sub === 'ls') {
    const data = await loadRemotes(configDir);
    const rows = Object.entries(data.remotes).map(([name, entry]) => ({
      name,
      url: entry.url,
      default: data.defaultRemote === name,
      auth: entry.tokenEnv ? `env:$${entry.tokenEnv}` : (entry.token ? 'token' : 'none'),
    }));
    if (boolFlag(flags, 'json')) {
      console.log(JSON.stringify({ defaultRemote: data.defaultRemote, remotes: rows }, null, 2));
    } else if (rows.length === 0) {
      console.log('No remotes configured. Add one with: farming remote add <name> <url>');
    } else {
      for (const row of rows) {
        console.log(`${row.default ? '*' : ' '} ${row.name}\t${row.url}\t(${row.auth})`);
      }
    }
    return 0;
  }

  if (sub === 'default') {
    const name = positionals[1] || '';
    if (!name) throw new Error('Usage: farming remote default <name>');
    await setDefaultRemote(configDir, name);
    console.log(`Default remote set to "${name}".`);
    return 0;
  }

  if (sub === 'remove' || sub === 'rm') {
    const name = positionals[1] || '';
    if (!name) throw new Error('Usage: farming remote remove <name>');
    await removeRemote(configDir, name);
    console.log(`Removed remote "${name}".`);
    return 0;
  }

  throw new Error(`Unknown remote subcommand "${sub}".\n${remoteUsage()}`);
}

export async function runSessionCommand(argv: readonly string[], ctx: SessionCliContext): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const sub = positionals[0] || '';
  if (!sub || sub === 'help' || boolFlag(flags, 'help')) {
    console.log(sessionUsage());
    return 0;
  }
  const configDir = strFlag(flags, 'config-dir') || ctx.defaultConfigDir();
  const jsonOut = boolFlag(flags, 'json');
  for (const flag of ['tag', 'add', 'remove', 'set', 'note']) {
    if (flags.has(flag) && typeof flags.get(flag) !== 'string') throw new Error(`--${flag} requires a value`);
  }

  if (sub === 'archive') {
    const action = positionals[1] || '';
    if (!action || action === 'help') {
      console.log(sessionUsage());
      return 0;
    }

    if (action === 'push') {
      const remote = await resolveArchiveTargetRemote(
        configDir,
        strFlag(flags, 'to') || strFlag(flags, 'remote'),
        strFlag(flags, 'token'),
        ctx,
      );
      const sinceArg = strFlag(flags, 'since');
      const explicitProvider = strFlag(flags, 'provider');
      const explicitHome = strFlag(flags, 'provider-home');
      const workspaceFilter = strFlag(flags, 'workspace').toLowerCase();
      const sourceHost = strFlag(flags, 'source-host') || os.hostname();
      const scenario = strFlag(flags, 'scenario') || undefined;
      const owner = strFlag(flags, 'owner') || undefined;
      const visRaw = strFlag(flags, 'visibility');
      if (visRaw && visRaw !== 'private' && visRaw !== 'shared') {
        throw new Error(`Invalid --visibility "${visRaw}". Expected "private" or "shared".`);
      }
      const visibility = visRaw ? (visRaw as 'private' | 'shared') : undefined;
      const partRaw = strFlag(flags, 'participation');
      if (partRaw && partRaw !== 'human' && partRaw !== 'autonomous') {
        throw new Error(`Invalid --participation "${partRaw}". Expected "human" or "autonomous".`);
      }
      const participation = partRaw ? (partRaw as ArchiveParticipation) : undefined;
      const curatedOverride = boolFlag(flags, 'uncurated') ? false : undefined;
      const limit = Number(strFlag(flags, 'limit') || 200);

      if (sinceArg) {
        const cutoff = Date.now() - parseDurationMs(sinceArg);
        const wantedProvider = explicitProvider ? normalizeTransferProvider(explicitProvider) : '';
        if (explicitProvider && !wantedProvider) {
          throw new Error(`Unsupported provider "${explicitProvider}".`);
        }
        const candidates = await listLocalTransferableSessions({
          provider: wantedProvider || undefined,
          providerHome: explicitHome || undefined,
          limit: Number.isFinite(limit) && limit > 0 ? limit : 200,
        });
        const selected = candidates.filter((s) => {
          const ms = Date.parse(s.updatedAt || s.createdAt || '');
          if (!Number.isFinite(ms) || ms < cutoff) return false;
          if (workspaceFilter && !String(s.cwd || '').toLowerCase().includes(workspaceFilter)) return false;
          return true;
        });

        const results: Array<{
          archiveId?: string;
          sessionId: string;
          provider: string;
          ok: boolean;
          upToDate?: boolean;
          uploadedBytes?: number;
          status?: string;
          error?: string;
        }> = [];
        const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-archive-batch-'));
        try {
          for (const item of selected) {
            const prov = normalizeTransferProvider(item.provider);
            const itemId = String(item.id || '');
            if (!prov || !itemId) continue;
            const home = explicitHome ? path.resolve(explicitHome) : (item.providerHomePath || defaultProviderHomePath(prov));
            const located = await locateTransferSource({
              provider: prov,
              sessionId: itemId,
              providerHomePath: home,
              tempRoot,
            });
            if (!located) continue;
            try {
              if (participation) {
                const primaryFile = located.files.find(f => (
                  f.role === 'codex-rollout' || f.role === 'agy-transcript' || f.role === 'agy-transcript-full' || f.role === 'claude-transcript'
                ));
                if (primaryFile) {
                  const analyzed = await analyzeSessionFileParticipation(prov, primaryFile.filePath);
                  if (analyzed.participation !== participation) {
                    continue;
                  }
                }
              }
              const commit = await archiveLocatedSourceToRemote({
                source: located,
                remote,
                sourceHost,
                providerHomeId: item.providerHomeId || 'default',
                owner,
                visibility,
                scenario,
                curated: curatedOverride,
                curation: await sourceCuration(configDir, located, flags, false),
              });
              results.push({
                archiveId: commit.archiveId,
                sessionId: commit.sessionId,
                provider: commit.provider,
                ok: true,
                upToDate: commit.upToDate,
                uploadedBytes: commit.uploadedBytes,
                status: commit.upToDate
                  ? 'up-to-date (0 B)'
                  : `archived +${formatBytes(commit.uploadedBytes)} / ${formatBytes(commit.totalBytes)}`,
              });
            } catch (err) {
              results.push({
                sessionId: itemId,
                provider: prov,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              });
            } finally {
              await located.cleanup();
            }
          }
        } finally {
          await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
        }
        if (jsonOut) {
          console.log(JSON.stringify({ remote: remote.name, results }, null, 2));
        } else if (results.length === 0) {
          console.log('No matching sessions found to archive.');
        } else {
          for (const r of results) {
            console.log(`${r.ok ? (r.upToDate ? 'SKIP' : 'SYNC') : 'FAIL'} ${r.archiveId || '-'} ${r.provider}:${r.sessionId} — ${r.ok ? r.status : r.error}`);
          }
        }
        return results.every(r => r.ok) ? 0 : 1;
      }

      const rawFileArg = strFlag(flags, 'file');
      if (rawFileArg) {
        const filePath = path.resolve(rawFileArg);
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) {
          throw new Error(`--file target is not a regular file: ${filePath}`);
        }
        const rawProv = explicitProvider ? normalizeTransferProvider(explicitProvider) : 'agy';
        if (!rawProv) {
          throw new Error(`Unsupported provider "${explicitProvider}". Expected codex, agy, claude, or opencode.`);
        }
        const inferredSessionId = strFlag(flags, 'session-id')
          || path.basename(path.dirname(path.dirname(path.dirname(filePath))))
          || path.basename(filePath, path.extname(filePath));
        const safeSessionId = inferredSessionId.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 128) || 'raw-session';
        const title = strFlag(flags, 'title') || path.basename(filePath);
        const workspace = strFlag(flags, 'workspace') || '';
        const isoMtime = new Date(stat.mtimeMs).toISOString();
        const role: TransferArtifactRole = rawProv === 'agy'
          ? (filePath.endsWith('.jsonl') ? 'agy-transcript' : 'agy-db')
          : rawProv === 'codex'
            ? 'codex-rollout'
            : rawProv === 'claude'
              ? 'claude-transcript'
              : 'opencode-export';
        const mode: 'append' | 'chunked' | 'whole' = role === 'agy-transcript' || role === 'codex-rollout' || role === 'claude-transcript'
          ? 'append'
          : stat.size > TRANSFER_CHUNK_SIZE_BYTES
            ? 'chunked'
            : 'whole';
        const rawSource: LocatedTransferSource = {
          provider: rawProv,
          sessionId: safeSessionId,
          providerHomePath: path.dirname(filePath),
          title,
          sourceWorkspace: workspace,
          createdAt: isoMtime,
          updatedAt: isoMtime,
          files: [{ role, mode, filePath }],
          cleanup: async () => {},
        };
        const rawTags = flags.has('tag')
          ? normalizeSessionTags(strFlag(flags, 'tag').split(','))
          : [];
        const rawNote = flags.has('note') ? normalizeSessionNote(strFlag(flags, 'note')) : undefined;
        const commit = await archiveLocatedSourceToRemote({
          source: rawSource,
          remote,
          sourceHost,
          owner,
          visibility,
          scenario,
          participation,
          curated: curatedOverride,
          curation: rawTags.length || rawNote !== undefined
            ? { ...(rawTags.length ? { tags: rawTags } : {}), ...(rawNote !== undefined ? { note: rawNote } : {}) }
            : undefined,
        });
        if (jsonOut) {
          console.log(JSON.stringify({ remote: remote.name, ...commit }, null, 2));
        } else {
          const summary = commit.upToDate
            ? 'already up to date (0 B)'
            : `+${formatBytes(commit.uploadedBytes)} / ${formatBytes(commit.totalBytes)}`;
          console.log(`Archived ${commit.archiveId} (${commit.provider}:${commit.sessionId}) -> ${remote.name} (${summary})`);
        }
        return 0;
      }

      const target = positionals[2] || '';
      if (!target) {
        throw new Error(`Target session ID, file path, or --since <duration> is required.\n${sessionUsage()}`);
      }
      const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-archive-push-'));
      try {
        const source = await resolveLocalTarget({
          target,
          explicitProvider: explicitProvider || undefined,
          explicitProviderHome: explicitHome || undefined,
          tempRoot,
        });
        try {
          const commit = await archiveLocatedSourceToRemote({
            source,
            remote,
            sourceHost,
            owner,
            visibility,
            scenario,
            participation,
            curated: curatedOverride,
            curation: await sourceCuration(configDir, source, flags, false),
          });
          if (jsonOut) {
            console.log(JSON.stringify({ remote: remote.name, ...commit }, null, 2));
          } else {
            const summary = commit.upToDate
              ? 'already up to date (0 B)'
              : `+${formatBytes(commit.uploadedBytes)} / ${formatBytes(commit.totalBytes)}`;
            console.log(`Archived ${commit.archiveId} (${commit.provider}:${commit.sessionId}) -> ${remote.name} (${summary})`);
          }
          return 0;
        } finally {
          await source.cleanup();
        }
      } finally {
        await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
      }
    }

    if (action === 'list' || action === 'ls') {
      const remote = await resolveArchiveTargetRemote(
        configDir,
        strFlag(flags, 'remote') || strFlag(flags, 'from'),
        strFlag(flags, 'token'),
        ctx,
      );
      const params = new URLSearchParams();
      if (strFlag(flags, 'scenario')) params.set('scenario', strFlag(flags, 'scenario'));
      if (strFlag(flags, 'visibility')) params.set('visibility', strFlag(flags, 'visibility'));
      if (strFlag(flags, 'participation')) params.set('participation', strFlag(flags, 'participation'));
      if (strFlag(flags, 'owner')) params.set('owner', strFlag(flags, 'owner'));
      if (strFlag(flags, 'provider')) params.set('provider', strFlag(flags, 'provider'));
      if (strFlag(flags, 'workspace')) params.set('workspace', strFlag(flags, 'workspace'));
      if (strFlag(flags, 'tag')) params.set('tags', strFlag(flags, 'tag'));
      if (boolFlag(flags, 'has-note')) params.set('hasNote', '1');
      if (boolFlag(flags, 'curated')) params.set('curated', '1');
      if (boolFlag(flags, 'uncurated')) params.set('uncurated', '1');
      if (strFlag(flags, 'sort')) params.set('sort', strFlag(flags, 'sort'));
      if (strFlag(flags, 'since')) params.set('sinceMs', String(Date.now() - parseDurationMs(strFlag(flags, 'since'))));
      if (strFlag(flags, 'q')) params.set('q', strFlag(flags, 'q'));
      if (strFlag(flags, 'limit')) params.set('limit', strFlag(flags, 'limit'));
      const qs = params.toString();
      const data = await apiJson<SessionArchiveListResponse>(remote, `/api/session-archives${qs ? `?${qs}` : ''}`);
      if (jsonOut) {
        console.log(JSON.stringify({ remote: remote.name, ...data }, null, 2));
      } else if (data.archives.length === 0) {
        console.log('No archived sessions found.');
      } else {
        for (const item of data.archives) {
          const tags = item.tags.length ? ` [${item.tags.map(t => `#${t}`).join(' ')}]` : '';
          console.log(`${item.archiveId}\t${item.provider}\t${item.sourceHost}\t${formatBytes(item.totalBytes)}\t${item.title || item.sessionId}${tags}`);
        }
      }
      return 0;
    }

    if (action === 'show') {
      const archiveId = positionals[2] || '';
      if (!archiveId) throw new Error('Archive ID is required.');
      const remote = await resolveArchiveTargetRemote(
        configDir,
        strFlag(flags, 'remote') || strFlag(flags, 'from'),
        strFlag(flags, 'token'),
        ctx,
      );
      const detail = await apiJson<SessionArchiveDetailResponse>(remote, `/api/session-archives/${encodeURIComponent(archiveId)}`);
      if (jsonOut) {
        console.log(JSON.stringify(detail, null, 2));
      } else {
        const a = detail.archive;
        console.log(`${a.archiveId} (${a.provider}:${a.sessionId}) rev=${a.revision} size=${formatBytes(a.totalBytes)}`);
        console.log(`Host: ${a.sourceHost} | Workspace: ${a.workspace || '-'}`);
        if (detail.rawDir) console.log(`RawDir: ${detail.rawDir}`);
        console.log(`Tags: ${a.tags.length ? a.tags.join(', ') : '(none)'}`);
        if (a.note) console.log(`Note: ${a.note}`);
        console.log(`Files: ${detail.fileRoles.join(', ')}`);
      }
      return 0;
    }

    if (action === 'tag') {
      const archiveId = positionals[2] || '';
      if (!archiveId) throw new Error('Archive ID is required.');
      const remote = await resolveArchiveTargetRemote(
        configDir,
        strFlag(flags, 'remote') || strFlag(flags, 'to'),
        strFlag(flags, 'token'),
        ctx,
      );
      const patch = curationFlags(flags) as Record<string, unknown>;
      const partFlag = strFlag(flags, 'participation');
      if (partFlag) {
        if (partFlag !== 'human' && partFlag !== 'autonomous') {
          throw new Error(`Invalid --participation "${partFlag}". Expected "human" or "autonomous".`);
        }
        patch.participation = partFlag;
      }
      if (strFlag(flags, 'scenario')) patch.scenario = strFlag(flags, 'scenario');
      const res = await apiJson<{ archive: SessionArchiveRecord }>(
        remote,
        `/api/session-archives/${encodeURIComponent(archiveId)}/curation`,
        { method: 'PATCH', body: patch },
      );
      if (jsonOut) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`Updated ${res.archive.archiveId}: tags=[${res.archive.tags.join(', ')}]${res.archive.note ? ` note="${res.archive.note}"` : ''}`);
      }
      return 0;
    }

    if (action === 'export') {
      const archiveId = positionals[2] || '';
      const outDir = strFlag(flags, 'out');
      if (!archiveId || !outDir) {
        throw new Error('Usage: farming session archive export <archiveId> --out <dir> [--remote <name|url>]');
      }
      const remote = await resolveArchiveTargetRemote(
        configDir,
        strFlag(flags, 'remote') || strFlag(flags, 'from'),
        strFlag(flags, 'token'),
        ctx,
      );
      const detail = await apiJson<SessionArchiveDetailResponse>(
        remote,
        `/api/session-archives/${encodeURIComponent(archiveId)}?preview=0`,
      );
      const destDir = path.resolve(outDir);
      await fsp.mkdir(destDir, { recursive: true });
      await fsp.writeFile(path.join(destDir, 'manifest.json'), JSON.stringify(detail.archive, null, 2) + '\n', 'utf8');
      const writtenFiles: string[] = [];
      for (const role of detail.fileRoles) {
        const res = await fetch(
          `${remote.baseUrl}/api/session-archives/${encodeURIComponent(archiveId)}/files/${encodeURIComponent(role)}`,
          { method: 'GET', headers: authHeaders(remote.token) },
        );
        if (!res.ok) throw new Error(`Failed to download ${role}: HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const rel = detail.archive.files[role]?.relPath || `files/${role}.bin`;
        const fileName = path.basename(rel);
        const destFile = path.join(destDir, fileName);
        await fsp.writeFile(destFile, buf);
        writtenFiles.push(destFile);
      }
      if (jsonOut) {
        console.log(JSON.stringify({ archiveId, outDir: destDir, files: writtenFiles }, null, 2));
      } else {
        console.log(`Exported ${archiveId} (${writtenFiles.length} file(s)) -> ${destDir}`);
      }
      return 0;
    }

    throw new Error(`Unknown archive subcommand "${action}".\n${sessionUsage()}`);
  }

  if (sub === 'tag' || sub === 'tags') {
    const remoteArg = strFlag(flags, 'remote');
    const daemon = !remoteArg ? ctx.readLocalServer?.(configDir) : null;
    const remote = remoteArg ? await resolveRemote(configDir, remoteArg, strFlag(flags, 'token') || undefined)
      : daemon ? { name: 'local', ...daemon } : null;
    const local = !remote ? await localCurationContext(configDir) : null;
    let result: unknown;
    if (sub === 'tags') {
      const action = positionals[1];
      const body = { action, ...(action === 'rename' ? { from: positionals[2], to: positionals[3] } : {}), ...(action === 'delete' ? { tag: positionals[2] } : {}), ...(action === 'prune' ? { dryRun: boolFlag(flags, 'dry-run') } : {}) };
      if (remote) result = await apiJson(remote, '/api/agent-sessions/tags/manage', { method: 'POST', body });
      else if (local) result = await manageSessionTags(local, body);
    } else {
      const target = positionals[1] || '';
      if (!target) throw new Error('Session ID is required');
      const patch = curationFlags(flags);
      const provider = strFlag(flags, 'provider');
      if (provider && !normalizeProvider(provider)) throw new Error(`Unknown provider "${provider}"`);
      const home = strFlag(flags, 'home');
      const inventory = remote ? await listRemoteSessions(remote) : local ? await local.listSessions(normalizeProvider(provider) || undefined) : [];
      const candidates = [...inventory, ...(local?.store.listAgentRecords().flatMap(record => {
        const identity = decodeProviderSessionKey(record.providerSessionKey);
        return identity ? [{ provider: identity.provider, id: identity.sessionId, providerHomeId: identity.providerHomeId }] : []
      }) || [])].filter(session => session.id?.startsWith(target) && (!provider || session.provider === normalizeProvider(provider)) && (!home || (session.providerHomeId || 'default') === home));
      const matches = new Map(candidates.map(session => [encodeProviderSessionKey(session.provider || '', session.id || '', session.providerHomeId || 'default'), session]));
      if (!matches.size && remote && provider && isSafeSessionId(target)) matches.set(encodeProviderSessionKey(normalizeProvider(provider), target, home || 'default'), { provider: normalizeProvider(provider), id: target, providerHomeId: home || 'default' });
      if (matches.size !== 1) throw new Error(matches.size ? 'Ambiguous Session; specify --provider, --home and a longer ID' : 'Session not found');
      const [sessionKey, session] = [...matches][0];
      if (remote) result = await apiJson(remote, `/api/agent-sessions/${session.provider}/${encodeURIComponent(session.id || '')}`, { method: 'PATCH', body: { ...patch, providerHomeId: session.providerHomeId || 'default' } });
      else if (local) {
        local.store.setProviderSessionDisplayState(sessionKey, patch);
        result = { sessionKey, ...sessionCuration(local.store.getRecordForProviderSessionKey(sessionKey)) };
      }
    }
    if (sub === 'tags' && positionals[1] === 'list' && !jsonOut) {
      const data = result as { tags: Array<{ name: string; count: number }> };
      for (const tag of data.tags) console.log(`${tag.name}\t${tag.count}`);
      if (!data.tags.length) console.log('No active session tags.');
    } else console.log(JSON.stringify(result, null, jsonOut ? 2 : undefined));
    return 0;
  }

  if (sub === 'list' || sub === 'ls') {
    const limit = Number(strFlag(flags, 'limit') || 30);
    const providerFilter = strFlag(flags, 'provider') ? normalizeProvider(strFlag(flags, 'provider')) : '';
    if (strFlag(flags, 'provider') && !providerFilter) throw new Error('Unknown provider');
    const tag = strFlag(flags, 'tag') ? normalizeSessionTags([strFlag(flags, 'tag')])[0] : '';
    const remoteArg = strFlag(flags, 'remote');
    if (remoteArg) {
      const remote = await resolveRemote(configDir, remoteArg, strFlag(flags, 'token') || undefined);
      const params = new URLSearchParams();
      if (tag) params.set('tag', tag);
      if (boolFlag(flags, 'has-note')) params.set('hasNote', '1');
      if (boolFlag(flags, 'curated')) params.set('curated', '1');
      const list = (await listRemoteSessions(remote, params)).filter(s => !providerFilter || s.provider === providerFilter).slice(0, limit);
      if (jsonOut) {
        console.log(JSON.stringify({ remote: remote.name, sessions: list }, null, 2));
      } else {
        for (const s of list) {
          console.log(`${s.provider}\t${s.id}\t${s.updatedAt || ''}\t${(s.title || '').slice(0, 60)}\t${(s.tags || []).join(',')}`);
        }
      }
      return 0;
    }

    const local = await localCurationContext(configDir);
    const sessions = (await local.listSessions(providerFilter || undefined, strFlag(flags, 'provider-home') || undefined)).filter(session => (!providerFilter || session.provider === providerFilter)
      && (!tag || session.tags.includes(tag)) && (!boolFlag(flags, 'has-note') || Boolean(session.note))
      && (!boolFlag(flags, 'curated') || Boolean(session.tags.length || session.note))).slice(0, limit);
    if (jsonOut) {
      console.log(JSON.stringify({ sessions }, null, 2));
    } else if (sessions.length === 0) {
      console.log('No local transferable sessions found.');
    } else {
      for (const s of sessions) {
        console.log(`${s.provider}\t${s.id}\t${s.updatedAt || ''}\t${(s.title || '').slice(0, 60)}\t${(s.tags || []).join(',')}`);
      }
    }
    return 0;
  }

  if (sub === 'push' || sub === 'share') {
    const remote = await resolveRemote(configDir, strFlag(flags, 'to') || undefined, strFlag(flags, 'token') || undefined);
    const sinceArg = strFlag(flags, 'since');
    const explicitProvider = strFlag(flags, 'provider');
    const explicitHome = strFlag(flags, 'provider-home');
    const remoteHomeId = strFlag(flags, 'remote-home') || 'default';
    const targetWorkspace = strFlag(flags, 'workspace') || undefined;
    const fork = boolFlag(flags, 'fork');
    const force = boolFlag(flags, 'force');
    const share = sub === 'share' || boolFlag(flags, 'share');

    if (sinceArg && sub === 'push') {
      const cutoff = Date.now() - parseDurationMs(sinceArg);
      const wantedProvider = explicitProvider ? normalizeTransferProvider(explicitProvider) : '';
      const candidates = await listLocalTransferableSessions({
        provider: wantedProvider || undefined,
        providerHome: explicitHome || undefined,
        limit: 200,
      });
      const selected = candidates.filter((s) => {
        const ms = Date.parse(s.updatedAt || s.createdAt || '');
        return Number.isFinite(ms) && ms >= cutoff;
      });
      const results: Array<{ sessionId: string; provider: string; ok: boolean; status?: string; error?: string }> = [];
      const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-push-batch-'));
      try {
        for (const item of selected) {
          const prov = normalizeTransferProvider(item.provider);
          const itemId = String(item.id || '');
          if (!prov || !itemId) continue;
          const home = explicitHome ? path.resolve(explicitHome) : (item.providerHomePath || defaultProviderHomePath(prov));
          const located = await locateTransferSource({
            provider: prov,
            sessionId: itemId,
            providerHomePath: home,
            tempRoot,
          });
          if (!located) continue;
          try {
            const pushed = await pushLocatedSourceToRemote({
              curation: await sourceCuration(configDir, located, flags, fork),
              source: located,
              remote,
              remoteHomeId,
              targetWorkspace,
              fork,
              force,
              share: false,
            });
            results.push({
              sessionId: pushed.commit.sessionId,
              provider: pushed.commit.provider,
              ok: true,
              status: pushed.commit.upToDate ? 'up-to-date' : `uploaded ${formatBytes(pushed.commit.uploadedBytes)}`,
            });
          } catch (err) {
            results.push({
              sessionId: itemId,
              provider: prov,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          } finally {
            await located.cleanup();
          }
        }
      } finally {
        await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
      }
      if (jsonOut) {
        console.log(JSON.stringify({ remote: remote.name, results }, null, 2));
      } else {
        for (const r of results) {
          console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.provider}:${r.sessionId} — ${r.ok ? r.status : r.error}`);
        }
      }
      return results.every(r => r.ok) ? 0 : 1;
    }

    const target = positionals[1] || '';
    if (!target) {
      throw new Error(`Target session ID or file path is required.\n${sessionUsage()}`);
    }
    const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-push-'));
    try {
      const source = await resolveLocalTarget({
        target,
        explicitProvider: explicitProvider || undefined,
        explicitProviderHome: explicitHome || undefined,
        tempRoot,
      });
      try {
        const pushed = await pushLocatedSourceToRemote({
          curation: await sourceCuration(configDir, source, flags, fork),
          source,
          remote,
          remoteHomeId,
          targetWorkspace,
          fork,
          force,
          share,
        });
        if (jsonOut) {
          console.log(JSON.stringify({
            remote: remote.name,
            ...pushed.commit,
            url: pushed.viewUrl,
            ...(pushed.shareUrl ? { shareUrl: pushed.shareUrl, shareExpiresAt: pushed.shareExpiresAt } : {}),
          }, null, 2));
        } else {
          const transferSummary = pushed.commit.upToDate
            ? 'already up to date'
            : `+${formatBytes(pushed.commit.uploadedBytes)} / ${formatBytes(pushed.commit.totalBytes)}`;
          console.log(`Synced ${pushed.commit.provider} ${pushed.commit.sessionId} -> ${remote.name} (${transferSummary})`);
          console.log(`Open:  ${pushed.viewUrl}`);
          if (pushed.shareUrl) console.log(`Share: ${pushed.shareUrl}`);
        }
        return 0;
      } finally {
        await source.cleanup();
      }
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (sub === 'pull') {
    const sessionId = positionals[1] || '';
    if (!sessionId) throw new Error(`Session ID is required.\n${sessionUsage()}`);
    const remote = await resolveRemote(configDir, strFlag(flags, 'from') || undefined, strFlag(flags, 'token') || undefined);
    const explicitProvider = strFlag(flags, 'provider');
    const normalizedProvider = explicitProvider ? normalizeTransferProvider(explicitProvider) : '';
    if (explicitProvider && !normalizedProvider) {
      throw new Error(`Unsupported provider "${explicitProvider}".`);
    }
    const provider: TransferProvider | undefined = normalizedProvider || undefined;
    const commit = await runPullFromRemote({
      ...(flags.has('note') ? { note: normalizeSessionNote(strFlag(flags, 'note')) } : {}),
      remote,
      configDir,
      sessionId,
      provider,
      remoteHomeId: strFlag(flags, 'remote-home') || 'default',
      localProviderHome: strFlag(flags, 'provider-home') || undefined,
      targetWorkspace: strFlag(flags, 'workspace') || undefined,
      fork: boolFlag(flags, 'fork'),
      force: boolFlag(flags, 'force'),
      localServer: ctx.readLocalServer?.(configDir) || null,
    });
    if (jsonOut) {
      console.log(JSON.stringify({ remote: remote.name, ...commit }, null, 2));
    } else {
      const summary = commit.upToDate
        ? 'already up to date'
        : `+${formatBytes(commit.uploadedBytes)} / ${formatBytes(commit.totalBytes)}`;
      console.log(`Pulled ${commit.provider} ${commit.sessionId} <- ${remote.name} (${summary})`);
    }
    return 0;
  }

  throw new Error(`Unknown session subcommand "${sub}".\n${sessionUsage()}`);
}
