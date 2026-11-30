import { z } from 'zod'

const optionalText = z.string().nullish()
const agent = z.object({
  agent_id: z.string(), display_name: optionalText, mode: optionalText, model: optionalText,
  bee_color: z.number().int().nullish(), focus: optionalText, role: optionalText, provider: optionalText,
  resources: z.array(z.object({
    resource_type: z.string(), resource_id: z.string(), purpose: optionalText,
    machine_count: z.number().nullish(),
  })).nullish(),
})
const stage = z.object({
  key: z.string(), label: z.string(), status: z.string(), exceeded: z.boolean().optional(),
  short_label: optionalText,
  turns: z.number().nullish(), budget_turns: z.number().nullish(),
  index: z.number().nullish(), progress: z.number().nullish(), tokens: z.number().nullish(),
  substeps_done: z.number().int().nonnegative().optional(), substeps_all_done: z.boolean().optional(),
  substeps_has_gap: z.boolean().optional(), just_done: z.boolean().optional(), rewinds: z.number().nullish(),
  substeps: z.array(z.object({
    key: z.string(), label: z.string(), status: z.string(), join: optionalText,
    owner: optionalText, owner_label: optionalText, description: optionalText, note: optionalText,
    index: z.number().nullish(),
  })).nullish(),
})
const stageBudget = z.object({
  stages: z.array(stage).optional(), active_substage_stage: optionalText, current_stage: optionalText,
  current_label: optionalText, current_index: z.number().int().positive().nullish(), current_progress: z.number().nullish(), current_turns: z.number().nullish(),
  current_tokens: z.number().nullish(), budget_turns: z.number().nullish(), exceeded: z.boolean().optional(),
  total_turns: z.number().nullish(), total_tokens: z.number().nullish(), done_count: z.number().nullish(),
  refine_detail: z.object({ has_any: z.boolean().optional(), has_gap: z.boolean().optional(), all_done: z.boolean().optional() }).nullish(),
  backlog_hint: z.object({ zh: z.string(), en: z.string(), tone: z.enum(['verified', 'missing', 'muted']) }).optional(),
})
const card = z.object({
  id: z.string().min(1), title: z.string().min(1),
  stage_label: optionalText, impact_metric: optionalText, assignee: optionalText, parent_id: optionalText,
  version: z.number().int().optional(), stage_index: z.number().nullish(), outcome_label: optionalText,
  priority: optionalText, priority_label: optionalText, summary: optionalText,
  stage_budget: stageBudget.nullish(), column: optionalText, outcome: optionalText,
  transition_reason: optionalText, close_reason: optionalText,
  tags: z.array(z.string()).optional(), active_agents: z.array(agent).optional(),
  is_blocked: z.boolean().optional(), link_mismatch_count: z.number().nullish(),
  archived: z.boolean().optional(), pinned: z.boolean().optional(), pinned_at: optionalText, muted: z.boolean().optional(),
})
export const cardBadges = z.array(z.object({ label: z.string(), measured: z.boolean().optional() })).optional()
const overviewCard = card.extend({
  badges: cardBadges,
})
export const kanbanColumn = z.object({ key: z.string(), label: z.string(), items: z.array(overviewCard) })
const documentBody = z.object({ body_md: z.string(), version: z.number().int().positive().optional() }).nullish()
export const kanbanDetail = card.extend({
  column_label: optionalText, review_md: optionalText, context_md: optionalText, branch: optionalText, flag: optionalText,
  historical_agents: z.array(agent).optional(),
  human_constraints: z.array(z.object({ body_md: optionalText, author: optionalText })).optional(),
  timeline: z.array(z.object({
    uid: z.string(), source: optionalText, category: optionalText, kind: optionalText,
    agent_id: optionalText, provider: optionalText, model: optionalText, references: z.array(z.string()).optional(),
    is_unsummarized: z.boolean().optional(), author: optionalText, kind_label: optionalText, body_md: optionalText, created_at: optionalText,
  })).optional(),
  current_summary: documentBody,
  docs: z.object({ design: documentBody, walkthrough: documentBody, test_report: documentBody }).nullish(),
  external_links: z.array(z.object({ kind: z.string(), ref: optionalText, label: optionalText, url: optionalText })).optional(),
})

export type KanbanColumn = {
  key: string; label: string
  items: (z.input<typeof card> & { badges?: z.infer<typeof cardBadges> })[]
}
export type KanbanStage = z.input<typeof stage>
export type KanbanStageBudget = z.input<typeof stageBudget>
export type KanbanDetail = z.input<typeof kanbanDetail>

// Historical frames retain only the fields needed to draw a board card.
export const replayCard = overviewCard.pick({
  id: true, title: true, column: true, priority: true, priority_label: true, stage_label: true,
  stage_budget: true, active_agents: true, archived: true, outcome_label: true, tags: true,
})
export const kanbanReplay = z.object({
  baseline: z.array(replayCard),
  events: z.array(z.object({
    id: z.string(), at: z.string().datetime(), action: z.string(), actor: z.string().optional(),
    card: replayCard.optional(),
  })),
})
export type KanbanReplay = z.output<typeof kanbanReplay>

export const directoryAgent = agent.extend({
  alive: z.boolean(), issue_ids: z.array(z.string()), record_count: z.number().int().nonnegative(),
  last_contribution_at: optionalText,
  records: z.array(z.object({ record_id: z.string(), item_id: z.string(), body_md: z.string(), created_at: optionalText })).optional(),
})
export const agentDirectory = z.object({ agents: z.array(directoryAgent), next_after: optionalText })
export type DirectoryAgent = z.output<typeof directoryAgent>
