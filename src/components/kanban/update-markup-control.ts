import { flushSync } from 'react-dom'

// Shared HTML renderers replace the active button when its label or state changes.
export function updateMarkupControl(
  container: HTMLElement,
  attribute: 'data-peek-stage' | 'data-detail-stage' | 'data-detail-tab' | 'data-tl-filter' | 'data-toggle-tl',
  value: string,
  update: () => void,
) {
  if (!container.contains(container.ownerDocument.activeElement)) {
    update()
    return
  }
  flushSync(update)
  container.querySelector<HTMLButtonElement>(`button[${attribute}="${CSS.escape(value)}"]`)?.focus({ preventScroll: true })
}
