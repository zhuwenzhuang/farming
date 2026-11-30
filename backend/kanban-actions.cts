import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type KanbanDetail } from '../shared/kanban.js';

const text = z.string().trim().min(1);
const usage = { turns: z.number().int().nonnegative().optional(), tokens: z.number().int().nonnegative().optional() };
export const claimAction = z.object({
  op: z.literal('claim'), actor: text, focus: text.optional(),
  role: z.enum(['author', 'reviewer', 'refine']).default('author'),
});
export const kanbanAction = z.discriminatedUnion('op', [
  claimAction,
  z.object({ op: z.literal('release'), actor: text }),
  z.object({ op: z.literal('stage'), actor: text, stage: text, reason: text, ...usage }),
  z.object({ op: z.literal('substep'), actor: text, stage: text, step: text,
    status: z.enum(['pending', 'current', 'done', 'gap', 'na']), reason: text }),
  z.object({ op: z.literal('append'), actor: text, body: text, ...usage }),
  z.object({ op: z.literal('comment'), actor: text, body: text }),
  z.object({ op: z.literal('doc'), actor: text, type: z.enum(['design', 'walkthrough', 'test_report']), body: text }),
  z.object({ op: z.literal('move'), actor: text, column: z.enum(['backlog', 'doing', 'review', 'done']), reason: text }),
]);
export class KanbanConflict extends Error {}

export function applyKanbanAction<T extends KanbanDetail>(item: T, action: z.output<typeof kanbanAction>) {
  // Called on a fresh record, inside the same serialized write as the version check.
  const agents = item.active_agents ?? [];
  const writer = agents.find(a => a.role !== 'reviewer');
  const actor = action.actor;
  const stages = item.stage_budget?.stages ?? [];
  const current = stages.find(s => s.status === 'current');
  const participant = agents.find(a => a.agent_id === actor);
  const reviewing = action.op === 'claim' && action.role === 'reviewer';
  if (!reviewing && writer && writer.agent_id !== actor && !['comment', 'release'].includes(action.op))
    throw new KanbanConflict('This item is claimed by another agent');
  const stepsDone = (stage: typeof stages[number]) =>
    (stage.substeps ?? []).every(step => step.status === 'done' || step.status === 'na');
  let entry: string = action.op;
  switch (action.op) {
    case 'claim':
      if (item.archived || item.column === 'done') throw new KanbanConflict('Reopen the item before claiming it');
      if (item.is_blocked) throw new KanbanConflict('The item is blocked');
      if (participant) throw new KanbanConflict('The agent already holds a claim on this item');
      item.active_agents = [...agents, { agent_id: actor, role: action.role, mode: 'working', focus: action.focus }];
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
    case 'doc':
      item.docs = { ...item.docs, [action.type]: { body_md: action.body, version: (item.docs?.[action.type]?.version ?? 0) + 1 } };
      entry = action.type;
      break;
    case 'append':
      if ((action.turns || action.tokens) && !current) throw new KanbanConflict('Usage needs an active stage');
      if (current) {
        current.turns = (current.turns ?? 0) + (action.turns ?? 0);
        if (action.tokens != null) current.tokens = (current.tokens ?? 0) + action.tokens;
      }
      entry = action.body;
      break;
    case 'comment':
      entry = action.body;
      break;
    case 'move': {
      const next: Record<string, string[]> = { backlog: ['doing'], doing: ['backlog', 'review'], review: ['doing', 'done'], done: ['backlog'] };
      if (!next[item.column || '']?.includes(action.column)) throw new KanbanConflict('Invalid column transition');
      if (item.is_blocked && ['doing', 'review', 'done'].includes(action.column)) throw new KanbanConflict('The item is blocked');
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
        item.close_reason = null;
        item.outcome = null;
        item.outcome_label = null;
      }
      item.column = action.column;
      item.transition_reason = action.reason;
      if (action.column === 'done') {
        item.close_reason = action.reason;
        item.historical_agents = [...(item.historical_agents || []).filter(a => !agents.some(b => a.agent_id === b.agent_id)), ...agents];
        item.active_agents = [];
      }
      entry = action.column + ' · ' + action.reason;
      break;
    }
  }
  item.timeline = [{ uid: randomUUID(), author: actor, kind_label: action.op, body_md: entry, created_at: new Date().toISOString() }, ...(item.timeline || [])];
  return item;
}
