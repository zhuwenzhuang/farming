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
import { KanbanBoardMenu } from './KanbanBoardMenu'

function boardId() {
  const params = new URLSearchParams(location.search)
  // Preserve existing global card, replay, and external links exactly.
  if (!params.has('board') && !params.has('kanbanSource') && !params.has('id')
    && !params.has('replay') && savedKanbanSource() === nativeSource) return null
  return params.get('board') || ''
}
function cardId() { return new URLSearchParams(location.search).get('id') || null }

export function KanbanPage({ zh, project, openAgent, readOnly = false }: { zh: boolean; project?: string; openAgent?: (id: string, cardId?: string) => void; readOnly?: boolean }) {
  const [source, setSource] = useState(savedKanbanSource)
  const [selection, setBoard] = useState(boardId)
  const board = selection ?? ''
  const [id, setId] = useState(cardId)
  const [editing, edit] = useState(false)
  const [registry, setRegistry] = useState<KanbanBoardRegistry>()
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useState(0)
  const native = source === nativeSource
  const invalid = !source || !!board && !kanbanBoardId.safeParse(board).success
  const resolving = native && selection === null
  const adapter = useMemo(() => invalid || resolving ? null : kanbanHttpAdapter(source, { readOnly, board }),
    [source, readOnly, board, invalid, resolving])
  const scope = board ? source + '/boards/' + board : source

  useLayoutEffect(() => {
    if (!source || board || resolving) return
    // Pin legacy entries before their anchors are rendered or shared.
    const url = new URL(location.href)
    if (!url.searchParams.has('kanbanSource')) url.searchParams.set('kanbanSource', native ? 'native' : source)
    if (history.state?.kanbanSource !== source || url.href !== location.href) {
      replaceInteractionHistoryState({ ...history.state, kanbanSource: source }, url)
    }
  }, [source, board, native, resolving])

  useLayoutEffect(() => {
    if (!resolving || !registry) return
    const settings = registry.settings
    const active = project || settings?.projects[0]
    const explicit = active ? settings?.boards.filter(b => b.projects.includes(active)) : undefined
    const own = settings?.projectBoards.find(b => b.project === active)
    // Preserve an explicitly configured Harness. An unbound Project never shares the global store.
    const next = explicit?.length === 1 ? explicit[0]!.id : own?.id ?? ''
    if (!next && (active || registry.ids.length)) return
    replaceInteractionHistoryState({ ...history.state, kanbanSource: source }, kanbanUrl(undefined, next))
    setBoard(next)
  }, [project, registry, resolving, source])

  function reload() {
    setRegistry(previous => previous && { ids: previous.ids, names: previous.names, projectIds: previous.projectIds })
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
      if (boardId() !== selection || cardId() !== id || next !== source) edit(false)
      setId(cardId())
      setBoard(boardId())
      setSource(next)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [selection, id, source])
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
  if (resolving) return <div className="kanban-surface">
    {registry ? <KanbanBoardMenu zh={zh} board={null} busy={false} names={registry.names} ids={registry.ids}
      projectIds={registry.projectIds} select={switchBoard} />
      : failed ? <><p role="alert">{zh ? '无法加载项目看板。' : 'Could not load the project board.'}</p>
      <button type="button" className="kb-btn" onClick={reload}>{zh ? '重试' : 'Retry'}</button></>
      : <p role="status">{zh ? '正在加载项目看板…' : 'Loading project board…'}</p>}
  </div>
  if (!adapter) return <div className="kanban-surface">
    <p role="alert">{!source
      ? (zh ? '此链接的数据源与当前连接不符。请先在看板设置中连接对应的数据源。'
        : 'This link uses a different source. Connect to it in Kanban settings first.')
      : (zh ? '看板 ID 无效。' : 'Invalid board ID.')}</p>
    <button className="kb-btn" onClick={() => switchBoard('')}>{zh ? '打开全局看板' : 'Open global board'}</button>
  </div>
  return <KanbanSurface key={scope} adapter={adapter} id={id} zh={zh} open={open} openAgent={native ? openAgent : undefined}
      onView={native && !readOnly ? () => reportClientTelemetry({ kind: 'kanban_view', action: id ? 'card_viewed' : 'board_opened' }) : undefined}
      storageKey={'farming.kanban.view:' + scope} onRefresh={native ? reload : undefined}
      boardMenu={busy => <KanbanBoardMenu zh={zh} board={board} busy={busy} names={registry?.names} projectIds={registry?.projectIds} ids={native ? registry?.ids ?? [] : undefined}
        select={switchBoard} retry={native && failed ? reload : undefined}
        settings={() => { if (native && !readOnly) reload(); edit(true) }} />}>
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
