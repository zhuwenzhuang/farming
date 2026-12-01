import { useAcpRevisionInterest } from '@/lib/acp-revision-interest'
import { useEffect, useRef, useState } from 'react'
import { appPath } from '@/lib/base-path'
import { CloseGlyph } from '@/components/IconGlyphs'
import { AgentTranscriptReadOnly, SubagentSessionStatus, SubagentStopButton } from './AgentTranscriptPane'
import { projectAcpTranscript, type AgentTranscript } from './acp/acp-entry-projection'
import type { RelatedSessionTarget } from './related-session-navigation'
import { codeCopyForLanguage } from './copy'
import { CollaborationAgentIcon } from './CollaborationAgentIcon'
import { TranscriptAgentLinks } from './TranscriptAgentLinks'
import { AcpSessionNotices } from './acp/AcpSessionNotices'
import type { AcpNotice } from '../../../shared/acp-notice'

export function RelatedSessionPanel({ target, active, refreshSignal, onClose, language, onQuoteInParent }: {
  target: RelatedSessionTarget
  active: boolean
  refreshSignal: number
  onClose: () => void
  onQuoteInParent?: (text: string) => void
  language: string
}) {
  useAcpRevisionInterest(target.parentAgentId, active)
  const [transcript, setTranscript] = useState<AgentTranscript | null>(null)
  const [notices, setNotices] = useState<AcpNotice[]>([])
  const [error, setError] = useState('')
  const [stopError, setStopError] = useState('')
  const [stopping, setStopping] = useState(false)
  const [cursors, setCursors] = useState<string[]>([''])
  const cursor = cursors[cursors.length - 1] || ''
  const limit = 24
  const [readVersion, setReadVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const epochRef = useRef(target.runtimeEpoch || '')
  const closeRef = useRef<HTMLButtonElement>(null)
  const chinese = language === 'zh-CN' || language === 'zh'
  const copy = codeCopyForLanguage(chinese ? 'zh' : 'en')
  const stopSubagent = async () => {
    const response = await fetch(appPath(`/api/agents/${encodeURIComponent(target.parentAgentId)}/acp-subagents/${encodeURIComponent(target.sessionId)}/cancel?runtimeEpoch=${encodeURIComponent(epochRef.current)}`), { method: 'POST', signal: AbortSignal.timeout(15000) })
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(typeof payload.error === 'string' ? payload.error : undefined)
    }
    setReadVersion(value => value + 1)
  }
  const unavailable = target.readable === false
  useEffect(() => { if (unavailable) onClose() }, [unavailable, onClose])
  useEffect(() => { closeRef.current?.focus({ preventScroll: true }) }, [])
  const refreshRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (target.readable === false) {
      setLoading(false)
      return
    }
    setTranscript(null)
    setNotices([])
    setError('')
    let current = true
    let pending = false
    let reading = false
    let controller: AbortController | null = null
    const refresh = async () => {
      pending = true
      if (reading) return
      reading = true
      while (current && pending) {
        pending = false
        controller = new AbortController()
        const request = controller
        const deadline = window.setTimeout(() => request.abort(), 15000)
        setLoading(true)
        try {
          const response = await fetch(appPath(`/api/agents/${encodeURIComponent(target.parentAgentId)}/acp-subagents/${encodeURIComponent(target.sessionId)}/transcript?maxTurns=${limit}&cursor=${encodeURIComponent(cursor)}&runtimeEpoch=${encodeURIComponent(epochRef.current)}`), { signal: request.signal })
          const payload = await response.json()
          if (!response.ok) throw new Error(payload.error || 'Subagent transcript unavailable')
          if (!epochRef.current && typeof payload.parentRuntimeEpoch === 'string') epochRef.current = payload.parentRuntimeEpoch
          // Render the complete server-bounded page. Display turns (including
          // peer messages) need not match the provider's turn boundaries.
          const next = projectAcpTranscript(payload, {
            maxTurns: Array.isArray(payload.entries) ? Math.max(limit, payload.entries.length) : limit,
          })
          if (next.sessionId !== target.sessionId) throw new Error('Subagent identity changed during read')
          if (current) { setTranscript(next); setNotices(payload.notices || []); setError('') }
        } catch (caught) {
          if (current) setError(request.signal.aborted
            ? (chinese ? '读取超时，请重试。' : 'Read timed out. Try again.')
            : caught instanceof Error ? caught.message : String(caught))
          // Failure is terminal for this read. New evidence or explicit Retry
          // can request another read; do not spin on a pending refresh.
          pending = false
        } finally {
          window.clearTimeout(deadline)
        }
      }
      reading = false
      if (current) setLoading(false)
    }
    refreshRef.current = () => { void refresh() }
    void refresh()
    return () => {
      current = false
      refreshRef.current = null
      controller?.abort()
    }
  }, [target.parentAgentId, target.sessionId, target.runtimeEpoch, target.readable, limit, cursor, chinese])
  useEffect(() => { if (!cursor) refreshRef.current?.() }, [refreshSignal, cursor])
  useEffect(() => { refreshRef.current?.() }, [readVersion])
  if (unavailable) return null
  // The header already reports the generic failure. Preserve specific session
  // detail unless the visible transcript already presents that same error.
  const failureDetail = transcript?.error?.trim()
  const displayFailure = transcript && failureDetail && failureDetail !== 'Subagent failed' &&
    !transcript.turns.some(turn => turn.processItems.some(item => item.type === 'error' && item.detail?.trim() === failureDetail))
  return (
    <aside className="code-related-session-panel" data-testid="code-related-session-panel" aria-label={target.title}>
      <header className="code-related-session-header">
        <CollaborationAgentIcon sessionId={target.sessionId} />
        <div className="code-related-session-heading">
          <strong title={target.title}>{target.title}</strong>
          {transcript ? <SubagentSessionStatus transcript={transcript} copy={copy} /> : null}
        </div>
        <SubagentStopButton transcript={transcript} copy={copy} onStop={stopSubagent} onError={setStopError}
          stopping={stopping} setStopping={setStopping} />
        <button ref={closeRef} type="button" className="code-agent-transcript-subagent-control"
          onClick={onClose} aria-label={chinese ? '收起关联会话' : 'Collapse related session'}>
          <CloseGlyph />
        </button>
      </header>
      <div className="code-related-session-content" aria-busy={loading}>
        {active && transcript?.sessionId === target.sessionId && !error ? <AcpSessionNotices notices={notices} agentId={target.parentAgentId}
          sessionId={target.sessionId} copy={copy}
          onKeyboardDismiss={() => closeRef.current?.focus({ preventScroll: true })} /> : null}
        <div className="code-related-session-source">{copy.nativeChildDescription}</div>
        {error ? <div className="code-agent-transcript-state code-agent-transcript-load-error inline" role="alert">
          <span>{chinese ? '会话记录读取失败：' : 'Transcript read failed: '}{error}</span>
          <button type="button" disabled={loading} onClick={() => setReadVersion(value => value + 1)}>{chinese ? '重试' : 'Retry'}</button>
        </div> : null}
        {!transcript && loading ? <div role="status">{chinese ? '加载中…' : 'Loading…'}</div> : null}
        {cursors.length > 1 || transcript?.nextCursor ? <nav className="code-related-session-history" aria-label={chinese ? '会话记录翻页' : 'Transcript history'}>
          {cursors.length > 1 ? <>
            <button className="code-agent-transcript-subagent-control text" type="button" disabled={loading} onClick={() => setCursors(value => value.slice(0, -1))}>{chinese ? '较新消息' : 'Newer messages'}</button>
            <button className="code-agent-transcript-subagent-control text" type="button" disabled={loading} onClick={() => setCursors([''])}>{chinese ? '返回最新消息' : 'Return to latest'}</button>
          </> : null}
          {transcript?.nextCursor && !cursors.includes(transcript.nextCursor) ? <button className="code-agent-transcript-subagent-control text" type="button" disabled={loading} onClick={() => setCursors(value => [...value, transcript.nextCursor!])}>{chinese ? '加载更早消息' : 'Load earlier messages'}</button> : null}
        </nav> : null}
        {transcript?.hasMoreBefore && (!transcript.nextCursor || cursors.includes(transcript.nextCursor)) ? <div role="status">{chinese ? '更早的历史未由 Provider 提供。' : 'Earlier history is not available from the provider.'}</div> : null}
        {transcript ? <TranscriptAgentLinks references={transcript.nativeAgentReferences} agentId={target.parentAgentId}
          epoch={epochRef.current} live={!error} copy={copy}>
          <section className="code-agent-transcript-related" data-testid="code-agent-transcript-subagent">
            {displayFailure ? <div className="code-agent-transcript-subagent-error" role="status">{failureDetail}</div> : null}
            {stopError ? <div className="code-agent-transcript-subagent-error" role="alert">{stopError}</div> : null}
            <AgentTranscriptReadOnly transcript={transcript} copy={copy} onQuoteInParent={onQuoteInParent} />
          </section>
        </TranscriptAgentLinks> : null}
      </div>
    </aside>
  )
}
