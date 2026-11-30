import { useEffect, useState, type ReactNode } from 'react'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import { directoryContents, copyCoordinate } from '@/lib/kanban/agent-directory.mjs'
import type { DirectoryAgent } from '../../../shared/kanban'

export function KanbanAgents({ list, detail, open, close, markdown, zh }: {
  list: NonNullable<KanbanDataAdapter['agents']>; detail: NonNullable<KanbanDataAdapter['agent']>
  open: (id: string) => void; close: () => void; markdown: (text: string) => ReactNode; zh: boolean
}) {
  const [id, select] = useState('')
  const [after, advance] = useState('')
  const [retry, refresh] = useState(0)
  const [state, show] = useState<{ agents?: DirectoryAgent[]; selected?: DirectoryAgent; next?: string | null }>({})
  const [error, fail] = useState('')
  const [loading, load] = useState(true)
  const ref = useModalFocusScope<HTMLDivElement>({ open: true, onEscape: close })
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    const request = id
      ? detail(id, signal).then(selected => { if (!signal.aborted) show({ selected }) })
      : list(signal, after).then(page => {
        if (!signal.aborted) show(prev => ({ agents: after ? [...(prev.agents || []), ...page.agents] : page.agents, next: page.next_after }))
      })
    request.catch(() => { if (!controller.signal.aborted) fail(zh ? '无法读取 Agent 列表' : 'Could not load agent directory') })
      .finally(() => { if (!controller.signal.aborted) load(false) })
    return () => controller.abort()
  }, [list, detail, id, after, retry, zh])
  function navigate(agentId: string, cursor = '') {
    fail(''); load(true); select(agentId); advance(cursor)
    if (!cursor) show({})
  }
  const { heading, body } = directoryContents({ ...state, zh })
  return <div className="kb-modal-backdrop" ref={ref} onClick={e => {
    if (!(e.target instanceof Element)) return
    const button = e.target.closest<HTMLElement>('button, a')
    if (e.target === e.currentTarget || button?.hasAttribute('data-close-agents')) return close()
    if (!button) return
    if (button.dataset.copyText) void copyCoordinate(button, zh)
    else if (button.hasAttribute('data-open-agents')) navigate('')
    else if (button.dataset.agentId) navigate(button.dataset.agentId)
    else if (button.dataset.moreAgents) navigate('', button.dataset.moreAgents)
    else if (button.dataset.openItem) { e.preventDefault(); close(); open(button.dataset.openItem) }
  }}>
    <div className="kb-modal kb-agent-dialog" role="dialog" aria-modal="true" aria-label={zh ? 'Agent 贡献' : 'Agent contributions'}>
      <div className="kb-modal-head" dangerouslySetInnerHTML={{ __html: heading }} />
      {loading ? <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>
        : error ? <p role="alert">{error} <button className="kb-btn sm" onClick={() => { load(true); fail(''); refresh(n => n + 1) }}>
          {zh ? '重试' : 'Retry'}</button></p> : <>
          <div dangerouslySetInnerHTML={{ __html: body }} />
          {state.selected?.records?.map(record => <div className="kb-comment-card" key={record.record_id}><div className="kb-comment-meta">
            <button className="kb-agent-link" data-open-item={record.item_id}>{record.item_id}</button>
            <span>{record.created_at}</span></div>{markdown(record.body_md)}</div>)}
        </>}
    </div>
  </div>
}
