import type { DocumentKind } from './document-editor'
import { appPath } from '../base-path'
import { z } from 'zod'
import { kanbanBoardBinding, kanbanBoardId, kanbanBoardsResponse, kanbanBoardUpdate } from '../../../shared/kanban-boards'
import { kanbanSourcePath } from '../../../shared/kanban-reader-location'
import { replayWindow, type ReplayWindow } from '../../../shared/kanban-replay-window'
import { agentDirectory, directoryAgent, kanbanColumn, kanbanDetail, kanbanReplay, kanbanItemRevision, kanbanRecord, type KanbanReplay, type KanbanColumn, type KanbanDetail } from '../../../shared/kanban.ts'
import { kanbanGuide, kanbanGuides, kanbanGuideReference, type KanbanGuideUpdate } from '../../../shared/kanban-guides'
import { harnessOverviewResponseSchema, harnessProposalSchema, type HarnessOverviewResponse, type HarnessProposal } from '../../../shared/harness-loop'
import {
  sessionArchiveDetailResponse,
  sessionArchiveListResponse,
  sessionArchiveRecord,
  type ArchiveParticipation,
  type SessionArchiveDetailResponse,
  type SessionArchiveListResponse,
  type SessionArchiveRecord,
  type SessionArchiveSort,
} from '../../../shared/session-archive'
export type { KanbanColumn, KanbanDetail, KanbanStage, KanbanStageBudget } from '../../../shared/kanban.ts'

export type KanbanMutation =
  | { op: 'update'; actor: string; patch: { title?: string; summary?: string; priority?: 'high' | 'medium' | 'low'; assignee?: string; tags?: string[]; impact_metric?: string; archived?: boolean; pinned?: boolean; branch?: string; flag?: string }; reason: string }
  | { op: 'move'; actor: string; column: 'backlog' | 'doing' | 'review' | 'done'; reason: string }
  | { op: 'close'; actor: string; outcome: 'resolved' | 'disproved' | 'deferred' | 'duplicate' | 'cancelled'; reason: string; duplicate_of?: string }
  | { op: 'reopen'; actor: string; reason: string; column?: 'backlog' | 'doing' | 'review' }
  | { op: 'comment'; actor: string; body: string; kind?: 'comment' | 'review' | 'human_constraint' }
  | { op: 'link'; actor: string; kind: string; ref: string; url: string }
  | { op: 'link'; actor: string; rel: 'blocked_by' | 'subtask_of' | 'related' | 'discovered_from' | 'duplicates'; target: string; note?: string }
  | { op: 'unlink'; actor: string; ref: string }
  | { op: 'unlink'; actor: string; rel: 'blocked_by' | 'subtask_of' | 'related' | 'discovered_from' | 'duplicates'; target: string }
  | { op: 'stage'; actor: string; stage: string; reason: string; turns?: number; tokens?: number }
  | { op: 'substep'; actor: string; stage: string; step: string; status: 'pending' | 'current' | 'done' | 'gap' | 'na'; reason: string }
  | { op: 'append'; actor: string; body: string; kind: 'note' | 'evidence' | 'correction' | 'review'; references: string[]; turns?: number; tokens?: number }
  | { op: 'summarize'; actor: string; body: string; through: string }

export class KanbanWriteError extends Error {
  constructor(message: string, readonly uncertain = false, readonly status?: number) { super(message) }
}

export const kanbanRevisions = z.object({ item_id: z.string(), revisions: z.array(kanbanItemRevision) })
export const kanbanRecords = z.object({ records: z.array(kanbanRecord), next_after: z.string().nullable() })

export interface KanbanAgentDirectoryQuery {
  after?: string
  status?: 'all' | 'online' | 'working' | 'resting' | 'historical'
  q?: string
  limit?: number
}

export interface ArchiveListQueryParams {
  scenario?: string
  participation?: 'all' | ArchiveParticipation
  provider?: string
  visibility?: 'all' | 'private' | 'shared'
  curated?: boolean
  uncurated?: boolean
  tags?: string[]
  q?: string
  sort?: SessionArchiveSort
  offset?: number
  limit?: number
}

export interface ArchiveUpdatePatch {
  title?: string
  note?: string
  tags?: string[]
  addTags?: string[]
  removeTags?: string[]
  scenario?: string
  visibility?: 'private' | 'shared'
  participation?: ArchiveParticipation
  curated?: boolean
}

export interface HarnessFileEntry {
  path: string
  name: string
  dir: string
  size: number
  updatedAt: number
}

export interface HarnessFileContent {
  scenario: string
  path: string
  size: number
  updatedAt: number
  content: string
}

const boardPrime = z.object({
  issue_types: z.array(z.object({ id: z.string(), name: z.string(), prefix: z.string(), stages: z.array(z.string()) })).optional(),
})

export interface KanbanDataAdapter {
  issueTypes?(signal: AbortSignal): Promise<NonNullable<z.output<typeof boardPrime>['issue_types']>>
  boardPollIntervalMs?: number
  columns(signal: AbortSignal): Promise<KanbanColumn[]>
  item(id: string, signal: AbortSignal): Promise<KanbanDetail>
  replay?(signal: AbortSignal): Promise<KanbanReplay & { recording?: ReplayWindow }>
  agents?(signal: AbortSignal, afterOrQuery?: string | KanbanAgentDirectoryQuery): Promise<z.output<typeof agentDirectory>>
  agent?(id: string, signal: AbortSignal): Promise<z.output<typeof directoryAgent>>
  saveDocument?(item: KanbanDetail, type: DocumentKind, body: string): Promise<KanbanDetail>
  create?(item: KanbanDetail): Promise<void>
  mutate?(item: KanbanDetail, action: KanbanMutation): Promise<KanbanDetail>
  setMuted?(item: KanbanDetail, muted: boolean): Promise<KanbanDetail>
  revisions?(id: string, signal: AbortSignal): Promise<z.output<typeof kanbanRevisions>>
  records?(id: string, signal: AbortSignal, after?: string): Promise<z.output<typeof kanbanRecords>>
  guides?(signal: AbortSignal): Promise<z.output<typeof kanbanGuides>>
  saveGuide?(slug: string, update: KanbanGuideUpdate): Promise<z.output<typeof kanbanGuide>>
  reference?(path: string, signal: AbortSignal): Promise<z.output<typeof kanbanGuideReference>>
  harnessOverview?(signal: AbortSignal): Promise<HarnessOverviewResponse>
  archiveList?(query: ArchiveListQueryParams, signal: AbortSignal): Promise<SessionArchiveListResponse>
  archiveDetail?(archiveId: string, signal: AbortSignal): Promise<SessionArchiveDetailResponse>
  updateArchive?(archiveId: string, patch: ArchiveUpdatePatch): Promise<SessionArchiveRecord>
  deleteArchive?(archiveId: string): Promise<void>
  archiveRawFileUrl?(archiveId: string, role: string): string
  harnessFiles?(signal: AbortSignal): Promise<{ scenario: string; files: HarnessFileEntry[] }>
  harnessFileContent?(filePath: string, signal: AbortSignal): Promise<HarnessFileContent>
  applyProposal?(id: string, note?: string): Promise<{ proposal: HarnessProposal; guide: z.output<typeof kanbanGuide> }>
  rejectProposal?(id: string, note?: string): Promise<HarnessProposal>
}

export { kanbanSourcePath }

async function readKanban(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}
async function writeKanban(url: string, method: 'POST' | 'PUT', body: unknown): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, {
      method, cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      signal: AbortSignal.timeout(15000), headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        'X-Farming-Kanban-Client': 'web',
      },
      body: JSON.stringify(body),
    })
  } catch {
    throw new KanbanWriteError('The write outcome is unknown. Read the current state before making another change. This write will not be retried.', true)
  }
  let data: unknown
  try { data = await response.json() }
  catch {
    if (response.ok) throw new KanbanWriteError('The write response could not be read. Check the current state before making another change.', true)
    throw new KanbanWriteError(`HTTP ${response.status}`, false, response.status)
  }
  if (!response.ok) {
    const error = z.object({ error: z.string().optional() }).safeParse(data)
    throw new KanbanWriteError(error.success && error.data.error || `HTTP ${response.status}`, false, response.status)
  }
  return data
}

export type KanbanBoardRegistry = { ids: string[]; names: Map<string, string>; projectIds: string[]; settings?: z.output<typeof kanbanBoardsResponse> }

export async function readKanbanBoards(signal: AbortSignal, readOnly: boolean): Promise<KanbanBoardRegistry> {
  const response = await readKanban(appPath('/api/kanban/boards'), signal)
  const settings = readOnly ? undefined : kanbanBoardsResponse.parse(response)
  const labels = z.array(kanbanBoardBinding.pick({ id: true, name: true }))
  const listing = settings ?? z.object({ boards: labels, projectBoards: labels.default([]) }).parse(response)
  const boards = [...listing.projectBoards, ...listing.boards]
  return { ids: boards.map(board => board.id), projectIds: listing.projectBoards.map(b => b.id), names: new Map(boards.map(b => [b.id, b.name || b.id])), settings }
}

export async function bindKanbanBoard(id: string, update: z.input<typeof kanbanBoardUpdate>) {
  const path = appPath('/api/kanban/boards/') + kanbanBoardId.parse(id)
  const body = kanbanBoardUpdate.parse(update)
  const result = kanbanBoardBinding.safeParse(await writeKanban(path, 'PUT', body))
  if (!result.success || result.data.id !== id || result.data.version !== body.expected_version + 1 ||
    (body.name !== undefined && result.data.name !== body.name) || result.data.owner !== body.owner || result.data.harness !== body.harness ||
    result.data.projects.length !== body.projects.length || result.data.projects.some((value, i) => value !== body.projects[i]))
    throw new KanbanWriteError('The board response did not match the request. Reload the board list before editing.', true)
  return result.data
}

export function kanbanHttpAdapter(path: string, { readOnly = false, board = '' }: { readOnly?: boolean; board?: string } = {}): KanbanDataAdapter {
  const source = kanbanSourcePath(path)
  const native = source === appPath('/api/kanban')
  const base = board ? source + '/boards/' + board : source
  if (!source || board && (!native || !kanbanBoardId.safeParse(board).success)) throw new Error('Invalid Kanban API path')
  const read = (suffix: string, signal: AbortSignal) => readKanban(base + suffix, signal)
  const write = (suffix: string, method: 'POST' | 'PUT', body: unknown) => writeKanban(base + suffix, method, body)
  async function action(item: KanbanDetail, operation: KanbanMutation | { op: 'doc'; actor: string; type: DocumentKind; body: string }) {
    const parsed = kanbanDetail.safeParse(await write('/items/' + encodeURIComponent(item.id) + '/actions', 'POST', {
      expected_version: item.version, action: operation,
    }))
    if (!parsed.success) throw new KanbanWriteError('The write response did not match the card protocol. Read the current card before making another change.', true)
    const saved = parsed.data
    if (saved.id !== item.id) throw new KanbanWriteError('Card identity mismatch', true)
    return saved
  }
  return {
    ...(native && {
      async agents(signal: AbortSignal, afterOrQuery?: string | { after?: string; status?: string; q?: string; limit?: number }) {
        const params = new URLSearchParams()
        if (typeof afterOrQuery === 'string') {
          if (afterOrQuery) params.set('after', afterOrQuery)
        } else if (afterOrQuery) {
          if (afterOrQuery.after) params.set('after', afterOrQuery.after)
          if (afterOrQuery.status && afterOrQuery.status !== 'all') params.set('status', afterOrQuery.status)
          if (afterOrQuery.q) params.set('q', afterOrQuery.q)
          if (afterOrQuery.limit) params.set('limit', String(afterOrQuery.limit))
        }
        const qs = params.toString()
        return agentDirectory.parse(await read('/agents' + (qs ? '?' + qs : ''), signal))
      },
      async agent(id: string, signal: AbortSignal) {
        const result = directoryAgent.parse(await read('/agents?' + new URLSearchParams({ id }), signal))
        if (result.agent_id !== id) throw new Error('Agent identity mismatch')
        return result
      },
      async replay(signal: AbortSignal) { return kanbanReplay.extend({ recording: replayWindow.optional() }).parse(await read('/replay', signal)) },
      async setMuted(item: KanbanDetail, muted: boolean) {
        const suffix = '/preferences/' + encodeURIComponent(item.id)
        const preference = z.object({ muted: z.boolean(), version: z.number().int().nonnegative() }).parse(await read(suffix, AbortSignal.timeout(15000)))
        const response = z.object({ muted: z.boolean(), version: z.number().int().nonnegative() }).safeParse(await write(suffix, 'PUT', { muted, expected_version: preference.version }))
        if (!response.success) throw new KanbanWriteError('The preference write response was invalid. Refresh before changing it again.', true)
        let result: z.output<typeof kanbanDetail>
        try { result = kanbanDetail.parse(await read('/items/' + encodeURIComponent(item.id), AbortSignal.timeout(15000))) }
        catch { throw new KanbanWriteError('The preference was saved, but the current card could not be loaded. Refresh before changing it again.', true) }
        if (result.id !== item.id) throw new KanbanWriteError('Card identity mismatch', true)
        return result
      },
      ...(!readOnly && { mutate: action }),
      async revisions(id: string, signal: AbortSignal) {
        const result = kanbanRevisions.parse(await read('/items/' + encodeURIComponent(id) + '/revisions', signal))
        if (result.item_id !== id) throw new Error('Card revision identity mismatch')
        return result
      },
      async records(id: string, signal: AbortSignal, after?: string) {
        return kanbanRecords.parse(await read('/items/' + encodeURIComponent(id) + '/records?' + new URLSearchParams({ limit: '50', ...(after ? { after } : {}) }), signal))
      },
      async guides(signal: AbortSignal) { return kanbanGuides.parse(await read('/guides', signal)) },
      ...(!readOnly && {
        async saveGuide(slug: string, update: KanbanGuideUpdate) {
          const saved = kanbanGuide.safeParse(await write('/guides/' + encodeURIComponent(slug), 'PUT', update))
          if (!saved.success || saved.data.slug !== slug) throw new KanbanWriteError('The guide write response was invalid. Read the current guide before making another change.', true)
          return saved.data
        },
      }),
      async reference(path: string, signal: AbortSignal) {
        const result = kanbanGuideReference.parse(await read('/harness-reference?' + new URLSearchParams({ path }), signal))
        if (result.path !== path) throw new Error('Reference identity mismatch')
        return result
      },
      ...(!board && { async harnessOverview(signal: AbortSignal) {
        const response = await fetch(appPath('/api/harness/overview'), {
          cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
          referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return harnessOverviewResponseSchema.parse(await response.json())
      } }),
      async archiveList(query: ArchiveListQueryParams, signal: AbortSignal) {
        const params = new URLSearchParams()
        if (query.scenario && query.scenario !== 'all') params.set('scenario', query.scenario)
        if (query.participation && query.participation !== 'all') params.set('participation', query.participation)
        if (query.provider && query.provider !== 'all') params.set('provider', query.provider)
        if (query.visibility && query.visibility !== 'all') params.set('visibility', query.visibility)
        if (query.curated) params.set('curated', '1')
        if (query.uncurated) params.set('uncurated', '1')
        if (query.tags?.length) params.set('tags', query.tags.join(','))
        if (query.q?.trim()) params.set('q', query.q.trim())
        if (query.sort) params.set('sort', query.sort)
        if (query.offset !== undefined) params.set('offset', String(query.offset))
        if (query.limit !== undefined) params.set('limit', String(query.limit))
        const qs = params.toString()
        const response = await fetch(appPath('/api/session-archives' + (qs ? '?' + qs : '')), {
          cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
          referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return sessionArchiveListResponse.parse(await response.json())
      },
      async archiveDetail(archiveId: string, signal: AbortSignal) {
        const response = await fetch(appPath('/api/session-archives/' + encodeURIComponent(archiveId)), {
          cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
          referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal,
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return sessionArchiveDetailResponse.parse(await response.json())
      },
      archiveRawFileUrl(archiveId: string, role: string) {
        return appPath('/api/session-archives/' + encodeURIComponent(archiveId) + '/files/' + encodeURIComponent(role))
      },
      ...(!readOnly && {
        async updateArchive(archiveId: string, patch: ArchiveUpdatePatch) {
          const response = await fetch(appPath('/api/session-archives/' + encodeURIComponent(archiveId) + '/curation'), {
            method: 'PATCH', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
            signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(patch),
          })
          const data: unknown = await response.json().catch(() => null)
          if (!response.ok) {
            const err = z.object({ error: z.string().optional() }).safeParse(data)
            throw new KanbanWriteError(err.success && err.data.error || `HTTP ${response.status}`)
          }
          return z.object({ archive: sessionArchiveRecord }).parse(data).archive
        },
        async deleteArchive(archiveId: string) {
          const response = await fetch(appPath('/api/session-archives/' + encodeURIComponent(archiveId)), {
            method: 'DELETE', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
            signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' },
          })
          if (!response.ok) {
            const data: unknown = await response.json().catch(() => null)
            const err = z.object({ error: z.string().optional() }).safeParse(data)
            throw new KanbanWriteError(err.success && err.data.error || `HTTP ${response.status}`)
          }
        },
      }),
      ...(!board && !readOnly && {
        async applyProposal(id: string, note = '') {
          const response = await fetch(appPath('/api/harness/proposals/' + encodeURIComponent(id) + '/apply'), {
            method: 'POST', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
            signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ note, updatedBy: 'user' }),
          })
          const data: unknown = await response.json().catch(() => null)
          if (!response.ok) {
            const err = z.object({ error: z.string().optional() }).safeParse(data)
            throw new KanbanWriteError(err.success && err.data.error || `HTTP ${response.status}`)
          }
          return z.object({ proposal: harnessProposalSchema, guide: kanbanGuide }).parse(data)
        },
        async rejectProposal(id: string, note = '') {
          const response = await fetch(appPath('/api/harness/proposals/' + encodeURIComponent(id) + '/reject'), {
            method: 'POST', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
            signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ note }),
          })
          const data: unknown = await response.json().catch(() => null)
          if (!response.ok) {
            const err = z.object({ error: z.string().optional() }).safeParse(data)
            throw new KanbanWriteError(err.success && err.data.error || `HTTP ${response.status}`)
          }
          return harnessProposalSchema.parse(data)
        },
      }),
      ...(!readOnly && {
        ...(board && { async issueTypes(signal: AbortSignal) {
          return boardPrime.parse(await read('/prime', signal)).issue_types || []
        } }),
        async saveDocument(item: KanbanDetail, type: DocumentKind, body: string) {
          return action(item, { op: 'doc', actor: 'user', type, body })
        },
        async create(item: KanbanDetail) {
          await write('/items/' + encodeURIComponent(item.id), 'PUT', { expected_version: 0, item })
        },
      }),
    }),
    async columns(signal) {
      const data = await read('/board', signal)
      return z.object({ columns: z.array(kanbanColumn) }).parse(data).columns
    },
    async item(id, signal) {
      if (!/^[\w-]+$/.test(id)) throw new Error('Invalid card ID')
      const result = kanbanDetail.parse(await read('/items/' + encodeURIComponent(id), signal))
      if (result.id !== id) throw new Error('Card identity mismatch')
      return result
    },
  }
}
