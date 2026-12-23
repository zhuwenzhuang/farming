import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { appPath } from '@/lib/base-path'
import type { ProviderQuota } from '@/types/agent'
import { formatUsageWindow, quotaLeft, quotaWindows } from './quota-format'
import { AgentLaunchIcon } from './AgentLaunchIcon'

type Request = { account: ProviderQuota; trigger: HTMLElement }
const StartReset = createContext<((request: Request) => void) | null>(null)

export function QuotaResetScope({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null)
  return <StartReset.Provider value={readOnly ? null : setRequest}>
    {children}
    {request && <ResetDialog {...request} onClose={() => setRequest(null)} />}
  </StartReset.Provider>
}

export function ResetCredits({ account, prefix = '', anchor, onOpen }: {
  anchor?: HTMLElement
  account: ProviderQuota
  prefix?: string
  onOpen?: () => void
}) {
  const start = useContext(StartReset)
  const count = account.resetCreditsAvailable
  if (count == null || !account.available) return null
  const expiry = account.resetCreditsExpireAt
  return <div className="code-quota-credits">
    <span>{prefix}{count} {count === 1 ? 'reset' : 'resets'} left
      {expiry && <small title={new Date(expiry).toLocaleString()}>
        Next expires {new Date(expiry).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
      </small>}
    </span>
    {start && account.homeId && account.resetOffer && count > 0 &&
      <button type="button" aria-haspopup="dialog" onClick={event => {
        start({ account, trigger: anchor ?? event.currentTarget })
        onOpen?.()
      }}>Reset</button>}
  </div>
}

const outcomes: Record<string, string> = {
  reset: 'Codex limits reset. One reset credit was used.',
  alreadyRedeemed: 'This reset was already applied. No additional credit was used.',
  noCredit: 'There are no reset credits left.',
  nothingToReset: 'No limit is eligible for a reset. No credit was used.',
  stale: 'This offer is no longer current. Check the Home and refreshed limits before confirming again.',
  unsupported: 'This Codex version cannot reset limits. Update Codex to use this feature.',
  unknown: 'Could not verify the result. Check your remaining credits before trying again.',
}

function ResetDialog({ account, trigger, onClose }: Request & { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const cancel = useRef<HTMLButtonElement>(null)
  const returnFocusRef = useRef(trigger)
  const dialog = useModalFocusScope<HTMLElement>({
    open: true, onEscape: onClose, initialFocusRef: cancel, returnFocusRef, escapeEnabled: !busy,
  })
  async function confirm() {
    if (busy || result) return
    setBusy(true)
    try {
      const response = await fetch(appPath('/api/usage/codex/reset'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ homeId: account.homeId, offer: account.resetOffer, confirm: true }),
        signal: AbortSignal.timeout(25_000),
      })
      const { outcome } = await response.json()
      setResult(Object.prototype.hasOwnProperty.call(outcomes, outcome) ? outcomes[outcome]! : outcomes.unknown!)
    } catch {
      setResult(outcomes.unknown!)
    } finally {
      setBusy(false)
      window.dispatchEvent(new Event('farming:usage-refresh'))
      requestAnimationFrame(() => cancel.current?.focus())
    }
  }
  return createPortal(<div className="code-brand-backdrop code-quota-confirm">
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="quota-reset-title"
      aria-describedby="quota-reset-description" className="code-brand-dialog code-instance-name-dialog">
      <h2 id="quota-reset-title"><AgentLaunchIcon name="codex" />{result ? 'Codex reset' : 'Reset Codex limits?'}</h2>
      <div className="code-quota-target">
        <strong>Home · {account.homeLabel || account.homeId}</strong>
        {!result && quotaWindows(account).map((limit, i) =>
          <span key={i}>{limit.label || formatUsageWindow(limit.windowMinutes)} · {quotaLeft(limit.usedPercent)} left</span>)}
      </div>
      <p id="quota-reset-description" role="status">{result ||
        <>This will use {account.resetCreditsAvailable === 1 ? 'your last reset credit' : `1 of ${account.resetCreditsAvailable} reset credits`} to restore eligible limits. You can’t undo this action.</>}</p>
      <div className="code-dialog-actions">
        <button ref={cancel} type="button" disabled={busy} onClick={onClose}>{result ? 'Done' : 'Cancel'}</button>
        {!result && <button type="button" className="primary" disabled={busy} onClick={confirm}>
          {busy ? 'Resetting…' : 'Use 1 reset'}
        </button>}
      </div>
    </section>
  </div>, document.body)
}
