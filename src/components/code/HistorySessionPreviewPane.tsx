import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { appPath } from '@/lib/base-path'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import type { WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import { ChatWidthToggle } from './AgentWorkPane'
import { AcpTranscriptPane } from './acp/AcpTranscriptPane'
import { agentSessionId } from './model'
import { projectAcpTranscript, type AgentTranscript, type AgentTranscriptTurn } from './acp/acp-entry-projection'
import type { CodeCopy } from './copy'
import type { ShareNoticeAnchor } from './share-notice'
import { SessionTags } from './SessionTags'
import type { AgentSessionHistoryItem } from './types'
import type { SessionCuration } from '../../../shared/session-curation'

export interface HistorySessionPreviewTarget {
  provider: string
  sessionId: string
  providerHomeId?: string
  title?: string
  workspace?: string
  session?: AgentSessionHistoryItem
}

interface OfflineTranscriptApiResponse {
  followRevision?: string
  observed?: { sessionId: string; entries: unknown[]; transcriptTransportTruncatedEntries?: number; transcriptTransportOmittedEntries?: number }
  tags?: string[]
  note?: string
  provider: string
  providerName: string
  sessionId: string
  providerHomeId: string
  title: string
  workspace: string
  updatedAt: string
  format: 'acp' | 'turns'
  session?: unknown
  transcript?: AgentTranscript
  hasMore: boolean
  nextCursor: string | null
  error?: string
}

function normalizeTurnsTranscript(raw: AgentTranscript | undefined, sessionId: string): AgentTranscript {
  const turns: AgentTranscriptTurn[] = Array.isArray(raw?.turns)
    ? raw.turns.map((turn, index) => ({
        ...turn,
        id: String(turn.id || `turn-${index}`),
        userMessage: String(turn.userMessage || ''),
        finalMessage: String(turn.finalMessage || ''),
        startedAt: typeof turn.startedAt === 'number' ? turn.startedAt : null,
        completedAt: typeof turn.completedAt === 'number' ? turn.completedAt : null,
        durationMs: typeof turn.durationMs === 'number' ? turn.durationMs : null,
        status: String(turn.status || 'completed'),
        processItems: Array.isArray(turn.processItems) ? turn.processItems : [],
      }))
    : []
  return {
    available: true,
    sessionId,
    state: 'idle',
    truncated: Boolean(raw?.truncated),
    turns,
  }
}

function projectOfflinePage(payload: OfflineTranscriptApiResponse): AgentTranscript {
  if (payload.format === 'acp' && payload.session) {
    return projectAcpTranscript(payload.session, { maxTurns: Number.MAX_SAFE_INTEGER })
  }
  const transcript = normalizeTurnsTranscript(payload.transcript, payload.sessionId)
  const tail = transcript.turns[transcript.turns.length - 1]
  const read = payload.observed
  if (!read || read.sessionId !== payload.sessionId || !tail?.userMessage || tail.status !== 'inProgress'
    || read.transcriptTransportTruncatedEntries || read.transcriptTransportOmittedEntries) return transcript
  // The file supplies turn identity, time and terminal state. A detached ACP
  // replay supplies the same typed actions and progress as the live composer.
  const active = projectAcpTranscript({ ...read, state: 'working' }, { maxTurns: 1 }).turns[0]
  if (!active || active.userMessage !== tail.userMessage || active.finalMessage) return transcript
  const progress = active.processItems.filter(item => item.type === 'progress')
  const saved = tail.processItems.filter(item => item.type === 'progress')
  // Short prompts like “继续” repeat. Never replace tools or import another
  // turn's progress on prompt equality alone.
  if (!saved.length || !saved.every((item, index) => item.detail && progress[index]?.detail?.startsWith(item.detail))) return transcript
  let index = 0
  tail.processItems = tail.processItems.map(item => item.type === 'progress'
    ? { ...item, detail: progress[index++]?.detail ?? item.detail } : item)
  tail.processItems.push(...progress.slice(saved.length))
  return transcript
}

const MAX_EMPTY_WINDOW_HOPS = 4

// Each History surface owns its own reader, even when multiple tabs show the same session.
export const HistoryWriterContext = createContext<(pending: string | null) => void>(() => {})

function mergeTurnItems<T extends { id: string }>(
  olderItems: T[] | undefined,
  currentItems: T[] | undefined,
  keyPrefix: string,
  getDedupeKey: (item: T) => string,
): T[] | undefined {
  const older = Array.isArray(olderItems) ? olderItems : []
  const current = Array.isArray(currentItems) ? currentItems : []
  if (older.length === 0 && current.length === 0) return currentItems
  const seenKeys = new Set<string>()
  const seenIds = new Set<string>()
  const merged: T[] = []
  let seq = 1
  for (const item of [...older, ...current]) {
    const dedupeKey = getDedupeKey(item)
    if (dedupeKey && seenKeys.has(dedupeKey)) continue
    if (dedupeKey) seenKeys.add(dedupeKey)
    let id = item.id || `${keyPrefix}-${seq}`
    while (seenIds.has(id)) {
      seq += 1
      id = `${keyPrefix}-${seq}`
    }
    seenIds.add(id)
    merged.push(id === item.id ? item : { ...item, id })
  }
  return merged
}

function acpEntryStableKey(entry: unknown): string {
  if (!entry || typeof entry !== 'object') return ''
  const rec = entry as Record<string, unknown>
  if (typeof rec.id === 'string' && rec.id) return `id:${rec.id}`
  if (typeof rec.toolCallId === 'string' && rec.toolCallId) return `tool:${String(rec.type || '')}:${rec.toolCallId}`
  if (typeof rec.messageId === 'string' && rec.messageId) return `msg:${String(rec.type || '')}:${rec.messageId}`
  return ''
}

function mergeDistinctTextBlocks(olderValue: unknown, currentValue: unknown): string {
  const olderText = typeof olderValue === 'string' ? olderValue.trim() : ''
  const currentText = typeof currentValue === 'string' ? currentValue.trim() : ''
  if (olderText && currentText && olderText !== currentText && !currentText.includes(olderText)) {
    return `${olderText}\n\n${currentText}`
  }
  return currentText || olderText
}

function mergeDistinctUnknownList(
  olderValue: unknown,
  currentValue: unknown,
  keyOf: (item: unknown) => string,
  preferNewer = false,
): unknown[] | undefined {
  const olderList = Array.isArray(olderValue) ? olderValue : []
  const currentList = Array.isArray(currentValue) ? currentValue : []
  if (olderList.length === 0 && currentList.length === 0) return undefined
  const indexByKey = new Map<string, number>()
  const merged: unknown[] = []
  for (const item of [...olderList, ...currentList]) {
    const key = keyOf(item)
    const existingIndex = key ? indexByKey.get(key) : undefined
    if (existingIndex !== undefined) {
      if (preferNewer) merged[existingIndex] = item
      continue
    }
    if (key) indexByKey.set(key, merged.length)
    merged.push(item)
  }
  return merged
}

function mergeOlderAcpToolEntry(
  older: Record<string, unknown>,
  current: Record<string, unknown>,
): Record<string, unknown> {
  const newerKind = typeof current.kind === 'string' && current.kind && current.kind !== 'other'
    ? current.kind
    : undefined
  const mergedLocations = mergeDistinctUnknownList(older.locations, current.locations, item => {
    if (!item || typeof item !== 'object') return String(item)
    const rec = item as Record<string, unknown>
    return [
      String(rec.path || ''),
      String(rec.line ?? rec.lineNumber ?? ''),
      String(rec.column ?? ''),
      String(rec.endLineNumber ?? ''),
      String(rec.endColumn ?? ''),
    ].join('\0')
  })
  const mergedContent = mergeDistinctUnknownList(older.content, current.content, item => {
    try { return JSON.stringify(item) } catch { return '' }
  })
  const mergedChanges = mergeDistinctUnknownList(older.transcriptChanges, current.transcriptChanges, item => {
    if (!item || typeof item !== 'object') return ''
    const rec = item as Record<string, unknown>
    return `${String(rec.path || '')}\0${String(rec.kind || '')}`
  }, true)
  const mergedTranscriptDetail = mergeDistinctTextBlocks(older.transcriptDetail, current.transcriptDetail)
  const mergedPatchSummary = mergeDistinctTextBlocks(older.transcriptPatchSummary, current.transcriptPatchSummary)
  return {
    ...older,
    ...current,
    title: (typeof current.title === 'string' && current.title) ? current.title : older.title,
    name: (typeof current.name === 'string' && current.name) ? current.name : older.name,
    kind: newerKind ?? older.kind ?? current.kind,
    status: (typeof current.status === 'string' && current.status) ? current.status : older.status,
    rawInput: current.rawInput !== undefined ? current.rawInput : older.rawInput,
    rawOutput: current.rawOutput !== undefined ? current.rawOutput : older.rawOutput,
    ...(older.transcriptDetail !== undefined || current.transcriptDetail !== undefined
      ? { transcriptDetail: mergedTranscriptDetail }
      : {}),
    ...(older.transcriptDetailTruncated === true || current.transcriptDetailTruncated === true
      ? { transcriptDetailTruncated: true }
      : {}),
    ...(older.transcriptPatchSummary !== undefined || current.transcriptPatchSummary !== undefined
      ? { transcriptPatchSummary: mergedPatchSummary }
      : {}),
    ...(mergedChanges ? { transcriptChanges: mergedChanges } : {}),
    ...(older.generatedMedia === true || current.generatedMedia === true ? { generatedMedia: true } : {}),
    ...(older.explicitOutputMedia === true || current.explicitOutputMedia === true ? { explicitOutputMedia: true } : {}),
    ...(mergedLocations ? { locations: mergedLocations } : {}),
    ...(mergedContent ? { content: mergedContent } : {}),
    nativeTerminal: current.nativeTerminal ?? older.nativeTerminal,
    toolReviewDetail: current.toolReviewDetail ?? older.toolReviewDetail,
    _meta: current._meta ?? older._meta,
  }
}

function mergeOlderAcpSession(
  olderSession: Record<string, unknown>,
  currentSession: Record<string, unknown>,
  truncated: boolean,
): Record<string, unknown> {
  const olderEntries = Array.isArray(olderSession.entries) ? olderSession.entries : []
  const currentEntries = Array.isArray(currentSession.entries) ? currentSession.entries : []
  const currentByKey = new Map<string, { index: number; entry: Record<string, unknown> }>()
  currentEntries.forEach((entry, index) => {
    const key = acpEntryStableKey(entry)
    if (key && entry && typeof entry === 'object') {
      currentByKey.set(key, { index, entry: entry as Record<string, unknown> })
    }
  })
  const consumedCurrentIndices = new Set<number>()
  const prefix: unknown[] = []
  for (const entry of olderEntries) {
    const key = acpEntryStableKey(entry)
    const matched = key ? currentByKey.get(key) : undefined
    if (!matched) {
      prefix.push(entry)
      continue
    }
    const olderRec = entry && typeof entry === 'object' ? entry as Record<string, unknown> : null
    if (olderRec?.type === 'tool' && matched.entry.type === 'tool') {
      prefix.push(mergeOlderAcpToolEntry(olderRec, matched.entry))
      consumedCurrentIndices.add(matched.index)
    }
  }
  const remainingCurrent = currentEntries.filter((_, index) => !consumedCurrentIndices.has(index))
  return {
    ...currentSession,
    truncated,
    entries: [...prefix, ...remainingCurrent],
  }
}

const SYNTHETIC_PROCESS_ID_RE = /-process-\d+$/

function mergeComplementaryProcessItem(
  older: AgentTranscriptTurn['processItems'][number],
  current: AgentTranscriptTurn['processItems'][number],
): AgentTranscriptTurn['processItems'][number] {
  const genericCurrentTitle = !current.title || current.title === 'Used tool' || current.title === 'Tool output'
  const title = genericCurrentTitle && older.title ? older.title : (current.title || older.title)
  const type = current.type && current.type !== 'tool-output' ? current.type : (older.type || current.type)
  const olderDetail = older.detail || ''
  const currentDetail = current.detail || ''
  const detail = olderDetail && currentDetail && olderDetail !== currentDetail && !currentDetail.includes(olderDetail)
    ? `${olderDetail}\n\n${currentDetail}`
    : (currentDetail || olderDetail)
  const olderLocations = Array.isArray(older.locations) ? older.locations : []
  const currentLocations = Array.isArray(current.locations) ? current.locations : []
  const locations = olderLocations.length > 0 || currentLocations.length > 0
    ? [...olderLocations, ...currentLocations].filter((loc, idx, all) => (
        all.findIndex(other => other.path === loc.path && other.lineNumber === loc.lineNumber && other.column === loc.column) === idx
      ))
    : undefined
  return {
    ...older,
    ...current,
    type,
    title,
    detail,
    status: current.status || older.status,
    images: mergeTurnItems(older.images, current.images, 'process-image', item => item.url || item.id),
    audios: mergeTurnItems(older.audios, current.audios, 'process-audio', item => item.url || item.id),
    files: mergeTurnItems(older.files, current.files, 'process-file', item => item.uri || item.name || item.id),
    ...(locations ? { locations } : {}),
  }
}

function mergeSplitTurn(olderTurn: AgentTranscriptTurn, currentTurn: AgentTranscriptTurn): AgentTranscriptTurn {
  const currentProcessItems = [...currentTurn.processItems]
  const currentIndexById = new Map(currentProcessItems.map((item, index) => [item.id, index]))
  const consumedCurrentIndices = new Set<number>()
  const usedIds = new Set(currentProcessItems.map(item => item.id))
  const olderProcessItems: AgentTranscriptTurn['processItems'] = []
  let syntheticSeq = 1
  for (const item of olderTurn.processItems) {
    const existingIndex = currentIndexById.get(item.id)
    const existing = existingIndex !== undefined ? currentProcessItems[existingIndex] : undefined
    if (existingIndex === undefined || !existing) {
      // Deduplicate identical citation items extracted from both agent_message and task_complete.last_agent_message.
      if (
        item.type === 'citation'
        && currentProcessItems.some((candidate, idx) => !consumedCurrentIndices.has(idx)
          && candidate.type === 'citation'
          && candidate.title === item.title
          && candidate.detail === item.detail)
      ) {
        continue
      }
      usedIds.add(item.id)
      olderProcessItems.push(item)
      continue
    }
    const isSyntheticCollision = SYNTHETIC_PROCESS_ID_RE.test(item.id)
      && (existing.type !== item.type || existing.title !== item.title || existing.detail !== item.detail)
    if (!isSyntheticCollision) {
      // Keep the merged call at its original invocation order from the older page.
      olderProcessItems.push(mergeComplementaryProcessItem(item, existing))
      consumedCurrentIndices.add(existingIndex)
      continue
    }
    let uniqueId = `${item.id}-earlier-${syntheticSeq}`
    while (usedIds.has(uniqueId)) {
      syntheticSeq += 1
      uniqueId = `${item.id}-earlier-${syntheticSeq}`
    }
    usedIds.add(uniqueId)
    olderProcessItems.push({ ...item, id: uniqueId })
  }
  const remainingCurrentProcessItems = currentProcessItems.filter((_, index) => !consumedCurrentIndices.has(index))
  return {
    ...olderTurn,
    ...currentTurn,
    userMessage: olderTurn.userMessage || currentTurn.userMessage,
    finalMessage: currentTurn.finalMessage || olderTurn.finalMessage,
    startedAt: olderTurn.startedAt ?? currentTurn.startedAt,
    completedAt: currentTurn.completedAt ?? olderTurn.completedAt,
    durationMs: currentTurn.durationMs ?? olderTurn.durationMs,
    status: currentTurn.status || olderTurn.status,
    userImages: mergeTurnItems(olderTurn.userImages, currentTurn.userImages, 'user-image', item => item.url || item.id),
    resultImages: mergeTurnItems(olderTurn.resultImages, currentTurn.resultImages, 'result-image', item => item.url || item.id),
    userAudios: mergeTurnItems(olderTurn.userAudios, currentTurn.userAudios, 'user-audio', item => item.url || item.id),
    userFiles: mergeTurnItems(olderTurn.userFiles, currentTurn.userFiles, 'user-file', item => item.uri || item.name || item.id),
    processItems: [...olderProcessItems, ...remainingCurrentProcessItems],
  }
}

const SYNTHETIC_TURN_ID_RE = /^turn-(?:synth-[a-f0-9]+-\d+|\d+-[a-z0-9]+)$/i

function turnHasUserInput(turn: AgentTranscriptTurn): boolean {
  return Boolean(
    turn.userMessage
    || (Array.isArray(turn.userImages) && turn.userImages.length > 0)
    || (Array.isArray(turn.userAudios) && turn.userAudios.length > 0)
    || (Array.isArray(turn.userFiles) && turn.userFiles.length > 0),
  )
}

function canBridgeSyntheticBoundary(olderTurn: AgentTranscriptTurn, currentTurn: AgentTranscriptTurn): boolean {
  if (turnHasUserInput(currentTurn)) return false
  // A split right before task_complete(turn_id, last_agent_message) leaves the older synthetic turn
  // auto-completed (without completedAt) and the newer page with a headless echo of the same finalMessage
  // (plus any memory-citation items extracted from last_agent_message).
  if (
    SYNTHETIC_TURN_ID_RE.test(olderTurn.id)
    && olderTurn.completedAt == null
    && olderTurn.status !== 'interrupted'
    && currentTurn.processItems.every(item => item.type === 'citation')
    && Boolean(olderTurn.finalMessage)
    && olderTurn.finalMessage === currentTurn.finalMessage
  ) {
    return true
  }
  if (olderTurn.status !== 'inProgress' || olderTurn.completedAt != null) return false
  if (SYNTHETIC_TURN_ID_RE.test(olderTurn.id) && !olderTurn.finalMessage) {
    return true
  }
  if (SYNTHETIC_TURN_ID_RE.test(currentTurn.id) && !olderTurn.finalMessage) {
    return true
  }
  return false
}

function mergeSplitTurnWithPreferredId(olderTurn: AgentTranscriptTurn, currentTurn: AgentTranscriptTurn): AgentTranscriptTurn {
  const merged = mergeSplitTurn(olderTurn, currentTurn)
  const preferredId = !SYNTHETIC_TURN_ID_RE.test(olderTurn.id) && SYNTHETIC_TURN_ID_RE.test(currentTurn.id)
    ? olderTurn.id
    : currentTurn.id
  return preferredId === merged.id ? merged : { ...merged, id: preferredId }
}

function mergeOlderTranscript(
  older: AgentTranscript,
  current: AgentTranscript | null,
  hasMoreBefore: boolean,
): AgentTranscript {
  if (!current) return { ...older, hasMoreBefore }
  if (older.turns.length === 0) {
    return {
      ...current,
      hasMoreBefore,
      truncated: older.truncated,
    }
  }
  const restTurns = [...current.turns]
  const usedIds = new Set(restTurns.map(turn => turn.id))
  const prefix: AgentTranscriptTurn[] = []
  let syntheticDisambigSeq = 1
  for (let idx = 0; idx < older.turns.length; idx += 1) {
    const turn = older.turns[idx]
    if (!turn) continue
    const isLastOlder = idx === older.turns.length - 1
    // When the trailing older turn is synthetic and bridges directly into restTurns[0],
    // resolve that boundary before matching later synthetic IDs in restTurns.
    if (isLastOlder && SYNTHETIC_TURN_ID_RE.test(turn.id) && restTurns[0] && canBridgeSyntheticBoundary(turn, restTurns[0])) {
      restTurns[0] = mergeSplitTurnWithPreferredId(turn, restTurns[0])
      continue
    }
    const matchIndex = restTurns.findIndex(existing => existing.id === turn.id)
    if (matchIndex >= 0) {
      const matchedTurn = restTurns[matchIndex]!
      // Two distinct ID-less turns on different pages (for example repeated "continue" -> "Done")
      // can receive the same per-page synthetic ID; keep both instead of collapsing them.
      if (SYNTHETIC_TURN_ID_RE.test(turn.id) && turnHasUserInput(turn) && turnHasUserInput(matchedTurn)) {
        let uniqueId = `${turn.id}-p${syntheticDisambigSeq}`
        while (usedIds.has(uniqueId)) {
          syntheticDisambigSeq += 1
          uniqueId = `${turn.id}-p${syntheticDisambigSeq}`
        }
        usedIds.add(uniqueId)
        prefix.push({ ...turn, id: uniqueId })
        continue
      }
      // Stitch any intervening headless synthetic fragments together with the matched turn
      // so 3+ page Codex turns never discard their prompt or split mid-turn calls.
      const intervening = restTurns.slice(0, matchIndex)
      const allHeadlessSynthetic = intervening.every(
        item => SYNTHETIC_TURN_ID_RE.test(item.id) && !turnHasUserInput(item),
      )
      if (matchIndex === 0 || allHeadlessSynthetic) {
        let stitched = turn
        for (const middle of intervening) stitched = mergeSplitTurnWithPreferredId(stitched, middle)
        stitched = mergeSplitTurnWithPreferredId(stitched, matchedTurn)
        restTurns.splice(0, matchIndex + 1, stitched)
      }
      continue
    }
    if (isLastOlder && restTurns[0] && canBridgeSyntheticBoundary(turn, restTurns[0])) {
      restTurns[0] = mergeSplitTurnWithPreferredId(turn, restTurns[0])
      continue
    }
    usedIds.add(turn.id)
    prefix.push(turn)
  }
  return {
    ...current,
    hasMoreBefore,
    truncated: older.truncated,
    turns: [...prefix, ...restTurns],
  }
}

interface HistorySessionPreviewPaneProps {
  target: HistorySessionPreviewTarget
  readOnly: boolean
  showBackAction?: boolean
  language: string
  onBack: () => void
  onReconnect?: () => void
  occupiedIssue?: { title: string; help: string }
  composer?: ReactNode
  stickyTurnPromptEnabled?: boolean
  workspaceRootId?: string
  resolveWorkspaceRoot?: (workspace: string) => { workspaceRoot: string; workspaceRootId: string; workspaceRootSubpath?: string } | undefined
  onOpenWorkspaceFilePath?: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onOpenUrlInFarming?: (url: string) => void
  onQuoteSelection?: (text: string) => void
  onCopyReadOnlyShareLink?: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  copy: CodeCopy
}

export function HistorySessionPreviewPane({
  target,
  readOnly,
  showBackAction = false,
  language,
  onBack,
  onReconnect,
  occupiedIssue,
  composer,
  stickyTurnPromptEnabled,
  workspaceRootId,
  resolveWorkspaceRoot,
  onOpenWorkspaceFilePath,
  onOpenUrlInFarming,
  onQuoteSelection,
  onCopyReadOnlyShareLink,
  copy,
}: HistorySessionPreviewPaneProps) {
  const [transcript, setTranscript] = useState<AgentTranscript | null>(null)
  const visibleTranscript = useRef(transcript)
  visibleTranscript.current = transcript
  const acpSessionRef = useRef<Record<string, unknown> | null>(null)
  const [meta, setMeta] = useState<{
    title: string
    providerName: string
    workspace: string
    updatedAt: string
  }>({
    title: target.title || `${target.provider} ${target.sessionId.slice(0, 8)}`,
    providerName: target.provider,
    workspace: target.session?.cwd || target.workspace || '',
    updatedAt: '',
  })
  const [hasMore, setHasMore] = useState(false)
  const [curation, setCuration] = useState<SessionCuration | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const latest = useRef({ revision: '', depth: 0, observed: false })
  const firstBoundary = useRef<string | null>(null)
  const [pendingSend, setPendingSend] = useState<string | null>(null)
  const [followError, setFollowError] = useState(false)
  const following = useRef<AbortController | null>(null)
  const changeWriter = useCallback((pending: string | null) => {
    if (pending !== null) following.current?.abort()
    setPendingSend(pending)
  }, [])
  const targetFallbackRef = useRef({
    title: target.title,
    cwd: target.session?.cwd,
    workspace: target.workspace,
    tags: target.session?.tags,
    note: target.session?.note,
  })
  targetFallbackRef.current = {
    title: target.title,
    cwd: target.session?.cwd,
    workspace: target.workspace,
    tags: target.session?.tags,
    note: target.session?.note,
  }
  const surface = useRef<HTMLDivElement>(null)
  useInteractionLayer({
    enabled: !!composer,
    elements: () => [surface.current],
    onDismiss: onBack,
    dismissOnPointerOutside: false,
  })
  const zh = language === 'zh' || language === 'zh-CN'

  const fetchPage = useCallback(async (cursor: string | null, prepend: boolean, refresh = false) => {
    if (refresh && abortRef.current) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    if (refresh) following.current = controller
    else if (prepend) setLoadingOlder(true)
    else {
      setLoading(true)
      setError('')
    }
    try {
      let currentCursor = cursor
      let lastPayload: OfflineTranscriptApiResponse | null = null
      let projected: AgentTranscript | null = null
      let nextHasMore = false
      let mergedAcpSession: Record<string, unknown> | null = prepend ? acpSessionRef.current : null
      let revision = ''
      let pages = 0
      let boundary: string | null = null
      // Rebuild the visible suffix atomically. A moving JSONL boundary can split a
      // turn at a different tool, so appending overlapping snapshots duplicates it.
      const depth = refresh ? latest.current.depth : 1
      for (let hop = 0; hop < depth + MAX_EMPTY_WINDOW_HOPS; hop += 1) {
        const params = new URLSearchParams({ maxTurns: '24' })
        if (target.providerHomeId && target.providerHomeId !== 'default') {
          params.set('providerHomeId', target.providerHomeId)
        }
        if (currentCursor) params.set('cursor', currentCursor)
        if (refresh && !currentCursor) {
          if (latest.current.observed) params.set('after', latest.current.revision)
          params.set('observe', '1')
        }
        const url = appPath(
          `/api/agent-sessions/${encodeURIComponent(target.provider)}/${encodeURIComponent(target.sessionId)}/transcript?${params.toString()}`,
        )
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
        const response = await fetch(url, { signal })
        signal.throwIfAborted()
        if (refresh && response.status === 204) {
          setFollowError(false)
          return
        }
        const payload = await response.json().catch(() => null) as OfflineTranscriptApiResponse | null
        signal.throwIfAborted()
        if (!response.ok || !payload || payload.provider !== target.provider || payload.sessionId !== target.sessionId
          || (payload.providerHomeId || 'default') !== (target.providerHomeId || 'default')
          || !(payload.format === 'acp' && payload.session || payload.format === 'turns' && Array.isArray(payload.transcript?.turns))) {
          throw new Error((!response.ok && payload?.error) || (zh ? '无法读取历史会话记录' : 'Failed to load session transcript'))
        }
        if (!lastPayload) {
          revision = payload.followRevision || ''
          boundary = payload.nextCursor || null
        }
        else if (refresh && payload.followRevision !== revision) return
        pages++
        lastPayload = payload
        nextHasMore = Boolean(payload.hasMore && payload.nextCursor)
        if (payload.format === 'acp' && payload.session && typeof payload.session === 'object') {
          const incomingSession = payload.session as Record<string, unknown>
          mergedAcpSession = mergedAcpSession
            ? mergeOlderAcpSession(incomingSession, mergedAcpSession, nextHasMore)
            : incomingSession
          const incomingEntries = Array.isArray(incomingSession.entries) ? incomingSession.entries : []
          projected = { ...projectAcpTranscript(mergedAcpSession, { maxTurns: Number.MAX_SAFE_INTEGER }), hasMoreBefore: nextHasMore }
          const pageHasContent = prepend ? incomingEntries.length > 0 : projected.turns.length > 0
          if ((pageHasContent && pages >= depth) || !nextHasMore || !payload.nextCursor) break
        } else {
          projected = mergeOlderTranscript(projectOfflinePage(payload), projected, nextHasMore)
          // A byte cursor identifies the same file and offset. When a complete
          // turn still begins there, keep previously paged history and its anchor.
          const head = projected.turns[0]
          if (refresh && depth > 1 && pages === 1 && boundary && boundary === firstBoundary.current
            && head?.id && !SYNTHETIC_TURN_ID_RE.test(head.id) && turnHasUserInput(head)) {
            const previous = visibleTranscript.current
            const index = previous?.turns.findIndex(turn => turn.id === head.id && turn.userMessage === head.userMessage) ?? -1
            if (previous && index >= 0) {
              latest.current.revision = revision
              latest.current.observed = true
              setFollowError(false)
              setTranscript({ ...previous, turns: [...previous.turns.slice(0, index), ...projected.turns] })
              return
            }
          }
          if ((projected.turns.length > 0 && pages >= depth) || !nextHasMore || !payload.nextCursor) break
        }
        currentCursor = payload.nextCursor
      }
      if (!lastPayload || !projected) return
      if (refresh && !projected.turns.length && nextHasMore) return
      if (prepend) latest.current.depth += pages
      else {
        latest.current = { revision, depth: pages, observed: refresh }
        firstBoundary.current = boundary
      }
      setFollowError(false)
      const fallback = targetFallbackRef.current
      if (!prepend) {
        setCuration({ tags: lastPayload.tags || fallback.tags || [], note: lastPayload.note ?? fallback.note ?? '' })
        setMeta({
          title: fallback.title || lastPayload.title || `${lastPayload.providerName} ${lastPayload.sessionId.slice(0, 8)}`,
          providerName: lastPayload.providerName || target.provider,
          workspace: fallback.cwd || fallback.workspace || lastPayload.workspace || '',
          updatedAt: lastPayload.updatedAt || '',
        })
      } else {
        setMeta(prev => ({
          ...prev,
          workspace: prev.workspace || fallback.cwd || fallback.workspace || lastPayload.workspace || '',
        }))
      }
      setHasMore(nextHasMore)
      setNextCursor(lastPayload.nextCursor || null)
      const resolvedProjected = projected
      if (lastPayload.format === 'acp' && mergedAcpSession) {
        acpSessionRef.current = mergedAcpSession
        setTranscript(resolvedProjected)
      } else {
        acpSessionRef.current = null
        setTranscript(prev => (prepend ? mergeOlderTranscript(resolvedProjected, prev, nextHasMore) : resolvedProjected))
      }
      if (!refresh) setError('')
    } catch (caught) {
      if (controller.signal.aborted) return
      if (refresh) {
        setFollowError(true)
        return
      }
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      if (following.current === controller) following.current = null
      if (abortRef.current === controller) abortRef.current = null
      if (!refresh && !controller.signal.aborted) {
        setLoading(false)
        setLoadingOlder(false)
      }
    }
  }, [target.provider, target.sessionId, target.providerHomeId, zh])

  useEffect(() => {
    latest.current = { revision: '', depth: 0, observed: false }
    setFollowError(false)
    acpSessionRef.current = null
    setTranscript(null)
    setHasMore(false)
    setNextCursor(null)
    void fetchPage(null, false)
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchPage])

  const follow = Boolean(((!readOnly && composer) || onReconnect) && transcript && latest.current.revision && pendingSend === null)
  const working = transcript?.turns[transcript.turns.length - 1]?.status === 'inProgress'
  useEffect(() => {
    if (!follow) return
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    let generation = 0
    const poll = async () => {
      if (stopped || document.hidden) return
      const current = ++generation
      await fetchPage(null, false, true)
      if (!stopped && current === generation && !document.hidden) {
        const delay = followError ? 5000 : working ? 1000 : 2500
        timer = setTimeout(poll, delay * Math.min(10, Math.max(1, latest.current.depth / 2)))
      }
    }
    const visibility = () => {
      clearTimeout(timer)
      if (document.hidden) following.current?.abort()
      else void poll()
    }
    timer = setTimeout(poll, 1000)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      stopped = true
      clearTimeout(timer)
      following.current?.abort()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [follow, fetchPage, working, followError])

  const busy = loading || loadingOlder
  const loadEarlierTurns = useCallback(() => {
    if (!hasMore || !nextCursor || loading || loadingOlder) return
    void fetchPage(nextCursor, true)
  }, [fetchPage, hasMore, loading, loadingOlder, nextCursor])

  const shareTarget: WorkspaceShareTarget = {
    kind: 'session',
    provider: target.provider,
    sessionId: target.sessionId,
    ...(target.providerHomeId && target.providerHomeId !== 'default' ? { providerHomeId: target.providerHomeId } : {}),
  }

  const earlierError = error && transcript ? (
    <div className="code-history-preview-inline-error" role="alert" data-testid="code-history-preview-inline-error">
      <span>{error}</span>
      {hasMore && nextCursor ? (
        <button type="button" className="code-feedback-action" disabled={busy} onClick={loadEarlierTurns}>
          {copy.retry}
        </button>
      ) : null}
      <button type="button" className="code-feedback-action" disabled={busy} onClick={() => void fetchPage(null, false)}>
        {zh ? '从最新重新加载' : 'Reload latest'}
      </button>
    </div>
  ) : null

  const preferredWorkspace = target.session?.cwd || meta.workspace || target.workspace || ''
  const resolvedWorkspace = resolveWorkspaceRoot?.(preferredWorkspace)
  const effectiveWorkspaceRoot = resolvedWorkspace?.workspaceRoot ?? (preferredWorkspace || undefined)
  const effectiveWorkspaceRootId = resolvedWorkspace?.workspaceRootId ?? workspaceRootId
  const effectiveWorkspaceRootSubpath = resolvedWorkspace?.workspaceRootSubpath
  const hasReadOnlyCuration = Boolean(readOnly && curation && (curation.tags.length > 0 || curation.note))

  return (
    <div ref={surface} className="code-session-chat" data-testid="code-history-session-preview">
      <div className="code-terminal-grid panes-1">
        <section className="code-agent-work-pane active runtime-switchable has-chat-width-toggle" data-testid="code-agent-work-pane"
          aria-label={meta.title}>
          <div className="code-terminal-mode-toggle chat-width-only" data-testid="code-terminal-mode-toggle">
            <ChatWidthToggle copy={copy} />
          </div>
          <div className="code-agent-work-view transcript active" data-testid="code-agent-chat-view">
            {transcript && transcript.turns.length === 0 && hasMore && nextCursor ? (
              <div className="code-agent-transcript-state subtle" role="status" data-testid="code-history-preview-continue-earlier">
                {earlierError}
                <span>{zh ? '当前页暂无可展示的对话轮次' : 'No displayable turns in the latest slice'}</span>
                <button type="button" className="code-feedback-action" disabled={busy} onClick={loadEarlierTurns}>
                  {busy ? copy.loading : (zh ? '继续加载更早记录' : 'Load earlier records')}
                </button>
              </div>
            ) : transcript ? (
              <AcpTranscriptPane
                active
                agentId=""
                readingIdentity={agentSessionId({ ...target, id: target.sessionId })}
                workspaceRoot={effectiveWorkspaceRoot}
                workspaceRootId={effectiveWorkspaceRootId}
                workspaceRootSubpath={effectiveWorkspaceRootSubpath}
                storedTranscript={transcript}
                beforeTurns={earlierError}
                loadingEarlierTurns={loadingOlder}
                onLoadEarlierTurns={hasMore && nextCursor ? loadEarlierTurns : undefined}
                stickyTurnPromptEnabled={stickyTurnPromptEnabled}
                readOnly={readOnly}
                copy={copy}
                onOpenWorkspaceFilePath={onOpenWorkspaceFilePath}
                onOpenUrlInFarming={onOpenUrlInFarming}
                onQuoteSelection={!readOnly ? onQuoteSelection : undefined}
                onCopyReadOnlyShareLink={onCopyReadOnlyShareLink
                  ? (_, anchor) => onCopyReadOnlyShareLink(shareTarget, anchor) : undefined}
              />
            ) : loading ? (
              <div className="code-agent-transcript-state subtle" role="status">{copy.agentTranscriptSyncing}</div>
            ) : (
              <div className="code-agent-transcript-state code-agent-transcript-load-error" role="alert">
                <span>{error}</span>
                <button type="button" onClick={() => void fetchPage(null, false)}>{copy.retry}</button>
              </div>
            )}
          </div>
        </section>
      </div>
      {followError && follow && <div className="code-acp-feedback warning" role="status">
        {zh ? '更新暂时中断，正在重试。' : 'Updates paused. Retrying…'}
      </div>}
      {pendingSend !== null && <div className="code-agent-transcript-outbox-message" role="status">
        <div className="code-agent-transcript-user">{pendingSend.length > 120 ? pendingSend.slice(0, 120) + '…' : pendingSend}</div>
        <span>{zh ? '正在连接原会话，消息待发送' : 'Connecting to the original session. Message pending.'}</span>
      </div>}
      {!readOnly && <HistoryWriterContext.Provider value={changeWriter}>{composer}</HistoryWriterContext.Provider>}
      {readOnly && (
        <footer className="code-history-preview-footer">
          {showBackAction && (
            <button type="button" className="code-feedback-action" data-testid="code-history-preview-back" onClick={onBack}>
              {copy.back}
            </button>
          )}
          <span data-testid="code-history-preview-readonly-badge">{zh ? '只读预览' : 'Read-only'}</span>
          {occupiedIssue && <span data-testid="code-history-occupied">{occupiedIssue.title} · {occupiedIssue.help}</span>}
          {hasReadOnlyCuration && curation ? (
            <div className="code-history-preview-readonly-curation" data-testid="code-session-curation">
              <SessionTags tags={curation.tags} />
              {curation.note ? <span className="code-history-session-note" data-testid="code-session-note">{curation.note}</span> : null}
            </div>
          ) : null}
          {onReconnect && <button type="button" className="code-feedback-action" onClick={onReconnect}>{copy.reconnect}</button>}
        </footer>
      )}
    </div>
  )
}
