import { useState } from 'react'
import type { KanbanStageBudget } from '@/lib/kanban/adapter'
import { renderStageDetail } from '@/lib/kanban/stage-detail.mjs'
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
    setPeek(key && key !== selected ? key : null)
  }} dangerouslySetInnerHTML={{ __html: html }} />
  if (column === 'review') return <details className="kanban-stage-fold" open={(budget.done_count ?? 0) < stages.length}>
    <summary>{zh ? '研发流程' : 'Stage progress'} · {budget.done_count ?? stages.filter(s => s.status === 'done').length}/{stages.length} · {budget.total_turns ?? 0}{zh ? '轮' : ' turns'}</summary>{progress}
  </details>
  return progress
}
