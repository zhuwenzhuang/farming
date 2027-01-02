import { useCallback, useEffect, useLayoutEffect, type ReactNode, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDownGlyph, ChevronRightGlyph } from '@/components/IconGlyphs'
import type { ProviderQuota, UsageProviderSummary } from '@/types/agent'
import { AgentLaunchIcon } from './AgentLaunchIcon'
import { ResetCredits } from './QuotaReset'
import { InfoCard } from './InfoCard'
import { formatUsageWindow, quotaLeft, quotaWindows } from './quota-format'

function formatQuotaReset(resetsAt: number | null | undefined, now: number) {
  const timestamp = Number(resetsAt)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null
  const remainingMinutes = Math.max(0, Math.round((timestamp - now) / 60_000))
  if (remainingMinutes === 0) return 'reset now'
  if (remainingMinutes >= 24 * 60) {
    return `reset ${Math.floor(remainingMinutes / (24 * 60))}d ${Math.floor((remainingMinutes % (24 * 60)) / 60)}h`
  }
  if (remainingMinutes >= 60) {
    return `reset ${Math.floor(remainingMinutes / 60)}h ${remainingMinutes % 60}m`
  }
  return `reset ${remainingMinutes}m`
}

function headline(account: ProviderQuota) {
  if (!account.available) return
  const used = account.headline?.usedPercent
  if (typeof used === 'number' && used >= 0 && used <= 100) return used
  // Older servers only send the raw windows.
  const values = quotaWindows(account)
  return values.length ? Math.max(...values.map(limit => limit.usedPercent)) : undefined
}

function entryFor(provider: UsageProviderSummary) {
  const accounts = (provider.quota.accounts ?? [provider.quota])
    .filter(account => account.available || account.reasonCode !== 'authentication')
  const readings = accounts
    .map(account => ({ account, used: headline(account) }))
    .filter((row): row is { account: ProviderQuota; used: number } => row.used !== undefined)
  // Default is a stable identity, not necessarily the account of the selected terminal.
  const selected = readings.find(row => row.account.homeId === 'default') ?? readings[0]
  if (!selected) return []
  return [{ provider, accounts, ...selected }]
}

type Entry = ReturnType<typeof entryFor>[number]

const LOW_QUOTA_LEFT_PERCENT = 20

function isLowQuota(used: number) {
  return Math.round(100 - used) <= LOW_QUOTA_LEFT_PERCENT
}

function Reading({ entry }: { entry: Entry }) {
  return <>
    <AgentLaunchIcon name={entry.provider.provider} className="code-quota-icon" />
    <span>{quotaLeft(entry.used)}</span>
  </>
}

function description(entry: Entry) {
  return [entry.provider.providerName, entry.accounts.length > 1 && entry.account.homeLabel, `${quotaLeft(entry.used)} left`].filter(Boolean).join(', ')
}

function previewGroups(entry: Entry) {
  const ordered = [entry.account, ...entry.accounts.filter(account => account !== entry.account)]
  type Group = { account: ProviderQuota; limits: ReturnType<typeof quotaWindows>; homes: string[] }
  const groups = new Map<string | ProviderQuota, Group>()
  for (const account of ordered) {
    const limits = quotaWindows(account)
    // Group equal readings only within this provider. Errors and reset controls belong to one Home.
    const key = limits.length && !account.resetOffer && account.resetCreditsAvailable == null
      ? JSON.stringify(limits.map(({ label, windowMinutes, usedPercent, resetsAt }) => [label, windowMinutes, usedPercent, resetsAt]))
      : account
    const group: Group = groups.get(key) ?? { account, limits, homes: [] }
    const home = account.homeLabel || account.homeId
    if (home) group.homes.push(home)
    groups.set(key, group)
  }
  return [...groups.values()]
}

function QuotaDetails({ entry, now, preview, dismiss }: { entry: Entry; now: number; preview: Preview; dismiss: () => void }) {
  return <>{previewGroups(entry).map(({ account, limits, homes }, index) => {
    return <div className="code-quota-account" key={account.homeId ?? index}>
      {entry.accounts.length > 1 && homes.length > 0 && <strong>{homes.join(' · ')}</strong>}
      {!limits.length && <span>{account.reason || 'Quota unavailable'}</span>}
      {limits.map((limit, i) => {
        const value = quotaLeft(limit.usedPercent)
        return <div className={`code-quota-window${isLowQuota(limit.usedPercent) ? ' is-low' : ''}`} key={i}>
          <div>
            <span>{limit.label || formatUsageWindow(limit.windowMinutes)}</span>
            <span className="code-quota-reset">{formatQuotaReset(limit.resetsAt, now)}</span>
            <span className="code-quota-value">{value}</span>
          </div>
          <div className="code-quota-track" aria-hidden="true">
            <span style={{ width: value }} />
          </div>
        </div>
      })}
      <ResetCredits account={account} anchor={preview.anchor} onOpen={dismiss} />
    </div>
  })}</>
}

// Keep overflow items measurable but outside the tab order as the sidebar resizes.
function FittedItems({ children, onOpen }: { children: ReactNode[]; onOpen?: () => void }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [hidden, setHidden] = useState(0)
  useLayoutEffect(() => {
    const row = ref.current!
    const nodes = Array.from(row.children)
    const more = nodes.pop()!
    const fit = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0
      const widths = nodes.map(node => node.getBoundingClientRect().width + gap)
      let total = widths.reduce((sum, width) => sum + width, -gap)
      const space = row.getBoundingClientRect().width
      let visible = nodes.length
      if (total > space) {
        total += more.getBoundingClientRect().width + gap
        while (visible && total > space) total -= widths[--visible]!
      }
      nodes.forEach((node, i) => node.toggleAttribute('data-overflow', i >= visible))
      more.toggleAttribute('data-overflow', visible === nodes.length)
      setHidden(nodes.length - visible)
    }
    const observer = new ResizeObserver(fit)
    for (const node of [row, ...nodes, more]) observer.observe(node)
    fit()
    return () => observer.disconnect()
  }, [children])
  return <span ref={ref} className="code-quota-items">
    {children}
    {onOpen ? <button type="button" aria-label={`Show all quotas, ${hidden} more`} onClick={onOpen}>+{hidden}</button>
      : <span>+{hidden}</span>}
  </span>
}

interface Preview {
  id: string
  anchor: HTMLButtonElement
  pinned: boolean
}

export function QuotaStrip({ providers, now, collapsed, onToggle, onMobileOpen, mobileAvailable, error }: {
  providers: UsageProviderSummary[]
  now: number
  collapsed: boolean
  onToggle: () => void
  onMobileOpen: () => void
  mobileAvailable: boolean
  error: string
}) {
  const entries = providers.flatMap(entryFor)
  const [preview, setPreview] = useState<Preview | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const clear = useCallback(() => window.clearTimeout(timer.current), [])
  const dismiss = useCallback(() => { clear(); setPreview(null) }, [clear])
  const active = entries.find(entry => entry.provider.provider === preview?.id)
  useEffect(() => () => clear(), [clear])
  useEffect(() => { if (preview && !active) dismiss() }, [active, dismiss, preview])
  const leave = () => {
    clear()
    if (!preview?.pinned && !surface.current?.contains(document.activeElement)) timer.current = window.setTimeout(dismiss, 120)
  }
  const show = (id: string, anchor: HTMLButtonElement, keyboard = false) => {
    clear()
    if (preview?.pinned) return
    if (keyboard || preview) setPreview({ id, anchor, pinned: false })
    else timer.current = window.setTimeout(() => {
      if (anchor.isConnected && anchor.matches(':hover')) setPreview({ id, anchor, pinned: false })
    }, 450)
  }
  const toggleLabel = collapsed ? 'Show usage and activity' : 'Hide usage and activity'
  return <>
    {mobileAvailable && <button type="button" className="code-usage-mobile-open" data-testid="code-mobile-usage-open"
      aria-label={['Usage', ...entries.map(entry => description(entry))].join(', ')}
      onClick={onMobileOpen}>
      <span>Usage</span>
      <FittedItems>{entries.map(entry => {
        const tone = isLowQuota(entry.used) ? ' is-low' : ''
        return <span className={`code-quota-reading${tone}`} key={entry.provider.provider}><Reading entry={entry} /></span>
      })}</FittedItems>
      <ChevronRightGlyph />
    </button>}
    <div className="code-quota-strip" data-testid="code-quota-strip">
      {entries.length > 0 && <>
        <button type="button" className="code-quota-title" aria-expanded={!collapsed} onClick={onToggle}>Usage</button>
        <FittedItems onOpen={onMobileOpen}>
          {entries.map(entry => {
            const id = entry.provider.provider
            const tone = isLowQuota(entry.used) ? ' is-low' : ''
            return <button key={id} type="button" className={`code-quota-reading${tone}`} data-testid={`code-quota-${id}`}
              aria-label={description(entry)} aria-pressed={preview?.id === id && preview.pinned}
              data-preview={preview?.id === id}
              onMouseEnter={event => show(id, event.currentTarget)} onMouseLeave={leave}
              onFocus={event => { if (event.currentTarget.matches(':focus-visible')) show(id, event.currentTarget, true) }}
              onBlur={event => { if (!surface.current?.contains(event.relatedTarget)) dismiss() }}
              onKeyDown={event => {
                const action = surface.current?.querySelector('button')
                if (event.key === 'Tab' && !event.shiftKey && action) {
                  event.preventDefault()
                  action.focus()
                }
              }}
              onClick={event => {
                clear()
                setPreview(preview?.id === id && preview.pinned ? null : { id, anchor: event.currentTarget, pinned: true })
              }}>
              <Reading entry={entry} />
            </button>
          })}
        </FittedItems>
      </>}
      <button type="button" data-testid="code-usage-toggle" className="code-quota-toggle"
        aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed} onClick={onToggle}>
        {!entries.length && <span>{error ? 'Usage unavailable' : 'Usage'}</span>}
        <ChevronDownGlyph />
      </button>
    </div>
    {preview && active && createPortal(
      <InfoCard interactive={active.accounts.some(account => Boolean(account.resetOffer))} anchor={preview.anchor} placement="above" surfaceRef={surface} testId="code-quota-preview"
        icon={<AgentLaunchIcon name={preview.id} className="code-quota-icon" />} title={active.provider.providerName}
        meta="Left" onDismiss={dismiss} onKeepOpen={clear} onLeave={leave}>
        <QuotaDetails entry={active} now={now} preview={preview} dismiss={dismiss} />
      </InfoCard>, document.body)}
  </>
}
