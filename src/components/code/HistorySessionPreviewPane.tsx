import { useCallback, useEffect, useRef, useState } from 'react'
import { appPath } from '@/lib/base-path'
import { agentIconName } from '@/lib/agent-presentation'
import { formatWorkspaceForDisplay } from '@/lib/workspace-options'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import {
  ArrowLeftGlyph,
  ArrowRightGlyph,
  ShareGlyph,
} from '@/components/IconGlyphs'
import { AgentLaunchIcon } from './AgentLaunchIcon'
import { AgentTranscriptReadOnly } from './AgentTranscriptPane'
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
  onResumeSession?: (provider: string, sessionId: string, providerHomeId?: string, session?: AgentSessionHistoryItem) => void
  onCopyReadOnlyShareLink?: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  copy: CodeCopy
}

export function HistorySessionPreviewPane({
  target,
  readOnly,
  language,
  onBack,
  onReconnect,
  onResumeSession,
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
      const projected = projectOfflinePage(payload)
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

  return (
    <div className="code-history-preview" data-testid="code-history-session-preview">
      <header className="code-history-preview-header">
        <div className="code-history-preview-title-group">
          <button
            type="button"
            className="code-history-preview-back"
            data-testid="code-history-preview-back"
            onClick={onBack}
            aria-label={copy.back}
            title={copy.back}
          >
            <ArrowLeftGlyph />
          </button>
          <AgentLaunchIcon name={agentIconName(target.provider) || target.provider} className="code-history-provider-icon" />
          <div className="code-history-preview-heading">
            <div className="code-history-preview-title-row">
              <strong title={meta.title}>{meta.title}</strong>
              <span className="code-history-preview-badge" data-testid="code-history-preview-readonly-badge">
                {zh ? '只读预览' : 'Read-only'}
              </span>
            </div>
            <div className="code-history-preview-subtitle">
              <span>{meta.providerName}</span>
              <span>·</span>
              <code>{target.sessionId.slice(0, 12)}</code>
              {meta.workspace ? (
                <>
                  <span>·</span>
                  <span title={meta.workspace}>{formatWorkspaceForDisplay(meta.workspace)}</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="code-history-preview-actions">
          {onReconnect && <button type="button" className="code-history-preview-btn primary" onClick={onReconnect}>
            <ArrowRightGlyph />
            <span>{copy.reconnect}</span>
          </button>}
          {onCopyReadOnlyShareLink ? (
            <button
              type="button"
              className="code-history-preview-btn"
              data-testid="code-history-preview-share"
              onClick={event => void onCopyReadOnlyShareLink(shareTarget, shareNoticeAnchor(event))}
            >
              <ShareGlyph />
              <span>{zh ? '分享只读链接' : 'Share'}</span>
            </button>
          ) : null}
          {!readOnly && onResumeSession ? (
            <button
              type="button"
              className="code-history-preview-btn primary"
              data-testid="code-history-preview-resume"
              onClick={() => onResumeSession(target.provider, target.sessionId, target.providerHomeId, target.session)}
            >
              <ArrowRightGlyph />
              <span>{zh ? '继续对话' : 'Resume'}</span>
            </button>
          ) : null}
        </div>
      </header>
      {curation ? <SessionCurationBar
        provider={target.provider} sessionId={target.sessionId} providerHomeId={target.providerHomeId}
        initial={curation} availableTags={availableTags} readOnly={readOnly} zh={zh} onChange={onCurationChange}
      /> : null}
      <div className="code-history-preview-body">
        {loading && !transcript ? (
          <div className="code-history-preview-status" role="status">
            {zh ? '正在读取会话记录…' : 'Loading session transcript…'}
          </div>
        ) : error && !transcript ? (
          <div className="code-history-preview-status error" role="alert">
            <span>{error}</span>
            <button type="button" className="code-history-preview-btn" onClick={() => void fetchPage(null, false)}>
              {zh ? '重试' : 'Retry'}
            </button>
          </div>
        ) : transcript ? (
          <>
            {error ? (
              <div className="code-history-preview-inline-error" role="alert" data-testid="code-history-preview-inline-error">
                <span>{error}</span>
                {hasMore && nextCursor ? (
                  <button
                    type="button"
                    className="code-history-preview-btn"
                    disabled={loadingOlder}
                    onClick={() => void fetchPage(nextCursor, true)}
                  >
                    {zh ? '重试' : 'Retry'}
                  </button>
                ) : null}
              </div>
            ) : null}
            {hasMore && nextCursor ? (
              <div className="code-history-preview-load-more">
                <button
                  type="button"
                  className="code-history-preview-btn"
                  data-testid="code-history-preview-load-more"
                  disabled={loadingOlder}
                  onClick={() => void fetchPage(nextCursor, true)}
                >
                  {loadingOlder
                    ? (zh ? '加载更早轮次…' : 'Loading earlier turns…')
                    : (zh ? '加载更早轮次' : 'Load earlier turns')}
                </button>
              </div>
            ) : null}
            <AgentTranscriptReadOnly transcript={transcript} copy={copy} />
          </>
        ) : null}
      </div>
    </div>
  )
}
