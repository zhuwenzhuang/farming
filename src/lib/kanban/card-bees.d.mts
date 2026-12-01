import type { KanbanDetail } from '../../../shared/kanban'
type Agent = NonNullable<KanbanDetail['active_agents']>[number]
export function renderCardBees(agents: Agent[], options: {
  id: string
  zh?: boolean
  agentLinks?: boolean
  formatName?: (agent: Agent) => string
  formatModel?: (agent: Agent) => string
  renderResources?: (resources: Agent['resources']) => string
  cleanFocus?: (raw: string, bee: Agent, id: string) => string
}): string
export function cleanBeeFocusForCard(raw: string, bee: Agent, id?: string): string
export function renderBeeRoleBadge(role?: string, zh?: boolean): string
export function fmtShortTime(iso?: string): string
