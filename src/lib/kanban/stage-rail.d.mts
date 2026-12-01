import type { KanbanStageBudget, KanbanStage } from '../../../shared/kanban'
export function compactStageLabel(label: string): string
export function fmtCompactTokens(tokens?: number | null): string
export function renderStageRail(item: { id: string; column: string; stage_label?: string | null; stage_budget?: KanbanStageBudget | null }, options?: {
  peek?: string | null; zh?: boolean; keyboard?: boolean; shortLabels?: Record<string, string>
  stepHint?: (step: NonNullable<KanbanStage['substeps']>[number]) => string
}): string
