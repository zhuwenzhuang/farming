import { appPath } from '../base-path'
import { kanbanReaderQuery, kanbanSourcePath } from '../../../shared/kanban-reader-location'

export const kanbanSourceStorageKey = 'farming.kanban.source:' + appPath('/')
export const nativeKanbanSource = appPath('/api/kanban')

export function savedKanbanSource(params = new URLSearchParams(window.location.search)) {
  const marker = params.get('kanbanSource')
  if (marker === 'native') return nativeKanbanSource
  if (params.has('board')) return marker === null ? nativeKanbanSource : ''
  const previous: unknown = window.history?.state?.kanbanSource
  let saved = typeof previous === 'string' ? kanbanSourcePath(previous) : null
  try { saved ||= kanbanSourcePath(window.localStorage.getItem(kanbanSourceStorageKey) || '') }
  catch { /* history still works without storage */ }
  // A URL can identify an existing connection, but cannot authorize a new one.
  if (marker !== null) return saved && saved !== nativeKanbanSource && saved === marker ? saved : ''
  return saved || nativeKanbanSource
}

export function currentKanbanReaderQuery() {
  // Share is available before the lazy Kanban page mounts. Resolve legacy
  // URLs now so pinning the same source to history won't invalidate a ticket.
  const params = new URLSearchParams(window.location.search)
  if (!params.has('board') && !params.has('kanbanSource')) {
    const source = savedKanbanSource(params)
    params.set('kanbanSource', source === nativeKanbanSource ? 'native' : source)
  }
  return kanbanReaderQuery(params.toString())
}
