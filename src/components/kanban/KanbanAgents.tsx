import { cardQuery } from '@/lib/kanban/board-card.mjs'
import { useEffect, useState, type ReactNode } from 'react'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import { directoryContents, copyCoordinate } from '@/lib/kanban/agent-directory.mjs'
import type { DirectoryAgent, DirectoryAgentCounts } from '../../../shared/kanban'

export function KanbanAgents({ list, detail, open, close, markdown, zh, initialFilter = 'all' }: {
  list: NonNullable<KanbanDataAdapter['agents']>; detail: NonNullable<KanbanDataAdapter['agent']>
  open: (id: string) => void; close: () => void; markdown: (text: string) => ReactNode; zh: boolean
  initialFilter?: 'all' | 'online'
}) {
  const [id, select] = useState('')
  const [after, advance] = useState('')
  const [filter, setFilter] = useState<'all' | 'online'>(initialFilter)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [retry, refresh] = useState(0)
  const [state, show] = useState<{ agents?: DirectoryAgent[]; selected?: DirectoryAgent; next?: string | null; counts?: DirectoryAgentCounts | null }>({})
  const [error, fail] = useState('')
  const [loading, load] = useState(true)
  const ref = useModalFocusScope<HTMLDivElement>({ open: true, onEscape: close })

  useEffect(() => {
    const timer = window.setTimeout(() => {
      advance('')
      setDebouncedQuery(query.trim())
    }, 180)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    load(true)
    const request = id
      ? detail(id, signal).then(selected => { if (!signal.aborted) show(prev => ({ ...prev, selected })) })
      : list(signal, { after: after || undefined, status: filter, q: debouncedQuery || undefined, limit: 50 }).then(page => {
        if (!signal.aborted) {
          show(prev => ({
            agents: after ? [...(prev.agents || []), ...page.agents] : page.agents,
            selected: undefined,
            next: page.next_after,
            counts: page.counts ?? prev.counts ?? null,
          }))
        }
      })
    request.catch(() => { if (!controller.signal.aborted) fail(zh ? '无法读取 Agent 列表' : 'Could not load agent directory') })
      .finally(() => { if (!controller.signal.aborted) load(false) })
    return () => controller.abort()
  }, [list, detail, id, after, filter, debouncedQuery, retry, zh])

  function navigate(agentId: string, cursor = '') {
    fail(''); load(true); select(agentId); advance(cursor)
  }

  const { heading, toolbar, body } = directoryContents({
    agents: state.agents,
    selected: state.selected,
    next: state.next,
    counts: state.counts,
    filter,
    query,
    loading,
    zh,
  })
  return <div className="kb-modal-backdrop" ref={ref} onClick={e => {
    if (!(e.target instanceof Element)) return
    const target = e.target.closest<HTMLElement>('button, a, [data-agent-id]')
    if (e.target === e.currentTarget || target?.hasAttribute('data-close-agents')) return close()
    if (!target) return
    if (target.dataset.copyText) void copyCoordinate(target, zh)
    else if (target.hasAttribute('data-back-agents') || target.hasAttribute('data-open-agents')) {
      select(''); advance('')
    } else if (target.hasAttribute('data-refresh-agents')) {
      advance(''); refresh(n => n + 1)
    } else if (target.dataset.agentsFilter) {
      const nextFilter = target.dataset.agentsFilter === 'online' ? 'online' : 'all'
      setFilter(nextFilter); advance('')
    } else if (target.hasAttribute('data-clear-agents-search')) {
      setQuery(''); setDebouncedQuery(''); advance('')
    } else if (target.dataset.openItem) {
      e.preventDefault(); close(); open(target.dataset.openItem)
    } else if (target.dataset.moreAgents) {
      navigate('', target.dataset.moreAgents)
    } else if (target.dataset.agentId) {
      navigate(target.dataset.agentId)
    }
  }}>
    <div className="kb-modal kb-agent-dialog" role="dialog" aria-modal="true" aria-label={zh ? 'Agent 目录与贡献' : 'Agent directory and contributions'}>
      <div className="kb-modal-head" dangerouslySetInnerHTML={{ __html: heading }} />
      {!id && toolbar && <div className="kb-agent-toolbar">
        <div className="kb-agent-tabs" role="tablist" aria-label={zh ? 'Agent 状态筛选' : 'Agent status filter'}>
          <button type="button" role="tab" aria-selected={filter === 'online'} className={`kb-agent-tab${filter === 'online' ? ' is-active' : ''}`} data-agents-filter="online">
            {zh ? '在线' : 'Online'} <span className="kb-agent-tab-count">{state.counts?.online ?? 0}</span>
          </button>
          <button type="button" role="tab" aria-selected={filter === 'all'} className={`kb-agent-tab${filter === 'all' ? ' is-active' : ''}`} data-agents-filter="all">
            {zh ? '全部' : 'All'} <span className="kb-agent-tab-count">{state.counts?.total ?? (state.agents?.length ?? 0)}</span>
          </button>
        </div>
        <div className="kb-agent-search-wrap">
          <input
            type="search"
            className="kb-input kb-agent-search-input"
            data-agents-search
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={zh ? '搜索 Agent、名称、模型、条目 ID 或 worktree…' : 'Search agent, name, model, issue ID, or worktree…'}
            autoComplete="off"
          />
          {query.trim() && <button type="button" className="kb-agent-search-clear" data-clear-agents-search aria-label={zh ? '清空搜索' : 'Clear search'}>×</button>}
        </div>
      </div>}
      <div className="kb-agent-scroll">
        {error ? <p role="alert">{error} <button className="kb-btn sm" onClick={() => { load(true); fail(''); refresh(n => n + 1) }}>
          {zh ? '重试' : 'Retry'}</button></p> : <>
          <div dangerouslySetInnerHTML={{ __html: body }} />
          {state.selected?.records?.length ? <div className="kb-agent-records">
            {state.selected.records.map(record => <div className="kb-comment-card" key={record.record_id}><div className="kb-comment-meta">
              <a className="kb-agent-issue-pill" href={cardQuery(record.item_id)} data-open-item={record.item_id}>{record.item_id}</a>
              <span>{record.created_at}</span></div>{markdown(record.body_md)}</div>)}
          </div> : null}
        </>}
      </div>
    </div>
  </div>
}
