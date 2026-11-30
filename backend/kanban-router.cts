import { projectKanbanStages } from './kanban-projection.cjs';
import { applyKanbanAction, claimAction, kanbanAction, KanbanConflict } from './kanban-actions.cjs';
import express from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cardBadges, kanbanDetail, type KanbanStage } from '../shared/kanban.js';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';

const lanes = { backlog: 'Backlog', doing: 'Doing', review: 'Review', done: 'Done' } as const satisfies Record<z.infer<typeof lane>, string>;
const lane = z.enum(['backlog', 'doing', 'review', 'done']);
const itemSchema = kanbanDetail.extend({ column: lane, badges: cardBadges, id: z.string().regex(/^[\w-]{1,128}$/) }).strict();
type Item = z.output<typeof itemSchema>;
const storedSchema = z.array(itemSchema.extend({ version: z.number().int().positive() }));

// The workflow supplies each stage's decision. Farming projects that evidence once for every reader.
function project(item: Item) {
  const facts = item.stage_budget?.stages;
  const budget = facts?.length ? projectKanbanStages(facts, item.column, item.stage_budget?.current_stage) : null;
  return { ...item, column_label: lanes[item.column], stage_label: budget?.current_label ?? item.stage_label,
    stage_index: budget?.current_index ?? item.stage_index, stage_budget: budget && { ...item.stage_budget, ...budget } };
}

function validStages(stages: KanbanStage[]) {
  const unique = (keys: string[]) => keys.every(key => key.length > 0) && new Set(keys).size === keys.length;
  return unique(stages.map(s => s.key)) && stages.filter(s => s.status === 'current').length <= 1
    && stages.every(s => unique((s.substeps ?? []).map(step => step.key))
      && [s.turns, s.tokens, s.budget_turns].every(n => n == null || Number.isSafeInteger(n) && n >= 0)
      && (s.progress == null || s.progress >= 0 && s.progress <= 100));
}

export function createKanbanRouter(configDir: string) {
  const router = express.Router();
  const file = path.join(configDir, 'kanban', 'items.json');
  let writes: Promise<unknown> = Promise.resolve();
  async function read() {
    let raw;
    try { raw = await readFile(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
    return storedSchema.parse(JSON.parse(raw));
  }
  const ready = (items: Item[]) => items.filter(item =>
    item.column === 'backlog' && !item.archived && !item.muted && !item.is_blocked && !item.active_agents?.length);
  const setNoStoreHeader: express.RequestHandler = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
  router.use(setNoStoreHeader);
  router.get('/board', async (_req, res) => {
    const items = (await read()).map(project);
    res.json({ columns: Object.entries(lanes).map(([key, label]) => ({
      key, label, items: items.filter(item => item.column === key)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (a.pinned && b.pinned ? (b.pinned_at || '').localeCompare(a.pinned_at || '') : 0))
        .map(({ docs, timeline, context_md, review_md, human_constraints, historical_agents, current_summary, external_links, ...card }) => card),
    })) });
  });
  router.get('/ready', async (_req, res) => { res.json(ready(await read()).map(project)); });
  router.post('/claim', express.json({ limit: '16kb' }), async (req, res) => {
    const parsed = claimAction.safeParse(req.body);
    if (!parsed.success || parsed.data.role === 'reviewer') {
      res.status(400).json({ error: 'Claiming the next ready item requires a writer identity.' });
      return;
    }
    const persist = writes.then(async () => {
      const items = await read();
      const item = ready(items)[0];
      if (!item) return null;
      applyKanbanAction(item, parsed.data);
      item.version = (item.version ?? 0) + 1;
      await atomicWriteJsonAsync(file, items, { mode: 0o600 });
      return project(item);
    });
    writes = persist.catch(() => undefined);
    const item = await persist;
    if (!item) res.status(409).json({ error: 'No ready items available.' });
    else res.json(item);
  });
  router.get('/items/:id', async (req, res) => {
    const item = (await read()).find(i => i.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    res.json(project(item));
  });
  router.post('/items/:id/actions', express.json({ limit: '1mb' }), async (req, res) => {
    const parsed = z.object({ expected_version: z.number().int().positive(), action: kanbanAction }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { expected_version, action } = parsed.data;
    const persist = writes.then(async () => {
      const items = await read();
      const record = items.find(i => i.id === req.params.id);
      if (!record) return null;
      if (record.version !== expected_version) throw new KanbanConflict('Kanban version conflict. Read the current item.');
      applyKanbanAction(record, action);
      record.version++;
      await atomicWriteJsonAsync(file, items, { mode: 0o600 });
      return record;
    });
    writes = persist.catch(() => undefined);
    try {
      const item = await persist;
      if (item) res.json(project(item)); else res.status(404).json({ error: 'Kanban item not found' });
    } catch (err) {
      if (!(err instanceof KanbanConflict)) throw err;
      res.status(409).json({ error: err.message });
    }
  });
  router.put('/items/:id', express.json({ limit: '1mb' }), async (req, res) => {
    const input = z.object({ expected_version: z.literal(0), item: itemSchema }).safeParse(req.body);
    if (!input.success || input.data.item.id !== req.params.id || !validStages(input.data.item.stage_budget?.stages ?? [])) {
      res.status(400).json({ error: input.success ? 'Invalid item identity, stage keys, usage or current stage' : input.error.issues[0]?.message }); return;
    }
    const { expected_version, item } = input.data;
    if (item.stage_budget === undefined) {
      item.stage_budget = { stages: [
        { key: 'design', label: 'Design', status: 'pending' },
        { key: 'implement', label: 'Implementation', status: 'pending' },
        { key: 'verify', label: 'Verification', status: 'pending' },
      ] };
      if (item.column === 'doing') item.stage_budget.stages![0]!.status = 'current';
      if (item.column === 'review' || item.column === 'done') {
        for (const stage of item.stage_budget.stages!) stage.status = 'done';
        item.stage_budget.current_stage = 'verify';
      }
    }
    const persist = writes.then(async () => {
      const items = await read();
      if (items.some(i => i.id === item.id)) return null;
      // Only persist workflow facts. Counts, current-stage readings and automatic
      // expansion are computed for each response, including after a restart.
      const next = { ...item, version: expected_version + 1, stage_budget: item.stage_budget && {
        stages: item.stage_budget.stages, current_stage: item.stage_budget.current_stage,
        backlog_hint: item.stage_budget.backlog_hint,
        refine_detail: item.stage_budget.refine_detail,
      } };
      items.push(next);
      await atomicWriteJsonAsync(file, items, { mode: 0o600 });
      return next;
    });
    writes = persist.catch(() => undefined);
    const next = await persist;
    if (!next) { res.status(409).json({ error: 'Kanban version conflict. Read the current item before updating.' }); return; }
    res.status(201).json(project(next));
  });
  return router;
}
