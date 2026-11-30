import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckGlyph, ChevronDownGlyph } from '@/components/IconGlyphs'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import type { ReviewComparisonSources } from '@/lib/review/api'
import type { ReviewDataAdapter, ReviewEndpointChoice } from '@/lib/review/adapter'
import { useReviewLabels } from '@/lib/review/labels'
import '@/components/CodeSelect.css'

type Props = {
  compact?: boolean
  disabled: boolean
  label: string
  loadComparisonSourcesFn?: ReviewDataAdapter['loadComparisonSources']
  nameLabel?: string
  options?: ReviewEndpointChoice[]
  otherRevision?: string
  revision: string
  root: string
  selectedId?: string
  side: 'base' | 'head'
  onSelect: (revision: string, choice?: ReviewEndpointChoice) => void
}

export function ReviewEndpointPicker({
  compact = false,
  disabled,
  label,
  loadComparisonSourcesFn,
  nameLabel,
  options,
  otherRevision,
  revision,
  root,
  selectedId,
  side,
  onSelect,
}: Props) {
  const [open, setOpen] = useState(false)
  const [sources, setSources] = useState<ReviewComparisonSources | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const boundaryRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const t = useReviewLabels()
  const name = nameLabel ?? (side === 'base' ? 'Base (left)' : 'Candidate (right)')
  const hasStaticOptions = Array.isArray(options)
  const canDiscoverSources = !hasStaticOptions && Boolean(loadComparisonSourcesFn)
  useInteractionLayer({
    enabled: open,
    elements: () => [boundaryRef.current],
    onDismiss: () => setOpen(false),
    returnFocus: () => triggerRef.current,
  })
  useEffect(() => {
    if (!open || hasStaticOptions || !loadComparisonSourcesFn) return
    let active = true
    setSources(null)
    setError('')
    void loadComparisonSourcesFn({ root })
      .then(result => { if (active) setSources(result) })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Could not load versions') })
    return () => { active = false }
  }, [hasStaticOptions, loadComparisonSourcesFn, open, root, retry])
  useEffect(() => {
    if (open && (hasStaticOptions || sources) && document.activeElement === triggerRef.current) {
      const checked = menuRef.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]:not(:disabled)')
      const first = checked ?? menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      first?.focus()
      first?.scrollIntoView({ block: 'nearest' })
    }
  }, [hasStaticOptions, open, sources])
  // Keep the menu inside the viewport whichever side of the toolbar the trigger sits on.
  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!open || !menu) return
    menu.style.transform = ''
    const margin = 8
    const rect = menu.getBoundingClientRect()
    const viewport = document.documentElement.clientWidth
    let shift = 0
    if (rect.right > viewport - margin) shift = viewport - margin - rect.right
    if (rect.left + shift < margin) shift = margin - rect.left
    if (shift) menu.style.transform = `translateX(${Math.round(shift)}px)`
  }, [open, sources, options])
  const toggle = () => { setSources(null); setError(''); setOpen(current => !current) }
  const select = (value: string, choice?: ReviewEndpointChoice) => {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
    onSelect(value, choice)
  }
  const option = (
    value: string,
    text: string,
    key = `${value}:${text}`,
    badge?: string,
    title = text,
    meta?: string,
    detail?: string,
    isOtherSide = false,
    choice?: ReviewEndpointChoice,
    checkedOverride?: boolean,
  ) => {
    const isChecked = checkedOverride !== undefined ? checkedOverride : value === revision
    return (
      <button type="button" role="menuitemradio" key={key} title={title} aria-checked={isChecked} onClick={() => select(value, choice)}>
        <span className="review-endpoint-option-main">
          <span className="review-endpoint-option-label">
            <span>{text}</span>
            {badge ? <em className={`review-endpoint-option-badge${choice?.badgeTone === 'latest' || badge === 'Latest' ? ' latest' : ''}`}>{badge}</em> : null}
            {choice?.stats ? <em className="review-endpoint-option-stats"><b>+{choice.stats.added}</b><i>−{choice.stats.removed}</i></em> : null}
            {meta ? <em className="review-endpoint-option-meta">{meta}</em> : null}
            {isOtherSide && !isChecked ? (
              <em className="review-endpoint-option-other">{side === 'base' ? t.right : t.left}</em>
            ) : null}
          </span>
          {detail ? <span className="review-endpoint-option-detail">{detail}</span> : null}
        </span>
        {isChecked ? <CheckGlyph /> : null}
      </button>
    )
  }
  const renderStaticOptions = () => {
    if (!options?.length) return <p>No versions available</p>
    const distinctGroups = new Set(options.map(choice => choice.group).filter(Boolean))
    const showGroupHeaders = distinctGroups.size > 1
    let lastGroup: string | undefined
    const effectiveSelectedId = selectedId || options.find(choice => choice.revision === revision)?.id || ''
    return options.flatMap(choice => {
      const nodes = []
      if (showGroupHeaders && choice.group && choice.group !== lastGroup) {
        lastGroup = choice.group
        nodes.push(
          <div className="review-endpoint-group-label" key={`grp:${choice.group}`} role="presentation">
            {choice.group}
          </div>,
        )
      }
      const isChecked = effectiveSelectedId ? choice.id === effectiveSelectedId : choice.revision === revision
      nodes.push(
        option(
          choice.revision,
          choice.label,
          choice.id,
          choice.badge,
          choice.detail ? `${choice.label}\n${choice.detail}` : choice.label,
          choice.meta,
          choice.detail,
          Boolean(otherRevision && choice.revision === otherRevision),
          choice,
          isChecked,
        ),
      )
      return nodes
    })
  }
  return (
    <div className={`code-select toolbar ${open ? 'open' : ''} review-source-control review-endpoint-picker ${side}${compact ? ' compact' : ''}`} ref={boundaryRef}>
      {!compact ? <span className="code-select-label">{name}</span> : null}
      <button
        ref={triggerRef}
        type="button"
        className={compact ? 'review-gerrit-trigger' : 'code-field code-select-trigger'}
        aria-label={`Change ${name}`}
        title={`${label}\n${revision}`}
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={disabled || (!hasStaticOptions && !canDiscoverSources)}
        onClick={toggle}
        onKeyDown={event => {
          if (!open && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); toggle() }
        }}
      >
        <span className="code-select-value">{label}</span><span className="code-select-chevron" aria-hidden="true"><ChevronDownGlyph /></span>
      </button>
      {open ? <div ref={menuRef} className="code-menu-surface code-menu-list review-source-menu review-endpoint-menu" role="menu" aria-label={`Choose ${name}`} onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        if (!items.length) return
        event.preventDefault()
        const current = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (current + 1) % items.length : (current - 1 + items.length) % items.length
        items[next]?.focus()
        items[next]?.scrollIntoView({ block: 'nearest' })
      }}>
        {hasStaticOptions ? (
          <div className="review-endpoint-list" tabIndex={0} aria-label={`${name} versions`}>
            {renderStaticOptions()}
          </div>
        ) : !canDiscoverSources ? <p>No versions available</p> : error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>RETRY</button></p> : !sources ? <p role="status">Loading versions…</p> : <>
          {option(revision, `Current · ${label}`)}
          {side === 'head' ? option('now', 'Latest working tree · capture now') : null}
          {sources.staged.head ? option(sources.staged.head, `Index snapshot · ${sources.staged.head.slice(0, 12)}`) : <p>{sources.staged.unavailableReason}</p>}
          <div className="review-source-submenu"><div tabIndex={0} aria-label={`${name} commits`}>
            {sources.commits.flatMap(source => source.head ? [option(source.head, source.label)] : [])}
          </div></div>
        </>}
      </div> : null}
    </div>
  )
}
