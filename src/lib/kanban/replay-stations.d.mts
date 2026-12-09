import type { KanbanReplay, KanbanStage } from '../../../shared/kanban'
type ReplayCard = KanbanReplay['baseline'][number]
export type ReplayHuman = { name: string; action?: string; summary?: string; updated_at?: string }
export function replayPeople(humans?: ReplayHuman[]): string
export function renderMilestoneRibbonHtml(pop: {title: string; detail?: string | null; tone?: string | null}, options?: {title?: string}): string
interface StationCard extends ReplayCard { _replayStation: string }
interface Station { key: string; label: string; fullLabel: string; group: string }
export interface StationReading { avgDwellMs: number | null; passed: number; stopped: number; isBottleneck?: boolean }
export function replayPipeCard(item: StationCard, options: {
  hit?: { pop: { title: string; detail?: string | null; tone?: string | null }; tone?: string | null }
  zh: boolean; focusedId?: string; substeps?: { label: string; steps: NonNullable<KanbanStage['substeps']> }
}): string
export function replayFlowBoard(snapshot: {items: StationCard[]; stageFlowMap?: Record<string, StationReading>; counters?: Record<string, number>}, options: {
  stations: Station[]; rp: { activeOnly: boolean; focusedItemId?: string; expandedIdleCols?: Set<string> }; zh: boolean; renderCard: (card: StationCard) => string
}): string
