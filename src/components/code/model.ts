import { compareProjectAgents } from './agent-selection'
import type { Agent } from '@/types/agent'
import { projectWorkspaceFromAgentState } from '../../../shared/agent-state-semantics.js'
import {
  CHATS_PROJECT_ID,
  UNASSIGNED_PROJECT_ID,
  encodeProviderSessionKey,
  historySessionProjectId,
  isOtherHistoryDirectory,
  sessionProjectId,
} from '../../../shared/provider-session-identity.js'
import { formatWorkspaceForDisplay } from '@/lib/workspace-options'
import type {
  AgentSessionHistoryItem,
  CodexModelOption,
  ProjectGroup,
  SearchTarget,
} from './types'

export const MAIN_AGENT_PROJECT_ID = '__farming_main_agent__'
export { CHATS_PROJECT_ID, UNASSIGNED_PROJECT_ID, isOtherHistoryDirectory }

export function workspaceTargetId(target: SearchTarget) {
  if (target.kind === 'agent-session') {
    return encodeProviderSessionKey(target.provider, target.id, target.providerHomeId)
  }
  return `${target.kind}:${target.id}`
}

export function basename(path: string) {
  const normalized = path.replace(/\\/g, '/')
  if (/^[A-Za-z]:\/?$/.test(normalized)) return path
  const trimmed = normalized.replace(/\/+$/, '')
  return trimmed.split('/').filter(Boolean).pop() || trimmed || 'Farming'
}

export function projectWorkspaceForAgent(agent: Agent) {
  return projectWorkspaceFromAgentState(agent) || 'Farming'
}

export function projectNameForWorkspace(workspace: string) {
  if (workspace === '/' || /^[A-Za-z]:[\\/]?$/.test(workspace)) return workspace
  if (!workspace) return 'Farming'
  return basename(workspace)
}

export function compactPath(path: string) {
  if (!path) return 'No workspace'
  const home = typeof window !== 'undefined' ? '' : ''
  return home ? path.replace(home, '~') : path
}

export function effortLabel(effort: string) {
  if (effort === 'xhigh') return 'Extra High'
  if (!effort) return 'Config'
  return `${effort.slice(0, 1).toUpperCase()}${effort.slice(1)}`
}

export function splitModelPreset(preset: string | undefined) {
  if (!preset || preset === 'config') return { model: 'config', effort: 'config' }
  const [model = 'config', effort = 'config'] = preset.split(':')
  return { model, effort }
}

export function codexModelDisplayName(option: CodexModelOption | undefined, value: string) {
  if (/^gpt-/i.test(value)) {
    return (option?.displayName || option?.label || value)
      .replace(/^gpt-/i, '')
      .replace(/^GPT-/i, '')
  }
  if (option?.displayName) return option.displayName
  return option?.label || value || 'Model'
}

export function normalizeModelCatalog(data: { catalog?: CodexModelOption[] }) {
  return Array.isArray(data.catalog)
    ? data.catalog.filter(option => option && typeof option.value === 'string' && typeof option.label === 'string')
    : []
}

export function agentSessionId(session: Pick<AgentSessionHistoryItem, 'provider' | 'id' | 'providerHomeId'>) {
  return encodeProviderSessionKey(session.provider, session.id, session.providerHomeId)
}

export function formatAgentSessionWorkspace(session: AgentSessionHistoryItem) {
  const workspace = session.workspace || session.cwd
  if (workspace) return formatWorkspaceForDisplay(workspace)
  return session.projectless ? 'Chats' : session.providerName || 'Agent'
}

export function agentSessionWorkspace(session: AgentSessionHistoryItem) {
  return session.projectless ? '' : session.workspace || session.cwd || ''
}

export function agentSessionWorkingDirectory(session: AgentSessionHistoryItem) {
  return session.cwd || session.workspace || ''
}

export function agentSessionProjectId(session: AgentSessionHistoryItem) {
  return sessionProjectId(session)
}

export function agentSessionHistoryProjectId(session: AgentSessionHistoryItem) {
  return historySessionProjectId(session)
}

export function agentSessionProjectName(session: AgentSessionHistoryItem) {
  if (session.projectless) return 'Chats'
  const workspace = agentSessionWorkspace(session)
  return workspace ? projectNameForWorkspace(workspace) : 'Agent Sessions'
}

export function agentSessionUpdatedAt(session: AgentSessionHistoryItem) {
  const timestamp = Date.parse(session.updatedAt || session.createdAt || '')
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function compareAgentSessions(a: AgentSessionHistoryItem, b: AgentSessionHistoryItem) {
  return agentSessionUpdatedAt(b) - agentSessionUpdatedAt(a)
}

export function groupAgentsByProject(agents: Agent[], agentSessions: AgentSessionHistoryItem[]): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>()

  agents.forEach(agent => {
    const workspace = projectWorkspaceForAgent(agent)
    const id = agent.isMain ? MAIN_AGENT_PROJECT_ID : workspace
    const group = groups.get(id) ?? {
      id,
      name: agent.isMain ? 'Main Agent' : projectNameForWorkspace(workspace),
      workspace,
      agents: [],
      agentSessions: [],
      hasMain: false,
      hasProjectAgent: false,
      hasAgentSession: false,
      gitWorktree: agent.gitWorktree ?? null,
    }
    group.agents.push(agent)
    group.hasMain ||= agent.isMain
    group.hasProjectAgent ||= !agent.isMain
    if (agent.gitWorktree?.workspace) group.gitWorktree = agent.gitWorktree
    group.name = group.hasMain ? 'Main Agent' : projectNameForWorkspace(group.workspace)
    groups.set(id, group)
  })

  agentSessions.forEach(session => {
    const id = agentSessionProjectId(session)
    const workspace = agentSessionWorkspace(session)
    const group = groups.get(id) ?? {
      id,
      name: agentSessionProjectName(session),
      workspace,
      agents: [],
      agentSessions: [],
      hasMain: false,
      hasProjectAgent: false,
      hasAgentSession: false,
      gitWorktree: null,
    }
    group.agentSessions.push(session)
    group.hasAgentSession = true
    groups.set(id, group)
  })

  return Array.from(groups.values()).map(group => ({
    ...group,
    agents: group.agents.sort(compareProjectAgents),
    agentSessions: group.agentSessions.sort(compareAgentSessions),
  })).sort((a, b) => {
    const aHasMain = a.agents.some(agent => agent.isMain)
    const bHasMain = b.agents.some(agent => agent.isMain)
    if (aHasMain !== bHasMain) return aHasMain ? -1 : 1
    const aIsChats = a.id === CHATS_PROJECT_ID
    const bIsChats = b.id === CHATS_PROJECT_ID
    if (aIsChats !== bIsChats) return aIsChats ? 1 : -1
    return a.name.localeCompare(b.name)
  })
}
