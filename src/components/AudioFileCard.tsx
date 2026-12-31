import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CopyGlyph, MoreHorizontalGlyph, PlayGlyph } from './IconGlyphs'
import { useWorkspaceMenuKeyboard } from './files/useWorkspaceMenuKeyboard'
import type { CodeCopy } from './code/copy'
import { writeClipboardText } from '@/lib/clipboard'
import { decodeFileUrlPath } from '@/lib/file-url-path'

interface AudioFileCardProps {
  playerRef: RefObject<HTMLMediaElement | null>
  src: string
  filePath?: string
  mimeType?: string
  label: string
  copy: CodeCopy
  active: boolean
  onError: () => void
  testId?: string
}

function audioTime(value: number) {
  const seconds = Math.floor(value)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function audioFileInfo(src: string, filePath: string | undefined, label: string, mimeType?: string) {
  const remote = /^https?:\/\//i.test(src) && URL.canParse(src) ? new URL(src) : undefined
  const path = filePath || (remote && decodeFileUrlPath(remote.pathname))
  const name = path?.split('/').pop() || label
  const subtype = mimeType?.split(';')[0]?.split('/')[1]?.toLowerCase()
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]
  const format = extension || (subtype === 'mpeg' ? 'mp3' : subtype === 'mp4' ? 'm4a' : subtype)
  return {
    name,
    format: format?.toUpperCase() || '',
    downloadName: !extension && format ? `${name}.${format}` : name,
    copyPath: filePath || remote?.href,
    canSave: Boolean(filePath || remote || /^(?:\/(?!\/)|blob:|data:audio\/)/i.test(src)),
  }
}

export function AudioFileCard({ playerRef, src, filePath, mimeType, label, copy, active, onError, testId }: AudioFileCardProps) {
  const file = audioFileInfo(src, filePath, label, mimeType)
  const { copyPath } = file
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const close = () => {
    setMenu(null)
    triggerRef.current?.focus({ preventScroll: true })
  }
  const menuKeys = useWorkspaceMenuKeyboard({
    menuOpen: Boolean(menu), positionKey: menu, menuRef, triggerRef, focusFirstItem: true,
    onClose: () => setMenu(null), onCloseWithFocusRestore: close,
  })
  useEffect(() => {
    if (!active) setMenu(null)
  }, [active])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2000)
    return () => window.clearTimeout(timer)
  }, [notice])

  function openMenu() {
    const bounds = triggerRef.current?.getBoundingClientRect()
    if (bounds) setMenu({ left: bounds.right - 160, top: bounds.bottom + 3 })
  }

  function saveCopy() {
    close()
    const link = document.createElement('a')
    link.href = src
    link.download = file.downloadName
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.click()
  }

  async function togglePlayback() {
    const audio = playerRef.current
    if (!audio) return
    if (!audio.paused) {
      audio.pause()
      return
    }
    try {
      await audio.play()
    } catch (error) {
      if (audio === playerRef.current && !(error instanceof DOMException && error.name === 'AbortError')) onError()
    }
  }

  const playbackLabel = playing ? copy.audioPause : copy.audioPlay
  const actionsLabel = copy.fileActions(file.name)
  const clock = `${audioTime(time)} / ${duration ? audioTime(duration) : '–:––'}`
  return (
    <figure className="code-audio-card" data-testid={testId} aria-label={label}>
      <figcaption className="code-audio-header">
        <span className="code-audio-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M2 8v4" opacity=".58" /><path d="M6 2v16" opacity=".72" />
            <path d="M10 6v8" opacity=".82" /><path d="M14 4v12M18 8v4" />
          </svg>
        </span>
        <span className="code-audio-info">
          <span className="code-audio-name" title={filePath || file.name}>{file.name}</span>
          <span className="code-audio-format" role="status">{notice || copy.audioFormat(file.format)}</span>
        </span>
        <button className="code-audio-play" type="button" aria-label={playbackLabel} title={playbackLabel}
          onClick={() => void togglePlayback()}>
          {playing ? <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" />
          </svg> : <PlayGlyph />}
        </button>
        {(copyPath || file.canSave) && <button type="button" ref={triggerRef} aria-label={actionsLabel} title={actionsLabel}
          aria-haspopup="menu" aria-expanded={Boolean(menu)} onClick={() => menu ? close() : openMenu()}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            openMenu()
          }}>
          <MoreHorizontalGlyph width={15} height={15} />
        </button>}
      </figcaption>
      <audio hidden aria-label={label} preload="metadata" ref={node => { playerRef.current = node }}
        onError={onError} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onDurationChange={({ currentTarget }) => setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)}
        onTimeUpdate={({ currentTarget }) => setTime(currentTarget.currentTime)} />
      <div className="code-audio-timeline">
        <input className="code-audio-scrubber" type="range" aria-label={copy.audioSeek} aria-valuetext={clock}
          min={0} max={duration} step="any" value={time} disabled={!duration}
          onChange={event => {
            const audio = playerRef.current
            if (!audio) return
            audio.currentTime = event.currentTarget.valueAsNumber
            setTime(audio.currentTime)
          }} />
        <span aria-hidden="true">{clock}</span>
      </div>
      {menu && createPortal(
        <div ref={menuRef} role="menu" aria-label={actionsLabel} style={menu} onKeyDown={menuKeys}
          className="code-menu-surface code-menu-list code-audio-menu">
          {copyPath && <button type="button" role="menuitem" onClick={() => {
            close()
            void writeClipboardText(copyPath).then(ok => setNotice(ok ? copy.codeBlockCopied : copy.copyFailed))
          }}><CopyGlyph />{copy.copyPath}</button>}
          {file.canSave && <button type="button" role="menuitem" onClick={saveCopy}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 1.5v8m-3-3 3 3 3-3M2 9.5v3A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-3" />
            </svg>{copy.saveAudioCopy}
          </button>}
        </div>, document.body)}
    </figure>
  )
}
