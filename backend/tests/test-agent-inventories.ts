const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AgentExtensionInventory } = require('../agent-extension-inventory.cjs');
const { AgentSessionInventory } = require('../agent-session-inventory.cjs');
const { searchAgentSessions } = require('../agent-session-history.cjs');

function activeFsWatcherCount(): number {
  const getActiveHandles = Reflect.get(process, '_getActiveHandles');
  assert.strictEqual(typeof getActiveHandles, 'function', 'Node must expose active handles for watcher cleanup assertions');
  const handles = Reflect.apply(getActiveHandles, process, []) as unknown[];
  return handles.filter(handle => {
    if (!handle || typeof handle !== 'object') return false;
    const constructor = Reflect.get(handle, 'constructor');
    return typeof constructor === 'function' && constructor.name === 'FSWatcher';
  }).length;
}

async function drainClosedFsWatchers(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-agent-inventories-'));
  const caches: Array<{ close(): Promise<void> }> = [];
  const initialWatcherCount = activeFsWatcherCount();
  try {
  const codexHome = path.join(root, 'codex');
  const sessionsRoot = path.join(codexHome, 'sessions');
  const skillsRoot = path.join(codexHome, 'skills', 'example');
  fs.mkdirSync(sessionsRoot, { recursive: true });
  fs.mkdirSync(skillsRoot, { recursive: true });
  const sessionId = '019fb51c-bf3a-77a0-801e-3c7e6df01a5f';
  const sessionMarker = path.join(sessionsRoot, `rollout-${sessionId}.jsonl`);
  const sessionIndex = path.join(codexHome, 'session_index.jsonl');
  const globalState = path.join(codexHome, '.codex-global-state.json');
  fs.writeFileSync(sessionMarker, 'x'.repeat(70 * 1024));
  fs.writeFileSync(sessionIndex, 'one');
  fs.writeFileSync(globalState, JSON.stringify({ usage: 1 }));
  fs.utimesSync(sessionMarker, new Date('2026-07-31T00:00:00.000Z'), new Date('2026-07-31T00:00:00.000Z'));
  fs.writeFileSync(path.join(skillsRoot, 'SKILL.md'), '---\nname: Example\ndescription: First\n---\n');

  let historyLoads = 0;
  let appendSessionIndexDuringLoad = false;
  let metadataReads = 0;
  const history = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'history.json'),
    listSessions: async () => {
      historyLoads += 1;
      const title = fs.readFileSync(sessionIndex, 'utf8');
      if (appendSessionIndexDuringLoad) fs.appendFileSync(sessionIndex, '-appended');
      return [{
        provider: 'codex',
        providerHomeId: 'default',
        id: sessionId,
        title,
        updatedAt: '2026-01-01T00:00:00.000Z',
        pinned: false,
      }];
    },
  });
  caches.push(history);
  const metadata = () => {
    metadataReads += 1;
    return {
      providerHomes: { codex: [{ id: 'default', path: codexHome }] },
      providerSessionBindings: [],
    };
  };

  const concurrentHistory = await Promise.all([
    history.list(metadata),
    history.list(metadata),
    history.list(metadata),
  ]);
  assert.strictEqual(concurrentHistory[0][0].title, 'one');
  assert.deepStrictEqual(concurrentHistory[1], concurrentHistory[0]);
  assert.deepStrictEqual(concurrentHistory[2], concurrentHistory[0]);
  assert.strictEqual(metadataReads, 1, 'Concurrent History readers should share one filesystem inventory pass');
  const authoritativeSnapshot = await history.snapshot(metadata);
  assert.deepStrictEqual(authoritativeSnapshot.authoritativeHomes, [{
    provider: 'codex',
    homeId: 'default',
    homePath: codexHome,
  }]);
  const originalOpen = fs.promises.open;
  let warmTranscriptOpens = 0;
  fs.promises.open = async (...args: Parameters<typeof fs.promises.open>) => {
    if (path.resolve(String(args[0])) === sessionMarker) warmTranscriptOpens += 1;
    return originalOpen(...args);
  };
  try {
    assert.strictEqual((await history.list(metadata))[0].updatedAt, '2026-07-31T00:00:00.000Z');
    assert.strictEqual((await history.list(metadata))[0].title, 'one');
  } finally {
    fs.promises.open = originalOpen;
  }
  assert.strictEqual(warmTranscriptOpens, 0, 'Warm History reads must not reopen unchanged transcript contents');
  assert.strictEqual(historyLoads, 1);
  fs.writeFileSync(globalState, JSON.stringify({ usage: 2 }));
  assert.strictEqual((await history.list(metadata))[0].title, 'one');
  assert.strictEqual(historyLoads, 1, 'unrelated Codex global-state churn should not rebuild History');
  fs.appendFileSync(sessionMarker, 'new activity');
  fs.utimesSync(sessionMarker, new Date('2026-07-31T00:01:00.000Z'), new Date('2026-07-31T00:01:00.000Z'));
  assert.strictEqual((await history.list(metadata))[0].updatedAt, '2026-07-31T00:01:00.000Z');
  assert.strictEqual(historyLoads, 1, 'Transcript appends should refresh activity without reparsing the inventory');
  fs.writeFileSync(globalState, JSON.stringify({ usage: 3, 'pinned-thread-ids': [sessionId] }));
  assert.strictEqual((await history.list(metadata))[0].pinned, true);
  assert.strictEqual(historyLoads, 1, 'Codex presentation state should overlay without reparsing History');
  fs.writeFileSync(sessionIndex, 'two-two');
  assert.strictEqual((await history.list(metadata))[0].title, 'two-two');
  assert.strictEqual(historyLoads, 2, 'History should reconcile a changed provider Home before returning');
  fs.writeFileSync(sessionIndex, 'three');
  appendSessionIndexDuringLoad = true;
  assert.strictEqual((await history.list(metadata))[0].title, 'three');
  appendSessionIndexDuringLoad = false;
  assert.strictEqual(
    (await history.list(metadata))[0].title,
    'three-appended',
    'The next read should converge after an append that raced the previous load',
  );
  assert.strictEqual(historyLoads, 4, 'An append-only source should not exhaust reconciliation retries');

  const piHome = path.join(root, 'pi');
  const firstPiSessionsRoot = path.join(root, 'pi-custom-sessions-a');
  const secondPiSessionsRoot = path.join(root, 'pi-custom-sessions-directory-b');
  fs.mkdirSync(piHome, { recursive: true });
  fs.mkdirSync(firstPiSessionsRoot, { recursive: true });
  fs.mkdirSync(secondPiSessionsRoot, { recursive: true });
  fs.writeFileSync(path.join(piHome, 'settings.json'), JSON.stringify({ sessionDir: firstPiSessionsRoot }));
  const firstPiId = 'pi-inventory.custom-1';
  const firstPiSession = path.join(firstPiSessionsRoot, `2026-08-01T00-00-00-000Z_${firstPiId}.jsonl`);
  fs.writeFileSync(firstPiSession, [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: firstPiId,
      timestamp: '2026-08-01T00:00:00.000Z',
      cwd: '/repo/pi-inventory',
    }),
    JSON.stringify({
      type: 'message',
      id: 'pi-user-1',
      parentId: null,
      timestamp: '2026-08-01T00:00:01.000Z',
      message: { role: 'user', content: 'Pi inventory first title' },
    }),
  ].join('\n'));

  const piHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'pi-history.json'),
  });
  caches.push(piHistory);
  const piMetadata = () => ({
    providerHomes: { pi: [{ id: 'default', path: piHome }] },
    providerSessionBindings: [],
  });
  let piSessions = await piHistory.list(piMetadata);
  assert.deepStrictEqual(piSessions.map(session => session.id), [firstPiId]);
  assert.strictEqual(piSessions[0].title, 'Pi inventory first title');

  fs.appendFileSync(firstPiSession, `\n${JSON.stringify({
    type: 'session_info',
    id: 'pi-info-1',
    parentId: 'pi-user-1',
    timestamp: '2026-08-01T00:00:02.000Z',
    name: 'Pi inventory appended title',
  })}`);
  piSessions = await piHistory.list(piMetadata);
  assert.strictEqual(
    piSessions[0].title,
    'Pi inventory appended title',
    'Pi transcript appends must invalidate cached metadata even when the session id is not a UUID',
  );

  const rewrittenPiId = 'pi-inventory.rewritten-identity';
  fs.writeFileSync(firstPiSession, [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: rewrittenPiId,
      timestamp: '2026-08-01T00:00:03.000Z',
      cwd: '/repo/pi-inventory',
    }),
    JSON.stringify({
      type: 'message',
      id: 'pi-user-rewritten',
      parentId: null,
      timestamp: '2026-08-01T00:00:04.000Z',
      message: { role: 'user', content: 'Pi inventory rewritten identity' },
    }),
  ].join('\n'));
  piSessions = await piHistory.list(piMetadata);
  assert.deepStrictEqual(
    piSessions.map(session => session.id),
    [rewrittenPiId],
    'A changed Pi header identity must rebuild the base inventory instead of retaining stale cached identity',
  );

  const secondPiId = 'pi-inventory.custom-2';
  fs.writeFileSync(path.join(secondPiSessionsRoot, `2026-08-01T00-01-00-000Z_${secondPiId}.jsonl`), [
    JSON.stringify({
      type: 'session',
      version: 3,
      id: secondPiId,
      timestamp: '2026-08-01T00:01:00.000Z',
      cwd: '/repo/pi-inventory',
    }),
    JSON.stringify({
      type: 'message',
      id: 'pi-user-2',
      parentId: null,
      timestamp: '2026-08-01T00:01:01.000Z',
      message: { role: 'user', content: 'Pi inventory second root' },
    }),
  ].join('\n'));
  fs.writeFileSync(path.join(piHome, 'settings.json'), JSON.stringify({ sessionDir: secondPiSessionsRoot }));
  piSessions = await piHistory.list(piMetadata);
  assert.deepStrictEqual(
    piSessions.map(session => session.id),
    [secondPiId],
    'Pi inventory must follow settings.json sessionDir changes instead of fingerprinting only the default root',
  );

  const agyHome = path.join(root, 'agy');
  const agySessionId = '7e226e8d-251c-46e7-8d30-32ad256613f6';
  const agyBrainSessionRoot = path.join(agyHome, 'brain', agySessionId);
  const agyLogsDir = path.join(agyBrainSessionRoot, '.system_generated', 'logs');
  const agyStepsDir = path.join(agyBrainSessionRoot, '.system_generated', 'steps', '1');
  const agyTasksDir = path.join(agyBrainSessionRoot, '.system_generated', 'tasks');
  const agyMessagesDir = path.join(agyBrainSessionRoot, '.system_generated', 'messages');
  const agyScratchDir = path.join(agyBrainSessionRoot, 'scratch');
  const agyUploadsDir = path.join(agyBrainSessionRoot, '.user_uploaded');
  fs.mkdirSync(agyLogsDir, { recursive: true });
  fs.mkdirSync(agyStepsDir, { recursive: true });
  fs.mkdirSync(agyTasksDir, { recursive: true });
  fs.mkdirSync(agyMessagesDir, { recursive: true });
  fs.mkdirSync(agyScratchDir, { recursive: true });
  fs.mkdirSync(agyUploadsDir, { recursive: true });
  const agyTranscript = path.join(agyLogsDir, 'transcript.jsonl');
  fs.writeFileSync(agyTranscript, `${JSON.stringify({
    type: 'USER_INPUT',
    created_at: '2026-08-01T00:00:00.000Z',
    content: 'Antigravity scoped brain inventory',
    cwd: '/repo/agy-inventory',
  })}\n`);
  fs.writeFileSync(path.join(agyStepsDir, 'output.txt'), 'step output');
  fs.writeFileSync(path.join(agyTasksDir, 'task.json'), '{}');
  fs.writeFileSync(path.join(agyMessagesDir, 'msg.json'), '{}');
  fs.writeFileSync(path.join(agyScratchDir, 'note.md'), 'scratch');
  fs.writeFileSync(path.join(agyUploadsDir, 'image.png'), 'png');
  const agyHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'agy-history.json'),
  });
  caches.push(agyHistory);
  const agyVisitedDirs: string[] = [];
  const originalAgyReaddir = fs.promises.readdir;
  fs.promises.readdir = async (...args: Parameters<typeof fs.promises.readdir>) => {
    agyVisitedDirs.push(path.resolve(String(args[0])));
    return originalAgyReaddir(...args);
  };
  let agySessions;
  try {
    agySessions = await agyHistory.list(() => ({
      providerHomes: { agy: [{ id: 'default', path: agyHome }] },
      providerSessionBindings: [],
    }));
  } finally {
    fs.promises.readdir = originalAgyReaddir;
  }
  assert.deepStrictEqual(agySessions.map(session => session.id), [agySessionId]);
  for (const ignoredDir of [
    path.dirname(agyStepsDir),
    agyStepsDir,
    agyTasksDir,
    agyMessagesDir,
    agyScratchDir,
    agyUploadsDir,
  ]) {
    assert.strictEqual(
      agyVisitedDirs.includes(path.resolve(ignoredDir)),
      false,
      `Antigravity session inventory must not traverse ${ignoredDir}`,
    );
  }

  const scaleHome = path.join(root, 'scale-codex');
  const scaleSessionsRoot = path.join(scaleHome, 'sessions');
  const scaleSessionsDir = path.join(scaleSessionsRoot, '2026', '08', '01');
  const scaleIndex = path.join(scaleHome, 'session_index.jsonl');
  const scaleClaudeHome = path.join(root, 'scale-claude');
  const scaleClaudeProject = path.join(scaleClaudeHome, 'projects', '-repo-scale');
  const scaleCount = 1_714;
  fs.mkdirSync(scaleSessionsDir, { recursive: true });
  fs.mkdirSync(scaleClaudeProject, { recursive: true });
  const scaleIndexLines: string[] = [];
  for (let index = 0; index < scaleCount; index += 1) {
    const suffix = String(index + 1).padStart(12, '0');
    const id = `019f0000-0000-7000-8000-${suffix}`;
    const title = index === scaleCount - 1 ? 'Needle Codex scale tail' : `Scale Codex ${index + 1}`;
    const timestamp = `2026-08-01T00:${String(index % 60).padStart(2, '0')}:00.000Z`;
    fs.writeFileSync(
      path.join(scaleSessionsDir, `rollout-2026-08-01T00-00-00-${id}.jsonl`),
      `${JSON.stringify({
        timestamp,
        type: 'session_meta',
        payload: { id, cwd: '/repo/scale-codex', source: 'cli' },
      })}\n`,
    );
    scaleIndexLines.push(JSON.stringify({ id, thread_name: title, updated_at: timestamp }));
  }
  fs.writeFileSync(scaleIndex, `${scaleIndexLines.join('\n')}\n`);
  const initialClaudeId = '029f0000-0000-7000-8000-000000000001';
  fs.writeFileSync(path.join(scaleClaudeHome, 'history.jsonl'), `${JSON.stringify({
    sessionId: initialClaudeId,
    display: 'Scale Claude initial',
    project: '/repo/scale-claude',
    timestamp: '2026-08-01T01:00:00.000Z',
  })}\n`);
  fs.writeFileSync(path.join(scaleClaudeProject, `${initialClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: initialClaudeId,
      cwd: '/repo/scale-claude',
      timestamp: '2026-08-01T01:00:00.000Z',
      message: { role: 'user', content: 'Scale Claude initial' },
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: initialClaudeId,
      timestamp: '2026-08-01T01:00:01.000Z',
      aiTitle: 'Scale Claude initial',
    }),
  ].join('\n'));

  const scaleHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'scale-history.json'),
  });
  caches.push(scaleHistory);
  const scaleMetadata = () => ({
    providerHomes: {
      codex: [{ id: 'scale', path: scaleHome }],
      claude: [{ id: 'scale', path: scaleClaudeHome }],
    },
    providerSessionBindings: [],
  });
  const providerRoots = [path.resolve(scaleHome), path.resolve(scaleClaudeHome)];
  const insideProviderRoot = (candidate: unknown): boolean => {
    if (typeof candidate !== 'string' && !Buffer.isBuffer(candidate)) return false;
    const resolved = path.resolve(String(candidate));
    return providerRoots.some(providerRoot => (
      resolved === providerRoot || resolved.startsWith(`${providerRoot}${path.sep}`)
    ));
  };
  const originalReaddir = fs.promises.readdir;
  const originalReaddirSync = fs.readdirSync;
  const originalStatSync = fs.statSync;
  const originalOpenSync = fs.openSync;
  const originalReadFileSync = fs.readFileSync;
  const originalCreateReadStream = fs.createReadStream;
  const synchronousProviderReads: string[] = [];
  const metadataStreams: Array<{ closed: boolean; fd: number | null }> = [];
  let unrelatedTurns = 0;
  let yieldedDuringScan = false;
  fs.promises.readdir = async (...args: Parameters<typeof fs.promises.readdir>) => {
    if (!yieldedDuringScan && path.resolve(String(args[0])) === scaleSessionsRoot) {
      yieldedDuringScan = true;
      await new Promise<void>(resolve => setImmediate(() => {
        unrelatedTurns += 1;
        resolve();
      }));
    }
    return originalReaddir(...args);
  };
  fs.readdirSync = ((candidate: unknown, ...args: unknown[]) => {
    if (insideProviderRoot(candidate)) synchronousProviderReads.push(`readdir:${String(candidate)}`);
    return originalReaddirSync(candidate, ...args);
  }) as typeof fs.readdirSync;
  fs.statSync = ((candidate: unknown, ...args: unknown[]) => {
    if (insideProviderRoot(candidate)) synchronousProviderReads.push(`stat:${String(candidate)}`);
    return originalStatSync(candidate, ...args);
  }) as typeof fs.statSync;
  fs.openSync = ((candidate: unknown, ...args: unknown[]) => {
    if (insideProviderRoot(candidate)) synchronousProviderReads.push(`open:${String(candidate)}`);
    return originalOpenSync(candidate, ...args);
  }) as typeof fs.openSync;
  fs.readFileSync = ((candidate: unknown, ...args: unknown[]) => {
    if (insideProviderRoot(candidate)) synchronousProviderReads.push(`read:${String(candidate)}`);
    return originalReadFileSync(candidate, ...args);
  }) as typeof fs.readFileSync;
  fs.createReadStream = ((candidate: unknown, ...args: unknown[]) => {
    const stream = originalCreateReadStream(candidate, ...args);
    if (insideProviderRoot(candidate)) metadataStreams.push(stream);
    return stream;
  }) as typeof fs.createReadStream;

  let scaleSessions;
  try {
    scaleSessions = await scaleHistory.list(scaleMetadata);
  } finally {
    fs.promises.readdir = originalReaddir;
    fs.readdirSync = originalReaddirSync;
    fs.statSync = originalStatSync;
    fs.openSync = originalOpenSync;
    fs.readFileSync = originalReadFileSync;
    fs.createReadStream = originalCreateReadStream;
  }
  assert.strictEqual(scaleSessions.length, scaleCount + 1, 'production-shaped inventory must return every Codex and Claude session');
  assert.strictEqual(unrelatedTurns, 1, 'an unrelated event-loop turn must run while the authoritative scan is active');
  assert.deepStrictEqual(synchronousProviderReads, [], 'provider discovery must not perform synchronous filesystem reads');
  assert.strictEqual(metadataStreams.length, scaleCount + 1);
  assert.strictEqual(
    metadataStreams.every(stream => stream.closed && stream.fd === null),
    true,
    'every provider metadata stream must be closed before inventory resolves',
  );
  assert.strictEqual(searchAgentSessions(scaleSessions, 'Needle Codex scale tail').total, 1);

  // Concurrent force-refresh requests can invalidate every per-Home attempt
  // before the outer snapshot has a chance to re-read the current metadata.
  let refreshLoads = 0;
  const refreshingHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'refresh-history.json'),
    listSessions: async () => {
      refreshLoads += 1;
      if (refreshLoads <= 3) refreshingHistory.invalidate();
      return [{ provider: 'codex', id: sessionId, title: `revision-${refreshLoads}` }];
    },
  });
  caches.push(refreshingHistory);
  const refreshed = await Promise.all([refreshingHistory.snapshot(metadata), refreshingHistory.snapshot(metadata)]);
  assert.strictEqual(refreshed[0], refreshed[1]);
  assert.strictEqual(refreshed[0].sessions[0].title, 'revision-4');
  assert.strictEqual(refreshed[0].authoritativeHomes.length, 1);
  assert.strictEqual(refreshingHistory.historyPage(), refreshed[0].sessions);
  refreshingHistory.invalidate();
  assert.strictEqual(refreshingHistory.historyPage(), null);
  assert.deepStrictEqual(await refreshingHistory.recentHistory(), []);

  // Each attempt begins with a different Home. A request arriving during
  // the final obsolete read joins the scan and receives the current Home.
  let attempt = 0;
  let joinCurrent: Promise<unknown> | undefined;
  const changingHomes = () => {
    const id = 'home-' + attempt++;
    if (attempt <= 3) queueMicrotask(() => {
      changingHistory.invalidate();
      if (attempt === 3) joinCurrent = changingHistory.snapshot(changingHomes);
    });
    return { providerHomes: { codex: [{ id, path: codexHome }] } };
  };
  const changingHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'changing-homes.json'),
    listSessions: async () => [{ provider: 'codex', id: sessionId, title: 'scan-' + attempt }],
  });
  caches.push(changingHistory);
  const latest = await changingHistory.snapshot(changingHomes);
  assert.strictEqual(await joinCurrent, latest);
  assert.strictEqual(latest.authoritativeHomes[0].homeId, 'home-3');

  // A background page may disappear while a provider scan is in flight.
  // Don't retry its obsolete work unless a live reader shares the scan.
  for (const otherReader of ['none', 'page', 'recovery']) {
    const controller = new AbortController();
    let loads = 0;
    const shared = new AgentSessionInventory({
      cacheFile: path.join(root, 'cache', `abandoned-${otherReader}.json`),
      listSessions: async () => {
        if (++loads === 1) {
          controller.abort();
          shared.invalidate();
        }
        return [{ provider: 'codex', id: sessionId, title: `scan-${loads}` }];
      },
    });
    caches.push(shared);
    const original = shared.snapshot(metadata, controller.signal);
    if (otherReader === 'none') {
      await assert.rejects(original, { name: 'AbortError' });
      assert.strictEqual(loads, 1);
      assert.strictEqual(shared.historyPage(true), null);
      assert.strictEqual((await shared.snapshot(metadata)).sessions[0].title, 'scan-2');
    } else {
      const joined = shared.snapshot(metadata, otherReader === 'page' ? new AbortController().signal : undefined);
      const snapshot = await joined;
      assert.strictEqual(await original, snapshot);
      assert.ok(loads > 1);
      assert.strictEqual(snapshot.sessions[0].title, `scan-${loads}`);
      assert.strictEqual(snapshot.authoritativeHomes.length, 1);
    }
  }

  // Git worktree sessions resolve their History project group to the main repo
  // while keeping their original worktree workspace intact for resuming.
  const mainRepo = path.join(root, 'repo-main');
  const worktreeDir = path.join(root, 'wt-feature-a');
  const deletedSiblingWorktree = path.join(root, 'repo-main-worktrees', 'old-branch');
  const deletedShallowNestedWorktree = path.join(root, 'repo-main', '.worktrees', 'missing');
  const deletedClaudeNestedWorktree = path.join(root, 'repo-main', '.claude', 'worktrees', 'missing');
  const deletedDeepNestedWorktree = path.join(root, 'repo-main', '.worktrees', 'missing', 'a', 'b');
  const independentNestedRepo = path.join(root, 'repo-main', '.worktrees', 'independent-repo');
  fs.mkdirSync(path.join(mainRepo, '.git', 'worktrees', 'wt-feature-a'), { recursive: true });
  fs.mkdirSync(worktreeDir, { recursive: true });
  fs.mkdirSync(path.join(independentNestedRepo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(mainRepo, '.git', 'worktrees', 'wt-feature-a', 'commondir'), '../..\n');
  fs.writeFileSync(path.join(worktreeDir, '.git'), `gitdir: ${path.join(mainRepo, '.git', 'worktrees', 'wt-feature-a')}\n`);
  const worktreeHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'worktree-history.json'),
    listSessions: async () => [
      { provider: 'codex', id: sessionId, cwd: worktreeDir, workspace: worktreeDir, title: 'wt-session' },
      { provider: 'codex', id: '019f0000-0000-7000-8000-000000000099', cwd: deletedSiblingWorktree, workspace: deletedSiblingWorktree, title: 'deleted-wt-session' },
      { provider: 'codex', id: '019f0000-0000-7000-8000-000000000098', cwd: deletedShallowNestedWorktree, workspace: deletedShallowNestedWorktree, title: 'deleted-shallow-nested' },
      { provider: 'codex', id: '019f0000-0000-7000-8000-000000000097', cwd: deletedClaudeNestedWorktree, workspace: deletedClaudeNestedWorktree, title: 'deleted-claude-nested' },
      { provider: 'codex', id: '019f0000-0000-7000-8000-000000000096', cwd: deletedDeepNestedWorktree, workspace: deletedDeepNestedWorktree, title: 'deleted-deep-nested' },
      { provider: 'codex', id: '019f0000-0000-7000-8000-000000000095', cwd: independentNestedRepo, workspace: independentNestedRepo, title: 'independent-nested' },
    ],
  });
  caches.push(worktreeHistory);
  const wtSnapshot = await worktreeHistory.snapshot(metadata);
  const realMainRepo = fs.realpathSync(mainRepo);
  const byTitle = new Map<string, { workspace?: string; historyProjectId?: string }>(
    wtSnapshot.sessions.map((s: { title?: string; workspace?: string; historyProjectId?: string }) => [s.title || '', s]),
  );
  assert.strictEqual(byTitle.get('wt-session')?.workspace, fs.realpathSync(worktreeDir));
  assert.strictEqual(byTitle.get('wt-session')?.historyProjectId, realMainRepo);
  assert.strictEqual(byTitle.get('deleted-wt-session')?.historyProjectId, realMainRepo);
  assert.strictEqual(byTitle.get('deleted-shallow-nested')?.historyProjectId, realMainRepo);
  assert.strictEqual(byTitle.get('deleted-claude-nested')?.historyProjectId, realMainRepo);
  assert.strictEqual(byTitle.get('deleted-deep-nested')?.historyProjectId, realMainRepo);
  assert.strictEqual(byTitle.get('independent-nested')?.historyProjectId, undefined, 'independently owned nested git repo must not be collapsed');

  // A failed refresh must prevent historyPage(true) from promoting a pre-failure cached list as authoritative.
  let failSecondScan = false;
  const failingRefreshHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'failing-refresh-history.json'),
    listSessions: async () => {
      if (failSecondScan) throw new Error('simulated scan failure');
      return [{ provider: 'codex', id: sessionId, cwd: realMainRepo, workspace: realMainRepo, title: 'initial-scan' }];
    },
  });
  caches.push(failingRefreshHistory);
  await failingRefreshHistory.snapshot(metadata);
  assert.strictEqual(failingRefreshHistory.historyPage(true)?.[0]?.title, 'initial-scan');
  failSecondScan = true;
  // Trigger a refresh scan without clearing lastList (simulating concurrent history=recent followed by failed scan).
  fs.writeFileSync(sessionIndex, 'trigger-refresh-fail');
  await assert.rejects(() => failingRefreshHistory.snapshot(metadata), /simulated scan failure/);
  assert.strictEqual(
    failingRefreshHistory.historyPage(true),
    null,
    'historyPage(true) must never promote a pre-failure cached snapshot to an authoritative complete result',
  );

  const unstableHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'unstable-history.json'),
    listSessions: async () => {
      unstableHistory.invalidate();
      return [];
    },
  });
  caches.push(unstableHistory);
  await assert.rejects(unstableHistory.snapshot(metadata), /inventory changed repeatedly while loading/);

  const brokenHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'broken-history.json'),
    listSessions: async () => {
      brokenHistory.invalidate();
      throw Object.assign(new Error('Access denied'), { code: 'EACCES' });
    },
  });
  caches.push(brokenHistory);
  await assert.rejects(brokenHistory.snapshot(metadata), { code: 'EACCES' });

  const unavailableHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'unavailable-history.json'),
    listSessions: async () => [],
  });
  caches.push(unavailableHistory);
  const unavailableSnapshot = await unavailableHistory.snapshot(() => ({
    providerHomes: { qwen: [{ id: 'default', path: path.join(root, 'missing-qwen-home') }] },
    providerSessionBindings: [],
  }));
  assert.deepStrictEqual(
    unavailableSnapshot.authoritativeHomes,
    [],
    'an unavailable Agent Home must not authorize deletion of Farming metadata',
  );

  const disappearingHome = path.join(root, 'disappearing-qwen-home');
  fs.mkdirSync(disappearingHome, { recursive: true });
  const disappearingHistory = new AgentSessionInventory({
    cacheFile: path.join(root, 'cache', 'disappearing-history.json'),
    listSessions: async () => {
      fs.rmSync(disappearingHome, { recursive: true, force: true });
      return [];
    },
  });
  caches.push(disappearingHistory);
  const disappearingSnapshot = await disappearingHistory.snapshot(() => ({
    providerHomes: { qwen: [{ id: 'default', path: disappearingHome }] },
    providerSessionBindings: [],
  }));
  assert.deepStrictEqual(
    disappearingSnapshot.authoritativeHomes,
    [],
    'a Provider Home that disappears during the scan must not authorize deletion',
  );

  const originalWarmOpen = fs.promises.open;
  let repeatedTranscriptOpens = 0;
  fs.promises.open = async (...args: Parameters<typeof fs.promises.open>) => {
    if (insideProviderRoot(args[0]) && String(args[0]).endsWith('.jsonl')) repeatedTranscriptOpens += 1;
    return originalWarmOpen(...args);
  };
  let repeatedScaleSessions;
  try {
    repeatedScaleSessions = await scaleHistory.list(scaleMetadata);
    const repeatedAgain = await scaleHistory.list(scaleMetadata);
    assert.deepStrictEqual(
      repeatedAgain.map(session => `${session.provider}:${session.id}`),
      scaleSessions.map(session => `${session.provider}:${session.id}`),
      'repeated History reads must preserve the complete authoritative result',
    );
    assert.strictEqual(searchAgentSessions(repeatedAgain, 'Needle Codex scale tail').total, 1);
  } finally {
    fs.promises.open = originalWarmOpen;
  }
  assert.strictEqual(repeatedScaleSessions.length, scaleCount + 1);
  assert.strictEqual(repeatedTranscriptOpens, 0, 'warm History and Search must not reopen unchanged transcript contents');

  const externalCodexId = '019f0000-0000-7000-8000-000000001715';
  fs.writeFileSync(
    path.join(scaleSessionsDir, `rollout-2026-08-01T02-00-00-${externalCodexId}.jsonl`),
    `${JSON.stringify({
      timestamp: '2026-08-01T02:00:00.000Z',
      type: 'session_meta',
      payload: { id: externalCodexId, cwd: '/repo/scale-codex', source: 'cli' },
    })}\n`,
  );
  fs.appendFileSync(scaleIndex, `${JSON.stringify({
    id: externalCodexId,
    thread_name: 'External Codex write',
    updated_at: '2026-08-01T02:00:00.000Z',
  })}\n`);
  const externalClaudeId = '029f0000-0000-7000-8000-000000000002';
  fs.writeFileSync(path.join(scaleClaudeProject, `${externalClaudeId}.jsonl`), [
    JSON.stringify({
      type: 'user',
      sessionId: externalClaudeId,
      cwd: '/repo/scale-claude',
      timestamp: '2026-08-01T02:01:00.000Z',
      message: { role: 'user', content: 'External Claude write' },
    }),
    JSON.stringify({
      type: 'ai-title',
      sessionId: externalClaudeId,
      timestamp: '2026-08-01T02:01:01.000Z',
      aiTitle: 'External Claude write',
    }),
  ].join('\n'));
  const externallyRefreshed = await scaleHistory.list(scaleMetadata);
  assert.strictEqual(externallyRefreshed.length, scaleCount + 3);
  assert.strictEqual(searchAgentSessions(externallyRefreshed, 'External Codex write').total, 1);
  assert.strictEqual(searchAgentSessions(externallyRefreshed, 'External Claude write').total, 1);
  scaleHistory.invalidate();
  const invalidatedScaleSessions = await scaleHistory.list(scaleMetadata);
  assert.deepStrictEqual(
    invalidatedScaleSessions.map(session => `${session.provider}:${session.id}`),
    externallyRefreshed.map(session => `${session.provider}:${session.id}`),
    'explicit invalidation must rebuild the same complete authoritative inventory',
  );
  assert.strictEqual(
    activeFsWatcherCount(),
    initialWatcherCount,
    'History inventory must not create a persistent recursive watcher',
  );

  let extensionLoads = 0;
  const extensions = new AgentExtensionInventory({
    cacheFile: path.join(root, 'cache', 'extensions.json'),
    discoverExtensions: options => {
      extensionLoads += 1;
      const skill = path.join(options.providerHomePath, 'skills', 'example', 'SKILL.md');
      return [{
        id: 'skill:example',
        name: fs.readFileSync(skill, 'utf8').includes('Second') ? 'Second' : 'First',
        description: '',
        kind: 'skill',
        scope: 'Home',
        status: 'configured',
        sourceFile: 'skills/example/SKILL.md',
      }];
    },
    readConfiguration: () => ({ exists: false, filePath: 'config.toml', summary: [] }),
  });
  caches.push(extensions);

  assert.strictEqual((await extensions.get('codex', codexHome)).extensions[0].name, 'First');
  assert.strictEqual((await extensions.get('codex', codexHome)).extensions[0].name, 'First');
  assert.strictEqual(extensionLoads, 1);
  fs.writeFileSync(path.join(skillsRoot, 'SKILL.md'), '---\nname: Second\n---\n');
  assert.strictEqual((await extensions.get('codex', codexHome)).extensions[0].name, 'Second');
  assert.strictEqual(extensionLoads, 2, 'Plugins should reconcile a changed Home before returning');
  assert.strictEqual(
    activeFsWatcherCount() - initialWatcherCount,
    0,
    'Extension inventory must use on-demand fingerprinting without leaving recursive filesystem watchers open',
  );
  const probeWatcher = fs.watch(root);
  try {
    assert.ok(
      activeFsWatcherCount() > initialWatcherCount,
      'The active-handle probe must observe a real non-History filesystem watcher',
    );
  } finally {
    probeWatcher.close();
  }

  const migrationCacheFile = path.join(root, 'cache', 'migration-extensions.json');
  const legacyExtensions = new AgentExtensionInventory({
    cacheFile: migrationCacheFile,
    discoverExtensions: () => [{
      id: 'plugin:computer-use',
      name: 'Legacy Computer Use',
      description: '',
      kind: 'plugin',
      scope: 'Plugin',
      status: 'configured',
      sourceFile: 'plugins/computer-use/.codex-plugin/plugin.json',
    }],
    readConfiguration: () => ({ exists: false, filePath: 'config.toml', summary: [] }),
  });
  assert.strictEqual((await legacyExtensions.get('codex', codexHome)).extensions[0].name, 'Legacy Computer Use');
  await legacyExtensions.close();
  const legacySnapshot = JSON.parse(fs.readFileSync(migrationCacheFile, 'utf8'));
  const currentKey = Object.keys(legacySnapshot.entries)[0];
  const legacyKey = JSON.stringify({ version: 2, provider: 'codex', homePath: path.resolve(codexHome) });
  legacySnapshot.entries[legacyKey] = legacySnapshot.entries[currentKey];
  delete legacySnapshot.entries[currentKey];
  fs.writeFileSync(migrationCacheFile, JSON.stringify(legacySnapshot));

  let migrationLoads = 0;
  const migratedExtensions = new AgentExtensionInventory({
    cacheFile: migrationCacheFile,
    discoverExtensions: () => {
      migrationLoads += 1;
      return [{
        id: 'plugin:computer-use',
        name: 'Computer Use',
        description: '',
        kind: 'plugin',
        scope: 'Plugin',
        status: 'configured',
        sourceFile: 'plugins/computer-use/.codex-plugin/plugin.json',
        iconPath: 'plugins/computer-use/assets/app-icon.png',
      }];
    },
    readConfiguration: () => ({ exists: false, filePath: 'config.toml', summary: [] }),
  });
  caches.push(migratedExtensions);
  const migratedComputerUse = (await migratedExtensions.get('codex', codexHome)).extensions[0];
  assert.strictEqual(migratedComputerUse.name, 'Computer Use');
  assert.strictEqual(migratedComputerUse.iconPath, 'plugins/computer-use/assets/app-icon.png');
  assert.strictEqual(migrationLoads, 1, 'Plugin icon schema changes must bypass the previous cached inventory schema');

  console.log('test-agent-inventories passed');
  } finally {
    const closeResults = await Promise.allSettled(caches.map(cache => cache.close()));
    await drainClosedFsWatchers();
    let finalWatcherCount = -1;
    try {
      finalWatcherCount = activeFsWatcherCount();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
    assert.strictEqual(
      closeResults.every(result => result.status === 'fulfilled'),
      true,
      'every inventory cache must close successfully',
    );
    assert.strictEqual(finalWatcherCount, initialWatcherCount, 'inventory close must release every filesystem watcher');
    assert.strictEqual(fs.existsSync(root), false, 'inventory fixtures must remove their exact temporary root');
  }
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
