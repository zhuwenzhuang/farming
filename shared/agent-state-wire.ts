import { isChatTurnState, type ChatTurnState } from './chat-turn-state.js'
export type AgentActivityLevel = 'hot' | 'warm' | 'cool' | 'cold'
export type AgentLifecycleStatus = 'pending' | 'running' | 'stopped' | 'dead'
export type ProviderRuntime = 'terminal' | 'acp'

export type AgentSignInHint =
  | { kind: 'host-browser' | 'device-code' }
  | { kind: 'host-key'; alternatives: string[]; configured: boolean }

export interface ProviderConversationForkCapability {
  supported: boolean
  strategy: 'source-session' | 'target-process' | null
  worktreeModes: Array<'same-worktree' | 'new-worktree'>
  requiresRuntimeCapability: boolean
  supportsActiveTurn?: boolean
}

export interface ProviderCapabilitiesWire {
  supportedRuntimes: ProviderRuntime[]
  runtimeSwitch: boolean
  contextWindow?: boolean
  terminalProfile: boolean
  terminalReadingAnchor?: boolean
  terminalComposerInput: 'plain-text' | 'bracketed-paste'
  slashCommandDiscovery: boolean
  goals: boolean
  goalSubmission: {
    terminal: { kind: 'prompt' } | { kind: 'command'; prefix: string }
    acp: { kind: 'prompt' }
  } | null
  conversationFork?: {
    terminal: ProviderConversationForkCapability
    acp: ProviderConversationForkCapability
  }
  terminalSessionFork: boolean
  sessionFork: boolean
  chatRuntime: 'acp' | ''
  supportsChat: boolean
  supportsSteer: boolean
}

export type AgentRuntimeBindingWire =
  | { kind: 'terminal' }
  | { kind: 'acp'; state: string }

export interface RuntimeObservationWire {
  kind: 'codex' | 'claude' | 'shell' | 'process' | 'unknown'
  phase: 'starting' | 'working' | 'waiting' | 'idle' | 'exited' | 'unknown'
  confidence: 'authoritative' | 'high' | 'heuristic'
  source: 'structured-runtime' | 'shell-marker' | 'terminal-observer'
  observerVersion: string
  observedAt: number
}

/** Only Farming-managed delegations have this projection. Forks and Side Chats retain their own identity. */
export interface AgentDelegationWire {
  parentId?: string
  stoppedParentId?: string
  takenOver?: boolean
  slot?: number
  icon?: string
  total: number
  done: number
  running: number
  queued: number
  review: number
  blocked: number
  needsAttention: boolean
}

export const AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH = 80

export interface AgentTaskProgressWire {
  percent: number
  message?: string
  updatedAt: number
}

/**
 * Validates and normalizes an optional single-line task progress message:
 * - `undefined` or whitespace-only -> `undefined` (clears prior message)
 * - multiline, control characters, non-string, or exceeding max length -> `null` (invalid)
 * - bounded single-line text -> trimmed string
 */
export function normalizeTaskProgressMessage(value: unknown): string | undefined | null {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return null
  if (/[\r\n\u2028\u2029\u0000-\u001F\u007F-\u009F]/.test(value)) return null
  const trimmed = value.trim().replace(/ {2,}/g, ' ')
  if (!trimmed) return undefined
  if (Array.from(trimmed).length > AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH) return null
  return trimmed
}

export function isAgentTaskProgressWire(value: unknown): value is AgentTaskProgressWire {
  const progress = record(value)
  return Boolean(
    progress
    && typeof progress.percent === 'number'
    && Number.isInteger(progress.percent)
    && progress.percent >= 0
    && progress.percent <= 100
    && (
      progress.message === undefined
      || (
        typeof progress.message === 'string'
        && progress.message.length > 0
        && normalizeTaskProgressMessage(progress.message) === progress.message
      )
    )
    && finiteNumber(progress.updatedAt)
    && Number.isSafeInteger(progress.updatedAt)
    && progress.updatedAt > 0
  )
}

const SINGLE_RGI_EMOJI_RE = (() => {
  try {
    return new RegExp('^\\p{RGI_Emoji}$', 'v')
  } catch {
    return /^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?){0,7})$/u
  }
})()

/**
 * Normalizes a delegated child icon option:
 * - `'auto'` -> `undefined` (explicit default slot icon)
 * - `'provider'` -> `'provider'`
 * - a single native RGI emoji (with optional VS16 upgrade for text-default pictographs) -> emoji string
 * - any other value -> `null` (invalid)
 */
export function normalizeDelegationIcon(value: unknown): string | undefined | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 32 || /\s/.test(trimmed) || trimmed.includes('\uFE0E')) return null
  const lower = trimmed.toLowerCase()
  if (lower === 'auto') return undefined
  if (lower === 'provider') return 'provider'
  if (SINGLE_RGI_EMOJI_RE.test(trimmed)) return trimmed
  const first = trimmed.codePointAt(0)
  if (first !== undefined && first >= 0x2300 && SINGLE_RGI_EMOJI_RE.test(`${trimmed}\uFE0F`)) {
    return `${trimmed}\uFE0F`
  }
  return null
}

export function isValidDelegationIcon(value: unknown): value is string {
  return typeof value === 'string' && normalizeDelegationIcon(value) === value
}

/** Stable browser-facing projection. Backend-private Agent fields do not belong here. */
export interface AgentStateWire {
  delegation?: AgentDelegationWire
  taskProgress?: AgentTaskProgressWire
  id: string
  command: string
  cwd: string
  output: string
  followUp?: boolean
  chatTurn?: ChatTurnState | null
  status: AgentLifecycleStatus
  isMain: boolean
  activityLevel: AgentActivityLevel
  lastActivity: number
  attentionScore: number
  isZombie: boolean
  providerCapabilities: ProviderCapabilitiesWire
  runtimeBinding: AgentRuntimeBindingWire
  runtimeObservation: RuntimeObservationWire
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function goalSubmissionWire(value: unknown): value is ProviderCapabilitiesWire['goalSubmission'] {
  if (value === null) return true
  const submission = record(value)
  const terminal = record(submission?.terminal)
  const acp = record(submission?.acp)
  return Boolean(
    submission
    && terminal
    && (
      terminal.kind === 'prompt'
      || (terminal.kind === 'command' && typeof terminal.prefix === 'string')
    )
    && acp?.kind === 'prompt'
  )
}

function providerConversationForkCapabilityWire(
  value: unknown,
): value is ProviderConversationForkCapability {
  const capability = record(value)
  return Boolean(
    capability
    && typeof capability.supported === 'boolean'
    && (
      capability.strategy === null
      || capability.strategy === 'source-session'
      || capability.strategy === 'target-process'
    )
    && Array.isArray(capability.worktreeModes)
    && capability.worktreeModes.every(mode => mode === 'same-worktree' || mode === 'new-worktree')
    && typeof capability.requiresRuntimeCapability === 'boolean'
    && (
      capability.supportsActiveTurn === undefined
      || typeof capability.supportsActiveTurn === 'boolean'
    )
  )
}

function providerConversationForkWire(
  value: unknown,
): value is NonNullable<ProviderCapabilitiesWire['conversationFork']> {
  const conversationFork = record(value)
  return Boolean(
    conversationFork
    && providerConversationForkCapabilityWire(conversationFork.terminal)
    && providerConversationForkCapabilityWire(conversationFork.acp)
  )
}

function providerCapabilitiesWire(value: unknown): value is ProviderCapabilitiesWire {
  const capabilities = record(value)
  return Boolean(
    capabilities
    && Array.isArray(capabilities.supportedRuntimes)
    && capabilities.supportedRuntimes.every(runtime => runtime === 'terminal' || runtime === 'acp')
    && typeof capabilities.runtimeSwitch === 'boolean'
    && (capabilities.contextWindow === undefined || typeof capabilities.contextWindow === 'boolean')
    && typeof capabilities.terminalProfile === 'boolean'
    && (capabilities.terminalReadingAnchor === undefined || typeof capabilities.terminalReadingAnchor === 'boolean')
    && (capabilities.terminalComposerInput === 'plain-text' || capabilities.terminalComposerInput === 'bracketed-paste')
    && typeof capabilities.slashCommandDiscovery === 'boolean'
    && typeof capabilities.goals === 'boolean'
    && goalSubmissionWire(capabilities.goalSubmission)
    && (
      capabilities.conversationFork === undefined
      || providerConversationForkWire(capabilities.conversationFork)
    )
    && typeof capabilities.terminalSessionFork === 'boolean'
    && typeof capabilities.sessionFork === 'boolean'
    && (capabilities.chatRuntime === '' || capabilities.chatRuntime === 'acp')
    && typeof capabilities.supportsChat === 'boolean'
    && typeof capabilities.supportsSteer === 'boolean'
  )
}

function runtimeBindingWire(value: unknown): value is AgentRuntimeBindingWire {
  const binding = record(value)
  return Boolean(
    binding
    && (
      binding.kind === 'terminal'
      || (binding.kind === 'acp' && typeof binding.state === 'string')
    )
  )
}

function runtimeObservationWire(value: unknown): value is RuntimeObservationWire {
  const observation = record(value)
  return Boolean(
    observation
    && ['codex', 'claude', 'shell', 'process', 'unknown'].includes(String(observation.kind || ''))
    && ['starting', 'working', 'waiting', 'idle', 'exited', 'unknown'].includes(String(observation.phase || ''))
    && ['authoritative', 'high', 'heuristic'].includes(String(observation.confidence || ''))
    && ['structured-runtime', 'shell-marker', 'terminal-observer'].includes(String(observation.source || ''))
    && typeof observation.observerVersion === 'string'
    && finiteNumber(observation.observedAt)
  )
}

function validDelegation(value: unknown) {
  const state = record(value)
  return state && (state.parentId === undefined || (typeof state.parentId === 'string' && state.parentId.length > 0))
    && (state.stoppedParentId === undefined || (typeof state.stoppedParentId === 'string' && state.stoppedParentId.length > 0))
    && !(state.parentId !== undefined && state.stoppedParentId !== undefined)
    && (state.takenOver === undefined || typeof state.takenOver === 'boolean')
    && !(state.takenOver === true && state.stoppedParentId === undefined)
    && (state.slot === undefined || (Number.isSafeInteger(state.slot) && Number(state.slot) >= 0))
    && (state.icon === undefined || isValidDelegationIcon(state.icon))
    && !(state.icon !== undefined && state.parentId === undefined && state.stoppedParentId === undefined)
    && typeof state.needsAttention === 'boolean'
    && ['total', 'done', 'running', 'queued', 'review', 'blocked']
      .every(key => Number.isSafeInteger(state[key]) && Number(state[key]) >= 0)
}

export function isAgentStateWire(value: unknown): value is AgentStateWire {
  const agent = record(value)
  return Boolean(
    agent
    && typeof agent.id === 'string'
    && agent.id.length > 0
    && typeof agent.command === 'string'
    && typeof agent.cwd === 'string'
    && typeof agent.output === 'string'
    && (agent.delegation === undefined || validDelegation(agent.delegation))
    && (agent.taskProgress === undefined || isAgentTaskProgressWire(agent.taskProgress))
    && (agent.followUp === undefined || typeof agent.followUp === 'boolean')
    && (agent.chatTurn == null || isChatTurnState(agent.chatTurn))
    && ['pending', 'running', 'stopped', 'dead'].includes(String(agent.status || ''))
    && typeof agent.isMain === 'boolean'
    && ['hot', 'warm', 'cool', 'cold'].includes(String(agent.activityLevel || ''))
    && finiteNumber(agent.lastActivity)
    && finiteNumber(agent.attentionScore)
    && typeof agent.isZombie === 'boolean'
    && providerCapabilitiesWire(agent.providerCapabilities)
    && runtimeBindingWire(agent.runtimeBinding)
    && runtimeObservationWire(agent.runtimeObservation)
  )
}
