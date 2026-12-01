import { KanbanAgents } from './KanbanAgents'
import { KanbanActivity } from './KanbanActivity'
import { KanbanDocumentEditor } from './KanbanDocumentEditor'
import { docTabs, type DocumentKind } from '@/lib/kanban/document-editor'
import { renderStageLedger } from '@/lib/kanban/stage-ledger.mjs'
import '@/lib/kanban/detail-sections.css'
import { boardHeader, boardGrid } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { KanbanReplay } from './KanbanReplay'
import { KanbanCreate } from './KanbanCreate'
import { KanbanBee } from './KanbanBee'
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { RefreshGlyph } from '../IconGlyphs'
import { KanbanColumnView } from './KanbanColumnView'
import { KanbanStages } from './KanbanStages'
import { normalizeMarkdownPreviewSource } from '@/lib/markdown-preview-compatibility'
import type { KanbanColumn, KanbanDataAdapter, KanbanDetail } from '@/lib/kanban/adapter'
import { detailFrame } from '@/lib/kanban/detail-frame'
import '@/lib/kanban/detail-frame.css'
import { cardDocuments, documentTabs, renderDocumentTabs, type DocumentTab } from '@/lib/kanban/document-tabs'
import '@/lib/kanban/documents.css'
import '../../styles/kanban.css'

type Result = { columns: KanbanColumn[] } | { item: KanbanDetail }

function httpLink(value?: string | null) {
  if (!value) return undefined
  try {
    const url = value.startsWith('/') && !value.startsWith('//') ? new URL(value, location.origin) : new URL(value)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : undefined
  } catch { return undefined }
}

function CardMarkdown({ body }: { body: string }) {
  return <div className="code-agent-transcript-assistant code-markdown-preview">
    <MarkdownSurface components={{
      table: ({ children }) => <div className="code-transcript-table-scroll"><table>{children}</table></div>,
      a: ({ href, children }) => httpLink(href) ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>,
    }}>{normalizeMarkdownPreviewSource(body)}</MarkdownSurface>
  </div>
}

function CardDetail({ item, zh, saveDocument, saved }: {
  item: KanbanDetail; zh: boolean; saveDocument: KanbanDataAdapter['saveDocument']; saved: (value: KanbanDetail) => void
}) {
  const documents = cardDocuments(item)
  const [selected, select] = useState<DocumentTab>('human')
  const body = documents[selected] || (selected === 'human' ? item.summary : '')
  const [editing, edit] = useState<DocumentKind | null>(null)
  const links = item.external_links || []
  const attributes = [
    [zh ? '状态' : 'Status', item.column_label],
    [zh ? '当前阶段' : 'Stage', item.stage_label],
    [zh ? '优先级' : 'Priority', item.priority_label],
    [zh ? '负责人' : 'Assignee', item.assignee],
    [zh ? '当前跟进' : 'Active agents', item.active_agents?.map(a => a.display_name || a.agent_id).join(' · ')],
    [zh ? '历史推进' : 'Previous agents', item.historical_agents?.map(a => a.display_name || a.agent_id).join(' · ')],
    [zh ? '开发分支' : 'Branch', item.branch],
    [zh ? '开关' : 'Flag', item.flag],
    [zh ? '标签' : 'Tags', item.tags?.join(' · ')],
  ].filter(([, value]) => value)
  return detailFrame<ReactNode>((tag, className, label, ...children) =>
    createElement(tag, { className, 'aria-label': label || undefined }, ...children), {
    reviewing: item.column === 'review', zh, navigation: null,
    article: <div className="kanban-detail">
    <header>
      <small className="kanban-id">{item.id}</small>
      <h2>{item.title}</h2>
      {item.impact_metric && <p>{item.impact_metric}</p>}
    </header>
    {!!item.human_constraints?.length && <section className="kanban-constraints"><h3>{zh ? '补充说明与约束' : 'Constraints'}</h3>
      {item.human_constraints.map((c, i) => c.body_md && <CardMarkdown key={i} body={c.body_md} />)}
    </section>}
    {item.column !== 'review' && <KanbanStages budget={item.stage_budget} column={item.column || ''} zh={zh} />}
    <div onClick={event => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button') : null
      const tab = documentTabs.find(key => key === target?.dataset.detailTab)
      if (tab) { select(tab); edit(null) }
      const type = target?.dataset.editDoc
      if (type === 'design' || type === 'walkthrough' || type === 'test_report') edit(type)
    }} dangerouslySetInnerHTML={{ __html: renderDocumentTabs(item, selected, zh, '', !!saveDocument && !editing) }} />
    {editing && saveDocument && docTabs[editing] === selected
      ? <KanbanDocumentEditor item={item} kind={editing} zh={zh} save={saveDocument} cancel={() => edit(null)}
        saved={value => { saved(value); edit(null) }} />
      : body ? <CardMarkdown body={body} /> : selected !== 'human' && <p className="kb-empty">{zh ? '尚未提交该文档' : 'No document yet'}</p>}
    {item.column === 'review' && <KanbanStages budget={item.stage_budget} column={item.column} zh={zh} />}
    {!!item.timeline?.length && <KanbanActivity entries={item.timeline} zh={zh} markdown={value => <CardMarkdown body={value} />} />}
  </div>,
    properties: <>
    {attributes.length > 0 && <section className="kb-side-card kanban-properties"><h3>{zh ? '条目属性' : 'Properties'}</h3>
      <dl>{attributes.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div dangerouslySetInnerHTML={{ __html: renderStageLedger(item, zh) }} />
    </section>}
    {links.length > 0 && <section className="kb-side-card kanban-properties"><h3>{zh ? '关联产物' : 'Artifacts'} ({links.length})</h3>
      <ul>{links.map((link, index) => {
        const href = httpLink(link.url)
        const label = [link.kind, link.label || link.ref || link.url].filter(Boolean).join(' · ')
        return <li key={index}>{href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : label}</li>
      })}</ul>
    </section>}
    </>,
  })
}

/** The host owns routing and authentication, the surface owns the current read. */
export function KanbanSurface({ adapter, id, zh, open, actions }: {
  adapter: KanbanDataAdapter
  id: string | null
  zh: boolean
  open: (id: string | null) => void
  actions?: ReactNode
}) {
  const [replay, setReplay] = useState(false)
  const [agentsOpen, showAgents] = useState(false)
  const [creating, setCreating] = useState(false)
  const [revision, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const scroll = useRef<HTMLDivElement>(null)
  const boardTop = useRef(0)
  function select(next: string | null) {
    if (!id) boardTop.current = scroll.current?.scrollTop || 0
    open(next)
  }
  return <div className="kanban-surface" ref={scroll}>
    {boardHeader(reactBoardElement, id
        ? <button className="kb-btn" onClick={() => select(null)}>← {zh ? '看板' : 'Kanban'}</button>
        : <h1><KanbanBee />{zh ? 'Agent 看板' : 'Agent Kanban'}</h1>, <>
        {!id && !replay && <>
          <select className="code-field" aria-label={zh ? '筛选卡片' : 'Filter cards'} value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="all">{zh ? '全部条目' : 'All cards'}</option>
            <option value="stages">{zh ? '按阶段分组' : 'Group by stage'}</option>
            <option value="active">{zh ? '在线跟进' : 'Active agents'}</option>
            <option value="blocked">{zh ? '受阻或状态冲突' : 'Blocked or conflicting'}</option>
            <option value="archived">{zh ? '已归档' : 'Archived'}</option>
            <option value="muted">{zh ? '已忽略' : 'Muted'}</option>
          </select>
          <input className="kb-search" type="search" aria-label={zh ? '搜索卡片' : 'Search cards'}
            placeholder={zh ? '搜索编号、标题或标签…' : 'Search ID, title or tag…'} value={query}
            onChange={e => { boardTop.current = 0; setQuery(e.target.value) }} />
        </>}
        {!id && !replay && adapter.agents && adapter.agent && <button className="kb-btn" onClick={() => showAgents(true)}>Agents</button>}
        {!id && adapter.replay && <button className={replay ? 'kb-btn is-active' : 'kb-btn'} aria-pressed={replay} onClick={() => setReplay(value => !value)}>
          {replay ? (zh ? '返回实时看板' : 'Live board') : (zh ? '▶ 回放' : '▶ Replay')}</button>}
        {!id && !replay && adapter.create && <button className="kb-btn primary" onClick={() => setCreating(true)}>{zh ? '新建条目' : 'New card'}</button>}
        <button className="kb-btn" aria-label={zh ? '刷新' : 'Refresh'} title={zh ? '刷新' : 'Refresh'} onClick={() => refresh(r => r + 1)}><RefreshGlyph /></button>{actions}
      </>)}
    {agentsOpen && adapter.agents && adapter.agent && <KanbanAgents list={adapter.agents} detail={adapter.agent}
      open={select} close={() => showAgents(false)} markdown={value => <CardMarkdown body={value} />} zh={zh} />}
    {creating && adapter.create && <KanbanCreate zh={zh} create={adapter.create} close={() => setCreating(false)} open={select} />}
    {!id && replay && adapter.replay ? <KanbanReplay key={revision} read={adapter.replay} zh={zh} open={select} /> : <KanbanRead key={JSON.stringify([id, revision, zh])} adapter={adapter} id={id} query={query} filter={filter} open={select} zh={zh}
      onLoaded={() => { if (scroll.current) scroll.current.scrollTop = id ? 0 : boardTop.current }} />}
  </div>
}

function KanbanRead({ adapter, id, zh, open, query, filter, onLoaded }: {
  adapter: KanbanDataAdapter; id: string | null; zh: boolean; open: (id: string) => void
  query: string; filter: string; onLoaded: () => void
}) {
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const restore = useRef(onLoaded)
  useEffect(() => { if (result) restore.current() }, [result])
  useEffect(() => {
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setError(zh ? '读取超时，请刷新重试。' : 'The request timed out. Refresh to retry.')
    }, 15000)
    const request = id
      ? adapter.item(id, controller.signal).then(item => ({ item }))
      : adapter.columns(controller.signal).then(columns => ({ columns }))
    request.then(value => { if (!controller.signal.aborted) setResult(value) }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      const status = reason instanceof Error && /^HTTP \d{3}$/.test(reason.message) ? ` (${reason.message})` : ''
      setError((zh ? '无法读取看板，请检查数据源路径和登录状态。' : 'Could not load Kanban. Check the source path and your sign-in.') + status)
    }).finally(() => clearTimeout(timeout))
    return () => { clearTimeout(timeout); controller.abort() }
  }, [adapter, id, zh])
  if (error) return <p role="alert">{error}</p>
  if (!result) return <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>
  if ('item' in result) return <CardDetail item={result.item} zh={zh} saveDocument={adapter.saveDocument} saved={item => setResult({ item })} />
  const needle = query.trim().toLowerCase()
  const columns = result.columns.map(col => ({ ...col, items: col.items.filter(card => {
    if (Boolean(card.archived) !== (filter === 'archived')) return false
    if (Boolean(card.muted) !== (filter === 'muted')) return false
    if (filter === 'active' && !card.active_agents?.length) return false
    if (filter === 'blocked' && !card.is_blocked && !card.link_mismatch_count) return false
    return !needle || [card.id, card.title, card.assignee, card.impact_metric, card.summary, ...(card.tags || [])]
      .some(value => value?.toLowerCase().includes(needle))
  }) }))
  if (needle && columns.every(col => col.items.length === 0)) {
    return <p className="kb-empty" role="status">{zh ? '未找到匹配的卡片' : 'No matching cards'}</p>
  }
  return boardGrid(reactBoardElement, columns.map(col => <KanbanColumnView key={col.key} column={col} zh={zh} open={open} groupByStage={filter === 'stages'} />), zh)
}
