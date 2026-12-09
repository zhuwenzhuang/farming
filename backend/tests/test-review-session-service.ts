const assert = require('assert');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const { mapReviewCommentAnchor, ReviewSessionService, changedPathsFromNameStatus, normalizeHistoricalReviewChanges } = require('../review-session-service.cjs');
const { ReviewSessionStore } = require('../review-session-store.cjs');
const { ReviewStateStore } = require('../review-state-store.cjs');
const { WorkspaceFileService, gitCommandEnvironment } = require('../workspace-file-service.cjs');

const execFile = promisify(childProcess.execFile);

/**
 * Production always hands ReviewSessionService the real WorkspaceFileService,
 * which merges per-command environments onto its own and pins git's message
 * locale. Mirror that contract so this stub reproduces the stderr a localized
 * workstation would classify, without losing a capture's temporary index.
 */
function execFileWithPinnedGitLocale(command, args, options: { env?: NodeJS.ProcessEnv } = {}) {
  return execFile(command, args, {
    ...options,
    env: gitCommandEnvironment({ ...process.env, ...options.env }),
  });
}

async function git(root, ...args) {
  const { stdout } = await execFile('git', ['-C', root, ...args], { encoding: 'utf8' });
  return stdout.trim();
}

function barrier() {
  let resolve;
  const promise = new Promise(next => {
    resolve = next;
  });
  return { promise, resolve };
}

function nextTurn() {
  return new Promise(resolve => setImmediate(resolve));
}

async function run() {
  const anchor = { id: 'anchor', body: 'check', patchset: 'old', path: 'a.ts', side: 'right', line: 10, range: { start_line: 9, end_line: 10, start_character: 0, end_character: 3 } };
  assert.deepStrictEqual(mapReviewCommentAnchor(anchor, '@@ -2,0 +3,2 @@\n+new\n+new'), { line: 12, range: { ...anchor.range, start_line: 11, end_line: 12 } });
  assert.strictEqual(mapReviewCommentAnchor(anchor, '@@ -9,1 +9,1 @@\n-old\n+new'), null);
  assert.strictEqual(mapReviewCommentAnchor(anchor, '@@ -9,0 +10,2 @@\n+new'), null);
  assert.strictEqual(mapReviewCommentAnchor(anchor, 'deleted file mode 100644'), null);
  assert.strictEqual(mapReviewCommentAnchor({ ...anchor, status: 'resolved', outdated: true }, '@@ -2,0 +3,2 @@'), null);
  assert.deepStrictEqual(mapReviewCommentAnchor({ ...anchor, side: 'left' }, '@@ -9,1 +9,1 @@'), { line: 10, range: anchor.range });

  assert.deepStrictEqual(changedPathsFromNameStatus(['M', 'src/a.ts', 'R100', 'old.ts', 'new.ts', ''].join('\0')), [
    'src/a.ts',
    'old.ts',
    'new.ts',
  ]);

  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-session-'));
  const repository = path.join(temporaryRoot, 'repo');
  const configDir = path.join(temporaryRoot, 'config');
  fs.mkdirSync(repository);
  try {
    await git(repository, 'init');
    await git(repository, 'config', 'user.email', 'review@example.com');
    await git(repository, 'config', 'user.name', 'Review Test');
    fs.writeFileSync(path.join(repository, 'a.txt'), 'a0\n');
    fs.writeFileSync(path.join(repository, 'b.txt'), 'b0\n');
    await git(repository, 'add', 'a.txt', 'b.txt');
    await git(repository, 'commit', '-m', 'base');
    const base = await git(repository, 'rev-parse', 'HEAD');

    fs.writeFileSync(path.join(repository, 'a.txt'), 'a1\n');
    fs.writeFileSync(path.join(repository, 'b.txt'), 'b1\n');
    fs.writeFileSync(path.join(repository, 'untracked.txt'), 'new\n');
    fs.writeFileSync(path.join(repository, 'old-untracked.txt'), 'old\n');
    const oldUntrackedTime = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    fs.utimesSync(path.join(repository, 'old-untracked.txt'), oldUntrackedTime, oldUntrackedTime);

    const fileService = {
      diffMaxBuffer: 8 * 1024 * 1024,
      diffTimeoutMs: 10_000,
      gitPath: 'git',
      execFile: execFileWithPinnedGitLocale,
      async changes(_root, _options) {
        return {
          items: [
            { gitStatus: 'modified', path: 'a.txt' },
            { gitStatus: 'modified', path: 'b.txt' },
            { gitStatus: 'untracked', path: 'old-untracked.txt' },
            { gitStatus: 'untracked', path: 'untracked.txt' },
          ],
          truncated: false,
        };
      },
    };
    const sessionStore = new ReviewSessionStore(configDir);
    const stateStore = new ReviewStateStore(configDir);
    const service = new ReviewSessionService(fileService, sessionStore, stateStore);
    const indexTree = await git(repository, 'write-tree');
    const fromIndex = await service.create({ base: indexTree, root: repository });
    assert.strictEqual(fromIndex.base, indexTree);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${fromIndex.reviewId}/base`), indexTree);
    service.assertRange(fromIndex.reviewId, repository, fromIndex.base, fromIndex.head);
    const blob = await git(repository, 'rev-parse', 'HEAD:a.txt');
    await assert.rejects(() => service.create({ base: blob, root: repository }), /base must be a commit or tree/);
    const tracked = await service.create({ base: 'HEAD', root: repository, scope: 'tracked' });
    assert.strictEqual(tracked.scope, 'tracked');
    assert.strictEqual(await git(repository, 'show', `${tracked.head}:a.txt`), 'a1');
    await assert.rejects(() => git(repository, 'show', `${tracked.head}:untracked.txt`));
    const untracked = await service.create({ base: 'HEAD', modifiedWithinDays: 3, root: repository, scope: 'untracked' });
    assert.strictEqual(untracked.scope, 'untracked');
    assert.strictEqual(untracked.modifiedWithinDays, 3);
    assert.strictEqual(await git(repository, 'show', `${untracked.head}:a.txt`), 'a0');
    assert.strictEqual(await git(repository, 'show', `${untracked.head}:untracked.txt`), 'new');
    await assert.rejects(() => git(repository, 'show', `${untracked.head}:old-untracked.txt`));
    const selected = await service.create({ base: 'HEAD', root: repository, paths: ['a.txt'] });
    assert.deepStrictEqual(selected.paths, ['a.txt']);
    assert.strictEqual(await git(repository, 'show', `${selected.head}:a.txt`), 'a1');
    assert.strictEqual(await git(repository, 'show', `${selected.head}:b.txt`), 'b0');
    await assert.rejects(() => service.create({ base: 'HEAD', root: repository, paths: ['../outside.txt'] }), /file paths are invalid/);

    const originalChanges = fileService.changes;
    fileService.changes = async (_root, options) => {
      assert.strictEqual(options.scope, 'tracked');
      return {
        items: [{ gitStatus: 'renamed', path: 'new-name.txt', previousPath: 'old-name.txt' }],
        truncated: false,
      };
    };
    try {
      assert.deepStrictEqual(
        await service.capturePaths(repository, { scope: 'tracked' }),
        ['new-name.txt', 'old-name.txt'],
      );
    } finally {
      fileService.changes = originalChanges;
    }

    fileService.changes = async (_root, options) => {
      if (options.scope === 'tracked') {
        return {
          items: Array.from({ length: 2001 }, (_, index) => ({
            gitStatus: 'modified',
            path: `tracked-${index}.txt`,
          })),
          truncated: true,
        };
      }
      return originalChanges(_root, options);
    };
    try {
      await assert.rejects(
        () => service.create({ base: 'HEAD', root: repository, scope: 'tracked' }),
        error => error && error.statusCode === 413,
      );
    } finally {
      fileService.changes = originalChanges;
    }

    const manyUntrackedDirectory = path.join(repository, 'untracked-volume');
    fs.mkdirSync(manyUntrackedDirectory);
    for (let index = 0; index < 2055; index += 1) {
      fs.writeFileSync(path.join(manyUntrackedDirectory, `${String(index).padStart(4, '0')}.txt`), `${index}\n`);
    }
    const productionFileService = new WorkspaceFileService({ rgPath: 'rg' });
    try {
      const indexTreeBeforeCapture = await git(repository, 'write-tree');
      const allChanges = await productionFileService.changes(repository, { limit: 2000 });
      assert.strictEqual(allChanges.truncated, true);
      const productionService = new ReviewSessionService(productionFileService, sessionStore, stateStore);
      const trackedWithManyUntracked = await productionService.create({ base: 'HEAD', root: repository, scope: 'tracked' });
      assert.strictEqual(trackedWithManyUntracked.scope, 'tracked');
      assert.strictEqual(await git(repository, 'show', `${trackedWithManyUntracked.head}:a.txt`), 'a1');
      assert.strictEqual(await git(repository, 'show', `${trackedWithManyUntracked.head}:b.txt`), 'b1');
      await assert.rejects(() => git(repository, 'show', `${trackedWithManyUntracked.head}:untracked-volume/0000.txt`));
      assert.strictEqual(await git(repository, 'write-tree'), indexTreeBeforeCapture);
    } finally {
      await productionFileService.dispose();
    }

    assert.deepStrictEqual(normalizeHistoricalReviewChanges(repository, [
      { kind: 'updated', oldText: 'old-1', newText: 'middle', path: path.join(repository, 'history.txt') },
      { kind: 'updated', oldText: 'middle', newText: 'new-1', path: 'history.txt' },
      { kind: 'updated', oldText: 'private', newText: 'ignored', path: path.join(repository, '.git', 'info', 'exclude') },
      { kind: 'updated', oldText: 'outside', newText: 'ignored', path: path.join(temporaryRoot, 'outside.txt') },
    ]), [{
      basePresent: true,
      headPresent: true,
      newText: 'new-1',
      oldText: 'old-1',
      path: 'history.txt',
    }]);
    const nestedWorkspace = path.join(repository, 'nested-workspace');
    fs.mkdirSync(nestedWorkspace);
    fs.writeFileSync(path.join(repository, 'sibling.txt'), 'outside workspace\n');
    fs.symlinkSync(repository, path.join(nestedWorkspace, 'linked-repository'));
    assert.deepStrictEqual(normalizeHistoricalReviewChanges(repository, [
      { kind: 'updated', oldText: 'before\n', newText: 'after\n', path: path.join(nestedWorkspace, 'display.txt') },
      { kind: 'updated', oldText: 'private\n', newText: 'ignored\n', path: path.join(repository, 'sibling.txt') },
      { kind: 'updated', oldText: 'private\n', newText: 'ignored\n', path: 'linked-repository/sibling.txt' },
    ], nestedWorkspace), [{
      basePresent: true,
      displayPath: 'display.txt',
      headPresent: true,
      newText: 'after\n',
      oldText: 'before\n',
      path: 'nested-workspace/display.txt',
    }]);
    const historicalService = new ReviewSessionService(fileService, sessionStore, stateStore, {
      resolveAcpReviewChanges(agentId, itemIds) {
        assert.strictEqual(agentId, 'agent-history');
        assert.deepStrictEqual(itemIds, ['tool-1']);
        return [
          { kind: 'updated', oldText: 'historical old\n', newText: 'historical new\n', path: path.join(repository, 'a.txt') },
          { kind: 'added', oldText: '', newText: 'created then\n', path: 'created.txt' },
          { kind: 'deleted', oldText: 'deleted then\n', newText: '', path: 'deleted.txt' },
          { kind: 'updated', oldText: 'outside\n', newText: 'outside now\n', path: path.join(temporaryRoot, 'outside.txt') },
        ];
      },
      resolveAgentRoot: agentId => agentId === 'agent-history' ? repository : '',
    });
    const historical = await historicalService.createFromAcp({ agentId: 'agent-history', itemIds: ['tool-1'] });
    assert.deepStrictEqual(historical.paths, ['a.txt', 'created.txt', 'deleted.txt']);
    assert.strictEqual(await git(repository, 'show', `${historical.base}:a.txt`), 'historical old');
    assert.strictEqual(await git(repository, 'show', `${historical.head}:a.txt`), 'historical new');
    assert.strictEqual(await git(repository, 'show', `${historical.head}:created.txt`), 'created then');
    await assert.rejects(() => git(repository, 'show', `${historical.base}:created.txt`));
    assert.strictEqual(await git(repository, 'show', `${historical.base}:deleted.txt`), 'deleted then');
    await assert.rejects(() => git(repository, 'show', `${historical.head}:deleted.txt`));
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${historical.reviewId}/base`), historical.base);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${historical.reviewId}/1`), historical.head);
    historicalService.assertRange(historical.reviewId, repository, historical.base, historical.head);
    const reopenedHistorical = await historicalService.createFromAcp({ agentId: 'agent-history', itemIds: ['tool-1'] });
    assert.strictEqual(reopenedHistorical.reviewId, historical.reviewId);
    await historicalService.refresh(historical.reviewId);
    const originalEvidence = await historicalService.createFromAcp({ agentId: 'agent-history', itemIds: ['tool-1'] });
    assert.strictEqual(originalEvidence.reviewId, historical.reviewId);
    assert.strictEqual(originalEvidence.head, historical.head, 'reopening Agent evidence cannot substitute a newer workspace revision');
    assert.strictEqual(originalEvidence.number, 1);
    const historicalPreview = await historicalService.previewFromAcp({ agentId: 'agent-history', itemIds: ['tool-1'] });
    assert.deepStrictEqual(historicalPreview.changes.map(({ diff: _diff, ...change }) => change), [
      { added: 1, kind: 'updated', path: 'a.txt', removed: 1 },
      { added: 1, kind: 'added', path: 'created.txt', removed: 0 },
      { added: 0, kind: 'deleted', path: 'deleted.txt', removed: 1 },
    ]);
    assert.match(historicalPreview.changes[0].diff, /-historical old/);
    assert.match(historicalPreview.changes[0].diff, /\+historical new/);
    const nonGitWorkspace = path.join(temporaryRoot, 'non-git-workspace');
    fs.mkdirSync(nonGitWorkspace);
    const nonGitPreviewService = new ReviewSessionService(fileService, sessionStore, stateStore, {
      resolveAcpReviewChanges(agentId, itemIds) {
        assert.strictEqual(agentId, 'agent-non-git');
        assert.deepStrictEqual(itemIds, ['tool-1']);
        return [{
          kind: 'updated',
          oldText: 'before\n',
          newText: 'after\n',
          path: path.join(nonGitWorkspace, 'note.txt'),
        }];
      },
      resolveAgentRoot: agentId => agentId === 'agent-non-git' ? nonGitWorkspace : '',
    });
    const nonGitPreview = await nonGitPreviewService.previewFromAcp({ agentId: 'agent-non-git', itemIds: ['tool-1'] });
    assert.deepStrictEqual(nonGitPreview.changes.map(({ diff: _diff, ...change }) => change), [
      { added: 1, kind: 'updated', path: 'note.txt', removed: 1 },
    ]);
    assert.match(nonGitPreview.changes[0].diff, /-before/);
    assert.match(nonGitPreview.changes[0].diff, /\+after/);
    await assert.rejects(
      () => nonGitPreviewService.createFromAcp({ agentId: 'agent-non-git', itemIds: ['tool-1'] }),
      /not a git repository/,
    );
    const first = await service.create({ base: 'HEAD', root: repository });

    assert.strictEqual(first.base, base);
    assert.match(first.reviewId, /^review-[a-f0-9]{32}$/);
    assert.match(first.head, /^[a-f0-9]{40}$/);
    assert.strictEqual(await git(repository, 'show', `${first.head}:a.txt`), 'a1');
    assert.strictEqual(await git(repository, 'show', `${first.head}:untracked.txt`), 'new');
    assert.strictEqual(await git(repository, 'diff', '--cached', '--name-only'), '', 'capture must not modify the real index');
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${first.reviewId}/1`), first.head);
    service.assertRange(first.reviewId, repository, first.base, first.head);

    stateStore.setFileReviewedGerrit({ reviewId: first.reviewId, patchset: first.head, path: 'a.txt', reviewed: true });
    stateStore.setFileReviewedGerrit({ reviewId: first.reviewId, patchset: first.head, path: 'b.txt', reviewed: true });
    stateStore.saveComment({
      reviewId: first.reviewId,
      patchset: first.head,
      comment: { body: 'Fix a.', id: 'a-note', line: 1, patchset: first.head, path: 'a.txt', side: 'right' },
    });
    stateStore.saveComment({
      reviewId: first.reviewId,
      patchset: first.head,
      comment: { body: 'Keep b.', id: 'b-note', line: 1, patchset: first.head, path: 'b.txt', side: 'right' },
    });

    fs.writeFileSync(path.join(repository, 'a.txt'), 'a2\n');
    const second = await service.refresh(first.reviewId);
    assert.strictEqual(second.unchanged, false);
    assert.deepStrictEqual(second.changedPaths, ['a.txt']);
    assert.strictEqual(second.fixesBase, first.head);
    assert.strictEqual(await git(repository, 'show', `${second.head}:a.txt`), 'a2');
    assert.strictEqual(await git(repository, 'show', `${first.head}:a.txt`), 'a1', 'captured revisions must remain immutable');
    assert.strictEqual(await git(repository, 'diff', '--cached', '--name-only'), '', 'refresh must not modify the real index');
    service.assertRange(first.reviewId, repository, first.head, second.head);
    service.assertRange(first.reviewId, repository, first.base, second.head);

    const inherited = stateStore.getPatchsetState(first.reviewId, second.head);
    assert.deepStrictEqual(inherited.reviewedPaths, ['b.txt']);
    assert.deepStrictEqual(inherited.comments.map(comment => ({ id: comment.id, patchset: comment.patchset, status: comment.status, ...(comment.outdated ? { outdated: true } : {}) })), [
      { id: 'a-note', patchset: second.head, status: 'open', outdated: true },
      { id: 'b-note', patchset: second.head, status: 'open' },
    ]);

    const unchanged = await service.refresh(first.reviewId);
    assert.strictEqual(unchanged.unchanged, true);
    assert.strictEqual(unchanged.head, second.head);
    assert.strictEqual(service.get(first.reviewId).revisions.length, 2);

    const captureStableTree = service.captureStableTree.bind(service);
    fs.writeFileSync(path.join(repository, 'a.txt'), 'a3\n');
    const thirdTree = await captureStableTree(repository);
    fs.writeFileSync(path.join(repository, 'a.txt'), 'a4\n');
    const fourthTree = await captureStableTree(repository);
    fs.writeFileSync(path.join(repository, 'a.txt'), 'a5\n');
    const fifthTree = await captureStableTree(repository);
    fs.writeFileSync(path.join(repository, 'a.txt'), 'a6\n');
    const sixthTree = await captureStableTree(repository);

    const firstCaptureEntered = barrier();
    const releaseFirstCapture = barrier();
    let captureCalls = 0;
    service.captureStableTree = async () => {
      captureCalls += 1;
      if (captureCalls === 1) {
        firstCaptureEntered.resolve();
        await releaseFirstCapture.promise;
        return thirdTree;
      }
      return fourthTree;
    };
    const thirdRefresh = service.refresh(first.reviewId);
    await firstCaptureEntered.promise;
    const fourthRefresh = service.refresh(first.reviewId);
    await nextTurn();
    assert.strictEqual(captureCalls, 1, 'a second refresh for the same review must wait before capture');
    releaseFirstCapture.resolve();
    const [third, fourth] = await Promise.all([thirdRefresh, fourthRefresh]);
    assert.strictEqual(third.number, 3);
    assert.strictEqual(third.head, thirdTree);
    assert.strictEqual(fourth.number, 4);
    assert.strictEqual(fourth.fixesBase, thirdTree);
    assert.strictEqual(fourth.head, fourthTree);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${first.reviewId}/3`), thirdTree);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${first.reviewId}/4`), fourthTree);

    const blockedReviewEntered = barrier();
    const releaseBlockedReview = barrier();
    const peerReviewEntered = barrier();
    service.captureStableTree = async (_root, paths) => {
      if (paths === undefined) {
        blockedReviewEntered.resolve();
        await releaseBlockedReview.promise;
        return fifthTree;
      }
      peerReviewEntered.resolve();
      return sixthTree;
    };
    const blockedReviewRefresh = service.refresh(first.reviewId);
    await blockedReviewEntered.promise;
    let peerStarted = false;
    void peerReviewEntered.promise.then(() => {
      peerStarted = true;
    });
    const peerReviewRefresh = service.refresh(selected.reviewId);
    await nextTurn();
    assert.strictEqual(peerStarted, true, 'different reviews must be able to capture in parallel');
    releaseBlockedReview.resolve();
    const [fifth, peer] = await Promise.all([blockedReviewRefresh, peerReviewRefresh]);
    assert.strictEqual(fifth.number, 5);
    assert.strictEqual(peer.number, 2);

    const failedCaptureEntered = barrier();
    const releaseFailedCapture = barrier();
    captureCalls = 0;
    service.captureStableTree = async () => {
      captureCalls += 1;
      if (captureCalls === 1) {
        failedCaptureEntered.resolve();
        await releaseFailedCapture.promise;
        throw new Error('injected capture failure');
      }
      return sixthTree;
    };
    const failedRefresh = service.refresh(first.reviewId);
    await failedCaptureEntered.promise;
    const recoveredRefresh = service.refresh(first.reviewId);
    await nextTurn();
    assert.strictEqual(captureCalls, 1, 'a queued refresh must not overtake a failing refresh');
    releaseFailedCapture.resolve();
    await assert.rejects(failedRefresh, /injected capture failure/);
    const recovered = await recoveredRefresh;
    assert.strictEqual(recovered.number, 6);
    assert.strictEqual(recovered.fixesBase, fifthTree);
    assert.strictEqual(recovered.head, sixthTree);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${first.reviewId}/6`), sixthTree);
    service.captureStableTree = captureStableTree;

    for (const revision of service.get(first.reviewId).revisions) {
      assert.strictEqual(
        await git(repository, 'rev-parse', `refs/farming/reviews/${first.reviewId}/${revision.number}`),
        revision.head,
        `revision ${revision.number} metadata must match its Git ref`,
      );
    }
    assert.throws(() => service.assertRange(first.reviewId, repository, base, '0'.repeat(40)), /does not belong/);

    // 30-day inactivity retention: pruneExpired removes expired sessions, their Git refs, and their ReviewStateStore entries,
    // while keeping recently accessed sessions alive.
    let retentionClock = Date.parse('2026-01-01T00:00:00.000Z');
    const DAY_MS = 24 * 60 * 60 * 1000;
    const retentionSessionStore = new ReviewSessionStore(configDir, {
      file: path.join(configDir, 'retention-sessions.json'),
      now: () => retentionClock,
    });
    const retentionStateStore = new ReviewStateStore(configDir, {
      file: path.join(configDir, 'retention-state.json'),
      now: () => retentionClock,
    });
    const retentionService = new ReviewSessionService(fileService, retentionSessionStore, retentionStateStore);
    const staleSession = await retentionService.create({ root: repository, base });
    const staleSessionId = staleSession.reviewId;
    retentionStateStore.putNotes({
      reviewId: staleSessionId,
      patchset: staleSession.head,
      notes: [{ path: 'tracked.txt', side: 'right', line: 1, placement: 'before', body: 'session walkthrough' }],
    });
    const activeSession = await retentionService.create({ root: repository, base, paths: ['tracked.txt'] });
    const activeSessionId = activeSession.reviewId;

    // Day 20: accessing activeSession refreshes its lastAccessedAt.
    retentionClock += 20 * DAY_MS;
    retentionService.get(activeSessionId);

    // Day 35: staleSession expires (35d idle), activeSession survives (15d idle).
    retentionClock += 15 * DAY_MS;
    const pruned = await retentionService.pruneExpired();
    assert.deepStrictEqual(pruned.removedSessions, [staleSessionId]);
    assert.ok(pruned.removedStates.includes(staleSessionId));
    assert.strictEqual(pruned.removedRefs, 1);
    assert.throws(() => retentionService.get(staleSessionId), /not found/);
    assert.deepStrictEqual(retentionStateStore.getNotes(staleSessionId, staleSession.head), []);
    await assert.rejects(git(repository, 'rev-parse', `refs/farming/reviews/${staleSessionId}/1`));
    assert.strictEqual(retentionService.get(activeSessionId).reviewId, activeSessionId);
    assert.strictEqual(await git(repository, 'rev-parse', `refs/farming/reviews/${activeSessionId}/1`), activeSession.head);

    console.log('test-review-session-service passed');
  } finally {
    fs.rmSync(temporaryRoot, { force: true, recursive: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
