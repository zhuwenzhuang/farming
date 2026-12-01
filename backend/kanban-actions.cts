import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type KanbanDetail, type KanbanParticipant } from '../shared/kanban.js';

const text = z.string().trim().min(1);
const usage = { turns: z.number().int().nonnegative().optional(), tokens: z.number().int().nonnegative().optional() };
const outcome = z.enum(['resolved', 'disproved', 'deferred', 'duplicate', 'cancelled']);
const relation = z.enum(['blocked_by', 'subtask_of', 'related', 'discovered_from', 'duplicates']);
const body = z.string().trim().min(1).max(100000);
const artifactUrl = z.string().url().max(2000).refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}, 'Artifact URLs must use HTTP(S) without embedded credentials');
export const recordRequest = z.object({
  actor: text, body, kind: z.enum(['note', 'evidence', 'correction', 'review']).default('note'),
  references: z.array(text).max(50).default([]), idempotency_key: text.max(200).optional(),
  expected_version: z.number().int().positive().optional(), ...usage,
}).strict();
export const kanbanFilters = z.object({
  domain: text.optional(), column: z.enum(['backlog', 'doing', 'review', 'done']).optional(),
  stage: text.optional(), priority: z.enum(['high', 'medium', 'low']).optional(), outcome: outcome.optional(),
  tag: text.optional(), agent: text.optional(), assignee: text.optional(), q: text.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  include_archived: z.enum(['true', 'false']).optional(),
}).strict();
const metadata = z.object({
  title: text.max(240).optional(), summary: z.string().max(100000).optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(), assignee: z.string().max(240).nullable().optional(),
  domain: text.max(64).optional(), tags: z.array(text.max(64)).max(100).optional(),
  impact_metric: z.string().max(1000).optional(), is_blocked: z.boolean().optional(), archived: z.boolean().optional(),
  pinned: z.boolean().optional(), branch: z.string().max(500).optional(), flag: z.string().max(500).optional(),
}).strict().refine(patch => Object.keys(patch).length > 0, 'Supply at least one metadata field');
export const claimAction = z.object({
  op: z.literal('claim'), actor: text, focus: text.optional(),
  role: z.enum(['author', 'reviewer', 'refine']).default('author'),
  filters: kanbanFilters.optional(),
});
export const kanbanAction = z.discriminatedUnion('op', [
  claimAction,
  z.object({ op: z.literal('release'), actor: text }),
  z.object({ op: z.literal('stage'), actor: text, stage: text, reason: text, ...usage }),
  z.object({ op: z.literal('substep'), actor: text, stage: text, step: text,
    status: z.enum(['pending', 'current', 'done', 'gap', 'na']), reason: text }),
  z.object({ op: z.literal('append'), actor: text, body, kind: z.enum(['note', 'evidence', 'correction', 'review']).default('note'),
    references: z.array(text).max(50).default([]), ...usage }),
  z.object({ op: z.literal('comment'), actor: text, body, kind: z.enum(['comment', 'review', 'human_constraint']).optional() }),
  z.object({ op: z.literal('doc'), actor: text, type: z.enum(['design', 'walkthrough', 'test_report']), body }),
  z.object({ op: z.literal('update'), actor: text, patch: metadata, reason: text }),
  z.object({ op: z.literal('summarize'), actor: text, body, through: text }),
  z.object({ op: z.literal('link'), actor: text, rel: relation.optional(), target: text.optional(), note: z.string().max(1000).optional(),
    kind: text.max(100).optional(), ref: text.max(500).optional(), url: artifactUrl.optional() }),
  z.object({ op: z.literal('unlink'), actor: text, rel: relation.optional(), target: text.optional(), ref: text.max(500).optional() }),
  z.object({ op: z.literal('close'), actor: text, outcome, reason: text, duplicate_of: text.optional() }),
  z.object({ op: z.literal('reopen'), actor: text, reason: text, column: z.enum(['backlog', 'doing', 'review']).default('backlog') }),
  z.object({ op: z.literal('move'), actor: text, column: z.enum(['backlog', 'doing', 'review', 'done']), reason: text }),
]);
export class KanbanConflict extends Error {}

export function applyKanbanAction<T extends KanbanDetail>(item: T, action: z.output<typeof kanbanAction>, context: {
  items?: KanbanDetail[]; recordId?: string; version?: number; idempotencyKey?: string;
  participant?: KanbanParticipant;
} = {}) {
  // Called on a fresh record, inside the same serialized write as the version check.
  const agents = item.active_agents ?? [];
  const writer = agents.find(a => a.role !== 'reviewer');
  const actor = action.actor;
  const stages = item.stage_budget?.stages ?? [];
  const current = stages.find(s => s.status === 'current');
  const participant = agents.find(a => a.agent_id === actor);
  const reviewing = action.op === 'claim' && action.role === 'reviewer';
  const humanSupervision = actor === 'user' && ['doc', 'stage', 'substep', 'move', 'close', 'reopen'].includes(action.op);
  const reviewContribution = action.op === 'append' && action.kind === 'review' && participant?.role === 'reviewer';
  if (!reviewing && !humanSupervision && !reviewContribution && writer && writer.agent_id !== actor
    && !['comment', 'release', 'update', 'link', 'unlink'].includes(action.op))
    throw new KanbanConflict('This item is claimed by another agent');
  if (!humanSupervision && participant?.role === 'reviewer' && ['doc', 'stage', 'substep', 'move', 'close', 'reopen', 'summarize'].includes(action.op))
    throw new KanbanConflict('Release the reviewer claim and claim a writer role before changing workflow or documents');
  if (action.op === 'append' && action.kind === 'review' && !reviewContribution)
    throw new KanbanConflict('Claim this item as a reviewer before appending review evidence');
  const createdAt = new Date().toISOString();
  const releaseAll = () => {
    item.historical_agents = [...(item.historical_agents || []).filter(agent => !agents.some(active => active.agent_id === agent.agent_id)), ...agents];
    item.active_agents = [];
  };
  const targetItem = (target: string) => {
    if (target === item.id) throw new KanbanConflict('A relation cannot target the same item');
    const found = context.items?.find(candidate => candidate.id === target);
    if (!found) throw new KanbanConflict('Relation target does not exist');
    return found;
  };
  const stepsDone = (stage: typeof stages[number]) =>
    (stage.substeps ?? []).every(step => step.status === 'done' || step.status === 'na');
  const requireCompletedStages = () => {
    if (stages.some(stage => stage.status !== 'done' || !stepsDone(stage)))
      throw new KanbanConflict('Resolve all required stages and substeps before closing or reopening in Review');
  };
  let entry: string = action.op;
  switch (action.op) {
    case 'claim':
      if (item.archived || item.column === 'done') throw new KanbanConflict('Reopen the item before claiming it');
      if (item.is_blocked) throw new KanbanConflict('The item is blocked');
      if (participant) throw new KanbanConflict('The agent already holds a claim on this item');
      item.active_agents = [...agents, { ...context.participant, agent_id: actor, role: action.role,
        mode: context.participant?.mode || 'working', focus: action.focus, updated_at: createdAt }];
      if (reviewing) { entry = action.focus || 'Reviewing'; break; }
      if (item.column === 'backlog') item.column = 'doing';
      if (item.column === 'doing' && stages.length && !current) {
        const nextStage = stages.find(s => s.status !== 'done') || stages[stages.length - 1]!;
        nextStage.status = 'current';
        item.stage_budget!.current_stage = nextStage.key;
      }
      entry = action.focus || 'Claimed';
      break;
    case 'release':
      if (!agents.some(a => a.agent_id === actor)) throw new KanbanConflict('The agent does not hold this claim');
      item.historical_agents = [...(item.historical_agents || []).filter(a => a.agent_id !== actor), participant!];
      item.active_agents = agents.filter(a => a.agent_id !== actor);
      break;
    case 'stage': {
      if (item.column !== 'doing') throw new KanbanConflict('Only a Doing item can advance a stage');
      const target = stages.find(s => s.key === action.stage);
      if (!target) throw new KanbanConflict('Unknown stage');
      const from = current ? stages.indexOf(current) : -1;
      if (stages.indexOf(target) !== from + 1 || (current && !stepsDone(current)))
        throw new KanbanConflict('Finish the current stage and its required substeps before advancing');
      if (current) {
        current.status = 'done';
        current.turns = (current.turns ?? 0) + (action.turns ?? 0);
        if (action.tokens != null) current.tokens = (current.tokens ?? 0) + action.tokens;
      }
      target.status = 'current';
      item.stage_budget!.current_stage = target.key;
      entry = target.label + ' · ' + action.reason;
      break;
    }
    case 'substep': {
      const stage = stages.find(s => s.key === action.stage);
      const step = stage?.substeps?.find(s => s.key === action.step);
      if (item.column !== 'doing' || !stage || !step || stage.status !== 'current') throw new KanbanConflict('Unknown substep or inactive stage');
      step.status = action.status;
      step.note = action.reason;
      entry = step.label + ' · ' + action.status + ' · ' + action.reason;
      break;
    }
    case 'doc': {
      const previous = item.docs?.[action.type];
      const history = item.document_revisions?.[action.type] || (previous ? [{ ...previous, version: previous.version || 1 }] : []);
      const document = { body_md: action.body, version: (previous ? previous.version || 1 : 0) + 1, author: actor, created_at: createdAt };
      item.document_revisions = { ...item.document_revisions, [action.type]: [...history, document] };
      item.docs = { ...item.docs, [action.type]: document };
      entry = action.type;
      break;
    }
    case 'append': {
      if ((action.turns || action.tokens) && !current) throw new KanbanConflict('Usage needs an active stage');
      if (!context.recordId || !context.version) throw new Error('Appending a record requires its serialized identity and version');
      const references = [...new Set(action.references)].sort();
      if (references.some(reference => !item.records?.some(record => record.record_id === reference)))
        throw new KanbanConflict('A referenced record does not exist on this item');
      if (current) {
        current.turns = (current.turns ?? 0) + (action.turns ?? 0);
        if (action.tokens != null) current.tokens = (current.tokens ?? 0) + action.tokens;
      }
      item.records = [...(item.records || []), {
        record_id: context.recordId, item_id: item.id, agent_id: actor, kind: action.kind,
        body_md: action.body, references, created_at: createdAt, version: context.version,
        ...(action.turns === undefined ? {} : { turns: action.turns }),
        ...(action.tokens === undefined ? {} : { tokens: action.tokens }),
        ...(context.idempotencyKey === undefined ? {} : { idempotency_key: context.idempotencyKey }),
      }];
      return item;
    }
    case 'comment':
      if (action.kind === 'human_constraint') item.human_constraints = [...(item.human_constraints || []), { author: actor, body_md: action.body }];
      entry = action.body;
      break;
    case 'update': {
      const patch = action.patch;
      if (patch.tags) patch.tags = [...new Set(patch.tags)];
      Object.assign(item, patch);
      if (patch.pinned !== undefined) item.pinned_at = patch.pinned ? createdAt : null;
      if (patch.archived) releaseAll();
      entry = action.reason;
      break;
    }
    case 'summarize': {
      if (!item.records?.length || item.records.at(-1)?.record_id !== action.through)
        throw new KanbanConflict('The summary must cover the latest record. Read the current records.');
      const previous = item.current_summary;
      const history = item.summaries || (previous ? [{ ...previous, version: previous.version || 1, through: previous.through || '' }] : []);
      const summary = { body_md: action.body, through: action.through, author: actor, agent_id: actor,
        created_at: createdAt, version: (previous ? previous.version || 1 : 0) + 1 };
      item.current_summary = summary;
      item.summaries = [summary, ...history];
      entry = 'Summary v' + summary.version + ' through ' + action.through;
      break;
    }
    case 'link': {
      if (action.rel || action.target) {
        if (!action.rel || !action.target || action.kind || action.ref || action.url) throw new KanbanConflict('Supply one relation or one artifact link');
        targetItem(action.target);
        if (item.relations?.some(link => link.rel === action.rel && link.target === action.target)) throw new KanbanConflict('This relation already exists');
        if (action.rel === 'subtask_of' && item.parent_id && item.parent_id !== action.target)
          throw new KanbanConflict('Unlink the current parent before assigning another parent');
        if (action.rel === 'blocked_by' || action.rel === 'subtask_of') {
          const edges = new Map<string, string[]>();
          const add = (source: string, target: string) => edges.set(source, [...(edges.get(source) || []), target]);
          for (const card of context.items || []) {
            for (const link of card.relations || []) {
              if (link.rel === 'blocked_by') add(card.id, link.target);
              if (link.rel === 'subtask_of') add(link.target, card.id);
            }
          }
          const source = action.rel === 'blocked_by' ? item.id : action.target;
          const target = action.rel === 'blocked_by' ? action.target : item.id;
          const pending = [target];
          const seen = new Set<string>();
          while (pending.length) {
            const candidate = pending.pop()!;
            if (candidate === source) throw new KanbanConflict('Dependency relations cannot form a cycle');
            if (seen.has(candidate)) continue;
            seen.add(candidate);
            pending.push(...(edges.get(candidate) || []));
          }
        }
        item.relations = [...(item.relations || []), { rel: action.rel, target: action.target, note: action.note, author: actor, created_at: createdAt }];
        if (action.rel === 'subtask_of') item.parent_id = action.target;
        entry = action.rel + ' · ' + action.target;
      } else {
        if (!action.kind || !action.ref || !action.url || !artifactUrl.safeParse(action.url).success)
          throw new KanbanConflict('An artifact link requires a kind, reference and safe HTTP(S) URL without embedded credentials');
        if (item.external_links?.some(link => link.ref === action.ref)) throw new KanbanConflict('This artifact reference already exists');
        item.external_links = [...(item.external_links || []), { kind: action.kind, ref: action.ref, url: action.url,
          added_by: actor, added_at: createdAt, check: { status: 'unverified' } }];
        entry = action.kind + ' · ' + action.ref;
      }
      break;
    }
    case 'unlink': {
      if (action.rel || action.target) {
        if (!action.rel || !action.target || action.ref) throw new KanbanConflict('Supply one relation or one artifact reference');
        if (!item.relations?.some(link => link.rel === action.rel && link.target === action.target)) throw new KanbanConflict('Relation not found');
        item.relations = item.relations.filter(link => link.rel !== action.rel || link.target !== action.target);
        if (action.rel === 'subtask_of' && item.parent_id === action.target) item.parent_id = null;
        entry = action.rel + ' · ' + action.target;
      } else {
        if (!action.ref || !item.external_links?.some(link => link.ref === action.ref)) throw new KanbanConflict('Artifact reference not found');
        item.external_links = item.external_links.filter(link => link.ref !== action.ref);
        entry = action.ref;
      }
      break;
    }
    case 'close':
      if (item.column === 'done') throw new KanbanConflict('The item is already closed');
      if (action.outcome === 'resolved' && item.column !== 'review') throw new KanbanConflict('Resolved work must complete verification and enter Review before closing');
      if (action.outcome === 'resolved') requireCompletedStages();
      if (action.outcome === 'duplicate') {
        if (!action.duplicate_of) throw new KanbanConflict('A duplicate outcome requires duplicate_of');
        targetItem(action.duplicate_of);
        item.relations = [...(item.relations || []).filter(link => link.rel !== 'duplicates' || link.target !== action.duplicate_of),
          { rel: 'duplicates', target: action.duplicate_of, note: action.reason, author: actor, created_at: createdAt }];
      } else if (action.duplicate_of) throw new KanbanConflict('duplicate_of is only valid for a duplicate outcome');
      item.column = 'done';
      item.outcome = action.outcome;
      item.outcome_label = action.outcome[0].toUpperCase() + action.outcome.slice(1);
      item.close_reason = action.reason;
      item.transition_reason = action.reason;
      releaseAll();
      entry = action.outcome + ' · ' + action.reason;
      break;
    case 'reopen':
      if (item.column !== 'done' && !item.archived) throw new KanbanConflict('Only closed or archived items can be reopened');
      if (action.column !== 'backlog' && item.is_blocked) throw new KanbanConflict('The item is blocked');
      if (action.column === 'review') requireCompletedStages();
      item.archived = false;
      item.outcome = null;
      item.outcome_label = null;
      item.close_reason = null;
      item.column = action.column;
      item.transition_reason = action.reason;
      if (action.column === 'backlog') releaseAll();
      if (action.column === 'doing' && !current && stages.length) {
        const next = stages.find(stage => stage.status !== 'done') || stages.at(-1)!;
        next.status = 'current';
        item.stage_budget!.current_stage = next.key;
      }
      entry = action.column + ' · ' + action.reason;
      break;
    case 'move': {
      const next: Record<string, string[]> = { backlog: ['doing'], doing: ['backlog', 'review'], review: ['doing', 'done'], done: ['backlog'] };
      if (!next[item.column || '']?.includes(action.column)) throw new KanbanConflict('Invalid column transition');
      if (item.is_blocked && ['doing', 'review', 'done'].includes(action.column)) throw new KanbanConflict('The item is blocked');
      if (action.column === 'done') requireCompletedStages();
      if (action.column === 'review') {
        if (stages.some(s => !stepsDone(s) || (s.status !== 'done' && s !== current)))
          throw new KanbanConflict('Resolve the required stages and substeps before review');
        if (current) { current.status = 'done'; item.stage_budget!.current_stage = current.key; }
      }
      if (action.column === 'doing' && !current && stages.length) {
        const nextStage = stages.find(s => s.status !== 'done') || stages[stages.length - 1]!;
        nextStage.status = 'current';
        item.stage_budget!.current_stage = nextStage.key;
      }
      if (item.column === 'done') {
        item.archived = false;
        item.close_reason = null;
        item.outcome = null;
        item.outcome_label = null;
      }
      item.column = action.column;
      item.transition_reason = action.reason;
      if (action.column === 'done') {
        item.close_reason = action.reason;
        item.outcome = 'resolved';
        item.outcome_label = 'Resolved';
        releaseAll();
      }
      if (action.column === 'backlog') releaseAll();
      entry = action.column + ' · ' + action.reason;
      break;
    }
  }
  item.timeline = [{ uid: randomUUID(), author: actor, kind_label: action.op,
    ...(action.op === 'comment' && action.kind ? { kind: action.kind, source: 'comment', category: action.kind === 'human_constraint' ? 'record' : 'review' } : {}),
    body_md: entry, created_at: createdAt }, ...(item.timeline || [])];
  return item;
}
