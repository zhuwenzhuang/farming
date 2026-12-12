import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AgentRecord } from '../agent-manager-record-types';
import {
  FARMING_GITHUB_REPO,
  FARMING_GITHUB_URL,
  STAR_PROMPT_DAY_MS,
  STAR_PROMPT_INITIAL_THRESHOLD,
} from '../../shared/star-prompt';

const express = require('express');
const { AgentAttentionTracker } = require('../agent-attention.cjs');
const { StarPromptService } = require('../star-prompt-service.cjs');
const { createStarPromptRouter } = require('../star-prompt-router.cjs');

function makeTempConfigDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'farming-star-prompt-test-'));
}

async function runTests(): Promise<void> {
  // 1. Turn threshold (5 turns), deduplication, and lazy gh probing
  {
    const configDir = makeTempConfigDir();
    try {
      let now = 1_700_000_000_000;
      let checkCalls = 0;
      let starCalls = 0;
      let eligibleEvents = 0;

      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        now: () => now,
        ghRunner: {
          async checkStarred() {
            checkCalls += 1;
            return 'not_starred';
          },
          async starRepo() {
            starCalls += 1;
            return true;
          },
        },
      });
      service.on('eligible', () => {
        eligibleEvents += 1;
      });

      assert.equal(STAR_PROMPT_INITIAL_THRESHOLD, 5);
      for (let i = 1; i <= 4; i += 1) {
        assert.equal(service.recordCompletedTurn(`agent-1:epoch-1:${i}`), true);
        // Duplicate key must not double-count
        assert.equal(service.recordCompletedTurn(`agent-1:epoch-1:${i}`), false);
      }

      const beforeFifth = await service.getStatus();
      assert.equal(beforeFifth.completedTurns, 4);
      assert.equal(beforeFifth.eligible, false);
      assert.equal(beforeFifth.probed, false);
      assert.equal(checkCalls, 0, 'Must not probe gh before reaching 5 completed turns');
      assert.equal(eligibleEvents, 0);

      // 5th completed turn crosses threshold and emits once
      assert.equal(service.recordCompletedTurn('agent-1:epoch-1:5'), true);
      assert.equal(eligibleEvents, 1);

      // 6th turn does not re-emit eligible while already eligible
      assert.equal(service.recordCompletedTurn('agent-1:epoch-1:6'), true);
      assert.equal(eligibleEvents, 1);

      const atFifth = await service.getStatus();
      assert.equal(atFifth.completedTurns, 6);
      assert.equal(atFifth.eligible, true);
      assert.equal(atFifth.mode, 'gh');
      assert.equal(atFifth.probed, true);
      assert.equal(atFifth.repoUrl, FARMING_GITHUB_URL);
      assert.equal(checkCalls, 1);

      // Cached probe avoids hammering gh on repeated reads
      const cachedRead = await service.getStatus();
      assert.equal(cachedRead.eligible, true);
      assert.equal(checkCalls, 1);

      // Concurrent 1-click star calls serialize into a single gh PUT
      const [firstStar, secondStar] = await Promise.all([
        service.starWithGh(),
        service.starWithGh(),
      ]);
      assert.equal(starCalls, 1);
      assert.equal(firstStar.ok, true);
      assert.equal(firstStar.starred, true);
      assert.equal(firstStar.status.outcome, 'starred');
      assert.equal(firstStar.status.eligible, false);
      assert.equal(secondStar.starred, true);

      // Persists starred state across restart: routine read does not re-probe gh
      now += 60_000;
      let externalStarred: 'starred' | 'not_starred' | 'unavailable' = 'starred';
      const restarted = new StarPromptService({
        configDir,
        allowInTest: true,
        now: () => now,
        ghRunner: {
          async checkStarred() {
            checkCalls += 1;
            return externalStarred;
          },
          async starRepo() {
            starCalls += 1;
            return true;
          },
        },
      });
      const routineAfterRestart = await restarted.getStatus();
      assert.equal(routineAfterRestart.outcome, 'starred');
      assert.equal(routineAfterRestart.eligible, false);
      assert.equal(checkCalls, 1, 'Routine read on starred instance must not re-probe gh');

      // Explicit fresh probe (?probe=1) detects external unstar and reconciles back to pending
      externalStarred = 'not_starred';
      const afterUnstar = await restarted.getStatus({ probe: true });
      assert.equal(checkCalls, 2);
      assert.equal(afterUnstar.outcome, 'pending');
      assert.equal(afterUnstar.mode, 'gh');
      assert.equal(afterUnstar.eligible, true);

      // Re-starring works again; offline probe never clobbers persisted starred state
      const reStarred = await restarted.starWithGh();
      assert.equal(reStarred.starred, true);
      assert.equal(reStarred.status.outcome, 'starred');
      externalStarred = 'unavailable';
      const offlineCheck = await restarted.getStatus({ probe: true });
      assert.equal(offlineCheck.outcome, 'starred');
      assert.equal(offlineCheck.eligible, false);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 2. Already starred detected via gh probe suppresses prompt permanently
  {
    const configDir = makeTempConfigDir();
    try {
      let checkedRepo = '';
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          async checkStarred(repo: string) {
            checkedRepo = repo;
            return 'starred';
          },
          async starRepo() {
            throw new Error('starRepo must not be called when already starred');
          },
        },
      });
      for (let i = 1; i <= 5; i += 1) service.recordCompletedTurn(`a:e:${i}`);
      const status = await service.getStatus();
      assert.equal(checkedRepo, FARMING_GITHUB_REPO);
      assert.equal(status.outcome, 'starred');
      assert.equal(status.eligible, false);

      // Persisted on disk so routine launches never ask or probe
      const restarted = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          async checkStarred() {
            throw new Error('must not probe on routine read after starred persisted');
          },
          async starRepo() {
            return false;
          },
        },
      });
      const persisted = await restarted.getStatus();
      assert.equal(persisted.outcome, 'starred');
      assert.equal(persisted.eligible, false);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 3. Stale in-flight gh probe cannot overwrite a newer starWithGh() success
  {
    const configDir = makeTempConfigDir();
    try {
      let resolveProbe!: (value: 'not_starred') => void;
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          checkStarred() {
            return new Promise((resolve) => {
              resolveProbe = resolve;
            });
          },
          async starRepo() {
            return true;
          },
        },
      });
      for (let i = 1; i <= 5; i += 1) service.recordCompletedTurn(`race:e:${i}`);
      const pendingProbe = service.getStatus({ probe: true });
      const starResult = await service.starWithGh();
      assert.equal(starResult.starred, true);
      resolveProbe('not_starred');
      const probeStatus = await pendingProbe;
      assert.equal(probeStatus.outcome, 'starred');
      assert.equal(probeStatus.eligible, false);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // Reopening About starts a fresh read. A slow first dialog cannot undo the second.
  {
    const configDir = makeTempConfigDir();
    try {
      let finishFirst!: (value: 'not_starred') => void;
      const first = new Promise<'not_starred'>(resolve => { finishFirst = resolve; });
      let reads = 0;
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          async checkStarred() { return ++reads === 1 ? first : 'starred'; },
          async starRepo() { throw new Error('Opening About must only read'); },
        },
      });
      const previous = service.getStatus({ probe: true });
      const current = await service.getStatus({ probe: true });
      assert.equal(current.outcome, 'starred');
      finishFirst('not_starred');
      assert.equal((await previous).outcome, 'starred');
      assert.equal((await service.getStatus()).outcome, 'starred');
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 4. gh failure falls back to web mode; close backoff 2 -> 7 -> 30 days, opt-out from the 3rd appearance, 4th close ends it
  {
    const configDir = makeTempConfigDir();
    try {
      let now = 1_700_000_000_000;
      let turn = 0;
      const completeTurn = (service: InstanceType<typeof StarPromptService>) => {
        turn += 1;
        return service.recordCompletedTurn(`fb:e:${turn}`);
      };
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        now: () => now,
        ghRunner: {
          async checkStarred() {
            return 'not_starred';
          },
          async starRepo() {
            return false;
          },
        },
      });
      for (let i = 1; i <= 5; i += 1) completeTurn(service);
      const initial = await service.getStatus();
      assert.equal(initial.mode, 'gh');
      assert.equal(initial.eligible, true);
      assert.equal(initial.canDecline, false, 'First appearance must not offer No thanks');

      const failed = await service.starWithGh();
      assert.equal(failed.ok, false);
      assert.equal(failed.starred, false);
      assert.equal(failed.mode, 'web');
      assert.equal(failed.repoUrl, FARMING_GITHUB_URL);
      assert.equal(failed.status.outcome, 'pending');

      // 1st close: 2 days.
      const closed = service.defer();
      assert.equal(closed.outcome, 'pending');
      assert.equal(closed.eligible, false);
      assert.equal(closed.dismissCount, 1);
      assert.equal(closed.deferredUntil, now + 2 * STAR_PROMPT_DAY_MS);

      // Turns during the cooldown do not bring it back.
      completeTurn(service);
      assert.equal((await service.getStatus()).eligible, false);

      // Cooldown elapsed alone is not enough: it waits for a fresh completed turn.
      now += 2 * STAR_PROMPT_DAY_MS + 1;
      assert.equal((await service.getStatus()).eligible, false);
      let eligibleEvents = 0;
      service.on('eligible', () => { eligibleEvents += 1; });
      completeTurn(service);
      assert.equal(eligibleEvents, 1);
      const second = await service.getStatus();
      assert.equal(second.eligible, true);
      assert.equal(second.canDecline, false, 'Second appearance must not offer No thanks');

      // 2nd close: 7 days.
      assert.equal(service.defer().deferredUntil, now + 7 * STAR_PROMPT_DAY_MS);
      now += 7 * STAR_PROMPT_DAY_MS + 1;
      completeTurn(service);
      const third = await service.getStatus();
      assert.equal(third.eligible, true);
      assert.equal(third.canDecline, true, 'Third appearance offers No thanks');

      // 3rd close: 30 days.
      assert.equal(service.defer().deferredUntil, now + 30 * STAR_PROMPT_DAY_MS);
      now += 30 * STAR_PROMPT_DAY_MS + 1;
      completeTurn(service);
      const fourth = await service.getStatus();
      assert.equal(fourth.eligible, true);
      assert.equal(fourth.canDecline, true);

      // 4th close ends the invitations for good, across restarts and arbitrarily later.
      const ended = service.defer();
      assert.equal(ended.outcome, 'dismissed_forever');
      assert.equal(ended.eligible, false);
      now += 365 * STAR_PROMPT_DAY_MS;
      const restarted = new StarPromptService({
        configDir,
        allowInTest: true,
        now: () => now,
        ghRunner: {
          async checkStarred() { return 'not_starred'; },
          async starRepo() { return true; },
        },
      });
      for (let i = 0; i < 20; i += 1) restarted.recordCompletedTurn(`later:${i}`);
      assert.equal((await restarted.getStatus()).eligible, false);
      assert.equal((await restarted.getStatus()).outcome, 'dismissed_forever');
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 4a. Accepting the invitation (About or GitHub) ends automatic invitations, across restarts
  {
    const configDir = makeTempConfigDir();
    try {
      let now = 1_700_000_000_000;
      const runner = {
        async checkStarred(): Promise<'not_starred'> { return 'not_starred'; },
        async starRepo() { return false; },
      };
      const service = new StarPromptService({ configDir, allowInTest: true, now: () => now, ghRunner: runner });
      for (let i = 1; i <= 5; i += 1) service.recordCompletedTurn(`handoff:${i}`);
      assert.equal((await service.getStatus()).eligible, true);

      const handoff = service.accept();
      assert.equal(handoff.outcome, 'pending', 'Accepting never claims a verified star');
      assert.equal(handoff.eligible, false);
      assert.equal(handoff.dismissCount, 0, 'Accepting is not a close');
      assert.equal(handoff.deferredUntil, null);

      now += 365 * STAR_PROMPT_DAY_MS;
      const restarted = new StarPromptService({ configDir, allowInTest: true, now: () => now, ghRunner: runner });
      for (let i = 0; i < 20; i += 1) restarted.recordCompletedTurn(`handoff:later:${i}`);
      const later = await restarted.getStatus({ probe: true });
      assert.equal(later.eligible, false);
      assert.equal(later.outcome, 'pending');
      assert.equal(later.mode, 'gh', 'The About daisy can still star with gh later');
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 4b. No thanks survives a later star + unstar on GitHub (decline is independent of star state)
  {
    const configDir = makeTempConfigDir();
    try {
      let externalStarred: 'starred' | 'not_starred' = 'not_starred';
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          async checkStarred() { return externalStarred; },
          async starRepo() { externalStarred = 'starred'; return true; },
        },
      });
      for (let i = 1; i <= 5; i += 1) service.recordCompletedTurn(`decline:${i}`);
      assert.equal(service.decline().outcome, 'dismissed_forever');
      assert.equal((await service.starWithGh()).status.outcome, 'starred');
      externalStarred = 'not_starred';
      const afterUnstar = await service.getStatus({ probe: true });
      assert.equal(afterUnstar.outcome, 'dismissed_forever');
      assert.equal(afterUnstar.eligible, false);
      service.recordCompletedTurn('decline:after');
      assert.equal((await service.getStatus()).eligible, false);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 4c. Version 1 state migrates: doubled step -> close count, dismissed_forever -> declined
  {
    const configDir = makeTempConfigDir();
    try {
      fs.writeFileSync(path.join(configDir, 'star-prompt-state.json'), JSON.stringify({
        version: 1, completedTurns: 12, nextStep: 20, nextThreshold: 32, deferredUntil: null, outcome: 'pending', updatedAt: 1,
      }));
      const migrated = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: { async checkStarred() { return 'not_starred'; }, async starRepo() { return false; } },
      });
      const status = await migrated.getStatus();
      assert.equal(status.dismissCount, 2);
      assert.equal(status.canDecline, true);
      fs.writeFileSync(path.join(configDir, 'star-prompt-state.json'), JSON.stringify({
        version: 1, completedTurns: 12, nextStep: 5, nextThreshold: 5, deferredUntil: null, outcome: 'dismissed_forever', updatedAt: 1,
      }));
      const declined = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: { async checkStarred() { return 'not_starred'; }, async starRepo() { return false; } },
      });
      assert.equal((await declined.getStatus()).outcome, 'dismissed_forever');
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 5. NODE_ENV=test guard suppresses prompt and gh probing unless opted in
  {
    const configDir = makeTempConfigDir();
    try {
      let probes = 0;
      const service = new StarPromptService({
        configDir,
        env: { NODE_ENV: 'test' },
        ghRunner: {
          async checkStarred() {
            probes += 1;
            return 'not_starred';
          },
          async starRepo() {
            return true;
          },
        },
      });
      for (let i = 1; i <= 6; i += 1) service.recordCompletedTurn(`t:e:${i}`);
      const status = await service.getStatus({ probe: true });
      assert.equal(status.completedTurns, 6);
      assert.equal(status.eligible, false);
      assert.equal(status.mode, 'web');
      assert.equal(probes, 0);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  // 6. AgentAttentionTracker integration: counts real non-shell, non-Main turns only; ignores reads/exits
  {
    const completed: Array<{ agentId: string; attentionSeq: number; runtimeEpoch: string }> = [];
    const agents = new Map<string, AgentRecord>();
    const tracker = new AgentAttentionTracker({
      getAgent: (id: string) => agents.get(id),
      isDisposed: () => false,
      isMainAgent: (id: string) => id === 'main-agent',
      onTurnCompleted: (payload: { agentId: string; attentionSeq: number; runtimeEpoch: string }) => {
        completed.push(payload);
      },
      persistAgent: () => {},
      publishReadState: () => {},
      updateProviderMetadata: () => {},
    });

    const codexAgent = {
      id: 'codex-1',
      command: 'codex',
      status: 'running',
      runtimeEpoch: 'ep-1',
      terminalBusy: false,
      attentionSeq: 0,
      readAttentionSeq: 0,
      unread: false,
      attentionTrackingReady: false,
      lastObservedTurnActive: false,
    } as unknown as AgentRecord;
    agents.set(codexAgent.id, codexAgent);

    tracker.observeAgentAttentionState('codex-1');
    codexAgent.terminalBusy = true;
    tracker.observeAgentAttentionState('codex-1');
    codexAgent.terminalBusy = false;
    tracker.observeAgentAttentionState('codex-1');
    assert.equal(completed.length, 1);
    assert.deepEqual(completed[0], { agentId: 'codex-1', attentionSeq: 1, runtimeEpoch: 'ep-1' });

    // Marking read must NOT emit another turn completion
    tracker.markAgentReadCursor('codex-1', 1);
    tracker.markAgentUnreadCursor('codex-1');
    assert.equal(completed.length, 1);

    // Ephemeral shell completion must NOT count
    const shellAgent = {
      id: 'shell-1',
      command: '/bin/zsh',
      status: 'running',
      runtimeEpoch: 'ep-s',
      terminalBusy: false,
      attentionSeq: 0,
      readAttentionSeq: 0,
      unread: false,
      attentionTrackingReady: false,
      lastObservedTurnActive: false,
    } as unknown as AgentRecord;
    agents.set(shellAgent.id, shellAgent);
    tracker.observeAgentAttentionState('shell-1');
    shellAgent.terminalBusy = true;
    tracker.observeAgentAttentionState('shell-1');
    shellAgent.terminalBusy = false;
    tracker.observeAgentAttentionState('shell-1');
    assert.equal(completed.length, 1);

    // Main agent must NOT count
    const mainAgent = {
      id: 'main-agent',
      command: 'codex',
      status: 'running',
      runtimeEpoch: 'ep-m',
      attentionSeq: 0,
      readAttentionSeq: 0,
    } as unknown as AgentRecord;
    agents.set(mainAgent.id, mainAgent);
    tracker.recordAgentAttentionEvent(mainAgent, 'turn-complete');
    tracker.notifyTurnCompleted(mainAgent);
    assert.equal(completed.length, 1);

    // Process exit must NOT count as a completed turn
    codexAgent.terminalBusy = true;
    tracker.observeAgentAttentionState('codex-1');
    codexAgent.status = 'stopped';
    codexAgent.terminalBusy = false;
    tracker.observeAgentAttentionState('codex-1');
    assert.equal(completed.length, 1);
  }

  // 7. Router HTTP contract & read-only share access guard
  {
    const configDir = makeTempConfigDir();
    let server: http.Server | null = null;
    try {
      let probes = 0;
      const service = new StarPromptService({
        configDir,
        allowInTest: true,
        ghRunner: {
          async checkStarred() {
            probes += 1;
            return 'not_starred';
          },
          async starRepo() {
            return true;
          },
        },
      });
      for (let i = 1; i <= 5; i += 1) service.recordCompletedTurn(`http:e:${i}`);

      const app = express();
      app.use((req: { headers: Record<string, string>; authAccessMode?: string }, _res: unknown, next: () => void) => {
        req.authAccessMode = req.headers['x-test-mode'] === 'read-only' ? 'read-only' : 'owner';
        next();
      });
      app.use('/api/star-prompt', createStarPromptRouter(service));
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>(resolve => server!.once('listening', resolve));
      const address = server.address();
      assert(address && typeof address === 'object');
      const base = `http://127.0.0.1:${address.port}/api/star-prompt`;

      // Read-only cannot probe gh or mutate
      const roGet = await fetch(`${base}?probe=1`, { headers: { 'x-test-mode': 'read-only' } });
      assert.equal(roGet.status, 200);
      const roJson = await roGet.json() as { starPrompt: { eligible: boolean; readOnly: boolean; mode: string } };
      assert.equal(roJson.starPrompt.eligible, false);
      assert.equal(roJson.starPrompt.readOnly, true);
      assert.equal(roJson.starPrompt.mode, 'web');
      assert.equal(probes, 0);

      for (const endpoint of ['star', 'defer', 'dismiss', 'accept']) {
        const roPost = await fetch(`${base}/${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-test-mode': 'read-only' },
          body: '{}',
        });
        assert.equal(roPost.status, 403, `Read-only POST /${endpoint} must return 403`);
      }

      // Owner can read & star with gh
      const ownerGet = await fetch(base);
      assert.equal(ownerGet.status, 200);
      const ownerJson = await ownerGet.json() as { starPrompt: { eligible: boolean; mode: string } };
      assert.equal(ownerJson.starPrompt.eligible, true);
      assert.equal(ownerJson.starPrompt.mode, 'gh');
      assert.equal(probes, 1);

      const starRes = await fetch(`${base}/star`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(starRes.status, 200);
      const starJson = await starRes.json() as { ok: boolean; starred: boolean; status: { outcome: string; eligible: boolean } };
      assert.equal(starJson.ok, true);
      assert.equal(starJson.starred, true);
      assert.equal(starJson.status.outcome, 'starred');
      assert.equal(starJson.status.eligible, false);
    } finally {
      if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  console.log('test-star-prompt passed');
}

void runTests().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
