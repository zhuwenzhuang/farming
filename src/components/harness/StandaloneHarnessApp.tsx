import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { kanbanGuide, kanbanGuides, type KanbanGuide, type KanbanGuideUpdate } from '../../../shared/kanban-guides'
import { harnessOverviewResponseSchema, harnessProposalSchema, type HarnessOverviewResponse } from '../../../shared/harness-loop'
import { sessionArchiveDetailResponse } from '../../../shared/session-archive'
import { KanbanWriteError, type KanbanDataAdapter } from '@/lib/kanban/adapter'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { HarnessTracesView, KanbanHarnessDistillation, KanbanHarnessEvals } from '../kanban/KanbanHarnessEvolution'
import '../../styles/harness-workbench.css'

const scenarioEntrySchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().default(''),
  guideLayout: z.string().default('kanban'),
  counts: z.object({
    guides: z.number().int().nonnegative(),
    traces: z.number().int().nonnegative(),
    proposals: z.number().int().nonnegative(),
    evalCases: z.number().int().nonnegative(),
    evalRuns: z.number().int().nonnegative(),
  }),
})

const scenariosResponseSchema = z.object({
  viewer: z.object({ id: z.string(), name: z.string() }),
  defaultScenario: z.string(),
  scenarios: z.array(scenarioEntrySchema),
})

export type StandaloneHarnessScenario = z.output<typeof scenarioEntrySchema>
type HarnessStageTab = 'traces' | 'proposals' | 'evals' | 'guides'
type HarnessTheme = 'light' | 'dark' | 'paper'

export interface StandaloneHarnessAppProps {
  apiBase?: string
  zh?: boolean
  initialScenario?: string
  appTitle?: string
  homeHref?: string
}

function createStandaloneHarnessAdapter(apiBase: string, scenario: string): KanbanDataAdapter {
  const base = apiBase.replace(/\/+$/, '')
  const scenarioQs = `scenario=${encodeURIComponent(scenario)}`
  const readJson = async (url: string, signal: AbortSignal) => {
    const response = await fetch(`${base}${url}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      referrerPolicy: 'same-origin',
      headers: { Accept: 'application/json' },
      signal,
    })
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const err = z.object({ error: z.string().optional() }).safeParse(data)
      throw new Error(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
    }
    return data
  }

  return {
    async columns() { return [] },
    async item() { throw new Error('Kanban board items are not mounted in standalone Harness mode') },
    async guides(signal: AbortSignal) {
      return kanbanGuides.parse(await readJson(`/api/harness/guides?${scenarioQs}`, signal))
    },
    async saveGuide(slug: string, update: KanbanGuideUpdate) {
      const response = await fetch(`${base}/api/harness/guides/${encodeURIComponent(slug)}?${scenarioQs}`, {
        method: 'PUT',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(update),
      })
      const data: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const err = z.object({ error: z.string().optional() }).safeParse(data)
        throw new KanbanWriteError(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
      }
      return kanbanGuide.parse(data)
    },
    async harnessOverview(signal: AbortSignal) {
      return harnessOverviewResponseSchema.parse(await readJson(`/api/harness/overview?${scenarioQs}`, signal))
    },
    async archiveDetail(archiveId: string, signal: AbortSignal) {
      return sessionArchiveDetailResponse.parse(await readJson(`/api/session-archives/${encodeURIComponent(archiveId)}`, signal))
    },
    async applyProposal(id: string, note = '') {
      const response = await fetch(`${base}/api/harness/proposals/${encodeURIComponent(id)}/apply`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ note, updatedBy: 'user' }),
      })
      const data: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const err = z.object({ error: z.string().optional() }).safeParse(data)
        throw new KanbanWriteError(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
      }
      return z.object({ proposal: harnessProposalSchema, guide: kanbanGuide }).parse(data)
    },
    async rejectProposal(id: string, note = '') {
      const response = await fetch(`${base}/api/harness/proposals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ note }),
      })
      const data: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const err = z.object({ error: z.string().optional() }).safeParse(data)
        throw new KanbanWriteError(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
      }
      return harnessProposalSchema.parse(data)
    },
  }
}

export function StandaloneHarnessApp({
  apiBase = '',
  zh = true,
  initialScenario = '',
  appTitle = 'Ada Harness',
  homeHref = '/',
}: StandaloneHarnessAppProps) {
  const [scenarios, setScenarios] = useState<StandaloneHarnessScenario[]>([])
  const [viewerName, setViewerName] = useState('')
  const [scenario, setScenario] = useState(initialScenario)
  const [scenarioError, setScenarioError] = useState('')
  const [tab, setTab] = useState<HarnessStageTab>('proposals')
  const [theme, setTheme] = useState<HarnessTheme>(() => {
    try {
      const saved = window.localStorage.getItem('ada-harness-theme')
      if (saved === 'light' || saved === 'dark' || saved === 'paper') return saved
    } catch { /* ignore */ }
    return 'paper'
  })
  const [guides, setGuides] = useState<KanbanGuide[]>()
  const [overview, setOverview] = useState<HarnessOverviewResponse>()
  const [overviewError, setOverviewError] = useState('')
  const [guideError, setGuideError] = useState('')
  const [selectedSlug, setSelectedSlug] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [focusedEvalRunId, setFocusedEvalRunId] = useState('')
  const [focusedTraceId, setFocusedTraceId] = useState('')
  const [focusedProposalId, setFocusedProposalId] = useState('')
  const [retry, setRetry] = useState(0)
  const [showCliHelp, setShowCliHelp] = useState(false)
  const [copiedCli, setCopiedCli] = useState(false)
  const pending = useRef(false)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.dataset.appearance = theme
    document.body.classList.add('code-mode')
    document.body.dataset.appearance = theme
    try { window.localStorage.setItem('ada-harness-theme', theme) } catch { /* ignore */ }
  }, [theme])

  useEffect(() => {
    const controller = new AbortController()
    const base = apiBase.replace(/\/+$/, '')
    fetch(`${base}/api/harness/scenarios`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return scenariosResponseSchema.parse(await res.json())
      })
      .then((data) => {
        if (controller.signal.aborted) return
        setScenarios(data.scenarios)
        setViewerName(data.viewer.name)
        setScenarioError('')
        setScenario((current) => {
          if (current && data.scenarios.some(s => s.id === current)) return current
          const fromQuery = new URLSearchParams(window.location.search).get('scenario') || ''
          if (fromQuery && data.scenarios.some(s => s.id === fromQuery)) return fromQuery
          return data.defaultScenario
        })
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setScenarioError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => controller.abort()
  }, [apiBase, retry])

  const activeScenario = scenario || scenarios[0]?.id || 'general'
  const activeScenarioMeta = scenarios.find(s => s.id === activeScenario)
  const adapter = useMemo(() => createStandaloneHarnessAdapter(apiBase, activeScenario), [apiBase, activeScenario])

  useEffect(() => {
    if (!activeScenario) return
    const controller = new AbortController()
    setGuides(undefined)
    setGuideError('')
    setEditing(false)
    adapter.guides?.(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => {
        if (!controller.signal.aborted) {
          setGuides(res.guides)
          setSelectedSlug(res.guides[0]?.slug || '')
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setGuideError(err instanceof Error ? err.message : String(err))
      })
    return () => controller.abort()
  }, [adapter, activeScenario, retry])

  useEffect(() => {
    if (!activeScenario) return
    const controller = new AbortController()
    setOverview(undefined)
    setOverviewError('')
    adapter.harnessOverview?.(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => {
        if (!controller.signal.aborted) {
          setOverview(res)
          setOverviewError('')
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) setOverviewError(err instanceof Error ? err.message : String(err))
      })
    return () => controller.abort()
  }, [adapter, activeScenario, retry])

  const selectedGuide = guides?.find(g => g.slug === selectedSlug) || guides?.[0]

  const cliSnippet = `farming session archive push --file <transcript.jsonl> \\
  --provider agy --scenario ${activeScenario} --visibility private \\
  --to ${window.location.origin} --token "$ODPS_ADA_TOKEN"`

  async function copyCliSnippet() {
    try {
      await navigator.clipboard.writeText(cliSnippet)
      setCopiedCli(true)
      window.setTimeout(() => setCopiedCli(false), 1800)
    } catch { /* ignore */ }
  }

  async function saveGuide(fields?: FormData) {
    if (!selectedGuide || !adapter.saveGuide || pending.current) return
    pending.current = true
    setBusy(true)
    setGuideError('')
    try {
      const saved = await adapter.saveGuide(selectedGuide.slug, {
        owner: selectedGuide.owner,
        expected_rev: selectedGuide.rev_no,
        expected_sha256: selectedGuide.sha256,
        reset: !fields,
        change_note: fields ? String(fields.get('change_note') || '') : 'Reset overlay',
        ...(fields ? {
          title: String(fields.get('title') || ''),
          summary: String(fields.get('summary') || ''),
          body_md: String(fields.get('body_md') || ''),
        } : {}),
      })
      setGuides(prev => prev?.map(g => g.slug === saved.slug ? saved : g))
      setEditing(false)
      setRetry(v => v + 1)
    } catch (err) {
      setGuideError(err instanceof Error ? err.message : String(err))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const stages: Array<{ id: HarnessStageTab; step: string; label: string; count?: number }> = [
    { id: 'traces', step: '1', label: zh ? '会话轨迹' : 'Traces', count: overview?.archiveStats.total ?? activeScenarioMeta?.counts.traces },
    { id: 'proposals', step: '2', label: zh ? '提炼提案' : 'Proposals', count: overview?.proposals.length ?? activeScenarioMeta?.counts.proposals },
    { id: 'evals', step: '3', label: zh ? '沙箱验证' : 'Sandbox Evals', count: overview?.evalRuns.length ?? activeScenarioMeta?.counts.evalRuns },
    { id: 'guides', step: '4', label: zh ? '现行规范' : 'Active Harness', count: guides?.length ?? activeScenarioMeta?.counts.guides },
  ]

  return (
    <div className="hw-shell farming-theme-host kanban-surface" data-appearance={theme} data-testid="standalone-harness-app">
      <header className="hw-topbar">
        <div className="hw-topbar-inner">
          <div className="hw-brand-group">
            <a className="hw-home-link" href={homeHref} title={zh ? '返回 Ada 工作台' : 'Back to Ada'}>
              <span className="hw-monogram" aria-hidden="true">A</span>
              <h1 className="hw-brand-title">{appTitle}</h1>
            </a>
            <span className="hw-divider-v" aria-hidden="true" />
            <nav className="hw-seg" aria-label={zh ? '场景切换' : 'Scenarios'}>
              {scenarios.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`scenario-tab-${item.id}`}
                  aria-pressed={activeScenario === item.id}
                  className={`hw-seg-btn ${activeScenario === item.id ? 'is-active' : ''}`}
                  onClick={() => {
                    setScenario(item.id)
                    setFocusedProposalId('')
                    setFocusedTraceId('')
                    setFocusedEvalRunId('')
                    const url = new URL(window.location.href)
                    url.searchParams.set('scenario', item.id)
                    window.history.replaceState(null, '', url.toString())
                  }}
                >
                  <span>{item.label}</span>
                  {(item.counts.proposals > 0 || item.counts.traces > 0) && (
                    <span
                      className="hw-seg-count"
                      title={zh ? `${item.counts.traces} 条轨迹 · ${item.counts.proposals} 条提案` : `${item.counts.traces} traces · ${item.counts.proposals} proposals`}
                    >
                      {item.counts.proposals > 0
                        ? (zh ? `${item.counts.proposals} 提案` : `${item.counts.proposals}P`)
                        : (zh ? `${item.counts.traces} 轨迹` : `${item.counts.traces}T`)}
                    </span>
                  )}
                </button>
              ))}
            </nav>
          </div>

          <div className="hw-controls-group">
            <button
              type="button"
              className={`hw-btn sm ${showCliHelp ? 'is-active' : ''}`}
              onClick={() => setShowCliHelp(v => !v)}
            >
              {zh ? '上传 Trace CLI' : 'Upload CLI'}
            </button>
            <div className="hw-seg" role="group" aria-label={zh ? '主题切换' : 'Theme'}>
              {(['paper', 'light', 'dark'] as const).map(item => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={theme === item}
                  className={`hw-seg-btn ${theme === item ? 'is-active' : ''}`}
                  onClick={() => setTheme(item)}
                >
                  {item === 'paper' ? 'Paper' : item === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
            {viewerName && (
              <span className="hw-viewer-pill" data-testid="harness-viewer-badge">
                <span aria-hidden="true">●</span>
                <span>{viewerName}</span>
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="hw-container">
        <div className="hw-subbar">
          <div className="hw-pipeline" role="tablist" aria-label={zh ? 'Harness 闭环阶段' : 'Harness loop stages'}>
            {stages.map((st, idx) => (
              <span key={st.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === st.id}
                  className="hw-stage-btn"
                  disabled={editing || busy}
                  onClick={() => setTab(st.id)}
                >
                  <span className="hw-stage-num" aria-hidden="true">{st.step}</span>
                  <span>{st.label}</span>
                  {st.count !== undefined && <span className="hw-stage-count">{st.count}</span>}
                </button>
                {idx < stages.length - 1 && <span className="hw-stage-arrow" aria-hidden="true">→</span>}
              </span>
            ))}
          </div>

          {activeScenarioMeta?.description && (
            <p className="hw-scenario-desc">{activeScenarioMeta.description}</p>
          )}
        </div>

        {scenarioError && <p role="alert" className="hw-alert">{scenarioError}</p>}

        {showCliHelp && (
          <section className="hw-cli-panel">
            <div className="hw-cli-head">
              <span className="hw-meta-row">
                {zh
                  ? `私密上传本机 Session 到「${activeScenarioMeta?.label || activeScenario}」（仅本人可见，SHA-256 增量去重）`
                  : `Upload a local session privately to "${activeScenarioMeta?.label || activeScenario}" (owner-only, SHA-256 deduplicated)`}
              </span>
              <button type="button" className="hw-btn sm" onClick={() => void copyCliSnippet()}>
                {copiedCli ? (zh ? '已复制 ✓' : 'Copied ✓') : (zh ? '复制命令' : 'Copy')}
              </button>
            </div>
            <pre className="hw-cli-code">{cliSnippet}</pre>
          </section>
        )}

        <main>
          {tab === 'traces' && (
            overview
              ? <HarnessTracesView
                overview={overview}
                adapter={adapter}
                zh={zh}
                initialTraceId={focusedTraceId}
                onOpenProposal={(pid) => { setFocusedProposalId(pid); setTab('proposals') }}
              />
              : overviewError
                ? <p role="alert" className="hw-alert">{overviewError}</p>
                : <p role="status" className="hw-meta-row">{zh ? '正在加载归档轨迹…' : 'Loading traces…'}</p>
          )}

          {tab === 'proposals' && (
            overview
              ? <KanbanHarnessDistillation
                overview={overview}
                adapter={adapter}
                zh={zh}
                busy={busy}
                standalone
                initialProposalId={focusedProposalId}
                onMutated={() => setRetry(v => v + 1)}
                onOpenEvalRun={(runId) => { setFocusedEvalRunId(runId); setTab('evals') }}
                onOpenTrace={(traceId) => { setFocusedTraceId(traceId); setTab('traces') }}
              />
              : overviewError
                ? <p role="alert" className="hw-alert">{overviewError}</p>
                : <p role="status" className="hw-meta-row">{zh ? '正在加载提炼提案…' : 'Loading proposals…'}</p>
          )}

          {tab === 'evals' && (
            overview
              ? <KanbanHarnessEvals
                overview={overview}
                zh={zh}
                initialRunId={focusedEvalRunId}
                onOpenProposal={(pid) => { setFocusedProposalId(pid); setTab('proposals') }}
              />
              : overviewError
                ? <p role="alert" className="hw-alert">{overviewError}</p>
                : <p role="status" className="hw-meta-row">{zh ? '正在加载沙箱验证记录…' : 'Loading sandbox evaluations…'}</p>
          )}

          {tab === 'guides' && (
            <>
              {guideError && <p role="alert" className="hw-alert">{guideError}</p>}
              {!guides && !guideError && <p role="status" className="hw-meta-row">{zh ? '正在读取规范章节…' : 'Loading guides…'}</p>}
              {guides && guides.length === 0 && (
                <div className="hw-empty">
                  <p>{zh ? '当前场景暂无规范章节。' : 'No guides in this scenario.'}</p>
                </div>
              )}
              {selectedGuide && (
                <div className="hw-split">
                  <nav className="hw-rail" aria-label={zh ? '规范目录' : 'Guide chapters'}>
                    <div className="hw-rail-header">
                      <span>{zh ? `规范章节 (${guides?.length || 0})` : `Chapters (${guides?.length || 0})`}</span>
                    </div>
                    {guides?.map(guide => (
                      <button
                        key={guide.slug}
                        type="button"
                        className="hw-list-item"
                        aria-current={selectedGuide.slug === guide.slug ? 'page' : undefined}
                        disabled={editing || busy}
                        onClick={() => { setSelectedSlug(guide.slug); setGuideError('') }}
                      >
                        <span className="hw-item-title">{guide.title}</span>
                        <div className="hw-meta-row">
                          <code className="hw-code-inline">{guide.slug}</code>
                          <span className="hw-pill neutral">{guide.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                          {guide.has_overlay && <span className="hw-pill accent">rev {guide.rev_no}</span>}
                        </div>
                      </button>
                    ))}
                  </nav>

                  <div className="hw-detail">
                    <section className="hw-card">
                      <div className="hw-card-head">
                        <div>
                          <h2 className="hw-hero-title">{selectedGuide.title}</h2>
                          <div className="hw-meta-row" style={{ marginTop: 6 }}>
                            <code className="hw-code-inline">{selectedGuide.slug}</code>
                            <span className="hw-pill neutral">{selectedGuide.scope === 'general' ? (zh ? '通用执行' : 'General') : 'Kanban'}</span>
                            <span className={`hw-pill ${selectedGuide.has_overlay ? 'accent' : 'neutral'}`}>
                              {selectedGuide.has_overlay ? (zh ? `个人覆盖 rev ${selectedGuide.rev_no}` : `Overlay rev ${selectedGuide.rev_no}`) : (zh ? `基线 rev ${selectedGuide.rev_no}` : `Source rev ${selectedGuide.rev_no}`)}
                            </span>
                            <span>{selectedGuide.updated_by}</span>
                          </div>
                        </div>
                        {!editing && (
                          <div className="hw-controls-group">
                            <button type="button" className="hw-btn sm" disabled={busy} onClick={() => setEditing(true)}>
                              {zh ? '编辑个人覆盖' : 'Edit overlay'}
                            </button>
                            {selectedGuide.has_overlay && (
                              <button type="button" className="hw-btn sm danger-subtle" disabled={busy} onClick={() => void saveGuide()}>
                                {zh ? '恢复基线' : 'Reset'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {selectedGuide.change_note && (
                        <div className="hw-callout">
                          <span className="hw-callout-label">{zh ? '最近变更说明' : 'Latest change note'}</span>
                          <p>{selectedGuide.change_note}</p>
                        </div>
                      )}

                      {editing ? (
                        <form className="hw-detail" onSubmit={(e) => { e.preventDefault(); void saveGuide(new FormData(e.currentTarget)) }}>
                          <label className="hw-field">
                            {zh ? '标题' : 'Title'}
                            <input className="hw-input" name="title" required defaultValue={selectedGuide.title} />
                          </label>
                          <label className="hw-field">
                            {zh ? '摘要' : 'Summary'}
                            <input className="hw-input" name="summary" defaultValue={selectedGuide.summary} />
                          </label>
                          <label className="hw-field">
                            {zh ? '个人补充规则（Markdown）' : 'Personal overlay (Markdown)'}
                            <textarea className="hw-textarea" name="body_md" defaultValue={selectedGuide.personal_md} />
                          </label>
                          <label className="hw-field">
                            {zh ? '变更说明' : 'Change note'}
                            <input className="hw-input" name="change_note" />
                          </label>
                          <div className="hw-controls-group">
                            <button className="hw-btn primary" type="submit" disabled={busy}>{zh ? '保存覆盖' : 'Save overlay'}</button>
                            <button className="hw-btn" type="button" disabled={busy} onClick={() => setEditing(false)}>{zh ? '取消' : 'Cancel'}</button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div className="hw-prose code-agent-transcript-assistant code-markdown-preview">
                            <MarkdownSurface>{selectedGuide.body_md}</MarkdownSurface>
                          </div>
                          <div className="hw-meta-row" style={{ paddingTop: 10, borderTop: '1px solid var(--kb-border)' }}>
                            <span>{zh ? '维护来源' : 'Source'}:</span>
                            <code className="hw-code-inline">{selectedGuide.source_path}</code>
                          </div>
                        </>
                      )}
                    </section>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
