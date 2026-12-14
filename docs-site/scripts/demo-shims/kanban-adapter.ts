export class KanbanWriteError extends Error {
  constructor(message: string, readonly uncertain = false) {
    super(message)
  }
}

export function kanbanSourcePath(input: string) {
  const path = input.trim().replace(/\/$/, '')
  return /^\/(?:[\w-]+\/)*kanban$/.test(path) ? path : null
}

export const kanbanRecords = {}
export const kanbanRevisions = {}
