import type { KanbanDetail } from '../../../shared/kanban'
type Entry = NonNullable<KanbanDetail['timeline']>[number]
export type ActivityFilter = 'core' | 'record' | 'review' | 'system'
export function filterTimeline(timeline: Entry[], filter: ActivityFilter): { counts: Record<ActivityFilter, number>; visible: Entry[] }
export function renderActivityTabs(counts: Record<ActivityFilter, number>, selected: ActivityFilter, zh: boolean): string
export function timelineParts(entry: Entry, options: { expandedIds: Set<string>; zh: boolean; agentLinks: boolean }):
  { system: true; meta: string } | { system?: false; meta: string; rawBody: string; expanded: boolean; toggle: string }
