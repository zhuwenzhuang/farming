import express from 'express';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import { createKanbanRouter, type ArchivedParticipant } from './kanban-router.cjs';
import { createKanbanGuideService, createKanbanGuidesRouter, GuideError, handleKanbanGuideError } from './kanban-guides.cjs';
import { boardWorkflow } from './kanban-workflow.cjs';
import { kanbanBoardBinding, kanbanBoardId, kanbanBoardUpdate, type KanbanBoardBinding as Board } from '../shared/kanban-boards.js';

// The canonical Project path is its existing identity. Keep it out of URLs and
// keep project data outside the checkout, including for read-only Projects.
function nativeProjectBoard(project: string, name?: string) {
  const key = createHash('sha256').update(project).digest('hex').slice(0, 24);
  return { project, name: name?.trim() || path.basename(project) || project, id: 'project-' + key };
}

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

export function createKanbanBoardsRouter(
  options: Parameters<typeof createKanbanRouter>,
  mounted: () => string[],
  projectNames: () => Record<string, string>,
) {
  const [config, resolveAgent, viewer, telemetry] = options;
  const router = express.Router();
  const registry = path.join(config, 'kanban', 'boards.json');
  const routers = new Map<string, ReturnType<typeof createKanbanRouter>>();
  const projectBoards = () => {
    const names = projectNames();
    return [...new Set(mounted())].map(project => nativeProjectBoard(project, names[project]));
  };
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
      res.json({ boards: boards.map(({ id, name }) => ({ id, name })), projects: [],
        projectBoards: projectBoards().map(({ id, name }) => ({ id, name })) });
      return;
    }
    const workspace = query.agent ? resolveAgent?.(query.agent)?.worktree : query.project;
    if (query.agent && !workspace) throw new GuideError(409, 'Cannot resolve the Agent Project');
    if (query.project && await canonical(query.project) !== workspace)
      throw new GuideError(409, 'Project does not match the current Agent Project');
    const native = projectBoards().filter(board => !workspace || board.project === workspace);
    if (workspace && !native.length) throw new GuideError(409, 'The Agent Project is not mounted');
    res.json({ boards: workspace ? boards.filter(board => board.projects.includes(workspace)) : boards,
      projects: mounted(), projectBoards: native });
  });
  router.put('/boards/:board', express.json({ limit: '64kb' }), async (req, res) => {
    const input = { ...kanbanBoardUpdate.parse(req.body), id: kanbanBoardId.parse(req.params.board) };
    const pending = writes.then(async () => {
      const boards = await read();
      const previous = boards.find(b => b.id === input.id);
      if (!previous && /^project-[0-9a-f]{24}$/.test(input.id))
        throw new GuideError(400, 'The project board ID is reserved');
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
    const native = !board && projectBoards().find(b => b.id === key);
    if (!board && !native) throw new GuideError(404, 'Unknown Kanban board');
    if (board && !mounted().includes(board.projects[0]!)) throw new GuideError(409, 'Harness Project is no longer mounted');
    const actor = req.get('X-Farming-Agent-Id');
    const workspace = actor && resolveAgent?.(actor)?.worktree;
    if (actor && (!workspace || !mounted().includes(workspace)
      || !(board ? board.projects.includes(workspace) : native && native.project === workspace)))
      throw new GuideError(403, 'Board is outside the Agent Project');
    if (board) await harnessRoot(board);
    scope(key, board)(req, res, next);
  };
  function scope(key: string, board?: Board) {
    let scoped = routers.get(key);
    if (scoped) return scoped;
    if (board) {
      const { dir, guides, workflow } = services(board, path.join(board.projects[0]!, board.harness));
      scoped = createKanbanRouter(dir, resolveAgent, viewer, telemetry, workflow);
      scoped.use(createKanbanGuidesRouter(dir, guides, workflow.prime, board.owner));
    } else {
      const dir = path.join(config, 'kanban', 'boards', key);
      scoped = createKanbanRouter(dir, resolveAgent, viewer, telemetry);
      scoped.use(createKanbanGuidesRouter(dir));
    }
    routers.set(key, scoped);
    return scoped;
  }
  async function releaseClaims(child: ArchivedParticipant) {
    await scope(nativeProjectBoard(child.project).id).releaseClaims(child);
    for (const board of await read()) {
      if (board.projects.includes(child.project)) await scope(board.id, board).releaseClaims(child);
    }
  }
  router.use('/boards/:board', scopedBoard);
  router.use(handleKanbanGuideError);
  return Object.assign(router, { releaseClaims });
}
