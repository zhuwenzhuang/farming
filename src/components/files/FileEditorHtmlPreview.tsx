import { useEffect, useMemo, useState } from 'react'
import {
  buildWorkspaceHtmlPreviewDocument,
  workspaceHtmlPreviewRefreshDelay,
} from '@/lib/workspace-html-preview'
import type { OpenWorkspaceFile } from '@/lib/workspace-open-files'
import {
  createWorkspaceHtmlPreview,
  deleteWorkspaceHtmlPreview,
  rawWorkspaceFileUrl,
  workspaceHtmlPreviewUrl,
} from '@/lib/workspace-files'
import type { CodeCopy } from '../code/copy'

interface FileEditorHtmlPreviewProps {
  activeTabDomId: string
  copy: CodeCopy
  openFile: OpenWorkspaceFile
  allowInteraction: boolean
}

export function FileEditorHtmlPreview({ activeTabDomId, copy, openFile, allowInteraction }: FileEditorHtmlPreviewProps) {
  const { agentId, exactExternal, file } = openFile
  const truncated = file.preview?.kind === 'large-text' && file.preview.truncated
  const [fullSource, setFullSource] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<'htmlPreviewTooLarge' | 'htmlPreviewFailed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!truncated) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 30_000)
    let cancelled = false
    const url = rawWorkspaceFileUrl(agentId, file.path, file.sha1, { exactExternal, htmlPreview: true })
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok || response.headers.get('X-Workspace-File-Sha1') !== file.sha1) {
        if (!cancelled) setLoadError(response.status === 413 ? 'htmlPreviewTooLarge' : 'htmlPreviewFailed')
        return
      }
      // HTTP compression changes or omits Content-Length. Verify decoded bytes.
      const bytes = await response.arrayBuffer()
      if (cancelled) return
      if (bytes.byteLength !== file.size) setLoadError('htmlPreviewFailed')
      else setFullSource(new TextDecoder().decode(bytes))
    }).catch(() => {
      if (!cancelled) setLoadError('htmlPreviewFailed')
    }).finally(() => window.clearTimeout(timer))
    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [agentId, exactExternal, file.path, file.sha1, file.size, truncated, attempt])

  const source = truncated ? fullSource : openFile.draft
  return (
    <section className="code-file-preview-panel html" data-testid="code-file-html-preview-panel"
      role="tabpanel" aria-labelledby={activeTabDomId} tabIndex={-1}>
      {loadError ? (
        <div className="code-file-diff-state error" role="alert">
          {copy[loadError]}
          {loadError !== 'htmlPreviewTooLarge' && (
            <button type="button" className="code-file-change-review" onClick={() => {
              setLoadError(null)
              setAttempt(value => value + 1)
            }}>{copy.retry}</button>
          )}
        </div>
      ) : source === null ? (
        <div className="code-file-diff-state" role="status">{copy.loading}</div>
      ) : (
        <HtmlPreviewFrame copy={copy} openFile={openFile} source={source}
          allowInteraction={allowInteraction && !window.farmingDesktop} />
      )}
    </section>
  )
}

function HtmlPreviewFrame({ copy, openFile, source, allowInteraction }: Omit<FileEditorHtmlPreviewProps, 'activeTabDomId'> & { source: string }) {
  const [previewId, setPreviewId] = useState('')
  const [sessionGeneration, setSessionGeneration] = useState(0)
  const [error, setError] = useState('')
  const [previewSource, setPreviewSource] = useState(source)

  useEffect(() => {
    const timeout = window.setTimeout(() => setPreviewSource(source), 200)
    return () => window.clearTimeout(timeout)
  }, [source])

  useEffect(() => {
    let cancelled = false
    let ownedPreviewId = ''
    let refreshTimeout = 0
    setPreviewId('')
    setError('')

    void createWorkspaceHtmlPreview(openFile.agentId, openFile.file.path, {
      exactExternal: openFile.exactExternal,
    }).then(preview => {
      if (cancelled) {
        void deleteWorkspaceHtmlPreview(preview.id)
        return
      }
      ownedPreviewId = preview.id
      setPreviewId(preview.id)
      refreshTimeout = window.setTimeout(
        () => setSessionGeneration(generation => generation + 1),
        workspaceHtmlPreviewRefreshDelay(preview.expiresAt),
      )
    }).catch(reason => {
      if (cancelled) return
      setError(reason instanceof Error ? reason.message : String(reason || 'HTML preview failed'))
    })

    return () => {
      cancelled = true
      window.clearTimeout(refreshTimeout)
      if (ownedPreviewId) void deleteWorkspaceHtmlPreview(ownedPreviewId)
    }
  }, [openFile.agentId, openFile.exactExternal, openFile.file.path, sessionGeneration])

  const previewDocument = useMemo(() => {
    if (!previewId) return ''
    const baseUrl = new URL(workspaceHtmlPreviewUrl(previewId, 'base'), window.location.href).toString()
    const rootUrl = new URL(workspaceHtmlPreviewUrl(previewId, 'root'), window.location.href).toString()
    return buildWorkspaceHtmlPreviewDocument(
      previewSource,
      baseUrl,
      rootUrl,
      allowInteraction,
    )
  }, [previewId, previewSource, allowInteraction])

  if (error) return <div className="code-file-diff-state error">{error}</div>
  if (!previewId) return <div className="code-file-diff-state">{copy.loading}</div>
  return (
    <iframe className="code-file-html-preview" data-testid="code-file-html-preview"
      sandbox={allowInteraction ? 'allow-scripts' : ''} referrerPolicy="no-referrer"
      srcDoc={previewDocument} title={copy.previewFor(openFile.file.path)} />
  )
}
