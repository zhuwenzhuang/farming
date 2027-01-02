import type { Agent, ProjectAgentSummary } from '@/types/agent'
import type { UiAppearance, UiLanguage } from '@/lib/ui-preferences'

export type { UiAppearance, UiLanguage } from '@/lib/ui-preferences'
export type { WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'

export interface ProjectGroup {
  id: string
  name: string
  workspace: string
  agents: Agent[]
  agentSessions: AgentSessionHistoryItem[]
  hasMain: boolean
  hasProjectAgent: boolean
  hasAgentSession: boolean
  hasOpenFile?: boolean
  gitWorktree?: Agent['gitWorktree']
  hiddenAgentSessionCount?: number
  agentSessionRevealCount?: number
  agentSessionsExpanded?: boolean
  agentSummary?: ProjectAgentSummary
  pinned?: boolean
}

export type SearchTarget =
  | { kind: 'agent'; id: string }
  | { kind: 'agent-session'; provider: string; id: string; providerHomeId?: string }

export type WorkspaceSearchScope = 'all' | 'files' | 'agents' | 'sessions'
export type WorkspaceSearchCounts = Record<WorkspaceSearchScope, number>

export interface WorkspaceHistorySettings {
  lastMainWorkspace?: string
  workspaceHistory?: string[]
  projectWorkspaces?: string[]
  pinnedProjectWorkspaces?: string[]
  projectNames?: Record<string, string>
  mainPageSessionKeys?: string[]
}

export type CodexApprovalMode = 'ask' | 'approve' | 'full' | 'custom'
export type ClaudePermissionMode = 'acceptEdits' | 'auto' | 'bypassPermissions' | 'default' | 'dontAsk' | 'plan'
export type CodexModelPreset = string
export type MainPaneMode = 'terminal' | 'editor' | 'browser' | 'computer'
export type ComposerMode = 'default' | 'goal' | 'plan'
export type CodeModelPickerPane = 'model' | 'speed' | null

export interface AgentHomeSetting {
  id: string
  modelProxyUrl?: string
  allowAcpTelemetry?: boolean
  acpRuntime?: {
    mode: 'managed' | 'custom'
    executable: string
  }
  newAgentDefaults?: {
    model: string
    reasoning: string
    fast: 'inherit' | 'on' | 'off' | 'ultrafast'
  }
  order?: number
  path: string
}

export type AgentHomesSettings = Record<string, AgentHomeSetting[]>

export interface GlobalSettings extends WorkspaceHistorySettings {
  instanceName?: string
  appearance?: UiAppearance
  composerFollowUpBehavior?: 'queue' | 'steer'
  stickyTurnPromptEnabled?: boolean
  language?: UiLanguage
  restReminderIntervalSeconds?: number | null
  dangerouslySkipAgentPermissionsByDefault?: boolean
  browserExtensionEnabled?: boolean
  computerExtensionEnabled?: boolean
  computerCompatibilityMode?: boolean
  computerImage?: string
  languageServerEnabled?: boolean
  searchTimeoutMs?: number
  readOnlyShareHours?: number
  telemetryEnabled?: boolean | null
  agentHomes?: AgentHomesSettings
  agentLaunchProfiles?: Record<string, {
    approvalMode?: CodexApprovalMode
    effort?: string
    homeId?: string
    model?: string
    modelPreset?: CodexModelPreset
    permissionMode?: ClaudePermissionMode
    reasoningEffort?: string
    runtimeMode?: 'terminal' | 'chat'
    serviceTier?: string
  }>
  codexApprovalMode?: CodexApprovalMode
  codexModelPreset?: CodexModelPreset
  codexModel?: string
  codexReasoningEffort?: string
  codexServiceTier?: string
}

export interface CodexReasoningOption {
  value: string
  label: string
  description?: string
  effort?: string
}

export interface CodexServiceTierOption {
  value: string
  label: string
  description?: string
}

export interface CodexModelOption {
  value: string
  label: string
  displayName?: string
  description?: string
  defaultEffort?: string
  reasoningLevels?: CodexReasoningOption[]
  serviceTiers?: CodexServiceTierOption[]
  source?: string
}

export interface AgentSessionHistoryItem {
  tags?: string[]
  note?: string
  curatedUpdatedAt?: number
  provider: string
  providerName?: string
  providerHomeId?: string
  providerHomePath?: string
  id: string
  title: string
  cwd: string
  workspace?: string
  historyProjectId?: string
  updatedAt: string
  createdAt?: string
  archived?: boolean
  pinned?: boolean
  unread?: boolean
  projectless?: boolean
  model?: string
  effort?: string
  source?: string
  schedule?: AgentSessionSchedule
  searchMatchSource?: 'id' | 'title' | 'project' | 'content' | 'tags' | 'note'
  searchSnippet?: string
  searchSnippetRanges?: Array<{ start: number; end: number }>
}

export interface AgentSessionSchedule {
  id?: string
  kind?: string
  name?: string
  status?: string
  rrule?: string
  label?: string
}

export type WorkspaceView = 'projects' | 'search' | 'history' | 'plugins' | 'kanban'

export type SpeechRecognitionResultLike = {
  isFinal: boolean
  0?: { transcript: string }
}

export type SpeechRecognitionEventLike = Event & {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechRecognitionResultLike
  }
}

export type SpeechRecognitionLike = EventTarget & {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: (() => void) | null
  onspeechend?: (() => void) | null
  onaudioend?: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

export type WindowWithSpeechRecognition = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor
  webkitSpeechRecognition?: SpeechRecognitionConstructor
}
