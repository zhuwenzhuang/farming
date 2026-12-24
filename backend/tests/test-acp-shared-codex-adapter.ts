const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { AcpRuntime } = require('../acp-runtime.cts');

function readRequests(requestLog) {
  if (!fs.existsSync(requestLog)) return [];
  return fs.readFileSync(requestLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

async function waitFor(predicate, message, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${message}`);
}

async function verifyHistoryHandoff() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-history-handoff-'));
  const requestLog = path.join(cwd, 'requests.jsonl');
  const appended = path.join(cwd, 'appended');
  const options = {
    agentId: 'history-writer', provider: 'codex', providerHomePath: cwd, cwd, historyMode: 'load',
    sessionId: '019f0000-0000-7000-8000-000000000999',
    env: { ...process.env, CODEX_HOME: cwd, CODEX_PATH: path.join(__dirname, 'fixtures', 'fake-codex-app-server.ts'),
      FARMING_TEST_REQUEST_LOG_FILE: requestLog, FARMING_TEST_APPENDED_HISTORY_FILE: appended },
  };
  const runtime = new AcpRuntime();
  try {
    const first = await runtime.observeHistory(options);
    assert.deepStrictEqual(first.entries.map(entry => entry.id), ['user-history-image', 'client-history-steer']);
    assert.deepStrictEqual(await runtime.observeHistory(options), first);
    assert.strictEqual(runtime.bindings.size, 0);
    const reads = readRequests(requestLog);
    assert(reads.some(call => call.method === 'thread/read'));
    assert(!reads.some(call => ['thread/resume', 'thread/start', 'turn/start'].includes(call.method)));
    // A different client writes a turn after the last cursor and before load.
    fs.writeFileSync(appended, '');
    await runtime.prepareAgent(options);
    const writes = readRequests(requestLog).filter(call => call.method === 'thread/resume');
    assert.deepStrictEqual(writes.map(call => [call.pid, call.params.threadId]), [[reads[0].pid, options.sessionId]]);
    assert.deepStrictEqual(runtime.getSession(options.agentId).entries.map(entry => entry.id),
      ['user-history-image', 'client-history-steer', 'user-history-newest']);
    assert.strictEqual(await runtime.observeHistory(options), null);
  } finally {
    await runtime.dispose();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

async function run() {
  await verifyHistoryHandoff();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-shared-codex-adapter-'));
  const codexHome = path.join(root, 'codex-home');
  const requestLog = path.join(root, 'app-server-requests.jsonl');
  const providerResumeGatePrefix = path.join(root, 'provider-resume');
  const unsubscribeFailureFile = path.join(root, 'unsubscribe-failure');
  const fakeCodex = path.join(__dirname, 'fixtures', 'fake-codex-app-server.ts');
  fs.mkdirSync(codexHome, { recursive: true });
  const runtime = new AcpRuntime();
  try {
    const prepare = (agentId, options = {}) => runtime.prepareAgent({
      agentId,
      provider: 'codex',
      providerHomeId: 'shared-test',
      providerHomePath: codexHome,
      cwd: root,
      projectWorkspace: root,
      env: {
        ...process.env,
        CODEX_HOME: codexHome,
        CODEX_PATH: fakeCodex,
        FARMING_TEST_MULTI_SESSION: '1',
        FARMING_TEST_CHILD_INVENTORY: '1',
        FARMING_TEST_SESSION_ENVIRONMENT: '1',
        FARMING_TEST_SHARED_DIAGNOSTIC_ISOLATION: '1',
        FARMING_TEST_UNSUBSCRIBE_FAILURE_FILE: unsubscribeFailureFile,
        FARMING_TEST_REQUEST_LOG_FILE: requestLog,
        FARMING_TEST_PROVIDER_RESUME_GATE_PREFIX: providerResumeGatePrefix,
        FARMING_TEST_EMIT_SUBAGENT_AFTER_RESUME: '1',
        FARMING_AGENT_ID: agentId,
        FARMING_PROJECT_WORKSPACE: root,
      },
      ...options,
    });
    const [first, second] = await Promise.all([
      prepare('shared-codex-a'),
      prepare('shared-codex-b'),
    ]);

    const firstBinding = runtime.bindings.get('shared-codex-a');
    const secondBinding = runtime.bindings.get('shared-codex-b');
    assert.strictEqual(firstBinding.child.pid, secondBinding.child.pid);
    assert.notStrictEqual(first.sessionId, second.sessionId);
    await waitFor(
      () => secondBinding.sessionState.notices.length === 1,
      'scoped startup config notice on shared-codex-b',
    );
    assert.deepStrictEqual(
      secondBinding.sessionState.notices.map(notice => notice.title),
      ['Scoped config advisory for shared-codex-b'],
    );
    assert.deepStrictEqual(
      firstBinding.sessionState.notices,
      [],
      'shared app-server startup diagnostics must stay scoped to the session that triggered them',
    );

    const requests = readRequests(requestLog);
    const starts = requests.filter(request => request.method === 'thread/start');
    assert.strictEqual(starts.length, 2);
    assert.deepStrictEqual(
      new Set(starts.map(request => (
        request.params.config.shell_environment_policy.set.FARMING_AGENT_ID
      ))),
      new Set(['shared-codex-a', 'shared-codex-b']),
    );
    for (const request of starts) {
      const environment = request.params.config.shell_environment_policy.set;
      assert.strictEqual(environment.FARMING_PROJECT_WORKSPACE, root);
    }

    const beforeRead = readRequests(requestLog).length;
    const snapshots = await Promise.all([1, 2].map(() => runtime.getSubagentTranscriptSessionForRead(
      'shared-codex-a', `${first.sessionId}-child`, { maxTurns: 24 },
    )));
    assert(snapshots.every(snapshot => snapshot.sessionId === `${first.sessionId}-child`));
    const readCalls = readRequests(requestLog).slice(beforeRead);
    assert(readCalls.some(call => call.method === 'thread/turns/list'));
    assert(readCalls.some(call => call.method === 'thread/items/list'));
    assert(JSON.stringify(snapshots).includes('Live child history read without resume.'));
    assert.strictEqual(firstBinding.subagentStates.size, 0, 'read projection must not acquire a child runtime or overwrite live state');
    const syntheticId = `${first.sessionId}-child:generation:2`;
    const handlers = runtime.clientHandlers(firstBinding);
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_spawned', subagentSessionId: syntheticId, name: 'Retained generation', task: 'Review',
    } });
    await handlers.sessionUpdate({ sessionId: syntheticId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Retained child generation' },
    } });
    const beforeSynthetic = readRequests(requestLog).length;
    const synthetic = await runtime.getSubagentTranscriptSessionForRead('shared-codex-a', syntheticId);
    assert(JSON.stringify(synthetic).includes('Retained child generation'));
    assert(!readRequests(requestLog).slice(beforeSynthetic).some(call =>
      ['thread/read', 'thread/items/list', 'thread/turns/list'].includes(call.method)
      && call.params.threadId === syntheticId), 'retained synthetic ids must never be sent to provider history');
    firstBinding.subagentStates.delete(syntheticId);
    // Shared app-server startup discovery can finish while the child transcript is read.
    // Every request in that interval must still be read-only.
    const readOnlyMethods = new Set([
      'account/read', 'config/read', 'skills/list', 'model/list',
      'thread/read', 'thread/turns/list', 'thread/items/list', 'thread/list',
    ]);
    assert(readCalls.every(call => readOnlyMethods.has(call.method)), 'viewing may only read');
    assert.strictEqual(firstBinding.child.pid, secondBinding.child.pid);
    await assert.rejects(runtime.getSubagentTranscriptSessionForRead('shared-codex-a', second.sessionId), /not a child/);

    const readExtension = firstBinding.connection.extMethod;
    try {
      firstBinding.connection.extMethod = async () => ({
        sessionId: `${first.sessionId}-child`, status: 'idle', nextCursor: 'older-provider-items', truncated: true,
        updates: Array.from({ length: 30 }, (_, index) => ({
          sessionUpdate: 'session_message', messageId: `peer-${index}`,
          content: [{ type: 'text', text: `Peer message ${index}` }],
          _meta: { peerMessage: { version: 1, direction: 'incoming', senderAddress: '/root/reviewer' } },
        })),
      });
      const peerPage = await runtime.getSubagentTranscriptSessionForRead(
        'shared-codex-a', `${first.sessionId}-child`, { maxTurns: 24 },
      );
      assert.strictEqual(peerPage.entries.length, 30, 'display turns must not trim an accepted provider page');
      assert.strictEqual(peerPage.entries[0].id, 'session-message:peer-0');
      assert.strictEqual(peerPage.nextCursor, 'older-provider-items');
      for (const [status, expectedState, expectedStop] of [
        ['unknown', 'unknown', ''], ['active', 'working', ''],
        ['failed', 'error', 'error'], ['systemError', 'error', 'error'],
        ['cancelled', 'cancelled', 'cancelled'], ['idle', 'idle', ''],
      ]) {
        firstBinding.connection.extMethod = async () => ({
          sessionId: `${first.sessionId}-child`, status, updates: [],
        });
        const child = await runtime.getSubagentTranscriptSessionForRead('shared-codex-a', `${first.sessionId}-child`);
        assert.strictEqual(child.state, expectedState);
        assert.strictEqual(child.stopReason, expectedStop);
        if (expectedState === 'error') assert.ok(child.error);
      }
    } finally {
      firstBinding.connection.extMethod = readExtension;
    }

    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_spawned', subagentSessionId: 'opaque-native-child', name: 'Native reviewer', task: 'Review', capabilities: {},
    } });
    assert.strictEqual(runtime.bindingForRuntimeSession(firstBinding.runtime, 'opaque-native-child'), firstBinding);
    await handlers.sessionUpdate({ sessionId: 'opaque-native-child', update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Child streaming independently' },
    } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'opaque-native-child').canCancel, false);
    assert(runtime.activeSubagentSessionIds(firstBinding).includes('opaque-native-child'));
    assert.strictEqual((await runtime.retainAgent('shared-codex-a')).retained, false,
      'a live native child must prevent idle reclamation of its owning runtime');
    await assert.rejects(runtime.cancelSubagent('shared-codex-a', 'opaque-native-child'), /controlled by its parent/);
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_state_update', subagentSessionId: 'opaque-native-child', state: 'completed',
    } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'opaque-native-child').state, 'idle');
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_state_update', subagentSessionId: 'opaque-native-child', state: 'running',
    } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'opaque-native-child').state, 'working',
      'an authoritative native running event must reopen the same child after completion');
    const readableChildId = `${first.sessionId}-child`;
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_spawned', subagentSessionId: readableChildId,
      name: 'Older checkpoint child', task: 'Read all turns', capabilities: {},
    } });
    assert(JSON.stringify(await runtime.getSubagentTranscriptSessionForRead('shared-codex-a', readableChildId))
      .includes('Live child history read without resume.'),
    'fresh provider inventory can prove history identity for an older retained checkpoint');
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_spawned', subagentSessionId: readableChildId,
      name: 'Readable child', task: 'Read all turns', capabilities: { history: {} },
    } });
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_state_update', subagentSessionId: readableChildId,
      state: 'completed', capabilities: { history: {} },
    } });
    const nativeReadStart = readRequests(requestLog).length;
    const nativeHistory = await runtime.getSubagentTranscriptSessionForRead('shared-codex-a', readableChildId);
    assert(JSON.stringify(nativeHistory).includes('Live child history read without resume.'),
      'history-capable native children must not be pinned to a retained first-turn snapshot');
    assert(readRequests(requestLog).slice(nativeReadStart).some(call => call.method === 'thread/items/list'));
    assert.strictEqual(firstBinding.subagentStates.get(readableChildId).entries.length, 0,
      'provider history read remains a private projection');
    await handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'subagent_state_update', subagentSessionId: 'opaque-native-child', state: 'cancelled',
    } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'opaque-native-child').stopReason, 'cancelled',
      'a native child interruption must remain distinguishable from successful completion');
    assert.strictEqual((await runtime.listSubagents('shared-codex-a')).children
      .find(child => child.sessionId === 'opaque-native-child').stopReason, 'cancelled');

    const updateChild = (patch = {}, parentId = first.sessionId) => handlers.sessionUpdate({ sessionId: parentId, update: {
      sessionUpdate: 'subagent_update', sessionId: 'reusable-child', ...patch,
    } });
    await updateChild({ title: 'Reusable reviewer', description: 'Review changes', state: { state: 'running' } });
    assert.strictEqual(runtime.bindingForRuntimeSession(firstBinding.runtime, 'reusable-child'), firstBinding);
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'working');
    await updateChild({ state: { state: 'idle', stopReason: 'end_turn' } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'idle');
    assert(!runtime.activeSubagentSessionIds(firstBinding).includes('reusable-child'));
    await updateChild({ state: { state: 'requires_action' }, capabilities: { cancel: {} } });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'waiting-for-input');
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').title, 'Reusable reviewer');
    await updateChild({ state: null, capabilities: null, title: null });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'unknown');
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').canCancel, false);
    assert(runtime.activeSubagentSessionIds(firstBinding).includes('reusable-child'), 'cleared state cannot prove idle');
    assert.strictEqual(firstBinding.subagentStates.get('reusable-child').nativeSubagent.description, 'Review changes');
    const { AcpSessionState } = require('../acp-session-state.cjs');
    const restoredChild = AcpSessionState.fromCheckpoint(firstBinding.subagentStates.get('reusable-child').exportCheckpoint());
    assert.deepStrictEqual(restoredChild.nativeSubagent, firstBinding.subagentStates.get('reusable-child').nativeSubagent);
    assert.throws(() => updateChild({}, 'opaque-native-child'), /parent cannot change/);
    assert.throws(() => updateChild({ sessionId: second.sessionId }), /conflicts/);
    const secondHandlers = runtime.clientHandlers(secondBinding);
    assert.throws(() => secondHandlers.sessionUpdate({ sessionId: second.sessionId, update: {
      sessionUpdate: 'subagent_update', sessionId: 'reusable-child',
    } }), /conflicts/);
    assert.throws(() => handlers.sessionUpdate({ sessionId: first.sessionId, update: {
      sessionUpdate: 'session_message', messageId: 'bad', senderSessionId: 'unannounced', content: [],
    } }), /unannounced/);
    const childMessage = (patch) => handlers.sessionUpdate({ sessionId: 'reusable-child', update: {
      messageId: 'peer-message', senderSessionId: first.sessionId, recipientSessionId: 'reusable-child', ...patch,
    } });
    const beforeInvalidMessage = firstBinding.subagentStates.get('reusable-child').entries.length;
    assert.throws(() => childMessage({ sessionUpdate: 'session_message', messageId: 'invalid', content: {} }), /content/);
    assert.throws(() => childMessage({ sessionUpdate: 'session_message_chunk', messageId: 'invalid', content: null }), /content/);
    assert.strictEqual(firstBinding.subagentStates.get('reusable-child').entries.length, beforeInvalidMessage,
      'invalid content must not leave a partially created message');
    await childMessage({ sessionUpdate: 'session_message', content: [{ type: 'text', text: 'Review ' }], _meta: { purpose: 'review' } });
    await childMessage({ sessionUpdate: 'session_message_chunk', content: { type: 'text', text: 'the patch' } });
    await childMessage({ sessionUpdate: 'session_message', senderSessionId: null, content: null, _meta: null });
    let peer = runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').entries.find(entry => entry.messageId === 'peer-message');
    assert.deepStrictEqual(peer.content, []);
    assert.strictEqual(peer.senderSessionId, first.sessionId, 'null peer identity retains the known sender');
    assert.strictEqual(peer._meta, null);
    await childMessage({ sessionUpdate: 'session_message_chunk', content: { type: 'text', text: 'Revised review' } });
    peer = runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').entries.filter(entry => entry.messageId === 'peer-message');
    assert.strictEqual(peer.length, 1, 'stream chunks update one identity');
    assert.strictEqual(peer[0].content[0].text, 'Revised review');
    runtime.resetSubagentControls(firstBinding);
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'unknown');
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').canCancel, false,
      'a restored conversation cannot carry mutation grants into a new connection');
    await updateChild({ state: { state: 'running' }, capabilities: { cancel: {} } });
    const originalCancel = firstBinding.connection.cancel;
    firstBinding.connection.cancel = async ({ sessionId }) => {
      assert.strictEqual(sessionId, 'reusable-child');
      await updateChild({ state: { state: 'idle', stopReason: 'cancelled' } });
    };
    try {
      await runtime.cancelSubagent('shared-codex-a', 'reusable-child');
      assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').stopReason, 'cancelled');
      await updateChild({ state: { state: 'running' } });
      firstBinding.connection.cancel = async () => {
        await updateChild({ state: { state: 'idle', stopReason: 'cancelled' } });
        await updateChild({ state: { state: 'running' } });
      };
      await runtime.cancelSubagent('shared-codex-a', 'reusable-child');
      assert.strictEqual(firstBinding.subagentControls.get('reusable-child').phase, 'active',
        'cancellation confirmation cannot overwrite newly started foreground work');
      const timeout = runtime.cancelTimeoutMs;
      const listeners = ['session', 'runtime'].map(event => runtime.listenerCount(event));
      try {
        runtime.cancelTimeoutMs = 25;
        firstBinding.connection.cancel = async () => {};
        await assert.rejects(runtime.cancelSubagent('shared-codex-a', 'reusable-child'), /timed out/i,
          'transport acknowledgement alone does not confirm child cancellation');
        assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'error');
        assert.deepStrictEqual(['session', 'runtime'].map(event => runtime.listenerCount(event)), listeners,
          'deadline removes cancellation observers');
      } finally { runtime.cancelTimeoutMs = timeout; }
    } finally { firstBinding.connection.cancel = originalCancel; }
    await updateChild({ state: { state: 'running' }, capabilities: null });
    assert.strictEqual(runtime.getSubagentTranscriptSession('shared-codex-a', 'reusable-child').state, 'working', 'idle child can run again');
    await assert.rejects(runtime.cancelSubagent('shared-codex-a', 'reusable-child'), /controlled by its parent/);
    await updateChild({ state: { state: 'idle', stopReason: 'end_turn' } });

    const gatewayModelId = runtime.getSession('shared-codex-a').configOptions
      .find(option => option.id === 'model')?.currentValue;
    assert.ok(typeof gatewayModelId === 'string' && gatewayModelId.length > 0,
      'the replacement gateway must advertise the model selected by the app-server fixture');
    const gatewayServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: gatewayModelId }] }));
    });
    await new Promise(resolve => gatewayServer.listen(0, '127.0.0.1', resolve));
    const gatewayPort = gatewayServer.address().port;
    let firstProviderUpdate;
    try {
      firstProviderUpdate = firstBinding.connection.request('providers/set', {
        providerId: 'openai',
        apiType: 'openai',
        baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
        headers: {},
      });
      const firstBlockedResume = await waitFor(
        () => readRequests(requestLog).find(request => request.method === 'thread/resume'),
        'replacement app-server thread/resume',
      );
      const forkRequestCount = readRequests(requestLog)
        .filter(request => request.method === 'thread/fork').length;
      const forkPromise = runtime.forkSession('shared-codex-a', { sessionId: first.sessionId });
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.strictEqual(
        readRequests(requestLog).filter(request => request.method === 'thread/fork').length,
        forkRequestCount,
        'session/fork must not reach app-server before the provider update settles',
      );
      fs.writeFileSync(`${providerResumeGatePrefix}.${firstBlockedResume.pid}`, 'resume');
      await firstProviderUpdate;
      const forked = await forkPromise;
      assert.notStrictEqual(forked.sessionId, first.sessionId);

      const child = await prepare('shared-codex-fork', { sessionId: forked.sessionId, historyMode: 'load' });
      const grandchildFork = await runtime.forkSession('shared-codex-fork');
      const grandchild = await prepare('shared-codex-grandchild', {
        sessionId: grandchildFork.sessionId, historyMode: 'load',
      });
      const childBinding = runtime.bindings.get('shared-codex-fork');
      const grandchildBinding = runtime.bindings.get('shared-codex-grandchild');
      await waitFor(
        () => childBinding.sessionState.notices.length === 1,
        'scoped load config notice on shared-codex-fork',
      );
      assert.deepStrictEqual(
        childBinding.sessionState.notices.map(notice => notice.title),
        ['Scoped config advisory for shared-codex-fork'],
      );
      assert.deepStrictEqual(
        firstBinding.sessionState.notices,
        [],
        'fork creation and sibling loads must never leak unscoped notices onto the parent session',
      );
      assert.deepStrictEqual(
        grandchildBinding.sessionState.notices,
        [],
        'paginated fork creation and load must emit zero full-history hydration deprecation notices',
      );
      assert.deepStrictEqual(
        secondBinding.sessionState.notices.map(notice => notice.title),
        ['Scoped config advisory for shared-codex-b'],
        'provider restarts and sibling forks must not stack duplicate notices on peer sessions',
      );
      const forkRequests = readRequests(requestLog);
      for (const source of [first, child]) {
        const fork = forkRequests.find(request => request.method === 'thread/fork'
          && request.params.threadId === source.sessionId);
        assert.strictEqual(fork?.params.excludeTurns, true, 'creating a fork must omit inline history');
      }
      for (const [session, owner] of [
        [first, 'shared-codex-a'], [second, 'shared-codex-b'],
        [child, 'shared-codex-fork'], [grandchild, 'shared-codex-grandchild'],
      ]) {
        const effective = forkRequests.filter(request => request.method === 'fixture/session-environment'
          && request.params.threadId === session.sessionId).at(-1);
        assert.strictEqual(effective?.params.environment.FARMING_AGENT_ID, owner,
          'the loaded runtime must use its own Agent identity, not merely receive a new config request');
      }
      for (const session of [child, grandchild]) {
        const released = forkRequests.findIndex(request => request.method === 'thread/unsubscribe'
          && request.params.threadId === session.sessionId);
        const loaded = forkRequests.findIndex(request => request.method === 'thread/resume'
          && request.params.threadId === session.sessionId);
        assert(released >= 0 && released < loaded, 'release the fork before loading its new owner');
        assert.strictEqual(forkRequests[loaded].params.excludeTurns, true);
        assert(forkRequests.slice(loaded + 1).some(request => request.method === 'thread/items/list'
          && request.params.threadId === session.sessionId), 'load the fork history from its own pages');
      }
      assert(!forkRequests.some(request => request.method === 'thread/unsubscribe'
        && [first.sessionId, second.sessionId].includes(request.params.threadId)),
      'fork ownership transfer must leave the source and its peer subscribed');

      fs.writeFileSync(unsubscribeFailureFile, 'fail');
      try {
        await assert.rejects(runtime.forkSession('shared-codex-fork'), error => {
          assert.match(`${error.message} ${JSON.stringify(error.data)}`, /fork ownership release failure/);
          return true;
        },
          'a fork that has not released its old environment must not be reported ready');
      } finally {
        fs.rmSync(unsubscribeFailureFile, { force: true });
      }
      const afterFailedRelease = readRequests(requestLog).slice(forkRequests.length);
      assert.strictEqual(afterFailedRelease.filter(request => request.method === 'thread/fork').length, 1,
        'an uncertain fork must not be replayed');
      assert(!afterFailedRelease.some(request => request.method === 'thread/delete'),
        'an uncertain fork must remain available for reconciliation');
    } finally {
      await new Promise<void>(resolve => gatewayServer.close(() => resolve()));
    }

    const firstResume = readRequests(requestLog).find(request => (
      request.method === 'thread/resume' && request.params.threadId === first.sessionId
    ));
    assert(firstResume, 'provider restart must resume the first exact Session');
    const firstResumeEnvironment = firstResume.params.config.shell_environment_policy.set;
    assert.strictEqual(firstResumeEnvironment.FARMING_AGENT_ID, 'shared-codex-a');
    assert.strictEqual(firstResumeEnvironment.FARMING_PROJECT_WORKSPACE, root);
    await waitFor(
      () => firstBinding.sessionState.transcriptSlice().codexSubagents?.agents?.some(agent => (
        agent.threadId === `${first.sessionId}-child`
        && agent.parentThreadId === first.sessionId
      )),
      'replacement app-server subagent transport notification',
    );

    const priorResumePids = new Set(
      readRequests(requestLog)
        .filter(request => request.method === 'thread/resume')
        .map(request => request.pid),
    );
    const secondProviderUpdate = firstBinding.connection.request('providers/disable', {
      providerId: 'openai',
    });
    const secondResume = await waitFor(
      () => readRequests(requestLog).find(request => (
        request.method === 'thread/resume' && !priorResumePids.has(request.pid)
      )),
      'second replacement app-server thread/resume',
    );
    const deleteRequestCount = readRequests(requestLog)
      .filter(request => request.method === 'thread/delete').length;
    const deletePromise = runtime.deleteSession('shared-codex-a', first.sessionId);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.strictEqual(
      readRequests(requestLog).filter(request => request.method === 'thread/delete').length,
      deleteRequestCount,
      'session/delete must not reach app-server before the provider update settles',
    );
    fs.writeFileSync(`${providerResumeGatePrefix}.${secondResume.pid}`, 'resume');
    await secondProviderUpdate;
    await deletePromise;

    const afterDelete = readRequests(requestLog);
    assert(
      afterDelete.some(request => (
        request.method === 'thread/delete'
        && request.params.threadId === first.sessionId
      )),
      'ACP session/delete must delete the exact app-server thread',
    );
    assert.strictEqual(secondBinding.child.exitCode, null);
  } finally {
    await runtime.dispose().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('shared Codex ACP adapter tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
