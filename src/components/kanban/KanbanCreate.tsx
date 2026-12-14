import { useMemo, useRef, useState } from 'react'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { renderCreateDialog } from '@/lib/kanban/create-dialog.mjs'
import { KanbanWriteError, type KanbanDataAdapter } from '@/lib/kanban/adapter'
import '@/lib/kanban/dialog.css'

export function KanbanCreate({ create, zh, close, open }: {
  create: NonNullable<KanbanDataAdapter['create']>; zh: boolean; close: () => void; open: (id: string) => void
}) {
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const ref = useModalFocusScope<HTMLDivElement>({ open: true, onEscape: close, escapeEnabled: !busy })
  const markup = useMemo(() => ({
    __html: renderCreateDialog([
      [{ name: 'id', label: zh ? '卡片编号' : 'Card ID', pattern: '[A-Za-z0-9_\\-]{1,128}', required: true }],
      [{ name: 'title', label: zh ? '标题' : 'Title', required: true }],
      [{ name: 'summary', label: zh ? '摘要' : 'Summary', type: 'textarea' }],
      [{ name: 'assignee', label: zh ? '负责人' : 'Assignee' },
        { name: 'priority', label: zh ? '优先级' : 'Priority', options: [['medium', 'Medium'], ['high', 'High'], ['low', 'Low']] }],
      [{ name: 'tags', label: zh ? '标签（逗号分隔）' : 'Tags (comma separated)' }],
      [{ name: 'constraint', label: zh ? '初始约束（Markdown）' : 'Initial constraint (Markdown)', type: 'textarea' }],
      [{ name: 'relation', label: zh ? '初始关系' : 'Initial relation', options: [
        ['', zh ? '无初始关系' : 'No initial relation'], ['related', 'related'], ['blocked_by', 'blocked_by'], ['subtask_of', 'subtask_of'], ['discovered_from', 'discovered_from'], ['duplicates', 'duplicates'],
      ] }, { name: 'target', label: zh ? '目标卡片' : 'Target card' }],
      [{ name: 'relation_note', label: zh ? '关系备注' : 'Relation note' }],
    ], { zh }),
  }), [zh])
  return <div ref={ref} aria-busy={busy} onClick={e => {
    if (!pending.current && e.target instanceof Element && e.target.closest('[data-close-modals]')) close()
  }} onSubmit={async e => {
    e.preventDefault()
    if (pending.current || uncertain || !(e.target instanceof HTMLFormElement)) return
    const form = e.target
    const fields = new FormData(form)
    const id = String(fields.get('id') || '').trim()
    const button = form.querySelector('button[type=submit]')
    pending.current = true
    button?.setAttribute('disabled', '')
    setBusy(true)
    setError('')
    let outcomeUnknown = false
    try {
      const relation = String(fields.get('relation') || '')
      const target = String(fields.get('target') || '').trim()
      if (Boolean(relation) !== Boolean(target)) throw new Error(zh ? '请同时填写初始关系与目标卡片。' : 'Supply both an initial relation and target card.')
      const rel = ['related', 'blocked_by', 'subtask_of', 'discovered_from', 'duplicates'].find(value => value === relation)
      await create({ id, title: String(fields.get('title') || '').trim(), summary: String(fields.get('summary') || '').trim(), column: 'backlog',
        assignee: String(fields.get('assignee') || '').trim(), priority: String(fields.get('priority') || 'medium'),
        tags: String(fields.get('tags') || '').split(',').map(value => value.trim()).filter(Boolean),
        human_constraints: String(fields.get('constraint') || '').trim() ? [{ author: 'user', body_md: String(fields.get('constraint') || '').trim() }] : [],
        relations: rel === 'related' || rel === 'blocked_by' || rel === 'subtask_of' || rel === 'discovered_from' || rel === 'duplicates'
          ? [{ rel, target, note: String(fields.get('relation_note') || '').trim() }] : [],
      })
      open(id)
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      if (reason instanceof KanbanWriteError && reason.uncertain) { outcomeUnknown = true; setUncertain(true) }
    } finally {
      pending.current = false
      if (!outcomeUnknown) button?.removeAttribute('disabled')
      setBusy(false)
    }
  }}>
    <div dangerouslySetInnerHTML={markup} />
    {error && <p className="kanban-create-error" role="alert">{error}</p>}
  </div>
}
