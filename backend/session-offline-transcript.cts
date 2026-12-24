'use strict';

import { constants } from 'node:fs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AcpSessionState, type AcpUpdate } from './acp-session-state.cjs';
import { acpTranscriptEntries } from './acp-transcript.cjs';
import { readAgyConversationWorkspace } from './agy-conversation-store.cjs';
import { projectAgyTranscriptRecord } from './agy-related-sessions.cjs';
import { buildTranscriptFromLines } from './codex-transcript.cjs';
import {
  findDshSessionFileAsync,
  readDshSessionReplaySnapshotAsync,
} from './dsh-session-store.cjs';
import {
  findCopilotSessionFileAsync,
  readCopilotSessionReplaySnapshotAsync,
} from './copilot-session-store.cjs';
import {
  assertPathContainedInRoot,
  findExactClaudeSessionFile,
  findExactCodexRolloutFile,
  isSafeTransferSessionId,
  normalizeTransferProvider,
  resolveOpenCodeDbPath,
  type TransferProvider,
} from './session-transfer-adapters.cjs';

export type OfflineTranscriptProvider = TransferProvider | 'dsh' | 'copilot';

export function normalizeOfflineTranscriptProvider(value: unknown): OfflineTranscriptProvider | null {
  const transfer = normalizeTransferProvider(value);
  if (transfer) return transfer;
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'dsh') return 'dsh';
  if (raw === 'copilot') return 'copilot';
  return null;
}

const PAGE_BYTES = 1024 * 1024;
const MAX_RECORDS = 1000;
const MAX_TURNS_LIMIT = 100;
const DEFAULT_MAX_TURNS = 20;
const MAX_OPENCODE_PARTS_PER_MESSAGE = 100;
const MAX_OPENCODE_PART_CHARS = 65_536;
const MAX_OPENCODE_PAGE_BYTES = 2 * 1024 * 1024;

export interface OfflineTranscriptResult {
  followRevision?: string;
  provider: OfflineTranscriptProvider;
  providerName: string;
  sessionId: string;
  providerHomeId: string;
  title: string;
  workspace: string;
  updatedAt: string;
  format: 'acp' | 'turns';
  session?: {
    sessionId: string;
    state: 'idle';
    includesLatest: boolean;
    truncated: boolean;
    entries: unknown[];
  };
  transcript?: {
    sessionId: string;
    state: 'idle';
    truncated: boolean;
    turns: unknown[];
  };
  hasMore: boolean;
  nextCursor: string | null;
}

export class OfflineTranscriptError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface SqliteStatementSync {
  all(...params: unknown[]): Array<Record<string, unknown>>;
  get(...params: unknown[]): Record<string, unknown> | undefined;
}

interface SqliteDatabaseSync {
  close(): void;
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

const PROVIDER_DISPLAY_NAMES: Record<OfflineTranscriptProvider, string> = {
  codex: 'Codex',
  agy: 'Antigravity',
  claude: 'Claude',
  opencode: 'OpenCode',
  dsh: 'DeepSeek Harness',
  copilot: 'GitHub Copilot',
};

interface ByteWindowCursor {
  provider: TransferProvider;
  sessionId: string;
  file: string;
  ino: number;
  dev: number;
  end: number;
}

function decodeByteCursor(
  raw: unknown,
  expected: { provider: TransferProvider; sessionId: string; file: string; ino: number; dev: number; size: number },
): number {
  if (raw == null || raw === '') return expected.size;
  if (typeof raw !== 'string' || raw.length > 2048) {
    throw new OfflineTranscriptError(400, 'invalid_cursor', 'Invalid transcript pagination cursor.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new OfflineTranscriptError(400, 'invalid_cursor', 'Malformed transcript pagination cursor.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OfflineTranscriptError(400, 'invalid_cursor', 'Invalid transcript pagination cursor.');
  }
  const c = parsed as Partial<ByteWindowCursor>;
  if (
    c.provider !== expected.provider
    || c.sessionId !== expected.sessionId
    || c.file !== expected.file
    || c.ino !== expected.ino
    || c.dev !== expected.dev
    || !Number.isSafeInteger(c.end)
    || Number(c.end) < 0
    || Number(c.end) > expected.size
  ) {
    throw new OfflineTranscriptError(409, 'stale_cursor', 'Transcript cursor is stale or invalid; reload from latest.');
  }
  return Number(c.end);
}

function encodeByteCursor(cursor: ByteWindowCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export class TranscriptUnchanged extends Error {}

function fileRevision(stat: fs.Stats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

/**
 * Bounded-I/O reverse JSONL window reader (max 1 MiB per page, aligned to newline boundaries).
 */
async function readBoundedJsonlWindow(
  rootDir: string,
  filePath: string,
  provider: TransferProvider,
  sessionId: string,
  rawCursor: unknown,
  knownRevision?: string,
): Promise<{
  rows: Array<{ offset: number; line: string; entry: Record<string, unknown> | null }>;
  windowStart: number;
  start: number;
  end: number;
  stat: fs.Stats;
}> {
  try {
    await assertPathContainedInRoot(rootDir, filePath);
  } catch (err) {
    throw new OfflineTranscriptError(400, 'invalid_file', String(err));
  }
  const handle = await fsp.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new OfflineTranscriptError(400, 'invalid_file', 'Transcript path is not a regular file.');
    }
    if (!rawCursor && knownRevision === fileRevision(stat)) throw new TranscriptUnchanged();
    const end = decodeByteCursor(rawCursor, {
      provider,
      sessionId,
      file: path.basename(filePath),
      ino: stat.ino,
      dev: stat.dev,
      size: stat.size,
    });
    if (end === 0) {
      return { rows: [], windowStart: 0, start: 0, end: 0, stat };
    }
    const start = Math.max(0, end - PAGE_BYTES);
    const buffer = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    if (bytesRead !== buffer.length) {
      throw new OfflineTranscriptError(409, 'file_changed', 'Transcript changed while reading; please retry.');
    }
    const nlIdx = start === 0 ? -1 : buffer.indexOf(10);
    // If start > 0 and no newline exists in the whole window (single >1 MiB line), first = buffer.length so rows is empty;
    // windowStart falls back to `start` (< end) so pagination strictly advances backwards instead of stalling.
    const first = start === 0 ? 0 : (nlIdx >= 0 ? nlIdx + 1 : buffer.length);
    const lastNl = buffer.lastIndexOf(10);
    const last = lastNl >= 0 ? lastNl + 1 : buffer.length;
    const rows: Array<{ offset: number; line: string; entry: Record<string, unknown> | null }> = [];
    if (first < last) {
      let position = first;
      const chunk = buffer.subarray(first, last).toString('utf8');
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim();
        if (trimmed) {
          let entry: Record<string, unknown> | null = null;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              entry = parsed as Record<string, unknown>;
            }
          } catch {
            // ignore malformed JSONL line
          }
          rows.push({ offset: start + position, line: trimmed, entry });
        }
        position += Buffer.byteLength(line) + 1;
      }
    }
    const windowStart = rows.length > 0 ? rows[0].offset : start;
    return { rows, windowStart, start, end, stat };
  } finally {
    await handle.close();
  }
}

function nextBackwardCursorOffset(
  win: { windowStart: number; start: number; end: number },
  sliceFirstOffset: number | undefined,
): number {
  const candidate = sliceFirstOffset !== undefined ? sliceFirstOffset : win.windowStart;
  if (candidate < win.end) return Math.max(0, candidate);
  return Math.max(0, win.start);
}

function buildAcpEnvelopeFromUpdates(
  provider: OfflineTranscriptProvider,
  sessionId: string,
  cwd: string,
  updates: AcpUpdate[],
  truncated: boolean,
  includesLatest: boolean,
) {
  const state = new AcpSessionState({ provider, sessionId, cwd });
  for (const update of updates) {
    state.apply({ sessionId, update });
  }
  const snapshot = state.snapshot();
  const entries = acpTranscriptEntries(snapshot.entries);
  return {
    sessionId,
    state: 'idle' as const,
    includesLatest,
    truncated,
    entries,
  };
}

function projectClaudeRecord(entry: Record<string, unknown>, offset: number): AcpUpdate[] {
  const id = `claude-hist-${offset}`;
  const type = String(entry.type || '');
  const message = entry.message && typeof entry.message === 'object'
    ? entry.message as Record<string, unknown>
    : null;
  if (!message) return [];

  if (type === 'user') {
    const content = message.content;
    if (typeof content === 'string' && content.trim()) {
      return [{ sessionUpdate: 'user_message_chunk', messageId: id, content: { type: 'text', text: content } }];
    }
    if (Array.isArray(content)) {
      const updates: AcpUpdate[] = [];
      let textIndex = 0;
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        const rec = block as Record<string, unknown>;
        if (rec.type === 'text' && typeof rec.text === 'string' && rec.text.trim()) {
          updates.push({
            sessionUpdate: 'user_message_chunk',
            messageId: `${id}-t-${textIndex++}`,
            content: { type: 'text', text: rec.text },
          });
        } else if (rec.type === 'tool_result') {
          const toolUseId = typeof rec.tool_use_id === 'string' && rec.tool_use_id ? rec.tool_use_id : `${id}-res-${textIndex++}`;
          const outputText = typeof rec.content === 'string'
            ? rec.content
            : Array.isArray(rec.content)
              ? rec.content.map((c) => (c && typeof c === 'object' && typeof (c as Record<string, unknown>).text === 'string'
                ? String((c as Record<string, unknown>).text)
                : '')).filter(Boolean).join('\n')
              : '';
          updates.push({
            sessionUpdate: 'tool_call_update',
            toolCallId: toolUseId,
            status: rec.is_error === true ? 'failed' : 'completed',
            rawOutput: { output: outputText },
          });
        }
      }
      return updates;
    }
    return [];
  }

  if (type === 'assistant') {
    const content = message.content;
    if (typeof content === 'string' && content.trim()) {
      return [{ sessionUpdate: 'agent_message_chunk', messageId: id, content: { type: 'text', text: content } }];
    }
    if (Array.isArray(content)) {
      const updates: AcpUpdate[] = [];
      let idx = 0;
      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        const rec = block as Record<string, unknown>;
        if (rec.type === 'thinking' && typeof rec.thinking === 'string' && rec.thinking.trim()) {
          updates.push({
            sessionUpdate: 'agent_thought_chunk',
            messageId: `${id}-th-${idx++}`,
            content: { type: 'text', text: rec.thinking },
          });
        } else if (rec.type === 'tool_use') {
          const toolCallId = typeof rec.id === 'string' && rec.id ? rec.id : `${id}-tu-${idx++}`;
          updates.push({
            sessionUpdate: 'tool_call',
            toolCallId,
            title: typeof rec.name === 'string' ? rec.name : 'Tool',
            kind: 'other',
            rawInput: rec.input && typeof rec.input === 'object' ? rec.input as Record<string, unknown> : {},
            status: 'pending',
          });
        } else if (rec.type === 'text' && typeof rec.text === 'string' && rec.text) {
          updates.push({
            sessionUpdate: 'agent_message_chunk',
            messageId: `${id}-msg-${idx++}`,
            content: { type: 'text', text: rec.text },
          });
        }
      }
      return updates;
    }
  }
  return [];
}

function isClaudeUserTurnStart(entry: Record<string, unknown> | null): boolean {
  if (!entry || entry.type !== 'user') return false;
  const msg = entry.message && typeof entry.message === 'object' ? entry.message as Record<string, unknown> : null;
  if (!msg) return false;
  if (typeof msg.content === 'string') return msg.content.trim().length > 0;
  if (Array.isArray(msg.content)) {
    return msg.content.some((b) => b && typeof b === 'object' && (b as Record<string, unknown>).type === 'text');
  }
  return false;
}

function isCodexUserTurnStart(entry: Record<string, unknown> | null): boolean {
  if (!entry) return false;
  if (entry.type === 'event_msg') {
    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload as Record<string, unknown> : null;
    return payload?.type === 'user_message' || payload?.type === 'task_started';
  }
  if (entry.type === 'response_item') {
    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload as Record<string, unknown> : null;
    return payload?.type === 'message' && payload?.role === 'user';
  }
  return false;
}

export async function readOfflineSessionTranscript(options: {
  knownRevision?: string;
  provider: string;
  sessionId: string;
  providerHomeId: string;
  providerHomePath: string;
  cursor?: unknown;
  maxTurns?: unknown;
}): Promise<OfflineTranscriptResult> {
  const provider = normalizeOfflineTranscriptProvider(options.provider);
  if (!provider) {
    throw new OfflineTranscriptError(
      501,
      'unsupported_provider',
      `Offline read-only transcript preview is not yet supported for provider "${options.provider}".`,
    );
  }
  if (!isSafeTransferSessionId(options.sessionId)) {
    throw new OfflineTranscriptError(400, 'invalid_session_id', `Invalid session ID: ${options.sessionId}`);
  }
  const rawMax = Number(options.maxTurns);
  const maxTurns = Number.isInteger(rawMax) && rawMax > 0
    ? Math.min(rawMax, MAX_TURNS_LIMIT)
    : DEFAULT_MAX_TURNS;
  const includesLatest = !options.cursor;

  if (provider === 'codex') {
    const rolloutPath = await findExactCodexRolloutFile(options.providerHomePath, options.sessionId);
    if (!rolloutPath) {
      throw new OfflineTranscriptError(404, 'session_not_found', `Codex session ${options.sessionId} not found.`);
    }
    const win = await readBoundedJsonlWindow(options.providerHomePath, rolloutPath, provider, options.sessionId, options.cursor, options.knownRevision);
    let begin = Math.max(0, win.rows.length - MAX_RECORDS);
    let turnsSeen = 0;
    for (let i = win.rows.length - 1; i >= begin; i--) {
      if (isCodexUserTurnStart(win.rows[i].entry) && ++turnsSeen >= maxTurns) {
        begin = i;
        break;
      }
    }
    const sliceRows = win.rows.slice(begin);
    const offset = nextBackwardCursorOffset(win, sliceRows[0]?.offset);
    const turns = buildTranscriptFromLines(sliceRows.map(r => r.line), { maxTurns });
    let workspace = '';
    for (const row of win.rows) {
      if (row.entry?.type === 'session_meta' || row.entry?.type === 'turn_context') {
        const p = row.entry.payload as Record<string, unknown> | undefined;
        if (typeof p?.cwd === 'string' && p.cwd.trim()) { workspace = p.cwd; break; }
      }
    }
    if (!workspace && win.start > 0) {
      // Large rollouts (> 1 MiB) keep session_meta at byte 0 outside the newest window;
      // perform one bounded 64 KiB header read so direct shares still resolve mounted roots.
      try {
        const headerHandle = await fsp.open(rolloutPath, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const headerBuf = Buffer.alloc(Math.min(64 * 1024, win.stat.size));
          const { bytesRead } = await headerHandle.read(headerBuf, 0, headerBuf.length, 0);
          for (const line of headerBuf.subarray(0, bytesRead).toString('utf8').split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const parsed = JSON.parse(trimmed) as Record<string, unknown>;
              if (parsed.type === 'session_meta' || parsed.type === 'turn_context') {
                const p = parsed.payload as Record<string, unknown> | undefined;
                if (typeof p?.cwd === 'string' && p.cwd.trim()) { workspace = p.cwd; break; }
              }
            } catch {
              // An oversized session_meta line (for example, long base_instructions) can exceed
              // the bounded header buffer while still containing its top-level "cwd" field early.
              if (/"type"\s*:\s*"session_meta"/.test(trimmed)) {
                const cwdMatch = trimmed.match(/"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/);
                if (cwdMatch?.[1]) {
                  try {
                    const decoded = JSON.parse(cwdMatch[1]);
                    if (typeof decoded === 'string' && decoded.trim()) { workspace = decoded; break; }
                  } catch {
                    // ignore malformed string literal
                  }
                }
              }
            }
          }
        } finally {
          await headerHandle.close();
        }
      } catch {
        // best-effort metadata fallback
      }
    }
    const truncated = offset > 0;
    return {
      provider,
      providerName: PROVIDER_DISPLAY_NAMES[provider],
      sessionId: options.sessionId,
      providerHomeId: options.providerHomeId,
      title: `Codex ${options.sessionId.slice(0, 8)}`,
      followRevision: fileRevision(win.stat),
      workspace,
      updatedAt: new Date(win.stat.mtimeMs).toISOString(),
      format: 'turns',
      transcript: {
        sessionId: options.sessionId,
        state: 'idle',
        truncated,
        turns,
      },
      hasMore: truncated,
      nextCursor: truncated
        ? encodeByteCursor({ provider, sessionId: options.sessionId, file: path.basename(rolloutPath), ino: win.stat.ino, dev: win.stat.dev, end: offset })
        : null,
    };
  }

  if (provider === 'agy') {
    const fullPath = path.join(options.providerHomePath, 'brain', options.sessionId, '.system_generated', 'logs', 'transcript_full.jsonl');
    const compactPath = path.join(options.providerHomePath, 'brain', options.sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    const dbPath = path.join(options.providerHomePath, 'conversations', `${options.sessionId}.db`);
    const chosenFile = fs.existsSync(fullPath) ? fullPath : (fs.existsSync(compactPath) ? compactPath : '');
    const workspace = readAgyConversationWorkspace(options.providerHomePath, options.sessionId) || '';
    if (!chosenFile) {
      if (fs.existsSync(dbPath)) {
        try {
          await assertPathContainedInRoot(options.providerHomePath, dbPath);
        } catch (err) {
          throw new OfflineTranscriptError(400, 'invalid_file', String(err));
        }
        const stat = await fsp.lstat(dbPath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          throw new OfflineTranscriptError(400, 'invalid_file', 'Conversation database path is not a regular file.');
        }
        return {
          provider,
          providerName: PROVIDER_DISPLAY_NAMES[provider],
          sessionId: options.sessionId,
          providerHomeId: options.providerHomeId,
          title: `Antigravity ${options.sessionId.slice(0, 8)}`,
          workspace,
          updatedAt: new Date(stat.mtimeMs).toISOString(),
          format: 'acp',
          session: buildAcpEnvelopeFromUpdates(
            provider,
            options.sessionId,
            workspace,
            [{
              sessionUpdate: 'agent_message_chunk',
              messageId: 'agy-db-only-note',
              content: {
                type: 'text',
                text: 'This Antigravity session currently has its native conversation database (.db) without brain transcript logs. Use Resume to open it interactively.',
              },
            }],
            false,
            true,
          ),
          hasMore: false,
          nextCursor: null,
        };
      }
      throw new OfflineTranscriptError(404, 'session_not_found', `Antigravity session ${options.sessionId} not found.`);
    }
    const win = await readBoundedJsonlWindow(options.providerHomePath, chosenFile, provider, options.sessionId, options.cursor, options.knownRevision);
    let begin = Math.max(0, win.rows.length - MAX_RECORDS);
    let turnsSeen = 0;
    for (let i = win.rows.length - 1; i >= begin; i--) {
      if (win.rows[i].entry?.type === 'USER_INPUT' && ++turnsSeen === maxTurns) {
        begin = i;
        break;
      }
    }
    const sliceRows = win.rows.slice(begin);
    const offset = nextBackwardCursorOffset(win, sliceRows[0]?.offset);
    const updates = sliceRows.flatMap(row => (row.entry ? projectAgyTranscriptRecord(row.entry, row.offset) : []));
    const truncated = offset > 0;
    return {
      provider,
      providerName: PROVIDER_DISPLAY_NAMES[provider],
      sessionId: options.sessionId,
      providerHomeId: options.providerHomeId,
      title: `Antigravity ${options.sessionId.slice(0, 8)}`,
      workspace,
      followRevision: fileRevision(win.stat),
      updatedAt: new Date(win.stat.mtimeMs).toISOString(),
      format: 'acp',
      session: buildAcpEnvelopeFromUpdates(provider, options.sessionId, workspace, updates, truncated, includesLatest),
      hasMore: truncated,
      nextCursor: truncated
        ? encodeByteCursor({ provider, sessionId: options.sessionId, file: path.basename(chosenFile), ino: win.stat.ino, dev: win.stat.dev, end: offset })
        : null,
    };
  }

  if (provider === 'claude') {
    const transcriptPath = await findExactClaudeSessionFile(options.providerHomePath, options.sessionId);
    if (!transcriptPath) {
      throw new OfflineTranscriptError(404, 'session_not_found', `Claude session ${options.sessionId} not found.`);
    }
    const win = await readBoundedJsonlWindow(options.providerHomePath, transcriptPath, provider, options.sessionId, options.cursor, options.knownRevision);
    let begin = Math.max(0, win.rows.length - MAX_RECORDS);
    let turnsSeen = 0;
    for (let i = win.rows.length - 1; i >= begin; i--) {
      if (isClaudeUserTurnStart(win.rows[i].entry) && ++turnsSeen === maxTurns) {
        begin = i;
        break;
      }
    }
    const sliceRows = win.rows.slice(begin);
    const offset = nextBackwardCursorOffset(win, sliceRows[0]?.offset);
    const updates = sliceRows.flatMap(row => (row.entry ? projectClaudeRecord(row.entry, row.offset) : []));
    let workspace = '';
    for (const row of win.rows) {
      if (typeof row.entry?.cwd === 'string' && row.entry.cwd) { workspace = row.entry.cwd; break; }
    }
    const truncated = offset > 0;
    return {
      provider,
      providerName: PROVIDER_DISPLAY_NAMES[provider],
      sessionId: options.sessionId,
      providerHomeId: options.providerHomeId,
      title: `Claude ${options.sessionId.slice(0, 8)}`,
      followRevision: fileRevision(win.stat),
      workspace,
      updatedAt: new Date(win.stat.mtimeMs).toISOString(),
      format: 'acp',
      session: buildAcpEnvelopeFromUpdates(provider, options.sessionId, workspace, updates, truncated, includesLatest),
      hasMore: truncated,
      nextCursor: truncated
        ? encodeByteCursor({ provider, sessionId: options.sessionId, file: path.basename(transcriptPath), ino: win.stat.ino, dev: win.stat.dev, end: offset })
        : null,
    };
  }

  const page = { ...options, maxTurns };
  if (provider === 'dsh') return readDshOfflineTranscript(page);
  if (provider === 'copilot') return readCopilotOfflineTranscript(page);
  return readOpenCodeOfflineTranscript(page);
}

interface TranscriptPage {
  knownRevision?: string;
  sessionId: string;
  providerHomeId: string;
  providerHomePath: string;
  cursor?: unknown;
  maxTurns: number;
}

async function readDshOfflineTranscript(options: TranscriptPage): Promise<OfflineTranscriptResult> {
  const entry = await findDshSessionFileAsync(options.providerHomePath, options.sessionId);
  if (!entry) {
    throw new OfflineTranscriptError(404, 'session_not_found', `DeepSeek Harness session ${options.sessionId} not found.`);
  }
  await assertPathContainedInRoot(options.providerHomePath, entry.filePath);
  const followRevision = fileRevision(await fsp.lstat(entry.filePath));
  if (!options.cursor && options.knownRevision === followRevision) throw new TranscriptUnchanged();
  const { metadata, updates } = await readDshSessionReplaySnapshotAsync(entry);
  if (!metadata) {
    throw new OfflineTranscriptError(404, 'session_not_found', `DeepSeek Harness session ${options.sessionId} could not be read.`);
  }

  const turnGroups: AcpUpdate[][] = [];
  const leadingUpdates: AcpUpdate[] = [];
  for (const update of updates) {
    if (update.sessionUpdate === 'session_info_update') continue;
    if (update.sessionUpdate === 'user_message_chunk') {
      if (turnGroups.length === 0 && leadingUpdates.length > 0) {
        turnGroups.push([...leadingUpdates, update]);
        leadingUpdates.length = 0;
      } else {
        turnGroups.push([update]);
      }
    } else if (turnGroups.length === 0) {
      leadingUpdates.push(update);
    } else {
      turnGroups[turnGroups.length - 1].push(update);
    }
  }
  if (turnGroups.length === 0 && leadingUpdates.length > 0) {
    turnGroups.push(leadingUpdates);
  }

  let endTurn = turnGroups.length;
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    if (typeof options.cursor !== 'string' || options.cursor.length > 2048) {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'Invalid DeepSeek Harness transcript pagination cursor.');
    }
    let parsed: Record<string, unknown>;
    try {
      const decoded = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'));
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        throw new Error('malformed');
      }
      parsed = decoded as Record<string, unknown>;
    } catch {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'Malformed DeepSeek Harness transcript pagination cursor.');
    }
    if (
      parsed.provider !== 'dsh'
      || parsed.sessionId !== options.sessionId
      || typeof parsed.endTurn !== 'number'
      || !Number.isInteger(parsed.endTurn)
      || parsed.endTurn < 0
      || parsed.endTurn > turnGroups.length
    ) {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'DeepSeek Harness transcript pagination cursor does not match this session.');
    }
    endTurn = parsed.endTurn;
  }

  const startTurn = Math.max(0, endTurn - options.maxTurns);
  const sliceUpdates = turnGroups.slice(startTurn, endTurn).flat();
  const hasMore = startTurn > 0;
  const includesLatest = endTurn === turnGroups.length;
  const workspace = metadata.cwd || '';
  return {
    provider: 'dsh',
    providerName: PROVIDER_DISPLAY_NAMES.dsh,
    followRevision,
    sessionId: options.sessionId,
    providerHomeId: options.providerHomeId,
    title: metadata.title || `DeepSeek Harness ${options.sessionId.slice(0, 8)}`,
    workspace,
    updatedAt: metadata.updatedAt || new Date(entry.mtimeMs).toISOString(),
    format: 'acp',
    session: buildAcpEnvelopeFromUpdates('dsh', options.sessionId, workspace, sliceUpdates, hasMore, includesLatest),
    hasMore,
    nextCursor: hasMore
      ? Buffer.from(JSON.stringify({ provider: 'dsh', sessionId: options.sessionId, endTurn: startTurn })).toString('base64url')
      : null,
  };
}

async function readCopilotOfflineTranscript(options: TranscriptPage): Promise<OfflineTranscriptResult> {
  const entry = await findCopilotSessionFileAsync(options.providerHomePath, options.sessionId);
  if (!entry) {
    throw new OfflineTranscriptError(404, 'session_not_found', `GitHub Copilot session ${options.sessionId} not found.`);
  }
  await assertPathContainedInRoot(options.providerHomePath, entry.eventsPath || entry.workspaceYamlPath);
  const followRevision = fileRevision(await fsp.lstat(entry.eventsPath || entry.workspaceYamlPath));
  if (!options.cursor && options.knownRevision === followRevision) throw new TranscriptUnchanged();
  const { metadata, updates } = await readCopilotSessionReplaySnapshotAsync(entry);
  if (!metadata) {
    throw new OfflineTranscriptError(404, 'session_not_found', `GitHub Copilot session ${options.sessionId} could not be read.`);
  }

  const turnGroups: AcpUpdate[][] = [];
  const leadingUpdates: AcpUpdate[] = [];
  for (const update of updates) {
    if (update.sessionUpdate === 'session_info_update') continue;
    if (update.sessionUpdate === 'user_message_chunk') {
      if (turnGroups.length === 0 && leadingUpdates.length > 0) {
        turnGroups.push([...leadingUpdates, update]);
        leadingUpdates.length = 0;
      } else {
        turnGroups.push([update]);
      }
    } else if (turnGroups.length === 0) {
      leadingUpdates.push(update);
    } else {
      turnGroups[turnGroups.length - 1].push(update);
    }
  }
  if (turnGroups.length === 0 && leadingUpdates.length > 0) {
    turnGroups.push(leadingUpdates);
  }

  let endTurn = turnGroups.length;
  if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
    if (typeof options.cursor !== 'string' || options.cursor.length > 2048) {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'Invalid GitHub Copilot transcript pagination cursor.');
    }
    let parsed: Record<string, unknown>;
    try {
      const decoded = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'));
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        throw new Error('malformed');
      }
      parsed = decoded as Record<string, unknown>;
    } catch {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'Malformed GitHub Copilot transcript pagination cursor.');
    }
    if (
      parsed.provider !== 'copilot'
      || parsed.sessionId !== options.sessionId
      || typeof parsed.endTurn !== 'number'
      || !Number.isInteger(parsed.endTurn)
      || parsed.endTurn < 0
      || parsed.endTurn > turnGroups.length
    ) {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'GitHub Copilot transcript pagination cursor does not match this session.');
    }
    endTurn = parsed.endTurn;
  }

  const startTurn = Math.max(0, endTurn - options.maxTurns);
  const sliceUpdates = turnGroups.slice(startTurn, endTurn).flat();
  const hasMore = startTurn > 0;
  const includesLatest = endTurn === turnGroups.length;
  const workspace = metadata.cwd || '';
  return {
    provider: 'copilot',
    providerName: PROVIDER_DISPLAY_NAMES.copilot,
    followRevision,
    sessionId: options.sessionId,
    providerHomeId: options.providerHomeId,
    title: metadata.title || `GitHub Copilot ${options.sessionId.slice(0, 8)}`,
    workspace,
    updatedAt: metadata.updatedAt || new Date(entry.mtimeMs).toISOString(),
    format: 'acp',
    session: buildAcpEnvelopeFromUpdates('copilot', options.sessionId, workspace, sliceUpdates, hasMore, includesLatest),
    hasMore,
    nextCursor: hasMore
      ? Buffer.from(JSON.stringify({ provider: 'copilot', sessionId: options.sessionId, endTurn: startTurn })).toString('base64url')
      : null,
  };
}

function truncateTextBound(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n… [truncated ${value.length - maxChars} chars]`;
}

function readOpenCodeOfflineTranscript(options: TranscriptPage): OfflineTranscriptResult {
  const sqlite = loadNodeSqlite();
  if (!sqlite) {
    throw new OfflineTranscriptError(501, 'sqlite_unavailable', 'node:sqlite is unavailable to read OpenCode sessions.');
  }
  const candidateDb = resolveOpenCodeDbPath(options.providerHomePath);
  if (!candidateDb || !fs.existsSync(candidateDb)) {
    throw new OfflineTranscriptError(404, 'session_not_found', `OpenCode database not found for session ${options.sessionId}.`);
  }

  // Uncheckpointed SQLite writes only change the WAL.
  const wal = fs.lstatSync(candidateDb + '-wal', { throwIfNoEntry: false });
  const followRevision = fileRevision(fs.statSync(candidateDb)) + (wal ? '/' + fileRevision(wal) : '');
  if (!options.cursor && options.knownRevision === followRevision) throw new TranscriptUnchanged();
  let beforeTime: number | null = null;
  let beforeId = '';
  if (options.cursor && typeof options.cursor === 'string') {
    try {
      const c = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8')) as {
        provider?: string;
        sessionId?: string;
        beforeTime?: number;
        beforeId?: string;
      };
      if (c.provider !== 'opencode' || c.sessionId !== options.sessionId || !Number.isFinite(c.beforeTime) || typeof c.beforeId !== 'string') {
        throw new Error('invalid');
      }
      beforeTime = Number(c.beforeTime);
      beforeId = c.beforeId;
    } catch {
      throw new OfflineTranscriptError(400, 'invalid_cursor', 'Invalid OpenCode transcript pagination cursor.');
    }
  }

  let db: SqliteDatabaseSync | null = null;
  try {
    db = new sqlite.DatabaseSync(candidateDb, { readOnly: true, timeout: 2_000 });
    const sessionRow = db.prepare('SELECT id, directory, title, time_updated FROM session WHERE id = ? LIMIT 1').get(options.sessionId);
    if (!sessionRow) {
      throw new OfflineTranscriptError(404, 'session_not_found', `OpenCode session ${options.sessionId} not found.`);
    }
    const maxMessages = options.maxTurns * 4;
    const msgRows = beforeTime !== null
      ? db.prepare(
          'SELECT id, time_created, data FROM message WHERE session_id = ? AND (time_created < ? OR (time_created = ? AND id < ?)) ORDER BY time_created DESC, id DESC LIMIT ?',
        ).all(options.sessionId, beforeTime, beforeTime, beforeId, maxMessages + 1)
      : db.prepare(
          'SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created DESC, id DESC LIMIT ?',
        ).all(options.sessionId, maxMessages + 1);

    let hasMore = msgRows.length > maxMessages;
    const newestFirstCandidates = hasMore ? msgRows.slice(0, maxMessages) : msgRows;
    const partStmt = db.prepare(
      'SELECT id, SUBSTR(data, 1, ?) AS data_slice, LENGTH(data) AS data_len FROM part WHERE message_id = ? ORDER BY time_created ASC, id ASC LIMIT ?',
    );

    // Accumulate newest-to-oldest within strict byte budget so a single large session cannot exhaust memory/CPU.
    const selectedMessages: Array<{ row: Record<string, unknown>; updates: AcpUpdate[] }> = [];
    let consumedBytes = 0;

    for (let i = 0; i < newestFirstCandidates.length; i++) {
      const mRow = newestFirstCandidates[i];
      const msgId = String(mRow.id || '');
      const msgRaw = String(mRow.data || '{}');
      consumedBytes += msgRaw.length;
      let msgData: Record<string, unknown> = {};
      try { msgData = JSON.parse(msgRaw) as Record<string, unknown>; } catch { /* ignore */ }
      const role = String(msgData.role || 'assistant');
      const parts = partStmt.all(MAX_OPENCODE_PART_CHARS * 2, msgId, MAX_OPENCODE_PARTS_PER_MESSAGE);
      const msgUpdates: AcpUpdate[] = [];
      let msgBytes = 0;

      for (const pRow of parts) {
        const partId = String(pRow.id || '');
        const rawSlice = String(pRow.data_slice || '{}');
        const fullLen = Number(pRow.data_len || rawSlice.length);
        msgBytes += rawSlice.length;
        if (fullLen > MAX_OPENCODE_PART_CHARS * 2) {
          msgUpdates.push({
            sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
            messageId: partId || msgId,
            content: { type: 'text', text: `[Oversized OpenCode part omitted: ${fullLen} bytes]` },
          });
          continue;
        }
        let pData: Record<string, unknown> = {};
        try { pData = JSON.parse(rawSlice) as Record<string, unknown>; } catch { /* ignore */ }
        const pType = String(pData.type || '');
        if (pType === 'text' && typeof pData.text === 'string' && pData.text) {
          msgUpdates.push({
            sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
            messageId: partId || msgId,
            content: { type: 'text', text: truncateTextBound(pData.text, MAX_OPENCODE_PART_CHARS) },
          });
        } else if (pType === 'reasoning' && typeof pData.text === 'string' && pData.text) {
          msgUpdates.push({
            sessionUpdate: 'agent_thought_chunk',
            messageId: partId || msgId,
            content: { type: 'text', text: truncateTextBound(pData.text, MAX_OPENCODE_PART_CHARS) },
          });
        } else if (pType === 'tool') {
          const state = pData.state && typeof pData.state === 'object' ? pData.state as Record<string, unknown> : {};
          const rawOutStr = state.output === undefined
            ? undefined
            : truncateTextBound(typeof state.output === 'string' ? state.output : JSON.stringify(state.output), MAX_OPENCODE_PART_CHARS);
          msgUpdates.push({
            sessionUpdate: 'tool_call',
            toolCallId: typeof pData.callID === 'string' && pData.callID ? pData.callID : partId,
            title: typeof pData.tool === 'string' ? pData.tool : 'Tool',
            kind: 'other',
            status: state.status === 'error' ? 'failed' : (state.status === 'completed' ? 'completed' : 'pending'),
            rawInput: state.input && typeof state.input === 'object' ? state.input as Record<string, unknown> : {},
            ...(rawOutStr !== undefined ? { rawOutput: { output: rawOutStr } } : {}),
          });
        }
      }

      if (selectedMessages.length > 0 && consumedBytes + msgBytes > MAX_OPENCODE_PAGE_BYTES) {
        hasMore = true;
        break;
      }
      consumedBytes += msgBytes;
      selectedMessages.push({ row: mRow, updates: msgUpdates });
    }

    selectedMessages.reverse();
    const updates = selectedMessages.flatMap(item => item.updates);
    const oldest = selectedMessages[0]?.row;
    const nextCursor = hasMore && oldest
      ? Buffer.from(JSON.stringify({
          provider: 'opencode',
          sessionId: options.sessionId,
          beforeTime: Number(oldest.time_created || 0),
          beforeId: String(oldest.id || ''),
        })).toString('base64url')
      : null;

    const workspace = String(sessionRow.directory || '');
    const updatedMs = Number(sessionRow.time_updated || 0);
    return {
      provider: 'opencode',
      providerName: PROVIDER_DISPLAY_NAMES.opencode,
      followRevision,
      sessionId: options.sessionId,
      providerHomeId: options.providerHomeId,
      title: String(sessionRow.title || `OpenCode ${options.sessionId.slice(0, 8)}`),
      workspace,
      updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : new Date().toISOString(),
      format: 'acp',
      session: buildAcpEnvelopeFromUpdates('opencode', options.sessionId, workspace, updates, hasMore, beforeTime === null),
      hasMore,
      nextCursor,
    };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}
