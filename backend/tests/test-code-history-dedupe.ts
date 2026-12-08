const assert = require('assert');
const { encodeProviderSessionKey } = require('../../shared/provider-session-identity.js');
const { importTsModule } = require('./helpers/import-ts-module');

function historyEntry(overrides = {}) {
  return {
    id: 'history-1',
    agentId: 'agent-1',
    command: 'claude',
    cwd: '/repo',
    projectWorkspace: '/repo',
    title: '',
    task: '',
    workflowTemplate: '',
    source: 'ui',
    reason: 'process-exit',
    status: 'stopped',
    startedAt: 1_000,
    lastActivity: 1_000,
    archivedAt: 1_000,
    ...overrides,
  };
}

function archivedAgent(overrides = {}) {
  return {
    id: 'agent-1',
    command: 'codex',
    cwd: '/repo',
    projectWorkspace: '/repo',
    output: '',
    status: 'stopped',
    isMain: false,
    activityLevel: 'cold',
    lastActivity: 1_000,
    attentionScore: 0,
    isZombie: false,
    archived: true,
    archivedAt: 1_000,
    ...overrides,
  };
}

function session(overrides = {}) {
  return {
    provider: 'codex',
    providerName: 'Codex',
    id: 'session-1',
    title: 'Session 1',
    cwd: '/repo',
    workspace: '/repo',
    updatedAt: new Date(1_000).toISOString(),
    ...overrides,
  };
}

function run() {
  const {
    buildHistoryAgentItems,
    filterHistoryAgentItems,
    formatHistoryResumeId,
    getHistoryAgentPage,
    historyItemSessionKey,
    mergeHistoryAgentSessions,
  } = importTsModule('src/components/code/HistoryPanel.tsx');
  const claudeResumeId = 'd7450fc4-37bd-40b1-8523-02ce5b753082';
  const claudeSource = `claude-history:${claudeResumeId}`;
  const codexResumeId = '019f26d3-7485-76d0-8a64-f5cf5d690129';

  const items = buildHistoryAgentItems(
    [
      historyEntry({ id: 'claude-old', source: claudeSource, archivedAt: 1_000 }),
      historyEntry({ id: 'plain-a', source: 'ui', archivedAt: 2_500 }),
      historyEntry({ id: 'plain-b', source: 'ui', archivedAt: 2_000 }),
      historyEntry({ id: 'claude-new', source: claudeSource, archivedAt: 3_000 }),
    ],
    [
      archivedAgent({
        id: 'codex-archived-agent',
        providerSessionProvider: 'codex',
        providerSessionId: codexResumeId,
        providerSessionTemporary: false,
        archivedAt: 4_000,
      }),
    ],
    [
      session({
        provider: 'claude',
        providerName: 'Claude',
        id: claudeResumeId,
        updatedAt: new Date(1_500).toISOString(),
      }),
      session({
        provider: 'codex',
        providerName: 'Codex',
        id: codexResumeId,
        updatedAt: new Date(5_000).toISOString(),
      }),
    ]
  );

  assert.deepStrictEqual(
    items.map(item => item.historyKey),
    [
      encodeProviderSessionKey('codex', codexResumeId, 'default'),
      'run:claude-new',
      'run:plain-a',
      'run:plain-b',
    ],
    'History should dedupe Codex/Claude resume ids while preserving ordinary runs'
  );

  const repeatedTitleItems = buildHistoryAgentItems([], [], [
    session({ id: 'session-old', title: 'Same task', updatedAt: new Date(1_000).toISOString() }),
    session({ id: 'session-new', title: 'Same task', updatedAt: new Date(2_000).toISOString() }),
  ]);
  assert.deepStrictEqual(
    repeatedTitleItems.map(item => item.historyKey),
    [encodeProviderSessionKey('codex', 'session-new', 'default'), encodeProviderSessionKey('codex', 'session-old', 'default')],
    'History must keep distinct provider session ids even when title and workspace are identical'
  );
  assert.strictEqual(
    items.filter(item => item.kind === 'run' && item.entry.source === claudeSource).length,
    1,
    'Repeated Claude process-exit history rows with the same resume id should collapse'
  );
  assert.strictEqual(
    formatHistoryResumeId(codexResumeId),
    codexResumeId,
    'History should expose the complete resume id'
  );
  assert.strictEqual(formatHistoryResumeId('short-id'), 'short-id');
  const codexItem = items.find(item => historyItemSessionKey(item) === encodeProviderSessionKey('codex', codexResumeId, 'default'));
  assert.ok(codexItem, 'History rows should expose the exact provider session key used by main-page agents');

  const sharedId = '019f26d3-7485-76d0-8a64-f5cf5d690130';
  const homeItems = buildHistoryAgentItems([], [], [
    session({ id: sharedId, providerHomeId: 'default' }),
    session({ id: sharedId, providerHomeId: 'work' }),
  ]);
  assert.deepStrictEqual(
    homeItems.map(item => item.historyKey).sort(),
    [encodeProviderSessionKey('codex', sharedId, 'default'), encodeProviderSessionKey('codex', sharedId, 'work')].sort(),
    'Sessions with the same provider id in different Agent Homes must remain distinct'
  );

  const openCodeResumeId = 'ses_opencode_resume_1';
  const openCodeItems = buildHistoryAgentItems(
    [historyEntry({ id: 'opencode-run', source: `opencode-history:${openCodeResumeId}`, archivedAt: 1_000 })],
    [],
    [session({
      provider: 'opencode',
      providerName: 'OpenCode',
      id: openCodeResumeId,
      updatedAt: new Date(2_000).toISOString(),
    })]
  );
  assert.deepStrictEqual(
    openCodeItems.map(item => item.historyKey),
    [encodeProviderSessionKey('opencode', openCodeResumeId, 'default')],
    'OpenCode History should use the same provider resume identity dedupe as other supported Agents'
  );

  const searchableItems = buildHistoryAgentItems(
    [historyEntry({ id: 'run-search', task: 'Repair deployment pipeline', cwd: '/repo/infra' })],
    [archivedAgent({ id: 'agent-search', title: 'Review API changes', projectWorkspace: '/repo/backend' })],
    [session({ id: 'session-search', title: '检查SQLTask Alter clustered支持', workspace: '/repo/odps_src' })]
  );
  assert.deepStrictEqual(
    filterHistoryAgentItems(searchableItems, 'alter').map(item => item.historyKey),
    [encodeProviderSessionKey('codex', 'session-search', 'default')],
    'History search should match Agent titles without case sensitivity'
  );
  assert.deepStrictEqual(
    filterHistoryAgentItems(searchableItems, 'BACKEND').map(item => item.historyKey),
    ['agent:agent-search'],
    'History search should match workspace metadata without case sensitivity'
  );
  assert.deepStrictEqual(
    filterHistoryAgentItems(searchableItems, 'session-search').map(item => item.historyKey),
    [encodeProviderSessionKey('codex', 'session-search', 'default')],
    'History search should match a provider Resume ID'
  );
  const archivedResumeId = '019f26d3-7485-76d0-8a64-f5cf5d690131';
  const archivedResumeItems = buildHistoryAgentItems(
    [historyEntry({
      id: 'run-resume-search',
      source: `codex-history:${archivedResumeId}`,
      archivedAt: 3_000,
    })],
    [],
    [session({
      id: archivedResumeId,
      updatedAt: new Date(2_000).toISOString(),
    })]
  );
  assert.deepStrictEqual(
    filterHistoryAgentItems(archivedResumeItems, '690131').map(item => item.historyKey),
    ['run:run-resume-search'],
    'Resume ID search should survive provider-session dedupe into a newer archived run'
  );
  assert.strictEqual(
    filterHistoryAgentItems(searchableItems, '  ').length,
    searchableItems.length,
    'Blank History queries should preserve the complete list'
  );

  const mergedSessions = mergeHistoryAgentSessions(
    [session({ id: 'loaded-session', title: 'Loaded session' })],
    [
      session({ id: 'loaded-session', title: 'Fresh loaded session' }),
      session({ id: 'older-search-result', title: '上下游联动替代表测试' }),
    ]
  );
  assert.deepStrictEqual(
    mergedSessions.map(item => [item.id, item.title]),
    [
      ['loaded-session', 'Fresh loaded session'],
      ['older-search-result', '上下游联动替代表测试'],
    ],
    'History should merge full search results beyond the loaded page without duplicating sessions'
  );

  const titleSession = session({ id: 'old-title', title: 'Fix JdbcStorageHandler' });
  const newerBodyHits = Array.from({ length: 14 }, (_, i) => session({
    id: `body-${i}`,
    title: 'Weekly triage',
    updatedAt: new Date(10_000 + i).toISOString(),
    searchMatchSource: 'content',
    searchSnippet: 'Storage retries',
  }));
  const runs = [historyEntry({ title: 'Storage alerts', archivedAt: 4_000 })];
  const agents = [archivedAgent({ customTitle: 'Storage metrics', archivedAt: 3_000 })];
  const searchPage = sessions => getHistoryAgentPage(filterHistoryAgentItems(
    buildHistoryAgentItems(runs, agents, sessions), 'storage'
  ), 0);
  const beforeSearch = searchPage([titleSession]);
  const afterSearch = searchPage(mergeHistoryAgentSessions([titleSession], newerBodyHits));
  assert.deepStrictEqual(beforeSearch.items.map(item => item.kind), ['run', 'agent', 'session']);
  assert.deepStrictEqual(afterSearch.items.slice(0, 3), beforeSearch.items,
    'Even a full page of newer body hits must leave title matches first, in recency order');
  assert.strictEqual(afterSearch.items[3].session.id, 'body-13');
  assert.strictEqual(afterSearch.totalItems, 17);
  const exactId = session({ id: 'storage', title: 'Other task' });
  assert.strictEqual(searchPage([titleSession, exactId]).items[0].session.id, 'storage',
    'Looking up a complete Resume ID should lead directly to its session');

  const pagedItems = buildHistoryAgentItems([], [], Array.from({ length: 25 }, (_, index) => session({
    id: `page-session-${index}`,
    updatedAt: new Date(25_000 - index).toISOString(),
  })));
  assert.deepStrictEqual(
    getHistoryAgentPage(pagedItems, 1, 12),
    {
      items: pagedItems.slice(12, 24),
      page: 1,
      pageSize: 12,
      totalItems: 25,
      totalPages: 3,
    },
    'History should expose a bounded explicit page instead of one long scroll list'
  );
  assert.deepStrictEqual(
    getHistoryAgentPage(pagedItems, 99, 12).items,
    pagedItems.slice(24),
    'History should clamp a stale page after refresh or filtering shrinks the result set'
  );

  const curatedItems = buildHistoryAgentItems([], [archivedAgent({ providerSessionProvider: 'codex', providerSessionId: 'session-1', archivedAt: 9000 })], [session({ tags: ['review-case', '中文'], note: 'Human-owned summary' })]);
  assert.strictEqual(curatedItems[0].kind, 'session', 'curated native Session metadata remains visible when a newer archived Agent shares its identity');
  for (const query of ['review-case', '#review-case', '中文', 'human-owned']) assert.strictEqual(filterHistoryAgentItems(curatedItems, query).length, 1);
  console.log('test-code-history-dedupe passed');
}

run();
