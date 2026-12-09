// Generated from TypeScript. Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.replayWindow = void 0;
const zod_1 = require("zod");
const kanban_1 = require("./kanban");
const text = zod_1.z.string().nullish();
const timestamp = zod_1.z.string().datetime({ offset: true });
const id = zod_1.z.string().regex(/^[\w-]{1,128}$/);
const lane = zod_1.z.enum(['backlog', 'doing', 'review', 'done']);
const strings = zod_1.z.record(zod_1.z.string(), zod_1.z.string());
const stage = zod_1.z.object({ key: zod_1.z.string().min(1), label: zod_1.z.string().min(1), short_label: text,
    substeps: zod_1.z.array(zod_1.z.object({ key: zod_1.z.string(), label: zod_1.z.string() })).optional() });
const resource = zod_1.z.object({ resource_type: zod_1.z.string(), resource_id: zod_1.z.string(), label: text, purpose: text,
    agent_id: text, item_id: text, action: zod_1.z.enum(['acquired', 'released']).optional(), machine_count: zod_1.z.number().nullish() });
const person = zod_1.z.object({ id: text, name: text, login: text });
const initial = kanban_1.replayCard.extend({ id, column: lane, stage: text, outcome: text, value_score: zod_1.z.number().nullish(),
    summary: text, impact_metric: text, transition_reason: text, is_blocked: zod_1.z.boolean().optional() });
const change = (value) => zod_1.z.object({ from: value.optional(), to: value });
const patch = zod_1.z.object({ title: change(zod_1.z.string().min(1)), column: change(lane), stage: change(text),
    outcome: change(text), priority: change(text), value_score: change(zod_1.z.number().nullish()),
    tags: change(zod_1.z.array(zod_1.z.string())), archived: change(zod_1.z.boolean()), summary: change(text),
    impact_metric: change(text), transition_reason: change(text) }).partial();
const step = zod_1.z.object({ step: zod_1.z.string(), status: zod_1.z.string(), note: text });
const effort = zod_1.z.object({ total_turns: zod_1.z.number().nonnegative().nullish(), total_tokens: zod_1.z.number().nonnegative().nullish() });
exports.replayWindow = zod_1.z.object({
    window: zod_1.z.object({ since: timestamp, until: timestamp }),
    workflow: zod_1.z.array(stage).max(128),
    initial_items: zod_1.z.array(initial).max(5000),
    initial_leases: zod_1.z.array(resource).optional(), resources_seen: zod_1.z.array(resource).optional(),
    ttl: zod_1.z.object({ working_seconds: zod_1.z.number().positive(), active_seconds: zod_1.z.number().positive() }).optional(),
    agents: zod_1.z.record(zod_1.z.string(), zod_1.z.object({ display_name: text, provider: text, model: text, bee_color: zod_1.z.number().nullish(),
        roles: strings.optional(), worktrees: strings.optional() })).optional(),
    humans: zod_1.z.record(zod_1.z.string(), person).optional(), item_effort: zod_1.z.record(zod_1.z.string(), effort).optional(),
    events: zod_1.z.array(zod_1.z.object({ id: zod_1.z.string().min(1), ts: timestamp, item_id: zod_1.z.union([id, zod_1.z.literal('')]),
        kind: zod_1.z.string(), actor: text, actor_kind: text, agent_id: text, agent_role: text, human: person.nullish(),
        human_id: text, display_name: text, event_type: text, summary: text, milestone: zod_1.z.boolean().optional(),
        patch: patch.optional(), item_snapshot: initial.nullish(), from_stage: text, to_stage: text,
        from_column: lane.nullish(), to_column: lane.nullish(), doc_type: text, doc_version: zod_1.z.number().nullish(),
        resource: resource.nullish(), substeps: zod_1.z.array(step.extend({ stage: zod_1.z.string() })).optional(),
        refine_patch: zod_1.z.union([zod_1.z.array(step), zod_1.z.record(zod_1.z.string(), zod_1.z.union([zod_1.z.string(), step.omit({ step: true })]))]).nullish(),
        pop: zod_1.z.object({ title: zod_1.z.string(), detail: text, tone: text }).nullish(),
    })).max(5000),
}).superRefine((history, ctx) => {
    const ids = new Set(history.initial_items.map(item => item.id));
    const eventIds = new Set();
    let last = Date.parse(history.window.since);
    const end = Date.parse(history.window.until);
    const invalid = (message) => ctx.addIssue({ code: 'custom', message });
    if (last > end || ids.size !== history.initial_items.length)
        invalid('Invalid replay baseline or window');
    if (new Set(history.workflow.map(stage => stage.key)).size !== history.workflow.length)
        invalid('Duplicate workflow stage');
    for (const event of history.events) {
        const time = Date.parse(event.ts);
        if (time < last || time > end || eventIds.has(event.id)) {
            invalid('Events must have unique IDs and follow window order');
            break;
        }
        if (event.kind === 'created') {
            if (event.item_snapshot?.id !== event.item_id || ids.has(event.item_id)) {
                invalid('Invalid created card');
                break;
            }
            ids.add(event.item_id);
        }
        if (event.item_id && !ids.has(event.item_id)) {
            invalid('Event references an unknown card');
            break;
        }
        eventIds.add(event.id);
        last = time;
    }
});
