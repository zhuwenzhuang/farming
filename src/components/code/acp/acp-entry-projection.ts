import { isChatTurnState, type ChatTurnState } from '../../../../shared/chat-turn-state.js'
import { composerDocumentFromContent, type ComposerDocument } from '../../../../shared/composer-document.js'
import { acpNativeTerminalDisplay, acpNativeTerminalToolFields } from '../../../../shared/acp-native-terminal'
import { isUnavailableAcpPeerReceipt, normalizeAcpPeerMessage, type AcpPeerMessage } from '../../../../shared/acp-peer-message'
import { normalizeAgentHandoffContext, type AgentHandoffContext } from '../../../../shared/agent-handoff-context'
import { normalizeAgentGoal, type AgentGoal } from '../../../../shared/agent-goal'
import { createTwoFilesPatch, diffLines } from 'diff'
import { acpThoughtSummary } from './acp-activity-label'
import type { AcpTerminalDisplay } from './types'

const MAX_RENDERED_DIFF_CHARS = 64 * 1024
const MAX_INLINE_TOOL_DETAIL_CHARS = 4 * 1024

type AcpRecord = Record<string, unknown>

export interface AgentTranscriptAudio {
  id: string
  url: string
  mimeType?: string
  name?: string
}

export interface AgentTranscriptTerminal {
  terminalId: string
  terminal?: AcpTerminalDisplay
}

export interface AgentTranscriptPatchChange {
  path: string
  kind: string
  added: number
  removed: number
  diff?: string
  decision?: string
}

export interface AgentTranscriptUserImage {
  id: string
  url: string
  alt?: string
}

export interface AgentTranscriptUserFile {
  id: string
  name: string
  content?: string
  error?: string
  truncated?: boolean
  uri?: string
  mimeType?: string
  resourceKind?: string
  presentation?: string
  presentationSource?: string
  visualizationMode?: string
  resourceRoot?: string
}

export interface AgentTranscriptLocation {
  path: string
  lineNumber?: number
  column?: number
  endLineNumber?: number
  endColumn?: number
}

export interface AgentTranscriptProcessItem {
  composerRequestId?: string
  document?: ComposerDocument
  id: string
  type: string
  title: string
  createdAt?: number
  lastActivityAt?: number
  detail?: string
  /** Presentation only: the original entry remains readable at its timeline position. */
  repeatsFinalResponse?: boolean
  images?: AgentTranscriptUserImage[]
  audios?: AgentTranscriptAudio[]
  files?: AgentTranscriptUserFile[]
  locations?: AgentTranscriptLocation[]
  status?: string
  kind?: string
  completedSteps?: number
  totalSteps?: number
  currentStep?: string
  detailTruncated?: boolean
  changes?: AgentTranscriptPatchChange[]
  terminalIds?: string[]
  terminals?: AgentTranscriptTerminal[]
  subagentSessionId?: string
  subagentTranscript?: AgentTranscript
  question?: { requestId: string; message: string; status: string; answer: string; fields: Array<{ label: string; answer: string }> }
  collaboration?: AgentTranscriptCollaboration
  peerReceipt?: AcpPeerMessage
  peerMessage?: AcpPeerMessage
}

export interface AgentTranscriptCollaborationState {
  status: string
  message?: string
}

export interface AgentTranscriptCollaboration {
  kind: 'tool' | 'activity'
  tool?: string
  task?: string
  message?: string
  senderThreadId?: string
  messageTruncated?: boolean
  receiverThreadIds?: string[]
  agentsStates?: Record<string, AgentTranscriptCollaborationState>
  threadId?: string
  agentName?: string
  agentPath?: string
  activity?: string
}

export interface AgentTranscriptSubagentState {
  threadId: string
  parentThreadId?: string
  name?: string
  status: 'pendingInit' | 'running' | 'completed' | 'interrupted' | 'errored' | 'shutdown' | 'notFound' | string
}

export interface AgentTranscriptTurn {
  composerRequestId?: string
  id: string
  autonomous?: boolean
  autonomousTrigger?: string
  userDocument?: ComposerDocument
  userMessage: string
  userSource?: AcpPeerMessage
  handoffContext?: AgentHandoffContext
  userImages?: AgentTranscriptUserImage[]
  userFiles?: AgentTranscriptUserFile[]
  userAudios?: AgentTranscriptAudio[]
  resultImages?: AgentTranscriptUserImage[]
  resultFiles?: AgentTranscriptUserFile[]
  resultAudios?: AgentTranscriptAudio[]
  finalMessage: string
  finalMessageId?: string
  completedGoals?: Array<{ id: string; goal: AgentGoal }>
  startedAt: number | null
  completedAt: number | null
  durationMs: number | null
  status: 'inProgress' | 'completed' | 'interrupted' | 'missingFinalReply' | string
  stopReason?: string
  processItems: AgentTranscriptProcessItem[]
}

export interface NativeAgentReference {
  sessionId: string
  title: string
  name: string
  state: string
}

export interface AgentBackgroundTask {
  id: string
  title: string
  command: string
  kind?: 'command' | 'schedule' | 'workflow' | 'subagent'
  wakeAt?: number
  cronExpression?: string
  canStop: boolean
  stopMode?: 'agent'
  taskReference?: string
}

export interface AgentTranscript {
  backgroundCommands?: number
  awaitedTasks?: AgentBackgroundTask[]
  detachedTasks?: AgentBackgroundTask[]
  detachedCommands?: number
  scheduledTasks?: AgentBackgroundTask[]
  scheduledTaskCount?: number
  nextWakeAt?: number | null
  nativeAgentReferences?: NativeAgentReference[]
  parentRuntimeEpoch?: string
  entrySnapshot?: { session: Record<string, unknown>; entries: Record<string, unknown>[]; order: string[] }
  historyPage?: boolean
  includesLatest?: boolean
  canCancel?: boolean
  modelChanges?: Array<{
    id: string
    from: { id: string; name: string }
    to: { id: string; name: string }
    status: 'ready' | 'unavailable'
    afterTurnId: string
  }>
  forkOrigin?: {
    sourceSessionId: string
    status: 'ready' | 'unavailable'
    afterTurnId: string
  } | null
  version?: number
  envelopeVersion?: number
  agentId?: string
  runtimeEpoch?: string
  chatTurn?: ChatTurnState
  fromRevision?: number | null
  replace?: boolean
  settled?: boolean
  available: boolean
  reason?: string
  sessionId: string
  title?: string
  updatedAt?: string
  source?: string
  state?: string
  error?: string
  errorKind?: string
  nextCursor?: string | null
  hasMoreBefore?: boolean
  turnLimit?: number
  revision?: number
  delta?: boolean
  replaceFromTurnId?: string
  stopReason?: string
  truncated?: boolean
  goal?: AgentGoal | null
  plan?: AgentTranscriptProcessItem
  codexSubagents?: {
    version: number
    rootThreadId: string
    revision: number
    agents: AgentTranscriptSubagentState[]
  }
  turns: AgentTranscriptTurn[]
}

interface MutableTurn extends AgentTranscriptTurn {
  internal: boolean
  completeTextResponseIds: Set<string>
  assistantMessages: Array<{ text: string; processItemId: string; phase: string }>
  userImages: AgentTranscriptUserImage[]
  userFiles: AgentTranscriptUserFile[]
  userAudios: AgentTranscriptAudio[]
  resultImages: AgentTranscriptUserImage[]
  resultFiles: AgentTranscriptUserFile[]
  resultAudios: AgentTranscriptAudio[]
}

function record(value: unknown): AcpRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as AcpRecord
    : {}
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

function contentText(content: unknown) {
  const parts = list(content)
    .map(record)
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .filter(text => text.length > 0)
  let joined = ''
  for (const part of parts) {
    if (!joined) {
      joined = part
      continue
    }
    const separator = /\s$/.test(joined) || /^\s/.test(part) ? '' : '\n\n'
    joined += `${separator}${part}`
  }
  return joined.trim()
}

function thoughtTitle(detail: string) {
  const summary = acpThoughtSummary(detail, 120)
  if (summary) return summary
  const firstLine = detail.split(/\r?\n/)
    .map(line => line.trim())
    .find(Boolean)
    ?.replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[\s>*_`#-]+|[\s*_`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim() || ''
  if (!firstLine || firstLine.toLowerCase() === 'reasoning') return 'Reasoning'
  return firstLine.length <= 120 ? firstLine : `${firstLine.slice(0, 119).trimEnd()}…`
}

function isInternalCompactionMessage(text: string) {
  const trimmed = text.trim()
  return /^(?:#{1,3}\s*)?(?:\*{1,2}|_{1,2})?Handoff Summary(?:\*{1,2}|_{1,2})?(?:[ \t]*:|[ \t]*(?:\r?\n|$))/i.test(trimmed)
    || /^Another language model started to solve this problem and produced a summary\b/i.test(trimmed)
}

function visibleAssistantText(text: string) {
  if (isInternalCompactionMessage(text)) return ''
  return text
    .replace(/\s*\*?Context compacted(?: to fit the model's context window)?\.\*?\s*/gi, '')
    .trim()
}

function codexMessagePhase(entry: AcpRecord) {
  return stringValue(record(record(entry._meta).codex).phase).trim().toLowerCase()
}

function isSteerEntry(entry: AcpRecord) {
  return record(record(entry._meta).farming).steer === true
    || record(record(entry._meta).codex).steer === true
}

function continuousAssistantEntries(values: unknown[]): AcpRecord[] {
  const entries: AcpRecord[] = []
  let messageIndex = -1
  for (const value of values) {
    const entry = record(value)
    if (entry.type === 'message' && entry.role === 'user' && isSteerEntry(entry)) {
      entries.push(entry)
      continue
    }
    const previous = entries[messageIndex]
    const assistant = entry.role === 'assistant' && (entry.type === 'message' || entry.type === 'thought')
      && Boolean(stringValue(entry.messageId)) && !entry.sessionMessage
    if (assistant && previous && entry.messageId === previous.messageId && entry.type === previous.type
      && entry.internal === previous.internal && entry.internalScope === previous.internalScope
      && codexMessagePhase(entry) === codexMessagePhase(previous)) {
      // Steer receipt can split one native message inside a Markdown token.
      // Join its exact content before rendering, retaining the first identity
      // and the intervening Steers after it. Stored event order is untouched.
      const content = [...list(previous.content)]
      const continuation = list(entry.content)
      const tail = record(content[content.length - 1])
      const head = record(continuation[0])
      if (tail.type === 'text' && head.type === 'text') {
        content[content.length - 1] = { ...tail, text: stringValue(tail.text) + stringValue(head.text) }
        content.push(...continuation.slice(1))
      } else {
        content.push(...continuation)
      }
      entries[messageIndex] = { ...previous, content,
        ...(entry.transcriptContentTruncated === true ? { transcriptContentTruncated: true } : {}),
      }
      continue
    }
    messageIndex = assistant ? entries.length : -1
    entries.push(entry)
  }
  return entries
}

function diffBlocks(content: unknown) {
  return list(content)
    .map(record)
    .filter(block => block.type === 'diff' && typeof block.path === 'string' && block.path.trim())
}

function diffAction(block: AcpRecord) {
  const kind = stringValue(record(block._meta).kind).trim().toLowerCase()
  if (['add', 'added', 'create', 'created'].includes(kind)) return 'Added'
  if (['delete', 'deleted', 'remove', 'removed'].includes(kind)) return 'Deleted'
  if (['move', 'moved'].includes(kind)) return 'Moved'
  if (['rename', 'renamed'].includes(kind)) return 'Renamed'
  return 'Updated'
}

function boundedDiffText(value: unknown) {
  const text = stringValue(value)
  if (text.length <= MAX_RENDERED_DIFF_CHARS) return text
  return `${text.slice(0, MAX_RENDERED_DIFF_CHARS)}\n\n[Diff detail truncated]`
}

function renderedDiffText(block: AcpRecord) {
  const path = stringValue(block.path).trim()
  const oldText = stringValue(block.oldText)
  const newText = stringValue(block.newText)
  const patch = createTwoFilesPatch(path, path, oldText, newText, 'before', 'after', { context: 3 })
  return `File: ${path}\n${boundedDiffText(patch)}`.trim()
}

function patchSummaryText(content: unknown) {
  return diffBlocks(content)
    .map(block => `${diffAction(block)} ${stringValue(block.path).trim()}`)
    .join('\n')
}

function patchLineStats(oldText: string, newText: string) {
  return diffLines(oldText, newText).reduce((stats, part) => {
    const count = Number(part.count || 0)
    if (part.added) stats.added += count
    if (part.removed) stats.removed += count
    return stats
  }, { added: 0, removed: 0 })
}

function patchChanges(content: unknown, decisions: AcpRecord = {}): AgentTranscriptPatchChange[] {
  return diffBlocks(content).map(block => {
    const path = stringValue(block.path).trim()
    const oldText = stringValue(block.oldText)
    const newText = stringValue(block.newText)
    const stats = patchLineStats(oldText, newText)
    return {
      path,
      kind: diffAction(block).toLowerCase(),
      added: stats.added,
      removed: stats.removed,
      diff: boundedDiffText(createTwoFilesPatch(path, path, oldText, newText, 'before', 'after', { context: 3 })),
      ...(stringValue(decisions[path]) ? { decision: stringValue(decisions[path]) } : {}),
    }
  })
}

function jsonText(value: unknown) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function toolContentText(content: unknown) {
  return list(content).map(value => {
    const block = record(value)
    if (block.type === 'content') {
      const inner = record(block.content)
      if (inner.type === 'text') return stringValue(inner.text)
      if (inner.type === 'resource_link') return [inner.name, inner.uri].filter(Boolean).join(' — ')
      if (inner.type === 'resource') return jsonText(inner.resource)
      if (inner.type === 'image') return `[Image: ${stringValue(inner.mimeType) || 'image'}]`
      if (inner.type === 'audio') return `[Audio: ${stringValue(inner.mimeType) || 'audio'}]`
      return jsonText(inner)
    }
    if (block.type === 'diff') return renderedDiffText(block)
    if (block.type === 'text') return stringValue(block.text)
    if (block.type === 'image' || block.type === 'audio') return ''
    if (block.type === 'resource_link') return [block.name, block.uri].map(stringValue).filter(Boolean).join(' — ')
    if (block.type === 'resource') return jsonText(block.resource)
    return jsonText(block)
  }).filter(Boolean).join('\n\n').trim()
}

function rawToolResultContent(entry: AcpRecord) {
  const output = record(entry.rawOutput)
  const result = record(output.result)
  if (Array.isArray(result.content)) return result.content
  if (Array.isArray(output.content)) return output.content
  return []
}

function sanitizeToolResultText(text: string) {
  return text
    .replace(/<app_specific_instructions>[\s\S]*?<\/app_specific_instructions>\s*/gi, '')
    .trim()
}

function uniqueByUrl<T extends { url: string }>(items: T[]) {
  const seen = new Set<string>()
  return items.filter(item => {
    if (!item.url || seen.has(item.url)) return false
    seen.add(item.url)
    return true
  })
}

function contentImages(content: unknown, prefix: string): AgentTranscriptUserImage[] {
  return list(content).map(record)
    .filter(block => (
      block.type === 'image'
      && (
        (typeof block.data === 'string' && block.data)
        || (typeof block.url === 'string' && block.url)
      )
    ))
    .map((block, index) => ({
      id: `${prefix}-image-${index + 1}`,
      url: typeof block.url === 'string' && block.url
        ? block.url
        : `data:${stringValue(block.mimeType) || 'image/png'};base64,${block.data as string}`,
      alt: 'Image',
    }))
}

function contentAudios(content: unknown, prefix: string): AgentTranscriptAudio[] {
  return list(content).map(record)
    .filter(block => (
      block.type === 'audio'
      && (
        (typeof block.data === 'string' && block.data)
        || (typeof block.url === 'string' && block.url)
      )
    ))
    .map((block, index) => ({
      id: `${prefix}-audio-${index + 1}`,
      url: typeof block.url === 'string' && block.url
        ? block.url
        : `data:${stringValue(block.mimeType) || 'audio/mpeg'};base64,${block.data as string}`,
      mimeType: stringValue(block.mimeType) || 'audio/mpeg',
      name: stringValue(block.name) || `Audio ${index + 1}`,
    }))
}

function contentFiles(content: unknown, prefix: string): AgentTranscriptUserFile[] {
  return list(content).flatMap((value, index) => {
    const block = record(value)
    if (block.type === 'resource_link') {
      let uri = stringValue(block.uri)
      const farming = record(record(block._meta).farming)
      const trustedInlineVisualization = farming.presentation === 'inline-visualization'
        && farming.source === 'codex-host-directive'
        && Number(farming.version) === 1
      if (trustedInlineVisualization && uri.startsWith('farming-unavailable:') && stringValue(farming.requestedPath).startsWith('/')) uri = `file://${encodeURI(stringValue(farming.requestedPath)).replace(/#/g, '%23').replace(/\?/g, '%3F')}`
      return [{
        id: `${prefix}-resource-link-${index + 1}`,
        name: stringValue(block.name || uri) || 'Resource',
        content: uri,
        uri,
        mimeType: stringValue(block.mimeType),
        resourceKind: 'link',
        ...(trustedInlineVisualization ? {
          presentation: 'inline-visualization',
          presentationSource: 'codex-host-directive',
          visualizationMode: stringValue(farming.mode),
          resourceRoot: stringValue(farming.resourceRoot),
        } : {}),
        ...(uri.startsWith('farming-unavailable:') ? { error: 'Visualization file is unavailable or invalid' } : {}),
      }]
    }
    if (block.type !== 'resource' || !block.resource) return []
    const resource = record(block.resource)
    return [{
      id: `${prefix}-resource-${index + 1}`,
      name: stringValue(resource.name || resource.uri) || 'Resource',
      content: stringValue(resource.text || resource.uri),
      uri: stringValue(resource.uri),
      mimeType: stringValue(resource.mimeType),
      resourceKind: resource.blob ? 'blob' : 'embedded',
      ...(resource.blob ? { error: `[Binary resource: ${stringValue(resource.mimeType) || 'application/octet-stream'}]` } : {}),
    }]
  })
}

function equivalentJsonText(text: string, value: unknown) {
  const candidate = text.trim()
  if (!candidate || value === undefined || value === null) return false
  if (candidate === jsonText(value).trim()) return true
  try {
    return JSON.stringify(JSON.parse(candidate)) === JSON.stringify(value)
  } catch {
    return false
  }
}

function toolOutputText(entry: AcpRecord) {
  const output = entry.rawOutput
  if (stringValue(entry.kind).toLowerCase() === 'execute' && output && typeof output === 'object' && !Array.isArray(output)) {
    const outputRecord = record(output)
    const stdout = typeof outputRecord.stdout === 'string' ? outputRecord.stdout.trimEnd() : ''
    const stderr = typeof outputRecord.stderr === 'string' ? outputRecord.stderr.trimEnd() : ''
    const sections: string[] = []
    if (stdout) sections.push(stdout)
    if (stderr) sections.push(`stderr\n${stderr}`)
    if (outputRecord.interrupted === true) sections.push('Interrupted')
    if (sections.length > 0) return sections.join('\n\n')
  }
  const rawContent = rawToolResultContent(entry)
  if (rawContent.length > 0) {
    const content = sanitizeToolResultText(toolContentText(rawContent))
    const error = record(output).error
    return [content, error ? `Error\n${jsonText(error)}` : ''].filter(Boolean).join('\n\n')
  }
  return jsonText(output).trim()
}

function detailForTool(entry: AcpRecord) {
  const sections: string[] = []
  const rawInput = jsonText(entry.rawInput).trim()
  const fields = acpNativeTerminalToolFields(entry.nativeTerminal, entry.content, entry.rawOutput)
  let structuredContent = toolContentText(list(fields.content).filter(value => record(value).type !== 'terminal'))
  const rawOutput = toolOutputText({ ...entry, rawOutput: fields.rawOutput })
  if (equivalentJsonText(structuredContent, fields.rawOutput)) structuredContent = ''
  const terminal = acpNativeTerminalDisplay(entry.nativeTerminal)
  if (rawInput) sections.push(`Input\n${rawInput}`)
  if (structuredContent) sections.push(structuredContent)
  if (rawOutput) sections.push(`Output\n${rawOutput}`)
  if (terminal) sections.push(terminal)
  return sections.join('\n\n')
}

function positiveLocationInteger(value: unknown) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : undefined
}

function toolLocations(entry: AcpRecord): AgentTranscriptLocation[] {
  return list(entry.locations).slice(0, 20).flatMap(value => {
    const location = record(value)
    const range = record(location.range)
    const start = record(range.start)
    const end = record(range.end)
    const path = stringValue(location.path || location.uri).trim().slice(0, 1024)
    if (!path) return []
    const lineNumber = positiveLocationInteger(location.lineNumber ?? location.line ?? start.line)
    const column = positiveLocationInteger(location.column ?? start.column)
    const endLineNumber = positiveLocationInteger(location.endLineNumber ?? location.endLine ?? end.line)
    const endColumn = positiveLocationInteger(location.endColumn ?? end.column)
    return [{
      path,
      ...(lineNumber !== undefined ? { lineNumber } : {}),
      ...(column !== undefined ? { column } : {}),
      ...(endLineNumber !== undefined ? { endLineNumber } : {}),
      ...(endColumn !== undefined ? { endColumn } : {}),
    }]
  })
}

function boundedInlineDetail(detail: string) {
  if (detail.length <= MAX_INLINE_TOOL_DETAIL_CHARS) return { detail, detailTruncated: false }
  return {
    detail: `${detail.slice(0, MAX_INLINE_TOOL_DETAIL_CHARS)}\n\n[Open to load full detail]`,
    detailTruncated: true,
  }
}

function planDetail(planValue: unknown) {
  const plan = record(planValue)
  const entries = list(plan.entries).map(record)
  if (entries.length > 0) {
    return entries.map(entry => {
      const status = stringValue(entry.status).toLowerCase()
      const marker = status === 'completed'
        ? 'x'
        : ['in_progress', 'in-progress', 'running'].includes(status)
          ? '>'
          : ' '
      return `[${marker}] ${stringValue(entry.content || entry.title)}`
    }).join('\n')
  }
  if (plan.type === 'markdown') return stringValue(plan.content)
  if (plan.type === 'file') return stringValue(plan.uri)
  return ''
}

function errorTitle(kind: string) {
  if (kind === 'usage-limit') return 'Usage limit reached'
  if (kind === 'authentication') return 'Authentication required'
  if (kind === 'payment') return 'Billing problem'
  if (kind === 'context') return 'Context limit reached'
  if (kind === 'model') return 'Model unavailable'
  if (kind === 'rate-limit') return 'Rate limit reached'
  if (kind === 'network') return 'Connection problem'
  if (kind === 'protocol') return 'ACP protocol error'
  return 'Agent error'
}

function entryCollaboration(entry: AcpRecord): AgentTranscriptCollaboration | undefined {
  const codex = record(record(entry._meta).codex)
  const collaboration = record(codex.collaboration)
  if (Object.keys(collaboration).length > 0) {
    const states = Object.entries(record(collaboration.agentsStates)).reduce<Record<string, AgentTranscriptCollaborationState>>(
      (result, [threadId, value]) => {
        const state = record(value)
        result[threadId] = {
          status: stringValue(state.status),
          ...(stringValue(state.message) ? { message: stringValue(state.message) } : {}),
        }
        return result
      },
      {},
    )
    return {
      kind: 'tool',
      tool: stringValue(collaboration.tool),
      task: stringValue(collaboration.task),
      message: stringValue(collaboration.message),
      messageTruncated: collaboration.messageTruncated === true,
      senderThreadId: stringValue(collaboration.senderThreadId),
      receiverThreadIds: list(collaboration.receiverThreadIds).map(stringValue).filter(Boolean),
      agentsStates: states,
    }
  }
  const subagent = record(codex.subagent)
  if (Object.keys(subagent).length > 0) {
    return {
      kind: 'activity',
      threadId: stringValue(subagent.threadId),
      agentPath: stringValue(subagent.path),
      activity: stringValue(subagent.activity),
    }
  }
  return undefined
}

function compactionTitle(status: unknown): string {
  if (status === 'completed') return 'Context compacted'
  if (status === 'cancelled' || status === 'failed') return 'Context compaction interrupted'
  return 'Compacting context'
}

function transcriptQuestion(entry: AcpRecord): NonNullable<AgentTranscriptProcessItem['question']> {
  const fields = list(entry.fields).map(record).map(field => ({
    label: stringValue(field.label), answer: stringValue(field.answer),
  }))
  let answer = stringValue(entry.answer)
  // Older checkpoints stored a serialized form response and no field titles.
  if (!fields.length && answer.trimStart().startsWith('{')) {
    try {
      const values = Object.entries(record(JSON.parse(answer)))
      for (const [name, value] of values) {
        fields.push({ label: /^question_\d+$/.test(name) ? '' : name,
          answer: Array.isArray(value) ? value.join('\n') : stringValue(value) })
      }
      answer = ''
    } catch { /* Preserve a plain-text answer beginning with a brace. */ }
  }
  return { requestId: stringValue(entry.id), status: stringValue(entry.status), fields, answer,
    message: entry.messageIsInstructions === true && fields[0]?.label ? fields[0].label : stringValue(entry.message) }
}

function processEntry(entry: AcpRecord): AgentTranscriptProcessItem | null {
  if (entry.type === 'status') {
    return { id: stringValue(entry.id), type: 'progress', title: stringValue(entry.title), detail: [stringValue(entry.title), stringValue(entry.description)].filter(Boolean).join('\n\n'), status: stringValue(entry.status) }
  }
  if (entry.type === 'question') {
    const question = transcriptQuestion(entry)
    return { id: question.requestId, type: 'question', title: question.message, status: question.status, question }
  }
  if (entry.type === 'error') {
    const kind = stringValue(entry.kind) || 'unknown'
    return { id: stringValue(entry.id), type: 'error', kind, title: errorTitle(kind), detail: stringValue(entry.message), status: 'failed' }
  }
  if (entry.type === 'thought') {
    const detail = contentText(entry.content)
    return detail ? { id: stringValue(entry.id), type: 'thought', title: thoughtTitle(detail), detail, status: 'completed' } : null
  }
  if (entry.type === 'tool') {
    const subagent = record(record(entry._meta).subagent_session_info)
    const contextCompaction = record(entry._meta).contextCompaction === true
    const collaboration = entryCollaboration(entry)
    const terminalIds = list(entry.content).map(record)
      .filter(block => block.type === 'terminal' && block.terminalId && block.terminalId !== record(entry.nativeTerminal).id)
      .map(block => stringValue(block.terminalId))
    const richContent = list(entry.content).map(record).flatMap(block => {
      if (block.type === 'content' && block.content) return [block.content]
      if (['image', 'audio', 'resource_link', 'resource'].includes(stringValue(block.type))) {
        return [block]
      }
      return []
    })
    const rawContent = rawToolResultContent(entry)
    const mediaContent = [...richContent, ...rawContent]
    const prefix = stringValue(entry.id) || 'tool'
    const images = uniqueByUrl(contentImages(mediaContent, prefix))
    const audios = uniqueByUrl(contentAudios(mediaContent, prefix))
    const files = contentFiles(mediaContent, prefix)
    const locations = toolLocations(entry)
    const patchSummary = stringValue(entry.transcriptPatchSummary) || patchSummaryText(entry.content)
    const changes = Array.isArray(entry.transcriptChanges)
      ? entry.transcriptChanges.map(record).map(change => ({
        path: stringValue(change.path),
        kind: stringValue(change.kind),
        added: Number(change.added || 0),
        removed: Number(change.removed || 0),
        ...(typeof change.diff === 'string' ? { diff: change.diff } : {}),
        ...(stringValue(change.decision) ? { decision: stringValue(change.decision) } : {}),
      }))
      : patchChanges(entry.content, record(record(entry._meta).farming_patch_decisions))
    const inline = typeof entry.transcriptDetail === 'string'
      ? { detail: entry.transcriptDetail, detailTruncated: entry.transcriptDetailTruncated === true }
      : boundedInlineDetail([patchSummary, detailForTool(entry)].filter(Boolean).join('\n\n'))
    const subagentSessionId = stringValue(subagent.session_id)
    return {
      id: stringValue(entry.id),
      type: contextCompaction
        ? 'compaction'
        : subagentSessionId
          ? 'subagent'
          : patchSummary
            ? 'patch'
            : collaboration
              ? 'collaboration'
              : 'tool',
      kind: stringValue(entry.kind) || 'other',
      title: contextCompaction
        ? compactionTitle(entry.status)
        : stringValue(entry.title) || 'Tool',
      detail: [subagentSessionId ? `Session ${subagentSessionId}` : '', inline.detail].filter(Boolean).join('\n\n'),
      detailTruncated: inline.detailTruncated,
      status: stringValue(entry.status),
      ...(Number.isFinite(Number(entry.lastActivityAt)) && Number(entry.lastActivityAt) > 0
        ? { lastActivityAt: Number(entry.lastActivityAt) }
        : {}),
      ...(terminalIds.length > 0 ? { terminalIds } : {}),
      ...(subagentSessionId ? { subagentSessionId } : {}),
      ...(collaboration ? { collaboration } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(audios.length > 0 ? { audios } : {}),
      ...(files.length > 0 ? { files } : {}),
      ...(locations.length > 0 ? { locations } : {}),
      ...(changes.length > 0 ? { changes } : {}),
    }
  }
  if (entry.type === 'plan') {
    const detail = planDetail(entry.plan)
    if (!detail) return null
    const items = list(record(entry.plan).entries).map(record)
    const completedSteps = items.filter(item => item.status === 'completed').length
    const currentStep = items.find(item => ['in_progress', 'running'].includes(stringValue(item.status)))
    return {
      id: stringValue(entry.id), type: 'plan', title: 'Plan', detail,
      status: items.length > 0 && items.every(item => item.status === 'completed') ? 'completed' : 'running',
      completedSteps, totalSteps: items.length, currentStep: stringValue(currentStep?.content || currentStep?.title),
    }
  }
  if (entry.type === 'compaction') {
    const content = list(entry.content)
    const prefix = stringValue(entry.id) || 'compaction'
    const images = contentImages(content, prefix)
    const audios = contentAudios(content, prefix)
    const files = contentFiles(content, prefix)
    return {
      id: stringValue(entry.id), type: 'compaction',
      title: compactionTitle(entry.status),
      detail: [stringValue(entry.summary), stringValue(entry.error)].filter(Boolean).join('\n\n'), status: stringValue(entry.status) || 'completed',
      ...(images.length ? { images } : {}), ...(audios.length ? { audios } : {}), ...(files.length ? { files } : {}),
    }
  }
  return null
}

function hasExplicitOutputMedia(value: unknown, depth = 0): boolean {
  if (depth > 4) return false
  if (Array.isArray(value)) return value.some(item => hasExplicitOutputMedia(item, depth + 1))
  const item = record(value)
  const type = stringValue(item.type).toLowerCase()
  if (type === 'input_image' || type === 'inputimage') return true
  return ['content', 'content_items', 'contentItems', 'output', 'result']
    .some(field => hasExplicitOutputMedia(item[field], depth + 1))
}

function isDefaultVisibleMediaTool(entry: AcpRecord) {
  if (entry.type !== 'tool') return false
  if (entry.explicitOutputMedia === true) return true
  if (hasExplicitOutputMedia(entry.rawOutput)) return true
  if (entry.generatedMedia === true) return true
  const title = stringValue(entry.title).trim().toLowerCase()
  const id = stringValue(entry.id).trim().toLowerCase()
  const output = record(entry.rawOutput)
  return id.startsWith('ig_')
    || title === 'image generation'
    || title === 'audio generation'
    || Boolean(stringValue(output.savedPath).includes('/generated_images/'))
}

function emptyTurn(id: string, internal: boolean): MutableTurn {
  return {
    id, internal, userMessage: '', userImages: [], userFiles: [], userAudios: [],
    completeTextResponseIds: new Set(),
    resultImages: [], resultFiles: [], resultAudios: [], finalMessage: '',
    startedAt: null, completedAt: null, durationMs: null, status: 'completed', processItems: [], assistantMessages: [],
  }
}

function hasFinalAssistantResult(turn: AgentTranscriptTurn) {
  return Boolean(
    turn.finalMessage.trim()
    || turn.resultImages?.length
    || turn.resultAudios?.length
    || turn.resultFiles?.length
    || turn.processItems.some(item => item.type === 'answer'),
  )
}

function finishTurn(turn: MutableTurn | null, keepTailAsProgress: boolean, partial = false): AgentTranscriptTurn | null {
  if (!turn) return null
  let answerIndex = -1
  for (let index = turn.processItems.length - 1; index >= 0; index -= 1) {
    if (turn.processItems[index]!.type !== 'answer') continue
    answerIndex = index
    break
  }
  // Live continuation stays after the answer that preceded it. Once settled,
  // the newest answer keeps the usual direct result presentation; all earlier
  // segments remain in the ordered activity disclosure.
  if (!partial && answerIndex >= 0 && (!keepTailAsProgress || answerIndex === turn.processItems.length - 1)) {
    const answer = turn.processItems[answerIndex]!
    turn.processItems.splice(answerIndex, 1)
    turn.finalMessage = answer.detail || ''
    turn.finalMessageId = answer.id
    turn.resultImages = uniqueByUrl([...turn.resultImages, ...(answer.images || [])])
    turn.resultAudios = uniqueByUrl([...turn.resultAudios, ...(answer.audios || [])])
    turn.resultFiles.push(...(answer.files || []))
  }
  const lastAssistant = turn.assistantMessages[turn.assistantMessages.length - 1]
  const lastProcess = [...turn.processItems].reverse().find(item => item.type !== 'peer-receipt')
  const answerText = turn.finalMessage.trim().replace(/\r\n/g, '\n')
  const duplicateError = answerText && turn.processItems.some(item => {
    if (item.type !== 'error') return false
    const errorText = stringValue(item.detail).trim().replace(/\r\n/g, '\n')
    return errorText === answerText || errorText.replace(/^Internal error:\s*/i, '') === answerText
  })
  if (duplicateError) turn.finalMessage = ''
  if (turn.internal && lastAssistant?.text) {
    turn.finalMessage = lastAssistant.text
  } else if (!turn.finalMessage && !keepTailAsProgress && lastAssistant?.text && lastAssistant.processItemId
    && lastAssistant.phase !== 'commentary'
    && lastProcess?.id === lastAssistant.processItemId
    && (lastProcess.images || []).length === 0 && (lastProcess.audios || []).length === 0 && (lastProcess.files || []).length === 0) {
    turn.finalMessage = lastAssistant.text
    turn.finalMessageId = lastAssistant.processItemId
    turn.processItems.splice(turn.processItems.indexOf(lastProcess), 1)
  }
  if (partial && turn.processItems.some(item => item.type !== 'peer-receipt')) {
    turn.status = 'partial'
  } else if (hasFinalAssistantResult(turn)) {
    turn.status = 'completed'
  } else if (turn.processItems.some(item => item.type !== 'peer-receipt')) {
    turn.status = 'missingFinalReply'
  }
  if (['cancelled', 'canceled', 'stopped', 'max_tokens', 'max_turn_requests', 'refusal', 'error', 'failed', 'cancel_error'].includes(turn.stopReason || '')) turn.status = 'interrupted'
  if (!keepTailAsProgress && !partial && turn.status === 'completed' && turn.finalMessage
    && turn.completeTextResponseIds.has(turn.finalMessageId || '')
    && !turn.resultImages.length && !turn.resultAudios.length && !turn.resultFiles.length) {
    // Native background completion may produce a second, independent reply.
    // Never deduplicate the event stream or mistake a growing delta for a replay.
    // Only offer a lossless disclosure after a complete final response is known.
    for (let index = turn.processItems.length - 1; index >= 0; index -= 1) {
      const item = turn.processItems[index]!
      if (['user-steer', 'peer-message', 'peer-receipt', 'question'].includes(item.type)) break
      if (turn.completeTextResponseIds.has(item.id) && item.detail === turn.finalMessage
        && !item.detailTruncated && !item.images?.length && !item.audios?.length && !item.files?.length) {
        item.repeatsFinalResponse = true
      }
    }
  }
  const { internal, assistantMessages: _assistantMessages, completeTextResponseIds: _completeTextResponseIds, ...finished } = turn
  if (internal) finished.processItems = []
  return finished.userSource || finished.userMessage || finished.finalMessage || finished.userImages.length > 0
    || finished.userAudios.length > 0 || finished.userFiles.length > 0
    || finished.resultImages.length > 0 || finished.resultAudios.length > 0 || finished.resultFiles.length > 0
    || finished.processItems.length > 0 || Boolean(finished.completedGoals?.length)
    || finished.autonomous === true
    ? finished
    : null
}

function projectBackgroundTasks(value: unknown): AgentBackgroundTask[] {
  return list(value).map(record).filter(task => typeof task.id === 'string' && typeof task.title === 'string')
    .map(task => {
      const wakeAt = Number(task.wakeAt)
      const kind = task.kind === 'schedule' || task.kind === 'command' || task.kind === 'workflow' || task.kind === 'subagent'
        ? task.kind
        : undefined
      return {
        id: stringValue(task.id),
        title: stringValue(task.title),
        command: stringValue(task.command),
        canStop: task.canStop === true,
        ...(kind ? { kind } : {}),
        ...(Number.isFinite(wakeAt) && wakeAt > 0 ? { wakeAt } : {}),
        ...(typeof task.cronExpression === 'string' && task.cronExpression ? { cronExpression: task.cronExpression } : {}),
        ...(task.stopMode === 'agent' ? { stopMode: 'agent' as const, taskReference: stringValue(task.taskReference) } : {}),
      }
    })
}

export function projectAcpTranscript(sessionValue: unknown, options: { maxTurns?: number } = {}): AgentTranscript {
  const session = record(sessionValue)
  const sessionEntries = list(session.entries)
  const answerMessageIds = new Set(sessionEntries.map(record)
    .filter(entry => entry.type === 'question' && entry.status === 'answered' && !entry.internal
      && typeof entry.answerMessageId === 'string' && entry.answerMessageId)
    .map(entry => entry.answerMessageId))
  const historicalPlanEntry = [...sessionEntries].reverse().map(record).find(entry => entry.type === 'plan')
  const hasPlanSnapshot = Object.prototype.hasOwnProperty.call(session, 'plan')
  const planValue = hasPlanSnapshot ? session.plan : historicalPlanEntry?.plan
  const plan = planValue == null
    ? undefined
    : processEntry({
        id: stringValue(record(planValue).planId) || stringValue(historicalPlanEntry?.id) || 'active-plan',
        type: 'plan',
        plan: planValue,
      }) || undefined
  const turns: AgentTranscriptTurn[] = []
  let current: MutableTurn | null = null
  let sequence = 0
  const includesLatest = session.includesLatest !== false && !record(session.entryPatch).pageCursor
  const activeSession = includesLatest && ['working', 'waiting-for-permission', 'waiting-for-input', 'interrupting'].includes(stringValue(session.state))
  const flush = (keepTailAsProgress = false, partial = false) => {
    const finished = finishTurn(current, keepTailAsProgress, partial)
    if (finished) turns.push(finished)
    current = null
  }
  for (const value of continuousAssistantEntries(sessionEntries)) {
    const entry = record(value)
    if (entry.internalScope === 'entry') continue
    if (entry.type === 'message' && entry.role === 'user' && answerMessageIds.has(entry.messageId)) continue
    if (isUnavailableAcpPeerReceipt(entry)) {
      if (current?.internal) flush()
      const entryId = stringValue(entry.id) || String(++sequence)
      if (!current) current = emptyTurn(`acp-turn-${entryId}`, false)
      current.processItems.push({
        id: `acp-receipt-${entryId}`, type: 'peer-receipt', title: 'Agent message received',
        peerReceipt: normalizeAcpPeerMessage(record(entry._meta).peerMessage) || undefined,
      })
      continue
    }
    if (entry.type === 'autonomous_turn') {
      flush()
      const entryId = stringValue(entry.id) || String(++sequence)
      current = emptyTurn(`acp-turn-${entryId}`, false)
      current.autonomous = true
      current.autonomousTrigger = stringValue(entry.trigger) || 'background'
      current.startedAt = entry.turnStartedAt == null ? null : Number(entry.turnStartedAt)
      current.stopReason = stringValue(entry.turnStopReason)
      current.completedAt = entry.turnCompletedAt == null ? null : Number(entry.turnCompletedAt)
      current.durationMs = Number.isFinite(Number(entry.turnDurationMs)) ? Number(entry.turnDurationMs) : null
      continue
    }
    if (entry.type === 'message' && entry.role === 'user') {
      if (isSteerEntry(entry) && current) {
        const peer = normalizeAcpPeerMessage(record(entry._meta).peerMessage)
        const entryId = stringValue(entry.id) || String(++sequence)
        current.processItems.push({
          id: `acp-steer-${entryId}`,
          type: peer ? 'peer-message' : 'user-steer',
          composerRequestId: stringValue(record(entry._meta).composerRequestId) || undefined,
          title: peer ? 'Agent message received' : 'Steering update',
          ...(peer ? { peerMessage: peer } : {}),
          ...(Number.isFinite(Number(entry.createdAt)) ? { createdAt: Number(entry.createdAt) } : {}),
          detail: contentText(entry.content),
          document: composerDocumentFromContent(entry.content),
          images: contentImages(entry.content, entryId),
          audios: contentAudios(entry.content, entryId),
          files: contentFiles(entry.content, entryId),
          status: 'completed',
        })
        continue
      }
      // Receipt starts a presentation segment, not a completed execution.
      const peer = normalizeAcpPeerMessage(record(entry._meta).peerMessage)
      const continuesExecution = Boolean(peer) && current?.completedAt == null && !current?.stopReason
      flush(continuesExecution, continuesExecution)
      const entryId = stringValue(entry.id) || String(++sequence)
      current = emptyTurn(`acp-turn-${entryId}`, entry.internal === true)
      current.startedAt = entry.turnStartedAt == null ? null : Number(entry.turnStartedAt)
      current.stopReason = stringValue(entry.turnStopReason)
      current.completedAt = entry.turnCompletedAt == null ? null : Number(entry.turnCompletedAt)
      current.durationMs = Number.isFinite(Number(entry.turnDurationMs)) ? Number(entry.turnDurationMs) : null
      if (!entry.internal) {
        current.userSource = normalizeAcpPeerMessage(record(entry._meta).peerMessage) || undefined
        current.handoffContext = normalizeAgentHandoffContext(record(entry._meta).farmingHandoff) || undefined
        current.composerRequestId = stringValue(record(entry._meta).composerRequestId) || undefined
        current.userMessage = contentText(entry.content)
        current.userDocument = composerDocumentFromContent(entry.content)
        current.userImages = contentImages(entry.content, entryId)
        current.userAudios = contentAudios(entry.content, entryId)
        current.userFiles = contentFiles(entry.content, entryId)
      }
      continue
    }
    if (!current) current = emptyTurn(`acp-segment-${++sequence}`, entry.internal === true)
    if (entry.internal === true && !current.internal) {
      flush()
      current = emptyTurn(`acp-segment-${++sequence}`, true)
    }
    if (entry.type === 'message' && entry.role === 'assistant') {
      const text = visibleAssistantText(contentText(entry.content))
      const phase = codexMessagePhase(entry)
      const prefix = stringValue(entry.id) || String(++sequence)
      const images = contentImages(entry.content, prefix)
      const audios = contentAudios(entry.content, prefix)
      const files = contentFiles(entry.content, prefix)
      const completeText = entry.transcriptContentTruncated !== true
        && list(entry.content).length > 0 && list(entry.content).every(block => record(block).type === 'text')
      if (phase === 'final_answer' && (text || images.length > 0 || audios.length > 0 || files.length > 0)) {
        if (completeText) current.completeTextResponseIds.add(`acp-answer-${prefix}`)
        current.processItems.push({
          id: `acp-answer-${prefix}`, type: 'answer', title: 'Earlier answer', detail: text, status: 'completed',
          ...(images.length > 0 ? { images } : {}), ...(audios.length > 0 ? { audios } : {}), ...(files.length > 0 ? { files } : {}),
        })
        continue
      }
      const processItemId = text ? `acp-progress-${prefix}` : ''
      if (completeText) current.completeTextResponseIds.add(processItemId)
      current.assistantMessages.push({ text, processItemId, phase })
      if (!current.internal && (text || images.length > 0 || audios.length > 0 || files.length > 0)) {
        current.processItems.push({
          id: processItemId, type: 'progress', title: 'Progress update', detail: text, status: 'completed',
          ...(images.length > 0 ? { images } : {}), ...(audios.length > 0 ? { audios } : {}), ...(files.length > 0 ? { files } : {}),
        })
      }
      continue
    }
    if (current.internal || entry.internal === true) continue
    if (entry.type === 'goal_completion') {
      const goal = normalizeAgentGoal(entry.goal)
      if (goal?.status === 'complete') {
        (current.completedGoals ??= []).push({ id: stringValue(entry.id), goal })
      }
      continue
    }
    if (entry.type === 'plan') continue
    const process = processEntry(entry)
    if (process?.type === 'thought' && entry.transcriptContentTruncated !== true
      && list(entry.content).length > 0 && list(entry.content).every(block => record(block).type === 'text')) {
      current.completeTextResponseIds.add(process.id)
    }
    if (process && isDefaultVisibleMediaTool(entry)) {
      current.resultImages = uniqueByUrl([...current.resultImages, ...(process.images || [])])
      current.resultAudios = uniqueByUrl([...current.resultAudios, ...(process.audios || [])])
      current.resultFiles.push(...(process.files || []))
      current.processItems.push({ ...process, images: undefined, audios: undefined, files: undefined })
    } else if (process) {
      current.processItems.push(process)
    }
  }
  // A page boundary is not a Turn boundary. Keep all stage answers in place
  // until the covered range actually includes this Turn's end.
  if (current && includesLatest && !activeSession) current.stopReason ||= stringValue(session.stopReason)
  flush(activeSession || !includesLatest, !includesLatest)

  const lastTurn: AgentTranscriptTurn | undefined = turns[turns.length - 1]
  if (lastTurn && !includesLatest) {
    lastTurn.status = 'partial'
  }
  if (lastTurn && activeSession) {
    lastTurn.status = 'inProgress'
  } else if (lastTurn && includesLatest && !lastTurn.stopReason
    && ['cancelled', 'canceled', 'max_tokens', 'max_turn_requests', 'refusal', 'error', 'failed', 'stopped', 'cancel_error']
      .includes(stringValue(session.stopReason).toLowerCase())) {
    lastTurn.status = 'interrupted'
  }
  // Result presence and stream termination are separate facts: a final-answer
  // message can still be cut off by cancellation or a provider limit.
  if (lastTurn && includesLatest && !activeSession) lastTurn.stopReason = lastTurn.stopReason || stringValue(session.stopReason)
  const maxTurns = Number.isFinite(Number(options.maxTurns)) ? Math.max(1, Math.floor(Number(options.maxTurns))) : 80
  const visibleTurns = turns.slice(-maxTurns)
  const forkOrigin = record(session.forkOrigin)
  const rawSubagents = record(session.codexSubagents)
  const codexSubagents = Number(rawSubagents.version) === 1
    ? {
        version: 1,
        rootThreadId: stringValue(rawSubagents.rootThreadId),
        revision: Number(rawSubagents.revision || 0),
        agents: list(rawSubagents.agents).slice(0, 128).map(candidate => {
          const agent = record(candidate)
          return {
            threadId: stringValue(agent.threadId),
            parentThreadId: stringValue(agent.parentThreadId) || undefined,
            name: stringValue(agent.name) || undefined,
            status: stringValue(agent.status),
          }
        }).filter(agent => Boolean(agent.threadId && agent.status)),
      }
    : undefined
  return {
    version: 2,
    includesLatest,
    modelChanges: list(session.modelChanges).map(record).map(change => ({
      id: stringValue(change.id),
      from: { id: stringValue(record(change.from).id), name: stringValue(record(change.from).name) },
      to: { id: stringValue(record(change.to).id), name: stringValue(record(change.to).name) },
      status: change.status === 'ready' ? 'ready' as const : 'unavailable' as const,
      afterTurnId: change.afterEntryId ? `acp-turn-${stringValue(change.afterEntryId)}` : '',
    })),
    forkOrigin: typeof forkOrigin.sourceSessionId === 'string' && forkOrigin.sourceSessionId
      ? {
          sourceSessionId: forkOrigin.sourceSessionId,
          status: forkOrigin.status === 'ready' ? 'ready' : 'unavailable',
          afterTurnId: forkOrigin.afterEntryId ? `acp-turn-${stringValue(forkOrigin.afterEntryId)}` : '',
        }
      : null,
    available: visibleTurns.length > 0,
    parentRuntimeEpoch: stringValue(session.parentRuntimeEpoch),
    nativeAgentReferences: list(session.nativeAgentReferences).map(record).map(child => ({
      sessionId: stringValue(child.sessionId), title: stringValue(child.title), name: stringValue(child.name), state: stringValue(child.state),
    })).filter(child => child.sessionId && child.title),
    reason: visibleTurns.length > 0 ? undefined : 'empty-acp-session',
    sessionId: stringValue(session.sessionId), title: stringValue(session.title), updatedAt: stringValue(session.updatedAt),
    canCancel: session.canCancel !== false, source: 'acp', state: stringValue(session.state), error: stringValue(session.error), errorKind: stringValue(session.errorKind),
    revision: Number(session.revision || 0), delta: session.delta === true,
    replaceFromTurnId: session.delta === true ? stringValue(visibleTurns[0]?.id) : '',
    stopReason: stringValue(session.stopReason),
    ...(isChatTurnState(session.chatTurn) ? { chatTurn: session.chatTurn } : {}),
    awaitedTasks: projectBackgroundTasks(session.awaitedTasks),
    detachedTasks: projectBackgroundTasks(session.detachedTasks),
    detachedCommands: Number.isSafeInteger(session.detachedCommands) ? Number(session.detachedCommands) : undefined,
    scheduledTasks: projectBackgroundTasks(session.scheduledTasks),
    scheduledTaskCount: Number.isSafeInteger(session.scheduledTaskCount) ? Number(session.scheduledTaskCount) : undefined,
    nextWakeAt: typeof session.nextWakeAt === 'number' && Number.isFinite(session.nextWakeAt) && session.nextWakeAt > 0
      ? session.nextWakeAt : null,
    backgroundCommands: isChatTurnState(session.chatTurn) && session.chatTurn.status === 'active'
      ? session.chatTurn.backgroundCommands : undefined,
    goal: normalizeAgentGoal(session.goal),
    plan,
    ...(codexSubagents ? { codexSubagents } : {}),
    nextCursor: typeof session.nextCursor === 'string' ? session.nextCursor : null,
    hasMoreBefore: session.hasMoreBefore === true || turns.length > visibleTurns.length,
    turnLimit: maxTurns, truncated: session.truncated === true, turns: visibleTurns,
  }
}
