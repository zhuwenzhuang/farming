import { literalComposerDocument, type ComposerDocument } from '../../../shared/composer-document.js'
import type { Agent } from '@/types/agent'
import { agentSessionId } from './model'
import { createDefaultComposerHistoryState, type ComposerHistoryState } from './composer-history'
import type { ComposerAttachment, ComposerContextReference, ComposerPromptAttachment } from './composer-message'
import type { CodeModelPickerPane, ComposerMode } from './types'
import { claimedAgentSessionIdFromSource } from './session-display'
import {
  canonicalProviderSessionKey,
  decodeProviderSessionKey,
  legacyProviderSessionKeyAlias,
} from '../../../shared/provider-session-identity.js'

export interface AgentComposerPendingFollowUpMessage {
  document?: ComposerDocument
  draftDocument?: ComposerDocument
  id: string
  text: string
  createdAt: number
  attachments?: ComposerPromptAttachment[]
  contextReferences?: ComposerContextReference[]
  editableText?: string
  composerMode?: ComposerMode
}

export interface AgentComposerPendingFollowUp {
  messages: AgentComposerPendingFollowUpMessage[]
  createdAt: number
}

export const MAX_COMPOSER_SUBMISSIONS = 32

export type ComposerDeliveryOutcome = 'accepted' | 'rejected' | 'unknown' | 'unconfirmed'
export interface ComposerDeliveryOptions {
  expectedTurnId?: string
  document?: ComposerDocument
  onOutcome?: (outcome: ComposerDeliveryOutcome) => void
  reconcile?: boolean
}

export interface AgentComposerSubmission extends AgentComposerPendingFollowUpMessage {
  expectedTurnId?: string
  status: 'queued' | 'submitting' | 'failed' | 'unknown'
  historyRecorded?: boolean
  delivery?: 'prompt' | 'steer'
  /** Set in-memory after an explicit status check returns unknown from the server. */
  reconciledUnknown?: boolean
}

export function canDiscardComposerSubmission(submission: AgentComposerSubmission | null | undefined): boolean {
  return submission?.status === 'failed'
    || (submission?.status === 'unknown' && submission.reconciledUnknown === true)
}

export interface AgentComposerUiState {
  plusMenuOpen: boolean
  approvalMenuOpen: boolean
  modelMenuOpen: boolean
  modelPickerPane: CodeModelPickerPane
}

export interface ComposerSelection {
  model?: string
  effort?: string
  mode?: string
  modeConfigId?: string
}

export interface AgentComposerState {
  selection?: ComposerSelection
  draftDocument?: ComposerDocument
  draft: string
  attachments: ComposerAttachment[]
  contextReferences?: ComposerContextReference[]
  mode: ComposerMode
  history: ComposerHistoryState
  pendingFollowUp?: AgentComposerPendingFollowUp
  submissions?: AgentComposerSubmission[]
  /** Accepted in this page, awaiting the matching transcript entry. Never persisted or dispatched. */
  awaitingTranscript?: AgentComposerPendingFollowUpMessage[]
  ui: AgentComposerUiState
}

export const DEFAULT_AGENT_COMPOSER_UI_STATE: AgentComposerUiState = {
  plusMenuOpen: false,
  approvalMenuOpen: false,
  modelMenuOpen: false,
  modelPickerPane: null,
}

export const DEFAULT_AGENT_COMPOSER_STATE: AgentComposerState = createDefaultAgentComposerState()

export function createDefaultAgentComposerState(): AgentComposerState {
  return {
    draft: '',
    attachments: [],
    contextReferences: [],
    mode: 'default',
    history: createDefaultComposerHistoryState(),
    ui: { ...DEFAULT_AGENT_COMPOSER_UI_STATE },
  }
}

export function createPendingFollowUpMessage(
  text: string,
  attachments: ComposerPromptAttachment[] = [],
  editableText = text,
  composerMode: ComposerMode = 'default',
  contextReferences: ComposerContextReference[] = [],
): AgentComposerPendingFollowUpMessage {
  const randomId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return {
    id: `pending-${randomId}`,
    text,
    createdAt: Date.now(),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(contextReferences.length > 0 ? { contextReferences } : {}),
    ...(editableText !== text ? { editableText } : {}),
    ...(composerMode !== 'default' ? { composerMode } : {}),
  }
}

export function restorePendingFollowUpMessageForEdit(
  state: AgentComposerState,
  messageId: string
): AgentComposerState {
  const message = state.pendingFollowUp?.messages.find(candidate => candidate.id === messageId)
  if (!message) return state

  const restoredText = message.editableText ?? message.text
  const draft = !restoredText
    ? state.draft
    : !state.draft.trim()
      ? restoredText
      : state.draft === restoredText || state.draft.startsWith(`${restoredText}\n`)
        ? state.draft
        : `${restoredText}\n${state.draft}`
  const restoredAttachments: ComposerAttachment[] = (message.attachments || []).map((attachment, index) => ({
    ...attachment,
    id: `restored-${message.id}-${index}`,
    status: 'ready',
  }))

  return {
    ...state,
    draft,
    draftDocument: draft === state.draft ? state.draftDocument
      : !state.draft.trim() ? message.draftDocument
        : { version: 1, doc: { type: 'doc', content: [
          ...(message.draftDocument || literalComposerDocument(restoredText)).doc.content!,
          ...(state.draftDocument || literalComposerDocument(state.draft)).doc.content!,
        ] } },
    attachments: [...state.attachments, ...restoredAttachments],
    contextReferences: [...(state.contextReferences || []), ...(message.contextReferences || []).filter(reference => !state.contextReferences?.some(existing => existing.id === reference.id))],
    mode: state.draft.trim() ? state.mode : (message.composerMode ?? 'default'),
    history: { ...state.history, cursor: null },
    pendingFollowUp: removePendingFollowUpMessage(state.pendingFollowUp, messageId),
  }
}

export function removePendingFollowUpMessage(
  pendingFollowUp: AgentComposerPendingFollowUp | undefined,
  messageId: string
): AgentComposerPendingFollowUp | undefined {
  if (!pendingFollowUp) return undefined
  const messages = pendingFollowUp.messages.filter(message => message.id !== messageId)
  return messages.length > 0
    ? { ...pendingFollowUp, messages }
    : undefined
}

export function removeComposerSubmission(
  submissions: AgentComposerSubmission[] | undefined,
  messageId: string
) {
  if (!submissions) return undefined
  const remaining = submissions.filter(message => message.id !== messageId)
  return remaining.length > 0 ? remaining : undefined
}

export function closeComposerMenusForState(state: AgentComposerState): AgentComposerState {
  if (
    !state.ui.plusMenuOpen
    && !state.ui.approvalMenuOpen
    && !state.ui.modelMenuOpen
    && state.ui.modelPickerPane === null
  ) {
    return state
  }
  return { ...state, ui: { ...DEFAULT_AGENT_COMPOSER_UI_STATE } }
}

function isDefaultAgentComposerUiState(ui: AgentComposerUiState) {
  return (
    !ui.plusMenuOpen
    && !ui.approvalMenuOpen
    && !ui.modelMenuOpen
    && ui.modelPickerPane === null
  )
}

function mergeComposerMessages<T extends AgentComposerPendingFollowUpMessage>(incoming: T[] = [], primary: T[] = []): T[] {
  // Stable sorting preserves insertion order when a burst shares a millisecond.
  // Random request IDs identify effects; they must never determine FIFO order.
  const byId = new Map<string, T>()
  for (const message of [...incoming, ...primary]) byId.set(message.id, message)
  return Array.from(byId.values()).sort((left, right) => left.createdAt - right.createdAt)
}

export function mergeAgentComposerStates(primary: AgentComposerState, incoming: AgentComposerState): AgentComposerState {
  const pendingMessages = mergeComposerMessages(incoming.pendingFollowUp?.messages, primary.pendingFollowUp?.messages)
  const pendingCreatedAt = Math.min(
    primary.pendingFollowUp?.createdAt ?? Number.POSITIVE_INFINITY,
    incoming.pendingFollowUp?.createdAt ?? Number.POSITIVE_INFINITY
  )
  const submissions = mergeComposerMessages(incoming.submissions, primary.submissions)
  const awaitingTranscript = mergeComposerMessages(incoming.awaitingTranscript, primary.awaitingTranscript).slice(-MAX_COMPOSER_SUBMISSIONS)
  return {
    ...primary,
    selection: primary.selection ?? incoming.selection,
    draft: primary.draft || incoming.draft,
    draftDocument: primary.draft ? primary.draftDocument : incoming.draftDocument,
    attachments: [...incoming.attachments, ...primary.attachments],
    contextReferences: [...(incoming.contextReferences || []), ...(primary.contextReferences || []).filter(reference => !incoming.contextReferences?.some(existing => existing.id === reference.id))],
    mode: primary.mode !== 'default' ? primary.mode : incoming.mode,
    history: {
      entries: [...incoming.history.entries, ...primary.history.entries].slice(-100),
      snapshots: [...incoming.history.entries.map((_, index) => incoming.history.snapshots?.[index] || null), ...primary.history.entries.map((_, index) => primary.history.snapshots?.[index] || null)].slice(-100),
      cursor: null,
    },
    pendingFollowUp: pendingMessages.length > 0
      ? {
        messages: pendingMessages,
        createdAt: Number.isFinite(pendingCreatedAt) ? pendingCreatedAt : Date.now(),
      }
      : undefined,
    submissions: submissions.length > 0 ? submissions : undefined,
    awaitingTranscript: awaitingTranscript.length > 0 ? awaitingTranscript : undefined,
    ui: isDefaultAgentComposerUiState(primary.ui) ? incoming.ui : primary.ui,
  }
}

export function providerComposerStateKey(agent: Agent | null | undefined) {
  if (!agent || agent.providerSessionTemporary === true) return ''
  if (agent.providerSessionKey) return canonicalProviderSessionKey(agent.providerSessionKey)
  if (agent.providerSessionProvider && agent.providerSessionId) {
    return agentSessionId({
      provider: agent.providerSessionProvider,
      id: agent.providerSessionId,
      providerHomeId: agent.providerHomeId,
    })
  }
  return claimedAgentSessionIdFromSource(agent.source)
}

export function composerStateKeyForAgent(agent: Agent | null | undefined) {
  if (!agent) return ''
  return providerComposerStateKey(agent) || agent.restartedFromAgentIds?.[0] || agent.id
}

export function composerStateAliasKeysForAgent(agent: Agent) {
  const keys = new Set<string>()
  const legacyAliases: string[] = []
  if (agent.id) keys.add(agent.id)
  agent.restartedFromAgentIds?.forEach(agentId => keys.add(agentId))
  if (agent.providerSessionKey) keys.add(agent.providerSessionKey)
  if (agent.providerSessionProvider && agent.providerSessionId) {
    const fieldKey = agentSessionId({
      provider: agent.providerSessionProvider,
      id: agent.providerSessionId,
      providerHomeId: agent.providerHomeId,
    })
    if (fieldKey) keys.add(fieldKey)
  }
  const sourceKey = claimedAgentSessionIdFromSource(agent.source)
  if (sourceKey) keys.add(sourceKey)
  keys.forEach(key => {
    const identity = decodeProviderSessionKey(key)
    if (!identity) return
    // Empty when the pre-v2 spelling is ambiguous, in which case it belongs to
    // the Home-scoped tuple and this Agent must not adopt its state.
    const alias = legacyProviderSessionKeyAlias(identity)
    if (alias) legacyAliases.push(alias)
  })
  legacyAliases.forEach(alias => keys.add(alias))
  return Array.from(keys)
}
