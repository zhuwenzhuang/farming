import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  ChevronUpGlyph,
  CloseGlyph,
  ExternalLinkGlyph,
  SearchGlyph,
  TerminalSquareGlyph,
} from '@/components/IconGlyphs'
import {
  CHATS_PROJECT_ID,
  UNASSIGNED_PROJECT_ID,
  agentSessionHistoryProjectId,
  agentSessionId,
  agentSessionUpdatedAt,
  effortLabel,
  isOtherHistoryDirectory,
  projectNameForWorkspace,
  projectWorkspaceForAgent,
} from './model'
import { historyAgentSessionsForSessions } from './agent-list-state'
import type { HistoryProject } from './agent-session-inventory'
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
  mainPageKeys?: ReadonlySet<string>
  projects?: HistoryProject[]
  partial?: boolean
  inventoryRevision?: number
  openSessionKeys: ReadonlySet<string>
  loading: boolean
  error: string
  providerSessionTotal: number | null
  revealSession: { requestId: number; sessionHandle: string; sessionId: string } | null
  now: number
  onOpenLiveSession?: (sessionKey: string) => boolean
  onPreviewSession: (provider: string, sessionId: string, providerHomeId?: string, session?: AgentSessionHistoryItem) => void
  onContinueRun: (entry: TaskHistoryEntry) => void
  onOpenArchivedAgent: (agentId: string) => void
  onRestoreArchivedAgent: (agentId: string) => void
  searchAgentSessions: (query: string, signal: AbortSignal, project?: string) => Promise<AgentSessionHistoryItem[]>
  canLoadMoreAgentSessions: boolean
  onLoadMoreAgentSessions: () => boolean | Promise<boolean>
  onBack: () => void
  onNewAgent?: () => void
  copy: CodeCopy
}

const HISTORY_SEARCH_DEBOUNCE_MS = 150
const HISTORY_PAGE_SIZE = 12
const COLLAPSED_PRIMARY_PROJECTS = 5

interface ProjectFilterEntry {
  id: string
  label: string
  title: string
  updatedAt: number
  other: boolean
}

function itemProjectId(
  item: HistoryAgentItem,
  canonicalProjectBySessionKey?: ReadonlyMap<string, string>,
) {
  if (item.kind === 'session') return agentSessionHistoryProjectId(item.session)
  const sessionKey = historyItemSessionKey(item)
  if (sessionKey && canonicalProjectBySessionKey?.has(sessionKey)) {
    return canonicalProjectBySessionKey.get(sessionKey)!
  }
  return item.kind === 'agent'
    ? projectWorkspaceForAgent(item.agent) || UNASSIGNED_PROJECT_ID
    : historyRunWorkspace(item.entry) || UNASSIGNED_PROJECT_ID
}

function shortDistinguishingLabel(displayPath: string, peers: readonly string[], basename: string): string {
  const segments = displayPath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (segments.length <= 2) return segments.join('/') || displayPath
  const parentTwo = segments.slice(-2).join('/')
  const sameParentTwo = peers.filter(peer => peer !== displayPath
    && peer.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/') === parentTwo)
  if (sameParentTwo.length === 0) return parentTwo
  // Walk from root to find the first segment that separates this path from duplicates
  // (e.g., disk6/.../odps_src vs disk13/.../odps_src) instead of truncating the tail.
  const peerSegments = sameParentTwo.map(peer => peer.replace(/\\/g, '/').split('/').filter(Boolean))
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]
    if (seg === '~') continue
    if (peerSegments.some(other => other[i] !== seg)) {
      return i === segments.length - 2 ? `${seg}/${basename}` : `${seg}/…/${basename}`
    }
  }
  return displayPath
}

function buildProjectFilters(
  items: readonly HistoryAgentItem[],
  serverProjects: readonly HistoryProject[] | undefined,
  canonicalProjectByResumeKey?: ReadonlyMap<string, string>,
): { primary: ProjectFilterEntry[]; other: ProjectFilterEntry[]; labelById: Map<string, string> } {
  const byId = new Map<string, { updatedAt: number; other: boolean }>()
  for (const project of serverProjects || []) {
    byId.set(project.id, {
      updatedAt: project.updatedAt,
      other: project.other === true || isOtherHistoryDirectory(project.id),
    })
  }
  for (const item of items) {
    const id = itemProjectId(item, canonicalProjectByResumeKey)
    const existing = byId.get(id)
    if (!existing) {
      byId.set(id, { updatedAt: item.updatedAt, other: isOtherHistoryDirectory(id) })
    } else if (item.updatedAt > existing.updatedAt) {
      existing.updatedAt = item.updatedAt
    }
  }

  const raw = [...byId.entries()]
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .map(([id, info]) => {
      const special = id === CHATS_PROJECT_ID || id === UNASSIGNED_PROJECT_ID
      const name = id === CHATS_PROJECT_ID
        ? 'Chats'
        : id === UNASSIGNED_PROJECT_ID
          ? 'Agent Sessions'
          : projectNameForWorkspace(id)
      const displayPath = special ? name : formatWorkspaceForDisplay(id)
      return { id, name, displayPath, title: special ? name : id, updatedAt: info.updatedAt, other: info.other }
    })

  const allByName = new Map<string, string[]>()
  const primaryByName = new Map<string, string[]>()
  for (const entry of raw) {
    const allList = allByName.get(entry.name)
    if (allList) allList.push(entry.displayPath)
    else allByName.set(entry.name, [entry.displayPath])
    if (!entry.other) {
      const primaryList = primaryByName.get(entry.name)
      if (primaryList) primaryList.push(entry.displayPath)
      else primaryByName.set(entry.name, [entry.displayPath])
    }
  }

  const labelById = new Map<string, string>()
  const primary: ProjectFilterEntry[] = []
  const other: ProjectFilterEntry[] = []
  for (const entry of raw) {
    // Disambiguate primary repositories only against other primary repositories
    // so deleted worktrees or temp folders in "Other directories" never force
    // a parent-path prefix onto an active repo's chip label.
    const peers = (entry.other ? allByName : primaryByName).get(entry.name) || []
    const label = peers.length <= 1
      ? entry.name
      : shortDistinguishingLabel(entry.displayPath, peers, entry.name)
    labelById.set(entry.id, label)
    const item: ProjectFilterEntry = {
      id: entry.id,
      label,
      title: entry.title,
      updatedAt: entry.updatedAt,
      other: entry.other,
    }
    if (entry.other) other.push(item)
    else primary.push(item)
  }
  return { primary, other, labelById }
}

function HistoryProjectFilter({
  primary,
  other,
  selected,
  select,
  copy,
}: {
  primary: readonly ProjectFilterEntry[]
  other: readonly ProjectFilterEntry[]
  selected: string
  select: (id: string) => void
  copy: CodeCopy
}) {
  const [expanded, setExpanded] = useState(false)
  const [otherOpen, setOtherOpen] = useState(false)

  if (primary.length === 0 && other.length === 0) return null

  const collapsedPrimary = primary.slice(0, COLLAPSED_PRIMARY_PROJECTS)
  const selectedEntry = selected
    ? primary.find(item => item.id === selected) || other.find(item => item.id === selected) || null
    : null
  const pinnedSelected = selectedEntry && !collapsedPrimary.some(item => item.id === selectedEntry.id)
    ? selectedEntry
    : null
  const visibleCollapsedPrimary = pinnedSelected
    ? [pinnedSelected, ...collapsedPrimary.slice(0, COLLAPSED_PRIMARY_PROJECTS - 1)]
    : collapsedPrimary
  const visiblePrimary = expanded ? primary : visibleCollapsedPrimary
  const selectedInOther = Boolean(selectedEntry?.other)
  const hasOverflowPrimary = primary.some(item => !visibleCollapsedPrimary.some(visible => visible.id === item.id))
  const otherOnlyExpand = !hasOverflowPrimary && other.length > 0
  const canExpand = hasOverflowPrimary || other.length > 0

  const handleSelect = (id: string) => {
    select(id)
    setExpanded(false)
    setOtherOpen(false)
  }

  const renderOtherProjectList = () => (
    <div className="code-history-project-list code-content-toolbar" data-testid="code-history-other-projects-list">
      {other.map(project => (
        <button
          type="button"
          key={project.id}
          title={project.title}
          data-testid="code-history-project"
          className="code-content-toolbar-text code-history-project-chip"
          aria-pressed={selected === project.id}
          onClick={() => handleSelect(selected === project.id ? '' : project.id)}
        >
          <span dir="auto">{project.label}</span>
        </button>
      ))}
    </div>
  )

  return (
    <div
      className={`code-history-project-filter${expanded ? ' expanded' : ''}`}
      role="group"
      aria-label={copy.searchAllProjects}
      data-testid="code-history-project-filter"
    >
      <div className="code-history-project-list code-content-toolbar">
        <button
          type="button"
          className="code-content-toolbar-text code-history-project-chip"
          aria-pressed={!selected}
          data-testid="code-history-all"
          onClick={() => handleSelect('')}
        >
          <span>{copy.searchAll}</span>
        </button>
        {visiblePrimary.map(project => (
          <button
            type="button"
            key={project.id}
            title={project.title}
            data-testid="code-history-project"
            className="code-content-toolbar-text code-history-project-chip"
            aria-pressed={selected === project.id}
            onClick={() => handleSelect(selected === project.id ? '' : project.id)}
          >
            <span dir="auto">{project.label}</span>
          </button>
        ))}
        {canExpand && (
          <button
            type="button"
            className={`code-content-toolbar-text ${otherOnlyExpand ? 'code-history-other-toggle' : 'code-history-project-expand'}`}
            data-testid={otherOnlyExpand ? 'code-history-other-projects-toggle' : 'code-history-projects-expand'}
            aria-expanded={expanded}
            onClick={() => setExpanded(current => {
              if (current) setOtherOpen(false)
              else if (selectedInOther) setOtherOpen(true)
              return !current
            })}
          >
            <span>
              {otherOnlyExpand
                ? copy.historyOtherDirectories(other.length)
                : expanded
                  ? copy.historyCollapseProjects
                  : copy.historyExpandProjects}
            </span>
            {expanded ? <ChevronUpGlyph /> : <ChevronDownGlyph />}
          </button>
        )}
      </div>
      {expanded && other.length > 0 && (
        <div className="code-history-other-projects code-content-toolbar">
          {primary.length <= COLLAPSED_PRIMARY_PROJECTS ? (
            renderOtherProjectList()
          ) : (
            <>
              <button
                type="button"
                className="code-content-toolbar-text code-history-other-toggle"
                data-testid="code-history-other-projects-toggle"
                aria-expanded={otherOpen}
                onClick={() => setOtherOpen(current => !current)}
              >
                <span>{copy.historyOtherDirectories(other.length)}</span>
                {otherOpen ? <ChevronUpGlyph /> : <ChevronDownGlyph />}
              </button>
              {otherOpen && renderOtherProjectList()}
            </>
          )}
        </div>
      )}
    </div>
  )
}

type ProjectPage = {
  id: string
  sessions: AgentSessionHistoryItem[]
  nextCursor: string
  total: number
}

async function fetchProjectPage(id: string, cursor: string, signal: AbortSignal): Promise<ProjectPage> {
  const params = new URLSearchParams({ history: 'page', project: id, limit: '60' })
  if (cursor) params.set('cursor', cursor)
  const response = await fetch(appPath(`/api/agent-sessions?${params}`), { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`Failed to load History: ${response.status}`)
  const data = await response.json() as {
    sessions?: AgentSessionHistoryItem[]
    nextCursor?: string
    hasMore?: boolean
    total?: number
  }
  const sessions = Array.isArray(data.sessions) ? data.sessions : []
  return {
    id,
    sessions,
    nextCursor: data.hasMore && typeof data.nextCursor === 'string' ? data.nextCursor : '',
    total: Number.isFinite(data.total) ? Math.max(sessions.length, Math.floor(data.total as number)) : sessions.length,
  }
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

function historyRunMeta(entry: TaskHistoryEntry, projectLabel?: string) {
  return historyMeta(projectLabel || formatWorkspaceForDisplay(historyRunWorkspace(entry)))
}

function historyAgentMeta(agent: Agent, projectLabel?: string) {
  return historyMeta(
    projectLabel || formatWorkspaceForDisplay(projectWorkspaceForAgent(agent)),
    agent.providerSessionProvider || agent.engineName,
  )
}

function historySessionMeta(session: AgentSessionHistoryItem, projectLabel?: string) {
  return historyMeta(
    projectLabel,
    session.providerName || session.provider,
    session.model,
    session.effort ? effortLabel(session.effort) : '',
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

function queryMatchesResumeId(resumeId: string | undefined, normalizedQuery: string): boolean {
  if (!resumeId || !normalizedQuery) return false
  const id = normalizeHistorySearchValue(resumeId)
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean)
  return tokens.length > 0 && tokens.every(token => id.includes(token))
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
        : [
            historySessionMeta(item.session, formatWorkspaceForDisplay(item.session.workspace || item.session.cwd || '')),
            item.session.provider,
            item.session.searchSnippet,
            ...(item.session.tags || []).map(tag => `#${tag}`),
            item.session.note,
          ]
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
  mainPageKeys,
  projects,
  partial = false,
  inventoryRevision = 0,
  openSessionKeys,
  loading,
  error,
  providerSessionTotal,
  revealSession,
  now,
  onOpenLiveSession,
  onPreviewSession,
  onContinueRun,
  onOpenArchivedAgent,
  onRestoreArchivedAgent,
  searchAgentSessions,
  canLoadMoreAgentSessions,
  onLoadMoreAgentSessions,
  onBack,
  onNewAgent,
  copy,
  availableTags = [],
  selectedTag = '',
  onSelectTag,
}: HistoryPanelProps) {
  const [query, setQuery] = useState('')
  const [selectedProject, setSelectedProject] = useState('')
  const [page, setPage] = useState(0)
  const [loadingNextPage, setLoadingNextPage] = useState(false)
  const projectGenerationRef = useRef(0)
  const projectLoadMoreAbortRef = useRef<AbortController | null>(null)
  const [projectState, setProjectState] = useState<{
    id: string
    revision: number
    loaded: boolean
    sessions: AgentSessionHistoryItem[]
    nextCursor: string
    total: number | null
    loading: boolean
    error: string
  }>({ id: '', revision: -1, loaded: false, sessions: [], nextCursor: '', total: null, loading: false, error: '' })
  const [tagState, setTagState] = useState<{ tag: string; sessions: AgentSessionHistoryItem[]; loading: boolean; error: string }>({
    tag: '', sessions: [], loading: false, error: '',
  })

  useEffect(() => {
    projectGenerationRef.current += 1
    projectLoadMoreAbortRef.current?.abort()
    projectLoadMoreAbortRef.current = null
    setLoadingNextPage(false)
    if (!selectedProject) {
      setProjectState({ id: '', revision: -1, loaded: false, sessions: [], nextCursor: '', total: null, loading: false, error: '' })
      return undefined
    }
    const requestGeneration = projectGenerationRef.current
    const controller = new AbortController()
    setProjectState(current => {
      const sameVersion = current.id === selectedProject && current.revision === inventoryRevision
      return {
        id: selectedProject,
        revision: inventoryRevision,
        loaded: sameVersion ? current.loaded : false,
        sessions: sameVersion ? current.sessions : [],
        nextCursor: sameVersion ? current.nextCursor : '',
        total: sameVersion ? current.total : null,
        loading: true,
        error: '',
      }
    })
    void fetchProjectPage(selectedProject, '', AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]))
      .then(result => {
        if (controller.signal.aborted || projectGenerationRef.current !== requestGeneration) return
        setProjectState({
          id: selectedProject,
          revision: inventoryRevision,
          loaded: true,
          sessions: result.sessions,
          nextCursor: result.nextCursor,
          total: result.total,
          loading: false,
          error: '',
        })
      })
      .catch(caught => {
        if (controller.signal.aborted || projectGenerationRef.current !== requestGeneration) return
        setProjectState({
          id: selectedProject,
          revision: inventoryRevision,
          loaded: false,
          sessions: [],
          nextCursor: '',
          total: null,
          loading: false,
          error: caught instanceof Error ? caught.message : String(caught),
        })
      })
    return () => {
      controller.abort()
      projectLoadMoreAbortRef.current?.abort()
      projectLoadMoreAbortRef.current = null
    }
  }, [selectedProject, inventoryRevision, partial])

  useEffect(() => {
    if (!selectedTag) return
    const controller = new AbortController()
    setTagState({ tag: selectedTag, sessions: [], loading: true, error: '' })
    void (async () => {
      const sessions: AgentSessionHistoryItem[] = []
      const params = new URLSearchParams({ tag: selectedTag, limit: '1000', force: '1' })
      try {
        for (;;) {
          const response = await fetch(appPath(`/api/agent-sessions?${params}`), {
            cache: 'no-store',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          })
          if (!response.ok) throw new Error(`Failed to filter History: ${response.status}`)
          const data = await response.json() as { sessions: AgentSessionHistoryItem[]; hasMore: boolean; nextCursor: string }
          sessions.push(...data.sessions)
          if (!data.hasMore) break
          if (!data.nextCursor || data.nextCursor === params.get('cursor')) throw new Error('Invalid History pagination')
          params.set('cursor', data.nextCursor)
        }
        if (!controller.signal.aborted) setTagState({ tag: selectedTag, sessions, loading: false, error: '' })
      } catch (caught) {
        if (!controller.signal.aborted) {
          setTagState({ tag: selectedTag, sessions: [], loading: false, error: caught instanceof Error ? caught.message : String(caught) })
        }
      }
    })()
    return () => controller.abort()
  }, [selectedTag])

  const projectSessions = useMemo(() => {
    if (!selectedProject || projectState.id !== selectedProject || !projectState.loaded) return null
    return mainPageKeys
      ? historyAgentSessionsForSessions(projectState.sessions, mainPageKeys, openSessionKeys)
      : projectState.sessions
  }, [mainPageKeys, openSessionKeys, projectState.id, projectState.loaded, projectState.sessions, selectedProject])

  const handledRevealRequestRef = useRef(0)
  const normalizedQuery = query.trim()
  const hasQuery = Boolean(normalizedQuery)
  const searchScopeKey = `${normalizedQuery}\0${selectedProject}`
  const pagedMode = hasQuery || Boolean(selectedTag)
  const [searchState, setSearchState] = useState<{
    scopeKey: string
    sessions: AgentSessionHistoryItem[]
    loading: boolean
  }>({ scopeKey: '', sessions: [], loading: false })
  const searchedSessions = useMemo(
    () => (searchState.scopeKey === searchScopeKey ? searchState.sessions : []),
    [searchScopeKey, searchState.scopeKey, searchState.sessions],
  )
  const searchedSessionIds = useMemo(() => new Set(searchedSessions.map(agentSessionId)), [searchedSessions])

  const canonicalProjectByResumeKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const list of [agentSessions, projectSessions ?? [], searchedSessions]) {
      for (const session of list) {
        map.set(agentSessionId(session), agentSessionHistoryProjectId(session))
      }
    }
    return map
  }, [agentSessions, projectSessions, searchedSessions])

  const allTimelineItems = useMemo(
    () => buildHistoryAgentItems(archivedRuns, archivedAgents, agentSessions),
    [archivedRuns, archivedAgents, agentSessions],
  )
  const { primary: primaryProjects, other: otherProjects, labelById: projectLabelById } = useMemo(
    () => buildProjectFilters(allTimelineItems, projects, canonicalProjectByResumeKey),
    [allTimelineItems, canonicalProjectByResumeKey, projects],
  )

  const loadedSessions = selectedTag && tagState.tag === selectedTag && !tagState.loading
    ? tagState.sessions
    : selectedProject && projectSessions !== null
      ? projectSessions
      : agentSessions

  const historyAgents = useMemo(() => buildHistoryAgentItems(
    archivedRuns,
    archivedAgents,
    hasQuery ? mergeHistoryAgentSessions(loadedSessions, searchedSessions) : loadedSessions,
  ), [archivedAgents, archivedRuns, hasQuery, loadedSessions, searchedSessions])

  const displayedHistoryAgents = useMemo(() => {
    const filteredByQuery = filterHistoryAgentItems(historyAgents, normalizedQuery, searchedSessionIds)
    return filteredByQuery.filter(item => {
      if (selectedProject && itemProjectId(item, canonicalProjectByResumeKey) !== selectedProject) return false
      if (selectedTag && !(item.kind === 'session' && item.session.tags?.includes(selectedTag))) return false
      return true
    })
  }, [canonicalProjectByResumeKey, historyAgents, normalizedQuery, searchedSessionIds, selectedProject, selectedTag])

  const historyPage = getHistoryAgentPage(displayedHistoryAgents, page)
  // Search and tag filters already query the full server-side session set.
  // Never advertise a fake "1+" page or load unrelated unsearched sessions.
  const canLoadMore = !hasQuery && !selectedTag && (
    selectedProject
      ? Boolean(projectState.id === selectedProject && projectState.loaded && projectState.nextCursor)
      : canLoadMoreAgentSessions
  )
  const totalHistoryItems = historyAgents.length
  const filtered = Boolean(hasQuery || selectedTag || selectedProject)
  const searchLoading = hasQuery && (searchState.scopeKey !== searchScopeKey || searchState.loading)
  const projectLoading = Boolean(selectedProject && projectState.id === selectedProject && projectState.loading)
  const syncingInline = (loading || partial || projectLoading) && displayedHistoryAgents.length > 0

  useEffect(() => {
    if (!normalizedQuery) {
      setSearchState({ scopeKey: '', sessions: [], loading: false })
      return undefined
    }

    const controller = new AbortController()
    setSearchState({ scopeKey: searchScopeKey, sessions: [], loading: true })
    const timer = window.setTimeout(() => {
      searchAgentSessions(normalizedQuery, controller.signal, selectedProject)
        .then(sessions => {
          if (!controller.signal.aborted) {
            setSearchState({ scopeKey: searchScopeKey, sessions, loading: false })
          }
        })
        .catch(caught => {
          if (caught instanceof DOMException && caught.name === 'AbortError') return
          if (!controller.signal.aborted) {
            setSearchState({ scopeKey: searchScopeKey, sessions: [], loading: false })
          }
        })
    }, HISTORY_SEARCH_DEBOUNCE_MS)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [normalizedQuery, searchAgentSessions, searchScopeKey, selectedProject])

  useEffect(() => {
    setPage(0)
  }, [normalizedQuery, selectedProject, selectedTag])

  useEffect(() => {
    if (!revealSession) return
    setSelectedProject('')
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

  const loadMoreTimeline = async () => {
    if (!canLoadMore || loadingNextPage) return
    setLoadingNextPage(true)
    const requestGeneration = projectGenerationRef.current
    const targetProject = selectedProject
    const targetCursor = projectState.nextCursor
    let controller: AbortController | null = null
    try {
      if (targetProject && projectState.id === targetProject && projectState.loaded && targetCursor) {
        projectLoadMoreAbortRef.current?.abort()
        controller = new AbortController()
        projectLoadMoreAbortRef.current = controller
        const result = await fetchProjectPage(
          targetProject,
          targetCursor,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        )
        if (controller.signal.aborted || projectGenerationRef.current !== requestGeneration) return
        setProjectState(current => {
          if (current.id !== targetProject || current.nextCursor !== targetCursor) return current
          const seen = new Set(current.sessions.map(agentSessionId))
          const merged = [...current.sessions]
          for (const session of result.sessions) {
            const key = agentSessionId(session)
            if (!seen.has(key)) {
              seen.add(key)
              merged.push(session)
            }
          }
          return { ...current, sessions: merged, nextCursor: result.nextCursor, total: result.total, error: '' }
        })
      } else {
        await onLoadMoreAgentSessions()
      }
    } catch (caught) {
      if (controller?.signal.aborted || projectGenerationRef.current !== requestGeneration) return
      if (targetProject) {
        setProjectState(current => (
          current.id === targetProject
            ? { ...current, error: caught instanceof Error ? caught.message : String(caught) }
            : current
        ))
      }
    } finally {
      if (controller && projectLoadMoreAbortRef.current === controller) {
        projectLoadMoreAbortRef.current = null
      }
      if (projectGenerationRef.current === requestGeneration) {
        setLoadingNextPage(false)
      }
    }
  }

  const showNextSearchPage = () => {
    const nextPage = historyPage.page + 1
    if (nextPage < historyPage.totalPages) setPage(nextPage)
  }

  const renderItem = (item: HistoryAgentItem) => {
    const itemSessionKey = historyItemSessionKey(item)
    const openOnMainPage = openSessionKeys.has(itemSessionKey)
    const projectId = itemProjectId(item, canonicalProjectByResumeKey)
    const projectLabel = selectedProject
      ? undefined
      : projectLabelById.get(projectId)
    const sourceSessionId = historyItemSourceSession(item)?.sessionId
    const matchedResumeId = hasQuery && queryMatchesResumeId(sourceSessionId, normalizeHistorySearchValue(normalizedQuery))
      ? sourceSessionId
      : undefined

    if (item.kind === 'run') {
      const { entry } = item
      const activateRun = () => {
        if (openOnMainPage && onOpenLiveSession?.(itemSessionKey)) return
        onContinueRun(entry)
      }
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
            title={sourceSessionId ? `Resume ID: ${sourceSessionId}` : historyRunWorkspace(entry) || undefined}
            aria-label={`${copy.continueRun}: ${historyRunTitle(entry)}`}
            onClick={activateRun}
          >
            <span className="code-history-card-copy">
              <span className="code-history-card-title">{historyRunTitle(entry)}</span>
              <HistoryMeta
                iconName={historyRunIconName(entry)}
                resumeId={matchedResumeId}
                openOnMainPage={openOnMainPage}
                openOnMainPageLabel={copy.openOnMainPage}
              >
                {historyRunMeta(entry, projectLabel)}
              </HistoryMeta>
            </span>
          </button>
          <div className="code-history-actions">
            <span>{formatRelativeAge(item.updatedAt, now)}</span>
            <button
              type="button"
              data-testid="code-archived-run-continue"
              onClick={activateRun}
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
      const activateArchivedAgent = () => {
        if (openOnMainPage && onOpenLiveSession?.(itemSessionKey)) return
        onOpenArchivedAgent(agent.id)
      }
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
            title={sourceSessionId ? `Resume ID: ${sourceSessionId}` : projectWorkspaceForAgent(agent) || undefined}
            aria-label={`${copy.open}: ${agentTitle(agent)}`}
            onClick={activateArchivedAgent}
          >
            <span className="code-history-card-copy">
              <span className="code-history-card-title">{agentTitle(agent)}</span>
              <HistoryMeta
                iconName={historyArchivedAgentIconName(agent)}
                resumeId={matchedResumeId}
                openOnMainPage={openOnMainPage}
                openOnMainPageLabel={copy.openOnMainPage}
              >
                {historyAgentMeta(agent, projectLabel)}
              </HistoryMeta>
            </span>
          </button>
          <div className="code-history-actions">
            <span>{formatRelativeAge(item.updatedAt, now)}</span>
            <button
              type="button"
              data-testid="code-archived-agent-open"
              onClick={activateArchivedAgent}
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
              resumeId={matchedResumeId}
              openOnMainPage={openOnMainPage}
              openOnMainPageLabel={copy.openOnMainPage}
            >
              {historySessionMeta(session, projectLabel)}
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

  const effectiveTotal = selectedProject && projectState.id === selectedProject && projectState.total !== null
    ? projectState.total
    : selectedTag
      ? tagState.sessions.length
      : providerSessionTotal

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

      <HistoryProjectFilter
        primary={primaryProjects}
        other={otherProjects}
        selected={selectedProject}
        select={setSelectedProject}
        copy={copy}
      />

      {availableTags.length > 0 ? (
        <div className="code-history-tag-filter code-content-toolbar" data-testid="code-history-tag-filter" aria-label={copy.history}>
          <button type="button" className="code-content-toolbar-text" aria-pressed={!selectedTag} onClick={() => onSelectTag?.('')}>{copy.searchAll}</button>
          {availableTags.map(tag => <button type="button" className="code-content-toolbar-text" key={tag.name} aria-pressed={selectedTag === tag.name}
            onClick={() => onSelectTag?.(selectedTag === tag.name ? '' : tag.name)}>{`${tag.name} ${tag.count}`}</button>)}
        </div>
      ) : null}

      {selectedTag && tagState.loading ? <div role="status" data-testid="code-session-tag-filter-loading">{copy.loading}</div> : null}
      {selectedTag && tagState.error ? <div role="alert">{tagState.error}</div> : null}
      {selectedProject && projectState.error ? <div className="code-history-refresh-error" role="alert">{projectState.error}</div> : null}

      {(loading || projectLoading || (partial && !error && !filtered)) && displayedHistoryAgents.length === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-loading">
          <h2>{copy.loading}</h2>
        </div>
      ) : error && totalHistoryItems === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-error" role="alert">
          <h2>{error}</h2>
        </div>
      ) : hasQuery && searchLoading && displayedHistoryAgents.length === 0 ? (
        <div className="code-empty-workspace" data-testid="code-history-search-loading">
          <h2>{copy.searching}</h2>
        </div>
      ) : filtered && displayedHistoryAgents.length === 0 ? (
        <div className="code-empty-workspace" data-testid="code-empty-history-search">
          <h2>{copy.noMatchingAgents}</h2>
        </div>
      ) : totalHistoryItems === 0 && !canLoadMore ? (
        <div className="code-empty-workspace">
          <h2>{copy.noHistoryYet}</h2>
          <p>{copy.noHistoryDescription}</p>
          {onNewAgent && <button type="button" onClick={onNewAgent} data-testid="code-history-new-agent">{copy.newAgent}</button>}
        </div>
      ) : (
        <div className="code-history-list">
          {error ? <div className="code-history-refresh-error" data-testid="code-history-refresh-error" role="status">{error}</div> : null}
          {(syncingInline || (hasQuery && searchLoading)) ? (
            <div className="code-history-syncing" data-testid="code-history-syncing" role="status">
              {hasQuery && searchLoading ? copy.searching : copy.historySyncingSessions}
            </div>
          ) : null}
          <section className="code-history-section" data-testid="code-history-agents">
            {(pagedMode ? historyPage.items : displayedHistoryAgents).map(renderItem)}
          </section>
          {!pagedMode ? (
            canLoadMore && (
              <button
                type="button"
                className="code-history-more"
                data-testid="code-history-load-more"
                disabled={loadingNextPage}
                onClick={() => void loadMoreTimeline()}
              >
                {loadingNextPage ? copy.loading : copy.loadMoreChanges}
                {effectiveTotal !== null && ` · ${copy.historyProviderSessionTotal(effectiveTotal)}`}
              </button>
            )
          ) : (
            <nav className="code-history-pagination" data-testid="code-history-pagination" aria-label={copy.historyPagination}>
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
                  false,
                )}
                {effectiveTotal !== null && ` · ${copy.historyProviderSessionTotal(effectiveTotal)}`}
              </span>
              <button
                type="button"
                onClick={showNextSearchPage}
                disabled={historyPage.page >= historyPage.totalPages - 1}
                aria-label={copy.nextPage}
                title={copy.nextPage}
              >
                <ChevronRightGlyph />
              </button>
            </nav>
          )}
        </div>
      )}
    </div>
  )
}
