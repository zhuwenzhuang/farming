import { useEffect, useState, type ReactNode } from 'react'
import type { z } from 'zod'
import { kanbanRecords, type KanbanDataAdapter, type KanbanDetail } from '@/lib/kanban/adapter'

export function KanbanRecords({ adapter, item, zh, markdown }: {
  adapter: KanbanDataAdapter; item: KanbanDetail; zh: boolean; markdown: (body: string) => ReactNode
}) {
  const [state, setState] = useState<z.output<typeof kanbanRecords>>()
  const [error, setError] = useState('')
  const [after, setAfter] = useState('')
  const [retry, refresh] = useState(0)
  const [loading, setLoading] = useState(false)
  useEffect(() => { setAfter(''); setState(undefined) }, [item.version])
  useEffect(() => {
    if (!adapter.records) return
    const controller = new AbortController()
    setLoading(true)
    adapter.records(item.id, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), after || undefined).then(result => {
      if (!controller.signal.aborted) {
        setState(previous => ({ ...result, records: after ? [...(previous?.records || []), ...result.records] : result.records })); setError('')
      }
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [adapter, item.id, item.version, after, retry])
  return <details className="kanban-records"><summary>{zh ? '推进记录' : 'Work records'} ({item.records?.length || 0})</summary>
    {loading && <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>}
    {error && <p role="alert">{error} <button className="kb-btn sm" onClick={() => refresh(value => value + 1)}>{zh ? '重试' : 'Retry'}</button></p>}
    {state?.records.map(record => <section key={record.record_id} className="kb-comment-card"><p className="kb-comment-meta">{record.record_id} · {record.agent_id} · {record.kind} · {record.created_at}</p>
      {record.references.length > 0 && <p className="kb-contribution-meta">{record.references.join(' · ')}</p>}{markdown(record.body_md)}</section>)}
    {state?.next_after && <button className="kb-btn sm" disabled={loading} onClick={() => setAfter(state.next_after || '')}>{zh ? '加载更多记录' : 'More records'}</button>}
  </details>
}
