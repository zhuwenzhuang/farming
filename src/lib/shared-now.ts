import { useEffect, useState, useSyncExternalStore } from 'react'

export const SHARED_NOW_TICK_MS = 1_000
const MAX_TIMER_DELAY_MS = 2_147_483_647

type SharedNowListener = () => void

type SharedNowLease = { readonly listener: SharedNowListener }

const leases = new Set<SharedNowLease>()
let timer: ReturnType<typeof setInterval> | null = null
let now = Date.now()

function tick() {
  now = Date.now()
  for (const lease of leases) lease.listener()
}

export function subscribeSharedNow(listener: SharedNowListener): () => void {
  now = Date.now()
  if (leases.size === 0 && timer === null) {
    timer = setInterval(tick, SHARED_NOW_TICK_MS)
  }
  const lease: SharedNowLease = { listener }
  leases.add(lease)
  return () => {
    if (!leases.delete(lease)) return
    if (leases.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function getSharedNowSnapshot(): number {
  return now
}

const subscribeNothing = () => () => {}

export function useSharedNow(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribeSharedNow : subscribeNothing,
    getSharedNowSnapshot,
    getSharedNowSnapshot,
  )
}

/** Milliseconds until formatScheduledWakeCountdown changes its displayed value,
 *  or null once the schedule has already reached the "soon" threshold (<= 45s). */
export function nextScheduledCountdownDelayMs(wakeAt: number | null | undefined, currentNow: number): number | null {
  if (typeof wakeAt !== 'number' || !Number.isFinite(wakeAt) || wakeAt <= 0) return null
  const remainingMs = wakeAt - currentNow
  if (remainingMs <= 45_000) return null
  const displayedMinutes = Math.max(1, Math.round(remainingMs / 60_000))
  const nextThresholdMs = displayedMinutes === 1 ? 45_000 : (displayedMinutes - 0.5) * 60_000
  return Math.max(50, Math.min(Math.ceil(remainingMs - nextThresholdMs) + 50, MAX_TIMER_DELAY_MS))
}

/** Boundary-driven clock for scheduled-wake countdowns ("~3m", "soon").
 *  Updates on wakeAt change, tab visibility restoration, and exact display transitions,
 *  avoiding 1-second rerenders and stopping once the "soon" state is reached. */
export function useScheduledCountdownNow(wakeAt: number | null | undefined, enabled = true): number {
  const [tickNow, setTickNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled || typeof wakeAt !== 'number' || !Number.isFinite(wakeAt) || wakeAt <= 0) return undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      const current = Date.now()
      setTickNow(current)
      const delay = nextScheduledCountdownDelayMs(wakeAt, current)
      if (delay !== null) {
        timer = setTimeout(schedule, delay)
      }
    }
    schedule()
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') schedule()
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (timer !== null) clearTimeout(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [enabled, wakeAt])
  return tickNow
}
