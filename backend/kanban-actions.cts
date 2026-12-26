import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { kanbanDefaultDocument, kanbanDocumentKey, type KanbanDetail, type KanbanParticipant } from '../shared/kanban.js';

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
  domain: text.optional(), issue_type: text.optional(), column: z.enum(['backlog', 'doing', 'review', 'done']).optional(),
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
  filters: kanbanFilters.optional(), incremental: z.boolean().optional(),
});
export const kanbanAction = z.discriminatedUnion('op', [
  claimAction,
  z.object({ op: z.literal('submit'), actor: text, ref: text.max(240) }),
  z.object({ op: z.literal('review'), actor: text, slot: text, ref: text.max(240), verdict: z.enum(['pass', 'reject']), reason: body }),
  z.object({ op: z.literal('check'), actor: text, slot: text, ref: text.max(240), verdict: z.enum(['pass', 'reject']).optional(), reason: body.optional() }),
  z.object({ op: z.literal('release'), actor: text }),
  z.object({ op: z.literal('stage'), actor: text, stage: text, reason: text, ...usage }),
  z.object({ op: z.literal('substep'), actor: text, stage: text, step: text,
    status: z.enum(['pending', 'current', 'done', 'gap', 'na']), reason: text }),
  z.object({ op: z.literal('append'), actor: text, body, kind: z.enum(['note', 'evidence', 'correction', 'review']).default('note'),
    references: z.array(text).max(50).default([]), ...usage }),
  z.object({ op: z.literal('comment'), actor: text, body, kind: z.enum(['comment', 'review', 'human_constraint']).optional() }),
  z.object({ op: z.literal('doc'), actor: text, type: kanbanDocumentKey, body }),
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

export function acceptsDocument(item: KanbanDetail, key: string) {
  return kanbanDefaultDocument.safeParse(key).success
    || !!item.stage_budget?.stages?.some(stage => stage.workflow && stage.substeps?.some(step => step.document === key));
}

export function hasApprovedReview(item: KanbanDetail, actor: string) {
  return item.stage_budget?.stages?.some(({ workflow }) =>
    workflow?.approvals.some(a => a.actor === actor && workflow.reviews.includes(a.slot))) ?? false;
}

export function applyKanbanAction<T extends KanbanDetail>(item: T, action: z.output<typeof kanbanAction>, context: {
  items?: KanbanDetail[]; recordId?: string; version?: number; idempotencyKey?: string;
  participant?: KanbanParticipant;
  report?: { status: 'pass' | 'reject'; reason: string };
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
  const flow = current?.workflow;
  const reviewContribution = (action.op === 'review' || (action.op === 'append' && action.kind === 'review')) && participant?.role === 'reviewer';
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
  function invalidate(stage: typeof stages[number]) {
    if (!stage.workflow) return;
    delete stage.workflow.revision;
    delete stage.workflow.submission;
    delete stage.workflow.inputs;
    stage.workflow.approvals = [];
    for (const step of stage.substeps ?? []) {
      if (step.owner !== 'author') { step.status = 'pending'; delete step.note; }
    }
  }
  function rewind(target: typeof stages[number], repair = false) {
    for (const stage of stages.slice(stages.indexOf(target))) {
      invalidate(stage);
      if (stage.workflow && (!repair || stage !== target)) stage.workflow.rejected = 0;
      stage.status = stage === target ? 'current' : 'pending';
      for (const step of stage.substeps ?? []) { step.status = 'pending'; delete step.note; }
    }
    target.rewinds = (target.rewinds || 0) + 1;
    item.stage_budget!.current_stage = target.key;
  }
  const complete = (step: { status: string; required?: boolean }) =>
    step.required === false || step.status === 'done' || step.status === 'na';
  function requirePredecessors(stage: typeof stages[number], key: string) {
    const list = stage.substeps!;
    let first = list.findIndex(t => t.key === key), last = first;
    if (first < 0) throw new KanbanConflict('Unknown workflow step');
    while (first > 0 && list[first - 1]!.join === '∥') first--;
    while (list[last]!.join === '∥') last++;
    if (!list.slice(0, first).every(complete)) throw new KanbanConflict('Complete the preceding substeps first');
    return list.slice(last + 1);
  }
  const stepsDone = (stage: typeof stages[number]) =>
    (!stage.workflow || [...stage.workflow.checks, ...stage.workflow.reviews].every(slot =>
      stage.workflow!.revision && stage.workflow!.approvals.some(a => a.slot === slot))) &&
    (stage.substeps ?? []).every(complete);
  const requireCompletedStages = () => {
    if (stages.some(stage => stage.status !== 'done' || !stepsDone(stage)))
      throw new KanbanConflict('Resolve all required stages and substeps before closing or reopening in Review');
  };
  const managed = stages.some(s => s.workflow);
  const authors = item.stage_budget?.writers || [];
  const targetChanged = action.op === 'update' && (
    action.patch.branch !== undefined && action.patch.branch !== (item.branch ?? '') ||
    action.patch.flag !== undefined && action.patch.flag !== (item.flag ?? ''));
  const artifactChange = targetChanged || action.op === 'doc' ||
    (action.op === 'link' || action.op === 'unlink') && !!action.ref;
  const authoring = artifactChange || ['submit', 'substep', 'stage', 'check'].includes(action.op);
  if (managed && (authoring || action.op === 'claim' && !reviewing) && hasApprovedReview(item, actor))
    throw new KanbanConflict('An approving reviewer cannot become an author on the same issue');
  if (managed && authoring) {
    if (actor !== 'user' && writer?.agent_id !== actor) throw new KanbanConflict('Claim the writer role first');
    if (!authors.includes(actor)) item.stage_budget!.writers = [...authors, actor];
  }
  if (managed && artifactChange) {
    if (item.column === 'review' || item.column === 'done') throw new KanbanConflict('Return to Doing before changing artifacts');
    // A later stage may add its own evidence, but cannot replace an input that
    // an earlier stage approved. Rewind explicitly to avoid silently losing work.
    const earlier = stages.find(stage => {
      if (stage.status !== 'done' || !stage.workflow?.approvals.length) return false;
      const inputs = stage.workflow.inputs;
      if (action.op === 'doc') return inputs?.documents.includes(action.type);
      if (action.op === 'unlink' && action.ref) return inputs?.artifacts.includes(action.ref);
      return targetChanged;
    });
    if (earlier) throw new KanbanConflict('Return to ' + earlier.key + ' before changing an approved input');
    if (current) invalidate(current);
  }
  let decision: NonNullable<KanbanDetail['timeline']>[number]['decision'];
  let entry: string = action.op;
  switch (action.op) {
    case 'claim':
      if (managed && reviewing && action.focus && !flow?.reviews.includes(action.focus))
        throw new KanbanConflict('Choose a review slot on the current stage');
      if (action.incremental && (!reviewing || !action.focus || !flow))
        throw new KanbanConflict('Incremental review requires a focused reviewer claim');
      if (item.archived || item.column === 'done') throw new KanbanConflict('Reopen the item before claiming it');
      if (item.is_blocked) throw new KanbanConflict('The item is blocked');
      if (participant) throw new KanbanConflict('The agent already holds a claim on this item');
      item.active_agents = [...agents, { ...context.participant, agent_id: actor, role: action.role,
        mode: context.participant?.mode || 'working', focus: action.focus, updated_at: createdAt }];
      if (reviewing) { entry = action.focus || 'Reviewing'; break; }
      if (managed && !authors.includes(actor)) item.stage_budget!.writers = [...authors, actor];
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
    case 'submit': {
      if (!flow || item.column !== 'doing' || !current?.substeps?.every(s => s.owner !== 'author' || complete(s)))
        throw new KanbanConflict('Finish required substeps before submitting a revision');
      if (flow.revision === action.ref) throw new KanbanConflict('Revision already submitted');
      invalidate(current);
      flow.revision = action.ref;
      flow.submission = randomUUID();
      flow.inputs = {
        documents: Object.entries(item.docs || {}).filter(([, doc]) => !!doc).map(([key]) => key),
        artifacts: (item.external_links || []).flatMap(link => link.ref ? [link.ref] : []),
      };
      entry = current.key + ' · ' + action.ref;
      break;
    }
    case 'check':
    case 'review': {
      if (!flow || !current || item.column !== 'doing' || flow.revision !== action.ref)
        throw new KanbanConflict('Read the current submitted revision before reporting results');
      const review = action.op === 'review';
      if (!(review ? flow.reviews : flow.checks).includes(action.slot) || flow.approvals.some(a => a.slot === action.slot))
        throw new KanbanConflict('Unknown or completed gate');
      if (review && participant?.focus && participant.focus !== action.slot)
        throw new KanbanConflict('Use the claimed review slot or release the claim before changing focus');
      if (review && (!reviewContribution || authors.includes(actor) ||
        flow.approvals.some(a => flow.reviews.includes(a.slot) && a.actor === actor)))
        throw new KanbanConflict('Each review needs an independent claimed reviewer');
      requirePredecessors(current, action.slot);
      const automated = flow.reports?.includes(action.slot);
      const status = automated ? context.report?.status : action.verdict;
      const reason = automated ? context.report?.reason : action.reason;
      if (!status || !reason || !flow.submission) throw new KanbanConflict('Supply a verdict and supporting evidence for the current submission');
      decision = { stage: current.key, slot: action.slot, ref: action.ref, status, submission: flow.submission,
        source: review ? 'review' : automated ? 'report' : 'manual' };
      entry = [current.key, action.ref, action.slot, status, reason].join(' · ');
      if (status === 'pass') {
        flow.approvals.push({ slot: action.slot, actor });
        const step = current.substeps!.find(t => t.key === action.slot)!;
        step.status = 'done';
        step.note = reason.slice(0, 500);
      } else {
        flow.rejected++;
        rewind(current, true);
      }
      break;
    }
    case 'stage': {
      if (item.column !== 'doing') throw new KanbanConflict('Only a Doing item can advance a stage');
      const target = stages.find(s => s.key === action.stage);
      if (!target) throw new KanbanConflict('Unknown stage');
      const from = current ? stages.indexOf(current) : -1;
      if (flow && stages.indexOf(target) < from) {
        rewind(target);
        entry = target.label + ' · ' + action.reason;
        break;
      }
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
      if (stage.workflow) {
        if (step.document && action.status === 'done')
          throw new KanbanConflict('Publish the required document to complete this step');
        if (step.owner !== 'author' || action.status === 'na' && !step.allow_na)
          throw new KanbanConflict('Use check or review for gates. Required substeps cannot be skipped.');
        const successors = requirePredecessors(stage, step.key);
        if (action.status !== 'done' && action.status !== 'na') {
          for (const later of successors) { later.status = 'pending'; delete later.note; }
        }
        invalidate(stage);
      }
      step.status = action.status;
      step.note = action.reason;
      entry = step.label + ' · ' + action.status + ' · ' + action.reason;
      break;
    }
    case 'doc': {
      if (!acceptsDocument(item, action.type)) throw new KanbanConflict('Unknown document for this Issue');
      const owner = managed && stages.find(s => s.substeps?.some(t => t.document === action.type));
      if (owner) {
        if (owner !== current || item.column !== 'doing') throw new KanbanConflict('Return to ' + owner.key + ' to change this document');
        const step = owner.substeps!.find(t => t.document === action.type)!;
        for (const next of requirePredecessors(owner, step.key)) { next.status = 'pending'; delete next.note; }
        step.status = 'done';
        step.note = action.type;
      }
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
      if (managed && action.column !== 'review' && !current) rewind(stages.find(s => s.status !== 'done') || stages.at(-1)!);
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
      if (managed && !current && (item.column === 'review' && action.column === 'doing' || item.column === 'done'))
        rewind(stages.find(s => s.status !== 'done') || stages.at(-1)!);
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
  item.timeline = [{ uid: randomUUID(), author: actor, kind_label: action.op, ...(decision && { decision }),
    ...(action.op === 'comment' && action.kind ? { kind: action.kind, source: 'comment', category: action.kind === 'human_constraint' ? 'record' : 'review' } : {}),
    body_md: entry, created_at: createdAt }, ...(item.timeline || [])];
  return item;
}
