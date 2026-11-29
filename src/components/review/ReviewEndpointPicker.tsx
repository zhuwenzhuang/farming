import { useEffect, useRef, useState } from 'react'
import { CheckGlyph, ChevronDownGlyph } from '@/components/IconGlyphs'
import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { loadReviewComparisonSources, type ReviewComparisonSources } from '@/lib/review/api'
import type { ReviewDataAdapter, ReviewEndpointChoice } from '@/lib/review/adapter'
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
  side: 'base' | 'head'
  onSelect: (revision: string) => void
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
  const name = nameLabel ?? (side === 'base' ? 'Base (left)' : 'Candidate (right)')
  const hasStaticOptions = Array.isArray(options)
  useInteractionLayer({
    enabled: open,
    elements: () => [boundaryRef.current],
    onDismiss: () => setOpen(false),
    returnFocus: () => triggerRef.current,
  })
  useEffect(() => {
    if (!open || hasStaticOptions) return
    let active = true
    setSources(null)
    setError('')
    const loader = loadComparisonSourcesFn ?? loadReviewComparisonSources
    void loader({ root })
      .then(result => { if (active) setSources(result) })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : 'Could not load versions') })
    return () => { active = false }
  }, [hasStaticOptions, loadComparisonSourcesFn, open, root, retry])
  useEffect(() => {
    if (open && (hasStaticOptions || sources) && document.activeElement === triggerRef.current) {
      menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    }
  }, [hasStaticOptions, open, sources])
  const toggle = () => { setSources(null); setError(''); setOpen(current => !current) }
  const select = (value: string) => {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
    onSelect(value)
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
  ) => (
    <button type="button" role="menuitemradio" key={key} title={title} aria-checked={value === revision} onClick={() => select(value)}>
      <span className="review-endpoint-option-main">
        <span className="review-endpoint-option-label">
          <span>{text}</span>
          {badge ? <em className={`review-endpoint-option-badge${badge === 'Latest' ? ' latest' : ''}`}>{badge}</em> : null}
          {meta ? <em className="review-endpoint-option-meta">{meta}</em> : null}
          {isOtherSide && value !== revision ? (
            <em className="review-endpoint-option-other">{side === 'base' ? 'Right' : 'Left'}</em>
          ) : null}
        </span>
        {detail ? <span className="review-endpoint-option-detail">{detail}</span> : null}
      </span>
      {value === revision ? <CheckGlyph /> : null}
    </button>
  )
  const renderStaticOptions = () => {
    if (!options?.length) return <p>No versions available</p>
    const distinctGroups = new Set(options.map(choice => choice.group).filter(Boolean))
    const showGroupHeaders = distinctGroups.size > 1
    let lastGroup: string | undefined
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
        disabled={disabled}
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
        items[next]?.focus({ preventScroll: true })
      }}>
        {hasStaticOptions ? (
          <div className="review-endpoint-list" tabIndex={0} aria-label={`${name} versions`}>
            {renderStaticOptions()}
          </div>
        ) : error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>RETRY</button></p> : !sources ? <p role="status">Loading versions…</p> : <>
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
