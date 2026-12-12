import type { StarPromptStarResult, StarPromptStatus } from '../../../shared/star-prompt'
import { appPath } from '../base-path.ts'

export const STAR_PROMPT_ELIGIBLE_EVENT = 'farming-star-prompt-eligible'
export const STAR_PROMPT_UPDATED_EVENT = 'farming-star-prompt-updated'

const STAR_PROMPT_FETCH_TIMEOUT_MS = 12_000

export function dispatchStarPromptEligible(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(STAR_PROMPT_ELIGIBLE_EVENT))
}

/**
 * Where a status came from. `invitation` responses (accept, close, decline) only
 * settle the Pet invitation and may arrive after a newer probe, so they must not
 * override star state or mode shown elsewhere.
 */
export type StarPromptUpdateSource = 'probe' | 'star' | 'invitation'

export interface StarPromptUpdate {
  status: StarPromptStatus
  source: StarPromptUpdateSource
}

export function dispatchStarPromptUpdated(status: StarPromptStatus, source: StarPromptUpdateSource): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<StarPromptUpdate>(STAR_PROMPT_UPDATED_EVENT, { detail: { status, source } }))
}

export function readStarPromptUpdate(event: Event): StarPromptUpdate | null {
  const detail = (event as CustomEvent<StarPromptUpdate | undefined>).detail
  return detail && detail.status ? detail : null
}

function parseStatusPayload(payload: unknown): StarPromptStatus | null {
  if (!payload || typeof payload !== 'object') return null
  const candidate = (payload as { starPrompt?: unknown }).starPrompt
  if (!candidate || typeof candidate !== 'object') return null
  const status = candidate as Partial<StarPromptStatus>
  if (
    typeof status.eligible !== 'boolean'
    || (status.mode !== 'gh' && status.mode !== 'web')
    || (status.outcome !== 'pending' && status.outcome !== 'starred' && status.outcome !== 'dismissed_forever')
    || typeof status.repoUrl !== 'string'
  ) {
    return null
  }
  return {
    canDecline: status.canDecline === true,
    completedTurns: typeof status.completedTurns === 'number' ? status.completedTurns : 0,
    deferredUntil: typeof status.deferredUntil === 'number' ? status.deferredUntil : null,
    dismissCount: typeof status.dismissCount === 'number' ? status.dismissCount : 0,
    eligible: status.eligible,
    mode: status.mode,
    nextThreshold: typeof status.nextThreshold === 'number' ? status.nextThreshold : 5,
    outcome: status.outcome,
    probed: status.probed === true,
    readOnly: status.readOnly === true,
    repoUrl: status.repoUrl,
  }
}

export async function fetchStarPromptStatus(
  options?: { probe?: boolean },
): Promise<StarPromptStatus | null> {
  try {
    const query = options?.probe ? '?probe=1' : ''
    const response = await fetch(appPath(`/api/star-prompt${query}`), {
      cache: 'no-store',
      signal: AbortSignal.timeout(STAR_PROMPT_FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    return parseStatusPayload(await response.json())
  } catch {
    return null
  }
}

export async function starFarmingWithGh(): Promise<StarPromptStarResult | null> {
  try {
    const response = await fetch(appPath('/api/star-prompt/star'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(STAR_PROMPT_FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const payload = await response.json() as Partial<StarPromptStarResult> | null
    if (!payload || typeof payload.ok !== 'boolean' || typeof payload.starred !== 'boolean') {
      return null
    }
    const status = parseStatusPayload({ starPrompt: payload.status })
    if (!status) return null
    dispatchStarPromptUpdated(status, 'star')
    return {
      mode: payload.mode === 'gh' ? 'gh' : 'web',
      ok: payload.ok,
      repoUrl: typeof payload.repoUrl === 'string' ? payload.repoUrl : status.repoUrl,
      starred: payload.starred,
      status,
    }
  } catch {
    return null
  }
}

async function postStarPromptAction(path: 'accept' | 'defer' | 'dismiss'): Promise<StarPromptStatus | null> {
  try {
    const response = await fetch(appPath(`/api/star-prompt/${path}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(STAR_PROMPT_FETCH_TIMEOUT_MS),
    })
    if (!response.ok) return null
    const status = parseStatusPayload(await response.json())
    if (status) dispatchStarPromptUpdated(status, 'invitation')
    return status
  } catch {
    return null
  }
}

export function deferStarPrompt(): Promise<StarPromptStatus | null> {
  return postStarPromptAction('defer')
}

export function dismissStarPromptForever(): Promise<StarPromptStatus | null> {
  return postStarPromptAction('dismiss')
}

/** The user followed the invitation into About, or opened GitHub from the daisy. */
export function acceptStarInvitation(): Promise<StarPromptStatus | null> {
  return postStarPromptAction('accept')
}

/**
 * Continues a daisy click whose one-click gh star could not complete by
 * opening the repository page. Returns false when the browser blocks the new
 * tab, so the caller can quietly turn the daisy into an ordinary link.
 */
export function openStarRepoInNewTab(url: string): boolean {
  if (typeof window === 'undefined') return false
  try {
    const opened = window.open(url, '_blank')
    if (!opened) return false
    try {
      opened.opener = null
    } catch {
      // Cross-origin windows may reject the assignment; the tab is already open.
    }
    return true
  } catch {
    return false
  }
}
