import type { KanbanReplay, KanbanStage } from '../../../shared/kanban'
type ReplayCard = KanbanReplay['baseline'][number]
interface StationCard extends ReplayCard { _replayStation: string }
interface Station { key: string; label: string; fullLabel: string; group: string }
export function replayPipeCard(item: StationCard, options: {
  zh: boolean; substeps?: { label: string; steps: NonNullable<KanbanStage['substeps']> }
}): string
export function replayFlowBoard(snapshot: {items: StationCard[]}, options: {
  stations: Station[]; rp: { activeOnly: boolean }; zh: boolean; renderCard: (card: StationCard) => string
}): string
