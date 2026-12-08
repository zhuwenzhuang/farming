import { z } from 'zod'

const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).refine(value => !value.includes('..'), 'Invalid identifier')
export const kanbanGuideScope = z.enum(['kanban', 'general'])
export type KanbanGuideScope = z.output<typeof kanbanGuideScope>
export const kanbanGuide = z.object({
  slug: key, owner: key, title: z.string().max(256), summary: z.string().max(2048),
  stage: key, scope: kanbanGuideScope.default('kanban'), ordinal: z.number().int().min(0).max(10000), body_md: z.string(),
  common_md: z.string(), personal_md: z.string(), source_path: z.string(),
  owner_path: z.string(), common_path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  rev_no: z.number().int().positive(), has_overlay: z.boolean(),
  updated_by: z.string(), updated_at: z.string(), change_note: z.string(),
})
export const kanbanGuides = z.object({ owner: key, guides: z.array(kanbanGuide) })
export const kanbanGuideReference = z.object({
  path: z.string(), title: z.string(), body_md: z.string(), sha256: z.string(),
})
export const kanbanGuideUpdate = z.object({
  owner: key.default('default'), expected_rev: z.number().int().positive(),
  expected_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  body_md: z.string().max(262144).optional(), title: z.string().trim().min(1).max(256).optional(),
  summary: z.string().max(2048).optional(), stage: key.optional(),
  ordinal: z.number().int().min(0).max(10000).optional(),
  change_note: z.string().max(2048).default(''), reset: z.boolean().default(false),
}).strict()
export type KanbanGuide = z.output<typeof kanbanGuide>
export type KanbanGuideUpdate = z.output<typeof kanbanGuideUpdate>
