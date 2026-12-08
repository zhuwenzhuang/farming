import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import express from 'express';
import { normalizeSessionTags, normalizeSessionNote, sessionCuration } from '../../shared/session-curation.js';
import { encodeProviderSessionKey } from '../../shared/provider-session-identity.js';
import { FarmingSessionStore } from '../farming-session-store.cjs';
import { createAgentSessionRouter, type AgentSessionRouterPort } from '../agent-session-router.cjs';
import { AgentSessionSearchIndex } from '../agent-session-search-index.cjs';
import { TokenAuth, bearerAuthorizationHeader } from '../auth.cjs';
import { exactCurationSessionExists } from '../session-curation-inventory.cjs';
import { runSessionCommand } from '../farming-session-cli.cjs';

test('curation normalization validates Unicode tags and notes without lossy truncation', () => {
  assert.deepEqual(normalizeSessionTags([' Review Case ', 'REVIEW-case', '中文/案例', 'ÉTUDE', 'a_b.c:d']), ['review-case', '中文/案例', 'étude', 'a_b.c:d']);
  assert.equal(normalizeSessionNote(' \r\nFirst\r\nSecond \n'), 'First\nSecond');
  for (const invalid of [null, [''], ['a,b'], ['a\0'], ['-tag'], ['a'.repeat(33)], Array.from({ length: 17 }, (_, index) => `tag-${index}`)]) assert.throws(() => normalizeSessionTags(invalid));
  assert.throws(() => normalizeSessionNote('\0'));
  assert.throws(() => normalizeSessionNote('a'.repeat(2001)));
});

test('curation survives archive, binding, restart and missing files; clear is atomic and does not resurrect merged metadata', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-curation-store-'));
  try {
    const store = new FarmingSessionStore(root);
    const key = encodeProviderSessionKey('codex', 'curated-session', 'default');
    store.setProviderSessionDisplayState(key, { pinned: true });
    assert.equal(store.getRecordForProviderSessionKey(key)?.sessionTags, undefined);
    store.setProviderSessionDisplayState(key, { tags: ['Review', '中文'], note: ' summary\r\ncase ' });
    const saved = sessionCuration(store.getRecordForProviderSessionKey(key));
    assert.ok(saved.curatedUpdatedAt);
    store.setProviderSessionDisplayState(key, { addTags: ['REVIEW'], note: saved.note });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key)), saved);
    store.ensureRecordForProviderSessionKey(key, { archived: true });
    store.ensureRecordForProviderSessionKey(key, { archived: false });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key)), saved);
    assert.deepEqual(store.purgeProviderSessionRecords([key]), [], 'automatic missing-provider cleanup preserves user data');
    const temporaryId = store.ensureRecordForAgent({ id: 'runtime-temp', engineName: 'codex', providerSessionTemporary: true }, { sessionTags: ['old'], sessionNote: 'old note' });
    store.ensureRecordForAgent({ id: temporaryId, agentRecordId: temporaryId, providerSessionProvider: 'codex', providerSessionId: 'curated-session', providerHomeId: 'default' });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key)), saved);
    assert.deepEqual(sessionCuration(new FarmingSessionStore(root).getRecordForProviderSessionKey(key)), saved);
    store.setProviderSessionDisplayState(key, { removeTags: ['中文'], addTags: ['perf'] });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key)).tags, ['review', 'perf']);
    assert.throws(() => store.setProviderSessionDisplayState(key, { tags: ['bad,tag'], note: 'must not persist' }));
    assert.equal(sessionCuration(store.getRecordForProviderSessionKey(key)).note, saved.note);
    store.setProviderSessionDisplayState(key, { tags: [], note: '' });
    const cleared = store.getRecordForProviderSessionKey(key);
    for (const field of ['sessionTags', 'sessionNote', 'curatedUpdatedAt']) assert.equal(Object.hasOwn(cleared || {}, field), false);
    store.ensureRecordForAgent({ id: temporaryId, agentRecordId: temporaryId, providerSessionProvider: 'codex', providerSessionId: 'curated-session', providerHomeId: 'default' });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key)), { tags: [], note: '' });
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});

test('owner API filters before pagination, searches curation and maintains all records with exact orphan checks', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-curation-api-'));
  const store = new FarmingSessionStore(root);
  const sessions = ['first', 'second', 'third'].map((id, index) => ({ provider: 'codex', providerHomeId: 'default', id, title: id, archived: index === 2, updatedAt: `2026-12-0${3 - index}T00:00:00Z` }));
  const key = (id: string) => encodeProviderSessionKey('codex', id, 'default');
  store.setProviderSessionDisplayState(key('first'), { tags: ['review'], note: 'summary alpha' });
  store.setProviderSessionDisplayState(key('third'), { tags: ['review', '中文'] });
  store.setProviderSessionDisplayState(key('orphan'), { tags: ['ghost'], note: 'keep until explicit prune' });
  store.setProviderSessionDisplayState(key('older-than-inventory'), { tags: ['older'] });
  const exactChecks: string[] = [];
  const service: AgentSessionRouterPort = {
    listSessions: async () => sessions,
    listDisplayRecords: () => store.listAgentRecords(),
    setProviderSessionDisplayState: (sessionKey, patch) => { store.setProviderSessionDisplayState(sessionKey, patch); },
    sessionExists: async (_provider, sessionId) => { exactChecks.push(sessionId); return sessionId !== 'orphan'; },
    getSettings: () => ({ projectNames: {}, searchTimeoutMs: 1000 }),
    getMainPageSessionKeys: () => [], invalidate: () => {}, publishStateMetadata: () => {},
    rememberMainPageSessionKey: () => {}, removeMainPageSessionKeys: () => {},
    archiveSession: async () => ({}), unarchiveSession: async () => ({}),
  };
  const auth = new TokenAuth({ farmingDir: root });
  const owner = auth.getToken();
  const readOnly = auth.createReadOnlyToken({ expiresAt: Date.now() + 60_000 });
  const app = express();
  app.use(auth.middleware());
  app.use('/api', createAgentSessionRouter(service));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api/agent-sessions`;
  const request = (suffix: string, method = 'GET', body?: unknown, token = owner) => fetch(`${url}${suffix}`, { method, headers: { Authorization: bearerAuthorizationHeader(token), 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  try {
    const first = await (await request('?tag=REVIEW&limit=1')).json() as { sessions: Array<{ id: string }>; total: number; hasMore: boolean; nextCursor: string; availableTags: unknown };
    assert.equal(first.total, 2);
    assert.equal(first.hasMore, true);
    assert.equal(first.sessions[0].id, 'first');
    assert.deepEqual(first.availableTags, [{ name: 'review', count: 2 }, { name: '中文', count: 1 }]);
    const second = await (await request(`?tag=review&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`)).json() as { sessions: Array<{ id: string; archived: boolean }>; hasMore: boolean };
    assert.equal(second.sessions[0].id, 'third');
    assert.equal(second.sessions[0].archived, true);
    assert.equal(second.hasMore, false);
    for (const [query, total] of [['?hasNote=1', 1], ['?curated=1', 2], ['?tags=review,中文', 1]] as const) assert.equal(((await (await request(query)).json()) as { total: number }).total, total);
    for (const [query, total] of [['review', 2], ['#review', 2], ['summary alpha', 1]] as const) assert.equal(((await (await request(`/search?q=${encodeURIComponent(query)}`)).json()) as { total: number }).total, total);
    for (const body of [{ tags: ['bad,tag'] }, { tags: Array.from({ length: 17 }, (_, index) => `tag${index}`) }, { note: '\0' }, { note: 'a'.repeat(2001) }, {}]) assert.equal((await request('/codex/third', 'PATCH', body)).status, 400);
    assert.equal((await request('/codex/third', 'PATCH', { note: 'archived note' })).status, 200);
    assert.equal((await request('/codex/third', 'PATCH', { note: 'forbidden' }, readOnly)).status, 403);
    assert.equal((await request('/tags/manage', 'POST', { action: 'list' }, readOnly)).status, 403);
    const manage = async (body: unknown) => (await request('/tags/manage', 'POST', body)).json() as Promise<Record<string, unknown>>;
    assert.deepEqual(await manage({ action: 'rename', from: 'review', to: '中文' }), { updated: 2, from: 'review', to: '中文' });
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key('third'))).tags, ['中文']);
    assert.deepEqual(await manage({ action: 'delete', tag: '中文' }), { updated: 2, tag: '中文' });
    const dryRun = await manage({ action: 'prune', dryRun: true });
    assert.equal(dryRun.pruned, 0);
    assert.equal((dryRun.orphaned as unknown[]).length, 1);
    assert.ok(exactChecks.includes('older-than-inventory'));
    assert.equal(sessionCuration(store.getRecordForProviderSessionKey(key('orphan'))).note, 'keep until explicit prune');
    assert.equal((await manage({ action: 'prune' })).pruned, 1);
    assert.deepEqual(sessionCuration(store.getRecordForProviderSessionKey(key('orphan'))), { tags: [], note: '' });
    assert.deepEqual((await manage({ action: 'list' })).tags, []);
    const index = new AgentSessionSearchIndex({ dbFile: path.join(root, 'search.sqlite') });
    try {
      const result = await index.search([{ ...sessions[0], tags: ['perf'], note: 'indexed summary' }], '#perf', { syncBudgetMs: 1 });
      assert.equal(result.sessions[0]?.searchMatchSource, 'tags');
    } finally { index.dispose(); }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('local CLI edits exact Homes and tag hygiene never prunes a session outside the visible inventory page', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-curation-cli-'));
  const home = path.join(root, 'codex');
  const logs: string[] = [];
  const originalLog = console.log;
  try {
    await fsp.mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await fsp.writeFile(path.join(root, 'settings.json'), JSON.stringify({ agentHomes: { codex: [{ id: 'work', path: home }] } }));
    await fsp.writeFile(path.join(home, 'archived_sessions', 'older.jsonl'), JSON.stringify({ type: 'session_meta', payload: { id: 'older', cwd: '/repo/demo' }, timestamp: '2020-01-01T00:00:00Z' }) + '\n');
    const store = new FarmingSessionStore(root);
    store.setProviderSessionDisplayState(encodeProviderSessionKey('codex', 'older', 'work'), { tags: ['old'] });
    const ctx = { defaultConfigDir: () => root };
    console.log = (...values: unknown[]) => { logs.push(values.join(' ')); };
    const run = (args: string[]) => runSessionCommand([...args, '--json'], ctx);
    assert.equal(await run(['tag', 'older', '--home', 'work', '--provider', 'codex', '--add', 'Review,中文', '--note', 'A note']), 0);
    assert.equal(await run(['tags', 'rename', 'review', 'good']), 0);
    assert.equal(await run(['tags', 'delete', 'old']), 0);
    assert.equal(await run(['list', '--provider', 'codex', '--tag', 'good', '--has-note']), 0);
    assert.ok(logs.at(-1)?.includes('A note'));
    assert.equal(await run(['tags', 'prune', '--dry-run']), 0);
    assert.deepEqual((JSON.parse(logs.at(-1) || '{}') as { orphaned: unknown[] }).orphaned, []);
    assert.equal(await exactCurationSessionExists('codex', 'older', home), true);
    await fsp.rm(path.join(home, 'archived_sessions', 'older.jsonl'));
    assert.equal(await run(['tags', 'prune']), 0);
    assert.equal((JSON.parse(logs.at(-1) || '{}') as { pruned: number }).pruned, 1);
  } finally { console.log = originalLog; await fsp.rm(root, { recursive: true, force: true }); }
});
