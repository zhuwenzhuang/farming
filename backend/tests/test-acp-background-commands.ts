import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { AcpBackgroundCommands } from '../acp-background-commands.cjs';
import { AcpRuntime } from '../acp-runtime.cjs';
import { isChatTurnState } from '../../shared/chat-turn-state';
import { projectAcpTranscript } from '../../src/components/code/acp/acp-entry-projection';

async function until(condition: () => boolean, message: string) {
  const deadline = Date.now() + 8000;
  while (!condition()) {
    assert(Date.now() < deadline, message);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

type Scenario = 'finish' | 'stop' | 'provider-exit' | 'legacy-qwen';
async function verify(provider: string, scenario: Scenario) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-background-'));
  const runtime = new AcpRuntime({ resolveLaunch: () => ({
    command: process.execPath, args: ['--import', path.resolve('node_modules/tsx/dist/loader.mjs'),
      path.resolve('backend/tests/fixtures/fake-acp-agent.mts')], version: 'background-fixture',
  }) });
  try {
    await runtime.prepareAgent({ agentId: provider, provider, capabilityRuntimeEpoch: 'test-session-1', providerHomePath: root, cwd: root,
      env: { ...process.env, FARMING_TEST_QWEN_BACKGROUND: provider === 'qwen' ? (scenario === 'legacy-qwen' ? 'metadata' : 'request') : '',
        FARMING_TEST_DETACHED_SURVIVES_CANCEL: provider === 'agy' ? '' : '1',
        FARMING_TEST_CODEX_BACKGROUND: provider === 'codex' ? '1' : '',
        FARMING_TEST_NATIVE_STEERING: provider === 'agy' ? 'concurrent-prompt' : '' } });
    const events: string[] = [];
    const prompt = runtime.prompt(provider, [{ type: 'text', text: 'Verify background command lifecycle' }], {
      onTurnSettled: value => { events.push(value.stopReason); },
    });
    void prompt.catch(() => {});
    await until(() => projectAcpTranscript(runtime.getSession(provider)).backgroundCommands === 2,
      provider + ' did not retain its background commands');
    assert.equal(runtime.getSession(provider).state, 'working');
    assert.deepEqual(events, []);
    assert.equal(projectAcpTranscript(runtime.getSession(provider)).backgroundCommands, 2);
    const awaited = projectAcpTranscript(runtime.getSession(provider)).awaitedTasks!;
    assert.deepEqual(awaited.map(task => [task.command, task.canStop]), [['build', false], ['tests', false]]);
    await assert.rejects(runtime.cancelBackgroundTask(provider, awaited[0].id, runtime.bindingEpoch(provider)), /no live/);
    if (scenario === 'provider-exit') {
      const child = runtime.bindings.get(provider)?.child;
      assert(child?.kill('SIGKILL'), 'the isolated fixture must be running');
      await assert.rejects(prompt);
      const snapshot = runtime.getSession(provider);
      assert(isChatTurnState(snapshot.chatTurn));
      assert.equal(snapshot.chatTurn.status, 'interrupted', provider);
      assert.equal(snapshot.detachedCommands, 0, 'a lost provider cannot confirm a live task');
      assert(!events.includes('end_turn'), 'provider loss must never signal success');
      return;
    }
    if (scenario === 'stop') {
      await runtime.cancel(provider);
      const end = await prompt;
      assert.equal(end.stopReason, 'cancelled');
      assert.deepEqual(events, ['cancelled']);
      assert.equal(runtime.getSession(provider).detachedCommands, provider === 'agy' ? 0 : 1,
        'only provider-confirmed daemon exits may remove the independent task');
      return;
    }
    if (provider === 'agy') {
      assert(runtime.canSteer(provider));
      // Antigravity >= 1.5.11 does not emit live user_message_chunk echoes, and
      // during a background-command wait no predecessor prompt RPC is in flight
      // to hand over. Confirm dispatch immediately instead of stalling until
      // the steer RPC finishes or times out into unknown.
      const silentSteer = await runtime.submitMessage(provider, [{ type: 'text', text: 'Hold silent steer during background wait' }], {
        delivery: 'steer',
        admissionDeadline: Date.now() + 1000,
      });
      assert.equal(silentSteer.steered, true);
      await fs.writeFile(path.join(root, '.release-background-steer'), '');
      await until(() => JSON.stringify(runtime.getSession(provider).entries).includes('Handled silent steer during background wait.'),
        'silent steer during background wait did not complete');
      const result = await runtime.submitMessage(provider, [{ type: 'text', text: 'Keep the existing build running' }], { delivery: 'steer' });
      assert.equal(result.steered, true);
      assert.equal(projectAcpTranscript(runtime.getSession(provider)).backgroundCommands, 2);
      assert.equal(runtime.getSession(provider).entries.filter(entry => entry.role === 'user'
        && entry.content?.some(block => block.text === 'Keep the existing build running')).length, 1,
        'echo arriving after immediate background-wait steer acceptance must deduplicate');
    }
    await fs.writeFile(path.join(root, '.finish-background-checks'), '');
    await prompt;
    assert.deepEqual(events, ['end_turn']);
    const snapshot = runtime.getSession(provider);
    assert.equal(snapshot.state, 'idle');
    assert.equal(snapshot.detachedCommands, 1, 'the development server still runs');
    assert.equal(projectAcpTranscript(snapshot).detachedCommands, 1);
    if (['qwen', 'claude', 'codex'].includes(provider)) {
      await runtime.prompt(provider, [{ type: 'text', text: 'Verify native background wake' }]);
      assert.equal(runtime.getSession(provider).detachedCommands, provider === 'qwen' ? 1 : 3);
      if (provider !== 'qwen') {
        const tasks = projectAcpTranscript(runtime.getSession(provider)).detachedTasks;
        assert.equal(tasks?.find(task => task.id === 'air-task:job-1')?.command, 'make verify');
        await assert.rejects(runtime.cancelBackgroundTask(provider, 'air-task:watcher', 'stale'), /earlier runtime/);
        const stopWatcher = () => runtime.cancelBackgroundTask(provider, 'air-task:watcher', runtime.bindingEpoch(provider));
        assert.deepEqual(await Promise.all([stopWatcher(), stopWatcher()]), [{ stopped: true }, { stopped: true }]);
        assert.equal(runtime.getSession(provider).detachedCommands, 2);
      }
      await fs.writeFile(path.join(root, '.start-native-wake'), '');
      await until(() => runtime.getSession(provider).state === 'working', provider + ' missed autonomous activity');
      const id = runtime.getSession(provider).providerTurnId;
      assert(id, 'independent activity has its own turn identity');
      if (provider === 'qwen') {
        await fs.writeFile(path.join(root, '.probe-wake-ownership'), '');
        await until(() => JSON.stringify(runtime.getSession(provider).entries).includes('Wake ownership checked.'), 'Qwen wake probe was not delivered');
        assert.equal(runtime.getSession(provider).providerTurnId, id, 'unrelated or incompatible end events cannot close this reply');
      }
      await fs.writeFile(path.join(root, '.end-native-wake'), '');
      await until(() => runtime.getSession(provider).state === 'idle', provider + ' did not settle the wake');
      assert.equal(runtime.getSession(provider).detachedCommands, 1, 'the unrelated server remains running');
    }
    const nextTurn = await runtime.prompt(provider, [{ type: 'text', text: 'Finish the previous daemon during this turn' }], {
      onTurnSettled: value => { events.push(value.stopReason); },
    });
    assert.equal(nextTurn.stopReason, 'end_turn');
    assert.deepEqual(events, ['end_turn', 'end_turn']);
    assert.equal(runtime.getSession(provider).detachedCommands, 0, 'late progress must not revive the preceding daemon');
    if (provider === 'opencode') {
      const pending = runtime.prompt(provider, [{ type: 'text', text: 'Run checkout watchers' }]);
      void pending.catch(() => {});
      const tasks = () => projectAcpTranscript(runtime.getSession(provider)).awaitedTasks || [];
      await until(() => tasks().length === 2, 'both owned watchers must be listed');
      const [compiler, formatter] = tasks();
      assert(compiler.canStop && formatter.canStop);
      const epoch = runtime.bindingEpoch(provider);
      await assert.rejects(runtime.cancelBackgroundTask(provider, compiler.id, 'stale'), /earlier runtime/);
      await runtime.cancelBackgroundTask(provider, compiler.id, epoch);
      await until(() => tasks().length === 1, 'only the compiler should exit');
      assert.equal(tasks()[0].id, formatter.id);
      assert.equal(runtime.getSession(provider).state, 'working');
      await assert.rejects(runtime.cancelBackgroundTask(provider, compiler.id, epoch), /no live/);
      await runtime.cancelBackgroundTask(provider, formatter.id, epoch);
      await pending;
    }
  } finally {
    await runtime.dispose();
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function verifyWaitBoundaries() {
  const job = { id: 'build', status: 'in_progress' };
  mock.timers.enable({ apis: ['setTimeout'] });
  let permissionPending = true;
  const silent = new AcpBackgroundCommands([job], true, () => permissionPending);
  try {
    mock.timers.tick(30 * 60_000);
    permissionPending = false;
    const unknown = assert.rejects(silent.completion, /outcome is unknown/);
    mock.timers.tick(30 * 60_000);
    await unknown;
  } finally { silent.close(); mock.timers.reset(); }

  mock.timers.enable({ apis: ['setTimeout'] });
  let wakes = 1;
  const followup = new AcpBackgroundCommands([job], true, () => false, async () => wakes-- > 0);
  const reply = () => {
    followup.observe('agent_message_chunk', undefined, false, false);
    followup.observe('usage_update', undefined, false, false);
  };
  try {
    let settled = false;
    void followup.completion.then(() => { settled = true; });
    followup.observe('tool_call_update', { ...job, status: 'completed' }, true, false);
    reply();
    mock.timers.tick(3_000);
    await Promise.resolve();
    assert.equal(settled, false, 'another wake still needs its own response');
    followup.observe('tool_call', { id: 'read-report', status: 'in_progress' }, false, false, true);
    reply();
    mock.timers.tick(6_000);
    await Promise.resolve();
    assert.equal(settled, false, 'the agent is still reading the report');
    followup.observe('tool_call_update', { id: 'read-report', status: 'completed' }, false, false);
    reply();
    mock.timers.tick(3_000);
    assert.equal(await followup.completion, 'end_turn');
  } finally { followup.close(); mock.timers.reset(); }

  mock.timers.enable({ apis: ['setTimeout'] });
  const missingReply = new AcpBackgroundCommands([], true, () => false);
  try {
    const unknown = assert.rejects(missingReply.completion, /without a confirmed follow-up/);
    mock.timers.tick(120_000);
    await unknown;
  } finally { missingReply.close(); mock.timers.reset(); }

  // Live native work holds both long background commands (>30m) and long follow-up generation (>2m).
  mock.timers.enable({ apis: ['setTimeout'] });
  let nativeCommandActive = true;
  const longCommand = new AcpBackgroundCommands([job], true, () => false, async () => false, async () => nativeCommandActive);
  try {
    let settled = false;
    let rejected = false;
    void longCommand.completion.then(() => { settled = true; }, () => { rejected = true; });
    mock.timers.tick(30 * 60_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejected, false, 'live native command must not time out at 30 minutes');
    assert.equal(settled, false);
    // Live thought during open work also refreshes the silence timer.
    longCommand.observe('agent_thought_chunk', undefined, false, false);
    mock.timers.tick(30 * 60_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejected, false, 'repeated verified active checks keep long commands open');
    // Command ends, then model spends >2 minutes generating before emitting the follow-up reply.
    longCommand.observe('tool_call_update', { ...job, status: 'completed' }, true, false);
    mock.timers.tick(120_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejected, false, 'generating follow-up planner step must not time out at 2 minutes');
    nativeCommandActive = false;
    longCommand.observe('agent_message_chunk', undefined, false, false);
    longCommand.observe('usage_update', undefined, false, false);
    mock.timers.tick(3_000);
    assert.equal(await longCommand.completion, 'end_turn');
  } finally { longCommand.close(); mock.timers.reset(); }

  // When native activity is genuinely gone, the silence boundary still rejects honestly.
  mock.timers.enable({ apis: ['setTimeout'] });
  const staleReply = new AcpBackgroundCommands([], true, () => false, async () => false, async () => false);
  try {
    const unknown = assert.rejects(staleReply.completion, /without a confirmed follow-up/);
    mock.timers.tick(120_000);
    await unknown;
  } finally { staleReply.close(); mock.timers.reset(); }
}

async function verifyAgyTaskStop(mode: 'awaited' | 'detached') {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'farming-agy-background-stop-')));
  const detached = mode === 'detached';
  const fixtureSessionId = 'acp-agy-background-stop';
  let allowTaskRead!: () => void;
  let staleAssociation = false;
  const taskReadAllowed = new Promise<void>(resolve => { allowTaskRead = resolve; });
  const runtime = new AcpRuntime({
    resolveLaunch: () => ({
      command: process.execPath, args: ['--import', path.resolve('node_modules/tsx/dist/loader.mjs'),
        path.resolve('backend/tests/fixtures/fake-acp-agent.mts'), '--test-session-id', fixtureSessionId], version: 'background-fixture',
    }),
    cancelTimeoutMs: 1500,
    ...(detached ? { requestTimeoutMs: 1500 } : {}),
    readAgyBackgroundTaskIds: async (home: string, sessionId: string, toolCallIds: readonly string[]) => {
      assert.equal(home, root);
      assert.equal(sessionId, fixtureSessionId);
      await taskReadAllowed;
      return new Map((detached ? [1, 2, 3] : [1, 2]).flatMap(number => toolCallIds.includes(`agy-check-${number}`)
        ? [[`agy-check-${number}`, `${sessionId}/task-${number === 3 && staleAssociation ? 4 : number}`] as const] : []));
    },
  });
  try {
    await runtime.prepareAgent({ agentId: 'agy', provider: 'agy', capabilityRuntimeEpoch: 'agy-task-epoch',
      providerHomePath: root, cwd: root, env: { ...process.env, FARMING_TEST_NATIVE_STEERING: 'concurrent-prompt', FARMING_TEST_AGY_TASK_STOP: mode } });
    const prompt = runtime.prompt('agy', [{ type: 'text', text: 'Start identical Antigravity commands' }]);
    void prompt.catch(() => {});
    const tasks = () => projectAcpTranscript(runtime.getSession('agy'))[detached ? 'detachedTasks' : 'awaitedTasks'] || [];
    await until(() => tasks().length === 3, 'all three identical commands should be visible');
    assert(tasks().every(task => !task.canStop), 'pending provider identity must not grant Stop');
    allowTaskRead();
    await until(() => tasks().length === 3 && tasks().filter(task => task.canStop).length === (detached ? 3 : 2),
      'only commands with a resolved Antigravity task ID should offer Stop');
    const [first, second, third] = tasks();
    assert.deepEqual(tasks().map(task => task.command), ['make check', 'make check', 'make check']);
    assert.deepEqual([first.stopMode, second.stopMode, third.canStop], ['agent', 'agent', detached]);
    const epoch = runtime.bindingEpoch('agy');
    const stop = (id: string) => runtime.cancelBackgroundTask('agy', id, epoch);
    const requests = path.join(root, '.agy-stop-requests');
    await assert.rejects(runtime.cancelBackgroundTask('agy', first.id, 'stale'), /earlier runtime/);
    if (detached) {
      await prompt;
      assert.equal(runtime.getSession('agy').state, 'idle');
      staleAssociation = true;
      await assert.rejects(stop(third.id), /no longer available/);
      staleAssociation = false;
    } else {
      await assert.rejects(stop(third.id));
    }
    await assert.rejects(fs.access(requests), { code: 'ENOENT' });
    assert.deepEqual(await Promise.all([stop(first.id), stop(first.id)]), [{ stopped: true }, { stopped: true }]);
    assert.deepEqual(tasks().map(task => task.id), [second.id, third.id]);
    if (detached) {
      await until(() => runtime.getSession('agy').state === 'idle', 'the idle stop prompt should finish');
      await assert.rejects(stop(second.id), /outcome unknown/);
      assert.equal(tasks().find(task => task.id === second.id)?.canStop, false);
      await assert.rejects(stop(second.id), /no longer available/);
    } else {
      assert.equal(runtime.getSession('agy').state, 'working');
      await assert.rejects(stop(second.id), /could not stop/);
    }
    assert.deepEqual(tasks().map(task => task.id), [second.id, third.id], 'the provider did not confirm the second stop');
    if (detached) {
      await assert.rejects(stop(third.id), /outcome unknown/, 'exit without the kill receipt cannot confirm Stop');
      await assert.rejects(stop(third.id), /no longer available/);
      assert.deepEqual(tasks().map(task => task.id), [second.id]);
    }
    assert.equal(await fs.readFile(requests, 'utf8'), detached ? '1\n2\n3\n' : '1\n2\n', 'one provider request per exact task');
  } finally {
    allowTaskRead();
    try { await runtime.dispose(); }
    finally { await fs.rm(root, { recursive: true, force: true }); }
  }
}

async function main() {
  const providers = ['agy', 'claude', 'codex', 'pi', 'opencode', 'qwen', 'qoder'];
  for (const scenario of ['finish', 'stop', 'provider-exit'] as const) {
    const results = await Promise.allSettled(providers.map(provider => verify(provider, scenario)));
    const failures = results.flatMap((result, index) => result.status === 'rejected'
      ? [new Error(providers[index] + ' / ' + scenario, { cause: result.reason })] : []);
    if (failures.length) throw new AggregateError(failures, 'Background lifecycle regression');
  }
  await verify('qwen', 'legacy-qwen');
  await verifyAgyTaskStop('awaited');
  await verifyAgyTaskStop('detached');
  await verifyWaitBoundaries();
  console.log('All seven ACP providers passed the background-command lifecycle');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
