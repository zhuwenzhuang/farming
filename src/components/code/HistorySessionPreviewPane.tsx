import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
    return projectAcpTranscript(payload.session, { maxTurns: 1000 })
  }
  return normalizeTurnsTranscript(payload.transcript, payload.sessionId)
}

const MAX_EMPTY_WINDOW_HOPS = 4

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

function mergeOlderAcpSession(
  olderSession: Record<string, unknown>,
  currentSession: Record<string, unknown>,
  truncated: boolean,
): Record<string, unknown> {
  const olderEntries = Array.isArray(olderSession.entries) ? olderSession.entries : []
  const currentEntries = Array.isArray(currentSession.entries) ? currentSession.entries : []
  const currentKeys = new Set(currentEntries.map(acpEntryStableKey).filter(Boolean))
  const prefix = olderEntries.filter(entry => {
    const key = acpEntryStableKey(entry)
    return !key || !currentKeys.has(key)
  })
  return {
    ...currentSession,
    truncated,
    entries: [...prefix, ...currentEntries],
  }
}

const SYNTHETIC_PROCESS_ID_RE = /-process-\d+$/

function mergeSplitTurn(olderTurn: AgentTranscriptTurn, currentTurn: AgentTranscriptTurn): AgentTranscriptTurn {
  const currentProcessById = new Map(currentTurn.processItems.map(item => [item.id, item]))
  const usedIds = new Set(currentTurn.processItems.map(item => item.id))
  const olderProcessItems: AgentTranscriptTurn['processItems'] = []
  let syntheticSeq = 1
  for (const item of olderTurn.processItems) {
    const existing = currentProcessById.get(item.id)
    if (!existing) {
      usedIds.add(item.id)
      olderProcessItems.push(item)
      continue
    }
    const isSyntheticCollision = SYNTHETIC_PROCESS_ID_RE.test(item.id)
      && (existing.type !== item.type || existing.title !== item.title || existing.detail !== item.detail)
    if (!isSyntheticCollision) continue
    let uniqueId = `${item.id}-earlier-${syntheticSeq}`
    while (usedIds.has(uniqueId)) {
      syntheticSeq += 1
      uniqueId = `${item.id}-earlier-${syntheticSeq}`
    }
    usedIds.add(uniqueId)
    olderProcessItems.push({ ...item, id: uniqueId })
  }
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
    processItems: [...olderProcessItems, ...currentTurn.processItems],
  }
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
  const currentFirst = current.turns[0]
  const currentTailIds = new Set(current.turns.slice(1).map(t => t.id))
  const prefix: AgentTranscriptTurn[] = []
  let mergedFirst = currentFirst
  for (const turn of older.turns) {
    if (mergedFirst && turn.id === mergedFirst.id) {
      mergedFirst = mergeSplitTurn(turn, mergedFirst)
    } else if (!currentTailIds.has(turn.id)) {
      prefix.push(turn)
    }
  }
  const rest = mergedFirst ? [mergedFirst, ...current.turns.slice(1)] : current.turns
  return {
    ...current,
    hasMoreBefore,
    truncated: older.truncated,
    turns: [...prefix, ...rest],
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
  onOpenWorkspaceFilePath,
  onOpenUrlInFarming,
  onQuoteSelection,
  onCopyReadOnlyShareLink,
  copy,
}: HistorySessionPreviewPaneProps) {
  const [transcript, setTranscript] = useState<AgentTranscript | null>(null)
  const acpSessionRef = useRef<Record<string, unknown> | null>(null)
  const [meta, setMeta] = useState<{
    title: string
    providerName: string
    workspace: string
    updatedAt: string
  }>({
    title: target.title || `${target.provider} ${target.sessionId.slice(0, 8)}`,
    providerName: target.provider,
    workspace: target.workspace || '',
    updatedAt: '',
  })
  const [hasMore, setHasMore] = useState(false)
  const [curation, setCuration] = useState<SessionCuration | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const targetFallbackRef = useRef({
    title: target.title,
    workspace: target.workspace,
    tags: target.session?.tags,
    note: target.session?.note,
  })
  targetFallbackRef.current = {
    title: target.title,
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

  const fetchPage = useCallback(async (cursor: string | null, prepend: boolean) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    if (prepend) setLoadingOlder(true)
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
      for (let hop = 0; hop <= MAX_EMPTY_WINDOW_HOPS; hop += 1) {
        const params = new URLSearchParams({ maxTurns: '24' })
        if (target.providerHomeId && target.providerHomeId !== 'default') {
          params.set('providerHomeId', target.providerHomeId)
        }
        if (currentCursor) params.set('cursor', currentCursor)
        const url = appPath(
          `/api/agent-sessions/${encodeURIComponent(target.provider)}/${encodeURIComponent(target.sessionId)}/transcript?${params.toString()}`,
        )
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
        const response = await fetch(url, { signal })
        const payload = await response.json().catch(() => null) as OfflineTranscriptApiResponse | null
        signal.throwIfAborted()
        if (!response.ok || !payload || payload.provider !== target.provider || payload.sessionId !== target.sessionId
          || (payload.providerHomeId || 'default') !== (target.providerHomeId || 'default')
          || !(payload.format === 'acp' && payload.session || payload.format === 'turns' && Array.isArray(payload.transcript?.turns))) {
          throw new Error((!response.ok && payload?.error) || (zh ? '无法读取历史会话记录' : 'Failed to load session transcript'))
        }
        lastPayload = payload
        nextHasMore = Boolean(payload.hasMore && payload.nextCursor)
        if (payload.format === 'acp' && payload.session && typeof payload.session === 'object') {
          const incomingSession = payload.session as Record<string, unknown>
          mergedAcpSession = mergedAcpSession
            ? mergeOlderAcpSession(incomingSession, mergedAcpSession, nextHasMore)
            : incomingSession
          const incomingEntries = Array.isArray(incomingSession.entries) ? incomingSession.entries : []
          projected = { ...projectAcpTranscript(mergedAcpSession, { maxTurns: 1000 }), hasMoreBefore: nextHasMore }
          const pageHasContent = prepend ? incomingEntries.length > 0 : projected.turns.length > 0
          if (pageHasContent || !nextHasMore || !payload.nextCursor) break
        } else {
          projected = { ...projectOfflinePage(payload), hasMoreBefore: nextHasMore }
          if (projected.turns.length > 0 || !nextHasMore || !payload.nextCursor) break
        }
        currentCursor = payload.nextCursor
      }
      if (!lastPayload || !projected) return
      const fallback = targetFallbackRef.current
      if (!prepend) setCuration({ tags: lastPayload.tags || fallback.tags || [], note: lastPayload.note ?? fallback.note ?? '' })
      setMeta({
        title: fallback.title || lastPayload.title || `${lastPayload.providerName} ${lastPayload.sessionId.slice(0, 8)}`,
        providerName: lastPayload.providerName || target.provider,
        workspace: fallback.workspace || lastPayload.workspace || '',
        updatedAt: lastPayload.updatedAt || '',
      })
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
      setError('')
    } catch (caught) {
      if (controller.signal.aborted) return
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        setLoadingOlder(false)
      }
    }
  }, [target.provider, target.sessionId, target.providerHomeId, zh])

  useEffect(() => {
    acpSessionRef.current = null
    setTranscript(null)
    setHasMore(false)
    setNextCursor(null)
    void fetchPage(null, false)
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchPage])

  const loadEarlierTurns = useCallback(() => {
    if (!hasMore || !nextCursor || loadingOlder) return
    void fetchPage(nextCursor, true)
  }, [fetchPage, hasMore, loadingOlder, nextCursor])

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
        <button type="button" className="code-feedback-action" disabled={loadingOlder} onClick={loadEarlierTurns}>
          {copy.retry}
        </button>
      ) : null}
    </div>
  ) : null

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
                <span>{zh ? '当前页暂无可展示的对话轮次' : 'No displayable turns in the latest slice'}</span>
                <button type="button" className="code-feedback-action" disabled={loadingOlder} onClick={loadEarlierTurns}>
                  {loadingOlder ? copy.loading : (zh ? '继续加载更早记录' : 'Load earlier records')}
                </button>
              </div>
            ) : transcript ? (
              <AcpTranscriptPane
                active
                agentId=""
                readingIdentity={agentSessionId({ ...target, id: target.sessionId })}
                workspaceRoot={meta.workspace || undefined}
                workspaceRootId={workspaceRootId}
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
      {!readOnly && composer}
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
