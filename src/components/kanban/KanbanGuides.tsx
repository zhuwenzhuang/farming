import { useEffect, useRef, useState } from 'react'
import type { KanbanGuide } from '../../../shared/kanban-guides'
import type { HarnessOverviewResponse } from '../../../shared/harness-loop'
import { KanbanWriteError, type KanbanDataAdapter } from '@/lib/kanban/adapter'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { KanbanDialog } from './KanbanDialog'
import { HarnessTracesView, KanbanHarnessDistillation, KanbanHarnessEvals } from './KanbanHarnessEvolution'

type GuideModalTab = 'guides' | 'traces' | 'distillation' | 'evals'

export function KanbanGuides({ adapter, close, zh }: { adapter: KanbanDataAdapter; close: () => void; zh: boolean }) {
  const [tab, setTab] = useState<GuideModalTab>('guides')
  const [guides, setGuides] = useState<KanbanGuide[]>()
  const [overview, setOverview] = useState<HarnessOverviewResponse>()
  const [overviewError, setOverviewError] = useState('')
  const [focusedEvalRunId, setFocusedEvalRunId] = useState('')
  const [focusedTraceId, setFocusedTraceId] = useState('')
  const [focusedProposalId, setFocusedProposalId] = useState('')
  const [slug, select] = useState('')
  const [editing, edit] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [retry, refresh] = useState(0)
  const [referencePath, setReferencePath] = useState('')
  const [reference, setReference] = useState<{ title: string; body_md: string; path: string }>()
  const [referenceError, setReferenceError] = useState('')
  const [referenceLoading, setReferenceLoading] = useState(false)
  const pending = useRef(false)
  const selected = guides?.find(guide => guide.slug === slug) || guides?.[0]
  useEffect(() => {
    if (!adapter.guides) return
    const controller = new AbortController()
    adapter.guides(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])).then(result => {
      if (!controller.signal.aborted) { setGuides(result.guides); setError('') }
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)) })
    return () => controller.abort()
  }, [adapter, retry])
  useEffect(() => {
    if (!adapter.harnessOverview) return
    const controller = new AbortController()
    adapter.harnessOverview(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])).then(result => {
      if (!controller.signal.aborted) { setOverview(result); setOverviewError('') }
    }).catch(reason => { if (!controller.signal.aborted) setOverviewError(reason instanceof Error ? reason.message : String(reason)) })
    return () => controller.abort()
  }, [adapter, retry])
  useEffect(() => {
    if (!referencePath || !adapter.reference) return
    const controller = new AbortController()
    setReference(undefined); setReferenceError(''); setReferenceLoading(true)
    adapter.reference(referencePath, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])).then(result => {
      if (!controller.signal.aborted) setReference(result)
    }).catch(reason => { if (!controller.signal.aborted) setReferenceError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { if (!controller.signal.aborted) setReferenceLoading(false) })
    return () => controller.abort()
  }, [adapter, referencePath])
  async function save(fields?: FormData) {
    if (!selected || !adapter.saveGuide || pending.current || uncertain) return
    pending.current = true; setBusy(true); setError('')
    try {
      const result = await adapter.saveGuide(selected.slug, {
        owner: selected.owner, expected_rev: selected.rev_no, expected_sha256: selected.sha256,
        reset: !fields, change_note: fields ? String(fields.get('change_note') || '') : 'Reset overlay',
        ...(fields ? { title: String(fields.get('title') || ''), summary: String(fields.get('summary') || ''), body_md: String(fields.get('body_md') || '') } : {}),
      })
      setGuides(values => values?.map(guide => guide.slug === result.slug ? result : guide)); edit(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setUncertain(reason instanceof KanbanWriteError && reason.uncertain)
    } finally { pending.current = false; setBusy(false) }
  }
  function referenceLink(href?: string) {
    if (!href || !selected || /^(?:[a-z]+:|\/\/|#)/i.test(href)) return null
    const source = selected.owner_path || selected.source_path
    try {
      const path = new URL(href, new URL(source, 'https://kanban.invalid/')).pathname.slice(1)
      return path.startsWith(`profiles/${selected.owner}/references/`) ? path : null
    } catch { return null }
  }
  return <KanbanDialog title={zh ? '研发规范' : 'Workflow guides'} close={close} busy={busy} zh={zh}>
    {adapter.harnessOverview && <div className="kb-harness-tabs" role="tablist" aria-label={zh ? 'Harness 视图' : 'Harness views'}>
      <button type="button" role="tab" aria-selected={tab === 'guides'} className={tab === 'guides' ? 'kb-btn sm is-active' : 'kb-btn sm'}
        disabled={editing || busy} onClick={() => setTab('guides')}>
        {zh ? '规范章节' : 'Guides'}{guides ? ` (${guides.length})` : ''}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'traces'} className={tab === 'traces' ? 'kb-btn sm is-active' : 'kb-btn sm'}
        disabled={editing || busy} onClick={() => setTab('traces')}>
        {zh ? '会话轨迹' : 'Traces'}{overview ? ` (${overview.archiveStats.total})` : ''}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'distillation'} className={tab === 'distillation' ? 'kb-btn sm is-active' : 'kb-btn sm'}
        disabled={editing || busy} onClick={() => setTab('distillation')}>
        {zh ? '提炼与反馈' : 'Distillation'}{overview ? ` (${overview.proposals.length})` : ''}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'evals'} className={tab === 'evals' ? 'kb-btn sm is-active' : 'kb-btn sm'}
        disabled={editing || busy} onClick={() => setTab('evals')}>
        {zh ? '沙箱验证' : 'Sandbox evals'}{overview ? ` (${overview.evalRuns.length})` : ''}
      </button>
    </div>}
    {tab === 'guides' && <>
    {error && <p role="alert">{error} {!editing && <button className="kb-btn sm" disabled={busy} onClick={() => refresh(value => value + 1)}>{zh ? '重试' : 'Retry'}</button>}</p>}
    {!guides && !error && <p role="status">{zh ? '正在读取…' : 'Loading…'}</p>}
    {guides && !guides.length && <p>{zh ? '暂无规范章节' : 'No guide chapters'}</p>}
    {selected && <div className="kanban-guide-layout">
      <nav aria-label={zh ? '规范目录' : 'Guide chapters'}>{guides?.map(guide => <button key={guide.slug} className="kb-agent-row kb-harness-list-item"
        aria-current={selected.slug === guide.slug ? 'page' : undefined} disabled={editing || busy} onClick={() => { select(guide.slug); setError('') }}>
        <span className="kb-harness-item-title">{guide.title}</span>
        <span className="kb-harness-item-meta" aria-hidden="true">
          <span className="kb-badge kb-prio-low">{guide.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
          {guide.has_overlay && <span className="kb-badge kb-stage-pill st-verify">rev {guide.rev_no}</span>}
        </span>
      </button>)}</nav>
      <div className="kanban-guide-content">
        <h3>{selected.title}</h3>
        <p className="kb-contribution-meta">{selected.owner} · {selected.scope === 'general' ? (zh ? '通用执行' : 'General') : 'Kanban'} · rev {selected.rev_no} · {selected.has_overlay ? (zh ? '临时覆盖' : 'Temporary overlay') : (zh ? '来源' : 'Source')} · {selected.updated_by}</p>
        {selected.change_note && <p className="kb-contribution-meta">{zh ? '最近变更说明' : 'Change note'}: {selected.change_note}</p>}
        <p className="kb-contribution-meta">SHA-256: {selected.sha256}</p>
        {editing ? <form className="kanban-form" onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)) }}>
          <fieldset className="kanban-form" disabled={busy || uncertain}>
            <label className="kb-field">{zh ? '标题' : 'Title'}<input className="kb-input" name="title" required defaultValue={selected.title} /></label>
            <label className="kb-field">{zh ? '摘要' : 'Summary'}<input className="kb-input" name="summary" defaultValue={selected.summary} /></label>
            <label className="kb-field">{zh ? '个人规范（Markdown）' : 'Personal guide (Markdown)'}<textarea className="kb-textarea tall" name="body_md" defaultValue={selected.personal_md} /></label>
            <label className="kb-field">{zh ? '变更说明' : 'Change note'}<input className="kb-input" name="change_note" /></label>
            <div className="kanban-action-row"><button className="kb-btn primary" type="submit">{zh ? '保存临时覆盖' : 'Save overlay'}</button><button className="kb-btn" type="button" onClick={() => edit(false)}>{zh ? '取消' : 'Cancel'}</button></div>
          </fieldset>
        </form> : <>
          <div className="code-agent-transcript-assistant code-markdown-preview"><MarkdownSurface components={{
            table: ({ children }) => <div className="code-transcript-table-scroll"><table>{children}</table></div>,
            a: ({ href, children }) => {
              const path = referenceLink(href)
              if (path) return <button className="kb-agent-link" onClick={() => setReferencePath(path)}>{children}</button>
              return href && /^https?:\/\//i.test(href) ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>
            },
          }}>{selected.body_md}</MarkdownSurface></div>
          {adapter.saveGuide && <div className="kanban-action-row"><button className="kb-btn" disabled={busy || uncertain} onClick={() => edit(true)}>{zh ? '编辑临时覆盖' : 'Edit overlay'}</button>
            {selected.has_overlay && <button className="kb-btn" disabled={busy || uncertain} onClick={() => void save()}>{zh ? '恢复来源版本' : 'Reset to source'}</button>}</div>}
          <p className="kb-contribution-meta">{zh ? '维护来源' : 'Source'}: {selected.source_path}</p>
        </>}
        {adapter.reference && <form className="kanban-form" onSubmit={event => { event.preventDefault(); setReferencePath(String(new FormData(event.currentTarget).get('path') || '').trim()) }}>
          <label className="kb-field">{zh ? '参考文档路径' : 'Reference path'}<input className="kb-input" name="path" required placeholder="profiles/default/references/example.md" /></label>
          <button className="kb-btn" type="submit">{zh ? '打开参考文档' : 'Open reference'}</button>
        </form>}
        {referenceLoading && <p role="status">{zh ? '正在读取参考文档…' : 'Loading reference…'}</p>}
        {referenceError && <p role="alert">{referenceError}</p>}
        {reference && <section aria-label={zh ? '参考文档' : 'Reference document'}><h3>{reference.title}</h3><p className="kb-contribution-meta">{reference.path}</p>
          <div className="code-agent-transcript-assistant code-markdown-preview"><MarkdownSurface>{reference.body_md}</MarkdownSurface></div></section>}
      </div>
    </div>}
    </>}
    {tab === 'traces' && (
      <HarnessTracesView
        overview={overview}
        adapter={adapter}
        zh={zh}
        scenario="all"
        initialTraceId={focusedTraceId}
        onMutated={() => refresh(v => v + 1)}
        onOpenProposal={(pid) => { setFocusedProposalId(pid); setTab('distillation') }}
      />
    )}
    {tab === 'distillation' && (
      overview
        ? <KanbanHarnessDistillation overview={overview} adapter={adapter} zh={zh} busy={busy}
          initialProposalId={focusedProposalId}
          onMutated={() => refresh(v => v + 1)}
          onOpenTrace={(tid) => { setFocusedTraceId(tid); setTab('traces') }}
          onOpenEvalRun={(runId) => { setFocusedEvalRunId(runId); setTab('evals') }} />
        : overviewError
          ? <p role="alert">{overviewError}</p>
          : <p role="status">{zh ? '正在读取提炼记录…' : 'Loading distillation overview…'}</p>
    )}
    {tab === 'evals' && (
      overview
        ? <KanbanHarnessEvals overview={overview} zh={zh} initialRunId={focusedEvalRunId}
          onOpenProposal={(pid) => { setFocusedProposalId(pid); setTab('distillation') }} />
        : overviewError
          ? <p role="alert">{overviewError}</p>
          : <p role="status">{zh ? '正在读取沙箱验证记录…' : 'Loading sandbox evaluations…'}</p>
    )}
  </KanbanDialog>
}
