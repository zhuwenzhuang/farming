import { useMemo, useRef, useState } from 'react'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { renderCreateDialog } from '@/lib/kanban/create-dialog.mjs'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import '@/lib/kanban/dialog.css'

export function KanbanCreate({ create, zh, close, open }: {
  create: NonNullable<KanbanDataAdapter['create']>; zh: boolean; close: () => void; open: (id: string) => void
}) {
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useModalFocusScope<HTMLDivElement>({ open: true, onEscape: close, escapeEnabled: !busy })
  const html = useMemo(() => renderCreateDialog([
    [{ name: 'id', label: zh ? '卡片编号' : 'Card ID', pattern: '[A-Za-z0-9_\\-]{1,128}', required: true }],
    [{ name: 'title', label: zh ? '标题' : 'Title', required: true }],
    [{ name: 'summary', label: zh ? '摘要' : 'Summary', type: 'textarea' }],
  ], { zh }), [zh])
  return <div ref={ref} aria-busy={busy} onClick={e => {
    if (!pending.current && e.target instanceof Element && e.target.closest('[data-close-modals]')) close()
  }} onSubmit={async e => {
    e.preventDefault()
    if (pending.current || !(e.target instanceof HTMLFormElement)) return
    const form = e.target
    const fields = new FormData(form)
    const id = String(fields.get('id') || '').trim()
    const button = form.querySelector('button[type=submit]')
    pending.current = true
    button?.setAttribute('disabled', '')
    setBusy(true)
    setError('')
    try {
      await create({ id, title: String(fields.get('title') || '').trim(), summary: String(fields.get('summary') || '').trim(), column: 'backlog' })
      open(id)
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      pending.current = false
      button?.removeAttribute('disabled')
      setBusy(false)
    }
  }}>
    <div dangerouslySetInnerHTML={{ __html: html }} />
    {error && <p className="kanban-create-error" role="alert">{error}</p>}
  </div>
}
