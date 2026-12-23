import type { AgentSessionHistoryItem } from './types'
import { agentSessionId } from './model'

export interface HistoryProject {
  id: string
  updatedAt: number
  count?: number
  other?: boolean
}

export interface AgentSessionPage {
  partial?: boolean
  projects?: HistoryProject[]
  availableTags?: Array<{ name: string; count: number }>
  sessions: AgentSessionHistoryItem[]
  nextCursor: string
  hasMore: boolean
  total: number
}

export interface AgentSessionInventoryState {
  revision: number
  projects?: HistoryProject[]
  availableTags?: Array<{ name: string; count: number }>
  pageSize: number
  sessions: AgentSessionHistoryItem[]
  nextCursor: string
  hasMore: boolean
  total: number | null
  loadedCount: number
}

export type AgentSessionInventoryAction =
  | { type: 'curation-updated'; provider: string; sessionId: string; providerHomeId: string; tags: string[]; note: string }
  | { type: 'first-page-replaced'; page: AgentSessionPage }
  | { type: 'page-appended'; page: AgentSessionPage }
  | { type: 'visible-page-replaced'; page: AgentSessionPage }
  | {
    type: 'session-resumed'
    provider: string
    sessionId: string
    providerHomeId: string
  }

export function createAgentSessionInventoryState(pageSize: number): AgentSessionInventoryState {
  return {
    revision: 0,
    pageSize,
    sessions: [],
    nextCursor: '',
    hasMore: false,
    total: null,
    loadedCount: pageSize,
  }
}

function replaceFirstPage(
  state: AgentSessionInventoryState,
  page: AgentSessionPage,
): AgentSessionInventoryState {
  return {
    ...state,
    revision: state.revision + 1,
    projects: page.projects ?? state.projects,
    sessions: page.sessions,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    total: page.total,
    availableTags: page.availableTags,
    loadedCount: Math.max(state.pageSize, page.sessions.length),
  }
}

function appendPage(
  state: AgentSessionInventoryState,
  page: AgentSessionPage,
): AgentSessionInventoryState {
  const seen = new Set(state.sessions.map(agentSessionId))
  const sessions = [...state.sessions]
  page.sessions.forEach(session => {
    const sessionId = agentSessionId(session)
    if (seen.has(sessionId)) return
    seen.add(sessionId)
    sessions.push(session)
  })
  return {
    ...state,
    revision: state.revision + 1,
    sessions,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    total: page.total,
    availableTags: page.availableTags,
    loadedCount: Math.max(state.pageSize, sessions.length),
  }
}

export function reduceAgentSessionInventory(
  state: AgentSessionInventoryState,
  action: AgentSessionInventoryAction,
): AgentSessionInventoryState {
  switch (action.type) {
    case 'curation-updated': {
      const matches = (session: AgentSessionHistoryItem) => session.provider === action.provider && session.id === action.sessionId && (session.providerHomeId || 'default') === action.providerHomeId
      if (!state.sessions.some(matches)) return state
      const previous = state.sessions.find(matches)?.tags || []
      const counts = new Map((state.availableTags || []).map(tag => [tag.name, tag.count]))
      for (const tag of previous) counts.set(tag, Math.max(0, (counts.get(tag) || 0) - 1))
      for (const tag of action.tags) counts.set(tag, (counts.get(tag) || 0) + 1)
      return {
        ...state,
        sessions: state.sessions.map(session => matches(session) ? { ...session, tags: action.tags, note: action.note } : session),
        availableTags: [...counts].filter(([, count]) => count > 0).map(([name, count]) => ({ name, count })).sort((first, second) => second.count - first.count || first.name.localeCompare(second.name)),
      }
    }
    case 'first-page-replaced':
      return replaceFirstPage(state, action.page)
    case 'page-appended':
      return appendPage(state, action.page)
    case 'visible-page-replaced':
      return {
        ...state,
        revision: state.revision + 1,
        projects: action.page.projects ?? state.projects,
        sessions: action.page.sessions,
        nextCursor: action.page.nextCursor,
        hasMore: action.page.hasMore,
        availableTags: action.page.availableTags,
      }
    case 'session-resumed': {
      const providerHomeId = action.providerHomeId || 'default'
      return {
        ...state,
        sessions: state.sessions.map(session => (
          session.provider === action.provider
          && session.id === action.sessionId
          && (session.providerHomeId || 'default') === providerHomeId
            ? { ...session, archived: false }
            : session
        )),
      }
    }
  }
}
