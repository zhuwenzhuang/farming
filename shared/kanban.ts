import { z } from 'zod'

const optionalText = z.string().nullish()
export const kanbanArtifactCheck = z.object({
  kind: optionalText, ref_key: optionalText, status: optionalText, status_label: optionalText,
  is_closed: z.boolean().nullish(), is_merged: z.boolean().nullish(), detail: optionalText,
  assignee: optionalText, assignee_id: optionalText, checked_at: optionalText, checked_by: optionalText,
})
export const kanbanLinkWarning = z.object({ code: z.string(), message: z.string(), severity: optionalText })
export const kanbanArtifactLink = z.object({
  kind: z.string(), ref: optionalText, label: optionalText, url: optionalText,
  id: optionalText, ref_key: optionalText, note: optionalText, added_by: optionalText, added_at: optionalText,
  check: kanbanArtifactCheck.nullish(),
})
export type KanbanArtifactLink = z.input<typeof kanbanArtifactLink>
const agent = z.object({
  agent_id: z.string(), display_name: optionalText, mode: optionalText, model: optionalText,
  bee_color: z.number().int().nullish(), focus: optionalText, role: optionalText, provider: optionalText,
  worktree: optionalText, provider_session_id: optionalText, updated_at: optionalText,
  alive: z.boolean().optional(), presence_source: z.enum(['runtime', 'reported']).optional(),
  resources: z.array(z.object({
    resource_type: z.string(), resource_id: z.string(), purpose: optionalText,
    machine_count: z.number().nullish(),
  })).nullish(),
})
export type KanbanParticipant = z.input<typeof agent>
export const kanbanDefaultDocument = z.enum(['design', 'walkthrough', 'test_report'])
// The reader reserves its built-in tabs and the CLI keeps two legacy aliases.
export const kanbanDocumentKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).refine(
  key => !(key in Object.prototype) && !['human', 'agent', 'summary', 'test', 'refine'].includes(key),
  'Reserved Kanban document name',
)
export function isKanbanDocumentKey(value: unknown): value is string {
  return kanbanDocumentKey.safeParse(value).success
}
const stage = z.object({
  workflow: z.object({
    guide: z.string(), prompts: z.record(z.string(), z.string()),
    reviews: z.array(z.string()), checks: z.array(z.string()),
    revision: z.string().optional(), submission: z.string().uuid().optional(), rejected: z.number(),
    inputs: z.object({ documents: z.array(z.string()), artifacts: z.array(z.string()) }).optional(),
    reports: z.array(z.string()).optional(), incremental: z.record(z.string(), z.string()).optional(),
    approvals: z.array(z.object({ slot: z.string(), actor: z.string() })),
  }).optional(),
  key: z.string(), label: z.string(), status: z.string(), exceeded: z.boolean().optional(),
  short_label: optionalText,
  turns: z.number().nullish(), budget_turns: z.number().nullish(),
  index: z.number().nullish(), progress: z.number().nullish(), tokens: z.number().nullish(),
  substeps_total: z.number().int().nonnegative().optional(), substeps_done: z.number().int().nonnegative().optional(), substeps_all_done: z.boolean().optional(),
  substeps_has_gap: z.boolean().optional(), just_done: z.boolean().optional(), rewinds: z.number().nullish(),
  substeps: z.array(z.object({
    key: z.string(), label: z.string(), status: z.string(), join: optionalText,
    reference: z.string().optional(), document: kanbanDocumentKey.optional(), required: z.boolean().optional(), allow_na: z.boolean().optional(),
    owner: optionalText, owner_label: optionalText, description: optionalText, note: optionalText,
    index: z.number().nullish(),
  })).nullish(),
})
const stageBudget = z.object({
  writers: z.array(z.string()).optional(),
  stages: z.array(stage).optional(), active_substage_stage: optionalText, current_stage: optionalText,
  current_label: optionalText, current_index: z.number().int().positive().nullish(), current_progress: z.number().nullish(), current_turns: z.number().nullish(),
  current_tokens: z.number().nullish(), budget_turns: z.number().nullish(), exceeded: z.boolean().optional(),
  total_turns: z.number().nullish(), total_tokens: z.number().nullish(), done_count: z.number().nullish(),
  refine_detail: z.object({ has_any: z.boolean().optional(), has_gap: z.boolean().optional(), all_done: z.boolean().optional() }).nullish(),
  backlog_hint: z.object({ zh: z.string(), en: z.string(), tone: z.enum(['verified', 'missing', 'muted']) }).optional(),
})
const card = z.object({
  id: z.string().min(1), title: z.string().min(1),
  domain: optionalText, issue_type: optionalText, issue_type_name: optionalText,
  flag: optionalText, participant_ids: z.array(z.string()).optional(),
  stage_label: optionalText, impact_metric: optionalText, assignee: optionalText, parent_id: optionalText,
  version: z.number().int().optional(), stage_index: z.number().nullish(), outcome_label: optionalText,
  priority: optionalText, priority_label: optionalText, summary: optionalText,
  stage_budget: stageBudget.nullish(), column: optionalText, outcome: optionalText,
  transition_reason: optionalText, close_reason: optionalText,
  tags: z.array(z.string()).optional(), active_agents: z.array(agent).optional(),
  is_blocked: z.boolean().optional(), link_mismatch_count: z.number().nullish(),
  link_warnings: z.array(kanbanLinkWarning).optional(),
  archived: z.boolean().optional(), pinned: z.boolean().optional(), pinned_at: optionalText, muted: z.boolean().optional(),
})
export const cardBadges = z.array(z.object({ label: z.string(), measured: z.boolean().optional() })).optional()
const overviewCard = card.extend({
  badges: cardBadges,
})
export const kanbanColumn = z.object({ key: z.string(), label: z.string(), items: z.array(overviewCard) })
export const kanbanDocumentRevision = z.object({
  body_md: z.string(), version: z.number().int().positive(), author: optionalText, created_at: optionalText,
})
export const kanbanSummaryRevision = kanbanDocumentRevision.extend({ through: z.string(), agent_id: optionalText })
export const kanbanRecord = z.object({
  record_id: z.string(), item_id: z.string(), agent_id: z.string(), kind: z.string(), body_md: z.string(),
  references: z.array(z.string()), created_at: z.string(), version: z.number().int().positive(),
  turns: z.number().int().nonnegative().optional(), tokens: z.number().int().nonnegative().optional(),
  idempotency_key: z.string().optional(),
})
export const kanbanRelation = z.object({
  rel: z.enum(['blocked_by', 'subtask_of', 'related', 'discovered_from', 'duplicates']), target: z.string(),
  note: optionalText, author: optionalText, created_at: optionalText,
})
export const kanbanItemRevision = z.object({
  version: z.number().int().positive(), author: z.string(), created_at: z.string(), reason: optionalText,
  title: z.string(), summary: optionalText, priority: optionalText, assignee: optionalText, tags: z.array(z.string()).optional(),
  column: optionalText, outcome: optionalText, archived: z.boolean().optional(), pinned: z.boolean().optional(),
  muted: z.boolean().optional(), is_blocked: z.boolean().optional(), impact_metric: optionalText, branch: optionalText, flag: optionalText,
})
const documentBody = kanbanDocumentRevision.partial({ version: true }).extend({ through: optionalText, agent_id: optionalText }).nullish()
export const kanbanDetail = card.extend({
  harness_error: z.string().optional(),
  column_label: optionalText, review_md: optionalText, context_md: optionalText, branch: optionalText, flag: optionalText,
  historical_agents: z.array(agent).optional(),
  human_constraints: z.array(z.object({ body_md: optionalText, author: optionalText })).optional(),
  timeline: z.array(z.object({
    decision: z.object({
      stage: z.string(), slot: z.string(), ref: z.string(), status: z.enum(['pass', 'reject']),
      submission: z.string().uuid(), source: z.enum(['report', 'review', 'manual']),
    }).optional(),
    uid: z.string(), source: optionalText, category: optionalText, kind: optionalText,
    agent_id: optionalText, provider: optionalText, model: optionalText, references: z.array(z.string()).optional(),
    is_unsummarized: z.boolean().optional(), author: optionalText, kind_label: optionalText, body_md: optionalText, created_at: optionalText,
  })).optional(),
  current_summary: documentBody,
  records: z.array(kanbanRecord).optional(), summaries: z.array(kanbanSummaryRevision).optional(),
  relations: z.array(kanbanRelation).optional(), incoming_relations: z.array(kanbanRelation.extend({ source: z.string() })).optional(),
  revisions: z.array(kanbanItemRevision).optional(),
  document_revisions: z.record(kanbanDocumentKey, z.array(kanbanDocumentRevision)).optional(),
  docs: z.record(kanbanDocumentKey, documentBody).nullish(),
  external_links: z.array(kanbanArtifactLink).optional(),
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
  id: true, title: true, issue_type: true, issue_type_name: true, column: true, priority: true, priority_label: true, stage_label: true,
  stage_budget: true, active_agents: true, archived: true, outcome: true, outcome_label: true, tags: true,
})
export const kanbanReplay = z.object({
  baseline: z.array(replayCard),
  events: z.array(z.object({
    id: z.string(), at: z.string().datetime(), action: z.string(), actor: z.string().optional(),
    card: replayCard.optional(),
  })),
})
export type KanbanReplay = z.output<typeof kanbanReplay>

export const directoryActiveIssue = z.object({
  issue_id: z.string(),
  role: optionalText,
  mode: optionalText,
  focus: optionalText,
  worktree: optionalText,
  updated_at: optionalText,
})
export const directoryAgentCounts = z.object({
  total: z.number().int().nonnegative(),
  online: z.number().int().nonnegative(),
  working: z.number().int().nonnegative(),
  resting: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
})
export const directoryAgent = agent.extend({
  owner: optionalText,
  alive: z.boolean(), issue_ids: z.array(z.string()), record_count: z.number().int().nonnegative(),
  last_contribution_at: optionalText,
  last_activity_at: optionalText,
  active_issues: z.array(directoryActiveIssue).optional(),
  active_resources: z.array(z.object({
    resource_type: z.string(), resource_id: z.string(), purpose: optionalText,
    machine_count: z.number().nullish(),
  })).optional(),
  records: z.array(z.object({ record_id: z.string(), item_id: z.string(), body_md: z.string(), created_at: optionalText })).optional(),
})
export const agentDirectory = z.object({
  agents: z.array(directoryAgent),
  next_after: optionalText,
  counts: directoryAgentCounts.optional(),
})
export type DirectoryAgent = z.output<typeof directoryAgent>
export type DirectoryAgentCounts = z.output<typeof directoryAgentCounts>
