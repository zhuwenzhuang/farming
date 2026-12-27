import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckGlyph, ChevronDownGlyph, RefreshGlyph, SettingsGlyph } from '../IconGlyphs'
import { useWorkspaceMenuKeyboard } from '../files/useWorkspaceMenuKeyboard'
import { KanbanBee } from './KanbanBee'

export function KanbanBoardMenu({ zh, board, ids, names, projectIds, busy, retry, select, settings }: {
  zh: boolean; board: string | null; ids?: string[]; names?: Map<string, string>; projectIds?: string[]; busy: boolean
  retry?: () => void; select: (id: string) => void; settings?: () => void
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
  const defaultTitle = zh ? '全局看板' : 'Global board'
  const display = (id: string) => names?.get(id) || (/^project-[0-9a-f]{24}$/.test(id)
    ? (zh ? '项目' : 'Project') : id || defaultTitle)
  const title = board === null ? (zh ? '选择看板' : 'Select board') : board ? display(board) + (zh ? ' 看板' : ' board') : ids ? defaultTitle : (zh ? '外部看板' : 'External board')
  const choices = ids ? [...ids, ''] : []
  if (board && !choices.includes(board)) choices.push(board)
  const option = (id: string) => {
    const name = display(id)
    const same = choices.filter(other => display(other) === name)
    if (!id || same.length < 2) return name
    const native = same.filter(other => projectIds?.includes(other))
    if (native.includes(id)) return name + (zh ? ' · 项目' : ' · Project')
      + (native.length > 1 ? ' ' + (native.indexOf(id) + 1) : '')
    return same.length - native.length > 1 ? name + ' · ' + id : name
  }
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
          ref={(board ?? choices[0]) === id ? initialFocus : undefined}
          onClick={() => { close(); if (id !== board) select(id) }}>
          <span aria-hidden="true">{board === id && <CheckGlyph />}</span>
          <span title={option(id)}>{option(id)}</span>
        </button>)}
        {retry && <button type="button" role="menuitem" onClick={() => { close(); retry() }}>
          <RefreshGlyph />{zh ? '重试加载看板列表' : 'Retry board list'}
        </button>}
        {settings && choices.length > 0 && <div className="code-context-menu-separator" role="separator" />}
        {settings && <button type="button" role="menuitem" ref={choices.length ? undefined : initialFocus} onClick={() => { close(); settings() }}>
          <SettingsGlyph />{zh ? '看板设置' : 'Kanban settings'}
        </button>}
      </div>, document.body,
    )}
  </>
}
