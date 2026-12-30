import { normalizeComposerDocument, composerDocumentPrompt } from '../shared/composer-document.js';
import type { ComposerSubmissionStatus } from '../shared/composer-submission.js';
import type { ComposerStatusRequestMessage } from '../shared/browser-protocol.js';
import { CHAT_PROMPT_MAX_ENCODED_BYTES, CHAT_ATTACHMENT_MAX_COUNT } from '../shared/chat-capacity.js';
import type {
  AcpPermissionResponseMessage,
  ComposerInputMessage,
} from '../shared/browser-protocol.js';
import { attachmentExtension } from './attachment-upload.cjs';
import { resolveInputTargetAgentId } from './input-routing.cjs';
import { isSameOrDescendantPath } from './path-containment.cjs';
import { reportWebSocketAdmissionFailure } from './websocket-admission-errors.cjs';

const path = require('path');
const { pathToFileURL } = require('url');

interface WebSocketAcpClient {
  agentId?: string;
  focusedAgentId?: string | null;
  readyState: number;
  send(data: string): void;
}

interface ComposerAttachment {
  kind?: unknown;
  path?: unknown;
  type?: unknown;
}

interface ComposerInputWithAttachments extends ComposerInputMessage {
  attachments?: ComposerAttachment[];
}

interface ComposerError extends Error {
  uncertain?: boolean;
}

interface WebSocketAcpPorts {
  openState: number;
  attachmentsRoot: string;
  readAttachment(filePath: string): Promise<Buffer>;
  agentRuntimeKind(agentId: string): unknown;
  sendComposerMessage(
    agentId: string,
    content: unknown[],
    options: { requestId: string; delivery: 'auto' | 'prompt' | 'steer'; expectedTurnId?: string; onPhase?: (status: ComposerSubmissionStatus) => void },
  ): Promise<unknown>;
  composerSubmissionStatus?(agentId: string, requestId: string): ComposerSubmissionStatus | Promise<ComposerSubmissionStatus>;
  respondToAcpPermission(
    agentId: string,
    requestId: string,
    optionId: string,
    cancelled: boolean,
  ): unknown;
}

function caughtError(error: unknown): ComposerError {
  if (error instanceof Error) return error as ComposerError;
  const normalized = new Error(String(error)) as ComposerError;
  if (error && typeof error === 'object') Object.assign(normalized, error);
  return normalized;
}

function sendJson(
  client: WebSocketAcpClient,
  value: Record<string, unknown>,
  openState: number,
): void {
  if (client.readyState !== openState) return;
  try {
    client.send(JSON.stringify(value));
  } catch {
    // The operation is already terminal. A socket close race must not create
    // another rejection or replay a mutation.
  }
}

function attachmentMimeType(kind: 'audio' | 'image' | 'resource', value: unknown): string {
  if (typeof value !== 'string') return '';
  if (kind === 'image' && !/^image\/(?:png|jpe?g|gif|webp)$/i.test(value)) return '';
  if (kind !== 'image' && !attachmentExtension(kind, value)) return '';
  return value.toLowerCase();
}

export async function buildComposerContent(
  ports: Pick<WebSocketAcpPorts, 'attachmentsRoot' | 'readAttachment'>,
  message: { message?: unknown; document?: unknown; attachments?: ComposerAttachment[] },
) {
  const attachmentsRoot = path.resolve(ports.attachmentsRoot);
  const composerMessage = typeof message.message === 'string' ? message.message : '';
  const content: unknown[] = [];
  const document = normalizeComposerDocument(message.document);
  if (message.document !== undefined && (!document || composerDocumentPrompt(document) !== composerMessage)) {
    throw new Error('Chat document is invalid or does not match its message.');
  }
  if (composerMessage.trim()) content.push({ type: 'text', text: composerMessage,
    ...(document ? { _meta: { farmingInputDocument: document } } : {}),
  });
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  if (attachments.length > CHAT_ATTACHMENT_MAX_COUNT) throw new Error('Too many Chat attachments');
  let encodedBytes = Buffer.byteLength(JSON.stringify(content));
  if (encodedBytes > CHAT_PROMPT_MAX_ENCODED_BYTES) throw new Error('Chat message exceeds the encoded submission limit');
  for (const attachment of attachments) {
    if (attachment?.kind === 'resource' && typeof attachment.path !== 'string') throw new Error('Missing binary attachment path.');
    if (
      (attachment?.kind !== 'image' && attachment?.kind !== 'audio' && attachment?.kind !== 'resource')
      || typeof attachment.path !== 'string'
    ) continue;
    const filePath = path.resolve(attachment.path);
    if (
      filePath === attachmentsRoot
      || !isSameOrDescendantPath(attachmentsRoot, filePath)
    ) {
      if (attachment.kind === 'resource') throw new Error('Invalid binary attachment path.');
      continue;
    }
    const mimeType = attachmentMimeType(attachment.kind, attachment.type);
    if (!mimeType) {
      if (attachment.kind === 'resource') throw new Error('Unsupported binary attachment type.');
      continue;
    }
    let data: Buffer;
    try {
      data = await ports.readAttachment(filePath);
    } catch {
      if (attachment.kind === 'resource') throw new Error('Cannot read the attached file. Attach it again.');
      // The text fallback already explains failed or unavailable uploads.
      continue;
    }
    if (data.length === 0 || (attachment.kind === 'image' && data.length > 12 * 1024 * 1024)) {
      if (attachment.kind === 'resource') throw new Error('The attached file is empty.');
      continue;
    }
    encodedBytes += 4 * Math.ceil(data.length / 3) + Buffer.byteLength(filePath) * 8 + 1024;
    if (encodedBytes > CHAT_PROMPT_MAX_ENCODED_BYTES) {
      throw new Error('Chat attachments exceed the combined submission limit. Send fewer or smaller attachments.');
    }
    const uri = pathToFileURL(filePath).href;
    const encoded = data.toString('base64');
    content.push(attachment.kind === 'resource'
      ? { type: 'resource', resource: { uri, mimeType, blob: encoded } }
      : { type: attachment.kind, data: encoded, mimeType, path: filePath, uri });
  }
  return content;
}

function createWebSocketAcpHandlers<Client extends WebSocketAcpClient>(ports: WebSocketAcpPorts) {
  const composerInput = (client: Client, message: ComposerInputWithAttachments): void => {
    const targetAgentId = resolveInputTargetAgentId(client, message);
    const requestId = typeof message.requestId === 'string' ? message.requestId.trim() : '';
    const delivery = message.delivery === 'steer' || message.delivery === 'prompt'
      ? message.delivery
      : 'auto';
    const responseAgentId = targetAgentId
      || (typeof message.agentId === 'string' ? message.agentId : '');
    const respond = (accepted: boolean, responseMessage = '', uncertain = false): void => {
      if (!requestId || !responseAgentId) return;
      sendJson(client, {
        type: 'composer-input-result',
        requestId,
        agentId: responseAgentId,
        accepted,
        ...(responseMessage ? { message: responseMessage } : {}),
        ...(uncertain ? { uncertain: true } : {}),
      }, ports.openState);
    };

    void (async () => {
      if (!/^[A-Za-z0-9._:-]{1,160}$/.test(requestId)) {
        if (responseAgentId) {
          sendJson(client, {
            type: 'composer-input-result',
            requestId: requestId || 'invalid-request',
            agentId: responseAgentId,
            accepted: false,
            message: 'Structured Composer input requires a valid requestId',
          }, ports.openState);
        }
        return;
      }

      const content = await buildComposerContent(ports, message);

      if (!targetAgentId || content.length === 0) {
        respond(false, 'Composer message is empty');
        return;
      }
      if (ports.agentRuntimeKind(targetAgentId) !== 'acp') {
        respond(false, 'Terminal Composer input requires the active terminal owner');
        return;
      }

      try {
        await ports.sendComposerMessage(targetAgentId, content, { requestId, delivery,
          ...(message.expectedTurnId ? { expectedTurnId: message.expectedTurnId } : {}),
          onPhase: status => sendJson(client, { type: 'composer-input-status', agentId: targetAgentId, requestId, ...status }, ports.openState) });
        respond(true);
      } catch (error) {
        const normalized = caughtError(error);
        respond(
          false,
          normalized.message || 'Failed to send Composer message',
          normalized.uncertain === true,
        );
      }
    })().catch((error: unknown) => {
      const normalized = caughtError(error);
      respond(false, normalized.message || 'Failed to send Composer message', normalized.uncertain === true);
    });
  };

  const acpPermissionResponse = (
    client: Client,
    message: AcpPermissionResponseMessage,
  ): void => {
    try {
      const result = ports.respondToAcpPermission(
        message.agentId,
        message.requestId,
        message.optionId,
        message.cancelled === true,
      );
      void Promise.resolve(result).catch((error: unknown) => {
        reportWebSocketAdmissionFailure(client, caughtError(error), {
          openState: ports.openState,
          fallbackMessage: 'Failed to respond to ACP permission',
        });
      });
    } catch (error) {
      reportWebSocketAdmissionFailure(client, caughtError(error), {
        openState: ports.openState,
        fallbackMessage: 'Failed to respond to ACP permission',
      });
    }
  };

  const composerStatus = async (client: Client, message: ComposerStatusRequestMessage) => {
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(message.requestId)) return;
    let status: ComposerSubmissionStatus;
    try {
      status = await ports.composerSubmissionStatus?.(message.agentId, message.requestId) || { phase: 'unknown', updatedAt: Date.now() };
    } catch {
      status = { phase: 'unknown', updatedAt: Date.now() };
    }
    sendJson(client, { type: 'composer-input-status', agentId: message.agentId, requestId: message.requestId, ...status }, ports.openState);
  };
  return { acpPermissionResponse, composerInput, composerStatus };
}

export {
  createWebSocketAcpHandlers,
  type WebSocketAcpClient,
  type WebSocketAcpPorts,
};
