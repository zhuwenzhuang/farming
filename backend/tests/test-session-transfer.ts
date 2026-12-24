import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

import {
  TRANSFER_CHUNK_SIZE_BYTES,
  assertPathContainedInRoot,
  computeFileChunkHashes,
  describeTransferFiles,
  encodeClaudeProjectDir,
  findExactClaudeSessionFile,
  findExactCodexRolloutFile,
  isSafeTransferSessionId,
  locateTransferSource,
  resolveDestinationArtifactPath,
  sha256File,
  type LocatedTransferSource,
  type TransferProvider,
} from '../session-transfer-adapters.cjs';
import {
  SessionTransferStore,
  TransferConflictError,
  type SessionTransferStoreOptions,
} from '../session-transfer-store.cjs';
import { createSessionTransferRouter } from '../session-transfer-router.cjs';
import {
  OfflineTranscriptError,
  readOfflineSessionTranscript,
  TranscriptUnchanged,
} from '../session-offline-transcript.cjs';
import { listAgentSessions } from '../agent-session-history.cjs';
import { buildAgyTrajectoryMetadataBlob } from '../agy-conversation-store.cjs';
import { TokenAuth, bearerAuthorizationHeader } from '../auth.cjs';
import { ReadOnlyShareStore } from '../read-only-share-store.cjs';
import { QrShareTicketStore, SHARE_TICKET_TTL_MS } from '../qr-share-tickets.cjs';
import { createQrShareRouter, createReadOnlyShareEntryRouter } from '../qr-share-router.cjs';
import {
  loadRemotes,
  parseRemoteUrlAndToken,
  remotesFilePath,
  removeRemote,
  setDefaultRemote,
} from '../farming-remote-store.cjs';
import { runRemoteCommand, runSessionCommand } from '../farming-session-cli.cjs';
import { FarmingSessionStore } from '../farming-session-store.cjs';
import { sessionCuration } from '../../shared/session-curation.js';
import { encodeProviderSessionKey } from '../../shared/provider-session-identity.js';

const sqlite = require('node:sqlite') as {
  DatabaseSync: new (filePath: string, options?: { readOnly?: boolean; timeout?: number }) => {
    close(): void;
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Array<Record<string, unknown>>;
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): unknown;
    };
  };
};

async function makeTempDir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

function createAgyDb(
  dbPath: string,
  sessionId: string,
  workspace: string,
  steps: Array<{ idx: number; stepType: number; payload: string }>,
): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS trajectory_meta (trajectory_id text PRIMARY KEY, cascade_id text, trajectory_type integer, source integer);
      CREATE TABLE IF NOT EXISTS steps (idx integer PRIMARY KEY, step_type integer NOT NULL DEFAULT 0, status integer NOT NULL DEFAULT 0, step_payload blob);
      CREATE TABLE IF NOT EXISTS trajectory_metadata_blob (id text PRIMARY KEY, data blob);
    `);
    const trajId = crypto.randomUUID();
    db.prepare('INSERT OR REPLACE INTO trajectory_meta (trajectory_id, cascade_id, trajectory_type, source) VALUES (?, ?, 1, 1)')
      .run(trajId, sessionId);
    const metaBlob = buildAgyTrajectoryMetadataBlob(sessionId, trajId, workspace);
    db.prepare("INSERT OR REPLACE INTO trajectory_metadata_blob (id, data) VALUES ('main', ?)").run(metaBlob);
    const insert = db.prepare('INSERT OR REPLACE INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, 3, ?)');
    for (const s of steps) {
      insert.run(s.idx, s.stepType, Buffer.from(s.payload, 'utf8'));
    }
  } finally {
    db.close();
  }
}

function createOpenCodeDb(
  dbPath: string,
  sessionId: string,
  directory: string,
  messages: Array<{ id: string; role: 'user' | 'assistant'; text: string; created: number }>,
): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new sqlite.DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS project (id text PRIMARY KEY, worktree text NOT NULL);
      CREATE TABLE IF NOT EXISTS session (id text PRIMARY KEY, project_id text NOT NULL, slug text NOT NULL, directory text NOT NULL, title text NOT NULL, version text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL);
      CREATE TABLE IF NOT EXISTS message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
      CREATE TABLE IF NOT EXISTS part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL);
    `);
    db.prepare('INSERT OR REPLACE INTO project (id, worktree) VALUES (?, ?)').run('proj_1', directory);
    db.prepare('INSERT OR REPLACE INTO session (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sessionId, 'proj_1', 'demo', directory, 'OpenCode Demo', '1.0', 1000, 2000);
    for (const m of messages) {
      db.prepare('INSERT OR REPLACE INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)')
        .run(m.id, sessionId, m.created, m.created, JSON.stringify({ role: m.role }));
      db.prepare('INSERT OR REPLACE INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)')
        .run(`part_${m.id}`, m.id, sessionId, m.created, m.created, JSON.stringify({ type: 'text', text: m.text }));
    }
  } finally {
    db.close();
  }
}

function makeStore(
  configDir: string,
  homes: Partial<Record<TransferProvider, string>>,
  overrides: Partial<Pick<SessionTransferStoreOptions, 'isSessionActive' | 'onSessionCommitted' | 'getSessionCuration'>> = {},
) {
  return new SessionTransferStore({
    configDir,
    resolveProviderHome: (provider: TransferProvider, homeId: string) => ({
      ok: Boolean(homes[provider]),
      providerHomeId: homeId || 'default',
      providerHomePath: homes[provider] || '',
      error: homes[provider] ? undefined : `Missing ${provider} home`,
    }),
    isSessionActive: overrides.isSessionActive || (async () => ({ active: false })),
    runWithSessionAdmission: async <T>(_p: TransferProvider, _sid: string, _hid: string, op: () => Promise<T>) => op(),
    onSessionCommitted: overrides.onSessionCommitted,
    getSessionCuration: overrides.getSessionCuration,
    hostLabel: 'test-dest',
  });
}

async function drivePush(
  store: SessionTransferStore,
  source: LocatedTransferSource,
  opts: { operationId?: string; targetWorkspace?: string; fork?: boolean; force?: boolean } = {},
) {
  const descriptors = await describeTransferFiles(source.files);
  const opId = opts.operationId || `op_${crypto.randomBytes(10).toString('hex')}`;
  const neg = await store.negotiatePush({
    operationId: opId,
    manifest: {
      provider: source.provider,
      sessionId: source.sessionId,
      title: source.title,
      sourceHost: 'test-src',
      sourceWorkspace: source.sourceWorkspace,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
      files: descriptors,
    },
    targetWorkspace: opts.targetWorkspace,
    fork: opts.fork,
    force: opts.force,
  });
  if (neg.alreadyCommitted && neg.commitResult) {
    return { neg, commit: neg.commitResult };
  }
  const byRole = new Map(source.files.map(f => [f.role, f.filePath]));
  for (const item of neg.plan) {
    if (item.action === 'skip') continue;
    const fp = byRole.get(item.role)!;
    if (item.action === 'whole') {
      await store.writePushBlob({ operationId: opId, role: item.role, kind: 'whole', body: await fsp.readFile(fp) });
    } else if (item.action === 'append') {
      const offset = Number(item.baseSourceOffset || 0);
      const buf = (await fsp.readFile(fp)).subarray(offset);
      await store.writePushBlob({ operationId: opId, role: item.role, kind: 'append', offset, body: buf });
    } else if (item.action === 'chunked') {
      const chunkSize = item.chunkSize || TRANSFER_CHUNK_SIZE_BYTES;
      const full = await fsp.readFile(fp);
      for (const ci of item.missingChunks || []) {
        await store.writePushBlob({
          operationId: opId,
          role: item.role,
          kind: 'chunk',
          chunkIndex: ci,
          body: full.subarray(ci * chunkSize, Math.min(full.length, (ci + 1) * chunkSize)),
        });
      }
    }
  }
  const commit = await store.commitPush(opId);
  return { neg, commit };
}

test('session ID validator rejects path traversal and dot segments', () => {
  assert.equal(isSafeTransferSessionId('01a23c7c-1a21-7e93-b975-8c822cfd4857'), true);
  assert.equal(isSafeTransferSessionId('ses_fb3511b25ffelIFfdR36MdzGPA'), true);
  assert.equal(isSafeTransferSessionId('.'), false);
  assert.equal(isSafeTransferSessionId('..'), false);
  assert.equal(isSafeTransferSessionId('../escape'), false);
  assert.equal(isSafeTransferSessionId('a.b'), false);
  assert.equal(isSafeTransferSessionId('a/b'), false);
});

test('Codex push: full, idempotent, incremental append, truncation/divergence 409, and replay-safe fork', async () => {
  const root = await makeTempDir('farming-transfer-codex-');
  try {
    const srcHome = path.join(root, 'src-codex');
    const dstHome = path.join(root, 'dst-codex');
    const cfgDir = path.join(root, 'cfg');
    const sid = '01a23c7c-1a21-7e93-b975-8c822cfd4857';
    const srcFile = path.join(srcHome, 'sessions', '2026', '12', '04', `rollout-2026-12-04T10-00-00-${sid}.jsonl`);
    await fsp.mkdir(path.dirname(srcFile), { recursive: true });
    const turn1 = [
      JSON.stringify({ timestamp: '2026-12-04T10:00:00Z', type: 'session_meta', payload: { id: sid, cwd: '/repo/codex-demo', timestamp: '2026-12-04T10:00:00Z' } }),
      JSON.stringify({ timestamp: '2026-12-04T10:00:01Z', type: 'event_msg', payload: { type: 'user_message', message: 'Hello Codex' } }),
      JSON.stringify({ timestamp: '2026-12-04T10:00:02Z', type: 'event_msg', payload: { type: 'agent_message', message: 'Hi there!' } }),
    ].join('\n') + '\n';
    await fsp.writeFile(srcFile, turn1, 'utf8');

    const store = makeStore(cfgDir, { codex: dstHome });
    await store.init();

    // 1) Initial push
    let located = (await locateTransferSource({ provider: 'codex', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    const first = await drivePush(store, located);
    assert.equal(first.commit.sessionId, sid);
    assert.equal(first.commit.upToDate, false);
    assert.equal(first.commit.uploadedBytes, Buffer.byteLength(turn1));

    const dstPath = await findExactCodexRolloutFile(dstHome, sid);
    assert.ok(dstPath);
    assert.equal((await sha256File(dstPath)).sha256, (await sha256File(srcFile)).sha256);

    // Discovered by Farming History
    const discovered = await listAgentSessions({ providers: ['codex'], codexHome: dstHome });
    assert.ok(discovered.some((s: { id?: string }) => s.id === sid));

    // 2) Re-push identical -> upToDate, 0 bytes
    const second = await drivePush(store, located);
    assert.equal(second.commit.upToDate, true);
    assert.equal(second.commit.uploadedBytes, 0);

    // 3) Append turn 2 -> incremental append sends ONLY delta bytes
    const turn2 = [
      JSON.stringify({ timestamp: '2026-12-04T10:05:00Z', type: 'event_msg', payload: { type: 'user_message', message: 'Second question' } }),
      JSON.stringify({ timestamp: '2026-12-04T10:05:01Z', type: 'event_msg', payload: { type: 'agent_message', message: 'Second answer' } }),
    ].join('\n') + '\n';
    await fsp.appendFile(srcFile, turn2, 'utf8');
    located = (await locateTransferSource({ provider: 'codex', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    const third = await drivePush(store, located);
    assert.equal(third.neg.plan[0].action, 'append');
    assert.equal(third.commit.uploadedBytes, Buffer.byteLength(turn2));
    assert.equal((await sha256File(dstPath)).sha256, (await sha256File(srcFile)).sha256);

    // 4) Truncated source rejected with 409 truncated
    await fsp.writeFile(srcFile, turn1, 'utf8');
    located = (await locateTransferSource({ provider: 'codex', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    await assert.rejects(
      () => drivePush(store, located),
      (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'truncated',
    );

    // 5) Diverged destination rejected with 409 diverged
    await fsp.writeFile(srcFile, turn1 + turn2, 'utf8');
    await fsp.appendFile(dstPath, `${JSON.stringify({ timestamp: '2026-12-04T10:06:00Z', type: 'event_msg', payload: { type: 'user_message', message: 'Remote edit' } })}\n`);
    located = (await locateTransferSource({ provider: 'codex', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    await assert.rejects(
      () => drivePush(store, located),
      (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'diverged',
    );

    // 6) Replay-safe --fork with fixed operationId allocates ONE fork ID and returns it on retry
    const forkOpId = 'op_fork_replay_0001';
    const forked1 = await drivePush(store, located, { operationId: forkOpId, fork: true });
    assert.notEqual(forked1.commit.sessionId, sid);
    const forked2 = await drivePush(store, located, { operationId: forkOpId, fork: true });
    assert.equal(forked2.neg.alreadyCommitted, true);
    assert.equal(forked2.commit.sessionId, forked1.commit.sessionId);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('Agy push: SQLite chunked delta, WAL P0 protection (even --force), step ancestry P1, and DB-only discovery', async () => {
  const root = await makeTempDir('farming-transfer-agy-');
  try {
    const srcHome = path.join(root, 'src-agy');
    const dstHome = path.join(root, 'dst-agy');
    const cfgDir = path.join(root, 'cfg');
    const sid = 'c8426ddf-3e38-4205-ad3b-fa377d8355d2';
    const srcDb = path.join(srcHome, 'conversations', `${sid}.db`);
    const bigPayload = 'A'.repeat(140 * 1024); // Spans multiple 64 KiB chunks
    createAgyDb(srcDb, sid, '/repo/agy-demo', [
      { idx: 0, stepType: 14, payload: bigPayload },
      { idx: 1, stepType: 15, payload: 'initial reply' },
    ]);

    const store = makeStore(cfgDir, { agy: dstHome });
    await store.init();

    // 1) Initial DB-only push (no brain/transcript.jsonl) -> still discovered by listAgentSessions!
    let located = (await locateTransferSource({ provider: 'agy', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    try {
      const first = await drivePush(store, located);
      assert.equal(first.commit.sessionId, sid);
      const dstDb = path.join(dstHome, 'conversations', `${sid}.db`);
      assert.equal(fs.existsSync(dstDb), true);
      const sessions = await listAgentSessions({ providers: ['agy'], agyHome: dstHome });
      assert.ok(sessions.some((s: { id?: string }) => s.id === sid), 'Fresh DB-only Agy destination must be discovered');
    } finally {
      await located.cleanup();
    }

    // 2) Add a step to source DB -> chunked delta uploads strictly fewer bytes than full DB
    const db = new sqlite.DatabaseSync(srcDb);
    try {
      db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (2, 14, 3, ?)').run(Buffer.from('follow-up question'));
    } finally {
      db.close();
    }
    located = (await locateTransferSource({ provider: 'agy', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    try {
      const inc = await drivePush(store, located);
      assert.equal(inc.neg.plan[0].action, 'chunked');
      assert.ok(inc.commit.uploadedBytes < inc.commit.totalBytes, `Expected chunked delta (${inc.commit.uploadedBytes}) < full (${inc.commit.totalBytes})`);
    } finally {
      await located.cleanup();
    }

    // 3) P1 ancestry check: older/shorter DB rejected even when destination matches baseline!
    const olderSrcHome = path.join(root, 'older-agy');
    createAgyDb(path.join(olderSrcHome, 'conversations', `${sid}.db`), sid, '/repo/agy-demo', [
      { idx: 0, stepType: 14, payload: bigPayload },
    ]);
    located = (await locateTransferSource({ provider: 'agy', sessionId: sid, providerHomePath: olderSrcHome, tempRoot: root }))!;
    try {
      await assert.rejects(
        () => drivePush(store, located),
        (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'not_fast_forward',
      );
    } finally {
      await located.cleanup();
    }

    // 4) P0 WAL guard: non-empty destination -wal MUST block replacement even with force: true!
    const dstWal = path.join(dstHome, 'conversations', `${sid}.db-wal`);
    await fsp.writeFile(dstWal, Buffer.from('uncheckpointed-wal-bytes'));
    located = (await locateTransferSource({ provider: 'agy', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    try {
      await assert.rejects(
        () => drivePush(store, located, { force: true }),
        (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'wal_active',
      );
      assert.equal(fs.existsSync(dstWal), true, 'Destination -wal must NEVER be deleted');
    } finally {
      await located.cleanup();
    }
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('Claude push: symlink realpath directory encoding, cwd rewriting, incremental append after rewrite, and active guard', async () => {
  const root = await makeTempDir('farming-transfer-claude-');
  const wsParent = await fsp.mkdtemp(path.join(os.homedir(), '.farming-claude-ws-test-'));
  try {
    const srcHome = path.join(root, 'src-claude');
    const dstHome = path.join(root, 'dst-claude');
    const cfgDir = path.join(root, 'cfg');
    const realWs = path.join(wsParent, 'real_workspace');
    const symlinkWs = path.join(wsParent, 'link_ws');
    await fsp.mkdir(realWs, { recursive: true });
    await fsp.symlink(realWs, symlinkWs);
    const canonicalRealWs = await fsp.realpath(realWs);

    const sid = '19de057f-61b0-464e-894a-cc5a4bf07119';
    const srcFile = path.join(srcHome, 'projects', '-Users-demo-old-project', `${sid}.jsonl`);
    await fsp.mkdir(path.dirname(srcFile), { recursive: true });
    const line1 = [
      JSON.stringify({
        type: 'user',
        sessionId: sid,
        cwd: '/Users/demo/old_project',
        timestamp: '2026-12-04T09:00:00Z',
        message: { role: 'user', content: 'Review this patch' },
      }),
      JSON.stringify({
        type: 'ai-title',
        sessionId: sid,
        timestamp: '2026-12-04T09:00:01Z',
        aiTitle: 'Review this patch',
      }),
    ].join('\n') + '\n';
    await fsp.writeFile(srcFile, line1, 'utf8');

    const store = makeStore(cfgDir, { claude: dstHome });
    await store.init();

    // 1) Push with symlink target workspace -> resolves to realpath & rewrites cwd inside JSONL
    let located = (await locateTransferSource({ provider: 'claude', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    const first = await drivePush(store, located, { targetWorkspace: symlinkWs });
    assert.equal(first.commit.targetWorkspace, canonicalRealWs);

    const expectedDir = path.join(dstHome, 'projects', encodeClaudeProjectDir(canonicalRealWs), `${sid}.jsonl`);
    assert.equal(fs.existsSync(expectedDir), true);
    assert.equal(await findExactClaudeSessionFile(dstHome, sid), expectedDir);
    const installedLine1 = JSON.parse((await fsp.readFile(expectedDir, 'utf8')).trim().split('\n')[0]) as { cwd?: string };
    assert.equal(installedLine1.cwd, canonicalRealWs);

    // Discovered by Farming History with remapped workspace!
    const sessions = await listAgentSessions({ providers: ['claude'], claudeHome: dstHome });
    const found = sessions.find((s: { id?: string }) => s.id === sid);
    assert.ok(found);
    assert.equal(found.cwd, canonicalRealWs);

    // 2) Cross-workspace follow-up push uses verified `whole` (preserving full source SHA-256 + prefix ancestry check) and rewrites cwd!
    const line2 = JSON.stringify({
      type: 'assistant',
      sessionId: sid,
      cwd: '/Users/demo/old_project',
      timestamp: '2026-12-04T09:01:00Z',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Looks clean.' }] },
    }) + '\n';
    await fsp.appendFile(srcFile, line2, 'utf8');
    located = (await locateTransferSource({ provider: 'claude', sessionId: sid, providerHomePath: srcHome, tempRoot: root }))!;
    const second = await drivePush(store, located, { targetWorkspace: symlinkWs });
    assert.equal(second.neg.plan[0].action, 'whole');
    assert.ok(second.neg.plan[0].baseSourceOffset && second.neg.plan[0].baseSourceSha256);
    const lines = (await fsp.readFile(expectedDir, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { cwd?: string });
    assert.equal(lines.length, 3);
    assert.equal(lines[2].cwd, canonicalRealWs);

    // 3) Active session guard blocks even --force
    const activeStore = makeStore(cfgDir, { claude: dstHome }, {
      isSessionActive: async () => ({ active: true, reason: 'Resume pending' }),
    });
    await activeStore.init();
    await assert.rejects(
      () => drivePush(activeStore, located, { targetWorkspace: symlinkWs, force: true }),
      (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'active_session',
    );
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
    await fsp.rm(wsParent, { recursive: true, force: true });
  }
});

test('Crash recovery: interrupted COMMITTING journal finishes installation on startup', async () => {
  const root = await makeTempDir('farming-transfer-crash-');
  try {
    const dstHome = path.join(root, 'dst-codex');
    const cfgDir = path.join(root, 'cfg');
    const sid = '11111111-2222-3333-4444-555555555555';
    const opId = 'op_crash_recovery_01';
    const content = JSON.stringify({ timestamp: '2026-12-04T10:00:00Z', type: 'session_meta', payload: { id: sid, cwd: '/tmp' } }) + '\n';
    const sha = crypto.createHash('sha256').update(content).digest('hex');

    const stagingDir = path.join(cfgDir, 'session-transfers', 'staging', opId);
    const opsDir = path.join(cfgDir, 'session-transfers', 'ops');
    await fsp.mkdir(stagingDir, { recursive: true });
    await fsp.mkdir(opsDir, { recursive: true });
    await fsp.writeFile(path.join(stagingDir, 'codex-rollout.assembled'), content, 'utf8');
    await fsp.writeFile(path.join(opsDir, `${opId}.json`), JSON.stringify({
      operationId: opId,
      status: 'COMMITTING',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      provider: 'codex',
      providerHomeId: 'default',
      providerHomePath: dstHome,
      sourceSessionId: sid,
      targetSessionId: sid,
      targetWorkspace: '',
      fork: false,
      force: false,
      manifest: {
        provider: 'codex',
        sessionId: sid,
        title: 'Crash test',
        sourceHost: 'src',
        sourceWorkspace: '/tmp',
        createdAt: '2026-12-04T10:00:00Z',
        updatedAt: '2026-12-04T10:00:00Z',
        files: [{ role: 'codex-rollout', mode: 'append', size: Buffer.byteLength(content), sha256: sha }],
      },
      plan: [{ role: 'codex-rollout', mode: 'append', action: 'whole', expectedBytes: Buffer.byteLength(content) }],
      uploadedBytes: Buffer.byteLength(content),
    }), 'utf8');

    // Simulate restart -> init() reconciles COMMITTING journal
    const store = makeStore(cfgDir, { codex: dstHome });
    await store.init();

    const installed = await findExactCodexRolloutFile(dstHome, sid);
    assert.ok(installed, 'Interrupted COMMITTING operation should finish installing on restart');
    assert.equal((await fsp.readFile(installed, 'utf8')), content);
    assert.equal(fs.existsSync(stagingDir), false, 'Staging dir should be cleaned after COMMITTED');
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('Offline paged transcript: Codex, Agy, Claude, OpenCode SQLite, and 501 for unsupported provider', async () => {
  const root = await makeTempDir('farming-offline-transcript-');
  try {
    // 1) Unsupported provider -> 501
    await assert.rejects(
      () => readOfflineSessionTranscript({
        provider: 'qwen',
        sessionId: 'abc-123',
        providerHomeId: 'default',
        providerHomePath: root,
      }),
      (err: unknown) => err instanceof OfflineTranscriptError && err.status === 501 && err.code === 'unsupported_provider',
    );

    // 2) Agy multi-turn pagination + stale cursor check
    const agyHome = path.join(root, 'agy');
    const agySid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const agyLog = path.join(agyHome, 'brain', agySid, '.system_generated', 'logs', 'transcript.jsonl');
    await fsp.mkdir(path.dirname(agyLog), { recursive: true });
    const agyLines = [
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>First prompt</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'First answer', thinking: 'hmm' }),
      JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Second prompt</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'Second answer' }),
    ].join('\n') + '\n';
    await fsp.writeFile(agyLog, agyLines, 'utf8');

    const page1 = await readOfflineSessionTranscript({
      provider: 'agy',
      sessionId: agySid,
      providerHomeId: 'default',
      providerHomePath: agyHome,
      maxTurns: 1,
    });
    assert.equal(page1.format, 'acp');
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);
    const page2 = await readOfflineSessionTranscript({
      provider: 'agy',
      sessionId: agySid,
      providerHomeId: 'default',
      providerHomePath: agyHome,
      maxTurns: 1,
      cursor: page1.nextCursor,
    });
    assert.equal(page2.hasMore, false);
    const follow = { provider: 'agy', sessionId: agySid, providerHomeId: 'default', providerHomePath: agyHome,
      knownRevision: page1.followRevision };
    await assert.rejects(() => readOfflineSessionTranscript(follow), TranscriptUnchanged);
    await fsp.appendFile(agyLog, JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>Next</USER_REQUEST>' }) + '\n');
    const changed = await readOfflineSessionTranscript(follow);
    assert.notEqual(changed.followRevision, page1.followRevision);
    assert.ok(JSON.stringify(changed.session?.entries).includes('Next'));

    // 3) OpenCode SQLite offline transcript
    const ocHome = path.join(root, 'opencode');
    const ocSid = 'ses_demo123456';
    createOpenCodeDb(path.join(ocHome, 'opencode.db'), ocSid, '/tmp/oc-ws', [
      { id: 'm1', role: 'user', text: 'Explain optimizer', created: 1000 },
      { id: 'm2', role: 'assistant', text: 'Here is how it works.', created: 1001 },
    ]);
    const ocRes = await readOfflineSessionTranscript({
      provider: 'opencode',
      sessionId: ocSid,
      providerHomeId: 'default',
      providerHomePath: ocHome,
    });
    assert.equal(ocRes.format, 'acp');
    assert.equal(ocRes.title, 'OpenCode Demo');
    assert.ok((ocRes.session?.entries.length || 0) >= 2);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('HTTP auth + CLI end-to-end: remote add/list, session push/share/pull, and read-only token isolation', async () => {
  const root = await makeTempDir('farming-transfer-e2e-');
  let server: http.Server | null = null;
  try {
    const serverCfg = path.join(root, 'server-cfg');
    const clientCfg = path.join(root, 'client-cfg');
    const srcCodex = path.join(root, 'src-codex');
    const dstCodex = path.join(root, 'dst-codex');
    const pullCodex = path.join(root, 'pull-codex');
    await fsp.mkdir(serverCfg, { recursive: true });
    await fsp.mkdir(clientCfg, { recursive: true });

    const tokenAuth = new TokenAuth({ farmingDir: serverCfg, basePath: '/farming' });
    const ownerToken = tokenAuth.getToken();
    const readOnlyToken = tokenAuth.createReadOnlyToken({ expiresAt: Date.now() + 3_600_000 });
    const readOnlyLinks = new ReadOnlyShareStore(serverCfg);

    const metadata = new FarmingSessionStore(serverCfg);
    const store = makeStore(serverCfg, { codex: dstCodex }, {
      getSessionCuration: (provider, sessionId, homeId) => sessionCuration(metadata.getRecordForProviderSessionKey(encodeProviderSessionKey(provider, sessionId, homeId))),
      onSessionCommitted: ({ provider, sessionId, providerHomeId, curation, fillNoteOnly }) => {
        const key = encodeProviderSessionKey(provider, sessionId, providerHomeId);
        const writeNote = curation?.note && (!fillNoteOnly || !sessionCuration(metadata.getRecordForProviderSessionKey(key)).note);
        if (curation && (curation.tags?.length || writeNote)) metadata.setProviderSessionDisplayState(key, {
          ...(curation.tags?.length ? { addTags: curation.tags } : {}), ...(writeNote ? { note: curation.note } : {}),
        });
      },
    });
    await store.init();

    const app = express();
    app.use('/farming/s', createReadOnlyShareEntryRouter(readOnlyLinks, tokenAuth, '/farming'));
    app.use(tokenAuth.middleware());
    app.get('/farming/api/settings', (_request, response) => response.json({ settings: { agentHomes: { codex: [{ id: 'default', path: dstCodex }] } } }));
    const qrTickets = new QrShareTicketStore({ ttlMs: SHARE_TICKET_TTL_MS });
    app.use('/farming/api/share/qr-ticket', createQrShareRouter(tokenAuth, qrTickets, {
      authEnabled: true,
      basePath: '/farming',
      fallbackPort: 0,
      readOnlyLinks,
      readOnlyShareHours: () => 24,
    }));
    let observations = 0;
    app.use('/farming/api', createSessionTransferRouter({
      observeHistory: async () => { observations++; return null; },
      getSessionCuration: (provider, sessionId, homeId) => sessionCuration(metadata.getRecordForProviderSessionKey(encodeProviderSessionKey(provider, sessionId, homeId))),
      authEnabled: () => true,
      store,
      resolveProviderHome: (provider: string, homeId: string) => ({
        ok: provider === 'codex',
        providerHomeId: homeId || 'default',
        providerHomePath: dstCodex,
      }),
    }));

    server = http.createServer(app);
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/farming`;

    // 1) Test remote add strips token from URL & writes 0600 remotes.json
    const parsed = parseRemoteUrlAndToken(`${baseUrl}/?token=${encodeURIComponent(ownerToken)}`);
    assert.equal(parsed.baseUrl, baseUrl);
    assert.equal(parsed.token, ownerToken);
    const cliCtx = { defaultConfigDir: () => clientCfg };
    assert.equal(await runRemoteCommand(['add', 'dev', `${baseUrl}/?token=${encodeURIComponent(ownerToken)}`, '--config-dir', clientCfg], cliCtx), 0);
    const statMode = (await fsp.stat(remotesFilePath(clientCfg))).mode & 0o777;
    assert.equal(statMode, 0o600);
    const remotes = await loadRemotes(clientCfg);
    assert.equal(remotes.defaultRemote, 'dev');
    assert.equal(remotes.remotes.dev.url, baseUrl);

    // 2) Create a source Codex session and push + share via CLI!
    const sid = '22222222-3333-4444-5555-666666666666';
    const srcFile = path.join(srcCodex, 'sessions', '2026', '12', '04', `rollout-2026-12-04T11-00-00-${sid}.jsonl`);
    await fsp.mkdir(path.dirname(srcFile), { recursive: true });
    await fsp.writeFile(srcFile, [
      JSON.stringify({ timestamp: '2026-12-04T11:00:00Z', type: 'session_meta', payload: { id: sid, cwd: '/tmp/e2e' } }),
      JSON.stringify({ timestamp: '2026-12-04T11:00:01Z', type: 'event_msg', payload: { type: 'user_message', message: 'Check E2E' } }),
      JSON.stringify({ timestamp: '2026-12-04T11:00:02Z', type: 'event_msg', payload: { type: 'agent_message', message: 'All good' } }),
    ].join('\n') + '\n', 'utf8');

    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...a: unknown[]) => logs.push(a.join(' '));
    try {
      const code = await runSessionCommand([
        'push', srcFile, '--to', 'dev', '--share', '--tag', 'Review', '--tag', '中文', '--note', 'Transfer note', '--json', '--config-dir', clientCfg,
      ], cliCtx);
      assert.equal(code, 0);
    } finally {
      console.log = origLog;
    }
    const pushOut = JSON.parse(logs.join('\n')) as { sessionId: string; shareUrl?: string; url: string };
    assert.equal(pushOut.sessionId, sid);
    const sessionKey = encodeProviderSessionKey('codex', sid, 'default');
    assert.deepEqual(sessionCuration(metadata.getRecordForProviderSessionKey(sessionKey)).tags, ['review', '中文']);
    metadata.setProviderSessionDisplayState(sessionKey, { addTags: ['destination'] });
    logs.length = 0;
    console.log = (...values: unknown[]) => logs.push(values.join(' '));
    try {
      assert.equal(await runSessionCommand(['push', srcFile, '--to', 'dev', '--tag', 'extra', '--json', '--config-dir', clientCfg], cliCtx), 0);
    } finally { console.log = origLog; }
    assert.equal((JSON.parse(logs.join('\n')) as { upToDate: boolean }).upToDate, true);
    assert.deepEqual(sessionCuration(metadata.getRecordForProviderSessionKey(sessionKey)).tags, ['review', '中文', 'destination', 'extra']);
    assert.equal(sessionCuration(metadata.getRecordForProviderSessionKey(sessionKey)).note, 'Transfer note');
    assert.ok(pushOut.shareUrl?.includes('/farming/s/'), `Expected /farming/s/ share URL, got ${pushOut.shareUrl}`);

    // Verify /farming/s/<code> redirects to ?ftarget=session&provider=codex&session=<sid>
    const shareResp = await fetch(pushOut.shareUrl!, { redirect: 'manual' });
    assert.equal(shareResp.status, 302);
    const location = shareResp.headers.get('location') || '';
    assert.ok(location.includes('ftarget=session'), `Expected ftarget=session in redirect: ${location}`);
    assert.ok(location.includes(`session=${sid}`), `Expected session=${sid} in redirect: ${location}`);

    // 3) Read-only token can GET offline transcript (200) but is BLOCKED (403) from ALL transfer routes including GET pull blob!
    const followUrl = `${baseUrl}/api/agent-sessions/codex/${sid}/transcript?observe=1`;
    const roTranscript = await fetch(followUrl, {
      headers: { Authorization: bearerAuthorizationHeader(readOnlyToken) },
    });
    assert.equal(roTranscript.status, 200);
    const roJson = await roTranscript.json() as { transcript?: { turns?: unknown[] }; tags: string[]; note: string };
    assert.equal(roJson.transcript?.turns?.length, 1);
    assert.ok(roJson.tags.includes('review'));
    assert.equal(roJson.note, 'Transfer note');
    assert.equal(observations, 0);
    const headers = { Authorization: bearerAuthorizationHeader(ownerToken) };
    const { followRevision } = await (await fetch(followUrl, { headers })).json() as { followRevision: string };
    assert.equal(observations, 1);
    assert.equal((await fetch(followUrl + '&after=' + encodeURIComponent(followRevision), { headers })).status, 204);
    assert.equal(observations, 1);

    // Owner starts a pull to get a real pullId, then read-only tries GET /pull/:pullId/blob -> MUST BE 403!
    const pullNeg = await fetch(`${baseUrl}/api/agent-sessions/transfer/pull-negotiate`, {
      method: 'POST',
      headers: { Authorization: bearerAuthorizationHeader(ownerToken), 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'codex', sessionId: sid }),
    });
    assert.equal(pullNeg.status, 200);
    const pullData = await pullNeg.json() as { pullId: string };
    const roPullBlob = await fetch(`${baseUrl}/api/agent-sessions/transfer/pull/${pullData.pullId}/blob?role=codex-rollout&kind=whole`, {
      headers: { Authorization: bearerAuthorizationHeader(readOnlyToken) },
    });
    assert.equal(roPullBlob.status, 403, 'Read-only token must NEVER be allowed to read pull blobs');

    // 4) CLI pull back to a fresh local Codex home!
    const pullLogs: string[] = [];
    console.log = (...a: unknown[]) => pullLogs.push(a.join(' '));
    try {
      const pullCode = await runSessionCommand([
        'pull', sid, '--from', 'dev', '--provider', 'codex', '--provider-home', pullCodex, '--json', '--config-dir', clientCfg,
      ], cliCtx);
      assert.equal(pullCode, 0);
    } finally {
      console.log = origLog;
    }
    const pulledFile = await findExactCodexRolloutFile(pullCodex, sid);
    assert.ok(pulledFile);
    assert.equal((await sha256File(pulledFile)).sha256, (await sha256File(srcFile)).sha256);
    const localMetadata = new FarmingSessionStore(clientCfg);
    assert.equal(sessionCuration(localMetadata.getRecordForProviderSessionKey(sessionKey)).note, 'Transfer note');
    assert.ok(sessionCuration(localMetadata.getRecordForProviderSessionKey(sessionKey)).tags.includes('destination'));
    localMetadata.setProviderSessionDisplayState(sessionKey, { note: 'Destination note' });
    console.log = (...values: unknown[]) => pullLogs.push(values.join(' '));
    try {
      assert.equal(await runSessionCommand(['pull', sid, '--from', 'dev', '--provider', 'codex', '--provider-home', pullCodex, '--json', '--config-dir', clientCfg], cliCtx), 0);
    } finally { console.log = origLog; }
    assert.equal(sessionCuration(new FarmingSessionStore(clientCfg).getRecordForProviderSessionKey(sessionKey)).note, 'Destination note');
    const pullHomeAlias = path.join(root, 'pull-home-alias');
    await fsp.symlink(pullCodex, pullHomeAlias, process.platform === 'win32' ? 'junction' : 'dir');
    await fsp.writeFile(path.join(clientCfg, 'settings.json'), JSON.stringify({ agentHomes: { codex: [{ id: 'default', path: pullHomeAlias }] } }));
    logs.length = 0;
    console.log = (...values: unknown[]) => logs.push(values.join(' '));
    try {
      assert.equal(await runSessionCommand(['push', pulledFile, '--to', 'dev', '--fork', '--json', '--config-dir', clientCfg], cliCtx), 0);
    } finally { console.log = origLog; }
    const forked = JSON.parse(logs.join('\n')) as { sessionId: string };
    assert.notEqual(forked.sessionId, sid);
    assert.equal(sessionCuration(metadata.getRecordForProviderSessionKey(encodeProviderSessionKey('codex', forked.sessionId, 'default'))).note, '');
    assert.ok(sessionCuration(metadata.getRecordForProviderSessionKey(encodeProviderSessionKey('codex', forked.sessionId, 'default'))).tags.includes('review'));
    console.log = (...values: unknown[]) => pullLogs.push(values.join(' '));
    try {
      assert.equal(await runSessionCommand(['pull', sid, '--from', 'dev', '--provider', 'codex', '--provider-home', dstCodex, '--note', 'Explicit daemon note', '--json', '--config-dir', clientCfg], { ...cliCtx, readLocalServer: () => ({ baseUrl, token: ownerToken }) }), 0);
    } finally { console.log = origLog; }
    assert.equal(sessionCuration(metadata.getRecordForProviderSessionKey(sessionKey)).note, 'Explicit daemon note');
    const concurrentOp = `op_${crypto.randomBytes(12).toString('hex')}`;
    const concurrentNegotiation = await store.negotiatePush({
      operationId: concurrentOp,
      fillNoteOnly: true,
      manifest: { provider: 'codex', sessionId: sid, title: 'Concurrent note', sourceHost: 'fixture', sourceWorkspace: '/tmp/e2e', createdAt: '2026-12-04T11:00:00Z', updatedAt: '2026-12-04T11:00:02Z', curation: { note: 'Incoming note' }, files: await describeTransferFiles([{ role: 'codex-rollout', mode: 'append', filePath: srcFile }]) },
    });
    assert.equal(concurrentNegotiation.upToDate, true);
    metadata.setProviderSessionDisplayState(sessionKey, { note: 'Concurrent destination note' });
    await store.commitPush(concurrentOp);
    assert.equal(sessionCuration(metadata.getRecordForProviderSessionKey(sessionKey)).note, 'Concurrent destination note');
    store.dispose();

    // Clean remote helpers
    await setDefaultRemote(clientCfg, 'dev');
    await removeRemote(clientCfg, 'dev');
    assert.equal(Object.keys((await loadRemotes(clientCfg)).remotes).length, 0);
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await fsp.rm(root, { recursive: true, force: true });
  }
});

// Sanity check computeFileChunkHashes helper
test('computeFileChunkHashes aligns with 64 KiB boundary', async () => {
  const root = await makeTempDir('farming-chunk-');
  try {
    const file = path.join(root, 'blob.bin');
    await fsp.writeFile(file, Buffer.alloc(TRANSFER_CHUNK_SIZE_BYTES * 2 + 17, 0x42));
    const res = await computeFileChunkHashes(file, TRANSFER_CHUNK_SIZE_BYTES);
    assert.equal(res.chunkHashes.length, 3);
    assert.equal(res.size, TRANSFER_CHUNK_SIZE_BYTES * 2 + 17);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('Security & correctness regressions: symlink containment, competing create, Agy whole ancestry, oversized JSONL cursor, dotted home QR', async () => {
  const root = await makeTempDir('farming-regressions-');
  try {
    // 1) Symlinked parent directory escape must be rejected on both write and read boundaries
    const home = path.join(root, 'agy-home');
    const outside = path.join(root, 'outside');
    await fsp.mkdir(home, { recursive: true });
    await fsp.mkdir(outside, { recursive: true });
    await fsp.symlink(outside, path.join(home, 'conversations'));
    await assert.rejects(
      () => resolveDestinationArtifactPath({
        provider: 'agy',
        providerHomePath: home,
        sessionId: '11111111-2222-3333-4444-555555555555',
        role: 'agy-db',
      }),
      /symlink|escapes/i,
    );
    await assert.rejects(
      () => assertPathContainedInRoot(home, path.join(home, 'conversations', '11111111-2222-3333-4444-555555555555.db')),
      /symlink|escapes/i,
    );

    // 2) Competing create: two operations negotiate for the same absent session; second must fail with 409 concurrent_modification
    const cfgDir = path.join(root, 'cfg');
    const dstCodex = path.join(root, 'dst-codex');
    const src1 = path.join(root, 'src1.jsonl');
    const src2 = path.join(root, 'src2.jsonl');
    const sid = '01999999-aaaa-bbbb-cccc-1234567890ab';
    await fsp.writeFile(src1, `${JSON.stringify({ type: 'session_meta', payload: { id: sid, cwd: '/repo/a' } })}\n`, 'utf8');
    await fsp.writeFile(src2, `${JSON.stringify({ type: 'session_meta', payload: { id: sid, cwd: '/repo/b' } })}\n`, 'utf8');
    const store = makeStore(cfgDir, { codex: dstCodex });
    await store.init();
    const d1 = await describeTransferFiles([{ role: 'codex-rollout', mode: 'append', filePath: src1 }]);
    const d2 = await describeTransferFiles([{ role: 'codex-rollout', mode: 'append', filePath: src2 }]);
    const n1 = await store.negotiatePush({
      operationId: 'op_compete_1111',
      manifest: { provider: 'codex', sessionId: sid, title: 'T1', sourceHost: 'h1', sourceWorkspace: '/repo/a', createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:00:00Z', files: d1 },
    });
    const n2 = await store.negotiatePush({
      operationId: 'op_compete_2222',
      manifest: { provider: 'codex', sessionId: sid, title: 'T2', sourceHost: 'h2', sourceWorkspace: '/repo/b', createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:00:00Z', files: d2 },
    });
    await store.writePushBlob({ operationId: n1.operationId, role: 'codex-rollout', kind: 'whole', body: await fsp.readFile(src1) });
    await store.writePushBlob({ operationId: n2.operationId, role: 'codex-rollout', kind: 'whole', body: await fsp.readFile(src2) });
    await store.commitPush(n1.operationId);
    await assert.rejects(
      () => store.commitPush(n2.operationId),
      (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'concurrent_modification',
    );

    // 3) Agy DB `whole` mode must STILL verify SQLite step ancestry (cannot bypass via mode: 'whole')
    const agyDst = path.join(root, 'agy-dst');
    const agySid = '22222222-3333-4444-5555-666666666666';
    const agyDstDb = path.join(agyDst, 'conversations', `${agySid}.db`);
    createAgyDb(agyDstDb, agySid, '/repo/ws', [
      { idx: 1, stepType: 1, payload: 'step-one' },
      { idx: 2, stepType: 2, payload: 'step-two-orig' },
    ]);
    const divergedSrcDb = path.join(root, 'diverged-agy.db');
    createAgyDb(divergedSrcDb, agySid, '/repo/ws', [
      { idx: 1, stepType: 1, payload: 'step-one' },
      { idx: 2, stepType: 2, payload: 'step-two-MUTATED' },
    ]);
    const agyStore = makeStore(path.join(root, 'cfg-agy'), { agy: agyDst });
    await agyStore.init();
    const divInfo = await sha256File(divergedSrcDb);
    const agyNeg = await agyStore.negotiatePush({
      operationId: 'op_agy_whole_1111',
      manifest: {
        provider: 'agy',
        sessionId: agySid,
        title: 'Agy whole',
        sourceHost: 'src',
        sourceWorkspace: '/repo/ws',
        createdAt: '2026-12-04T00:00:00Z',
        updatedAt: '2026-12-04T00:00:00Z',
        files: [{ role: 'agy-db', mode: 'whole', size: divInfo.size, sha256: divInfo.sha256 }],
      },
    });
    await agyStore.writePushBlob({ operationId: agyNeg.operationId, role: 'agy-db', kind: 'whole', body: await fsp.readFile(divergedSrcDb) });
    await assert.rejects(
      () => agyStore.commitPush(agyNeg.operationId),
      (err: unknown) => err instanceof TransferConflictError && err.status === 409 && err.reason === 'not_fast_forward',
    );

    // 4) Oversized single JSONL line (>1 MiB) backward pagination strictly advances cursor without stalling
    const bigCodexHome = path.join(root, 'big-codex');
    const bigSid = '01999999-ffff-eeee-dddd-111111111111';
    const bigFile = path.join(bigCodexHome, 'sessions', '2026', '12', '04', `rollout-2026-12-04T00-00-00-${bigSid}.jsonl`);
    await fsp.mkdir(path.dirname(bigFile), { recursive: true });
    const headLine = `${JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Earliest prompt' } })}\n`;
    const hugeLine = `${JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'X'.repeat(1_300_000) } })}\n`;
    const tailLine = `${JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Latest prompt' } })}\n`;
    await fsp.writeFile(bigFile, headLine + hugeLine + tailLine, 'utf8');

    const p1 = await readOfflineSessionTranscript({ provider: 'codex', sessionId: bigSid, providerHomeId: 'default', providerHomePath: bigCodexHome, maxTurns: 1 });
    assert.equal(p1.hasMore, true);
    assert.ok(p1.nextCursor);
    const p2 = await readOfflineSessionTranscript({ provider: 'codex', sessionId: bigSid, providerHomeId: 'default', providerHomePath: bigCodexHome, maxTurns: 1, cursor: p1.nextCursor });
    assert.notEqual(p2.nextCursor, p1.nextCursor, 'Oversized JSONL line must strictly advance cursor backwards');
    const p3 = p2.nextCursor
      ? await readOfflineSessionTranscript({ provider: 'codex', sessionId: bigSid, providerHomeId: 'default', providerHomePath: bigCodexHome, maxTurns: 1, cursor: p2.nextCursor })
      : p2;
    assert.equal(p3.hasMore, false, 'Pagination must eventually reach start of file');

    // 5) QR share router preserves dotted providerHomeId and rejects unsupported session providers
    const qrCfg = path.join(root, 'qr-cfg');
    await fsp.mkdir(qrCfg, { recursive: true });
    const tokenAuth = new TokenAuth({ farmingDir: qrCfg, basePath: '/farming' });
    const ownerToken = tokenAuth.getToken();
    const qrTickets = new QrShareTicketStore({ ttlMs: SHARE_TICKET_TTL_MS });
    const readOnlyLinks = new ReadOnlyShareStore(qrCfg);
    const app = express();
    app.use('/farming/s', createReadOnlyShareEntryRouter(readOnlyLinks, tokenAuth, '/farming'));
    app.use(tokenAuth.middleware());
    app.use('/farming/api/share/qr-ticket', createQrShareRouter(tokenAuth, qrTickets, {
      authEnabled: true,
      basePath: '/farming',
      fallbackPort: 0,
      readOnlyLinks,
      readOnlyShareHours: () => 24,
    }));
    const srv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (srv.address() as { port: number }).port;
      const dottedResp = await fetch(`http://127.0.0.1:${port}/farming/api/share/qr-ticket`, {
        method: 'POST',
        headers: { Authorization: bearerAuthorizationHeader(ownerToken), 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: { kind: 'session', provider: 'codex', sessionId: sid, providerHomeId: 'work.prod' } }),
      });
      assert.equal(dottedResp.status, 200);
      const dottedJson = await dottedResp.json() as { readOnlyUrl: string };
      const follow = await fetch(dottedJson.readOnlyUrl, { redirect: 'manual' });
      assert.equal(follow.status, 302);
      assert.match(follow.headers.get('location') || '', /home=work\.prod/);

      const badProvResp = await fetch(`http://127.0.0.1:${port}/farming/api/share/qr-ticket`, {
        method: 'POST',
        headers: { Authorization: bearerAuthorizationHeader(ownerToken), 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: { kind: 'session', provider: 'qwen', sessionId: sid } }),
      });
      assert.equal(badProvResp.status, 400);
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('large (>1 MiB) Codex rollout recovers session_meta.cwd from header on page 1', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-large-codex-cwd-'));
  try {
    const sid = '01999999-aaaa-7bbb-8ccc-111122223333';
    const sessionDir = path.join(root, 'sessions', '2026', '12', '24');
    await fsp.mkdir(sessionDir, { recursive: true });
    const rolloutPath = path.join(sessionDir, `rollout-2026-12-24T00-00-00-${sid}.jsonl`);
    const fillerLine = JSON.stringify({
      type: 'event_msg',
      payload: { type: 'agent_reasoning', text: 'x'.repeat(4096) },
    });
    const lines = [
      JSON.stringify({
        type: 'session_meta',
        payload: { id: sid, cwd: '/repo/large-codex-pkg', base_instructions: 'z'.repeat(80_000) },
      }),
      ...Array.from({ length: 300 }, () => fillerLine),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'user_message', turn_id: 'turn-latest', message: 'Check latest turn' },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'agent_message', turn_id: 'turn-latest', message: 'Latest answer', phase: 'final_answer' },
      }),
    ];
    await fsp.writeFile(rolloutPath, `${lines.join('\n')}\n`, 'utf8');
    const result = await readOfflineSessionTranscript({
      provider: 'codex',
      sessionId: sid,
      providerHomeId: 'default',
      providerHomePath: root,
    });
    assert.equal(result.workspace, '/repo/large-codex-pkg');
    assert.equal(result.hasMore, true);
    assert.ok(result.transcript?.turns.some((t: unknown) => (t as { id?: string })?.id === 'turn-latest'));
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
