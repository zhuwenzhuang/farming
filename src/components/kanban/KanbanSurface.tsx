import { KanbanAgents } from './KanbanAgents'
import { updateMarkupControl } from './update-markup-control'
import { KanbanActivity } from './KanbanActivity'
import { KanbanDocumentEditor } from './KanbanDocumentEditor'
import { docTabs, type DocumentKind } from '@/lib/kanban/document-editor'
import { renderStageLedger } from '@/lib/kanban/stage-ledger.mjs'
import '@/lib/kanban/detail-sections.css'
import { boardHeader, boardGrid } from '@/lib/kanban/board-frame'
import { reactBoardElement } from './board-element'
import { KanbanReplay } from './KanbanReplay'
import { KanbanCreate } from './KanbanCreate'
import { KanbanCardControls } from './KanbanCardControls'
import { KanbanGuides } from './KanbanGuides'
import { KanbanRevisions } from './KanbanRevisions'
import { KanbanRecords } from './KanbanRecords'
import { KanbanBee } from './KanbanBee'
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { RefreshGlyph } from '../IconGlyphs'
import { KanbanColumnView } from './KanbanColumnView'
import { KanbanStages } from './KanbanStages'
import { normalizeMarkdownPreviewSource } from '@/lib/markdown-preview-compatibility'
import { writeClipboardText } from '@/lib/clipboard'
import type { KanbanColumn, KanbanDataAdapter, KanbanDetail, KanbanViewer } from '@/lib/kanban/adapter'
import { detailFrame } from '@/lib/kanban/detail-frame'
import '@/lib/kanban/detail-frame.css'
import { cardDocuments, documentTabs, renderDocumentTabs, type DocumentTab } from '@/lib/kanban/document-tabs'
import '@/lib/kanban/documents.css'
import '../../styles/kanban.css'

type Result = { columns: KanbanColumn[]; viewer?: KanbanViewer } | { item: KanbanDetail; columns: KanbanColumn[]; viewer?: KanbanViewer }
type Facets = { assignee: string; priority: string; stage: string; tag: string; outcome: string }
type Scopes = { includeArchived: boolean; activeOnly: boolean; mismatchOnly: boolean; mutedOnly: boolean; mineOnly: boolean }
const emptyScopes: Scopes = { includeArchived: false, activeOnly: false, mismatchOnly: false, mutedOnly: false, mineOnly: false }
const emptyFacets: Facets = { assignee: '', priority: '', stage: '', tag: '', outcome: '' }
function savedView(key?: string): { query: string; filter: string; facets: Facets; scopes: Scopes; top: number } {
  try {
    const value: unknown = key && JSON.parse(localStorage.getItem(key) || 'null')
    if (value && typeof value === 'object' && 'query' in value && typeof value.query === 'string'
      && 'filter' in value && typeof value.filter === 'string' && 'facets' in value && value.facets && typeof value.facets === 'object') {
      const facets = { ...emptyFacets }
      for (const name of Object.keys(facets) as (keyof Facets)[]) {
        const field: unknown = Reflect.get(value.facets, name)
        if (typeof field === 'string') facets[name] = field.slice(0, 200)
      }
      const scopes = { ...emptyScopes }
      if ('scopes' in value && value.scopes && typeof value.scopes === 'object') {
        for (const name of Object.keys(scopes) as (keyof Scopes)[]) scopes[name] = Reflect.get(value.scopes, name) === true
      }
      return { query: value.query.slice(0, 200), filter: value.filter, facets, scopes, top: 'top' in value && typeof value.top === 'number' ? Math.max(0, value.top) : 0 }
    }
  } catch { return { query: '', filter: 'all', facets: { ...emptyFacets }, scopes: { ...emptyScopes }, top: 0 } }
  return { query: '', filter: 'all', facets: { ...emptyFacets }, scopes: { ...emptyScopes }, top: 0 }
}

function visibleColumns(columns: KanbanColumn[], viewer: KanbanViewer | undefined, query: string, filter: string, facets: Facets, scopes: Scopes) {
  const needle = query.trim().toLowerCase()
  return columns.map(column => ({ ...column, items: column.items.filter(card => {
    if (card.archived && !scopes.includeArchived && filter !== 'archived' || filter === 'archived' && !card.archived) return false
    if (Boolean(card.muted) !== (filter === 'muted' || scopes.mutedOnly)) return false
    if ((filter === 'active' || scopes.activeOnly) && !card.active_agents?.some(agent => agent.alive !== false)) return false
    if (scopes.mismatchOnly && !card.link_mismatch_count && !card.link_warnings?.length) return false
    if (scopes.mineOnly && card.assignee && card.assignee !== viewer?.assignee) return false
    if (filter === 'blocked' && !card.is_blocked && !card.link_mismatch_count && !card.link_warnings?.length) return false
    if (facets.assignee && (facets.assignee === 'unassigned' ? !!card.assignee : card.assignee !== facets.assignee)) return false
    if (facets.priority && card.priority !== facets.priority || facets.stage && card.stage_label !== facets.stage || facets.outcome && card.outcome !== facets.outcome) return false
    if (facets.tag && !card.tags?.includes(facets.tag)) return false
    return !needle || [card.id, card.title, card.assignee, card.impact_metric, card.summary, card.flag, ...(card.tags || []), ...(card.participant_ids || [])]
      .concat((card.active_agents || []).flatMap(agent => [agent.agent_id, agent.display_name]))
      .some(value => value?.toLowerCase().includes(needle))
  }) }))
}

function httpLink(value?: string | null) {
  if (!value) return undefined
  try {
    const url = value.startsWith('/') && !value.startsWith('//') ? new URL(value, location.origin) : new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined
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

function CardDetail({ item, cardIds, zh, adapter, saved, paused, open, openAgent }: {
  item: KanbanDetail; zh: boolean; adapter: KanbanDataAdapter; saved: (value: KanbanDetail) => void
  cardIds: string[]
  paused: (value: boolean) => void; open: (id: string) => void; openAgent?: (id: string, cardId?: string) => void
}) {
  const documents = cardDocuments(item)
  const [selected, select] = useState<DocumentTab>('human')
  const body = documents[selected] || (selected === 'human' ? item.summary : '')
  const [editing, edit] = useState<DocumentKind | null>(null)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [revisionsOpen, showRevisions] = useState(false)
  const [copied, setCopied] = useState('')
  async function copyCoordinate(value: string) {
    try { await writeClipboardText(value); setCopied(zh ? '已复制' : 'Copied') }
    catch { setCopied(zh ? '无法复制' : 'Could not copy') }
  }
  useEffect(() => { paused(!!editing || controlsOpen || revisionsOpen) }, [editing, controlsOpen, revisionsOpen, paused])
  useEffect(() => () => paused(false), [paused])
  const saveDocument = adapter.saveDocument
  const currentDoc = selected === 'agent' ? item.docs?.design : selected === 'walkthrough' ? item.docs?.walkthrough : selected === 'test' ? item.docs?.test_report : item.current_summary
  const links = item.external_links || []
  const position = cardIds.indexOf(item.id)
  const previous = position > 0 ? cardIds[position - 1] : undefined
  const next = position >= 0 ? cardIds[position + 1] : undefined
  const duplicate = item.outcome === 'duplicate' ? item.relations?.find(link => link.rel === 'duplicates') : undefined
  const attributes = ([
    [zh ? '状态' : 'Status', item.column_label],
    [zh ? '关闭结论' : 'Outcome', item.outcome_label || item.outcome],
    [zh ? '关闭原因' : 'Close reason', item.close_reason],
    [zh ? '重复于' : 'Duplicate of', duplicate && <button className="kb-agent-link" onClick={() => open(duplicate.target)}>{duplicate.target}</button>],
    [zh ? '当前阶段' : 'Stage', item.stage_label],
    [zh ? '优先级' : 'Priority', item.priority_label],
    [zh ? '负责人' : 'Assignee', item.assignee],
    [zh ? '当前跟进' : 'Active agents', item.active_agents?.map(a => a.display_name || a.agent_id).join(' · ')],
    [zh ? '历史推进' : 'Previous agents', item.historical_agents?.map(a => a.display_name || a.agent_id).join(' · ')],
    [zh ? '开发分支' : 'Branch', item.branch],
    [zh ? '开关' : 'Flag', item.flag],
    [zh ? '标签' : 'Tags', item.tags?.join(' · ')],
  ] satisfies [string, ReactNode][]).filter(([, value]) => value)
  return detailFrame<ReactNode>((tag, className, label, ...children) =>
    createElement(tag, { className, 'aria-label': label || undefined }, ...children), {
    reviewing: item.column === 'review', zh, navigation: null,
    article: <div className="kanban-detail">
    <header>
      <nav className="kanban-action-row" aria-label={zh ? '相邻卡片' : 'Adjacent cards'}>
        <button className="kb-btn sm" disabled={!previous} title={previous} onClick={() => previous && open(previous)}>{zh ? '上一张卡片' : 'Previous card'}</button>
        <button className="kb-btn sm" disabled={!next} title={next} onClick={() => next && open(next)}>{zh ? '下一张卡片' : 'Next card'}</button>
      </nav>
      <small className="kanban-id">{item.id}</small>
      <h2>{item.title}</h2>
      {item.impact_metric && <p>{item.impact_metric}</p>}
    </header>
    <KanbanCardControls item={item} adapter={adapter} zh={zh} saved={saved} paused={setControlsOpen} />
    {adapter.revisions && <button className="kb-btn sm" onClick={() => showRevisions(true)}>{zh ? '历史版本记录' : 'Card revisions'}</button>}
    {revisionsOpen && <KanbanRevisions adapter={adapter} item={item} zh={zh} close={() => showRevisions(false)} markdown={value => <CardMarkdown body={value} />} />}
    {!!item.human_constraints?.length && <section className="kanban-constraints"><h3>{zh ? '补充说明与约束' : 'Constraints'}</h3>
      {item.human_constraints.map((c, i) => c.body_md && <CardMarkdown key={i} body={c.body_md} />)}
    </section>}
    {item.column !== 'review' && <KanbanStages budget={item.stage_budget} column={item.column || ''} zh={zh} />}
    <div onClick={event => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('button') : null
      const tab = documentTabs.find(key => key === target?.dataset.detailTab)
      if (tab) updateMarkupControl(event.currentTarget, 'data-detail-tab', tab, () => { select(tab); edit(null) })
      const type = target?.dataset.editDoc
      if (type === 'design' || type === 'walkthrough' || type === 'test_report') edit(type)
    }} dangerouslySetInnerHTML={{ __html: renderDocumentTabs(item, selected, zh, '', !!saveDocument && !editing) }} />
    {currentDoc && <p className="kb-contribution-meta">{currentDoc.author || currentDoc.agent_id} · v{currentDoc.version} · {currentDoc.created_at}{currentDoc.through ? ` · ${zh ? '覆盖至' : 'Through'} ${currentDoc.through}` : ''}</p>}
    {editing && saveDocument && docTabs[editing] === selected
      ? <KanbanDocumentEditor item={item} kind={editing} zh={zh} save={saveDocument} cancel={() => edit(null)}
        saved={value => { saved(value); edit(null) }} />
      : body ? <CardMarkdown body={body} /> : selected !== 'human' && <p className="kb-empty">{zh ? '尚未提交该文档' : 'No document yet'}</p>}
    {item.column === 'review' && <KanbanStages budget={item.stage_budget} column={item.column} zh={zh} />}
    {!!item.timeline?.length && <KanbanActivity entries={item.timeline} zh={zh} markdown={value => <CardMarkdown body={value} />} />}
    {adapter.records && <KanbanRecords adapter={adapter} item={item} zh={zh} markdown={value => <CardMarkdown body={value} />} />}
  </div>,
    properties: <>
    {attributes.length > 0 && <section className="kb-side-card kanban-properties"><h3>{zh ? '条目属性' : 'Properties'}</h3>
      <dl>{attributes.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div dangerouslySetInnerHTML={{ __html: renderStageLedger(item, zh) }} />
    </section>}
    {!!(item.active_agents?.length || item.historical_agents?.length) && <section className="kb-side-card kanban-properties"><h3>{zh ? 'Agent 跟进' : 'Agent participation'}</h3>
      {[...(item.active_agents || []), ...(item.historical_agents || [])].map(agent => <div key={agent.agent_id} className="kanban-participant">
        {openAgent ? <button className="kb-agent-link" onClick={() => openAgent(agent.agent_id, item.id)}>{agent.display_name || agent.agent_id}</button> : <span>{agent.display_name || agent.agent_id}</span>}
        <span className="kb-contribution-meta">{agent.role} · {agent.mode}</span>
        {agent.presence_source === 'reported' && <span className="kb-contribution-meta">{zh ? '声明的在线状态' : 'Reported presence'}</span>}
        {agent.alive === false && <span className="kb-contribution-meta">{zh ? '会话已离线，认领仍保留' : 'Session offline; claim retained'}</span>}
        {agent.worktree && <div className="kanban-action-row"><code>{agent.worktree}</code><button className="kb-btn sm" onClick={() => void copyCoordinate(agent.worktree || '')}>{zh ? '复制工作目录' : 'Copy worktree'}</button></div>}
        {agent.provider_session_id && <div className="kanban-action-row"><code>{agent.provider_session_id}</code><button className="kb-btn sm" onClick={() => void copyCoordinate(agent.provider_session_id || '')}>{zh ? '复制会话 ID' : 'Copy session ID'}</button></div>}
      </div>)}
      {copied && <p role="status">{copied}</p>}
    </section>}
    {links.length > 0 && <section className="kb-side-card kanban-properties"><h3>{zh ? '关联产物' : 'Artifacts'} ({links.length})</h3>
      <ul>{links.map((link, index) => {
        const href = httpLink(link.url)
        const label = [link.kind, link.label || link.ref || link.url].filter(Boolean).join(' · ')
        const check = link.check
        return <li key={index}>{href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : label}
          <p className="kb-contribution-meta">{check?.status_label || check?.status || (zh ? '未核验' : 'Unverified')}
            {check?.checked_at && ` · ${zh ? '核验于' : 'Checked at'} ${check.checked_at}`}{check?.checked_by && ` · ${check.checked_by}`}
            {check?.assignee && ` · ${check.assignee}`}</p>
          {check?.detail && <p>{check.detail}</p>}
          {(link.added_by || link.added_at || link.note) && <p className="kb-contribution-meta">{[link.added_by, link.added_at, link.note].filter(Boolean).join(' · ')}</p>}
        </li>
      })}</ul>
    </section>}
    {!!item.link_warnings?.length && <section className="kb-side-card kanban-properties" aria-label={zh ? '产物核验提示' : 'Artifact verification warnings'}>
      <h3>{zh ? '产物核验提示' : 'Artifact verification warnings'}</h3><ul>{item.link_warnings.map((warning, index) => <li key={index}>{warning.message}<small className="kb-contribution-meta"> · {warning.code} · {warning.severity}</small></li>)}</ul>
    </section>}
    {!!(item.relations?.length || item.incoming_relations?.length) && <section className="kb-side-card kanban-properties"><h3>{zh ? '卡片关系' : 'Card relations'}</h3>
      <ul>{item.relations?.map(link => <li key={link.rel + ':' + link.target}>{link.rel} · <button className="kb-agent-link" onClick={() => open(link.target)}>{link.target}</button>{link.note && <p>{link.note}</p>}</li>)}
        {item.incoming_relations?.map(link => <li key={link.rel + ':' + link.source}>{zh ? '来自' : 'From'} {link.rel} · <button className="kb-agent-link" onClick={() => open(link.source)}>{link.source}</button></li>)}</ul>
    </section>}
    </>,
  })
}

/** The host owns routing and authentication, the surface owns the current read. */
export function KanbanSurface({ adapter, id, zh, open, actions, openAgent, storageKey }: {
  adapter: KanbanDataAdapter
  id: string | null
  zh: boolean
  open: (id: string | null) => void
  actions?: ReactNode
  openAgent?: (id: string, cardId?: string) => void
  storageKey?: string
}) {
  const [replay, setReplay] = useState(() => !!adapter.replay && new URLSearchParams(location.search).get('replay') === '1')
  const [agentsOpen, showAgents] = useState(false)
  const [creating, setCreating] = useState(false)
  const [guidesOpen, showGuides] = useState(false)
  const [readingPaused, pauseReading] = useState(false)
  const [revision, refresh] = useState(0)
  const [query, setQuery] = useState(() => savedView(storageKey).query)
  const [filter, setFilter] = useState(() => savedView(storageKey).filter)
  const [facets, setFacets] = useState(() => savedView(storageKey).facets)
  const [scopes, setScopes] = useState(() => savedView(storageKey).scopes)
  const [viewer, setViewer] = useState<KanbanViewer>()
  const [options, setOptions] = useState<Record<keyof Facets, string[]>>({ assignee: [], priority: [], stage: [], tag: [], outcome: [] })
  const scroll = useRef<HTMLDivElement>(null)
  const boardTop = useRef(savedView(storageKey).top)
  useEffect(() => {
    if (!storageKey) return
    try { localStorage.setItem(storageKey, JSON.stringify({ query, filter, facets, scopes, top: boardTop.current })) } catch { return }
  }, [storageKey, query, filter, facets, scopes])
  function select(next: string | null) {
    if (!id) boardTop.current = scroll.current?.scrollTop || 0
    open(next)
  }
  return <div className="kanban-surface" ref={scroll} onScroll={() => {
    if (id) return
    boardTop.current = scroll.current?.scrollTop || 0
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify({ query, filter, facets, scopes, top: boardTop.current })) } catch { return }
    }
  }}>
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
        {adapter.guides && <button className="kb-btn" onClick={() => showGuides(true)}>{zh ? '研发规范' : 'Guides'}</button>}
        {!id && adapter.replay && <button className={replay ? 'kb-btn is-active' : 'kb-btn'} aria-pressed={replay} onClick={() => setReplay(value => !value)}>
          {replay ? (zh ? '返回实时看板' : 'Live board') : (zh ? '▶ 回放' : '▶ Replay')}</button>}
        {!id && !replay && adapter.create && <button className="kb-btn primary" onClick={() => setCreating(true)}>{zh ? '新建条目' : 'New card'}</button>}
        <button className="kb-btn" disabled={readingPaused || creating || agentsOpen || guidesOpen} aria-label={zh ? '刷新' : 'Refresh'} title={zh ? '刷新' : 'Refresh'} onClick={() => refresh(r => r + 1)}><RefreshGlyph /></button>{actions}
      </>)}
    {agentsOpen && adapter.agents && adapter.agent && <KanbanAgents list={adapter.agents} detail={adapter.agent}
      open={select} close={() => showAgents(false)} markdown={value => <CardMarkdown body={value} />} zh={zh} />}
    {creating && adapter.create && <KanbanCreate zh={zh} create={adapter.create} close={() => setCreating(false)} open={select} />}
    {!id && !replay && <div className="kanban-facets">
      {(Object.keys(emptyFacets) as (keyof Facets)[]).map(name => <label className="kb-field" key={name}>{({ assignee: zh ? '负责人' : 'Assignee', priority: zh ? '优先级' : 'Priority', stage: zh ? '阶段' : 'Stage', tag: zh ? '标签' : 'Tag', outcome: zh ? '结论' : 'Outcome' })[name]}
        <select className="kb-select" value={facets[name]} onChange={event => { const next = event.target.value; boardTop.current = 0; setFacets(value => ({ ...value, [name]: next })) }}>
          <option value="">{zh ? '全部' : 'All'}</option>{name === 'assignee' && <option value="unassigned">{zh ? '未指派' : 'Unassigned'}</option>}
          {options[name].map(value => <option key={value}>{value}</option>)}
        </select>
      </label>)}
      <div className="kanban-action-row">
        {(Object.keys(emptyScopes) as (keyof Scopes)[]).filter(name => name !== 'mineOnly' || !!adapter.viewer).map(name => <label key={name}><input type="checkbox" checked={scopes[name]} disabled={name === 'mineOnly' && !viewer} onChange={event => { const enabled = event.target.checked; setScopes(value => ({ ...value, [name]: enabled })) }} />
          {({ includeArchived: zh ? '包含归档' : 'Include archived', activeOnly: zh ? '仅在线 Agent' : 'Active agents only', mismatchOnly: zh ? '仅核验提示' : 'Warnings only', mutedOnly: zh ? '仅个人忽略' : 'Muted for me only', mineOnly: zh ? '我的与未指派' : 'Mine and unassigned' })[name]}</label>)}
        {scopes.mineOnly && viewer && <span className="kb-contribution-meta">{zh ? '指派给' : 'Assigned to'} {viewer.assignee} {zh ? '或未指派' : 'or unassigned'}</span>}
      </div>
      {(query || filter !== 'all' || Object.values(facets).some(Boolean) || Object.values(scopes).some(Boolean)) && <button className="kb-btn sm" onClick={() => { setQuery(''); setFilter('all'); setFacets({ ...emptyFacets }); setScopes({ ...emptyScopes }) }}>{zh ? '清空筛选' : 'Clear filters'}</button>}
      <div className="kanban-action-row" aria-label={zh ? '当前筛选' : 'Active filters'}>
        {Object.entries(facets).filter(([, value]) => value).map(([name, value]) => <button className="kb-btn sm" key={name}
          aria-label={`${zh ? '移除筛选' : 'Remove filter'} ${name}: ${value}`} onClick={() => setFacets(current => ({ ...current, [name]: '' }))}>{name}: {value} ×</button>)}
        {Object.entries(scopes).filter(([, enabled]) => enabled).map(([name]) => <button className="kb-btn sm" key={name} aria-label={`${zh ? '移除筛选' : 'Remove filter'} ${name}`} onClick={() => setScopes(value => ({ ...value, [name]: false }))}>{name} ×</button>)}
      </div>
    </div>}
    {guidesOpen && <KanbanGuides adapter={adapter} zh={zh} close={() => showGuides(false)} />}
    {!id && replay && adapter.replay ? <KanbanReplay revision={revision} read={adapter.replay} zh={zh} open={select} openAgent={openAgent} storageKey={storageKey} /> : <KanbanRead key={JSON.stringify([id, zh])} revision={revision} adapter={adapter} id={id} query={query} filter={filter} open={select} zh={zh}
      paused={readingPaused || creating || agentsOpen || guidesOpen} pause={pauseReading} openAgent={openAgent}
      facets={facets} scopes={scopes} choices={setOptions}
      viewerLoaded={setViewer}
      storageKey={storageKey}
      onLoaded={() => { if (scroll.current) scroll.current.scrollTop = id ? 0 : boardTop.current }} />}
  </div>
}

function KanbanRead({ adapter, id, zh, revision, open, query, filter, onLoaded, paused, pause, openAgent, facets, scopes, choices, storageKey, viewerLoaded }: {
  adapter: KanbanDataAdapter; id: string | null; zh: boolean; open: (id: string) => void
  query: string; filter: string; revision: number; onLoaded: () => void
  paused: boolean; pause: (value: boolean) => void; openAgent?: (id: string, cardId?: string) => void
  facets: Facets; choices: (options: Record<keyof Facets, string[]>) => void
  scopes: Scopes
  viewerLoaded: (value: KanbanViewer | undefined) => void
  storageKey?: string
}) {
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [tick, poll] = useState(0)
  const restore = useRef(onLoaded)
  const initial = useRef(true)
  useEffect(() => {
    if (!result || !('columns' in result)) return
    viewerLoaded(result.viewer)
    const cards = result.columns.flatMap(column => column.items)
    choices({
      assignee: [...new Set(cards.flatMap(card => card.assignee ? [card.assignee] : []))].sort(),
      priority: [...new Set(cards.flatMap(card => card.priority ? [card.priority] : []))].sort(),
      stage: [...new Set(cards.flatMap(card => card.stage_label ? [card.stage_label] : []))].sort(),
      tag: [...new Set(cards.flatMap(card => card.tags || []))].sort(),
      outcome: [...new Set(cards.flatMap(card => card.outcome ? [card.outcome] : []))].sort(),
    })
  }, [result, choices, viewerLoaded])
  useEffect(() => { if (result && initial.current) { initial.current = false; restore.current() } }, [result])
  useEffect(() => {
    const timer = window.setInterval(() => {
      const pointerReading = matchMedia('(hover: hover) and (pointer: fine)').matches && !!document.querySelector('.kanban-surface .kb-card:hover')
      const keyboardReading = document.activeElement?.closest('.kanban-surface .kb-card')
      if (!paused && !document.hidden && !pointerReading && !keyboardReading) poll(value => value + 1)
    }, 15000)
    return () => clearInterval(timer)
  }, [paused])
  useEffect(() => {
    if (paused && !initial.current) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    const request = id
      ? Promise.all([adapter.item(id, signal), adapter.columns(signal), adapter.viewer?.(signal)]).then(([item, columns, viewer]) => ({ item, columns, viewer }))
      : Promise.all([adapter.columns(signal), adapter.viewer?.(signal)]).then(([columns, viewer]) => ({ columns, viewer }))
    request.then(value => { if (!controller.signal.aborted) { setResult(value); setError('') } }).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      const status = reason instanceof Error && /^HTTP \d{3}$/.test(reason.message) ? ` (${reason.message})` : ''
      setError((signal.aborted ? (zh ? '读取超时，请刷新重试。' : 'The request timed out. Refresh to retry.')
        : zh ? '无法读取看板，请检查数据源路径和登录状态。' : 'Could not load Kanban. Check the source path and your sign-in.') + status)
    })
    return () => controller.abort()
  }, [adapter, id, zh, tick, paused, revision])
  if (error) return <p role="alert">{error}</p>
  if (!result) return <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>
  const columns = visibleColumns(result.columns, result.viewer, query, filter, facets, scopes)
  if ('item' in result) return <CardDetail item={result.item} cardIds={columns.flatMap(column => column.items).map(card => card.id)} zh={zh} adapter={adapter} saved={item => setResult({ ...result, item })} paused={pause} open={open} openAgent={openAgent} />
  const needle = query.trim().toLowerCase()
  if (needle && columns.every(col => col.items.length === 0)) {
    return <p className="kb-empty" role="status">{zh ? '未找到匹配的卡片' : 'No matching cards'}</p>
  }
  return boardGrid(reactBoardElement, columns.map(col => <KanbanColumnView key={col.key} column={col} zh={zh} open={open} openAgent={openAgent} storageKey={storageKey} groupByStage={filter === 'stages'} />), zh)
}
