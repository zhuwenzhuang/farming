import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CheckGlyph, CloseGlyph, CopyGlyph, FieldFlagGlyph } from '../IconGlyphs'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { writeClipboardText } from '@/lib/clipboard'
import { sameAgentGoal, type AgentGoal, type AgentGoalAction, type AgentGoalSnapshot } from '../../../shared/agent-goal'
import { changeGoal, readGoal } from './acp/goal-control'
import type { CodeCopy } from './copy'

export function goalStatus(goal: AgentGoal, copy: CodeCopy) {
  const labels = copy.goal.status
  return Object.prototype.hasOwnProperty.call(labels, goal.status) ? labels[goal.status] : goal.status
}

function GoalUsage({ goal, copy }: { goal: AgentGoal; copy: CodeCopy }) {
  const formatDuration = (seconds?: number) => seconds === undefined ? '' : seconds < 60 ? `${seconds} ${copy.goal.timeUnits[2]}`
    : [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)]
      .map((part, i) => part ? `${part} ${copy.goal.timeUnits[i]}` : '').filter(Boolean).join(' ')
  const duration = formatDuration(goal.timeUsedSeconds)
  if (!duration && goal.tokensUsed === undefined && goal.tokenBudget === undefined && goal.turnsUsed === undefined) return null
  return <div className="code-agent-transcript-goal-usage">
    {goal.tokensUsed !== undefined && <span>{copy.goal.usage} <strong>{goal.tokensUsed.toLocaleString()}</strong></span>}
    {goal.tokenBudget !== undefined && <span>{copy.goal.budget} <strong>{goal.tokenBudget.toLocaleString()}</strong></span>}
    {duration && <span>{copy.goal.elapsed} <strong>{duration}
      {goal.timeBudgetSeconds !== undefined && ` / ${formatDuration(goal.timeBudgetSeconds)}`}</strong></span>}
    {goal.turnsUsed !== undefined && <span>{copy.goal.turns} <strong>{goal.turnsUsed.toLocaleString()}
      {goal.turnBudget !== undefined && ` / ${goal.turnBudget.toLocaleString()}`}</strong></span>}
  </div>
}

export function AgentGoalDialog({ goal, removed, agentId, sessionId, copy, onClose, trigger }: {
  goal: AgentGoal
  removed: boolean
  agentId?: string
  sessionId?: string
  copy: CodeCopy
  onClose: () => void
  trigger: RefObject<HTMLButtonElement | null>
}) {
  const [current, setCurrent] = useState<AgentGoalSnapshot | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [readError, setReadError] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<AgentGoalAction | null>(null)
  const [decision, setDecision] = useState<{ action: 'set' | 'pauseAndSet' | 'clear'; target: AgentGoalSnapshot } | null>(null)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const editRef = useRef<HTMLTextAreaElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const changeInFlight = useRef(false)
  const editable = Boolean(!removed && agentId && sessionId && goal.status !== 'complete')
  const editing = decision?.action === 'set' || decision?.action === 'pauseAndSet'
  const confirming = decision?.action === 'clear'
  const control = current?.goalControl
  const stale = Boolean(decision && (!editable || decision.target.goalControl.goalVersion !== control?.goalVersion
    || decision.target.goalControl.runtimeEpoch !== control?.runtimeEpoch || !control.actions.includes(decision.action)))
  const display = goal.status === 'complete' || (current?.goal && sameAgentGoal(current.goal, goal) && current.goal.status === goal.status)
    ? goal : current?.goal ?? goal
  const actions = editable && !readError ? control?.actions : undefined
  const busy = pending !== null

  function back() {
    setDecision(null)
    setError('')
    requestAnimationFrame(() => origin.current?.focus({ preventScroll: true }))
  }
  const dialog = useModalFocusScope<HTMLElement>({
    open: true, initialFocusRef: closeRef, returnFocusRef: trigger,
    onEscape: decision ? back : onClose, escapeEnabled: !busy, dismissOnPointerOutside: !busy && !decision,
  })
  useEffect(() => {
    if (!editable || !agentId || busy) return
    let live = true
    setReadError('')
    void readGoal(agentId, copy).then(snapshot => {
      if (!live || changeInFlight.current) return
      if (snapshot.goalControl.sessionId !== sessionId || !snapshot.goal) {
        setReadError(copy.goal.changed)
        return
      }
      setCurrent(snapshot)
    }).catch(() => { if (live) setReadError(copy.goal.unavailable) })
    return () => { live = false }
  }, [agentId, sessionId, editable, busy, goal.createdAt, goal.goalId, goal.objective, goal.status, refresh, copy])

  useEffect(() => {
    if (editing) editRef.current?.focus()
    if (confirming) keepRef.current?.focus()
  }, [editing, confirming])
  useEffect(() => {
    if (!copied) return
    const timeout = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timeout)
  }, [copied])
  function begin(action: 'clear' | 'set', button: HTMLButtonElement) {
    if (!current || busy) return
    origin.current = button
    setDraft(display.objective)
    setDecision({ action: action === 'set' && actions?.includes('pauseAndSet') ? 'pauseAndSet' : action, target: current })
    setError('')
  }
  const invalid = !draft.trim() || draft.trim() === display.objective || draft.trim().length > (control?.maxLength ?? 0)
  async function submit(action: AgentGoalAction) {
    const edit = action === 'set' || action === 'pauseAndSet'
    if (!agentId || !current || !actions?.includes(action) || changeInFlight.current || stale || (edit && invalid)) return
    setError('')
    setPending(action)
    changeInFlight.current = true
    try {
      const next = await changeGoal(agentId, decision?.target ?? current, action, edit ? draft.trim() : undefined, copy)
      if (!next.goal || next.goal.status === 'complete') onClose()
      else {
        setCurrent(next)
        setDecision(null)
        requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.goal.uncertain)
      setRefresh(value => value + 1)
    } finally {
      changeInFlight.current = false
      setPending(null)
    }
  }
  const hint = confirming && !stale ? control?.mode === 'prompt' || control?.mode === 'command' ? copy.goal.clearPrompt : copy.goal.confirm
    : editable && control && !editing && (control.mode !== 'native' || display.status === 'active')
      ? control.mode === 'readonly' ? copy.goal.readOnly : control.command === 'autopilot' ? copy.goal.autopilot : copy.goal[control.mode] : ''
  const saveLabel = decision?.action === 'pauseAndSet' ? copy.goal.pauseSave
    : (control?.mode === 'native' || control?.mode === 'persistent') && !control.editKeepsStatus && display.status !== 'active' ? copy.goal.saveResume : copy.save
  return createPortal(<div className="code-brand-backdrop code-agent-transcript-goal-backdrop">
    <section className="code-brand-dialog code-agent-transcript-goal-dialog" role="dialog" aria-modal="true" aria-label={copy.goalMode}
      ref={dialog} data-testid="code-goal-dialog" aria-busy={busy}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
      <header>
        <FieldFlagGlyph width={18} height={18} />
        <h2>{editing ? copy.goal.edit : copy.goalMode}</h2>
        <span className="code-agent-transcript-goal-status" data-status={removed ? 'cancelled' : display.status} role="status">
          {removed ? copy.goal.status.cancelled : goalStatus(display, copy)}
        </span>
        <button type="button" className="code-dialog-close" aria-label={copied ? copy.agentTranscriptCopiedDetails : copy.copy}
          title={copied ? copy.agentTranscriptCopiedDetails : copy.copy}
          onClick={() => void writeClipboardText(editing ? draft : display.objective).then(ok => {
            setCopied(ok)
            if (!ok) setError(copy.copyFailed)
          })}>{copied ? <CheckGlyph /> : <CopyGlyph />}</button>
        <button type="button" className="code-dialog-close" aria-label={copy.close} disabled={busy} ref={closeRef}
          onClick={decision ? back : onClose}><CloseGlyph /></button>
      </header>
      {editing ? <textarea className="code-field" ref={editRef} value={draft} disabled={busy} aria-label={copy.goal.edit}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void submit(decision.action)
          }
        }} /> : <div className="code-agent-transcript-goal-text" tabIndex={0} data-testid="code-goal-text" dir="auto">{display.objective}
          {display.lastReason && <p>{display.lastReason}</p>}</div>}
      <footer>
        {editing ? <div className="code-agent-transcript-goal-usage">{draft.trim().length.toLocaleString()} / {control?.maxLength.toLocaleString()}</div>
          : <GoalUsage goal={display} copy={copy} />}
        {hint && <p>{hint}</p>}
        {(error || readError || stale) && <p role="alert">{stale ? copy.goal.changed : readError || error}</p>}
        {(editable || decision) && <div className="code-dialog-actions">
          {decision ? <>
            <button type="button" ref={keepRef} onClick={back} disabled={busy}>{confirming ? copy.goal.keep : copy.cancel}</button>
            <button type="button" className={confirming ? 'danger' : 'primary'} disabled={busy || stale || Boolean(readError) || (editing && invalid)}
              onClick={() => void submit(decision.action)}>{busy ? copy.saving : confirming ? copy.goal.clear : saveLabel}</button>
          </> : readError ? <button type="button" onClick={() => setRefresh(value => value + 1)}>{copy.retry}</button>
            : !actions ? <span role="status">{copy.loading}</span> : <>
              {actions.includes('clear') && <button type="button" className="code-agent-transcript-goal-clear" disabled={busy} onClick={event => begin('clear', event.currentTarget)}>{copy.goal.clear}</button>}
              {(actions.includes('set') || actions.includes('pauseAndSet')) && <button type="button" disabled={busy} onClick={event => begin('set', event.currentTarget)}>{copy.goal.edit}</button>}
              {(['complete', 'pause', 'resume'] as const).map(action => actions.includes(action) && <button key={action} type="button"
                className={action === 'resume' ? 'primary' : ''} disabled={busy} onClick={() => void submit(action)}>
                {pending === action ? copy.saving : copy.goal[action]}</button>)}
            </>}
        </div>}
      </footer>
    </section>
  </div>, document.body)
}
