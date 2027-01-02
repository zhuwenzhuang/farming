'use strict';

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildAgyTrajectoryMetadataBlob,
  hasAgyActiveWork,
  hasAgyPendingWake,
  readAgyConversationWorkspace,
} from './agy-conversation-store.cjs';
import { normalizeProvider } from './agent-session-history.cjs';

const execFileAsync = promisify(execFile);

export type TransferProvider = 'codex' | 'agy' | 'claude' | 'opencode';

export type TransferFileMode = 'append' | 'chunked' | 'whole';

export type TransferArtifactRole =
  | 'codex-rollout'
  | 'agy-db'
  | 'agy-transcript'
  | 'agy-transcript-full'
  | 'claude-transcript'
  | 'opencode-export';

export const TRANSFER_CHUNK_SIZE_BYTES = 64 * 1024;
export const SAFE_TRANSFER_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface TransferFileDescriptor {
  role: TransferArtifactRole;
  mode: TransferFileMode;
  size: number;
  sha256: string;
  chunkSize?: number;
  chunkHashes?: string[];
}

export interface GitWorkspaceHint {
  remoteUrl?: string;
  repoName?: string;
  branch?: string;
  headSha?: string;
}

export interface TransferSourceManifest {
  curation?: { tags?: string[]; note?: string };
  provider: TransferProvider;
  sessionId: string;
  title: string;
  sourceHost: string;
  sourceWorkspace: string;
  createdAt: string;
  updatedAt: string;
  gitHint?: GitWorkspaceHint;
  files: TransferFileDescriptor[];
}

export interface LocatedTransferFile {
  role: TransferArtifactRole;
  mode: TransferFileMode;
  filePath: string;
  tempFile?: boolean;
}

export interface LocatedTransferSource {
  provider: TransferProvider;
  sessionId: string;
  providerHomePath: string;
  title: string;
  sourceWorkspace: string;
  createdAt: string;
  updatedAt: string;
  files: LocatedTransferFile[];
  cleanup: () => Promise<void>;
}

export interface ProviderHomeResolution {
  provider: TransferProvider;
  providerHomeId: string;
  providerHomePath: string;
}

interface SqliteStatementSync {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  run(...params: unknown[]): unknown;
}

interface SqliteDatabaseSync {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementSync;
}

interface NodeSqliteModule {
  DatabaseSync: new (filePath: string, options?: { readOnly?: boolean; timeout?: number }) => SqliteDatabaseSync;
}

function loadNodeSqlite(): NodeSqliteModule | null {
  try {
    return require('node:sqlite') as NodeSqliteModule;
  } catch {
    return null;
  }
}

export function isSupportedTransferProvider(value: unknown): value is TransferProvider {
  return value === 'codex' || value === 'agy' || value === 'claude' || value === 'opencode';
}

export function normalizeTransferProvider(value: unknown): TransferProvider | '' {
  const normalized = normalizeProvider(String(value || ''));
  return isSupportedTransferProvider(normalized) ? normalized : '';
}

export function isSafeTransferSessionId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_TRANSFER_SESSION_ID_RE.test(value);
}

export function isSafeProviderHomeId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)
    && !value.includes('..');
}

export const ALLOWED_TRANSFER_ARTIFACT_ROLES: ReadonlySet<TransferArtifactRole> = new Set([
  'codex-rollout',
  'agy-db',
  'agy-transcript',
  'agy-transcript-full',
  'claude-transcript',
  'opencode-export',
]);

export function isAllowedTransferArtifactRole(value: unknown): value is TransferArtifactRole {
  return typeof value === 'string' && ALLOWED_TRANSFER_ARTIFACT_ROLES.has(value as TransferArtifactRole);
}

/**
 * Verify targetPath stays strictly contained within rootDir without traversing any symlink
 * outside rootDir (neither at parent directories nor at the final component).
 */
export async function assertPathContainedInRoot(rootDir: string, targetPath: string): Promise<void> {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const lexicalRel = path.relative(resolvedRoot, resolvedTarget);
  if (lexicalRel.startsWith('..') || path.isAbsolute(lexicalRel)) {
    throw new Error(`Path escapes provider home boundary: ${targetPath}`);
  }

  // Reject symlink at the final component itself when it exists
  try {
    const targetLstat = await fsp.lstat(resolvedTarget);
    if (targetLstat.isSymbolicLink()) {
      throw new Error(`Refusing symlinked session artifact: ${targetPath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  // Resolve realpath of deepest existing ancestor of rootDir and targetPath
  const resolveDeepestReal = async (p: string): Promise<{ real: string; remainder: string }> => {
    let cur = path.resolve(p);
    const tail: string[] = [];
    for (;;) {
      try {
        const real = await fsp.realpath(cur);
        return { real, remainder: tail.reverse().join(path.sep) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        const parent = path.dirname(cur);
        if (parent === cur) {
          return { real: cur, remainder: tail.reverse().join(path.sep) };
        }
        tail.push(path.basename(cur));
        cur = parent;
      }
    }
  };

  const rootInfo = await resolveDeepestReal(resolvedRoot);
  const canonicalRoot = rootInfo.remainder ? path.join(rootInfo.real, rootInfo.remainder) : rootInfo.real;
  const targetInfo = await resolveDeepestReal(resolvedTarget);
  const canonicalTarget = targetInfo.remainder ? path.join(targetInfo.real, targetInfo.remainder) : targetInfo.real;

  const realRel = path.relative(canonicalRoot, canonicalTarget);
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new Error(`Resolved path escapes provider home via symlink: ${targetPath}`);
  }

  // Also ensure no intermediate existing directory between resolvedRoot and resolvedTarget is a symlink
  let checkPath = resolvedRoot;
  const parts = lexicalRel ? lexicalRel.split(path.sep).filter(Boolean) : [];
  for (const part of parts) {
    checkPath = path.join(checkPath, part);
    try {
      const st = await fsp.lstat(checkPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing symlinked path segment under provider home: ${checkPath}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') break;
      throw err;
    }
  }
}

export function defaultProviderHomePath(provider: TransferProvider, homeDir: string = os.homedir()): string {
  switch (provider) {
    case 'codex':
      return path.join(homeDir, '.codex');
    case 'agy':
      return path.join(homeDir, '.gemini', 'antigravity');
    case 'claude':
      return path.join(homeDir, '.claude');
    case 'opencode':
      return path.join(homeDir, '.opencode');
  }
}

export function encodeClaudeProjectDir(realWorkspacePath: string): string {
  return String(realWorkspacePath || '').replace(/[^A-Za-z0-9-]/g, '-');
}

export async function sha256File(filePath: string): Promise<{ size: number; sha256: string }> {
  const hash = crypto.createHash('sha256');
  let size = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return { size, sha256: hash.digest('hex') };
}

export async function sha256FilePrefix(filePath: string, length: number): Promise<string> {
  if (length <= 0) return crypto.createHash('sha256').digest('hex');
  const hash = crypto.createHash('sha256');
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(Math.min(length, 256 * 1024));
    let remaining = length;
    let position = 0;
    while (remaining > 0) {
      const toRead = Math.min(buf.length, remaining);
      const { bytesRead } = await handle.read(buf, 0, toRead, position);
      if (bytesRead <= 0) {
        throw new Error(`Unexpected EOF while hashing prefix of ${path.basename(filePath)}`);
      }
      hash.update(buf.subarray(0, bytesRead));
      position += bytesRead;
      remaining -= bytesRead;
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

export async function computeFileChunkHashes(
  filePath: string,
  chunkSize: number = TRANSFER_CHUNK_SIZE_BYTES,
): Promise<{ size: number; sha256: string; chunkHashes: string[] }> {
  const fullHash = crypto.createHash('sha256');
  const chunkHashes: string[] = [];
  const handle = await fsp.open(filePath, 'r');
  let size = 0;
  try {
    const buf = Buffer.alloc(chunkSize);
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, chunkSize, position);
      if (bytesRead <= 0) break;
      const slice = buf.subarray(0, bytesRead);
      fullHash.update(slice);
      chunkHashes.push(crypto.createHash('sha256').update(slice).digest('hex'));
      size += bytesRead;
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return { size, sha256: fullHash.digest('hex'), chunkHashes };
}

export async function describeTransferFiles(files: readonly LocatedTransferFile[]): Promise<TransferFileDescriptor[]> {
  const descriptors: TransferFileDescriptor[] = [];
  for (const file of files) {
    if (file.mode === 'chunked') {
      const { size, sha256, chunkHashes } = await computeFileChunkHashes(file.filePath, TRANSFER_CHUNK_SIZE_BYTES);
      descriptors.push({
        role: file.role,
        mode: file.mode,
        size,
        sha256,
        chunkSize: TRANSFER_CHUNK_SIZE_BYTES,
        chunkHashes,
      });
    } else {
      const { size, sha256 } = await sha256File(file.filePath);
      descriptors.push({
        role: file.role,
        mode: file.mode,
        size,
        sha256,
      });
    }
  }
  return descriptors;
}

export async function probeGitWorkspaceHint(workspacePath: string): Promise<GitWorkspaceHint | undefined> {
  const trimmed = String(workspacePath || '').trim();
  if (!trimmed) return undefined;
  try {
    const stat = await fsp.stat(trimmed);
    if (!stat.isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  const runGit = async (args: string[]): Promise<string> => {
    try {
      const { stdout } = await execFileAsync('git', ['-C', trimmed, ...args], { timeout: 2_000 });
      return String(stdout || '').trim();
    } catch {
      return '';
    }
  };
  const [remoteUrl, branch, headSha] = await Promise.all([
    runGit(['config', '--get', 'remote.origin.url']),
    runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
    runGit(['rev-parse', 'HEAD']),
  ]);
  const repoName = normalizeGitRemoteRepoName(remoteUrl) || path.basename(trimmed);
  if (!remoteUrl && !branch && !headSha) return undefined;
  return {
    ...(remoteUrl ? { remoteUrl } : {}),
    ...(repoName ? { repoName } : {}),
    ...(branch ? { branch } : {}),
    ...(headSha ? { headSha } : {}),
  };
}

export function normalizeGitRemoteUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) return '';
  const sshScp = trimmed.match(/^[^@]+@([^:]+):(.+)$/);
  if (sshScp) {
    return `${sshScp[1].toLowerCase()}/${sshScp[2].replace(/^\/+/, '').toLowerCase()}`;
  }
  try {
    const parsed = new URL(trimmed);
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function normalizeGitRemoteRepoName(raw: string): string {
  const normalized = normalizeGitRemoteUrl(raw);
  if (!normalized) return '';
  const parts = normalized.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

async function readFirstJsonLine(filePath: string): Promise<Record<string, unknown> | null> {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (bytesRead <= 0) return null;
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const nl = text.indexOf('\n');
    const line = (nl >= 0 ? text.slice(0, nl) : text).trim();
    if (!line) return null;
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

const MAX_CODEX_SCAN_ENTRIES = 10_000;
const MAX_CODEX_PATH_CACHE = 256;
const codexRolloutPathCache = new Map<string, string>();

/** Exact filesystem lookup for Codex rollout JSONL by sessionId with bounded scan & LRU cache. */
export async function findExactCodexRolloutFile(
  codexHome: string,
  sessionId: string,
): Promise<string | null> {
  if (!isSafeTransferSessionId(sessionId)) return null;
  const resolvedHome = path.resolve(codexHome);
  const cacheKey = `${resolvedHome}\0${sessionId}`;
  const cached = codexRolloutPathCache.get(cacheKey);
  if (cached) {
    try {
      await assertPathContainedInRoot(resolvedHome, cached);
      const st = await fsp.lstat(cached);
      if (st.isFile() && !st.isSymbolicLink()) {
        codexRolloutPathCache.delete(cacheKey);
        codexRolloutPathCache.set(cacheKey, cached);
        return cached;
      }
    } catch {
      // fall through to rescan
    }
    codexRolloutPathCache.delete(cacheKey);
  }
  const suffix = `-${sessionId}.jsonl`;
  const exactName = `${sessionId}.jsonl`;
  const roots = [
    path.join(resolvedHome, 'sessions'),
    path.join(resolvedHome, 'archived_sessions'),
  ];
  const budget = { remaining: MAX_CODEX_SCAN_ENTRIES };
  for (const root of roots) {
    const found = await walkForMatchingFile(root, (name) => name.endsWith(suffix) || name === exactName, 4, budget);
    if (found) {
      await assertPathContainedInRoot(resolvedHome, found);
      if (codexRolloutPathCache.size >= MAX_CODEX_PATH_CACHE) {
        const oldestKey = codexRolloutPathCache.keys().next().value;
        if (oldestKey !== undefined) codexRolloutPathCache.delete(oldestKey);
      }
      codexRolloutPathCache.set(cacheKey, found);
      return found;
    }
    if (budget.remaining <= 0) break;
  }
  return null;
}

/** Exact filesystem lookup for Claude session JSONL by sessionId across all project dirs. */
export async function findExactClaudeSessionFile(
  claudeHome: string,
  sessionId: string,
): Promise<string | null> {
  if (!isSafeTransferSessionId(sessionId)) return null;
  const resolvedHome = path.resolve(claudeHome);
  const projectsRoot = path.join(resolvedHome, 'projects');
  let dirs: fs.Dirent[];
  try {
    dirs = await fsp.readdir(projectsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  const targetName = `${sessionId}.jsonl`;
  let newestPath: string | null = null;
  let newestMtime = -1;
  for (const dir of dirs) {
    if (!dir.isDirectory() || dir.isSymbolicLink()) continue;
    const candidate = path.join(projectsRoot, dir.name, targetName);
    try {
      const stat = await fsp.lstat(candidate);
      if (stat.isFile() && !stat.isSymbolicLink() && stat.mtimeMs > newestMtime) {
        await assertPathContainedInRoot(resolvedHome, candidate);
        newestMtime = stat.mtimeMs;
        newestPath = candidate;
      }
    } catch {
      // ignore missing or escaped symlink
    }
  }
  return newestPath;
}

async function walkForMatchingFile(
  dirPath: string,
  matcher: (fileName: string) => boolean,
  maxDepth: number,
  budget: { remaining: number },
): Promise<string | null> {
  if (maxDepth < 0 || budget.remaining <= 0) return null;
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (budget.remaining <= 0) return null;
    budget.remaining -= 1;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isFile() && matcher(entry.name)) {
      return full;
    }
    if (entry.isDirectory() && maxDepth > 0) {
      const nested = await walkForMatchingFile(full, matcher, maxDepth - 1, budget);
      if (nested) return nested;
    }
  }
  return null;
}

/** Create an online consistent SQLite snapshot (folding WAL safely without mutating the source). */
export async function createConsistentSqliteBackup(sourceDbPath: string, destDbPath: string): Promise<void> {
  const sqlite = loadNodeSqlite();
  await fsp.mkdir(path.dirname(destDbPath), { recursive: true });
  try {
    await fsp.unlink(destDbPath);
  } catch {
    // ignore
  }
  let sqliteError: unknown = null;
  if (sqlite) {
    let db: SqliteDatabaseSync | null = null;
    try {
      db = new sqlite.DatabaseSync(sourceDbPath, { readOnly: true, timeout: 5_000 });
      const escaped = destDbPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      return;
    } catch (err) {
      sqliteError = err;
    } finally {
      try { db?.close(); } catch { /* ignore */ }
    }
  }
  try {
    await execFileAsync('sqlite3', [sourceDbPath, `.backup '${destDbPath.replace(/'/g, "''")}'`], {
      timeout: 30_000,
    });
    return;
  } catch (cliError) {
    // Never fall back to raw copyFile: a concurrent native writer could produce a torn/uncheckpointed DB.
    throw new Error(
      `Failed to create consistent SQLite snapshot for ${path.basename(sourceDbPath)} (node:sqlite: ${String(sqliteError || 'unavailable')}; sqlite3: ${String(cliError)})`,
      { cause: cliError },
    );
  }
}

export async function exportOpenCodeSessionToFile(
  sessionId: string,
  destJsonPath: string,
  options: { opencodeBin?: string; opencodeHome?: string } = {},
): Promise<{ title: string; workspace: string; createdAt: string; updatedAt: string }> {
  const bin = options.opencodeBin || 'opencode';
  const env = buildOpenCodeEnv(options.opencodeHome);
  const { stdout } = await execFileAsync(bin, ['export', sessionId], {
    env,
    maxBuffer: 128 * 1024 * 1024,
    timeout: 30_000,
  });
  const trimmed = String(stdout || '').trim();
  const parsed = JSON.parse(trimmed) as {
    info?: { id?: string; title?: string; directory?: string; time?: { created?: number; updated?: number } };
    messages?: unknown[];
  };
  if (!parsed || typeof parsed !== 'object' || !parsed.info || typeof parsed.info.id !== 'string') {
    throw new Error(`Invalid OpenCode export payload for session ${sessionId}`);
  }
  await fsp.mkdir(path.dirname(destJsonPath), { recursive: true });
  await fsp.writeFile(destJsonPath, JSON.stringify(parsed), 'utf8');
  const createdMs = Number(parsed.info.time?.created || 0);
  const updatedMs = Number(parsed.info.time?.updated || createdMs);
  return {
    title: String(parsed.info.title || 'OpenCode session'),
    workspace: String(parsed.info.directory || ''),
    createdAt: createdMs > 0 ? new Date(createdMs).toISOString() : '',
    updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : '',
  };
}

export function openCodeStandardDataRoots(): string[] {
  return [...new Set([
    String(process.env.XDG_DATA_HOME || '').trim()
      ? path.join(String(process.env.XDG_DATA_HOME).trim(), 'opencode')
      : '',
    String(process.env.LOCALAPPDATA || '').trim()
      ? path.join(String(process.env.LOCALAPPDATA).trim(), 'opencode')
      : '',
    String(process.env.APPDATA || '').trim()
      ? path.join(String(process.env.APPDATA).trim(), 'opencode')
      : '',
    path.join(os.homedir(), '.local', 'share', 'opencode'),
    path.join(os.homedir(), 'Library', 'Application Support', 'opencode'),
  ].filter(Boolean))];
}

function isIsolatedOpenCodeDataDir(resolvedHome: string): boolean {
  const defaultConfigDir = path.resolve(os.homedir(), '.opencode');
  if (resolvedHome === defaultConfigDir) return false;
  return fs.existsSync(path.join(resolvedHome, 'opencode', 'opencode.db'))
    || fs.existsSync(path.join(resolvedHome, 'opencode.db'));
}

/**
 * Resolve OpenCode SQLite DB aligned with Farming History (`agent-session-inventory.cts`).
 * Farming's OpenCode Agent Home is OPENCODE_CONFIG_DIR (`~/.opencode`), while the live DB
 * lives in standard XDG data locations (`$XDG_DATA_HOME/opencode/opencode.db`, `~/.local/share/opencode/opencode.db`).
 * Explicit isolated data dirs (containing `opencode/opencode.db` or `opencode.db`) are also supported.
 */
export function resolveOpenCodeDbPath(opencodeHome?: string): string | null {
  if (opencodeHome && opencodeHome.trim()) {
    const resolved = path.resolve(opencodeHome.trim());
    const nested = path.join(resolved, 'opencode', 'opencode.db');
    if (fs.existsSync(nested)) return nested;
    const direct = path.join(resolved, 'opencode.db');
    if (fs.existsSync(direct)) return direct;
  }
  for (const dataRoot of openCodeStandardDataRoots()) {
    const candidate = path.join(dataRoot, 'opencode.db');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function buildOpenCodeEnv(opencodeHome?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (opencodeHome && opencodeHome.trim()) {
    const resolved = path.resolve(opencodeHome.trim());
    // Align with agent-session-history.cts: Farming's Agent Home is OPENCODE_CONFIG_DIR.
    env.OPENCODE_CONFIG_DIR = resolved;
    // Only override XDG_DATA_HOME when caller explicitly points at an isolated OpenCode data dir.
    if (isIsolatedOpenCodeDataDir(resolved)) {
      env.XDG_DATA_HOME = path.basename(resolved) === 'opencode' ? path.dirname(resolved) : resolved;
    }
  }
  return env;
}

/** Locate all source files for an exact session on the current machine (for push or pull-source). */
export async function locateTransferSource(options: {
  provider: TransferProvider;
  sessionId: string;
  providerHomePath: string;
  tempRoot: string;
  opencodeBin?: string;
}): Promise<LocatedTransferSource | null> {
  const { provider, sessionId, providerHomePath, tempRoot } = options;
  if (!isSafeTransferSessionId(sessionId)) return null;
  const tempFiles: string[] = [];
  const cleanup = async () => {
    for (const file of tempFiles) {
      await fsp.rm(file, { recursive: true, force: true }).catch(() => {});
    }
  };

  if (provider === 'codex') {
    const rolloutPath = await findExactCodexRolloutFile(providerHomePath, sessionId);
    if (!rolloutPath) return null;
    const stat = await fsp.stat(rolloutPath);
    const first = await readFirstJsonLine(rolloutPath);
    const payload = first && typeof first.payload === 'object' && first.payload
      ? first.payload as Record<string, unknown>
      : {};
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
    const createdAt = typeof payload.timestamp === 'string'
      ? payload.timestamp
      : (typeof first?.timestamp === 'string' ? first.timestamp : new Date(stat.birthtimeMs || stat.mtimeMs).toISOString());
    return {
      provider,
      sessionId,
      providerHomePath,
      title: `Codex ${sessionId.slice(0, 8)}`,
      sourceWorkspace: cwd,
      createdAt,
      updatedAt: new Date(stat.mtimeMs).toISOString(),
      files: [{ role: 'codex-rollout', mode: 'append', filePath: rolloutPath }],
      cleanup,
    };
  }

  if (provider === 'claude') {
    const transcriptPath = await findExactClaudeSessionFile(providerHomePath, sessionId);
    if (!transcriptPath) return null;
    const stat = await fsp.stat(transcriptPath);
    const meta = await readClaudeBasicMeta(transcriptPath);
    return {
      provider,
      sessionId,
      providerHomePath,
      title: meta.title || `Claude ${sessionId.slice(0, 8)}`,
      sourceWorkspace: meta.cwd,
      createdAt: meta.createdAt || new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(),
      updatedAt: new Date(stat.mtimeMs).toISOString(),
      files: [{ role: 'claude-transcript', mode: 'append', filePath: transcriptPath }],
      cleanup,
    };
  }

  if (provider === 'agy') {
    const dbPath = path.join(providerHomePath, 'conversations', `${sessionId}.db`);
    const transcriptPath = path.join(providerHomePath, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    const fullTranscriptPath = path.join(providerHomePath, 'brain', sessionId, '.system_generated', 'logs', 'transcript_full.jsonl');
    const hasDb = fs.existsSync(dbPath);
    const hasTranscript = fs.existsSync(transcriptPath);
    const hasFullTranscript = fs.existsSync(fullTranscriptPath);
    if (!hasDb && !hasTranscript) return null;

    const files: LocatedTransferFile[] = [];
    let latestMtime = 0;
    if (hasDb) {
      await assertPathContainedInRoot(providerHomePath, dbPath);
      const dbStat = await fsp.stat(dbPath);
      latestMtime = Math.max(latestMtime, dbStat.mtimeMs);
      const snapDir = await fsp.mkdtemp(path.join(tempRoot, 'agy-snap-'));
      tempFiles.push(snapDir);
      const snapDb = path.join(snapDir, `${sessionId}.db`);
      await createConsistentSqliteBackup(dbPath, snapDb);
      files.push({ role: 'agy-db', mode: 'chunked', filePath: snapDb, tempFile: true });
    }
    if (hasTranscript) {
      await assertPathContainedInRoot(providerHomePath, transcriptPath);
      const stat = await fsp.stat(transcriptPath);
      latestMtime = Math.max(latestMtime, stat.mtimeMs);
      files.push({ role: 'agy-transcript', mode: 'append', filePath: transcriptPath });
    }
    if (hasFullTranscript) {
      await assertPathContainedInRoot(providerHomePath, fullTranscriptPath);
      const stat = await fsp.stat(fullTranscriptPath);
      latestMtime = Math.max(latestMtime, stat.mtimeMs);
      files.push({ role: 'agy-transcript-full', mode: 'append', filePath: fullTranscriptPath });
    }
    const workspace = readAgyConversationWorkspace(providerHomePath, sessionId) || '';
    const title = readAgyTitleFromSummaries(providerHomePath, sessionId) || `Antigravity ${sessionId.slice(0, 8)}`;
    return {
      provider,
      sessionId,
      providerHomePath,
      title,
      sourceWorkspace: workspace,
      createdAt: latestMtime > 0 ? new Date(latestMtime).toISOString() : new Date().toISOString(),
      updatedAt: latestMtime > 0 ? new Date(latestMtime).toISOString() : new Date().toISOString(),
      files,
      cleanup,
    };
  }

  if (provider === 'opencode') {
    const snapDir = await fsp.mkdtemp(path.join(tempRoot, 'opencode-export-'));
    tempFiles.push(snapDir);
    const exportPath = path.join(snapDir, `${sessionId}.json`);
    try {
      const meta = await exportOpenCodeSessionToFile(sessionId, exportPath, {
        opencodeBin: options.opencodeBin,
        opencodeHome: providerHomePath,
      });
      return {
        provider,
        sessionId,
        providerHomePath,
        title: meta.title,
        sourceWorkspace: meta.workspace,
        createdAt: meta.createdAt || new Date().toISOString(),
        updatedAt: meta.updatedAt || new Date().toISOString(),
        files: [{ role: 'opencode-export', mode: 'whole', filePath: exportPath, tempFile: true }],
        cleanup,
      };
    } catch {
      await cleanup();
      return null;
    }
  }

  return null;
}

async function readClaudeBasicMeta(filePath: string): Promise<{ cwd: string; title: string; createdAt: string }> {
  let cwd = '';
  let title = '';
  let createdAt = '';
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(128 * 1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const lines = buf.subarray(0, bytesRead).toString('utf8').split('\n');
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as Record<string, unknown>;
        if (!cwd && typeof entry.cwd === 'string' && entry.cwd.trim()) cwd = entry.cwd.trim();
        if (!createdAt && typeof entry.timestamp === 'string' && entry.timestamp.trim()) createdAt = entry.timestamp.trim();
        if (!title && entry.type === 'user') {
          const msg = entry.message && typeof entry.message === 'object' ? entry.message as Record<string, unknown> : null;
          if (typeof msg?.content === 'string' && msg.content.trim()) {
            title = msg.content.trim().split('\n')[0].slice(0, 80);
          }
        }
        if (cwd && title && createdAt) break;
      } catch {
        // ignore partial final line
      }
    }
  } finally {
    await handle.close();
  }
  return { cwd, title, createdAt };
}

function readAgyTitleFromSummaries(agyHome: string, sessionId: string): string {
  const sqlite = loadNodeSqlite();
  if (!sqlite) return '';
  const dbPath = path.join(agyHome, 'conversation_summaries.db');
  if (!fs.existsSync(dbPath)) return '';
  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1_000 });
    const row = db.prepare('SELECT title FROM conversation_summaries WHERE conversation_id = ? LIMIT 1').get(sessionId);
    return typeof row?.title === 'string' ? row.title.trim() : '';
  } catch {
    return '';
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/**
 * Derive exact destination path server-side from trusted Provider Home, validated sessionId,
 * artifact role, and resolved workspace. Never trusts arbitrary client filesystem paths.
 */
export async function resolveDestinationArtifactPath(options: {
  provider: TransferProvider;
  providerHomePath: string;
  sessionId: string;
  role: TransferArtifactRole;
  createdAt?: string;
  targetWorkspace?: string;
}): Promise<string> {
  const { provider, providerHomePath, sessionId, role, createdAt, targetWorkspace } = options;
  if (!isSafeTransferSessionId(sessionId)) {
    throw new Error(`Unsafe session ID: ${sessionId}`);
  }
  const home = path.resolve(providerHomePath);

  let destPath = '';
  if (provider === 'codex' && role === 'codex-rollout') {
    const existing = await findExactCodexRolloutFile(home, sessionId);
    if (existing) {
      destPath = existing;
    } else {
      const d = createdAt && Number.isFinite(Date.parse(createdAt)) ? new Date(createdAt) : new Date();
      const yyyy = String(d.getUTCFullYear());
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const ts = d.toISOString().replace(/\.\d{3}Z$/, '').replace(/:/g, '-');
      destPath = path.join(home, 'sessions', yyyy, mm, dd, `rollout-${ts}-${sessionId}.jsonl`);
    }
  } else if (provider === 'agy') {
    if (role === 'agy-db') {
      destPath = path.join(home, 'conversations', `${sessionId}.db`);
    } else if (role === 'agy-transcript') {
      destPath = path.join(home, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    } else if (role === 'agy-transcript-full') {
      destPath = path.join(home, 'brain', sessionId, '.system_generated', 'logs', 'transcript_full.jsonl');
    }
  } else if (provider === 'claude' && role === 'claude-transcript') {
    const resolvedWs = await canonicalizeTargetWorkspace(targetWorkspace);
    if (!resolvedWs) {
      throw new Error('Claude session transfer requires an existing target workspace directory');
    }
    const encodedDir = encodeClaudeProjectDir(resolvedWs);
    destPath = path.join(home, 'projects', encodedDir, `${sessionId}.jsonl`);
  }

  if (!destPath) {
    throw new Error(`Unsupported artifact role ${role} for provider ${provider}`);
  }
  await assertPathContainedInRoot(home, destPath);
  return destPath;
}

export async function canonicalizeTargetWorkspace(rawWorkspace?: string): Promise<string> {
  const trimmed = String(rawWorkspace || '').trim();
  if (!trimmed) return '';
  try {
    const real = await fsp.realpath(trimmed);
    const stat = await fsp.stat(real);
    return stat.isDirectory() ? real : '';
  } catch {
    return '';
  }
}

/**
 * P0 safety guard for Agy destination DBs:
 * NEVER unlink `-wal`/`-shm` sidecars! Reject replacement if any non-empty WAL exists
 * or if Antigravity reports active native work.
 */
export async function checkAgyDestinationWritable(
  agyHome: string,
  sessionId: string,
): Promise<{ ok: boolean; reason?: 'active_session' | 'wal_active'; message?: string }> {
  // Even a dormant session may still own undelivered results.
  if (await hasAgyActiveWork(agyHome, sessionId) || await hasAgyPendingWake(agyHome, sessionId)) {
    return {
      ok: false,
      reason: 'active_session',
      message: `Antigravity session ${sessionId} has active native work on destination.`,
    };
  }
  const dbPath = path.join(agyHome, 'conversations', `${sessionId}.db`);
  const walPath = `${dbPath}-wal`;
  try {
    const walStat = await fsp.stat(walPath);
    if (walStat.size > 0) {
      return {
        ok: false,
        reason: 'wal_active',
        message: `Antigravity destination DB ${sessionId}.db has a non-empty WAL (${walStat.size} bytes); refusing replacement to avoid discarding uncommitted/uncheckpointed transactions.`,
      };
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return { ok: true };
}

/**
 * Prove true fast-forward ancestry between an existing Agy destination DB and an incoming staged DB:
 * every existing step row in `steps` must match `(idx, step_type, sha256(step_payload))` in incoming DB,
 * and incoming must have `>=` steps.
 */
export function verifyAgyDbFastForwardAncestry(
  destDbPath: string,
  stagedDbPath: string,
): { ok: boolean; destSteps?: number; stagedSteps?: number; message?: string } {
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    return { ok: false, message: 'node:sqlite is unavailable to verify Antigravity DB ancestry' };
  }
  const readSteps = (dbFile: string): Array<{ idx: number; stepType: number; payloadHash: string }> => {
    let db: SqliteDatabaseSync | null = null;
    try {
      db = new sqlite.DatabaseSync(dbFile, { readOnly: true, timeout: 2_000 });
      const rows = db.prepare('SELECT idx, step_type, step_payload FROM steps ORDER BY idx ASC').all();
      return rows.map((row) => {
        const payload = row.step_payload instanceof Uint8Array || Buffer.isBuffer(row.step_payload)
          ? Buffer.from(row.step_payload)
          : Buffer.from(String(row.step_payload ?? ''));
        return {
          idx: Number(row.idx),
          stepType: Number(row.step_type),
          payloadHash: crypto.createHash('sha256').update(payload).digest('hex'),
        };
      });
    } finally {
      try { db?.close(); } catch { /* ignore */ }
    }
  };
  try {
    const dest = readSteps(destDbPath);
    const staged = readSteps(stagedDbPath);
    if (staged.length < dest.length) {
      return {
        ok: false,
        message: `Incoming Antigravity DB has fewer steps (${staged.length}) than destination (${dest.length}).`,
      };
    }
    for (let i = 0; i < dest.length; i++) {
      const a = dest[i];
      const b = staged[i];
      if (!b || a.idx !== b.idx || a.stepType !== b.stepType || a.payloadHash !== b.payloadHash) {
        return {
          ok: false,
          message: `Incoming Antigravity DB diverged from destination at step index ${a.idx}.`,
        };
      }
    }
    return { ok: true, destSteps: dest.length, stagedSteps: staged.length };
  } catch (err) {
    return { ok: false, message: `Failed to verify Antigravity DB ancestry: ${String(err)}` };
  }
}

/** Verify OpenCode export ancestry: destination message IDs must be a prefix of incoming message IDs. */
export async function verifyOpenCodeFastForwardAncestry(options: {
  sessionId: string;
  stagedJsonPath: string;
  opencodeHome?: string;
  opencodeBin?: string;
  tempRoot: string;
}): Promise<{ ok: boolean; message?: string }> {
  const incomingRaw = JSON.parse(await fsp.readFile(options.stagedJsonPath, 'utf8')) as {
    messages?: Array<{ info?: { id?: string } }>;
  };
  const incomingIds = (incomingRaw.messages || []).map(m => String(m?.info?.id || '')).filter(Boolean);
  const tmpDir = await fsp.mkdtemp(path.join(options.tempRoot, 'oc-dest-chk-'));
  try {
    const destExport = path.join(tmpDir, 'dest.json');
    try {
      await exportOpenCodeSessionToFile(options.sessionId, destExport, {
        opencodeBin: options.opencodeBin,
        opencodeHome: options.opencodeHome,
      });
    } catch {
      // Destination does not yet have this session -> fast-forward trivially holds
      return { ok: true };
    }
    const destRaw = JSON.parse(await fsp.readFile(destExport, 'utf8')) as {
      messages?: Array<{ info?: { id?: string } }>;
    };
    const destIds = (destRaw.messages || []).map(m => String(m?.info?.id || '')).filter(Boolean);
    if (incomingIds.length < destIds.length) {
      return {
        ok: false,
        message: `Incoming OpenCode session has fewer messages (${incomingIds.length}) than destination (${destIds.length}).`,
      };
    }
    for (let i = 0; i < destIds.length; i++) {
      if (destIds[i] !== incomingIds[i]) {
        return {
          ok: false,
          message: `Incoming OpenCode session diverged from destination at message #${i} (${destIds[i]}).`,
        };
      }
    }
    return { ok: true };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function generateForkSessionId(provider: TransferProvider): string {
  if (provider === 'opencode') {
    return `ses_${crypto.randomBytes(12).toString('hex')}`;
  }
  return crypto.randomUUID();
}

/** Rewrite staged Codex rollout JSONL for fork (new sessionId) and/or workspace metadata. */
export async function transformStagedCodexRollout(
  stagedPath: string,
  options: { targetSessionId: string; fork: boolean; targetWorkspace?: string },
): Promise<void> {
  if (!options.fork && !options.targetWorkspace) return;
  const raw = await fsp.readFile(stagedPath, 'utf8');
  const lines = raw.split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.type === 'session_meta' && obj.payload && typeof obj.payload === 'object') {
        const payload = obj.payload as Record<string, unknown>;
        if (options.fork) {
          payload.id = options.targetSessionId;
          if ('session_id' in payload) payload.session_id = options.targetSessionId;
          changed = true;
        }
        if (options.targetWorkspace) {
          payload.cwd = options.targetWorkspace;
          changed = true;
        }
        lines[i] = JSON.stringify(obj);
        break;
      }
    } catch {
      break;
    }
  }
  if (changed) {
    await fsp.writeFile(stagedPath, lines.join('\n'), 'utf8');
  }
}

/** Rewrite staged Claude JSONL for target workspace `cwd` and/or forked `sessionId`. */
export async function transformStagedClaudeTranscript(
  stagedPath: string,
  options: { targetSessionId: string; fork: boolean; targetWorkspace?: string },
): Promise<void> {
  if (!options.fork && !options.targetWorkspace) return;
  const raw = await fsp.readFile(stagedPath, 'utf8');
  const lines = raw.split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      let lineChanged = false;
      if (options.fork && typeof obj.sessionId === 'string') {
        obj.sessionId = options.targetSessionId;
        lineChanged = true;
      }
      if (options.targetWorkspace && typeof obj.cwd === 'string') {
        obj.cwd = options.targetWorkspace;
        lineChanged = true;
      }
      if (lineChanged) {
        lines[i] = JSON.stringify(obj);
        changed = true;
      }
    } catch {
      // keep unparseable line as-is
    }
  }
  if (changed) {
    await fsp.writeFile(stagedPath, lines.join('\n'), 'utf8');
  }
}

/** Rewrite staged Agy SQLite DB for fork (new cascade_id) and/or target workspace URI. */
export function transformStagedAgyDb(
  stagedDbPath: string,
  options: { targetSessionId: string; fork: boolean; targetWorkspace?: string },
): void {
  if (!options.fork && !options.targetWorkspace) return;
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    throw new Error('node:sqlite is required to transform Antigravity conversation database');
  }
  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(stagedDbPath, { timeout: 5_000 });
    const row = db.prepare('SELECT trajectory_id FROM trajectory_meta LIMIT 1').get();
    const trajectoryId = options.fork
      ? crypto.randomUUID()
      : (typeof row?.trajectory_id === 'string' && row.trajectory_id ? row.trajectory_id : crypto.randomUUID());
    if (options.fork) {
      db.prepare('UPDATE trajectory_meta SET cascade_id = ?, trajectory_id = ?').run(
        options.targetSessionId,
        trajectoryId,
      );
    }
    if (options.fork || options.targetWorkspace) {
      const blob = buildAgyTrajectoryMetadataBlob(options.targetSessionId, trajectoryId, options.targetWorkspace);
      db.prepare("INSERT OR REPLACE INTO trajectory_metadata_blob (id, data) VALUES ('main', ?)").run(blob);
    }
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/** Rewrite staged OpenCode JSON for fork (new sessionID) and run `opencode import`. */
export async function importStagedOpenCodeSession(
  stagedJsonPath: string,
  options: {
    targetSessionId: string;
    fork: boolean;
    targetWorkspace: string;
    opencodeHome?: string;
    opencodeBin?: string;
  },
): Promise<void> {
  if (options.fork) {
    const parsed = JSON.parse(await fsp.readFile(stagedJsonPath, 'utf8')) as {
      info?: Record<string, unknown>;
      messages?: Array<{ info?: Record<string, unknown>; parts?: Array<Record<string, unknown>> }>;
    };
    if (parsed.info) {
      parsed.info.id = options.targetSessionId;
    }
    for (const msg of parsed.messages || []) {
      if (msg.info && typeof msg.info === 'object') {
        msg.info.sessionID = options.targetSessionId;
      }
      for (const part of msg.parts || []) {
        if (part && typeof part === 'object' && 'sessionID' in part) {
          part.sessionID = options.targetSessionId;
        }
      }
    }
    await fsp.writeFile(stagedJsonPath, JSON.stringify(parsed), 'utf8');
  }
  const bin = options.opencodeBin || 'opencode';
  const env = buildOpenCodeEnv(options.opencodeHome);
  await execFileAsync(bin, ['import', stagedJsonPath], {
    cwd: options.targetWorkspace,
    env,
    timeout: 30_000,
  });
}
