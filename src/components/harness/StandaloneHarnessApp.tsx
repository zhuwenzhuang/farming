import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { kanbanGuide, kanbanGuides, type KanbanGuide, type KanbanGuideUpdate } from '../../../shared/kanban-guides'
import { harnessOverviewResponseSchema, harnessProposalSchema, type HarnessOverviewResponse } from '../../../shared/harness-loop'
import { sessionArchiveDetailResponse } from '../../../shared/session-archive'
import { KanbanWriteError, type KanbanDataAdapter } from '@/lib/kanban/adapter'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { KanbanHarnessDistillation, KanbanHarnessEvals } from '../kanban/KanbanHarnessEvolution'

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
type HarnessTab = 'guides' | 'distillation' | 'evals'
type HarnessTheme = 'light' | 'dark' | 'paper'

export interface StandaloneHarnessAppProps {
  apiBase?: string
  zh?: boolean
  initialScenario?: string
  appTitle?: string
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
  appTitle = 'Harness Evolution',
}: StandaloneHarnessAppProps) {
  const [scenarios, setScenarios] = useState<StandaloneHarnessScenario[]>([])
  const [viewerName, setViewerName] = useState('')
  const [scenario, setScenario] = useState(initialScenario)
  const [scenarioError, setScenarioError] = useState('')
  const [tab, setTab] = useState<HarnessTab>('distillation')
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
  const [retry, setRetry] = useState(0)
  const [showCliHelp, setShowCliHelp] = useState(false)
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

  return (
    <div className="kb-standalone-shell farming-theme-host kanban-surface" data-appearance={theme} data-testid="standalone-harness-app">
      <header className="kb-standalone-header">
        <div className="kb-standalone-brand">
          <div className="kb-standalone-title-row">
            <h1>{appTitle}</h1>
            {viewerName && (
              <span className="kb-badge kb-prio-low" data-testid="harness-viewer-badge">
                {zh ? `当前身份 · ${viewerName}` : `Viewer · ${viewerName}`}
              </span>
            )}
          </div>
          {activeScenarioMeta?.description && (
            <p className="kb-contribution-meta">{activeScenarioMeta.description}</p>
          )}
        </div>
        <div className="kb-standalone-controls">
          <button
            type="button"
            className={showCliHelp ? 'kb-btn sm is-active' : 'kb-btn sm'}
            onClick={() => setShowCliHelp(v => !v)}
          >
            {zh ? '上传 Trace CLI' : 'Upload CLI'}
          </button>
          <div className="kb-standalone-themes" role="group" aria-label={zh ? '主题切换' : 'Theme'}>
            {(['paper', 'light', 'dark'] as const).map(item => (
              <button
                key={item}
                type="button"
                className={theme === item ? 'kb-btn sm is-active' : 'kb-btn sm'}
                onClick={() => setTheme(item)}
              >
                {item === 'paper' ? 'Paper' : item === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <nav className="kb-standalone-scenarios" aria-label={zh ? '场景切换' : 'Scenarios'}>
        {scenarios.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`scenario-tab-${item.id}`}
            className={activeScenario === item.id ? 'kb-btn sm is-active' : 'kb-btn sm'}
            onClick={() => {
              setScenario(item.id)
              const url = new URL(window.location.href)
              url.searchParams.set('scenario', item.id)
              window.history.replaceState(null, '', url.toString())
            }}
          >
            <span>{item.label}</span>
            <span className="kb-standalone-count" aria-hidden="true">
              {item.counts.traces}T · {item.counts.proposals}P
            </span>
          </button>
        ))}
      </nav>

      {scenarioError && <p role="alert">{scenarioError}</p>}

      {showCliHelp && (
        <section className="kb-harness-panel kb-standalone-cli-box">
          <p className="kb-contribution-meta">
            {zh
              ? '私密上传本机 Session Trace（仅本人可见，SHA-256 增量去重，不覆盖原始文件）：'
              : 'Upload a local session trace privately (visible only to your account, SHA-256 deduplicated):'}
          </p>
          <pre className="kb-standalone-code">{`farming session archive push --file <transcript.jsonl> \\
  --provider agy --scenario ${activeScenario} --visibility private \\
  --to ${window.location.origin} --token "$ODPS_ADA_TOKEN"`}</pre>
        </section>
      )}

      <div className="kb-harness-tabs" role="tablist" aria-label={zh ? 'Harness 视图' : 'Harness views'}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'distillation'}
          className={tab === 'distillation' ? 'kb-btn sm is-active' : 'kb-btn sm'}
          disabled={editing || busy}
          onClick={() => setTab('distillation')}
        >
          {zh ? 'Trace 与提炼' : 'Traces & Distillation'}{overview ? ` (${overview.archiveStats.total} / ${overview.proposals.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'guides'}
          className={tab === 'guides' ? 'kb-btn sm is-active' : 'kb-btn sm'}
          disabled={editing || busy}
          onClick={() => setTab('guides')}
        >
          {zh ? '规范章节' : 'Guides'}{guides ? ` (${guides.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'evals'}
          className={tab === 'evals' ? 'kb-btn sm is-active' : 'kb-btn sm'}
          disabled={editing || busy}
          onClick={() => setTab('evals')}
        >
          {zh ? '沙箱验证' : 'Sandbox evals'}{overview ? ` (${overview.evalRuns.length})` : ''}
        </button>
      </div>

      <main className="kb-standalone-main">
        {tab === 'distillation' && (
          overview
            ? <KanbanHarnessDistillation
              overview={overview}
              adapter={adapter}
              zh={zh}
              busy={busy}
              onMutated={() => setRetry(v => v + 1)}
              onOpenEvalRun={(runId) => { setFocusedEvalRunId(runId); setTab('evals') }}
            />
            : overviewError
              ? <p role="alert">{overviewError}</p>
              : <p role="status">{zh ? '正在读取 Trace 与提炼记录…' : 'Loading distillation overview…'}</p>
        )}

        {tab === 'guides' && (
          <>
            {guideError && <p role="alert">{guideError}</p>}
            {!guides && !guideError && <p role="status">{zh ? '正在读取规范章节…' : 'Loading guides…'}</p>}
            {guides && guides.length === 0 && <p>{zh ? '当前场景暂无规范章节。' : 'No guides in this scenario.'}</p>}
            {selectedGuide && (
              <div className="kanban-guide-layout">
                <nav aria-label={zh ? '规范目录' : 'Guide chapters'}>
                  {guides?.map(guide => (
                    <button
                      key={guide.slug}
                      type="button"
                      className="kb-agent-row kb-harness-list-item"
                      aria-current={selectedGuide.slug === guide.slug ? 'page' : undefined}
                      disabled={editing || busy}
                      onClick={() => { setSelectedSlug(guide.slug); setGuideError('') }}
                    >
                      <span className="kb-harness-item-title">{guide.title}</span>
                      <span className="kb-harness-item-meta" aria-hidden="true">
                        <span className="kb-badge kb-prio-low">{guide.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                        {guide.has_overlay && <span className="kb-badge kb-stage-pill st-verify">rev {guide.rev_no}</span>}
                      </span>
                    </button>
                  ))}
                </nav>
                <div className="kanban-guide-content">
                  <h3>{selectedGuide.title}</h3>
                  <p className="kb-contribution-meta">
                    {selectedGuide.owner} · {selectedGuide.scope === 'general' ? (zh ? '通用执行' : 'General') : 'Kanban'} · rev {selectedGuide.rev_no} · {selectedGuide.has_overlay ? (zh ? '个人覆盖' : 'Overlay') : (zh ? '基线来源' : 'Source')} · {selectedGuide.updated_by}
                  </p>
                  {selectedGuide.change_note && (
                    <p className="kb-contribution-meta">{zh ? '最近变更说明' : 'Change note'}: {selectedGuide.change_note}</p>
                  )}
                  {editing ? (
                    <form className="kanban-form" onSubmit={(e) => { e.preventDefault(); void saveGuide(new FormData(e.currentTarget)) }}>
                      <fieldset className="kanban-form" disabled={busy}>
                        <label className="kb-field">{zh ? '标题' : 'Title'}<input className="kb-input" name="title" required defaultValue={selectedGuide.title} /></label>
                        <label className="kb-field">{zh ? '摘要' : 'Summary'}<input className="kb-input" name="summary" defaultValue={selectedGuide.summary} /></label>
                        <label className="kb-field">{zh ? '个人补充规则（Markdown）' : 'Personal overlay (Markdown)'}<textarea className="kb-textarea tall" name="body_md" defaultValue={selectedGuide.personal_md} /></label>
                        <label className="kb-field">{zh ? '变更说明' : 'Change note'}<input className="kb-input" name="change_note" /></label>
                        <div className="kanban-action-row">
                          <button className="kb-btn primary" type="submit">{zh ? '保存覆盖' : 'Save overlay'}</button>
                          <button className="kb-btn" type="button" onClick={() => setEditing(false)}>{zh ? '取消' : 'Cancel'}</button>
                        </div>
                      </fieldset>
                    </form>
                  ) : (
                    <>
                      <div className="code-agent-transcript-assistant code-markdown-preview">
                        <MarkdownSurface>{selectedGuide.body_md}</MarkdownSurface>
                      </div>
                      <div className="kanban-action-row">
                        <button className="kb-btn" disabled={busy} onClick={() => setEditing(true)}>
                          {zh ? '编辑个人覆盖' : 'Edit overlay'}
                        </button>
                        {selectedGuide.has_overlay && (
                          <button className="kb-btn" disabled={busy} onClick={() => void saveGuide()}>
                            {zh ? '恢复基线版本' : 'Reset to source'}
                          </button>
                        )}
                      </div>
                      <p className="kb-contribution-meta">{zh ? '维护来源' : 'Source'}: {selectedGuide.source_path}</p>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'evals' && (
          overview
            ? <KanbanHarnessEvals overview={overview} zh={zh} initialRunId={focusedEvalRunId} />
            : overviewError
              ? <p role="alert">{overviewError}</p>
              : <p role="status">{zh ? '正在读取沙箱验证记录…' : 'Loading sandbox evaluations…'}</p>
        )}
      </main>
    </div>
  )
}
