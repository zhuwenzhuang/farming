import { useState } from 'react'
import type { KanbanStageBudget } from '@/lib/kanban/adapter'
import { renderStageDetail } from '@/lib/kanban/stage-detail.mjs'
import { updateMarkupControl } from './update-markup-control'
import '@/lib/kanban/stage-detail.css'

export function KanbanStages({ budget, column, zh }: {
  budget?: KanbanStageBudget | null; column: string; zh: boolean
}) {
  const [peek, setPeek] = useState<string | null>()
  if (!budget?.stages?.length) return null
  const stages = budget.stages
  const html = renderStageDetail({ column, stage_budget: budget }, { selected: peek, zh })
  if (!html) return null
  const progress = <div onClick={event => {
    if (!(event.target instanceof Element)) return
    const key = event.target.closest<HTMLElement>('[data-detail-stage]')?.dataset.detailStage
    if (key === undefined) return
    const selected = peek === undefined ? budget.active_substage_stage : peek
    const triggerStage = key || selected
    if (triggerStage) updateMarkupControl(event.currentTarget, 'data-detail-stage', triggerStage, () => setPeek(key && key !== selected ? key : null))
  }} dangerouslySetInnerHTML={{ __html: html }} />
  if (column !== 'review') return progress
  const doneCount = budget.done_count ?? stages.filter(stage => stage.status === 'done').length
  return <details className="kanban-stage-fold" open={doneCount < stages.length}>
    <summary>{zh ? (stages.some(stage => stage.workflow) ? '阶段进度' : '研发流程') : 'Stage progress'} · {doneCount}/{stages.length}{budget.total_turns == null ? '' : ' · ' + budget.total_turns + (zh ? '轮' : ' turns')}</summary>{progress}
  </details>
}
