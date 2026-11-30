import { useMemo, useRef, useState } from 'react'
import { renderDocumentEditor, type DocumentKind } from '@/lib/kanban/document-editor'
import type { KanbanDataAdapter, KanbanDetail } from '@/lib/kanban/adapter'

export function KanbanDocumentEditor({ item, kind, zh, save, saved, cancel }: {
  item: KanbanDetail; kind: DocumentKind; zh: boolean; save: NonNullable<KanbanDataAdapter['saveDocument']>
  saved: (next: KanbanDetail) => void; cancel: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  // Retain the authored draft across saving and conflict feedback.
  const markup = useMemo(() => ({ __html: renderDocumentEditor(item, kind, zh) }), [item, kind, zh])
  return <fieldset disabled={busy} className="kanban-doc-editor" onClick={e => {
    if (e.target instanceof Element && e.target.closest('[data-cancel-doc-edit]')) cancel()
  }} onSubmit={async e => {
    e.preventDefault()
    if (!(e.target instanceof HTMLFormElement) || pending.current) return
    const body = String(new FormData(e.target).get('body_md') || '')
    pending.current = true
    setBusy(true)
    try { saved(await save(item, kind, body)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : (zh ? '未能保存文档' : 'Could not save document')) }
    finally { pending.current = false; setBusy(false) }
  }}>
    <div dangerouslySetInnerHTML={markup} />
    {busy && <span role="status">{zh ? '正在保存…' : 'Saving…'}</span>}
    {error && <p role="alert">{error}</p>}
  </fieldset>
}
