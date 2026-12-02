import { useEffect, useMemo } from 'react'
import { CloseGlyph, PencilGlyph, ReplyGlyph } from '@/components/IconGlyphs'
import { ComposerDocumentContent } from '../ComposerDocumentContent'
import type { CodeCopy } from '../copy'
import {
  canDiscardComposerSubmission,
  MAX_COMPOSER_SUBMISSIONS,
  type AgentComposerPendingFollowUp,
  type AgentComposerPendingFollowUpMessage,
  type AgentComposerSubmission,
} from '../composer-state'
import type { AgentTranscriptTurn } from './acp-entry-projection'

export interface TranscriptOutboxProps {
  pendingFollowUp: AgentComposerPendingFollowUp | null
  submissions: AgentComposerSubmission[]
  awaitingTranscript?: AgentComposerPendingFollowUpMessage[]
  onTranscriptMessages: (ids: ReadonlySet<string>) => void
  canSteerPendingFollowUp: boolean
  onDiscardPendingFollowUp: (messageId: string) => void
  onEditPendingFollowUp: (messageId: string) => boolean
  onSteerPendingFollowUp: (messageId: string) => void
  onRetrySubmission: (messageId: string) => void
  onDiscardSubmission: (messageId: string) => void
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

function MessageBody({ message }: { message: AgentComposerPendingFollowUpMessage }) {
  return <div className="code-agent-transcript-user">
    {message.document ? <ComposerDocumentContent document={message.document} /> : <div className="code-agent-transcript-input-text">{message.text}</div>}
    {message.attachments?.map(attachment => <div key={attachment.path}>{attachment.name}</div>)}
  </div>
}

export function TranscriptOutbox({ outbox, turns, copy }: {
  outbox: TranscriptOutboxProps
  turns: AgentTranscriptTurn[]
  copy: CodeCopy
}) {
  const { pendingFollowUp, submissions, canSteerPendingFollowUp, onRetrySubmission,
    onDiscardSubmission, onSteerPendingFollowUp, onDiscardPendingFollowUp, onEditPendingFollowUp } = outbox
  const queueFull = submissions.length + (pendingFollowUp?.messages.length || 0) >= MAX_COMPOSER_SUBMISSIONS
  const projectedIds = useMemo(() => {
    const ids = new Set<string>()
    for (const turn of turns) {
      if (turn.composerRequestId) ids.add(turn.composerRequestId)
      for (const item of turn.processItems) if (item.composerRequestId) ids.add(item.composerRequestId)
    }
    return ids
  }, [turns])
  const { awaitingTranscript, onTranscriptMessages } = outbox
  useEffect(() => {
    if (awaitingTranscript?.some(message => projectedIds.has(message.id))) onTranscriptMessages(projectedIds)
  }, [awaitingTranscript, onTranscriptMessages, projectedIds])
  return (
    <div className="code-agent-transcript-outbox" data-testid="code-acp-pending-followup">
      <div className="code-agent-transcript-queue-status" role="status">
        {queueFull ? <p>{copy.submissionQueueFull}</p> : null}
      </div>
      {awaitingTranscript?.filter(message => !projectedIds.has(message.id)).map(message => (
        <div key={message.id} className="code-agent-transcript-outbox-message"><MessageBody message={message} /></div>
      ))}
      {submissions.map((message, index) => (
        <div
          className={`code-agent-transcript-outbox-message code-acp-submission ${message.status}`}
          data-testid="code-acp-submission"
          data-status={message.status}
          key={message.id}
        >
          {!projectedIds.has(message.id) && <MessageBody message={message} />}
          <div className="code-pending-followup-actions">
            <span className="code-acp-submission-status">
              {message.status === 'queued'
                ? copy.messageQueuedForDelivery
                : message.status === 'unknown'
                  ? (message.reconciledUnknown ? copy.messageOutcomeUnconfirmed : copy.messageOutcomeUnknown)
                  : message.status === 'submitting'
                    ? copy.messageAwaitingAcceptance
                    : copy.messageNotAccepted}
            </span>
            {message.status === 'failed' || message.status === 'unknown' ? (
              <>
                <button type="button" data-testid="code-acp-submission-retry" disabled={index !== 0} onClick={() => onRetrySubmission(message.id)}>
                  {message.status === 'unknown' ? copy.checkSubmission : copy.retry}
                </button>
                {canDiscardComposerSubmission(message) ? <button type="button" className="icon" data-testid="code-acp-submission-discard" aria-label={message.status === 'unknown' ? copy.discardUnconfirmedMessage : copy.discardQueuedMessage} title={message.status === 'unknown' ? copy.discardUnconfirmedMessage : copy.discardQueuedMessage} onClick={() => onDiscardSubmission(message.id)}>
                  <CloseGlyph />
                </button> : null}
              </>
            ) : null}
          </div>
        </div>
      ))}
      {pendingFollowUp?.messages.map(message => (
        <div className="code-agent-transcript-outbox-message queued" data-testid="code-acp-pending-followup-row" key={message.id}>
          {!projectedIds.has(message.id) && <MessageBody message={message} />}
          <div className="code-pending-followup-actions">
            <span className="code-pending-followup-icon" data-testid="code-acp-pending-followup-queue-icon" aria-hidden="true"><QueuedFollowUpGlyph /></span>
            <span className="code-acp-submission-status">{copy.messageQueuedForDelivery}</span>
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
  )
}
