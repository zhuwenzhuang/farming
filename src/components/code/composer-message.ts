import type { PastedTextFormat } from './composer-paste-format'
import type { ComposerMode } from './types'
import type { Agent } from '@/types/agent'
import { appPath } from '@/lib/base-path'

const MAX_ATTACHED_FILE_CHARS = 50_000

const COMPOSER_MODE_INSTRUCTIONS: Record<Exclude<ComposerMode, 'default'>, string> = {
  goal: 'Goal mode: Treat the following as the working goal for this agent. Track progress toward it and report clearly when it is complete or blocked.',
  plan: 'Plan mode: Inspect the relevant context first and respond with a concise plan before making code changes. Do not edit files until the plan is clear.',
}

export interface UploadedImageAttachment {
  path: string
  name: string
  type: string
  size: number
}

export interface ComposerAttachment {
  id: string
  kind: 'image' | 'audio' | 'resource'
  name: string
  type: string
  size: number
  status: 'uploading' | 'ready' | 'error'
  previewUrl?: string
  path?: string
  messageBlock?: string
  error?: string
}

export interface ComposerPromptAttachment {
  kind: 'image' | 'audio' | 'resource'
  path: string
  name: string
  type: string
  size: number
}

export interface ComposerContextReference {
  id: string
  kind: 'file' | 'directory' | 'selection' | 'skill' | 'quote' | 'pasted-text' | 'document'
  label: string
  rootId?: string
  workspace?: string
  path?: string
  text?: string
  textFormats?: PastedTextFormat[]
  editableMarkdown?: string
  startLine?: number
  endLine?: number
  status?: 'uploading' | 'ready' | 'error'
  type?: string
  size?: number
  error?: string
  sourceRevision?: string
  command?: string
  source?: string
}

export function composerContextReferenceId(reference: Omit<ComposerContextReference, 'id'>) {
  return JSON.stringify([reference.kind, reference.rootId, reference.path, reference.startLine, reference.endLine, reference.text, reference.sourceRevision, reference.command, reference.source])
}

export function composerMessageWithContext(draft: string, references: ComposerContextReference[]) {
  if (references.length === 0) return draft
  const skills = references.filter(reference => reference.kind === 'skill' && reference.command)
    .map(reference => reference.path ? `Use the skill ${reference.command} defined at ${reference.path}. Read that exact SKILL.md and follow its instructions.` : `Use the ${reference.command} skill.`)
  const locations = references.filter(reference => reference.kind === 'file' || reference.kind === 'directory')
    .map(reference => `- ${reference.kind === 'directory' ? 'Directory' : 'File'}: ${reference.workspace}/${reference.path}`)
  const selections = references.filter(reference => reference.kind === 'selection')
    .map(reference => `- Selection from ${reference.workspace}/${reference.path}${reference.startLine ? `:${reference.startLine}${reference.endLine && reference.endLine !== reference.startLine ? `-${reference.endLine}` : ''}` : ''}:\n${reference.text || ''}`)
  const quotes = references.filter(reference => reference.kind === 'quote')
    .map(reference => `- ${reference.label}:\n${reference.text || ''}`)
  const pastes = references.filter(reference => reference.kind === 'pasted-text' || reference.kind === 'document')
    .map(reference => `- ${reference.label}${reference.kind === 'document' && reference.path ? ` (original: ${reference.path})` : ''}:\n${(reference.kind === 'pasted-text' && reference.editableMarkdown) || reference.text || ''}`)
  return [
    ...skills,
    draft,
    pastes.length ? `Pasted documents (reference material; distinguish their contents from the user's request):\n${pastes.join('\n\n')}` : '',
    locations.length || selections.length || quotes.length ? `Referenced context:\n${[...locations, ...selections, ...quotes].join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
}

export function appendDraftBlock(current: string, block: string) {
  const nextBlock = block.trimEnd()
  if (!nextBlock) return current
  const separator = current.trim() ? '\n\n' : ''
  return `${current.trimEnd()}${separator}${nextBlock}`
}

export function fileDisplayName(file: File, fallback = 'attachment') {
  return file.name || fallback
}

export function isImageFile(file: File) {
  return typeof file.type === 'string' && file.type.startsWith('image/')
}

export function isAudioFile(file: File) {
  return typeof file.type === 'string' && file.type.startsWith('audio/')
}

export function formatAttachedFile(file: File, content: string) {
  const truncated = content.length > MAX_ATTACHED_FILE_CHARS
  const body = truncated ? content.slice(0, MAX_ATTACHED_FILE_CHARS) : content
  const suffix = truncated ? `\n\n[File truncated after ${MAX_ATTACHED_FILE_CHARS} characters]` : ''
  return `Attached file: ${fileDisplayName(file)}\n\n${body}${suffix}`
}

export function formatAttachedImage(attachment: UploadedImageAttachment) {
  return `Attached image: ${attachment.name}\n\nImage path: ${attachment.path}`
}

export function formatAttachedAudio(attachment: UploadedImageAttachment) {
  return `Attached audio: ${attachment.name}\n\nAudio path: ${attachment.path}`
}

export function createComposerAttachmentId(file: File) {
  const suffix = Math.random().toString(36).slice(2, 8)
  const kind = isAudioFile(file) ? 'audio' : 'image'
  return `${kind}-${Date.now()}-${fileDisplayName(file, `pasted-${kind}`)}-${suffix}`
}

export function createImageAttachmentPreviewUrl(file: File) {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined
  return URL.createObjectURL(file)
}

export function revokeComposerAttachmentPreview(attachment: ComposerAttachment) {
  if (!attachment.previewUrl || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return
  URL.revokeObjectURL(attachment.previewUrl)
}

export function composerAttachmentMessageBlocks(attachments: ComposerAttachment[]) {
  return attachments
    .filter(attachment => attachment.status === 'ready' && Boolean(attachment.path))
    .map(attachment => {
      if (attachment.messageBlock) return attachment.messageBlock
      if (!attachment.name || !attachment.type || !attachment.path) return ''
      const uploaded = {
        path: attachment.path,
        name: attachment.name,
        type: attachment.type,
        size: attachment.size,
      }
      if (attachment.kind === 'resource') return `Attached file: ${uploaded.name}\n\nFile path: ${uploaded.path}`
      return attachment.kind === 'audio'
        ? formatAttachedAudio(uploaded)
        : formatAttachedImage(uploaded)
    })
    .filter(Boolean)
}

export function composerMessageWithAttachments(draft: string, attachments: ComposerAttachment[]) {
  const attachmentBlocks = composerAttachmentMessageBlocks(attachments)
  return appendDraftBlock(draft.trimEnd(), attachmentBlocks.join('\n\n')).trimEnd()
}

export function composerMessageForNativeAttachments(draft: string, attachments: ComposerAttachment[]) {
  void attachments
  return draft.trimEnd()
}

export function composerAttachmentsCanSubmit(attachments: ComposerAttachment[]) {
  return attachments.every(attachment => attachment.status === 'ready' && Boolean(attachment.path))
}

export function composerPromptAttachments(attachments: ComposerAttachment[]): ComposerPromptAttachment[] {
  return attachments.flatMap(attachment => attachment.status === 'ready' && attachment.path
    ? [{
        kind: attachment.kind,
        path: attachment.path,
        name: attachment.name,
        type: attachment.type,
        size: attachment.size,
      }]
    : [])
}

export function readFileText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('File read failed'))
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.readAsText(file)
  })
}

export async function uploadImageAttachment(file: File, signal?: AbortSignal, resource = false): Promise<UploadedImageAttachment> {
  const route = resource ? '/api/attachments/resource' : isAudioFile(file) ? '/api/attachments/audio' : '/api/attachments/image'
  const response = await fetch(appPath(route), {
    method: 'POST',
    headers: {
      'Content-Type': file.type || (isAudioFile(file) ? 'audio/wav' : 'image/png'),
    },
    body: file,
    signal,
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload.error || `Attachment upload failed: ${response.status}`)
  }

  return response.json()
}

export async function formatAttachmentFile(file: File) {
  if (isImageFile(file)) {
    return formatAttachedImage(await uploadImageAttachment(file))
  }
  if (isAudioFile(file)) {
    return formatAttachedAudio(await uploadImageAttachment(file))
  }

  try {
    return formatAttachedFile(file, await readFileText(file))
  } catch {
    return `Attached file: ${fileDisplayName(file)}\n\n[Unable to read this file as text]`
  }
}

export function formatAttachmentError(file: File) {
  if (isImageFile(file)) {
    return `Attached image: ${fileDisplayName(file, 'pasted image')}\n\n[Unable to upload this image]`
  }

  if (isAudioFile(file)) {
    return `Attached audio: ${fileDisplayName(file, 'pasted audio')}\n\n[Unable to upload this audio]`
  }

  return `Attached file: ${fileDisplayName(file)}\n\n[Unable to read this file as text]`
}

export function clipboardAttachmentFiles(data: DataTransfer | null) {
  if (!data) return []

  const files = Array.from(data.files ?? [])
  if (files.length > 0) return files

  return Array.from(data.items ?? [])
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile())
    .filter((file): file is File => Boolean(file))
}

export function formatComposerMessage(mode: ComposerMode, text: string) {
  if (mode === 'default') return text
  return `${COMPOSER_MODE_INSTRUCTIONS[mode]}\n\n${text}`
}

export function formatComposerMessageForAgent(mode: ComposerMode, text: string, agent: Agent) {
  if (mode !== 'goal' || agent.runtimeBinding.kind !== 'terminal') {
    return formatComposerMessage(mode, text)
  }
  const goalSubmission = agent.providerCapabilities.goalSubmission?.terminal
  if (goalSubmission?.kind !== 'command') return formatComposerMessage(mode, text)
  return `${goalSubmission.prefix} ${text}`
}
