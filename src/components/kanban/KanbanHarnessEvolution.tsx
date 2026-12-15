import { useEffect, useMemo, useRef, useState } from 'react'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import {
  buildLineDiff,
  type HarnessOverviewResponse,
  type HarnessProposal,
  type SandboxEvalRun,
} from '../../../shared/harness-loop'
import {
  archiveParticipationOf,
  isArchiveCurated,
  type ArchiveParticipation,
  type SessionArchiveDetailResponse,
  type SessionArchiveListResponse,
  type SessionArchiveSort,
} from '../../../shared/session-archive'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import '../../styles/harness-workbench.css'

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function fmtSignedDuration(ms: number): string {
  const sign = ms > 0 ? '+' : ms < 0 ? '-' : ''
  const abs = Math.abs(ms)
  if (abs < 1000) return `${sign}${abs}ms`
  return `${sign}${(abs / 1000).toFixed(1)}s`
}

function fmtSignedInt(val: number): string {
  return `${val > 0 ? '+' : ''}${val.toLocaleString()}`
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function fmtPct(rate: number): string {
  return `${Math.round(rate * 100)}%`
}

function proposalStatusPill(status: HarnessProposal['status'], zh: boolean): { tone: string; text: string } {
  if (status === 'applied') return { tone: 'ok', text: zh ? '已应用' : 'Applied' }
  if (status === 'verified') return { tone: 'accent', text: zh ? '沙箱已验证' : 'Verified' }
  if (status === 'rejected') return { tone: 'err', text: zh ? '已拒绝' : 'Rejected' }
  return { tone: 'neutral', text: zh ? '待审阅' : 'Draft' }
}

function verdictPill(verdict: NonNullable<SandboxEvalRun['delta']>['verdict'], zh: boolean): { tone: string; text: string } {
  if (verdict === 'improved') return { tone: 'ok', text: zh ? '效果提升' : 'Improved' }
  if (verdict === 'regressed') return { tone: 'err', text: zh ? '效果退化' : 'Regressed' }
  if (verdict === 'inconclusive') return { tone: 'warn', text: zh ? '未决 / 异常' : 'Inconclusive' }
  return { tone: 'neutral', text: zh ? '持平' : 'Neutral' }
}

interface NumberedDiffLine {
  kind: 'same' | 'add' | 'del'
  text: string
  oldLn: number | null
  newLn: number | null
}

type DiffRenderBlock =
  | { type: 'line'; line: NumberedDiffLine; key: string }
  | { type: 'fold'; hiddenCount: number; key: string }

function computeNumberedDiff(baseBodyMd: string, proposedBodyMd: string): {
  lines: NumberedDiffLine[]
  added: number
  removed: number
} {
  const raw = buildLineDiff(baseBodyMd, proposedBodyMd)
  let oldLn = 0
  let newLn = 0
  let added = 0
  let removed = 0
  const lines: NumberedDiffLine[] = raw.map((entry) => {
    if (entry.kind === 'add') {
      newLn += 1
      added += 1
      return { kind: 'add', text: entry.text, oldLn: null, newLn }
    }
    if (entry.kind === 'del') {
      oldLn += 1
      removed += 1
      return { kind: 'del', text: entry.text, oldLn, newLn: null }
    }
    oldLn += 1
    newLn += 1
    return { kind: 'same', text: entry.text, oldLn, newLn }
  })
  return { lines, added, removed }
}

function buildHunkBlocks(lines: NumberedDiffLine[], context = 3): DiffRenderBlock[] {
  const changedIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    const entry = lines[i]
    if (entry && entry.kind !== 'same') changedIndices.push(i)
  }
  if (changedIndices.length === 0) {
    return lines.map((line, idx) => ({ type: 'line', line, key: `l-${idx}` }))
  }
  const keep = new Array<boolean>(lines.length).fill(false)
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - context)
    const end = Math.min(lines.length - 1, idx + context)
    for (let j = start; j <= end; j++) keep[j] = true
  }

  const blocks: DiffRenderBlock[] = []
  let i = 0
  while (i < lines.length) {
    if (keep[i]) {
      const entry = lines[i]
      if (entry) blocks.push({ type: 'line', line: entry, key: `l-${i}` })
      i += 1
    } else {
      const start = i
      while (i < lines.length && !keep[i]) i += 1
      const hiddenCount = i - start
      if (hiddenCount <= 2) {
        for (let j = start; j < i; j++) {
          const entry = lines[j]
          if (entry) blocks.push({ type: 'line', line: entry, key: `l-${j}` })
        }
      } else {
        blocks.push({ type: 'fold', hiddenCount, key: `f-${start}-${i}` })
      }
    }
  }
  return blocks
}

function UnifiedDiffViewer({
  baseBodyMd,
  proposedBodyMd,
  hunksOnly,
  onExpandFull,
  zh,
}: {
  baseBodyMd: string
  proposedBodyMd: string
  hunksOnly: boolean
  onExpandFull: () => void
  zh: boolean
}) {
  const { lines } = useMemo(
    () => computeNumberedDiff(baseBodyMd, proposedBodyMd),
    [baseBodyMd, proposedBodyMd],
  )
  const blocks = useMemo<DiffRenderBlock[]>(() => {
    if (!hunksOnly) return lines.map((line, idx) => ({ type: 'line', line, key: `l-${idx}` }))
    return buildHunkBlocks(lines, 3)
  }, [lines, hunksOnly])

  return (
    <div className="hw-diff-box kb-harness-diff">
      {blocks.map((block) => {
        if (block.type === 'fold') {
          return (
            <button key={block.key} type="button" className="hw-diff-fold" onClick={onExpandFull}>
              {zh ? `··· 省略 ${block.hiddenCount} 行未变更内容（点击展开全文） ···` : `··· ${block.hiddenCount} unchanged lines hidden (click to expand) ···`}
            </button>
          )
        }
        const { line } = block
        return (
          <div key={block.key} className={`hw-diff-row kb-diff-line is-${line.kind}`}>
            <span className="hw-diff-ln">{line.oldLn ?? ''}</span>
            <span className="hw-diff-ln">{line.newLn ?? ''}</span>
            <span className="hw-diff-sigil">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
            <span>{line.text || ' '}</span>
          </div>
        )
      })}
    </div>
  )
}

function cleanTurnPreviewText(text: string, isUser: boolean): string {
  if (!isUser) return text
  const userReq = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
  if (userReq && userReq[1]?.trim()) return userReq[1].trim()
  return text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim() || text
}

function TraceTurnCard({
  turn,
  zh,
}: {
  turn: { role: string; text: string; timestamp?: string }
  zh: boolean
}) {
  const isUser = turn.role.toLowerCase() === 'user'
  const cleaned = cleanTurnPreviewText(turn.text, isUser)
  const isLong = cleaned.length > 520 || cleaned.split('\n').length > 9
  const [expanded, setExpanded] = useState(false)
  const displayText = isLong && !expanded ? `${cleaned.slice(0, 500).trimEnd()}…` : cleaned

  return (
    <div className={`hw-turn ${isUser ? 'is-user' : ''}`}>
      <div className="hw-card-head">
        <div className="hw-meta-row">
          <span className={`hw-pill ${isUser ? 'accent' : 'neutral'}`}>
            {isUser ? (zh ? '用户' : 'User') : (turn.role === 'assistant' ? 'Agent' : turn.role)}
          </span>
          {turn.timestamp && <span>{turn.timestamp}</span>}
        </div>
        {isLong && (
          <button type="button" className="hw-btn sm" onClick={() => setExpanded(v => !v)}>
            {expanded ? (zh ? '收起' : 'Collapse') : (zh ? '展开全文' : 'Expand')}
          </button>
        )}
      </div>
      {isUser ? (
        <p className="hw-turn-body">{displayText}</p>
      ) : (
        <div className="hw-turn-md code-agent-transcript-assistant code-markdown-preview">
          <MarkdownSurface>{displayText}</MarkdownSurface>
        </div>
      )}
    </div>
  )
}

function TraceTurnsPreview({
  detail,
  zh,
  maxTurns = 12,
  userOnly = false,
}: {
  detail: SessionArchiveDetailResponse
  zh: boolean
  maxTurns?: number
  userOnly?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const turns = useMemo(() => {
    const allTurns = detail.preview?.turns || []
    return userOnly ? allTurns.filter(t => t.role.toLowerCase() === 'user') : allTurns
  }, [detail.preview?.turns, userOnly])
  const shown = expanded ? turns : turns.slice(-maxTurns)

  return (
    <div className="hw-turns">
      {detail.preview?.note && (
        <span className="hw-meta-row">{detail.preview.note}</span>
      )}
      {turns.length > maxTurns && !expanded && (
        <div>
          <button type="button" className="hw-btn sm" onClick={() => setExpanded(true)}>
            {zh
              ? `展开全部 ${turns.length} 轮${userOnly ? '用户输入' : '摘要'}（当前显示最近 ${maxTurns} 轮）`
              : `Show all ${turns.length} ${userOnly ? 'user ' : ''}turns (showing last ${maxTurns})`}
          </button>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="hw-meta-row">
          {userOnly
            ? (zh ? '该归档预览中未提取到用户输入轮次。' : 'No user turns found in preview.')
            : (zh ? '该归档暂无可预览对话轮次（原始文件已完整保留）。' : 'No previewable turns parsed (raw files preserved losslessly).')}
        </p>
      ) : (
        shown.map((turn, idx) => <TraceTurnCard key={idx} turn={turn} zh={zh} />)
      )}
    </div>
  )
}

const TRACE_PAGE_SIZE = 50

export function HarnessTracesView({
  overview,
  adapter,
  zh,
  scenario = 'all',
  scenarios = [],
  initialTraceId,
  onSelectTrace,
  buildTraceUrl,
  onMutated,
  onOpenProposal,
}: {
  overview?: HarnessOverviewResponse
  adapter: KanbanDataAdapter
  zh: boolean
  scenario?: string
  scenarios?: Array<{ id: string; label: string }>
  initialTraceId?: string
  onSelectTrace?: (traceId: string) => void
  buildTraceUrl?: (traceId: string, traceScenario?: string) => string
  onMutated?: () => void
  onOpenProposal?: (proposalId: string) => void
}) {
  const [activeTag, setActiveTag] = useState('')
  const [showAllTags, setShowAllTags] = useState(false)
  const [query, setQuery] = useState('')
  const [participationFilter, setParticipationFilter] = useState<'human' | 'autonomous' | 'all'>('human')
  const [providerFilter, setProviderFilter] = useState('all')
  const [curationFilter, setCurationFilter] = useState<'all' | 'curated' | 'uncurated'>('all')
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'private' | 'shared'>('all')
  const [sortBy, setSortBy] = useState<SessionArchiveSort>('updated')
  const [offset, setOffset] = useState(0)
  const [listData, setListData] = useState<SessionArchiveListResponse | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const [selectedTraceId, setSelectedTraceId] = useState(initialTraceId || '')
  const [detail, setDetail] = useState<SessionArchiveDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [userOnlyTurns, setUserOnlyTurns] = useState(false)
  const [copiedTraceLink, setCopiedTraceLink] = useState(false)
  const syncedInitialTraceRef = useRef('')

  const [editingCuration, setEditingCuration] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editNote, setEditNote] = useState('')
  const [editTags, setEditTags] = useState('')
  const [editScenario, setEditScenario] = useState('')
  const [editVisibility, setEditVisibility] = useState<'private' | 'shared'>('private')
  const [editParticipation, setEditParticipation] = useState<ArchiveParticipation>('human')
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  function selectTrace(traceId: string) {
    setSelectedTraceId(traceId)
    onSelectTrace?.(traceId)
  }

  useEffect(() => {
    if (initialTraceId === undefined) return
    setSelectedTraceId(initialTraceId)
    if (!initialTraceId) syncedInitialTraceRef.current = ''
  }, [initialTraceId])

  useEffect(() => {
    setOffset(0)
    setActiveTag('')
  }, [scenario])

  useEffect(() => {
    if (!adapter.archiveList) {
      setListData(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setListLoading(true)
      setListError('')
      adapter.archiveList?.(
        {
          scenario,
          participation: participationFilter,
          provider: providerFilter,
          visibility: visibilityFilter,
          ...(curationFilter === 'curated' ? { curated: true } : {}),
          ...(curationFilter === 'uncurated' ? { uncurated: true } : {}),
          ...(activeTag ? { tags: [activeTag] } : {}),
          ...(query.trim() ? { q: query.trim() } : {}),
          sort: sortBy,
          offset,
          limit: TRACE_PAGE_SIZE,
        },
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )
        .then((res) => { if (!controller.signal.aborted) setListData(res) })
        .catch((err) => { if (!controller.signal.aborted) setListError(err instanceof Error ? err.message : String(err)) })
        .finally(() => { if (!controller.signal.aborted) setListLoading(false) })
    }, query ? 180 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [adapter, scenario, participationFilter, providerFilter, curationFilter, visibilityFilter, activeTag, query, sortBy, offset, refreshTick])

  const fallbackTraces = useMemo(() => {
    const items = overview?.archiveStats.recent || []
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (participationFilter !== 'all' && archiveParticipationOf(item) !== participationFilter) return false
      if (activeTag && !item.tags.includes(activeTag)) return false
      if (providerFilter !== 'all' && item.provider !== providerFilter) return false
      if (visibilityFilter !== 'all' && item.visibility !== visibilityFilter) return false
      if (curationFilter === 'curated' && !isArchiveCurated(item)) return false
      if (curationFilter === 'uncurated' && isArchiveCurated(item)) return false
      if (!q) return true
      return (
        item.archiveId.toLowerCase().includes(q)
        || (item.title || '').toLowerCase().includes(q)
        || (item.note || '').toLowerCase().includes(q)
        || item.tags.some(t => t.toLowerCase().includes(q))
      )
    })
  }, [overview?.archiveStats.recent, participationFilter, activeTag, providerFilter, visibilityFilter, curationFilter, query])

  const participationCounts = useMemo(() => {
    if (listData?.participationCounts) return listData.participationCounts
    const items = overview?.archiveStats.recent || []
    let human = overview?.archiveStats.humanCount
    let autonomous = overview?.archiveStats.autonomousCount
    if (human === undefined || autonomous === undefined) {
      human = items.filter(i => archiveParticipationOf(i) === 'human').length
      autonomous = items.length - human
    }
    return { human, autonomous }
  }, [listData?.participationCounts, overview?.archiveStats])

  const traces = listData ? listData.archives : fallbackTraces
  const totalCount = listData ? listData.total : fallbackTraces.length
  const tagCounts = listData ? listData.tags : (overview?.archiveStats.tags || [])
  const hasMore = listData ? Boolean(listData.hasMore) : false

  const listedActiveTrace = selectedTraceId
    ? traces.find(t => t.archiveId === selectedTraceId)
    : traces[0]
  const activeTraceId = selectedTraceId || listedActiveTrace?.archiveId || ''
  const activeDetail = detail && detail.archive.archiveId === activeTraceId ? detail : null
  const activeTrace = listedActiveTrace || activeDetail?.archive
  const pinnedTrace = activeTrace && !listedActiveTrace ? activeTrace : null

  useEffect(() => {
    setEditingCuration(false)
    setConfirmDelete(false)
    setSaveError('')
    setCopiedTraceLink(false)
  }, [activeTraceId])

  useEffect(() => {
    if (!activeTraceId || !adapter.archiveDetail) {
      setDetail(null)
      setDetailError('')
      setDetailLoading(false)
      return
    }
    const controller = new AbortController()
    setDetailLoading(true)
    setDetailError('')
    adapter.archiveDetail(activeTraceId, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => {
        if (controller.signal.aborted) return
        setDetail(res)
        if (initialTraceId && res.archive.archiveId === initialTraceId && syncedInitialTraceRef.current !== initialTraceId) {
          syncedInitialTraceRef.current = initialTraceId
          const targetPart = archiveParticipationOf(res.archive)
          setParticipationFilter(prev => (prev === 'all' || prev === targetPart ? prev : targetPart))
        }
      })
      .catch((err) => { if (!controller.signal.aborted) setDetailError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false) })
    return () => controller.abort()
  }, [adapter, activeTraceId, initialTraceId, refreshTick])

  const relatedProposals = useMemo(() => {
    if (!activeTraceId || !overview) return []
    return overview.proposals.filter(p => p.sourceTraceIds.includes(activeTraceId))
  }, [overview, activeTraceId])

  function startEditCuration() {
    if (!activeTrace) return
    setEditTitle(activeTrace.title || '')
    setEditNote(activeTrace.note || '')
    setEditTags(activeTrace.tags.join(', '))
    setEditScenario(activeTrace.scenario || 'default')
    setEditVisibility(activeTrace.visibility === 'shared' ? 'shared' : 'private')
    setEditParticipation(archiveParticipationOf(activeTrace))
    setSaveError('')
    setEditingCuration(true)
  }

  async function submitCuration(e: React.FormEvent) {
    e.preventDefault()
    if (!activeTrace || !adapter.updateArchive || saveBusy) return
    setSaveBusy(true)
    setSaveError('')
    try {
      const tags = editTags
        .split(/[,，\n]+/)
        .map(s => s.trim().replace(/^#/, ''))
        .filter(Boolean)
      await adapter.updateArchive(activeTrace.archiveId, {
        title: editTitle.trim(),
        note: editNote.trim(),
        tags,
        scenario: editScenario,
        visibility: editVisibility,
        participation: editParticipation,
      })
      setEditingCuration(false)
      setRefreshTick(v => v + 1)
      onMutated?.()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaveBusy(false)
    }
  }

  async function handleDeleteArchive() {
    if (!activeTrace || !adapter.deleteArchive || saveBusy) return
    setSaveBusy(true)
    setSaveError('')
    try {
      await adapter.deleteArchive(activeTrace.archiveId)
      setConfirmDelete(false)
      selectTrace('')
      setRefreshTick(v => v + 1)
      onMutated?.()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaveBusy(false)
    }
  }

  const scenarioLabelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of scenarios) map.set(s.id, s.label)
    return map
  }, [scenarios])

  const pageNum = Math.floor(offset / TRACE_PAGE_SIZE) + 1
  const totalPages = Math.max(1, Math.ceil(totalCount / TRACE_PAGE_SIZE))
  const rangeStart = totalCount === 0 ? 0 : offset + 1
  const rangeEnd = Math.min(offset + traces.length, totalCount)
  const visibleTags = showAllTags ? tagCounts : tagCounts.slice(0, 10)

  return (
    <div>
      <div className="hw-toolbar">
        <div className="hw-seg" role="group" aria-label={zh ? '按人工参与度筛选' : 'Filter by participation'}>
          <button
            type="button"
            data-testid="trace-participation-human"
            aria-pressed={participationFilter === 'human'}
            className={`hw-seg-btn ${participationFilter === 'human' ? 'is-active' : ''}`}
            onClick={() => { setParticipationFilter('human'); setActiveTag(''); setOffset(0) }}
          >
            <span>{zh ? '人直接参与' : 'Human-involved'}</span>
            <span className="hw-seg-count">{participationCounts.human}</span>
          </button>
          <button
            type="button"
            data-testid="trace-participation-autonomous"
            aria-pressed={participationFilter === 'autonomous'}
            className={`hw-seg-btn ${participationFilter === 'autonomous' ? 'is-active' : ''}`}
            onClick={() => { setParticipationFilter('autonomous'); setActiveTag(''); setOffset(0) }}
          >
            <span>{zh ? '人未直接参与' : 'Autonomous'}</span>
            <span className="hw-seg-count">{participationCounts.autonomous}</span>
          </button>
          <button
            type="button"
            data-testid="trace-participation-all"
            aria-pressed={participationFilter === 'all'}
            className={`hw-seg-btn ${participationFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => { setParticipationFilter('all'); setActiveTag(''); setOffset(0) }}
          >
            <span>{zh ? '全部' : 'All'}</span>
            <span className="hw-seg-count">{participationCounts.human + participationCounts.autonomous}</span>
          </button>
        </div>

        <div className="hw-search">
          <input
            type="search"
            className="hw-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setOffset(0) }}
            placeholder={zh ? '搜索标题、备注、目录、ID 或 #标签…' : 'Search title, note, workspace, ID, or #tag…'}
          />
        </div>

        <select
          className="hw-select"
          aria-label={zh ? '按来源工具筛选' : 'Filter by provider'}
          value={providerFilter}
          onChange={(e) => { setProviderFilter(e.target.value); setOffset(0) }}
        >
          <option value="all">{zh ? '全部来源' : 'All providers'}</option>
          <option value="agy">AGY</option>
          <option value="codex">Codex</option>
          <option value="claude">Claude</option>
          <option value="opencode">OpenCode</option>
        </select>

        <select
          className="hw-select"
          aria-label={zh ? '按整理状态筛选' : 'Filter by curation status'}
          value={curationFilter}
          onChange={(e) => { setCurationFilter(e.target.value as 'all' | 'curated' | 'uncurated'); setOffset(0) }}
        >
          <option value="all">{zh ? '全部状态' : 'All status'}</option>
          <option value="uncurated">{zh ? '待整理' : 'Uncurated'}</option>
          <option value="curated">{zh ? '已整理' : 'Curated'}</option>
        </select>

        <select
          className="hw-select"
          aria-label={zh ? '按可见性筛选' : 'Filter by visibility'}
          value={visibilityFilter}
          onChange={(e) => { setVisibilityFilter(e.target.value as 'all' | 'private' | 'shared'); setOffset(0) }}
        >
          <option value="all">{zh ? '全部可见性' : 'All visibility'}</option>
          <option value="private">{zh ? '仅本人可见' : 'Private only'}</option>
          <option value="shared">{zh ? '共享' : 'Shared'}</option>
        </select>

        <select
          className="hw-select"
          aria-label={zh ? '排序方式' : 'Sort order'}
          value={sortBy}
          onChange={(e) => { setSortBy(e.target.value as SessionArchiveSort); setOffset(0) }}
        >
          <option value="updated">{zh ? '最近更新' : 'Recently updated'}</option>
          <option value="turns">{zh ? '人工轮次最多' : 'Most human turns'}</option>
          <option value="created">{zh ? '最近上传' : 'Recently uploaded'}</option>
          <option value="size">{zh ? '体积最大' : 'Largest size'}</option>
        </select>
      </div>

      {tagCounts.length > 0 && (
        <div className="hw-meta-row" style={{ marginBottom: 14 }} role="group" aria-label={zh ? '按标签筛选轨迹' : 'Filter traces by tag'}>
          <button
            type="button"
            className={`hw-chip-btn ${activeTag === '' ? 'is-active' : ''}`}
            onClick={() => { setActiveTag(''); setOffset(0) }}
          >
            {zh ? `全部标签 (${totalCount})` : `All tags (${totalCount})`}
          </button>
          {visibleTags.map(t => (
            <button
              key={t.tag}
              type="button"
              className={`hw-chip-btn ${activeTag === t.tag ? 'is-active' : ''}`}
              onClick={() => { setActiveTag(prev => prev === t.tag ? '' : t.tag); setOffset(0) }}
            >
              #{t.tag} <span>({t.count})</span>
            </button>
          ))}
          {tagCounts.length > 10 && (
            <button type="button" className="hw-chip-btn" onClick={() => setShowAllTags(v => !v)}>
              {showAllTags ? (zh ? '收起标签' : 'Less') : (zh ? `展开全部 ${tagCounts.length} 个标签` : `All ${tagCounts.length} tags`)}
            </button>
          )}
        </div>
      )}

      {listError && <p role="alert" className="hw-alert" style={{ marginBottom: 12 }}>{listError}</p>}

      {!listLoading && totalCount === 0 && !selectedTraceId ? (
        <div className="hw-empty">
          <strong>
            {participationFilter === 'human' && participationCounts.autonomous > 0
              ? (zh ? '当前条件下没有「人直接参与」的会话轨迹' : 'No human-involved session traces match')
              : (zh ? '当前筛选条件下没有归档 Session 轨迹' : 'No archived session traces match')}
          </strong>
          <p>
            {participationFilter === 'human' && participationCounts.autonomous > 0
              ? (zh
                ? `可切换查看「人未直接参与 (${participationCounts.autonomous})」，或调整搜索与筛选条件。`
                : `Switch to "Autonomous (${participationCounts.autonomous})" or adjust filters.`)
              : (zh
                ? '调整筛选条件，或点击右上角「上传 Trace CLI」将本机历史会话批量/增量同步上来。'
                : 'Adjust filters or click "Upload CLI" to archive local sessions.')}
          </p>
        </div>
      ) : (
        <div className="hw-split is-wide-rail">
          <nav className="hw-rail" aria-label={zh ? '归档轨迹列表' : 'Archived traces'}>
            <div className="hw-rail-header">
              <span>
                {listLoading
                  ? (zh ? '正在加载轨迹…' : 'Loading traces…')
                  : totalCount === 0
                    ? (zh ? '当前筛选 0 条' : '0 matching traces')
                    : (zh ? `共 ${totalCount} 条（显示 ${rangeStart}–${rangeEnd}）` : `${totalCount} traces (${rangeStart}–${rangeEnd})`)}
              </span>
            </div>
            {[...(pinnedTrace ? [pinnedTrace] : []), ...traces].map(item => {
              const part = archiveParticipationOf(item)
              return (
                <button
                  key={item.archiveId}
                  type="button"
                  className="hw-list-item dense"
                  aria-current={activeTraceId === item.archiveId ? 'page' : undefined}
                  onClick={() => selectTrace(item.archiveId)}
                >
                  <span className="hw-item-title">{item.title || item.sessionId}</span>
                  <div className="hw-meta-row">
                    <span className="hw-pill neutral">{item.provider.toUpperCase()}</span>
                    {part === 'human' ? (
                      <span className="hw-pill ok">
                        {item.humanTurnCount !== undefined
                          ? (zh ? `人参与 · ${item.humanTurnCount}轮` : `Human · ${item.humanTurnCount}t`)
                          : (zh ? '人直接参与' : 'Human')}
                      </span>
                    ) : (
                      <span className="hw-pill neutral">{zh ? '无人参与' : 'Autonomous'}</span>
                    )}
                    <span>{fmtBytes(item.totalBytes)}</span>
                    {scenario === 'all' && item.scenario && (
                      <span className="hw-pill accent">{scenarioLabelMap.get(item.scenario) || item.scenario}</span>
                    )}
                    {item.tags.slice(0, 2).map(t => (
                      <span key={t} className="hw-pill neutral">#{t}</span>
                    ))}
                    {item.tags.length > 2 && <span>+{item.tags.length - 2}</span>}
                  </div>
                </button>
              )
            })}

            {totalCount > TRACE_PAGE_SIZE && (
              <div className="hw-pager">
                <button
                  type="button"
                  className="hw-btn sm"
                  disabled={offset === 0 || listLoading}
                  onClick={() => setOffset(prev => Math.max(0, prev - TRACE_PAGE_SIZE))}
                >
                  {zh ? '上一页' : 'Prev'}
                </button>
                <span>{zh ? `第 ${pageNum} / ${totalPages} 页` : `Page ${pageNum} / ${totalPages}`}</span>
                <button
                  type="button"
                  className="hw-btn sm"
                  disabled={!hasMore || listLoading}
                  onClick={() => setOffset(prev => prev + TRACE_PAGE_SIZE)}
                >
                  {zh ? '下一页' : 'Next'}
                </button>
              </div>
            )}
          </nav>

          <div className="hw-detail">
            {!activeTrace && selectedTraceId && (
              <section className="hw-card">
                {detailLoading ? (
                  <p role="status" className="hw-meta-row">{zh ? '正在加载轨迹…' : 'Loading trace…'}</p>
                ) : detailError ? (
                  <div className="hw-meta-row">
                    <p role="alert" className="hw-alert">
                      {zh ? `无法查看轨迹 ${selectedTraceId}：${detailError}` : `Unable to open trace ${selectedTraceId}: ${detailError}`}
                    </p>
                    <button type="button" className="hw-btn sm" onClick={() => selectTrace('')}>
                      {zh ? '返回轨迹列表' : 'Back to traces'}
                    </button>
                  </div>
                ) : null}
              </section>
            )}
            {activeTrace && (
              <>
                <section className="hw-card">
                  <div className="hw-card-head">
                    <h2 className="hw-hero-title">{activeTrace.title || activeTrace.sessionId}</h2>
                    <div className="hw-controls-group">
                      {buildTraceUrl && (
                        <button
                          type="button"
                          data-testid="trace-copy-link"
                          className="hw-btn sm"
                          onClick={() => {
                            const url = buildTraceUrl(activeTrace.archiveId, activeTrace.scenario)
                            navigator.clipboard?.writeText(url)
                              .then(() => {
                                setCopiedTraceLink(true)
                                window.setTimeout(() => setCopiedTraceLink(false), 1800)
                              })
                              .catch(() => { /* ignore */ })
                          }}
                        >
                          {copiedTraceLink ? (zh ? '已复制链接 ✓' : 'Link copied ✓') : (zh ? '复制链接' : 'Copy link')}
                        </button>
                      )}
                      {adapter.updateArchive && !editingCuration && (
                        <button type="button" className="hw-btn sm" onClick={startEditCuration}>
                          {zh ? '编辑整理' : 'Edit'}
                        </button>
                      )}
                      {adapter.deleteArchive && !confirmDelete && (
                        <button type="button" className="hw-btn sm danger-subtle" onClick={() => setConfirmDelete(true)}>
                          {zh ? '删除' : 'Delete'}
                        </button>
                      )}
                      {confirmDelete && (
                        <>
                          <button type="button" className="hw-btn sm danger-subtle" disabled={saveBusy} onClick={() => void handleDeleteArchive()}>
                            {zh ? '确认删除' : 'Confirm delete'}
                          </button>
                          <button type="button" className="hw-btn sm" disabled={saveBusy} onClick={() => setConfirmDelete(false)}>
                            {zh ? '取消' : 'Cancel'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="hw-meta-row">
                    <code className="hw-code-inline">{activeTrace.archiveId}</code>
                    <span className="hw-pill neutral">{activeTrace.provider.toUpperCase()}</span>
                    {archiveParticipationOf(activeTrace) === 'human' ? (
                      <span className="hw-pill ok">
                        {activeTrace.humanTurnCount !== undefined
                          ? (zh ? `人直接参与 · ${activeTrace.humanTurnCount} 轮` : `Human · ${activeTrace.humanTurnCount} turns`)
                          : (zh ? '人直接参与' : 'Human-involved')}
                      </span>
                    ) : (
                      <span className="hw-pill neutral">{zh ? '人未直接参与' : 'Autonomous'}</span>
                    )}
                    {activeTrace.sessionOrigin && (
                      <span className="hw-code-inline">{activeTrace.sessionOrigin}</span>
                    )}
                    <span className={`hw-pill ${activeTrace.visibility === 'private' ? 'warn' : 'ok'}`}>
                      {activeTrace.visibility === 'private' ? (zh ? '仅本人可见' : 'Private') : (zh ? '共享' : 'Shared')}
                    </span>
                    <span className="hw-pill accent">{scenarioLabelMap.get(activeTrace.scenario) || activeTrace.scenario}</span>
                    <span>{activeTrace.sourceHost}</span>
                    <span>· {fmtBytes(activeTrace.totalBytes)}</span>
                    {activeDetail?.fileRoles?.map(role => (
                      adapter.archiveRawFileUrl ? (
                        <a key={role} className="hw-chip-btn mono" href={adapter.archiveRawFileUrl(activeTrace.archiveId, role)} download>
                          ↓ {role}
                        </a>
                      ) : (
                        <span key={role} className="hw-code-inline">{role}</span>
                      )
                    ))}
                  </div>

                  {activeDetail?.archive.workspace && (
                    <div className="hw-meta-row">
                      <span>{zh ? '工作目录' : 'Workspace'}:</span>
                      <code className="hw-code-inline">{activeDetail.archive.workspace}</code>
                    </div>
                  )}

                  {saveError && <p role="alert" className="hw-alert">{saveError}</p>}

                  {editingCuration ? (
                    <form className="hw-edit-panel" onSubmit={(e) => void submitCuration(e)}>
                      <label className="hw-field">
                        {zh ? '标题' : 'Title'}
                        <input className="hw-input" value={editTitle} onChange={e => setEditTitle(e.target.value)} />
                      </label>
                      <div className="hw-edit-row">
                        <label className="hw-field">
                          {zh ? '所属场景' : 'Scenario'}
                          <select className="hw-input" value={editScenario} onChange={e => setEditScenario(e.target.value)}>
                            {scenarios.length > 0 ? scenarios.map(s => (
                              <option key={s.id} value={s.id}>{s.label} ({s.id})</option>
                            )) : <option value={editScenario}>{editScenario}</option>}
                            {scenarios.length > 0 && !scenarios.some(s => s.id === editScenario) && (
                              <option value={editScenario}>{editScenario}</option>
                            )}
                          </select>
                        </label>
                        <label className="hw-field">
                          {zh ? '可见性' : 'Visibility'}
                          <select
                            className="hw-input"
                            value={editVisibility}
                            onChange={e => setEditVisibility(e.target.value === 'shared' ? 'shared' : 'private')}
                          >
                            <option value="private">{zh ? '仅本人可见 (private)' : 'Private'}</option>
                            <option value="shared">{zh ? '团队共享 (shared)' : 'Shared'}</option>
                          </select>
                        </label>
                        <label className="hw-field">
                          {zh ? '参与类型' : 'Participation'}
                          <select
                            className="hw-input"
                            value={editParticipation}
                            onChange={e => setEditParticipation(e.target.value === 'autonomous' ? 'autonomous' : 'human')}
                          >
                            <option value="human">{zh ? '人直接参与 (human)' : 'Human-involved'}</option>
                            <option value="autonomous">{zh ? '人未直接参与 (autonomous)' : 'Autonomous'}</option>
                          </select>
                        </label>
                      </div>
                      <label className="hw-field">
                        {zh ? '标签（逗号分隔）' : 'Tags (comma-separated)'}
                        <input
                          className="hw-input"
                          value={editTags}
                          onChange={e => setEditTags(e.target.value)}
                          placeholder="code-quality, human-steer, verify-gap"
                        />
                      </label>
                      <label className="hw-field">
                        {zh ? '复盘备注' : 'Curator note'}
                        <textarea
                          className="hw-textarea"
                          style={{ minHeight: 84 }}
                          value={editNote}
                          onChange={e => setEditNote(e.target.value)}
                          placeholder={zh ? '记录这条会话的关键现象或纠偏原因…' : 'Key friction observation…'}
                        />
                      </label>
                      <div className="hw-controls-group">
                        <button type="submit" className="hw-btn primary sm" disabled={saveBusy}>
                          {zh ? '保存更改' : 'Save'}
                        </button>
                        <button type="button" className="hw-btn sm" disabled={saveBusy} onClick={() => setEditingCuration(false)}>
                          {zh ? '取消' : 'Cancel'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      {activeTrace.note && (
                        <div className="hw-callout">
                          <span className="hw-callout-label">{zh ? '复盘备注' : 'Curator note'}</span>
                          <p>{activeTrace.note}</p>
                        </div>
                      )}
                      {activeTrace.tags.length > 0 && (
                        <div className="hw-meta-row">
                          {activeTrace.tags.map(t => (
                            <button
                              key={t}
                              type="button"
                              className={`hw-chip-btn ${activeTag === t ? 'is-active' : ''}`}
                              onClick={() => { setActiveTag(prev => prev === t ? '' : t); setOffset(0) }}
                            >
                              #{t}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {relatedProposals.length > 0 && onOpenProposal && (
                    <div className="hw-meta-row">
                      <span>{zh ? '已关联提案' : 'Linked proposals'}:</span>
                      {relatedProposals.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          className="hw-chip-btn"
                          onClick={() => onOpenProposal(p.id)}
                        >
                          {p.title} →
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="hw-card">
                  <div className="hw-card-head">
                    <h3 className="hw-card-title">{zh ? '原始轨迹对话预览' : 'Raw trace preview'}</h3>
                    <div className="hw-seg" role="group" aria-label={zh ? '对话显示模式' : 'Turn filter'}>
                      <button
                        type="button"
                        aria-pressed={!userOnlyTurns}
                        className={`hw-seg-btn ${!userOnlyTurns ? 'is-active' : ''}`}
                        onClick={() => setUserOnlyTurns(false)}
                      >
                        {zh ? '完整对话' : 'All turns'}
                      </button>
                      <button
                        type="button"
                        aria-pressed={userOnlyTurns}
                        className={`hw-seg-btn ${userOnlyTurns ? 'is-active' : ''}`}
                        onClick={() => setUserOnlyTurns(true)}
                      >
                        {zh ? '只看用户输入' : 'User prompts only'}
                      </button>
                    </div>
                  </div>
                  {detailLoading && <p role="status" className="hw-meta-row">{zh ? '正在加载轨迹预览…' : 'Loading trace preview…'}</p>}
                  {detailError && <p role="alert" className="hw-alert">{detailError}</p>}
                  {!detailLoading && activeDetail && <TraceTurnsPreview detail={activeDetail} zh={zh} maxTurns={20} userOnly={userOnlyTurns} />}
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function KanbanHarnessDistillation({
  overview,
  adapter,
  zh,
  busy,
  onMutated,
  onOpenEvalRun,
  onOpenTrace,
  initialProposalId,
  standalone = false,
}: {
  overview: HarnessOverviewResponse
  adapter: KanbanDataAdapter
  zh: boolean
  busy: boolean
  onMutated: () => void
  onOpenEvalRun: (runId: string) => void
  onOpenTrace?: (traceId: string) => void
  initialProposalId?: string
  standalone?: boolean
}) {
  const [selectedProposalId, setSelectedProposalId] = useState(initialProposalId || '')
  const [activeTag, setActiveTag] = useState('')
  const [selectedTraceId, setSelectedTraceId] = useState('')
  const [traceDetail, setTraceDetail] = useState<SessionArchiveDetailResponse | null>(null)
  const [traceLoading, setTraceLoading] = useState(false)
  const [traceError, setTraceError] = useState('')
  const [contentView, setContentView] = useState<'hunks' | 'full' | 'rendered'>(standalone ? 'hunks' : 'rendered')
  const [decisionNote, setDecisionNote] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    if (initialProposalId) setSelectedProposalId(initialProposalId)
  }, [initialProposalId])

  const selectedProposal = overview.proposals.find(p => p.id === selectedProposalId) || overview.proposals[0]

  const proposalDiffStats = useMemo(() => {
    const map = new Map<string, { added: number; removed: number }>()
    for (const p of overview.proposals) {
      const { added, removed } = computeNumberedDiff(p.baseBodyMd, p.proposedBodyMd)
      map.set(p.id, { added, removed })
    }
    return map
  }, [overview.proposals])

  const latestEvalByProposal = useMemo(() => {
    const map = new Map<string, SandboxEvalRun>()
    for (const run of overview.evalRuns) {
      if (run.proposalId && !map.has(run.proposalId)) {
        map.set(run.proposalId, run)
      }
    }
    return map
  }, [overview.evalRuns])

  const selectedEvalRun = useMemo(() => {
    if (!selectedProposal) return undefined
    if (selectedProposal.latestEvalRunId) {
      const exact = overview.evalRuns.find(r => r.id === selectedProposal.latestEvalRunId)
      if (exact) return exact
    }
    return latestEvalByProposal.get(selectedProposal.id)
  }, [selectedProposal, overview.evalRuns, latestEvalByProposal])

  const filteredTraces = useMemo(() => {
    if (!activeTag) return overview.archiveStats.recent
    return overview.archiveStats.recent.filter(a => a.tags.includes(activeTag))
  }, [overview.archiveStats.recent, activeTag])

  useEffect(() => {
    if (!selectedTraceId || !adapter.archiveDetail) {
      setTraceDetail(null)
      setTraceError('')
      return
    }
    const controller = new AbortController()
    setTraceLoading(true)
    setTraceError('')
    adapter.archiveDetail(selectedTraceId, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((detail) => { if (!controller.signal.aborted) setTraceDetail(detail) })
      .catch((reason) => { if (!controller.signal.aborted) setTraceError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { if (!controller.signal.aborted) setTraceLoading(false) })
    return () => controller.abort()
  }, [adapter, selectedTraceId])

  async function handleProposalDecision(kind: 'apply' | 'reject') {
    if (!selectedProposal || actionBusy || busy) return
    const fn = kind === 'apply' ? adapter.applyProposal : adapter.rejectProposal
    if (!fn) return
    setActionBusy(true)
    setActionError('')
    try {
      await fn(selectedProposal.id, decisionNote.trim())
      setDecisionNote('')
      onMutated()
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setActionBusy(false)
    }
  }

  const selectedStats = selectedProposal ? proposalDiffStats.get(selectedProposal.id) : undefined

  return (
    <div className="kb-harness-stack">
      {!standalone && (
        <section className="kb-harness-summary-strip" aria-label={zh ? '归档轨迹概览' : 'Archived traces summary'}>
          <div className="hw-metric-card">
            <span className="hw-metric-label">{zh ? '归档 Trace' : 'Archived traces'}</span>
            <strong className="hw-metric-val">{overview.archiveStats.total}</strong>
          </div>
          <div className="hw-metric-card">
            <span className="hw-metric-label">{zh ? '已打标/备注' : 'Curated'}</span>
            <strong className="hw-metric-val">{overview.archiveStats.curated}</strong>
          </div>
          <div className="hw-metric-card">
            <span className="hw-metric-label">{zh ? '提炼提案' : 'Proposals'}</span>
            <strong className="hw-metric-val">{overview.proposals.length}</strong>
          </div>
          <div className="hw-metric-card">
            <span className="hw-metric-label">{zh ? '沙箱验证' : 'Eval runs'}</span>
            <strong className="hw-metric-val">{overview.evalRuns.length}</strong>
          </div>
        </section>
      )}

      {!standalone && overview.archiveStats.tags.length > 0 && (
        <div className="kb-harness-tag-row" role="group" aria-label={zh ? '按标签筛选轨迹' : 'Filter traces by tag'}>
          <button type="button" className={`hw-chip-btn ${activeTag === '' ? 'is-active' : ''}`} onClick={() => setActiveTag('')}>
            {zh ? '全部标签' : 'All tags'}
          </button>
          {overview.archiveStats.tags.slice(0, 12).map(t => (
            <button key={t.tag} type="button" className={`hw-chip-btn ${activeTag === t.tag ? 'is-active' : ''}`}
              onClick={() => setActiveTag(prev => prev === t.tag ? '' : t.tag)}>
              #{t.tag} ({t.count})
            </button>
          ))}
        </div>
      )}

      {overview.proposals.length === 0 ? (
        <div className="hw-empty">
          <strong>{zh ? '当前场景还没有 Agent 提炼的 Harness 提案' : 'No distilled Harness proposals yet'}</strong>
          <p>{zh ? '先在「会话轨迹」中上传并打标高摩擦会话，再运行 farming harness distill-prompt 由 Agent 自主提炼提案。' : 'Archive and tag traces first, then run farming harness distill-prompt to distill proposals.'}</p>
        </div>
      ) : (
        <div className="hw-split">
          <nav className="hw-rail" aria-label={zh ? '提炼提案列表' : 'Distilled proposals'}>
            <div className="hw-rail-header">
              <span>{zh ? `提炼提案 (${overview.proposals.length})` : `Proposals (${overview.proposals.length})`}</span>
            </div>
            {overview.proposals.map((proposal) => {
              const st = proposalStatusPill(proposal.status, zh)
              const stats = proposalDiffStats.get(proposal.id)
              const evalRun = latestEvalByProposal.get(proposal.id)
              return (
                <button
                  key={proposal.id}
                  type="button"
                  className="hw-list-item"
                  aria-current={selectedProposal?.id === proposal.id ? 'page' : undefined}
                  onClick={() => {
                    setSelectedProposalId(proposal.id)
                    setSelectedTraceId('')
                    setActionError('')
                  }}
                >
                  <span className="hw-item-title">{proposal.title}</span>
                  <div className="hw-meta-row">
                    <span className={`hw-pill ${st.tone}`}>{st.text}</span>
                    {evalRun?.delta && (
                      <span className={`hw-pill ${verdictPill(evalRun.delta.verdict, zh).tone}`}>
                        {zh ? '沙箱' : 'Eval'}: {verdictPill(evalRun.delta.verdict, zh).text}
                      </span>
                    )}
                    {proposal.visibility === 'private' && (
                      <span className="hw-pill warn">{zh ? '仅本人' : 'Private'}</span>
                    )}
                  </div>
                  <div className="hw-meta-row">
                    <code className="hw-code-inline">{proposal.targetSlug}</code>
                    {stats && (
                      <span className="hw-diff-stats">
                        <span className="hw-diff-add-stat">+{stats.added}</span>
                        {stats.removed > 0 && <span className="hw-diff-del-stat">-{stats.removed}</span>}
                      </span>
                    )}
                    <span>· {proposal.sourceTraceIds.length} traces</span>
                  </div>
                </button>
              )
            })}
          </nav>

          <div className="hw-detail">
            {selectedProposal && (
              <>
                <section className="hw-card">
                  <div className="hw-card-head">
                    <div className="hw-meta-row">
                      <span className={`hw-pill ${proposalStatusPill(selectedProposal.status, zh).tone}`}>
                        {proposalStatusPill(selectedProposal.status, zh).text}
                      </span>
                      <span className="hw-pill neutral">
                        {selectedProposal.scope === 'general' ? (zh ? '通用能力' : 'General') : 'Kanban'}
                      </span>
                      {selectedProposal.visibility === 'private' && (
                        <span className="hw-pill warn">{zh ? '仅本人可见' : 'Private'}</span>
                      )}
                      <span className="hw-meta-row">
                        {zh ? '目标章节' : 'Target'}: <code className="hw-code-inline">{selectedProposal.targetSlug}</code>
                      </span>
                    </div>
                    <span className="hw-meta-row">
                      <code>{selectedProposal.id}</code> · {selectedProposal.createdBy}
                    </span>
                  </div>

                  <h2 className="hw-hero-title">{selectedProposal.title}</h2>
                  {selectedProposal.summary && <p className="hw-hero-summary">{selectedProposal.summary}</p>}

                  {selectedEvalRun && (
                    <div className="hw-verdict-banner">
                      <div className="hw-verdict-banner-left">
                        <span className={`hw-pill ${selectedEvalRun.delta ? verdictPill(selectedEvalRun.delta.verdict, zh).tone : 'neutral'}`}>
                          {selectedEvalRun.delta ? `${zh ? '沙箱验证' : 'Sandbox'}: ${verdictPill(selectedEvalRun.delta.verdict, zh).text}` : selectedEvalRun.status}
                        </span>
                        {selectedEvalRun.baseline && selectedEvalRun.candidate ? (
                          <span className="hw-meta-row">
                            <span>{zh ? '通过率' : 'Pass'} <strong>{selectedEvalRun.baseline.passed}/{selectedEvalRun.baseline.total} → {selectedEvalRun.candidate.passed}/{selectedEvalRun.candidate.total}</strong></span>
                            <span>· {zh ? '耗时' : 'Time'} {fmtDuration(selectedEvalRun.baseline.totalDurationMs)} → {fmtDuration(selectedEvalRun.candidate.totalDurationMs)}</span>
                            {selectedEvalRun.baseline.totalOutputTokens !== undefined && selectedEvalRun.candidate.totalOutputTokens !== undefined && (
                              <span>· {zh ? '输出' : 'Out'} {selectedEvalRun.baseline.totalOutputTokens.toLocaleString()} → {selectedEvalRun.candidate.totalOutputTokens.toLocaleString()} tok</span>
                            )}
                          </span>
                        ) : (
                          <span>{selectedEvalRun.delta?.summary || selectedEvalRun.error || selectedEvalRun.id}</span>
                        )}
                      </div>
                      <button type="button" className="hw-btn sm" onClick={() => onOpenEvalRun(selectedEvalRun.id)}>
                        {zh ? '查看 A/B 明细 →' : 'Inspect A/B run →'}
                      </button>
                    </div>
                  )}

                  {selectedProposal.appliedRevNo && (
                    <div className="hw-verdict-banner">
                      <span className="hw-pill ok">
                        {zh ? `已应用至 ${selectedProposal.targetSlug} (rev ${selectedProposal.appliedRevNo})` : `Applied to ${selectedProposal.targetSlug} (rev ${selectedProposal.appliedRevNo})`}
                      </span>
                      {selectedProposal.decisionNote && <span className="hw-meta-row">{selectedProposal.decisionNote}</span>}
                    </div>
                  )}
                </section>

                <section className="hw-card">
                  <div className="hw-card-head">
                    <h3 className="hw-card-title">
                      {zh ? '规范改动内容' : 'Proposed Harness changes'}
                      {selectedStats && (
                        <span className="hw-diff-stats">
                          <span className="hw-diff-add-stat">+{selectedStats.added}</span>
                          <span className="hw-diff-del-stat">-{selectedStats.removed}</span>
                        </span>
                      )}
                    </h3>
                    <div className="hw-seg" role="group" aria-label={zh ? '内容视图模式' : 'Content view mode'}>
                      <button
                        type="button"
                        className={`hw-seg-btn ${contentView === 'hunks' ? 'is-active' : ''}`}
                        aria-pressed={contentView === 'hunks'}
                        onClick={() => setContentView('hunks')}
                      >
                        {zh ? '仅看变更' : 'Diff'}
                      </button>
                      <button
                        type="button"
                        className={`hw-seg-btn ${contentView === 'full' ? 'is-active' : ''}`}
                        aria-pressed={contentView === 'full'}
                        onClick={() => setContentView('full')}
                      >
                        {zh ? '全文对比' : 'Full diff'}
                      </button>
                      <button
                        type="button"
                        className={`hw-seg-btn ${contentView === 'rendered' ? 'is-active' : ''}`}
                        aria-pressed={contentView === 'rendered'}
                        onClick={() => setContentView('rendered')}
                      >
                        {zh ? '渲染预览' : 'Preview'}
                      </button>
                    </div>
                  </div>

                  {contentView === 'rendered' ? (
                    <div className="hw-prose code-agent-transcript-assistant code-markdown-preview">
                      <MarkdownSurface>{selectedProposal.proposedBodyMd}</MarkdownSurface>
                    </div>
                  ) : (
                    <UnifiedDiffViewer
                      baseBodyMd={selectedProposal.baseBodyMd}
                      proposedBodyMd={selectedProposal.proposedBodyMd}
                      hunksOnly={contentView === 'hunks'}
                      onExpandFull={() => setContentView('full')}
                      zh={zh}
                    />
                  )}
                </section>

                {(selectedProposal.rationale || selectedProposal.nonGoals || selectedProposal.observedPatterns.length > 0) && (
                  <section className="hw-card">
                    <h3 className="hw-card-title">{zh ? '提炼依据与轨迹证据' : 'Rationale & trace evidence'}</h3>

                    {(selectedProposal.rationale || selectedProposal.nonGoals) && (
                      <div className="hw-two-col">
                        {selectedProposal.rationale && (
                          <div className="hw-callout">
                            <span className="hw-callout-label">{zh ? '为什么这样改' : 'Rationale'}</span>
                            <p>{selectedProposal.rationale}</p>
                          </div>
                        )}
                        {selectedProposal.nonGoals && (
                          <div className="hw-callout">
                            <span className="hw-callout-label">{zh ? '防过拟合边界（Non-goals）' : 'Non-goals'}</span>
                            <p>{selectedProposal.nonGoals}</p>
                          </div>
                        )}
                      </div>
                    )}

                    {selectedProposal.observedPatterns.length > 0 && (
                      <ul className="hw-pattern-list">
                        {selectedProposal.observedPatterns.map((pat, index) => (
                          <li key={`${pat.tag}-${index}`} className="hw-pattern-item">
                            <div className="hw-card-head">
                              <span className="hw-pill warn">#{pat.tag}</span>
                              {pat.traceIds.length > 0 && (
                                <div className="hw-meta-row">
                                  {pat.traceIds.map(tid => (
                                    <button
                                      key={tid}
                                      type="button"
                                      className={`hw-chip-btn mono ${selectedTraceId === tid ? 'is-active' : ''}`}
                                      onClick={() => setSelectedTraceId(prev => prev === tid ? '' : tid)}
                                    >
                                      {zh ? '查看轨迹' : 'Trace'} {tid}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                            <p className="hw-pattern-symptom">{pat.symptom}</p>
                            {pat.evidence && pat.evidence !== pat.symptom && !pat.evidence.startsWith(pat.symptom) && (
                              <p>{pat.evidence}</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {(() => {
                      const linkedInPatterns = new Set(selectedProposal.observedPatterns.flatMap(p => p.traceIds))
                      const unlinkedTraces = selectedProposal.sourceTraceIds.filter(tid => !linkedInPatterns.has(tid))
                      if (unlinkedTraces.length === 0) return null
                      return (
                        <div className="hw-meta-row">
                          <span>{zh ? '其他来源轨迹' : 'Other source traces'}:</span>
                          {unlinkedTraces.map(tid => (
                            <button
                              key={tid}
                              type="button"
                              className={`hw-chip-btn mono ${selectedTraceId === tid ? 'is-active' : ''}`}
                              onClick={() => setSelectedTraceId(prev => prev === tid ? '' : tid)}
                            >
                              {tid}
                            </button>
                          ))}
                        </div>
                      )
                    })()}

                    {selectedTraceId && (
                      <div className="hw-trace-peek">
                        <div className="hw-card-head">
                          <div className="hw-meta-row">
                            <code className="hw-code-inline">{selectedTraceId}</code>
                            {traceDetail?.archive.title && <strong>{traceDetail.archive.title}</strong>}
                          </div>
                          <div className="hw-meta-row">
                            {onOpenTrace && (
                              <button type="button" className="hw-btn sm" onClick={() => onOpenTrace(selectedTraceId)}>
                                {zh ? '在轨迹库中打开 →' : 'Open in Traces →'}
                              </button>
                            )}
                            <button type="button" className="hw-btn sm" onClick={() => setSelectedTraceId('')}>
                              {zh ? '收起' : 'Close'}
                            </button>
                          </div>
                        </div>
                        {traceLoading && <p role="status" className="hw-meta-row">{zh ? '正在加载轨迹预览…' : 'Loading trace preview…'}</p>}
                        {traceError && <p role="alert" className="hw-alert">{traceError}</p>}
                        {!traceLoading && traceDetail && (
                          <>
                            {traceDetail.archive.note && <p className="hw-hero-summary">{traceDetail.archive.note}</p>}
                            <TraceTurnsPreview detail={traceDetail} zh={zh} maxTurns={6} />
                          </>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {actionError && <p role="alert" className="hw-alert">{actionError}</p>}

                {selectedProposal.status !== 'applied' && selectedProposal.status !== 'rejected' && (adapter.applyProposal || adapter.rejectProposal) && (
                  <section className="hw-card compact">
                    <div className="hw-approval-bar" style={{ borderTop: 'none', paddingTop: 0 }}>
                      <input
                        className="hw-input"
                        value={decisionNote}
                        onChange={e => setDecisionNote(e.target.value)}
                        aria-label={zh ? '审批备注（可选）' : 'Decision note (optional)'}
                        placeholder={zh ? '审批备注（可选）：记录采纳或拒绝原因…' : 'Optional decision note…'}
                      />
                      {adapter.applyProposal && (
                        <button
                          type="button"
                          className="hw-btn primary"
                          disabled={actionBusy || busy}
                          onClick={() => void handleProposalDecision('apply')}
                        >
                          {zh ? '应用到当前 Harness' : 'Apply to Harness'}
                        </button>
                      )}
                      {adapter.rejectProposal && (
                        <button
                          type="button"
                          className="hw-btn danger-subtle"
                          disabled={actionBusy || busy}
                          onClick={() => void handleProposalDecision('reject')}
                        >
                          {zh ? '拒绝提案' : 'Reject proposal'}
                        </button>
                      )}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {!standalone && (
        <section className="hw-card" aria-label={zh ? '已归档 Session Trace' : 'Archived session traces'}>
          <h3 className="hw-card-title">{zh ? `已归档 Session Traces (${filteredTraces.length})` : `Archived session traces (${filteredTraces.length})`}</h3>
          {filteredTraces.length === 0 ? (
            <p className="hw-meta-row">{zh ? '尚无归档 Trace。运行 farming session archive push 上传本地会话。' : 'No archived traces yet. Run farming session archive push to upload sessions.'}</p>
          ) : (
            <div className="kb-harness-trace-list">
              {filteredTraces.map(item => (
                <button
                  key={item.archiveId}
                  type="button"
                  className="hw-list-item"
                  aria-current={selectedTraceId === item.archiveId ? 'page' : undefined}
                  onClick={() => setSelectedTraceId(prev => prev === item.archiveId ? '' : item.archiveId)}
                >
                  <span className="hw-item-title">{item.title || item.sessionId}</span>
                  <span className="hw-meta-row">
                    <code className="hw-code-inline">{item.archiveId}</code> · {item.provider} · {item.sourceHost} · {fmtBytes(item.totalBytes)}
                    {item.visibility === 'private' && <span className="hw-pill warn">{zh ? '仅本人可见' : 'Private'}</span>}
                    {item.tags.map(t => <span key={t} className="hw-pill neutral">#{t}</span>)}
                  </span>
                  {item.note && <span className="hw-item-sub">{item.note}</span>}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export function KanbanHarnessEvals({
  overview,
  zh,
  initialRunId,
  onOpenProposal,
}: {
  overview: HarnessOverviewResponse
  zh: boolean
  initialRunId?: string
  onOpenProposal?: (proposalId: string) => void
}) {
  const [selectedRunId, setSelectedRunId] = useState(initialRunId || '')
  useEffect(() => {
    if (initialRunId) setSelectedRunId(initialRunId)
  }, [initialRunId])

  const selectedRun = overview.evalRuns.find(r => r.id === selectedRunId) || overview.evalRuns[0]
  const proposalById = useMemo(() => new Map(overview.proposals.map(p => [p.id, p])), [overview.proposals])

  return (
    <div className="kb-harness-stack">
      {overview.evalRuns.length === 0 ? (
        <div className="hw-empty">
          <strong>{zh ? '当前场景尚无沙箱 A/B 验证记录' : 'No sandbox A/B runs yet'}</strong>
          <p>{zh ? '在专用、已启用评测的 Farming 实例中注册用例并运行 farming harness eval run --proposal <id>，对比基线与候选的通过率、耗时和 Token 消耗。' : 'Register cases and run farming harness eval run --proposal <id> on a dedicated Farming instance configured for evaluations to compare pass rate, duration, and token use.'}</p>
        </div>
      ) : (
        <div className="hw-split">
          <nav className="hw-rail" aria-label={zh ? '沙箱验证记录' : 'Sandbox evaluation runs'}>
            <div className="hw-rail-header">
              <span>{zh ? `A/B 验证记录 (${overview.evalRuns.length})` : `A/B Runs (${overview.evalRuns.length})`}</span>
            </div>
            {overview.evalRuns.map((run) => {
              const badge = run.delta ? verdictPill(run.delta.verdict, zh) : { tone: run.status === 'failed' ? 'err' : 'neutral', text: run.status }
              const prop = run.proposalId ? proposalById.get(run.proposalId) : undefined
              return (
                <button
                  key={run.id}
                  type="button"
                  className="hw-list-item"
                  aria-current={selectedRun?.id === run.id ? 'page' : undefined}
                  onClick={() => setSelectedRunId(run.id)}
                >
                  <div className="hw-meta-row">
                    <span className={`hw-pill ${badge.tone}`}>{badge.text}</span>
                    {run.baseline && run.candidate && (
                      <span className="hw-code-inline">
                        {run.baseline.passed}/{run.baseline.total} → {run.candidate.passed}/{run.candidate.total}
                      </span>
                    )}
                  </div>
                  <span className="hw-item-title">{prop ? prop.title : run.id}</span>
                  <span className="hw-meta-row">
                    <code>{run.id}</code> · {run.runner}{run.model ? ` · ${run.model}` : ''}{run.effort ? ` · ${run.effort}` : ''}
                  </span>
                </button>
              )
            })}
          </nav>

          <div className="hw-detail">
            {selectedRun && (
              <>
                <section className="hw-card">
                  <div className="hw-card-head">
                    <div className="hw-meta-row">
                      {selectedRun.delta && (
                        <span className={`hw-pill ${verdictPill(selectedRun.delta.verdict, zh).tone}`}>
                          {verdictPill(selectedRun.delta.verdict, zh).text}
                        </span>
                      )}
                      <span className="hw-pill neutral">
                        {selectedRun.runner}{selectedRun.model ? ` · ${selectedRun.model}` : ''}{selectedRun.effort ? ` · ${selectedRun.effort}` : ''}
                      </span>
                      <code className="hw-code-inline">{selectedRun.id}</code>
                    </div>
                    {selectedRun.proposalId && onOpenProposal && (
                      <button type="button" className="hw-btn sm" onClick={() => onOpenProposal(selectedRun.proposalId!)}>
                        {zh ? '查看对应提案 →' : 'Open proposal →'}
                      </button>
                    )}
                  </div>

                  <h2 className="hw-hero-title">
                    {(selectedRun.proposalId && proposalById.get(selectedRun.proposalId)?.title) || selectedRun.id}
                  </h2>

                  {selectedRun.delta && <p className="hw-hero-summary">{selectedRun.delta.summary}</p>}
                  {selectedRun.error && <p role="alert" className="hw-alert">{selectedRun.error}</p>}

                  {selectedRun.baseline && (
                    <div className="hw-metric-grid" aria-label={zh ? '对比指标' : 'Comparison metrics'}>
                      <div className="hw-metric-card">
                        <span className="hw-metric-label">{zh ? '基线通过率' : 'Baseline pass'}</span>
                        <strong className="hw-metric-val">
                          {selectedRun.baseline.passed}/{selectedRun.baseline.total} ({fmtPct(selectedRun.baseline.passRate)})
                        </strong>
                      </div>
                      {selectedRun.candidate && (
                        <div className="hw-metric-card">
                          <span className="hw-metric-label">{zh ? '候选通过率' : 'Candidate pass'}</span>
                          <strong className="hw-metric-val">
                            {selectedRun.candidate.passed}/{selectedRun.candidate.total} ({fmtPct(selectedRun.candidate.passRate)})
                          </strong>
                        </div>
                      )}
                      <div className="hw-metric-card">
                        <span className="hw-metric-label">{zh ? '总耗时对比' : 'Duration'}</span>
                        <strong className="hw-metric-val">
                          {fmtDuration(selectedRun.baseline.totalDurationMs)}
                          {selectedRun.candidate ? ` → ${fmtDuration(selectedRun.candidate.totalDurationMs)}` : ''}
                        </strong>
                        {selectedRun.delta && (
                          <span className="hw-meta-row">{fmtSignedDuration(selectedRun.delta.durationDeltaMs)}</span>
                        )}
                      </div>
                      {(selectedRun.baseline.totalInputTokens !== undefined || selectedRun.candidate?.totalInputTokens !== undefined) && (
                        <div className="hw-metric-card">
                          <span className="hw-metric-label">{zh ? '输入 Token' : 'Input tokens'}</span>
                          <strong className="hw-metric-val">
                            {selectedRun.baseline.totalInputTokens?.toLocaleString() ?? '-'}
                            {selectedRun.candidate ? ` → ${selectedRun.candidate.totalInputTokens?.toLocaleString() ?? '-'}` : ''}
                          </strong>
                          {selectedRun.delta?.inputTokensDelta !== undefined && (
                            <span className="hw-meta-row">{fmtSignedInt(selectedRun.delta.inputTokensDelta)}</span>
                          )}
                        </div>
                      )}
                      {(selectedRun.baseline.totalOutputTokens !== undefined || selectedRun.candidate?.totalOutputTokens !== undefined) && (
                        <div className="hw-metric-card">
                          <span className="hw-metric-label">{zh ? '输出 Token' : 'Output tokens'}</span>
                          <strong className="hw-metric-val">
                            {selectedRun.baseline.totalOutputTokens?.toLocaleString() ?? '-'}
                            {selectedRun.candidate ? ` → ${selectedRun.candidate.totalOutputTokens?.toLocaleString() ?? '-'}` : ''}
                          </strong>
                          {selectedRun.delta?.outputTokensDelta !== undefined && (
                            <span className="hw-meta-row">{fmtSignedInt(selectedRun.delta.outputTokensDelta)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {selectedRun.baseline && (
                  <section className="hw-card">
                    <h3 className="hw-card-title">{zh ? '逐用例基线 vs 候选明细' : 'Per-case Baseline vs Candidate breakdown'}</h3>
                    {selectedRun.baseline.results.map((baseRes) => {
                      const candRes = selectedRun.candidate?.results.find(r => r.caseId === baseRes.caseId)
                      return (
                        <div key={baseRes.caseId} className="hw-case-card">
                          <div className="hw-card-head">
                            <div className="hw-meta-row">
                              <strong>{baseRes.caseTitle}</strong>
                              <span className="hw-pill neutral">{baseRes.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                            </div>
                            <div className="hw-meta-row">
                              <span className={`hw-pill ${baseRes.passed ? 'ok' : 'err'}`}>
                                {zh ? '基线' : 'Base'}: {baseRes.passed ? 'PASS' : 'FAIL'} · {fmtDuration(baseRes.durationMs)}
                              </span>
                              {candRes && (
                                <span className={`hw-pill ${candRes.passed ? 'ok' : 'err'}`}>
                                  {zh ? '候选' : 'Cand'}: {candRes.passed ? 'PASS' : 'FAIL'} · {fmtDuration(candRes.durationMs)}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="hw-arm-grid">
                            <div className="hw-arm-col">
                              <div className="hw-meta-row">
                                <strong>{zh ? '基线（现行规范）' : 'Baseline'}</strong>
                                <span>· diff {baseRes.diffLines}L / {baseRes.changedFiles.length}F</span>
                              </div>
                              {baseRes.error && <p role="alert" className="hw-alert">{baseRes.error}</p>}
                              <ul className="hw-check-list">
                                {baseRes.checks.map(c => (
                                  <li key={c.name} className="hw-check-row">
                                    <span className={`hw-check-icon ${c.passed ? 'is-pass' : 'is-fail'}`}>{c.passed ? '✓' : '✗'}</span>
                                    <span><code className="hw-code-inline">{c.name}</code> {c.detail}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                            {candRes && (
                              <div className="hw-arm-col">
                                <div className="hw-meta-row">
                                  <strong>{zh ? '候选（叠加提案）' : 'Candidate'}</strong>
                                  <span>· diff {candRes.diffLines}L / {candRes.changedFiles.length}F</span>
                                </div>
                                {candRes.error && <p role="alert" className="hw-alert">{candRes.error}</p>}
                                <ul className="hw-check-list">
                                  {candRes.checks.map(c => (
                                    <li key={c.name} className="hw-check-row">
                                      <span className={`hw-check-icon ${c.passed ? 'is-pass' : 'is-fail'}`}>{c.passed ? '✓' : '✗'}</span>
                                      <span><code className="hw-code-inline">{c.name}</code> {c.detail}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <section className="hw-card" aria-label={zh ? '已注册沙箱用例' : 'Registered sandbox eval cases'}>
        <div className="hw-card-head">
          <h3 className="hw-card-title">{zh ? `沙箱评测用例库 (${overview.evalCases.length})` : `Sandbox eval cases (${overview.evalCases.length})`}</h3>
          <span className="hw-meta-row">{zh ? '工作区快照与密封检查' : 'Workspace snapshots and sealed checks'}</span>
        </div>
        {overview.evalCases.length === 0 ? (
          <p className="hw-meta-row">{zh ? '尚无评测用例。运行 farming harness eval case add 注册用例。' : 'No eval cases yet. Run farming harness eval case add to register one.'}</p>
        ) : (
          <ul className="hw-pattern-list">
            {overview.evalCases.map(c => (
              <li key={c.id} className="hw-pattern-item">
                <div className="hw-meta-row">
                  <code className="hw-code-inline">{c.id}</code>
                  <strong>{c.title}</strong>
                  <span className="hw-pill neutral">{c.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                  <span>{c.repoSource.type} · {c.sealedChecks.commands.length} cmds · {c.sealedChecks.fileChecks.length} file checks</span>
                </div>
                {c.summary && <p>{c.summary}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
