import { z } from 'zod'
import { replayCard } from './kanban'

const text = z.string().nullish()
const timestamp = z.string().datetime({ offset: true })
const id = z.string().regex(/^[\w-]{1,128}$/)
const lane = z.enum(['backlog', 'doing', 'review', 'done'])
const strings = z.record(z.string(), z.string())
const stage = z.object({ key: z.string().min(1), label: z.string().min(1), short_label: text,
  substeps: z.array(z.object({ key: z.string(), label: z.string() })).optional() })
const resource = z.object({ resource_type: z.string(), resource_id: z.string(), label: text, purpose: text,
  agent_id: text, item_id: text, action: z.enum(['acquired', 'released']).optional(), machine_count: z.number().nullish() })
const person = z.object({ id: text, name: text, login: text })
const initial = replayCard.extend({ id, column: lane, stage: text, outcome: text, value_score: z.number().nullish(),
  summary: text, impact_metric: text, transition_reason: text, is_blocked: z.boolean().optional() })
const change = <T extends z.ZodType>(value: T) => z.object({ from: value.optional(), to: value })
const patch = z.object({ title: change(z.string().min(1)), column: change(lane), stage: change(text),
  outcome: change(text), priority: change(text), value_score: change(z.number().nullish()),
  tags: change(z.array(z.string())), archived: change(z.boolean()), summary: change(text),
  impact_metric: change(text), transition_reason: change(text) }).partial()
const step = z.object({ step: z.string(), status: z.string(), note: text })
const effort = z.object({ total_turns: z.number().nonnegative().nullish(), total_tokens: z.number().nonnegative().nullish() })
export const replayWindow = z.object({
  window: z.object({ since: timestamp, until: timestamp }),
  workflow: z.array(stage).max(128),
  initial_items: z.array(initial).max(5000),
  initial_leases: z.array(resource).optional(), resources_seen: z.array(resource).optional(),
  ttl: z.object({ working_seconds: z.number().positive(), active_seconds: z.number().positive() }).optional(),
  agents: z.record(z.string(), z.object({ display_name: text, provider: text, model: text, bee_color: z.number().nullish(),
    roles: strings.optional(), worktrees: strings.optional() })).optional(),
  humans: z.record(z.string(), person).optional(), item_effort: z.record(z.string(), effort).optional(),
  events: z.array(z.object({ id: z.string().min(1), ts: timestamp, item_id: z.union([id, z.literal('')]),
    kind: z.string(), actor: text, actor_kind: text, agent_id: text, agent_role: text, human: person.nullish(),
    human_id: text, display_name: text, event_type: text, summary: text, milestone: z.boolean().optional(),
    patch: patch.optional(), item_snapshot: initial.nullish(), from_stage: text, to_stage: text,
    from_column: lane.nullish(), to_column: lane.nullish(), doc_type: text, doc_version: z.number().nullish(),
    resource: resource.nullish(), substeps: z.array(step.extend({ stage: z.string() })).optional(),
    refine_patch: z.union([z.array(step), z.record(z.string(), z.union([z.string(), step.omit({ step: true })]))]).nullish(),
    pop: z.object({ title: z.string(), detail: text, tone: text }).nullish(),
  })).max(5000),
}).superRefine((history, ctx) => {
  const ids = new Set(history.initial_items.map(item => item.id))
  const eventIds = new Set<string>()
  let last = Date.parse(history.window.since)
  const end = Date.parse(history.window.until)
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', message })
  if (last > end || ids.size !== history.initial_items.length) invalid('Invalid replay baseline or window')
  if (new Set(history.workflow.map(stage => stage.key)).size !== history.workflow.length) invalid('Duplicate workflow stage')
  for (const event of history.events) {
    const time = Date.parse(event.ts)
    if (time < last || time > end || eventIds.has(event.id)) { invalid('Events must have unique IDs and follow window order'); break }
    if (event.kind === 'created') {
      if (event.item_snapshot?.id !== event.item_id || ids.has(event.item_id)) { invalid('Invalid created card'); break }
      ids.add(event.item_id)
    }
    if (event.item_id && !ids.has(event.item_id)) { invalid('Event references an unknown card'); break }
    eventIds.add(event.id)
    last = time
  }
})
export type ReplayWindow = z.output<typeof replayWindow>
