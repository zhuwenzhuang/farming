'use strict';
import { normalizeSessionTags, parseSessionDisplayPatch } from '../shared/session-curation.js';

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import {
  TRANSFER_CHUNK_SIZE_BYTES,
  canonicalizeTargetWorkspace,
  checkAgyDestinationWritable,
  computeFileChunkHashes,
  describeTransferFiles,
  generateForkSessionId,
  importStagedOpenCodeSession,
  isSafeProviderHomeId,
  isSafeTransferSessionId,
  locateTransferSource,
  normalizeGitRemoteUrl,
  normalizeTransferProvider,
  probeGitWorkspaceHint,
  resolveDestinationArtifactPath,
  sha256File,
  sha256FilePrefix,
  transformStagedAgyDb,
  transformStagedClaudeTranscript,
  transformStagedCodexRollout,
  verifyAgyDbFastForwardAncestry,
  verifyOpenCodeFastForwardAncestry,
  type LocatedTransferSource,
  type TransferArtifactRole,
  type TransferFileDescriptor,
  type TransferFileMode,
  type TransferProvider,
  type TransferSourceManifest,
} from './session-transfer-adapters.cjs';

const MAX_TRANSFER_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_SINGLE_BLOB_BYTES = 64 * 1024 * 1024;
const STAGING_TTL_MS = 30 * 60 * 1000;
const COMPLETED_OP_TTL_MS = 24 * 60 * 60 * 1000;
const PULL_SESSION_TTL_MS = 15 * 60 * 1000;
const SAFE_OP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export interface TransferBaselineFile {
  role: TransferArtifactRole;
  mode: TransferFileMode;
  destPath: string;
  sourceSize: number;
  sourceSha256: string;
  installedSize: number;
  installedSha256: string;
  chunkSize?: number;
  chunkHashes?: string[];
}

export interface TransferBaselineEntry {
  provider: TransferProvider;
  providerHomeId: string;
  sessionId: string;
  sourceHost: string;
  sourceSessionId: string;
  targetWorkspace: string;
  updatedAt: number;
  files: Partial<Record<TransferArtifactRole, TransferBaselineFile>>;
}

interface TransferStateFile {
  version: 1;
  sessions: Record<string, TransferBaselineEntry>;
}

export interface FileTransferPlan {
  role: TransferArtifactRole;
  mode: TransferFileMode;
  action: 'skip' | 'append' | 'chunked' | 'whole';
  baseSourceOffset?: number;
  baseSourceSha256?: string;
  /** Expected destination SHA-256 captured at negotiate time; null means destination must be absent. */
  expectedDestSha256?: string | null;
  missingChunks?: number[];
  chunkSize?: number;
  expectedBytes: number;
}

export interface PushNegotiateRequest {
  fillNoteOnly?: boolean;
  operationId: string;
  manifest: TransferSourceManifest;
  providerHomeId?: string;
  targetWorkspace?: string;
  fork?: boolean;
  force?: boolean;
}

export interface PushNegotiateResponse {
  operationId: string;
  alreadyCommitted?: boolean;
  commitResult?: PushCommitResponse;
  provider: TransferProvider;
  providerHomeId: string;
  sourceSessionId: string;
  targetSessionId: string;
  targetWorkspace: string;
  forked: boolean;
  upToDate: boolean;
  plan: FileTransferPlan[];
}

export interface PushCommitResponse {
  operationId: string;
  provider: TransferProvider;
  providerHomeId: string;
  sessionId: string;
  sourceSessionId: string;
  targetWorkspace: string;
  forked: boolean;
  upToDate: boolean;
  uploadedBytes: number;
  totalBytes: number;
  installedFiles: Array<{ role: TransferArtifactRole; size: number }>;
}

interface StagedOperationRecord {
  fillNoteOnly?: boolean;
  operationId: string;
  status: 'STAGING' | 'COMMITTING' | 'COMMITTED' | 'FAILED';
  createdAt: number;
  updatedAt: number;
  provider: TransferProvider;
  providerHomeId: string;
  providerHomePath: string;
  sourceSessionId: string;
  targetSessionId: string;
  targetWorkspace: string;
  fork: boolean;
  force: boolean;
  manifest: TransferSourceManifest;
  plan: FileTransferPlan[];
  uploadedBytes: number;
  expectedInstalledSha256?: Partial<Record<TransferArtifactRole, string>>;
  installedRoles?: TransferArtifactRole[];
  commitResult?: PushCommitResponse;
  error?: string;
}

export interface PullNegotiateFileHint {
  role: TransferArtifactRole;
  size: number;
  sha256: string;
  chunkSize?: number;
  chunkHashes?: string[];
}

export interface PullNegotiateRequest {
  provider: TransferProvider;
  sessionId: string;
  providerHomeId?: string;
  localFiles?: PullNegotiateFileHint[];
}

export interface PullNegotiateResponse {
  pullId: string;
  manifest: TransferSourceManifest;
  plan: FileTransferPlan[];
}

interface ActivePullHandle {
  pullId: string;
  createdAt: number;
  source: LocatedTransferSource;
  manifest: TransferSourceManifest;
  filesByRole: Map<TransferArtifactRole, { filePath: string; descriptor: TransferFileDescriptor }>;
}

export class TransferConflictError extends Error {
  readonly status: number;
  readonly reason: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, reason: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.details = details;
  }
}

export interface SessionTransferStoreOptions {
  getSessionCuration?: (provider: TransferProvider, sessionId: string, providerHomeId: string) => { tags: string[]; note: string };
  configDir: string;
  resolveProviderHome: (provider: TransferProvider, providerHomeId: string) => {
    ok: boolean;
    providerHomeId: string;
    providerHomePath: string;
    error?: string;
    status?: number;
  };
  listKnownWorkspaces?: () => string[];
  isSessionActive: (provider: TransferProvider, sessionId: string, providerHomeId: string) => Promise<{
    active: boolean;
    reason?: string;
  }>;
  runWithSessionAdmission: <T>(
    provider: TransferProvider,
    sessionId: string,
    providerHomeId: string,
    operation: () => Promise<T>,
  ) => Promise<T>;
  onSessionCommitted?: (info: {
    provider: TransferProvider;
    providerHomeId: string;
    sessionId: string;
    curation?: TransferSourceManifest['curation'];
    fillNoteOnly?: boolean;
  }) => void;
  opencodeBin?: string;
  hostLabel?: string;
}

function baselineKey(provider: TransferProvider, providerHomeId: string, sessionId: string): string {
  return JSON.stringify([provider, providerHomeId, sessionId]);
}

function isSafeOperationId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_OP_ID_RE.test(value);
}

function validateFileDescriptors(
  provider: TransferProvider,
  files: unknown,
): TransferFileDescriptor[] {
  if (!Array.isArray(files) || files.length === 0 || files.length > 16) {
    throw new TransferConflictError(400, 'invalid_manifest', 'Transfer manifest must contain 1..16 files.');
  }
  const allowedRolesByProvider: Record<TransferProvider, ReadonlySet<TransferArtifactRole>> = {
    codex: new Set(['codex-rollout']),
    agy: new Set(['agy-db', 'agy-transcript', 'agy-transcript-full']),
    claude: new Set(['claude-transcript']),
    opencode: new Set(['opencode-export']),
  };
  const allowed = allowedRolesByProvider[provider];
  const seen = new Set<TransferArtifactRole>();
  let totalBytes = 0;
  const result: TransferFileDescriptor[] = [];
  for (const raw of files) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TransferConflictError(400, 'invalid_manifest', 'Invalid file descriptor.');
    }
    const rec = raw as Record<string, unknown>;
    const role = rec.role as TransferArtifactRole;
    const mode = rec.mode as TransferFileMode;
    const size = Number(rec.size);
    const sha256 = String(rec.sha256 || '').trim().toLowerCase();
    if (!allowed.has(role) || seen.has(role)) {
      throw new TransferConflictError(400, 'invalid_manifest', `Unsupported or duplicate artifact role: ${String(role)}`);
    }
    if (mode !== 'append' && mode !== 'chunked' && mode !== 'whole') {
      throw new TransferConflictError(400, 'invalid_manifest', `Invalid transfer mode for ${role}`);
    }
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_TRANSFER_TOTAL_BYTES) {
      throw new TransferConflictError(400, 'invalid_manifest', `Invalid size for ${role}`);
    }
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new TransferConflictError(400, 'invalid_manifest', `Invalid sha256 for ${role}`);
    }
    seen.add(role);
    totalBytes += size;
    if (totalBytes > MAX_TRANSFER_TOTAL_BYTES) {
      throw new TransferConflictError(413, 'payload_too_large', `Transfer exceeds ${MAX_TRANSFER_TOTAL_BYTES} byte limit.`);
    }
    let chunkHashes: string[] | undefined;
    let chunkSize: number | undefined;
    if (mode === 'chunked') {
      chunkSize = Number(rec.chunkSize || TRANSFER_CHUNK_SIZE_BYTES);
      if (chunkSize !== TRANSFER_CHUNK_SIZE_BYTES) {
        throw new TransferConflictError(400, 'invalid_manifest', `Unsupported chunkSize ${chunkSize}`);
      }
      const expectedCount = size === 0 ? 0 : Math.ceil(size / chunkSize);
      if (!Array.isArray(rec.chunkHashes) || rec.chunkHashes.length !== expectedCount) {
        throw new TransferConflictError(400, 'invalid_manifest', `Chunk hash count mismatch for ${role}`);
      }
      chunkHashes = rec.chunkHashes.map((h) => {
        const s = String(h || '').trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(s)) {
          throw new TransferConflictError(400, 'invalid_manifest', `Invalid chunk hash for ${role}`);
        }
        return s;
      });
    }
    result.push({ role, mode, size, sha256, chunkSize, chunkHashes });
  }
  return result;
}

export class SessionTransferStore {
  private readonly rootDir: string;
  private readonly opsDir: string;
  private readonly stagingRoot: string;
  private readonly statePath: string;
  private readonly options: SessionTransferStoreOptions;
  private stateCache: TransferStateFile | null = null;
  private stateWriteQueue: Promise<unknown> = Promise.resolve();
  private readonly opLocks = new Map<string, Promise<unknown>>();
  private readonly pulls = new Map<string, ActivePullHandle>();

  private async runWithOperationLock<T>(operationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.opLocks.get(operationId) || Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const chain = prev.catch(() => {}).then(() => gate);
    this.opLocks.set(operationId, chain);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.opLocks.get(operationId) === chain) {
        this.opLocks.delete(operationId);
      }
    }
  }

  private async assertDestinationWritable(record: {
    provider: TransferProvider;
    targetSessionId: string;
    providerHomeId: string;
    providerHomePath: string;
    fork: boolean;
  }): Promise<void> {
    if (record.fork) return;
    const activeCheck = await this.options.isSessionActive(
      record.provider,
      record.targetSessionId,
      record.providerHomeId,
    );
    if (activeCheck.active) {
      throw new TransferConflictError(
        409,
        'active_session',
        activeCheck.reason || `Session ${record.provider}:${record.targetSessionId} is currently active on destination.`,
      );
    }
    if (record.provider === 'agy') {
      const walCheck = await checkAgyDestinationWritable(record.providerHomePath, record.targetSessionId);
      if (!walCheck.ok) {
        throw new TransferConflictError(
          409,
          walCheck.reason || 'wal_active',
          walCheck.message || 'Destination Antigravity DB is not writable.',
        );
      }
    }
  }

  constructor(options: SessionTransferStoreOptions) {
    this.options = options;
    this.rootDir = path.join(options.configDir, 'session-transfers');
    this.opsDir = path.join(this.rootDir, 'ops');
    this.stagingRoot = path.join(this.rootDir, 'staging');
    this.statePath = path.join(this.rootDir, 'transfer-state.json');
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.opsDir, { recursive: true, mode: 0o700 });
    await fsp.mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    await this.reconcileInterruptedOperations();
  }

  dispose(): void {
    for (const handle of this.pulls.values()) {
      void handle.source.cleanup();
    }
    this.pulls.clear();
  }

  private opRecordPath(operationId: string): string {
    return path.join(this.opsDir, `${operationId}.json`);
  }

  private opStagingDir(operationId: string): string {
    return path.join(this.stagingRoot, operationId);
  }

  private stagedFilePath(operationId: string, role: TransferArtifactRole): string {
    return path.join(this.opStagingDir(operationId), `${role}.assembled`);
  }

  private stagedDeltaPath(operationId: string, role: TransferArtifactRole): string {
    return path.join(this.opStagingDir(operationId), `${role}.delta`);
  }

  private stagedChunkPath(operationId: string, role: TransferArtifactRole, chunkIndex: number): string {
    return path.join(this.opStagingDir(operationId), `${role}.chunk.${chunkIndex}`);
  }

  private async loadState(): Promise<TransferStateFile> {
    if (this.stateCache) return this.stateCache;
    try {
      const raw = await fsp.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<TransferStateFile>;
      if (parsed && parsed.version === 1 && parsed.sessions && typeof parsed.sessions === 'object') {
        this.stateCache = { version: 1, sessions: parsed.sessions };
        return this.stateCache;
      }
    } catch {
      // fresh state
    }
    this.stateCache = { version: 1, sessions: {} };
    return this.stateCache;
  }

  private async updateState(mutator: (state: TransferStateFile) => void): Promise<void> {
    const run = this.stateWriteQueue.catch(() => {}).then(async () => {
      const state = await this.loadState();
      mutator(state);
      await fsp.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
      await atomicWriteJsonAsync(this.statePath, state, { mode: 0o600 });
    });
    this.stateWriteQueue = run;
    await run;
  }

  private async readOp(operationId: string): Promise<StagedOperationRecord | null> {
    if (!isSafeOperationId(operationId)) return null;
    try {
      const raw = await fsp.readFile(this.opRecordPath(operationId), 'utf8');
      return JSON.parse(raw) as StagedOperationRecord;
    } catch {
      return null;
    }
  }

  private async writeOp(record: StagedOperationRecord): Promise<void> {
    await fsp.mkdir(this.opsDir, { recursive: true, mode: 0o700 });
    await atomicWriteJsonAsync(this.opRecordPath(record.operationId), record, { mode: 0o600 });
  }

  /**
   * Reconcile interrupted COMMITTING journals and sweep expired staging/pull dirs on startup.
   */
  async reconcileInterruptedOperations(): Promise<void> {
    await fsp.mkdir(this.opsDir, { recursive: true, mode: 0o700 });
    await fsp.mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    const now = Date.now();
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(this.opsDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const opId = entry.name.slice(0, -5);
      const record = await this.readOp(opId);
      if (!record) continue;
      if (record.status === 'COMMITTING') {
        try {
          await this.runWithOperationLock(opId, () => this.options.runWithSessionAdmission(
            record.provider,
            record.targetSessionId,
            record.providerHomeId,
            async () => {
              const latest = await this.readOp(opId);
              if (!latest || latest.status !== 'COMMITTING') return;
              await this.assertDestinationWritable(latest);
              await this.finishCommittingRecord(latest);
            },
          ));
        } catch (err) {
          const latest = await this.readOp(opId) || record;
          const retryableConflict = err instanceof TransferConflictError
            && (err.reason === 'active_session' || err.reason === 'wal_active');
          const hasPartialInstall = Array.isArray(latest.installedRoles) && latest.installedRoles.length > 0;
          // Preserve COMMITTING when conflict is transient or earlier files were already replaced
          // so subsequent retries/restarts can safely reconcile instead of stranding partial state as FAILED.
          if (!retryableConflict && !hasPartialInstall) {
            latest.status = 'FAILED';
          }
          latest.error = String(err);
          latest.updatedAt = Date.now();
          await this.writeOp(latest);
        }
        continue;
      }
      const age = now - Number(record.updatedAt || record.createdAt || 0);
      if ((record.status === 'STAGING' && age > STAGING_TTL_MS)
        || ((record.status === 'COMMITTED' || record.status === 'FAILED') && age > COMPLETED_OP_TTL_MS)) {
        await fsp.rm(this.opStagingDir(opId), { recursive: true, force: true }).catch(() => {});
        await fsp.rm(this.opRecordPath(opId), { force: true }).catch(() => {});
      }
    }
    this.sweepExpiredPulls();
  }

  private sweepExpiredPulls(): void {
    const now = Date.now();
    for (const [pullId, handle] of this.pulls.entries()) {
      if (now - handle.createdAt > PULL_SESSION_TTL_MS) {
        this.pulls.delete(pullId);
        void handle.source.cleanup();
      }
    }
  }

  private async resolveTargetWorkspace(
    provider: TransferProvider,
    explicitWorkspace: string | undefined,
    manifest: TransferSourceManifest,
  ): Promise<string> {
    if (explicitWorkspace && explicitWorkspace.trim()) {
      const canonical = await canonicalizeTargetWorkspace(explicitWorkspace);
      if (!canonical) {
        throw new TransferConflictError(400, 'invalid_workspace', `Target workspace directory does not exist: ${explicitWorkspace}`);
      }
      return canonical;
    }
    // Auto-match by normalized git remote URL among Farming's known workspaces
    const wantedRemote = normalizeGitRemoteUrl(manifest.gitHint?.remoteUrl || '');
    const known = this.options.listKnownWorkspaces?.() || [];
    if (wantedRemote && known.length > 0) {
      for (const candidate of known) {
        const canonical = await canonicalizeTargetWorkspace(candidate);
        if (!canonical) continue;
        const hint = await probeGitWorkspaceHint(canonical);
        if (hint?.remoteUrl && normalizeGitRemoteUrl(hint.remoteUrl) === wantedRemote) {
          return canonical;
        }
      }
    }
    // If sourceWorkspace itself exists on destination (e.g. same host or matching layout), use it
    if (manifest.sourceWorkspace) {
      const sameCanonical = await canonicalizeTargetWorkspace(manifest.sourceWorkspace);
      if (sameCanonical) return sameCanonical;
    }
    // Claude and OpenCode strictly need an existing target workspace directory
    if (provider === 'claude' || provider === 'opencode') {
      throw new TransferConflictError(
        400,
        'workspace_required',
        `${provider} session transfer requires an existing target workspace (--workspace <dir>) because no matching local repository was found.`,
      );
    }
    return '';
  }

  async negotiatePush(req: PushNegotiateRequest): Promise<PushNegotiateResponse> {
    this.sweepExpiredPulls();
    if (!isSafeOperationId(req.operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', 'operationId must be 8..128 alphanumeric/dash/underscore chars.');
    }
    const existingOp = await this.readOp(req.operationId);
    if (existingOp) {
      if (existingOp.status === 'COMMITTED' && existingOp.commitResult) {
        return {
          operationId: existingOp.operationId,
          alreadyCommitted: true,
          commitResult: existingOp.commitResult,
          provider: existingOp.provider,
          providerHomeId: existingOp.providerHomeId,
          sourceSessionId: existingOp.sourceSessionId,
          targetSessionId: existingOp.targetSessionId,
          targetWorkspace: existingOp.targetWorkspace,
          forked: existingOp.fork,
          upToDate: true,
          plan: existingOp.plan,
        };
      }
      if (existingOp.status === 'COMMITTING') {
        const result = await this.commitPush(existingOp.operationId);
        return {
          operationId: existingOp.operationId,
          alreadyCommitted: true,
          commitResult: result,
          provider: existingOp.provider,
          providerHomeId: existingOp.providerHomeId,
          sourceSessionId: existingOp.sourceSessionId,
          targetSessionId: existingOp.targetSessionId,
          targetWorkspace: existingOp.targetWorkspace,
          forked: existingOp.fork,
          upToDate: true,
          plan: existingOp.plan,
        };
      }
      if (existingOp.status === 'STAGING') {
        return {
          operationId: existingOp.operationId,
          provider: existingOp.provider,
          providerHomeId: existingOp.providerHomeId,
          sourceSessionId: existingOp.sourceSessionId,
          targetSessionId: existingOp.targetSessionId,
          targetWorkspace: existingOp.targetWorkspace,
          forked: existingOp.fork,
          upToDate: existingOp.plan.every(p => p.action === 'skip'),
          plan: existingOp.plan,
        };
      }
    }

    const provider = normalizeTransferProvider(req.manifest?.provider);
    if (!provider) {
      throw new TransferConflictError(400, 'unsupported_provider', `Unsupported transfer provider: ${String(req.manifest?.provider || '')}`);
    }
    const sourceSessionId = String(req.manifest?.sessionId || '').trim();
    if (!isSafeTransferSessionId(sourceSessionId)) {
      throw new TransferConflictError(400, 'invalid_session_id', `Invalid session ID: ${sourceSessionId}`);
    }
    const providerHomeId = String(req.providerHomeId || 'default').trim() || 'default';
    if (!isSafeProviderHomeId(providerHomeId)) {
      throw new TransferConflictError(400, 'invalid_provider_home', `Invalid providerHomeId: ${providerHomeId}`);
    }
    const resolvedHome = this.options.resolveProviderHome(provider, providerHomeId);
    if (!resolvedHome.ok) {
      throw new TransferConflictError(resolvedHome.status || 404, 'unknown_provider_home', resolvedHome.error || 'Unknown provider home');
    }

    const files = validateFileDescriptors(provider, req.manifest.files);
    let curation: TransferSourceManifest['curation'];
    if (req.manifest.curation !== undefined) {
      try {
        const patch = parseSessionDisplayPatch({ tags: req.manifest.curation.tags, note: req.manifest.curation.note });
        curation = { ...(patch.tags !== undefined ? { tags: patch.tags } : {}), ...(patch.note !== undefined ? { note: patch.note } : {}) };
      } catch (caught) {
        throw new TransferConflictError(400, 'invalid_curation', caught instanceof Error ? caught.message : String(caught));
      }
    }
    const manifest: TransferSourceManifest = {
      ...(curation ? { curation } : {}),
      provider,
      sessionId: sourceSessionId,
      title: String(req.manifest.title || `${provider} ${sourceSessionId.slice(0, 8)}`).slice(0, 256),
      sourceHost: String(req.manifest.sourceHost || 'unknown').slice(0, 128),
      sourceWorkspace: String(req.manifest.sourceWorkspace || '').slice(0, 2048),
      createdAt: String(req.manifest.createdAt || new Date().toISOString()),
      updatedAt: String(req.manifest.updatedAt || new Date().toISOString()),
      ...(req.manifest.gitHint ? { gitHint: req.manifest.gitHint } : {}),
      files,
    };

    const fork = req.fork === true;
    const force = req.force === true;
    const targetSessionId = fork ? generateForkSessionId(provider) : sourceSessionId;
    const targetWorkspace = await this.resolveTargetWorkspace(provider, req.targetWorkspace, manifest);

    return this.options.runWithSessionAdmission(provider, targetSessionId, providerHomeId, async () => {
      try {
        normalizeSessionTags([...(this.options.getSessionCuration?.(provider, targetSessionId, providerHomeId).tags || []), ...(manifest.curation?.tags || [])]);
      } catch (caught) {
        throw new TransferConflictError(400, 'invalid_curation', caught instanceof Error ? caught.message : String(caught));
      }
      if (!fork) {
        const activeCheck = await this.options.isSessionActive(provider, targetSessionId, providerHomeId);
        if (activeCheck.active) {
          throw new TransferConflictError(
            409,
            'active_session',
            activeCheck.reason || `Session ${provider}:${targetSessionId} is currently active on destination.`,
          );
        }
        if (provider === 'agy') {
          const walCheck = await checkAgyDestinationWritable(resolvedHome.providerHomePath, targetSessionId);
          if (!walCheck.ok) {
            throw new TransferConflictError(409, walCheck.reason || 'wal_active', walCheck.message || 'Destination Antigravity DB is not writable.');
          }
        }
      }

      const state = await this.loadState();
      const baseline = fork ? undefined : state.sessions[baselineKey(provider, providerHomeId, targetSessionId)];
      const plan = await this.buildPushPlan({
        provider,
        providerHomePath: resolvedHome.providerHomePath,
        targetSessionId,
        targetWorkspace,
        manifest,
        baseline,
        fork,
        force,
      });

      const now = Date.now();
      const opRecord: StagedOperationRecord = {
        fillNoteOnly: req.fillNoteOnly === true,
        operationId: req.operationId,
        status: 'STAGING',
        createdAt: now,
        updatedAt: now,
        provider,
        providerHomeId,
        providerHomePath: resolvedHome.providerHomePath,
        sourceSessionId,
        targetSessionId,
        targetWorkspace,
        fork,
        force,
        manifest,
        plan,
        uploadedBytes: 0,
      };
      await fsp.mkdir(this.opStagingDir(req.operationId), { recursive: true, mode: 0o700 });
      await this.writeOp(opRecord);

      return {
        operationId: req.operationId,
        provider,
        providerHomeId,
        sourceSessionId,
        targetSessionId,
        targetWorkspace,
        forked: fork,
        upToDate: plan.every(p => p.action === 'skip'),
        plan,
      };
    });
  }

  private async buildPushPlan(args: {
    provider: TransferProvider;
    providerHomePath: string;
    targetSessionId: string;
    targetWorkspace: string;
    manifest: TransferSourceManifest;
    baseline?: TransferBaselineEntry;
    fork: boolean;
    force: boolean;
  }): Promise<FileTransferPlan[]> {
    const { provider, providerHomePath, targetSessionId, targetWorkspace, manifest, baseline, fork, force } = args;
    const plan: FileTransferPlan[] = [];

    for (const file of manifest.files) {
      if (provider === 'opencode') {
        const baseFile = baseline?.files[file.role];
        if (!fork && baseFile && baseFile.sourceSha256 === file.sha256) {
          plan.push({ role: file.role, mode: file.mode, action: 'skip', expectedBytes: 0 });
        } else {
          plan.push({ role: file.role, mode: file.mode, action: 'whole', expectedBytes: file.size });
        }
        continue;
      }

      const destPath = await resolveDestinationArtifactPath({
        provider,
        providerHomePath,
        sessionId: targetSessionId,
        role: file.role,
        createdAt: manifest.createdAt,
        targetWorkspace,
      });
      const destExists = fs.existsSync(destPath);
      if (!destExists || fork) {
        if (file.mode === 'chunked') {
          const count = file.chunkHashes?.length || 0;
          plan.push({
            role: file.role,
            mode: file.mode,
            action: 'chunked',
            expectedDestSha256: fork ? undefined : null,
            chunkSize: file.chunkSize || TRANSFER_CHUNK_SIZE_BYTES,
            missingChunks: Array.from({ length: count }, (_, idx) => idx),
            expectedBytes: file.size,
          });
        } else {
          plan.push({
            role: file.role,
            mode: file.mode,
            action: 'whole',
            expectedDestSha256: fork ? undefined : null,
            expectedBytes: file.size,
          });
        }
        continue;
      }

      const destInfo = await sha256File(destPath);
      const baseFile = baseline?.files[file.role];

      // Already identical on destination
      if (destInfo.sha256 === file.sha256 || (baseFile && baseFile.installedSha256 === destInfo.sha256 && baseFile.sourceSha256 === file.sha256)) {
        plan.push({ role: file.role, mode: file.mode, action: 'skip', expectedDestSha256: destInfo.sha256, expectedBytes: 0 });
        continue;
      }

      // Check destination divergence against baseline when baseline exists
      const destMatchesBaseline = baseFile ? baseFile.installedSha256 === destInfo.sha256 : false;
      if (baseFile && !destMatchesBaseline && !force) {
        throw new TransferConflictError(
          409,
          'diverged',
          `Destination ${provider}:${targetSessionId} (${file.role}) was modified on destination since last transfer. Pull first, use --fork, or pass --force.`,
          { role: file.role },
        );
      }

      if (file.mode === 'append') {
        const baseSourceSize = baseFile && destMatchesBaseline ? baseFile.sourceSize : destInfo.size;
        const baseSourceSha = baseFile && destMatchesBaseline ? baseFile.sourceSha256 : destInfo.sha256;
        if (file.size < baseSourceSize) {
          if (!force) {
            throw new TransferConflictError(
              409,
              'truncated',
              `Incoming ${file.role} (${file.size} bytes) is shorter than destination (${baseSourceSize} bytes). Refusing to shrink backup; use --fork or --force.`,
              { role: file.role, incomingSize: file.size, destinationSize: baseSourceSize },
            );
          }
          plan.push({ role: file.role, mode: file.mode, action: 'whole', expectedDestSha256: destInfo.sha256, expectedBytes: file.size });
          continue;
        }
        if (file.size === baseSourceSize) {
          // Same size, different hash -> diverged
          if (!force) {
            throw new TransferConflictError(
              409,
              'diverged',
              `Incoming ${file.role} has the same size as destination (${baseSourceSize} bytes) with different content. Use --fork or --force.`,
              { role: file.role },
            );
          }
          plan.push({ role: file.role, mode: file.mode, action: 'whole', expectedDestSha256: destInfo.sha256, expectedBytes: file.size });
          continue;
        }
        // When Claude rewrites cwd across workspaces, the installed file bytes diverge from source bytes,
        // so use gzipped `whole` upload to preserve full end-to-end SHA-256 verification before rewriting.
        const needsClaudeWorkspaceRewrite = provider === 'claude'
          && Boolean(targetWorkspace && targetWorkspace !== manifest.sourceWorkspace);
        if (needsClaudeWorkspaceRewrite) {
          plan.push({
            role: file.role,
            mode: file.mode,
            action: 'whole',
            baseSourceOffset: baseSourceSize,
            baseSourceSha256: baseSourceSha,
            expectedDestSha256: destInfo.sha256,
            expectedBytes: file.size,
          });
          continue;
        }
        // Candidate fast-forward append: client must prove prefix [0..baseSourceSize] hashes to baseSourceSha
        plan.push({
          role: file.role,
          mode: file.mode,
          action: 'append',
          baseSourceOffset: baseSourceSize,
          baseSourceSha256: baseSourceSha,
          expectedDestSha256: destInfo.sha256,
          expectedBytes: file.size - baseSourceSize,
        });
        continue;
      }

      if (file.mode === 'chunked') {
        const chunkSize = file.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
        const destChunks = await computeFileChunkHashes(destPath, chunkSize);
        const incomingHashes = file.chunkHashes || [];
        const missingChunks: number[] = [];
        let expectedBytes = 0;
        for (let i = 0; i < incomingHashes.length; i++) {
          if (destChunks.chunkHashes[i] !== incomingHashes[i]) {
            missingChunks.push(i);
            const isLast = i === incomingHashes.length - 1;
            expectedBytes += isLast ? (file.size - i * chunkSize) : chunkSize;
          }
        }
        plan.push({
          role: file.role,
          mode: file.mode,
          action: 'chunked',
          expectedDestSha256: destInfo.sha256,
          chunkSize,
          missingChunks,
          expectedBytes,
        });
        continue;
      }

      plan.push({ role: file.role, mode: file.mode, action: 'whole', expectedDestSha256: destInfo.sha256, expectedBytes: file.size });
    }

    return plan;
  }

  async writePushBlob(args: {
    operationId: string;
    role: TransferArtifactRole;
    kind: 'whole' | 'append' | 'chunk';
    chunkIndex?: number;
    offset?: number;
    body: Buffer;
    contentEncoding?: string;
  }): Promise<{ receivedBytes: number }> {
    if (!isSafeOperationId(args.operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', `Invalid operation ID: ${args.operationId}`);
    }
    return this.runWithOperationLock(args.operationId, async () => {
      const record = await this.readOp(args.operationId);
      if (!record) {
        throw new TransferConflictError(404, 'operation_not_found', `Transfer operation not found: ${args.operationId}`);
      }
      if (record.status !== 'STAGING') {
        throw new TransferConflictError(409, 'invalid_state', `Operation ${args.operationId} is in state ${record.status}.`);
      }
      const planItem = record.plan.find(p => p.role === args.role);
      const descriptor = record.manifest.files.find(f => f.role === args.role);
      if (!planItem || !descriptor) {
        throw new TransferConflictError(400, 'invalid_role', `Role ${args.role} is not part of operation ${args.operationId}.`);
      }
      if (args.body.length > MAX_SINGLE_BLOB_BYTES) {
        throw new TransferConflictError(413, 'blob_too_large', 'Blob payload exceeds per-request limit.');
      }
      const rawData = args.contentEncoding === 'gzip'
        ? zlib.gunzipSync(args.body, { maxOutputLength: MAX_SINGLE_BLOB_BYTES })
        : args.body;

      if (args.kind === 'whole') {
        if (planItem.action !== 'whole') {
          throw new TransferConflictError(400, 'unexpected_blob_kind', `Expected ${planItem.action} for ${args.role}`);
        }
        if (rawData.length !== descriptor.size) {
          throw new TransferConflictError(400, 'size_mismatch', `Expected ${descriptor.size} bytes for ${args.role}, got ${rawData.length}`);
        }
        await fsp.writeFile(this.stagedFilePath(args.operationId, args.role), rawData);
      } else if (args.kind === 'append') {
        if (planItem.action !== 'append') {
          throw new TransferConflictError(400, 'unexpected_blob_kind', `Expected ${planItem.action} for ${args.role}`);
        }
        const expectedOffset = Number(planItem.baseSourceOffset || 0);
        if (args.offset !== undefined && args.offset !== expectedOffset) {
          throw new TransferConflictError(400, 'offset_mismatch', `Expected append offset ${expectedOffset}, got ${args.offset}`);
        }
        const expectedLen = descriptor.size - expectedOffset;
        if (rawData.length !== expectedLen) {
          throw new TransferConflictError(400, 'size_mismatch', `Expected ${expectedLen} delta bytes for ${args.role}, got ${rawData.length}`);
        }
        await fsp.writeFile(this.stagedDeltaPath(args.operationId, args.role), rawData);
      } else if (args.kind === 'chunk') {
        if (planItem.action !== 'chunked') {
          throw new TransferConflictError(400, 'unexpected_blob_kind', `Expected ${planItem.action} for ${args.role}`);
        }
        const idx = Number(args.chunkIndex);
        if (!Number.isSafeInteger(idx) || idx < 0 || !planItem.missingChunks?.includes(idx)) {
          throw new TransferConflictError(400, 'invalid_chunk_index', `Chunk ${idx} was not requested for ${args.role}`);
        }
        const expectedHash = descriptor.chunkHashes?.[idx];
        const actualHash = crypto.createHash('sha256').update(rawData).digest('hex');
        if (expectedHash && actualHash !== expectedHash) {
          throw new TransferConflictError(400, 'chunk_hash_mismatch', `Chunk ${idx} SHA-256 mismatch for ${args.role}`);
        }
        await fsp.writeFile(this.stagedChunkPath(args.operationId, args.role, idx), rawData);
      } else {
        throw new TransferConflictError(400, 'invalid_blob_kind', `Unsupported blob kind: ${String(args.kind)}`);
      }

      record.uploadedBytes += args.body.length;
      record.updatedAt = Date.now();
      await this.writeOp(record);
      return { receivedBytes: rawData.length };
    });
  }

  async commitPush(operationId: string): Promise<PushCommitResponse> {
    if (!isSafeOperationId(operationId)) {
      throw new TransferConflictError(400, 'invalid_operation_id', `Invalid operation ID: ${operationId}`);
    }
    const initial = await this.readOp(operationId);
    if (!initial) {
      throw new TransferConflictError(404, 'operation_not_found', `Transfer operation not found: ${operationId}`);
    }
    if (initial.status === 'COMMITTED' && initial.commitResult) {
      return initial.commitResult;
    }
    if (initial.status === 'FAILED') {
      throw new TransferConflictError(409, 'operation_failed', initial.error || `Operation ${operationId} previously failed.`);
    }

    return this.runWithOperationLock(operationId, () => this.options.runWithSessionAdmission(
      initial.provider,
      initial.targetSessionId,
      initial.providerHomeId,
      async () => {
        const latest = await this.readOp(operationId);
        if (!latest) throw new TransferConflictError(404, 'operation_not_found', `Operation ${operationId} vanished.`);
        if (latest.status === 'COMMITTED' && latest.commitResult) return latest.commitResult;
        if (latest.status === 'FAILED') {
          throw new TransferConflictError(409, 'operation_failed', latest.error || `Operation ${operationId} previously failed.`);
        }

        // Re-verify active session & Agy WAL guard under admission lock (even --force cannot bypass!)
        await this.assertDestinationWritable(latest);

        if (latest.status === 'COMMITTING') {
          return this.finishCommittingRecord(latest);
        }

        // Phase A: Assemble & verify ALL staged files in stagingDir BEFORE touching destination!
        await this.assembleAndVerifyStagedFiles(latest);

        // Phase B: Persist COMMITTING journal + expected installed hashes durably BEFORE installing.
        // Staged files remain intact until AFTER COMMITTED is durably written!
        latest.status = 'COMMITTING';
        latest.installedRoles = latest.installedRoles || [];
        latest.updatedAt = Date.now();
        await this.writeOp(latest);

        return this.finishCommittingRecord(latest);
      },
    ));
  }

  private async assembleAndVerifyStagedFiles(record: StagedOperationRecord): Promise<void> {
    const state = await this.loadState();
    const baseline = record.fork
      ? undefined
      : state.sessions[baselineKey(record.provider, record.providerHomeId, record.targetSessionId)];
    const expectedInstalled: Partial<Record<TransferArtifactRole, string>> = {};

    for (const planItem of record.plan) {
      const descriptor = record.manifest.files.find(f => f.role === planItem.role);
      if (!descriptor) continue;
      if (planItem.action === 'skip') continue;

      const assembledPath = this.stagedFilePath(record.operationId, planItem.role);
      let destPath = '';
      if (record.provider !== 'opencode') {
        destPath = await resolveDestinationArtifactPath({
          provider: record.provider,
          providerHomePath: record.providerHomePath,
          sessionId: record.targetSessionId,
          role: planItem.role,
          createdAt: record.manifest.createdAt,
          targetWorkspace: record.targetWorkspace,
        });
        // Prevent competing-create / concurrent-modification race between negotiate and commit!
        if (!record.fork && !record.force) {
          const destExistsNow = fs.existsSync(destPath);
          if (planItem.expectedDestSha256 === null && destExistsNow) {
            throw new TransferConflictError(
              409,
              'concurrent_modification',
              `Destination ${record.provider}:${record.targetSessionId} (${planItem.role}) was created by another operation before commit. Retry or pass --force.`,
              { role: planItem.role },
            );
          }
          if (typeof planItem.expectedDestSha256 === 'string') {
            if (!destExistsNow) {
              throw new TransferConflictError(409, 'destination_missing', `Destination ${planItem.role} disappeared before commit.`);
            }
            const currentDestInfo = await sha256File(destPath);
            if (currentDestInfo.sha256 !== planItem.expectedDestSha256) {
              throw new TransferConflictError(409, 'diverged', `Destination ${planItem.role} changed before commit.`);
            }
          }
        }
      }

      if (planItem.action === 'append') {
        if (!fs.existsSync(destPath)) {
          throw new TransferConflictError(409, 'destination_missing', `Destination file disappeared before append commit: ${planItem.role}`);
        }
        const destInfo = await sha256File(destPath);
        const baseFile = baseline?.files[planItem.role];
        const expectedDestSha = baseFile ? baseFile.installedSha256 : planItem.baseSourceSha256;
        if (expectedDestSha && destInfo.sha256 !== expectedDestSha && !record.force) {
          throw new TransferConflictError(409, 'diverged', `Destination ${planItem.role} changed during transfer.`);
        }
        const deltaPath = this.stagedDeltaPath(record.operationId, planItem.role);
        const deltaBytes = await fsp.readFile(deltaPath);
        const prefixBytes = await fsp.readFile(destPath);
        await fsp.writeFile(assembledPath, Buffer.concat([prefixBytes, deltaBytes]));
        // Unconditionally verify full source SHA-256 on every append (cross-workspace Claude uses `whole`).
        const assembledInfo = await sha256File(assembledPath);
        if (assembledInfo.sha256 !== descriptor.sha256) {
          throw new TransferConflictError(
            400,
            'checksum_mismatch',
            `Assembled ${planItem.role} SHA-256 mismatch (expected ${descriptor.sha256.slice(0, 12)}, got ${assembledInfo.sha256.slice(0, 12)}).`,
          );
        }
        expectedInstalled[planItem.role] = assembledInfo.sha256;
        continue;
      }

      if (planItem.action === 'chunked') {
        const chunkSize = planItem.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
        const missingSet = new Set(planItem.missingChunks || []);
        const totalChunks = descriptor.chunkHashes?.length || 0;
        const destHandle = !record.fork && fs.existsSync(destPath) ? await fsp.open(destPath, 'r') : null;
        const outHandle = await fsp.open(assembledPath, 'w');
        try {
          const reuseBuf = Buffer.alloc(chunkSize);
          for (let i = 0; i < totalChunks; i++) {
            let chunkData: Buffer;
            if (missingSet.has(i)) {
              chunkData = await fsp.readFile(this.stagedChunkPath(record.operationId, planItem.role, i));
            } else if (destHandle) {
              const expectedLen = i === totalChunks - 1 ? (descriptor.size - i * chunkSize) : chunkSize;
              const { bytesRead } = await destHandle.read(reuseBuf, 0, expectedLen, i * chunkSize);
              if (bytesRead !== expectedLen) {
                throw new TransferConflictError(409, 'diverged', `Destination chunk ${i} changed during transfer.`);
              }
              chunkData = Buffer.from(reuseBuf.subarray(0, bytesRead));
            } else {
              throw new TransferConflictError(400, 'missing_chunk', `Missing chunk ${i} for ${planItem.role}`);
            }
            const chunkSha = crypto.createHash('sha256').update(chunkData).digest('hex');
            if (descriptor.chunkHashes && chunkSha !== descriptor.chunkHashes[i]) {
              throw new TransferConflictError(409, 'chunk_hash_mismatch', `Chunk ${i} verification failed during assembly.`);
            }
            await outHandle.write(chunkData);
          }
        } finally {
          await outHandle.close();
          if (destHandle) await destHandle.close();
        }
        const assembledInfo = await sha256File(assembledPath);
        if (assembledInfo.sha256 !== descriptor.sha256) {
          throw new TransferConflictError(400, 'checksum_mismatch', `Assembled ${planItem.role} SHA-256 mismatch.`);
        }
      } else if (planItem.action === 'whole') {
        const assembledInfo = await sha256File(assembledPath);
        if (assembledInfo.sha256 !== descriptor.sha256) {
          throw new TransferConflictError(400, 'checksum_mismatch', `Uploaded ${planItem.role} SHA-256 mismatch.`);
        }
        // For cross-workspace Claude fast-forward whole uploads, still verify prefix ancestry against baseline
        if (
          record.provider === 'claude'
          && planItem.role === 'claude-transcript'
          && !record.fork
          && !record.force
          && planItem.baseSourceOffset
          && planItem.baseSourceSha256
        ) {
          const actualPrefixSha = await sha256FilePrefix(assembledPath, planItem.baseSourceOffset);
          if (actualPrefixSha !== planItem.baseSourceSha256) {
            throw new TransferConflictError(
              409,
              'not_fast_forward',
              `Incoming Claude session prefix does not match destination baseline. Pull first, use --fork, or pass --force.`,
            );
          }
        }
        if (record.provider === 'opencode' && !record.fork && !record.force) {
          const ancestry = await verifyOpenCodeFastForwardAncestry({
            sessionId: record.targetSessionId,
            stagedJsonPath: assembledPath,
            opencodeHome: record.providerHomePath,
            opencodeBin: this.options.opencodeBin,
            tempRoot: this.opStagingDir(record.operationId),
          });
          if (!ancestry.ok) {
            throw new TransferConflictError(409, 'not_fast_forward', ancestry.message || 'OpenCode session is not a fast-forward.');
          }
        }
        if (record.provider === 'codex' && planItem.role === 'codex-rollout' && record.fork) {
          await transformStagedCodexRollout(assembledPath, {
            targetSessionId: record.targetSessionId,
            fork: true,
            targetWorkspace: record.targetWorkspace || undefined,
          });
        }
        if (record.provider === 'claude' && planItem.role === 'claude-transcript') {
          await transformStagedClaudeTranscript(assembledPath, {
            targetSessionId: record.targetSessionId,
            fork: record.fork,
            targetWorkspace: record.targetWorkspace || undefined,
          });
        }
      }

      // Run Agy SQLite step ancestry & workspace/fork transform for BOTH `chunked` AND `whole`!
      if (record.provider === 'agy' && planItem.role === 'agy-db') {
        if (!record.fork && !record.force && fs.existsSync(destPath)) {
          const ancestry = verifyAgyDbFastForwardAncestry(destPath, assembledPath);
          if (!ancestry.ok) {
            throw new TransferConflictError(409, 'not_fast_forward', ancestry.message || 'Antigravity DB is not a fast-forward.');
          }
        }
        if (record.fork || record.targetWorkspace) {
          transformStagedAgyDb(assembledPath, {
            targetSessionId: record.targetSessionId,
            fork: record.fork,
            targetWorkspace: record.targetWorkspace || undefined,
          });
        }
      }

      const finalStagedInfo = await sha256File(assembledPath);
      expectedInstalled[planItem.role] = finalStagedInfo.sha256;
    }

    record.expectedInstalledSha256 = expectedInstalled;
  }

  /**
   * Idempotently install all assembled files from staging into destination Provider Home,
   * record baseline, mark COMMITTED, and only THEN clean staging.
   */
  private async finishCommittingRecord(record: StagedOperationRecord): Promise<PushCommitResponse> {
    const installedFiles: Array<{ role: TransferArtifactRole; size: number }> = [];
    const newBaselineFiles: Partial<Record<TransferArtifactRole, TransferBaselineFile>> = {};
    const state = await this.loadState();
    const existingBaseline = state.sessions[baselineKey(record.provider, record.providerHomeId, record.targetSessionId)];
    const installedRoles = new Set<TransferArtifactRole>(record.installedRoles || []);

    for (const planItem of record.plan) {
      const descriptor = record.manifest.files.find(f => f.role === planItem.role);
      if (!descriptor) continue;

      if (planItem.action === 'skip') {
        if (existingBaseline?.files[planItem.role]) {
          newBaselineFiles[planItem.role] = existingBaseline.files[planItem.role];
        }
        installedFiles.push({ role: planItem.role, size: descriptor.size });
        continue;
      }

      const assembledPath = this.stagedFilePath(record.operationId, planItem.role);
      const expectedSha = record.expectedInstalledSha256?.[planItem.role];

      if (record.provider === 'opencode' && planItem.role === 'opencode-export') {
        if (!fs.existsSync(assembledPath)) {
          throw new TransferConflictError(409, 'staging_missing', `Staged OpenCode export missing during commit recovery (${record.operationId}).`);
        }
        const stagedInfo = await sha256File(assembledPath);
        if (expectedSha && stagedInfo.sha256 !== expectedSha) {
          throw new TransferConflictError(409, 'staging_corrupt', `Staged OpenCode export hash mismatch during commit recovery.`);
        }
        try {
          await importStagedOpenCodeSession(assembledPath, {
            targetSessionId: record.targetSessionId,
            fork: record.fork,
            targetWorkspace: record.targetWorkspace,
            opencodeHome: record.providerHomePath,
            opencodeBin: this.options.opencodeBin,
          });
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === 'ENOENT') {
            throw new TransferConflictError(
              422,
              'opencode_cli_missing',
              'The `opencode` CLI is required on the destination machine to import OpenCode sessions.',
            );
          }
          throw err;
        }
        installedRoles.add(planItem.role);
        record.installedRoles = [...installedRoles];
        await this.writeOp(record);
        newBaselineFiles[planItem.role] = {
          role: planItem.role,
          mode: descriptor.mode,
          destPath: record.providerHomePath,
          sourceSize: descriptor.size,
          sourceSha256: descriptor.sha256,
          installedSize: stagedInfo.size,
          installedSha256: stagedInfo.sha256,
        };
        installedFiles.push({ role: planItem.role, size: stagedInfo.size });
        continue;
      }

      const destPath = await resolveDestinationArtifactPath({
        provider: record.provider,
        providerHomePath: record.providerHomePath,
        sessionId: record.targetSessionId,
        role: planItem.role,
        createdAt: record.manifest.createdAt,
        targetWorkspace: record.targetWorkspace,
      });

      // Check if this exact artifact was already installed before a crash/retry
      let alreadyAtExpected = false;
      if (expectedSha && fs.existsSync(destPath)) {
        const currentDest = await sha256File(destPath);
        if (currentDest.sha256 === expectedSha) {
          alreadyAtExpected = true;
        }
      }

      if (!alreadyAtExpected) {
        if (!fs.existsSync(assembledPath)) {
          throw new TransferConflictError(
            409,
            'staging_missing',
            `Staged artifact ${planItem.role} is missing and destination does not match expected commit hash.`,
          );
        }
        const stagedInfo = await sha256File(assembledPath);
        if (expectedSha && stagedInfo.sha256 !== expectedSha) {
          throw new TransferConflictError(
            409,
            'staging_corrupt',
            `Staged artifact ${planItem.role} hash mismatch before install.`,
          );
        }

        // Final Agy WAL check immediately before atomic rename!
        if (record.provider === 'agy' && planItem.role === 'agy-db' && !record.fork) {
          const walCheck = await checkAgyDestinationWritable(record.providerHomePath, record.targetSessionId);
          if (!walCheck.ok) {
            throw new TransferConflictError(409, walCheck.reason || 'wal_active', walCheck.message || 'Destination Antigravity DB became active before install.');
          }
        }

        await fsp.mkdir(path.dirname(destPath), { recursive: true });
        // Re-verify path containment after mkdir (in case a parent dir changed)
        await resolveDestinationArtifactPath({
          provider: record.provider,
          providerHomePath: record.providerHomePath,
          sessionId: record.targetSessionId,
          role: planItem.role,
          createdAt: record.manifest.createdAt,
          targetWorkspace: record.targetWorkspace,
        });
        // Copy to same-filesystem temp sibling, then atomic rename (preserving assembledPath in staging until COMMITTED!)
        const siblingTemp = `${destPath}.farming-tmp-${record.operationId}`;
        await fsp.copyFile(assembledPath, siblingTemp);
        try {
          await fsp.rename(siblingTemp, destPath);
        } catch (renameErr) {
          await fsp.rm(siblingTemp, { force: true }).catch(() => {});
          throw renameErr;
        }
      }

      installedRoles.add(planItem.role);
      record.installedRoles = [...installedRoles];
      await this.writeOp(record);

      const installedInfo = await sha256File(destPath);
      newBaselineFiles[planItem.role] = {
        role: planItem.role,
        mode: descriptor.mode,
        destPath,
        sourceSize: descriptor.size,
        sourceSha256: descriptor.sha256,
        installedSize: installedInfo.size,
        installedSha256: installedInfo.sha256,
        ...(descriptor.chunkSize ? { chunkSize: descriptor.chunkSize } : {}),
        ...(descriptor.chunkHashes ? { chunkHashes: descriptor.chunkHashes } : {}),
      };
      installedFiles.push({ role: planItem.role, size: installedInfo.size });
    }

    await this.updateState((st) => {
      st.sessions[baselineKey(record.provider, record.providerHomeId, record.targetSessionId)] = {
        provider: record.provider,
        providerHomeId: record.providerHomeId,
        sessionId: record.targetSessionId,
        sourceHost: record.manifest.sourceHost,
        sourceSessionId: record.sourceSessionId,
        targetWorkspace: record.targetWorkspace,
        updatedAt: Date.now(),
        files: newBaselineFiles,
      };
    });

    const totalBytes = record.manifest.files.reduce((sum, f) => sum + f.size, 0);
    const result: PushCommitResponse = {
      operationId: record.operationId,
      provider: record.provider,
      providerHomeId: record.providerHomeId,
      sessionId: record.targetSessionId,
      sourceSessionId: record.sourceSessionId,
      targetWorkspace: record.targetWorkspace,
      forked: record.fork,
      upToDate: record.plan.every(p => p.action === 'skip'),
      uploadedBytes: record.uploadedBytes,
      totalBytes,
      installedFiles,
    };

    this.options.onSessionCommitted?.({
      provider: record.provider,
      providerHomeId: record.providerHomeId,
      sessionId: record.targetSessionId,
      curation: record.manifest.curation,
      fillNoteOnly: record.fillNoteOnly,
    });

    record.status = 'COMMITTED';
    record.commitResult = result;
    record.updatedAt = Date.now();
    await this.writeOp(record);

    // Only remove staging files AFTER COMMITTED is durably persisted!
    await fsp.rm(this.opStagingDir(record.operationId), { recursive: true, force: true }).catch(() => {});

    return result;
  }

  async negotiatePull(req: PullNegotiateRequest): Promise<PullNegotiateResponse> {
    this.sweepExpiredPulls();
    const provider = normalizeTransferProvider(req.provider);
    if (!provider) {
      throw new TransferConflictError(400, 'unsupported_provider', `Unsupported provider: ${String(req.provider || '')}`);
    }
    if (!isSafeTransferSessionId(req.sessionId)) {
      throw new TransferConflictError(400, 'invalid_session_id', `Invalid session ID: ${req.sessionId}`);
    }
    const providerHomeId = String(req.providerHomeId || 'default').trim() || 'default';
    if (!isSafeProviderHomeId(providerHomeId)) {
      throw new TransferConflictError(400, 'invalid_provider_home', `Invalid providerHomeId: ${providerHomeId}`);
    }
    const resolvedHome = this.options.resolveProviderHome(provider, providerHomeId);
    if (!resolvedHome.ok) {
      throw new TransferConflictError(resolvedHome.status || 404, 'unknown_provider_home', resolvedHome.error || 'Unknown provider home');
    }

    await fsp.mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    const source = await locateTransferSource({
      provider,
      sessionId: req.sessionId,
      providerHomePath: resolvedHome.providerHomePath,
      tempRoot: this.stagingRoot,
      opencodeBin: this.options.opencodeBin,
    });
    if (!source) {
      throw new TransferConflictError(404, 'session_not_found', `Session ${provider}:${req.sessionId} not found in home ${providerHomeId}.`);
    }

    try {
      const descriptors = await describeTransferFiles(source.files);
      const gitHint = await probeGitWorkspaceHint(source.sourceWorkspace);
      const manifest: TransferSourceManifest = {
        ...(this.options.getSessionCuration ? { curation: this.options.getSessionCuration(provider, req.sessionId, providerHomeId) } : {}),
        provider,
        sessionId: source.sessionId,
        title: source.title,
        sourceHost: this.options.hostLabel || 'remote',
        sourceWorkspace: source.sourceWorkspace,
        createdAt: source.createdAt,
        updatedAt: source.updatedAt,
        ...(gitHint ? { gitHint } : {}),
        files: descriptors,
      };

      const localByRole = new Map<TransferArtifactRole, PullNegotiateFileHint>();
      for (const lf of req.localFiles || []) {
        if (lf && typeof lf === 'object') localByRole.set(lf.role, lf);
      }

      const filesByRole = new Map<TransferArtifactRole, { filePath: string; descriptor: TransferFileDescriptor }>();
      const plan: FileTransferPlan[] = [];
      for (let i = 0; i < source.files.length; i++) {
        const located = source.files[i];
        const desc = descriptors[i];
        filesByRole.set(desc.role, { filePath: located.filePath, descriptor: desc });
        const local = localByRole.get(desc.role);

        if (local && local.sha256 === desc.sha256) {
          plan.push({ role: desc.role, mode: desc.mode, action: 'skip', expectedBytes: 0 });
          continue;
        }
        if (local && desc.mode === 'append' && desc.size > local.size && local.size > 0) {
          const prefixSha = await sha256FilePrefix(located.filePath, local.size);
          if (prefixSha === local.sha256) {
            plan.push({
              role: desc.role,
              mode: desc.mode,
              action: 'append',
              baseSourceOffset: local.size,
              baseSourceSha256: local.sha256,
              expectedBytes: desc.size - local.size,
            });
            continue;
          }
        }
        if (desc.mode === 'chunked') {
          const chunkSize = desc.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
          const localHashes = local?.chunkHashes || [];
          const incomingHashes = desc.chunkHashes || [];
          const missingChunks: number[] = [];
          let expectedBytes = 0;
          for (let ci = 0; ci < incomingHashes.length; ci++) {
            if (localHashes[ci] !== incomingHashes[ci]) {
              missingChunks.push(ci);
              expectedBytes += ci === incomingHashes.length - 1 ? (desc.size - ci * chunkSize) : chunkSize;
            }
          }
          plan.push({
            role: desc.role,
            mode: desc.mode,
            action: 'chunked',
            chunkSize,
            missingChunks,
            expectedBytes,
          });
          continue;
        }
        plan.push({ role: desc.role, mode: desc.mode, action: 'whole', expectedBytes: desc.size });
      }

      const pullId = `pull_${crypto.randomBytes(12).toString('hex')}`;
      this.pulls.set(pullId, {
        pullId,
        createdAt: Date.now(),
        source,
        manifest,
        filesByRole,
      });

      return { pullId, manifest, plan };
    } catch (err) {
      await source.cleanup();
      throw err;
    }
  }

  async readPullBlob(args: {
    pullId: string;
    role: TransferArtifactRole;
    kind: 'whole' | 'append' | 'chunk';
    offset?: number;
    chunkIndex?: number;
  }): Promise<{ gzipped: Buffer; rawBytes: number }> {
    this.sweepExpiredPulls();
    const handle = this.pulls.get(args.pullId);
    if (!handle) {
      throw new TransferConflictError(404, 'pull_not_found', `Pull handle not found or expired: ${args.pullId}`);
    }
    const entry = handle.filesByRole.get(args.role);
    if (!entry) {
      throw new TransferConflictError(404, 'role_not_found', `Role ${args.role} not found in pull ${args.pullId}`);
    }

    let raw: Buffer;
    if (args.kind === 'whole') {
      raw = await fsp.readFile(entry.filePath);
    } else if (args.kind === 'append') {
      const offset = Number(args.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > entry.descriptor.size) {
        throw new TransferConflictError(400, 'invalid_offset', `Invalid append offset ${offset}`);
      }
      const len = entry.descriptor.size - offset;
      raw = Buffer.alloc(len);
      if (len > 0) {
        const fh = await fsp.open(entry.filePath, 'r');
        try {
          await fh.read(raw, 0, len, offset);
        } finally {
          await fh.close();
        }
      }
    } else if (args.kind === 'chunk') {
      const idx = Number(args.chunkIndex);
      const chunkSize = entry.descriptor.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
      const totalChunks = entry.descriptor.chunkHashes?.length || 0;
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= totalChunks) {
        throw new TransferConflictError(400, 'invalid_chunk_index', `Invalid chunk index ${idx}`);
      }
      const offset = idx * chunkSize;
      const len = idx === totalChunks - 1 ? (entry.descriptor.size - offset) : chunkSize;
      raw = Buffer.alloc(len);
      if (len > 0) {
        const fh = await fsp.open(entry.filePath, 'r');
        try {
          await fh.read(raw, 0, len, offset);
        } finally {
          await fh.close();
        }
      }
    } else {
      throw new TransferConflictError(400, 'invalid_blob_kind', `Unsupported blob kind: ${String(args.kind)}`);
    }

    return { gzipped: zlib.gzipSync(raw), rawBytes: raw.length };
  }

  async closePull(pullId: string): Promise<void> {
    const handle = this.pulls.get(pullId);
    if (!handle) return;
    this.pulls.delete(pullId);
    await handle.source.cleanup();
  }
}
