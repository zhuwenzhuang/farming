import type { Agent } from '@/types/agent'
import { projectWorkspaceFromAgentState } from '../../../shared/agent-state-semantics.js'

type AgentSelectionCandidate = Pick<
  Agent,
  'id' | 'archived' | 'status' | 'isMain' | 'delegation' | 'lastActivity' | 'startedAt' | 'providerSessionProvider' | 'providerSessionTemporary'
>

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
  while (selected?.delegation?.parentId && !seen.has(selected.id)) {
    seen.add(selected.id)
    const parent = agents.find(agent => agent.id === selected?.delegation?.parentId)
    if (!parent || parent.isMain || !isOpenableAgent(parent)) break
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
  const parentId = current.delegation?.parentId
  if (parentId && !excludedIds.has(parentId) && agents.some(a => a.id === parentId && isOpenableAgent(a))) return parentId
  const workspace = projectWorkspaceFromAgentState(current)
  const peers = agents.filter(agent => !agent.isMain && !agent.delegation?.parentId
    && projectWorkspaceFromAgentState(agent) === workspace)
  if (!peers.some(agent => agent.id === current.id)) peers.push(current)
  peers.sort(compareProjectAgents)
  const index = peers.findIndex(agent => agent.id === current.id)
  const candidates = [...peers.slice(index + 1), ...peers.slice(0, index).reverse()]
  return candidates.find(agent => !excludedIds.has(agent.id) && isOpenableAgent(agent))?.id ?? null
}
