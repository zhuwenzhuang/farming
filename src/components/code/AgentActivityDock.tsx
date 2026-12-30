import { useRef, useState } from 'react'
import type { AgentGoal } from '../../../shared/agent-goal'
import type { AgentTranscriptProcessItem } from './acp/acp-entry-projection'
import { ChevronRightGlyph } from '../IconGlyphs'
import { planDetailItems } from './agent-plan'
import { AgentGoalDialog, goalStatus } from './AgentGoalDialog'
import type { CodeCopy } from './copy'

export function AgentPlanActivityPreview({
  plan,
  expanded,
  onToggle,
}: {
  plan: AgentTranscriptProcessItem
  expanded: boolean
  onToggle: () => void
}) {
  const items = planDetailItems(String(plan.detail || ''))
  const progress = plan.totalSteps
    ? `${plan.completedSteps || 0}/${plan.totalSteps}`
    : ''
  const currentStep = String(
    plan.currentStep
      || items?.find(item => item.status === 'running')?.text
      || '',
  ).trim()

  return (
    <aside
      className={`code-agent-transcript-plan-driver ${expanded ? 'expanded' : ''}`}
      data-testid="code-agent-transcript-plan-driver"
      aria-label="Current plan"
    >
      <button
        type="button"
        className="code-agent-transcript-plan-driver-summary"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <span>Plan</span>
        {progress ? <small>{progress}</small> : null}
        {currentStep ? <em title={currentStep}>{currentStep}</em> : null}
        <ChevronRightGlyph className="code-agent-transcript-plan-driver-chevron" />
      </button>
      {expanded ? (
        items ? (
          <ol className="code-agent-transcript-plan-list">
            {items.map((item, index) => (
              <li
                key={`${index}:${item.text}`}
                className={item.status}
                aria-current={item.status === 'running' ? 'step' : undefined}
              >
                <span>{item.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="code-agent-transcript-plan-driver-detail">{plan.detail}</div>
        )
      ) : null}
    </aside>
  )
}

export function AgentGoalActivityPreview({ goal, expanded, onExpandedChange, history = false, agentId, sessionId, copy }: {
  agentId?: string
  sessionId?: string
  copy: CodeCopy
  history?: boolean
  goal: AgentGoal | null
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  // A remote clear must not unmount the dialog or discard an edit in progress.
  const [openedGoal, setOpenedGoal] = useState<AgentGoal | null>(null)
  const preview = goal ?? (expanded ? openedGoal : null)
  if (!preview) return null
  return (
    <aside className={`code-agent-transcript-plan-driver code-agent-transcript-goal-driver ${expanded ? 'expanded' : ''}`}
      data-testid={history ? 'code-agent-goal-completion' : 'code-agent-goal-driver'}
      aria-label={history ? 'Completed goal' : 'Current goal'}>
      <button type="button" className="code-agent-transcript-plan-driver-summary" ref={trigger} aria-haspopup="dialog"
        aria-expanded={expanded} onClick={() => { setOpenedGoal(goal); onExpandedChange(!expanded) }}>
        <span>{copy.goalMode}</span>
        <small className="code-agent-transcript-goal-status" data-status={preview.status}>{goalStatus(preview, copy)}</small>
        <em title={preview.objective}>{preview.objective}</em>
        <ChevronRightGlyph className="code-agent-transcript-plan-driver-chevron" />
      </button>
      {expanded && <AgentGoalDialog key={sessionId} goal={preview} removed={!goal} copy={copy} agentId={history ? undefined : agentId}
        sessionId={sessionId} trigger={trigger} onClose={() => onExpandedChange(false)} />}
    </aside>
  )
}

export function AgentGoalCompletion({ goal, copy }: { goal: AgentGoal; copy: CodeCopy }) {
  const [expanded, setExpanded] = useState(false)
  return <AgentGoalActivityPreview goal={goal} copy={copy} history expanded={expanded}
    onExpandedChange={setExpanded} />
}
