const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { encodeProviderSessionKey } = require('../../shared/provider-session-identity.js');
const { AgentManager } = require('../agent-manager.cjs');
const { createTestAgentManager } = require('./helpers/test-acp-runtime.ts');
const { activeLifecycleOperation } = require('../agent-lifecycle-journal.cjs');

async function run() {
  const providerHistoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-session-archive-'));
  const appended = [];
  const codexArchiveCalls = [];
  const persistedSessionPatches = [];
  const unverifiableRuntimeIds = new Set();
  let resolveCodexArchive;
  const settings = {
    mainPageSessionKeys: [
      encodeProviderSessionKey('codex', 'archive-session', 'default'),
      encodeProviderSessionKey('codex', 'other-session', 'default'),
    ],
  };
  const manager = createTestAgentManager(AgentManager, {
    getWorkspace() {
      return process.cwd();
    },
    getHeartbeatInterval() {
      return 1000;
    },
    getCodingAgentEngine() {
      return 'local';
    },
    getVtBaseUrl() {
      return 'http://localhost:4020';
    },
    getTaskHistory() {
      return [];
    },
    getSettings() {
      return settings;
    },
    updateSettings(patch) {
      Object.assign(settings, patch);
    },
    appendTaskHistory(entry) {
      appended.push(entry);
    },
    ensureAgentSessionRecord(agent, patch) {
      persistedSessionPatches.push({ agentId: agent.id, patch });
      return agent.persistentSessionId || `fsess_${agent.id}`;
    },
  }, {
    archiveCodexSession(sessionId, session) {
      codexArchiveCalls.push({ sessionId, session });
      return new Promise(resolve => {
        resolveCodexArchive = resolve;
      });
    },
  });

  manager.engineBridge.getEngine = () => ({
    killSession: async () => {},
    getSessionState: async agentId => {
      if (unverifiableRuntimeIds.has(agentId)) {
        throw new Error('runtime state unavailable');
      }
      return null;
    },
  });

  manager.findRuntimeSwitchSession = async () => null;
  try {
    const now = Date.now();
    const zombieMs = AgentManager.ZOMBIE_IDLE_MS;

    manager.mainAgentIdentity.setCurrent('main-1');
    manager.agents.set('main-1', {
      id: 'main-1',
      command: 'bash',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: '',
    });
    manager.activityTracker.record('main-1', now - zombieMs - 1000);

    manager.agents.set('sub-zombie', {
      id: 'sub-zombie',
      command: 'codex',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'zombie target',
    });
    manager.activityTracker.record('sub-zombie', now - zombieMs - 1000);

    await manager.cleanupZombieAgents();

    assert.strictEqual(manager.agents.has('sub-zombie'), false, 'zombie sub agent should be killed');
    assert.strictEqual(manager.agents.has('main-1'), true, 'main agent should never be auto-killed');
    assert.strictEqual(manager.taskHistoryStore.list().length, 1, 'zombie kill should create one history entry');
    assert.strictEqual(manager.taskHistoryStore.list()[0].reason, 'zombie-cleanup');
    assert.strictEqual(appended.length, 1, 'history should be persisted through config manager');

    manager.agents.set('sub-manual', {
      id: 'sub-manual',
      command: 'claude',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'manual target',
    });
    manager.activityTracker.record('sub-manual', now);

    await manager.killAgent('sub-manual');
    assert.strictEqual(manager.taskHistoryStore.list().length, 2, 'manual kill should also be archived');
    assert.strictEqual(manager.taskHistoryStore.list()[0].reason, 'manual-kill');

    manager.agents.set('sub-archive', {
      id: 'sub-archive',
      command: 'codex',
      cwd: '/repo/deep',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'codex-history:019f0000-0000-7000-8000-000000000001',
      providerSessionProvider: 'codex',
      providerSessionId: 'archive-session',
      providerSessionKey: encodeProviderSessionKey('codex', 'archive-session', 'default'),
      providerHomePath: '/home/farming/.codex',
      customTitle: 'Named archive run',
      task: 'archive target',
    });
    manager.activityTracker.record('sub-archive', now);

    let committedArchiveUpdates = 0;
    let committedArchiveIncludedMainPageChange = false;
    const observeCommittedArchive = (change) => {
      if (manager.agents.get('sub-archive')?.archived === true) {
        committedArchiveUpdates += 1;
        if (change?.mainPageSessionKeysChanged === true) {
          committedArchiveIncludedMainPageChange = true;
        }
      }
    };
    manager.on('update', observeCommittedArchive);
    const archivedPromise = manager.archiveAgent('sub-archive');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(codexArchiveCalls, [{
      sessionId: 'archive-session',
      session: {
        cliVersion: '',
        cwd: '/repo/deep',
        workspace: '/repo',
        providerHomePath: '/home/farming/.codex',
      },
    }], 'manual Codex archive should durably wait for provider archive');
    assert.strictEqual(
      manager.agents.get('sub-archive')?.archived,
      true,
      'the locally committed archive should be visible before the provider command settles',
    );
    assert.strictEqual(
      committedArchiveUpdates,
      1,
      'the locally committed archive should immediately publish an authoritative state update',
    );
    assert.strictEqual(
      committedArchiveIncludedMainPageChange,
      true,
      'the locally committed archive update must carry mainPageSessionKeysChanged atomically',
    );
    manager.off('update', observeCommittedArchive);
    resolveCodexArchive({ archived: true });
    const archived = await archivedPromise;
    assert.strictEqual(archived.error, undefined);
    assert.strictEqual(archived.archived, true);
    assert.strictEqual(archived.removed, true);
    assert.deepStrictEqual(archived.removedMainPageSessionKeys, [encodeProviderSessionKey('codex', 'archive-session', 'default')]);
    assert.deepStrictEqual(
      settings.mainPageSessionKeys,
      [encodeProviderSessionKey('codex', 'other-session', 'default')],
      'archiving a recoverable agent should remove its main-page membership so restart cannot resume it'
    );
    settings.mainPageSessionKeys = [
      encodeProviderSessionKey('claude', 'key-only-session', 'default'),
      ...settings.mainPageSessionKeys,
    ];
    assert.deepStrictEqual(
      manager.mainPageSessionIndex.removeAgents([
        { providerSessionKey: encodeProviderSessionKey('claude', 'key-only-session', 'default') },
      ]),
      [encodeProviderSessionKey('claude', 'key-only-session', 'default')],
      'archive cleanup should also understand legacy agents that only carry providerSessionKey'
    );
    assert.deepStrictEqual(
      manager.mainPageSessionIndex.removeAgents([
        { providerSessionKey: encodeProviderSessionKey('claude', 'not-present', 'default') },
      ]),
      [],
      'archive cleanup should only report session keys that were actually removed from settings'
    );
    assert.deepStrictEqual(settings.mainPageSessionKeys, [encodeProviderSessionKey('codex', 'other-session', 'default')]);
    assert.strictEqual(manager.agents.has('sub-archive'), false, 'archived live agents should leave live state');
    assert.strictEqual(manager.taskHistoryStore.list().length, 3, 'archive should create a history run');
    assert.strictEqual(manager.taskHistoryStore.list()[0].reason, 'manual-archive');
    assert.strictEqual(manager.taskHistoryStore.list()[0].projectWorkspace, '/repo');
    assert.strictEqual(manager.taskHistoryStore.list()[0].title, 'Named archive run');
    assert.strictEqual(manager.taskHistoryStore.list()[0].customTitle, 'Named archive run');

    const providerArchiveCallsBeforeFreshArchive = codexArchiveCalls.length;
    manager.agents.set('fresh-codex-acp', {
      id: 'fresh-codex-acp',
      command: 'codex',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: '019f0000-0000-7000-8000-000000000010',
      providerSessionKey: encodeProviderSessionKey('codex', '019f0000-0000-7000-8000-000000000010', 'default'),
      providerSessionMaterialized: false,
      providerSessionTemporary: false,
      task: 'fresh Codex ACP session',
    });
    const freshArchive = await manager.archiveAgent('fresh-codex-acp', { recordHistory: false });
    assert.strictEqual(freshArchive.error, undefined);
    assert.strictEqual(freshArchive.archived, true);
    assert.strictEqual(
      codexArchiveCalls.length,
      providerArchiveCallsBeforeFreshArchive,
      'a fresh Codex ACP session without a submitted message must not invoke codex archive',
    );

    const runtimeArchiveOrder = [];
    const originalRuntimeArchive = manager.acpRuntime.archiveSession;
    const originalRuntimeRelease = manager.acpRuntime.unregisterAgentAndWait;
    manager.acpRuntime.archiveSession = async id => {
      runtimeArchiveOrder.push(`archive:${id}`);
      if (id === 'runtime-archive-failure') throw new Error('writer refused archive');
      return true;
    };
    manager.acpRuntime.unregisterAgentAndWait = async id => {
      runtimeArchiveOrder.push(`release:${id}`);
      return true;
    };
    for (const id of ['runtime-archive-success', 'runtime-archive-failure']) {
      manager.agents.set(id, {
        id, command: 'codex', cwd: '/repo', projectWorkspace: '/repo',
        status: 'running', engineName: 'local', agentRuntimeMode: 'acp',
        providerSessionProvider: 'codex', providerSessionId: id,
        providerSessionMaterialized: true, providerSessionTemporary: false,
      });
    }
    const archiveCallsBeforeRuntimeArchive = codexArchiveCalls.length;
    const runtimeArchived = await manager.archiveAgent('runtime-archive-success', { recordHistory: false });
    assert.strictEqual(runtimeArchived.error, undefined);
    assert.strictEqual(runtimeArchived.archived, true);
    const runtimeFailed = await manager.archiveAgent('runtime-archive-failure', { recordHistory: false });
    assert.match(runtimeFailed.error, /writer refused archive/);
    assert.strictEqual(manager.agents.has('runtime-archive-failure'), true);
    assert.notStrictEqual(manager.agents.get('runtime-archive-failure').archived, true);
    assert.deepStrictEqual(runtimeArchiveOrder, [
      'archive:runtime-archive-success', 'release:runtime-archive-success',
      'archive:runtime-archive-failure',
    ]);
    assert.strictEqual(codexArchiveCalls.length, archiveCallsBeforeRuntimeArchive,
      'owner archive success or failure must not replay through an external CLI');
    manager.findRuntimeSwitchSession = async () => ({ archived: true });
    const reconciled = await manager.archiveAgent('runtime-archive-failure', { recordHistory: false });
    assert.strictEqual(reconciled.error, undefined);
    assert.deepStrictEqual(runtimeArchiveOrder, [
      'archive:runtime-archive-success', 'release:runtime-archive-success',
      'archive:runtime-archive-failure', 'release:runtime-archive-failure',
    ], 'an uncertain archive that committed must be reconciled, not replayed');
    manager.findRuntimeSwitchSession = async () => null;
    manager.acpRuntime.archiveSession = originalRuntimeArchive;
    manager.acpRuntime.unregisterAgentAndWait = originalRuntimeRelease;

    const archiveCodexSession = manager.archiveCodexSession;
    manager.archiveCodexSession = async () => ({ error: 'simulated provider archive failure' });
    manager.agents.set('provider-archive-retry', {
      id: 'provider-archive-retry',
      command: 'codex',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: 'provider-archive-retry',
      providerSessionKey: encodeProviderSessionKey('codex', 'provider-archive-retry', 'default'),
      task: 'provider archive retry',
    });
    const historyBeforeProviderRetry = manager.taskHistoryStore.list().length;
    const failedProviderArchive = await manager.archiveAgent('provider-archive-retry', { recordHistory: false });
    assert.strictEqual(failedProviderArchive.archived, true);
    assert.strictEqual(failedProviderArchive.providerArchived, false);
    assert.match(failedProviderArchive.error, /provider archive failure/i);
    assert.strictEqual(manager.agents.has('provider-archive-retry'), true);
    assert.strictEqual(activeLifecycleOperation(manager.agents.get('provider-archive-retry')).state, 'blocked');
    manager.archiveCodexSession = async () => ({ archived: true });
    const retriedProviderArchive = await manager.archiveAgent('provider-archive-retry');
    assert.strictEqual(retriedProviderArchive.error, undefined);
    assert.strictEqual(retriedProviderArchive.archived, true);
    assert.strictEqual(manager.agents.has('provider-archive-retry'), false);
    assert.strictEqual(
      manager.taskHistoryStore.list().length,
      historyBeforeProviderRetry,
      'retrying only the provider phase must not append duplicate run history',
    );
    manager.archiveCodexSession = archiveCodexSession;
    const providerMutationOrder = [];
    let releaseQueuedArchive;
    const queuedArchive = manager.providerSessionMutationCoordinator.run({
      provider: 'codex',
      homeId: 'default',
      sessionId: 'ordered-session',
      type: 'archive',
      operation: async () => {
        providerMutationOrder.push('archive-start');
        await new Promise(resolve => { releaseQueuedArchive = resolve; });
        providerMutationOrder.push('archive-end');
      },
    });
    await new Promise(resolve => setImmediate(resolve));
    const queuedUnarchive = manager.providerSessionMutationCoordinator.run({
      provider: 'codex',
      homeId: 'default',
      sessionId: 'ordered-session',
      type: 'unarchive',
      operation: async () => {
        providerMutationOrder.push('unarchive');
      },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(providerMutationOrder, ['archive-start']);
    releaseQueuedArchive();
    await Promise.all([queuedArchive, queuedUnarchive]);
    assert.deepStrictEqual(providerMutationOrder, ['archive-start', 'archive-end', 'unarchive']);

    const detachedSessionId = '019f0000-0000-7000-8000-000000000020';
    const detachedSessionsDir = path.join(providerHistoryRoot, 'sessions', '2026', '08', '20');
    fs.mkdirSync(detachedSessionsDir, { recursive: true });
    fs.writeFileSync(
      path.join(detachedSessionsDir, `rollout-2026-08-20T10-00-00-${detachedSessionId}.jsonl`),
      JSON.stringify({
        timestamp: '2026-08-20T02:00:00.000Z',
        type: 'session_meta',
        payload: { id: detachedSessionId, cwd: '/repo/detached', source: 'cli' },
      }),
    );
    const originalArchiveCodexSession = manager.archiveCodexSession;
    const detachedArchiveCalls = [];
    manager.archiveCodexSession = async (sessionId, session) => {
      detachedArchiveCalls.push({ sessionId, session });
      return { archived: true };
    };
    settings.mainPageSessionKeys = [
      encodeProviderSessionKey('codex', detachedSessionId, 'review'),
      ...settings.mainPageSessionKeys,
    ];
    manager.agents.set('stopped-detached-session', {
      id: 'stopped-detached-session',
      command: 'codex',
      cwd: '/repo/detached',
      output: '',
      status: 'stopped',
      engineName: 'local',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: detachedSessionId,
      providerSessionKey: encodeProviderSessionKey('codex', detachedSessionId, 'review'),
      providerHomeId: 'review',
      providerSessionTemporary: false,
      task: 'stopped detached session',
    });
    const originalArchiveAgent = manager.archiveAgent.bind(manager);
    manager.agents.set('detached-child', { id: 'detached-child', status: 'stopped',
      subagentParentSessionKey: encodeProviderSessionKey('codex', detachedSessionId, 'review'),
      providerSessionKey: encodeProviderSessionKey('codex', 'detached-child', 'review'),
    });
    let rejectChildArchive = true;
    manager.archiveAgent = async (id, options) => {
      if (id !== 'detached-child') return originalArchiveAgent(id, options);
      assert.strictEqual(options.scheduleProviderArchive, true, 'parent metadata-only options cannot skip child provider archival');
      assert.strictEqual(detachedArchiveCalls.length, 0, 'history archive must process children before the provider parent');
      if (rejectChildArchive) return { error: 'child archive rejected' };
      manager.agents.delete(id);
      return { archived: true };
    };
    const rejectedParentArchive = await manager.archiveProviderSessionByIdentity('codex', detachedSessionId, {
      providerHomeId: 'review', providerHomes: { codex: [{ id: 'review', path: providerHistoryRoot }] },
    });
    assert.match(rejectedParentArchive.error, /child archive rejected/);
    assert.strictEqual(detachedArchiveCalls.length, 0);
    rejectChildArchive = false;
    const detachedArchive = await manager.archiveProviderSessionByIdentity(
      'codex',
      detachedSessionId,
      {
        providerHomeId: 'review',
        providerHomes: { codex: [{ id: 'review', path: providerHistoryRoot }] },
      },
    );
    manager.archiveAgent = originalArchiveAgent;
    assert.deepStrictEqual(detachedArchive, { archived: true, providerArchived: true });
    assert.strictEqual(detachedArchiveCalls.length, 1);
    assert.strictEqual(detachedArchiveCalls[0].sessionId, detachedSessionId);
    assert.strictEqual(detachedArchiveCalls[0].session.providerHomePath, providerHistoryRoot);
    assert.strictEqual(manager.agents.has('stopped-detached-session'), false);
    assert(!settings.mainPageSessionKeys.includes(encodeProviderSessionKey('codex', detachedSessionId, 'review')));

    manager.agents.set('claimed-detached-session', {
      id: 'claimed-detached-session',
      command: 'codex',
      cwd: '/repo/detached',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: detachedSessionId,
      providerHomeId: 'review',
      providerSessionTemporary: false,
      task: 'claimed detached session',
    });
    const claimedArchive = await manager.archiveProviderSessionByIdentity(
      'codex',
      detachedSessionId,
      { providerHomeId: 'review' },
    );
    assert.strictEqual(claimedArchive.status, 409);
    assert.match(claimedArchive.error, /currently running/i);
    assert.strictEqual(detachedArchiveCalls.length, 1, 'a claimed session must not reach Provider Archive');
    manager.agents.delete('claimed-detached-session');
    manager.archiveCodexSession = originalArchiveCodexSession;

    let missingUndoCommitted = false;
    const missingUndo = await manager.unarchiveProviderSessionByIdentity(
      'codex',
      '019f0000-0000-7000-8000-000000000099',
      {
        providerHomeId: 'review',
        providerHomes: { codex: [{ id: 'review', path: providerHistoryRoot }] },
        commitMainPageMembership: () => { missingUndoCommitted = true; },
      },
    );
    assert.strictEqual(missingUndo.status, 404);
    assert.match(missingUndo.error, /not found/i);
    assert.strictEqual(missingUndoCommitted, false, 'Undo must not restore membership for a missing exact session');

    const interleavedSessionId = '019f0000-0000-7000-8000-000000000021';
    const interleavedArchivedDir = path.join(providerHistoryRoot, 'archived_sessions');
    const interleavedActiveDir = path.join(providerHistoryRoot, 'sessions', '2026', '08', '21');
    const interleavedFileName = `rollout-2026-08-21T10-00-00-${interleavedSessionId}.jsonl`;
    const interleavedArchivedFile = path.join(interleavedArchivedDir, interleavedFileName);
    const interleavedActiveFile = path.join(interleavedActiveDir, interleavedFileName);
    fs.mkdirSync(interleavedArchivedDir, { recursive: true });
    fs.mkdirSync(interleavedActiveDir, { recursive: true });
    fs.writeFileSync(
      interleavedArchivedFile,
      JSON.stringify({
        timestamp: '2026-08-21T02:00:00.000Z',
        type: 'session_meta',
        payload: { id: interleavedSessionId, cwd: '/repo/interleaved', source: 'cli' },
      }),
    );
    const interleavedOrder = [];
    let releaseInterleavedUndo;
    let markInterleavedUndoStarted;
    const interleavedUndoStarted = new Promise(resolve => { markInterleavedUndoStarted = resolve; });
    const interleavedUndoGate = new Promise(resolve => { releaseInterleavedUndo = resolve; });
    const savedArchiveCodexSession = manager.archiveCodexSession;
    const savedUnarchiveCodexSession = manager.unarchiveCodexSession;
    let interleavedMembership = false;
    manager.unarchiveCodexSession = async () => {
      interleavedOrder.push('provider-unarchive-start');
      markInterleavedUndoStarted();
      await interleavedUndoGate;
      fs.renameSync(interleavedArchivedFile, interleavedActiveFile);
      interleavedOrder.push('provider-unarchive-end');
      return { unarchived: true };
    };
    manager.archiveCodexSession = async () => {
      interleavedOrder.push('provider-archive');
      fs.renameSync(interleavedActiveFile, interleavedArchivedFile);
      return { archived: true };
    };
    const interleavedUndo = manager.unarchiveProviderSessionByIdentity(
      'codex',
      interleavedSessionId,
      {
        providerHomeId: 'review',
        providerHomes: { codex: [{ id: 'review', path: providerHistoryRoot }] },
        commitMainPageMembership: () => {
          interleavedMembership = true;
          interleavedOrder.push('undo-membership');
        },
      },
    );
    await interleavedUndoStarted;
    const interleavedArchive = manager.archiveProviderSessionByIdentity(
      'codex',
      interleavedSessionId,
      {
        providerHomeId: 'review',
        providerHomes: { codex: [{ id: 'review', path: providerHistoryRoot }] },
        commitMainPageMembership: () => {
          interleavedMembership = false;
          interleavedOrder.push('archive-membership');
        },
      },
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(interleavedOrder, ['provider-unarchive-start']);
    releaseInterleavedUndo();
    const [interleavedUndoResult, interleavedArchiveResult] = await Promise.all([
      interleavedUndo,
      interleavedArchive,
    ]);
    assert.strictEqual(interleavedUndoResult.error, undefined);
    assert.strictEqual(interleavedArchiveResult.error, undefined);
    assert.deepStrictEqual(interleavedOrder, [
      'provider-unarchive-start',
      'provider-unarchive-end',
      'undo-membership',
      'provider-archive',
      'archive-membership',
    ]);
    assert.strictEqual(interleavedMembership, false);
    assert.strictEqual(fs.existsSync(interleavedArchivedFile), true);
    assert.strictEqual(fs.existsSync(interleavedActiveFile), false);
    manager.archiveCodexSession = savedArchiveCodexSession;
    manager.unarchiveCodexSession = savedUnarchiveCodexSession;

    settings.mainPageSessionKeys = [
      encodeProviderSessionKey('codex', 'rollback-session', 'default'),
      ...settings.mainPageSessionKeys,
    ];
    manager.agents.set('project-rollback', {
      id: 'project-rollback',
      command: 'codex',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'codex-history:rollback-session',
      providerSessionProvider: 'codex',
      providerSessionId: 'rollback-session',
      providerSessionKey: encodeProviderSessionKey('codex', 'rollback-session', 'default'),
      persistentSessionId: 'fsess_project-rollback',
      task: 'failed Project transition',
    });
    const historyBeforeRollback = manager.taskHistoryStore.list().length;
    const archiveCallsBeforeRollback = codexArchiveCalls.length;
    const rollbackArchive = await manager.archiveAgent('project-rollback', {
      reason: 'project-mount-failed',
      recordHistory: false,
      requireEngineExit: true,
      scheduleProviderArchive: false,
    });
    assert.strictEqual(rollbackArchive.error, undefined);
    assert.strictEqual(manager.agents.has('project-rollback'), false);
    assert.strictEqual(manager.taskHistoryStore.list().length, historyBeforeRollback, 'failed Project admission should not create a completed run');
    assert.strictEqual(codexArchiveCalls.length, archiveCallsBeforeRollback, 'failed Project admission should not archive the provider conversation');
    assert(!settings.mainPageSessionKeys.includes(encodeProviderSessionKey('codex', 'rollback-session', 'default')));
    assert.strictEqual(persistedSessionPatches.at(-1).agentId, 'project-rollback');
    assert.deepStrictEqual(
      {
        visibleOnMainPage: persistedSessionPatches.at(-1).patch.visibleOnMainPage,
        archived: persistedSessionPatches.at(-1).patch.archived,
        runtimeAgentId: persistedSessionPatches.at(-1).patch.runtimeAgentId,
      },
      { visibleOnMainPage: false, archived: true, runtimeAgentId: '' },
      'verified rollback should tombstone the durable Farming session so restart cannot revive it',
    );

    manager.agents.set('shell-archive', {
      id: 'shell-archive',
      command: 'bash',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'temporary shell',
    });
    manager.activityTracker.record('shell-archive', now);

    const archivedShell = await manager.archiveAgent('shell-archive');
    assert.strictEqual(archivedShell.error, undefined);
    assert.strictEqual(archivedShell.archived, true);
    assert.strictEqual(manager.agents.has('shell-archive'), false, 'archived shell agents should be destroyed');
    assert.strictEqual(manager.taskHistoryStore.list().length, 3, 'manual shell archive should not create a history run');
    assert.strictEqual(appended.length, 3, 'manual shell archive should not be persisted to task history');

    manager.agents.set('shell-kill', {
      id: 'shell-kill',
      command: 'zsh',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'control-cli',
      task: 'temporary shell kill',
    });
    manager.activityTracker.record('shell-kill', now);

    await manager.killAgent('shell-kill');
    assert.strictEqual(manager.agents.has('shell-kill'), false, 'killed shell agents should be destroyed');
    assert.strictEqual(manager.taskHistoryStore.list().length, 3, 'manual shell kill should not create a history run');
    assert.strictEqual(appended.length, 3, 'manual shell kill should not be persisted to task history');

    manager.agents.set('unverifiable-kill', {
      id: 'unverifiable-kill',
      command: 'codex',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'must remain live until exit is proven',
    });
    unverifiableRuntimeIds.add('unverifiable-kill');
    const historyBeforeUnverifiableKill = manager.taskHistoryStore.list().length;
    const unverifiableKill = await manager.killAgent('unverifiable-kill');
    assert.match(unverifiableKill.error, /runtime state unavailable/);
    assert.strictEqual(
      manager.agents.has('unverifiable-kill'),
      true,
      'kill must retain the live Agent when runtime exit cannot be verified',
    );
    assert.strictEqual(
      manager.taskHistoryStore.list().length,
      historyBeforeUnverifiableKill,
      'an unverified kill must not record a completed history run',
    );

    settings.mainPageSessionKeys = [
      encodeProviderSessionKey('codex', 'unverifiable-archive', 'default'),
      ...settings.mainPageSessionKeys,
    ];
    manager.agents.set('unverifiable-archive', {
      id: 'unverifiable-archive',
      command: 'codex',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'codex-history:unverifiable-archive',
      providerSessionProvider: 'codex',
      providerSessionId: 'unverifiable-archive',
      providerSessionKey: encodeProviderSessionKey('codex', 'unverifiable-archive', 'default'),
      task: 'archive must wait for runtime exit proof',
    });
    unverifiableRuntimeIds.add('unverifiable-archive');
    const persistedPatchesBeforeUnverifiableArchive = persistedSessionPatches.length;
    const providerArchiveCallsBeforeUnverifiableArchive = codexArchiveCalls.length;
    const unverifiableArchive = await manager.archiveAgent('unverifiable-archive');
    assert.match(unverifiableArchive.error, /runtime state unavailable/);
    assert.strictEqual(manager.agents.has('unverifiable-archive'), true);
    assert(
      settings.mainPageSessionKeys.includes(encodeProviderSessionKey('codex', 'unverifiable-archive', 'default')),
      'failed archive must preserve main-page membership',
    );
    assert.strictEqual(
      persistedSessionPatches.length,
      persistedPatchesBeforeUnverifiableArchive + 2,
      'failed archive must persist pending then blocked WAL states',
    );
    assert.strictEqual(activeLifecycleOperation(manager.agents.get('unverifiable-archive')).state, 'blocked');
    assert.strictEqual(
      codexArchiveCalls.length,
      providerArchiveCallsBeforeUnverifiableArchive,
      'failed local archive must not schedule provider archive',
    );

    manager.agents.set('history-write-failure', {
      id: 'history-write-failure',
      command: 'codex',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'history persistence failure',
    });
    const appendTaskHistory = manager.configManager.appendTaskHistory;
    manager.configManager.appendTaskHistory = () => {
      throw new Error('history disk unavailable');
    };
    const historyWriteFailureKill = await manager.killAgent('history-write-failure');
    manager.configManager.appendTaskHistory = appendTaskHistory;
    assert.strictEqual(historyWriteFailureKill.killed, true);
    assert.match(historyWriteFailureKill.warning, /history could not be saved/i);
    assert.strictEqual(
      manager.agents.has('history-write-failure'),
      false,
      'history persistence failure must not resurrect a stopped Agent',
    );

    manager.agents.set('archive-history-write-failure', {
      id: 'archive-history-write-failure',
      command: 'codex',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      task: 'archive history persistence failure',
    });
    manager.configManager.appendTaskHistory = () => {
      throw new Error('archive history disk unavailable');
    };
    const historyWriteFailureArchive = await manager.archiveAgent('archive-history-write-failure', {
      scheduleProviderArchive: false,
    });
    manager.configManager.appendTaskHistory = appendTaskHistory;
    assert.strictEqual(historyWriteFailureArchive.archived, true);
    assert.match(historyWriteFailureArchive.warning, /history could not be saved/i);
    assert.strictEqual(manager.agents.has('archive-history-write-failure'), false);

    manager.recordTaskHistory({
      id: 'shell-process-exit',
      command: 'env TERM=xterm-256color /bin/fish',
      cwd: '/repo',
      status: 'stopped',
      source: 'ui',
    }, { reason: 'process-exit', archivedAt: now });
    assert.strictEqual(manager.taskHistoryStore.list().length, 3, 'central history recording should reject shell process exits');
    assert.strictEqual(appended.length, 3, 'shell process exits should never be persisted to task history');

    manager.recordTaskHistory({
      id: 'unsupported-process-exit',
      command: 'unknown-agent',
      cwd: '/repo',
      status: 'stopped',
      source: 'ui',
    }, { reason: 'process-exit', archivedAt: now });
    assert.strictEqual(manager.taskHistoryStore.list().length, 3, 'central history recording should reject unsupported Agents');
    assert.strictEqual(appended.length, 3, 'unsupported Agents should never be persisted to task history');

    settings.mainPageSessionKeys = [
      encodeProviderSessionKey('codex', 'archive-metadata-failure', 'default'),
      ...settings.mainPageSessionKeys,
    ];
    manager.agents.set('archive-metadata-failure', {
      id: 'archive-metadata-failure',
      command: 'codex',
      cwd: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: 'archive-metadata-failure',
      providerSessionKey: encodeProviderSessionKey('codex', 'archive-metadata-failure', 'default'),
      task: 'archive metadata failure',
    });
    const removeMainPageProviderSessionsForAgents = manager.mainPageSessionIndex.removeAgents;
    manager.mainPageSessionIndex.removeAgents = () => {
      settings.mainPageSessionKeys = settings.mainPageSessionKeys
        .filter(key => key !== encodeProviderSessionKey('codex', 'archive-metadata-failure', 'default'));
      throw new Error('session metadata disk unavailable');
    };
    const partialArchive = await manager.archiveAgent('archive-metadata-failure', {
      scheduleProviderArchive: false,
    });
    assert.strictEqual(partialArchive.archived, true);
    assert.strictEqual(partialArchive.removed, true);
    assert.match(partialArchive.warning, /membership cleanup failed/i);
    assert.strictEqual(manager.agents.has('archive-metadata-failure'), false);
    assert(
      !settings.mainPageSessionKeys.includes(encodeProviderSessionKey('codex', 'archive-metadata-failure', 'default')),
      'durable archive tombstone makes membership cleanup a retryable index repair',
    );
    manager.mainPageSessionIndex.removeAgents = removeMainPageProviderSessionsForAgents;

    assert.strictEqual((await manager.archiveAgent('missing-agent')).error, 'Agent not found');

    const delegatedAgyKey = encodeProviderSessionKey('agy', 'delegated-agy-session', 'default');
    settings.mainPageSessionKeys = [
      delegatedAgyKey,
      ...settings.mainPageSessionKeys,
    ];
    manager.agents.set('delegated-agy', {
      id: 'delegated-agy',
      command: 'agy',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      source: 'control-cli',
      providerSessionProvider: 'agy',
      providerSessionId: 'delegated-agy-session',
      providerSessionKey: delegatedAgyKey,
      providerHomeId: 'default',
      task: 'delegated agy task',
    });
    const delegatedArchiveEvents = [];
    const onDelegatedArchiveUpdate = (change) => {
      delegatedArchiveEvents.push(change);
    };
    manager.on('update', onDelegatedArchiveUpdate);
    const delegatedArchived = await manager.archiveAgent('delegated-agy', {
      reason: 'delegation-accepted',
    });
    manager.off('update', onDelegatedArchiveUpdate);
    assert.strictEqual(delegatedArchived.error, undefined);
    assert.strictEqual(delegatedArchived.archived, true);
    assert.strictEqual(delegatedArchived.removed, true);
    assert.deepStrictEqual(delegatedArchived.removedMainPageSessionKeys, [delegatedAgyKey]);
    assert.strictEqual(manager.agents.has('delegated-agy'), false);
    assert(
      !settings.mainPageSessionKeys.includes(delegatedAgyKey),
      'delegation-accepted archive must remove the agy session key from mainPageSessionKeys',
    );
    assert(
      delegatedArchiveEvents.some(event => (
        Array.isArray(event?.agentIds)
        && event.agentIds.includes('delegated-agy')
        && event.mainPageSessionKeysChanged === true
      )),
      'delegation-accepted archive must broadcast mainPageSessionKeysChanged atomically with the archived Agent update',
    );

    // Late provider title resolution finishing during pending provider archive must not resurrect membership.
    const lateTitleKey = encodeProviderSessionKey('codex', 'late-title-session', 'default');
    settings.mainPageSessionKeys = [lateTitleKey];
    manager.agents.set('late-title-agent', {
      id: 'late-title-agent',
      command: 'codex',
      cwd: '/repo',
      projectWorkspace: '/repo',
      output: '',
      status: 'running',
      engineName: 'local',
      agentRuntimeMode: 'terminal',
      source: 'ui',
      providerSessionProvider: 'codex',
      providerSessionId: 'late-title-session',
      providerSessionKey: lateTitleKey,
      providerHomeId: 'default',
      archived: false,
    });
    const originalFindAgentSession = manager.providerSessionService.findAgentSession;
    const originalArchiveProviderSession = manager.archiveProviderSession;
    let releaseLateTitle;
    let releasePendingProviderArchive;
    manager.providerSessionService.findAgentSession = () => new Promise(resolve => {
      releaseLateTitle = resolve;
    });
    manager.archiveProviderSession = () => new Promise(resolve => {
      releasePendingProviderArchive = resolve;
    });
    const lateTitlePromise = manager.providerSessionService.resolveTitle('late-title-agent');
    const lateTitleArchivePromise = manager.archiveAgent('late-title-agent', { recordHistory: false });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(settings.mainPageSessionKeys, [], 'local archive must remove membership before provider archive settles');
    releaseLateTitle({ title: 'Late provider title' });
    await lateTitlePromise;
    assert.deepStrictEqual(
      settings.mainPageSessionKeys,
      [],
      'a late provider title resolution during pending Archive must not resurrect mainPageSessionKeys',
    );
    releasePendingProviderArchive({ archived: true });
    const lateTitleArchived = await lateTitleArchivePromise;
    manager.providerSessionService.findAgentSession = originalFindAgentSession;
    manager.archiveProviderSession = originalArchiveProviderSession;
    assert.strictEqual(lateTitleArchived.archived, true);
    assert.strictEqual(manager.agents.has('late-title-agent'), false);
    assert.deepStrictEqual(settings.mainPageSessionKeys, []);

    // Recovery reconciliation of pending Delete placeholders must emit removedAgentIds + mainPageSessionKeysChanged together.
    const terminalDeleteKey = encodeProviderSessionKey('codex', 'recover-term-delete', 'default');
    const acpDeleteKey = encodeProviderSessionKey('agy', 'recover-acp-delete', 'default');
    settings.mainPageSessionKeys = [terminalDeleteKey, acpDeleteKey];
    const recoveryEvents = [];
    const onRecoveryUpdate = (change) => recoveryEvents.push(change);
    manager.on('update', onRecoveryUpdate);

    manager.agents.set('recover-term-delete', {
      id: 'recover-term-delete',
      command: 'codex',
      cwd: '/repo',
      engineName: 'native',
      engineStarted: false,
      status: 'pending',
      providerSessionProvider: 'codex',
      providerSessionId: 'recover-term-delete',
      providerSessionKey: terminalDeleteKey,
    });
    await manager.reconcileMissingTerminalLifecycleOperations([{
      id: 'rec-term-1',
      runtimeAgentId: 'recover-term-delete',
      runtimeKind: 'terminal',
      command: 'codex',
      cwd: '/repo',
      providerSessionProvider: 'codex',
      providerSessionId: 'recover-term-delete',
      providerSessionKey: terminalDeleteKey,
      lifecycleJournal: {
        sequence: 1,
        entries: [{
          id: 'op-term-delete',
          type: 'delete',
          state: 'pending',
          requestKey: 'req-term-delete',
          request: {},
          result: null,
          error: '',
          startedAt: 1,
          updatedAt: 1,
          finishedAt: null,
        }],
      },
    }], new Set());
    assert.strictEqual(manager.agents.has('recover-term-delete'), false);
    assert(
      !settings.mainPageSessionKeys.includes(terminalDeleteKey),
      'terminal delete recovery must remove main-page membership',
    );
    assert(
      recoveryEvents.some(event => (
        Array.isArray(event?.removedAgentIds)
        && event.removedAgentIds.includes('recover-term-delete')
        && event.mainPageSessionKeysChanged === true
      )),
      'terminal delete recovery must broadcast removedAgentIds and mainPageSessionKeysChanged together',
    );

    recoveryEvents.length = 0;
    manager.agents.set('recover-acp-delete', {
      id: 'recover-acp-delete',
      command: 'agy',
      cwd: '/repo',
      engineName: 'native',
      engineStarted: false,
      status: 'pending',
      agentRuntimeMode: 'acp',
      providerSessionProvider: 'agy',
      providerSessionId: 'recover-acp-delete',
      providerSessionKey: acpDeleteKey,
    });
    await manager.reconcilePersistedAcpLifecycleOperations([{
      id: 'rec-acp-1',
      runtimeAgentId: 'recover-acp-delete',
      runtimeKind: 'acp',
      agentRuntimeMode: 'acp',
      command: 'agy',
      cwd: '/repo',
      providerSessionProvider: 'agy',
      providerSessionId: 'recover-acp-delete',
      providerSessionKey: acpDeleteKey,
      lifecycleJournal: {
        sequence: 1,
        entries: [{
          id: 'op-acp-delete',
          type: 'delete',
          state: 'pending',
          requestKey: 'req-acp-delete',
          request: {},
          result: null,
          error: '',
          startedAt: 1,
          updatedAt: 1,
          finishedAt: null,
        }],
      },
    }], new Set());
    manager.off('update', onRecoveryUpdate);
    assert.strictEqual(manager.agents.has('recover-acp-delete'), false);
    assert(
      !settings.mainPageSessionKeys.includes(acpDeleteKey),
      'ACP delete recovery must remove main-page membership',
    );
    assert(
      recoveryEvents.some(event => (
        Array.isArray(event?.removedAgentIds)
        && event.removedAgentIds.includes('recover-acp-delete')
        && event.mainPageSessionKeysChanged === true
      )),
      'ACP delete recovery must broadcast removedAgentIds and mainPageSessionKeysChanged together',
    );

    // Failed Create recovery placeholder removal must also include mainPageSessionKeysChanged to settle client observations.
    const failedCreateTermEvents = [];
    const onFailedCreateUpdate = (change) => failedCreateTermEvents.push(change);
    manager.on('update', onFailedCreateUpdate);
    manager.agents.set('recover-term-create-fail', {
      id: 'recover-term-create-fail',
      command: 'codex',
      cwd: '/repo',
      engineName: 'native',
      engineStarted: false,
      status: 'pending',
      providerSessionProvider: 'codex',
      providerSessionId: 'recover-term-create-fail',
      providerSessionKey: encodeProviderSessionKey('codex', 'recover-term-create-fail', 'default'),
    });
    await manager.reconcileMissingTerminalLifecycleOperations([{
      id: 'rec-term-create-fail',
      runtimeAgentId: 'recover-term-create-fail',
      runtimeKind: 'terminal',
      command: 'codex',
      cwd: '/repo',
      providerSessionProvider: 'codex',
      providerSessionId: 'recover-term-create-fail',
      providerSessionKey: encodeProviderSessionKey('codex', 'recover-term-create-fail', 'default'),
      lifecycleJournal: {
        sequence: 1,
        entries: [{
          id: 'op-term-create-fail',
          type: 'create',
          state: 'pending',
          requestKey: 'req-term-create-fail',
          request: { agentId: 'recover-term-create-fail' },
          result: null,
          error: '',
          startedAt: 1,
          updatedAt: 1,
          finishedAt: null,
        }],
      },
    }], new Set());
    assert.strictEqual(manager.agents.has('recover-term-create-fail'), false);
    assert(
      failedCreateTermEvents.some(event => (
        Array.isArray(event?.removedAgentIds)
        && event.removedAgentIds.includes('recover-term-create-fail')
        && event.mainPageSessionKeysChanged === true
      )),
      'failed terminal Create recovery must broadcast removedAgentIds with mainPageSessionKeysChanged',
    );

    failedCreateTermEvents.length = 0;
    manager.agents.set('recover-acp-create-fail', {
      id: 'recover-acp-create-fail',
      command: 'agy',
      cwd: '/repo',
      engineName: 'native',
      engineStarted: false,
      status: 'pending',
      agentRuntimeMode: 'acp',
      providerSessionProvider: 'agy',
      providerSessionId: 'recover-acp-create-fail',
      providerSessionKey: encodeProviderSessionKey('agy', 'recover-acp-create-fail', 'default'),
    });
    await manager.reconcilePersistedAcpLifecycleOperations([{
      id: 'rec-acp-create-fail',
      runtimeAgentId: 'recover-acp-create-fail',
      runtimeKind: 'acp',
      agentRuntimeMode: 'acp',
      command: 'agy',
      cwd: '/repo',
      providerSessionProvider: 'agy',
      providerSessionId: 'recover-acp-create-fail',
      providerSessionKey: encodeProviderSessionKey('agy', 'recover-acp-create-fail', 'default'),
      lifecycleJournal: {
        sequence: 1,
        entries: [{
          id: 'op-acp-create-fail',
          type: 'create',
          state: 'pending',
          requestKey: 'req-acp-create-fail',
          request: { agentId: 'recover-acp-create-fail' },
          result: null,
          error: '',
          startedAt: 1,
          updatedAt: 1,
          finishedAt: null,
        }],
      },
    }], new Set());
    manager.off('update', onFailedCreateUpdate);
    assert.strictEqual(manager.agents.has('recover-acp-create-fail'), false);
    assert(
      failedCreateTermEvents.some(event => (
        Array.isArray(event?.removedAgentIds)
        && event.removedAgentIds.includes('recover-acp-create-fail')
        && event.mainPageSessionKeysChanged === true
      )),
      'failed ACP Create recovery must broadcast removedAgentIds with mainPageSessionKeysChanged',
    );

    const archivedMain = await manager.archiveAgent('main-1');
    assert.strictEqual(archivedMain.archived, true, 'Main Agent should support explicit Archive');
    assert.strictEqual(manager.agents.has('main-1'), false);
    assert.strictEqual(manager.mainAgentIdentity.currentId(), null);

    // requireIdle admission check must protect active/flagged/manually-unread Agents from bulk archive.
    const savedUnregisterAgentAndWait = manager.acpRuntime.unregisterAgentAndWait.bind(manager.acpRuntime);
    manager.acpRuntime.unregisterAgentAndWait = async () => true;
    try {
      manager.agents.set('busy-takeover-child', {
        id: 'busy-takeover-child',
        command: 'codex',
        cwd: '/repo',
        projectWorkspace: '/repo',
        output: '',
        status: 'running',
        engineName: 'local',
        agentRuntimeMode: 'acp',
        runtimeBinding: { kind: 'acp', state: 'working', pendingPermissions: [], pendingElicitations: [] },
        chatTurn: { status: 'active' },
        source: 'control-cli',
        followUp: false,
        pinned: false,
        unread: false,
      });
      const busyRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(busyRejected.status, 409);
      assert.match(busyRejected.error, /active or flagged work/i);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);

      manager.agents.get('busy-takeover-child').runtimeBinding = { kind: 'acp', state: 'idle', pendingPermissions: [], pendingElicitations: [] };
      manager.agents.get('busy-takeover-child').chatTurn = { status: 'completed' };
      manager.agents.get('busy-takeover-child').followUp = true;
      const flaggedRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(flaggedRejected.status, 409);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);

      manager.agents.get('busy-takeover-child').followUp = false;
      manager.agents.get('busy-takeover-child').unread = true;
      manager.agents.get('busy-takeover-child').attentionReason = 'manual-unread';
      const manualUnreadRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(manualUnreadRejected.status, 409);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);

      manager.agents.get('busy-takeover-child').unread = false;
      manager.agents.get('busy-takeover-child').attentionReason = '';
      // ACP starting/loading states are not settled and must be rejected by requireIdle.
      manager.agents.get('busy-takeover-child').runtimeBinding = { kind: 'acp', state: 'starting', pendingPermissions: [], pendingElicitations: [] };
      const startingRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(startingRejected.status, 409);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);

      // Human takeover provenance must protect an idle unflagged stopped child from bulk Archive,
      // and requireIdle must await delegation recovery rather than failing open during initialization.
      manager.agents.get('busy-takeover-child').runtimeBinding = { kind: 'acp', state: 'idle', pendingPermissions: [], pendingElicitations: [] };
      const savedDelegation = manager.delegation;
      let releaseDelegationReady;
      let delegationLoaded = false;
      const delegationReadyPromise = new Promise<void>(resolve => {
        releaseDelegationReady = () => {
          delegationLoaded = true;
          resolve();
        };
      });
      manager.delegation = {
        whenReady: () => delegationReadyPromise,
        hasWork: () => false,
        hasStoppedChildren: () => false,
        isTakenOver: id => delegationLoaded && id === 'busy-takeover-child',
        projection: id => delegationLoaded && id === 'busy-takeover-child'
          ? { stoppedParentId: 'parent-1', takenOver: true, total: 0, done: 0, running: 0, queued: 0, review: 0, blocked: 0, needsAttention: false }
          : undefined,
        forgetChild: () => {},
      };
      const pendingRecoveryArchive = manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      await new Promise(resolve => setImmediate(resolve));
      assert.strictEqual(
        activeLifecycleOperation(manager.agents.get('busy-takeover-child')),
        null,
        'requireIdle archive must wait for delegation recovery before admitting a journal operation',
      );
      releaseDelegationReady();
      const takenOverRejected = await pendingRecoveryArchive;
      assert.strictEqual(takenOverRejected.status, 409);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);
      assert.strictEqual(activeLifecycleOperation(manager.agents.get('busy-takeover-child')), null);

      // Failed delegation initialization must fail closed (503) for guarded bulk Archive.
      manager.delegation = {
        whenReady: () => Promise.reject(new Error('delegation journal corrupt')),
        hasWork: () => false,
        hasStoppedChildren: () => false,
        isTakenOver: () => false,
        projection: () => undefined,
        forgetChild: () => {},
      };
      const unavailableRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(unavailableRejected.status, 503);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);
      assert.strictEqual(activeLifecycleOperation(manager.agents.get('busy-takeover-child')), null);
      manager.delegation = savedDelegation;

      // Human submission must durably persist takeover BEFORE dispatching to ACP, fail closed if persistence fails,
      // and peer messages must NEVER mark human takeover on a stopped child.
      {
        const probeOrder = [];
        let markShouldFail = false;
        const probeAgent = {
          id: 'takeover-order-child',
          status: 'running',
          source: 'control-cli',
          agentRuntimeMode: 'acp',
          runtimeBinding: { kind: 'acp', state: 'idle' },
        };
        const nop = () => {};
        const probeManager = {
          agents: new Map([[probeAgent.id, probeAgent]]),
          assertSubagentParentAvailable: nop,
          assertProjectInputAvailable: nop,
          requireAcpAgentRecord: nop,
          requireLiveAcpAgent: nop,
          reconnectAcpAgent: async () => {},
          sessionPersistence: { scheduleState: nop },
          emit: nop,
          acpRuntime: {
            submitMessage: async (_id, _prompt, opts) => {
              probeOrder.push('submitMessage');
              opts.onSubmitted?.();
              return { steered: true };
            },
          },
          delegation: {
            whenReady: async () => { probeOrder.push('whenReady'); },
            isManaged: () => false,
            isStoppedChild: () => true,
            stop: async () => { probeOrder.push('stop'); },
            markTakenOver: async () => {
              probeOrder.push('markTakenOver:start');
              await new Promise(resolve => setImmediate(resolve));
              if (markShouldFail) throw new Error('disk full');
              probeOrder.push('markTakenOver:done');
            },
          },
        };
        await AgentManager.prototype.sendComposerMessageNow.call(probeManager, probeAgent.id, 'peer update', {
          peerMessage: { version: 1, direction: 'incoming', senderAddress: 'agent:root', senderName: 'Root' },
        });
        assert.deepStrictEqual(
          probeOrder,
          ['submitMessage'],
          'peer messages must not establish human takeover on a stopped child',
        );

        probeOrder.length = 0;
        await AgentManager.prototype.sendComposerMessageNow.call(probeManager, probeAgent.id, 'human follow-up', {});
        assert.deepStrictEqual(
          probeOrder,
          ['whenReady', 'markTakenOver:start', 'markTakenOver:done', 'submitMessage'],
          'human prompt must await durable takeover persistence BEFORE dispatching to ACP',
        );

        probeOrder.length = 0;
        markShouldFail = true;
        await assert.rejects(
          () => AgentManager.prototype.sendComposerMessageNow.call(probeManager, probeAgent.id, 'human follow-up', {}),
          /disk full/,
        );
        assert.deepStrictEqual(
          probeOrder,
          ['whenReady', 'markTakenOver:start'],
          'failed takeover persistence must fail closed and never dispatch the human prompt',
        );
      }

      // An idle child owning a live Side Chat must be rejected BEFORE creating any archive journal
      // (preventing recoverable blocked archive operations and partial Side Chat loss).
      const parentSideChatKey = encodeProviderSessionKey('codex', 'idle-parent-with-sidechat', 'default');
      manager.agents.get('busy-takeover-child').providerSessionProvider = 'codex';
      manager.agents.get('busy-takeover-child').providerSessionId = 'idle-parent-with-sidechat';
      manager.agents.get('busy-takeover-child').providerSessionKey = parentSideChatKey;
      manager.agents.set('owned-sidechat-1', {
        id: 'owned-sidechat-1',
        command: 'codex',
        cwd: '/repo',
        projectWorkspace: '/repo',
        output: '',
        status: 'running',
        engineName: 'local',
        agentRuntimeMode: 'acp',
        runtimeBinding: { kind: 'acp', state: 'idle', pendingPermissions: [], pendingElicitations: [] },
        subagentParentSessionKey: parentSideChatKey,
        followUp: true,
      });
      const sideChatRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(sideChatRejected.status, 409);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), true);
      assert.strictEqual(manager.agents.has('owned-sidechat-1'), true);
      assert.strictEqual(
        activeLifecycleOperation(manager.agents.get('busy-takeover-child')),
        null,
        'rejected requireIdle archive with owned Side Chats must not create a recoverable archive journal',
      );
      manager.agents.delete('owned-sidechat-1');
      delete manager.agents.get('busy-takeover-child').providerSessionProvider;
      delete manager.agents.get('busy-takeover-child').providerSessionId;
      delete manager.agents.get('busy-takeover-child').providerSessionKey;

      // An idle child owning a live delegated grandchild must also be rejected BEFORE journal creation.
      manager.agents.set('owned-grandchild-1', {
        id: 'owned-grandchild-1',
        command: 'codex',
        cwd: '/repo',
        projectWorkspace: '/repo',
        output: '',
        status: 'running',
        engineName: 'local',
        source: 'control-cli',
        parentAgentId: 'busy-takeover-child',
      });
      const grandchildRejected = await manager.archiveAgent('busy-takeover-child', { requireIdle: true, recordHistory: false });
      assert.strictEqual(grandchildRejected.status, 409);
      assert.strictEqual(activeLifecycleOperation(manager.agents.get('busy-takeover-child')), null);
      manager.agents.delete('owned-grandchild-1');

      const idleAccepted = await manager.archiveAgent('busy-takeover-child', {
        requireIdle: true,
        recordHistory: false,
      });
      assert.strictEqual(idleAccepted.error, undefined);
      assert.strictEqual(idleAccepted.archived, true);
      assert.strictEqual(manager.agents.has('busy-takeover-child'), false);

      // An errored ACP child whose turn is no longer active must also remain bulk-archivable.
      manager.agents.set('errored-stopped-child', {
        id: 'errored-stopped-child',
        command: 'codex',
        cwd: '/repo',
        projectWorkspace: '/repo',
        output: '',
        status: 'running',
        engineName: 'local',
        agentRuntimeMode: 'acp',
        runtimeBinding: { kind: 'acp', state: 'error', pendingPermissions: [], pendingElicitations: [] },
        chatTurn: { status: 'error' },
        source: 'control-cli',
        followUp: false,
        pinned: false,
        unread: false,
      });
      const erroredAccepted = await manager.archiveAgent('errored-stopped-child', {
        requireIdle: true,
        recordHistory: false,
      });
      assert.strictEqual(erroredAccepted.error, undefined);
      assert.strictEqual(erroredAccepted.archived, true);
      assert.strictEqual(manager.agents.has('errored-stopped-child'), false);
    } finally {
      manager.acpRuntime.unregisterAgentAndWait = savedUnregisterAgentAndWait;
    }

    const state = manager.getState();
    assert.strictEqual(Array.isArray(state.taskHistory), true, 'state payload should include taskHistory');
    assert.strictEqual(state.taskHistory.length >= 3, true, 'state should expose archived entries');

    console.log('test-agent-manager-history-archive passed');
  } finally {
    manager.heartbeatScheduler.stop();
    manager.engineBridge.dispose();
    await manager.acpRuntime.dispose();
    fs.rmSync(providerHistoryRoot, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
