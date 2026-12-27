import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';
import express from 'express';
import { z } from 'zod';
import { kanbanDetail } from '../../../shared/kanban.js';
import { authenticatedAccessScopeId, bearerAuthorizationHeader, TokenAuth } from '../../auth.cjs';
import { createKanbanBoardsRouter } from '../../kanban-boards.cjs';
import { createKanbanGuidesRouter } from '../../kanban-guides.cjs';
import { createKanbanRouter } from '../../kanban-router.cjs';

const execute = promisify(execFile);
export const detail = kanbanDetail.extend({
  version: z.number().int().positive(),
  harness: z.object({ stage: z.string(), trigger: z.string(), guide: z.string(), prompt: z.string().optional() }).optional(),
});
type Item = z.infer<typeof detail>;
export const workflow = `stages:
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
export const cardPath = '/boards/studio/items/A';
export const draft = { id: 'A', title: 'Preview', column: 'backlog' };

export async function fixture(t: TestContext, yaml = workflow, authenticated = false) {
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
    const { stdout } = await execute(process.execPath, [path.resolve(__dirname, '../../../bin/farming'), 'kanban', ...args], {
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
