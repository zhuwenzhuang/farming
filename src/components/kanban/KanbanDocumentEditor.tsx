import { useMemo, useRef, useState } from 'react'
import { renderDocumentEditor, type DocumentKind } from '@/lib/kanban/document-editor'
import { KanbanWriteError, type KanbanDataAdapter, type KanbanDetail } from '@/lib/kanban/adapter'

export function KanbanDocumentEditor({ item, kind, zh, save, saved, cancel }: {
  item: KanbanDetail; kind: DocumentKind; zh: boolean; save: NonNullable<KanbanDataAdapter['saveDocument']>
  saved: (next: KanbanDetail) => void; cancel: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const markup = useMemo(() => ({ __html: renderDocumentEditor(item, kind, zh) }), [item, kind, zh])
  return <div className="kanban-doc-editor"><fieldset disabled={busy || uncertain} className="kanban-doc-editor" onClick={e => {
    if (e.target instanceof Element && e.target.closest('[data-cancel-doc-edit]')) cancel()
  }} onSubmit={async e => {
    e.preventDefault()
    if (!(e.target instanceof HTMLFormElement) || pending.current || uncertain) return
    const body = String(new FormData(e.target).get('body_md') || '')
    pending.current = true
    setBusy(true)
    try { saved(await save(item, kind, body)) }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : (zh ? '未能保存文档' : 'Could not save document'))
      setUncertain(reason instanceof KanbanWriteError && reason.uncertain)
    }
    finally { pending.current = false; setBusy(false) }
  }}>
    <div dangerouslySetInnerHTML={markup} />
    {busy && <span role="status">{zh ? '正在保存…' : 'Saving…'}</span>}
  </fieldset>{error && <p role="alert">{error}</p>}
    {uncertain && <button className="kb-btn" onClick={cancel}>{zh ? '关闭编辑并核对当前状态' : 'Close editor and check current state'}</button>}
  </div>
}
