import type { AgentGoal } from '../../../shared/agent-goal'
import { memo, useCallback, useLayoutEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { Agent } from '@/types/agent'
import { isAcpRuntime } from '@/lib/agent-runtime'
import type { TerminalPathOpenTarget } from '@/lib/terminal-session-pool'
import type { WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import type { WorkspaceShareTarget } from '@/lib/workspace-share-target'
import { AgentTerminalPane } from '../AgentTerminalPane'
import { ChatBubblesGlyph, HorizontalExpandGlyph, TerminalSquareGlyph } from '../IconGlyphs'
import { AcpTranscriptPane } from './acp/AcpTranscriptPane'
import type { TranscriptOutboxProps } from './acp/TranscriptOutbox'
import type { AgentTranscriptProcessItem } from './acp/acp-entry-projection'
import { canForkAgentConversation, canSwitchAgentRuntime, supportsAgentRuntimeSwitch } from './capabilities'
import { isAgentTurnActive } from './agent-working-state'
import type { CodeCopy } from './copy'
import type { ShareNoticeAnchor } from './share-notice'
import { resumedAgentSessionSourceIdentity } from './session-display'
import { toggleChatWideLayout, useChatWideLayout } from './useChatWideLayout'

type TerminalFollowState = {
  following: boolean
  hasUnreadOutput: boolean
}

interface AgentWorkPaneProps {
  origin?: ReactNode
  outbox?: TranscriptOutboxProps
  readOnly: boolean
  onInterruptTurn?: () => void
  agent: Agent
  mounted: boolean
  active: boolean
  runtimeSwitchVisible: boolean
  terminalActivity?: ReactNode
  chatActivity?: { trigger: ReactNode; panel: ReactNode }
  viewportLayoutKey: string
  switching: boolean
  switchingKind: 'permission' | 'runtime' | null
  focusSignal: number
  followLatestSignal: number
  stickyTurnPromptEnabled?: boolean
  onActivate: (agentId: string, options?: { focusTerminal?: boolean }) => void
  onSessionOutput: (agentId: string, handler: (data: string, replace?: boolean, outputSeq?: number | null, runtimeEpoch?: string, stateRevision?: number | null, cols?: number, rows?: number, kind?: 'output' | 'resize' | 'clear') => void) => () => void
  onOpenPath?: (agentId: string, target: TerminalPathOpenTarget) => void
  onResolvePath?: (agentId: string, target: TerminalPathOpenTarget) => Promise<TerminalPathOpenTarget | null> | TerminalPathOpenTarget | null
  onSearchTerminalWord?: (agentId: string, query: string) => void
  onOpenWorkspaceFilePath?: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  onCopyReadOnlyShareLink?: (target: WorkspaceShareTarget | null, anchor: ShareNoticeAnchor) => Promise<void> | void
  onOpenUrlInFarming?: (agentId: string, url: string) => void
  onFollowOutputChange?: (agentId: string, state: TerminalFollowState) => void
  onReadLatest?: (agentId: string, readCut?: { runtimeEpoch: string; outputSeq: number } | null) => void
  onResumeStoppedAgent?: (agentId: string) => void
  onArchiveStoppedAgent?: (agentId: string) => void
  onRuntimeModeChange?: (agentId: string, mode: 'terminal' | 'chat') => void
  onForkAgent?: (
    agentId: string,
    mode: 'same-worktree' | 'new-worktree',
    options?: { targetRuntime?: 'chat'; expectedRevision?: number }
  ) => Promise<void> | void
  onReviewAndCommit?: (agentId: string) => void
  onGoalChange?: (agentId: string, goal: AgentGoal | null) => void
  onActivePlanChange?: (agentId: string, plan: AgentTranscriptProcessItem | undefined) => void
  onQuoteSelection?: (agentId: string, text: string) => void
  onQuoteSelectionInSubagent?: (agentId: string, text: string) => void
  copy: CodeCopy
}

export function agentWorkPaneModeStorageIdentity(agent: Agent) {
  return agent.restartedFromAgentIds?.[0] || agent.id
}

export function ChatWidthToggle({ copy }: { copy: CodeCopy }) {
  const wideLayout = useChatWideLayout()
  const label = wideLayout ? copy.chatStandardWidth : copy.chatWideWidth
  return <button type="button" className={`code-chat-width-toggle ${wideLayout ? 'active' : ''}`} data-testid="code-chat-width-toggle"
    aria-pressed={wideLayout} aria-label={label} title={label} onClick={toggleChatWideLayout}>
    <HorizontalExpandGlyph />
  </button>
}

export const AgentWorkPane = memo(function AgentWorkPane({
  origin,
  outbox,
  readOnly,
  onInterruptTurn,
  agent,
  mounted,
  active,
  runtimeSwitchVisible,
  terminalActivity,
  chatActivity,
  viewportLayoutKey,
  switching,
  switchingKind,
  focusSignal,
  followLatestSignal,
  stickyTurnPromptEnabled = true,
  onActivate,
  onSessionOutput,
  onOpenPath,
  onResolvePath,
  onSearchTerminalWord,
  onOpenWorkspaceFilePath,
  onCopyReadOnlyShareLink,
  onOpenUrlInFarming,
  onFollowOutputChange,
  onReadLatest,
  onRuntimeModeChange,
  onResumeStoppedAgent,
  onArchiveStoppedAgent,
  onForkAgent,
  onReviewAndCommit,
  onActivePlanChange,
  onGoalChange,
  onQuoteSelection,
  onQuoteSelectionInSubagent,
  copy,
}: AgentWorkPaneProps) {
  const acpRuntime = isAcpRuntime(agent) ? agent.runtimeBinding : null
  const forkLatestRef = useRef({ onForkAgent, revision: acpRuntime?.sessionRevision || 0 })
  useLayoutEffect(() => {
    forkLatestRef.current = { onForkAgent, revision: acpRuntime?.sessionRevision || 0 }
  }, [acpRuntime?.sessionRevision, onForkAgent])
  const reviewAndCommitRef = useRef(onReviewAndCommit)
  useLayoutEffect(() => {
    reviewAndCommitRef.current = onReviewAndCommit
  }, [onReviewAndCommit])
  const acpChat = Boolean(acpRuntime)
  const chatMode = acpChat
  const showRuntimeSwitch = runtimeSwitchVisible && supportsAgentRuntimeSwitch(agent)
  const showChatWidthToggle = runtimeSwitchVisible && chatMode
  const browserActivity = active && chatMode ? chatActivity : undefined
  const runtimeIdentityReady = canSwitchAgentRuntime(agent)
  const runtimeSwitchDisabled = switching || isAgentTurnActive(agent) || !runtimeIdentityReady
  const runtimeSwitchReason = runtimeIdentityReady ? undefined : copy.runtimeSwitchIdentityUnavailable
  const canForkConversation = canForkAgentConversation(agent)
  const readLatestChat = useCallback(() => {
    const attentionSeq = Number.isFinite(agent.attentionSeq) ? Math.max(0, Number(agent.attentionSeq)) : 0
    const readAttentionSeq = Number.isFinite(agent.readAttentionSeq) ? Math.max(0, Number(agent.readAttentionSeq)) : 0
    if (attentionSeq <= readAttentionSeq && !agent.unread) return
    onReadLatest?.(agent.id)
  }, [agent.attentionSeq, agent.id, agent.readAttentionSeq, agent.unread, onReadLatest])
  const openChatUrlInFarming = useCallback((url: string) => {
    onOpenUrlInFarming?.(agent.id, url)
  }, [agent.id, onOpenUrlInFarming])
  const forkLatestChat = useCallback(() => {
    return forkLatestRef.current.onForkAgent?.(agent.id, 'same-worktree', {
      targetRuntime: 'chat',
      expectedRevision: forkLatestRef.current.revision,
    })
  }, [agent.id])
  const reviewAndCommitChat = useCallback(() => {
    reviewAndCommitRef.current?.(agent.id)
  }, [agent.id])
  const publishGoal = useCallback((goal: AgentGoal | null) => { onGoalChange?.(agent.id, goal) }, [agent.id, onGoalChange])
  const publishActivePlan = useCallback((plan: AgentTranscriptProcessItem | undefined) => {
    onActivePlanChange?.(agent.id, plan)
  }, [agent.id, onActivePlanChange])
  const quoteSelection = useCallback((text: string) => {
    onQuoteSelection?.(agent.id, text)
  }, [agent.id, onQuoteSelection])
  const quoteSelectionInSubagent = useCallback((text: string) => {
    onQuoteSelectionInSubagent?.(agent.id, text)
  }, [agent.id, onQuoteSelectionInSubagent])

  const activateChatView = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0) return
    if (!active) onActivate(agent.id, { focusTerminal: false })
  }, [active, agent.id, onActivate])

  return (
    <section
      className={`code-agent-work-pane ${active ? 'active' : ''} ${origin ? 'has-origin' : ''} ${showRuntimeSwitch || showChatWidthToggle || browserActivity ? 'runtime-switchable' : ''} ${showChatWidthToggle ? 'has-chat-width-toggle' : ''}`}
      data-testid="code-agent-work-pane"
      data-agent-id={agent.id}
      hidden={!active}
      aria-busy={switching}
    >
      {origin}
      {showRuntimeSwitch || showChatWidthToggle || browserActivity ? (
        <div className={`code-terminal-mode-toggle ${!showRuntimeSwitch ? 'chat-width-only' : ''}`} data-testid="code-terminal-mode-toggle" title={runtimeSwitchReason} onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
          {browserActivity?.trigger}
          {showChatWidthToggle ? <ChatWidthToggle copy={copy} /> : null}
          {showRuntimeSwitch ? <>
          <button type="button" className={chatMode ? 'active' : ''} aria-pressed={chatMode} aria-label={copy.transcriptView} title={runtimeSwitchReason || copy.transcriptView} disabled={runtimeSwitchDisabled} onClick={() => !chatMode && onRuntimeModeChange?.(agent.id, 'chat')}>
            <ChatBubblesGlyph />
          </button>
          <button type="button" className={!chatMode ? 'active' : ''} aria-pressed={!chatMode} aria-label={copy.terminalView} title={runtimeSwitchReason || copy.terminalView} disabled={runtimeSwitchDisabled} onClick={() => chatMode && onRuntimeModeChange?.(agent.id, 'terminal')}>
            <TerminalSquareGlyph />
          </button>
          </> : null}
        </div>
      ) : null}
      {browserActivity?.panel}
      {!chatMode && mounted ? (
        <div
          key="terminal"
          className={`code-agent-work-view terminal ${active ? 'active' : ''}`}
          data-testid="code-agent-terminal-view"
          aria-hidden={!active}
        >
          <AgentTerminalPane
            agent={agent}
            active={active}
            onActivate={onActivate}
            onOpenPath={onOpenPath}
            onResolvePath={onResolvePath}
            onSearchWord={onSearchTerminalWord}
            onOpenUrlInFarming={onOpenUrlInFarming}
            onFollowOutputChange={onFollowOutputChange}
            onReadLatest={onReadLatest}
            onResume={onResumeStoppedAgent && agent.providerSessionProvider ? () => onResumeStoppedAgent(agent.id) : undefined}
            onArchive={onArchiveStoppedAgent ? () => onArchiveStoppedAgent(agent.id) : undefined}
            onSessionOutput={onSessionOutput}
            focusSignal={focusSignal}
            copy={copy}
          />
        </div>
      ) : null}
      {active && !chatMode && terminalActivity}
      {chatMode && mounted ? (
        <div
          key="chat"
          className={`code-agent-work-view transcript ${active ? 'active' : ''}`}
          data-testid="code-agent-chat-view"
          aria-hidden={!active}
          onPointerDown={activateChatView}
        >
          <AcpTranscriptPane outbox={outbox} readOnly={readOnly} onInterruptTurn={onInterruptTurn} pendingElicitations={acpRuntime?.pendingElicitations} followLatestSignal={followLatestSignal} stickyTurnPromptEnabled={stickyTurnPromptEnabled} agentId={agent.id} workspaceRootId={agent.workspaceRootId} readingIdentity={agentWorkPaneModeStorageIdentity(agent)} workspaceRoot={agent.projectWorkspace || agent.cwd} active={active} viewportLayoutKey={viewportLayoutKey} runtimeState={acpRuntime?.state || ''} expectHistory={Boolean(resumedAgentSessionSourceIdentity(agent.source)) || Number(acpRuntime?.sessionRevision || 0) > 0} forkedFromAgent={Boolean(agent.parentAgentId && agent.forkedFromProviderSessionId)} refreshSignal={acpRuntime?.sessionRevision || (acpRuntime?.sessionUpdatedAt ? Date.parse(acpRuntime.sessionUpdatedAt) : 0)} onOpenWorkspaceFilePath={onOpenWorkspaceFilePath} onCopyReadOnlyShareLink={onCopyReadOnlyShareLink} onOpenUrlInFarming={onOpenUrlInFarming ? openChatUrlInFarming : undefined} onReadLatest={readLatestChat} onForkLatest={canForkConversation ? forkLatestChat : undefined} onReviewAndCommit={onReviewAndCommit && !isAgentTurnActive(agent) ? reviewAndCommitChat : undefined} onGoalChange={publishGoal} onActivePlanChange={publishActivePlan} onQuoteSelection={onQuoteSelection ? quoteSelection : undefined} onQuoteSelectionInSubagent={onQuoteSelectionInSubagent && canForkConversation && !agent.subagentParentSessionKey ? quoteSelectionInSubagent : undefined} copy={copy} />
        </div>
      ) : null}
      {switching ? (
        <div className="code-permission-switching" data-testid="code-permission-switching" role="status" aria-live="polite">
          <span className="code-permission-switching-spinner" aria-hidden="true" />
          <span>{switchingKind === 'runtime' ? copy.runtimeModeRestarting : copy.permissionProfileRestarting}</span>
        </div>
      ) : null}
    </section>
  )
})
