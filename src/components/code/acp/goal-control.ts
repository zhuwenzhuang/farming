import { appPath } from '@/lib/base-path'
import { sameAgentGoal, type AgentGoalAction, type AgentGoalSnapshot } from '../../../../shared/agent-goal'
import type { CodeCopy } from '../copy'
import type { ComposerDocument } from '../../../../shared/composer-document'
import type { ComposerPromptAttachment } from '../composer-message'

export async function readGoal(agentId: string, copy: CodeCopy): Promise<AgentGoalSnapshot> {
  const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-session`), {
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  })
  const { session } = await response.json() as { session?: AgentGoalSnapshot }
  if (!response.ok || !session?.goalControl) throw new Error(copy.goal.unavailable)
  return { goal: session.goal, goalControl: session.goalControl }
}

export async function changeGoal(agentId: string, snapshot: AgentGoalSnapshot, action: AgentGoalAction,
  objective: string | undefined, copy: CodeCopy,
  context?: { message: string; document?: ComposerDocument; attachments: ComposerPromptAttachment[] }): Promise<AgentGoalSnapshot> {
  const { sessionId, runtimeEpoch, goalVersion, mode } = snapshot.goalControl
  let detail = ''
  try {
    const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-goal`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, runtimeEpoch, goalVersion, action, objective, context }),
      signal: AbortSignal.timeout(48_000),
    })
    const result = await response.json() as AgentGoalSnapshot & { error?: string }
    if (response.ok && result.goalControl?.sessionId === sessionId && result.goalControl.runtimeEpoch === runtimeEpoch) return result
    detail = result.error || ''
  } catch { /* An interrupted response does not prove the request failed. */ }

  const current = await readGoal(agentId, copy).catch(() => null)
  if (current?.goalControl.sessionId === sessionId && current.goalControl.runtimeEpoch === runtimeEpoch
    && current.goalControl.goalVersion !== goalVersion) {
    const same = action === 'resume' && mode === 'restart'
      ? current.goal?.objective === snapshot.goal?.objective : sameAgentGoal(current.goal, snapshot.goal)
    if (action === 'clear' ? !current.goal
      : action === 'set' || action === 'pauseAndSet' ? current.goal?.objective === objective
        && (action === 'set' || current.goal?.status === 'paused')
        : same && current.goal?.status === ({ pause: 'paused', resume: 'active', complete: 'complete' } as const)[action]) return current
    throw new Error(copy.goal.changed)
  }
  throw new Error(detail || copy.goal.uncertain)
}
