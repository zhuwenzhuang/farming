import { useMemo } from 'react'
import type { KanbanReplay } from '../../../shared/kanban'
import { replayFlowBoard, replayPipeCard } from '@/lib/kanban/replay-stations.mjs'
import '@/lib/kanban/replay-stations.css'

/** Each card supplies its ordered workflow. Stage and lane keys have separate namespaces. */
export function KanbanReplayFlow({ cards, zh, open }: {
  cards: KanbanReplay['baseline']; zh: boolean; open: (id: string) => void
}) {
  const html = useMemo(() => {
    const station = (key: string, fullLabel: string, group: string, label = fullLabel) => ({ key, label, fullLabel, group })
    const stages: (ReturnType<typeof station> & { stageKey: string })[] = []
    const occurrences = new Map<string, number>()
    let unassigned = false
    const items = cards.map(card => {
      const budget = card.stage_budget
      const workflow = budget?.stages || []
      let key = card.column || 'backlog'
      let cursor = 0
      for (const [index, stage] of workflow.entries()) {
        // Insert a missing station before the next shared one. If two workflows
        // impose opposite orders, keep a second station for the returning stage.
        let position = stages.findIndex((s, i) => i >= cursor && s.stageKey === stage.key)
        if (position < 0) {
          const remaining = new Set(workflow.slice(index + 1).map(next => next.key))
          const anchor = stages.findIndex((s, i) => i >= cursor && remaining.has(s.stageKey))
          position = anchor < 0 ? stages.length : anchor
          const ordinal = (occurrences.get(stage.key) || 0) + 1
          occurrences.set(stage.key, ordinal)
          const stationKey = ordinal === 1 ? 'stage:' + stage.key : 'repeat:' + ordinal + ':' + stage.key
          stages.splice(position, 0, { ...station(stationKey, stage.label, 'pipe', stage.short_label || stage.label), stageKey: stage.key })
        }
        cursor = position + 1
        if (card.column === 'doing' && stage.key === budget?.current_stage) key = stages[position]!.key
      }
      if (key === 'doing') unassigned = true
      return { ...card, _replayStation: key }
    })
    const stations = [station('backlog', zh ? '待办' : 'Backlog', 'feed'), ...stages,
      ...(unassigned ? [station('doing', zh ? '进行中' : 'Doing', 'pipe')] : []),
      station('review', zh ? '待评审' : 'Review', 'out'), station('done', zh ? '已结束' : 'Done', 'out')]
    return { __html: replayFlowBoard({ items }, { stations, rp: { activeOnly: false }, zh, renderCard: card => {
      const stage = card.stage_budget?.stages?.find(s => card.column === 'doing' && s.key === card.stage_budget?.current_stage)
      return replayPipeCard(card, { zh, substeps: stage?.substeps ? { label: stage.label, steps: stage.substeps } : undefined })
    } }) }
  }, [cards, zh])
  return <div dangerouslySetInnerHTML={html} onClick={event => {
    if (!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const link = event.target.closest<HTMLAnchorElement>('a[data-open-item]')
    if (link?.dataset.openItem) { event.preventDefault(); open(link.dataset.openItem) }
  }} />
}
