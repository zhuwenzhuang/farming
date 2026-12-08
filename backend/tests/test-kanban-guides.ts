import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Server } from 'node:http';
import type { KanbanGuide } from '../../shared/kanban-guides.js';
import { createKanbanGuidesRouter } from '../kanban-guides.cjs';

async function fixture() {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-guides-'));
  const harness = path.join(config, 'kanban', 'harness');
  const start = async (): Promise<Server> => {
    const app = express();
    app.use('/api/kanban', createKanbanGuidesRouter(config));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
  };
  let server = await start();
  const stop = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  };
  const request = async (route: string, body?: unknown) => {
    const address = server.address();
    assert(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/kanban` + route, {
      ...(body === undefined ? {} : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  };
  return { config, harness, request,
    async restart() { await stop(); server = await start(); },
    async close() { try { await stop(); } finally { await rm(config, { recursive: true, force: true }); } },
  };
}

test('native Harness ships usable guides and composes profile overrides with safe revisioned edits', async () => {
  const state = await fixture();
  try {
    const initial = await state.request('/prime');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.workflow, ['design', 'implement', 'verify']);
    assert.equal(initial.body.guides.length, 5);
    assert(initial.body.guides.some((g: KanbanGuide) => g.scope === 'general' && g.slug === 'general'));
    assert(initial.body.guides.some((g: KanbanGuide) => g.scope === 'kanban' && g.slug === 'design'));
    await mkdir(path.join(state.harness, 'common'), { recursive: true });
    await mkdir(path.join(state.harness, 'profiles', 'default', 'references'), { recursive: true });
    await mkdir(path.join(state.harness, 'profiles', 'reviewer'), { recursive: true });
    await writeFile(path.join(state.harness, 'common', 'design.md'), '# Shared design contract\n\nPreserve invariants.');
    await writeFile(path.join(state.harness, 'profiles', 'default', 'design.md'), '---\ntitle: Design baseline\nstage: design\nordinal: 1\n---\nDefault design.');
    await writeFile(path.join(state.harness, 'profiles', 'reviewer', 'design.md'), '# Reviewer design\n\nReview independently.');
    const listed = await state.request('/guides?owner=reviewer&slug=design');
    const guide: KanbanGuide = listed.body.guides[0];
    assert.equal(guide.title, 'Reviewer design');
    assert.match(guide.body_md, /Shared design contract/);
    assert.match(guide.body_md, /Review independently/);
    const edit = { owner: 'reviewer', expected_rev: guide.rev_no, expected_sha256: guide.sha256, body_md: 'Updated independent review.', change_note: 'Clarify evidence' };
    const attempts = await Promise.all([state.request('/guides/design', edit), state.request('/guides/design', edit)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    const edited: KanbanGuide = attempts.find(result => result.status === 200)!.body;
    assert.equal(edited.rev_no, 2);
    assert.equal(edited.has_overlay, true);
    assert.equal(edited.personal_md, edit.body_md);
    assert.match(edited.body_md, /Shared design contract/);
    await state.restart();
    assert.deepEqual((await state.request('/guides?owner=reviewer&slug=design')).body.guides[0], edited);
    const reset = await state.request('/guides/design', { owner: 'reviewer', expected_rev: 2, expected_sha256: guide.sha256, reset: true });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.has_overlay, false);
    assert.equal(reset.body.rev_no, 3);
    assert.equal((await state.request('/guides/design', edit)).status, 409);
    await writeFile(path.join(state.harness, 'profiles', 'reviewer', 'design.md'), '# Changed source\n\nA new contract.');
    assert.equal((await state.request('/guides/design', edit)).status, 409);
    assert.equal((await state.request('/guides?owner=../../outside')).status, 400);
  } finally { await state.close(); }
});

test('native Harness reference reads reject symlink escape, traversal and oversized documents', async () => {
  const state = await fixture();
  try {
    const references = path.join(state.harness, 'profiles', 'default', 'references');
    await mkdir(references, { recursive: true });
    await writeFile(path.join(references, 'evidence.md'), '# Evidence\n\nUse exact revisions.');
    const found = await state.request('/harness-reference?path=profiles/default/references/evidence.md');
    assert.equal(found.status, 200);
    assert.match(found.body.body_md, /exact revisions/);
    assert.equal((await state.request('/harness-reference?path=profiles/default/references/missing.md')).status, 404);
    assert.equal((await state.request('/harness-reference?path=profiles/default/references/../../outside.md')).status, 400);
    await writeFile(path.join(state.config, 'outside.md'), 'Not a Harness reference');
    await symlink(path.join(state.config, 'outside.md'), path.join(references, 'escape.md'));
    assert.equal((await state.request('/harness-reference?path=profiles/default/references/escape.md')).status, 403);
    await writeFile(path.join(references, 'large.md'), 'x'.repeat(262145));
    assert.equal((await state.request('/harness-reference?path=profiles/default/references/large.md')).status, 413);
    await symlink(state.config, path.join(references, 'outside'));
    assert.equal((await state.request('/harness-reference?path=profiles/default/references/outside/outside.md')).status, 403);
  } finally { await state.close(); }
});
