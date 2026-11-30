import type { KanbanDetail, KanbanStage, KanbanStageBudget } from '../../../shared/kanban'
type Step = NonNullable<KanbanStage['substeps']>[number]
export function renderStageDetail(item: Pick<KanbanDetail, 'stage_budget' | 'column'>, options?: {
  selected?: string | null; zh?: boolean; budgetAlert?: (budget: KanbanStageBudget) => string
  stageNotes?: (stage: KanbanStage) => string[]; stepLinks?: (step: Step) => string
  exemptLabel?: (step: Step) => string
}): string
