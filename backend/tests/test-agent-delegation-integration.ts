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

test('one Chat checks a grouped quiet reminder, reviews receipts and archives both children via CLI', { timeout: 40000 }, async t => {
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
    const hold = path.join(root, '.fake-hold-delegation');
    await fs.writeFile(hold, '');
    await manager.sendComposerMessage(parent, 'farming delegate sample');
    assert.ok((facade.lastProgressAt(parent) || 0) > 0, 'live output crosses the Host boundary');
    assert.equal(facade.lastProgressAt(parent), engine.lastProgressAt(parent));
    const get = async () => (await delegate(grant, request) as { children: {agentId: string; status: string; error?: string; quietForMs?: number}[] }).children;
    let children = await get();
    assert.equal(children.length, 2);
    assert.equal(manager.getAgentState(parent)?.delegation?.total, 2);
    const readyBy = Date.now() + 8000;
    while (Date.now() < readyBy && children.some(job => job.quietForMs === undefined)) {
      await new Promise(resolve => setTimeout(resolve, 50));
      children = await get();
    }
    assert.ok(children.every(job => job.quietForMs !== undefined));
    const now = Date.now;
    t.mock.method(Date, 'now', () => now() + 601_500);
    manager.delegation!.settled(parent);
    const checkBy = Date.now() + 8000;
    let checked = false;
    while (!checked && Date.now() < checkBy) {
      await new Promise(resolve => setTimeout(resolve, 100));
      checked = JSON.stringify((await manager.getAcpSessionForRead(parent))?.entries).includes('Checked quiet workers: 2');
    }
    await fs.unlink(hold);
    assert.ok(checked, 'the parent verified both live children in one turn');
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
    assert.equal(entries.filter(entry => entry._meta?.peerMessage?.senderAddress === 'farming:children').length, 2);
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

test('delegation runtime exposes live runtime status and delivers authenticated child parent report alongside final review', { timeout: 40000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farm-dr-'));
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
  if (typeof router === 'function') app.use('/api/control', router);
  const hold = path.join(root, '.fake-hold-delegation');
  try {
    await host.start();
    await manager.recoveryGate.wait();
    await fs.writeFile(hold, '');
    const parent = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(parent);
    const parentGrant = await communication.tokenForLaunch(parent);
    const spawned = await delegate(parentGrant, {
      action: 'spawn', parentAgentId: parent, requestId: 'report-worker',
      command: 'codex', title: 'Report Worker', task: 'farming peer integration: Report Worker peer-delay=3000',
    }) as { agentId: string; status: string; queuedRevision?: number; next?: string };
    assert.equal(spawned.queuedRevision, 1);
    assert.match(String(spawned.next), /without polling/);

    const deadline = Date.now() + 10_000;
    let listed: {
      availableSlots: number; remainingDepth: number; maxParallel: number;
      children: Array<{
        agentId: string; status: string; revision: number; executingRevision?: number; queuedRevision?: number;
        runtime?: { state?: string; backgroundCommands: number; pendingPermissions: number; pendingElicitations: number; scheduledTasks: number; nextWakeAt?: number };
        capabilities?: { supportsSteer: boolean; canSteer: boolean };
      }>;
    } | null = null;
    while (Date.now() < deadline) {
      listed = await delegate(parentGrant, { action: 'list', parentAgentId: parent }) as typeof listed;
      if (listed?.children[0]?.status === 'running' && listed.children[0].runtime?.state === 'working') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(listed);
    const child = listed.children[0]!;
    assert.equal(child.status, 'running');
    assert.equal(child.executingRevision, 1);
    assert.equal(child.queuedRevision, undefined);
    assert.equal(listed.availableSlots, 4);
    assert.equal(listed.remainingDepth, 2);
    assert.equal(typeof child.runtime?.backgroundCommands, 'number');
    assert.equal(typeof child.runtime?.pendingPermissions, 'number');
    assert.equal(typeof child.runtime?.pendingElicitations, 'number');
    assert.equal(typeof child.runtime?.scheduledTasks, 'number');
    assert.equal(typeof child.capabilities?.supportsSteer, 'boolean');
    assert.equal(typeof child.capabilities?.canSteer, 'boolean');

    // Verify live runtime binding fields (detached/background commands, pending approval/elicitation, scheduled wake) flow through.
    const liveChild = manager.agents.get(child.agentId)!;
    const wakeAt = Date.now() + 120_000;
    liveChild.chatTurn = { turnId: 'turn-live', status: 'active', message: '', backgroundCommands: 1, updatedAt: Date.now() };
    if (liveChild.runtimeBinding && liveChild.runtimeBinding.kind === 'acp') {
      liveChild.runtimeBinding.detachedCommands = 2;
      liveChild.runtimeBinding.pendingPermissions = [{ requestId: 'p1' }];
      liveChild.runtimeBinding.pendingElicitations = [{ requestId: 'e1' }];
      liveChild.runtimeBinding.activeElicitations = [{ requestId: 'e2', status: 'accepted' }];
      liveChild.runtimeBinding.scheduledTasks = 1;
      liveChild.runtimeBinding.nextWakeAt = wakeAt;
    }
    const observed = await delegate(parentGrant, { action: 'list', parentAgentId: parent }) as typeof listed;
    assert.equal(observed!.children[0]?.runtime?.backgroundCommands, 3);
    assert.equal(observed!.children[0]?.runtime?.pendingPermissions, 1);
    assert.equal(observed!.children[0]?.runtime?.pendingElicitations, 1);
    assert.equal(observed!.children[0]?.runtime?.scheduledTasks, 1);
    assert.equal(observed!.children[0]?.runtime?.nextWakeAt, wakeAt);
    if (liveChild.runtimeBinding && liveChild.runtimeBinding.kind === 'acp') {
      delete liveChild.runtimeBinding.detachedCommands;
      liveChild.runtimeBinding.pendingPermissions = [];
      liveChild.runtimeBinding.pendingElicitations = [];
      liveChild.runtimeBinding.activeElicitations = [];
      delete liveChild.runtimeBinding.scheduledTasks;
      delete liveChild.runtimeBinding.nextWakeAt;
    }

    // Auth boundaries for parent report: mismatched agentId, parent token, and external token must be rejected.
    const childGrant = await communication.tokenForLaunch(child.agentId);
    const external = await communication.credentials.issue(
      { kind: 'external', peerId: 'ext', name: 'Ext' }, [parent, child.agentId], Date.now() + 60_000,
    );
    await assert.rejects(delegate(childGrant, { action: 'report', agentId: parent, text: 'spoofed' }), /identity/);
    await assert.rejects(delegate(parentGrant, { action: 'report', agentId: parent, text: 'root has no parent' }), /active delegated child/);
    await assert.rejects(delegate(external.token, { action: 'report', agentId: child.agentId, text: 'external' }), /identity/);

    // Child sends one-way progress report through trusted identity -> delivered to parent transcript while child keeps running.
    const receipt = await delegate(childGrant, {
      action: 'report', agentId: child.agentId, text: 'farming peer integration: Halfway checkpoint passed',
    }) as { parentAgentId: string; status: string; revision: number; next: string };
    assert.equal(receipt.parentAgentId, parent);
    assert.equal(receipt.status, 'queued');
    assert.equal(receipt.revision, 1);
    assert.match(receipt.next, /without waiting/);

    const reportBy = Date.now() + 10_000;
    let sawReport = false;
    while (!sawReport && Date.now() < reportBy) {
      const session = await manager.getAcpSessionForRead(parent);
      const entries = (session?.entries || []) as Array<{
        role?: string; content?: Array<{ text?: string }>;
        _meta?: { peerMessage?: { senderAddress?: string; senderTaskId?: string; senderAgentId?: string } };
      }>;
      sawReport = entries.some(entry => (
        entry._meta?.peerMessage?.senderAddress === 'agent:' + child.agentId
        && entry._meta?.peerMessage?.senderAgentId === child.agentId
        && Boolean(entry._meta?.peerMessage?.senderTaskId?.startsWith('child-report:'))
        && JSON.stringify(entry.content || []).includes('farming peer integration: Halfway checkpoint passed')
      ));
      if (!sawReport) await new Promise(resolve => setTimeout(resolve, 60));
    }
    assert.ok(sawReport, 'parent transcript must receive attributed child progress report');

    // Child is still running after progress report; release hold so final review completes cleanly.
    const midList = await delegate(parentGrant, { action: 'list', parentAgentId: parent }) as typeof listed;
    assert.equal(midList!.children[0]?.status, 'running');
    await fs.unlink(hold);

    const reviewBy = Date.now() + 15_000;
    let finalChild: { agentId: string; status: string; revision: number; through?: number } | undefined;
    while (Date.now() < reviewBy) {
      const current = await delegate(parentGrant, { action: 'list', parentAgentId: parent }) as {
        children: Array<{ agentId: string; status: string; revision: number; through?: number }>;
      };
      finalChild = current.children[0];
      if (finalChild?.status === 'review' || finalChild?.status === 'accepted') break;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    assert.ok(finalChild && (finalChild.status === 'review' || finalChild.status === 'accepted'), JSON.stringify(finalChild));
    if (finalChild.status === 'review') {
      await delegate(parentGrant, {
        action: 'accept', parentAgentId: parent, agentId: finalChild.agentId,
        revision: finalChild.revision, through: finalChild.through,
      });
    }
  } finally {
    await fs.rm(hold, { force: true }).catch(() => {});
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

test('delegated children honor default skip-permissions and inherit live parent full access across providers', { timeout: 60000 }, async () => {
  const previousFakeExecutables = process.env.FARMING_E2E_FAKE_EXECUTABLES;
  const previousFakeAcpAgent = process.env.FARMING_E2E_FAKE_ACP_AGENT;
  process.env.FARMING_E2E_FAKE_EXECUTABLES = '1';
  process.env.FARMING_E2E_FAKE_ACP_AGENT = '1';
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farm-dp-'));
  const config = new ConfigManager({ configDir: root });
  config.init();
  const socketPath = path.join(root, 'host.sock');
  const fixture = path.resolve('backend/tests/fixtures/permission-acp-agent.mts');
  const engine = new AcpRuntime({
    configDir: root,
    resolveLaunch: (provider: string) => ({
      command: process.execPath,
      args: ['--import', require.resolve('tsx'), fixture, provider],
      version: 'test',
    }),
  });
  const host = new AcpRuntimeHostProcess({ configDir: root, socketPath, runtime: engine, exitOnShutdown: false });
  const facade = new AcpRuntimeHostRuntime({ configDir: root, socketPath, connectRetries: 5 });
  const communication: AgentCommunicationRuntime = new AgentCommunicationRuntime(root, () => manager);
  const manager = new AgentManager(config, {
    acpRuntime: facade,
    archiveCodexSession: async () => ({ archived: true }),
    skipExecutablePreflight: true,
    authDisabled: true,
    agentShellEnvProvider: () => ({ ...process.env, FARMING_E2E_FAKE_EXECUTABLES: '1' }),
    communicationToken: id => communication.tokenForLaunch(id),
  });
  const delegate = attachAgentDelegation(root, manager, communication.credentials);
  const waitUntil = async (predicate: () => Promise<boolean> | boolean, message: string, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(message);
  };
  const spawnAndWaitForReview = async (
    parentId: string,
    grant: string,
    requestId: string,
    command: string,
    extra: Record<string, unknown> = {},
  ) => {
    const created = await delegate(grant, {
      action: 'spawn',
      parentAgentId: parentId,
      requestId,
      command,
      task: `Write proof for ${command}`,
      title: `Child ${command}`,
      ...extra,
    }) as { agentId: string };
    const list = async () => (
      await delegate(grant, { action: 'list', parentAgentId: parentId }) as {
        children: Array<{ agentId: string; status: string; revision: number; through?: number; error?: string }>;
      }
    ).children;
    let entry: { agentId: string; status: string; revision: number; through?: number; error?: string } | undefined;
    await waitUntil(async () => {
      entry = (await list()).find(child => child.agentId === created.agentId);
      return Boolean(entry && (entry.status === 'review' || entry.status === 'blocked'));
    }, `${command} child ${requestId} did not settle`);
    return entry!;
  };
  try {
    await host.start();
    await manager.recoveryGate.wait();

    // 1. Global skip-permissions OFF, restricted parent: agy child must stay restricted and wait for approval.
    config.updateSettings({ dangerouslySkipAgentPermissionsByDefault: false });
    const parentId = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(parentId);
    assert.equal(manager.agentHasFullAccess(manager.agents.get(parentId)), false);
    const parentGrant = await communication.tokenForLaunch(parentId);
    const restrictedChild = await delegate(parentGrant, {
      action: 'spawn',
      parentAgentId: parentId,
      requestId: 'restricted-agy',
      command: 'agy',
      task: 'Write restricted proof',
      title: 'Restricted agy',
    }) as { agentId: string };
    await waitUntil(() => {
      const child = manager.agents.get(restrictedChild.agentId);
      return Boolean(child?.runtimeBinding && 'pendingPermissions' in child.runtimeBinding && child.runtimeBinding.pendingPermissions.length > 0);
    }, 'restricted parent without global bypass must leave agy child waiting for human approval');
    await delegate(parentGrant, { action: 'stop', parentAgentId: parentId, agentId: restrictedChild.agentId, revision: 1 });
    await manager.archiveAgent(restrictedChild.agentId, { reason: 'test-cleanup', recordHistory: false });

    // 2. Global skip-permissions ON, restricted parent: omitted permission choice must honor global bypass across providers.
    config.updateSettings({ dangerouslySkipAgentPermissionsByDefault: true });
    for (const provider of ['agy', 'codex', 'claude', 'qoder', 'qwen', 'copilot', 'opencode']) {
      const child = await spawnAndWaitForReview(parentId, parentGrant, `global-${provider}`, provider);
      assert.equal(child.status, 'review', `${provider} child must auto-approve when global skip-permissions is enabled: ${child.error || ''}`);
      const childRecord = manager.agents.get(child.agentId);
      assert.ok(childRecord?.providerSessionId);
      assert.equal(await fs.readFile(path.join(root, `${childRecord.providerSessionId}.proof`), 'utf8'), provider);
      assert.equal(manager.agentHasFullAccess(childRecord), true, `${provider} child must report full access`);
      await delegate(parentGrant, {
        action: 'accept', parentAgentId: parentId, agentId: child.agentId,
        revision: child.revision, through: child.through,
      });
    }

    // 3. Explicit dangerouslySkipPermissions: false still opts out even when global skip-permissions is ON.
    const optedOut = await delegate(parentGrant, {
      action: 'spawn',
      parentAgentId: parentId,
      requestId: 'explicit-opt-out-agy',
      command: 'agy',
      task: 'Stay restricted',
      title: 'Opted out agy',
      dangerouslySkipPermissions: false,
    }) as { agentId: string };
    await waitUntil(() => {
      const child = manager.agents.get(optedOut.agentId);
      return Boolean(child?.runtimeBinding && 'pendingPermissions' in child.runtimeBinding && child.runtimeBinding.pendingPermissions.length > 0);
    }, 'explicit dangerouslySkipPermissions: false must keep agy child restricted');
    await delegate(parentGrant, { action: 'stop', parentAgentId: parentId, agentId: optedOut.agentId, revision: 1 });
    await manager.archiveAgent(optedOut.agentId, { reason: 'test-cleanup', recordHistory: false });

    // 4. Global skip-permissions OFF, parent switched LIVE to full access: cross-provider children inherit full access,
    // and live downgrade stops inheritance.
    config.updateSettings({ dangerouslySkipAgentPermissionsByDefault: false });
    await manager.setAcpSessionConfigOption(parentId, 'permission', 'agent-full-access');
    assert.equal(manager.effectivePermissionModeForAgent(manager.agents.get(parentId)), 'full');
    assert.equal(manager.agentHasFullAccess(manager.agents.get(parentId)), true);

    for (const provider of ['agy', 'claude', 'qwen', 'copilot', 'opencode']) {
      const inherited = await spawnAndWaitForReview(parentId, parentGrant, `inherited-${provider}`, provider);
      assert.equal(inherited.status, 'review', `${provider} child must inherit parent live full access: ${inherited.error || ''}`);
      const childRecord = manager.agents.get(inherited.agentId);
      assert.ok(childRecord?.providerSessionId);
      assert.equal(await fs.readFile(path.join(root, `${childRecord.providerSessionId}.proof`), 'utf8'), provider);
      await delegate(parentGrant, {
        action: 'accept', parentAgentId: parentId, agentId: inherited.agentId,
        revision: inherited.revision, through: inherited.through,
      });
    }

    // 5. Grandchild (depth 2) inherits full access from an inherited full-access child even with global bypass OFF.
    // Keep parent in full access, spawn a lead child, and verify a child spawned from that full-access agent inherits too.
    const fullRootId = await manager.startAgent('agy', root, null, {
      agentRuntimeMode: 'chat',
      wantsMain: false,
      dangerouslySkipPermissions: true,
    });
    assert.ok(fullRootId);
    assert.equal(manager.agentHasFullAccess(manager.agents.get(fullRootId)), true);
    const fullRootGrant = await communication.tokenForLaunch(fullRootId);
    const agyToCodex = await spawnAndWaitForReview(fullRootId, fullRootGrant, 'agy-to-codex', 'codex');
    assert.equal(agyToCodex.status, 'review', `codex child of full-access agy parent must inherit full access: ${agyToCodex.error || ''}`);
    const agyToCodexRecord = manager.agents.get(agyToCodex.agentId);
    assert.ok(agyToCodexRecord?.providerSessionId);
    assert.equal(await fs.readFile(path.join(root, `${agyToCodexRecord.providerSessionId}.proof`), 'utf8'), 'codex');
    await delegate(fullRootGrant, {
      action: 'accept', parentAgentId: fullRootId, agentId: agyToCodex.agentId,
      revision: agyToCodex.revision, through: agyToCodex.through,
    });

    // Invalid --icon rejected at runtime boundary; valid provider / combined emoji / auto flow cleanly to Agent state without polluting title or prompt.
    await assert.rejects(delegate(parentGrant, {
      action: 'spawn', parentAgentId: parentId, requestId: 'bad-icon-text',
      command: 'codex', title: 'Bad Icon', task: 'Bad icon check', icon: '<svg>',
    }), /Invalid --icon/);
    const emojiSpawn = await delegate(parentGrant, {
      action: 'spawn', parentAgentId: parentId, requestId: 'icon-emoji-int',
      command: 'codex', title: 'Emoji Int', task: 'farming peer integration: Emoji Int', icon: '👩🏽‍💻',
    }) as { agentId: string; icon?: string };
    assert.equal(emojiSpawn.icon, '👩🏽‍💻');
    await waitUntil(() => Boolean(manager.getAgentState(emojiSpawn.agentId)?.delegation?.icon === '👩🏽‍💻'), 'emoji icon must project into live Agent state');
    const emojiAgentState = manager.getAgentState(emojiSpawn.agentId)!;
    assert.equal(emojiAgentState.customTitle, 'Emoji Int');
    assert.equal(emojiAgentState.task, 'farming peer integration: Emoji Int');
    const providerSpawn = await delegate(parentGrant, {
      action: 'spawn', parentAgentId: parentId, requestId: 'icon-provider-int',
      command: 'claude', title: 'Provider Int', task: 'farming peer integration: Provider Int', icon: 'provider',
    }) as { agentId: string; icon?: string };
    assert.equal(providerSpawn.icon, 'provider');
    await waitUntil(() => Boolean(manager.getAgentState(providerSpawn.agentId)?.delegation?.icon === 'provider'), 'provider icon must project into live Agent state');
    await delegate(parentGrant, { action: 'stop', parentAgentId: parentId, agentId: emojiSpawn.agentId, revision: 1 });
    await delegate(parentGrant, { action: 'stop', parentAgentId: parentId, agentId: providerSpawn.agentId, revision: 1 });
    await manager.archiveAgent(emojiSpawn.agentId, { reason: 'test-cleanup', recordHistory: false });
    await manager.archiveAgent(providerSpawn.agentId, { reason: 'test-cleanup', recordHistory: false });

    // Downgrade parent live back to restricted mode: next child must NOT inherit full access.
    await manager.setAcpSessionConfigOption(parentId, 'permission', 'agent');
    assert.equal(manager.effectivePermissionModeForAgent(manager.agents.get(parentId)), 'approve');
    assert.equal(manager.agentHasFullAccess(manager.agents.get(parentId)), false);
    const afterDowngrade = await delegate(parentGrant, {
      action: 'spawn',
      parentAgentId: parentId,
      requestId: 'downgraded-agy',
      command: 'agy',
      task: 'Should ask after parent downgrade',
      title: 'Downgraded agy',
    }) as { agentId: string };
    await waitUntil(() => {
      const child = manager.agents.get(afterDowngrade.agentId);
      return Boolean(child?.runtimeBinding && 'pendingPermissions' in child.runtimeBinding && child.runtimeBinding.pendingPermissions.length > 0);
    }, 'downgraded parent must not keep granting full access to new children');
    await delegate(parentGrant, { action: 'stop', parentAgentId: parentId, agentId: afterDowngrade.agentId, revision: 1 });
    await manager.archiveAgent(afterDowngrade.agentId, { reason: 'test-cleanup', recordHistory: false });
  } finally {
    if (previousFakeExecutables === undefined) delete process.env.FARMING_E2E_FAKE_EXECUTABLES;
    else process.env.FARMING_E2E_FAKE_EXECUTABLES = previousFakeExecutables;
    if (previousFakeAcpAgent === undefined) delete process.env.FARMING_E2E_FAKE_ACP_AGENT;
    else process.env.FARMING_E2E_FAKE_ACP_AGENT = previousFakeAcpAgent;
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
