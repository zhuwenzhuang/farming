import { useMemo, useState } from 'react'
import { renderBoardCard } from '@/lib/kanban/board-card.mjs'
import { renderCardBees } from '@/lib/kanban/card-bees.mjs'
import { renderStageRail } from '@/lib/kanban/stage-rail.mjs'
import type { KanbanColumn } from '@/lib/kanban/adapter'
import '@/lib/kanban/board-layout.css'

type Card = KanbanColumn['items'][number]

function CardButton({ card, column, open, zh }: { card: Card; column: string; open: (id: string) => void; zh: boolean }) {
  const [peek, setPeek] = useState<string | null>()
  const html = useMemo(() => {
    const item = { ...card, column }
    return { __html: renderBoardCard(item, { zh,
      rail: renderStageRail(item, { peek, zh, keyboard: true }),
      bees: renderCardBees(item.active_agents || [], { id: item.id, zh }),
    }) }
  }, [card, column, peek, zh])
  return <div onClick={event => {
    if (!(event.target instanceof Element) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const cardLink = event.target.closest('a[data-open-item]')
    if (!cardLink) return
    event.preventDefault()
    const control = event.target.closest('button')
    if (!control) { open(card.id); return }
    const key = control.dataset.peekStage
    if (key) setPeek(key === (peek === undefined ? card.stage_budget?.active_substage_stage : peek) ? null : key)
    else if (control.hasAttribute('data-peek-close')) setPeek(undefined)
  }} dangerouslySetInnerHTML={html} />
}

export function KanbanColumnView({ column, zh, open, groupByStage }: {
  column: KanbanColumn; zh: boolean; open: (id: string) => void; groupByStage: boolean
}) {
  const groups = new Map<string, Card[]>()
  for (const card of column.items) {
    const group = (groupByStage && column.key === 'doing' ? card.stage_label : column.key === 'done' ? card.outcome_label : '') || ''
    const list = groups.get(group)
    if (list) list.push(card)
    else groups.set(group, [card])
  }
  const entries = [...groups]
  if (column.key === 'doing') entries.sort((a, b) => (a[1][0]?.stage_index ?? Infinity) - (b[1][0]?.stage_index ?? Infinity))
  return <section className="kb-col" aria-label={column.label}>
    <header className="kb-col-head"><h3 className="kb-col-name">{column.label}</h3><small className="kb-col-count">{column.items.length}</small></header>
    {entries.map(([label, cards]) => {
      const content = <div className="kb-cards">{cards.map(card => <CardButton key={card.id} card={card} column={column.key} zh={zh} open={open} />)}</div>
      return label ? <details key={label} open className="kb-done-group">
        <summary><span className="kb-done-group-label">{label} <small className="kb-done-group-count">{cards.length}</small></span></summary>{content}
      </details> : <div key={label}>{content}</div>
    })}
    {!entries.length && <p className="kb-empty">{zh ? '暂无条目' : 'No cards'}</p>}
  </section>
}
