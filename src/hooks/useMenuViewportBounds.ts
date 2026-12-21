import { useLayoutEffect, type RefObject } from 'react'

/** Menu placement may start from an estimate; acceptance uses rendered geometry.
 * Supports fixed menus and anchored absolute submenus, without owning dismissal. */
export function useMenuViewportBounds(enabled: boolean, menuRef: RefObject<HTMLElement | null>, positionKey?: unknown) {
  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!enabled || !menu) return
    const owner = menu.ownerDocument.defaultView
    if (!owner) return
    const visualViewport = owner.visualViewport
    const initialOverflowY = menu.style.overflowY
    const constrain = () => {
      const viewportLeft = visualViewport?.offsetLeft ?? 0
      const viewportTop = visualViewport?.offsetTop ?? 0
      const viewportWidth = visualViewport?.width ?? owner.innerWidth
      const viewportHeight = visualViewport?.height ?? owner.innerHeight
      menu.style.maxHeight = `${Math.max(0, viewportHeight - 16)}px`
      menu.style.maxWidth = `${Math.max(0, viewportWidth - 16)}px`
      menu.style.overflowY = initialOverflowY
      if (menu.scrollHeight > viewportHeight - 16) menu.style.overflowY = 'auto'
      const rect = menu.getBoundingClientRect()
      const minLeft = Math.ceil(viewportLeft + 8)
      const maxLeft = Math.floor(viewportLeft + viewportWidth - rect.width - 8)
      const minTop = Math.ceil(viewportTop + 8)
      const maxTop = Math.floor(viewportTop + viewportHeight - rect.height - 8)
      const left = Math.max(minLeft, Math.min(rect.left, maxLeft))
      const top = Math.max(minTop, Math.min(rect.top, maxTop))
      // Apply the measured viewport correction in the menu's own coordinate
      // system using sub-pixel computed offsets rather than integer-rounded
      // offsetLeft/offsetTop, which can drift below the 8px viewport margin.
      const computed = owner.getComputedStyle(menu)
      const parsedLeft = computed.left.endsWith('px') ? Number.parseFloat(computed.left) : Number.NaN
      const currentLeft = Number.isFinite(parsedLeft) ? parsedLeft : menu.offsetLeft
      const parsedTop = computed.top.endsWith('px') ? Number.parseFloat(computed.top) : Number.NaN
      const currentTop = Number.isFinite(parsedTop) ? parsedTop : menu.offsetTop
      if (Math.abs(left - rect.left) > 0.05) {
        menu.style.left = `${currentLeft + left - rect.left}px`
        menu.style.right = 'auto'
      }
      if (Math.abs(top - rect.top) > 0.05) menu.style.top = `${currentTop + top - rect.top}px`
    }
    constrain()
    const observer = new ResizeObserver(constrain)
    observer.observe(menu)
    owner.addEventListener('resize', constrain)
    visualViewport?.addEventListener('resize', constrain)
    visualViewport?.addEventListener('scroll', constrain)
    return () => {
      observer.disconnect()
      menu.style.overflowY = initialOverflowY
      owner.removeEventListener('resize', constrain)
      visualViewport?.removeEventListener('resize', constrain)
      visualViewport?.removeEventListener('scroll', constrain)
    }
  }, [enabled, menuRef, positionKey])
}
