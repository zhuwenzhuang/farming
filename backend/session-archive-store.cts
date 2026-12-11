'use strict';

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import {
  applySessionCurationPatch,
  normalizeSessionNote,
  normalizeSessionTags,
  parseSessionDisplayPatch,
  type SessionDisplayPatch,
} from '../shared/session-curation.js';
import {
  archiveIdPattern,
  archiveOwnerSchema,
  archiveParticipation,
  archiveParticipationOf,
  archiveScenarioSchema,
  archiveVisibility,
  isArchiveCurated,
  type ArchiveParticipation,
  type ArchiveVisibility,
  type SessionArchiveDetailResponse,
  type SessionArchiveFileEntry,
  type SessionArchiveListResponse,
  type SessionArchivePreviewTurn,
  type SessionArchiveRecord,
} from '../shared/session-archive.js';
import {
  TRANSFER_CHUNK_SIZE_BYTES,
  isAllowedTransferArtifactRole,
  isSafeProviderHomeId,
  isSafeTransferSessionId,
  normalizeTransferProvider,
  sha256File,
  sha256FilePrefix,
  type TransferArtifactRole,
  type TransferProvider,
  type TransferSourceManifest,
} from './session-transfer-adapters.cjs';
import {
  TransferConflictError,
  type FileTransferPlan,
} from './session-transfer-store.cjs';

const MAX_ARCHIVE_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_SINGLE_BLOB_BYTES = 64 * 1024 * 1024;
const STAGING_TTL_MS = 30 * 60 * 1000;
const COMPLETED_OP_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_OP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const SAFE_HOST_RE = /^[A-Za-z0-9._-]{1,128}$/;

interface ArchiveIndexFile {
  version: 1;
  archives: Record<string, SessionArchiveRecord>;
}

export interface ArchivePushNegotiateRequest {
  operationId: string;
  manifest: TransferSourceManifest;
  providerHomeId?: string;
  sourceHost?: string;
  owner?: string;
  visibility?: ArchiveVisibility;
  scenario?: string;
  participation?: ArchiveParticipation;
  humanTurnCount?: number;
  sessionOrigin?: string;
  title?: string;
  tags?: string[];
  note?: string;
  curated?: boolean;
  fillNoteOnly?: boolean;
  forceWhole?: boolean;
  sourceUpdatedAt?: number;
}

export interface ArchivePushNegotiateResponse {
  operationId: string;
  alreadyCommitted?: boolean;
  commitResult?: ArchivePushCommitResponse;
  archiveId: string;
  archiveKey: string;
  provider: TransferProvider;
  sourceHost: string;
  providerHomeId: string;
  sessionId: string;
  upToDate: boolean;
  metadataChanged: boolean;
  plan: FileTransferPlan[];
}

export interface ArchivePushCommitResponse {
  operationId: string;
  archiveId: string;
  archiveKey: string;
  provider: TransferProvider;
  owner: string;
  visibility: ArchiveVisibility;
  scenario: string;
  sourceHost: string;
  providerHomeId: string;
  sessionId: string;
  revision: number;
  upToDate: boolean;
  uploadedBytes: number;
  totalBytes: number;
  tags: string[];
  note: string;
  files: Array<{ role: string; size: number }>;
}

interface ArchiveStagedOperation {
  operationId: string;
  status: 'STAGING' | 'COMMITTING' | 'COMMITTED' | 'FAILED';
  createdAt: number;
  updatedAt: number;
  archiveId: string;
  archiveKey: string;
  provider: TransferProvider;
  owner: string;
  visibility: ArchiveVisibility;
  scenario: string;
  participation?: ArchiveParticipation;
  humanTurnCount?: number;
  sessionOrigin?: string;
  sourceHost: string;
  providerHomeId: string;
  sessionId: string;
  title: string;
  workspace: string;
  gitRemote: string;
  tags: string[];
  note?: string;
  curated?: boolean;
  fillNoteOnly?: boolean;
  sourceUpdatedAt?: number;
  manifest: TransferSourceManifest;
  plan: FileTransferPlan[];
  uploadedBytes: number;
  receivedRoles: Record<string, {
    mode: FileTransferPlan['action'];
    receivedChunks?: number[];
    receivedAppend?: boolean;
    receivedWhole?: boolean;
  }>;
  commitResult?: ArchivePushCommitResponse;
  error?: string;
}

export interface ArchiveListQuery {
  viewer?: string;
  owner?: string;
  visibility?: ArchiveVisibility | 'all';
  scenario?: string;
  participation?: ArchiveParticipation | 'all';
  provider?: string;
  sourceHost?: string;
  workspace?: string;
  tags?: string[];
  hasNote?: boolean;
  curated?: boolean;
  uncurated?: boolean;
  sinceMs?: number;
  q?: string;
  sort?: 'updated' | 'created' | 'size' | 'turns';
  offset?: number;
  limit?: number;
}

function sanitizeOwner(raw?: string): string {
  const value = String(raw || 'default').trim();
  const parsed = archiveOwnerSchema.safeParse(value);
  if (!parsed.success) {
    throw new TransferConflictError(400, 'invalid_owner', `Invalid owner "${value}"`);
  }
  return parsed.data;
}

function sanitizeScenario(raw?: string): string {
  const value = String(raw || 'default').trim();
  const parsed = archiveScenarioSchema.safeParse(value);
  if (!parsed.success) {
    throw new TransferConflictError(400, 'invalid_scenario', `Invalid scenario "${value}"`);
  }
  return parsed.data;
}

function sanitizeVisibility(raw?: string): ArchiveVisibility {
  if (!raw) return 'shared';
  const parsed = archiveVisibility.safeParse(String(raw).trim());
  if (!parsed.success) {
    throw new TransferConflictError(400, 'invalid_visibility', `Invalid visibility "${String(raw)}"`);
  }
  return parsed.data;
}

function sanitizeParticipation(raw?: string): ArchiveParticipation | undefined {
  if (raw === undefined || raw === '') return undefined;
  const parsed = archiveParticipation.safeParse(String(raw).trim());
  if (!parsed.success) {
    throw new TransferConflictError(400, 'invalid_participation', `Invalid participation "${String(raw)}"`);
  }
  return parsed.data;
}

const CODEX_USER_BOILERPLATE_PREFIXES = [
  '<environment_context>',
  '<permissions instructions>',
  '<collaboration_mode>',
  '<user_instructions>',
  '<INSTRUCTIONS>',
  '<subagent_notification>',
  '<turn_aborted>',
  '<skill>',
  '# AGENTS.md instructions',
  'AGENTS.md instructions',
  '<command_sessions>',
];

const AGY_AUTOMATED_EVAL_RE = /^(?:\/(?:plan|goal)\s+)?(?:Reply with exactly OK\b|你是\s*agy\s*独立技术编辑|请用\s*agy\s*对最终稿做独立发布决定|你是\s*agy[。.]\s*(?:只评首屏|请独立决定是否发布)|请冷读同卡\s*A\/B|请用\s*agy\s*独立评审首稿|请独立复核这两组同题的\s*Agent\s*首次设计说明)/i;

function isCodexUserBoilerplate(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed) return true;
  return CODEX_USER_BOILERPLATE_PREFIXES.some(prefix => trimmed.startsWith(prefix));
}

function unwrapAgyUserRequest(raw: string): string {
  let text = raw.trim();
  const match = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (match && match[1]) {
    text = match[1].trim();
  } else if (text.startsWith('<USER_REQUEST>')) {
    text = text.slice('<USER_REQUEST>'.length).trim();
  }
  return text;
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined;
}

export interface SessionParticipationAnalysis {
  participation: ArchiveParticipation;
  humanTurnCount: number;
  sessionOrigin: string;
  sourceUpdatedAt?: number;
}

export async function analyzeSessionFileParticipation(
  provider: TransferProvider,
  filePath: string,
): Promise<SessionParticipationAnalysis> {
  const stat = await fsp.stat(filePath).catch(() => null);
  if (!stat || !stat.isFile()) {
    return { participation: 'human', humanTurnCount: 0, sessionOrigin: `${provider}-unknown` };
  }
  if (provider === 'opencode') {
    return {
      participation: 'human',
      humanTurnCount: 1,
      sessionOrigin: 'opencode',
      sourceUpdatedAt: Math.round(stat.mtimeMs),
    };
  }

  let latestTs: number | undefined;
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  if (provider === 'codex') {
    let sawMeta = false;
    let isSubagent = false;
    let isExec = false;
    let isMcp = false;
    let originator = '';
    let sourceLabel = '';
    let respUserCount = 0;
    let eventUserCount = 0;

    try {
      for await (const rawLine of rl) {
        const line = rawLine.trim();
        if (!line || line[0] !== '{') continue;
        const tsMatch = line.match(/"timestamp"\s*:\s*"([^"]+)"/);
        if (tsMatch?.[1]) {
          const ms = parseTimestampMs(tsMatch[1]);
          if (ms !== undefined && (latestTs === undefined || ms > latestTs)) latestTs = ms;
        }
        const needParse = (!sawMeta && line.includes('"session_meta"'))
          || (!isSubagent && !isExec && !isMcp && (
            line.includes('"user_message"')
            || (line.includes('"response_item"') && line.includes('"user"'))
          ));
        if (!needParse) continue;
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = obj.type;
        const payload = obj.payload && typeof obj.payload === 'object' ? obj.payload as Record<string, unknown> : null;
        if (type === 'session_meta' && payload && !sawMeta) {
          sawMeta = true;
          const src = payload.source;
          originator = typeof payload.originator === 'string' ? payload.originator.trim() : '';
          if ((typeof src === 'object' && src !== null) || src === 'subagent') {
            isSubagent = true;
          } else if (src === 'exec' || originator === 'codex_exec') {
            isExec = true;
          } else if (src === 'mcp') {
            isMcp = true;
          } else if (typeof src === 'string') {
            sourceLabel = src.trim();
          }
        } else if (!isSubagent && !isExec && !isMcp && payload) {
          if (type === 'response_item' && payload.type === 'message' && payload.role === 'user') {
            const text = extractTextFromContent(payload.content);
            if (!isCodexUserBoilerplate(text)) respUserCount += 1;
          } else if (type === 'event_msg' && payload.type === 'user_message') {
            if (typeof payload.message === 'string' && payload.message.trim()) {
              eventUserCount += 1;
            }
          }
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    if (isSubagent) {
      return { participation: 'autonomous', humanTurnCount: 0, sessionOrigin: 'codex-subagent', ...(latestTs ? { sourceUpdatedAt: latestTs } : {}) };
    }
    if (isExec) {
      return { participation: 'autonomous', humanTurnCount: 0, sessionOrigin: 'codex-exec', ...(latestTs ? { sourceUpdatedAt: latestTs } : {}) };
    }
    if (isMcp) {
      return { participation: 'autonomous', humanTurnCount: 0, sessionOrigin: 'codex-mcp', ...(latestTs ? { sourceUpdatedAt: latestTs } : {}) };
    }
    const humanTurnCount = respUserCount > 0 ? respUserCount : eventUserCount;
    const rawOrigin = originator || (sourceLabel ? `codex-${sourceLabel}` : 'codex-interactive');
    return {
      participation: humanTurnCount > 0 ? 'human' : 'autonomous',
      humanTurnCount,
      sessionOrigin: rawOrigin.slice(0, 64),
      ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
    };
  }

  if (provider === 'agy') {
    let lineIndex = 0;
    let hasBrowserStep = false;
    let userExplicitCount = 0;
    let firstUserPrompt = '';

    try {
      for await (const rawLine of rl) {
        const line = rawLine.trim();
        if (!line || line[0] !== '{') continue;
        if (lineIndex < 8 && (line.includes('[Browser Step') || line.includes('browser_subagent'))) {
          hasBrowserStep = true;
        }
        lineIndex += 1;
        const tsMatch = line.match(/"(?:created_at|timestamp)"\s*:\s*"([^"]+)"/);
        if (tsMatch?.[1]) {
          const ms = parseTimestampMs(tsMatch[1]);
          if (ms !== undefined && (latestTs === undefined || ms > latestTs)) latestTs = ms;
        }
        if (!line.includes('"USER_INPUT"') || !line.includes('"USER_EXPLICIT"')) continue;
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT') {
          userExplicitCount += 1;
          if (userExplicitCount === 1 && typeof obj.content === 'string') {
            firstUserPrompt = unwrapAgyUserRequest(obj.content);
          }
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    if (userExplicitCount === 0) {
      return {
        participation: 'autonomous',
        humanTurnCount: 0,
        sessionOrigin: hasBrowserStep ? 'agy-browser-subagent' : 'agy-subagent',
        ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
      };
    }
    if (userExplicitCount === 1 && AGY_AUTOMATED_EVAL_RE.test(firstUserPrompt)) {
      return {
        participation: 'autonomous',
        humanTurnCount: 0,
        sessionOrigin: 'agy-automated-eval',
        ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
      };
    }
    return {
      participation: 'human',
      humanTurnCount: userExplicitCount,
      sessionOrigin: 'agy-interactive',
      ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
    };
  }

  // Claude transcript JSONL
  let isSidechain = false;
  let sawAnyRecord = false;
  let userTurnCount = 0;
  try {
    for await (const rawLine of rl) {
      const line = rawLine.trim();
      if (!line || line[0] !== '{') continue;
      const tsMatch = line.match(/"timestamp"\s*:\s*"([^"]+)"/);
      if (tsMatch?.[1]) {
        const ms = parseTimestampMs(tsMatch[1]);
        if (ms !== undefined && (latestTs === undefined || ms > latestTs)) latestTs = ms;
      }
      if (!line.includes('"user"') && !line.includes('"isSidechain"')) continue;
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (!sawAnyRecord) {
        sawAnyRecord = true;
        if (obj.isSidechain === true) isSidechain = true;
      }
      if (obj.type === 'user' && obj.isMeta !== true && obj.isSidechain !== true) {
        const message = obj.message && typeof obj.message === 'object' ? obj.message as Record<string, unknown> : null;
        const content = message?.content;
        const hasText = typeof content === 'string'
          ? Boolean(content.trim())
          : Array.isArray(content) && content.some(part => {
            if (typeof part === 'string') return Boolean(part.trim());
            if (part && typeof part === 'object') {
              const p = part as Record<string, unknown>;
              return p.type !== 'tool_result' && typeof p.text === 'string' && Boolean(p.text.trim());
            }
            return false;
          });
        if (hasText) userTurnCount += 1;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  if (isSidechain || userTurnCount === 0) {
    return {
      participation: 'autonomous',
      humanTurnCount: 0,
      sessionOrigin: isSidechain ? 'claude-subagent' : 'claude-autonomous',
      ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
    };
  }
  return {
    participation: 'human',
    humanTurnCount: userTurnCount,
    sessionOrigin: 'claude-interactive',
    ...(latestTs ? { sourceUpdatedAt: latestTs } : {}),
  };
}

function canViewerReadArchive(record: SessionArchiveRecord, viewer?: string): boolean {
  const vis = record.visibility || 'shared';
  const owner = record.owner || 'default';
  if (vis !== 'private') return true;
  if (!viewer) return owner === 'default';
  return owner === viewer;
}

function canViewerMutateArchive(record: SessionArchiveRecord, viewer?: string): boolean {
  const owner = record.owner || 'default';
  if (!viewer) return owner === 'default';
  if (record.visibility === 'private') return owner === viewer;
  return owner === viewer || owner === 'default';
}

function sanitizeSourceHost(raw?: string): string {
  const cleaned = String(raw || 'local')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
  return cleaned && SAFE_HOST_RE.test(cleaned) ? cleaned : 'local';
}

export function buildArchiveKey(
  provider: TransferProvider,
  sourceHost: string,
  providerHomeId: string,
  sessionId: string,
  owner = 'default',
): string {
  return owner === 'default'
    ? `${provider}:${sourceHost}:${providerHomeId}:${sessionId}`
    : `${owner}:${provider}:${sourceHost}:${providerHomeId}:${sessionId}`;
}

export function deriveArchiveId(archiveKey: string): string {
  const digest = crypto.createHash('sha256').update(archiveKey).digest('hex').slice(0, 16);
  return `arc-${digest}`;
}

function fileExtensionForRole(role: TransferArtifactRole): string {
  if (role === 'codex-rollout' || role === 'claude-transcript' || role === 'agy-transcript' || role === 'agy-transcript-full') {
    return '.jsonl';
  }
  if (role === 'agy-db') return '.db';
  if (role === 'opencode-export') return '.json';
  return '.bin';
}

function gunzipBounded(buffer: Buffer, maxOutputBytes: number): Buffer {
  const out = zlib.gunzipSync(buffer, { maxOutputLength: maxOutputBytes });
  if (out.length > maxOutputBytes) {
    throw new TransferConflictError(413, 'payload_too_large', 'Decompressed blob exceeds maximum allowed size');
  }
  return out;
}

function isContainedPath(rootDir: string, candidate: string): boolean {
  const rel = path.relative(rootDir, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function copyFileBounded(src: string, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(src, dest);
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (typeof part === 'string') parts.push(part);
      else if (part && typeof part === 'object') {
        const rec = part as Record<string, unknown>;
        if (typeof rec.text === 'string') parts.push(rec.text);
        else if (typeof rec.content === 'string') parts.push(rec.content);
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

async function bestEffortPreviewFile(
  filePath: string,
  maxTurns = 40,
): Promise<{ turns: SessionArchivePreviewTurn[]; truncated: boolean; note?: string }> {
  const stat = await fsp.stat(filePath).catch(() => null);
  if (!stat || !stat.isFile()) {
    return { turns: [], truncated: false, note: 'Raw file unavailable.' };
  }
  // Bounded read: at most 1 MiB from head + tail so huge traces never OOM preview.
  const maxBytes = 512 * 1024;
  let text = '';
  let truncated = false;
  if (stat.size <= maxBytes * 2) {
    text = await fsp.readFile(filePath, 'utf8');
  } else {
    truncated = true;
    const handle = await fsp.open(filePath, 'r');
    try {
      const head = Buffer.alloc(maxBytes);
      const tail = Buffer.alloc(maxBytes);
      const headRead = await handle.read(head, 0, maxBytes, 0);
      const tailRead = await handle.read(tail, 0, maxBytes, Math.max(0, stat.size - maxBytes));
      text = `${head.subarray(0, headRead.bytesRead).toString('utf8')}\n${tail.subarray(0, tailRead.bytesRead).toString('utf8')}`;
    } finally {
      await handle.close();
    }
  }

  const turns: SessionArchivePreviewTurn[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const ts = typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined;
    // Codex response_item / event_msg shape
    if (parsed.type === 'response_item' && parsed.payload && typeof parsed.payload === 'object') {
      const payload = parsed.payload as Record<string, unknown>;
      if (payload.type === 'message' && typeof payload.role === 'string') {
        const body = extractTextFromContent(payload.content);
        if (body) turns.push({ role: payload.role, text: body.slice(0, 1200), ...(ts ? { timestamp: ts } : {}) });
      }
      continue;
    }
    if (parsed.type === 'event_msg' && parsed.payload && typeof parsed.payload === 'object') {
      const payload = parsed.payload as Record<string, unknown>;
      if (payload.type === 'user_message' && typeof payload.message === 'string' && payload.message.trim()) {
        turns.push({ role: 'user', text: payload.message.trim().slice(0, 1200), ...(ts ? { timestamp: ts } : {}) });
      } else if (payload.type === 'agent_message' && typeof payload.message === 'string' && payload.message.trim()) {
        turns.push({ role: 'assistant', text: payload.message.trim().slice(0, 1200), ...(ts ? { timestamp: ts } : {}) });
      }
      continue;
    }
    // Claude / generic JSONL shape
    if ((parsed.type === 'user' || parsed.type === 'assistant') && parsed.message && typeof parsed.message === 'object') {
      const message = parsed.message as Record<string, unknown>;
      const body = extractTextFromContent(message.content);
      if (body) turns.push({ role: String(parsed.type), text: body.slice(0, 1200), ...(ts ? { timestamp: ts } : {}) });
      continue;
    }
    // Antigravity (agy) transcript.jsonl shape
    if (parsed.type === 'USER_INPUT' && typeof parsed.content === 'string' && parsed.content.trim()) {
      const createdAt = typeof parsed.created_at === 'string' ? parsed.created_at : ts;
      turns.push({ role: 'user', text: parsed.content.trim().slice(0, 1200), ...(createdAt ? { timestamp: createdAt } : {}) });
      continue;
    }
    if (parsed.type === 'PLANNER_RESPONSE') {
      const rawBody = typeof parsed.response === 'string' && parsed.response.trim()
        ? parsed.response.trim()
        : typeof parsed.content === 'string' && parsed.content.trim()
          ? parsed.content.trim()
          : '';
      if (rawBody) {
        const createdAt = typeof parsed.created_at === 'string' ? parsed.created_at : ts;
        turns.push({ role: 'assistant', text: rawBody.slice(0, 1200), ...(createdAt ? { timestamp: createdAt } : {}) });
      }
      continue;
    }
    if (typeof parsed.role === 'string') {
      const body = extractTextFromContent(parsed.content ?? parsed.text);
      if (body) turns.push({ role: parsed.role, text: body.slice(0, 1200), ...(ts ? { timestamp: ts } : {}) });
    }
  }

  if (turns.length > maxTurns) {
    truncated = true;
    return {
      turns: turns.slice(turns.length - maxTurns),
      truncated,
      note: 'Best-effort tail preview of raw JSONL trace.',
    };
  }
  return { turns, truncated };
}

export class SessionArchiveStore {
  readonly rootDir: string;
  readonly indexPath: string;
  readonly blobsDir: string;
  readonly stagingDir: string;
  private indexWriteQueue: Promise<unknown> = Promise.resolve();
  private readonly opQueues = new Map<string, Promise<unknown>>();
  private readonly keyLocks = new Map<string, Promise<unknown>>();

  constructor(configDir: string) {
    this.rootDir = path.join(configDir, 'session-archives');
    this.indexPath = path.join(this.rootDir, 'index.json');
    this.blobsDir = path.join(this.rootDir, 'blobs');
    this.stagingDir = path.join(this.rootDir, 'staging');
  }

  private async ensureDirs(): Promise<void> {
    await fsp.mkdir(this.blobsDir, { recursive: true, mode: 0o700 });
    await fsp.mkdir(this.stagingDir, { recursive: true, mode: 0o700 });
  }

  private enqueueIndex<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.indexWriteQueue.then(fn, fn);
    this.indexWriteQueue = next.catch(() => {});
    return next;
  }

  private enqueueOp<T>(operationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.opQueues.get(operationId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.catch(() => {});
    this.opQueues.set(operationId, settled);
    void settled.finally(() => {
      if (this.opQueues.get(operationId) === settled) {
        this.opQueues.delete(operationId);
      }
    });
    return next;
  }

  private enqueueArchiveKey<T>(archiveKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.keyLocks.get(archiveKey) || Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.catch(() => {});
    this.keyLocks.set(archiveKey, settled);
    void settled.finally(() => {
      if (this.keyLocks.get(archiveKey) === settled) {
        this.keyLocks.delete(archiveKey);
      }
    });
    return next;
  }

  private async readIndex(): Promise<ArchiveIndexFile> {
    try {
      const raw = await fsp.readFile(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as ArchiveIndexFile;
      if (parsed && parsed.version === 1 && parsed.archives && typeof parsed.archives === 'object') {
        return parsed;
      }
    } catch {
      // Fresh store
    }
    return { version: 1, archives: {} };
  }

  private async writeIndex(index: ArchiveIndexFile): Promise<void> {
    await this.ensureDirs();
    await atomicWriteJsonAsync(this.indexPath, index, { mode: 0o600 });
  }

  private opJsonPath(operationId: string): string {
    return path.join(this.stagingDir, `${operationId}.json`);
  }

  private opDirPath(operationId: string): string {
    return path.join(this.stagingDir, operationId);
  }

  private async readOp(operationId: string): Promise<ArchiveStagedOperation | null> {
    try {
      const raw = await fsp.readFile(this.opJsonPath(operationId), 'utf8');
      return JSON.parse(raw) as ArchiveStagedOperation;
    } catch {
      return null;
    }
  }

  private async writeOp(op: ArchiveStagedOperation): Promise<void> {
    await this.ensureDirs();
    op.updatedAt = Date.now();
    await atomicWriteJsonAsync(this.opJsonPath(op.operationId), op, { mode: 0o600 });
  }

  archiveDir(archiveId: string): string {
    if (!archiveIdPattern.test(archiveId)) {
      throw new TransferConflictError(400, 'invalid_archive_id', `Invalid archiveId "${archiveId}"`);
    }
    return path.join(this.blobsDir, archiveId);
  }

  async recoverInterruptedOperations(): Promise<void> {
    await this.ensureDirs();
    const entries = await fsp.readdir(this.stagingDir).catch(() => []);
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const opId = entry.slice(0, -'.json'.length);
      if (!SAFE_OP_ID_RE.test(opId)) continue;
      const op = await this.readOp(opId);
      if (!op) continue;
      if (op.status === 'COMMITTING') {
        try {
          await this.finishCommitUnlocked(op);
        } catch (caught) {
          op.status = 'FAILED';
          op.error = caught instanceof Error ? caught.message : String(caught);
          await this.writeOp(op);
        }
        continue;
      }
      const ttl = op.status === 'COMMITTED' ? COMPLETED_OP_TTL_MS : STAGING_TTL_MS;
      if (now - op.updatedAt > ttl) {
        await fsp.rm(this.opDirPath(opId), { recursive: true, force: true }).catch(() => {});
        await fsp.rm(this.opJsonPath(opId), { force: true }).catch(() => {});
      }
    }
  }

  async negotiatePush(req: ArchivePushNegotiateRequest): Promise<ArchivePushNegotiateResponse> {
    if (!req || typeof req !== 'object') {
      throw new TransferConflictError(400, 'invalid_request', 'Missing request body');
    }
    const operationId = String(req.operationId || '').trim();
    if (!SAFE_OP_ID_RE.test(operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', 'Invalid operationId');
    }
    const existingOp = await this.readOp(operationId);
    if (existingOp) {
      if (existingOp.status === 'COMMITTED' && existingOp.commitResult) {
        return {
          operationId,
          alreadyCommitted: true,
          commitResult: existingOp.commitResult,
          archiveId: existingOp.archiveId,
          archiveKey: existingOp.archiveKey,
          provider: existingOp.provider,
          sourceHost: existingOp.sourceHost,
          providerHomeId: existingOp.providerHomeId,
          sessionId: existingOp.sessionId,
          upToDate: existingOp.commitResult.upToDate,
          metadataChanged: false,
          plan: existingOp.plan,
        };
      }
      throw new TransferConflictError(409, 'operation_in_progress', `Operation "${operationId}" already exists (${existingOp.status})`);
    }

    const manifest = req.manifest;
    if (!manifest || typeof manifest !== 'object') {
      throw new TransferConflictError(400, 'invalid_manifest', 'Missing manifest');
    }
    const provider = normalizeTransferProvider(manifest.provider);
    if (!provider) {
      throw new TransferConflictError(400, 'unsupported_provider', `Unsupported provider "${String(manifest.provider)}"`);
    }
    const sessionId = String(manifest.sessionId || '').trim();
    if (!isSafeTransferSessionId(sessionId)) {
      throw new TransferConflictError(400, 'invalid_session_id', `Unsafe session ID "${sessionId}"`);
    }
    const providerHomeId = String(req.providerHomeId || 'default').trim();
    if (!isSafeProviderHomeId(providerHomeId)) {
      throw new TransferConflictError(400, 'invalid_provider_home', `Invalid providerHomeId "${providerHomeId}"`);
    }
    const sourceHost = sanitizeSourceHost(req.sourceHost);

    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new TransferConflictError(400, 'empty_manifest', 'Manifest must include at least one file');
    }
    let totalBytes = 0;
    const seenRoles = new Set<string>();
    for (const file of manifest.files) {
      if (!isAllowedTransferArtifactRole(file.role)) {
        throw new TransferConflictError(400, 'invalid_role', `Unsupported file role "${String(file.role)}"`);
      }
      if (seenRoles.has(file.role)) {
        throw new TransferConflictError(400, 'duplicate_role', `Duplicate role "${file.role}"`);
      }
      seenRoles.add(file.role);
      if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_SINGLE_BLOB_BYTES) {
        throw new TransferConflictError(413, 'file_too_large', `File "${file.role}" exceeds size limit`);
      }
      totalBytes += file.size;
    }
    if (totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
      throw new TransferConflictError(413, 'archive_too_large', 'Total archive size exceeds 512 MiB limit');
    }

    const normalizedTags = Array.isArray(req.tags) ? normalizeSessionTags(req.tags) : [];
    const normalizedNote = typeof req.note === 'string' ? normalizeSessionNote(req.note) : undefined;
    const owner = sanitizeOwner(req.owner);
    const visibility = sanitizeVisibility(req.visibility);
    const scenario = sanitizeScenario(req.scenario);
    const explicitParticipation = sanitizeParticipation(req.participation);
    const explicitHumanTurns = typeof req.humanTurnCount === 'number' && Number.isInteger(req.humanTurnCount) && req.humanTurnCount >= 0
      ? req.humanTurnCount
      : undefined;
    const explicitSessionOrigin = typeof req.sessionOrigin === 'string' && req.sessionOrigin.trim()
      ? req.sessionOrigin.trim().slice(0, 64)
      : undefined;
    const explicitCurated = typeof req.curated === 'boolean' ? req.curated : undefined;
    const archiveKey = buildArchiveKey(provider, sourceHost, providerHomeId, sessionId, owner);
    const archiveId = deriveArchiveId(archiveKey);

    await this.ensureDirs();
    const index = await this.readIndex();
    const existing = index.archives[archiveId];

    const plan: FileTransferPlan[] = [];
    for (const file of manifest.files) {
      const prev = existing?.files?.[file.role];
      const existingPath = prev ? path.join(this.archiveDir(archiveId), prev.relPath) : '';
      const destExists = existingPath ? fs.existsSync(existingPath) : false;

      if (prev && destExists && prev.size === file.size && prev.sourceSha256 === file.sha256) {
        plan.push({
          role: file.role,
          mode: file.mode,
          action: 'skip',
          expectedDestSha256: prev.sourceSha256,
          expectedBytes: 0,
        });
        continue;
      }

      if (
        !req.forceWhole
        && prev
        && destExists
        && file.mode === 'append'
        && file.size > prev.size
      ) {
        plan.push({
          role: file.role,
          mode: file.mode,
          action: 'append',
          baseSourceOffset: prev.size,
          baseSourceSha256: prev.sourceSha256,
          expectedDestSha256: prev.sourceSha256,
          expectedBytes: file.size - prev.size,
        });
        continue;
      }

      if (
        !req.forceWhole
        && prev
        && destExists
        && file.mode === 'chunked'
        && prev.chunkSize
        && file.chunkSize === prev.chunkSize
        && Array.isArray(prev.chunkHashes)
        && Array.isArray(file.chunkHashes)
      ) {
        const missingChunks: number[] = [];
        for (let i = 0; i < file.chunkHashes.length; i++) {
          if (prev.chunkHashes[i] !== file.chunkHashes[i]) {
            missingChunks.push(i);
          }
        }
        const chunkBytes = missingChunks.reduce((sum, idx) => {
          const start = idx * (file.chunkSize || TRANSFER_CHUNK_SIZE_BYTES);
          return sum + Math.min(file.chunkSize || TRANSFER_CHUNK_SIZE_BYTES, Math.max(0, file.size - start));
        }, 0);
        if (missingChunks.length === 0 && file.size === prev.size) {
          plan.push({
            role: file.role,
            mode: file.mode,
            action: 'skip',
            expectedDestSha256: prev.sourceSha256,
            expectedBytes: 0,
          });
        } else {
          plan.push({
            role: file.role,
            mode: file.mode,
            action: 'chunked',
            expectedDestSha256: prev.sourceSha256,
            missingChunks,
            chunkSize: file.chunkSize,
            expectedBytes: chunkBytes,
          });
        }
        continue;
      }

      plan.push({
        role: file.role,
        mode: file.mode,
        action: 'whole',
        expectedDestSha256: destExists && prev ? prev.sourceSha256 : null,
        expectedBytes: file.size,
      });
    }

    const upToDate = plan.every(step => step.action === 'skip');
    const mergedTags = normalizeSessionTags([...(existing?.tags || []), ...normalizedTags]);
    const tagsChanged = JSON.stringify(mergedTags) !== JSON.stringify(existing?.tags || []);
    const effectiveNote = normalizedNote !== undefined
      ? (req.fillNoteOnly && existing?.note ? existing.note : normalizedNote)
      : (existing?.note || '');
    const noteChanged = effectiveNote !== (existing?.note || '');
    const participationChanged = explicitParticipation !== undefined && explicitParticipation !== existing?.participation;
    const metadataChanged = !existing || tagsChanged || noteChanged || participationChanged;

    const op: ArchiveStagedOperation = {
      operationId,
      status: 'STAGING',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      archiveId,
      archiveKey,
      provider,
      owner,
      visibility: req.visibility ? visibility : (existing?.visibility || visibility),
      scenario: req.scenario ? scenario : (existing?.scenario || scenario),
      ...(explicitParticipation ? { participation: explicitParticipation } : {}),
      ...(explicitHumanTurns !== undefined ? { humanTurnCount: explicitHumanTurns } : {}),
      ...(explicitSessionOrigin ? { sessionOrigin: explicitSessionOrigin } : {}),
      sourceHost,
      providerHomeId,
      sessionId,
      title: String(req.title || manifest.title || existing?.title || '').trim().slice(0, 512),
      workspace: String(manifest.sourceWorkspace || existing?.workspace || '').trim().slice(0, 1024),
      gitRemote: String(manifest.gitHint?.remoteUrl || existing?.gitRemote || '').trim().slice(0, 512),
      tags: normalizedTags,
      ...(normalizedNote !== undefined ? { note: normalizedNote } : {}),
      ...(explicitCurated !== undefined ? { curated: explicitCurated } : {}),
      ...(req.fillNoteOnly ? { fillNoteOnly: true } : {}),
      ...(typeof req.sourceUpdatedAt === 'number' && Number.isFinite(req.sourceUpdatedAt)
        ? { sourceUpdatedAt: Math.max(0, Math.round(req.sourceUpdatedAt)) }
        : {}),
      manifest,
      plan,
      uploadedBytes: 0,
      receivedRoles: {},
    };
    await fsp.mkdir(this.opDirPath(operationId), { recursive: true, mode: 0o700 });
    await this.writeOp(op);

    return {
      operationId,
      archiveId,
      archiveKey,
      provider,
      sourceHost,
      providerHomeId,
      sessionId,
      upToDate,
      metadataChanged,
      plan,
    };
  }

  async writePushBlob(params: {
    operationId: string;
    role: TransferArtifactRole;
    kind: 'whole' | 'append' | 'chunk';
    chunkIndex?: number;
    offset?: number;
    body: Buffer;
    contentEncoding?: string;
    viewer?: string;
  }): Promise<{ ok: true; storedBytes: number }> {
    const operationId = String(params.operationId || '').trim();
    if (!SAFE_OP_ID_RE.test(operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', 'Invalid operationId');
    }
    if (!isAllowedTransferArtifactRole(params.role)) {
      throw new TransferConflictError(400, 'invalid_role', `Invalid role "${String(params.role)}"`);
    }

    return this.enqueueOp(operationId, async () => {
      const op = await this.readOp(operationId);
      if (!op) {
        throw new TransferConflictError(404, 'unknown_operation', `Unknown archive operation "${operationId}"`);
      }
      if (params.viewer && op.owner && op.owner !== params.viewer) {
        throw new TransferConflictError(403, 'forbidden_operation', 'Only the owner of this upload operation may upload blobs to it.');
      }
      if (op.status !== 'STAGING') {
        throw new TransferConflictError(409, 'invalid_state', `Operation "${operationId}" is ${op.status}`);
      }
      const step = op.plan.find(p => p.role === params.role);
      if (!step) {
        throw new TransferConflictError(400, 'unexpected_role', `Role "${params.role}" not in plan`);
      }
      const raw = params.contentEncoding === 'gzip'
        ? gunzipBounded(params.body, MAX_SINGLE_BLOB_BYTES)
        : params.body;
      if (raw.length > MAX_SINGLE_BLOB_BYTES) {
        throw new TransferConflictError(413, 'payload_too_large', 'Blob exceeds 64 MiB limit');
      }

      const roleDir = path.join(this.opDirPath(operationId), params.role);
      await fsp.mkdir(roleDir, { recursive: true, mode: 0o700 });
      const rec = op.receivedRoles[params.role] || { mode: step.action };

      if (params.kind === 'whole') {
        if (step.action !== 'whole') {
          throw new TransferConflictError(400, 'plan_mismatch', `Expected ${step.action}, got whole`);
        }
        await fsp.writeFile(path.join(roleDir, 'whole.bin'), raw, { mode: 0o600 });
        rec.receivedWhole = true;
      } else if (params.kind === 'append') {
        if (step.action !== 'append') {
          throw new TransferConflictError(400, 'plan_mismatch', `Expected ${step.action}, got append`);
        }
        if (params.offset !== step.baseSourceOffset) {
          throw new TransferConflictError(409, 'offset_mismatch', `Expected offset ${String(step.baseSourceOffset)}, got ${String(params.offset)}`);
        }
        await fsp.writeFile(path.join(roleDir, 'append.bin'), raw, { mode: 0o600 });
        rec.receivedAppend = true;
      } else if (params.kind === 'chunk') {
        if (step.action !== 'chunked') {
          throw new TransferConflictError(400, 'plan_mismatch', `Expected ${step.action}, got chunk`);
        }
        const idx = params.chunkIndex;
        if (idx === undefined || !Number.isInteger(idx) || !step.missingChunks?.includes(idx)) {
          throw new TransferConflictError(400, 'invalid_chunk', `Unexpected chunk index ${String(idx)}`);
        }
        await fsp.writeFile(path.join(roleDir, `chunk-${idx}.bin`), raw, { mode: 0o600 });
        const set = new Set(rec.receivedChunks || []);
        set.add(idx);
        rec.receivedChunks = [...set].sort((a, b) => a - b);
      } else {
        throw new TransferConflictError(400, 'invalid_kind', `Unsupported blob kind "${String(params.kind)}"`);
      }

      op.receivedRoles[params.role] = rec;
      op.uploadedBytes += raw.length;
      await this.writeOp(op);
      return { ok: true as const, storedBytes: raw.length };
    });
  }

  async commitPush(operationIdRaw: string, viewer?: string): Promise<ArchivePushCommitResponse> {
    const operationId = String(operationIdRaw || '').trim();
    if (!SAFE_OP_ID_RE.test(operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', 'Invalid operationId');
    }

    return this.enqueueOp(operationId, async () => {
      const op = await this.readOp(operationId);
      if (!op) {
        throw new TransferConflictError(404, 'unknown_operation', `Unknown archive operation "${operationId}"`);
      }
      if (viewer && op.owner && op.owner !== viewer) {
        throw new TransferConflictError(403, 'forbidden_operation', 'Only the owner of this upload operation may commit it.');
      }
      if (op.status === 'COMMITTED' && op.commitResult) {
        return op.commitResult;
      }
      if (op.status === 'FAILED') {
        throw new TransferConflictError(409, 'operation_failed', op.error || 'Archive operation failed');
      }
      return this.enqueueArchiveKey(op.archiveKey, async () => {
        const fresh = await this.readOp(operationId);
        if (!fresh) {
          throw new TransferConflictError(404, 'unknown_operation', `Unknown archive operation "${operationId}"`);
        }
        if (fresh.status === 'COMMITTED' && fresh.commitResult) {
          return fresh.commitResult;
        }
        fresh.status = 'COMMITTING';
        await this.writeOp(fresh);
        try {
          return await this.finishCommitUnlocked(fresh);
        } catch (caught) {
          fresh.status = 'FAILED';
          fresh.error = caught instanceof Error ? caught.message : String(caught);
          await this.writeOp(fresh);
          throw caught;
        }
      });
    });
  }

  private async finishCommitUnlocked(op: ArchiveStagedOperation): Promise<ArchivePushCommitResponse> {
    const index = await this.readIndex();
    const existing = index.archives[op.archiveId];
    const archiveRoot = this.archiveDir(op.archiveId);
    const filesDir = path.join(archiveRoot, 'files');
    await fsp.mkdir(filesDir, { recursive: true, mode: 0o700 });

    const nextFiles: Record<string, SessionArchiveFileEntry> = {};
    const stagedSwaps: Array<{ tempPath: string; finalPath: string }> = [];
    let anyFileChanged = false;

    for (const fileDesc of op.manifest.files) {
      const step = op.plan.find(p => p.role === fileDesc.role);
      if (!step) {
        throw new TransferConflictError(500, 'missing_plan', `Missing plan for role "${fileDesc.role}"`);
      }
      const ext = fileExtensionForRole(fileDesc.role);
      const relPath = `files/${fileDesc.role}${ext}`;
      const finalPath = path.join(archiveRoot, relPath);
      const prevEntry = existing?.files?.[fileDesc.role];
      const prevPath = prevEntry ? path.join(archiveRoot, prevEntry.relPath) : '';

      if (step.action === 'skip') {
        if (!prevEntry || !fs.existsSync(prevPath)) {
          throw new TransferConflictError(409, 'destination_missing', `Archived file "${fileDesc.role}" missing before commit`);
        }
        nextFiles[fileDesc.role] = prevEntry;
        continue;
      }

      anyFileChanged = true;
      const roleDir = path.join(this.opDirPath(op.operationId), fileDesc.role);
      const assembledPath = path.join(roleDir, 'assembled.bin');
      const rec = op.receivedRoles[fileDesc.role];

      if (step.action === 'whole') {
        if (!rec?.receivedWhole) {
          throw new TransferConflictError(400, 'incomplete_upload', `Missing whole blob for "${fileDesc.role}"`);
        }
        await copyFileBounded(path.join(roleDir, 'whole.bin'), assembledPath);
      } else if (step.action === 'append') {
        if (!rec?.receivedAppend) {
          throw new TransferConflictError(400, 'incomplete_upload', `Missing append blob for "${fileDesc.role}"`);
        }
        if (!prevEntry || !fs.existsSync(prevPath)) {
          throw new TransferConflictError(409, 'destination_missing', `Base file "${fileDesc.role}" missing for append`);
        }
        const { sha256: currentSha } = await sha256File(prevPath);
        if (step.expectedDestSha256 && currentSha !== step.expectedDestSha256) {
          throw new TransferConflictError(409, 'destination_changed', `Archived file "${fileDesc.role}" changed concurrently`);
        }
        await copyFileBounded(prevPath, assembledPath);
        const delta = await fsp.readFile(path.join(roleDir, 'append.bin'));
        await fsp.appendFile(assembledPath, delta);
      } else if (step.action === 'chunked') {
        const expected = step.missingChunks || [];
        const received = rec?.receivedChunks || [];
        if (expected.length !== received.length || expected.some((val, i) => received[i] !== val)) {
          throw new TransferConflictError(400, 'incomplete_upload', `Missing chunks for "${fileDesc.role}"`);
        }
        if (!prevEntry || !fs.existsSync(prevPath)) {
          throw new TransferConflictError(409, 'destination_missing', `Base file "${fileDesc.role}" missing for chunked update`);
        }
        await copyFileBounded(prevPath, assembledPath);
        const chunkSize = step.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
        const handle = await fsp.open(assembledPath, 'r+');
        try {
          for (const idx of expected) {
            const chunkBuf = await fsp.readFile(path.join(roleDir, `chunk-${idx}.bin`));
            await handle.write(chunkBuf, 0, chunkBuf.length, idx * chunkSize);
          }
          await handle.truncate(fileDesc.size);
        } finally {
          await handle.close();
        }
      }

      const assembledStat = await fsp.stat(assembledPath);
      const { sha256: assembledSha } = await sha256File(assembledPath);
      if (assembledStat.size !== fileDesc.size || assembledSha !== fileDesc.sha256) {
        // Also double check prefix for clarity in error message
        const prefixCheck = step.baseSourceOffset
          ? await sha256FilePrefix(assembledPath, step.baseSourceOffset).catch(() => '')
          : '';
        throw new TransferConflictError(
          409,
          'checksum_mismatch',
          `Integrity check failed for "${fileDesc.role}" (got size=${assembledStat.size}, expected=${fileDesc.size}${prefixCheck ? `, prefix=${prefixCheck.slice(0, 8)}` : ''})`,
        );
      }

      const tempSwap = path.join(filesDir, `.${fileDesc.role}.${op.operationId}.tmp`);
      await fsp.copyFile(assembledPath, tempSwap);
      stagedSwaps.push({ tempPath: tempSwap, finalPath });

      nextFiles[fileDesc.role] = {
        role: fileDesc.role,
        mode: fileDesc.mode,
        relPath,
        size: fileDesc.size,
        sourceSha256: fileDesc.sha256,
        ...(fileDesc.chunkSize ? { chunkSize: fileDesc.chunkSize } : {}),
        ...(fileDesc.chunkHashes ? { chunkHashes: fileDesc.chunkHashes } : {}),
      };
    }

    for (const swap of stagedSwaps) {
      await fsp.rename(swap.tempPath, swap.finalPath);
    }

    const now = Date.now();
    const mergedTags = normalizeSessionTags([...(existing?.tags || []), ...op.tags]);
    const nextNote = op.note !== undefined
      ? (op.fillNoteOnly && existing?.note ? existing.note : op.note)
      : (existing?.note || '');
    const curationChanged = JSON.stringify(mergedTags) !== JSON.stringify(existing?.tags || [])
      || nextNote !== (existing?.note || '');
    const totalBytes = Object.values(nextFiles).reduce((sum, entry) => sum + entry.size, 0);

    const primaryEntry = nextFiles['codex-rollout']
      || nextFiles['agy-transcript']
      || nextFiles['agy-transcript-full']
      || nextFiles['claude-transcript'];
    let analyzed: SessionParticipationAnalysis | null = null;
    if (
      primaryEntry
      && (anyFileChanged || !existing?.participation || existing.humanTurnCount === undefined || !existing.sessionOrigin)
    ) {
      analyzed = await analyzeSessionFileParticipation(op.provider, path.join(archiveRoot, primaryEntry.relPath));
    }

    const participation: ArchiveParticipation = op.participation
      || (!anyFileChanged && existing?.participation ? existing.participation : undefined)
      || analyzed?.participation
      || existing?.participation
      || 'human';
    const humanTurnCount = op.humanTurnCount !== undefined
      ? op.humanTurnCount
      : (participation === 'autonomous'
        ? 0
        : (analyzed?.humanTurnCount ?? existing?.humanTurnCount));
    const sessionOrigin = op.sessionOrigin
      || analyzed?.sessionOrigin
      || existing?.sessionOrigin;
    const effectiveSourceUpdatedAt = op.sourceUpdatedAt !== undefined
      ? op.sourceUpdatedAt
      : (analyzed?.sourceUpdatedAt ?? existing?.sourceUpdatedAt);

    let nextCurated: boolean;
    if (op.curated === false) {
      nextCurated = existing?.curated === true;
    } else if (op.curated === true) {
      nextCurated = true;
    } else if (existing && typeof existing.curated === 'boolean') {
      nextCurated = existing.curated || (curationChanged && (mergedTags.length > 0 || Boolean(nextNote)));
    } else {
      nextCurated = mergedTags.length > 0 || Boolean(nextNote);
    }

    const record: SessionArchiveRecord = {
      archiveId: op.archiveId,
      archiveKey: op.archiveKey,
      provider: op.provider,
      owner: op.owner || existing?.owner || 'default',
      visibility: op.visibility || existing?.visibility || 'shared',
      scenario: op.scenario || existing?.scenario || 'default',
      participation,
      ...(humanTurnCount !== undefined ? { humanTurnCount } : {}),
      ...(sessionOrigin ? { sessionOrigin } : {}),
      sourceHost: op.sourceHost,
      providerHomeId: op.providerHomeId,
      sessionId: op.sessionId,
      title: op.title || existing?.title || '',
      workspace: op.workspace || existing?.workspace || '',
      gitRemote: op.gitRemote || existing?.gitRemote || '',
      tags: mergedTags,
      note: nextNote,
      curated: nextCurated,
      ...(nextCurated
        ? { curatedUpdatedAt: curationChanged ? now : (existing?.curatedUpdatedAt || now) }
        : {}),
      revision: existing ? existing.revision + (anyFileChanged ? 1 : 0) : 1,
      createdAt: existing?.createdAt || now,
      updatedAt: anyFileChanged || curationChanged || !existing ? now : existing.updatedAt,
      ...(effectiveSourceUpdatedAt !== undefined ? { sourceUpdatedAt: effectiveSourceUpdatedAt } : {}),
      totalBytes,
      files: nextFiles,
    };

    await atomicWriteJsonAsync(path.join(archiveRoot, 'manifest.json'), record, { mode: 0o600 });
    await this.enqueueIndex(async () => {
      const latest = await this.readIndex();
      latest.archives[record.archiveId] = record;
      await this.writeIndex(latest);
    });

    const commitResult: ArchivePushCommitResponse = {
      operationId: op.operationId,
      archiveId: record.archiveId,
      archiveKey: record.archiveKey,
      provider: record.provider,
      owner: record.owner,
      visibility: record.visibility,
      scenario: record.scenario,
      sourceHost: record.sourceHost,
      providerHomeId: record.providerHomeId,
      sessionId: record.sessionId,
      revision: record.revision,
      upToDate: !anyFileChanged,
      uploadedBytes: op.uploadedBytes,
      totalBytes: record.totalBytes,
      tags: record.tags,
      note: record.note,
      files: Object.values(record.files).map(entry => ({ role: entry.role, size: entry.size })),
    };

    op.status = 'COMMITTED';
    op.commitResult = commitResult;
    await this.writeOp(op);
    await fsp.rm(this.opDirPath(op.operationId), { recursive: true, force: true }).catch(() => {});
    return commitResult;
  }

  async listArchives(query: ArchiveListQuery = {}): Promise<SessionArchiveListResponse> {
    const index = await this.readIndex();
    const visibleAll = Object.values(index.archives)
      .map(item => ({
        ...item,
        owner: item.owner || 'default',
        visibility: item.visibility || 'shared',
        scenario: item.scenario || 'default',
        participation: archiveParticipationOf(item),
      }))
      .filter(item => canViewerReadArchive(item, query.viewer))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.archiveId.localeCompare(b.archiveId));

    const wantedScenario = query.scenario && query.scenario !== 'all' ? query.scenario.trim() : '';
    const scenarioScoped = wantedScenario
      ? visibleAll.filter(item => item.scenario === wantedScenario)
      : visibleAll;

    const participationCounts = { human: 0, autonomous: 0 };
    for (const item of scenarioScoped) {
      if (item.participation === 'autonomous') participationCounts.autonomous += 1;
      else participationCounts.human += 1;
    }

    const wantedParticipation = query.participation && query.participation !== 'all' ? query.participation : '';
    const participationScoped = wantedParticipation
      ? scenarioScoped.filter(item => item.participation === wantedParticipation)
      : scenarioScoped;

    // Tag counts computed across archives visible to the viewer in the selected scenario + participation view.
    const tagCounts = new Map<string, number>();
    for (const item of participationScoped) {
      for (const tag of item.tags || []) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
    }

    const wantedProvider = query.provider ? normalizeTransferProvider(query.provider) : '';
    const wantedOwner = query.owner ? query.owner.trim() : '';
    const wantedVisibility = query.visibility && query.visibility !== 'all' ? query.visibility : '';
    const wantedHost = query.sourceHost ? query.sourceHost.trim().toLowerCase() : '';
    const wantedWorkspace = query.workspace ? query.workspace.trim().toLowerCase() : '';
    const wantedTags = Array.isArray(query.tags) && query.tags.length > 0 ? normalizeSessionTags(query.tags) : [];
    const needle = query.q ? query.q.trim().toLowerCase() : '';
    const sinceMs = typeof query.sinceMs === 'number' && Number.isFinite(query.sinceMs) ? query.sinceMs : undefined;

    const filtered = participationScoped.filter((item) => {
      if (wantedProvider && item.provider !== wantedProvider) return false;
      if (wantedOwner && item.owner !== wantedOwner) return false;
      if (wantedVisibility && item.visibility !== wantedVisibility) return false;
      if (wantedHost && item.sourceHost.toLowerCase() !== wantedHost) return false;
      if (wantedWorkspace && !item.workspace.toLowerCase().includes(wantedWorkspace)) return false;
      if (query.hasNote && !item.note.trim()) return false;
      if (query.curated && !isArchiveCurated(item)) return false;
      if (query.uncurated && isArchiveCurated(item)) return false;
      if (sinceMs !== undefined && item.updatedAt < sinceMs) return false;
      if (wantedTags.length > 0) {
        const set = new Set(item.tags);
        if (!wantedTags.every(tag => set.has(tag))) return false;
      }
      if (needle) {
        const tagSearch = needle.startsWith('#') ? needle.slice(1) : '';
        if (tagSearch) {
          if (!item.tags.some(tag => tag.includes(tagSearch))) return false;
        } else {
          const haystack = [
            item.archiveId,
            item.sessionId,
            item.title,
            item.workspace,
            item.sourceHost,
            item.provider,
            item.sessionOrigin || '',
            item.note,
            ...item.tags,
          ].join('\n').toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
      }
      return true;
    });

    if (query.sort === 'created') {
      filtered.sort((a, b) => b.createdAt - a.createdAt || a.archiveId.localeCompare(b.archiveId));
    } else if (query.sort === 'size') {
      filtered.sort((a, b) => b.totalBytes - a.totalBytes || b.updatedAt - a.updatedAt || a.archiveId.localeCompare(b.archiveId));
    } else if (query.sort === 'turns') {
      filtered.sort((a, b) => (b.humanTurnCount ?? 0) - (a.humanTurnCount ?? 0) || b.updatedAt - a.updatedAt || a.archiveId.localeCompare(b.archiveId));
    }

    const offset = typeof query.offset === 'number' && Number.isInteger(query.offset) && query.offset >= 0
      ? query.offset
      : 0;
    const limit = typeof query.limit === 'number' && Number.isInteger(query.limit) && query.limit > 0
      ? Math.min(query.limit, 5000)
      : 200;

    return {
      archives: filtered.slice(offset, offset + limit),
      tags: [...tagCounts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
      participationCounts,
      total: filtered.length,
      offset,
      limit,
      hasMore: offset + limit < filtered.length,
    };
  }

  async getArchive(archiveId: string, options: { includePreview?: boolean; includeRawDir?: boolean; viewer?: string } = {}): Promise<SessionArchiveDetailResponse | null> {
    if (!archiveIdPattern.test(archiveId)) {
      throw new TransferConflictError(400, 'invalid_archive_id', `Invalid archiveId "${archiveId}"`);
    }
    const index = await this.readIndex();
    const raw = index.archives[archiveId];
    if (!raw) return null;
    const record: SessionArchiveRecord = {
      ...raw,
      owner: raw.owner || 'default',
      visibility: raw.visibility || 'shared',
      scenario: raw.scenario || 'default',
      participation: archiveParticipationOf(raw),
    };
    if (!canViewerReadArchive(record, options.viewer)) {
      throw new TransferConflictError(403, 'forbidden', 'This private session archive is visible only to its owner.');
    }

    const dir = this.archiveDir(archiveId);
    const fileRoles = Object.keys(record.files).sort();
    let preview: SessionArchiveDetailResponse['preview'];

    if (options.includePreview) {
      const jsonlEntry = record.files['codex-rollout']
        || record.files['claude-transcript']
        || record.files['agy-transcript']
        || record.files['agy-transcript-full'];
      if (jsonlEntry) {
        const filePath = path.join(dir, jsonlEntry.relPath);
        preview = await bestEffortPreviewFile(filePath);
      } else {
        preview = {
          turns: [],
          truncated: false,
          note: `Raw archive (${record.provider}); inspect raw files directly via export or agent read.`,
        };
      }
    }

    return {
      archive: record,
      fileRoles,
      ...(options.includeRawDir ? { rawDir: dir } : {}),
      ...(preview ? { preview } : {}),
    };
  }

  async updateCuration(archiveId: string, rawPatch: unknown, viewer?: string): Promise<SessionArchiveRecord> {
    if (!archiveIdPattern.test(archiveId)) {
      throw new TransferConflictError(400, 'invalid_archive_id', `Invalid archiveId "${archiveId}"`);
    }
    const rawObj = (rawPatch && typeof rawPatch === 'object' ? rawPatch : {}) as Record<string, unknown>;
    const hasCurationField = ['tags', 'addTags', 'removeTags', 'note', 'clearNote', 'clearCuration'].some(k => k in rawObj);
    const patch: SessionDisplayPatch | null = hasCurationField ? parseSessionDisplayPatch(rawPatch) : null;
    const nextTitle = typeof rawObj.title === 'string' ? rawObj.title.trim().slice(0, 512) : undefined;
    let nextScenario: string | undefined;
    if (typeof rawObj.scenario === 'string') {
      const cleaned = rawObj.scenario.trim();
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(cleaned)) {
        throw new TransferConflictError(400, 'invalid_scenario', `Invalid scenario "${cleaned}"`);
      }
      nextScenario = cleaned;
    }
    let nextVisibility: ArchiveVisibility | undefined;
    if (rawObj.visibility !== undefined) {
      if (rawObj.visibility !== 'private' && rawObj.visibility !== 'shared') {
        throw new TransferConflictError(400, 'invalid_visibility', 'visibility must be "private" or "shared"');
      }
      nextVisibility = rawObj.visibility;
    }
    let nextParticipation: ArchiveParticipation | undefined;
    if (rawObj.participation !== undefined) {
      if (rawObj.participation !== 'human' && rawObj.participation !== 'autonomous') {
        throw new TransferConflictError(400, 'invalid_participation', 'participation must be "human" or "autonomous"');
      }
      nextParticipation = rawObj.participation;
    }
    const nextCuratedOverride = typeof rawObj.curated === 'boolean' ? rawObj.curated : undefined;
    return this.enqueueIndex(async () => {
      const index = await this.readIndex();
      const raw = index.archives[archiveId];
      if (!raw) {
        throw new TransferConflictError(404, 'archive_not_found', `Archive "${archiveId}" not found`);
      }
      const existing: SessionArchiveRecord = {
        ...raw,
        owner: raw.owner || 'default',
        visibility: raw.visibility || 'shared',
        scenario: raw.scenario || 'default',
        participation: archiveParticipationOf(raw),
      };
      if (!canViewerMutateArchive(existing, viewer)) {
        throw new TransferConflictError(403, 'forbidden', 'Only the owner can curate this private session archive.');
      }
      const now = Date.now();
      const nextCuration = patch ? applySessionCurationPatch(existing, patch) : existing;
      const curationChanged = nextCuration.note !== existing.note
        || JSON.stringify(nextCuration.tags) !== JSON.stringify(existing.tags);
      const hasContent = nextCuration.tags.length > 0 || Boolean(nextCuration.note.trim());
      let nextCurated: boolean;
      if (nextCuratedOverride !== undefined) {
        nextCurated = nextCuratedOverride;
      } else if (hasCurationField) {
        nextCurated = hasContent;
      } else {
        nextCurated = isArchiveCurated(existing);
      }
      const curatedUpdatedAt = nextCurated
        ? (curationChanged || nextCuratedOverride === true || !existing.curatedUpdatedAt ? now : existing.curatedUpdatedAt)
        : undefined;
      const updated: SessionArchiveRecord = {
        ...existing,
        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
        ...(nextScenario !== undefined ? { scenario: nextScenario } : {}),
        ...(nextVisibility !== undefined ? { visibility: nextVisibility } : {}),
        ...(nextParticipation !== undefined ? { participation: nextParticipation } : {}),
        tags: nextCuration.tags,
        note: nextCuration.note,
        curated: nextCurated,
        updatedAt: now,
      };
      if (curatedUpdatedAt === undefined) delete updated.curatedUpdatedAt;
      else updated.curatedUpdatedAt = curatedUpdatedAt;
      index.archives[archiveId] = updated;
      await this.writeIndex(index);
      const dir = this.archiveDir(archiveId);
      if (fs.existsSync(dir)) {
        await atomicWriteJsonAsync(path.join(dir, 'manifest.json'), updated, { mode: 0o600 });
      }
      return updated;
    });
  }

  async readRawFile(archiveId: string, role: string, viewer?: string): Promise<{ buffer: Buffer; filename: string; size: number }> {
    if (!archiveIdPattern.test(archiveId)) {
      throw new TransferConflictError(400, 'invalid_archive_id', `Invalid archiveId "${archiveId}"`);
    }
    if (!isAllowedTransferArtifactRole(role)) {
      throw new TransferConflictError(400, 'invalid_role', `Invalid file role "${role}"`);
    }
    const index = await this.readIndex();
    const raw = index.archives[archiveId];
    if (!raw) {
      throw new TransferConflictError(404, 'archive_not_found', `Archive "${archiveId}" not found`);
    }
    const record: SessionArchiveRecord = {
      ...raw,
      owner: raw.owner || 'default',
      visibility: raw.visibility || 'shared',
      scenario: raw.scenario || 'default',
      participation: archiveParticipationOf(raw),
    };
    if (!canViewerReadArchive(record, viewer)) {
      throw new TransferConflictError(403, 'forbidden', 'This private session archive is visible only to its owner.');
    }
    const entry = record.files[role];
    if (!entry) {
      throw new TransferConflictError(404, 'file_not_found', `Archive "${archiveId}" has no file role "${role}"`);
    }
    const dir = await fsp.realpath(this.archiveDir(archiveId));
    const filePath = await fsp.realpath(path.join(dir, entry.relPath));
    if (!isContainedPath(dir, filePath)) {
      throw new TransferConflictError(403, 'path_escape', 'Archive file escapes archive root');
    }
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size > MAX_SINGLE_BLOB_BYTES) {
      throw new TransferConflictError(413, 'file_too_large', 'Archive file exceeds maximum download size');
    }
    const buffer = await fsp.readFile(filePath);
    return {
      buffer,
      filename: path.basename(filePath),
      size: stat.size,
    };
  }

  async deleteArchive(archiveId: string, viewer?: string): Promise<boolean> {
    if (!archiveIdPattern.test(archiveId)) {
      throw new TransferConflictError(400, 'invalid_archive_id', `Invalid archiveId "${archiveId}"`);
    }
    return this.enqueueIndex(async () => {
      const index = await this.readIndex();
      const raw = index.archives[archiveId];
      if (!raw) return false;
      const existing: SessionArchiveRecord = {
        ...raw,
        owner: raw.owner || 'default',
        visibility: raw.visibility || 'shared',
        scenario: raw.scenario || 'default',
      };
      if (!canViewerMutateArchive(existing, viewer)) {
        throw new TransferConflictError(403, 'forbidden', 'Only the owner can delete this private session archive.');
      }
      delete index.archives[archiveId];
      await this.writeIndex(index);
      await fsp.rm(this.archiveDir(archiveId), { recursive: true, force: true }).catch(() => {});
      return true;
    });
  }
}
