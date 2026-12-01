import { ComposerRichInput } from '../ComposerRichInput'
import type { ComposerDocument } from '../../../../shared/composer-document.js'
import { type ComposerInputElement } from '../composer-input-element'
import { MAX_COMPOSER_SUBMISSIONS, type AgentComposerSubmission } from '../composer-state'
import { useComposerTransfer } from '../useComposerTransfer'
import { useTouchPrimaryInput } from '@/hooks/useTouchPrimaryInput'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { ArrowUpGlyph, LoadingGlyph, CloseGlyph, PencilGlyph, PlusGlyph, ReplyGlyph } from '@/components/IconGlyphs'
import { COMPACT_VIEWPORT_QUERY, isCompactViewport } from '@/lib/responsive-mode'
import { projectFilesWorkspaceId } from '@/lib/project-workspaces'
import type { AcpPendingElicitation, AcpPendingPermission, AgentContextWindowUsage } from '@/types/agent'
import { ComposerAttachments, type ComposerAttachmentView } from '../ComposerAttachments'
import { ComposerContextWindow } from '../ComposerContextWindow'
import { ComposerContextMenu } from '../ComposerContextMenu'
import { useComposerContextCompletion, type ComposerContextCandidate } from '../useComposerContextCompletion'
import type { ComposerContextReference } from '../composer-message'
import { ComposerCommandIcon } from '../ComposerCommandIcon'
import type { AgentComposerPendingFollowUp } from '../composer-state'
import type { ComposerHistoryDirection, ComposerHistoryNavigationInput } from '../composer-history'
import {
  composerDraftForSubmit,
  isComposerImeCompositionEvent,
  shouldAcceptComposerSuggestion,
  shouldSuppressComposerEnterAfterComposition,
  shouldSubmitComposerEnter,
} from '../composer-keyboard'
import { composerCommandGroup, findComposerCommandTrigger, matchesComposerCommand, rankComposerCommand } from '../composer-slash-commands'
import type { SlashCommandOption } from '../capabilities'
import { ComposerMicIcon, formatContextTokens } from '../composer-presentation'
import type { CodeCopy } from '../copy'
import { useMobileComposerHeight } from '../useMobileComposerHeight'
import { useComposerExpandedEditor } from '../useComposerExpandedEditor'
import { ComposerEditorHeader } from '../ComposerEditorHeader'
import type { ComposerMode } from '../types'
import { AcpPermissionCard } from './AcpPermissionCard'
import { AcpElicitationCard } from './AcpElicitationCard'
import { type RespondToElicitation } from './AcpElicitationPanel'
import { AcpAuthenticationCard } from './AcpAuthenticationCard'
import type { AcpAvailableCommand } from './types'
import {
  AcpModeControl,
  AcpModelControl,
  type AcpComposerMenu,
} from './AcpSessionControls'
import { acpContextUsage } from './acp-usage'
import { useAcpSession } from './useAcpSession'
import { AcpSessionNotices } from './AcpSessionNotices'

function findAcpCommandTrigger(draft: string, selectionStart: number) {
  const trigger = findComposerCommandTrigger(draft, selectionStart)
  if (trigger) return trigger
  const cursor = Math.max(0, Math.min(selectionStart, draft.length))
  const lineStart = draft.lastIndexOf('\n', Math.max(0, cursor - 1)) + 1
  const lineBeforeCursor = draft.slice(lineStart, cursor)
  const skillCommand = lineBeforeCursor.match(/^(\s*)\/(\$[A-Za-z0-9._:-]*)$/)
  if (!skillCommand) return null
  return {
    start: lineStart + (skillCommand[1]?.length ?? 0),
    end: cursor,
    query: skillCommand[2] ?? '',
    trigger: '/' as const,
  }
}

function isReconnectableAcpFailure(runtimeState: string, retryableReconnect: boolean) {
  return runtimeState === 'error' && retryableReconnect
}

function QueuedFollowUpGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M2.5 2h1v7.5c0 .55.45 1 1 1H6v1H4.5a2 2 0 0 1-2-2V2Zm3 1h6v1h-6V3Zm0 3h4v1h-4V6Zm3 4h3.3l-1.4-1.4.7-.7 2.6 2.6-2.6 2.6-.7-.7 1.4-1.4H8.5v-1Z" />
    </svg>
  )
}

function TrashGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" clipRule="evenodd" d="M6 2h4l.5.5V4H13v1h-1l-.6 8.5-.5.5H5.1l-.5-.5L4 5H3V4h2.5V2.5L6 2Zm.5 2h3V3h-3v1ZM5 5l.57 8h4.86L11 5H5Zm1.5 1h1v5h-1V6Zm2 0h1v5h-1V6Z" />
    </svg>
  )
}

export interface AcpComposerProps {
  active: boolean
  agentId: string
  runtimeState: string
  sessionRevision?: number
  sessionUpdatedAt?: string
  runtimeError: string
  draft: string
  draftDocument?: ComposerDocument
  attachments: ComposerAttachmentView[]
  contextReferences?: ComposerContextReference[]
  workspace?: string
  composerMode: ComposerMode
  contextWindow: AgentContextWindowUsage | null
  pendingFollowUp: AgentComposerPendingFollowUp | null
  submissions: AgentComposerSubmission[]
  canSteerPendingFollowUp: boolean
  submitAction: 'send' | 'interrupt' | 'disabled'
  textareaRef: RefObject<ComposerInputElement | null>
  attachmentInputRef: RefObject<HTMLInputElement | null>
  permissions: AcpPendingPermission[]
  elicitations: AcpPendingElicitation[]
  activeElicitations: AcpPendingElicitation[]
  hostCommands?: AcpAvailableCommand[]
  catalogCommands?: SlashCommandOption[]
  slashCatalogStatus?: 'disabled' | 'loading' | 'ready' | 'error'
  speechSupported: boolean
  speechListening: boolean
  onDraftChange: (value: string, document?: ComposerDocument) => void
  onNavigateHistory: (direction: ComposerHistoryDirection, input: ComposerHistoryNavigationInput) => string | null
  onRemoveAttachment: (id: string) => void
  onAddContextReference?: (reference: Omit<ComposerContextReference, 'id'>) => void
  onRemoveContextReference?: (id: string) => void
  onRestorePastedText?: (id: string) => void
  unavailableReferenceIds?: string[]
  onSubmit: (draft?: string, options?: { oppositeFollowUpBehavior?: boolean }) => boolean | Promise<boolean>
  onInterrupt: () => void
  onReconnect: () => void
  onDiscardPendingFollowUp: (messageId: string) => void
  onEditPendingFollowUp: (messageId: string) => boolean
  onSteerPendingFollowUp: (messageId: string) => void
  onRetrySubmission: (messageId: string) => void
  onDiscardSubmission: (messageId: string) => void
  onToggleSpeechInput: () => void
  onPasteAttachment: (event: ClipboardEvent<HTMLElement>) => void
  onPasteShortcutFallback: (textarea: ComposerInputElement) => void
  onAttachmentFiles: (event: ChangeEvent<HTMLInputElement>) => void
  onChooseAttachmentFile: () => void
  onActivateComposerMode: (mode: Exclude<ComposerMode, 'default'>) => void
  onClearComposerMode: () => void
  onRespondToPermission: (requestId: string, optionId?: string, cancelled?: boolean) => void
  onRespondToElicitation: RespondToElicitation
  copy: CodeCopy
}

export function AcpComposer({
  active,
  agentId,
  runtimeState,
  sessionRevision,
  sessionUpdatedAt,
  runtimeError,
  draft,
  draftDocument,
  attachments,
  contextReferences = [],
  workspace = '',
  composerMode,
  contextWindow,
  pendingFollowUp,
  submissions,
  canSteerPendingFollowUp,
  submitAction,
  textareaRef,
  attachmentInputRef,
  permissions,
  activeElicitations,
  hostCommands = [],
  catalogCommands = [],
  slashCatalogStatus = 'disabled',
  speechSupported,
  speechListening,
  onDraftChange,
  onNavigateHistory,
  onRemoveAttachment,
  onAddContextReference,
  onRemoveContextReference,
  onRestorePastedText,
  unavailableReferenceIds = [],
  onSubmit,
  onInterrupt,
  onReconnect,
  onDiscardPendingFollowUp,
  onEditPendingFollowUp,
  onSteerPendingFollowUp,
  onRetrySubmission,
  onDiscardSubmission,
  onToggleSpeechInput,
  onPasteAttachment,
  onPasteShortcutFallback,
  onAttachmentFiles,
  onChooseAttachmentFile,
  onActivateComposerMode,
  onClearComposerMode,
  onRespondToPermission,
  onRespondToElicitation,
  copy,
}: AcpComposerProps) {
  const compositionActiveRef = useRef(false)
  const lastCompositionEndAtRef = useRef(0)
  const latestDraftRef = useRef(draft)
  const composerRef = useRef<HTMLDivElement | null>(null)
  const commandMenuRef = useRef<HTMLDivElement | null>(null)
  const [focused, setFocused] = useState(false)
  const [selectionStart, setSelectionStart] = useState(draft.length)
  const [activeCommandIndex, setActiveCommandIndex] = useState(0)
  const [dismissedCommandTriggerId, setDismissedCommandTriggerId] = useState('')
  const [openMenu, setOpenMenu] = useState<AcpComposerMenu>(null)
  const [modelPane, setModelPane] = useState<'model' | 'speed' | null>(null)
  const [dismissedPromptSuggestionId, setDismissedPromptSuggestionId] = useState('')
  const [compactComposerViewport, setCompactComposerViewport] = useState(isCompactViewport)
  const touchPrimaryInput = useTouchPrimaryInput()
  const { session, error: sessionError, updatingId, authenticatingId, authoritative: sessionAuthoritative, configDeferred, configOptionsDeferred, modeDeferred, setMode, setConfigOption, setConfigOptions, authenticate } = useAcpSession(
    agentId,
    active,
    `${runtimeState}:${sessionRevision || 0}:${sessionUpdatedAt || ''}`,
  )
  latestDraftRef.current = draft
  const contextCompletion = useComposerContextCompletion({ agentId, workspace, draft, selectionStart, active, focused })
  const interrupting = submitAction === 'interrupt'
  const queueFull = submissions.length + (pendingFollowUp?.messages.length || 0) >= MAX_COMPOSER_SUBMISSIONS
  const disabled = submitAction === 'disabled' || (!interrupting && queueFull)

  const commandTrigger = useMemo(
    () => findAcpCommandTrigger(draft, selectionStart),
    [draft, selectionStart]
  )
  const commandTriggerId = commandTrigger
    ? `${agentId}:${commandTrigger.trigger}:${commandTrigger.start}:${commandTrigger.end}:${commandTrigger.query}`
    : ''
  const filteredCommands = useMemo(() => {
    if (!commandTrigger) return []
    const local: SlashCommandOption[] = commandTrigger.trigger === '/' && sessionAuthoritative && session
      ? [
        ...(session.configOptions.length > 0 ? [{ command: '/model', label: 'Model', description: 'Open model and session settings', source: 'farming' as const }] : []),
        ...(session.modes?.availableModes.length || session.configOptions.some(option => option.category === 'mode')
          ? [{ command: '/mode', label: 'Mode', description: 'Open Agent mode settings', source: 'farming' as const }] : []),
      ] : []
    const advertisedProvider: SlashCommandOption[] = [
      ...hostCommands,
      ...(sessionAuthoritative ? session?.availableCommands || [] : []),
    ].map(command => ({
      command: `/${command.name.replace(/^\//, '')}`,
      label: command.name,
      description: `${command.description}${command.input?.hint ? ` · ${command.input.hint}` : ''}`,
      source: 'custom',
    }))
    const seenProviderCommands = new Set(advertisedProvider.map(command => command.command.trim().toLowerCase()))
    const discoveredProvider = catalogCommands.filter(command => {
      if (command.source === 'skill' || !command.command.trim().startsWith('/')) return false
      const normalized = command.command.trim().toLowerCase()
      if (seenProviderCommands.has(normalized)) return false
      seenProviderCommands.add(normalized)
      return true
    })
    const provider: SlashCommandOption[] = [...advertisedProvider, ...discoveredProvider]
    const skills = catalogCommands.filter(command => command.source === 'skill')
    const groups = ['Farming actions', 'Agent commands', 'Skills']
    return [...local, ...provider, ...skills]
      .filter(command => matchesComposerCommand(command, commandTrigger.query, commandTrigger.trigger))
      .sort((a, b) => groups.indexOf(composerCommandGroup(a)) - groups.indexOf(composerCommandGroup(b))
        || rankComposerCommand(a, commandTrigger.query) - rankComposerCommand(b, commandTrigger.query))
      .slice(0, 24)
  }, [commandTrigger, hostCommands, session, sessionAuthoritative, catalogCommands])
  const showCommands = active && focused && !contextCompletion.open && !openMenu && Boolean(commandTrigger)
    && commandTriggerId !== dismissedCommandTriggerId
    && (filteredCommands.length > 0 || commandTrigger?.trigger === '$' || slashCatalogStatus !== 'disabled')
  const selectedCommand = filteredCommands[activeCommandIndex] || filteredCommands[0] || null
  const promptSuggestion = session?.promptSuggestion
  const visiblePromptSuggestion = active
    && sessionAuthoritative
    && runtimeState === 'idle'
    && composerMode === 'default'
    && !draft
    && !pendingFollowUp
    && submissions.length === 0
    && permissions.length === 0
    && activeElicitations.length === 0
    && promptSuggestion?.promptId !== dismissedPromptSuggestionId
    ? promptSuggestion
    : null

  useEffect(() => setActiveCommandIndex(0), [commandTrigger?.query, commandTrigger?.trigger, filteredCommands.length])
  useEffect(() => {
    if (!showCommands) return
    commandMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [showCommands, activeCommandIndex, selectedCommand])
  useEffect(() => setDismissedPromptSuggestionId(''), [agentId])
  useEffect(() => {
    const compactQuery = window.matchMedia(COMPACT_VIEWPORT_QUERY)
    const updateMobileViewport = () => {
      setCompactComposerViewport(isCompactViewport())
    }
    updateMobileViewport()
    window.addEventListener('resize', updateMobileViewport)
    compactQuery.addEventListener('change', updateMobileViewport)
    return () => {
      window.removeEventListener('resize', updateMobileViewport)
      compactQuery.removeEventListener('change', updateMobileViewport)
    }
  }, [])
  useEffect(() => {
    if (sessionAuthoritative) return
    setOpenMenu(null)
    setModelPane(null)
  }, [sessionAuthoritative])

  useInteractionLayer({
    enabled: Boolean(openMenu),
    elements: () => [composerRef.current],
    onDismiss: () => {
      setOpenMenu(null)
      setModelPane(null)
    },
    returnFocus: () => textareaRef.current,
  })

  const insertCommand = (command: SlashCommandOption) => {
    if (!commandTrigger) return
    const insertText = command.source === 'farming' || command.source === 'skill' ? '' : `${command.command} `
    const nextDraft = `${draft.slice(0, commandTrigger.start)}${insertText}${draft.slice(commandTrigger.end)}`
    const nextCursor = commandTrigger.start + insertText.length
    setDismissedCommandTriggerId('')
    if (command.source === 'skill') onAddContextReference?.({ kind: 'skill', path: command.skillPath, label: command.label, command: command.command, source: command.scope })
    if (command.source === 'farming') setOpenMenu(command.command === '/mode' ? 'mode' : 'model')
    latestDraftRef.current = nextDraft
    onDraftChange(nextDraft)
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true })
      textareaRef.current?.setSelectionRange(nextCursor, nextCursor)
      setSelectionStart(nextCursor)
    })
  }

  const insertContext = (candidate: ComposerContextCandidate) => {
    const trigger = contextCompletion.trigger
    if (!trigger || !onAddContextReference) return
    const rootId = projectFilesWorkspaceId(workspace)
    onAddContextReference({ kind: candidate.kind, rootId, workspace, path: candidate.path, label: candidate.path })
    const inserted = candidate.kind === 'directory' ? `${candidate.path}/` : candidate.path
    const nextDraft = `${draft.slice(0, trigger.start)}${inserted}${draft.slice(trigger.end)}`
    const nextCursor = trigger.start + inserted.length
    latestDraftRef.current = nextDraft
    onDraftChange(nextDraft)
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true })
      textareaRef.current?.setSelectionRange(nextCursor, nextCursor)
      setSelectionStart(nextCursor)
    })
  }

  const handleKeyDown = (event: KeyboardEvent<ComposerInputElement>) => {
    if (isComposerImeCompositionEvent(event, compositionActiveRef.current)) return
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'v') {
      onPasteShortcutFallback(event.currentTarget)
    }
    if (shouldSuppressComposerEnterAfterComposition(event, lastCompositionEndAtRef.current)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (contextCompletion.open) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        contextCompletion.dismiss()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        if (contextCompletion.candidates.length > 0) contextCompletion.setActiveIndex(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + contextCompletion.candidates.length) % contextCompletion.candidates.length)
        return
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        event.stopPropagation()
        if (contextCompletion.candidates.length > 0) contextCompletion.setActiveIndex(event.key === 'Home' ? 0 : contextCompletion.candidates.length - 1)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        const candidate = contextCompletion.candidates[contextCompletion.activeIndex]
        if (candidate && contextCompletion.status === 'ready') insertContext(candidate)
        return
      }
    }
    if (showCommands && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setDismissedCommandTriggerId(commandTriggerId)
      return
    }
    if (showCommands && (event.key === 'Enter' || event.key === 'Tab') && !selectedCommand) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (showCommands && filteredCommands.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveCommandIndex(index => (index + direction + filteredCommands.length) % filteredCommands.length)
      return
    }
    if (showCommands && event.key === 'Home') {
      event.preventDefault()
      setActiveCommandIndex(0)
      return
    }
    if (showCommands && event.key === 'End') {
      event.preventDefault()
      setActiveCommandIndex(filteredCommands.length - 1)
      return
    }
    if (showCommands && (event.key === 'Enter' || event.key === 'Tab') && selectedCommand) {
      event.preventDefault()
      event.stopPropagation()
      insertCommand(selectedCommand)
      return
    }
    if (shouldAcceptComposerSuggestion(event, {
      compositionActive: compositionActiveRef.current,
      draft: event.currentTarget.value,
      suggestion: visiblePromptSuggestion?.text || '',
      commandMenuOpen: showCommands,
      active,
    })) {
      event.preventDefault()
      event.stopPropagation()
      const suggestion = visiblePromptSuggestion
      if (!suggestion) return
      latestDraftRef.current = suggestion.text
      setDismissedPromptSuggestionId(suggestion.promptId)
      onDraftChange(suggestion.text)
      window.requestAnimationFrame(() => {
        const textarea = textareaRef.current
        if (!textarea) return
        textarea.focus({ preventScroll: true })
        textarea.setSelectionRange(suggestion.text.length, suggestion.text.length)
        setSelectionStart(suggestion.text.length)
      })
      return
    }
    if (
      event.key === 'ArrowUp'
      && event.currentTarget.selectionStart === event.currentTarget.selectionEnd
      && event.currentTarget.value.lastIndexOf('\n', Math.max(0, event.currentTarget.selectionStart - 1)) === -1
    ) {
      const latestQueuedMessage = pendingFollowUp?.messages[pendingFollowUp.messages.length - 1]
      if (latestQueuedMessage && onEditPendingFollowUp(latestQueuedMessage.id)) {
        event.preventDefault()
        event.stopPropagation()
        window.requestAnimationFrame(() => {
          const textarea = textareaRef.current
          if (!textarea) return
          textarea.setSelectionRange(textarea.value.length, textarea.value.length)
        })
        return
      }
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const direction = event.key === 'ArrowUp' ? 'previous' : 'next'
      const nextHistoryValue = onNavigateHistory(direction, {
        direction,
        value: event.currentTarget.value,
        selectionStart: event.currentTarget.selectionStart,
        selectionEnd: event.currentTarget.selectionEnd,
      })
      if (nextHistoryValue !== null) {
        event.preventDefault()
        event.stopPropagation()
        window.requestAnimationFrame(() => {
          const textarea = textareaRef.current
          if (!textarea) return
          const nextCursor = nextHistoryValue.length
          textarea.setSelectionRange(nextCursor, nextCursor)
        })
        return
      }
    }
    if (!shouldSubmitComposerEnter(event, compositionActiveRef.current, lastCompositionEndAtRef.current, Date.now(), !touchPrimaryInput)) return
    event.preventDefault()
    event.stopPropagation()
    if (queueFull) return
    editor.submit(() => onSubmit(
      composerDraftForSubmit(event.currentTarget.value, latestDraftRef.current),
      { oppositeFollowUpBehavior: event.metaKey || event.ctrlKey },
    ))
  }

  const toggleMenu = (menu: Exclude<AcpComposerMenu, null>) => {
    setOpenMenu(current => current === menu ? null : menu)
    setModelPane(null)
  }
  const handleComposerClick = (event: MouseEvent<HTMLElement>) => {
    if (!active) return
    if (event.target instanceof Element && event.target.closest('.code-composer-attachments, .code-composer-menu, button, input, select, textarea, [role="menuitem"]')) return
    textareaRef.current?.focus({ preventScroll: true })
  }
  const acpUsage = acpContextUsage(session?.usage)
  const displayedContextWindow = acpUsage || contextWindow
  const contextUsageLevel = acpUsage?.level
    || (displayedContextWindow && displayedContextWindow.percentUsed >= 100
      ? 'critical'
      : displayedContextWindow && displayedContextWindow.percentUsed >= 85 ? 'warning' : 'normal')
  const contextWindowTitle = displayedContextWindow
    ? [
      `Context window: ${displayedContextWindow.percentUsed}% used (${displayedContextWindow.percentLeft}% left), ${formatContextTokens(displayedContextWindow.usedTokens)} / ${formatContextTokens(displayedContextWindow.limitTokens)} tokens used`,
      contextUsageLevel === 'critical' ? 'Context window is full' : contextUsageLevel === 'warning' ? 'Context window is nearly full' : '',
      acpUsage?.costLabel ? `Session cost: ${acpUsage.costLabel}` : '',
    ].filter(Boolean).join('. ')
    : ''
  const effectiveRuntimeState = sessionAuthoritative ? session?.state || runtimeState : runtimeState
  const effectiveRuntimeError = effectiveRuntimeState === 'error'
    ? (sessionAuthoritative && session ? session.error : runtimeError)
    : ''
  const authenticationRequired = sessionAuthoritative && session?.errorKind === 'authentication'
  const deferredSessionError = effectiveRuntimeError.startsWith('Deferred session change was not applied:')
  const reconnectableSessionError = isReconnectableAcpFailure(
    effectiveRuntimeState,
    sessionAuthoritative && session?.retryableReconnect === true,
  )
  const displayedSessionError = sessionError || (
    authenticationRequired || deferredSessionError ? '' : effectiveRuntimeError
  )
  const hasAcpRequest = active && Boolean(
    permissions.length
    || activeElicitations.length
    || authenticationRequired
    || deferredSessionError
    || displayedSessionError
  )
  const editor = useComposerExpandedEditor({
    agentId, textareaRef, composerRef, stageLocally: true,
    enabled: compactComposerViewport && active && !hasAcpRequest && !speechListening,
  })
  useMobileComposerHeight(composerRef, `${draft}:${editor.expanded}`)
  const transferError = useComposerTransfer({ active, agentId, workspace, textareaRef, composerRef, onAddReference: onAddContextReference })
  const hasQuotes = contextReferences.some(reference => (reference.kind === 'quote' || reference.kind === 'pasted-text' || reference.kind === 'document'))
  const composerAttachments = (<ComposerAttachments attachments={attachments} onRemove={onRemoveAttachment} references={contextReferences}
        onRemoveReference={onRemoveContextReference} onRestorePastedText={onRestorePastedText} restorePastedTextLabel={copy.showPastedTextInField} extractedTextLabel={copy.extractedText} downloadOriginalLabel={copy.downloadOriginal} unavailableReferenceIds={unavailableReferenceIds} />)
  const composerClasses = [
    'code-composer',
    hasQuotes ? 'has-quotes' : '',
    'code-acp-composer',
    editor.expanded ? 'editor-expanded' : '',
    openMenu || showCommands || contextCompletion.open ? 'menu-open' : '',
    attachments.length > 0 || contextReferences.length > 0 ? 'has-attachments' : '',
    (pendingFollowUp || submissions.length > 0) && active ? 'has-pending-followup' : '',
    hasAcpRequest ? 'has-acp-request' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      ref={composerRef}
      className={`code-acp-composer-stack${editor.expanded ? 'editor-expanded' : ''}`}
      data-testid="code-acp-composer-stack"
      aria-busy={active && !sessionAuthoritative}
    >
      {transferError ? <div role="alert" className="code-related-session-error">{transferError}</div> : null}
      {(submissions.length > 0 || pendingFollowUp) && active ? (
        <div className="code-pending-followup code-acp-pending-items" data-testid="code-acp-pending-followup">
          <div className={queueFull ? 'code-pending-followup-row code-acp-queue-status' : 'code-acp-queue-status'} role="status">
            {queueFull ? <p>{copy.submissionQueueFull}</p> : null}
          </div>
          {submissions.map((message, index) => (
            <div
              className={`code-pending-followup-row code-acp-submission ${message.status}`}
              data-testid="code-acp-submission"
              data-status={message.status}
              key={message.id}
            >
              <span className="code-pending-followup-icon" aria-hidden="true"><ReplyGlyph /></span>
              <p>{message.text || message.attachments?.map(attachment => attachment.name).join(', ')}</p>
              <div className="code-pending-followup-actions">
                <span className="code-acp-submission-status">
                  {message.status === 'queued' ? copy.messageQueuedForDelivery : message.status === 'unknown' ? copy.messageOutcomeUnknown : message.status === 'submitting' ? copy.messageAwaitingAcceptance : copy.messageNotAccepted}
                </span>
                {message.status === 'failed' || message.status === 'unknown' ? (
                  <>
                    <button type="button" data-testid="code-acp-submission-retry" disabled={index !== 0} onClick={() => onRetrySubmission(message.id)}>
                      {message.status === 'unknown' ? copy.checkSubmission : copy.retry}
                    </button>
                    {message.status === 'failed' ? <button type="button" className="icon" data-testid="code-acp-submission-discard" aria-label={copy.discardQueuedMessage} onClick={() => onDiscardSubmission(message.id)}>
                      <CloseGlyph />
                    </button> : null}
                  </>
                ) : null}
              </div>
            </div>
          ))}
          {pendingFollowUp?.messages.map(message => (
            <div className="code-pending-followup-row queued" data-testid="code-acp-pending-followup-row" key={message.id}>
              <span className="code-pending-followup-icon" data-testid="code-acp-pending-followup-queue-icon" aria-hidden="true"><QueuedFollowUpGlyph /></span>
              <p>{message.text || message.attachments?.map(attachment => attachment.name).join(', ')}</p>
              <div className="code-pending-followup-actions">
                {canSteerPendingFollowUp ? (
                  <button type="button" data-testid="code-acp-pending-followup-steer" onClick={() => onSteerPendingFollowUp(message.id)}>
                    <ReplyGlyph className="code-pending-followup-steer-icon" />
                    <span>{copy.steerQueuedMessage}</span>
                  </button>
                ) : null}
                <button type="button" className="icon" data-testid="code-acp-pending-followup-discard" aria-label={copy.discardQueuedMessage} onClick={() => onDiscardPendingFollowUp(message.id)}>
                  <TrashGlyph />
                </button>
                <button type="button" className="icon" data-testid="code-acp-pending-followup-edit" aria-label={copy.editQueuedMessage} onClick={() => onEditPendingFollowUp(message.id)}>
                  <PencilGlyph />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {active && sessionAuthoritative && session ? <AcpSessionNotices
        notices={session.notices} agentId={agentId} sessionId={session.sessionId} copy={copy}
        onKeyboardDismiss={() => textareaRef.current?.focus({ preventScroll: true })} /> : null}
      {configDeferred ? (
        <section className="code-acp-feedback" data-testid="code-acp-config-deferred" role="status">
          <p>{modeDeferred && configOptionsDeferred
            ? copy.sessionSettingsDeferred
            : modeDeferred
              ? copy.permissionDeferred
              : copy.configurationDeferred}</p>
        </section>
      ) : null}
      {deferredSessionError ? (
        <section className="code-acp-feedback error" data-testid="code-acp-config-deferred-error" role="alert">
          <p>{effectiveRuntimeError}</p>
        </section>
      ) : null}
      {active && sessionAuthoritative && session?.configOverrideWarnings?.length ? (
        <section className="code-acp-feedback" data-testid="code-acp-config-recovery-warning" role="status">
          <p>{session.configOverrideWarnings.map(warning => warning.message).join(' ')}</p>
        </section>
      ) : null}
      <footer
        className={composerClasses}
        data-testid="code-acp-composer"
        onClick={handleComposerClick}
      >
      {compactComposerViewport && active && !hasAcpRequest && !speechListening ? <ComposerEditorHeader expanded={editor.expanded} onToggle={() => { setOpenMenu(null); setModelPane(null); editor.toggle() }} copy={copy} /> : null}
      {active ? permissions.map(permission => (
        <AcpPermissionCard key={permission.requestId} request={permission} onRespond={onRespondToPermission} copy={copy} />
      )) : null}
      {active ? activeElicitations.map(elicitation => (
        <AcpElicitationCard key={`active-${elicitation.elicitationId || elicitation.requestId}`} request={elicitation} copy={copy} onRespond={onRespondToElicitation} />
      )) : null}
      {active && authenticationRequired ? (
        <AcpAuthenticationCard
          agentId={agentId}
          methods={session?.authMethods || []}
          authTerminal={session?.authTerminal || null}
          agentName={session?.agentInfo?.title || session?.agentInfo?.name || ''}
          authenticatingId={authenticatingId}
          onAuthenticate={methodId => { void authenticate(methodId) }}
        />
      ) : null}
      {active && displayedSessionError ? (
        <section className="code-acp-feedback error code-acp-session-error" data-testid="code-acp-error" role="alert">
          <header><strong>ACP</strong><span>{effectiveRuntimeState || 'error'}</span></header>
          <p>{displayedSessionError}</p>
          {reconnectableSessionError ? (
            <button type="button" data-testid="code-acp-reconnect" onClick={onReconnect}>
              {copy.reconnect}
            </button>
          ) : null}
        </section>
      ) : null}
      {contextCompletion.open ? <ComposerContextMenu candidates={contextCompletion.candidates} status={contextCompletion.status}
        truncated={contextCompletion.truncated} activeIndex={contextCompletion.activeIndex}
        onActiveIndexChange={contextCompletion.setActiveIndex} onChoose={insertContext} /> : null}
      {showCommands ? (
        <div ref={commandMenuRef} className="code-menu-surface code-slash-menu code-composer-menu" data-testid="code-acp-command-menu" role="listbox" aria-label="ACP commands">
          {commandTrigger?.trigger === '$' ? <div className="code-slash-menu-header">Skills</div> : null}
          {filteredCommands.length === 0 ? <div className="code-slash-command-loading" role={slashCatalogStatus === 'error' ? 'alert' : 'status'}>
            {slashCatalogStatus === 'loading' ? copy.loading : slashCatalogStatus === 'error' ? copy.slashCatalogUnavailable : commandTrigger?.trigger === '$' ? 'No available skills' : 'No matching commands'}
          </div> : null}
          {filteredCommands.map((command, index) => (
            <div key={`${command.source}:${command.scope || ''}:${command.command}:${command.skillPath || ''}`}>
            {(index === 0 || composerCommandGroup(filteredCommands[index - 1]!) !== composerCommandGroup(command)) && commandTrigger?.trigger === '/' ? (
              <div className="code-slash-menu-header">{composerCommandGroup(command)}</div>
            ) : null}
            <button
              type="button"
              className={`code-menu-item code-slash-command ${command.source === 'skill' ? 'code-slash-command-skill' : ''} ${index === activeCommandIndex ? 'active' : ''}`}
              data-testid={`code-acp-command-${command.command.replace(/^[/$]/, '')}${command.source === 'farming' ? '-farming' : ''}`}
              role="option"
              aria-selected={index === activeCommandIndex}
              onMouseDown={event => event.preventDefault()}
              onMouseMove={() => setActiveCommandIndex(index)}
              onClick={() => insertCommand(command)}
            >
              <span className="code-slash-command-icon" aria-hidden="true"><ComposerCommandIcon command={command} /></span>
              <span className="code-slash-command-copy">
                <span className="code-slash-command-title"><code title={command.command}>{command.source === 'skill' ? command.label : command.command}</code></span>
                <small>{command.description}</small>
              </span>
              <span className="code-slash-command-source">{command.scope || (command.source === 'farming' ? 'Farming' : command.source === 'skill' ? 'Skill' : 'Agent')}</span>
            </button>
            </div>
          ))}
        </div>
      ) : null}
      {hasQuotes ? composerAttachments : null}
      <ComposerRichInput
          key={agentId}
          document={draftDocument}
          data-testid="code-acp-composer-input"
          inputRef={textareaRef}
          enterKeyHint={touchPrimaryInput ? 'enter' : 'send'}
          inputMode="text"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={draft}
          placeholder={active
            ? (
              composerMode === 'goal'
                ? copy.describeAgentGoal
                : composerMode === 'plan'
                  ? copy.describePlanFirst
                  : visiblePromptSuggestion?.text || copy.askFollowUpChanges
            )
            : copy.openAgentTerminalFirst}
          disabled={!active}
          onFocus={event => {
            setFocused(true)
            setSelectionStart(event.currentTarget.selectionStart)
            setOpenMenu(null)
            setModelPane(null)
          }}
          onBlur={() => setFocused(false)}
          onClick={event => setSelectionStart(event.currentTarget.selectionStart)}
          onKeyUp={event => setSelectionStart(event.currentTarget.selectionStart)}
          onSelect={event => setSelectionStart(event.currentTarget.selectionStart)}
          onValueChange={(nextDraft, document) => {
            latestDraftRef.current = nextDraft
            setSelectionStart(textareaRef.current?.selectionStart || 0)
            if (nextDraft && visiblePromptSuggestion) {
              setDismissedPromptSuggestionId(visiblePromptSuggestion.promptId)
            }
            onDraftChange(nextDraft, document)
          }}
          onPaste={onPasteAttachment}
          onCompositionStart={() => { compositionActiveRef.current = true }}
          onCompositionEnd={event => {
            compositionActiveRef.current = false
            lastCompositionEndAtRef.current = Date.now()
            latestDraftRef.current = event.currentTarget.value
          }}
          onKeyDown={handleKeyDown}
          data-lpignore="true"
          data-1p-ignore="true"
          data-bwignore="true"
          data-form-type="other"
      />
      {!hasQuotes ? composerAttachments : null}
      <input
        ref={attachmentInputRef}
        className="code-composer-file-input"
        data-testid="code-acp-composer-file-input"
        type="file"
        multiple
        onChange={onAttachmentFiles}
      />
      <div className="code-composer-toolbar" data-testid="code-acp-composer-toolbar">
        <div className="code-composer-left-tools" data-testid="code-acp-composer-left-tools">
          <div className="code-composer-menu-anchor">
            <button
              type="button"
              className="code-composer-add"
              data-testid="code-acp-composer-add"
              aria-label={copy.addContext}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'commands'}
              disabled={!active}
              onClick={() => toggleMenu('commands')}
            >
              <PlusGlyph />
            </button>
            {openMenu === 'commands' ? (
              <div className="code-menu-surface code-menu-list code-plus-menu code-composer-menu" role="menu" data-testid="code-acp-plus-menu">
                <button
                  type="button"
                  role="menuitem"
                  data-testid="code-acp-composer-attach-file"
                  onClick={() => {
                    setOpenMenu(null)
                    onChooseAttachmentFile()
                  }}
                >
                  <span>{copy.attachFile}</span>
                  <small>{copy.fileContext}</small>
                </button>
                <button type="button" role="menuitem" data-testid="code-acp-composer-goal-mode" onClick={() => { setOpenMenu(null); onActivateComposerMode('goal') }}>
                  <span>{copy.goalMode}</span>
                  <small>{copy.setObjective}</small>
                </button>
                <button type="button" role="menuitem" data-testid="code-acp-composer-plan-mode" onClick={() => { setOpenMenu(null); onActivateComposerMode('plan') }}>
                  <span>{copy.planMode}</span>
                  <small>{copy.planFirst}</small>
                </button>
              </div>
            ) : null}
          </div>
          {composerMode !== 'default' ? (
            <button type="button" className="code-composer-mode-chip" data-testid="code-acp-composer-mode-chip" aria-label={copy.clearComposerMode} onClick={onClearComposerMode}>
              <span>{composerMode === 'goal' ? copy.goalMode : copy.planMode}</span>
              <span aria-hidden="true"><CloseGlyph /></span>
            </button>
          ) : null}
          {session ? (
            <AcpModeControl
              session={session}
              updatingId={updatingId}
              disabled={!sessionAuthoritative}
              copy={copy}
              open={openMenu === 'mode'}
              onToggle={() => toggleMenu('mode')}
              onSetMode={modeId => {
                setOpenMenu(null)
                void setMode(modeId)
              }}
              onSetConfigOption={(configId, value) => {
                setOpenMenu(null)
                void setConfigOption(configId, value)
              }}
            />
          ) : null}
        </div>
        <div className="code-composer-right-tools" data-testid="code-acp-composer-right-tools">
          {displayedContextWindow ? (
            <ComposerContextWindow testId="code-acp-context-window" level={contextUsageLevel}
              label={contextWindowTitle} percentUsed={displayedContextWindow.percentUsed}>
                <span>Context window:</span>
                <strong>{displayedContextWindow.percentUsed}% used ({displayedContextWindow.percentLeft}% left)</strong>
                <strong>{formatContextTokens(displayedContextWindow.usedTokens)} / {formatContextTokens(displayedContextWindow.limitTokens)} tokens used</strong>
                {contextUsageLevel === 'critical' ? <strong className="warning">Context window is full</strong> : null}
                {contextUsageLevel === 'warning' ? <strong className="warning">Context window is nearly full</strong> : null}
                {acpUsage?.costLabel ? <strong>{acpUsage.costLabel}</strong> : null}
            </ComposerContextWindow>
          ) : null}
          {session ? (
            <AcpModelControl
              session={session}
              updatingId={updatingId}
              disabled={!sessionAuthoritative}
              copy={copy}
              open={openMenu === 'model'}
              pane={modelPane}
              onToggle={() => toggleMenu('model')}
              onSetPane={setModelPane}
              onSetConfigOption={(configId, value) => {
                setOpenMenu(null)
                setModelPane(null)
                void setConfigOption(configId, value)
              }}
              onSetProfile={(modelId, modelValue, reasoningId, reasoningValue) => {
                void setConfigOptions([
                  { configId: modelId, value: modelValue },
                  { configId: reasoningId, value: reasoningValue },
                ])
              }}
              onSetSpeedInline={(configId, value) => {
                void setConfigOption(configId, value)
              }}
            />
          ) : null}
          {speechSupported ? (
            <button
              type="button"
              className={`code-composer-mic ${speechListening ? 'listening' : ''}`}
              data-testid="code-acp-composer-mic"
              aria-label={speechListening ? copy.stopDictation : copy.startDictation}
              aria-pressed={speechListening}
              onClick={onToggleSpeechInput}
              disabled={!active}
              title={speechListening ? copy.stopDictation : copy.startDictation}
            >
              <ComposerMicIcon listening={speechListening} />
            </button>
          ) : null}
          <button
            type="button"
            className={`code-composer-send ${interrupting ? 'interrupt' : ''}`}
            data-testid="code-acp-composer-send"
            data-action={submitAction}
            aria-busy={editor.submitting && !interrupting}
            aria-label={interrupting ? copy.interruptAgent : editor.submitting ? (editor.submissionPhase ? copy.submissionPhases[editor.submissionPhase] : copy.sendingMessage) : copy.sendMessage}
            title={editor.submitting && !interrupting ? copy.sendingMessage : undefined}
            onClick={interrupting ? onInterrupt : () => editor.submit(() => onSubmit(latestDraftRef.current))}
            disabled={disabled || (editor.submitting && !interrupting)}
          >
            {interrupting ? <span className="code-composer-stop-icon" aria-hidden="true" /> : editor.submitting ? <LoadingGlyph className="code-composer-sending-icon" /> : <ArrowUpGlyph />}
          </button>
        </div>
      </div>
        {editor.submitting && editor.submissionPhase ? <div className="code-composer-submission-status" role="status">{copy.submissionPhases[editor.submissionPhase]}</div> : null}
      </footer>
    </div>
  )
}
