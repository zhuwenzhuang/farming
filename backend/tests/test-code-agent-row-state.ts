const assert = require('assert');
const { encodeProviderSessionKey } = require('../../shared/provider-session-identity.js');
const { importTsModule } = require('./helpers/import-ts-module');
const { publicRuntimeBinding } = require('../agent-runtime-binding.cjs');
const { deriveRuntimeObservation } = require('../runtime-observation.cjs');

function agent(overrides = {}) {
  const value: {
    runtimeBinding?: unknown;
    runtimeObservation?: unknown;
    [key: string]: unknown;
  } = {
    id: 'agent-1',
    command: 'codex',
    cwd: '/repo',
    projectWorkspace: '/repo',
    output: '',
    previewText: '',
    status: 'running',
    isMain: false,
    archived: false,
    source: 'ui',
    pinned: false,
    unread: false,
    startedAt: 100_000,
    lastActivity: 100_000,
    activityLevel: 'warm',
    attentionScore: 0,
    isZombie: false,
    ...overrides,
  };
  value.runtimeBinding = publicRuntimeBinding(value);
  value.runtimeObservation = deriveRuntimeObservation(value);
  return value;
}

function session(overrides = {}) {
  return {
    provider: 'codex',
    providerName: 'Codex',
    id: 'session-1',
    title: 'Resume me',
    cwd: '/repo',
    workspace: '/repo',
    updatedAt: new Date(100_000).toISOString(),
    ...overrides,
  };
}

function run() {
  const {
    agentRowKey,
    buildAgentRowDisplayState,
    formatScheduledWakeCountdown,
    formatScheduledWakeSummary,
    isNewWorktreeForkAgent,
  } = importTsModule('src/components/code/agent-row-state.ts');
  const { codeCopyForLanguage } = importTsModule('src/components/code/copy.ts');
  const {
    DYNAMIC_PIN_ACTIVITY_WINDOW_MS,
    dynamicPinActivityAt,
    isAgentDynamicallyPinned,
  } = importTsModule('src/lib/dynamic-pinning.ts');

  for (const status of ['failed', 'interrupted']) {
    const row = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
      agentRuntimeMode: 'acp', chatTurn: { turnId: 'empty-error', status, message: '', updatedAt: 1 },
    }) }, 100_000);
    assert.ok(row.failureMessage, 'failure identity must not depend on optional provider prose');
  }

  const now = 100_000 + 2 * 24 * 60 * 60 * 1000;
  for (const status of ['active', 'cancelling', 'completed', 'cancelled', 'failed', 'interrupted']) {
    const chatTurn = { turnId: 'epoch:1', status, message: 'Provider request failed', updatedAt: now };
    const failed = status === 'failed' || status === 'interrupted';
    const chat = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
      runtimeBinding: { kind: 'acp', state: 'idle' }, chatTurn,
    }) }, now);
    assert.strictEqual(chat.statusIndicatorVisible, failed);
    assert.strictEqual(chat.failureMessage, failed ? chatTurn.message : '');
    const terminal = buildAgentRowDisplayState({ kind: 'agent', agent: agent({ chatTurn }) }, now);
    assert.strictEqual(terminal.failureMessage, '', 'Terminal never presents a stored Chat failure');
  }

  assert.strictEqual(
    agentRowKey({ kind: 'agent', agent: agent({ id: 'agent-42' }) }),
    'agent:agent-42',
    'shell live AgentRow identity should use the runtime agent id'
  );
  assert.strictEqual(
    agentRowKey({
      kind: 'agent',
      agent: agent({ id: 'agent-42' }),
      claimedSessionKey: encodeProviderSessionKey('codex', 'session-42', 'default'),
    }),
    encodeProviderSessionKey('codex', 'session-42', 'default'),
    'Codex/Claude live AgentRow identity should use the provider resume id once claimed'
  );
  assert.strictEqual(
    agentRowKey({ kind: 'history', session: session({ provider: 'claude', id: 'session-42' }) }),
    encodeProviderSessionKey('claude', 'session-42', 'default'),
    'history-backed AgentRow identity should use the same provider resume id format'
  );

  const live = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    customTitle: '值值Debugger',
    source: 'ui-fork-new-worktree',
    parentAgentId: 'parent-1',
    pinned: true,
    unread: true,
    previewText: 'Working (12s • esc to interrupt)',
    shellCommand: 'git status --short',
    shellCommandStartedAt: now - 125_000,
    terminalStatus: {
      kind: 'shell',
      activity: 'busy',
      busy: true,
      cwd: '/repo',
      title: '',
      lastExitCode: null,
      runningCommand: 'git status --short',
      runningCommandStartedAt: now - 125_000,
      source: 'shell-status-marker',
    },
  }) }, now);

  assert.deepStrictEqual(
    {
      kind: live.kind,
      title: live.title,
      rowTitle: live.rowTitle,
      commandTitle: live.commandTitle,
      detailLabel: live.detailLabel,
      lifecycleStatus: live.lifecycleStatus,
      turnActive: live.turnActive,
      statusIndicatorVisible: live.statusIndicatorVisible,
      pinned: live.pinned,
      unread: live.unread,
      forkedToNewWorktree: live.forkedToNewWorktree,
      requiresResume: live.requiresResume,
      ageLabel: live.ageLabel,
      ageVisible: live.ageVisible,
    },
    {
      kind: 'agent',
      title: '值值Debugger',
      rowTitle: '值值Debugger · Running 2m: git status --short · /repo',
      commandTitle: 'Running 2m: git status --short',
      detailLabel: 'Running 2m: git status --short',
      lifecycleStatus: 'running',
      turnActive: true,
      statusIndicatorVisible: true,
      pinned: true,
      unread: false,
      forkedToNewWorktree: true,
      requiresResume: false,
      ageLabel: '2d',
      ageVisible: false,
    },
    'live agent row state should centralize title, lifecycle, turn activity, user flags, and fork marker'
  );

  const lastCommandState = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    command: 'bash',
    terminalBusy: false,
    shellLastCommand: 'npm test',
    shellLastCommandDurationMs: 12_400,
    terminalStatus: {
      kind: 'shell',
      activity: 'idle',
      busy: false,
      cwd: '/repo',
      title: '',
      lastExitCode: 1,
      lastCommand: 'npm test',
      lastCommandDurationMs: 12_400,
      source: 'shell-status-marker',
    },
  }) }, now);
  assert.strictEqual(
    lastCommandState.commandTitle,
    'Last command: npm test (12s, exit 1)',
    'idle shell rows should expose the most recent command in row tooltips'
  );
  assert.strictEqual(lastCommandState.detailLabel, 'Last command: npm test (12s, exit 1)');
  assert.strictEqual(lastCommandState.ageLabel, '2d');
  assert.strictEqual(lastCommandState.ageVisible, true);

  for (const command of ['bash', 'zsh', 'sh', 'fish']) {
    const shell = agent({ command, terminalBusy: true, shellCommand: 'sleep 2', shellCommandStartedAt: now });
    const short = buildAgentRowDisplayState({ kind: 'agent', agent: shell }, now);
    assert.strictEqual(short.turnActive, true, 'presentation delay must not change authoritative activity');
    assert.strictEqual(short.statusIndicatorDelayMs, 1000);
    const next = buildAgentRowDisplayState({ kind: 'agent', agent: { ...shell, shellCommandStartedAt: now + 5 } }, now);
    assert.notStrictEqual(next.statusIndicatorKey, short.statusIndicatorKey, 'coalesced commands need independent presentation lifetimes');
    const replaced = buildAgentRowDisplayState({ kind: 'agent', agent: { ...shell, runtimeEpoch: 'replacement' } }, now);
    assert.notStrictEqual(replaced.statusIndicatorKey, short.statusIndicatorKey);
  }
  assert.strictEqual(buildAgentRowDisplayState({ kind: 'agent', agent: agent({ command: 'codex', terminalBusy: true }) }, now).statusIndicatorDelayMs, 0);
  assert.strictEqual(buildAgentRowDisplayState({ kind: 'agent', agent: agent({ command: 'bash', status: 'pending' }) }, now).statusIndicatorDelayMs, 0);
  for (const status of ['pending', 'stopped', 'dead']) {
    const staleWorking = agent({ command: 'bash', terminalBusy: true });
    staleWorking.status = status;
    assert.strictEqual(buildAgentRowDisplayState({ kind: 'agent', agent: staleWorking }, now).statusIndicatorDelayMs, 0,
      'lifecycle feedback must remain immediate even before a working observation is replaced');
  }

  const forcedActiveAge = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    terminalStatus: {
      kind: 'shell',
      activity: 'busy',
      busy: true,
      cwd: '/repo',
      title: '',
      lastExitCode: null,
      runningCommand: 'npm test',
      runningCommandStartedAt: now - 1_000,
      source: 'shell-status-marker',
    },
  }) }, now, {
    ageTimestamp: now,
    forceAgeVisible: true,
  });
  assert.strictEqual(forcedActiveAge.ageLabel, 'now');
  assert.strictEqual(forcedActiveAge.ageVisible, true);

  const cutoff = now - DYNAMIC_PIN_ACTIVITY_WINDOW_MS;
  for (const patch of [
    { lastActivity: now },
    { lastActivity: cutoff - 1, unread: true },
    { attentionUpdatedAt: now, exitedAt: now },
    { runtimeBinding: { kind: 'terminal' }, runtimeObservation: { phase: 'starting' } },
    { runtimeObservation: { phase: 'working' } },
  ]) {
    assert.strictEqual(isAgentDynamicallyPinned({ ...patch, status: 'pending' }, now), false,
      'startup/recovery must not promote pending agents, even with recent or stale attention');
  }
  assert.strictEqual(dynamicPinActivityAt({ status: 'pending', lastActivity: cutoff, unread: true }, now), cutoff,
    'a manually pinned pending agent must not report startup as current task attention');
  assert.strictEqual(
    isAgentDynamicallyPinned({ lastActivity: cutoff + 1 }, now),
    true,
    'recent backend activity should dynamically pin an agent'
  );
  assert.strictEqual(
    isAgentDynamicallyPinned({ lastActivity: cutoff }, now),
    false,
    'dynamic pinning should expire at exactly one hour'
  );
  assert.strictEqual(
    isAgentDynamicallyPinned({
      lastActivity: cutoff - 1,
      runtimeObservation: { phase: 'working' },
    }, now),
    true,
    'working agents should remain dynamically pinned regardless of age'
  );
  assert.strictEqual(
    isAgentDynamicallyPinned({
      lastActivity: cutoff - 1,
      runtimeObservation: { phase: 'waiting' },
    }, now),
    true,
    'agents waiting for user input should remain dynamically pinned'
  );
  assert.strictEqual(
    isAgentDynamicallyPinned({ lastActivity: cutoff - 1, unread: true }, now),
    true,
    'unread agents should remain dynamically pinned'
  );
  assert.strictEqual(
    dynamicPinActivityAt({ lastActivity: cutoff - 1, unread: true }, now),
    now,
    'current attention should display as now'
  );
  assert.strictEqual(
    isAgentDynamicallyPinned({ lastActivity: cutoff - 1, readAttentionAt: now - 1 }, now),
    false,
    'reading an attention item should not count as Agent activity'
  );
  assert.strictEqual(isAgentDynamicallyPinned({ lastActivity: now, archived: true }, now), false);
  assert.strictEqual(isAgentDynamicallyPinned({ lastActivity: now, isMain: true }, now), false);

  assert.strictEqual(isNewWorktreeForkAgent(agent({ source: 'ui-fork-same-worktree', parentAgentId: 'parent-1' })), false);
  assert.strictEqual(isNewWorktreeForkAgent(agent({ source: 'ui-fork-new-worktree', parentAgentId: '' })), false);
  assert.strictEqual(
    buildAgentRowDisplayState({ kind: 'agent', agent: agent({ status: 'stopped', previewText: 'Working (1s • esc to interrupt)' }) }, now).turnActive,
    false,
    'stopped agents should not show a turn-active row state'
  );
  assert.strictEqual(
    buildAgentRowDisplayState({ kind: 'agent', agent: agent({ previewText: '' }) }, now).statusIndicatorVisible,
    false,
    'ordinary live agents should not show a status dot just because their shell is alive'
  );
  assert.strictEqual(
    buildAgentRowDisplayState({ kind: 'agent', agent: agent({ status: 'pending' }) }, now).statusIndicatorVisible,
    true,
    'pending agents should keep an explicit status indicator'
  );
  const resumeRequired = buildAgentRowDisplayState({ kind: 'history', session: session({
    pinned: true,
    unread: true,
    schedule: {
      id: 'daily-debugger',
      kind: 'heartbeat',
      label: 'Every day',
      rrule: 'FREQ=DAILY',
    },
  }), fallbackTitle: 'Fallback' }, now);

  assert.deepStrictEqual(
    {
      kind: resumeRequired.kind,
      title: resumeRequired.title,
      pinned: resumeRequired.pinned,
      unread: resumeRequired.unread,
      requiresResume: resumeRequired.requiresResume,
      statusIndicatorVisible: resumeRequired.statusIndicatorVisible,
      scheduled: resumeRequired.scheduled,
      scheduleTitle: resumeRequired.scheduleTitle,
      detailLabel: resumeRequired.detailLabel,
      ageLabel: resumeRequired.ageLabel,
      ageVisible: resumeRequired.ageVisible,
    },
    {
      kind: 'history',
      title: 'Resume me',
      pinned: true,
      unread: true,
      requiresResume: true,
      statusIndicatorVisible: false,
      scheduled: true,
      scheduleTitle: 'Every day',
      detailLabel: 'Codex',
      ageLabel: '2d',
      ageVisible: true,
    },
    'agent row state should treat resume as an activation state, not a separate row concept'
  );

  const scheduledLive = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    command: 'agy',
    agentRuntimeMode: 'acp',
    runtimeBinding: { kind: 'acp', state: 'idle', scheduledTasks: 1, nextWakeAt: now + 180_000 },
  }) }, now);
  assert.strictEqual(scheduledLive.turnActive, false, 'scheduled wait must not mark the foreground turn active');
  assert.strictEqual(scheduledLive.statusIndicatorVisible, false, 'scheduled wait must not show a spinner');
  assert.strictEqual(scheduledLive.scheduled, true);
  assert.strictEqual(scheduledLive.scheduleTitle, 'Resumes in ~3m');

  const scheduledSoon = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    command: 'agy',
    agentRuntimeMode: 'acp',
    runtimeBinding: { kind: 'acp', state: 'idle', scheduledTasks: 1, nextWakeAt: now + 20_000 },
  }) }, now);
  assert.strictEqual(scheduledSoon.scheduleTitle, 'Resumes soon');

  const scheduledWhileWorking = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    command: 'agy',
    agentRuntimeMode: 'acp',
    runtimeBinding: { kind: 'acp', state: 'working', scheduledTasks: 1, nextWakeAt: now + 180_000 },
  }) }, now);
  assert.strictEqual(scheduledWhileWorking.turnActive, true);
  assert.strictEqual(scheduledWhileWorking.scheduled, false, 'active foreground turn supersedes passive schedule badge');

  const enCopy = codeCopyForLanguage('en');
  const zhCopy = codeCopyForLanguage('zh');
  const backgroundRow = (state: string, detachedCommands: number, overrides = {}, copy = enCopy) =>
    buildAgentRowDisplayState({ kind: 'agent', agent: agent({
      runtimeBinding: { kind: 'acp', state, detachedCommands },
      ...overrides,
    }) }, now, { copy });
  const detached = backgroundRow('idle', 2, { unread: true }, zhCopy);
  assert.strictEqual(detached.turnActive, false);
  assert.strictEqual(detached.statusIndicatorVisible, true);
  assert.strictEqual(detached.detachedTitle, '2 个独立后台任务运行中');
  assert.ok(detached.rowTitle.includes(detached.detachedTitle));
  assert.strictEqual(detached.unread, true, 'an independent task does not suppress a settled reply');
  assert.strictEqual(backgroundRow('idle', 1).detachedTitle, '1 independent background task running');
  assert.strictEqual(backgroundRow('idle', 0).statusIndicatorVisible, false);
  for (const state of ['working', 'waiting-for-input', 'waiting-for-permission', 'interrupting']) {
    const active = backgroundRow(state, 1);
    assert.strictEqual(active.turnActive, true);
    assert.strictEqual(active.statusIndicatorVisible, true);
    assert.ok(!active.detachedTitle, 'foreground status takes precedence over a detached task');
  }
  for (const status of ['pending', 'stopped', 'dead']) {
    assert.ok(!backgroundRow('idle', 1, { status }).detachedTitle);
  }
  for (const status of ['active', 'cancelling', 'failed', 'interrupted']) {
    const chatTurn = { turnId: 'epoch:2', status, message: '', updatedAt: now };
    assert.ok(!backgroundRow('idle', 1, { chatTurn }).detachedTitle);
  }
  for (const state of ['starting', 'unknown']) assert.ok(!backgroundRow(state, 1).detachedTitle);
  assert.strictEqual(formatScheduledWakeCountdown(now + 180_000, now, enCopy), 'Resumes in ~3m');
  assert.strictEqual(formatScheduledWakeCountdown(now + 15_000, now, enCopy), 'Resumes soon');
  assert.strictEqual(formatScheduledWakeSummary(1, now + 180_000, now, enCopy), 'Scheduled · Resumes in ~3m');
  assert.strictEqual(formatScheduledWakeSummary(2, now + 180_000, now, enCopy), '2 scheduled · Resumes in ~3m');
  assert.strictEqual(formatScheduledWakeCountdown(now + 180_000, now, zhCopy), '约 3 分钟后继续');
  assert.strictEqual(formatScheduledWakeCountdown(now + 15_000, now, zhCopy), '即将继续');
  assert.strictEqual(formatScheduledWakeSummary(1, now + 180_000, now, zhCopy), '定时等待 · 约 3 分钟后继续');
  assert.strictEqual(formatScheduledWakeSummary(2, now + 180_000, now, zhCopy), '2 个定时唤醒 · 约 3 分钟后继续');
  const zhRow = buildAgentRowDisplayState({ kind: 'agent', agent: agent({
    command: 'agy',
    agentRuntimeMode: 'acp',
    runtimeBinding: { kind: 'acp', state: 'idle', scheduledTasks: 1, nextWakeAt: now + 180_000 },
  }) }, now, { copy: zhCopy });
  assert.strictEqual(zhRow.scheduleTitle, '约 3 分钟后继续');
  assert.ok(zhRow.rowTitle.includes('约 3 分钟后继续') && !zhRow.rowTitle.includes('Resumes in'),
    'Chinese sidebar accessible rowTitle must use localized schedule countdown');

  console.log('test-code-agent-row-state passed');
}

run();
