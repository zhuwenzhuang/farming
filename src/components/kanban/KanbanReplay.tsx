import { boardGrid } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { useEffect, useMemo, useState } from 'react'
import { replayTransport } from '@/lib/kanban/replay-transport.mjs'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import type { KanbanReplay as Replay } from '../../../shared/kanban'
import { KanbanReplayFlow } from './KanbanReplayFlow'
import { KanbanColumnView } from './KanbanColumnView'
import '@/lib/kanban/replay-transport.css'

export function KanbanReplay({ read, zh, open }: {
  read: NonNullable<KanbanDataAdapter['replay']>; zh: boolean; open: (id: string) => void
}) {
  const [history, setHistory] = useState<Replay>()
  const [error, setError] = useState('')
  const [frame, setFrame] = useState(0)
  const [flow, setFlow] = useState(true)
  const [playing, play] = useState(false)
  const count = history?.events.length || 0
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    read(signal).then(result => { if (!signal.aborted) setHistory(result) }).catch(() => {
      if (!controller.signal.aborted) setError(zh ? '无法读取回放，请刷新重试。' : 'Could not load replay. Refresh to retry.')
    })
    return () => controller.abort()
  }, [read, zh])
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => {
      if (frame + 1 >= count) play(false)
      setFrame(Math.min(frame + 1, count))
    }, 1500)
    return () => clearTimeout(timer)
  }, [frame, count, playing])
  const cards = useMemo(() => {
    const at = new Map(history?.baseline.map(card => [card.id, card]))
    for (const event of history?.events.slice(0, frame) || []) {
      if (event.card) at.set(event.id, event.card)
    }
    return Array.from(at.values()).filter(card => !card.archived)
  }, [history, frame])
  function toggle() {
    if (!count) return
    if (frame === count) setFrame(0)
    play(!playing)
  }
  function seek(next: number) { play(false); setFrame(Math.max(0, Math.min(count, next))) }
  if (error) return <p role="alert">{error}</p>
  if (!history) return <p role="status">{zh ? '正在读取回放…' : 'Loading replay…'}</p>
  const event = history.events[frame - 1]
  const label = zh ? '回放时间轴' : 'Replay timeline'
  return <section aria-label={label} onKeyDown={e => {
    if (!(e.target instanceof HTMLButtonElement)) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      seek(frame + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  }}>
    <div className="kb-rp-deck">
      <div className="kb-deck-main">
        <div className="kb-deck-transport" onClick={e => {
          const action = e.target instanceof Element ? e.target.closest('button')?.dataset : undefined
          if (!action) return
          if ('replayToggle' in action) toggle()
          else if ('replayFirst' in action) seek(0)
          else if ('replayPrev' in action) seek(frame - 1)
          else if ('replayNext' in action) seek(frame + 1)
        }} dangerouslySetInnerHTML={{ __html: replayTransport(playing, !count, zh) }} />
        <input type="range" aria-label={label} min="0" max={count} value={frame} disabled={!count}
          onChange={e => seek(Number(e.currentTarget.value))} />
        <output>{frame}/{count}</output>
        <div role="group" aria-label={zh ? '回放视图' : 'Replay view'}>
          <button className={'kb-btn sm' + (flow ? ' is-active' : '')} aria-pressed={flow} onClick={() => setFlow(true)}>{zh ? '产线流量' : 'Stage flow'}</button>
          <button className={'kb-btn sm' + (!flow ? ' is-active' : '')} aria-pressed={!flow} onClick={() => setFlow(false)}>{zh ? '卡片细节' : 'Card detail'}</button>
        </div>
      </div>
      {event ? <span>{[new Date(event.at).toLocaleString(), event.id, event.action, event.actor].filter(Boolean).join(' · ')}</span>
        : <span>{zh ? '记录开始时的看板' : 'Board at the start of recorded history'}</span>}
    </div>
    {flow ? <KanbanReplayFlow cards={cards} zh={zh} open={open} /> : boardGrid(reactBoardElement, ['Backlog', 'Doing', 'Review', 'Done'].map((lane, index) => {
      const key = lane.toLowerCase()
      const column = { key, label: zh ? ['待办', '进行中', '评审', '已结束'][index]! : lane, items: cards.filter(card => card.column === key) }
      return <KanbanColumnView key={key} column={column} zh={zh} open={open} groupByStage={false} />
    }), zh)}
  </section>
}
