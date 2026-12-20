import { useEffect, useMemo, useState } from 'react'
import { appPath } from '@/lib/base-path'
import { kanbanHttpAdapter, kanbanSourcePath } from '@/lib/kanban/adapter'
import { kanbanUrl } from '@/lib/kanban/navigation'
import { reportClientTelemetry } from '@/lib/telemetry-client'
import { KanbanSurface } from './KanbanSurface'
import { SettingsGlyph } from '../IconGlyphs'

const storageKey = 'farming.kanban.source:' + appPath('/')
function savedSource() {
  try { return kanbanSourcePath(localStorage.getItem(storageKey) || '') || appPath('/api/kanban') }
  catch { return appPath('/api/kanban') }
}
function cardId() { return new URLSearchParams(location.search).get('id') || null }

export function KanbanPage({ zh, openAgent, readOnly = false }: { zh: boolean; openAgent?: (id: string, cardId?: string) => void; readOnly?: boolean }) {
  const [source, setSource] = useState(savedSource)
  const [editing, edit] = useState(!source)
  const [draft, setDraft] = useState(source || '')
  const [error, setError] = useState('')
  const [id, setId] = useState(cardId)
  const adapter = useMemo(() => source ? kanbanHttpAdapter(source, { readOnly }) : null, [source, readOnly])
  useEffect(() => {
    const restore = () => setId(cardId())
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  function open(next: string | null) {
    history.pushState(null, '', kanbanUrl(next || undefined))
    setId(next)
  }
  if (editing || !adapter) return <form className="kanban-setup" onSubmit={event => {
    event.preventDefault()
    const path = kanbanSourcePath(draft)
    if (!path) {
      setError(zh ? '请输入以 / 开头、以 /kanban 结尾的同域路径。' : 'Enter a same-origin path starting with / and ending in /kanban.')
      return
    }
    if (source && source !== path && id) open(null)
    try { localStorage.setItem(storageKey, path) } catch { /* usable for this visit */ }
    setSource(path); setDraft(path); setError(''); edit(false)
  }}>
    <h2>{zh ? '连接看板' : 'Connect Kanban'}</h2>
    <label>{zh ? '同域看板 API 路径' : 'Same-origin Kanban API path'}
      <input className="code-field" value={draft} onChange={e => setDraft(e.target.value)} placeholder="/service/api/v1/kanban" required />
    </label>
    {error && <span role="alert">{error}</span>}
    <div className="code-dialog-actions">
      {source && <button type="button" onClick={() => { setDraft(source); setError(''); edit(false) }}>{zh ? '取消' : 'Cancel'}</button>}
      <button className="primary">{zh ? '连接' : 'Connect'}</button>
    </div>
  </form>
  const native = source === appPath('/api/kanban')
  return <KanbanSurface key={source} adapter={adapter} id={id} zh={zh} open={open} openAgent={native ? openAgent : undefined}
    onView={native && !readOnly ? () => reportClientTelemetry({ kind: 'kanban_view', action: id ? 'card_viewed' : 'board_opened' }) : undefined}
    storageKey={'farming.kanban.view:' + source} actions={
    <button className="kb-btn" aria-label={zh ? '数据源' : 'Source'} title={zh ? '数据源' : 'Source'} onClick={() => edit(true)}><SettingsGlyph /></button>
  } />
}
