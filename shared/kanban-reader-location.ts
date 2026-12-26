import { kanbanBoardId } from './kanban-boards'

const readerKeys = new Set(['board', 'kanbanSource', 'id', 'replay', 'recording', 'event', 'frame', 'at', 'speed', 'mode', 'active', 'milestones', 'idle', 'view', 'tag', 'since', 'until', 'zoom'])

/** A path on the current gateway keeps authentication with the original service. */
export function kanbanSourcePath(input: string) {
  const path = input.trim().replace(/\/$/, '')
  return /^\/(?:[\w-]+\/)*kanban$/.test(path) ? path : null
}

export function kanbanReaderQuery(input: unknown): string {
  if (typeof input !== 'string' || input.length > 4096) return ''
  const source = new URLSearchParams(input)
  const target = new URLSearchParams()
  for (const [key, value] of source) {
    // Never strip a board or source constraint while forwarding its card ID.
    if (key === 'board' && !kanbanBoardId.safeParse(value).success) return ''
    if (key === 'kanbanSource' && (value.length > 256 || value !== 'native' && kanbanSourcePath(value) !== value)) return ''
    if (!readerKeys.has(key) || value.length > 256 || value.includes('\0') || target.has(key)) continue
    if (key === 'id' && !/^[\w-]{1,128}$/.test(value)) continue
    target.set(key, value)
  }
  return target.toString()
}
