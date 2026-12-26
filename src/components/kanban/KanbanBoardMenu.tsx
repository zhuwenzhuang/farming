import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckGlyph, ChevronDownGlyph, RefreshGlyph, SettingsGlyph } from '../IconGlyphs'
import { useWorkspaceMenuKeyboard } from '../files/useWorkspaceMenuKeyboard'
import { KanbanBee } from './KanbanBee'

export function KanbanBoardMenu({ zh, board, ids, names, busy, retry, select, settings }: {
  zh: boolean; board: string; ids?: string[]; names?: Map<string, string>; busy: boolean
  retry?: () => void; select: (id: string) => void; settings: () => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const initialFocus = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  function open() {
    const bounds = triggerRef.current?.getBoundingClientRect()
    if (bounds) setPosition({ left: bounds.left, top: bounds.bottom + 4 })
  }
  function close() {
    setPosition(null)
    triggerRef.current?.focus({ preventScroll: true })
  }
  const onKeyDown = useWorkspaceMenuKeyboard({
    menuOpen: !!position, positionKey: position, menuRef, triggerRef,
    onClose: () => setPosition(null), onCloseWithFocusRestore: close,
  })
  useLayoutEffect(() => {
    if (position) initialFocus.current?.focus()
  }, [position])
  const defaultTitle = zh ? '默认看板' : 'Default board'
  const display = (id: string) => names?.get(id) || id || defaultTitle
  const title = board ? display(board) + (zh ? ' 看板' : ' board') : ids ? defaultTitle : (zh ? '外部看板' : 'External board')
  const choices = ids ? ['', ...ids] : []
  if (board && !choices.includes(board)) choices.push(board)
  return <>
    <button ref={triggerRef} type="button" className="kanban-board-trigger" disabled={busy}
      aria-haspopup="menu" aria-expanded={!!position} title={title}
      onClick={() => position ? close() : open()}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); open() } }}>
      <KanbanBee /><span className="kanban-board-name">{title}</span><ChevronDownGlyph />
    </button>
    {position && createPortal(
      <div ref={menuRef} className="code-menu-surface code-menu-list kanban-board-menu"
        style={position} role="menu" aria-label={zh ? '选择看板' : 'Select board'}
        onKeyDown={event => event.key === 'Tab' ? close() : onKeyDown(event)}>
        {choices.map(id => <button key={id} type="button" role="menuitemradio" aria-checked={board === id}
          ref={board === id ? initialFocus : undefined}
          onClick={() => { close(); if (id !== board) select(id) }}>
          <span aria-hidden="true">{board === id && <CheckGlyph />}</span>
          <span title={id || defaultTitle}>{display(id)}{id && choices.some(other => other !== id && display(other) === display(id)) ? ' · ' + id : ''}</span>
        </button>)}
        {retry && <button type="button" role="menuitem" onClick={() => { close(); retry() }}>
          <RefreshGlyph />{zh ? '重试加载看板列表' : 'Retry board list'}
        </button>}
        {choices.length > 0 && <div className="code-context-menu-separator" role="separator" />}
        <button type="button" role="menuitem" ref={choices.length ? undefined : initialFocus} onClick={() => { close(); settings() }}>
          <SettingsGlyph />{zh ? '看板设置' : 'Kanban settings'}
        </button>
      </div>, document.body,
    )}
  </>
}
