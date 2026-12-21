import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AcpUpdate } from './acp-session-state.cjs';
import { isSafeProviderSessionId } from './provider-session-id.cjs';

const MAX_SESSION_FILES = 1000;
const MAX_WORKSPACE_YAML_BYTES = 128 * 1024;
const MAX_METADATA_HEAD_BYTES = 64 * 1024;
const MAX_METADATA_TAIL_BYTES = 128 * 1024;
const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 65_536;

export interface CopilotSessionFileEntry {
  sessionId: string;
  sessionDir: string;
  eventsPath: string;
  workspaceYamlPath: string;
  mtimeMs: number;
  size: number;
}

export interface CopilotWorkspaceMetadata {
  id: string;
  cwd: string;
  gitRoot: string;
  branch: string;
  repository: string;
  name: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface CopilotSessionMetadata {
  id: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  firstPrompt: string;
  model: string;
  effort: string;
  cliVersion: string;
  filePath: string;
  mtimeMs: number;
  size: number;
}

export interface CopilotTranscriptMessage {
  role: 'user' | 'assistant';
  text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function defaultCopilotHome(copilotHome?: string): string {
  const configured = String(copilotHome || '').trim();
  if (configured) return configured;
  return String(process.env.COPILOT_HOME || '').trim() || path.join(os.homedir(), '.copilot');
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === '~') return '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
    || (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    if (trimmed.startsWith('"')) {
      try {
        const parsed = JSON.parse(trimmed);
        return typeof parsed === 'string' ? parsed : trimmed.slice(1, -1);
      } catch {
        return trimmed.slice(1, -1);
      }
    }
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseCopilotWorkspaceYaml(raw: string): CopilotWorkspaceMetadata {
  const meta: CopilotWorkspaceMetadata = {
    id: '',
    cwd: '',
    gitRoot: '',
    branch: '',
    repository: '',
    name: '',
    summary: '',
    createdAt: '',
    updatedAt: '',
  };
  for (const line of String(raw || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*:\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    const value = unquoteYamlScalar(match[2] || '');
    if (!value) continue;
    switch (key) {
      case 'id': meta.id = value; break;
      case 'cwd': meta.cwd = value; break;
      case 'git_root': meta.gitRoot = value; break;
      case 'branch': meta.branch = value; break;
      case 'repository': meta.repository = value; break;
      case 'name': meta.name = value; break;
      case 'summary': meta.summary = value; break;
      case 'created_at': meta.createdAt = value; break;
      case 'updated_at': meta.updatedAt = value; break;
      default: break;
    }
  }
  return meta;
}

function readCopilotWorkspaceYamlSync(filePath: string): CopilotWorkspaceMetadata | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_WORKSPACE_YAML_BYTES) return null;
    return parseCopilotWorkspaceYaml(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function readCopilotWorkspaceYamlAsync(filePath: string): Promise<CopilotWorkspaceMetadata | null> {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_WORKSPACE_YAML_BYTES) return null;
    return parseCopilotWorkspaceYaml(await fsp.readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readBoundedHeadTailSync(filePath: string, headBytes: number, tailBytes: number): string {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0) return '';
    if (stat.size <= headBytes + tailBytes) {
      return fs.readFileSync(filePath, 'utf8');
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      const headBuf = Buffer.alloc(headBytes);
      const headRead = fs.readSync(fd, headBuf, 0, headBytes, 0);
      const tailStart = Math.max(headBytes, stat.size - tailBytes);
      const tailLen = stat.size - tailStart;
      const tailBuf = Buffer.alloc(tailLen);
      const tailRead = fs.readSync(fd, tailBuf, 0, tailLen, tailStart);
      const headText = headBuf.subarray(0, headRead).toString('utf8');
      let tailText = tailBuf.subarray(0, tailRead).toString('utf8');
      const nl = tailText.indexOf('\n');
      if (nl >= 0) tailText = tailText.slice(nl + 1);
      return `${headText}\n${tailText}`;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

async function readBoundedHeadTailAsync(filePath: string, headBytes: number, tailBytes: number): Promise<string> {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size <= 0) return '';
    if (stat.size <= headBytes + tailBytes) {
      return await fsp.readFile(filePath, 'utf8');
    }
    const handle = await fsp.open(filePath, 'r');
    try {
      const headBuf = Buffer.alloc(headBytes);
      const headRes = await handle.read(headBuf, 0, headBytes, 0);
      const tailStart = Math.max(headBytes, stat.size - tailBytes);
      const tailLen = stat.size - tailStart;
      const tailBuf = Buffer.alloc(tailLen);
      const tailRes = await handle.read(tailBuf, 0, tailLen, tailStart);
      const headText = headBuf.subarray(0, headRes.bytesRead).toString('utf8');
      let tailText = tailBuf.subarray(0, tailRes.bytesRead).toString('utf8');
      const nl = tailText.indexOf('\n');
      if (nl >= 0) tailText = tailText.slice(nl + 1);
      return `${headText}\n${tailText}`;
    } finally {
      await handle.close();
    }
  } catch {
    return '';
  }
}

function buildEntryFromSessionDirSync(sessionDir: string, sessionId: string): CopilotSessionFileEntry | null {
  if (!isSafeProviderSessionId(sessionId)) return null;
  const eventsPath = path.join(sessionDir, 'events.jsonl');
  const workspaceYamlPath = path.join(sessionDir, 'workspace.yaml');
  let eventsStat: fs.Stats | null = null;
  let yamlStat: fs.Stats | null = null;
  try {
    const stat = fs.statSync(eventsPath);
    if (stat.isFile()) eventsStat = stat;
  } catch { /* ignore */ }
  try {
    const stat = fs.statSync(workspaceYamlPath);
    if (stat.isFile()) yamlStat = stat;
  } catch { /* ignore */ }
  if (!eventsStat && !yamlStat) return null;
  return {
    sessionId,
    sessionDir,
    eventsPath: eventsStat ? eventsPath : '',
    workspaceYamlPath: yamlStat ? workspaceYamlPath : '',
    mtimeMs: Math.max(eventsStat?.mtimeMs || 0, yamlStat?.mtimeMs || 0),
    size: eventsStat?.size || yamlStat?.size || 0,
  };
}

async function buildEntryFromSessionDirAsync(sessionDir: string, sessionId: string): Promise<CopilotSessionFileEntry | null> {
  if (!isSafeProviderSessionId(sessionId)) return null;
  const eventsPath = path.join(sessionDir, 'events.jsonl');
  const workspaceYamlPath = path.join(sessionDir, 'workspace.yaml');
  const [eventsStat, yamlStat] = await Promise.all([
    fsp.stat(eventsPath).then(stat => (stat.isFile() ? stat : null), () => null),
    fsp.stat(workspaceYamlPath).then(stat => (stat.isFile() ? stat : null), () => null),
  ]);
  if (!eventsStat && !yamlStat) return null;
  return {
    sessionId,
    sessionDir,
    eventsPath: eventsStat ? eventsPath : '',
    workspaceYamlPath: yamlStat ? workspaceYamlPath : '',
    mtimeMs: Math.max(eventsStat?.mtimeMs || 0, yamlStat?.mtimeMs || 0),
    size: eventsStat?.size || yamlStat?.size || 0,
  };
}

function listCopilotSessionFilesSync(copilotHome?: string): CopilotSessionFileEntry[] {
  const root = path.join(defaultCopilotHome(copilotHome), 'session-state');
  let dirs: fs.Dirent[];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries: CopilotSessionFileEntry[] = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !isSafeProviderSessionId(dir.name)) continue;
    const entry = buildEntryFromSessionDirSync(path.join(root, dir.name), dir.name);
    if (entry) entries.push(entry);
    if (entries.length >= MAX_SESSION_FILES) break;
  }
  return entries.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

async function listCopilotSessionFilesAsync(copilotHome?: string): Promise<CopilotSessionFileEntry[]> {
  const root = path.join(defaultCopilotHome(copilotHome), 'session-state');
  let dirs: fs.Dirent[];
  try {
    dirs = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries: CopilotSessionFileEntry[] = [];
  for (const dir of dirs) {
    if (!dir.isDirectory() || !isSafeProviderSessionId(dir.name)) continue;
    const entry = await buildEntryFromSessionDirAsync(path.join(root, dir.name), dir.name);
    if (entry) entries.push(entry);
    if (entries.length >= MAX_SESSION_FILES) break;
  }
  return entries.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

function findCopilotSessionFileSync(copilotHome: string | undefined, sessionId: string): CopilotSessionFileEntry | null {
  const trimmed = String(sessionId || '').trim();
  if (!isSafeProviderSessionId(trimmed)) return null;
  const sessionDir = path.join(defaultCopilotHome(copilotHome), 'session-state', trimmed);
  return buildEntryFromSessionDirSync(sessionDir, trimmed);
}

async function findCopilotSessionFileAsync(copilotHome: string | undefined, sessionId: string): Promise<CopilotSessionFileEntry | null> {
  const trimmed = String(sessionId || '').trim();
  if (!isSafeProviderSessionId(trimmed)) return null;
  const sessionDir = path.join(defaultCopilotHome(copilotHome), 'session-state', trimmed);
  return buildEntryFromSessionDirAsync(sessionDir, trimmed);
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map(block => {
        if (typeof block === 'string') return block;
        if (isRecord(block) && typeof block.text === 'string') return block.text;
        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

function stripLeadingTimestampTag(text: string): string {
  return String(text || '')
    .replace(/^\s*<current_datetime>[^<]*<\/current_datetime>\s*/i, '')
    .trim();
}

function firstPromptLine(text: string): string {
  const cleaned = stripLeadingTimestampTag(text).replace(/\r\n/g, '\n');
  for (const line of cleaned.split('\n')) {
    const trimmed = line.trim();
    if (trimmed) return trimmed.slice(0, 200);
  }
  return '';
}

function truncateText(text: string, limit = MAX_TEXT_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n… [truncated ${text.length - limit} chars]`;
}

function parseCopilotEventsMetadata(
  entry: CopilotSessionFileEntry,
  workspaceMeta: CopilotWorkspaceMetadata | null,
  eventsText: string,
): CopilotSessionMetadata | null {
  let id = workspaceMeta?.id || entry.sessionId;
  let cwd = workspaceMeta?.cwd || workspaceMeta?.gitRoot || '';
  let createdAt = workspaceMeta?.createdAt || '';
  let updatedAt = workspaceMeta?.updatedAt || '';
  let title = workspaceMeta?.name || workspaceMeta?.summary || '';
  let firstPrompt = '';
  let model = '';
  let effort = '';
  let cliVersion = '';

  for (const rawLine of String(eventsText || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const type = typeof parsed.type === 'string' ? parsed.type : '';
    const timestamp = typeof parsed.timestamp === 'string' ? parsed.timestamp : '';
    const data = isRecord(parsed.data) ? parsed.data : null;

    if (timestamp) {
      if (!createdAt) createdAt = timestamp;
      updatedAt = timestamp;
    }

    if (type === 'session.start' && data) {
      if (typeof data.sessionId === 'string' && isSafeProviderSessionId(data.sessionId)) id = data.sessionId;
      if (typeof data.copilotVersion === 'string' && data.copilotVersion.trim()) cliVersion = data.copilotVersion.trim();
      if (typeof data.startTime === 'string' && data.startTime.trim()) createdAt = data.startTime.trim();
      const context = isRecord(data.context) ? data.context : null;
      if (!cwd && context && typeof context.cwd === 'string' && context.cwd.trim()) {
        cwd = context.cwd.trim();
      }
    } else if (type === 'session.model_change' && data) {
      if (typeof data.newModel === 'string' && data.newModel.trim()) model = data.newModel.trim();
      if (typeof data.reasoningEffort === 'string' && data.reasoningEffort.trim()) effort = data.reasoningEffort.trim();
    } else if ((type === 'session.title_changed' || type === 'session.rename' || type === 'session.info') && data) {
      const nextTitle = typeof data.title === 'string'
        ? data.title.trim()
        : (typeof data.name === 'string' ? data.name.trim() : (typeof data.summary === 'string' ? data.summary.trim() : ''));
      if (nextTitle) title = nextTitle;
    } else if (type === 'user.message' && data) {
      if (!firstPrompt) {
        const text = extractTextFromContent(data.content);
        if (text) firstPrompt = firstPromptLine(text);
      }
    } else if (type === 'assistant.message' && data) {
      if (typeof data.model === 'string' && data.model.trim()) model = data.model.trim();
    } else if (type === 'session.shutdown' && data) {
      if (typeof data.currentModel === 'string' && data.currentModel.trim()) model = data.currentModel.trim();
    }
  }

  const mtimeIso = entry.mtimeMs > 0 ? new Date(entry.mtimeMs).toISOString() : '';
  if (!updatedAt || (mtimeIso && Date.parse(mtimeIso) > Date.parse(updatedAt))) {
    updatedAt = mtimeIso || updatedAt;
  }
  if (!createdAt) createdAt = updatedAt;

  return {
    id,
    cwd,
    createdAt,
    updatedAt,
    title: title || firstPrompt,
    firstPrompt,
    model,
    effort,
    cliVersion,
    filePath: entry.eventsPath || entry.workspaceYamlPath,
    mtimeMs: entry.mtimeMs,
    size: entry.size,
  };
}

function readCopilotSessionMetadataSync(entry: CopilotSessionFileEntry): CopilotSessionMetadata | null {
  const workspaceMeta = entry.workspaceYamlPath ? readCopilotWorkspaceYamlSync(entry.workspaceYamlPath) : null;
  const eventsText = entry.eventsPath
    ? readBoundedHeadTailSync(entry.eventsPath, MAX_METADATA_HEAD_BYTES, MAX_METADATA_TAIL_BYTES)
    : '';
  if (!workspaceMeta && !eventsText) return null;
  return parseCopilotEventsMetadata(entry, workspaceMeta, eventsText);
}

async function readCopilotSessionMetadataAsync(entry: CopilotSessionFileEntry): Promise<CopilotSessionMetadata | null> {
  const [workspaceMeta, eventsText] = await Promise.all([
    entry.workspaceYamlPath ? readCopilotWorkspaceYamlAsync(entry.workspaceYamlPath) : Promise.resolve(null),
    entry.eventsPath
      ? readBoundedHeadTailAsync(entry.eventsPath, MAX_METADATA_HEAD_BYTES, MAX_METADATA_TAIL_BYTES)
      : Promise.resolve(''),
  ]);
  if (!workspaceMeta && !eventsText) return null;
  return parseCopilotEventsMetadata(entry, workspaceMeta, eventsText);
}

async function readCopilotSessionWorkspaceAsync(entry: CopilotSessionFileEntry): Promise<string> {
  if (entry.workspaceYamlPath) {
    const yaml = await readCopilotWorkspaceYamlAsync(entry.workspaceYamlPath);
    if (yaml?.cwd) return yaml.cwd;
    if (yaml?.gitRoot) return yaml.gitRoot;
  }
  if (entry.eventsPath) {
    const head = await readBoundedHeadTailAsync(entry.eventsPath, 16 * 1024, 0);
    for (const line of head.split(/\r?\n/).slice(0, 20)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (isRecord(parsed) && parsed.type === 'session.start' && isRecord(parsed.data)) {
          const context = isRecord(parsed.data.context) ? parsed.data.context : null;
          if (context && typeof context.cwd === 'string' && context.cwd.trim()) {
            return context.cwd.trim();
          }
        }
      } catch { /* ignore */ }
    }
  }
  return '';
}

async function extractCopilotTranscriptMessages(
  filePath: string,
  maxBytes = 512 * 1024,
  maxMessages = 400,
): Promise<CopilotTranscriptMessage[]> {
  let raw = '';
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size <= 0) return [];
    const readLimit = Math.min(Math.max(maxBytes * 2, 64 * 1024), MAX_REPLAY_BYTES);
    raw = stat.size <= readLimit
      ? await fsp.readFile(filePath, 'utf8')
      : await readBoundedHeadTailAsync(filePath, Math.floor(readLimit / 2), Math.floor(readLimit / 2));
  } catch {
    return [];
  }

  const messages: CopilotTranscriptMessage[] = [];
  let totalChars = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (messages.length >= maxMessages || totalChars >= maxBytes) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed) || !isRecord(parsed.data)) continue;
    if (parsed.type === 'user.message') {
      const text = stripLeadingTimestampTag(extractTextFromContent(parsed.data.content));
      if (!text) continue;
      messages.push({ role: 'user', text });
      totalChars += text.length;
    } else if (parsed.type === 'assistant.message') {
      const text = extractTextFromContent(parsed.data.content);
      if (!text) continue;
      messages.push({ role: 'assistant', text });
      totalChars += text.length;
    }
  }
  return messages;
}

function classifyToolKind(toolName: string): string {
  const normalized = toolName.trim().toLowerCase();
  if (!normalized) return 'other';
  if (/(bash|shell|exec|terminal|powershell|cmd|run)/.test(normalized)) return 'execute';
  if (/(edit|write|create|patch|replace)/.test(normalized)) return 'edit';
  if (/(view|read|open|cat)/.test(normalized)) return 'read';
  if (/(grep|glob|search|find|rg|list)/.test(normalized)) return 'search';
  if (/(fetch|web|http|url)/.test(normalized)) return 'fetch';
  return 'other';
}

function parseCopilotEventsToAcpUpdates(eventsText: string): AcpUpdate[] {
  const updates: AcpUpdate[] = [];
  const startedTools = new Set<string>();

  for (const rawLine of String(eventsText || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const type = typeof parsed.type === 'string' ? parsed.type : '';
    const data = isRecord(parsed.data) ? parsed.data : null;
    if (!data) continue;

    if (type === 'user.message') {
      const text = stripLeadingTimestampTag(extractTextFromContent(data.content));
      if (!text) continue;
      const messageId = typeof data.messageId === 'string' && data.messageId ? data.messageId : undefined;
      updates.push({
        sessionUpdate: 'user_message_chunk',
        ...(messageId ? { messageId } : {}),
        content: { type: 'text', text: truncateText(text) },
      });
    } else if (type === 'assistant.reasoning' || type === 'assistant.thought') {
      const text = extractTextFromContent(data.content ?? data.reasoningText);
      if (!text) continue;
      updates.push({
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: truncateText(text) },
      });
    } else if (type === 'assistant.message') {
      const messageId = typeof data.messageId === 'string' && data.messageId ? data.messageId : undefined;
      const reasoning = typeof data.reasoningText === 'string' ? data.reasoningText.trim() : '';
      if (reasoning) {
        updates.push({
          sessionUpdate: 'agent_thought_chunk',
          ...(messageId ? { messageId: `${messageId}:thought` } : {}),
          content: { type: 'text', text: truncateText(reasoning) },
        });
      }
      const text = extractTextFromContent(data.content);
      if (text) {
        updates.push({
          sessionUpdate: 'agent_message_chunk',
          ...(messageId ? { messageId } : {}),
          content: { type: 'text', text: truncateText(text) },
        });
      }
      if (Array.isArray(data.toolRequests)) {
        for (const rawTool of data.toolRequests) {
          if (!isRecord(rawTool)) continue;
          const toolCallId = typeof rawTool.toolCallId === 'string' && rawTool.toolCallId
            ? rawTool.toolCallId
            : (typeof rawTool.id === 'string' ? rawTool.id : '');
          if (!toolCallId || startedTools.has(toolCallId)) continue;
          startedTools.add(toolCallId);
          const name = typeof rawTool.name === 'string' && rawTool.name ? rawTool.name : 'Tool';
          updates.push({
            sessionUpdate: 'tool_call',
            toolCallId,
            title: name,
            kind: classifyToolKind(name),
            status: 'in_progress',
            rawInput: rawTool.arguments !== undefined ? rawTool.arguments : {},
          });
        }
      }
    } else if (type === 'tool.execution_start') {
      const toolCallId = typeof data.toolCallId === 'string' && data.toolCallId ? data.toolCallId : '';
      if (!toolCallId || startedTools.has(toolCallId)) continue;
      startedTools.add(toolCallId);
      const name = typeof data.toolName === 'string' && data.toolName ? data.toolName : 'Tool';
      updates.push({
        sessionUpdate: 'tool_call',
        toolCallId,
        title: name,
        kind: classifyToolKind(name),
        status: 'in_progress',
        rawInput: data.arguments !== undefined ? data.arguments : {},
      });
    } else if (type === 'tool.execution_complete') {
      const toolCallId = typeof data.toolCallId === 'string' && data.toolCallId ? data.toolCallId : '';
      if (!toolCallId) continue;
      const name = typeof data.toolName === 'string' && data.toolName ? data.toolName : 'Tool';
      if (!startedTools.has(toolCallId)) {
        startedTools.add(toolCallId);
        updates.push({
          sessionUpdate: 'tool_call',
          toolCallId,
          title: name,
          kind: classifyToolKind(name),
          status: 'in_progress',
          rawInput: {},
        });
      }
      const failed = data.success === false || Boolean(data.error);
      let outputText = '';
      if (isRecord(data.result)) {
        outputText = extractTextFromContent(data.result.content ?? data.result.detailedContent);
      } else if (typeof data.result === 'string') {
        outputText = data.result;
      } else if (isRecord(data.error) && typeof data.error.message === 'string') {
        outputText = data.error.message;
      } else if (typeof data.error === 'string') {
        outputText = data.error;
      }
      updates.push({
        sessionUpdate: 'tool_call_update',
        toolCallId,
        status: failed ? 'failed' : 'completed',
        ...(outputText ? { rawOutput: { output: truncateText(outputText) } } : {}),
      });
    }
  }

  return updates;
}

async function readCopilotSessionReplaySnapshotAsync(
  entry: CopilotSessionFileEntry,
): Promise<{ metadata: CopilotSessionMetadata | null; updates: AcpUpdate[] }> {
  const [workspaceMeta, eventsText] = await Promise.all([
    entry.workspaceYamlPath ? readCopilotWorkspaceYamlAsync(entry.workspaceYamlPath) : Promise.resolve(null),
    entry.eventsPath
      ? fsp.stat(entry.eventsPath).then(async stat => {
          if (!stat.isFile() || stat.size <= 0) return '';
          if (stat.size <= MAX_REPLAY_BYTES) return await fsp.readFile(entry.eventsPath, 'utf8');
          return await readBoundedHeadTailAsync(entry.eventsPath, Math.floor(MAX_REPLAY_BYTES / 2), Math.floor(MAX_REPLAY_BYTES / 2));
        }, () => '')
      : Promise.resolve(''),
  ]);
  if (!workspaceMeta && !eventsText) return { metadata: null, updates: [] };
  const metadata = parseCopilotEventsMetadata(entry, workspaceMeta, eventsText);
  const updates = eventsText ? parseCopilotEventsToAcpUpdates(eventsText) : [];
  return { metadata, updates };
}

export {
  defaultCopilotHome,
  extractCopilotTranscriptMessages,
  findCopilotSessionFileAsync,
  findCopilotSessionFileSync,
  listCopilotSessionFilesAsync,
  listCopilotSessionFilesSync,
  parseCopilotEventsToAcpUpdates,
  parseCopilotWorkspaceYaml,
  readCopilotSessionMetadataAsync,
  readCopilotSessionMetadataSync,
  readCopilotSessionReplaySnapshotAsync,
  readCopilotSessionWorkspaceAsync,
};
