import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpRuntime } from '../acp-runtime.cts';
import { normalizeAgentGoal } from '../../shared/agent-goal';
import type { AgentGoalControl } from '../../shared/agent-goal';
import { publishTestGate } from './helpers/atomic-test-gate';

function turnStatus(turn: unknown) {
  assert.ok(turn && typeof turn === 'object' && 'status' in turn);
  return turn.status;
}

async function waitFor(predicate: () => boolean, label: string) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function scenario(status: 'completed' | 'interrupted' | 'failed') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-goal-lifecycle-'));
  const runtime = new AcpRuntime();
  const gate = path.join(root, 'finish-goal');
  const requestLog = path.join(root, 'requests.jsonl');
  try {
    await runtime.prepareAgent({
      agentId: 'goal-agent', provider: 'codex', cwd: root, projectWorkspace: root,
      providerHomeId: 'goal-test', providerHomePath: root,
      env: { ...process.env, CODEX_HOME: root,
        CODEX_PATH: path.join(__dirname, 'fixtures/fake-codex-app-server.ts'),
        FARMING_TEST_GOAL_COMPLETION_GATE: gate,
        FARMING_TEST_REQUEST_LOG_FILE: requestLog,
      },
    });
    await runtime.submitMessage('goal-agent', [{ type: 'text', text: 'Start the goal' }], { delivery: 'prompt' });
    await waitFor(() => JSON.stringify(runtime.getSession('goal-agent')).includes('Autonomous goal work is visible.'), 'autonomous content');
    const session = runtime.getSession('goal-agent');
    assert.equal(session.state, 'working', 'settling the user prompt must preserve the provider continuation');
    assert.equal(session.providerTurnId, 'goal-continuation');
    assert.equal(turnStatus(session.chatTurn), 'active');
    await waitFor(() => normalizeAgentGoal(runtime.getSession('goal-agent').goal)?.tokensUsed === 0, 'initial goal');
    assert.equal(session.canSteer, true);
    await runtime.steer('goal-agent', [{ type: 'text', text: 'Keep the work scoped' }]);
    assert.match(fs.readFileSync(requestLog, 'utf8'), /"method":"turn\/steer".*"expectedTurnId":"goal-continuation"/);
    if (status === 'interrupted') await runtime.cancel('goal-agent');
    else publishTestGate(gate, status);
    const expected = status === 'interrupted' ? 'cancelled' : status;
    await waitFor(() => turnStatus(runtime.getSession('goal-agent').chatTurn) === expected, expected);
    assert.equal(runtime.getSession('goal-agent').state, status === 'failed' ? 'error' : 'idle');
    assert.equal(runtime.getSession('goal-agent').providerTurnId, null);
    await waitFor(() => normalizeAgentGoal(runtime.getSession('goal-agent').goal)?.tokensUsed === 42, 'goal usage refresh');
    assert.equal(normalizeAgentGoal(runtime.getSession('goal-agent').goal)?.timeUsedSeconds, 12);
  } finally {
    await runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function controls() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-goal-controls-'));
  const runtime = new AcpRuntime({ requestTimeoutMs: 3000 });
  const requestLog = path.join(root, 'requests.jsonl');
  const id = 'native-goal';
  const gate = path.join(root, 'finish-goal');
  const target = () => runtime.getSession(id).goalControl as AgentGoalControl;
  try {
    await runtime.prepareAgent({
      agentId: id, provider: 'codex', cwd: root, projectWorkspace: root, capabilityRuntimeEpoch: 'epoch',
      providerHomeId: 'goal-test', providerHomePath: root,
      env: { ...process.env, CODEX_HOME: root, CODEX_PATH: path.join(__dirname, 'fixtures/fake-codex-app-server.ts'),
        FARMING_TEST_GOAL_CONTROL: '1', FARMING_TEST_GOAL_COMPLETION_GATE: gate, FARMING_TEST_REQUEST_LOG_FILE: requestLog },
    });
    assert.equal(target().mode, 'native');
    const initial = target();
    await assert.rejects(runtime.controlGoal(id, { ...initial, action: 'set', objective: 'x'.repeat(4001) }), /4000/);
    const first = await runtime.controlGoal(id, { ...initial, action: 'set', objective: 'First objective' });
    assert.equal(first.goal?.objective, 'First objective');
    await waitFor(() => runtime.getSession(id).providerTurnId === 'goal-continuation', 'goal-controlled native turn');
    await assert.rejects(runtime.controlGoal(id, { ...initial, action: 'clear' }), /changed/);
    await assert.rejects(runtime.controlGoal(id, { ...target(), action: 'resume' }), /unavailable/);
    const edited = await runtime.controlGoal(id, { ...target(), action: 'set', objective: 'Update the objective' });
    assert.equal(edited.goal?.objective, 'Update the objective');
    assert.equal((await runtime.controlGoal(id, { ...target(), action: 'pause' })).goal?.status, 'paused');
    assert.equal((await runtime.controlGoal(id, { ...target(), action: 'resume' })).goal?.status, 'active');
    assert.equal((await runtime.controlGoal(id, { ...target(), action: 'clear' })).goal, null);
    assert.equal(runtime.getSession(id).providerTurnId, 'goal-continuation', 'goal actions must not stop the in-flight turn');
    publishTestGate(gate, 'completed');
    await waitFor(() => runtime.getSession(id).state === 'idle', 'native goal turn settlement');
    const requests = fs.readFileSync(requestLog, 'utf8');
    assert.equal(requests.match(/"thread\/goal\/set"/g)?.length, 4);
    assert.equal(requests.match(/"thread\/goal\/clear"/g)?.length, 1);
    assert.doesNotMatch(requests, /"turn\/(start|interrupt)"/);
  } finally {
    if (!fs.existsSync(gate)) publishTestGate(gate, 'completed');
    await runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  await controls();
  for (const status of ['completed', 'interrupted', 'failed'] as const) await scenario(status);
  console.log('Codex ACP autonomous goal lifecycle passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
