import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Agent, TaskHistoryEntry } from '@/types/agent'
import { agentTitle, formatRelativeAge } from '@/lib/format'
import { agentIconName, agentIconNameFromCommand, type AgentIconName } from '@/lib/agent-presentation'
import { formatWorkspaceForDisplay } from '@/lib/workspace-options'
import { normalizeTextRanges, type TextRange } from '@/lib/workspace-file-search'
import {
  ArrowLeftGlyph,
  ArrowRightGlyph,
  ChevronDownGlyph,
  ChevronLeftGlyph,
  ChevronRightGlyph,
  CloseGlyph,
  ExternalLinkGlyph,
  FolderGlyph,
  SearchGlyph,
  TerminalSquareGlyph,
} from '@/components/IconGlyphs'
import {
  agentSessionId,
  agentSessionProjectId,
  agentSessionProjectName,
  agentSessionWorkspace,
  agentSessionUpdatedAt,
  effortLabel,
  formatAgentSessionWorkspace,
  projectWorkspaceForAgent,
  projectNameForWorkspace,
} from './model'
import type { CodeCopy } from './copy'
import type { AgentSessionHistoryItem } from './types'
import { resumedAgentSessionSourceIdentity } from './session-display'
import { AgentLaunchIcon } from './AgentLaunchIcon'
import { SessionTags } from './SessionTags'
import { appPath } from '@/lib/base-path'
import {
  providerSessionIdentityTupleKey,
} from '../../../shared/provider-session-identity.js'

export type HistoryAgentItem =
  | { kind: 'run'; historyKey: string; updatedAt: number; entry: TaskHistoryEntry }
  | { kind: 'agent'; historyKey: string; updatedAt: number; agent: Agent }
  | { kind: 'session'; historyKey: string; updatedAt: number; session: AgentSessionHistoryItem }

interface HistoryPanelProps {
  availableTags?: Array<{ name: string; count: number }>
  selectedTag?: string
  onSelectTag?: (tag: string) => void
  archivedRuns: TaskHistoryEntry[]
  archivedAgents: Agent[]
  agentSessions: AgentSessionHistoryItem[]
  openSessionKeys: ReadonlySet<string>
  loading: boolean
  error: string
  providerSessionTotal: number | null
  revealSession: { requestId: number; sessionHandle: string; sessionId: string } | null
  now: number
  onPreviewSession: (provider: string, sessionId: string, providerHomeId?: string, session?: AgentSessionHistoryItem) => void
  onContinueRun: (entry: TaskHistoryEntry) => void
  onOpenArchivedAgent: (agentId: string) => void
  onRestoreArchivedAgent: (agentId: string) => void
  searchAgentSessions: (query: string, signal: AbortSignal) => Promise<AgentSessionHistoryItem[]>
  canLoadMoreAgentSessions: boolean
  onLoadMoreAgentSessions: () => boolean | Promise<boolean>
  onBack: () => void
  copy: CodeCopy
}

const HISTORY_SEARCH_DEBOUNCE_MS = 150
const HISTORY_PAGE_SIZE = 12
const RECENT_PROJECTS = 2
const RECENT_SESSIONS = 3

// Input is already deduplicated and sorted newest first. Keep directory identity
// separate from its label so equally named checkouts never share a group.
function groupHistory(items: HistoryAgentItem[]) {
  const groups = new Map<string, { name: string; workspace: string; items: HistoryAgentItem[] }>()
  for (const item of items) {
    const workspace = item.kind === 'session' ? agentSessionWorkspace(item.session)
      : item.kind === 'agent' ? projectWorkspaceForAgent(item.agent) : historyRunWorkspace(item.entry)
    const key = item.kind === 'session' ? agentSessionProjectId(item.session) : workspace
    let group = groups.get(key)
    if (!group) {
      const name = item.kind === 'session' ? agentSessionProjectName(item.session) : projectNameForWorkspace(workspace)
      group = { name, workspace, items: [] }
      groups.set(key, group)
    }
    group.items.push(item)
  }
  return [...groups]
}

function HistoryProject({ name, workspace, items, defaultOpen, partial, copy, renderItem }: {
  name: string
  workspace: string
  items: HistoryAgentItem[]
  defaultOpen: boolean
  partial: boolean
  copy: CodeCopy
  renderItem: (item: HistoryAgentItem) => ReactNode
}) {
  const [expanded, setExpanded] = useState<boolean>()
  const [limit, setLimit] = useState(RECENT_SESSIONS)
  const open = expanded ?? defaultOpen
  const more = items.length > limit
  return (
    <section className="code-history-project" data-testid="code-history-project">
      <button type="button" className="code-history-project-heading" aria-expanded={open}
        onClick={() => setExpanded(!open)} title={workspace || name}>
        {open ? <ChevronDownGlyph /> : <ChevronRightGlyph />}
        <FolderGlyph />
        <strong>{name}</strong>
        <span className="code-history-project-count">{items.length}{partial ? '+' : ''}</span>
        {workspace && <span className="code-history-project-path" dir="auto">{formatWorkspaceForDisplay(workspace)}</span>}
      </button>
      {open && <div className="code-history-project-items">
        {items.slice(0, limit).map(renderItem)}
        {items.length > RECENT_SESSIONS && (
          <button type="button" className="code-history-more" data-testid="code-history-project-more"
            onClick={() => setLimit(more ? limit + HISTORY_PAGE_SIZE : RECENT_SESSIONS)}>
            {more ? copy.showMore : copy.showLess}
          </button>
        )}
      </div>}
    </section>
  )
}

function historyRunIconName(entry: TaskHistoryEntry) {
  return agentIconName(resumedAgentSessionSourceIdentity(entry.source)?.provider)
    || agentIconNameFromCommand(entry.command)
}

function historyArchivedAgentIconName(agent: Agent) {
  return agentIconName(agent.providerSessionProvider)
    || agentIconName(agent.engineName)
    || agentIconNameFromCommand(agent.command)
}

function HistoryMeta({
  iconName,
  resumeId,
  openOnMainPage,
  openOnMainPageLabel,
  children,
}: {
  iconName?: AgentIconName
  resumeId?: string
  openOnMainPage?: boolean
  openOnMainPageLabel: string
  children: ReactNode
}) {
  return (
    <span className="code-history-meta">
      <span className="code-history-agent-icon" aria-hidden="true">
        {iconName
          ? <AgentLaunchIcon name={iconName} variant="color" />
          : <TerminalSquareGlyph />}
      </span>
      <span>
        {resumeId && (
          <>
            <span
              className="code-history-resume-id"
              data-testid="code-history-resume-id"
              title={`Resume ID: ${resumeId}`}
            >
              Resume {formatHistoryResumeId(resumeId)}
            </span>
            {' · '}
          </>
        )}
        {openOnMainPage && (
          <>
            <span className="code-history-open-marker" data-testid="code-history-open-marker">
              {openOnMainPageLabel}
            </span>
            {' · '}
          </>
        )}
        {children}
      </span>
    </span>
  )
}

function normalizeHistoryProvider(provider?: string) {
  const value = String(provider || '').trim().toLowerCase()
  return /^[a-z][a-z0-9_-]*$/.test(value) ? value : ''
}

function resumedSessionFromHistorySource(source?: string) {
  const session = resumedAgentSessionSourceIdentity(source)
  if (!session) return null
  const provider = normalizeHistoryProvider(session.provider)
  const sessionId = String(session.sessionId || '').trim()
  return provider && sessionId ? { ...session, provider, sessionId } : null
}

function historyRunTitle(entry: TaskHistoryEntry) {
  return entry.title || entry.task || entry.command || 'History agent'
}

function historyRunWorkspace(entry: TaskHistoryEntry) {
  return entry.projectWorkspace || entry.cwd || ''
}

function historyMeta(...parts: Array<string | undefined | null>) {
  return parts.map(part => String(part || '').trim()).filter(Boolean).join(' · ')
}

function historyRunMeta(entry: TaskHistoryEntry) {
  return historyMeta(formatWorkspaceForDisplay(historyRunWorkspace(entry)))
}

function historyAgentMeta(agent: Agent) {
  return historyMeta(
    agent.providerSessionProvider || agent.engineName,
    formatWorkspaceForDisplay(projectWorkspaceForAgent(agent))
  )
}

function historySessionMeta(session: AgentSessionHistoryItem, includeWorkspace = true) {
  return historyMeta(
    session.providerName || session.provider,
    session.model,
    session.effort ? effortLabel(session.effort) : '',
    includeWorkspace ? formatAgentSessionWorkspace(session) : ''
  )
}

export function formatHistoryResumeId(value: string) {
  return String(value || '').trim()
}

function historyRunUpdatedAt(entry: TaskHistoryEntry) {
  return Math.max(entry.archivedAt || 0, entry.lastActivity || 0, entry.startedAt || 0)
}

function historyAgentUpdatedAt(agent: Agent) {
  return Math.max(agent.archivedAt || 0, agent.lastActivity || 0, agent.startedAt || 0)
}

/**
 * The session a row displays, including the origin a forked resume was started
 * from. Display only: use historyItemResumeSession for anything keyed by session.
 */
function historyItemSourceSession(item: HistoryAgentItem) {
  if (item.kind === 'session') {
    const provider = normalizeHistoryProvider(item.session.provider)
    const sessionId = String(item.session.id || '').trim()
    return provider && sessionId ? {
      provider,
      sessionId,
      providerHomeId: item.session.providerHomeId || 'default',
      forked: false,
    } : null
  }

  if (item.kind === 'agent') {
    const provider = normalizeHistoryProvider(item.agent.providerSessionProvider)
    const sessionId = String(item.agent.providerSessionId || '').trim()
    if (provider && sessionId && item.agent.providerSessionTemporary !== true) {
      return {
        provider,
        sessionId,
        providerHomeId: item.agent.providerHomeId || 'default',
        forked: false,
      }
    }

    return resumedSessionFromHistorySource(item.agent.source)
  }

  return resumedSessionFromHistorySource(item.entry.source)
}

/** A fork owns a new Provider Session, so its row is never keyed by the origin. */
function historyItemResumeSession(item: HistoryAgentItem) {
  const session = historyItemSourceSession(item)
  return session && !session.forked ? session : null
}

function historyItemResumeKey(item: HistoryAgentItem) {
  const resumed = historyItemResumeSession(item)
  return resumed ? `resume:${providerSessionIdentityTupleKey(resumed)}` : ''
}

export function historyItemSessionKey(item: HistoryAgentItem) {
  const resumed = historyItemResumeSession(item)
  return resumed ? agentSessionId({
    provider: resumed.provider,
    id: resumed.sessionId,
    providerHomeId: resumed.providerHomeId,
  }) : ''
}

function historyItemDisplayPriority(item: HistoryAgentItem) {
  if (item.kind === 'session') return 30
  if (item.kind === 'agent') return 20
  return 10
}

function shouldReplaceHistoryItem(current: HistoryAgentItem, candidate: HistoryAgentItem) {
  const curated = (item: HistoryAgentItem) => item.kind === 'session' && Boolean(item.session.tags?.length || item.session.note)
  if (curated(current) !== curated(candidate)) return curated(candidate)
  if (candidate.updatedAt !== current.updatedAt) {
    return candidate.updatedAt > current.updatedAt
  }
  return historyItemDisplayPriority(candidate) > historyItemDisplayPriority(current)
}

export function dedupeHistoryAgentItems(items: HistoryAgentItem[]) {
  const retainedItems: HistoryAgentItem[] = []
  const resumableItems = new Map<string, HistoryAgentItem>()

  items.forEach(item => {
    const resumeKey = historyItemResumeKey(item)
    if (!resumeKey) {
      retainedItems.push(item)
      return
    }

    const current = resumableItems.get(resumeKey)
    if (!current || shouldReplaceHistoryItem(current, item)) {
      resumableItems.set(resumeKey, item)
    }
  })

  return [
    ...retainedItems,
    ...resumableItems.values(),
  ].sort((a, b) => b.updatedAt - a.updatedAt)
}

export function buildHistoryAgentItems(
  archivedRuns: TaskHistoryEntry[],
  archivedAgents: Agent[],
  agentSessions: AgentSessionHistoryItem[]
): HistoryAgentItem[] {
  return dedupeHistoryAgentItems([
    ...archivedRuns.map(entry => ({
      kind: 'run' as const,
      historyKey: `run:${entry.id}`,
      updatedAt: historyRunUpdatedAt(entry),
      entry,
    })),
    ...archivedAgents.map(agent => ({
      kind: 'agent' as const,
      historyKey: `agent:${agent.id}`,
      updatedAt: historyAgentUpdatedAt(agent),
      agent,
    })),
    ...agentSessions.map(session => ({
      kind: 'session' as const,
      historyKey: agentSessionId(session),
      updatedAt: agentSessionUpdatedAt(session),
      session,
    })),
  ])
}

export function mergeHistoryAgentSessions(
  loadedSessions: AgentSessionHistoryItem[],
  searchedSessions: AgentSessionHistoryItem[]
) {
  const sessionsById = new Map(loadedSessions.map(session => [agentSessionId(session), session]))
  searchedSessions.forEach(session => sessionsById.set(agentSessionId(session), session))
  return Array.from(sessionsById.values())
}

function renderHighlightedHistoryText(text: string, ranges: readonly TextRange[] = []): ReactNode {
  const normalizedRanges = normalizeTextRanges(text, ranges)
  if (normalizedRanges.length === 0) return text
  const parts: ReactNode[] = []
  let cursor = 0
  normalizedRanges.forEach((range, index) => {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start))
    parts.push(
      <span key={`${range.start}:${range.end}:${index}`} className="code-history-highlight">
        {text.slice(range.start, range.end)}
      </span>
    )
    cursor = range.end
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function normalizeHistorySearchValue(value: unknown) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase()
}

export function filterHistoryAgentItems(
  items: HistoryAgentItem[],
  query: string,
  matchedSessionIds: ReadonlySet<string> = new Set(),
) {
  const normalizedQuery = normalizeHistorySearchValue(query).trim()
  if (!normalizedQuery) return items
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean)

  const matches = (value: string) => {
    const text = normalizeHistorySearchValue(value)
    return tokens.every(token => text.includes(token))
  }
  const exactResumeMatches: HistoryAgentItem[] = []
  const titleMatches: HistoryAgentItem[] = []
  const otherMatches: HistoryAgentItem[] = []

  for (const item of items) {
    const source = historyItemSourceSession(item)
    const resumeId = source?.sessionId
    if (!source?.forked && normalizeHistorySearchValue(resumeId) === normalizedQuery) {
      exactResumeMatches.push(item)
      continue
    }

    const title = item.kind === 'run' ? historyRunTitle(item.entry)
      : item.kind === 'agent' ? agentTitle(item.agent) : item.session.title || ''
    if (matches(title)) {
      titleMatches.push(item)
      continue
    }

    if (item.kind === 'session' && (
      matchedSessionIds.has(item.historyKey) || item.session.searchMatchSource === 'content'
    )) {
      otherMatches.push(item)
      continue
    }

    const details = item.kind === 'run'
      ? [historyRunMeta(item.entry), item.entry.command, item.entry.task]
      : item.kind === 'agent'
        ? [historyAgentMeta(item.agent), item.agent.command]
        : [historySessionMeta(item.session), item.session.provider, item.session.searchSnippet, ...(item.session.tags || []).map(tag => `#${tag}`), item.session.note]
    if (matches([title, ...details, resumeId].join('\n'))) otherMatches.push(item)
  }

  return [...exactResumeMatches, ...titleMatches, ...otherMatches]
}

export function getHistoryAgentPage(items: HistoryAgentItem[], page: number, pageSize = HISTORY_PAGE_SIZE) {
  const size = Math.max(1, Math.floor(pageSize))
  const totalPages = Math.max(1, Math.ceil(items.length / size))
  const currentPage = Math.max(0, Math.min(totalPages - 1, Math.floor(page)))
  const start = currentPage * size
  return {
    items: items.slice(start, start + size),
    page: currentPage,
    pageSize: size,
    totalItems: items.length,
    totalPages,
  }
}

export function HistoryPanel({
  archivedRuns,
  archivedAgents,
  agentSessions,
  openSessionKeys,
  loading,
  error,
  providerSessionTotal,
  revealSession,
  now,
  onPreviewSession,
  onContinueRun,
  onOpenArchivedAgent,
  onRestoreArchivedAgent,
  searchAgentSessions,
  canLoadMoreAgentSessions,
  onLoadMoreAgentSessions,
  onBack,
  copy,
  availableTags = [],
  selectedTag = '',
  onSelectTag,
}: HistoryPanelProps) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [loadingNextPage, setLoadingNextPage] = useState(false)
  const [tagState, setTagState] = useState<{ tag: string; sessions: AgentSessionHistoryItem[]; loading: boolean; error: string }>({ tag: '', sessions: [], loading: false, error: '' })
  useEffect(() => {
    if (!selectedTag) return
    const controller = new AbortController()
    setTagState({ tag: selectedTag, sessions: [], loading: true, error: '' })
    void (async () => {
      const sessions: AgentSessionHistoryItem[] = []
      const params = new URLSearchParams({ tag: selectedTag, limit: '1000', force: '1' })
      try {
        for (;;) {
          const response = await fetch(appPath(`/api/agent-sessions?${params}`), { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
          if (!response.ok) throw new Error(`Failed to filter History: ${response.status}`)
          const data = await response.json() as { sessions: AgentSessionHistoryItem[]; hasMore: boolean; nextCursor: string }
          sessions.push(...data.sessions)
          if (!data.hasMore) break
          if (!data.nextCursor || data.nextCursor === params.get('cursor')) throw new Error('Invalid History pagination')
          params.set('cursor', data.nextCursor)
        }
        if (!controller.signal.aborted) setTagState({ tag: selectedTag, sessions, loading: false, error: '' })
      } catch (caught) {
        if (!controller.signal.aborted) setTagState({ tag: selectedTag, sessions: [], loading: false, error: caught instanceof Error ? caught.message : String(caught) })
      }
    })()
    return () => controller.abort()
  }, [selectedTag])
  const loadedSessions = selectedTag && tagState.tag === selectedTag && !tagState.loading ? tagState.sessions : agentSessions
  const handledRevealRequestRef = useRef(0)
  const normalizedQuery = query.trim()
  const hasQuery = Boolean(normalizedQuery)
  const grouped = !hasQuery && !selectedTag
  const [searchState, setSearchState] = useState<{
    query: string
    sessions: AgentSessionHistoryItem[]
    loading: boolean
  }>({ query: '', sessions: [], loading: false })
  const searchedSessions = searchState.query === normalizedQuery ? searchState.sessions : []
  const searchedSessionIds = new Set(searchedSessions.map(agentSessionId))
  const historyAgents = buildHistoryAgentItems(
    archivedRuns,
    archivedAgents,
    hasQuery ? mergeHistoryAgentSessions(loadedSessions, searchedSessions) : loadedSessions
  )
  const displayedHistoryAgents = filterHistoryAgentItems(historyAgents, normalizedQuery, searchedSessionIds).filter(item => !selectedTag || (item.kind === 'session' && item.session.tags?.includes(selectedTag)))
  const historyPage = getHistoryAgentPage(displayedHistoryAgents, page)
  const canLoadMore = !selectedTag && canLoadMoreAgentSessions
  const totalHistoryItems = historyAgents.length
  const searchLoading = hasQuery && (
    searchState.query !== normalizedQuery || searchState.loading
  )

  useEffect(() => {
    if (!normalizedQuery) {
      setSearchState({ query: '', sessions: [], loading: false })
      return undefined
    }

    const controller = new AbortController()
    setSearchState({ query: normalizedQuery, sessions: [], loading: true })
    const timer = window.setTimeout(() => {
      searchAgentSessions(normalizedQuery, controller.signal)
        .then(sessions => {
          if (!controller.signal.aborted) {
            setSearchState({ query: normalizedQuery, sessions, loading: false })
          }
        })
        .catch(error => {
          if (error instanceof DOMException && error.name === 'AbortError') return
          if (!controller.signal.aborted) {
            setSearchState({ query: normalizedQuery, sessions: [], loading: false })
          }
        })
    }, HISTORY_SEARCH_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [normalizedQuery, searchAgentSessions])

  useEffect(() => {
    setPage(0)
  }, [normalizedQuery, selectedTag])

  useEffect(() => {
    if (!revealSession) return
    setQuery(revealSession.sessionId)
    setPage(0)
  }, [revealSession])

  useEffect(() => {
    if (
      !revealSession
      || handledRevealRequestRef.current === revealSession.requestId
      || normalizedQuery !== revealSession.sessionId
      || searchLoading
      || !historyPage.items.some(item => item.historyKey === revealSession.sessionHandle)
    ) return
    const card = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="code-session-history-card"]'))
      .find(candidate => candidate.dataset.sessionHandle === revealSession.sessionHandle)
    const primary = card?.querySelector<HTMLButtonElement>('[data-testid="code-session-history-primary"]')
    if (!primary) return
    handledRevealRequestRef.current = revealSession.requestId
    primary.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest' })
  }, [historyPage.items, normalizedQuery, revealSession, searchLoading])

  useEffect(() => {
    if (page !== historyPage.page) setPage(historyPage.page)
  }, [historyPage.page, page])

  const showNextPage = async () => {
    const nextPage = historyPage.page + 1
    if (!grouped && nextPage < historyPage.totalPages) {
      setPage(nextPage)
      return
    }
    if (!canLoadMore || loadingNextPage) return

    setLoadingNextPage(true)
    try {
      if (await onLoadMoreAgentSessions() && !grouped) setPage(nextPage)
    } finally {
      setLoadingNextPage(false)
    }
  }

  const renderItem = (item: HistoryAgentItem) => {
    const openOnMainPage = openSessionKeys.has(historyItemSessionKey(item))
    if (item.kind === 'run') {
      const { entry } = item
      return (
        <article
          key={item.historyKey}
          className="code-history-card archived"
          data-testid="code-archived-run-card"
        >
          <button
            type="button"
            className="code-history-card-primary"
            data-testid="code-archived-run-primary"
            aria-label={`${copy.continueRun}: ${historyRunTitle(entry)}`}
            onClick={() => onContinueRun(entry)}
          >
            <span className="code-history-card-copy">
              <span className="code-history-card-title">{historyRunTitle(entry)}</span>
              <HistoryMeta
                iconName={historyRunIconName(entry)}
                resumeId={historyItemSourceSession(item)?.sessionId}
                openOnMainPage={openOnMainPage}
                openOnMainPageLabel={copy.openOnMainPage}
              >
                {historyRunMeta(entry)}
              </HistoryMeta>
            </span>
          </button>
          <div className="code-history-actions">
            <span>{formatRelativeAge(item.updatedAt, now)}</span>
            <button
              type="button"
              data-testid="code-archived-run-continue"
              onClick={() => onContinueRun(entry)}
              aria-label={copy.continueRun}
              title={copy.continueRun}
            >
              <ArrowRightGlyph />
            </button>
          </div>
        </article>
      )
    }

    if (item.kind === 'agent') {
      const { agent } = item
      return (
        <article
          key={item.historyKey}
          className="code-history-card archived"
          data-testid="code-archived-agent-card"
        >
          <button
            type="button"
            className="code-history-card-primary"
            data-testid="code-archived-agent-primary"
            aria-label={`${copy.open}: ${agentTitle(agent)}`}
            onClick={() => onOpenArchivedAgent(agent.id)}
          >
            <span className="code-history-card-copy">
              <span className="code-history-card-title">{agentTitle(agent)}</span>
              <HistoryMeta
                iconName={historyArchivedAgentIconName(agent)}
                resumeId={historyItemSourceSession(item)?.sessionId}
                openOnMainPage={openOnMainPage}
                openOnMainPageLabel={copy.openOnMainPage}
              >
                {historyAgentMeta(agent)}
              </HistoryMeta>
            </span>
          </button>
          <div className="code-history-actions">
            <span>{formatRelativeAge(item.updatedAt, now)}</span>
            <button
              type="button"
              data-testid="code-archived-agent-open"
              onClick={() => onOpenArchivedAgent(agent.id)}
              aria-label={copy.open}
              title={copy.open}
            >
              <ExternalLinkGlyph />
            </button>
            <button
              type="button"
              data-testid="code-archived-agent-restore"
              onClick={() => onRestoreArchivedAgent(agent.id)}
              aria-label={copy.restore}
              title={copy.restore}
            >
              <ArrowRightGlyph />
            </button>
          </div>
        </article>
      )
    }

    const { session } = item
    const sessionTitle = session.title || copy.sessionFallbackTitle(session.providerName)
    return (
      <article
        key={item.historyKey}
        className={`code-history-card code-session${session.archived ? ' archived' : ''}`}
        data-testid="code-session-history-card"
        data-session-handle={item.historyKey}
      >
        <button
          type="button"
          className="code-history-card-primary"
          data-testid="code-session-history-primary"
          title={`Resume ID: ${session.id}`}
          aria-label={`${copy.open} ${sessionTitle}`}
          onClick={() => onPreviewSession(session.provider, session.id, session.providerHomeId, session)}
        >
          <span className="code-history-card-copy">
            <span className="code-history-card-title">{sessionTitle}</span>
            <HistoryMeta
              iconName={agentIconName(session.provider)}
              resumeId={grouped ? undefined : session.id}
              openOnMainPage={openOnMainPage}
              openOnMainPageLabel={copy.openOnMainPage}
            >
              {historySessionMeta(session, !grouped)}
            </HistoryMeta>
            <SessionTags tags={session.tags || []} limit={3} />
            {session.note ? <span className="code-history-note-excerpt" data-testid="code-history-note-excerpt" title={session.note}>{session.note}</span> : null}
            {hasQuery && session.searchSnippet ? (
              <span
                className="code-history-session-snippet"
                data-testid="code-history-session-snippet"
              >
                {renderHighlightedHistoryText(session.searchSnippet, session.searchSnippetRanges)}
              </span>
            ) : null}
          </span>
        </button>
        <div className="code-history-actions">
          <span>{formatRelativeAge(item.updatedAt, now)}</span>
        </div>
      </article>
    )
  }

  return (
    <div className="code-history-panel" data-testid="code-history-panel">
      <div className="code-history-panel-header">
        <div className="code-side-view-heading">
          <button
            type="button"
            className="code-side-view-back"
            data-testid="code-history-back"
            aria-label={copy.back}
            title={copy.back}
            onClick={onBack}
          >
            <ArrowLeftGlyph />
          </button>
          <h2>{copy.history}</h2>
        </div>
        <div className="code-search-panel-input code-history-search" data-testid="code-history-search-box">
          <span className="code-search-panel-icon" aria-hidden="true"><SearchGlyph /></span>
          <input
            type="text"
            role="searchbox"
            inputMode="search"
            value={query}
            onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              event.preventDefault()
              event.stopPropagation()
              onBack()
            }}
            placeholder={copy.searchHistory}
            aria-label={copy.searchHistory}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label={copy.clearSearch}>
              <CloseGlyph />
            </button>
          )}
        </div>
      </div>
      {availableTags.length > 0 ? (
        <div className="code-history-tag-filter code-content-toolbar" data-testid="code-history-tag-filter" aria-label={copy.history}>
          <button type="button" className="code-content-toolbar-text" aria-pressed={!selectedTag} onClick={() => onSelectTag?.('')}>{copy.searchAll}</button>
          {availableTags.map(tag => <button type="button" className="code-content-toolbar-text" key={tag.name} aria-pressed={selectedTag === tag.name}
            onClick={() => onSelectTag?.(selectedTag === tag.name ? '' : tag.name)}>{`${tag.name} ${tag.count}`}</button>)}
        </div>
      ) : null}
      {selectedTag && tagState.loading ? <div role="status" data-testid="code-session-tag-filter-loading">{copy.loading}</div> : null}
      {selectedTag && tagState.error ? <div role="alert">{tagState.error}</div> : null}
      {loading && totalHistoryItems === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-loading">
          <h2>{copy.loading}</h2>
        </div>
      ) : error && totalHistoryItems === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-error" role="alert">
          <h2>{error}</h2>
        </div>
      ) : totalHistoryItems === 0 && !canLoadMore ? (
        <div className="code-empty-workspace">
          <h2>{copy.noHistoryYet}</h2>
          <p>{copy.noHistoryDescription}</p>
        </div>
      ) : hasQuery && searchLoading && displayedHistoryAgents.length === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-search-loading">
          <h2>{copy.searching}</h2>
        </div>
      ) : (hasQuery || selectedTag) && displayedHistoryAgents.length === 0 ? (
        <div className="code-empty-workspace" data-testid="code-empty-history-search">
          <h2>{copy.noMatchingAgents}</h2>
        </div>
      ) : (
        <div className="code-history-list">
          {error ? <div className="code-history-refresh-error" data-testid="code-history-refresh-error" role="status">{error}</div> : null}
          <section className="code-history-section" data-testid="code-history-agents">
            {!grouped ? historyPage.items.map(renderItem) :
              groupHistory(displayedHistoryAgents).map(([key, group], index) => (
                <HistoryProject key={key} {...group} defaultOpen={index < RECENT_PROJECTS}
                  partial={canLoadMore} copy={copy} renderItem={renderItem} />
              ))}
          </section>
          {grouped ? (
            canLoadMore && <button type="button" className="code-history-more"
              disabled={loadingNextPage} onClick={() => void showNextPage()}>
              {loadingNextPage ? copy.loading : copy.loadMoreChanges}
              {providerSessionTotal !== null && ` · ${copy.historyProviderSessionTotal(providerSessionTotal)}`}
            </button>
          ) : <nav className="code-history-pagination" data-testid="code-history-pagination" aria-label={copy.historyPagination}>
            <button
              type="button"
              onClick={() => setPage(current => Math.max(0, current - 1))}
              disabled={historyPage.page === 0}
              aria-label={copy.previousPage}
              title={copy.previousPage}
            >
              <ChevronLeftGlyph />
            </button>
            <span data-testid="code-history-page-status">
              {copy.historyPageStatus(
                historyPage.page + 1,
                historyPage.totalPages,
                historyPage.totalItems,
                canLoadMore
              )}
              {providerSessionTotal !== null && ` · ${copy.historyProviderSessionTotal(selectedTag ? tagState.sessions.length : providerSessionTotal)}`}
            </span>
            <button
              type="button"
              onClick={() => void showNextPage()}
              disabled={loadingNextPage || (
                historyPage.page >= historyPage.totalPages - 1 && !canLoadMore
              )}
              aria-label={copy.nextPage}
              title={copy.nextPage}
            >
              <ChevronRightGlyph />
            </button>
          </nav>}
        </div>
      )}
    </div>
  )
}
