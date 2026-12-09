import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KanbanReplay } from '../../../shared/kanban'
import { replayFlowBoard, replayPipeCard, type StationReading } from '@/lib/kanban/replay-stations.mjs'
import '@/lib/kanban/replay-stations.css'

/** Each card supplies its ordered workflow. Stage and lane keys have separate namespaces. */
export function KanbanReplayFlow({ cards, zh, open, hit, readings, counters, activeOnly, focused }: {
  cards: KanbanReplay['baseline']; zh: boolean; open: (id: string) => void
  activeOnly: boolean; focused: string
  hit?: { id: string; title: string; detail?: string | null; tone?: string | null }
  readings: Record<string, StationReading>; counters: Record<string, number>
}) {
  const root = useRef<HTMLDivElement>(null)
  const position = useRef({ left: 0, top: 0 })
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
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
    const stageFlowMap = Object.fromEntries(stages.flatMap(s => readings[s.stageKey] ? [[s.key, readings[s.stageKey]!]] : []))
    return { __html: replayFlowBoard({ items, stageFlowMap, counters }, { stations, rp: { activeOnly, focusedItemId: focused, expandedIdleCols: expanded }, zh, renderCard: card => {
      const stage = card.stage_budget?.stages?.find(s => card.column === 'doing' && s.key === card.stage_budget?.current_stage)
      return replayPipeCard(card, { zh, focusedId: focused, hit: hit?.id === card.id ? { pop: hit, tone: hit.tone } : undefined,
        substeps: stage?.substeps ? { label: stage.label, steps: stage.substeps } : undefined })
    } }) }
  }, [cards, zh, hit, readings, counters, activeOnly, focused, expanded])
  useLayoutEffect(() => {
    root.current?.querySelector('.kb-board-scroll')?.scrollTo(position.current)
  }, [html])
  return <div ref={root} dangerouslySetInnerHTML={html} onScrollCapture={event => {
    const el = event.target
    if (el instanceof HTMLElement && el.matches('.kb-board-scroll')) position.current = { left: el.scrollLeft, top: el.scrollTop }
  }} onClick={event => {
    if (!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const idle = event.target.closest<HTMLElement>('[data-replay-expand-idle]')?.dataset.replayExpandIdle
    if (idle) { setExpanded(previous => new Set(previous).add(idle)); return }
    const link = event.target.closest<HTMLAnchorElement>('a[data-open-item]')
    if (link?.dataset.openItem) { event.preventDefault(); open(link.dataset.openItem) }
  }} />
}
