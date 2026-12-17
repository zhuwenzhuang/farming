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

function pushGroupOrThoughtItems<T extends AcpProgressTimelineItem>(
  target: AcpProgressFlowEntry<T>[],
  slice: T[],
) {
  if (slice.length === 0) return
  if (slice.every(item => actionKind(item) === null)) {
    target.push(...slice.map(item => ({ kind: 'item' as const, item })))
    return
  }
  target.push({
    kind: 'group',
    id: `group:${String(slice[0]?.id || '')}`,
    items: slice,
  })
}

function surfacePostSteerThoughts<T extends AcpProgressTimelineItem>(
  segment: AcpProgressFlowEntry<T>[],
): AcpProgressFlowEntry<T>[] {
  if (hasProgressFeedback(segment)) return segment

  // Locate the earliest and latest thought across this post-steer segment.
  // Surfacing both (when distinct) keeps the immediate reaction stable while
  // still revealing the agent's latest reasoning after in-flight tools finish.
  type ThoughtRef = { entryIndex: number; itemIndex: number }
  let firstThought: ThoughtRef | null = null
  let lastThought: ThoughtRef | null = null
  for (let entryIndex = 0; entryIndex < segment.length; entryIndex += 1) {
    const entry = segment[entryIndex]!
    if (entry.kind === 'item') {
      if (isThoughtItem(entry.item)) {
        const ref = { entryIndex, itemIndex: -1 }
        firstThought ??= ref
        lastThought = ref
      }
      continue
    }
    for (let itemIndex = 0; itemIndex < entry.items.length; itemIndex += 1) {
      if (!isThoughtItem(entry.items[itemIndex]!)) continue
      const ref = { entryIndex, itemIndex }
      firstThought ??= ref
      lastThought = ref
    }
  }
  if (!firstThought) return segment

  const splitByEntry = new Map<number, Set<number>>()
  for (const ref of [firstThought, lastThought]) {
    if (!ref || ref.itemIndex < 0) continue
    let indices = splitByEntry.get(ref.entryIndex)
    if (!indices) {
      indices = new Set<number>()
      splitByEntry.set(ref.entryIndex, indices)
    }
    indices.add(ref.itemIndex)
  }
  if (splitByEntry.size === 0) return segment

  const result: AcpProgressFlowEntry<T>[] = []
  for (let entryIndex = 0; entryIndex < segment.length; entryIndex += 1) {
    const entry = segment[entryIndex]!
    const indices = splitByEntry.get(entryIndex)
    if (!indices || entry.kind !== 'group') {
      result.push(entry)
      continue
    }
    const sorted = [...indices].sort((a, b) => a - b)
    let cursor = 0
    for (const splitIndex of sorted) {
      pushGroupOrThoughtItems(result, entry.items.slice(cursor, splitIndex))
      result.push({ kind: 'item', item: entry.items[splitIndex]! })
      cursor = splitIndex + 1
    }
    pushGroupOrThoughtItems(result, entry.items.slice(cursor))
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
    flowed.push(...surfacePostSteerThoughts(postSteerSegment))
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
