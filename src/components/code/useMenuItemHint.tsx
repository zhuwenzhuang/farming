import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import type { ContextMenuEntry } from './menu-model'

type MenuItem = Extract<ContextMenuEntry, { type: 'item' }>
type Hint = {
  id: string
  reason: string
  button: HTMLButtonElement
  source: 'tap' | 'hover' | 'focus'
}

function positionHint(node: HTMLElement, menu: HTMLElement, button: HTMLElement) {
  const viewport = window.visualViewport
  const gap = 8
  const left = (viewport?.offsetLeft ?? 0) + gap
  const top = (viewport?.offsetTop ?? 0) + gap
  const right = left + (viewport?.width ?? window.innerWidth) - 2 * gap
  const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * gap
  const bounds = menu.getBoundingClientRect()
  const item = button.getBoundingClientRect()
  node.style.maxWidth = `${Math.min(360, right - left)}px`
  let x = bounds.right - node.offsetWidth
  let y = bounds.bottom + gap
  if (y + node.offsetHeight > bottom) {
    if (bounds.top - gap - node.offsetHeight >= top) {
      y = bounds.top - gap - node.offsetHeight
    } else {
      const before = bounds.left - gap - left
      const after = right - bounds.right - gap
      if (Math.max(before, after) >= 112) {
        node.style.maxWidth = `${Math.min(360, Math.max(before, after))}px`
        x = before >= after ? bounds.left - gap - node.offsetWidth : bounds.right + gap
        y = item.top + (item.height - node.offsetHeight) / 2
      } else {
        // A full-height menu on a narrow screen leaves only the far edge.
        y = item.top > (top + bottom) / 2 ? top : bottom - node.offsetHeight
      }
    }
  }
  node.style.left = `${Math.max(left, Math.min(x, right - node.offsetWidth))}px`
  node.style.top = `${Math.max(top, Math.min(y, bottom - node.offsetHeight))}px`
}

export function useMenuItemHint(entries: ContextMenuEntry[]) {
  const [current, setCurrent] = useState<Hint | null>(null)
  const notice = useRef<HTMLDivElement>(null)
  const blockedPress = useRef<HTMLButtonElement | null>(null)
  const valid = current && entries.some(entry =>
    entry.type === 'item' && entry.id === current.id && entry.disabledReason === current.reason)

  useLayoutEffect(() => {
    if (!current) return
    const node = notice.current
    const menu = current.button.parentElement
    if (!valid || !node || !menu) {
      setCurrent(null)
      return
    }
    const dismiss = () => setCurrent(null)
    const place = () => positionHint(node, menu, current.button)
    place()
    node.style.visibility = current.source === 'hover' ? 'hidden' : 'visible'
    const timer = current.source === 'hover'
      ? window.setTimeout(() => { node.style.visibility = 'visible' }, 350)
      : current.source === 'tap' ? window.setTimeout(dismiss, 2000) : undefined
    const observer = new ResizeObserver(place)
    observer.observe(menu)
    menu.addEventListener('scroll', dismiss)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      menu.removeEventListener('scroll', dismiss)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [current, valid])

  function itemProps({ id, disabledReason: reason, onSelect }: MenuItem): ButtonHTMLAttributes<HTMLButtonElement> {
    return {
      'aria-disabled': reason ? true : undefined,
      'aria-description': reason,
      onKeyDown: event => {
        if (reason && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          setCurrent({ id, reason, button: event.currentTarget, source: 'focus' })
        }
      },
      onPointerDown: event => { blockedPress.current = reason ? event.currentTarget : null },
      onPointerCancel: () => { blockedPress.current = null },
      onPointerEnter: event => {
        if (reason && event.pointerType === 'mouse') {
          setCurrent({ id, reason, button: event.currentTarget, source: 'hover' })
        }
      },
      onPointerLeave: () => {
        if (current?.id === id && current.source === 'hover') setCurrent(null)
      },
      onFocus: event => {
        if (reason && event.currentTarget.matches(':focus-visible')) {
          setCurrent({ id, reason, button: event.currentTarget, source: 'focus' })
        }
      },
      onBlur: () => {
        if (current?.id === id && current.source === 'focus') setCurrent(null)
      },
      onClick: event => {
        // A press begun while disabled cannot become a selection on release.
        const blocked = event.detail > 0 && blockedPress.current === event.currentTarget
        blockedPress.current = null
        if (reason) {
          setCurrent({ id, reason, button: event.currentTarget, source: event.detail ? 'tap' : 'focus' })
        } else if (!blocked) {
          onSelect()
        }
      },
    }
  }

  const hint = current && valid && createPortal(
    <div ref={notice} className="code-copy-toast code-menu-hint" data-testid="code-menu-hint" aria-hidden="true">
      {current.reason}
    </div>,
    current.button.ownerDocument.body,
  )
  return { itemProps, hint }
}
