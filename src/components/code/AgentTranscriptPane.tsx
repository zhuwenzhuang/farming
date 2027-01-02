import { ComposerDocumentContent } from './ComposerDocumentContent'
import { TranscriptOutbox, type TranscriptOutboxProps } from './acp/TranscriptOutbox'
import { AgentTurnCheckpointModal } from './AgentTurnCheckpointModal'
import { fetchAgentTurnCheckpoints, type TurnCheckpointItem } from '@/lib/turn-checkpoints'
import type { ComposerDocument } from '../../../shared/composer-document.js'
import { continuesPeerMessageGroup, peerMessageTimestamp } from './acp/peer-message-layout'
import { FileLinkAccess } from '@/lib/file-link-access'
import { isWorkspaceHtmlFile } from '@/lib/workspace-editor-model'
import { requestWorkspace } from '@/lib/workspace-request-client'
import type { Agent } from '@/types/agent'
import { useAgentWithLiveRuntimeState, useAgentWithLiveState } from '@/lib/agent-live-state'
import { agentRowTitle } from '@/lib/format'
import { formatScheduledWakeCountdown, formatScheduledWakeSummary } from './agent-row-state'
import { AgentGoalCompletion } from './AgentActivityDock'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { useAcpRevisionInterest } from '@/lib/acp-revision-interest'
import { useQuestionPresentation } from './acp/acp-elicitation-presentation'
import { AcpQuestionContext, AcpTranscriptQuestion } from './acp/AcpTranscriptQuestion'
import type { AcpPendingElicitation } from '@/types/agent'
import type { AgentGoal } from '../../../shared/agent-goal'
import { relatedSessionStatusLabel, relatedSessionHasStatus, relatedSessionStatusTone } from './related-session-status'
import { TranscriptAgentLink, TranscriptAgentLinks, remarkAgentLinks, useAgentLinkIndex } from './TranscriptAgentLinks'
import {
  createContext,
  Fragment,
  lazy,
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SetStateAction,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import type { Element as HastElement } from 'hast'
import { rehypeTranscriptImages, type TranscriptImageTarget } from './transcript-images'
import { DelegatedAgentIcon } from './DelegatedAgentIcon'
import { CommunicationPeerNavigation, RelatedSessionNavigation } from './related-session-navigation'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import { shareNoticeAnchor, type ShareNoticeAnchor } from './share-notice'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import { remarkChineseStrong } from '../../lib/remark-chinese-strong'
import remarkMath from 'remark-math'
import { remarkLiteralShellDollars } from '@/lib/remark-literal-shell-dollars'
import { remarkLatexDelimiters } from '@/lib/remark-latex-delimiters'
import { remarkTranscriptCitations } from '@/lib/remark-transcript-citations'
import {
  AgentGroupGlyph,
  ArrowDownGlyph,
  BookGlyph,
  CheckGlyph,
  ChatFailureGlyph,
  ChecklistGlyph,
  ChevronDownGlyph,
  ChevronLeftGlyph,
  ChevronRightGlyph,
  CircleStopGlyph,
  CloseGlyph,
  CloudDownloadGlyph,
  CopyGlyph,
  DifferenceGlyph,
  ExpandEditorGlyph,
  FileGlyph,
  ForkGlyph,
  ImagesGlyph,
  LoadingGlyph,
  PencilGlyph,
  SearchGlyph,
  ShrinkEditorGlyph,
  ShareGlyph,
  SparkleGlyph,
  TerminalSquareGlyph,
  ThinkingGlyph,
  ToolsGlyph,
} from '@/components/IconGlyphs'
import { LocalErrorBoundary, LocalRenderFault } from '@/components/LocalErrorBoundary'
import { isModuleLoadError } from '@/lib/module-load-error'
import {
  fetchWorkspaceChanges,
  fetchWorkspaceGitWorktrees,
  rawWorkspaceFileUrl,
} from '@/lib/workspace-files'
import { appNavigationPath, appPath } from '@/lib/base-path'
import { showUrlOpenMenu } from '@/lib/url-open-menu'
import { writeClipboardRichText, writeClipboardText } from '@/lib/clipboard'
import { transcriptClipboardHtml } from './transcript-clipboard'
import { iconForFilePath } from '@/lib/file-icons'
import { GLOBAL_WORKSPACE_FILES_AGENT_ID, normalizeGlobalWorkspaceFilePath } from '@/lib/global-workspace-files'
import { recordPerformanceTestRender } from '@/lib/performance-test-observer'
import { markdownTextContent, mermaidCodeBlockSource, codeBlockPending } from '@/lib/react-markdown-content'
import {
  clearReadingAnchor,
  encodeReadingAnchor,
  readingAnchorAgentKey,
  readReadingAnchor,
  type ReadingAnchor,
} from '@/lib/reading-anchor'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import { isCompactViewport } from '@/lib/responsive-mode'
import { useScheduledCountdownNow, useSharedNow } from '@/lib/shared-now'
import { isPageActive } from '@/hooks/usePageVisibility'
import { MarkdownCodeBlock } from '@/components/MarkdownCodeBlock'
import { MediaPlayer } from '@/components/MediaPlayer'
import { workspaceShareAbsolutePath } from '@/lib/workspace-share-target'
import { playableMedia } from '../../../shared/playable-media'
import { ContentViewerDialog, ImageCopyContext, ImageRetryLabel, ImageViewerDialog, usePreviewImage } from '@/components/ContentViewerDialog'
import { remarkStreamingContent, richContentPhase } from '@/lib/streaming-markdown'
import { rehypeGuardInvalidKatex } from '@/lib/markdown-preview-compatibility'
import type { PluggableList } from 'unified'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { loadAcpReviewPreview, loadReviewComparisonSources } from '@/lib/review/api'
import {
  ACP_TRANSCRIPT_UNSETTLED_RETRY_LADDER_LENGTH,
  acpTranscriptFetchRetryDelayMs,
  acpTranscriptRefreshCoalesceDelayMs,
  acpTranscriptUnsettledRetryDelayMs,
} from '@/lib/transcript-fetch-policy'

import {
  fileReferenceDisplayText,
  hasQualifiedTranscriptFileReference,
  isBareDomainTranscriptHref,
  isExternalTranscriptHref,
  transcriptMediaSource,
  normalizeTranscriptHref,
  transcriptFileTargetFromHref,
  inferredTranscriptFileTarget,
  transcriptImageFilePath,
} from '@/lib/transcript-file-links'
import {
  captureTranscriptReadingAnchor,
  captureTranscriptLayoutAnchor,
  fitAppendedTranscriptTurnRunway,
  restoreTranscriptLayoutAnchor,
  type TranscriptLayoutAnchor,
  hasTranscriptContentBelow,
  isTranscriptAtBottom,
  isTranscriptNearBottom,
  persistTranscriptReadingAnchor,
  restoreTranscriptReadingAnchor,
  shrinkTranscriptTurnRunway,
} from '@/lib/transcript-reading-anchor'
import {
  resolveStickyTurnPrompt,
  scrollTranscriptToTurnStart,
  shouldApplyTurnFocusRunway,
  type StickyTurnPromptState,
} from '@/lib/transcript-sticky-turn'
import type { WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import { codeCopyForLanguage, type CodeCopy } from './copy'
import { planDetailItems } from './agent-plan'
import { acpActivityKind, acpCompactPlanLabel, acpLiveToolActivity, acpRecentToolActivity, farmingActivity, acpPlanProgress, acpThoughtActivityLabel, type AcpActivityKind } from './acp/acp-activity-label'
import {
  acpCollaborationEvents,
  acpOutgoingSummary,
  outgoingMessagePreview,
  acpCollaborationActivityFeed,
  type AcpCollaborationAction,
} from './acp/acp-collaboration'
import { AcpEmbeddedTerminal } from './acp/AcpEmbeddedTerminal'
import {
  isPatchResultItem,
  patchDiffLineClass,
  patchResultSummary,
  patchRowDisplayPath,
  patchRowsHaveUncommittedChanges,
  patchRowsForChanges,
  patchRowsForItems,
  workspaceRelativeTranscriptPath,
} from './transcript-patch-results'
import {
  projectAcpTranscript,
  type AgentTranscript,
  type AgentTranscriptAudio,
  type AgentTranscriptLocation,
  type AgentTranscriptPatchChange,
  type AgentTranscriptProcessItem,
  type AgentTranscriptSubagentState,
  type AgentTranscriptTerminal,
  type AgentTranscriptTurn,
  type AgentTranscriptUserFile,
  type AgentTranscriptUserImage,
} from './acp/acp-entry-projection'
import {
  mergeAcpTranscript,
  preserveCompletedTranscriptTurns,
  projectAcpTranscriptResponse,
} from './acp/acp-transcript-envelope'
import {
  attachAcpTranscriptSession,
  getAcpTranscriptSessionSnapshot,
  refreshAcpTranscriptSession,
  setAcpTranscriptTurnLimit,
  returnToLatestAcpTranscript,
  subscribeAcpTranscriptSession,
} from './acp/acp-transcript-session-pool'
import {
  acpActionGroupLabel,
  acpProgressFlowEntries,
  isAcpAnswerSegment,
  isAcpProgressUpdate,
} from './acp/acp-progress-timeline'
import { terminalTargetFilePath } from './workspace-file-view'
import {
  transcriptGitDiffSearchParams,
  transcriptGitDiffTargetForRepository,
  transcriptUncommittedPathsForRepository,
  unavailableTranscriptGitDiffTarget,
  workingCopyTranscriptGitDiffTarget,
  type TranscriptGitDiffTarget,
} from './transcript-git-diff'
import { useChatWideLayout } from './useChatWideLayout'
import 'katex/dist/katex.min.css'

const TranscriptMermaidBlock = lazy(() => import('@/components/files/FileEditorMarkdownPreview').then(module => ({
  default: module.MermaidBlock,
})))

interface AgentTranscriptProcessPresentation {
  detail: string
  collaborationMessage?: string
  terminals?: AgentTranscriptTerminal[]
  subagentTranscript?: AgentTranscript
}

interface TranscriptVideoPreview {
  src: string
  title: string
  trigger: HTMLAnchorElement
  openFile: () => void
}

function TranscriptVideoViewer({ preview, copy, onClose }: {
  preview: TranscriptVideoPreview
  copy: CodeCopy
  onClose: () => void
}) {
  const trigger = useRef(preview.trigger)
  const [expanded, setExpanded] = useState(false)
  const resizeLabel = expanded ? copy.videoRestore : copy.videoExpand
  return (
    <ContentViewerDialog title={preview.title} compact={!expanded} closeLabel={copy.close}
      returnFocusRef={trigger} onClose={onClose} testId="code-agent-transcript-video-overlay"
      actions={<>
        <button type="button" aria-label={copy.videoOpenFile} title={copy.videoOpenFile}
          onClick={() => { onClose(); preview.openFile() }}><FileGlyph /></button>
        <button type="button" aria-label={resizeLabel} title={resizeLabel} aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>
          {expanded ? <ShrinkEditorGlyph /> : <ExpandEditorGlyph />}
        </button>
      </>}>
      <MediaPlayer kind="video" variant="panel" src={preview.src} label={preview.title} copy={copy}
        className="code-content-viewer-video" testId="code-agent-transcript-video-player" autoPlay />
    </ContentViewerDialog>
  )
}

interface TranscriptFileOpenContextValue {
  onPreviewVideo?: (preview: TranscriptVideoPreview) => void
  fileLinkAccess?: FileLinkAccess
  active?: boolean
  mediaActive?: boolean
  workspaceRootId?: string
  workspaceRootSubpath?: string
  agentId?: string
  workspaceRoot?: string
  allowGlobalExternal?: boolean
  onOpenFile?: (filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
}

function rebaseWorkspaceRelativePath(filePath: string, subpath?: string) {
  const prefix = (subpath || '').replace(/^\/+|\/+$/g, '')
  if (!prefix) return filePath
  const cleaned = filePath.replace(/^\.\/+/, '')
  if (!cleaned || cleaned === '.') return prefix
  return `${prefix}/${cleaned}`
}

const TranscriptFileOpenContext = createContext<TranscriptFileOpenContextValue>({})
const TranscriptFileLinkLabelContext = createContext(false)

function TranscriptFileLink({ filePath, literalFilePath, target, children, fallback, inferred = false }: {
  filePath: string
  literalFilePath?: string
  target?: WorkspaceFileOpenTarget
  children?: ReactNode
  fallback: ReactNode
  inferred?: boolean
}) {
  const { fileLinkAccess, active, workspaceRootId, workspaceRootSubpath, allowGlobalExternal, onOpenFile, onPreviewVideo } = useContext(TranscriptFileOpenContext)
  const insideLinkLabel = useContext(TranscriptFileLinkLabelContext)
  const rootId = target?.globalRoot ? GLOBAL_WORKSPACE_FILES_AGENT_ID : workspaceRootId
  const subscribe = useCallback((listener: () => void) => {
    if (!inferred || !active || insideLinkLabel || !fileLinkAccess || !rootId || !onOpenFile) return () => {}
    const unsubscribeLiteral = literalFilePath && fileLinkAccess.subscribe(rootId, literalFilePath, listener)
    const unsubscribe = fileLinkAccess.subscribe(rootId, filePath, listener)
    return () => {
      if (unsubscribeLiteral) unsubscribeLiteral()
      unsubscribe()
    }
  }, [inferred, active, insideLinkLabel, fileLinkAccess, rootId, filePath, literalFilePath, onOpenFile])
  const getSnapshot = useCallback(() => {
    if (!rootId || !fileLinkAccess) return null
    if (literalFilePath && fileLinkAccess.isConfirmed(rootId, literalFilePath)) return literalFilePath
    return fileLinkAccess.isConfirmed(rootId, filePath) ? filePath : null
  }, [fileLinkAccess, rootId, filePath, literalFilePath])
  const confirmed = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  if (insideLinkLabel || !rootId || !onOpenFile || (inferred && !confirmed)) {
    return <TranscriptFileLinkLabelContext.Provider value>{fallback}</TranscriptFileLinkLabelContext.Provider>
  }
  const path = confirmed ?? filePath
  const openFile = () => void onOpenFile(path, {
    ...target,
    ...(target?.globalRoot ? { exactExternal: true } : {}),
    ...(!inferred && !target?.lineNumber && isWorkspaceHtmlFile(path) ? { interactiveHtml: true } : {}),
  })
  return <a className="code-agent-transcript-markdown-file-link" href="#"
    onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}
    onClick={event => {
      event.preventDefault()
      if (onPreviewVideo && !target?.lineNumber && playableMedia(path)?.kind === 'video'
        && (!target?.globalRoot || allowGlobalExternal) && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        onPreviewVideo({
          src: transcriptMediaUrl(rootId, path, target?.globalRoot === true, workspaceRootSubpath),
          title: fileReferenceDisplayText(path), trigger: event.currentTarget, openFile,
        })
        return
      }
      openFile()
    }}><TranscriptFileLinkLabelContext.Provider value>
      {inferred ? <TranscriptFileLinkLabel filePath={path} lineNumber={target?.lineNumber} /> : children}
    </TranscriptFileLinkLabelContext.Provider></a>
}

interface TranscriptImagePreviewItem {
  label: string
  url: string
}

interface TranscriptImagePreview {
  items: TranscriptImagePreviewItem[]
  index: number
}

type OpenTranscriptImagePreview = (preview: TranscriptImagePreview, trigger: HTMLButtonElement) => void

const COLLAPSIBLE_FILMSTRIP_MIN_IMAGES = 4

const TranscriptImagePreviewContext = createContext<OpenTranscriptImagePreview | null>(null)
const INLINE_REMARK_PLUGINS = [remarkChineseStrong, remarkTranscriptCitations]
const TRANSCRIPT_REMARK_PLUGINS = [remarkGfm, remarkChineseStrong, remarkMath, remarkLatexDelimiters, remarkLiteralShellDollars, remarkTranscriptCitations]

const EMPTY_SUBAGENT_STATES: AgentTranscriptSubagentState[] = []

export interface AgentTranscriptPaneProps {
  storedTranscript?: AgentTranscript
  beforeTurns?: ReactNode
  loadingEarlierTurns?: boolean
  onLoadEarlierTurns?: () => void
  outbox?: TranscriptOutboxProps
  agentId: string
  onInterruptTurn?: () => void
  readOnly?: boolean
  workspaceRootId?: string
  workspaceRootSubpath?: string
  readingIdentity?: string
  workspaceRoot?: string
  active: boolean
  viewportLayoutKey?: string
  source: 'acp' | 'json-cli'
  pendingElicitations?: AcpPendingElicitation[]
  refreshSignal?: number
  followLatestSignal?: number
  stickyTurnPromptEnabled?: boolean
  runtimeState?: string
  expectHistory?: boolean
  forkedFromAgent?: boolean
  onOpenWorkspaceFilePath?: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onCopyReadOnlyShareLink?: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  onOpenUrlInFarming?: (url: string) => void
  onAvailabilityChange?: (state: { loading: boolean; hasContent: boolean; available: boolean }) => void
  onReadLatest?: () => void
  onForkLatest?: () => Promise<void> | void
  onReviewAndCommit?: () => void
  onGoalChange?: (goal: AgentGoal | null) => void
  onActivePlanChange?: (plan: AgentTranscriptProcessItem | undefined) => void
  onQuoteSelection?: (text: string) => void
  onQuoteSelectionInSubagent?: (text: string) => void
  onQuoteSelectionInParent?: (text: string) => void
  groupProcessActions?: boolean
  copy: CodeCopy
}

const INITIAL_TRANSCRIPT_TURN_LIMIT = 80
const TRANSCRIPT_TURN_PAGE_SIZE = 80
const INITIAL_ACP_TRANSCRIPT_TURN_LIMIT = 5
const ACP_TRANSCRIPT_TURN_PAGE_SIZE = 10
const MAX_TRANSCRIPT_TURN_LIMIT = 1000
const INITIAL_TRANSCRIPT_REVEAL_QUIET_MS = 120
const INITIAL_TRANSCRIPT_REVEAL_MAX_MS = 400
const LIVE_ACTIVITY_SWEEP_SPEED_PX_PER_SECOND = 130

const AgentTranscriptVisualization = lazy(() => import('./AgentTranscriptVisualization').then(module => ({ default: module.AgentTranscriptVisualization })))

function initialTranscriptTurnLimit(source: AgentTranscriptPaneProps['source']) {
  return source === 'acp'
    ? INITIAL_ACP_TRANSCRIPT_TURN_LIMIT
    : INITIAL_TRANSCRIPT_TURN_LIMIT
}
const TRANSCRIPT_LOAD_MORE_THRESHOLD = 72

function durationLabel(durationMs: number | null | undefined, copy: CodeCopy) {
  // ACP does not carry historical turn timestamps. Farming only measures a
  // turn while it is connected, so sub-second work should stay visually quiet
  // instead of being rounded into the misleading "Worked for 0s" label.
  if (!durationMs || !Number.isFinite(durationMs) || durationMs < 1_000) return ''
  const seconds = Math.round(durationMs / 1000)
  return copy.agentTranscriptDuration(Math.floor(seconds / 60), seconds % 60)
}

function elapsedDurationLabel(startedAt: number | null | undefined, now: number, copy: CodeCopy) {
  const numeric = Number(startedAt)
  if (!Number.isFinite(numeric) || numeric <= 0) return ''
  const timestamp = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
  return durationLabel(Math.max(0, now - timestamp), copy)
}

function activityRecencyLabel(activityAt: number | null | undefined, copy: CodeCopy, now = Date.now()) {
  const numeric = Number(activityAt)
  if (!Number.isFinite(numeric) || numeric <= 0) return ''
  const timestamp = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
  const ageMs = Math.max(0, now - timestamp)
  if (ageMs < 10_000) return copy.agentTranscriptActivityJustNow
  const duration = durationLabel(ageMs, copy)
  return duration ? copy.agentTranscriptActivityAgo(duration) : copy.agentTranscriptActivityJustNow
}

function transcriptMessageTime(timestampValue: number | null | undefined) {
  const numeric = Number(timestampValue)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const timestamp = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return null
  return {
    dateTime: date.toISOString(),
    label: date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    title: date.toLocaleString(),
  }
}

function AgentTranscriptMessageTime({
  timestamp,
  kind,
}: {
  timestamp: number | null | undefined
  kind: 'user' | 'steer' | 'answer' | 'peer' | 'outgoing'
}) {
  const value = transcriptMessageTime(timestamp)
  if (!value) return null
  return (
    <time
      className={`code-agent-transcript-message-time code-agent-transcript-message-time-${kind}`}
      data-testid={`code-agent-transcript-${kind}-time`}
      dateTime={value.dateTime}
      title={value.title}
    >
      {value.label}
    </time>
  )
}

function acpActivityLabels(copy: CodeCopy): Record<AcpActivityKind, string> {
  return {
    thinking: copy.agentTranscriptThinking,
    running: copy.agentTranscriptRunning,
    reading: copy.agentTranscriptReading,
    searching: copy.agentTranscriptSearching,
    editing: copy.agentTranscriptEditing,
    plan: copy.agentTranscriptPlanActive,
    fetching: copy.agentTranscriptFetching,
    tool: copy.agentTranscriptUsingTool,
    processing: copy.agentTranscriptWorking,
  }
}

function acpActivityLabel(turn: AgentTranscriptTurn, copy: CodeCopy) {
  return acpActivityLabels(copy)[acpActivityKind(turn.processItems)]
}

function acpLiveTool(turn: AgentTranscriptTurn, copy: CodeCopy) {
  return acpLiveToolActivity(turn.processItems, acpActivityLabels(copy), copy.farmingActivity)
}

function acpPlanLabel(turn: AgentTranscriptTurn, copy: CodeCopy) {
  const progress = acpPlanProgress(turn.processItems)
  if (!progress) return ''
  const currentStepLabel = acpCompactPlanLabel(turn.processItems)
  if (currentStepLabel) return currentStepLabel
  return progress.total <= 99
    ? copy.agentTranscriptPlanProgress(progress.completed, progress.total)
    : copy.agentTranscriptPlanActive
}

function turnProcessLabel(
  turn: AgentTranscriptTurn,
  copy: CodeCopy,
  workingLabel = copy.agentTranscriptWorking,
  planLabel = '',
) {
  if (turn.status === 'partial') return copy.agentTranscriptProcess
  const duration = durationLabel(turn.durationMs, copy)
  const errorItem = turn.processItems.find(item => item.type === 'error')
  if (errorItem?.kind === 'usage-limit') return copy.agentTranscriptUsageLimit
  if (errorItem?.title) return errorItem.title
  if (turn.status === 'interrupted' || ['cancelled', 'canceled', 'stopped'].includes(turn.stopReason || '')) {
    return copy.agentTranscriptInterrupted
  }
  if (turn.autonomous) {
    return duration
      ? copy.agentTranscriptBackgroundWorkedFor(duration)
      : turn.status === 'inProgress'
        ? planLabel || copy.agentTranscriptBackgroundWorking
        : copy.agentTranscriptBackgroundRun
  }
  return duration
    ? copy.agentTranscriptWorkedFor(duration)
    : turn.status === 'inProgress'
      ? planLabel || workingLabel
      : copy.agentTranscriptProcess
}

function turnProcessTitle(turn: AgentTranscriptTurn, copy: CodeCopy) {
  if (turn.processItems.length <= 0) return undefined
  return copy.agentTranscriptProcessCount(turn.processItems.length)
}

function plainTextBlock(text: string) {
  const lines = text.split('\n')
  return lines.map((line, index) => (
    <span key={index}>
      {line}
      {index < lines.length - 1 ? <br /> : null}
    </span>
  ))
}

function stripRawMemoryCitation(text: string) {
  return text.replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g, '').trim()
}

function agentTranscriptUrlTransform(value: string, key: string) {
  if (key === 'src' && /^data:image\/(?:png|gif|jpe?g|webp|svg\+xml);base64,/i.test(value)) {
    return value
  }
  // Preserve local file URLs until the media renderer can route them through
  // the authorized file endpoint; never use them as browser file:// requests.
  const localMedia = key === 'src' ? transcriptFileTargetFromHref(value) : null
  if (localMedia && (transcriptImageFilePath(localMedia.filePath) || playableMedia(localMedia.filePath))) {
    return value
  }
  // Local references are opened by the authorized Farming file viewer, never
  // by browser file:// navigation. Preserve them even without a line suffix.
  if (key === 'href' && transcriptFileTargetFromHref(value)) {
    return value
  }
  if (key === 'href' && isBareDomainTranscriptHref(value)) {
    return normalizeTranscriptHref(value)
  }
  return defaultUrlTransform(value)
}

const TranscriptMarkdownTable: Components['table'] = ({ children }) => (
  <div className="code-transcript-table-scroll"><table>{children}</table></div>
)

function useCompactTranscriptMarkdownComponents(copy: CodeCopy): Components {
  const { agentId, workspaceRoot, workspaceRootId, workspaceRootSubpath, allowGlobalExternal } = useContext(TranscriptFileOpenContext)
  const fileOwnerId = workspaceRootId || agentId
  return useMemo(() => ({
    table: TranscriptMarkdownTable,
    img: ({ src, alt }) => {
      const source = typeof src === 'string' ? src : ''
      const url = transcriptLocalImageUrl(source, workspaceRoot, fileOwnerId, allowGlobalExternal, workspaceRootSubpath) || source
      return <AgentTranscriptMarkdownImage url={url} label={alt || 'Image'} />
    },
    a: ({ href, children, onClick, ...props }) => {
      const target = href ? transcriptFileTargetFromHref(href, workspaceRoot) : null
      if (target) return <TranscriptFileLink {...target} fallback={children}>{children}</TranscriptFileLink>
      if (!href) return <>{children}</>
      return <a {...props} href={href} target="_blank" rel="noreferrer" onClick={onClick}>{children}</a>
    },
    pre: props => <MarkdownCodeBlock {...props} copy={copy} />,
  }), [allowGlobalExternal, copy, fileOwnerId, workspaceRoot, workspaceRootSubpath])
}

function CompactTranscriptMarkdown({ text, copy }: { text: string; copy: CodeCopy }) {
  const components = useCompactTranscriptMarkdownComponents(copy)
  return (
    <ReactMarkdown
      remarkPlugins={INLINE_REMARK_PLUGINS}
      disallowedElements={['img']}
      skipHtml
      unwrapDisallowed
      components={components}
      urlTransform={agentTranscriptUrlTransform}
    >
      {text}
    </ReactMarkdown>
  )
}

function TranscriptLocalErrorFallback({
  copy,
  message = copy.agentTranscriptUnavailable,
  onRetry,
  retryLabel = copy.retry,
  testId,
}: {
  copy: CodeCopy
  message?: string
  onRetry: () => void
  retryLabel?: string
  testId: string
}) {
  return (
    <div
      className="code-agent-transcript-terminal-sync-error"
      data-testid={testId}
      role="alert"
    >
      <span>{message}</span>
      <button type="button" onClick={onRetry}>{retryLabel}</button>
    </div>
  )
}

function useTranscriptStrip<T extends HTMLElement>(count: number) {
  const stripRef = useRef<T | null>(null)
  const [scrollFade, setScrollFade] = useState<'none' | 'left' | 'right' | 'both'>('none')
  useEffect(() => {
    if (count < 2) {
      setScrollFade('none')
      return undefined
    }
    const element = stripRef.current
    if (!element) return undefined
    const updateFade = () => {
      const canLeft = element.scrollLeft > 4
      const canRight = element.scrollLeft + element.clientWidth < element.scrollWidth - 4
      const next = canLeft && canRight ? 'both' : canLeft ? 'left' : canRight ? 'right' : 'none'
      setScrollFade(current => (current === next ? current : next))
    }
    updateFade()
    element.addEventListener('scroll', updateFade, { passive: true })
    element.addEventListener('load', updateFade, true)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(updateFade) : null
    observer?.observe(element)
    return () => {
      element.removeEventListener('scroll', updateFade)
      element.removeEventListener('load', updateFade, true)
      observer?.disconnect()
    }
  }, [count])

  return { stripRef, scrollFade }
}

function AgentTranscriptImages({
  images,
  className,
  testId,
  fallbackAlt,
  gallery = false,
  groupLabel,
}: {
  images: AgentTranscriptUserImage[]
  className: string
  testId: string
  fallbackAlt: string
  gallery?: boolean
  groupLabel?: (count: number) => string
}) {
  const isStrip = gallery && images.length >= 2
  const collapsible = isStrip && images.length >= COLLAPSIBLE_FILMSTRIP_MIN_IMAGES

  const { stripRef, scrollFade } = useTranscriptStrip<HTMLDivElement>(isStrip ? images.length : 0)
  const imagesRef = useRef(images)
  imagesRef.current = images
  const fallbackAltRef = useRef(fallbackAlt)
  fallbackAltRef.current = fallbackAlt
  const openPreview = useContext(TranscriptImagePreviewContext)
  const openGalleryAtIndex = useCallback((index: number, trigger: HTMLButtonElement) => {
    if (!openPreview) return
    const items: TranscriptImagePreviewItem[] = imagesRef.current.map(image => ({
      label: image.alt || fallbackAltRef.current,
      url: image.url,
    }))
    openPreview({ items, index: Math.max(0, Math.min(items.length - 1, index)) }, trigger)
  }, [openPreview])

  if (images.length <= 0) return null
  const strip = (
    <div
      ref={isStrip ? stripRef : undefined}
      className={className}
      data-testid={testId}
      data-gallery-layout={gallery ? (isStrip ? 'strip' : 'single') : undefined}
      data-image-count={gallery ? String(images.length) : undefined}
      data-scroll-fade={isStrip ? scrollFade : undefined}
    >
      {images.map((image, index) => {
        const label = image.alt || fallbackAlt
        return (
          <AgentTranscriptPreviewImage
            key={image.id}
            className="code-agent-transcript-image-trigger"
            label={label}
            url={image.url}
            onActivate={openGalleryAtIndex}
            index={index}
          />
        )
      })}
    </div>
  )
  if (!collapsible) return strip
  const summaryText = groupLabel ? groupLabel(images.length) : `${images.length} images`
  return (
    <details className="code-agent-transcript-image-group" data-testid="code-agent-transcript-image-group" open>
      <summary className="code-agent-transcript-image-group-summary">
        <ImagesGlyph className="code-agent-transcript-image-group-icon" />
        <span>{summaryText}</span>
        <ChevronDownGlyph className="code-agent-transcript-image-group-chevron" />
      </summary>
      {strip}
    </details>
  )
}

interface ImageTriggerProps {
  className: string
  label: string
  url: string
  onActivate?: (index: number, trigger: HTMLButtonElement) => void
  index?: number
}

function AgentTranscriptImageTrigger({
  children,
  className,
  label,
  url,
  onActivate,
  index = 0,
  failed,
}: ImageTriggerProps & { children: ReactNode; failed?: boolean }) {
  const openPreview = useContext(TranscriptImagePreviewContext)
  const copy = useContext(ImageCopyContext)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const onActivateRef = useRef(onActivate)
  onActivateRef.current = onActivate
  const interactive = Boolean(openPreview || onActivate)
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    if (!trigger || !interactive) return undefined
    let touchStart: {
      id: number
      x: number
      y: number
      cancelled: boolean
      scrollElement: HTMLElement | null
      scrollLeft: number
      scrollTop: number
    } | null = null
    let lastTouchActivationAt = 0
    const activate = () => {
      if (onActivateRef.current) {
        onActivateRef.current(index, trigger)
      } else {
        openPreview?.({ items: [{ label, url }], index: 0 }, trigger)
      }
    }
    // Mobile WebKit can omit the synthesized click when a live transcript
    // reconciles during a touch. Own the complete tap gesture at the button;
    // mouse and keyboard activation continue to use the native click.
    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        touchStart = null
        return
      }
      const touch = event.touches.item(0)
      if (!touch) return
      const scrollElement = trigger.closest<HTMLElement>('.code-agent-transcript-scroll')
      touchStart = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        cancelled: false,
        scrollElement,
        scrollLeft: scrollElement?.scrollLeft ?? 0,
        scrollTop: scrollElement?.scrollTop ?? 0,
      }
    }
    const handleTouchMove = (event: TouchEvent) => {
      const started = touchStart
      if (!started || started.cancelled) return
      const touch = Array.from(event.touches).find(candidate => candidate.identifier === started.id)
      const scrollMoved = Boolean(
        started.scrollElement
        && (
          Math.abs(started.scrollElement.scrollLeft - started.scrollLeft) > 1
          || Math.abs(started.scrollElement.scrollTop - started.scrollTop) > 1
        )
      )
      if (!touch || scrollMoved || Math.hypot(touch.clientX - started.x, touch.clientY - started.y) > 12) {
        started.cancelled = true
      }
    }
    const handleTouchEnd = (event: TouchEvent) => {
      const started = touchStart
      touchStart = null
      if (!started || started.cancelled) return
      const touch = Array.from(event.changedTouches).find(candidate => candidate.identifier === started.id)
      const scrollMoved = Boolean(
        started.scrollElement
        && (
          Math.abs(started.scrollElement.scrollLeft - started.scrollLeft) > 1
          || Math.abs(started.scrollElement.scrollTop - started.scrollTop) > 1
        )
      )
      if (!touch || scrollMoved || Math.hypot(touch.clientX - started.x, touch.clientY - started.y) > 12) return
      event.preventDefault()
      lastTouchActivationAt = Date.now()
      activate()
    }
    const handleTouchCancel = () => {
      touchStart = null
    }
    // Suppress the compatibility click from this tap, never a new mouse,
    // pen or keyboard action on the image that just replaced Retry.
    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') lastTouchActivationAt = 0
    }
    const handleClick = (event: MouseEvent) => {
      if (event.detail !== 0 && Date.now() - lastTouchActivationAt < 700) return
      activate()
    }
    trigger.addEventListener('pointerdown', handlePointerDown)
    trigger.addEventListener('touchstart', handleTouchStart, { passive: true })
    trigger.addEventListener('touchmove', handleTouchMove, { passive: true })
    trigger.addEventListener('touchend', handleTouchEnd, { passive: false })
    trigger.addEventListener('touchcancel', handleTouchCancel)
    trigger.addEventListener('click', handleClick)
    return () => {
      trigger.removeEventListener('pointerdown', handlePointerDown)
      trigger.removeEventListener('touchstart', handleTouchStart)
      trigger.removeEventListener('touchmove', handleTouchMove)
      trigger.removeEventListener('touchend', handleTouchEnd)
      trigger.removeEventListener('touchcancel', handleTouchCancel)
      trigger.removeEventListener('click', handleClick)
    }
  }, [index, label, openPreview, url, interactive])
  return (
    <button
      ref={triggerRef}
      type="button"
      className={className}
      aria-label={failed ? `${copy.retry} ${label}` : `Open ${label}`}
    >
      {children}
    </button>
  )
}

function AgentTranscriptUserImages({ images }: { images: AgentTranscriptUserImage[] }) {
  return <AgentTranscriptImages images={images} className="code-agent-transcript-user-images" testId="code-agent-transcript-user-images" fallbackAlt="Attached image" />
}

function transcriptMediaUrl(rootId: string, path: string, exactExternal: boolean, subpath?: string) {
  const resolvedPath = exactExternal ? path : rebaseWorkspaceRelativePath(path, subpath)
  return rawWorkspaceFileUrl(rootId, resolvedPath, undefined, { exactExternal })
}

function transcriptLocalImageUrl(
  href: string,
  workspaceRoot?: string,
  rootId?: string,
  allowGlobalExternal = true,
  workspaceRootSubpath?: string,
) {
  const target = transcriptFileTargetFromHref(href, rootId ? workspaceRoot : (allowGlobalExternal ? undefined : workspaceRoot))
  if (!target || target.target.lineNumber || !transcriptImageFilePath(target.filePath)) return ''
  const exactExternal = target.target.globalRoot === true
  if (exactExternal && !allowGlobalExternal) return ''
  const effectiveRootId = exactExternal ? GLOBAL_WORKSPACE_FILES_AGENT_ID : rootId
  if (!effectiveRootId) return ''
  return transcriptMediaUrl(effectiveRootId, target.filePath, exactExternal, workspaceRootSubpath)
}

function transcriptLocalMedia(
  href: string,
  workspaceRoot?: string,
  rootId?: string,
  allowGlobalExternal = true,
  workspaceRootSubpath?: string,
) {
  const target = transcriptFileTargetFromHref(href, rootId ? workspaceRoot : (allowGlobalExternal ? undefined : workspaceRoot))
  if (!target || target.target.lineNumber || !playableMedia(target.filePath)) return
  const exactExternal = target.target.globalRoot === true
  if (exactExternal && !allowGlobalExternal) return
  const effectiveRootId = exactExternal ? GLOBAL_WORKSPACE_FILES_AGENT_ID : rootId
  if (!effectiveRootId) return
  return {
    src: transcriptMediaUrl(effectiveRootId, target.filePath, exactExternal, workspaceRootSubpath),
    filePath: workspaceShareAbsolutePath(exactExternal ? '/' : workspaceRoot || '', target.filePath),
  }
}

function TranscriptImageReference({ reference }: { reference: TranscriptImageTarget }) {
  const open = useContext(TranscriptImagePreviewContext)
  const { items, index, label } = reference
  return <AgentTranscriptImageTrigger className="code-agent-transcript-image-reference" label={label}
    url={items[index]!.url} index={index} onActivate={(_, trigger) => open?.({ items, index }, trigger)}>
    {label}
  </AgentTranscriptImageTrigger>
}

function TranscriptParagraphImages({ node, children, as: Tag }: { node?: HastElement; children?: ReactNode; as: 'p' | 'li' }) {
  const layout = node?.data?.transcriptGallery
  const hasBlockMedia = Tag === 'p' && Boolean(node?.data?.transcriptBlockMedia)
  const Wrapper = hasBlockMedia ? 'div' : Tag
  const className = hasBlockMedia ? 'code-markdown-video-paragraph' : undefined
  if (!layout) return <Wrapper className={className}>{children}</Wrapper>
  const items = layout.items
  if (!layout.prose && !items?.length) return null
  return <Wrapper className={className}>
    {layout.prose && children}
    {items && <TranscriptImageStrip items={items} />}
  </Wrapper>
}

function TranscriptImageStrip({ items }: { items: TranscriptImageTarget['items'] }) {
  const open = useContext(TranscriptImagePreviewContext)
  const { stripRef, scrollFade } = useTranscriptStrip<HTMLSpanElement>(items.length)
  return (
    <span className="code-agent-transcript-markdown-image-strip" ref={stripRef}
      data-count={items.length} data-scroll-fade={scrollFade}>
      {items.map(({ url, label }, index) => (
        <AgentTranscriptPreviewImage key={index} className="code-agent-transcript-markdown-image-link"
          label={label} url={url} index={index} onActivate={(_, trigger) => open?.({ items, index }, trigger)}>
          {items.length > 1 && <span className="code-agent-transcript-image-caption" title={label}>{label}</span>}
        </AgentTranscriptPreviewImage>
      ))}
    </span>
  )
}

function AgentTranscriptMarkdownImage({ url, label }: { url: string; label: string }) {
  return (
    <AgentTranscriptPreviewImage
      className="code-agent-transcript-markdown-image-link"
      label={label}
      url={url}
    />
  )
}

function AgentTranscriptPreviewImage({ children, ...props }: ImageTriggerProps & { children?: ReactNode }) {
  const { src, failed, retry, onError } = usePreviewImage(props.url)
  return <AgentTranscriptImageTrigger {...props} failed={failed} onActivate={failed ? retry : props.onActivate}>
    {failed ? <ImageRetryLabel label={props.label} /> : <>
      <img key={src} src={src} alt={props.label} loading="lazy" decoding="async" onError={onError} />
      {children}
    </>}
  </AgentTranscriptImageTrigger>
}

function userFileMeta(file: AgentTranscriptUserFile) {
  if (file.error) return file.error
  if (file.resourceKind === 'link') return file.mimeType || 'Resource link'
  const content = file.content || ''
  const lineCount = content ? content.split('\n').length : 0
  const charCount = content.length
  const lineLabel = lineCount === 1 ? '1 line' : `${lineCount} lines`
  const charLabel = charCount === 1 ? '1 char' : `${charCount} chars`
  return `${lineLabel} · ${charLabel}${file.truncated ? ' · truncated' : ''}`
}

function safeResourceHref(uri?: string) {
  if (!uri) return ''
  try {
    const parsed = new URL(uri)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : ''
  } catch {
    return ''
  }
}

function AgentTranscriptUserFiles({ files, copy }: { files: AgentTranscriptUserFile[]; copy: CodeCopy }) {
  const { agentId, mediaActive, workspaceRoot, workspaceRootId, workspaceRootSubpath, allowGlobalExternal, onOpenFile } = useContext(TranscriptFileOpenContext)
  const fileOwnerId = workspaceRootId || agentId
  if (files.length <= 0) return null
  return (
    <div className="code-agent-transcript-user-files" data-testid="code-agent-transcript-user-files">
      {files.map(file => {
        const content = file.content || ''
        const hasContent = Boolean(content)
        const resourceHref = file.resourceKind === 'link' ? safeResourceHref(file.uri) : ''
        const workspaceResource = file.resourceKind === 'link' && file.uri
          ? transcriptLocationOpenTarget({ path: file.uri }, fileOwnerId ? workspaceRoot : (allowGlobalExternal ? undefined : workspaceRoot))
          : null
        if (workspaceResource && !file.error && transcriptImageFilePath(workspaceResource.filePath)) {
          const exactExternal = workspaceResource.target.globalRoot === true
          const effectiveRootId = exactExternal ? (allowGlobalExternal ? GLOBAL_WORKSPACE_FILES_AGENT_ID : '') : fileOwnerId
          if (effectiveRootId) {
            return (
              <AgentTranscriptMarkdownImage
                key={file.id}
                label={fileReferenceDisplayText(file.name)}
                url={rawWorkspaceFileUrl(
                  effectiveRootId,
                  exactExternal
                    ? workspaceResource.filePath
                    : rebaseWorkspaceRelativePath(workspaceResource.filePath, workspaceRootSubpath),
                  undefined,
                  { exactExternal },
                )}
              />
            )
          }
        }
        const media = workspaceResource && playableMedia(workspaceResource.filePath)
        if (workspaceResource && !file.error && media) {
          const exactExternal = workspaceResource.target.globalRoot === true
          const effectiveRootId = exactExternal ? (allowGlobalExternal ? GLOBAL_WORKSPACE_FILES_AGENT_ID : '') : fileOwnerId
          if (effectiveRootId) {
            return (
              <MediaPlayer
                kind={media.kind}
                key={file.id}
                filePath={workspaceShareAbsolutePath(exactExternal ? '/' : workspaceRoot || '', workspaceResource.filePath)}
                src={rawWorkspaceFileUrl(
                  effectiveRootId,
                  exactExternal
                    ? workspaceResource.filePath
                    : rebaseWorkspaceRelativePath(workspaceResource.filePath, workspaceRootSubpath),
                  undefined,
                  { exactExternal },
                )}
                label={fileReferenceDisplayText(file.name)}
                copy={copy}
                active={mediaActive !== false}
                testId={`code-agent-transcript-${media.kind}`}
              />
            )
          }
        }
        if (
          file.resourceKind === 'link'
          && file.mimeType === 'text/html'
          && file.presentation === 'inline-visualization'
          && file.presentationSource === 'codex-host-directive'
          && workspaceResource
          && agentId
          && !file.error
        ) {
          const exactExternal = workspaceResource.target.globalRoot === true
          return (
            <Suspense key={file.id} fallback={<div role="status">Loading visualization…</div>}>
              <AgentTranscriptVisualization
                rootId={exactExternal ? GLOBAL_WORKSPACE_FILES_AGENT_ID : agentId}
                exactExternal={exactExternal}
                file={file}
                filePath={workspaceResource.filePath}
                onOpenSource={onOpenFile ? () => onOpenFile(workspaceResource.filePath, workspaceResource.target) : undefined}
              />
            </Suspense>
          )
        }
        if (file.resourceKind === 'link') {
          return (
            <div key={file.id} className="code-agent-transcript-user-file code-agent-transcript-resource-link">
              <TranscriptFileIcon filePath={file.name} />
              {resourceHref ? (
                <a href={resourceHref} target="_blank" rel="noreferrer" title={file.uri}>{file.name}</a>
              ) : workspaceResource && onOpenFile ? (
                <button
                  type="button"
                  className="code-agent-transcript-markdown-file-link"
                  title={file.uri}
                  onClick={() => onOpenFile(workspaceResource.filePath, workspaceResource.target)}
                >
                  {file.name}
                </button>
              ) : <span title={file.uri}>{file.name}</span>}
              <span className="code-agent-transcript-user-file-meta">{userFileMeta(file)}</span>
            </div>
          )
        }
        return (
          <details key={file.id} className={`code-agent-transcript-user-file ${file.error ? 'error' : ''}`}>
            <summary>
              <TranscriptFileIcon filePath={file.name} />
              <span className="code-agent-transcript-user-file-name" title={file.name}>{file.name}</span>
              <span className="code-agent-transcript-user-file-meta">{userFileMeta(file)}</span>
            </summary>
            {file.error ? (
              <div className="code-agent-transcript-user-file-error">{file.error}</div>
            ) : hasContent ? (
              <pre>{content}</pre>
            ) : null}
          </details>
        )
      })}
    </div>
  )
}

function TranscriptFileIcon({ filePath }: { filePath: string }) {
  const iconUrl = iconForFilePath(filePath)
  return (
    <span
      className="code-agent-transcript-file-icon"
      style={{
        WebkitMaskImage: `url("${iconUrl}")`,
        maskImage: `url("${iconUrl}")`,
      }}
      aria-hidden="true"
    />
  )
}

function TranscriptFileLinkLabel({
  children: _children,
  filePath,
  lineNumber,
}: {
  children?: ReactNode
  filePath: string
  lineNumber?: number
}) {
  const label = fileReferenceDisplayText(filePath, lineNumber)
  const location = lineNumber && lineNumber > 1 ? `${filePath}:${lineNumber}` : filePath
  return (
    <span title={location}>
      <TranscriptFileIcon filePath={filePath} />
      <span className="code-agent-transcript-file-label">{label}</span>
    </span>
  )
}

function AgentTranscriptProcessImages({ images }: { images: AgentTranscriptUserImage[] }) {
  return <AgentTranscriptImages images={images} className="code-agent-transcript-process-images" testId="code-agent-transcript-process-images" fallbackAlt="Generated image" />
}

function transcriptLocationPath(pathText: string) {
  if (!pathText.startsWith('file://')) return pathText
  try {
    const uri = new URL(pathText)
    let filePath = decodeURIComponent(uri.pathname)
    if (uri.hostname) filePath = `//${uri.hostname}${filePath}`
    if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1)
    return filePath
  } catch {
    return pathText
  }
}

function transcriptLocationOpenTarget(
  location: AgentTranscriptLocation,
  workspaceRoot?: string,
) {
  const path = transcriptLocationPath(location.path)
  const filePath = terminalTargetFilePath(path, workspaceRoot || '')
  const globalFilePath = !filePath && path.startsWith('/')
    ? normalizeGlobalWorkspaceFilePath(path)
    : ''
  if (!filePath && !globalFilePath) return null
  return {
    filePath: filePath || globalFilePath,
    target: {
      ...(location.lineNumber !== undefined ? { lineNumber: location.lineNumber } : {}),
      ...(location.column !== undefined ? { column: location.column } : {}),
      ...(location.endLineNumber !== undefined ? { endLineNumber: location.endLineNumber } : {}),
      ...(location.endColumn !== undefined ? { endColumn: location.endColumn } : {}),
      ...(!filePath && globalFilePath ? { globalRoot: true } : {}),
    },
  }
}

function transcriptLocationLabel(location: AgentTranscriptLocation) {
  if (!location.lineNumber) return location.path
  const column = location.column ? `:${location.column}` : ''
  const end = location.endLineNumber
    ? `-${location.endLineNumber}${location.endColumn ? `:${location.endColumn}` : ''}`
    : location.endColumn
      ? `-${location.endColumn}`
      : ''
  return `${location.path}:${location.lineNumber}${column}${end}`
}

function transcriptLocationsCopyText(locations?: AgentTranscriptLocation[]) {
  if (!locations?.length) return ''
  return `Locations\n${locations.map(transcriptLocationLabel).join('\n')}`
}

function AgentTranscriptLocations({ locations }: { locations: AgentTranscriptLocation[] }) {
  const { workspaceRoot, onOpenFile } = useContext(TranscriptFileOpenContext)
  if (locations.length <= 0) return null
  return (
    <div className="code-agent-transcript-locations" data-testid="code-agent-transcript-locations">
      {locations.map((location, index) => {
        const openTarget = transcriptLocationOpenTarget(location, workspaceRoot)
        const label = transcriptLocationLabel(location)
        if (!onOpenFile || !openTarget) {
          return <span key={`${location.path}-${index}`} className="code-agent-transcript-file-link" title={label}>{label}</span>
        }
        return (
          <button
            key={`${location.path}-${index}`}
            type="button"
            className="code-agent-transcript-file-link"
            title={label}
            onClick={() => onOpenFile(openTarget.filePath, openTarget.target)}
          >
            <TranscriptFileIcon filePath={openTarget.filePath} />
            <span className="code-agent-transcript-file-label">{label}</span>
          </button>
        )
      })}
    </div>
  )
}

function AgentTranscriptResultImages({
  images,
  groupLabel,
}: {
  images: AgentTranscriptUserImage[]
  groupLabel?: (count: number) => string
}) {
  return (
    <AgentTranscriptImages
      images={images}
      className="code-agent-transcript-result-images"
      testId="code-agent-transcript-result-images"
      fallbackAlt="Generated image"
      gallery
      groupLabel={groupLabel}
    />
  )
}

function AgentTranscriptAudios({ audios, copy }: { audios: AgentTranscriptAudio[]; copy: CodeCopy }) {
  const { mediaActive } = useContext(TranscriptFileOpenContext)
  if (audios.length <= 0) return null
  return (
    <div className="code-agent-transcript-audios" data-testid="code-agent-transcript-audios">
      {audios.map(audio => (
        <MediaPlayer key={audio.id} kind="audio" label={audio.name || copy.audioFormat('')}
          src={audio.url} mimeType={audio.mimeType} active={mediaActive !== false} copy={copy} />
      ))}
    </div>
  )
}

function terminalCommandLabel(terminal: AgentTranscriptTerminal) {
  const command = String(terminal.terminal?.command || '').trim()
  const args = Array.isArray(terminal.terminal?.args) ? terminal.terminal.args : []
  return [command, ...args].filter(Boolean).join(' ') || terminal.terminalId
}

function terminalDurationLabel(durationMs?: number) {
  if (!Number.isFinite(durationMs) || Number(durationMs) < 0) return ''
  if (Number(durationMs) < 1_000) return `${Math.round(Number(durationMs))}ms`
  return `${(Number(durationMs) / 1_000).toFixed(Number(durationMs) < 10_000 ? 1 : 0)}s`
}

function terminalExitLabel(terminal: AgentTranscriptTerminal) {
  const exit = terminal.terminal?.exitStatus
  if (exit?.signal) return exit.signal
  if (Number.isInteger(exit?.exitCode)) return `Exit ${exit?.exitCode}`
  return terminal.terminal?.released ? 'Released' : ''
}

function detailDuplicatesTerminalOutcome(detail: string, terminals: AgentTranscriptTerminal[]) {
  if (!detail.startsWith('Output\n') || detail.includes('\n\n')) return false
  let output: unknown
  try {
    output = JSON.parse(detail.slice('Output\n'.length))
  } catch {
    return false
  }
  if (!output || typeof output !== 'object' || Array.isArray(output)) return false
  const record = output as { exitCode?: unknown, signal?: unknown }
  const keys = Object.keys(record)
  if (keys.length <= 0 || keys.some(key => !['exitCode', 'signal'].includes(key))) return false
  return terminals.some(terminal => {
    const exit = terminal.terminal?.exitStatus
    if (!exit) return false
    return (!Object.prototype.hasOwnProperty.call(record, 'exitCode') || record.exitCode === exit.exitCode)
      && (!Object.prototype.hasOwnProperty.call(record, 'signal') || record.signal === exit.signal)
  })
}

function AgentTranscriptTerminals({
  copy,
  terminals,
  terminalStateFinal = false,
  onStop,
  onInput,
  onResize,
}: {
  copy: CodeCopy
  terminals: AgentTranscriptTerminal[]
  terminalStateFinal?: boolean
  onStop?: (terminalId: string) => Promise<void>
  onInput?: (terminalId: string, input: string) => Promise<void>
  onResize?: (terminalId: string, cols: number, rows: number) => Promise<void>
}) {
  const [copiedTerminalId, setCopiedTerminalId] = useState('')
  const [stoppingTerminalId, setStoppingTerminalId] = useState('')
  const [stopError, setStopError] = useState('')
  if (terminals.length <= 0) return null
  return (
    <div className="code-agent-transcript-terminals" data-testid="code-agent-transcript-terminals">
      {terminals.map(terminal => {
        const command = terminalCommandLabel(terminal)
        const duration = terminalDurationLabel(terminal.terminal?.durationMs)
        const exit = terminalExitLabel(terminal)
        const output = terminal.terminal?.output || ''
        return (
          <section key={terminal.terminalId} className="code-agent-transcript-terminal">
            <header>
              <code title={command}>{command}</code>
              <div className="code-agent-transcript-terminal-actions">
                {!terminalStateFinal && !terminal.terminal?.exitStatus && !terminal.terminal?.released && onStop ? (
                  <button
                    type="button"
                    className="code-agent-transcript-terminal-stop"
                    data-testid="code-acp-terminal-stop"
                    aria-label={copy.stopBackgroundTask(command)}
                    title={copy.stopBackgroundTask(command)}
                    disabled={Boolean(stoppingTerminalId)}
                    onClick={() => {
                      setStoppingTerminalId(terminal.terminalId)
                      setStopError('')
                      void onStop(terminal.terminalId)
                        .catch(error => setStopError(error instanceof Error ? error.message : 'Failed to stop command'))
                        .finally(() => setStoppingTerminalId(''))
                    }}
                  >
                    {stoppingTerminalId === terminal.terminalId ? <span className="code-permission-switching-spinner" /> : <CircleStopGlyph />}
                  </button>
                ) : null}
                {output ? (
                  <button
                    type="button"
                    className="code-agent-transcript-terminal-copy"
                    aria-label={copiedTerminalId === terminal.terminalId ? 'Copied terminal output' : 'Copy terminal output'}
                    title={copiedTerminalId === terminal.terminalId ? 'Copied' : 'Copy output'}
                    onClick={() => {
                      void writeClipboardText(output).then(copied => {
                        if (!copied) return
                        setCopiedTerminalId(terminal.terminalId)
                        window.setTimeout(() => setCopiedTerminalId(current => current === terminal.terminalId ? '' : current), 1200)
                      })
                    }}
                  >
                    {copiedTerminalId === terminal.terminalId ? <CheckGlyph /> : <CopyGlyph />}
                  </button>
                ) : null}
              </div>
            </header>
            {(terminal.terminal?.cwd || duration || exit || terminal.terminal?.truncated) ? (
              <div className="code-agent-transcript-terminal-meta">
                {terminal.terminal?.cwd ? <span title={terminal.terminal.cwd}>{terminal.terminal.cwd}</span> : null}
                {duration ? <span>{duration}</span> : null}
                {exit ? <span>{exit}</span> : null}
                {terminal.terminal?.truncated ? <span>Earlier output hidden</span> : null}
              </div>
            ) : null}
            <AcpEmbeddedTerminal
              terminalId={terminal.terminalId}
              output={output}
              interactive={Boolean(
                !terminalStateFinal
                && terminal.terminal?.interactive
                && !terminal.terminal.exitStatus
                && !terminal.terminal.released
                && onInput,
              )}
              onInput={onInput ? input => onInput(terminal.terminalId, input) : undefined}
              onResize={onResize ? (cols, rows) => onResize(terminal.terminalId, cols, rows) : undefined}
            />
            {stopError ? <div className="code-agent-transcript-terminal-error" role="alert">{stopError}</div> : null}
          </section>
        )
      })}
    </div>
  )
}

function AgentTranscriptSubagentAction({ item, copy }: { item: AgentTranscriptProcessItem; copy: CodeCopy }) {
  if (item.repeatsFinalResponse) return <AgentTranscriptRepeatedResponse item={item} copy={copy} />
  const detail = String(item.detail || '').trim()
  if (isAcpProgressUpdate(item) || isAcpAnswerSegment(item)) return (
    <div className="code-agent-transcript-subagent-action">
      {detail ? plainTextBlock(detail) : null}
      <AgentTranscriptResultImages images={item.images || []} groupLabel={copy.agentTranscriptImageGroup} />
      <AgentTranscriptAudios copy={copy} audios={item.audios || []} />
      <AgentTranscriptUserFiles files={item.files || []} copy={copy} />
    </div>
  )
  const changes = item.changes || []
  const expandable = Boolean(detail || changes.length > 0)
  const label = (
    <>
      <span>{item.title || 'Action'}</span>
      {shouldShowStatus(item.status) ? <small>{item.status}</small> : null}
    </>
  )
  if (!expandable) return <div className="code-agent-transcript-subagent-action static">{label}</div>
  return (
    <details className="code-agent-transcript-subagent-action" data-testid="code-agent-transcript-subagent-action">
      <summary>{label}<ChevronRightGlyph /></summary>
      {detail ? <div className="detail">{plainTextBlock(detail)}</div> : null}
      {changes.length > 0 ? (
        <div className="changes">
          {changes.map((change, index) => (
            <div key={`${change.path}-${index}`}>
              <span title={change.path}>{change.path}</span>
              <small>{change.added > 0 ? `+${change.added}` : ''}{change.removed > 0 ? ` -${change.removed}` : ''}</small>
            </div>
          ))}
        </div>
      ) : null}
    </details>
  )
}

export function SubagentSessionStatus({ transcript, copy }: { transcript: AgentTranscript; copy: CodeCopy }) {
  const state = transcript.state || ''
  const tone = relatedSessionStatusTone(state, transcript.stopReason, transcript.error)
  return <span className={`code-agent-transcript-subagent-status ${tone}`} role="status">
    {relatedSessionStatusLabel(state, copy, transcript.stopReason, transcript.error)}
  </span>
}

export function SubagentStopButton({ transcript, copy, onStop, onError, stopping, setStopping }: {
  transcript: AgentTranscript | null
  copy: CodeCopy
  onStop?: () => Promise<void>
  onError: (error: string) => void
  stopping: boolean
  setStopping: (value: boolean) => void
}) {
  const active = ['working', 'waiting-for-permission', 'waiting-for-input', 'interrupting'].includes(transcript?.state || '')
  if (!active || !onStop || transcript?.canCancel === false) return null
  return <button
    type="button"
    className="code-agent-transcript-terminal-stop"
    data-testid="code-acp-subagent-stop"
    aria-label={copy.stopSubagent}
    title={copy.stopSubagent}
    disabled={stopping}
    onClick={() => {
      setStopping(true)
      onError('')
      void onStop()
        .catch(error => {
          const detail = error instanceof Error && !(error instanceof TypeError || error instanceof DOMException) ? error.message : ''
          onError(detail ? `${copy.stopSubagentFailed} · ${detail}` : copy.stopSubagentFailed)
        })
        .finally(() => setStopping(false))
    }}
  >
    {stopping ? <span className="code-permission-switching-spinner" /> : <CircleStopGlyph />}
  </button>
}

function AgentTranscriptSubagentPreview({
  transcript,
  onStop,
  copy = codeCopyForLanguage('en'),
}: {
  transcript: AgentTranscript
  onStop?: () => Promise<void>
  copy?: CodeCopy
}) {
  const openRelatedSession = useContext(RelatedSessionNavigation)
  const { agentId: parentAgentId } = useContext(TranscriptFileOpenContext)
  const available = relatedSessionHasStatus(transcript.state || '', transcript.stopReason, transcript.error)
  const actionCount = transcript.turns.reduce((count, turn) => count + turn.processItems.filter(item => (
    !isAcpProgressUpdate(item) && !isAcpAnswerSegment(item) && item.type !== 'peer-receipt'
  )).length, 0)
  const [fullscreen, setFullscreen] = useState(false)
  const [stopError, setStopError] = useState('')
  const [stopping, setStopping] = useState(false)
  const fullscreenTriggerRef = useRef<HTMLButtonElement | null>(null)
  const fullscreenCloseRef = useRef<HTMLButtonElement | null>(null)
  const fullscreenDialogRef = useModalFocusScope<HTMLDivElement>({
    open: fullscreen && available,
    initialFocusRef: fullscreenCloseRef,
    returnFocusRef: fullscreenTriggerRef,
    onEscape: () => setFullscreen(false),
  })
  if (!available) return null
  const entries = (
    <div className="code-agent-transcript-subagent-entries">
      {transcript.turns.map((turn, index) => (
        <div className={`code-agent-transcript-subagent-turn ${continuesPeerMessageGroup(turn, transcript.turns[index + 1]) ? 'peer-group-open' : ''} ${continuesPeerMessageGroup(transcript.turns[index - 1], turn) ? 'peer-group-continuation' : ''}`} key={turn.id}>
          {turn.handoffContext ? <div className="code-agent-transcript-context-origin" role="note">
            <AgentTranscriptUserMessage turn={turn} copy={copy} />
          </div> : turn.userSource || turn.userMessage ? <AgentTranscriptIncomingMessage copy={copy} turn={turn} continued={continuesPeerMessageGroup(transcript.turns[index - 1], turn)} hasNext={continuesPeerMessageGroup(turn, transcript.turns[index + 1])}><div className="user">{turn.userSource?.bodyUnavailable ? copy.agentTranscriptPeerBodyUnavailable : <AgentTranscriptUserMessage turn={turn} copy={copy} />}</div></AgentTranscriptIncomingMessage> : null}
          {turn.processItems.length > 0 ? (
            <><AgentTranscriptPeerReceipts items={turn.processItems.filter(item => item.type === 'peer-receipt')} copy={copy} /><div className="actions">{turn.processItems.filter(item => item.type !== 'peer-receipt').map(item => <AgentTranscriptSubagentAction item={item} copy={copy} key={item.id} />)}</div></>
          ) : null}
          <AgentTranscriptResultImages images={turn.resultImages || []} groupLabel={copy.agentTranscriptImageGroup} />
          {turn.finalMessage ? <div className="assistant">{plainTextBlock(turn.finalMessage)}</div> : null}
        </div>
      ))}
      {transcript.turns.length === 0 ? <div className="empty">No subagent output received yet</div> : null}
    </div>
  )
  const header = (dialog = false) => (
    <header>
      <span>{transcript.title || 'Subagent'}</span>
      <span className="code-agent-transcript-subagent-meta" title={transcript.sessionId}>
        {transcript.turns.length} {transcript.turns.length === 1 ? 'turn' : 'turns'}
        {actionCount > 0 ? ` · ${actionCount} ${actionCount === 1 ? 'action' : 'actions'}` : ''}
      </span>
      <SubagentSessionStatus transcript={transcript} copy={copy} />
      <SubagentStopButton transcript={transcript} copy={copy} onStop={onStop} onError={setStopError}
        stopping={stopping} setStopping={setStopping} />
      <button
        ref={dialog ? fullscreenCloseRef : fullscreenTriggerRef}
        type="button"
        className="code-agent-transcript-subagent-control"
        data-testid="code-acp-subagent-fullscreen"
        aria-label={fullscreen ? 'Close subagent details' : 'Open subagent details'}
        title={fullscreen ? 'Close details' : 'Open details'}
        onClick={() => {
          if (openRelatedSession && parentAgentId && transcript.sessionId) {
            openRelatedSession({ parentAgentId, sessionId: transcript.sessionId, title: transcript.title || 'Subagent' })
          } else setFullscreen(current => !current)
        }}
      >
        {fullscreen ? <CloseGlyph /> : <span aria-hidden="true">↗</span>}
      </button>
    </header>
  )
  const preview = (
    <section className="code-agent-transcript-subagent" data-testid="code-agent-transcript-subagent">
      {header()}
      {transcript.error ? <div className="code-agent-transcript-subagent-error" role="status">{transcript.error}</div> : null}
      {stopError ? <div className="code-agent-transcript-subagent-error" role="alert">{stopError}</div> : null}
      {entries}
    </section>
  )
  return (
    <>
      {preview}
      {fullscreen ? createPortal(
        <div ref={fullscreenDialogRef} className="code-agent-transcript-subagent-overlay" role="dialog" aria-modal="true" aria-label="Subagent details">
          <div className="code-agent-transcript-subagent-dialog">
            {header(true)}
            {transcript.error ? <div className="code-agent-transcript-subagent-error" role="status">{transcript.error}</div> : null}
            {stopError ? <div className="code-agent-transcript-subagent-error" role="alert">{stopError}</div> : null}
            {entries}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  )
}


function processItemClassName(item: AgentTranscriptProcessItem) {
  const type = item.type.replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'event'
  const status = isProcessItemRunning(item)
    ? 'running'
    : (item.status || '').replace(/[^a-z0-9_-]/gi, '').toLowerCase()
  return ['code-agent-transcript-process-item', type, status ? `status-${status}` : '']
    .filter(Boolean)
    .join(' ')
}

function shouldShowStatus(status?: string) {
  const normalized = String(status || '').trim().toLowerCase()
  return !!normalized && normalized !== 'completed' && normalized !== 'success'
}

function isProcessItemRunning(item: AgentTranscriptProcessItem) {
  const normalized = String(item.status || '').trim().replace(/[_-]/g, '').toLowerCase()
  return [
    'running',
    'inprogress',
    'pending',
    'started',
    'active',
  ].includes(normalized)
}

function isProcessItemFailed(item: AgentTranscriptProcessItem) {
  return ['failed', 'rejected', 'cancelled', 'canceled'].includes(
    String(item.status || '').trim().toLowerCase(),
  ) || item.type === 'error'
}

function hasTextSelectionWithin(element: HTMLElement) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false
  return Boolean(
    (selection.anchorNode && element.contains(selection.anchorNode))
    || (selection.focusNode && element.contains(selection.focusNode)),
  )
}

function shouldRenderDetailAsProse(item: AgentTranscriptProcessItem) {
  return [
    'message',
    'answer',
    'agent-message',
    'progress',
    'reasoning',
    'thought',
    'hook',
    'warning',
    'error',
    'review',
    'rollback',
    'compaction',
    'subagent',
  ].includes(item.type)
}

function transcriptDetailLineLabel(value: string) {
  return value
    .trim()
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^[\s>*_`#-]+|[\s*_`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function detailWithoutRepeatedTitle(item: AgentTranscriptProcessItem, detail: string) {
  if (item.repeatsFinalResponse || item.type !== 'thought' || !detail) return detail
  const lines = detail.split(/\r?\n/)
  const firstContentIndex = lines.findIndex(line => line.trim())
  if (firstContentIndex < 0) return ''
  if (transcriptDetailLineLabel(lines[firstContentIndex] || '') !== item.title.trim()) return detail
  return lines.slice(firstContentIndex + 1).join('\n').trimStart()
}

function isNarrativeProcessItem(item: AgentTranscriptProcessItem) {
  return shouldRenderDetailAsProse(item) || item.type === 'plan' || item.type === 'user-steer'
}

function isCommandLikeProcessItem(item: AgentTranscriptProcessItem) {
  return !isNarrativeProcessItem(item)
}

type ProcessEntry =
  | { kind: 'item'; item: AgentTranscriptProcessItem }
  | { kind: 'group'; id: string; items: AgentTranscriptProcessItem[] }

function processEntriesForTurn(items: AgentTranscriptProcessItem[], source: string) {
  if (source === 'acp') return acpProgressFlowEntries(items)
  const entries: ProcessEntry[] = []
  let group: AgentTranscriptProcessItem[] = []
  const flushGroup = () => {
    if (group.length > 0) entries.push({ kind: 'group', id: `group:${group[0]?.id || ''}`, items: group })
    group = []
  }
  for (const item of items) {
    if (isCommandLikeProcessItem(item)) {
      group.push(item)
      continue
    }
    flushGroup()
    entries.push({ kind: 'item', item })
  }
  flushGroup()
  return entries
}

function compactProcessEntries(
  entries: ProcessEntry[],
  turnStatus: AgentTranscriptTurn['status'],
  source: string,
  hasFinalAnswer: boolean,
  pendingQuestionIds: ReadonlySet<string>,
) {
  if (source === 'acp' && turnStatus === 'completed' && hasFinalAnswer) {
    const items = entries.flatMap(entry => entry.kind === 'group' ? entry.items : [entry.item])
      .filter(item => item.question && pendingQuestionIds.has(item.question.requestId))
    return { entries: items.map(item => ({ kind: 'item' as const, item })), items }
  }
  if (source === 'acp' && (turnStatus === 'inProgress' || turnStatus === 'partial')) {
    const compactEntries: ProcessEntry[] = []
    let groupIndex = -1
    for (const entry of entries) {
      if (entry.kind === 'group') {
        if (groupIndex < 0) {
          groupIndex = compactEntries.length
          compactEntries.push({ ...entry, items: [...entry.items] })
        } else {
          const group = compactEntries[groupIndex]
          if (group?.kind === 'group') group.items.push(...entry.items)
        }
      } else {
        compactEntries.push(entry)
        if (!isAcpProgressUpdate(entry.item)) groupIndex = -1
      }
    }
    return {
      entries: compactEntries,
      items: compactEntries.flatMap(entry => entry.kind === 'group' ? entry.items : [entry.item]),
    }
  }
  if (source === 'acp' && entries.some(entry => entry.kind === 'item' && entry.item.question)) {
    return {
      entries,
      items: entries.flatMap(entry => entry.kind === 'group' ? entry.items : [entry.item]),
    }
  }
  // Unsettled, interrupted and missing-answer Turns retain their evidence.
  const showAcpProgress = source === 'acp'
  const eligible = entries.flatMap(entry => {
    if (entry.kind === 'item') {
      return isUserSteerProcessItem(entry.item) || (source === 'acp' && (entry.item.question || entry.item.peerMessage))
        || (showAcpProgress && isAcpProgressUpdate(entry.item))
        ? [entry.item]
        : []
    }
    return turnStatus === 'inProgress'
      ? entry.items.filter(item => !isProcessItemFailed(item) && !item.collaboration)
      : []
  })
  const selectedIndexes = new Set<number>()
  eligible.forEach((item, index) => {
    if (isUserSteerProcessItem(item) || (source === 'acp' && (item.question || item.peerMessage))
      || (showAcpProgress && isAcpProgressUpdate(item))) {
      selectedIndexes.add(index)
    }
  })
  for (let index = eligible.length - 1; index >= 0; index -= 1) {
    if (!isProcessItemRunning(eligible[index]!)) continue
    selectedIndexes.add(index)
    break
  }
  const items = eligible.filter((_item, index) => selectedIndexes.has(index))
  return {
    entries: items.map(item => ({ kind: 'item' as const, item })),
    items,
  }
}

function compactAcpActionLabel(item: AgentTranscriptProcessItem, copy: CodeCopy) {
  if (isProcessItemFailed(item)) return copy.agentTranscriptActionFailed(item.title)
  return item.title
}

function processGroupLabel(items: AgentTranscriptProcessItem[]) {
  const failedCount = items.filter(item => ['failed', 'rejected', 'cancelled', 'canceled'].includes(String(item.status || '').toLowerCase())).length
  if (failedCount > 0) return failedCount === 1 ? 'Action failed' : `${failedCount} actions failed`
  const counts = items.reduce<Record<string, number>>((acc, item) => {
    const type = item.type
    acc[type] = (acc[type] || 0) + 1
    return acc
  }, {})
  const commandCount = counts.command || 0
  const readLikeCount = (counts['file-read'] || 0) + (counts.read || 0)
  const searchCount = (counts['web-search'] || 0) + (counts.search || 0)
  const patchCount = counts.patch || 0
  if (items.length === readLikeCount + searchCount && (readLikeCount > 0 || searchCount > 0)) {
    const parts: string[] = []
    if (readLikeCount > 0) parts.push(readLikeCount === 1 ? 'read a file' : `read ${readLikeCount} files`)
    if (searchCount > 0) parts.push('searched code')
    const label = parts.length === 1
      ? parts[0]
      : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
    return label ? label.charAt(0).toUpperCase() + label.slice(1) : 'Completed actions'
  }
  if (items.length === commandCount) return commandCount === 1 ? 'Ran command' : `Ran ${commandCount} commands`
  if (items.length === readLikeCount) return readLikeCount === 1 ? 'Read a file' : `Read ${readLikeCount} files`
  if (items.length === searchCount) return searchCount === 1 ? 'Searched code' : `Searched ${searchCount} times`
  if (patchCount > 0 && patchCount === items.length) return patchCount === 1 ? 'Edited files' : `Edited files ${patchCount} times`
  if (commandCount > 0) return `Ran ${items.length} actions`
  return `Completed ${items.length} actions`
}

function hasExpandableProcessItemContent(item: AgentTranscriptProcessItem, detail: string, planItems: ReturnType<typeof planDetailItems>) {
  return Boolean(
    detail
    || planItems
    || (item.images || []).length > 0
    || (item.audios || []).length > 0
    || (item.files || []).length > 0
    || (item.locations || []).length > 0
    || (item.terminals || []).length > 0
    || (item.terminalIds || []).length > 0
    || item.detailTruncated === true
    || Boolean(item.subagentSessionId)
    || item.subagentTranscript,
  )
}

function isUserSteerProcessItem(item: AgentTranscriptProcessItem) {
  return item.type === 'user-steer'
}

function toggleTranscriptDisclosureWithStableAnchor(anchor: HTMLElement, toggle: () => void) {
  const scroller = anchor.closest('.code-agent-transcript-scroll') as HTMLElement | null
  const beforeTop = anchor.getBoundingClientRect().top
  toggle()
  window.requestAnimationFrame(() => {
    if (!scroller?.isConnected || !anchor.isConnected) return
    const afterTop = anchor.getBoundingClientRect().top
    const delta = afterTop - beforeTop
    if (Math.abs(delta) < 0.5) return
    scroller.scrollTop += delta
  })
}

function AgentTranscriptSteerItem({ item, copy }: { item: AgentTranscriptProcessItem; copy: CodeCopy }) {
  const text = (item.detail || item.title || '').trim()
  const quote = !item.document && /^((?:>[^\n]*\n)+)\n([\s\S]+)$/.exec(text)
  const images = item.images || []
  const audios = item.audios || []
  const files = item.files || []
  const terminals = item.terminals || []
  if (!text && images.length <= 0 && audios.length <= 0 && files.length <= 0 && terminals.length <= 0) return null
  return (
    <div className="code-agent-transcript-steer" data-testid="code-agent-transcript-steer">
      <div className="code-agent-transcript-user code-agent-transcript-steer-bubble">
        {text ? <div className="code-agent-transcript-steer-content">
          {quote ? <details className="code-agent-transcript-context">
            <summary><span>{copy.quoteContextLabel}</span><ChevronRightGlyph /></summary>
            <div className="detail"><AgentTranscriptInputText text={quote[1]!.trimEnd().replace(/^> ?/gm, '')} /></div>
          </details> : null}
          <AgentTranscriptInputText document={item.document} text={quote ? quote[2]! : text} />
        </div> : null}
        <AgentTranscriptUserImages images={images} />
        <AgentTranscriptAudios copy={copy} audios={audios} />
        <AgentTranscriptUserFiles files={files} copy={copy} />
        <AgentTranscriptTerminals copy={copy} terminals={terminals} />
        <div className="code-agent-transcript-steer-meta" data-testid="code-agent-transcript-steer-meta">
          <span className="code-agent-transcript-steer-label" data-testid="code-agent-transcript-steer-label">
            {copy.steerQueuedMessage}
          </span>
          <AgentTranscriptMessageTime timestamp={item.createdAt} kind="steer" />
        </div>
      </div>
    </div>
  )
}

function collaborationActionLabel(
  action: AcpCollaborationAction,
  copy: CodeCopy,
) {
  if (action === 'cancelled') return copy.agentTranscriptCollaborationCancelled
  if (action === 'started') return copy.agentTranscriptCollaborationStarted
  if (action === 'updated') return copy.agentTranscriptCollaborationUpdated
  if (action === 'sending') return copy.agentTranscriptCollaborationSending
  if (action === 'finished') return copy.agentTranscriptCollaborationActionCompleted
  if (action === 'interrupted') return copy.agentTranscriptCollaborationPauseRequested
  if (action === 'failed') return copy.agentTranscriptCollaborationFailed
  return copy.agentTranscriptCollaborationRecorded
}

function AgentTranscriptCommunicationRecipient({ peer, fallback, directed, copy }: {
  peer: Agent | null
  fallback: string
  directed: boolean
  copy: CodeCopy
}) {
  const currentPeer = useAgentWithLiveState(peer)
  const name = currentPeer ? agentRowTitle(currentPeer) : fallback
  return directed ? copy.agentTranscriptCollaborationRecipient(name) : name
}

function AgentTranscriptInputText({ text, document }: { text: string; document?: ComposerDocument }) {
  if (document) return <ComposerDocumentContent document={document} />
  return <div className="code-agent-transcript-input-text">{text}</div>
}

function TranscriptMessageText({ text, document, source, copy }: {
  text: string
  document?: ComposerDocument
  source?: AgentTranscriptTurn['userSource']
  copy: CodeCopy
}) {
  if (!source || source.initiatedBy === 'user' || source.bodyUnavailable || document) {
    return <AgentTranscriptInputText document={document} text={text} />
  }
  return <div className="code-markdown-preview code-agent-transcript-message-body">
    <CompactTranscriptMarkdown text={text} copy={copy} />
  </div>
}

function AgentTranscriptUserMessage({ turn, copy }: { turn: AgentTranscriptTurn; copy: CodeCopy }) {
  if (!turn.handoffContext) return <TranscriptMessageText document={turn.userDocument} text={turn.userMessage}
    source={turn.userSource} copy={copy} />
  return <details className="code-agent-transcript-context" data-testid="code-agent-handoff-context">
    <summary><span>{copy.handoffContext}</span><ChevronRightGlyph /></summary>
    <div className="detail"><AgentTranscriptInputText document={turn.userDocument} text={turn.userMessage} /></div>
  </details>
}

function AgentTranscriptPeerReceipts({ items, copy }: { items: AgentTranscriptProcessItem[]; copy: CodeCopy }) {
  if (!items.length) return null
  return <details className="code-agent-transcript-peer-receipts" data-testid="code-agent-peer-receipts">
    <summary className="code-agent-transcript-process-summary">
      <span>{copy.agentTranscriptPeerReceipts(items.length)}</span><ChevronRightGlyph className="code-agent-transcript-chevron" />
    </summary>
    <div className="code-agent-transcript-message-unavailable">{copy.agentTranscriptPeerBodyUnavailable}</div>
    {items.map(item => <div key={item.id} data-process-item-id={item.id}>
      {item.peerReceipt ? <AgentTranscriptMessageSource source={item.peerReceipt} copy={copy} receipt /> : null}
      {item.peerReceipt?.timestamp ? <AgentTranscriptMessageTime timestamp={Date.parse(item.peerReceipt.timestamp)} kind="peer" /> : null}
    </div>)}
  </details>
}

function AgentTranscriptMessageSource({ source, copy, receipt = false }: {
  source: NonNullable<AgentTranscriptTurn['userSource']>
  copy: CodeCopy
  receipt?: boolean
}) {
  const navigation = useContext(CommunicationPeerNavigation)
  const { agentId } = useContext(TranscriptFileOpenContext)
  const peer = source.senderAgentId && source.senderSessionKey
    ? navigation?.resolveAgent?.(source.senderAgentId, source.senderSessionKey)
    : agentId && source.senderSessionId ? navigation?.resolve(agentId, source.senderSessionId) : null
  const currentPeer = useAgentWithLiveRuntimeState(peer)
  const fallback = source.senderSessionTitle?.trim() || source.senderName?.trim()
    || (source.senderAddress.startsWith('agent:') ? 'Agent' : source.senderAddress)
  const title = currentPeer ? agentRowTitle(currentPeer) : fallback
  if (receipt) return <span>{title}</span>
  const name = source.initiatedBy === 'user' ? `${title} · ${copy.userInitiatedMessage}` : title
  return peer && navigation?.open
    ? <button type="button" className="code-agent-transcript-message-source" data-testid="code-agent-message-source"
        onClick={() => navigation.open?.(peer.id)}>{name}</button>
    : <div className="code-agent-transcript-message-source" data-testid="code-agent-message-source">{name}</div>
}

function AgentTranscriptIncomingMessage({ copy, turn, continued = false, hasNext = false, children }: {
  copy: CodeCopy; turn: Pick<AgentTranscriptTurn, 'userSource' | 'startedAt'> & Partial<Pick<AgentTranscriptTurn, 'userMessage'>>; continued?: boolean; hasNext?: boolean; children: ReactNode
}) {
  const source = turn.userSource
  const navigation = useContext(CommunicationPeerNavigation)
  const { agentId } = useContext(TranscriptFileOpenContext)
  const peer = source
    ? (source.senderAgentId && source.senderSessionKey
      ? navigation?.resolveAgent?.(source.senderAgentId, source.senderSessionKey)
      : agentId && source.senderSessionId ? navigation?.resolve(agentId, source.senderSessionId) : null)
    : null
  const currentPeer = useAgentWithLiveState(peer)
  if (!source) return <>{children}</>
  if (source.senderAddress === 'farming:children') {
    return <div className="code-agent-transcript-autonomous-heading" data-testid="delegation-report">
      {copy.delegatedUpdates(Number(turn.userMessage) || 1)}
    </div>
  }
  const identity = source.senderSessionKey || source.senderSessionId || `${agentId}:${source.senderAddress}`
  return <div className={`code-agent-transcript-peer-message ${hasNext ? 'peer-group-open' : ''}`}>
    <div className={`code-agent-transcript-peer-avatar ${continued ? 'peer-avatar-spacer' : ''}`} aria-hidden="true">
      {!continued ? <DelegatedAgentIcon sessionId={identity} agent={currentPeer} /> : null}
    </div>
    <div className="code-agent-transcript-peer-content">
      {!continued ? <AgentTranscriptMessageSource source={source} copy={copy} /> : null}
      {children}
      {!hasNext ? <AgentTranscriptMessageTime timestamp={peerMessageTimestamp(turn)} kind="peer" /> : null}
    </div>
  </div>
}

function AgentTranscriptOutgoingPreview({ activity, peer, name, open, onToggle }: {
  activity: ReturnType<typeof acpCollaborationActivityFeed>[number]
  peer: Agent | null
  name: string
  open: boolean
  onToggle: () => void
}) {
  const currentPeer = useAgentWithLiveState(peer)
  const recipient = currentPeer ? agentRowTitle(currentPeer) : name
  const preview = outgoingMessagePreview(activity.message)
  return <button type="button" className="code-agent-transcript-collaboration-event code-agent-transcript-outgoing-preview"
    data-testid="code-agent-outgoing-preview" aria-expanded={open} title={`${recipient} · ${preview}`}
    onClick={event => {
      event.stopPropagation()
      toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, onToggle)
    }}>
    <DelegatedAgentIcon sessionId={activity.threadId} agent={currentPeer} />
    <span className="code-agent-transcript-outgoing-preview-line">
      <span className="code-agent-transcript-outgoing-preview-recipient">{recipient}</span>
      <span className="code-agent-transcript-outgoing-preview-text">{' · '}{preview}</span>
    </span>
    <ChevronRightGlyph className="code-agent-transcript-chevron" />
  </button>
}

function AgentTranscriptOutgoingMessage({ activity, recipient, open, onToggleDetails, onLoadMessage, copy }: {
  activity: ReturnType<typeof acpCollaborationActivityFeed>[number]
  recipient: ReactNode
  open: boolean
  onToggleDetails: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onLoadMessage?: (itemId: string) => Promise<AgentTranscriptProcessPresentation>
  copy: CodeCopy
}) {
  const [expanded, setExpanded] = useState(false)
  const [fullMessage, setFullMessage] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const text = fullMessage ?? activity.message
  const long = activity.messageTruncated || text.length > 1200 || text.split('\n').length > 16
  const toggleMessage = async (anchor: HTMLButtonElement) => {
    if (!expanded && activity.messageTruncated && fullMessage === undefined) {
      setLoading(true)
      setFailed(false)
      try {
        const presentation = await onLoadMessage?.(activity.processItemId)
        if (typeof presentation?.collaborationMessage !== 'string') throw new Error('Missing message')
        setFullMessage(presentation.collaborationMessage)
      } catch {
        setFailed(true)
        return
      } finally {
        setLoading(false)
      }
    }
    toggleTranscriptDisclosureWithStableAnchor(anchor, () => setExpanded(value => !value))
  }
  return <div className="code-agent-transcript-outgoing" data-testid="code-agent-outgoing-message">
    <div className="code-agent-transcript-message-source" data-testid="code-agent-message-recipient">{recipient}</div>
    <div className="code-agent-transcript-outgoing-bubble">
      <div className={`code-markdown-preview code-agent-transcript-message-body ${long && !expanded ? 'collapsed' : ''}`}
        data-testid="code-agent-outgoing-body">
        <CompactTranscriptMarkdown text={text} copy={copy} />
      </div>
      {long ? <button type="button" className="code-agent-transcript-message-expand" disabled={loading}
        aria-expanded={expanded} onClick={event => { void toggleMessage(event.currentTarget) }}>
        {loading ? copy.loading : expanded ? copy.showLess : copy.agentTranscriptMessageExpand}
      </button> : null}
      {failed ? <div role="alert" className="code-agent-transcript-message-load-error">{copy.agentTranscriptMessageLoadFailed}</div> : null}
    </div>
    <div className="code-agent-transcript-outgoing-meta">
      <AgentTranscriptMessageTime timestamp={activity.timestamp} kind="outgoing" />
      <span className={`code-agent-transcript-collaboration-action ${activity.action}`} role="status">
        {collaborationActionLabel(activity.action, copy)}
      </span>
      <button type="button" className="code-agent-transcript-message-expand" aria-expanded={open}
        data-testid="code-agent-outgoing-details" onClick={onToggleDetails}>{copy.agentTranscriptTechnicalDetails}</button>
    </div>
  </div>
}

function AgentTranscriptCollaborationTimeline({
  processItems, associationProcessItems = processItems, subagentStates, renderProcessItem, openProcessItemIds, onLoadMessage, copy, disclosureScope, openActivityIds, setOpenActivityIds, openMessageIds, onTogglePreview,
}: {
  openMessageIds: ReadonlySet<string>
  onTogglePreview?: (id: string) => void
  processItems: AgentTranscriptProcessItem[]
  associationProcessItems?: AgentTranscriptProcessItem[]
  subagentStates: AgentTranscriptSubagentState[]
  renderProcessItem: (item: AgentTranscriptProcessItem) => ReactNode
  openProcessItemIds: ReadonlySet<string>
  onLoadMessage?: (itemId: string) => Promise<AgentTranscriptProcessPresentation>
  copy: CodeCopy
  disclosureScope: string
  openActivityIds: Set<string>
  setOpenActivityIds: Dispatch<SetStateAction<Set<string>>>
}) {
  const peerNavigation = useContext(CommunicationPeerNavigation)
  const openRelatedSession = useContext(RelatedSessionNavigation)
  const { agentId: parentAgentId } = useContext(TranscriptFileOpenContext)
  const [visibleCount, setVisibleCount] = useState(8)
  const [visibleEvidenceCounts, setVisibleEvidenceCounts] = useState<Record<string, number>>({})
  const activities = useMemo(() => acpCollaborationActivityFeed(processItems), [processItems])
  const itemsById = useMemo(() => new Map(processItems.map(item => [item.id, item])), [processItems])
  const agentLinks = useAgentLinkIndex()
  if (!activities.length) return null
  const visibleActivities = activities.filter((activity, index) => {
    if (index >= activities.length - visibleCount) return true
    const id = `${disclosureScope}:${activity.id}`
    if (activity.outgoingMessage && openMessageIds.has(id)) return true
    return (!activity.outgoingMessage || !onTogglePreview) && openActivityIds.has(id)
  })
  const hiddenCount = activities.length - visibleActivities.length
  return <div className="code-agent-transcript-collaboration" data-testid="code-agent-transcript-collaboration">
    {!activities.some(activity => activity.outgoingMessage) ? <div className="code-agent-transcript-collaboration-heading"><AgentGroupGlyph /><span>{copy.agentTranscriptCollaborationHeading}</span></div> : null}
    {hiddenCount > 0 ? <button type="button" className="code-agent-transcript-collaboration-activities-earlier"
      data-testid="code-agent-transcript-collaboration-activities-earlier" onClick={() => setVisibleCount(value => value + 20)}>
      {copy.agentTranscriptCollaborationEarlierActivities(Math.min(20, hiddenCount))}
    </button> : null}
    {visibleActivities.map(activity => {
      const peer = parentAgentId ? peerNavigation?.resolve(parentAgentId, activity.threadId) : null
      const hasChildAssociation = subagentStates.some(state => state.threadId === activity.threadId)
        || associationProcessItems.some(item => item.subagentSessionId === activity.threadId)
      const recipientName = subagentStates.find(state => state.threadId === activity.threadId)?.name || activity.name
      const disclosureId = `${disclosureScope}:${activity.id}`
      const open = openActivityIds.has(disclosureId)
      const messageOpen = !onTogglePreview || openMessageIds.has(disclosureId)
      const evidenceCount = visibleEvidenceCounts[activity.id] || 8
      const visibleEvidence = open && (!activity.outgoingMessage || messageOpen) ? activity.processItemIds.filter(
        (id, index) => index >= activity.processItemIds.length - evidenceCount || openProcessItemIds.has(id),
      ) : []
      const hiddenEvidence = activity.processItemIds.length - visibleEvidence.length
      const toggleDetails = (event: ReactMouseEvent<HTMLButtonElement>) => {
        event.stopPropagation()
        toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, () => setOpenActivityIds(current => {
          const next = new Set(current)
          if (next.has(disclosureId)) next.delete(disclosureId)
          else next.add(disclosureId)
          return next
        }))
      }
      return <div key={activity.id} className={`code-agent-transcript-collaboration-activity ${open ? 'expanded' : ''}`}
        data-testid="code-agent-transcript-collaboration-activity" data-agent-thread-id={activity.threadId}>
        {activity.outgoingMessage && onTogglePreview ? <AgentTranscriptOutgoingPreview activity={activity} peer={peer || null}
          name={recipientName} open={messageOpen} onToggle={() => onTogglePreview(disclosureId)} /> : null}
        {activity.outgoingMessage ? messageOpen ? <AgentTranscriptOutgoingMessage activity={activity} copy={copy}
          recipient={<AgentTranscriptCommunicationRecipient peer={peer || null} fallback={recipientName} directed copy={copy} />}
          open={open} onToggleDetails={toggleDetails} onLoadMessage={onLoadMessage} /> : null :
        <div className="code-agent-transcript-collaboration-event-line">
        {agentLinks?.aliases.get(activity.threadId) ? <TranscriptAgentLink sessionId={activity.threadId}>{recipientName}</TranscriptAgentLink> : null}
        <button type="button" className="code-agent-transcript-collaboration-event" data-testid="code-agent-transcript-collaboration-event"
          data-process-item-id={activity.processItemId} aria-expanded={open}
          onClick={toggleDetails}>
          <DelegatedAgentIcon sessionId={activity.threadId} agent={peer} />
          <span className="code-agent-transcript-collaboration-event-detail">
            {!agentLinks?.aliases.get(activity.threadId) ? <><span className="code-agent-transcript-collaboration-agent" title={activity.senderThreadId ? `${activity.senderThreadId} → ${activity.threadId}` : activity.threadId}><AgentTranscriptCommunicationRecipient peer={peer || null} fallback={recipientName} directed={Boolean(activity.senderThreadId && activity.message)} copy={copy} /></span>{' · '}</> : null}
            <span className={`code-agent-transcript-collaboration-action ${activity.action}`}>{collaborationActionLabel(activity.action, copy)}</span>
            <span className="code-agent-transcript-collaboration-event-description"><ReactMarkdown
              remarkPlugins={INLINE_REMARK_PLUGINS}
              allowedElements={['strong', 'em', 'code', 'del']} unwrapDisallowed skipHtml
            >{activity.message || activity.task || activity.title}</ReactMarkdown></span>
          </span>
          {activity.count > 1 ? <span className="code-agent-transcript-collaboration-event-count">{copy.agentTranscriptProcessCount(activity.count)}</span> : <span />}
          <ChevronRightGlyph className="code-agent-transcript-chevron" />
        </button></div>}
        {open && (!activity.outgoingMessage || messageOpen) ? <div className="code-agent-transcript-collaboration-evidence" data-testid="code-agent-transcript-collaboration-evidence">
          {peer && peerNavigation?.open ? <button type="button" className="code-agent-transcript-collaboration-earlier"
            data-testid="code-collaboration-open-peer" onClick={() => peerNavigation.open?.(peer.id)}>
            {copy.agentTranscriptCollaborationOpenPeer}
          </button> : null}
          {!peer && openRelatedSession && parentAgentId && hasChildAssociation ? <button type="button" className="code-agent-transcript-collaboration-earlier"
            data-testid="code-collaboration-open-details" aria-label={copy.relatedOpenDetails}
            onClick={() => openRelatedSession({ parentAgentId, sessionId: activity.threadId, title: activity.task || activity.name })}>
            {copy.relatedOpenDetails}
          </button> : null}
          {hiddenEvidence > 0 ? <button type="button" className="code-agent-transcript-collaboration-earlier"
            data-testid="code-agent-transcript-collaboration-earlier"
            onClick={() => setVisibleEvidenceCounts(current => ({ ...current, [activity.id]: evidenceCount + 20 }))}>
            {copy.agentTranscriptCollaborationEarlierEvidence(Math.min(20, hiddenEvidence))}
          </button> : null}
          {visibleEvidence.map(id => renderProcessItem(itemsById.get(id)!))}
        </div> : null}
      </div>
    })}
  </div>
}

function AgentTranscriptLiveActivityIcon({ kind }: { kind: AcpActivityKind | 'scheduled' }) {
  let glyph: ReactNode = <LoadingGlyph />
  if (kind === 'scheduled') glyph = <span className="code-agent-schedule-clock" />
  else if (kind === 'thinking') glyph = <ThinkingGlyph />
  else if (kind === 'running') glyph = <TerminalSquareGlyph />
  else if (kind === 'reading') glyph = <BookGlyph />
  else if (kind === 'searching') glyph = <SearchGlyph />
  else if (kind === 'editing') glyph = <PencilGlyph />
  else if (kind === 'plan') glyph = <ChecklistGlyph />
  else if (kind === 'fetching') glyph = <CloudDownloadGlyph />
  else if (kind === 'tool') glyph = <ToolsGlyph />
  return (
    <span
      className={`code-agent-transcript-live-activity-icon kind-${kind}`}
      data-testid="code-agent-transcript-live-activity-icon"
      data-kind={kind}
      aria-hidden="true"
    >
      {glyph}
    </span>
  )
}

function AgentTranscriptProcessItemView({
  item,
  title,
  showStatus = true,
  copy,
  copied,
  detailOpen,
  onToggle,
  onCopy,
  onStopTerminal,
  onInputTerminal,
  onResizeTerminal,
  terminalOutcomeSyncFailed = false,
  onRetryTerminalOutcome,
  onStopSubagent,
}: {
  item: AgentTranscriptProcessItem
  title?: string
  showStatus?: boolean
  copy: CodeCopy
  copied: boolean
  detailOpen: boolean
  onToggle: (itemId: string) => void
  onCopy: (item: AgentTranscriptProcessItem) => void
  onStopTerminal?: (itemId: string, terminalId: string) => Promise<void>
  onInputTerminal?: (itemId: string, terminalId: string, input: string) => Promise<void>
  onResizeTerminal?: (itemId: string, terminalId: string, cols: number, rows: number) => Promise<void>
  terminalOutcomeSyncFailed?: boolean
  onRetryTerminalOutcome?: (itemId: string) => void
  onStopSubagent?: (sessionId: string) => Promise<void>
}) {
  if (item.type === 'peer-receipt') return <AgentTranscriptPeerReceipts items={[item]} copy={copy} />
  if (item.peerMessage) return <AgentTranscriptIncomingMessage copy={copy}
    turn={{ userSource: item.peerMessage, startedAt: item.createdAt ?? null }}>
    <div className="code-agent-transcript-user" data-process-item-id={item.id}>
      <TranscriptMessageText document={item.document} text={item.detail || ''} source={item.peerMessage} copy={copy} />
      <AgentTranscriptUserImages images={item.images || []} />
      <AgentTranscriptAudios copy={copy} audios={item.audios || []} />
      <AgentTranscriptUserFiles files={item.files || []} copy={copy} />
    </div>
  </AgentTranscriptIncomingMessage>
  if (isUserSteerProcessItem(item)) {
    return <AgentTranscriptSteerItem item={item} copy={copy} />
  }

  const images = item.images || []
  const audios = item.audios || []
  const files = item.files || []
  const locations = item.locations || []
  const terminals = item.terminals || []
  const copyableDetail = item.detail && (
    item.repeatsFinalResponse || item.type === 'thought' || item.detail.trim() !== item.title.trim()
  ) ? item.detail : ''
  const detail = copyableDetail && detailDuplicatesTerminalOutcome(copyableDetail, terminals)
    ? ''
    : copyableDetail
  const displayDetail = detailWithoutRepeatedTitle(item, detail)
  const visibleDetail = terminalOutcomeSyncFailed && item.terminalIds?.length
    ? ''
    : displayDetail
  const hasCopyableDetail = !!copyableDetail || locations.length > 0
  const hasDetail = !!visibleDetail
  const markdownDetail = item.repeatsFinalResponse || ['thought', 'reasoning'].includes(item.type)
  const planItems = item.type === 'plan' && visibleDetail ? planDetailItems(visibleDetail) : null
  const expandable = hasExpandableProcessItemContent(item, visibleDetail, planItems)
  const displayTitle = item.repeatsFinalResponse
    ? item.type === 'thought' ? copy.agentTranscriptRepeatedThought : copy.agentTranscriptRepeatedResponse
    : title || item.title
  const details = (
    <>
      {planItems ? (
        <ol className="code-agent-transcript-plan-list">
          {planItems.map((entry, index) => (
            <li
              key={`${index}-${entry.text}`}
              className={entry.status}
              aria-current={entry.status === 'running' ? 'step' : undefined}
            >
              <span>{entry.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <AgentTranscriptProcessImages images={images} />
      <AgentTranscriptAudios copy={copy} audios={audios} />
      <AgentTranscriptUserFiles files={files} copy={copy} />
      <AgentTranscriptLocations locations={locations} />
      {terminalOutcomeSyncFailed ? (
        <div
          className="code-agent-transcript-terminal-sync-error"
          data-testid="code-acp-terminal-sync-error"
          role="alert"
        >
          <span>{copy.agentTranscriptTerminalStatusUnavailable}</span>
          {onRetryTerminalOutcome ? (
            <button type="button" onClick={() => onRetryTerminalOutcome(item.id)}>
              {copy.agentTranscriptRetryTerminalStatus}
            </button>
          ) : null}
        </div>
      ) : (
        <AgentTranscriptTerminals
          copy={copy}
          terminals={terminals}
          terminalStateFinal={!isProcessItemRunning(item)}
          onStop={onStopTerminal ? terminalId => onStopTerminal(item.id, terminalId) : undefined}
          onInput={onInputTerminal ? (terminalId, input) => onInputTerminal(item.id, terminalId, input) : undefined}
          onResize={onResizeTerminal ? (terminalId, cols, rows) => onResizeTerminal(item.id, terminalId, cols, rows) : undefined}
        />
      )}
      {item.subagentTranscript ? (
        <AgentTranscriptSubagentPreview
          transcript={item.subagentTranscript}
          onStop={item.subagentSessionId && onStopSubagent ? () => onStopSubagent(item.subagentSessionId || '') : undefined}
          copy={copy}
        />
      ) : null}
      {!planItems && hasDetail && shouldRenderDetailAsProse(item) ? (
        <div className={`code-agent-transcript-process-detail ${markdownDetail ? 'code-markdown-preview' : ''}`}>
          {markdownDetail
            ? <CompactTranscriptMarkdown text={visibleDetail} copy={copy} />
            : plainTextBlock(visibleDetail)}
        </div>
      ) : !planItems && hasDetail ? <pre>{visibleDetail}</pre> : null}
    </>
  )
  return (
    <section
      className={processItemClassName(item)}
      data-testid="code-agent-transcript-process-item"
      data-process-item-id={item.id}
      data-type={item.type}
      data-repeats-final-response={item.repeatsFinalResponse || undefined}
      data-status={item.status || ''}
    >
      <div className="code-agent-transcript-process-title">
        {expandable ? (
          <button
            type="button"
            className="code-agent-transcript-process-title-toggle"
            data-testid="code-agent-transcript-process-item-toggle"
            aria-expanded={detailOpen}
            onPointerDown={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, () => onToggle(item.id))
            }}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              if (event.repeat) return
              toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, () => onToggle(item.id))
            }}
          >
            <span className="code-agent-transcript-process-title-text">{displayTitle}</span>
            {showStatus && shouldShowStatus(item.status) ? (
              <span className="code-agent-transcript-process-status">{item.status}</span>
            ) : null}
            <ChevronRightGlyph className="code-agent-transcript-process-item-chevron" />
          </button>
        ) : (
          <span className="code-agent-transcript-process-title-static">
            <span className="code-agent-transcript-process-title-text">{displayTitle}</span>
            {showStatus && shouldShowStatus(item.status) ? (
              <span className="code-agent-transcript-process-status">{item.status}</span>
            ) : null}
          </span>
        )}
        {hasCopyableDetail ? (
          <button
            type="button"
            className={`code-agent-transcript-copy ${copied ? 'copied' : ''}`}
            aria-label={copied ? copy.agentTranscriptCopiedDetails : copy.agentTranscriptCopyDetails}
            data-tooltip={copied ? copy.agentTranscriptCopiedDetails : copy.agentTranscriptCopyDetails}
            onPointerDown={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            onClick={() => onCopy(item)}
          >
            {copied ? <CheckGlyph /> : <CopyGlyph />}
          </button>
        ) : null}
      </div>
      {expandable && detailOpen ? details : null}
    </section>
  )
}

function SafeAgentTranscriptProcessItemView(
  props: Parameters<typeof AgentTranscriptProcessItemView>[0],
) {
  const resetKey = [
    props.item.id,
    props.item.status || '',
    String(props.item.detail?.length || 0),
    props.item.detailTruncated ? 'truncated' : 'complete',
    String(props.item.terminals?.length || 0),
    String(props.item.subagentTranscript?.turns.length || 0),
  ].join('\u0000')
  return (
    <LocalErrorBoundary
      label="transcript tool"
      resetKey={resetKey}
      fallback={(_error, retry) => (
        <TranscriptLocalErrorFallback
          copy={props.copy}
          message={`${props.item.title}: ${props.copy.agentTranscriptUnavailable}`}
          onRetry={retry}
          testId="code-agent-transcript-tool-render-error"
        />
      )}
    >
      <LocalRenderFault surface="transcript-tool" identity={props.item.id}>
        <AgentTranscriptProcessItemView {...props} />
      </LocalRenderFault>
    </LocalErrorBoundary>
  )
}

function PerformanceObservedTranscriptMarkdown({
  status,
  stopReason,
  components,
  children,
}: {
  status?: string
  stopReason?: string
  components: Components
  children: string
}) {
  const phase = richContentPhase(status, stopReason)
  const agentLinks = useAgentLinkIndex()
  const remarkPlugins = useMemo<PluggableList>(() => [...TRANSCRIPT_REMARK_PLUGINS, [remarkStreamingContent, { phase }], [remarkAgentLinks, agentLinks]], [phase, agentLinks])
  const { workspaceRoot, workspaceRootId, agentId, allowGlobalExternal, workspaceRootSubpath } = useContext(TranscriptFileOpenContext)
  const rehypePlugins = useMemo<PluggableList>(() => [
    [rehypeGuardInvalidKatex, { pending: phase !== 'settled' }], rehypeKatex, rehypeHighlight,
    [rehypeTranscriptImages, {
      resolve(source: string, embedded: boolean) {
        const safe = agentTranscriptUrlTransform(source, embedded ? 'src' : 'href')
        if (!safe) return ''
        if (embedded && transcriptMediaSource(safe)) return ''
        return transcriptLocalImageUrl(safe, workspaceRoot, workspaceRootId || agentId,
          allowGlobalExternal, workspaceRootSubpath) || (embedded ? safe : '')
      },
      isPlayable: (source: string) => Boolean(transcriptMediaSource(agentTranscriptUrlTransform(source, 'src'))),
      fallback: (source: string) => source.startsWith('data:') ? 'Image' : fileReferenceDisplayText(source),
    }],
  ], [phase, workspaceRoot, workspaceRootId, agentId, allowGlobalExternal, workspaceRootSubpath])
  recordPerformanceTestRender(status === 'inProgress'
    ? 'liveTranscriptMarkdown'
    : 'completedTranscriptMarkdown')
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      skipHtml
      urlTransform={agentTranscriptUrlTransform}
    >
      {children}
    </ReactMarkdown>
  )
}

function AgentTranscriptRepeatedResponse({ item, copy }: { item: AgentTranscriptProcessItem; copy: CodeCopy }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  return <SafeAgentTranscriptProcessItemView item={item} copy={copy} copied={copied}
    showStatus={false} detailOpen={open} onToggle={() => setOpen(value => !value)}
    onCopy={() => { void writeClipboardText(item.detail || '').then(setCopied) }} />
}

function AgentTranscriptProgressUpdate({
  item,
  turn,
  markdownComponents,
  copy,
}: {
  item: AgentTranscriptProcessItem
  turn: Pick<AgentTranscriptTurn, 'status' | 'stopReason'>
  markdownComponents: Components
  copy: CodeCopy
}) {
  if (item.repeatsFinalResponse) return <AgentTranscriptRepeatedResponse item={item} copy={copy} />
  const progressText = String(item.detail || '').trim()
  const answerSegment = isAcpAnswerSegment(item)
  const images = item.images || []
  const audios = item.audios || []
  const files = item.files || []
  if (!progressText && images.length === 0 && audios.length === 0 && files.length === 0) return null
  return (
    <div
      className="code-acp-progress-update code-markdown-preview"
      data-progress-id={item.id}
      data-process-item-id={item.id}
      data-testid={answerSegment ? 'code-acp-answer-segment' : 'code-acp-progress-update'}
    >
      {progressText ? <LocalErrorBoundary
        label="transcript progress Markdown"
        resetKey={progressText}
        fallback={(_error, retry) => (
          <>
            <TranscriptLocalErrorFallback
              copy={copy}
              onRetry={retry}
              testId="code-agent-transcript-markdown-render-error"
            />
            <pre>{progressText}</pre>
          </>
        )}
      >
        <LocalRenderFault surface="transcript-markdown" identity={item.id}>
          <PerformanceObservedTranscriptMarkdown
            status={turn.status}
            stopReason={turn.stopReason}
            components={markdownComponents}
          >{progressText}</PerformanceObservedTranscriptMarkdown>
        </LocalRenderFault>
      </LocalErrorBoundary> : null}
      <AgentTranscriptResultImages images={images} groupLabel={copy.agentTranscriptImageGroup} />
      <AgentTranscriptAudios copy={copy} audios={audios} />
      <AgentTranscriptUserFiles files={files} copy={copy} />
    </div>
  )
}

function AgentTranscriptProcessGroupView({
  groupId,
  items,
  summaryLabel,
  copy,
  copiedItemId,
  groupOpen,
  expandWhileRunning = false,
  openProcessItemIds,
  onSetGroupOpen,
  onToggleItem,
  onCopy,
  onStopTerminal,
  onInputTerminal,
  onResizeTerminal,
  terminalOutcomeSyncFailedItemIds,
  onRetryTerminalOutcome,
  onStopSubagent,
}: {
  groupId: string
  items: AgentTranscriptProcessItem[]
  summaryLabel?: string
  copy: CodeCopy
  copiedItemId: string
  groupOpen: boolean | undefined
  expandWhileRunning?: boolean
  openProcessItemIds: Set<string>
  onSetGroupOpen: (groupId: string, open: boolean) => void
  onToggleItem: (itemId: string) => void
  onCopy: (item: AgentTranscriptProcessItem) => void
  onStopTerminal?: (itemId: string, terminalId: string) => Promise<void>
  onInputTerminal?: (itemId: string, terminalId: string, input: string) => Promise<void>
  onResizeTerminal?: (itemId: string, terminalId: string, cols: number, rows: number) => Promise<void>
  terminalOutcomeSyncFailedItemIds: Set<string>
  onRetryTerminalOutcome?: (itemId: string) => void
  onStopSubagent?: (sessionId: string) => Promise<void>
}) {
  const running = items.some(isProcessItemRunning)
  const detailOpen = groupOpen ?? ((expandWhileRunning && running) || items.some(item => openProcessItemIds.has(item.id)))
  const toggleGroup = () => onSetGroupOpen(groupId, !detailOpen)
  return (
    <section
      className={`code-agent-transcript-process-group ${running ? 'running' : ''}`}
      data-testid="code-agent-transcript-process-group"
      data-count={items.length}
    >
      <button
        type="button"
        className="code-agent-transcript-process-group-summary"
        data-testid="code-agent-transcript-process-group-toggle"
        aria-expanded={detailOpen}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, toggleGroup)
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          if (event.repeat) return
          toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, toggleGroup)
        }}
      >
        <span className="code-agent-transcript-process-title-text">{summaryLabel || processGroupLabel(items)}</span>
        <ChevronRightGlyph className="code-agent-transcript-process-item-chevron" />
      </button>
      {detailOpen ? (
        <div className="code-agent-transcript-process-group-list">
          {items.map(item => (
            <SafeAgentTranscriptProcessItemView
              key={item.id}
              item={item}
              copy={copy}
              copied={copiedItemId === item.id}
              detailOpen={openProcessItemIds.has(item.id)}
              onToggle={onToggleItem}
              onCopy={onCopy}
              onStopTerminal={onStopTerminal}
              onInputTerminal={onInputTerminal}
              onResizeTerminal={onResizeTerminal}
              terminalOutcomeSyncFailed={terminalOutcomeSyncFailedItemIds.has(item.id)}
              onRetryTerminalOutcome={onRetryTerminalOutcome}
              onStopSubagent={onStopSubagent}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

function AgentTranscriptPatchResultCard({
  items,
  copy,
  onLoadPatchChanges,
  onReviewAndCommit,
  source,
  uncommittedPaths,
  workspaceRoot,
  gitDiffTarget,
}: {
  items: AgentTranscriptProcessItem[]
  copy: CodeCopy
  onLoadPatchChanges?: (itemIds: string[]) => Promise<AgentTranscriptPatchChange[]>
  onReviewAndCommit?: () => void
  source: AgentTranscriptPaneProps['source']
  uncommittedPaths: ReadonlySet<string> | null
  workspaceRoot?: string
  gitDiffTarget: TranscriptGitDiffTarget
}) {
  const [reviewOpen, setReviewOpen] = useState(false)
  const [detailedChanges, setDetailedChanges] = useState<AgentTranscriptPatchChange[] | null>(null)
  const [detailError, setDetailError] = useState('')
  const reviewTriggerRef = useRef<HTMLButtonElement | null>(null)
  const reviewCloseRef = useRef<HTMLButtonElement | null>(null)
  const reviewDialogRef = useModalFocusScope<HTMLDivElement>({
    open: reviewOpen,
    initialFocusRef: reviewCloseRef,
    returnFocusRef: reviewTriggerRef,
    onEscape: () => setReviewOpen(false),
    dismissOnPointerOutside: true,
  })
  const embeddedDecisions = useMemo(() => Object.fromEntries(items.flatMap(item => (
    (item.changes || []).flatMap(change => {
      if (!change.decision) return []
      const displayPath = workspaceRelativeTranscriptPath(change.path, workspaceRoot) || change.path
      return [[displayPath, change.decision] as const]
    })
  ))), [items, workspaceRoot])
  const embeddedRows = patchRowsForItems(items, workspaceRoot)
  const detailedRows = detailedChanges ? patchRowsForChanges(detailedChanges, workspaceRoot) : []
  const detailedRowsByPath = new Map(detailedRows.map(row => [row.path, row]))
  const rows = detailedChanges
    ? [
        ...embeddedRows.map(row => detailedRowsByPath.get(row.path) || row),
        ...detailedRows.filter(row => !embeddedRows.some(embedded => embedded.path === row.path)),
      ]
    : embeddedRows
  const failed = items.some(item => item.status === 'failed')
  const totalAdded = rows.reduce((sum, row) => sum + Number(row.added.replace('+', '') || 0), 0)
  const totalRemoved = rows.reduce((sum, row) => sum + Number(row.removed.replace('-', '') || 0), 0)
  const summary = patchResultSummary(rows.length, failed)
  const hasUncommittedChanges = patchRowsHaveUncommittedChanges(rows, uncommittedPaths, workspaceRoot)
  const embeddedChanges = items.flatMap(item => item.changes || [])
  const hasCompleteEmbeddedDiff = embeddedRows.length > 0 && embeddedRows.every(row => (
    embeddedChanges.some(change => (
      (workspaceRelativeTranscriptPath(change.path, workspaceRoot) || change.path) === row.path
      && typeof change.diff === 'string'
    ))
  ))
  const detailedChangePaths = new Set((detailedChanges || []).map(change => change.path))
  const availableChanges = detailedChanges
    ? [
        ...detailedChanges,
        ...embeddedChanges.filter(change => !detailedChangePaths.has(
          workspaceRelativeTranscriptPath(change.path, workspaceRoot) || change.path,
        )),
      ]
    : embeddedChanges
  const reviewPaths = source === 'acp'
    ? rows.map(row => workspaceRelativeTranscriptPath(row.path, workspaceRoot))
      .filter(path => path && !path.startsWith('/') && !path.split('/').includes('..'))
    : []
  const handleReview = useCallback(() => {
    if (source === 'acp') {
      setReviewOpen(true)
      if (detailedChanges || hasCompleteEmbeddedDiff || !onLoadPatchChanges) return
      setDetailError('')
      void onLoadPatchChanges(items.map(item => item.id))
        .then(setDetailedChanges)
        .catch(error => setDetailError(error instanceof Error ? error.message : copy.agentTranscriptUnavailable))
      return
    }
    if (!workspaceRoot) return
    const params = new URLSearchParams({ root: workspaceRoot })
    window.open(appNavigationPath(`/review?${params.toString()}`), '_blank', 'noopener,noreferrer')
  }, [copy.agentTranscriptUnavailable, detailedChanges, hasCompleteEmbeddedDiff, items, onLoadPatchChanges, source, workspaceRoot])
  const handleGitDiff = useCallback(() => {
    if (!workspaceRoot || gitDiffTarget.kind === 'unavailable') return
    window.open(appNavigationPath(`/review?${transcriptGitDiffSearchParams(workspaceRoot, gitDiffTarget).toString()}`), '_blank', 'noopener,noreferrer')
  }, [gitDiffTarget, workspaceRoot])
  const summaryContent = (
    <>
      <DifferenceGlyph
        className="code-agent-transcript-result-icon"
        data-testid="code-agent-transcript-result-icon"
      />
      <span>{summary}</span>
      {totalAdded ? <span className="added">+{totalAdded}</span> : null}
      {totalRemoved ? <span className="removed">-{totalRemoved}</span> : null}
    </>
  )
  return (
    <section
      className={`code-agent-transcript-result-card ${failed ? 'failed' : ''}`}
      data-testid="code-agent-transcript-result-card"
    >
      <div className="code-agent-transcript-result-header">
        <div className="code-agent-transcript-result-summary" data-testid="code-agent-transcript-result-summary" aria-label={summary}>
          {summaryContent}
        </div>
        {workspaceRoot && rows.length > 0 ? (
          <div className="code-agent-transcript-result-actions">
            <button
              ref={reviewTriggerRef}
              type="button"
              className="code-agent-transcript-result-review"
              aria-label={`${copy.agentTranscriptReviewChanges}: ${reviewPaths.length} workspace ${reviewPaths.length === 1 ? 'file' : 'files'}`}
              onClick={handleReview}
            >
              {copy.agentTranscriptReviewChanges}
            </button>
            {gitDiffTarget.kind !== 'unavailable' ? (
              <button type="button" className="code-agent-transcript-result-review git-diff" onClick={handleGitDiff}>
                {gitDiffTarget.kind === 'last-commit'
                  ? copy.agentTranscriptGitDiffLastCommit
                  : copy.agentTranscriptGitDiff}
              </button>
            ) : null}
            {source === 'acp' && onReviewAndCommit && hasUncommittedChanges ? (
              <button
                type="button"
                className="code-agent-transcript-result-review agent-review-commit"
                data-testid="code-agent-transcript-review-and-commit"
                aria-label={copy.agentTranscriptReviewAndCommit}
                title={copy.agentTranscriptReviewAndCommit}
                onClick={onReviewAndCommit}
              >
                <span>{copy.agentTranscriptReviewAndCommit}</span>
                <SparkleGlyph
                  className="code-agent-transcript-review-and-commit-sparkle"
                  data-testid="code-agent-transcript-review-and-commit-sparkle"
                />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {source === 'acp' && reviewOpen ? createPortal(
        <div className="code-agent-transcript-change-review-overlay">
          <div ref={reviewDialogRef} className="code-agent-transcript-change-review-dialog" role="dialog" aria-modal="true" aria-label={copy.agentTranscriptReviewChanges}>
            <header>
              <span>{summary}</span>
              {totalAdded ? <span className="added">+{totalAdded}</span> : null}
              {totalRemoved ? <span className="removed">-{totalRemoved}</span> : null}
              <button ref={reviewCloseRef} type="button" aria-label={copy.close} title={copy.close} onClick={() => setReviewOpen(false)}><CloseGlyph /></button>
            </header>
            <div className="code-agent-transcript-change-review-body" data-testid="code-agent-transcript-result-details">
              {!hasCompleteEmbeddedDiff && !detailedChanges && !detailError ? (
                <div className="code-agent-transcript-result-loading">{copy.agentTranscriptLoadingChanges}</div>
              ) : null}
              {detailError ? (
                <div className="code-agent-transcript-result-error" role="alert">
                  <span>{copy.agentTranscriptChangesUnavailable}</span>
                  <details>
                    <summary>{copy.agentTranscriptTechnicalDetails}</summary>
                    <code>{detailError}</code>
                  </details>
                </div>
              ) : null}
              {detailedChanges || hasCompleteEmbeddedDiff ? rows.map(row => {
              const path = patchRowDisplayPath(row, workspaceRoot)
              const changes = availableChanges.filter(change => (
                (workspaceRelativeTranscriptPath(change.path, workspaceRoot) || change.path) === path
              ))
              const decision = embeddedDecisions[path]
              return (
                <section className="code-agent-transcript-change-review-file" key={`${items[0]?.id || 'patch'}:${path}`}>
                  <header title={path}>
                    <span className="code-agent-transcript-result-file-path">{path}</span>
                    <span className="code-agent-transcript-result-file-stats">
                      {row.added ? <span className="added">{row.added}</span> : null}
                      {row.removed ? <span className="removed">{row.removed}</span> : null}
                    </span>
                  </header>
                  {changes.map((change, changeIndex) => change.diff ? (
                    <pre className="code-agent-transcript-result-diff" key={`${path}:${changeIndex}`}>
                      {change.diff.split('\n').map((line, lineIndex) => (
                        <span className={patchDiffLineClass(line)} key={`${lineIndex}:${line}`}>{line}{'\n'}</span>
                      ))}
                    </pre>
                  ) : null)}
                  {decision ? (
                    <div className="code-agent-transcript-result-decision" data-testid="code-acp-patch-decision">
                      <span>{decision === 'reverted' ? copy.agentTranscriptChangeReverted : copy.agentTranscriptChangeKept}</span>
                    </div>
                  ) : null}
                </section>
              )
              }) : null}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  )
}

function ScheduledCountdownSummary({
  count,
  wakeAt,
  enabled,
  copy,
}: {
  count: number
  wakeAt: number | null
  enabled: boolean
  copy: CodeCopy
}) {
  const now = useScheduledCountdownNow(wakeAt, enabled)
  return <>{formatScheduledWakeSummary(count, wakeAt, now, copy)}</>
}

function ScheduledTaskTiming({
  wakeAt,
  cronExpression,
  enabled,
  copy,
}: {
  wakeAt?: number
  cronExpression?: string
  enabled: boolean
  copy: CodeCopy
}) {
  const now = useScheduledCountdownNow(wakeAt, enabled)
  const text = formatScheduledWakeCountdown(wakeAt, now, copy) || cronExpression || ''
  return text ? <span>{text}</span> : null
}

function AgentTranscriptTurnView({
  turn,
  peerContinued = false,
  peerHasNext = false,
  turnFocusRunway = false,
  copy,
  onOpenFile,
  onOpenUrlInFarming,
  workspaceRoot,
  clockActive,
  processOpen,
  groupProcessActions,
  source,
  onToggleProcess,
  onLoadProcessItemDetail,
  onLoadPatchChanges,
  onReviewAndCommit,
  gitDiffTarget,
  uncommittedPaths,
  onStopTerminal,
  onInputTerminal,
  onResizeTerminal,
  onStopSubagent,
  subagentStates,
  openCollaborationActivityIds,
  setOpenCollaborationActivityIds,
  onFork,
  onShare,
  checkpoint,
  onOpenCheckpoint,
  showLiveActivity,
  syncingLiveTurn,
  backgroundCommands,
  awaitedTasks,
  onInterruptTurn,
  detachedCommands,
  detachedTasks,
  scheduledTasks,
  scheduledTaskCount,
  nextWakeAt,
  stoppingBackgroundTask = '',
  onStopBackgroundTask,
}: {
  turn: AgentTranscriptTurn
  peerContinued?: boolean
  peerHasNext?: boolean
  turnFocusRunway?: boolean
  copy: CodeCopy
  onOpenFile?: (filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onOpenUrlInFarming?: (url: string) => void
  workspaceRoot?: string
  clockActive: boolean
  processOpen: boolean
  groupProcessActions: boolean
  source: AgentTranscriptPaneProps['source']
  onToggleProcess: (turnId: string) => void
  onLoadProcessItemDetail?: (itemId: string) => Promise<AgentTranscriptProcessPresentation>
  onLoadPatchChanges?: (itemIds: string[]) => Promise<AgentTranscriptPatchChange[]>
  onReviewAndCommit?: () => void
  gitDiffTarget: TranscriptGitDiffTarget
  uncommittedPaths: ReadonlySet<string> | null
  onStopTerminal?: (terminalId: string) => Promise<void>
  onInputTerminal?: (terminalId: string, input: string) => Promise<void>
  onResizeTerminal?: (terminalId: string, cols: number, rows: number) => Promise<void>
  onStopSubagent?: (sessionId: string) => Promise<void>
  subagentStates: AgentTranscriptSubagentState[]
  openCollaborationActivityIds: Set<string>
  setOpenCollaborationActivityIds: Dispatch<SetStateAction<Set<string>>>
  onFork?: () => Promise<void> | void
  onShare?: (turnId: string, anchor: ShareNoticeAnchor) => Promise<void> | void
  checkpoint?: TurnCheckpointItem
  onOpenCheckpoint?: (checkpointId: string) => void
  showLiveActivity: boolean
  syncingLiveTurn?: boolean
  backgroundCommands?: number
  awaitedTasks?: AgentTranscript['awaitedTasks']
  onInterruptTurn?: () => void
  detachedCommands?: number
  detachedTasks?: AgentTranscript['detachedTasks']
  scheduledTasks?: AgentTranscript['scheduledTasks']
  scheduledTaskCount?: number
  nextWakeAt?: number | null
  stoppingBackgroundTask?: string
  onStopBackgroundTask?: (id: string) => Promise<void>
}) {
  recordPerformanceTestRender(turn.status === 'inProgress'
    ? 'liveTranscriptTurn'
    : 'completedTranscriptTurn')
  const turnRef = useRef<HTMLElement | null>(null)
  const liveActivityTextRef = useRef<HTMLSpanElement | null>(null)
  const [loadedProcessDetails, setLoadedProcessDetails] = useState<Record<string, AgentTranscriptProcessPresentation>>({})
  const loadingProcessDetailsRef = useRef<Set<string>>(new Set())
  const resolvedProcessItems = useMemo(() => turn.processItems.map(item => (
    Object.prototype.hasOwnProperty.call(loadedProcessDetails, item.id)
      ? {
          ...item,
          detail: loadedProcessDetails[item.id]?.detail || '',
          terminals: loadedProcessDetails[item.id]?.terminals,
          subagentTranscript: loadedProcessDetails[item.id]?.subagentTranscript,
          detailTruncated: false,
        }
      : item
  )), [loadedProcessDetails, turn.processItems])
  const userSteerItems = useMemo(
    () => resolvedProcessItems.filter(isUserSteerProcessItem),
    [resolvedProcessItems],
  )
  const hasAnyProcess = resolvedProcessItems.length > 0
  const patchResults = resolvedProcessItems.filter(isPatchResultItem)
  const userImages = turn.userImages || []
  const userAudios = turn.userAudios || []
  const userFiles = turn.userFiles || []
  const resultImages = turn.resultImages || []
  const resultAudios = turn.resultAudios || []
  const resultFiles = turn.resultFiles || []
  const [copiedItemId, setCopiedItemId] = useState('')
  const [answerCopied, setAnswerCopied] = useState(false)
  const answerContentRef = useRef<HTMLDivElement>(null)
  const [forking, setForking] = useState(false)
  const forkingRef = useRef(false)
  const [openProcessItemIds, setOpenProcessItemIds] = useState<Set<string>>(() => new Set())
  const [processGroupOverrides, setProcessGroupOverrides] = useState<Map<string, boolean>>(() => new Map())
  const [openMessageIds, setOpenMessageIds] = useState<Set<string>>(() => new Set())
  const toggleMessage = (id: string) => setOpenMessageIds(current => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const [terminalOutcomeSyncFailedItemIds, setTerminalOutcomeSyncFailedItemIds] = useState<Set<string>>(() => new Set())
  const observedRunningTerminalItemIdsRef = useRef(new Set<string>())
  const refreshedTerminalOutcomeItemIdsRef = useRef(new Set<string>())
  const syncingTerminalOutcomeItemIdsRef = useRef(new Set<string>())
  const activityTurn = resolvedProcessItems === turn.processItems
    ? turn
    : { ...turn, processItems: resolvedProcessItems }
  const liveToolActivity = source === 'acp' ? acpLiveTool(activityTurn, copy) : null
  const scheduledTaskList = scheduledTasks || []
  const effectiveScheduledCount = Math.max(scheduledTaskList.length, Number(scheduledTaskCount || 0))
  const progressClock = useSharedNow(clockActive
    && turn.status === 'inProgress'
    && Boolean(turn.startedAt || liveToolActivity?.lastActivityAt))
  const collaborationEvents = useMemo(
    () => acpCollaborationEvents(resolvedProcessItems),
    [resolvedProcessItems],
  )
  const outgoingSummary = useMemo(() => acpOutgoingSummary(collaborationEvents), [collaborationEvents])
  const collaborationProcessItemIds = useMemo(() => new Set(
    collaborationEvents.map(event => event.processItemId),
  ), [collaborationEvents])
  const mainProcessItems = useMemo(
    () => resolvedProcessItems.filter(item => (
      !collaborationProcessItemIds.has(item.id) && item.type !== 'peer-receipt'
    )),
    [collaborationProcessItemIds, resolvedProcessItems],
  )
  const mainProcessTurn = useMemo(
    () => ({ ...turn, processItems: mainProcessItems }),
    [mainProcessItems, turn],
  )
  const receipts = resolvedProcessItems.filter(item => item.type === 'peer-receipt')
  const errors = resolvedProcessItems.filter(item => item.type === 'error')
  const processEntries = useMemo(() => {
    // Turn failures stay visible outside activity disclosure, exactly once.
    const items = mainProcessItems.filter(item => item.type !== 'error')
    return groupProcessActions
      ? processEntriesForTurn(items, source)
      : items.map(item => ({ kind: 'item' as const, item }))
  }, [groupProcessActions, mainProcessItems, source])
  const hasFinalAnswer = Boolean(
    turn.finalMessage.trim() || resultImages.length || resultAudios.length || resultFiles.length,
  )
  const settledResult = source === 'acp' && turn.status === 'completed' && hasFinalAnswer
  const { requests: pendingQuestions } = useContext(AcpQuestionContext)
  const pendingQuestionIds = useMemo(() => new Set(pendingQuestions.map(request => request.requestId)), [pendingQuestions])
  const compactProcess = useMemo(
    () => compactProcessEntries(processEntries, turn.status, source, hasFinalAnswer, pendingQuestionIds),
    [hasFinalAnswer, pendingQuestionIds, processEntries, source, turn.status],
  )
  const expandedProcessEntries = useMemo(() => {
    const entries: Array<ProcessEntry | { kind: 'collaboration'; id: string; items: AgentTranscriptProcessItem[] } | { kind: 'receipts'; id: string; items: AgentTranscriptProcessItem[] }> = []
    let items: AgentTranscriptProcessItem[] = []
    let kind: 'process' | 'collaboration' | 'receipts' = 'process'
    const flush = () => {
      if (!items.length) return
      if (kind !== 'process') entries.push({ kind, id: items[0]!.id, items })
      else entries.push(...(groupProcessActions ? processEntriesForTurn(items, source) : items.map(item => ({ kind: 'item' as const, item }))))
      items = []
    }
    for (const item of resolvedProcessItems) {
      if (item.type === 'error') continue
      const nextKind = item.type === 'peer-receipt' ? 'receipts'
        : source === 'acp' && collaborationProcessItemIds.has(item.id) ? 'collaboration' : 'process'
      if (nextKind !== kind) flush()
      kind = nextKind
      items.push(item)
    }
    flush()
    return entries
  }, [collaborationProcessItemIds, groupProcessActions, resolvedProcessItems, source])
  const incomingMessageCount = receipts.length + resolvedProcessItems.filter(item => item.peerMessage).length
  const messageCount = outgoingSummary.count + incomingMessageCount
  const hasDisclosure = expandedProcessEntries.length > 0
  const runningCompaction = turn.status === 'inProgress'
    ? [...mainProcessItems]
      .reverse()
      .find(item => item.type === 'compaction' && isProcessItemRunning(item))
    : undefined
  const compactViewport = isCompactViewport()
  // The revision fetch policy already coalesces rapid ACP updates. Render every
  // authoritative snapshot that crosses that boundary so live text cannot sit
  // hidden until the Turn completes.
  const answerMessage = useMemo(() => stripRawMemoryCitation(turn.finalMessage), [turn.finalMessage])
  const shouldShowWaiting = turn.status === 'inProgress'
    && !answerMessage
    && compactProcess.items.length === 0
    && collaborationEvents.length === 0
    && (
    Boolean(turn.userMessage) || userImages.length > 0 || userAudios.length > 0 || userFiles.length > 0
      || userSteerItems.length > 0 || hasAnyProcess
    )
  const progressDuration = turn.status === 'inProgress'
    ? elapsedDurationLabel(turn.startedAt, progressClock, copy)
    : ''
  const workingLabel = source === 'acp' ? acpActivityLabel(activityTurn, copy) : copy.agentTranscriptWorking
  const processSummaryWorkingLabel = compactProcess.items.length > 0
    ? copy.agentTranscriptProcess
    : workingLabel
  const planLabel = source === 'acp' ? acpPlanLabel(activityTurn, copy) : ''
  const thoughtLabel = source === 'acp' ? acpThoughtActivityLabel(activityTurn.processItems) : ''
  const processSummaryLabel = runningCompaction
    ? copy.agentTranscriptCompactingContext
    : turn.status === 'inProgress' && progressDuration
      ? (turn.autonomous
        ? copy.agentTranscriptBackgroundWorkingFor(progressDuration)
        : copy.agentTranscriptWorkingFor(progressDuration))
      : turnProcessLabel(mainProcessTurn, copy, processSummaryWorkingLabel, planLabel)
  const recentActivity = source === 'acp' && !liveToolActivity?.label && !planLabel && !thoughtLabel
    ? acpRecentToolActivity(mainProcessItems) : null
  const recentOperation = recentActivity && farmingActivity(recentActivity.title)
  const hasSpecificActivity = Boolean(liveToolActivity?.label || planLabel || thoughtLabel || recentActivity)
  const liveActivityLabel = liveToolActivity?.label || planLabel || thoughtLabel
    || (recentOperation ? copy.agentTranscriptWorking : recentActivity ? copy.agentTranscriptLastActivity(recentActivity.title)
      : turn.autonomous ? copy.agentTranscriptBackgroundWorking : workingLabel)
  const liveAutonomousDuration = !hasSpecificActivity && turn.autonomous && progressDuration ? progressDuration : ''
  const liveActivityRecency = turn.status === 'inProgress'
    ? activityRecencyLabel(liveToolActivity?.lastActivityAt || recentActivity?.lastActivityAt, copy, progressClock)
    : ''
  const waitingCount = backgroundCommands ?? (awaitedTasks?.length || undefined)
  const foregroundActivity = waitingCount !== undefined ? copy.backgroundCommandActivity(waitingCount)
    : liveActivityRecency ? `${liveActivityLabel} · ${liveActivityRecency}` : liveActivityLabel
  const detailEarliestWakeAt = scheduledTaskList.reduce<number | null>((best, task) => (
    typeof task.wakeAt === 'number' && Number.isFinite(task.wakeAt)
      ? (best === null ? task.wakeAt : Math.min(best, task.wakeAt))
      : best
  ), null)
  const effectiveNextWakeAt = typeof nextWakeAt === 'number' && Number.isFinite(nextWakeAt) && nextWakeAt > 0
    ? nextWakeAt
    : detailEarliestWakeAt
  const independentActivity = detachedCommands ? copy.detachedCommandActivity(detachedCommands) : ''
  const syncingActivity = syncingLiveTurn && !showLiveActivity ? copy.agentTranscriptSyncingLive : ''
  const staticActivityParts = [
    showLiveActivity && foregroundActivity,
    syncingActivity,
    independentActivity,
  ].filter(Boolean) as string[]
  const staticActivityText = staticActivityParts.join(' · ')
  const liveActivityKind: AcpActivityKind | 'scheduled' = !showLiveActivity && !syncingLiveTurn && effectiveScheduledCount > 0 && !detachedCommands
    ? 'scheduled'
    : liveToolActivity?.kind
      || (planLabel ? 'plan' : thoughtLabel ? 'thinking' : acpActivityKind(activityTurn.processItems))
  useLayoutEffect(() => {
    const element = liveActivityTextRef.current
    if (!showLiveActivity || liveActivityKind === 'processing' || !element) return undefined
    const syncDuration = () => {
      const width = element.getBoundingClientRect().width
      const bandWidth = Number.parseFloat(getComputedStyle(element).getPropertyValue('--code-agent-transcript-live-activity-sweep-band-width'))
      if (!(width > 0) || !(bandWidth > 0)) return
      const durationSeconds = (width + bandWidth * 2) / LIVE_ACTIVITY_SWEEP_SPEED_PX_PER_SECOND
      element.style.setProperty('--code-agent-transcript-live-activity-sweep-duration', `${durationSeconds.toFixed(3)}s`)
    }
    syncDuration()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(syncDuration)
    observer.observe(element)
    return () => observer.disconnect()
  }, [liveActivityKind, liveAutonomousDuration, showLiveActivity, staticActivityText])
  const loadFullProcessDetail = useCallback(async (item: AgentTranscriptProcessItem, force = false) => {
    if ((!item.detailTruncated && !item.terminalIds?.length && !item.subagentSessionId) || !onLoadProcessItemDetail) {
      return { detail: item.detail || '', terminals: item.terminals, subagentTranscript: item.subagentTranscript }
    }
    if (!force && Object.prototype.hasOwnProperty.call(loadedProcessDetails, item.id)) {
      return loadedProcessDetails[item.id] || { detail: item.detail || '' }
    }
    if (loadingProcessDetailsRef.current.has(item.id)) return { detail: item.detail || '' }
    loadingProcessDetailsRef.current.add(item.id)
    try {
      const presentation = await onLoadProcessItemDetail(item.id)
      setLoadedProcessDetails(current => ({ ...current, [item.id]: presentation }))
      return presentation
    } finally {
      loadingProcessDetailsRef.current.delete(item.id)
    }
  }, [loadedProcessDetails, onLoadProcessItemDetail])
  const refreshTerminalOutcome = useCallback((item: AgentTranscriptProcessItem) => {
    if (syncingTerminalOutcomeItemIdsRef.current.has(item.id)) return
    syncingTerminalOutcomeItemIdsRef.current.add(item.id)
    refreshedTerminalOutcomeItemIdsRef.current.add(item.id)
    setTerminalOutcomeSyncFailedItemIds(current => {
      if (!current.has(item.id)) return current
      const next = new Set(current)
      next.delete(item.id)
      return next
    })
    const finishFailure = () => {
      syncingTerminalOutcomeItemIdsRef.current.delete(item.id)
      setTerminalOutcomeSyncFailedItemIds(current => new Set([...current, item.id]))
    }
    const refresh = (attempt: number) => {
      void loadFullProcessDetail(item, true).then(presentation => {
        const terminalOutcomeReady = presentation.terminals?.some(terminal => (
          Boolean(terminal.terminal?.exitStatus) || terminal.terminal?.released
        ))
        if (!terminalOutcomeReady) {
          if (attempt < 2) {
            window.setTimeout(() => refresh(attempt + 1), 500 * (attempt + 1))
            return
          }
          finishFailure()
          return
        }
        syncingTerminalOutcomeItemIdsRef.current.delete(item.id)
        observedRunningTerminalItemIdsRef.current.delete(item.id)
      }).catch(() => {
        if (attempt < 2) {
          window.setTimeout(() => refresh(attempt + 1), 500 * (attempt + 1))
          return
        }
        finishFailure()
      })
    }
    refresh(0)
  }, [loadFullProcessDetail])
  useEffect(() => {
    resolvedProcessItems
      .filter(item => item.terminalIds?.length && isProcessItemRunning(item))
      .forEach(item => observedRunningTerminalItemIdsRef.current.add(item.id))
    const completedTerminalItems = resolvedProcessItems.filter(item => (
      item.terminalIds?.length
      && !isProcessItemRunning(item)
      && observedRunningTerminalItemIdsRef.current.has(item.id)
      && !refreshedTerminalOutcomeItemIdsRef.current.has(item.id)
    ))
    completedTerminalItems.forEach(refreshTerminalOutcome)
  }, [refreshTerminalOutcome, resolvedProcessItems])
  useEffect(() => {
    const liveTerminalItems = resolvedProcessItems.filter(item => (
      item.terminalIds?.length
      && isProcessItemRunning(item)
      && openProcessItemIds.has(item.id)
    ))
    if (liveTerminalItems.length === 0) return undefined
    const refresh = () => liveTerminalItems.forEach(item => {
      void loadFullProcessDetail(item, true).catch(() => {})
    })
    refresh()
    const timer = window.setInterval(refresh, 1_000)
    return () => window.clearInterval(timer)
  }, [loadFullProcessDetail, openProcessItemIds, resolvedProcessItems])
  const handleCopyItem = useCallback((item: AgentTranscriptProcessItem) => {
    void loadFullProcessDetail(item).then(presentation => {
      const text = [
        item.title,
        presentation.detail,
        transcriptLocationsCopyText(item.locations),
      ].filter(Boolean).join('\n\n')
      if (!text) return
      return writeClipboardText(text)
    }).then(copied => {
      if (!copied) return
      setCopiedItemId(item.id)
      window.setTimeout(() => setCopiedItemId(current => (current === item.id ? '' : current)), 1200)
    }).catch(() => {})
  }, [loadFullProcessDetail])
  const handleCopyAnswer = useCallback(() => {
    const text = answerMessage.trim()
    if (!text) return
    const content = answerContentRef.current
    const html = content && transcriptClipboardHtml(content)
    const write = html ? writeClipboardRichText(text, html) : writeClipboardText(text)
    void write.then(copied => {
      if (!copied) return
      setAnswerCopied(true)
      window.setTimeout(() => setAnswerCopied(false), 1200)
    })
  }, [answerMessage])
  const handleFork = useCallback(async () => {
    if (!onFork || forkingRef.current) return
    forkingRef.current = true
    setForking(true)
    try {
      await onFork()
    } finally {
      forkingRef.current = false
      setForking(false)
    }
  }, [onFork])
  const handleShare = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
    void onShare?.(turn.id, shareNoticeAnchor(event))
  }, [onShare, turn.id])
  const toggleProcessOpen = useCallback(() => {
    onToggleProcess(turn.id)
  }, [onToggleProcess, turn.id])
  const handleSetGroupOpen = (groupId: string, open: boolean) => {
    setProcessGroupOverrides(current => new Map(current).set(groupId, open))
  }
  const handleToggleProcessItem = useCallback((itemId: string) => {
    const opening = !openProcessItemIds.has(itemId)
    if (opening) {
      const item = resolvedProcessItems.find(candidate => candidate.id === itemId)
      if (item?.detailTruncated || item?.terminalIds?.length || item?.subagentSessionId) {
        void loadFullProcessDetail(item).catch(() => {})
      }
    }
    setOpenProcessItemIds(current => {
      const next = new Set(current)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }, [loadFullProcessDetail, openProcessItemIds, resolvedProcessItems])
  const handleStopTerminal = useCallback(async (itemId: string, terminalId: string) => {
    if (!onStopTerminal) return
    await onStopTerminal(terminalId)
    const item = resolvedProcessItems.find(candidate => candidate.id === itemId)
    if (item) await loadFullProcessDetail(item, true)
  }, [loadFullProcessDetail, onStopTerminal, resolvedProcessItems])
  const handleInputTerminal = useCallback(async (itemId: string, terminalId: string, input: string) => {
    if (!onInputTerminal) return
    await onInputTerminal(terminalId, input)
    const item = resolvedProcessItems.find(candidate => candidate.id === itemId)
    if (item) await loadFullProcessDetail(item, true)
  }, [loadFullProcessDetail, onInputTerminal, resolvedProcessItems])
  const handleResizeTerminal = useCallback(async (_itemId: string, terminalId: string, cols: number, rows: number) => {
    if (!onResizeTerminal) return
    await onResizeTerminal(terminalId, cols, rows)
  }, [onResizeTerminal])
  const handleRetryTerminalOutcome = useCallback((itemId: string) => {
    const item = resolvedProcessItems.find(candidate => candidate.id === itemId)
    if (item) refreshTerminalOutcome(item)
  }, [refreshTerminalOutcome, resolvedProcessItems])
  const onOpenUrlInFarmingRef = useRef(onOpenUrlInFarming)
  onOpenUrlInFarmingRef.current = onOpenUrlInFarming
  // Keep the process compact while the agent works. The short activity label
  // carries the live state; full reasoning and tool details remain opt-in.
  const effectiveProcessOpen = processOpen
  // Reconnecting temporarily changes access. Read it inside the Markdown
  // renderers so a permission change does not replace every player and image.
  const fileLinksEnabled = Boolean(onOpenFile)
  const markdownComponents = useMemo<Components>(() => ({
    table: TranscriptMarkdownTable,
    p: ({ node, children }) => <TranscriptParagraphImages as="p" node={node}>{children}</TranscriptParagraphImages>,
    li: ({ node, children, ...props }) => node?.data?.transcriptGallery
      ? <TranscriptParagraphImages as="li" node={node}>{children}</TranscriptParagraphImages>
      : <li {...props}>{children}</li>,
    img: function TranscriptEmbeddedMedia({ src, alt, node }) {
      const { agentId, workspaceRootId, workspaceRootSubpath, allowGlobalExternal, mediaActive } = useContext(TranscriptFileOpenContext)
      const fileOwnerId = workspaceRootId || agentId
      const source = typeof src === 'string' ? src : ''
      const media = transcriptMediaSource(source)
      if (media) {
        const local = media.remote ? undefined : transcriptLocalMedia(source, workspaceRoot, fileOwnerId, allowGlobalExternal, workspaceRootSubpath)
        const label = (alt || '').trim() || fileReferenceDisplayText(source) || (media.kind === 'audio' ? 'Audio' : 'Video')
        return <MediaPlayer kind={media.kind} src={media.remote ? source : local?.src || ''} filePath={local?.filePath}
          label={label} copy={copy} active={mediaActive !== false}
          testId={`code-agent-transcript-${media.kind}`} />
      }
      if (node?.data?.transcriptImage) return <TranscriptImageReference reference={node.data.transcriptImage} />
      const url = transcriptLocalImageUrl(source, workspaceRoot, fileOwnerId, allowGlobalExternal, workspaceRootSubpath) || source
      return <AgentTranscriptMarkdownImage url={url} label={alt || 'Image'} />
    },
    a: function TranscriptEmbeddedLink({ href, children, onClick, node, ...props }) {
      const { agentId, workspaceRootId, workspaceRootSubpath, allowGlobalExternal } = useContext(TranscriptFileOpenContext)
      const fileOwnerId = workspaceRootId || agentId
      if (node?.data?.transcriptImage) return <TranscriptImageReference reference={node.data.transcriptImage} />
      const id = node?.properties['data-agent-reference']
      if (typeof id === 'string') return <TranscriptAgentLink sessionId={id}>{children}</TranscriptAgentLink>
      const target = href ? transcriptFileTargetFromHref(href, workspaceRoot) : null
      const imageUrl = href ? transcriptLocalImageUrl(href, workspaceRoot, fileOwnerId, allowGlobalExternal, workspaceRootSubpath) : ''
      const external = href ? isExternalTranscriptHref(href) : false
      const normalizedHref = href ? normalizeTranscriptHref(href) : href
      const browserUrl = external && normalizedHref && /^https?:/i.test(normalizedHref)
        ? normalizedHref
        : ''
      if (target && imageUrl) {
        const label = markdownTextContent(children).trim() || fileReferenceDisplayText(target.filePath)
        return <AgentTranscriptMarkdownImage url={imageUrl} label={label} />
      }
      if (target) return <TranscriptFileLink {...target} fallback={children}>
        <TranscriptFileLinkLabel filePath={target.filePath} lineNumber={target.target?.lineNumber}>{children}</TranscriptFileLinkLabel>
      </TranscriptFileLink>
      if (!href) return <>{children}</>
      return (
        <a
          {...props}
          className={props.className}
          href={normalizedHref}
          target={external ? '_blank' : undefined}
          rel={external ? 'noreferrer' : undefined}
          onPointerDown={event => event.stopPropagation()}
          onMouseDown={event => event.stopPropagation()}
          onClick={onClick}
          onContextMenu={event => {
            if (!browserUrl) return
            showUrlOpenMenu({
              event: event.nativeEvent,
              url: browserUrl,
              onOpenInFarming: onOpenUrlInFarmingRef.current
                ? () => onOpenUrlInFarmingRef.current?.(browserUrl)
                : undefined,
            })
          }}
        >
          {children}
        </a>
      )
    },
    code: ({ className, children, ...props }) => {
      const source = markdownTextContent(children)
      const looksLikeBlock = Boolean(className) || source.includes('\n')
      const target = !looksLikeBlock && hasQualifiedTranscriptFileReference(source)
        ? inferredTranscriptFileTarget(source, workspaceRoot)
        : null
      if (!target || !fileLinksEnabled) {
        return <code className={className} {...props}>{children}</code>
      }
      return (
        <TranscriptFileLink {...target} inferred fallback={<code className={className} {...props}>{children}</code>} />
      )
    },
    pre: ({ children, ...props }) => {
      const mermaidSource = mermaidCodeBlockSource(children)
      if (mermaidSource !== null) {
        return (
          <LocalErrorBoundary
            label="transcript Mermaid"
            resetKey={mermaidSource}
            fallback={(error, retry) => (
              <figure className="code-markdown-mermaid error" aria-label={copy.mermaidDiagram}>
                <figcaption className="code-markdown-mermaid-error-title">{copy.mermaidRenderFailed}</figcaption>
                <TranscriptLocalErrorFallback
                  copy={copy}
                  message={isModuleLoadError(error) ? copy.mermaidLoadFailed : copy.mermaidRenderFailed}
                  retryLabel={isModuleLoadError(error) ? copy.reloadPage : copy.retry}
                  onRetry={isModuleLoadError(error) ? () => window.location.reload() : retry}
                  testId="code-agent-transcript-mermaid-render-error"
                />
                <pre className="code-markdown-mermaid-fallback">
                  <code className="language-mermaid">{mermaidSource}</code>
                </pre>
              </figure>
            )}
          >
            <LocalRenderFault surface="transcript-mermaid" identity={turn.id}>
              <Suspense fallback={<div className="code-markdown-mermaid-loading">{copy.mermaidRendering}</div>}>
                <TranscriptMermaidBlock source={mermaidSource} copy={copy} pending={codeBlockPending(children)} />
              </Suspense>
            </LocalRenderFault>
          </LocalErrorBoundary>
        )
      }
      return <MarkdownCodeBlock {...props} copy={copy} streaming={codeBlockPending(children) === 'streaming'}>{children}</MarkdownCodeBlock>
    },
  }), [copy, fileLinksEnabled, turn.id, workspaceRoot])

  const renderProcessItem = (item: AgentTranscriptProcessItem) => (
    <SafeAgentTranscriptProcessItemView key={item.id} item={item} copy={copy}
      copied={copiedItemId === item.id} detailOpen={openProcessItemIds.has(item.id)}
      onToggle={handleToggleProcessItem} onCopy={handleCopyItem}
      onStopTerminal={handleStopTerminal} onInputTerminal={handleInputTerminal} onResizeTerminal={handleResizeTerminal}
      terminalOutcomeSyncFailed={terminalOutcomeSyncFailedItemIds.has(item.id)} onRetryTerminalOutcome={handleRetryTerminalOutcome}
      onStopSubagent={onStopSubagent} />
  )
  const inputMessage = (
    <AgentTranscriptIncomingMessage copy={copy} turn={turn} continued={peerContinued} hasNext={peerHasNext}>
      <div className="code-agent-transcript-user" data-process-item-id={`${turn.id}-user`}>
        {turn.userSource?.bodyUnavailable ? <div className="code-agent-transcript-message-unavailable">{copy.agentTranscriptPeerBodyUnavailable}</div> : null}
        {turn.userMessage ? <div><AgentTranscriptUserMessage turn={turn} copy={copy} /></div> : null}
        <AgentTranscriptUserImages images={userImages} />
        <AgentTranscriptAudios copy={copy} audios={userAudios} />
        <AgentTranscriptUserFiles files={userFiles} copy={copy} />
        {!turn.userSource ? <AgentTranscriptMessageTime timestamp={turn.startedAt} kind="user" /> : null}
      </div>
    </AgentTranscriptIncomingMessage>
  )

  return (
    <article ref={turnRef} className={`code-agent-transcript-turn ${turn.status === 'inProgress' ? 'running' : ''} ${peerHasNext ? 'peer-group-open' : ''} ${turnFocusRunway ? 'turn-focus-runway' : ''}`} data-turn-id={turn.id}>
      {turn.handoffContext ? <div className="code-agent-transcript-context-origin" role="note">
        <AgentTranscriptUserMessage turn={turn} copy={copy} />
      </div> : turn.userSource || turn.userMessage || userImages.length > 0 || userAudios.length > 0 || userFiles.length > 0 ? (
        inputMessage
      ) : null}

      {!settledResult && !effectiveProcessOpen ? <AgentTranscriptPeerReceipts items={receipts} copy={copy} /> : null}
      {turn.autonomous && !hasDisclosure && turn.status !== 'inProgress' ? (
        <div
          className="code-agent-transcript-autonomous-heading"
          data-testid="code-agent-transcript-autonomous-heading"
        >
          {turnProcessLabel(mainProcessTurn, copy, processSummaryWorkingLabel, planLabel)}
        </div>
      ) : null}
      {hasDisclosure || (source === 'acp' && turn.status === 'missingFinalReply') ? (
        <div className={`code-agent-transcript-process ${effectiveProcessOpen ? 'expanded' : ''}`}>
          {hasDisclosure ? (
            <>
              <button
            type="button"
            className={`code-agent-transcript-process-summary ${messageCount || userSteerItems.length ? 'has-outgoing' : ''}`}
            data-testid="code-agent-transcript-process-summary"
            aria-expanded={effectiveProcessOpen}
            title={[liveToolActivity?.label || turnProcessTitle(mainProcessTurn, copy), ...outgoingSummary.states.map(state =>
              `${state.action === 'recorded' ? copy.agentTranscriptCollaborationUnknown : collaborationActionLabel(state.action, copy)} · ${state.count}`,
            )].join(' · ')}
            onPointerDown={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, toggleProcessOpen)
            }}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              if (event.repeat) return
              toggleTranscriptDisclosureWithStableAnchor(event.currentTarget, toggleProcessOpen)
            }}
              >
                <span className="code-agent-transcript-process-summary-content">
                  <span className="code-agent-transcript-process-summary-heading">
                    <span className="code-agent-transcript-process-summary-label">{processSummaryLabel}</span>
                    {userSteerItems.length > 0 ? <span className="code-agent-transcript-outgoing-count">{copy.agentTranscriptSteerCount(userSteerItems.length)}</span> : null}
                    {messageCount > 0 ? <span className="code-agent-transcript-outgoing-count">{copy.agentTranscriptCollaborationMessageCount(messageCount)}</span> : null}
                    {settledResult ? outgoingSummary.states.map(state => <span key={state.action}
                      className="code-agent-transcript-outgoing-count" role="status">
                      {state.action === 'recorded' ? copy.agentTranscriptCollaborationUnknown : collaborationActionLabel(state.action, copy)} · {state.count}
                    </span>) : null}
                  </span>
                </span>
                <ChevronRightGlyph className="code-agent-transcript-chevron" />
              </button>
          {!effectiveProcessOpen && compactProcess.entries.length > 0 ? (
            <div
              className="code-agent-transcript-process-list code-agent-transcript-process-compact-list"
              data-testid="code-agent-transcript-process-compact-list"
            >
              {compactProcess.entries.map(entry => {
                if (entry.kind === 'group') {
                  return (
                    <AgentTranscriptProcessGroupView
                      key={entry.id}
                      groupId={entry.id}
                      items={entry.items}
                      summaryLabel={source === 'acp' ? acpActionGroupLabel(entry.items, copy) : undefined}
                      copy={copy}
                      copiedItemId={copiedItemId}
                      groupOpen={processGroupOverrides.get(entry.id)}
                      openProcessItemIds={openProcessItemIds}
                      onSetGroupOpen={handleSetGroupOpen}
                      onToggleItem={handleToggleProcessItem}
                      onCopy={handleCopyItem}
                      onStopTerminal={handleStopTerminal}
                      onInputTerminal={handleInputTerminal}
                      onResizeTerminal={handleResizeTerminal}
                      terminalOutcomeSyncFailedItemIds={terminalOutcomeSyncFailedItemIds}
                      onRetryTerminalOutcome={handleRetryTerminalOutcome}
                      onStopSubagent={onStopSubagent}
                    />
                  )
                }
                const item = entry.item
                return item.question ? <AcpTranscriptQuestion key={item.id} question={item.question} copy={copy} /> : source === 'acp' && (isAcpProgressUpdate(item) || isAcpAnswerSegment(item)) ? (
                  <AgentTranscriptProgressUpdate
                    key={item.id}
                    item={item}
                    turn={turn}
                    markdownComponents={markdownComponents}
                    copy={copy}
                  />
                ) : (
                  <SafeAgentTranscriptProcessItemView
                    key={item.id}
                    item={item}
                    title={source === 'acp' ? compactAcpActionLabel(item, copy) : item.title}
                    showStatus={false}
                    copy={copy}
                    copied={copiedItemId === item.id}
                    detailOpen={openProcessItemIds.has(item.id)}
                    onToggle={handleToggleProcessItem}
                    onCopy={handleCopyItem}
                    onStopTerminal={handleStopTerminal}
                    onInputTerminal={handleInputTerminal}
                    onResizeTerminal={handleResizeTerminal}
                    terminalOutcomeSyncFailed={terminalOutcomeSyncFailedItemIds.has(item.id)}
                    onRetryTerminalOutcome={handleRetryTerminalOutcome}
                    onStopSubagent={onStopSubagent}
                  />
                )
              })}
            </div>
          ) : null}
              {effectiveProcessOpen ? (
            <div className="code-agent-transcript-process-list">
              {expandedProcessEntries.map(entry => {
                if (entry.kind === 'receipts') return <AgentTranscriptPeerReceipts key={entry.id} items={entry.items} copy={copy} />
                if (entry.kind === 'collaboration') return <AgentTranscriptCollaborationTimeline
                  key={entry.id} openMessageIds={openMessageIds} processItems={entry.items} associationProcessItems={turn.processItems} subagentStates={subagentStates}
                  copy={copy} disclosureScope={turn.id} openActivityIds={openCollaborationActivityIds}
                  setOpenActivityIds={setOpenCollaborationActivityIds} onLoadMessage={onLoadProcessItemDetail}
                  openProcessItemIds={openProcessItemIds} renderProcessItem={renderProcessItem} />
                if (entry.kind === 'group') {
                  return (
                    <AgentTranscriptProcessGroupView
                      key={entry.id}
                      groupId={entry.id}
                      items={entry.items}
                      summaryLabel={source === 'acp' ? acpActionGroupLabel(entry.items, copy) : undefined}
                      copy={copy}
                      copiedItemId={copiedItemId}
                      groupOpen={processGroupOverrides.get(entry.id)}
                      expandWhileRunning={source !== 'acp' && !compactViewport}
                      openProcessItemIds={openProcessItemIds}
                      onSetGroupOpen={handleSetGroupOpen}
                      onToggleItem={handleToggleProcessItem}
                      onCopy={handleCopyItem}
                      onStopTerminal={handleStopTerminal}
                      onInputTerminal={handleInputTerminal}
                      onResizeTerminal={handleResizeTerminal}
                      terminalOutcomeSyncFailedItemIds={terminalOutcomeSyncFailedItemIds}
                      onRetryTerminalOutcome={handleRetryTerminalOutcome}
                      onStopSubagent={onStopSubagent}
                    />
                  )
                }
                if (entry.item.question) return <AcpTranscriptQuestion key={entry.item.id} question={entry.item.question} copy={copy} />
                if (source === 'acp' && (isAcpProgressUpdate(entry.item) || isAcpAnswerSegment(entry.item))) {
                  return (
                    <AgentTranscriptProgressUpdate
                      key={entry.item.id}
                      item={entry.item}
                      turn={turn}
                      markdownComponents={markdownComponents}
                      copy={copy}
                    />
                  )
                }
                return renderProcessItem(entry.item)
              })}
            </div>
              ) : null}
            {source === 'acp' && !effectiveProcessOpen && !settledResult && collaborationEvents.length > 0 ? (
              <AgentTranscriptCollaborationTimeline
                openMessageIds={openMessageIds}
                onTogglePreview={toggleMessage}
                processItems={resolvedProcessItems}
                subagentStates={subagentStates}
                copy={copy}
                disclosureScope={turn.id}
                openActivityIds={openCollaborationActivityIds}
                setOpenActivityIds={setOpenCollaborationActivityIds}
                onLoadMessage={onLoadProcessItemDetail}
                openProcessItemIds={openProcessItemIds}
                renderProcessItem={renderProcessItem}
              />
            ) : null}
            </>
          ) : null}
          {source === 'acp' && turn.status === 'missingFinalReply' ? (
            <div
              className="code-agent-transcript-missing-final-reply"
              data-testid="code-agent-transcript-missing-final-reply"
            >
              {copy.agentTranscriptMissingFinalReply}
            </div>
          ) : null}
        </div>
      ) : null}

      {answerMessage || resultImages.length > 0 || resultAudios.length > 0 || resultFiles.length > 0 ? (
        <div className="code-agent-transcript-answer" data-process-item-id={turn.finalMessageId || `${turn.id}-answer`}>
          {answerMessage ? (
            <div
              className="code-agent-transcript-assistant code-markdown-preview"
              ref={answerContentRef}
            >
              <LocalErrorBoundary
                label="transcript answer Markdown"
                resetKey={answerMessage}
                fallback={(_error, retry) => (
                  <>
                    <TranscriptLocalErrorFallback
                      copy={copy}
                      onRetry={retry}
                      testId="code-agent-transcript-markdown-render-error"
                    />
                    <pre>{answerMessage}</pre>
                  </>
                )}
              >
                <LocalRenderFault surface="transcript-markdown" identity={turn.id}>
                  <PerformanceObservedTranscriptMarkdown
                    status={turn.status}
                    stopReason={turn.stopReason}
                    components={markdownComponents}
                  >{answerMessage}</PerformanceObservedTranscriptMarkdown>
                </LocalRenderFault>
              </LocalErrorBoundary>
            </div>
          ) : null}
          <AgentTranscriptResultImages images={resultImages} groupLabel={copy.agentTranscriptImageGroup} />
          <AgentTranscriptAudios copy={copy} audios={resultAudios} />
          <AgentTranscriptUserFiles files={resultFiles} copy={copy} />
          {answerMessage ? <div className="code-agent-transcript-answer-actions">
            <button
              type="button"
              className={`code-agent-transcript-answer-action ${answerCopied ? 'copied' : ''}`}
              data-testid="code-agent-transcript-copy-answer"
              aria-label={answerCopied ? copy.agentTranscriptCopiedAnswer : copy.agentTranscriptCopyAnswer}
              data-tooltip={answerCopied ? copy.agentTranscriptCopiedAnswer : copy.agentTranscriptCopyAnswer}
              onClick={handleCopyAnswer}
            >
              {answerCopied ? <CheckGlyph /> : <CopyGlyph />}
            </button>
            {onShare ? (
              <button
                type="button"
                className="code-agent-transcript-answer-action"
                data-testid="code-agent-transcript-share-answer"
                aria-label={copy.copyReadOnlyShareLink}
                data-tooltip={copy.copyReadOnlyShareLink}
                onClick={handleShare}
              >
                <ShareGlyph />
              </button>
            ) : null}
            {onFork ? (
              <button
                type="button"
                className="code-agent-transcript-answer-action code-agent-transcript-fork-action"
                data-testid="code-agent-transcript-fork"
                aria-label={copy.agentTranscriptFork}
                data-tooltip={copy.agentTranscriptFork}
                disabled={forking}
                onClick={handleFork}
              >
                <ForkGlyph />
              </button>
            ) : null}
            {checkpoint && onOpenCheckpoint ? (
              <button
                type="button"
                className="code-agent-transcript-checkpoint-trigger"
                data-testid="code-turn-checkpoint-trigger"
                aria-label={copy.checkpointTitle}
                title={copy.checkpointTitle}
                onClick={() => onOpenCheckpoint(checkpoint.id)}
              >
                {copy.checkpointTitle} · {copy.checkpointFilesChanged(checkpoint.files.length)}
              </button>
            ) : null}
            <AgentTranscriptMessageTime timestamp={turn.completedAt} kind="answer" />
          </div> : null}
        </div>
      ) : shouldShowWaiting && !showLiveActivity ? (
        <div className="code-agent-transcript-placeholder">{copy.agentTranscriptWaiting}</div>
      ) : null}

      {errors.map(item => (
        <section key={item.id} className="code-agent-transcript-error" data-testid="code-agent-transcript-error" role="alert">
          <strong><ChatFailureGlyph />{item.kind === 'usage-limit' ? copy.agentTranscriptUsageLimit : item.title}</strong>
          {item.kind === 'usage-limit' ? <p>{copy.agentTranscriptUsageLimitHelp}</p> : null}
          <p className="code-agent-transcript-error-detail">{item.detail}</p>
        </section>
      ))}

      {turn.completedGoals?.map(record => <AgentGoalCompletion key={record.id} goal={record.goal} copy={copy} />)}

      {patchResults.length > 0 ? (
        <div className="code-agent-transcript-results code-agent-transcript-status-row">
          <AgentTranscriptPatchResultCard
            items={patchResults}
            copy={copy}
            onLoadPatchChanges={onLoadPatchChanges}
            onReviewAndCommit={onReviewAndCommit}
            source={source}
            uncommittedPaths={uncommittedPaths}
            workspaceRoot={workspaceRoot}
            gitDiffTarget={gitDiffTarget}
          />
        </div>
      ) : null}

      {awaitedTasks?.length || detachedTasks?.length || effectiveScheduledCount > 0 ? (
        <details className="code-agent-transcript-subagent-action code-agent-transcript-background-work" data-testid="code-background-task-details">
          <summary data-testid="code-agent-transcript-live-activity">
            <AgentTranscriptLiveActivityIcon kind={liveActivityKind} />
            <span aria-live="polite">
              {staticActivityParts.join(' · ')}
              {effectiveScheduledCount > 0 ? (
                <>
                  {staticActivityParts.length > 0 ? ' · ' : ''}
                  <ScheduledCountdownSummary count={effectiveScheduledCount} wakeAt={effectiveNextWakeAt} enabled={clockActive} copy={copy} />
                </>
              ) : null}
              {!staticActivityParts.length && effectiveScheduledCount === 0 ? copy.backgroundTaskDetails : null}
            </span>
            {liveAutonomousDuration ? <span aria-hidden="true">{` · ${liveAutonomousDuration}`}</span> : null}
            <ChevronRightGlyph />
          </summary>
          <ul className="code-agent-transcript-background-list">
            {[...(awaitedTasks || []), ...scheduledTaskList, ...(detachedTasks || [])].map(task => {
              const isScheduled = scheduledTaskList.includes(task)
              const isDetached = detachedTasks?.includes(task)
              const activeCategoryCount = Number(Boolean(awaitedTasks?.length))
                + Number(effectiveScheduledCount > 0)
                + Number(Boolean(detachedTasks?.length))
              return (
                <li key={task.id}>
                  <code>{task.command || task.title}</code>
                  {isScheduled && (
                    <ScheduledTaskTiming wakeAt={task.wakeAt} cronExpression={task.cronExpression} enabled={clockActive} copy={copy} />
                  )}
                  {task.taskReference && <span>{task.taskReference}</span>}
                  {activeCategoryCount > 1 && (
                    <span>{isScheduled ? copy.scheduledTaskLabel : isDetached ? copy.independentTask : copy.awaitedCommand}</span>
                  )}
                  {task.stopMode === 'agent' && !task.canStop && <span>{copy.backgroundStopRequested}</span>}
                  {task.canStop && onStopBackgroundTask && (
                    <button type="button" className="code-agent-transcript-terminal-stop" disabled={Boolean(stoppingBackgroundTask)}
                      aria-label={(task.stopMode === 'agent' ? copy.requestBackgroundTaskStop(`${task.title} (${task.taskReference})`) : copy.stopBackgroundTask(task.title))}
                      title={(task.stopMode === 'agent' ? copy.requestBackgroundTaskStop(`${task.title} (${task.taskReference})`) : copy.stopBackgroundTask(task.title))}
                      onClick={() => { void onStopBackgroundTask(task.id) }}>
                      {stoppingBackgroundTask === task.id ? <span className="code-permission-switching-spinner" /> : <CircleStopGlyph />}
                    </button>
                  )}
                </li>
              )
            })}
            {effectiveScheduledCount > scheduledTaskList.length && (
              <li className="code-agent-transcript-background-truncated">
                <span>{copy.scheduledTasksTruncated(scheduledTaskList.length, effectiveScheduledCount)}</span>
              </li>
            )}
          </ul>
          {Boolean(awaitedTasks?.some(task => !task.canStop && task.stopMode !== 'agent')) && (
            <p className="code-agent-transcript-background-stop-scope">{copy.backgroundTurnStopScope}
              {onInterruptTurn && <button type="button" onClick={onInterruptTurn}>{copy.stopCurrentTurn}</button>}
            </p>
          )}
        </details>
      ) : showLiveActivity || syncingLiveTurn || detachedCommands ? (
        <div className={`code-agent-transcript-live-activity kind-${liveActivityKind}`}
          data-testid="code-agent-transcript-live-activity" role="status">
          <AgentTranscriptLiveActivityIcon kind={liveActivityKind} />
          <span ref={liveActivityTextRef}>
            <span aria-live="polite">{staticActivityParts.join(' · ')}</span>
            {liveAutonomousDuration ? <span aria-hidden="true">{` · ${liveAutonomousDuration}`}</span> : null}
          </span>
        </div>
      ) : null}
    </article>
  )
}

const StableAgentTranscriptTurnView = memo(AgentTranscriptTurnView)

// Share the Chat turn renderer without its session lifecycle or mutation handlers.
export function AgentTranscriptReadOnly({ transcript, copy, onQuoteInParent }: { transcript: AgentTranscript; copy: CodeCopy; onQuoteInParent?: (text: string) => void }) {
  const [openTurns, setOpenTurns] = useState<Set<string>>(() => new Set())
  const [openActivities, setOpenActivities] = useState<Set<string>>(() => new Set())
  return <ImageCopyContext.Provider value={copy}><div className="code-agent-transcript-scroll" data-testid="code-related-transcript">
    {transcript.turns.length === 0 ? <div className="code-agent-transcript-blank" role="status">{copy.agentTranscriptEmpty}</div> : null}
    {transcript.turns.map((turn, index) => <div key={turn.id}><StableAgentTranscriptTurnView turn={turn} copy={copy} source="acp"
      peerContinued={continuesPeerMessageGroup(transcript.turns[index - 1], turn)} peerHasNext={continuesPeerMessageGroup(turn, transcript.turns[index + 1])}
      clockActive={transcript.state === 'working'} processOpen={openTurns.has(turn.id)} groupProcessActions
      onToggleProcess={id => setOpenTurns(current => {
        const next = new Set(current)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })}
      gitDiffTarget={unavailableTranscriptGitDiffTarget} uncommittedPaths={null}
      subagentStates={transcript.codexSubagents?.agents ?? EMPTY_SUBAGENT_STATES}
      openCollaborationActivityIds={openActivities} setOpenCollaborationActivityIds={setOpenActivities}
      showLiveActivity={turn.status === 'inProgress' && transcript.state === 'working'}
    />{onQuoteInParent && turn.finalMessage ? <button type="button" className="code-agent-transcript-subagent-control text" onClick={() => onQuoteInParent(turn.finalMessage)}>{copy.quoteInParent}</button> : null}</div>)}
  </div></ImageCopyContext.Provider>
}

function transcriptTurnResetKey(turn: AgentTranscriptTurn) {
  return [
    turn.id,
    turn.status,
    String(turn.userMessage.length),
    JSON.stringify(turn.userSource),
    JSON.stringify(turn.handoffContext),
    String(turn.finalMessage.length),
    JSON.stringify(turn.completedGoals),
    String(turn.completedAt || ''),
    turn.processItems.map(item => `${item.id}:${item.status || ''}:${item.detail?.length || 0}`).join('\u0001'),
  ].join('\u0000')
}

export function AgentTranscriptPane({
  storedTranscript,
  beforeTurns,
  loadingEarlierTurns = false,
  onLoadEarlierTurns,
  outbox,
  agentId,
  onInterruptTurn,
  readOnly,
  workspaceRootId,
  workspaceRootSubpath,
  readingIdentity,
  workspaceRoot,
  active,
  viewportLayoutKey = '',
  source,
  refreshSignal = 0,
  followLatestSignal = 0,
  stickyTurnPromptEnabled = true,
  runtimeState = '',
  pendingElicitations,
  expectHistory = false,
  forkedFromAgent = false,
  onOpenWorkspaceFilePath,
  onCopyReadOnlyShareLink,
  onOpenUrlInFarming,
  onAvailabilityChange,
  onReadLatest,
  onForkLatest,
  onReviewAndCommit,
  onActivePlanChange,
  onGoalChange,
  onQuoteSelection,
  onQuoteSelectionInSubagent,
  onQuoteSelectionInParent,
  groupProcessActions = true,
  copy,
}: AgentTranscriptPaneProps) {
  const unavailableCopyRef = useRef(copy.agentTranscriptUnavailable)
  unavailableCopyRef.current = copy.agentTranscriptUnavailable
  const liveAcp = source === 'acp' && Boolean(agentId)
  useAcpRevisionInterest(agentId, active && liveAcp)
  const questionPresentation = useQuestionPresentation(agentId)
  const questionNavigation = useRef<{ reveal: number; requestId: string; done: boolean }>({ reveal: 0, requestId: '', done: true })
  const readingAnchorAgentId = readingIdentity || agentId
  const [fetchedTranscript, setTranscript] = useState<AgentTranscript | null>(null)
  const transcript = storedTranscript ?? fetchedTranscript
  const transcriptRef = useRef<AgentTranscript | null>(transcript)
  if (storedTranscript) transcriptRef.current = storedTranscript
  const [fetchedLoading, setLoading] = useState(!storedTranscript)
  const loading = storedTranscript ? false : fetchedLoading
  const [fetchedInitialRevealReady, setInitialRevealReady] = useState(Boolean(storedTranscript))
  const initialRevealReady = storedTranscript ? true : fetchedInitialRevealReady
  const [error, setError] = useState('')
  const [openProcessTurnIds, setOpenProcessTurnIds] = useState<Set<string>>(() => new Set())
  const [openCollaborationActivityIds, setOpenCollaborationActivityIds] = useState<Set<string>>(() => new Set())
  const [turnLimit, setTurnLimit] = useState(() => initialTranscriptTurnLimit(source))
  const [loadingOlder, setLoadingOlder] = useState(false)
  const effectiveLoadingOlder = loadingOlder || loadingEarlierTurns
  const [showJumpToBottom, setShowJumpToBottom] = useState(false)
  const [focusRunwayTurnId, setFocusRunwayTurnId] = useState('')
  const [stickyTurnPrompt, setStickyTurnPrompt] = useState<StickyTurnPromptState | null>(null)
  const [selectionAction, setSelectionAction] = useState<{
    text: string
  } | null>(null)
  const [imagePreview, setImagePreview] = useState<TranscriptImagePreview | null>(null)
  const [videoPreview, setVideoPreview] = useState<TranscriptVideoPreview | null>(null)
  const imagePreviewTriggerRef = useRef<HTMLButtonElement | null>(null)
  const closeImagePreview = useCallback(() => setImagePreview(null), [])
  const openImagePreview = useCallback<OpenTranscriptImagePreview>((preview, trigger) => {
    imagePreviewTriggerRef.current = trigger
    setImagePreview(preview)
  }, [])
  const stepImagePreview = useCallback((delta: number) => {
    setImagePreview(current => {
      if (!current || current.items.length <= 1) return current
      const nextIndex = Math.max(0, Math.min(current.items.length - 1, current.index + delta))
      return nextIndex === current.index ? current : { ...current, index: nextIndex }
    })
  }, [])
  useEffect(() => {
    if (!imagePreview || imagePreview.items.length <= 1) return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        stepImagePreview(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        stepImagePreview(1)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [imagePreview, stepImagePreview])
  const [gitDiffState, setGitDiffState] = useState<{
    owner: string
    target: TranscriptGitDiffTarget
    uncommittedPaths: ReadonlySet<string> | null
  }>({ owner: '', target: unavailableTranscriptGitDiffTarget, uncommittedPaths: null })
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null)
  useInteractionLayer({
    enabled: Boolean(selectionAction),
    elements: () => [scrollRef.current, selectionToolbarRef.current],
    onDismiss: () => setSelectionAction(null),
  })
  useLayoutEffect(() => {
    const toolbar = selectionToolbarRef.current
    const scroller = scrollRef.current
    const selection = window.getSelection()
    if (!selectionAction || !toolbar || !scroller || !selection?.rangeCount) return
    const range = selection.getRangeAt(0).cloneRange()
    const backwards = selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset
    let frame = 0
    const position = () => {
      frame = 0
      toolbar.style.visibility = 'hidden'
      if (!range.startContainer.isConnected || !range.endContainer.isConnected) return
      const viewport = window.visualViewport
      const bounds = scroller.getBoundingClientRect()
      const left = Math.max(bounds.left, viewport?.offsetLeft || 0) + 8
      const right = Math.min(bounds.right, (viewport?.offsetLeft || 0) + (viewport?.width || window.innerWidth)) - 8
      const top = Math.max(bounds.top, viewport?.offsetTop || 0)
      const bottom = Math.min(bounds.bottom, (viewport?.offsetTop || 0) + (viewport?.height || window.innerHeight))
      const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
      const anchor = backwards ? rects[0] : rects[rects.length - 1]
      if (!anchor || anchor.top < top || anchor.bottom > bottom || anchor.right <= left || anchor.left >= right || right <= left) return
      toolbar.style.maxWidth = `${right - left}px`
      const size = toolbar.getBoundingClientRect()
      const y = anchor.top - size.height - 8 >= top
        ? anchor.top - size.height - 8 : anchor.bottom + 8
      if (y + size.height > bottom) return
      toolbar.style.left = `${Math.max(left, Math.min(right - size.width, anchor.left + anchor.width / 2 - size.width / 2))}px`
      toolbar.style.top = `${y}px`
      toolbar.style.visibility = 'visible'
    }
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(position) }
    position()
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    observer.observe(toolbar)
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [selectionAction])
  useEffect(() => {
    if (!active || !onQuoteSelection) {
      setSelectionAction(null)
      return
    }
    const clearCollapsedSelection = () => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed) setSelectionAction(null)
    }
    const captureSelection = () => {
      window.requestAnimationFrame(() => {
        const selection = window.getSelection()
        const element = scrollRef.current
        if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !element) {
          setSelectionAction(null)
          return
        }
        const anchor = selection.anchorNode instanceof Element
          ? selection.anchorNode
          : selection.anchorNode?.parentElement
        const focus = selection.focusNode instanceof Element
          ? selection.focusNode
          : selection.focusNode?.parentElement
        if (
          !anchor
          || !focus
          || !element.contains(anchor)
          || !element.contains(focus)
          || !anchor.closest('.code-agent-transcript-assistant')
          || !focus.closest('.code-agent-transcript-assistant')
        ) {
          setSelectionAction(null)
          return
        }
        const text = selection.toString().trim().slice(0, 6000)
        setSelectionAction(text ? { text } : null)
      })
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift' || event.shiftKey) captureSelection()
    }
    document.addEventListener('pointerup', captureSelection)
    document.addEventListener('keyup', handleKeyUp)
    document.addEventListener('selectionchange', clearCollapsedSelection)
    const scroller = scrollRef.current
    scroller?.addEventListener('scroll', clearCollapsedSelection)
    return () => {
      document.removeEventListener('pointerup', captureSelection)
      document.removeEventListener('keyup', handleKeyUp)
      document.removeEventListener('selectionchange', clearCollapsedSelection)
      scroller?.removeEventListener('scroll', clearCollapsedSelection)
    }
  }, [active, onQuoteSelection])
  const applySelection = useCallback((target: 'chat' | 'subagent' | 'parent') => {
    if (!selectionAction) return
    if (target === 'parent') onQuoteSelectionInParent?.(selectionAction.text)
    else if (target === 'subagent') onQuoteSelectionInSubagent?.(selectionAction.text)
    else onQuoteSelection?.(selectionAction.text)
    window.getSelection()?.removeAllRanges()
    setSelectionAction(null)
  }, [onQuoteSelection, onQuoteSelectionInSubagent, onQuoteSelectionInParent, selectionAction])
  const pendingPrependAnchorRef = useRef<{
    scrollTop: number
    scrollHeight: number
    anchor: ReadingAnchor | null
    transcript: AgentTranscript | null
  } | null>(null)
  const initialHasReadingAnchor = Boolean(
    readReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat')),
  )
  const followBottomRef = useRef(!initialHasReadingAnchor)
  const handledFollowLatestSignalRef = useRef(followLatestSignal)
  const stationaryScrollTopRef = useRef<number | null>(null)
  const stickyJumpAnchorRef = useRef<{ turnId: string; expiresAt: number } | null>(null)
  const scrollTopBeforeCommitRef = useRef<number | null>(null)
  const runwayPushAnimationUntilRef = useRef(0)
  const runwayPushAnimationsRef = useRef<Animation[]>([])
  const turnRunwayArrivalRef = useRef({
    sessionId: '',
    latestTurnId: '',
    ready: false,
  })
  const cancelRunwayPushAnimations = useCallback(() => {
    runwayPushAnimationUntilRef.current = 0
    if (runwayPushAnimationsRef.current.length === 0) return
    for (const animation of runwayPushAnimationsRef.current) {
      try {
        animation.cancel()
      } catch {
        // Ignore already-finished animations.
      }
    }
    runwayPushAnimationsRef.current = []
  }, [])
  useLayoutEffect(() => {
    if (active) return
    setFocusRunwayTurnId('')
    scrollRef.current?.style.removeProperty('--code-transcript-runway-height')
  }, [active])
  const widthChangeAnchorRef = useRef<{ follow: boolean; anchor: TranscriptLayoutAnchor | null } | null>(null)
  const captureWidthChange = useCallback(() => {
    const element = scrollRef.current
    if (!active || !element || isCompactViewport()) return
    cancelRunwayPushAnimations()
    stickyJumpAnchorRef.current = null
    widthChangeAnchorRef.current = {
      follow: followBottomRef.current && !hasTextSelectionWithin(element),
      anchor: captureTranscriptLayoutAnchor(element),
    }
  }, [active, cancelRunwayPushAnimations])
  const wideLayout = useChatWideLayout(captureWidthChange)
  const previousViewportLayoutKeyRef = useRef(viewportLayoutKey)
  // Restore saved anchors on navigation; live updates retain the stationary
  // viewport while the user is reading away from the bottom.
  const [readingAnchorRestorePending, setReadingAnchorRestorePending] = useState(initialHasReadingAnchor)
  const storedAnchorRestoreHopsRef = useRef(0)
  const storedAnchorPendingLoadRef = useRef<{ transcript: AgentTranscript | null; sawLoading: boolean } | null>(null)
  const prevLoadingEarlierTurnsRef = useRef(loadingEarlierTurns)
  const initializedIdentityRef = useRef(`${agentId}\0${readingAnchorAgentId}\0${source}`)
  const pendingReadingAnchorWriteRef = useRef<{ agentId: string; anchor: ReadingAnchor | null } | null>(null)
  const readingAnchorWriteTimerRef = useRef<number | null>(null)
  const initialRevealReadyRef = useRef(false)
  const initialRevealStartedAtRef = useRef<number | null>(null)
  const initialRevealTimerRef = useRef<number | null>(null)
  // Arrival motion belongs to snapshot transitions, never component mounts.
  const progressTransportConnectedRef = useRef(true)
  const progressArrivalRef = useRef({
    transcript: null as AgentTranscript | null,
    ready: false,
    ids: new Set<string>(),
  })
  // A transcript refresh can arrive while a user is dragging the mobile
  // scroll surface. Never let the refresh/layout pass take the viewport away
  // from the finger (the old behavior made the list jump back to the same
  // saved/bottom position mid-drag).
  const userScrollGestureRef = useRef(false)
  const userScrollGestureTimerRef = useRef<number | null>(null)
  // Live ACP updates must not move the viewport while the user is selecting
  // text from an earlier message. Keep this separate from terminal selection:
  // it is scoped to this structured Chat scroll surface only.
  const textSelectionGestureRef = useRef(false)
  const textSelectionHadRangeRef = useRef(false)
  const transcriptRefreshRef = useRef<(() => void) | null>(null)
  const handledRefreshSignalRef = useRef(refreshSignal)
  const latestRefreshSignalRef = useRef(refreshSignal)
  latestRefreshSignalRef.current = refreshSignal
  const expectHistoryRef = useRef(expectHistory)
  expectHistoryRef.current = expectHistory
  const openWorkspaceFilePathRef = useRef(onOpenWorkspaceFilePath)
  const revealInitialTranscript = useCallback(() => {
    if (initialRevealTimerRef.current !== null) {
      window.clearTimeout(initialRevealTimerRef.current)
      initialRevealTimerRef.current = null
    }
    initialRevealReadyRef.current = true
    setInitialRevealReady(true)
  }, [])
  const scheduleInitialTranscriptReveal = useCallback(() => {
    if (initialRevealReadyRef.current) return
    const now = Date.now()
    const startedAt = initialRevealStartedAtRef.current ?? now
    initialRevealStartedAtRef.current = startedAt
    if (initialRevealTimerRef.current !== null) {
      window.clearTimeout(initialRevealTimerRef.current)
    }
    const remaining = Math.max(0, INITIAL_TRANSCRIPT_REVEAL_MAX_MS - (now - startedAt))
    initialRevealTimerRef.current = window.setTimeout(
      revealInitialTranscript,
      Math.min(INITIAL_TRANSCRIPT_REVEAL_QUIET_MS, remaining),
    )
  }, [revealInitialTranscript])
  const flushPendingReadingAnchor = useCallback(() => {
    if (readingAnchorWriteTimerRef.current !== null) {
      window.clearTimeout(readingAnchorWriteTimerRef.current)
      readingAnchorWriteTimerRef.current = null
    }
    const pending = pendingReadingAnchorWriteRef.current
    pendingReadingAnchorWriteRef.current = null
    if (pending) persistTranscriptReadingAnchor(pending.agentId, pending.anchor)
  }, [])
  const scheduleReadingAnchorSave = useCallback((anchorAgentId: string, element: HTMLDivElement) => {
    const anchor = captureTranscriptReadingAnchor(anchorAgentId, element)
    if (anchor === undefined) return
    pendingReadingAnchorWriteRef.current = { agentId: anchorAgentId, anchor }
    if (readingAnchorWriteTimerRef.current !== null) return
    readingAnchorWriteTimerRef.current = window.setTimeout(flushPendingReadingAnchor, 0)
  }, [flushPendingReadingAnchor])
  const markUserScrollGesture = useCallback(() => {
    userScrollGestureRef.current = true
    stickyJumpAnchorRef.current = null
    cancelRunwayPushAnimations()
    if (userScrollGestureTimerRef.current !== null) {
      window.clearTimeout(userScrollGestureTimerRef.current)
      userScrollGestureTimerRef.current = null
    }
  }, [cancelRunwayPushAnimations])
  const finishUserScrollGesture = useCallback(() => {
    if (userScrollGestureTimerRef.current !== null) {
      window.clearTimeout(userScrollGestureTimerRef.current)
    }
    // Keep the lock through iOS momentum scrolling. A short grace period is
    // enough to absorb the trailing scroll events without disabling normal
    // follow-latest behavior after the gesture settles.
    userScrollGestureTimerRef.current = window.setTimeout(() => {
      userScrollGestureRef.current = false
      userScrollGestureTimerRef.current = null
      const element = scrollRef.current
      if (
        !element
        || !followBottomRef.current
        || textSelectionGestureRef.current
        || hasTextSelectionWithin(element)
      ) return
      element.scrollTop = element.scrollHeight
      clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
      setShowJumpToBottom(false)
    }, 420)
  }, [readingAnchorAgentId])

  useLayoutEffect(() => {
    scrollTopBeforeCommitRef.current = scrollRef.current ? scrollRef.current.scrollTop : null
  })

  useLayoutEffect(() => {
    openWorkspaceFilePathRef.current = onOpenWorkspaceFilePath
  }, [onOpenWorkspaceFilePath])

  useLayoutEffect(() => {
    const layoutChanged = previousViewportLayoutKeyRef.current !== viewportLayoutKey
    previousViewportLayoutKeyRef.current = viewportLayoutKey
    if (!layoutChanged || !active || !isPageActive() || !followBottomRef.current) return
    const element = scrollRef.current
    if (!element || userScrollGestureRef.current) return
    if (textSelectionGestureRef.current || hasTextSelectionWithin(element)) return

    // Like VS Code's workbench layout, keep the logical scroll state stable in
    // the same layout commit that changes the input part. Letting the browser
    // resize first makes its synthetic scroll event look like a user scroll,
    // which drops follow-latest and causes long chats to jump on later updates.
    element.scrollTop = element.scrollHeight
    clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
    setShowJumpToBottom(false)
    onReadLatest?.()
  }, [active, onReadLatest, readingAnchorAgentId, viewportLayoutKey])

  useLayoutEffect(() => {
    const nextIdentity = `${agentId}\0${readingAnchorAgentId}\0${source}`
    if (initializedIdentityRef.current === nextIdentity) return
    initializedIdentityRef.current = nextIdentity
    if (initialRevealTimerRef.current !== null) {
      window.clearTimeout(initialRevealTimerRef.current)
      initialRevealTimerRef.current = null
    }
    cancelRunwayPushAnimations()
    setTranscript(null)
    transcriptRef.current = null
    setError('')
    setLoading(!storedTranscript)
    initialRevealReadyRef.current = Boolean(storedTranscript)
    initialRevealStartedAtRef.current = null
    progressArrivalRef.current = { transcript: null, ready: false, ids: new Set() }
    turnRunwayArrivalRef.current = { sessionId: '', latestTurnId: '', ready: false }
    setFocusRunwayTurnId('')
    scrollRef.current?.style.removeProperty('--code-transcript-runway-height')
    setInitialRevealReady(Boolean(storedTranscript))
    setLoadingOlder(false)
    setTurnLimit(initialTranscriptTurnLimit(source))
    setOpenProcessTurnIds(new Set())
    setOpenCollaborationActivityIds(new Set())
    setShowJumpToBottom(false)
    const hasReadingAnchor = Boolean(readReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat')))
    followBottomRef.current = !hasReadingAnchor
    stationaryScrollTopRef.current = null
    storedAnchorRestoreHopsRef.current = 0
    storedAnchorPendingLoadRef.current = null
    setReadingAnchorRestorePending(hasReadingAnchor)
    textSelectionGestureRef.current = false
    textSelectionHadRangeRef.current = false
    pendingPrependAnchorRef.current = null
    handledRefreshSignalRef.current = latestRefreshSignalRef.current
  }, [agentId, cancelRunwayPushAnimations, readingAnchorAgentId, source, storedTranscript])

  useEffect(() => () => {
    if (initialRevealTimerRef.current !== null) {
      window.clearTimeout(initialRevealTimerRef.current)
      initialRevealTimerRef.current = null
    }
    if (userScrollGestureTimerRef.current !== null) {
      window.clearTimeout(userScrollGestureTimerRef.current)
      userScrollGestureTimerRef.current = null
    }
    flushPendingReadingAnchor()
  }, [flushPendingReadingAnchor])

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!active || !element) return undefined
    return () => {
      if (readingAnchorRestorePending || pendingPrependAnchorRef.current) return
      scheduleReadingAnchorSave(readingAnchorAgentId, element)
    }
  }, [active, initialRevealReady, readingAnchorAgentId, readingAnchorRestorePending, scheduleReadingAnchorSave])

  useEffect(() => {
    const handlePageHide = () => {
      if (!active) return
      const element = scrollRef.current
      if (element && !readingAnchorRestorePending && !pendingPrependAnchorRef.current) {
        const anchor = captureTranscriptReadingAnchor(readingAnchorAgentId, element)
        if (anchor !== undefined) persistTranscriptReadingAnchor(readingAnchorAgentId, anchor)
      }
      flushPendingReadingAnchor()
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => window.removeEventListener('pagehide', handlePageHide)
  }, [active, flushPendingReadingAnchor, readingAnchorAgentId, readingAnchorRestorePending])

  // The pane's mounted lifetime owns transcript synchronization. Visibility
  // only owns attention effects (read receipts, focus, and scroll following).
  // Keeping those lifetimes separate preserves the current Chat while a file
  // temporarily occupies the workspace without marking hidden work as read.
  useEffect(() => {
    if (!active) return undefined

    const updateSelectionState = () => {
      const element = scrollRef.current
      if (!element) return
      if (hasTextSelectionWithin(element)) {
        followBottomRef.current = false
        textSelectionHadRangeRef.current = true
        return
      }
      if (textSelectionGestureRef.current) return
      if (!textSelectionHadRangeRef.current) return
      textSelectionHadRangeRef.current = false
      setShowJumpToBottom(hasTranscriptContentBelow(element))
    }
    const finishSelectionGesture = () => {
      if (userScrollGestureRef.current) finishUserScrollGesture()
      window.requestAnimationFrame(() => {
        textSelectionGestureRef.current = false
        updateSelectionState()
      })
    }

    document.addEventListener('selectionchange', updateSelectionState)
    document.addEventListener('pointerup', finishSelectionGesture)
    document.addEventListener('pointercancel', finishSelectionGesture)
    return () => {
      document.removeEventListener('selectionchange', updateSelectionState)
      document.removeEventListener('pointerup', finishSelectionGesture)
      document.removeEventListener('pointercancel', finishSelectionGesture)
      textSelectionGestureRef.current = false
      textSelectionHadRangeRef.current = false
    }
  }, [active, finishUserScrollGesture])

  // Stored transcripts are read directly from the prop so layout effects observe
  // prepended pages in the same commit that clears loadingEarlierTurns.

  useEffect(() => {
    if (!liveAcp) return undefined
    const syncSnapshot = () => {
      const snapshot = getAcpTranscriptSessionSnapshot(agentId)
      transcriptRef.current = snapshot.transcript
      setTranscript(snapshot.transcript)
      setLoading(snapshot.loading)
      setLoadingOlder(snapshot.loadingOlder)
      setTurnLimit(current => current === snapshot.turnLimit ? current : snapshot.turnLimit)
      const visibleError = snapshot.error && (expectHistoryRef.current || Boolean(snapshot.transcript?.turns.length))
      setError(visibleError ? unavailableCopyRef.current : '')
      if (snapshot.loading) return
      const pooledTranscript = snapshot.transcript
      if (pooledTranscript?.envelopeVersion === 1 && pooledTranscript.settled) {
        revealInitialTranscript()
      } else if (pooledTranscript?.available && pooledTranscript.turns.length > 0) {
        scheduleInitialTranscriptReveal()
      } else if (!expectHistoryRef.current) {
        revealInitialTranscript()
      }
    }
    const unsubscribe = subscribeAcpTranscriptSession(agentId, syncSnapshot)
    const release = attachAcpTranscriptSession(agentId)
    transcriptRefreshRef.current = () => refreshAcpTranscriptSession(agentId)
    syncSnapshot()
    return () => {
      if (transcriptRefreshRef.current) transcriptRefreshRef.current = null
      unsubscribe()
      release()
    }
  }, [agentId, revealInitialTranscript, scheduleInitialTranscriptReveal, liveAcp])

  useEffect(() => {
    if (!liveAcp) return
    setAcpTranscriptTurnLimit(agentId, turnLimit)
  }, [agentId, liveAcp, turnLimit])

  useEffect(() => {
    if (source === 'acp') return undefined
    const fetchSource = source as AgentTranscriptPaneProps['source']
    let stopped = false
    let pollTimer: number | null = null
    let retryTimer: number | null = null
    let refreshTimer: number | null = null
    let retryAttempt = 0
    let unsettledRetryAttempt = 0
    let controller: AbortController | null = null
    let needsReconnectReload = false
    let requestGeneration = 0
    let forceCheckpoint = false
    let loadInFlight = false
    let refreshQueued = false
    let lastLoadStartedAt = Number.NEGATIVE_INFINITY

    const load = () => {
      if (stopped) return
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer)
        refreshTimer = null
      }
      loadInFlight = true
      lastLoadStartedAt = performance.now()
      const generation = ++requestGeneration
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      controller?.abort()
      controller = new AbortController()
      const params = new URLSearchParams({ maxTurns: String(turnLimit) })
      const currentTranscript = transcriptRef.current
      const checkpointRequested = forceCheckpoint
      forceCheckpoint = false
      if (
        !checkpointRequested
        && fetchSource === 'acp'
        && currentTranscript?.sessionId
        && currentTranscript.turnLimit === turnLimit
        && Number.isFinite(currentTranscript.revision)
      ) {
        params.set('sinceRevision', String(currentTranscript.revision))
      }
      if (fetchSource === 'acp') {
        params.set('media', 'external-v1')
      }
      const endpoint = 'acp-transcript'
      let responseReceived = false
      fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/${endpoint}?${params.toString()}`), {
        signal: controller.signal,
      })
        .then(response => {
          responseReceived = true
          if (!response.ok) throw new Error(unavailableCopyRef.current)
          return response.json()
        })
        .then(payload => {
          if (stopped || generation !== requestGeneration) return
          retryAttempt = 0
          needsReconnectReload = false
          const nextTranscript = fetchSource === 'acp'
            ? projectAcpTranscriptResponse(payload, agentId, { maxTurns: turnLimit })
            : payload.transcript || null
          const mergeResult = fetchSource === 'acp'
            ? mergeAcpTranscript(transcriptRef.current, nextTranscript)
            : {
                transcript: preserveCompletedTranscriptTurns(transcriptRef.current, nextTranscript),
                accepted: true,
                needsCheckpoint: false,
              }
          if (mergeResult.needsCheckpoint) {
            forceCheckpoint = true
            load()
            return
          }
          if (nextTranscript?.envelopeVersion === 1 && !nextTranscript.settled) {
            const merged = mergeResult.transcript
            const hasAuthoritativeTurns = Boolean(merged?.available && merged.turns.length > 0)
            if (hasAuthoritativeTurns) {
              transcriptRef.current = merged
              setTranscript(merged)
              scheduleInitialTranscriptReveal()
            }
            setError('')
            setLoading(!hasAuthoritativeTurns)
            setLoadingOlder(false)
            const retryDelay = acpTranscriptUnsettledRetryDelayMs(unsettledRetryAttempt, hasAuthoritativeTurns)
            if (retryDelay !== undefined) {
              unsettledRetryAttempt = Math.min(
                unsettledRetryAttempt + 1,
                ACP_TRANSCRIPT_UNSETTLED_RETRY_LADDER_LENGTH,
              )
              retryTimer = window.setTimeout(load, retryDelay)
              return
            }
            unsettledRetryAttempt = 0
            if (hasAuthoritativeTurns) {
              setLoading(false)
            } else {
              setError(unavailableCopyRef.current)
              revealInitialTranscript()
              setLoading(false)
            }
            return
          }
          unsettledRetryAttempt = 0
          const merged = mergeResult.transcript
          transcriptRef.current = merged
          setTranscript(merged)
          if (merged?.envelopeVersion === 1 && merged.settled) {
            revealInitialTranscript()
          } else if (merged?.available && merged.turns.length > 0) {
            scheduleInitialTranscriptReveal()
          } else if (merged?.envelopeVersion !== 1 || !expectHistoryRef.current) {
            revealInitialTranscript()
          }
          setError('')
          setLoading(false)
          setLoadingOlder(false)
        })
        .catch(reason => {
          if (stopped || generation !== requestGeneration || reason?.name === 'AbortError') return
          const retryDelay = fetchSource === 'acp' && !responseReceived && reason instanceof TypeError
            ? acpTranscriptFetchRetryDelayMs(retryAttempt)
            : undefined
          if (retryDelay !== undefined) {
            retryAttempt += 1
            retryTimer = window.setTimeout(load, retryDelay)
            return
          }
          retryAttempt = 0
          needsReconnectReload = fetchSource === 'acp' && !responseReceived && reason instanceof TypeError
          const suppressFreshAcpResponseError = fetchSource === 'acp'
            && !expectHistoryRef.current
            && responseReceived
          setError(
            transcriptRef.current?.available || suppressFreshAcpResponseError
              ? ''
              : unavailableCopyRef.current,
          )
          revealInitialTranscript()
          setLoading(false)
          setLoadingOlder(false)
        })
        .finally(() => {
          if (stopped || generation !== requestGeneration) return
          loadInFlight = false
          if (!refreshQueued) return
          refreshQueued = false
          scheduleRefresh()
        })
    }

    const requestRefresh = () => {
      if (stopped) return
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer)
        refreshTimer = null
      }
      load()
    }

    const scheduleRefresh = () => {
      if (stopped) return
      if (loadInFlight) {
        refreshQueued = true
        return
      }
      const delay = acpTranscriptRefreshCoalesceDelayMs(performance.now() - lastLoadStartedAt)
      if (delay === 0) {
        load()
        return
      }
      if (refreshTimer !== null) return
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null
        if (stopped) return
        if (loadInFlight) {
          refreshQueued = true
          return
        }
        load()
      }, delay)
    }

    const handleBackendDisconnected = () => {
      needsReconnectReload = true
    }
    const handleBackendConnected = () => {
      if (!needsReconnectReload) return
      needsReconnectReload = false
      requestRefresh()
    }

    transcriptRefreshRef.current = scheduleRefresh
    load()
    // A bounded transport retry can legitimately finish before a deploy or
    // backend restart has completed. The shared socket reconnect is the
    // authoritative signal that reads are available again, so retry this
    // read-only projection once on that transition instead of polling or
    // leaving a stale transport error on screen.
    window.addEventListener('farming:backend-disconnected', handleBackendDisconnected)
    window.addEventListener('farming:backend-connected', handleBackendConnected)
    // ACP entry updates already advance refreshSignal through the shared state
    // websocket. Re-fetching a complete, idle history every three seconds is
    // especially expensive for long sessions with many tool details.
    if (fetchSource !== 'acp') pollTimer = window.setInterval(load, 3000)

    return () => {
      stopped = true
      window.removeEventListener('farming:backend-disconnected', handleBackendDisconnected)
      window.removeEventListener('farming:backend-connected', handleBackendConnected)
      if (transcriptRefreshRef.current === scheduleRefresh) transcriptRefreshRef.current = null
      controller?.abort()
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      if (refreshTimer !== null) window.clearTimeout(refreshTimer)
      if (pollTimer !== null) window.clearInterval(pollTimer)
    }
  }, [agentId, revealInitialTranscript, scheduleInitialTranscriptReveal, source, turnLimit])

  useEffect(() => {
    if (handledRefreshSignalRef.current === refreshSignal) return
    handledRefreshSignalRef.current = refreshSignal
    transcriptRefreshRef.current?.()
  }, [refreshSignal])

  const turns = useMemo(() => transcript?.turns || [], [transcript])
  const hasPatchResults = useMemo(
    () => turns.some(turn => turn.processItems.some(isPatchResultItem)),
    [turns],
  )
  const latestSettledTurnIndex = useMemo(() => {
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      const turn = turns[index]
      if (turn && turn.status !== 'inProgress' && turn.status !== 'partial') return index
    }
    return -1
  }, [turns])
  const latestTurn = turns[turns.length - 1]
  const latestGitAffectingProcessItem = useMemo(() => {
    if (!latestTurn) return undefined
    for (let index = latestTurn.processItems.length - 1; index >= 0; index -= 1) {
      const item = latestTurn.processItems[index]
      if (
        item
        && (item.kind === 'patch' || item.kind === 'command')
        && (item.status === 'completed' || item.status === 'failed')
      ) {
        return item
      }
    }
    return undefined
  }, [latestTurn])
  const gitDiffRefreshKey = [
    hasPatchResults ? '1' : '0',
    latestTurn?.id || '',
    latestTurn?.status || '',
    latestTurn?.completedAt || '',
    latestGitAffectingProcessItem?.id || '',
    latestGitAffectingProcessItem?.status || '',
  ].join('\0')
  const gitDiffOwner = `${agentId}\0${workspaceRoot || ''}`
  const gitDiffTarget = gitDiffState.owner === gitDiffOwner
    ? gitDiffState.target
    : unavailableTranscriptGitDiffTarget
  const uncommittedPaths = gitDiffState.owner === gitDiffOwner
    ? gitDiffState.uncommittedPaths
    : null
  const awaitingAcpHistory = source === 'acp'
    && !error
    && turns.length === 0
    && (
      runtimeState === 'connecting'
      || (expectHistory && transcript?.envelopeVersion === 1 && transcript.settled !== true)
    )
  const showFreshAcpEmpty = source === 'acp'
    && !expectHistory
    && turns.length === 0
  const awaitingInitialReveal = !initialRevealReady
    && !error
    && Boolean(transcript?.available)
    && turns.length > 0
  useEffect(() => {
    const suppressCatchUpMotion = () => {
      progressArrivalRef.current.ready = false
      turnRunwayArrivalRef.current.ready = false
    }
    const handleDisconnected = () => {
      progressTransportConnectedRef.current = false
      suppressCatchUpMotion()
    }
    const handleConnected = () => {
      progressTransportConnectedRef.current = true
      suppressCatchUpMotion()
    }
    const handleVisibility = () => {
      if (!isPageActive()) suppressCatchUpMotion()
    }
    window.addEventListener('farming:backend-disconnected', handleDisconnected)
    window.addEventListener('farming:backend-connected', handleConnected)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.removeEventListener('farming:backend-disconnected', handleDisconnected)
      window.removeEventListener('farming:backend-connected', handleConnected)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])
  useLayoutEffect(() => {
    const previous = progressArrivalRef.current
    const ready = progressTransportConnectedRef.current && source === 'acp' && active && isPageActive() && !loading && !effectiveLoadingOlder
      && !error && !awaitingInitialReveal && !awaitingAcpHistory && runtimeState !== 'connecting'
    const ids = new Set<string>()
    for (const turn of turns) {
      for (const item of turn.processItems) {
        if (isAcpProgressUpdate(item) && item.detail?.trim()) ids.add(item.id)
      }
    }
    const element = scrollRef.current
    if (ready && previous.ready && transcript !== previous.transcript
      && transcript?.sessionId === previous.transcript?.sessionId
      && latestTurn?.status === 'inProgress' && transcript?.state === 'working'
      && followBottomRef.current && element && !textSelectionGestureRef.current
      && !hasTextSelectionWithin(element)
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const arrivals = new Set(latestTurn.processItems
        .filter(item => ids.has(item.id) && !previous.ids.has(item.id))
        .map(item => item.id))
      for (const node of element.querySelectorAll<HTMLElement>('[data-progress-id]')) {
        if (arrivals.has(node.dataset.progressId || '')) {
          node.animate([{ opacity: 0.65 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
        }
      }
    }
    // Consume every arrival, including hidden, historical, and reduced-motion ones.
    // Expanding or remounting a message cannot grant a second animation.
    // A cached in-progress transcript can mount before its catch-up read lands.
    // Arm motion only after that next snapshot, or from a fresh empty Chat.
    progressArrivalRef.current = {
      transcript,
      ready: ready && (previous.ready || showFreshAcpEmpty
        || (previous.transcript !== null && transcript !== previous.transcript)),
      ids,
    }
  }, [active, awaitingAcpHistory, awaitingInitialReveal, effectiveLoadingOlder, error, latestTurn, loading,
    runtimeState, showFreshAcpEmpty, source, transcript, turns])
  const emptyAcpReadReady = source === 'acp' && turns.length === 0
    && !loading && !error && runtimeState !== 'connecting'
    && transcript?.envelopeVersion === 1 && transcript.settled === true
    && !transcript.hasMoreBefore && transcript.includesLatest !== false
  useEffect(() => {
    if (!active || !isPageActive()) return
    if (turns.length === 0) {
      // A settled, complete empty Chat is also a visible latest snapshot.
      // Loading or unavailable history must never stand in for that proof.
      if (emptyAcpReadReady) onReadLatest?.()
      return
    }
    if (!transcript?.available) return
    const element = scrollRef.current
    const nearBottom = element ? isTranscriptNearBottom(element) : followBottomRef.current
    if (element && (textSelectionGestureRef.current || hasTextSelectionWithin(element))) return
    if (nearBottom) onReadLatest?.()
  }, [active, emptyAcpReadReady, onReadLatest, transcript?.available, transcript?.updatedAt, turns.length])

  useEffect(() => {
    if (!active) return undefined
    const readVisibleLatest = () => {
      if (!isPageActive()) return
      if (emptyAcpReadReady) {
        onReadLatest?.()
        return
      }
      const element = scrollRef.current
      if (!element || textSelectionGestureRef.current || hasTextSelectionWithin(element)) return
      if (isTranscriptNearBottom(element)) onReadLatest?.()
    }
    document.addEventListener('visibilitychange', readVisibleLatest)
    window.addEventListener('focus', readVisibleLatest)
    return () => {
      document.removeEventListener('visibilitychange', readVisibleLatest)
      window.removeEventListener('focus', readVisibleLatest)
    }
  }, [active, emptyAcpReadReady, onReadLatest])

  const syncStickyTurnPrompt = useCallback((element: HTMLDivElement | null = scrollRef.current) => {
    const suppressDuringRunwayPush = followBottomRef.current
      && runwayPushAnimationUntilRef.current > performance.now()
    const next = resolveStickyTurnPrompt(
      element,
      turns,
      stickyTurnPromptEnabled
        && !loading
        && initialRevealReady
        && !error
        && !readingAnchorRestorePending
        && !suppressDuringRunwayPush,
    )
    setStickyTurnPrompt(current => (
      current?.turnId === next?.turnId
      && current?.summary === next?.summary
      && current?.text === next?.text
      && (current?.images?.length ?? 0) === (next?.images?.length ?? 0)
      && (current?.images?.every((img, idx) => img.url === next?.images?.[idx]?.url) ?? true)
        ? current
        : next
    ))
  }, [error, initialRevealReady, loading, readingAnchorRestorePending, stickyTurnPromptEnabled, turns])

  useLayoutEffect(() => {
    const wasLoading = prevLoadingEarlierTurnsRef.current
    prevLoadingEarlierTurnsRef.current = loadingEarlierTurns
    if (
      !storedTranscript
      || !loadingEarlierTurns
      || wasLoading
      || pendingPrependAnchorRef.current
      || readingAnchorRestorePending
      || followBottomRef.current
    ) {
      return
    }
    const element = scrollRef.current
    if (!element || !transcript) return
    pendingPrependAnchorRef.current = {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      anchor: captureTranscriptReadingAnchor(readingAnchorAgentId, element, source === 'acp') || null,
      transcript,
    }
  }, [loadingEarlierTurns, readingAnchorAgentId, readingAnchorRestorePending, source, storedTranscript, transcript])

  useLayoutEffect(() => {
    if (loading || !initialRevealReady || !transcript?.available || turns.length === 0) return
    const element = scrollRef.current
    if (!element) return
    if (handledFollowLatestSignalRef.current !== followLatestSignal) {
      handledFollowLatestSignalRef.current = followLatestSignal
      if (followLatestSignal && active && isPageActive()) {
        if (source === 'acp' && transcript?.includesLatest === false) returnToLatestAcpTranscript(agentId)
        followBottomRef.current = true
        stationaryScrollTopRef.current = null
        stickyJumpAnchorRef.current = null
        setReadingAnchorRestorePending(false)
        pendingPrependAnchorRef.current = null
        pendingReadingAnchorWriteRef.current = null
        userScrollGestureRef.current = false
        textSelectionGestureRef.current = false
        textSelectionHadRangeRef.current = false
      }
    }
    const previousRunway = turnRunwayArrivalRef.current
    const sessionId = transcript?.sessionId || ''
    const latestTurnIndex = turns.length - 1
    const latestTurnId = latestTurn?.id || ''
    const previousTurnId = latestTurnIndex > 0 ? (turns[latestTurnIndex - 1]?.id || '') : ''
    const latestTurnNode = element.querySelector<HTMLElement>('.code-agent-transcript-turn:last-of-type')
    const latestHasRunway = Boolean(latestTurnNode?.classList.contains('turn-focus-runway'))
    const runwayReady = progressTransportConnectedRef.current
      && active
      && isPageActive()
      && !loading
      && !effectiveLoadingOlder
      && !error
      && !awaitingInitialReveal
      && !awaitingAcpHistory
      && runtimeState !== 'connecting'
      && Boolean(transcript?.available)
    const isNewAppendedTurn = runwayReady
      && previousRunway.ready
      && previousRunway.sessionId === sessionId
      && previousRunway.latestTurnId !== ''
      && latestTurnId !== previousRunway.latestTurnId
      && previousTurnId === previousRunway.latestTurnId
    const hasTextSelection = hasTextSelectionWithin(element)
    if (isNewAppendedTurn && followBottomRef.current && !userScrollGestureRef.current
      && !textSelectionGestureRef.current && !hasTextSelection
      && !pendingPrependAnchorRef.current && !readingAnchorRestorePending
      && shouldApplyTurnFocusRunway(turns, latestTurnIndex, stickyTurnPromptEnabled)
      && focusRunwayTurnId !== latestTurnId) {
      element.style.removeProperty('--code-transcript-runway-height')
      setFocusRunwayTurnId(latestTurnId)
      // Commit the temporary geometry before consuming the arrival. The next
      // layout pass applies the existing send motion against its real height.
      return
    }
    const isNewAppendedRunwayTurn = isNewAppendedTurn && latestHasRunway
    turnRunwayArrivalRef.current = {
      sessionId,
      latestTurnId,
      ready: runwayReady,
    }
    if (!active || element.clientHeight <= 0 || element.scrollHeight <= 0) return
    if (textSelectionGestureRef.current || hasTextSelection) {
      if (hasTextSelection) {
        followBottomRef.current = false
        textSelectionHadRangeRef.current = true
      }
      return
    }
    const pendingAnchor = pendingPrependAnchorRef.current
    if (pendingAnchor) {
      if (effectiveLoadingOlder) return
      pendingPrependAnchorRef.current = null
      if (transcript !== pendingAnchor.transcript) {
        if (restoreTranscriptReadingAnchor(readingAnchorAgentId, element, pendingAnchor.anchor) !== 'restored') {
          element.scrollTop = Math.max(0, element.scrollHeight - pendingAnchor.scrollHeight + pendingAnchor.scrollTop)
        }
        if (!followBottomRef.current) stationaryScrollTopRef.current = element.scrollTop
        scheduleReadingAnchorSave(readingAnchorAgentId, element)
        setShowJumpToBottom(hasTranscriptContentBelow(element))
        syncStickyTurnPrompt(element)
        return
      }
    }
    if (userScrollGestureRef.current) return
    if (followBottomRef.current) {
      const prevScrollTop = scrollTopBeforeCommitRef.current ?? element.scrollTop
      stationaryScrollTopRef.current = null
      setReadingAnchorRestorePending(false)
      if (isNewAppendedRunwayTurn) fitAppendedTranscriptTurnRunway(element)
      element.scrollTop = element.scrollHeight
      const deltaY = element.scrollTop - prevScrollTop
      if (
        isNewAppendedRunwayTurn
        && deltaY > 24
        && typeof element.animate === 'function'
        && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        cancelRunwayPushAnimations()
        const shiftPx = Math.min(deltaY, Math.max(120, element.clientHeight))
        const durationMs = 260
        runwayPushAnimationUntilRef.current = performance.now() + durationMs
        const children = Array.from(element.children).filter(
          (node): node is HTMLElement => node instanceof HTMLElement && typeof node.animate === 'function',
        )
        const animations = children.map(child => child.animate(
          [
            { transform: `translateY(${shiftPx}px)` },
            { transform: 'translateY(0px)' },
          ],
          {
            duration: durationMs,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
        ))
        runwayPushAnimationsRef.current = animations
        const lastAnimation = animations[animations.length - 1]
        if (lastAnimation) {
          const settleAnimation = () => {
            if (runwayPushAnimationsRef.current === animations) {
              runwayPushAnimationsRef.current = []
              runwayPushAnimationUntilRef.current = 0
              syncStickyTurnPrompt(scrollRef.current)
            }
          }
          lastAnimation.onfinish = settleAnimation
          lastAnimation.oncancel = () => {
            if (runwayPushAnimationsRef.current === animations) {
              runwayPushAnimationsRef.current = []
              runwayPushAnimationUntilRef.current = 0
            }
          }
        }
      }
      clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
      setShowJumpToBottom(false)
      syncStickyTurnPrompt(element)
      window.requestAnimationFrame(() => {
        if (
          !followBottomRef.current
          || userScrollGestureRef.current
          || textSelectionGestureRef.current
          || hasTextSelectionWithin(element)
        ) return
        element.scrollTop = element.scrollHeight
        clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
        setShowJumpToBottom(false)
        syncStickyTurnPrompt(element)
        if (active && isPageActive()) onReadLatest?.()
      })
      return
    }
    if (!readingAnchorRestorePending) {
      if (stationaryScrollTopRef.current !== null) {
        element.scrollTop = stationaryScrollTopRef.current
        stationaryScrollTopRef.current = element.scrollTop
      }
      syncStickyTurnPrompt(element)
      setShowJumpToBottom(hasTranscriptContentBelow(element))
      return
    }
    const savedAnchor = readReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
    if (savedAnchor?.surface === 'chat' && savedAnchor.locator.childId) {
      const anchoredTurn = turns.find(turn => turn.id === savedAnchor.locator.id)
      const anchoredProcess = anchoredTurn?.processItems.some(item => item.id === savedAnchor.locator.childId)
      if (anchoredTurn && anchoredProcess
        && !openProcessTurnIds.has(anchoredTurn.id)
        && !element.querySelector(`[data-process-item-id="${CSS.escape(savedAnchor.locator.childId)}"]`)) {
        setOpenProcessTurnIds(current => new Set(current).add(anchoredTurn.id))
        return
      }
    }
    const restored = restoreTranscriptReadingAnchor(readingAnchorAgentId, element, savedAnchor)
    if (restored === 'restored') {
      storedAnchorPendingLoadRef.current = null
      setReadingAnchorRestorePending(false)
      stationaryScrollTopRef.current = element.scrollTop
      setShowJumpToBottom(hasTranscriptContentBelow(element))
      syncStickyTurnPrompt(element)
      return
    }
    if (
      storedTranscript
      && restored === 'missing'
      && transcript.hasMoreBefore
      && onLoadEarlierTurns
    ) {
      const pending = storedAnchorPendingLoadRef.current
      if (pending && pending.transcript === transcript) {
        if (effectiveLoadingOlder) {
          pending.sawLoading = true
          return
        }
        if (!pending.sawLoading) return
        // Earlier-page fetch finished (failed or empty) without changing transcript; exit cleanly.
        storedAnchorPendingLoadRef.current = null
      } else if (storedAnchorRestoreHopsRef.current < 4) {
        storedAnchorRestoreHopsRef.current += 1
        storedAnchorPendingLoadRef.current = { transcript, sawLoading: effectiveLoadingOlder }
        if (!effectiveLoadingOlder) onLoadEarlierTurns()
        return
      }
    }
    if (
      !storedTranscript
      && restored === 'missing'
      && transcript.hasMoreBefore
      && turnLimit < MAX_TRANSCRIPT_TURN_LIMIT
    ) {
      if (!loadingOlder) {
        setLoadingOlder(true)
        setTurnLimit(current => Math.min(
          MAX_TRANSCRIPT_TURN_LIMIT,
          current + (source === 'acp' ? ACP_TRANSCRIPT_TURN_PAGE_SIZE : TRANSCRIPT_TURN_PAGE_SIZE),
        ))
      }
      return
    }
    storedAnchorPendingLoadRef.current = null
    setReadingAnchorRestorePending(false)
    clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
    followBottomRef.current = true
    element.scrollTop = element.scrollHeight
    setShowJumpToBottom(false)
    syncStickyTurnPrompt(element)
    if (active && isPageActive()) onReadLatest?.()
  }, [active, agentId, awaitingAcpHistory, awaitingInitialReveal, cancelRunwayPushAnimations, effectiveLoadingOlder, error, focusRunwayTurnId, followLatestSignal, initialRevealReady, latestTurn?.id, loading, loadingOlder, onLoadEarlierTurns, onReadLatest, openProcessTurnIds, readingAnchorAgentId, readingAnchorRestorePending, runtimeState, scheduleReadingAnchorSave, source, stickyTurnPromptEnabled, storedTranscript, syncStickyTurnPrompt, transcript, turnLimit, turns])

  useLayoutEffect(() => {
    syncStickyTurnPrompt(scrollRef.current)
  }, [active, openProcessTurnIds, syncStickyTurnPrompt, transcript, viewportLayoutKey])

  useLayoutEffect(() => {
    const saved = widthChangeAnchorRef.current
    widthChangeAnchorRef.current = null
    const element = scrollRef.current
    if (!saved || !element || !active) return
    if (saved.follow) element.scrollTop = element.scrollHeight
    else if (saved.anchor) restoreTranscriptLayoutAnchor(element, saved.anchor)
    stationaryScrollTopRef.current = element.scrollTop
    scrollTopBeforeCommitRef.current = element.scrollTop
    scheduleReadingAnchorSave(readingAnchorAgentId, element)
    setShowJumpToBottom(hasTranscriptContentBelow(element))
    syncStickyTurnPrompt(element)
  }, [wideLayout, active, readingAnchorAgentId, scheduleReadingAnchorSave, syncStickyTurnPrompt])

  const hasObservedTurns = turns.length > 0
  useLayoutEffect(() => {
    if (!active || !transcript?.available || !hasObservedTurns || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const element = scrollRef.current
    if (!element) return undefined
    const observer = new ResizeObserver(() => {
      if (
        followBottomRef.current
        && !userScrollGestureRef.current
        && !textSelectionGestureRef.current
        && !hasTextSelectionWithin(element)
      ) {
        element.scrollTop = element.scrollHeight
        clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
        setShowJumpToBottom(false)
      } else if (
        stickyJumpAnchorRef.current
        && performance.now() <= stickyJumpAnchorRef.current.expiresAt
        && !userScrollGestureRef.current
        && !textSelectionGestureRef.current
        && !hasTextSelectionWithin(element)
      ) {
        if (scrollTranscriptToTurnStart(element, stickyJumpAnchorRef.current.turnId, isCompactViewport())) {
          stationaryScrollTopRef.current = element.scrollTop
        }
      }
      setShowJumpToBottom(hasTranscriptContentBelow(element))
      syncStickyTurnPrompt(element)
    })
    // Composer growth changes the viewport without changing any Turn's size.
    // Keep that geometry change under the same follow/reading intent guards.
    observer.observe(element)
    Array.from(element.children).forEach(child => observer.observe(child))
    const mutations = new MutationObserver(records => {
      for (const record of records) {
        record.removedNodes.forEach(node => { if (node instanceof Element) observer.unobserve(node) })
        record.addedNodes.forEach(node => { if (node instanceof Element) observer.observe(node) })
      }
    })
    // Only direct child replacement changes observation ownership. Streaming
    // text updates inside a Turn keep the same observer and observed elements.
    mutations.observe(element, { childList: true })
    return () => { mutations.disconnect(); observer.disconnect() }
  }, [active, hasObservedTurns, initialRevealReady, loading, readingAnchorAgentId, syncStickyTurnPrompt, transcript?.available])

  useEffect(() => {
    const element = scrollRef.current
    if (!active || !element) return undefined
    return () => {
      if (readingAnchorRestorePending || pendingPrependAnchorRef.current) return
      const anchor = captureTranscriptReadingAnchor(readingAnchorAgentId, element)
      if (anchor !== undefined) persistTranscriptReadingAnchor(readingAnchorAgentId, anchor)
    }
  }, [active, readingAnchorAgentId, readingAnchorRestorePending])

  useEffect(() => {
    onAvailabilityChange?.({
      loading,
      hasContent: Boolean(transcript?.available && turns.length > 0),
      available: Boolean(transcript?.available),
    })
  }, [loading, onAvailabilityChange, transcript?.available, turns.length])

  const handleOpenFile = useCallback((filePath: string, target?: WorkspaceFileOpenTarget) => (
    openWorkspaceFilePathRef.current?.(
      agentId || workspaceRootId || '',
      !target?.globalRoot ? rebaseWorkspaceRelativePath(filePath, workspaceRootSubpath) : filePath,
      {
        ...target,
        revealInTree: true,
        suppressSearchOnMiss: true,
      },
    )
  ), [agentId, workspaceRootId, workspaceRootSubpath])
  const copyTurnShareLink = useCallback((turnId: string, anchor: ShareNoticeAnchor) => {
    if (!onCopyReadOnlyShareLink) return
    const readingAnchor = encodeReadingAnchor({
      version: 1,
      surface: 'chat',
      resource: { kind: 'agent', id: readingAnchorAgentId },
      locator: { kind: 'message', id: turnId },
      position: { unit: 'fraction', value: 0 },
    })
    if (!readingAnchor) return onCopyReadOnlyShareLink(null, anchor)
    return onCopyReadOnlyShareLink({ kind: 'agent', agentId, readingAnchor }, anchor)
  }, [agentId, onCopyReadOnlyShareLink, readingAnchorAgentId])
  const fileLinkAccess = useMemo(() => {
    const ownerRootId = workspaceRootId || agentId
    return new FileLinkAccess(async (rootId, paths, signal) => {
      if (rootId !== ownerRootId && rootId !== GLOBAL_WORKSPACE_FILES_AGENT_ID) return { items: [] }
      if (rootId !== ownerRootId || !workspaceRootSubpath) {
        return requestWorkspace({ operation: 'file-link-access', rootId, paths }, { signal, timeoutMs: 2500 })
      }
      const originalsByRebased = new Map<string, string[]>()
      const rebasedPaths: string[] = []
      for (const original of paths) {
        const rebased = rebaseWorkspaceRelativePath(original, workspaceRootSubpath)
        const list = originalsByRebased.get(rebased)
        if (list) list.push(original)
        else {
          originalsByRebased.set(rebased, [original])
          rebasedPaths.push(rebased)
        }
      }
      const response = await requestWorkspace<{ items: Array<{ path: string; accessible: boolean }> }>(
        { operation: 'file-link-access', rootId, paths: rebasedPaths },
        { signal, timeoutMs: 2500 },
      )
      return {
        items: (response.items || []).flatMap(item => (
          (originalsByRebased.get(item.path) || [item.path]).map(path => ({ ...item, path }))
        )),
      }
    })
  }, [workspaceRootId, workspaceRootSubpath, agentId])
  useEffect(() => () => fileLinkAccess.clear(), [fileLinkAccess])
  const transcriptFileOpenContext = useMemo(() => ({
    fileLinkAccess,
    active,
    mediaActive: active && !videoPreview,
    onPreviewVideo: setVideoPreview,
    workspaceRootId: workspaceRootId || agentId,
    workspaceRootSubpath,
    agentId,
    workspaceRoot,
    allowGlobalExternal: !readOnly,
    onOpenFile: onOpenWorkspaceFilePath ? handleOpenFile : undefined,
  }), [agentId, handleOpenFile, onOpenWorkspaceFilePath, readOnly, workspaceRoot, workspaceRootId, workspaceRootSubpath, fileLinkAccess, active, videoPreview])
  useEffect(() => {
    if (!active || !workspaceRoot || !hasPatchResults) return undefined
    let cancelled = false
    const controller = new AbortController()
    const commitGitDiffState = (
      target: TranscriptGitDiffTarget,
      uncommittedPaths: ReadonlySet<string> | null,
    ) => {
      setGitDiffState(previous => {
        if (
          previous.owner === gitDiffOwner
          && previous.target.kind === target.kind
          && (
            previous.target.kind !== 'last-commit'
            || target.kind !== 'last-commit'
            || (previous.target.base === target.base && previous.target.head === target.head)
          )
          && (
            previous.uncommittedPaths === uncommittedPaths
            || (
              previous.uncommittedPaths !== null
              && uncommittedPaths !== null
              && previous.uncommittedPaths.size === uncommittedPaths.size
              && [...uncommittedPaths].every(entry => previous.uncommittedPaths!.has(entry))
            )
          )
        ) {
          return previous
        }
        return { owner: gitDiffOwner, target, uncommittedPaths }
      })
    }
    void fetchWorkspaceGitWorktrees(workspaceRootId || agentId, { signal: controller.signal })
      .then(async value => {
        if (cancelled) return
        if (value?.isGitRepo !== true) {
          commitGitDiffState(unavailableTranscriptGitDiffTarget, new Set())
          return
        }
        let target = workingCopyTranscriptGitDiffTarget
        let uncommittedPaths: ReadonlySet<string> | null = null
        try {
          const sources = await loadReviewComparisonSources(
            { root: workspaceRoot },
            { signal: controller.signal },
          )
          target = transcriptGitDiffTargetForRepository(sources)
          uncommittedPaths = transcriptUncommittedPathsForRepository(sources)
        } catch {
          if (cancelled || controller.signal.aborted) return
          // A repository without HEAD, or a transient comparison-source failure,
          // still supports the existing working-copy review path.
          try {
            const changes = await fetchWorkspaceChanges(workspaceRootId || agentId, {
              limit: 2000,
              signal: controller.signal,
            })
            uncommittedPaths = new Set(changes.items.flatMap(change => (
              change.previousPath ? [change.previousPath, change.path] : [change.path]
            )))
          } catch {
            // The Commit action stays hidden until current Git state is known.
          }
        }
        if (!cancelled) commitGitDiffState(target, uncommittedPaths)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [active, agentId, gitDiffOwner, gitDiffRefreshKey, hasPatchResults, workspaceRoot, workspaceRootId])
  const handleLoadProcessItemDetail = useCallback(async (itemId: string) => {
    const response = await fetch(appPath(
      `/api/agents/${encodeURIComponent(agentId)}/acp-tool-details/${encodeURIComponent(itemId)}`,
    ), { signal: AbortSignal.timeout(15_000) })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || unavailableCopyRef.current)
    return {
      detail: String(payload.detail || ''),
      collaborationMessage: typeof payload.collaborationMessage === 'string' ? payload.collaborationMessage : undefined,
      terminals: Array.isArray(payload.terminals) ? payload.terminals as AgentTranscriptTerminal[] : undefined,
      subagentTranscript: payload.subagentSession && typeof payload.subagentSession === 'object'
        ? projectAcpTranscript(payload.subagentSession, { maxTurns: 12 })
        : undefined,
    }
  }, [agentId])
  const handleLoadPatchChanges = useCallback((itemIds: string[]) => (
    loadAcpReviewPreview(agentId, itemIds)
  ), [agentId])
  const handleStopTerminal = useCallback(async (terminalId: string) => {
    const response = await fetch(appPath(
      `/api/agents/${encodeURIComponent(agentId)}/acp-terminals/${encodeURIComponent(terminalId)}/kill`,
    ), { method: 'POST' })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || 'Failed to stop command')
  }, [agentId])
  const handleInputTerminal = useCallback(async (terminalId: string, input: string) => {
    const response = await fetch(appPath(
      `/api/agents/${encodeURIComponent(agentId)}/acp-terminals/${encodeURIComponent(terminalId)}/input`,
    ), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || 'Failed to send terminal input')
  }, [agentId])
  const handleResizeTerminal = useCallback(async (terminalId: string, cols: number, rows: number) => {
    const response = await fetch(appPath(
      `/api/agents/${encodeURIComponent(agentId)}/acp-terminals/${encodeURIComponent(terminalId)}/resize`,
    ), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cols, rows }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || 'Failed to resize terminal')
  }, [agentId])
  const [backgroundStopState, setBackgroundStopState] = useState<{ epoch: string; stoppingId: string; error: string }>({
    epoch: '',
    stoppingId: '',
    error: '',
  })
  const stopBackgroundTask = useCallback(async (id: string) => {
    const epoch = transcript?.runtimeEpoch || ''
    setBackgroundStopState({ epoch, stoppingId: id, error: '' })
    try {
      const response = await fetch(appPath(
        `/api/agents/${encodeURIComponent(agentId)}/acp-background-tasks/${encodeURIComponent(id)}/cancel?runtimeEpoch=${encodeURIComponent(epoch)}`,
      ), { method: 'POST' })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error || response.statusText)
      }
      setBackgroundStopState(current => current.epoch === epoch && current.stoppingId === id
        ? { epoch, stoppingId: '', error: '' }
        : current)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      setBackgroundStopState(current => current.epoch === epoch
        ? { epoch, stoppingId: '', error: message }
        : current)
    }
  }, [agentId, transcript?.runtimeEpoch])
  const activeBackgroundStopState = backgroundStopState.epoch === (transcript?.runtimeEpoch || '') ? backgroundStopState : null
  const handleStopSubagent = useCallback(async (sessionId: string) => {
    const response = await fetch(appPath(
      `/api/agents/${encodeURIComponent(agentId)}/acp-subagents/${encodeURIComponent(sessionId)}/cancel`,
    ), { method: 'POST' })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : undefined)
  }, [agentId])
  const requestOlderTurns = useCallback((element: HTMLDivElement) => {
    if (storedTranscript) {
      if (!onLoadEarlierTurns || !transcript?.hasMoreBefore || effectiveLoadingOlder) return
      followBottomRef.current = false
      stationaryScrollTopRef.current = element.scrollTop
      pendingPrependAnchorRef.current = {
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        anchor: captureTranscriptReadingAnchor(readingAnchorAgentId, element, source === 'acp') || null,
        transcript,
      }
      onLoadEarlierTurns()
      return
    }
    if (
      !transcript?.hasMoreBefore ||
      loadingOlder ||
      turnLimit >= MAX_TRANSCRIPT_TURN_LIMIT
    ) {
      return
    }
    followBottomRef.current = false
    stationaryScrollTopRef.current = element.scrollTop
    pendingPrependAnchorRef.current = {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      anchor: captureTranscriptReadingAnchor(readingAnchorAgentId, element, source === 'acp') || null,
      transcript,
    }
    setLoadingOlder(true)
    setTurnLimit(current => {
      const pageSize = source === 'acp'
        ? ACP_TRANSCRIPT_TURN_PAGE_SIZE
        : TRANSCRIPT_TURN_PAGE_SIZE
      const next = Math.min(MAX_TRANSCRIPT_TURN_LIMIT, current + pageSize)
      if (next === current) {
        setLoadingOlder(false)
      }
      return next
    })
  }, [effectiveLoadingOlder, loadingOlder, onLoadEarlierTurns, readingAnchorAgentId, source, storedTranscript, transcript, turnLimit])
  useEffect(() => {
    if (!active || source !== 'acp') return
    if (questionPresentation.reveal !== questionNavigation.current.reveal) {
      questionNavigation.current = { reveal: questionPresentation.reveal, requestId: pendingElicitations?.[0]?.requestId || '', done: false }
    }
    const navigation = questionNavigation.current
    if (navigation.done || !navigation.requestId || loading || loadingOlder || error) return
    if (turns.some(turn => turn.processItems.some(item => item.question?.requestId === navigation.requestId))) {
      const element = scrollRef.current
      const target = element && [...element.querySelectorAll<HTMLElement>('[data-request-id]')]
        .find(candidate => candidate.dataset.requestId === navigation.requestId)
      if (!element || !target) return
      followBottomRef.current = false
      setReadingAnchorRestorePending(false)
      pendingPrependAnchorRef.current = null
      target.scrollIntoView({ block: 'center' })
      stationaryScrollTopRef.current = element.scrollTop
      setShowJumpToBottom(hasTranscriptContentBelow(element))
      scheduleReadingAnchorSave(readingAnchorAgentId, element)
      target.querySelector<HTMLElement>('[data-testid="code-acp-questions"]')?.focus({ preventScroll: true })
      navigation.done = true
      return
    }
    if (transcript?.hasMoreBefore && turnLimit < MAX_TRANSCRIPT_TURN_LIMIT && scrollRef.current) {
      requestOlderTurns(scrollRef.current)
    } else {
      navigation.done = true
      setError(copy.questionLocateFailed)
    }
  }, [active, source, questionPresentation.reveal, pendingElicitations, loading, loadingOlder, error, turns, transcript?.hasMoreBefore, turnLimit, requestOlderTurns, copy.questionLocateFailed, scheduleReadingAnchorSave, readingAnchorAgentId])
  useEffect(() => { questionNavigation.current = { reveal: 0, requestId: '', done: true } }, [agentId])
  const touchStartYRef = useRef<number | null>(null)
  const handleTouchStart = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = event.touches?.[0]?.clientY ?? null
    markUserScrollGesture()
  }, [markUserScrollGesture])
  const handleTouchMove = useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    markUserScrollGesture()
    const startY = touchStartYRef.current
    const currentY = event.touches?.[0]?.clientY
    const element = scrollRef.current
    if (
      startY !== null
      && currentY !== undefined
      && currentY - startY >= 36
      && element
      && element.scrollTop <= TRANSCRIPT_LOAD_MORE_THRESHOLD
    ) {
      touchStartYRef.current = currentY
      requestOlderTurns(element)
    }
  }, [markUserScrollGesture, requestOlderTurns])
  const handleTouchEnd = useCallback(() => {
    touchStartYRef.current = null
    finishUserScrollGesture()
  }, [finishUserScrollGesture])
  const handleScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    const hasTextSelection = hasTextSelectionWithin(element)
    if (pendingPrependAnchorRef.current && !userScrollGestureRef.current && !hasTextSelection) {
      return
    }
    if (readingAnchorRestorePending && !userScrollGestureRef.current && !hasTextSelection) {
      return
    }
    setReadingAnchorRestorePending(false)
    if (hasTextSelection) {
      followBottomRef.current = false
      textSelectionHadRangeRef.current = true
      scheduleReadingAnchorSave(readingAnchorAgentId, element)
      syncStickyTurnPrompt(element)
      return
    }
    const nearBottom = isTranscriptNearBottom(element)
    if (userScrollGestureRef.current) {
      followBottomRef.current = isTranscriptAtBottom(element)
      shrinkTranscriptTurnRunway(element)
      stationaryScrollTopRef.current = followBottomRef.current ? null : element.scrollTop
      if (pendingPrependAnchorRef.current) {
        if (followBottomRef.current) {
          pendingPrependAnchorRef.current = null
        } else {
          pendingPrependAnchorRef.current = {
            ...pendingPrependAnchorRef.current,
            scrollTop: element.scrollTop,
            scrollHeight: element.scrollHeight,
            anchor: captureTranscriptReadingAnchor(readingAnchorAgentId, element, source === 'acp') || null,
          }
        }
      }
    }
    if (followBottomRef.current) clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
    else {
      if (element.clientHeight > 0 && element.scrollHeight > 0) {
        stationaryScrollTopRef.current = element.scrollTop
      }
      scheduleReadingAnchorSave(readingAnchorAgentId, element)
    }
    setShowJumpToBottom(hasTranscriptContentBelow(element))
    syncStickyTurnPrompt(element)
    if (active && nearBottom && isPageActive()) onReadLatest?.()
    // Returning to latest or resizing can put a short page near its top.
    // Only a user scroll may navigate back into history from that position.
    if (userScrollGestureRef.current && element.scrollTop <= TRANSCRIPT_LOAD_MORE_THRESHOLD) requestOlderTurns(element)
  }, [active, onReadLatest, readingAnchorAgentId, readingAnchorRestorePending, requestOlderTurns, scheduleReadingAnchorSave, source, syncStickyTurnPrompt])
  const handleWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    markUserScrollGesture()
    finishUserScrollGesture()
    if (event.deltaY >= 0) return
    const element = scrollRef.current
    if (!element || element.scrollTop > TRANSCRIPT_LOAD_MORE_THRESHOLD) return
    requestOlderTurns(element)
  }, [finishUserScrollGesture, markUserScrollGesture, requestOlderTurns])
  const handleTranscriptKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
    const isScrollKey = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
    if (!isScrollKey) return
    const target = event.target
    if (target instanceof Element) {
      if (target.closest('input, textarea, select, video, audio, [contenteditable="true"]')) return
      if (event.key === ' ' && target.closest('button, summary, a, [role="button"]')) return
    }
    markUserScrollGesture()
    finishUserScrollGesture()
    if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') {
      const element = scrollRef.current
      if (element && element.scrollTop <= TRANSCRIPT_LOAD_MORE_THRESHOLD) {
        requestOlderTurns(element)
      }
    }
  }, [finishUserScrollGesture, markUserScrollGesture, requestOlderTurns])
  const handleDisclosureActivation = useCallback((target: EventTarget | null) => {
    const element = scrollRef.current
    if (!(target instanceof Element) || !element) return
    const disclosure = target.closest('summary, button[aria-expanded], [role="button"][aria-expanded]')
    if (!disclosure || !element.contains(disclosure) || disclosure.matches(':disabled')) return
    // A disclosure is reading intent. Pause following before the child changes
    // layout, so neither the layout effect nor ResizeObserver can pull it down.
    userScrollGestureRef.current = false
    followBottomRef.current = false
    stationaryScrollTopRef.current = element.scrollTop
    setReadingAnchorRestorePending(false)
    pendingPrependAnchorRef.current = null
    window.requestAnimationFrame(() => {
      if (scrollRef.current !== element || !element.isConnected || followBottomRef.current) return
      stationaryScrollTopRef.current = element.scrollTop
      scheduleReadingAnchorSave(readingAnchorAgentId, element)
      setShowJumpToBottom(hasTranscriptContentBelow(element))
    })
  }, [readingAnchorAgentId, scheduleReadingAnchorSave])
  const handleTranscriptPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType === 'touch') return
    const target = event.target
    if (
      target instanceof Element
      && target.closest('button, a, input, textarea, select, summary, video, audio, [role="button"]')
    ) {
      return
    }
    markUserScrollGesture()
    // Pointer down starts before Selection becomes non-collapsed. Lock now so
    // an ACP refresh cannot jump to the bottom during that first drag frame.
    textSelectionGestureRef.current = true
  }, [markUserScrollGesture])
  const sessionGoal = active && source === 'acp' ? transcript?.goal ?? null : null
  useEffect(() => { onGoalChange?.(sessionGoal) }, [sessionGoal, onGoalChange])
  useEffect(() => () => { onGoalChange?.(null) }, [onGoalChange])
  const sessionPlan = source === 'acp' ? transcript?.plan : undefined
  const activePlan = active
    && turns[turns.length - 1]?.status === 'inProgress'
    && sessionPlan?.status !== 'completed'
    ? sessionPlan
    : undefined
  useEffect(() => {
    onActivePlanChange?.(activePlan)
  }, [activePlan, onActivePlanChange])
  useEffect(() => () => {
    onActivePlanChange?.(undefined)
  }, [onActivePlanChange])
  const [turnCheckpoints, setTurnCheckpoints] = useState<TurnCheckpointItem[]>([])
  const [checkpointModalId, setCheckpointModalId] = useState<string | null>(null)
  const [checkpointRefreshNonce, setCheckpointRefreshNonce] = useState(0)
  const isTranscriptWorking = transcript?.state === 'working'
  useEffect(() => { setVideoPreview(null) }, [agentId, active])
  useEffect(() => {
    setImagePreview(null)
    setCheckpointModalId(null)
  }, [agentId])
  useEffect(() => {
    if (source !== 'acp' || !agentId || isTranscriptWorking) return undefined
    const controller = new AbortController()
    void fetchAgentTurnCheckpoints(agentId, controller.signal)
      .then(items => {
        if (!controller.signal.aborted) setTurnCheckpoints(items)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [agentId, checkpointRefreshNonce, isTranscriptWorking, source, turns.length])
  const handleOpenCheckpointModal = useCallback((checkpointId: string) => {
    setCheckpointModalId(checkpointId)
  }, [])
  const handleCheckpointRestored = useCallback(() => {
    setCheckpointRefreshNonce(value => value + 1)
  }, [])
  const handleToggleProcess = useCallback((turnId: string) => {
    setOpenProcessTurnIds(current => {
      const next = new Set(current)
      if (next.has(turnId)) next.delete(turnId)
      else next.add(turnId)
      return next
    })
  }, [])
  const handleJumpToBottom = useCallback(() => {
    if (source === 'acp' && transcript?.includesLatest === false) returnToLatestAcpTranscript(agentId)
    const element = scrollRef.current
    followBottomRef.current = true
    stationaryScrollTopRef.current = null
    stickyJumpAnchorRef.current = null
    setReadingAnchorRestorePending(false)
    pendingPrependAnchorRef.current = null
    pendingReadingAnchorWriteRef.current = null
    userScrollGestureRef.current = false
    textSelectionGestureRef.current = false
    textSelectionHadRangeRef.current = false
    // This control is an explicit catch-up action. A smooth animation can be
    // interrupted by a transcript refresh and leave the reader above the
    // newest turn, so move the viewport synchronously instead.
    if (element) element.scrollTop = element.scrollHeight
    clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
    setShowJumpToBottom(false)
    syncStickyTurnPrompt(element)
    onReadLatest?.()
  }, [agentId, source, syncStickyTurnPrompt, transcript?.includesLatest, onReadLatest, readingAnchorAgentId])
  const handleJumpToStickyTurnStart = useCallback(() => {
    const element = scrollRef.current
    if (!element || !stickyTurnPrompt) return
    cancelRunwayPushAnimations()
    const targetTurnId = stickyTurnPrompt.turnId
    const compact = isCompactViewport()
    stickyJumpAnchorRef.current = { turnId: targetTurnId, expiresAt: performance.now() + 250 }
    if (!scrollTranscriptToTurnStart(element, targetTurnId, compact)) return
    const syncAfterJump = () => {
      const atBottom = isTranscriptAtBottom(element)
      followBottomRef.current = atBottom
      stationaryScrollTopRef.current = atBottom ? null : element.scrollTop
      setReadingAnchorRestorePending(false)
      pendingPrependAnchorRef.current = null
      userScrollGestureRef.current = false
      textSelectionGestureRef.current = false
      textSelectionHadRangeRef.current = false
      if (atBottom) clearReadingAnchor(readingAnchorAgentKey(readingAnchorAgentId, 'chat'))
      else scheduleReadingAnchorSave(readingAnchorAgentId, element)
      setShowJumpToBottom(hasTranscriptContentBelow(element))
      syncStickyTurnPrompt(element)
    }
    syncAfterJump()
  }, [cancelRunwayPushAnimations, readingAnchorAgentId, scheduleReadingAnchorSave, stickyTurnPrompt, syncStickyTurnPrompt])
  useLayoutEffect(() => {
    if (handledFollowLatestSignalRef.current === followLatestSignal) return
    handledFollowLatestSignalRef.current = followLatestSignal
    // Consume hidden requests too: returning to an Agent must not replay an
    // earlier send over a newer reading position.
    if (!followLatestSignal || !active || !isPageActive()) return
    handleJumpToBottom()
  }, [active, followLatestSignal, handleJumpToBottom])
  const handleTranscriptRetry = useCallback(() => {
    if (source === 'acp') {
      refreshAcpTranscriptSession(agentId, true)
      return
    }
    transcriptRefreshRef.current?.()
  }, [agentId, source])

  const modelChanges = transcript?.modelChanges || []
  const modelChangeNotes = (afterTurnId: string) => modelChanges.filter(change => (
    change.status === 'ready'
      ? change.afterTurnId === afterTurnId && (afterTurnId || !transcript?.hasMoreBefore)
      : !afterTurnId
  )).map(change => (
    <TranscriptBoundary key={change.id} testId="code-agent-transcript-model-change">
      <span>{copy.agentTranscriptModelChanged}: {change.from.name || change.from.id} → {change.to.name || change.to.id}
        {change.status === 'unavailable' ? ` · ${copy.agentTranscriptModelBoundaryUnavailable}` : ''}</span>
    </TranscriptBoundary>
  ))
  const hasModelChanges = modelChanges.length > 0
  const hasOutbox = !readOnly && outbox && (outbox.submissions.length > 0 || Boolean(outbox.pendingFollowUp?.messages.length || outbox.awaitingTranscript?.length))
  const pendingMessages = hasOutbox ? <TranscriptOutbox outbox={outbox} turns={turns} copy={copy} /> : null
  const hasModelBoundaryAfter = (turnId: string) => modelChanges.some(change => (
    change.status === 'ready' && change.afterTurnId === turnId
  ))
  const forkOriginNote = forkedFromAgent || transcript?.forkOrigin ? (
    <TranscriptBoundary testId="code-agent-transcript-fork-origin">
      <ForkGlyph />
      <span>{transcript?.forkOrigin?.status === 'ready'
        ? copy.agentTranscriptForkedFromAgent
        : copy.agentTranscriptForkBoundaryUnavailable}</span>
    </TranscriptBoundary>
  ) : null
  const showStickyTurnPrompt = Boolean(
    stickyTurnPrompt
    && !error
    && !loading
    && !awaitingAcpHistory
    && !awaitingInitialReveal
    && !readingAnchorRestorePending,
  )

  return (
    <ImageCopyContext.Provider value={copy}>
    <TranscriptImagePreviewContext.Provider value={openImagePreview}>
      <TranscriptFileOpenContext.Provider value={transcriptFileOpenContext}>
      <TranscriptAgentLinks references={transcript?.nativeAgentReferences} epoch={transcript?.parentRuntimeEpoch} agentId={agentId} copy={copy}
        live={!error && ['idle', 'working', 'waiting-for-permission', 'waiting-for-input', 'interrupting'].includes(runtimeState)}>
      <AcpQuestionContext.Provider value={{ agentId, requests: pendingElicitations || [] }}>
      <div
        className={`code-agent-transcript ${wideLayout ? 'wide-layout' : ''} ${stickyTurnPromptEnabled ? 'sticky-turn-enabled' : ''} ${showStickyTurnPrompt ? 'has-sticky-turn' : ''}`}
        data-testid="code-agent-transcript"
      >
      {error ? (
        <div
          className="code-agent-transcript-state code-agent-transcript-load-error"
          data-testid="code-agent-transcript-load-error"
          role="alert"
        >
          <span>{error}</span>
          <button type="button" onClick={handleTranscriptRetry}>{copy.retry}</button>
          {pendingMessages}
        </div>
      ) : showFreshAcpEmpty && !transcript?.forkOrigin && !hasModelChanges && !hasOutbox ? (
        <div className="code-agent-transcript-blank" role="status">{copy.agentTranscriptEmpty}</div>
      ) : ((loading && !turns.length) || awaitingAcpHistory || awaitingInitialReveal) && !hasOutbox ? (
        <div className="code-agent-transcript-state subtle">
          {runtimeState === 'connecting' && !expectHistory
            ? copy.agentChatStarting
            : copy.agentTranscriptSyncing}
        </div>
      ) : !transcript?.available && !transcript?.forkOrigin && !hasModelChanges && !hasOutbox ? (
        <div className="code-agent-transcript-blank" role="status">{copy.agentTranscriptEmpty}</div>
      ) : turns.length === 0 && !transcript?.forkOrigin && !hasModelChanges && !hasOutbox ? (
        <div className="code-agent-transcript-blank" role="status">{copy.agentTranscriptEmpty}</div>
      ) : (
        <div
          className="code-agent-transcript-scroll"
          data-testid="code-agent-transcript-scroll"
          ref={scrollRef}
          style={readingAnchorRestorePending ? { visibility: 'hidden' } : undefined}
          onClickCapture={event => handleDisclosureActivation(event.target)}
          onKeyDownCapture={event => {
            if (event.key === 'Enter' || event.key === ' ') handleDisclosureActivation(event.target)
            handleTranscriptKeyDown(event)
          }}
          onPointerDown={handleTranscriptPointerDown}
          onScroll={handleScroll}
          onWheel={handleWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          {beforeTurns}
          {forkOriginNote && (!transcript?.forkOrigin || transcript.forkOrigin.status !== 'ready'
            || !transcript.forkOrigin.afterTurnId) ? forkOriginNote : null}
          {modelChangeNotes('')}
          {turns.map((turn, index) => {
            const processOpen = openProcessTurnIds.has(turn.id)
            const previousTurnId = turns[index - 1]?.id || ''
            const hasBoundaryBefore = index > 0 && (
              hasModelBoundaryAfter(previousTurnId)
              || (transcript?.forkOrigin?.status === 'ready' && transcript.forkOrigin.afterTurnId === previousTurnId)
            )
            const turnFocusRunway = focusRunwayTurnId === turn.id && shouldApplyTurnFocusRunway(
              turns,
              index,
              stickyTurnPromptEnabled,
              hasBoundaryBefore,
            )
            return (
              <Fragment key={turn.id}>
                <LocalErrorBoundary
                  label="transcript turn"
                  resetKey={transcriptTurnResetKey(turn)}
                  fallback={(_error, retry) => (
                    <article className="code-agent-transcript-turn" data-turn-id={turn.id}>
                      <TranscriptLocalErrorFallback
                        copy={copy}
                        onRetry={retry}
                        testId="code-agent-transcript-turn-render-error"
                      />
                    </article>
                  )}
                >
                  <LocalRenderFault surface="transcript-turn" identity={turn.id}>
                    <StableAgentTranscriptTurnView
                      turn={turn}
                      peerContinued={!hasModelBoundaryAfter(turns[index - 1]?.id || '') && transcript?.forkOrigin?.afterTurnId !== turns[index - 1]?.id && continuesPeerMessageGroup(turns[index - 1], turn)}
                      peerHasNext={!hasModelBoundaryAfter(turn.id) && transcript?.forkOrigin?.afterTurnId !== turn.id && continuesPeerMessageGroup(turn, turns[index + 1])}
                      turnFocusRunway={turnFocusRunway}
                      copy={copy}
                      onOpenFile={onOpenWorkspaceFilePath ? handleOpenFile : undefined}
                      onOpenUrlInFarming={onOpenUrlInFarming}
                      workspaceRoot={workspaceRoot}
                      clockActive={active}
                      processOpen={processOpen}
                      groupProcessActions={groupProcessActions}
                      source={source}
                      onToggleProcess={handleToggleProcess}
                      onLoadProcessItemDetail={liveAcp ? handleLoadProcessItemDetail : undefined}
                      onLoadPatchChanges={liveAcp ? handleLoadPatchChanges : undefined}
                      onReviewAndCommit={source === 'acp' ? onReviewAndCommit : undefined}
                      gitDiffTarget={turn.processItems.some(isPatchResultItem) ? gitDiffTarget : unavailableTranscriptGitDiffTarget}
                      uncommittedPaths={turn.processItems.some(isPatchResultItem) ? uncommittedPaths : null}
                      onStopTerminal={liveAcp ? handleStopTerminal : undefined}
                      onInputTerminal={liveAcp ? handleInputTerminal : undefined}
                      onResizeTerminal={liveAcp ? handleResizeTerminal : undefined}
                      onStopSubagent={liveAcp ? handleStopSubagent : undefined}
                      subagentStates={transcript?.codexSubagents?.agents ?? EMPTY_SUBAGENT_STATES}
                      openCollaborationActivityIds={openCollaborationActivityIds}
                      setOpenCollaborationActivityIds={setOpenCollaborationActivityIds}
                      awaitedTasks={index === turns.length - 1 ? transcript?.awaitedTasks : undefined}
                      onInterruptTurn={active && transcript?.state === 'working' && transcript.canCancel ? onInterruptTurn : undefined}
                      detachedTasks={index === turns.length - 1 ? transcript?.detachedTasks : undefined}
                      scheduledTasks={index === turns.length - 1 ? transcript?.scheduledTasks : undefined}
                      scheduledTaskCount={index === turns.length - 1 ? transcript?.scheduledTaskCount : undefined}
                      nextWakeAt={index === turns.length - 1 ? transcript?.nextWakeAt : undefined}
                      stoppingBackgroundTask={index === turns.length - 1 ? activeBackgroundStopState?.stoppingId || '' : ''}
                      onStopBackgroundTask={!readOnly && liveAcp && transcript?.runtimeEpoch ? stopBackgroundTask : undefined}
                      detachedCommands={index === turns.length - 1 ? transcript?.detachedCommands : undefined}
                      backgroundCommands={index === turns.length - 1 ? transcript?.backgroundCommands : undefined}
                      syncingLiveTurn={
                        source === 'acp'
                        && index === turns.length - 1
                        && runtimeState === 'working'
                        && transcript?.state !== 'working'
                        && transcript?.includesLatest !== false
                      }
                      showLiveActivity={
                        source === 'acp'
                        && index === turns.length - 1
                        && turn.status === 'inProgress'
                        && transcript?.state === 'working'
                      }
                      onFork={index === latestSettledTurnIndex ? onForkLatest : undefined}
                      onShare={onCopyReadOnlyShareLink ? copyTurnShareLink : undefined}
                      checkpoint={
                        turnCheckpoints.find(cp => cp.turnHandle && cp.turnHandle === turn.id)
                        ?? (index === latestSettledTurnIndex ? turnCheckpoints[0] : undefined)
                      }
                      onOpenCheckpoint={turnCheckpoints.length > 0 ? handleOpenCheckpointModal : undefined}
                    />
                  </LocalRenderFault>
                </LocalErrorBoundary>
                {transcript?.forkOrigin?.status === 'ready'
                  && transcript.forkOrigin.afterTurnId === turn.id ? forkOriginNote : null}
                {modelChangeNotes(turn.id)}
              </Fragment>
            )
          })}
          {activeBackgroundStopState?.error ? (
            <div className="code-agent-transcript-background-stop-error" role="alert" data-testid="code-background-stop-error">
              {activeBackgroundStopState.error}
            </div>
          ) : null}
          {pendingMessages}
        </div>
      )}
      {readingAnchorRestorePending && !loading && !awaitingInitialReveal && turns.length > 0 && !error ? (
        <div className="code-agent-transcript-state code-agent-transcript-restoring subtle" role="status">
          {copy.agentTranscriptSyncing}
        </div>
      ) : null}
      {showStickyTurnPrompt && stickyTurnPrompt ? (
        <div className="code-agent-transcript-sticky-turn-wrap">
          <button
            type="button"
            className={`code-agent-transcript-sticky-turn ${(stickyTurnPrompt.images?.length ?? 0) > 0 ? 'has-images' : ''}`}
            data-testid="code-agent-transcript-sticky-turn"
            data-turn-id={stickyTurnPrompt.turnId}
            aria-label={`${copy.agentTranscriptJumpToTurnStart}: ${stickyTurnPrompt.summary}`}
            title={copy.agentTranscriptJumpToTurnStart}
            onClick={handleJumpToStickyTurnStart}
          >
            {stickyTurnPrompt.images && stickyTurnPrompt.images.length > 0 ? (
              <span
                className="code-agent-transcript-sticky-turn-images"
                data-testid="code-agent-transcript-sticky-turn-images"
              >
                {stickyTurnPrompt.images.map(image => (
                  <img
                    key={image.id}
                    className="code-agent-transcript-sticky-turn-image"
                    src={image.url}
                    alt={image.alt || 'Image'}
                  />
                ))}
              </span>
            ) : null}
            {(stickyTurnPrompt.text ?? stickyTurnPrompt.summary) ? (
              <span className="code-agent-transcript-sticky-turn-text">
                {stickyTurnPrompt.text ?? stickyTurnPrompt.summary}
              </span>
            ) : null}
          </button>
        </div>
      ) : null}
      {showJumpToBottom || transcript?.includesLatest === false ? (
        <button
          type="button"
          className="code-agent-transcript-jump-bottom"
          data-testid="code-agent-transcript-jump-bottom"
          aria-label="Jump to latest chat"
          onClick={handleJumpToBottom}
        >
          <ArrowDownGlyph />
        </button>
      ) : null}
      </div>
      {selectionAction ? createPortal(
        <div
          className="code-agent-transcript-selection-actions"
          data-testid="code-agent-transcript-selection-actions"
          ref={selectionToolbarRef}
          style={{ visibility: 'hidden' }}
          role="toolbar"
          aria-label={copy.quoteSelection}
          onPointerDown={event => {
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          <button type="button" onClick={() => applySelection('chat')}>{copy.quoteSelection}</button>
          {onQuoteSelectionInParent ? <button type="button" onClick={() => applySelection('parent')}>{copy.quoteInParent}</button> : null}
          {onQuoteSelectionInSubagent ? (
            <button type="button" onClick={() => applySelection('subagent')}>{copy.askInSubagent}</button>
          ) : null}
        </div>,
        document.body,
      ) : null}
      {active && videoPreview && <TranscriptVideoViewer preview={videoPreview} copy={copy} onClose={() => setVideoPreview(null)} />}
      {(() => {
        const activeImage = imagePreview ? imagePreview.items[imagePreview.index] ?? null : null
        if (!imagePreview || !activeImage) return null
        return (
          <ImageViewerDialog
            src={activeImage.url}
            title={activeImage.label}
            closeLabel="Close image preview"
            testId="code-agent-transcript-image-overlay"
            onClose={closeImagePreview}
            returnFocusRef={imagePreviewTriggerRef}
            actions={imagePreview.items.length > 1 ? (
              <div className="code-content-toolbar" onClick={event => event.stopPropagation()}>
                <span className="code-content-viewer-counter" data-testid="code-agent-transcript-image-counter">
                  {imagePreview.index + 1} / {imagePreview.items.length}
                </span>
                <button
                  type="button"
                  data-testid="code-agent-transcript-image-prev"
                  aria-label="Previous image"
                  title="Previous image"
                  disabled={imagePreview.index <= 0}
                  onClick={event => {
                    event.stopPropagation()
                    stepImagePreview(-1)
                  }}
                >
                  <ChevronLeftGlyph />
                </button>
                <button
                  type="button"
                  data-testid="code-agent-transcript-image-next"
                  aria-label="Next image"
                  title="Next image"
                  disabled={imagePreview.index >= imagePreview.items.length - 1}
                  onClick={event => {
                    event.stopPropagation()
                    stepImagePreview(1)
                  }}
                >
                  <ChevronRightGlyph />
                </button>
              </div>
            ) : undefined}
          />
        )
      })()}
      {checkpointModalId && turnCheckpoints.length > 0 ? (
        <AgentTurnCheckpointModal
          agentId={agentId}
          checkpoints={turnCheckpoints}
          initialCheckpointId={checkpointModalId}
          agentBusy={isTranscriptWorking}
          copy={copy}
          onClose={() => setCheckpointModalId(null)}
          onRestored={handleCheckpointRestored}
        />
      ) : null}
      </AcpQuestionContext.Provider>
      </TranscriptAgentLinks>
      </TranscriptFileOpenContext.Provider>
    </TranscriptImagePreviewContext.Provider>
    </ImageCopyContext.Provider>
  )
}

function TranscriptBoundary({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="code-agent-transcript-boundary" data-testid={testId} role="note">
      <span aria-hidden="true" />
      <span className="code-agent-transcript-boundary-label">{children}</span>
      <span aria-hidden="true" />
    </div>
  )
}
