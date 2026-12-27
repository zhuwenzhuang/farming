import { z } from 'zod'

export const kanbanBoardId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'Use a lowercase board ID with letters, numbers, hyphens or underscores')
  .refine(value => value !== 'default', 'The default board is reserved')
const project = z.string().min(1).max(4096)
export const kanbanBoardBinding = z.object({
  id: kanbanBoardId,
  name: z.string().trim().min(1).max(255).optional(),
  projects: z.array(project).min(1).max(64),
  harness: z.string().max(512).refine(value => value.split('/').every(part =>
    /^(?:\.farming|[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)$/u.test(part) && !/[ .]$/.test(part)),
    'Use a relative Harness directory beneath the first Project'),
  owner: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).refine(value => !value.includes('..')).default('default'),
  version: z.number().int().positive(),
}).strict()
export const kanbanBoardUpdate = kanbanBoardBinding.omit({ id: true, version: true })
  .extend({ expected_version: z.number().int().nonnegative() })
// Built-in project boards have isolated native storage, without a repository Harness.
export const projectBoard = z.object({ id: kanbanBoardId, name: z.string().min(1), project })
export const kanbanBoardsResponse = z.object({
  boards: z.array(kanbanBoardBinding), projects: z.array(project), projectBoards: z.array(projectBoard).default([]),
})
export type KanbanBoardBinding = z.output<typeof kanbanBoardBinding>
