import type { Agent } from '@/types/agent'
import { agentIconName, agentIconNameFromCommand } from '@/lib/agent-presentation'
import { AgentLaunchIcon } from './AgentLaunchIcon'
import { CollaborationAgentIcon } from './CollaborationAgentIcon'

export function isDelegatedChildAgent(agent: Pick<Agent, 'delegation'> | null | undefined): boolean {
  return Boolean(agent?.delegation?.parentId || agent?.delegation?.stoppedParentId)
}

export function DelegatedAgentIcon({ sessionId, slot, agent }: {
  sessionId: string
  slot?: number
  agent?: Pick<Agent, 'delegation' | 'providerSessionProvider' | 'command'> | null
}) {
  const delegated = isDelegatedChildAgent(agent)
  const icon = delegated ? agent?.delegation?.icon : undefined
  const resolvedSlot = slot ?? (delegated ? agent?.delegation?.slot : undefined)
  const providerName = icon === 'provider' && agent
    ? agentIconName(agent.providerSessionProvider) || agentIconNameFromCommand(agent.command)
    : undefined
  return (
    <CollaborationAgentIcon
      sessionId={sessionId}
      slot={resolvedSlot}
      icon={icon}
      providerIcon={providerName ? <AgentLaunchIcon name={providerName} variant="color" /> : undefined}
    />
  )
}
