export const PROJECT_ATTENTION_SCORE_MAX = 100

type AgentStateLike = Record<string, unknown>

function agentStateLike(value: unknown): value is AgentStateLike {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function sameOrDescendantPath(parent: string, candidate: string): boolean {
  const normalizedParent = parent.replace(/\\/g, '/').replace(/\/+$/, '')
  const normalizedCandidate = candidate.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalizedCandidate === normalizedParent
    || normalizedCandidate.startsWith(`${normalizedParent}/`)
}

export function projectWorkspaceFromAgentState(value: unknown): string {
  if (!agentStateLike(value)) return ''
  const gitWorktree = agentStateLike(value.gitWorktree) ? value.gitWorktree : null
  const projectWorkspace = String(value.projectWorkspace || '')
  const gitWorkspace = String(gitWorktree?.workspace || '')
  if (projectWorkspace && (!gitWorkspace || sameOrDescendantPath(gitWorkspace, projectWorkspace))) {
    return projectWorkspace
  }
  return gitWorkspace || projectWorkspace || String(value.cwd || '')
}

export function agentTurnActiveFromState(value: unknown): boolean {
  if (!agentStateLike(value)) return false
  const observation = agentStateLike(value.runtimeObservation) ? value.runtimeObservation : null
  const binding = agentStateLike(value.runtimeBinding) ? value.runtimeBinding : null
  const phase = String(observation?.phase || '')
  return phase === 'working'
    || phase === 'waiting'
    || (phase === 'starting' && binding?.kind === 'terminal')
}

// Suppression only affects presentation. Waiting for a user decision stays actionable.
export function agentUnreadVisible(value: unknown): boolean {
  if (!agentStateLike(value) || value.unread !== true) return false
  const phase = agentStateLike(value.runtimeObservation) ? value.runtimeObservation.phase : undefined
  const work = agentStateLike(value.delegation) ? value.delegation : null
  if (work && (work.parentId || work.total) && !work.needsAttention
    && value.attentionReason !== 'manual-unread' && phase !== 'waiting') return false
  return phase !== 'working' && phase !== 'starting' && value.status !== 'pending'
}
