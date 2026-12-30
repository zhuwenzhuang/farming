import type { AgentGoalAction, AgentGoalControl, AgentGoalRequest } from '../shared/agent-goal.js';
import type { AcpSessionState } from './acp-session-state.cjs';
import { acpSessionProviderPolicy } from './acp-session-provider-policy.cjs';

export const GOAL_METHOD = '_session/goal';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// The extension is negotiated at initialize, never by a tool, a transcript
// entry, a command name or an arbitrary method supplied by the browser.
function nativeActions(meta: unknown): Set<unknown> {
  const air = record(record(record(meta).jetbrains).air);
  const goal = record(air.goal);
  return air.version === 1 && goal.version === 1 && goal.controlMethod === GOAL_METHOD && Array.isArray(goal.actions)
    ? new Set(goal.actions) : new Set();
}

// Do not turn a user skill or a custom slash command called "goal" into a
// provider capability. Only use the documented command on opted-in adapters.
export function advertisesGoal(state: AcpSessionState, name = 'goal') {
  return state.commandsAdvertised && state.availableCommands.some(item => {
    const command = record(item);
    const meta = record(command._meta);
    const hint = String(record(command.input).hint || '');
    if (state.goalProtocol === 'qoder' && !['status', 'pause', 'resume', 'clear'].every(action => hint.split(/\s*\|\s*/).includes(action))) return false;
    if (name === 'autopilot' && !hint.includes('<objective>')) return false;
    if (acpSessionProviderPolicy(state.provider).goalCommand === 'goal' && !meta.source
      && command.description !== 'Run until the specified goal is completely finished.') return false;
    return command.name === name && !meta.isSkill
      && (!meta.source || ['builtin', 'builtin-command', 'built-in'].includes(String(meta.source)));
  });
}

export function goalCommandEnabled(state: AcpSessionState) {
  const name = acpSessionProviderPolicy(state.provider).goalCommand;
  if (!name || !advertisesGoal(state, name)) return false;
  // Starting Copilot autopilot implicitly turns on Allow All. Never use a
  // goal as authorization to change the user's permissions or session mode.
  if (name === 'autopilot') return state.currentModeId === 'https://agentclientprotocol.com/protocol/session-modes#autopilot'
    && state.configOptions.some(option => record(option).id === 'allow_all' && record(option).currentValue === 'on');
  return true;
}

export function reservedGoalObjective(state: AcpSessionState, text: string) {
  const policy = acpSessionProviderPolicy(state.provider);
  return text.toLowerCase() === policy.reservedGoalText
    || (state.goalProtocol === 'qwen-hook' && /^(clear|stop|off|reset|none|cancel)$/i.test(text))
    || (state.goalProtocol === 'qoder' && (/^(?:status|pause|resume|clear|take)(?:\s|$)/i.test(text) || /(?:^|\s)--turns(?:[\s=]|$)/.test(text)))
    || (policy.goalCommand === 'autopilot' && (/^(?:on|off)$/i.test(text) || /(?:^|\s)--max-ai-credits(?:[\s=]|$)/.test(text)));
}

export function goalControl(state: AcpSessionState, meta: unknown, runtimeEpoch: string, liveEdit = false): AgentGoalControl {
  const native = nativeActions(meta);
  if (state.goalProtocol === 'qwen-v2') {
    for (const action of ['set', 'pause', 'resume', 'clear']) native.add(action);
  } else if (state.goalProtocol === 'qwen-hook') {
    if (advertisesGoal(state)) native.add('set');
    native.add('clear');
  }
  const status = state.goal?.status;
  const empty = !status || status === 'complete';
  const managed = !empty && (state.localGoal === 'prompt' || state.localGoal === 'command');
  const parked = state.localGoal === 'parked';
  const actions: AgentGoalAction[] = [];
  const target = { sessionId: state.sessionId, runtimeEpoch, goalVersion: state.goalVersion };
  if (!managed && state.goalProtocol === 'qoder' && advertisesGoal(state)) {
    actions.push('set');
    if (!empty) actions.push('clear', status === 'paused' ? 'resume' : 'pause');
    return { ...target, mode: 'persistent', actions, maxLength: 32000 };
  }
  if (managed || (empty && !native.has('set'))) {
    const command = goalCommandEnabled(state);
    const nativeCommand = managed ? state.localGoal === 'command' : command;
    actions.push(managed && status === 'active' && (nativeCommand || !liveEdit) ? 'pauseAndSet' : 'set');
    if (managed) {
      actions.push('clear');
      if (status !== 'paused') actions.push('pause');
      if (status !== 'active') {
        if (!nativeCommand || command) actions.push('resume');
        actions.push('complete');
      }
    }
    return { ...target, mode: nativeCommand ? 'command' : 'prompt', actions, maxLength: 32000,
      ...(nativeCommand ? { command: acpSessionProviderPolicy(state.provider).goalCommand } : {}) };
  }
  const restart = parked || (native.has('set') && native.has('clear') && !native.has('pause') && !native.has('resume'));
  if (native.has('set') || parked) actions.push(state.goalProtocol === 'qwen-hook' && status === 'active' ? 'pauseAndSet' : 'set');
  if (!empty) {
    if (native.has('clear') || parked) actions.push('clear');
    if (status === 'active' && (native.has('pause') || restart)) actions.push('pause');
    if (['paused', 'blocked', 'limited', 'budgetLimited', 'usageLimited'].includes(status)
      && (parked || state.goalProtocol === 'qwen-hook' ? native.has('set') : native.has('resume'))) actions.push('resume');
  }
  return {
    ...target, mode: restart ? 'restart' : actions.length ? 'native' : 'readonly',
    actions, maxLength: acpSessionProviderPolicy(state.provider).goalMaxLength ?? 32000,
    ...(state.goalProtocol === 'qwen-v2' ? { editKeepsStatus: true } : {}),
  };
}

export function validateGoalRequest(input: unknown, control: AgentGoalControl, state: AcpSessionState): AgentGoalRequest {
  const request = record(input);
  if (!control.runtimeEpoch || !control.sessionId || request.runtimeEpoch !== control.runtimeEpoch
    || request.sessionId !== control.sessionId || request.goalVersion !== control.goalVersion) {
    throw new Error('The goal or its session changed. Check the current goal before trying again.');
  }
  const action = control.actions.find(candidate => candidate === request.action);
  if (!action) throw new Error('This action is unavailable for the current goal.');
  const target = { action, sessionId: control.sessionId, runtimeEpoch: control.runtimeEpoch, goalVersion: control.goalVersion };
  if (action !== 'set' && action !== 'pauseAndSet') {
    if (request.objective !== undefined) throw new Error('Only edits accept a goal objective.');
    return target;
  }
  const objective = typeof request.objective === 'string' ? request.objective.trim() : '';
  if (!objective || objective.length > control.maxLength || objective.includes('\0')) {
    throw new Error(`Enter a goal of 1 to ${control.maxLength} characters.`);
  }
  if (control.mode !== 'prompt' && reservedGoalObjective(state, objective)) {
    throw new Error('This text is reserved by the agent. Use Cancel goal to remove the goal.');
  }
  if (state.goal?.objective === objective && state.goal.status !== 'complete') throw new Error('The goal is unchanged.');
  return { ...target, objective };
}
