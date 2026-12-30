import { composerDocumentText, composerDocumentPrompt, literalComposerDocument, type ComposerDocument } from '../../../../shared/composer-document.js'
import type { Agent } from '@/types/agent'
import { appPath } from '@/lib/base-path'
import { projectFilesWorkspaceId } from '@/lib/project-workspaces'
import { addComposerHistoryEntry } from '../composer-history'
import { createPendingFollowUpMessage, MAX_COMPOSER_SUBMISSIONS } from '../composer-state'
import type { AgentComposerState } from '../composer-state'
import {
  composerAttachmentsCanSubmit,
  composerMessageForNativeAttachments,
  composerMessageWithContext,
  composerPromptAttachments,
  formatComposerMessage,
  revokeComposerAttachmentPreview,
  type ComposerAttachment,
  type ComposerContextReference,
} from '../composer-message'
import type { ComposerMode } from '../types'
import type { ComposerFollowUpBehavior } from '@/lib/ui-preferences'
import { observedComposerTurn } from './acp-transcript-session-pool'
import { changeGoal, readGoal } from './goal-control'
import type { CodeCopy } from '../copy'

interface SubmitAcpDraftInput {
  agent: Agent | null
  composerKey: string
  draft: string
  draftDocument?: ComposerDocument
  attachments: ComposerAttachment[]
  contextReferences?: ComposerContextReference[]
  contextValid?: boolean
  composerMode: ComposerMode
  copy: CodeCopy
  onGoalError: (message: string) => void
  goalSignal?: AbortSignal
  turnActive: boolean
  followUpBehavior?: ComposerFollowUpBehavior
  updateComposerState: (
    key: string,
    updater: (state: AgentComposerState) => AgentComposerState,
  ) => void
}

export function isAcpComposerAvailable(agent: Agent | null) {
  return Boolean(
    agent
    && agent.runtimeBinding.kind === 'acp'
    && agent.status === 'running'
    && agent.requiresProcessExitAcknowledgement !== true
  )
}

export function canTargetComposerTurn(agent: Agent | null) {
  const binding = agent?.runtimeBinding
  return binding?.kind === 'acp' && (binding.canSteer === true
    || (binding.supportsSteer && agent?.chatTurn?.status === 'active'))
}

// The visible transcript may already identify the turn while the Agent update
// is still in transit. Preserve that exact target when the user acts.
export function agentForComposerInput(agent: Agent | null) {
  if (!agent || agent.runtimeBinding.kind !== 'acp') return agent
  const turn = observedComposerTurn(agent.id, agent.providerSessionId)
  if (turn?.status !== 'active' || (agent.chatTurn && agent.chatTurn.updatedAt >= turn.updatedAt)) return agent
  return { ...agent, chatTurn: turn }
}

export function resolveAcpFollowUpBehavior(
  configured: ComposerFollowUpBehavior,
  oppositeForMessage: boolean,
  canSteer: boolean,
): ComposerFollowUpBehavior {
  const requested = oppositeForMessage
    ? configured === 'queue' ? 'steer' : 'queue'
    : configured
  return requested === 'steer' && canSteer ? 'steer' : 'queue'
}

/**
 * ACP chat submits one user message through the structured runtime path. Files
 * and uploaded image paths use the existing composer message representation;
 * Terminal-only modes, pending follow-ups, and PTY framing remain isolated.
 */
export function submitAcpDraft({
  agent,
  composerKey,
  draft,
  draftDocument,
  attachments,
  contextReferences = [],
  contextValid = true,
  composerMode,
  copy,
  onGoalError,
  goalSignal,
  turnActive,
  followUpBehavior = 'queue',
  updateComposerState,
}: SubmitAcpDraftInput) {
  if (!composerAttachmentsCanSubmit(attachments) || !contextValid) return false
  if (contextReferences.some(reference => reference.kind === 'document' ? reference.status !== 'ready' || !reference.text : reference.kind !== 'skill' && reference.kind !== 'quote' && reference.kind !== 'pasted-text' && (
    !agent?.cwd || reference.workspace !== agent.cwd || reference.rootId !== projectFilesWorkspaceId(agent.cwd) || !reference.path
  ))) return false
  const promptAttachments = composerPromptAttachments(attachments)
  const original = formatComposerMessage(composerMode, composerMessageWithContext(
    draftDocument ? draft : composerMessageForNativeAttachments(draft, attachments), contextReferences,
  ))
  const editableDocument = draftDocument && composerDocumentText(draftDocument) === draft ? draftDocument : undefined
  const quotes = contextReferences.filter(reference => reference.kind === 'quote' && reference.text)
  const marker = '\u0000' + (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)
  const envelope = formatComposerMessage(composerMode, composerMessageWithContext(marker, contextReferences.filter(reference => !quotes.includes(reference))))
  const offset = envelope.indexOf(marker)
  const document: ComposerDocument | undefined = (editableDocument || quotes.length) && offset >= 0 ? {
    version: 1, doc: { type: 'doc', content: [
      ...(offset ? literalComposerDocument(envelope.slice(0, offset)).doc.content || [] : []),
      ...(editableDocument || literalComposerDocument(draft)).doc.content || [],
      ...(offset + marker.length < envelope.length ? literalComposerDocument(envelope.slice(offset + marker.length)).doc.content || [] : []),
      ...quotes.map(reference => ({ type: 'quotedContext', attrs: { label: reference.label }, content: [{ type: 'text', text: reference.text! }] })),
    ] },
  } : undefined
  const text = document ? composerDocumentPrompt(document) : original.trim()
  const snapshot = () => ({ ...createPendingFollowUpMessage(text, promptAttachments, draft, composerMode, contextReferences), document, draftDocument: editableDocument })
  if ((!text && promptAttachments.length === 0) || !agent || !isAcpComposerAvailable(agent) || !composerKey) return false
  const clearOwnedDraft = (state: AgentComposerState) => {
    const ownsDraft = state.draft === draft
      && state.draftDocument === draftDocument
      && state.attachments.length === attachments.length
      && state.attachments.every((attachment, index) => attachment.id === attachments[index]?.id)
      && (state.contextReferences || []).length === contextReferences.length
      && (state.contextReferences || []).every((reference, index) => reference.id === contextReferences[index]?.id)
    if (!ownsDraft) return state
    return {
      ...state,
      draft: '',
      draftDocument: undefined,
      attachments: [],
      contextReferences: [],
      mode: state.mode === composerMode ? 'default' as const : state.mode,
    }
  }
  // Goal control is an immediate, versioned Session operation. Never put a
  // stale set into a queue or reinterpret attached media as objective text.
  if (composerMode === 'goal') {
    const objective = (editableDocument ? composerDocumentPrompt(editableDocument)
      : composerMessageForNativeAttachments(draft, attachments)).trim()
    const context = attachments.length || contextReferences.length ? { message: text, document, attachments: promptAttachments } : undefined
    if (!objective) {
      onGoalError(copy.goal.required)
      return false
    }
    return (async () => {
      try {
        const { goal, goalControl } = await readGoal(agent.id, copy)
        if (goalSignal?.aborted) return false
        if (goalControl.sessionId !== agent.providerSessionId) throw new Error(copy.goal.changed)
        if (goal && goal.status !== 'complete') throw new Error(copy.goal.exists)
        if (!goalControl.actions.includes('set')) throw new Error(copy.goal.unavailable)
        if (!context && objective.length > goalControl.maxLength) throw new Error(copy.goal.limit(goalControl.maxLength))
        await changeGoal(agent.id, { goal, goalControl }, 'set', objective, copy, context)
        updateComposerState(composerKey, state => {
          const cleared = state.mode === composerMode ? clearOwnedDraft(state) : state
          if (cleared !== state) attachments.forEach(revokeComposerAttachmentPreview)
          return {
            ...cleared,
            history: addComposerHistoryEntry(state.history, draft, undefined, { attachments, contextReferences, draftDocument: editableDocument }),
          }
        })
        return true
      } catch (reason) {
        if (!goalSignal?.aborted) onGoalError(reason instanceof Error ? reason.message : copy.goal.uncertain)
        return false
      }
    })()
  }
  const queueFollowUp = () => {
    updateComposerState(composerKey, state => {
      if ((state.submissions?.length || 0) + (state.pendingFollowUp?.messages.length || 0) >= MAX_COMPOSER_SUBMISSIONS) return state
      const cleared = clearOwnedDraft(state)
      if (cleared === state) return state
      attachments.forEach(revokeComposerAttachmentPreview)
      return {
        ...cleared,
        history: addComposerHistoryEntry(cleared.history, draft, undefined, { attachments, contextReferences, draftDocument: editableDocument }),
        pendingFollowUp: {
          messages: [
            ...(cleared.pendingFollowUp?.messages || []),
            snapshot(),
          ],
          createdAt: cleared.pendingFollowUp?.createdAt || Date.now(),
        },
      }
    })
    return true
  }
  if (turnActive && followUpBehavior === 'queue') return queueFollowUp()

  // Local staging is not a delivery ACK. The shared controller sends this exact
  // snapshot once its predecessors have a definite outcome.
  const message = snapshot()
  updateComposerState(composerKey, state => {
    if ((state.submissions?.length || 0) + (state.pendingFollowUp?.messages.length || 0) >= MAX_COMPOSER_SUBMISSIONS) return state
    const cleared = clearOwnedDraft(state)
    if (cleared === state) return state
    attachments.forEach(revokeComposerAttachmentPreview)
    return {
      ...cleared,
      submissions: [...(state.submissions || []), {
        ...message,
        status: 'queued',
        delivery: turnActive ? 'steer' : 'prompt',
        ...(turnActive && agent?.chatTurn?.turnId ? { expectedTurnId: agent.chatTurn.turnId } : {}),
      }],
    }
  })
  return true
}

export function respondToAcpPermission(
  agentId: string,
  requestId: string,
  optionId?: string,
  cancelled = false,
  signal?: AbortSignal,
) {
  return fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-permission`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, optionId, cancelled }),
    signal,
  })
}

export function respondToAcpElicitation(
  agentId: string,
  requestId: string,
  action: 'accept' | 'decline' | 'cancel',
  content?: Record<string, string | number | boolean | string[]>,
  signal?: AbortSignal,
) {
  return fetch(appPath(`/api/agents/${encodeURIComponent(agentId)}/acp-elicitation`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, action, content }),
    signal: signal ?? AbortSignal.timeout(15000),
  })
}
