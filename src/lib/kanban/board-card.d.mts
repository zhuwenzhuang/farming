import type { KanbanColumn } from '../../../shared/kanban'
export function cardQuery(id: string): string
export function renderBoardCard(item: KanbanColumn['items'][number], options: {
  zh?: boolean; path?: string; rail: string; bees: string; badges?: string
  actions?: string; titleHtml?: string; metricTip?: string; pinned?: boolean
  effectClass?: string; people?: string; resource?: string; ribbon?: string
}): string
