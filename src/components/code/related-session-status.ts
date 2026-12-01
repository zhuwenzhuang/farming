import type { AgentStatusDisplayState } from './agent-row-state'
import type { CodeCopy } from './copy'

/** One display mapping for native child inventory, cards and transcript details. */
function relatedSessionStatusKey(state: string, stopReason = '', error = '') {
  if (error || ['error', 'errored', 'failed', 'systemError'].includes(state) || ['error', 'failed', 'cancel_error'].includes(stopReason)) return 'agentTranscriptCollaborationFailed'
  if (['cancelled', 'canceled', 'stopped', 'interrupted', 'paused'].includes(stopReason) ||
      ['interrupted', 'cancelled', 'canceled', 'interrupting', 'paused'].includes(state)) return 'agentTranscriptCollaborationInterrupted'
  if (['working', 'running', 'active'].includes(state)) return 'agentTranscriptCollaborationInProgress'
  if (state === 'waiting-for-permission') return 'relatedWaitingPermission'
  if (state === 'waiting-for-input' || state === 'requires_action') return 'relatedWaitingInput'
  if (['pendingInit', 'pending', 'connecting'].includes(state)) return 'agentTranscriptCollaborationPending'
  if (['closed', 'shutdown'].includes(state)) return 'agentTranscriptCollaborationClosed'
  if (['idle', 'completed'].includes(state)) return 'agentTranscriptCollaborationCompleted'
  return 'relatedStatusUnavailable'
}

export function relatedSessionHasStatus(state: string, stopReason = '', error = ''): boolean {
  return relatedSessionStatusKey(state, stopReason, error) !== 'relatedStatusUnavailable'
}

export function relatedSessionStatusLabel(state: string, copy: CodeCopy, stopReason = '', error = ''): string {
  return copy[relatedSessionStatusKey(state, stopReason, error)]
}

export function relatedSessionStatusTone(state: string, stopReason = '', error = '') {
  switch (relatedSessionStatusKey(state, stopReason, error)) {
    case 'agentTranscriptCollaborationFailed': return 'error'
    case 'agentTranscriptCollaborationInProgress':
    case 'relatedWaitingPermission':
    case 'relatedWaitingInput': return 'active'
    default: return ''
  }
}

export function relatedSessionFinished(state: string) {
  return ['idle', 'completed', 'closed', 'shutdown'].includes(state)
}

/** Native children share the main Agent indicator without inventing runtime records. */
export function relatedSessionIndicator(key: string, state: string, copy: CodeCopy, stopReason = ''): AgentStatusDisplayState {
  const status = relatedSessionStatusKey(state, stopReason)
  const label = copy[status]
  const active = status === 'agentTranscriptCollaborationInProgress'
  const failed = status === 'agentTranscriptCollaborationFailed'
  const paused = status === 'agentTranscriptCollaborationInterrupted'
  const finished = relatedSessionFinished(state)
  return {
    statusIndicatorKey: key, statusIndicatorDelayMs: 0,
    commandTitle: label, failureMessage: failed ? label : '',
    lifecycleStatus: active ? 'running' : finished || paused ? 'stopped' : 'pending',
    turnActive: active, statusIndicatorVisible: status !== 'relatedStatusUnavailable' && (failed || paused || !finished || ['closed', 'shutdown'].includes(state)),
  }
}
