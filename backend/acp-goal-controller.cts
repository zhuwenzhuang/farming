import type { AcpBinding, AcpRuntime, AcpTurn, PromptBlock } from './acp-runtime.cjs';
import { acpSessionProviderPolicy } from './acp-session-provider-policy.cjs';
import { acpPeerReplyText } from './acp-peer-reply.cjs';
import { GOAL_METHOD, goalCommandEnabled, goalControl, reservedGoalObjective, validateGoalRequest } from './acp-goal-control.cjs';
import { qoderGoalObjective, readQoderGoal } from './acp-qoder-goal.cjs';
import { QWEN_GOAL_CLEAR, QWEN_GOAL_CONTROL, QWEN_GOAL_GET, qwenGoalRequest, readQwenGoal } from './acp-qwen-goal.cjs';
import { sameAgentGoal, type AgentGoalRequest, type AgentGoalSnapshot } from '../shared/agent-goal.js';

interface GoalHelpers {
  withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T>;
  acpErrorMessage(error: unknown): string;
  steeringMethod(response: AcpBinding['initializeResponse'], provider: string): string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// The controller owns protocol negotiation and goal transitions. Turn
// admission, steering, cancellation and persistence stay with the runtime.
export class AcpGoalController {
  private readonly goalChanges = new WeakSet<AcpBinding>();

  private readonly runtime: AcpRuntime;
  private readonly helpers: GoalHelpers;

  constructor(runtime: AcpRuntime, helpers: GoalHelpers) {
    this.runtime = runtime;
    this.helpers = helpers;
  }

  changing(binding: AcpBinding) {
    return this.goalChanges.has(binding);
  }

  initialize(binding: AcpBinding) {
    const reader = acpSessionProviderPolicy(binding.provider).goalReader;
    const name = record(binding.initializeResponse.agentInfo).name;
    if (reader === 'qwen' && name === 'qwen-code') return this.syncQwenGoal(binding);
    if (reader === 'qoder' && name === 'qoder-cli' && binding.providerHomeIdentity) {
      binding.sessionState.goalProtocol = 'qoder';
      return this.syncQoderGoal(binding);
    }
  }

  noteCommand(binding: AcpBinding, turn: AcpTurn, text: string) {
    if (!text.startsWith('/')) return;
    const state = binding.sessionState;
    if (this.changing(binding) || !goalCommandEnabled(state) || this.snapshot(binding).goalControl.mode !== 'command') return;
    const match = /^\/(goal|autopilot)\s+([\s\S]+)$/.exec(text);
    const objective = match?.[2].trim();
    const command = acpSessionProviderPolicy(binding.provider).goalCommand;
    if (objective && (match?.[1] === command || (command === 'autopilot' && match?.[1] === 'goal'))
      && !reservedGoalObjective(state, objective)) {
      state.setLocalGoal('command', { objective, status: 'active', createdAt: Date.now() });
      turn.managedGoalVersion = state.goalVersion;
      this.runtime.emitSession(binding);
    }
  }

  isGoalInterruption(binding: AcpBinding, turn: AcpTurn, error: unknown) {
    // Legacy Qwen reports its own acknowledged goal interruption as an
    // RPC error instead of the ACP "cancelled" stop reason.
    const state = binding.sessionState;
    return state.goalProtocol === 'qwen-hook' && turn.managedGoalVersion === state.goalVersion
      && binding.chatTurn?.status === 'cancelling' && this.runtime.isCurrentTurn(binding, turn)
      && this.helpers.acpErrorMessage(error) === 'Internal error: Request was aborted.';
  }

  refreshAfterTurn(binding: AcpBinding, inputId: string, onReply?: (reply: string) => void) {
    if (binding.sessionState.goalProtocol !== 'qoder') return;
    return this.syncQoderGoal(binding).then(verified => {
      if (verified && onReply) onReply(acpPeerReplyText(binding.sessionState.entries, inputId));
    });
  }

  snapshot(binding: AcpBinding): AgentGoalSnapshot {
    const state = binding.sessionState;
    // Concurrent prompts can wait indefinitely for handover and pull-based
    // steering waits for the Agent. Offer a deliberate pause-and-save there.
    const method = this.helpers.steeringMethod(binding.initializeResponse, binding.provider);
    const liveEdit = Boolean(method && method !== 'session/prompt' && this.runtime.canSteer(binding.agentId));
    const control = goalControl(state, binding.initializeResponse?._meta, binding.capabilityRuntimeEpoch, liveEdit);
    if (binding.exited || !binding.sessionId || binding.state === 'closed') {
      control.mode = 'readonly';
      control.actions = [];
    }
    return { goal: state.goal && { ...state.goal }, goalControl: control };
  }

  async controlGoal(agentId: string, input: unknown) {
    const binding = this.runtime.requireOpenBinding(this.runtime.requireBinding(agentId));
    const state = this.runtime.requireSessionState(binding);
    let control = this.snapshot(binding).goalControl;
    const goalPrompt = record(input).goalPrompt as PromptBlock[] | undefined;
    if (goalPrompt !== undefined) {
      if (!Array.isArray(goalPrompt) || !goalPrompt.length || record(input).action !== 'set'
        || (state.goal && state.goal.status !== 'complete') || !control.actions.includes('set')) {
        throw new Error('Context may only be included when starting a new goal.');
      }
      // Native Goal RPCs accept text only. Keep the full Composer submission
      // on the first Turn and refer back to it on subsequent resumes.
      control = { ...control, mode: 'prompt', maxLength: 32000 };
    }
    const request = validateGoalRequest(input, control, state);
    // session/new may finish just before the initial available_commands_update.
    // Wait only when actually creating a Goal, never delay normal Chat startup.
    if (!goalPrompt && request.action === 'set' && control.mode === 'prompt' && !state.localGoal && !state.commandsAdvertised
      && (state.goalProtocol === 'qwen-hook' || state.goalProtocol === 'qoder' || acpSessionProviderPolicy(binding.provider).goalCommand)) {
      let ready!: () => void;
      const commands = new Promise<void>(resolve => {
        ready = () => { if (state.commandsAdvertised || !this.runtime.isOpenBinding(binding)) resolve(); };
        this.runtime.on('session', ready);
      });
      try {
        await this.helpers.withTimeout(commands, Math.min(this.runtime.requestTimeoutMs, 1200), 'Initial ACP command list').catch(() => {});
      } finally { this.runtime.off('session', ready); }
      this.runtime.requireOpenBinding(binding);
      if (state !== binding.sessionState) throw new Error('The active session changed.');
      control = this.snapshot(binding).goalControl;
      validateGoalRequest(request, control, state);
    }
    if (this.goalChanges.has(binding)) throw new Error('Another goal change is in progress.');
    if (binding.pendingSessionSetup || binding.historyReplayActive || binding.sessionMutation || binding.configMutationTail
      || binding.patchDecisionInFlight.size > 0
      || binding.state === 'interrupting' || binding.sessionId !== request.sessionId) {
      throw new Error('The session is changing. Check the goal again when it is ready.');
    }
    const savesOnly = state.localGoal === 'parked' || ((state.localGoal === 'prompt' || state.localGoal === 'command')
      && (state.goal?.status === 'paused' || state.goal?.status === 'waiting'));
    if (request.action === 'resume' || (request.action === 'set' && !savesOnly)) {
      this.runtime.requireSavedSessionModel(binding);
    }
    this.goalChanges.add(binding);
    try {
      if (control.mode === 'prompt' || control.mode === 'command') await this.changePromptGoal(binding, request, control.mode, goalPrompt);
      else if (control.mode === 'persistent') await this.changeQoderGoal(binding, request);
      else if (state.goalProtocol === 'qwen-v2' && (!state.localGoal || request.action === 'resume')) {
        await this.changeQwenGoal(binding, state.localGoal === 'parked'
          ? { ...request, action: 'set', objective: state.goal!.objective } : request);
      }
      else await this.changeNativeGoal(binding, request, control.mode === 'restart');
      this.runtime.requireOpenBinding(binding);
      if (binding.sessionState !== state) throw new Error('The session changed during goal control.');
      if (control.mode === 'prompt' || control.mode === 'command' || control.mode === 'restart') await this.runtime.writeCheckpoint(binding);
      else this.runtime.scheduleCheckpoint(binding);
      return this.snapshot(binding);
    } finally {
      this.goalChanges.delete(binding);
    }
  }

  private async syncQoderGoal(binding: AcpBinding) {
    const state = binding.sessionState;
    const goal = await readQoderGoal(binding.providerHomeIdentity, binding.cwd, binding.sessionId);
    if (!this.runtime.isOpenBinding(binding) || binding.sessionState !== state || goal === undefined) return false;
    if (goal || (!state.localGoal && state.goal)) {
      state.apply({ sessionId: binding.sessionId, update: { sessionUpdate: 'session_info_update', _meta: { goal } } });
    }
    return true;
  }

  private async changeQoderGoal(binding: AcpBinding, request: AgentGoalRequest) {
    const { agentId, sessionState: state } = binding;
    const check = () => {
      this.runtime.requireOpenBinding(binding);
      if (binding.sessionState !== state || request.goalVersion !== state.goalVersion
        || this.snapshot(binding).goalControl.mode !== 'persistent') throw new Error('The goal or the session changed.');
    };
    if (!await this.syncQoderGoal(binding)) throw new Error('Cannot verify the current Qoder goal.');
    if (state.goalVersion !== request.goalVersion) this.runtime.emitSession(binding);
    check();
    if (binding.activeTurn) {
      if (binding.activeTurn.managedGoalVersion !== request.goalVersion) throw new Error('Wait for the current turn to finish.');
      await this.runtime.cancel(agentId, request.goalVersion);
      check();
    }
    const previous = state.goal;
    const objective = request.objective && qoderGoalObjective(request.objective);
    const limit = previous?.turnBudget && previous.status !== 'complete' ? ' --turns ' + previous.turnBudget : '';
    const argument = request.action === 'set' ? objective + limit : request.action;
    const timeoutMs = Math.min(this.runtime.requestTimeoutMs, 15_000);
    const command: { turn?: AcpTurn; needsPrompt?: boolean } = {};
    const reply = this.runtime.prompt(agentId, [{ type: 'text', text: '/goal ' + argument }], {
      admissionDeadline: Date.now() + timeoutMs,
      beforePromptDispatch: check,
      onSubmitted: () => { command.turn = binding.activeTurn ?? undefined; },
      onGoalCommandReply: text => {
        command.needsPrompt = text.trim() === 'Command /goal requires interactive UI and is not available in ACP.';
      },
    });
    // A command can start working before its prompt returns. Do not hold the
    // control lock for the duration of the work, or retry a late command.
    const result = await this.helpers.withTimeout(reply, timeoutMs, 'Qoder goal confirmation').catch(error => {
      if (!command.turn || !this.runtime.isCurrentTurn(binding, command.turn)) throw error;
      return null;
    });
    this.runtime.requireOpenBinding(binding);
    const beforeRead = state.goalVersion;
    if (state !== binding.sessionState || (result && result.stopReason !== 'end_turn') || !await this.syncQoderGoal(binding)) {
      throw new Error('Qoder did not confirm the goal change.');
    }
    if (beforeRead !== state.goalVersion) this.runtime.emitSession(binding);
    const confirmed = request.action === 'clear' ? !state.goal : request.action === 'set'
      ? state.goal?.objective === objective && state.goal?.status === 'active'
      : sameAgentGoal(previous, state.goal) && state.goal?.status === (request.action === 'pause' ? 'paused' : 'active');
    if (!confirmed) throw new Error('Qoder reported a different goal. Check the current goal.');
    if (!result) {
      if (state.goal?.status === 'active' && command.turn && this.runtime.isCurrentTurn(binding, command.turn)) {
        command.turn.managedGoalVersion = state.goalVersion;
      }
      return;
    }
    // 1.1.89 persists set/resume but cannot start its interactive goal loop.
    // Only that exact result, plus verified state, needs a work prompt.
    if (command.needsPrompt && state.goal?.status === 'active' && (request.action === 'set' || request.action === 'resume')) {
      const version = state.goalVersion;
      await this.startGoalTurn(binding, [{ type: 'text', text: 'Work toward the active session goal and report the result.\n\n' + state.goal.objective }], () => {
        if (binding.sessionState !== state || state.goalVersion !== version) throw new Error('The goal changed.');
      }, () => {
        if (binding.activeTurn) binding.activeTurn.managedGoalVersion = version;
      });
    }
  }

  private async syncQwenGoal(binding: AcpBinding) {
    const state = binding.sessionState;
    const version = state.goalVersion;
    // Older Qwen adapters may not implement the read extension at all.
    const response = await this.helpers.withTimeout(binding.connection.request(QWEN_GOAL_GET, { sessionId: binding.sessionId }),
      Math.min(this.runtime.requestTimeoutMs, 2500), 'Qwen goal status').catch(() => null);
    const read = readQwenGoal(response);
    if (!read || !this.runtime.isOpenBinding(binding) || binding.sessionState !== state) return;
    state.goalProtocol = read.protocol;
    if (version === state.goalVersion) {
      state.apply({ sessionId: binding.sessionId, update: { sessionUpdate: 'session_info_update', _meta: { goal: read.goal } } });
    }
  }

  private async changeQwenGoal(binding: AcpBinding, request: AgentGoalRequest) {
    const state = binding.sessionState;
    const previous = state.localGoal === 'parked' ? null : state.goal;
    try {
      const response = await this.helpers.withTimeout(binding.connection.request(QWEN_GOAL_CONTROL, qwenGoalRequest(request, previous)),
        Math.min(this.runtime.requestTimeoutMs, 15_000), 'Qwen goal control');
      const read = readQwenGoal(response);
      if (read?.protocol !== 'qwen-v2') throw new Error('The agent did not return a goal snapshot.');
      this.runtime.requireOpenBinding(binding);
      if (state !== binding.sessionState) throw new Error('The active session changed.');
      // A session/update can arrive before its RPC result. Never rewind a
      // newer revision or restore a goal that has already been removed.
      if (state.goalVersion === request.goalVersion || (read.goal && state.goal && read.goal.goalId === state.goal.goalId
        && read.goal.revision! > state.goal.revision!)) {
        state.apply({ sessionId: binding.sessionId, update: { sessionUpdate: 'session_info_update', _meta: { goal: read.goal } } });
        this.runtime.emitSession(binding);
      }
      const confirmed = request.action === 'clear' ? !state.goal && !read.goal
        : request.action === 'set' ? state.goal?.objective === request.objective && read.goal?.goalId === state.goal?.goalId
          && (!previous || previous.status === 'complete' || state.goal?.goalId === previous.goalId)
          : previous?.goalId === state.goal?.goalId && state.goal?.status === (request.action === 'pause' ? 'paused' : 'active');
      if (!confirmed) throw new Error('The agent reported a different goal. Check the current goal.');
    } catch (error) {
      // A revision conflict or a lost reply warrants a fresh read, never a
      // second mutation against the new version.
      if (this.runtime.isOpenBinding(binding) && state === binding.sessionState) {
        await this.syncQwenGoal(binding);
        if (this.runtime.isOpenBinding(binding) && state === binding.sessionState) this.runtime.emitSession(binding);
      }
      throw new Error(this.helpers.acpErrorMessage(error), { cause: error });
    }
  }

  private async changeNativeGoal(binding: AcpBinding, request: AgentGoalRequest, restart: boolean) {
    const state = binding.sessionState;
    const previous = state.goal;
    if (state.localGoal === 'parked' && previous && request.action !== 'resume') {
      state.setLocalGoal('parked', request.action === 'clear' ? null : { ...previous, objective: request.objective! });
      this.runtime.emitSession(binding);
      return;
    }
    const park = restart && (request.action === 'pause' || request.action === 'pauseAndSet');
    const hook = state.goalProtocol === 'qwen-hook';
    const action = park ? 'clear' : state.localGoal === 'parked' || (hook && request.action === 'resume') ? 'set' : request.action;
    const objective = request.objective ?? previous?.objective;
    // A terminal legacy hook can report failure after removing its rule.
    // Confirm it is absent without clearing a replacement in the session.
    if (hook && action === 'clear' && previous?.status === 'blocked') {
      await this.syncQwenGoal(binding);
      this.runtime.requireOpenBinding(binding);
      if (state !== binding.sessionState) throw new Error('The active session changed.');
      this.runtime.emitSession(binding);
      if (state.goal) throw new Error('Could not confirm removal. Check the current goal.');
      return;
    }
    if (hook && action === 'clear' && binding.activeTurn?.managedGoalVersion === request.goalVersion) {
      await this.runtime.cancel(binding.agentId, request.goalVersion);
      this.runtime.requireOpenBinding(binding);
      if (state !== binding.sessionState || (state.goal && state.goalVersion !== request.goalVersion)) {
        throw new Error('The goal changed during interruption.');
      }
      if (!state.goal) {
        if (park && previous) {
          state.setLocalGoal('parked', { objective: objective!, createdAt: previous.createdAt, status: 'paused' });
          this.runtime.emitSession(binding);
        }
        return;
      }
    }
    const params = { sessionId: binding.sessionId, action, ...(action === 'set' ? { objective } : {}) };
    // Some adapters keep set/resume requests open until the resulting Turn
    // finishes. Only a matching change of this Goal confirms the transition.
    const timeoutMs = Math.min(this.runtime.requestTimeoutMs, 15_000);
    let check!: () => void;
    const confirmation = new Promise<void>((resolve, reject) => {
      check = () => {
        if (!this.runtime.isOpenBinding(binding) || binding.sessionState !== state) {
          reject(new Error('Session closed before the goal change was confirmed.'));
        } else if (state.goalVersion !== request.goalVersion) {
          const confirmed = action === 'clear' ? !state.goal
            : action === 'set' ? state.goal?.objective === objective && state.goal?.status === 'active'
              : sameAgentGoal(previous, state.goal) && state.goal?.status === (action === 'pause' ? 'paused' : 'active');
          if (confirmed) resolve();
          else reject(new Error('The agent reported a different goal. Check the current goal.'));
        }
      };
      this.runtime.on('session', check);
      this.runtime.on('agent-runtime', check);
      const dispatch = !hook ? binding.connection.request(GOAL_METHOD, params)
        : action === 'set' ? this.runtime.prompt(binding.agentId, [{ type: 'text', text: '/goal ' + objective }], {
          admissionDeadline: Date.now() + timeoutMs,
          beforePromptDispatch: () => {
            if (binding.sessionState !== state || state.goalVersion !== request.goalVersion
              || !this.snapshot(binding).goalControl.actions.includes(request.action)) throw new Error('The goal changed.');
          },
        }) : binding.connection.request(QWEN_GOAL_CLEAR, { sessionId: binding.sessionId });
      dispatch.then(result => {
        if (!hook || state.goalVersion !== request.goalVersion || binding.sessionState !== state || !this.runtime.isOpenBinding(binding)) return;
        if (action === 'clear' && record(result).cleared === true) {
          state.apply({ sessionId: binding.sessionId, update: { sessionUpdate: 'session_info_update', _meta: { goal: null } } });
          this.runtime.emitSession(binding);
        } else reject(new Error('The agent did not confirm the goal change.'));
      }).catch(error => reject(new Error(this.helpers.acpErrorMessage(error))));
    });
    try {
      await this.helpers.withTimeout(confirmation, timeoutMs, 'Goal change confirmation');
    } finally {
      this.runtime.off('session', check);
      this.runtime.off('agent-runtime', check);
    }
    if (hook && action === 'set' && binding.activeTurn && state.goal?.objective === objective) {
      binding.activeTurn.managedGoalVersion = state.goalVersion;
    }
    if (park && previous && !state.goal && this.runtime.isOpenBinding(binding) && binding.sessionState === state) {
      state.setLocalGoal('parked', { objective: objective!, createdAt: previous.createdAt, status: 'paused' });
      this.runtime.emitSession(binding);
    }
  }

  private async changePromptGoal(binding: AcpBinding, request: AgentGoalRequest, owner: 'command' | 'prompt', goalPrompt?: PromptBlock[]) {
    const { agentId, sessionState: state } = binding;
    const previous = state.goal?.status === 'complete' ? null : state.goal;
    const turn = binding.activeTurn;
    const assertCurrent = () => {
      this.runtime.requireOpenBinding(binding);
      if (binding.sessionState !== state || request.goalVersion !== state.goalVersion) throw new Error('The goal changed.');
      if (owner === 'command' && !goalCommandEnabled(state)) throw new Error('The goal command is unavailable.');
    };
    if (previous && (request.action === 'pause' || request.action === 'pauseAndSet'
      || request.action === 'clear' || request.action === 'complete')) {
      if (previous.status === 'active' && turn?.managedGoalVersion !== request.goalVersion) {
        throw new Error('The running turn does not belong to this goal.');
      }
      if (turn && turn.managedGoalVersion === request.goalVersion) {
        await this.runtime.cancel(agentId, request.goalVersion);
        this.runtime.requireOpenBinding(binding);
        if (binding.sessionState !== state || state.localGoal !== owner || !sameAgentGoal(state.goal, previous)) {
          throw new Error('The goal changed during interruption.');
        }
      }
      state.setLocalGoal(owner, request.action === 'clear' ? null
        : { ...previous, objective: request.objective ?? previous.objective,
          status: request.action === 'complete' ? 'complete' : 'paused' });
      this.runtime.emitSession(binding);
      return;
    }
    const objective = request.objective ?? previous?.objective;
    if (!objective) throw new Error('The goal has no objective.');
    if (previous && previous.status !== 'active' && request.action === 'set') {
      state.setLocalGoal(owner, { ...previous, objective, status: 'paused' });
      this.runtime.emitSession(binding);
      return;
    }
    const content = goalPrompt ?? [{ type: 'text', text: owner === 'command' ? '/' + acpSessionProviderPolicy(binding.provider).goalCommand + ' ' + objective
      : (previous ? 'Continue with this updated working goal' : 'Work toward this goal')
      + ' and report clearly when it is complete or blocked.\n\n' + objective }];
    const submitted = () => {
      assertCurrent();
      if (!binding.activeTurn) throw new Error('The goal turn ended before submission was confirmed.');
      state.setLocalGoal(owner, { objective, status: 'active', createdAt: previous?.createdAt ?? Date.now() });
      binding.activeTurn.managedGoalVersion = state.goalVersion;
      this.runtime.emitSession(binding);
    };
    if (turn) {
      if (turn.managedGoalVersion !== request.goalVersion || !this.runtime.canSteer(agentId)) {
        throw new Error('Wait for the current turn to finish or pause the running goal before editing.');
      }
      await this.runtime.steer(agentId, content, { beforePromptDispatch: assertCurrent });
      if (binding.activeTurn !== turn) throw new Error('The goal turn ended before the edit was confirmed.');
      submitted();
      return;
    }
    await this.startGoalTurn(binding, content, assertCurrent, submitted);
  }

  private async startGoalTurn(binding: AcpBinding, content: PromptBlock[], assertCurrent: () => void, submitted: () => void) {
    await new Promise<void>((resolve, reject) => {
      void this.runtime.prompt(binding.agentId, content, {
        beforePromptDispatch: assertCurrent,
        onSubmitted: () => {
          try { submitted(); resolve(); } catch (error) { reject(error); }
        },
      }).catch(reject);
    });
  }
}
