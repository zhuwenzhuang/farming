import { useEffect, useRef, useState } from 'react'
import { RefreshGlyph } from '@/components/IconGlyphs'
import { AudioFileCard } from './AudioFileCard'
import { useWorkspaceMediaUrl } from '@/hooks/useWorkspaceMedia'
import type { CodeCopy } from '@/components/code/copy'

interface MediaPlayerProps {
  kind: 'audio' | 'video'
  src: string
  label: string
  copy: CodeCopy
  filePath?: string
  mimeType?: string
  active?: boolean
  autoPlay?: boolean
  variant?: 'inline' | 'panel'
  className?: string
  testId?: string
}

export function appendMediaRetryParam(url: string, retryToken: number) {
  if (/^(?:data|blob):/i.test(url)) return url
  const hashIndex = url.indexOf('#')
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}retry=${retryToken}${hash}`
}

export function MediaPlayer({
  kind,
  src: source,
  filePath,
  mimeType,
  label,
  copy,
  active = true,
  autoPlay = false,
  variant = 'inline',
  className = '',
  testId,
}: MediaPlayerProps) {
  const src = useWorkspaceMediaUrl(source)
  const playerRef = useRef<HTMLMediaElement>(null)
  const failure = kind === 'audio' ? copy.audioPlaybackFailed : copy.videoPlaybackFailed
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
      ? appendMediaRetryParam(src, retryToken)
      : src

  useEffect(() => {
    const player = playerRef.current
    if (!player || !requestUrl) {
      activeRequestUrlRef.current = ''
      return
    }
    activeRequestUrlRef.current = requestUrl
    player.src = requestUrl
    return () => {
      activeRequestUrlRef.current = ''
      // Stop audio and release any outstanding range request on tab change or unmount.
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
  }, [requestUrl, kind])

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

  const panel = variant === 'panel'
  const playerProps = {
    ref: (node: HTMLMediaElement | null) => { playerRef.current = node },
    'aria-label': label,
    controls: true,
    preload: 'metadata' as const,
    onError: handleError,
    'data-testid': panel ? testId || `code-file-${kind}-preview` : undefined,
    className: panel ? className || `code-file-${kind}-preview` : `code-markdown-${kind}-player`,
  }
  const player = kind === 'audio'
    ? <AudioFileCard key={requestUrl} playerRef={playerRef} src={requestUrl} filePath={filePath}
        mimeType={mimeType} label={label} copy={copy} active={active} onError={handleError}
        testId={testId || (panel ? 'code-file-audio-preview' : undefined)} />
    : <video {...playerProps} playsInline autoPlay={autoPlay && active} tabIndex={autoPlay ? 0 : undefined} />

  if (panel) {
    if (!requestUrl) {
      return (
        <div className="code-file-diff-state error" role="alert">
          <span>{failure}</span>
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
    return player
  }

  if (!src) {
    return (
      <figure className={`code-markdown-video unavailable ${className}`.trim()} data-testid={testId}>
        <div className="code-markdown-video-status" role="status">
          <span>{kind === 'audio' ? copy.audioUnavailable(label) : copy.videoUnavailable(label)}</span>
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
            <span className="code-markdown-video-error">{failure}</span>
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

  if (kind === 'audio') return player
  return (
    <figure className={`code-markdown-video ${className}`.trim()} data-testid={testId}>
      {player}
    </figure>
  )
}
