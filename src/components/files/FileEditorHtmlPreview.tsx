import { useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { WorkspaceMediaContext } from '@/hooks/useWorkspaceMedia'
import { transcriptVideoFilePath } from '@/lib/transcript-file-links'
import {
  buildWorkspaceHtmlPreviewDocument,
  projectHtmlLink,
  projectPreviewTarget,
  workspaceHtmlPreviewRefreshDelay,
} from '@/lib/workspace-html-preview'
import type { OpenWorkspaceFile, WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import { isGlobalWorkspaceFilesAgentId } from '@/lib/global-workspace-files'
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
  onOpenFilePath: (agentId: string, path: string, target?: WorkspaceFileOpenTarget) => void
}

async function readHtmlSource(response: Response, expectedSize: number) {
  // Count decompressed bytes and decode incrementally instead of holding a second
  // file-sized ArrayBuffer. A partial document must never reach the sandbox.
  if (!response.body) throw new Error('Missing preview body')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let source = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > expectedSize) {
      await reader.cancel()
      throw new Error('Unexpected preview size')
    }
    source += decoder.decode(value, { stream: true })
  }
  if (size !== expectedSize) throw new Error('Incomplete preview')
  return source + decoder.decode()
}

export function FileEditorHtmlPreview({ activeTabDomId, copy, openFile, allowInteraction, onOpenFilePath }: FileEditorHtmlPreviewProps) {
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
      const html = await readHtmlSource(response, file.size)
      if (!cancelled) setFullSource(html)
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
          onOpenFilePath={onOpenFilePath}
          allowInteraction={allowInteraction && !window.farmingDesktop} />
      )}
    </section>
  )
}

function HtmlPreviewFrame({ copy, openFile, source, allowInteraction, onOpenFilePath }: Omit<FileEditorHtmlPreviewProps, 'activeTabDomId'> & { source: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const media = useContext(WorkspaceMediaContext)
  const fragment = openFile.htmlPreviewRequest?.fragment ?? ''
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

  const rootUrl = new URL(workspaceHtmlPreviewUrl(previewId, 'root'), window.location.href).href
  const sessionBase = new URL(workspaceHtmlPreviewUrl(previewId, 'base'), window.location.href).href
  // A real directory hierarchy lets ../ links resolve without leaving the scoped root.
  const parent = openFile.file.path.split('/').slice(0, -1)
  const baseUrl = parent.length && !isGlobalWorkspaceFilesAgentId(openFile.agentId) && !openFile.exactExternal
    ? rootUrl + parent.map(encodeURIComponent).join('/') + '/'
    : sessionBase
  const previewDocument = useMemo(() => previewId
    ? buildWorkspaceHtmlPreviewDocument(previewSource, baseUrl, rootUrl, allowInteraction, fragment)
    : '', [previewId, previewSource, baseUrl, rootUrl, allowInteraction, fragment])

  // Keep large inline assets out of the outer DOM. The frame keeps the same
  // opaque sandbox and CSP. Release the temporary URL on load or cancellation.
  const useBlob = !window.farmingDesktop && openFile.file.preview?.kind === 'large-text'
  useLayoutEffect(() => {
    const iframe = frame.current
    if (!iframe || !useBlob || !previewDocument) return
    const url = URL.createObjectURL(new Blob([previewDocument], { type: 'text/html;charset=utf-8' }))
    const release = () => URL.revokeObjectURL(url)
    iframe.addEventListener('load', release, { once: true })
    iframe.src = url
    return () => {
      iframe.removeEventListener('load', release)
      release()
    }
  }, [previewDocument, useBlob])

  const navigate = useEffectEvent((href: unknown) => {
    const target = projectHtmlLink(href, sessionBase, rootUrl)
    if (!allowInteraction || !target) return
    onOpenFilePath(openFile.agentId, target.path, {
      sourceAgentId: openFile.sourceAgentId,
      interactiveHtml: true,
      htmlFragment: target.fragment,
      suppressSearchOnMiss: true,
    })
  })
  useLayoutEffect(() => {
    if (!allowInteraction || !previewDocument) return
    let port: MessagePort | undefined
    const clips = new Map<string, () => void>()
    function followClips(sources: unknown[]) {
      if (!media) return
      const next = new Set(sources.slice(0, 256))
      clips.forEach((release, src) => {
        if (next.has(src)) return
        release()
        clips.delete(src)
      })
      for (const src of next) {
        if (typeof src !== 'string' || clips.has(src)) continue
        const target = projectPreviewTarget(src, sessionBase, rootUrl)
        if (!target || !transcriptVideoFilePath(target.path)) continue
        const binding = media(openFile.agentId, target.path)
        clips.set(src, binding.subscribe(() => port?.postMessage(src)))
      }
    }
    function connect(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null'
        || event.data !== 'workspace-html-navigation' || !event.ports[0]) return
      window.removeEventListener('message', connect)
      port = event.ports[0]
      port.onmessage = ({ data }) => Array.isArray(data) ? followClips(data) : navigate(data)
    }
    window.addEventListener('message', connect)
    return () => {
      window.removeEventListener('message', connect)
      port?.close()
      clips.forEach(release => release())
    }
  }, [allowInteraction, previewDocument, media, openFile.agentId, sessionBase, rootUrl])

  if (error) return <div className="code-file-diff-state error">{error}</div>
  if (!previewId) return <div className="code-file-diff-state">{copy.loading}</div>
  return (
    <iframe ref={frame} className="code-file-html-preview" data-testid="code-file-html-preview"
      allowFullScreen
      sandbox={allowInteraction ? 'allow-scripts' : ''} referrerPolicy="no-referrer"
      srcDoc={useBlob ? undefined : previewDocument} title={copy.previewFor(openFile.file.path)} />
  )
}
