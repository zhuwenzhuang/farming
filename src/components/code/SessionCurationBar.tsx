import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { appPath } from '@/lib/base-path'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { CloseGlyph, PlusGlyph } from '@/components/IconGlyphs'
import { applySessionCurationPatch, normalizeSessionTag, parseSessionDisplayPatch, type SessionCuration, type SessionDisplayPatch } from '../../../shared/session-curation'
import { SessionTags } from './SessionTags'

interface SessionCurationBarProps {
  provider: string
  sessionId: string
  providerHomeId?: string
  initial: SessionCuration
  availableTags?: Array<{ name: string; count: number }>
  readOnly: boolean
  zh: boolean
  onChange?: (curation: SessionCuration) => void
}

export function SessionCurationBar({ provider, sessionId, providerHomeId = 'default', initial, availableTags = [], readOnly, zh, onChange }: SessionCurationBarProps) {
  const [value, setValue] = useState(initial)
  const [editing, setEditing] = useState<'tag' | 'note' | null>(null)
  const [tagDraft, setTagDraft] = useState('')
  const [noteDraft, setNoteDraft] = useState(initial.note)
  const [phase, setPhase] = useState<'idle' | 'saving' | 'reconciling'>('idle')
  const [notice, setNotice] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const tagTriggerRef = useRef<HTMLButtonElement>(null)
  const noteTriggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const busyRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const busy = phase !== 'idle'
  const publish = (next: SessionCuration) => {
    valueRef.current = next
    setValue(next)
    onChangeRef.current?.(next)
  }

  useEffect(() => () => { abortRef.current?.abort() }, [])
  useEffect(() => {
    if (editing === 'tag') inputRef.current?.focus({ preventScroll: true })
    if (editing === 'note') textareaRef.current?.focus({ preventScroll: true })
  }, [editing])
  useInteractionLayer({
    enabled: editing !== null,
    elements: () => [rootRef.current],
    onDismiss: () => { flushSync(() => { setEditing(null); setTagDraft('') }) },
    dismissOnEscape: !busy,
    dismissOnPointerOutside: !busy,
    returnFocus: () => editing === 'tag' ? tagTriggerRef.current : noteTriggerRef.current,
  })

  const save = async (rawPatch: SessionDisplayPatch) => {
    if (readOnly || busyRef.current) return
    let patch: SessionDisplayPatch
    let intended: SessionCuration
    const previous = valueRef.current
    try {
      patch = parseSessionDisplayPatch(rawPatch)
      intended = applySessionCurationPatch(previous, patch)
    } catch (caught) {
      setNotice(caught instanceof Error ? caught.message : String(caught))
      return
    }
    busyRef.current = true
    setPhase('saving')
    setNotice('')
    publish(intended)
    const controller = new AbortController()
    abortRef.current = controller
    const endpoint = appPath(`/api/agent-sessions/${encodeURIComponent(provider)}/${encodeURIComponent(sessionId)}`)
    let confirmed = false
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, providerHomeId }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      })
      const payload = await response.json() as SessionCuration & { error?: string }
      if (controller.signal.aborted) return
      if (!response.ok && response.status < 500) {
        publish(previous)
        setNotice(payload.error || (zh ? '未保存，已恢复之前的内容' : 'Not saved; previous values restored'))
      } else {
        if (!response.ok) throw new Error('Unconfirmed save')
        publish(payload)
        confirmed = true
      }
    } catch {
      if (controller.signal.aborted) return
      setPhase('reconciling')
      try {
        const response = await fetch(`${endpoint}/transcript?providerHomeId=${encodeURIComponent(providerHomeId)}&maxTurns=1`, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        })
        if (!response.ok) throw new Error('Unconfirmed read')
        const current = await response.json() as SessionCuration
        if (controller.signal.aborted) return
        confirmed = JSON.stringify(current.tags) === JSON.stringify(intended.tags) && current.note === intended.note
        publish(current)
      } catch {
        if (controller.signal.aborted) return
      }
      if (!confirmed) setNotice(zh ? '保存结果未确认，请核对当前内容' : 'Save not confirmed; check current values')
    } finally {
      if (!controller.signal.aborted) {
        busyRef.current = false
        setPhase('idle')
        if (confirmed) { setEditing(null); setTagDraft('') }
      }
    }
  }

  const commitTag = () => {
    try { void save({ addTags: [normalizeSessionTag(tagDraft)] }) }
    catch (caught) { setNotice(caught instanceof Error ? caught.message : String(caught)) }
  }

  if (readOnly && !value.tags.length && !value.note) return null
  return (
    <div className="code-history-session-curation" ref={rootRef} data-testid="code-session-curation" aria-busy={busy}>
      <div className="code-history-session-curation-tags code-content-toolbar">
        {readOnly ? <SessionTags tags={value.tags} /> : value.tags.map(tag => (
          <span className="code-metadata-pill" key={tag}>
            <span>{tag}</span>
            <button type="button" disabled={busy} aria-label={`${zh ? '移除标签' : 'Remove tag'} ${tag}`} onClick={() => void save({ removeTags: [tag] })}><CloseGlyph /></button>
          </span>
        ))}
        {!readOnly ? editing === 'tag' ? (
          <input ref={inputRef} className="code-field" aria-label={zh ? '标签' : 'Tag'} data-testid="code-session-tag-input"
            value={tagDraft} disabled={busy} list="code-session-tag-suggestions" maxLength={64}
            onChange={event => setTagDraft(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); commitTag() }
            }} />
        ) : (
          <button ref={tagTriggerRef} type="button" className="code-content-toolbar-text code-content-toolbar-labeled" data-testid="code-session-add-tag" disabled={busy}
            onClick={() => { setEditing('tag'); setNotice('') }}><PlusGlyph /><span>{zh ? '标签' : 'Tag'}</span></button>
        ) : null}
        <datalist id="code-session-tag-suggestions">{availableTags.filter(tag => !value.tags.includes(tag.name)).map(tag => <option value={tag.name} key={tag.name} />)}</datalist>
      </div>
      {editing === 'note' && !readOnly ? (
        <div className="code-history-session-note-editor">
          <textarea ref={textareaRef} className="code-field" aria-label={zh ? '备注' : 'Note'} data-testid="code-session-note-input"
            value={noteDraft} disabled={busy} rows={3} maxLength={4000} onChange={event => setNoteDraft(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save({ note: noteDraft }) }
            }} />
          <div className="code-content-toolbar">
            <button type="button" className="code-content-toolbar-text" data-testid="code-session-note-save" disabled={busy} onClick={() => void save({ note: noteDraft })}>{zh ? '保存' : 'Save'}</button>
            <button type="button" className="code-content-toolbar-text" disabled={busy} onClick={() => setEditing(null)}>{zh ? '取消' : 'Cancel'}</button>
          </div>
        </div>
      ) : readOnly ? value.note ? <div className="code-history-session-note" data-testid="code-session-note">{value.note}</div> : null : (
        <button ref={noteTriggerRef} type="button" className="code-history-session-note code-history-session-note-trigger" data-testid="code-session-note-edit" disabled={busy}
          onClick={() => { setNoteDraft(value.note); setEditing('note'); setNotice('') }}>{value.note || (zh ? '添加备注…' : 'Add a note…')}</button>
      )}
      {busy ? <span role="status">{phase === 'saving' ? (zh ? '正在保存…' : 'Saving…') : (zh ? '正在核对…' : 'Checking…')}</span> : null}
      {notice ? <span role="status" data-testid="code-session-curation-notice">{notice}</span> : null}
    </div>
  )
}
