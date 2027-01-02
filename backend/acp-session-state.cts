import { composerDocumentFromContent } from '../shared/composer-document.js';
import { acpNativeTerminalToolFields, applyAcpNativeTerminal } from '../shared/acp-native-terminal.js';
import { acpPeerPrompt, isAcpPeerPromptHistory, sameAcpInputContent } from './acp-peer-prompt.cjs';
import { normalizeAgentGoal, sameAgentGoal, type AgentGoal } from '../shared/agent-goal.js';
import { normalizeAcpPeerMessage, type AcpPeerMessage } from '../shared/acp-peer-message.js';
import { normalizeAgentHandoffContext, type AgentHandoffContext } from '../shared/agent-handoff-context.js';
const MAX_ACP_UPDATES = 2_000;
const MAX_ACP_UPDATE_LOG_VALUE_CHARS = 32 * 1024;
const MAX_CODEX_SUBAGENTS = 128;
const MAX_CODEX_SUBAGENT_ID_CHARS = 160;
const MAX_CODEX_SUBAGENT_NAME_CHARS = 120;
const NATIVE_TERMINAL_METADATA_FIELDS = ['terminal_info', 'terminal_output', 'terminal_output_delta', 'terminal_exit'];
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AcpNotice } from '../shared/acp-notice.js';
import { acpSessionProviderPolicy } from './acp-session-provider-policy.cjs';
import type { NativeSubagentAssociation } from './acp-native-subagents.cjs';

type DataRecord = Record<string, unknown>;

interface AcpContent extends DataRecord {
  type?: unknown;
  text?: unknown;
}

interface AcpMeta extends DataRecord {
  goal?: unknown;
  farming?: {
    steer?: unknown;
    turnId?: unknown;
    nativeSubagent?: boolean;
    messageRole?: 'user';
    state?: string;
  };
  codex?: {
    phase?: unknown;
    collaboration?: unknown;
    subagent?: unknown;
    steer?: unknown;
    subagents?: unknown;
  };
  context_compaction?: {
    summary?: unknown;
    id?: unknown;
    status?: unknown;
  };
  contextCompaction?: unknown;
  subagent_session_info?: {
    session_id?: unknown;
    historyRead?: boolean;
  };
  farming_patch_decisions?: Record<string, unknown>;
}

export interface AcpEntry extends DataRecord {
  id?: unknown;
  type?: unknown;
  role?: unknown;
  messageId?: unknown;
  optimistic?: unknown;
  content?: AcpContent[];
  _meta?: AcpMeta;
  _revision?: unknown;
  turnStartedAt?: unknown;
  turnCompletedAt?: unknown;
  turnDurationMs?: unknown;
  turnStopReason?: unknown;
  status?: unknown;
  title?: unknown;
  rawOutput?: unknown;
  lastActivityAt?: unknown;
  plan?: unknown;
  internal?: boolean;
  internalScope?: 'entry' | 'turn';
}

export interface AcpUpdate extends DataRecord {
  sessionUpdate?: unknown;
  toolCallId?: unknown;
  messageId?: unknown;
  content?: AcpContent;
  _meta?: AcpMeta;
  compactionId?: unknown;
  id?: unknown;
  entries?: unknown;
  plan?: unknown;
  availableCommands?: unknown;
  currentModeId?: unknown;
  configOptions?: unknown;
  title?: unknown;
  updatedAt?: unknown;
  status?: unknown;
  summary?: unknown;
}

export interface AcpSessionSnapshot extends DataRecord {
  entries: AcpEntry[];
  sessionId: string;
}

interface AcpPromptSuggestion {
  text: string;
  promptId: string;
}

interface AcpNotification {
  sessionId?: unknown;
  update?: unknown;
}

interface AcpApplyOptions {
  receivedAt?: number | null;
}

interface AcpSessionStateOptions {
  provider?: unknown;
  sessionId?: unknown;
  cwd?: unknown;
  maxUpdates?: number;
  revisionBase?: unknown;
  resetBeforeRevision?: unknown;
}

interface AcceptedSteerOptions {
  composerRequestId?: string;
  noticeIds?: string[];
  peerMessage?: AcpPeerMessage;
  messageId?: unknown;
  turnId?: unknown;
  insertionIndex?: unknown;
}

export interface TranscriptSliceOptions {
  entryPatches?: boolean;
  cursor?: string;
  maxTurns?: unknown;
  sinceRevision?: unknown;
}

interface SanitizedEntriesOptions {
  endIndex?: number;
  forTranscript?: boolean;
}

export interface SnapshotOptions {
  includeEntries?: boolean;
  includeUpdates?: boolean;
}

interface CodexSubagent {
  threadId: string;
  parentThreadId: string | null;
  name?: string;
  status: string;
}

interface CodexSubagentUpdate {
  version: 1;
  rootThreadId: string;
  revision: number;
  kind: 'delta' | 'snapshot';
  agents: CodexSubagent[];
}

interface CodexSubagents {
  version: 1;
  rootThreadId: string;
  revision: number;
  agents: CodexSubagent[];
}

export interface AcpUpdateLog {
  sequence: number;
  at: string;
  update: unknown;
}

interface AcpCheckpoint extends DataRecord {
  version?: unknown;
  provider?: unknown;
  sessionId?: unknown;
  cwd?: unknown;
  sequence?: unknown;
  revision?: unknown;
  resetBeforeRevision?: unknown;
  entries?: unknown;
  autonomousBoundaries?: unknown;
  activePlanEntryId?: unknown;
  plan?: unknown;
  usage?: unknown;
  availableCommands?: unknown;
  currentModeId?: unknown;
  configOptions?: unknown;
  title?: unknown;
  updatedAt?: unknown;
  goal?: unknown;
  codexSubagents?: unknown;
  nativeSubagent?: NativeSubagentAssociation | null;
  truncated?: unknown;
}

function clone<T>(value: T): T {
  return value === undefined
    ? value
    : JSON.parse(JSON.stringify(value)) as T;
}

function boundedSubagentId(value: unknown): string {
  return String(value || '').trim().slice(0, MAX_CODEX_SUBAGENT_ID_CHARS);
}

function normalizeCodexSubagentStatus(value: unknown): string {
  const status = String(value || '');
  return [
    'pendingInit',
    'running',
    'completed',
    'interrupted',
    'errored',
    'shutdown',
    'notFound',
  ].includes(status) ? status : '';
}

function normalizeCodexSubagentUpdate(
  raw: unknown,
  sessionId: string,
): CodexSubagentUpdate | null {
  const source = raw && typeof raw === 'object' ? raw as DataRecord : null;
  if (!source || source.version !== 1 || !Array.isArray(source.agents)) return null;
  const rootThreadId = boundedSubagentId(source.rootThreadId);
  if (!rootThreadId || rootThreadId !== sessionId) return null;
  const agents: CodexSubagent[] = [];
  const seen = new Set<string>();
  for (const candidateValue of source.agents.slice(0, MAX_CODEX_SUBAGENTS)) {
    const candidate = candidateValue && typeof candidateValue === 'object'
      ? candidateValue as DataRecord
      : null;
    const threadId = boundedSubagentId(candidate?.threadId);
    const status = normalizeCodexSubagentStatus(candidate?.status);
    if (!threadId || threadId === rootThreadId || !status || seen.has(threadId)) continue;
    seen.add(threadId);
    const parentThreadId = boundedSubagentId(candidate?.parentThreadId);
    const name = String(candidate?.name || '').trim().slice(0, MAX_CODEX_SUBAGENT_NAME_CHARS);
    agents.push({
      threadId,
      parentThreadId: parentThreadId && parentThreadId !== threadId ? parentThreadId : null,
      ...(name ? { name } : {}),
      status,
    });
  }
  return {
    version: 1,
    rootThreadId,
    revision: Number.isFinite(Number(source.revision))
      ? Math.max(0, Math.floor(Number(source.revision)))
      : 0,
    kind: source.kind === 'delta' ? 'delta' : 'snapshot',
    agents,
  };
}

function compactUpdateForLog(update: AcpUpdate): unknown {
  let serialized = '';
  try {
    serialized = JSON.stringify(update);
  } catch {
    return { sessionUpdate: String(update?.sessionUpdate || ''), truncated: true };
  }
  if (serialized.length <= MAX_ACP_UPDATE_LOG_VALUE_CHARS) return clone(update);
  return {
    sessionUpdate: String(update?.sessionUpdate || ''),
    toolCallId: String(update?.toolCallId || ''),
    messageId: String(update?.messageId || ''),
    truncated: true,
    originalChars: serialized.length,
  };
}

function appendContent(blocks: AcpContent[], content: unknown): void {
  if (!content || typeof content !== 'object') return;
  const next = clone(content) as AcpContent;
  const previous = blocks[blocks.length - 1];
  if (previous?.type === 'text' && next.type === 'text') {
    previous.text = `${previous.text || ''}${next.text || ''}`;
    return;
  }
  blocks.push(next);
}

function canMergeMessageIds(existing: unknown, incoming: unknown): boolean {
  return !existing || !incoming || existing === incoming;
}

function canMergeMessageChunks(
  provider: string,
  existing: AcpEntry | null | undefined,
  update: AcpUpdate,
): boolean {
  const existingId = String(existing?.messageId || '');
  const incomingId = String(update?.messageId || '');
  // A user Prompt and a later Steer are separate mutations even when the
  // optimistic Prompt has not received a provider id yet. The exact-content
  // reconciliation above owns that one missing-id case; adjacency must not.
  if (existing?.role === 'user') {
    return Boolean(existingId && incomingId && existingId === incomingId);
  }
  if (!canMergeMessageIds(existing?.messageId, String(update?.messageId || ''))) return false;
  const policy = acpSessionProviderPolicy(provider);
  return policy.messagePhase(existing) === policy.messagePhase(update);
}

interface ForkOrigin {
  sourceSessionId: string;
  userTurnCount: number;
  userPrefixHash: string;
}

interface ModelChange extends Omit<ForkOrigin, 'sourceSessionId'> {
  id: string;
  phase: 'pending' | 'applied';
  from: { id: string; name: string };
  to: { id: string; name: string };
}

type HistoryAnchor = { status: 'ready' | 'unavailable'; afterEntryId: string };

interface AutonomousBoundaryAnchor {
  userPrefixHash: string;
  beforeTextLength: number;
  beforeTextHash: string;
  afterTextPrefix: string;
  firstToolId?: string;
  firstEventKind?: 'text' | 'tool';
  turnId: string;
  trigger: string;
  turnStartedAt: number | null;
  turnCompletedAt: number | null;
  turnDurationMs: number | null;
  turnStopReason?: string;
}

interface GoalCompletionAnchor {
  userPrefixHash: string;
  goal: AgentGoal;
}

const MAX_AUTONOMOUS_BOUNDARIES = 64;

interface ReplayDetails {
  provider: string;
  sessionId: string;
  cwd: string;
  times: Map<string, { turnStartedAt: number; turnCompletedAt: number; turnDurationMs: number }>;
  edits: Map<string, AcpContent[]>;
  autonomousBoundaries: AutonomousBoundaryAnchor[];
}

function entryTextContent(entry: AcpEntry | null | undefined): string {
  if (!entry || !Array.isArray(entry.content)) return '';
  let text = '';
  for (const block of entry.content) {
    if (block?.type === 'text' && typeof block.text === 'string') text += block.text;
  }
  return text;
}

function splitContentAtOffset(content: AcpContent[], offset: number): { before: AcpContent[]; after: AcpContent[] } {
  const before: AcpContent[] = [];
  const after: AcpContent[] = [];
  let cursor = 0;
  let split = false;
  for (const block of content) {
    if (split) {
      after.push(clone(block));
      continue;
    }
    if (block?.type !== 'text' || typeof block.text !== 'string') {
      if (cursor < offset) before.push(clone(block));
      else {
        split = true;
        after.push(clone(block));
      }
      continue;
    }
    const len = block.text.length;
    if (cursor + len < offset) {
      before.push(clone(block));
      cursor += len;
    } else if (cursor + len === offset) {
      before.push(clone(block));
      cursor += len;
      split = true;
    } else {
      const cut = Math.max(0, offset - cursor);
      if (cut > 0) before.push({ ...clone(block), text: block.text.slice(0, cut) });
      if (cut < len) after.push({ ...clone(block), text: block.text.slice(cut) });
      cursor += len;
      split = true;
    }
  }
  return { before, after };
}

function normalizeAutonomousBoundaries(raw: unknown): AutonomousBoundaryAnchor[] {
  if (!Array.isArray(raw)) return [];
  const out: AutonomousBoundaryAnchor[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Partial<AutonomousBoundaryAnchor>;
    if (typeof record.userPrefixHash !== 'string'
      || typeof record.beforeTextLength !== 'number' || !Number.isSafeInteger(record.beforeTextLength) || record.beforeTextLength < 0
      || typeof record.beforeTextHash !== 'string'
      || typeof record.afterTextPrefix !== 'string'
      || typeof record.turnId !== 'string' || !record.turnId) continue;
    out.push({
      userPrefixHash: record.userPrefixHash,
      beforeTextLength: record.beforeTextLength,
      beforeTextHash: record.beforeTextHash,
      afterTextPrefix: record.afterTextPrefix.slice(0, 128),
      ...(typeof record.firstToolId === 'string' && record.firstToolId ? { firstToolId: record.firstToolId } : {}),
      ...(record.firstEventKind === 'text' || record.firstEventKind === 'tool' ? { firstEventKind: record.firstEventKind } : {}),
      turnId: record.turnId.slice(0, 512),
      trigger: typeof record.trigger === 'string' && record.trigger ? record.trigger.slice(0, 64) : 'background',
      turnStartedAt: typeof record.turnStartedAt === 'number' && Number.isFinite(record.turnStartedAt) ? record.turnStartedAt : null,
      turnCompletedAt: typeof record.turnCompletedAt === 'number' && Number.isFinite(record.turnCompletedAt) ? record.turnCompletedAt : null,
      turnDurationMs: typeof record.turnDurationMs === 'number' && Number.isFinite(record.turnDurationMs) ? record.turnDurationMs : null,
      ...(typeof record.turnStopReason === 'string' && record.turnStopReason ? { turnStopReason: record.turnStopReason } : {}),
    });
    if (out.length >= MAX_AUTONOMOUS_BOUNDARIES) break;
  }
  return out;
}

class AcpSessionState {
  private entryIds = new Set<string>();
  private trustedInputPrefixes: AcpEntry[][] = [];
  private preservedAutonomousBoundaries: AutonomousBoundaryAnchor[] = [];
  // Only live admissions own content-based echo matching; checkpoints cannot rearm it.
  private promptEchoBlocks = new WeakMap<AcpEntry, number>();
  private promptNoticeIds = new WeakMap<AcpEntry, string[]>();
  private retryUntilProgress: AcpEntry | null = null;
  // Live work only. Metadata, usage, reasoning and history replay can all advance revision.
  lastProgressAt = 0;
  provider: string;
  sessionId: string;
  cwd: string;
  maxUpdates: number;
  entries: AcpEntry[];
  updates: AcpUpdateLog[];
  toolEntries: Map<string, AcpEntry>;
  compactionEntries: Map<string, AcpEntry>;
  activePlanEntry: AcpEntry | null;
  plan: unknown;
  usage: unknown;
  availableCommands: unknown[];
  // A checkpoint can populate the menu, but cannot authorize a command.
  commandsAdvertised = false;
  currentModeId: string;
  configOptions: unknown[];
  title: string;
  updatedAt: string;
  promptSuggestion: AcpPromptSuggestion | null;
  goal: AgentGoal | null = null;
  goalVersion: string = randomUUID();
  goalProtocol: 'qwen-v2' | 'qwen-hook' | 'qoder' | null = null;
  localGoal: 'prompt' | 'command' | 'parked' | null = null;
  codexSubagents: CodexSubagents | null;
  nativeSubagent: NativeSubagentAssociation | null = null;
  truncated: boolean;
  sequence: number;
  revision: number;
  resetBeforeRevision: number;
  modelChanges: ModelChange[] = [];
  // Live feedback is deliberately absent from entries, update replay and checkpoints.
  notices: AcpNotice[] = [];
  private modelChangeAnchors = new Map<string, HistoryAnchor>();
  forkOrigin: ForkOrigin | null = null;
  forkOriginAnchor: HistoryAnchor | null = null;

  constructor(options: AcpSessionStateOptions = {}) {
    this.provider = String(options.provider || '');
    this.sessionId = String(options.sessionId || '');
    this.cwd = String(options.cwd || '');
    this.maxUpdates = Number.isFinite(options.maxUpdates)
      ? Math.max(1, Math.floor(Number(options.maxUpdates)))
      : MAX_ACP_UPDATES;
    // ACP history replay and live session/update notifications both reduce
    // into this one ordered entry stream. There is deliberately no synthetic
    // turn model here.
    this.entries = [];
    this.updates = [];
    this.toolEntries = new Map();
    this.compactionEntries = new Map();
    this.activePlanEntry = null;
    this.plan = null;
    this.usage = null;
    this.availableCommands = [];
    this.currentModeId = '';
    this.configOptions = [];
    this.title = '';
    this.updatedAt = '';
    this.promptSuggestion = null;
    this.codexSubagents = null;
    this.truncated = false;
    this.sequence = 0;
    this.revision = Number.isFinite(Number(options.revisionBase))
      ? Math.max(0, Math.floor(Number(options.revisionBase)))
      : 0;
    this.resetBeforeRevision = Number.isFinite(Number(options.resetBeforeRevision))
      ? Math.max(0, Math.floor(Number(options.resetBeforeRevision)))
      : 0;
  }

  setSessionId(sessionId: unknown): void {
    this.sessionId = String(sessionId || this.sessionId);
  }

  static fromCheckpoint(
    checkpoint: unknown,
    options: AcpSessionStateOptions = {},
  ): AcpSessionState | null {
    const source = checkpoint && typeof checkpoint === 'object'
      ? checkpoint as AcpCheckpoint
      : null;
    if (!source || source.version !== 1 || !Array.isArray(source.entries)) return null;
    const state = new AcpSessionState({
      provider: options.provider || source.provider,
      sessionId: options.sessionId || source.sessionId,
      cwd: options.cwd || source.cwd,
      maxUpdates: options.maxUpdates,
      revisionBase: source.revision,
      resetBeforeRevision: source.resetBeforeRevision,
    });
    state.entries = clone(source.entries) as AcpEntry[];
    state.toolEntries.clear();
    state.compactionEntries.clear();
    let maximumRevision = 0;
    for (const entry of state.entries) {
      maximumRevision = Math.max(maximumRevision, Number(entry?._revision || 0));
      if (entry?.type === 'question' && entry.status === 'pending') state.pendingQuestionEntries.set(String(entry.id), entry);
      if (entry?.type === 'tool' && entry.id) {
        if (entry.nativeTerminal) Object.assign(entry, acpNativeTerminalToolFields(entry.nativeTerminal, entry.content, entry.rawOutput));
        state.toolEntries.set(String(entry.id), entry);
      }
      if (entry?.type === 'compaction' && entry.id) state.compactionEntries.set(String(entry.compactionId || entry.id), entry);
    }
    state.revision = Math.max(state.revision, maximumRevision);
    state.sequence = Math.max(0, Math.floor(Number(source.sequence || 0)));
    // Older checkpoints could reuse a provider message id after a Steer/tool
    // split. Preserve both ordered segments, but invalidate old delta cursors.
    let repaired = false;
    for (const entry of state.entries) {
      const id = String(entry.id || '');
      if ((entry.type === 'message' || entry.type === 'thought') && state.entryIds.has(id)) {
        entry.id = state.uniqueMessageEntryId(id, String(entry.type));
        state.touchEntry(entry);
        repaired = true;
      }
      state.entryIds.add(String(entry.id));
    }
    if (repaired) state.resetBeforeRevision = state.revision;
    state.activePlanEntry = source.activePlanEntryId
      ? state.entries.find(entry => entry?.id === source.activePlanEntryId) || null
      : null;
    state.plan = clone(source.plan ?? state.activePlanEntry?.plan ?? null);
    state.usage = clone(source.usage ?? null);
    if (source.sessionId === state.sessionId && source.provider === state.provider) {
      state.availableCommands = Array.isArray(source.availableCommands) ? clone(source.availableCommands) : [];
    }
    state.currentModeId = String(source.currentModeId || '');
    state.configOptions = clone(source.configOptions || []) as unknown[];
    state.title = String(source.title || '');
    state.updatedAt = String(source.updatedAt || '');
    // A fork can inherit completed entries, but never the source's live goal.
    if (source.sessionId === state.sessionId && source.provider === state.provider) {
      if (source.localGoal) state.restoreGoalMetadata(source);
      else {
        state.goal = normalizeAgentGoal(source.goal);
        state.recordCompletedGoal(state.goal);
      }
    }
    state.codexSubagents = clone(source.codexSubagents ?? null) as CodexSubagents | null;
    state.nativeSubagent = clone(source.nativeSubagent ?? null);
    state.truncated = source.truncated === true;
    if (Array.isArray(source.trustedInputPrefixes)) {
      state.trustedInputPrefixes = clone(source.trustedInputPrefixes.filter(prefix =>
        Array.isArray(prefix) && prefix.every(entry => entry && entry.type === 'message'
          && entry.role === 'user' && Array.isArray(entry.content)),
      )) as AcpEntry[][];
    }
    state.preservedAutonomousBoundaries = normalizeAutonomousBoundaries(source.autonomousBoundaries);
    state.restoreForkOrigin(source.forkOrigin);
    state.restoreModelChanges(source.modelChanges);
    return state;
  }

  private boundaryUserTurns(): AcpEntry[] {
    const policy = acpSessionProviderPolicy(this.provider);
    const users = clone(this.entries.filter(entry => entry.type === 'message' && entry.role === 'user'));
    return policy.sanitizeEntries(users, this.entries, 0)
      .filter(entry => policy.transcriptTurnStart(entry) && !entry.internal);
  }

  private metadataInputs(): AcpEntry[] {
    const policy = acpSessionProviderPolicy(this.provider);
    const users = clone(this.entries.filter(entry => entry.type === 'message' && entry.role === 'user'));
    const visibleIds = new Set(policy.sanitizeEntries(users, this.entries, 0)
      .filter(entry => !entry.internal && (policy.transcriptTurnStart(entry)
        || entry._meta?.farming?.steer === true || entry._meta?.codex?.steer === true))
      .map(entry => entry.id));
    return this.entries.filter(entry => visibleIds.has(entry.id));
  }

  private boundaryPrefixHash(turns: AcpEntry[]): string {
    // Provider replays may regenerate entry/tool IDs. Verify the ordered user
    // prefix before rebinding the immutable boundary to this replay's IDs.
    return createHash('sha256').update(JSON.stringify(turns.map(entry => entry.content || []))).digest('hex');
  }

  restoreTrustedInputMetadata(checkpoint: unknown): void {
    const source = AcpSessionState.fromCheckpoint(checkpoint);
    if (!source || source.provider !== this.provider) return;
    // Provider presentation sanitizers may trim individual text blocks. Match
    // their selected input identities against raw content to retain envelope bytes.
    const inputs = (state: AcpSessionState) => {
      return state.metadataInputs();
    };
    const prefixes = source.trustedInputPrefixes.slice();
    const savedInputs = inputs(source);
    if (savedInputs.some(entry => entry._meta?.peerMessage || entry._meta?.farmingHandoff || composerDocumentFromContent(entry.content))) {
      prefixes.push(savedInputs);
    }
    const replayed = inputs(this);
    const entries = new Map(this.entries.map(entry => [entry.id, entry]));
    this.trustedInputPrefixes = [];
    // Keep unmatched authoritative prefixes independently of provider projection.
    // A failed replay must not erase the only evidence needed by a later replay.
    for (const prefix of prefixes) {
      // Retain only the evidence prefix through its last trusted input. Replay
      // IDs, revisions and later ordinary turns do not add provenance evidence.
      const lastTrusted = prefix.findLastIndex(entry =>
        normalizeAcpPeerMessage(entry._meta?.peerMessage)
        || normalizeAgentHandoffContext(entry._meta?.farmingHandoff) || composerDocumentFromContent(entry.content));
      if (lastTrusted < 0) continue;
      const saved: AcpEntry[] = prefix.slice(0, lastTrusted + 1).map(entry => {
        const peer = normalizeAcpPeerMessage(entry._meta?.peerMessage);
        const context = normalizeAgentHandoffContext(entry._meta?.farmingHandoff);
        return {
          type: 'message', role: 'user', content: clone(entry.content || []),
          ...((peer || context || entry._meta?.farming?.steer || entry._meta?.codex?.steer) ? { _meta: {
            ...((entry._meta?.farming?.steer || entry._meta?.codex?.steer) ? { farming: { steer: true } } : {}),
            ...(peer ? { peerMessage: peer } : {}),
            ...(context ? { farmingHandoff: context } : {}),
          } } : {}),
        };
      });
      let matched = 0;
      for (; matched < Math.min(saved.length, replayed.length); matched += 1) {
        const peer = normalizeAcpPeerMessage(saved[matched]._meta?.peerMessage);
        if (!sameAcpInputContent(saved[matched].content || [], replayed[matched].content || [])
          && !isAcpPeerPromptHistory(saved[matched].content || [], peer, replayed[matched].content || [])) break;
        const context = normalizeAgentHandoffContext(saved[matched]._meta?.farmingHandoff);
        const entry = entries.get(replayed[matched].id);
        if (entry && (context || peer || composerDocumentFromContent(saved[matched].content))) {
          entry._meta = { ...entry._meta, ...(context ? { farmingHandoff: context } : {}), ...(peer ? { peerMessage: peer } : {}) };
          if (peer || composerDocumentFromContent(saved[matched].content)) entry.content = clone(saved[matched].content);
          this.touchEntry(entry);
        }
      }
      if (matched < saved.length && !this.trustedInputPrefixes.some(prefix =>
        JSON.stringify(prefix) === JSON.stringify(saved))) {
        this.trustedInputPrefixes.push(clone(saved));
      }
    }
    const savedBoundaries = source.captureAutonomousBoundaries();
    if (savedBoundaries.length) this.restoreAutonomousBoundaries(savedBoundaries);
  }

  captureAutonomousBoundaries(goals?: GoalCompletionAnchor[]): AutonomousBoundaryAnchor[] {
    const captured: AutonomousBoundaryAnchor[] = [];
    const seenTurnIds = new Set<string>();
    let prefix = '';
    let assistantText = '';
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry.type === 'message' && entry.role === 'user') {
        const blocks = entry.content || [];
        const input = blocks.map(block => block.type === 'text' ? block.text : block);
        prefix = createHash('sha256').update(prefix).update(JSON.stringify(input)).digest('hex');
        assistantText = '';
        continue;
      }
      if (entry.type === 'message' && entry.role === 'assistant') {
        assistantText += entryTextContent(entry);
        continue;
      }
      // Reuse this pass over the ordered inputs for completion anchors.
      if (goals && entry.type === 'goal_completion') {
        const goal = normalizeAgentGoal(entry.goal);
        if (goal?.status === 'complete') goals.push({ userPrefixHash: prefix, goal });
      }
      if (entry.type !== 'autonomous_turn') continue;
      const turnId = String(entry.turnId || entry.id || '').trim();
      if (!turnId || seenTurnIds.has(turnId)) continue;
      // Only persist settled or post-boundary historical markers.
      let firstToolId: string | undefined;
      let firstEventKind: 'text' | 'tool' | undefined;
      let afterText = '';
      for (let j = i + 1; j < this.entries.length; j += 1) {
        const next = this.entries[j];
        if ((next.type === 'message' && next.role === 'user') || next.type === 'autonomous_turn') break;
        if (!firstToolId && next.type === 'tool' && typeof next.id === 'string' && next.id) {
          firstToolId = next.id;
          if (!firstEventKind) firstEventKind = 'tool';
        }
        if (next.type === 'message' && next.role === 'assistant') {
          const chunkText = entryTextContent(next);
          if (chunkText && !firstEventKind) firstEventKind = 'text';
          afterText += chunkText;
          if (afterText.length >= 128) break;
        }
      }
      if (!firstToolId && !afterText) continue;
      seenTurnIds.add(turnId);
      captured.push({
        userPrefixHash: prefix,
        beforeTextLength: assistantText.length,
        beforeTextHash: createHash('sha256').update(assistantText).digest('hex'),
        afterTextPrefix: afterText.slice(0, 128),
        ...(firstToolId ? { firstToolId } : {}),
        ...(firstEventKind ? { firstEventKind } : {}),
        turnId: turnId.slice(0, 512),
        trigger: typeof entry.trigger === 'string' && entry.trigger ? entry.trigger.slice(0, 64) : 'background',
        turnStartedAt: typeof entry.turnStartedAt === 'number' && Number.isFinite(entry.turnStartedAt) ? entry.turnStartedAt : null,
        turnCompletedAt: typeof entry.turnCompletedAt === 'number' && Number.isFinite(entry.turnCompletedAt) ? entry.turnCompletedAt : null,
        turnDurationMs: typeof entry.turnDurationMs === 'number' && Number.isFinite(entry.turnDurationMs) ? entry.turnDurationMs : null,
        ...(typeof entry.turnStopReason === 'string' && entry.turnStopReason ? { turnStopReason: entry.turnStopReason } : {}),
      });
    }
    for (const preserved of this.preservedAutonomousBoundaries) {
      if (!seenTurnIds.has(preserved.turnId)) {
        seenTurnIds.add(preserved.turnId);
        captured.push(clone(preserved));
      }
    }
    return captured.slice(-MAX_AUTONOMOUS_BOUNDARIES);
  }

  restoreAutonomousBoundaries(anchors: readonly AutonomousBoundaryAnchor[]): void {
    const normalized = normalizeAutonomousBoundaries(anchors);
    if (!normalized.length) return;
    const existingTurnIds = new Set(
      this.entries
        .filter(entry => entry.type === 'autonomous_turn')
        .map(entry => String(entry.turnId || '')),
    );
    const unmatched: AutonomousBoundaryAnchor[] = [];
    for (const anchor of normalized) {
      if (existingTurnIds.has(anchor.turnId)) continue;
      // Locate the exact user-turn segment matching anchor.userPrefixHash.
      let prefix = '';
      let segStart = 0;
      let segEnd = this.entries.length;
      let foundSegment = anchor.userPrefixHash === '';
      if (foundSegment) {
        const nextUser = this.entries.findIndex(entry => entry.type === 'message' && entry.role === 'user');
        segEnd = nextUser >= 0 ? nextUser : this.entries.length;
      } else {
        for (let i = 0; i < this.entries.length; i += 1) {
          const entry = this.entries[i];
          if (entry.type === 'message' && entry.role === 'user') {
            const blocks = entry.content || [];
            const input = blocks.map(block => block.type === 'text' ? block.text : block);
            prefix = createHash('sha256').update(prefix).update(JSON.stringify(input)).digest('hex');
            if (prefix === anchor.userPrefixHash) {
              segStart = i + 1;
              const nextUser = this.entries.findIndex((e, idx) => idx > i && e.type === 'message' && e.role === 'user');
              segEnd = nextUser >= 0 ? nextUser : this.entries.length;
              foundSegment = true;
              break;
            }
          }
        }
      }
      if (!foundSegment) {
        unmatched.push(clone(anchor));
        continue;
      }
      const makeEntry = (): AcpEntry => {
        const created: AcpEntry = {
          id: this.nextEntryId('autonomous'),
          type: 'autonomous_turn',
          turnId: anchor.turnId,
          trigger: anchor.trigger,
          turnStartedAt: anchor.turnStartedAt,
          turnCompletedAt: anchor.turnCompletedAt,
          turnDurationMs: anchor.turnDurationMs,
          ...(anchor.turnStopReason ? { turnStopReason: anchor.turnStopReason } : {}),
        };
        this.entryIds.add(String(created.id));
        this.touchEntry(created);
        return created;
      };
      const tryRestoreByTool = (): boolean => {
        if (!anchor.firstToolId) return false;
        const toolIdx = this.entries.findIndex((entry, idx) =>
          idx >= segStart && idx < segEnd && entry.type === 'tool' && String(entry.id || '') === anchor.firstToolId);
        if (toolIdx < 0) return false;
        const prev = toolIdx > segStart ? this.entries[toolIdx - 1] : null;
        if (prev?.type !== 'autonomous_turn') {
          this.entries.splice(toolIdx, 0, makeEntry());
          existingTurnIds.add(anchor.turnId);
        }
        return true;
      };
      const tryRestoreByText = (): boolean => {
        if (!anchor.afterTextPrefix && anchor.beforeTextLength <= 0) return false;
        const assistantEntries: Array<{ idx: number; text: string }> = [];
        let combinedText = '';
        for (let i = segStart; i < segEnd; i += 1) {
          const entry = this.entries[i];
          if (entry.type === 'message' && entry.role === 'assistant') {
            const text = entryTextContent(entry);
            assistantEntries.push({ idx: i, text });
            combinedText += text;
          }
        }
        const beforeSlice = combinedText.slice(0, anchor.beforeTextLength);
        const afterSlice = combinedText.slice(anchor.beforeTextLength);
        const hashMatches = beforeSlice.length === anchor.beforeTextLength
          && createHash('sha256').update(beforeSlice).digest('hex') === anchor.beforeTextHash;
        const afterMatches = !anchor.afterTextPrefix || afterSlice.startsWith(anchor.afterTextPrefix);
        if (!hashMatches || !afterMatches || afterSlice.length === 0) return false;
        let offset = 0;
        for (const item of assistantEntries) {
          const nextOffset = offset + item.text.length;
          if (anchor.beforeTextLength === offset) {
            const prev = item.idx > segStart ? this.entries[item.idx - 1] : null;
            if (prev?.type !== 'autonomous_turn') {
              this.entries.splice(item.idx, 0, makeEntry());
              existingTurnIds.add(anchor.turnId);
            }
            return true;
          }
          if (anchor.beforeTextLength > offset && anchor.beforeTextLength < nextOffset) {
            const target = this.entries[item.idx];
            const localOffset = anchor.beforeTextLength - offset;
            const { before, after } = splitContentAtOffset(target.content || [], localOffset);
            target.content = before;
            this.touchEntry(target);
            const splitAfter: AcpEntry = {
              ...clone(target),
              id: this.uniqueMessageEntryId(String(target.messageId || ''), 'message'),
              content: after,
            };
            this.entryIds.add(String(splitAfter.id));
            this.touchEntry(splitAfter);
            this.entries.splice(item.idx + 1, 0, makeEntry(), splitAfter);
            existingTurnIds.add(anchor.turnId);
            return true;
          }
          offset = nextOffset;
        }
        return false;
      };
      const restored = anchor.firstEventKind === 'text'
        ? (tryRestoreByText() || tryRestoreByTool())
        : (tryRestoreByTool() || tryRestoreByText());
      if (!restored) unmatched.push(clone(anchor));
    }
    this.preservedAutonomousBoundaries = unmatched.slice(-MAX_AUTONOMOUS_BOUNDARIES);
  }

  captureForkOrigin(sourceSessionId: string): void {
    const turns = this.boundaryUserTurns();
    this.restoreForkOrigin({
      sourceSessionId,
      userTurnCount: turns.length,
      userPrefixHash: this.boundaryPrefixHash(turns),
    });
  }

  restoreForkOrigin(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const origin = value as Partial<ForkOrigin>;
    if (typeof origin.sourceSessionId !== 'string' || !origin.sourceSessionId
      || !Number.isSafeInteger(origin.userTurnCount) || Number(origin.userTurnCount) < 0
      || typeof origin.userPrefixHash !== 'string') return;
    this.forkOrigin = {
      sourceSessionId: origin.sourceSessionId,
      userTurnCount: Number(origin.userTurnCount),
      userPrefixHash: origin.userPrefixHash,
    };
    this.forkOriginAnchor = this.resolveHistoryAnchor(this.forkOrigin);
  }

  private resolveHistoryAnchor(boundary: Pick<ForkOrigin, 'userTurnCount' | 'userPrefixHash'>): HistoryAnchor {
    const turns = this.boundaryUserTurns();
    const count = boundary.userTurnCount;
    const verified = turns.length >= count
      && this.boundaryPrefixHash(turns.slice(0, count)) === boundary.userPrefixHash;
    return {
      status: verified ? 'ready' : 'unavailable',
      afterEntryId: verified && count > 0 ? String(turns[count - 1].id || '') : '',
    };
  }

  recordModelChange(from: ModelChange['from'], to: ModelChange['to']): boolean {
    if (!from.id || !to.id || from.id === to.id) return false;
    const turns = this.boundaryUserTurns();
    // Before the first input this is initial model selection, not history.
    if (turns.length === 0) return false;
    const prefix = this.boundaryPrefixHash(turns);
    const pending = this.modelChanges.at(-1);
    if (pending?.phase === 'pending') {
      pending.to = clone(to);
      if (pending.from.id === to.id) {
        this.modelChanges.pop();
        this.modelChangeAnchors.delete(pending.id);
      }
      this.revision += 1;
      return true;
    }
    const change: ModelChange = {
      id: this.nextEntryId('model-change'), phase: 'pending', from: clone(from), to: clone(to),
      userTurnCount: turns.length, userPrefixHash: prefix,
    };
    this.modelChanges.push(change);
    this.modelChangeAnchors.set(change.id, this.resolveHistoryAnchor(change));
    this.revision += 1;
    return true;
  }

  restoreModelChanges(value: unknown): void {
    if (!Array.isArray(value)) return;
    this.modelChanges = [];
    this.modelChangeAnchors.clear();
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const change = item as Partial<ModelChange>;
      if (typeof change.id !== 'string' || !change.id || this.modelChangeAnchors.has(change.id)
        || typeof change.from?.id !== 'string' || typeof change.from.name !== 'string'
        || typeof change.to?.id !== 'string' || typeof change.to.name !== 'string'
        || !Number.isSafeInteger(change.userTurnCount) || Number(change.userTurnCount) < 0
        || typeof change.userPrefixHash !== 'string') continue;
      const restored = clone(change) as ModelChange;
      const anchor = this.resolveHistoryAnchor(restored);
      // Older checkpoints did not distinguish pending choices from history.
      // Preserve their unavailable historical boundaries; infer pending only
      // when the complete prefix proves that no subsequent input was admitted.
      restored.phase = change.phase === 'pending' || change.phase === 'applied'
        ? change.phase
        : anchor.status === 'ready' && restored.userTurnCount === this.boundaryUserTurns().length
          ? 'pending' : 'applied';
      this.modelChanges.push(restored);
      this.modelChangeAnchors.set(restored.id, anchor);
      this.entryIds.add(restored.id);
    }
  }

  private modelChangesSnapshot() {
    if (this.modelChanges.length === 0) return [];
    return this.modelChanges.filter(change => change.userTurnCount > 0 && change.phase === 'applied').map(change => ({
      id: change.id, from: clone(change.from), to: clone(change.to),
      ...this.modelChangeAnchors.get(change.id),
    }));
  }

  private forkOriginSnapshot() {
    return this.forkOrigin && this.forkOriginAnchor
      ? { sourceSessionId: this.forkOrigin.sourceSessionId, ...this.forkOriginAnchor }
      : null;
  }

  nextEntryId(prefix: string): string {
    let id: string;
    do { id = `${prefix}-${++this.sequence}`; } while (this.entryIds.has(id));
    return id;
  }

  private uniqueMessageEntryId(messageId: string, type: string): string {
    if (messageId && !this.entryIds.has(messageId)) return messageId;
    let id: string;
    do { id = this.nextEntryId(type); } while (this.entryIds.has(id));
    return id;
  }

  readonly pendingQuestionEntries = new Map<string, AcpEntry>();

  pushEntry(entry: AcpEntry): AcpEntry {
    const pending = this.modelChanges.at(-1);
    const previousTurnCount = pending?.phase === 'pending' ? this.boundaryUserTurns().length : -1;
    if (entry.type === 'question' && entry.status === 'pending') this.pendingQuestionEntries.set(String(entry.id), entry);
    this.entryIds.add(String(entry.id));
    this.touchEntry(entry);
    this.entries.push(entry);
    if (pending?.phase === 'pending' && this.boundaryUserTurns().length > previousTurnCount) {
      pending.phase = 'applied';
    }
    return entry;
  }

  touchEntry(entry: AcpEntry | null | undefined): number {
    if (!entry) return this.revision;
    entry._revision = ++this.revision;
    return this.revision;
  }

  touchCurrentTurn(): number {
    const entry = this.entries[this.entries.length - 1];
    if (entry) this.touchEntry(entry);
    else this.revision += 1;
    return this.revision;
  }

  setPromptSuggestion(suggestion: AcpPromptSuggestion): boolean {
    if (
      this.promptSuggestion?.promptId === suggestion.promptId
      && this.promptSuggestion.text === suggestion.text
    ) {
      return false;
    }
    this.promptSuggestion = clone(suggestion);
    this.revision += 1;
    return true;
  }

  beginPrompt(prompt: unknown, handoffContext: AgentHandoffContext | null = null, peerMessage?: AcpPeerMessage, composerRequestId?: string): AcpEntry {
    const content = Array.isArray(prompt)
      ? clone(prompt)
      : [{ type: 'text', text: String(prompt || '') }];
    this.promptSuggestion = null;
    this.activePlanEntry = null;
    this.plan = null;
    const startedAt = Date.now();
    const entry = this.pushEntry({
      id: this.nextEntryId('user'),
      type: 'message',
      role: 'user',
      messageId: '',
      optimistic: true,
      content,
      ...((handoffContext || peerMessage || composerRequestId) ? { _meta: {
        ...(composerRequestId ? { composerRequestId } : {}),
        ...(handoffContext ? { farmingHandoff: clone(handoffContext) } : {}),
        ...(peerMessage ? { peerMessage: clone(peerMessage) } : {}),
      } } : {}),
      turnStartedAt: startedAt,
      turnCompletedAt: null,
      turnDurationMs: null,
    });
    this.promptEchoBlocks.set(entry, 0);
    if (!peerMessage) this.promptNoticeIds.set(entry, this.notices.map(notice => notice.id));
    return entry;
  }

  beginAutonomousTurn(
    turnId: string,
    trigger: string = 'background',
    options: { insertBeforeEntry?: AcpEntry | null; startedAt?: number } = {},
  ): AcpEntry {
    this.promptSuggestion = null;
    this.activePlanEntry = null;
    this.plan = null;
    const startedAt = Number.isFinite(Number(options.startedAt)) ? Number(options.startedAt) : Date.now();
    const entry: AcpEntry = {
      id: this.nextEntryId('autonomous'),
      type: 'autonomous_turn',
      turnId: String(turnId || ''),
      trigger: String(trigger || 'background'),
      turnStartedAt: startedAt,
      turnCompletedAt: null,
      turnDurationMs: null,
    };
    const anchorTarget = options.insertBeforeEntry;
    const anchorIndex = anchorTarget ? this.entries.lastIndexOf(anchorTarget) : -1;
    // When a newly appended wake chunk/tool triggered this autonomous turn,
    // place the boundary directly before it so the waking item belongs to the new turn.
    if (anchorIndex >= 0 && anchorIndex === this.entries.length - 1) {
      this.entryIds.add(String(entry.id));
      this.touchEntry(entry);
      this.entries.splice(anchorIndex, 0, entry);
      this.touchEntry(this.entries[anchorIndex + 1]);
      return entry;
    }
    return this.pushEntry(entry);
  }

  recordAcceptedSteer(prompt: unknown, options: AcceptedSteerOptions = {}): boolean {
    const messageId = String(options.messageId || '');
    if (!messageId) return false;
    if (!options.peerMessage) this.dismissNotices(options.noticeIds || []);
    const existing = this.entries.find(entry => (
      entry?.type === 'message'
      && entry.role === 'user'
      && entry.messageId === messageId
    ));
    if (existing?.optimistic) return false;
    const content = Array.isArray(prompt)
      ? clone(prompt)
      : [{ type: 'text', text: String(prompt || '') }];
    const entry = {
      id: existing?.id || messageId,
      type: 'message',
      role: 'user',
      messageId,
      optimistic: true,
      content,
      createdAt: Date.now(),
      _meta: {
        ...(options.peerMessage ? { peerMessage: clone(options.peerMessage) } : {}),
        ...(options.composerRequestId ? { composerRequestId: options.composerRequestId } : {}),
        farming: {
          steer: true,
          turnId: String(options.turnId || ''),
        },
      },
    };
    // A provider echo can precede acceptance. Promote that exact identity in
    // place so the admitted body/source and timestamp have one durable owner.
    if (existing) {
      Object.assign(existing, entry);
      this.touchEntry(existing);
      return true;
    }
    this.touchEntry(entry);
    const insertionIndex = Number.isFinite(Number(options.insertionIndex))
      ? Math.max(0, Math.min(this.entries.length, Math.floor(Number(options.insertionIndex))))
      : this.entries.length;
    this.entryIds.add(String(entry.id));
    this.entries.splice(insertionIndex, 0, entry);
    return true;
  }

  completePrompt(stopReason = 'end_turn', independent?: ReadonlyMap<string, AcpEntry>): void {
    this.retryUntilProgress = null;
    const interrupted = ['cancelled', 'canceled', 'stopped', 'error', 'failed', 'cancel_error'].includes(stopReason);
    const policy = acpSessionProviderPolicy(this.provider);
    const start = this.entries.findLastIndex(entry => policy.transcriptTurnStart(entry));
    for (const entry of this.entries.slice(Math.max(0, start))) {
      if (entry.type === 'status' && entry.status === 'in_progress') {
        entry.status = interrupted ? 'cancelled' : 'completed';
        this.touchEntry(entry);
      }
    }
    if (interrupted) {
      for (const entry of this.entries.slice(Math.max(0, start))) {
        if ((entry.type === 'tool' || entry.type === 'compaction')
          && entry._meta?.farming?.nativeSubagent !== true && !independent?.has(String(entry.id))
          && ['pending', 'in_progress'].includes(String(entry.status))) {
          entry.status = ['error', 'failed', 'cancel_error'].includes(stopReason) ? 'failed' : 'cancelled';
          if (entry._meta?.contextCompaction) entry.title = 'Context compaction interrupted';
          this.touchEntry(entry);
        }
      }
    } else {
      this.completeContextCompactionTool();
    }
    this.activePlanEntry = null;
    this.plan = null;
    // Runtime completion changes the visible state of the last turn. Touch the
    // existing entry so delta readers can refresh that turn without inventing
    // a protocol entry boundary.
    const userEntry = this.entries[start];
    if (userEntry && userEntry.type === 'message' && userEntry.role === 'user') {
      if (!interrupted) this.confirmPromptInput(userEntry);
      this.promptNoticeIds.delete(userEntry);
    }
    if (userEntry && !userEntry.turnCompletedAt) {
      userEntry.turnStopReason = stopReason;
      userEntry.turnCompletedAt = Date.now();
      const startedAt = Number(userEntry.turnStartedAt);
      const completedAt = Number(userEntry.turnCompletedAt);
      userEntry.turnDurationMs = Number.isFinite(startedAt) && Number.isFinite(completedAt)
        ? Math.max(0, completedAt - startedAt)
        : null;
      this.touchEntry(userEntry);
    } else {
      this.touchCurrentTurn();
    }
  }

  recordError(message: unknown, kind: unknown = 'unknown'): AcpEntry | null {
    const text = String(message || '').trim();
    if (!text) return null;
    return this.pushEntry({
      id: this.nextEntryId('error'),
      type: 'error',
      message: text,
      kind: String(kind || 'unknown'),
      status: 'failed',
    });
  }

  finishHistoryReplay(): void {
    // History replay uses the same reducer as live updates; nothing to close.
  }

  apply(notification: AcpNotification | null | undefined, options: AcpApplyOptions = {}): boolean {
    if (!notification || notification.sessionId !== this.sessionId) return false;
    const rawUpdate = notification.update as AcpUpdate;
    if (!rawUpdate || typeof rawUpdate !== 'object') return false;
    const update = acpSessionProviderPolicy(this.provider).normalizeUpdate(rawUpdate);
    if (update.sessionUpdate === 'notice') {
      if (typeof update.title !== 'string' || !update.title.length || typeof update.severity !== 'string') return false;
      const description = typeof update.description === 'string' ? update.description : undefined;
      const nextMeta = update._meta && typeof update._meta === 'object' && !Array.isArray(update._meta)
        ? clone(update._meta) : undefined;
      const metaKey = nextMeta === undefined ? '' : JSON.stringify(nextMeta);
      this.notices = this.notices.filter(existing => !(
        existing.severity === update.severity
        && existing.title === update.title
        && existing.description === description
        && (existing._meta === undefined ? '' : JSON.stringify(existing._meta)) === metaKey
      ));
      this.notices.push({
        id: randomUUID(),
        severity: update.severity,
        title: update.title,
        ...(description !== undefined ? { description } : {}),
        ...(nextMeta !== undefined ? { _meta: nextMeta } : {}),
      });
      // Bound ephemeral feedback without truncating the conversation or its history.
      if (this.notices.length > 64) this.notices.shift();
      this.revision += 1;
      return true;
    }
    this.updates.push({
      sequence: this.updates.length + 1,
      at: new Date().toISOString(),
      update: compactUpdateForLog(update),
    });
    if (this.updates.length > this.maxUpdates) {
      this.updates.splice(0, this.updates.length - this.maxUpdates);
      this.truncated = true;
    }

    const kind = update.sessionUpdate;
    if (this.retryUntilProgress && (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk' || kind === 'tool_call')) {
      this.retryUntilProgress.status = 'completed';
      this.touchEntry(this.retryUntilProgress);
      this.retryUntilProgress = null;
    }
    const receivedAt = options.receivedAt === null
      ? null
      : Number.isFinite(Number(options.receivedAt)) && Number(options.receivedAt) > 0
        ? Number(options.receivedAt)
        : Date.now();
    if (kind === 'session_message' || kind === 'session_message_chunk') {
      this.applySessionMessage(update, kind === 'session_message_chunk');
    } else if (kind === 'user_message_chunk' || kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      this.applyMessageChunk(update, kind);
      if (receivedAt !== null && kind === 'agent_message_chunk' && update.content
        && (update.content.type !== 'text' || String(update.content.text || '').trim())) {
        this.lastProgressAt = Math.max(this.lastProgressAt, receivedAt);
      }
    } else if (kind === 'tool_call') {
      this.applyToolCall(update, false, receivedAt);
    } else if (kind === 'tool_call_update') {
      this.applyToolCall(update, true, receivedAt);
    } else if (kind === 'plan') {
      this.applyPlan({ type: 'items', entries: clone(update.entries || []) });
    } else if (kind === 'context_compaction' || kind === 'context_compaction_update'
      || kind === 'compaction_update' || kind === 'compaction_summary_chunk') {
      this.applyCompaction(update);
    } else if (kind === 'status_update') {
      this.applyStatus(update);
    } else if (kind === 'usage_update') {
      this.usage = clone(update);
    } else if (kind === 'available_commands_update') {
      this.commandsAdvertised = Array.isArray(update.availableCommands);
      this.availableCommands = Array.isArray(update.availableCommands) ? clone(update.availableCommands) : [];
    } else if (kind === 'current_mode_update') {
      this.currentModeId = String(update.currentModeId || '');
    } else if (kind === 'config_option_update') {
      this.configOptions = clone(update.configOptions || []) as unknown[];
    } else if (kind === 'session_info_update') {
      let metadataChanged = false;
      if (update._meta && Object.prototype.hasOwnProperty.call(update._meta, 'goal')) {
        const goal = normalizeAgentGoal(update._meta.goal);
        // Invalid extension payloads cannot erase the last authoritative value.
        if (goal || (update._meta.goal === null && !this.localGoal)) {
          metadataChanged = Boolean(this.localGoal) || JSON.stringify(goal) !== JSON.stringify(this.goal);
          if (this.localGoal || (metadataChanged && (!sameAgentGoal(this.goal, goal) || this.goal?.status !== goal?.status
            || this.goal?.revision !== goal?.revision))) {
            this.goalVersion = randomUUID();
          }
          this.localGoal = null;
          this.goal = goal;
          this.recordCompletedGoal(goal);
        }
      }
      if (Object.prototype.hasOwnProperty.call(update, 'title')) {
        const title = String(update.title || '');
        metadataChanged = metadataChanged || title !== this.title;
        this.title = title;
      }
      if (Object.prototype.hasOwnProperty.call(update, 'updatedAt')) {
        const updatedAt = String(update.updatedAt || '');
        metadataChanged = metadataChanged || updatedAt !== this.updatedAt;
        this.updatedAt = updatedAt;
      }
      const subagentsChanged = this.applyCodexSubagentUpdate(update?._meta?.codex?.subagents);
      if (metadataChanged && !subagentsChanged) this.revision += 1;
    }
    return true;
  }

  dismissNotice(id: string): boolean {
    return this.dismissNotices([id]);
  }

  dismissNotices(ids: readonly string[]): boolean {
    if (!ids.length) return false;
    const selected = new Set(ids);
    const remaining = this.notices.filter(notice => !selected.has(notice.id));
    if (remaining.length === this.notices.length) return false;
    this.notices = remaining;
    this.revision += 1;
    return true;
  }

  confirmPromptInput(entry: AcpEntry): boolean {
    const ids = this.promptNoticeIds.get(entry);
    if (!ids) return false;
    this.promptNoticeIds.delete(entry);
    return this.dismissNotices(ids);
  }

  // Only explicit Host operations may claim a local Goal. Provider metadata
  // cannot grant controls, and a replayed empty native slot is not a local clear.
  setLocalGoal(owner: 'prompt' | 'command' | 'parked', goal: AgentGoal | null): void {
    this.goal = goal;
    this.localGoal = goal ? owner : null;
    this.goalVersion = randomUUID();
    this.revision++;
    this.recordCompletedGoal(goal);
  }

  restoreGoalMetadata(checkpoint: unknown): void {
    if (!checkpoint || typeof checkpoint !== 'object') return;
    const saved = checkpoint as DataRecord;
    if (saved.sessionId !== this.sessionId || saved.provider !== this.provider) return;
    if (Array.isArray(saved.goalCompletions)) this.restoreGoalCompletions(saved.goalCompletions);
    if (this.goal || (saved.localGoal !== 'prompt' && saved.localGoal !== 'command' && saved.localGoal !== 'parked')) return;
    const goal = normalizeAgentGoal(saved.goal);
    if (!goal) return;
    this.setLocalGoal(saved.localGoal, { ...goal, status: goal.status === 'complete' ? 'complete' : 'paused' });
  }

  private restoreGoalCompletions(records: unknown[]) {
    // Bind to a replayed user-input prefix, never to an arbitrary latest turn.
    const ends = new Map<string, number>();
    let prefix = '';
    this.visitReplayDetails((entry, key, index) => {
      if (entry.type !== 'message') return;
      ends.set(prefix, index);
      prefix = key;
    });
    ends.set(prefix, this.entries.length);
    const existing = this.entries.filter(entry => entry.type === 'goal_completion').map(entry => normalizeAgentGoal(entry.goal));
    // Insert from the end to preserve the replay indexes and completion order.
    for (const record of records.slice().reverse()) {
      if (!record || typeof record !== 'object') continue;
      const { goal: value, userPrefixHash } = record as DataRecord;
      const index = typeof userPrefixHash === 'string' ? ends.get(userPrefixHash) : undefined;
      if (index === undefined) continue;
      const goal = normalizeAgentGoal(value);
      if (goal?.status !== 'complete' || existing.some(item => sameAgentGoal(item, goal))) continue;
      const entry = { id: this.nextEntryId('goal'), type: 'goal_completion', goal };
      this.entryIds.add(entry.id);
      this.touchEntry(entry);
      this.entries.splice(index, 0, entry);
      existing.push(goal);
    }
  }

  private recordCompletedGoal(goal: AgentGoal | null): void {
    if (goal?.status !== 'complete') return;
    // Provider metadata can repeat after reconnect or report final usage later.
    // Update the same durable record without moving it to a later Turn.
    const existing = this.entries.findLast(entry => entry.type === 'goal_completion'
      && sameAgentGoal(normalizeAgentGoal(entry.goal), goal));
    if (existing) {
      if (JSON.stringify(existing.goal) !== JSON.stringify(goal)) {
        existing.goal = clone(goal);
        this.touchEntry(existing);
      }
    } else {
      this.pushEntry({ id: this.nextEntryId('goal'), type: 'goal_completion', goal: clone(goal) });
    }
  }

  applyCodexSubagentUpdate(raw: unknown): boolean {
    const update = normalizeCodexSubagentUpdate(raw, this.sessionId);
    if (!update) return false;
    const agentsById = update.kind === 'delta' && this.codexSubagents?.rootThreadId === update.rootThreadId
      ? new Map(this.codexSubagents.agents.map(agent => [agent.threadId, agent]))
      : new Map();
    for (const agent of update.agents) agentsById.set(agent.threadId, agent);
    this.codexSubagents = {
      version: 1,
      rootThreadId: update.rootThreadId,
      revision: update.revision,
      agents: [...agentsById.values()].slice(0, MAX_CODEX_SUBAGENTS),
    };
    // Session metadata changes are visible transcript state even when no
    // message/tool entry changed. Advance the reducer revision so the existing
    // revision-driven transcript read reconciles this snapshot without polling.
    this.revision += 1;
    return true;
  }

  applyMessageChunk(update: AcpUpdate, kind: unknown): void {
    const providerPolicy = acpSessionProviderPolicy(this.provider);
    const role = kind === 'user_message_chunk' ? 'user' : 'assistant';
    const type = kind === 'agent_thought_chunk' ? 'thought' : 'message';
    const messageId = String(update.messageId || '');
    const last = this.entries[this.entries.length - 1];

    const compactionMeta = update?._meta?.context_compaction;
    if (kind === 'agent_message_chunk' && (providerPolicy.contextCompactionText([update.content]) || compactionMeta)) {
      if (!this.completeContextCompactionTool(compactionMeta?.summary || '')) {
        this.applyCompaction({
          compactionId: compactionMeta?.id || messageId,
          status: compactionMeta?.status || 'completed',
          summary: compactionMeta?.summary || '',
        });
      }
      return;
    }

    if (providerPolicy.isMirroredUserMessage(last, update, role, type)) {
      if (last) this.confirmPromptInput(last);
      this.touchEntry(last);
      return;
    }

    // Admission and complete input snapshots own the entire body. Echoes can
    // split it at arbitrary boundaries, including after intervening output.
    // Match that authoritative identity rather than comparing chunk contents.
    const snapshot = role === 'user' && messageId && this.entries.find(entry =>
      entry.type === 'message' && entry.role === 'user' && entry.messageId === messageId
      && (entry.optimistic || entry._meta?.farming?.messageRole === 'user'));
    if (snapshot) {
      this.confirmPromptInput(snapshot);
      this.touchEntry(snapshot);
      return;
    }

    // First echoes may follow tools, thoughts or Steer. Only the latest ordinary
    // user input may claim them, in wire-block order and once per live admission.
    const latestUser = role === 'user' && update._meta?.farming?.steer !== true && update._meta?.codex?.steer !== true
      ? this.entries.findLast(entry => entry.type === 'message' && entry.role === 'user'
        && entry._meta?.farming?.steer !== true && entry._meta?.codex?.steer !== true)
      : undefined;
    const cursor = latestUser && this.promptEchoBlocks.get(latestUser);
    if (latestUser?.optimistic === true && !latestUser.messageId
      && latestUser.turnStartedAt != null && latestUser.turnCompletedAt == null && cursor != null) {
      const remaining = acpPeerPrompt(latestUser.content || [], latestUser._meta?.peerMessage).slice(cursor);
      const exactBlock = remaining.length > 0 && update.content && sameAcpInputContent([remaining[0]], [update.content]);
      const joinedText = remaining.length > 1 && update.content?.type === 'text'
        && remaining.every(block => block.type === 'text')
        && ['', '\n', '\n\n'].some(separator => remaining.map(block => block.text).join(separator) === update.content?.text);
      const transformed = cursor === 0 && remaining.length === 1 && providerPolicy.isTransformedPromptEcho(latestUser, update);
      if (exactBlock || joinedText || transformed) {
        this.confirmPromptInput(latestUser);
        this.promptEchoBlocks.set(latestUser, cursor + (exactBlock ? 1 : remaining.length));
        latestUser.messageId = messageId;
        this.touchEntry(latestUser);
        return;
      }
    }

    if (
      last?.type === type
      && last.role === role
      && canMergeMessageChunks(this.provider, last, update)
    ) {
      const mirroredAssistantMessage = providerPolicy.isMirroredAssistantMessage(last, update, role, type);
      if (!last.messageId) last.messageId = messageId;
      if (!last._meta && update._meta) last._meta = clone(update._meta);
      if (mirroredAssistantMessage) {
        this.touchEntry(last);
        return;
      }
      appendContent(last.content as AcpContent[], update.content);
      this.touchEntry(last);
      return;
    }

    if (role === 'user') this.activePlanEntry = null;
    this.pushEntry({
      id: this.uniqueMessageEntryId(messageId, type),
      type,
      role,
      messageId,
      content: [],
      ...(update._meta ? { _meta: clone(update._meta) } : {}),
    });
    appendContent(this.entries[this.entries.length - 1].content as AcpContent[], update.content);
  }

  applySessionMessage(update: DataRecord, chunk: boolean): void {
    const messageId = update.messageId;
    if (typeof messageId !== 'string' || !messageId.trim() || messageId.length > 512) throw new Error('Invalid inter-session message identity');
    const isBlock = (value: unknown): value is AcpContent => value !== null && typeof value === 'object'
      && !Array.isArray(value) && typeof (value as AcpContent).type === 'string';
    if (chunk ? !isBlock(update.content) : 'content' in update && update.content !== null
      && (!Array.isArray(update.content) || !update.content.every(isBlock))) {
      throw new Error('Invalid inter-session message content');
    }
    const peer = normalizeAcpPeerMessage((update._meta as DataRecord | undefined)?.peerMessage);
    const inputSnapshot = !chunk && (update._meta as AcpMeta | undefined)?.farming?.messageRole === 'user';
    let entry = this.entries.find(candidate => candidate.type === 'message'
      && (candidate.sessionMessage === true || (inputSnapshot && candidate.role === 'user'))
      && candidate.messageId === messageId);
    // A complete provider echo can arrive after tool output. Reconcile only an
    // unbound optimistic input; equal text with another native ID is a new message.
    if (!entry && inputSnapshot) entry = this.entries.find(candidate => candidate.type === 'message'
      && candidate.role === 'user' && candidate.optimistic && !candidate.messageId
      && candidate.turnCompletedAt == null
      && (Array.isArray(update.content) && sameAcpInputContent(candidate.content || [], update.content)
        || isAcpPeerPromptHistory(candidate.content || [], normalizeAcpPeerMessage(candidate._meta?.peerMessage),
          Array.isArray(update.content) ? update.content : [])));
    if (entry && inputSnapshot) {
      entry.messageId = messageId;
      // Keep the admitted body and trusted source when the provider echoes its envelope.
      if (entry.optimistic) { this.touchEntry(entry); return; }
    }
    const activeInput = inputSnapshot && this.entries.findLast(candidate => candidate.type === 'message'
      && candidate.role === 'user' && candidate.turnStartedAt != null && candidate.turnCompletedAt == null);
    if (!entry) entry = this.pushEntry({
      ...(activeInput ? { _meta: { farming: { steer: true } } } : {}),
      id: this.uniqueMessageEntryId(`session-message:${messageId}`, 'message'),
      type: 'message', role: peer || inputSnapshot ? 'user' : 'assistant', messageId, sessionMessage: true, content: [],
    });
    for (const key of ['senderSessionId', 'recipientSessionId']) {
      if (typeof update[key] === 'string') entry[key] = update[key];
    }
    if (peer) entry.role = 'user';
    if ('_meta' in update) {
      // A title change or repeated delivery cannot rewrite an existing message's source.
      const existingSource = normalizeAcpPeerMessage(entry._meta?.peerMessage);
      let source = existingSource || peer;
      // Native history can supply a receipt time absent from the live event.
      // Enrich only an exact replay from the same source; keep identity and name frozen.
      if (!chunk && existingSource && !existingSource.timestamp && peer?.timestamp
        && Number.isFinite(Date.parse(peer.timestamp))
        && existingSource.senderAddress === peer.senderAddress
        && existingSource.senderSessionId === peer.senderSessionId
        && existingSource.senderTaskId === peer.senderTaskId) {
        source = { ...existingSource, timestamp: peer.timestamp };
      }
      const metadata = clone(update._meta) as AcpMeta;
      entry._meta = inputSnapshot
        ? { ...metadata, farming: { ...entry._meta?.farming, ...metadata?.farming } }
        : metadata;
      if (source) entry._meta = { ...entry._meta, peerMessage: source };
    }
    if (chunk) appendContent(entry.content as AcpContent[], clone(update.content) as AcpContent);
    else if ('content' in update) {
      entry.content = clone(update.content ?? []) as AcpContent[];
    }
    this.touchEntry(entry);
  }

  applyToolCall(update: AcpUpdate, isPatch: boolean, receivedAt: number | null): void {
    const id = String(update.toolCallId || '');
    if (!id) return;
    let entry = this.toolEntries.get(id);
    const previousStatus = entry?.status;
    const previousContent = entry?.content;
    const previousOutput = entry?.rawOutput;
    if (!entry) {
      entry = this.pushEntry({
        id,
        type: 'tool',
        title: '',
        kind: 'other',
        status: 'pending',
        content: [],
      });
      this.toolEntries.set(id, entry);
    }
    if (entry.status === 'cancelled') return;
    const review = acpSessionProviderPolicy(this.provider).toolReviewDetail?.(update._meta);
    if (review) entry.toolReviewDetail = review;
    const terminal = applyAcpNativeTerminal(entry.nativeTerminal, update._meta, acpSessionProviderPolicy(this.provider).terminalOutputReplaces);
    if (terminal) entry.nativeTerminal = terminal;
    for (const field of ['name', 'title', 'kind', 'status', 'locations', 'rawInput']) {
      if (!isPatch || Object.prototype.hasOwnProperty.call(update, field)) {
        if (update[field] !== undefined) entry[field] = clone(update[field]);
      }
    }
    const toolFields = acpNativeTerminalToolFields(
      entry.nativeTerminal,
      update.content === undefined ? entry.content : update.content,
      update.rawOutput === undefined ? entry.rawOutput : update.rawOutput,
    );
    for (const [field, value] of Object.entries(toolFields)) {
      if (value === undefined) delete entry[field];
      else if (value !== entry[field]) entry[field] = clone(value);
    }
    if (update._meta !== undefined) {
      const metadata = update._meta;
      if (metadata && NATIVE_TERMINAL_METADATA_FIELDS.some(field => Object.hasOwn(metadata, field))) {
        const retained = { ...metadata };
        for (const field of NATIVE_TERMINAL_METADATA_FIELDS) delete retained[field];
        // Terminal events are transport data. Keep their bounded representation
        // in nativeTerminal, leaving unrelated metadata on terminal-only updates.
        if (Object.keys(retained).length > 0) entry._meta = clone(retained);
      } else {
        entry._meta = clone(metadata);
      }
    }
    if (receivedAt !== null) {
      entry.lastActivityAt = receivedAt;
      if (entry.status !== previousStatus || !isDeepStrictEqual(entry.content, previousContent)
        || !isDeepStrictEqual(entry.rawOutput, previousOutput)) {
        this.lastProgressAt = Math.max(this.lastProgressAt, receivedAt);
      }
    }
    this.touchEntry(entry);
  }

  applyCompaction(update: AcpUpdate): void {
    const id = String(update.compactionId || update.id || this.nextEntryId('compaction'));
    let entry = this.compactionEntries.get(id);
    if (!entry) {
      entry = this.pushEntry({ id: this.uniqueMessageEntryId(id, 'compaction'), compactionId: id, type: 'compaction', status: 'in_progress', summary: '' });
      this.compactionEntries.set(id, entry);
    }
    if (entry.status === 'cancelled') return;
    if (typeof update.status === 'string' && update.status.trim()) entry.status = update.status;
    if (update.sessionUpdate === 'compaction_summary_chunk' && update.content) {
      entry.content = [...(entry.content || []), clone(update.content)];
    } else if (update.summary !== undefined) {
      entry.content = Array.isArray(update.summary) ? clone(update.summary) as AcpContent[]
        : typeof update.summary === 'string' ? [{ type: 'text', text: update.summary }] : [];
    }
    if (Array.isArray(entry.content)) {
      entry.summary = entry.content.filter(block => block.type === 'text').map(block => String(block.text || '')).join('');
    }
    if (update.error !== undefined) entry.error = typeof update.error === 'string' ? update.error : '';
    if (update.sessionUpdate !== 'compaction_summary_chunk' && update._meta !== undefined) {
      if (update._meta === null) delete entry._meta;
      else entry._meta = clone(update._meta);
    }
    this.touchEntry(entry);
  }

  private applyStatus(update: AcpUpdate): void {
    if (typeof update.statusId !== 'string' || !update.statusId) return;
    const entry = this.entries.findLast(item => item.type === 'status'
      && item.statusId === update.statusId && item.status === 'in_progress');
    if (update.active === false) {
      if (entry === this.retryUntilProgress) this.retryUntilProgress = null;
      if (entry) { entry.status = 'completed'; this.touchEntry(entry); }
      return;
    }
    if (update.active !== true || typeof update.title !== 'string' || !update.title.trim()) return;
    const value = { title: update.title, description: typeof update.description === 'string' ? update.description : '' };
    const status = entry ?? { id: this.nextEntryId('status'), type: 'status', statusId: update.statusId, status: 'in_progress', ...value };
    if (entry) { Object.assign(entry, value); this.touchEntry(entry); }
    else this.pushEntry(status);
    if (update.clearOnProgress === true) this.retryUntilProgress = status;
  }

  completeContextCompactionTool(summary: unknown = ''): boolean {
    const entry = this.entries.findLast(candidate => (
      candidate?.type === 'tool'
      && candidate?._meta?.contextCompaction === true
    ));
    if (!entry) return false;
    if (entry.status === 'cancelled' || entry.status === 'failed') return true;
    if (entry.status !== 'completed' || entry.title !== 'Context compacted') {
      entry.status = 'completed';
      entry.title = 'Context compacted';
      if (summary && !entry.rawOutput) entry.rawOutput = { summary: String(summary) };
      this.touchEntry(entry);
    }
    return true;
  }

  applyPlan(plan: unknown): void {
    this.plan = clone(plan);
    if (!this.activePlanEntry) {
      this.activePlanEntry = this.pushEntry({
        id: this.nextEntryId('plan'),
        type: 'plan',
        plan: clone(plan),
      });
      return;
    }
    this.activePlanEntry.plan = clone(plan);
    this.touchEntry(this.activePlanEntry);
  }

  transcriptSlice(options: TranscriptSliceOptions = {}) {
    const providerPolicy = acpSessionProviderPolicy(this.provider);
    const maxTurns = Number.isFinite(Number(options.maxTurns))
      ? Math.max(1, Math.floor(Number(options.maxTurns)))
      : 80;
    const requestedRevision = Number(options.sinceRevision);
    const resetRequired = Number.isFinite(requestedRevision) && (
      requestedRevision > this.revision
      || (this.resetBeforeRevision > 0 && requestedRevision <= this.resetBeforeRevision)
    );
    const delta = !options.cursor && Number.isFinite(requestedRevision) && requestedRevision >= 0 && !resetRequired;
    const endIndex = options.cursor ? this.entries.findIndex(entry => entry.id === options.cursor) : this.entries.length;
    if (endIndex < 0) throw new Error('History cursor is no longer available. Return to the latest messages.');
    let startIndex = 0;

    if (options.entryPatches) {
      let remaining = maxTurns;
      startIndex = endIndex;
      while (startIndex > 0 && endIndex - startIndex < 256) {
        startIndex -= 1;
        if (providerPolicy.transcriptTurnStart(this.entries[startIndex]) && --remaining <= 0) break;
      }
      // Keep the owning user prompt as context when a very long turn spans pages.
      let anchor = startIndex;
      while (anchor > 0 && !providerPolicy.transcriptTurnStart(this.entries[anchor])) anchor -= 1;
      const page = this.sanitizedEntries(startIndex, { forTranscript: true, endIndex });
      if (anchor < startIndex && providerPolicy.transcriptTurnStart(this.entries[anchor])) {
        page.unshift(...this.sanitizedEntries(anchor, { forTranscript: true, endIndex: anchor + 1 }));
      }
      // The bounded entry order is authoritative only for its covered suffix.
      // A changed entry before that suffix requires a replacement checkpoint;
      // otherwise a browser retaining older pages would keep stale content.
      let changedBeforeWindow = delta && this.entries.slice(0, startIndex)
        .some(entry => Number(entry._revision || 0) > requestedRevision);
      let changedIds = delta && !changedBeforeWindow
        ? new Set(this.entries.filter(entry => Number(entry._revision || 0) > requestedRevision).map(entry => entry.id))
        : null;
      if (changedIds) {
        const changedMessageIds = new Set(
          page
            .filter(entry => (
              changedIds!.has(entry.id)
              && entry.role === 'assistant'
              && (entry.type === 'message' || entry.type === 'thought')
              && String(entry.messageId || '').trim().length > 0
              && entry.sessionMessage !== true
            ))
            .map(entry => String(entry.messageId)),
        );
        if (changedMessageIds.size > 0) {
          for (const entry of page) {
            if (
              entry.role === 'assistant'
              && (entry.type === 'message' || entry.type === 'thought')
              && entry.sessionMessage !== true
              && changedMessageIds.has(String(entry.messageId))
            ) {
              changedIds.add(entry.id);
            }
          }
          const hasPreWindowPeer = startIndex > 0
            && this.entries.slice(0, startIndex).some(entry => (
              entry.role === 'assistant'
              && (entry.type === 'message' || entry.type === 'thought')
              && entry.sessionMessage !== true
              && changedMessageIds.has(String(entry.messageId))
            ));
          if (hasPreWindowPeer) {
            const fullCurrent = this.sanitizedEntries(0, { forTranscript: true, endIndex });
            const invalidatedPreWindow: AcpEntry[] = [];
            for (let index = 0; index < startIndex; index += 1) {
              if (index === anchor && anchor < startIndex && providerPolicy.transcriptTurnStart(this.entries[anchor])) {
                continue;
              }
              const candidate = fullCurrent[index];
              if (
                candidate
                && candidate.role === 'assistant'
                && (candidate.type === 'message' || candidate.type === 'thought')
                && candidate.sessionMessage !== true
                && changedMessageIds.has(String(candidate.messageId))
              ) {
                invalidatedPreWindow.push(candidate);
              }
            }
            const anchorPrefixCount = anchor < startIndex && providerPolicy.transcriptTurnStart(this.entries[anchor]) ? 1 : 0;
            const overflow = Math.max(0, page.length + invalidatedPreWindow.length - 257);
            const canAdvanceWindow = overflow === 0 || page
              .slice(anchorPrefixCount, anchorPrefixCount + overflow)
              .every(entry => !changedIds!.has(entry.id));
            if (invalidatedPreWindow.length > 64 || !canAdvanceWindow) {
              changedBeforeWindow = true;
              changedIds = null;
            } else if (invalidatedPreWindow.length > 0) {
              if (overflow > 0) {
                page.splice(anchorPrefixCount, overflow);
                startIndex += overflow;
              }
              page.splice(anchorPrefixCount, 0, ...invalidatedPreWindow);
              for (const entry of invalidatedPreWindow) {
                changedIds.add(entry.id);
              }
            }
          }
        }
      }
      const boundedDelta = delta && !changedBeforeWindow;
      return {
        entries: changedIds ? page.filter(entry => changedIds.has(entry.id)) : page,
        includesLatest: !options.cursor,
        entryPatch: { version: 1, order: page.map(entry => String(entry.id)),
          startId: this.entries[startIndex] ? String(this.entries[startIndex].id) : null,
          pageCursor: options.cursor || null },
        nextCursor: startIndex > 0 ? String(this.entries[startIndex].id) : null,
        modelChanges: this.modelChangesSnapshot(),
        forkOrigin: this.forkOriginSnapshot(), revision: this.revision, delta: boundedDelta,
        hasMoreBefore: startIndex > 0, goal: clone(this.goal), codexSubagents: clone(this.codexSubagents),
      };
    }

    if (delta) {
      startIndex = this.entries.findIndex(entry => Number(entry?._revision || 0) > requestedRevision);
      if (startIndex < 0) startIndex = this.entries.length;
      if (startIndex < this.entries.length) {
        while (startIndex > 0) {
          const entry = this.entries[startIndex];
          if (providerPolicy.transcriptTurnStart(entry)) break;
          startIndex -= 1;
        }
      }
    } else {
      let remaining = maxTurns;
      startIndex = endIndex;
      while (startIndex > 0) {
        startIndex -= 1;
        const entry = this.entries[startIndex];
        if (providerPolicy.transcriptTurnStart(entry)) {
          remaining -= 1;
          if (remaining <= 0) break;
        }
      }
    }

    return {
      entries: this.sanitizedEntries(startIndex, { forTranscript: true, endIndex }),
      includesLatest: !options.cursor,
      nextCursor: startIndex > 0 ? String(this.entries[startIndex]?.id || '') : null,
      modelChanges: this.modelChangesSnapshot(),
      forkOrigin: this.forkOriginSnapshot(),
      revision: this.revision,
      delta,
      hasMoreBefore: startIndex > 0,
      goal: clone(this.goal),
      codexSubagents: clone(this.codexSubagents),
      nativeSubagent: clone(this.nativeSubagent),
    };
  }

  sanitizedEntries(
    startIndex = 0,
    options: SanitizedEntriesOptions = {},
  ): AcpEntry[] {
    const safeStart = Math.min(this.entries.length, Math.max(0, Math.floor(startIndex)));
    const entries = options.forTranscript === true
      ? this.entries.slice(safeStart, options.endIndex).map(entry => {
        const visible = { ...entry };
        delete visible._revision;
        if (entry.type !== 'tool') return clone(visible);
        // Tool details are read synchronously by the transcript projector and
        // never mutated there. Keep their potentially large protocol payloads
        // by reference so an initial page does not deep-clone megabytes merely
        // to produce a compact summary.
        return visible;
      })
      : clone(this.entries.slice(safeStart, options.endIndex));
    if (options.forTranscript !== true) {
      for (const entry of entries) delete entry._revision;
    }
    return acpSessionProviderPolicy(this.provider).sanitizeEntries(entries, this.entries, safeStart);
  }

  isInternalEntry(targetEntry: AcpEntry | null | undefined): boolean {
    return acpSessionProviderPolicy(this.provider).isInternalEntry(this.entries, targetEntry);
  }

  snapshot(
    extra: DataRecord = {},
    options: SnapshotOptions = {},
  ): AcpSessionSnapshot {
    const entries = options.includeEntries === false ? [] : this.sanitizedEntries(0);
    const snapshot: AcpSessionSnapshot = {
      ...clone(extra),
      version: 2,
      protocol: 'acp',
      provider: this.provider,
      sessionId: this.sessionId,
      cwd: this.cwd,
      title: this.title,
      updatedAt: this.updatedAt || extra.updatedAt || '',
      truncated: this.truncated,
      revision: this.revision,
      entries,
      modelChanges: this.modelChangesSnapshot(),
      forkOrigin: this.forkOriginSnapshot(),
      usage: clone(this.usage),
      availableCommands: clone(this.availableCommands),
      currentModeId: this.currentModeId,
      configOptions: clone(this.configOptions),
      promptSuggestion: clone(this.promptSuggestion),
      goal: clone(this.goal),
      codexSubagents: clone(this.codexSubagents),
      nativeSubagent: clone(this.nativeSubagent),
      notices: clone(this.notices),
    };
    if (options.includeUpdates === true) snapshot.updates = clone(this.updates);
    return snapshot;
  }

  private readonly checkpointEntries = new WeakMap<AcpEntry, { revision: unknown; json: string }>();

  async exportCheckpointChunks(): Promise<string[]> {
    const revision = this.revision;
    const entries = this.entries.slice();
    const metadata = JSON.stringify(this.exportCheckpoint(false));
    const chunks = [metadata.slice(0, -1), ',"entries":['];
    let batchStarted = performance.now();
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      let encoded = this.checkpointEntries.get(entry);
      if (!encoded || encoded.revision !== entry._revision) {
        encoded = { revision: entry._revision, json: JSON.stringify(entry) };
        this.checkpointEntries.set(entry, encoded);
      }
      chunks.push(index ? ',' : '', encoded.json);
      if (performance.now() - batchStarted >= 4) {
        await new Promise<void>(resolve => setImmediate(resolve));
        if (this.revision !== revision) throw new Error('ACP checkpoint changed while encoding');
        batchStarted = performance.now();
      }
    }
    if (this.revision !== revision) throw new Error('ACP checkpoint changed while encoding');
    chunks.push(']}');
    return chunks;
  }

  exportCheckpoint(includeEntries = true) {
    const autonomousBoundaries = this.captureAutonomousBoundaries();
    return {
      version: 1,
      provider: this.provider,
      sessionId: this.sessionId,
      cwd: this.cwd,
      sequence: this.sequence,
      revision: this.revision,
      resetBeforeRevision: this.resetBeforeRevision,
      ...(includeEntries ? { entries: clone(this.entries) } : {}),
      ...(this.trustedInputPrefixes.length ? { trustedInputPrefixes: clone(this.trustedInputPrefixes) } : {}),
      ...(autonomousBoundaries.length ? { autonomousBoundaries } : {}),
      forkOrigin: clone(this.forkOrigin),
      modelChanges: clone(this.modelChanges),
      activePlanEntryId: this.activePlanEntry?.id || '',
      plan: clone(this.plan),
      usage: clone(this.usage),
      availableCommands: clone(this.availableCommands),
      currentModeId: this.currentModeId,
      configOptions: clone(this.configOptions),
      title: this.title,
      updatedAt: this.updatedAt,
      goal: clone(this.goal),
      ...(this.localGoal ? { localGoal: this.localGoal } : {}),
      codexSubagents: clone(this.codexSubagents),
      nativeSubagent: clone(this.nativeSubagent),
      truncated: this.truncated,
    };
  }

  // Hash the ordered inputs, not replay-generated entry IDs. A changed prefix
  // invalidates later matches, including repeated prompts with identical text.
  private visitReplayDetails(visit: (entry: AcpEntry, key: string, index: number) => void) {
    let prefix = '';
    for (const [index, entry] of this.entries.entries()) {
      if (entry.type === 'message' && entry.role === 'user') {
        const blocks = entry.content || [];
        const input = blocks.map(block => block.type === 'text' ? block.text : block);
        prefix = createHash('sha256').update(prefix).update(JSON.stringify(input)).digest('hex');
        visit(entry, prefix, index);
      } else if (prefix && entry.type === 'tool' && entry.id && entry.kind === 'edit'
        && entry.status === 'completed' && entry.rawInput) {
        visit(entry, createHash('sha256').update(prefix)
          .update(JSON.stringify([entry.id, entry.rawInput])).digest('hex'), index);
      }
    }
  }

  captureReplayDetails(): ReplayDetails {
    const details: ReplayDetails = {
      provider: this.provider,
      sessionId: this.sessionId,
      cwd: this.cwd,
      times: new Map(),
      edits: new Map(),
      autonomousBoundaries: this.captureAutonomousBoundaries(),
    };
    // Only retain presentation data in memory. Never persist file bodies or
    // recreate a tool call, a user turn, or a patch decision from this cache.
    let remaining = 256 * 1024;
    this.visitReplayDetails((entry, key) => {
      if (entry.type === 'message') {
        const { turnStartedAt, turnCompletedAt, turnDurationMs } = entry;
        if (typeof turnStartedAt !== 'number' || typeof turnCompletedAt !== 'number'
          || typeof turnDurationMs !== 'number') return;
        details.times.set(key, { turnStartedAt, turnCompletedAt, turnDurationMs });
        if (details.times.size > 64) details.times.delete(details.times.keys().next().value!);
        return;
      }
      const diffs = entry.content?.filter(block => block.type === 'diff');
      if (!diffs?.length) return;
      const bytes = Buffer.byteLength(JSON.stringify(diffs));
      if (bytes > remaining) return;
      remaining -= bytes;
      details.edits.set(key, clone(diffs));
    });
    return details;
  }

  restoreReplayDetails(details: ReplayDetails) {
    if (!this.sessionId || this.sessionId !== details.sessionId
      || this.provider !== details.provider || this.cwd !== details.cwd) return;
    if (details.autonomousBoundaries?.length) {
      this.restoreAutonomousBoundaries(details.autonomousBoundaries);
    }
    this.visitReplayDetails((entry, key) => {
      const time = details.times.get(key);
      if (time && entry.turnStartedAt == null && entry.turnCompletedAt == null) Object.assign(entry, time);
      const diffs = details.edits.get(key);
      if (diffs && !entry.content?.some(block => block.type === 'diff')) {
        entry.content = [...(entry.content || []), ...clone(diffs)];
      }
    });
  }

  exportRecoveryCheckpoint(preserveMissingMedia = false) {
    // Native history owns ordinary conversation content. Keep only evidence
    // needed to reattach Farming provenance and media omitted by native replay.
    const goalCompletions: GoalCompletionAnchor[] = [];
    const autonomousBoundaries = this.captureAutonomousBoundaries(goalCompletions);
    const hasEvidence = this.entries.some(entry => entry.type === 'message' && entry.role === 'user' && (
      entry._meta?.peerMessage || entry._meta?.farmingHandoff || composerDocumentFromContent(entry.content)
      || (preserveMissingMedia && entry.content?.some(block => block.type === 'image' || block.type === 'audio'))
    ));
    const inputs = hasEvidence ? this.metadataInputs() : [];
    const lastEvidence = inputs.findLastIndex(entry =>
      normalizeAcpPeerMessage(entry._meta?.peerMessage)
      || normalizeAgentHandoffContext(entry._meta?.farmingHandoff) || composerDocumentFromContent(entry.content)
      || (preserveMissingMedia && entry.content?.some(block => block.type === 'image' || block.type === 'audio')));
    return {
      version: 1, provider: this.provider, sessionId: this.sessionId, cwd: this.cwd,
      sequence: this.sequence, revision: this.revision, resetBeforeRevision: this.resetBeforeRevision,
      entries: clone(inputs.slice(0, lastEvidence + 1)),
      ...(this.localGoal && this.goal?.status !== 'complete' ? { localGoal: this.localGoal, goal: clone(this.goal) } : {}),
      ...(goalCompletions.length ? { goalCompletions } : {}),
      ...(this.trustedInputPrefixes.length ? { trustedInputPrefixes: clone(this.trustedInputPrefixes) } : {}),
      ...(autonomousBoundaries.length ? { autonomousBoundaries } : {}),
      forkOrigin: clone(this.forkOrigin), modelChanges: clone(this.modelChanges),
    };
  }
}

export {
  AcpSessionState,
  MAX_ACP_UPDATES,
  MAX_ACP_UPDATE_LOG_VALUE_CHARS,
};
