import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { replaceInteractionHistoryState } from '@/lib/interaction-layer'
import {
  kanbanSourceStorageKey, nativeKanbanSource as nativeSource, savedKanbanSource,
} from '@/lib/kanban/source'
import { kanbanBoardId } from '../../../shared/kanban-boards'
import { kanbanHttpAdapter, readKanbanBoards, type KanbanBoardRegistry } from '@/lib/kanban/adapter'
import { kanbanUrl } from '@/lib/kanban/navigation'
import { reportClientTelemetry } from '@/lib/telemetry-client'
import { KanbanSettings } from './KanbanSettings'
import { KanbanSurface } from './KanbanSurface'
import { SettingsGlyph } from '../IconGlyphs'

function boardId() { return new URLSearchParams(location.search).get('board') || '' }
function cardId() { return new URLSearchParams(location.search).get('id') || null }

export function KanbanPage({ zh, openAgent, readOnly = false }: { zh: boolean; openAgent?: (id: string, cardId?: string) => void; readOnly?: boolean }) {
  const [source, setSource] = useState(savedKanbanSource)
  const [board, setBoard] = useState(boardId)
  const [id, setId] = useState(cardId)
  const [editing, edit] = useState(false)
  const [registry, setRegistry] = useState<KanbanBoardRegistry>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const native = source === nativeSource
  const invalid = !source || !!board && !kanbanBoardId.safeParse(board).success
  const adapter = useMemo(() => invalid ? null : kanbanHttpAdapter(source, { readOnly, board }), [source, readOnly, board, invalid])
  const scope = board ? source + '/boards/' + board : source

  useLayoutEffect(() => {
    if (!source || board) return
    // Pin legacy entries before their anchors are rendered or shared.
    const url = new URL(location.href)
    if (!url.searchParams.has('kanbanSource')) url.searchParams.set('kanbanSource', native ? 'native' : source)
    if (history.state?.kanbanSource !== source || url.href !== location.href) {
      replaceInteractionHistoryState({ ...history.state, kanbanSource: source }, url)
    }
  }, [source, board, native])

  function reload() {
    setRegistry(previous => previous && { ids: previous.ids })
    setFailed(false)
    refresh(n => n + 1)
  }
  useEffect(() => {
    if (!native) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    readKanbanBoards(signal, readOnly).then(value => {
      if (controller.signal.aborted) return
      setRegistry(value)
      setFailed(false)
    }).catch(() => {
      if (controller.signal.aborted) return
      setRegistry(undefined)
      setFailed(true)
    })
    return () => controller.abort()
  }, [native, readOnly, revision])
  useEffect(() => {
    const restore = () => {
      const next = savedKanbanSource()
      // Touch Back during a write is arbitrated by the modal scope.
      if (boardId() !== board || cardId() !== id || next !== source) edit(false)
      setId(cardId())
      setBoard(boardId())
      setSource(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [board, id, source])
  function switchBoard(next: string, path = nativeSource) {
    const url = kanbanUrl(undefined, next, path === nativeSource ? 'native' : path)
    if (editing) replaceInteractionHistoryState({ kanbanSource: path }, url)
    else history.pushState({ kanbanSource: path }, '', url)
    try { localStorage.setItem(kanbanSourceStorageKey, path) } catch { /* usable for this visit */ }
    setSource(path)
    setBoard(next)
    setId(null)
    edit(false)
  }
  function open(next: string | null) {
    history.pushState({ kanbanSource: source }, '', kanbanUrl(next || undefined))
    setId(next)
  }
  if (!adapter) return <div className="kanban-surface">
    <p role="alert">{!source
      ? (zh ? '此链接的数据源与当前连接不符。请先在看板设置中连接对应的数据源。'
        : 'This link uses a different source. Connect to it in Kanban settings first.')
      : (zh ? '看板 ID 无效。' : 'Invalid board ID.')}</p>
    <button className="kb-btn" onClick={() => switchBoard('')}>{zh ? '返回默认看板' : 'Open default board'}</button>
  </div>
  const ids = registry?.ids || []
  return <KanbanSurface key={scope} adapter={adapter} id={id} zh={zh} open={open} openAgent={native ? openAgent : undefined}
      onView={native && !readOnly ? () => reportClientTelemetry({ kind: 'kanban_view', action: id ? 'card_viewed' : 'board_opened' }) : undefined}
      storageKey={'farming.kanban.view:' + scope} onRefresh={native ? reload : undefined}
      actions={busy => <>
        {native && (ids.length > 0 || board) && <select className="code-field" aria-label={zh ? '选择看板' : 'Select board'}
          value={board} disabled={busy} title={board || (zh ? '默认看板' : 'Default board')} onChange={event => switchBoard(event.target.value)}>
          <option value="">{zh ? '默认看板' : 'Default board'}</option>
          {board && !ids.includes(board) && <option value={board}>{board}</option>}
          {ids.map(name => <option key={name} value={name}>{name}</option>)}
        </select>}
        {native && failed && <button className="kb-btn" onClick={reload}>{zh ? '重试加载看板列表' : 'Retry board list'}</button>}
        <button className="kb-btn" disabled={busy} aria-label={zh ? '数据源' : 'Source'} title={zh ? '看板设置' : 'Kanban settings'}
          onClick={() => { if (native && !readOnly) reload(); edit(true) }}><SettingsGlyph /></button>
      </>}>
    {editing && <KanbanSettings zh={zh} board={board} source={source} close={() => edit(false)}
      manage={native && !readOnly} settings={registry?.settings} failed={failed} reload={reload}
      connect={path => path === source ? edit(false) : switchBoard('', path)}
      saved={name => {
        if (name !== board) switchBoard(name)
        else edit(false)
        reload()
      }} />}
  </KanbanSurface>
}
