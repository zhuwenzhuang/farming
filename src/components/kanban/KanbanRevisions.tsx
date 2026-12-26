import { useEffect, useState, type ReactNode } from 'react'
import type { z } from 'zod'
import { kanbanRevisions, type KanbanDataAdapter, type KanbanDetail } from '@/lib/kanban/adapter'
import { KanbanDialog } from './KanbanDialog'
import { cardDocumentTabs } from '@/lib/kanban/document-tabs'
import { createTwoFilesPatch } from 'diff'

function revisionDiff(previous: string, current: string, previousVersion: number, version: number) {
  return createTwoFilesPatch(`Previous v${previousVersion}`, `Current v${version}`, previous, current, '', '', { context: 3, timeout: 500 }) || 'The diff exceeded its time limit.'
}

export function KanbanRevisions({ adapter, item, close, zh, markdown }: {
  adapter: KanbanDataAdapter; item: KanbanDetail; close: () => void; zh: boolean; markdown: (body: string) => ReactNode
}) {
  const [revisions, setRevisions] = useState<z.output<typeof kanbanRevisions>['revisions']>()
  const [error, setError] = useState('')
  const [version, select] = useState(item.version)
  const [compare, setCompare] = useState(false)
  const [retry, refresh] = useState(0)
  const [documentDiff, setDocumentDiff] = useState('')
  useEffect(() => {
    if (!adapter.revisions) return
    const controller = new AbortController()
    adapter.revisions(item.id, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])).then(result => {
      if (!controller.signal.aborted) { setRevisions(result.revisions); setError('') }
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)) })
    return () => controller.abort()
  }, [adapter, item.id, retry])
  const selected = revisions?.find(value => value.version === version) || revisions?.[revisions.length - 1]
  const prior = revisions?.find(value => value.version === (selected?.version || 0) - 1)
  return <KanbanDialog title={zh ? '历史版本记录' : 'Card revisions'} close={close} zh={zh}>
    {error && <p role="alert">{error} <button className="kb-btn sm" onClick={() => refresh(value => value + 1)}>{zh ? '重试' : 'Retry'}</button></p>}
    {!revisions && !error && <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>}
    {revisions && <label className="kb-field">{zh ? '卡片版本' : 'Card revision'}<select className="kb-select" value={selected?.version} onChange={event => { select(Number(event.target.value)); setCompare(false) }}>
      {revisions.map(value => <option key={value.version} value={value.version}>v{value.version} · {value.author} · {value.created_at}</option>)}
    </select></label>}
    {selected && <>
      <h3>{selected.title}</h3><p className="kb-contribution-meta">{selected.author} · {selected.created_at} · {selected.reason}</p>
      {markdown(selected.summary || '')}
      <button className="kb-btn" disabled={!prior} onClick={() => setCompare(value => !value)}>{zh ? '对比上一版' : 'Compare previous'}</button>
      <pre className="kanban-revision-snapshot">{compare && prior ? revisionDiff(JSON.stringify(prior, null, 2), JSON.stringify(selected, null, 2), prior.version, selected.version) : JSON.stringify(selected, null, 2)}</pre>
    </>}
    {cardDocumentTabs(item, zh).map(({ kind, label }) => kind && item.document_revisions?.[kind]?.length ? <details key={kind}><summary>{label} · {item.document_revisions[kind]?.length} {zh ? '个版本' : 'revisions'}</summary>
      {item.document_revisions[kind]?.map(doc => {
        const previous = item.document_revisions?.[kind]?.find(value => value.version === doc.version - 1)
        const key = kind + ':' + doc.version
        return <section key={doc.version}><h4>v{doc.version} · {doc.author} · {doc.created_at}</h4>{markdown(doc.body_md)}
          {previous && <><button className="kb-btn sm" onClick={() => setDocumentDiff(value => value === key ? '' : key)}>{zh ? '对比上一文档版本' : 'Compare previous document'}</button>
            {documentDiff === key && <pre className="kanban-revision-snapshot">{revisionDiff(previous.body_md, doc.body_md, previous.version, doc.version)}</pre>}</>}
        </section>
      })}</details> : null)}
    {!!item.summaries?.length && <details><summary>{zh ? '摘要版本' : 'Summary revisions'} · {item.summaries.length}</summary>
      {item.summaries.map(summary => <section key={summary.version}><h4>v{summary.version} · {summary.author} · {summary.created_at}</h4><p>{zh ? '覆盖至' : 'Through'} {summary.through}</p>{markdown(summary.body_md)}</section>)}
    </details>}
  </KanbanDialog>
}
