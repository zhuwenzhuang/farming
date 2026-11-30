import { appPath } from '../base-path'
import { replaceInteractionHistoryState } from '../interaction-layer'

export function atKanban() {
  return location.pathname.replace(/\/$/, '') === appPath('/kanban')
}

export function kanbanUrl(id?: string) {
  const url = new URL(location.href)
  url.pathname = appPath('/kanban')
  url.searchParams.delete('agent')
  if (id) url.searchParams.set('id', id)
  else url.searchParams.delete('id')
  url.hash = ''
  return url
}

export function syncKanbanView(open: boolean) {
  if (open === atKanban()) return
  const url = kanbanUrl()
  if (!open) url.pathname = appPath('/')
  replaceInteractionHistoryState(history.state, url)
}
