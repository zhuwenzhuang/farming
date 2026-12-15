import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { kanbanGuide, kanbanGuides, type KanbanGuide, type KanbanGuideUpdate } from '../../../shared/kanban-guides'
import { harnessOverviewResponseSchema, harnessProposalSchema, type HarnessOverviewResponse } from '../../../shared/harness-loop'
import { sessionArchiveDetailResponse, sessionArchiveListResponse, sessionArchiveRecord } from '../../../shared/session-archive'
import {
  KanbanWriteError,
  type ArchiveListQueryParams,
  type ArchiveUpdatePatch,
  type HarnessFileContent,
  type HarnessFileEntry,
  type KanbanDataAdapter,
} from '@/lib/kanban/adapter'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { HarnessTracesView, KanbanHarnessDistillation, KanbanHarnessEvals } from '../kanban/KanbanHarnessEvolution'
import {
  buildHarnessUrl,
  buildTraceShareUrl,
  parseHarnessUrlState,
  type HarnessStageTab,
  type HarnessUrlState,
} from './harness-url'
import '../../styles/harness-workbench.css'

const scenarioEntrySchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().default(''),
  guideLayout: z.string().default('kanban'),
  counts: z.object({
    guides: z.number().int().nonnegative(),
    traces: z.number().int().nonnegative(),
    humanTraces: z.number().int().nonnegative().optional(),
    autonomousTraces: z.number().int().nonnegative().optional(),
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

const harnessFilesResponseSchema = z.object({
  scenario: z.string(),
  files: z.array(z.object({
    path: z.string(),
    name: z.string(),
    dir: z.string(),
    size: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })),
})

const harnessFileContentSchema = z.object({
  scenario: z.string(),
  path: z.string(),
  size: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  content: z.string(),
})

export type StandaloneHarnessScenario = z.output<typeof scenarioEntrySchema>
type HarnessTheme = 'light' | 'dark' | 'paper'

export interface StandaloneHarnessAppProps {
  apiBase?: string
  zh?: boolean
  initialScenario?: string
  appTitle?: string
  homeHref?: string
}

function fmtFileBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function createStandaloneHarnessAdapter(apiBase: string, scenario: string): KanbanDataAdapter {
  const base = apiBase.replace(/\/+$/, '')
  const scenarioQs = scenario && scenario !== 'all' ? `scenario=${encodeURIComponent(scenario)}` : 'scenario=all'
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
    async archiveList(query: ArchiveListQueryParams, signal: AbortSignal) {
      const params = new URLSearchParams()
      if (query.scenario && query.scenario !== 'all') params.set('scenario', query.scenario)
      if (query.participation && query.participation !== 'all') params.set('participation', query.participation)
      if (query.provider && query.provider !== 'all') params.set('provider', query.provider)
      if (query.visibility && query.visibility !== 'all') params.set('visibility', query.visibility)
      if (query.curated) params.set('curated', '1')
      if (query.uncurated) params.set('uncurated', '1')
      if (query.tags?.length) params.set('tags', query.tags.join(','))
      if (query.q?.trim()) params.set('q', query.q.trim())
      if (query.sort) params.set('sort', query.sort)
      if (query.offset !== undefined) params.set('offset', String(query.offset))
      if (query.limit !== undefined) params.set('limit', String(query.limit))
      const qs = params.toString()
      return sessionArchiveListResponse.parse(await readJson(`/api/session-archives${qs ? `?${qs}` : ''}`, signal))
    },
    async archiveDetail(archiveId: string, signal: AbortSignal) {
      return sessionArchiveDetailResponse.parse(await readJson(`/api/session-archives/${encodeURIComponent(archiveId)}`, signal))
    },
    archiveRawFileUrl(archiveId: string, role: string) {
      return `${base}/api/session-archives/${encodeURIComponent(archiveId)}/files/${encodeURIComponent(role)}`
    },
    async updateArchive(archiveId: string, patch: ArchiveUpdatePatch) {
      const response = await fetch(`${base}/api/session-archives/${encodeURIComponent(archiveId)}/curation`, {
        method: 'PATCH',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(patch),
      })
      const data: unknown = await response.json().catch(() => null)
      if (!response.ok) {
        const err = z.object({ error: z.string().optional() }).safeParse(data)
        throw new KanbanWriteError(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
      }
      return z.object({ archive: sessionArchiveRecord }).parse(data).archive
    },
    async deleteArchive(archiveId: string) {
      const response = await fetch(`${base}/api/session-archives/${encodeURIComponent(archiveId)}`, {
        method: 'DELETE',
        cache: 'no-store',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null)
        const err = z.object({ error: z.string().optional() }).safeParse(data)
        throw new KanbanWriteError(err.success && err.data.error ? err.data.error : `HTTP ${response.status}`)
      }
    },
    async harnessFiles(signal: AbortSignal) {
      return harnessFilesResponseSchema.parse(await readJson(`/api/harness/files?${scenarioQs}`, signal))
    },
    async harnessFileContent(filePath: string, signal: AbortSignal) {
      const qs = `${scenarioQs}&path=${encodeURIComponent(filePath)}`
      return harnessFileContentSchema.parse(await readJson(`/api/harness/files/content?${qs}`, signal))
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

function HarnessFilesBrowser({
  apiBase,
  scenarioId,
  scenarios,
  onSelectScenario,
  zh,
}: {
  apiBase: string
  scenarioId: string
  scenarios: StandaloneHarnessScenario[]
  onSelectScenario: (id: string) => void
  zh: boolean
}) {
  const effectiveScenario = scenarioId === 'all' ? (scenarios[0]?.id || 'general') : scenarioId
  const fileAdapter = useMemo(() => createStandaloneHarnessAdapter(apiBase, effectiveScenario), [apiBase, effectiveScenario])
  const [files, setFiles] = useState<HarnessFileEntry[] | null>(null)
  const [fallbackGuides, setFallbackGuides] = useState<KanbanGuide[] | null>(null)
  const [selectedPath, setSelectedPath] = useState('')
  const [fileContent, setFileContent] = useState<HarnessFileContent | null>(null)
  const [listError, setListError] = useState('')
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState('')
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered')
  const [fileFilter, setFileFilter] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setFiles(null)
    setFallbackGuides(null)
    setSelectedPath('')
    setFileContent(null)
    setListError('')
    fileAdapter.harnessFiles?.(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => {
        if (controller.signal.aborted) return
        setFiles(res.files)
        setSelectedPath(res.files[0]?.path || '')
      })
      .catch(async () => {
        // Graceful fallback if connected server does not expose /api/harness/files yet
        try {
          const g = await fileAdapter.guides?.(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
          if (!controller.signal.aborted && g) {
            setFallbackGuides(g.guides)
            setSelectedPath(g.guides[0]?.source_path || g.guides[0]?.slug || '')
          }
        } catch (err) {
          if (!controller.signal.aborted) setListError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => controller.abort()
  }, [fileAdapter])

  useEffect(() => {
    if (!files || !selectedPath) {
      setFileContent(null)
      setContentError('')
      return
    }
    const controller = new AbortController()
    setContentLoading(true)
    setContentError('')
    fileAdapter.harnessFileContent?.(selectedPath, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => { if (!controller.signal.aborted) setFileContent(res) })
      .catch((err) => { if (!controller.signal.aborted) setContentError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!controller.signal.aborted) setContentLoading(false) })
    return () => controller.abort()
  }, [fileAdapter, files, selectedPath])

  const filteredFiles = useMemo(() => {
    if (!files) return []
    const q = fileFilter.trim().toLowerCase()
    if (!q) return files
    return files.filter(f => f.path.toLowerCase().includes(q))
  }, [files, fileFilter])

  const filteredGuides = useMemo(() => {
    if (!fallbackGuides) return []
    const q = fileFilter.trim().toLowerCase()
    if (!q) return fallbackGuides
    return fallbackGuides.filter(g => (g.source_path || g.slug).toLowerCase().includes(q) || g.title.toLowerCase().includes(q))
  }, [fallbackGuides, fileFilter])

  const activeGuide = fallbackGuides?.find(g => (g.source_path || g.slug) === selectedPath) || fallbackGuides?.[0]
  const isMarkdown = selectedPath.toLowerCase().endsWith('.md') || Boolean(fallbackGuides)

  return (
    <div className="kb-harness-stack">
      <div className="hw-toolbar">
        {scenarioId === 'all' && scenarios.length > 0 && (
          <div className="hw-seg" role="group" aria-label={zh ? '选择查看哪个场景的文件' : 'Choose scenario files'}>
            {scenarios.map(s => (
              <button
                key={s.id}
                type="button"
                aria-pressed={effectiveScenario === s.id}
                className={`hw-seg-btn ${effectiveScenario === s.id ? 'is-active' : ''}`}
                onClick={() => onSelectScenario(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
        <div className="hw-search">
          <input
            type="search"
            className="hw-input"
            value={fileFilter}
            onChange={e => setFileFilter(e.target.value)}
            placeholder={zh ? '按文件路径过滤…' : 'Filter by file path…'}
          />
        </div>
      </div>

      {listError && <p role="alert" className="hw-alert">{listError}</p>}

      {!files && !fallbackGuides && !listError && (
        <p role="status" className="hw-meta-row">{zh ? '正在加载 Harness 文件列表…' : 'Loading Harness files…'}</p>
      )}

      {files && files.length === 0 && (
        <div className="hw-empty">
          <p>{zh ? '当前场景目录下没有可查看的 Harness 文件。' : 'No Harness files found in this scenario.'}</p>
        </div>
      )}

      {(files && files.length > 0) && (
        <div className="hw-split">
          <nav className="hw-rail" aria-label={zh ? 'Harness 文件列表' : 'Harness files'}>
            <div className="hw-rail-header">
              <span>{zh ? `文件列表 (${filteredFiles.length})` : `Files (${filteredFiles.length})`}</span>
            </div>
            {filteredFiles.map(file => (
              <button
                key={file.path}
                type="button"
                className="hw-list-item dense"
                aria-current={selectedPath === file.path ? 'page' : undefined}
                onClick={() => setSelectedPath(file.path)}
              >
                <span className="hw-item-title">{file.name}</span>
                <div className="hw-meta-row">
                  <span className="hw-file-dir">{file.path}</span>
                  <span>· {fmtFileBytes(file.size)}</span>
                </div>
              </button>
            ))}
          </nav>

          <div className="hw-detail">
            <section className="hw-card">
              <div className="hw-card-head">
                <div className="hw-meta-row">
                  <code className="hw-code-inline">{selectedPath}</code>
                  {fileContent && <span>{fmtFileBytes(fileContent.size)}</span>}
                </div>
                {isMarkdown && (
                  <div className="hw-seg" role="group" aria-label={zh ? '查看方式' : 'View mode'}>
                    <button
                      type="button"
                      aria-pressed={viewMode === 'rendered'}
                      className={`hw-seg-btn ${viewMode === 'rendered' ? 'is-active' : ''}`}
                      onClick={() => setViewMode('rendered')}
                    >
                      {zh ? '渲染' : 'Rendered'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === 'raw'}
                      className={`hw-seg-btn ${viewMode === 'raw' ? 'is-active' : ''}`}
                      onClick={() => setViewMode('raw')}
                    >
                      {zh ? '原文' : 'Raw'}
                    </button>
                  </div>
                )}
              </div>

              {contentLoading && <p role="status" className="hw-meta-row">{zh ? '正在读取文件…' : 'Loading file…'}</p>}
              {contentError && <p role="alert" className="hw-alert">{contentError}</p>}
              {!contentLoading && fileContent && (
                isMarkdown && viewMode === 'rendered' ? (
                  <div className="hw-prose code-agent-transcript-assistant code-markdown-preview">
                    <MarkdownSurface>{fileContent.content}</MarkdownSurface>
                  </div>
                ) : (
                  <pre className="hw-code-block">{fileContent.content}</pre>
                )
              )}
            </section>
          </div>
        </div>
      )}

      {!files && fallbackGuides && (
        <div className="hw-split">
          <nav className="hw-rail" aria-label={zh ? 'Harness 文件列表' : 'Harness files'}>
            <div className="hw-rail-header">
              <span>{zh ? `文件列表 (${filteredGuides.length})` : `Files (${filteredGuides.length})`}</span>
            </div>
            {filteredGuides.map(guide => {
              const key = guide.source_path || guide.slug
              return (
                <button
                  key={key}
                  type="button"
                  className="hw-list-item dense"
                  aria-current={selectedPath === key ? 'page' : undefined}
                  onClick={() => setSelectedPath(key)}
                >
                  <span className="hw-item-title">{guide.source_path ? guide.source_path.split('/').pop() : guide.slug}</span>
                  <div className="hw-meta-row">
                    <span className="hw-file-dir">{guide.source_path || guide.slug}</span>
                    {guide.has_overlay && <span className="hw-pill accent">rev {guide.rev_no}</span>}
                  </div>
                </button>
              )
            })}
          </nav>

          <div className="hw-detail">
            {activeGuide && (
              <section className="hw-card">
                <div className="hw-card-head">
                  <div className="hw-meta-row">
                    <code className="hw-code-inline">{activeGuide.source_path || activeGuide.slug}</code>
                    <span>{activeGuide.title}</span>
                  </div>
                  <div className="hw-seg" role="group" aria-label={zh ? '查看方式' : 'View mode'}>
                    <button
                      type="button"
                      aria-pressed={viewMode === 'rendered'}
                      className={`hw-seg-btn ${viewMode === 'rendered' ? 'is-active' : ''}`}
                      onClick={() => setViewMode('rendered')}
                    >
                      {zh ? '渲染' : 'Rendered'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === 'raw'}
                      className={`hw-seg-btn ${viewMode === 'raw' ? 'is-active' : ''}`}
                      onClick={() => setViewMode('raw')}
                    >
                      {zh ? '原文' : 'Raw'}
                    </button>
                  </div>
                </div>
                {viewMode === 'rendered' ? (
                  <div className="hw-prose code-agent-transcript-assistant code-markdown-preview">
                    <MarkdownSurface>{activeGuide.body_md}</MarkdownSurface>
                  </div>
                ) : (
                  <pre className="hw-code-block">{activeGuide.body_md}</pre>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function StandaloneHarnessApp({
  apiBase = '',
  zh = true,
  initialScenario = '',
  appTitle = 'Ada Harness',
  homeHref = '/',
}: StandaloneHarnessAppProps) {
  const initialUrlState = useMemo(() => {
    try {
      return parseHarnessUrlState(window.location.search, initialScenario)
    } catch {
      return parseHarnessUrlState('', initialScenario)
    }
  }, [initialScenario])
  const [scenarios, setScenarios] = useState<StandaloneHarnessScenario[]>([])
  const [viewerName, setViewerName] = useState('')
  const [scenario, setScenario] = useState(initialUrlState.scenario)
  const [scenarioError, setScenarioError] = useState('')
  const [tab, setTab] = useState<HarnessStageTab>(initialUrlState.tab)
  const [theme, setTheme] = useState<HarnessTheme>(() => {
    try {
      const saved = window.localStorage.getItem('ada-harness-theme')
      if (saved === 'light' || saved === 'dark' || saved === 'paper') return saved
    } catch { /* ignore */ }
    return 'paper'
  })
  const [overview, setOverview] = useState<HarnessOverviewResponse>()
  const [overviewError, setOverviewError] = useState('')
  const [focusedEvalRunId, setFocusedEvalRunId] = useState(initialUrlState.evalRunId)
  const [focusedTraceId, setFocusedTraceId] = useState(initialUrlState.traceId)
  const [focusedProposalId, setFocusedProposalId] = useState(initialUrlState.proposalId)
  const [retry, setRetry] = useState(0)
  const [showCliHelp, setShowCliHelp] = useState(false)
  const [copiedCli, setCopiedCli] = useState(false)

  useEffect(() => {
    const onPopState = () => {
      try {
        const next = parseHarnessUrlState(window.location.search, initialScenario)
        setScenario(next.scenario)
        setTab(next.tab)
        setFocusedTraceId(next.traceId)
        setFocusedProposalId(next.proposalId)
        setFocusedEvalRunId(next.evalRunId)
      } catch { /* ignore */ }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [initialScenario])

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
          if (current === 'all') return 'all'
          if (current && data.scenarios.some(s => s.id === current)) return current
          return 'all'
        })
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setScenarioError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => controller.abort()
  }, [apiBase, retry])

  const activeScenario = scenario || 'all'
  const activeScenarioMeta = activeScenario === 'all' ? undefined : scenarios.find(s => s.id === activeScenario)
  const adapter = useMemo(() => createStandaloneHarnessAdapter(apiBase, activeScenario), [apiBase, activeScenario])

  useEffect(() => {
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

  const totalAllTraces = useMemo(
    () => scenarios.reduce((sum, s) => sum + (s.counts.humanTraces ?? s.counts.traces), 0),
    [scenarios],
  )
  const totalAllProposals = useMemo(
    () => scenarios.reduce((sum, s) => sum + s.counts.proposals, 0),
    [scenarios],
  )
  const totalAllEvalRuns = useMemo(
    () => scenarios.reduce((sum, s) => sum + s.counts.evalRuns, 0),
    [scenarios],
  )

  const cliScenario = activeScenario === 'all' ? (scenarios[0]?.id || 'general') : activeScenario
  const cliSnippet = `farming session archive push --file <transcript.jsonl> \\
  --provider agy --scenario ${cliScenario} --visibility private \\
  --to ${window.location.origin} --token "$ODPS_ADA_TOKEN"`

  async function copyCliSnippet() {
    try {
      await navigator.clipboard.writeText(cliSnippet)
      setCopiedCli(true)
      window.setTimeout(() => setCopiedCli(false), 1800)
    } catch { /* ignore */ }
  }

  function syncUrl(patch: Partial<HarnessUrlState>) {
    const next: HarnessUrlState = {
      scenario: patch.scenario ?? activeScenario,
      tab: patch.tab ?? tab,
      traceId: patch.traceId ?? focusedTraceId,
      proposalId: patch.proposalId ?? focusedProposalId,
      evalRunId: patch.evalRunId ?? focusedEvalRunId,
    }
    try {
      const nextHref = buildHarnessUrl(window.location.href, next)
      if (nextHref !== window.location.href) {
        window.history.replaceState(null, '', nextHref)
      }
    } catch { /* ignore */ }
  }

  function switchScenario(id: string) {
    setScenario(id)
    setFocusedProposalId('')
    setFocusedTraceId('')
    setFocusedEvalRunId('')
    syncUrl({ scenario: id, tab, traceId: '', proposalId: '', evalRunId: '' })
  }

  function switchTab(nextTab: HarnessStageTab) {
    setTab(nextTab)
    syncUrl({ tab: nextTab })
  }

  function handleSelectTrace(traceId: string) {
    setFocusedTraceId(traceId)
    syncUrl({ tab: 'traces', traceId })
  }

  function handleOpenTrace(traceId: string) {
    setFocusedTraceId(traceId)
    setTab('traces')
    syncUrl({ tab: 'traces', traceId })
  }

  function handleOpenProposal(proposalId: string) {
    setFocusedProposalId(proposalId)
    setTab('proposals')
    syncUrl({ tab: 'proposals', proposalId })
  }

  function handleOpenEvalRun(runId: string) {
    setFocusedEvalRunId(runId)
    setTab('evals')
    syncUrl({ tab: 'evals', evalRunId: runId })
  }

  const stages: Array<{ id: HarnessStageTab; step: string; label: string; count?: number }> = [
    {
      id: 'traces',
      step: '1',
      label: zh ? '会话轨迹' : 'Traces',
      count: activeScenario === 'all'
        ? (overview?.archiveStats.humanCount ?? overview?.archiveStats.total ?? totalAllTraces)
        : (overview?.archiveStats.humanCount ?? overview?.archiveStats.total ?? activeScenarioMeta?.counts.humanTraces ?? activeScenarioMeta?.counts.traces),
    },
    {
      id: 'proposals',
      step: '2',
      label: zh ? '提炼提案' : 'Proposals',
      count: activeScenario === 'all' ? (overview?.proposals.length ?? totalAllProposals) : (overview?.proposals.length ?? activeScenarioMeta?.counts.proposals),
    },
    {
      id: 'evals',
      step: '3',
      label: zh ? '沙箱验证' : 'Sandbox Evals',
      count: activeScenario === 'all' ? (overview?.evalRuns.length ?? totalAllEvalRuns) : (overview?.evalRuns.length ?? activeScenarioMeta?.counts.evalRuns),
    },
    {
      id: 'files',
      step: '4',
      label: zh ? 'Harness 文件' : 'Harness Files',
      count: activeScenarioMeta?.counts.guides,
    },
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
              <button
                type="button"
                data-testid="scenario-tab-all"
                aria-pressed={activeScenario === 'all'}
                className={`hw-seg-btn ${activeScenario === 'all' ? 'is-active' : ''}`}
                onClick={() => switchScenario('all')}
              >
                <span>{zh ? '全部' : 'All'}</span>
                {totalAllTraces > 0 && <span className="hw-seg-count">{totalAllTraces}</span>}
              </button>
              {scenarios.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`scenario-tab-${item.id}`}
                  aria-pressed={activeScenario === item.id}
                  className={`hw-seg-btn ${activeScenario === item.id ? 'is-active' : ''}`}
                  onClick={() => switchScenario(item.id)}
                >
                  <span>{item.label}</span>
                  {(item.counts.traces > 0 || item.counts.proposals > 0) && (
                    <span
                      className="hw-seg-count"
                      title={
                        item.counts.humanTraces !== undefined && item.counts.autonomousTraces !== undefined
                          ? (zh
                            ? `人直接参与 ${item.counts.humanTraces} · 人未直接参与 ${item.counts.autonomousTraces} · 提案 ${item.counts.proposals}`
                            : `${item.counts.humanTraces} human · ${item.counts.autonomousTraces} autonomous · ${item.counts.proposals} proposals`)
                          : (zh
                            ? `${item.counts.traces} 条轨迹 · ${item.counts.proposals} 条提案`
                            : `${item.counts.traces} traces · ${item.counts.proposals} proposals`)
                      }
                    >
                      {item.counts.humanTraces ?? item.counts.traces}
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
                  onClick={() => switchTab(st.id)}
                >
                  <span className="hw-stage-num" aria-hidden="true">{st.step}</span>
                  <span>{st.label}</span>
                  {st.count !== undefined && <span className="hw-stage-count">{st.count}</span>}
                </button>
                {idx < stages.length - 1 && <span className="hw-stage-arrow" aria-hidden="true">→</span>}
              </span>
            ))}
          </div>

          <p className="hw-scenario-desc">
            {activeScenarioMeta?.description || (zh ? '跨场景全量 Trace 管理、Harness 提炼与沙箱验证工作台' : 'Cross-scenario trace management, Harness distillation, and sandbox verification')}
          </p>
        </div>

        {scenarioError && <p role="alert" className="hw-alert">{scenarioError}</p>}

        {showCliHelp && (
          <section className="hw-cli-panel">
            <div className="hw-cli-head">
              <span className="hw-meta-row">
                {zh
                  ? `私密上传本机 Session 到「${activeScenarioMeta?.label || cliScenario}」（仅本人可见，SHA-256 增量去重）`
                  : `Upload a local session privately to "${activeScenarioMeta?.label || cliScenario}" (owner-only, SHA-256 deduplicated)`}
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
            <HarnessTracesView
              overview={overview}
              adapter={adapter}
              zh={zh}
              scenario={activeScenario}
              scenarios={scenarios.map(s => ({ id: s.id, label: s.label }))}
              initialTraceId={focusedTraceId}
              onSelectTrace={handleSelectTrace}
              buildTraceUrl={(traceId, traceScenario) => {
                const effectiveScenario = activeScenario !== 'all' ? activeScenario : (traceScenario || 'all')
                return buildTraceShareUrl(window.location.href, traceId, effectiveScenario)
              }}
              onMutated={() => setRetry(v => v + 1)}
              onOpenProposal={handleOpenProposal}
            />
          )}

          {tab === 'proposals' && (
            overview
              ? <KanbanHarnessDistillation
                overview={overview}
                adapter={adapter}
                zh={zh}
                busy={false}
                standalone
                initialProposalId={focusedProposalId}
                onMutated={() => setRetry(v => v + 1)}
                onOpenEvalRun={handleOpenEvalRun}
                onOpenTrace={handleOpenTrace}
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
                onOpenProposal={handleOpenProposal}
              />
              : overviewError
                ? <p role="alert" className="hw-alert">{overviewError}</p>
                : <p role="status" className="hw-meta-row">{zh ? '正在加载沙箱验证记录…' : 'Loading sandbox evaluations…'}</p>
          )}

          {tab === 'files' && (
            <HarnessFilesBrowser
              apiBase={apiBase}
              scenarioId={activeScenario}
              scenarios={scenarios}
              onSelectScenario={switchScenario}
              zh={zh}
            />
          )}
        </main>
      </div>
    </div>
  )
}
