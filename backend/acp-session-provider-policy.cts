import {
  hasAgyActiveWork,
  hasAgyPendingWake,
  readAgyLiveScheduledTasks,
  type AgyLiveScheduledTasksSnapshot,
} from './agy-conversation-store.cjs';
import { isUnavailableAcpPeerReceipt } from '../shared/acp-peer-message';
import { composerDocumentFromContent } from '../shared/composer-document.js';
import { visibleUserMessageText } from './codex-transcript.cjs';
import {
  isCodexContextCompactionMessage,
  isCodexInjectedContextMessage,
  parseHeartbeatEnvelope,
  stripCodexInternalContextBlocks,
  stripCodexInternalContextBlocksFromFragments,
} from './codex-transcript-sanitizer.cjs';
import type { AcpEntry, AcpUpdate } from './acp-session-state.cjs';
import { normalizeQwenGoalUpdate } from './acp-qwen-goal.cjs';

type InternalUserScope = 'entry' | 'turn' | null;

export interface ScheduledToolDescriptor {
  durationSeconds?: number;
  cronExpression?: string;
  prompt?: string;
  isDaemon?: boolean;
}

interface AcpSessionProviderPolicy {
  goalReader?: 'qwen' | 'qoder';
  goalCommand?: 'goal' | 'autopilot';
  goalMaxLength?: number;
  reservedGoalText?: string;
  toolReviewDetail?(metadata: unknown): string;
  commandOwnership: (entry: AcpEntry) => 'awaited' | 'detached' | null;
  scheduleTool?: (entry: AcpEntry) => ScheduledToolDescriptor | null;
  liveScheduledTasks?: (home: string, sessionId: string) => Promise<AgyLiveScheduledTasksSnapshot | null>;
  backgroundReplyEndsWithUsage?: boolean;
  cancelStopsDetachedCommands?: boolean;
  /** A queued result can hold a current turn, but cannot prove live execution. */
  hasPendingWake?: (home: string, sessionId: string, sinceMs: number) => Promise<boolean>;
  hasActiveWork?: (home: string, sessionId: string, detachedToolCallIds: ReadonlySet<string>) => Promise<boolean>;
  agentTaskControl?: boolean;
  asyncTaskEvents?: boolean;
  backgroundTurnRequest?: string;
  backgroundNotificationId?: (update: AcpEntry) => string | null;
  terminalOutputReplaces: boolean;
  contextCompactionText(content: unknown): boolean;
  isInternalEntry(entries: AcpEntry[], targetEntry: AcpEntry | null | undefined): boolean;
  isMirroredUserMessage(
    existing: AcpEntry | null | undefined,
    update: AcpUpdate,
    role: string,
    type: string,
  ): boolean;
  isTransformedPromptEcho(existing: AcpEntry, update: AcpUpdate): boolean;
  isMirroredAssistantMessage(
    existing: AcpEntry | null | undefined,
    update: AcpUpdate,
    role: string,
    type: string,
  ): boolean;
  messagePhase(entryOrUpdate: AcpEntry | AcpUpdate | null | undefined): string;
  normalizeUpdate(update: AcpUpdate): AcpUpdate;
  sanitizeEntries(entries: AcpEntry[], sourceEntries: AcpEntry[], safeStart: number): AcpEntry[];
  transcriptTurnStart(entry: AcpEntry | null | undefined): boolean;
}

function contentText(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .filter(block => block?.type === 'text')
    .map(block => String(block.text || ''))
    .join('');
}

function isSteerMessage(entry: AcpEntry | null | undefined): boolean {
  return entry?.type === 'message'
    && entry.role === 'user'
    && (
      entry?._meta?.farming?.steer === true
      || entry?._meta?.codex?.steer === true
    );
}

function genericTranscriptTurnStart(entry: AcpEntry | null | undefined): boolean {
  if (entry?.type === 'autonomous_turn') return true;
  return entry?.type === 'message'
    && entry.role === 'user'
    && !isSteerMessage(entry)
    && !isUnavailableAcpPeerReceipt(entry);
}

function codexInternalUserScope(entry: AcpEntry | null | undefined): InternalUserScope {
  if (entry?.type !== 'message' || entry.role !== 'user') return null;
  if (composerDocumentFromContent(entry.content)) return null;
  const hasAttachment = (entry.content || []).some(content => content.type !== 'text');
  if (hasAttachment) return null;
  const text = contentText(entry.content);
  if (!isCodexInjectedContextMessage(text)) return null;
  return parseHeartbeatEnvelope(text) ? 'turn' : 'entry';
}

function dataRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readAirMetadata(entryOrUpdate: AcpEntry | AcpUpdate | null | undefined): Record<string, unknown> | null {
  const jetbrains = dataRecord(entryOrUpdate?._meta?.jetbrains);
  const air = dataRecord(jetbrains?.air);
  return air?.version === 1 ? air : null;
}

// AIR task updates are an extension to the ACP update union. Convert them at
// the transport boundary, before SDK validation, preserving the native id.
export function airBackgroundTool(update: AcpUpdate): AcpUpdate | null {
  const id = update.asyncTaskId;
  if (typeof id !== 'string' || !id || id.length > 256) return null;
  const toolCallId = 'air-task:' + id;
  const text = update.summary || update.description;
  const detail = typeof text === 'string' && text ? { rawOutput: text } : {};
  const sourcePatch = typeof update.toolCallId === 'string' ? { rawInput: { sourceToolCallId: update.toolCallId } } : {};
  switch (update.sessionUpdate) {
    case 'async_task_spawned':
      return { sessionUpdate: 'tool_call', toolCallId, status: 'in_progress', kind: 'other',
        title: typeof update.name === 'string' ? update.name : id,
        rawInput: { asyncTaskId: id, taskType: update.taskType, canStop: update.canStop === true,
          sourceToolCallId: update.toolCallId, showInTranscript: update.showInTranscript !== false }, ...detail };
    case 'async_task_progress':
      return { sessionUpdate: 'tool_call_update', toolCallId, ...sourcePatch, ...detail };
    case 'async_task_state_update': {
      const status = { completed: 'completed', failed: 'failed', stopped: 'cancelled',
        paused: 'pending', running: 'in_progress' }[String(update.state)];
      return status ? { sessionUpdate: 'tool_call_update', toolCallId, status, ...sourcePatch, ...detail } : null;
    }
    default: return null;
  }
}

function normalizeAirUpdate(update: AcpUpdate): AcpUpdate {
  const air = readAirMetadata(update);
  if (!air) return update;
  const metadata = { ...update._meta };
  if (Object.prototype.hasOwnProperty.call(air, 'goal')) metadata.goal = air.goal;
  if (dataRecord(air.contextCompaction)?.version === 1) {
    metadata.contextCompaction = true;
    if (update.sessionUpdate === 'agent_message_chunk') metadata.context_compaction = {};
  }
  return { ...update, _meta: metadata };
}

function normalizeCodexUpdate(update: AcpUpdate): AcpUpdate {
  if (update.sessionUpdate === 'session_info_update') {
    const error = dataRecord(dataRecord(update._meta?.codex)?.error);
    if (error?.willRetry === true) {
      const title = error.message;
      const description = error.additionalDetails;
      if (typeof title === 'string' && title.trim()) return {
        sessionUpdate: 'status_update', statusId: 'provider-retry', active: true, clearOnProgress: true,
        title: title.slice(0, 1024), description: typeof description === 'string' ? description.slice(0, 2000) : '',
      };
    }
  }
  const normalized = normalizeCodexToolMetadata(normalizeAirUpdate(update));
  const phase = readAirMetadata(update)?.phase;
  if (phase !== 'commentary' && phase !== 'final_answer') return normalized;
  return {
    ...normalized,
    _meta: { ...normalized._meta, codex: { ...normalized._meta?.codex, phase } },
  };
}

// Current Codex ACP exposes native collaboration as typed tool input rather
// than the older codex metadata extension. Normalize both live and saved
// entries here, before the compact transcript discards raw tool payloads.
function normalizeCodexToolMetadata<T extends AcpEntry | AcpUpdate>(entry: T): T {
  if (entry.type !== 'tool' && !['tool_call', 'tool_call_update'].includes(String(entry.sessionUpdate))) return entry;
  const input = dataRecord(entry.rawInput);
  if (!input) return entry;
  const tool = String(entry.title || '').replace(/^Agent /, '');
  const codex = { ...entry._meta?.codex };
  if (!codex.collaboration
    && ['spawnAgent', 'sendInput', 'followupTask', 'resumeAgent', 'closeAgent', 'wait'].includes(tool)
    && Array.isArray(input.receiverThreadIds)
    && typeof input.senderThreadId === 'string') {
    codex.collaboration = { tool, senderThreadId: input.senderThreadId, receiverThreadIds: input.receiverThreadIds };
  }
  if (!codex.subagent && typeof input.agentThreadId === 'string'
    && typeof input.agentPath === 'string'
    && ['started', 'interacted', 'interrupted', 'completed'].includes(String(input.activityKind))) {
    codex.subagent = { threadId: input.agentThreadId, path: input.agentPath, activity: input.activityKind };
  }
  return Object.keys(codex).length ? { ...entry, _meta: { ...entry._meta, codex } } : entry;
}

function codexMessagePhase(entryOrUpdate: AcpEntry | AcpUpdate | null | undefined): string {
  const phase = readAirMetadata(entryOrUpdate)?.phase;
  return phase === 'commentary' || phase === 'final_answer'
    ? phase
    : String(entryOrUpdate?._meta?.codex?.phase || '');
}

function isCodexMirroredAssistantMessage(
  existing: AcpEntry | null | undefined,
  update: AcpUpdate,
  role: string,
  type: string,
): boolean {
  if (role !== 'assistant' || type !== 'message') return false;
  if (!existing || existing.type !== type || existing.role !== role) return false;
  if (codexMessagePhase(existing) !== codexMessagePhase(update)) return false;
  const existingId = String(existing.messageId || '');
  const incomingId = String(update?.messageId || '');
  // The App Server thread item has an id while the JSONL response-item
  // fallback does not. If both have ids, keep distinct protocol messages.
  if (existingId && incomingId) return false;
  const existingText = stripCodexInternalContextBlocks(contentText(existing.content));
  const incomingText = stripCodexInternalContextBlocks(contentText([update?.content]));
  return Boolean(existingText) && existingText === incomingText;
}

function isCodexMirroredUserMessage(
  existing: AcpEntry | null | undefined,
  update: AcpUpdate,
  role: string,
  type: string,
): boolean {
  if (role !== 'user' || type !== 'message') return false;
  if (!existing || existing.type !== type || existing.role !== role) return false;
  if (update?._meta?.farming?.steer === true || update?._meta?.codex?.steer === true) return false;
  if (String(update.messageId || '')) return false;
  const renderedAttachmentKinds = (existing.content || [])
    .filter(content => content?.type === 'image')
    .map(() => 'image');
  if (renderedAttachmentKinds.length === 0 || update.content?.type !== 'text') return false;
  const incomingText = contentText([update.content]);
  return Boolean(incomingText) && visibleUserMessageText(incomingText, {
    renderedAttachmentKinds,
  }) === '';
}

function isAgyTransformedPromptEcho(existing: AcpEntry, update: AcpUpdate): boolean {
  // Native /goal echoes its argument, including the separator whitespace,
  // without a message id. The reducer owns live admission and once-only matching.
  if (existing.type !== 'message' || existing.role !== 'user'
    || existing.optimistic !== true || existing.messageId || update.messageId
    || existing.turnStartedAt == null || existing.turnCompletedAt != null
    || isSteerMessage(existing) || update._meta?.farming?.steer === true
    || update._meta?.codex?.steer === true
    || existing.content?.length !== 1 || existing.content[0].type !== 'text'
    || update.content?.type !== 'text') return false;
  const submitted = String(existing.content[0].text || '');
  return /^\/goal\s/.test(submitted)
    && submitted.slice(5).trim().length > 0
    && update.content.text === submitted.slice(5);
}

function isContinuousCodexAssistantEntry(entry: AcpEntry | null | undefined): boolean {
  return Boolean(
    entry
    && entry.role === 'assistant'
    && (entry.type === 'message' || entry.type === 'thought')
    && String(entry.messageId || '').trim().length > 0
    && entry.sessionMessage !== true,
  );
}

function sameContinuousCodexAssistantGroup(left: AcpEntry, right: AcpEntry): boolean {
  return left.messageId === right.messageId
    && left.type === right.type
    && left.internal === right.internal
    && left.internalScope === right.internalScope
    && codexMessagePhase(left) === codexMessagePhase(right);
}

function sanitizeContinuousCodexAssistantGroup(group: AcpEntry[]): void {
  if (group.length === 0) return;
  const textRuns: Array<Array<{ type?: unknown; text?: unknown }>> = [];
  for (let entryIndex = 0; entryIndex < group.length; entryIndex += 1) {
    const blocks = Array.isArray(group[entryIndex].content) ? group[entryIndex].content! : [];
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
      const block = blocks[blockIndex];
      if (block?.type !== 'text') continue;
      const previousBlock = blockIndex === 0 && entryIndex > 0
        ? (group[entryIndex - 1].content || []).at(-1)
        : blocks[blockIndex - 1];
      if (previousBlock?.type === 'text' && textRuns.length > 0) {
        textRuns[textRuns.length - 1].push(block);
      } else {
        textRuns.push([block]);
      }
    }
  }
  for (const run of textRuns) {
    const sanitized = stripCodexInternalContextBlocksFromFragments(
      run.map(block => String(block.text || '')),
    );
    for (let index = 0; index < run.length; index += 1) {
      run[index].text = sanitized[index] ?? '';
    }
  }
}

function sanitizeSingleCodexEntryText(entry: AcpEntry): void {
  if (!['message', 'thought'].includes(entry.type as string)) return;
  const renderedAttachmentKinds = [];
  if (
    entry.type === 'message'
    && entry.role === 'user'
    && (entry.content || []).some(content => content?.type === 'image')
  ) {
    renderedAttachmentKinds.push('image');
  }
  for (const content of entry.content || []) {
    if (content.type !== 'text') continue;
    // Admitted editor documents own their exact projection, including code
    // whitespace and literal context-like text. Provider presentation cleanup
    // must not invalidate that projection before the shared renderer sees it.
    if (entry.type === 'message' && entry.role === 'user'
      && composerDocumentFromContent([content])) continue;
    content.text = entry.type === 'message' && entry.role === 'user' && entry.internal !== true
      ? visibleUserMessageText(content.text, { renderedAttachmentKinds })
      : stripCodexInternalContextBlocks(content.text, {
          preserveWhitespace: entry.role === 'assistant' && Boolean(entry.messageId),
        });
  }
}

function sanitizeCodexEntries(
  entries: AcpEntry[],
  sourceEntries: AcpEntry[],
  safeStart: number,
): AcpEntry[] {
  let internalTurn = false;
  let assistantGroup: AcpEntry[] = [];
  const flushPreStartGroup = () => {
    assistantGroup = [];
  };
  for (let index = 0; index < safeStart; index += 1) {
    const raw = sourceEntries[index];
    if (!raw) continue;
    const entry: AcpEntry = {
      ...raw,
      content: Array.isArray(raw.content)
        ? raw.content.map(block => (block && typeof block === 'object' ? { ...block } : block))
        : raw.content,
    };
    delete entry.internalScope;
    if (entry.type === 'message' && entry.role === 'user') {
      const scope = codexInternalUserScope(entry);
      if (scope === 'turn') internalTurn = true;
      else if (scope === null) internalTurn = false;
      entry.internal = scope === 'entry' || internalTurn;
      if (scope) entry.internalScope = scope;
    } else {
      entry.internal = internalTurn;
      if (internalTurn) entry.internalScope = 'turn';
    }
    if (isSteerMessage(entry)) continue;
    if (isContinuousCodexAssistantEntry(entry)) {
      if (assistantGroup.length > 0 && sameContinuousCodexAssistantGroup(assistantGroup[0], entry)) {
        assistantGroup.push(entry);
      } else {
        flushPreStartGroup();
        assistantGroup = [entry];
      }
      continue;
    }
    flushPreStartGroup();
  }
  const flushAssistantGroup = () => {
    if (assistantGroup.length === 0) return;
    sanitizeContinuousCodexAssistantGroup(assistantGroup);
    assistantGroup = [];
  };
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] = normalizeCodexToolMetadata(entries[index]);
    delete entry.internalScope;
    if (entry.type === 'message' && entry.role === 'user') {
      const scope = codexInternalUserScope(entry);
      if (scope === 'turn') internalTurn = true;
      else if (scope === null) internalTurn = false;
      entry.internal = scope === 'entry' || internalTurn;
      if (scope) entry.internalScope = scope;
    } else {
      entry.internal = internalTurn;
      if (internalTurn) entry.internalScope = 'turn';
    }
    if (isSteerMessage(entry)) {
      sanitizeSingleCodexEntryText(entry);
      continue;
    }
    if (isContinuousCodexAssistantEntry(entry)) {
      if (assistantGroup.length > 0 && sameContinuousCodexAssistantGroup(assistantGroup[0], entry)) {
        assistantGroup.push(entry);
      } else {
        flushAssistantGroup();
        assistantGroup = [entry];
      }
      continue;
    }
    flushAssistantGroup();
    sanitizeSingleCodexEntryText(entry);
  }
  for (
    let tailIndex = safeStart + entries.length;
    tailIndex < sourceEntries.length && assistantGroup.length > 0;
    tailIndex += 1
  ) {
    const raw = sourceEntries[tailIndex];
    if (!raw) continue;
    const entry: AcpEntry = {
      ...raw,
      content: Array.isArray(raw.content)
        ? raw.content.map(block => (block && typeof block === 'object' ? { ...block } : block))
        : raw.content,
    };
    delete entry.internalScope;
    if (entry.type === 'message' && entry.role === 'user') {
      const scope = codexInternalUserScope(entry);
      if (scope === 'turn') internalTurn = true;
      else if (scope === null) internalTurn = false;
      entry.internal = scope === 'entry' || internalTurn;
      if (scope) entry.internalScope = scope;
    } else {
      entry.internal = internalTurn;
      if (internalTurn) entry.internalScope = 'turn';
    }
    if (isSteerMessage(entry)) continue;
    if (
      isContinuousCodexAssistantEntry(entry)
      && sameContinuousCodexAssistantGroup(assistantGroup[0], entry)
    ) {
      assistantGroup.push(entry);
      continue;
    }
    break;
  }
  flushAssistantGroup();
  return entries;
}

function isCodexInternalEntry(
  entries: AcpEntry[],
  targetEntry: AcpEntry | null | undefined,
): boolean {
  if (!targetEntry) return false;
  let internalTurn = false;
  for (const entry of entries) {
    if (entry.type === 'message' && entry.role === 'user') {
      const scope = codexInternalUserScope(entry);
      if (scope === 'turn') internalTurn = true;
      else if (scope === null) internalTurn = false;
      if (entry === targetEntry) return scope === 'entry' || internalTurn;
    }
    if (entry === targetEntry) return internalTurn;
  }
  return false;
}

// Only a structured, executing ACP tool can retain the foreground turn. Native
// child sessions have independent lifetimes and are accounted for separately.
function commandOwnership(entry: AcpEntry): 'awaited' | 'detached' | null {
  if (entry.kind !== 'execute' || entry._meta?.subagent_session_info || entry._meta?.farming?.nativeSubagent) return null;
  const input = dataRecord(entry.rawInput);
  if (input?.run_in_background === true || input?.background === true || input?.is_background === true) return 'detached';
  return 'awaited';
}

const DEFAULT_ACP_SESSION_PROVIDER_POLICY: AcpSessionProviderPolicy = {
  commandOwnership,
  terminalOutputReplaces: false,
  contextCompactionText: () => false,
  isInternalEntry: () => false,
  isMirroredUserMessage: () => false,
  isTransformedPromptEcho: () => false,
  isMirroredAssistantMessage: () => false,
  messagePhase: () => '',
  normalizeUpdate: normalizeAirUpdate,
  sanitizeEntries: entries => entries,
  transcriptTurnStart: genericTranscriptTurnStart,
};

function normalizeOpenCodeUpdate(update: AcpUpdate): AcpUpdate {
  if (update.sessionUpdate !== 'session_info_update') return update;
  const meta = update._meta || {};
  const compaction = meta['opencode/compaction'];
  if (compaction && typeof compaction === 'object' && !Array.isArray(compaction)) {
    const value = compaction as Record<string, unknown>;
    if (typeof value.messageId === 'string' && value.messageId
      && ['started', 'completed', 'failed'].includes(String(value.status))) {
      const error = value.error as Record<string, unknown> | undefined;
      return { ...update, sessionUpdate: 'compaction_update', compactionId: value.messageId,
        status: value.status === 'started' ? 'in_progress' : value.status,
        ...(typeof error?.message === 'string' ? { error: error.message } : {}) };
    }
  }
  if (Object.prototype.hasOwnProperty.call(meta, 'opencode/retry')) {
    const retry = meta['opencode/retry'];
    if (retry === null) return { ...update, sessionUpdate: 'status_update', statusId: 'provider-retry', active: false };
    if (retry && typeof retry === 'object' && !Array.isArray(retry)) {
      const value = retry as Record<string, unknown>;
      const error = value.error as Record<string, unknown> | undefined;
      if (Number.isSafeInteger(value.attempt) && Number(value.attempt) > 0 && typeof error?.message === 'string') {
        return { ...update, sessionUpdate: 'status_update', statusId: 'provider-retry', active: true,
          title: `Retrying request (attempt ${value.attempt})`,
          description: [error.message, typeof value.nextRetryAt === 'string' ? `Next attempt: ${value.nextRetryAt}` : ''].filter(Boolean).join('\n') };
      }
    }
  }
  return update;
}

function agyScheduleTool(entry: AcpEntry): ScheduledToolDescriptor | null {
  if (entry.kind === 'execute' || entry._meta?.is_mcp_tool_call === true
    || entry._meta?.subagent_session_info || entry._meta?.farming?.nativeSubagent) return null;
  const input = dataRecord(entry.rawInput);
  const rawDuration = input?.DurationSeconds !== undefined ? Number(input.DurationSeconds) : NaN;
  const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
  const cronExpression = typeof input?.CronExpression === 'string' && input.CronExpression.trim()
    ? input.CronExpression.trim().slice(0, 128)
    : undefined;
  const title = String(entry.title || '').trim();
  const isSchedule = durationSeconds !== undefined || cronExpression !== undefined
    || title === 'Run schedule' || String(entry.name || '').trim() === 'schedule';
  if (!isSchedule) return null;
  const prompt = typeof input?.Prompt === 'string' && input.Prompt.trim()
    ? input.Prompt.trim().slice(0, 512)
    : undefined;
  const isDaemon = input?.IsDaemon === true ? true : undefined;
  return {
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(cronExpression !== undefined ? { cronExpression } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(isDaemon ? { isDaemon } : {}),
  };
}

function agyCommandOwnership(entry: AcpEntry): 'awaited' | 'detached' | null {
  if (entry._meta?.is_mcp_tool_call === true || entry._meta?.subagent_session_info || entry._meta?.farming?.nativeSubagent) {
    return null;
  }
  const input = dataRecord(entry.rawInput);
  if (entry.kind === 'execute') {
    return input?.IsDaemon === true ? 'detached' : commandOwnership(entry);
  }
  const title = String(entry.title || '').trim();
  const name = String(entry.name || '').trim();
  if (name === 'run_workflow' || title === 'Run workflow'
    || (input && (typeof input.Script === 'string' || typeof input.ScriptPath === 'string'))) {
    return 'awaited';
  }
  if (name === 'invoke_subagent' || title === 'Invoke subagent'
    || (input && typeof input.TypeName === 'string' && typeof input.Role === 'string')) {
    return 'detached';
  }
  return null;
}

const ACP_SESSION_PROVIDER_POLICIES: Readonly<Record<string, AcpSessionProviderPolicy>> = {
  opencode: { ...DEFAULT_ACP_SESSION_PROVIDER_POLICY, normalizeUpdate: update => normalizeOpenCodeUpdate(normalizeAirUpdate(update)) },
  qoder: { ...DEFAULT_ACP_SESSION_PROVIDER_POLICY, goalReader: 'qoder' },
  copilot: { ...DEFAULT_ACP_SESSION_PROVIDER_POLICY, goalCommand: 'autopilot' },
  agy: {
    ...DEFAULT_ACP_SESSION_PROVIDER_POLICY,
    goalCommand: 'goal',
    toolReviewDetail(metadata) {
      const review = dataRecord(dataRecord(dataRecord(metadata)?.antigravity)?.autoReview);
      return review ? JSON.stringify(review, null, 2).slice(0, 4096) : '';
    },
    isTransformedPromptEcho: isAgyTransformedPromptEcho,
    backgroundReplyEndsWithUsage: true,
    cancelStopsDetachedCommands: true,
    agentTaskControl: true,
    hasPendingWake: hasAgyPendingWake,
    hasActiveWork: hasAgyActiveWork,
    scheduleTool: agyScheduleTool,
    liveScheduledTasks: readAgyLiveScheduledTasks,
    commandOwnership: agyCommandOwnership,
  },
  qwen: {
    ...DEFAULT_ACP_SESSION_PROVIDER_POLICY,
    goalReader: 'qwen',
    normalizeUpdate: update => normalizeQwenGoalUpdate(normalizeAirUpdate(update)),
    backgroundTurnRequest: '_qwencode/start_turn',
    backgroundNotificationId: update => {
      const meta = update._meta;
      if (update.sessionUpdate !== 'agent_message_chunk' || meta?.source !== 'background_notification'
        || meta.qwenDiscreteMessage !== true) return null;
      const task = dataRecord(meta.backgroundTask);
      return typeof task?.taskId === 'string' && task.taskId.length > 0 && task.taskId.length <= 256
        && ['agent', 'monitor', 'shell'].includes(String(task.kind)) ? task.taskId : null;
    },
  },
  // This adapter translates set into "/goal <text>" internally.
  claude: { ...DEFAULT_ACP_SESSION_PROVIDER_POLICY, asyncTaskEvents: true, reservedGoalText: 'clear', terminalOutputReplaces: true },
  codex: {
    goalMaxLength: 4000,
    asyncTaskEvents: true,
    commandOwnership,
    terminalOutputReplaces: false,
    contextCompactionText: content => isCodexContextCompactionMessage(contentText(content)),
    isInternalEntry: isCodexInternalEntry,
    isMirroredUserMessage: isCodexMirroredUserMessage,
    isTransformedPromptEcho: () => false,
    isMirroredAssistantMessage: isCodexMirroredAssistantMessage,
    messagePhase: codexMessagePhase,
    normalizeUpdate: normalizeCodexUpdate,
    sanitizeEntries: sanitizeCodexEntries,
    transcriptTurnStart: entry => genericTranscriptTurnStart(entry) && codexInternalUserScope(entry) !== 'entry',
  },
};

function acpSessionProviderPolicy(provider: unknown): Readonly<AcpSessionProviderPolicy> {
  return ACP_SESSION_PROVIDER_POLICIES[String(provider || '').trim().toLowerCase()]
    || DEFAULT_ACP_SESSION_PROVIDER_POLICY;
}

export { acpSessionProviderPolicy };
export type { AcpSessionProviderPolicy };
