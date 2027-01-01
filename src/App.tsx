import { acpRevisionWatchAgentIds, useVisibleAcpRevisionAgentIds } from '@/lib/acp-revision-interest'
import { useSubagentSupervision } from '@/lib/subagent-supervision'
import { useState, useCallback, useMemo, useEffect, useLayoutEffect, useRef } from 'react'
import { useWebSocket } from '@/hooks/useWebSocket'
import { useAgentMetadataMutations } from '@/lib/agent-metadata-mutations'
import { useProjectedAgentMetadata, type AgentMetadataProjection } from '@/lib/agent-live-state'
import { usePageVisibility } from '@/hooks/usePageVisibility'
import { useAgentCompletionNotifications } from '@/hooks/useAgentCompletionNotifications'
import { useAgents } from '@/hooks/useAgents'
import { useKeyboard, type Shortcut } from '@/hooks/useKeyboard'
import { InputDialog, type NewAgentPreset } from '@/components/InputDialog'
import { BackendConnectionStatus } from '@/components/BackendConnectionStatus'
import { CodeWorkspace, type AgentFlagUpdateResult, type DeleteForkWorktreeProjectResult, type WorkspaceView } from '@/components/CodeWorkspace'
import { scheduleUserCancelableFocusRetries } from '@/components/code/focus-retry'
import { codeCopyForLanguage } from '@/components/code/copy'
import { applyThemeAppearance } from '@/lib/theme'
import { COMPACT_VIEWPORT_QUERY, isCompactViewport, isIOSLikeTouchViewport, isTouchInputViewport } from '@/lib/responsive-mode'
import {
  DEFAULT_UI_PREFERENCES,
  normalizeComposerFollowUpBehavior,
  normalizeContentFontSize,
  normalizeStickyTurnPromptEnabled,
  normalizeUiAppearance,
  normalizeUiLanguage,
  type UiPreferences,
} from '@/lib/ui-preferences'
import { applyCodeContentFontSize } from '@/lib/content-font-size'
import {
  destroyTerminalSession,
  pruneTerminalSessions,
  updateTerminalSessionContentFontSize,
} from '@/lib/terminal-session-pool'
import { appPath } from '@/lib/base-path'
import { atKanban, syncKanbanView } from '@/lib/kanban/navigation'
import { agentRowTitle } from '@/lib/format'
import { getStartupSearch } from '@/lib/auth-url'
import { runtimeBindingForMode } from '@/lib/agent-runtime'
import { resolveMobileViewportGeometry } from '@/lib/mobile-viewport'
import { recordPerformanceTestRender } from '@/lib/performance-test-observer'
import {
  getBackendConnectionSnapshot,
  subscribeBackendConnectionStatus,
} from '@/lib/backend-live-status'
import type { Agent, AgentContextWindowUsage, UsageSummary } from '@/types/agent'
import { loadCodeWorkspaceViewState, saveCodeWorkspaceViewState } from '@/components/code/workspace-view-state'
import {
  normalizeAgentViewCache,
  reconcileAgentViewCache,
  touchAgentViewCache,
} from '@/components/code/agent-view-cache'
import {
  observeAcpTranscriptRevision,
  reconnectAcpTranscriptSessions,
  retainAcpTranscriptSessions,
} from '@/components/code/acp/acp-transcript-session-pool'
import { retainAcpSessionStates } from '@/components/code/acp/acp-session-state-pool'
import { agentAfterRemoval, isOpenableAgent, isViewableAgent, resolveActiveAgentId } from '@/components/code/agent-selection'
import { projectWorkspaceFromAgentState } from '../shared/agent-state-semantics.js'

type DialogState = 'none' | 'input'
type AgentFlagPatch = Partial<{
  followUp: boolean
  pinned: boolean
  unread: boolean
  archived: boolean
  launchPermissionMode: string
  readAttentionSeq: number
  readOutputEpoch: string
  readOutputSeq: number
  agentRuntimeMode: 'terminal' | 'chat' | 'acp'
  acknowledgeUnprovenAcpExit: boolean
  requireIdle: boolean
}>
type StartAgentExtras = {
  projectWorkspace?: string
  task?: string
  workflowTemplate?: string
  customTitle?: string
  codexApprovalMode?: string
  agentRuntimeMode?: 'terminal' | 'chat' | 'acp'
  dangerouslySkipPermissions?: boolean
  providerHomeId?: string
  additionalDirectories?: string[]
  mcpServers?: Array<Record<string, unknown>>
}
type PermissionSwitchState = {
  originalAgentId: string
  agent: Agent
  kind: 'permission' | 'runtime'
  startedAt: number
  confirmedReplacementAgentId?: string
  confirmedRuntimeMode?: 'terminal' | 'chat' | 'acp'
  replacementAgentId?: string
  transitionFromAgentId?: string
  requestSettled?: boolean
  requestWarning?: string
  requestError?: string
  requestErrorAt?: number
  requestFreshStateAt?: number
}
type AgentReplacementTransition = { originalAgentId: string; replacementAgentId: string }

const CODEX_SKIN_KEYBOARD_SHORTCUTS_ENABLED = false
const MIN_MOBILE_VISUAL_HEIGHT = 240
const CONTEXT_WINDOW_REFRESH_MS = 30_000
const PERMISSION_SWITCH_REPLACEMENT_GRACE_MS = 10_000
const PERMISSION_SWITCH_REPLACEMENT_HARD_TIMEOUT_MS = 60_000
const AGENT_SWITCH_REQUEST_TIMEOUT_MS = 45_000
const AGENT_SWITCH_OVERLAY_TIMEOUT_MS = 60_000

function projectWorkspaceForAgent(agent: Pick<Agent, 'cwd' | 'projectWorkspace' | 'gitWorktree'> | null | undefined) {
  if (!agent) return undefined
  return projectWorkspaceFromAgentState(agent) || undefined
}

function isRestartDescendantOf(agent: Agent, ancestorAgentId: string) {
  return agent.restartedFromAgentId === ancestorAgentId
    || agent.restartedFromAgentIds?.includes(ancestorAgentId) === true
}

function latestRestartDescendant(agents: Agent[], ancestorAgentId: string, expectedSession?: Agent | null) {
  const expectedHomeId = expectedSession?.providerHomeId || 'default'
  return agents
    .filter(agent => (
      isOpenableAgent(agent)
      && isRestartDescendantOf(agent, ancestorAgentId)
      && (
        !expectedSession?.providerSessionProvider
        || !expectedSession.providerSessionId
        || (
          agent.providerSessionProvider === expectedSession.providerSessionProvider
          && (
            expectedSession.providerSessionTemporary === true
            || agent.providerSessionId === expectedSession.providerSessionId
          )
          && (agent.providerHomeId || 'default') === expectedHomeId
        )
      )
    ))
    .sort((a, b) => {
      const lineageDifference = (b.restartedFromAgentIds?.length ?? 0) - (a.restartedFromAgentIds?.length ?? 0)
      if (lineageDifference !== 0) return lineageDifference
      return (b.startedAt ?? 0) - (a.startedAt ?? 0)
    })[0] ?? null
}

function isConfirmedRuntimeReplacement(
  original: Agent,
  candidate: Agent,
  confirmedAgentId: string,
  confirmedRuntimeMode: 'terminal' | 'chat' | 'acp' | undefined,
) {
  const originalHomeId = original.providerHomeId || 'default'
  const candidateHomeId = candidate.providerHomeId || 'default'
  if (
    candidate.id !== confirmedAgentId
    || (candidate.id !== original.id && !isRestartDescendantOf(candidate, original.id))
    || candidate.providerSessionProvider !== original.providerSessionProvider
    || candidateHomeId !== originalHomeId
    || projectWorkspaceForAgent(candidate) !== projectWorkspaceForAgent(original)
  ) return false

  if (
    original.providerSessionTemporary !== true
    && (
      candidate.providerSessionTemporary === true
      || !original.providerSessionId
      || candidate.providerSessionId !== original.providerSessionId
    )
  ) return false

  return confirmedRuntimeMode === 'terminal'
    ? candidate.runtimeBinding.kind === 'terminal'
    : confirmedRuntimeMode === 'chat' || confirmedRuntimeMode === 'acp'
      ? candidate.runtimeBinding.kind === 'acp'
      : false
}

function canReadProviderContextWindow(agent: Agent | null | undefined): agent is Agent & { providerSessionId: string } {
  return agent?.providerCapabilities?.contextWindow === true
    && Boolean(agent.providerSessionId)
    && agent.providerSessionTemporary !== true
}

function isVisibleFocusTarget(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false
  if (element.getAttribute('aria-disabled') === 'true') return false
  if ('disabled' in element && (element as HTMLButtonElement).disabled) return false

  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0
}

function focusVisibleTarget(element: HTMLElement | null) {
  if (!isVisibleFocusTarget(element)) return false
  element.focus({ preventScroll: true })
  return document.activeElement === element || element.contains(document.activeElement)
}

function hasBlockingOverlay() {
  return Boolean(document.querySelector('[role="dialog"], [role="menu"], .code-context-menu, .code-file-context-menu'))
}

export function App() {
  recordPerformanceTestRender('app')
  const ws = useWebSocket()
  const projectedAgents = useProjectedAgentMetadata(ws.agents)
  const focusAgent = ws.focusAgent
  const onAcpSessionRevision = ws.onAcpSessionRevision
  const subagentParentKeys = useSubagentSupervision()
  const visibleAcpRevisionAgentIds = useVisibleAcpRevisionAgentIds()
  const watchAcpTranscripts = ws.watchAcpTranscripts
  const pageVisible = usePageVisibility()
  const { keyMap } = useAgents(ws.agents, ws.mainAgentId)
  const [initialWorkspaceViewState] = useState(() => loadCodeWorkspaceViewState())

  const [dialog, setDialog] = useState<DialogState>('none')
  const [inputInitialWorkspace, setInputInitialWorkspace] = useState<string | undefined>(undefined)
  const [inputInitialCommand, setInputInitialCommand] = useState<string | undefined>(undefined)
  const [inputPreset, setInputPreset] = useState<NewAgentPreset>()
  const [openTerminalIds, setOpenTerminalIds] = useState<string[]>(() => initialWorkspaceViewState.openTerminalIds ?? [])
  const [retainedAgentViewIds, setRetainedAgentViewIds] = useState<string[]>(() => {
    const initialAgentId = initialWorkspaceViewState.activeTerminalId
      ?? initialWorkspaceViewState.openTerminalIds?.[0]
    return initialAgentId ? [initialAgentId] : []
  })
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(() => initialWorkspaceViewState.activeTerminalId ?? null)
  const [terminalFocusRequest, setTerminalFocusRequest] = useState<{ agentId: string; nonce: number } | null>(null)
  const [notificationRevealRequest, setNotificationRevealRequest] = useState<{
    agentId: string
    nonce: number
  } | null>(null)
  const [pendingTerminalOpen, setPendingTerminalOpen] = useState<{
    agentId: string
    options?: { focusTerminal?: boolean }
  } | null>(null)
  const [activeWorkspaceView, setWorkspaceView] = useState<WorkspaceView>(() => atKanban() ? 'kanban' : initialWorkspaceViewState.activeView ?? 'projects')
  const setActiveWorkspaceView = useCallback((view: WorkspaceView) => {
    syncKanbanView(view === 'kanban')
    setWorkspaceView(view)
  }, [])
  useEffect(() => {
    const restore = () => setWorkspaceView(view => atKanban() ? 'kanban' : view === 'kanban' ? 'projects' : view)
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [])
  const [appNotice, setAppNotice] = useState<{
    id: number
    kind: 'recovering' | 'error'
    message: string
  } | null>(null)
  const [inputStartError, setInputStartError] = useState('')
  const [handoffSource, setHandoffSource] = useState<Agent | null>(null)
  const handoffRequestsRef = useRef(new Map<string, string>())
  const handoffBusyRef = useRef(false)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [permissionSwitch, setPermissionSwitch] = useState<PermissionSwitchState | null>(null)
  const [externalAgentReplacement, setExternalAgentReplacement] = useState<AgentReplacementTransition | null>(null)
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null)
  const [usageError, setUsageError] = useState('')
  const [contextWindowByAgentId, setContextWindowByAgentId] = useState<Record<string, AgentContextWindowUsage>>({})
  const [uiPreferences, setUiPreferences] = useState<UiPreferences>(() => ({
    ...DEFAULT_UI_PREFERENCES,
    language: normalizeUiLanguage(typeof document === 'undefined' ? undefined : document.documentElement.lang),
    appearance: normalizeUiAppearance(
      typeof document === 'undefined'
        ? undefined
        : document.documentElement.dataset.appearancePreference
    ),
  }))
  const pendingStartRef = useRef<string | null>(null)
  const uncertainStartsRef = useRef(new Map<string, string>())
  const [startBusy, setStartBusy] = useState(false)
  const pendingMainRestartRef = useRef<{ beforeIds: Set<string> } | null>(null)
  const pendingForkAgentIdsRef = useRef(new Set<string>())
  const forkRequestIdsRef = useRef(new Map<string, string>())
  const projectOperationRequestIdsRef = useRef(new Map<string, string>())
  const permissionSwitchRequestRef = useRef<string | null>(null)
  const permissionSwitchStateRef = useRef<PermissionSwitchState | null>(null)
  const activeTerminalIdRef = useRef(activeTerminalId)
  const selectionInitializedRef = useRef(initialWorkspaceViewState.activeTerminalId === null)
  const previousSelectionInventoryRef = useRef<Agent[]>([])
  // Admission-time exclusions survive HTTP/state reordering and consecutive closes.
  const closedAgentIdsRef = useRef(new Set<string>())
  const openTerminalIdsRef = useRef<string[]>([])
  const hiddenMainStartRequestedRef = useRef(false)
  const didApplyAgentDeeplinkRef = useRef(false)
  const lastActiveWorkspaceRef = useRef<string | undefined>(undefined)
  const inputDialogReturnFocusRef = useRef<HTMLElement | null>(null)
  const inputDialogFocusRestoreCleanupRef = useRef<(() => void) | null>(null)
  const inputDialogOpenRequestRef = useRef(0)
  const uiPreferencesSaveRevisionRef = useRef(0)
  const uiPreferencesPendingWritesRef = useRef(0)
  const uiPreferencesSaveTailRef = useRef<Promise<void>>(Promise.resolve())
  const confirmedUiPreferencesRef = useRef(uiPreferences)
  const usageRequestRef = useRef<AbortController | null>(null)
  useEffect(() => () => inputDialogFocusRestoreCleanupRef.current?.(), [])
  useLayoutEffect(() => {
    openTerminalIdsRef.current = openTerminalIds
    activeTerminalIdRef.current = activeTerminalId
  }, [openTerminalIds, activeTerminalId])

  useEffect(() => {
    saveCodeWorkspaceViewState({
      activeTerminalId,
      activeView: activeWorkspaceView,
      openTerminalIds,
    })
  }, [activeTerminalId, activeWorkspaceView, openTerminalIds])

  const commitPermissionSwitch = useCallback((next: PermissionSwitchState | null) => {
    permissionSwitchStateRef.current = next
    setPermissionSwitch(next)
  }, [])

  const effectiveDialog = dialog
  const copy = useMemo(() => codeCopyForLanguage(uiPreferences.language), [uiPreferences.language])
  useEffect(() => { document.documentElement.lang = uiPreferences.language }, [uiPreferences.language])
  const metadataMutations = useAgentMetadataMutations(ws.agents, uncertain => {
    setAppNotice({ id: Date.now(), kind: 'recovering', message: uncertain ? copy.changesUnconfirmed : copy.changesRestored })
  })
  const displayedAgents = useMemo(() => {
    if (!permissionSwitch) {
      return projectedAgents
    }
    const agents = projectedAgents.filter(agent => (
      agent.id === permissionSwitch.agent.id
      || !isRestartDescendantOf(agent, permissionSwitch.originalAgentId)
    ))
    if (agents.some(agent => agent.id === permissionSwitch.agent.id)) return agents
    return [...agents, permissionSwitch.agent]
  }, [permissionSwitch, projectedAgents])
  const observedAgentReplacements = useMemo(() => {
    const replacements = new Map<string, string>()
    const candidateIds = new Set([...openTerminalIds, ...retainedAgentViewIds])
    if (activeTerminalId) candidateIds.add(activeTerminalId)
    candidateIds.forEach(agentId => {
      if (displayedAgents.some(agent => agent.id === agentId && isViewableAgent(agent))) return
      const replacement = latestRestartDescendant(displayedAgents, agentId)
      if (replacement) replacements.set(agentId, replacement.id)
    })
    return replacements
  }, [activeTerminalId, displayedAgents, openTerminalIds, retainedAgentViewIds])
  const observedAgentReplacement = useMemo<AgentReplacementTransition | null>(() => {
    if (activeTerminalId) {
      const replacementAgentId = observedAgentReplacements.get(activeTerminalId)
      if (replacementAgentId) return { originalAgentId: activeTerminalId, replacementAgentId }
    }
    const first = observedAgentReplacements.entries().next().value as [string, string] | undefined
    return first ? { originalAgentId: first[0], replacementAgentId: first[1] } : null
  }, [activeTerminalId, observedAgentReplacements])
  const effectiveOpenTerminalIds = useMemo(() => Array.from(new Set(
    openTerminalIds.map(agentId => observedAgentReplacements.get(agentId) ?? agentId)
  )), [observedAgentReplacements, openTerminalIds])
  const effectiveRetainedAgentViewIds = useMemo(() => normalizeAgentViewCache(
    retainedAgentViewIds.map(agentId => observedAgentReplacements.get(agentId) ?? agentId)
  ), [observedAgentReplacements, retainedAgentViewIds])
  const retainedAcpTranscriptAgentIds = useMemo(() => {
    const retained = new Set(effectiveRetainedAgentViewIds)
    const retainedChatIds = displayedAgents
      .filter(agent => retained.has(agent.id) && agent.runtimeBinding.kind === 'acp')
      .map(agent => agent.id)
    return acpRevisionWatchAgentIds(visibleAcpRevisionAgentIds, retainedChatIds)
  }, [displayedAgents, effectiveRetainedAgentViewIds, visibleAcpRevisionAgentIds])

  const effectiveActiveTerminalId = activeTerminalId
    ? observedAgentReplacements.get(activeTerminalId) ?? activeTerminalId
    : null
  const activeTerminalAgent = useMemo(
    () => displayedAgents.find(agent => agent.id === effectiveActiveTerminalId) ?? null,
    [displayedAgents, effectiveActiveTerminalId]
  )

  useEffect(() => {
    const projectsVisible = activeWorkspaceView === 'projects'
    focusAgent(projectsVisible ? effectiveActiveTerminalId : null, {
      activityScope: projectsVisible ? 'all' : 'none',
      previewScope: projectsVisible && activeTerminalAgent?.runtimeBinding.kind === 'terminal'
        ? 'focused'
        : 'none',
    })
  }, [activeTerminalAgent?.runtimeBinding.kind, activeWorkspaceView, effectiveActiveTerminalId, focusAgent])

  useLayoutEffect(() => {
    if (!observedAgentReplacement) return
    setOpenTerminalIds(effectiveOpenTerminalIds)
    setRetainedAgentViewIds(effectiveRetainedAgentViewIds)
    setActiveTerminalId(effectiveActiveTerminalId)
    setExternalAgentReplacement(observedAgentReplacement)
  }, [
    effectiveActiveTerminalId,
    effectiveOpenTerminalIds,
    effectiveRetainedAgentViewIds,
    observedAgentReplacement,
  ])

  useLayoutEffect(() => {
    if (!effectiveActiveTerminalId) return
    setRetainedAgentViewIds(ids => touchAgentViewCache(ids, effectiveActiveTerminalId))
  }, [effectiveActiveTerminalId])

  useEffect(() => {
    if (!externalAgentReplacement || observedAgentReplacement) return
    setExternalAgentReplacement(null)
  }, [externalAgentReplacement, observedAgentReplacement])

  useEffect(() => {
    const current = permissionSwitchStateRef.current
    if (!current) return
    const replacement = current.kind === 'runtime'
      ? ws.agents.find(agent => isConfirmedRuntimeReplacement(
          current.agent,
          agent,
          current.confirmedReplacementAgentId || '',
          current.confirmedRuntimeMode,
        )) ?? null
      : latestRestartDescendant(ws.agents, current.originalAgentId, current.agent)
    if (!replacement || (current.kind !== 'runtime' && replacement.id === current.agent.id)) return

    const transitionFromAgentId = current.agent.id
    const next = {
      ...current,
      agent: replacement,
      replacementAgentId: replacement.id,
      transitionFromAgentId,
    }
    setOpenTerminalIds(ids => Array.from(new Set(ids.map(id => (
      current.kind === 'runtime'
        ? (id === current.originalAgentId ? replacement.id : id)
        : (isRestartDescendantOf(replacement, id) ? replacement.id : id)
    )))))
    setRetainedAgentViewIds(ids => reconcileAgentViewCache(ids, ids.map(id => (
      current.kind === 'runtime'
        ? (id === current.originalAgentId ? replacement.id : id)
        : (isRestartDescendantOf(replacement, id) ? replacement.id : id)
    ))))
    setActiveTerminalId(activeId => (
      current.kind === 'runtime'
        ? (activeId === current.originalAgentId ? replacement.id : activeId)
        : (activeId && isRestartDescendantOf(replacement, activeId) ? replacement.id : activeId)
    ))
    commitPermissionSwitch(next)
  }, [
    commitPermissionSwitch,
    permissionSwitch?.agent.id,
    permissionSwitch?.confirmedReplacementAgentId,
    permissionSwitch?.confirmedRuntimeMode,
    permissionSwitch?.kind,
    permissionSwitch?.originalAgentId,
    ws.agents,
  ])

  useEffect(() => {
    const current = permissionSwitch
    if (!current?.requestSettled || !current.replacementAgentId) return
    if (!ws.agents.some(agent => agent.id === current.agent.id)) return
    if (permissionSwitchStateRef.current?.agent.id !== current.agent.id) return
    permissionSwitchRequestRef.current = null
    commitPermissionSwitch(null)
    if (current.requestWarning) {
      setAppNotice({ id: Date.now(), kind: 'error', message: current.requestWarning })
    }
  }, [
    commitPermissionSwitch,
    permissionSwitch,
    ws.agents,
  ])

  useEffect(() => {
    const current = permissionSwitch
    if (!current?.requestSettled || !current.requestError || current.replacementAgentId) return undefined
    const errorAt = current.requestErrorAt ?? Date.now()
    const observeFreshMessage = () => {
      const connection = getBackendConnectionSnapshot()
      if (current.requestFreshStateAt || !connection.connected || connection.lastMessageAt <= errorAt) return false
      const latest = permissionSwitchStateRef.current
      if (
        latest?.originalAgentId === current.originalAgentId
        && !latest.replacementAgentId
        && !latest.requestFreshStateAt
      ) {
        commitPermissionSwitch({ ...latest, requestFreshStateAt: connection.lastMessageAt })
      }
      return true
    }
    if (observeFreshMessage()) return undefined
    const unsubscribe = subscribeBackendConnectionStatus(observeFreshMessage)
    const hardDeadline = errorAt + PERMISSION_SWITCH_REPLACEMENT_HARD_TIMEOUT_MS
    const freshStateDeadline = current.requestFreshStateAt
      ? current.requestFreshStateAt + PERMISSION_SWITCH_REPLACEMENT_GRACE_MS
      : Number.POSITIVE_INFINITY
    const deadline = Math.min(hardDeadline, freshStateDeadline)
    const delay = Math.max(0, deadline - Date.now())
    const timer = window.setTimeout(() => {
      const latest = permissionSwitchStateRef.current
      if (
        !latest?.requestSettled
        || !latest.requestError
        || latest.replacementAgentId
        || latest.originalAgentId !== current.originalAgentId
      ) return
      permissionSwitchRequestRef.current = null
      commitPermissionSwitch(null)
      setAppNotice({ id: Date.now(), kind: 'error', message: latest.requestError })
    }, delay)
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [commitPermissionSwitch, permissionSwitch])

  useEffect(() => {
    const current = permissionSwitch
    if (!current) return undefined
    const delay = Math.max(0, current.startedAt + AGENT_SWITCH_OVERLAY_TIMEOUT_MS - Date.now())
    const timer = window.setTimeout(() => {
      const latest = permissionSwitchStateRef.current
      if (!latest || latest.startedAt !== current.startedAt) return
      permissionSwitchRequestRef.current = null
      commitPermissionSwitch(null)
      setAppNotice({ id: Date.now(), kind: 'error', message: copy.agentRestartTimedOut })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [commitPermissionSwitch, copy.agentRestartTimedOut, permissionSwitch])
  const updateUiPreferences = useCallback((patch: Partial<UiPreferences>) => {
    const normalizedPatch: Partial<UiPreferences> = {}
    if (Object.prototype.hasOwnProperty.call(patch, 'appearance')) {
      normalizedPatch.appearance = normalizeUiAppearance(patch.appearance)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'language')) {
      normalizedPatch.language = normalizeUiLanguage(patch.language)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'codeContentFontSize')) {
      normalizedPatch.codeContentFontSize = normalizeContentFontSize(patch.codeContentFontSize)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'composerFollowUpBehavior')) {
      normalizedPatch.composerFollowUpBehavior = normalizeComposerFollowUpBehavior(
        patch.composerFollowUpBehavior,
      )
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'stickyTurnPromptEnabled')) {
      normalizedPatch.stickyTurnPromptEnabled = normalizeStickyTurnPromptEnabled(
        patch.stickyTurnPromptEnabled,
      )
    }
    const nextPreferences = {
      ...uiPreferences,
      ...normalizedPatch,
    }
    const requestRevision = uiPreferencesSaveRevisionRef.current + 1
    uiPreferencesSaveRevisionRef.current = requestRevision
    uiPreferencesPendingWritesRef.current += 1

    setUiPreferences(nextPreferences)
    let rejected = false
    const save = uiPreferencesSaveTailRef.current
      .catch(() => {})
      .then(() => fetch(appPath('/api/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedPatch),
        signal: AbortSignal.timeout(10_000),
      }))
      .then(async response => {
        rejected = !response.ok && response.status < 500
        const data = await response.json() as { settings?: Partial<UiPreferences> }
        if (!response.ok || !data.settings) throw new Error('Preferences save was not confirmed')
        return data
      })
      .then((data: { settings?: Partial<UiPreferences> }) => {
        const settings = data.settings ?? {}
        const confirmed = {
          appearance: normalizeUiAppearance(settings.appearance ?? nextPreferences.appearance),
          codeContentFontSize: normalizeContentFontSize(
            settings.codeContentFontSize ?? nextPreferences.codeContentFontSize,
          ),
          composerFollowUpBehavior: normalizeComposerFollowUpBehavior(
            settings.composerFollowUpBehavior ?? nextPreferences.composerFollowUpBehavior,
          ),
          language: normalizeUiLanguage(settings.language ?? nextPreferences.language),
          stickyTurnPromptEnabled: normalizeStickyTurnPromptEnabled(
            settings.stickyTurnPromptEnabled ?? nextPreferences.stickyTurnPromptEnabled,
          ),
        }
        confirmedUiPreferencesRef.current = confirmed
        if (uiPreferencesSaveRevisionRef.current === requestRevision) setUiPreferences(confirmed)
      })
      .catch(async () => {
        if (uiPreferencesSaveRevisionRef.current !== requestRevision) return
        if (rejected) {
          setUiPreferences(confirmedUiPreferencesRef.current)
          setAppNotice({ id: Date.now(), kind: 'recovering', message: copy.changesRestored })
          return
        }
        let reconciled = false
        let confirmed = confirmedUiPreferencesRef.current
        try {
          const response = await fetch(appPath('/api/settings'), { signal: AbortSignal.timeout(5_000) })
          const data = await response.json() as { settings?: Partial<UiPreferences> }
          if (!response.ok || !data.settings) throw new Error('Preferences unavailable')
          confirmed = {
            appearance: normalizeUiAppearance(data.settings.appearance),
            codeContentFontSize: normalizeContentFontSize(data.settings.codeContentFontSize),
            composerFollowUpBehavior: normalizeComposerFollowUpBehavior(data.settings.composerFollowUpBehavior),
            language: normalizeUiLanguage(data.settings.language),
            stickyTurnPromptEnabled: normalizeStickyTurnPromptEnabled(data.settings.stickyTurnPromptEnabled),
          }
          reconciled = true
        } catch { /* One bounded read; never replay the save. */ }
        if (uiPreferencesSaveRevisionRef.current !== requestRevision) return
        if (reconciled) {
          confirmedUiPreferencesRef.current = confirmed
          setUiPreferences(confirmed)
          if (Object.entries(normalizedPatch).every(([key, value]) => confirmed[key as keyof UiPreferences] === value)) return
        }
        setAppNotice({
          id: Date.now(),
          kind: 'recovering',
          message: reconciled ? copy.changesRestored : copy.changesUnconfirmed,
        })
      })
    uiPreferencesSaveTailRef.current = save.finally(() => { uiPreferencesPendingWritesRef.current -= 1 })
  }, [copy.changesRestored, copy.changesUnconfirmed, uiPreferences])

  const syncUiPreferences = useCallback((patch: Partial<UiPreferences>) => {
    // Do not hydrate an older server value while a preference write is pending.
    if (uiPreferencesPendingWritesRef.current !== 0) return
    const synced: Partial<UiPreferences> = {}
    if (Object.prototype.hasOwnProperty.call(patch, 'composerFollowUpBehavior')) {
      synced.composerFollowUpBehavior = normalizeComposerFollowUpBehavior(patch.composerFollowUpBehavior)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'stickyTurnPromptEnabled')) {
      synced.stickyTurnPromptEnabled = normalizeStickyTurnPromptEnabled(patch.stickyTurnPromptEnabled)
    }
    confirmedUiPreferencesRef.current = { ...confirmedUiPreferencesRef.current, ...synced }
    setUiPreferences(current => ({ ...current, ...synced }))
  }, [])

  const refreshAgentContextWindows = useCallback((agentIds: string[]) => {
    const uniqueAgentIds = Array.from(new Set(agentIds.filter(Boolean)))
    if (uniqueAgentIds.length === 0) return

    fetch(appPath('/api/provider-context-windows'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentIds: uniqueAgentIds }),
    })
      .then(response => response.json())
      .then((data: { contextWindows?: Array<AgentContextWindowUsage | { agentId?: string; available?: false }> }) => {
        const contextWindows = Array.isArray(data.contextWindows) ? data.contextWindows : []
        setContextWindowByAgentId(current => {
          const next = { ...current }
          contextWindows.forEach(item => {
            const agentId = String(item?.agentId || '')
            if (!agentId) return
            if (item && item.available === true) {
              next[agentId] = item
            } else {
              delete next[agentId]
            }
          })
          return next
        })
      })
      .catch(() => {})
  }, [])

  // Bind startAgent outside the effect: calling it as ws.startAgent(...) would
  // force the whole ws object (a fresh spread every render) into the deps and
  // rerun this effect constantly. As a bare local it stays a stable callback dep.
  const startMainAgent = ws.startAgent
  useEffect(() => {
    if (!ws.connected) return
    if (ws.mainAgentId || ws.agents.some(agent => agent.isMain)) {
      hiddenMainStartRequestedRef.current = false
      return
    }
    if (hiddenMainStartRequestedRef.current) return

    hiddenMainStartRequestedRef.current = true
    startMainAgent('bash', undefined, true)
  }, [startMainAgent, ws.agents, ws.connected, ws.mainAgentId])

  useEffect(() => {
    const updateVisualViewport = () => {
      const viewport = window.visualViewport
      const rawWidth = viewport?.width ?? window.innerWidth
      const rawHeight = viewport?.height ?? window.innerHeight
      const layoutWidth = window.innerWidth || document.documentElement.clientWidth || rawWidth
      const browserLayoutHeight = window.innerHeight || document.documentElement.clientHeight || rawHeight || MIN_MOBILE_VISUAL_HEIGHT
      const compactViewport = isCompactViewport()
      const touchViewport = isTouchInputViewport()
      const iosNavigator = navigator as Navigator & { standalone?: boolean }
      const standaloneWebApp = iosNavigator.standalone === true
        || window.matchMedia('(display-mode: standalone)').matches
      const geometry = resolveMobileViewportGeometry({
        visualWidth: rawWidth,
        visualHeight: rawHeight,
        visualOffsetTop: viewport?.offsetTop ?? 0,
        visualOffsetLeft: viewport?.offsetLeft ?? 0,
        layoutWidth,
        layoutHeight: browserLayoutHeight,
        compact: compactViewport,
        touch: touchViewport,
      })
      const iosLikeTouchViewport = touchViewport && isIOSLikeTouchViewport()

      document.body.classList.toggle('code-compact-layout', compactViewport)
      document.body.classList.toggle('code-mobile-touch', compactViewport && touchViewport)
      document.body.classList.toggle('code-mobile-ios', iosLikeTouchViewport)
      document.body.classList.toggle('code-mobile-standalone', compactViewport && standaloneWebApp)
      document.body.classList.toggle('code-mobile-keyboard-active', geometry.keyboardActive)
      document.documentElement.style.setProperty('--app-visual-width', `${geometry.width}px`)
      document.documentElement.style.setProperty('--app-visual-height', `${geometry.height}px`)
      document.documentElement.style.setProperty('--app-visual-offset-top', `${geometry.offsetTop}px`)
      document.documentElement.style.setProperty('--app-visual-offset-left', `${geometry.offsetLeft}px`)
      document.documentElement.style.setProperty('--mobile-keyboard-offset', `${geometry.keyboardOffset}px`)
    }

    const compactQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    updateVisualViewport()
    compactQuery.addEventListener('change', updateVisualViewport)
    window.addEventListener('resize', updateVisualViewport)
    window.visualViewport?.addEventListener('resize', updateVisualViewport)
    window.visualViewport?.addEventListener('scroll', updateVisualViewport)

    return () => {
      compactQuery.removeEventListener('change', updateVisualViewport)
      window.removeEventListener('resize', updateVisualViewport)
      window.visualViewport?.removeEventListener('resize', updateVisualViewport)
      window.visualViewport?.removeEventListener('scroll', updateVisualViewport)
      document.documentElement.style.removeProperty('--app-visual-width')
      document.documentElement.style.removeProperty('--app-visual-height')
      document.documentElement.style.removeProperty('--app-visual-offset-top')
      document.documentElement.style.removeProperty('--app-visual-offset-left')
      document.documentElement.style.removeProperty('--mobile-keyboard-offset')
      document.body.classList.remove('code-compact-layout')
      document.body.classList.remove('code-mobile-touch')
      document.body.classList.remove('code-mobile-ios')
      document.body.classList.remove('code-mobile-standalone')
      document.body.classList.remove('code-mobile-keyboard-active')
    }
  }, [])

  const cancelPendingTerminalOpen = useCallback(() => setPendingTerminalOpen(null), [])

  const activateTerminal = useCallback((agentId: string, options?: { focusTerminal?: boolean }) => {
    selectionInitializedRef.current = true
    closedAgentIdsRef.current.delete(agentId)
    activeTerminalIdRef.current = agentId
    setPendingTerminalOpen(null)
    setOpenTerminalIds(ids => ids.includes(agentId) ? ids : [...ids, agentId])
    setRetainedAgentViewIds(ids => touchAgentViewCache(ids, agentId))
    setActiveTerminalId(agentId)
    setActiveWorkspaceView('projects')
    if (options?.focusTerminal !== false) {
      setTerminalFocusRequest(previous => ({
        agentId,
        nonce: (previous?.nonce ?? 0) + 1,
      }))
    }
  }, [setActiveWorkspaceView])

  // Keep the user intent separate from the authoritative agent list. A lifecycle
  // response may name an agent before the matching WebSocket state has rendered.
  const requestTerminalOpen = useCallback((agentId: string, options?: { focusTerminal?: boolean }) => {
    setActiveWorkspaceView('projects')
    setPendingTerminalOpen({ agentId, options })
  }, [setActiveWorkspaceView])

  const openTerminal = useCallback((agentId: string, options?: { focusTerminal?: boolean }) => {
    if (agentId === activeTerminalId && openTerminalIds.includes(agentId)) {
      activateTerminal(agentId, options)
      return
    }
    requestTerminalOpen(agentId, options)
  }, [activateTerminal, activeTerminalId, openTerminalIds, requestTerminalOpen])

  const openAgentFromNotification = useCallback((agentId: string) => {
    setNotificationRevealRequest(previous => ({
      agentId,
      nonce: (previous?.nonce ?? 0) + 1,
    }))
    openTerminal(agentId, { focusTerminal: false })
  }, [openTerminal])

  useAgentCompletionNotifications({
    agents: ws.agents,
    language: uiPreferences.language,
    onOpenAgent: openAgentFromNotification,
  })

  useEffect(() => {
    if (!pendingTerminalOpen) return
    if (!displayedAgents.some(agent => agent.id === pendingTerminalOpen.agentId && isViewableAgent(agent))) return

    setPendingTerminalOpen(null)
    activateTerminal(pendingTerminalOpen.agentId, pendingTerminalOpen.options)
  }, [activateTerminal, displayedAgents, pendingTerminalOpen])

  const selectionInventoryRef = useRef(displayedAgents)
  selectionInventoryRef.current = displayedAgents

  const closeTerminals = useCallback((
    agentIds: Iterable<string>,
    options: { focusNextTerminal?: boolean } = {},
  ) => {
    const closingIds = new Set(agentIds)
    if (closingIds.size === 0) return
    const openIds = openTerminalIdsRef.current
    const inventory = selectionInventoryRef.current
    closingIds.forEach(id => closedAgentIdsRef.current.add(id))
    const currentId = activeTerminalIdRef.current
    const isClosingActive = currentId !== null && closingIds.has(currentId)
    const nextActiveId = isClosingActive
      ? agentAfterRemoval(inventory, inventory.find(agent => agent.id === currentId)
        ?? previousSelectionInventoryRef.current.find(agent => agent.id === currentId), closedAgentIdsRef.current)
      : currentId
    const remaining = openIds.filter(id => !closingIds.has(id))
    if (nextActiveId && !remaining.includes(nextActiveId)) remaining.push(nextActiveId)
    if (isClosingActive) {
      selectionInitializedRef.current = true
      activeTerminalIdRef.current = nextActiveId
    }

    openTerminalIdsRef.current = remaining
    setOpenTerminalIds(remaining)
    setRetainedAgentViewIds(ids => {
      const remainingCache = normalizeAgentViewCache(ids.filter(id => !closingIds.has(id)))
      return nextActiveId
        ? touchAgentViewCache(remainingCache, nextActiveId)
        : remainingCache
    })
    setActiveTerminalId(current => {
      if (!current || !closingIds.has(current)) return current
      return nextActiveId
    })
    if (
      options.focusNextTerminal !== false
      && isClosingActive
      && nextActiveId
    ) {
      setTerminalFocusRequest(previous => ({
        agentId: nextActiveId,
        nonce: (previous?.nonce ?? 0) + 1,
      }))
    }
  }, [])

  const closeTerminal = useCallback((agentId: string, options?: { focusNextTerminal?: boolean }) => {
    closeTerminals([agentId], options)
  }, [closeTerminals])

  const cycleOpenTerminal = useCallback((direction: 1 | -1) => {
    if (openTerminalIds.length === 0) return
    const currentIndex = Math.max(0, openTerminalIds.findIndex(id => id === activeTerminalId))
    const nextIndex = (currentIndex + direction + openTerminalIds.length) % openTerminalIds.length
    const nextId = openTerminalIds[nextIndex]
    if (nextId) openTerminal(nextId)
  }, [activeTerminalId, openTerminal, openTerminalIds])

  const openNewAgentDialog = useCallback((workspace?: string, command?: string, returnFocusTarget?: HTMLElement | null, preset?: NewAgentPreset) => {
    setHandoffSource(null)
    inputDialogFocusRestoreCleanupRef.current?.()
    inputDialogOpenRequestRef.current += 1
    inputDialogReturnFocusRef.current = returnFocusTarget ?? (document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null)
    setInputInitialWorkspace(workspace)
    setInputInitialCommand(command)
    setInputPreset(preset)
    setInputStartError('')
    // Keep the History preview and its draft mounted until creation succeeds.
    if (activeWorkspaceView !== 'history') setActiveWorkspaceView('projects')
    setDialog('input')
  }, [activeWorkspaceView, setActiveWorkspaceView])

  const restoreInputDialogFocus = useCallback(() => {
    inputDialogFocusRestoreCleanupRef.current?.()
    const requestId = inputDialogOpenRequestRef.current
    const returnTarget = inputDialogReturnFocusRef.current
    const preferNewAgent = returnTarget?.getAttribute('data-testid') === 'code-new-agent'
    inputDialogReturnFocusRef.current = null

    const restoreFocus = () => {
      if (inputDialogOpenRequestRef.current !== requestId) return
      if (focusVisibleTarget(returnTarget)) return
      if (preferNewAgent && focusVisibleTarget(document.querySelector<HTMLElement>('[data-testid="code-new-agent"]'))) return

      const activeRow = activeTerminalId
        ? Array.from(document.querySelectorAll<HTMLElement>('[data-testid="code-agent-row"]'))
          .find(row => row.dataset.agentId === activeTerminalId)
        : null
      if (focusVisibleTarget(activeRow ?? null)) return

      if (focusVisibleTarget(document.querySelector<HTMLElement>('[data-testid="code-new-agent"]'))) return
      focusVisibleTarget(document.querySelector<HTMLElement>('[data-testid="code-project-list"]'))
    }

    inputDialogFocusRestoreCleanupRef.current = scheduleUserCancelableFocusRetries(
      restoreFocus,
      { runNow: false, delays: [80, 180] },
    )
  }, [activeTerminalId])

  const closeInputDialog = useCallback(() => {
    inputDialogOpenRequestRef.current += 1
    setInputStartError('')
    setDialog('none')
    restoreInputDialogFocus()
  }, [restoreInputDialogFocus])

  const notifyError = useCallback((message: string) => {
    setAppNotice({ id: Date.now(), kind: 'error', message })
  }, [])

  const openHandoffDialog = useCallback((agent: Agent) => {
    openNewAgentDialog(agent.cwd)
    setHandoffSource(agent)
  }, [openNewAgentDialog])

  const handleHandoffAgent = useCallback(async (command: string, _workspace: string, extras?: StartAgentExtras) => {
    if (!handoffSource?.providerSessionKey || handoffBusyRef.current) return
    const generation = inputDialogOpenRequestRef.current
    const body = {
      command,
      providerHomeId: extras?.providerHomeId || 'default',
      agentRuntimeMode: extras?.agentRuntimeMode || 'chat',
      handoffSourceSessionKey: handoffSource.providerSessionKey,
    }
    const key = JSON.stringify(body)
    const requestId = handoffRequestsRef.current.get(key)
      || globalThis.crypto?.randomUUID?.()
      || `${Date.now()}-${Math.random()}`
    handoffRequestsRef.current.set(key, requestId)
    handoffBusyRef.current = true
    setHandoffBusy(true)
    setInputStartError('')
    try {
      const response = await fetch(appPath('/api/control/agents'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, requestId }),
        signal: AbortSignal.timeout(60_000),
      })
      const result = await response.json() as { agentId?: string; error?: string }
      if (result.agentId) handoffRequestsRef.current.delete(key)
      if (generation !== inputDialogOpenRequestRef.current) {
        if (result.error) notifyError(result.error)
        return
      }
      if (result.agentId) {
        setDialog('none')
        setHandoffSource(null)
        requestTerminalOpen(result.agentId)
        if (result.error) notifyError(result.error)
      } else {
        setInputStartError(result.error || copy.handoffFailed)
      }
    } catch (error) {
      if (generation === inputDialogOpenRequestRef.current) {
        setInputStartError(`${copy.handoffFailed}${error instanceof Error ? ` ${error.message}` : ''}`)
      }
    } finally {
      handoffBusyRef.current = false
      setHandoffBusy(false)
    }
  }, [copy.handoffFailed, handoffSource, notifyError, requestTerminalOpen])

  const handleInterruptAgent = useCallback((agentId: string) => {
    ws.interruptAgent(agentId)
  }, [ws])

  const handleRestartMainAgent = useCallback((command: string) => {
    if (pendingMainRestartRef.current) return
    hiddenMainStartRequestedRef.current = true
    pendingMainRestartRef.current = { beforeIds: new Set(ws.agents.map(agent => agent.id)) }
    if (!ws.restartMainAgent(command)) {
      pendingMainRestartRef.current = null
      hiddenMainStartRequestedRef.current = false
    }
  }, [ws])

  const handleStartAgent = useCallback(async (command: string, workspace: string, extras?: StartAgentExtras) => {
    if (pendingStartRef.current) return
    const payload = { ...extras, command, workspace }
    const signature = JSON.stringify(payload)
    const priorRequestId = uncertainStartsRef.current.get(signature)
    const requestId = priorRequestId || globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`
    // Keep the identity across dialog dismissal and explicit retries. Only the
    // backend's create journal can decide whether an ambiguous start happened.
    uncertainStartsRef.current.set(signature, requestId)
    const generation = ++inputDialogOpenRequestRef.current
    pendingStartRef.current = requestId
    setStartBusy(true)
    setInputStartError('')
    try {
      // The existing control endpoint binds this result to this exact creation.
      // Unrelated WebSocket errors or other clients' starts cannot settle it.
      const response = await fetch(appPath('/api/control/agents'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestId }),
        signal: AbortSignal.timeout(60_000),
      })
      const result = await response.json() as { agentId?: string; error?: string; code?: string }
      if (response.ok && result.agentId) {
        uncertainStartsRef.current.delete(signature)
      } else if (!priorRequestId && response.status >= 400 && response.status < 500
        && response.status !== 409 && !result.agentId && result.code !== 'create-result-unknown') {
        uncertainStartsRef.current.delete(signature)
      }
      if (generation !== inputDialogOpenRequestRef.current) return
      if (!response.ok || !result.agentId) throw new Error(result.error || copy.updateFailed)
      setDialog('none')
      requestTerminalOpen(result.agentId)
    } catch (error) {
      if (generation === inputDialogOpenRequestRef.current) {
        setInputStartError(error instanceof Error && error.name !== 'TimeoutError' && error.name !== 'TypeError'
          ? error.message : copy.changesUnconfirmed)
      }
    } finally {
      if (pendingStartRef.current === requestId) {
        pendingStartRef.current = null
        setStartBusy(false)
      }
    }
  }, [copy.changesUnconfirmed, copy.updateFailed, requestTerminalOpen])

  const handleForkAgent = useCallback(async (
    agentId: string,
    mode: 'same-worktree' | 'new-worktree',
    options?: { targetRuntime?: 'chat'; expectedRevision?: number }
  ) => {
    if (pendingForkAgentIdsRef.current.has(agentId)) return
    pendingForkAgentIdsRef.current.add(agentId)
    const requestKey = [agentId, mode, options?.targetRuntime || '', options?.expectedRevision ?? ''].join(':')
    const requestId = forkRequestIdsRef.current.get(requestKey)
      || globalThis.crypto?.randomUUID?.()
      || `${Date.now()}-${Math.random()}`
    forkRequestIdsRef.current.set(requestKey, requestId)
    try {
      const response = await fetch(appPath(`/api/agents/${agentId}/fork`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, ...options, requestId }),
      })
      const data = await response.json().catch(() => null) as {
        agentId?: string
        error?: string
        retryable?: boolean
        uncertain?: boolean
      } | null
      if (response.ok || (data?.retryable !== true && data?.uncertain !== true)) {
        forkRequestIdsRef.current.delete(requestKey)
      }
      if (!response.ok || !data?.agentId) {
        notifyError(data?.error || `Failed to fork agent (${response.status})`)
        return
      }
      requestTerminalOpen(data.agentId)
    } catch (error) {
      notifyError(error instanceof Error ? error.message : 'Failed to fork agent')
    } finally {
      pendingForkAgentIdsRef.current.delete(agentId)
    }
  }, [notifyError, requestTerminalOpen])

  const handleDeleteForkWorktreeProject = useCallback(async (
    workspace: string,
    options?: { force?: boolean }
  ): Promise<DeleteForkWorktreeProjectResult> => {
    const requestKey = `delete:${workspace}:${options?.force === true ? 'force' : 'safe'}`
    const requestId = projectOperationRequestIdsRef.current.get(requestKey)
      || globalThis.crypto?.randomUUID?.()
      || `${Date.now()}-${Math.random()}`
    projectOperationRequestIdsRef.current.set(requestKey, requestId)
    try {
      const response = await fetch(appPath('/api/projects/delete-worktree'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace, force: options?.force === true, requestId }),
      })
      const data = await response.json().catch(() => null) as DeleteForkWorktreeProjectResult | null
      if (response.ok || (data?.retryable !== true && data?.uncertain !== true)) {
        projectOperationRequestIdsRef.current.delete(requestKey)
      }
      if (!response.ok && data?.requiresForce !== true) {
        notifyError(data?.error || `Failed to delete worktree (${response.status})`)
      }
      if (data?.deleted) {
        closeTerminals(data.archivedAgentIds ?? [])
      }
      if (data) return data
      const error = `Failed to delete worktree (${response.status})`
      notifyError(error)
      return { error }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to delete worktree'
      notifyError(message)
      return { error: message }
    }
  }, [closeTerminals, notifyError])

  const handleRenameAgent = useCallback(async (agentId: string, customTitle: string) => {
    await metadataMutations.mutate({ kind: 'patch', agentId, patch: { customTitle: customTitle.trim().slice(0, 80) } })
  }, [metadataMutations])

  const handleUpdateAgentFlags = useCallback(async (agentId: string, flags: AgentFlagPatch) => {
    const isReadCursorUpdate = flags.unread === false
      && Object.keys(flags).every((key) => (
        key === 'unread'
        || key === 'readAttentionSeq'
        || key === 'readOutputEpoch'
        || key === 'readOutputSeq'
      ))

    // A runtime switch deletes the old Agent before its background read receipt
    // can finish. The replacement owns later receipts, so avoid surfacing a
    // stale 404 or racing the destructive switch with an irrelevant PATCH.
    if (isReadCursorUpdate && permissionSwitchRequestRef.current === agentId) {
      return true
    }

    if (flags.archived !== true && Object.keys(flags).every(key => [
      'followUp', 'pinned', 'unread', 'archived', 'readAttentionSeq', 'readOutputEpoch', 'readOutputSeq',
    ].includes(key))) {
      return Boolean(await metadataMutations.mutate({ kind: 'patch', agentId, patch: flags as AgentMetadataProjection }))
    }

    const permissionMode = typeof flags.launchPermissionMode === 'string'
      ? flags.launchPermissionMode
      : ''
    const runtimeSwitch = typeof flags.agentRuntimeMode === 'string'
    const permissionAgent = permissionMode || runtimeSwitch
      ? ws.agents.find(agent => agent.id === agentId) ?? null
      : null
    const switchingAgent = permissionAgent
    const optimisticArchive = flags.archived === true && flags.requireIdle !== true
    const cleanupArchivedWorkspace = () => {
      destroyTerminalSession(agentId).catch(error => {
        console.error('Failed to destroy archived terminal session:', error)
      })
      closeTerminal(agentId, { focusNextTerminal: false })
    }
    if (optimisticArchive) {
      // Archive removes the sidebar row optimistically. Close the matching
      // workspace at the same time so selection moves to its stable neighbor
      // instead of waiting for the HTTP response or a WebSocket update.
      cleanupArchivedWorkspace()
    }
    if (switchingAgent) {
      if (permissionSwitchRequestRef.current) return false
      permissionSwitchRequestRef.current = agentId
      commitPermissionSwitch({
        originalAgentId: agentId,
        agent: switchingAgent,
        kind: runtimeSwitch ? 'runtime' : 'permission',
        startedAt: Date.now(),
      })
    }

    const clearPermissionSwitch = () => {
      if (!switchingAgent) return
      const current = permissionSwitchStateRef.current
      if (current?.originalAgentId !== agentId) return
      permissionSwitchRequestRef.current = null
      commitPermissionSwitch(null)
    }

    try {
      const requestController = new AbortController()
      const requestTimeout = window.setTimeout(() => requestController.abort(), AGENT_SWITCH_REQUEST_TIMEOUT_MS)
      const response = await fetch(appPath(`/api/agents/${agentId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(flags),
        signal: requestController.signal,
      })
      window.clearTimeout(requestTimeout)
      const data = await response.json().catch(() => null) as AgentFlagUpdateResult | null
      if (!response.ok) {
        const current = permissionSwitchStateRef.current
        if (switchingAgent && current?.originalAgentId === agentId && current.replacementAgentId) {
          commitPermissionSwitch({ ...current, requestSettled: true })
          return data ?? true
        }
        clearPermissionSwitch()
        notifyError(data?.error || `Failed to update agent (${response.status})`)
        // Provider archive can fail after Farming has durably stopped and
        // archived the Agent. Preserve that committed outcome in the UI; the
        // persisted lifecycle operation remains blocked and retryable.
        if (flags.archived === true && data?.archived === true) {
          if (!optimisticArchive) cleanupArchivedWorkspace()
          return data
        }
        if (optimisticArchive) closedAgentIdsRef.current.delete(agentId)
        return false
      }
      if (flags.archived === true && !optimisticArchive && (data?.archived === true || data === null)) {
        cleanupArchivedWorkspace()
      }
      const settledSwitch = permissionSwitchStateRef.current
      if (data?.warning && settledSwitch?.kind !== 'runtime') notifyError(data.warning)
      if (data?.restartedAgentId) {
        const restartedAgentId = data.restartedAgentId
        const current = permissionSwitchStateRef.current
        if (switchingAgent && current?.originalAgentId === agentId) {
          if (current.kind === 'runtime') {
            commitPermissionSwitch({
              ...current,
              confirmedReplacementAgentId: restartedAgentId,
              confirmedRuntimeMode: data.agentRuntimeMode ?? flags.agentRuntimeMode,
              requestSettled: true,
              requestWarning: data.warning,
              requestError: undefined,
            })
          } else if (current.agent.id === agentId) {
            setOpenTerminalIds(ids => ids.map(id => id === agentId ? restartedAgentId : id))
            setRetainedAgentViewIds(ids => reconcileAgentViewCache(ids,
              ids.map(id => id === agentId ? restartedAgentId : id)
            ))
            setActiveTerminalId(activeId => activeId === agentId ? restartedAgentId : activeId)
            commitPermissionSwitch({
              ...current,
              replacementAgentId: restartedAgentId,
              transitionFromAgentId: agentId,
              requestSettled: true,
              agent: {
                ...current.agent,
                id: restartedAgentId,
                launchPermissionMode: data.launchPermissionMode ?? permissionMode,
                runtimeBinding: runtimeBindingForMode(
                  data.agentRuntimeMode ?? flags.agentRuntimeMode,
                  current.agent.runtimeBinding,
                ),
                restartedFromAgentId: agentId,
                restartedFromAgentIds: Array.from(new Set([
                  ...(current.agent.restartedFromAgentIds ?? []),
                  agentId,
                ])),
              },
            })
          } else {
            commitPermissionSwitch({
              ...current,
              requestSettled: true,
              requestError: undefined,
            })
          }
        }
      } else {
        clearPermissionSwitch()
      }
      return data ?? true
    } catch (error) {
      const message = error instanceof DOMException && error.name === 'AbortError'
        ? copy.agentRestartTimedOut
        : error instanceof Error ? error.message : 'Failed to update agent'
      const current = permissionSwitchStateRef.current
      if (switchingAgent && current?.originalAgentId === agentId) {
        commitPermissionSwitch({
          ...current,
          requestSettled: true,
          requestError: message,
          requestErrorAt: Date.now(),
        })
        return current.replacementAgentId ? true : false
      }
      if (flags.archived === true && error instanceof DOMException && error.name === 'AbortError') {
        return { uncertain: true }
      }
      notifyError(message)
      return false
    }
  }, [closeTerminal, commitPermissionSwitch, copy.agentRestartTimedOut, metadataMutations, notifyError, ws.agents])

  const handleOpenArchivedAgent = useCallback(async (agentId: string) => {
    const updated = await handleUpdateAgentFlags(agentId, { archived: false })
    if (updated) {
      requestTerminalOpen(agentId)
    }
  }, [handleUpdateAgentFlags, requestTerminalOpen])

  useEffect(() => {
    if (!pageVisible) return undefined
    if (!canReadProviderContextWindow(activeTerminalAgent)) return undefined

    const activeAgentId = activeTerminalAgent.id
    let firstLoadTimer: number | undefined
    let interval: number | undefined

    firstLoadTimer = window.setTimeout(() => refreshAgentContextWindows([activeAgentId]), 2500)
    interval = window.setInterval(() => refreshAgentContextWindows([activeAgentId]), CONTEXT_WINDOW_REFRESH_MS)

    return () => {
      if (firstLoadTimer !== undefined) window.clearTimeout(firstLoadTimer)
      if (interval !== undefined) window.clearInterval(interval)
    }
  }, [
    activeTerminalAgent,
    pageVisible,
    refreshAgentContextWindows,
  ])

  useEffect(() => {
    const workspace = projectWorkspaceForAgent(activeTerminalAgent)
    if (workspace) {
      lastActiveWorkspaceRef.current = workspace
    }
  }, [activeTerminalAgent])

  // Global keyboard shortcuts (active when no dialog is open)
  const globalShortcuts = useMemo(() => {
    if (!CODEX_SKIN_KEYBOARD_SHORTCUTS_ENABLED) return []

    const shortcuts: Shortcut[] = [
      {
        key: 'n',
        handler: () => {
          if (hasBlockingOverlay()) return
          openNewAgentDialog(projectWorkspaceForAgent(activeTerminalAgent) ?? lastActiveWorkspaceRef.current)
        },
      },
      { key: '[', meta: true, allowInInput: true, allowInTerminal: true, handler: () => cycleOpenTerminal(-1) },
      { key: ']', meta: true, allowInInput: true, allowInTerminal: true, handler: () => cycleOpenTerminal(1) },
    ]

    // 1-9 open agent sessions
    keyMap.forEach((agentId, key) => {
      shortcuts.push({ key, handler: () => openTerminal(agentId) })
      shortcuts.push({ key, ctrl: true, allowInInput: true, allowInTerminal: true, handler: () => openTerminal(agentId) })
    })

    return shortcuts
  }, [activeTerminalAgent, cycleOpenTerminal, keyMap, openNewAgentDialog, openTerminal])

  useKeyboard(globalShortcuts, CODEX_SKIN_KEYBOARD_SHORTCUTS_ENABLED && effectiveDialog === 'none')

  useEffect(() => {
    if (!ws.error) return
    pendingMainRestartRef.current = null
    hiddenMainStartRequestedRef.current = false
    if (ws.errorKind === 'recoverable') {
      setAppNotice({
        id: Date.now(),
        kind: 'recovering',
        message: copy.backendActionPending,
      })
      return
    }
    setPendingTerminalOpen(null)
    notifyError(ws.error)
  }, [copy.backendActionPending, effectiveDialog, notifyError, ws.error, ws.errorId, ws.errorKind])

  useEffect(() => {
    if (!appNotice) return
    const timer = window.setTimeout(() => setAppNotice(null), 2800)
    return () => window.clearTimeout(timer)
  }, [appNotice])

  useEffect(() => {
    if (!pageVisible) return undefined
    let cancelled = false
    let timer: number | undefined
    let firstLoadTimer: number | undefined

    const loadUsage = () => {
      usageRequestRef.current?.abort()
      const controller = new AbortController()
      usageRequestRef.current = controller
      const deadline = window.setTimeout(() => controller.abort(), 20_000)
      fetch(appPath('/api/usage?live=1'), { signal: controller.signal })
        .then(response => {
          if (!response.ok) throw new Error('Usage could not be read')
          return response.json()
        })
        .then((data: { usage?: UsageSummary }) => {
          if (!cancelled && !controller.signal.aborted) {
            setUsageSummary(data.usage ?? null)
            setUsageError(data.usage ? '' : 'Usage response was incomplete')
          }
        })
        .catch(() => {
          if (!cancelled && usageRequestRef.current === controller) {
            setUsageSummary(null)
            setUsageError(controller.signal.aborted ? 'Usage request timed out' : 'Usage could not be read')
          }
        })
        .finally(() => {
          window.clearTimeout(deadline)
          if (usageRequestRef.current === controller) usageRequestRef.current = null
        })
    }

    firstLoadTimer = window.setTimeout(loadUsage, 1500)
    window.addEventListener('farming:usage-refresh', loadUsage)
    timer = window.setInterval(loadUsage, 60_000)

    return () => {
      cancelled = true
      usageRequestRef.current?.abort()
      usageRequestRef.current = null
      window.removeEventListener('farming:usage-refresh', loadUsage)
      if (firstLoadTimer !== undefined) window.clearTimeout(firstLoadTimer)
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [pageVisible])

  // Chat DOM and xterm instances share one bounded frontend working set.
  // Eviction destroys only browser-owned state; ACP and PTY processes remain
  // backend-owned and can restore from their authoritative transcript/checkpoint.
  useEffect(() => {
    pruneTerminalSessions(effectiveRetainedAgentViewIds).catch(error => {
      console.error('Failed to prune terminal sessions:', error)
    })
  }, [effectiveRetainedAgentViewIds])

  useEffect(() => onAcpSessionRevision(observeAcpTranscriptRevision), [onAcpSessionRevision])

  useEffect(() => {
    window.addEventListener('farming:backend-connected', reconnectAcpTranscriptSessions)
    return () => window.removeEventListener('farming:backend-connected', reconnectAcpTranscriptSessions)
  }, [])

  useEffect(() => {
    retainAcpTranscriptSessions(retainedAcpTranscriptAgentIds)
    retainAcpSessionStates(retainedAcpTranscriptAgentIds)
    watchAcpTranscripts(retainedAcpTranscriptAgentIds, subagentParentKeys)
  }, [retainedAcpTranscriptAgentIds, subagentParentKeys, watchAcpTranscripts])

  useEffect(() => () => {
    retainAcpTranscriptSessions([])
    retainAcpSessionStates([])
  }, [])

  useEffect(() => {
    if (!ws.agentInventoryComplete) return
    const liveIds = new Set(displayedAgents.filter(isViewableAgent).map(agent => agent.id))
    setOpenTerminalIds(ids => {
      const nextIds = Array.from(new Set(ids.map(id => {
        if (liveIds.has(id)) return id
        return latestRestartDescendant(displayedAgents, id)?.id ?? id
      }))).filter(id => (
        liveIds.has(id) || permissionSwitchStateRef.current?.agent.id === id
      ))
      return nextIds.length === ids.length && nextIds.every((id, index) => id === ids[index])
        ? ids
        : nextIds
    })
    setRetainedAgentViewIds(ids => reconcileAgentViewCache(ids, ids.map(id => {
      if (liveIds.has(id)) return id
      return latestRestartDescendant(displayedAgents, id)?.id ?? id
    }).filter(id => (
      liveIds.has(id) || permissionSwitchStateRef.current?.agent.id === id
    ))))
  }, [displayedAgents, ws.agentInventoryComplete])

  useEffect(() => {
    if (!ws.agentInventoryComplete) return
    const previousInventory = previousSelectionInventoryRef.current
    previousSelectionInventoryRef.current = displayedAgents
    // Confirmed runtime lineage owns replacement selection, before removal fallback.
    if (activeTerminalId && observedAgentReplacements.has(activeTerminalId)) return
    const availableAgents = displayedAgents.filter(agent => !closedAgentIdsRef.current.has(agent.id))
    const currentAvailable = activeTerminalId === permissionSwitch?.agent.id
      || availableAgents.some(agent => agent.id === activeTerminalId && isViewableAgent(agent))
    const fallbackId = currentAvailable ? activeTerminalId
      : !selectionInitializedRef.current
        ? resolveActiveAgentId(availableAgents, activeTerminalId, permissionSwitch?.agent.id ?? null)
        : agentAfterRemoval(availableAgents,
          displayedAgents.find(agent => agent.id === activeTerminalId)
            ?? previousInventory.find(agent => agent.id === activeTerminalId), closedAgentIdsRef.current)
    // The initial restoration policy must survive an empty first inventory so
    // Agents created after load still receive their initial selection.
    if (currentAvailable || fallbackId) selectionInitializedRef.current = true
    for (const id of closedAgentIdsRef.current) {
      if (!displayedAgents.some(agent => agent.id === id && isViewableAgent(agent))) {
        closedAgentIdsRef.current.delete(id)
      }
    }
    if (fallbackId === activeTerminalId) return
    if (!fallbackId) {
      setActiveTerminalId(null)
      return
    }
    // Agent discovery synchronizes selection only. View navigation belongs to
    // explicit open actions through activateTerminal so background refreshes
    // cannot replace the user's current Search or History surface.
    setOpenTerminalIds(ids => ids.includes(fallbackId) ? ids : [...ids, fallbackId])
    setRetainedAgentViewIds(ids => touchAgentViewCache(ids, fallbackId))
    setActiveTerminalId(fallbackId)
  }, [activeTerminalId, displayedAgents, observedAgentReplacements, permissionSwitch?.agent.id, ws.agentInventoryComplete])

  useEffect(() => {
    const pending = pendingMainRestartRef.current
    if (!pending) return

    const nextMain = ws.agents.find(agent => agent.isMain && !agent.archived && !pending.beforeIds.has(agent.id))
    if (!nextMain) return

    pendingMainRestartRef.current = null
    hiddenMainStartRequestedRef.current = false
    openTerminal(nextMain.id)
  }, [openTerminal, ws.agents])

  useEffect(() => {
    if (
      didApplyAgentDeeplinkRef.current
      || !ws.agentInventoryComplete
      || ws.agents.length === 0
    ) return

    const agentId = new URLSearchParams(getStartupSearch() || window.location.search).get('agent')
    if (!agentId) {
      didApplyAgentDeeplinkRef.current = true
      return
    }

    if (!ws.agents.some(agent => agent.id === agentId && !agent.archived)) return

    didApplyAgentDeeplinkRef.current = true
    openTerminal(agentId)
  }, [openTerminal, ws.agentInventoryComplete, ws.agents])

  useLayoutEffect(() => {
    document.body.classList.add('code-mode')
    return () => { document.body.classList.remove('code-mode') }
  }, [])

  useLayoutEffect(() => {
    const applyAppearance = () => {
      applyThemeAppearance('terminal', {
        crtEffects: false,
        appearance: uiPreferences.appearance,
      })
    }

    applyAppearance()
    if (uiPreferences.appearance !== 'system') return undefined

    const systemAppearance = window.matchMedia('(prefers-color-scheme: dark)')
    systemAppearance.addEventListener('change', applyAppearance)
    return () => systemAppearance.removeEventListener('change', applyAppearance)
  }, [uiPreferences.appearance])

  useLayoutEffect(() => {
    const contentFontSize = applyCodeContentFontSize(uiPreferences.codeContentFontSize)
    updateTerminalSessionContentFontSize(contentFontSize)
  }, [uiPreferences.codeContentFontSize])

  useEffect(() => {
    let cancelled = false
    fetch(appPath('/api/settings'))
      .then(response => response.json())
      .then((data: { settings?: Partial<UiPreferences> }) => {
        if (cancelled || uiPreferencesSaveRevisionRef.current !== 0) return
        const settings = data.settings ?? {}
        const confirmed = {
          appearance: normalizeUiAppearance(settings.appearance),
          codeContentFontSize: normalizeContentFontSize(settings.codeContentFontSize),
          composerFollowUpBehavior: normalizeComposerFollowUpBehavior(settings.composerFollowUpBehavior),
          language: normalizeUiLanguage(settings.language),
          stickyTurnPromptEnabled: normalizeStickyTurnPromptEnabled(settings.stickyTurnPromptEnabled),
        }
        confirmedUiPreferencesRef.current = confirmed
        setUiPreferences(confirmed)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="app-container code-app-shell" data-testid="app-shell">
      {ws.accessMode === 'read-only' && (
        <div className="code-read-only-share-banner" data-testid="code-read-only-share-banner" role="status">
          {uiPreferences.language === 'zh'
            ? '只读分享 · 只能查看，不能修改'
            : 'Read-only share · View only, no changes'}
        </div>
      )}
      <CodeWorkspace
        agents={displayedAgents}
        accessMode={ws.accessMode}
        readOnly={ws.accessMode !== 'owner'}
        agentInventoryComplete={ws.agentInventoryComplete}
        projectAgentSummaries={ws.projectAgentSummaries}
        taskHistory={ws.taskHistory}
        mainPageSessionKeys={ws.mainPageSessionKeys}
        mainPageSessionKeysRevision={ws.mainPageSessionKeysRevision}
        activeView={activeWorkspaceView}
        dialogOpen={effectiveDialog !== 'none'}
        usageSummary={usageSummary}
        usageError={usageError}
        contextWindowByAgentId={contextWindowByAgentId}
        activeTerminalId={effectiveActiveTerminalId}
        permissionSwitchingAgentId={permissionSwitch?.agent.id ?? null}
        agentSwitchingKind={permissionSwitch?.kind ?? null}
        permissionSwitchReplacement={permissionSwitch?.replacementAgentId
          ? {
            originalAgentId: permissionSwitch.originalAgentId,
            replacementAgentId: permissionSwitch.replacementAgentId,
            transitionFromAgentId: permissionSwitch.transitionFromAgentId,
          }
          : observedAgentReplacement ?? externalAgentReplacement}
        retainedAgentViewIds={effectiveRetainedAgentViewIds}
        terminalFocusRequest={terminalFocusRequest}
        notificationRevealRequest={notificationRevealRequest}
        remoteProjectWorkspaces={ws.projectWorkspaces}
        remotePinnedProjectWorkspaces={ws.pinnedProjectWorkspaces}
        browserResourceState={ws.browserResources}
        computerResourceState={ws.computerResources}
        keyMap={keyMap}
        keyboardShortcutsEnabled={CODEX_SKIN_KEYBOARD_SHORTCUTS_ENABLED}
        uiPreferences={uiPreferences}
        onOpenTerminal={openTerminal}
        onActivateTerminal={activateTerminal}
        onCancelPendingTerminalOpen={cancelPendingTerminalOpen}
        onNewAgent={openNewAgentDialog}
        onHandoffAgent={openHandoffDialog}
        onStartAgent={handleStartAgent}
        onRenameAgent={handleRenameAgent}
        onReorderAgent={(agentId, beforeAgentId, afterAgentId) => { void metadataMutations.mutate({ kind: 'reorder', agentId, beforeAgentId, afterAgentId }) }}
        onUpdateAgentFlags={handleUpdateAgentFlags}
        onOpenArchivedAgent={handleOpenArchivedAgent}
        onForkAgent={handleForkAgent}
        onDeleteForkWorktreeProject={handleDeleteForkWorktreeProject}
        onRestartMainAgent={handleRestartMainAgent}
        onWorkspaceViewChange={setActiveWorkspaceView}
        onInterruptAgent={handleInterruptAgent}
        sendComposerInput={ws.sendComposerInput}
        onSessionOutput={ws.onSessionOutput}
        onWatchWorkspaceFiles={ws.watchWorkspaceFiles}
        onBrowserResource={ws.mergeBrowserResource}
        onBrowserResourceDeletion={ws.deleteBrowserResource}
        onComputerResource={ws.mergeComputerResource}
        onComputerResourceDeletion={ws.deleteComputerResource}
        onSyncUiPreferences={syncUiPreferences}
        onUpdateUiPreferences={updateUiPreferences}
      />

      <InputDialog
        open={effectiveDialog === 'input'}
        mustStartMain={false}
        initialWorkspace={inputInitialWorkspace}
        initialCommand={inputInitialCommand}
        {...inputPreset}
        showWorkflowTaskFields={false}
        handoff={Boolean(handoffSource)}
        handoffSourceName={handoffSource ? agentRowTitle(handoffSource) : undefined}
        submitting={startBusy || (Boolean(handoffSource) && handoffBusy)}
        startError={inputStartError}
        copy={copy}
        onStart={handoffSource ? handleHandoffAgent : handleStartAgent}
        onClose={closeInputDialog}
      />

      <BackendConnectionStatus copy={copy} />
      {appNotice && (
        <div className={`app-toast ${appNotice.kind}`} data-testid="app-toast" role="status">
          {appNotice.message}
        </div>
      )}
    </div>
  )
}
