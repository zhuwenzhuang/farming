import { useEffect, useRef, useState } from 'react'
import { kanbanBoardId, kanbanBoardUpdate } from '../../../shared/kanban-boards'
import { bindKanbanBoard, kanbanSourcePath, KanbanWriteError, type KanbanBoardRegistry } from '@/lib/kanban/adapter'
import { projectNameForWorkspace } from '../code/model'
import { KanbanDialog } from './KanbanDialog'

function suggestedBoardId(project: string) {
  if (!project) return ''
  const original = projectNameForWorkspace(project)
  const name = original.toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64)
  // Keep stable URL-safe identifiers even when the Project has no ASCII letters.
  return (name === 'default' ? 'default-board' : name)
    || ('board-' + Array.from(original, c => c.codePointAt(0)?.toString(36)).join('-')).slice(0, 64)
}

type SettingsProps = {
  zh: boolean; board: string; source: string; manage: boolean
  settings?: KanbanBoardRegistry['settings']; failed: boolean; reload: () => void
  close: () => void; connect: (path: string) => void; saved: (name: string) => void
}

export function KanbanSettings({ zh, board, source, manage, settings, failed, reload, close, connect, saved }: SettingsProps) {
  const [mode, setMode] = useState<'settings' | 'create' | 'edit'>('settings')
  const [draft, setDraft] = useState(source)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  const [project, setProject] = useState('')
  const [customName, setCustomName] = useState<string | null>(null)
  const [customId, setCustomId] = useState<string | null>(null)
  const active = settings?.boards.find(b => b.id === board)
  const native = settings?.projectBoards.find(b => b.id === board)
  const binding = mode === 'edit' ? active : undefined
  const root = binding?.projects[0] || project
  const projects = settings?.projects || []
  const names = new Map(settings?.projectBoards.map(item => [item.project, item.name]))
  const projectName = (path: string) => names.get(path) || projectNameForWorkspace(path)
  const nameCounts = new Map<string, number>()
  for (const path of projects) {
    const name = projectName(path)
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1)
  }
  const linked = binding?.projects.slice(1) || []
  const other = [...new Set([...linked, ...projects])].filter(value => value !== root)
  const pending = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const create = zh ? '新建看板' : 'New board'
  const edit = zh ? '编辑关联项目' : 'Edit projects'
  const title = mode === 'create' ? create : mode === 'edit' ? edit : zh ? '看板设置' : 'Kanban settings'
  function show(next: typeof mode) {
    setError('')
    setNeedsReload(false)
    setMode(next)
    setCustomId(null)
    setCustomName(null)
    setProject(native?.project ?? active?.projects[0] ?? (projects.length === 1 ? projects[0]! : ''))
  }
  async function submit(form: HTMLFormElement) {
    if (!manage || !settings || pending.current || needsReload) return
    const fields = new FormData(form)
    const id = binding?.id || String(fields.get('id') || '').trim()
    if (!kanbanBoardId.safeParse(id).success) {
      setError(zh ? '看板 ID 请以小写字母或数字开头，可含短横线和下划线，不能使用 default。'
        : 'Start with a lowercase letter or number. Use lowercase letters, numbers, hyphens or underscores. The ID default is reserved.')
      return
    }
    if (!binding && settings.boards.some(b => b.id === id)) {
      setError(zh ? '该看板 ID 已被使用。' : 'This board ID is already in use.')
      return
    }
    const input = kanbanBoardUpdate.safeParse({
      name: String(fields.get('name') || '').trim() || undefined,
      projects: [root, ...fields.getAll('linked')], harness: binding?.harness || String(fields.get('harness') || '').trim(),
      owner: binding?.owner || String(fields.get('owner') || '').trim() || 'default', expected_version: binding?.version ?? 0,
    })
    if (!input.success) {
      setError(input.error.issues[0]?.message || (zh ? '请检查看板配置。' : 'Check the board settings.'))
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await bindKanbanBoard(id, input.data)
      if (mounted.current) saved(result.id)
    } catch (err) {
      if (!mounted.current) return
      const conflict = err instanceof KanbanWriteError && err.status === 409
      const uncertain = err instanceof KanbanWriteError && err.uncertain
      setNeedsReload(conflict || uncertain)
      setError(uncertain ? (zh ? '保存结果未知，请重新读取看板后核对。' : 'Save result unknown. Reload the boards and check the current binding.')
        : err instanceof Error ? err.message : String(err))
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return <KanbanDialog title={title} zh={zh} busy={busy} close={close}>
    <div className="kanban-board-settings kanban-form">
      {mode === 'settings' && <form className="kanban-action-row" onSubmit={event => {
        event.preventDefault()
        const path = kanbanSourcePath(draft)
        if (path) connect(path)
        else setError(zh ? '请输入以 / 开头、以 /kanban 结尾的同域路径。' : 'Enter a same-origin path starting with / and ending in /kanban.')
      }}>
        <label className="kb-field">{zh ? '同域看板 API 路径' : 'Same-origin Kanban API path'}
          <input className="kb-input" value={draft} onChange={e => setDraft(e.target.value)} placeholder="/service/api/v1/kanban" required />
        </label>
        <button className="kb-btn">{zh ? '连接' : 'Connect'}</button>
      </form>}
      {manage && !settings && (failed
        ? <div className="kanban-action-row"><span role="alert">{zh ? '无法读取看板与项目。' : 'Could not load boards and projects.'}</span>
          <button className="kb-btn" onClick={reload}>{zh ? '重试' : 'Retry'}</button></div>
        : <p role="status">{zh ? '正在读取看板与项目…' : 'Loading boards and projects…'}</p>)}
      {manage && settings && mode === 'settings' && <>
        <div className="kanban-action-row">
          <span><strong>{native?.name || active?.name || board || (zh ? '全局看板' : 'Global board')}</strong></span>
          {active && <button className="kb-btn" onClick={() => show('edit')}>{edit}</button>}
          <button className="kb-btn primary" disabled={!projects.length} onClick={() => show('create')}>{create}</button>
        </div>
        {active ? <section className="kanban-properties">
          <dl>
            <div><dt>{zh ? 'Harness 项目' : 'Harness project'}</dt><dd>{active.projects[0]}</dd></div>
            <div><dt>{zh ? '目录' : 'Directory'}</dt><dd>{active.harness}</dd></div>
            <div><dt>{zh ? '配置名称' : 'Profile'}</dt><dd>{active.owner}</dd></div>
            {active.projects.length > 1 && <div><dt>{zh ? '其他项目' : 'Other projects'}</dt><dd>
              {active.projects.slice(1).map(path => <p key={path}>{path}</p>)}
            </dd></div>}
          </dl>
        </section> : <p className="kb-subtitle">{native ? native.project : board ? (zh ? '未找到该看板。' : 'Board not found.')
          : (zh ? '全局看板保留原有条目。每个项目都有独立的看板。'
            : 'The global board keeps existing items. Each project has its own board.')}</p>}
        {!projects.length && <p role="status">{zh ? '在侧栏添加项目后即可新建看板。' : 'Add a project in the sidebar to create a board.'}</p>}
      </>}
      {manage && settings && mode !== 'settings' && <form className="kanban-form" onSubmit={event => {
        event.preventDefault()
        void submit(event.currentTarget)
      }}>
        <fieldset className="kanban-form" disabled={busy || needsReload}>
          <label className="kb-field">{zh ? '看板名称' : 'Board name'}
            <input className="kb-input" name="name" required maxLength={255}
              value={customName ?? (binding ? binding.name || binding.id : root ? projectName(root) : '')}
              onChange={event => setCustomName(event.target.value)} />
          </label>
          {binding ? <p><strong>{binding.id}</strong> · {root}/{binding.harness}</p> : <>
            <label className="kb-field">{zh ? 'Harness 项目' : 'Harness project'}
              <select className="kb-select" title={root} required value={root} onChange={event => setProject(event.target.value)}>
                <option value="" disabled>{zh ? '选择项目' : 'Choose a project'}</option>
                {projects.map(path => {
                  const name = projectName(path)
                  return <option key={path} value={path}>{nameCounts.get(name) === 1 ? name : path}</option>
                })}
              </select>
            </label>
            {root && <p className="kb-subtitle">{root}</p>}
            <label className="kb-field">{zh ? '看板 ID' : 'Board ID'}
              <input className="kb-input" name="id" placeholder="studio" required maxLength={64}
                value={customId ?? suggestedBoardId(root)} onChange={event => setCustomId(event.target.value)} />
            </label>
            <div className="kanban-facets">
              <label className="kb-field">{zh ? 'Harness 相对目录' : 'Harness directory'}
                <input className="kb-input" name="harness" defaultValue="harness" required maxLength={512} />
              </label>
              <label className="kb-field">{zh ? '配置名称' : 'Profile'}
                <input className="kb-input" name="owner" defaultValue="default" maxLength={64} />
              </label>
            </div>
            <p className="kb-subtitle">{zh ? '选择包含 workflow.yaml 和 Markdown 指南的目录。创建后，Harness 项目、目录和配置固定。'
              : 'Choose a directory with workflow.yaml and Markdown guides. The Harness project, directory and profile stay fixed after creation.'}</p>
          </>}
          {root && other.length > 0 && <div className="kb-field">
            <span>{zh ? '共用此看板的其他项目' : 'Other projects sharing this board'}</span>
            <div className="kanban-board-projects">{other.map(path => <label key={path}>
              <input type="checkbox" name="linked" value={path} defaultChecked={linked.includes(path)} />
              <span>{projectName(path)}{!projects.includes(path) && (zh ? '（未挂载）' : ' (not mounted)')}
                <span className="kb-subtitle"> · {path}</span></span>
            </label>)}</div>
          </div>}
          <div className="kanban-action-row">
            <button type="button" className="kb-btn" onClick={() => show('settings')}>{zh ? '返回' : 'Back'}</button>
            <button className="kb-btn primary">{busy ? (zh ? '保存中…' : 'Saving…') : binding
              ? (zh ? '保存项目' : 'Save projects') : (zh ? '创建看板' : 'Create board')}</button>
          </div>
        </fieldset>
      </form>}
      {error && <p role="alert">{error}</p>}
      {needsReload && <div><button className="kb-btn" onClick={() => { show('settings'); reload() }}>
        {zh ? '重新读取看板' : 'Reload boards'}
      </button></div>}
    </div>
  </KanbanDialog>
}
