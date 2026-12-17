import type { CodeCopy, TranscriptActionKind } from '../copy'

export interface AcpProgressTimelineItem {
  id?: string
  type?: string
  kind?: string
  status?: string
}

export type AcpProgressFlowEntry<T extends AcpProgressTimelineItem> =
  | { kind: 'item'; item: T }
  | { kind: 'group'; id: string; items: T[] }

function actionKind(item: AcpProgressTimelineItem): TranscriptActionKind | null {
  const type = String(item.type || '').trim().toLowerCase()
  const kind = String(item.kind || '').trim().toLowerCase()
  if (type === 'thought' || type === 'progress' || type === 'answer' || type === 'plan' || type === 'question') return null
  if (type === 'patch' || ['edit', 'delete', 'move'].includes(kind)) return 'edit'
  if (kind === 'read' || type === 'file-read' || type === 'read') return 'read'
  if (kind === 'search' || type === 'search' || type === 'web-search') return 'search'
  if (kind === 'execute' || type === 'command') return 'execute'
  if (kind === 'fetch') return 'fetch'
  return 'tool'
}

export function acpActionGroupLabel(items: AcpProgressTimelineItem[], copy: CodeCopy) {
  const counts = new Map<TranscriptActionKind, number>()
  for (const item of items) {
    const kind = actionKind(item)
    if (!kind) continue
    counts.set(kind, (counts.get(kind) || 0) + 1)
  }
  return counts.size ? copy.agentTranscriptActionGroup(counts) : copy.reasoning
}

export function isAcpProgressUpdate(item: AcpProgressTimelineItem) {
  return String(item.type || '').trim().toLowerCase() === 'progress'
}

export function isAcpAnswerSegment(item: AcpProgressTimelineItem) {
  return String(item.type || '').trim().toLowerCase() === 'answer'
}

function isAcpProgressBoundary(item: AcpProgressTimelineItem) {
  const type = String(item.type || '').trim().toLowerCase()
  return type === 'progress' || type === 'answer' || type === 'user-steer' || type === 'error' || type === 'question'
    || type === 'peer-message' || type === 'peer-receipt'
}

function isThoughtItem(item: AcpProgressTimelineItem) {
  return String(item.type || '').trim().toLowerCase() === 'thought'
}

function isUserSteerItem(item: AcpProgressTimelineItem) {
  return String(item.type || '').trim().toLowerCase() === 'user-steer'
}

function hasProgressFeedback<T extends AcpProgressTimelineItem>(segment: AcpProgressFlowEntry<T>[]) {
  return segment.some(entry => (
    entry.kind === 'item'
    && (isAcpProgressUpdate(entry.item) || isAcpAnswerSegment(entry.item))
  ))
}

function surfaceFirstPostSteerThought<T extends AcpProgressTimelineItem>(
  segment: AcpProgressFlowEntry<T>[],
): AcpProgressFlowEntry<T>[] {
  if (hasProgressFeedback(segment)) return segment
  if (segment.some(entry => entry.kind === 'item' && isThoughtItem(entry.item))) return segment

  const result: AcpProgressFlowEntry<T>[] = []
  let surfaced = false
  for (const entry of segment) {
    if (surfaced || entry.kind !== 'group') {
      result.push(entry)
      continue
    }
    const thoughtIndex = entry.items.findIndex(isThoughtItem)
    if (thoughtIndex < 0) {
      result.push(entry)
      continue
    }
    surfaced = true
    const before = entry.items.slice(0, thoughtIndex)
    const thought = entry.items[thoughtIndex]!
    const after = entry.items.slice(thoughtIndex + 1)
    if (before.length > 0) {
      result.push({
        kind: 'group',
        id: `group:${String(before[0]?.id || '')}`,
        items: before,
      })
    }
    result.push({ kind: 'item', item: thought })
    if (after.length > 0) {
      if (after.every(item => actionKind(item) === null)) {
        result.push(...after.map(item => ({ kind: 'item' as const, item })))
      } else {
        result.push({
          kind: 'group',
          id: `group:${String(after[0]?.id || '')}`,
          items: after,
        })
      }
    }
  }
  return result
}

export function acpProgressFlowEntries<T extends AcpProgressTimelineItem>(
  items: T[],
): AcpProgressFlowEntry<T>[] {
  const entries: AcpProgressFlowEntry<T>[] = []
  let evidence: T[] = []
  const flushEvidence = () => {
    if (evidence.length === 0) return
    if (evidence.every(item => actionKind(item) === null)) {
      entries.push(...evidence.map(item => ({ kind: 'item' as const, item })))
      evidence = []
      return
    }
    entries.push({
      kind: 'group',
      id: `group:${String(evidence[0]?.id || '')}`,
      items: evidence,
    })
    evidence = []
  }

  for (const item of items) {
    if (String(item.type || '').trim().toLowerCase() === 'plan') continue
    if (!isAcpProgressBoundary(item)) {
      evidence.push(item)
      continue
    }
    flushEvidence()
    entries.push({ kind: 'item', item })
  }
  flushEvidence()

  const flowed: AcpProgressFlowEntry<T>[] = []
  let afterSteer = false
  let postSteerSegment: AcpProgressFlowEntry<T>[] = []
  const flushPostSteer = () => {
    if (!afterSteer) return
    flowed.push(...surfaceFirstPostSteerThought(postSteerSegment))
    postSteerSegment = []
  }

  for (const entry of entries) {
    if (entry.kind === 'item' && isUserSteerItem(entry.item)) {
      flushPostSteer()
      flowed.push(entry)
      afterSteer = true
      continue
    }
    if (afterSteer) postSteerSegment.push(entry)
    else flowed.push(entry)
  }
  flushPostSteer()
  return flowed
}
