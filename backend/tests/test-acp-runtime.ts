const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { AcpRuntime, acpErrorKind, acpSessionRequestOptions, autoPermissionResponse, classifyLinuxProcessGroupStats, codexAcpEnvironment, deleteProviderSessionIdentity, normalizeCodexHostMessageUpdate, promptContentForCapabilities, resolveAcpLaunch, steeringMethod, supportsCodexSteer } = require('../acp-runtime.cjs');
const { renderFarmingAgentBootstrap } = require('../farming-agent-bootstrap.cjs');
const { claudeAcpEnvironment } = require('../provider-adapters.cjs');
const { AcpSessionState } = require('../acp-session-state.cjs');

function assertProcessIsNotLive(processId, message) {
  if (process.platform === 'linux') {
    try {
      const statLine = fs.readFileSync(`/proc/${processId}/stat`, 'utf8');
      const commandEnd = statLine.lastIndexOf(')');
      const state = commandEnd < 0 ? '' : statLine.slice(commandEnd + 1).trim().split(/\s+/)[0];
      assert(
        ['Z', 'X', 'x'].includes(state),
        `${message}: Linux process ${processId} remained in live state ${state || 'unknown'}`,
      );
      return;
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ESRCH') return;
      throw error;
    }
  }
  assert.throws(
    () => process.kill(processId, 0),
    error => error?.code === 'ESRCH',
    message,
  );
}

async function run() {
  const packagedProcess = process as NodeJS.Process & {
    pkg?: { entrypoint?: string };
  };
  const farmingSystemPrompt = renderFarmingAgentBootstrap();
  const piLaunchOptions = {
    agentId: 'pi-runtime-test',
    configDir: '/tmp/farming-config',
    executable: '/opt/bin/pi',
    providerHomePath: '/tmp/pi-agent-home',
    farmingSystemPrompt: 'Farming bootstrap',
  };
  assert.match(farmingSystemPrompt, /operational instructions do not express the user's preferred response language/);
  assert.doesNotMatch(farmingSystemPrompt, /<farming-agent-context>/);
  assert.strictEqual(acpErrorKind(new Error('401 Unauthorized: sign in required')), 'authentication');
  assert.strictEqual(acpErrorKind(new Error('Input exceeds the context window')), 'context');
  assert.strictEqual(acpErrorKind(new Error('429 rate limit exceeded')), 'rate-limit');
  const usageLimit = "You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Oct 25th, 2026 4:47 AM.";
  assert.strictEqual(acpErrorKind(new Error(usageLimit)), 'usage-limit');
  assert.strictEqual(acpErrorKind({ message: 'Internal error', data: { details: usageLimit } }), 'usage-limit');
  assert.strictEqual(acpErrorKind({ message: 'Request rejected', data: { code: 'usage_limit_reached' } }), 'usage-limit');
  assert.strictEqual(acpErrorKind(new Error('Weekly usage limit exceeded')), 'usage-limit');
  assert.strictEqual(acpErrorKind(new Error('Could not read usage limit')), 'unknown');
  assert.strictEqual(acpErrorKind(new Error('402 Insufficient credits')), 'payment');
  assert.strictEqual(acpErrorKind({ message: 'Internal error', data: { details: '401 Unauthorized' } }), 'authentication');
  assert.strictEqual(acpErrorKind({ message: 'Internal error', data: { details: 'stream disconnected before completion' } }), 'network');
  assert.strictEqual(acpErrorKind(new Error('socket connection timed out')), 'network');
  assert.strictEqual(acpErrorKind(new Error('unexpected failure')), 'unknown');
  assert.strictEqual(classifyLinuxProcessGroupStats([
    '574 (adapter) Z 1 574 0',
    '575 (provider child) X 1 574 0',
  ], 574), 'exited-only', 'zombie-only process groups must not block verified hard-stop cleanup');
  assert.strictEqual(classifyLinuxProcessGroupStats([
    '574 (adapter) Z 1 574 0',
    '575 (provider child) S 1 574 0',
  ], 574), 'live', 'a live descendant must continue to block process-tree cleanup');
  assert.strictEqual(classifyLinuxProcessGroupStats([
    '600 (unrelated) S 1 600 0',
  ], 574), 'missing');
  const readFileSync = fs.readFileSync;
  fs.readFileSync = (file, ...args) => {
    assert(!/dist[\\/]acp[\\/].*\.mjs$/.test(String(file)), 'launch must not rescan prepared adapter bytes');
    return readFileSync(file, ...args);
  };
  try {
    for (const provider of ['codex', 'claude', 'pi']) resolveAcpLaunch(provider, piLaunchOptions);
  } finally {
    fs.readFileSync = readFileSync;
  }
  assert.strictEqual(resolveAcpLaunch('codex').version, '2.16.1');
  assert.strictEqual(resolveAcpLaunch('claude').version, '0.118.1');
  assert.strictEqual(resolveAcpLaunch('pi', piLaunchOptions).version, '0.0.36');
  assert.strictEqual(resolveAcpLaunch('qwen').version, 'native');
  const codexAcpSource = fs.readFileSync(
    path.join(path.dirname(require.resolve('@agentclientprotocol/codex-acp/package.json')), 'dist', 'index.js'),
    'utf8',
  );
  assert.match(
    codexAcpSource,
    /async deleteSession\(sessionId\)[\s\S]*?this\.codexClient\.threadDelete\({ threadId: sessionId }\);[\s\S]*?no rollout found for thread id/,
    'ACP session/delete must use app-server thread/delete so empty Sessions can be cleaned up',
  );
  assert.match(
    codexAcpSource,
    /async threadDelete\(params\)\s*{\s*return await this\.sendRequest\({ method: "thread\/delete", params }\);/,
    'the pinned Codex adapter must expose app-server thread/delete',
  );
  assert.match(
    codexAcpSource,
    /async forkSessionBeforeTurn\(request, beforeTurnId = null\)[\s\S]*?threadFork\([\s\S]*?beforeTurnId/,
    'the pinned Codex adapter must pass the active turn boundary to app-server thread/fork',
  );
  assert.match(
    codexAcpSource,
    /const activePrompt = this\.activePrompts\.get\(sessionState\.sessionId\);[\s\S]*?const beforeTurnId = activePrompt \? sessionState\.currentTurnId : null;/,
    'the pinned Codex adapter must derive the Fork boundary from the exact active session',
  );
  assert.doesNotMatch(
    codexAcpSource,
    /Cannot fork an active Codex turn/,
    'the pinned Codex adapter must not reject a turn after its stable boundary is known',
  );
  const qwenAuthenticationRuntime = new AcpRuntime();
  assert.deepStrictEqual(
    qwenAuthenticationRuntime.terminalAuthenticationLaunch(
      { launch: { command: '/bin/qwen', args: ['--acp'] } },
      {
        id: 'openai',
        _meta: {
          type: 'terminal',
          args: ['--auth-type=openai'],
        },
      },
    ),
    {
      command: '/bin/qwen',
      args: ['--acp', '--auth-type=openai'],
      env: {},
    },
    'Qwen ACP terminal authentication metadata should launch through the client terminal',
  );
  assert.strictEqual(supportsCodexSteer({
    _meta: { codex: { steer: { method: '_codex/session/steer', version: 1 } } },
  }), true);
  assert.strictEqual(supportsCodexSteer({
    _meta: { codex: { steer: { method: '_codex/session/steer', version: 0 } } },
  }), false);
  assert.strictEqual(steeringMethod({
    protocolVersion: 1,
    _meta: { steering: { supported: true } },
  }), '_session/steering');
  assert.strictEqual(steeringMethod({
    protocolVersion: 1,
    agentCapabilities: {
      _meta: { codex: { steer: { method: '_codex/session/steer', version: 1 } } },
    },
  }), '_codex/session/steer');
  assert.strictEqual(steeringMethod({ protocolVersion: 1 }), '');

  let startupCleanupFailureChild = null;
  let startupCleanupFailureIdentity = null;
  let startupCleanupFailureAttempts = 0;
  let startupCleanupFailureSpawnCount = 0;
  let allowStartupCleanupFailureTeardown = false;
  const startupCleanupFailureHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-startup-cleanup-'));
  const startupCleanupFailureRuntime = new AcpRuntime({
    spawn(command, args, options) {
      startupCleanupFailureSpawnCount += 1;
      startupCleanupFailureChild = spawn(command, args, options);
      return startupCleanupFailureChild;
    },
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', 'setInterval(() => {}, 1000)'],
        version: 'startup-cleanup-failure-test',
      };
    },
    async describeAcpProcessGroup(pid) {
      return { pid, processGroupId: pid, startedAt: 'startup-cleanup-failure-test' };
    },
    async createConnection() {
      throw new Error('deterministic ACP startup failure');
    },
    async stopProcessAndWait(owner) {
      startupCleanupFailureAttempts += 1;
      if (!allowStartupCleanupFailureTeardown) {
        throw new Error(`deterministic process-tree cleanup failure ${startupCleanupFailureAttempts}`);
      }
      const child = owner.child;
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const closed = new Promise(resolve => child.once('close', resolve));
      process.kill(-child.pid, 'SIGKILL');
      await closed;
    },
  });
  try {
    await assert.rejects(
      startupCleanupFailureRuntime.prepareAgent({
        agentId: 'startup-cleanup-failure-agent',
        provider: 'codex',
        providerHomePath: startupCleanupFailureHome,
        cwd: process.cwd(),
        env: { ...process.env, CODEX_HOME: startupCleanupFailureHome },
        onProcessStarted(identity) {
          startupCleanupFailureIdentity = identity;
        },
      }),
      error => {
        assert.match(error.message, /deterministic ACP startup failure/);
        assert.match(error.adapterCleanupError?.message || '', /deterministic process-tree cleanup failure 2/);
        assert.match(error.cause?.adapterCleanupError?.message || '', /deterministic process-tree cleanup failure 1/);
        assert.strictEqual(error.runtimeCleanupVerified, false);
        return true;
      },
    );
    assert.strictEqual(startupCleanupFailureIdentity?.pid, startupCleanupFailureChild?.pid);
    const retainedBinding = startupCleanupFailureRuntime.bindings.get('startup-cleanup-failure-agent');
    assert(retainedBinding, 'uncertain startup cleanup must retain the exact Agent binding');
    assert.deepStrictEqual(retainedBinding.runtime.processIdentity, startupCleanupFailureIdentity);
    assert.strictEqual(retainedBinding.runtime.exited, false, 'failed cleanup must not claim process exit');
    assert.strictEqual(retainedBinding.runtime.stopping, true);
    assert.doesNotThrow(
      () => process.kill(-startupCleanupFailureIdentity.pid, 0),
      'the retained identity must still address the process tree whose exit is uncertain',
    );
    assert.strictEqual(startupCleanupFailureAttempts, 2, 'startup and prepare cleanup must both verify process-tree exit');
    await assert.rejects(
      startupCleanupFailureRuntime.prepareAgent({
        agentId: 'startup-cleanup-failure-agent',
        provider: 'codex',
        providerHomePath: startupCleanupFailureHome,
        cwd: process.cwd(),
        env: { ...process.env, CODEX_HOME: startupCleanupFailureHome },
      }),
      /already registered/,
    );
    assert.strictEqual(startupCleanupFailureSpawnCount, 1, 'uncertain startup cleanup must block blind restart');
    await assert.rejects(
      startupCleanupFailureRuntime.prepareAgent({
        agentId: 'startup-cleanup-failure-peer',
        provider: 'codex',
        providerHomePath: startupCleanupFailureHome,
        cwd: process.cwd(),
        env: { ...process.env, CODEX_HOME: startupCleanupFailureHome },
      }),
      /cleanup is not verified/,
    );
    assert.strictEqual(
      startupCleanupFailureRuntime.bindings.has('startup-cleanup-failure-peer'),
      false,
      'a blocked shared-runtime acquisition has no process ownership to retain',
    );
    assert.strictEqual(startupCleanupFailureSpawnCount, 1, 'a shared peer must not bypass uncertain cleanup');
  } finally {
    allowStartupCleanupFailureTeardown = true;
    try {
      await startupCleanupFailureRuntime.dispose();
    } finally {
      fs.rmSync(startupCleanupFailureHome, { recursive: true, force: true });
    }
  }

  let unsafeConnectionClose;
  const unsafeConnectionClosed = new Promise(resolve => {
    unsafeConnectionClose = resolve;
  });
  const unsafeConnectionSignal = { aborted: false };
  const unsafeIdentityDeletes = [];
  const unsafeSessionRuntime = new AcpRuntime({
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"],
        version: 'native',
      };
    },
    async createConnection() {
      return {
        signal: unsafeConnectionSignal,
        closed: unsafeConnectionClosed,
        async initialize() {
          return {
            protocolVersion: 1,
            agentCapabilities: { sessionCapabilities: {} },
            agentInfo: { name: 'unsafe-id-test', version: '1' },
          };
        },
        async newSession() {
          return { sessionId: '--help' };
        },
        close() {
          unsafeConnectionSignal.aborted = true;
          unsafeConnectionClose();
        },
      };
    },
    async deleteProviderSessionIdentity(identity) {
      unsafeIdentityDeletes.push(identity);
    },
  });
  let unsafeSessionError = null;
  await assert.rejects(
    unsafeSessionRuntime.createSessionIdentity({
      provider: 'opencode',
      executable: 'opencode',
      cwd: process.cwd(),
      env: process.env,
    }),
    error => {
      unsafeSessionError = error;
      return /invalid resumable session id/.test(error.message);
    },
  );
  assert.strictEqual(unsafeIdentityDeletes.length, 0, 'an unsafe provider id must never reach CLI deletion');
  assert.strictEqual(unsafeSessionError.providerSessionIdentity?.sessionId, '--help');
  assert.strictEqual(unsafeSessionError.providerSessionIdentity?.producerStopped, true);
  await assert.rejects(
    deleteProviderSessionIdentity({
      provider: 'opencode',
      executable: '/path/that/must/not/run',
      sessionId: '--help',
    }),
    /safe exact session id/,
  );
  await unsafeSessionRuntime.dispose();
  let oldInitializeStarted;
  const oldInitializeReady = new Promise(resolve => {
    oldInitializeStarted = resolve;
  });
  let rejectOldInitialize;
  let connectionSequence = 0;
  const stalePrepareRuntime = new AcpRuntime({
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', 'process.stdin.resume()'],
        version: 'test',
      };
    },
    async createConnection() {
      const connectionId = ++connectionSequence;
      const signal = { aborted: false };
      return {
        signal,
        closed: new Promise(() => {}),
        initialize() {
          if (connectionId === 1) {
            oldInitializeStarted();
            return new Promise((_, reject) => {
              rejectOldInitialize = reject;
            });
          }
          return Promise.resolve({
            protocolVersion: 1,
            agentCapabilities: { sessionCapabilities: {} },
            agentInfo: { name: 'replacement', version: '1' },
          });
        },
        newSession() {
          return Promise.resolve({ sessionId: 'replacement-session' });
        },
        close() {
          signal.aborted = true;
        },
      };
    },
  });
  const stalePreparation = stalePrepareRuntime.prepareAgent({
    agentId: 'agent-stale-preparation',
    provider: 'codex',
    cwd: process.cwd(),
    env: process.env,
  });
  await oldInitializeReady;
  stalePrepareRuntime.unregisterAgent('agent-stale-preparation');
  const replacementPreparation = await stalePrepareRuntime.prepareAgent({
    agentId: 'agent-stale-preparation',
    provider: 'codex',
    cwd: process.cwd(),
    env: process.env,
  });
  rejectOldInitialize(Object.assign(new Error('old initialize failed'), { code: 'ETIMEDOUT' }));
  await assert.rejects(stalePreparation, {
    message: /old initialize failed/, startupStage: 'initialize', startupCode: 'ETIMEDOUT',
  });
  assert.strictEqual(replacementPreparation.sessionId, 'replacement-session');
  assert.strictEqual(
    stalePrepareRuntime.getSession('agent-stale-preparation').sessionId,
    'replacement-session',
    'a detached preparation failure must not unregister its replacement binding',
  );
  await stalePrepareRuntime.dispose();

  const missingHomeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-missing-home-'));
  const missingHome = path.join(missingHomeRoot, 'nested', '.codex');
  const missingHomeRuntime = new AcpRuntime({
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"],
        version: 'missing-home-test',
      };
    },
    async createConnection() {
      let resolveClosed;
      const signal = { aborted: false };
      return {
        signal,
        closed: new Promise(resolve => { resolveClosed = resolve; }),
        async initialize() {
          return {
            protocolVersion: 1,
            agentCapabilities: { sessionCapabilities: {} },
            agentInfo: { name: 'missing-home-test', version: '1' },
          };
        },
        async newSession() { return { sessionId: 'missing-home-session' }; },
        async prompt() { return { stopReason: 'end_turn' }; },
        async cancel() { return {}; },
        close() {
          signal.aborted = true;
          resolveClosed();
        },
      };
    },
  });
  try {
    await missingHomeRuntime.prepareAgent({
      agentId: 'missing-home-agent',
      provider: 'codex',
      providerHomeId: 'default',
      providerHomePath: missingHome,
      cwd: process.cwd(),
      env: { ...process.env, CODEX_HOME: missingHome },
    });
    assert.strictEqual(fs.statSync(missingHome).isDirectory(), true);
    assert.strictEqual(missingHomeRuntime.bindings.get('missing-home-agent').providerHomePath, fs.realpathSync(missingHome));
  } finally {
    await missingHomeRuntime.dispose();
    fs.rmSync(missingHomeRoot, { recursive: true, force: true });
  }

  const sharedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-shared-home-'));
  const sharedChildren = [];
  const sharedProcessIdentities = [];
  const sharedSessionRequests = [];
  const sharedClosedSessions = [];
  const sharedForkRequests = [];
  const sharedDeleteRequests = [];
  const sharedLoadRequests = [];
  const sharedHandlerSets = [];
  const sharedFileReads = [];
  const sharedFastValues = new Map();
  let sharedConnectionCount = 0;
  const sharedRuntime = new AcpRuntime({
    clientFileSystem: {
      async readTextFile(binding, request) {
        sharedFileReads.push({ agentId: binding.agentId, sessionId: request.sessionId });
        return { content: `file:${binding.agentId}` };
      },
      async writeTextFile() {},
    },
    spawn(command, args, options) {
      const child = spawn(command, args, options);
      sharedChildren.push({ child, options });
      return child;
    },
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"],
        version: 'shared-test',
      };
    },
    async createConnection(handlers) {
      sharedConnectionCount += 1;
      sharedHandlerSets.push(handlers);
      let resolveClosed;
      const signal = { aborted: false };
      const connection = {
        signal,
        closed: new Promise(resolve => {
          resolveClosed = resolve;
        }),
        async initialize() {
          return {
            protocolVersion: 1,
            agentCapabilities: {
              loadSession: true,
              sessionCapabilities: { close: {}, delete: {}, fork: {}, resume: {} },
            },
            agentInfo: { name: 'shared-runtime-test', version: '1' },
          };
        },
        async newSession(params) {
          const sessionId = `shared-session-${sharedSessionRequests.length + 1}`;
          sharedSessionRequests.push(params);
          sharedFastValues.set(sessionId, false);
          await handlers.sessionUpdate({
            sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              messageId: `startup-${sessionId}`,
              content: { type: 'text', text: `ready:${params._meta.farming.env.FARMING_AGENT_ID}` },
            },
          });
          return {
            sessionId,
            configOptions: [{
              id: 'fast-mode',
              name: 'Fast',
              type: 'boolean',
              currentValue: false,
            }],
          };
        },
        async loadSession(params) {
          if (params.sessionId === 'externally-owned' || params.sessionId === 'unrelated-writer') {
            throw Object.assign(new Error('Invalid request'), {
              code: -32600, data: { reason: 'thread_active_writer', threadId: 'externally-owned' },
            });
          }
          if (params.sessionId === 'missing-history') {
            throw Object.assign(new Error('Session not found'), { code: -32002, data: { sessionId: params.sessionId } });
          }
          if (params.sessionId === 'internal-error') throw Object.assign(new Error('Internal error'), { code: -32603 });
          sharedLoadRequests.push(params);
          return { sessionId: params.sessionId };
        },
        async closeSession({ sessionId }) {
          sharedClosedSessions.push(sessionId);
          return {};
        },
        async unstable_forkSession(request) {
          sharedForkRequests.push(request);
          return { sessionId: `fork-${request.sessionId}` };
        },
        async deleteSession({ sessionId }) {
          sharedDeleteRequests.push(sessionId);
          return {};
        },
        async setSessionConfigOption({ sessionId, configId, value }) {
          assert.strictEqual(configId, 'fast-mode');
          sharedFastValues.set(sessionId, value);
          return {
            configOptions: [{
              id: 'fast-mode',
              name: 'Fast',
              type: 'boolean',
              currentValue: sharedFastValues.get(sessionId),
            }],
          };
        },
        async prompt({ sessionId, prompt }) {
          await handlers.sessionUpdate({
            sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              messageId: `answer-${sessionId}`,
              content: { type: 'text', text: String(prompt?.[0]?.text || '') },
            },
          });
          return { stopReason: 'end_turn' };
        },
        async cancel() { return {}; },
        close() {
          signal.aborted = true;
          resolveClosed();
        },
      };
      return connection;
    },
  });
  const sharedHomeAlias = `${sharedHome}-alias`;
  const sharedProjectAlias = `${sharedHome}-project-alias`;
  const differentProject = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-different-project-'));
  const differentSharedHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-different-home-'));
  fs.symlinkSync(sharedHome, sharedHomeAlias, process.platform === 'win32' ? 'junction' : 'dir');
  fs.symlinkSync(process.cwd(), sharedProjectAlias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    const sharedAgents = Array.from({ length: 100 }, (_, index) => `shared-agent-${index + 1}`);
    const preparedShared = await Promise.all(sharedAgents.map((agentId, index) => sharedRuntime.prepareAgent({
      agentId,
      provider: 'codex',
      providerHomeId: 'shared',
      providerHomePath: index === sharedAgents.length - 1 ? sharedHomeAlias : sharedHome,
      cwd: process.cwd(),
      projectWorkspace: index === sharedAgents.length - 1 ? sharedProjectAlias : process.cwd(),
      env: {
        ...process.env,
        CODEX_HOME: sharedHome,
        FARMING_AGENT_ID: agentId,
        FARMING_PROJECT_WORKSPACE: process.cwd(),
        FARMING_CAPABILITY_RUNTIME_EPOCH: `epoch-${agentId}`,
        FARMING_BROWSER_TOKEN: `browser-${agentId}`,
        FARMING_COMPUTER_TOKEN: `computer-${agentId}`,
      },
      onProcessStarted(identity) {
        sharedProcessIdentities.push(identity);
      },
    })));
    assert.strictEqual(sharedChildren.length, 1, '100 Sessions in one canonical Project and Agent Home should spawn one ACP adapter');
    assert.strictEqual(sharedConnectionCount, 1, '100 Sessions in one canonical Project and Agent Home should share one ACP connection');
    assert.strictEqual(new Set(preparedShared.map(item => item.sessionId)).size, 100);
    assert.strictEqual(sharedProcessIdentities.length, 100, 'each Agent must persist the shared process identity');
    assert.strictEqual(new Set(sharedProcessIdentities.map(identity => identity.pid)).size, 1);
    assert.strictEqual(sharedChildren[0].options.env.FARMING_AGENT_ID, undefined);
    assert.strictEqual(sharedChildren[0].options.env.FARMING_BROWSER_TOKEN, undefined);
    assert.strictEqual(sharedSessionRequests.length, 100);
    assert.deepStrictEqual(
      new Set(sharedSessionRequests.map(request => request._meta.farming.env.FARMING_AGENT_ID)),
      new Set(sharedAgents),
      'Agent identity must be carried by the exact Session rather than the shared process',
    );
    await sharedRuntime.prompt(sharedAgents[0], 'first-agent-answer');
    await sharedRuntime.prompt(sharedAgents.at(-1), 'last-agent-answer');
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents[0]).entries.at(-1).content[0].text,
      'first-agent-answer',
    );
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents.at(-1)).entries.at(-1).content[0].text,
      'last-agent-answer',
    );
    const sharedExtensionCalls = [];
    const sharedExtensionBinding = sharedRuntime.bindings.get(sharedAgents[0]);
    const sharedExtensionHandlers = sharedExtensionBinding.runtime.handlers.get(sharedAgents[0]);
    sharedExtensionBinding.runtime.handlers.set(sharedAgents[0], {
      ...sharedExtensionHandlers,
      extNotification(method, params) {
        sharedExtensionCalls.push({ method, params });
      },
    });
    sharedHandlerSets[0].extNotification('provider/notify/example', {
      sessionId: preparedShared[0].sessionId,
      value: 'routed-to-exact-owner',
    });
    assert.deepStrictEqual(sharedExtensionCalls, [{
      method: 'provider/notify/example',
      params: {
        sessionId: preparedShared[0].sessionId,
        value: 'routed-to-exact-owner',
      },
    }], 'shared ACP extension notifications must route through the exact Session owner');
    await sharedRuntime.setSessionConfigOption(sharedAgents[0], 'fast-mode', true);
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents[0]).configOptions[0].currentValue,
      true,
    );
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents.at(-1)).configOptions[0].currentValue,
      false,
      'Session config changes must not leak through the shared process',
    );
    assert.deepStrictEqual(
      await sharedHandlerSets[0].readTextFile({
        sessionId: preparedShared.at(-1).sessionId,
        path: path.join(process.cwd(), 'package.json'),
      }),
      { content: `file:${sharedAgents.at(-1)}` },
    );
    assert.deepStrictEqual(sharedFileReads, [{
      agentId: sharedAgents.at(-1),
      sessionId: preparedShared.at(-1).sessionId,
    }]);
    await assert.rejects(
      sharedRuntime.forkSession(sharedAgents[0], { sessionId: preparedShared[1].sessionId }),
      /does not own session/,
    );
    await assert.rejects(
      sharedRuntime.deleteSession(sharedAgents[0], preparedShared[1].sessionId),
      /does not own session/,
    );
    assert.deepStrictEqual(sharedForkRequests, []);
    assert.deepStrictEqual(sharedDeleteRequests, []);
    const sharedFork = await sharedRuntime.forkSession(sharedAgents[1]);
    assert.strictEqual(sharedFork.sessionId, `fork-${preparedShared[1].sessionId}`);
    assert.strictEqual(
      sharedForkRequests[0]._meta.farming.env.FARMING_AGENT_ID,
      sharedAgents[1],
      'a shared-runtime fork must retain the exact owning Agent environment',
    );
    await assert.rejects(
      sharedRuntime.prepareAgent({
        agentId: 'shared-persistence-failure',
        provider: 'codex',
        providerHomeId: 'shared',
        providerHomePath: sharedHome,
        cwd: process.cwd(),
        env: { ...process.env, CODEX_HOME: sharedHome },
        onProcessStarted() {
          throw new Error('shared identity persistence failed');
        },
      }),
      error => {
        assert.match(error.message, /shared identity persistence failed/);
        assert.strictEqual(error.runtimeCleanupVerified, true);
        return true;
      },
    );
    assert.strictEqual(sharedRuntime.bindings.has('shared-persistence-failure'), false);
    assert.strictEqual(
      sharedChildren[0].child.exitCode,
      null,
      'a failed Session attach must not stop a shared runtime with live peers',
    );
    const differentProjectAgent = await sharedRuntime.prepareAgent({
      agentId: 'different-project-agent',
      provider: 'codex',
      providerHomeId: 'shared',
      providerHomePath: sharedHome,
      cwd: differentProject,
      projectWorkspace: differentProject,
      env: {
        ...process.env,
        CODEX_HOME: sharedHome,
        FARMING_AGENT_ID: 'different-project-agent',
        FARMING_PROJECT_WORKSPACE: differentProject,
      },
    });
    assert.strictEqual(sharedChildren.length, 2, 'different canonical Projects must not share an ACP adapter');
    assert.strictEqual(sharedConnectionCount, 2, 'different canonical Projects must use distinct ACP connections');
    await assert.rejects(
      sharedRuntime.prepareAgent({
        agentId: 'duplicate-cross-project-session',
        provider: 'codex',
        providerHomeId: 'shared',
        providerHomePath: sharedHome,
        cwd: differentProject,
        projectWorkspace: differentProject,
        sessionId: preparedShared[1].sessionId,
        env: {
          ...process.env,
          CODEX_HOME: sharedHome,
          FARMING_AGENT_ID: 'duplicate-cross-project-session',
          FARMING_PROJECT_WORKSPACE: differentProject,
        },
      }),
      { message: /already active in another Agent/, sessionIssue: 'session_local_owner' },
    );
    assert.deepStrictEqual(sharedLoadRequests, [], 'an already-owned Session must be rejected before provider load');
    await sharedRuntime.prepareAgent({
      agentId: 'different-home-agent',
      provider: 'codex',
      providerHomeId: 'different',
      providerHomePath: differentSharedHome,
      cwd: process.cwd(),
      projectWorkspace: process.cwd(),
      env: {
        ...process.env,
        CODEX_HOME: differentSharedHome,
        FARMING_AGENT_ID: 'different-home-agent',
      },
    });
    assert.strictEqual(sharedChildren.length, 3, 'different canonical Agent Homes must not share an ACP adapter');
    assert.strictEqual(sharedConnectionCount, 3, 'different canonical Agent Homes must use distinct ACP connections');
    await sharedRuntime.unregisterAgentAndWait('different-home-agent');
    await sharedRuntime.unregisterAgentAndWait('different-project-agent');
    assert.strictEqual(differentProjectAgent.sessionId.startsWith('shared-session-'), true);
    assert.strictEqual(await sharedRuntime.archiveSession(sharedAgents[0]), false);
    sharedExtensionBinding.initializeResponse.agentCapabilities._meta = {
      sessionArchive: { method: '_session/archive', version: 1 },
    };
    const archiveRequests = [];
    sharedExtensionBinding.connection.request = async (method, params) => {
      archiveRequests.push({ method, params });
      throw new Error('archive writer conflict');
    };
    await assert.rejects(sharedRuntime.archiveSession(sharedAgents[0]), /archive writer conflict/);
    assert.strictEqual(sharedRuntime.bindings.has(sharedAgents[0]), true);
    assert.notStrictEqual(sharedExtensionBinding.state, 'closed');
    sharedExtensionBinding.connection.request = async (method, params) => {
      archiveRequests.push({ method, params });
      return { archived: true };
    };
    assert.strictEqual(await sharedRuntime.archiveSession(sharedAgents[0]), true);
    assert.deepStrictEqual(archiveRequests, Array(2).fill({
      method: '_session/archive', params: { sessionId: preparedShared[0].sessionId },
    }));
    await sharedRuntime.unregisterAgentAndWait(sharedAgents[0]);
    assert.deepStrictEqual(sharedClosedSessions, [], 'confirmed archive already closes the provider Session');
    assert.strictEqual(sharedChildren[0].child.exitCode, null, 'releasing one Session must keep the shared runtime alive');
    const reclaimedSession = await sharedRuntime.prepareAgent({
      agentId: 'reclaimed-cross-project-session',
      provider: 'codex',
      providerHomeId: 'shared',
      providerHomePath: sharedHome,
      cwd: differentProject,
      projectWorkspace: differentProject,
      sessionId: preparedShared[0].sessionId,
      env: {
        ...process.env,
        CODEX_HOME: sharedHome,
        FARMING_AGENT_ID: 'reclaimed-cross-project-session',
        FARMING_PROJECT_WORKSPACE: differentProject,
      },
    });
    assert.strictEqual(reclaimedSession.sessionId, preparedShared[0].sessionId);
    assert.deepStrictEqual(
      sharedLoadRequests.map(request => request.sessionId),
      [preparedShared[0].sessionId],
      'releasing the exact owner must allow a different Project to reclaim the Provider Session',
    );
    const peerEntriesBeforeLateUpdate = sharedRuntime.getSession(sharedAgents[1]).entries.length;
    await sharedHandlerSets[0].sessionUpdate({
      sessionId: preparedShared[0].sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'late-detached-session-update',
        content: { type: 'text', text: 'must not cross into a live peer' },
      },
    });
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents[1]).entries.length,
      peerEntriesBeforeLateUpdate,
      'a late update from a detached shared Session must not be routed to another Agent',
    );
    await sharedRuntime.prompt(sharedAgents[1], 'still-alive');
    assert.strictEqual(
      sharedRuntime.getSession(sharedAgents[1]).entries.at(-1).content[0].text,
      'still-alive',
    );
    await sharedRuntime.unregisterAgentAndWait('reclaimed-cross-project-session');

    for (const [sessionId, startupCode, sessionIssue] of [
      ['externally-owned', -32600, 'session_external_writer'],
      ['unrelated-writer', -32600, undefined],
      ['missing-history', -32002, 'session_missing'],
      ['internal-error', -32603, 'session_internal'],
    ] as const) {
      await assert.rejects(sharedRuntime.prepareAgent({
        agentId: sessionId, provider: 'codex', providerHomeId: 'shared', providerHomePath: sharedHome,
        sessionId, cwd: process.cwd(), env: { ...process.env, CODEX_HOME: sharedHome },
      }), { sessionIssue, startupCode, startupStage: 'session_load' });
    }
    // Native OpenCode tools inherit process.env and cannot read Farming's Session metadata.
    const beforeOpenCode = sharedChildren.length;
    for (const agentId of ['open-one', 'open-two']) {
      await sharedRuntime.prepareAgent({
        agentId, provider: 'opencode', providerHomePath: sharedHome, cwd: process.cwd(),
        env: {
          ...process.env,
          FARMING_AGENT_ID: agentId,
          FARMING_COMMUNICATION_TOKEN: `token-${agentId}`,
        },
      });
    }
    assert.deepStrictEqual(
      sharedChildren.slice(beforeOpenCode).map(({ options: { env } }) => [
        env.FARMING_AGENT_ID, env.FARMING_COMMUNICATION_TOKEN,
      ]),
      [['open-one', 'token-open-one'], ['open-two', 'token-open-two']],
      'two OpenCode Agents in the same Project and Home must each launch tools as their own Agent',
    );
  } finally {
    await sharedRuntime.dispose();
    fs.rmSync(sharedHomeAlias, { force: true });
    fs.rmSync(sharedProjectAlias, { force: true });
    fs.rmSync(sharedHome, { recursive: true, force: true });
    fs.rmSync(differentProject, { recursive: true, force: true });
    fs.rmSync(differentSharedHome, { recursive: true, force: true });
  }
  assert(
    sharedChildren[0].child.exitCode !== null || sharedChildren[0].child.signalCode !== null,
    'the shared process must exit after its final Session is released',
  );

  const noCloseHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-shared-no-close-home-'));
  const noCloseChildren = [];
  const noClosePrompts = [];
  let noCloseSessionSequence = 0;
  const noCloseRuntime = new AcpRuntime({
    spawn(command, args, options) {
      const child = spawn(command, args, options);
      noCloseChildren.push(child);
      return child;
    },
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"],
        version: 'shared-no-close-test',
      };
    },
    async createConnection() {
      const signal = { aborted: false };
      let resolveClosed;
      return {
        signal,
        closed: new Promise(resolve => {
          resolveClosed = resolve;
        }),
        async initialize() {
          return {
            protocolVersion: 1,
            agentCapabilities: { sessionCapabilities: {} },
            agentInfo: { name: 'shared-no-close-test', version: '1' },
          };
        },
        async newSession() {
          noCloseSessionSequence += 1;
          return { sessionId: `no-close-session-${noCloseSessionSequence}` };
        },
        async prompt(request) {
          noClosePrompts.push(request);
          return { stopReason: 'end_turn' };
        },
        close() {
          signal.aborted = true;
          resolveClosed();
        },
      };
    },
  });
  try {
    for (const agentId of ['no-close-agent-1', 'no-close-agent-2']) {
      await noCloseRuntime.prepareAgent({
        agentId,
        provider: 'qwen',
        providerHomePath: noCloseHome,
        cwd: process.cwd(),
        projectWorkspace: process.cwd(),
        env: { ...process.env, QWEN_HOME: noCloseHome, FARMING_AGENT_ID: agentId },
      });
    }
    assert.strictEqual(noCloseChildren.length, 1, 'Sessions must share one Provider connection without session/close');
    await noCloseRuntime.prompt('no-close-agent-1', 'first prompt');
    await noCloseRuntime.prompt('no-close-agent-1', 'second prompt');
    assert.deepStrictEqual(noClosePrompts[0].prompt, [{ type: 'text', text: 'first prompt' }]);
    assert.deepStrictEqual(noClosePrompts[1].prompt, [{ type: 'text', text: 'second prompt' }]);
    assert.strictEqual(
      noCloseRuntime.getSession('no-close-agent-1').entries[0].content[0].text,
      'first prompt',
      'the Provider and transcript must receive the same unmodified user content',
    );
    await noCloseRuntime.unregisterAgentAndWait('no-close-agent-1');
    assert.strictEqual(
      noCloseChildren[0].exitCode,
      null,
      'releasing a local Session reference must keep the shared Provider connection alive',
    );
  } finally {
    await noCloseRuntime.dispose();
    fs.rmSync(noCloseHome, { recursive: true, force: true });
  }
  assert(
    noCloseChildren[0].exitCode !== null || noCloseChildren[0].signalCode !== null,
    'the Provider process must stop when the Project connection releases its final Session',
  );

  const crashHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-shared-crash-home-'));
  const crashChildren = [];
  let crashConnectionGeneration = 0;
  let crashPromptCalls = 0;
  let rejectUncertainPrompt;
  const crashRuntime = new AcpRuntime({
    spawn(command, args, options) {
      const child = spawn(command, args, options);
      crashChildren.push(child);
      return child;
    },
    resolveLaunch() {
      return {
        command: process.execPath,
        args: ['-e', "process.stdin.resume(); process.stdin.on('end', () => process.exit(0))"],
        version: 'shared-crash-test',
      };
    },
    async createConnection(handlers) {
      crashConnectionGeneration += 1;
      const generation = crashConnectionGeneration;
      const signal = { aborted: false };
      let resolveClosed;
      return {
        signal,
        closed: new Promise(resolve => {
          resolveClosed = resolve;
        }),
        async initialize() {
          return {
            protocolVersion: 1,
            agentCapabilities: {
              loadSession: true,
              sessionCapabilities: { close: {}, resume: {} },
            },
            agentInfo: { name: 'shared-crash-test', version: '1' },
          };
        },
        async newSession() {
          return { sessionId: `crash-session-${generation}-${crypto.randomUUID()}` };
        },
        async resumeSession({ sessionId }) {
          return { sessionId };
        },
        async loadSession({ sessionId }) {
          return { sessionId };
        },
        async closeSession() { return {}; },
        async prompt({ sessionId, prompt }) {
          crashPromptCalls += 1;
          if (String(prompt?.[0]?.text || '') === 'uncertain-crash') {
            return new Promise((_, reject) => {
              rejectUncertainPrompt = reject;
            });
          }
          await handlers.sessionUpdate({
            sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              messageId: `crash-answer-${crashPromptCalls}`,
              content: { type: 'text', text: String(prompt?.[0]?.text || '') },
            },
          });
          return { stopReason: 'end_turn' };
        },
        async cancel() { return {}; },
        close() {
          signal.aborted = true;
          resolveClosed();
        },
      };
    },
  });
  try {
    const crashAgents = ['crash-agent-a', 'crash-agent-b', 'crash-agent-c'];
    await Promise.all(crashAgents.map(agentId => crashRuntime.prepareAgent({
      agentId,
      provider: 'codex',
      providerHomeId: 'crash-shared',
      providerHomePath: crashHome,
      cwd: process.cwd(),
      env: { ...process.env, CODEX_HOME: crashHome, FARMING_AGENT_ID: agentId },
    })));
    assert.strictEqual(crashChildren.length, 1);
    const uncertainPrompt = crashRuntime.prompt('crash-agent-a', 'uncertain-crash');
    while (!rejectUncertainPrompt) await new Promise(resolve => setImmediate(resolve));
    const failedRuntimeProcess = crashRuntime.bindings.get('crash-agent-a').runtime;
    crashRuntime.handleRuntimeExit(failedRuntimeProcess, new Error('shared adapter crashed'));
    rejectUncertainPrompt(new Error('shared adapter transport closed'));
    await assert.rejects(uncertainPrompt, /transport closed/);
    for (const agentId of crashAgents) {
      assert.strictEqual(crashRuntime.getSession(agentId).state, 'error');
      assert.strictEqual(crashRuntime.getSession(agentId).stopReason, 'error');
    }
    assert.strictEqual(crashPromptCalls, 1, 'an uncertain Prompt must not be replayed after a shared runtime crash');

    const recoveredA = await crashRuntime.reconnectAgent('crash-agent-a');
    assert.strictEqual(recoveredA.reconnected, true);
    assert.strictEqual(crashChildren.length, 2, 'the first explicit reconnect should create one replacement runtime');
    assert.strictEqual(crashRuntime.getSession('crash-agent-b').state, 'error');
    await crashRuntime.prompt('crash-agent-a', 'explicit-after-crash');
    assert.strictEqual(crashPromptCalls, 2);
    const recoveredB = await crashRuntime.reconnectAgent('crash-agent-b');
    assert.strictEqual(recoveredB.reconnected, true);
    assert.strictEqual(crashChildren.length, 2, 'later reconnects in the same Home should join the replacement runtime');
    assert.strictEqual(crashRuntime.getSession('crash-agent-c').state, 'error');
  } finally {
    await crashRuntime.dispose();
    fs.rmSync(crashHome, { recursive: true, force: true });
  }

  const compatibleCodexLaunch = resolveAcpLaunch('codex', {
    runtimeEnv: {
      FARMING_NODE_BIN: '/opt/farming/node',
      FARMING_NODE_LD: '/opt/farming/lib/ld-2.28.so',
      FARMING_NODE_LIBRARY_PATH: '/opt/farming/lib',
    },
  });
  assert.strictEqual(compatibleCodexLaunch.command, '/opt/farming/lib/ld-2.28.so');
  assert.deepStrictEqual(compatibleCodexLaunch.args.slice(0, 3), [
    '--library-path',
    '/opt/farming/lib',
    '/opt/farming/node',
  ]);
  assert.match(compatibleCodexLaunch.args[3], /(?:dist\/acp\/codex-acp-2\.16\.1\.mjs|codex-acp\/dist\/index\.js)$/);
  const compatibleClaudeLaunch = resolveAcpLaunch('claude');
  assert.match(
    compatibleClaudeLaunch.args.at(-1),
    /(?:dist\/acp\/claude-agent-acp-0\.118\.1\.mjs|claude-agent-acp\/dist\/index\.js)$/,
  );
  const compatiblePiLaunch = resolveAcpLaunch('pi', piLaunchOptions);
  assert.match(compatiblePiLaunch.args[0], /dist\/acp\/pi-acp-0\.0\.36\.mjs$/);
  assert.deepStrictEqual(compatiblePiLaunch.args.slice(1, 3), ['--farming-pi-command', '/opt/bin/pi']);
  const originalProcessPkg = packagedProcess.pkg;
  try {
    packagedProcess.pkg = { entrypoint: 'backend/farming-app-cli.pkg.js' };
    const packagedCodexLaunch = resolveAcpLaunch('codex');
    assert.strictEqual(packagedCodexLaunch.command, process.execPath);
    assert.deepStrictEqual(packagedCodexLaunch.args, ['--farming-codex-acp']);
    const packagedClaudeLaunch = resolveAcpLaunch('claude');
    assert.strictEqual(packagedClaudeLaunch.command, process.execPath);
    assert.deepStrictEqual(packagedClaudeLaunch.args, ['--farming-claude-acp']);
    const packagedPiLaunch = resolveAcpLaunch('pi', piLaunchOptions);
    assert.strictEqual(packagedPiLaunch.command, process.execPath);
    assert.deepStrictEqual(packagedPiLaunch.args.slice(0, 3), [
      '--farming-pi-acp',
      '--farming-pi-command',
      '/opt/bin/pi',
    ]);
  } finally {
    if (originalProcessPkg === undefined) delete packagedProcess.pkg;
    else packagedProcess.pkg = originalProcessPkg;
  }
  assert.deepStrictEqual(resolveAcpLaunch('opencode', { cwd: '/tmp/demo', executable: '/bin/opencode' }), {
    command: '/bin/opencode',
    args: ['acp'],
    cwd: '/tmp/demo',
    version: 'native',
  });
  assert.deepStrictEqual(resolveAcpLaunch('qoder', { executable: '/bin/qodercli' }), {
    command: '/bin/qodercli',
    args: ['--acp'],
    version: 'native',
  });
  assert.deepStrictEqual(resolveAcpLaunch('qwen', { executable: '/bin/qwen' }), {
    command: '/bin/qwen',
    args: ['--acp'],
    version: 'native',
  });
  assert.deepStrictEqual(autoPermissionResponse({
    options: [{ optionId: 'yes', kind: 'allow_once' }],
  }, 'full'), { outcome: { outcome: 'selected', optionId: 'yes' } });
  const codexEnv = codexAcpEnvironment({
    env: { KEEP: 'yes', CODEX_CONFIG: '{"existing":true}' },
    approvalMode: 'full',
    executable: '/opt/codex/bin/codex',
    model: 'gpt-5.5',
    reasoningEffort: 'xhigh',
    serviceTier: 'priority',
    farmingSystemPrompt,
  });
  assert.strictEqual(codexEnv.KEEP, 'yes');
  assert.strictEqual(codexEnv.CODEX_PATH, '/opt/codex/bin/codex');
  assert.strictEqual(codexEnv.INITIAL_AGENT_MODE, 'agent-full-access');
  assert.deepStrictEqual(JSON.parse(codexEnv.CODEX_CONFIG), {
    existing: true,
    model: 'gpt-5.5',
    model_reasoning_effort: 'xhigh',
    service_tier: 'priority',
    developer_instructions: farmingSystemPrompt,
  });
  assert.strictEqual(codexAcpEnvironment({ env: {}, approvalMode: 'ask' }).INITIAL_AGENT_MODE, 'read-only');
  assert.deepStrictEqual(claudeAcpEnvironment({
    env: { KEEP: 'yes' },
    executable: '/opt/claude/bin/claude',
  }), {
    KEEP: 'yes',
    CLAUDE_CODE_EXECUTABLE: '/opt/claude/bin/claude',
  });
  assert.strictEqual(claudeAcpEnvironment({
    env: { CLAUDE_CODE_EXECUTABLE: '/custom/claude' },
    executable: '/opt/claude/bin/claude',
  }).CLAUDE_CODE_EXECUTABLE, '/opt/claude/bin/claude');
  assert.deepStrictEqual(acpSessionRequestOptions({
    additionalDirectories: ['../shared', '../shared', '/tmp/absolute'],
    mcpServers: [{ name: 'docs', command: '/bin/docs-mcp', args: ['--stdio'] }],
  }, '/tmp/project'), {
    cwd: '/tmp/project',
    additionalDirectories: ['/tmp/shared', '/tmp/absolute'],
    mcpServers: [{ name: 'docs', command: '/bin/docs-mcp', args: ['--stdio'] }],
  });
  assert.deepStrictEqual(acpSessionRequestOptions({
    provider: 'claude',
    farmingSystemPrompt,
    env: {
      FARMING_AGENT_ID: 'agent-session-env',
      FARMING_BROWSER_TOKEN: 'browser-session-token',
      UNRELATED_SECRET: 'must-not-cross-session-boundary',
    },
  }, '/tmp/project')._meta, {
    farming: {
      env: {
        FARMING_AGENT_ID: 'agent-session-env',
      },
    },
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append: farmingSystemPrompt,
    },
    claudeCode: {
      options: {
        env: {
          FARMING_AGENT_ID: 'agent-session-env',
        },
      },
    },
  });
  assert.deepStrictEqual(resolveAcpLaunch('qoder', {
    executable: '/bin/qodercli',
    farmingSystemPrompt,
  }), {
    command: '/bin/qodercli',
    args: ['--append-system-prompt', farmingSystemPrompt, '--acp'],
    version: 'native',
  });
  assert.deepStrictEqual(resolveAcpLaunch('qwen', {
    executable: '/bin/qwen',
    farmingSystemPrompt,
  }), {
    command: '/bin/qwen',
    args: ['--append-system-prompt', farmingSystemPrompt, '--acp'],
    version: 'native',
  });
  assert.deepStrictEqual(promptContentForCapabilities([
    { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png', path: '/tmp/screenshot.png' },
    { type: 'audio', data: 'YXVkaW8=', mimeType: 'audio/wav', path: '/tmp/note.wav' },
  ], { provider: 'codex', initializeResponse: { agentCapabilities: { promptCapabilities: { image: true } } } }), [
    { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png', path: '/tmp/screenshot.png' },
    { type: 'text', text: 'Attached audio: note.wav\n\nAudio path: /tmp/note.wav' },
  ]);

  const state = new AcpSessionState({ provider: 'codex', sessionId: 's1', cwd: '/tmp' });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'user_message_chunk', messageId: 'u1', content: { type: 'text', text: 'hello' },
  } });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'agent_message_chunk', messageId: 'a1', content: { type: 'text', text: 'one' },
  } });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'agent_message_chunk', messageId: 'a1', content: { type: 'text', text: ' two' },
  } });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Test', status: 'pending',
  } });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: 'ok',
  } });
  const reduced = state.snapshot();
  assert.strictEqual(Object.prototype.hasOwnProperty.call(reduced, 'updates'), false);
  assert.strictEqual(state.snapshot({}, { includeUpdates: true }).updates.length, 5);
  assert.strictEqual(reduced.version, 2);
  assert.strictEqual(reduced.entries.length, 3);
  assert.strictEqual(reduced.entries[1].content[0].text, 'one two');
  assert.strictEqual(reduced.entries[2].status, 'completed');
  for (const provider of ['codex', 'claude']) {
    const activityState = new AcpSessionState({ provider, sessionId: `${provider}-activity`, cwd: '/tmp' });
    activityState.apply({ sessionId: `${provider}-activity`, update: {
      sessionUpdate: 'tool_call', toolCallId: 'long-command', title: 'Run long command', status: 'in_progress',
    } }, { receivedAt: 1_725_000_000_000 });
    assert.strictEqual(
      activityState.snapshot().entries[0].lastActivityAt,
      1_725_000_000_000,
      `${provider} must use the provider-neutral Host receive time`,
    );
    const recoveredActivityState = AcpSessionState.fromCheckpoint(activityState.exportCheckpoint());
    assert.strictEqual(
      recoveredActivityState.snapshot().entries[0].lastActivityAt,
      1_725_000_000_000,
      `${provider} checkpoint recovery must preserve command activity time`,
    );
    activityState.apply({ sessionId: `${provider}-activity`, update: {
      sessionUpdate: 'tool_call_update', toolCallId: 'long-command', status: 'completed',
    } }, { receivedAt: 1_725_000_030_000 });
    assert.strictEqual(activityState.snapshot().entries[0].lastActivityAt, 1_725_000_030_000);
  }
  const replayActivityState = new AcpSessionState({ provider: 'codex', sessionId: 'replay-activity', cwd: '/tmp' });
  replayActivityState.apply({ sessionId: 'replay-activity', update: {
    sessionUpdate: 'tool_call', toolCallId: 'replayed-command', title: 'Old command', status: 'in_progress',
  } }, { receivedAt: null });
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(replayActivityState.snapshot().entries[0], 'lastActivityAt'),
    false,
    'history replay must not fabricate recent command activity',
  );
  const suggestionRevision = state.revision;
  assert.strictEqual(state.setPromptSuggestion({
    text: 'Run the focused regression tests',
    promptId: 's1########1',
  }), true);
  assert.deepStrictEqual(state.snapshot().promptSuggestion, {
    text: 'Run the focused regression tests',
    promptId: 's1########1',
  });
  assert.strictEqual(state.revision, suggestionRevision + 1);
  assert.strictEqual(state.setPromptSuggestion({
    text: 'Run the focused regression tests',
    promptId: 's1########1',
  }), false, 'duplicate suggestions must not advance the Session revision');
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(state.exportCheckpoint(), 'promptSuggestion'),
    false,
    'Composer suggestions must not persist into ACP checkpoints',
  );
  state.beginPrompt('question after suggestion');
  assert.strictEqual(state.snapshot().promptSuggestion, null, 'a new Prompt must clear the previous suggestion');
  state.completePrompt('end_turn');
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'usage_update', used: 53_000, size: 200_000, cost: { amount: 0.045, currency: 'USD' },
  } });
  assert.deepStrictEqual(state.snapshot().usage, {
    sessionUpdate: 'usage_update', used: 53_000, size: 200_000, cost: { amount: 0.045, currency: 'USD' },
  });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'plan',
    entries: [{ content: 'Finish', status: 'in_progress', priority: 'medium' }],
  } });
  assert.strictEqual(state.snapshot().entries.find(entry => entry.type === 'plan').plan.entries[0].content, 'Finish');
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'context_compaction', compactionId: 'compact-1', status: 'in_progress',
  } });
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'context_compaction_update', compactionId: 'compact-1', status: 'completed', summary: 'Kept parser findings',
  } });
  const explicitCompaction = state.snapshot().entries.find(entry => entry.id === 'compact-1');
  assert.strictEqual(explicitCompaction.status, 'completed');
  assert.strictEqual(explicitCompaction.summary, 'Kept parser findings');
  state.beginPrompt('limited');
  assert.strictEqual(state.plan, null, 'a new Prompt must not inherit the previous Turn plan');
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'plan',
    entries: [{ content: 'Finish current turn', status: 'in_progress', priority: 'medium' }],
  } });
  assert.strictEqual(state.plan.entries[0].content, 'Finish current turn');
  state.completePrompt('max_tokens');
  assert.strictEqual(state.plan, null, 'a completed Prompt must clear its active plan');
  const limitedPromptEntry = state.snapshot().entries.find(entry => entry.role === 'user' && entry.content?.[0]?.text === 'limited');
  assert.strictEqual(limitedPromptEntry.content[0].text, 'limited');
  assert(Number.isFinite(limitedPromptEntry.turnStartedAt));
  assert(Number.isFinite(limitedPromptEntry.turnCompletedAt));
  assert(Number.isFinite(limitedPromptEntry.turnDurationMs));
  const fullSlice = state.transcriptSlice({ maxTurns: 1 });
  assert.strictEqual(fullSlice.delta, false);
  assert.strictEqual(fullSlice.entries[0].role, 'user');
  const beforeDeltaRevision = fullSlice.revision;
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'agent_message_chunk', messageId: 'delta-answer', content: { type: 'text', text: 'delta' },
  } });
  const deltaSlice = state.transcriptSlice({ maxTurns: 1, sinceRevision: beforeDeltaRevision });
  assert.strictEqual(deltaSlice.delta, true);
  assert.strictEqual(deltaSlice.entries[0].role, 'user');
  assert.strictEqual(deltaSlice.entries.at(-1).content[0].text, 'delta');
  assert.deepStrictEqual(
    state.transcriptSlice({ sinceRevision: deltaSlice.revision }).entries,
    [],
  );
  const steeredDeltaState = new AcpSessionState({ provider: 'codex', sessionId: 'steered-delta', cwd: '/tmp' });
  steeredDeltaState.apply({ sessionId: 'steered-delta', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'steered-root',
    content: { type: 'text', text: 'Start broadly' },
  } });
  steeredDeltaState.apply({ sessionId: 'steered-delta', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'steered-progress',
    content: { type: 'text', text: 'Inspecting broadly' },
  } });
  const beforeSteerRevision = steeredDeltaState.transcriptSlice().revision;
  steeredDeltaState.apply({ sessionId: 'steered-delta', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'steered-follow-up',
    content: { type: 'text', text: 'Focus on metadata too' },
    _meta: { codex: { steer: true, turnId: 'turn-1' } },
  } });
  steeredDeltaState.apply({ sessionId: 'steered-delta', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'steered-answer',
    content: { type: 'text', text: 'Following both requirements completely' },
  } });
  const steeredDeltaSlice = steeredDeltaState.transcriptSlice({
    maxTurns: 1,
    sinceRevision: beforeSteerRevision,
  });
  assert.strictEqual(
    steeredDeltaSlice.entries[0].id,
    'steered-root',
    'a steer delta must rewind to the owning root user message',
  );
  assert.deepStrictEqual(
    steeredDeltaSlice.entries
      .filter(entry => entry.type === 'message')
      .map(entry => entry.content[0].text),
    [
      'Start broadly',
      'Inspecting broadly',
      'Focus on metadata too',
      'Following both requirements completely',
    ],
    'a steer delta must retain the complete active turn text',
  );
  assert.strictEqual(
    steeredDeltaState.transcriptSlice({ maxTurns: 1 }).entries[0].id,
    'steered-root',
    'a steer message must not consume the full-transcript turn limit',
  );
  const optimisticPromptState = new AcpSessionState({
    provider: 'codex', sessionId: 'optimistic-prompt-steer', cwd: '/tmp',
  });
  optimisticPromptState.beginPrompt('Root prompt');
  optimisticPromptState.apply({ sessionId: 'optimistic-prompt-steer', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'provider-steer',
    content: { type: 'text', text: 'Steering follow-up' },
    _meta: { codex: { steer: true, turnId: 'provider-turn' } },
  } });
  assert.deepStrictEqual(
    optimisticPromptState.entries.map(entry => ({
      text: (entry.content || []).map(content => content.text || '').join(''),
      steer: entry._meta?.codex?.steer === true,
    })),
    [
      { text: 'Root prompt', steer: false },
      { text: 'Steering follow-up', steer: true },
    ],
    'a provider Steer echo must never merge into the optimistic root Prompt',
  );
  const acceptedSteerInsertionIndex = steeredDeltaState.entries.length;
  assert.strictEqual(steeredDeltaState.recordAcceptedSteer(
    [{ type: 'text', text: 'Accepted without provider echo' }],
    {
      messageId: 'accepted-local-steer',
      turnId: 'turn-1',
      insertionIndex: acceptedSteerInsertionIndex,
    },
  ), true);
  assert(Number.isFinite(
    steeredDeltaState.entries.find(entry => entry.messageId === 'accepted-local-steer').createdAt,
  ));
  assert.strictEqual(
    steeredDeltaState.entries.find(entry => entry.messageId === 'accepted-local-steer')._meta?.farming?.steer,
    true,
    'accepted steering must use provider-neutral Farming metadata',
  );
  steeredDeltaState.apply({ sessionId: 'steered-delta', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'accepted-local-steer',
    content: { type: 'text', text: 'Accepted without provider echo' },
    _meta: { codex: { steer: true, turnId: 'turn-1' } },
  } });
  assert.strictEqual(
    steeredDeltaState.entries.filter(entry => entry.messageId === 'accepted-local-steer').length,
    1,
    'a delayed provider echo must reconcile with the accepted local steer by message id',
  );
  const replacementState = new AcpSessionState({
    provider: 'codex', sessionId: 's1', cwd: '/tmp', revisionBase: 12, resetBeforeRevision: 12,
  });
  replacementState.apply({ sessionId: 's1', update: {
    sessionUpdate: 'user_message_chunk', messageId: 'replacement-user', content: { type: 'text', text: 'replacement' },
  } });
  const replacementSlice = replacementState.transcriptSlice({ sinceRevision: 12 });
  assert.strictEqual(replacementSlice.delta, false);
  assert.strictEqual(replacementSlice.entries[0].content[0].text, 'replacement');
  state.apply({ sessionId: 's1', update: {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'large-log-entry',
    status: 'completed',
    rawOutput: 'x'.repeat(40 * 1024),
  } });
  assert.strictEqual(state.snapshot({}, { includeUpdates: true }).updates.at(-1).update.truncated, true);
  const sanitizedState = new AcpSessionState({ provider: 'codex', sessionId: 's2', cwd: '/tmp' });
  sanitizedState.apply({ sessionId: 's2', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'u2',
    content: { type: 'text', text: '<environment_context>secret</environment_context>\nvisible' },
  } });
  assert.strictEqual(sanitizedState.snapshot().entries[0].content[0].text, 'visible');
  assert.strictEqual(sanitizedState.snapshot().entries[0].internal, false);
  sanitizedState.apply({ sessionId: 's2', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'a2',
    content: {
      type: 'text',
      text: 'answer\n\n<oai-mem-citation>\n<citation_entries>MEMORY.md:1-2</citation_entries>\n<rollout_ids>thread-id</rollout_ids>\n</oai-mem-citation>',
    },
  } });
  assert.strictEqual(sanitizedState.snapshot().entries[1].content[0].text, 'answer');
  const entryScopedContextState = new AcpSessionState({
    provider: 'codex', sessionId: 'entry-scoped-context', cwd: '/tmp',
  });
  entryScopedContextState.apply({ sessionId: 'entry-scoped-context', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'visible-question',
    content: { type: 'text', text: 'visible question' },
  } });
  entryScopedContextState.apply({ sessionId: 'entry-scoped-context', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'private-agent-context',
    content: {
      type: 'text',
      text: '<farming-agent-context>private routing state</farming-agent-context>',
    },
    _meta: { codex: { steer: true, turnId: 'provider-turn' } },
  } });
  entryScopedContextState.apply({ sessionId: 'entry-scoped-context', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'visible-answer',
    content: { type: 'text', text: 'visible answer' },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  const entryScopedContextEntries = entryScopedContextState.transcriptSlice({ maxTurns: 1 }).entries;
  assert.deepStrictEqual(
    entryScopedContextEntries.map(entry => ({
      role: entry.role || '',
      internal: entry.internal === true,
      scope: entry.internalScope || '',
      text: (entry.content || []).map(content => content.text || '').join(''),
    })),
    [
      { role: 'user', internal: false, scope: '', text: 'visible question' },
      { role: 'user', internal: true, scope: 'entry', text: '' },
      { role: 'assistant', internal: false, scope: '', text: 'visible answer' },
    ],
    'private Session context must hide only its own entry without changing the visible Turn',
  );
  assert.strictEqual(entryScopedContextState.isInternalEntry(entryScopedContextState.entries[1]), true);
  assert.strictEqual(entryScopedContextState.isInternalEntry(entryScopedContextState.entries[2]), false);
  const historyImageData = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  const historyImageState = new AcpSessionState({ provider: 'codex', sessionId: 'history-image', cwd: '/tmp' });
  historyImageState.apply({ sessionId: 'history-image', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'history-image-user',
    content: {
      type: 'text',
      text: '# Files mentioned by the user:\n\n## screen.png: /tmp/screen.png\n\n## My request for Codex:\n请检查截图',
    },
  } });
  historyImageState.apply({ sessionId: 'history-image', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'history-image-user',
    content: { type: 'image', mimeType: 'image/png', data: historyImageData },
  } });
  const historyImageEntry = historyImageState.snapshot().entries[0];
  assert.strictEqual(historyImageEntry.content[0].text, '请检查截图');
  assert.deepStrictEqual(historyImageEntry.content[1], {
    type: 'image', mimeType: 'image/png', data: historyImageData,
  });
  historyImageState.apply({ sessionId: 'history-image', update: {
    sessionUpdate: 'user_message_chunk',
    content: {
      type: 'text',
      text: `[@image](data:image/png;base64,${historyImageData})`,
    },
  } });
  assert.strictEqual(
    historyImageState.snapshot().entries.length,
    1,
    'Codex history must not duplicate a native image as a base64 Markdown user message',
  );
  historyImageState.apply({ sessionId: 'history-image', update: {
    sessionUpdate: 'user_message_chunk',
    content: {
      type: 'text',
      text: `[@image](data:image/png;base64,${historyImageData})`,
    },
    _meta: { codex: { steer: true, turnId: 'history-image-turn' } },
  } });
  assert.strictEqual(
    historyImageState.snapshot().entries.length,
    2,
    'an explicit image-only Steer must remain a distinct user mutation',
  );
  const phasedState = new AcpSessionState({ provider: 'codex', sessionId: 'phased', cwd: '/tmp' });
  phasedState.apply({ sessionId: 'phased', update: {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'working' },
    _meta: { codex: { phase: 'commentary' } },
  } });
  phasedState.apply({ sessionId: 'phased', update: {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'final answer' },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  const phasedEntries = phasedState.snapshot().entries;
  assert.strictEqual(phasedEntries.length, 2, 'phase boundaries must not merge when history chunks omit message ids');
  assert.strictEqual(phasedEntries[0]._meta.codex.phase, 'commentary');
  assert.strictEqual(phasedEntries[1]._meta.codex.phase, 'final_answer');
  const mirroredFinalState = new AcpSessionState({ provider: 'codex', sessionId: 'mirrored-final', cwd: '/tmp' });
  mirroredFinalState.apply({ sessionId: 'mirrored-final', update: {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'Visible final answer.' },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  mirroredFinalState.apply({ sessionId: 'mirrored-final', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'app-server-final',
    content: { type: 'text', text: [
      'Visible final answer.',
      '<oai-mem-citation>',
      '<citation_entries>MEMORY.md:1-2|note=[source]</citation_entries>',
      '<rollout_ids></rollout_ids>',
      '</oai-mem-citation>',
    ].join('\n') },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  const mirroredFinalEntries = mirroredFinalState.snapshot().entries;
  assert.strictEqual(mirroredFinalEntries.length, 1);
  assert.strictEqual(
    mirroredFinalEntries[0].content.map(item => item.text || '').join(''),
    'Visible final answer.',
    'App Server and JSONL fallback mirrors should not repeat the same sanitized final answer'
  );
  const handoffCompactionState = new AcpSessionState({ provider: 'codex', sessionId: 'handoff-compaction', cwd: '/tmp' });
  handoffCompactionState.apply({ sessionId: 'handoff-compaction', update: {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: '## Handoff Summary: Internal replay state\n\n### Suggested next steps\nDo not render this as an answer.' },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  const handoffEntries = handoffCompactionState.snapshot().entries;
  assert.strictEqual(handoffEntries.length, 1);
  assert.strictEqual(handoffEntries[0].type, 'compaction');
  assert.strictEqual(handoffEntries[0].summary, '');
  const headingHandoffCompactionState = new AcpSessionState({ provider: 'codex', sessionId: 'heading-handoff-compaction', cwd: '/tmp' });
  headingHandoffCompactionState.apply({ sessionId: 'heading-handoff-compaction', update: {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: '## Handoff Summary\n\n### Goal / User Intent\nDo not render this as an answer.' },
    _meta: { codex: { phase: 'final_answer' } },
  } });
  const headingHandoffEntries = headingHandoffCompactionState.snapshot().entries;
  assert.strictEqual(headingHandoffEntries.length, 1);
  assert.strictEqual(headingHandoffEntries[0].type, 'compaction');
  assert.strictEqual(headingHandoffEntries[0].summary, '');
  const heartbeatState = new AcpSessionState({ provider: 'codex', sessionId: 's3', cwd: '/tmp' });
  heartbeatState.apply({ sessionId: 's3', update: {
    sessionUpdate: 'user_message_chunk',
    messageId: 'heartbeat-user',
    content: { type: 'text', text: '<heartbeat><automation_id>ci-watch</automation_id></heartbeat>' },
  } });
  heartbeatState.apply({ sessionId: 's3', update: {
    sessionUpdate: 'tool_call', toolCallId: 'heartbeat-tool', title: 'Check CI', status: 'completed',
  } });
  const heartbeatSnapshot = heartbeatState.snapshot();
  assert.strictEqual(heartbeatSnapshot.entries[0].internal, true);
  assert.strictEqual(heartbeatSnapshot.entries[0].content[0].text, '');
  assert.strictEqual(heartbeatSnapshot.entries[1].internal, true);
  const structuredState = new AcpSessionState({ provider: 'codex', sessionId: 's4', cwd: '/tmp' });
  structuredState.apply({ sessionId: 's4', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'compaction-1',
    content: { type: 'text', text: '*Context compacted to fit the model\'s context window.*' },
  } });
  structuredState.apply({ sessionId: 's4', update: {
    sessionUpdate: 'tool_call',
    toolCallId: 'subagent-1',
    title: 'Delegate review',
    status: 'completed',
    _meta: { subagent_session_info: { session_id: 'child-session', message_start_index: 1 } },
  } });
  assert.strictEqual(structuredState.snapshot().entries[0].type, 'compaction');
  assert.strictEqual(structuredState.snapshot().entries[1]._meta.subagent_session_info.session_id, 'child-session');
  const toolCompactionState = new AcpSessionState({
    provider: 'codex', sessionId: 'tool-compaction', cwd: '/tmp',
  });
  toolCompactionState.apply({ sessionId: 'tool-compaction', update: {
    sessionUpdate: 'tool_call',
    toolCallId: 'compaction-tool',
    title: 'Context compacting',
    status: 'in_progress',
    _meta: { contextCompaction: true },
  } });
  toolCompactionState.apply({ sessionId: 'tool-compaction', update: {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'compaction-notice',
    content: { type: 'text', text: "*Context compacted to fit the model's context window.*" },
  } });
  const completedToolCompactionEntries = toolCompactionState.snapshot().entries;
  assert.strictEqual(completedToolCompactionEntries.length, 1);
  assert.strictEqual(completedToolCompactionEntries[0].type, 'tool');
  assert.strictEqual(completedToolCompactionEntries[0].status, 'completed');
  assert.strictEqual(completedToolCompactionEntries[0].title, 'Context compacted');
  const promptCompletedCompactionState = new AcpSessionState({
    provider: 'codex', sessionId: 'prompt-completed-compaction', cwd: '/tmp',
  });
  promptCompletedCompactionState.apply({ sessionId: 'prompt-completed-compaction', update: {
    sessionUpdate: 'tool_call',
    toolCallId: 'dangling-compaction-tool',
    title: 'Context compacting',
    status: 'in_progress',
    _meta: { contextCompaction: true },
  } });
  promptCompletedCompactionState.completePrompt();
  assert.strictEqual(promptCompletedCompactionState.snapshot().entries[0].status, 'completed');

  const visualizationWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-visualization-'));
  try {
    const visualizationSessionId = '019fc4eb-9000-7000-8000-000000000001';
    const codexHome = path.join(visualizationWorkspace, 'codex-home');
    const visualizationDirectory = path.join(codexHome, 'visualizations', '2026', '08', '03', visualizationSessionId);
    fs.mkdirSync(visualizationDirectory, { recursive: true });
    fs.writeFileSync(path.join(visualizationDirectory, 'chart.html'), '<div>chart</div>');
    const normalizedVisualization = await normalizeCodexHostMessageUpdate({
      provider: 'codex', cwd: visualizationWorkspace, env: { CODEX_HOME: codexHome },
      sessionId: visualizationSessionId,
      sessionRequestOptions: { additionalDirectories: [], cwd: visualizationWorkspace, mcpServers: [] },
    }, {
      sessionId: visualizationSessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'visualization-answer',
        content: { type: 'text', text: 'Result\n\n::codex-inline-vis{file="chart.html"}' },
        _meta: { codex: { phase: 'final_answer' } },
      },
    });
    assert.strictEqual(normalizedVisualization.length, 2);
    assert.strictEqual(normalizedVisualization[0].update.content.text, 'Result');
    assert.strictEqual(normalizedVisualization[1].update.content.type, 'resource_link');
    assert.strictEqual(normalizedVisualization[1].update.content.mimeType, 'text/html');
    assert.deepStrictEqual(normalizedVisualization[1].update.content._meta.farming, {
      presentation: 'inline-visualization', source: 'codex-host-directive', version: 1,
      mode: undefined, resourceRoot: undefined, requestedPath: path.join(visualizationDirectory, 'chart.html'),
    });
    assert.match(normalizedVisualization[1].update.content.uri, /^file:\/\//);
    assert(normalizedVisualization[1].update.content.uri.endsWith('/chart.html'));

    const dotDotNameVisualizationDirectory = path.join(
      codexHome,
      'visualizations',
      '..foo',
      '08',
      '03',
      visualizationSessionId,
    );
    fs.mkdirSync(dotDotNameVisualizationDirectory, { recursive: true });
    fs.writeFileSync(path.join(dotDotNameVisualizationDirectory, 'legal.html'), '<div>legal</div>');
    const dotDotNameVisualization = await normalizeCodexHostMessageUpdate({
      provider: 'codex', cwd: visualizationWorkspace, env: { CODEX_HOME: codexHome },
      sessionId: visualizationSessionId,
      sessionRequestOptions: {
        additionalDirectories: [dotDotNameVisualizationDirectory],
        cwd: visualizationWorkspace,
        mcpServers: [],
      },
    }, {
      sessionId: visualizationSessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'dot-dot-name-visualization',
        content: { type: 'text', text: '::codex-inline-vis{file="legal.html"}' },
      },
    });
    assert.strictEqual(dotDotNameVisualization.length, 1);
    assert.strictEqual(dotDotNameVisualization[0].update.content.type, 'resource_link');
    assert(dotDotNameVisualization[0].update.content.uri.endsWith('/legal.html'));

    const codeBlockVisualization = await normalizeCodexHostMessageUpdate({
      provider: 'codex', cwd: visualizationWorkspace, env: { CODEX_HOME: codexHome },
      sessionId: visualizationSessionId,
      sessionRequestOptions: { additionalDirectories: [], cwd: visualizationWorkspace, mcpServers: [] },
    }, {
      sessionId: visualizationSessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'literal-directive',
        content: { type: 'text', text: '```text\n::codex-inline-vis{file="chart.html"}\n```' },
      },
    });
    assert.strictEqual(codeBlockVisualization.length, 1);
    assert.match(codeBlockVisualization[0].update.content.text, /::codex-inline-vis/);

    const streamingBinding = {
      provider: 'codex', cwd: visualizationWorkspace, env: { CODEX_HOME: codexHome },
      sessionId: visualizationSessionId,
      sessionRequestOptions: { additionalDirectories: [], cwd: visualizationWorkspace, mcpServers: [] },
      codexInlineVisualizationStreams: new Map(),
    };
    const partialDirective = await normalizeCodexHostMessageUpdate(streamingBinding, {
      sessionId: visualizationSessionId,
      update: {
        sessionUpdate: 'agent_message_chunk', messageId: 'streamed-directive',
        content: { type: 'text', text: 'Before\n::codex-inline-vis{file="cha' },
      },
    });
    assert.strictEqual(partialDirective.length, 1);
    assert.strictEqual(partialDirective[0].update.content.text, 'Before\n');
    const completedDirective = await normalizeCodexHostMessageUpdate(streamingBinding, {
      sessionId: visualizationSessionId,
      update: {
        sessionUpdate: 'agent_message_chunk', messageId: 'streamed-directive',
        content: { type: 'text', text: 'rt.html"}' },
      },
    });
    assert.strictEqual(completedDirective.length, 1);
    assert.strictEqual(completedDirective[0].update.content.type, 'resource_link');

    const streamedCodeBinding = { ...streamingBinding, codexInlineVisualizationStreams: new Map() };
    const streamedCodeUpdates = [];
    for (const text of ['```te', 'xt\n::codex-inline-vis{file="chart.html"}', '\n```']) {
      streamedCodeUpdates.push(...await normalizeCodexHostMessageUpdate(streamedCodeBinding, {
        sessionId: visualizationSessionId,
        update: {
          sessionUpdate: 'agent_message_chunk', messageId: 'streamed-code',
          content: { type: 'text', text },
        },
      }));
    }
    assert.strictEqual(streamedCodeUpdates.some(item => item.update.content.type === 'resource_link'), false);
    assert.match(streamedCodeUpdates.map(item => item.update.content.text || '').join(''), /::codex-inline-vis/);
  } finally {
    fs.rmSync(visualizationWorkspace, { recursive: true, force: true });
  }

  const fixture = path.join(__dirname, 'fixtures', 'fake-acp-agent.mts');
  const testProviderHomesRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-runtime-homes-'));
  const spawnedAdapters = [];
  const runtime = new AcpRuntime({
    spawn(command, args, options) {
      const child = spawn(command, args, options);
      spawnedAdapters.push(child);
      return child;
    },
    resolveLaunch() {
      return { command: process.execPath, args: ['--import', require.resolve('tsx'), fixture], version: 'test' };
    },
  });
  const prepareRuntimeAgent = runtime.prepareAgent.bind(runtime);
  let testProviderHomeSequence = 0;
  runtime.prepareAgent = options => prepareRuntimeAgent({
    ...options,
    providerHomePath: options.providerHomePath || path.join(
      testProviderHomesRoot,
      `${options.agentId}-${testProviderHomeSequence += 1}`,
    ),
  });
  try {
    const emittedSessions = [];
    runtime.on('session', event => emittedSessions.push(event));
    const preparing = runtime.prepareAgent({
      agentId: 'agent-acp-new',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
      serviceTier: 'priority',
    });
    const connectingSession = runtime.getSession('agent-acp-new');
    assert.strictEqual(connectingSession.state, 'connecting');
    assert.deepStrictEqual(connectingSession.entries, []);
    const prepared = await preparing;
    assert.strictEqual(prepared.sessionId, 'acp-new-session');
    assert.strictEqual(prepared.historyMode, 'new');

    const qwenPrepared = await runtime.prepareAgent({
      agentId: 'agent-acp-qwen-suggestion',
      provider: 'qwen',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const qwenBinding = runtime.bindings.get('agent-acp-qwen-suggestion');
    const qwenHandlers = runtime.clientHandlers(qwenBinding);
    const beforeSuggestionRevision = runtime.getSession('agent-acp-qwen-suggestion').revision;
    qwenHandlers.extNotification('qwen/notify/session/prompt-suggestion', {
      v: 1,
      sessionId: qwenPrepared.sessionId,
      suggestion: 'Inspect the generated tests',
      promptId: `${qwenPrepared.sessionId}########1`,
    });
    assert.deepStrictEqual(
      runtime.getSession('agent-acp-qwen-suggestion').promptSuggestion,
      {
        text: 'Inspect the generated tests',
        promptId: `${qwenPrepared.sessionId}########1`,
      },
      'Qwen extension notifications should populate provider-neutral Composer state',
    );
    assert.strictEqual(
      runtime.getSession('agent-acp-qwen-suggestion').revision,
      beforeSuggestionRevision + 1,
    );
    qwenHandlers.extNotification('qwen/notify/session/prompt-suggestion', {
      v: 1,
      sessionId: 'different-session',
      suggestion: 'Must be ignored',
      promptId: 'different-session########1',
    });
    assert.strictEqual(
      runtime.getSession('agent-acp-qwen-suggestion').promptSuggestion.text,
      'Inspect the generated tests',
      'suggestions from another Session must not replace the current Composer state',
    );
    runtime.clientHandlers(runtime.bindings.get('agent-acp-new')).extNotification(
      'qwen/notify/session/prompt-suggestion',
      {
        v: 1,
        sessionId: prepared.sessionId,
        suggestion: 'Must not cross provider boundaries',
        promptId: `${prepared.sessionId}########1`,
      },
    );
    assert.strictEqual(
      runtime.getSession('agent-acp-new').promptSuggestion,
      null,
      'non-Qwen ACP Sessions must ignore the Qwen extension',
    );

    const spawnedAdapterCountBeforeMissingForkCheckpoint = spawnedAdapters.length;
    await assert.rejects(
      runtime.prepareAgent({
        agentId: 'agent-acp-owned-fork-without-checkpoint',
        provider: 'claude',
        cwd: process.cwd(),
        env: process.env,
        approvalMode: 'full',
        forkSourceSessionId: 'existing-session',
      }),
      /requires an exact source checkpoint/,
      'an owned fork must fail closed when the fenced source transcript is unavailable',
    );
    assert.strictEqual(
      spawnedAdapters.length,
      spawnedAdapterCountBeforeMissingForkCheckpoint,
      'an invalid owned fork must be rejected before spawning an adapter process',
    );
    const exactForkSource = new AcpSessionState({
      provider: 'claude',
      sessionId: 'existing-session',
      cwd: process.cwd(),
    });
    exactForkSource.beginPrompt('exact fork source question');
    exactForkSource.apply({
      sessionId: 'existing-session',
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'exact-fork-answer',
        content: { type: 'text', text: 'exact fork source answer' },
      },
    });
    exactForkSource.completePrompt();
    exactForkSource.availableCommands = [{ name: 'source-only', description: 'Source command' }];
    const exactForkSubagent = new AcpSessionState({
      provider: 'claude',
      sessionId: 'exact-fork-subagent',
      cwd: process.cwd(),
    });
    exactForkSubagent.apply({
      sessionId: 'exact-fork-subagent',
      update: {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'exact-fork-subagent-answer',
        content: { type: 'text', text: 'exact fork subagent answer' },
      },
    });
    const exactForkCheckpoint = {
      version: 2,
      complete: false,
      sessionState: exactForkSource.exportCheckpoint(),
      subagentStates: [{
        sessionId: 'exact-fork-subagent',
        state: exactForkSubagent.exportCheckpoint(),
      }],
      patchDecisions: [['exact-fork-tool\nREADME.md', 'kept']],
      providerProof: { token: 'source-only-proof' },
    };
    const liveForkSource = await runtime.prepareAgent({
      agentId: 'agent-acp-owned-fork-source',
      provider: 'claude',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
      sessionId: 'existing-session',
    });
    assert.strictEqual(liveForkSource.sessionId, 'existing-session');
    let announcedOwnedForkSessionId = '';
    const ownedFork = await runtime.prepareAgent({
      agentId: 'agent-acp-owned-fork',
      provider: 'claude',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
      forkSourceSessionId: 'existing-session',
      forkSourceCheckpoint: exactForkCheckpoint,
      onForkSessionCreated: sessionId => {
        announcedOwnedForkSessionId = sessionId;
      },
    });
    assert.strictEqual(ownedFork.sessionId, 'acp-fork-session');
    assert.strictEqual(announcedOwnedForkSessionId, 'acp-fork-session');
    assert.strictEqual(ownedFork.historyMode, 'fork');
    assert.strictEqual(
      runtime.getSession('agent-acp-owned-fork-source').sessionId,
      'existing-session',
      'an isolated target-process fork must not displace the live source Agent',
    );
    const ownedForkSession = runtime.getSession('agent-acp-owned-fork');
    const ownedForkBinding = runtime.bindings.get('agent-acp-owned-fork');
    assert.strictEqual(ownedForkSession.sessionId, 'acp-fork-session');
    assert.strictEqual(ownedForkBinding.restartOptions.forkSourceSessionId, undefined);
    assert.strictEqual(ownedForkBinding.restartOptions.forkSourceCheckpoint, undefined);
    assert.strictEqual(ownedForkBinding.restartOptions.onForkSessionCreated, undefined);
    assert.strictEqual(ownedForkBinding.checkpointProof, null);
    assert.strictEqual(ownedForkSession.availableCommands.length, 0);
    assert.strictEqual(
      runtime.getSubagentTranscriptSession('agent-acp-owned-fork', 'exact-fork-subagent').entries[0].content[0].text,
      'exact fork subagent answer',
    );
    assert.strictEqual(
      runtime.getPatchDecision('agent-acp-owned-fork', 'exact-fork-tool', 'README.md'),
      'kept',
    );
    assert(
      ownedForkSession.entries.some(entry => (
        entry.role === 'assistant'
        && entry.content?.some(content => content.text === 'exact fork source answer')
      )),
      'an owned fork must expose the exact revision-fenced source transcript',
    );
    assert.strictEqual(
      ownedForkSession.entries.some(entry => (
        entry.content?.some(content => content.text === 'historical answer')
      )),
      false,
      'provider replay lag must not replace the exact fork source transcript',
    );
    const ownedForkPrompt = await runtime.prompt('agent-acp-owned-fork', 'continue owned fork');
    assert.strictEqual(ownedForkPrompt.sessionId, 'acp-fork-session');
    const bindingCountBeforeIdentity = runtime.bindings.size;
    const identity = await runtime.createSessionIdentity({
      provider: 'opencode',
      cwd: process.cwd(),
      env: {},
      approvalMode: 'full',
    });
    assert.strictEqual(identity.sessionId, 'acp-new-session');
    assert.strictEqual(identity.historyMode, 'new');
    assert.deepStrictEqual(identity.sessionRequestOptions, {
      cwd: process.cwd(),
      additionalDirectories: [],
      mcpServers: [],
    });
    const identityAdapter = spawnedAdapters.at(-1);
    assert(
      identityAdapter.exitCode !== null || identityAdapter.signalCode !== null,
      'one-shot identity creation must await adapter process exit',
    );
    if (process.platform !== 'win32') {
      assert.throws(
        () => process.kill(-identityAdapter.pid, 0),
        error => error?.code === 'ESRCH',
        'one-shot identity creation must leave no process in its owned process group',
      );
    }
    assert.strictEqual(
      runtime.bindings.size,
      bindingCountBeforeIdentity,
      'one-shot session identity creation must not retain an ACP binding',
    );
    const cleanupFailureRollbacks = [];
    const cleanupFailureRuntime = new AcpRuntime({
      resolveLaunch() {
        return { command: process.execPath, args: ['--import', require.resolve('tsx'), fixture], version: 'test' };
      },
      async deleteProviderSessionIdentity(identity) {
        cleanupFailureRollbacks.push(identity);
      },
    });
    const cleanupFailureUnregister = cleanupFailureRuntime.unregisterAgentAndWait.bind(cleanupFailureRuntime);
    cleanupFailureRuntime.unregisterAgentAndWait = async agentId => {
      await cleanupFailureUnregister(agentId);
      throw new Error('simulated process-tree cleanup proof failure');
    };
    let cleanupFailureError = null;
    await assert.rejects(
      cleanupFailureRuntime.createSessionIdentity({
        provider: 'opencode',
        cwd: process.cwd(),
        env: {},
        approvalMode: 'full',
      }),
      error => {
        cleanupFailureError = error;
        return /simulated process-tree cleanup proof failure/.test(error.message);
      },
    );
    assert.strictEqual(
      cleanupFailureRollbacks.length,
      0,
      'a process cleanup proof failure must retain rather than delete the provider identity',
    );
    assert.strictEqual(
      cleanupFailureError.providerSessionIdentity?.producerStopped,
      false,
      'the retained identity must record that producer shutdown was not proven',
    );
    await cleanupFailureRuntime.dispose();
    assert.strictEqual(
      runtime.getSession('agent-acp-new').configOptions.find(option => option.id === 'fast-mode')?.currentValue,
      true,
      'the selected Fast launch profile should be applied through the negotiated ACP boolean option'
    );
    await runtime.prepareAgent({
      agentId: 'agent-acp-prompt-admission',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const admittedPrompt = runtime.prompt('agent-acp-prompt-admission', 'first admitted prompt');
    await assert.rejects(
      runtime.prompt('agent-acp-prompt-admission', 'concurrent prompt'),
      /not ready/,
      'ACP must reserve prompt admission before its first asynchronous checkpoint operation',
    );
    assert.strictEqual((await admittedPrompt).stopReason, 'end_turn');
    await runtime.prepareAgent({
      agentId: 'agent-acp-close-race',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const closeRaceBinding = runtime.bindings.get('agent-acp-close-race');
    let releaseClose;
    closeRaceBinding.connection.closeSession = () => new Promise(resolve => {
      releaseClose = resolve;
    });
    const closing = runtime.closeSession('agent-acp-close-race');
    await assert.rejects(
      runtime.prompt('agent-acp-close-race', 'must not race session close'),
      /not ready/,
      'a prompt must not enter while session close is in flight',
    );
    releaseClose({});
    assert.deepStrictEqual(await closing, { closed: true, sessionId: closeRaceBinding.sessionId });
    assert.strictEqual(runtime.getSession('agent-acp-close-race').state, 'closed');
    await assert.rejects(
      runtime.prompt('agent-acp-close-race', 'must not reopen a closed session'),
      /not ready/,
    );
    await assert.rejects(
      runtime.authenticate('agent-acp-close-race', 'fake-login'),
      /session is closed/,
    );
    assert.deepStrictEqual(await runtime.requestPermission(closeRaceBinding, {
      sessionId: closeRaceBinding.sessionId,
      toolCall: { toolCallId: 'late-closed-tool', title: 'Late closed request' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
    }), { outcome: { outcome: 'cancelled' } });

    await runtime.prepareAgent({
      agentId: 'agent-acp-close-during-prompt',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const activePrompt = runtime.prompt('agent-acp-close-during-prompt', 'mobile interrupt').then(
      value => ({ value, error: null }),
      error => ({ value: null, error }),
    );
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const promptRegistered = runtime.getSession('agent-acp-close-during-prompt').entries.some(entry => (
        entry.content?.some(content => content.text === 'Mobile interrupt waiting.')
      ));
      if (promptRegistered) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert(
      runtime.getSession('agent-acp-close-during-prompt').entries.some(entry => (
        entry.content?.some(content => content.text === 'Mobile interrupt waiting.')
      )),
      'the fake Provider must register the active prompt before cancellation semantics are tested',
    );
    await assert.rejects(
      runtime.closeSession('agent-acp-close-during-prompt'),
      /not ready/,
      'session close must not race an active prompt',
    );
    let promptRaceAuthenticationCalls = 0;
    const closeDuringPromptAuthenticate = runtime.bindings
      .get('agent-acp-close-during-prompt').connection.authenticate;
    runtime.bindings.get('agent-acp-close-during-prompt').connection.authenticate = async request => {
      promptRaceAuthenticationCalls += 1;
      return closeDuringPromptAuthenticate.call(
        runtime.bindings.get('agent-acp-close-during-prompt').connection,
        request,
      );
    };
    await assert.rejects(
      runtime.authenticate('agent-acp-close-during-prompt', 'fake-login'),
      /not ready/,
      'authentication must not race an active prompt',
    );
    assert.strictEqual(
      promptRaceAuthenticationCalls,
      0,
      'authentication must be rejected before any provider side effect',
    );
    const closeDuringPromptBinding = runtime.bindings.get('agent-acp-close-during-prompt');
    closeDuringPromptBinding.modes = {
      currentModeId: 'default',
      availableModes: [
        { id: 'default', name: 'Default' },
        { id: 'plan', name: 'Plan' },
      ],
    };
    closeDuringPromptBinding.sessionState.currentModeId = 'default';
    let deferredModeCalls = 0;
    const deferredModeIds = [];
    const applyDeferredMode = closeDuringPromptBinding.connection.setSessionMode;
    closeDuringPromptBinding.connection.setSessionMode = async request => {
      deferredModeCalls += 1;
      deferredModeIds.push(request.modeId);
      return applyDeferredMode.call(closeDuringPromptBinding.connection, request);
    };
    closeDuringPromptBinding.configOptions = [
      { id: 'toggle', name: 'Toggle', type: 'boolean', currentValue: false },
    ];
    closeDuringPromptBinding.sessionState.configOptions = JSON.parse(JSON.stringify(
      closeDuringPromptBinding.configOptions,
    ));
    const concurrentDeferredMode = await runtime.setSessionMode('agent-acp-close-during-prompt', 'plan');
    assert.strictEqual(concurrentDeferredMode.deferred, true);
    assert.strictEqual(runtime.getSession('agent-acp-close-during-prompt').deferredModeId, 'plan');
    const concurrentDeferredConfig = await runtime.setSessionConfigOption('agent-acp-close-during-prompt', 'toggle', true);
    assert.strictEqual(concurrentDeferredConfig.deferred, true);
    assert.deepStrictEqual(runtime.getSession('agent-acp-close-during-prompt').deferredConfigOptions, [{ configId: 'toggle', value: true }]);
    let deferredConfigCalls = 0;
    let releaseDeferredConfig;
    const applyDeferredConfig = closeDuringPromptBinding.connection.setSessionConfigOption;
    closeDuringPromptBinding.connection.setSessionConfigOption = request => new Promise(resolve => {
      deferredConfigCalls += 1;
      releaseDeferredConfig = async () => resolve(
        await applyDeferredConfig.call(closeDuringPromptBinding.connection, request),
      );
    });
    const firstDeferred = await runtime.setSessionConfigOption(
      'agent-acp-close-during-prompt',
      'toggle',
      false,
    );
    const latestDeferred = await runtime.setSessionConfigOption(
      'agent-acp-close-during-prompt',
      'toggle',
      true,
    );
    assert.strictEqual(firstDeferred.deferred, true);
    assert.strictEqual(latestDeferred.deferred, true);
    const deferredMode = await runtime.setSessionMode('agent-acp-close-during-prompt', 'plan');
    assert.strictEqual(deferredMode.deferred, true);
    assert.strictEqual(runtime.getSession('agent-acp-close-during-prompt').deferredModeId, 'plan');
    assert.strictEqual(deferredModeCalls, 0, 'deferred mode must not reach the provider during a turn');
    assert.strictEqual(deferredConfigCalls, 0, 'deferred configuration must not reach the provider during a turn');
    assert.deepStrictEqual(
      runtime.getSession('agent-acp-close-during-prompt').deferredConfigOptions,
      [{ configId: 'toggle', value: true }],
      'the latest deferred value must replace the earlier value for the same option',
    );
    const deferredCheckpoint = runtime.bindingCheckpoint(closeDuringPromptBinding).exportCheckpoint();
    assert.strictEqual(deferredCheckpoint.deferredModeId, 'plan');
    assert.deepStrictEqual(deferredCheckpoint.deferredConfigChanges, [['toggle', true]]);
    await runtime.cancel('agent-acp-close-during-prompt');
    const activePromptOutcome = await activePrompt;
    if (activePromptOutcome.error) {
      throw new Error(`${activePromptOutcome.error.message}\n${closeDuringPromptBinding.stderr}`);
    }
    const activePromptResult = activePromptOutcome.value;
    assert.strictEqual(activePromptResult.stopReason, 'cancelled');
    assert.strictEqual(runtime.getSession('agent-acp-close-during-prompt').state, 'idle');
    const deferredPermission = new Promise<string>(resolve => {
      const listener = event => {
        if (event.agentId !== 'agent-acp-close-during-prompt' || !event.pendingPermission) return;
        runtime.off('agent-runtime', listener);
        resolve(event.pendingPermission.requestId);
      };
      runtime.on('agent-runtime', listener);
    });
    const promptAfterDeferred = runtime.prompt('agent-acp-close-during-prompt', 'after deferred settings');
    for (let attempt = 0; attempt < 100 && !releaseDeferredConfig; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.strictEqual(
      closeDuringPromptBinding.activeTurn?.phase,
      'admitting',
      'the next prompt must wait behind the deferred Session mutation',
    );
    assert.strictEqual(typeof releaseDeferredConfig, 'function');
    await releaseDeferredConfig();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (runtime.getSession('agent-acp-close-during-prompt').deferredConfigOptions.length === 0) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    // The applied restricted mode supersedes the original full-access launch.
    runtime.respondPermission('agent-acp-close-during-prompt', await deferredPermission, 'allow');
    assert.strictEqual((await promptAfterDeferred).stopReason, 'end_turn');
    assert.strictEqual(deferredConfigCalls, 1);
    assert.strictEqual(deferredModeCalls, 1);
    assert.strictEqual(runtime.getSession('agent-acp-close-during-prompt').deferredModeId, '');
    assert.strictEqual(runtime.getSession('agent-acp-close-during-prompt').currentModeId, 'plan');
    assert.strictEqual(
      runtime.getSession('agent-acp-close-during-prompt').configOptions.find(option => option.id === 'toggle')?.currentValue,
      true,
    );

    const revisionBeforeFailedDeferredPrompt = runtime.getSession(
      'agent-acp-close-during-prompt',
    ).revision;
    const failedDeferredPrompt = runtime.prompt('agent-acp-close-during-prompt', 'mobile interrupt');
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (
        runtime.getSession('agent-acp-close-during-prompt').revision
        > revisionBeforeFailedDeferredPrompt
      ) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert(
      runtime.getSession('agent-acp-close-during-prompt').revision
        > revisionBeforeFailedDeferredPrompt,
      'the fake Provider must register the replacement active prompt before cancellation',
    );
    let rejectFailedDeferredConfig;
    let releaseRetriedDeferredConfig;
    let failedDeferredConfigCalls = 0;
    closeDuringPromptBinding.connection.setSessionConfigOption = request => new Promise((resolve, reject) => {
      deferredConfigCalls += 1;
      failedDeferredConfigCalls += 1;
      if (failedDeferredConfigCalls === 1) {
        rejectFailedDeferredConfig = () => reject(new Error('simulated deferred configuration failure'));
        return;
      }
      releaseRetriedDeferredConfig = async () => resolve(
        await applyDeferredConfig.call(closeDuringPromptBinding.connection, request),
      );
    });
    await runtime.setSessionMode('agent-acp-close-during-prompt', 'default');
    await runtime.setSessionConfigOption('agent-acp-close-during-prompt', 'toggle', false);
    await runtime.cancel('agent-acp-close-during-prompt');
    assert.strictEqual((await failedDeferredPrompt).stopReason, 'cancelled');
    for (let attempt = 0; attempt < 100 && !rejectFailedDeferredConfig; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.strictEqual(typeof rejectFailedDeferredConfig, 'function');
    await runtime.setSessionMode('agent-acp-close-during-prompt', 'default');
    await runtime.setSessionConfigOption('agent-acp-close-during-prompt', 'toggle', false);
    rejectFailedDeferredConfig();
    for (let attempt = 0; attempt < 100 && !releaseRetriedDeferredConfig; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const retryingDeferredSnapshot = runtime.getSession('agent-acp-close-during-prompt');
    assert.match(retryingDeferredSnapshot.error, /simulated deferred configuration failure/);
    assert.strictEqual(
      retryingDeferredSnapshot.deferredModeId,
      'default',
      'a newer equal mode request must survive the failed flush',
    );
    assert.deepStrictEqual(
      retryingDeferredSnapshot.deferredConfigOptions,
      [{ configId: 'toggle', value: false }],
      'a newer equal config request must survive the failed flush',
    );
    assert.deepStrictEqual(
      deferredModeIds.slice(-3),
      ['default', 'plan', 'default'],
      'a failed config must roll mode back before the preserved request retries it',
    );
    assert.strictEqual(typeof releaseRetriedDeferredConfig, 'function');
    await releaseRetriedDeferredConfig();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const snapshot = runtime.getSession('agent-acp-close-during-prompt');
      if (!snapshot.deferredModeId && snapshot.deferredConfigOptions.length === 0) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const recoveredDeferredSnapshot = runtime.getSession('agent-acp-close-during-prompt');
    assert.strictEqual(recoveredDeferredSnapshot.error, '');
    assert.strictEqual(recoveredDeferredSnapshot.currentModeId, 'default');
    assert.strictEqual(
      recoveredDeferredSnapshot.configOptions.find(option => option.id === 'toggle')?.currentValue,
      false,
    );

    await runtime.prepareAgent({
      agentId: 'agent-acp-config-isolation',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const configBinding = runtime.bindings.get('agent-acp-config-isolation');
    configBinding.configOptions = [
      { id: 'toggle', name: 'Toggle', type: 'boolean', currentValue: false },
    ];
    configBinding.sessionState.configOptions = JSON.parse(JSON.stringify(configBinding.configOptions));
    let releaseConfig;
    configBinding.connection.setSessionConfigOption = params => new Promise(resolve => {
      releaseConfig = () => resolve({
        configOptions: [
          { id: 'toggle', name: 'Toggle', type: 'boolean', currentValue: params.value },
        ],
      });
    });
    const configChange = runtime.setSessionConfigOption('agent-acp-config-isolation', 'toggle', true);
    const promptAfterConfig = runtime.prompt('agent-acp-config-isolation', 'prompt after config');
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(configBinding.activeTurn?.phase, 'admitting');
    assert.strictEqual(configBinding.sessionState.entries.length, 0);
    releaseConfig();
    await configChange;
    assert.strictEqual((await promptAfterConfig).stopReason, 'end_turn');

    const providerConfig = new Map([['alpha', 'old-alpha'], ['beta', 'old-beta']]);
    configBinding.configOptions = [
      { id: 'alpha', name: 'Alpha', type: 'select', currentValue: 'old-alpha', options: [] },
      { id: 'beta', name: 'Beta', type: 'select', currentValue: 'old-beta', options: [] },
    ];
    configBinding.sessionState.configOptions = JSON.parse(JSON.stringify(configBinding.configOptions));
    configBinding.connection.setSessionConfigOption = async params => {
      if (params.configId === 'beta' && params.value === 'new-beta') {
        throw new Error('simulated second config failure');
      }
      providerConfig.set(params.configId, params.value);
      return {
        configOptions: [...providerConfig.entries()].map(([id, currentValue]) => ({
          id,
          name: id,
          type: 'select',
          currentValue,
          options: [],
        })),
      };
    };
    await assert.rejects(
      runtime.setSessionConfigOptions('agent-acp-config-isolation', [
        { configId: 'alpha', value: 'new-alpha' },
        { configId: 'beta', value: 'new-beta' },
      ]),
      /simulated second config failure/,
    );
    assert.deepStrictEqual([...providerConfig.entries()], [
      ['alpha', 'old-alpha'],
      ['beta', 'old-beta'],
    ]);
    assert.strictEqual(
      configBinding.configOptions.find(option => option.id === 'alpha').currentValue,
      'old-alpha',
    );

    const patchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-patch-race-'));
    try {
      fs.writeFileSync(path.join(patchRoot, 'decision-keep.txt'), 'before keep\n');
      fs.writeFileSync(path.join(patchRoot, 'decision-revert.txt'), 'before revert\n');
      await runtime.prepareAgent({
        agentId: 'agent-acp-patch-race',
        provider: 'codex',
        cwd: patchRoot,
        env: process.env,
        approvalMode: 'full',
      });
      assert.strictEqual(
        (await runtime.prompt('agent-acp-patch-race', 'applied edit')).stopReason,
        'end_turn',
      );
      const revertPath = path.join(patchRoot, 'decision-revert.txt');
      const requestedRevertPath = runtime.getToolEntry('agent-acp-patch-race', 'decision-tool')
        .content.find(block => String(block.path || '').endsWith('decision-revert.txt')).path;
      const decisions = await Promise.allSettled([
        runtime.decidePatch('agent-acp-patch-race', 'decision-tool', requestedRevertPath, 'revert'),
        runtime.decidePatch('agent-acp-patch-race', 'decision-tool', requestedRevertPath, 'keep'),
      ]);
      assert.strictEqual(
        decisions.filter(result => result.status === 'fulfilled').length,
        1,
        decisions.map(result => result.status === 'rejected' ? result.reason?.message : result.value?.action).join(', '),
      );
      assert.strictEqual(decisions.filter(result => result.status === 'rejected').length, 1);
      assert.strictEqual(fs.readFileSync(revertPath, 'utf8'), 'before revert\n');
      assert.strictEqual(
        runtime.getPatchDecision('agent-acp-patch-race', 'decision-tool', requestedRevertPath),
        'reverted',
      );
      assert.strictEqual(
        (await runtime.decidePatch(
          'agent-acp-patch-race',
          'decision-tool',
          requestedRevertPath,
          'revert',
        )).action,
        'reverted',
        'repeating the committed decision must be idempotent',
      );
    } finally {
      await runtime.unregisterAgentAndWait('agent-acp-patch-race').catch(() => {});
      fs.rmSync(patchRoot, { recursive: true, force: true });
    }

    await runtime.prepareAgent({
      agentId: 'agent-acp-prompt-cancel',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    let releasePromptAdmission;
    runtime.bindings.get('agent-acp-prompt-cancel').configMutationTail = new Promise(resolve => {
      releasePromptAdmission = resolve;
    });
    let cancelledTurnAdmissions = 0;
    let cancelledProviderSubmissions = 0;
    const cancelledAdmission = runtime.prompt(
      'agent-acp-prompt-cancel',
      'cancel before provider submission',
      {
        onTurnAdmitted: admission => {
          cancelledTurnAdmissions += 1;
          assert.strictEqual(admission.previousState, 'idle');
        },
        onSubmitted: () => {
          cancelledProviderSubmissions += 1;
        },
      },
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(cancelledTurnAdmissions, 1);
    assert.strictEqual(cancelledProviderSubmissions, 0);
    assert.strictEqual(await runtime.cancel('agent-acp-prompt-cancel'), true);
    const replacementAfterAdmissionCancel = runtime.prompt(
      'agent-acp-prompt-cancel',
      'replacement after admission cancellation',
    );
    releasePromptAdmission();
    await assert.rejects(cancelledAdmission, /cancelled before submission/);
    assert.strictEqual(cancelledProviderSubmissions, 0);
    assert.strictEqual((await replacementAfterAdmissionCancel).stopReason, 'end_turn');
    assert.deepStrictEqual(
      runtime.getSession('agent-acp-prompt-cancel').entries
        .filter(entry => entry.role === 'user')
        .map(entry => entry.content[0].text),
      ['replacement after admission cancellation'],
      'a cancelled admission must not clear or commit over the replacement Turn',
    );

    await runtime.prepareAgent({
      agentId: 'agent-acp-steer-completion-race',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const steerCompletionBinding = runtime.bindings.get('agent-acp-steer-completion-race');
    let resolveSteerCompletionPrompt;
    steerCompletionBinding.connection.prompt = () => new Promise(resolve => {
      resolveSteerCompletionPrompt = resolve;
    });
    const steerCompletionPrompt = runtime.prompt('agent-acp-steer-completion-race', 'turn ending during steer admission');
    while (steerCompletionBinding.activeTurn?.phase !== 'running') {
      await new Promise(resolve => setImmediate(resolve));
    }
    let releaseSteerCheckpoint;
    const heldSteerControl = runtime.enqueueTurnControl(steerCompletionBinding.activeTurn, () => new Promise(resolve => {
      releaseSteerCheckpoint = resolve;
    }));
    let staleSteerRequests = 0;
    steerCompletionBinding.connection.request = async () => {
      staleSteerRequests += 1;
      return { turnId: 'must-not-be-sent' };
    };
    const staleSteer = runtime.steer('agent-acp-steer-completion-race', 'too late');
    await new Promise(resolve => setImmediate(resolve));
    resolveSteerCompletionPrompt({ stopReason: 'end_turn' });
    await new Promise(resolve => setImmediate(resolve));
    releaseSteerCheckpoint();
    await heldSteerControl;
    await assert.rejects(staleSteer, /No active ACP turn to steer/);
    assert.strictEqual(staleSteerRequests, 0, 'steer must revalidate the exact Turn after queued control');
    assert.strictEqual((await steerCompletionPrompt).stopReason, 'end_turn');

    const waitForSteerTest = async (ready, label) => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (ready()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for ${label}`);
    };
    for (const delivery of ['steer', 'auto']) {
      let resolveActivePrompt;
      steerCompletionBinding.connection.prompt = () => new Promise(resolve => {
        resolveActivePrompt = resolve;
      });
      const activePrompt = runtime.prompt('agent-acp-steer-completion-race', `deadline ${delivery}`);
      await waitForSteerTest(() => steerCompletionBinding.activeTurn?.phase === 'running', 'active steer turn');
      let releaseDeadlineCheckpoint;
      const heldDeadlineControl = runtime.enqueueTurnControl(steerCompletionBinding.activeTurn, () => new Promise(resolve => {
        releaseDeadlineCheckpoint = resolve;
      }));
      let lateSteerRequests = 0;
      steerCompletionBinding.connection.request = async () => {
        lateSteerRequests += 1;
        return { turnId: 'late-steer' };
      };
      const admissionDeadline = Date.now() + 60_000;
      const expiredSteer = runtime.submitMessage(
        'agent-acp-steer-completion-race',
        [{ type: 'text', text: 'must not arrive after admission expiry' }],
        { delivery, admissionDeadline },
      );
      void expiredSteer.catch(() => {});
      await waitForSteerTest(() => Boolean(releaseDeadlineCheckpoint), 'steer control queue');
      const actualNow = Date.now;
      try {
        Date.now = () => admissionDeadline + 1;
        releaseDeadlineCheckpoint();
        await heldDeadlineControl;
        await assert.rejects(expiredSteer, /Chat admission expired before dispatch/);
      } finally {
        Date.now = actualNow;
      }
      assert.strictEqual(lateSteerRequests, 0, `${delivery} must not dispatch after admission expiry`);
      resolveActivePrompt({ stopReason: 'end_turn' });
      assert.strictEqual((await activePrompt).stopReason, 'end_turn');
      }

    let resolveQueuedPrompt;
    steerCompletionBinding.connection.prompt = () => new Promise(resolve => {
      resolveQueuedPrompt = resolve;
    });
    const queuedPrompt = runtime.prompt('agent-acp-steer-completion-race', 'turn with blocked control queue');
    await waitForSteerTest(() => steerCompletionBinding.activeTurn?.phase === 'running', 'queued steer turn');
    let releaseControlQueue;
    const heldControl = runtime.enqueueTurnControl(
      steerCompletionBinding.activeTurn,
      () => new Promise(resolve => { releaseControlQueue = resolve; }),
    );
    await waitForSteerTest(() => Boolean(releaseControlQueue), 'held control queue');
    let queuedSteerRequests = 0;
    steerCompletionBinding.connection.request = async () => {
      queuedSteerRequests += 1;
      return { turnId: 'late-queued-steer' };
    };
    const queuedAdmissionDeadline = Date.now() + 60_000;
    const expiredQueuedSteer = runtime.submitMessage(
      'agent-acp-steer-completion-race',
      [{ type: 'text', text: 'queued steer must expire' }],
      { delivery: 'steer', admissionDeadline: queuedAdmissionDeadline },
    );
    void expiredQueuedSteer.catch(() => {});
    const actualNow = Date.now;
    try {
      Date.now = () => queuedAdmissionDeadline + 1;
      releaseControlQueue();
      await heldControl;
      await assert.rejects(expiredQueuedSteer, /Chat admission expired before dispatch/);
    } finally {
      Date.now = actualNow;
    }
    assert.strictEqual(queuedSteerRequests, 0, 'expired control queue wait must not dispatch steer');
    resolveQueuedPrompt({ stopReason: 'end_turn' });
    assert.strictEqual((await queuedPrompt).stopReason, 'end_turn');

    let resolvePromptRequiredTurn;
    let promptCallsAfterSteerRace = 0;
    steerCompletionBinding.connection.prompt = async () => {
      promptCallsAfterSteerRace += 1;
      if (promptCallsAfterSteerRace === 1) {
        return new Promise(resolve => {
          resolvePromptRequiredTurn = resolve;
        });
      }
      return { stopReason: 'end_turn' };
    };
    const runningTurnForPromptRequired = runtime.prompt(
      'agent-acp-steer-completion-race',
      'turn settling on provider before steer arrives',
    );
    await waitForSteerTest(() => steerCompletionBinding.activeTurn?.phase === 'running', 'promptRequired steer turn');
    steerCompletionBinding.connection.request = async () => {
      setImmediate(() => resolvePromptRequiredTurn?.({ stopReason: 'end_turn' }));
      return { outcome: 'promptRequired', reason: 'noRunningTurn' };
    };
    await assert.rejects(
      runtime.submitMessage(
        'agent-acp-steer-completion-race',
        [{ type: 'text', text: 'explicit steer must reject on promptRequired' }],
        { delivery: 'steer' },
      ),
      /No active ACP turn to steer/,
    );
    assert.strictEqual((await runningTurnForPromptRequired).stopReason, 'end_turn');

    promptCallsAfterSteerRace = 0;
    const runningTurnForAutoFallback = runtime.prompt(
      'agent-acp-steer-completion-race',
      'turn settling during auto submitMessage steer attempt',
    );
    await waitForSteerTest(() => steerCompletionBinding.activeTurn?.phase === 'running', 'auto fallback steer turn');
    const autoFallbackSubmission = runtime.submitMessage(
      'agent-acp-steer-completion-race',
      [{ type: 'text', text: 'auto steer must fall back to prompt on promptRequired' }],
      { delivery: 'auto' },
    );
    const autoFallbackResult = await autoFallbackSubmission;
    assert.strictEqual((await runningTurnForAutoFallback).stopReason, 'end_turn');
    assert.strictEqual(autoFallbackResult.stopReason, 'end_turn');
    assert.strictEqual(
      promptCallsAfterSteerRace,
      2,
      'auto submitMessage must fall back to a fresh prompt when provider steer returns promptRequired',
    );
    assert.strictEqual(
      steerCompletionBinding.sessionState.entries.some(entry => entry._meta?.farming?.steer === true),
      false,
      'promptRequired steer outcome must not record a phantom accepted steer entry',
    );

    await runtime.prepareAgent({
      agentId: 'agent-acp-steer-cancel-order',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const steerCancelBinding = runtime.bindings.get('agent-acp-steer-cancel-order');
    let resolveSteerCancelPrompt;
    steerCancelBinding.connection.prompt = () => new Promise(resolve => {
      resolveSteerCancelPrompt = resolve;
    });
    const steerCancelPrompt = runtime.prompt('agent-acp-steer-cancel-order', 'serialize steer then cancel');
    while (steerCancelBinding.activeTurn?.phase !== 'running') {
      await new Promise(resolve => setImmediate(resolve));
    }
    let releaseSteerRequest;
    let steerRequestStarted;
    const steerRequestReady = new Promise(resolve => {
      steerRequestStarted = resolve;
    });
    steerCancelBinding.connection.request = () => new Promise(resolve => {
      releaseSteerRequest = () => resolve({ turnId: 'ordered-turn' });
      steerRequestStarted();
    });
    let orderedCancelRequests = 0;
    steerCancelBinding.connection.cancel = async () => {
      orderedCancelRequests += 1;
      resolveSteerCancelPrompt({ stopReason: 'cancelled' });
      return {};
    };
    const orderedSteer = runtime.steer('agent-acp-steer-cancel-order', 'first control');
    await steerRequestReady;
    const orderedCancels = [
      runtime.cancel('agent-acp-steer-cancel-order'),
      runtime.cancel('agent-acp-steer-cancel-order'),
    ];
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(orderedCancelRequests, 0, 'cancel must wait for the admitted steer control operation');
    releaseSteerRequest();
    assert.strictEqual((await orderedSteer).turnId, 'ordered-turn');
    assert.deepStrictEqual(await Promise.all(orderedCancels), [true, true]);
    assert.strictEqual(orderedCancelRequests, 1, 'duplicate interrupts must join one provider cancellation');
    assert.strictEqual((await steerCancelPrompt).stopReason, 'cancelled');

    await runtime.prepareAgent({
      agentId: 'agent-acp-cancel-terminal-proof',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const cancelProofBinding = runtime.bindings.get('agent-acp-cancel-terminal-proof');
    let resolveCancelProofPrompt;
    cancelProofBinding.connection.prompt = () => new Promise(resolve => {
      resolveCancelProofPrompt = resolve;
    });
    cancelProofBinding.connection.cancel = async () => ({});
    const cancelProofPrompt = runtime.prompt('agent-acp-cancel-terminal-proof', 'provider delays terminal result');
    while (cancelProofBinding.activeTurn?.phase !== 'running') {
      await new Promise(resolve => setImmediate(resolve));
    }
    const originalCancelTimeoutMs = runtime.cancelTimeoutMs;
    runtime.cancelTimeoutMs = 20;
    await assert.rejects(
      runtime.cancel('agent-acp-cancel-terminal-proof'),
      /ACP turn cancellation timed out/,
    );
    assert.strictEqual(cancelProofBinding.activeTurn?.phase, 'blocked');
    assert.strictEqual(runtime.getSession('agent-acp-cancel-terminal-proof').state, 'error');
    assert.strictEqual(runtime.getSession('agent-acp-cancel-terminal-proof').stopReason, 'cancel_timeout');
    await assert.rejects(
      runtime.prompt('agent-acp-cancel-terminal-proof', 'must not pass unresolved cancellation'),
      /not ready/,
    );
    resolveCancelProofPrompt({ stopReason: 'cancelled' });
    assert.strictEqual((await cancelProofPrompt).stopReason, 'cancelled');
    assert.strictEqual(cancelProofBinding.activeTurn, null);
    assert.strictEqual(runtime.getSession('agent-acp-cancel-terminal-proof').state, 'idle');
    runtime.cancelTimeoutMs = originalCancelTimeoutMs;

    await runtime.prepareAgent({
      agentId: 'agent-native-lifecycle', provider: 'codex', cwd: process.cwd(),
      env: process.env, approvalMode: 'approve',
    });
    const nativeBinding = runtime.bindings.get('agent-native-lifecycle');
    const nativeHandlers = runtime.clientHandlers(nativeBinding);
    let settleNativeRequest;
    nativeBinding.connection.prompt = () => new Promise(resolve => { settleNativeRequest = resolve; });
    const managedNative = runtime.prompt('agent-native-lifecycle', [{ type: 'text', text: 'goal' }]);
    while (!settleNativeRequest) await new Promise(resolve => setImmediate(resolve));
    const nativeEvent = (turnId, status, sequence, sessionId = nativeBinding.sessionId) => nativeHandlers.sessionUpdate({
      sessionId, update: { sessionUpdate: 'session_info_update',
        _meta: { farmingTurn: { version: 1, turnId, status, sequence } } },
    });
    nativeEvent('native-1', 'started', 1);
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').canSteer, true);
    nativeHandlers.sessionUpdate({ sessionId: nativeBinding.sessionId, update: {
      sessionUpdate: 'tool_call', toolCallId: 'native-cancelled-tool', status: 'in_progress', title: 'Native command',
    } });
    nativeEvent('native-1', 'cancelled', 2);
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').supportsSteer, true);
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').canSteer, false,
      'native completion disables steer before the ACP prompt response arrives');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').entries.find(entry => entry.id === 'native-cancelled-tool').status, 'cancelled');
    nativeEvent('native-2', 'started', 3);
    const autonomousTurn = nativeBinding.activeTurn;
    assert.strictEqual(autonomousTurn.nativeTurnId, 'native-2');
    assert.strictEqual(autonomousTurn.providerInitiated, true);
    settleNativeRequest({ stopReason: 'end_turn' });
    await managedNative;
    assert.strictEqual(nativeBinding.activeTurn, autonomousTurn, 'late request settlement must preserve autonomous execution');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').state, 'working');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').entries.find(entry => entry.turnStartedAt).turnStopReason, 'cancelled',
      'late request completion must preserve the native cancellation reason');
    nativeEvent('native-1', 'completed', 4);
    nativeEvent('native-2', 'completed', 2);
    nativeEvent('native-2', 'completed', 5, 'unrelated-session');
    assert.strictEqual(nativeBinding.activeTurn, autonomousTurn, 'stale or unrelated completion must be fenced');
    nativeBinding.historyReplayActive = true;
    nativeEvent('native-2', 'completed', 6);
    assert.strictEqual(nativeBinding.activeTurn, autonomousTurn);
    nativeBinding.historyReplayActive = false;
    nativeEvent('native-2', 'cancelled', 7);
    assert.strictEqual(nativeBinding.activeTurn, null);
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').chatTurn.status, 'cancelled');
    nativeEvent('native-2', 'started', 8);
    assert.strictEqual(nativeBinding.activeTurn, null, 'duplicate completed identity cannot start another turn');
    nativeEvent('native-3', 'started', 9);
    nativeEvent('native-3', 'failed', 10);
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').chatTurn.status, 'failed');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').chatTurn.message, 'Agent turn failed');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').error, 'Agent turn failed');
    assert.strictEqual(runtime.getSession('agent-native-lifecycle').state, 'error');

    await runtime.prepareAgent({
      agentId: 'agent-acp-binding-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const staleBinding = runtime.bindings.get('agent-acp-binding-fence');
    const staleHandlers = runtime.clientHandlers(staleBinding);
    let resolveStalePrompt;
    staleBinding.connection.prompt = () => new Promise(resolve => {
      resolveStalePrompt = resolve;
    });
    const stalePrompt = runtime.prompt('agent-acp-binding-fence', 'old binding prompt');
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(staleBinding.activeTurn?.phase, 'running');
    runtime.unregisterAgent('agent-acp-binding-fence');
    await runtime.prepareAgent({
      agentId: 'agent-acp-binding-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const replacementBinding = runtime.bindings.get('agent-acp-binding-fence');
    resolveStalePrompt({ stopReason: 'end_turn' });
    await assert.rejects(
      stalePrompt,
      /no longer active/,
      'an old ACP binding must not commit a prompt result after replacement',
    );
    assert.strictEqual(runtime.bindings.get('agent-acp-binding-fence'), replacementBinding);
    assert.strictEqual(runtime.getSession('agent-acp-binding-fence').entries.length, 0);
    assert.deepStrictEqual(
      await Promise.race([
        Promise.resolve(staleHandlers.requestPermission({
          sessionId: staleBinding.sessionId,
          toolCall: { toolCallId: 'stale-tool', title: 'Stale tool' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        })),
        new Promise(resolve => setTimeout(() => resolve('timed-out'), 25)),
      ]),
      { outcome: { outcome: 'cancelled' } },
      'a detached ACP binding must cancel late reverse requests instead of creating new pending state',
    );
    await runtime.prepareAgent({
      agentId: 'agent-acp-subagent-binding-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const staleSubagentBinding = runtime.bindings.get('agent-acp-subagent-binding-fence');
    runtime.clientHandlers(staleSubagentBinding).sessionUpdate({
      sessionId: 'stale-subagent-session',
      update: {
        sessionUpdate: 'agent_thought_chunk',
        messageId: 'stale-subagent-thought',
        content: { type: 'text', text: 'Old binding work.' },
      },
    });
    let resolveStaleSubagentCancel;
    staleSubagentBinding.connection.cancel = () => new Promise(resolve => {
      resolveStaleSubagentCancel = resolve;
    });
    const staleSubagentCancel = runtime.cancelSubagent(
      'agent-acp-subagent-binding-fence',
      'stale-subagent-session',
    );
    await new Promise(resolve => setImmediate(resolve));
    runtime.unregisterAgent('agent-acp-subagent-binding-fence');
    await runtime.prepareAgent({
      agentId: 'agent-acp-subagent-binding-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    resolveStaleSubagentCancel({});
    await assert.rejects(
      staleSubagentCancel,
      /no longer active/,
      'an old Subagent cancellation must not commit into a replacement binding',
    );
    assert.strictEqual(
      runtime.getSubagentTranscriptSession('agent-acp-subagent-binding-fence', 'stale-subagent-session'),
      null,
    );
    const replacementSubagentBinding = runtime.bindings.get('agent-acp-subagent-binding-fence');
    runtime.clientHandlers(replacementSubagentBinding).sessionUpdate({
      sessionId: 'child-before-parent-tool',
      update: {
        sessionUpdate: 'agent_thought_chunk',
        messageId: 'child-before-parent-thought',
        content: { type: 'text', text: 'Child became active before its parent Tool update.' },
      },
    });
    const outOfOrderCancelSessionIds = [];
    replacementSubagentBinding.connection.cancel = async ({ sessionId }) => {
      outOfOrderCancelSessionIds.push(sessionId);
      return {};
    };
    await runtime.cancel('agent-acp-subagent-binding-fence');
    assert.deepStrictEqual(
      new Set(outOfOrderCancelSessionIds),
      new Set([replacementSubagentBinding.sessionId, 'child-before-parent-tool']),
      'parent cancellation must include a child observed before its parent Tool status arrives',
    );
    runtime.updateSubagentControlFromParent(replacementSubagentBinding, {
      status: 'running',
      _meta: { subagent_session_info: { session_id: 'child-before-parent-tool' } },
    });
    assert.strictEqual(
      replacementSubagentBinding.subagentControls.get('child-before-parent-tool').phase,
      'cancelled',
      'a late parent Tool update must not reopen a terminal child control',
    );
    runtime.resetSubagentControls(replacementSubagentBinding);
    assert.strictEqual(
      replacementSubagentBinding.subagentControls.get('child-before-parent-tool').phase,
      'completed',
      'restored child evidence without a parent Tool must not be treated as a live process',
    );
    await runtime.prepareAgent({
      agentId: 'agent-acp-request-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const requestBinding = runtime.bindings.get('agent-acp-request-fence');
    let resolveStaleList;
    requestBinding.connection.listSessions = () => new Promise(resolve => {
      resolveStaleList = resolve;
    });
    const staleList = runtime.listSessions('agent-acp-request-fence');
    await new Promise(resolve => setImmediate(resolve));
    runtime.unregisterAgent('agent-acp-request-fence');
    await runtime.prepareAgent({
      agentId: 'agent-acp-request-fence',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    resolveStaleList({ sessions: [{ sessionId: 'stale-list-result' }] });
    await assert.rejects(
      staleList,
      /no longer active/,
      'an asynchronous ACP request result must still match its binding generation',
    );
    await runtime.prepareAgent({
      agentId: 'agent-acp-closed-binding',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const closedBinding = runtime.bindings.get('agent-acp-closed-binding');
    runtime.handleExit(closedBinding, new Error('socket connection closed'));
    assert.strictEqual(runtime.getSession('agent-acp-closed-binding').state, 'error');
    await assert.rejects(
      runtime.prompt('agent-acp-closed-binding', 'must not reuse closed transport'),
      /not ready/,
    );
    assert.deepStrictEqual(
      await runtime.requestPermission(closedBinding, {
        sessionId: closedBinding.sessionId,
        toolCall: { toolCallId: 'closed-tool', title: 'Closed tool' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
      }),
      { outcome: { outcome: 'cancelled' } },
    );
    await runtime.prepareAgent({
      agentId: 'agent-acp-exit-during-prompt',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const exitingBinding = runtime.bindings.get('agent-acp-exit-during-prompt');
    let resolveExitedPrompt;
    exitingBinding.connection.prompt = () => new Promise(resolve => {
      resolveExitedPrompt = resolve;
    });
    const exitedPrompt = runtime.prompt('agent-acp-exit-during-prompt', 'connection exits during prompt');
    await new Promise(resolve => setImmediate(resolve));
    runtime.handleExit(exitingBinding, new Error('socket connection closed during prompt'));
    const exitedRevision = exitingBinding.sessionState.revision;
    resolveExitedPrompt({ stopReason: 'end_turn' });
    await assert.rejects(exitedPrompt, /connection is closed/);
    runtime.handleExit(exitingBinding, new Error('duplicate close notification'));
    const exitedSession = runtime.getSession('agent-acp-exit-during-prompt');
    assert.strictEqual(exitedSession.state, 'error');
    assert.strictEqual(exitingBinding.activeTurn, null);
    assert.strictEqual(
      exitedSession.entries.filter(entry => entry.type === 'error').length,
      1,
      'connection exit must complete an active prompt with one terminal error entry',
    );
    assert.strictEqual(
      exitingBinding.sessionState.revision,
      exitedRevision,
      'duplicate exit and late prompt completion must not reduce the session twice',
    );

    const prompted = await runtime.prompt('agent-acp-new', 'hello ACP');
    assert.strictEqual(prompted.stopReason, 'end_turn');
    const session = runtime.getSession('agent-acp-new');
    assert.strictEqual(session.protocol, 'acp');
    assert.strictEqual(session.supportsFork, true);
    const forkCapabilityBinding = runtime.bindings.get('agent-acp-new');
    forkCapabilityBinding.initializeResponse.agentCapabilities.sessionCapabilities.fork = false;
    assert.strictEqual(
      runtime.getSession('agent-acp-new').supportsFork,
      false,
      'an explicit ACP fork=false capability must remain disabled in session snapshots',
    );
    let forkCapabilityRuntimeEvent;
    const captureForkCapability = event => {
      if (event.agentId === 'agent-acp-new') forkCapabilityRuntimeEvent = event;
    };
    runtime.on('agent-runtime', captureForkCapability);
    runtime.emitRuntime(forkCapabilityBinding);
    runtime.off('agent-runtime', captureForkCapability);
    assert.strictEqual(
      forkCapabilityRuntimeEvent.supportsFork,
      false,
      'an explicit ACP fork=false capability must remain disabled in runtime events',
    );
    forkCapabilityBinding.initializeResponse.agentCapabilities.sessionCapabilities.fork = {};
    assert.strictEqual(runtime.getSession('agent-acp-new').supportsFork, true);
    let unsupportedCapabilityCalls = 0;
    const capabilityConnection = forkCapabilityBinding.connection;
    const setSessionModeForCapabilityTest = capabilityConnection.setSessionMode;
    capabilityConnection.setSessionMode = async request => {
      unsupportedCapabilityCalls += 1;
      return setSessionModeForCapabilityTest.call(capabilityConnection, request);
    };
    await assert.rejects(
      runtime.setSessionMode('agent-acp-new', 'unadvertised-mode'),
      /did not advertise mode/,
    );
    const setSessionConfigForCapabilityTest = capabilityConnection.setSessionConfigOption;
    capabilityConnection.setSessionConfigOption = async request => {
      unsupportedCapabilityCalls += 1;
      return setSessionConfigForCapabilityTest.call(capabilityConnection, request);
    };
    await assert.rejects(
      runtime.setSessionConfigOption('agent-acp-new', 'unadvertised-config', true),
      /did not advertise config option/,
    );
    forkCapabilityBinding.initializeResponse.agentCapabilities.auth.logout = false;
    const logoutForCapabilityTest = capabilityConnection.logout;
    capabilityConnection.logout = async request => {
      unsupportedCapabilityCalls += 1;
      return logoutForCapabilityTest.call(capabilityConnection, request);
    };
    await assert.rejects(runtime.logout('agent-acp-new'), /does not support logout/);
    assert.strictEqual(
      unsupportedCapabilityCalls,
      0,
      'unadvertised ACP mutations must be rejected before reaching the Provider',
    );
    forkCapabilityBinding.initializeResponse.agentCapabilities.auth.logout = {};
    assert.strictEqual(session.entries.find(item => item.type === 'tool').status, 'completed');
    assert.strictEqual(session.entries.find(item => item.role === 'assistant').content[0].text, 'ACP reply');
    assert(emittedSessions.length > 0);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(emittedSessions[0], 'session'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(session, 'updates'), false);
    assert(runtime.getSession('agent-acp-new', { includeUpdates: true }).updates.length > 0);
    const listed = await runtime.listSessions('agent-acp-new');
    assert.strictEqual(listed.sessions[0].sessionId, 'acp-new-session');
    const forkRevision = runtime.bindings.get('agent-acp-new').sessionState.revision;
    await assert.rejects(
      runtime.forkSession('agent-acp-new', { expectedRevision: forkRevision + 1 }),
      /conversation changed/,
    );
    assert.strictEqual(
      (await runtime.forkSession('agent-acp-new', { expectedRevision: forkRevision })).sessionId,
      'acp-fork-session',
    );
    forkCapabilityBinding.activeTurn = { phase: 'running' };
    forkCapabilityBinding.state = 'working';
    assert.strictEqual(
      (await runtime.forkSession('agent-acp-new', {
        expectedRevision: Math.max(0, forkRevision - 1),
      })).sessionId,
      'acp-fork-session',
      'Codex may Fork before its active turn without waiting for a moving transcript revision',
    );
    forkCapabilityBinding.provider = 'qoder';
    await assert.rejects(
      runtime.forkSession('agent-acp-new', { expectedRevision: forkRevision }),
      /not ready for fork \(working\)/,
      'a provider without the active-turn capability must remain blocked',
    );
    forkCapabilityBinding.provider = 'codex';
    forkCapabilityBinding.activeTurn = null;
    forkCapabilityBinding.state = 'idle';
    forkCapabilityBinding.modes = {
      currentModeId: 'default',
      availableModes: [
        { id: 'default', name: 'Default' },
        { id: 'plan', name: 'Plan' },
      ],
    };
    assert.deepStrictEqual(await runtime.setSessionMode('agent-acp-new', 'plan'), {
      sessionId: 'acp-new-session', modeId: 'plan',
    });
    const newAgentBinding = runtime.bindings.get('agent-acp-new');
    newAgentBinding.configOptions = [
      { id: 'model', name: 'Model', type: 'select', currentValue: 'gpt-5.5', options: [] },
      { id: 'reasoning', name: 'Reasoning', type: 'select', currentValue: 'high', options: [] },
    ];
    const refreshedModel = await runtime.setSessionConfigOption('agent-acp-new', 'model', 'gpt-5.6-terra');
    assert.strictEqual(refreshedModel.configOptions.find(option => option.id === 'fast-mode')?.currentValue, false);
    const matrixProfile = await runtime.setSessionConfigOptions('agent-acp-new', [
      { configId: 'model', value: 'gpt-5.6-luna' },
      { configId: 'reasoning', value: 'medium' },
    ]);
    assert.strictEqual(matrixProfile.configOptions.find(option => option.id === 'model')?.currentValue, 'gpt-5.6-luna');
    assert.strictEqual(matrixProfile.configOptions.find(option => option.id === 'reasoning')?.currentValue, 'medium');
    await runtime.setSessionConfigOptions('agent-acp-new', [
      { configId: 'model', value: 'gpt-5.6-sol' },
      { configId: 'reasoning', value: 'ultra' },
    ]);
    const fallbackProfile = await runtime.setSessionConfigOption('agent-acp-new', 'model', 'gpt-5.6-luna');
    assert.strictEqual(fallbackProfile.configOptions.find(option => option.id === 'reasoning')?.currentValue, 'max');
    assert.strictEqual(fallbackProfile.configOptions.find(option => option.id === 'fast-mode')?.currentValue, false);
    newAgentBinding.configOptions.push({
      id: 'show-thinking',
      name: 'Show thinking',
      type: 'boolean',
      currentValue: false,
    });
    const configured = await runtime.setSessionConfigOption('agent-acp-new', 'show-thinking', true);
    assert.strictEqual(configured.configOptions[0].currentValue, true);
    let serializedFastValue = false;
    let serializedFastCalls = 0;
    let concurrentFastCalls = 0;
    let maxConcurrentFastCalls = 0;
    newAgentBinding.configOptions = [
      { id: 'fast-mode', name: 'Fast', type: 'boolean', currentValue: serializedFastValue },
    ];
    newAgentBinding.connection.setSessionConfigOption = async params => {
      serializedFastCalls += 1;
      concurrentFastCalls += 1;
      maxConcurrentFastCalls = Math.max(maxConcurrentFastCalls, concurrentFastCalls);
      // Yield one event-loop turn so a missing serialization fence would
      // overlap calls, without relying on wall-clock timing.
      await new Promise(resolve => setImmediate(resolve));
      serializedFastValue = params.value;
      concurrentFastCalls -= 1;
      return {
        configOptions: [
          { id: 'fast-mode', name: 'Fast', type: 'boolean', currentValue: serializedFastValue },
        ],
      };
    };
    const duplicateFastResults = await Promise.all([
      runtime.setSessionConfigOption('agent-acp-new', 'fast-mode', true),
      runtime.setSessionConfigOption('agent-acp-new', 'fast-mode', true),
    ]);
    assert.strictEqual(serializedFastCalls, 1, 'duplicate ACP target values should collapse after serialization');
    assert.strictEqual(maxConcurrentFastCalls, 1, 'ACP config updates must be single-flight per session');
    assert(duplicateFastResults.every(result => (
      result.configOptions.find(option => option.id === 'fast-mode')?.currentValue === true
    )));
    await Promise.all([
      runtime.setSessionConfigOption('agent-acp-new', 'fast-mode', false),
      runtime.setSessionConfigOption('agent-acp-new', 'fast-mode', true),
    ]);
    assert.strictEqual(serializedFastCalls, 3, 'different queued target values should apply in order');
    assert.strictEqual(maxConcurrentFastCalls, 1);
    assert.strictEqual(serializedFastValue, true);
    assert.deepStrictEqual(await runtime.deleteSession('agent-acp-new', 'old-session'), {
      deleted: true, sessionId: 'old-session',
    });

    const clientServicesRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-protocol-'));
    await runtime.prepareAgent({
      agentId: 'agent-acp-client-services',
      provider: 'codex',
      cwd: clientServicesRoot,
      env: process.env,
      approvalMode: 'full',
    });
    const waitingForInput = new Promise<{
      pendingElicitation: { requestId: string };
    }>(resolve => {
      const listener = event => {
        if (event.agentId !== 'agent-acp-client-services' || !event.pendingElicitation) return;
        runtime.off('agent-runtime', listener);
        resolve(event);
      };
      runtime.on('agent-runtime', listener);
    });
    const clientServicesPrompt = runtime.prompt('agent-acp-client-services', 'exercise client services');
    const inputEvent = await waitingForInput;
    runtime.respondElicitation(
      'agent-acp-client-services',
      inputEvent.pendingElicitation.requestId,
      'accept',
      { confirmed: true },
    );
    assert.strictEqual((await clientServicesPrompt).stopReason, 'end_turn');
    const clientServicesSession = runtime.getSession('agent-acp-client-services');
    assert.match(clientServicesSession.entries.find(item => item.role === 'assistant').content[0].text, /filesystem-ok; terminal-ok; exit=0; confirmed=true/);
    assert.match(runtime.getToolEntry('agent-acp-client-services', 'client-terminal-tool').content[0].terminal.output, /terminal-ok/);
    const interactivePrompt = runtime.prompt('agent-acp-client-services', 'interactive terminal');
    let interactiveTool;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      interactiveTool = runtime.getToolEntry('agent-acp-client-services', 'interactive-terminal-tool');
      if (interactiveTool?.content?.[0]?.terminal?.output?.includes('name>')) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.match(interactiveTool.content[0].terminal.output, /name>/);
    runtime.inputTerminal('agent-acp-client-services', interactiveTool.content[0].terminalId, 'Farming\r');
    assert.strictEqual((await interactivePrompt).stopReason, 'end_turn');
    assert.match(
      runtime.getSession('agent-acp-client-services').entries.filter(item => item.role === 'assistant').at(-1).content[0].text,
      /hello Farming/,
    );
    assert.strictEqual((await runtime.prompt('agent-acp-client-services', 'subagent preview')).stopReason, 'end_turn');
    const subagentTool = runtime.getToolEntry('agent-acp-client-services', 'subagent-tool');
    assert.strictEqual(subagentTool._meta.subagent_session_info.session_id, 'acp-child-session');
    const childSession = runtime.getSubagentTranscriptSession('agent-acp-client-services', 'acp-child-session', { maxTurns: 10 });
    assert(childSession);
    assert.strictEqual(childSession.state, 'idle');
    assert.strictEqual(childSession.stopReason, 'end_turn');
    assert.strictEqual(childSession.entries[0].content[0].text, 'Inspect the parser');
    assert.strictEqual(childSession.entries.at(-1).content[0].text, 'The parser is consistent.');
    const clientServicesBinding = runtime.bindings.get('agent-acp-client-services');
    const clientServicesApprovalMode = clientServicesBinding.approvalMode;
    clientServicesBinding.approvalMode = 'approve';
    const childPermission = runtime.requestPermission(clientServicesBinding, {
      sessionId: 'acp-child-session',
      toolCall: { toolCallId: 'child-permission', title: 'Subagent command', kind: 'execute' },
      options: [{ optionId: 'allow-child', name: 'Allow', kind: 'allow_once' }],
    });
    const childPermissionSnapshot = runtime.getSession('agent-acp-client-services').pendingPermissions[0];
    assert.strictEqual(childPermissionSnapshot.origin, 'subagent');
    assert.strictEqual(
      runtime.getSubagentTranscriptSession('agent-acp-client-services', 'acp-child-session').state,
      'waiting-for-permission',
    );
    runtime.respondPermission('agent-acp-client-services', childPermissionSnapshot.requestId, 'allow-child');
    await childPermission;
    const childElicitation = runtime.requestElicitation(clientServicesBinding, {
      sessionId: 'acp-child-session',
      mode: 'form',
      message: 'Choose the subagent scope',
      requestedSchema: {
        type: 'object',
        required: ['scope'],
        properties: { scope: { type: 'string', enum: ['focused', 'full'] } },
      },
    });
    const childElicitationSnapshot = runtime.getSession('agent-acp-client-services').pendingElicitations[0];
    assert.strictEqual(childElicitationSnapshot.origin, 'subagent');
    assert.strictEqual(childElicitationSnapshot.sessionId, 'acp-child-session');
    assert.strictEqual(
      runtime.getSubagentTranscriptSession('agent-acp-client-services', 'acp-child-session').state,
      'waiting-for-input',
    );
    runtime.respondElicitation(
      'agent-acp-client-services',
      childElicitationSnapshot.requestId,
      'accept',
      { scope: 'focused' },
    );
    assert.deepStrictEqual(await childElicitation, { action: 'accept', content: { scope: 'focused' } });
    assert.deepStrictEqual(
      await runtime.cancelSubagent('agent-acp-client-services', 'acp-child-session'),
      { cancelled: true, sessionId: 'acp-child-session' },
    );
    const longSubagentPrompt = runtime.prompt('agent-acp-client-services', 'long subagent');
    let longSubagentTool;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      longSubagentTool = runtime.getToolEntry('agent-acp-client-services', 'long-subagent-tool');
      if (longSubagentTool && runtime.getSubagentTranscriptSession(
        'agent-acp-client-services',
        'acp-long-child-session',
      )) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert(longSubagentTool);
    assert.strictEqual(
      runtime.getSubagentTranscriptSession('agent-acp-client-services', 'acp-long-child-session').state,
      'working',
    );
    const originalClientServicesCancel = clientServicesBinding.connection.cancel.bind(clientServicesBinding.connection);
    let longSubagentCancelRequests = 0;
    let longParentCancelRequests = 0;
    clientServicesBinding.connection.cancel = params => {
      if (params?.sessionId === 'acp-long-child-session') longSubagentCancelRequests += 1;
      if (params?.sessionId === clientServicesBinding.sessionId) longParentCancelRequests += 1;
      return originalClientServicesCancel(params);
    };
    assert.deepStrictEqual(
      await Promise.all([
        runtime.cancel('agent-acp-client-services'),
        runtime.cancelSubagent('agent-acp-client-services', 'acp-long-child-session'),
        runtime.cancelSubagent('agent-acp-client-services', 'acp-long-child-session'),
      ]),
      [
        true,
        { cancelled: true, sessionId: 'acp-long-child-session' },
        { cancelled: true, sessionId: 'acp-long-child-session' },
      ],
    );
    assert.strictEqual(longParentCancelRequests, 1, 'parent cancellation must issue one root provider request');
    assert.strictEqual(longSubagentCancelRequests, 1, 'duplicate Subagent cancels must join one provider request');
    assert.strictEqual((await longSubagentPrompt).stopReason, 'cancelled');
    const lateSubagentUpdate = runtime.clientHandlers(clientServicesBinding).sessionUpdate;
    lateSubagentUpdate({
      sessionId: 'acp-long-child-session',
      update: {
        sessionUpdate: 'agent_thought_chunk',
        messageId: 'late-long-child-thought',
        content: { type: 'text', text: 'Late provider update after cancellation.' },
      },
    });
    const cancelledSubagent = runtime.getSubagentTranscriptSession(
      'agent-acp-client-services',
      'acp-long-child-session',
    );
    assert.strictEqual(cancelledSubagent.state, 'idle');
    assert.strictEqual(cancelledSubagent.stopReason, 'cancelled');
    clientServicesBinding.connection.cancel = originalClientServicesCancel;
    clientServicesBinding.approvalMode = clientServicesApprovalMode;
    await assert.rejects(
      runtime.prompt('agent-acp-client-services', 'authentication error'),
      /401 Unauthorized/,
    );
    const failedSession = runtime.getSession('agent-acp-client-services');
    assert.strictEqual(failedSession.state, 'error');
    assert.strictEqual(failedSession.stopReason, 'error');
    assert.strictEqual(failedSession.errorKind, 'authentication');
    assert.strictEqual(failedSession.entries.at(-1).type, 'error');
    assert.strictEqual(failedSession.entries.at(-1).kind, 'authentication');
    assert.match(failedSession.entries.at(-1).message, /401 Unauthorized: sign in required/);
    assert.strictEqual(failedSession.entries.at(-1).status, 'failed');
    assert.strictEqual(failedSession.authMethods[0].id, 'fake-login');
    assert.deepStrictEqual(await runtime.authenticate('agent-acp-client-services', 'fake-login'), {
      authenticated: true,
      methodId: 'fake-login',
    });
    assert.deepStrictEqual(await runtime.logout('agent-acp-client-services'), { loggedOut: true });
    const authenticatedSession = runtime.getSession('agent-acp-client-services');
    assert.strictEqual(authenticatedSession.state, 'idle');
    assert.strictEqual(authenticatedSession.error, '');
    assert.strictEqual(authenticatedSession.stopReason, '');
    const bindingBeforeTerminalAuth = runtime.bindings.get('agent-acp-client-services');
    const revisionBeforeTerminalAuth = bindingBeforeTerminalAuth.sessionState.revision;
    const terminalAuthentication = await runtime.authenticate('agent-acp-client-services', 'fake-terminal-login');
    assert.strictEqual(terminalAuthentication.authenticated, false);
    await assert.rejects(
      runtime.prompt('agent-acp-client-services', 'must wait for terminal authentication'),
      /not ready/,
      'terminal authentication must retain its Agent reservation until restart completes',
    );
    await assert.rejects(
      runtime.cancel('agent-acp-client-services'),
      /not ready for cancellation/,
      'interrupt must not overlap the terminal authentication reservation',
    );
    let terminalAuthenticationSnapshot;
    for (let attempt = 0; attempt < 250; attempt += 1) {
      terminalAuthenticationSnapshot = runtime.getSession('agent-acp-client-services').authTerminal;
      if (terminalAuthenticationSnapshot?.terminal?.output?.includes('fake-login>')) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.match(terminalAuthenticationSnapshot.terminal.output, /fake-login>/);
    runtime.inputTerminal('agent-acp-client-services', terminalAuthentication.terminalId, 'approved\r');
    for (let attempt = 0; attempt < 500; attempt += 1) {
      if (runtime.bindings.get('agent-acp-client-services') !== bindingBeforeTerminalAuth
        && runtime.getSession('agent-acp-client-services').state === 'idle') break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.notStrictEqual(runtime.bindings.get('agent-acp-client-services'), bindingBeforeTerminalAuth);
    assert.strictEqual(runtime.getSession('agent-acp-client-services').state, 'idle');
    const reloadedAfterTerminalAuth = runtime.getTranscriptSession('agent-acp-client-services', {
      sinceRevision: revisionBeforeTerminalAuth,
    });
    assert.strictEqual(reloadedAfterTerminalAuth.delta, false);
    assert.strictEqual(reloadedAfterTerminalAuth.entries[0].content[0].text, 'rich timeline');
    fs.rmSync(clientServicesRoot, { recursive: true, force: true });

    const loadEventStart = emittedSessions.length;
    const loaded = await runtime.prepareAgent({
      agentId: 'agent-acp-load',
      provider: 'opencode',
      cwd: process.cwd(),
      env: process.env,
      sessionId: 'existing-session',
      approvalMode: 'full',
    });
    assert.strictEqual(loaded.historyMode, 'load');
    const history = runtime.getSession('agent-acp-load');
    assert.strictEqual(history.entries.length, 2);
    assert.strictEqual(history.entries[0].content[0].text, 'historical question');
    assert.strictEqual(history.entries[1].content[0].text, 'historical answer');
    assert.strictEqual(
      emittedSessions.slice(loadEventStart).filter(event => event.agentId === 'agent-acp-load').length,
      1,
      'history replay should publish one settled transcript invalidation instead of one event per entry',
    );

    const delayedLoadEventStart = emittedSessions.length;
    const delayedHistory = await runtime.prepareAgent({
      agentId: 'agent-acp-qoder-load',
      provider: 'qoder',
      cwd: process.cwd(),
      env: process.env,
      sessionId: 'delayed-history-session',
      approvalMode: 'full',
    });
    assert.strictEqual(delayedHistory.historyMode, 'load');
    const qoderHistory = runtime.getSession('agent-acp-qoder-load');
    assert.strictEqual(qoderHistory.entries.length, 2);
    assert.strictEqual(qoderHistory.entries[1].content[0].text, 'delayed historical answer');
    assert.strictEqual(
      emittedSessions.slice(delayedLoadEventStart).filter(event => event.agentId === 'agent-acp-qoder-load').length,
      1,
      'delayed history replay should also publish only its settled snapshot',
    );

    await runtime.prepareAgent({
      agentId: 'agent-acp-permission',
      provider: 'claude',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'approve',
    });
    const waiting = new Promise<{
      pendingPermission: {
        requestId: string;
        options: Array<{ optionId: string }>;
      };
    }>(resolve => {
      const listener = event => {
        if (event.agentId === 'agent-acp-permission' && event.state === 'waiting-for-permission') {
          runtime.off('agent-runtime', listener);
          resolve(event);
        }
      };
      runtime.on('agent-runtime', listener);
    });
    const permissionPrompt = runtime.prompt('agent-acp-permission', 'needs permission');
    const waitingEvent = await waiting;
    assert.strictEqual(waitingEvent.pendingPermission.options[0].optionId, 'allow');
    runtime.respondPermission(
      'agent-acp-permission',
      waitingEvent.pendingPermission.requestId,
      'allow'
    );
    assert.strictEqual((await permissionPrompt).stopReason, 'end_turn');

    const permissionBinding = runtime.bindings.get('agent-acp-permission');
    const request = {
      sessionId: 'acp-new-session',
      toolCall: { toolCallId: 'parallel-tool', title: 'Parallel request' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
    };
    assert.deepStrictEqual(await runtime.requestPermission(permissionBinding, {
      ...request,
      sessionId: 'unrelated-session',
    }), { outcome: { outcome: 'cancelled' } });
    assert.strictEqual(
      runtime.getSession('agent-acp-permission').pendingPermissions.length,
      0,
      'an unrelated ACP session must not create permission state on this binding',
    );
    const firstPermission = runtime.requestPermission(permissionBinding, request);
    const secondPermission = runtime.requestPermission(permissionBinding, {
      ...request,
      toolCall: { toolCallId: 'parallel-tool-2', title: 'Second request' },
    });
    const pending = runtime.getSession('agent-acp-permission').pendingPermissions;
    assert.strictEqual(pending.length, 2);
    runtime.respondPermission('agent-acp-permission', pending[0].requestId, 'allow');
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'waiting-for-permission');
    runtime.respondPermission('agent-acp-permission', pending[1].requestId, 'allow');
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'idle');

    const constrainedElicitation = runtime.requestElicitation(permissionBinding, {
      sessionId: permissionBinding.sessionId,
      mode: 'form',
      message: 'Release settings',
      requestedSchema: {
        type: 'object',
        required: ['tag', 'replicas', 'reviewers'],
        properties: {
          tag: { type: 'string', pattern: '^v\\d+$', minLength: 2, maxLength: 8 },
          replicas: { type: 'integer', minimum: 1, maximum: 5 },
          reviewers: { type: 'array', minItems: 1, maxItems: 2, items: { enum: ['a', 'b', 'c'] } },
        },
      },
    });
    const constrainedInput = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    assert.throws(
      () => runtime.respondElicitation('agent-acp-permission', constrainedInput.requestId, 'accept', {
        tag: 'latest', replicas: 0, reviewers: [],
      }),
      /invalid format|below the minimum|more selections/,
    );
    runtime.respondElicitation('agent-acp-permission', constrainedInput.requestId, 'accept', {
      tag: 'v2', replicas: 2, reviewers: ['a'],
    });
    assert.deepStrictEqual(await constrainedElicitation, {
      action: 'accept',
      content: { tag: 'v2', replicas: 2, reviewers: ['a'] },
    });
    await Promise.all([firstPermission, secondPermission]);

    const formElicitation = runtime.requestElicitation(permissionBinding, {
      sessionId: permissionBinding.sessionId,
      mode: 'form',
      message: 'Choose a release channel',
      requestedSchema: {
        type: 'object',
        required: ['channel', 'confirmed'],
        properties: {
          channel: { type: 'string', enum: ['stable', 'beta'] },
          confirmed: { type: 'boolean' },
        },
      },
    });
    const pendingInput = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'waiting-for-input');
    assert.strictEqual(pendingInput.mode, 'form');
    assert.throws(
      () => runtime.respondElicitation('agent-acp-permission', pendingInput.requestId, 'accept', { channel: 'stable' }),
      /required: confirmed/,
    );
    runtime.respondElicitation('agent-acp-permission', pendingInput.requestId, 'accept', {
      channel: 'stable',
      confirmed: true,
    });
    assert.deepStrictEqual(await formElicitation, {
      action: 'accept',
      content: { channel: 'stable', confirmed: true },
    });
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'idle');

    const requestScopedElicitation = runtime.requestElicitation(permissionBinding, {
      requestId: 42,
      mode: 'form',
      message: 'Authenticate before opening a session',
      requestedSchema: { type: 'object', properties: {} },
    });
    const requestScopedInput = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    assert.match(requestScopedInput.requestId, /^acp-elicitation-/);
    assert.strictEqual(requestScopedInput.protocolRequestId, 42);
    assert.strictEqual(requestScopedInput.origin, 'request');
    runtime.respondElicitation('agent-acp-permission', requestScopedInput.requestId, 'accept', {});
    assert.deepStrictEqual(await requestScopedElicitation, { action: 'accept', content: {} });
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'idle');

    const savedSessionId = permissionBinding.sessionId;
    permissionBinding.sessionId = '';
    permissionBinding.state = 'connecting';
    const authElicitation = runtime.requestElicitation(permissionBinding, {
      requestId: 'auth-request',
      mode: 'form',
      message: 'Authenticate',
      requestedSchema: { type: 'object', properties: {} },
    });
    const authInput = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    runtime.respondElicitation('agent-acp-permission', authInput.requestId, 'decline');
    assert.deepStrictEqual(await authElicitation, { action: 'decline' });
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'connecting');
    permissionBinding.sessionId = savedSessionId;
    permissionBinding.state = 'idle';

    const urlElicitation = runtime.requestElicitation(permissionBinding, {
      sessionId: permissionBinding.sessionId,
      mode: 'url',
      elicitationId: 'login-1',
      message: 'Sign in',
      url: 'https://example.com/login',
    });
    const pendingUrl = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    runtime.respondElicitation('agent-acp-permission', pendingUrl.requestId, 'accept');
    assert.deepStrictEqual(await urlElicitation, { action: 'accept' });
    assert.strictEqual(runtime.getSession('agent-acp-permission').activeElicitations[0].elicitationId, 'login-1');
    runtime.completeElicitation(permissionBinding, { elicitationId: 'login-1' });
    assert.strictEqual(runtime.getSession('agent-acp-permission').activeElicitations.length, 0);

    const cancelledInputController = new AbortController();
    const cancellableRequest = {
      sessionId: permissionBinding.sessionId, mode: 'form', message: 'Cancellable input',
      requestedSchema: { type: 'object', properties: {} },
    };
    const cancelledInput = runtime.requestElicitation(permissionBinding, cancellableRequest, cancelledInputController.signal);
    const cancelledInputId = runtime.getSession('agent-acp-permission').pendingElicitations[0].requestId;
    cancelledInputController.abort();
    assert.deepStrictEqual(await cancelledInput, { action: 'cancel' });
    assert.strictEqual(permissionBinding.elicitationResolvers.size, 0);
    assert.strictEqual(permissionBinding.interactionOrigins.size, 0);
    assert.throws(() => runtime.respondElicitation('agent-acp-permission', cancelledInputId, 'accept', {}), /no longer pending/);
    assert.deepStrictEqual(
      await runtime.requestElicitation(permissionBinding, cancellableRequest, cancelledInputController.signal),
      { action: 'cancel' },
    );
    assert.strictEqual(permissionBinding.pendingElicitations.size, 0, 'an already-cancelled request must not publish a card');
    const answerWinsController = new AbortController();
    const answeredInput = runtime.requestElicitation(permissionBinding, cancellableRequest, answerWinsController.signal);
    const answeredInputId = runtime.getSession('agent-acp-permission').pendingElicitations[0].requestId;
    runtime.respondElicitation('agent-acp-permission', answeredInputId, 'accept', {});
    answerWinsController.abort();
    assert.deepStrictEqual(await answeredInput, { action: 'accept', content: {} });

    // Exercise the real SDK request context over stdio. One permission and one
    // input are withdrawn while a different input and the prompt remain live.
    const cancellationPrompt = runtime.prompt('agent-acp-permission', 'request cancellation fixture');
    await waitForSteerTest(() => runtime.getSession('agent-acp-permission').pendingElicitations.length === 3, 'parallel cancellation inputs');
    const beforeWithdrawal = runtime.getSession('agent-acp-permission');
    assert.strictEqual(beforeWithdrawal.pendingPermissions.length, 1);
    const withdrawnId = beforeWithdrawal.pendingElicitations.find(input => input.message === 'Withdrawn question').requestId;
    const permissionId = beforeWithdrawal.pendingPermissions[0].requestId;
    const retainedId = beforeWithdrawal.pendingElicitations.find(input => input.message === 'Retained question').requestId;
    const barrierId = beforeWithdrawal.pendingElicitations.find(input => input.message === 'Ready to withdraw').requestId;
    runtime.respondElicitation('agent-acp-permission', barrierId, 'accept', {});
    await waitForSteerTest(() => {
      const snapshot = runtime.getSession('agent-acp-permission');
      return snapshot.pendingElicitations.length === 1 && snapshot.pendingPermissions.length === 0;
    }, 'request-scoped cancellation cleanup');
    assert.strictEqual(runtime.getSession('agent-acp-permission').pendingElicitations[0].requestId, retainedId);
    assert.strictEqual(permissionBinding.activeTurn?.phase, 'running');
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'working', 'pending questions do not suspend a live turn');
    assert.throws(() => runtime.respondElicitation('agent-acp-permission', withdrawnId, 'accept', {}), /no longer pending/);
    assert.throws(() => runtime.respondPermission('agent-acp-permission', permissionId, 'allow'), /no longer pending/);
    runtime.respondElicitation('agent-acp-permission', retainedId, 'accept', {});
    assert.strictEqual((await cancellationPrompt).stopReason, 'end_turn');
    assert.strictEqual(permissionBinding.permissionResolvers.size, 0);
    assert.strictEqual(permissionBinding.elicitationResolvers.size, 0);
    assert.strictEqual(permissionBinding.interactionOrigins.size, 0);
    assert.strictEqual(permissionBinding.sessionState.entries.find(entry => entry.id === withdrawnId)?.status, 'closed');
    assert.strictEqual(permissionBinding.sessionState.entries.find(entry => entry.id === retainedId)?.status, 'answered');
    assert.strictEqual(permissionBinding.sessionState.pendingQuestionEntries.size, 0);

    const deferredPrompt = await runtime.prompt('agent-acp-permission', '补充登录流程测试');
    assert.strictEqual(deferredPrompt.stopReason, 'end_turn');
    const deferredQuestion = runtime.getSession('agent-acp-permission').pendingElicitations[0];
    assert.ok(deferredQuestion, 'an unanswered request may survive a completed turn');
    await runtime.prompt('agent-acp-permission', 'Continue independently');
    assert.strictEqual(runtime.getSession('agent-acp-permission').pendingElicitations[0].requestId, deferredQuestion.requestId);
    runtime.respondElicitation('agent-acp-permission', deferredQuestion.requestId, 'accept', { scope: 'core' });
    assert.strictEqual(permissionBinding.sessionState.entries.find(entry => entry.id === deferredQuestion.requestId)?.status, 'answered');

    const cancelledPermission = runtime.requestPermission(permissionBinding, request);
    assert.strictEqual(runtime.getSession('agent-acp-permission').pendingPermissions.length, 1);
    assert.strictEqual(await runtime.cancel('agent-acp-permission'), true);
    assert.strictEqual(runtime.getSession('agent-acp-permission').pendingPermissions.length, 0);
    assert.strictEqual(runtime.getSession('agent-acp-permission').state, 'idle');
    assert.deepStrictEqual(await cancelledPermission, { outcome: { outcome: 'cancelled' } });

    const timeoutBinding = runtime.bindings.get('agent-acp-new');
    timeoutBinding.connection.cancel = () => new Promise(() => {});
    runtime.cancelTimeoutMs = 10;
    await assert.rejects(
      runtime.cancel('agent-acp-new'),
      /ACP session\/cancel timed out/,
    );
    assert.strictEqual(runtime.getSession('agent-acp-new').state, 'error');
    assert.strictEqual(runtime.getSession('agent-acp-new').stopReason, 'cancel_error');

    await runtime.prepareAgent({
      agentId: 'agent-acp-reconnect',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    await runtime.prompt('agent-acp-reconnect', 'before reconnect');
    const disconnectedBinding = runtime.bindings.get('agent-acp-reconnect');
    const disconnectedSessionId = disconnectedBinding.sessionId;
    const disconnectedRevision = disconnectedBinding.sessionState.revision;
    runtime.handleExit(disconnectedBinding, new Error('simulated adapter transport loss'));
    await assert.rejects(
      runtime.prompt('agent-acp-reconnect', 'must not use the dead binding'),
      /not ready/,
    );
    let stoppedProcessNotifications = 0;
    const reconnectOptions = {
      onProcessStopped() {
        stoppedProcessNotifications += 1;
      },
    };
    const [firstReconnect, joinedReconnect] = await Promise.all([
      runtime.reconnectAgent('agent-acp-reconnect', reconnectOptions),
      runtime.reconnectAgent('agent-acp-reconnect', reconnectOptions),
    ]);
    assert.strictEqual(firstReconnect.reconnected, true);
    assert.deepStrictEqual(joinedReconnect, firstReconnect, 'concurrent reconnects must join one replacement');
    assert.strictEqual(stoppedProcessNotifications, 1);
    const reconnectedSession = runtime.getSession('agent-acp-reconnect');
    assert.strictEqual(reconnectedSession.sessionId, disconnectedSessionId);
    assert.strictEqual(reconnectedSession.state, 'idle');
    assert(
      reconnectedSession.revision > disconnectedRevision,
      'history recovery must advance the transcript revision fence',
    );
    assert.strictEqual(
      (await runtime.prompt('agent-acp-reconnect', 'after reconnect')).stopReason,
      'end_turn',
      'a replacement binding must accept a new explicit prompt',
    );

    await runtime.prepareAgent({
      agentId: 'agent-acp-reconnect-before-exit-event',
      provider: 'codex',
      cwd: process.cwd(),
      env: process.env,
      approvalMode: 'full',
    });
    const transportFailedBinding = runtime.bindings.get('agent-acp-reconnect-before-exit-event');
    transportFailedBinding.connection.prompt = async () => {
      throw Object.assign(new Error('Opaque transport failure'), { code: 'ACP_TRANSPORT_CLOSED' });
    };
    await assert.rejects(
      runtime.prompt('agent-acp-reconnect-before-exit-event', 'transport fails before exit event'),
      /Opaque transport failure/,
    );
    assert.strictEqual(transportFailedBinding.exited, false);
    const recoveredBeforeExitEvent = await runtime.reconnectAgent('agent-acp-reconnect-before-exit-event');
    assert.strictEqual(recoveredBeforeExitEvent.reconnected, true);
    assert.strictEqual(runtime.getSession('agent-acp-reconnect-before-exit-event').state, 'idle');

    // Dynamic post-model reasoning reconciliation (e.g. agy Orchestrator drops thought_level;
    // Carbon/Opus/Sonnet advertise low/medium/high without xhigh).
    const dynamicBinding = runtime.bindings.get('agent-acp-new');
    const dynamicOrigProvider = dynamicBinding.provider;
    const dynamicOrigSetConfig = dynamicBinding.connection.setSessionConfigOption;
    const dynamicOrigOptions = JSON.parse(JSON.stringify(dynamicBinding.configOptions));
    const dynamicOrigOverrides = JSON.parse(JSON.stringify(dynamicBinding.restartOptions.configOverrides || []));
    try {
      dynamicBinding.provider = 'agy';
      let dynModel = 'gemini-4-neon';
      let dynThought = 'xhigh';
      const dynModels = [
        { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
        { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
        { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
      ];
      const buildDynOptions = () => {
        const opts: Array<Record<string, unknown>> = [
          { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: dynModel, options: dynModels },
        ];
        if (!dynModel.includes('orchestrator')) {
          const levels = dynModel === 'gemini-4-carbon'
            ? [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }]
            : [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }, { value: 'xhigh', name: 'Extra' }];
          if (!levels.some(l => l.value === dynThought)) dynThought = 'medium';
          opts.push({ id: 'thought_level', name: 'Thinking Level', category: 'thought_level', type: 'select', currentValue: dynThought, options: levels });
        }
        return opts;
      };
      dynamicBinding.configOptions = buildDynOptions();
      dynamicBinding.connection.setSessionConfigOption = async (request: { configId: string; value: string }) => {
        if (request.configId === 'model') {
          dynModel = request.value;
          return { configOptions: buildDynOptions() };
        }
        if (request.configId === 'thought_level') {
          if (dynModel.includes('orchestrator')) {
            throw new Error('ACP Agent did not advertise config option thought_level');
          }
          if (dynModel === 'gemini-4-carbon' && request.value === 'xhigh') {
            throw new Error('Thinking level "xhigh" is not offered for model "Gemini 4 Carbon"');
          }
          dynThought = request.value;
          return { configOptions: buildDynOptions() };
        }
        throw new Error(`Unexpected configId ${request.configId}`);
      };

      // 1. Switching to Orchestrator with a companion thought_level skips thought_level cleanly
      await runtime.setSessionConfigOptions('agent-acp-new', [
        { configId: 'model', value: 'gemini-pro-orchestrator-neon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      assert.strictEqual(dynModel, 'gemini-pro-orchestrator-neon');
      assert.strictEqual(
        dynamicBinding.restartOptions.configOverrides.some((entry: { configId: string }) => entry.configId === 'thought_level'),
        false,
        'switching to an Orchestrator model must clear stale thought_level overrides',
      );

      // 2. Standalone thought_level mutation while on Orchestrator must still reject
      await assert.rejects(
        runtime.setSessionConfigOption('agent-acp-new', 'thought_level', 'high'),
        /did not advertise config option thought_level/,
      );

      // 3. Switching FROM Orchestrator (no thought_level advertised) to Neon + xhigh succeeds in one batch
      await runtime.setSessionConfigOptions('agent-acp-new', [
        { configId: 'model', value: 'gemini-4-neon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      assert.strictEqual(dynModel, 'gemini-4-neon');
      assert.strictEqual(dynThought, 'xhigh');

      // 4. Switching from Neon (xhigh) to Carbon (caps at high) clamps xhigh -> high without error and reports appliedConfigOptions
      const carbonRes = await runtime.setSessionConfigOptions('agent-acp-new', [
        { configId: 'model', value: 'gemini-4-carbon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      assert.strictEqual(dynModel, 'gemini-4-carbon');
      assert.strictEqual(dynThought, 'high');
      assert.deepStrictEqual(carbonRes.appliedConfigOptions, [
        { configId: 'model', value: 'gemini-4-carbon', status: 'applied' },
        { configId: 'thought_level', appliedConfigId: 'thought_level', value: 'high', status: 'clamped' },
      ]);
      assert.strictEqual(
        dynamicBinding.restartOptions.configOverrides.find((entry: { configId: string }) => entry.configId === 'thought_level')?.value,
        'high',
      );

      // 5. Switching from Carbon (only low/medium/high) to Neon + xhigh succeeds in one batch and bumps session revision
      const revBefore = dynamicBinding.sessionState.revision;
      await runtime.setSessionConfigOptions('agent-acp-new', [
        { configId: 'model', value: 'gemini-4-neon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      assert.strictEqual(dynModel, 'gemini-4-neon');
      assert.strictEqual(dynThought, 'xhigh');
      assert(dynamicBinding.sessionState.revision > revBefore, 'semantic config change must bump session revision');

      // 6. Unknown garbage reasoning value is rejected and rolls back BOTH model AND original thought_level
      const origDynSetConfig = dynamicBinding.connection.setSessionConfigOption;
      dynamicBinding.connection.setSessionConfigOption = async (request: { configId: string; value: string }) => {
        if (request.configId === 'model') {
          dynModel = request.value;
          // Simulate a provider that resets thought_level to low whenever model switches
          dynThought = 'low';
          return { configOptions: buildDynOptions() };
        }
        return origDynSetConfig(request);
      };
      await assert.rejects(
        runtime.setSessionConfigOptions('agent-acp-new', [
          { configId: 'model', value: 'gemini-4-carbon' },
          { configId: 'thought_level', value: 'bogus-level' },
        ]),
        /did not confirm|not valid|Invalid|not offered/,
      );
      assert.strictEqual(dynModel, 'gemini-4-neon');
      assert.strictEqual(dynThought, 'xhigh', 'rollback must restore model first and then restore original thought_level');
      dynamicBinding.connection.setSessionConfigOption = origDynSetConfig;

      // 7. Busy-turn deferred switches across narrower/reasoning-less models succeed cleanly
      await runtime.setSessionConfigOptions('agent-acp-new', [
        { configId: 'model', value: 'gemini-4-carbon' },
        { configId: 'thought_level', value: 'high' },
      ]);
      const deferredFromCarbon = await runtime.deferSessionConfigChanges(dynamicBinding, [
        { configId: 'model', value: 'gemini-4-neon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      assert.deepStrictEqual(deferredFromCarbon.deferredConfigOptions, [
        { configId: 'model', value: 'gemini-4-neon' },
        { configId: 'thought_level', value: 'xhigh' },
      ]);
      const deferredToOrch = await runtime.deferSessionConfigChanges(dynamicBinding, [
        { configId: 'model', value: 'gemini-pro-orchestrator-neon' },
      ]);
      assert.deepStrictEqual(deferredToOrch.deferredConfigOptions, [
        { configId: 'model', value: 'gemini-pro-orchestrator-neon' },
      ]);
      dynamicBinding.deferredConfigChanges.clear();

      // 8. Prompt admission flushes a second deferred choice queued during an active flush,
      // and rejects admission when a deferred config flush fails.
      let releaseFirstFlush!: () => void;
      let firstFlushStarted!: () => void;
      const firstFlushReady = new Promise<void>(resolve => { firstFlushStarted = resolve; });
      const origPromptConn = dynamicBinding.connection.prompt;
      let promptSawModel = '';
      dynamicBinding.connection.prompt = async () => {
        promptSawModel = dynModel;
        return { stopReason: 'end_turn' };
      };
      dynamicBinding.connection.setSessionConfigOption = async (request: { configId: string; value: string }) => {
        if (request.configId === 'model' && request.value === 'gemini-4-carbon' && !promptSawModel) {
          await new Promise<void>(resolve => {
            releaseFirstFlush = resolve;
            firstFlushStarted();
          });
        }
        return origDynSetConfig(request);
      };
      await runtime.setSessionConfigOptions('agent-acp-new', [{ configId: 'model', value: 'gemini-4-neon' }]);
      await runtime.deferSessionConfigChanges(dynamicBinding, [{ configId: 'model', value: 'gemini-4-carbon' }]);
      void runtime.flushDeferredSessionChanges(dynamicBinding);
      await firstFlushReady;
      await runtime.setSessionConfigOptions('agent-acp-new', [{ configId: 'model', value: 'gemini-4-hydrogen' }]);
      const admittedPrompt = runtime.prompt('agent-acp-new', 'verify queued deferred model');
      releaseFirstFlush();
      await admittedPrompt;
      assert.strictEqual(promptSawModel, 'gemini-4-hydrogen', 'prompt must apply queued second deferred model before running');

      // Deferred flush failure must block next prompt admission instead of running on stale model
      dynamicBinding.connection.setSessionConfigOption = async () => {
        throw new Error('simulated provider outage');
      };
      await runtime.deferSessionConfigChanges(dynamicBinding, [{ configId: 'model', value: 'gemini-4-carbon' }]);
      await runtime.flushDeferredSessionChanges(dynamicBinding);
      await dynamicBinding.deferredConfigFlush;
      await assert.rejects(
        runtime.prompt('agent-acp-new', 'must not run on stale model'),
        /Deferred session change was not applied/,
      );
      dynamicBinding.error = '';
      dynamicBinding.connection.prompt = origPromptConn;
      dynamicBinding.connection.setSessionConfigOption = origDynSetConfig;
    } finally {
      dynamicBinding.provider = dynamicOrigProvider;
      dynamicBinding.connection.setSessionConfigOption = dynamicOrigSetConfig;
      dynamicBinding.configOptions = dynamicOrigOptions;
      dynamicBinding.restartOptions = { ...dynamicBinding.restartOptions, configOverrides: dynamicOrigOverrides };
    }
  } finally {
    await runtime.dispose();
    fs.rmSync(testProviderHomesRoot, { recursive: true, force: true });
  }

  if (process.platform !== 'win32') {
    const descendantPidFile = path.join(os.tmpdir(), `farming-acp-descendant-${process.pid}-${Date.now()}.pid`);
    const processTreeRuntime = new AcpRuntime({
      resolveLaunch() {
        return { command: process.execPath, args: ['--import', require.resolve('tsx'), fixture], version: 'test' };
      },
    });
    try {
      await processTreeRuntime.prepareAgent({
        agentId: 'agent-acp-process-tree',
        provider: 'codex',
        cwd: process.cwd(),
        env: {
          ...process.env,
          FARMING_TEST_ACP_DESCENDANT_PID_FILE: descendantPidFile,
        },
        approvalMode: 'full',
      });
      const descendantPid = Number(fs.readFileSync(descendantPidFile, 'utf8'));
      assert(Number.isInteger(descendantPid) && descendantPid > 0);
      await processTreeRuntime.dispose();
      assert.strictEqual(processTreeRuntime.bindings.has('agent-acp-process-tree'), false);
      assertProcessIsNotLive(
        descendantPid,
        'verified ACP cleanup must stop descendants in the adapter process group',
      );
    } finally {
      await processTreeRuntime.dispose();
      fs.rmSync(descendantPidFile, { force: true });
    }
  }

  console.log('ACP runtime tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
