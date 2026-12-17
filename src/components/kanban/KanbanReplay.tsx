import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { boardGrid } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { replayControls, replayShortcut, replayReturnControls } from '@/lib/kanban/replay-transport.mjs'
import type { KanbanDataAdapter, KanbanDetail } from '@/lib/kanban/adapter'
import { createReplaySession, type ReplayHistory } from '@/lib/kanban/replay-session.mjs'
import { REPLAY_SPEEDS } from '@/lib/kanban/replay-element.mjs'
import { KanbanReplayFlow } from './KanbanReplayFlow'
import { KanbanColumnView } from './KanbanColumnView'
import { KanbanDialog } from './KanbanDialog'
import { KanbanStages } from './KanbanStages'
import { replaceInteractionHistoryState } from '@/lib/interaction-layer'
import { writeClipboardText } from '@/lib/clipboard'
import '@/lib/kanban/replay-console.css'
import '@/lib/kanban/replay-transport.css'

function localTime(value: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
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
  return { source: params.get('recording') || '', speed: REPLAY_SPEEDS.find(choice => choice === speed) || 1,
    mode: (params.get('mode') || value.mode) === 'clock' ? 'clock' : 'frame',
    activeOnly: params.has('active') ? params.get('active') === '1' : value.activeOnly === true,
    milestonesOnly: params.has('milestones') ? params.get('milestones') === '1' : value.milestonesOnly === true,
    compressIdle: params.has('idle') ? params.get('idle') === '1' : value.compressIdle !== false,
    flow: params.has('view') ? params.get('view') !== 'detail' : value.flow !== false,
    tag: params.has('tag') ? params.get('tag') || '' : typeof value.tag === 'string' ? value.tag : '',
    since: localTime(params.has('since') ? params.get('since') || '' : typeof value.since === 'string' ? value.since : ''),
    until: localTime(params.has('until') ? params.get('until') || '' : typeof value.until === 'string' ? value.until : '') }
}

function clock(time: number, zh: boolean) {
  return new Date(time).toLocaleString(zh ? 'zh-CN' : 'en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function KanbanReplay({ read, zh, revision, open, openAgent, storageKey, autoPlay = false }: {
  autoPlay?: boolean
  read: NonNullable<KanbanDataAdapter['replay']>; zh: boolean; revision: number; open: (id: string) => void; openAgent?: (id: string, cardId?: string) => void; storageKey?: string
}) {
  const [history, setHistory] = useState<ReplayHistory>()
  const [error, setError] = useState('')
  const [preferences, setPreferences] = useState(() => replayPreferences(autoPlay ? undefined : storageKey))
  const [automatic, setAutomatic] = useState(() => autoPlay && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [inView, setInView] = useState(false)
  const [settings, showSettings] = useState(false)
  const [shared, setShared] = useState('')
  const [inspection, inspect] = useState<KanbanDetail>()
  const root = useRef<HTMLElement>(null)
  const [, render] = useReducer((n: number) => n + 1, 0)
  const [focused, focus] = useState('')
  const [expandedLanes, setExpandedLanes] = useState<Set<string>>(new Set())
  const resume = useRef(false)
  const position = useRef<{ at: number; event?: string; source: boolean; playing: boolean; filter: string } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    read(signal).then(result => {
      if (signal.aborted) return
      setHistory(result); setError('')
    }).catch(() => { if (!controller.signal.aborted) setError(zh ? '无法读取回放，请刷新重试。' : 'Could not load replay. Refresh to retry.') })
    return () => controller.abort()
  }, [read, revision, zh])
  useEffect(() => {
    if (storageKey && !autoPlay) try { localStorage.setItem(storageKey + ':replay', JSON.stringify(preferences)) } catch { /* optional reader state */ }
  }, [preferences, storageKey, autoPlay])
  const { flow, activeOnly, ...playback } = preferences
  const { source, speed, mode, compressIdle, milestonesOnly, since, until, tag } = playback
  const session = useMemo(() => history && createReplaySession(history,
    { source, speed, mode, compressIdle, milestonesOnly, since, until, tag }, () => root.current, render),
  [history, source, speed, mode, compressIdle, milestonesOnly, since, until, tag])
  useLayoutEffect(() => {
    if (!session) return
    session.activate()
    const prev = position.current
    const params = new URLSearchParams(location.search)
    const eventId = prev ? prev.source === session.imported && prev.event : params.get('event')
    const index = eventId ? session.events.findIndex(e => e.id === eventId) : -1
    const time = prev ? prev.source === session.imported ? prev.at : NaN : Date.parse(params.get('at') || '')
    const filter = JSON.stringify([source, tag, since, until])
    if (index >= 0) session.seek(index + 1)
    else if (Number.isFinite(time) && time > session.start) session.seekTime(time)
    if (prev?.playing && prev.filter === filter) session.toggle()
    if (!autoPlay && document.activeElement === document.body) root.current?.focus({ preventScroll: true })
    return () => {
      position.current = { at: session.clock, event: session.events[session.frame - 1]?.id, source: session.imported, playing: session.playing, filter }
      session.dispose()
    }
  }, [session, source, tag, since, until, autoPlay])
  useEffect(() => {
    if (!automatic || !session || !root.current) return
    const observer = new IntersectionObserver(([entry]) => {
      setInView(!!entry && entry.intersectionRatio >= 0.1)
    }, { threshold: 0.1 })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [automatic, session])
  useEffect(() => {
    if (!automatic || !session || !session.visible().length || inView === session.playing) return
    if (inView && session.frame === session.events.length) {
      const timer = window.setTimeout(() => session.toggle(), 2400)
      return () => clearTimeout(timer)
    }
    session.toggle()
  }, [automatic, inView, session, session?.playing, session?.frame])
  useLayoutEffect(() => { session?.finishTransition() })
  useEffect(() => {
    if (!automatic || !inView) return
    // Follow the active station on narrow screens without scrolling the host page.
    const station = root.current?.querySelector('.kb-replay-hit')?.closest('.kb-station')
    const rail = station?.closest('.kb-board-scroll')
    if (!station || !rail || rail.scrollWidth <= rail.clientWidth) return
    const target = station.getBoundingClientRect()
    const bounds = rail.getBoundingClientRect()
    if (target.left < bounds.left || target.right > bounds.right) {
      rail.scrollBy({ left: target.left - bounds.left + (target.width - bounds.width) / 2, behavior: 'smooth' })
    }
  }, [automatic, inView, session?.frame])
  useLayoutEffect(() => {
    if (!focused) return
    const card = root.current?.querySelector<HTMLElement>('[data-open-item="' + CSS.escape(focused) + '"]')
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focused, flow])
  function setting<K extends keyof typeof preferences>(key: K, value: typeof preferences[K]) {
    setPreferences(current => ({ ...current, [key]: value }))
  }
  async function share() {
    if (!session) return
    const url = new URL(location.href)
    url.searchParams.delete('id')
    const current = session.events[session.frame - 1]
    for (const [key, value] of Object.entries({ replay: '1', recording: session.imported ? 'imported' : 'native',
      speed: String(speed), mode, active: activeOnly ? '1' : '0', milestones: milestonesOnly ? '1' : '0', idle: compressIdle ? '1' : '0',
      view: flow ? 'flow' : 'detail', tag, since: isoTime(since), until: isoTime(until), at: current?.ts || '', event: current?.id || '', frame: current ? '' : '0' })) {
      if (value) url.searchParams.set(key, value)
      else url.searchParams.delete(key)
    }
    replaceInteractionHistoryState(globalThis.history.state, url)
    try { await writeClipboardText(url.href); setShared(zh ? '已复制回放链接' : 'Replay link copied') }
    catch { setShared(zh ? '无法复制链接' : 'Could not copy replay link') }
  }
  if (error) return <p role="alert">{error}</p>
  if (!session || !history) return <p role="status">{zh ? '正在读取回放…' : 'Loading replay…'}</p>
  const label = zh ? '回放时间轴' : 'Replay timeline'
  const invalid = !!since && !!until && Date.parse(since) > Date.parse(until)
  const empty = !(session.imported ? history.recording?.events.length : history.events.length)
  const disabled = invalid || !session.visible().length
  const current = session.events[session.frame - 1]
  const snap = session.snapshot()
  const cards = snap.items.filter(card => !card.archived && (!tag || card.tags?.includes(tag)))
  const showCard = (id: string) => {
    const item = snap.items.find(c => c.id === id)
    if (item) { resume.current = session.playing; session.pause(); inspect(item) }
  }
  const returnToFrame = (play: boolean) => { inspect(undefined); if (play && session.frame < session.events.length) session.toggle(); resume.current = false }
  const closeCard = () => returnToFrame(resume.current)
  const locate = (id: string) => {
    if (focused !== id) { focus(id); return }
    const card = root.current?.querySelector<HTMLElement>('[data-open-item="' + CSS.escape(id) + '"]')
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const windowEnd = Date.parse(session.window.until || '')
  const span = windowEnd - Date.parse(session.window.since || '')
  const presets = [6, 24, 72, 168].filter(h => h * 3600000 <= span)
  const setRange = (hours?: number) => setPreferences(p => ({ ...p, since: hours ? localTime(new Date(windowEnd - hours * 3600000).toISOString()) : '', until: '' }))
  const lanes = zh ? ['待办', '进行中', '评审', '已结束'] : ['Backlog', 'Doing', 'Review', 'Done']
  const hit = current?.item_id ? { id: current.item_id, title: current.pop?.title || current.action || current.kind,
    detail: current.pop?.detail, tone: current.pop?.tone || current.kind } : undefined
  const percent = Math.max(0, Math.min(100, (session.clock - session.start) / Math.max(1, session.end - session.start) * 100))
  return <section className="kb-playback" aria-label={label} ref={root} tabIndex={-1}
    onPointerDownCapture={() => setAutomatic(false)} onKeyDownCapture={() => setAutomatic(false)} onKeyDown={event => {
    if (disabled || inspection) return
    const action = replayShortcut(event, event.target instanceof Element ? event.target : null)
    if (!action) return
    event.preventDefault()
    if (action === 'flow' || action === 'detail') setting('flow', action === 'flow')
    else if (action === 'toggle') session.toggle()
    else session.step(action === 'next' ? 1 : -1)
  }}>
    {history.recording && (history.events.length > 0 || !session.imported) && <label className="kb-recording-source">{zh ? '回放来源' : 'Recording'}
      <select className="kb-select" value={session.imported ? 'imported' : 'native'} onChange={e => setting('source', e.target.value)}>
        <option value="imported">{zh ? '导入的历史' : 'Imported history'}</option><option value="native">{zh ? '本机历史' : 'Local history'}</option>
      </select></label>}
    {empty ? <p className="kb-replay-empty" role="status">{zh ? '当前只有起始快照。看板发生变更后，即可回放。' : 'Only the starting snapshot is available. Playback begins with the first board change.'}</p> :
    <div className="kb-rp-deck">
      <div className="kb-playback-tools">
        {!!presets.length && <div className="kb-rp-seg" role="group" aria-label={zh ? '时间窗口' : 'Time window'}>{presets.map(h => {
          const selected = !until && (since === localTime(new Date(windowEnd - h * 3600000).toISOString()) || (!since && span === h * 3600000))
          return <button className={'kb-rp-segbtn' + (selected ? ' active' : '')} aria-pressed={selected} key={h} onClick={() => setRange(span === h * 3600000 ? undefined : h)}>{h < 48 ? h + 'h' : h / 24 + (zh ? '天' : 'd')}</button>
        })}</div>}
        <button className="kb-rp-pill" aria-expanded={settings} onClick={() => showSettings(!settings)}>{zh ? '自定义区间' : 'Custom range'}</button>
        <select className="kb-select kb-tag" aria-label={zh ? '标签' : 'Replay tag'} value={tag} onChange={e => setting('tag', e.target.value)}><option value="">{zh ? '全部标签' : 'All tags'}</option>{session.tags.map(t => <option key={t}>{t}</option>)}</select>
        <div className="kb-rp-seg kb-replay-views" role="group" aria-label={zh ? '回放视图' : 'Replay view'}>
          <button className={'kb-rp-segbtn' + (flow ? ' active' : '')} aria-pressed={flow} onClick={() => setting('flow', true)}>{zh ? '产线流量' : 'Stage flow'}</button>
          <button className={'kb-rp-segbtn' + (!flow ? ' active' : '')} aria-pressed={!flow} onClick={() => setting('flow', false)}>{zh ? '卡片细节' : 'Card detail'}</button></div>
        <button className={'kb-rp-pill' + (milestonesOnly ? ' active' : '')} aria-pressed={milestonesOnly} onClick={() => setting('milestonesOnly', !milestonesOnly)}>{zh ? '关键节点' : 'Milestones only'}</button>
        <button className={'kb-rp-pill' + (activeOnly ? ' active' : '')} aria-pressed={activeOnly} onClick={() => setting('activeOnly', !activeOnly)}>{zh ? '仅活跃卡' : 'Active cards only'}</button>
        <button className="kb-rp-pill" aria-label={zh ? '复制回放链接' : 'Copy replay link'} onClick={() => void share()}>{zh ? '分享' : 'Share'}</button>
      </div>
      <div className="kb-deck-main"><div className="kb-deck-transport">
        <div className="kb-replay-controls">{replayControls(session.playing, zh).map(({ action, className, title, content }) => <button type="button" key={action} className={className} title={title} disabled={disabled}
          onClick={{ first: () => session.seek(0), prev: () => session.step(-1), toggle: () => session.toggle(), next: () => session.step(1) }[action]}
          dangerouslySetInnerHTML={{ __html: content }} />)}</div>
        <div className="kb-rp-spds" role="group" aria-label={zh ? '速度' : 'Playback speed'}>{REPLAY_SPEEDS.map(s =>
          <button key={s} className={'kb-rp-spd' + (speed === s ? ' active' : '')} aria-pressed={speed === s} onClick={() => setting('speed', s)}>{s}×</button>)}</div>
        <div className="kb-rp-seg" role="group" aria-label={zh ? '播放节奏' : 'Time mode'}>{['clock','frame'].map(m =>
          <button key={m} className={'kb-rp-segbtn' + (mode === m ? ' active' : '')} aria-pressed={mode === m} onClick={() => setting('mode', m)}>{m === 'clock' ? (zh ? '时间流' : 'Clock') : (zh ? '逐事件' : 'Per event')}</button>)}</div>
      </div>
      <div className="kb-wave-scrub" onPointerDown={event => {
        if (disabled || event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.querySelector('input')?.focus()
        const rect = event.currentTarget.getBoundingClientRect()
        session.seekTime(session.start + (event.clientX - rect.left) / rect.width * (session.end - session.start))
      }} onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const rect = event.currentTarget.getBoundingClientRect()
        session.seekTime(session.start + (event.clientX - rect.left) / rect.width * (session.end - session.start))
      }}>
        <div dangerouslySetInnerHTML={{ __html: session.waveform() }} />
        <span className="kb-wave-needle" style={{ left: percent + '%' }} />
        <input type="range" aria-label={label} min={0} max={mode === 'clock' ? 1000 : session.events.length}
          value={mode === 'clock' ? Math.round(percent * 10) : session.frame} disabled={disabled}
          onChange={e => mode === 'clock' ? session.seekTime(session.start + (session.end - session.start) * Number(e.target.value) / 1000) : session.seek(Number(e.target.value))} />
      </div>
      <output className="kb-clock">{clock(session.clock, zh)} <small title={session.frame + '/' + session.events.length}>{session.skipNote || (milestonesOnly ? session.visible().filter(i => i < session.frame).length + '/' + session.visible().length : session.frame + '/' + session.events.length)}</small></output></div>
      <div onClick={e => {
        const id = e.target instanceof Element && e.target.closest<HTMLElement>('[data-replay-ticker-item]')?.dataset.replayTickerItem
        if (id) locate(id)
      }} dangerouslySetInnerHTML={{ __html: session.status(snap, zh) }} />
      {settings && <div className="kb-playback-settings">
        <label>{zh ? '开始时间' : 'Since'}<input className="kb-input" type="datetime-local" step="1" value={since} onChange={e => setting('since', e.target.value)} /></label>
        <label>{zh ? '结束时间' : 'Until'}<input className="kb-input" type="datetime-local" step="1" value={until} onChange={e => setting('until', e.target.value)} /></label>
        {(since || until) && <button className="kb-btn sm" onClick={() => setRange()}>{zh ? '整个窗口' : 'Full window'}</button>}
        <label><input type="checkbox" checked={compressIdle} onChange={e => setting('compressIdle', e.target.checked)} />{zh ? '压缩空闲时间' : 'Compress idle time'}</label>
      </div>}
      {invalid ? <p role="alert">{zh ? '结束时间不能早于开始时间。' : 'Until must not precede Since.'}</p> : disabled && <p role="status">{zh ? '所选时间范围没有匹配的事件。' : 'No matching events in the selected window.'}</p>}
      {shared && <small role="status">{shared}</small>}
    </div>}
    {!invalid && (flow ? <KanbanReplayFlow cards={cards} activeOnly={activeOnly} focused={focused} zh={zh} open={showCard} readings={snap.stageFlowMap} counters={snap.counters} hit={hit} /> : boardGrid(reactBoardElement, ['backlog','doing','review','done'].map((key, i) => {
      const lane = cards.filter(c => c.column === key)
      const active = lane.filter(c => c.id === focused || c._replayTouched || (c._replayFloatRank ?? Infinity) <= 1)
      const folded = activeOnly && key !== 'done' && !expandedLanes.has(key) && lane.length - active.length > 4
      return <KanbanColumnView key={key} hit={hit} focused={focused} column={{ key, label: lanes[i]!, items: folded ? active : lane }} zh={zh} open={showCard} openAgent={openAgent} groupByStage={false}
        footer={folded && <button className="kb-replay-idle-fold" onClick={() => setExpandedLanes(prev => new Set(prev).add(key))}>+{lane.length - active.length} {zh ? '静置' : 'inactive'}</button>} />
    }), zh))}
    {inspection && <KanbanDialog title={inspection.title} zh={zh} close={closeCard}>
      <p>{inspection.id} · {empty ? (zh ? '起始快照' : 'Starting snapshot') : clock(session.clock, zh)} · {inspection.column_label || inspection.column}</p>
      {inspection.summary && <p>{inspection.summary}</p>}
      <KanbanStages budget={inspection.stage_budget} column={inspection.column || ''} zh={zh} />
      {!!inspection.active_agents?.length && <p>{inspection.active_agents.map(a => a.display_name || a.agent_id).join(' · ')}</p>}
      <div className="kb-replay-views">{replayReturnControls(resume.current, zh).map(({ action, label }) =>
        <button className="kb-btn" key={action} onClick={() => returnToFrame(action === 'resume')}>{label}</button>)}</div>
      <button className="kb-btn" onClick={() => open(inspection.id)}>{zh ? '打开当前卡片' : 'Open current card'}</button>
    </KanbanDialog>}
  </section>
}
