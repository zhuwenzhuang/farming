import { execFile } from 'child_process';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { finished } from 'stream/promises';
import {
  formatAutomationRRuleLabel,
  hasTemporaryWorkspaceReference,
  isTemporaryWorkspace,
  listCodexSessions,
} from './codex-session-history.cjs';
import { isSafeProviderSessionId } from './provider-session-id.cjs';
import {
  cleanAgyUserInputText,
  readAgyConversationStepCount,
  readAgyConversationSummaries,
  readAgyConversationWorkspace,
  unquoteAgyScalar,
} from './agy-conversation-store.cjs';
import {
  findDshSessionFileSync,
  listDshSessionFilesAsync,
  readDshSessionMetadataAsync,
} from './dsh-session-store.cjs';
import {
  defaultCopilotHome,
  findCopilotSessionFileAsync,
  listCopilotSessionFilesAsync,
  readCopilotSessionMetadataAsync,
} from './copilot-session-store.cjs';

const DEFAULT_LIMIT = 60;
const DEFAULT_SCAN_LIMIT = 500;
const MAX_AGENT_SESSION_HISTORY_LIMIT = 5000;
const MAX_AGENT_SESSION_SCAN_LIMIT = 5000;
const CLAUDE_HISTORY_TAIL_BYTES = 2 * 1024 * 1024;
const QODER_HISTORY_TAIL_BYTES = 2 * 1024 * 1024;
const QWEN_HISTORY_TAIL_BYTES = 2 * 1024 * 1024;
const AGY_HISTORY_TAIL_BYTES = 2 * 1024 * 1024;
const PI_HISTORY_HEAD_BYTES = 64 * 1024;
const PI_HISTORY_TAIL_BYTES = 256 * 1024;
const PI_SETTINGS_MAX_BYTES = 1024 * 1024;
const MAX_RECENT_FILE_SCAN_DIRECTORIES = 2000;
type AgentProvider = 'codex' | 'claude' | 'opencode' | 'pi' | 'qoder' | 'qwen' | 'agy' | 'dsh' | 'copilot';

interface HistoryRecord extends Record<string, unknown> {
  automation?: HistoryRecord;
  message?: HistoryRecord;
  metadata?: HistoryRecord;
  options?: HistoryRecord;
  request?: HistoryRecord;
  schedule?: HistoryRecord;
  systemPayload?: HistoryRecord;
}

interface ActiveSchedule {
  id: string;
  kind: string;
  label: string;
  name: string;
  rrule: string;
  status: string;
}

interface AgentSession {
  tags?: string[];
  note?: string;
  curatedUpdatedAt?: number;
  searchMatchSource?: 'id' | 'title' | 'project' | 'content' | 'tags' | 'note';
  archived?: boolean;
  capabilities?: string[];
  cliVersion?: string;
  createdAt?: string;
  cwd?: string;
  historyProjectId?: string;
  effort?: string;
  id?: string;
  model?: string;
  pinned?: boolean;
  projectless?: boolean;
  provider?: string;
  providerHomeId?: string;
  providerHomePath?: string;
  providerName?: string;
  schedule?: ActiveSchedule;
  source?: string;
  title?: string;
  unread?: boolean;
  updatedAt?: string;
  workspace?: string;
}

interface AgentSessionCursor extends AgentSession {
  id: string;
  provider: string;
  providerHomeId: string;
  updatedAt: string;
}

interface PaginationOptions {
  cursor?: unknown;
  limit?: number;
}

interface AgentSessionPage {
  hasMore: boolean;
  invalidCursor: boolean;
  nextCursor: string;
  sessions: AgentSession[];
}

interface SearchOptions {
  limit?: number;
  projectNames?: Record<string, string>;
}

interface AgentSessionSearchResult {
  query: string;
  scope: 'id-title-project';
  sessions: AgentSession[];
  total: number;
}

interface RecentFile {
  filePath: string;
  mtimeMs: number;
}

interface ClaudePromptHistoryEntry {
  title: string;
  updatedAt: string;
  workspace: string;
}

interface ClaudeSessionMetadata {
  createdAt: string;
  cwd: string;
  effort: string;
  filePath: string;
  id: string;
  model: string;
  schedule: ActiveSchedule | null;
  source: string;
  title: string;
  updatedAt: string;
  workspace: string;
}

interface QoderSessionMetadata {
  cliVersion: string;
  createdAt: string;
  cwd: string;
  effort: string;
  filePath: string;
  firstPrompt: string;
  id: string;
  lastPrompt: string;
  model: string;
  source: string;
  title: string;
  updatedAt: string;
  workspace: string;
}

interface QwenSessionMetadata {
  cliVersion: string;
  createdAt: string;
  cwd: string;
  filePath: string;
  firstPrompt: string;
  id: string;
  model: string;
  source: string;
  title: string;
  updatedAt: string;
  workspace: string;
}

interface PiSessionMetadata {
  createdAt: string;
  cwd: string;
  filePath: string;
  firstPrompt: string;
  id: string;
  source: string;
  title: string;
  updatedAt: string;
  workspace: string;
}

interface PiSessionSource {
  layout: 'custom' | 'default';
  root: string;
}

interface ProviderHome {
  id?: unknown;
  path?: unknown;
}

type OpenCodeListRunner = (options: OpenCodeListOptions) => unknown | PromiseLike<unknown>;

interface ProviderListOptions {
  sessionId?: string;
  agyHome?: string;
  claudeHome?: string;
  codexHome?: string;
  copilotHome?: string;
  dshHome?: string;
  limit?: number;
  opencodeBin?: string;
  opencodeHome?: string;
  piHome?: string;
  piSessionSource?: PiSessionSource | null;
  qoderHome?: string;
  qwenHome?: string;
  runOpenCodeSessionList?: OpenCodeListRunner;
  scanLimit?: number;
}

interface OpenCodeListOptions {
  maxCount?: number;
  opencodeBin?: string;
  opencodeHome?: string;
}

interface AgentSessionHistoryOptions extends ProviderListOptions {
  providerHomeId?: string;
  providerHomes?: Partial<Record<AgentProvider, ProviderHome[]>>;
  providerSessionBindings?: ProviderSessionHomeBinding[];
  providerLimit?: number;
  providers?: unknown[];
}

interface ProviderSessionHomeBinding {
  provider: string;
  providerHomeId: string;
  providerHomePath: string;
  providerSessionId: string;
}

interface ResumeCommandOptions {
  cwd?: unknown;
  fork?: boolean;
  modelProvider?: unknown;
  providerHomePath?: unknown;
}

type ProviderListFunction = (options?: ProviderListOptions) => Promise<AgentSession[]>;
type SessionNormalizer = (session: AgentSession) => AgentSession;
type ProviderHomeOptionKey = 'agyHome' | 'claudeHome' | 'codexHome' | 'copilotHome' | 'dshHome' | 'piHome' | 'qoderHome' | 'qwenHome';

interface ProviderHistoryListContext {
  limit: number;
  options: AgentSessionHistoryOptions;
  providerHomes: Partial<Record<AgentProvider, ProviderHome[]>>;
}

interface ProviderHistoryDefinition {
  id: AgentProvider;
  buildResumeCommand: (sessionId: string, options: ResumeCommandOptions) => string;
  isVisible?: (session: AgentSession) => boolean;
  listSessions: (context: ProviderHistoryListContext) => Promise<AgentSession[]>;
  staleAutoResumeErrorPatterns?: readonly RegExp[];
  supportsUnarchive?: boolean;
}

function isHistoryRecord(value: unknown): value is HistoryRecord {
  return typeof value === 'object' && value !== null;
}

function isAgentProvider(value: string): value is AgentProvider {
  return PROVIDER_HISTORY_BY_ID.has(value as AgentProvider);
}

function isSafePiSessionId(value: unknown): boolean {
  const id = String(value || '').trim();
  return isSafeProviderSessionId(id)
    && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(id);
}

function quoteCommandArg(value: unknown): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

const TOML_SIMPLE_KEY = `(?:"(?:[^"\\\\]|\\\\.)*"|'[^']*'|[A-Za-z0-9_-]+)`;

function tomlBasicString(literal: string): string {
  // TOML basic strings additionally allow eight-digit Unicode escapes. Match
  // escaped pairs as a unit so a literal backslash followed by U stays literal.
  return JSON.parse(literal.replace(/\\(?:U([0-9a-fA-F]{8})|.)/g, (escape, digits: string | undefined) => {
    if (!digits) return escape;
    const codePoint = Number.parseInt(digits, 16);
    if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      throw new Error('Invalid TOML Unicode scalar.');
    }
    return JSON.stringify(String.fromCodePoint(codePoint)).slice(1, -1);
  }));
}

function tomlKeyText(literal: string): string {
  if (literal.startsWith('"')) return tomlBasicString(literal);
  return literal.startsWith("'") ? literal.slice(1, -1) : literal;
}

function tomlStringAssignment(line: unknown, key: string): string {
  const assignment = String(line || '').match(new RegExp(`^\\s*(${TOML_SIMPLE_KEY})\\s*=\\s*(.*)$`));
  if (!assignment || tomlKeyText(assignment[1]) !== key) return '';
  const match = assignment[2].match(/^("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:#.*)?$/);
  if (!match) throw new Error(`Cannot read Codex ${key}: expected a TOML string.`);
  const literal = match[1];
  try {
    const value = literal.startsWith('"') ? tomlBasicString(literal) : literal.slice(1, -1);
    if (!value.trim()) throw new Error('empty value');
    return value.trim();
  } catch {
    throw new Error(`Cannot read Codex ${key}: invalid TOML string.`);
  }
}

function codexProfileNameForSection(section: unknown): string {
  const match = String(section || '').trim().match(new RegExp(`^(${TOML_SIMPLE_KEY})\\s*\\.\\s*(${TOML_SIMPLE_KEY})$`));
  return match && tomlKeyText(match[1]) === 'profiles' ? tomlKeyText(match[2]) : '';
}

function resolveCodexResumeModelProvider(codexHome: unknown): string {
  const home = normalizePathValue(codexHome)
    || normalizePathValue(process.env.CODEX_HOME)
    || path.join(os.homedir(), '.codex');
  let config = '';
  try {
    config = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'openai';
    throw new Error('Cannot read Codex Home configuration before resuming the Session.', { cause: error });
  }

  let section = '';
  let activeProfile = '';
  let topLevelProvider = '';
  const profileProviders = new Map<string, string>();
  for (const line of config.split(/\r?\n/)) {
    const sectionMatch = line.match(new RegExp(`^\\s*\\[\\s*(${TOML_SIMPLE_KEY}(?:\\s*\\.\\s*${TOML_SIMPLE_KEY})*)\\s*]\\s*(?:#.*)?$`));
    if (sectionMatch) {
      section = sectionMatch[1].trim();
      continue;
    }
    if (!section) {
      activeProfile = tomlStringAssignment(line, 'profile') || activeProfile;
      topLevelProvider = tomlStringAssignment(line, 'model_provider') || topLevelProvider;
      continue;
    }
    const profileName = codexProfileNameForSection(section);
    if (profileName) {
      const provider = tomlStringAssignment(line, 'model_provider');
      if (provider) profileProviders.set(profileName, provider);
    }
  }

  return (activeProfile && profileProviders.get(activeProfile)) || topLevelProvider || 'openai';
}

function normalizePathValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed === path.sep) return trimmed;
  return trimmed.replace(/[\\/]+$/, '');
}

function timestampMs(value: unknown): number {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function agentSessionIdentity(session: AgentSession | null | undefined): string {
  return [
    String(session?.provider || ''),
    String(session?.providerHomeId || 'default'),
    String(session?.id || ''),
  ].join('\u0000');
}

function compareAgentSessions(a: AgentSession, b: AgentSession): number {
  const timeDelta = timestampMs(b?.updatedAt || b?.createdAt) - timestampMs(a?.updatedAt || a?.createdAt);
  return timeDelta || agentSessionIdentity(a).localeCompare(agentSessionIdentity(b));
}

function dedupeAgentSessions(sessions: AgentSession[]): AgentSession[] {
  const sessionsByIdentity = new Map<string, AgentSession>();
  for (const session of sessions) {
    const identity = agentSessionIdentity(session);
    const current = sessionsByIdentity.get(identity);
    if (!current || timestampMs(session?.updatedAt || session?.createdAt) > timestampMs(current?.updatedAt || current?.createdAt)) {
      sessionsByIdentity.set(identity, session);
    }
  }
  return Array.from(sessionsByIdentity.values());
}

function encodeAgentSessionCursor(session: AgentSession | null | undefined): string {
  if (!session?.provider || !session?.id) return '';
  return Buffer.from(JSON.stringify({
    version: 1,
    provider: String(session.provider),
    providerHomeId: String(session.providerHomeId || 'default'),
    id: String(session.id),
    updatedAt: String(session.updatedAt || session.createdAt || ''),
  })).toString('base64url');
}

function decodeAgentSessionCursor(value: unknown): AgentSessionCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(String(value || ''), 'base64url').toString('utf8'));
    if (parsed?.version !== 1 || !parsed.provider || !parsed.id) return null;
    return {
      provider: String(parsed.provider),
      providerHomeId: String(parsed.providerHomeId || 'default'),
      id: String(parsed.id),
      updatedAt: String(parsed.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

function paginateAgentSessions(
  sessions: AgentSession[],
  options: PaginationOptions = {},
): AgentSessionPage {
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(1, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const cursorValue = String(options.cursor || '').trim();
  let start = 0;
  if (cursorValue) {
    const cursor = decodeAgentSessionCursor(cursorValue);
    if (!cursor) return { sessions: [], nextCursor: '', hasMore: false, invalidCursor: true };
    const exactIndex = sessions.findIndex(session => (
      agentSessionIdentity(session) === agentSessionIdentity(cursor)
      && String(session.updatedAt || session.createdAt || '') === cursor.updatedAt
    ));
    if (exactIndex >= 0) {
      start = exactIndex + 1;
    } else {
      const nextIndex = sessions.findIndex(session => compareAgentSessions(session, cursor) > 0);
      start = nextIndex >= 0 ? nextIndex : sessions.length;
    }
  }
  const page = sessions.slice(start, start + limit);
  const hasMore = start + page.length < sessions.length;
  return {
    sessions: page,
    nextCursor: hasMore && page.length > 0 ? encodeAgentSessionCursor(page[page.length - 1]) : '',
    hasMore,
    invalidCursor: false,
  };
}

function searchAgentSessions(
  sessions: AgentSession[],
  query: unknown,
  options: SearchOptions = {},
): AgentSessionSearchResult {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(1, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  if (!normalizedQuery) {
    return { sessions: [], total: 0, query: '', scope: 'id-title-project' };
  }

  const projectNames = options.projectNames && typeof options.projectNames === 'object'
    ? options.projectNames
    : {};
  const matches = sessions.filter(session => {
    if (normalizedQuery.startsWith('#')) return (session.tags || []).some(tag => tag.includes(normalizedQuery.slice(1)));
    const projectPaths = [session?.workspace, session?.cwd];
    return [
      session?.id,
      session?.title,
      ...(session.tags || []),
      session.note,
      ...projectPaths,
      ...projectPaths.map(workspace => projectNames[String(workspace || '')]),
    ].some(value => String(value || '').toLowerCase().includes(normalizedQuery));
  });

  return {
    sessions: matches.slice(0, limit).map(session => {
      const tagQuery = normalizedQuery.startsWith('#') ? normalizedQuery.slice(1) : normalizedQuery;
      if ((session.tags || []).some(tag => tag.includes(tagQuery))) return { ...session, searchMatchSource: 'tags' };
      if (session.note?.toLowerCase().includes(normalizedQuery)) return { ...session, searchMatchSource: 'note' };
      return session;
    }),
    total: matches.length,
    query: normalizedQuery,
    scope: 'id-title-project',
  };
}

function isAgentManagedWorktree(workspace: unknown): boolean {
  const value = normalizePathValue(workspace);
  return value.includes(`${path.sep}.codex${path.sep}worktrees${path.sep}`)
    || value.includes(`${path.sep}.claude${path.sep}worktrees${path.sep}`);
}

function isDefaultClaudeSessionTitle(title: unknown): boolean {
  return String(title || '').trim().toLowerCase() === 'claude session';
}

function firstTrimmedString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return '';
}

function extractClaudeModel(event: HistoryRecord | null | undefined): string {
  return firstTrimmedString(
    event?.model,
    event?.message?.model,
    event?.metadata?.model,
    event?.message?.metadata?.model,
    event?.request?.model,
    event?.options?.model
  );
}

function extractClaudeEffort(event: HistoryRecord | null | undefined): string {
  return firstTrimmedString(
    event?.effort,
    event?.message?.effort,
    event?.metadata?.effort,
    event?.message?.metadata?.effort,
    event?.request?.effort,
    event?.options?.effort
  );
}

function extractQoderModel(event: HistoryRecord | null | undefined): string {
  return firstTrimmedString(
    event?.model,
    event?.message?.model,
    event?.metadata?.model,
    event?.message?.metadata?.model
  );
}

function extractQoderEffort(event: HistoryRecord | null | undefined): string {
  return firstTrimmedString(
    event?.reasoningEffort,
    event?.reasoning_effort,
    event?.effort,
    event?.metadata?.reasoningEffort,
    event?.metadata?.reasoning_effort,
    event?.message?.metadata?.reasoningEffort,
    event?.message?.metadata?.reasoning_effort
  );
}

function isoTimestamp(value: unknown): string {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    try {
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date.toISOString() : '';
    } catch {
      return '';
    }
  }
  return '';
}

function qoderTextFromMessage(message: unknown): string {
  if (typeof message === 'string') return message.trim();
  if (!isHistoryRecord(message)) return '';
  const content = message.content;
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map(part => {
      if (typeof part === 'string') return part;
      if (!isHistoryRecord(part)) return '';
      if (typeof part.text === 'string') return part.text;
      if (typeof part.content === 'string') return part.content;
      return '';
    })
    .join('\n')
    .trim();
}

function qwenTextFromMessage(message: unknown): string {
  if (typeof message === 'string') return message.trim();
  if (!isHistoryRecord(message)) return '';
  const parts = Array.isArray(message.parts)
    ? message.parts
    : Array.isArray(message.content)
      ? message.content
      : [];
  return parts
    .map(part => {
      if (typeof part === 'string') return part;
      if (!isHistoryRecord(part)) return '';
      return typeof part.text === 'string' ? part.text : '';
    })
    .join('\n')
    .trim();
}

function isVisibleAgentSession(session: AgentSession | null | undefined): boolean {
  if (!session) return true;
  if (
    isTemporaryWorkspace(session.cwd)
    || isTemporaryWorkspace(session.workspace)
    || hasTemporaryWorkspaceReference(session.title)
  ) return false;
  const provider = normalizeProvider(session.provider);
  return !provider || PROVIDER_HISTORY_BY_ID.get(provider)?.isVisible?.(session) !== false;
}

function activeScheduleFromMetadata(
  value: HistoryRecord | null | undefined,
  sessionId = '',
): ActiveSchedule | null {
  if (!value || typeof value !== 'object') return null;
  const rrule = typeof value.rrule === 'string' ? value.rrule.trim() : '';
  if (!rrule) return null;

  const targetThreadId = typeof value.target_thread_id === 'string'
    ? value.target_thread_id.trim()
    : typeof value.targetThreadId === 'string'
      ? value.targetThreadId.trim()
      : '';
  if (targetThreadId && sessionId && targetThreadId !== sessionId) return null;

  const rawStatus = typeof value.status === 'string' ? value.status.trim().toUpperCase() : '';
  const enabled = value.enabled !== false && value.active !== false;
  if (rawStatus && !['ACTIVE', 'ENABLED'].includes(rawStatus)) return null;
  if (!enabled) return null;

  return {
    id: typeof value.id === 'string' ? value.id.trim() : '',
    kind: typeof value.kind === 'string' ? value.kind.trim() : '',
    name: typeof value.name === 'string' ? value.name.trim() : '',
    status: rawStatus || 'ACTIVE',
    rrule,
    label: formatAutomationRRuleLabel(rrule),
  };
}

function scheduleFromClaudeEvent(
  event: HistoryRecord | null | undefined,
  sessionId: string,
): ActiveSchedule | null {
  const candidates = [
    event?.automation,
    event?.schedule,
    event?.metadata?.automation,
    event?.metadata?.schedule,
    event?.message?.metadata?.automation,
    event?.message?.metadata?.schedule,
  ];

  for (const candidate of candidates) {
    const schedule = activeScheduleFromMetadata(candidate, sessionId);
    if (schedule) return schedule;
  }

  return null;
}

async function collectRecentFiles(
  root: string,
  extension: string,
  limit: number,
  acceptFile: (filePath: string) => boolean = () => true,
  descendDirectory: (directoryPath: string) => boolean = () => true,
): Promise<RecentFile[]> {
  const directories: string[] = [root];
  let files: RecentFile[] = [];
  let visitedDirectories = 0;

  while (directories.length > 0 && visitedDirectories < MAX_RECENT_FILE_SCAN_DIRECTORIES) {
    const directory = directories.pop();
    if (!directory) continue;
    let entries: fs.Dirent[] = [];
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    visitedDirectories += 1;
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (descendDirectory(fullPath)) directories.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(extension) && acceptFile(fullPath)) {
        let mtimeMs = 0;
        try {
          mtimeMs = (await fsp.stat(fullPath)).mtimeMs;
        } catch {
          mtimeMs = 0;
        }
        files.push({ filePath: fullPath, mtimeMs });
        if (files.length > limit * 2) {
          files = files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
        }
      }
    }
  }

  return files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, limit);
}

async function readTextTail(filePath: string, maxBytes: number): Promise<string> {
  let handle: fsp.FileHandle | null = null;
  try {
    const stat = await fsp.stat(filePath);
    const start = Math.max(0, stat.size - maxBytes);
    const length = stat.size - start;
    const buffer = Buffer.alloc(length);
    handle = await fsp.open(filePath, 'r');
    await handle.read(buffer, 0, length, start);
    const text = buffer.toString('utf8');
    return start > 0 ? text.replace(/^[^\n]*(\n|$)/, '') : text;
  } catch {
    return '';
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
  }
}

async function readTextHead(filePath: string, maxBytes: number): Promise<string> {
  let handle: fsp.FileHandle | null = null;
  try {
    const stat = await fsp.stat(filePath);
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    handle = await fsp.open(filePath, 'r');
    if (length > 0) await handle.read(buffer, 0, length, 0);
    const text = buffer.toString('utf8');
    return stat.size > length ? text.replace(/[^\n]*$/, '') : text;
  } catch {
    return '';
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

async function readClaudePromptHistory(
  claudeHome: string,
): Promise<Map<string, ClaudePromptHistoryEntry>> {
  const historyPath = path.join(claudeHome, 'history.jsonl');
  const entries = new Map<string, ClaudePromptHistoryEntry>();

  const lines = (await readTextTail(historyPath, CLAUDE_HISTORY_TAIL_BYTES)).split('\n').filter(Boolean);
  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (!entry || typeof entry.sessionId !== 'string') continue;
      entries.set(entry.sessionId, {
        title: typeof entry.display === 'string' ? entry.display.trim() : '',
        workspace: typeof entry.project === 'string' ? normalizePathValue(entry.project) : '',
        updatedAt: typeof entry.timestamp === 'string' ? entry.timestamp : '',
      });
    } catch {
      // Ignore individual corrupt prompt history lines.
    }
  }

  return entries;
}

function claudeSessionIdFromFilePath(filePath: string): string {
  const match = path.basename(filePath).match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
  return match ? match[1] : '';
}

async function readClaudeSessionMetadata(
  filePath: string,
  promptHistory: Map<string, ClaudePromptHistoryEntry>,
  maxLines = 160,
): Promise<ClaudeSessionMetadata | null> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const fileSessionId = claudeSessionIdFromFilePath(filePath);
  const metadata: ClaudeSessionMetadata = {
    filePath,
    id: fileSessionId,
    title: '',
    cwd: '',
    workspace: '',
    createdAt: '',
    updatedAt: '',
    model: '',
    effort: '',
    source: '',
    schedule: null,
  };
  let lineCount = 0;

  try {
    for await (const line of reader) {
      if (!line) continue;
      lineCount += 1;

      try {
        const event = JSON.parse(line);
        if (typeof event.sessionId === 'string') {
          metadata.id = event.sessionId;
        }
        if (typeof event.timestamp === 'string') {
          metadata.updatedAt = event.timestamp;
          metadata.createdAt = metadata.createdAt || event.timestamp;
        }
        if (typeof event.cwd === 'string' && event.cwd.trim()) {
          metadata.cwd = normalizePathValue(event.cwd);
        }
        if (typeof event.entrypoint === 'string' && event.entrypoint.trim()) {
          metadata.source = event.entrypoint.trim();
        }
        if (event.type === 'ai-title' && typeof event.aiTitle === 'string' && event.aiTitle.trim()) {
          metadata.title = event.aiTitle.trim();
        }
        metadata.model = extractClaudeModel(event) || metadata.model;
        metadata.effort = extractClaudeEffort(event) || metadata.effort;
        if (!metadata.schedule) {
          metadata.schedule = scheduleFromClaudeEvent(event, metadata.id || fileSessionId);
        }
      } catch {
        // Ignore individual corrupt session lines.
      }

      if (lineCount >= maxLines || (metadata.id && metadata.title && metadata.cwd && metadata.model)) {
        break;
      }
    }
  } finally {
    reader.close();
    stream.destroy();
    await finished(stream).catch(() => {});
  }

  if (!metadata.id) return null;

  const indexed = promptHistory.get(metadata.id);
  metadata.title = metadata.title || indexed?.title || 'Claude session';
  metadata.workspace = normalizePathValue(indexed?.workspace || metadata.cwd || '');
  metadata.updatedAt = metadata.updatedAt || indexed?.updatedAt || '';
  metadata.source = metadata.source || 'claude';

  return metadata;
}

async function listClaudeSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const claudeHome = options.claudeHome || path.join(os.homedir(), '.claude');
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;
  const promptHistory = await readClaudePromptHistory(claudeHome);
  const projectsRoot = path.join(claudeHome, 'projects');
  // Claude child-agent transcripts live below <project>/<session-id>/subagents
  // and inherit the parent session id. Only direct project session files are
  // resumable roots and should count as History entries.
  const sessionFiles = await collectRecentFiles(
    projectsRoot,
    '.jsonl',
    scanLimit,
    filePath => path.relative(projectsRoot, filePath).split(path.sep).length === 2,
    directoryPath => path.relative(projectsRoot, directoryPath).split(path.sep).length === 1
  );

  const sessions: AgentSession[] = [];
  for (const { filePath, mtimeMs } of sessionFiles) {
    const metadata = await readClaudeSessionMetadata(filePath, promptHistory);
    if (!metadata) continue;
    const mtimeIso = mtimeMs > 0 ? new Date(mtimeMs).toISOString() : '';
    const updatedAt = timestampMs(mtimeIso) > timestampMs(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    const session = {
      provider: 'claude',
      providerName: 'Claude',
      id: metadata.id,
      title: metadata.title,
      cwd: metadata.cwd,
      workspace: metadata.workspace,
      updatedAt,
      createdAt: metadata.createdAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !metadata.workspace,
      model: metadata.model,
      effort: metadata.effort,
      source: metadata.source,
      schedule: metadata.schedule || undefined,
      capabilities: ['resume', 'fork'],
    };
    if (isVisibleAgentSession(session)) {
      sessions.push(session);
    }
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

function qoderSessionIdFromFilePath(filePath: string): string {
  const match = path.basename(filePath).match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
  return match ? match[1] : '';
}

function applyQoderSessionEvent(
  metadata: QoderSessionMetadata,
  event: HistoryRecord | null | undefined,
  fileSessionId: string,
): void {
  if (!event || typeof event !== 'object') return;
  const eventSessionId = typeof event.sessionId === 'string'
    ? event.sessionId
    : typeof event.session_id === 'string'
      ? event.session_id
      : '';
  if (eventSessionId && isSafeProviderSessionId(eventSessionId)) {
    metadata.id = eventSessionId;
  }

  const timestamp = isoTimestamp(event.timestamp);
  if (timestamp) {
    metadata.updatedAt = timestamp;
    metadata.createdAt = metadata.createdAt || timestamp;
  }

  if (typeof event.cwd === 'string' && event.cwd.trim()) {
    metadata.cwd = normalizePathValue(event.cwd);
  }
  if (typeof event.entrypoint === 'string' && event.entrypoint.trim()) {
    metadata.source = event.entrypoint.trim();
  }
  if (event.type === 'system' && typeof event.qodercli_version === 'string') {
    metadata.cliVersion = event.qodercli_version.trim();
  }
  if (typeof event.version === 'string' && event.version.trim()) {
    metadata.cliVersion = event.version.trim();
  }
  if (event.type === 'runtime-config' && typeof event.version === 'string') {
    metadata.cliVersion = event.version.trim();
  }
  if (event.type === 'ai-title' && typeof event.aiTitle === 'string' && event.aiTitle.trim()) {
    metadata.title = event.aiTitle.trim();
  }
  if (event.type === 'last-prompt' && typeof event.lastPrompt === 'string' && event.lastPrompt.trim()) {
    metadata.lastPrompt = event.lastPrompt.trim();
  }
  if (!metadata.firstPrompt && event.type === 'user') {
    metadata.firstPrompt = qoderTextFromMessage(event.message);
  }

  metadata.model = extractQoderModel(event) || metadata.model;
  metadata.effort = extractQoderEffort(event) || metadata.effort;

  if (!metadata.id && fileSessionId) {
    metadata.id = fileSessionId;
  }
}

async function readQoderSessionMetadata(
  filePath: string,
  maxLines = 160,
): Promise<QoderSessionMetadata | null> {
  const fileSessionId = qoderSessionIdFromFilePath(filePath);
  const metadata: QoderSessionMetadata = {
    filePath,
    id: fileSessionId,
    title: '',
    lastPrompt: '',
    firstPrompt: '',
    cwd: '',
    workspace: '',
    createdAt: '',
    updatedAt: '',
    model: '',
    effort: '',
    source: '',
    cliVersion: '',
  };

  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let lineCount = 0;

  try {
    for await (const line of reader) {
      if (!line) continue;
      lineCount += 1;
      try {
        applyQoderSessionEvent(metadata, JSON.parse(line), fileSessionId);
      } catch {
        // Ignore individual corrupt session lines.
      }
      if (lineCount >= maxLines || (metadata.id && metadata.cwd && metadata.model && metadata.title)) {
        break;
      }
    }
  } finally {
    reader.close();
    stream.destroy();
    await finished(stream).catch(() => {});
  }

  const tail = await readTextTail(filePath, QODER_HISTORY_TAIL_BYTES);
  for (const line of tail.split('\n').filter(Boolean)) {
    try {
      applyQoderSessionEvent(metadata, JSON.parse(line), fileSessionId);
    } catch {
      // Ignore individual corrupt session lines.
    }
  }

  if (!metadata.id || !isSafeProviderSessionId(metadata.id)) return null;
  metadata.title = firstTrimmedString(metadata.title, metadata.lastPrompt, metadata.firstPrompt, 'Qoder session');
  metadata.workspace = normalizePathValue(metadata.cwd || '');
  metadata.source = metadata.source || 'qodercli';

  return metadata;
}

async function listQoderSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const qoderHome = options.qoderHome || path.join(os.homedir(), '.qoder');
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;
  const projectsRoot = path.join(qoderHome, 'projects');
  // Child-agent transcripts live deeper under <project>/<session-id>/subagents
  // and may repeat the parent id, so only count direct project session files.
  const sessionFiles = await collectRecentFiles(
    projectsRoot,
    '.jsonl',
    scanLimit,
    filePath => path.relative(projectsRoot, filePath).split(path.sep).length === 2,
    directoryPath => path.relative(projectsRoot, directoryPath).split(path.sep).length === 1
  );

  const sessions: AgentSession[] = [];
  for (const { filePath, mtimeMs } of sessionFiles) {
    const metadata = await readQoderSessionMetadata(filePath);
    if (!metadata) continue;
    const mtimeIso = mtimeMs > 0 ? new Date(mtimeMs).toISOString() : '';
    const updatedAt = timestampMs(mtimeIso) > timestampMs(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    const session = {
      provider: 'qoder',
      providerName: 'Qoder',
      id: metadata.id,
      title: metadata.title,
      cwd: metadata.cwd,
      workspace: metadata.workspace,
      updatedAt,
      createdAt: metadata.createdAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !metadata.workspace,
      model: metadata.model,
      effort: metadata.effort,
      source: metadata.source,
      cliVersion: metadata.cliVersion,
      capabilities: ['resume', 'fork'],
    };
    if (isVisibleAgentSession(session)) {
      sessions.push(session);
    }
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

function qwenSessionIdFromFilePath(filePath: string): string {
  const match = path.basename(filePath).match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
  return match ? match[1] : '';
}

function applyQwenSessionEvent(
  metadata: QwenSessionMetadata,
  event: HistoryRecord | null | undefined,
  fileSessionId: string,
): void {
  if (!event || typeof event !== 'object') return;
  const eventSessionId = typeof event.sessionId === 'string' ? event.sessionId : '';
  if (eventSessionId && isSafeProviderSessionId(eventSessionId)) {
    metadata.id = eventSessionId;
  }

  const timestamp = isoTimestamp(event.timestamp);
  if (timestamp) {
    metadata.updatedAt = timestamp;
    metadata.createdAt = metadata.createdAt || timestamp;
  }
  if (typeof event.cwd === 'string' && event.cwd.trim()) {
    metadata.cwd = normalizePathValue(event.cwd);
  }
  if (typeof event.version === 'string' && event.version.trim()) {
    metadata.cliVersion = event.version.trim();
  }
  if (typeof event.model === 'string' && event.model.trim()) {
    metadata.model = event.model.trim();
  }
  if (
    event.type === 'system'
    && event.subtype === 'custom_title'
    && typeof event.systemPayload?.customTitle === 'string'
    && event.systemPayload.customTitle.trim()
  ) {
    metadata.title = event.systemPayload.customTitle.trim();
  }
  if (!metadata.firstPrompt && event.type === 'user') {
    metadata.firstPrompt = qwenTextFromMessage(event.message);
  }
  if (!metadata.id && fileSessionId) metadata.id = fileSessionId;
}

async function readQwenSessionMetadata(
  filePath: string,
  maxLines = 160,
): Promise<QwenSessionMetadata | null> {
  const fileSessionId = qwenSessionIdFromFilePath(filePath);
  const metadata: QwenSessionMetadata = {
    filePath,
    id: fileSessionId,
    title: '',
    firstPrompt: '',
    cwd: '',
    workspace: '',
    createdAt: '',
    updatedAt: '',
    model: '',
    source: 'qwen',
    cliVersion: '',
  };

  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let lineCount = 0;
  try {
    for await (const line of reader) {
      if (!line) continue;
      lineCount += 1;
      try {
        applyQwenSessionEvent(metadata, JSON.parse(line), fileSessionId);
      } catch {
        // Ignore individual corrupt session lines.
      }
      if (lineCount >= maxLines || (metadata.id && metadata.cwd && metadata.firstPrompt && metadata.model)) {
        break;
      }
    }
  } finally {
    reader.close();
    stream.destroy();
    await finished(stream).catch(() => {});
  }

  const tail = await readTextTail(filePath, QWEN_HISTORY_TAIL_BYTES);
  for (const line of tail.split('\n').filter(Boolean)) {
    try {
      applyQwenSessionEvent(metadata, JSON.parse(line), fileSessionId);
    } catch {
      // Ignore individual corrupt session lines.
    }
  }

  if (!metadata.id || !isSafeProviderSessionId(metadata.id)) return null;
  metadata.title = firstTrimmedString(metadata.title, metadata.firstPrompt, 'Qwen Code session');
  metadata.workspace = normalizePathValue(metadata.cwd || '');
  return metadata;
}

async function listQwenSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const qwenHome = options.qwenHome || path.join(os.homedir(), '.qwen');
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;
  const projectsRoot = path.join(qwenHome, 'projects');
  const sessionFiles = await collectRecentFiles(
    projectsRoot,
    '.jsonl',
    scanLimit,
    filePath => {
      const relativeParts = path.relative(projectsRoot, filePath).split(path.sep);
      return relativeParts.length === 3 && relativeParts[1] === 'chats';
    },
    directoryPath => {
      const relativeParts = path.relative(projectsRoot, directoryPath).split(path.sep);
      return relativeParts.length === 1
        || (relativeParts.length === 2 && relativeParts[1] === 'chats');
    }
  );

  const sessions: AgentSession[] = [];
  for (const { filePath, mtimeMs } of sessionFiles) {
    const metadata = await readQwenSessionMetadata(filePath);
    if (!metadata) continue;
    const mtimeIso = mtimeMs > 0 ? new Date(mtimeMs).toISOString() : '';
    const updatedAt = timestampMs(mtimeIso) > timestampMs(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    const session = {
      provider: 'qwen',
      providerName: 'Qwen Code',
      id: metadata.id,
      title: metadata.title,
      cwd: metadata.cwd,
      workspace: metadata.workspace,
      updatedAt,
      createdAt: metadata.createdAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !metadata.workspace,
      model: metadata.model,
      effort: '',
      source: metadata.source,
      cliVersion: metadata.cliVersion,
      capabilities: ['resume'],
    };
    if (isVisibleAgentSession(session)) sessions.push(session);
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

function expandPiSettingsPath(value: string): string | null {
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || (process.platform === 'win32' && value.startsWith('~\\'))) {
    return path.join(os.homedir(), value.slice(2));
  }
  // Pi leaves relative sessionDir values relative to each launched process cwd.
  // A global inventory cannot map one such value to a unique authoritative root.
  return path.isAbsolute(value) ? path.resolve(value) : null;
}

async function resolvePiSessionSource(piHome: string): Promise<PiSessionSource | null> {
  const resolvedHome = path.resolve(piHome);
  const fallback = path.join(resolvedHome, 'sessions');
  const source = (configuredRoot: string): PiSessionSource => ({
    layout: path.resolve(configuredRoot) === path.resolve(fallback) ? 'default' : 'custom',
    root: configuredRoot,
  });
  const environmentDirectory = String(process.env.PI_CODING_AGENT_SESSION_DIR || '').trim();
  if (environmentDirectory) {
    const root = expandPiSettingsPath(environmentDirectory);
    return root ? source(root) : null;
  }
  const settingsPath = path.join(resolvedHome, 'settings.json');
  try {
    const stat = await fsp.stat(settingsPath);
    if (!stat.isFile() || stat.size > PI_SETTINGS_MAX_BYTES) return null;
    const parsed: unknown = JSON.parse(await fsp.readFile(settingsPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return source(fallback);
    const configured = (parsed as Record<string, unknown>).sessionDir;
    if (typeof configured !== 'string' || !configured.trim()) return source(fallback);
    const root = expandPiSettingsPath(configured.trim());
    return root ? source(root) : null;
  } catch (caught) {
    const error = caught as NodeJS.ErrnoException;
    return error?.code === 'ENOENT' ? source(fallback) : null;
  }
}

async function resolvePiSessionsDirectory(piHome: string): Promise<string | null> {
  return (await resolvePiSessionSource(piHome))?.root || null;
}

function piMessageText(message: unknown): string {
  if (!isHistoryRecord(message) || message.role !== 'user') return '';
  if (typeof message.content === 'string') return message.content.trim();
  if (!Array.isArray(message.content)) return '';
  return message.content
    .map(part => isHistoryRecord(part) && part.type === 'text' && typeof part.text === 'string' ? part.text : '')
    .filter(Boolean)
    .join('\n')
    .trim();
}

function piSessionTitle(value: unknown): string {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function applyPiSessionEvent(
  metadata: PiSessionMetadata,
  event: HistoryRecord | null | undefined,
  allowHeader = false,
): void {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'session' && !allowHeader) return;
  const timestamp = isoTimestamp(event.timestamp);
  if (timestamp && timestampMs(timestamp) > timestampMs(metadata.updatedAt)) metadata.updatedAt = timestamp;

  if (event.type === 'session') {
    const id = firstTrimmedString(event.id);
    if (id && isSafePiSessionId(id)) metadata.id = id;
    if (typeof event.cwd === 'string' && event.cwd.trim()) metadata.cwd = normalizePathValue(event.cwd);
    metadata.createdAt = metadata.createdAt || timestamp;
    return;
  }
  if (event.type === 'session_info') {
    metadata.title = typeof event.name === 'string' ? piSessionTitle(event.name) : '';
    return;
  }
  if (event.type !== 'message' || !isHistoryRecord(event.message)) return;
  if (!metadata.firstPrompt) metadata.firstPrompt = piSessionTitle(piMessageText(event.message));
}

async function readPiSessionMetadata(filePath: string): Promise<PiSessionMetadata | null> {
  const metadata: PiSessionMetadata = {
    createdAt: '',
    cwd: '',
    filePath,
    firstPrompt: '',
    id: '',
    source: 'pi',
    title: '',
    updatedAt: '',
    workspace: '',
  };
  const head = await readTextHead(filePath, PI_HISTORY_HEAD_BYTES);
  let foundHeader = false;
  for (const line of head.split('\n')) {
    if (!line.trim()) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isHistoryRecord(event)) {
      if (!foundHeader) return null;
      continue;
    }
    if (!foundHeader) {
      if (event.type !== 'session') return null;
      applyPiSessionEvent(metadata, event, true);
      foundHeader = true;
      continue;
    }
    applyPiSessionEvent(metadata, event);
  }
  if (!foundHeader || !metadata.id || !isSafePiSessionId(metadata.id)) return null;

  const tail = await readTextTail(filePath, PI_HISTORY_TAIL_BYTES);
  for (const line of tail.split('\n')) {
    if (!line.trim()) continue;
    try {
      applyPiSessionEvent(metadata, JSON.parse(line));
    } catch {
      // Ignore individual corrupt or truncated session lines.
    }
  }
  metadata.title = firstTrimmedString(metadata.title, metadata.firstPrompt, 'Pi session');
  metadata.workspace = normalizePathValue(metadata.cwd);
  return metadata;
}

async function listPiSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const piHome = path.resolve(options.piHome || path.join(os.homedir(), '.pi', 'agent'));
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;
  const source = Object.prototype.hasOwnProperty.call(options, 'piSessionSource')
    ? options.piSessionSource || null
    : await resolvePiSessionSource(piHome);
  if (!source) return [];
  const sessionsRoot = source.root;
  const customRoot = source.layout === 'custom';
  const sessionFiles = await collectRecentFiles(
    sessionsRoot,
    '.jsonl',
    scanLimit,
    filePath => {
      const parts = path.relative(sessionsRoot, filePath).split(path.sep);
      return customRoot ? parts.length === 1 : parts.length <= 2;
    },
    directoryPath => !customRoot && path.relative(sessionsRoot, directoryPath).split(path.sep).length === 1,
  );

  const sessions: AgentSession[] = [];
  for (const { filePath, mtimeMs } of sessionFiles) {
    const metadata = await readPiSessionMetadata(filePath);
    if (!metadata) continue;
    const mtimeIso = mtimeMs > 0 ? new Date(mtimeMs).toISOString() : '';
    const updatedAt = timestampMs(mtimeIso) > timestampMs(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    const session: AgentSession = {
      provider: 'pi',
      providerName: 'Pi',
      id: metadata.id,
      title: metadata.title,
      cwd: metadata.cwd,
      workspace: metadata.workspace,
      updatedAt,
      createdAt: metadata.createdAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !metadata.workspace,
      source: metadata.source,
      capabilities: ['resume', 'fork'],
    };
    if (isVisibleAgentSession(session)) sessions.push(session);
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

function runOpenCodeSessionList(options: OpenCodeListOptions = {}): Promise<string | Buffer> {
  const executable = options.opencodeBin || process.env.FARMING_OPENCODE_BIN || 'opencode';
  const maxCount = typeof options.maxCount === 'number' && Number.isFinite(options.maxCount)
    ? Math.max(1, Math.floor(options.maxCount))
    : DEFAULT_SCAN_LIMIT;
  const env = { ...process.env };
  if (options.opencodeHome) env.OPENCODE_CONFIG_DIR = options.opencodeHome;
  return new Promise<string | Buffer>((resolve, reject) => {
    execFile(executable, ['session', 'list', '--format', 'json', '--max-count', String(maxCount)], {
      env,
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15_000,
    }, (error, stdout) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

async function listOpenCodeSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;
  const listCommand = options.runOpenCodeSessionList || runOpenCodeSessionList;
  let rawSessions: unknown[] = [];
  try {
    const output = await listCommand({
      maxCount: scanLimit,
      opencodeBin: options.opencodeBin,
      opencodeHome: options.opencodeHome,
    });
    rawSessions = JSON.parse(String(output || '[]'));
  } catch {
    return [];
  }
  if (!Array.isArray(rawSessions)) return [];

  return dedupeAgentSessions(rawSessions
    .map<AgentSession | null>(raw => {
      if (!isHistoryRecord(raw)) return null;
      const id = firstTrimmedString(raw.id);
      const cwd = normalizePathValue(raw.directory || '');
      if (!id || !isSafeProviderSessionId(id)) return null;
      return {
        provider: 'opencode',
        providerName: 'OpenCode',
        id,
        title: firstTrimmedString(raw.title, 'OpenCode session'),
        cwd,
        workspace: cwd,
        updatedAt: isoTimestamp(raw.updated),
        createdAt: isoTimestamp(raw.created),
        archived: false,
        pinned: false,
        unread: false,
        projectless: !cwd,
        source: 'opencode',
        capabilities: ['resume', 'fork'],
      };
    })
    .filter((session): session is AgentSession => session !== null && isVisibleAgentSession(session)))
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

interface AgySessionMetadata {
  createdAt: string;
  cwd: string;
  filePath: string;
  firstPrompt: string;
  id: string;
  stepCount: number;
  title: string;
  updatedAt: string;
  workspace: string;
}

function applyAgySessionEvent(
  metadata: AgySessionMetadata,
  event: HistoryRecord | null | undefined,
): void {
  if (!event || typeof event !== 'object') return;
  metadata.stepCount += 1;
  const timestamp = isoTimestamp(event.created_at || event.timestamp);
  if (timestamp) {
    metadata.updatedAt = timestamp;
    metadata.createdAt = metadata.createdAt || timestamp;
  }
  if (!metadata.cwd && typeof event.cwd === 'string' && event.cwd.trim()) {
    metadata.cwd = normalizePathValue(event.cwd);
  }
  const stepType = typeof event.type === 'string' ? event.type : '';
  if (!metadata.firstPrompt && stepType === 'USER_INPUT') {
    const cleaned = cleanAgyUserInputText(event.content);
    if (cleaned) {
      metadata.firstPrompt = cleaned.split(/\r?\n/)[0]?.trim() || cleaned;
    }
  }
  if (!metadata.cwd && Array.isArray(event.tool_calls)) {
    for (const tc of event.tool_calls) {
      if (!tc || typeof tc !== 'object') continue;
      const args = (tc as { args?: Record<string, unknown> }).args;
      const cwdCandidate = args ? unquoteAgyScalar(args.Cwd) : '';
      if (cwdCandidate) {
        metadata.cwd = normalizePathValue(cwdCandidate);
        break;
      }
    }
  }
}

async function readAgySessionMetadata(
  sessionId: string,
  filePath: string,
  summaryTitle?: string | null,
  summaryCwd?: string | null,
  maxLines = 160,
): Promise<AgySessionMetadata | null> {
  if (!sessionId || !isSafeProviderSessionId(sessionId)) return null;
  const metadata: AgySessionMetadata = {
    createdAt: '',
    cwd: summaryCwd ? normalizePathValue(summaryCwd) : '',
    filePath,
    firstPrompt: '',
    id: sessionId,
    stepCount: 0,
    title: summaryTitle ? String(summaryTitle).trim() : '',
    updatedAt: '',
    workspace: '',
  };

  if (fs.existsSync(filePath)) {
    const fullPath = path.join(path.dirname(filePath), 'transcript_full.jsonl');
    const headPath = fs.existsSync(fullPath) ? fullPath : filePath;
    const stream = fs.createReadStream(headPath, { encoding: 'utf8' });
    const reader = readline.createInterface({ input: stream, crlfDelay: Infinity });
    let lineCount = 0;

    try {
      for await (const line of reader) {
        if (!line) continue;
        lineCount += 1;
        try {
          applyAgySessionEvent(metadata, JSON.parse(line));
        } catch {
          // Ignore corrupt lines.
        }
        if (lineCount >= maxLines || (metadata.firstPrompt && metadata.cwd && metadata.createdAt)) {
          break;
        }
      }
    } finally {
      reader.close();
      stream.destroy();
      await finished(stream).catch(() => {});
    }

    const tail = await readTextTail(filePath, AGY_HISTORY_TAIL_BYTES);
    for (const line of tail.split('\n').filter(Boolean)) {
      try {
        applyAgySessionEvent(metadata, JSON.parse(line));
      } catch {
        // Ignore corrupt lines.
      }
    }
  }

  if (metadata.stepCount === 0 && !metadata.title) {
    return null;
  }
  metadata.title = firstTrimmedString(metadata.title, metadata.firstPrompt, 'Antigravity session');
  metadata.workspace = normalizePathValue(metadata.cwd || '');
  return metadata;
}

async function listAgySessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const agyHome = options.agyHome || path.join(os.homedir(), '.gemini', 'antigravity');
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const scanLimit = typeof options.scanLimit === 'number' && Number.isFinite(options.scanLimit)
    ? Math.max(limit, Math.min(MAX_AGENT_SESSION_SCAN_LIMIT, Math.floor(options.scanLimit)))
    : DEFAULT_SCAN_LIMIT;

  const summaries = readAgyConversationSummaries(agyHome);
  const brainRoot = path.join(agyHome, 'brain');
  const candidateFiles = new Map<string, RecentFile>();

  if (fs.existsSync(brainRoot)) {
    let entries: fs.Dirent[] = [];
    try {
      entries = await fsp.readdir(brainRoot, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSafeProviderSessionId(entry.name)) continue;
      if (options.sessionId && entry.name !== options.sessionId) continue;
      const transcriptPath = path.join(
        brainRoot,
        entry.name,
        '.system_generated',
        'logs',
        'transcript.jsonl',
      );
      try {
        const stat = await fsp.stat(transcriptPath);
        if (stat.isFile() && stat.size > 0) {
          candidateFiles.set(entry.name, { filePath: transcriptPath, mtimeMs: stat.mtimeMs });
        }
      } catch {
        // Ignore brain directories without transcript.jsonl.
      }
    }
  }

  for (const [conversationId, summary] of summaries.entries()) {
    if (options.sessionId && conversationId !== options.sessionId) continue;
    if (candidateFiles.has(conversationId)) continue;
    if (summary.stepCount <= 0 && !summary.title) continue;
    const dbPath = path.join(agyHome, 'conversations', `${conversationId}.db`);
    let mtimeMs = summary.updatedAtMs || 0;
    try {
      const stat = await fsp.stat(dbPath);
      if (stat.isFile() && stat.mtimeMs > mtimeMs) mtimeMs = stat.mtimeMs;
    } catch {
      // Ignore missing conversation db.
    }
    candidateFiles.set(conversationId, { filePath: '', mtimeMs });
  }

  // Also discover standalone conversation DBs with actual steps (e.g. transferred sessions
  // on a fresh host that have conversations/<id>.db without conversation_summaries.db or brain logs,
  // while still excluding pre-initialized empty DBs with 0 steps).
  const conversationsRoot = path.join(agyHome, 'conversations');
  if (fs.existsSync(conversationsRoot)) {
    let dbEntries: fs.Dirent[] = [];
    try {
      dbEntries = await fsp.readdir(conversationsRoot, { withFileTypes: true });
    } catch {
      dbEntries = [];
    }
    for (const entry of dbEntries) {
      if (!entry.isFile() || !entry.name.endsWith('.db')) continue;
      const conversationId = entry.name.slice(0, -3);
      if (!isSafeProviderSessionId(conversationId)) continue;
      if (options.sessionId && conversationId !== options.sessionId) continue;
      if (candidateFiles.has(conversationId)) continue;
      const dbPath = path.join(conversationsRoot, entry.name);
      try {
        const stat = await fsp.stat(dbPath);
        if (!stat.isFile() || stat.size <= 0) continue;
        const stepCount = readAgyConversationStepCount(dbPath);
        if (stepCount !== null && stepCount > 0) {
          candidateFiles.set(conversationId, { filePath: '', mtimeMs: stat.mtimeMs });
        }
      } catch {
        // Ignore unreadable conversation db.
      }
    }
  }

  const sortedCandidates = [...candidateFiles.entries()]
    .sort((left, right) => right[1].mtimeMs - left[1].mtimeMs)
    .slice(0, scanLimit);

  const sessions: AgentSession[] = [];
  for (const [conversationId, { filePath, mtimeMs }] of sortedCandidates) {
    const summary = summaries.get(conversationId);
    const fallbackWorkspace = summary?.cwd || readAgyConversationWorkspace(agyHome, conversationId) || '';
    const summaryCwd = fallbackWorkspace ? normalizePathValue(fallbackWorkspace) : '';
    const effectiveMtimeMs = Math.max(mtimeMs, summary?.updatedAtMs || 0);
    const standaloneDbPath = !filePath && !summary ? path.join(agyHome, 'conversations', `${conversationId}.db`) : '';
    const standaloneSteps = standaloneDbPath ? readAgyConversationStepCount(standaloneDbPath) : null;
    const hasConversationDb = Boolean(standaloneDbPath && standaloneSteps !== null && standaloneSteps > 0);
    const metadata = filePath
      ? await readAgySessionMetadata(conversationId, filePath, summary?.title, summaryCwd)
      : (summary && (summary.stepCount > 0 || summary.title)
        ? {
            createdAt: effectiveMtimeMs > 0 ? new Date(effectiveMtimeMs).toISOString() : '',
            cwd: summaryCwd,
            filePath: '',
            firstPrompt: '',
            id: conversationId,
            stepCount: summary.stepCount,
            title: firstTrimmedString(summary.title, 'Antigravity session'),
            updatedAt: effectiveMtimeMs > 0 ? new Date(effectiveMtimeMs).toISOString() : '',
            workspace: summaryCwd,
          }
        : hasConversationDb
          ? {
              createdAt: effectiveMtimeMs > 0 ? new Date(effectiveMtimeMs).toISOString() : '',
              cwd: summaryCwd,
              filePath: '',
              firstPrompt: '',
              id: conversationId,
              stepCount: 0,
              title: firstTrimmedString(`Antigravity ${conversationId.slice(0, 8)}`, 'Antigravity session'),
              updatedAt: effectiveMtimeMs > 0 ? new Date(effectiveMtimeMs).toISOString() : '',
              workspace: summaryCwd,
            }
          : null);
    if (!metadata) continue;
    const mtimeIso = effectiveMtimeMs > 0 ? new Date(effectiveMtimeMs).toISOString() : '';
    const updatedAt = timestampMs(mtimeIso) > timestampMs(metadata.updatedAt)
      ? mtimeIso
      : (metadata.updatedAt || mtimeIso);
    const createdAt = metadata.createdAt || updatedAt;
    const session: AgentSession = {
      provider: 'agy',
      providerName: 'Antigravity',
      id: metadata.id,
      title: metadata.title,
      cwd: metadata.cwd,
      workspace: metadata.workspace,
      updatedAt,
      createdAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !metadata.workspace,
      source: 'agy',
      capabilities: ['resume'],
    };
    if (isVisibleAgentSession(session)) {
      sessions.push(session);
    }
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

async function listDshSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const limit = Math.max(0, Number(options.limit || DEFAULT_LIMIT));
  const scanLimit = Math.max(limit, Number(options.scanLimit || DEFAULT_SCAN_LIMIT));
  const targetSessionId = typeof options.sessionId === 'string' ? options.sessionId.trim() : '';
  const dshHome = options.dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const directMatch = targetSessionId ? findDshSessionFileSync(dshHome, targetSessionId) : null;
  const candidateFiles = directMatch
    ? [directMatch]
    : (await listDshSessionFilesAsync(dshHome)).slice(0, scanLimit);
  const sessions: AgentSession[] = [];

  for (const file of candidateFiles) {
    const metadata = await readDshSessionMetadataAsync(file);
    if (!metadata || metadata.origin === 'subagent') continue;
    if (targetSessionId && metadata.id !== targetSessionId) continue;
    const workspace = metadata.cwd;
    const title = firstTrimmedString(
      metadata.title,
      metadata.firstPrompt,
      `DeepSeek Harness ${metadata.id.slice(0, 8)}`,
      'DeepSeek Harness session',
    );
    const session: AgentSession = {
      provider: 'dsh',
      providerName: 'DeepSeek Harness',
      id: metadata.id,
      title,
      cwd: metadata.cwd,
      workspace,
      updatedAt: metadata.updatedAt,
      createdAt: metadata.createdAt || metadata.updatedAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !workspace,
      source: 'dsh',
      capabilities: ['resume'],
    };
    if (isVisibleAgentSession(session)) {
      sessions.push(session);
      if (targetSessionId) break;
    }
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

async function listCopilotSessions(
  options: ProviderListOptions = {},
): Promise<AgentSession[]> {
  const limit = Math.max(0, Number(options.limit || DEFAULT_LIMIT));
  const scanLimit = Math.max(limit, Number(options.scanLimit || DEFAULT_SCAN_LIMIT));
  const targetSessionId = typeof options.sessionId === 'string' ? options.sessionId.trim() : '';
  const copilotHome = defaultCopilotHome(options.copilotHome);
  const directMatch = targetSessionId ? await findCopilotSessionFileAsync(copilotHome, targetSessionId) : null;
  const candidateFiles = directMatch
    ? [directMatch]
    : (await listCopilotSessionFilesAsync(copilotHome)).slice(0, scanLimit);
  const sessions: AgentSession[] = [];

  for (const file of candidateFiles) {
    const metadata = await readCopilotSessionMetadataAsync(file);
    if (!metadata) continue;
    if (targetSessionId && metadata.id !== targetSessionId) continue;
    const workspace = metadata.cwd;
    const title = firstTrimmedString(
      metadata.title,
      metadata.firstPrompt,
      `GitHub Copilot ${metadata.id.slice(0, 8)}`,
      'GitHub Copilot session',
    );
    const session: AgentSession = {
      provider: 'copilot',
      providerName: 'GitHub Copilot',
      id: metadata.id,
      title,
      cwd: metadata.cwd,
      workspace,
      ...(metadata.model ? { model: metadata.model } : {}),
      ...(metadata.effort ? { effort: metadata.effort } : {}),
      ...(metadata.cliVersion ? { cliVersion: metadata.cliVersion } : {}),
      updatedAt: metadata.updatedAt,
      createdAt: metadata.createdAt || metadata.updatedAt,
      archived: false,
      pinned: false,
      unread: false,
      projectless: !workspace,
      source: 'copilot',
      capabilities: ['resume'],
    };
    if (isVisibleAgentSession(session)) {
      sessions.push(session);
      if (targetSessionId) break;
    }
  }

  return dedupeAgentSessions(sessions)
    .sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
    .slice(0, limit);
}

function normalizeCodexSession(session: AgentSession): AgentSession {
  return {
    provider: 'codex',
    providerName: 'Codex',
    ...session,
    capabilities: ['resume', 'fork'],
  };
}

async function listHomeBackedProviderSessions(
  context: ProviderHistoryListContext,
  definition: {
    id: AgentProvider;
    fallbackHomeKey: ProviderHomeOptionKey;
    homeOptionKey: ProviderHomeOptionKey;
    list: ProviderListFunction;
    normalize?: SessionNormalizer;
  },
): Promise<AgentSession[]> {
  const { limit, options, providerHomes } = context;
  const homes = providerHomes[definition.id];
  const configuredHomes = Array.isArray(homes) && homes.length > 0
    ? homes
    : [{ id: 'default', path: options[definition.fallbackHomeKey] }];
  const perHomeLimit = typeof options.providerLimit === 'number' && Number.isFinite(options.providerLimit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.providerLimit)))
    : limit;
  const sessions: AgentSession[] = [];
  for (const home of configuredHomes) {
    const providerHomeId = String(home && home.id || 'default').trim() || 'default';
    if (options.providerHomeId?.trim() && options.providerHomeId.trim() !== providerHomeId) continue;
    const providerHomePath = String(home && home.path || '').trim();
    const listOptions: ProviderListOptions = {
      sessionId: options.sessionId,
      limit: perHomeLimit,
      scanLimit: options.scanLimit,
      opencodeBin: options.opencodeBin,
      runOpenCodeSessionList: options.runOpenCodeSessionList,
    };
    if (Object.prototype.hasOwnProperty.call(options, 'piSessionSource')) {
      listOptions.piSessionSource = options.piSessionSource;
    }
    if (providerHomePath) listOptions[definition.homeOptionKey] = providerHomePath;
    const homeSessions = await definition.list(listOptions);
    const normalize = definition.normalize || ((session: AgentSession) => session);
    sessions.push(...homeSessions.map(session => normalize({
      ...session,
      providerHomeId,
      providerHomePath,
    })).filter(isVisibleAgentSession));
  }
  return sessions;
}

async function listOpenCodeProviderSessions(
  context: ProviderHistoryListContext,
): Promise<AgentSession[]> {
  const { limit, options, providerHomes } = context;
  const configuredHomes = Array.isArray(providerHomes.opencode) && providerHomes.opencode.length > 0
    ? providerHomes.opencode
    : [{ id: 'default', path: options.opencodeHome }];
  const home = configuredHomes.find(candidate => String(candidate?.id || '') === 'default') || configuredHomes[0];
  const providerHomeId = String(home?.id || 'default').trim() || 'default';
  const providerHomePath = String(home?.path || '').trim();
  const homeSessions = await listOpenCodeSessions({
    limit: typeof options.providerLimit === 'number' && Number.isFinite(options.providerLimit)
      ? options.providerLimit
      : limit,
    scanLimit: options.scanLimit,
    opencodeBin: options.opencodeBin,
    opencodeHome: providerHomePath,
    runOpenCodeSessionList: options.runOpenCodeSessionList,
  });
  const bindingsBySession = new Map<string, ProviderSessionHomeBinding[]>();
  for (const binding of options.providerSessionBindings || []) {
    if (normalizeProvider(binding?.provider) !== 'opencode') continue;
    const sessionId = String(binding?.providerSessionId || '').trim();
    if (!sessionId) continue;
    const bindings = bindingsBySession.get(sessionId) || [];
    bindings.push(binding);
    bindingsBySession.set(sessionId, bindings);
  }
  return homeSessions.map(session => {
    const bindings = bindingsBySession.get(String(session.id || '')) || [];
    const exactBindings = new Map(bindings.map(binding => [
      `${binding.providerHomeId}\0${binding.providerHomePath}`,
      binding,
    ]));
    const binding = exactBindings.size === 1 ? [...exactBindings.values()][0] : null;
    return {
      ...session,
      providerHomeId: binding?.providerHomeId || providerHomeId,
      providerHomePath: binding?.providerHomePath || providerHomePath,
    };
  });
}

const PROVIDER_HISTORY_DEFINITIONS: readonly ProviderHistoryDefinition[] = [
  {
    id: 'codex',
    supportsUnarchive: true,
    buildResumeCommand: (sessionId, options) => {
      const cwd = normalizePathValue(options.cwd);
      const modelProvider = String(
        options.modelProvider
        || (Object.prototype.hasOwnProperty.call(options, 'providerHomePath')
          ? resolveCodexResumeModelProvider(options.providerHomePath)
          : '')
      ).trim();
      const providerArgs = modelProvider
        ? ` -c ${quoteCommandArg(`model_provider=${JSON.stringify(modelProvider)}`)}`
        : '';
      const cwdArgs = cwd ? ` -C ${quoteCommandArg(cwd)}` : '';
      return `codex ${options.fork === true ? 'fork' : 'resume'}${providerArgs}${cwdArgs} ${sessionId}`;
    },
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'codex',
      fallbackHomeKey: 'codexHome',
      homeOptionKey: 'codexHome',
      list: listCodexSessions,
      normalize: normalizeCodexSession,
    }),
  },
  {
    id: 'claude',
    isVisible: session => (
      !isDefaultClaudeSessionTitle(session.title)
      && !isAgentManagedWorktree(session.cwd)
      && !isAgentManagedWorktree(session.workspace)
    ),
    buildResumeCommand: (sessionId, options) => options.fork === true
      ? `claude --resume ${sessionId} --fork-session`
      : `claude --resume ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'claude',
      fallbackHomeKey: 'claudeHome',
      homeOptionKey: 'claudeHome',
      list: listClaudeSessions,
    }),
  },
  {
    id: 'opencode',
    buildResumeCommand: (sessionId, options) => (
      `opencode --session ${sessionId}${options.fork === true ? ' --fork' : ''}`
    ),
    listSessions: listOpenCodeProviderSessions,
  },
  {
    id: 'pi',
    buildResumeCommand: (sessionId, options) => {
      if (!isSafePiSessionId(sessionId)) return '';
      return options.fork === true
        ? `pi --fork ${sessionId}`
        : `pi --session ${sessionId}`;
    },
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'pi',
      fallbackHomeKey: 'piHome',
      homeOptionKey: 'piHome',
      list: listPiSessions,
    }),
  },
  {
    id: 'qoder',
    staleAutoResumeErrorPatterns: [/invalid session identifier/i],
    buildResumeCommand: (sessionId, options) => options.fork === true
      ? `qodercli --resume ${sessionId} --fork-session`
      : `qodercli --resume ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'qoder',
      fallbackHomeKey: 'qoderHome',
      homeOptionKey: 'qoderHome',
      list: listQoderSessions,
    }),
  },
  {
    id: 'qwen',
    buildResumeCommand: (sessionId, options) => options.fork === true ? '' : `qwen --resume ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'qwen',
      fallbackHomeKey: 'qwenHome',
      homeOptionKey: 'qwenHome',
      list: listQwenSessions,
    }),
  },
  {
    id: 'agy',
    buildResumeCommand: (sessionId, options) => options.fork === true ? '' : `agy --conversation ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'agy',
      fallbackHomeKey: 'agyHome',
      homeOptionKey: 'agyHome',
      list: listAgySessions,
    }),
  },
  {
    id: 'dsh',
    buildResumeCommand: (sessionId, options) => options.fork === true ? '' : `dsh --resume ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'dsh',
      fallbackHomeKey: 'dshHome',
      homeOptionKey: 'dshHome',
      list: listDshSessions,
    }),
  },
  {
    id: 'copilot',
    buildResumeCommand: (sessionId, options) => options.fork === true ? '' : `copilot --resume ${sessionId}`,
    listSessions: context => listHomeBackedProviderSessions(context, {
      id: 'copilot',
      fallbackHomeKey: 'copilotHome',
      homeOptionKey: 'copilotHome',
      list: listCopilotSessions,
    }),
  },
];

const PROVIDER_HISTORY_BY_ID = new Map(
  PROVIDER_HISTORY_DEFINITIONS.map(definition => [definition.id, definition] as const),
);

function providerHistorySupportsUnarchive(provider: unknown): boolean {
  const normalized = normalizeProvider(provider);
  return Boolean(normalized && PROVIDER_HISTORY_BY_ID.get(normalized)?.supportsUnarchive === true);
}

function providerHistoryAutoResumeErrorIsStale(provider: unknown, error: unknown): boolean {
  const normalized = normalizeProvider(provider);
  const patterns = normalized
    ? PROVIDER_HISTORY_BY_ID.get(normalized)?.staleAutoResumeErrorPatterns || []
    : [];
  const message = String(error || '');
  return patterns.some(pattern => pattern.test(message));
}

function agentSessionHistoryProviders(): AgentProvider[] {
  return PROVIDER_HISTORY_DEFINITIONS.map(definition => definition.id);
}

function normalizeProvider(provider: unknown): AgentProvider | '' {
  const normalized = String(provider || '').trim().toLowerCase();
  return isAgentProvider(normalized) ? normalized : '';
}

function isSafeSessionId(sessionId: unknown): boolean {
  return isSafeProviderSessionId(sessionId);
}

function buildAgentSessionResumeCommand(
  provider: unknown,
  sessionId: unknown,
  options: ResumeCommandOptions = {},
): string {
  const normalizedProvider = normalizeProvider(provider);
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedProvider || !isSafeSessionId(normalizedSessionId)) return '';
  return PROVIDER_HISTORY_BY_ID.get(normalizedProvider)?.buildResumeCommand(normalizedSessionId, options) || '';
}

async function listAgentSessions(
  options: AgentSessionHistoryOptions = {},
): Promise<AgentSession[]> {
  const limit = typeof options.limit === 'number' && Number.isFinite(options.limit)
    ? Math.max(0, Math.min(MAX_AGENT_SESSION_HISTORY_LIMIT, Math.floor(options.limit)))
    : DEFAULT_LIMIT;
  const requestedProviders = Array.isArray(options.providers)
    ? options.providers
      .map(normalizeProvider)
      .filter((provider): provider is AgentProvider => Boolean(provider))
    : agentSessionHistoryProviders();
  const providers = Array.from(new Set(requestedProviders));
  const sessions: AgentSession[] = [];

  const providerHomes = options.providerHomes && typeof options.providerHomes === 'object'
    ? options.providerHomes
    : {};

  const context = { limit, options, providerHomes };
  for (const definition of PROVIDER_HISTORY_DEFINITIONS) {
    if (!providers.includes(definition.id)) continue;
    sessions.push(...await definition.listSessions(context));
  }

  return dedupeAgentSessions(sessions)
    .sort(compareAgentSessions)
    .slice(0, limit);
}

async function findAgentSession(
  provider: unknown,
  sessionId: unknown,
  options: AgentSessionHistoryOptions = {},
): Promise<AgentSession | null> {
  const normalizedProvider = normalizeProvider(provider);
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedProvider || !isSafeSessionId(normalizedSessionId)) return null;

  const requestedHomeId = typeof options.providerHomeId === 'string' ? options.providerHomeId.trim() : '';

  const sessions = await listAgentSessions({
    ...options,
    sessionId: normalizedSessionId,
    providers: [normalizedProvider],
    limit: options.limit || 200,
    providerLimit: options.providerLimit || 200,
  });
  return sessions.find(session => session.id === normalizedSessionId && (!requestedHomeId || (session.providerHomeId || 'default') === requestedHomeId)) || null;
}

export {
  agentSessionHistoryProviders,
  buildAgentSessionResumeCommand,
  compareAgentSessions,
  findAgentSession,
  hasTemporaryWorkspaceReference,
  isAgentManagedWorktree,
  isDefaultClaudeSessionTitle,
  isSafeSessionId,
  isSafePiSessionId,
  isTemporaryWorkspace,
  isVisibleAgentSession,
  listAgentSessions,
  listAgySessions,
  listClaudeSessions,
  listCopilotSessions,
  listDshSessions,
  listOpenCodeSessions,
  listPiSessions,
  listQoderSessions,
  listQwenSessions,
  normalizeProvider,
  paginateAgentSessions,
  providerHistoryAutoResumeErrorIsStale,
  providerHistorySupportsUnarchive,
  readPiSessionMetadata,
  resolvePiSessionSource,
  resolvePiSessionsDirectory,
  resolveCodexResumeModelProvider,
  searchAgentSessions,
};
export type {
  ActiveSchedule,
  AgentProvider,
  AgentSession,
  AgentSessionHistoryOptions,
  AgentSessionPage,
  AgentSessionSearchResult,
  ProviderHome,
  ProviderListOptions,
  ProviderSessionHomeBinding,
  PiSessionMetadata,
  PiSessionSource,
  ResumeCommandOptions,
};
