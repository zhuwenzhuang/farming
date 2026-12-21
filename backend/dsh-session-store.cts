import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { AcpUpdate } from './acp-session-state.cjs';

const ZSTD_MAGIC = 0xFD2FB528;
const MAX_SESSION_FILE_BYTES = 8 * 1024 * 1024;
const MAX_SESSION_FILES = 1000;
const CANONICAL_SESSION_FILENAME_RE = /^session(?:\.v([1-9]\d*))?\.jsonl(\.zstd)?$/;

interface ZstdFrameRange {
  start: number;
  end: number;
}

export interface DshSessionFileEntry {
  filePath: string;
  generation: number;
  compressed: boolean;
  mtimeMs: number;
  size: number;
}

export interface DshSessionMetadata {
  id: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  firstPrompt: string;
  origin: string;
  filePath: string;
  mtimeMs: number;
  size: number;
}

export interface DshTranscriptMessage {
  role: 'user' | 'assistant';
  text: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Scan complete RFC 8878 Zstandard frame ranges in a concatenated-frame buffer.
 * An incomplete trailing frame stops scanning so crash-truncated tails remain safe.
 */
function scanZstdFrames(buffer: Buffer, maxFrames = Number.POSITIVE_INFINITY): ZstdFrameRange[] {
  const frames: ZstdFrameRange[] = [];
  let offset = 0;

  while (offset < buffer.length && frames.length < maxFrames) {
    const start = offset;
    if (buffer.length - offset < 4) break;
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break;
    offset += 4;

    if (offset >= buffer.length) break;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 0x18) !== 0) break;

    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const checksum = (descriptor & 0x04) !== 0;
    const dictionaryFlag = descriptor & 0x03;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0
      ? (singleSegment ? 1 : 0)
      : (1 << contentSizeFlag);
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) break;
    offset += remainingHeaderBytes;

    let complete = false;
    while (offset + 3 <= buffer.length) {
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 0x03;
      const blockSize = blockHeader >>> 3;
      if (blockType === 0x03) break;
      const payloadBytes = blockType === 0x01 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) break;
      offset += payloadBytes;
      if (lastBlock) {
        complete = true;
        break;
      }
    }
    if (!complete) break;

    if (checksum) {
      if (buffer.length - offset < 4) break;
      offset += 4;
    }
    frames.push({ start, end: offset });
  }

  return frames;
}

function decompressZstdBuffer(buffer: Buffer, maxFrames = Number.POSITIVE_INFINITY): string {
  const zstdDecompressSync = (zlib as unknown as {
    zstdDecompressSync?: (input: Buffer) => Buffer;
  }).zstdDecompressSync;
  if (typeof zstdDecompressSync !== 'function') return '';
  const frames = scanZstdFrames(buffer, maxFrames);
  if (frames.length === 0) return '';
  const parts: string[] = [];
  for (const frame of frames) {
    try {
      parts.push(zstdDecompressSync(buffer.subarray(frame.start, frame.end)).toString('utf8'));
    } catch {
      break;
    }
  }
  return parts.join('');
}

function parseDshGenerationFilename(filename: string): { generation: number; compressed: boolean } | null {
  const match = CANONICAL_SESSION_FILENAME_RE.exec(filename);
  if (!match) return null;
  const generation = match[1] ? Number.parseInt(match[1], 10) : 0;
  if (!Number.isSafeInteger(generation) || generation < 0) return null;
  return { generation, compressed: Boolean(match[2]) };
}

function encodeDshSegment(raw: string): string {
  if (!raw) return '';
  if (raw === '.') return '~002E';
  if (raw === '..') return '~002E~002E';
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const ch = String.fromCharCode(code);
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      out += ch;
    } else {
      out += `~${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return out;
}

function decodeDshSegment(encoded: string): string {
  return String(encoded || '').replace(/~([0-9A-Fa-f]{4})/g, (_match, hex: string) => {
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : '';
  });
}

function readDshLogTextSync(filePath: string, maxFrames = Number.POSITIVE_INFINITY): string {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SESSION_FILE_BYTES) return '';
    if (filePath.endsWith('.zstd')) {
      return decompressZstdBuffer(fs.readFileSync(filePath), maxFrames);
    }
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

async function readDshLogTextAsync(filePath: string, maxFrames = Number.POSITIVE_INFINITY): Promise<string> {
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_SESSION_FILE_BYTES) return '';
    if (filePath.endsWith('.zstd')) {
      return decompressZstdBuffer(await fsp.readFile(filePath), maxFrames);
    }
    return await fsp.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

function selectHighestGenerationInSessionDirSync(sessionDir: string): DshSessionFileEntry | null {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(sessionDir, { withFileTypes: true });
  } catch {
    return null;
  }
  let best: DshSessionFileEntry | null = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parseDshGenerationFilename(entry.name);
    if (!parsed) continue;
    const fullPath = path.join(sessionDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size <= 0) continue;
      if (
        !best
        || parsed.generation > best.generation
        || (parsed.generation === best.generation && stat.mtimeMs > best.mtimeMs)
      ) {
        best = {
          filePath: fullPath,
          generation: parsed.generation,
          compressed: parsed.compressed,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        };
      }
    } catch {
      // Ignore transient files.
    }
  }
  return best;
}

async function selectHighestGenerationInSessionDirAsync(sessionDir: string): Promise<DshSessionFileEntry | null> {
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(sessionDir, { withFileTypes: true });
  } catch {
    return null;
  }
  let best: DshSessionFileEntry | null = null;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const parsed = parseDshGenerationFilename(entry.name);
    if (!parsed) continue;
    const fullPath = path.join(sessionDir, entry.name);
    try {
      const stat = await fsp.stat(fullPath);
      if (!stat.isFile() || stat.size <= 0) continue;
      if (
        !best
        || parsed.generation > best.generation
        || (parsed.generation === best.generation && stat.mtimeMs > best.mtimeMs)
      ) {
        best = {
          filePath: fullPath,
          generation: parsed.generation,
          compressed: parsed.compressed,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        };
      }
    } catch {
      // Ignore transient files.
    }
  }
  return best;
}

function listDshSessionFilesSync(dshHome: string): DshSessionFileEntry[] {
  const sessionsRoot = path.join(dshHome || path.join(os.homedir(), '.dsh'), 'sessions');
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = fs.readdirSync(sessionsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: DshSessionFileEntry[] = [];
  for (const projectDir of projectDirs) {
    if (!projectDir.isDirectory()) continue;
    const projectPath = path.join(sessionsRoot, projectDir.name);
    let sessionDirs: fs.Dirent[];
    try {
      sessionDirs = fs.readdirSync(projectPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sessionDir of sessionDirs) {
      if (!sessionDir.isDirectory()) continue;
      const best = selectHighestGenerationInSessionDirSync(path.join(projectPath, sessionDir.name));
      if (best) results.push(best);
      if (results.length >= MAX_SESSION_FILES) break;
    }
    if (results.length >= MAX_SESSION_FILES) break;
  }
  return results.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

async function listDshSessionFilesAsync(dshHome: string): Promise<DshSessionFileEntry[]> {
  const sessionsRoot = path.join(dshHome || path.join(os.homedir(), '.dsh'), 'sessions');
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = await fsp.readdir(sessionsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: DshSessionFileEntry[] = [];
  for (const projectDir of projectDirs) {
    if (!projectDir.isDirectory()) continue;
    const projectPath = path.join(sessionsRoot, projectDir.name);
    let sessionDirs: fs.Dirent[];
    try {
      sessionDirs = await fsp.readdir(projectPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sessionDir of sessionDirs) {
      if (!sessionDir.isDirectory()) continue;
      const best = await selectHighestGenerationInSessionDirAsync(path.join(projectPath, sessionDir.name));
      if (best) results.push(best);
      if (results.length >= MAX_SESSION_FILES) break;
    }
    if (results.length >= MAX_SESSION_FILES) break;
  }
  return results.sort((left, right) => right.mtimeMs - left.mtimeMs);
}

function findDshSessionFileSync(dshHome: string, sessionId: string): DshSessionFileEntry | null {
  const trimmed = String(sessionId || '').trim();
  if (!trimmed) return null;
  const encodedId = encodeDshSegment(trimmed);
  const sessionsRoot = path.join(dshHome || path.join(os.homedir(), '.dsh'), 'sessions');
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = fs.readdirSync(sessionsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const projectDir of projectDirs) {
    if (!projectDir.isDirectory()) continue;
    const candidateDir = path.join(sessionsRoot, projectDir.name, encodedId);
    const best = selectHighestGenerationInSessionDirSync(candidateDir);
    if (best) return best;
  }
  return null;
}

async function findDshSessionFileAsync(dshHome: string, sessionId: string): Promise<DshSessionFileEntry | null> {
  const trimmed = String(sessionId || '').trim();
  if (!trimmed) return null;
  const encodedId = encodeDshSegment(trimmed);
  const sessionsRoot = path.join(dshHome || path.join(os.homedir(), '.dsh'), 'sessions');
  let projectDirs: fs.Dirent[];
  try {
    projectDirs = await fsp.readdir(sessionsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const projectDir of projectDirs) {
    if (!projectDir.isDirectory()) continue;
    const candidateDir = path.join(sessionsRoot, projectDir.name, encodedId);
    const best = await selectHighestGenerationInSessionDirAsync(candidateDir);
    if (best) return best;
  }
  return null;
}

function extractTextFromDshContent(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function isRealUserMessageData(data: Record<string, unknown>): boolean {
  const source = isRecord(data.source) ? data.source : null;
  if (source && typeof source.kind === 'string') {
    return source.kind === 'user';
  }
  const text = extractTextFromDshContent(data.content);
  return Boolean(text && !text.startsWith('<system-reminder>'));
}

function parseDshTimestamp(value: unknown, fallbackMs: number): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return fallbackMs > 0 ? new Date(fallbackMs).toISOString() : '';
}

function parseDshSessionHeaderFromText(text: string): Record<string, unknown> | null {
  const firstNewline = text.indexOf('\n');
  const firstLine = (firstNewline >= 0 ? text.slice(0, firstNewline) : text).trim();
  if (!firstLine) return null;
  try {
    const parsed = JSON.parse(firstLine);
    if (isRecord(parsed) && parsed.type === 'session' && typeof parsed.id === 'string') {
      return parsed;
    }
  } catch {
    // Ignore malformed header line.
  }
  return null;
}

function parseDshSessionMetadataFromText(
  text: string,
  entry: DshSessionFileEntry,
): DshSessionMetadata | null {
  if (!text) return null;
  const lines = text.split('\n');
  const header = parseDshSessionHeaderFromText(lines[0] || '');
  if (!header) return null;
  const id = typeof header.id === 'string' ? header.id.trim() : '';
  if (!id) return null;
  const origin = typeof header.origin === 'string' ? header.origin.trim() : '';
  const cwd = typeof header.cwd === 'string' ? header.cwd.trim() : '';
  const createdAt = parseDshTimestamp(header.createdAt, entry.mtimeMs);
  let lastEventTime = typeof header.createdAt === 'number' && Number.isFinite(header.createdAt)
    ? header.createdAt
    : entry.mtimeMs;
  let title = '';
  let firstPrompt = '';

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    if (typeof event.time === 'number' && Number.isFinite(event.time) && event.time > lastEventTime) {
      lastEventTime = event.time;
    }
    const eventType = typeof event.type === 'string' ? event.type : '';
    const data = isRecord(event.data) ? event.data : null;
    if (!data) continue;
    if (eventType === 'session/title' && typeof data.title === 'string' && data.title.trim()) {
      title = data.title.trim();
    } else if (!firstPrompt && eventType === 'user/message' && isRealUserMessageData(data)) {
      const promptText = extractTextFromDshContent(data.content);
      if (promptText) firstPrompt = promptText;
    }
  }

  return {
    id,
    cwd,
    createdAt,
    updatedAt: parseDshTimestamp(Math.max(lastEventTime, entry.mtimeMs), entry.mtimeMs),
    title: title || firstPrompt,
    firstPrompt,
    origin,
    filePath: entry.filePath,
    mtimeMs: entry.mtimeMs,
    size: entry.size,
  };
}

function readDshSessionMetadataSync(entry: DshSessionFileEntry): DshSessionMetadata | null {
  const text = readDshLogTextSync(entry.filePath);
  return parseDshSessionMetadataFromText(text, entry);
}

async function readDshSessionMetadataAsync(entry: DshSessionFileEntry): Promise<DshSessionMetadata | null> {
  const text = await readDshLogTextAsync(entry.filePath);
  return parseDshSessionMetadataFromText(text, entry);
}

async function readDshSessionHeaderAsync(filePath: string): Promise<{ id: string; cwd: string; origin: string } | null> {
  const text = await readDshLogTextAsync(filePath, 1);
  const header = parseDshSessionHeaderFromText(text);
  if (!header) return null;
  const id = typeof header.id === 'string' ? header.id.trim() : '';
  if (!id) return null;
  return {
    id,
    cwd: typeof header.cwd === 'string' ? header.cwd.trim() : '',
    origin: typeof header.origin === 'string' ? header.origin.trim() : '',
  };
}

async function extractDshTranscriptMessages(
  filePath: string,
  maxBytes = 256 * 1024,
  maxMessages = 300,
): Promise<DshTranscriptMessage[]> {
  const text = await readDshLogTextAsync(filePath);
  if (!text) return [];
  const messages: DshTranscriptMessage[] = [];
  let totalChars = 0;

  for (const rawLine of text.split('\n')) {
    if (messages.length >= maxMessages || totalChars >= maxBytes) break;
    const line = rawLine.trim();
    if (!line) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    const eventType = typeof event.type === 'string' ? event.type : '';
    const data = isRecord(event.data) ? event.data : null;
    if (!data) continue;
    if (eventType === 'user/message' && isRealUserMessageData(data)) {
      const msgText = extractTextFromDshContent(data.content);
      if (msgText) {
        const bounded = msgText.slice(0, 8000);
        messages.push({ role: 'user', text: bounded });
        totalChars += bounded.length;
      }
    } else if (eventType === 'assistant/message') {
      const message = isRecord(data.message) ? data.message : null;
      const msgText = message ? extractTextFromDshContent(message.content) : '';
      if (msgText) {
        const bounded = msgText.slice(0, 8000);
        messages.push({ role: 'assistant', text: bounded });
        totalChars += bounded.length;
      }
    }
  }
  return messages;
}

function parseDshToolArgs(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseDshReplayUpdatesFromText(text: string): AcpUpdate[] {
  if (!text) return [];
  const updates: AcpUpdate[] = [];

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    const eventType = typeof event.type === 'string' ? event.type : '';
    const data = isRecord(event.data) ? event.data : null;
    if (!data) continue;

    if (eventType === 'user/message' && isRealUserMessageData(data)) {
      const msgText = extractTextFromDshContent(data.content);
      if (msgText) {
        updates.push({
          sessionUpdate: 'user_message_chunk',
          ...(typeof data.id === 'string' && data.id ? { messageId: data.id } : {}),
          content: { type: 'text', text: msgText },
        });
      }
    } else if (eventType === 'assistant/message') {
      const message = isRecord(data.message) ? data.message : null;
      const messageId = typeof message?.id === 'string' ? message.id : '';
      const blocks = Array.isArray(message?.content) ? message.content : [];
      for (const block of blocks) {
        if (!isRecord(block)) continue;
        if (block.type === 'reasoning' && typeof block.text === 'string' && block.text) {
          updates.push({
            sessionUpdate: 'agent_thought_chunk',
            ...(messageId ? { messageId } : {}),
            content: { type: 'text', text: block.text },
          });
        } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
          updates.push({
            sessionUpdate: 'agent_message_chunk',
            ...(messageId ? { messageId } : {}),
            content: { type: 'text', text: block.text },
          });
        }
      }
    } else if (eventType === 'tool/call') {
      const callId = typeof data.callId === 'string' ? data.callId : '';
      const name = typeof data.name === 'string' ? data.name : 'tool';
      if (callId) {
        updates.push({
          sessionUpdate: 'tool_call',
          toolCallId: callId,
          title: name,
          kind: 'other',
          status: 'in_progress',
          rawInput: parseDshToolArgs(data.arguments),
        });
      }
    } else if (eventType === 'tool/result') {
      const message = isRecord(data.message) ? data.message : null;
      const toolCallId = typeof message?.toolCallId === 'string' ? message.toolCallId : '';
      if (toolCallId) {
        const resultText = extractTextFromDshContent(message?.content);
        updates.push({
          sessionUpdate: 'tool_call_update',
          toolCallId,
          status: message?.isError === true ? 'failed' : 'completed',
          ...(resultText ? { rawOutput: resultText } : {}),
        });
      }
    } else if (eventType === 'session/title' && typeof data.title === 'string' && data.title.trim()) {
      updates.push({
        sessionUpdate: 'session_info_update',
        title: data.title.trim(),
      });
    }
  }

  return updates;
}

/**
 * Project persisted DSH session events into standard ACP session/update records
 * so resuming a session created outside Farming (without a local checkpoint)
 * still renders its historical conversation in Chat.
 */
function readDshSessionReplayUpdates(dshHome: string, sessionId: string): AcpUpdate[] {
  const entry = findDshSessionFileSync(dshHome, sessionId);
  if (!entry) return [];
  const text = readDshLogTextSync(entry.filePath);
  return parseDshReplayUpdatesFromText(text);
}

async function readDshSessionReplaySnapshotAsync(
  entry: DshSessionFileEntry,
): Promise<{ metadata: DshSessionMetadata | null; updates: AcpUpdate[] }> {
  const text = await readDshLogTextAsync(entry.filePath);
  if (!text) return { metadata: null, updates: [] };
  return {
    metadata: parseDshSessionMetadataFromText(text, entry),
    updates: parseDshReplayUpdatesFromText(text),
  };
}

function userPatchOverridesSystemPrompt(dshHome: string): boolean {
  const candidates = [
    path.join(dshHome, 'cordis.patch.yml'),
    path.join(dshHome, 'profiles', 'acp', 'cordis.patch.yml'),
  ];
  for (const filePath of candidates) {
    try {
      const contents = fs.readFileSync(filePath, 'utf8');
      if (/(?:^|\n)\s*-?\s*id\s*:\s*['"]?system-prompt['"]?\s*(?:#.*)?$/m.test(contents)) {
        return true;
      }
    } catch {
      // Missing patch file means the default ACP bundle config applies.
    }
  }
  return false;
}

function ensureDshSystemPromptPatchFile(configDir: string, farmingSystemPrompt: string): string {
  const prompt = String(farmingSystemPrompt || '').trim();
  // dsh-system-prompt interpolates {{var}} tokens in personaSuffix and throws on
  // unknown variables; avoid writing a patch if user shared instructions contain {{.
  if (!configDir || !prompt || prompt.includes('{{')) return '';
  const content = [
    '- id: system-prompt',
    '  config:',
    '    personaPrefix: "You are a coding agent powered by the {{model}} model."',
    `    personaSuffix: ${JSON.stringify(prompt)}`,
    '',
  ].join('\n');
  const digest = crypto.createHash('sha256').update(content).digest('hex');
  const target = path.join(configDir, 'shared-prompt-snapshots', `dsh-acp-${digest}.yml`);
  try {
    if (fs.readFileSync(target, 'utf8') === content) return target;
  } catch {
    // Write snapshot atomically below.
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, target);
    return target;
  } catch {
    return '';
  }
}

function resolveDshAcpLaunch(options: {
  configDir?: string;
  cwd?: string;
  executable?: string;
  farmingSystemPrompt?: string;
  projectWorkspace?: string;
  providerHomePath?: string;
} = {}): { command: string; args: string[]; cwd: string } {
  const args = ['--profile', 'acp'];
  const dshHome = String(options.providerHomePath || '').trim() || path.join(os.homedir(), '.dsh');
  const farmingSystemPrompt = String(options.farmingSystemPrompt || '').trim();
  const configDir = String(options.configDir || '').trim();
  if (configDir && farmingSystemPrompt && !userPatchOverridesSystemPrompt(dshHome)) {
    const patchFile = ensureDshSystemPromptPatchFile(configDir, farmingSystemPrompt);
    if (patchFile) args.push('--patch', patchFile);
  }
  return {
    command: String(options.executable || '').trim() || 'dsh',
    args,
    cwd: path.resolve(options.cwd || options.projectWorkspace || process.cwd()),
  };
}

export {
  decodeDshSegment,
  encodeDshSegment,
  extractDshTranscriptMessages,
  findDshSessionFileAsync,
  findDshSessionFileSync,
  listDshSessionFilesAsync,
  listDshSessionFilesSync,
  parseDshGenerationFilename,
  readDshSessionHeaderAsync,
  readDshSessionMetadataAsync,
  readDshSessionMetadataSync,
  readDshSessionReplaySnapshotAsync,
  readDshSessionReplayUpdates,
  resolveDshAcpLaunch,
  scanZstdFrames,
};
