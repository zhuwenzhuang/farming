/** Session goal metadata. Omission means no update; null means cleared. */
export interface AgentGoal {
  objective: string
  status: string
  goalId?: string
  revision?: number
  turnsUsed?: number
  turnBudget?: number
  lastReason?: string
  createdAt?: number
  tokenBudget?: number
  tokensUsed?: number
  timeUsedSeconds?: number
  timeBudgetSeconds?: number
}

export type AgentGoalAction = 'set' | 'pauseAndSet' | 'pause' | 'resume' | 'clear' | 'complete'

export interface AgentGoalTarget {
  sessionId: string
  runtimeEpoch: string
  goalVersion: string
}

export interface AgentGoalControl extends AgentGoalTarget {
  mode: 'native' | 'restart' | 'prompt' | 'command' | 'persistent' | 'readonly'
  command?: 'goal' | 'autopilot'
  editKeepsStatus?: boolean
  actions: AgentGoalAction[]
  maxLength: number
}

export interface AgentGoalRequest extends AgentGoalTarget {
  action: AgentGoalAction
  objective?: string
}

export interface AgentGoalSnapshot {
  goal: AgentGoal | null
  goalControl: AgentGoalControl
}

export function normalizeAgentGoal(value: unknown): AgentGoal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.objective !== 'string' || !raw.objective.trim()
    || typeof raw.status !== 'string' || !raw.status.trim()) return null
  const goal: AgentGoal = { objective: raw.objective.trim(), status: raw.status.trim() }
  if (typeof raw.goalId === 'string' && raw.goalId) goal.goalId = raw.goalId
  if (typeof raw.lastReason === 'string' && raw.lastReason.trim()) goal.lastReason = raw.lastReason.trim()
  if (typeof raw.iterations === 'number' && Number.isSafeInteger(raw.iterations) && raw.iterations >= 0) goal.turnsUsed = raw.iterations
  for (const key of ['createdAt', 'tokenBudget', 'tokensUsed', 'timeUsedSeconds', 'timeBudgetSeconds', 'revision', 'turnsUsed', 'turnBudget'] as const) {
    if (typeof raw[key] === 'number' && Number.isFinite(raw[key]) && raw[key] >= 0) goal[key] = raw[key]
  }
  return goal
}

export function sameAgentGoal(left: AgentGoal | null, right: AgentGoal | null): boolean {
  return Boolean(left && right && left.objective === right.objective && left.goalId === right.goalId && left.createdAt === right.createdAt)
}
