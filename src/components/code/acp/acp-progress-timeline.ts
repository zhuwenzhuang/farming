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
  return entries
}
