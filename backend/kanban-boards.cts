import express from 'express';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import { createKanbanRouter } from './kanban-router.cjs';
import { createKanbanGuideService, createKanbanGuidesRouter, GuideError, handleKanbanGuideError } from './kanban-guides.cjs';
import { boardWorkflow } from './kanban-workflow.cjs';
import { kanbanBoardBinding, kanbanBoardId, kanbanBoardUpdate, type KanbanBoardBinding as Board } from '../shared/kanban-boards.js';

async function harnessRoot(board: Board) {
  let root = board.projects[0]!;
  if (await realpath(root).catch(() => null) !== root) throw new GuideError(409, 'Harness Project moved or unavailable');
  for (const part of board.harness.split('/')) {
    root = path.join(root, part);
    const entry = await lstat(root).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    // A checkout can temporarily omit the Harness. Stored Issues and claim
    // release remain available. Binding and advancement still require files.
    if (entry && !entry.isDirectory())
      throw new GuideError(400, 'Each Harness path component must be an ordinary directory');
  }
  return root;
}

export function createKanbanBoardsRouter(options: Parameters<typeof createKanbanRouter>, mounted: () => string[]) {
  const [config, resolveAgent, viewer, telemetry] = options;
  const router = express.Router();
  const registry = path.join(config, 'kanban', 'boards.json');
  const routers = new Map<string, express.Router>();
  let writes: Promise<unknown> = Promise.resolve();
  async function read() {
    try { return z.array(kanbanBoardBinding).parse(JSON.parse(await readFile(registry, 'utf8'))); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
  }
  async function canonical(input: string) {
    if (!mounted().includes(input)) throw new GuideError(400, 'Select a mounted Project');
    const value = await realpath(input).catch(() => null);
    if (!value || !mounted().includes(value)) throw new GuideError(400, 'Mount the canonical Project directory');
    return value;
  }
  function services(board: Board, root: string) {
    const dir = path.join(config, 'kanban', 'boards', board.id);
    const guides = createKanbanGuideService(dir, { harnessRoot: root, includeRoot: true });
    return { dir, guides, workflow: boardWorkflow(root, guides, board.owner) };
  }
  router.get('/boards', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const query = z.object({ agent: z.string().min(1).optional(), project: z.string().min(1).max(4096).optional() }).strict().parse(req.query);
    const boards = await read();
    if ((req as express.Request & { authAccessMode?: string }).authAccessMode === 'read-only') {
      res.json({ boards: boards.map(({ id, name }) => ({ id, name })), projects: [] });
      return;
    }
    const workspace = query.agent ? resolveAgent?.(query.agent)?.worktree : query.project;
    if (query.agent && !workspace) throw new GuideError(409, 'Cannot resolve the Agent Project');
    if (query.project && await canonical(query.project) !== workspace)
      throw new GuideError(409, 'Project does not match the current Agent Project');
    res.json({ boards: workspace ? boards.filter(board => board.projects.includes(workspace)) : boards, projects: mounted() });
  });
  router.put('/boards/:board', express.json({ limit: '64kb' }), async (req, res) => {
    const input = { ...kanbanBoardUpdate.parse(req.body), id: kanbanBoardId.parse(req.params.board) };
    const pending = writes.then(async () => {
      const boards = await read();
      const previous = boards.find(b => b.id === input.id);
      if ((previous?.version ?? 0) !== input.expected_version) throw new GuideError(409, 'Board changed. Read boards before binding.');
      const projects = await Promise.all(input.projects.map(canonical));
      if (new Set(projects).size !== projects.length) throw new GuideError(400, 'Duplicate Project');
      if (previous && (projects[0] !== previous.projects[0] || input.harness !== previous.harness || input.owner !== previous.owner))
        throw new GuideError(409, 'Existing boards retain the Harness Project, path and profile. Choose a new board ID.');
      const board = { id: input.id, name: input.name ?? previous?.name, projects, harness: input.harness, owner: input.owner, version: input.expected_version + 1 };
      await services(board, await harnessRoot(board)).workflow.prime();
      await atomicWriteJsonAsync(registry, [...boards.filter(b => b !== previous), board], { mode: 0o600 });
      return board;
    });
    writes = pending.catch(() => undefined);
    res.json(await pending);
  });
  const scopedBoard: express.RequestHandler = async (req, res, next) => {
    const key = kanbanBoardId.parse(req.params.board);
    const board = (await read()).find(b => b.id === key);
    if (!board) throw new GuideError(404, 'Unknown Kanban board');
    if (!mounted().includes(board.projects[0]!)) throw new GuideError(409, 'Harness Project is no longer mounted');
    const actor = req.get('X-Farming-Agent-Id');
    const workspace = actor && resolveAgent?.(actor)?.worktree;
    if (actor && (!workspace || !mounted().includes(workspace) || !board.projects.includes(workspace)))
      throw new GuideError(403, 'Board is outside the Agent Project');
    const root = await harnessRoot(board);
    let scoped = routers.get(key);
    if (!scoped) {
      const { dir, guides, workflow } = services(board, root);
      scoped = express.Router();
      scoped.use(createKanbanRouter(dir, resolveAgent, viewer, telemetry, workflow));
      scoped.use(createKanbanGuidesRouter(dir, guides, workflow.prime, board.owner));
      routers.set(key, scoped);
    }
    scoped(req, res, next);
  };
  router.use('/boards/:board', scopedBoard);
  router.use(handleKanbanGuideError);
  return router;
}
