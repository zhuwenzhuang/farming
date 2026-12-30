import {
  createContext,
  forwardRef,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type ReactNode,
} from 'react'
import { defaultUrlTransform, type Components } from 'react-markdown'
import { flushSync } from 'react-dom'
import { MarkdownOutline } from './MarkdownOutline'
import { MarkdownSurface } from '../markdown/MarkdownSurface'
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchRef } from 'react-zoom-pan-pinch'
import { parse as parseYaml } from 'yaml'
import { LocalErrorBoundary, LocalRenderFault } from '@/components/LocalErrorBoundary'
import { RefreshGlyph, CopyGlyph, ScreenFullGlyph } from '@/components/IconGlyphs'
import { MarkdownCodeBlock } from '@/components/MarkdownCodeBlock'
import { MediaPlayer } from '@/components/MediaPlayer'
import { workspaceShareAbsolutePath } from '@/lib/workspace-share-target'
import { playableMedia } from '../../../shared/playable-media'
import { useWorkspaceMediaUrl } from '@/hooks/useWorkspaceMedia'
import { ContentViewerDialog } from '@/components/ContentViewerDialog'
import { hastContainsEmbeddedMedia } from '../code/transcript-images'
import { useMermaidRender } from '@/hooks/useMermaidRender'
import { createMermaidRenderer } from '@/lib/mermaid-renderer'
import type { PendingRichContent } from '@/lib/streaming-markdown'
import { writeClipboardText } from '@/lib/clipboard'
import { decodeFileUrlPath } from '@/lib/file-url-path'
import {
  fileReferenceDisplayText,
  isExternalTranscriptHref,
  transcriptMediaSource,
  transcriptFileTargetFromHref,
} from '@/lib/transcript-file-links'
import {
  markdownHeadingSlug,
  splitLargeMarkdownSections,
  type LargeMarkdownSection,
} from '@/lib/large-markdown-sections'
import {
  normalizeMarkdownPreviewSource,
} from '@/lib/markdown-preview-compatibility'
import { rawWorkspaceFileUrl } from '@/lib/workspace-files'
import { decodeMermaidCharacterReferences } from '@/lib/mermaid-source'
import { markdownTextContent, mermaidCodeBlockSource } from '@/lib/react-markdown-content'
import { workspaceEditorBasename, workspaceEditorModelKey } from '@/lib/workspace-editor-model'
import type { OpenWorkspaceFile, WorkspaceFileOpenTarget } from '@/lib/workspace-open-files'
import type { CodeCopy } from '../code/copy'
import { appearanceTheme, type ResolvedAppearance } from '../../../shared/appearance-themes'

interface FileEditorMarkdownPreviewProps {
  activeTabDomId: string
  openFile: OpenWorkspaceFile
  onOpenFilePath: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  initialScrollTop?: number
  onScrollTopChange?: (scrollTop: number) => void
  copy: CodeCopy
  previewRefreshRevision?: number
  wideLayout: boolean
}

export interface FileEditorMarkdownPreviewHandle {
  prepareForLayoutChange: () => void
}

type MarkdownHeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
type MarkdownFrontMatterEntry = { key: string; value: string }
type MarkdownFrontMatter = {
  raw: string
  entries: MarkdownFrontMatterEntry[]
  error?: string
}
type MarkdownPreviewContextValue = {
  openFile: OpenWorkspaceFile
  onOpenFilePath: (agentId: string, filePath: string, target?: WorkspaceFileOpenTarget) => Promise<void> | void
  copy: CodeCopy
  nextHeadingId: (children: ReactNode) => string
  previewRefreshRevision: number
}

const renderCodeMermaid = createMermaidRenderer(async () => (await import('mermaid')).default)
const MERMAID_FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
const LARGE_MARKDOWN_PREVIEW_CHARACTERS = 256 * 1024
const LARGE_MARKDOWN_SECTION_BLOCKS = 40
const LARGE_MARKDOWN_OVERSCAN_PX = 1_200
const LARGE_MARKDOWN_INITIAL_SECTIONS = 2
const MarkdownPreviewContext = createContext<MarkdownPreviewContextValue | null>(null)

type LargeMarkdownRenderRange = {
  start: number
  end: number
}
type MarkdownPreviewLayout = 'readable' | 'wide'
type MarkdownReadingAnchor = {
  element: HTMLElement
  fallbackSectionIndex: string | null
  fallbackSectionProgress: number
  readingIdentity: string
  progress: number
  viewportY: number
}

function useMarkdownPreviewContext() {
  const value = useContext(MarkdownPreviewContext)
  if (!value) throw new Error('Markdown preview context is missing')
  return value
}

function dirname(filePath: string) {
  const parts = filePath.split('/').filter(Boolean)
  parts.pop()
  return parts.join('/')
}

function isExternalResource(value: string) {
  return /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value) || /^(?:mailto|tel):/i.test(value)
}

function normalizeWorkspaceResourcePath(basePath: string, value: string) {
  const [encodedPathPart] = value.split(/[?#]/, 1)
  const pathPart = decodeFileUrlPath(encodedPathPart || '')
  if (!pathPart || pathPart.startsWith('/') || pathPart.startsWith('#') || isExternalResource(pathPart)) return null
  const baseSegments = dirname(basePath).split('/').filter(Boolean)
  const resourceSegments = pathPart.split('/')
  const nextSegments = [...baseSegments]
  for (const segment of resourceSegments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (nextSegments.length === 0) return null
      nextSegments.pop()
      continue
    }
    nextSegments.push(segment)
  }
  return nextSegments.join('/')
}

function markdownImageUrl(openFile: OpenWorkspaceFile, src: string, previewRefreshRevision: number) {
  if (!src || src.startsWith('#') || isExternalResource(src) || src.startsWith('data:')) return src
  const workspacePath = normalizeWorkspaceResourcePath(openFile.file.path, src)
  return workspacePath
    ? `${rawWorkspaceFileUrl(openFile.agentId, workspacePath)}&previewRefresh=${previewRefreshRevision}`
    : src
}

function markdownLocalMediaPath(openFile: OpenWorkspaceFile, src: string) {
  if (!src || src.startsWith('#')) return ''
  if (src.startsWith('/') || /^file:\/\/\//i.test(src)) {
    const target = transcriptFileTargetFromHref(src, openFile.workspaceRoot)
    if (!target || target.target.lineNumber || target.target.globalRoot || !playableMedia(target.filePath)) {
      return ''
    }
    return target.filePath
  }
  const workspacePath = normalizeWorkspaceResourcePath(openFile.file.path, src)
  return workspacePath && playableMedia(workspacePath) ? workspacePath : ''
}

function markdownWorkspaceLinkTarget(openFile: OpenWorkspaceFile, href: string) {
  if (!href || href.startsWith('#') || isExternalTranscriptHref(href)) return null
  if (href.startsWith('/') || /^file:\/\/\//i.test(href)) {
    return transcriptFileTargetFromHref(href, openFile.workspaceRoot)
  }
  const filePath = normalizeWorkspaceResourcePath(openFile.file.path, href)
  return filePath === null ? null : { filePath: filePath || '.', target: {} }
}

function markdownPreviewUrlTransform(value: string, key: string) {
  // Only preserve file URLs when the click handler or media player can route them through Farming.
  if (key === 'href' && transcriptFileTargetFromHref(value)) return value
  const localMedia = key === 'src' ? transcriptFileTargetFromHref(value) : null
  if (localMedia && playableMedia(localMedia.filePath)) return value
  return defaultUrlTransform(value)
}

function hashMermaidSource(source: string) {
  let hash = 0
  for (let index = 0; index < source.length; index += 1) {
    hash = (hash * 31 + source.charCodeAt(index)) | 0
  }
  return Math.abs(hash).toString(36)
}

function slugifyHeading(value: string) {
  return markdownHeadingSlug(value)
}

function createHeadingIdFactory() {
  const counts = new Map<string, number>()
  return (children: ReactNode) => {
    const base = slugifyHeading(markdownTextContent(children))
    const count = counts.get(base) ?? 0
    counts.set(base, count + 1)
    return count === 0 ? base : `${base}-${count}`
  }
}

function formatFrontMatterValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString()
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function parseFrontMatter(raw: string): MarkdownFrontMatter {
  try {
    const parsed = parseYaml(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        raw,
        entries: Object.entries(parsed as Record<string, unknown>).map(([key, value]) => ({
          key,
          value: formatFrontMatterValue(value),
        })),
      }
    }
    if (parsed === undefined || parsed === null) {
      return { raw, entries: [] }
    }
    return { raw, entries: [{ key: 'value', value: formatFrontMatterValue(parsed) }] }
  } catch (error) {
    return {
      raw,
      entries: [],
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function splitMarkdownFrontMatter(source: string): { body: string; frontMatter: MarkdownFrontMatter | null } {
  const firstLineEnd = source.indexOf('\n')
  const firstLine = source.slice(0, firstLineEnd < 0 ? source.length : firstLineEnd).replace(/\r$/, '')
  if (firstLine.trim() !== '---') return { body: source, frontMatter: null }
  const normalized = source.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')

  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() !== '---') continue
    const raw = lines.slice(1, index).join('\n')
    const body = lines.slice(index + 1).join('\n')
    return { body, frontMatter: parseFrontMatter(raw) }
  }

  return { body: source, frontMatter: null }
}

function MarkdownFrontMatterTable({ frontMatter, copy }: { frontMatter: MarkdownFrontMatter; copy: CodeCopy }) {
  if (frontMatter.error) {
    return (
      <div className="code-markdown-frontmatter error" role="note" aria-label={copy.markdownFrontMatter}>
        <strong>{copy.markdownFrontMatter}</strong>
        <pre>{frontMatter.error}</pre>
      </div>
    )
  }

  if (frontMatter.entries.length === 0) return null

  return (
    <table className="code-markdown-frontmatter" aria-label={copy.markdownFrontMatter}>
      <tbody>
        {frontMatter.entries.map(entry => (
          <tr key={entry.key}>
            <th scope="row">{entry.key}</th>
            <td>{entry.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function sectionIndexAtOffset(offsets: number[], offset: number) {
  let low = 0
  let high = Math.max(0, offsets.length - 2)
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if ((offsets[middle + 1] ?? Number.POSITIVE_INFINITY) <= offset) low = middle + 1
    else high = middle
  }
  return low
}

function markdownReadingAnchor(panel: HTMLElement, readingIdentity: string): MarkdownReadingAnchor | null {
  const article = panel.querySelector<HTMLElement>('.code-markdown-preview')
  if (!article) return null
  const panelRect = panel.getBoundingClientRect()
  const viewportY = Math.min(120, Math.max(24, panel.clientHeight * 0.18))
  const probeY = panelRect.top + viewportY
  const candidates = [
    ...article.querySelectorAll<HTMLElement>(
      'h1, h2, h3, h4, h5, h6, p, pre, blockquote, table, ul, ol, figure',
    ),
  ]
  let anchorElement: HTMLElement | null = null
  let anchorRect: DOMRect | null = null
  let nearestDistance = Number.POSITIVE_INFINITY

  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect()
    if (rect.height <= 0 || rect.bottom <= panelRect.top || rect.top >= panelRect.bottom) continue
    if (rect.top <= probeY && rect.bottom >= probeY) {
      if (!anchorRect || rect.height < anchorRect.height) {
        anchorElement = candidate
        anchorRect = rect
      }
      continue
    }
    if (anchorRect?.top !== undefined && anchorRect.top <= probeY && anchorRect.bottom >= probeY) continue
    const distance = Math.abs(rect.top - probeY)
    if (distance < nearestDistance) {
      nearestDistance = distance
      anchorElement = candidate
      anchorRect = rect
    }
  }

  anchorElement ??= article
  anchorRect ??= article.getBoundingClientRect()
  const section = anchorElement.closest<HTMLElement>('.code-markdown-large-section')
  const sectionRect = section?.getBoundingClientRect()
  const progress = Math.min(1, Math.max(0, (probeY - anchorRect.top) / Math.max(1, anchorRect.height)))
  const fallbackSectionProgress = sectionRect
    ? Math.min(1, Math.max(0, (probeY - sectionRect.top) / Math.max(1, sectionRect.height)))
    : progress
  return {
    element: anchorElement,
    fallbackSectionIndex: section?.dataset.sectionIndex ?? null,
    fallbackSectionProgress,
    readingIdentity,
    progress,
    viewportY,
  }
}

function restoreMarkdownReadingAnchor(
  panel: HTMLElement,
  anchor: MarkdownReadingAnchor,
  readingIdentity: string,
) {
  if (anchor.readingIdentity !== readingIdentity) return false
  const article = panel.querySelector<HTMLElement>('.code-markdown-preview')
  if (!article) return false
  let element = anchor.element
  let progress = anchor.progress
  if (!element.isConnected || !article.contains(element)) {
    if (anchor.fallbackSectionIndex === null) return false
    const section = article.querySelector<HTMLElement>(
      `.code-markdown-large-section[data-section-index="${anchor.fallbackSectionIndex}"]`,
    )
    if (!section) return false
    element = section
    progress = anchor.fallbackSectionProgress
  }
  const panelRect = panel.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  const currentAnchorY = rect.top + (rect.height * progress)
  const desiredAnchorY = panelRect.top + anchor.viewportY
  const maxScrollTop = Math.max(0, panel.scrollHeight - panel.clientHeight)
  panel.scrollTop = Math.min(maxScrollTop, Math.max(0, panel.scrollTop + currentAnchorY - desiredAnchorY))
  return true
}

function MarkdownHeading({
  tag,
  children,
  copy,
  nextHeadingId,
  ...props
}: HTMLAttributes<HTMLHeadingElement> & {
  tag: MarkdownHeadingTag
  children?: ReactNode
  copy: CodeCopy
  nextHeadingId: (children: ReactNode) => string
}) {
  const id = nextHeadingId(children)
  const HeadingTag = tag
  return (
    <HeadingTag {...props} id={id}>
      {children}
      <a className="code-markdown-heading-anchor" href={`#${id}`} aria-label={copy.markdownHeadingAnchor}>
        #
      </a>
    </HeadingTag>
  )
}

const MarkdownH1: Components['h1'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h1" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownH2: Components['h2'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h2" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownH3: Components['h3'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h3" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownH4: Components['h4'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h4" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownH5: Components['h5'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h5" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownH6: Components['h6'] = ({ children, ...props }) => {
  const { copy, nextHeadingId } = useMarkdownPreviewContext()
  return (
    <MarkdownHeading {...props} tag="h6" copy={copy} nextHeadingId={nextHeadingId}>
      {children}
    </MarkdownHeading>
  )
}

const MarkdownLink: Components['a'] = ({ href, children, onClick, ...props }) => {
  const { openFile, onOpenFilePath } = useMarkdownPreviewContext()
  const workspaceTarget = href ? markdownWorkspaceLinkTarget(openFile, href) : null
  const external = href ? isExternalTranscriptHref(href) : false
  const nextHref = workspaceTarget ? '#' : href
  const handleClick = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || !workspaceTarget) return
    event.preventDefault()
    const lineAnchor = href?.match(/#L(\d+)(?:C(\d+))?(?:-L(\d+)(?:C(\d+))?)?$/i)
    void onOpenFilePath(openFile.agentId, workspaceTarget.filePath, {
      ...workspaceTarget.target,
      ...(lineAnchor ? { lineNumber: Number(lineAnchor[1]), column: Number(lineAnchor[2] || 1),
        ...(lineAnchor[3] ? { endLineNumber: Number(lineAnchor[3]), endColumn: Number(lineAnchor[4] || 1) } : {}) } : {}),
      sourceAgentId: openFile.sourceAgentId,
      revealInTree: true,
      suppressSearchOnMiss: true,
    })
  }
  return (
    <a
      {...props}
      href={nextHref}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer' : undefined}
      onClick={handleClick}
    >
      {children}
    </a>
  )
}

const MarkdownParagraph: Components['p'] = ({ node, children, ...props }) => {
  if (hastContainsEmbeddedMedia(node, source => Boolean(transcriptMediaSource(source)))) {
    return <div className="code-markdown-video-paragraph">{children}</div>
  }
  return <p {...props}>{children}</p>
}

const MarkdownImage: Components['img'] = ({ src, alt, ...props }) => {
  const { copy, openFile, previewRefreshRevision } = useMarkdownPreviewContext()
  const media = src && transcriptMediaSource(src)
  const nextSrc = useWorkspaceMediaUrl(src && !media ? markdownImageUrl(openFile, src, previewRefreshRevision) : '')
  if (src && media) {
    const path = media.remote ? '' : markdownLocalMediaPath(openFile, src)
    const mediaUrl = media.remote ? src : path
      ? `${rawWorkspaceFileUrl(openFile.agentId, path, undefined, { exactExternal: openFile.exactExternal })}&previewRefresh=${previewRefreshRevision}`
      : ''
    const label = (alt || '').trim() || fileReferenceDisplayText(src) || workspaceEditorBasename(openFile.file.path)
    return <MediaPlayer kind={media.kind} src={mediaUrl} label={label} copy={copy} testId={`code-markdown-${media.kind}`}
      filePath={path ? workspaceShareAbsolutePath(openFile.exactExternal ? '/' : openFile.workspaceRoot || '', path) : undefined} />
  }
  return (
    <img
      {...props}
      src={nextSrc || undefined}
      alt={alt || workspaceEditorBasename(openFile.file.path)}
      draggable={false}
    />
  )
}

const MarkdownPre: Components['pre'] = ({ children, ...props }) => {
  const { copy, openFile } = useMarkdownPreviewContext()
  const mermaidSource = mermaidCodeBlockSource(children)
  if (mermaidSource !== null) {
    const identity = `${openFile.agentId}:${openFile.file.path}`
    return (
      <LocalErrorBoundary
        label="file Mermaid preview"
        resetKey={mermaidSource}
        fallback={(_error, retry) => (
          <figure className="code-markdown-mermaid error" aria-label={copy.mermaidDiagram}>
            <figcaption className="code-markdown-mermaid-error-title">{copy.mermaidRenderFailed}</figcaption>
            <div className="code-file-diff-state error" role="alert">
              <span>{copy.mermaidRenderFailed}</span>
              <button
                type="button"
                className="code-file-editor-action reload"
                aria-label={copy.retry}
                title={copy.retry}
                onClick={retry}
              >
                <RefreshGlyph className="code-file-editor-action-svg" />
              </button>
            </div>
            <pre className="code-markdown-mermaid-fallback">
              <code className="language-mermaid">{mermaidSource}</code>
            </pre>
          </figure>
        )}
      >
        <LocalRenderFault surface="file-markdown" identity={`${identity}:mermaid`}>
          <MermaidBlock source={mermaidSource} copy={copy} />
        </LocalRenderFault>
      </LocalErrorBoundary>
    )
  }
  return <MarkdownCodeBlock {...props} copy={copy}>{children}</MarkdownCodeBlock>
}

const MARKDOWN_COMPONENTS: Components = {
  h1: MarkdownH1,
  h2: MarkdownH2,
  h3: MarkdownH3,
  h4: MarkdownH4,
  h5: MarkdownH5,
  h6: MarkdownH6,
  p: MarkdownParagraph,
  a: MarkdownLink,
  img: MarkdownImage,
  pre: MarkdownPre,
}

const LargeMarkdownVirtualSection = memo(function LargeMarkdownVirtualSection({
  index,
  section,
  onHeight,
}: {
  index: number
  section: LargeMarkdownSection
  onHeight: (index: number, height: number) => void
}) {
  const sectionRef = useRef<HTMLElement | null>(null)
  const previewContext = useMarkdownPreviewContext()
  let headingIndex = 0
  const sectionContext = {
    ...previewContext,
    nextHeadingId: (children: ReactNode) => (
      section.headings[headingIndex++]?.id ?? markdownHeadingSlug(markdownTextContent(children))
    ),
  }

  useLayoutEffect(() => {
    const element = sectionRef.current
    if (!element) return undefined
    const publishHeight = () => onHeight(index, element.getBoundingClientRect().height)
    publishHeight()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(publishHeight)
    observer.observe(element)
    return () => observer.disconnect()
  }, [index, onHeight, section])

  return (
    <section
      ref={sectionRef}
      className="code-markdown-large-section"
      data-section-index={index}
    >
      <MarkdownPreviewContext.Provider value={sectionContext}>
        <MarkdownSurface
          highlight={false}
          components={MARKDOWN_COMPONENTS}
          urlTransform={markdownPreviewUrlTransform}
        >
          {section.renderSource}
        </MarkdownSurface>
      </MarkdownPreviewContext.Provider>
    </section>
  )
})

function LargeMarkdownVirtualPreview({
  layout,
  panelRef,
  mountSectionRef,
  sections,
}: {
  layout: MarkdownPreviewLayout
  panelRef: RefObject<HTMLElement | null>
  mountSectionRef: RefObject<((index: number) => void) | null>
  sections: LargeMarkdownSection[]
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const measuredHeightsByLayoutRef = useRef<Record<MarkdownPreviewLayout, Map<number, number>>>({
    readable: new Map(),
    wide: new Map(),
  })
  const offsetsRef = useRef<number[]>([])
  const frameRef = useRef<number | null>(null)
  const [, setMeasurementRevision] = useState(0)
  const [renderRange, setRenderRange] = useState<LargeMarkdownRenderRange>(() => ({
    start: 0,
    end: Math.min(sections.length, LARGE_MARKDOWN_INITIAL_SECTIONS),
  }))
  const measuredHeights = measuredHeightsByLayoutRef.current[layout]

  const offsets = [0]
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    if (!section) break
    const height = measuredHeights.get(index) ?? section.estimatedHeight
    offsets.push((offsets[index] ?? 0) + height)
  }
  offsetsRef.current = offsets

  const updateRenderRange = useCallback(() => {
    const panel = panelRef.current
    const root = rootRef.current
    const currentOffsets = offsetsRef.current
    if (!panel || !root || currentOffsets.length < 2) return

    const panelRect = panel.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    const totalHeight = currentOffsets[currentOffsets.length - 1] ?? 0
    const visibleStart = Math.max(0, panelRect.top - rootRect.top)
    const visibleEnd = Math.min(totalHeight, panelRect.bottom - rootRect.top)
    const start = sectionIndexAtOffset(currentOffsets, Math.max(0, visibleStart - LARGE_MARKDOWN_OVERSCAN_PX))
    const end = Math.min(
      sections.length,
      sectionIndexAtOffset(currentOffsets, Math.min(totalHeight, visibleEnd + LARGE_MARKDOWN_OVERSCAN_PX)) + 1,
    )
    setRenderRange(current => (
      current.start === start && current.end === end ? current : { start, end }
    ))
  }, [panelRef, sections.length])

  const scheduleRenderRangeUpdate = useCallback(() => {
    if (frameRef.current !== null) return
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null
      updateRenderRange()
    })
  }, [updateRenderRange])

  useImperativeHandle(mountSectionRef, () => (index: number) => {
    // A jump needs the real heading before measuring its position inside the section.
    flushSync(() => setRenderRange(range => index >= range.start && index < range.end
      ? range
      : { start: index, end: index + 1 }))
    scheduleRenderRangeUpdate()
  }, [scheduleRenderRangeUpdate])

  const publishSectionHeight = useCallback((index: number, height: number) => {
    const layoutHeights = measuredHeightsByLayoutRef.current[layout]
    const currentHeight = layoutHeights.get(index)
    if (currentHeight !== undefined && Math.abs(currentHeight - height) < 1) return
    layoutHeights.set(index, height)
    setMeasurementRevision(current => current + 1)
    scheduleRenderRangeUpdate()
  }, [layout, scheduleRenderRangeUpdate])

  useLayoutEffect(() => {
    measuredHeightsByLayoutRef.current.readable.clear()
    measuredHeightsByLayoutRef.current.wide.clear()
    setRenderRange({ start: 0, end: Math.min(sections.length, LARGE_MARKDOWN_INITIAL_SECTIONS) })
    scheduleRenderRangeUpdate()
  }, [scheduleRenderRangeUpdate, sections])

  useLayoutEffect(() => {
    scheduleRenderRangeUpdate()
  }, [layout, scheduleRenderRangeUpdate])

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return undefined
    panel.addEventListener('scroll', scheduleRenderRangeUpdate, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleRenderRangeUpdate)
    observer?.observe(panel)
    scheduleRenderRangeUpdate()
    return () => {
      panel.removeEventListener('scroll', scheduleRenderRangeUpdate)
      observer?.disconnect()
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
  }, [panelRef, scheduleRenderRangeUpdate])

  const renderedSections = []
  for (let index = renderRange.start; index < renderRange.end; index += 1) {
    const section = sections[index]
    if (!section) break
    renderedSections.push(
      <LargeMarkdownVirtualSection
        key={index}
        index={index}
        section={section}
        onHeight={publishSectionHeight}
      />,
    )
  }

  return (
    <div
      ref={rootRef}
      className="code-markdown-large-virtual"
      data-layout={layout}
      data-section-count={sections.length}
    >
      <div
        className="code-markdown-large-spacer"
        style={{ height: `${offsets[renderRange.start] ?? 0}px` }}
        aria-hidden="true"
      />
      {renderedSections}
      <div
        className="code-markdown-large-spacer"
        style={{ height: `${(offsets[offsets.length - 1] ?? 0) - (offsets[renderRange.end] ?? 0)}px` }}
        aria-hidden="true"
      />
    </div>
  )
}

function currentMermaidAppearance(): ResolvedAppearance {
  const appearance = typeof document === 'undefined' ? 'light' : document.body?.dataset.appearance
  return appearance === 'dark' || appearance === 'paper' ? appearance : 'light'
}

function useMermaidAppearance() {
  const [appearance, setAppearance] = useState<ResolvedAppearance>(() => currentMermaidAppearance())

  useEffect(() => {
    if (typeof document === 'undefined') return
    const updateAppearance = () => setAppearance(currentMermaidAppearance())
    updateAppearance()
    const observer = new MutationObserver(updateAppearance)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-appearance'] })
    return () => observer.disconnect()
  }, [])

  return appearance
}

function mermaidThemeVariables(appearance: ResolvedAppearance) {
  return {
    ...appearanceTheme(appearance).mermaid,
    fontFamily: MERMAID_FONT,
    fontSize: '18px',
  }
}

function MermaidControlIcon({ kind }: { kind: 'zoomIn' | 'zoomOut' | 'reset' | 'copy' | 'pan' | 'fullscreen' }) {
  if (kind === 'copy') return <CopyGlyph />
  if (kind === 'reset') return <RefreshGlyph />
  if (kind === 'fullscreen') return <ScreenFullGlyph />

  if (kind === 'pan') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M7.5 1 5 3.5h1.75V6H4V4.25L1.5 6.75 4 9.25V7.5h2.75v2.75H5L7.5 12.75 10 10.25H8.25V7.5H11v1.75l2.5-2.5L11 4.25V6H8.25V3.5H10L7.5 1Z" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M7 2C4.239 2 2 4.239 2 7C2 9.761 4.239 12 7 12C8.12 12 9.154 11.632 9.987 11.01L13.146 14.146L13.854 13.439L10.708 10.292C11.506 9.41 12 8.246 12 7C12 4.239 9.761 2 7 2ZM3 7C3 4.791 4.791 3 7 3C9.209 3 11 4.791 11 7C11 9.209 9.209 11 7 11C4.791 11 3 9.209 3 7ZM4.75 6.5H9.25V7.5H4.75V6.5Z" />
      {kind === 'zoomIn' && <path d="M6.5 4.75H7.5V9.25H6.5V4.75Z" />}
    </svg>
  )
}

export function MermaidBlock({ source, copy, pending }: { source: string; copy: CodeCopy; pending?: PendingRichContent }) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const appearance = useMermaidAppearance()
  const renderSource = useMemo(() => decodeMermaidCharacterReferences(source), [source])
  const renderId = useMemo(() => `farming-mermaid-${reactId}-${hashMermaidSource(renderSource)}-${appearance}`, [appearance, reactId, renderSource])
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const transformRef = useRef<ReactZoomPanPinchRef | null>(null)
  const [retry, setRetry] = useState(0)
  const config = useMemo(() => ({ startOnLoad: false, securityLevel: 'strict' as const, theme: 'base' as const, themeVariables: mermaidThemeVariables(appearance) }), [appearance])
  const renderState = useMermaidRender({ source: renderSource, id: `${renderId}-${retry}`, config, renderer: renderCodeMermaid, pending })
  // React replaces innerHTML when this object changes, even for identical SVG.
  // Keep the rendered nodes (and their bindings) across stream and zoom updates.
  const diagramHtml = useMemo(() => ({ __html: renderState.diagram?.svg || '' }), [renderState.diagram?.svg])
  const figureRef = useRef<HTMLElement | null>(null)
  const fullscreenTriggerRef = useRef<HTMLButtonElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [inlineHeight, setInlineHeight] = useState(120)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [panMode, setPanMode] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [viewMode, setViewMode] = useState<'fit' | 'actual'>('fit')
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number; scale: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const inlineViewRef = useRef({ zoom, offset, panMode, viewMode })

  const closeFullscreen = useCallback(() => {
    const inline = inlineViewRef.current
    setZoom(inline.zoom)
    setOffset(inline.offset)
    setPanMode(inline.panMode)
    setViewMode(inline.viewMode)
    setIsFullscreen(false)
  }, [])

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !renderState.diagram) return
    renderState.diagram.bindFunctions?.(canvas)
  }, [renderState.diagram, isFullscreen])

  const setNextZoom = useCallback((nextZoom: number) => {
    const api = transformRef.current
    const viewport = viewportRef.current?.getBoundingClientRect()
    if (!api || !viewport) return
    void api.zoomToPoint(Math.min(6, Math.max(0.5, Number(nextZoom.toFixed(2)))),
      viewport.x + viewport.width / 2, viewport.y + viewport.height / 2, 0)
  }, [])

  const measureDiagram = useCallback(() => {
    const viewport = viewportRef.current
    const svg = canvasRef.current?.querySelector('svg')
    const viewBox = svg?.viewBox.baseVal
    if (!viewport || !viewBox || viewBox.width <= 0 || viewBox.height <= 0) return

    const padding = getComputedStyle(viewport)
    const availableWidth = Math.max(1, viewport.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight))
    const availableHeight = Math.max(1, (isFullscreen ? viewport.clientHeight : Math.min(640, window.innerHeight * 0.72)) - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom))
    const fitScale = Math.min(availableWidth / viewBox.width, availableHeight / viewBox.height)
    // Both entry points start with the whole diagram visible. Actual size is
    // an explicit reading action; resizing preserves the selected view mode.
    const scale = viewMode === 'actual' ? 1 : fitScale
    setCanvasSize({
      scale,
      width: Math.max(1, Math.floor(viewBox.width * scale)),
      height: Math.max(1, Math.floor(viewBox.height * scale)),
    })
  }, [isFullscreen, viewMode])

  const resetView = useCallback((mode: 'fit' | 'actual') => {
    void transformRef.current?.setTransform(0, 0, 1, 0)
    setViewMode(mode)
    setZoom(1)
    setOffset({ x: 0, y: 0 })
  }, [])

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      closeFullscreen()
      return
    }
    inlineViewRef.current = { zoom, offset, panMode, viewMode }
    setInlineHeight(figureRef.current?.getBoundingClientRect().height || 120)
    setCanvasSize(null)
    setViewMode('fit')
    setZoom(1)
    setOffset({ x: 0, y: 0 })
    setPanMode(true)
    setIsFullscreen(true)
  }, [isFullscreen, closeFullscreen, zoom, offset, panMode, viewMode])

  useLayoutEffect(() => {
    if (!renderState.diagram) return undefined

    measureDiagram()
    let frameId = 0
    const scheduleFit = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(measureDiagram)
    }
    const observer = new ResizeObserver(scheduleFit)
    if (viewportRef.current) observer.observe(viewportRef.current)
    return () => {
      window.cancelAnimationFrame(frameId)
      observer.disconnect()
    }
  }, [measureDiagram, isFullscreen, renderState.diagram])

  const handleCopySource = useCallback(() => {
    void writeClipboardText(renderSource).then(copied => {
      setCopied(copied)
      clearTimeout(copyTimerRef.current)
      if (copied) copyTimerRef.current = setTimeout(() => setCopied(false), 1200)
    })
  }, [renderSource])

  const readyState = renderState.status === 'error' ? null : renderState.diagram
  const busy = renderState.status === 'streaming' || renderState.status === 'loading'
  const controls = (inline: boolean) => (
    <div className="code-markdown-mermaid-toolbar code-content-toolbar" aria-label={copy.mermaidDiagramControls}>
      {inline && <button ref={fullscreenTriggerRef} type="button" onClick={toggleFullscreen}
        disabled={!readyState} aria-label={copy.mermaidEnterFullscreen} title={copy.mermaidEnterFullscreen}>
        <MermaidControlIcon kind="fullscreen" />
      </button>}
      <button type="button" onClick={() => setNextZoom(zoom / 1.2)} disabled={!readyState || zoom <= 0.5}
        aria-label={copy.mermaidZoomOut} title={copy.mermaidZoomOut}><MermaidControlIcon kind="zoomOut" /></button>
      <button type="button" onClick={() => setNextZoom(zoom * 1.2)} disabled={!readyState || zoom >= 6}
        aria-label={copy.mermaidZoomIn} title={copy.mermaidZoomIn}><MermaidControlIcon kind="zoomIn" /></button>
      <button type="button" onClick={() => setPanMode(value => !value)} disabled={!readyState}
        aria-pressed={panMode} aria-label={copy.mermaidPanMode} title={copy.mermaidPanMode}><MermaidControlIcon kind="pan" /></button>
      <button type="button" className="code-content-toolbar-text" onClick={() => resetView('actual')} disabled={!readyState}
        aria-label={copy.mermaidActualSize} title={copy.mermaidActualSize}>{Math.round((canvasSize?.scale || 1) * zoom * 100)}%</button>
      <button type="button" className="code-content-toolbar-text" onClick={() => resetView('fit')} disabled={!readyState}
        aria-label={copy.mermaidFitView} title={copy.mermaidFitView}>{copy.mermaidFit}</button>
      <button type="button" onClick={handleCopySource} aria-label={copied ? copy.mermaidCopiedSource : copy.mermaidCopySource}
        title={copied ? copy.mermaidCopiedSource : copy.mermaidCopySource}><MermaidControlIcon kind="copy" /></button>
    </div>
  )
  const content = (
    <>
      {renderState.status === 'error' ? (
        <div className="code-markdown-mermaid-failure">
          <p className="code-markdown-mermaid-error-title">{copy.mermaidRenderFailed}</p>
          <button type="button" className="code-rich-content-retry" onClick={() => setRetry(value => value + 1)}>{copy.mermaidRetry}</button>
          <details><summary>{copy.mermaidErrorDetails}</summary>
            <pre className="code-markdown-mermaid-error-message">{renderState.message}</pre>
            <pre className="code-markdown-mermaid-fallback"><code className="language-mermaid">{renderSource}</code></pre>
          </details>
        </div>
      ) : <>
        {!readyState || renderState.status !== 'ready' ? <div className="code-markdown-mermaid-loading" role="status">
          {renderState.status === 'streaming' ? copy.mermaidGenerating : renderState.status === 'interrupted' ? copy.mermaidIncomplete : copy.mermaidRendering}
        </div> : null}
        {readyState && <div ref={viewportRef} className={`code-markdown-mermaid-viewport ${panMode ? 'pannable' : ''}`}>
          <TransformWrapper ref={transformRef} initialScale={zoom} initialPositionX={offset.x} initialPositionY={offset.y}
            minScale={0.5} maxScale={6} limitToBounds={false} smooth={false}
            disabled={renderState.status !== 'ready'}
            wheel={{ activationKeys: keys => keys.includes('Control') || keys.includes('Alt') }}
            panning={{ disabled: !panMode, velocityDisabled: true }}
            doubleClick={{ mode: 'toggle', animationTime: 0 }}
            zoomAnimation={{ disabled: true }} autoAlignment={{ disabled: true }} velocityAnimation={{ disabled: true }}
            onTransform={(_, state) => { setZoom(state.scale); setOffset({ x: state.positionX, y: state.positionY }) }}>
            {/* Avoid a separate GPU bitmap layer so SVG labels stay sharp when zoomed. */}
            <TransformComponent wrapperClass="code-markdown-mermaid-gesture-viewport"
              contentClass="code-markdown-mermaid-gesture-content"
              wrapperStyle={{ transform: 'none', width: '100%', height: isFullscreen ? '100%' : `${Math.min(canvasSize?.height || 120, Math.min(640, window.innerHeight * 0.72) - 48)}px` }}
              contentStyle={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <div ref={canvasRef} className="code-markdown-mermaid-canvas" style={
                canvasSize ? { width: `${canvasSize.width}px`, height: `${canvasSize.height}px` } : undefined
              } dangerouslySetInnerHTML={diagramHtml} />
            </TransformComponent>
          </TransformWrapper>
        </div>}
      </>}
    </>
  )
  return <>
    <figure ref={figureRef} className={`code-markdown-mermaid ${renderState.status === 'error' ? 'error' : ''}`}
      data-render-state={renderState.status} aria-label={copy.mermaidDiagram} aria-busy={busy}
      style={isFullscreen ? { height: inlineHeight } : undefined}>
      {controls(true)}
      {!isFullscreen && content}
    </figure>
    {isFullscreen && <ContentViewerDialog title={copy.mermaidDiagram} closeLabel={copy.mermaidExitFullscreen}
      onClose={closeFullscreen} returnFocusRef={fullscreenTriggerRef} actions={controls(false)}>
      <div className={`code-markdown-mermaid fullscreen ${renderState.status === 'error' ? 'error' : ''}`}
        data-render-state={renderState.status} aria-busy={busy}>{content}</div>
    </ContentViewerDialog>}
  </>
}

export const FileEditorMarkdownPreview = forwardRef<FileEditorMarkdownPreviewHandle, FileEditorMarkdownPreviewProps>(function FileEditorMarkdownPreview({
  activeTabDomId,
  openFile,
  onOpenFilePath,
  initialScrollTop = 0,
  onScrollTopChange,
  copy,
  previewRefreshRevision = 0,
  wideLayout,
}, ref) {
  const previewPanelRef = useRef<HTMLElement | null>(null)
  const restoringScrollRef = useRef(false)
  const appliedScrollTopRef = useRef(0)
  const finishScrollRestoreRef = useRef<(() => void) | null>(null)
  const latestReadingAnchorRef = useRef<MarkdownReadingAnchor | null>(null)
  const preparedLayoutAnchorRef = useRef<MarkdownReadingAnchor | null>(null)
  const activeLayoutAnchorRef = useRef<MarkdownReadingAnchor | null>(null)
  const layoutRestoreFrameRef = useRef<number | null>(null)
  const layoutRestoreTimeoutRef = useRef<number | null>(null)
  const captureAnchorFrameRef = useRef<number | null>(null)
  const finishLayoutRestoreRef = useRef<(() => void) | null>(null)
  const articleWidthRef = useRef<number | null>(null)
  const layout: MarkdownPreviewLayout = wideLayout ? 'wide' : 'readable'
  const previewIdentity = `${openFile.agentId}:${openFile.file.path}`
  const readingIdentity = workspaceEditorModelKey(openFile)
  const readingIdentityRef = useRef(readingIdentity)
  const mountSectionRef = useRef<((index: number) => void) | null>(null)
  const openingPosition = useRef(initialScrollTop)
  if (readingIdentityRef.current !== readingIdentity) openingPosition.current = initialScrollTop
  readingIdentityRef.current = readingIdentity
  const previousLayoutRef = useRef({ layout, readingIdentity })
  const source = openFile.draft ?? openFile.file.content ?? ''
  const markdownDocument = splitMarkdownFrontMatter(source)
  const previewSource = useMemo(
    () => normalizeMarkdownPreviewSource(markdownDocument.body),
    [markdownDocument.body],
  )
  const isLargeDocument = markdownDocument.body.length > LARGE_MARKDOWN_PREVIEW_CHARACTERS
  const largeDocumentSections = useMemo(
    () => isLargeDocument
      ? splitLargeMarkdownSections(previewSource, LARGE_MARKDOWN_SECTION_BLOCKS)
      : [],
    [isLargeDocument, previewSource],
  )
  const nextHeadingId = createHeadingIdFactory()
  const contextValue = { openFile, onOpenFilePath, copy, nextHeadingId, previewRefreshRevision }
  const captureReadingAnchor = useCallback(() => {
    if (readingIdentityRef.current !== readingIdentity) return null
    const panel = previewPanelRef.current
    if (!panel) return null
    const anchor = markdownReadingAnchor(panel, readingIdentity)
    if (anchor) latestReadingAnchorRef.current = anchor
    return anchor
  }, [readingIdentity])
  const queueReadingAnchorCapture = useCallback(() => {
    if (captureAnchorFrameRef.current !== null) return
    captureAnchorFrameRef.current = window.requestAnimationFrame(() => {
      captureAnchorFrameRef.current = null
      captureReadingAnchor()
    })
  }, [captureReadingAnchor])
  const cancelLayoutRestore = useCallback(() => {
    activeLayoutAnchorRef.current = null
    if (layoutRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(layoutRestoreFrameRef.current)
      layoutRestoreFrameRef.current = null
    }
    if (layoutRestoreTimeoutRef.current !== null) {
      window.clearTimeout(layoutRestoreTimeoutRef.current)
      layoutRestoreTimeoutRef.current = null
    }
    const panel = previewPanelRef.current
    if (panel && !restoringScrollRef.current) panel.style.removeProperty('overflow-anchor')
  }, [])
  const finishLayoutRestore = useCallback(() => {
    const panel = previewPanelRef.current
    const anchor = activeLayoutAnchorRef.current
    if (!anchor) return
    if (anchor.readingIdentity !== readingIdentityRef.current) {
      cancelLayoutRestore()
      return
    }
    cancelLayoutRestore()
    if (panel) {
      if (!restoringScrollRef.current) panel.style.removeProperty('overflow-anchor')
      onScrollTopChange?.(panel.scrollTop)
      queueReadingAnchorCapture()
    }
  }, [cancelLayoutRestore, onScrollTopChange, queueReadingAnchorCapture])
  finishLayoutRestoreRef.current = finishLayoutRestore
  const applyLayoutRestore = useCallback(() => {
    const panel = previewPanelRef.current
    const anchor = activeLayoutAnchorRef.current
    if (!panel || !anchor) return
    if (anchor.readingIdentity !== readingIdentityRef.current) {
      cancelLayoutRestore()
      return
    }
    restoreMarkdownReadingAnchor(panel, anchor, readingIdentityRef.current)
    appliedScrollTopRef.current = panel.scrollTop
  }, [cancelLayoutRestore])
  const queueLayoutRestore = useCallback(() => {
    if (layoutRestoreFrameRef.current !== null || !activeLayoutAnchorRef.current) return
    layoutRestoreFrameRef.current = window.requestAnimationFrame(() => {
      layoutRestoreFrameRef.current = null
      applyLayoutRestore()
    })
  }, [applyLayoutRestore])
  const beginLayoutRestore = useCallback((anchor: MarkdownReadingAnchor | null) => {
    const panel = previewPanelRef.current
    if (anchor && anchor.readingIdentity !== readingIdentityRef.current) {
      cancelLayoutRestore()
      return
    }
    finishLayoutRestore()
    finishScrollRestoreRef.current?.()
    if (!panel || !anchor) return
    activeLayoutAnchorRef.current = anchor
    panel.style.setProperty('overflow-anchor', 'none')
    applyLayoutRestore()
    queueLayoutRestore()
    layoutRestoreTimeoutRef.current = window.setTimeout(finishLayoutRestore, 750)
  }, [applyLayoutRestore, cancelLayoutRestore, finishLayoutRestore, queueLayoutRestore])

  useImperativeHandle(ref, () => ({
    prepareForLayoutChange: () => {
      finishScrollRestoreRef.current?.()
      finishLayoutRestore()
      const anchor = captureReadingAnchor()
      preparedLayoutAnchorRef.current = anchor
    },
  }), [captureReadingAnchor, finishLayoutRestore])

  useLayoutEffect(() => {
    const previousLayout = previousLayoutRef.current
    previousLayoutRef.current = { layout, readingIdentity }
    if (previousLayout.readingIdentity !== readingIdentity) {
      if (captureAnchorFrameRef.current !== null) {
        window.cancelAnimationFrame(captureAnchorFrameRef.current)
        captureAnchorFrameRef.current = null
      }
      cancelLayoutRestore()
      latestReadingAnchorRef.current = null
      preparedLayoutAnchorRef.current = null
      articleWidthRef.current = null
      return
    }
    if (previousLayout.layout === layout) return
    const anchor = preparedLayoutAnchorRef.current ?? latestReadingAnchorRef.current
    preparedLayoutAnchorRef.current = null
    beginLayoutRestore(anchor)
  }, [beginLayoutRestore, cancelLayoutRestore, layout, readingIdentity])

  useLayoutEffect(() => {
    const panel = previewPanelRef.current
    const article = panel?.querySelector<HTMLElement>('.code-markdown-preview')
    if (!panel || !article) return undefined
    articleWidthRef.current = article.getBoundingClientRect().width
    queueReadingAnchorCapture()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      const nextWidth = article.getBoundingClientRect().width
      const previousWidth = articleWidthRef.current
      articleWidthRef.current = nextWidth
      if (previousWidth !== null && Math.abs(previousWidth - nextWidth) >= 1) {
        if (activeLayoutAnchorRef.current) queueLayoutRestore()
        else beginLayoutRestore(latestReadingAnchorRef.current ?? captureReadingAnchor())
        return
      }
      if (activeLayoutAnchorRef.current) queueLayoutRestore()
    })
    observer.observe(article)
    return () => observer.disconnect()
  }, [
    beginLayoutRestore,
    captureReadingAnchor,
    readingIdentity,
    queueLayoutRestore,
    queueReadingAnchorCapture,
  ])

  useLayoutEffect(() => {
    const panel = previewPanelRef.current
    if (!panel) return undefined
    const target = Math.max(0, openingPosition.current)
    restoringScrollRef.current = true
    panel.style.setProperty('overflow-anchor', 'none')
    let frameId: number | null = null
    let timeoutId: number | null = null
    let observer: ResizeObserver | null = null

    const finishRestore = () => {
      if (!restoringScrollRef.current) return
      restoringScrollRef.current = false
      if (!activeLayoutAnchorRef.current) panel.style.removeProperty('overflow-anchor')
      onScrollTopChange?.(panel.scrollTop)
      queueReadingAnchorCapture()
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      if (timeoutId !== null) window.clearTimeout(timeoutId)
      observer?.disconnect()
    }
    const applyRestore = () => {
      panel.scrollTop = target
      appliedScrollTopRef.current = panel.scrollTop
    }
    const acceptUserPosition = () => {
      finishRestore()
      finishLayoutRestoreRef.current?.()
    }
    finishScrollRestoreRef.current = finishRestore

    applyRestore()
    frameId = window.requestAnimationFrame(applyRestore)
    timeoutId = window.setTimeout(finishRestore, 1_000)
    const article = panel.querySelector('.code-markdown-preview')
    if (article && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(applyRestore)
      observer.observe(article)
    }
    panel.addEventListener('wheel', acceptUserPosition, { passive: true })
    panel.addEventListener('pointerdown', acceptUserPosition, { passive: true })
    panel.addEventListener('touchstart', acceptUserPosition, { passive: true })
    panel.addEventListener('keydown', acceptUserPosition)

    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      if (timeoutId !== null) window.clearTimeout(timeoutId)
      observer?.disconnect()
      panel.removeEventListener('wheel', acceptUserPosition)
      panel.removeEventListener('pointerdown', acceptUserPosition)
      panel.removeEventListener('touchstart', acceptUserPosition)
      panel.removeEventListener('keydown', acceptUserPosition)
      finishScrollRestoreRef.current = null
      restoringScrollRef.current = false
      panel.style.removeProperty('overflow-anchor')
    }
  }, [onScrollTopChange, queueReadingAnchorCapture, readingIdentity])

  useEffect(() => () => {
    if (captureAnchorFrameRef.current !== null) {
      window.cancelAnimationFrame(captureAnchorFrameRef.current)
      captureAnchorFrameRef.current = null
    }
    if (layoutRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(layoutRestoreFrameRef.current)
      layoutRestoreFrameRef.current = null
    }
    if (layoutRestoreTimeoutRef.current !== null) {
      window.clearTimeout(layoutRestoreTimeoutRef.current)
      layoutRestoreTimeoutRef.current = null
    }
    activeLayoutAnchorRef.current = null
    preparedLayoutAnchorRef.current = null
    finishLayoutRestoreRef.current = null
  }, [])

  const isRestoredPosition = useCallback((top: number) => (
    (restoringScrollRef.current || activeLayoutAnchorRef.current !== null)
    && Math.abs(top - appliedScrollTopRef.current) <= 1
  ), [])

  const jumpToHeading = useCallback((element: HTMLElement | null) => {
    const panel = previewPanelRef.current
    if (!panel) return
    finishScrollRestoreRef.current?.()
    if (element) {
      beginLayoutRestore({
        element, readingIdentity, progress: 0, viewportY: 24,
        fallbackSectionIndex: null, fallbackSectionProgress: 0,
      })
    } else {
      finishLayoutRestore()
      panel.scrollTop = 0
    }
    onScrollTopChange?.(panel.scrollTop)
  }, [beginLayoutRestore, finishLayoutRestore, onScrollTopChange, readingIdentity])

  return (
    <MarkdownOutline
      copy={copy}
      identity={readingIdentity}
      filename={workspaceEditorBasename(openFile.file.path)}
      source={previewSource}
      sections={largeDocumentSections}
      panelRef={previewPanelRef}
      mountSectionRef={mountSectionRef}
      wide={wideLayout}
      isRestoredPosition={isRestoredPosition}
      onJump={jumpToHeading}
      endJump={finishLayoutRestore}
    >
      <section
        ref={previewPanelRef}
        className="code-file-preview-panel markdown"
        data-testid="code-file-markdown-preview"
        role="tabpanel"
        aria-labelledby={activeTabDomId}
        aria-label={copy.markdownPreviewFor(openFile.file.path)}
        tabIndex={-1}
        onScroll={event => {
          const scrollTop = event.currentTarget.scrollTop
          if (restoringScrollRef.current) {
            if (Math.abs(scrollTop - appliedScrollTopRef.current) > 1) {
              finishScrollRestoreRef.current?.()
            }
            return
          }
          if (activeLayoutAnchorRef.current) return
          onScrollTopChange?.(scrollTop)
          queueReadingAnchorCapture()
        }}
      >
        <MarkdownPreviewContext.Provider value={contextValue}>
          <article
            className={`code-markdown-preview${isLargeDocument ? ' large-document' : ''}${wideLayout ? ' wide-layout' : ''}`}
            data-layout={layout}
            data-syntax-highlight={isLargeDocument ? 'disabled' : 'enabled'}
          >
            {markdownDocument.frontMatter && (
              <MarkdownFrontMatterTable frontMatter={markdownDocument.frontMatter} copy={copy} />
            )}
            <LocalErrorBoundary
              label="file Markdown preview"
              resetKey={source}
              fallback={(_error, retry) => (
                <>
                  <div className="code-file-diff-state error" data-testid="code-file-markdown-render-error" role="alert">
                    <span>{copy.filesRefreshFailed}</span>
                    <button
                      type="button"
                      className="code-file-editor-action reload"
                      aria-label={copy.retry}
                      title={copy.retry}
                      onClick={retry}
                    >
                      <RefreshGlyph className="code-file-editor-action-svg" />
                    </button>
                  </div>
                  <pre>{markdownDocument.body}</pre>
                </>
              )}
            >
              <LocalRenderFault surface="file-markdown" identity={previewIdentity}>
                {isLargeDocument ? (
                  <LargeMarkdownVirtualPreview
                    layout={layout}
                    panelRef={previewPanelRef}
                    mountSectionRef={mountSectionRef}
                    sections={largeDocumentSections}
                  />
                ) : (
                  <MarkdownSurface
                    components={MARKDOWN_COMPONENTS}
                    urlTransform={markdownPreviewUrlTransform}
                  >
                    {previewSource}
                  </MarkdownSurface>
                )}
              </LocalRenderFault>
            </LocalErrorBoundary>
          </article>
        </MarkdownPreviewContext.Provider>
      </section>
    </MarkdownOutline>
  )
})
