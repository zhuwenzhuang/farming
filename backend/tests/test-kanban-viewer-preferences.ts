import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import express from 'express';
import { authenticatedAccessScopeId, bearerAuthorizationHeader, TokenAuth } from '../auth.cjs';
import { KanbanPreferenceConflict, KanbanViewerPreferences } from '../kanban-viewer-preferences.cjs';
import { createKanbanRouter } from '../kanban-router.cjs';

test('Kanban mute belongs to the authenticated reader, preserves CAS and survives recovery without changing cards', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-preferences-'));
  try {
    const preferences = new KanbanViewerPreferences(config);
    const owner = authenticatedAccessScopeId('owner-fixture', 'owner');
    const guest = authenticatedAccessScopeId('guest-fixture', 'read-only');
    assert.deepEqual(await preferences.read(owner), {});
    const attempts = await Promise.allSettled([
      preferences.set(owner, 'TASK-1', { muted: true, expected_version: 0 }),
      preferences.set(owner, 'TASK-1', { muted: false, expected_version: 0 }),
    ]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = attempts.find(result => result.status === 'rejected');
    assert(rejected?.status === 'rejected' && rejected.reason instanceof KanbanPreferenceConflict);
    assert.deepEqual(await preferences.read(owner), { 'TASK-1': { muted: true, version: 1 } });
    assert.deepEqual(await preferences.read(guest), {});
    await preferences.set(guest, 'TASK-2', { muted: true, expected_version: 0 });
    await preferences.set(owner, 'TASK-1', { muted: false, expected_version: 1 });
    const recovered = new KanbanViewerPreferences(config);
    assert.deepEqual(await recovered.read(owner), { 'TASK-1': { muted: false, version: 2 } });
    assert.deepEqual(await recovered.read(guest), { 'TASK-2': { muted: true, version: 1 } });
    await assert.rejects(readFile(path.join(config, 'kanban', 'items.json')), { code: 'ENOENT' });
    await assert.rejects(preferences.set(owner, 'TASK-1', { muted: true, expected_version: 0 }), KanbanPreferenceConflict);
    await assert.rejects(preferences.set(owner, 'TASK-1', { muted: true, expected_version: -1 }));
    assert.deepEqual(await preferences.read(owner), { 'TASK-1': { muted: false, version: 2 } });
  } finally { await rm(config, { recursive: true, force: true }); }
});

test('authenticated read-only readers can mute only their own cards, never mutate shared Kanban', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-reader-auth-'));
  const auth = new TokenAuth({ basePath: '/farming', farmingDir: config, env: {} });
  const app = express();
  app.use(auth.middleware());
  app.use('/farming/api/kanban', createKanbanRouter(config, undefined, request => {
    const token = auth.extractToken(request);
    return authenticatedAccessScopeId(token, auth.accessForToken(token));
  }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/farming/api/kanban`;
    const owner = auth.getToken();
    const guest = auth.createReadOnlyToken({ expiresAt: Date.now() + 60_000 });
    const otherGuest = auth.createReadOnlyToken({ expiresAt: Date.now() + 60_000 });
    const request = (token: string, route: string, method = 'GET', body?: unknown) => fetch(base + route, {
      method, headers: { authorization: bearerAuthorizationHeader(token), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(5000),
    });
    assert.deepEqual(await (await request(owner, '/viewer')).json(), { assignee: 'user', read_only: false });
    const guestIdentity = { assignee: 'reader-' + authenticatedAccessScopeId(guest, 'read-only'), read_only: true };
    assert.deepEqual(await (await request(guest, '/viewer?actor=user&scope=owner')).json(), guestIdentity);
    const otherIdentity = await (await request(otherGuest, '/viewer')).json();
    assert.deepEqual(otherIdentity, { assignee: 'reader-' + authenticatedAccessScopeId(otherGuest, 'read-only'), read_only: true });
    assert.notDeepEqual(guestIdentity, otherIdentity);
    const created = await request(owner, '/items/TASK-1', 'PUT', {
      expected_version: 0, item: { id: 'TASK-1', title: 'Scoped reader acceptance', column: 'backlog' },
    });
    assert.equal(created.status, 201, await created.text());
    const before = await (await request(owner, '/items/TASK-1')).json();
    const replayBefore = await (await request(owner, '/replay')).text();
    assert.deepEqual(await (await request(guest, '/preferences/TASK-1')).json(), { muted: false, version: 0 });
    const changed = await request(guest, '/preferences/TASK-1', 'PUT', { muted: true, expected_version: 0 });
    assert.equal(changed.status, 200);
    assert.deepEqual(await changed.json(), { muted: true, version: 1 });
    assert.equal((await (await request(guest, '/items/TASK-1')).json()).muted, true);
    assert.deepEqual(await (await request(otherGuest, '/preferences/TASK-1')).json(), { muted: false, version: 0 });
    assert.deepEqual(await (await request(owner, '/items/TASK-1')).json(), before);
    assert.equal(await (await request(owner, '/replay')).text(), replayBefore);
    assert.equal((await request(guest, '/preferences/TASK-1', 'PUT', { muted: false, expected_version: 0 })).status, 409);
    assert.equal((await request(guest, '/preferences/TASK-1', 'PUT', { muted: false, expected_version: 1, scope: 'owner' })).status, 400);
    assert.equal((await request(guest, '/preferences/MISSING', 'PUT', { muted: true, expected_version: 0 })).status, 404);
    for (const [route, method] of [
      ['/items/TASK-1/actions', 'POST'], ['/items/TASK-1', 'PUT'], ['/guides/verify', 'PUT'],
      ['/preferences/TASK-1', 'POST'], ['/preferences/TASK-1/extra', 'PUT'], ['/preferences/TASK-1%2Fextra', 'PUT'],
    ]) assert.equal((await request(guest, route, method, {})).status, 403, `${method} ${route}`);
    assert.equal((await request('invalid-reader', '/preferences/TASK-1', 'PUT', { muted: true, expected_version: 0 })).status, 401);
    assert.deepEqual(await (await request(owner, '/items/TASK-1')).json(), before);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(config, { recursive: true, force: true });
  }
});
