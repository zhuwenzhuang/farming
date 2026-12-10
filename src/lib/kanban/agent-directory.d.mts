import type { DirectoryAgent, DirectoryAgentCounts } from '../../../shared/kanban'
export function directoryContents(options: {
  agents?: DirectoryAgent[]
  selected?: DirectoryAgent | null
  next?: string | null
  counts?: DirectoryAgentCounts | null
  filter?: string
  query?: string
  loading?: boolean
  zh?: boolean
  formatModel?: (agent: DirectoryAgent) => string
  renderBeeResourceBadges?: (resources: unknown, opts?: { useButton?: boolean }) => string
  context?: string
  recordScope?: AgentRecordScope | null
}): { heading: string; toolbar: string; body: string }
export type AgentRecordScope = 'item' | 'all'
export function agentRecordView(agent: DirectoryAgent | null | undefined, context?: string, scope?: AgentRecordScope | null): {
  context: string
  scope: AgentRecordScope
  records: NonNullable<DirectoryAgent['records']>
  itemCount: number
  allCount: number
}
export function copyCoordinate(button: HTMLElement, zh?: boolean): Promise<void>
