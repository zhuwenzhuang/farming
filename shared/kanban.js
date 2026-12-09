// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.agentDirectory = exports.directoryAgent = exports.directoryAgentCounts = exports.directoryActiveIssue = exports.kanbanReplay = exports.replayCard = exports.kanbanDetail = exports.kanbanItemRevision = exports.kanbanRelation = exports.kanbanRecord = exports.kanbanSummaryRevision = exports.kanbanDocumentRevision = exports.kanbanColumn = exports.cardBadges = exports.kanbanArtifactLink = exports.kanbanLinkWarning = exports.kanbanArtifactCheck = void 0;
const zod_1 = require("zod");
const optionalText = zod_1.z.string().nullish();
exports.kanbanArtifactCheck = zod_1.z.object({
    kind: optionalText, ref_key: optionalText, status: optionalText, status_label: optionalText,
    is_closed: zod_1.z.boolean().nullish(), is_merged: zod_1.z.boolean().nullish(), detail: optionalText,
    assignee: optionalText, assignee_id: optionalText, checked_at: optionalText, checked_by: optionalText,
});
exports.kanbanLinkWarning = zod_1.z.object({ code: zod_1.z.string(), message: zod_1.z.string(), severity: optionalText });
exports.kanbanArtifactLink = zod_1.z.object({
    kind: zod_1.z.string(), ref: optionalText, label: optionalText, url: optionalText,
    id: optionalText, ref_key: optionalText, note: optionalText, added_by: optionalText, added_at: optionalText,
    check: exports.kanbanArtifactCheck.nullish(),
});
const agent = zod_1.z.object({
    agent_id: zod_1.z.string(), display_name: optionalText, mode: optionalText, model: optionalText,
    bee_color: zod_1.z.number().int().nullish(), focus: optionalText, role: optionalText, provider: optionalText,
    worktree: optionalText, provider_session_id: optionalText, updated_at: optionalText,
    alive: zod_1.z.boolean().optional(), presence_source: zod_1.z.enum(['runtime', 'reported']).optional(),
    resources: zod_1.z.array(zod_1.z.object({
        resource_type: zod_1.z.string(), resource_id: zod_1.z.string(), purpose: optionalText,
        machine_count: zod_1.z.number().nullish(),
    })).nullish(),
});
const stage = zod_1.z.object({
    key: zod_1.z.string(), label: zod_1.z.string(), status: zod_1.z.string(), exceeded: zod_1.z.boolean().optional(),
    short_label: optionalText,
    turns: zod_1.z.number().nullish(), budget_turns: zod_1.z.number().nullish(),
    index: zod_1.z.number().nullish(), progress: zod_1.z.number().nullish(), tokens: zod_1.z.number().nullish(),
    substeps_done: zod_1.z.number().int().nonnegative().optional(), substeps_all_done: zod_1.z.boolean().optional(),
    substeps_has_gap: zod_1.z.boolean().optional(), just_done: zod_1.z.boolean().optional(), rewinds: zod_1.z.number().nullish(),
    substeps: zod_1.z.array(zod_1.z.object({
        key: zod_1.z.string(), label: zod_1.z.string(), status: zod_1.z.string(), join: optionalText,
        owner: optionalText, owner_label: optionalText, description: optionalText, note: optionalText,
        index: zod_1.z.number().nullish(),
    })).nullish(),
});
const stageBudget = zod_1.z.object({
    stages: zod_1.z.array(stage).optional(), active_substage_stage: optionalText, current_stage: optionalText,
    current_label: optionalText, current_index: zod_1.z.number().int().positive().nullish(), current_progress: zod_1.z.number().nullish(), current_turns: zod_1.z.number().nullish(),
    current_tokens: zod_1.z.number().nullish(), budget_turns: zod_1.z.number().nullish(), exceeded: zod_1.z.boolean().optional(),
    total_turns: zod_1.z.number().nullish(), total_tokens: zod_1.z.number().nullish(), done_count: zod_1.z.number().nullish(),
    refine_detail: zod_1.z.object({ has_any: zod_1.z.boolean().optional(), has_gap: zod_1.z.boolean().optional(), all_done: zod_1.z.boolean().optional() }).nullish(),
    backlog_hint: zod_1.z.object({ zh: zod_1.z.string(), en: zod_1.z.string(), tone: zod_1.z.enum(['verified', 'missing', 'muted']) }).optional(),
});
const card = zod_1.z.object({
    id: zod_1.z.string().min(1), title: zod_1.z.string().min(1),
    domain: optionalText,
    flag: optionalText, participant_ids: zod_1.z.array(zod_1.z.string()).optional(),
    stage_label: optionalText, impact_metric: optionalText, assignee: optionalText, parent_id: optionalText,
    version: zod_1.z.number().int().optional(), stage_index: zod_1.z.number().nullish(), outcome_label: optionalText,
    priority: optionalText, priority_label: optionalText, summary: optionalText,
    stage_budget: stageBudget.nullish(), column: optionalText, outcome: optionalText,
    transition_reason: optionalText, close_reason: optionalText,
    tags: zod_1.z.array(zod_1.z.string()).optional(), active_agents: zod_1.z.array(agent).optional(),
    is_blocked: zod_1.z.boolean().optional(), link_mismatch_count: zod_1.z.number().nullish(),
    link_warnings: zod_1.z.array(exports.kanbanLinkWarning).optional(),
    archived: zod_1.z.boolean().optional(), pinned: zod_1.z.boolean().optional(), pinned_at: optionalText, muted: zod_1.z.boolean().optional(),
});
exports.cardBadges = zod_1.z.array(zod_1.z.object({ label: zod_1.z.string(), measured: zod_1.z.boolean().optional() })).optional();
const overviewCard = card.extend({
    badges: exports.cardBadges,
});
exports.kanbanColumn = zod_1.z.object({ key: zod_1.z.string(), label: zod_1.z.string(), items: zod_1.z.array(overviewCard) });
exports.kanbanDocumentRevision = zod_1.z.object({
    body_md: zod_1.z.string(), version: zod_1.z.number().int().positive(), author: optionalText, created_at: optionalText,
});
exports.kanbanSummaryRevision = exports.kanbanDocumentRevision.extend({ through: zod_1.z.string(), agent_id: optionalText });
exports.kanbanRecord = zod_1.z.object({
    record_id: zod_1.z.string(), item_id: zod_1.z.string(), agent_id: zod_1.z.string(), kind: zod_1.z.string(), body_md: zod_1.z.string(),
    references: zod_1.z.array(zod_1.z.string()), created_at: zod_1.z.string(), version: zod_1.z.number().int().positive(),
    turns: zod_1.z.number().int().nonnegative().optional(), tokens: zod_1.z.number().int().nonnegative().optional(),
    idempotency_key: zod_1.z.string().optional(),
});
exports.kanbanRelation = zod_1.z.object({
    rel: zod_1.z.enum(['blocked_by', 'subtask_of', 'related', 'discovered_from', 'duplicates']), target: zod_1.z.string(),
    note: optionalText, author: optionalText, created_at: optionalText,
});
exports.kanbanItemRevision = zod_1.z.object({
    version: zod_1.z.number().int().positive(), author: zod_1.z.string(), created_at: zod_1.z.string(), reason: optionalText,
    title: zod_1.z.string(), summary: optionalText, priority: optionalText, assignee: optionalText, tags: zod_1.z.array(zod_1.z.string()).optional(),
    column: optionalText, outcome: optionalText, archived: zod_1.z.boolean().optional(), pinned: zod_1.z.boolean().optional(),
    muted: zod_1.z.boolean().optional(), is_blocked: zod_1.z.boolean().optional(), impact_metric: optionalText, branch: optionalText, flag: optionalText,
});
const documentBody = exports.kanbanDocumentRevision.partial({ version: true }).extend({ through: optionalText, agent_id: optionalText }).nullish();
exports.kanbanDetail = card.extend({
    column_label: optionalText, review_md: optionalText, context_md: optionalText, branch: optionalText, flag: optionalText,
    historical_agents: zod_1.z.array(agent).optional(),
    human_constraints: zod_1.z.array(zod_1.z.object({ body_md: optionalText, author: optionalText })).optional(),
    timeline: zod_1.z.array(zod_1.z.object({
        uid: zod_1.z.string(), source: optionalText, category: optionalText, kind: optionalText,
        agent_id: optionalText, provider: optionalText, model: optionalText, references: zod_1.z.array(zod_1.z.string()).optional(),
        is_unsummarized: zod_1.z.boolean().optional(), author: optionalText, kind_label: optionalText, body_md: optionalText, created_at: optionalText,
    })).optional(),
    current_summary: documentBody,
    records: zod_1.z.array(exports.kanbanRecord).optional(), summaries: zod_1.z.array(exports.kanbanSummaryRevision).optional(),
    relations: zod_1.z.array(exports.kanbanRelation).optional(), incoming_relations: zod_1.z.array(exports.kanbanRelation.extend({ source: zod_1.z.string() })).optional(),
    revisions: zod_1.z.array(exports.kanbanItemRevision).optional(),
    document_revisions: zod_1.z.object({
        design: zod_1.z.array(exports.kanbanDocumentRevision).optional(), walkthrough: zod_1.z.array(exports.kanbanDocumentRevision).optional(),
        test_report: zod_1.z.array(exports.kanbanDocumentRevision).optional(),
    }).optional(),
    docs: zod_1.z.object({ design: documentBody, walkthrough: documentBody, test_report: documentBody }).nullish(),
    external_links: zod_1.z.array(exports.kanbanArtifactLink).optional(),
});
// Historical frames retain only the fields needed to draw a board card.
exports.replayCard = overviewCard.pick({
    id: true, title: true, column: true, priority: true, priority_label: true, stage_label: true,
    stage_budget: true, active_agents: true, archived: true, outcome: true, outcome_label: true, tags: true,
});
exports.kanbanReplay = zod_1.z.object({
    baseline: zod_1.z.array(exports.replayCard),
    events: zod_1.z.array(zod_1.z.object({
        id: zod_1.z.string(), at: zod_1.z.string().datetime(), action: zod_1.z.string(), actor: zod_1.z.string().optional(),
        card: exports.replayCard.optional(),
    })),
});
exports.directoryActiveIssue = zod_1.z.object({
    issue_id: zod_1.z.string(),
    role: optionalText,
    mode: optionalText,
    focus: optionalText,
    worktree: optionalText,
    updated_at: optionalText,
});
exports.directoryAgentCounts = zod_1.z.object({
    total: zod_1.z.number().int().nonnegative(),
    online: zod_1.z.number().int().nonnegative(),
    working: zod_1.z.number().int().nonnegative(),
    resting: zod_1.z.number().int().nonnegative(),
    matched: zod_1.z.number().int().nonnegative(),
});
exports.directoryAgent = agent.extend({
    owner: optionalText,
    alive: zod_1.z.boolean(), issue_ids: zod_1.z.array(zod_1.z.string()), record_count: zod_1.z.number().int().nonnegative(),
    last_contribution_at: optionalText,
    last_activity_at: optionalText,
    active_issues: zod_1.z.array(exports.directoryActiveIssue).optional(),
    active_resources: zod_1.z.array(zod_1.z.object({
        resource_type: zod_1.z.string(), resource_id: zod_1.z.string(), purpose: optionalText,
        machine_count: zod_1.z.number().nullish(),
    })).optional(),
    records: zod_1.z.array(zod_1.z.object({ record_id: zod_1.z.string(), item_id: zod_1.z.string(), body_md: zod_1.z.string(), created_at: optionalText })).optional(),
});
exports.agentDirectory = zod_1.z.object({
    agents: zod_1.z.array(exports.directoryAgent),
    next_after: optionalText,
    counts: exports.directoryAgentCounts.optional(),
});
