import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import express from 'express';
import { z } from 'zod';
import { kanbanDetail, kanbanReplay } from '../../shared/kanban.js';
import { authenticatedAccessScopeId, bearerAuthorizationHeader, TokenAuth } from '../auth.cjs';
import { createKanbanBoardsRouter } from '../kanban-boards.cjs';
import { createKanbanGuidesRouter } from '../kanban-guides.cjs';
import { createKanbanRouter } from '../kanban-router.cjs';

const execute = promisify(execFile);
const detail = kanbanDetail.extend({
  version: z.number().int().positive(),
  harness: z.object({ stage: z.string(), trigger: z.string(), guide: z.string(), prompt: z.string().optional() }).optional(),
});
type Item = z.infer<typeof detail>;
const workflow = `stages:
  - id: plan
    name: Plan
    substeps: [brief, {parallel: [lighting, timing]}, storyboard]
    prompts: {claim: start, lighting: light, redesign: redesign}
  - id: film
    name: Film
    substeps: [preview, {parallel: [motion, fidelity]}, export]
    reviews: [motion, fidelity]
    checks: [export]
    prompts: {motion: profiles/default/references/motion.md, repair: repair}
`;
const oneStage = 'stages: [{id: plan, name: Plan, reviews: [signoff]}]';
const typedWorkflow = `issue_types:
  - id: asset
    name: 核心资产
    prefix: ASSET
    stages:
      - {id: plan, name: Asset study, prompts: {claim: light}}
  - id: film
    name: 影片制作
    prefix: FILM
    stages:
      - {id: plan, name: Storyboard, prompts: {claim: start}}
      - {id: film, name: Film, reviews: [motion]}
`;
const cardPath = '/boards/studio/items/A';
const draft = { id: 'A', title: 'Preview', column: 'backlog' };

async function fixture(t: TestContext, yaml = workflow, authenticated = false) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), 'farming-board-test-'));
  let server: ReturnType<typeof listen>;
  t.after(async () => {
    try { await stop(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  const config = path.join(root, 'config');
  const primary = path.join(root, 'primary');
  const shared = path.join(root, 'shared');
  const standalone = path.join(root, 'standalone');
  const mounted = [primary, shared, standalone];
  const names: Record<string, string> = {};
  const harness = path.join(primary, 'harness');
  const agents = new Map([['writer', primary], ['second', shared], ['third', shared], ['other', standalone]]);
  const auth = authenticated ? new TokenAuth({ basePath: '/farming', farmingDir: config, env: {} }) : null;
  const reader = auth?.createReadOnlyToken({ expiresAt: Date.now() + 60_000 });
  let release!: ReturnType<typeof createKanbanBoardsRouter>['releaseClaims'];
  function listen() {
    const app = express();
    if (auth) app.use(auth.middleware());
    const options: Parameters<typeof createKanbanRouter> = [config, id => {
      const worktree = agents.get(id);
      return worktree ? { worktree, alive: true, mode: 'working', provider_session_id: 'session-' + id } : null;
    }, req => {
      if (!auth) return 'owner';
      const token = auth.extractToken(req);
      return authenticatedAccessScopeId(token, auth.accessForToken(token));
    }];
    const projects = createKanbanBoardsRouter(options, () => mounted, () => names);
    const global = createKanbanRouter(...options);
    release = async child => {
      await projects.releaseClaims(child);
      await global.releaseClaims(child);
    };
    app.use('/farming/api/kanban', projects, global, createKanbanGuidesRouter(config));
    return app.listen(0, '127.0.0.1');
  }
  async function stop() {
    if (server?.listening) await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
  async function restart() {
    await stop();
    server = listen();
    await once(server, 'listening');
  }
  await restart();
  const base = () => {
    const address = server.address();
    assert(address && typeof address !== 'string');
    return 'http://127.0.0.1:' + address.port + '/farming';
  };
  const cli = async (actor: string, ...args: string[]): Promise<unknown> => {
    const { stdout } = await execute(process.execPath, [path.resolve(__dirname, '../../bin/farming'), 'kanban', ...args], {
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('FARMING_'))),
        FARMING_CONFIG_DIR: config, FARMING_CONTROL_URL: base(), FARMING_DISABLE_AUTH: '1', NODE_ENV: 'test',
        ...(actor ? { FARMING_AGENT_ID: actor } : {}),
      },
      timeout: 10000, killSignal: 'SIGKILL',
    });
    return JSON.parse(stdout);
  };
  async function request(url: string, method = 'GET', body?: unknown, actor?: string) {
    return fetch(base() + '/api/kanban' + url, {
      method, signal: AbortSignal.timeout(5000), body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json',
        ...(auth && { authorization: bearerAuthorizationHeader(actor === 'reader' ? reader! : auth.getToken()) }),
        ...(actor && actor !== 'reader' && { 'X-Farming-Agent-Id': actor }),
      },
    });
  }
  async function api(url: string, method = 'GET', body?: unknown, status = 200, actor?: string): Promise<unknown> {
    const response = await request(url, method, body, actor);
    const message = await response.text();
    assert.equal(response.status, status, method + ' ' + url + ' returned ' + response.status + ' ' + message.slice(0, 500));
    return JSON.parse(message);
  }
  const binding = { expected_version: 0, projects: [primary, shared], harness: 'harness' };
  const bind = () => api('/boards/studio', 'PUT', binding);
  const create = async () => detail.parse(await api(cardPath, 'PUT', { expected_version: 0, item: draft }, 201));
  const show = async () => detail.parse(await api(cardPath));
  const action = async (item: Item, actor: string, op: string, fields: Record<string, unknown> = {}) =>
    detail.parse(await api(cardPath + '/actions', 'POST', { expected_version: item.version, action: { op, actor, ...fields } }, 200, actor));
  const deny = async (item: Item, actor: string, op: string, fields: Record<string, unknown> = {}) => {
    await api(cardPath + '/actions', 'POST', { expected_version: item.version, action: { op, actor, ...fields } }, 409, actor);
    assert.equal((await show()).version, item.version);
  };
  for (const folder of mounted) await mkdir(folder);
  await mkdir(path.join(harness, 'common'), { recursive: true });
  await mkdir(path.join(harness, 'profiles/default/references'), { recursive: true });
  await writeFile(path.join(harness, 'workflow.yaml'), yaml);
  await writeFile(path.join(harness, 'common/plan.md'), 'Plan the shot');
  await writeFile(path.join(harness, 'profiles/default/plan.md'), 'Watch continuity');
  await writeFile(path.join(harness, 'profiles/default/references/motion.md'), 'Evaluate motion');
  for (const key of ['prime', 'film', 'light', 'start', 'repair', 'redesign']) await writeFile(path.join(harness, key + '.md'), key + ' instructions');
  return { get release() { return release; }, api, cli, bind, binding, create, show, request, action, deny, restart, harness, primary, shared, standalone, mounted, names };
}

test('Kanban CLI resolves Project membership once, requires an explicit choice, and isolates identical item IDs', async t => {
  const { cli, api, primary, shared, standalone, restart } = await fixture(t);
  await cli('', 'bind', 'studio', '--project', primary, '--project', shared, '--harness', 'harness');
  const prime = z.object({ workflow: z.array(z.string()) }).parse(await cli('second', 'prime'));
  assert.deepEqual(prime.workflow, ['plan', 'film']);
  await cli('writer', 'create', 'A', '--title', 'Preview');
  assert.equal(detail.parse(await cli('second', 'show', 'A')).title, 'Preview');
  await cli('other', 'create', 'A', '--title', 'Legacy');
  await cli('', 'bind', 'archive', '--project', primary, '--harness', 'harness');
  const listing = z.object({ boards: z.array(z.object({ id: z.string() })) });
  assert.deepEqual(listing.parse(await cli('', 'boards', '--project', shared)).boards, [{ id: 'studio' }]);
  assert.equal(listing.parse(await cli('', 'boards')).boards.length, 2);
  await assert.rejects(cli('', 'boards', '--board', 'studio'));
  await assert.rejects(cli('writer', 'claim', '--next'), { stderr: /--board/ });
  await assert.rejects(cli('second', 'show', 'A', '--board', 'archive'), { stderr: /board/i });
  await assert.rejects(cli('second', 'claim', 'A', '--agent-id', 'writer'), { stderr: /identity/i });
  await cli('writer', 'create', 'A', '--title', 'Archived preview', '--board', 'archive');
  const claim = detail.parse(await cli('writer', 'claim', '--next', '--board', 'studio'));
  assert.equal(claim.harness?.prompt, 'start instructions');
  assert.equal(claim.harness?.guide, 'Plan the shot\n\nWatch continuity');
  assert.equal(detail.parse(await cli('', 'show', 'A', '--project', shared)).column, 'doing');
  await api('/boards/studio/preferences/A', 'PUT', { expected_version: 0, muted: true });
  await api('/boards/studio/items/A/records', 'POST', { actor: 'writer', body: 'Preview receipt', idempotency_key: 'id' });
  await api('/boards/archive/items/A/records', 'POST', { actor: 'writer', body: 'Archive receipt', idempotency_key: 'id' });
  await restart();
  const studio = detail.parse(await cli('second', 'show', 'A'));
  assert.equal(studio.muted, true);
  assert.equal(studio.records?.[0].body_md, 'Preview receipt');
  const archive = detail.parse(await cli('writer', 'show', 'A', '--board', 'archive'));
  assert.equal(archive.title, 'Archived preview');
  assert(!archive.muted);
  assert.equal(archive.records?.[0].body_md, 'Archive receipt');
  assert.equal(detail.parse(await cli('', 'show', 'A', '--project', standalone)).title, 'Legacy');
  for (const [id, title] of [['studio', 'Preview'], ['archive', 'Archived preview']]) {
    const events = kanbanReplay.parse(await api('/boards/' + id + '/replay')).events;
    assert.deepEqual([...new Set(events.flatMap(event => event.card ? [event.card.title] : []))], [title]);
  }
});

test('An explicit Project must match a mounted Project and cannot redirect an unrelated Agent to the default board', async t => {
  const { bind, api, cli, primary, standalone, harness } = await fixture(t);
  await bind();
  await assert.rejects(cli('other', 'create', 'A', '--title', 'Wrong project', '--project', primary), { stderr: /project/i });
  await assert.rejects(cli('', 'create', 'A', '--title', 'Unowned path', '--project', harness), { stderr: /project/i });
  await api('/items/A', 'GET', undefined, 404);
  await api(cardPath, 'GET', undefined, 404);
  const card = detail.parse(await cli('', 'create', 'A', '--title', 'Legacy', '--project', standalone, '--board', 'default'));
  assert.equal(card.title, 'Legacy');
  assert.equal(detail.parse(await api('/items/A')).title, 'Legacy');
});

test('A typed board derives each workflow from its exact ID prefix and keeps existing issues on their original workflow', async t => {
  const { bind, api, cli, harness, restart } = await fixture(t, typedWorkflow);
  await bind();
  const prime = z.object({ issue_types: z.array(z.object({
    id: z.string(), name: z.string(), prefix: z.string(), stages: z.array(z.string()),
  })) }).parse(await cli('writer', 'prime'));
  assert.deepEqual(prime.issue_types, [
    { id: 'asset', name: '核心资产', prefix: 'ASSET', stages: ['plan'] },
    { id: 'film', name: '影片制作', prefix: 'FILM', stages: ['plan', 'film'] },
  ]);
  const put = (id: string, status: number, fields: Record<string, string> = {}) => api('/boards/studio/items/' + id, 'PUT',
    { expected_version: 0, item: { ...draft, id, ...fields } }, status);
  for (const id of ['asset-1', 'ASSET', 'ASSET-', 'ASSET_2', 'ASSETS-2', 'UNKNOWN-1']) await put(id, 400);
  await put('FILM-1', 400, { issue_type: 'asset' });
  await put('FILM-1', 400, { issue_type_name: '核心资产' });
  assert.deepEqual(kanbanReplay.parse(await api('/boards/studio/replay')).events, []);
  const asset = detail.parse(await cli('writer', 'create', 'ASSET-bee_01-v2', '--title', 'Thorax'));
  assert.equal(asset.issue_type, 'asset');
  assert.equal(asset.issue_type_name, '核心资产');
  assert.deepEqual(asset.stage_budget?.stages?.map(s => s.label), ['Asset study']);
  await put(asset.id, 409);
  const film = detail.parse(await put('FILM-1', 201));
  assert.equal(film.issue_type, 'film');
  assert.equal(film.issue_type_name, '影片制作');
  assert.deepEqual(film.stage_budget?.stages?.map(s => s.label), ['Storyboard', 'Film']);
  await writeFile(path.join(harness, 'workflow.yaml'), typedWorkflow
    .replace('id: asset', 'id: model').replace('核心资产', '模型').replace('Asset study', 'New study'));
  await restart();
  assert.deepEqual(detail.parse(await api('/boards/studio/items/' + asset.id)), asset);
  const replacement = detail.parse(await put('ASSET-2', 201));
  assert.equal(replacement.issue_type, 'model');
  assert.equal(replacement.issue_type_name, '模型');
  assert.deepEqual(replacement.stage_budget?.stages?.map(s => s.label), ['New study']);
  const saved = z.object({ items: z.array(detail) }).parse(await api('/boards/studio/items?issue_type=asset'));
  assert.deepEqual(saved.items.map(item => item.id), [asset.id]);
  const events = kanbanReplay.parse(await api('/boards/studio/replay')).events;
  assert.deepEqual(events.map(event => [event.id, event.card?.issue_type]), [[asset.id, 'asset'], [film.id, 'film'], [replacement.id, 'model']]);
});

test('Agent queues filter by stored issue type without losing cross-type dependencies or claiming another queue on contention', async t => {
  const { bind, api, cli, request } = await fixture(t, typedWorkflow);
  await bind();
  const add = (id: string, relations?: { rel: string; target: string }[]) => api('/boards/studio/items/' + id, 'PUT',
    { expected_version: 0, item: { ...draft, id, relations } }, 201);
  await add('FILM-1');
  await add('ASSET-1');
  await add('ASSET-2', [{ rel: 'blocked_by', target: 'FILM-1' }]);
  const list = z.object({ items: z.array(detail) }).parse(await cli('writer', 'list', '--issue-type', 'asset'));
  assert.deepEqual(list.items.map(item => [item.id, item.issue_type, item.is_blocked]).sort(), [
    ['ASSET-1', 'asset', false], ['ASSET-2', 'asset', true],
  ]);
  const board = z.object({ columns: z.array(z.object({ items: z.array(detail) })) })
    .parse(await cli('writer', 'board', '--issue-type', 'asset', '--q', 'ASSET-2'));
  assert.deepEqual(board.columns.flatMap(c => c.items.map(i => [i.id, i.is_blocked])), [['ASSET-2', true]]);
  const ready = z.array(detail).parse(await cli('second', 'ready', '--issue-type', 'asset'));
  assert.deepEqual(ready.map(item => item.id), ['ASSET-1']);
  const attempts = await Promise.all(['writer', 'second'].map(actor => request('/boards/studio/claim', 'POST',
    { op: 'claim', actor, filters: { issue_type: 'asset' } }, actor)));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  const responses = await Promise.all(attempts.map(r => r.json()));
  const winner = detail.parse(responses[attempts.findIndex(r => r.ok)]);
  assert.equal(winner.id, 'ASSET-1');
  assert.equal(winner.harness?.prompt, 'light instructions');
  await assert.rejects(cli('third', 'claim', '--next', '--issue-type', 'asset'), { stderr: /No ready items/i });
  const film = detail.parse(await cli('third', 'claim', '--next', '--issue-type', 'film'));
  assert.equal(film.id, 'FILM-1');
  assert.equal(film.harness?.prompt, 'start instructions');
  assert.equal(detail.parse(await api('/boards/studio/items/ASSET-2')).version, 1);
});

test('Bindings validate mounted project identities, Harness files, registry versions and Agent writes', async t => {
  const { api, binding, bind, create, show, primary, shared, harness, mounted } = await fixture(t);
  const pathToBoard = '/boards/studio';
  await symlink(harness, path.join(primary, 'alias'), 'junction');
  for (const body of [{ projects: [harness] }, { projects: [primary, primary] }, { harness: '../harness' }, { harness: 'alias' }, { harness: 'missing' }]) {
    await api(pathToBoard, 'PUT', { ...binding, ...body }, 400);
  }
  await api('/boards/missing/items/A', 'GET', undefined, 404);
  await bind();
  await api(pathToBoard, 'PUT', binding, 409);
  await api(pathToBoard, 'PUT', { ...binding, expected_version: 1, projects: [shared] }, 409);
  await api(pathToBoard, 'PUT', { ...binding, expected_version: 1, projects: [primary] });
  const item = await create();
  await api(cardPath, 'GET', undefined, 403, 'second');
  await api(pathToBoard + '/claim', 'POST', { op: 'claim', actor: 'second' }, 403, 'writer');
  await api(cardPath + '/actions', 'POST', { action: { op: 'claim', actor: 'second' }, expected_version: item.version }, 403, 'writer');
  await api(cardPath + '/records', 'POST', { actor: 'second', body: 'Forged' }, 403, 'writer');
  assert.deepEqual(await show(), item);
  mounted.splice(mounted.indexOf(primary), 1);
  await api(cardPath, 'GET', undefined, 409);
});

test('Named boards default to the bound guide profile for both reads and writes without leaking overlays', async t => {
  const { api, cli, binding, harness } = await fixture(t);
  await mkdir(path.join(harness, 'profiles/team'));
  await writeFile(path.join(harness, 'profiles/team/plan.md'), 'Team practice');
  for (const id of ['studio', 'other']) await api('/boards/' + id, 'PUT', { ...binding, owner: 'team' });
  await cli('', 'guide-update', 'plan', '--board', 'studio', '--body', 'New practice', '--note', 'Clarify planning');
  const guides = z.object({ guides: z.array(z.object({ personal_md: z.string() })) });
  const personal = async (query: string) => guides.parse(await api('/boards/' + query)).guides[0].personal_md;
  assert.equal(await personal('studio/guides?slug=plan'), 'New practice');
  assert.equal(await personal('studio/guides?slug=plan&owner=default'), 'Watch continuity');
  assert.equal(await personal('other/guides?slug=plan'), 'Team practice');
});

const advance = { stage: 'film', reason: 'Storyboard approved' };
const work = (step: string, status = 'done', stage = 'plan') => ({ stage, step, status, reason: 'Captured ' + step });
const verdict = (slot: string, ref = 'cut-1', result = 'pass') => ({ slot, ref, verdict: result, reason: slot + ' result for ' + ref });
const toReview = { column: 'review', reason: 'Request review' };

test('Workflow snapshots survive edits and restart. Concurrent claims, serial groups and Harness errors are atomic', async t => {
  const { api, bind, create, show, request, action, deny, harness, restart } = await fixture(t);
  await bind();
  for (const extra of [{ column: 'done' }, { stage_budget: { stages: [] } }, { active_agents: [{ agent_id: 'writer' }] }]) {
    await api(cardPath, 'PUT', { item: { ...draft, ...extra }, expected_version: 0 }, 400);
  }
  const created = await create();
  await writeFile(path.join(harness, 'workflow.yaml'), oneStage);
  const newCard = detail.parse(await api('/boards/studio/items/B', 'PUT', {
    expected_version: 0, item: { ...draft, id: 'B', is_blocked: true },
  }, 201));
  assert.deepEqual(newCard.stage_budget?.stages?.map(s => s.key), ['plan']);
  await restart();
  assert.deepEqual((await show()).stage_budget?.stages?.map(s => s.key), ['plan', 'film']);
  const start = path.join(harness, 'start.md');
  await rename(start, start + '.disabled');
  await api('/boards/studio/claim', 'POST', { op: 'claim', actor: 'writer' }, 400);
  assert.deepEqual(await show(), created);
  await writeFile(start, 'Revised briefing');
  const attempts = await Promise.all(['writer', 'second'].map(actor =>
    request('/boards/studio/claim', 'POST', { op: 'claim', actor }, actor)));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  const responses = await Promise.all(attempts.map(r => r.json()));
  const winner = detail.parse(responses[attempts.findIndex(r => r.ok)]);
  const actor = winner.active_agents![0].agent_id;
  assert.equal(winner.version, created.version + 1);
  assert.equal(winner.harness?.prompt, 'Revised briefing');
  await deny(winner, actor, 'stage', advance);
  await deny(winner, actor, 'substep', work('timing'));
  await deny(winner, actor, 'substep', work('brief', 'na'));
  let item = await action(winner, actor, 'substep', work('brief'));
  item = await action(item, actor, 'substep', work('timing'));
  await deny(item, actor, 'substep', work('storyboard'));
  item = await action(item, actor, 'substep', work('lighting'));
  assert.equal(item.harness?.prompt, 'light instructions');
  item = await action(item, actor, 'substep', work('storyboard'));
  item = await action(item, actor, 'substep', work('timing', 'gap'));
  assert.deepEqual(item.stage_budget?.stages?.[0].substeps?.map(s => s.status), ['done', 'done', 'gap', 'pending']);
  item = await action(item, actor, 'substep', work('timing'));
  item = await action(item, actor, 'substep', work('storyboard'));
  item = await action(item, actor, 'stage', advance);
  assert.equal(item.harness?.guide, 'film instructions');
  item = await action(item, actor, 'stage', { stage: 'plan', reason: 'Change shot shape' });
  assert.deepEqual(item.stage_budget?.stages?.map(s => s.status), ['current', 'pending']);
  assert(item.stage_budget?.stages?.every(stage => stage.substeps?.every(step => step.status === 'pending')));
  const replay = kanbanReplay.parse(await api('/boards/studio/replay'));
  assert.equal(replay.events.filter(e => e.id === 'A').length, item.version);
  assert.deepEqual(replay.events.at(-1)?.card?.stage_budget?.stages?.map(s => s.key), ['plan', 'film']);
});

test('Parallel reviewers sign separately, stale votes conflict, and the final check gates Review and Done', async t => {
  const { api, cli, bind, create, action, deny, request, show, restart } = await fixture(t);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  for (const step of ['brief', 'timing', 'lighting', 'storyboard']) item = await action(item, 'writer', 'substep', work(step));
  item = await action(item, 'writer', 'stage', advance);
  await deny(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'writer', 'substep', work('preview', 'done', 'film'));
  await deny(item, 'writer', 'substep', work('motion', 'done', 'film'));
  item = detail.parse(await cli('writer', 'submit', 'A', '--ref', 'cut-1', '--if-version', String(item.version)));
  await deny(item, 'writer', 'review', verdict('motion'));
  await deny(item, 'second', 'claim', { role: 'reviewer', focus: 'moton' });
  const first = await action(item, 'second', 'claim', { role: 'reviewer', focus: 'motion' });
  assert.equal(first.harness?.prompt, 'Evaluate motion');
  item = await action(first, 'third', 'claim', { role: 'reviewer' });
  await deny(item, 'second', 'review', verdict('motion', 'cut-0'));
  await deny(item, 'second', 'review', verdict('fidelity'));
  await deny(item, 'writer', 'check', verdict('export'));
  await deny(item, 'writer', 'move', toReview);
  await deny(item, 'writer', 'close', { outcome: 'resolved', reason: 'Early close' });
  await api(cardPath + '/records', 'POST', { actor: 'third', body: 'Looks fine', kind: 'review', expected_version: item.version });
  item = await show();
  assert.deepEqual(item.stage_budget?.stages?.[1].workflow?.approvals, []);
  const slots = [['second', 'motion'], ['third', 'fidelity']];
  const attempts = await Promise.all(slots.map(([actor, slot]) => request(cardPath + '/actions', 'POST', {
    expected_version: item.version, action: { op: 'review', actor, ...verdict(slot) },
  }, actor)));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  await Promise.all(attempts.map(r => r.text()));
  const [winner] = slots[attempts.findIndex(response => response.ok)];
  const [other, pending] = slots[attempts.findIndex(response => !response.ok)];
  const voted = await show();
  assert.equal(voted.version, item.version + 1);
  await deny(voted, winner, 'review', verdict(pending));
  await deny(voted, 'writer', 'check', verdict('export'));
  const vote = ['review', 'A', pending, '--ref', 'cut-1', '--status', 'pass', '--reason', 'Checked'];
  await assert.rejects(cli(other, ...vote), { stderr: /--if-version/ });
  item = detail.parse(await cli(other, ...vote, '--if-version', String(voted.version)));
  assert.equal(item.stage_budget?.stages?.[1].workflow?.approvals.length, 2);
  await deny(item, 'writer', 'move', toReview);
  item = detail.parse(await cli('writer', 'check', 'A', 'export', '--ref', 'cut-1', '--status', 'pass',
    '--reason', 'Export verified', '--if-version', String(item.version)));
  item = await action(item, 'writer', 'move', toReview);
  await deny(item, 'writer', 'doc', { type: 'design', body: 'Change after review' });
  await deny(item, 'writer', 'update', { patch: { branch: 'different' }, reason: 'Change after review' });
  item = await action(item, 'writer', 'close', { outcome: 'resolved', reason: 'Accepted' });
  assert.equal(item.column, 'done');
  assert.deepEqual(item.active_agents, []);
  await restart();
  assert.deepEqual(await show(), item);
  item = await action(item, 'writer', 'reopen', { column: 'doing', reason: 'Needs another take' });
  const flow = item.stage_budget?.stages?.[1].workflow;
  assert.equal(flow?.revision, undefined);
  assert.deepEqual(flow?.approvals, []);
  await deny(item, 'writer', 'move', toReview);
});

test('Approvals cannot survive revision changes, artifact edits or author/reviewer role changes', async t => {
  const { bind, create, action, deny, api, show } = await fixture(t, oneStage);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'writer', 'release');
  item = await action(item, 'writer', 'claim', { role: 'reviewer' });
  await deny(item, 'writer', 'review', verdict('signoff'));
  item = await action(item, 'writer', 'release');
  item = await action(item, 'writer', 'claim');
  item = await action(item, 'second', 'claim', { role: 'reviewer' });
  item = await action(item, 'second', 'review', verdict('signoff'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-2' });
  assert.deepEqual(item.stage_budget?.stages?.[0].workflow?.approvals, []);
  await deny(item, 'second', 'review', verdict('signoff'));
  await deny(item, 'writer', 'move', toReview);
  for (const [op, change] of [
    ['doc', { type: 'design', body: 'Updated draft' }],
    ['link', { kind: 'preview', ref: 'new', url: 'https://example.org/video' }],
    ['unlink', { ref: 'new' }],
    ['update', { patch: { branch: 'retake' }, reason: 'New branch' }],
    ['update', { patch: { flag: 'new_effect' }, reason: 'Change effect' }],
  ] as const) {
    const submission = item.stage_budget?.stages?.[0].workflow?.submission;
    assert(submission);
    item = await action(item, 'second', 'review', verdict('signoff', 'cut-2'));
    item = await action(item, 'writer', op, change);
    assert.equal(item.stage_budget?.stages?.[0].workflow?.revision, undefined);
    assert.deepEqual(item.stage_budget?.stages?.[0].workflow?.approvals, []);
    await deny(item, 'writer', 'move', toReview);
    item = await action(item, 'writer', 'submit', { ref: 'cut-2' });
    assert.notEqual(item.stage_budget?.stages?.[0].workflow?.submission, submission);
  }
  item = await action(item, 'second', 'review', verdict('signoff', 'cut-2'));
  item = await action(item, 'writer', 'move', { column: 'backlog', reason: 'Hand off' });
  const handoff = await show();
  await deny(item, 'second', 'claim');
  await api('/boards/studio/claim', 'POST', { op: 'claim', actor: 'second' }, 409, 'second');
  assert.deepEqual(await show(), handoff);
  await api('/boards/studio/items/B', 'PUT', { expected_version: 0, item: { ...draft, id: 'B' } }, 201);
  const next = detail.parse(await api('/boards/studio/claim', 'POST', { op: 'claim', actor: 'second' }, 200, 'second'));
  assert.equal(next.id, 'B');
});

test('Repeated rejections repair the same stage. Only a deliberate rewind starts redesign and clears downstream gates', async t => {
  const yaml = `stages:
    - {id: plan, name: Plan, prompts: {redesign: redesign}}
    - {id: film, name: Film, checks: [preview], reviews: [look], prompts: {repair: repair}}
  `;
  const { bind, create, action, deny, show, restart } = await fixture(t, yaml);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'stage', advance);
  item = await action(item, 'second', 'claim', { role: 'reviewer' });
  for (const ref of ['cut-1', 'cut-2']) {
    item = await action(item, 'writer', 'submit', { ref });
    await deny(item, 'second', 'review', verdict('look', ref));
    item = await action(item, 'writer', 'check', verdict('preview', ref));
    item = await action(item, 'second', 'review', verdict('look', ref, 'reject'));
    const stage = item.stage_budget?.stages?.[1];
    assert.deepEqual(stage?.workflow?.approvals, []);
    assert.equal(stage?.workflow?.revision, undefined);
    assert(stage?.substeps?.every(s => s.status === 'pending'));
    assert.equal(item.harness?.prompt, 'repair instructions');
    assert.equal(item.stage_budget?.current_stage, 'film');
    assert.equal(item.stage_budget?.stages?.[0].status, 'done');
    if (ref === 'cut-1') {
      await restart();
      item = await show();
      await deny(item, 'second', 'review', verdict('look', ref));
    }
  }
  await deny(item, 'writer', 'move', toReview);
  await deny(item, 'second', 'stage', { stage: 'plan', reason: 'Change the storyboard' });
  item = await action(item, 'writer', 'stage', { stage: 'plan', reason: 'Change the storyboard' });
  assert.equal(item.harness?.trigger, 'redesign');
  assert.equal(item.harness?.prompt, 'redesign instructions');
  assert.equal(item.stage_budget?.current_stage, 'plan');
  assert.equal(item.stage_budget?.stages?.[1].status, 'pending');
  const decisions = item.timeline?.flatMap(event => event.decision ? [event.decision] : []) ?? [];
  assert.equal(decisions.length, 4);
  assert.equal(new Set(decisions.map(d => d.submission)).size, 2);
  for (const ref of ['cut-1', 'cut-2']) {
    const perCut = decisions.filter(d => d.ref === ref);
    assert.equal(new Set(perCut.map(d => d.submission)).size, 1);
    assert.deepEqual(perCut.map(d => [d.slot, d.source, d.status]).sort(), [
      ['look', 'review', 'reject'], ['preview', 'manual', 'pass'],
    ]);
  }
  await deny(item, 'writer', 'move', toReview);
});

test('Invalid YAML, unsafe files and unknown triggers cannot register a partially functioning board', async t => {
  const { api, binding, harness } = await fixture(t);
  const file = path.join(harness, 'workflow.yaml');
  await writeFile(path.join(harness, 'unavailable.md'), 'Ticket {{item_id}}, confirm with {{confirm_token}}');
  for (const invalid of [
    'stages: [', 'stages: []', 'stages: [{id: plan, name: Plan, typo: 1}]',
    'issue_types: []', typedWorkflow + oneStage,
    typedWorkflow.replace('prefix: FILM', 'typo: FILM\n    prefix: FILM'),
    typedWorkflow.replace('id: asset', 'id: film'),
    typedWorkflow.replace('prefix: ASSET', 'prefix: FILM'),
    typedWorkflow.replace('prefix: ASSET', 'prefix: FILM-SHOT'),
    typedWorkflow.replace('prefix: ASSET', 'prefix: ""'),
    typedWorkflow.replace('name: Film, reviews:', 'name: Film, guide: missing, reviews:'),
    'stages: [{id: plan, name: Plan}, {id: plan, name: Copy}]',
    'stages: [{id: plan, name: Plan, substeps: [a, a]}]',
    'stages: [{id: plan, name: Plan, reviews: [a], checks: [a]}]',
    'stages: [{id: plan, name: Plan, reviews: [sign], substeps: [sign, edit]}]',
    'stages: [{id: plan, name: Plan, redesign: film}]',
    'stages: [{id: plan, name: Plan}, {id: film, name: Film, redesign: plan}]',
    'stages: [{id: plan, name: Plan, reviews: [sign], substeps: [{id: sign, name: Sign, allow_na: true}]}]',
    'stages: [{id: plan, name: Plan, reviews: [sign], substeps: [{id: sign, name: Sign, required: false}]}]',
    'stages: [{id: plan, name: Plan, checks: [lint], substeps: [{id: lint, name: Check, required: false}]}]',
    'stages: [{id: plan, name: Plan, checks: [lint], substeps: [{id: lint, name: Check, document: design}]}]',
    'stages: [{id: plan, name: Plan, substeps: [{id: a, name: A, document: design}, {id: b, name: B, document: design}]}]',
    ...['../notes', 'constructor', '__proto__', 'toString', 'human', 'agent', 'summary', 'test', 'refine'].map(key =>
      `stages: [{id: plan, name: Plan, substeps: [{id: a, name: A, document: ${key}}]}]`),
    'stages: [{id: plan, name: Plan, prompts: {typo: repair}}]',
    'stages: [{id: plan, name: Plan, prompts: {doc: unavailable}}]',
    'stages: [{id: plan, name: Plan, reviews: [sign], incremental: {sign: unavailable}}]',
    'stages: [{id: plan, name: Plan, prompts: {claim: profiles/default/references/../plan.md}}]',
    'stages: [{id: missing, name: Missing}]',
  ]) {
    await writeFile(file, invalid);
    await api('/boards/studio', 'PUT', binding, 400);
  }
  await writeFile(file + '.source', workflow);
  await rename(file, file + '.invalid');
  await symlink(file + '.source', file);
  await api('/boards/studio', 'PUT', binding, 403);
  await rename(file, file + '.link');
  await writeFile(file, workflow);
  const source = path.join(harness, 'prime.md');
  await rename(source, source + '.old');
  await symlink(source + '.old', source);
  await api('/boards/studio', 'PUT', binding, 403);
  assert.deepEqual(z.object({ boards: z.array(z.unknown()) }).parse(await api('/boards')).boards, []);
});

test('Blocked and archived issues cannot advance through checks, approvals or manual column changes', async t => {
  const yaml = 'stages: [{id: plan, name: Plan, checks: [preview], reviews: [signoff]}]';
  const { api, bind, create, action, deny, show } = await fixture(t, yaml);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'second', 'claim', { role: 'reviewer' });
  const update = (patch: Record<string, boolean>) => action(item, 'writer', 'update', { patch, reason: 'State change' });
  item = await update({ is_blocked: true });
  await deny(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await update({ is_blocked: false });
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await update({ is_blocked: true });
  await deny(item, 'writer', 'check', verdict('preview'));
  item = await update({ is_blocked: false });
  item = await action(item, 'writer', 'check', verdict('preview'));
  item = await update({ is_blocked: true });
  await deny(item, 'second', 'review', verdict('signoff'));
  item = await update({ is_blocked: false });
  item = await action(item, 'second', 'review', verdict('signoff'));
  item = await update({ archived: true });
  assert.deepEqual(item.active_agents, []);
  await api(cardPath + '/actions', 'POST', { expected_version: item.version, action: { op: 'move', actor: 'user', ...toReview } }, 409);
  assert.equal((await show()).version, item.version);
});

test('Board registry writes use optimistic versions and read-only access exposes names without Project locations', async t => {
  const { api, request, binding, create, show } = await fixture(t, oneStage, true);
  const attempts = await Promise.all([binding, { ...binding, owner: 'team' }].map(input => request('/boards/studio', 'PUT', input)));
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  await Promise.all(attempts.map(r => r.text()));
  const before = await create();
  const visible = z.object({ boards: z.array(z.unknown()), projects: z.array(z.string()),
    projectBoards: z.array(z.object({ id: z.string(), name: z.string() }).strict()) }).strict()
    .parse(await api('/boards', 'GET', undefined, 200, 'reader'));
  assert.deepEqual(visible.boards, [{ id: 'studio' }]);
  assert.deepEqual(visible.projects, []);
  assert.equal(visible.projectBoards.length, 3);
  const preference = '/boards/studio/preferences/A';
  await api(preference, 'PUT', { muted: true, expected_version: 0 }, 200, 'reader');
  assert.equal(detail.parse(await api(cardPath, 'GET', undefined, 200, 'reader')).muted, true);
  for (const [url, method] of [['/boards/studio', 'PUT'], [cardPath, 'PUT'], [cardPath + '/actions', 'POST'],
    ['/boards/studio/guides/plan', 'PUT'], [preference + '/extra', 'PUT'], [preference + '%2Fextra', 'PUT']]) {
    await api(url, method, {}, 403, 'reader');
  }
  assert.deepEqual(await show(), before);
});

test('Document-bound substeps require ordered publication, record explicit exemptions and reset successors on revision', async t => {
  const { api, bind, create, action, deny, show } = await fixture(t, `stages:
    - id: plan
      name: Plan
      prompts: {doc: start}
      substeps:
        - {id: optional, name: Research, allow_na: true}
        - {id: proposal, name: Proposal, document: design}
        - storyboard
    - {id: film, name: Film}
  `);
  await bind();
  const document = { type: 'design', body: 'First draft' };
  let item = await action(await create(), 'writer', 'claim');
  await deny(item, 'writer', 'doc', document);
  await api(cardPath + '/actions', 'POST', { expected_version: item.version,
    action: { op: 'substep', actor: 'writer', stage: 'plan', step: 'optional', status: 'na' } }, 400);
  item = await action(item, 'writer', 'substep', { ...work('optional', 'na'), reason: 'Existing research applies' });
  assert.equal(item.stage_budget?.stages?.[0].substeps?.[0].note, 'Existing research applies');
  for (const status of ['na', 'done']) await deny(item, 'writer', 'substep', work('proposal', status));
  item = await action(item, 'writer', 'update', { patch: { is_blocked: true }, reason: 'Blocked' });
  await deny(item, 'writer', 'doc', document);
  item = await action(item, 'writer', 'update', { patch: { is_blocked: false }, reason: 'Unblocked' });
  item = await action(item, 'writer', 'doc', document);
  assert.equal(item.harness?.prompt, 'start instructions');
  assert.deepEqual(item.stage_budget?.stages?.[0].substeps?.map(s => s.status), ['na', 'done', 'pending']);
  item = await action(item, 'writer', 'substep', work('storyboard'));
  item = await action(item, 'writer', 'doc', { ...document, body: 'Revised draft' });
  assert.equal(item.stage_budget?.stages?.[0].substeps?.[2].status, 'pending');
  await deny(item, 'writer', 'stage', advance);
  item = await action(item, 'writer', 'substep', work('storyboard'));
  item = await action(item, 'writer', 'stage', advance);
  await deny(item, 'writer', 'doc', document);
  assert.deepEqual((await show()).document_revisions?.design?.map(d => d.body_md), ['First draft', 'Revised draft']);
  item = await action(item, 'writer', 'stage', { stage: 'plan', reason: 'Change the plan' });
  assert.equal(item.stage_budget?.stages?.[0].substeps?.[1].status, 'pending');
  assert.equal(item.docs?.design?.version, 2);
  item = await action(item, 'writer', 'substep', work('optional'));
  item = await action(item, 'writer', 'update', { patch: { archived: true }, reason: 'Archive' });
  await api(cardPath + '/actions', 'POST', { expected_version: item.version, action: { op: 'doc', actor: 'user', ...document } }, 409);
  assert.equal((await show()).version, item.version);
});

test('Optional author work may stay pending across parallel joins, submission and closure. Checks and reviews still gate progress', async t => {
  const { bind, create, action, deny, restart, show } = await fixture(t, `stages:
    - id: plan
      name: Plan
      substeps:
        - {parallel: [brief, {id: research, name: Research, required: false}]}
        - storyboard
    - id: film
      name: Film
      substeps: [{id: draft, name: Draft, document: rough_cut, required: false}, preview]
      checks: [decode]
      reviews: [motion]
    - id: extras
      name: Extras
      guide: film
      substeps: [{id: still, name: Still, required: false}]
  `);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  await deny(item, 'writer', 'substep', work('storyboard'));
  item = await action(item, 'writer', 'substep', work('brief'));
  const plan = item.stage_budget?.stages?.[0];
  assert.deepEqual([plan?.substeps_done, plan?.substeps_total, plan?.substeps_all_done], [1, 2, false]);
  await deny(item, 'writer', 'stage', advance);
  item = await action(item, 'writer', 'substep', work('storyboard'));
  item = await action(item, 'writer', 'stage', advance);
  await restart();
  item = await show();
  await deny(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'writer', 'substep', work('preview', 'done', 'film'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'second', 'claim', { role: 'reviewer', focus: 'motion' });
  await deny(item, 'second', 'review', verdict('motion'));
  item = await action(item, 'writer', 'check', verdict('decode'));
  const extras = { stage: 'extras', reason: 'Review complete' };
  await deny(item, 'writer', 'stage', extras);
  item = await action(item, 'second', 'review', verdict('motion'));
  item = await action(item, 'writer', 'stage', extras);
  const readings = () => item.stage_budget?.stages?.map(s => [s.substeps_done, s.substeps_total, s.substeps_all_done]);
  const required = [[2, 2, true], [3, 3, true], [0, 0, true]];
  assert.deepEqual(readings(), required);
  item = await action(item, 'writer', 'substep', work('still', 'done', 'extras'));
  assert.deepEqual(readings(), required);
  item = await action(item, 'writer', 'move', toReview);
  item = await action(item, 'writer', 'close', { outcome: 'resolved', reason: 'Approved cut' });
  assert.equal(item.column, 'done');
  const optional = item.stage_budget?.stages?.flatMap(stage => stage.substeps?.filter(s => s.required === false) ?? []);
  assert.deepEqual(optional?.map(step => [step.key, step.status]), [['research', 'pending'], ['draft', 'pending'], ['still', 'done']]);
});

test('Custom documents belong to the saved workflow, retain ordered revisions and cannot name inherited properties', async t => {
  const { bind, create, show, action, deny, api, cli, harness, restart } = await fixture(t, `stages:
    - id: plan
      name: Plan
      substeps: [{id: evidence, name: Field notes, document: reference_notes}, brief]
    - {id: film, name: Film}
  `);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  await deny(item, 'writer', 'substep', work('evidence'));
  await deny(item, 'writer', 'substep', work('brief'));
  for (const type of ['private_notes', '__proto__', 'constructor', 'toString']) {
    await api(cardPath + '/actions', 'POST', { expected_version: item.version,
      action: { op: 'doc', actor: 'writer', type, body: 'Invalid content' } }, type === 'private_notes' ? 409 : 400, 'writer');
    await api(cardPath + '/docs/' + type, 'GET', undefined, 400);
  }
  assert.equal((await show()).version, item.version);
  await writeFile(path.join(harness, 'workflow.yaml'), oneStage);
  await restart();
  item = detail.parse(await cli('writer', 'doc', 'A', '--type', 'reference_notes', '--body', 'First observations'));
  assert.equal(item.stage_budget?.stages?.[0].substeps?.[0].status, 'done');
  item = await action(item, 'writer', 'substep', work('brief'));
  const revised = { type: 'reference_notes', body: 'Corrected scale' };
  await deny(item, 'second', 'doc', revised);
  item = await action(item, 'writer', 'doc', revised);
  assert.equal(item.stage_budget?.stages?.[0].substeps?.[1].status, 'pending');
  assert.equal(item.docs?.reference_notes?.version, 2);
  assert.equal(item.docs?.reference_notes?.body_md, revised.body);
  const history = z.object({ type: z.string(), current_version: z.number(),
    revisions: z.array(z.object({ version: z.number(), body_md: z.string() })) });
  const first = history.parse(await cli('second', 'doc', 'A', '--type', 'reference_notes', '--version', '1'));
  assert.deepEqual(first, { type: 'reference_notes', current_version: 2, revisions: [{ version: 1, body_md: 'First observations' }] });
  for (const type of ['design', 'walkthrough', 'test_report'])
    item = await action(item, 'writer', 'doc', { type, body: 'Existing ' + type });
  item = await action(item, 'writer', 'substep', work('brief'));
  item = await action(item, 'writer', 'stage', advance);
  await deny(item, 'writer', 'doc', revised);
  const stored = await show();
  assert.equal(stored.document_revisions?.reference_notes?.length, 2);
  assert.equal(history.parse(await api(cardPath + '/docs/reference_notes')).revisions.length, 2);
});

test('A report-only gate accepts the current project receipt once and cannot be passed manually', async t => {
  const yaml = 'stages: [{id: plan, name: Plan, checks: [{id: decode, report: true}]}]';
  const { api, cli, bind, create, action, deny, show, harness, restart } = await fixture(t, yaml);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  const submission = item.stage_budget?.stages?.[0].workflow?.submission;
  assert(submission);
  const check = { ref: 'cut-1', slot: 'decode' };
  const directory = path.join(harness, 'reports', submission);
  const file = path.join(directory, 'decode.json');
  const receipt = { ...check, submission, reason: 'Decoded all frames', status: 'pass' };
  await deny(item, 'writer', 'check', check);
  await mkdir(directory, { recursive: true });
  for (const mismatch of [{ ref: 'cut-2' }, { submission: 'dee4a3dd-6b8e-40b7-90b1-4479dba02088' }, { slot: 'audio' }]) {
    await writeFile(file, JSON.stringify({ ...receipt, ...mismatch }));
    await deny(item, 'writer', 'check', check);
  }
  await writeFile(file, 'not-json');
  await api(cardPath + '/actions', 'POST', { action: { op: 'check', actor: 'writer', ...check }, expected_version: item.version }, 400);
  await writeFile(file, JSON.stringify(receipt));
  await rename(file, file + '.real');
  await symlink(file + '.real', file);
  await api(cardPath + '/actions', 'POST', { action: { op: 'check', actor: 'writer', ...check }, expected_version: item.version }, 403);
  await rename(file + '.real', file);
  await deny(item, 'writer', 'check', verdict('decode'));
  await restart();
  const checked = detail.parse(await cli('writer', 'check', 'A', 'decode', '--ref', 'cut-1', '--if-version', String(item.version)));
  assert.equal(checked.timeline?.[0].decision?.source, 'report');
  assert.equal(checked.timeline?.[0].decision?.submission, submission);
  assert.match(checked.timeline?.[0].body_md || '', /Decoded all frames/);
  await deny(checked, 'writer', 'check', check);
  item = await action(checked, 'writer', 'submit', { ref: 'cut-2' });
  await deny(item, 'writer', 'move', toReview);
  await deny(item, 'writer', 'check', { ...check, ref: 'cut-2' });
  const second = item.stage_budget?.stages?.[0].workflow?.submission;
  assert(second && second !== submission);
  const dir = path.join(harness, 'reports', second);
  await mkdir(dir);
  await writeFile(path.join(dir, 'decode.json'), JSON.stringify({ ...receipt, submission: second, ref: 'cut-2',
    status: 'reject', reason: 'Missing frames' }));
  item = await action(item, 'writer', 'check', { ...check, ref: 'cut-2' });
  assert.equal(item.harness?.trigger, 'repair');
  assert.equal((await show()).timeline?.[0].decision?.status, 'reject');
  await deny(item, 'writer', 'move', toReview);
});

test('Incremental review requires an explicit focused request and a resubmission. Prompts interpolate user text only once', async t => {
  const yaml = `stages:
    - id: plan
      name: Plan
      reviews: [look]
      prompts: {look: start, repair: repair}
      incremental: {look: profiles/default/references/motion.md}
  `;
  const { api, bind, cli, create, action, deny, harness, restart } = await fixture(t, yaml);
  await writeFile(path.join(harness, 'start.md'), '{{role}} {{item_id}} {{head}} / {{design_md}}');
  await writeFile(path.join(harness, 'profiles/default/references/motion.md'),
    '{{previous_head}} → {{ref}} · {{last_review_md}} · {{guide_md}}');
  await bind();
  const prime = z.object({ guides: z.array(z.object({ slug: z.string() })) }).parse(await api('/boards/studio/prime'));
  assert.deepEqual(prime.guides.map(g => g.slug), ['prime']);
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'doc', { type: 'design', body: 'Keep {{role}} literal' });
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  const focus = { role: 'reviewer', focus: 'look' };
  const incremental = cardPath + '?focus=look&incremental=true';
  await api(incremental, 'GET', undefined, 409, 'second');
  await deny(item, 'second', 'claim', { ...focus, incremental: true });
  item = await action(item, 'second', 'claim', focus);
  assert.equal(item.harness?.prompt, 'look A cut-1 / Keep {{role}} literal');
  item = await action(item, 'second', 'review', verdict('look', 'cut-1', 'reject'));
  assert.equal(item.harness?.prompt, 'repair instructions');
  await api(incremental, 'GET', undefined, 400, 'second');
  item = await action(item, 'writer', 'submit', { ref: 'cut-2' });
  await restart();
  await api(cardPath + '?incremental=true', 'GET', undefined, 400, 'second');
  const full = detail.parse(await cli('second', 'show', 'A', '--focus', 'look'));
  assert.equal(full.harness?.prompt, 'look A cut-2 / Keep {{role}} literal');
  const current = detail.parse(await cli('second', 'show', 'A', '--focus', 'look', '--incremental'));
  const evidence = /cut-1 → cut-2 .*look result for cut-1.*Plan the shot/;
  assert.match(current.harness?.prompt || '', evidence);
  assert.equal(current.version, item.version);
  item = await action(current, 'second', 'release');
  item = detail.parse(await cli('second', 'claim', 'A', '--role', 'reviewer', '--focus', 'look', '--incremental'));
  assert.match(item.harness?.prompt || '', evidence);
  assert.equal(detail.parse(await cli('second', 'show', 'A')).harness?.prompt, full.harness?.prompt);
  const reviewed = await action(item, 'second', 'review', verdict('look', 'cut-2'));
  assert.equal(reviewed.timeline?.[0].category, 'review');
  assert.equal(reviewed.timeline?.[0].agent_id, 'second');
});

test('A later stage cannot replace an approved input, and only writers can change the submitted work', async t => {
  const yaml = 'stages: [{id: plan, name: Plan, reviews: [inspect]}, {id: film, name: Film}]';
  const { bind, action, create, deny } = await fixture(t, yaml);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  const link = { kind: 'source', ref: 'original', url: 'https://example.org/original' };
  const branch = { patch: { branch: 'alternative' }, reason: 'Switch input' };
  item = await action(item, 'writer', 'link', link);
  item = await action(item, 'writer', 'doc', { type: 'design', body: 'Original brief' });
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'second', 'claim', { role: 'reviewer' });
  await deny(item, 'second', 'update', branch);
  await deny(item, 'second', 'unlink', { ref: link.ref });
  await deny(item, 'third', 'link', { ...link, ref: 'other' });
  item = await action(item, 'second', 'review', verdict('inspect'));
  item = await action(item, 'writer', 'stage', advance);
  await deny(item, 'writer', 'update', branch);
  await deny(item, 'writer', 'unlink', { ref: link.ref });
  await deny(item, 'writer', 'doc', { type: 'design', body: 'Replace original brief' });
  item = await action(item, 'writer', 'doc', { type: 'test_report', body: 'New evidence' });
  item = await action(item, 'writer', 'link', { ...link, ref: 'new-evidence' });
  item = await action(item, 'writer', 'move', toReview);
  item = await action(item, 'writer', 'update', { patch: { title: 'New title', branch: '', flag: '' }, reason: 'Rename' });
  item = await action(item, 'writer', 'move', { column: 'doing', reason: 'Change inputs' });
  item = await action(item, 'writer', 'stage', { stage: 'plan', reason: 'Revise' });
  item = await action(item, 'writer', 'unlink', { ref: link.ref });
  assert.deepEqual(item.stage_budget?.stages?.[0].workflow?.approvals, []);
});

test('A missing chapter blocks progress but preserves history, version lookup and claim release', async t => {
  const { bind, create, action, api, cli, harness } = await fixture(t, 'stages: [{id: film, name: Film}]');
  await bind();
  const item = await action(await create(), 'writer', 'claim');
  const source = path.join(harness, 'film.md');
  await rename(source, source + '.old');
  const stored = detail.extend({ harness_error: z.string() }).parse(await api(cardPath));
  assert.equal(stored.version, item.version);
  assert.match(stored.harness_error, /film/);
  await api(cardPath + '/actions', 'POST', {
    expected_version: stored.version, action: { op: 'move', actor: 'writer', ...toReview },
  }, 400);
  const released = detail.parse(await cli('writer', 'release', 'A'));
  assert.equal(released.version, item.version + 1);
  assert.deepEqual(released.active_agents, []);
  await rename(source + '.old', source);
  assert.equal((await action(released, 'third', 'claim')).harness?.stage, 'film');
});

test('A checkout without the Harness keeps stored issues readable without falling back to default guides', async t => {
  const { bind, create, action, api, cli, harness, restart } = await fixture(t);
  await bind();
  const item = await action(await create(), 'writer', 'claim');
  await rename(harness, harness + '.old');
  await restart();
  const stored = detail.extend({ harness_error: z.string() }).parse(await api(cardPath));
  assert.equal(stored.version, item.version);
  assert.equal(stored.harness, undefined);
  await api('/boards/studio/prime', 'GET', undefined, 400);
  await api(cardPath + '/actions', 'POST', {
    expected_version: stored.version, action: { op: 'substep', actor: 'writer', ...work('brief') },
  }, 400);
  const released = detail.parse(await cli('writer', 'release', 'A'));
  assert.equal(released.version, stored.version + 1);
  await rename(harness + '.old', harness);
  assert.equal((await action(released, 'third', 'claim')).harness?.stage, 'plan');
});

test('A failed check or a different review slot cannot replace the first full review prompt', async t => {
  const yaml = `stages:
    - id: plan
      name: Plan
      checks: [decode]
      reviews: [look, motion]
      prompts: {look: start, motion: start}
      incremental: {look: light, motion: light}
  `;
  const { api, bind, create, action, cli, deny } = await fixture(t, yaml);
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'writer', 'check', verdict('decode', 'cut-1', 'reject'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-2' });
  item = await action(item, 'writer', 'check', verdict('decode', 'cut-2'));
  await api(cardPath + '?focus=decode&incremental=true', 'GET', undefined, 400, 'second');
  await deny(item, 'second', 'claim', { role: 'reviewer', focus: 'look', incremental: true });
  item = await action(item, 'second', 'claim', { role: 'reviewer', focus: 'look' });
  assert.equal(item.harness?.prompt, 'start instructions');
  item = await action(item, 'second', 'review', verdict('look', 'cut-2', 'reject'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-3' });
  item = await action(item, 'writer', 'check', verdict('decode', 'cut-3'));
  await api(cardPath + '?focus=motion&incremental=true', 'GET', undefined, 409, 'third');
  await deny(item, 'third', 'claim', { role: 'reviewer', focus: 'motion', incremental: true });
  item = await action(item, 'third', 'claim', { role: 'reviewer', focus: 'motion' });
  assert.equal(item.harness?.prompt, 'start instructions');
  assert.equal(detail.parse(await cli('second', 'show', 'A')).harness?.prompt, 'start instructions');
  const look = cardPath + '?focus=look&incremental=true';
  assert.equal(detail.parse(await api(look)).harness?.prompt, 'light instructions');
  item = await action(item, 'third', 'review', verdict('motion', 'cut-3', 'reject'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-4' });
  item = await action(item, 'writer', 'check', verdict('decode', 'cut-4'));
  await api(look, 'GET', undefined, 409, 'second');
  assert.equal(detail.parse(await api(cardPath + '?focus=motion&incremental=true')).harness?.prompt, 'light instructions');
});

test('A parallel review prompt reuses only its own slot evidence when the revision label is reused', async t => {
  const { bind, create, action, api, harness, show } = await fixture(t, `stages:
    - id: plan
      name: Plan
      reviews: [look, motion]
      prompts: {look: start, motion: start}
      incremental: {look: light}
  `);
  await writeFile(path.join(harness, 'light.md'), '{{role}} / {{last_review_md}}');
  await bind();
  let item = await action(await create(), 'writer', 'claim');
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  item = await action(item, 'second', 'claim', { role: 'reviewer', focus: 'look' });
  item = await action(item, 'third', 'claim', { role: 'reviewer', focus: 'motion' });
  const oldVersion = item.version;
  const oldSubmission = item.stage_budget?.stages?.[0].workflow?.submission;
  item = await action(item, 'second', 'review', verdict('look'));
  item = await action(item, 'third', 'review', verdict('motion', 'cut-1', 'reject'));
  item = await action(item, 'writer', 'submit', { ref: 'cut-1' });
  assert.notEqual(item.stage_budget?.stages?.[0].workflow?.submission, oldSubmission);
  await api(cardPath + '/actions', 'POST', { expected_version: oldVersion,
    action: { actor: 'second', op: 'review', ...verdict('look') } }, 409, 'second');
  const look = detail.parse(await api(cardPath + '?focus=look&incremental=true', 'GET', undefined, 200, 'second'));
  assert.match(look.harness?.prompt || '', /^look .*look result for cut-1/);
  assert.doesNotMatch(look.harness?.prompt || '', /motion/);
  await api(cardPath + '?focus=motion&incremental=true', 'GET', undefined, 409, 'third');
  const stored = await show();
  assert.equal(stored.version, item.version);
  assert.deepEqual(stored.stage_budget?.stages?.[0].workflow?.approvals, []);
});

test('unbound projects isolate native boards without a Harness and global access is explicit', async t => {
  const { cli, api, primary, shared, standalone, restart, mounted, names } = await fixture(t);
  await cli('writer', 'create', 'A', '--title', 'Primary work');
  await cli('second', 'create', 'A', '--title', 'Other work');
  await api('/items/A', 'GET', undefined, 404);
  await cli('writer', 'create', 'A', '--title', 'Shared intentionally', '--global');
  await restart();
  const listing = z.object({ projectBoards: z.array(z.object({ id: z.string(), project: z.string(), name: z.string() })) });
  const registry = listing.parse(await cli('', 'boards'));
  assert.equal(new Set(registry.projectBoards.map(b => b.id)).size, 3);
  const board = registry.projectBoards.find(b => b.project === primary)!;
  assert.equal(board.name, 'primary');
  names[primary] = '动画工作室';
  const renamed = listing.parse(await cli('writer', 'boards', '--project', primary)).projectBoards;
  assert.deepEqual(renamed, [{ ...board, name: '动画工作室' }]);
  assert.equal(detail.parse(await cli('writer', 'show', 'A')).title, 'Primary work');
  assert.equal(detail.parse(await cli('second', 'show', 'A', '--project', shared)).title, 'Other work');
  assert.equal(detail.parse(await cli('other', 'show', 'A', '--global')).title, 'Shared intentionally');
  assert.equal(detail.parse(await cli('', 'show', 'A', '--project', primary)).title, 'Primary work');
  await api('/boards/' + board.id + '/items/A', 'GET', undefined, 403, 'second');
  await api('/boards/' + board.id, 'PUT', { expected_version: 0, projects: [primary], harness: 'harness' }, 400);
  await assert.rejects(cli('second', 'claim', 'A', '--agent-id', 'writer'), { stderr: /identity/i });
  await assert.rejects(cli('other', 'show', 'A', '--board', board.id), { stderr: /board/i });
  await assert.rejects(cli('writer', 'list', '--global', '--board', board.id));
  await assert.rejects(cli('other', 'show', 'A'));
  mounted.splice(mounted.indexOf(standalone), 1);
  await assert.rejects(cli('other', 'list'), { stderr: /mount/i });
  const replay = kanbanReplay.parse(await api('/boards/' + board.id + '/replay'));
  assert.deepEqual(replay.events.flatMap(event => event.card ? [event.card.title] : []), ['Primary work']);
});


test('acceptance retires only claims from the exact archived child, including after a restart', async t => {
  const state = await fixture(t);
  const { cli, primary, restart, bind } = state;
  const child = { id: 'writer', project: primary, providerSessionId: 'session-writer' };
  const lookup = async (...flags: string[]) => detail.parse(await cli('writer', 'show', 'A', ...flags));
  await cli('writer', 'create', 'A', '--title', 'Studio');
  await cli('writer', 'claim', 'A');
  await cli('writer', 'create', 'A', '--title', 'Shared', '--global');
  await cli('writer', 'claim', 'A', '--global');
  await restart();
  const original = await lookup();
  await state.release({ ...child, providerSessionId: 'replacement' });
  assert.equal((await lookup()).version, original.version);
  await state.release(child);
  const released = await lookup();
  assert.equal(released.version, original.version + 1);
  assert.equal(released.column, original.column);
  assert.equal(released.active_agents?.length ?? 0, 0);
  assert.equal((await lookup('--global')).active_agents?.length ?? 0, 0);
  await state.release(child);
  assert.equal((await lookup()).version, released.version);
  await bind();
  await cli('writer', 'create', 'A', '--title', 'Harness');
  await cli('writer', 'claim', 'A');
  await cli('second', 'claim', 'A', '--role', 'reviewer');
  await restart();
  await state.release(child);
  const kept = await lookup();
  assert.equal(kept.harness?.stage, 'plan');
  assert.deepEqual(kept.active_agents?.map(actor => actor.agent_id), ['second']);
});
