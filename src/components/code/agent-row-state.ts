import { agentUnreadVisible } from '../../../shared/agent-state-semantics.js'
import type { Agent } from '@/types/agent'
import { agentDisplayName, agentRowTitle, formatRelativeAge } from '@/lib/format'
import { inferAgentTerminalState } from './capabilities'
import { codeCopyForLanguage, type CodeCopy } from './copy'
import { agentSessionId, agentSessionUpdatedAt } from './model'
import type { AgentSessionHistoryItem } from './types'

export type AgentRowBacking =
  | { kind: 'agent'; agent: Agent }
  | { kind: 'history'; session: AgentSessionHistoryItem; fallbackTitle: string }

export interface AgentRowDisplayState {
  kind: AgentRowBacking['kind']
  title: string
  rowTitle: string
  commandTitle: string
  detachedTitle?: string
  detailLabel: string
  lifecycleStatus?: Agent['status']
  turnActive: boolean
  statusIndicatorVisible: boolean
  statusIndicatorDelayMs: number
  statusIndicatorKey: string
  failureMessage: string
  pinned: boolean
  unread: boolean
  forkedToNewWorktree: boolean
  requiresResume: boolean
  scheduled: boolean
  scheduleTitle: string
  ageLabel: string
  ageVisible: boolean
  ageTitle?: string
}

export interface AgentRowDisplayOptions {
  ageTimestamp?: number
  forceAgeVisible?: boolean
  copy?: Pick<CodeCopy, 'scheduledWakeActivity' | 'scheduledWakeCountdownMinutes' | 'scheduledWakeCountdownSoon' | 'detachedCommandActivity'>
}

export type AgentRowKeyBacking =
  | { kind: 'agent'; agent: Pick<Agent, 'id'>; claimedSessionKey?: string }
  | { kind: 'history'; session: Pick<AgentSessionHistoryItem, 'provider' | 'id'> }

export function agentRowKey(backing: AgentRowKeyBacking) {
  if (backing.kind === 'agent') return backing.claimedSessionKey || `agent:${backing.agent.id}`
  return agentSessionId(backing.session)
}

export function isNewWorktreeForkAgent(agent: Pick<Agent, 'source' | 'parentAgentId'>) {
  return Boolean(agent.parentAgentId) && agent.source === 'ui-fork-new-worktree'
}

function shouldShowAgentStatusIndicator(status: Agent['status'], turnActive: boolean) {
  return turnActive || status === 'pending' || status === 'stopped' || status === 'dead'
}

function compactCommand(command: string) {
  const text = command.replace(/\s+/g, ' ').trim()
  return text.length > 160 ? `${text.slice(0, 157)}...` : text
}

function timestampTitle(timestamp: number | null | undefined) {
  return timestamp ? new Date(timestamp).toLocaleString() : undefined
}

function compactMetadata(parts: Array<string | null | undefined>) {
  return parts
    .map(part => typeof part === 'string' ? part.trim() : '')
    .filter(Boolean)
    .join(' · ')
}

function finiteTimestamp(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function formatCommandDuration(durationMs: number | null) {
  if (durationMs === null || durationMs < 0) return ''
  const seconds = Math.max(0, Math.round(durationMs / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`
}

function agentCommandTitle(agent: Agent, turnActive: boolean, now: number) {
  const runningCommand = compactCommand(
    agent.terminalStatus?.runningCommand || agent.shellCommand || ''
  )
  if (runningCommand && turnActive) {
    const startedAt = finiteTimestamp(agent.terminalStatus?.runningCommandStartedAt)
      ?? finiteTimestamp(agent.shellCommandStartedAt)
    const duration = startedAt !== null ? formatCommandDuration(now - startedAt) : ''
    return duration ? `Running ${duration}: ${runningCommand}` : `Running: ${runningCommand}`
  }

  const lastCommand = compactCommand(
    agent.terminalStatus?.lastCommand || agent.shellLastCommand || ''
  )
  if (!lastCommand) return ''

  const exitCode = agent.terminalStatus?.lastExitCode
  const duration = formatCommandDuration(
    finiteTimestamp(agent.terminalStatus?.lastCommandDurationMs)
      ?? finiteTimestamp(agent.shellLastCommandDurationMs)
  )
  const details = [
    duration,
    typeof exitCode === 'number' ? `exit ${exitCode}` : '',
  ].filter(Boolean).join(', ')
  return details ? `Last command: ${lastCommand} (${details})` : `Last command: ${lastCommand}`
}

export function formatScheduledWakeCountdown(
  wakeAt: number | null | undefined,
  now: number,
  copy: Pick<CodeCopy, 'scheduledWakeCountdownMinutes' | 'scheduledWakeCountdownSoon'>,
): string {
  if (typeof wakeAt !== 'number' || !Number.isFinite(wakeAt) || wakeAt <= 0) return ''
  const remainingMs = wakeAt - now
  if (remainingMs <= 45_000) return copy.scheduledWakeCountdownSoon
  return copy.scheduledWakeCountdownMinutes(Math.max(1, Math.round(remainingMs / 60_000)))
}

export function formatScheduledWakeSummary(
  count: number,
  wakeAt: number | null | undefined,
  now: number,
  copy: Pick<CodeCopy, 'scheduledWakeActivity' | 'scheduledWakeCountdownMinutes' | 'scheduledWakeCountdownSoon'>,
): string {
  if (!Number.isSafeInteger(count) || count <= 0) return ''
  const countdown = formatScheduledWakeCountdown(wakeAt, now, copy)
  return copy.scheduledWakeActivity(count, countdown || undefined)
}

function agentRowStateFromAgent(
  agent: Agent,
  now: number,
  options: AgentRowDisplayOptions,
): AgentRowDisplayState {
  const ageTimestamp = options.ageTimestamp ?? agent.lastActivity ?? agent.startedAt
  const terminalState = inferAgentTerminalState(agent)
  const turnActive = terminalState.turnActive
  const failureMessage = agent.runtimeBinding.kind === 'acp'
    && (agent.chatTurn?.status === 'failed' || agent.chatTurn?.status === 'interrupted')
    ? agent.chatTurn.message || (agent.chatTurn.status === 'interrupted' ? 'Chat turn interrupted' : 'Chat turn failed')
    : ''
  const title = agentRowTitle(agent)
  const commandTitle = agentCommandTitle(agent, turnActive, now)
  const providerLabel = agentDisplayName(agent.providerSessionProvider || agent.command)
  const profileLabel = compactMetadata([
    providerLabel,
    agent.codexTerminalProfile?.model,
    agent.codexTerminalProfile?.reasoningEffort,
  ])
  const detailLabel = commandTitle || (profileLabel.toLowerCase() === title.toLowerCase() ? '' : profileLabel)
  const runtime = agent.status === 'running' && agent.runtimeBinding.kind === 'acp'
    ? agent.runtimeBinding
    : null
  // Only an idle foreground can yield the status slot. Commands this turn
  // awaits (chatTurn.backgroundCommands) are still ordinary foreground work.
  const detachedCount = runtime?.detachedCommands ?? 0
  const detachedTitle = agent.runtimeObservation.phase === 'idle' && !failureMessage
    && agent.chatTurn?.status !== 'active' && agent.chatTurn?.status !== 'cancelling'
    && Number.isSafeInteger(detachedCount) && detachedCount > 0
    ? (options.copy ?? codeCopyForLanguage('en')).detachedCommandActivity(detachedCount)
    : undefined
  const scheduledCount = Math.max(0, Number(runtime?.scheduledTasks || 0))
  const nextWakeAt = finiteTimestamp(runtime?.nextWakeAt)
  const liveScheduled = !turnActive && scheduledCount > 0
  const scheduleTitle = liveScheduled
    ? (options.copy
      ? (scheduledCount === 1 && nextWakeAt !== null
        ? formatScheduledWakeCountdown(nextWakeAt, now, options.copy)
        : formatScheduledWakeSummary(scheduledCount, nextWakeAt, now, options.copy))
      : (nextWakeAt !== null
        ? (nextWakeAt - now <= 45_000 ? 'Resumes soon' : `Resumes in ~${Math.max(1, Math.round((nextWakeAt - now) / 60_000))}m`)
        : `${scheduledCount} scheduled wake${scheduledCount === 1 ? '' : 's'}`))
    : ''
  const ageLabel = formatRelativeAge(ageTimestamp, now)
  return {
    kind: 'agent',
    title,
    rowTitle: [title, failureMessage, commandTitle, detachedTitle, scheduleTitle, agent.cwd].filter(Boolean).join(' · '),
    commandTitle,
    detachedTitle,
    detailLabel,
    lifecycleStatus: agent.status,
    turnActive,
    statusIndicatorVisible: Boolean(failureMessage || detachedTitle) || shouldShowAgentStatusIndicator(agent.status, turnActive),
    failureMessage,
    statusIndicatorDelayMs: agent.status === 'running'
      && agent.runtimeBinding.kind === 'terminal'
      && agent.runtimeObservation.kind === 'shell'
      && agent.runtimeObservation.phase === 'working' ? 1000 : 0,
    statusIndicatorKey: `${agent.id}:${agent.runtimeEpoch || ''}:${agent.terminalStatus?.runningCommandStartedAt ?? agent.shellCommandStartedAt ?? ''}`,
    pinned: agent.pinned === true,
    unread: agentUnreadVisible(agent),
    forkedToNewWorktree: isNewWorktreeForkAgent(agent),
    requiresResume: false,
    scheduled: liveScheduled,
    scheduleTitle,
    ageLabel,
    ageVisible: (options.forceAgeVisible === true || !turnActive) && Boolean(ageLabel),
    ageTitle: timestampTitle(ageTimestamp),
  }
}

function agentRowStateFromHistory(
  session: AgentSessionHistoryItem,
  fallbackTitle: string,
  now: number,
): AgentRowDisplayState {
  const updatedAt = agentSessionUpdatedAt(session)
  const scheduleTitle = session.schedule?.label || session.schedule?.name || session.schedule?.rrule || ''
  const detailLabel = compactMetadata([
    session.providerName || agentDisplayName(session.provider),
    session.model,
    session.effort,
  ])
  const ageLabel = formatRelativeAge(updatedAt, now)

  return {
    kind: 'history',
    title: session.title || fallbackTitle,
    rowTitle: [session.title || fallbackTitle, session.cwd || session.workspace].filter(Boolean).join(' · '),
    commandTitle: '',
    detailLabel,
    turnActive: false,
    statusIndicatorVisible: false,
    failureMessage: '',
    statusIndicatorDelayMs: 0,
    statusIndicatorKey: '',
    pinned: session.pinned === true,
    unread: session.unread === true,
    forkedToNewWorktree: false,
    requiresResume: true,
    scheduled: Boolean(session.schedule),
    scheduleTitle,
    ageLabel,
    ageVisible: Boolean(ageLabel),
    ageTitle: timestampTitle(updatedAt),
  }
}

export function buildAgentRowDisplayState(
  backing: AgentRowBacking,
  now = Date.now(),
  options: AgentRowDisplayOptions = {},
): AgentRowDisplayState {
  if (backing.kind === 'agent') return agentRowStateFromAgent(backing.agent, now, options)
  return agentRowStateFromHistory(backing.session, backing.fallbackTitle, now)
}

export type AgentStatusDisplayState = Pick<AgentRowDisplayState,
  'statusIndicatorVisible' | 'statusIndicatorDelayMs' | 'statusIndicatorKey' | 'failureMessage' | 'commandTitle' | 'detachedTitle' | 'lifecycleStatus' | 'turnActive'>
