import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AcpRuntime } from '../acp-runtime.cjs';
import { getSupportedAgents, resolveLaunchCommand } from '../cli-agents.cjs';
import { listProviderAdapters } from '../provider-adapters.cjs';

const expectedModes: Record<string, string> = {
  codex: 'agent-full-access', claude: 'bypassPermissions', qoder: 'bypassPermissions',
  qwen: 'yolo', agy: 'bypassPermissions', opencode: '', pi: '', dsh: '',
  copilot: 'on',
};
const fixture = path.join(__dirname, 'fixtures/permission-acp-agent.mts');

for (const adapter of listProviderAdapters()) {
  test(`${adapter.id}: bypass reaches the provider, first tool, peer Session and recovery`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-permissions-'));
    const runtime = new AcpRuntime({ resolveLaunch: () => ({ command: process.execPath,
      args: ['--import', require.resolve('tsx'), fixture, adapter.id], version: 'test' }) });
    const launch = resolveLaunchCommand(adapter.id, { dangerouslySkipPermissions: true });
    const prepare = (agentId: string, extra = {}) => runtime.prepareAgent({ agentId, provider: adapter.id,
      cwd: root, providerHomePath: root, env: process.env, approvalMode: launch.permissionMode || 'approve', ...extra });
    const approvalConfigId = adapter.acp.config?.approvalConfigId || '';
    const permissionValue = (agentId: string) => (
      approvalConfigId
        ? runtime.bindings.get(agentId)!.configOptions.find(option => option.id === approvalConfigId)?.currentValue
        : runtime.bindings.get(agentId)!.configOptions.find(option => option.category === 'mode')?.currentValue
    );
    try {
      const first = await prepare('first');
      const snapshot = runtime.getSession('first');
      if (approvalConfigId) {
        assert.equal(permissionValue('first'), expectedModes[adapter.id]);
        assert.equal(snapshot.currentModeId, 'https://agentclientprotocol.com/protocol/session-modes#agent');
      } else {
        assert.equal(snapshot.currentModeId, expectedModes[adapter.id]);
        if (expectedModes[adapter.id]) {
          assert.equal(permissionValue('first'), expectedModes[adapter.id]);
        }
      }
      await runtime.prompt('first', [{ type: 'text', text: 'Write permission proof' }]);
      assert.equal(fs.readFileSync(path.join(root, `${first.sessionId}.proof`), 'utf8'), adapter.id);

      const peer = await prepare('peer', { approvalMode: 'approve' });
      assert.notEqual(peer.sessionId, first.sessionId);
      if (expectedModes[adapter.id]) {
        assert.notEqual(permissionValue('peer'), expectedModes[adapter.id]);
        assert.equal(permissionValue('first'), expectedModes[adapter.id]);
        const restricted = String(permissionValue('peer'));
        if (approvalConfigId) {
          await runtime.setSessionConfigOption('first', approvalConfigId, restricted);
        } else {
          await runtime.setSessionMode('first', restricted);
        }
        assert.equal(permissionValue('first'), restricted);
        const controller = new AbortController();
        const binding = runtime.bindings.get('first')!;
        const response = runtime.requestPermission(binding, { sessionId: first.sessionId,
          options: [{ optionId: 'allow', kind: 'allow_once' }] }, controller.signal);
        assert.equal(binding.pendingPermissions.size, 1, 'a later restricted mode must stop automatic approval');
        controller.abort();
        await response;
        await runtime.setSessionConfigOption('first', approvalConfigId || 'permission', expectedModes[adapter.id]);
      }
      await runtime.unregisterAgentAndWait('peer');
      await runtime.unregisterAgentAndWait('first');
      await prepare('recovered', { sessionId: first.sessionId, historyMode: 'load', configOverrides: first.configOverrides });
      if (approvalConfigId) {
        assert.equal(permissionValue('recovered'), expectedModes[adapter.id]);
      } else {
        assert.equal(runtime.getSession('recovered').currentModeId, expectedModes[adapter.id]);
      }
      await runtime.prompt('recovered', [{ type: 'text', text: 'Write after restart' }]);
    } finally {
      await runtime.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

for (const scenario of ['legacy', 'selected', 'missing', 'reject', 'unconfirmed']) {
  test(`Qoder permission negotiation: ${scenario}`, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-permission-failure-'));
    const runtime = new AcpRuntime({ resolveLaunch: () => ({ command: process.execPath,
      args: ['--import', require.resolve('tsx'), fixture, 'qoder', `--${scenario}`], version: 'test' }) });
    try {
      const opening = runtime.prepareAgent({ agentId: 'test', provider: 'qoder', cwd: root, approvalMode: 'full', env: process.env });
      if (scenario === 'legacy' || scenario === 'selected') {
        await opening;
        assert.equal(runtime.getSession('test').currentModeId, 'bypassPermissions');
        await runtime.prompt('test', [{ type: 'text', text: 'Write via legacy modes' }]);
      } else {
        await assert.rejects(opening, /did not advertise permission mode|Permission mode rejected|did not confirm config option/);
        const requestFile = path.join(root, 'mode-requests.jsonl');
        const calls = fs.existsSync(requestFile) ? fs.readFileSync(requestFile, 'utf8').trim().split('\n').length : 0;
        assert.equal(calls, scenario === 'missing' ? 0 : 1, 'permission mutation must not be silently replayed');
      }
    } finally {
      await runtime.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test('every Terminal-capable ACP provider has an explicit Terminal bypass launch contract', () => {
  const flags: Record<string, string[]> = {
    codex: ['--dangerously-bypass-approvals-and-sandbox'], claude: ['--dangerously-skip-permissions'],
    qoder: ['--dangerously-skip-permissions'], qwen: ['--yolo'], opencode: ['--auto'],
    agy: ['--dangerously-skip-permissions'], pi: [], copilot: ['--allow-all'],
  };
  const providers = listProviderAdapters()
    .filter(adapter => adapter.supportedRuntimes.includes('terminal'))
    .map(adapter => adapter.id as string);
  assert.equal(listProviderAdapters().find(adapter => adapter.id === 'dsh')?.supportedRuntimes.includes('terminal'), false);
  const agents = getSupportedAgents().filter(agent => providers.includes(agent.name));
  assert.deepEqual(agents.map(agent => agent.name).sort(), Object.keys(flags).sort());
  for (const agent of agents) {
    const adapter = listProviderAdapters().find(candidate => candidate.id === agent.name)!;
    const fixtureName = agent.name === 'codex' ? 'fake-codex' : adapter.executable;
    assert.doesNotThrow(() => fs.accessSync(path.resolve(__dirname, '../../tests/e2e/fixtures', fixtureName), fs.constants.X_OK),
      `${agent.name}: browser Terminal tests must have an executable fixture instead of using a system installation`);
    const launch = resolveLaunchCommand(agent.name, { dangerouslySkipPermissions: true });
    for (const flag of flags[agent.name]) assert.ok(launch.args.includes(flag), `${agent.name}: ${flag}`);
    const restricted = resolveLaunchCommand(agent.name, { dangerouslySkipPermissions: false });
    for (const flag of flags[agent.name]) assert.ok(!restricted.args.includes(flag));
  }
});
