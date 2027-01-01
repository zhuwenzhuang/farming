const assert = require('assert');
const {
  encodeProviderSessionKey,
  encodeResumedProviderSessionSource,
} = require('../../shared/provider-session-identity.js');
const { importTsModule } = require('./helpers/import-ts-module');

function agent(overrides = {}) {
  return {
    id: 'agent-1',
    command: 'bash',
    cwd: '/repo',
    projectWorkspace: '/repo',
    output: '',
    status: 'running',
    isMain: false,
    archived: false,
    source: 'ui',
    startedAt: 100_000,
    lastActivity: 100_000,
    activityLevel: 'warm',
    attentionScore: 0,
    isZombie: false,
    ...overrides,
  };
}

function session(overrides = {}) {
  return {
    provider: 'codex',
    id: 'session-1',
    title: 'Session 1',
    cwd: '/repo',
    workspace: '/repo',
    updatedAt: new Date(200_000).toISOString(),
    ...overrides,
  };
}

async function run() {
  const {
    agentListRowIdentity,
    buildAgentListState,
    claimedAgentSessionKeysForAgents,
    isAgentListLiveAgent,
  } = importTsModule('src/components/code/agent-list-state.ts');
  const { limitProjectAgentSessions } = importTsModule('src/components/code/session-display.ts');

  const agents = [
    agent({ id: 'main', isMain: true, command: 'bash' }),
    agent({ id: 'new-shell', source: 'ui', command: 'bash' }),
    agent({ id: 'fork-shell', source: 'fork', parentAgentId: 'new-shell', command: 'bash' }),
    agent({
      id: 'recovered-codex',
      source: 'native-recovered',
      command: 'codex',
      providerSessionKey: encodeProviderSessionKey('codex', 'code-claimed', 'default'),
      providerSessionProvider: 'codex',
      providerSessionId: 'code-claimed',
      startedAt: 190_000,
    }),
    // A fork is admitted before its own provider session id exists, so its only
    // identity for a window is the origin it was forked from.
    agent({
      id: 'pending-fork-codex',
      command: 'codex',
      source: encodeResumedProviderSessionSource('codex', 'sidebar-open', 'default', { forked: true }),
      startedAt: 260_000,
    }),
    agent({ id: 'resumed-claude-old', source: 'claude-history:claude-claimed', command: 'claude', cwd: '/repo2', projectWorkspace: '/repo2', startedAt: 80_000 }),
    agent({ id: 'resumed-claude', source: 'claude-history:claude-claimed', command: 'claude', cwd: '/repo2', projectWorkspace: '/repo2', startedAt: 240_000 }),
    agent({ id: 'stopped-resumed-claude', source: 'claude-history:stopped-claude', command: 'claude', status: 'stopped', cwd: '/repo3', projectWorkspace: '/repo3', startedAt: 250_000 }),
    agent({ id: 'archived', archived: true, archivedAt: 300_000 }),
    agent({ id: 'stopped', status: 'stopped' }),
    agent({ id: 'dead', status: 'dead' }),
  ];
  const sessions = [
    session({ id: 'code-claimed', workspace: '/repo', cwd: '/repo', updatedAt: new Date(200_000).toISOString() }),
    session({ id: 'sidebar-open', workspace: '/other', cwd: '/other', updatedAt: new Date(260_000).toISOString() }),
    session({ provider: 'claude', id: 'claude-claimed', workspace: '/repo2', cwd: '/repo2', updatedAt: new Date(240_000).toISOString() }),
    session({ provider: 'claude', id: 'stopped-claude', workspace: '/repo3', cwd: '/repo3', updatedAt: new Date(250_000).toISOString() }),
    session({ id: 'history-open', workspace: '/history', cwd: '/history', updatedAt: new Date(220_000).toISOString() }),
    session({ id: 'archived-main-page', workspace: '/repo', cwd: '/repo', updatedAt: new Date(230_000).toISOString(), archived: true }),
    session({ id: 'older-unclaimed', workspace: '/repo', cwd: '/repo', updatedAt: new Date(10_000).toISOString() }),
  ];

  const liveAgents = agents.filter(isAgentListLiveAgent);
  const state = buildAgentListState({
    allAgents: agents.filter(item => !item.isMain),
    liveAgents,
    sessions,
    mainPageSessionKeys: new Set([
      encodeProviderSessionKey('codex', 'code-claimed', 'default'),
      encodeProviderSessionKey('codex', 'sidebar-open', 'default'),
      encodeProviderSessionKey('codex', 'archived-main-page', 'default'),
      encodeProviderSessionKey('claude', 'claude-claimed', 'default'),
      encodeProviderSessionKey('claude', 'stopped-claude', 'default'),
    ]),
  });

  assert.deepStrictEqual(
    state.liveAgents.map(item => item.id),
    ['new-shell', 'fork-shell', 'recovered-codex', 'pending-fork-codex', 'resumed-claude'],
    'new and forked shells stay unique, duplicate Codex/Claude resume ids collapse, and stopped runtime rows leave the agent list'
  );
  assert.strictEqual(
    agentListRowIdentity(state.liveAgents.find(item => item.id === 'recovered-codex'), state.claimedAgentSessionKeyByAgentId),
    encodeProviderSessionKey('codex', 'code-claimed', 'default'),
    'Codex/Claude live rows should use provider resume ids once the provider session is claimed'
  );
  assert.deepStrictEqual(state.archivedAgents.map(item => item.id), ['archived']);
  assert.deepStrictEqual(
    Array.from(state.claimedAgentSessionKeys).sort(),
    [encodeProviderSessionKey('claude', 'claude-claimed', 'default'), encodeProviderSessionKey('codex', 'code-claimed', 'default')],
    'live runtime rows should claim matching provider sessions instead of creating duplicate sidebar rows'
  );
  assert.deepStrictEqual(
    state.sidebarAgentSessions.map(item => item.id),
    ['sidebar-open', 'stopped-claude'],
    'unclaimed main-page sessions, including stopped provider sessions, should remain as resumable session rows while archived sessions stay out'
  );
  assert.deepStrictEqual(
    Array.from(claimedAgentSessionKeysForAgents([
      agent({
        id: 'pending-fork-codex',
        command: 'codex',
        source: encodeResumedProviderSessionSource('codex', 'sidebar-open', 'default', { forked: true }),
        startedAt: 260_000,
      }),
    ], sessions)),
    [],
    'a pending fork owns a new provider session, so it must never claim the origin session row'
  );
  assert.deepStrictEqual(
    state.historyAgentSessions.map(item => item.id),
    ['claude-claimed', 'archived-main-page', 'history-open', 'code-claimed', 'older-unclaimed'],
    'history keeps claimed sessions visible for main-page markers alongside unclaimed and archived history'
  );
  assert.deepStrictEqual(
    Array.from(claimedAgentSessionKeysForAgents([
      agent({ id: 'plain-codex', command: 'codex', source: 'ui' }),
      agent({ id: 'main-codex', isMain: true, command: 'codex' }),
      agent({ id: 'dead-codex', status: 'dead', command: 'codex' }),
      agent({ id: 'stopped-codex', status: 'stopped', command: 'codex' }),
      agent({ id: 'archived-codex', archived: true, command: 'codex' }),
    ], sessions)),
    [],
    'stopped agents without a provider session identity should never claim provider sessions'
  );
  assert.deepStrictEqual(
    Array.from(claimedAgentSessionKeysForAgents([
      agent({ id: 'stopped-resumed', status: 'stopped', command: 'claude', source: 'claude-history:stopped-claimed' }),
    ], sessions)),
    [],
    'stopped resumed runtime rows should not claim provider sessions; history/session rows own resume'
  );

  for (const provider of ['codex', 'claude', 'qwen']) {
    for (const status of ['stopped', 'dead']) {
      const exited = agent({
        id: `exited-${provider}`,
        status,
        providerSessionProvider: provider,
        providerSessionTemporary: true,
        providerSessionId: 'unmaterialized',
        providerSessionKey: encodeProviderSessionKey(provider, 'unmaterialized', 'default'),
      });
      const retained = buildAgentListState({
        allAgents: [exited], liveAgents: [exited], sessions: [], mainPageSessionKeys: new Set(),
      });
      assert.deepStrictEqual(retained.liveAgents, [],
        'stopped temporary launches remain inspectable but do not occupy the Code sidebar');
      assert.strictEqual(retained.claimedAgentSessionKeys.size, 0,
        'retaining an exited launch never claims an unmaterialized Provider Session');
      assert.strictEqual(agentListRowIdentity(exited, retained.claimedAgentSessionKeyByAgentId), `agent:${exited.id}`);
      assert.strictEqual(isAgentListLiveAgent({ ...exited, archived: true }), false);
      assert.strictEqual(isAgentListLiveAgent({ ...exited, isMain: true }), false);
      assert.strictEqual(isAgentListLiveAgent({ ...exited, pinned: true }), false);
      assert.strictEqual(isAgentListLiveAgent({ ...exited, status: 'running' }), true);
      assert.strictEqual(isAgentListLiveAgent({ ...exited, status: 'pending' }), true);
    }
  }

  const paginatedSessions = Array.from({ length: 7 }, (_, index) => session({
    id: `pagination-${index + 1}`,
    updatedAt: new Date(700_000 - index * 1_000).toISOString(),
  }));
  const project = {
    id: '/repo',
    name: 'repo',
    workspace: '/repo',
    agents: [],
    agentSessions: paginatedSessions,
    hasMain: false,
    hasProjectAgent: false,
    hasAgentSession: true,
    gitWorktree: null,
  };
  const sessionKey = id => encodeProviderSessionKey('codex', id, 'default');
  const beforeClaims = new Set([sessionKey('pagination-7')]);
  const beforeResume = limitProjectAgentSessions([project], new Map(), false, beforeClaims)[0];
  const afterClaims = new Set([
    ...beforeClaims,
    sessionKey('pagination-2'),
    sessionKey('pagination-3'),
    sessionKey('pagination-4'),
  ]);
  const afterResume = limitProjectAgentSessions([project], new Map(), false, afterClaims)[0];
  assert.deepStrictEqual(
    beforeResume.agentSessions.map(item => item.id),
    ['pagination-1', 'pagination-2', 'pagination-3', 'pagination-4', 'pagination-5'],
  );
  assert.deepStrictEqual(
    afterResume.agentSessions.map(item => item.id),
    ['pagination-1', 'pagination-5'],
    'resumed sessions inside the visible window must be replaced by their live Agent rows without backfilling more history rows',
  );
  assert.strictEqual(beforeResume.hiddenAgentSessionCount, 1);
  assert.strictEqual(afterResume.hiddenAgentSessionCount, 1);
  assert.strictEqual(
    beforeClaims.size + beforeResume.agentSessions.length,
    afterClaims.size + afterResume.agentSessions.length,
    'clicking visible session rows must not grow the combined live Agent and session list',
  );

  const progressiveProject = {
    ...project,
    agentSessions: Array.from({ length: 26 }, (_, index) => session({
      id: `progressive-${index + 1}`,
      updatedAt: new Date(900_000 - index * 1_000).toISOString(),
    })),
  };
  const initialPage = limitProjectAgentSessions([progressiveProject], new Map(), false)[0];
  const firstReveal = limitProjectAgentSessions([progressiveProject], new Map([['/repo', 10]]), false)[0];
  const secondReveal = limitProjectAgentSessions([progressiveProject], new Map([['/repo', 20]]), false)[0];
  const finalReveal = limitProjectAgentSessions([progressiveProject], new Map([['/repo', 30]]), false)[0];
  assert.deepStrictEqual(
    [initialPage.agentSessions.length, firstReveal.agentSessions.length, secondReveal.agentSessions.length, finalReveal.agentSessions.length],
    [5, 10, 20, 26],
    'session history reveals five rows first and ten rows per subsequent action instead of expanding all at once',
  );
  assert.deepStrictEqual(
    [initialPage.agentSessionRevealCount, firstReveal.agentSessionRevealCount, secondReveal.agentSessionRevealCount, finalReveal.agentSessionRevealCount],
    [5, 10, 6, 0],
  );
  assert.strictEqual(firstReveal.agentSessionsExpanded, true);
  assert.strictEqual(limitProjectAgentSessions([progressiveProject], new Map(), false)[0].agentSessions.length, 5);

  const {
    projectAgentLiveSummary,
    reconcileAgentLiveStateDelta,
    reconcileAgentLiveStates,
    resetAgentLiveStates,
    subscribeDynamicPinProjection,
    updateAgentLiveState,
  } = importTsModule('src/lib/agent-live-state.ts');
  resetAgentLiveStates();
  reconcileAgentLiveStates([
    agent({ id: 'live-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'running', followUp: true }),
    agent({ id: 'stopped-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'stopped', followUp: true, unread: true, isZombie: true }),
    agent({ id: 'dead-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'dead', followUp: true, unread: true }),
    agent({ id: 'archived-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'running', archived: true, followUp: true }),
  ]);
  assert.deepStrictEqual(projectAgentLiveSummary('/flag-project'), {
    activeCount: 0,
    agentCount: 1,
    followUpCount: 1,
    maxAttentionScore: 0,
    unreadCount: 0,
    workspace: '/flag-project',
    zombieCount: 0,
  }, 'project live summary must exclude stopped, dead, and archived agents from followUpCount and agentCount');

  reconcileAgentLiveStateDelta([
    agent({ id: 'live-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'stopped', followUp: true }),
  ], []);
  assert.strictEqual(
    projectAgentLiveSummary('/flag-project'),
    null,
    'transitioning the last flagged live agent to stopped must clear its project summary instead of leaving a phantom flag',
  );

  reconcileAgentLiveStateDelta([
    agent({ id: 'live-flag', cwd: '/flag-project', projectWorkspace: '/flag-project', status: 'running', followUp: true }),
  ], []);
  assert.strictEqual(projectAgentLiveSummary('/flag-project')?.followUpCount, 1);

  // Transitioning a live Agent from working -> waiting (and back) with unchanged unread state
  // must notify the sidebar projection so collapsed Finished/Side Chat ancestors auto-expand.
  reconcileAgentLiveStates([
    agent({
      id: 'bg-sidechat',
      cwd: '/flag-project',
      projectWorkspace: '/flag-project',
      status: 'running',
      unread: false,
      runtimeObservation: { phase: 'working' },
    }),
  ]);
  await Promise.resolve();
  let projectionNotifications = 0;
  const unsubscribeProjection = subscribeDynamicPinProjection(() => {
    projectionNotifications += 1;
  });
  updateAgentLiveState('bg-sidechat', { runtimeObservation: { phase: 'waiting' } });
  await Promise.resolve();
  assert.strictEqual(
    projectionNotifications,
    1,
    'entering waiting from working must invalidate sidebar projection even when unread is unchanged',
  );
  updateAgentLiveState('bg-sidechat', { runtimeObservation: { phase: 'working' } });
  await Promise.resolve();
  assert.strictEqual(
    projectionNotifications,
    2,
    'leaving waiting back to working must also notify sidebar projection',
  );
  unsubscribeProjection();
  resetAgentLiveStates();

  // Stopped delegated children use stoppedParentId: unread is NOT suppressed after takeover/stop,
  // and optimistic parent archival selects a surviving stopped child.
  const { agentIdleForBulkArchive, agentUnreadVisible } = require('../../shared/agent-state-semantics.js');
  const { agentAfterRemoval, mostRecentlyUpdatedAgent } = importTsModule('src/components/code/agent-selection.ts');
  const managedChild = agent({
    id: 'managed-child',
    unread: true,
    runtimeObservation: { phase: 'idle' },
    delegation: {
      parentId: 'parent-1',
      slot: 0,
      total: 0,
      done: 0,
      running: 0,
      queued: 0,
      review: 0,
      blocked: 0,
      needsAttention: false,
    },
  });
  const stoppedChild = agent({
    id: 'stopped-child',
    unread: true,
    runtimeObservation: { phase: 'idle' },
    delegation: {
      stoppedParentId: 'parent-1',
      slot: 0,
      total: 0,
      done: 0,
      running: 0,
      queued: 0,
      review: 0,
      blocked: 0,
      needsAttention: false,
    },
  });
  const parentAgent = agent({ id: 'parent-1', startedAt: 90_000 });
  assert.strictEqual(agentUnreadVisible(managedChild), false, 'active managed delegation suppresses routine unread');
  assert.strictEqual(agentUnreadVisible(stoppedChild), true, 'stopped delegated child must surface subsequent unread results');
  assert.strictEqual(
    agentAfterRemoval([parentAgent, stoppedChild], parentAgent, new Set(['parent-1'])),
    'stopped-child',
    'optimistically archiving a parent must select its surviving stopped child instead of returning null',
  );
  assert.strictEqual(
    agentAfterRemoval([parentAgent, stoppedChild], stoppedChild, new Set(['stopped-child'])),
    'parent-1',
    'removing a stopped child must return selection to its live parent',
  );

  // Cross-project stopped children stay top-level in their own project rather than nesting under another project's parent.
  const crossProjectSibling = agent({ id: 'project-b-sibling', cwd: '/project-b', projectWorkspace: '/project-b', startedAt: 80_000 });
  const crossProjectStoppedChild = agent({
    id: 'project-b-stopped-child',
    cwd: '/project-b',
    projectWorkspace: '/project-b',
    startedAt: 150_000,
    lastActivity: 150_000,
    delegation: {
      stoppedParentId: 'parent-1',
      slot: 0,
      total: 0,
      done: 0,
      running: 0,
      queued: 0,
      review: 0,
      blocked: 0,
      needsAttention: false,
    },
  });
  assert.strictEqual(
    agentAfterRemoval([parentAgent, crossProjectSibling, crossProjectStoppedChild], crossProjectStoppedChild, new Set(['project-b-stopped-child'])),
    'project-b-sibling',
    'removing a cross-project stopped child must select its peer in its own project, not the other project parent',
  );
  assert.strictEqual(
    mostRecentlyUpdatedAgent([parentAgent, crossProjectSibling, crossProjectStoppedChild])?.id,
    'project-b-stopped-child',
    'cross-project stopped child stays independent of another project parent in recent selection',
  );

  // Shared bulk-archive settlement predicate rejects ACP starting/loading/unknown and taken-over children.
  assert.strictEqual(agentIdleForBulkArchive({
    status: 'running',
    runtimeBinding: { kind: 'acp', state: 'starting', pendingPermissions: [], pendingElicitations: [] },
    runtimeObservation: { phase: 'starting' },
  }), false);
  assert.strictEqual(agentIdleForBulkArchive({
    status: 'running',
    runtimeBinding: { kind: 'acp', state: 'loading', pendingPermissions: [], pendingElicitations: [] },
    runtimeObservation: { phase: 'starting' },
  }), false);
  assert.strictEqual(agentIdleForBulkArchive({
    status: 'running',
    runtimeBinding: { kind: 'acp', state: 'idle', pendingPermissions: [], pendingElicitations: [] },
    runtimeObservation: { phase: 'idle' },
    delegation: { stoppedParentId: 'parent-1', takenOver: true, total: 0, done: 0, running: 0, queued: 0, review: 0, blocked: 0, needsAttention: false },
  }), false);
  assert.strictEqual(agentIdleForBulkArchive({
    status: 'running',
    runtimeBinding: { kind: 'acp', state: 'error', pendingPermissions: [], pendingElicitations: [] },
    runtimeObservation: { phase: 'unknown' },
  }), true);
  assert.strictEqual(agentIdleForBulkArchive({
    status: 'running',
    runtimeBinding: { kind: 'acp', state: 'idle', pendingPermissions: [], pendingElicitations: [] },
    runtimeObservation: { phase: 'idle' },
  }), true);

  console.log('test-code-agent-list-state passed');
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
