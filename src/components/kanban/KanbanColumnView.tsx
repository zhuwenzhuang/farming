import { boardColumn } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { updateMarkupControl } from './update-markup-control'
import { useMemo, useState, type ReactNode } from 'react'
import { renderBoardCard } from '@/lib/kanban/board-card.mjs'
import { renderCardBees } from '@/lib/kanban/card-bees.mjs'
import { replayPeople, renderMilestoneRibbonHtml, type ReplayHuman } from '@/lib/kanban/replay-stations.mjs'
import { renderStageRail } from '@/lib/kanban/stage-rail.mjs'
import type { KanbanColumn } from '@/lib/kanban/adapter'
import '@/lib/kanban/board-layout.css'

type Card = KanbanColumn['items'][number] & { _replayHumans?: ReplayHuman[] }
type ReplayHit = { id: string; title: string; tone?: string | null; detail?: string | null }

function CardButton({ card, column, open, zh, openAgent, hit, focused }: { hit?: ReplayHit; focused?: string; card: Card; column: string; open: (id: string) => void; zh: boolean; openAgent?: (id: string, cardId?: string) => void }) {
  const [peek, setPeek] = useState<string | null>()
  const html = useMemo(() => {
    const item = { ...card, column, link_mismatch_count: card.link_mismatch_count || card.link_warnings?.length }
    return { __html: renderBoardCard(item, { zh, people: replayPeople(card._replayHumans),
      effectClass: focused === card.id ? ' kb-replay-focus' : '',
      ribbon: hit ? renderMilestoneRibbonHtml(hit) : '',
      rail: renderStageRail(item, { peek, zh, keyboard: true }),
      bees: renderCardBees(item.active_agents || [], { id: item.id, zh, agentLinks: !!openAgent }),
    }) }
  }, [card, column, peek, zh, openAgent, focused, hit])
  return <div onClick={event => {
    if (!(event.target instanceof Element) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const agentId = event.target.closest<HTMLElement>('[data-agent-id]')?.dataset.agentId
    if (agentId && openAgent) { event.preventDefault(); openAgent(agentId, card.id); return }
    const cardLink = event.target.closest('a[data-open-item]')
    if (!cardLink) return
    event.preventDefault()
    const control = event.target.closest('button')
    if (!control) {
      // The stage track and Agent chips are not card links; missing a small dot must not open the card.
      if (!event.target.closest('.kb-node-track, [data-agent-id]')) open(card.id)
      return
    }
    const key = control.dataset.peekStage
    const defaultStage = card.stage_budget?.active_substage_stage
    if (key) {
      const currentStage = peek === undefined ? defaultStage : peek
      updateMarkupControl(event.currentTarget, 'data-peek-stage', key, () => setPeek(key === currentStage ? null : key))
    } else if (peek && control.hasAttribute('data-peek-close')) {
      updateMarkupControl(event.currentTarget, 'data-peek-stage', peek, () => setPeek(peek === defaultStage ? null : undefined))
    }
  }} dangerouslySetInnerHTML={html} />
}

export function KanbanColumnView({ column, zh, open, groupByStage, openAgent, storageKey, footer, hit, focused }: {
  column: KanbanColumn; zh: boolean; open: (id: string) => void; groupByStage: boolean; openAgent?: (id: string, cardId?: string) => void; storageKey?: string; footer?: ReactNode; hit?: ReplayHit; focused?: string
}) {
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      const value: unknown = storageKey && JSON.parse(localStorage.getItem(storageKey + ':groups:' + column.key) || '[]')
      return Array.isArray(value) ? value.filter((label): label is string => typeof label === 'string').slice(0, 100) : []
    } catch { return [] }
  })
  function toggleGroup(label: string) {
    const next = collapsed.includes(label) ? collapsed.filter(entry => entry !== label) : [...collapsed, label]
    setCollapsed(next)
    if (storageKey) try { localStorage.setItem(storageKey + ':groups:' + column.key, JSON.stringify(next)) } catch { /* optional reader state */ }
  }
  const groups = new Map<string, Card[]>()
  for (const card of column.items) {
    const group = (groupByStage && column.key === 'doing' ? card.stage_label : column.key === 'done' ? card.outcome_label : '') || ''
    const list = groups.get(group)
    if (list) list.push(card)
    else groups.set(group, [card])
  }
  const entries = [...groups]
  if (column.key === 'doing') entries.sort((a, b) => (a[1][0]?.stage_index ?? Infinity) - (b[1][0]?.stage_index ?? Infinity))
  return boardColumn(reactBoardElement, column.key, column.label, column.items.length, <>
    {entries.map(([label, cards]) => {
      const content = <div className="kb-cards">{cards.map(card => <CardButton key={card.id} hit={hit?.id === card.id ? hit : undefined} focused={focused} card={card} column={column.key} zh={zh} open={open} openAgent={openAgent} />)}</div>
      return label ? <details key={label} open={!collapsed.includes(label)} className="kb-done-group">
        <summary onClick={event => { event.preventDefault(); toggleGroup(label) }}><span className="kb-done-group-label">{label} <small className="kb-done-group-count">{cards.length}</small></span></summary>{content}
      </details> : <div key={label}>{content}</div>
    })}
    {footer}
    {!entries.length && !footer && <p className="kb-empty">{zh ? '暂无条目' : 'No cards'}</p>}
  </>)
}
