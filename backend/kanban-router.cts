import { kanbanDirectory } from './kanban-directory.cjs';
import { projectKanbanStages } from './kanban-projection.cjs';
import { applyKanbanAction, claimAction, kanbanAction, KanbanConflict } from './kanban-actions.cjs';
import express from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cardBadges, kanbanDetail, kanbanReplay, replayCard, type KanbanReplay, type KanbanStage } from '../shared/kanban.js';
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

// Older native rows recorded the operation in kind_label without separate activity fields.
function detailed(item: Item) {
  const detail = project(item);
  return { ...detail, timeline: detail.timeline?.map(event => {
    if (event.category) return event;
    const kind = event.kind_label || 'note';
    const source = kind === 'comment' ? 'comment' : ['claim', 'release', 'move'].includes(kind) ? 'event' : 'record';
    return { ...event, kind, source, category: source === 'comment' ? 'review' : source === 'event' ? 'system' : 'record' };
  }) };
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
  const storage = z.object({ items: storedSchema, replay: kanbanReplay });
  function historyCard(item: Item) { return replayCard.parse(project(item)); }

  async function readStore(): Promise<z.output<typeof storage>> {
    let raw;
    try { raw = await readFile(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { items: [], replay: { baseline: [], events: [] } }; throw err; }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return storage.parse(parsed);
    const items = storedSchema.parse(parsed);
    return { items, replay: { baseline: items.map(historyCard), events: [] } };
  }
  async function read() { return (await readStore()).items; }
  async function persistFrame(store: z.output<typeof storage>, item: Item, action: string, before?: ReturnType<typeof historyCard>, actor?: string) {
    const card = historyCard(item);
    const event: KanbanReplay['events'][number] = { id: item.id, at: new Date().toISOString(), action, actor };
    if (JSON.stringify(before) !== JSON.stringify(card)) event.card = card;
    const { events, baseline } = store.replay;
    events.push(event);
    if (events.length > 512) {
      const prior = events.shift()?.card;
      if (prior) {
        const index = baseline.findIndex(it => it.id === prior.id);
        if (index < 0) baseline.push(prior);
        else baseline[index] = prior;
      }
    }
    await atomicWriteJsonAsync(file, store, { mode: 0o600 });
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
  router.get('/replay', async (_req, res) => { res.json((await readStore()).replay); });
  router.get('/agents', async (req, res) => {
    const query = z.object({ id: z.string().min(1).optional(), after: z.string().optional() }).safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: 'Invalid agent directory query' }); return; }
    const result = kanbanDirectory(await read(), query.data.id, query.data.after);
    if (!result) res.status(404).json({ error: 'Kanban agent not found' });
    else res.json(result);
  });
  router.get('/ready', async (_req, res) => { res.json(ready(await read()).map(project)); });
  router.post('/claim', express.json({ limit: '16kb' }), async (req, res) => {
    const parsed = claimAction.safeParse(req.body);
    if (!parsed.success || parsed.data.role === 'reviewer') {
      res.status(400).json({ error: 'Claiming the next ready item requires a writer identity.' });
      return;
    }
    const persist = writes.then(async () => {
      const store = await readStore();
      const { items } = store;
      const item = ready(items)[0];
      if (!item) return null;
      const before = historyCard(item);
      applyKanbanAction(item, parsed.data);
      item.version = (item.version ?? 0) + 1;
      await persistFrame(store, item, parsed.data.op, before, parsed.data.actor);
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
    res.json(detailed(item));
  });
  router.post('/items/:id/actions', express.json({ limit: '1mb' }), async (req, res) => {
    const parsed = z.object({ expected_version: z.number().int().positive(), action: kanbanAction }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { expected_version, action } = parsed.data;
    const persist = writes.then(async () => {
      const store = await readStore();
      const { items } = store;
      const record = items.find(i => i.id === req.params.id);
      if (!record) return null;
      if (record.version !== expected_version) throw new KanbanConflict('Kanban version conflict. Read the current item.');
      const before = historyCard(record);
      applyKanbanAction(record, action);
      record.version++;
      await persistFrame(store, record, action.op, before, action.actor);
      return record;
    });
    writes = persist.catch(() => undefined);
    try {
      const item = await persist;
      if (item) res.json(detailed(item)); else res.status(404).json({ error: 'Kanban item not found' });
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
      const store = await readStore();
      const { items } = store;
      if (items.some(i => i.id === item.id)) return null;
      // Only persist workflow facts. Counts, current-stage readings and automatic
      // expansion are computed for each response, including after a restart.
      const next = { ...item, version: expected_version + 1, stage_budget: item.stage_budget && {
        stages: item.stage_budget.stages, current_stage: item.stage_budget.current_stage,
        backlog_hint: item.stage_budget.backlog_hint,
        refine_detail: item.stage_budget.refine_detail,
      } };
      items.push(next);
      await persistFrame(store, next, 'created');
      return next;
    });
    writes = persist.catch(() => undefined);
    const next = await persist;
    if (!next) { res.status(409).json({ error: 'Kanban version conflict. Read the current item before updating.' }); return; }
    res.status(201).json(project(next));
  });
  return router;
}
