import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import { Worker } from 'node:worker_threads';
import type { AgyBackgroundTaskReaderInput } from './agy-background-task-reader.cjs';

interface SqliteStatementSync {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabaseSync {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementSync;
  close(): void;
}

interface NodeSqliteModule {
  DatabaseSync: new (
    location: string,
    options?: { open?: boolean; readOnly?: boolean; timeout?: number }
  ) => SqliteDatabaseSync;
}

const SAFE_CONVERSATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function loadNodeSqlite(): NodeSqliteModule | null {
  try {
    return require('node:sqlite') as NodeSqliteModule;
  } catch {
    return null;
  }
}

let activeAgyTaskReads = 0;

/** Resolve live command handles in the exact native conversation database. */
export async function readAgyBackgroundTaskIds(
  home: string,
  sessionId: string,
  toolCallIds: readonly string[],
): Promise<Map<string, string>> {
  if (typeof home !== 'string' || !home || typeof sessionId !== 'string'
    || !SAFE_CONVERSATION_ID_RE.test(sessionId) || !Array.isArray(toolCallIds) || !toolCallIds.length || toolCallIds.length > 128) return new Map();
  const callIds = toolCallIds.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 256);
  if (!callIds.length || activeAgyTaskReads >= 4) return new Map();
  activeAgyTaskReads++;
  try {
    return await new Promise<Map<string, string>>(resolve => {
      const workerFile = (('pkg' in process && process.pkg) || process.env.FARMING_PACKAGED_RUNTIME === '1')
        ? 'agy-background-task-reader.pkg.js' : 'agy-background-task-reader.cjs';
      const workerData: AgyBackgroundTaskReaderInput = { home, sessionId, toolCallIds: callIds };
      const worker = new Worker(path.join(__dirname, workerFile), { execArgv: [], workerData });
      let result = new Map<string, string>();
      const timer = setTimeout(() => {
        void worker.terminate();
        resolve(new Map());
      }, 750);
      worker.once('message', (message: Map<string, string>) => { result = message; });
      worker.once('error', () => resolve(new Map()));
      worker.once('exit', code => {
        activeAgyTaskReads--;
        clearTimeout(timer);
        resolve(code === 0 ? result : new Map());
      });
    });
  } catch {
    activeAgyTaskReads--;
    return new Map();
  }
}

export function isSafeAgyConversationId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_CONVERSATION_ID_RE.test(value.trim());
}

function readProtobufVarint(value: Uint8Array, cursorRef: { cursor: number }, maxBytes: number): number {
  let result = 0n;
  for (let offset = 0; cursorRef.cursor < value.length && offset < maxBytes; offset++) {
    const byte = value[cursorRef.cursor++];
    // In a 10-byte 64-bit varint, bits 1..6 of the 10th byte cannot be set.
    if (offset === 9 && (byte & 0xfe) !== 0) throw new Error('Invalid protobuf varint overflow');
    result += BigInt(byte & 0x7f) << BigInt(7 * offset);
    if ((byte & 0x80) === 0) {
      if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Protobuf varint exceeds safe integer');
      return Number(result);
    }
  }
  throw new Error('Invalid protobuf varint');
}

function skipProtobufVarint(value: Uint8Array, cursorRef: { cursor: number }, maxBytes: number): void {
  for (let offset = 0; cursorRef.cursor < value.length && offset < maxBytes; offset++) {
    const byte = value[cursorRef.cursor++];
    if (offset === 9 && (byte & 0xfe) !== 0) throw new Error('Invalid protobuf varint overflow');
    if ((byte & 0x80) === 0) return;
  }
  throw new Error('Invalid protobuf varint');
}

function readProtobufLengthDelimitedField(value: Uint8Array, field: number): Uint8Array | null {
  const ref = { cursor: 0 };
  let found: Uint8Array | null = null;
  while (ref.cursor < value.length) {
    const tag = readProtobufVarint(value, ref, 5);
    const number = tag >>> 3;
    const wire = tag & 7;
    if (!number || tag > 0xffffffff) throw new Error('Invalid protobuf tag');
    if (number === field && (wire !== 2 || found)) throw new Error('Ambiguous protobuf field');
    if (wire === 0) {
      skipProtobufVarint(value, ref, 10);
      continue;
    }
    const size = wire === 2 ? readProtobufVarint(value, ref, 5) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    const end = ref.cursor + size;
    if (size < 0 || end > value.length) throw new Error('Invalid protobuf field');
    if (number === field) found = value.subarray(ref.cursor, end);
    ref.cursor = end;
  }
  return found;
}

function readProtobufVarintField(value: Uint8Array, field: number): number | null {
  const ref = { cursor: 0 };
  let found: number | null = null;
  while (ref.cursor < value.length) {
    const tag = readProtobufVarint(value, ref, 5);
    const number = tag >>> 3;
    const wire = tag & 7;
    if (!number || tag > 0xffffffff) throw new Error('Invalid protobuf tag');
    if (wire === 0) {
      if (number === field) {
        if (found !== null) throw new Error('Ambiguous protobuf field');
        found = readProtobufVarint(value, ref, 10);
      } else {
        skipProtobufVarint(value, ref, 10);
      }
      continue;
    }
    if (number === field) throw new Error('Unexpected protobuf wire type');
    const size = wire === 2 ? readProtobufVarint(value, ref, 5) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    const end = ref.cursor + size;
    if (size < 0 || end > value.length) throw new Error('Invalid protobuf field');
    ref.cursor = end;
  }
  return found;
}

const MAX_VALID_TIMESTAMP_MS = 8_640_000_000_000_000;
const MAX_VALID_TIMESTAMP_SEC = Math.floor(MAX_VALID_TIMESTAMP_MS / 1000);

export interface AgyNativeScheduledTask {
  callId: string;
  taskId?: string;
  createdAtMs?: number;
  wakeAt?: number;
  cronExpression?: string;
  prompt?: string;
  isDaemon?: boolean;
}

export interface AgyLiveScheduledTasksSnapshot {
  tasks: AgyNativeScheduledTask[];
  complete: boolean;
}

/** Read currently live Antigravity schedule steps (status PENDING/RUNNING) from native SQLite.
 *  Returns null when the native database is unavailable so callers do not drop ACP-observed state.
 *  Sets complete=false whenever any row could not be decoded completely, preventing destructive pruning. */
export async function readAgyLiveScheduledTasks(
  home: string,
  sessionId: string,
): Promise<AgyLiveScheduledTasksSnapshot | null> {
  if (!home || !isSafeAgyConversationId(sessionId)) return null;
  const sqlite = loadNodeSqlite();
  if (!sqlite) return null;
  let db: SqliteDatabaseSync | null = null;
  try {
    const root = await fs.promises.realpath(home);
    const dbPath = path.join(root, 'conversations', `${sessionId}.db`);
    if (!fs.existsSync(dbPath) || fs.realpathSync(dbPath) !== dbPath || !fs.lstatSync(dbPath).isFile()) return null;
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 200 });
    db.exec('PRAGMA query_only = ON; BEGIN');
    if (db.prepare('SELECT cascade_id FROM trajectory_meta WHERE cascade_id = ? LIMIT 1').get(sessionId)?.cascade_id !== sessionId) {
      return null;
    }
    const rows = db.prepare(`
      SELECT length(metadata) AS metadata_len,
             CASE WHEN length(metadata) <= 32768 THEN metadata END AS metadata,
             CASE WHEN length(task_details) <= 4096 THEN task_details END AS task_details
      FROM steps
      WHERE step_type = 132 AND status IN (1, 2)
      LIMIT 129
    `).all();
    let complete = rows.length <= 128;
    const boundedRows = rows.slice(0, 128);
    const schedules: AgyNativeScheduledTask[] = [];
    for (const row of boundedRows) {
      if (!(row.metadata instanceof Uint8Array) || row.metadata.length === 0) {
        // An active step_type=132 row with missing, empty, or oversized metadata
        // cannot be positively identified as a non-schedule tool.
        complete = false;
        continue;
      }
      try {
        const call = readProtobufLengthDelimitedField(row.metadata, 4);
        const name = call && readProtobufLengthDelimitedField(call, 2);
        const toolName = name ? Buffer.from(name).toString().trim() : '';
        if (!call || !toolName) {
          complete = false;
          continue;
        }
        // Only skip when we positively identify a non-schedule tool.
        if (toolName !== 'schedule') continue;
        const id = readProtobufLengthDelimitedField(call, 1);
        const callId = id ? Buffer.from(id).toString().trim() : '';
        if (!callId) {
          complete = false;
          continue;
        }
        let createdAtMs: number | undefined;
        try {
          const created = readProtobufLengthDelimitedField(row.metadata, 1);
          const createdSeconds = created ? readProtobufVarintField(created, 1) : null;
          if (typeof createdSeconds === 'number' && Number.isSafeInteger(createdSeconds)
            && createdSeconds > 0 && createdSeconds <= MAX_VALID_TIMESTAMP_SEC) {
            const ms = createdSeconds * 1000;
            if (Number.isSafeInteger(ms) && ms > 0 && ms <= MAX_VALID_TIMESTAMP_MS) createdAtMs = ms;
          }
        } catch {
          // Malformed optional timestamp must not discard a live schedule step.
        }
        const rawArgs = call && readProtobufLengthDelimitedField(call, 3);
        let durationSeconds: number | undefined;
        let cronExpression: string | undefined;
        let prompt: string | undefined;
        let isDaemon: boolean | undefined;
        if (rawArgs) {
          try {
            const parsed = JSON.parse(Buffer.from(rawArgs).toString('utf8')) as Record<string, unknown>;
            const rawDuration = Number(parsed?.DurationSeconds);
            if (Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration <= MAX_VALID_TIMESTAMP_SEC) {
              durationSeconds = rawDuration;
            }
            if (typeof parsed?.CronExpression === 'string' && parsed.CronExpression.trim()) {
              cronExpression = parsed.CronExpression.trim().slice(0, 128);
            }
            if (typeof parsed?.Prompt === 'string' && parsed.Prompt.trim()) {
              prompt = parsed.Prompt.trim().slice(0, 512);
            }
            if (parsed?.IsDaemon === true) isDaemon = true;
          } catch {
            // Malformed tool arguments should not hide a live schedule step.
          }
        }
        let taskId: string | undefined;
        if (row.task_details instanceof Uint8Array) {
          try {
            const task = readProtobufLengthDelimitedField(row.task_details, 1);
            const candidate = task ? Buffer.from(task).toString() : '';
            const prefix = `${sessionId}/`;
            if (candidate.startsWith(prefix) && /^task-[0-9]+$/.test(candidate.slice(prefix.length))) {
              taskId = candidate;
            }
          } catch {
            // Malformed optional task_details must not discard a live schedule step.
          }
        }
        const computedWake = createdAtMs && durationSeconds ? createdAtMs + Math.round(durationSeconds * 1000) : undefined;
        const wakeAt = typeof computedWake === 'number' && Number.isSafeInteger(computedWake)
          && computedWake > 0 && computedWake <= MAX_VALID_TIMESTAMP_MS
          ? computedWake
          : undefined;
        schedules.push({
          callId,
          ...(taskId ? { taskId } : {}),
          ...(createdAtMs ? { createdAtMs } : {}),
          ...(wakeAt ? { wakeAt } : {}),
          ...(cronExpression ? { cronExpression } : {}),
          ...(prompt ? { prompt } : {}),
          ...(isDaemon ? { isDaemon } : {}),
        });
      } catch {
        // Malformed metadata makes this snapshot incomplete so tracked schedules are not pruned.
        complete = false;
      }
    }
    return { tasks: schedules, complete };
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* Ignore close errors. */ }
  }
}

function readAgyNativeActiveState(
  root: string,
  sessionId: string,
  options: { plannerOnly?: boolean; detachedToolCallIds?: ReadonlySet<string> } = {},
): boolean {
  const sqlite = loadNodeSqlite();
  if (!sqlite) return false;
  const dbPath = path.join(root, 'conversations', `${sessionId}.db`);
  if (!fs.existsSync(dbPath)) return false;
  let db: SqliteDatabaseSync | null = null;
  try {
    if (fs.realpathSync(dbPath) !== dbPath || !fs.lstatSync(dbPath).isFile()) return false;
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 200 });
    db.exec('PRAGMA query_only = ON; BEGIN');
    if (db.prepare('SELECT cascade_id FROM trajectory_meta WHERE cascade_id = ? LIMIT 1').get(sessionId)?.cascade_id !== sessionId) {
      return false;
    }
    if (options.plannerOnly) {
      return Boolean(db.prepare('SELECT 1 FROM steps WHERE step_type = 15 AND status IN (1, 2, 8) LIMIT 1').get());
    }
    // agy step statuses: 1=PENDING, 2=RUNNING, 8=GENERATING (e.g. long PLANNER_RESPONSE).
    // Exclude explicitly detached daemon commands and passive schedule sleep timers.
    const rows = db.prepare(`
      SELECT step_type, status,
             CASE WHEN length(metadata) <= 32768 THEN metadata END AS metadata
      FROM steps
      WHERE status IN (1, 2, 8)
      LIMIT 129
    `).all();
    const detached = options.detachedToolCallIds;
    for (const row of rows) {
      const stepType = typeof row.step_type === 'number' ? row.step_type : 0;
      if (stepType !== 132) return true;
      if (row.metadata instanceof Uint8Array) {
        try {
          const call = readProtobufLengthDelimitedField(row.metadata, 4);
          const id = call && readProtobufLengthDelimitedField(call, 1);
          const name = call && readProtobufLengthDelimitedField(call, 2);
          const toolName = name ? Buffer.from(name).toString() : '';
          const callId = id ? Buffer.from(id).toString() : '';
          if (toolName === 'schedule') continue;
          if (callId && detached?.has(callId)) continue;
        } catch {
          // Malformed metadata cannot exclude an active step from silence verification.
        }
      }
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch { /* Ignore close errors. */ }
  }
}

// A queued result can precede end_turn. A previous turn's undelivered result
// must not hold a new reply. Transfer checks intentionally inspect all dates.
export async function hasAgyPendingWake(home: string, sessionId: string, sinceMs?: number): Promise<boolean> {
  if (!home || !isSafeAgyConversationId(sessionId)) return false;
  const inWindow = (timestamp: unknown, modifiedAt: number) => {
    if (sinceMs === undefined) return true;
    const created = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
    // Older records lack timestamps. Their file must at least have changed
    // during this turn. Native log dates can have only second precision.
    if (!Number.isFinite(created)) return Math.ceil(modifiedAt) >= sinceMs;
    return created >= (String(timestamp).includes('.') ? sinceMs : Math.floor(sinceMs / 1000) * 1000);
  };
  try {
    const root = await fs.promises.realpath(home);
    const directory = path.join(root, 'brain', sessionId, '.system_generated');
    const read = async (file: string, tail = false) => {
      if (await fs.promises.realpath(file) !== file) return null;
      const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || !tail && stat.size > 64 * 1024) return null;
        const size = Math.min(64 * 1024, stat.size);
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buffer, 0, size, stat.size - size);
        return { text: buffer.toString('utf8', 0, bytesRead), modifiedAt: stat.mtimeMs };
      } finally { await handle.close(); }
    };
    const log = path.join(directory, 'logs', 'transcript.jsonl');
    const nativeLog = await read(log, true).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const last = nativeLog?.text.trimEnd().split('\n').at(-1);
    if (nativeLog && last) {
      const step = JSON.parse(last);
      if (step.type === 'SYSTEM_MESSAGE' && inWindow(step.created_at, nativeLog.modifiedAt) && typeof step.content === 'string'
        && step.content.includes('MESSAGE_PRIORITY_HIGH')) return true;
    }
    const inbox = path.join(directory, 'messages');
    const hasUnreadInbox = await (async () => {
      try {
        if (await fs.promises.realpath(inbox) !== inbox) return false;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
      const receiptFile = path.join(inbox, 'read.json');
      const receipt = await read(receiptFile).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return { text: '{}' };
        throw error;
      });
      if (!receipt) throw new Error('Cannot read native inbox receipts');
      const receipts = JSON.parse(receipt.text);
      const entries = await fs.promises.opendir(inbox);
      let examined = 0;
      let unread = 0;
      for await (const entry of entries) {
        if (++examined > 8192) throw new Error('Inbox is too large to verify');
        if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'read.json') continue;
        const id = entry.name.slice(0, -5);
        if (receipts[id] === true) continue;
        if (++unread > 256) throw new Error('Unread inbox is too large to verify');
        const record = await read(path.join(inbox, entry.name));
        if (!record) throw new Error('Cannot read native inbox message');
        const message = JSON.parse(record.text);
        if (message.priority === 'MESSAGE_PRIORITY_HIGH' && inWindow(message.timestamp, record.modifiedAt)
          && receipts[message.id || id] !== true) return true;
      }
      return false;
    })();
    if (hasUnreadInbox) return true;
    return readAgyNativeActiveState(root, sessionId, { plannerOnly: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new Error('Could not confirm the Antigravity background notification state', { cause: error });
  }
}

/** Only native execution may start a recovered turn or renew a silence deadline.
 * Unread notifications can survive a hard stop indefinitely. */
export async function hasAgyActiveWork(
  home: string,
  sessionId: string,
  detachedToolCallIds: ReadonlySet<string> = new Set(),
): Promise<boolean> {
  if (!home || !isSafeAgyConversationId(sessionId)) return false;
  try {
    const root = await fs.promises.realpath(home);
    return readAgyNativeActiveState(root, sessionId, { detachedToolCallIds });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error('Could not confirm the Antigravity active work state', { cause: error });
    }
    return false;
  }
}

function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let n = value >>> 0;
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  return Buffer.from(bytes);
}

function encodeLengthDelimitedField(tag: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeVarint(payload.length), payload]);
}

export function buildAgyTrajectoryMetadataBlob(
  conversationId: string,
  trajectoryId: string = crypto.randomUUID(),
  cwd?: string
): Buffer {
  const cidBuf = Buffer.from(conversationId, 'utf8');
  const tidBuf = Buffer.from(trajectoryId, 'utf8');
  const trimmedCwd = typeof cwd === 'string' ? cwd.trim() : '';
  if (trimmedCwd && path.isAbsolute(trimmedCwd)) {
    const normalizedPath = path.resolve(trimmedCwd);
    const fileUri = pathToFileURL(normalizedPath).href;
    const uriBuf = Buffer.from(fileUri, 'utf8');
    const workspaceEntry = Buffer.concat([
      encodeLengthDelimitedField(0x0a, uriBuf),
      Buffer.from([0x1a, 0x00])
    ]);
    return Buffer.concat([
      encodeLengthDelimitedField(0x0a, workspaceEntry),
      encodeLengthDelimitedField(0x1a, tidBuf),
      encodeLengthDelimitedField(0x32, cidBuf),
      encodeLengthDelimitedField(0x3a, uriBuf)
    ]);
  }
  return Buffer.concat([
    encodeLengthDelimitedField(0x1a, tidBuf),
    encodeLengthDelimitedField(0x32, cidBuf)
  ]);
}

/** Validate provider identity without repairing or creating historical data. */
export function hasAgyConversationDatabase(agyHomePath: string, conversationId: string): boolean {
  if (!isSafeAgyConversationId(conversationId)) return false;
  const sqlite = loadNodeSqlite();
  if (!sqlite) return false;
  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(path.join(agyHomePath, 'conversations', `${conversationId.trim()}.db`), { readOnly: true, timeout: 1000 });
    const row = db.prepare('SELECT cascade_id FROM trajectory_meta WHERE cascade_id = ? LIMIT 1').get(conversationId.trim());
    return row?.cascade_id === conversationId.trim();
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/**
 * Pre-initializes `<agyHomePath>/conversations/<conversationId>.db` with an empty
 * `trajectory_meta` record so `agy --conversation <conversationId>` starts a fresh
 * session with that exact UUID without emitting "not found, starting new conversation".
 */
export function ensureAgyConversationDatabase(
  agyHomePath: string,
  conversationId: string,
  cwd?: string
): boolean {
  const normalizedHome = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  const normalizedId = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (!normalizedHome || !isSafeAgyConversationId(normalizedId)) return false;

  const sqlite = loadNodeSqlite();
  if (!sqlite) return false;

  const conversationsDir = path.join(normalizedHome, 'conversations');
  const dbPath = path.join(conversationsDir, `${normalizedId}.db`);
  if (fs.existsSync(dbPath)) {
    if (!hasAgyConversationDatabase(normalizedHome, normalizedId)) return false;
    let existingDb: SqliteDatabaseSync | null = null;
    try {
      existingDb = new sqlite.DatabaseSync(dbPath, { timeout: 1000 });
      existingDb.exec(
        'PRAGMA journal_mode = WAL;' +
        'PRAGMA user_version = 1;' +
        'DELETE FROM trajectory_meta WHERE trajectory_type = 0 AND EXISTS (SELECT 1 FROM trajectory_meta WHERE cascade_id = ' +
        `'${normalizedId.replace(/'/g, "''")}' AND trajectory_type != 0);`
      );
      const metaRow = existingDb
        .prepare('SELECT trajectory_id FROM trajectory_meta WHERE cascade_id = ? AND trajectory_type != 0 LIMIT 1')
        .get(normalizedId);
      const trajectoryId =
        typeof metaRow?.trajectory_id === 'string' && metaRow.trajectory_id.trim()
          ? metaRow.trajectory_id.trim()
          : crypto.randomUUID();
      const blobRow = existingDb
        .prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main' LIMIT 1")
        .get();
      const existingBlob = blobRow?.data;
      const hasNonEmptyBlob =
        (existingBlob instanceof Uint8Array || Buffer.isBuffer(existingBlob)) &&
        existingBlob.byteLength > 0;
      if (!hasNonEmptyBlob) {
        const metadataBlob = buildAgyTrajectoryMetadataBlob(normalizedId, trajectoryId, cwd);
        existingDb
          .prepare("INSERT OR REPLACE INTO trajectory_metadata_blob (id, data) VALUES ('main', ?)")
          .run(metadataBlob);
      }
    } catch {
      // Ignore best-effort repair failures on read-only or locked DBs.
    } finally {
      try {
        existingDb?.close();
      } catch {
        // Ignore close errors.
      }
    }
    return true;
  }

  let db: SqliteDatabaseSync | null = null;
  try {
    fs.mkdirSync(conversationsDir, { recursive: true });
    db = new sqlite.DatabaseSync(dbPath);
    db.exec(
      'PRAGMA user_version = 1;' +
      'CREATE TABLE IF NOT EXISTS `trajectory_meta` (`trajectory_id` text,`cascade_id` text,`trajectory_type` integer,`source` integer,PRIMARY KEY (`trajectory_id`));' +
      'CREATE TABLE IF NOT EXISTS `steps` (`idx` integer,`step_type` integer NOT NULL DEFAULT 0,`status` integer NOT NULL DEFAULT 0,`has_subtrajectory` numeric NOT NULL DEFAULT false,`metadata` blob,`error_details` blob,`permissions` blob,`task_details` blob,`render_info` blob,`step_payload` blob,`step_format` integer NOT NULL DEFAULT 0,PRIMARY KEY (`idx`));' +
      'CREATE INDEX IF NOT EXISTS `idx_steps_status` ON `steps`(`status`);' +
      'CREATE INDEX IF NOT EXISTS `idx_steps_step_type` ON `steps`(`step_type`);' +
      'CREATE TABLE IF NOT EXISTS `gen_metadata` (`idx` integer,`data` blob,`size` integer NOT NULL DEFAULT 0,PRIMARY KEY (`idx`));' +
      'CREATE TABLE IF NOT EXISTS `executor_metadata` (`idx` integer,`data` blob,PRIMARY KEY (`idx`));' +
      'CREATE TABLE IF NOT EXISTS `parent_references` (`idx` integer,`data` blob,PRIMARY KEY (`idx`));' +
      'CREATE TABLE IF NOT EXISTS `trajectory_metadata_blob` (`id` text DEFAULT "main",`data` blob,PRIMARY KEY (`id`));' +
      'CREATE TABLE IF NOT EXISTS `battle_mode_infos` (`idx` integer,`data` blob,PRIMARY KEY (`idx`));'
    );
    const trajectoryId = crypto.randomUUID();
    const metadataBlob = buildAgyTrajectoryMetadataBlob(normalizedId, trajectoryId, cwd);
    db.prepare(
      'INSERT OR IGNORE INTO trajectory_meta (trajectory_id, cascade_id, trajectory_type, source) VALUES (?, ?, 4, 17)'
    ).run(trajectoryId, normalizedId);
    db.prepare(
      "INSERT OR IGNORE INTO trajectory_metadata_blob (id, data) VALUES ('main', ?)"
    ).run(metadataBlob);
    return true;
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
}

export interface AgyConversationSummaryRow {
  conversationId: string;
  title: string | null;
  stepCount: number;
  updatedAtMs: number | null;
  cwd?: string | null;
}

function parseFirstWorkspaceUri(rawWorkspaceUris: unknown): string | null {
  if (typeof rawWorkspaceUris !== 'string' || !rawWorkspaceUris.trim()) return null;
  try {
    const parsed = JSON.parse(rawWorkspaceUris) as unknown;
    if (!Array.isArray(parsed)) return null;
    for (const item of parsed) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const trimmed = item.trim();
      if (trimmed.startsWith('file://')) {
        try {
          const url = new URL(trimmed);
          const decoded = decodeURIComponent(url.pathname);
          if (decoded) return decoded;
        } catch {
          const fallback = decodeURIComponent(trimmed.slice('file://'.length));
          if (fallback) return fallback;
        }
      } else if (path.isAbsolute(trimmed)) {
        return trimmed;
      }
    }
  } catch {
    // Ignore malformed workspace_uris JSON.
  }
  return null;
}

export function readAgyConversationSummaries(agyHomePath: string): Map<string, AgyConversationSummaryRow> {
  const result = new Map<string, AgyConversationSummaryRow>();
  const normalizedHome = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  if (!normalizedHome) return result;

  const summaryDbPath = path.join(normalizedHome, 'conversation_summaries.db');
  if (!fs.existsSync(summaryDbPath)) return result;

  const sqlite = loadNodeSqlite();
  if (!sqlite) return result;

  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(summaryDbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          'SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris FROM conversation_summaries'
        )
        .all();
      for (const row of rows) {
        const key = typeof row.conversation_id === 'string' ? row.conversation_id.trim() : '';
        if (!isSafeAgyConversationId(key)) continue;
        const stepCount =
          typeof row.step_count === 'number' && Number.isFinite(row.step_count)
            ? row.step_count
            : 0;
        const cleanedTitle = cleanAgyUserInputText(row.title);
        const cleanedPreview = cleanAgyUserInputText(row.preview);
        const previewFirstLine = cleanedPreview
          ? cleanedPreview.split(/\r?\n/).map(line => line.trim()).find(Boolean) || ''
          : '';
        const title = cleanedTitle || previewFirstLine || null;
        const parsedTime =
          typeof row.last_modified_time === 'string' ? Date.parse(row.last_modified_time) : NaN;
        const updatedAtMs = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : null;
        const cwd = parseFirstWorkspaceUri(row.workspace_uris);
        result.set(key, {
          conversationId: key,
          title,
          stepCount,
          updatedAtMs,
          cwd
        });
      }
    } catch {
      // Table conversation_summaries may not exist in synthetic test fixtures.
    }

    try {
      const rows = db
        .prepare('SELECT key, step_count, summary_blob FROM trajectory_summaries')
        .all();
      for (const row of rows) {
        const key = typeof row.key === 'string' ? row.key.trim() : '';
        if (!isSafeAgyConversationId(key) || result.has(key)) continue;
        const stepCount = typeof row.step_count === 'number' && Number.isFinite(row.step_count)
          ? row.step_count
          : 0;
        let title: string | null = null;
        const blob = row.summary_blob;
        if (blob instanceof Uint8Array || Buffer.isBuffer(blob)) {
          const buf = Buffer.from(blob);
          if (buf.length >= 2 && buf[0] === 0x0a) {
            const titleLen = buf[1];
            if (buf.length >= 2 + titleLen && titleLen > 0) {
              const candidate = buf.subarray(2, 2 + titleLen).toString('utf8').trim();
              if (candidate && !candidate.startsWith('1.0:')) {
                title = candidate;
              }
            }
          }
        }
        result.set(key, {
          conversationId: key,
          title,
          stepCount,
          updatedAtMs: null,
          cwd: null
        });
      }
    } catch {
      // Table trajectory_summaries may not exist in real agy 1.3.5 DBs.
    }
  } catch {
    // Ignore corrupt or locked summary DB and fall back to transcript scanning.
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
  return result;
}

export function readAgyConversationStepCount(dbPath: string): number | null {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  const sqlite = loadNodeSqlite();
  if (!sqlite) return null;
  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT COUNT(*) AS step_count FROM steps').get();
      if (row && typeof row.step_count === 'number' && Number.isFinite(row.step_count)) {
        return row.step_count;
      }
    } catch {
      // Fall back to legacy/synthetic trajectory_meta.step_count column.
    }
    const legacyRow = db.prepare('SELECT step_count FROM trajectory_meta LIMIT 1').get();
    if (
      legacyRow &&
      typeof legacyRow.step_count === 'number' &&
      Number.isFinite(legacyRow.step_count)
    ) {
      return legacyRow.step_count;
    }
    return 0;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
}

// Capture the persisted boundary before admitting a turn. Missing evidence must
// never allow a previous completed turn to override a new provider error.
export function readAgyLatestUserStepIndex(agyHomePath: string, conversationId: string): number | null {
  if (!agyHomePath.trim() || !isSafeAgyConversationId(conversationId)) return null;
  const sqlite = loadNodeSqlite();
  if (!sqlite) return null;
  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(path.join(agyHomePath, 'conversations', `${conversationId}.db`), { readOnly: true });
    const row = db.prepare('SELECT MAX(idx) AS max_idx FROM steps WHERE step_type = 14').get();
    return row?.max_idx === null ? -1 : typeof row?.max_idx === 'number' ? row.max_idx : null;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* Ignore close errors. */ }
  }
}

export function didAgyCurrentTurnCompleteCleanly(
  agyHomePath: string,
  conversationId: string,
  previousUserStepIndex: number | null
): boolean {
  if (previousUserStepIndex === null) return false;
  const normalizedHome = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  const normalizedId = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (!normalizedHome || !isSafeAgyConversationId(normalizedId)) return false;

  const dbPath = path.join(normalizedHome, 'conversations', `${normalizedId}.db`);
  if (!fs.existsSync(dbPath)) return false;

  const sqlite = loadNodeSqlite();
  if (!sqlite) return false;

  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const latestUserRow = db
      .prepare('SELECT MAX(idx) AS max_idx FROM steps WHERE step_type = 14')
      .get() as { max_idx?: number | null } | undefined;
    const latestUserIdx =
      typeof latestUserRow?.max_idx === 'number' && Number.isFinite(latestUserRow.max_idx)
        ? latestUserRow.max_idx
        : -1;
    if (latestUserIdx < 0 || latestUserIdx <= previousUserStepIndex) return false;

    const turnSteps = db
      .prepare('SELECT idx, step_type, status FROM steps WHERE idx > ? ORDER BY idx ASC')
      .all(latestUserIdx) as Array<{ idx?: number; step_type?: number; status?: number }>;
    if (!Array.isArray(turnSteps) || turnSteps.length === 0) return false;

    let lastCompletedPlannerResponseIndex = -1;
    for (let index = 0; index < turnSteps.length; index += 1) {
      const step = turnSteps[index];
      const stepType = typeof step.step_type === 'number' ? step.step_type : 0;
      const status = typeof step.status === 'number' ? step.status : 0;
      if (stepType === 15 && status === 3) {
        lastCompletedPlannerResponseIndex = index;
      }
    }
    if (lastCompletedPlannerResponseIndex < 0) return false;

    for (let index = lastCompletedPlannerResponseIndex + 1; index < turnSteps.length; index += 1) {
      const step = turnSteps[index];
      const stepType = typeof step.step_type === 'number' ? step.step_type : 0;
      const status = typeof step.status === 'number' ? step.status : 0;
      // step_type 17 is CORTEX_STEP_TYPE_ERROR_MESSAGE; status 7 is ERROR (except tool step 132 which model can recover from).
      if (stepType === 17) return false;
      if (status === 7 && stepType !== 132) return false;
    }
    const lastStep = turnSteps[turnSteps.length - 1];
    // A completed tool can still be awaiting the model's next response. It is
    // not evidence that an interrupted provider turn finished successfully.
    return lastStep?.step_type === 15 && lastStep.status === 3;
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
}

function isRecoverableAgyTransportError(error: unknown): boolean {
  if (typeof error !== 'string') return false;
  // Never reinterpret account, model, protocol or tool failures as recovered
  // merely because the CLI also persisted a later explanatory response.
  if (/\b(?:401|402|403|429|unauthorized|authentication|billing|quota|usage.limit|rate.limit|model.not.found|invalid.api.key)\b/i.test(error)) return false;
  return /\b(?:ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH)\b|connection reset by peer|socket hang up|stream idle timeout|stream disconnected before completion|connection (?:timed out|closed unexpectedly)/i.test(error);
}

// Print results can retain an earlier error after native recovery. Reconcile
// against this admission's exact, completed native turn after clean CLI exit;
// this is observation, never another prompt or a transport-driven replay.
export async function isAgySupersededResultError(
  agyHomePath: string,
  conversationId: string,
  previousUserStepIndex: number | null,
  error: string
): Promise<boolean> {
  if (!error || !didAgyCurrentTurnCompleteCleanly(agyHomePath, conversationId, previousUserStepIndex)) return false;
  const sqlite = loadNodeSqlite();
  if (!sqlite || previousUserStepIndex === null) return false;
  let db: SqliteDatabaseSync | null = null;
  let transcript: fs.promises.FileHandle | null = null;
  try {
    db = new sqlite.DatabaseSync(path.join(agyHomePath, 'conversations', `${conversationId}.db`), { readOnly: true, timeout: 1000 });
    const latestUser = db.prepare('SELECT MAX(idx) AS idx FROM steps WHERE step_type = 14').get()?.idx;
    if (typeof latestUser !== 'number' || latestUser <= previousUserStepIndex) return false;
    // A second writer/input cannot lend its completion to this prompt.
    if (db.prepare('SELECT idx FROM steps WHERE step_type = 14 AND idx > ? LIMIT 2').all(previousUserStepIndex).length !== 1) return false;
    const turnSteps = db.prepare('SELECT idx, step_type, status FROM steps WHERE idx > ? ORDER BY idx').all(latestUser);
    if (turnSteps.some(step => step.status !== 3)) return false;
    const lastStep = turnSteps.at(-1);
    if (lastStep?.step_type !== 15) return false;
    const nativeErrors = new Set(db.prepare('SELECT idx FROM steps WHERE step_type = 17').all().map(row => row.idx));
    if (!nativeErrors.size) return false;
    const currentErrors = new Set(turnSteps.filter(step => step.step_type === 17).map(step => step.idx));
    transcript = await fs.promises.open(path.join(agyHomePath, 'brain', conversationId, '.system_generated', 'logs', 'transcript_full.jsonl'), 'r');
    const stat = await transcript.stat();
    // Missing, oversized or partially written evidence leaves the failure intact.
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return false;
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await transcript.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) return false;
      offset += bytesRead;
    }
    let matchedError = false;
    let currentInputRecorded = false;
    let completedResponseRecorded = false;
    const recordedCurrentErrors = new Set<number>();
    for (const line of buffer.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (entry.type === 'USER_INPUT' && entry.step_index === latestUser) currentInputRecorded = true;
      if (entry.type === 'PLANNER_RESPONSE' && entry.step_index === lastStep.idx && entry.status === 'DONE'
        && typeof entry.content === 'string' && entry.content.trim()
        && (entry.tool_calls == null || (Array.isArray(entry.tool_calls) && entry.tool_calls.length === 0))) completedResponseRecorded = true;
      if (entry.type !== 'ERROR_MESSAGE') continue;
      if (typeof entry.step_index !== 'number' || !nativeErrors.has(entry.step_index)) return false;
      if (entry.step_index > latestUser) {
        if (!currentErrors.has(entry.step_index) || !isRecoverableAgyTransportError(entry.error)) return false;
        recordedCurrentErrors.add(entry.step_index);
      }
      if (entry.error === error) matchedError = true;
    }
    // Recheck the admission boundary after asynchronous I/O; another writer must
    // not lend its completion to the result being reconciled.
    return matchedError && currentInputRecorded
      && (currentErrors.size === 0 || completedResponseRecorded)
      && recordedCurrentErrors.size === currentErrors.size
      && readAgyLatestUserStepIndex(agyHomePath, conversationId) === latestUser
      && JSON.stringify(db.prepare('SELECT idx, step_type, status FROM steps WHERE idx > ? ORDER BY idx').all(latestUser)) === JSON.stringify(turnSteps)
      && didAgyCurrentTurnCompleteCleanly(agyHomePath, conversationId, previousUserStepIndex);
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch { /* Preserve the original provider failure. */ }
    await transcript?.close().catch(() => {});
  }
}

export function readAgyConversationWorkspace(
  agyHomePath: string,
  conversationId: string
): string | null {
  const normalizedHome = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  const normalizedId = typeof conversationId === 'string' ? conversationId.trim() : '';
  if (!normalizedHome || !isSafeAgyConversationId(normalizedId)) return null;

  const dbPath = path.join(normalizedHome, 'conversations', `${normalizedId}.db`);
  if (!fs.existsSync(dbPath)) return null;

  const sqlite = loadNodeSqlite();
  if (!sqlite) return null;

  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    let blob: unknown = null;
    try {
      const row = db
        .prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main' LIMIT 1")
        .get();
      blob = row?.data;
    } catch {
      // Fall back to legacy trajectory_meta.metadata_blob if present.
    }
    if (!blob) {
      try {
        const legacy = db.prepare('SELECT metadata_blob FROM trajectory_meta LIMIT 1').get();
        blob = legacy?.metadata_blob;
      } catch {
        // Ignore missing table/column.
      }
    }
    if (blob instanceof Uint8Array || Buffer.isBuffer(blob)) {
      const text = Buffer.from(blob).toString('utf8');
      const match = text.match(/file:\/\/\/[^\x00-\x1f"'\s<>]+/);
      if (match) {
        try {
          const url = new URL(match[0]);
          const decoded = decodeURIComponent(url.pathname);
          if (decoded && path.isAbsolute(decoded)) return decoded;
        } catch {
          const fallback = decodeURIComponent(match[0].slice('file://'.length));
          if (fallback && path.isAbsolute(fallback)) return fallback;
        }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close errors.
    }
  }
}

export function unquoteAgyScalar(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed.trim();
    } catch {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

export function normalizeAgyToolArgs(
  rawArgs: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!rawArgs || typeof rawArgs !== 'object') return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawArgs)) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
        trimmed === 'true' ||
        trimmed === 'false' ||
        /^-?\d+(?:\.\d+)?$/.test(trimmed)
      ) {
        try {
          result[key] = JSON.parse(trimmed);
          continue;
        } catch {
          // Keep original string if JSON.parse fails.
        }
      }
    }
    result[key] = val;
  }
  return result;
}

export function cleanAgyUserInputText(raw: unknown, injectedPrompt = ''): string {
  if (typeof raw !== 'string') return '';
  let text = raw;
  const userReqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (userReqMatch) {
    text = userReqMatch[1];
  }
  // Older adapters prepended the configured instructions without a delimiter.
  // Remove only that exact leading payload, never a quoted occurrence in input.
  const prefix = injectedPrompt.trim();
  if (prefix && text.startsWith(`${prefix}\n\n`)) text = text.slice(prefix.length + 2);
  text = text.replace(/<farming-agent-context>[\s\S]*?<\/farming-agent-context>/gi, '');
  text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '');
  text = text.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
  text = text.replace(
    /(?:^|\r?\n)*Attached (?:image|audio):[^\r\n]*(?:(?:\r?\n)+(?:Image|Audio) path:[^\r\n]*)?/gi,
    ''
  );
  text = text.replace(/^(?:Image|Audio) path:[^\r\n]*$/gim, '');
  return text.trim();
}

export function agyExplicitHomeCliArgs(agyHomePath: string | null | undefined): string[] {
  const trimmed = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  if (!trimmed) return [];
  const resolved = path.resolve(trimmed);
  return ['--gemini_dir', path.dirname(resolved), '--app_data_dir', path.basename(resolved)];
}

export function agyHomeCliArgs(
  agyHomePath: string | null | undefined,
  defaultHomeRoot: string = os.homedir()
): string[] {
  const trimmed = typeof agyHomePath === 'string' ? agyHomePath.trim() : '';
  if (!trimmed) return [];
  const resolved = path.resolve(trimmed);
  const defaultResolved = path.resolve(defaultHomeRoot, '.gemini', 'antigravity');
  if (resolved === defaultResolved) return [];
  return agyExplicitHomeCliArgs(resolved);
}
