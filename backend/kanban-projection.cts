import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { KanbanStage } from '../shared/kanban.js';

const database = new DatabaseSync(':memory:');
const query = database.prepare(readFileSync(path.join(__dirname, 'data/kanban/stage-projection.sql'), 'utf8'));
type StageReading = {
  current_stage: string | null; current_label: string | null; current_index: number | null;
  current_turns: number; current_tokens: number | null; current_progress: number | null;
  budget_turns: number | null; exceeded: number; done_count: number;
  total_turns: number; total_tokens: number | null; active_substage_stage: string | null; substeps: string;
};

export function projectKanbanStages(stages: KanbanStage[], lane: string, cursor?: string | null) {
  const facts = stages.map(s => [s.key, s.label, s.status, s.turns, s.tokens, s.budget_turns, s.progress, !!s.exceeded,
    (s.substeps ?? []).map(step => [step.status, !!step.note, step.required === false])]);
  const row = query.get({ stages: JSON.stringify(facts), lane, cursor: cursor ?? null }) as StageReading;
  const { substeps, exceeded, ...budget } = row;
  const counts: [number, number, number, number, number][] = JSON.parse(substeps);
  return { ...budget, exceeded: !!exceeded, stages: stages.map((stage, i) => {
    const [done, total, all, gap, any] = counts[i]!;
    return { ...stage, index: i + 1, progress: stage.status === 'done' ? 100 : stage.status === 'current' ? stage.progress ?? null : 0,
      substeps_done: done, substeps_total: total, substeps_all_done: !!all, substeps_has_gap: !!gap, substeps_has_any: !!any };
  }) };
}
