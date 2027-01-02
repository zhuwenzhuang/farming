import { WorkspaceFileApiError } from '@/lib/workspace-files'
import { setFileEditorDiffEnabled, useFileEditorDiffEnabled } from '@/lib/file-editor-diff-preference'
import { resolveWorkspaceLinkPath } from '@/lib/workspace-files'
import { AgentSidebarDisclosureProvider } from './code/AgentSidebarDisclosure'
import { useSubagentOpening } from './code/useSubagentOpening'
import { SubagentPreparation } from './code/SubagentPreparation'
import type { ComposerDocument } from '../../shared/composer-document.js'
import { type ComposerInputElement, isComposerInputElement } from './code/composer-input-element'
import type { ComposerDeliveryOptions } from './code/composer-state'
import { ResumeStoppedAgentDialog, isStoppedAgentResumeCandidate } from './code/ResumeStoppedAgentDialog'
import { CodeContentSearchDialog } from './code/CodeContentSearchDialog'
import { intakeComposerFile, cancelComposerIntake } from './code/composer-intake'
import { prepareComposerSubmission } from './code/composer-submission-state'
import { validateComposerReferences } from './code/composer-context-admission'
import { useQuestionPresentationLifetime } from './code/acp/acp-elicitation-presentation'
import { attachSubagent } from '@/lib/subagent-supervision'
import { agentAfterRemoval, isOpenableAgent, isViewableAgent } from './code/agent-selection'
import { canonicalProviderSessionKey, decodeProviderSessionKey } from '../../shared/provider-session-identity.js'
import type { MainPaneMode } from './code/types'
import { visibleNavigationPane } from './code/navigation-highlight'
import { interactionLayerOwnsEscape, replaceInteractionHistoryState } from '@/lib/interaction-layer'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { useTouchPrimaryInput } from '@/hooks/useTouchPrimaryInput'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react'
import { beginNavigationPerformance, filePerformanceKey } from '@/lib/interaction-performance'
import type {
  ChangeEvent as ReactChangeEvent,
  ClipboardEvent as ReactClipboardEvent,
  CSSProperties,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  Agent,
  AgentContextWindowUsage,
  CodexTerminalProfile,
  ProjectAgentSummary,
  TaskHistoryEntry,
  UsageSummary,
} from '@/types/agent'
import { createWorkspaceMediaStore, WorkspaceMediaContext, type WatchWorkspaceFiles } from '@/hooks/useWorkspaceMedia'
import { MenuGlyph, MoreHorizontalGlyph } from '@/components/IconGlyphs'
import { appPath } from '@/lib/base-path'
import { detectCodeTelemetrySurface, reportClientTelemetry } from '@/lib/telemetry-client'
import { getStartupSearch } from '@/lib/auth-url'
import type { WebSocketAccessMode } from '@/lib/websocket-access'
import { readRecentClipboardWrite, writeClipboardText } from '@/lib/clipboard'
import { isAcpRuntime, isStructuredRuntime } from '@/lib/agent-runtime'
import {
  agentWithCurrentLiveState,
  useAgentWithLiveRuntimeState,
} from '@/lib/agent-live-state'
import { recordPerformanceTestRender } from '@/lib/performance-test-observer'
import { agentRowTitle, agentTitle, resolveAgentTitle } from '@/lib/format'
import {
  GLOBAL_WORKSPACE_FILES_AGENT_ID,
  isGlobalWorkspaceFilesAgentId,
  normalizeGlobalWorkspaceFilePath,
} from '@/lib/global-workspace-files'
import {
  projectFilesWorkspaceId,
  projectWorkspaceFromFilesId,
} from '@/lib/project-workspaces'
import {
  shouldRevealSelectedWorkspaceOpenFile,
  type OpenWorkspaceFile,
  type WorkspaceOpenFileUpdater,
  type WorkspaceOpenFileTarget,
} from '@/lib/workspace-open-files'
import {
  workspaceNavigationShortcutDirection,
  type WorkspaceNavigationEntry,
} from '@/lib/workspace-navigation-history'
import {
  requestQrShareTicket,
  requestReadOnlyShareLink,
  revokeQrShareTicket,
  type QrShareTicket,
} from '@/lib/qr-share-ticket'
import type { ShareNoticeAnchor } from './code/share-notice'
import {
  clearWorkspaceShareTargetSearch,
  resolveWorkspaceSharePath,
  workspaceShareAbsolutePath,
  workspaceShareProjectLabel,
  workspaceRelativePath,
  workspaceFileOpenTargetFromShareTarget,
  workspaceFolderPreviewFilePath,
  workspaceShareTargetWithCurrentReadingAnchor,
  workspaceShareTargetFromSearch,
  type WorkspaceShareTarget,
} from '@/lib/workspace-share-target'
import { importSharedReadingAnchor } from '@/lib/reading-anchor'
import { currentKanbanReaderQuery } from '../lib/kanban/source'
import { COMPACT_VIEWPORT_QUERY, isCompactViewport, isIOSLikeTouchViewport, isTouchInputViewport } from '@/lib/responsive-mode'
import {
  fetchWorkspaceFile,
  fetchWorkspaceTree,
  searchWorkspaceFiles,
  type WorkspaceFile,
  type WorkspaceFileDeleteResult,
  type WorkspaceFileMove,
  type WorkspaceFileSearchMatch,
} from '@/lib/workspace-files'
import {
  sendTerminalSessionInput,
  type TerminalPathOpenTarget,
} from '@/lib/terminal-session-pool'
import { isOverlayShortcutTarget, isTerminalShortcutTarget, isTextEditingShortcutTarget } from '@/hooks/useKeyboard'
import { usePageVisibility } from '@/hooks/usePageVisibility'
import type { HistorySessionPreviewTarget } from './code/HistorySessionPreviewPane'
import { HistorySessionComposer } from './code/HistorySessionComposer'
import type { NewAgentPreset } from './InputDialog'
import { CodeMainArea } from './code/CodeMainArea'
import {
  agentForComposerInput,
  canTargetComposerTurn,
  isAcpComposerAvailable,
  respondToAcpElicitation,
  respondToAcpPermission,
  resolveAcpFollowUpBehavior,
  submitAcpDraft as submitAcpComposerDraft,
} from './code/acp/acp-composer-behavior'
import { acpComposerStateAliasKeysForAgent, acpComposerStateKeyForAgent, acpComposerStateKeyForSession } from './code/acp/acp-composer-state'
import { discardAcpTranscriptSession } from './code/acp/acp-transcript-session-pool'
import { discardAcpSessionState } from './code/acp/acp-session-state-pool'
import { MobileShareSheet } from './code/MobileShareSheet'
import {
  CodeOverlays,
  type RemoveProjectDialogView,
} from './code/CodeOverlays'
import { CodeSidebar } from './code/CodeSidebar'
import { BrowserTabStatus } from './code/BrowserTabStatus'
import { WorktreeCreationDialog, useWorktreeCreation } from './code/WorktreeCreationDialog'
import { LatestRequestFence } from './code/latest-request-fence'
import type { RequestOwnershipLease } from '@/lib/request-ownership'
import { BrowserSidebarPortals } from '../../extensions/browser/frontend/BrowserSidebarPortals'
import { useBrowserResources } from '../../extensions/browser/frontend/useBrowserResources'
import type { BrowserResourceState } from '../../extensions/browser/frontend/browser-resource-state'
import type { BrowserResource, BrowserResourceDeletion } from '../../extensions/browser/frontend/types'
import '../../extensions/browser/frontend/browser.css'
import { ComputerSection } from '../../extensions/computer/frontend/ComputerSection'
import { useComputerResources } from '../../extensions/computer/frontend/useComputerResources'
import type { ComputerResourceState } from '../../extensions/computer/frontend/computer-resource-state'
import type { ComputerResource, ComputerResourceDeletion } from '../../extensions/computer/frontend/types'
import '../../extensions/computer/frontend/computer.css'
import { AgentHomesSettingsPanel } from './code/AgentHomesSettingsPanel'
import {
  defaultPluginsNavigationState,
  type AgentHomeFileTarget,
  type PluginsNavigationState,
} from './code/PluginsPanel'
import {
  requestPetAppearancePreview,
  type PetAppearance,
} from '@/lib/pet/rest-reminder'
import {
  canSwitchAgentRuntime,
  capabilitiesForAgent,
  agentKindForCommand,
  inferAgentTerminalState,
  isAgentTurnActive,
  isCodexAgentWorking,
  mergeSlashCommands,
  providerIdForAgent,
  slashCommandsForAgentKind,
} from './code/capabilities'
import {
  clipboardAttachmentFiles,
  composerAttachmentMessageBlocks,
  composerAttachmentsCanSubmit,
  composerMessageForNativeAttachments,
  composerMessageWithContext,
  composerMessageWithAttachments,
  composerPromptAttachments,
  composerContextReferenceId,
  formatComposerMessageForAgent,
  revokeComposerAttachmentPreview,
  type ComposerAttachment,
  type ComposerContextReference,
  type ComposerPromptAttachment,
} from './code/composer-message'
import { attachPastedText, prepareComposerPaste, restorePastedText } from './code/composer-paste'
import { terminalInputPartsForComposerMessage } from './code/composer-submit'
import { ComposerFollowUpAdmissions, useComposerFollowUpController } from './code/useComposerFollowUpController'
import type { RelatedSessionTarget } from './code/related-session-navigation'
import { SubagentComposer } from './code/SubagentComposer'
import {
  addComposerHistoryEntry,
  canUseComposerHistoryNavigation,
  navigateComposerHistory,
  type ComposerHistoryDirection,
  type ComposerHistoryNavigationInput,
} from './code/composer-history'
import {
  closeComposerMenusForState,
  composerStateAliasKeysForAgent,
  composerStateKeyForAgent,
  createPendingFollowUpMessage,
  DEFAULT_AGENT_COMPOSER_STATE,
  type AgentComposerState,
} from './code/composer-state'
import { codeCopyForLanguage } from './code/copy'
import { scheduleFocusRetries, scheduleFocusUntil, scheduleUserCancelableFocusRetries } from './code/focus-retry'
import {
  buildComposerControlState,
  composerAgentStartOptions,
  composerProfileSettingsPatch,
  defaultComposerProviderProfiles,
  isComposerProfileProvider,
  normalizeLaunchProfiles,
  resolveComposerProviderControlProfile,
  selectComposerProviderModel,
  selectComposerProviderModelProfile,
  selectComposerProviderPermissionMode,
  selectComposerProviderReasoningEffort,
  selectComposerProviderServiceTier,
  type ComposerProfileProvider,
  type ComposerProfileSettingsScope,
  type ComposerProviderProfile,
} from './code/composer-profile'
import type {
  AgentSessionHistoryItem,
  ComposerMode,
  GlobalSettings,
  ProjectGroup,
  SearchTarget,
  WorkspaceSearchScope,
  SpeechRecognitionLike,
  WindowWithSpeechRecognition,
  WorkspaceFileOpenTarget,
  WorkspaceView,
} from './code/types'
import type { UiPreferences } from '@/lib/ui-preferences'
import {
  MAIN_AGENT_PROJECT_ID,
  agentSessionId,
  agentSessionWorkingDirectory,
  basename,
  projectWorkspaceForAgent,
  workspaceTargetId,
} from './code/model'
import {
  buildAgentListState,
  historyAgentSessionsForSessions,
  unclaimedAgentSessions,
} from './code/agent-list-state'
import {
  displayedProjectsForSearch,
  projectListProjectsForAgents,
  projectWorkspaceForHistoryRun,
  projectWorkspaceForOpenFile,
  visibleSearchTargetsForProjects,
} from './code/workspace-derived'
import {
  compactContextMenuEntries,
  type ContextMenuEntry,
} from './code/menu-model'
import {
  useWorkspaceOpenFiles,
  type WorkspaceOpenFileRestoreRead,
} from './code/useWorkspaceOpenFiles'
import { useWorkspaceContextMenu } from './code/useWorkspaceContextMenu'
import { useWorkspaceNavigationHistory } from './code/useWorkspaceNavigationHistory'
import {
  useWorkspaceFileIdentityController,
  useWorkspaceSurfaceController,
} from './code/useWorkspaceSurfaceController'
import { useAgentComposerState } from './code/useAgentComposerState'
import { useComposerProviderCatalog } from './code/useComposerProviderCatalog'
import { useMainPageSessionMembershipController } from './code/useMainPageSessionMembershipController'
import {
  useGlobalWorkspaceFileSearch,
  type GlobalWorkspaceFileSearchMatch,
} from './code/useGlobalWorkspaceFileSearch'
import {
  throwIfProjectMountAborted,
  useProjectMembershipController,
  type ProjectDisplayIntent,
} from './code/useProjectMembershipController'
import { useProjectMutationController } from './code/useProjectMutationController'
import { executeProjectRemoval, projectArchiveTargets, type ProjectRemovalPlan } from './code/project-removal'
import {
  terminalTargetFilePath,
} from './code/workspace-file-view'
import {
  applySessionDisplayOverrides,
  claimedAgentSessionFromSource,
  claimedAgentSessionHandle,
  DEFAULT_PROJECT_SESSION_LIMIT,
  limitProjectAgentSessions,
  loadSessionDisplayState,
  saveSessionDisplayState,
} from './code/session-display'
import { useAgentSessionInventoryController } from './code/useAgentSessionInventoryController'
import { useAgentOpeningController, type AgentOpeningTarget } from './code/useAgentOpeningController'
import { useResumeAgentSessionController } from './code/useResumeAgentSessionController'
import { resourcePaneBackTarget, useResourcePaneController } from './code/useResourcePaneController'
import {
  normalizeAgentLaunchOptions,
  type AgentLaunchOption,
} from './code/agent-launch-options'
import { touchAgentViewCache } from './code/agent-view-cache'
import {
  loadCodeWorkspaceViewState,
  saveCodeProjectFilesViewState,
  saveCodeWorkspaceViewState,
} from './code/workspace-view-state'

export type { WorkspaceView } from './code/types'

function quotedSelectionReference(text: string, label: string): ComposerContextReference | null {
  const snapshot = text.trim().slice(0, 6000)
  if (!snapshot) return null
  const reference = { kind: 'quote' as const, label, text: snapshot }
  return { ...reference, id: composerContextReferenceId(reference) }
}

type RenameDialogState =
  | { kind: 'agent'; agentId: string; title: string }
  | { kind: 'project'; projectId: string; workspace: string; title: string; returnFocusTarget: HTMLElement | null }

type EmptyHomeSidebarActionRequest = {
  kind: 'share' | 'focus'
  nonce: number
}

function mobileServerLabel() {
  if (typeof window === 'undefined') return ''
  const hostname = window.location.hostname
  if (!hostname) return ''
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return 'Local server'
  return 'Remote server'
}

function languageOptionDisplayLabel(label: string) {
  return label
    .replace(/^Language:\s*/i, '')
    .replace(/^语言[:：]\s*/, '')
}

function appearanceOptionDisplayLabel(label: string) {
  return label
    .replace(/^Appearance:\s*/i, '')
    .replace(/^外观[:：]\s*/, '')
}

function isReopenClosedEditorShortcut(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey)
    && event.shiftKey
    && !event.altKey
    && event.key.toLowerCase() === 't'
}

export interface DeleteForkWorktreeProjectResult {
  workspace?: string
  deleted?: boolean
  forced?: boolean
  retryable?: boolean
  uncertain?: boolean
  requiresForce?: boolean
  dirtyEntries?: string[]
  archivedAgentIds?: string[]
  removedMainPageSessionKeys?: string[]
  error?: string
}

export interface AgentFlagUpdateResult {
  archived?: boolean
  mainPageSessionKeys?: string[]
  removedMainPageSessionKeys?: string[]
  restarted?: boolean
  restartedAgentId?: string
  launchPermissionMode?: string
  agentRuntimeMode?: 'terminal' | 'chat' | 'acp'
  switchFailed?: boolean
  uncertain?: boolean
  warning?: string
  error?: string
}

interface TerminalReadCut {
  runtimeEpoch: string
  outputSeq: number
}

type AgentFlagUpdateResponse = AgentFlagUpdateResult | boolean | void

interface CodeWorkspaceProps {
  agents: Agent[]
  accessMode: WebSocketAccessMode
  readOnly: boolean
  agentInventoryComplete: boolean
  projectAgentSummaries: ProjectAgentSummary[]
  taskHistory: TaskHistoryEntry[]
  mainPageSessionKeys: string[]
  mainPageSessionKeysRevision?: number
  activeView: WorkspaceView
  dialogOpen: boolean
  usageSummary: UsageSummary | null
  usageError?: string
  contextWindowByAgentId: Record<string, AgentContextWindowUsage>
  activeTerminalId: string | null
  permissionSwitchingAgentId: string | null
  agentSwitchingKind: 'permission' | 'runtime' | null
  permissionSwitchReplacement: {
    originalAgentId: string
    replacementAgentId: string
    transitionFromAgentId?: string
  } | null
  retainedAgentViewIds: string[]
  terminalFocusRequest: { agentId: string; nonce: number } | null
  notificationRevealRequest: { agentId: string; nonce: number } | null
  remoteProjectWorkspaces: string[] | null
  remotePinnedProjectWorkspaces: string[] | null
  browserResourceState: BrowserResourceState | null
  computerResourceState: ComputerResourceState | null
  keyMap: Map<string, string>
  keyboardShortcutsEnabled: boolean
  uiPreferences: UiPreferences
  onOpenTerminal: (agentId: string, options?: { focusTerminal?: boolean }) => void
  onCancelPendingTerminalOpen: () => void
  onActivateTerminal: (agentId: string, options?: { focusTerminal?: boolean }) => void
  onNewAgent: (workspace?: string, command?: string, returnFocusTarget?: HTMLElement | null, preset?: NewAgentPreset) => void
  onHandoffAgent: (agent: Agent) => void
  onStartAgent: (command: string, workspace: string, options?: { projectWorkspace?: string; codexApprovalMode?: string; agentRuntimeMode?: 'terminal' | 'chat' | 'acp'; dangerouslySkipPermissions?: boolean; providerHomeId?: string; additionalDirectories?: string[]; mcpServers?: Array<Record<string, unknown>> }) => void
  onRenameAgent: (agentId: string, title: string) => void
  onReorderAgent: (agentId: string, beforeAgentId: string, afterAgentId: string) => void
  onUpdateAgentFlags: (
    agentId: string,
    flags: Partial<Pick<Agent, 'followUp' | 'pinned' | 'unread' | 'archived' | 'launchPermissionMode' | 'readAttentionSeq'>>
      & { agentRuntimeMode?: 'terminal' | 'chat' | 'acp'; readOutputEpoch?: string; readOutputSeq?: number; acknowledgeUnprovenAcpExit?: boolean; requireIdle?: boolean },
  ) => AgentFlagUpdateResponse | Promise<AgentFlagUpdateResponse>
  onOpenArchivedAgent: (agentId: string) => void
  onForkAgent: (
    agentId: string,
    mode: 'same-worktree' | 'new-worktree',
    options?: { targetRuntime?: 'chat'; expectedRevision?: number }
  ) => Promise<void> | void
  onDeleteForkWorktreeProject: (workspace: string, options?: { force?: boolean }) => Promise<DeleteForkWorktreeProjectResult>
  onRestartMainAgent: (command: string) => void
  onWorkspaceViewChange: (view: WorkspaceView) => void
  onInterruptAgent: (agentId: string) => void
  sendComposerInput: (
    message: string,
    agentId?: string,
    attachments?: ComposerPromptAttachment[],
    options?: ComposerDeliveryOptions & { awaitResult?: boolean; requestId?: string; delivery?: 'prompt' | 'steer' },
  ) => boolean | Promise<boolean>
  onSessionOutput: (agentId: string, handler: (data: string, replace?: boolean, outputSeq?: number | null, runtimeEpoch?: string, stateRevision?: number | null, cols?: number, rows?: number, kind?: 'output' | 'resize' | 'clear') => void) => () => void
  onWatchWorkspaceFiles: WatchWorkspaceFiles
  onBrowserResource: (resource: BrowserResource) => void
  onBrowserResourceDeletion: (deletion: BrowserResourceDeletion) => void
  onComputerResource: (resource: ComputerResource) => void
  onComputerResourceDeletion: (deletion: ComputerResourceDeletion) => void
  onSyncUiPreferences: (patch: Partial<UiPreferences>) => void
  onUpdateUiPreferences: (patch: Partial<UiPreferences>) => void
}

const DEFAULT_SIDEBAR_WIDTH = 296
const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 840
const MIN_MAIN_PANE_WIDTH = 360
const COLLAPSED_SIDEBAR_WIDTH = 52
const SIDEBAR_DRAG_COLLAPSE_WIDTH = 172
const DESKTOP_AUTO_COLLAPSE_WIDTH = 900
const TERMINAL_PATH_SEARCH_LIMIT = 12
const EMPTY_PROJECT_AGENT_SUMMARIES: ProjectAgentSummary[] = []
const CODEX_TERMINAL_PROFILE_REQUEST_TIMEOUT_MS = 35_000
const WORKSPACE_OPEN_FILES_RESTORE_TIMEOUT_MS = 15_000
const ARCHIVE_UNDO_REQUEST_TIMEOUT_MS = 35_000
const ARCHIVE_UNDO_RECONCILE_DELAYS_MS = [0, 1_000, 5_000, 35_000] as const

type WorkspaceSearchTarget = SearchTarget | {
  kind: 'file'
  match: GlobalWorkspaceFileSearchMatch
}


function shouldUseNativeMobileDictation() {
  if (typeof window === 'undefined') return false
  return isTouchInputViewport() && isIOSLikeTouchViewport()
}

function isPlainTextComposerAgent(agent: Agent) {
  return agent.providerCapabilities?.terminalComposerInput === 'plain-text'
}

function hasTerminalProfileControl(agent: Agent | null | undefined) {
  return Boolean(
    agent
    && agent.runtimeBinding.kind === 'terminal'
    && agent.providerCapabilities?.terminalProfile === true
  )
}

function isNativeTextEditingShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT'
    || target.tagName === 'TEXTAREA'
    || target.isContentEditable
}

function resumedSessionFromHistoryRunSource(source?: string) {
  return claimedAgentSessionFromSource(source)
}

function searchTargetHandle(target: SearchTarget) {
  return target.kind === 'agent-session' ? agentSessionId(target) : workspaceTargetId(target)
}

function isMobileNavigationViewport() {
  return isCompactViewport()
}

function isDesktopAutoCollapseWidth(width: number) {
  return !isMobileNavigationViewport() && width > 0 && width < DESKTOP_AUTO_COLLAPSE_WIDTH
}

function shouldCollapseSidebarInitially() {
  if (isMobileNavigationViewport()) return true
  return typeof window !== 'undefined' && isDesktopAutoCollapseWidth(window.innerWidth)
}

function consumeWorkspaceNavigationShortcut(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
  event.stopImmediatePropagation()
}

function mobileWorkspaceLabel(workspace: string | undefined) {
  const normalized = (workspace || '').replace(/\/+$/, '')
  return normalized.split('/').filter(Boolean).pop() || normalized || 'workspace'
}

function initialBrowserResourceId() {
  if (typeof window === 'undefined') return null
  return new URL(window.location.href).searchParams.get('browser')
}

function initialComputerResourceId() {
  if (typeof window === 'undefined') return null
  return new URL(window.location.href).searchParams.get('computer')
}

interface WorkspaceActivationOptions {
  focusTerminal?: boolean
  origin?: 'user' | 'restore'
}

function openTargetForTerminalPath(target: TerminalPathOpenTarget): WorkspaceFileOpenTarget {
  return {
    lineNumber: target.lineNumber,
    column: target.column,
    endLineNumber: target.endLineNumber,
    endColumn: target.endColumn,
    revealInTree: true,
  }
}

function uniqueTerminalPathSearchMatches(matches: WorkspaceFileSearchMatch[]) {
  const uniqueByPath = new Map<string, WorkspaceFileSearchMatch>()
  for (const match of matches) {
    if (match.kind !== 'path' || uniqueByPath.has(match.path)) continue
    uniqueByPath.set(match.path, match)
  }
  return Array.from(uniqueByPath.values())
}

function uniqueTerminalFileSearchMatches(matches: WorkspaceFileSearchMatch[]) {
  const uniqueByPath = new Map<string, WorkspaceFileSearchMatch>()
  for (const match of matches) {
    if (uniqueByPath.has(match.path)) continue
    uniqueByPath.set(match.path, match)
  }
  return Array.from(uniqueByPath.values())
}

export function CodeWorkspace({
  agents,
  accessMode,
  readOnly,
  agentInventoryComplete,
  projectAgentSummaries,
  taskHistory,
  mainPageSessionKeys: remoteMainPageSessionKeys,
  mainPageSessionKeysRevision: remoteMainPageSessionKeysRevision = 0,
  activeView,
  dialogOpen,
  usageSummary,
  usageError,
  contextWindowByAgentId = {},
  activeTerminalId,
  permissionSwitchingAgentId,
  agentSwitchingKind,
  permissionSwitchReplacement,
  retainedAgentViewIds,
  terminalFocusRequest,
  notificationRevealRequest,
  remoteProjectWorkspaces,
  remotePinnedProjectWorkspaces,
  browserResourceState,
  computerResourceState,
  keyMap,
  keyboardShortcutsEnabled,
  uiPreferences,
  onOpenTerminal: requestOpenTerminal,
  onActivateTerminal,
  onCancelPendingTerminalOpen,
  onNewAgent: requestNewAgent,
  onHandoffAgent,
  onStartAgent,
  onRenameAgent,
  onReorderAgent,
  onUpdateAgentFlags,
  onOpenArchivedAgent,
  onForkAgent,
  onDeleteForkWorktreeProject,
  onRestartMainAgent,
  onWorkspaceViewChange: changeWorkspaceView,
  onInterruptAgent,
  sendComposerInput,
  onSessionOutput,
  onWatchWorkspaceFiles,
  onBrowserResource,
  onBrowserResourceDeletion,
  onComputerResource,
  onComputerResourceDeletion,
  onSyncUiPreferences,
  onUpdateUiPreferences,
}: CodeWorkspaceProps) {
  recordPerformanceTestRender('codeWorkspace')
  useQuestionPresentationLifetime(agents)
  const leaveAgentOpeningRef = useRef(() => {})
  const agentNavigationEpochRef = useRef(0)
  const [retainedAgentSource, setRetainedAgentSource] = useState<'search' | 'history' | null>(null)
  const agentOpening = useAgentOpeningController({
    resume: identity => sessionResumeController.resume(identity),
    reconcile: identity => sessionResumeController.reconcile(identity),
    getAgents: () => agents.map(agent => ({ ...agent, workspace: projectWorkspaceForAgent(agent) })),
    activate: (id, options) => {
      setRetainedAgentSource(null)
      agentOpeningReturnRef.current = null
      onActivateTerminal(id, options)
    },
  })
  const agentOpeningController = agentOpening.controller
  const agentOpeningBusy = agentOpening.state !== null
  const onWorkspaceViewChange = useCallback((view: WorkspaceView) => {
    leaveAgentOpeningRef.current()
    onCancelPendingTerminalOpen()
    changeWorkspaceView(view)
  }, [changeWorkspaceView, onCancelPendingTerminalOpen])
  const onOpenTerminal = useCallback((agentId: string, options?: { focusTerminal?: boolean }) => {
    leaveAgentOpeningRef.current()
    requestOpenTerminal(agentId, options)
  }, [requestOpenTerminal])
  const onNewAgent = useCallback((...args: Parameters<CodeWorkspaceProps['onNewAgent']>) => {
    leaveAgentOpeningRef.current()
    onCancelPendingTerminalOpen()
    requestNewAgent(...args)
  }, [onCancelPendingTerminalOpen, requestNewAgent])
  const [initialWorkspaceViewState] = useState(() => loadCodeWorkspaceViewState())
  const pageVisible = usePageVisibility()
  const {
    composerByAgentKey,
    updateComposerStateForKey,
    updateExistingComposerStateForKey,
    moveComposerState,
  } = useAgentComposerState({
    agents,
    permissionSwitchingAgentId,
    permissionSwitchReplacement,
    onDiscardAttachment: revokeComposerAttachmentPreview,
  })
  const resourcePane = useResourcePaneController({
    browserId: initialBrowserResourceId(),
    computerId: initialComputerResourceId(),
  })
  const {
    activeBrowserId,
    browserReturnAgentId,
    activeComputerId,
    computerReturnAgentId,
    mainPaneMode,
    setMainPaneMode: changeMainPaneMode,
    showBrowser,
    showComputer,
    reconcileResources,
  } = resourcePane
  const setMainPaneMode = useCallback((mode: MainPaneMode) => {
    leaveAgentOpeningRef.current()
    onCancelPendingTerminalOpen()
    changeMainPaneMode(mode)
  }, [changeMainPaneMode, onCancelPendingTerminalOpen])
  const [collapsedComputerAgentIds, setCollapsedComputerAgentIds] = useState<Set<string>>(() => (
    new Set(initialWorkspaceViewState.collapsedComputerAgentIds ?? [])
  ))
  const browserResources = useBrowserResources({
    collection: browserResourceState,
    onResource: onBrowserResource,
    onDeletion: onBrowserResourceDeletion,
  })
  const computerResources = useComputerResources({
    collection: computerResourceState,
    onResource: onComputerResource,
    onDeletion: onComputerResourceDeletion,
  })
  const createBrowserResource = browserResources.create
  const startBrowserResource = browserResources.start
  // Detach the refreshCapability methods so calling them does not pull the whole
  // resource controllers into the deps of the callers.
  const refreshBrowserCapability = browserResources.refreshCapability
  const refreshComputerCapability = computerResources.refreshCapability
  const workspaceOpenFiles = useWorkspaceOpenFiles()
  const workspaceMedia = useMemo(() => createWorkspaceMediaStore(onWatchWorkspaceFiles), [onWatchWorkspaceFiles])
  const restoreOpenFilesFromReads = workspaceOpenFiles.restoreFromReads
  const [openFilesViewRestored, setOpenFilesViewRestored] = useState(false)
  const openFilesViewRestoreStartedRef = useRef(false)
  const {
    canGoBack: canNavigateWorkspaceBack,
    canGoForward: canNavigateWorkspaceForward,
    recordAgent: recordWorkspaceNavigationAgent,
    recordFile: recordWorkspaceNavigationFile,
    recordPlugin: recordWorkspaceNavigationPlugin,
    recordFileCursor: recordWorkspaceNavigationFileCursor,
    beginNavigation: beginWorkspaceNavigation,
    finishNavigation: finishWorkspaceNavigation,
    pruneEntries: pruneWorkspaceNavigationEntries,
  } = useWorkspaceNavigationHistory()
  const openWorkspaceFile = workspaceOpenFiles.activeFile
  const openWorkspaceFiles = workspaceOpenFiles.files
  const retainedWorkspaceFileModels = workspaceOpenFiles.retainedModelFiles
  const openWorkspaceFileWatchTargets = useMemo(() => {
    const pathsByRoot = new Map<string, Set<string>>()
    retainedWorkspaceFileModels.forEach(file => {
      if (
        isGlobalWorkspaceFilesAgentId(file.agentId)
        || file.file.external
        || file.file.symbolicLink
        || file.watchError
      ) return
      const paths = pathsByRoot.get(file.agentId) ?? new Set<string>()
      paths.add(file.file.path)
      pathsByRoot.set(file.agentId, paths)
    })
    return JSON.stringify(Array.from(pathsByRoot.entries())
      .map(([rootId, paths]) => [rootId, Array.from(paths).sort()] as const)
      .sort(([left], [right]) => left.localeCompare(right)))
  }, [retainedWorkspaceFileModels])
  const scheduleOpenFileRefresh = workspaceOpenFiles.scheduleOpenFileRefresh
  const consumeWatchReadyRevalidation = workspaceOpenFiles.consumeWatchReadyRevalidation
  const setOpenFileWatchError = workspaceOpenFiles.setWatchError
  const resolveWorkspaceFile = workspaceOpenFiles.resolve
  const workspaceFileWatchRegistrationsRef = useRef(new Map<string, {
    pathsKey: string
    registration: { update(paths: readonly string[]): void; close(): void }
  }>())

  useEffect(() => {
    const targets = JSON.parse(openWorkspaceFileWatchTargets) as Array<[string, string[]]>
    const desiredRoots = new Set(targets.map(([rootId]) => rootId))
    targets.forEach(([rootId, paths]) => {
      const pathsKey = JSON.stringify(paths)
      const existing = workspaceFileWatchRegistrationsRef.current.get(rootId)
      if (existing) {
        if (existing.pathsKey !== pathsKey) {
          existing.pathsKey = pathsKey
          existing.registration.update(paths)
        }
        return
      }
      const registration = onWatchWorkspaceFiles(rootId, paths, event => {
        if (event.type === 'error') {
          setOpenFileWatchError(rootId, event.message || 'File auto-refresh stopped', event.path)
          return
        }
        if ((event.type === 'change' || event.type === 'add' || event.type === 'unlink') && event.path) {
          scheduleOpenFileRefresh(rootId, event.path, 'watch-event')
        }
      }, (readyPaths, reason) => readyPaths.forEach(filePath => {
        if (
          reason === 'reconnected'
          || consumeWatchReadyRevalidation(rootId, filePath)
        ) {
          scheduleOpenFileRefresh(rootId, filePath, 'watch-ready')
        }
      }))
      workspaceFileWatchRegistrationsRef.current.set(rootId, { pathsKey, registration })
    })
    workspaceFileWatchRegistrationsRef.current.forEach((entry, rootId) => {
      if (desiredRoots.has(rootId)) return
      entry.registration.close()
      workspaceFileWatchRegistrationsRef.current.delete(rootId)
    })
  }, [consumeWatchReadyRevalidation, onWatchWorkspaceFiles, openWorkspaceFileWatchTargets, scheduleOpenFileRefresh, setOpenFileWatchError])

  useEffect(() => () => {
    workspaceFileWatchRegistrationsRef.current.forEach(entry => entry.registration.close())
    workspaceFileWatchRegistrationsRef.current.clear()
  }, [])
  const activeBrowserResource = activeBrowserId
    ? browserResources.resources.find(resource => resource.id === activeBrowserId) ?? null
    : null
  const activeComputerResource = activeComputerId
    ? computerResources.resources.find(resource => resource.id === activeComputerId) ?? null
    : null
  const existingComputerResourceAgentIds = useMemo(
    () => new Set(computerResources.resources.map(resource => resource.ownerAgentId)),
    [computerResources.resources],
  )
  const resourceCountsByAgentId = useMemo(() => {
    const counts = new Map<string, { browserCount: number; desktopCount: number }>()
    const update = (agentId: string, kind: 'browserCount' | 'desktopCount') => {
      if (!agentId) return
      const current = counts.get(agentId) ?? { browserCount: 0, desktopCount: 0 }
      counts.set(agentId, { ...current, [kind]: current[kind] + 1 })
    }
    for (const resource of browserResources.resources) {
      update(resource.ownerAgentId, 'browserCount')
    }
    for (const resource of computerResources.resources) update(resource.ownerAgentId, 'desktopCount')
    return counts
  }, [browserResources.resources, computerResources.resources])
  const refreshProjectOpenFiles = workspaceOpenFiles.refreshProject

  useEffect(() => {
    saveCodeWorkspaceViewState({
      collapsedComputerAgentIds: Array.from(collapsedComputerAgentIds),
    })
  }, [collapsedComputerAgentIds])

  useEffect(() => {
    const ownerAgentId = activeComputerResource?.ownerAgentId
    if (!ownerAgentId) return
    setCollapsedComputerAgentIds(current => {
      if (!current.has(ownerAgentId)) return current
      const next = new Set(current)
      next.delete(ownerAgentId)
      return next
    })
  }, [activeComputerResource?.ownerAgentId])
  const [searchOpen, setSearchOpen] = useState(false)
  const [contentSearchOpen, setContentSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchScope, setSearchScope] = useState<WorkspaceSearchScope>('all')
  const [searchSelectionIndex, setSearchSelectionIndex] = useState(0)
  const [globalFileOpenError, setGlobalFileOpenError] = useState<string | null>(null)
  const [globalFileOpeningKey, setGlobalFileOpeningKey] = useState<string | null>(null)
  const searchSourceAgentIdRef = useRef<string | null>(null)
  const globalFileOpenAbortRef = useRef<AbortController | null>(null)
  const globalFileOpenMatchRef = useRef<GlobalWorkspaceFileSearchMatch | null>(null)
  const [projectDisplayIntents, setProjectDisplayIntents] = useState<ProjectDisplayIntent[]>([])
  const {
    projectWorkspaces,
    projectWorkspacesLoaded,
    pinnedProjectWorkspaces,
    projectNames,
    applyMembership: applyProjectMembership,
    mountProject: requestProjectMount,
    mountProjectForFile: requestProjectMountForFile,
    replaceProjectName,
    captureProjectNamesInitialGuard,
    receiveInitialProjectNames,
  } = useProjectMembershipController(
    remoteProjectWorkspaces,
    remotePinnedProjectWorkspaces,
    projectDisplayIntents,
  )
  const projectWorkspacesRef = useRef(projectWorkspaces)
  projectWorkspacesRef.current = projectWorkspaces
  const [launchProviders, setLaunchProviders] = useState<AgentLaunchOption[]>([])
  const [launchHomes, setLaunchHomes] = useState<GlobalSettings['agentHomes']>()
  const launchHomesRequestFenceRef = useRef(new LatestRequestFence())
  const agentLaunchOptions = useMemo(() => launchProviders.map(option => ({
    ...option,
    homes: launchHomes?.[option.name]?.slice().sort((a, b) =>
      (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)),
  })), [launchProviders, launchHomes])
  const agentLaunchOptionsRequestFenceRef = useRef(new LatestRequestFence())
  const {
    mainPageSessionKeys,
    mutateMainPageSessionKeys,
    observeSessionKeys: observeMainPageSessionKeys,
    receiveAuthoritativeSessionKeys: receiveAuthoritativeMainPageSessionKeys,
    captureAuthoritativeRevision: captureMainPageSessionKeysAuthoritativeRevision,
    captureInitialSettingsGuard: captureMainPageSessionKeysInitialGuard,
    receiveInitialSettings: receiveInitialMainPageSessionKeys,
  } = useMainPageSessionMembershipController(
    remoteMainPageSessionKeys,
    remoteMainPageSessionKeysRevision,
  )
  const [composerProviderProfiles, setComposerProviderProfiles] = useState(defaultComposerProviderProfiles)
  const [codexTerminalProfileApplyingAgentIds, setCodexTerminalProfileApplyingAgentIds] = useState<Set<string>>(() => new Set())
  const [pendingCodexTerminalProfiles, setPendingCodexTerminalProfiles] = useState<Map<string, CodexTerminalProfile>>(() => new Map())
  const codexTerminalProfileRequestAgentIdsRef = useRef(new Set<string>())
  const [agentSessionPinnedOverrides, setAgentSessionPinnedOverrides] = useState<Record<string, boolean>>(
    () => loadSessionDisplayState().pinnedOverrides
  )
  const [optimisticallyArchivedAgentIds, setOptimisticallyArchivedAgentIds] = useState<Set<string>>(() => new Set())
  const [speechSupported, setSpeechSupported] = useState(false)
  const [speechListening, setSpeechListening] = useState(false)
  const [collapsedProjectIds, setCollapsedProjectIds] = useState<Set<string>>(() => (
    new Set(initialWorkspaceViewState.collapsedProjectIds ?? [])
  ))
  const [projectSessionLimits, setProjectSessionLimits] = useState<Map<string, number>>(() => (
    new Map(Object.entries(initialWorkspaceViewState.projectFiles ?? {}).flatMap(([projectId, state]) => (
      typeof state.sessionVisibleLimit === 'number' ? [[projectId, state.sessionVisibleLimit]] : []
    )))
  ))
  const [pluginsNavigationState, setPluginsNavigationState] = useState<PluginsNavigationState>(
    () => initialWorkspaceViewState.pluginsNavigationState ?? defaultPluginsNavigationState(),
  )
  const touchPrimaryInput = useTouchPrimaryInput()
  const [sidebarPinned, setSidebarPinned] = useState(initialWorkspaceViewState.sidebarPinned === true)
  const [sidebarWidth, setSidebarWidth] = useState(initialWorkspaceViewState.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => (
    initialWorkspaceViewState.sidebarCollapsed === true || shouldCollapseSidebarInitially()
  ))
  const [mobileNavigationViewport, setMobileNavigationViewport] = useState(() => isMobileNavigationViewport())
  const [emptyHomeSidebarActionRequest, setEmptyHomeSidebarActionRequest] = useState<EmptyHomeSidebarActionRequest | null>(null)
  const [pendingShareTarget, setPendingShareTarget] = useState<WorkspaceShareTarget | null>(() => (
    typeof window === 'undefined'
      ? null
      : workspaceShareTargetFromSearch(getStartupSearch() || window.location.search)
  ))
  const [shareTargetRestoreTick, setShareTargetRestoreTick] = useState(0)
  const [lastProjectWorkspace, setLastProjectWorkspace] = useState<string | undefined>(() => loadCodeWorkspaceViewState().lastProjectWorkspace)
  const [settingsPanelOpen, setSettingsPanelOpen] = useState<boolean | 'updates'>(false)
  const [availableUpdate, setAvailableUpdate] = useState('')
  const [mobileShareTicket, setMobileShareTicket] = useState<QrShareTicket | null>(null)
  const mobileShareTicketRef = useRef<QrShareTicket | null>(null)
  const [instanceName, setInstanceName] = useState('Farming')
  const [renameDialog, setRenameDialog] = useState<RenameDialogState | null>(null)
  const [archiveExitDialog, setArchiveExitDialog] = useState<{
    agentId: string
    title: string
  } | null>(null)
  const [removeProjectDialog, setRemoveProjectDialog] = useState<{
    projectId: string
    workspace: string
    name: string
    busy: boolean
  } | null>(null)
  const [deleteWorktreeDialog, setDeleteWorktreeDialog] = useState<{ projectId: string; workspace: string; sessionHandles: string[] } | null>(null)
  const [copyNotice, setCopyNotice] = useState<{
    id: number
    kind: 'success' | 'error'
    message: string
    anchor?: ShareNoticeAnchor
  } | null>(null)
  const [stoppedAgentResumeId, setStoppedAgentResumeId] = useState<string | null>(null)
  const stoppedAgentResumeTarget = !readOnly ? agents.find(agent => agent.id === stoppedAgentResumeId
    && !agent.archived && (agent.status === 'stopped' || agent.status === 'dead')) : undefined
  useEffect(() => {
    if (stoppedAgentResumeId && !stoppedAgentResumeTarget) setStoppedAgentResumeId(null)
  }, [stoppedAgentResumeId, stoppedAgentResumeTarget])
  const [archivedSessionNotice, setArchivedSessionNotice] = useState<{
    busy: boolean
    error?: string
    id: number
    session: AgentSessionHistoryItem
    sessionLabel: string
  } | null>(null)
  const [previewedHistorySession, setPreviewedHistorySession] = useState<HistorySessionPreviewTarget | null>(null)
  const [historySessionRevealRequest, setHistorySessionRevealRequest] = useState<{
    requestId: number
    sessionHandle: string
    sessionId: string
  } | null>(null)
  const archiveUndoReconcileTimersRef = useRef<Set<number>>(new Set())
  const mutateProject = useProjectMutationController({
    applyProjectMembership,
    replaceProjectName,
    showError: message => setCopyNotice({ id: Date.now(), kind: 'error', message }),
    showSaveStatus: uncertain => setCopyNotice({ id: Date.now(), kind: 'success', message: uncertain ? copy.changesUnconfirmed : copy.changesRestored }),
    displayIntents: setProjectDisplayIntents,
  })
  const [fileRevealRequest, setFileRevealRequest] = useState<{ agentId: string; path: string; kind: 'directory' | 'file'; requestId: number } | null>(null)
  const [agentRevealRequest, setAgentRevealRequest] = useState<{ agentId: string; requestId: number } | null>(null)
  const visibleAgentRevealRequest = activeView === 'projects' && mainPaneMode === 'terminal'
    ? agentRevealRequest
    : null
  const [fileSearchFocusRequest, setFileSearchFocusRequest] = useState<{ agentId: string; requestId: number; query?: string } | null>(null)
  const renameDialogIdentity = renameDialog
    ? renameDialog.kind === 'agent'
      ? `agent:${renameDialog.agentId}`
      : `project:${renameDialog.projectId}`
    : ''
  const [now, setNow] = useState(Date.now())
  const workspaceRef = useRef<HTMLDivElement>(null)
  const composerTextareaRef = useRef<ComposerInputElement>(null)
  const composerAttachmentsRef = useRef<ComposerAttachment[]>([])
  const attachmentInputRef = useRef<HTMLInputElement>(null)
  const plusMenuRef = useRef<HTMLDivElement>(null)
  const approvalMenuRef = useRef<HTMLDivElement>(null)
  const modelMenuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const renameDialogRef = useRef<HTMLFormElement>(null)
  // Latest rename dialog state for focus effects that must not restart while the title is edited.
  const renameDialogStateRef = useRef(renameDialog)
  renameDialogStateRef.current = renameDialog
  const archiveExitDialogRef = useRef<HTMLDivElement>(null)
  const archiveExitCancelButtonRef = useRef<HTMLButtonElement>(null)
  const removeProjectDialogRef = useRef<HTMLDivElement>(null)
  const removeProjectCancelButtonRef = useRef<HTMLButtonElement>(null)
  const deleteWorktreeDialogRef = useRef<HTMLDivElement>(null)
  const deleteWorktreeCancelButtonRef = useRef<HTMLButtonElement>(null)
  const projectListRef = useRef<HTMLDivElement>(null)
  const projectListScrollSaveFrameRef = useRef<number | null>(null)
  const projectListScrollRestoredRef = useRef(false)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const resumeAgentSessionRef = useRef<(provider: string, sessionId: string, providerHomeId?: string, customTitle?: string, sessionHint?: AgentSessionHistoryItem, options?: WorkspaceActivationOptions) => void>(() => {})
  const openAgentTargetRef = useRef<(id: string, options?: WorkspaceActivationOptions) => void>(() => {})
  const agentOpeningReturnRef = useRef<{ view: 'search' | 'history' | 'projects'; mode: MainPaneMode; scroll: number; focus: HTMLElement | null; selection: number } | null>(null)
  const activeTerminalIdRef = useRef<string | null>(activeTerminalId)
  const manuallyUnreadActiveAgentIdRef = useRef<string | null>(null)
  const workspaceFileRevealRequestRef = useRef(0)
  const consumedWorkspaceFileRevealRequestRef = useRef(0)
  const workspaceAgentRevealRequestRef = useRef(0)
  const workspaceFileSearchFocusRequestRef = useRef(0)
  const consumedWorkspaceFileSearchFocusRequestRef = useRef(0)
  const workspaceFileOpenRequestRef = useRef(new LatestRequestFence(() => {
    // File activation owns navigation immediately, before its read finishes.
    leaveAgentOpeningRef.current()
    onCancelPendingTerminalOpen()
  }))
  const mobileShareRequestFenceRef = useRef(new LatestRequestFence())
  const directShareRequestFenceRef = useRef(new LatestRequestFence())
  const shareTargetRestoreAttemptsRef = useRef(0)
  const restoreProjectListFocusRef = useRef<'active' | 'active-force' | 'list' | null>(null)
  const pendingArchivedFocusAgentRef = useRef<Agent | null>(null)
  const pendingRestoredFocusAgentRef = useRef<string | null>(null)
  const initialAgentInventoryObservedRef = useRef(false)
  const trackedMainPageAgentKeysRef = useRef<Set<string>>(new Set())
  const sidebarResizeGestureRef = useRef<{
    pointerId: number
    target: HTMLDivElement
  } | null>(null)
  const sidebarUserCollapsedRef = useRef(initialWorkspaceViewState.sidebarCollapsed === true)
  const sidebarAutoCollapsedRef = useRef(
    initialWorkspaceViewState.sidebarCollapsed !== true && shouldCollapseSidebarInitially(),
  )
  const cancelGlobalFileOpen = useCallback(() => {
    globalFileOpenAbortRef.current?.abort()
    globalFileOpenAbortRef.current = null
    globalFileOpenMatchRef.current = null
    setGlobalFileOpeningKey(null)
    workspaceFileOpenRequestRef.current.invalidate()
  }, [])
  const mobileNavigationViewportRef = useRef(mobileNavigationViewport)
  const mobileNavigationDialogRef = useRef<HTMLElement>(null)
  const mobileNavigationTriggerRef = useRef<HTMLButtonElement>(null)
  const mobileOptionsTriggerRef = useRef<HTMLButtonElement>(null)
  const restoreMobileNavigationFocusRef = useRef(false)
  const mobileNavigationFocusRestoreFrameRef = useRef<number | null>(null)
  const mobileNavigationModalOpen = mobileNavigationViewport && !sidebarCollapsed
  const pinnedSidebarRail = sidebarPinned && !touchPrimaryInput && mobileNavigationViewport && sidebarCollapsed
  const toggleSidebarPinned = useCallback(() => {
    if (pinnedSidebarRail) {
      (mobileNavigationTriggerRef.current ?? mobileOptionsTriggerRef.current)?.focus({ preventScroll: true })
    }
    setSidebarPinned(pinned => {
      saveCodeWorkspaceViewState({ sidebarPinned: !pinned })
      return !pinned
    })
  }, [pinnedSidebarRail])

  const consumeFileRevealRequest = useCallback((requestId: number) => {
    if (requestId <= consumedWorkspaceFileRevealRequestRef.current) return false
    consumedWorkspaceFileRevealRequestRef.current = requestId
    setFileRevealRequest(current => current?.requestId === requestId ? null : current)
    return true
  }, [])

  const consumeFileSearchFocusRequest = useCallback((requestId: number) => {
    if (requestId <= consumedWorkspaceFileSearchFocusRequestRef.current) return false
    consumedWorkspaceFileSearchFocusRequestRef.current = requestId
    setFileSearchFocusRequest(current => current?.requestId === requestId ? null : current)
    return true
  }, [])

  const collapseSidebar = useCallback(() => {
    sidebarAutoCollapsedRef.current = false
    sidebarUserCollapsedRef.current = true
    saveCodeWorkspaceViewState({ sidebarCollapsed: true })
    setSidebarCollapsed(true)
  }, [])

  const autoCollapseSidebar = useCallback(() => {
    setSidebarCollapsed(collapsed => {
      if (!collapsed) sidebarAutoCollapsedRef.current = true
      return true
    })
  }, [])

  const expandSidebar = useCallback(() => {
    sidebarAutoCollapsedRef.current = false
    sidebarUserCollapsedRef.current = false
    saveCodeWorkspaceViewState({ sidebarCollapsed: false })
    setSidebarCollapsed(false)
  }, [])

  const restoreAutoCollapsedSidebar = useCallback(() => {
    sidebarAutoCollapsedRef.current = false
    setSidebarCollapsed(sidebarUserCollapsedRef.current)
  }, [])

  const toggleSidebar = useCallback(() => {
    sidebarAutoCollapsedRef.current = false
    setSidebarCollapsed(collapsed => {
      const next = !collapsed
      sidebarUserCollapsedRef.current = next
      saveCodeWorkspaceViewState({ sidebarCollapsed: next })
      return next
    })
  }, [])

  const dismissMobileNavigation = useCallback(() => {
    restoreMobileNavigationFocusRef.current = true
    autoCollapseSidebar()
  }, [autoCollapseSidebar])

  const toggleSidebarFromSidebar = useCallback(() => {
    if (mobileNavigationModalOpen) {
      dismissMobileNavigation()
      return
    }
    toggleSidebar()
  }, [dismissMobileNavigation, mobileNavigationModalOpen, toggleSidebar])
  const requestEmptyHomeSidebarAction = useCallback((kind: EmptyHomeSidebarActionRequest['kind']) => {
    setEmptyHomeSidebarActionRequest(previous => ({
      kind,
      nonce: (previous?.nonce || 0) + 1,
    }))
  }, [])
  activeTerminalIdRef.current = activeTerminalId
  const copy = useMemo(() => codeCopyForLanguage(uiPreferences.language), [uiPreferences.language])
  const createMobileShareLink = useCallback(async (target: WorkspaceShareTarget | null | undefined) => {
    const lease = mobileShareRequestFenceRef.current.begin()
    try {
      const ticket = await requestQrShareTicket(target, copy.shareLinkFailed)
      if (!lease.isCurrent()) {
        await revokeQrShareTicket(ticket)
        return
      }
      const previous = mobileShareTicketRef.current
      mobileShareTicketRef.current = ticket
      setMobileShareTicket(ticket)
      if (previous && previous.code !== ticket.code) void revokeQrShareTicket(previous)
    } catch (error) {
      if (!lease.isCurrent()) return
      if (error instanceof DOMException && error.name === 'AbortError') return
      const message = error instanceof Error ? error.message : copy.shareLinkFailed
      setCopyNotice({ id: Date.now(), kind: 'error', message })
    }
  }, [copy.shareLinkFailed])

  const copyReadOnlyShareLink = useCallback(async (
    target: WorkspaceShareTarget | null,
    anchor: ShareNoticeAnchor,
  ) => {
    if (!target) {
      setCopyNotice({ id: Date.now(), kind: 'error', message: copy.shareLinkFailed, anchor })
      return
    }
    const lease = directShareRequestFenceRef.current.begin()
    let shareLink: Awaited<ReturnType<typeof requestReadOnlyShareLink>> | null = null
    try {
      shareLink = await requestReadOnlyShareLink(target, copy.shareLinkFailed)
      if (!lease.isCurrent()) return
      if (!await writeClipboardText(shareLink.url)) throw new Error(copy.copyFailed)
      if (!lease.isCurrent()) return
      setCopyNotice({
        id: Date.now(),
        kind: 'success',
        message: copy.copiedReadOnlyShareLink(shareLink.expiresAt),
        anchor,
      })
    } catch (error) {
      if (!lease.isCurrent()) return
      setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.shareLinkFailed,
        anchor,
      })
    } finally {
      await shareLink?.revokeUnusedTicket()
    }
  }, [copy])
  const clearMobileShareLink = useCallback(() => {
    mobileShareRequestFenceRef.current.invalidate()
    const ticket = mobileShareTicketRef.current
    mobileShareTicketRef.current = null
    setMobileShareTicket(null)
    void revokeQrShareTicket(ticket)
  }, [])
  useEffect(() => () => {
    mobileShareRequestFenceRef.current.invalidate()
    directShareRequestFenceRef.current.invalidate()
    const ticket = mobileShareTicketRef.current
    mobileShareTicketRef.current = null
    void revokeQrShareTicket(ticket)
  }, [])
  const currentInfoLoadFailedRef = useRef(copy.currentInfoLoadFailed)
  currentInfoLoadFailedRef.current = copy.currentInfoLoadFailed
  const agentSessionInventorySearchQuery = searchQuery.trim().toLowerCase()
  const {
    agentSessionInventory,
    recentHistory,
    dispatchAgentSessionInventory,
    agentSessionsFreshLoading,
    agentSessionsFreshError,
    searchedAgentSessions,
    agentSessionSearchLoading,
    fetchSearchedAgentSessions,
    loadAgentSessions,
    scheduleAgentSessionsBackgroundLoad,
    invalidateAgentSessionsForHistory,
    loadMoreAgentSessions,
    refreshVisibleAgentSessionPage,
  } = useAgentSessionInventoryController({
    searchActive: (activeView === 'search' || searchOpen || retainedAgentSource === 'search') && agentSessionInventorySearchQuery.length > 0,
    searchQuery: agentSessionInventorySearchQuery,
    freshErrorMessage: currentInfoLoadFailedRef.current,
  })
  const {
    sessions: agentSessions,
    hasMore: agentSessionsHasMore,
    total: agentSessionTotal,
  } = agentSessionInventory

  useEffect(() => {
    saveSessionDisplayState({
      promotedKeys: [],
      pinnedOverrides: agentSessionPinnedOverrides,
      archivedOverrides: {},
    })
  }, [agentSessionPinnedOverrides])

  useEffect(() => {
    setOptimisticallyArchivedAgentIds(previous => {
      let changed = false
      const next = new Set(previous)
      previous.forEach(agentId => {
        const agent = agents.find(candidate => candidate.id === agentId)
        if (!agent || agent.archived === true) {
          next.delete(agentId)
          changed = true
        }
      })
      return changed ? next : previous
    })
  }, [agents])

  const visibleAgents = useMemo(() => agents.filter(agent => (
    !agent.isMain && !optimisticallyArchivedAgentIds.has(agent.id)
  )), [agents, optimisticallyArchivedAgentIds])
  const hiddenMainAgent = useMemo(() => agents.find(agent => agent.isMain) ?? null, [agents])
  const unorderedLiveAgents = useMemo(
    // Keep an already-open stopped Terminal inspectable independently of sidebar membership.
    () => visibleAgents.filter(isViewableAgent),
    [visibleAgents]
  )
  const activeAgents = unorderedLiveAgents
  const workspaceNavigationAgentIds = useMemo(() => {
    const ids = new Set(activeAgents.map(agent => agent.id))
    if (hiddenMainAgent) ids.add(hiddenMainAgent.id)
    return ids
  }, [activeAgents, hiddenMainAgent])
  const workspaceNavigationFileIds = useMemo(() => {
    const ids = new Set<string>([GLOBAL_WORKSPACE_FILES_AGENT_ID])
    projectWorkspaces.forEach(workspace => ids.add(projectFilesWorkspaceId(workspace)))
    activeAgents.forEach(agent => ids.add(projectFilesWorkspaceId(projectWorkspaceForAgent(agent))))
    workspaceNavigationAgentIds.forEach(agentId => ids.add(agentId))
    openWorkspaceFiles.forEach(file => ids.add(file.agentId))
    return ids
  }, [activeAgents, openWorkspaceFiles, projectWorkspaces, workspaceNavigationAgentIds])

  useEffect(() => {
    pruneWorkspaceNavigationEntries(entry => (
      entry.kind === 'plugins'
        ? true
        : entry.kind === 'agent'
        ? workspaceNavigationAgentIds.has(entry.agentId)
        : workspaceNavigationFileIds.has(entry.agentId)
    ))
  }, [pruneWorkspaceNavigationEntries, workspaceNavigationAgentIds, workspaceNavigationFileIds])

  const {
    resolveWorkspaceFileIdentity,
    createWorkspaceOpenFileRequest,
  } = useWorkspaceFileIdentityController({
    activeAgents,
    hiddenMainAgent,
    openWorkspaceFile,
    updateOpenFile: workspaceOpenFiles.update,
  })

  const fileDiffEnabled = useFileEditorDiffEnabled()
  const decoratedAgentSessions = useMemo(
    () => applySessionDisplayOverrides(agentSessions, agentSessionPinnedOverrides, {}),
    [agentSessionPinnedOverrides, agentSessions]
  )
  const optimisticallyArchivedSessionKeys = useMemo(() => {
    if (optimisticallyArchivedAgentIds.size === 0) return null
    const keys = new Set<string>()
    agents.forEach(agent => {
      if (!optimisticallyArchivedAgentIds.has(agent.id)) return
      const handle = claimedAgentSessionHandle(agent)
      if (handle) keys.add(handle)
    })
    return keys.size > 0 ? keys : null
  }, [agents, optimisticallyArchivedAgentIds])
  const effectiveMainPageSessionKeys = useMemo(() => {
    if (!optimisticallyArchivedSessionKeys) return mainPageSessionKeys
    const filtered = new Set<string>()
    mainPageSessionKeys.forEach(key => {
      if (!optimisticallyArchivedSessionKeys.has(key)) filtered.add(key)
    })
    return filtered
  }, [mainPageSessionKeys, optimisticallyArchivedSessionKeys])
  const agentListState = useMemo(
    () => buildAgentListState({
      allAgents: visibleAgents,
      liveAgents: activeAgents,
      sessions: decoratedAgentSessions,
      mainPageSessionKeys: effectiveMainPageSessionKeys,
    }),
    [activeAgents, decoratedAgentSessions, effectiveMainPageSessionKeys, visibleAgents]
  )
  const mainPageAgentSessions = agentListState.mainPageAgentSessions
  const sidebarAgentSessions = agentListState.sidebarAgentSessions
  const unclaimedSearchableAgentSessions = agentListState.searchableAgentSessions
  const historyAgentSessions = agentListState.historyAgentSessions
  const visibleLiveAgents = agentListState.liveAgents
  const visibleArchivedAgents = agentListState.archivedAgents
  const visibleArchivedRuns = taskHistory
  const visibleHistoryAgentSessions = recentHistory
    ? historyAgentSessionsForSessions(recentHistory.sessions, effectiveMainPageSessionKeys, agentListState.claimedAgentSessionKeys)
    : historyAgentSessions
  const [historySelectedTag, setHistorySelectedTag] = useState('')
  useEffect(() => {
    if (historySelectedTag && agentSessionInventory.availableTags && !agentSessionInventory.availableTags.some(tag => tag.name === historySelectedTag)) setHistorySelectedTag('')
  }, [agentSessionInventory.availableTags, historySelectedTag])
  const incompleteProjectAgentSummaries = agentInventoryComplete
    ? EMPTY_PROJECT_AGENT_SUMMARIES
    : projectAgentSummaries
  const searchedAgentSessionIds = useMemo(
    () => new Set(searchedAgentSessions.map(agentSessionId)),
    [searchedAgentSessions]
  )
  const searchedAgentIds = useMemo(() => new Set(
    Array.from(agentListState.claimedAgentSessionKeyByAgentId.entries())
      .filter(([, sessionId]) => searchedAgentSessionIds.has(sessionId))
      .map(([agentId]) => agentId)
  ), [agentListState.claimedAgentSessionKeyByAgentId, searchedAgentSessionIds])
  const searchableAgentSessions = useMemo(() => {
    const sessionsById = new Map(unclaimedSearchableAgentSessions.map(session => [agentSessionId(session), session]))
    searchedAgentSessions.forEach(session => sessionsById.set(agentSessionId(session), session))
    return unclaimedAgentSessions(Array.from(sessionsById.values()), agentListState.claimedAgentSessionKeys)
  }, [agentListState.claimedAgentSessionKeys, searchedAgentSessions, unclaimedSearchableAgentSessions])
  const projectListProjects = useMemo(
    () => projectListProjectsForAgents(
      visibleLiveAgents,
      mainPageAgentSessions,
      projectNames,
      openWorkspaceFiles,
      visibleAgents,
      projectWorkspaces,
      pinnedProjectWorkspaces,
      incompleteProjectAgentSummaries,
    ),
    [incompleteProjectAgentSummaries, mainPageAgentSessions, openWorkspaceFiles, pinnedProjectWorkspaces, projectNames, projectWorkspaces, visibleAgents, visibleLiveAgents]
  )
  const projectOpenFiles = useCallback((workspace: string) => (
    openWorkspaceFiles.filter(file => projectWorkspaceForOpenFile(file, visibleAgents) === workspace)
  ), [openWorkspaceFiles, visibleAgents])
  const projectAgentInventoryComplete = useCallback((project: ProjectGroup) => (
    agentInventoryComplete
    || !project.agentSummary
    || project.agentSummary.agentCount <= project.agents.length
  ), [agentInventoryComplete])
  const removeProjectDialogProject = removeProjectDialog
    ? projectListProjects.find(project => project.workspace === removeProjectDialog.workspace) ?? null
    : null
  const removeProjectDialogFiles = useMemo(() => (
    removeProjectDialog ? projectOpenFiles(removeProjectDialog.workspace) : []
  ), [projectOpenFiles, removeProjectDialog])
  const removeProjectDialogView = useMemo<RemoveProjectDialogView | null>(() => {
    if (!removeProjectDialog) return null
    return {
      name: removeProjectDialog.name,
      busy: removeProjectDialog.busy,
      agentNames: (removeProjectDialogProject?.agents ?? [])
        .filter(agent => !agent.isMain)
        .map(agentTitle),
      sessionNames: (removeProjectDialogProject?.agentSessions ?? [])
        .map(session => session.title || session.id),
      files: removeProjectDialogFiles.map(file => ({
        path: file.file.path,
        dirty: file.dirty,
      })),
    }
  }, [removeProjectDialog, removeProjectDialogFiles, removeProjectDialogProject])
  const projects = useMemo(() => limitProjectAgentSessions(
    projectListProjects,
    projectSessionLimits,
    false,
    agentListState.claimedAgentSessionKeys
  ), [agentListState.claimedAgentSessionKeys, projectListProjects, projectSessionLimits])
  const computerSectionAgentIds = existingComputerResourceAgentIds
  const sidebarResourceAgentIds = useMemo(() => new Set([
    ...browserResources.byAgentId.keys(),
    ...computerSectionAgentIds,
  ]), [browserResources.byAgentId, computerSectionAgentIds])
  const searchableProjects = useMemo(
    () => projectListProjectsForAgents(
      visibleLiveAgents,
      searchableAgentSessions,
      projectNames,
      openWorkspaceFiles,
      visibleAgents,
      projectWorkspaces,
      pinnedProjectWorkspaces,
    ),
    [openWorkspaceFiles, pinnedProjectWorkspaces, projectNames, projectWorkspaces, searchableAgentSessions, visibleAgents, visibleLiveAgents]
  )
  const normalizedSearch = searchQuery.trim().toLowerCase()
  const hasSearchQuery = normalizedSearch.length > 0
  const globalFileSearchProjects = useMemo(() => {
    if (!projectWorkspacesLoaded) return []
    const projectByWorkspace = new Map(projectListProjects.map(project => [project.workspace, project]))
    return projectWorkspaces
      .filter(workspace => Boolean(workspace) && workspace !== '/')
      .map(workspace => {
        const project = projectByWorkspace.get(workspace)
        return {
          id: project?.id ?? workspace,
          name: project?.name ?? basename(workspace),
          workspace,
        }
      })
  }, [projectListProjects, projectWorkspaces, projectWorkspacesLoaded])
  const globalFileSearch = useGlobalWorkspaceFileSearch({
    active: projectWorkspacesLoaded && (activeView === 'search' || searchOpen || retainedAgentSource === 'search') && hasSearchQuery,
    projects: globalFileSearchProjects,
    query: searchQuery,
  })
  const displayedProjects = useMemo(() => {
    const sourceProjects = (activeView === 'search' || searchOpen || retainedAgentSource === 'search') && hasSearchQuery ? searchableProjects : projects
    return displayedProjectsForSearch(
      sourceProjects,
      normalizedSearch,
      projectSessionLimits,
      searchedAgentSessionIds,
      searchedAgentIds
    )
  }, [activeView, retainedAgentSource, hasSearchQuery, normalizedSearch, projectSessionLimits, projects, searchableProjects, searchedAgentIds, searchedAgentSessionIds, searchOpen])
  const hasProjectListItems = projects.some(project => (
    Boolean(project.workspace)
  ))
  const searchResultProjects = useMemo(
    () => !hasSearchQuery || searchScope === 'files' ? [] : displayedProjects.map(project => ({
      ...project,
      agents: searchScope === 'sessions' ? [] : project.agents,
      agentSessions: searchScope === 'agents' ? [] : project.agentSessions,
    })).filter(project => project.agents.length > 0 || project.agentSessions.length > 0),
    [displayedProjects, hasSearchQuery, searchScope]
  )
  const visibleProjectListTargets = useMemo<SearchTarget[]>(
    () => visibleSearchTargetsForProjects(displayedProjects, collapsedProjectIds, normalizedSearch),
    [collapsedProjectIds, displayedProjects, normalizedSearch]
  )
  const visibleSearchTargets = useMemo<WorkspaceSearchTarget[]>(
    () => hasSearchQuery ? [
      ...(searchScope === 'all' || searchScope === 'files'
        ? globalFileSearch.matches.map(match => ({ kind: 'file' as const, match })) : []),
      ...visibleSearchTargetsForProjects(searchResultProjects, collapsedProjectIds, normalizedSearch),
    ] : [],
    [collapsedProjectIds, globalFileSearch.matches, hasSearchQuery, normalizedSearch, searchResultProjects, searchScope]
  )
  const searchCounts = useMemo(() => {
    const files = globalFileSearch.matches.length
    const agents = displayedProjects.reduce((count, project) => count + project.agents.length, 0)
    const sessions = displayedProjects.reduce((count, project) => count + project.agentSessions.length, 0)
    return { all: files + agents + sessions, files, agents, sessions }
  }, [displayedProjects, globalFileSearch.matches])
  const agentShortcutKeys = useMemo(() => {
    const shortcuts = new Map<string, string>()
    if (!keyboardShortcutsEnabled) return shortcuts

    keyMap.forEach((agentId, key) => {
      shortcuts.set(agentId, key)
    })
    return shortcuts
  }, [keyMap, keyboardShortcutsEnabled])
  const mountedAgentViewIds = useMemo(
    () => activeTerminalId
      ? touchAgentViewCache(retainedAgentViewIds, activeTerminalId)
      : retainedAgentViewIds,
    [activeTerminalId, retainedAgentViewIds]
  )
  const openAgents = useMemo(
    () => mountedAgentViewIds
      .map(id => activeAgents.find(agent => agent.id === id) ?? (hiddenMainAgent?.id === id ? hiddenMainAgent : null))
      .filter((agent): agent is Agent => Boolean(agent)),
    [activeAgents, hiddenMainAgent, mountedAgentViewIds]
  )
  const structuralActiveOpenAgent = useMemo(
    () => openAgents.find(agent => agent.id === activeTerminalId) ?? null,
    [activeTerminalId, openAgents]
  )
  const structuralActiveAgent = useMemo(
    () => activeAgents.find(agent => agent.id === activeTerminalId)
      ?? (hiddenMainAgent?.id === activeTerminalId ? hiddenMainAgent : null),
    [activeAgents, activeTerminalId, hiddenMainAgent]
  )
  const activeAgent = useAgentWithLiveRuntimeState(structuralActiveAgent)
  const distinctStructuralActiveOpenAgent = structuralActiveOpenAgent?.id === structuralActiveAgent?.id
    ? null
    : structuralActiveOpenAgent
  const distinctActiveOpenAgent = useAgentWithLiveRuntimeState(distinctStructuralActiveOpenAgent)
  const activeOpenAgent = distinctStructuralActiveOpenAgent ? distinctActiveOpenAgent : activeAgent
  const activeSidebarProjectId = activeAgent
    ? activeAgent.isMain
      ? MAIN_AGENT_PROJECT_ID
      : projectWorkspaceForAgent(activeAgent)
    : ''
  const mountedOpenAgents = useMemo(
    () => openAgents.map(agent => agent.id === activeOpenAgent?.id ? activeOpenAgent : agent),
    [activeOpenAgent, openAgents]
  )
  const activeProviderHomeId = activeAgent?.providerHomeId || 'default'
  const activeAcpRuntime = isAcpRuntime(activeAgent) ? activeAgent.runtimeBinding : null
  const activeAgentPermissionSwitching = Boolean(
    activeAgent && activeAgent.id === permissionSwitchingAgentId
  )
  const activeCodexTerminalProfileApplying = Boolean(
    activeAgent && codexTerminalProfileApplyingAgentIds.has(activeAgent.id)
  )
  const activeAgentContextWindow = activeAgent ? contextWindowByAgentId[activeAgent.id] ?? null : null
  const historyChat = activeView === 'history' && !readOnly ? previewedHistorySession : null
  const composerWorkspace = historyChat ? historyChat.session?.cwd || historyChat.workspace || '' : activeAgent?.cwd || ''
  const activeComposerKey = historyChat
    ? acpComposerStateKeyForSession(agentSessionId({ ...historyChat, id: historyChat.sessionId }))
    : activeAcpRuntime
      ? acpComposerStateKeyForAgent(activeAgent)
      : composerStateKeyForAgent(activeAgent)
  const activeAgentCapabilities = useMemo(
    () => capabilitiesForAgent(activeAgent),
    [activeAgent]
  )
  const activeComposerState = activeComposerKey
    ? composerByAgentKey[activeComposerKey]
      ?? (!historyChat && activeAgent
        ? (activeAcpRuntime
          ? acpComposerStateAliasKeysForAgent(activeAgent)
          : composerStateAliasKeysForAgent(activeAgent))
          .map(aliasKey => composerByAgentKey[aliasKey])
          .find(Boolean)
        : undefined)
      ?? DEFAULT_AGENT_COMPOSER_STATE
    : DEFAULT_AGENT_COMPOSER_STATE
  const draft = activeComposerState.draft
  const composerAttachments = activeComposerState.attachments
  const composerContextReferences = useMemo(() => activeComposerState.contextReferences || [], [activeComposerState.contextReferences])
  const composerMode = activeComposerState.mode
  const { plusMenuOpen, approvalMenuOpen, modelMenuOpen, modelPickerPane } = activeComposerState.ui
  const activeAgentTerminalState = useMemo(
    () => inferAgentTerminalState(activeAgent),
    [activeAgent]
  )
  const composerAgentKind = activeAgentCapabilities.kind
  const reportCodexModelCatalogError = useCallback((message: string) => {
    setCopyNotice({ id: Date.now(), kind: 'error', message })
  }, [])
  const composerProviderId = historyChat?.provider || providerIdForAgent(activeAgent, composerAgentKind)
  const {
    claudeSettings,
    discoveredSlashCommands,
    slashCatalogStatus,
    slashCatalogTargetKey,
    modelOptions: codexModelOptions,
  } = useComposerProviderCatalog({
    providerKind: composerProviderId,
    homeId: historyChat ? historyChat.providerHomeId || 'default' : activeProviderHomeId,
    workspace: composerWorkspace,
    slashCommandDiscovery: historyChat ? true : activeAgent?.providerCapabilities?.slashCommandDiscovery === true,
    modelCatalogOpen: modelMenuOpen,
    onModelCatalogError: reportCodexModelCatalogError,
  })
  const pendingCodexTerminalProfile = activeAgent
    ? pendingCodexTerminalProfiles.get(activeAgent.id) || null
    : null
  const composerProfileProvider: ComposerProfileProvider = isComposerProfileProvider(composerAgentKind)
    ? composerAgentKind
    : 'codex'
  const displayedComposerProfile = useMemo(() => resolveComposerProviderControlProfile({
    provider: composerProfileProvider,
    profiles: composerProviderProfiles,
    hasActiveAgent: Boolean(activeAgent && composerAgentKind === composerProfileProvider),
    launchPermissionMode: activeAgent?.launchPermissionMode,
    liveProfile: pendingCodexTerminalProfile || activeAgent?.codexTerminalProfile,
  }), [
    activeAgent,
    composerAgentKind,
    composerProfileProvider,
    composerProviderProfiles,
    pendingCodexTerminalProfile,
  ])
  const editableComposerProfile = useMemo(() => ({
    ...displayedComposerProfile,
    permissionMode: composerProviderProfiles[composerProfileProvider].permissionMode,
  }), [composerProfileProvider, composerProviderProfiles, displayedComposerProfile])
  const activeTerminalCanInterrupt = Boolean(
    activeAgent
    && activeAgent.status === 'running'
    && composerAgentKind === 'shell'
    && activeAgentTerminalState.terminalBusy
  )
  const composerSlashCommands = useMemo(
    () => mergeSlashCommands([
      ...slashCommandsForAgentKind(composerAgentKind),
      ...discoveredSlashCommands,
    ]),
    [composerAgentKind, discoveredSlashCommands]
  )
  const activePendingFollowUp = activeComposerState.pendingFollowUp
  const activeComposerSubmissions = activeComposerState.submissions

  useEffect(() => {
    if (agentOpeningBusy || !activeTerminalId || mainPaneMode !== 'terminal' || activeView !== 'projects') return
    recordWorkspaceNavigationAgent(activeTerminalId)
  }, [activeTerminalId, activeView, agentOpeningBusy, mainPaneMode, recordWorkspaceNavigationAgent])

  useEffect(() => {
    saveCodeWorkspaceViewState({ collapsedProjectIds: Array.from(collapsedProjectIds) })
  }, [collapsedProjectIds])

  useEffect(() => {
    saveCodeWorkspaceViewState({ pluginsNavigationState })
  }, [pluginsNavigationState])

  useEffect(() => {
    saveCodeWorkspaceViewState({ sidebarWidth })
  }, [sidebarWidth])

  useEffect(() => {
    const projectList = projectListRef.current
    if (!projectList) return
    const saveScrollPosition = () => {
      if (projectListScrollSaveFrameRef.current !== null) return
      projectListScrollSaveFrameRef.current = window.requestAnimationFrame(() => {
        projectListScrollSaveFrameRef.current = null
        saveCodeWorkspaceViewState({ projectListScrollTop: projectList.scrollTop })
      })
    }
    projectList.addEventListener('scroll', saveScrollPosition, { passive: true })
    return () => {
      projectList.removeEventListener('scroll', saveScrollPosition)
      if (projectListScrollSaveFrameRef.current !== null) {
        window.cancelAnimationFrame(projectListScrollSaveFrameRef.current)
        projectListScrollSaveFrameRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (projectListScrollRestoredRef.current || !agentInventoryComplete) return
    projectListScrollRestoredRef.current = true
    const scrollTop = initialWorkspaceViewState.projectListScrollTop
    if (scrollTop === undefined || initialWorkspaceViewState.surface) return
    window.requestAnimationFrame(() => {
      const projectList = projectListRef.current
      if (projectList) projectList.scrollTop = scrollTop
    })
  }, [agentInventoryComplete, initialWorkspaceViewState.projectListScrollTop, initialWorkspaceViewState.surface])

  useEffect(() => {
    if (
      !activeTerminalId
      || !activeSidebarProjectId
      || agentOpeningBusy
      || mainPaneMode !== 'terminal'
      || activeView !== 'projects'
    ) return

    setCollapsedProjectIds(previous => {
      if (!previous.has(activeSidebarProjectId)) return previous
      const next = new Set(previous)
      next.delete(activeSidebarProjectId)
      return next
    })
    setAgentRevealRequest({
      agentId: activeTerminalId,
      requestId: workspaceAgentRevealRequestRef.current += 1,
    })
  }, [activeSidebarProjectId, activeTerminalId, activeView, agentOpeningBusy, mainPaneMode])

  useEffect(() => {
    if (activeView === 'projects' && mainPaneMode === 'terminal') return
    setAgentRevealRequest(current => current === null ? current : null)
  }, [activeView, mainPaneMode])

  useEffect(() => {
    if (activeView !== 'plugins') return
    recordWorkspaceNavigationPlugin(pluginsNavigationState)
  }, [activeView, pluginsNavigationState, recordWorkspaceNavigationPlugin])

  useEffect(() => {
    const manuallyUnreadAgentId = manuallyUnreadActiveAgentIdRef.current
    if (!manuallyUnreadAgentId) return
    const visibleAgentId = activeView === 'projects' && mainPaneMode === 'terminal'
      ? activeTerminalId
      : null
    if (visibleAgentId !== manuallyUnreadAgentId) manuallyUnreadActiveAgentIdRef.current = null
  }, [activeTerminalId, activeView, mainPaneMode])

  useEffect(() => {
    // Guard on the file path instead of the record so the deps stay field-level: the open-file
    // record is rebuilt on every draft edit and would replay navigation entries per keystroke.
    if (!openWorkspaceFile?.file.path || mainPaneMode !== 'editor' || activeView !== 'projects') return
    recordWorkspaceNavigationFile({
      agentId: openWorkspaceFile.agentId,
      filePath: openWorkspaceFile.file.path,
      view: fileDiffEnabled && !openWorkspaceFile.file.preview ? 'diff' : 'editor',
      lineNumber: openWorkspaceFile.cursor?.lineNumber,
      column: openWorkspaceFile.cursor?.column,
      endColumn: openWorkspaceFile.cursor?.endColumn,
      sourceAgentId: openWorkspaceFile.sourceAgentId,
    })
  }, [
    activeView,
    mainPaneMode,
    openWorkspaceFile?.agentId,
    openWorkspaceFile?.cursor?.column,
    openWorkspaceFile?.cursor?.endColumn,
    openWorkspaceFile?.cursor?.lineNumber,
    openWorkspaceFile?.cursor?.requestId,
    fileDiffEnabled,
    openWorkspaceFile?.file.preview,
    openWorkspaceFile?.file.path,
    openWorkspaceFile?.sourceAgentId,
    recordWorkspaceNavigationFile,
  ])

  useEffect(() => {
    reconcileResources({
      browser: {
        loaded: !browserResources.collectionLoading,
        ids: browserResources.resources.map(resource => resource.id),
      },
      computer: {
        loaded: !computerResources.collectionLoading,
        ids: computerResources.resources.map(resource => resource.id),
      },
    })
  }, [
    browserResources.collectionLoading,
    browserResources.resources,
    computerResources.collectionLoading,
    computerResources.resources,
    reconcileResources,
  ])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (mainPaneMode === 'browser' && activeBrowserId) {
      url.searchParams.set('browser', activeBrowserId)
      url.searchParams.delete('computer')
      for (const key of ['agent', 'file', 'folder', 'path', 'view', 'line', 'column', 'endColumn']) {
        url.searchParams.delete(key)
      }
    } else if (mainPaneMode === 'computer' && activeComputerId) {
      url.searchParams.set('computer', activeComputerId)
      url.searchParams.delete('browser')
      for (const key of ['agent', 'file', 'folder', 'path', 'view', 'line', 'column', 'endColumn']) {
        url.searchParams.delete(key)
      }
    } else {
      url.searchParams.delete('browser')
      url.searchParams.delete('computer')
    }
    if (url.href !== window.location.href) replaceInteractionHistoryState(window.history.state, url)
  }, [activeBrowserId, activeComputerId, mainPaneMode])
  const updateActiveComposerState = useCallback((updater: (state: AgentComposerState) => AgentComposerState) => {
    if (!activeComposerKey) return
    updateComposerStateForKey(activeComposerKey, updater)
  }, [activeComposerKey, updateComposerStateForKey])
  const closeActiveComposerMenus = useCallback(() => {
    updateActiveComposerState(closeComposerMenusForState)
  }, [updateActiveComposerState])
  const focusAgentRowNow = useCallback((agentId: string) => {
    const rows = Array.from(workspaceRef.current?.querySelectorAll<HTMLElement>('[data-testid="code-agent-row"], [data-testid="code-project-agent-compact"], [data-testid="code-pinned-agent-compact"], [data-testid="code-agent-rail-item"]') ?? [])
    const row = rows.find(candidate => candidate.dataset.agentId === agentId)
    if (!row) return false

    row.focus({ preventScroll: true })
    return document.activeElement === row
  }, [])
  const focusAgentRow = useCallback((agentId: string) => {
    scheduleUserCancelableFocusRetries(() => {
      focusAgentRowNow(agentId)
    }, { delays: [80, 180] })
  }, [focusAgentRowNow])
  const focusAgentSessionRow = useCallback((provider: string, sessionHandle: string) => {
    window.requestAnimationFrame(() => {
      const rows = Array.from(workspaceRef.current?.querySelectorAll<HTMLButtonElement>('[data-testid="code-active-session-row"]') ?? [])
      rows.find(row => row.dataset.provider === provider && row.dataset.sessionId === sessionHandle)?.focus({ preventScroll: true })
    })
  }, [])
  const focusProjectTitle = useCallback((projectId: string) => {
    scheduleUserCancelableFocusRetries(() => {
      const titles = Array.from(workspaceRef.current?.querySelectorAll<HTMLButtonElement>('[data-testid="code-project-title"]') ?? [])
      const title = titles.find(candidate => candidate.dataset.projectId === projectId)
      if (!title) return
      title.focus({ preventScroll: true })
    }, { runNow: false, animationFrame: false, delays: [80, 180, 360] })
  }, [])
  const canCreateAgentBrowser = browserResources.capability?.available === true
  const canCreateAgentDesktop = useCallback((agent: Agent) => Boolean(
    computerResources.capability?.enabled === true
    && computerResources.capability.available === true
    && !computerResources.byAgentId.has(agent.id)
  ), [
    computerResources.byAgentId,
    computerResources.capability?.available,
    computerResources.capability?.enabled,
  ])
  const {
    contextMenu, agentMenu, projectMenu, agentSessionMenu, optionsMenu,
    contextMenuRef, closeContextMenu, closeContextMenuAndRestoreFocus,
    handleContextMenuKeyDown, handleContextMenuNavigation,
    openAgentMenu: openAgentContextMenu,
    openAgentSessionMenu: openAgentSessionContextMenu,
    openOptionsContextMenu,
    openProjectMenu: openProjectContextMenu,
  } = useWorkspaceContextMenu({
    agents: activeAgents,
    projects: projectListProjects,
    canCreateAgentBrowser,
    canCreateAgentDesktop,
    focusAgent: focusAgentRow,
    focusAgentSession: focusAgentSessionRow,
    focusProject: focusProjectTitle,
  })
  useEffect(() => {
    if (!notificationRevealRequest) return
    cancelGlobalFileOpen()
    closeContextMenu()
    setSearchOpen(false)
    setSearchQuery('')
    setSettingsPanelOpen(false)
    clearMobileShareLink()
    setRenameDialog(null)
    setArchiveExitDialog(null)
    setRemoveProjectDialog(null)
    setDeleteWorktreeDialog(null)
    setMainPaneMode('terminal')
    if (isMobileNavigationViewport()) autoCollapseSidebar()
    onWorkspaceViewChange('projects')
  }, [
    autoCollapseSidebar,
    cancelGlobalFileOpen,
    clearMobileShareLink,
    closeContextMenu,
    notificationRevealRequest,
    onWorkspaceViewChange,
    setMainPaneMode,
  ])
  const structuralContextMenuAgent = useMemo(
    () => activeAgents.find(agent => agent.id === (agentMenu?.agentId ?? optionsMenu?.agentId)) ?? null,
    [activeAgents, agentMenu?.agentId, optionsMenu?.agentId]
  )
  const contextMenuAgent = useAgentWithLiveRuntimeState(structuralContextMenuAgent)
  const contextMenuProject = useMemo(
    () => {
      const project = projectListProjects.find(candidate => candidate.id === projectMenu?.projectId)
      const protectedAgentIds = new Set(projectMenu?.protectedAgentIds ?? [])
      return project
        ? {
            ...project,
            agents: project.agents.map(agent => {
              const liveAgent = agentWithCurrentLiveState(agent)
              return protectedAgentIds.has(agent.id) && !liveAgent.pinned
                ? { ...liveAgent, pinned: true }
                : liveAgent
            }),
          }
        : null
    },
    [projectListProjects, projectMenu?.projectId, projectMenu?.protectedAgentIds]
  )
  const contextMenuAgentSession = useMemo(
    () => displayedProjects.flatMap(project => project.agentSessions).find(session => (
      session.provider === agentSessionMenu?.provider && agentSessionId(session) === agentSessionMenu?.sessionId
    )) ?? null,
    [agentSessionMenu?.provider, agentSessionMenu?.sessionId, displayedProjects]
  )
  const selectedSearchTarget = searchOpen && activeView === 'search' ? visibleSearchTargets[searchSelectionIndex] ?? null : null
  const selectedSearchAgentId = selectedSearchTarget?.kind === 'agent' ? selectedSearchTarget.id : null
  const selectedSearchSessionHandle = selectedSearchTarget?.kind === 'agent-session'
    ? agentSessionId(selectedSearchTarget)
    : null
  const selectedSearchFileKey = selectedSearchTarget?.kind === 'file'
    ? selectedSearchTarget.match.key
    : null
  const activeProjectWorkspace = activeAgent ? projectWorkspaceForAgent(activeAgent) : undefined
  const projectFileSearchId = useMemo(() => {
    if (openWorkspaceFile && !isGlobalWorkspaceFilesAgentId(openWorkspaceFile.agentId)) {
      return openWorkspaceFile.agentId
    }
    if (activeAgent && !activeAgent.isMain) {
      return projectFilesWorkspaceId(projectWorkspaceForAgent(activeAgent))
    }
    if (activeProjectWorkspace) return projectFilesWorkspaceId(activeProjectWorkspace)
    if (lastProjectWorkspace) return projectFilesWorkspaceId(lastProjectWorkspace)
    const firstProjectAgent = activeAgents.find(agent => !agent.isMain)
    return firstProjectAgent ? projectFilesWorkspaceId(projectWorkspaceForAgent(firstProjectAgent)) : null
  }, [activeAgent, activeAgents, activeProjectWorkspace, lastProjectWorkspace, openWorkspaceFile])
  const projectFileSearchIdForShortcutTarget = useCallback((target: EventTarget | null) => {
    if (!(target instanceof Element)) return null
    const rowAgentId = target.closest<HTMLElement>('[data-testid="code-agent-row"][data-agent-id], [data-testid="code-project-agent-compact"][data-agent-id], [data-testid="code-pinned-agent-compact"][data-agent-id], [data-testid="code-agent-rail-item"][data-agent-id]')?.dataset.agentId
    if (rowAgentId) {
      const rowAgent = activeAgents.find(agent => agent.id === rowAgentId && !agent.isMain)
      if (rowAgent) return projectFilesWorkspaceId(projectWorkspaceForAgent(rowAgent))
    }

    const projectGroup = target.closest<HTMLElement>('[data-testid="code-project-group"]')
    const projectId = projectGroup
      ?.querySelector<HTMLElement>('[data-testid="code-project-title"][data-project-id]')
      ?.dataset.projectId
    if (!projectId || projectId === MAIN_AGENT_PROJECT_ID) return null
    return projectFilesWorkspaceId(projectId)
  }, [activeAgents])
  function newDefaultChatFor(agent?: Agent | null) {
    if (readOnly || !agent || agent.isMain || !agent.providerHomeId || agent.providerHomeId === 'default'
      || providerIdForAgent(agent) !== 'codex') return undefined
    return () => onNewAgent(projectWorkspaceForAgent(agent), 'codex', null, {
      initialHomeId: 'default', initialRuntimeMode: 'chat',
    })
  }
  const agentCreationWorkspace = activeAgent?.isMain
    ? lastProjectWorkspace ?? projects[0]?.workspace
    : activeProjectWorkspace ?? lastProjectWorkspace ?? projects[0]?.workspace
  const showFileEditor = mainPaneMode === 'editor' && Boolean(openWorkspaceFile)
  useEffect(() => {
    if (readOnly) return
    let timer: number | null = null
    const scheduleDwell = () => {
      if (timer !== null || document.visibilityState !== 'visible') return
      timer = window.setTimeout(() => {
        timer = null
        if (document.visibilityState !== 'visible') return
        const surface = detectCodeTelemetrySurface()
        reportClientTelemetry({ kind: 'client_connected', surface })
        reportClientTelemetry({ kind: 'workspace_nav', surface })
      }, 10_000)
    }
    const cancelDwell = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') scheduleDwell()
      else cancelDwell()
    }
    scheduleDwell()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelDwell()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [readOnly])
  useEffect(() => {
    if (readOnly) return
    if (activeView === 'history') {
      reportClientTelemetry({
        kind: 'feature_used',
        feature: 'session_history',
        surface: detectCodeTelemetrySurface(),
      })
    }
  }, [activeView, readOnly])
  useEffect(() => {
    if (readOnly || !showFileEditor) return
    reportClientTelemetry({
      kind: 'feature_used',
      feature: 'files_viewer',
      surface: detectCodeTelemetrySurface(),
    })
  }, [readOnly, showFileEditor])
  const sidebarPane = visibleNavigationPane(activeView, mainPaneMode, agentOpeningBusy)
  const sidebarActiveWorkspaceFile = sidebarPane === 'editor' ? openWorkspaceFile : null
  const requestedResourceAgentId = mainPaneMode === 'browser' && activeBrowserResource
    ? activeBrowserResource.ownerAgentId
    : mainPaneMode === 'computer' && activeComputerResource
      ? activeComputerResource.ownerAgentId
      : showFileEditor && openWorkspaceFile
        ? openWorkspaceFile.sourceAgentId
        : null
  const resourceAgentId = requestedResourceAgentId
    && activeAgents.some(agent => agent.id === requestedResourceAgentId)
    ? requestedResourceAgentId
    : null
  const shareTarget = useMemo<WorkspaceShareTarget | null>(() => {
    if (activeView === 'kanban') return { kind: 'kanban', query: currentKanbanReaderQuery() }
    const historyProvider = previewedHistorySession?.provider
    const historySessionId = previewedHistorySession?.sessionId
    const historyHomeId = previewedHistorySession?.providerHomeId
    if (activeView === 'history' && historyProvider && historySessionId) {
      return {
        kind: 'session',
        provider: historyProvider,
        sessionId: historySessionId,
        ...(historyHomeId && historyHomeId !== 'default'
          ? { providerHomeId: historyHomeId }
          : {}),
      }
    }
    // Field-level guard keeps the deps below field-level; the record identity changes on every edit.
    if (showFileEditor && openWorkspaceFile?.file.path) {
      const workspaceRoot = openWorkspaceFile.workspaceRoot
        ?? activeAgents.find(agent => agent.id === openWorkspaceFile.agentId)?.projectWorkspace
        ?? activeAgents.find(agent => agent.id === openWorkspaceFile.agentId)?.cwd
        ?? ''
      return {
        kind: 'file',
        agentId: openWorkspaceFile.agentId,
        filePath: openWorkspaceFile.file.path,
        ...(workspaceRoot ? { absolutePath: workspaceShareAbsolutePath(workspaceRoot, openWorkspaceFile.file.path) } : {}),
        ...(workspaceRoot ? { projectLabel: workspaceShareProjectLabel(workspaceRoot) } : {}),
        view: fileDiffEnabled && !openWorkspaceFile.file.preview ? 'diff' : 'editor',
        lineNumber: openWorkspaceFile.cursor?.lineNumber,
        column: openWorkspaceFile.cursor?.column,
        endColumn: openWorkspaceFile.cursor?.endColumn,
      }
    }
    if (activeTerminalId && workspaceNavigationAgentIds.has(activeTerminalId)) {
      const agent = activeAgents.find(candidate => candidate.id === activeTerminalId)
      return {
        kind: 'agent',
        agentId: activeTerminalId,
        readingSurface: isStructuredRuntime(agent) ? 'chat' : 'terminal',
      }
    }
    return null
  }, [
    activeView,
    activeTerminalId,
    previewedHistorySession?.provider,
    previewedHistorySession?.providerHomeId,
    previewedHistorySession?.sessionId,
    openWorkspaceFile?.agentId,
    openWorkspaceFile?.cursor?.column,
    openWorkspaceFile?.cursor?.endColumn,
    openWorkspaceFile?.cursor?.lineNumber,
    fileDiffEnabled,
    openWorkspaceFile?.file.preview,
    openWorkspaceFile?.file.path,
    openWorkspaceFile?.workspaceRoot,
    showFileEditor,
    activeAgents,
    workspaceNavigationAgentIds,
  ])
  const composerControlState = useMemo(() => buildComposerControlState({
    agentKind: composerAgentKind,
    profile: displayedComposerProfile,
    codexModelOptions,
    claudeSettings,
  }), [
    claudeSettings,
    codexModelOptions,
    displayedComposerProfile,
    composerAgentKind,
  ])
  const {
    agentModelOptions: activeAgentModelOptions,
    agentModel: activeAgentModel,
    agentReasoningEffort: activeAgentReasoningEffort,
    agentServiceTier: activeAgentServiceTier,
    agentModelPreset: activeAgentModelPreset,
    currentReasoningOptions,
    currentServiceTierOptions,
    currentPermissionMode,
    currentPermissionLabel,
    currentPermissionColor,
    currentModelLabel,
    currentReasoningLabel,
    currentSpeedLabel,
    permissionModeOptions,
  } = composerControlState
  const browserHost = mobileServerLabel()
  const mobileSession = activeView === 'history' ? previewedHistorySession : null
  const mobileHeaderTitle = agentOpeningBusy ? agentOpening.state?.target.title || copy.codex : searchOpen || activeView === 'search'
    ? copy.search
    : activeView === 'history'
      ? mobileSession?.title || mobileSession?.session?.providerName || mobileSession?.provider || copy.history
      : activeView === 'kanban' ? copy.kanban
      : activeView === 'plugins'
        ? copy.plugins
      : mainPaneMode === 'computer' && activeComputerResource
        ? activeComputerResource.name
      : mainPaneMode === 'browser' && activeBrowserResource
        ? activeBrowserResource.name
        : showFileEditor && openWorkspaceFile
          ? basename(openWorkspaceFile.file.path)
          : activeAgent ? agentRowTitle(activeAgent) : copy.codex
  const mobileHeaderWorkspace = activeAgent?.isMain
    ? 'farming'
    : mobileWorkspaceLabel(activeAgent ? projectWorkspaceForAgent(activeAgent) : undefined)
  const mobileHeaderSubtitle = mobileSession ? mobileWorkspaceLabel(mobileSession.workspace) : activeAgent
    ? `${mobileHeaderWorkspace} · ${browserHost}`
    : browserHost
  const mobileBackAgentId = showFileEditor && openWorkspaceFile
    ? openWorkspaceFile.sourceAgentId
    : null
  const showMobileBackButton = Boolean(mobileBackAgentId)
  const autoSizeComposerTextarea = useCallback(() => {
    const textarea = composerTextareaRef.current
    if (!(textarea instanceof HTMLTextAreaElement)) return

    textarea.style.height = 'auto'
    const nextHeight = Math.min(textarea.scrollHeight, 132)
    textarea.style.height = `${nextHeight}px`
    textarea.style.overflowY = textarea.scrollHeight > 132 ? 'auto' : 'hidden'
  }, [])
  const focusComposerTextarea = useCallback(() => {
    let composerOwnedFocus = false
    const focus = () => {
      if (document.querySelector('.code-composer-menu')) return
      const input = composerTextareaRef.current
        ?? document.querySelector<HTMLElement>('[data-testid="code-composer-input"]')
      if (
        composerOwnedFocus
        && document.activeElement instanceof HTMLElement
        && document.activeElement !== document.body
        && document.activeElement !== input
      ) {
        return
      }
      input?.focus({ preventScroll: true })
      if (
        input
        && document.activeElement instanceof Node
        && input.contains(document.activeElement)
      ) composerOwnedFocus = true
    }
    scheduleFocusRetries(focus, { delays: [60] })
  }, [])
  const consumedComposerFocusNonceRef = useRef(0)
  useEffect(() => {
    if (!terminalFocusRequest) return
    if (terminalFocusRequest.nonce === consumedComposerFocusNonceRef.current) return
    if (isTouchInputViewport()) return
    if (terminalFocusRequest.agentId !== activeTerminalId || !activeAcpRuntime) return
    consumedComposerFocusNonceRef.current = terminalFocusRequest.nonce
    focusComposerTextarea()
  }, [activeAcpRuntime, activeTerminalId, focusComposerTextarea, terminalFocusRequest])
  const launchSettingsWriteRevisionRef = useRef(0)
  const instanceNameWriteRevisionRef = useRef(0)
  const launchSettingsPendingWritesRef = useRef(0)
  const instanceNamePendingWritesRef = useRef(0)
  const applyLaunchSettings = useCallback((settings: GlobalSettings) => {
    setComposerProviderProfiles(normalizeLaunchProfiles(settings))
  }, [])
  const loadGlobalSettings = useCallback(() => {
    let cancelled = false
    const homesRequest = launchHomesRequestFenceRef.current.begin()
    const launchRevision = launchSettingsWriteRevisionRef.current
    const instanceRevision = instanceNameWriteRevisionRef.current
    const membershipGuard = captureMainPageSessionKeysInitialGuard()
    const projectNamesGuard = captureProjectNamesInitialGuard()
    fetch(appPath('/api/settings'))
      .then(response => response.json())
      .then((data: { settings?: GlobalSettings }) => {
        if (cancelled) return
        const settings = data.settings ?? {}
        if (homesRequest.isCurrent()) setLaunchHomes(settings.agentHomes)
        receiveInitialMainPageSessionKeys(settings.mainPageSessionKeys ?? [], membershipGuard)
        receiveInitialProjectNames(settings.projectNames, projectNamesGuard)
        if (instanceNameWriteRevisionRef.current === instanceRevision && instanceNamePendingWritesRef.current === 0 && typeof settings.instanceName === 'string' && settings.instanceName.trim()) {
          setInstanceName(settings.instanceName)
        }
        if (launchSettingsWriteRevisionRef.current === launchRevision && launchSettingsPendingWritesRef.current === 0) applyLaunchSettings(settings)
      })
      .catch(() => undefined)

    return () => {
      cancelled = true
    }
  }, [applyLaunchSettings, captureMainPageSessionKeysInitialGuard, captureProjectNamesInitialGuard, receiveInitialMainPageSessionKeys, receiveInitialProjectNames])
  const renameInstance = useCallback(async (name: string) => {
    instanceNameWriteRevisionRef.current += 1
    instanceNamePendingWritesRef.current += 1
    try {
      const response = await fetch(appPath('/api/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instanceName: name }),
      })
      if (!response.ok) return false
      const data = await response.json() as { settings?: GlobalSettings }
      const nextName = data.settings?.instanceName
      if (!nextName) return false
      setInstanceName(nextName)
      return true
    } catch {
      return false
    } finally {
      instanceNamePendingWritesRef.current -= 1
      instanceNameWriteRevisionRef.current += 1
    }
  }, [])
  const searchHistoryAgentSessions = useCallback(async (query: string, signal: AbortSignal, project = '') => {
    const sessions = await fetchSearchedAgentSessions(query, signal, project)
    const decoratedSessions = applySessionDisplayOverrides(sessions, agentSessionPinnedOverrides, {})
    return historyAgentSessionsForSessions(
      decoratedSessions,
      mainPageSessionKeys,
      agentListState.claimedAgentSessionKeys
    )
  }, [agentListState.claimedAgentSessionKeys, agentSessionPinnedOverrides, fetchSearchedAgentSessions, mainPageSessionKeys])
  const chooseAttachmentFile = useCallback(() => {
    if (!activeComposerKey) return
    updateActiveComposerState(state => ({
      ...state,
      ui: { ...state.ui, plusMenuOpen: false },
    }))
    attachmentInputRef.current?.click()
  }, [activeComposerKey, updateActiveComposerState])

  const addMediaAttachment = useCallback((composerKey: string, file: File) => {
    const owner = agents.find(agent => isAcpRuntime(agent) && acpComposerStateKeyForAgent(agent) === composerKey)
    intakeComposerFile(file, update => updateComposerStateForKey(composerKey, update),
      update => updateExistingComposerStateForKey(composerKey, update),
      owner?.runtimeBinding.kind === 'acp' && owner.runtimeBinding.supportsBinaryPromptResources === true)
  }, [agents, updateComposerStateForKey, updateExistingComposerStateForKey])

  const appendAttachmentFiles = useCallback(async (files: File[]) => {
    if (!activeComposerKey) return
    if (files.length + activeComposerState.attachments.length + (activeComposerState.contextReferences?.length || 0) > 64) {
      setCopyNotice({ id: Date.now(), kind: 'error', message: 'Too many attachments. Keep each message within 64 items.' })
      return
    }
    files.forEach(file => addMediaAttachment(activeComposerKey, file))
    focusComposerTextarea()
  }, [activeComposerKey, activeComposerState.attachments.length, activeComposerState.contextReferences?.length, addMediaAttachment, focusComposerTextarea])

  const removeComposerAttachment = useCallback((attachmentId: string) => {
    cancelComposerIntake(attachmentId)
    updateActiveComposerState(state => {
      const attachment = state.attachments.find(item => item.id === attachmentId)
      if (attachment) revokeComposerAttachmentPreview(attachment)
      return {
        ...state,
        attachments: state.attachments.filter(item => item.id !== attachmentId),
      }
    })
    focusComposerTextarea()
  }, [focusComposerTextarea, updateActiveComposerState])

  const addComposerContextReference = useCallback((reference: Omit<ComposerContextReference, 'id'>) => {
    if (!activeComposerKey) return
    if (reference.kind !== 'skill' && (
      !composerWorkspace || reference.workspace !== composerWorkspace
      || reference.rootId !== projectFilesWorkspaceId(composerWorkspace)
    )) return
    const item = { ...reference, id: composerContextReferenceId(reference) }
    updateComposerStateForKey(activeComposerKey, state => state.contextReferences?.some(existing => existing.id === item.id)
      ? state
      : { ...state, contextReferences: [...(state.contextReferences || []), item] })
  }, [composerWorkspace, activeComposerKey, updateComposerStateForKey])

  const removeComposerContextReference = useCallback((referenceId: string) => {
    cancelComposerIntake(referenceId)
    updateActiveComposerState(state => ({
      ...state,
      contextReferences: (state.contextReferences || []).filter(reference => reference.id !== referenceId),
    }))
    focusComposerTextarea()
  }, [focusComposerTextarea, updateActiveComposerState])

  const restoreComposerPastedText = useCallback((referenceId: string) => {
    updateActiveComposerState(state => restorePastedText(state, referenceId))
    focusComposerTextarea()
  }, [focusComposerTextarea, updateActiveComposerState])

  const pasteTextAsReference = useCallback((text: string, textarea: ComposerInputElement, html?: string) => {
    if (!activeComposerKey || textarea.dataset.plainPaste === 'true') return false
    let prepared
    try {
      // The objective itself must remain editable, including long pastes.
      prepared = prepareComposerPaste(text, html, composerMode !== 'goal' || activeAgent?.runtimeBinding.kind !== 'acp')
    }
    catch (error) {
      setCopyNotice({ id: Date.now(), kind: 'error', message: error instanceof Error ? error.message : String(error) })
      return true
    }
    if (!prepared?.reference) return false
    const reference = prepared.reference
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    updateComposerStateForKey(activeComposerKey, state => attachPastedText(state, reference, start, end))
    window.requestAnimationFrame(() => {
      if (textarea.isConnected) textarea.setSelectionRange(start, start)
    })
    return true
  }, [activeAgent?.runtimeBinding.kind, activeComposerKey, composerMode, updateComposerStateForKey])

  const handleAttachmentFiles = useCallback((event: ReactChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    void appendAttachmentFiles(files)
  }, [appendAttachmentFiles])

  const pasteEventSequenceRef = useRef(0)
  const insertRecentClipboardWrite = useCallback((textarea: ComposerInputElement) => {
    const fallbackText = readRecentClipboardWrite()
    if (!activeComposerKey || !fallbackText) return
    if (pasteTextAsReference(fallbackText, textarea)) return

    const selectionStart = textarea.selectionStart ?? textarea.value.length
    const selectionEnd = textarea.selectionEnd ?? selectionStart
    const nextDraft = `${textarea.value.slice(0, selectionStart)}${fallbackText}${textarea.value.slice(selectionEnd)}`
    const nextCursor = selectionStart + fallbackText.length
    updateComposerStateForKey(activeComposerKey, state => ({ ...state, draft: nextDraft }))
    window.requestAnimationFrame(() => {
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(nextCursor, nextCursor)
    })
  }, [activeComposerKey, pasteTextAsReference, updateComposerStateForKey])

  const handlePasteAttachment = useCallback((event: ReactClipboardEvent<HTMLElement>) => {
    pasteEventSequenceRef.current += 1
    if (event.defaultPrevented) return
    const files = clipboardAttachmentFiles(event.clipboardData)
    const text = event.clipboardData.getData('text/plain') || event.clipboardData.getData('text/uri-list').split('\n').filter(line => !line.startsWith('#')).join('\n')
    if (event.currentTarget.dataset.composerRichInput === 'true') {
      if (files.length) { void appendAttachmentFiles(files); if (!text && !event.clipboardData.getData('text/html')) event.preventDefault(); return }
      if (event.clipboardData.getData('text/html') || event.clipboardData.getData('vscode-editor-data')) return
    }
    if (files.length > 0) {
      event.preventDefault()
      void appendAttachmentFiles(files)
      if (text && isComposerInputElement(event.currentTarget)) {
        const textarea = event.currentTarget
        if (!pasteTextAsReference(text, textarea, event.clipboardData.getData('text/html'))) {
          const start = textarea.selectionStart; const end = textarea.selectionEnd
          updateActiveComposerState(state => ({ ...state, draft: state.draft.slice(0, start) + text + state.draft.slice(end) }))
        }
      }
      return
    }
    if (text) {
      if (isComposerInputElement(event.currentTarget) && pasteTextAsReference(text, event.currentTarget, event.clipboardData.getData('text/html'))) event.preventDefault()
      return
    }
    const textarea = event.currentTarget
    if (!(isComposerInputElement(textarea)) || !readRecentClipboardWrite()) return

    event.preventDefault()
    insertRecentClipboardWrite(textarea)
  }, [appendAttachmentFiles, insertRecentClipboardWrite, pasteTextAsReference, updateActiveComposerState])

  const handlePasteShortcutFallback = useCallback((textarea: ComposerInputElement) => {
    const pasteEventSequence = pasteEventSequenceRef.current
    window.setTimeout(() => {
      if (pasteEventSequenceRef.current !== pasteEventSequence) return
      insertRecentClipboardWrite(textarea)
    }, 0)
  }, [insertRecentClipboardWrite])

  useEffect(() => {
    const input = attachmentInputRef.current
    if (!input) return

    input.addEventListener('cancel', focusComposerTextarea)
    return () => input.removeEventListener('cancel', focusComposerTextarea)
  }, [focusComposerTextarea])

  useEffect(() => {
    composerAttachmentsRef.current = Object.values(composerByAgentKey).flatMap(state => state.attachments)
  }, [composerByAgentKey])

  useEffect(() => () => {
    composerAttachmentsRef.current.forEach(revokeComposerAttachmentPreview)
  }, [])

  const activateComposerMode = useCallback((mode: Exclude<ComposerMode, 'default'>) => {
    updateActiveComposerState(state => ({
      ...state,
      mode,
      ui: { ...state.ui, plusMenuOpen: false },
    }))
    focusComposerTextarea()
  }, [focusComposerTextarea, updateActiveComposerState])

  const activeAgentsRef = useRef(activeAgents)
  activeAgentsRef.current = activeAgents
  const onUpdateAgentFlagsRef = useRef(onUpdateAgentFlags)
  onUpdateAgentFlagsRef.current = onUpdateAgentFlags
  const markAgentReadIfNeeded = useCallback((
    agentId: string,
    force = false,
    readCut: TerminalReadCut | null = null,
  ) => {
    const structuralAgent = activeAgentsRef.current.find(candidate => candidate.id === agentId)
    if (!structuralAgent) return
    const agent = agentWithCurrentLiveState(structuralAgent)
    const attentionSeq = Number.isFinite(agent.attentionSeq) ? Math.max(0, Number(agent.attentionSeq)) : 0
    const readAttentionSeq = Number.isFinite(agent.readAttentionSeq) ? Math.max(0, Number(agent.readAttentionSeq)) : 0
    const readOutputSeq = Number.isFinite(agent.readOutputSeq) ? Math.max(0, Number(agent.readOutputSeq)) : null
    const readCutAdvanced = Boolean(readCut && (
      agent.readOutputEpoch !== readCut.runtimeEpoch
      || readOutputSeq === null
      || readCut.outputSeq > readOutputSeq
    ))
    if (!force && attentionSeq <= readAttentionSeq && !agent.unread && !readCutAdvanced) return
    // The metadata owner captures this observed attention cut at admission;
    // activity arriving while the request is pending remains unread.
    onUpdateAgentFlagsRef.current(agentId, {
      unread: false,
      ...(readCut
        ? {
          readOutputEpoch: readCut.runtimeEpoch,
          readOutputSeq: readCut.outputSeq,
        }
        : {}),
    })
  }, [])

  const markAgentReadLatest = useCallback((agentId: string, readCut: TerminalReadCut | null = null) => {
    if (manuallyUnreadActiveAgentIdRef.current === agentId) return
    markAgentReadIfNeeded(agentId, false, readCut)
  }, [markAgentReadIfNeeded])

  const handleDraftChange = useCallback((value: string, document?: ComposerDocument) => {
    updateActiveComposerState(state => ({
      ...state,
      draft: value,
      ...(document ? { draftDocument: document } : {}),
      history: { ...state.history, cursor: null },
    }))
  }, [updateActiveComposerState])

  const navigateActiveComposerHistory = useCallback((
    direction: ComposerHistoryDirection,
    input: ComposerHistoryNavigationInput
  ) => {
    if (!activeComposerKey) return null
    if (!canUseComposerHistoryNavigation(input)) return null

    const result = navigateComposerHistory(activeComposerState.history, direction, input.value, { draftDocument: activeComposerState.draftDocument, attachments: activeComposerState.attachments, contextReferences: activeComposerState.contextReferences || [] })
    if (!result.changed) return null

    updateComposerStateForKey(activeComposerKey, state => ({
      ...state,
      draft: result.value,
      ...result.snapshot,
      history: result.history,
    }))
    return result.value
  }, [activeComposerKey, activeComposerState, updateComposerStateForKey])

  const applyCodexTerminalProfile = useCallback(async (
    agent: Agent,
    model: string,
    effort: string,
    serviceTier: string,
  ) => {
    if (!hasTerminalProfileControl(agent)) return true
    if (codexTerminalProfileRequestAgentIdsRef.current.has(agent.id)) return false
    codexTerminalProfileRequestAgentIdsRef.current.add(agent.id)
    const pendingProfile: CodexTerminalProfile = {
      model,
      reasoningEffort: effort,
      serviceTier,
      source: 'pending-terminal-command',
    }
    setPendingCodexTerminalProfiles(current => {
      const next = new Map(current)
      next.set(agent.id, pendingProfile)
      return next
    })
    setCodexTerminalProfileApplyingAgentIds(current => new Set(current).add(agent.id))
    setCopyNotice({ id: Date.now(), kind: 'success', message: copy.terminalProfileApplying })
    const requestController = new AbortController()
    const requestTimeout = window.setTimeout(() => {
      requestController.abort(new DOMException(
        'Timed out applying the Codex Terminal profile',
        'TimeoutError',
      ))
    }, CODEX_TERMINAL_PROFILE_REQUEST_TIMEOUT_MS)
    try {
      const response = await fetch(appPath(`/api/agents/${encodeURIComponent(agent.id)}/codex-terminal-profile`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: requestController.signal,
        body: JSON.stringify({
          model,
          effort,
          serviceTier,
        }),
      })
      const data = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(data.error || `Failed to update Codex Terminal (${response.status})`)
      setCopyNotice({ id: Date.now(), kind: 'success', message: copy.terminalProfileApplied })
      return true
    } catch (error) {
      setPendingCodexTerminalProfiles(current => {
        const next = new Map(current)
        next.delete(agent.id)
        return next
      })
      const message = error instanceof Error ? error.message : 'Failed to update Codex Terminal'
      setCopyNotice({ id: Date.now(), kind: 'error', message: copy.terminalProfileFailed(message) })
      return false
    } finally {
      window.clearTimeout(requestTimeout)
      codexTerminalProfileRequestAgentIdsRef.current.delete(agent.id)
      setCodexTerminalProfileApplyingAgentIds(current => {
        const next = new Set(current)
        next.delete(agent.id)
        return next
      })
    }
  }, [copy])

  useEffect(() => {
    // Read the profile field by field so a rebuilt agent record does not re-run this effect.
    const agentId = activeAgent?.id
    const liveModel = activeAgent?.codexTerminalProfile?.model
    const liveReasoningEffort = activeAgent?.codexTerminalProfile?.reasoningEffort
    const liveServiceTier = activeAgent?.codexTerminalProfile?.serviceTier
    if (!agentId || !liveModel) return
    setPendingCodexTerminalProfiles(current => {
      const pending = current.get(agentId)
      if (
        !pending
        || liveModel !== pending.model
        || liveReasoningEffort !== pending.reasoningEffort
        || liveServiceTier !== pending.serviceTier
      ) return current
      const next = new Map(current)
      next.delete(agentId)
      return next
    })
  }, [
    activeAgent?.id,
    activeAgent?.codexTerminalProfile?.model,
    activeAgent?.codexTerminalProfile?.reasoningEffort,
    activeAgent?.codexTerminalProfile?.serviceTier,
  ])

  const [relatedSession, setRelatedSession] = useState<RelatedSessionTarget | null>(null)
  useEffect(() => {
    if (!relatedSession?.subagentSessionKey) return
    if (agents.some(agent => agent.providerSessionKey === relatedSession.subagentSessionKey && agent.archived)) {
      setRelatedSession(null)
    }
  }, [agents, relatedSession])
  const openSubagentParent = useCallback((id: string) => openAgentTargetRef.current(id, { focusTerminal: false }), [])
  const openSubagent = useSubagentOpening({ agents, title: copy.subagent, setTarget: setRelatedSession,
    openParent: openSubagentParent, updateDraft: updateComposerStateForKey, moveDraft: moveComposerState })
  const quoteSelectionForAgent = useCallback((agentId: string, text: string, context?: Omit<ComposerContextReference, 'id'>) => {
    const agent = agents.find(candidate => candidate.id === agentId)
    const composerKey = isAcpRuntime(agent) ? acpComposerStateKeyForAgent(agent) : composerStateKeyForAgent(agent)
    const quote = quotedSelectionReference(text, copy.quoteContextLabel)
    if (!composerKey || (!quote && !context)) return
    const validContext = context && agent && agent.cwd === context.workspace
      && context.rootId === projectFilesWorkspaceId(agent.cwd)
      ? { ...context, id: composerContextReferenceId(context) } : null
    const reference = validContext || quote
    if (!reference) return
    updateComposerStateForKey(composerKey, state => ({
      ...state,
      contextReferences: state.contextReferences?.some(existing => existing.id === reference.id)
        ? state.contextReferences : [...(state.contextReferences || []), reference],
      history: { ...state.history, cursor: null },
    }))
    if (activeTerminalIdRef.current === agentId) window.requestAnimationFrame(focusComposerTextarea)
  }, [agents, copy.quoteContextLabel, focusComposerTextarea, updateComposerStateForKey])
  const quoteSelectionForHistory = useCallback((text: string) => {
    if (!historyChat || !activeComposerKey) return
    const quote = quotedSelectionReference(text, copy.quoteContextLabel)
    if (!quote) return
    updateComposerStateForKey(activeComposerKey, state => ({
      ...state,
      contextReferences: state.contextReferences?.some(existing => existing.id === quote.id)
        ? state.contextReferences : [...(state.contextReferences || []), quote],
      history: { ...state.history, cursor: null },
    }))
    window.requestAnimationFrame(focusComposerTextarea)
  }, [activeComposerKey, copy.quoteContextLabel, focusComposerTextarea, historyChat, updateComposerStateForKey])
  const resolveHistoryWorkspaceRoot = useCallback((workspace: string) => {
    const normalize = (value: string) => {
      const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '')
      return normalized || (value.startsWith('/') ? '/' : '')
    }
    const target = normalize(workspace)
    if (!target) return undefined
    let bestMatch = ''
    let bestNormalized = ''
    for (const candidate of projectWorkspaces) {
      const normalized = normalize(candidate)
      if (!normalized) continue
      const matches = target === normalized
        || (normalized === '/' ? target.startsWith('/') : target.startsWith(`${normalized}/`))
      if (matches && normalized.length > bestNormalized.length) {
        bestMatch = candidate
        bestNormalized = normalized
      }
    }
    if (!bestMatch) return undefined
    const subpath = target === bestNormalized
      ? ''
      : (bestNormalized === '/' ? target.slice(1) : target.slice(bestNormalized.length + 1))
    return {
      workspaceRoot: workspace,
      workspaceRootId: projectFilesWorkspaceId(bestMatch),
      ...(subpath ? { workspaceRootSubpath: subpath } : {}),
    }
  }, [projectWorkspaces])
  const previewedHistoryWorkspaceRootId = useMemo(() => {
    const workspace = previewedHistorySession?.session?.cwd || previewedHistorySession?.workspace || ''
    return resolveHistoryWorkspaceRoot(workspace)?.workspaceRootId
  }, [previewedHistorySession?.session?.cwd, previewedHistorySession?.workspace, resolveHistoryWorkspaceRoot])
  const quoteSelectionInSubagent = useCallback((parentAgentId: string, text: string) => {
    const quote = quotedSelectionReference(text, copy.quoteContextLabel)
    if (quote) openSubagent(parentAgentId, quote)
  }, [copy.quoteContextLabel, openSubagent])
  const [chatFollowLatestRequest, setChatFollowLatestRequest] = useState<{ agentId: string; nonce: number } | null>(null)
  const sendComposerMessageToAgent = useCallback((
    agent: Agent,
    message: string,
    attachments: ComposerPromptAttachment[] = [],
    requestId?: string,
    delivery?: 'prompt' | 'steer',
    contextReferences: ComposerContextReference[] = [],
    options?: ComposerDeliveryOptions,
  ) => {
    const dispatch = () => {
      if (isStructuredRuntime(agent)) {
        const submitted = sendComposerInput(message, agent.id, attachments, {
          ...options,
          awaitResult: true,
          requestId,
          delivery,
        })
        const followAcceptedMessage = (accepted: boolean) => {
          if (accepted && activeTerminalIdRef.current === agent.id) {
            setChatFollowLatestRequest(current => ({ agentId: agent.id, nonce: (current?.nonce ?? 0) + 1 }))
          }
          return accepted
        }
        if (typeof submitted === 'boolean') return followAcceptedMessage(submitted)
        // The transcript can show the new user turn before its send acknowledgement.
        // Follow the explicit send now so that interim layout changes do not expose
        // a stale jump-to-latest control over the just-submitted message.
        if (activeTerminalIdRef.current === agent.id) {
          setChatFollowLatestRequest(current => ({ agentId: agent.id, nonce: (current?.nonce ?? 0) + 1 }))
        }
        return submitted
      }
      if (
        agentKindForCommand(agent.command) === 'shell'
        || capabilitiesForAgent(agent).kind === 'shell'
        || isPlainTextComposerAgent(agent)
      ) {
        return sendTerminalSessionInput(agent.id, `${message}\r`)
      }
      return sendTerminalSessionInput(agent.id, terminalInputPartsForComposerMessage(message))
    }
    if (!contextReferences.length || options?.reconcile) return dispatch()
    return prepareComposerSubmission(agent.id, async () => {
      try { await validateComposerReferences(agent, contextReferences) }
      catch (error) { options?.onOutcome?.('rejected'); throw error }
    }, dispatch).catch(error => {
      setCopyNotice({ id: Date.now(), kind: 'error', message: error instanceof Error ? error.message : 'Context validation failed' })
      return false
    })
  }, [sendComposerInput])

  const composerFollowUpOwnership = useRef({ admissions: new ComposerFollowUpAdmissions(), promptStartFences: {} }).current
  const composerFollowUps = useComposerFollowUpController({
    ownership: composerFollowUpOwnership,
    agents: activeAgents,
    activeAgent: historyChat ? null : activeAgent,
    activeComposerKey,
    composerByAgentKey,
    terminalCanInterrupt: activeTerminalCanInterrupt,
    sendMessage: sendComposerMessageToAgent,
    updateComposerState: updateComposerStateForKey,
    updateExistingComposerState: updateExistingComposerStateForKey,
    focusComposer: focusComposerTextarea,
    interruptAgent: onInterruptAgent,
  })
  const {
    activeAgentCanInterrupt,
    activeAgentTurnActive,
    activePromptStartFenced,
    retryAcpSubmission,
    steerPendingFollowUp,
    discardAcpSubmission,
    interruptActiveAgent,
    sendPendingFollowUp,
    discardPendingFollowUp,
    editPendingFollowUp,
  } = composerFollowUps
  const composerHasAttachmentMessage = composerAttachmentMessageBlocks(composerAttachments).length > 0
  const composerAttachmentsSendable = composerAttachmentsCanSubmit(composerAttachments)
  const unavailableContextReferenceIds = composerContextReferences.filter(reference => reference.kind === 'document' ? reference.status !== 'ready' || !reference.text : (reference.kind === 'quote' || reference.kind === 'pasted-text') ? false : reference.kind === 'skill'
    ? slashCatalogStatus !== 'ready' || !discoveredSlashCommands.some(command => command.source === 'skill'
      && command.command === reference.command && command.scope === reference.source && Boolean(reference.path) && command.skillPath === reference.path)
    : !composerWorkspace || reference.workspace !== composerWorkspace
      || reference.rootId !== projectFilesWorkspaceId(composerWorkspace)
      || !reference.path).map(reference => reference.id)
  const composerContextSendable = Boolean(historyChat || activeAgent) && unavailableContextReferenceIds.length === 0
  const composerSubmitAction = activeCodexTerminalProfileApplying
    ? 'disabled'
    : activeAgent && composerAttachmentsSendable && composerContextSendable && (draft.trim() || composerHasAttachmentMessage || composerContextReferences.length > 0)
      ? 'send'
      : activeAgentCanInterrupt
        ? 'interrupt'
        : 'disabled'
  const acpComposerSubmitAction = historyChat
    ? composerAttachmentsSendable && composerContextSendable && (draft.trim() || composerHasAttachmentMessage || composerContextReferences.length > 0) ? 'send' : 'disabled'
    : isAcpComposerAvailable(activeAgent)
    ? composerSubmitAction
    : 'disabled'

  const requestAgentReviewAndCommit = useCallback((agentId: string) => {
    const agent = mountedOpenAgents.find(candidate => candidate.id === agentId)
    if (!agent || !isStructuredRuntime(agent)) return
    const submitted = sendComposerMessageToAgent(
      agent,
      copy.agentTranscriptReviewAndCommitPrompt,
      [],
      undefined,
      'prompt',
    )
    if (typeof submitted !== 'boolean') void submitted.catch(() => undefined)
  }, [copy.agentTranscriptReviewAndCommitPrompt, mountedOpenAgents, sendComposerMessageToAgent])

  const submitDraft = useCallback((submittedDraft?: string) => {
    const latestDraft = submittedDraft ?? composerTextareaRef.current?.value ?? draft
    if (!activeAgent || !activeComposerKey || !composerAttachmentsCanSubmit(composerAttachments) || !composerContextSendable) return false
    const nativeAttachments = isStructuredRuntime(activeAgent)
      ? composerPromptAttachments(composerAttachments)
      : []
    const baseText = nativeAttachments.length > 0
      ? composerMessageForNativeAttachments(latestDraft, composerAttachments)
      : composerMessageWithAttachments(latestDraft, composerAttachments)
    const text = composerMessageWithContext(baseText, composerContextReferences)
    if (!text && nativeAttachments.length === 0) return false

    const message = formatComposerMessageForAgent(composerMode, text, activeAgent)
    let submitted: boolean | Promise<boolean> = true
    if (isCodexAgentWorking(activeAgent) && activeAgent.runtimeBinding.kind === 'terminal') {
      updateComposerStateForKey(activeComposerKey, state => {
        const existing = state.pendingFollowUp
        return {
          ...state,
          pendingFollowUp: {
            messages: [
              ...(existing?.messages || []),
              createPendingFollowUpMessage(message, composerPromptAttachments(composerAttachments), latestDraft, composerMode, composerContextReferences),
            ],
            createdAt: existing?.createdAt || Date.now(),
          },
        }
      })
    } else {
      submitted = sendComposerMessageToAgent(activeAgent, message, nativeAttachments, undefined, undefined, composerContextReferences)
    }
    const clearAcceptedDraft = () => {
      updateComposerStateForKey(activeComposerKey, state => {
        if (state.draft !== latestDraft
          || state.attachments.length !== composerAttachments.length
          || state.attachments.some((attachment, index) => attachment.id !== composerAttachments[index]?.id)
          || (state.contextReferences || []).length !== composerContextReferences.length
          || (state.contextReferences || []).some((reference, index) => reference.id !== composerContextReferences[index]?.id)) return state
        state.attachments.forEach(revokeComposerAttachmentPreview)
        return {
          ...state,
          draft: '',
          attachments: [],
          contextReferences: [],
          mode: 'default',
          history: addComposerHistoryEntry(state.history, latestDraft, undefined, { attachments: composerAttachments, contextReferences: composerContextReferences }),
        }
      })
      focusComposerTextarea()
    }
    if (typeof submitted === 'boolean') {
      if (submitted) clearAcceptedDraft()
      return submitted
    }
    return submitted.then(accepted => {
      if (accepted) clearAcceptedDraft()
      return accepted
    })
  }, [activeAgent, activeComposerKey, composerAttachments, composerContextReferences, composerContextSendable, composerMode, draft, focusComposerTextarea, sendComposerMessageToAgent, updateComposerStateForKey])

  const submitAcpDraft = useCallback((
    submittedDraft?: string,
    options?: { oppositeFollowUpBehavior?: boolean },
  ) => {
    const latestDraft = submittedDraft ?? composerTextareaRef.current?.value ?? draft
    const promptStartFenced = Boolean(
      activeAgent
      && activePromptStartFenced
    )
    const observedAgent = agentForComposerInput(activeAgent)
    const submitted = submitAcpComposerDraft({
      copy,
      onGoalError: message => setCopyNotice({ id: Date.now(), kind: 'error', message }),
      agent: observedAgent,
      composerKey: activeComposerKey,
      draft: latestDraft,
      draftDocument: activeComposerState.draftDocument,
      attachments: composerAttachments,
      contextReferences: composerContextReferences,
      contextValid: composerContextSendable,
      composerMode,
      turnActive: activeAgentTurnActive || promptStartFenced || observedAgent?.chatTurn?.status === 'active',
      followUpBehavior: resolveAcpFollowUpBehavior(
        uiPreferences.composerFollowUpBehavior,
        options?.oppositeFollowUpBehavior === true,
        canTargetComposerTurn(observedAgent),
      ),
      updateComposerState: updateComposerStateForKey,
    })
    if (submitted) {
      if (activeAgent) setChatFollowLatestRequest(current => ({ agentId: activeAgent.id, nonce: (current?.nonce ?? 0) + 1 }))
      focusComposerTextarea()
    }
    return submitted
  }, [activeAgent, activeAgentTurnActive, activeComposerKey, activeComposerState.draftDocument, activePromptStartFenced, composerAttachments, composerContextReferences, composerContextSendable, composerMode, copy, draft, focusComposerTextarea, uiPreferences.composerFollowUpBehavior, updateComposerStateForKey])

  const reconnectActiveAcpAgent = useCallback(() => {
    if (!activeAgent || !isAcpRuntime(activeAgent)) return
    void fetch(appPath(`/api/agents/${encodeURIComponent(activeAgent.id)}/acp-session/reconnect`), {
      method: 'POST',
    })
  }, [activeAgent])

  const respondToActiveAcpPermission = useCallback((requestId: string, optionId?: string, cancelled?: boolean) => {
    if (!activeAgent) return
    void respondToAcpPermission(activeAgent.id, requestId, optionId, cancelled === true)
  }, [activeAgent])

  const respondToActiveAcpElicitation = useCallback((requestId: string, action: 'accept' | 'decline' | 'cancel', content?: Record<string, string | number | boolean | string[]>) => {
    if (!activeAgent) return Promise.reject(new Error('Agent is no longer active'))
    return respondToAcpElicitation(activeAgent.id, requestId, action, content)
  }, [activeAgent])

  const openSearch = useCallback(() => {
    closeContextMenu()
    closeActiveComposerMenus()
    searchSourceAgentIdRef.current = activeTerminalIdRef.current
    setGlobalFileOpenError(null)
    expandSidebar()
    onWorkspaceViewChange('search')
    setSearchSelectionIndex(0)
    setSearchOpen(true)
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }, [closeActiveComposerMenus, closeContextMenu, expandSidebar, onWorkspaceViewChange])

  const closeSidebarForMobile = useCallback(() => {
    if (!isMobileNavigationViewport()) return
    restoreMobileNavigationFocusRef.current = false
    autoCollapseSidebar()
  }, [autoCollapseSidebar])

  const openMobileSidebar = useCallback(() => {
    restoreMobileNavigationFocusRef.current = false
    closeContextMenu()
    closeActiveComposerMenus()
    expandSidebar()
  }, [closeActiveComposerMenus, closeContextMenu, expandSidebar])

  useEffect(() => {
    if (!mobileNavigationModalOpen) return undefined
    clearMobileShareLink()
    if (mobileNavigationFocusRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileNavigationFocusRestoreFrameRef.current)
      mobileNavigationFocusRestoreFrameRef.current = null
    }
    const returnFocusTarget = mobileNavigationTriggerRef.current
    const initialActiveElement = document.activeElement
    const focusFrame = window.requestAnimationFrame(() => {
      // Opening the drawer must not steal a later keyboard/pointer choice or
      // focus from a dialog opened before this frame runs.
      if (document.activeElement !== initialActiveElement
        || mobileNavigationDialogRef.current?.closest('[inert]')) return
      mobileNavigationDialogRef.current
        ?.querySelector<HTMLButtonElement>('[data-testid="code-sidebar-toggle"]')
        ?.focus({ preventScroll: true })
    })
    return () => {
      window.cancelAnimationFrame(focusFrame)
      const shouldRestoreFocus = restoreMobileNavigationFocusRef.current
      restoreMobileNavigationFocusRef.current = false
      if (shouldRestoreFocus && isMobileNavigationViewport() && returnFocusTarget?.isConnected) {
        mobileNavigationFocusRestoreFrameRef.current = window.requestAnimationFrame(() => {
          mobileNavigationFocusRestoreFrameRef.current = null
          if (isMobileNavigationViewport() && returnFocusTarget.isConnected) {
            returnFocusTarget.focus({ preventScroll: true })
          }
        })
      }
    }
  }, [clearMobileShareLink, mobileNavigationModalOpen])

  useEffect(() => () => {
    if (mobileNavigationFocusRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileNavigationFocusRestoreFrameRef.current)
    }
  }, [])

  const startNewAgentFromSidebar = useCallback((workspace?: string, command?: string, returnFocusTarget?: HTMLElement | null) => {
    onNewAgent(workspace, command, returnFocusTarget)
    closeSidebarForMobile()
  }, [closeSidebarForMobile, onNewAgent])

  const startAgentWithLaunchProfile = useCallback((
    command: string,
    workspace: string,
    options?: { projectWorkspace?: string; codexApprovalMode?: string; agentRuntimeMode?: 'terminal' | 'chat' | 'acp'; dangerouslySkipPermissions?: boolean; providerHomeId?: string; additionalDirectories?: string[]; mcpServers?: Array<Record<string, unknown>> },
  ) => {
    cancelGlobalFileOpen()
    setSearchQuery('')
    setSearchOpen(false)
    setSearchSelectionIndex(0)
    setMainPaneMode('terminal')
    onWorkspaceViewChange('projects')

    const provider = agentKindForCommand(command)
    const startOptions = composerAgentStartOptions(provider, composerProviderProfiles, options)
    onStartAgent(command, workspace, startOptions)
  }, [cancelGlobalFileOpen, composerProviderProfiles, onStartAgent, onWorkspaceViewChange, setMainPaneMode])

  const loadAgentLaunchOptions = useCallback(() => {
    const requestLease = agentLaunchOptionsRequestFenceRef.current.begin()
    return fetch(appPath('/api/executables'), { cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error(`Failed to load executables: ${response.status}`)
        return response.json()
      })
      .then((data: { agents?: AgentLaunchOption[] } | AgentLaunchOption[]) => {
        if (!requestLease.isCurrent()) return
        const agents = Array.isArray(data) ? data : data.agents ?? []
        setLaunchProviders(normalizeAgentLaunchOptions(agents))
      })
      .catch(() => {
        if (!requestLease.isCurrent()) return
        setLaunchProviders([])
      })
  }, [])

  useEffect(() => {
    const requestFence = agentLaunchOptionsRequestFenceRef.current
    void loadAgentLaunchOptions()
    return () => requestFence.invalidate()
  }, [loadAgentLaunchOptions])

  const addMainPageAgentSession = useCallback((provider: string, sessionId: string, providerHomeId = '') => {
    const sessionHandle = agentSessionId({ provider, id: sessionId, providerHomeId })
    return mutateMainPageSessionKeys('add', [sessionHandle])
  }, [mutateMainPageSessionKeys])

  const removeMainPageAgentSessions = useCallback((sessionHandles: string[]) => {
    return mutateMainPageSessionKeys('remove', sessionHandles)
  }, [mutateMainPageSessionKeys])

  const syncRemovedMainPageSessionsFromAgentUpdate = useCallback((
    result: AgentFlagUpdateResponse | Promise<AgentFlagUpdateResponse>,
    authoritativeRevisionAtStart: number,
  ) => {
    Promise.resolve(result)
      .then(value => {
        if (!value || typeof value !== 'object') return
        if (Array.isArray(value.mainPageSessionKeys)) {
          receiveAuthoritativeMainPageSessionKeys(
            value.mainPageSessionKeys,
            authoritativeRevisionAtStart,
          )
          return
        }
        const removedKeys = Array.isArray(value.removedMainPageSessionKeys) ? value.removedMainPageSessionKeys : []
        if (removedKeys.length > 0) {
          removeMainPageAgentSessions(removedKeys)
        }
      })
      .catch(() => {})
  }, [receiveAuthoritativeMainPageSessionKeys, removeMainPageAgentSessions])

  const archiveAgentOptimistically = useCallback((
    agentId: string,
    options: { acknowledgeUnprovenAcpExit?: boolean; requireIdle?: boolean } = {},
  ) => {
    const authoritativeRevisionAtStart = captureMainPageSessionKeysAuthoritativeRevision()
    const archivedAgent = activeAgents.find(agent => agent.id === agentId)
    const guarded = options.requireIdle === true
    if (!guarded) {
      if (archivedAgent) pendingArchivedFocusAgentRef.current = archivedAgent
      discardAcpTranscriptSession(agentId)
      discardAcpSessionState(agentId)
      setOptimisticallyArchivedAgentIds(previous => {
        if (previous.has(agentId)) return previous
        return new Set(previous).add(agentId)
      })
    }
    const rollback = () => {
      if (guarded) return
      if (pendingArchivedFocusAgentRef.current?.id === agentId) {
        pendingArchivedFocusAgentRef.current = null
      }
      setOptimisticallyArchivedAgentIds(previous => {
        if (!previous.has(agentId)) return previous
        const next = new Set(previous)
        next.delete(agentId)
        return next
      })
    }
    const result = onUpdateAgentFlags(agentId, {
      archived: true,
      ...(options.acknowledgeUnprovenAcpExit === true
        ? { acknowledgeUnprovenAcpExit: true }
        : {}),
      ...(guarded ? { requireIdle: true } : {}),
    })
    syncRemovedMainPageSessionsFromAgentUpdate(result, authoritativeRevisionAtStart)
    void Promise.resolve(result)
      .then(value => {
        if (value === true || (typeof value === 'object' && value !== null && value.archived === true)) {
          if (guarded) {
            if (archivedAgent) pendingArchivedFocusAgentRef.current = archivedAgent
            discardAcpTranscriptSession(agentId)
            discardAcpSessionState(agentId)
            setOptimisticallyArchivedAgentIds(previous => {
              if (previous.has(agentId)) return previous
              return new Set(previous).add(agentId)
            })
          }
          setRelatedSession(current => current?.subagentSessionKey
            && current.subagentSessionKey === archivedAgent?.providerSessionKey ? null : current)
          return
        }
        if (
          typeof value === 'object' && value !== null && value.uncertain === true
        ) return
        rollback()
      })
      .catch(rollback)
    return result
  }, [activeAgents, captureMainPageSessionKeysAuthoritativeRevision, onUpdateAgentFlags, syncRemovedMainPageSessionsFromAgentUpdate])

  useEffect(() => {
    let discoveredSession = false
    const discoveredSessionKeys: string[] = []
    const activeTrackingKeys = new Set<string>()
    activeAgents.forEach(agent => {
      if (agent.providerSessionTemporary === true) return
      const sessionHandle = claimedAgentSessionHandle(agent)
      if (!sessionHandle) return
      const trackingKey = `${agent.id}:${sessionHandle}`
      activeTrackingKeys.add(trackingKey)
      if (trackedMainPageAgentKeysRef.current.has(trackingKey)) return
      trackedMainPageAgentKeysRef.current.add(trackingKey)
      discoveredSessionKeys.push(sessionHandle)
      discoveredSession = true
    })
    trackedMainPageAgentKeysRef.current.forEach(trackingKey => {
      if (!activeTrackingKeys.has(trackingKey)) {
        trackedMainPageAgentKeysRef.current.delete(trackingKey)
      }
    })
    if (discoveredSessionKeys.length > 0) observeMainPageSessionKeys(discoveredSessionKeys)
    if (discoveredSession) scheduleAgentSessionsBackgroundLoad(initialAgentInventoryObservedRef.current)
    if (agentInventoryComplete) initialAgentInventoryObservedRef.current = true
  }, [activeAgents, agentInventoryComplete, observeMainPageSessionKeys, scheduleAgentSessionsBackgroundLoad])

  const focusActiveProjectListTargetNow = useCallback(() => {
    const activeAgentId = activeTerminalIdRef.current
    const rows = Array.from(workspaceRef.current?.querySelectorAll<HTMLElement>('[data-testid="code-agent-row"], [data-testid="code-project-agent-compact"], [data-testid="code-pinned-agent-compact"], [data-testid="code-agent-rail-item"], [data-testid="code-active-session-row"]') ?? [])
    const activeRow = activeAgentId
      ? rows.find(row => row.dataset.agentId === activeAgentId)
      : null

    const target = activeRow ?? rows[0] ?? projectListRef.current
    if (!target) return false
    target.focus({ preventScroll: true })
    return document.activeElement === target
  }, [])

  const focusProjectListTargetNow = useCallback((target: SearchTarget) => {
    const rows = Array.from(workspaceRef.current?.querySelectorAll<HTMLElement>('[data-testid="code-agent-row"], [data-testid="code-project-agent-compact"], [data-testid="code-pinned-agent-compact"], [data-testid="code-agent-rail-item"], [data-testid="code-active-session-row"]') ?? [])
    const row = rows.find(candidate => {
      if (target.kind === 'agent') return candidate.dataset.agentId === target.id
      return candidate.dataset.provider === target.provider && candidate.dataset.sessionId === searchTargetHandle(target)
    })
    if (!row) return false

    row.focus({ preventScroll: true })
    return document.activeElement === row
  }, [])

  const shouldSkipProjectFocusRestore = useCallback(() => {
    if (dialogOpen) return true
    if (document.querySelector('.code-context-menu')) return true
    if (document.querySelector('.code-composer.menu-open, .code-composer-menu')) return true

    const activeElement = document.activeElement
    if (!(activeElement instanceof HTMLElement)) return false
    if (activeElement.closest('.code-context-menu')) return true
    if (activeElement === document.body || activeElement === document.documentElement) return false
    if (projectListRef.current?.contains(activeElement)) return false
    if (activeElement.closest('.code-sidebar')) return false
    return Boolean(activeElement.closest('.code-composer'))
  }, [dialogOpen])

  const clearSearch = useCallback(() => {
    cancelGlobalFileOpen()
    setSearchQuery('')
    setSearchScope('all')
    setSearchOpen(false)
    setSearchSelectionIndex(0)
    setGlobalFileOpenError(null)
    searchSourceAgentIdRef.current = null
  }, [cancelGlobalFileOpen])

  const updateSearchQuery = useCallback((value: string) => {
    cancelGlobalFileOpen()
    setGlobalFileOpenError(null)
    setSearchQuery(value)
  }, [cancelGlobalFileOpen])

  const updateSearchScope = useCallback((scope: WorkspaceSearchScope) => {
    cancelGlobalFileOpen()
    setGlobalFileOpenError(null)
    setSearchSelectionIndex(0)
    setSearchScope(scope)
  }, [cancelGlobalFileOpen])

  useEffect(() => {
    const onGlobalContentSearchShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        setContentSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onGlobalContentSearchShortcut)
    return () => window.removeEventListener('keydown', onGlobalContentSearchShortcut)
  }, [])

  useEffect(() => {
    const match = globalFileOpenMatchRef.current
    if (!match) return
    const stillMounted = projectWorkspaces.some(workspace => (
      projectFilesWorkspaceId(workspace) === match.rootId
    ))
    if (stillMounted) return
    cancelGlobalFileOpen()
    setGlobalFileOpenError(match.entryType === 'directory'
      ? copy.searchDirectoryOpenFailed(match.path || match.projectName)
      : copy.searchFileOpenFailed(match.path))
  }, [cancelGlobalFileOpen, copy, projectWorkspaces])

  const closeSearchView = useCallback(() => {
    clearSearch()
    onWorkspaceViewChange('projects')
    restoreProjectListFocusRef.current = 'active-force'
  }, [clearSearch, onWorkspaceViewChange])

  useInteractionLayer({
    enabled: searchOpen && activeView === 'search',
    dismissOnPointerOutside: false,
    elements: () => [
      searchInputRef.current?.closest('.code-search-view'),
      ...document.querySelectorAll('.code-options-menu, [data-testid="code-nav-search"], [data-testid="code-mobile-menu"], [data-testid="code-mobile-more"], [data-testid="code-mobile-share-sheet"]'),
    ],
    onDismiss: closeSearchView,
  })

  const openWorkspaceView = useCallback((view: WorkspaceView) => {
    workspaceFileOpenRequestRef.current.invalidate()
    closeContextMenu()
    if (view === 'projects') {
      expandSidebar()
      clearSearch()
    } else if (view !== 'search') {
      clearSearch()
    }
    onWorkspaceViewChange(view)
  }, [clearSearch, closeContextMenu, expandSidebar, onWorkspaceViewChange])

  const openSearchFromSidebar = useCallback(() => {
    openSearch()
    closeSidebarForMobile()
  }, [closeSidebarForMobile, openSearch])

  const openWorkspaceViewFromSidebar = useCallback((view: WorkspaceView) => {
    if (view === 'plugins') {
      refreshBrowserCapability()
      refreshComputerCapability()
    } else if (view === 'history') {
      if (previewedHistorySession) setPreviewedHistorySession(null)
      if (activeView !== 'history') invalidateAgentSessionsForHistory()
    }
    openWorkspaceView(view)
    closeSidebarForMobile()
  }, [activeView, closeSidebarForMobile, invalidateAgentSessionsForHistory, openWorkspaceView, previewedHistorySession, refreshBrowserCapability, refreshComputerCapability])

  const toggleProject = useCallback((projectId: string) => {
    setCollapsedProjectIds(previous => {
      const next = new Set(previous)
      if (next.has(projectId)) {
        next.delete(projectId)
      } else {
        next.add(projectId)
      }
      return next
    })
  }, [])

  const mountProject = useCallback(async (workspace: string, signal?: AbortSignal) => {
    const mountedWorkspace = await requestProjectMount(workspace, signal)
    throwIfProjectMountAborted(signal)
    if (!mountedWorkspace) return ''
    setCollapsedProjectIds(current => {
      if (!current.has(mountedWorkspace)) return current
      const next = new Set(current)
      next.delete(mountedWorkspace)
      return next
    })
    return mountedWorkspace
  }, [requestProjectMount])

  const toggleProjectSessions = useCallback((projectId: string, direction: 'more' | 'less') => {
    setProjectSessionLimits(previous => {
      const next = new Map(previous)
      if (direction === 'less') {
        next.delete(projectId)
        saveCodeProjectFilesViewState(projectId, { sessionVisibleLimit: undefined })
      } else {
        const currentLimit = previous.get(projectId) ?? DEFAULT_PROJECT_SESSION_LIMIT
        const nextLimit = currentLimit + (currentLimit === DEFAULT_PROJECT_SESSION_LIMIT ? 5 : 10)
        next.set(projectId, nextLimit)
        saveCodeProjectFilesViewState(projectId, { sessionVisibleLimit: nextLimit })
      }
      return next
    })
  }, [])

  const resumeColdAgentFromUserActivation = useCallback((agentId: string, options?: WorkspaceActivationOptions) => {
    const agent = agents.find(candidate => candidate.id === agentId)
    if (
      agent?.status !== 'stopped'
      || !agent.providerSessionProvider
      || !agent.providerSessionId
      || agent.providerSessionTemporary === true
    ) return false
    resumeAgentSessionRef.current(
      agent.providerSessionProvider,
      agent.providerSessionId,
      agent.providerHomeId,
      undefined,
      undefined,
      options,
    )
    return true
  }, [agents])

  const openVisibleTarget = useCallback((target: SearchTarget, options?: { focusTerminal?: boolean }) => {
    if (target.kind === 'agent') openAgentTargetRef.current(target.id, options)
    else resumeAgentSessionRef.current(target.provider, target.id, target.providerHomeId)
  }, [])

  const currentProjectListTargetId = useCallback(() => {
    const activeElement = document.activeElement
    if (activeElement instanceof HTMLElement) {
      const row = activeElement.closest<HTMLElement>('[data-testid="code-agent-row"], [data-testid="code-project-agent-compact"], [data-testid="code-pinned-agent-compact"], [data-testid="code-agent-rail-item"], [data-testid="code-active-session-row"]')
      if (row?.dataset.agentId) return workspaceTargetId({ kind: 'agent', id: row.dataset.agentId })
      if (row?.dataset.sessionId && row.dataset.provider) {
        return row.dataset.sessionId
      }
    }

    const activeAgentId = activeTerminalIdRef.current
    return activeAgentId ? workspaceTargetId({ kind: 'agent', id: activeAgentId }) : ''
  }, [])

  const openAdjacentVisibleTarget = useCallback((direction: 1 | -1) => {
    if (visibleProjectListTargets.length === 0) return

    const currentTargetId = currentProjectListTargetId()
    const currentIndex = visibleProjectListTargets.findIndex(target => searchTargetHandle(target) === currentTargetId)
    const startIndex = direction > 0 ? -1 : 0
    const nextIndex = ((currentIndex === -1 ? startIndex : currentIndex) + direction + visibleProjectListTargets.length) % visibleProjectListTargets.length
    const nextTarget = visibleProjectListTargets[nextIndex]
    if (!nextTarget) return

    openVisibleTarget(nextTarget, { focusTerminal: false })
    if (nextTarget.kind === 'agent') {
      if (!shouldSkipProjectFocusRestore()) focusProjectListTargetNow(nextTarget)
      window.requestAnimationFrame(() => {
        if (!shouldSkipProjectFocusRestore()) focusProjectListTargetNow(nextTarget)
      })
    }
    restoreProjectListFocusRef.current = 'active'
  }, [currentProjectListTargetId, focusProjectListTargetNow, openVisibleTarget, shouldSkipProjectFocusRestore, visibleProjectListTargets])

  const handleProjectListKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return

    if (event.key === '/' && !event.shiftKey) {
      event.preventDefault()
      openSearch()
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const target = event.target
      const agentRow = target instanceof HTMLElement
        ? target.closest<HTMLElement>('[data-testid="code-agent-row"], [data-testid="code-project-agent-compact"], [data-testid="code-pinned-agent-compact"], [data-testid="code-active-session-row"]')
        : null
      if (target !== event.currentTarget && target !== agentRow) return
      event.preventDefault()
      openAdjacentVisibleTarget(event.key === 'ArrowDown' ? 1 : -1)
    }
  }, [openAdjacentVisibleTarget, openSearch])

  const moveSearchSelection = useCallback((direction: 1 | -1) => {
    if (visibleSearchTargets.length === 0) return

    setSearchSelectionIndex(index => (index + direction + visibleSearchTargets.length) % visibleSearchTargets.length)
  }, [visibleSearchTargets.length])

  const updateSidebarWidth = useCallback((clientX: number) => {
    const workspaceRect = workspaceRef.current?.getBoundingClientRect()
    const workspaceLeft = workspaceRect?.left ?? 0
    const rawWidth = clientX - workspaceLeft
    if (rawWidth <= SIDEBAR_DRAG_COLLAPSE_WIDTH) {
      collapseSidebar()
      return
    }

    const availableWidth = workspaceRect?.width ?? window.innerWidth
    const maxWidth = Math.max(
      MIN_SIDEBAR_WIDTH,
      Math.min(MAX_SIDEBAR_WIDTH, availableWidth - MIN_MAIN_PANE_WIDTH),
    )
    const nextWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxWidth, rawWidth))
    expandSidebar()
    setSidebarWidth(nextWidth)
  }, [collapseSidebar, expandSidebar])

  const pinRequestsRef = useRef(new Map<string, Promise<void>>())
  const toggleAgentSessionPinned = useCallback(async (session: AgentSessionHistoryItem) => {
    const sessionId = agentSessionId(session)
    const prior = pinRequestsRef.current.get(sessionId)
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    pinRequestsRef.current.set(sessionId, pending)
    const ownsFeedback = () => pinRequestsRef.current.get(sessionId) === pending
    const nextPinned = session.pinned !== true
    setAgentSessionPinnedOverrides(previous => ({
      ...previous,
      [sessionId]: nextPinned,
    }))
    closeContextMenu()
    if (mainPageSessionKeys.has(sessionId)) {
      focusAgentSessionRow(session.provider, sessionId)
    } else {
      window.requestAnimationFrame(() => projectListRef.current?.focus({ preventScroll: true }))
    }
    await prior
    try {
      const response = await fetch(appPath(`/api/agent-sessions/${encodeURIComponent(session.provider)}/${encodeURIComponent(session.id)}`), {
        method: 'PATCH',
        signal: AbortSignal.timeout(30_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pinned: nextPinned,
          providerHomeId: session.providerHomeId || 'default',
        }),
      })
      if (!response.ok) throw new Error(copy.updateFailed)
      if (!ownsFeedback()) return
      await refreshVisibleAgentSessionPage()
      if (!ownsFeedback()) return
      setAgentSessionPinnedOverrides(previous => {
        const next = { ...previous }
        delete next[sessionId]
        return next
      })
    } catch (error) {
      if (!ownsFeedback()) return
      await refreshVisibleAgentSessionPage().catch(() => undefined)
      if (!ownsFeedback()) return
      setAgentSessionPinnedOverrides(previous => {
        const next = { ...previous }
        delete next[sessionId]
        return next
      })
      setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.updateFailed,
      })
    } finally {
      release()
      if (ownsFeedback()) pinRequestsRef.current.delete(sessionId)
    }
  }, [closeContextMenu, copy.updateFailed, focusAgentSessionRow, mainPageSessionKeys, refreshVisibleAgentSessionPage])

  const toggleContextMenuAgentSessionPinned = useCallback(() => {
    if (contextMenuAgentSession) void toggleAgentSessionPinned(contextMenuAgentSession)
  }, [contextMenuAgentSession, toggleAgentSessionPinned])

  const archiveAgentSession = useCallback(async (session: AgentSessionHistoryItem) => {
    const authoritativeRevisionAtStart = captureMainPageSessionKeysAuthoritativeRevision()
    const sessionHandle = agentSessionId(session)
    closeContextMenu()
    window.requestAnimationFrame(() => projectListRef.current?.focus({ preventScroll: true }))
    try {
      const response = await fetch(appPath(`/api/agent-sessions/${encodeURIComponent(session.provider)}/${encodeURIComponent(session.id)}/archive`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerHomeId: session.providerHomeId || 'default' }),
      })
      const data = await response.json().catch(() => null) as {
        error?: string
        mainPageSessionKeys?: string[]
      } | null
      if (!response.ok || !Array.isArray(data?.mainPageSessionKeys)) {
        throw new Error(data?.error || copy.updateFailed)
      }
      receiveAuthoritativeMainPageSessionKeys(data.mainPageSessionKeys, authoritativeRevisionAtStart)
      setAgentSessionPinnedOverrides(previous => ({
        ...previous,
        [sessionHandle]: false,
      }))
      invalidateAgentSessionsForHistory()
      setArchivedSessionNotice({
        busy: false,
        id: Date.now(),
        session,
        sessionLabel: `${session.providerName || session.provider} · ${session.title || copy.sessionFallbackTitle(session.providerName)}`,
      })
    } catch (error) {
      setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.updateFailed,
      })
    }
  }, [captureMainPageSessionKeysAuthoritativeRevision, closeContextMenu, copy, invalidateAgentSessionsForHistory, receiveAuthoritativeMainPageSessionKeys])

  const archiveContextMenuAgentSession = useCallback(() => {
    if (contextMenuAgentSession) void archiveAgentSession(contextMenuAgentSession)
  }, [archiveAgentSession, contextMenuAgentSession])

  const viewArchivedAgentSession = useCallback(() => {
    const notice = archivedSessionNotice
    if (!notice || notice.busy) return
    setHistorySessionRevealRequest({
      requestId: Date.now(),
      sessionHandle: agentSessionId(notice.session),
      sessionId: notice.session.id,
    })
    setArchivedSessionNotice(null)
    openWorkspaceViewFromSidebar('history')
  }, [archivedSessionNotice, openWorkspaceViewFromSidebar])

  const clearArchiveUndoReconciliation = useCallback(() => {
    archiveUndoReconcileTimersRef.current.forEach(timer => window.clearTimeout(timer))
    archiveUndoReconcileTimersRef.current.clear()
  }, [])

  const scheduleArchiveUndoReconciliation = useCallback(() => {
    clearArchiveUndoReconciliation()
    ARCHIVE_UNDO_RECONCILE_DELAYS_MS.forEach(delay => {
      const timer = window.setTimeout(() => {
        archiveUndoReconcileTimersRef.current.delete(timer)
        loadGlobalSettings()
        loadAgentSessions(true)
      }, delay)
      archiveUndoReconcileTimersRef.current.add(timer)
    })
  }, [clearArchiveUndoReconciliation, loadAgentSessions, loadGlobalSettings])

  const undoArchivedAgentSession = useCallback(async () => {
    const notice = archivedSessionNotice
    if (!notice || notice.busy) return
    setArchivedSessionNotice(current => current?.id === notice.id
      ? { ...current, busy: true, error: undefined }
      : current)
    const { session } = notice
    const controller = new AbortController()
    const authoritativeRevisionAtStart = captureMainPageSessionKeysAuthoritativeRevision()
    const timeoutId = window.setTimeout(() => controller.abort(), ARCHIVE_UNDO_REQUEST_TIMEOUT_MS)
    let uncertainOutcome = true
    try {
      const response = await fetch(appPath(`/api/agent-sessions/${encodeURIComponent(session.provider)}/${encodeURIComponent(session.id)}/unarchive`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerHomeId: session.providerHomeId || 'default' }),
        signal: controller.signal,
      })
      const data = await response.json().catch(() => null) as {
        error?: string
        mainPageSessionKeys?: string[]
      } | null
      if (!response.ok) {
        uncertainOutcome = false
        throw new Error(data?.error || copy.updateFailed)
      }
      if (!Array.isArray(data?.mainPageSessionKeys)) {
        throw new Error(data?.error || copy.updateFailed)
      }
      uncertainOutcome = false
      clearArchiveUndoReconciliation()
      receiveAuthoritativeMainPageSessionKeys(data.mainPageSessionKeys, authoritativeRevisionAtStart)
      invalidateAgentSessionsForHistory()
      scheduleAgentSessionsBackgroundLoad(true)
      setArchivedSessionNotice(current => current?.id === notice.id ? null : current)
      window.requestAnimationFrame(() => focusAgentSessionRow(session.provider, agentSessionId(session)))
    } catch (error) {
      const message = controller.signal.aborted
        ? copy.undoArchiveTimedOut
        : (error instanceof Error ? error.message : copy.updateFailed)
      setArchivedSessionNotice(current => current?.id === notice.id
        ? { ...current, busy: false, error: message }
        : current)
      if (uncertainOutcome) scheduleArchiveUndoReconciliation()
    } finally {
      window.clearTimeout(timeoutId)
    }
  }, [archivedSessionNotice, captureMainPageSessionKeysAuthoritativeRevision, clearArchiveUndoReconciliation, copy.undoArchiveTimedOut, copy.updateFailed, focusAgentSessionRow, invalidateAgentSessionsForHistory, receiveAuthoritativeMainPageSessionKeys, scheduleAgentSessionsBackgroundLoad, scheduleArchiveUndoReconciliation])

  const closeArchivedSessionNotice = useCallback(() => {
    setArchivedSessionNotice(current => current?.busy ? current : null)
  }, [])

  const beginSidebarResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || sidebarResizeGestureRef.current) return
    event.preventDefault()
    expandSidebar()
    event.currentTarget.setPointerCapture(event.pointerId)
    sidebarResizeGestureRef.current = {
      pointerId: event.pointerId,
      target: event.currentTarget,
    }
    document.body.classList.add('code-resizing-sidebar')
    updateSidebarWidth(event.clientX)
  }, [expandSidebar, updateSidebarWidth])

  const finishSidebarResize = useCallback((
    target: HTMLDivElement,
    pointerId: number,
    clientX?: number,
  ) => {
    const gesture = sidebarResizeGestureRef.current
    if (!gesture || gesture.pointerId !== pointerId) return
    if (clientX !== undefined) updateSidebarWidth(clientX)
    sidebarResizeGestureRef.current = null
    document.body.classList.remove('code-resizing-sidebar')
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  }, [updateSidebarWidth])

  const openTerminalFromWorkspace = useCallback((agentId: string, options?: WorkspaceActivationOptions) => {
    if (!isStructuredRuntime(agents.find(agent => agent.id === agentId))) beginNavigationPerformance('agent.switch', agentId)
    if (manuallyUnreadActiveAgentIdRef.current && manuallyUnreadActiveAgentIdRef.current !== agentId) {
      manuallyUnreadActiveAgentIdRef.current = null
    }
    const child = agents.find(agent => agent.id === agentId)
    if (child?.subagentParentSessionKey) {
      attachSubagent(child.subagentParentSessionKey)
      const parent = agents.find(agent => agent.providerSessionKey === child.subagentParentSessionKey)
      if (parent) {
        setRelatedSession({ parentAgentId: parent.id, parentSessionKey: parent.providerSessionKey,
          subagentAgentId: child.id, subagentSessionKey: child.providerSessionKey, sessionId: child.providerSessionId || '', title: copy.subagent })
        openAgentTargetRef.current(parent.id, options)
        return
      }
    }
    setRelatedSession(current => current?.parentAgentId === agentId
      && current.parentSessionKey === child?.providerSessionKey ? current : null)
    openAgentTargetRef.current(agentId, options)
  }, [agents, copy.subagent])

  const showBrowserResource = useCallback((resource: BrowserResource, returnAgentId = activeTerminalId) => {
    workspaceFileOpenRequestRef.current.invalidate()
    closeContextMenu()
    clearSearch()
    showBrowser(resource.id, returnAgentId)
    onWorkspaceViewChange('projects')
    closeSidebarForMobile()
  }, [activeTerminalId, clearSearch, closeContextMenu, closeSidebarForMobile, onWorkspaceViewChange, showBrowser])

  const openBrowserFromSidebar = useCallback((resource: BrowserResource) => {
    showBrowserResource(resource)
  }, [showBrowserResource])

  const openUrlInFarmingBrowser = useCallback((agentId: string, url: string) => {
    const agent = agents.find(candidate => candidate.id === agentId)
    const workspace = agent?.projectWorkspace || agent?.cwd || ''
    if (!workspace) return
    workspaceFileOpenRequestRef.current.invalidate()
    void createBrowserResource(workspace, { agentId, url })
      .then(resource => startBrowserResource(resource.id))
      .then(resource => showBrowserResource(resource, agentId))
      .catch(error => {
        setCopyNotice({
          id: Date.now(),
          kind: 'error',
          message: error instanceof Error ? error.message : 'Failed to open URL in Farming browser',
        })
      })
  }, [agents, createBrowserResource, showBrowserResource, startBrowserResource])

  const openHistoryUrlInFarming = useMemo(() => {
    if (!browserResources.capability?.available || !previewedHistorySession) return undefined
    const targetWorkspace = (previewedHistorySession.session?.cwd || previewedHistorySession.workspace || '').replace(/\/+$/, '')
    if (!targetWorkspace) return undefined
    const owner = activeAgents.find(candidate => (
      (candidate.projectWorkspace || candidate.cwd || '').replace(/\/+$/, '') === targetWorkspace
    ))
    if (!owner?.id) return undefined
    return (url: string) => openUrlInFarmingBrowser(owner.id, url)
  }, [activeAgents, browserResources.capability?.available, openUrlInFarmingBrowser, previewedHistorySession])

  const backFromBrowser = useCallback(() => {
    const returnAgentId = resourcePaneBackTarget(browserReturnAgentId, activeAgent?.id ?? null)
    const returnAgent = returnAgentId ? agents.find(agent => agent.id === returnAgentId) : null
    if (returnAgent) {
      openTerminalFromWorkspace(returnAgent.id, { focusTerminal: false })
      return
    }
    workspaceFileOpenRequestRef.current.invalidate()
    setMainPaneMode('terminal')
  }, [activeAgent, agents, browserReturnAgentId, openTerminalFromWorkspace, setMainPaneMode])

  const showComputerResource = useCallback((resource: ComputerResource, returnAgentId = activeTerminalId) => {
    workspaceFileOpenRequestRef.current.invalidate()
    closeContextMenu()
    clearSearch()
    showComputer(resource.id, returnAgentId)
    onWorkspaceViewChange('projects')
    closeSidebarForMobile()
  }, [
    clearSearch,
    closeContextMenu,
    closeSidebarForMobile,
    activeTerminalId,
    onWorkspaceViewChange,
    showComputer,
  ])

  const openComputerFromSidebar = useCallback((resource: ComputerResource) => {
    showComputerResource(resource)
  }, [showComputerResource])

  const createContextMenuAgentBrowser = useCallback(() => {
    if (!contextMenuAgent) return
    const agentId = contextMenuAgent.id
    const workspace = projectWorkspaceForAgent(contextMenuAgent)
    closeContextMenu()
    void createBrowserResource(workspace, { agentId })
      .then(resource => startBrowserResource(resource.id))
      .then(resource => showBrowserResource(resource, agentId))
      .catch(error => setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.updateFailed,
      }))
  }, [closeContextMenu, contextMenuAgent, copy.updateFailed, createBrowserResource, showBrowserResource, startBrowserResource])

  const createContextMenuAgentDesktop = useCallback(() => {
    if (!contextMenuAgent) return
    const agentId = contextMenuAgent.id
    const workspace = projectWorkspaceForAgent(contextMenuAgent)
    closeContextMenu()
    void computerResources.create(workspace, agentId)
      .then(resource => computerResources.start(resource.id))
      .then(resource => showComputerResource(resource, agentId))
      .catch(error => setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.updateFailed,
      }))
  }, [closeContextMenu, computerResources, contextMenuAgent, copy.updateFailed, showComputerResource])

  const backFromComputer = useCallback(() => {
    const returnAgentId = resourcePaneBackTarget(computerReturnAgentId, activeAgent?.id ?? null)
    const returnAgent = returnAgentId ? agents.find(agent => agent.id === returnAgentId) : null
    if (returnAgent) {
      openTerminalFromWorkspace(returnAgent.id, { focusTerminal: false })
      return
    }
    workspaceFileOpenRequestRef.current.invalidate()
    setMainPaneMode('terminal')
  }, [activeAgent, agents, computerReturnAgentId, openTerminalFromWorkspace, setMainPaneMode])

  const openTerminalFromSidebar = useCallback((agentId: string) => {
    workspaceFileOpenRequestRef.current.invalidate()
    setRelatedSession(current => current?.parentAgentId === agentId ? null : current)
    if (!resumeColdAgentFromUserActivation(agentId)) {
      openTerminalFromWorkspace(agentId)
    }
    closeSidebarForMobile()
  }, [closeSidebarForMobile, openTerminalFromWorkspace, resumeColdAgentFromUserActivation])

  const openProjectFile = useCallback(async (
    agentId: string,
    file: OpenWorkspaceFile['file'],
    target?: WorkspaceFileOpenTarget,
    signal?: AbortSignal,
    intentLease?: RequestOwnershipLease,
    options?: WorkspaceActivationOptions,
  ) => {
    throwIfProjectMountAborted(signal)
    const requestLease = intentLease ?? workspaceFileOpenRequestRef.current.begin()
    if (!requestLease.isCurrent()) return
    let identity = resolveWorkspaceFileIdentity(agentId, target?.sourceAgentId)
    let projectWorkspace = projectWorkspaceFromFilesId(identity.filesId)
    const projectAlreadyMounted = Boolean(
      identity.workspaceRoot
      && projectWorkspaces.some(workspace => (
        projectFilesWorkspaceId(workspace) === projectFilesWorkspaceId(identity.workspaceRoot!)
      )),
    )
    // A read-only share may expose an active Agent whose workspace is not in the
    // guest's persisted Project list. Neither a share nor global read-only file
    // access may invent Project membership by mounting the filesystem root.
    const globalFile = isGlobalWorkspaceFilesAgentId(identity.filesId)
    if (identity.workspaceRoot && !globalFile && !projectAlreadyMounted && !readOnly) {
      try {
        const mountedWorkspace = await mountProject(identity.workspaceRoot, signal)
        if (!requestLease.isCurrent()) return
        if (mountedWorkspace && mountedWorkspace !== identity.workspaceRoot) {
          identity = resolveWorkspaceFileIdentity(projectFilesWorkspaceId(mountedWorkspace), target?.sourceAgentId)
          projectWorkspace = projectWorkspaceFromFilesId(identity.filesId)
        }
      } catch (error) {
        if (signal?.aborted) return
        if (!requestLease.isCurrent()) return
        setCopyNotice({
          id: Date.now(),
          kind: 'error',
          message: error instanceof Error ? error.message : 'Failed to create Project',
        })
        throw error
      }
    }
    throwIfProjectMountAborted(signal)
    if (!globalFile && (projectWorkspace || identity.sourceAgent)) {
      const projectId = projectWorkspace || (identity.sourceAgent?.isMain
        ? MAIN_AGENT_PROJECT_ID
        : projectWorkspaceForAgent(identity.sourceAgent!))
      setCollapsedProjectIds(previous => {
        if (!previous.has(projectId)) return previous
        const next = new Set(previous)
        next.delete(projectId)
        return next
      })
    }
    closeContextMenu()
    clearSearch()
    onWorkspaceViewChange('projects')
    setMainPaneMode('editor')
    const openRequest = {
      ...createWorkspaceOpenFileRequest(target),
      workspaceRoot: identity.workspaceRoot,
      sourceAgentId: identity.sourceAgentId,
    }
    workspaceOpenFiles.openFromRead(identity.filesId, file, openRequest)
    if (target?.view === 'diff' && options?.origin !== 'restore') setFileEditorDiffEnabled(true)
    if (shouldRevealSelectedWorkspaceOpenFile(target)) {
      setFileRevealRequest({
        agentId: identity.filesId,
        path: file.path,
        kind: 'file',
        requestId: workspaceFileRevealRequestRef.current += 1,
      })
    }
    if (options?.origin !== 'restore') closeSidebarForMobile()
  }, [clearSearch, closeContextMenu, closeSidebarForMobile, createWorkspaceOpenFileRequest, mountProject, onWorkspaceViewChange, projectWorkspaces, readOnly, resolveWorkspaceFileIdentity, setMainPaneMode, workspaceOpenFiles])

  const beginProjectFileOpenIntent = useCallback(() => (
    workspaceFileOpenRequestRef.current.begin()
  ), [])

  const resolveAbsoluteWorkspaceFileTarget = useCallback(async (absolutePath: string, sourceAgentId?: string) => {
    // A directory in an already mounted Project needs no file-only mount request.
    const mountedWorkspace = [...projectWorkspacesRef.current]
      .sort((left, right) => right.length - left.length)
      .find(workspace => workspaceRelativePath(absolutePath, workspace) !== null)
    if (mountedWorkspace) {
      return {
        identity: resolveWorkspaceFileIdentity(projectFilesWorkspaceId(mountedWorkspace), sourceAgentId),
        filePath: workspaceRelativePath(absolutePath, mountedWorkspace) || '.',
        globalRoot: false,
      }
    }
    if (!readOnly) {
      try {
        const resolved = await resolveWorkspaceLinkPath(
          GLOBAL_WORKSPACE_FILES_AGENT_ID,
          normalizeGlobalWorkspaceFilePath(absolutePath),
          { exactExternal: true },
        )
        if (resolved.kind === 'directory') {
          if (!resolved.path || resolved.path === '.' || !normalizeGlobalWorkspaceFilePath(resolved.path)) return null
          const workspace = await mountProject(absolutePath)
          if (!workspace || workspace === '/') return null
          return {
            identity: resolveWorkspaceFileIdentity(projectFilesWorkspaceId(workspace), sourceAgentId),
            filePath: '.',
            globalRoot: false,
          }
        }
        const workspace = await requestProjectMountForFile(absolutePath)
        const filePath = workspace ? workspaceRelativePath(absolutePath, workspace) : null
        if (workspace && filePath !== null) {
          return {
            identity: resolveWorkspaceFileIdentity(projectFilesWorkspaceId(workspace), sourceAgentId),
            filePath: filePath || '.',
            globalRoot: false,
          }
        }
      } catch {
        // Preserve the bounded global-file fallback when Git repository discovery fails.
      }
    }
    const filePath = normalizeGlobalWorkspaceFilePath(absolutePath)
    if (!filePath) return null
    return {
      identity: resolveWorkspaceFileIdentity(GLOBAL_WORKSPACE_FILES_AGENT_ID, sourceAgentId),
      filePath,
      globalRoot: true,
    }
  }, [readOnly, mountProject, requestProjectMountForFile, resolveWorkspaceFileIdentity])

  const restoreWorkspaceAgent = useCallback((agentId: string) => {
    openTerminalFromWorkspace(agentId, { focusTerminal: false, origin: 'restore' })
  }, [openTerminalFromWorkspace])
  const resolveWorkspaceSurfaceFile = useCallback((
    filesId: string,
    filePath: string,
    signal: AbortSignal,
  ) => {
    const identity = resolveWorkspaceFileIdentity(filesId)
    return resolveWorkspaceFile(filesId, filePath, {
      signal,
      workspaceRoot: identity.workspaceRoot,
    })
  }, [resolveWorkspaceFile, resolveWorkspaceFileIdentity])
  const restoreWorkspaceFile = useCallback((
    filesId: string,
    file: WorkspaceFile,
    target: WorkspaceFileOpenTarget,
    intentLease?: RequestOwnershipLease,
  ) => openProjectFile(filesId, file, target, undefined, intentLease, { origin: 'restore' }), [openProjectFile])
  const { restored: workspaceSurfaceRestored } = useWorkspaceSurfaceController({
    activeView,
    mainPaneMode,
    activeTerminalId,
    activeAgents,
    agentInventoryComplete,
    openWorkspaceFile,
    projectWorkspaces,
    projectWorkspacesLoaded,
    fileDiffEnabled,
    resolveWorkspaceFileIdentity,
    openAgent: restoreWorkspaceAgent,
    openFile: restoreWorkspaceFile,
    beginFileOpenIntent: beginProjectFileOpenIntent,
    fetchFile: resolveWorkspaceSurfaceFile,
  })

  useEffect(() => {
    if (
      openFilesViewRestoreStartedRef.current
      || !workspaceSurfaceRestored
      || !agentInventoryComplete
      || !projectWorkspacesLoaded
    ) return
    openFilesViewRestoreStartedRef.current = true
    const candidates = initialWorkspaceViewState.openFiles ?? []
    if (candidates.length === 0) {
      setOpenFilesViewRestored(true)
      return
    }

    const controller = new AbortController()
    let cancelled = false
    let settled = false
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      WORKSPACE_OPEN_FILES_RESTORE_TIMEOUT_MS,
    )
    let nextIndex = 0
    const reads: WorkspaceOpenFileRestoreRead[] = []
    const workers = Array.from({ length: Math.min(4, candidates.length) }, async () => {
      while (nextIndex < candidates.length) {
        const candidateIndex = nextIndex
        const candidate = candidates[candidateIndex]
        nextIndex += 1
        if (!candidate) continue
        if (candidate.workspace !== '/' && !projectWorkspaces.includes(candidate.workspace)) continue
        try {
          const identity = resolveWorkspaceFileIdentity(
            projectFilesWorkspaceId(candidate.workspace),
            candidate.sourceAgentId,
          )
          const file = await resolveWorkspaceFile(identity.filesId, candidate.filePath, {
            signal: controller.signal,
            workspaceRoot: identity.workspaceRoot ?? candidate.workspace,
          })
          reads.push({
            agentId: identity.filesId,
            file,
            request: {
              cursor: candidate.lineNumber ? {
                lineNumber: candidate.lineNumber,
                column: candidate.column,
                endLineNumber: candidate.endLineNumber,
                endColumn: candidate.endColumn,
                requestId: candidateIndex + 1,
              } : undefined,
              diffRequestId: candidate.view === 'diff' ? candidateIndex + 1 : undefined,
              workspaceRoot: identity.workspaceRoot ?? candidate.workspace,
              sourceAgentId: identity.sourceAgentId,
              transient: candidate.transient,
              restoreTransient: true,
            },
          })
        } catch {
          // Missing or no-longer-authorized files are omitted from the restored tab set.
        }
      }
    })
    void Promise.all(workers).then(() => {
      window.clearTimeout(timeoutId)
      if (cancelled) return
      const readByIdentity = new Map(reads.map(read => [
        JSON.stringify([read.request.workspaceRoot, read.file.path]),
        read,
      ]))
      restoreOpenFilesFromReads(candidates.flatMap(candidate => {
        const read = readByIdentity.get(JSON.stringify([candidate.workspace, candidate.filePath]))
        return read ? [read] : []
      }))
      settled = true
      setOpenFilesViewRestored(true)
    })
    return () => {
      cancelled = true
      window.clearTimeout(timeoutId)
      controller.abort()
      if (!settled) openFilesViewRestoreStartedRef.current = false
    }
  }, [
    agentInventoryComplete,
    initialWorkspaceViewState.openFiles,
    projectWorkspaces,
    projectWorkspacesLoaded,
    resolveWorkspaceFile,
    resolveWorkspaceFileIdentity,
    restoreOpenFilesFromReads,
    workspaceSurfaceRestored,
  ])

  const openFilesViewState = useMemo(() => openWorkspaceFiles.flatMap(file => {
    const workspace = file.workspaceRoot
      || projectWorkspaceFromFilesId(file.agentId)
      || activeAgents.find(agent => agent.id === file.agentId)?.projectWorkspace
      || activeAgents.find(agent => agent.id === file.agentId)?.cwd
      || ''
    if (!workspace) return []
    return [{
      workspace,
      filePath: file.file.path,
      view: fileDiffEnabled && !file.file.preview ? 'diff' as const : 'editor' as const,
      lineNumber: file.cursor?.lineNumber,
      column: file.cursor?.column,
      endLineNumber: file.cursor?.endLineNumber,
      endColumn: file.cursor?.endColumn,
      sourceAgentId: file.sourceAgentId,
      transient: file.transient,
    }]
  }), [activeAgents, openWorkspaceFiles, fileDiffEnabled])
  const openFilesViewStateKey = JSON.stringify(openFilesViewState)

  useEffect(() => {
    if (!openFilesViewRestored) return
    saveCodeWorkspaceViewState({ openFiles: JSON.parse(openFilesViewStateKey) })
  }, [openFilesViewRestored, openFilesViewStateKey])

  const focusWorkspaceFilesSearch = useCallback((agentId: string, query?: string) => {
    const identity = resolveWorkspaceFileIdentity(agentId)
    const projectWorkspace = projectWorkspaceFromFilesId(identity.filesId)
    if (projectWorkspace || identity.sourceAgent) {
      const projectId = projectWorkspace || (identity.sourceAgent?.isMain
        ? MAIN_AGENT_PROJECT_ID
        : projectWorkspaceForAgent(identity.sourceAgent!))
      setCollapsedProjectIds(previous => {
        if (!previous.has(projectId)) return previous
        const next = new Set(previous)
        next.delete(projectId)
        return next
      })
    }
    closeContextMenu()
    clearSearch()
    expandSidebar()
    onWorkspaceViewChange('projects')
    setFileSearchFocusRequest({
      agentId: identity.filesId,
      ...(query ? { query } : {}),
      requestId: workspaceFileSearchFocusRequestRef.current += 1,
    })
  }, [clearSearch, closeContextMenu, expandSidebar, onWorkspaceViewChange, resolveWorkspaceFileIdentity])

  const searchTerminalWord = useCallback((agentId: string, query: string) => {
    focusWorkspaceFilesSearch(agentId, query)
  }, [focusWorkspaceFilesSearch])

  const revealWorkspaceFileInExplorer = useCallback((agentId: string, filePath: string, kind: 'directory' | 'file') => {
    const identity = resolveWorkspaceFileIdentity(agentId)
    const projectWorkspace = projectWorkspaceFromFilesId(identity.filesId)
    if (projectWorkspace || identity.sourceAgent) {
      const projectId = projectWorkspace || (identity.sourceAgent?.isMain
        ? MAIN_AGENT_PROJECT_ID
        : projectWorkspaceForAgent(identity.sourceAgent!))
      setCollapsedProjectIds(previous => {
        if (!previous.has(projectId)) return previous
        const next = new Set(previous)
        next.delete(projectId)
        return next
      })
    }
    closeContextMenu()
    clearSearch()
    expandSidebar()
    onWorkspaceViewChange('projects')
    setFileRevealRequest({
      agentId: identity.filesId,
      path: filePath,
      kind,
      requestId: workspaceFileRevealRequestRef.current += 1,
    })
  }, [clearSearch, closeContextMenu, expandSidebar, onWorkspaceViewChange, resolveWorkspaceFileIdentity])

  const resolveTerminalPathTarget = useCallback(async (agentId: string, target: TerminalPathOpenTarget) => {
    const identity = resolveWorkspaceFileIdentity(agentId, agentId)
    // Resolve the exact path against the output line's cwd. Never turn a hover
    // or a failed file open into a repository search.
    let absolutePath = target.path
    const homeRelative = absolutePath.startsWith('~/')
    if (!absolutePath.startsWith('/') && !homeRelative) {
      const cwd = target.cwd || identity.sourceAgent?.cwd || identity.workspaceRoot
      if (!cwd) return null
      absolutePath = `${cwd}/${absolutePath}`
    }
    const parts: string[] = []
    for (const part of absolutePath.split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    if (!homeRelative) absolutePath = `/${parts.join('/')}`
    const relative = homeRelative ? null : terminalTargetFilePath(absolutePath, identity.workspaceRoot ?? '')
    const globalRoot = relative === null
    const path = globalRoot ? homeRelative ? absolutePath : absolutePath.slice(1) : relative
    try {
      const result = await resolveWorkspaceLinkPath(globalRoot ? GLOBAL_WORKSPACE_FILES_AGENT_ID : identity.filesId, path, {
        exactExternal: globalRoot, signal: target.signal,
      })
      return { ...target, resolved: true, signal: undefined, path: result.path, globalRoot, exactExternal: globalRoot }
    } catch (error) {
      // Only a proven absence is a negative cache entry. Transport and access
      // failures must remain retryable by a later deliberate interaction.
      if (error instanceof WorkspaceFileApiError && error.status === 404) return null
      throw error
    }
  }, [resolveWorkspaceFileIdentity])

  const selectOpenWorkspaceFile = useCallback((
    agentId: string,
    filePath: string,
    target?: WorkspaceFileOpenTarget,
    intentLease?: RequestOwnershipLease,
  ) => {
    if (intentLease) {
      if (!intentLease.isCurrent()) return false
    } else {
      workspaceFileOpenRequestRef.current.invalidate()
    }
    const identity = resolveWorkspaceFileIdentity(agentId, target?.sourceAgentId)
    const projectWorkspace = projectWorkspaceFromFilesId(identity.filesId)
    if (projectWorkspace || identity.sourceAgent) {
      const projectId = projectWorkspace || (identity.sourceAgent?.isMain
        ? MAIN_AGENT_PROJECT_ID
        : projectWorkspaceForAgent(identity.sourceAgent!))
      setCollapsedProjectIds(previous => {
        if (!previous.has(projectId)) return previous
        const next = new Set(previous)
        next.delete(projectId)
        return next
      })
    }
    const openRequest = {
      ...createWorkspaceOpenFileRequest(target),
      workspaceRoot: identity.workspaceRoot,
      sourceAgentId: identity.sourceAgentId,
    }
    if (!workspaceOpenFiles.select(identity.filesId, filePath, openRequest)) return false
    if (target?.view === 'diff') setFileEditorDiffEnabled(true)
    beginNavigationPerformance('file.open', filePerformanceKey(identity.filesId, filePath))
    closeContextMenu()
    clearSearch()
    onWorkspaceViewChange('projects')
    setMainPaneMode('editor')
    if (shouldRevealSelectedWorkspaceOpenFile(target)) {
      setFileRevealRequest({
        agentId: identity.filesId,
        path: filePath,
        kind: 'file',
        requestId: workspaceFileRevealRequestRef.current += 1,
      })
    }
    closeSidebarForMobile()
    return true
  }, [clearSearch, closeContextMenu, closeSidebarForMobile, createWorkspaceOpenFileRequest, onWorkspaceViewChange, resolveWorkspaceFileIdentity, setMainPaneMode, workspaceOpenFiles])

  const clearWorkspaceShareLocation = useCallback(() => {
    if (typeof window === 'undefined') return
    const nextSearch = clearWorkspaceShareTargetSearch(window.location.search)
    replaceInteractionHistoryState(window.history.state, `${window.location.pathname}${nextSearch}${window.location.hash}`)
  }, [])

  const openWorkspaceFilePath = useCallback(async (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => {
    // The transcript can be clickable before the initial inventory finishes.
    // A later retry of the same share target must not close the user's file.
    if (pendingShareTarget?.kind === 'agent' && pendingShareTarget.agentId === agentId) {
      setPendingShareTarget(null)
      clearWorkspaceShareLocation()
    }
    const intentLease = workspaceFileOpenRequestRef.current.begin()
    const requestedFilesId = target?.globalRoot ? GLOBAL_WORKSPACE_FILES_AGENT_ID : agentId
    let identity = resolveWorkspaceFileIdentity(
      requestedFilesId,
      target?.sourceAgentId ?? (target?.globalRoot ? agentId : undefined),
    )
    let filesId = identity.filesId
    let resolvedFilePath = target?.globalRoot ? normalizeGlobalWorkspaceFilePath(filePath) : filePath
    let resolvedTarget = target
      ? { ...target, sourceAgentId: identity.sourceAgentId }
      : identity.sourceAgentId
        ? { sourceAgentId: identity.sourceAgentId }
        : undefined
    if (target?.globalRoot) {
      const absoluteTarget = await resolveAbsoluteWorkspaceFileTarget(
        workspaceShareAbsolutePath('/', resolvedFilePath),
        identity.sourceAgentId,
      )
      if (!intentLease.isCurrent()) return
      if (absoluteTarget) {
        identity = absoluteTarget.identity
        filesId = identity.filesId
        resolvedFilePath = absoluteTarget.filePath
        resolvedTarget = {
          ...target,
          globalRoot: absoluteTarget.globalRoot,
          exactExternal: absoluteTarget.globalRoot,
          sourceAgentId: identity.sourceAgentId,
        }
      }
    }
    if (selectOpenWorkspaceFile(filesId, resolvedFilePath, resolvedTarget, intentLease)) return
    const openResolvedFile = async (resolvedPath: string, fileTarget = resolvedTarget) => {
      const file = await resolveWorkspaceFile(filesId, resolvedPath, {
        exactExternal: fileTarget?.exactExternal,
        workspaceRoot: identity.workspaceRoot,
      })
      if (!intentLease.isCurrent()) return
      await openProjectFile(filesId, file, fileTarget, undefined, intentLease)
    }
    try {
      await openResolvedFile(resolvedFilePath, resolvedTarget)
    } catch {
      if (!intentLease.isCurrent()) return
      try {
        const directory = await fetchWorkspaceTree(filesId, resolvedFilePath)
        if (!intentLease.isCurrent()) return
        if (isGlobalWorkspaceFilesAgentId(filesId)) throw new Error('Directory has no mounted Project')
        revealWorkspaceFileInExplorer(filesId, directory.path, 'directory')
      } catch {
        if (!intentLease.isCurrent()) return
        // An exact directory is valid even when fuzzy search is forbidden.
        if (resolvedTarget?.suppressSearchOnMiss !== false) {
          setCopyNotice({ id: Date.now(), kind: 'error', message: copy.searchFileOpenFailed(resolvedFilePath) })
          return
        }
        try {
          const results = await searchWorkspaceFiles(filesId, resolvedFilePath, { limit: TERMINAL_PATH_SEARCH_LIMIT })
          if (!intentLease.isCurrent()) return
          const pathMatches = uniqueTerminalPathSearchMatches(results.matches)
          const fileMatches = uniqueTerminalFileSearchMatches(results.matches)
          if (pathMatches.length === 1) {
            const match = pathMatches[0]
            if (match?.entryType === 'directory') {
              revealWorkspaceFileInExplorer(filesId, match.path, 'directory')
              return
            }
            if (match?.path) {
              await openResolvedFile(match.path, resolvedTarget)
              return
            }
          }
          if (pathMatches.length === 0 && fileMatches.length === 1) {
            const match = fileMatches[0]
            if (match?.path) {
              await openResolvedFile(match.path, !target?.lineNumber && match.kind === 'content' ? {
                lineNumber: match.lineNumber,
                column: match.ranges[0] ? match.ranges[0].start + 1 : undefined,
                endColumn: match.ranges[0] ? Math.max(match.ranges[0].start + 1, match.ranges[0].end + 1) : undefined,
                sourceAgentId: identity.sourceAgentId,
              } : resolvedTarget)
              return
            }
          }
        } catch {
          // Fall through to a visible Files search when resolution fails.
        }
        if (!intentLease.isCurrent()) return
        focusWorkspaceFilesSearch(filesId, resolvedFilePath)
      }
    }
  }, [clearWorkspaceShareLocation, copy, setCopyNotice, focusWorkspaceFilesSearch, openProjectFile, pendingShareTarget, resolveAbsoluteWorkspaceFileTarget, resolveWorkspaceFile, resolveWorkspaceFileIdentity, revealWorkspaceFileInExplorer, selectOpenWorkspaceFile])

  // All path entry points share exact resolution and one navigation lease.
  // Terminal links have already passed exact metadata resolution.
  const openTerminalPathTarget = useCallback((agentId: string, target: TerminalPathOpenTarget) => {
    const identity = resolveWorkspaceFileIdentity(agentId, agentId)
    const filePath = target.globalRoot
      ? normalizeGlobalWorkspaceFilePath(target.path)
      : terminalTargetFilePath(target.path, identity.workspaceRoot ?? '')
    if (!filePath) return
    void openWorkspaceFilePath(agentId, filePath, {
      ...openTargetForTerminalPath(target),
      suppressSearchOnMiss: true,
      ...(target.globalRoot ? { globalRoot: true } : {}),
      ...(target.exactExternal ? { exactExternal: true } : {}),
      sourceAgentId: identity.sourceAgentId,
    })
  }, [openWorkspaceFilePath, resolveWorkspaceFileIdentity])

  const openGlobalSearchFile = useCallback(async (match: GlobalWorkspaceFileSearchMatch) => {
    if (globalFileOpenMatchRef.current?.key === match.key) return
    cancelGlobalFileOpen()
    setGlobalFileOpenError(null)
    const intentLease = workspaceFileOpenRequestRef.current.begin()
    const abortController = new AbortController()
    globalFileOpenAbortRef.current = abortController
    globalFileOpenMatchRef.current = match
    setGlobalFileOpeningKey(match.key)
    const requestedSourceAgentId = searchSourceAgentIdRef.current
    const sourceAgentId = requestedSourceAgentId && workspaceNavigationAgentIds.has(requestedSourceAgentId)
      ? requestedSourceAgentId
      : undefined
    const target: WorkspaceFileOpenTarget = {
      revealInTree: true,
      ...(sourceAgentId ? { sourceAgentId } : {}),
      ...(match.lineNumber ? {
        lineNumber: match.lineNumber,
        ...(match.column ? { column: match.column } : {}),
      } : {}),
    }
    const identity = resolveWorkspaceFileIdentity(match.rootId, sourceAgentId)
    const rootIsMounted = () => projectWorkspacesRef.current.some(workspace => (
      projectFilesWorkspaceId(workspace) === match.rootId
    ))
    try {
      if (!rootIsMounted()) throw new Error('Project is no longer mounted')
      if (match.entryType === 'directory') {
        await fetchWorkspaceTree(identity.filesId, match.path, { signal: abortController.signal })
        if (!intentLease.isCurrent() || abortController.signal.aborted) return
        if (!rootIsMounted()) throw new Error('Project is no longer mounted')
        revealWorkspaceFileInExplorer(identity.filesId, match.path, 'directory')
        return
      }
      const file = await fetchWorkspaceFile(identity.filesId, match.path, { signal: abortController.signal })
      if (!intentLease.isCurrent() || abortController.signal.aborted) return
      if (!rootIsMounted()) throw new Error('Project is no longer mounted')
      await openProjectFile(identity.filesId, file, target, abortController.signal, intentLease)
    } catch {
      if (!intentLease.isCurrent() || abortController.signal.aborted) return
      setGlobalFileOpenError(match.entryType === 'directory'
        ? copy.searchDirectoryOpenFailed(match.path || match.projectName)
        : copy.searchFileOpenFailed(match.path))
    } finally {
      if (globalFileOpenAbortRef.current === abortController) {
        globalFileOpenAbortRef.current = null
        globalFileOpenMatchRef.current = null
        setGlobalFileOpeningKey(null)
      }
    }
  }, [cancelGlobalFileOpen, copy, openProjectFile, resolveWorkspaceFileIdentity, revealWorkspaceFileInExplorer, workspaceNavigationAgentIds])

  const openSelectedSearchTarget = useCallback(() => {
    if (!selectedSearchTarget) return
    if (selectedSearchTarget.kind === 'file') {
      void openGlobalSearchFile(selectedSearchTarget.match)
      return
    }
    openVisibleTarget(selectedSearchTarget)
  }, [openGlobalSearchFile, openVisibleTarget, selectedSearchTarget])

  const handleSearchInputKeyDown = useCallback((event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      closeSearchView()
      return
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveSearchSelection(1)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveSearchSelection(-1)
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      openSelectedSearchTarget()
    }
  }, [closeSearchView, moveSearchSelection, openSelectedSearchTarget])

  const openAgentHomeConfiguration = useCallback(async (target: AgentHomeFileTarget) => {
    const intentLease = workspaceFileOpenRequestRef.current.begin()
    try {
      const file: WorkspaceFile = target.exists
        ? await resolveWorkspaceFile(target.rootId, target.filePath, { workspaceRoot: target.homePath })
        : {
            path: target.filePath,
            content: '',
            size: 0,
            mtimeMs: 0,
            sha1: '',
          }
      if (!intentLease.isCurrent()) return
      closeContextMenu()
      clearSearch()
      onWorkspaceViewChange('projects')
      setMainPaneMode('editor')
      workspaceOpenFiles.openFromRead(target.rootId, file, {
        workspaceRoot: target.homePath,
      })
      expandSidebar()
      setFileRevealRequest({
        agentId: target.rootId,
        path: target.filePath,
        kind: 'file',
        requestId: workspaceFileRevealRequestRef.current += 1,
      })
      closeSidebarForMobile()
    } catch (error) {
      if (!intentLease.isCurrent()) return
      setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : 'Failed to open Agent Home configuration',
      })
    }
  }, [clearSearch, closeContextMenu, closeSidebarForMobile, expandSidebar, onWorkspaceViewChange, resolveWorkspaceFile, setMainPaneMode, workspaceOpenFiles])

  const restoreWorkspaceShareTarget = useCallback(async (
    target: WorkspaceShareTarget,
    allowFileFallback = false,
  ) => {
    if (target.kind === 'kanban') {
      onWorkspaceViewChange('kanban')
      return true
    }
    if (target.kind === 'session') {
      closeContextMenu()
      clearSearch()
      setPreviewedHistorySession({
        provider: target.provider,
        sessionId: target.sessionId,
        providerHomeId: target.providerHomeId || 'default',
      })
      onWorkspaceViewChange('history')
      closeSidebarForMobile()
      return true
    }
    // A partial inventory cannot prove that an absolute file is external.
    // Keep the bounded share-restore attempt pending until both owners settle.
    if (!agentInventoryComplete || (target.kind !== 'agent' && !projectWorkspacesLoaded)) return false
    const intentLease = target.kind === 'agent'
      ? undefined
      : workspaceFileOpenRequestRef.current.begin()
    importSharedReadingAnchor(target.kind === 'agent' ? target.readingAnchor : undefined)
    if (target.kind === 'agent') {
      if (!workspaceNavigationAgentIds.has(target.agentId)) return false
      workspaceFileOpenRequestRef.current.invalidate()
      closeContextMenu()
      clearSearch()
      onWorkspaceViewChange('projects')
      setMainPaneMode('terminal')
      onOpenTerminal(target.agentId, { focusTerminal: false })
      closeSidebarForMobile()
      return true
    }

    let resolvedPath = resolveWorkspaceSharePath(
      target,
      [
        ...activeAgents
          .filter(agent => !agent.isMain)
          .map(agent => ({ agentId: agent.id, workspace: projectWorkspaceForAgent(agent) })),
        ...projectWorkspaces.map(workspace => ({
          agentId: projectFilesWorkspaceId(workspace),
          workspace,
        })),
      ],
      GLOBAL_WORKSPACE_FILES_AGENT_ID,
    )
    if (!resolvedPath) return false
    let absoluteFileTarget: Awaited<ReturnType<typeof resolveAbsoluteWorkspaceFileTarget>> = null
    if (target.kind === 'file' && resolvedPath.globalRoot && target.absolutePath) {
      absoluteFileTarget = await resolveAbsoluteWorkspaceFileTarget(target.absolutePath, target.agentId)
      if (intentLease?.isCurrent() === false) return false
      if (absoluteFileTarget) {
        resolvedPath = {
          agentId: absoluteFileTarget.identity.filesId,
          filePath: absoluteFileTarget.filePath,
          globalRoot: absoluteFileTarget.globalRoot,
        }
      }
    }
    if (!resolvedPath) return false
    const identity = absoluteFileTarget?.identity
      ?? resolveWorkspaceFileIdentity(resolvedPath.agentId, resolvedPath.agentId)

    if (target.kind === 'folder') {
      try {
        const tree = await fetchWorkspaceTree(identity.filesId, resolvedPath.filePath)
        if (intentLease?.isCurrent() === false) return false
        const previewFilePath = workspaceFolderPreviewFilePath(tree.items)
        if (previewFilePath) {
          const file = await resolveWorkspaceFile(identity.filesId, previewFilePath, {
            workspaceRoot: identity.workspaceRoot,
          })
          if (intentLease?.isCurrent() === false) return false
          await openProjectFile(
            identity.filesId,
            file,
            { sourceAgentId: identity.sourceAgentId, revealInTree: true },
            undefined,
            intentLease,
          )
          return true
        }
        revealWorkspaceFileInExplorer(identity.filesId, resolvedPath.filePath, 'directory')
        return true
      } catch {
        return false
      }
    }

    const openTarget = {
      ...workspaceFileOpenTargetFromShareTarget(target),
      ...(resolvedPath.globalRoot ? { globalRoot: true, exactExternal: true } : {}),
      sourceAgentId: identity.sourceAgentId,
    }
    if (selectOpenWorkspaceFile(identity.filesId, resolvedPath.filePath, openTarget, intentLease)) return true

    try {
      const file = await resolveWorkspaceFile(identity.filesId, resolvedPath.filePath, {
        exactExternal: resolvedPath.globalRoot,
        workspaceRoot: identity.workspaceRoot,
      })
      if (intentLease?.isCurrent() === false) return false
      await openProjectFile(identity.filesId, file, openTarget, undefined, intentLease)
      return true
    } catch {
      if (allowFileFallback && !resolvedPath.globalRoot) {
        const parentPath = resolvedPath.filePath.split('/').slice(0, -1).join('/')
        try {
          await fetchWorkspaceTree(identity.filesId, parentPath)
          if (intentLease?.isCurrent() === false) return false
          revealWorkspaceFileInExplorer(identity.filesId, parentPath, 'directory')
          setCopyNotice({ id: Date.now(), kind: 'error', message: copy.sharedFileFallback(parentPath) })
          return true
        } catch {
          // Keep retrying while Project and file inventory are still converging.
        }
      }
      return false
    }
  }, [
    activeAgents,
    agentInventoryComplete,
    clearSearch,
    closeContextMenu,
    closeSidebarForMobile,
    onOpenTerminal,
    onWorkspaceViewChange,
    openProjectFile,
    projectWorkspaces,
    projectWorkspacesLoaded,
    revealWorkspaceFileInExplorer,
    resolveAbsoluteWorkspaceFileTarget,
    resolveWorkspaceFile,
    resolveWorkspaceFileIdentity,
    selectOpenWorkspaceFile,
    copy,
    setMainPaneMode,
    workspaceNavigationAgentIds,
  ])
  const restoreWorkspaceShareTargetRef = useRef(restoreWorkspaceShareTarget)
  restoreWorkspaceShareTargetRef.current = restoreWorkspaceShareTarget

  useEffect(() => {
    if (!pendingShareTarget || accessMode === 'unknown') return undefined
    let cancelled = false
    let retryTimer: number | null = null
    const sharedPath = pendingShareTarget.kind === 'agent'
      ? pendingShareTarget.agentId
      : pendingShareTarget.kind === 'kanban'
        ? 'Kanban'
      : pendingShareTarget.kind === 'session'
        ? `${pendingShareTarget.provider}:${pendingShareTarget.sessionId}`
      : pendingShareTarget.absolutePath || (pendingShareTarget.kind === 'folder' ? pendingShareTarget.folderPath : pendingShareTarget.filePath)

    void restoreWorkspaceShareTargetRef.current(
      pendingShareTarget,
      shareTargetRestoreAttemptsRef.current >= 19,
    )
      .then(restored => {
        if (cancelled) return
        if (restored) {
          setPendingShareTarget(null)
          clearWorkspaceShareLocation()
          return
        }
        shareTargetRestoreAttemptsRef.current += 1
        if (shareTargetRestoreAttemptsRef.current >= 20) {
          setCopyNotice({ id: Date.now(), kind: 'error', message: copy.sharedLocationUnavailable(sharedPath) })
          setPendingShareTarget(null)
          clearWorkspaceShareLocation()
          return
        }
        retryTimer = window.setTimeout(() => {
          setShareTargetRestoreTick(tick => tick + 1)
        }, 250)
      })
      .catch(() => {
        if (!cancelled) {
          setCopyNotice({ id: Date.now(), kind: 'error', message: copy.sharedLocationUnavailable(sharedPath) })
          setPendingShareTarget(null)
          clearWorkspaceShareLocation()
        }
      })

    return () => {
      cancelled = true
      if (retryTimer !== null) window.clearTimeout(retryTimer)
    }
  }, [accessMode, clearWorkspaceShareLocation, copy, pendingShareTarget, shareTargetRestoreTick])

  const restoreWorkspaceNavigationEntry = useCallback(async (entry: WorkspaceNavigationEntry) => {
    if (entry.kind === 'plugins') {
      workspaceFileOpenRequestRef.current.invalidate()
      closeContextMenu()
      clearSearch()
      setPluginsNavigationState(entry.state)
      onWorkspaceViewChange('plugins')
      closeSidebarForMobile()
      return true
    }
    if (entry.kind === 'agent') {
      if (!workspaceNavigationAgentIds.has(entry.agentId)) return false
    } else if (!workspaceNavigationFileIds.has(entry.agentId)) {
      return false
    }

    closeContextMenu()
    clearSearch()
    onWorkspaceViewChange('projects')

    if (entry.kind === 'agent') {
      workspaceFileOpenRequestRef.current.invalidate()
      setMainPaneMode('terminal')
      onOpenTerminal(entry.agentId)
      closeSidebarForMobile()
      return true
    }

    const target: WorkspaceFileOpenTarget = {
      lineNumber: entry.lineNumber,
      column: entry.column,
      endColumn: entry.endColumn,
      sourceAgentId: entry.sourceAgentId,
      revealInTree: true,
    }
    const identity = resolveWorkspaceFileIdentity(entry.agentId, entry.sourceAgentId)
    const intentLease = workspaceFileOpenRequestRef.current.begin()

    if (selectOpenWorkspaceFile(identity.filesId, entry.filePath, target, intentLease)) return true

    try {
      const file = await resolveWorkspaceFile(identity.filesId, entry.filePath, {
        workspaceRoot: identity.workspaceRoot,
      })
      if (!intentLease.isCurrent()) return false
      await openProjectFile(identity.filesId, file, target, undefined, intentLease)
      return true
    } catch {
      return false
    }
  }, [
    clearSearch,
    closeContextMenu,
    closeSidebarForMobile,
    onOpenTerminal,
    onWorkspaceViewChange,
    openProjectFile,
    resolveWorkspaceFile,
    resolveWorkspaceFileIdentity,
    selectOpenWorkspaceFile,
    setMainPaneMode,
    workspaceNavigationAgentIds,
    workspaceNavigationFileIds,
  ])

  const navigateWorkspaceHistory = useCallback((direction: -1 | 1) => {
    const entry = beginWorkspaceNavigation(direction)
    if (!entry) return false
    void (async () => {
      let currentEntry: WorkspaceNavigationEntry | null = entry
      while (currentEntry) {
        if (await restoreWorkspaceNavigationEntry(currentEntry)) return
        currentEntry = beginWorkspaceNavigation(direction)
      }
    })().finally(() => {
      finishWorkspaceNavigation()
    })
    return true
  }, [beginWorkspaceNavigation, finishWorkspaceNavigation, restoreWorkspaceNavigationEntry])

  const backToAgentFromFile = useCallback((agentId: string) => {
    workspaceFileOpenRequestRef.current.invalidate()
    setFileRevealRequest(null)
    setMainPaneMode('terminal')
    onWorkspaceViewChange('projects')
    onOpenTerminal(agentId, { focusTerminal: !isTouchInputViewport() })
    closeSidebarForMobile()
  }, [closeSidebarForMobile, onOpenTerminal, onWorkspaceViewChange, setMainPaneMode])

  const closeOpenWorkspaceFiles = useCallback((targets: WorkspaceOpenFileTarget[]) => {
    workspaceFileOpenRequestRef.current.invalidate()
    const nextState = workspaceOpenFiles.close(targets)
    if (nextState.closedFiles.length === 0) return
    if (nextState.activeFileClosed) {
      setMainPaneMode(nextState.activeFile ? 'editor' : 'terminal')
    }
  }, [setMainPaneMode, workspaceOpenFiles])

  const closeOpenWorkspaceFile = useCallback((agentId: string, filePath: string, workspaceRoot?: string) => {
    closeOpenWorkspaceFiles([{ agentId, filePath, workspaceRoot }])
  }, [closeOpenWorkspaceFiles])

  const reorderOpenWorkspaceFile = useCallback((sourceKey: string, targetKey: string, position: 'before' | 'after') => {
    workspaceOpenFiles.reorder(sourceKey, targetKey, position)
  }, [workspaceOpenFiles])

  const reopenLastClosedWorkspaceFile = useCallback(() => {
    const nextState = workspaceOpenFiles.reopenLastClosed(file => workspaceNavigationFileIds.has(file.agentId))
    const nextFile = nextState?.activeFile
    if (!nextFile) return false

    closeContextMenu()
    clearSearch()
    onWorkspaceViewChange('projects')
    setMainPaneMode('editor')
    const sourceAgentId = nextFile.sourceAgentId
    if (sourceAgentId && activeAgents.some(agent => agent.id === sourceAgentId)) {
      onOpenTerminal(sourceAgentId, { focusTerminal: false })
    }
    closeSidebarForMobile()
    return true
  }, [activeAgents, clearSearch, closeContextMenu, closeSidebarForMobile, onOpenTerminal, onWorkspaceViewChange, setMainPaneMode, workspaceNavigationFileIds, workspaceOpenFiles])

  const updateOpenWorkspaceFile = useCallback((
    target: WorkspaceOpenFileTarget,
    updater: WorkspaceOpenFileUpdater
  ) => {
    return workspaceOpenFiles.update(target, updater)
  }, [workspaceOpenFiles])

  const updateOpenWorkspaceFileDraft = useCallback((nextDraft: string) => {
    workspaceOpenFiles.updateDraft(nextDraft)
  }, [workspaceOpenFiles])

  const handleWorkspaceFileMove = useCallback((agentId: string, moves: WorkspaceFileMove[]) => {
    if (moves.length === 0) return

    workspaceOpenFiles.move(agentId, moves)
  }, [workspaceOpenFiles])

  const handleWorkspaceFileDelete = useCallback((agentId: string, deletions: WorkspaceFileDeleteResult[]) => {
    if (deletions.length === 0) return

    const nextState = workspaceOpenFiles.deleteEntries(agentId, deletions)
    if (nextState.activeFileDeleted) {
      if (!nextState.activeFile) setMainPaneMode('terminal')
    }
  }, [setMainPaneMode, workspaceOpenFiles])

  const renameContextMenuAgent = useCallback(() => {
    if (!contextMenuAgent) return

    const currentTitle = resolveAgentTitle(contextMenuAgent)
    closeContextMenu()
    setRenameDialog({ kind: 'agent', agentId: contextMenuAgent.id, title: currentTitle })
  }, [closeContextMenu, contextMenuAgent])

  const renameContextMenuProject = useCallback(() => {
    if (!contextMenuProject) return

    closeContextMenu()
    setRenameDialog({
      kind: 'project',
      projectId: contextMenuProject.id,
      workspace: contextMenuProject.workspace,
      title: contextMenuProject.name,
      returnFocusTarget: projectMenu?.returnFocusTarget ?? null,
    })
  }, [closeContextMenu, contextMenuProject, projectMenu?.returnFocusTarget])

  const closeRenameDialog = useCallback((restoreFocus = true) => {
    const target = renameDialog
    setRenameDialog(null)
    if (!target || !restoreFocus) return
    if (target.kind === 'agent') focusAgentRow(target.agentId)
    if (target.kind === 'project') {
      if (target.returnFocusTarget?.isConnected) {
        scheduleUserCancelableFocusRetries(() => {
          target.returnFocusTarget?.focus({ preventScroll: true })
        }, { runNow: false, animationFrame: false, delays: [80, 180, 360] })
      } else {
        focusProjectTitle(target.projectId)
      }
    }
  }, [focusAgentRow, focusProjectTitle, renameDialog])

  const submitRenameDialog = useCallback(() => {
    if (!renameDialog) return
    const title = renameDialog.title.trim()
    if (renameDialog.kind === 'agent') {
      if (!title) return
      onRenameAgent(renameDialog.agentId, title)
      setRenameDialog(null)
      focusAgentRow(renameDialog.agentId)
      return
    }

    if (!title) return
    void mutateProject({
      kind: 'rename',
      workspace: renameDialog.workspace,
      name: title,
      previousName: projectNames[renameDialog.workspace],
      errorMessage: copy.copyFailed,
    })
    setRenameDialog(null)
    if (renameDialog.returnFocusTarget?.isConnected) {
      scheduleUserCancelableFocusRetries(() => {
        renameDialog.returnFocusTarget?.focus({ preventScroll: true })
      }, { runNow: false, animationFrame: false, delays: [80, 180, 360] })
    } else {
      focusProjectTitle(renameDialog.projectId)
    }
  }, [copy.copyFailed, focusAgentRow, focusProjectTitle, mutateProject, onRenameAgent, projectNames, renameDialog])

  const copyContextMenuValue = useCallback(async (value: string, focusTarget?: SearchTarget) => {
    closeContextMenu()
    const copied = await writeClipboardText(value)
    setCopyNotice({
      id: Date.now(),
      kind: copied ? 'success' : 'error',
      message: copied ? copy.copiedWorkingDirectory : copy.copyFailed,
    })
    if (focusTarget?.kind === 'agent') focusAgentRow(focusTarget.id)
    if (focusTarget?.kind === 'agent-session') focusAgentSessionRow(focusTarget.provider, agentSessionId(focusTarget))
  }, [closeContextMenu, copy.copiedWorkingDirectory, copy.copyFailed, focusAgentRow, focusAgentSessionRow])

  const closeArchiveExitDialog = useCallback((restoreFocus = true) => {
    const agentId = archiveExitDialog?.agentId
    setArchiveExitDialog(null)
    if (restoreFocus && agentId) focusAgentRow(agentId)
  }, [archiveExitDialog?.agentId, focusAgentRow])

  const submitArchiveExitDialog = useCallback(() => {
    if (!archiveExitDialog) return
    archiveAgentOptimistically(archiveExitDialog.agentId, {
      acknowledgeUnprovenAcpExit: true,
    })
    setArchiveExitDialog(null)
  }, [archiveAgentOptimistically, archiveExitDialog])

  const forkContextMenuAgent = useCallback((mode: 'same-worktree' | 'new-worktree') => {
    if (!contextMenuAgent) return
    closeContextMenu()
    const forkOptions = contextMenuAgent.runtimeBinding.kind === 'acp'
      ? {
          targetRuntime: 'chat' as const,
          expectedRevision: contextMenuAgent.runtimeBinding.sessionRevision,
        }
      : undefined
    onForkAgent(contextMenuAgent.id, mode, forkOptions)
  }, [closeContextMenu, contextMenuAgent, onForkAgent])

  const updateContextMenuAgentFlags = useCallback((flags: Partial<Pick<Agent, 'followUp' | 'pinned' | 'unread' | 'archived'>>) => {
    if (!contextMenuAgent) return
    const agentId = contextMenuAgent.id
    closeContextMenu()
    if (flags.archived === true && contextMenuAgent.requiresProcessExitAcknowledgement === true) {
      setArchiveExitDialog({ agentId, title: agentTitle(contextMenuAgent) })
      return
    }
    if (
      flags.unread === true
      && activeView === 'projects'
      && mainPaneMode === 'terminal'
      && activeTerminalIdRef.current === agentId
    ) {
      manuallyUnreadActiveAgentIdRef.current = agentId
    } else if (flags.unread === false && manuallyUnreadActiveAgentIdRef.current === agentId) {
      manuallyUnreadActiveAgentIdRef.current = null
    }
    if (flags.archived === true) archiveAgentOptimistically(agentId)
    else {
      void onUpdateAgentFlags(agentId, flags)
    }
    if (flags.archived !== true) focusAgentRow(agentId)
  }, [activeView, archiveAgentOptimistically, closeContextMenu, contextMenuAgent, focusAgentRow, mainPaneMode, onUpdateAgentFlags])

  const updateSidebarAgentFlags = useCallback((
    agent: Agent,
    flags: Partial<Pick<Agent, 'followUp' | 'pinned' | 'archived'>> & { requireIdle?: boolean },
  ) => {
    const agentId = agent.id
    closeContextMenu()
    if (flags.archived === true && agent.requiresProcessExitAcknowledgement === true) {
      setArchiveExitDialog({ agentId, title: agentTitle(agent) })
      return
    }
    if (flags.archived === true) {
      archiveAgentOptimistically(agentId, {
        ...(flags.requireIdle === true ? { requireIdle: true } : {}),
      })
    } else {
      void onUpdateAgentFlags(agentId, flags)
    }
    if (flags.archived !== true) focusAgentRow(agentId)
  }, [archiveAgentOptimistically, closeContextMenu, focusAgentRow, onUpdateAgentFlags])

  const reorderSidebarAgent = useCallback(async (
    agentId: string,
    beforeAgentId: string,
    afterAgentId: string,
  ) => {
    onReorderAgent(agentId, beforeAgentId, afterAgentId)
  }, [onReorderAgent])

  const reorderSidebarProject = useCallback(async (
    workspace: string,
    beforeWorkspace: string,
    afterWorkspace: string,
  ) => {
    await mutateProject({
      kind: 'reorder',
      workspace,
      beforeWorkspace,
      afterWorkspace,
      errorMessage: copy.reorderProjectFailed,
    })
  }, [copy.reorderProjectFailed, mutateProject])

  const restoreArchivedAgent = useCallback((agentId: string) => {
    pendingArchivedFocusAgentRef.current = null
    pendingRestoredFocusAgentRef.current = agentId
    onUpdateAgentFlags(agentId, { archived: false })
    clearSearch()
    onWorkspaceViewChange('projects')
    ;[120, 360, 720, 1200, 1800].forEach(delay => {
      window.setTimeout(() => {
        if (!shouldSkipProjectFocusRestore()) focusAgentRowNow(agentId)
      }, delay)
    })
  }, [clearSearch, focusAgentRowNow, onUpdateAgentFlags, onWorkspaceViewChange, shouldSkipProjectFocusRestore])

  const openArchivedAgent = useCallback((agentId: string) => {
    onOpenArchivedAgent(agentId)
  }, [onOpenArchivedAgent])

  const sessionResumeController = useResumeAgentSessionController({
    getActiveAgents: () => activeAgents.map(agent => ({
      id: agent.id,
      archived: agent.archived,
      providerSessionKey: agent.providerSessionKey,
      source: agent.source,
      status: agent.status,
      workspace: projectWorkspaceForAgent(agent),
    })),
    mountProject,
    applyProjectMembership,
    commitSessionMembership: ({ provider, sessionId, providerHomeId }) => {
      dispatchAgentSessionInventory({ type: 'session-resumed', provider, sessionId, providerHomeId: providerHomeId || '' })
      addMainPageAgentSession(provider, sessionId, providerHomeId || '')
    },
  })
  leaveAgentOpeningRef.current = () => {
    agentNavigationEpochRef.current += 1
    agentOpeningController.leave()
    setRetainedAgentSource(null)
    agentOpeningReturnRef.current = null
  }
  useEffect(() => { agentOpeningController.observeAgents() }, [agentOpeningController, agents])
  useEffect(() => {
    if (dialogOpen) leaveAgentOpeningRef.current()
  }, [dialogOpen])

  const beginAgentOpening = useCallback((target: Omit<AgentOpeningTarget, 'source'>, options?: WorkspaceActivationOptions) => {
    workspaceFileOpenRequestRef.current.invalidate()
    closeContextMenu()
    onCancelPendingTerminalOpen()
    const source = activeView === 'search' || activeView === 'history' ? activeView : 'projects'
    agentNavigationEpochRef.current += 1
    const targetIndex = visibleSearchTargets.findIndex(candidate => target.agentId
      ? candidate.kind === 'agent' && candidate.id === target.agentId
      : target.identity && candidate.kind === 'agent-session' && searchTargetHandle(candidate) === agentSessionId({ provider: target.identity.provider, id: target.identity.sessionId, providerHomeId: target.identity.providerHomeId }))
    agentOpeningReturnRef.current = {
      view: source,
      mode: mainPaneMode,
      scroll: document.querySelector<HTMLElement>('[data-testid="code-side-view-panel"]')?.scrollTop || 0,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      selection: targetIndex >= 0 ? targetIndex : searchSelectionIndex,
    }
    setRetainedAgentSource(source === 'projects' ? null : source)
    setSearchOpen(false)
    changeMainPaneMode('terminal')
    changeWorkspaceView('projects')
    if (options?.origin !== 'restore') closeSidebarForMobile()
    agentOpeningController.open({ ...target, source })
  }, [activeView, agentOpeningController, changeMainPaneMode, changeWorkspaceView, closeContextMenu, closeSidebarForMobile, mainPaneMode, onCancelPendingTerminalOpen, searchSelectionIndex, visibleSearchTargets])

  const resumeAgentSession = useCallback((provider: string, sessionId: string, providerHomeId = '', customTitle = '', sessionHint?: AgentSessionHistoryItem, options?: WorkspaceActivationOptions) => {
    const handle = agentSessionId({ provider, id: sessionId, providerHomeId })
    const session = sessionHint || [...searchableAgentSessions, ...historyAgentSessions, ...mainPageAgentSessions]
      .find(candidate => agentSessionId(candidate) === handle)
    const agent = agents.find(candidate => canonicalProviderSessionKey(candidate.providerSessionKey) === handle)
    beginAgentOpening({
      identity: { provider, sessionId, providerHomeId, customTitle },
      title: customTitle || session?.title || (agent ? agentTitle(agent) : sessionId),
      workspace: session ? agentSessionWorkingDirectory(session) : agent ? projectWorkspaceForAgent(agent) : '',
      focusTerminal: options?.focusTerminal,
    }, options)
  }, [agents, beginAgentOpening, historyAgentSessions, mainPageAgentSessions, searchableAgentSessions])
  const resumeStoppedAgent = useCallback((agentId: string) => {
    const agent = agents.find(candidate => candidate.id === agentId)
    if (readOnly || !agent || agent.archived || (agent.status !== 'stopped' && agent.status !== 'dead')) return
    const identity = agent.providerSessionTemporary !== true
      ? decodeProviderSessionKey(claimedAgentSessionHandle(agent)) : null
    if (identity
      && identity.provider === agent.providerSessionProvider
      && identity.providerHomeId === (agent.providerHomeId || 'default')
      && identity.sessionId === agent.providerSessionId) {
      resumeAgentSession(identity.provider, identity.sessionId, identity.providerHomeId)
    } else {
      setStoppedAgentResumeId(agent.id)
    }
  }, [agents, readOnly, resumeAgentSession])
  const resumeStoppedAgentSelection = useCallback((session: AgentSessionHistoryItem) => {
    const agent = agents.find(candidate => candidate.id === stoppedAgentResumeId)
    if (readOnly || !agent || agent.archived || (agent.status !== 'stopped' && agent.status !== 'dead')
      || !isStoppedAgentResumeCandidate(agent, session)) return
    setStoppedAgentResumeId(null)
    resumeAgentSession(session.provider, session.id, session.providerHomeId || 'default', '', session)
  }, [agents, readOnly, resumeAgentSession, stoppedAgentResumeId])
  const archiveStoppedAgent = useCallback((agentId: string) => {
    const agent = agents.find(candidate => candidate.id === agentId)
    if (readOnly || !agent || agent.archived || (agent.status !== 'stopped' && agent.status !== 'dead')) return
    updateSidebarAgentFlags(agent, { archived: true })
  }, [agents, readOnly, updateSidebarAgentFlags])
  resumeAgentSessionRef.current = resumeAgentSession
  openAgentTargetRef.current = (agentId, options) => {
    if (resumeColdAgentFromUserActivation(agentId, options)) return
    const agent = agents.find(candidate => candidate.id === agentId)
    if (!agent) return
    beginAgentOpening({ agentId, title: agentTitle(agent), workspace: projectWorkspaceForAgent(agent), focusTerminal: options?.focusTerminal,
      ...(agent.providerSessionProvider && agent.providerSessionId && !agent.providerSessionTemporary
        ? { identity: { provider: agent.providerSessionProvider, sessionId: agent.providerSessionId, providerHomeId: agent.providerHomeId } } : {}),
    }, options)
  }

  const backFromAgentOpening = useCallback(() => {
    const source = agentOpeningReturnRef.current
    if (!source) return
    const epoch = ++agentNavigationEpochRef.current
    agentOpeningController.leave()
    setRetainedAgentSource(null)
    agentOpeningReturnRef.current = null
    changeMainPaneMode(source.mode)
    changeWorkspaceView(source.view)
    if (source.view === 'search') {
      setSearchOpen(true)
      setSearchSelectionIndex(source.selection)
    }
    window.requestAnimationFrame(() => {
      // A single explicit return owns restoration; a later navigation wins.
      if (agentNavigationEpochRef.current !== epoch) return
      const panel = document.querySelector<HTMLElement>('[data-testid="code-side-view-panel"]:not([hidden])')
      if (!panel) return
      panel.scrollTop = source.scroll
      const focus = source.focus?.isConnected ? source.focus : panel.querySelector<HTMLElement>('input, button')
      focus?.focus({ preventScroll: true })
    })
  }, [agentOpeningController, changeMainPaneMode, changeWorkspaceView])

  const continueArchivedRun = useCallback((entry: TaskHistoryEntry) => {
    const resumedSession = resumedSessionFromHistoryRunSource(entry.source)
    if (resumedSession) {
      resumeAgentSession(resumedSession.provider, resumedSession.sessionId, resumedSession.providerHomeId, entry.customTitle || '')
      return
    }

    onNewAgent(projectWorkspaceForHistoryRun(entry), entry.command || undefined, null, { initialCustomTitle: entry.customTitle || undefined })
  }, [onNewAgent, resumeAgentSession])

  const openOptionsMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!isCompactViewport()) {
      event.preventDefault()
      event.stopPropagation()
      closeContextMenu()
      setSettingsPanelOpen(true)
      return
    }
    const menuAgent = !readOnly && !agentOpeningBusy && activeView === 'projects'
      && !showFileEditor && mainPaneMode === 'terminal' ? activeAgent : null
    openOptionsContextMenu(event, menuAgent?.id)
  }, [activeAgent, activeView, agentOpeningBusy, closeContextMenu, mainPaneMode, openOptionsContextMenu, readOnly, showFileEditor])

  const shareCurrentView = useCallback(() => {
    closeContextMenu()
    createMobileShareLink(workspaceShareTargetWithCurrentReadingAnchor(shareTarget))
  }, [closeContextMenu, createMobileShareLink, shareTarget])

  const updateLanguagePreference = useCallback((language: UiPreferences['language']) => {
    closeContextMenu()
    onUpdateUiPreferences({ language })
  }, [closeContextMenu, onUpdateUiPreferences])

  const updateAppearancePreference = useCallback((appearance: UiPreferences['appearance']) => {
    closeContextMenu()
    onUpdateUiPreferences({ appearance })
  }, [closeContextMenu, onUpdateUiPreferences])

  const openSettingsPanel = useCallback(() => {
    closeContextMenu()
    setSettingsPanelOpen(true)
  }, [closeContextMenu])

  const openSettingsFromSidebar = useCallback((event: ReactMouseEvent<HTMLElement>, section?: 'updates') => {
    event.preventDefault()
    event.stopPropagation()
    closeContextMenu()
    setSettingsPanelOpen(section ?? true)
  }, [closeContextMenu])

  const previewPetAppearanceFromSettings = useCallback((appearance: PetAppearance) => {
    setSettingsPanelOpen(false)
    if (isMobileNavigationViewport()) autoCollapseSidebar()
    requestPetAppearancePreview(appearance, {
      onEnd: () => setSettingsPanelOpen(true),
    })
  }, [autoCollapseSidebar])

  const optionsMenuEntries = useMemo<ContextMenuEntry[]>(() => {
    if (isCompactViewport()) {
      return compactContextMenuEntries([
        {
          type: 'item',
          id: 'options-mobile-share',
          label: copy.sharePage,
          icon: 'share',
          ariaLabel: copy.sharePage,
          onSelect: shareCurrentView,
        },
        {
          type: 'item',
          id: 'options-mobile-settings',
          label: copy.openSettings,
          icon: 'settings',
          onSelect: openSettingsPanel,
        },
      ])
    }
    return compactContextMenuEntries([
    {
      type: 'item',
      id: 'options-appearance-system',
      label: appearanceOptionDisplayLabel(copy.appearanceSystem),
      ariaLabel: copy.appearanceSystem,
      checked: uiPreferences.appearance === 'system',
      onSelect: () => updateAppearancePreference('system'),
    },
    {
      type: 'item',
      id: 'options-appearance-light',
      label: appearanceOptionDisplayLabel(copy.appearanceLight),
      ariaLabel: copy.appearanceLight,
      checked: uiPreferences.appearance === 'light',
      onSelect: () => updateAppearancePreference('light'),
    },
    {
      type: 'item',
      id: 'options-appearance-dark',
      label: appearanceOptionDisplayLabel(copy.appearanceDark),
      ariaLabel: copy.appearanceDark,
      checked: uiPreferences.appearance === 'dark',
      onSelect: () => updateAppearancePreference('dark'),
    },
    {
      type: 'item',
      id: 'options-appearance-paper',
      label: appearanceOptionDisplayLabel(copy.appearancePaper),
      ariaLabel: copy.appearancePaper,
      checked: uiPreferences.appearance === 'paper',
      onSelect: () => updateAppearancePreference('paper'),
    },
    { type: 'separator', id: 'options-appearance-language-separator' },
    {
      type: 'item',
      id: 'options-language-en',
      label: languageOptionDisplayLabel(copy.languageEnglish),
      ariaLabel: copy.languageEnglish,
      checked: uiPreferences.language === 'en',
      onSelect: () => updateLanguagePreference('en'),
    },
    {
      type: 'item',
      id: 'options-language-zh',
      label: languageOptionDisplayLabel(copy.languageChinese),
      ariaLabel: copy.languageChinese,
      checked: uiPreferences.language === 'zh',
      onSelect: () => updateLanguagePreference('zh'),
    },
    { type: 'separator', id: 'options-settings-separator' },
    {
      type: 'item',
      id: 'options-open-settings',
      label: copy.openSettings,
      ariaLabel: copy.openSettings,
      onSelect: openSettingsPanel,
    },
    ])
  }, [
    copy.appearanceDark,
    copy.appearanceLight,
    copy.appearancePaper,
    copy.appearanceSystem,
    copy.languageChinese,
    copy.languageEnglish,
    copy.openSettings,
    copy.sharePage,
    openSettingsPanel,
    shareCurrentView,
    uiPreferences.appearance,
    uiPreferences.language,
    updateAppearancePreference,
    updateLanguagePreference,
  ])

  const persistAgentLaunchProfile = useCallback((provider: ComposerProfileProvider, updates: Record<string, string>) => {
    launchSettingsPendingWritesRef.current += 1
    fetch(appPath('/api/settings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agentLaunchProfiles: {
          [provider]: updates,
        },
      }),
    }).catch(() => {}).finally(() => {
      launchSettingsPendingWritesRef.current -= 1
      launchSettingsWriteRevisionRef.current += 1
    })
  }, [])

  const commitComposerProviderProfile = useCallback((
    provider: ComposerProfileProvider,
    profile: ComposerProviderProfile,
    scope: ComposerProfileSettingsScope,
  ) => {
    launchSettingsWriteRevisionRef.current += 1
    setComposerProviderProfiles(current => ({
      ...current,
      [provider]: profile,
    }))
    persistAgentLaunchProfile(provider, composerProfileSettingsPatch(provider, profile, scope))
  }, [persistAgentLaunchProfile])

  const commitOrApplyComposerProviderProfile = useCallback((
    provider: ComposerProfileProvider,
    profile: ComposerProviderProfile,
  ) => {
    if (
      activeAgent
      && composerAgentKind === provider
      && activeAgent.runtimeBinding.kind === 'terminal'
      && activeAgent.providerCapabilities?.terminalProfile === true
    ) {
      void applyCodexTerminalProfile(
        activeAgent,
        profile.model,
        profile.reasoningEffort,
        profile.serviceTier,
      ).then(applied => {
        if (applied) commitComposerProviderProfile(provider, profile, 'model')
      })
      return
    }
    commitComposerProviderProfile(provider, profile, 'model')
  }, [activeAgent, applyCodexTerminalProfile, commitComposerProviderProfile, composerAgentKind])

  const updatePermissionMode = useCallback((mode: string) => {
    if (permissionSwitchingAgentId) return
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderPermissionMode(
      provider,
      composerProviderProfiles[provider],
      mode,
    )
    commitComposerProviderProfile(provider, profile, 'permission')
    if (activeAgent) {
      setCopyNotice({ id: Date.now(), kind: 'success', message: copy.permissionProfileRestarting })
      void onUpdateAgentFlags(activeAgent.id, { launchPermissionMode: profile.permissionMode })
    }
    closeActiveComposerMenus()
    focusComposerTextarea()
  }, [activeAgent, closeActiveComposerMenus, commitComposerProviderProfile, composerAgentKind, composerProviderProfiles, copy.permissionProfileRestarting, focusComposerTextarea, onUpdateAgentFlags, permissionSwitchingAgentId])

  const updateAgentRuntimeMode = useCallback((agentId: string, mode: 'terminal' | 'chat') => {
    if (permissionSwitchingAgentId) return
    setCopyNotice({ id: Date.now(), kind: 'success', message: copy.runtimeModeRestarting })
    void onUpdateAgentFlags(agentId, { agentRuntimeMode: mode })
  }, [copy.runtimeModeRestarting, onUpdateAgentFlags, permissionSwitchingAgentId])

  const switchContextMenuAgentRuntime = useCallback((agentId: string, mode: 'terminal' | 'chat') => {
    const agent = activeAgents.find(item => item.id === agentId)
    if (permissionSwitchingAgentId || !canSwitchAgentRuntime(agent) || isAgentTurnActive(agent)) return
    closeContextMenu()
    updateAgentRuntimeMode(agentId, mode)
  }, [activeAgents, closeContextMenu, permissionSwitchingAgentId, updateAgentRuntimeMode])

  const updateAgentModel = useCallback((model: string) => {
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderModel(provider, editableComposerProfile, model, codexModelOptions)
    closeActiveComposerMenus()
    focusComposerTextarea()
    commitOrApplyComposerProviderProfile(provider, profile)
  }, [closeActiveComposerMenus, codexModelOptions, commitOrApplyComposerProviderProfile, composerAgentKind, editableComposerProfile, focusComposerTextarea])

  const updateAgentModelProfile = useCallback((model: string, effort: string) => {
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderModelProfile(
      provider,
      editableComposerProfile,
      model,
      effort,
      codexModelOptions,
    )
    if (!profile) return
    commitOrApplyComposerProviderProfile(provider, profile)
  }, [codexModelOptions, commitOrApplyComposerProviderProfile, composerAgentKind, editableComposerProfile])

  const updateAgentReasoningEffort = useCallback((effort: string) => {
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderReasoningEffort(provider, editableComposerProfile, effort)
    closeActiveComposerMenus()
    focusComposerTextarea()
    commitOrApplyComposerProviderProfile(provider, profile)
  }, [closeActiveComposerMenus, commitOrApplyComposerProviderProfile, composerAgentKind, editableComposerProfile, focusComposerTextarea])

  const updateAgentServiceTier = useCallback((tier: string) => {
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderServiceTier(provider, editableComposerProfile, tier)
    if (!profile) return
    closeActiveComposerMenus()
    focusComposerTextarea()
    commitOrApplyComposerProviderProfile(provider, profile)
  }, [closeActiveComposerMenus, commitOrApplyComposerProviderProfile, composerAgentKind, editableComposerProfile, focusComposerTextarea])

  const updateAgentServiceTierInline = useCallback((tier: string) => {
    if (!isComposerProfileProvider(composerAgentKind)) return
    const provider = composerAgentKind
    const profile = selectComposerProviderServiceTier(provider, editableComposerProfile, tier)
    if (!profile) return
    commitOrApplyComposerProviderProfile(provider, profile)
  }, [commitOrApplyComposerProviderProfile, composerAgentKind, editableComposerProfile])

  const toggleSpeechInput = useCallback(() => {
    if (speechListening) {
      recognitionRef.current?.stop()
      recognitionRef.current = null
      setSpeechListening(false)
      return
    }

    const targetComposerKey = activeComposerKey
    if (!targetComposerKey) return

    const mobileComposerFallback = isTouchInputViewport()
    const nativeMobileDictation = shouldUseNativeMobileDictation()
    const SpeechRecognition = speechSupported && !nativeMobileDictation
      ? (window as WindowWithSpeechRecognition).SpeechRecognition
        || (window as WindowWithSpeechRecognition).webkitSpeechRecognition
      : null
    if (!SpeechRecognition) {
      if (shouldUseNativeMobileDictation() || mobileComposerFallback) focusComposerTextarea()
      setSpeechListening(false)
      return
    }

    const recognition = new SpeechRecognition()
    let recognitionStopTimer: number | null = null
    const clearRecognitionStopTimer = () => {
      if (recognitionStopTimer === null) return
      window.clearTimeout(recognitionStopTimer)
      recognitionStopTimer = null
    }
    const stopRecognitionIfCurrent = () => {
      if (recognitionRef.current !== recognition) return
      try {
        recognition.stop()
      } catch {
        setSpeechListening(false)
        recognitionRef.current = null
      }
    }
    recognition.continuous = false
    recognition.interimResults = false
    recognition.lang = uiPreferences.language === 'zh' ? 'zh-CN' : (navigator.language || 'en-US')
    recognition.onresult = event => {
      let transcript = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        transcript += event.results[index]?.[0]?.transcript ?? ''
      }
      if (!transcript.trim()) return
      updateComposerStateForKey(targetComposerKey, state => {
        const separator = state.draft && !/\s$/.test(state.draft) ? ' ' : ''
        return {
          ...state,
          draft: `${state.draft}${separator}${transcript.trim()}`,
        }
      })
      focusComposerTextarea()
    }
    recognition.onerror = () => {
      clearRecognitionStopTimer()
      setSpeechListening(false)
    }
    recognition.onspeechend = stopRecognitionIfCurrent
    recognition.onaudioend = stopRecognitionIfCurrent
    recognition.onend = () => {
      clearRecognitionStopTimer()
      setSpeechListening(false)
      recognitionRef.current = null
    }
    recognitionRef.current = recognition
    setSpeechListening(true)
    try {
      recognition.start()
      recognitionStopTimer = window.setTimeout(stopRecognitionIfCurrent, 60_000)
    } catch {
      clearRecognitionStopTimer()
      recognitionRef.current = null
      setSpeechListening(false)
      if (mobileComposerFallback) focusComposerTextarea()
    }
  }, [activeComposerKey, focusComposerTextarea, speechListening, speechSupported, uiPreferences.language, updateComposerStateForKey])

  const toggleContextProjectPinned = useCallback(async () => {
    if (!contextMenuProject?.workspace) return
    const projectId = contextMenuProject.id
    const workspace = contextMenuProject.workspace
    closeContextMenu()
    void mutateProject({
      kind: 'pin',
      workspace,
      pinned: !contextMenuProject.pinned,
      errorMessage: copy.copyFailed,
    })
    focusProjectTitle(projectId)
  }, [closeContextMenu, contextMenuProject, copy.copyFailed, focusProjectTitle, mutateProject])

  const revealContextProject = useCallback(async () => {
    if (!contextMenuProject?.workspace) return
    const projectId = contextMenuProject.id
    const rootId = projectFilesWorkspaceId(contextMenuProject.workspace)
    closeContextMenu()
    try {
      const response = await fetch(appPath('/api/projects/reveal'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootId }),
      })
      const result = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(result?.error || copy.revealInFinderFailed)
    } catch (error) {
      setCopyNotice({
        id: Date.now(),
        kind: 'error',
        message: error instanceof Error ? error.message : copy.revealInFinderFailed,
      })
    }
    focusProjectTitle(projectId)
  }, [closeContextMenu, contextMenuProject, copy.revealInFinderFailed, focusProjectTitle])

  const openCreatedWorktreeProject = useCallback((workspace: string) => {
    setLastProjectWorkspace(workspace)
    setCollapsedProjectIds(previous => {
      const next = new Set(previous)
      next.delete(workspace)
      return next
    })
    onWorkspaceViewChange('projects')
    focusProjectTitle(workspace)
  }, [onWorkspaceViewChange, focusProjectTitle])
  const worktreeCreation = useWorktreeCreation((workspace, open) => {
    setCopyNotice({ id: Date.now(), kind: 'success', message: copy.permanentWorktreeCreated })
    if (open) openCreatedWorktreeProject(workspace)
  }, readOnly)
  const worktreeCreationOpen = Boolean(worktreeCreation.target)
  const createContextProjectPermanentWorktree = useCallback(() => {
    if (!contextMenuProject?.workspace) return
    worktreeCreation.open({ workspace: contextMenuProject.workspace, name: contextMenuProject.name })
    worktreeCreation.returnFocusRef.current = [...(projectListRef.current?.querySelectorAll<HTMLElement>('[data-testid="code-project-title"]') ?? [])]
      .find(title => title.dataset.projectId === contextMenuProject.id) || null
    closeContextMenu()
  }, [closeContextMenu, contextMenuProject, worktreeCreation])

  const markContextProjectRead = useCallback(() => {
    if (!contextMenuProject) return
    const projectId = contextMenuProject.id
    contextMenuProject.agents.forEach(agent => {
      if (agentWithCurrentLiveState(agent).unread) markAgentReadIfNeeded(agent.id, true)
    })
    closeContextMenu()
    focusProjectTitle(projectId)
  }, [closeContextMenu, contextMenuProject, focusProjectTitle, markAgentReadIfNeeded])

  const archiveContextProject = useCallback(() => {
    if (!contextMenuProject) return

    const targets = projectArchiveTargets(
      contextMenuProject,
      sidebarAgentSessions,
      new Set(projectMenu?.protectedAgentIds ?? []),
    )
    if (targets.agentIds.length === 0 && targets.sessionHandles.length === 0) {
      closeContextMenu()
      focusProjectTitle(contextMenuProject.id)
      return
    }

    targets.agentIds.forEach(agentId => archiveAgentOptimistically(agentId))
    removeMainPageAgentSessions(targets.sessionHandles)

    pendingArchivedFocusAgentRef.current = null
    closeContextMenu()
    focusProjectTitle(contextMenuProject.id)
  }, [archiveAgentOptimistically, closeContextMenu, focusProjectTitle, sidebarAgentSessions, contextMenuProject, projectMenu?.protectedAgentIds, removeMainPageAgentSessions])

  const buildProjectRemovalPlan = useCallback((project: ProjectGroup): ProjectRemovalPlan => ({
    workspace: project.workspace,
    agents: project.agents
      .filter(agent => !agent.isMain)
      .map(agent => ({
        id: agent.id,
        acknowledgeUnprovenAcpExit: agent.requiresProcessExitAcknowledgement === true,
      })),
    sessionHandles: Array.from(new Set(project.agentSessions.map(agentSessionId))),
    files: projectOpenFiles(project.workspace).map(file => ({
      agentId: file.agentId,
      filePath: file.file.path,
      workspaceRoot: file.workspaceRoot,
    })),
  }), [projectOpenFiles])

  const removeContextProject = useCallback(async () => {
    if (!contextMenuProject || contextMenuProject.hasMain) return
    if (!projectAgentInventoryComplete(contextMenuProject)) {
      closeContextMenu()
      setCopyNotice({ id: Date.now(), kind: 'error', message: copy.removeProjectInventoryUnavailable })
      focusProjectTitle(contextMenuProject.id)
      return
    }

    const plan = buildProjectRemovalPlan(contextMenuProject)
    closeContextMenu()
    if (plan.agents.length > 0 || plan.sessionHandles.length > 0 || plan.files.length > 0) {
      setRemoveProjectDialog({
        projectId: contextMenuProject.id,
        workspace: contextMenuProject.workspace,
        name: contextMenuProject.name,
        busy: false,
      })
      return
    }

    const outcome = await mutateProject({
      kind: 'remove',
      workspace: contextMenuProject.workspace,
      errorMessage: copy.removeProjectFailed,
    })
    if (outcome.status === 'succeeded') restoreProjectListFocusRef.current = 'list'
    else focusProjectTitle(contextMenuProject.id)
  }, [buildProjectRemovalPlan, closeContextMenu, contextMenuProject, copy.removeProjectFailed, copy.removeProjectInventoryUnavailable, focusProjectTitle, mutateProject, projectAgentInventoryComplete])

  const closeRemoveProjectDialog = useCallback((restoreFocus = true) => {
    if (!removeProjectDialog || removeProjectDialog.busy) return
    const projectId = removeProjectDialog.projectId
    setRemoveProjectDialog(null)
    if (restoreFocus) focusProjectTitle(projectId)
  }, [focusProjectTitle, removeProjectDialog])

  const submitRemoveProjectDialog = useCallback(async () => {
    if (!removeProjectDialog || removeProjectDialog.busy) return
    const project = projectListProjects.find(candidate => candidate.workspace === removeProjectDialog.workspace)
    if (project && !projectAgentInventoryComplete(project)) {
      setCopyNotice({ id: Date.now(), kind: 'error', message: copy.removeProjectInventoryUnavailable })
      return
    }

    const plan = project
      ? buildProjectRemovalPlan(project)
      : { workspace: removeProjectDialog.workspace, agents: [], sessionHandles: [], files: [] }
    setRemoveProjectDialog(current => current ? { ...current, busy: true } : current)
    const outcome = await executeProjectRemoval(plan, {
      archiveAgent: async agent => {
        const result = await onUpdateAgentFlags(agent.id, {
          archived: true,
          ...(agent.acknowledgeUnprovenAcpExit
            ? { acknowledgeUnprovenAcpExit: true }
            : {}),
        })
        const archived = result === true || (
          typeof result === 'object'
          && result !== null
          && result.archived === true
        )
        if (!archived) return false
        discardAcpTranscriptSession(agent.id)
        discardAcpSessionState(agent.id)
        setOptimisticallyArchivedAgentIds(previous => (
          previous.has(agent.id) ? previous : new Set(previous).add(agent.id)
        ))
        return true
      },
      archiveSessions: removeMainPageAgentSessions,
      closeFiles: closeOpenWorkspaceFiles,
      removeProject: workspace => mutateProject({
        kind: 'remove',
        workspace,
        errorMessage: copy.removeProjectFailed,
      }),
    })

    if (outcome.status === 'succeeded') {
      setRemoveProjectDialog(null)
      restoreProjectListFocusRef.current = 'list'
      return
    }

    const message = {
      'archive-agents': copy.removeProjectArchiveAgentsFailed,
      'archive-sessions': copy.removeProjectArchiveSessionsFailed,
      'close-files': copy.removeProjectCloseFilesFailed,
      'remove-project': copy.removeProjectFailed,
    }[outcome.stage]
    setCopyNotice({ id: Date.now(), kind: 'error', message })
    setRemoveProjectDialog(current => current ? { ...current, busy: false } : current)
  }, [buildProjectRemovalPlan, closeOpenWorkspaceFiles, copy.removeProjectArchiveAgentsFailed, copy.removeProjectArchiveSessionsFailed, copy.removeProjectCloseFilesFailed, copy.removeProjectFailed, copy.removeProjectInventoryUnavailable, mutateProject, onUpdateAgentFlags, projectAgentInventoryComplete, projectListProjects, removeMainPageAgentSessions, removeProjectDialog])

  const deleteContextWorktree = useCallback(() => {
    if (!contextMenuProject) return
    closeContextMenu()
    setDeleteWorktreeDialog({
      projectId: contextMenuProject.id,
      workspace: contextMenuProject.workspace,
      sessionHandles: contextMenuProject.agentSessions.map(agentSessionId),
    })
  }, [closeContextMenu, contextMenuProject])

  const closeDeleteWorktreeDialog = useCallback((restoreFocus = true) => {
    const projectId = deleteWorktreeDialog?.projectId
    setDeleteWorktreeDialog(null)
    if (restoreFocus && projectId) focusProjectTitle(projectId)
  }, [deleteWorktreeDialog?.projectId, focusProjectTitle])

  const submitDeleteWorktreeDialog = useCallback(async () => {
    if (!deleteWorktreeDialog) return
    const dialog = deleteWorktreeDialog
    const result = await onDeleteForkWorktreeProject(dialog.workspace, { force: true })
    if (result.deleted) {
      removeMainPageAgentSessions([...dialog.sessionHandles, ...(result.removedMainPageSessionKeys ?? [])])
      restoreProjectListFocusRef.current = 'list'
      setDeleteWorktreeDialog(null)
    }
  }, [deleteWorktreeDialog, onDeleteForkWorktreeProject, removeMainPageAgentSessions])

  const handleComposerMenuKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const targetButton = event.target instanceof Element
      ? event.target.closest('button')
      : null
    const currentIndex = buttons.findIndex(button => button === targetButton || button === document.activeElement)

    if (event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      const focusTarget = approvalMenuOpen
        ? '[data-testid="code-composer-model-picker"]'
        : modelMenuOpen
          ? (isMobileNavigationViewport() ? '[data-testid="code-composer-send"]' : '[data-testid="code-composer-mic"]')
          : '[data-testid="code-composer-approval"]'
      closeActiveComposerMenus()
      window.requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(focusTarget)?.focus({ preventScroll: true })
      })
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const nextIndex = currentIndex === -1
        ? (direction > 0 ? 0 : buttons.length - 1)
        : (currentIndex + direction + buttons.length) % buttons.length
      buttons[nextIndex]?.focus()
      return
    }

    if (event.key === 'Home') {
      event.preventDefault()
      event.stopPropagation()
      buttons[0]?.focus()
      return
    }

    if (event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      buttons[buttons.length - 1]?.focus()
    }
  }, [approvalMenuOpen, closeActiveComposerMenus, modelMenuOpen])

  const closeComposerMenuOnBlur = useCallback((event: ReactFocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget
    if (!nextTarget) return
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
    if (nextTarget instanceof Element && nextTarget.closest('.code-composer')) return
    closeActiveComposerMenus()
  }, [closeActiveComposerMenus])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || interactionLayerOwnsEscape(event)) return
      if (dialogOpen || worktreeCreationOpen) return

      const target = event.target
      if (
        mobileNavigationModalOpen
        && target instanceof HTMLElement
        && target.closest('[data-testid="code-sidebar"]')
      ) return
      if (contextMenu) {
        if (handleContextMenuNavigation(event, contextMenuRef.current)) return
        if (
          event.key.length === 1
          || event.key === 'Tab'
          || event.key === 'ArrowDown'
          || event.key === 'ArrowUp'
          || event.key === 'Home'
          || event.key === 'End'
        ) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
      }

      if (renameDialog || archiveExitDialog || removeProjectDialog || deleteWorktreeDialog) {
        if (!isOverlayShortcutTarget(target)) {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }

      const workspaceNavigationDirection = keyboardShortcutsEnabled
        ? workspaceNavigationShortcutDirection(event)
        : null
      if (workspaceNavigationDirection) {
        consumeWorkspaceNavigationShortcut(event)
        navigateWorkspaceHistory(workspaceNavigationDirection)
        return
      }

      if (
        isReopenClosedEditorShortcut(event)
        && !isOverlayShortcutTarget(target)
      ) {
        event.preventDefault()
        event.stopPropagation()
        reopenLastClosedWorkspaceFile()
        return
      }

      if (
        (event.ctrlKey || event.metaKey)
        && event.key.toLowerCase() === 'p'
        && !event.altKey
        && !event.shiftKey
        && !renameDialog
        && !archiveExitDialog
        && !removeProjectDialog
        && !deleteWorktreeDialog
        && !isOverlayShortcutTarget(target)
        && !isNativeTextEditingShortcutTarget(target)
        && !isTerminalShortcutTarget(target)
      ) {
        const targetProjectFileSearchId = projectFileSearchIdForShortcutTarget(target) ?? projectFileSearchId
        if (!targetProjectFileSearchId) return
        event.preventDefault()
        focusWorkspaceFilesSearch(targetProjectFileSearchId)
        return
      }

      const isTypingTarget = isTextEditingShortcutTarget(target)
      if (isTypingTarget || isTerminalShortcutTarget(target)) return
      if (isOverlayShortcutTarget(target) && event.key !== 'Escape') return
      if (
        event.key === 'Escape'
        && target instanceof HTMLElement
        && target.closest('.code-plugin-detail-dialog')
      ) return

      if (event.key === 'Escape' && (plusMenuOpen || approvalMenuOpen || modelMenuOpen)) {
        event.preventDefault()
        closeActiveComposerMenus()
        focusComposerTextarea()
        return
      }

      if (event.key === 'Escape' && mobileShareTicket) return

      if (event.key === 'Escape' && activeView !== 'projects') {
        event.preventDefault()
        closeContextMenu()
        clearSearch()
        onWorkspaceViewChange('projects')
        restoreProjectListFocusRef.current = 'active-force'
        return
      }

      if (event.key === 'Escape' && contextMenu) {
        event.preventDefault()
        closeContextMenuAndRestoreFocus()
        return
      }

      if (!keyboardShortcutsEnabled) return

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        toggleSidebar()
        return
      }

      if (
        event.key === '/'
        && !event.ctrlKey
        && !event.metaKey
        && !event.altKey
        && !event.shiftKey
      ) {
        event.preventDefault()
        openSearch()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [activeView, approvalMenuOpen, archiveExitDialog, clearSearch, closeActiveComposerMenus, closeContextMenu, closeContextMenuAndRestoreFocus, contextMenu, contextMenuRef, deleteWorktreeDialog, dialogOpen, worktreeCreationOpen, focusComposerTextarea, focusWorkspaceFilesSearch, handleContextMenuNavigation, keyboardShortcutsEnabled, mobileNavigationModalOpen, mobileShareTicket, modelMenuOpen, navigateWorkspaceHistory, onWorkspaceViewChange, openSearch, plusMenuOpen, projectFileSearchId, projectFileSearchIdForShortcutTarget, removeProjectDialog, renameDialog, reopenLastClosedWorkspaceFile, toggleSidebar])

  useEffect(() => {
    const dialog = renameDialogStateRef.current
    if (!dialog) return
    const initialTitle = dialog.title
    let initializedSelection = false
    const focusRenameInput = () => {
      const input = renameInputRef.current
      if (!input) return
      const activeElement = document.activeElement
      if (activeElement !== input && !renameDialogRef.current?.contains(activeElement)) {
        input.focus()
      }
      if (!initializedSelection && document.activeElement === input && input.value === initialTitle) {
        initializedSelection = true
        if (dialog.kind === 'project') {
          const cursorPosition = input.value.length
          input.setSelectionRange(cursorPosition, cursorPosition)
          return
        }
        input.select()
      }
    }
    return scheduleFocusRetries(focusRenameInput, { delays: [0, 80, 180, 360] })
  }, [renameDialogIdentity])

  useEffect(() => {
    if (!archiveExitDialog) return
    const focusCancelButton = () => {
      if (archiveExitDialogRef.current?.contains(document.activeElement)) return
      archiveExitCancelButtonRef.current?.focus()
    }
    return scheduleFocusRetries(focusCancelButton, { runNow: false, delays: [180] })
  }, [archiveExitDialog])

  useEffect(() => {
    if (!removeProjectDialog || removeProjectDialog.busy) return
    const focusCancelButton = () => {
      if (removeProjectDialogRef.current?.contains(document.activeElement)) return
      removeProjectCancelButtonRef.current?.focus()
    }
    return scheduleFocusRetries(focusCancelButton, { runNow: false, delays: [180] })
  }, [removeProjectDialog])

  useEffect(() => {
    if (!deleteWorktreeDialog) return
    const focusCancelButton = () => {
      if (deleteWorktreeDialogRef.current?.contains(document.activeElement)) return
      deleteWorktreeCancelButtonRef.current?.focus()
    }
    return scheduleFocusRetries(focusCancelButton, { runNow: false, delays: [180] })
  }, [deleteWorktreeDialog])

  useEffect(() => {
    if (!copyNotice) return
    const timer = window.setTimeout(() => setCopyNotice(null), 1700)
    return () => window.clearTimeout(timer)
  }, [copyNotice])

  useEffect(() => {
    if (!archivedSessionNotice || archivedSessionNotice.busy) return
    const noticeId = archivedSessionNotice.id
    const timer = window.setTimeout(() => {
      setArchivedSessionNotice(current => current?.id === noticeId ? null : current)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [archivedSessionNotice])

  useEffect(() => clearArchiveUndoReconciliation, [clearArchiveUndoReconciliation])

  useInteractionLayer({
    enabled: plusMenuOpen || approvalMenuOpen || modelMenuOpen,
    elements: () => [plusMenuRef, approvalMenuRef, modelMenuRef].map(ref => ref.current?.closest('.code-composer-menu-anchor')),
    onDismiss: reason => {
      closeActiveComposerMenus()
      if (reason !== 'outside-pointer') focusComposerTextarea()
    },
  })

  useLayoutEffect(() => {
    if (!modelMenuOpen) return
    const selector = modelPickerPane === 'model'
      ? '.code-model-submenu .code-model-option.selected'
      : modelPickerPane === 'speed'
        ? '.code-speed-submenu .code-model-option.selected'
        : '.code-model-picker-menu > .code-model-option.selected'
    const selectedButton = modelMenuRef.current?.querySelector<HTMLButtonElement>(selector)
    const firstButton = modelMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    ;(selectedButton ?? firstButton)?.focus({ preventScroll: true })
  }, [modelMenuOpen, modelPickerPane])

  useLayoutEffect(() => {
    if (!plusMenuOpen) return
    plusMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [plusMenuOpen])

  useLayoutEffect(() => {
    if (!approvalMenuOpen) return
    const selectedButton = approvalMenuRef.current?.querySelector<HTMLButtonElement>('.code-approval-option.selected')
    const firstButton = approvalMenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    ;(selectedButton ?? firstButton)?.focus({ preventScroll: true })
  }, [approvalMenuOpen])

  useEffect(() => {
    if (!pageVisible) return undefined
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [pageVisible])

  useEffect(() => {
    const speechViewportQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    const updateSpeechSupported = () => {
      const SpeechRecognition = (window as WindowWithSpeechRecognition).SpeechRecognition
        || (window as WindowWithSpeechRecognition).webkitSpeechRecognition
      setSpeechSupported(Boolean(SpeechRecognition) && !shouldUseNativeMobileDictation())
    }
    updateSpeechSupported()
    speechViewportQuery.addEventListener('change', updateSpeechSupported)

    return () => {
      speechViewportQuery.removeEventListener('change', updateSpeechSupported)
      recognitionRef.current?.stop()
      recognitionRef.current = null
    }
  }, [])

  useEffect(() => loadGlobalSettings(), [loadGlobalSettings])

  useEffect(() => {
    const handleAgentHomesSaved = () => {
      loadGlobalSettings()
      loadAgentSessions()
      void loadAgentLaunchOptions()
    }
    window.addEventListener('farming-agent-homes-saved', handleAgentHomesSaved)
    return () => window.removeEventListener('farming-agent-homes-saved', handleAgentHomesSaved)
  }, [loadAgentLaunchOptions, loadAgentSessions, loadGlobalSettings])
  useEffect(() => {
    scheduleAgentSessionsBackgroundLoad()
  }, [scheduleAgentSessionsBackgroundLoad])

  useEffect(() => {
    autoSizeComposerTextarea()
  }, [autoSizeComposerTextarea, activeComposerKey, composerMode, draft])

  useEffect(() => {
    // ACP and history have their own menus, independent of the provider's
    // terminal controls. A runtime refresh must not discard a selected Goal.
    if (activeAcpRuntime || historyChat) return
    if (activeAgentCapabilities.composer.permissionMode || activeAgentCapabilities.composer.modelPicker) return
    updateActiveComposerState(state => {
      const closed = closeComposerMenusForState(state)
      if (activeAgentCapabilities.composer.plusMenu || closed.mode === 'default') return closed
      return { ...closed, mode: 'default' }
    })
  }, [activeAcpRuntime, activeAgentCapabilities, historyChat, updateActiveComposerState])

  useEffect(() => {
    if (activeView !== 'search' && searchOpen) {
      clearSearch()
    }

    if (activeView !== 'projects') closeActiveComposerMenus()
  }, [activeView, clearSearch, closeActiveComposerMenus, searchOpen])

  useEffect(() => {
    // Close on navigation. Background updates to the Composer's Agent list
    // must not dismiss an open workspace menu on the same view.
    if (activeView !== 'projects') closeContextMenu()
  }, [activeView, closeContextMenu])

  useEffect(() => {
    if (!dialogOpen) return

    closeContextMenu()
    closeActiveComposerMenus()
  }, [closeActiveComposerMenus, closeContextMenu, dialogOpen])

  useEffect(() => {
    if (activeView !== 'projects') return undefined
    return loadGlobalSettings()
  }, [activeView, loadGlobalSettings])

  useEffect(() => {
    if (activeView !== 'history') return undefined
    const cancelSettings = loadGlobalSettings()
    const cancelSessions = loadAgentSessions('history')
    return () => {
      cancelSettings()
      cancelSessions()
    }
  }, [activeView, loadAgentSessions, loadGlobalSettings])

  useEffect(() => () => {
    const gesture = sidebarResizeGestureRef.current
    sidebarResizeGestureRef.current = null
    document.body.classList.remove('code-resizing-sidebar')
    if (gesture?.target.hasPointerCapture(gesture.pointerId)) {
      gesture.target.releasePointerCapture(gesture.pointerId)
    }
  }, [])

  useEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace || typeof ResizeObserver === 'undefined') return

    const syncSidebarForWorkspaceWidth = (width: number) => {
      const mobileViewport = isMobileNavigationViewport()
      setMobileNavigationViewport(mobileViewport)
      if (mobileViewport) {
        if (!mobileNavigationViewportRef.current) autoCollapseSidebar()
        mobileNavigationViewportRef.current = true
        return
      }
      mobileNavigationViewportRef.current = false

      if (isDesktopAutoCollapseWidth(width)) {
        autoCollapseSidebar()
        return
      }

      if (sidebarAutoCollapsedRef.current) {
        restoreAutoCollapsedSidebar()
      }
    }

    syncSidebarForWorkspaceWidth(workspace.getBoundingClientRect().width)
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? workspace.getBoundingClientRect().width
      syncSidebarForWorkspaceWidth(width)
    })
    observer.observe(workspace)
    const compactQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    const syncViewportMode = () => syncSidebarForWorkspaceWidth(workspace.getBoundingClientRect().width)
    compactQuery.addEventListener('change', syncViewportMode)

    return () => {
      observer.disconnect()
      compactQuery.removeEventListener('change', syncViewportMode)
    }
  }, [autoCollapseSidebar, restoreAutoCollapsedSidebar])

  useEffect(() => {
    const restoreTarget = restoreProjectListFocusRef.current
    if (!restoreTarget) return
    if (activeView !== 'projects' || searchOpen) return

    restoreProjectListFocusRef.current = null
    return scheduleFocusUntil(() => {
      if (shouldSkipProjectFocusRestore()) return false
      if (restoreTarget === 'list') {
        projectListRef.current?.focus({ preventScroll: true })
        return document.activeElement === projectListRef.current
      }
      const focused = focusActiveProjectListTargetNow()
      return restoreTarget === 'active-force' ? false : focused
    }, { initialDelay: restoreTarget === 'list' ? 0 : 50, retryDelay: 90,
      maxAttempts: restoreTarget === 'active-force' ? 4 : 12, animationFrame: false })
  }, [activeTerminalId, activeView, focusActiveProjectListTargetNow, searchOpen, shouldSkipProjectFocusRestore])

  useEffect(() => {
    const archivedAgent = pendingArchivedFocusAgentRef.current
    if (!archivedAgent) return
    pendingArchivedFocusAgentRef.current = null
    if (activeView !== 'projects' || searchOpen) return
    const nextId = agentAfterRemoval(activeAgents, archivedAgent, new Set([archivedAgent.id]))
    const expectedActiveId = activeTerminalId
    return scheduleUserCancelableFocusRetries(() => {
      if (shouldSkipProjectFocusRestore() || activeTerminalIdRef.current !== expectedActiveId) return
      if (nextId) {
        focusAgentRowNow(nextId)
      } else {
        const projectId = projectWorkspaceForAgent(archivedAgent)
        const titles = workspaceRef.current?.querySelectorAll<HTMLElement>('[data-testid="code-project-title"]')
        const title = Array.from(titles ?? []).find(candidate => candidate.dataset.projectId === projectId)
        const target = title ?? projectListRef.current
        target?.focus({ preventScroll: true })
      }
    }, { animationFrame: false, delays: [50, 140, 320] })
  }, [activeAgents, activeTerminalId, activeView, focusAgentRowNow, searchOpen, shouldSkipProjectFocusRestore])

  useEffect(() => {
    const restoredAgentId = pendingRestoredFocusAgentRef.current
    if (!restoredAgentId) return
    if (activeView !== 'projects' || searchOpen) return
    if (!activeAgents.some(agent => agent.id === restoredAgentId)) return

    pendingRestoredFocusAgentRef.current = null
    return scheduleFocusUntil(
      () => !shouldSkipProjectFocusRestore() && focusAgentRowNow(restoredAgentId),
      { initialDelay: 50, retryDelay: 80, maxAttempts: 60 },
    )
  }, [activeAgents, activeView, focusAgentRowNow, searchOpen, shouldSkipProjectFocusRestore])

  useEffect(() => {
    if (activeProjectWorkspace) {
      setLastProjectWorkspace(activeProjectWorkspace)
    }
  }, [activeProjectWorkspace])

  useEffect(() => {
    saveCodeWorkspaceViewState({ lastProjectWorkspace })
  }, [lastProjectWorkspace])

  useEffect(() => {
    setSearchSelectionIndex(0)
  }, [normalizedSearch])

  useEffect(() => {
    setSearchSelectionIndex(index => {
      if (visibleSearchTargets.length === 0) return 0
      return Math.min(index, visibleSearchTargets.length - 1)
    })
  }, [visibleSearchTargets.length])

  const sidebarWorktreeCreation = useMemo(() => (
    readOnly ? undefined : {
      statusByWorkspace: Object.fromEntries(Object.values(worktreeCreation.creations).map(creation => [creation.workspace,
        creation.state === 'succeeded' ? copy.worktreeCreation.created
          : creation.state === 'unknown' ? copy.worktreeCreation.unconfirmed
            : creation.state === 'confirming' ? copy.worktreeCreation.verifying
              : creation.state === 'failed' ? copy.permanentWorktreeFailed
                : creation.phase === 'register' ? copy.worktreeCreation.register
                  : creation.phase === 'checkout' ? copy.worktreeCreation.checkout : copy.worktreeCreation.checking,
      ])),
      onOpen: worktreeCreation.reopen,
    }
  ), [copy.permanentWorktreeFailed, copy.worktreeCreation, readOnly, worktreeCreation.creations, worktreeCreation.reopen])
  const sidebarOpenMenuTarget = useMemo(() => (
    projectMenu ? { kind: 'project' as const, id: projectMenu.projectId }
      : agentMenu ? { kind: 'agent' as const, id: agentMenu.agentId }
        : agentSessionMenu ? { kind: 'session' as const, id: agentSessionMenu.sessionId } : null
  ), [agentMenu, agentSessionMenu, projectMenu])
  const handleOpenRelatedSession = useCallback((target: RelatedSessionTarget) => {
    setRelatedSession(target)
    openAgentTargetRef.current(target.parentAgentId, { focusTerminal: false })
  }, [])
  const handleOpenMainAgent = useCallback(() => {
    if (!hiddenMainAgent) return
    workspaceFileOpenRequestRef.current.invalidate()
    setMainPaneMode('terminal')
    onWorkspaceViewChange('projects')
    onOpenTerminal(hiddenMainAgent.id)
  }, [hiddenMainAgent, onOpenTerminal, onWorkspaceViewChange, setMainPaneMode])
  const workspaceStyle = {
    '--code-sidebar-width': `${sidebarCollapsed ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth}px`,
  } as CSSProperties

  const workspaceBody = (
    <div
      className={`code-workspace ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${pinnedSidebarRail ? 'pinned-sidebar-rail' : ''}`}
      data-testid="code-workspace"
      ref={workspaceRef}
      style={workspaceStyle}
    >
      <BrowserTabStatus
        projects={projectListProjects}
        inventoryComplete={agentInventoryComplete}
        instanceName={instanceName}
        copy={copy}
      />
      {stoppedAgentResumeTarget ? (
        <ResumeStoppedAgentDialog
          key={stoppedAgentResumeTarget.id}
          agent={stoppedAgentResumeTarget}
          copy={copy}
          onClose={() => setStoppedAgentResumeId(null)}
          onResume={resumeStoppedAgentSelection}
        />
      ) : null}
      {!readOnly && <WorktreeCreationDialog controller={worktreeCreation} copy={copy} onOpenProject={openCreatedWorktreeProject} />}
      <AgentSidebarDisclosureProvider resourceAgentIds={sidebarResourceAgentIds}>
      <CodeSidebar
        availableUpdate={readOnly ? '' : availableUpdate}
        worktreeCreation={sidebarWorktreeCreation}
        relatedSession={sidebarPane === 'terminal' ? relatedSession : null}
        openMenuTarget={sidebarOpenMenuTarget}
        onOpenRelatedSession={handleOpenRelatedSession}
        readOnly={readOnly}
        sidebarCollapsed={sidebarCollapsed}
        sidebarPinned={sidebarPinned}
        sidebarPinAvailable={!touchPrimaryInput}
        pinnedSidebarRail={pinnedSidebarRail}
        onToggleSidebarPinned={toggleSidebarPinned}
        navigationModalOpen={mobileNavigationModalOpen}
        navigationViewport={mobileNavigationViewport}
        navigationDialogRef={mobileNavigationDialogRef}
        hoverPreviewsPaused={Boolean(projectMenu) || worktreeCreationOpen}
        emptyHomeActionRequest={emptyHomeSidebarActionRequest}
        activeView={activeView}
        searchOpen={searchOpen}
        agentInventoryComplete={agentInventoryComplete}
        displayedProjects={projects}
        collapsedProjectIds={collapsedProjectIds}
        normalizedSearch=""
        hasProjectListItems={hasProjectListItems}
        hasDisplayedProjectListItems={hasProjectListItems}
        activeTerminalId={sidebarPane !== 'terminal' ? null
          : relatedSession?.parentAgentId === activeTerminalId && relatedSession.subagentSessionKey
            ? agents.find(agent => agent.providerSessionKey === relatedSession.subagentSessionKey)?.id || activeTerminalId
            : relatedSession?.parentAgentId === activeTerminalId ? null : activeTerminalId}
        claimedAgentSessionKeyByAgentId={agentListState.claimedAgentSessionKeyByAgentId}
        agentShortcutKeys={agentShortcutKeys}
        keyboardShortcutsEnabled={keyboardShortcutsEnabled}
        now={now}
        mainAgent={hiddenMainAgent}
        usageSummary={usageSummary}
        usageError={usageError}
        resourceCountsByAgentId={resourceCountsByAgentId}
        instanceName={instanceName}
        language={uiPreferences.language}
        appearancePreference={uiPreferences.appearance}
        restReminderEntryBlocked={
          Boolean(settingsPanelOpen)
          || Boolean(mobileShareTicket)
          || Boolean(renameDialog)
          || Boolean(archiveExitDialog)
          || Boolean(removeProjectDialog)
          || Boolean(deleteWorktreeDialog)
          || Boolean(worktreeCreation.target)
          || dialogOpen
        }
        shareTarget={shareTarget}
        agentLaunchOptions={agentLaunchOptions}
        agentCreationWorkspace={agentCreationWorkspace}
        openWorkspaceFile={sidebarActiveWorkspaceFile}
        openWorkspaceFiles={openWorkspaceFiles}
        agentRevealRequest={visibleAgentRevealRequest}
        fileRevealRequest={fileRevealRequest}
        fileSearchFocusRequest={fileSearchFocusRequest}
        onConsumeFileRevealRequest={consumeFileRevealRequest}
        onConsumeFileSearchFocusRequest={consumeFileSearchFocusRequest}
        projectListRef={projectListRef}
        canLoadMoreAgentSessions={agentSessionsHasMore}
        onLoadMoreAgentSessions={loadMoreAgentSessions}
        onNewAgent={startNewAgentFromSidebar}
        onStartAgent={startAgentWithLaunchProfile}
        onToggleSidebar={toggleSidebarFromSidebar}
        onDismissNavigationModal={dismissMobileNavigation}
        onOpenSearch={openSearchFromSidebar}
        onOpenWorkspaceView={openWorkspaceViewFromSidebar}
        onOpenMainAgent={handleOpenMainAgent}
        onRestartMainAgent={onRestartMainAgent}
        onProjectListKeyDown={handleProjectListKeyDown}
        onToggleProject={toggleProject}
        onToggleProjectSessions={toggleProjectSessions}
        onMountProject={mountProject}
        onOpenProjectMenu={openProjectContextMenu}
        onReorderProject={reorderSidebarProject}
        onOpenAgent={openTerminalFromSidebar}
        onUpdateAgentFlags={updateSidebarAgentFlags}
        onReorderAgent={reorderSidebarAgent}
        onOpenAgentMenu={openAgentContextMenu}
        onResumeAgentSession={resumeAgentSession}
        onOpenAgentSessionMenu={openAgentSessionContextMenu}
        onToggleAgentSessionPinned={toggleAgentSessionPinned}
        onArchiveAgentSession={archiveAgentSession}
        onOpenProjectFile={openProjectFile}
        onBeginProjectFileOpenIntent={beginProjectFileOpenIntent}
        onResolveProjectFile={workspaceOpenFiles.resolve}
        onSelectOpenWorkspaceFile={selectOpenWorkspaceFile}
        onCloseOpenWorkspaceFile={closeOpenWorkspaceFile}
        onMoveWorkspaceEntries={handleWorkspaceFileMove}
        onDeleteWorkspaceEntries={handleWorkspaceFileDelete}
        onRefreshProjectOpenFiles={refreshProjectOpenFiles}
        onOpenOptionsMenu={openSettingsFromSidebar}
        onRenameInstance={renameInstance}
        copy={copy}
      />
      <BrowserSidebarPortals
        projects={projects}
        collapsedProjectIds={collapsedProjectIds}
        activeBrowserId={sidebarPane === 'browser' ? activeBrowserId : null}
        controller={browserResources}
        language={uiPreferences.language}
        onOpen={openBrowserFromSidebar}
        forceAvailable={computerSectionAgentIds.size > 0}
        additionalAgentResourceIds={computerSectionAgentIds}
        renderAdditionalAgentResources={({ agentId, workspace }) => {
          const resource = computerResources.byAgentId.get(agentId) ?? null
          const isolatedBrowserCount = (browserResources.byAgentId.get(agentId) ?? []).filter(browser => (
            browser.browserKind === 'isolated-computer'
            && (
              browser.status === 'starting'
              || browser.status === 'running'
              || browser.status === 'reconnecting'
              || browser.status === 'stopping'
            )
          )).length
          return (
            <ComputerSection
              workspace={workspace}
              agentId={agentId}
              resource={resource}
              active={sidebarPane === 'computer' && activeComputerId === resource?.id}
              controller={computerResources}
              language={uiPreferences.language}
              collapsed={collapsedComputerAgentIds.has(agentId)}
              isolatedBrowserCount={isolatedBrowserCount}
              onToggle={() => {
                setCollapsedComputerAgentIds(current => {
                  const next = new Set(current)
                  if (next.has(agentId)) next.delete(agentId)
                  else next.add(agentId)
                  return next
                })
              }}
              onOpen={openComputerFromSidebar}
            />
          )
        }}
      />

      </AgentSidebarDisclosureProvider>
      <AgentHomesSettingsPanel
        open={Boolean(settingsPanelOpen)}
        revealUpdates={settingsPanelOpen === 'updates'}
        onUpdateAvailable={readOnly ? undefined : setAvailableUpdate}
        activeAgentId={!agentOpeningBusy && activeView === 'projects' ? activeAgent?.id ?? null : null}
        language={uiPreferences.language}
        uiPreferences={uiPreferences}
        onClose={() => setSettingsPanelOpen(false)}
        onPreviewPetAppearance={previewPetAppearanceFromSettings}
        onSyncUiPreferences={onSyncUiPreferences}
        onUpdateUiPreferences={onUpdateUiPreferences}
      />

      {mobileShareTicket && !mobileNavigationModalOpen && (
        <MobileShareSheet
          copy={copy}
          title={mobileHeaderTitle}
          ticket={mobileShareTicket}
          onClose={clearMobileShareLink}
          returnFocusRef={mobileOptionsTriggerRef}
        />
      )}

      <div
        className="code-sidebar-resizer"
        data-testid="code-sidebar-resizer"
        role="separator"
        aria-label={copy.resizeNavigation}
        aria-orientation="vertical"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={sidebarCollapsed ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth}
        onPointerDown={beginSidebarResize}
        onPointerMove={event => {
          const gesture = sidebarResizeGestureRef.current
          if (!gesture || gesture.pointerId !== event.pointerId) return
          if (event.pointerType === 'mouse' && event.buttons === 0) {
            finishSidebarResize(event.currentTarget, event.pointerId, event.clientX)
            return
          }
          event.preventDefault()
          updateSidebarWidth(event.clientX)
        }}
        onPointerUp={event => {
          finishSidebarResize(event.currentTarget, event.pointerId, event.clientX)
        }}
        onPointerCancel={event => {
          finishSidebarResize(event.currentTarget, event.pointerId)
        }}
        onLostPointerCapture={event => {
          finishSidebarResize(event.currentTarget, event.pointerId)
        }}
      />

      {!sidebarCollapsed && (
        <div
          className="code-mobile-sidebar-backdrop"
          data-testid="code-mobile-sidebar-backdrop"
          role="presentation"
          aria-hidden="true"
        />
      )}

      <div
        className="code-mobile-topbar"
        data-testid="code-mobile-topbar"
      >
        {mobileSession || showMobileBackButton ? (
          <button
            type="button"
            className="code-mobile-topbar-button back"
            data-testid="code-mobile-back"
            aria-label={mobileSession ? copy.back : copy.backToAgent}
            onClick={() => {
              if (mobileSession) { setPreviewedHistorySession(null); return }
              if (mobileBackAgentId) backToAgentFromFile(mobileBackAgentId)
            }}
          >
            <span aria-hidden="true" />
          </button>
        ) : (
          <button
            ref={mobileNavigationTriggerRef}
            type="button"
            className="code-mobile-topbar-button menu"
            data-testid="code-mobile-menu"
            aria-label={copy.openNavigation}
            onClick={openMobileSidebar}
          >
            <MenuGlyph />
          </button>
        )}
        <div className="code-mobile-topbar-title">
          <strong title={mobileHeaderTitle}>{mobileHeaderTitle}</strong>
          {mobileHeaderSubtitle && (
            <span>
              <i aria-hidden="true" />
              {mobileHeaderSubtitle}
            </span>
          )}
        </div>
        <button
          ref={mobileOptionsTriggerRef}
          type="button"
          className="code-mobile-topbar-button more"
          data-testid="code-mobile-more"
          aria-label={copy.openOptions}
          aria-haspopup="menu"
          aria-expanded={Boolean(optionsMenu)}
          onClick={openOptionsMenu}
        >
          <MoreHorizontalGlyph />
        </button>
      </div>

      <CodeMainArea
        unreadProjects={projectListProjects}
        unreadNavigationViewport={mobileNavigationViewport}
        unreadNavigationEnabled={!readOnly && agentInventoryComplete && sidebarCollapsed}
        onOpenUnreadTarget={target => {
          if (target.kind === 'agent') openTerminalFromSidebar(target.agent.id)
          else {
            const session = target.session
            resumeAgentSession(session.provider, session.id, session.providerHomeId || 'default', '', session)
          }
        }}
        onUnreadBack={openTerminalFromSidebar}
        relatedSession={relatedSession}
        onRelatedSessionChange={setRelatedSession}
        onOpenSubagent={openSubagent}
        renderSubagentPreparation={target => target.preparation ? <SubagentPreparation
          state={composerByAgentKey[target.preparation.draftKey] || DEFAULT_AGENT_COMPOSER_STATE}
          update={change => updateComposerStateForKey(target.preparation!.draftKey, change)}
          error={target.preparation.error} retryable={target.preparation.retryable} onCheck={() => openSubagent(target.parentAgentId)} copy={copy} language={uiPreferences.language} /> : null}
        onQuoteSelection={quoteSelectionForAgent}
        onQuoteSelectionInSubagent={quoteSelectionInSubagent}
        relatedAgents={activeAgents}
        renderSubagentComposer={(agent, active, renderTranscript) => <SubagentComposer agent={agent} active={active}
          onNewDefaultAgent={newDefaultChatFor(agent)} renderTranscript={renderTranscript} copy={copy} controller={{
          states: composerByAgentKey, update: updateComposerStateForKey, updateExisting: updateExistingComposerStateForKey,
          send: sendComposerMessageToAgent, interrupt: onInterruptAgent, addMedia: addMediaAttachment,
          ownership: composerFollowUpOwnership, followUpBehavior: uiPreferences.composerFollowUpBehavior,
        }} />}
        agentOpening={agentOpening.state}
        onBackFromAgentOpening={backFromAgentOpening}
        onRetryAgentOpening={() => agentOpeningController.retry()}
        onCheckAgentOpening={() => agentOpeningController.check()}
        readOnly={readOnly}
        activeView={activeView}
        activeBrowserResource={mainPaneMode === 'browser' ? activeBrowserResource : null}
        browserController={browserResources}
        onBackFromBrowser={backFromBrowser}
        onOpenBrowserResource={showBrowserResource}
        activeComputerResource={mainPaneMode === 'computer' ? activeComputerResource : null}
        computerController={computerResources}
        onBackFromComputer={backFromComputer}
        language={uiPreferences.language}
        stickyTurnPromptEnabled={uiPreferences.stickyTurnPromptEnabled}
        showFileEditor={showFileEditor}
        openWorkspaceFile={openWorkspaceFile}
        openWorkspaceFiles={openWorkspaceFiles}
        retainedWorkspaceFileModels={retainedWorkspaceFileModels}
        openAgentsCount={openAgents.length}
        openAgents={mountedOpenAgents}
        activeTerminalId={activeTerminalId}
        resourceAgentId={resourceAgentId}
        permissionSwitchingAgentId={permissionSwitchingAgentId}
        agentSwitchingKind={agentSwitchingKind}
        terminalFocusRequest={terminalFocusRequest}
        chatFollowLatestRequest={chatFollowLatestRequest}
        agentCreationWorkspace={agentCreationWorkspace}
        displayedProjects={searchResultProjects}
        searchQuery={searchQuery}
        searchHasQuery={hasSearchQuery}
        searchLoading={(searchScope !== 'files' && agentSessionSearchLoading)
          || ((searchScope === 'all' || searchScope === 'files') && globalFileSearch.loading)}
        searchScope={searchScope}
        searchCounts={searchCounts}
        onSearchScopeChange={updateSearchScope}
        globalFileSearchLoading={globalFileSearch.loading}
        visibleSearchTargetCount={visibleSearchTargets.length}
        selectedSearchAgentId={selectedSearchAgentId}
        selectedSearchSessionHandle={selectedSearchSessionHandle}
        selectedSearchFileKey={selectedSearchFileKey}
        globalFileSearchMatches={searchScope === 'all' || searchScope === 'files' ? globalFileSearch.matches : []}
        globalFileSearchFailedProjectCount={searchScope === 'all' || searchScope === 'files' ? globalFileSearch.failedProjectCount : 0}
        globalFileSearchIncomplete={(searchScope === 'all' || searchScope === 'files') && globalFileSearch.truncated}
        globalFileSearchQueryTooLong={globalFileSearch.queryTooLong}
        globalFileOpenError={globalFileOpenError}
        globalFileOpeningKey={globalFileOpeningKey}
        searchInputRef={searchInputRef}
        archivedRuns={visibleArchivedRuns}
        archivedAgents={visibleArchivedAgents}
        historyAgentSessions={visibleHistoryAgentSessions}
        historyMainPageKeys={mainPageSessionKeys}
        historyProjects={recentHistory?.projects ?? agentSessionInventory.projects}
        historyPartial={Boolean(recentHistory)}
        historyInventoryRevision={agentSessionInventory.revision}
        historyAvailableTags={agentSessionInventory.availableTags}
        historySelectedTag={historySelectedTag}
        onHistorySelectTag={setHistorySelectedTag}
        openHistorySessionKeys={agentListState.claimedAgentSessionKeys}
        historyAgentSessionsLoading={agentSessionsFreshLoading}
        historyAgentSessionsError={agentSessionsFreshError}
        providerSessionTotal={agentSessionTotal}
        historySessionRevealRequest={historySessionRevealRequest}
        canLoadMoreHistoryAgentSessions={agentSessionsHasMore}
        now={now}
        acpComposerProps={{
          onNewDefaultAgent: historyChat ? undefined : newDefaultChatFor(activeAgent),
          active: Boolean(activeAgent && isOpenableAgent(activeAgent)) && !activeAgentPermissionSwitching,
          agentId: activeAgent?.id || '',
          runtimeState: activeAcpRuntime?.state || '',
          sessionRevision: activeAcpRuntime?.sessionRevision || 0,
          sessionUpdatedAt: activeAcpRuntime?.sessionUpdatedAt || '',
          runtimeError: activeAcpRuntime?.error || '',
          draft,
          draftDocument: activeComposerState.draftDocument,
          attachments: composerAttachments,
          contextReferences: composerContextReferences,
          unavailableReferenceIds: unavailableContextReferenceIds,
          onAddContextReference: addComposerContextReference,
          onRemoveContextReference: removeComposerContextReference,
          onRestorePastedText: restoreComposerPastedText,
          workspace: composerWorkspace,
          composerMode,
          contextWindow: activeAgentContextWindow,
          pendingFollowUp: activePendingFollowUp ?? null,
          submissions: activeComposerSubmissions ?? [],
          awaitingTranscript: activeComposerState.awaitingTranscript,
          onTranscriptMessages: composerFollowUps.onTranscriptMessages,
          canSteerPendingFollowUp: activeAgentTurnActive
            && canTargetComposerTurn(activeAgent),
          submitAction: acpComposerSubmitAction,
          textareaRef: composerTextareaRef,
          attachmentInputRef,
          permissions: activeAcpRuntime?.pendingPermissions.length
            ? activeAcpRuntime.pendingPermissions
            : activeAcpRuntime?.pendingPermission
              ? [activeAcpRuntime.pendingPermission]
              : [],
          elicitations: activeAcpRuntime?.pendingElicitations.length
            ? activeAcpRuntime.pendingElicitations
            : activeAcpRuntime?.pendingElicitation
              ? [activeAcpRuntime.pendingElicitation]
              : [],
          activeElicitations: activeAcpRuntime?.activeElicitations || [],
          catalogCommands: discoveredSlashCommands,
          slashCatalogStatus,
          speechSupported,
          speechListening,
          onDraftChange: handleDraftChange,
          onNavigateHistory: navigateActiveComposerHistory,
          onRemoveAttachment: removeComposerAttachment,
          onSubmit: submitAcpDraft,
          onInterrupt: interruptActiveAgent,
          onReconnect: reconnectActiveAcpAgent,
          onDiscardPendingFollowUp: discardPendingFollowUp,
          onEditPendingFollowUp: editPendingFollowUp,
          onSteerPendingFollowUp: steerPendingFollowUp,
          onRetrySubmission: retryAcpSubmission,
          onDiscardSubmission: discardAcpSubmission,
          onToggleSpeechInput: toggleSpeechInput,
          onPasteAttachment: handlePasteAttachment,
          onPasteShortcutFallback: handlePasteShortcutFallback,
          onAttachmentFiles: handleAttachmentFiles,
          onChooseAttachmentFile: chooseAttachmentFile,
          onActivateComposerMode: activateComposerMode,
          onClearComposerMode: () => {
            updateActiveComposerState(state => ({ ...state, mode: 'default' }))
          },
          onRespondToPermission: respondToActiveAcpPermission,
          onRespondToElicitation: respondToActiveAcpElicitation,
        }}
        composerProps={{
          active: Boolean(activeAgent && isOpenableAgent(activeAgent)) && !activeAgentPermissionSwitching,
          inactivePlaceholder: activeAgent?.status === 'stopped' || activeAgent?.status === 'dead' ? copy.terminalStopped : undefined,
          agentKind: composerAgentKind,
          capabilities: activeAgentCapabilities.composer,
          slashCommands: composerSlashCommands,
          slashCatalogStatus,
          slashCatalogTargetKey,
          draft,
          attachments: composerAttachments,
          contextReferences: composerContextReferences,
          unavailableReferenceIds: unavailableContextReferenceIds,
          onAddContextReference: addComposerContextReference,
          onRemoveContextReference: removeComposerContextReference,
          onRestorePastedText: restoreComposerPastedText,
          workspace: activeAgent?.cwd || '',
          composerMode,
          plusMenuOpen,
          approvalMenuOpen,
          modelMenuOpen,
          modelPickerPane,
          agentModelPreset: activeAgentModelPreset,
          agentModel: activeAgentModel,
          agentReasoningEffort: activeAgentReasoningEffort,
          agentServiceTier: activeAgentServiceTier,
          agentModelOptions: activeAgentModelOptions,
          currentPermissionMode,
          permissionModeDisabled: Boolean(permissionSwitchingAgentId),
          modelProfileDisabled: activeCodexTerminalProfileApplying || Boolean(
            activeAgent
            && hasTerminalProfileControl(activeAgent)
            && activeAgent.terminalStatus?.activity === 'busy'
          ),
          currentPermissionLabel,
          currentPermissionColor,
          permissionModeHint: copy.permissionRestartHint,
          currentModelLabel,
          currentReasoningLabel,
          currentSpeedLabel,
          currentReasoningOptions,
          currentServiceTierOptions,
          permissionModeOptions,
          contextWindow: activeAgentContextWindow,
          pendingFollowUp: activePendingFollowUp
            ? {
              messages: activePendingFollowUp.messages,
              createdAt: activePendingFollowUp.createdAt,
            }
            : null,
          submitAction: composerSubmitAction,
          speechSupported,
          speechListening,
          textareaRef: composerTextareaRef,
          attachmentInputRef,
          plusMenuRef,
          approvalMenuRef,
          modelMenuRef,
          onDraftChange: handleDraftChange,
          onNavigateHistory: navigateActiveComposerHistory,
          onRemoveAttachment: removeComposerAttachment,
          onSubmit: submitDraft,
          onInterrupt: interruptActiveAgent,
          onSendPendingFollowUp: sendPendingFollowUp,
          onDiscardPendingFollowUp: discardPendingFollowUp,
          onEditPendingFollowUp: editPendingFollowUp,
          onPasteAttachment: handlePasteAttachment,
          onPasteShortcutFallback: handlePasteShortcutFallback,
          onAttachmentFiles: handleAttachmentFiles,
          onChooseAttachmentFile: chooseAttachmentFile,
          onActivateComposerMode: activateComposerMode,
          onClearComposerMode: () => {
            updateActiveComposerState(state => ({ ...state, mode: 'default' }))
            focusComposerTextarea()
          },
          onTogglePlusMenu: () => {
            updateActiveComposerState(state => ({
              ...state,
              ui: {
                plusMenuOpen: !state.ui.plusMenuOpen,
                approvalMenuOpen: false,
                modelMenuOpen: false,
                modelPickerPane: null,
              },
            }))
          },
          onToggleApprovalMenu: () => {
            updateActiveComposerState(state => ({
              ...state,
              ui: {
                plusMenuOpen: false,
                approvalMenuOpen: !state.ui.approvalMenuOpen,
                modelMenuOpen: false,
                modelPickerPane: null,
              },
            }))
          },
          onToggleModelMenu: () => {
            updateActiveComposerState(state => ({
              ...state,
              ui: {
                plusMenuOpen: false,
                approvalMenuOpen: false,
                modelMenuOpen: !state.ui.modelMenuOpen,
                modelPickerPane: null,
              },
            }))
          },
          onCloseMenus: closeActiveComposerMenus,
          onSetModelPickerPane: pane => {
            updateActiveComposerState(state => ({
              ...state,
              ui: { ...state.ui, modelPickerPane: pane },
            }))
          },
          onComposerMenuKeyDown: handleComposerMenuKeyDown,
          onComposerMenuBlur: closeComposerMenuOnBlur,
          onUpdatePermissionMode: updatePermissionMode,
          onUpdateModel: updateAgentModel,
          onUpdateReasoningEffort: updateAgentReasoningEffort,
          onUpdateServiceTier: updateAgentServiceTier,
          onUpdateModelProfile: updateAgentModelProfile,
          onUpdateServiceTierInline: updateAgentServiceTierInline,
          onToggleSpeechInput: toggleSpeechInput,
        }}
        onResumeStoppedAgent={resumeStoppedAgent}
        onArchiveStoppedAgent={archiveStoppedAgent}
        onNewAgent={onNewAgent}
        onOpenHistory={() => openWorkspaceViewFromSidebar('history')}
        onOpenKanban={() => openWorkspaceViewFromSidebar('kanban')}
        onOpenPlugins={() => openWorkspaceViewFromSidebar('plugins')}
        pluginsNavigationState={pluginsNavigationState}
        onPluginsNavigationStateChange={setPluginsNavigationState}
        onOpenAgentHomeConfiguration={openAgentHomeConfiguration}
        onOpenSearch={openSearchFromSidebar}
        onOpenShare={() => requestEmptyHomeSidebarAction('share')}
        onOpenAppMode={() => requestEmptyHomeSidebarAction('focus')}
        onOpenTerminal={onOpenTerminal}
        onOpenTerminalPath={openTerminalPathTarget}
        onResolveTerminalPath={resolveTerminalPathTarget}
        onSearchTerminalWord={searchTerminalWord}
        onAgentReadLatest={markAgentReadLatest}
        onRuntimeModeChange={updateAgentRuntimeMode}
        onForkAgent={onForkAgent}
        onReviewAndCommit={requestAgentReviewAndCommit}
        onSessionOutput={onSessionOutput}
        onOpenSearchAgent={openTerminalFromWorkspace}
        onOpenSearchSession={session => {
          if (readOnly) {
            setPreviewedHistorySession({
              provider: session.provider,
              sessionId: session.id,
              providerHomeId: session.providerHomeId,
              title: session.title,
              workspace: session.workspace || session.cwd,
              session,
            })
            openWorkspaceView('history')
            return
          }
          resumeAgentSession(session.provider, session.id, session.providerHomeId, '', session)
        }}
        onOpenSearchFile={match => void openGlobalSearchFile(match)}
        onRetryGlobalFileSearch={globalFileSearch.retry}
        onOpenContentSearch={() => setContentSearchOpen(true)}
        onSearchQueryChange={updateSearchQuery}
        onSearchKeyDown={handleSearchInputKeyDown}
        onCloseSearch={closeSearchView}
        onBackToProjects={() => openWorkspaceView('projects')}
        onLoadMoreHistoryAgentSessions={loadMoreAgentSessions}
        onSearchHistoryAgentSessions={searchHistoryAgentSessions}
        renderHistoryComposer={props => historyChat && <HistorySessionComposer
          key={activeComposerKey} history={agentSessions} target={historyChat} agents={agents} sessions={sessionResumeController} composer={props}
          onNewAgent={() => onNewAgent(historyChat.workspace || undefined)}
          draftState={activeComposerState} update={updateComposerStateForKey} copy={copy} language={uiPreferences.language}
          onOpen={id => {
            setPreviewedHistorySession(null)
            setMainPaneMode('terminal')
            onActivateTerminal(id, { focusTerminal: !isTouchInputViewport() })
          }}
        />}
        previewedHistorySession={previewedHistorySession}
        previewedHistoryWorkspaceRootId={previewedHistoryWorkspaceRootId}
        resolveHistoryWorkspaceRoot={resolveHistoryWorkspaceRoot}
        onQuoteHistorySelection={quoteSelectionForHistory}
        onOpenHistoryUrlInFarming={openHistoryUrlInFarming}
        onOpenLiveHistorySession={sessionKey => {
          if (readOnly || !sessionKey) return false
          const existingOpen = visibleLiveAgents.find(
            agent => agentListState.claimedAgentSessionKeyByAgentId.get(agent.id) === sessionKey,
          )
          if (!existingOpen) return false
          setPreviewedHistorySession(null)
          setMainPaneMode('terminal')
          onActivateTerminal(existingOpen.id, { focusTerminal: !isTouchInputViewport() })
          return true
        }}
        onPreviewHistorySession={(provider, id, home, session) => {
          if (!readOnly) {
            const targetKey = agentSessionId({ provider, id, providerHomeId: home })
            const existingOpen = visibleLiveAgents.find(
              agent => agentListState.claimedAgentSessionKeyByAgentId.get(agent.id) === targetKey,
            )
            if (existingOpen) {
              setPreviewedHistorySession(null)
              setMainPaneMode('terminal')
              onActivateTerminal(existingOpen.id, { focusTerminal: !isTouchInputViewport() })
              return
            }
          }
          setPreviewedHistorySession({
            provider,
            sessionId: id,
            providerHomeId: home,
            title: session?.title,
            workspace: session?.workspace || session?.cwd,
            session,
          })
        }}
        onCloseHistorySessionPreview={() => setPreviewedHistorySession(null)}
        onContinueArchivedRun={continueArchivedRun}
        onOpenArchivedAgent={openArchivedAgent}
        onRestoreArchivedAgent={restoreArchivedAgent}
        onChangeWorkspaceFileDraft={updateOpenWorkspaceFileDraft}
        onUpdateOpenWorkspaceFile={updateOpenWorkspaceFile}
        onResolveWorkspaceFile={workspaceOpenFiles.resolve}
        onSelectOpenWorkspaceFile={selectOpenWorkspaceFile}
        onOpenWorkspaceFilePath={openWorkspaceFilePath}
        onCopyReadOnlyShareLink={copyReadOnlyShareLink}
        onOpenUrlInFarming={browserResources.capability?.available ? openUrlInFarmingBrowser : undefined}
        canNavigateWorkspaceBack={canNavigateWorkspaceBack}
        canNavigateWorkspaceForward={canNavigateWorkspaceForward}
        onNavigateWorkspaceHistory={navigateWorkspaceHistory}
        onCloseOpenWorkspaceFile={closeOpenWorkspaceFile}
        onCloseOpenWorkspaceFiles={closeOpenWorkspaceFiles}
        onReorderOpenWorkspaceFile={reorderOpenWorkspaceFile}
        onRevealWorkspaceFileInExplorer={revealWorkspaceFileInExplorer}
        onFocusWorkspaceFilesSearch={focusWorkspaceFilesSearch}
        onRecordWorkspaceNavigationCursor={recordWorkspaceNavigationFileCursor}
        onBackToAgentFromFile={backToAgentFromFile}
        copy={copy}
      />
      <CodeOverlays
        contextMenuAgent={contextMenuAgent}
        contextMenuAgentSession={contextMenuAgentSession}
        contextMenuProject={contextMenuProject}
        agentMenu={agentMenu}
        optionsMenu={optionsMenu}
        optionsMenuEntries={optionsMenuEntries}
        projectMenu={projectMenu}
        agentSessionMenu={agentSessionMenu}
        renameDialog={renameDialog}
        archiveExitDialog={archiveExitDialog}
        removeProjectDialog={removeProjectDialogView}
        deleteWorktreeDialog={deleteWorktreeDialog}
        copyNotice={copyNotice}
        archivedSessionNotice={archivedSessionNotice}
        contextMenuRef={contextMenuRef}
        renameDialogRef={renameDialogRef}
        renameInputRef={renameInputRef}
        archiveExitDialogRef={archiveExitDialogRef}
        archiveExitCancelButtonRef={archiveExitCancelButtonRef}
        removeProjectDialogRef={removeProjectDialogRef}
        removeProjectCancelButtonRef={removeProjectCancelButtonRef}
        deleteWorktreeDialogRef={deleteWorktreeDialogRef}
        deleteWorktreeCancelButtonRef={deleteWorktreeCancelButtonRef}
        onContextMenuKeyDown={handleContextMenuKeyDown}
        runtimeSwitchDisabled={Boolean(permissionSwitchingAgentId)}
        canCreateAgentBrowser={canCreateAgentBrowser}
        canCreateAgentDesktop={Boolean(contextMenuAgent && canCreateAgentDesktop(contextMenuAgent))}
        onSwitchAgentRuntime={switchContextMenuAgentRuntime}
        onCreateAgentBrowser={createContextMenuAgentBrowser}
        onCreateAgentDesktop={createContextMenuAgentDesktop}
        onUpdateAgentFlags={updateContextMenuAgentFlags}
        onArchiveAgent={() => updateContextMenuAgentFlags({ archived: true })}
        onRenameAgent={renameContextMenuAgent}
        onRenameProject={renameContextMenuProject}
        onCopyAgentWorkingDirectory={() => {
          if (!contextMenuAgent) return
          copyContextMenuValue(projectWorkspaceForAgent(contextMenuAgent), { kind: 'agent', id: contextMenuAgent.id })
        }}
        onNewSubagent={readOnly || !contextMenuAgent ? undefined : () => {
          closeContextMenu()
          openSubagent(contextMenuAgent.id)
        }}
        onForkAgent={forkContextMenuAgent}
        onHandoffAgent={() => {
          if (!contextMenuAgent) return
          const source = contextMenuAgent
          closeContextMenu()
          onHandoffAgent(source)
        }}
        onOpenSession={(provider, sessionId) => {
          closeContextMenu()
          resumeAgentSession(provider, sessionId, contextMenuAgentSession?.providerHomeId)
          if (contextMenuAgentSession) focusAgentSessionRow(provider, agentSessionId(contextMenuAgentSession))
        }}
        onToggleSessionPinned={toggleContextMenuAgentSessionPinned}
        onArchiveSession={archiveContextMenuAgentSession}
        onCopySessionWorkingDirectory={() => {
          if (!contextMenuAgentSession) return
          copyContextMenuValue(agentSessionWorkingDirectory(contextMenuAgentSession), {
            kind: 'agent-session',
            provider: contextMenuAgentSession.provider,
            id: contextMenuAgentSession.id,
            providerHomeId: contextMenuAgentSession.providerHomeId,
          })
        }}
        onToggleProjectPinned={toggleContextProjectPinned}
        onCopyProjectPath={() => {
          if (!contextMenuProject?.workspace) return
          const projectId = contextMenuProject.id
          void copyContextMenuValue(contextMenuProject.workspace).then(() => focusProjectTitle(projectId))
        }}
        onRevealProject={revealContextProject}
        onCreatePermanentWorktree={createContextProjectPermanentWorktree}
        onMarkProjectRead={markContextProjectRead}
        onArchiveProject={archiveContextProject}
        onRemoveProject={removeContextProject}
        onDeleteWorktree={deleteContextWorktree}
        onCloseRenameDialog={closeRenameDialog}
        onRenameDialogTitleChange={title => setRenameDialog(current => current
          ? { ...current, title }
          : current)}
        onSubmitRenameDialog={submitRenameDialog}
        onCloseArchiveExitDialog={closeArchiveExitDialog}
        onSubmitArchiveExitDialog={submitArchiveExitDialog}
        onCloseRemoveProjectDialog={closeRemoveProjectDialog}
        onSubmitRemoveProjectDialog={submitRemoveProjectDialog}
        onCloseDeleteWorktreeDialog={closeDeleteWorktreeDialog}
        onSubmitDeleteWorktreeDialog={submitDeleteWorktreeDialog}
        onViewArchivedSession={viewArchivedAgentSession}
        onUndoArchivedSession={() => { void undoArchivedAgentSession() }}
        onCloseArchivedSessionNotice={closeArchivedSessionNotice}
        copy={copy}
      />
      <CodeContentSearchDialog
        open={contentSearchOpen}
        projects={globalFileSearchProjects}
        initialProjectWorkspace={activeAgent?.cwd || ''}
        copy={copy}
        onClose={() => setContentSearchOpen(false)}
        onOpenMatch={match => { void openGlobalSearchFile(match) }}
      />
    </div>
  )
  return <WorkspaceMediaContext.Provider value={workspaceMedia}>{workspaceBody}</WorkspaceMediaContext.Provider>
}
