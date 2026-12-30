import { normalizeAgentGoal, type AgentGoal, type AgentGoalRequest } from '../shared/agent-goal.js';
import type { AcpUpdate } from './acp-session-state.cjs';

export const QWEN_GOAL_GET = 'qwen/control/session/goal/get';
export const QWEN_GOAL_CONTROL = 'qwen/control/session/goal/control';
export const QWEN_GOAL_CLEAR = 'qwen/control/session/goal/clear';

type GoalRead = { protocol: 'qwen-v2' | 'qwen-hook'; goal: AgentGoal | null };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function seconds(ms: unknown) {
  return typeof ms === 'number' && ms >= 0 ? Math.floor(ms / 1000) : undefined;
}

// Qwen's read method predates the versioned control API. Only a valid
// snapshot grants V2 control. The legacy "active" view omits paused goals.
export function readQwenGoal(value: unknown): GoalRead | undefined {
  const result = record(value);
  if (Object.hasOwn(result, 'snapshot')) {
    const snapshot = record(result.snapshot);
    if (snapshot.v !== 2) return;
    if (snapshot.goal === null) return { protocol: 'qwen-v2', goal: null };
    const item = record(snapshot.goal);
    const goal = normalizeAgentGoal({
      ...item, status: item.status === 'usage_limited' ? 'usageLimited' : item.status,
      turnsUsed: item.turnCount, timeUsedSeconds: seconds(item.activeTimeMs), timeBudgetSeconds: seconds(item.activeTimeBudgetMs),
    });
    if (!goal?.goalId || !goal.revision || !Number.isSafeInteger(goal.revision)) return;
    return { protocol: 'qwen-v2', goal };
  }
  if (result.active === null) return { protocol: 'qwen-hook', goal: null };
  const item = record(result.active);
  const goal = normalizeAgentGoal({ objective: item.condition, status: 'active', createdAt: item.setAt,
    turnsUsed: item.iterations, lastReason: item.lastReason });
  return goal ? { protocol: 'qwen-hook', goal } : undefined;
}

export function qwenGoalRequest(request: AgentGoalRequest, previous: AgentGoal | null) {
  const action = request.action === 'set'
    ? !previous ? 'create' : previous.status === 'complete' ? 'replace' : 'edit'
    : request.action;
  if (previous && (!previous.goalId || !previous.revision)) throw new Error('The current goal has no version.');
  return { sessionId: request.sessionId, request: {
    action,
    ...(previous ? { expectedGoalId: previous.goalId, expectedRevision: previous.revision } : {}),
    ...(request.action === 'set' ? { objective: request.objective } : {}),
  } };
}

// Both generations use empty text chunks for metadata. V2 sometimes
// includes a compatibility card in the same event, never apply it twice.
export function normalizeQwenGoalUpdate(update: AcpUpdate): AcpUpdate {
  if (update.sessionUpdate !== 'agent_message_chunk' || record(update.content).text !== '') return update;
  const meta = record(update._meta);
  let goal: AgentGoal | null | undefined;
  if (Object.hasOwn(meta, 'goalState')) {
    goal = readQwenGoal({ snapshot: meta.goalState })?.goal;
  } else {
    const item = record(meta.goalStatus ?? meta.goalTerminal);
    if (item.kind === 'cleared') goal = null;
    else {
      const status = item.kind === 'set' ? 'active' : item.kind === 'achieved' ? 'complete'
        : item.kind === 'failed' || item.kind === 'aborted' ? 'blocked' : '';
      if (status) goal = normalizeAgentGoal({ objective: item.condition, status, createdAt: item.setAt,
        turnsUsed: item.iterations, timeUsedSeconds: seconds(item.durationMs), lastReason: item.lastReason ?? item.systemMessage }) ?? undefined;
    }
  }
  return goal === undefined ? update : { sessionUpdate: 'session_info_update', _meta: { goal } };
}
