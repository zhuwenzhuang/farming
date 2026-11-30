import type { DocumentKind } from './document-editor'
import { appPath } from '../base-path'
import { z } from 'zod'
import { agentDirectory, directoryAgent, kanbanColumn, kanbanDetail, kanbanReplay, type KanbanReplay, type KanbanColumn, type KanbanDetail } from '../../../shared/kanban.ts'
export type { KanbanColumn, KanbanDetail, KanbanStage, KanbanStageBudget } from '../../../shared/kanban.ts'

export interface KanbanDataAdapter {
  columns(signal: AbortSignal): Promise<KanbanColumn[]>
  item(id: string, signal: AbortSignal): Promise<KanbanDetail>
  replay?(signal: AbortSignal): Promise<KanbanReplay>
  agents?(signal: AbortSignal, after?: string): Promise<z.output<typeof agentDirectory>>
  agent?(id: string, signal: AbortSignal): Promise<z.output<typeof directoryAgent>>
  saveDocument?(item: KanbanDetail, type: DocumentKind, body: string): Promise<KanbanDetail>
  create?(item: KanbanDetail): Promise<void>
}

/** A path on the current gateway keeps authentication with the original service. */
export function kanbanSourcePath(input: string) {
  const path = input.trim().replace(/\/$/, '')
  return /^\/(?:[\w-]+\/)*kanban$/.test(path) ? path : null
}

export function kanbanHttpAdapter(path: string): KanbanDataAdapter {
  const base = kanbanSourcePath(path)
  if (!base) throw new Error('Invalid Kanban API path')
  async function read(suffix: string, signal: AbortSignal): Promise<unknown> {
    const response = await fetch(base + suffix, {
      cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  }
  return {
    ...(base === appPath('/api/kanban') && {
      async agents(signal: AbortSignal, after?: string) {
        return agentDirectory.parse(await read('/agents' + (after ? '?' + new URLSearchParams({ after }) : ''), signal))
      },
      async agent(id: string, signal: AbortSignal) {
        const result = directoryAgent.parse(await read('/agents?' + new URLSearchParams({ id }), signal))
        if (result.agent_id !== id) throw new Error('Agent identity mismatch')
        return result
      },
      async replay(signal: AbortSignal) { return kanbanReplay.parse(await read('/replay', signal)) },
      async saveDocument(item: KanbanDetail, type: DocumentKind, body: string) {
        const response = await fetch(base + '/items/' + encodeURIComponent(item.id) + '/actions', {
          method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
          signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expected_version: item.version, action: { op: 'doc', actor: 'user', type, body } }),
        })
        if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`)
        const saved = kanbanDetail.parse(await response.json())
        if (saved.id !== item.id) throw new Error('Card identity mismatch')
        return saved
      },
      async create(item: KanbanDetail) {
        const res = await fetch(base + '/items/' + encodeURIComponent(item.id), {
          method: 'PUT', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
          signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expected_version: 0, item }),
        })
        if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`)
      },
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
