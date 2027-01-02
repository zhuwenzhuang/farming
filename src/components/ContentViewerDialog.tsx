import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CloseGlyph } from '@/components/IconGlyphs'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { useWorkspaceMediaUrl } from '@/hooks/useWorkspaceMedia'

// Content inspection shares one shell, focus scope and toolbar
// geometry. The content renderer retains zoom, pan and source ownership.
interface ContentViewerProps {
  title: string
  closeLabel: string
  onClose: () => void
  returnFocusRef: RefObject<HTMLElement | null>
  actions?: ReactNode
  children: ReactNode
  testId?: string
  compact?: boolean
  // Static images close on a completed click/tap; interactive diagrams do not.
  dismissOnClick?: boolean
}

export function ContentViewerDialog({ title, closeLabel, onClose, returnFocusRef, actions, children, testId, compact = false, dismissOnClick = false }: ContentViewerProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useModalFocusScope<HTMLDivElement>({
    open: true, initialFocusRef: closeRef, returnFocusRef, onEscape: onClose, dismissOnPointerOutside: compact,
  })
  const dialog = (
    <div ref={dialogRef} className="code-content-viewer" data-compact={compact || undefined} role="dialog" aria-modal="true" aria-label={title} data-testid={testId}
      onClick={dismissOnClick ? onClose : undefined}>
      <header className="code-content-viewer-header">
        <span className="code-content-viewer-title">{title}</span>
        <div className="code-content-viewer-actions">
          {actions}
          <button ref={closeRef} type="button" onClick={event => { event.stopPropagation(); onClose() }} aria-label={closeLabel} title={closeLabel}><CloseGlyph /></button>
        </div>
      </header>
      <div className="code-content-viewer-body">{children}</div>
    </div>
  )
  // Keep the dialog in the same slot when resizing so media playback survives.
  return createPortal(<>
    {compact && <div className="code-content-viewer-backdrop" aria-hidden="true" />}
    {dialog}
  </>, document.body)
}

export const ImageCopyContext = createContext({
  imageUnavailable: (label: string) => `Image unavailable: ${label}`,
  retry: 'Retry',
})

export function usePreviewImage(source: string) {
  const src = useWorkspaceMediaUrl(source)
  const [failedSrc, setFailedSrc] = useState<string>()
  // A gallery step or workspace revision starts a new load, even on A → B → A.
  if (failedSrc !== undefined && failedSrc !== src) setFailedSrc(undefined)
  return {
    src,
    failed: failedSrc === src,
    onError: () => setFailedSrc(src),
    retry: () => setFailedSrc(undefined),
  }
}

export function ImageRetryLabel({ label }: { label: string }) {
  const copy = useContext(ImageCopyContext)
  return <span className="code-image-retry">
    <span role="status">{copy.imageUnavailable(label)}</span>
    <span className="code-rich-content-retry">{copy.retry}</span>
  </span>
}

export function ImageViewerDialog({ src: source, actions, ...props }: Omit<ContentViewerProps, 'children' | 'dismissOnClick'> & { src?: string }) {
  const { src, failed, retry, onError } = usePreviewImage(source ?? '')
  const copy = useContext(ImageCopyContext)
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [scaled, setScaled] = useState(false)
  const [actualSource, setActualSource] = useState<string>()
  const actual = Boolean(src && actualSource === src)

  useLayoutEffect(() => {
    const viewport = frame.current
    const photo = image.current
    if (!viewport || !photo) return
    if (actual) {
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2
      viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2
      return
    }
    // Gallery navigation keeps the dialog open but starts each image fitted.
    setActualSource(undefined)
    const measure = () => setScaled(photo.naturalWidth > photo.clientWidth || photo.naturalHeight > photo.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(photo)
    photo.addEventListener('load', measure)
    return () => {
      observer.disconnect()
      photo.removeEventListener('load', measure)
    }
  }, [src, actual, failed])

  return (
    <ContentViewerDialog {...props} dismissOnClick actions={<>
      {!failed && (scaled || actual) && (
        <div className="code-content-toolbar">
          <button type="button" className="code-content-toolbar-text" aria-pressed={actual}
            onClick={event => {
              event.stopPropagation()
              setActualSource(actual ? undefined : src)
            }}>100%</button>
        </div>
      )}
      {actions}
    </>}>
      <div ref={frame} className="code-content-viewer-image" data-actual={actual}>
        {failed ? (
          <button className="code-viewer-image-retry" type="button" aria-label={`${copy.retry} ${props.title}`} onClick={event => {
            event.stopPropagation()
            retry()
          }}><ImageRetryLabel label={props.title} /></button>
        ) : <img key={src} ref={image} src={src} alt={props.title} draggable={false} onError={onError} />}
      </div>
    </ContentViewerDialog>
  )
}
