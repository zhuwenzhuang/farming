const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const { AcpRuntimeHostProcess } = require('../acp-runtime-host-process.cts');
const { AcpRuntimeHostRuntime } = require('../acp-runtime-host-runtime.cts');

class FakeRuntime extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map();
    this.restartOptions = new Map();
    this.promptCalls = 0;
    this.promptCompletion = null;
  }

  bindingEpoch(agentId) {
    return this.sessions.get(agentId)?.bindingEpoch || '';
  }

  getSession(agentId) {
    const session = this.sessions.get(agentId);
    if (!session) throw new Error('missing session');
    return { ...session };
  }

  getSessionRequestOptions(agentId) {
    return this.restartOptions.has(agentId) ? {
      cwd: '/workspace',
      additionalDirectories: [],
      mcpServers: [],
    } : { cwd: '/workspace', additionalDirectories: [], mcpServers: [] };
  }

  getSessionForRead(agentId) {
    const session = {
      ...this.getSession(agentId),
      entries: [{ content: 'large transcript must not enter the facade mirror' }],
      transcriptTail: { entries: [] },
      updates: [{ large: true }],
    };
    delete session.bindingEpoch;
    return session;
  }

  async prepareAgent(options) {
    this.restartOptions.set(options.agentId, {
      ...options,
      requestOptions: {
        cwd: options.cwd,
        additionalDirectories: options.additionalDirectories || [],
        configOverrides: options.configOverrides || [],
        mcpServers: options.mcpServers || [],
      },
    });
    const session = {
      agentId: options.agentId,
      bindingEpoch: options.capabilityRuntimeEpoch,
      provider: options.provider,
      sessionId: options.sessionId,
      cwd: options.cwd,
      state: 'idle',
      error: '',
      stopReason: '',
      retryableReconnect: false,
      revision: 1,
      transcriptProjectionRevision: 1,
    };
    this.sessions.set(options.agentId, session);
    await options.onProcessStarted?.({ pid: 101, processGroupId: 101, startedAt: 'now' });
    this.emit('agent-runtime', session);
    this.emit('session', session);
    return {
      sessionId: options.sessionId,
      historyMode: 'load',
      configOverrides: options.configOverrides || [],
    };
  }

  submitMessage(agentId, _prompt, options: { onSubmitted?: () => void } = {}) {
    this.promptCalls += 1;
    const session = this.sessions.get(agentId);
    session.state = 'working';
    this.emit('agent-runtime', session);
    options.onSubmitted?.();
    return new Promise(resolve => {
      this.promptCompletion = result => {
        session.state = 'idle';
        this.emit('agent-runtime', session);
        resolve(result);
      };
    });
  }

  async reconnectAgent(agentId, options: { onProcessStopped?: () => unknown } = {}) {
    const restart = this.restartOptions.get(agentId);
    const session = this.sessions.get(agentId);
    // Real reconnect removes the live binding before asking the Controller to
    // refresh capabilities. Exercise that gap on repeated reconnects too.
    this.sessions.delete(agentId);
    let refreshed;
    try {
      await options.onProcessStopped?.();
      refreshed = await restart.refreshMcpServersForRuntime?.([{ id: 'browser' }]);
    } finally {
      this.sessions.set(agentId, session);
    }
    if (refreshed?.capabilityRuntimeEpoch) {
      session.bindingEpoch = refreshed.capabilityRuntimeEpoch;
      this.emit('agent-runtime', session);
    }
    await restart.onProcessStarted?.({ pid: 202, processGroupId: 202, startedAt: 'later' });
    return { reconnected: true, refreshed };
  }

  async unregisterAgentAndWait(agentId) {
    this.restartOptions.delete(agentId);
    return this.sessions.delete(agentId);
  }

  setSessionMode() {
    return new Promise(() => {});
  }

  runWithForkReservation(agentId, _options, operation) {
    if (_options.expectedRevision === -1) {
      throw Object.assign(new Error('stale fork revision'), { code: 'ACP_FORK_NOT_STARTED' });
    }
    return operation({
      agentId,
      provider: 'codex',
      sessionId: this.sessions.get(agentId).sessionId,
      cwd: '/workspace',
    });
  }

  bindingCheckpoint() {
    return { exportCheckpoint: () => ({ version: 2, sessionState: { revision: 1 } }) };
  }

  async dispose() {}
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(message);
}

async function main() {
  let lazySpawnCount = 0;
  const lazyFacade = new AcpRuntimeHostRuntime({
    configDir: os.tmpdir(),
    socketPath: '/unused-acp-runtime-host',
    spawnHost: () => { lazySpawnCount += 1; },
  });
  assert.strictEqual(lazySpawnCount, 0, 'constructing the default facade must not eagerly spawn a Host');
  lazyFacade.disconnect();

  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-runtime-facade-'));
  const socketPath = path.join(configDir, 'host.sock');
  const runtime = new FakeRuntime();
  const host = new AcpRuntimeHostProcess({
    configDir,
    socketPath,
    runtime,
    exitOnShutdown: false,
  });
  const first = new AcpRuntimeHostRuntime({
    configDir,
    socketPath,
    connectRetries: 5,
  });
  let second;
  let third;
  try {
    await host.start();
    let initialProcessStarted = 0;
    await first.prepareAgent({
      agentId: 'agent-1',
      provider: 'codex',
      cwd: '/workspace',
      sessionId: 'session-1',
      capabilityRuntimeEpoch: 'binding-1',
      mcpServers: [],
      configOverrides: [{ configId: 'fast-mode', value: true }],
      onProcessStarted: () => {
        initialProcessStarted += 1;
      },
      refreshMcpServersForRuntime: mcpServers => ({
        capabilityRuntimeEpoch: 'binding-1',
        mcpServers,
      }),
    });
    assert.strictEqual(initialProcessStarted, 1);
    assert.deepStrictEqual(first.getSessionRequestOptions('agent-1').configOverrides, [
      { configId: 'fast-mode', value: true },
    ]);
    const mirroredSession = first.sessions.get('agent-1');
    first.sessions.delete('agent-1');
    assert.strictEqual(
      first.bindingEpoch('agent-1'),
      'binding-1',
      'mutation fencing must use the recovered Host-client binding even while the facade projection is catching up',
    );
    first.sessions.set('agent-1', mirroredSession);

    const bindingPatchEvents = [];
    first.on('agent-runtime', event => bindingPatchEvents.push(event));
    host.service.state.patchBinding('agent-1', {
      state: 'error',
      error: 'ACP connection closed',
      stopReason: 'error',
    });
    await waitFor(
      () => bindingPatchEvents.some(event => event.state === 'error' && event.error === 'ACP connection closed'),
      'facade did not publish an authoritative runtime patch',
    );
    host.service.state.patchBinding('agent-1', {
      state: 'idle',
      error: '',
      stopReason: '',
    });
    await waitFor(
      () => bindingPatchEvents.some(event => event.state === 'idle' && event.error === ''),
      'facade retained a stale runtime error after an idle patch',
    );
    assert.strictEqual(first.getSession('agent-1').error, '');
    const seqBeforeNoopPatch = host.service.state.seq;
    host.service.state.patchBinding('agent-1', {
      state: 'idle',
      error: '',
      stopReason: '',
    });
    assert.strictEqual(
      host.service.state.seq,
      seqBeforeNoopPatch,
      'patching unchanged fields must not publish a duplicate binding-patch event',
    );
    const runtimeCountBeforeSessionPatch = bindingPatchEvents.length;
    const sessionPatchEvents = [];
    first.on('session', event => sessionPatchEvents.push(event));
    host.service.state.patchBinding('agent-1', {
      revision: 9,
      title: 'Streamed revision title',
      updatedAt: '2026-11-07T00:00:09.000Z',
    });
    await waitFor(
      () => sessionPatchEvents.some(event => event.revision === 9),
      'facade did not emit session event for revision patch',
    );
    assert.strictEqual(
      bindingPatchEvents.length,
      runtimeCountBeforeSessionPatch,
      'session-only binding-patch must not emit redundant agent-runtime events',
    );
    assert.strictEqual(sessionPatchEvents.at(-1)?.updatedAt, '2026-11-07T00:00:09.000Z');

    const initialHostEpoch = first.client.hostEpoch;
    const initialControllerGeneration = first.client.controllerGeneration;
    const recoveredRuntimeEvents = [];
    first.on('agent-runtime', event => recoveredRuntimeEvents.push(event));
    host.activeControllerClient.socket.destroy();
    await waitFor(
      () => first.client.controllerGeneration > initialControllerGeneration
        && Boolean(first.client.socket && !first.client.socket.destroyed),
      'facade did not reconnect to the surviving ACP runtime Host',
    );
    await waitFor(
      () => recoveredRuntimeEvents.some(event => event.agentId === 'agent-1'),
      'facade did not republish the recovered binding',
    );
    assert.strictEqual(first.client.hostEpoch, initialHostEpoch);
    assert.strictEqual(first.hasBinding('agent-1'), true);
    assert.strictEqual(
      recoveredRuntimeEvents.some(event => event.stopReason === 'interrupted'),
      false,
      'a transient Controller socket disconnect must not interrupt a Host-owned binding',
    );
    let submitted = false;
    const original = first.submitMessage(
      'agent-1',
      [{ type: 'text', text: 'continue across restart' }],
      { clientPromptId: 'request-1', onSubmitted: () => { submitted = true; } },
    );
    void original.catch(() => {});
    const submittedDeadline = Date.now() + 1000;
    while (!submitted && Date.now() < submittedDeadline) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.strictEqual(submitted, true, 'onSubmitted must not wait for a later session update');
    assert.strictEqual(runtime.promptCalls, 1);
    const originalRejected = assert.rejects(original, error => error?.uncertain === true);
    first.disconnect();
    await originalRejected;

    second = new AcpRuntimeHostRuntime({ configDir, socketPath, connectRetries: 5 });
    await second.initialize();
    assert.deepStrictEqual(second.getSessionRequestOptions('agent-1').configOverrides, [
      { configId: 'fast-mode', value: true },
    ], 'Server replacement must recover explicit overrides even when runtime request metadata omits them');
    assert.strictEqual(second.getSession('agent-1').state, 'working');
    let recoveredProcessStarted = 0;
    let recoveredProcessStopped = 0;
    let refreshCalls = 0;
    second.registerBindingCallbacks('agent-1', {
      onProcessStarted: () => { recoveredProcessStarted += 1; },
      onProcessStopped: () => { recoveredProcessStopped += 1; },
      refreshMcpServersForRuntime: mcpServers => {
        refreshCalls += 1;
        return { capabilityRuntimeEpoch: 'binding-2', mcpServers };
      },
    });
    const joined = second.submitMessage(
      'agent-1',
      [{ type: 'text', text: 'continue across restart' }],
      { clientPromptId: 'request-1' },
    );
    runtime.promptCompletion({ stopReason: 'end_turn' });
    assert.strictEqual((await joined).stopReason, 'end_turn');
    assert.strictEqual(runtime.promptCalls, 1);
    let conflictingReceipts = 0;
    await assert.rejects(second.submitMessage('agent-1', [{ type: 'text', text: 'conflicting content' }], {
      clientPromptId: 'request-1', onSubmitted: () => { conflictingReceipts++; },
    }), /different content/);
    assert.equal(conflictingReceipts, 0);

    await second.reconnectAgent('agent-1', {
      onProcessStopped: () => { recoveredProcessStopped += 1; },
    });
    assert.strictEqual(refreshCalls, 1);
    assert.strictEqual(recoveredProcessStarted, 1);
    assert.strictEqual(recoveredProcessStopped, 1);
    assert.strictEqual(second.bindingEpoch('agent-1'), 'binding-2');

    second.disconnect();
    third = new AcpRuntimeHostRuntime({ configDir, socketPath, connectRetries: 5 });
    await third.initialize();
    let secondRestartRefresh = 0;
    third.registerBindingCallbacks('agent-1', {
      onProcessStarted: () => {},
      refreshMcpServersForRuntime: mcpServers => {
        secondRestartRefresh += 1;
        return { capabilityRuntimeEpoch: 'binding-3', mcpServers };
      },
    });
    await third.reconnectAgent('agent-1');
    assert.strictEqual(secondRestartRefresh, 1);
    assert.strictEqual(third.bindingEpoch('agent-1'), 'binding-3');
    third.sessions.set('agent-1', {
      ...third.sessions.get('agent-1'),
      state: 'error',
      error: 'stale controller error',
    });
    const authoritativeReadEvents = [];
    third.on('agent-runtime', event => authoritativeReadEvents.push(event));
    const fullSession = await third.getSessionForRead('agent-1');
    assert.strictEqual(Array.isArray(fullSession.entries), true);
    assert.strictEqual(fullSession.state, 'idle');
    assert.strictEqual(fullSession.error || '', '');
    assert.ok(
      authoritativeReadEvents.some(event => event.state === 'idle' && (event.error || '') === ''),
      'an authoritative read must clear a stale Server-side runtime error',
    );
    assert.strictEqual(third.getSession('agent-1').entries.length, 0);
    assert.strictEqual(third.sessions.get('agent-1').transcriptTail, undefined);
    assert.strictEqual(third.sessions.get('agent-1').updates, undefined);
    assert.strictEqual(
      third.sessions.get('agent-1').bindingEpoch,
      'binding-3',
      'read-only Session projection must not replace the Controller binding identity',
    );
    const forkResult = await third.runWithForkReservation(
      'agent-1',
      { expectedRevision: 1, requireLoad: true },
      binding => ({
        sessionId: binding.sessionId,
        checkpoint: third.bindingCheckpoint(binding).exportCheckpoint(),
      }),
    );
    assert.strictEqual(forkResult.sessionId, 'session-1');
    assert.strictEqual(forkResult.checkpoint.sessionState.revision, 1);
    await assert.rejects(
      third.runWithForkReservation('agent-1', { expectedRevision: -1 }, () => {
        assert.fail('rejected Host admission must not execute the Controller effect');
      }),
      { code: 'ACP_FORK_NOT_STARTED' },
      'Host RPC must preserve pre-effect rejection proof',
    );

    const previousHostEpoch = third.client.hostEpoch;
    await assert.rejects(
      third.client.request('setSessionMode', {
        agentId: 'agent-1',
        modeId: 'slow',
      }, { timeoutMs: 20 }),
      error => error?.uncertain === true,
    );
    await third.initialize();
    assert.strictEqual(third.client.hostEpoch, previousHostEpoch);
    assert.strictEqual(third.hasBinding('agent-1'), true, 'a poisoned mutation channel must recover via a new generation');

    const interruptedEvents = [];
    const interruptedBindingEvents = [];
    third.on('agent-runtime', event => interruptedEvents.push(event));
    third.on('bindings-interrupted', event => interruptedBindingEvents.push(event));
    const missingBindingHostEpoch = third.client.hostEpoch;
    const missingBindingGeneration = third.client.controllerGeneration;
    host.activeControllerClient.socket.destroy();
    host.service.state.bindings.delete('agent-1');
    await waitFor(
      () => third.client.controllerGeneration > missingBindingGeneration
        && Boolean(third.client.socket && !third.client.socket.destroyed),
      'facade did not reconnect after the binding disappeared',
    );
    await waitFor(
      () => interruptedEvents.some(event => event.agentId === 'agent-1' && event.stopReason === 'interrupted'),
      'missing authoritative Host binding was not marked interrupted',
    );
    assert.strictEqual(third.client.hostEpoch, missingBindingHostEpoch);
    assert.strictEqual(third.hasBinding('agent-1'), false);
    assert.deepStrictEqual(interruptedBindingEvents, [{
      agentIds: ['agent-1'],
      hostReplaced: false,
    }]);
  } finally {
    first.disconnect();
    second?.disconnect();
    third?.disconnect();
    await host.dispose();
    fs.rmSync(configDir, { recursive: true, force: true });
  }

  const replacedHostFacade = new AcpRuntimeHostRuntime({
    configDir: os.tmpdir(),
    socketPath: '/unused-acp-runtime-host-replaced',
    spawnHost: () => {},
  });
  try {
    replacedHostFacade.client.hostEpoch = 'host-new';
    replacedHostFacade.sessions.set('agent-replaced', {
      agentId: 'agent-replaced',
      bindingEpoch: 'binding-new',
      state: 'idle',
      revision: 2,
    });
    replacedHostFacade.bindings.set('agent-replaced', {
      agentId: 'agent-replaced',
      provider: 'codex',
      sessionId: 'session-new',
      cwd: '/workspace',
    });
    const replacementEvents = [];
    replacedHostFacade.on('agent-runtime', event => replacementEvents.push(event));
    replacedHostFacade.reconcileRecoveredBindings(new Map([
      ['agent-replaced', {
        agentId: 'agent-replaced',
        bindingEpoch: 'binding-old',
        state: 'working',
        chatTurn: { turnId: 'binding-old:1', status: 'active', message: '', updatedAt: 1000 },
        revision: 1,
      }],
    ]), 'host-old');
    assert.strictEqual(
      replacementEvents.some(event => event.stopReason === 'interrupted'),
      true,
      'a new Host epoch must interrupt the previous Host-owned binding before publishing recovered state',
    );
    assert.strictEqual(replacementEvents.find(event => event.stopReason === 'interrupted').chatTurn.status, 'interrupted');
  } finally {
    replacedHostFacade.disconnect();
  }

  const cancelFacade = new AcpRuntimeHostRuntime({
    configDir: os.tmpdir(),
    socketPath: '/unused-acp-runtime-host-cancel',
    spawnHost: () => {},
  });
  try {
    cancelFacade.initialize = async () => {};
    cancelFacade.client.bindings.set('agent-cancel', {
      agentId: 'agent-cancel',
      bindingEpoch: 'binding-current',
      turnHandle: 'turn-current',
    });
    let cancelRequest: { method: string; params: Record<string, unknown> } | null = null;
    cancelFacade.client.request = async (method: string, params: Record<string, unknown>) => {
      cancelRequest = { method, params };
      return { cancelled: true };
    };
    await cancelFacade.cancel('agent-cancel');
    assert(cancelRequest);
    const operationId = cancelRequest.params.operationId;
    assert.deepStrictEqual(cancelRequest, {
      method: 'cancelTurn',
      params: {
        agentId: 'agent-cancel',
        bindingEpoch: 'binding-current',
        turnHandle: 'turn-current',
        operationId,
      },
    }, 'cancellation must use the authoritative recovered Host binding when the facade session mirror is absent');
  } finally {
    cancelFacade.disconnect();
  }

  console.log('ACP runtime Host facade tests passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
