import { useEffect, useRef, useState } from 'react'
import { cardDocumentTabs, type DocumentKind } from '@/lib/kanban/document-tabs'
import { KanbanDialog } from './KanbanDialog'
import { KanbanWriteError, type KanbanDataAdapter, type KanbanDetail, type KanbanMutation } from '@/lib/kanban/adapter'

type Mode = 'edit' | 'state' | 'comment' | 'constraint' | 'links' | 'stage' | 'record' | 'summary'
const relations = ['blocked_by', 'subtask_of', 'related', 'discovered_from', 'duplicates'] as const
const outcomes = ['resolved', 'disproved', 'deferred', 'duplicate', 'cancelled'] as const
const lanes = ['backlog', 'doing', 'review', 'done'] as const
const titles = { edit: ['编辑卡片', 'Edit card'], state: ['变更状态', 'Change status'], comment: ['发表评论', 'Add comment'],
  constraint: ['添加约束', 'Add constraint'], links: ['关联卡片与产物', 'Card links'],
  stage: ['更新阶段与子步骤', 'Update stage or substep'], record: ['追加推进记录', 'Append work record'], summary: ['发布摘要', 'Publish summary'] } as const

function field(fields: FormData, key: string) { return String(fields.get(key) || '').trim() }
function priority(value: string): 'high' | 'medium' | 'low' { return value === 'high' || value === 'low' ? value : 'medium' }

type EditDocument = (kind: DocumentKind) => void

export function KanbanCardControls({ item, adapter, zh, saved, paused, editDocument }: {
  editDocument?: EditDocument
  item: KanbanDetail; adapter: KanbanDataAdapter; zh: boolean; saved: (item: KanbanDetail) => void; paused: (value: boolean) => void
}) {
  const [mode, setMode] = useState<Mode | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  useEffect(() => { paused(!!mode || busy) }, [mode, busy, paused])
  useEffect(() => () => paused(false), [paused])
  async function apply(action: KanbanMutation) {
    if (!adapter.mutate || pending.current || uncertain) return
    pending.current = true; setBusy(true); setError('')
    try { saved(await adapter.mutate(item, action)) }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setUncertain(reason instanceof KanbanWriteError && reason.uncertain)
    } finally { pending.current = false; setBusy(false) }
  }
  async function mute() {
    if (!adapter.setMuted || pending.current || uncertain) return
    pending.current = true; setBusy(true); setError('')
    try { saved(await adapter.setMuted(item, !item.muted)) }
    catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setUncertain(reason instanceof KanbanWriteError && reason.uncertain)
    } finally { pending.current = false; setBusy(false) }
  }
  if (!adapter.mutate && !adapter.setMuted) return null
  return <>
    <div className="kanban-action-row">
      {adapter.mutate && (Object.keys(titles) as Mode[]).map(key => <button key={key} type="button" className="kb-btn sm" disabled={busy || uncertain}
        onClick={() => { setError(''); setMode(key) }}>{titles[key][zh ? 0 : 1]}</button>)}
      {adapter.mutate && (['pinned', 'archived'] as const).map(key => <button key={key} type="button" className="kb-btn sm" disabled={busy || uncertain}
        aria-pressed={!!item[key]} onClick={() => void apply({ op: 'update', actor: 'user', patch: { [key]: !item[key] }, reason: `${key}: ${!item[key]}` })}>
        {key === 'pinned' ? item.pinned ? (zh ? '取消置顶' : 'Unpin') : (zh ? '置顶' : 'Pin')
          : item.archived ? (zh ? '取消归档' : 'Unarchive') : (zh ? '归档' : 'Archive')}</button>)}
      {adapter.setMuted && <button type="button" className="kb-btn sm" disabled={busy || uncertain} aria-pressed={!!item.muted} onClick={() => void mute()}>
        {item.muted ? (zh ? '取消个人忽略' : 'Unmute for me') : (zh ? '个人忽略' : 'Mute for me')}</button>}
    </div>
    {busy && <p role="status">{zh ? '正在保存…' : 'Saving…'}</p>}
    {error && <p role="alert">{error}</p>}
    {mode && <CardForm item={item} adapter={adapter} mode={mode} zh={zh} saved={saved} editDocument={editDocument} close={() => setMode(null)} />}
  </>
}

function CardForm({ item, adapter, mode, zh, saved, close, editDocument }: {
  editDocument?: EditDocument
  item: KanbanDetail; adapter: KanbanDataAdapter; mode: Mode; zh: boolean; saved: (item: KanbanDetail) => void; close: () => void
}) {
  const [observed, setObserved] = useState(item)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [destination, setDestination] = useState(item.column || 'backlog')
  const [linkType, setLinkType] = useState('artifact')
  const [stageKey, setStageKey] = useState(item.stage_budget?.current_stage || item.stage_budget?.stages?.[0]?.key || '')
  const [stepKey, setStepKey] = useState('')
  const stage = observed.stage_budget?.stages?.find(entry => entry.key === stageKey)
  const step = stage?.workflow && stage.substeps?.find(entry => entry.key === stepKey)
  const doc = step?.document
  const documentTab = doc ? cardDocumentTabs(observed, zh).find(tab => tab.kind === doc) : undefined
  const documentName = documentTab?.label
  const pending = useRef(false)
  async function submit(action: KanbanMutation, finish = true) {
    if (!adapter.mutate || pending.current || uncertain) return
    pending.current = true; setBusy(true); setError('')
    try {
      const next = await adapter.mutate(observed, action)
      saved(next); setObserved(next)
      if (finish) close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setUncertain(reason instanceof KanbanWriteError && reason.uncertain)
    } finally { pending.current = false; setBusy(false) }
  }
  async function reconcile() {
    if (pending.current) return
    pending.current = true; setBusy(true)
    try {
      const next = await adapter.item(item.id, AbortSignal.timeout(15000))
      saved(next); setObserved(next)
      setError(uncertain ? (zh ? '已读取当前状态。请核对活动记录；该操作不会重试。' : 'Current state loaded. Check the activity; the uncertain write cannot be retried here.')
        : (zh ? '已读取当前版本，草稿已保留。请核对后保存。' : 'Current revision loaded; your draft is retained. Review it before saving.'))
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { pending.current = false; setBusy(false) }
  }
  function operation(fields: FormData): KanbanMutation {
    const reason = field(fields, 'reason') || (zh ? '用户更新' : 'User update')
    if (mode === 'edit') return { op: 'update', actor: 'user', reason, patch: {
      title: field(fields, 'title'), summary: field(fields, 'summary'), assignee: field(fields, 'assignee'),
      priority: priority(field(fields, 'priority')), tags: field(fields, 'tags').split(',').map(value => value.trim()).filter(Boolean),
      impact_metric: field(fields, 'impact_metric'), branch: field(fields, 'branch'), flag: field(fields, 'flag'),
    } }
    if (mode === 'comment' || mode === 'constraint') return { op: 'comment', actor: 'user', body: field(fields, 'body'),
      kind: mode === 'constraint' ? 'human_constraint' : field(fields, 'kind') === 'review' ? 'review' : 'comment' }
    if (mode === 'stage') {
      if (!stepKey) return { op: 'stage', actor: 'user', stage: stageKey, reason }
      const status = ['pending', 'current', 'done', 'gap', 'na'].find(value => value === field(fields, 'status'))
      return { op: 'substep', actor: 'user', stage: stageKey, step: stepKey, reason,
        status: status === 'pending' || status === 'current' || status === 'gap' || status === 'na' ? status : 'done' }
    }
    if (mode === 'record') {
      const kind = field(fields, 'kind')
      return { op: 'append', actor: 'user', body: field(fields, 'body'),
        kind: kind === 'evidence' || kind === 'correction' || kind === 'review' ? kind : 'note',
        references: field(fields, 'references').split(',').map(value => value.trim()).filter(Boolean),
        turns: Number(field(fields, 'turns') || 0), tokens: Number(field(fields, 'tokens') || 0) }
    }
    if (mode === 'summary') return { op: 'summarize', actor: 'user', body: field(fields, 'body'), through: field(fields, 'through') }
    if (mode === 'links') {
      if (linkType === 'artifact') return { op: 'link', actor: 'user', kind: field(fields, 'kind'), ref: field(fields, 'ref'), url: field(fields, 'url') }
      const rel = relations.find(value => value === field(fields, 'rel')) || 'related'
      return { op: 'link', actor: 'user', rel, target: field(fields, 'target'), note: field(fields, 'note') }
    }
    const column = lanes.find(value => value === destination) || 'backlog'
    if (column === 'done') return { op: 'close', actor: 'user', reason,
      outcome: outcomes.find(value => value === field(fields, 'outcome')) || 'resolved', duplicate_of: field(fields, 'duplicate_of') || undefined }
    if (observed.column === 'done' || observed.archived) return { op: 'reopen', actor: 'user', reason, column }
    return { op: 'move', actor: 'user', reason, column }
  }
  return <KanbanDialog title={titles[mode][zh ? 0 : 1]} close={close} busy={busy} zh={zh}>
    <p className="kb-contribution-meta">{observed.id} · v{observed.version}</p>
    <form className="kanban-form" onSubmit={event => { event.preventDefault(); void submit(operation(new FormData(event.currentTarget))) }}>
      <fieldset disabled={busy || uncertain} className="kanban-form">
        {mode === 'edit' && <>
          <label className="kb-field">{zh ? '标题' : 'Title'}<input className="kb-input" name="title" required defaultValue={item.title} /></label>
          <label className="kb-field">{zh ? '摘要' : 'Summary'}<textarea className="kb-textarea" name="summary" defaultValue={item.summary || ''} /></label>
          <div className="kb-form-row">
            <label className="kb-field">{zh ? '负责人' : 'Assignee'}<input className="kb-input" name="assignee" defaultValue={item.assignee || ''} /></label>
            <label className="kb-field">{zh ? '优先级' : 'Priority'}<select className="kb-select" name="priority" defaultValue={item.priority || 'medium'}>
              <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </select></label>
          </div>
          <label className="kb-field">{zh ? '标签（逗号分隔）' : 'Tags (comma separated)'}<input className="kb-input" name="tags" defaultValue={item.tags?.join(', ') || ''} /></label>
          <label className="kb-field">{zh ? '目标指标' : 'Impact metric'}<input className="kb-input" name="impact_metric" defaultValue={item.impact_metric || ''} /></label>
          <div className="kb-form-row">
            <label className="kb-field">{zh ? '分支' : 'Branch'}<input className="kb-input" name="branch" defaultValue={item.branch || ''} /></label>
            <label className="kb-field">Flag<input className="kb-input" name="flag" defaultValue={item.flag || ''} /></label>
          </div>
        </>}
        {mode === 'state' && <>
          <label className="kb-field">{zh ? '目标状态' : 'Destination'}<select className="kb-select" value={destination} onChange={event => setDestination(event.target.value)}>
            {lanes.map(value => <option key={value} value={value}>{value}</option>)}
          </select></label>
          {destination === 'done' && <>
            <label className="kb-field">{zh ? '结论' : 'Outcome'}<select className="kb-select" name="outcome" defaultValue={item.outcome || 'resolved'}>{outcomes.map(value => <option key={value}>{value}</option>)}</select></label>
            <label className="kb-field">{zh ? '重复于卡片（重复结论必填）' : 'Duplicate card (required for duplicate)'}<input className="kb-input" name="duplicate_of" /></label>
          </>}
        </>}
        {mode === 'stage' && <>
          <label className="kb-field">{zh ? '阶段' : 'Workflow stage'}<select className="kb-select" value={stageKey} onChange={event => { setStageKey(event.target.value); setStepKey('') }}>
            {item.stage_budget?.stages?.map(stage => <option key={stage.key} value={stage.key}>{stage.label} · {stage.status}</option>)}
          </select></label>
          <label className="kb-field">{zh ? '子步骤' : 'Workflow substep'}<select className="kb-select" value={stepKey} onChange={event => setStepKey(event.target.value)}>
            <option value="">{zh ? '推进整个阶段' : 'Advance whole stage'}</option>
            {stage?.substeps?.map(step => <option key={step.key} value={step.key} disabled={!!stage.workflow && step.owner !== 'author'}>
              {step.label} · {step.status}{step.required === false && (zh ? ' · 可选' : ' · Optional')}
            </option>)}
          </select></label>
          {doc && <div className="kanban-action-row">
            <span>{zh ? '保存「' + documentName + '」的新版本即可完成此步骤。' : 'Save a new version of ' + documentName + ' to complete this step.'}</span>
            {editDocument && documentTab?.writable &&
              <button className="kb-btn sm" type="button" onClick={() => { close(); editDocument(doc) }}>
                {zh ? '编辑' : 'Edit '}{documentName}
              </button>}
          </div>}
          {stepKey && <label className="kb-field">{zh ? '子步骤状态' : 'Substep status'}
            <select key={stepKey} className="kb-select" name="status" defaultValue={doc ? 'current' : 'done'}>
              {['pending', 'current', 'done', 'gap', 'na'].filter(status =>
                !(status === 'na' && step && !step.allow_na || status === 'done' && doc)
              ).map(status => <option key={status}>{status}</option>)}
            </select>
          </label>}
        </>}
        {mode === 'record' && <>
          <label className="kb-field">{zh ? '记录类型' : 'Record kind'}<select className="kb-select" name="kind">{['note', 'evidence', 'correction', 'review'].map(kind => <option key={kind}>{kind}</option>)}</select></label>
          <label className="kb-field">{zh ? '引用记录（逗号分隔）' : 'Referenced records (comma separated)'}<input className="kb-input" name="references" /></label>
          <div className="kb-form-row">
            <label className="kb-field">{zh ? '轮次' : 'Turns'}<input className="kb-input" type="number" name="turns" min="0" step="1" defaultValue="0" /></label>
            <label className="kb-field">Tokens<input className="kb-input" type="number" name="tokens" min="0" step="1" defaultValue="0" /></label>
          </div>
        </>}
        {mode === 'summary' && <label className="kb-field">{zh ? '覆盖至最新记录' : 'Through latest record'}<input className="kb-input" name="through" required readOnly defaultValue={item.records?.[item.records.length - 1]?.record_id || ''} /></label>}
        {(mode === 'record' || mode === 'summary') && <label className="kb-field">{zh ? '正文（Markdown）' : 'Body (Markdown)'}<textarea className="kb-textarea" name="body" required defaultValue={mode === 'summary' ? item.current_summary?.body_md || '' : ''} /></label>}
        {(mode === 'comment' || mode === 'constraint') && <>
          {mode === 'comment' && <label className="kb-field">{zh ? '类型' : 'Comment kind'}<select className="kb-select" name="kind"><option value="comment">Comment</option><option value="review">Review</option></select></label>}
          <label className="kb-field">{zh ? '正文（Markdown）' : 'Body (Markdown)'}<textarea className="kb-textarea" name="body" required /></label>
        </>}
        {mode === 'links' && <>
          <label className="kb-field">{zh ? '关联类型' : 'Link type'}<select className="kb-select" value={linkType} onChange={event => setLinkType(event.target.value)}><option value="artifact">Artifact</option><option value="card">Card relation</option></select></label>
          {linkType === 'artifact' ? <>
            <label className="kb-field">{zh ? '产物类型' : 'Artifact kind'}<input className="kb-input" name="kind" required defaultValue="CR" /></label>
            <label className="kb-field">{zh ? '引用标识' : 'Reference'}<input className="kb-input" name="ref" required /></label>
            <label className="kb-field">URL<input className="kb-input" type="url" name="url" required /></label>
          </> : <>
            <label className="kb-field">{zh ? '关系' : 'Relation'}<select className="kb-select" name="rel">{relations.map(value => <option key={value}>{value}</option>)}</select></label>
            <label className="kb-field">{zh ? '目标卡片' : 'Target card'}<input className="kb-input" name="target" required /></label>
            <label className="kb-field">{zh ? '备注' : 'Note'}<input className="kb-input" name="note" /></label>
          </>}
        </>}
        {(mode === 'state' || mode === 'edit' || mode === 'stage') && <label className="kb-field">{zh ? '变更原因' : 'Reason'}<input className="kb-input" name="reason" required /></label>}
        <div className="kanban-action-row"><button className="kb-btn primary" type="submit">{zh ? '保存' : 'Save'}</button><button className="kb-btn" type="button" onClick={close}>{zh ? '取消' : 'Cancel'}</button></div>
      </fieldset>
    </form>
    {mode === 'links' && <div className="kanban-link-list">
      {observed.external_links?.map(link => <div key={link.ref || link.url} className="kanban-action-row"><span>{link.kind} · {link.ref || link.url}</span>
        <button className="kb-btn sm" disabled={busy || uncertain || !link.ref} onClick={() => void submit({ op: 'unlink', actor: 'user', ref: link.ref || '' }, false)}>{zh ? '移除' : 'Remove'} {link.ref}</button></div>)}
      {observed.relations?.map(link => <div key={link.rel + ':' + link.target} className="kanban-action-row"><span>{link.rel} · {link.target}</span>
        <button className="kb-btn sm" disabled={busy || uncertain} onClick={() => void submit({ op: 'unlink', actor: 'user', rel: link.rel, target: link.target }, false)}>{zh ? '移除' : 'Remove'} {link.target}</button></div>)}
    </div>}
    {error && <p role="alert">{error}</p>}
    {error && <button className="kb-btn" disabled={busy} onClick={() => void reconcile()}>{zh ? '读取当前版本并保留草稿' : 'Reload current revision (keep draft)'}</button>}
  </KanbanDialog>
}
