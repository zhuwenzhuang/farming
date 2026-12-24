import { useLayoutEffect, useRef, useState } from 'react'
import { HistorySessionPreviewPane } from './HistorySessionPreviewPane'
import { ArrowLeftGlyph } from '@/components/IconGlyphs'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import type { CodeCopy } from './copy'
import type { AgentOpeningState } from './useAgentOpeningController'

export function AgentOpeningPane({ state, copy, language, readOnly, onBack, onRetry, onCheck }: {
  state: AgentOpeningState
  copy: CodeCopy
  language: string
  readOnly: boolean
  onBack: () => void
  onRetry: () => void
  onCheck: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const surface = useRef<HTMLElement>(null)
  const failed = state.phase === 'failed'
  const [preview, setPreview] = useState(false)
  const identity = state.target.identity
  const info = failed && !state.uncertain ? state.info : undefined
  const issue = info && copy.agentOpeningIssues[info.sessionIssue]
  const occupied = info?.sessionIssue === 'session_external_writer' || info?.sessionIssue === 'session_local_owner'
  const showOccupiedHistory = state.target.source === 'history' && occupied && info?.canPreview && Boolean(identity)
  const retry = (!readOnly || state.uncertain) && (
    <button type="button" onClick={state.uncertain ? onCheck : onRetry} className="code-feedback-action">
      {state.uncertain ? copy.agentOpeningCheck : occupied ? copy.reconnect : copy.retry}
    </button>
  )
  const closePreview = () => setPreview(false)
  useInteractionLayer({ enabled: true, elements: () => [surface.current], onDismiss: preview ? closePreview : onBack, dismissOnPointerOutside: false })
  useLayoutEffect(() => {
    const focus = preview || showOccupiedHistory ? surface.current?.querySelector('button') : heading.current
    focus?.focus({ preventScroll: true })
  }, [state.intent, preview, showOccupiedHistory])
  if ((preview || showOccupiedHistory) && info?.canPreview && identity) {
    return <section ref={surface} className="code-agent-opening code-history-view">
      <HistorySessionPreviewPane
        target={{ ...identity, title: state.target.title, workspace: state.target.workspace }}
        copy={copy} language={language} readOnly showBackAction onBack={showOccupiedHistory ? onBack : closePreview}
        occupiedIssue={occupied ? issue : undefined}
        onReconnect={readOnly ? undefined : onRetry}
      />
    </section>
  }
  return (
    <section ref={surface} className="code-agent-opening" data-testid="code-agent-opening" data-phase={state.phase}>
      <header className="code-agent-opening-header">
        <button type="button" className="code-side-view-back with-label" onClick={onBack} data-testid="code-agent-opening-back">
          <ArrowLeftGlyph />
          <span>{copy.back}{state.target.source === 'search' ? ` · ${copy.search}` : state.target.source === 'history' ? ` · ${copy.history}` : ''}</span>
        </button>
      </header>
      <div className="code-agent-opening-body">
        <h2 ref={heading} tabIndex={-1}>{state.target.title}</h2>
        <p className="code-agent-opening-identity">{state.target.workspace}</p>
        {state.target.identity && <p className="code-agent-opening-identity">{state.target.identity.provider} · {state.target.identity.providerHomeId || 'default'} · {state.target.identity.sessionId}</p>}
        <div role={failed ? 'alert' : 'status'} aria-live="polite" className="code-agent-opening-status" data-issue={info?.sessionIssue}>
          <strong>{issue?.title ?? (failed ? copy.agentOpeningFailed : state.phase === 'checking' ? copy.agentOpeningChecking : state.phase === 'waiting' ? copy.agentOpeningWaiting : copy.agentOpeningResume)}</strong>
          {failed && <>
            {state.uncertain && <p>{copy.agentOpeningUncertain}</p>}
            {issue ? <p>{issue.help}</p> : state.message && <p>{state.message}</p>}
            {issue ? <div className="code-agent-opening-actions">
              {info?.canPreview && identity && <button type="button" className="code-feedback-action" onClick={() => setPreview(true)}>
                {copy.agentOpeningPreview}
              </button>}
              {retry}
            </div> : retry}
            {issue && state.message && <details>
              <summary>{copy.agentOpeningDetails}</summary>
              <p>{state.message}</p>
            </details>}
          </>}
        </div>
        {!issue && <p className="code-agent-opening-note">{copy.agentOpeningLeaveNote}</p>}
      </div>
    </section>
  )
}
