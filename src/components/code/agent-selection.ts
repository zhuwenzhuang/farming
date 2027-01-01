import type { Agent } from '@/types/agent'
import { projectWorkspaceFromAgentState, sameProjectWorkspace } from '../../../shared/agent-state-semantics.js'

type AgentSelectionCandidate = Pick<
  Agent,
  'id' | 'archived' | 'status' | 'isMain' | 'delegation' | 'lastActivity' | 'startedAt' | 'providerSessionProvider' | 'providerSessionTemporary'
> & Partial<Pick<Agent, 'cwd' | 'projectWorkspace' | 'gitWorktree'>>

function delegationParentId(agent: Pick<Agent, 'delegation'> | null | undefined) {
  return agent?.delegation?.parentId || agent?.delegation?.stoppedParentId
}

function nestedUnderDelegationParent(
  child: Pick<Agent, 'delegation'> & Partial<Pick<Agent, 'cwd' | 'projectWorkspace' | 'gitWorktree'>>,
  parent: Partial<Pick<Agent, 'cwd' | 'projectWorkspace' | 'gitWorktree'>>,
) {
  if (child.delegation?.stoppedParentId) {
    return sameProjectWorkspace(child, parent)
  }
  return Boolean(child.delegation?.parentId)
}

export function isOpenableAgent(agent: { archived?: boolean; status: string }) {
  return !agent.archived && agent.status !== 'dead' && agent.status !== 'stopped'
}

// An exited launch without a materialized Provider Session has no history row
// to replace it. Keep its exact Agent view without implying it can be resumed.
export function isViewableAgent(agent: {
  archived?: boolean
  status: string
  isMain?: boolean
  providerSessionProvider?: string
  providerSessionTemporary?: boolean
}) {
  return isOpenableAgent(agent) || (
    !agent.archived
    && !agent.isMain
    && (agent.status === 'stopped' || agent.status === 'dead')
    && Boolean(agent.providerSessionProvider)
    && agent.providerSessionTemporary === true
  )
}

function agentUpdatedAt(agent: AgentSelectionCandidate) {
  return Math.max(agent.lastActivity || 0, agent.startedAt || 0)
}

export function mostRecentlyUpdatedAgent<T extends AgentSelectionCandidate>(agents: readonly T[]) {
  let selected: T | null = null

  for (const agent of agents) {
    if (agent.isMain || !isOpenableAgent(agent)) continue
    if (!selected) {
      selected = agent
      continue
    }

    const updatedAtDifference = agentUpdatedAt(agent) - agentUpdatedAt(selected)
    const startedAtDifference = (agent.startedAt || 0) - (selected.startedAt || 0)
    if (
      updatedAtDifference > 0
      || (updatedAtDifference === 0 && startedAtDifference > 0)
      || (
        updatedAtDifference === 0
        && startedAtDifference === 0
        && agent.id.localeCompare(selected.id) < 0
      )
    ) {
      selected = agent
    }
  }

  // A worker's activity belongs to its conversation. Explicit selections above
  // still restore the specific child the reader opened.
  const seen = new Set<string>()
  while (delegationParentId(selected) && !seen.has(selected!.id)) {
    const parentId = delegationParentId(selected)
    seen.add(selected!.id)
    const parent = agents.find(agent => agent.id === parentId)
    if (!parent || parent.isMain || !isOpenableAgent(parent) || !nestedUnderDelegationParent(selected!, parent)) break
    selected = parent
  }
  return selected
}

export function resolveActiveAgentId<T extends AgentSelectionCandidate>(
  agents: readonly T[],
  currentAgentId: string | null,
  transientAgentId: string | null = null,
) {
  if (
    currentAgentId
    && (
      currentAgentId === transientAgentId
      || agents.some(agent => agent.id === currentAgentId && isViewableAgent(agent))
    )
  ) {
    return currentAgentId
  }

  return mostRecentlyUpdatedAgent(agents)?.id ?? null
}

// Shared with the Project sidebar; activity does not reorder this collection.
export function compareProjectAgents(a: Pick<Agent, 'isMain' | 'projectOrder' | 'startedAt'>, b: Pick<Agent, 'isMain' | 'projectOrder' | 'startedAt'>) {
  if (a.isMain !== b.isMain) return a.isMain ? -1 : 1
  return (b.projectOrder ?? 0) - (a.projectOrder ?? 0)
    || (b.startedAt ?? 0) - (a.startedAt ?? 0)
}

export function agentAfterRemoval(
  agents: readonly Agent[],
  current: Agent | null | undefined,
  excludedIds: ReadonlySet<string>,
): string | null {
  if (!current || current.isMain) return null
  const parentId = delegationParentId(current)
  const parent = parentId && !excludedIds.has(parentId)
    ? agents.find(a => a.id === parentId && !a.isMain && isOpenableAgent(a))
    : undefined
  if (parent && nestedUnderDelegationParent(current, parent)) return parent.id
  const workspace = projectWorkspaceFromAgentState(current)
  const peers = agents.filter(agent => {
    if (agent.isMain || projectWorkspaceFromAgentState(agent) !== workspace) return false
    const delegatedParentId = delegationParentId(agent)
    if (!delegatedParentId) return true
    return !agents.some(candidate => (
      candidate.id === delegatedParentId
      && !excludedIds.has(candidate.id)
      && !candidate.isMain
      && isOpenableAgent(candidate)
      && nestedUnderDelegationParent(agent, candidate)
    ))
  })
  if (!peers.some(agent => agent.id === current.id)) peers.push(current)
  peers.sort(compareProjectAgents)
  const index = peers.findIndex(agent => agent.id === current.id)
  const candidates = [...peers.slice(index + 1), ...peers.slice(0, index).reverse()]
  return candidates.find(agent => !excludedIds.has(agent.id) && isOpenableAgent(agent))?.id ?? null
}
