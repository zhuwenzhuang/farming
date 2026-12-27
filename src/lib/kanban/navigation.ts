import { appPath } from '../base-path'
import { replaceInteractionHistoryState } from '../interaction-layer'
import { kanbanReaderQuery } from '../../../shared/kanban-reader-location'

export function atKanban() {
  return location.pathname.replace(/\/$/, '') === appPath('/kanban')
}

export function kanbanUrl(id?: string, board?: string | null, source = 'native') {
  const url = new URL(location.href)
  url.pathname = appPath('/kanban')
  url.searchParams.delete('agent')
  // Explicit board navigation (including an Agent return) replaces the
  // previous reader's source, replay position and guide view together.
  if (board !== undefined) {
    for (const key of new URLSearchParams(kanbanReaderQuery(url.search)).keys()) url.searchParams.delete(key)
    url.searchParams.delete('board')
    url.searchParams.delete('kanbanSource')
    if (board) url.searchParams.set('board', board)
    else url.searchParams.set('kanbanSource', source)
  }
  if (id) url.searchParams.set('id', id)
  else url.searchParams.delete('id')
  url.hash = ''
  return url
}

export function syncKanbanView(open: boolean) {
  if (open === atKanban()) return
  const url = kanbanUrl()
  if (!open) {
    url.pathname = appPath('/')
    // An explicit board belongs to its reader URL, not the next Project the user opens.
    for (const key of new URLSearchParams(kanbanReaderQuery(url.search)).keys()) url.searchParams.delete(key)
  }
  replaceInteractionHistoryState(history.state, url)
}
