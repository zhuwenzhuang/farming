import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import express from 'express';
import { AgentManager } from '../agent-manager.cts';
import { ConfigManager } from '../config-manager.cts';
import { AcpRuntime } from '../acp-runtime.cts';
import { AcpRuntimeHostProcess } from '../acp-runtime-host-process.cts';
import { AcpRuntimeHostRuntime } from '../acp-runtime-host-runtime.cts';
import { AgentCommunicationRuntime } from '../agent-communication-runtime.cts';
import { createControlRouter } from '../control-api.cts';
import { attachAgentDelegation } from '../agent-delegation-runtime.cts';

const require = createRequire(import.meta.url);

test('one Chat delegates via its own CLI, reviews grouped receipts and archives both children without a browser', { timeout: 40000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farm-d-'));
  const config = new ConfigManager({ configDir: root });
  config.init();
  const socketPath = path.join(root, 'host.sock');
  const engine = new AcpRuntime({ configDir: root, resolveLaunch: () => ({
    command: process.execPath, args: ['--import', require.resolve('tsx'), path.resolve('backend/tests/fixtures/fake-acp-agent.mts')], version: 'test',
  }) });
  const host = new AcpRuntimeHostProcess({ configDir: root, socketPath, runtime: engine, exitOnShutdown: false });
  const facade = new AcpRuntimeHostRuntime({ configDir: root, socketPath, connectRetries: 5 });
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const communication: AgentCommunicationRuntime = new AgentCommunicationRuntime(root, () => manager);
  const manager = new AgentManager(config, {
    acpRuntime: facade, skipExecutablePreflight: true, authDisabled: true,
    agentShellEnvProvider: () => ({ ...process.env, FARMING_E2E_FAKE_EXECUTABLES: '1' }),
    controlUrl: 'http://127.0.0.1:' + address.port, communicationToken: id => communication.tokenForLaunch(id),
  });
  const delegate = attachAgentDelegation(root, manager, communication.credentials);
  const router = createControlRouter(manager, { delegate, mountProjectWorkspace: () => {} });
  assert.equal(typeof router, 'function');
  if (typeof router === 'function') app.use('/api/control', router);
  try {
    await host.start();
    await manager.recoveryGate.wait();
    const parent = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(parent);
    const grant = await communication.tokenForLaunch(parent);
    const request = { action: 'list', parentAgentId: parent };
    await assert.rejects(delegate(grant, { ...request, parentAgentId: 'other' }), /identity/);
    await assert.rejects(delegate('invalid', request), /identity/);
    const external = await communication.credentials.issue({ kind: 'external', peerId: 'external', name: 'Reporter' }, [parent], Date.now() + 60_000);
    await assert.rejects(delegate(external.token, request), /identity/);
    await manager.sendComposerMessage(parent, 'farming delegate sample');
    const get = async () => (await delegate(grant, request) as { children: {agentId: string; status: string; error?: string}[] }).children;
    let children = await get();
    assert.equal(children.length, 2);
    assert.equal(manager.getAgentState(parent)?.delegation?.total, 2);
    const start = Date.now();
    while (Date.now() - start < 24000) {
      children = await get();
      if (children.some(job => job.error) || children.every(job => job.status === 'accepted')) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.deepEqual(children.map(job => job.status), ['accepted', 'accepted'], JSON.stringify(children));
    assert.ok(children.every(job => !manager.agents.has(job.agentId)));
    assert.equal(manager.getAgentState(parent)?.delegation, undefined);
    const transcript = await manager.getAcpSessionForRead(parent);
    const entries = transcript?.entries as { _meta?: { peerMessage?: { senderAddress?: string } } }[];
    assert.equal(entries.filter(entry => entry._meta?.peerMessage?.senderAddress === 'farming:children').length, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    try { await manager.dispose(); }
    finally {
      facade.disconnect();
      try { await host.dispose(); }
      finally {
        try { await manager.sessionPersistence.flushState(); }
        finally { await fs.rm(root, { recursive: true, force: true }); }
      }
    }
  }
});
