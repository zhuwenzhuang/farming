import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { appPath } from '@/lib/base-path'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { formatWorkspaceForDisplay } from '@/lib/workspace-options'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import {
  ArrowLeftGlyph,
  MoreHorizontalGlyph,
  ShareGlyph,
} from '@/components/IconGlyphs'
import { ChatWidthToggle } from './AgentWorkPane'
import { AcpTranscriptPane } from './acp/AcpTranscriptPane'
import { agentSessionId } from './model'
import { projectAcpTranscript, type AgentTranscript, type AgentTranscriptTurn } from './acp/acp-entry-projection'
import type { CodeCopy } from './copy'
import { shareNoticeAnchor, type ShareNoticeAnchor } from './share-notice'
import type { AgentSessionHistoryItem } from './types'
import { SessionCurationBar } from './SessionCurationBar'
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

function mergeOlderTranscript(older: AgentTranscript, current: AgentTranscript | null): AgentTranscript {
  if (!current) return older
  const seen = new Set(current.turns.map(t => t.id))
  const prefix = older.turns.filter(t => !seen.has(t.id))
  return {
    ...current,
    truncated: older.truncated,
    turns: [...prefix, ...current.turns],
  }
}

interface HistorySessionPreviewPaneProps {
  availableTags?: Array<{ name: string; count: number }>
  onCurationChange?: (curation: SessionCuration) => void
  target: HistorySessionPreviewTarget
  readOnly: boolean
  language: string
  onBack: () => void
  onReconnect?: () => void
  occupiedIssue?: { title: string; help: string }
  composer?: ReactNode
  stickyTurnPromptEnabled?: boolean
  detailsTrigger?: React.RefObject<HTMLButtonElement | null>
  onCopyReadOnlyShareLink?: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  copy: CodeCopy
}

export function HistorySessionPreviewPane({
  target,
  readOnly,
  language,
  onBack,
  onReconnect,
  occupiedIssue,
  composer,
  stickyTurnPromptEnabled,
  detailsTrigger,
  onCopyReadOnlyShareLink,
  copy,
  availableTags,
  onCurationChange,
}: HistorySessionPreviewPaneProps) {
  const [transcript, setTranscript] = useState<AgentTranscript | null>(null)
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
  const surface = useRef<HTMLDivElement>(null)
  useInteractionLayer({ enabled: !!composer, elements: () => [surface.current], onDismiss: onBack, dismissOnPointerOutside: false })
  const [details, setDetails] = useState(false)
  const localTrigger = useRef<HTMLButtonElement>(null)
  const detailsButton = detailsTrigger || localTrigger
  const detailsPanel = useRef<HTMLDivElement>(null)
  useInteractionLayer({
    enabled: details, elements: () => [detailsPanel.current, detailsButton.current, document.querySelector('.code-mobile-topbar-button.more')],
    onDismiss: () => setDetails(false), returnFocus: () => detailsButton.current,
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
      const params = new URLSearchParams({ maxTurns: '24' })
      if (target.providerHomeId && target.providerHomeId !== 'default') {
        params.set('providerHomeId', target.providerHomeId)
      }
      if (cursor) params.set('cursor', cursor)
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
      const projected = { ...projectOfflinePage(payload), hasMoreBefore: false }
      if (!prepend) setCuration({ tags: payload.tags || target.session?.tags || [], note: payload.note ?? target.session?.note ?? '' })
      setMeta({
        title: target.title || payload.title || `${payload.providerName} ${payload.sessionId.slice(0, 8)}`,
        providerName: payload.providerName || target.provider,
        workspace: target.workspace || payload.workspace || '',
        updatedAt: payload.updatedAt || '',
      })
      setHasMore(Boolean(payload.hasMore))
      setNextCursor(payload.nextCursor || null)
      setTranscript(prev => (prepend ? mergeOlderTranscript(projected, prev) : projected))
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
  }, [target.provider, target.sessionId, target.providerHomeId, target.title, target.workspace, target.session?.tags, target.session?.note, zh])

  useEffect(() => {
    setTranscript(null)
    setHasMore(false)
    setNextCursor(null)
    void fetchPage(null, false)
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchPage])

  const shareTarget: WorkspaceShareTarget = {
    kind: 'session',
    provider: target.provider,
    sessionId: target.sessionId,
    ...(target.providerHomeId && target.providerHomeId !== 'default' ? { providerHomeId: target.providerHomeId } : {}),
  }

  const detailsLabel = zh ? '会话详情' : 'Session details'
  const earlier = <>
    {error && transcript && <div className="code-history-preview-inline-error" role="alert" data-testid="code-history-preview-inline-error">{error}</div>}
    {hasMore && nextCursor && <div className="code-history-preview-load-more">
      <button type="button" className="code-feedback-action" data-testid="code-history-preview-load-more"
        disabled={loadingOlder} onClick={() => void fetchPage(nextCursor, true)}>
        {loadingOlder ? copy.loading : error ? copy.retry : zh ? '加载更早轮次' : 'Load earlier turns'}
      </button>
    </div>}
  </>
  return (
    <div ref={surface} className="code-session-chat" data-testid="code-history-session-preview">
      <div className="code-terminal-grid panes-1">
        <section className="code-agent-work-pane active runtime-switchable has-chat-width-toggle" data-testid="code-agent-work-pane"
          aria-label={meta.title}>
          <div className="code-history-preview-context" data-testid="code-history-preview-context">
            <span className="code-history-preview-context-tag">{copy.historySessionLabel}</span>
            <span className="code-history-preview-context-title" title={meta.title}>{meta.title}</span>
            {meta.workspace ? (
              <span className="code-history-preview-context-workspace" title={meta.workspace}>
                {formatWorkspaceForDisplay(meta.workspace)}
              </span>
            ) : null}
          </div>
          <div className="code-terminal-mode-toggle" data-testid="code-terminal-mode-toggle">
            <button type="button" data-testid="code-history-preview-back" onClick={onBack} aria-label={copy.back} title={copy.back}>
              <ArrowLeftGlyph />
            </button>
            <ChatWidthToggle copy={copy} />
            <button type="button" ref={detailsButton} aria-label={detailsLabel} title={detailsLabel}
              data-testid="code-session-details" aria-expanded={details} onClick={() => setDetails(value => !value)}>
              <MoreHorizontalGlyph />
            </button>
          </div>
          {details && <div className="code-menu-surface code-session-details" ref={detailsPanel} role="group" aria-label={detailsLabel}>
            <strong>{meta.title}</strong>
            <span>{meta.providerName} · {target.sessionId}</span>
            {meta.workspace && <span>{formatWorkspaceForDisplay(meta.workspace)}</span>}
            {curation && <SessionCurationBar
              provider={target.provider} sessionId={target.sessionId} providerHomeId={target.providerHomeId}
              initial={curation} availableTags={availableTags} readOnly={readOnly} zh={zh} onChange={onCurationChange}
            />}
            {onCopyReadOnlyShareLink && <button type="button" className="code-history-details-action"
              data-testid="code-history-preview-share" onClick={event => void onCopyReadOnlyShareLink(shareTarget, shareNoticeAnchor(event))}>
              <ShareGlyph /><span>{zh ? '分享' : 'Share'}</span>
            </button>}
          </div>}
          <div className="code-agent-work-view transcript active" data-testid="code-agent-chat-view">
            {transcript ? <>
              {!transcript.turns.length && earlier}
              <AcpTranscriptPane active agentId="" readingIdentity={agentSessionId({ ...target, id: target.sessionId })}
                storedTranscript={transcript} beforeTurns={earlier} stickyTurnPromptEnabled={stickyTurnPromptEnabled}
                readOnly={readOnly} copy={copy} onCopyReadOnlyShareLink={onCopyReadOnlyShareLink
                  ? (_, anchor) => onCopyReadOnlyShareLink(shareTarget, anchor) : undefined} />
            </> : loading ? (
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
      {readOnly && <footer className="code-history-preview-footer">
        <span data-testid="code-history-preview-readonly-badge">{zh ? '只读预览' : 'Read-only'}</span>
        {occupiedIssue && <span data-testid="code-history-occupied">{occupiedIssue.title} · {occupiedIssue.help}</span>}
        {onReconnect && <button type="button" className="code-feedback-action" onClick={onReconnect}>{copy.reconnect}</button>}
      </footer>}
    </div>
  )
}
