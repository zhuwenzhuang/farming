import type { ComposerInputElement } from './composer-input-element'
import { flushSync } from 'react-dom'
import { DelegatedAgentIcon } from './DelegatedAgentIcon'
import { MobileUnreadNavigation } from './MobileUnreadNavigation'
import type { UnreadAgentTarget } from './mobile-unread-navigation'
import { sameAgentGoal, type AgentGoal } from '../../../shared/agent-goal'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ComponentProps, type CSSProperties, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction, type SyntheticEvent as ReactSyntheticEvent } from 'react'
import type { Agent, TaskHistoryEntry } from '@/types/agent'
import { isAcpRuntime } from '@/lib/agent-runtime'
import { kanbanUrl } from '@/lib/kanban/navigation'
import { replaceInteractionHistoryState } from '@/lib/interaction-layer'
import { useAgentWithLiveState } from '@/lib/agent-live-state'
import { agentTitle, subagentTitle } from '@/lib/format'
import type { TerminalPathOpenTarget } from '@/lib/terminal-session-pool'
import type {
  OpenWorkspaceFile,
  WorkspaceOpenFileTarget,
  WorkspaceOpenFileUpdater,
} from '@/lib/workspace-open-files'
import type { WorkspaceFileResolveOptions } from '@/lib/workspace-file-model-manager'
import type { WorkspaceFile } from '@/lib/workspace-files'
import type { WorkspaceNavigationFileInput } from '@/lib/workspace-navigation-history'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import { COMPACT_VIEWPORT_QUERY, isCompactViewport, isTouchInputViewport } from '@/lib/responsive-mode'
import type { UiPreferences } from '@/lib/ui-preferences'
import { isWorkspaceHtmlFile, isWorkspaceMarkdownFile, isWorkspaceSvgFile } from '@/lib/workspace-editor-model'
import { BrowserActivityPreview } from '../../../extensions/browser/frontend/BrowserActivityPreview'
import { BrowserViewer } from '../../../extensions/browser/frontend/BrowserViewer'
import type { BrowserResource } from '../../../extensions/browser/frontend/types'
import type { BrowserResourcesController } from '../../../extensions/browser/frontend/useBrowserResources'
import { ComputerViewer } from '../../../extensions/computer/frontend/ComputerViewer'
import type { ComputerResource } from '../../../extensions/computer/frontend/types'
import type { ComputerResourcesController } from '../../../extensions/computer/frontend/useComputerResources'
import { AgentWorkPane } from './AgentWorkPane'
import { SubagentBody } from './SubagentBody'
import { BrowserGlyph, CloseGlyph } from '../IconGlyphs'
import { useDismissiblePopover } from './useDismissiblePopover'
import { CommunicationPeerNavigation, communicationPeer, communicationAgentPeer, RelatedSessionNavigation, SubagentNavigation, type RelatedSessionTarget } from './related-session-navigation'
import { RelatedSessionPanel } from './RelatedSessionPanel'
import { AgentPlanActivityPreview, AgentGoalActivityPreview } from './AgentActivityDock'
import type { AgentTranscriptProcessItem } from './acp/acp-entry-projection'
import { CodeComposer } from './CodeComposer'
import { AcpComposer } from './acp/AcpComposer'
import type { TranscriptOutboxProps } from './acp/TranscriptOutbox'
import type { AcpAvailableCommand } from './acp/types'
import { clipboardAttachmentFiles, isImageFile, type ComposerContextReference } from './composer-message'
import { normalizeAttachmentMime } from './composer-intake'
import { canCreateSubagent } from './capabilities'
import { AgentOpeningPane } from './AgentOpeningPane'
import type { AgentOpeningState } from './useAgentOpeningController'
import { HistoryPanel } from './HistoryPanel'
import { HistorySessionPreviewPane, type HistorySessionPreviewTarget } from './HistorySessionPreviewPane'
import { lazy, Suspense } from 'react'
const KanbanPage = lazy(() => import('../kanban/KanbanPage').then(module => ({ default: module.KanbanPage })))
import type { ShareNoticeAnchor } from './share-notice'
import { SearchPanel } from './SearchPanel'
import type { GlobalWorkspaceFileSearchMatch } from './useGlobalWorkspaceFileSearch'
import {
  BeeGlyph,
  ChevronDownGlyph,
  ChevronUpGlyph,
  FocusModeGlyph,
  HistoryGlyph,
  NewAgentGlyph,
  PuzzleGlyph,
  SearchGlyph,
  ShareGlyph,
} from '../IconGlyphs'
import type { CodeCopy } from './copy'
import type { AgentSessionHistoryItem, ProjectGroup, WorkspaceFileOpenTarget, WorkspaceSearchScope, WorkspaceSearchCounts, WorkspaceView } from './types'
import { PluginsPanel, type AgentHomeFileTarget, type PluginsNavigationState } from './PluginsPanel'

type ComposerProps = Omit<ComponentProps<typeof CodeComposer>, 'copy' | 'agentId'>
type AcpComposerProps = Omit<ComponentProps<typeof AcpComposer>, 'copy'>
type TerminalFollowState = {
  following: boolean
  hasUnreadOutput: boolean
}

const RESOURCE_AGENT_PANEL_OPEN_STORAGE_KEY = 'farming.code.resourceAgentPanelOpen.v1'
const DEFAULT_RESOURCE_AGENT_WIDTH = 480
const MAX_DEFAULT_RESOURCE_AGENT_WIDTH = 600
const MIN_RESOURCE_AGENT_WIDTH = 360
const MAX_RESOURCE_AGENT_WIDTH = 800
const MIN_RESOURCE_WORKSPACE_WIDTH = 320

function readResourceAgentPanelOpen() {
  try {
    return window.localStorage.getItem(RESOURCE_AGENT_PANEL_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeResourceAgentPanelOpen(open: boolean) {
  try {
    window.localStorage.setItem(RESOURCE_AGENT_PANEL_OPEN_STORAGE_KEY, String(open))
  } catch {
    // The in-memory preference still applies when local storage is unavailable.
  }
}

function maxResourceAgentWidth(mainWidth: number) {
  return Math.max(
    MIN_RESOURCE_AGENT_WIDTH,
    Math.min(MAX_RESOURCE_AGENT_WIDTH, mainWidth - MIN_RESOURCE_WORKSPACE_WIDTH - 1),
  )
}

function clampResourceAgentWidth(width: number, mainWidth: number) {
  return Math.max(MIN_RESOURCE_AGENT_WIDTH, Math.min(maxResourceAgentWidth(mainWidth), width))
}

function supportsComposerCollapse() {
  return typeof window !== 'undefined'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches
    && !isCompactViewport()
}

const FILE_EDITOR_LOAD_TIMEOUT_MS = 15_000
type FileEditorPaneComponent = typeof import('../files/FileEditorPane')['FileEditorPane']
type LoadedFileEditorPane = { default: FileEditorPaneComponent }

let fileEditorPaneLoadPromise: Promise<LoadedFileEditorPane> | null = null
let loadedFileEditorPane: FileEditorPaneComponent | null = null

function loadFileEditorPaneModule() {
  if (!fileEditorPaneLoadPromise) {
    fileEditorPaneLoadPromise = import('../files/FileEditorPane').then(module => {
      loadedFileEditorPane = module.FileEditorPane
      return { default: loadedFileEditorPane }
    })
  }
  return fileEditorPaneLoadPromise
}

function basename(filePath: string) {
  return filePath.split('/').filter(Boolean).pop() || filePath
}

function pathSegments(filePath: string) {
  return filePath.split('/').filter(Boolean)
}

function workspaceLabel(workspaceRoot: string | undefined) {
  if (!workspaceRoot) return ''
  return workspaceRoot.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '/'
}

function FileEditorFallback({
  openFile,
  onChangeDraft,
  readOnly,
  loadFailed,
  copy,
}: {
  openFile: OpenWorkspaceFile
  onChangeDraft: (draft: string) => void
  readOnly: boolean
  loadFailed: boolean
  copy: CodeCopy
}) {
  const segments = pathSegments(openFile.file.path)
  const projectLabel = workspaceLabel(openFile.workspaceRoot)
  const showBreadcrumbs = !openFile.file.preview
    && !isWorkspaceMarkdownFile(openFile.file.path)
    && !isWorkspaceHtmlFile(openFile.file.path)
    && !isWorkspaceSvgFile(openFile.file.path)
  const breadcrumbTitle = openFile.workspaceRoot
    ? `${openFile.workspaceRoot.replace(/[\\/]+$/, '')}/${openFile.file.path}`
    : openFile.file.path

  return (
    <section
      className="code-file-editor fallback"
      data-testid="code-file-editor"
      aria-label={copy.editorFor(openFile.file.path)}
    >
      <header className="code-file-editor-header">
        <div className="code-file-editor-tab-strip">
          <div className="code-file-editor-tabs" role="tablist">
            <div
              className={`code-file-editor-tab active ${openFile.dirty ? 'dirty' : ''} ${openFile.externalChanged ? 'warning' : ''}`}
              title={openFile.file.path}
              role="tab"
              aria-selected="true"
            >
              <span aria-hidden="true" />
              <span className="code-file-editor-tab-name">{basename(openFile.file.path)}</span>
              <span className="code-file-editor-tab-tail">
                {(openFile.dirty || openFile.externalChanged) && (
                  <span className="code-file-editor-dirty" title={openFile.externalChanged ? copy.changedOnDisk : copy.unsavedChanges} />
                )}
              </span>
            </div>
          </div>
        </div>
        {showBreadcrumbs && (
          <div className="code-file-editor-bar">
            <nav className="code-file-editor-breadcrumbs" title={breadcrumbTitle} aria-label={copy.filePath}>
              {projectLabel && (
                <span className="code-file-editor-breadcrumb root">
                  <span className="code-file-editor-breadcrumb-name">{projectLabel}</span>
                  <span className="code-file-editor-breadcrumb-separator" aria-hidden="true" />
                </span>
              )}
              {segments.map((segment, index) => (
                <span
                  key={`${index}-${segment}`}
                  className={`code-file-editor-breadcrumb ${index === segments.length - 1 ? 'current' : ''}`}
                >
                  <span className="code-file-editor-breadcrumb-name">{segment}</span>
                  {index < segments.length - 1 && (
                    <span className="code-file-editor-breadcrumb-separator" aria-hidden="true" />
                  )}
                </span>
              ))}
            </nav>
            <div className="code-file-editor-actions">
              {openFile.dirty && <span className="code-file-editor-status">{copy.unsavedChanges}</span>}
            </div>
          </div>
        )}
      </header>
      {loadFailed && (
        <div className="code-file-diff-state error" role="alert" data-testid="code-file-editor-load-error">
          <span>{copy.fileEditorLoadFailed}</span>{' '}
          <button type="button" className="code-rich-content-retry" onClick={() => window.location.reload()}>{copy.reloadPage}</button>
        </div>
      )}
      <textarea
        className="code-file-editor-fallback-textarea"
        data-testid="code-file-editor-fallback-textarea"
        name="farming-file-editor-fallback"
        inputMode="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        value={openFile.draft}
        onChange={event => onChangeDraft(event.currentTarget.value)}
        readOnly={readOnly || loadFailed}
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        data-bwignore="true"
        data-form-type="other"
        aria-label={copy.editorFor(openFile.file.path)}
      />
    </section>
  )
}

interface CodeMainAreaProps {
  unreadProjects: ProjectGroup[]
  unreadNavigationViewport: boolean
  unreadNavigationEnabled: boolean
  onOpenUnreadTarget: (target: UnreadAgentTarget) => void
  onUnreadBack: (agentId: string) => void
  relatedSession: RelatedSessionTarget | null
  onRelatedSessionChange: (target: RelatedSessionTarget | null) => void
  onOpenSubagent: (parentAgentId: string) => void
  renderSubagentPreparation: (target: RelatedSessionTarget) => ReactNode
  onQuoteSelection: (agentId: string, text: string, context?: Omit<ComposerContextReference, 'id'>) => void
  onQuoteSelectionInSubagent: (agentId: string, text: string) => void
  relatedAgents: Agent[]
  renderSubagentComposer: (agent: Agent, active: boolean, renderTranscript: (outbox: TranscriptOutboxProps, followLatestSignal: number) => ReactNode) => ReactNode
  agentOpening: AgentOpeningState | null
  onBackFromAgentOpening: () => void
  onRetryAgentOpening: () => void
  onCheckAgentOpening: () => void
  readOnly: boolean
  activeView: WorkspaceView
  activeBrowserResource: BrowserResource | null
  browserController: BrowserResourcesController
  onBackFromBrowser: () => void
  onOpenBrowserResource: (resource: BrowserResource) => void
  activeComputerResource: ComputerResource | null
  computerController: ComputerResourcesController
  onBackFromComputer: () => void
  language: UiPreferences['language']
  stickyTurnPromptEnabled: boolean
  showFileEditor: boolean
  openWorkspaceFile: OpenWorkspaceFile | null
  openWorkspaceFiles: OpenWorkspaceFile[]
  retainedWorkspaceFileModels: OpenWorkspaceFile[]
  openAgentsCount: number
  openAgents: Agent[]
  activeTerminalId: string | null
  resourceAgentId: string | null
  permissionSwitchingAgentId: string | null
  agentSwitchingKind: 'permission' | 'runtime' | null
  terminalFocusRequest: { agentId: string; nonce: number } | null
  chatFollowLatestRequest: { agentId: string; nonce: number } | null
  agentCreationWorkspace?: string
  displayedProjects: ProjectGroup[]
  searchQuery: string
  searchHasQuery: boolean
  searchLoading: boolean
  searchScope: WorkspaceSearchScope
  searchCounts: WorkspaceSearchCounts
  onSearchScopeChange: (scope: WorkspaceSearchScope) => void
  globalFileSearchLoading: boolean
  visibleSearchTargetCount: number
  selectedSearchAgentId: string | null
  selectedSearchSessionHandle: string | null
  selectedSearchFileKey: string | null
  globalFileSearchMatches: GlobalWorkspaceFileSearchMatch[]
  globalFileSearchFailedProjectCount: number
  globalFileSearchIncomplete: boolean
  globalFileSearchQueryTooLong: boolean
  globalFileOpenError: string | null
  globalFileOpeningKey: string | null
  searchInputRef: RefObject<HTMLInputElement | null>
  archivedRuns: TaskHistoryEntry[]
  archivedAgents: Agent[]
  historyAgentSessions: AgentSessionHistoryItem[]
  historyMainPageKeys: ReadonlySet<string>
  historyProjects?: import('./agent-session-inventory').HistoryProject[]
  historyPartial?: boolean
  historyInventoryRevision?: number
  historyAvailableTags?: Array<{ name: string; count: number }>
  historySelectedTag?: string
  onHistorySelectTag?: (tag: string) => void
  openHistorySessionKeys: ReadonlySet<string>
  historyAgentSessionsLoading: boolean
  historyAgentSessionsError: string
  providerSessionTotal: number | null
  historySessionRevealRequest: { requestId: number; sessionHandle: string; sessionId: string } | null
  canLoadMoreHistoryAgentSessions: boolean
  now: number
  composerProps: ComposerProps
  acpComposerProps: AcpComposerProps
  onResumeStoppedAgent: (agentId: string) => void
  onArchiveStoppedAgent: (agentId: string) => void
  onNewAgent: (workspace?: string, command?: string) => void
  onOpenHistory: () => void
  onOpenKanban: () => void
  onOpenPlugins: () => void
  pluginsNavigationState: PluginsNavigationState
  onPluginsNavigationStateChange: Dispatch<SetStateAction<PluginsNavigationState>>
  onOpenAgentHomeConfiguration: (target: AgentHomeFileTarget) => void
  onOpenSearch: () => void
  onOpenShare: () => void
  onOpenAppMode: () => void
  onOpenTerminal: (agentId: string, options?: { focusTerminal?: boolean }) => void
  onOpenTerminalPath: (agentId: string, target: TerminalPathOpenTarget) => void
  onResolveTerminalPath: (agentId: string, target: TerminalPathOpenTarget) => Promise<TerminalPathOpenTarget | null> | TerminalPathOpenTarget | null
  onSearchTerminalWord: (agentId: string, query: string) => void
  onTerminalFollowOutputChange?: (agentId: string, state: TerminalFollowState) => void
  onAgentReadLatest: (
    agentId: string,
    readCut?: { runtimeEpoch: string; outputSeq: number } | null,
  ) => void
  onRuntimeModeChange: (agentId: string, mode: 'terminal' | 'chat') => void
  onForkAgent: (
    agentId: string,
    mode: 'same-worktree' | 'new-worktree',
    options?: { targetRuntime?: 'chat'; expectedRevision?: number }
  ) => Promise<void> | void
  onReviewAndCommit: (agentId: string) => void
  onSessionOutput: (agentId: string, handler: (data: string, replace?: boolean, outputSeq?: number | null, runtimeEpoch?: string, stateRevision?: number | null, cols?: number, rows?: number, kind?: 'output' | 'resize' | 'clear') => void) => () => void
  onOpenSearchAgent: (agentId: string) => void
  onOpenSearchSession: (session: AgentSessionHistoryItem) => void
  onOpenSearchFile: (match: GlobalWorkspaceFileSearchMatch) => void
  onRetryGlobalFileSearch: () => void
  onOpenContentSearch?: () => void
  onSearchQueryChange: (value: string) => void
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void
  onCloseSearch: () => void
  onBackToProjects: () => void
  onLoadMoreHistoryAgentSessions: () => boolean | Promise<boolean>
  onSearchHistoryAgentSessions: (query: string, signal: AbortSignal, project?: string) => Promise<AgentSessionHistoryItem[]>
  renderHistoryComposer: (props: AcpComposerProps) => ReactNode
  previewedHistorySession?: HistorySessionPreviewTarget | null
  previewedHistoryWorkspaceRootId?: string
  resolveHistoryWorkspaceRoot?: (workspace: string) => { workspaceRoot: string; workspaceRootId: string; workspaceRootSubpath?: string } | undefined
  onQuoteHistorySelection?: (text: string) => void
  onOpenHistoryUrlInFarming?: (url: string) => void
  onOpenLiveHistorySession?: (sessionKey: string) => boolean
  onPreviewHistorySession: (provider: string, sessionId: string, providerHomeId?: string, session?: AgentSessionHistoryItem) => void
  onCloseHistorySessionPreview?: () => void
  onContinueArchivedRun: (entry: TaskHistoryEntry) => void
  onOpenArchivedAgent: (agentId: string) => void
  onRestoreArchivedAgent: (agentId: string) => void
  onChangeWorkspaceFileDraft: (draft: string) => void
  onUpdateOpenWorkspaceFile: (
    target: WorkspaceOpenFileTarget,
    updater: WorkspaceOpenFileUpdater
  ) => OpenWorkspaceFile | null
  onResolveWorkspaceFile: (
    rootId: string,
    filePath: string,
    options?: WorkspaceFileResolveOptions,
  ) => Promise<WorkspaceFile>
  onSelectOpenWorkspaceFile: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => boolean
  onOpenWorkspaceFilePath: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onCopyReadOnlyShareLink: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  onOpenUrlInFarming?: (agentId: string, url: string) => void
  canNavigateWorkspaceBack: boolean
  canNavigateWorkspaceForward: boolean
  onNavigateWorkspaceHistory: (direction: -1 | 1) => boolean
  onCloseOpenWorkspaceFile: (agentId: string, filePath: string, workspaceRoot?: string) => void
  onCloseOpenWorkspaceFiles: (targets: WorkspaceOpenFileTarget[]) => void
  onReorderOpenWorkspaceFile: (sourceKey: string, targetKey: string, position: 'before' | 'after') => void
  onRevealWorkspaceFileInExplorer: (agentId: string, filePath: string, kind: 'directory' | 'file') => void
  onFocusWorkspaceFilesSearch: (agentId: string) => void
  onRecordWorkspaceNavigationCursor: (input: WorkspaceNavigationFileInput) => void
  onBackToAgentFromFile: (agentId: string) => void
  copy: CodeCopy
}

function viewTitle(copy: CodeCopy, view: WorkspaceView) {
  if (view === 'search') return copy.search
  if (view === 'history') return copy.history
  if (view === 'kanban') return copy.kanban
  if (view === 'plugins') return copy.plugins
  return 'Farming'
}

type EmptyWorkspaceAction = 'history' | 'new-agent' | 'plugins' | 'search' | 'share' | 'focus'

function EmptyWorkspaceActionGlyph({ action }: { action: EmptyWorkspaceAction }) {
  if (action === 'new-agent') return <NewAgentGlyph />
  if (action === 'plugins') return <PuzzleGlyph />
  if (action === 'search') return <SearchGlyph />
  if (action === 'history') return <HistoryGlyph />
  if (action === 'share') return <ShareGlyph />
  return <FocusModeGlyph />
}

function EmptyWorkspaceGuide({
  agentCreationWorkspace,
  onNewAgent,
  onOpenHistory,
  onOpenKanban,
  onOpenPlugins,
  onOpenSearch,
  onOpenShare,
  onOpenAppMode,
  copy,
}: {
  agentCreationWorkspace?: string
  onNewAgent: (workspace?: string, command?: string) => void
  onOpenHistory: () => void
  onOpenKanban: () => void
  onOpenPlugins: () => void
  onOpenSearch: () => void
  onOpenShare: () => void
  onOpenAppMode: () => void
  copy: CodeCopy
}) {
  const homeRef = useRef<HTMLDivElement>(null)
  const originBraceRef = useRef<HTMLSpanElement>(null)
  const targetBraceRef = useRef<HTMLSpanElement>(null)
  const [connectorBounds, setConnectorBounds] = useState<{
    height: number
    left: number
    top: number
    width: number
  } | null>(null)
  const utilityActions: Array<{
    action: EmptyWorkspaceAction
    title: string
    description: string
    onClick: () => void
  }> = [
    { action: 'search', title: copy.search, description: copy.emptyWorkspaceSearchDescription, onClick: onOpenSearch },
    { action: 'share', title: copy.sharePage, description: copy.emptyWorkspaceShareDescription, onClick: onOpenShare },
    { action: 'focus', title: copy.emptyWorkspaceFocus, description: copy.emptyWorkspaceFocusDescription, onClick: onOpenAppMode },
    { action: 'plugins', title: copy.plugins, description: copy.emptyWorkspacePluginsDescription, onClick: onOpenPlugins },
  ]

  useLayoutEffect(() => {
    const home = homeRef.current
    const originBrace = originBraceRef.current
    const targetBrace = targetBraceRef.current
    if (!home || !originBrace || !targetBrace) return

    const updateConnectorBounds = () => {
      const homeRect = home.getBoundingClientRect()
      const originRect = originBrace.getBoundingClientRect()
      const targetRect = targetBrace.getBoundingClientRect()
      if (homeRect.width === 0 || originRect.width === 0 || targetRect.width === 0) {
        setConnectorBounds(null)
        return
      }
      const left = originRect.right - homeRect.left + 5
      const top = originRect.top + originRect.height / 2 - homeRect.top
      const width = targetRect.left - homeRect.left - left
      const height = targetRect.top + targetRect.height / 2 - homeRect.top - top
      if (width <= 0 || height <= 0) {
        setConnectorBounds(null)
        return
      }
      setConnectorBounds(previous => {
        const next = { height, left, top, width }
        return previous
          && previous.height === next.height
          && previous.left === next.left
          && previous.top === next.top
          && previous.width === next.width
          ? previous
          : next
      })
    }

    updateConnectorBounds()
    const observer = new ResizeObserver(updateConnectorBounds)
    observer.observe(home)
    observer.observe(originBrace)
    observer.observe(targetBrace)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={homeRef} className="code-empty-home">
      <span ref={originBraceRef} className="code-empty-home-brace" data-testid="code-empty-home-brace" aria-hidden="true">
        <svg viewBox="0 0 12 28">
          <path d="M2 1.25h1.2c2.25 0 3.2 1.55 3.2 4.1v4.05c0 2.5 1.05 4.05 3.6 4.6-2.55.55-3.6 2.1-3.6 4.6v4.05c0 2.55-.95 4.1-3.2 4.1H2" />
        </svg>
      </span>
      {connectorBounds && (
        <svg
          className="code-empty-home-connector"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={connectorBounds}
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="code-empty-home-connector-weight" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="white" stopOpacity="0" />
              <stop offset="0.56" stopColor="white" stopOpacity="0.65" />
              <stop offset="0.78" stopColor="white" stopOpacity="1" />
              <stop offset="1" stopColor="white" stopOpacity="1" />
            </linearGradient>
            <mask id="code-empty-home-connector-mask" maskUnits="objectBoundingBox">
              <rect width="100%" height="100%" fill="url(#code-empty-home-connector-weight)" />
            </mask>
          </defs>
          <path className="code-empty-home-connector-base" d="M0 0C200 0-100 100 100 100" />
          <path
            className="code-empty-home-connector-growth"
            d="M0 0C200 0-100 100 100 100"
            mask="url(#code-empty-home-connector-mask)"
          />
        </svg>
      )}
      <header className="code-empty-home-header">
        <h2>{copy.emptyWorkspaceWelcome}</h2>
        <p>{copy.emptyWorkspaceWelcomeDescription}</p>
      </header>
      <div className="code-empty-home-action-map">
        <span ref={targetBraceRef} className="code-empty-home-target-brace" data-testid="code-empty-home-target-brace" aria-hidden="true">
          <svg viewBox="0 0 30 100" preserveAspectRatio="none">
            <path d="M28 1h-2.4C16 1 14 8.5 14 20v14c0 8.6-4 13.9-14 16 10 2.1 14 7.4 14 16v14c0 11.5 2 19 11.6 19H28" />
          </svg>
        </span>
        <div className="code-empty-home-actions">
          <div className="code-empty-home-primary">
            <button
              type="button"
              className="code-empty-home-card primary"
              data-testid="code-empty-home-new-agent"
              onClick={() => onNewAgent(agentCreationWorkspace)}
            >
              <span className="code-empty-home-card-icon"><EmptyWorkspaceActionGlyph action="new-agent" /></span>
              <strong>{copy.newAgent}</strong>
              <span>{copy.emptyWorkspaceNewAgentDescription}</span>
            </button>
            <button
              type="button"
              className="code-empty-home-card primary history"
              data-testid="code-empty-home-history"
              onClick={onOpenHistory}
            >
              <span className="code-empty-home-card-icon"><EmptyWorkspaceActionGlyph action="history" /></span>
              <strong>{copy.emptyWorkspaceContinue}</strong>
              <span>{copy.emptyWorkspaceContinueDescription}</span>
            </button>
            <button
              type="button"
              className="code-empty-home-card primary"
              data-testid="code-empty-home-kanban"
              onClick={onOpenKanban}
            >
              <span className="code-empty-home-card-icon"><BeeGlyph /></span>
              <strong>{copy.kanban}</strong>
              <span>{copy.emptyWorkspaceKanbanDescription}</span>
            </button>
          </div>
          <div className="code-empty-home-utilities">
            {utilityActions.map(item => (
              <button
                key={item.action}
                type="button"
                className="code-empty-home-card utility"
                data-testid={`code-empty-home-${item.action}`}
                onClick={item.onClick}
              >
                <span className="code-empty-home-card-icon"><EmptyWorkspaceActionGlyph action={item.action} /></span>
                <span className="code-empty-home-card-copy">
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function SubagentHeading({ agent, fallback }: { agent?: Agent; fallback: string }) {
  const current = useAgentWithLiveState(agent)
  return <strong>{current ? subagentTitle(current, fallback) : fallback}</strong>
}

export function CodeMainArea({
  unreadProjects,
  unreadNavigationViewport,
  unreadNavigationEnabled,
  onOpenUnreadTarget,
  onUnreadBack,
  agentOpening,
  onBackFromAgentOpening,
  onRetryAgentOpening,
  onCheckAgentOpening,
  readOnly,
  activeView,
  activeBrowserResource,
  browserController,
  onBackFromBrowser,
  onOpenBrowserResource,
  activeComputerResource,
  computerController,
  onBackFromComputer,
  language,
  stickyTurnPromptEnabled,
  showFileEditor,
  openWorkspaceFile,
  openWorkspaceFiles,
  retainedWorkspaceFileModels,
  openAgentsCount,
  openAgents,
  activeTerminalId,
  resourceAgentId,
  permissionSwitchingAgentId,
  agentSwitchingKind,
  terminalFocusRequest,
  chatFollowLatestRequest,
  agentCreationWorkspace,
  displayedProjects,
  searchQuery,
  searchHasQuery,
  searchLoading,
  searchScope,
  searchCounts,
  onSearchScopeChange,
  globalFileSearchLoading,
  visibleSearchTargetCount,
  selectedSearchAgentId,
  selectedSearchSessionHandle,
  selectedSearchFileKey,
  globalFileSearchMatches,
  globalFileSearchFailedProjectCount,
  globalFileSearchIncomplete,
  globalFileSearchQueryTooLong,
  globalFileOpenError,
  globalFileOpeningKey,
  searchInputRef,
  archivedRuns,
  archivedAgents,
  historyAgentSessions,
  historyMainPageKeys,
  historyProjects,
  historyPartial,
  historyInventoryRevision,
  historyAvailableTags,
  historySelectedTag,
  onHistorySelectTag,
  openHistorySessionKeys,
  historyAgentSessionsLoading,
  historyAgentSessionsError,
  providerSessionTotal,
  historySessionRevealRequest,
  canLoadMoreHistoryAgentSessions,
  now,
  composerProps,
  acpComposerProps,
  onResumeStoppedAgent,
  onArchiveStoppedAgent,
  onNewAgent,
  onOpenHistory,
  onOpenPlugins,
  onOpenKanban,
  pluginsNavigationState,
  onPluginsNavigationStateChange,
  onOpenAgentHomeConfiguration,
  onOpenSearch,
  onOpenShare,
  onOpenAppMode,
  onOpenTerminal,
  onOpenTerminalPath,
  onResolveTerminalPath,
  onSearchTerminalWord,
  onTerminalFollowOutputChange,
  onAgentReadLatest,
  onRuntimeModeChange,
  onForkAgent,
  onReviewAndCommit,
  onSessionOutput,
  onOpenSearchAgent,
  onOpenSearchSession,
  onOpenSearchFile,
  onRetryGlobalFileSearch,
  onOpenContentSearch,
  onSearchQueryChange,
  onSearchKeyDown,
  onCloseSearch,
  onBackToProjects,
  onLoadMoreHistoryAgentSessions,
  onSearchHistoryAgentSessions,
  renderHistoryComposer,
  previewedHistorySession = null,
  previewedHistoryWorkspaceRootId,
  resolveHistoryWorkspaceRoot,
  onQuoteHistorySelection,
  onOpenHistoryUrlInFarming,
  onOpenLiveHistorySession,
  onPreviewHistorySession,
  onCloseHistorySessionPreview,
  onContinueArchivedRun,
  onOpenArchivedAgent,
  onRestoreArchivedAgent,
  onChangeWorkspaceFileDraft,
  onUpdateOpenWorkspaceFile,
  onResolveWorkspaceFile,
  onSelectOpenWorkspaceFile,
  onOpenWorkspaceFilePath,
  onCopyReadOnlyShareLink,
  onOpenUrlInFarming,
  canNavigateWorkspaceBack,
  canNavigateWorkspaceForward,
  onNavigateWorkspaceHistory,
  onCloseOpenWorkspaceFile,
  onCloseOpenWorkspaceFiles,
  onReorderOpenWorkspaceFile,
  onRevealWorkspaceFileInExplorer,
  onFocusWorkspaceFilesSearch,
  onRecordWorkspaceNavigationCursor,
  onBackToAgentFromFile,
  copy,
  relatedAgents,
  relatedSession,
  onRelatedSessionChange: setRelatedSession,
  onOpenSubagent: openSubagent,
  renderSubagentPreparation,
  onQuoteSelection,
  onQuoteSelectionInSubagent,
  renderSubagentComposer,
}: CodeMainAreaProps) {
  const [compactRelatedActive, setCompactRelatedActive] = useState(true)
  const [kanbanOrigin, setKanbanOrigin] = useState<{ agentId: string; cardId: string | null; board: string | null } | null>(null)
  const openKanbanAgent = useCallback((agentId: string, cardId?: string) => {
    const params = new URLSearchParams(location.search)
    setKanbanOrigin({ agentId, cardId: cardId || params.get('id'), board: params.get('board') })
    onOpenSearchAgent(agentId)
  }, [onOpenSearchAgent])
  function returnToKanban(card = false) {
    onOpenKanban()
    replaceInteractionHistoryState(history.state, kanbanUrl(card ? kanbanOrigin?.cardId || undefined : undefined, kanbanOrigin?.board))
  }
  const unreadSurfaceRef = useRef<HTMLDivElement | null>(null)
  const [relatedRatio, setRelatedRatio] = useState(() => {
    try { const value = Number(localStorage.getItem('farming.code.relatedRatio.v1')); return value > 0 && value < 1 ? value : 0.5 }
    catch { return 0.5 }
  })
  const [relatedWidth, setRelatedWidth] = useState(0)
  const relatedTriggerRef = useRef<HTMLElement | null>(null)
  const selectRelatedSession = useCallback((target: RelatedSessionTarget) => {
    relatedTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const parent = relatedAgents.find(agent => agent.id === target.parentAgentId)
    setCompactRelatedActive(true)
    setRelatedSession({ ...target, parentSessionKey: parent?.providerSessionKey })
  }, [relatedAgents, setRelatedSession])
  const closeRelatedSession = useCallback(() => {
    setRelatedSession(null)
    const trigger = relatedTriggerRef.current
    if (trigger?.isConnected) trigger.focus({ preventScroll: true })
  }, [setRelatedSession])
  const requestSubagent = useCallback((parentAgentId: string) => {
    relatedTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openSubagent(parentAgentId)
  }, [openSubagent])
  useEffect(() => {
    if (!relatedSession) return
    setCompactRelatedActive(true)
    setRelatedRatio(0.5)
  }, [relatedSession])
  const [expandedTerminalComposerId, setExpandedTerminalComposerId] = useState<string | null>(null)
  const [chatComposerCollapseRequested, setChatComposerCollapseRequested] = useState(false)
  const [dismissedBrowserPreviewKeys, setDismissedBrowserPreviewKeys] = useState<Set<string>>(() => new Set())
  const [goalPreview, setGoalPreview] = useState<{ agentId: string; goal: AgentGoal; completedUntil: number | null } | null>(null)
  const [activePlanPreview, setActivePlanPreview] = useState<{
    agentId: string
    plan: AgentTranscriptProcessItem
  } | null>(null)
  const [expandedAgentActivity, setExpandedAgentActivity] = useState<string | null>(null)
  const [resourceAgentPanelOpen, setResourceAgentPanelOpen] = useState(readResourceAgentPanelOpen)
  const [resourceAgentWidth, setResourceAgentWidth] = useState(DEFAULT_RESOURCE_AGENT_WIDTH)
  const [resourceAgentWidthMax, setResourceAgentWidthMax] = useState(MAX_RESOURCE_AGENT_WIDTH)
  const preferredResourceAgentWidthRef = useRef<number | null>(null)
  const mainAreaRef = useRef<HTMLElement | null>(null)
  const [relatedSessionFits, setRelatedSessionFits] = useState(false)
  useLayoutEffect(() => {
    const main = mainAreaRef.current
    if (!main) return
    const measure = () => { setRelatedWidth(main.clientWidth); setRelatedSessionFits(main.clientWidth >= 841 && !isCompactViewport()) }
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    const compactQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    compactQuery.addEventListener('change', measure)
    measure()
    return () => { observer.disconnect(); compactQuery.removeEventListener('change', measure) }
  }, [])
  const resourceAgentResizeGestureRef = useRef<{
    pointerId: number
    target: HTMLDivElement
  } | null>(null)
  const [composerCollapseSupported, setComposerCollapseSupported] = useState(supportsComposerCollapse)
  const [fileEditorPane, setFileEditorPane] = useState<FileEditorPaneComponent | null>(() => loadedFileEditorPane)
  const [fileEditorPaneLoadError, setFileEditorPaneLoadError] = useState<unknown>(null)
  const ReadyFileEditorPane = fileEditorPane ?? loadedFileEditorPane
  const fileEditorRequested = showFileEditor && openWorkspaceFile !== null

  useEffect(() => {
    if (!fileEditorRequested || ReadyFileEditorPane) return undefined
    let active = true
    const timeout = window.setTimeout(() => {
      if (!active) return
      active = false
      setFileEditorPaneLoadError(new Error('File editor loading timed out'))
    }, FILE_EDITOR_LOAD_TIMEOUT_MS)
    void loadFileEditorPaneModule().then(module => {
      if (active) setFileEditorPane(() => module.default)
    }).catch(error => {
      if (active) setFileEditorPaneLoadError(error)
    }).finally(() => window.clearTimeout(timeout))
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [ReadyFileEditorPane, fileEditorRequested])

  const activeAgent = activeTerminalId
    ? openAgents.find(agent => agent.id === activeTerminalId) || null
    : null
  const openingBusy = agentOpening !== null
  const historyReturn = useRef<{ panel: HTMLElement; scroll: number; focus: HTMLElement | null } | null>(null)
  useLayoutEffect(() => {
    if (previewedHistorySession || !historyReturn.current) return
    const { panel, scroll, focus } = historyReturn.current
    historyReturn.current = null
    if (activeView !== 'history' || !panel.isConnected) return
    panel.scrollTop = scroll
    focus?.focus({ preventScroll: true })
  }, [activeView, previewedHistorySession])
  const sideView = activeView !== 'projects' ? activeView : agentOpening?.target.source === 'search' || agentOpening?.target.source === 'history' ? agentOpening.target.source : null
  const browserWorkspaceVisible = !openingBusy && activeView === 'projects' && activeBrowserResource !== null
  const computerWorkspaceVisible = !openingBusy && activeView === 'projects' && activeComputerResource !== null
  const resourceWorkspaceVisible = browserWorkspaceVisible
    || computerWorkspaceVisible
    || (!openingBusy && activeView === 'projects' && showFileEditor && openWorkspaceFile !== null)
  const agentWorkspaceVisible = !openingBusy && activeView === 'projects'
    && !browserWorkspaceVisible
    && !computerWorkspaceVisible
    && !(showFileEditor && openWorkspaceFile)
  const resourceAgentPanelVisible = resourceWorkspaceVisible
    && resourceAgentPanelOpen
    && resourceAgentId !== null
    && activeTerminalId === resourceAgentId
  const agentSurfaceVisible = agentWorkspaceVisible || resourceAgentPanelVisible
  const relatedSessionVisible = agentWorkspaceVisible && relatedSession?.parentAgentId === activeTerminalId
    && (!relatedSession.parentSessionKey || relatedSession.parentSessionKey === activeAgent?.providerSessionKey)
  const subagentAgent = relatedSession?.subagentSessionKey || relatedSession?.subagentAgentId
    ? relatedAgents.find(agent => (relatedSession.subagentAgentId ? agent.id === relatedSession.subagentAgentId : agent.providerSessionKey === relatedSession.subagentSessionKey)
      && Boolean(agent.providerSessionKey) && !agent.providerSessionTemporary
      && agent.subagentParentSessionKey === relatedSession.parentSessionKey) : undefined
  const restoredPreparedSelection = useRef<RelatedSessionTarget['preparedSelection']>(undefined)
  useLayoutEffect(() => {
    if (!relatedSessionVisible || !subagentAgent || !relatedSession?.preparedSelection) return
    if (restoredPreparedSelection.current === relatedSession.preparedSelection) return
    restoredPreparedSelection.current = relatedSession.preparedSelection
    // Preparation may finish after the reader has moved focus elsewhere.
    if (document.activeElement !== document.body) return
    const input = mainAreaRef.current?.querySelector<ComposerInputElement>('[data-testid="code-subagent-panel"] [data-composer-rich-input]')
    if (input) {
      input.focus({ preventScroll: true })
      input.setSelectionRange(relatedSession.preparedSelection.start, relatedSession.preparedSelection.end)
    }
  }, [relatedSessionVisible, subagentAgent, relatedSession?.preparedSelection])
  const [subagentLoadingExpired, setSubagentLoadingExpired] = useState(false)
  useEffect(() => {
    setSubagentLoadingExpired(false)
    if (!relatedSessionVisible || !(relatedSession?.subagentSessionKey || relatedSession?.subagentAgentId) || subagentAgent) return
    const timer = window.setTimeout(() => setSubagentLoadingExpired(true), 15000)
    return () => window.clearTimeout(timer)
  }, [relatedSessionVisible, relatedSession?.subagentSessionKey, relatedSession?.subagentAgentId, subagentAgent])
  const acpComposerActive = isAcpRuntime(activeAgent)
  const subagentCommandAvailable = Boolean(
    !readOnly
    && !resourceAgentPanelVisible
    && canCreateSubagent(activeAgent),
  )
  const subagentHostCommands: AcpAvailableCommand[] = subagentCommandAvailable
    ? [{
      name: 'side',
      description: language === 'zh' ? '从当前上下文新建子 Agent' : 'Create Subagent from current context',
    }]
    : []
  const submitAcpComposer = (draft?: string, options?: { oppositeFollowUpBehavior?: boolean }) => {
    if (
      subagentCommandAvailable
      && (draft || '').trim() === '/side'
      && acpComposerProps.attachments.length === 0
      && activeAgent
    ) {
      acpComposerProps.onDraftChange('')
      requestSubagent(activeAgent.id)
      return true
    }
    return acpComposerProps.onSubmit(draft, options)
  }
  const activeBrowserPreviews = activeAgent
    ? (browserController.byAgentId.get(activeAgent.id) ?? [])
      .filter(resource => resource.status === 'running' || resource.status === 'reconnecting')
      .filter(resource => resource.id !== activeBrowserResource?.id)
      .filter(resource => !dismissedBrowserPreviewKeys.has(`${resource.id}:${resource.generation}`))
      .sort((left, right) => left.updatedAt - right.updatedAt)
    : []
  const visibleGoal = goalPreview && goalPreview.agentId === activeAgent?.id
    && (goalPreview.goal.status !== 'complete' || goalPreview.completedUntil !== null || expandedAgentActivity === 'goal') ? goalPreview.goal : null
  const visibleActivePlan = activePlanPreview && activePlanPreview.agentId === activeAgent?.id
    ? activePlanPreview.plan
    : null
  const expandedBrowserResourceId = expandedAgentActivity?.startsWith('browser:')
    ? expandedAgentActivity.slice('browser:'.length)
    : null
  const expandedBrowserAvailable = expandedBrowserResourceId === null
    || activeBrowserPreviews.some(resource => resource.id === expandedBrowserResourceId)
  const activePaneVisible = agentSurfaceVisible && (!relatedSessionVisible || relatedSessionFits || !compactRelatedActive)
  const showBrowserMenu = activePaneVisible && activeBrowserPreviews.length > 0 && !isCompactViewport()
  const browserOwnerAgent = activeBrowserResource
    ? openAgents.find(agent => agent.id === activeBrowserResource.ownerAgentId) || null
    : null
  const browserOwnerName = browserOwnerAgent
    ? agentTitle(browserOwnerAgent)
    : activeBrowserResource?.ownerAgentId || ''
  const visibleTerminalComposerId = agentSurfaceVisible && activeAgent?.runtimeBinding.kind === 'terminal'
    ? activeAgent.id
    : null
  const composerCollapseRequested = visibleTerminalComposerId
    ? expandedTerminalComposerId !== visibleTerminalComposerId
    : chatComposerCollapseRequested
  const canCollapseChatComposer = composerCollapseSupported
    && activeView === 'projects'
    && (!showFileEditor || resourceAgentPanelVisible)
    && openAgentsCount > 0
  const canCollapseComposer = visibleTerminalComposerId !== null || canCollapseChatComposer
  const composerCollapsed = canCollapseComposer && composerCollapseRequested

  const toggleResourceAgentPanel = useCallback(() => {
    if (!resourceAgentId) return
    const nextOpen = !resourceAgentPanelOpen
    writeResourceAgentPanelOpen(nextOpen)
    if (nextOpen && activeTerminalId !== resourceAgentId) {
      onOpenTerminal(resourceAgentId, { focusTerminal: false })
    }
    setResourceAgentPanelOpen(nextOpen)
  }, [activeTerminalId, onOpenTerminal, resourceAgentId, resourceAgentPanelOpen])

  const updateResourceAgentWidth = useCallback((clientX: number) => {
    const mainRect = mainAreaRef.current?.getBoundingClientRect()
    if (!mainRect) return
    const maxWidth = maxResourceAgentWidth(mainRect.width)
    const rawWidth = mainRect.right - clientX
    setResourceAgentWidthMax(maxWidth)
    const width = clampResourceAgentWidth(rawWidth, mainRect.width)
    preferredResourceAgentWidthRef.current = width
    setResourceAgentWidth(width)
  }, [])

  const handleResourceAgentResizeKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    let nextWidth: number | null = null
    if (event.key === 'ArrowLeft') nextWidth = resourceAgentWidth + 16
    else if (event.key === 'ArrowRight') nextWidth = resourceAgentWidth - 16
    else if (event.key === 'Home') nextWidth = MIN_RESOURCE_AGENT_WIDTH
    else if (event.key === 'End') nextWidth = resourceAgentWidthMax
    if (nextWidth === null) return
    event.preventDefault()
    const width = Math.max(MIN_RESOURCE_AGENT_WIDTH, Math.min(resourceAgentWidthMax, nextWidth))
    preferredResourceAgentWidthRef.current = width
    setResourceAgentWidth(width)
  }, [resourceAgentWidth, resourceAgentWidthMax])

  const beginResourceAgentResize = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || resourceAgentResizeGestureRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resourceAgentResizeGestureRef.current = {
      pointerId: event.pointerId,
      target: event.currentTarget,
    }
    document.body.classList.add('code-resizing-resource-agent')
    updateResourceAgentWidth(event.clientX)
  }, [updateResourceAgentWidth])

  const finishResourceAgentResize = useCallback((
    target: HTMLDivElement,
    pointerId: number,
    clientX?: number,
  ) => {
    const gesture = resourceAgentResizeGestureRef.current
    if (!gesture || gesture.pointerId !== pointerId) return
    if (clientX !== undefined) updateResourceAgentWidth(clientX)
    resourceAgentResizeGestureRef.current = null
    document.body.classList.remove('code-resizing-resource-agent')
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  }, [updateResourceAgentWidth])

  useEffect(() => () => {
    const gesture = resourceAgentResizeGestureRef.current
    resourceAgentResizeGestureRef.current = null
    document.body.classList.remove('code-resizing-resource-agent')
    if (gesture?.target.hasPointerCapture(gesture.pointerId)) {
      gesture.target.releasePointerCapture(gesture.pointerId)
    }
  }, [])

  useLayoutEffect(() => {
    if (!resourceAgentPanelVisible || typeof ResizeObserver === 'undefined') return undefined
    const element = mainAreaRef.current
    if (!element) return undefined
    const reconcileWidth = () => {
      const mainWidth = element.getBoundingClientRect().width
      const maxWidth = maxResourceAgentWidth(mainWidth)
      setResourceAgentWidthMax(maxWidth)
      // Follow available workspace space until the user chooses a width.
      const preferredWidth = preferredResourceAgentWidthRef.current ?? Math.min(
        Math.floor((mainWidth - 1) / 2),
        Math.max(
          DEFAULT_RESOURCE_AGENT_WIDTH,
          Math.min(MAX_DEFAULT_RESOURCE_AGENT_WIDTH, Math.round(mainWidth * 0.4)),
        ),
      )
      setResourceAgentWidth(clampResourceAgentWidth(preferredWidth, mainWidth))
    }
    reconcileWidth()
    const observer = new ResizeObserver(reconcileWidth)
    observer.observe(element)
    return () => observer.disconnect()
  }, [resourceAgentPanelVisible])

  useEffect(() => {
    if (!resourceAgentPanelOpen || activeView !== 'projects' || !resourceAgentId) return
    if (activeTerminalId !== resourceAgentId) {
      onOpenTerminal(resourceAgentId, { focusTerminal: false })
    }
  }, [activeTerminalId, activeView, onOpenTerminal, resourceAgentId, resourceAgentPanelOpen])

  useLayoutEffect(() => {
    setExpandedTerminalComposerId(expandedId => expandedId === visibleTerminalComposerId ? expandedId : null)
  }, [visibleTerminalComposerId])

  useEffect(() => {
    setExpandedAgentActivity(null)
  }, [activeAgent?.id])

  useEffect(() => {
    if (expandedAgentActivity === 'plan' && !visibleActivePlan) {
      setExpandedAgentActivity(null)
      return
    }
    if ((expandedAgentActivity === 'browsers' || expandedBrowserResourceId)
      && (!expandedBrowserAvailable || !showBrowserMenu)) {
      setExpandedAgentActivity(null)
    }
  }, [showBrowserMenu, expandedAgentActivity, expandedBrowserAvailable, expandedBrowserResourceId, visibleActivePlan])

  const goalCompletionDeadline = goalPreview?.completedUntil
  useEffect(() => {
    if (!goalCompletionDeadline) return
    const timer = window.setTimeout(() => {
      setGoalPreview(current => current?.completedUntil === goalCompletionDeadline
        ? { ...current, completedUntil: null } : current)
    }, Math.max(0, goalCompletionDeadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [goalCompletionDeadline])

  const publishGoal = useCallback((agentId: string, goal: AgentGoal | null) => {
    setGoalPreview(current => {
      if (!goal) return current?.agentId === agentId ? null : current
      if (current?.agentId === agentId && JSON.stringify(current.goal) === JSON.stringify(goal)) return current
      const sameGoal = current?.agentId === agentId && sameAgentGoal(current.goal, goal)
      const completedUntil = goal.status === 'complete' && sameGoal
        ? current.goal.status === 'complete' ? current.completedUntil : Date.now() + 5000
        : null
      return { agentId, goal, completedUntil }
    })
  }, [])

  const publishActivePlan = useCallback((agentId: string, plan: AgentTranscriptProcessItem | undefined) => {
    setActivePlanPreview(current => {
      if (!plan) return current?.agentId === agentId ? null : current
      return current?.agentId === agentId
        && current.plan.detail === plan.detail
        && current.plan.completedSteps === plan.completedSteps
        && current.plan.totalSteps === plan.totalSteps
        && current.plan.currentStep === plan.currentStep
        ? current
        : { agentId, plan }
    })
  }, [])

  useEffect(() => {
    const mediaQuery = window.matchMedia('(hover: hover) and (pointer: fine)')
    const updateCollapseSupport = () => setComposerCollapseSupported(supportsComposerCollapse())
    updateCollapseSupport()
    mediaQuery.addEventListener('change', updateCollapseSupport)
    window.addEventListener('resize', updateCollapseSupport)
    return () => {
      mediaQuery.removeEventListener('change', updateCollapseSupport)
      window.removeEventListener('resize', updateCollapseSupport)
    }
  }, [])

  useEffect(() => {
    if (!canCollapseChatComposer && chatComposerCollapseRequested) {
      setChatComposerCollapseRequested(false)
    }
  }, [canCollapseChatComposer, chatComposerCollapseRequested])

  // Detach the refreshCapability methods so calling them does not pull the whole
  // controller objects into the deps (they would rerun and remount the viewers).
  const refreshBrowserCapability = browserController.refreshCapability
  const refreshComputerCapability = computerController.refreshCapability
  const refreshPluginCapabilities = useCallback(() => {
    refreshBrowserCapability()
    refreshComputerCapability()
  }, [refreshBrowserCapability, refreshComputerCapability])

  const updateComposerCollapsed = useCallback((collapsed: boolean) => {
    if (visibleTerminalComposerId) {
      setExpandedTerminalComposerId(collapsed ? null : visibleTerminalComposerId)
      return
    }
    setChatComposerCollapseRequested(collapsed)
  }, [visibleTerminalComposerId])

  const dismissComposerKeyboardOnMainPress = useCallback((event: ReactSyntheticEvent<HTMLElement>) => {
    if (!isTouchInputViewport()) return
    const target = event.target
    if (target instanceof Element && target.closest('.code-composer')) return
    const activeElement = document.activeElement
    if (!(activeElement instanceof HTMLElement)) return
    if (!activeElement.closest('.code-composer')) return
    if (
      activeElement instanceof HTMLTextAreaElement
      || activeElement.isContentEditable
      || activeElement.getAttribute('role') === 'textbox'
    ) {
      activeElement.blur()
    }
  }, [])

  const quoteRelatedSelectionInParent = (text: string) => {
    if (readOnly || !relatedSession) return
    onQuoteSelection(relatedSession.parentAgentId, `Source: ${relatedSession.title} (${relatedSession.sessionId})\n\n${text}`)
    setCompactRelatedActive(false)
    updateComposerCollapsed(false)
    window.requestAnimationFrame(() => {
      const input = mainAreaRef.current?.querySelector<ComposerInputElement>('.code-composer-shell [data-composer-rich-input]')
      if (input) {
        input.focus({ preventScroll: true })
        input.setSelectionRange(input.value.length, input.value.length)
        input.scrollTop = input.scrollHeight
      }
    })
  }

  const browserPreview = activeBrowserPreviews.length > 0 ? (
    <BrowserActivityPreview
      resources={activeBrowserPreviews}
      language={language}
      expandedResourceId={expandedBrowserResourceId}
      onToggle={resource => setExpandedAgentActivity(current => {
        const key = `browser:${resource.id}`
        return current === key ? 'browsers' : key
      })}
      onOpen={onOpenBrowserResource}
      onDismiss={resource => setDismissedBrowserPreviewKeys(current => {
        const next = new Set(current)
        next.add(`${resource.id}:${resource.generation}`)
        return next
      })}
    />
  ) : null
  const browserButtonRef = useRef<HTMLButtonElement>(null)
  const browserListRef = useRef<HTMLDivElement>(null)
  const browserListOpen = showBrowserMenu && (expandedAgentActivity === 'browsers' || !!expandedBrowserResourceId)
  useDismissiblePopover(browserListOpen, browserListRef, browserButtonRef, () => setExpandedAgentActivity(null))
  const browserLabel = language === 'zh' ? `浏览器（${activeBrowserPreviews.length}）` : `Browsers (${activeBrowserPreviews.length})`
  const browserActivity = showBrowserMenu ? {
    trigger: (
      <button type="button" ref={browserButtonRef} className="code-agent-chat-browser-toggle"
        aria-expanded={browserListOpen} aria-label={browserLabel} title={browserLabel}
        data-testid={acpComposerActive ? 'code-chat-browser-toggle' : 'code-terminal-browser-toggle'}
        onClick={() => setExpandedAgentActivity(browserListOpen ? null : 'browsers')}>
        <BrowserGlyph />
      </button>
    ),
    panel: browserListOpen ? (
      <div ref={browserListRef} className="code-agent-chat-browser-list" role="group" aria-label={browserLabel} data-testid="code-browser-preview-list">
        {browserPreview}
      </div>
    ) : null,
  } : undefined
  const activityDock = agentSurfaceVisible && (visibleGoal || expandedAgentActivity === 'goal' || visibleActivePlan) ? (
    <section
      className="code-agent-activity-dock"
      data-testid="code-agent-activity-dock"
      aria-label="Agent activity"
      onKeyDown={event => {
        if (event.key !== 'Escape' || expandedAgentActivity === null) return
        event.stopPropagation()
        setExpandedAgentActivity(null)
      }}
    >
      {visibleGoal || expandedAgentActivity === 'goal' ? <AgentGoalActivityPreview key={activeAgent?.id} goal={visibleGoal} copy={copy}
        agentId={readOnly ? undefined : activeAgent?.id} sessionId={activeAgent?.providerSessionId || undefined}
        expanded={expandedAgentActivity === 'goal'}
        onExpandedChange={open => setExpandedAgentActivity(current => open ? 'goal' : current === 'goal' ? null : current)} /> : null}
      {visibleActivePlan ? (
        <AgentPlanActivityPreview
          plan={visibleActivePlan}
          expanded={expandedAgentActivity === 'plan'}
          onToggle={() => setExpandedAgentActivity(current => current === 'plan' ? null : 'plan')}
        />
      ) : null}
    </section>
  ) : null

  return (
    <SubagentNavigation.Provider value={readOnly ? null : requestSubagent}>
    <RelatedSessionNavigation.Provider value={selectRelatedSession}>
    <CommunicationPeerNavigation.Provider value={{ resolve: (parentAgentId, sessionId) => {
      const peer = communicationPeer(relatedAgents, parentAgentId, sessionId)
      return peer
    }, resolveAgent: (agentId, sessionKey) => communicationAgentPeer(relatedAgents, agentId, sessionKey),
      open: readOnly ? undefined : onOpenSearchAgent }}>
    <main
      ref={mainAreaRef}
      className={`code-main ${resourceAgentPanelVisible ? 'resource-agent-side-open' : ''} ${relatedSessionVisible ? `related-session-open ${relatedSessionFits ? '' : `related-session-compact ${compactRelatedActive ? 'related-session-child-active' : ''}`}` : ''}`.trim()}
      data-testid="code-main"
      style={{ ...(resourceAgentPanelVisible ? { '--code-resource-agent-width': `${resourceAgentWidth}px` } : {}),
        '--code-related-parent-width': `${Math.min(Math.max(480, relatedWidth * relatedRatio), Math.max(480, relatedWidth - 361))}px`,
      } as CSSProperties}
      onPointerDownCapture={dismissComposerKeyboardOnMainPress}
      onTouchStartCapture={dismissComposerKeyboardOnMainPress}
    >
      {agentOpening && <AgentOpeningPane key={agentOpening.intent} state={agentOpening} copy={copy} language={language} readOnly={readOnly}
        onBack={onBackFromAgentOpening} onRetry={onRetryAgentOpening} onCheck={onCheckAgentOpening} />}
      {sideView ? (
        <section
          hidden={activeView === 'projects'}
          className={`code-side-view-panel ${sideView === 'search' ? 'code-search-view' : ''} ${sideView === 'history' ? previewedHistorySession ? 'code-history-chat' : 'code-history-view' : ''} ${sideView === 'plugins' ? 'code-plugins-view' : ''}`}
          data-testid="code-side-view-panel"
        >
          {sideView === 'search' ? (
            <SearchPanel
              query={searchQuery}
              displayedProjects={displayedProjects}
              hasQuery={searchHasQuery}
              loading={searchLoading}
              scope={searchScope}
              counts={searchCounts}
              onScopeChange={onSearchScopeChange}
              fileSearchLoading={globalFileSearchLoading}
              resultCount={visibleSearchTargetCount}
              selectedAgentId={selectedSearchAgentId}
              selectedSessionHandle={selectedSearchSessionHandle}
              selectedFileKey={selectedSearchFileKey}
              fileMatches={globalFileSearchMatches}
              fileSearchFailedProjectCount={globalFileSearchFailedProjectCount}
              fileSearchIncomplete={globalFileSearchIncomplete}
              queryTooLong={globalFileSearchQueryTooLong}
              fileOpenError={globalFileOpenError}
              openingFileKey={globalFileOpeningKey}
              inputRef={searchInputRef}
              onQueryChange={onSearchQueryChange}
              onKeyDown={onSearchKeyDown}
              onClearSearch={onCloseSearch}
              onBack={onCloseSearch}
              onOpenAgent={onOpenSearchAgent}
              onOpenSession={onOpenSearchSession}
              onOpenFile={onOpenSearchFile}
              onRetryFileSearch={onRetryGlobalFileSearch}
              onOpenContentSearch={onOpenContentSearch}
              copy={copy}
            />
          ) : sideView === 'kanban' ? (
            <Suspense fallback={<span role="status">{copy.kanban}…</span>}>
              <KanbanPage zh={language === 'zh'} project={agentCreationWorkspace} openAgent={openKanbanAgent} readOnly={readOnly} />
            </Suspense>
          ) : sideView === 'history' ? (
            <>
              {previewedHistorySession && (
                <HistorySessionPreviewPane
                  key={`${previewedHistorySession.provider}:${previewedHistorySession.providerHomeId || 'default'}:${previewedHistorySession.sessionId}`}
                  target={previewedHistorySession}
                  readOnly={readOnly}
                  language={language}
                  onBack={() => onCloseHistorySessionPreview?.()}
                  composer={activeView === 'history' ? renderHistoryComposer(acpComposerProps) : null}
                  stickyTurnPromptEnabled={stickyTurnPromptEnabled}
                  workspaceRootId={previewedHistoryWorkspaceRootId}
                  resolveWorkspaceRoot={resolveHistoryWorkspaceRoot}
                  onOpenWorkspaceFilePath={onOpenWorkspaceFilePath}
                  onOpenUrlInFarming={onOpenHistoryUrlInFarming}
                  onQuoteSelection={onQuoteHistorySelection}
                  onCopyReadOnlyShareLink={onCopyReadOnlyShareLink}
                  copy={copy}
                />
              )}
              <div className="code-history-browser" hidden={Boolean(previewedHistorySession)}>
                <HistoryPanel
                  onNewAgent={readOnly ? undefined : () => onNewAgent(agentCreationWorkspace)}
                  availableTags={historyAvailableTags}
                  selectedTag={historySelectedTag}
                  onSelectTag={onHistorySelectTag}
                  archivedRuns={archivedRuns}
                  archivedAgents={archivedAgents}
                  agentSessions={historyAgentSessions}
                  mainPageKeys={historyMainPageKeys}
                  projects={historyProjects}
                  partial={historyPartial}
                  inventoryRevision={historyInventoryRevision}
                  openSessionKeys={openHistorySessionKeys}
                  loading={historyAgentSessionsLoading}
                  error={historyAgentSessionsError}
                  providerSessionTotal={providerSessionTotal}
                  revealSession={historySessionRevealRequest}
                  now={now}
                  onOpenLiveSession={onOpenLiveHistorySession}
                  onPreviewSession={(...args) => {
                    const panel = mainAreaRef.current?.querySelector<HTMLElement>('.code-history-view')
                    if (panel) historyReturn.current = { panel, scroll: panel.scrollTop, focus: document.activeElement instanceof HTMLElement ? document.activeElement : null }
                    onPreviewHistorySession(...args)
                  }}
                  onContinueRun={onContinueArchivedRun}
                  onOpenArchivedAgent={onOpenArchivedAgent}
                  onRestoreArchivedAgent={onRestoreArchivedAgent}
                  searchAgentSessions={onSearchHistoryAgentSessions}
                  canLoadMoreAgentSessions={canLoadMoreHistoryAgentSessions}
                  onLoadMoreAgentSessions={onLoadMoreHistoryAgentSessions}
                  onBack={onBackToProjects}
                  copy={copy}
                />
              </div>
            </>
          ) : sideView === 'plugins' ? (
            <PluginsPanel
              capability={browserController.capability}
              loading={browserController.loading}
              capabilityError={browserController.capabilityError}
              computerCapability={computerController.capability}
              computerLoading={computerController.loading}
              computerCapabilityError={computerController.capabilityError}
              onPrepareComputer={computerController.prepare}
              language={language}
              navigationState={pluginsNavigationState}
              onNavigationStateChange={onPluginsNavigationStateChange}
              canNavigateBack={canNavigateWorkspaceBack}
              onNavigateHistory={onNavigateWorkspaceHistory}
              onBack={onBackToProjects}
              onOpenAgentHomeConfiguration={onOpenAgentHomeConfiguration}
              onRefreshCapability={refreshPluginCapabilities}
            />
          ) : (
            <h2>{viewTitle(copy, activeView)}</h2>
          )}
        </section>
      ) : null}
      {browserWorkspaceVisible ? (
        <BrowserViewer
          resource={activeBrowserResource}
          controller={browserController}
          language={language}
          ownerName={browserOwnerName}
          onResource={browserController.mergeResource}
          onOpenResource={onOpenBrowserResource}
          onBackToAgent={onBackFromBrowser}
          agentSidePanelOpen={resourceAgentPanelOpen}
          onToggleAgentSidePanel={resourceAgentId ? toggleResourceAgentPanel : undefined}
        />
      ) : computerWorkspaceVisible ? (
        <ComputerViewer
          resource={activeComputerResource}
          controller={computerController}
          language={language}
          onBackToAgent={onBackFromComputer}
          agentSidePanelOpen={resourceAgentPanelOpen}
          onToggleAgentSidePanel={resourceAgentId ? toggleResourceAgentPanel : undefined}
        />
      ) : !openingBusy && activeView === 'projects' && showFileEditor && openWorkspaceFile ? (
        ReadyFileEditorPane ? (
          <ReadyFileEditorPane
            openFile={openWorkspaceFile}
            onQuoteSelection={!readOnly && resourceAgentId && activeAgent?.id === resourceAgentId ? (text, context) => {
              if (activeAgent.runtimeBinding.kind === 'terminal') setExpandedTerminalComposerId(resourceAgentId)
              onBackToAgentFromFile(resourceAgentId)
              onQuoteSelection(resourceAgentId, text, context)
            } : undefined}
            globalReadOnly={readOnly}
            openFiles={openWorkspaceFiles}
            retainedFiles={retainedWorkspaceFileModels}
            onChangeDraft={onChangeWorkspaceFileDraft}
            onUpdateOpenFile={onUpdateOpenWorkspaceFile}
            onResolveFile={onResolveWorkspaceFile}
            onSelectOpenFile={onSelectOpenWorkspaceFile}
            onOpenFilePath={onOpenWorkspaceFilePath}
            onCopyReadOnlyShareLink={onCopyReadOnlyShareLink}
            canNavigateBack={canNavigateWorkspaceBack}
            canNavigateForward={canNavigateWorkspaceForward}
            onNavigateHistory={onNavigateWorkspaceHistory}
            onCloseOpenFile={onCloseOpenWorkspaceFile}
            onCloseOpenFiles={onCloseOpenWorkspaceFiles}
            onReorderOpenFile={onReorderOpenWorkspaceFile}
            onRevealInExplorer={onRevealWorkspaceFileInExplorer}
            onFocusFilesSearch={onFocusWorkspaceFilesSearch}
            onRecordNavigationCursor={onRecordWorkspaceNavigationCursor}
            onBackToAgent={onBackToAgentFromFile}
            agentSidePanelOpen={resourceAgentPanelOpen}
            onToggleAgentSidePanel={resourceAgentId ? toggleResourceAgentPanel : undefined}
            copy={copy}
          />
        ) : (
          <FileEditorFallback openFile={openWorkspaceFile} onChangeDraft={onChangeWorkspaceFileDraft} readOnly={readOnly || openWorkspaceFile.file.readOnly === true} loadFailed={Boolean(fileEditorPaneLoadError)} copy={copy} />
        )
      ) : null}

      {resourceAgentPanelVisible ? (
        <div
          className="code-resource-agent-resizer"
          data-testid="code-resource-agent-resizer"
          role="separator"
          aria-label={copy.resizeAgentSidePanel}
          aria-orientation="vertical"
          aria-valuemin={MIN_RESOURCE_AGENT_WIDTH}
          aria-valuemax={Math.round(resourceAgentWidthMax)}
          aria-valuenow={Math.round(resourceAgentWidth)}
          tabIndex={0}
          onPointerDown={beginResourceAgentResize}
          onPointerMove={event => {
            const gesture = resourceAgentResizeGestureRef.current
            if (!gesture || gesture.pointerId !== event.pointerId) return
            if (event.pointerType === 'mouse' && event.buttons === 0) {
              finishResourceAgentResize(event.currentTarget, event.pointerId, event.clientX)
              return
            }
            event.preventDefault()
            updateResourceAgentWidth(event.clientX)
          }}
          onPointerUp={event => {
            finishResourceAgentResize(event.currentTarget, event.pointerId, event.clientX)
          }}
          onPointerCancel={event => {
            finishResourceAgentResize(event.currentTarget, event.pointerId)
          }}
          onLostPointerCapture={event => {
            finishResourceAgentResize(event.currentTarget, event.pointerId)
          }}
          onKeyDown={handleResourceAgentResizeKeyDown}
        />
      ) : null}

      <div
        ref={unreadSurfaceRef}
        className="code-terminal-grid panes-1"
        data-testid="code-terminal-grid"
        hidden={!agentSurfaceVisible}
        onPasteCapture={event => {
          const host = event.target instanceof Element && event.target.closest<HTMLElement>('.terminal-session-host')
          if (!host || host.dataset.agentId !== activeTerminalId || !agentSurfaceVisible || acpComposerActive
            || host.closest('[hidden], [aria-hidden="true"]')
            || readOnly || !composerProps.active || event.defaultPrevented) return
          const data = event.clipboardData
          if (!clipboardAttachmentFiles(data).some(file => isImageFile(normalizeAttachmentMime(file)))) return
          // The browser grants access to the clipboard files only during the paste event.
          if (composerCollapsed) flushSync(() => updateComposerCollapsed(false))
          const input = composerProps.textareaRef.current
          if (!input || input.disabled) return
          event.preventDefault()
          event.stopPropagation()
          input.focus({ preventScroll: true })
          if (composerCollapsed) input.setSelectionRange(input.value.length, input.value.length)
          input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        }}
      >
        {!activeAgent ? (
          <div className="code-empty-workspace code-empty-home-state" data-testid="code-empty-workspace">
            <EmptyWorkspaceGuide
              agentCreationWorkspace={agentCreationWorkspace}
              onNewAgent={onNewAgent}
              onOpenHistory={onOpenHistory}
              onOpenKanban={onOpenKanban}
              onOpenPlugins={onOpenPlugins}
              onOpenSearch={onOpenSearch}
              onOpenShare={onOpenShare}
              onOpenAppMode={onOpenAppMode}
              copy={copy}
            />
            <div className="code-empty-workspace-compact">
              <h2>{copy.startOrSelectAgent}</h2>
              <p>{copy.startOrSelectAgentDescription}</p>
              <div className="code-empty-workspace-compact-actions">
                <button
                  type="button"
                  className="code-empty-home-card compact-primary"
                  data-testid="code-empty-compact-new-agent"
                  onClick={() => onNewAgent(agentCreationWorkspace)}
                >
                  <span className="code-empty-home-card-icon"><NewAgentGlyph /></span>
                  <span className="code-empty-home-card-copy">
                    <strong>{copy.newAgent}</strong>
                    <span>{copy.emptyWorkspaceNewAgentDescription}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="code-empty-home-card compact-primary"
                  data-testid="code-empty-compact-history"
                  onClick={onOpenHistory}
                >
                  <span className="code-empty-home-card-icon"><HistoryGlyph /></span>
                  <span className="code-empty-home-card-copy">
                    <strong>{copy.emptyWorkspaceContinue}</strong>
                    <span>{copy.history}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="code-empty-home-card compact-primary"
                  data-testid="code-empty-compact-kanban"
                  onClick={onOpenKanban}
                >
                  <span className="code-empty-home-card-icon"><BeeGlyph /></span>
                  <span className="code-empty-home-card-copy">
                    <strong>{copy.kanban}</strong>
                    <span>{copy.emptyWorkspaceKanbanDescription}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="code-empty-home-card compact-primary"
                  data-testid="code-empty-compact-plugins"
                  onClick={onOpenPlugins}
                >
                  <span className="code-empty-home-card-icon"><PuzzleGlyph /></span>
                  <span className="code-empty-home-card-copy">
                    <strong>{copy.plugins}</strong>
                    <span>{copy.emptyWorkspacePluginsDescription}</span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {openAgents.map(agent => (
          <AgentWorkPane
            origin={kanbanOrigin?.agentId === agent.id ? <nav className="code-agent-origin code-content-toolbar" aria-label={language === 'zh' ? '看板来源' : 'Kanban origin'}>
              <button type="button" className="code-content-toolbar-text" onClick={() => returnToKanban()}>{language === 'zh' ? '← 返回看板' : '← Back to Kanban'}</button>
              {kanbanOrigin.cardId && <button type="button" className="code-content-toolbar-text" onClick={() => returnToKanban(true)} title={kanbanOrigin.cardId}>{language === 'zh' ? '卡片 ' : 'Card '}{kanbanOrigin.cardId}</button>}
            </nav> : undefined}
            outbox={!readOnly && agent.id === acpComposerProps.agentId
              && (acpComposerProps.submissions.length || acpComposerProps.pendingFollowUp || acpComposerProps.awaitingTranscript?.length)
              ? acpComposerProps : undefined}
            readOnly={readOnly}
            onInterruptTurn={!readOnly && agent.id === activeTerminalId ? acpComposerProps.onInterrupt : undefined}
            key={agent.id}
            agent={agent}
            mounted={(agentSurfaceVisible || resourceWorkspaceVisible) && agent.id === activeTerminalId}
            active={activePaneVisible && agent.id === activeTerminalId}
            runtimeSwitchVisible={!resourceAgentPanelVisible}
            browserActivity={agent.id === activeTerminalId ? browserActivity : undefined}
            terminalActivity={!acpComposerActive && agent.id === activeTerminalId ? activityDock : undefined}
            viewportLayoutKey={`${resourceAgentPanelVisible ? 'agent-side' : 'agent-full'}:${composerCollapsed ? 'composer-collapsed' : 'composer-expanded'}`}
            switching={agent.id === permissionSwitchingAgentId}
            switchingKind={agent.id === permissionSwitchingAgentId ? agentSwitchingKind : null}
            onActivate={onOpenTerminal}
            onResumeStoppedAgent={readOnly ? undefined : onResumeStoppedAgent}
            onArchiveStoppedAgent={readOnly ? undefined : onArchiveStoppedAgent}
            onOpenPath={onOpenTerminalPath}
            onResolvePath={onResolveTerminalPath}
            onSearchTerminalWord={onSearchTerminalWord}
            onOpenWorkspaceFilePath={onOpenWorkspaceFilePath}
            onCopyReadOnlyShareLink={onCopyReadOnlyShareLink}
            onOpenUrlInFarming={onOpenUrlInFarming}
            onFollowOutputChange={onTerminalFollowOutputChange}
            onReadLatest={onAgentReadLatest}
            onRuntimeModeChange={onRuntimeModeChange}
            onForkAgent={onForkAgent}
            onReviewAndCommit={onReviewAndCommit}
            onGoalChange={publishGoal}
            onActivePlanChange={publishActivePlan}
            onQuoteSelection={onQuoteSelection}
            onQuoteSelectionInSubagent={onQuoteSelectionInSubagent}
            onSessionOutput={onSessionOutput}
            focusSignal={terminalFocusRequest?.agentId === agent.id ? terminalFocusRequest.nonce : 0}
            followLatestSignal={chatFollowLatestRequest?.agentId === agent.id ? chatFollowLatestRequest.nonce : 0}
            stickyTurnPromptEnabled={stickyTurnPromptEnabled}
            copy={copy}
          />
        ))}
      </div>

      {unreadNavigationViewport && <MobileUnreadNavigation projects={unreadProjects} activeAgentId={activeTerminalId || ''}
        enabled={unreadNavigationEnabled && agentWorkspaceVisible && Boolean(activeAgent) && !relatedSessionVisible}
        surfaceRef={unreadSurfaceRef} onOpen={onOpenUnreadTarget} onBack={onUnreadBack} language={language} />}

      {acpComposerActive && activityDock}

      {agentSurfaceVisible ? (
        composerCollapsed ? (
          <div className="code-composer-restore-bar" data-testid="code-composer-restore-bar">
            <button
              type="button"
              className="code-composer-restore"
              data-testid="code-composer-restore"
              data-terminal-composer={visibleTerminalComposerId !== null || undefined}
              aria-label={copy.restoreComposer}
              title={copy.restoreComposer}
              onClick={() => updateComposerCollapsed(false)}
            >
              <ChevronUpGlyph />
            </button>
          </div>
        ) : (
          <div className={`code-composer-shell ${canCollapseComposer ? 'collapsible' : ''}`}>
            {canCollapseComposer ? (
              <div className="code-composer-collapse-zone" aria-hidden="false">
                <button
                  type="button"
                  className="code-composer-collapse"
                  data-testid="code-composer-collapse"
                  aria-label={copy.collapseComposer}
                  title={copy.collapseComposer}
                  onClick={() => updateComposerCollapsed(true)}
                >
                  <ChevronDownGlyph />
                </button>
              </div>
            ) : null}
            {acpComposerActive ? (
              <AcpComposer
                {...acpComposerProps}
                active={acpComposerProps.active && (!relatedSessionVisible || relatedSessionFits || !compactRelatedActive)}
                hostCommands={subagentHostCommands}
                onSubmit={submitAcpComposer}
                copy={copy}
              />
            ) : (
              <CodeComposer {...composerProps} agentId={activeAgent?.id || ''} copy={copy} />
            )}
          </div>
        )
      ) : null}
      {relatedSessionVisible && !relatedSessionFits ? <nav className="code-related-session-switcher" aria-label="Related sessions">
        <button type="button" aria-pressed={!compactRelatedActive} onClick={() => setCompactRelatedActive(false)}>{language === 'zh' ? '父会话' : 'Parent'}</button>
        <button type="button" aria-pressed={compactRelatedActive} onClick={() => setCompactRelatedActive(true)}>{relatedSession?.title}</button>
      </nav> : null}
      {relatedSessionVisible && relatedSessionFits ? <div className="code-related-session-resizer" role="separator" tabIndex={0}
        aria-label="Resize related session" aria-orientation="vertical" aria-valuemin={480}
        aria-valuemax={Math.floor(relatedWidth - 361)} aria-valuenow={Math.floor(Math.min(Math.max(480, relatedWidth * relatedRatio), relatedWidth - 361))}
        onPointerDown={event => { if (event.button === 0) { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId) } }}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const bounds = mainAreaRef.current?.getBoundingClientRect()
          if (bounds) setRelatedRatio(Math.min(Math.max(480, event.clientX - bounds.left), bounds.width - 361) / bounds.width)
        }}
        onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          try { localStorage.setItem('farming.code.relatedRatio.v1', String(relatedRatio)) } catch { /* layout remains in memory */ } }}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const width = event.key === 'Home' ? 480 : event.key === 'End' ? relatedWidth - 361
            : relatedWidth * relatedRatio + (event.key === 'ArrowRight' ? 16 : -16)
          const ratio = Math.min(Math.max(480, width), relatedWidth - 361) / relatedWidth
          setRelatedRatio(ratio)
          try { localStorage.setItem('farming.code.relatedRatio.v1', String(ratio)) } catch { /* layout remains in memory */ }
        }} /> : null}
      {relatedSessionVisible && (relatedSession?.subagentSessionKey || relatedSession?.subagentAgentId || relatedSession?.preparation) ? <aside className="code-related-session-panel code-subagent-panel" data-testid="code-subagent-panel" aria-label="Subagent">
        <header className="code-related-session-header">
          <DelegatedAgentIcon sessionId={subagentAgent ? subagentAgent.providerSessionId || subagentAgent.providerSessionKey || subagentAgent.id : relatedSession.sessionId || relatedSession.subagentSessionKey || relatedSession.preparation?.requestId || ''} agent={subagentAgent} />
          <SubagentHeading agent={subagentAgent} fallback={copy.subagent} />
          <button type="button" className="code-agent-transcript-subagent-control" onClick={closeRelatedSession} aria-label="Collapse related session"><CloseGlyph /></button>
        </header>
        {relatedSession.preparation ? renderSubagentPreparation(relatedSession) : subagentAgent ? <SubagentBody readOnly={readOnly} key={subagentAgent.id} agent={subagentAgent} active={relatedSessionFits || compactRelatedActive}
          stickyTurnPromptEnabled={stickyTurnPromptEnabled}
          renderComposer={renderSubagentComposer} onReadLatest={onAgentReadLatest} onOpenFile={onOpenWorkspaceFilePath}
          onQuoteSelection={onQuoteSelection} onQuoteInParent={readOnly ? undefined : quoteRelatedSelectionInParent} copy={copy} /> : subagentLoadingExpired ? <div role="alert">{language === 'zh' ? '子 Agent 状态尚未同步。' : 'Subagent state has not synchronized.'} <button type="button" onClick={() => window.location.reload()}>{language === 'zh' ? '刷新页面' : 'Reload page'}</button></div> : <div role="status">{language === 'zh' ? '正在加载子 Agent…' : 'Loading subagent…'}</div>}
      </aside> : relatedSessionVisible && relatedSession ? <RelatedSessionPanel
        key={`${relatedSession.parentAgentId}:${relatedSession.sessionId}`}
        target={relatedSession}
        active={relatedSessionFits || compactRelatedActive}
        onQuoteInParent={readOnly ? undefined : quoteRelatedSelectionInParent}
        refreshSignal={isAcpRuntime(activeAgent) ? activeAgent.runtimeBinding.sessionRevision || 0 : 0}
        onClose={closeRelatedSession}
        language={language}
      /> : null}
    </main>
    </CommunicationPeerNavigation.Provider>
    </RelatedSessionNavigation.Provider>
    </SubagentNavigation.Provider>
  )
}
