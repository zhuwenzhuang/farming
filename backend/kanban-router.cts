import { GuideError } from './kanban-guides.cjs';
import type { BoardWorkflow } from './kanban-workflow.cjs';
import { kanbanDirectory } from './kanban-directory.cjs';
import { projectKanbanStages } from './kanban-projection.cjs';
import { acceptsDocument, applyKanbanAction, claimAction, hasApprovedReview, kanbanAction, kanbanFilters, recordRequest, KanbanConflict } from './kanban-actions.cjs';
import express from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cardBadges, kanbanDetail, kanbanDocumentKey, kanbanReplay, replayCard, type KanbanParticipant, type KanbanReplay, type KanbanStage } from '../shared/kanban.js';
import { atomicWriteJsonAsync } from './atomic-json-store.cjs';
import { replayWindow } from '../shared/kanban-replay-window.js';
import { KanbanViewerPreferences, KanbanPreferenceConflict, kanbanViewerPreferenceUpdate } from './kanban-viewer-preferences.cjs';
import type { AuthAccessMode } from './auth.cjs';
import type { KanbanMutationEvent } from '../shared/telemetry.js';

const lanes = { backlog: 'Backlog', doing: 'Doing', review: 'Review', done: 'Done' } as const satisfies Record<z.infer<typeof lane>, string>;
const lane = z.enum(['backlog', 'doing', 'review', 'done']);
const itemSchema = kanbanDetail.omit({ harness_error: true }).extend({ column: lane, badges: cardBadges, id: z.string().regex(/^[\w-]{1,128}$/),
  title: z.string().trim().min(1).max(240) }).strict();
type Item = z.output<typeof itemSchema>;
const storedSchema = z.array(itemSchema.extend({ version: z.number().int().positive() }));

// The workflow supplies each stage's decision. Farming projects that evidence once for every reader.
function project(item: Item) {
  const facts = item.stage_budget?.stages;
  const budget = facts?.length ? projectKanbanStages(facts, item.column, item.stage_budget?.current_stage) : null;
  const participant_ids = [...new Set([...(item.active_agents || []), ...(item.historical_agents || [])].map(agent => agent.agent_id)
    .concat((item.records || []).map(record => record.agent_id), (item.timeline || []).map(event => event.agent_id || event.author || '')))].filter(id => id && id !== 'user');
  return { ...item, participant_ids, column_label: lanes[item.column], stage_label: budget?.current_label ?? item.stage_label,
    stage_index: budget?.current_index ?? item.stage_index, stage_budget: budget && { ...item.stage_budget, ...budget } };
}

// Older native rows recorded the operation in kind_label without separate activity fields.
function detailed(item: Item, items: Item[] = []) {
  const detail = project(item);
  const through = Number(detail.current_summary?.through?.replace(/^record-/, '')) || 0;
  const records = (detail.records || []).map(record => ({
    uid: record.record_id, author: record.agent_id, agent_id: record.agent_id, source: 'record',
    category: record.kind === 'review' ? 'review' : 'record', kind: record.kind, kind_label: record.kind,
    body_md: record.body_md, references: record.references, created_at: record.created_at,
    is_unsummarized: Number(record.record_id.replace(/^record-/, '')) > through,
  }));
  const timeline = (detail.timeline || []).map(event => {
    if (event.category) return event;
    const kind = event.kind_label || 'note';
    const source = kind === 'comment' ? 'comment' : ['claim', 'release', 'move'].includes(kind) ? 'event' : 'record';
    return { ...event, kind, source, ...(kind === 'review' && { agent_id: event.agent_id || event.author }),
      category: source === 'comment' || kind === 'review' ? 'review' : source === 'event' ? 'system' : 'record' };
  });
  return { ...detail, is_blocked: blocked(item, items),
    incoming_relations: items.flatMap(source => (source.relations || []).filter(link => link.target === item.id).map(link => ({ ...link, source: source.id }))),
    timeline: [...timeline, ...records].sort((first, second) => (second.created_at || '').localeCompare(first.created_at || '')) };
}

function blocked(item: Item, items: Item[]) {
  return !!item.is_blocked || !!item.relations?.some(link => link.rel === 'blocked_by' && items.find(target => target.id === link.target)?.column !== 'done')
    || items.some(child => child.column !== 'done' && child.relations?.some(link => link.rel === 'subtask_of' && link.target === item.id));
}

function select(items: Item[], filters: z.output<typeof kanbanFilters>, all: Item[]) {
  const query = filters.q?.toLowerCase();
  return items.filter(item =>
    (filters.include_archived === 'true' || !item.archived)
    && (!filters.issue_type || item.issue_type === filters.issue_type)
    && (!filters.domain || item.domain === filters.domain)
    && (!filters.column || item.column === filters.column)
    && (!filters.stage || project(item).stage_budget?.current_stage === filters.stage)
    && (!filters.priority || item.priority === filters.priority)
    && (!filters.outcome || item.outcome === filters.outcome)
    && (!filters.tag || item.tags?.includes(filters.tag))
    && (!filters.agent || project(item).participant_ids.includes(filters.agent))
    && (!filters.assignee || item.assignee === filters.assignee)
    && (!query || [item.id, item.title, item.summary, item.assignee, item.domain, ...(item.tags || [])].some(text => text?.toLowerCase().includes(query))))
    .slice(0, filters.limit || 500)
    .map(item => ({ ...project(item), is_blocked: blocked(item, all) }));
}

function validStages(stages: KanbanStage[]) {
  const unique = (keys: string[]) => keys.every(key => key.length > 0) && new Set(keys).size === keys.length;
  return unique(stages.map(s => s.key)) && stages.filter(s => s.status === 'current').length <= 1
    && stages.every(s => unique((s.substeps ?? []).map(step => step.key))
      && [s.turns, s.tokens, s.budget_turns].every(n => n == null || Number.isSafeInteger(n) && n >= 0)
      && (s.progress == null || s.progress >= 0 && s.progress <= 100));
}

export interface ArchivedParticipant {
  id: string; providerSessionId: string; project: string;
}

export interface KanbanRuntimeAgent {
  display_name?: string; bee_color?: number; provider?: string; model?: string; provider_session_id?: string; worktree?: string;
  mode: 'working' | 'resting'; alive: boolean;
}

export function createKanbanRouter(configDir: string, resolveAgent?: (agentId: string) => KanbanRuntimeAgent | null | undefined,
  viewerScope: (request: express.Request) => string = () => 'owner',
  onMutation?: (action: KanbanMutationEvent, source: 'web' | 'api') => void, workflow?: BoardWorkflow) {
  const router = express.Router();
  function matchesActor(req: express.Request, res: express.Response, actor: string) {
    const session = req.get('X-Farming-Agent-Id');
    if (!session || session === actor && actor !== 'user') return true;
    res.status(403).json({ error: 'Action must use the current Farming Agent identity' });
    return false;
  }
  function committed(req: express.Request, action: KanbanMutationEvent) {
    if ((req as express.Request & { authAccessMode?: AuthAccessMode }).authAccessMode === 'read-only') return;
    onMutation?.(action, req.get('X-Farming-Kanban-Client') === 'web' ? 'web' : 'api');
  }
  const file = path.join(configDir, 'kanban', 'items.json');
  const preferences = new KanbanViewerPreferences(configDir);
  let writes: Promise<unknown> = Promise.resolve();
  const storage = z.object({ items: storedSchema, replay: kanbanReplay, record_sequence: z.number().int().nonnegative().default(0) });
  function historyCard(item: Item) { return replayCard.parse(project(item)); }

  async function readStore(): Promise<z.output<typeof storage>> {
    let raw;
    try { raw = await readFile(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { items: [], replay: { baseline: [], events: [] }, record_sequence: 0 }; throw err; }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return storage.parse(parsed);
    const items = storedSchema.parse(parsed);
    return { items, replay: { baseline: items.map(historyCard), events: [] }, record_sequence: 0 };
  }
  function present(items: Item[]) {
    const identities = new Map<string, KanbanRuntimeAgent | null | undefined>();
    return items.map(item => ({ ...item, active_agents: item.active_agents?.map(agent => {
      if (!identities.has(agent.agent_id)) identities.set(agent.agent_id, resolveAgent?.(agent.agent_id));
      const runtime = identities.get(agent.agent_id);
      if (runtime) return { ...agent, ...runtime, mode: runtime.alive ? runtime.mode : 'resting', presence_source: 'runtime' as const };
      if (agent.presence_source === 'runtime') return { ...agent, mode: 'resting', alive: false };
      return { ...agent, presence_source: 'reported' as const };
    }) }));
  }
  function participant(agentId: string): KanbanParticipant {
    const runtime = resolveAgent?.(agentId);
    return runtime ? { ...runtime, agent_id: agentId, mode: runtime.alive ? runtime.mode : 'resting', presence_source: 'runtime' }
      : { agent_id: agentId, mode: 'working', presence_source: 'reported' };
  }
  async function read() { return present((await readStore()).items); }
  async function presentFor(request: express.Request, items: Item[]) {
    const reader = await preferences.read(viewerScope(request));
    return present(items).map(item => ({ ...item, muted: reader[item.id]?.muted ?? item.muted ?? false }));
  }
  async function readFor(request: express.Request) { return presentFor(request, (await readStore()).items); }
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
    if (!await atomicWriteJsonAsync(file, store, { mode: 0o600 })) throw new Error('Kanban write was not confirmed');
  }
  const ready = (items: Item[]) => items.filter(item =>
    item.column === 'backlog' && !item.archived && !item.muted && !blocked(item, items) && !item.active_agents?.length);
  function revision(item: Item, author: string, reason?: string) {
    item.revisions = [...(item.revisions || []), {
      version: item.version!, author, reason, created_at: new Date().toISOString(), title: item.title,
      summary: item.summary, priority: item.priority, assignee: item.assignee, tags: item.tags,
      column: item.column, outcome: item.outcome, archived: item.archived, pinned: item.pinned,
      muted: item.muted, is_blocked: item.is_blocked, impact_metric: item.impact_metric, branch: item.branch, flag: item.flag,
    }];
  }
  const setNoStoreHeader: express.RequestHandler = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
  router.use(setNoStoreHeader);
  router.get('/viewer', (req, res) => {
    const readOnly = (req as express.Request & { authAccessMode?: AuthAccessMode }).authAccessMode === 'read-only';
    res.json({ assignee: readOnly ? 'reader-' + viewerScope(req) : 'user', read_only: readOnly });
  });
  router.get('/board', async (req, res) => {
    const filters = kanbanFilters.safeParse(req.query);
    if (!filters.success) { res.status(400).json({ error: filters.error.issues[0]?.message }); return; }
    const all = await readFor(req);
    // The board includes all cards by default. Dependencies still span the entire board when filtered.
    const items = select(all, { include_archived: 'true', limit: all.length, ...filters.data }, all);
    res.json({ columns: Object.entries(lanes).map(([key, label]) => ({
      key, label, items: items.filter(item => item.column === key)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (a.pinned && b.pinned ? (b.pinned_at || '').localeCompare(a.pinned_at || '') : 0))
        .map(({ docs, timeline, context_md, review_md, human_constraints, historical_agents, current_summary, external_links,
          records, summaries, revisions, document_revisions, incoming_relations, ...card }) => card),
    })) });
  });
  router.get('/preferences/:id', async (req, res) => {
    const item = (await readStore()).items.find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    const current = (await preferences.read(viewerScope(req)))[item.id];
    res.json(current ?? { muted: item.muted ?? false, version: 0 });
  });
  router.put('/preferences/:id', express.json({ limit: '16kb' }), async (req, res) => {
    const input = kanbanViewerPreferenceUpdate.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message }); return; }
    const item = (await readStore()).items.find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    try { res.json(await preferences.set(viewerScope(req), item.id, input.data)); }
    catch (error) {
      if (!(error instanceof KanbanPreferenceConflict)) throw error;
      res.status(409).json({ error: error.message });
    }
  });
  const recordingFile = path.join(configDir, 'kanban', 'replay-window.json');
  async function readRecording() {
    try { return replayWindow.parse(JSON.parse(await readFile(recordingFile, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  router.get('/replay', async (_req, res) => {
    const [store, recording] = await Promise.all([readStore(), readRecording()]);
    res.json({ ...store.replay, recording });
  });
  router.put('/replay/import', express.json({ limit: '16mb' }), async (req, res) => {
    const input = replayWindow.safeParse(req.body);
    if (!input.success) { res.status(400).json({ error: input.error.issues[0]?.message }); return; }
    const write = writes.then(async () => {
      const known = await readRecording();
      if (known) return JSON.stringify(known) === JSON.stringify(input.data) ? 200 : 409;
      await atomicWriteJsonAsync(recordingFile, input.data, { mode: 0o600 });
      return 201;
    });
    writes = write.catch(() => undefined);
    const status = await write;
    res.status(status).json(status === 409 ? { error: 'The Config already contains a different imported recording.' }
      : { window: input.data.window, events: input.data.events.length, cards: input.data.initial_items.length });
  });
  router.get('/agents', async (req, res) => {
    const query = z.object({
      id: z.string().min(1).optional(),
      after: z.string().optional(),
      status: z.string().optional(),
      q: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }).safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: 'Invalid agent directory query' }); return; }
    const result = kanbanDirectory(await read(), query.data.id, {
      after: query.data.after,
      status: query.data.status,
      q: query.data.q,
      limit: query.data.limit,
      offset: query.data.offset,
    });
    if (!result) res.status(404).json({ error: 'Kanban agent not found' });
    else res.json(result);
  });
  router.get('/items', async (req, res) => {
    const filters = kanbanFilters.safeParse(req.query);
    if (!filters.success) { res.status(400).json({ error: filters.error.issues[0]?.message }); return; }
    const items = await readFor(req);
    res.json({ items: select(items, filters.data, items), next_after: null });
  });
  router.get('/ready', async (req, res) => {
    const filters = kanbanFilters.safeParse(req.query);
    if (!filters.success) { res.status(400).json({ error: filters.error.issues[0]?.message }); return; }
    const items = await read();
    res.json(select(ready(items), filters.data, items));
  });
  router.post('/claim', express.json({ limit: '16kb' }), async (req, res) => {
    const parsed = claimAction.safeParse(req.body);
    if (!parsed.success || parsed.data.role === 'reviewer') {
      res.status(400).json({ error: 'Claiming the next ready item requires a writer identity.' });
      return;
    }
    if (!matchesActor(req, res, parsed.data.actor)) return;
    const persist = writes.then(async () => {
      const store = await readStore();
      const { items } = store;
      const candidate = select(ready(items).filter(item => !hasApprovedReview(item, parsed.data.actor)), parsed.data.filters || {}, items)[0];
      const item = candidate && items.find(record => record.id === candidate.id);
      if (!item) return null;
      const before = historyCard(item);
      applyKanbanAction(item, parsed.data, { participant: participant(parsed.data.actor) });
      item.version = (item.version ?? 0) + 1;
      revision(item, parsed.data.actor);
      const instructions = await workflow?.instructions(item, 'claim');
      await persistFrame(store, item, parsed.data.op, before, parsed.data.actor);
      committed(req, 'claimed');
      const presented = await presentFor(req, items);
      return { ...detailed(presented.find(record => record.id === item.id)!, presented), ...instructions };
    });
    writes = persist.catch(() => undefined);
    try {
      const item = await persist;
      if (!item) res.status(409).json({ error: 'No ready items available.' });
      else res.json(item);
    } catch (error) {
      if (!(error instanceof KanbanConflict)) throw error;
      res.status(409).json({ error: error.message });
    }
  });
  router.get('/items/:id', async (req, res) => {
    const items = await readFor(req);
    const item = items.find(i => i.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    const actor = req.get('X-Farming-Agent-Id');
    const reviewer = item.active_agents?.find(a => a.agent_id === actor && a.role === 'reviewer');
    const focus = typeof req.query.focus === 'string' && req.query.focus || reviewer?.focus;
    const active = item.stage_budget?.stages?.find(s => s.status === 'current');
    const trigger = focus && active?.substeps?.some(t => t.key === focus) ? focus : reviewer ? 'reviewer' : 'stage';
    if (workflow && req.query.focus !== undefined && (!focus || focus !== trigger)) {
      res.status(400).json({ error: 'Select a substep from the current stage.' }); return;
    }
    const incremental = req.query.incremental !== undefined;
    if (incremental && (req.query.incremental !== 'true' || !workflow || !req.query.focus || !active?.workflow?.reviews.includes(trigger))) {
      res.status(400).json({ error: 'Select a review slot with focus for incremental review' }); return;
    }
    const detail = detailed(item, items);
    let instructions;
    try {
      instructions = await workflow?.instructions(item, trigger, reviewer ? 'reviewer' : focus ? 'substep' : undefined, incremental);
    } catch (error) {
      if (incremental) throw error;
      // A live guide can disappear while an older workflow is still in flight.
      // Preserve access to the stored revision, release and evidence history.
      const message = error instanceof GuideError ? error.message : 'Check the current Harness files and permissions.';
      instructions = { harness_error: message };
    }
    res.json({ ...detail, ...instructions });
  });
  router.get('/items/:id/records', async (req, res) => {
    const query = z.object({ after: z.string().regex(/^record-[1-9][0-9]*$/).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100), kind: z.enum(['note', 'evidence', 'correction', 'review']).optional() }).strict().safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: query.error.issues[0]?.message }); return; }
    const item = (await read()).find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    const records = item.records || [];
    const after = query.data.after;
    if (after && !records.some(record => record.record_id === after)) {
      res.status(400).json({ error: 'The record cursor does not belong to this item' }); return;
    }
    const matching = records.filter(record => (!after || Number(record.record_id.slice(7)) > Number(after.slice(7)))
      && (!query.data.kind || record.kind === query.data.kind));
    const page = matching.slice(0, query.data.limit);
    res.json({ records: page, next_after: matching.length > page.length ? page.at(-1)?.record_id : null, timeline: item.timeline || [] });
  });
  router.post('/items/:id/records', express.json({ limit: '1mb' }), async (req, res) => {
    const parsed = recordRequest.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const input = parsed.data;
    if (!matchesActor(req, res, input.actor)) return;
    const references = [...new Set(input.references)].sort();
    const persist = writes.then(async () => {
      const store = await readStore();
      if (input.idempotency_key) {
        const prior = store.items.flatMap(item => item.records || []).find(record => record.agent_id === input.actor && record.idempotency_key === input.idempotency_key);
        if (prior) {
          if (prior.item_id !== req.params.id || prior.body_md !== input.body || prior.kind !== input.kind
            || JSON.stringify(prior.references) !== JSON.stringify(references)
            || (prior.turns || 0) !== (input.turns || 0) || (prior.tokens || 0) !== (input.tokens || 0))
            throw new KanbanConflict('The idempotency key already identifies different record content');
          return prior;
        }
      }
      const item = store.items.find(card => card.id === req.params.id);
      if (!item) return null;
      if (input.expected_version !== undefined && item.version !== input.expected_version)
        throw new KanbanConflict('Kanban version conflict. Read the current item.');
      const before = historyCard(item);
      const recordId = 'record-' + (store.record_sequence + 1);
      const action = kanbanAction.parse({ op: 'append', actor: input.actor, body: input.body, references, kind: input.kind, turns: input.turns, tokens: input.tokens });
      applyKanbanAction(item, action, { items: store.items, recordId, version: item.version! + 1, idempotencyKey: input.idempotency_key });
      item.version!++;
      store.record_sequence++;
      revision(item, input.actor);
      await persistFrame(store, item, 'append', before, input.actor);
      return item.records!.at(-1)!;
    });
    writes = persist.catch(() => undefined);
    try {
      const record = await persist;
      if (!record) res.status(404).json({ error: 'Kanban item not found' }); else res.json(record);
    } catch (error) {
      if (!(error instanceof KanbanConflict)) throw error;
      res.status(409).json({ error: error.message });
    }
  });
  router.get('/items/:id/revisions', async (req, res) => {
    const item = (await read()).find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    res.json({ item_id: item.id, revisions: item.revisions || [] });
  });
  router.get('/items/:id/docs/:type', async (req, res) => {
    const type = kanbanDocumentKey.safeParse(req.params.type);
    const query = z.object({ version: z.coerce.number().int().positive().optional() }).strict().safeParse(req.query);
    if (!type.success || !query.success) { res.status(400).json({ error: 'Invalid document type or revision' }); return; }
    const item = (await read()).find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    if (!acceptsDocument(item, type.data)) { res.status(400).json({ error: 'Unknown document for this Issue' }); return; }
    const current = item.docs?.[type.data];
    const history = item.document_revisions?.[type.data] || (current ? [{ ...current, version: current.version || 1 }] : []);
    const revisions = history.filter(document => !query.data.version || document.version === query.data.version);
    if (query.data.version && !revisions.length) { res.status(404).json({ error: 'Document revision not found' }); return; }
    res.json({ item_id: item.id, type: type.data, current_version: current?.version || 0, revisions });
  });
  router.get('/items/:id/summaries', async (req, res) => {
    const query = z.object({ version: z.coerce.number().int().positive().optional() }).strict().safeParse(req.query);
    if (!query.success) { res.status(400).json({ error: 'Invalid summary revision' }); return; }
    const item = (await read()).find(card => card.id === req.params.id);
    if (!item) { res.status(404).json({ error: 'Kanban item not found' }); return; }
    const revisions = (item.summaries || []).filter(summary => !query.data.version || summary.version === query.data.version);
    if (query.data.version && !revisions.length) { res.status(404).json({ error: 'Summary revision not found' }); return; }
    res.json({ item_id: item.id, current_version: item.current_summary?.version || 0, revisions });
  });
  router.post('/items/:id/actions', express.json({ limit: '1mb' }), async (req, res) => {
    const parsed = z.object({ expected_version: z.number().int().positive(), action: kanbanAction }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
    const { expected_version, action } = parsed.data;
    if (!matchesActor(req, res, action.actor)) return;
    const persist = writes.then(async () => {
      const store = await readStore();
      const { items } = store;
      const record = items.find(i => i.id === req.params.id);
      if (!record) return null;
      if (record.version !== expected_version) throw new KanbanConflict('Kanban version conflict. Read the current item.');
      const before = historyCard(record);
      const advances = ['claim', 'stage', 'substep', 'submit', 'review', 'check'].includes(action.op)
        || action.op === 'doc' && record.stage_budget?.stages?.some(s => s.substeps?.some(t => t.document === action.type));
      if (workflow && record.archived && (advances || action.op === 'move' || action.op === 'close'))
        throw new KanbanConflict('Reopen the archived item before advancing');
      if ((advances
        || action.op === 'close' && action.outcome === 'resolved'
        || action.op === 'reopen' && action.column !== 'backlog'
        || action.op === 'move' && action.column !== 'backlog') && blocked(record, items))
        throw new KanbanConflict('The item is blocked by an unresolved dependency');
      const oldStage = record.stage_budget?.stages?.find(s => s.status === 'current');
      if (workflow && (action.op === 'stage' || action.op === 'move' && action.column === 'review'))
        await workflow.instructions(record, 'stage');
      const report = action.op === 'check' && workflow ? await workflow.validation(record, action.slot, action.ref) : undefined;
      if (report && action.op === 'check' && (action.verdict || action.reason))
        throw new KanbanConflict('This check reads a project validation report. Omit the manual verdict and reason.');
      applyKanbanAction(record, action, { items, report, recordId: 'record-' + (store.record_sequence + 1), version: record.version! + 1,
        ...(action.op === 'claim' ? { participant: participant(action.actor) } : {}) });
      record.version++;
      if (action.op === 'append') store.record_sequence++;
      revision(record, action.actor, 'reason' in action ? action.reason : undefined);
      const active = record.stage_budget?.stages?.find(s => s.status === 'current');
      let trigger: string = action.op;
      let fallback: string | undefined;
      if (action.op === 'claim' && action.role === 'reviewer') {
        fallback = 'reviewer';
        trigger = action.focus && active?.workflow?.reviews.includes(action.focus) ? action.focus : fallback;
      } else if (action.op === 'stage' && oldStage?.status === 'pending') {
        trigger = 'redesign';
        fallback = 'stage';
      } else if (action.op === 'substep') {
        trigger = action.step;
        fallback = 'substep';
      } else if (action.op === 'doc') {
        trigger = active?.substeps?.find(s => s.document === action.type)?.key || 'doc';
        fallback = 'doc';
      } else if (action.op === 'review' || action.op === 'check') {
        fallback = action.op;
        trigger = (report?.status || action.verdict) === 'pass' ? action.slot : 'repair';
      }
      const needsGuide = ['claim', 'stage', 'substep', 'review', 'check', 'submit', 'doc'].includes(action.op)
        || (action.op === 'move' || action.op === 'reopen') && action.column === 'doing';
      const instructions = needsGuide ? await workflow?.instructions(record, trigger, fallback,
        action.op === 'claim' && action.incremental) : undefined;
      await persistFrame(store, record, action.op, before, action.actor);
      switch (action.op) {
        case 'claim': committed(req, 'claimed'); break;
        case 'stage': committed(req, 'stage_changed'); break;
        case 'reopen': committed(req, 'reopened'); break;
        case 'close': committed(req, action.outcome === 'resolved' ? 'completed' : 'closed'); break;
        case 'move':
          if (record.column !== before.column) committed(req, record.column === 'done' ? 'completed' : 'moved');
          break;
      }
      const presented = await presentFor(req, items);
      return { ...detailed(presented.find(item => item.id === record.id)!, presented), ...instructions };
    });
    writes = persist.catch(() => undefined);
    try {
      const item = await persist;
      if (item) res.json(item); else res.status(404).json({ error: 'Kanban item not found' });
    } catch (err) {
      if (!(err instanceof KanbanConflict)) throw err;
      res.status(409).json({ error: err.message });
    }
  });
  router.put('/items/:id', express.json({ limit: '1mb' }), async (req, res) => {
    const input = z.object({ expected_version: z.literal(0), item: itemSchema.omit({ records: true, summaries: true, issue_type: true, issue_type_name: true,
      revisions: true, document_revisions: true, incoming_relations: true, current_summary: true }).strict() }).safeParse(req.body);
    if (!input.success || input.data.item.id !== req.params.id || !validStages(input.data.item.stage_budget?.stages ?? [])) {
      res.status(400).json({ error: input.success ? 'Invalid item identity, stage keys, usage or current stage' : input.error.issues[0]?.message }); return;
    }
    const { expected_version, item } = input.data;
    const initialRelations = [...(item.relations || [])];
    if (item.parent_id && !initialRelations.some(link => link.rel === 'subtask_of' && link.target === item.parent_id))
      initialRelations.push({ rel: 'subtask_of', target: item.parent_id });
    const initialActions = [...initialRelations.map(link => ({ op: 'link', actor: 'user', rel: link.rel, target: link.target, note: link.note ?? undefined })),
      ...(item.external_links || []).map(link => ({ op: 'link', actor: 'user', kind: link.kind, ref: link.ref || link.url, url: link.url }))];
    const actions = z.array(kanbanAction).safeParse(initialActions);
    const constraints = z.array(z.object({ author: z.string().optional(), body_md: z.string().trim().min(1).max(100000) }))
      .safeParse(item.human_constraints || []);
    if (!actions.success || !constraints.success) { res.status(400).json({ error: 'Invalid initial relation, artifact or constraint' }); return; }
    if (workflow) {
      if (item.column !== 'backlog' || item.stage_budget !== undefined || item.active_agents || item.historical_agents ||
        item.timeline || item.outcome || item.docs) {
        res.status(400).json({ error: 'Create a Backlog item without workflow or history. The board supplies these.' }); return;
      }
      Object.assign(item, await workflow.forIssue(item.id));
    } else if (Object.keys(item.docs || {}).some(key => !acceptsDocument(item, key))) {
      res.status(400).json({ error: 'Custom documents require a bound workflow' }); return;
    } else if (item.stage_budget?.stages?.some(s => s.workflow)) {
      res.status(400).json({ error: 'Managed stages require a bound board' }); return;
    } else if (item.stage_budget === undefined) {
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
      const next = { ...item, relations: undefined, parent_id: null, external_links: undefined,
        human_constraints: constraints.data.map(constraint => ({ author: 'user', body_md: constraint.body_md })),
        version: expected_version + 1, stage_budget: item.stage_budget && {
        stages: item.stage_budget.stages, current_stage: item.stage_budget.current_stage,
        backlog_hint: item.stage_budget.backlog_hint,
        refine_detail: item.stage_budget.refine_detail,
      } };
      for (const action of actions.data) applyKanbanAction(next, action, { items: [...items, next] });
      items.push(next);
      revision(next, 'user', 'Created');
      await persistFrame(store, next, 'created', undefined, 'user');
      committed(req, 'created');
      const presented = await presentFor(req, items);
      return detailed(presented.find(record => record.id === next.id)!, presented);
    });
    writes = persist.catch(() => undefined);
    try {
      const next = await persist;
      if (!next) { res.status(409).json({ error: 'Kanban version conflict. Read the current item before updating.' }); return; }
      res.status(201).json(next);
    } catch (error) {
      if (!(error instanceof KanbanConflict)) throw error;
      res.status(409).json({ error: error.message });
    }
  });
  // Acceptance retires the exact participant, not its card. Preserve the
  // review stage and evidence for the parent, using the regular writer queue.
  function releaseClaims(child: ArchivedParticipant) {
    const pending = writes.then(async () => {
      const store = await readStore();
      for (const item of store.items) {
        const claim = item.active_agents?.find(agent => agent.agent_id === child.id);
        if (!claim || claim.presence_source !== 'runtime' || claim.provider_session_id !== child.providerSessionId) continue;
        const before = historyCard(item);
        applyKanbanAction(item, { op: 'release', actor: child.id });
        item.version++;
        revision(item, child.id, 'Delegated work accepted');
        await persistFrame(store, item, 'release', before, child.id);
      }
    });
    writes = pending.catch(() => undefined);
    return pending;
  }
  return Object.assign(router, { releaseClaims });
}
