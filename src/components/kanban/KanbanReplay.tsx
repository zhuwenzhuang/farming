import { boardGrid } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { useEffect, useMemo, useRef, useState } from 'react'
import { replayControls } from '@/lib/kanban/replay-transport.mjs'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import type { KanbanReplay as Replay } from '../../../shared/kanban'
import { KanbanReplayFlow } from './KanbanReplayFlow'
import { KanbanColumnView } from './KanbanColumnView'
import '@/lib/kanban/replay-transport.css'
import { REPLAY_SPEEDS, REPLAY_SPEED_DELAY } from '@/lib/kanban/replay-element.mjs'
import { replaceInteractionHistoryState } from '@/lib/interaction-layer'
import { writeClipboardText } from '@/lib/clipboard'

type Speed = typeof REPLAY_SPEEDS[number]
function localTime(value: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function isoTime(value: string) { return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '' }
function replayPreferences(key?: string) {
  const params = new URLSearchParams(location.search)
  let value: Record<string, unknown> = {}
  try {
    const parsed: unknown = key && JSON.parse(localStorage.getItem(key + ':replay') || '{}')
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = Object.fromEntries(Object.entries(parsed))
  } catch { value = {} }
  const speed = Number(params.get('speed') || value.speed || 1)
  return { speed: REPLAY_SPEEDS.find(choice => choice === speed) || 1,
    mode: (params.get('mode') || value.mode) === 'clock' ? 'clock' : 'frame',
    activeOnly: params.has('active') ? params.get('active') === '1' : value.activeOnly === true,
    milestonesOnly: params.has('milestones') ? params.get('milestones') === '1' : value.milestonesOnly === true,
    compressIdle: params.has('idle') ? params.get('idle') === '1' : value.compressIdle !== false,
    flow: params.has('view') ? params.get('view') !== 'detail' : value.flow !== false,
    tag: params.has('tag') ? params.get('tag') || '' : typeof value.tag === 'string' ? value.tag : '',
    since: localTime(params.has('since') ? params.get('since') || '' : typeof value.since === 'string' ? value.since : ''),
    until: localTime(params.has('until') ? params.get('until') || '' : typeof value.until === 'string' ? value.until : '') }
}

export function KanbanReplay({ read, zh, revision, open, openAgent, storageKey }: {
  read: NonNullable<KanbanDataAdapter['replay']>; zh: boolean; revision: number; open: (id: string) => void; openAgent?: (id: string, cardId?: string) => void; storageKey?: string
}) {
  const [history, setHistory] = useState<Replay>()
  const [error, setError] = useState('')
  const [frame, setFrame] = useState(0)
  const initialFrameApplied = useRef(false)
  const [playing, play] = useState(false)
  const [preferences, setPreferences] = useState(() => replayPreferences(storageKey))
  const [shared, setShared] = useState('')
  const count = history?.events.length || 0
  const invalidWindow = !!preferences.since && !!preferences.until && Date.parse(preferences.since) > Date.parse(preferences.until)
  const windowStart = preferences.since ? (history?.events || []).reduce((position, event, index) => Date.parse(event.at) < Date.parse(preferences.since) ? index + 1 : position, 0) : 0
  const windowEnd = preferences.until ? (history?.events || []).reduce((position, event, index) => Date.parse(event.at) <= Date.parse(preferences.until) ? index + 1 : position, 0) : count
  const eligible = useMemo(() => (history?.events || []).flatMap((event, index) => {
    const at = Date.parse(event.at)
    if (preferences.since && at < Date.parse(preferences.since) || preferences.until && at > Date.parse(preferences.until)) return []
    if (preferences.milestonesOnly && !['created', 'stage', 'move', 'close', 'reopen', 'doc'].includes(event.action)) return []
    return [index + 1]
  }), [history, preferences.since, preferences.until, preferences.milestonesOnly])
  useEffect(() => { play(false); setFrame(value => Math.max(windowStart, Math.min(windowEnd, value))) }, [windowStart, windowEnd, preferences.milestonesOnly])
  useEffect(() => {
    if (!storageKey) return
    try { localStorage.setItem(storageKey + ':replay', JSON.stringify(preferences)) } catch { return }
  }, [preferences, storageKey])
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    read(signal).then(result => {
      if (signal.aborted) return
      setHistory(result)
      setError('')
      if (initialFrameApplied.current) return
      initialFrameApplied.current = true
      const at = new URLSearchParams(location.search).get('at')
      if (at && Number.isFinite(Date.parse(at))) setFrame(result.events.reduce((position, event, index) => Date.parse(event.at) <= Date.parse(at) ? index + 1 : position, 0))
      else if (new URLSearchParams(location.search).get('frame') === '0') setFrame(0)
    }).catch(() => {
      if (!controller.signal.aborted) setError(zh ? '无法读取回放，请刷新重试。' : 'Could not load replay. Refresh to retry.')
    })
    return () => controller.abort()
  }, [read, zh, revision])
  useEffect(() => {
    if (!playing) return
    const next = eligible.find(index => index > frame)
    if (next === undefined) { play(false); return }
    const eventDelay = history && history.events[next - 1] && history.events[frame - 1]
      ? Date.parse(history.events[next - 1]!.at) - Date.parse(history.events[frame - 1]!.at) : 1500
    const clockDelay = eventDelay / preferences.speed
    const delay = preferences.mode === 'clock' ? Math.max(180, preferences.compressIdle ? Math.min(1500, clockDelay) : Math.min(2147483647, clockDelay)) : REPLAY_SPEED_DELAY[preferences.speed]
    const timer = setTimeout(() => {
      if (next === eligible[eligible.length - 1]) play(false)
      setFrame(next)
    }, delay)
    return () => clearTimeout(timer)
  }, [frame, playing, eligible, history, preferences.mode, preferences.speed, preferences.compressIdle])
  const cards = useMemo(() => {
    const at = new Map(history?.baseline.map(card => [card.id, card]))
    for (const event of history?.events.slice(0, frame) || []) {
      if (event.card) at.set(event.id, event.card)
    }
    return Array.from(at.values()).filter(card => !card.archived && (!preferences.activeOnly || card.active_agents?.some(agent => agent.alive !== false))
      && (!preferences.tag || card.tags?.includes(preferences.tag)))
  }, [history, frame, preferences.activeOnly, preferences.tag])
  function toggle() {
    if (!eligible.length || invalidWindow) return
    if (frame >= windowEnd) setFrame(windowStart)
    play(!playing)
  }
  function seek(next: number) { play(false); setFrame(Math.max(windowStart, Math.min(windowEnd, next))) }
  function step(direction: 1 | -1) {
    seek(direction === 1 ? eligible.find(index => index > frame) ?? windowEnd : [...eligible].reverse().find(index => index < frame) ?? windowStart)
  }
  async function share() {
    const url = new URL(location.href)
    url.searchParams.delete('id'); url.searchParams.set('replay', '1')
    for (const [key, value] of Object.entries({ speed: String(preferences.speed), mode: preferences.mode, active: preferences.activeOnly ? '1' : '0',
      milestones: preferences.milestonesOnly ? '1' : '0', idle: preferences.compressIdle ? '1' : '0', view: preferences.flow ? 'flow' : 'detail',
      tag: preferences.tag, since: isoTime(preferences.since), until: isoTime(preferences.until),
      at: history?.events[frame - 1]?.at || '', frame: frame ? '' : '0' })) {
      url.searchParams.set(key, value)
    }
    replaceInteractionHistoryState(globalThis.history.state, url)
    try { await writeClipboardText(url.href); setShared(zh ? '已复制回放链接' : 'Replay link copied') }
    catch { setShared(zh ? '无法复制链接' : 'Could not copy replay link') }
  }
  if (error) return <p role="alert">{error}</p>
  if (!history) return <p role="status">{zh ? '正在读取回放…' : 'Loading replay…'}</p>
  const event = history.events[frame - 1]
  const label = zh ? '回放时间轴' : 'Replay timeline'
  const tags = [...new Set([...history.baseline, ...history.events.flatMap(event => event.card ? [event.card] : [])].flatMap(card => card.tags || []))].sort()
  const reportEvents = eligible.map(index => history.events[index - 1]!).filter(Boolean)
  const actors = [...new Set(reportEvents.flatMap(event => event.actor ? [event.actor] : []))]
  return <section aria-label={label} onKeyDown={event => {
    if (!(event.target instanceof HTMLButtonElement)) return
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      step(event.key === 'ArrowLeft' ? -1 : 1)
    }
  }}>
    <div className="kb-rp-deck">
      <div className="kb-deck-main">
        <div className="kb-deck-transport">
          {replayControls(playing, zh).map(({ action, className, title, content }) =>
            <button type="button" key={action} className={className} title={title} disabled={!eligible.length || invalidWindow}
              {...{ ['data-replay-' + action]: '' }}
              onClick={{ first: () => seek(windowStart), prev: () => step(-1), toggle, next: () => step(1) }[action]}
              dangerouslySetInnerHTML={{ __html: content }} />)}
        </div>
        <input type="range" aria-label={label} min={windowStart} max={Math.max(windowStart, windowEnd)} value={frame} disabled={!eligible.length || invalidWindow}
          onChange={e => seek(Number(e.currentTarget.value))} />
        <output>{frame}/{count}</output>
        <div role="group" aria-label={zh ? '回放视图' : 'Replay view'}>
          <button className={'kb-btn sm' + (preferences.flow ? ' is-active' : '')} aria-pressed={preferences.flow} onClick={() => setPreferences(value => ({ ...value, flow: true }))}>{zh ? '产线流量' : 'Stage flow'}</button>
          <button className={'kb-btn sm' + (!preferences.flow ? ' is-active' : '')} aria-pressed={!preferences.flow} onClick={() => setPreferences(value => ({ ...value, flow: false }))}>{zh ? '卡片细节' : 'Card detail'}</button>
        </div>
      </div>
      {event ? <span>{[new Date(event.at).toLocaleString(), event.id, event.action, event.actor].filter(Boolean).join(' · ')}</span>
        : <span>{zh ? '记录开始时的看板' : 'Board at the start of recorded history'}</span>}
    </div>
    <div className="kanban-facets">
      <label className="kb-field">{zh ? '速度' : 'Playback speed'}<select className="kb-select" value={preferences.speed} onChange={event => {
        const speed: Speed = REPLAY_SPEEDS.find(choice => choice === Number(event.target.value)) || 1
        setPreferences(value => ({ ...value, speed }))
      }}>{REPLAY_SPEEDS.map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
      <label className="kb-field">{zh ? '时间模式' : 'Time mode'}<select className="kb-select" value={preferences.mode} onChange={event => { const mode = event.target.value; setPreferences(value => ({ ...value, mode })) }}><option value="frame">{zh ? '逐事件' : 'Per event'}</option><option value="clock">{zh ? '时间流' : 'Clock'}</option></select></label>
      <label className="kb-field">{zh ? '标签' : 'Replay tag'}<select className="kb-select" value={preferences.tag} onChange={event => { const tag = event.target.value; setPreferences(value => ({ ...value, tag })) }}><option value="">{zh ? '全部' : 'All'}</option>{tags.map(tag => <option key={tag}>{tag}</option>)}</select></label>
      <label className="kb-field">{zh ? '开始时间' : 'Since'}<input className="kb-input" type="datetime-local" value={preferences.since} onChange={event => { const since = event.target.value; play(false); setPreferences(value => ({ ...value, since })) }} /></label>
      <label className="kb-field">{zh ? '结束时间' : 'Until'}<input className="kb-input" type="datetime-local" value={preferences.until} onChange={event => { const until = event.target.value; play(false); setPreferences(value => ({ ...value, until })) }} /></label>
    </div>
    <div className="kanban-action-row">
      <label><input type="checkbox" checked={preferences.activeOnly} onChange={event => { const activeOnly = event.target.checked; setPreferences(value => ({ ...value, activeOnly })) }} />{zh ? '仅在线 Agent' : 'Active agents only'}</label>
      <label><input type="checkbox" checked={preferences.milestonesOnly} onChange={event => { const milestonesOnly = event.target.checked; play(false); setPreferences(value => ({ ...value, milestonesOnly })) }} />{zh ? '仅里程碑' : 'Milestones only'}</label>
      <label><input type="checkbox" checked={preferences.compressIdle} onChange={event => { const compressIdle = event.target.checked; setPreferences(value => ({ ...value, compressIdle })) }} />{zh ? '压缩空闲时间' : 'Compress idle time'}</label>
      <button className="kb-btn sm" onClick={() => void share()}>{zh ? '复制回放链接' : 'Copy replay link'}</button>
      {shared && <span role="status">{shared}</span>}
    </div>
    {invalidWindow ? <p role="alert">{zh ? '结束时间不能早于开始时间。' : 'Until must not precede Since.'}</p> : !eligible.length && <p role="status">{zh ? '所选时间范围没有匹配的事件。' : 'No matching events in the selected window.'}</p>}
    <details className="kanban-records"><summary>{zh ? '回放报告' : 'Replay report'} · {reportEvents.length} {zh ? '个事件' : 'events'}</summary>
      <p>{zh ? '参与者' : 'Participants'}: {actors.join(' · ') || '—'}</p>
      <p>{reportEvents[0]?.at || '—'} → {reportEvents[reportEvents.length - 1]?.at || '—'}</p>
      <button className="kb-btn sm" onClick={() => void writeClipboardText(['# Replay report', ...reportEvents.map(event => `${event.at} · ${event.id} · ${event.action} · ${event.actor || ''}`)].join('\n'))
        .then(() => setShared(zh ? '已复制回放报告' : 'Replay report copied')).catch(() => setShared(zh ? '无法复制报告' : 'Could not copy replay report'))}>{zh ? '复制报告' : 'Copy report'}</button>
      <ul>{reportEvents.map((event, index) => <li key={index}>{event.at} · <button className="kb-agent-link" onClick={() => seek(eligible[index]!)}>{event.id} · {event.action}</button> · {event.actor}</li>)}</ul>
    </details>
    {!invalidWindow && (preferences.flow ? <KanbanReplayFlow cards={cards} zh={zh} open={open} /> : boardGrid(reactBoardElement, ['Backlog', 'Doing', 'Review', 'Done'].map((lane, index) => {
      const key = lane.toLowerCase()
      const column = { key, label: zh ? ['待办', '进行中', '评审', '已结束'][index]! : lane, items: cards.filter(card => card.column === key) }
      return <KanbanColumnView key={key} column={column} zh={zh} open={open} openAgent={openAgent} storageKey={storageKey && storageKey + ':replay'} groupByStage={false} />
    }), zh))}
  </section>
}
