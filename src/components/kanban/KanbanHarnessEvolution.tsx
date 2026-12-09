import { useEffect, useMemo, useState } from 'react'
import type { KanbanDataAdapter } from '@/lib/kanban/adapter'
import {
  buildLineDiff,
  type HarnessOverviewResponse,
  type HarnessProposal,
  type SandboxEvalRun,
} from '../../../shared/harness-loop'
import type { SessionArchiveDetailResponse } from '../../../shared/session-archive'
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

function TraceTurnsPreview({ detail, zh, maxTurns = 12 }: { detail: SessionArchiveDetailResponse; zh: boolean; maxTurns?: number }) {
  const [expanded, setExpanded] = useState(false)
  const turns = detail.preview?.turns || []
  const shown = expanded ? turns : turns.slice(-maxTurns)

  return (
    <div className="hw-turns">
      {detail.preview?.note && (
        <span className="hw-meta-row">{detail.preview.note}</span>
      )}
      {turns.length > maxTurns && !expanded && (
        <div>
          <button type="button" className="hw-btn sm" onClick={() => setExpanded(true)}>
            {zh ? `展开全部 ${turns.length} 轮摘要（当前显示最近 ${maxTurns} 轮）` : `Show all ${turns.length} turns (showing last ${maxTurns})`}
          </button>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="hw-meta-row">{zh ? '该归档暂无可预览对话轮次（原始文件已完整保留）。' : 'No previewable turns parsed (raw files preserved losslessly).'}</p>
      ) : (
        shown.map((turn, idx) => <TraceTurnCard key={idx} turn={turn} zh={zh} />)
      )}
    </div>
  )
}

export function HarnessTracesView({
  overview,
  adapter,
  zh,
  initialTraceId,
  onOpenProposal,
}: {
  overview: HarnessOverviewResponse
  adapter: KanbanDataAdapter
  zh: boolean
  initialTraceId?: string
  onOpenProposal?: (proposalId: string) => void
}) {
  const [activeTag, setActiveTag] = useState('')
  const [query, setQuery] = useState('')
  const [selectedTraceId, setSelectedTraceId] = useState(initialTraceId || '')
  const [detail, setDetail] = useState<SessionArchiveDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (initialTraceId) setSelectedTraceId(initialTraceId)
  }, [initialTraceId])

  const filteredTraces = useMemo(() => {
    const q = query.trim().toLowerCase()
    return overview.archiveStats.recent.filter((item) => {
      if (activeTag && !item.tags.includes(activeTag)) return false
      if (!q) return true
      return (
        item.archiveId.toLowerCase().includes(q)
        || (item.title || '').toLowerCase().includes(q)
        || (item.note || '').toLowerCase().includes(q)
        || item.tags.some(t => t.toLowerCase().includes(q))
      )
    })
  }, [overview.archiveStats.recent, activeTag, query])

  const activeTrace = filteredTraces.find(t => t.archiveId === selectedTraceId) || filteredTraces[0]
  const activeTraceId = activeTrace?.archiveId || ''

  useEffect(() => {
    if (!activeTraceId || !adapter.archiveDetail) {
      setDetail(null)
      setError('')
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError('')
    adapter.archiveDetail(activeTraceId, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then((res) => { if (!controller.signal.aborted) setDetail(res) })
      .catch((err) => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [adapter, activeTraceId])

  const relatedProposals = useMemo(() => {
    if (!activeTraceId) return []
    return overview.proposals.filter(p => p.sourceTraceIds.includes(activeTraceId))
  }, [overview.proposals, activeTraceId])

  if (overview.archiveStats.recent.length === 0) {
    return (
      <div className="hw-empty">
        <strong>{zh ? '当前场景还没有归档 Session 轨迹' : 'No archived session traces in this scenario yet'}</strong>
        <p>{zh ? '点击右上角「上传 CLI」把本地高摩擦会话私密同步上来，即可开始打标与 Harness 提炼。' : 'Click "Upload CLI" in the top bar to archive local sessions privately and start distilling Harness rules.'}</p>
      </div>
    )
  }

  return (
    <div>
      <div className="hw-toolbar">
        <div className="hw-search">
          <input
            type="search"
            className="hw-input"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={zh ? '搜索轨迹标题、备注、ID 或标签…' : 'Search trace title, note, ID, or tag…'}
          />
        </div>
        {overview.archiveStats.tags.length > 0 && (
          <div className="hw-meta-row" role="group" aria-label={zh ? '按标签筛选轨迹' : 'Filter traces by tag'}>
            <button
              type="button"
              className={`hw-chip-btn ${activeTag === '' ? 'is-active' : ''}`}
              onClick={() => setActiveTag('')}
            >
              {zh ? `全部 (${overview.archiveStats.total})` : `All (${overview.archiveStats.total})`}
            </button>
            {overview.archiveStats.tags.slice(0, 10).map(t => (
              <button
                key={t.tag}
                type="button"
                className={`hw-chip-btn ${activeTag === t.tag ? 'is-active' : ''}`}
                onClick={() => setActiveTag(prev => prev === t.tag ? '' : t.tag)}
              >
                #{t.tag} <span>({t.count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="hw-split is-wide-rail">
        <nav className="hw-rail" aria-label={zh ? '归档轨迹列表' : 'Archived traces'}>
          <div className="hw-rail-header">
            <span>{zh ? `已归档会话 (${filteredTraces.length})` : `Archived sessions (${filteredTraces.length})`}</span>
          </div>
          {filteredTraces.map(item => (
            <button
              key={item.archiveId}
              type="button"
              className="hw-list-item"
              aria-current={activeTraceId === item.archiveId ? 'page' : undefined}
              onClick={() => setSelectedTraceId(item.archiveId)}
            >
              <span className="hw-item-title">{item.title || item.sessionId}</span>
              <div className="hw-meta-row">
                <span className="hw-pill neutral">{item.provider.toUpperCase()}</span>
                <span>{fmtBytes(item.totalBytes)}</span>
                {item.visibility === 'private' && (
                  <span className="hw-pill warn">{zh ? '仅本人可见' : 'Private'}</span>
                )}
              </div>
              {item.note && <span className="hw-item-sub">{item.note}</span>}
              {item.tags.length > 0 && (
                <div className="hw-meta-row">
                  {item.tags.slice(0, 4).map(t => (
                    <span key={t} className="hw-pill neutral">#{t}</span>
                  ))}
                  {item.tags.length > 4 && <span>+{item.tags.length - 4}</span>}
                </div>
              )}
            </button>
          ))}
        </nav>

        <div className="hw-detail">
          {activeTrace ? (
            <>
              <section className="hw-card">
                <div className="hw-card-head">
                  <h2 className="hw-hero-title">{activeTrace.title || activeTrace.sessionId}</h2>
                  {activeTrace.visibility === 'private' && (
                    <span className="hw-pill warn">{zh ? '仅本人可见' : 'Private'}</span>
                  )}
                </div>
                <div className="hw-meta-row">
                  <code className="hw-code-inline">{activeTrace.archiveId}</code>
                  <span className="hw-pill neutral">{activeTrace.provider.toUpperCase()}</span>
                  <span>{activeTrace.sourceHost}</span>
                  <span>· {fmtBytes(activeTrace.totalBytes)}</span>
                  {detail?.fileRoles?.length ? <span>· {zh ? '原始文件' : 'Files'}: {detail.fileRoles.join(', ')}</span> : null}
                </div>
                {detail?.archive.workspace && (
                  <div className="hw-meta-row">
                    <span>{zh ? '工作目录' : 'Workspace'}:</span>
                    <code className="hw-code-inline">{detail.archive.workspace}</code>
                  </div>
                )}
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
                        onClick={() => setActiveTag(prev => prev === t ? '' : t)}
                      >
                        #{t}
                      </button>
                    ))}
                  </div>
                )}
                {relatedProposals.length > 0 && onOpenProposal && (
                  <div className="hw-meta-row">
                    <span>{zh ? '已提炼提案' : 'Distilled proposals'}:</span>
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
                  <span className="hw-meta-row">{zh ? '只读保真归档 · 最佳努力预览' : 'Immutable raw archive · Best-effort preview'}</span>
                </div>
                {loading && <p role="status" className="hw-meta-row">{zh ? '正在加载轨迹预览…' : 'Loading trace preview…'}</p>}
                {error && <p role="alert" className="hw-alert">{error}</p>}
                {!loading && detail && <TraceTurnsPreview detail={detail} zh={zh} maxTurns={14} />}
              </section>
            </>
          ) : (
            <div className="hw-empty">
              <p>{zh ? '没有匹配筛选条件的轨迹。' : 'No traces match the current filter.'}</p>
            </div>
          )}
        </div>
      </div>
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
          <p>{zh ? '注册评测用例后运行 farming harness eval run --proposal <id>，即可在零泄漏沙箱中对比基线与候选 Harness 的通过率、耗时和 Token 消耗。' : 'Register eval cases and run farming harness eval run --proposal <id> to compare baseline vs candidate Harness in a zero-leak sandbox.'}</p>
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
          <span className="hw-meta-row">{zh ? '零泄漏单提交快照 + 密封检查' : 'Zero-leak single-commit snapshots + sealed checks'}</span>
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
