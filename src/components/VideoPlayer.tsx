import { useEffect, useRef, useState } from 'react'
import { RefreshGlyph } from '@/components/IconGlyphs'
import { useWorkspaceMediaUrl } from '@/hooks/useWorkspaceMedia'
import type { CodeCopy } from '@/components/code/copy'

export type VideoPlayerCopy = Pick<CodeCopy, 'retry' | 'videoPlaybackFailed' | 'videoUnavailable'>

export interface VideoPlayerProps {
  src: string
  label: string
  copy: VideoPlayerCopy
  active?: boolean
  variant?: 'inline' | 'panel'
  className?: string
  testId?: string
}

export function appendVideoRetryParam(url: string, retryToken: number) {
  const hashIndex = url.indexOf('#')
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}retry=${retryToken}${hash}`
}

export function VideoPlayer({
  src: source,
  label,
  copy,
  active = true,
  variant = 'inline',
  className = '',
  testId,
}: VideoPlayerProps) {
  const src = useWorkspaceMediaUrl(source)
  const playerRef = useRef<HTMLVideoElement>(null)
  const activeRequestUrlRef = useRef('')
  const [playback, setPlayback] = useState<{ baseSrc: string; retryToken: number; failed: boolean }>(() => ({
    baseSrc: src,
    retryToken: 0,
    failed: false,
  }))

  const isCurrent = playback.baseSrc === src
  const retryToken = isCurrent ? playback.retryToken : 0
  const failed = isCurrent ? playback.failed : false
  const requestUrl = !src || failed
    ? ''
    : retryToken > 0
      ? appendVideoRetryParam(src, retryToken)
      : src

  useEffect(() => {
    const video = playerRef.current
    if (!video || !requestUrl) {
      activeRequestUrlRef.current = ''
      return
    }
    activeRequestUrlRef.current = requestUrl
    video.src = requestUrl
    return () => {
      activeRequestUrlRef.current = ''
      // Stop audio and release any outstanding range request on tab change or unmount.
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [requestUrl])

  useEffect(() => {
    if (!active) {
      playerRef.current?.pause()
    }
  }, [active])

  const handleError = () => {
    if (!requestUrl || activeRequestUrlRef.current !== requestUrl) return
    setPlayback(current => ({
      baseSrc: src,
      retryToken: current.baseSrc === src ? current.retryToken : 0,
      failed: true,
    }))
  }

  const handleRetry = () => {
    if (!src) return
    setPlayback(current => {
      const previous = current.baseSrc === src ? current.retryToken : 0
      return {
        baseSrc: src,
        retryToken: Math.max(Date.now(), previous + 1),
        failed: false,
      }
    })
  }

  if (variant === 'panel') {
    if (!requestUrl) {
      return (
        <div className="code-file-diff-state error" role="alert">
          <span>{copy.videoPlaybackFailed}</span>
          {src ? (
            <button
              type="button"
              className="code-file-editor-action reload"
              title={copy.retry}
              aria-label={copy.retry}
              onClick={handleRetry}
            >
              <RefreshGlyph className="code-file-editor-action-svg" />
            </button>
          ) : null}
        </div>
      )
    }
    return (
      <video
        ref={playerRef}
        className={className || 'code-file-video-preview'}
        data-testid={testId || 'code-file-video-preview'}
        aria-label={label}
        controls
        playsInline
        preload="metadata"
        onError={handleError}
      />
    )
  }

  if (!src) {
    return (
      <figure className={`code-markdown-video unavailable ${className}`.trim()} data-testid={testId}>
        <div className="code-markdown-video-status" role="status">
          <span>{copy.videoUnavailable(label)}</span>
        </div>
      </figure>
    )
  }

  if (failed) {
    return (
      <figure className={`code-markdown-video error ${className}`.trim()} data-testid={testId}>
        <div className="code-markdown-video-status" role="alert">
          <div className="code-markdown-video-status-text">
            <span className="code-markdown-video-label" title={label}>{label}</span>
            <span className="code-markdown-video-error">{copy.videoPlaybackFailed}</span>
          </div>
          <button
            type="button"
            className="code-markdown-video-retry"
            title={copy.retry}
            aria-label={copy.retry}
            onClick={handleRetry}
          >
            <RefreshGlyph />
          </button>
        </div>
      </figure>
    )
  }

  return (
    <figure className={`code-markdown-video ${className}`.trim()} data-testid={testId}>
      <video
        ref={playerRef}
        className="code-markdown-video-player"
        aria-label={label}
        controls
        playsInline
        preload="metadata"
        onError={handleError}
      />
    </figure>
  )
}
