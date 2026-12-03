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
}): { heading: string; toolbar: string; body: string }
export function copyCoordinate(button: HTMLElement, zh?: boolean): Promise<void>
