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

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function fmtPct(rate: number): string {
  return `${Math.round(rate * 100)}%`
}

function proposalStatusBadge(status: HarnessProposal['status'], zh: boolean) {
  if (status === 'applied') return { cls: 'kb-out-resolved', text: zh ? '已应用' : 'Applied' }
  if (status === 'verified') return { cls: 'kb-stage-pill st-verify', text: zh ? '沙箱已验证' : 'Verified' }
  if (status === 'rejected') return { cls: 'kb-harness-err', text: zh ? '已拒绝' : 'Rejected' }
  return { cls: 'kb-prio-low', text: zh ? '待验证草稿' : 'Draft' }
}

function verdictBadge(verdict: NonNullable<SandboxEvalRun['delta']>['verdict'], zh: boolean) {
  if (verdict === 'improved') return { cls: 'kb-out-resolved', text: zh ? '效果提升' : 'Improved' }
  if (verdict === 'regressed') return { cls: 'kb-harness-err', text: zh ? '效果退化' : 'Regressed' }
  if (verdict === 'inconclusive') return { cls: 'kb-stalled-pill', text: zh ? '待定' : 'Inconclusive' }
  return { cls: 'kb-prio-low', text: zh ? '持平' : 'Neutral' }
}

export function KanbanHarnessDistillation({
  overview,
  adapter,
  zh,
  busy,
  onMutated,
  onOpenEvalRun,
}: {
  overview: HarnessOverviewResponse
  adapter: KanbanDataAdapter
  zh: boolean
  busy: boolean
  onMutated: () => void
  onOpenEvalRun: (runId: string) => void
}) {
  const [selectedProposalId, setSelectedProposalId] = useState('')
  const [activeTag, setActiveTag] = useState('')
  const [selectedTraceId, setSelectedTraceId] = useState('')
  const [traceDetail, setTraceDetail] = useState<SessionArchiveDetailResponse | null>(null)
  const [traceLoading, setTraceLoading] = useState(false)
  const [traceError, setTraceError] = useState('')
  const [diffMode, setDiffMode] = useState<'rendered' | 'diff'>('rendered')
  const [decisionNote, setDecisionNote] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  const selectedProposal = overview.proposals.find(p => p.id === selectedProposalId) || overview.proposals[0]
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

  return <div className="kb-harness-stack">
    <section className="kb-harness-summary-strip" aria-label={zh ? '归档轨迹概览' : 'Archived traces summary'}>
      <div className="kb-harness-stat">
        <span className="kb-harness-stat-label">{zh ? '归档 Trace' : 'Archived traces'}</span>
        <strong>{overview.archiveStats.total}</strong>
      </div>
      <div className="kb-harness-stat">
        <span className="kb-harness-stat-label">{zh ? '已打标/备注' : 'Curated'}</span>
        <strong>{overview.archiveStats.curated}</strong>
      </div>
      <div className="kb-harness-stat">
        <span className="kb-harness-stat-label">{zh ? '提炼提案' : 'Proposals'}</span>
        <strong>{overview.proposals.length}</strong>
      </div>
      <div className="kb-harness-stat">
        <span className="kb-harness-stat-label">{zh ? '沙箱验证' : 'Eval runs'}</span>
        <strong>{overview.evalRuns.length}</strong>
      </div>
    </section>

    {overview.archiveStats.tags.length > 0 && <div className="kb-harness-tag-row" role="group" aria-label={zh ? '按标签筛选轨迹' : 'Filter traces by tag'}>
      <button type="button" className={activeTag === '' ? 'kb-btn sm is-active' : 'kb-btn sm'} onClick={() => setActiveTag('')}>
        {zh ? '全部标签' : 'All tags'}
      </button>
      {overview.archiveStats.tags.slice(0, 12).map(t => (
        <button key={t.tag} type="button" className={activeTag === t.tag ? 'kb-btn sm is-active' : 'kb-btn sm'}
          onClick={() => setActiveTag(prev => prev === t.tag ? '' : t.tag)}>
          #{t.tag} ({t.count})
        </button>
      ))}
    </div>}

    <div className="kanban-guide-layout">
      <nav aria-label={zh ? '提炼提案列表' : 'Distilled proposals'}>
        <p className="kb-contribution-meta">{zh ? 'Agent 提炼的 Harness 提案' : 'Distilled Harness proposals'}</p>
        {overview.proposals.length === 0 && <p className="kb-empty">{zh ? '尚无提炼提案。运行 farming harness proposal create 提交提案。' : 'No proposals yet. Run farming harness proposal create to submit one.'}</p>}
        {overview.proposals.map((proposal) => {
          const badge = proposalStatusBadge(proposal.status, zh)
          return <button key={proposal.id} type="button" className="kb-agent-row kb-harness-list-item"
            aria-current={selectedProposal?.id === proposal.id ? 'page' : undefined}
            onClick={() => { setSelectedProposalId(proposal.id); setActionError('') }}>
            <span className="kb-harness-item-title">{proposal.title}</span>
            <span className="kb-harness-item-meta">
              <span className="kb-badge kb-prio-low">{proposal.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
              {proposal.visibility === 'private' && <span className="kb-badge kb-stalled-pill">{zh ? '仅本人可见' : 'Private'}</span>}
              {proposal.scenario && proposal.scenario !== 'default' && <span className="kb-badge kb-prio-low">{proposal.scenario}</span>}
              <span className={`kb-badge ${badge.cls}`}>{badge.text}</span>
              <span>{proposal.targetSlug} · {proposal.sourceTraceIds.length} traces</span>
            </span>
          </button>
        })}
      </nav>

      <div className="kanban-guide-content">
        {selectedProposal ? <>
          <div className="kb-harness-detail-head">
            <h3>{selectedProposal.title}</h3>
            <div className="kb-harness-item-meta">
              <span className="kb-badge kb-prio-low">{selectedProposal.scope === 'general' ? (zh ? '通用能力' : 'General') : (zh ? '看板流程' : 'Kanban')}</span>
              <span className={`kb-badge ${proposalStatusBadge(selectedProposal.status, zh).cls}`}>
                {proposalStatusBadge(selectedProposal.status, zh).text}
              </span>
              <span className="kb-contribution-meta">
                {selectedProposal.id} · {zh ? '目标章节' : 'Target'}: <code>{selectedProposal.targetSlug}</code> · {selectedProposal.createdBy}
              </span>
            </div>
          </div>

          {selectedProposal.summary && <p>{selectedProposal.summary}</p>}

          {selectedProposal.observedPatterns.length > 0 && <section className="kb-harness-card">
            <h4>{zh ? '观察到的反馈与问题模式' : 'Observed feedback & friction patterns'}</h4>
            <ul className="kb-harness-pattern-list">
              {selectedProposal.observedPatterns.map((pat, index) => (
                <li key={`${pat.tag}-${index}`}>
                  <div className="kb-harness-item-meta">
                    <span className="kb-badge kb-stalled-pill">#{pat.tag}</span>
                    <strong>{pat.symptom}</strong>
                  </div>
                  {pat.evidence && pat.evidence !== pat.symptom && !pat.evidence.startsWith(pat.symptom) && (
                    <p className="kb-contribution-meta">{pat.evidence}</p>
                  )}
                  {pat.traceIds.length > 0 && <div className="kb-harness-chip-row">
                    {pat.traceIds.map(tid => (
                      <button key={tid} type="button" className="kb-agent-link" onClick={() => setSelectedTraceId(tid)}>
                        {tid}
                      </button>
                    ))}
                  </div>}
                </li>
              ))}
            </ul>
          </section>}

          {selectedProposal.sourceTraceIds.length > 0 && <div className="kb-harness-chip-row">
            <span className="kb-contribution-meta">{zh ? '来源 Trace' : 'Source traces'}:</span>
            {selectedProposal.sourceTraceIds.map(tid => (
              <button key={tid} type="button" className={selectedTraceId === tid ? 'kb-btn sm is-active' : 'kb-btn sm'}
                onClick={() => setSelectedTraceId(prev => prev === tid ? '' : tid)}>
                {tid}
              </button>
            ))}
          </div>}

          <section className="kb-harness-card">
            <div className="kanban-action-row">
              <h4>{zh ? '提炼出的规范内容' : 'Distilled Harness content'}</h4>
              <div className="kanban-action-row">
                <button type="button" className={diffMode === 'rendered' ? 'kb-btn sm is-active' : 'kb-btn sm'} onClick={() => setDiffMode('rendered')}>
                  {zh ? '预览' : 'Preview'}
                </button>
                <button type="button" className={diffMode === 'diff' ? 'kb-btn sm is-active' : 'kb-btn sm'} onClick={() => setDiffMode('diff')}>
                  {zh ? '变更对比' : 'Diff'}
                </button>
              </div>
            </div>
            {diffMode === 'rendered'
              ? <div className="code-agent-transcript-assistant code-markdown-preview"><MarkdownSurface>{selectedProposal.proposedBodyMd}</MarkdownSurface></div>
              : <pre className="kb-harness-diff">{buildLineDiff(selectedProposal.baseBodyMd, selectedProposal.proposedBodyMd).map((line, idx) => (
                <div key={idx} className={`kb-diff-line is-${line.kind}`}>
                  {line.kind === 'add' ? '+ ' : line.kind === 'del' ? '- ' : '  '}{line.text}
                </div>
              ))}</pre>}
          </section>

          {(selectedProposal.rationale || selectedProposal.nonGoals) && <section className="kb-harness-card">
            {selectedProposal.rationale && <p><strong>{zh ? '依据' : 'Rationale'}:</strong> {selectedProposal.rationale}</p>}
            {selectedProposal.nonGoals && <p><strong>{zh ? '防过拟合边界' : 'Non-goals'}:</strong> {selectedProposal.nonGoals}</p>}
          </section>}

          {selectedProposal.latestEvalRunId && <div className="kanban-action-row">
            <span className="kb-contribution-meta">{zh ? '最近沙箱验证' : 'Latest sandbox eval'}:</span>
            <button type="button" className="kb-btn sm" onClick={() => onOpenEvalRun(selectedProposal.latestEvalRunId!)}>
              {selectedProposal.latestEvalRunId} →
            </button>
          </div>}

          {actionError && <p role="alert">{actionError}</p>}

          {selectedProposal.status !== 'applied' && selectedProposal.status !== 'rejected' && (adapter.applyProposal || adapter.rejectProposal) && (
            <div className="kanban-form">
              <label className="kb-field">
                {zh ? '审批备注（可选）' : 'Decision note (optional)'}
                <input className="kb-input" value={decisionNote} onChange={e => setDecisionNote(e.target.value)}
                  placeholder={zh ? '记录采纳或拒绝原因…' : 'Reason for applying or rejecting…'} />
              </label>
              <div className="kanban-action-row">
                {adapter.applyProposal && <button type="button" className="kb-btn primary" disabled={actionBusy || busy}
                  onClick={() => void handleProposalDecision('apply')}>
                  {zh ? '应用到当前 Harness' : 'Apply to Harness'}
                </button>}
                {adapter.rejectProposal && <button type="button" className="kb-btn" disabled={actionBusy || busy}
                  onClick={() => void handleProposalDecision('reject')}>
                  {zh ? '拒绝提案' : 'Reject proposal'}
                </button>}
              </div>
            </div>
          )}

          {selectedProposal.appliedRevNo && <p className="kb-contribution-meta">
            {zh ? `已应用至 ${selectedProposal.targetSlug} (rev ${selectedProposal.appliedRevNo})` : `Applied to ${selectedProposal.targetSlug} (rev ${selectedProposal.appliedRevNo})`}
            {selectedProposal.decisionNote ? ` · ${selectedProposal.decisionNote}` : ''}
          </p>}
        </> : <p className="kb-empty">{zh ? '选择左侧提案查看详情，或查看下方已归档的 Trace。' : 'Select a proposal or inspect archived traces below.'}</p>}
      </div>
    </div>

    <section className="kb-harness-card" aria-label={zh ? '已归档 Session Trace' : 'Archived session traces'}>
      <h4>{zh ? `已归档 Session Traces (${filteredTraces.length})` : `Archived session traces (${filteredTraces.length})`}</h4>
      {filteredTraces.length === 0
        ? <p className="kb-empty">{zh ? '尚无归档 Trace。运行 farming session archive push 上传本地会话。' : 'No archived traces yet. Run farming session archive push to upload sessions.'}</p>
        : <div className="kb-harness-trace-list">
          {filteredTraces.map(item => (
            <button key={item.archiveId} type="button" className="kb-agent-row kb-harness-list-item"
              aria-current={selectedTraceId === item.archiveId ? 'page' : undefined}
              onClick={() => setSelectedTraceId(prev => prev === item.archiveId ? '' : item.archiveId)}>
              <span className="kb-harness-item-title">{item.title || item.sessionId}</span>
              <span className="kb-harness-item-meta">
                <code>{item.archiveId}</code> · {item.provider} · {item.sourceHost} · {fmtBytes(item.totalBytes)}
                {item.visibility === 'private' && <span className="kb-badge kb-stalled-pill">{zh ? '仅本人可见' : 'Private'}</span>}
                {item.scenario && item.scenario !== 'default' && <span className="kb-badge kb-prio-low">{item.scenario}</span>}
                {item.tags.map(t => <span key={t} className="kb-badge kb-prio-low">#{t}</span>)}
              </span>
              {item.note && <span className="kb-contribution-meta">{item.note}</span>}
            </button>
          ))}
        </div>}

      {traceLoading && <p role="status">{zh ? '正在加载轨迹预览…' : 'Loading trace preview…'}</p>}
      {traceError && <p role="alert">{traceError}</p>}
      {traceDetail && <div className="kb-harness-trace-preview">
        <p className="kb-contribution-meta">
          <code>{traceDetail.archive.archiveId}</code> · {traceDetail.archive.workspace || '-'} · {zh ? '原始文件' : 'Files'}: {traceDetail.fileRoles.join(', ')}
        </p>
        {traceDetail.archive.note && <p><strong>{zh ? '备注' : 'Note'}:</strong> {traceDetail.archive.note}</p>}
        {traceDetail.preview?.note && <p className="kb-contribution-meta">{traceDetail.preview.note}</p>}
        {traceDetail.preview && traceDetail.preview.turns.length > 0 && <ol className="kb-harness-turns">
          {traceDetail.preview.turns.slice(-8).map((turn, idx) => (
            <li key={idx}>
              <span className="kb-badge kb-prio-low">{turn.role}</span>
              <span>{turn.text}</span>
            </li>
          ))}
        </ol>}
      </div>}
    </section>
  </div>
}

export function KanbanHarnessEvals({
  overview,
  zh,
  initialRunId,
}: {
  overview: HarnessOverviewResponse
  zh: boolean
  initialRunId?: string
}) {
  const [selectedRunId, setSelectedRunId] = useState(initialRunId || '')
  useEffect(() => {
    if (initialRunId) setSelectedRunId(initialRunId)
  }, [initialRunId])

  const selectedRun = overview.evalRuns.find(r => r.id === selectedRunId) || overview.evalRuns[0]

  return <div className="kb-harness-stack">
    <div className="kanban-guide-layout">
      <nav aria-label={zh ? '沙箱验证记录' : 'Sandbox evaluation runs'}>
        <p className="kb-contribution-meta">{zh ? `沙箱 A/B 验证记录 (${overview.evalRuns.length})` : `Sandbox A/B runs (${overview.evalRuns.length})`}</p>
        {overview.evalRuns.length === 0 && <p className="kb-empty">{zh ? '尚无验证记录。运行 farming harness eval run 执行沙箱对比。' : 'No eval runs yet. Run farming harness eval run to execute A/B verification.'}</p>}
        {overview.evalRuns.map((run) => {
          const badge = run.delta ? verdictBadge(run.delta.verdict, zh) : { cls: 'kb-prio-low', text: run.status }
          return <button key={run.id} type="button" className="kb-agent-row kb-harness-list-item"
            aria-current={selectedRun?.id === run.id ? 'page' : undefined}
            onClick={() => setSelectedRunId(run.id)}>
            <span className="kb-harness-item-title">{run.id}</span>
            <span className="kb-harness-item-meta">
              <span className={`kb-badge ${badge.cls}`}>{badge.text}</span>
              <span>{run.runner}{run.model ? ` · ${run.model}` : ''}</span>
            </span>
          </button>
        })}
      </nav>

      <div className="kanban-guide-content">
        {selectedRun ? <>
          <div className="kb-harness-detail-head">
            <h3>{selectedRun.id}</h3>
            <div className="kb-harness-item-meta">
              {selectedRun.delta && <span className={`kb-badge ${verdictBadge(selectedRun.delta.verdict, zh).cls}`}>
                {verdictBadge(selectedRun.delta.verdict, zh).text}
              </span>}
              <span className="kb-contribution-meta">
                {selectedRun.runner}{selectedRun.model ? ` · ${selectedRun.model}` : ''}{selectedRun.effort ? ` · ${selectedRun.effort}` : ''}
                {selectedRun.proposalId ? ` · ${zh ? '提案' : 'Proposal'} ${selectedRun.proposalId}` : ''}
              </span>
            </div>
          </div>

          {selectedRun.delta && <p><strong>{selectedRun.delta.summary}</strong></p>}
          {selectedRun.error && <p role="alert">{selectedRun.error}</p>}

          {selectedRun.baseline && <section className="kb-harness-summary-strip" aria-label={zh ? '对比指标' : 'Comparison metrics'}>
            <div className="kb-harness-stat">
              <span className="kb-harness-stat-label">{zh ? '基线通过率' : 'Baseline pass'}</span>
              <strong>{selectedRun.baseline.passed}/{selectedRun.baseline.total} ({fmtPct(selectedRun.baseline.passRate)})</strong>
            </div>
            {selectedRun.candidate && <div className="kb-harness-stat">
              <span className="kb-harness-stat-label">{zh ? '候选通过率' : 'Candidate pass'}</span>
              <strong>{selectedRun.candidate.passed}/{selectedRun.candidate.total} ({fmtPct(selectedRun.candidate.passRate)})</strong>
            </div>}
            <div className="kb-harness-stat">
              <span className="kb-harness-stat-label">{zh ? '耗时对比' : 'Duration'}</span>
              <strong>
                {fmtDuration(selectedRun.baseline.totalDurationMs)}
                {selectedRun.candidate ? ` -> ${fmtDuration(selectedRun.candidate.totalDurationMs)}` : ''}
              </strong>
            </div>
            {(selectedRun.baseline.totalInputTokens !== undefined || selectedRun.candidate?.totalInputTokens !== undefined) && (
              <div className="kb-harness-stat">
                <span className="kb-harness-stat-label">{zh ? '输入 Token' : 'Input tokens'}</span>
                <strong>
                  {selectedRun.baseline.totalInputTokens ?? '-'}
                  {selectedRun.candidate ? ` -> ${selectedRun.candidate.totalInputTokens ?? '-'}` : ''}
                </strong>
              </div>
            )}
            {(selectedRun.baseline.totalOutputTokens !== undefined || selectedRun.candidate?.totalOutputTokens !== undefined) && (
              <div className="kb-harness-stat">
                <span className="kb-harness-stat-label">{zh ? '输出 Token' : 'Output tokens'}</span>
                <strong>
                  {selectedRun.baseline.totalOutputTokens ?? '-'}
                  {selectedRun.candidate ? ` -> ${selectedRun.candidate.totalOutputTokens ?? '-'}` : ''}
                </strong>
              </div>
            )}
          </section>}

          {selectedRun.baseline && <section className="kb-harness-card">
            <h4>{zh ? '逐用例检查明细' : 'Per-case check breakdown'}</h4>
            <div className="kb-harness-case-grid">
              {selectedRun.baseline.results.map((baseRes) => {
                const candRes = selectedRun.candidate?.results.find(r => r.caseId === baseRes.caseId)
                return <div key={baseRes.caseId} className="kb-harness-case-row">
                  <div className="kb-harness-item-meta">
                    <strong>{baseRes.caseTitle}</strong>
                    <span className="kb-badge kb-prio-low">{baseRes.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                    <span className={`kb-badge ${baseRes.passed ? 'kb-out-resolved' : 'kb-harness-err'}`}>
                      {zh ? '基线' : 'Base'}: {baseRes.passed ? 'PASS' : 'FAIL'} ({fmtDuration(baseRes.durationMs)})
                    </span>
                    {candRes && <span className={`kb-badge ${candRes.passed ? 'kb-out-resolved' : 'kb-harness-err'}`}>
                      {zh ? '候选' : 'Cand'}: {candRes.passed ? 'PASS' : 'FAIL'} ({fmtDuration(candRes.durationMs)})
                    </span>}
                  </div>
                  <div className="kb-harness-check-cols">
                    <div>
                      <p className="kb-contribution-meta">{zh ? '基线检查' : 'Baseline checks'} · diff {baseRes.diffLines}L / {baseRes.changedFiles.length}F</p>
                      {baseRes.error && <p role="alert">{baseRes.error}</p>}
                      <ul>{baseRes.checks.map(c => <li key={c.name}>{c.passed ? 'PASS' : 'FAIL'} · <code>{c.name}</code>: {c.detail}</li>)}</ul>
                    </div>
                    {candRes && <div>
                      <p className="kb-contribution-meta">{zh ? '候选检查' : 'Candidate checks'} · diff {candRes.diffLines}L / {candRes.changedFiles.length}F</p>
                      {candRes.error && <p role="alert">{candRes.error}</p>}
                      <ul>{candRes.checks.map(c => <li key={c.name}>{c.passed ? 'PASS' : 'FAIL'} · <code>{c.name}</code>: {c.detail}</li>)}</ul>
                    </div>}
                  </div>
                </div>
              })}
            </div>
          </section>}
        </> : <p className="kb-empty">{zh ? '选择左侧沙箱验证记录查看对比详情。' : 'Select an evaluation run to inspect baseline vs candidate details.'}</p>}
      </div>
    </div>

    <section className="kb-harness-card" aria-label={zh ? '已注册沙箱用例' : 'Registered sandbox eval cases'}>
      <h4>{zh ? `沙箱评测用例 (${overview.evalCases.length})` : `Sandbox eval cases (${overview.evalCases.length})`}</h4>
      {overview.evalCases.length === 0
        ? <p className="kb-empty">{zh ? '尚无评测用例。运行 farming harness eval case add 注册用例。' : 'No eval cases yet. Run farming harness eval case add to register one.'}</p>
        : <ul className="kb-harness-pattern-list">
          {overview.evalCases.map(c => (
            <li key={c.id}>
              <div className="kb-harness-item-meta">
                <code>{c.id}</code>
                <strong>{c.title}</strong>
                <span className="kb-badge kb-prio-low">{c.scope === 'general' ? (zh ? '通用' : 'General') : 'Kanban'}</span>
                <span className="kb-contribution-meta">
                  {c.repoSource.type} · {c.sealedChecks.commands.length} cmds · {c.sealedChecks.fileChecks.length} file checks
                  {c.sourceTraceIds.length ? ` · traces: ${c.sourceTraceIds.join(', ')}` : ''}
                </span>
              </div>
              {c.summary && <p className="kb-contribution-meta">{c.summary}</p>}
            </li>
          ))}
        </ul>}
    </section>
  </div>
}
