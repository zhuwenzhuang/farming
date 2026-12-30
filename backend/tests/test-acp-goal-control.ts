import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentGoalAction, AgentGoalControl } from '../../shared/agent-goal';
import { goalControl } from '../acp-goal-control.cjs';
import { readQwenGoal } from '../acp-qwen-goal.cjs';
import { readQoderGoal } from '../acp-qoder-goal.cjs';
import { AcpRuntime } from '../acp-runtime.cjs';
import { AcpSessionState } from '../acp-session-state.cjs';

function createRuntime(root: string) {
  return new AcpRuntime({ configDir: root, requestTimeoutMs: 1500, resolveLaunch: () => ({
    command: process.execPath, args: ['--import', require.resolve('tsx'),
      path.resolve('backend/tests/fixtures/fake-acp-agent.mts')], version: 'fixture',
  }) });
}

async function withAgent(profile: string, run: (runtime: AcpRuntime) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-goal-'));
  const runtime = createRuntime(root);
  try {
    const provider = profile === 'goal-command' ? 'agy' : profile === 'goal-restart' ? 'claude' : profile === 'goal-qoder' ? 'qoder' : 'qwen';
    await runtime.prepareAgent({ agentId: 'test', provider,
      cwd: root, providerHomePath: root, capabilityRuntimeEpoch: 'epoch',
      env: { ...process.env, FARMING_TEST_ACP_GOAL_PROFILE: profile, QODER_CONFIG_DIR: root } });
    await run(runtime);
  } finally {
    await runtime.dispose();
    await fs.rm(root, { recursive: true, force: true });
  }
}

const target = (runtime: AcpRuntime) => runtime.getSession('test').goalControl as AgentGoalControl;
const change = (runtime: AcpRuntime, action: AgentGoalAction, objective?: string) =>
  runtime.controlGoal('test', { ...target(runtime), action, objective });

test('Goal version ignores usage, fences ABA and rejects unknown native methods and versions', () => {
  const state = new AcpSessionState({ sessionId: 'one', provider: 'claude' });
  const update = (status: string, tokensUsed: number) => state.apply({ sessionId: 'one', update: {
    sessionUpdate: 'session_info_update', _meta: { goal: { objective: 'Goal', status, tokensUsed } },
  } });
  update('active', 0);
  const first = state.goalVersion;
  update('active', 3);
  assert.equal(state.goalVersion, first);
  update('paused', 4);
  update('active', 5);
  assert.notEqual(state.goalVersion, first);
  for (const [version, controlMethod] of [[2, '_session/goal'], [1, 'session/prompt']]) {
    assert.deepEqual(goalControl(state, { jetbrains: { air: { version: 1, goal: {
      version, controlMethod, actions: ['clear', 'set'],
    } } } }, 'epoch').actions, []);
  }
});

test('Confirmed changes only, exact target, bounded failure, no concurrent mutation or implicit replay', () =>
  withAgent('goal-native', async runtime => {
    const first = target(runtime);
    assert.equal(first.mode, 'native');
    for (const extra of [{ sessionId: 'another' }, { runtimeEpoch: 'earlier' }, { objective: ' ' }, { action: 'execute' }]) {
      await assert.rejects(runtime.controlGoal('test', { ...first, action: 'set', objective: 'X', ...extra }));
    }
    await assert.rejects(change(runtime, 'set', 'Reject this goal'), /Rejected goal|Invalid params/i);
    const listeners = runtime.listenerCount('session');
    await assert.rejects(change(runtime, 'set', 'Unconfirmed goal'), /timed out/);
    assert.equal(runtime.listenerCount('session'), listeners);
    assert.equal(runtime.getSession('test').goal, null);
    const pending = change(runtime, 'set', 'Delayed goal');
    await assert.rejects(change(runtime, 'set', 'Another goal'), /progress/);
    await assert.rejects(runtime.closeSession('test'), /not ready/);
    assert.equal((await pending).goal?.objective, 'Delayed goal');
    await assert.rejects(runtime.controlGoal('test', { ...first, action: 'clear' }), /changed/);
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.equal((await change(runtime, 'resume')).goal?.status, 'active');
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('Set/clear-only native adapter parks the objective and resumes edits without inventing a pause RPC', () =>
  withAgent('goal-restart', async runtime => {
    assert.equal(target(runtime).mode, 'restart');
    await assert.rejects(change(runtime, 'set', 'clear'), /reserved/);
    await change(runtime, 'set', 'First');
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.equal((await change(runtime, 'set', 'Revised')).goal?.status, 'paused');
    assert.equal((await change(runtime, 'resume')).goal?.objective, 'Revised');
    await change(runtime, 'pause');
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('Prompt goals pause their own turn, never an unrelated one, and restore without starting work', () =>
  withAgent('goal-prompt', async runtime => {
    assert.equal(target(runtime).mode, 'prompt');
    const started = await change(runtime, 'set', 'Hold this goal');
    assert.equal(started.goal?.status, 'active');
    const binding = runtime.bindings.get('test')!;
    const runningTurn = binding.activeTurn;
    assert.equal((await change(runtime, 'set', 'New objective')).goal?.objective, 'New objective');
    assert.equal(binding.activeTurn, runningTurn);
    assert.equal(binding.activeTurn?.managedGoalVersion, target(runtime).goalVersion);
    const checkpoint = binding.sessionState.exportRecoveryCheckpoint();
    const restored = AcpSessionState.fromCheckpoint(checkpoint)!;
    assert.equal(restored.goal?.status, 'paused');
    assert.equal(restored.localGoal, 'prompt');
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.equal(runtime.getSession('test').state, 'idle');
    assert.equal((await change(runtime, 'set', 'Revised')).goal?.status, 'paused');
    await change(runtime, 'resume');
    await binding.activeTurn?.completion;
    assert.equal(binding.sessionState.goal?.status, 'waiting');
    const another = runtime.prompt('test', [{ type: 'text', text: 'Work toward this goal and report clearly. Hold this goal' }]);
    assert.equal((await change(runtime, 'clear')).goal, null);
    assert.equal(runtime.getSession('test').state, 'working');
    await runtime.cancel('test');
    await another;
    await change(runtime, 'set', 'One more attempt');
    await binding.activeTurn?.completion;
    assert.equal((await change(runtime, 'complete')).goal?.status, 'complete');
    assert.equal(binding.sessionState.entries.filter(entry => entry.type === 'goal_completion').length, 1);
  }));

test('An agy /goal is a managed command only when advertised. Manual invocations participate too', () =>
  withAgent('goal-command', async runtime => {
    assert.equal(target(runtime).mode, 'command');
    const binding = runtime.bindings.get('test')!;
    const restored = AcpSessionState.fromCheckpoint(binding.sessionState.exportCheckpoint())!;
    assert.deepEqual(restored.availableCommands, binding.sessionState.availableCommands);
    assert.equal(goalControl(restored, {}, 'next').mode, 'prompt');
    restored.apply({ sessionId: restored.sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: {} } });
    assert.equal(goalControl(restored, {}, 'next').mode, 'prompt');
    const sent: string[] = [];
    const prompt = binding.connection.prompt.bind(binding.connection);
    binding.connection.prompt = params => {
      sent.push(JSON.stringify(params.prompt));
      return prompt(params);
    };
    await change(runtime, 'set', 'Hold this goal');
    assert.ok(sent[0].includes('/goal Hold this goal'));
    assert.ok(target(runtime).actions.includes('pauseAndSet'));
    assert.equal((await change(runtime, 'pauseAndSet', 'New version')).goal?.status, 'paused');
    assert.equal(binding.activeTurn, null);
    await change(runtime, 'resume');
    await binding.activeTurn?.completion;
    assert.ok(sent[1].includes('/goal New version'));
    assert.equal(binding.sessionState.goal?.status, 'waiting');
    await change(runtime, 'complete');
    await runtime.prompt('test', [{ type: 'text', text: '/goal Manual goal\nsecond line' }]);
    assert.equal(binding.sessionState.goal?.objective, 'Manual goal\nsecond line');
    assert.equal(binding.sessionState.goal?.status, 'waiting');
    await change(runtime, 'clear');
    binding.sessionState.availableCommands = [{ name: 'goal', _meta: { isSkill: true } }];
    assert.equal(target(runtime).mode, 'prompt');
    binding.sessionState.availableCommands = [{ name: 'goal', _meta: { source: 'project' } }];
    assert.equal(target(runtime).mode, 'prompt');
    binding.sessionState.availableCommands = [{ name: 'goal', description: 'My custom command' }];
    assert.equal(target(runtime).mode, 'prompt');
    binding.sessionState.availableCommands = [];
    assert.equal(target(runtime).mode, 'prompt');
  }));

test('Qwen V2 controls use the exact ID and revision, respect paused edits and refresh on conflicts', () =>
  withAgent('goal-qwen-v2', async runtime => {
    assert.equal(target(runtime).mode, 'native');
    assert.equal(target(runtime).editKeepsStatus, true);
    const first = await change(runtime, 'set', 'Review this');
    assert.equal(first.goal?.turnsUsed, 2);
    assert.equal(first.goal?.turnBudget, 8);
    assert.equal(first.goal?.timeUsedSeconds, 8);
    assert.equal(first.goal?.timeBudgetSeconds, 600);
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    const edit = await change(runtime, 'set', 'Revised objective');
    assert.equal(edit.goal?.status, 'paused');
    assert.equal(edit.goal?.revision, 2);
    await assert.rejects(change(runtime, 'set', 'Simulate a conflict'));
    assert.equal(runtime.bindings.get('test')?.sessionState.goal?.objective, 'Changed elsewhere');
    assert.equal((await change(runtime, 'resume')).goal?.status, 'active');
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('A parked legacy Qwen goal resumes as a new native goal after upgrading to V2', () =>
  withAgent('goal-qwen-v2', async runtime => {
    const state = runtime.bindings.get('test')!.sessionState;
    state.setLocalGoal('parked', { objective: 'Keep the previous goal', status: 'paused' });
    const resumed = await change(runtime, 'resume');
    assert.equal(resumed.goal?.objective, 'Keep the previous goal');
    assert.equal(resumed.goal?.goalId, 'fixture');
    assert.equal(resumed.goal?.status, 'active');
    assert.equal(state.localGoal, null);
    assert.equal(resumed.goalControl.mode, 'native');
  }));

test('Goal snapshots distinguish revision changes, usage and malformed legacy compatibility payloads', () => {
  assert.equal(readQwenGoal({ active: null, snapshot: { v: 3 } }), undefined);
  assert.equal(readQwenGoal({ snapshot: { v: 2, goal: { objective: 'Missing version', status: 'active' } } }), undefined);
  const state = new AcpSessionState({ sessionId: 's', provider: 'qwen' });
  const update = (revision: number, turnCount: number) => state.apply({ sessionId: 's', update: {
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' }, _meta: {
      goalState: { v: 2, goal: { goalId: 'id', revision, objective: 'New goal', status: 'active', turnCount } },
      goalStatus: { kind: 'cleared' },
    },
  } });
  update(1, 1);
  const version = state.goalVersion;
  update(1, 2);
  assert.equal(state.goal?.turnsUsed, 2);
  assert.equal(state.goalVersion, version);
  update(3, 2);
  assert.notEqual(state.goalVersion, version);
  assert.equal(state.entries.length, 0);
  const air = new AcpSessionState({ sessionId: 'a', provider: 'claude' });
  air.apply({ sessionId: 'a', update: { sessionUpdate: 'session_info_update', _meta: { jetbrains: { air: {
    version: 1, goal: { objective: 'Review', status: 'active', iterations: 4, lastReason: 'Two files remain' },
  } } } } });
  assert.equal(air.goal?.turnsUsed, 4);
  assert.equal(air.goal?.lastReason, 'Two files remain');
});

test('Legacy Qwen goals wait for the command list, park on edit, clear through the legacy RPC', () =>
  withAgent('goal-qwen-hook', async runtime => {
    const binding = runtime.bindings.get('test')!;
    const start = await change(runtime, 'set', 'Initial goal');
    assert.equal(start.goalControl.mode, 'restart');
    assert.equal(start.goal?.status, 'active');
    await binding.activeTurn?.completion;
    assert.ok(target(runtime).actions.includes('pauseAndSet'));
    await assert.rejects(change(runtime, 'pauseAndSet', 'cancel'), /reserved/);
    const parked = await change(runtime, 'pauseAndSet', 'Revised goal');
    assert.equal(parked.goal?.status, 'paused');
    assert.equal((await change(runtime, 'resume')).goal?.objective, 'Revised goal');
    await binding.activeTurn?.completion;
    assert.equal((await change(runtime, 'clear')).goal, null);
    await change(runtime, 'set', 'Hold legacy goal');
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.equal(binding.state, 'idle');
    assert.equal(binding.stopReason, 'cancelled');
    await change(runtime, 'clear');
    binding.sessionState.apply({ sessionId: binding.sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' },
      _meta: { goalTerminal: { kind: 'failed', condition: 'Terminated externally', lastReason: 'No progress' } },
    } });
    assert.equal(binding.sessionState.goal?.status, 'blocked');
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('Qoder checks the exact session record, executes once on interactive-only replies and protects unrelated work', () =>
  withAgent('goal-qoder', async runtime => {
    const binding = runtime.bindings.get('test')!;
    assert.equal(target(runtime).mode, 'persistent');
    await assert.rejects(change(runtime, 'set', 'take'), /reserved/);
    const first = await change(runtime, 'set', 'Hold this goal');
    assert.equal(first.goal?.status, 'active');
    assert.equal(first.goal?.turnBudget, 100);
    assert.equal(binding.activeTurn?.managedGoalVersion, target(runtime).goalVersion);
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.equal((await change(runtime, 'resume')).goal?.status, 'active');
    assert.equal((await change(runtime, 'set', 'Revised goal')).goal?.objective, 'Revised goal');
    await binding.activeTurn?.completion;
    const unrelated = runtime.prompt('test', [{ type: 'text', text: 'Work toward this goal and report clearly. Hold this goal' }]);
    await assert.rejects(change(runtime, 'clear'), /Wait for the current turn/);
    await runtime.cancel('test');
    await unrelated;
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('A long Qoder command gives control back as soon as persistence is verified, without a second turn', () =>
  withAgent('goal-qoder', async runtime => {
    const binding = runtime.bindings.get('test')!;
    const prompts: string[] = [];
    const prompt = binding.connection.prompt.bind(binding.connection);
    binding.connection.prompt = params => {
      assert.ok(Array.isArray(params.prompt));
      prompts.push(String(params.prompt[0]?.text));
      return prompt(params);
    };
    const objective = 'Run within the Qoder command';
    const first = await change(runtime, 'set', objective);
    assert.equal(first.goal?.objective, objective);
    assert.equal(binding.activeTurn?.managedGoalVersion, first.goalControl.goalVersion);
    assert.equal((await change(runtime, 'pause')).goal?.status, 'paused');
    assert.deepEqual(prompts, ['/goal ' + objective, '/goal pause']);
    assert.equal(binding.activeTurn, null);
    assert.equal((await change(runtime, 'clear')).goal, null);
  }));

test('Qoder refuses another owner, a foreign session path and linked records', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'farming-qoder-goal-')));
  try {
    const folder = path.join(root, 'projects', root.replace(/[^A-Za-z0-9-]/g, '-'), 'goals');
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(folder, 'session.json');
    await fs.writeFile(file, JSON.stringify({ id: 'test', objective: 'Other goal', status: 'active', ownerSessionId: 'other' }));
    assert.equal(await readQoderGoal(root, root, 'session'), undefined);
    assert.equal(await readQoderGoal(root, root, '../session'), undefined);
    assert.equal(await readQoderGoal(root, root, 'unknown'), null);
    await fs.writeFile(file, JSON.stringify({ id: 'test', objective: 'Own goal', status: 'active' }));
    await fs.symlink(file, path.join(folder, 'link.json'));
    assert.equal(await readQoderGoal(root, root, 'link'), undefined);
    assert.equal((await readQoderGoal(root, root, 'session'))?.objective, 'Own goal');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Copilot only uses the autopilot command with already enabled autopilot and Allow All', () => {
  const state = new AcpSessionState({ sessionId: 'copilot', provider: 'copilot' });
  state.apply({ sessionId: 'copilot', update: { sessionUpdate: 'available_commands_update',
    availableCommands: [{ name: 'autopilot', input: { hint: '[on|off|<objective>] [--max-ai-credits <N>]' } }] } });
  assert.equal(goalControl(state, {}, 'epoch').mode, 'prompt');
  state.currentModeId = 'https://agentclientprotocol.com/protocol/session-modes#autopilot';
  state.configOptions = [{ id: 'allow_all', currentValue: 'off' }];
  assert.equal(goalControl(state, {}, 'epoch').mode, 'prompt');
  state.configOptions = [{ id: 'allow_all', currentValue: 'on' }];
  assert.equal(goalControl(state, {}, 'epoch').command, 'autopilot');
  state.currentModeId = 'https://agentclientprotocol.com/protocol/session-modes#agent';
  assert.equal(goalControl(state, {}, 'epoch').mode, 'prompt');
});

test('Editing while steering is unavailable requires explicit pause and save', () =>
  withAgent('goal-no-steer', async runtime => {
    await change(runtime, 'set', 'Hold this goal');
    assert.ok(target(runtime).actions.includes('pauseAndSet'));
    await assert.rejects(change(runtime, 'set', 'Not allowed'), /unavailable/);
    const updated = await change(runtime, 'pauseAndSet', 'Review this change');
    assert.equal(updated.goal?.objective, 'Review this change');
    assert.equal(updated.goal?.status, 'paused');
    assert.equal(runtime.getSession('test').state, 'idle');
    await assert.rejects(change(runtime, 'pauseAndSet', 'Duplicate'), /unavailable/);
  }));

test('Forks and other providers cannot inherit a live goal from checkpoints', () => {
  const state = new AcpSessionState({ sessionId: 'parent', provider: 'claude' });
  const objective = { objective: 'Original', status: 'active' };
  const report = () => state.apply({ sessionId: 'parent', update: { sessionUpdate: 'session_info_update', _meta: { goal: objective } } });
  const check = () => {
    assert.equal(AcpSessionState.fromCheckpoint(state.exportCheckpoint(), { sessionId: 'fork' })?.goal, null);
    assert.equal(AcpSessionState.fromCheckpoint(state.exportCheckpoint(), { provider: 'codex' })?.goal, null);
    assert.equal(AcpSessionState.fromCheckpoint(state.exportRecoveryCheckpoint(), { sessionId: 'fork' })?.goal, null);
  };
  for (const owner of ['prompt', 'parked'] as const) {
    state.setLocalGoal(owner, objective);
    check();
  }
  const previous = state.revision;
  report();
  assert.equal(state.localGoal, null);
  assert.ok(state.revision > previous);
  check();
});

test('Restarting the Host recovers a parked goal, never starts work, and persists cancellation', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-parked-goal-'));
  const load = async (epoch: string, check: (runtime: AcpRuntime) => Promise<void>) => {
    const runtime = createRuntime(root);
    try {
      await runtime.prepareAgent({ agentId: 'test', provider: 'claude', cwd: root, providerHomePath: root,
        capabilityRuntimeEpoch: epoch, sessionId: 'existing-session', historyMode: 'checkpoint',
        env: { ...process.env, FARMING_TEST_ACP_GOAL_PROFILE: 'goal-restart' } });
      await check(runtime);
    } finally { await runtime.dispose(); }
  };
  try {
    let stale: AgentGoalControl;
    await load('first', async runtime => {
      await change(runtime, 'set', 'First');
      await change(runtime, 'pause');
      await change(runtime, 'set', 'Revised');
      stale = target(runtime);
    });
    await load('second', async runtime => {
      assert.equal(runtime.getSession('test').state, 'idle');
      assert.equal(runtime.requireBinding('test').sessionState.goal?.objective, 'Revised');
      assert.equal(runtime.requireBinding('test').sessionState.goal?.status, 'paused');
      await assert.rejects(runtime.controlGoal('test', { ...stale, action: 'resume' }), /changed/);
      await change(runtime, 'clear');
    });
    await load('third', async runtime => {
      assert.equal(runtime.getSession('test').goal, null);
    });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Completed goals rejoin the correct replayed prompt only once even after the next goal is cancelled', () => {
  const create = () => new AcpSessionState({ sessionId: 'same', provider: 'qwen' });
  const original = create();
  original.beginPrompt('First job');
  original.setLocalGoal('prompt', { objective: 'Verify build', status: 'complete', createdAt: 10 });
  original.beginPrompt('Second job');
  original.setLocalGoal('prompt', { objective: 'Verify build', status: 'complete', createdAt: 20 });
  original.setLocalGoal('prompt', null);
  const saved = original.exportRecoveryCheckpoint();
  const replay = create();
  replay.beginPrompt('First job');
  replay.beginPrompt('Second job');
  replay.beginPrompt('Later unrelated job');
  replay.restoreGoalMetadata(saved);
  replay.restoreGoalMetadata(saved);
  assert.deepEqual(replay.entries.map(entry => entry.type), ['message', 'goal_completion', 'message', 'goal_completion', 'message']);
  assert.deepEqual(replay.entries[1].goal, { objective: 'Verify build', status: 'complete', createdAt: 10 });
  assert.equal(replay.goal, null);
  const diverged = create();
  diverged.beginPrompt('Unrelated');
  diverged.beginPrompt('Second job');
  diverged.restoreGoalMetadata(saved);
  assert.equal(diverged.entries.some(entry => entry.type === 'goal_completion'), false);
});
