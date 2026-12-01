import { useRef, type ReactNode } from 'react'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'

export function KanbanDialog({ title, close, busy = false, zh = false, children }: {
  title: string; close: () => void; busy?: boolean; zh?: boolean; children: ReactNode
}) {
  const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const ref = useModalFocusScope<HTMLDivElement>({ open: true, onEscape: close, escapeEnabled: !busy, returnFocusRef: returnFocus })
  return <div className="kb-modal-backdrop" ref={ref}>
    <section className="kb-modal" role="dialog" aria-modal="true" aria-label={title} aria-busy={busy}>
      <div className="kb-modal-head"><h2>{title}</h2><button type="button" className="kb-btn sm" disabled={busy} onClick={close}>{zh ? '关闭' : 'Close'}</button></div>
      {children}
    </section>
  </div>
}
