import { flushSync } from 'react-dom'

// Both stage renderers replace the button along with the generated rail markup.
export function updateStageDisclosure(
  container: HTMLElement,
  attribute: 'data-peek-stage' | 'data-detail-stage',
  stage: string,
  update: () => void,
) {
  if (!container.contains(container.ownerDocument.activeElement)) {
    update()
    return
  }
  flushSync(update)
  container.querySelector<HTMLButtonElement>(`button[${attribute}="${CSS.escape(stage)}"]`)?.focus({ preventScroll: true })
}
