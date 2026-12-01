import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { AcpRuntime } = require('../acp-runtime.cjs');
const fixture = path.join(__dirname, 'fixtures', 'fake-acp-agent.mts');
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('FARMING_')));

function historyMarker(configDir: string, sessionId: string) {
  return path.join(configDir, 'fake-acp-session-state', crypto.createHash('sha256').update(sessionId).digest('hex') + '.permission-history.json');
}

function messages(runtime, agentId: string) {
  return runtime.getSession(agentId).entries.filter(entry => entry.type === 'message')
    .map(entry => entry.content.map(block => block.type === 'text' ? block.text : '').join(''));
}

async function waitingPermission(runtime, agentId: string) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const permission = runtime.getSession(agentId).pendingPermissions[0];
    if (permission) return permission;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Fixture did not request permission within five seconds');
}

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-permission-history-'));
  const workspace = path.join(root, 'workspace');
  const configDir = path.join(root, 'config');
  const foreignConfig = path.join(root, 'foreign-config');
  fs.mkdirSync(workspace);
  const runtimes: Array<{ dispose(): Promise<void> }> = [];
  const runtimeFor = (directory: string) => {
    const runtime = new AcpRuntime({ configDir: directory, resolveLaunch: () => ({
      command: process.execPath, args: ['--import', require.resolve('tsx'), fixture], version: 'test',
    }) });
    runtimes.push(runtime);
    return runtime;
  };
  const prepare = (runtime, agentId: string, directory: string, sessionId = 'existing-session') => runtime.prepareAgent({
    agentId, provider: 'claude', cwd: workspace, sessionId, approvalMode: 'approve',
    env: { ...environment, FARMING_CONFIG_DIR: directory },
  });
  try {
    const runtime = runtimeFor(configDir);
    await prepare(runtime, 'default', configDir);
    assert.deepEqual(messages(runtime, 'default'), ['historical question', 'historical answer']);
    const defaultPrompt = runtime.prompt('default', 'Default permission turn must not alter canned history');
    const defaultPermission = await waitingPermission(runtime, 'default');
    runtime.respondPermission('default', defaultPermission.requestId, 'allow');
    assert.equal((await defaultPrompt).stopReason, 'end_turn');
    assert.equal(fs.existsSync(historyMarker(configDir, 'existing-session')), false);
    await runtime.unregisterAgentAndWait('default');
    await prepare(runtime, 'default-reloaded', configDir);
    assert.deepEqual(messages(runtime, 'default-reloaded'), ['historical question', 'historical answer']);
    await runtime.unregisterAgentAndWait('default-reloaded');

    fs.writeFileSync(path.join(workspace, '.fake-acp-permission-history'), '1');
    await prepare(runtime, 'retained', configDir);
    const originalChild = runtime.bindings.get('retained').child;
    const prompts = ['Approve the actual first native permission turn', 'Approve the actual second native permission turn'];
    for (const [index, prompt] of prompts.entries()) {
      const previous = fs.existsSync(historyMarker(configDir, 'existing-session'))
        ? fs.readFileSync(historyMarker(configDir, 'existing-session'), 'utf8') : null;
      const completion = runtime.prompt('retained', prompt);
      const permission = await waitingPermission(runtime, 'retained');
      assert.equal(fs.existsSync(historyMarker(configDir, 'existing-session')), previous !== null);
      if (previous !== null) assert.equal(fs.readFileSync(historyMarker(configDir, 'existing-session'), 'utf8'), previous);
      runtime.respondPermission('retained', permission.requestId, 'allow');
      assert.equal((await completion).stopReason, 'end_turn');
      assert.equal(runtime.getSession('retained').entries.find(entry => entry.type === 'tool').status, 'completed');
      const history = JSON.parse(fs.readFileSync(historyMarker(configDir, 'existing-session'), 'utf8'));
      assert.equal(history.sessionId, 'existing-session');
      assert.deepEqual(history.turns.map(turn => turn.prompt), prompts.slice(0, index + 1));
      assert(history.turns.every(turn => turn.reply === 'ACP reply'));
    }
    assert.equal(await runtime.unregisterAgentAndWait('retained'), true);
    assert(originalChild.exitCode !== null || originalChild.signalCode !== null);
    await prepare(runtime, 'reloaded', configDir);
    assert.notEqual(runtime.bindings.get('reloaded').child.pid, originalChild.pid);
    assert.equal(runtime.getSession('reloaded').sessionId, 'existing-session');
    assert.deepEqual(messages(runtime, 'reloaded'), prompts.flatMap(prompt => [prompt, 'ACP reply']));
    await runtime.unregisterAgentAndWait('reloaded');

    const foreignRuntime = runtimeFor(foreignConfig);
    await prepare(foreignRuntime, 'foreign-config', foreignConfig);
    assert.deepEqual(messages(foreignRuntime, 'foreign-config'), ['historical question', 'historical answer']);
    await foreignRuntime.unregisterAgentAndWait('foreign-config');
    fs.copyFileSync(historyMarker(configDir, 'existing-session'), historyMarker(configDir, 'foreign-session'));
    await assert.rejects(prepare(runtime, 'foreign-session', configDir, 'foreign-session'), /exact Session/);
    await runtime.unregisterAgentAndWait('foreign-session');

    await prepare(runtime, 'pending', configDir, 'pending-session');
    const pending = runtime.prompt('pending', 'Do not persist an unapproved permission turn');
    const pendingOutcome = pending.then(() => undefined, () => undefined);
    await waitingPermission(runtime, 'pending');
    assert.equal(fs.existsSync(historyMarker(configDir, 'pending-session')), false);
    await runtime.unregisterAgentAndWait('pending');
    await pendingOutcome;
    assert.equal(fs.existsSync(historyMarker(configDir, 'pending-session')), false);
    assert(!fs.readdirSync(path.join(configDir, 'fake-acp-session-state')).some(filename => filename.endsWith('.tmp')));

    fs.unlinkSync(path.join(workspace, '.fake-acp-permission-history'));
    await prepare(runtime, 'opt-out', configDir);
    assert.deepEqual(messages(runtime, 'opt-out'), ['historical question', 'historical answer']);
    await runtime.unregisterAgentAndWait('opt-out');
    console.log('ACP permission fixture preserves two completed actual turns after process replacement, isolates Config/Session, and leaves default and pending history unchanged');
  } finally {
    await Promise.all(runtimes.map(runtime => runtime.dispose()));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
