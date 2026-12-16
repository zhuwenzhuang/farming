import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { UiAppearance, UiLanguage } from '@/lib/ui-preferences'
import { appPath } from '@/lib/base-path'
import {
  resolvePetNotificationIntent,
  type PetIntent,
} from '@/lib/pet/intents'
import { CheckGlyph, PlayGlyph } from '@/components/IconGlyphs'
import type { StarPromptStatus } from '../../../../shared/star-prompt'
import {
  STAR_PROMPT_ELIGIBLE_EVENT,
  STAR_PROMPT_UPDATED_EVENT,
  acceptStarInvitation,
  deferStarPrompt,
  dismissStarPromptForever,
  fetchStarPromptStatus,
  readStarPromptUpdate,
} from '@/lib/pet/star-prompt'
import {
  PET_APPEARANCE_PREVIEW_EVENT,
  PET_REST_REMINDER_INVITATION_READY_EVENT,
  PET_SETTINGS_EVENT,
  PET_REST_REMINDER_INVITATION_STORAGE_KEY,
  REST_REMINDER_DEFAULT_INTERVAL_SECONDS,
  REST_REMINDER_SNOOZE_MINUTES,
  isPetSettingsStorageKey,
  loadRestReminderIntervalSeconds,
  normalizeRestReminderIntervalSeconds,
  persistRestReminderIntervalSeconds,
  readPetAppearance,
  readRestReminderIntervalSeconds,
  requestPetAppearancePreview,
  restReminderBreakMinutes,
  savePetAppearance,
  restReminderInvitationMs,
  type PetAppearance,
} from '@/lib/pet/rest-reminder'
import { BlackHolePetRestScene } from './BlackHolePetRestScene'
import { GlassPetRestScene } from './GlassPetRestScene'
import { PetBubble } from './PetBubble'
import { usePetDefaultAppearance } from './usePetDefaultAppearance'
import { useRestReminderCapability } from './useRestReminderCapability'

interface FarmingPetProps {
  availableUpdate?: string
  onOpenUpdates?: (event: MouseEvent<HTMLElement>) => void
  language: UiLanguage
  appearancePreference: UiAppearance
  restReminderEntryBlocked?: boolean
  /** Opens the About dialog, the same as clicking the Farming Code mark. */
  onOpenAbout?: () => void
}

const PET_OWNER_ATTRIBUTE = 'data-farming-pet-owner'
const PET_OWNER_EVENT = 'farming:pet-owner-change'
const STAR_PROMPT_TYPING_QUIET_MS = 1_500
const UPDATE_COOLDOWN_MS = 24 * 60 * 60 * 1000

function useUpdateReminder(version?: string) {
  const key = `farming:pet:update:${appPath('/')}`
  const [shown, setShown] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!version) {
      setShown('')
      return
    }
    let cancelled = false
    let timer: number | undefined
    const check = () => {
      if (cancelled || document.hidden) return
      try {
        const now = Date.now()
        const previous = JSON.parse(localStorage.getItem(key) || '{}')
        if (previous?.viewed === version) return
        const remaining = Number(previous?.until) - now
        if (remaining > 0 && remaining <= UPDATE_COOLDOWN_MS) {
          timer = window.setTimeout(schedule, remaining)
          return
        }
        localStorage.setItem(key, JSON.stringify({ until: now + UPDATE_COOLDOWN_MS }))
        setShown(version)
      } catch { /* Skip reminders when the browser cannot store the cooldown. */ }
    }
    function schedule() {
      if (navigator.locks) void navigator.locks.request(key, check).catch(() => {})
      else check()
    }
    schedule()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [key, version, revision])
  const dismiss = (viewed: boolean) => {
    setShown('')
    try {
      localStorage.setItem(key, JSON.stringify({
        until: Date.now() + UPDATE_COOLDOWN_MS, viewed: viewed ? version : undefined,
      }))
    } catch { /* The original display time still limits further reminders. */ }
    setRevision(value => value + 1)
  }
  return { visible: Boolean(version && shown === version), dismiss }
}
const NON_TYPING_MODIFIER_KEYS = new Set(['Alt', 'Control', 'Meta', 'Shift'])

interface StoredInvitationRuntime {
  version: 1
  foregroundMs: number
  foregroundStartedAt: number | null
}

function readInvitationRuntime(): StoredInvitationRuntime {
  try {
    const parsed = JSON.parse(
      window.sessionStorage.getItem(PET_REST_REMINDER_INVITATION_STORAGE_KEY) ?? 'null',
    ) as Partial<StoredInvitationRuntime> | null
    if (
      parsed?.version === 1
      && typeof parsed.foregroundMs === 'number'
      && Number.isFinite(parsed.foregroundMs)
      && parsed.foregroundMs >= 0
      && (parsed.foregroundStartedAt === null
        || (typeof parsed.foregroundStartedAt === 'number'
          && Number.isFinite(parsed.foregroundStartedAt)))
    ) {
      return {
        version: 1,
        foregroundMs: parsed.foregroundMs,
        foregroundStartedAt: parsed.foregroundStartedAt,
      }
    }
  } catch {
    // Start a fresh invitation timer when session storage is unavailable or invalid.
  }
  return { version: 1, foregroundMs: 0, foregroundStartedAt: null }
}

function useRestReminderInvitationReady(enabled: boolean) {
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!enabled) {
      setReady(false)
      return undefined
    }

    const invitationMs = restReminderInvitationMs(
      window.location.search,
      Boolean((window as Window & { __FARMING_E2E__?: boolean }).__FARMING_E2E__),
    )
    let runtime = readInvitationRuntime()
    let timeout: number | null = null
    const persist = () => {
      try {
        window.sessionStorage.setItem(
          PET_REST_REMINDER_INVITATION_STORAGE_KEY,
          JSON.stringify(runtime),
        )
      } catch {
        // The delayed invitation still works for this page lifetime.
      }
    }
    const elapsedAt = (now: number) => runtime.foregroundMs + (
      runtime.foregroundStartedAt === null ? 0 : Math.max(0, now - runtime.foregroundStartedAt)
    )
    const schedule = () => {
      if (timeout !== null) window.clearTimeout(timeout)
      timeout = null
      const now = Date.now()
      const elapsed = elapsedAt(now)
      if (elapsed >= invitationMs) {
        runtime = { version: 1, foregroundMs: invitationMs, foregroundStartedAt: null }
        persist()
        setReady(true)
        return
      }
      if (document.visibilityState === 'hidden') return
      if (runtime.foregroundStartedAt === null) {
        runtime = { ...runtime, foregroundStartedAt: now }
        persist()
      }
      timeout = window.setTimeout(schedule, invitationMs - elapsed)
    }
    const onVisibilityChange = () => {
      const now = Date.now()
      if (document.visibilityState === 'hidden') {
        runtime = {
          version: 1,
          foregroundMs: Math.min(invitationMs, elapsedAt(now)),
          foregroundStartedAt: null,
        }
        persist()
        if (timeout !== null) window.clearTimeout(timeout)
        timeout = null
        return
      }
      schedule()
    }
    const onInvitationReady = () => {
      runtime = readInvitationRuntime()
      schedule()
    }

    schedule()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener(PET_REST_REMINDER_INVITATION_READY_EVENT, onInvitationReady)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener(PET_REST_REMINDER_INVITATION_READY_EVENT, onInvitationReady)
      if (timeout !== null) window.clearTimeout(timeout)
      if (runtime.foregroundStartedAt !== null) {
        const now = Date.now()
        runtime = {
          version: 1,
          foregroundMs: Math.min(invitationMs, elapsedAt(now)),
          foregroundStartedAt: null,
        }
        persist()
      }
    }
  }, [enabled])

  return ready
}

export function FarmingPet(props: FarmingPetProps) {
  const [ownerId] = useState(() => (
    `pet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  ))
  const [ownsPet, setOwnsPet] = useState(false)

  useLayoutEffect(() => {
    const syncOwnership = () => {
      setOwnsPet(
        document.documentElement.getAttribute(PET_OWNER_ATTRIBUTE) === ownerId,
      )
    }
    window.addEventListener(PET_OWNER_EVENT, syncOwnership)
    document.documentElement.setAttribute(PET_OWNER_ATTRIBUTE, ownerId)
    syncOwnership()
    window.dispatchEvent(new Event(PET_OWNER_EVENT))
    return () => {
      window.removeEventListener(PET_OWNER_EVENT, syncOwnership)
      if (
        document.documentElement.getAttribute(PET_OWNER_ATTRIBUTE) === ownerId
      ) {
        document.documentElement.removeAttribute(PET_OWNER_ATTRIBUTE)
        window.dispatchEvent(new Event(PET_OWNER_EVENT))
      }
    }
  }, [ownerId])

  return ownsPet ? <FarmingPetController {...props} /> : null
}

function formatActivityInterval(language: UiLanguage, seconds: number) {
  if (seconds < 60) return language === 'zh' ? `${seconds} 秒` : `${seconds} sec`
  const minutes = seconds / 60
  if (minutes % 60 === 0) {
    const hours = minutes / 60
    return language === 'zh' ? `${hours} 小时` : `${hours} hr`
  }
  return language === 'zh' ? `${minutes} 分钟` : `${minutes} min`
}

function petCopy(language: UiLanguage) {
  const zh = language === 'zh'
  const defaultInterval = formatActivityInterval(language, REST_REMINDER_DEFAULT_INTERVAL_SECONDS)
  return {
    startupTitle: zh ? '需要长时使用休息提醒吗？' : 'Need a reminder during long Farming sessions?',
    startupBody: zh
      ? `连续操作 Farming ${defaultInterval}后提醒休息。之后可随时在设置的“Farming Pet”中调整或关闭。`
      : `Get a break reminder after ${defaultInterval} of continuous Farming activity. You can adjust or turn it off anytime under “Farming Pet” in Settings.`,
    tryReminder: zh ? '试用一下' : 'Try it',
    disable: zh ? '不使用提醒' : 'Don’t use reminders',
    appearanceTitle: zh ? '选择休息提醒的样式' : 'Choose a reminder style',
    appearanceBody: zh
      ? '它只会在需要提醒休息时出现。之后可在设置的“Farming Pet”中更改。'
      : 'It appears only when it is time for a break. You can change it later under “Farming Pet” in Settings.',
    softGlow: zh ? '柔光' : 'Soft glow',
    softGlowHint: zh ? '温和的磨砂提示' : 'A quiet frosted reminder',
    defaultAppearance: zh ? '默认' : 'Default',
    blackHole: zh ? '黑洞' : 'Black hole',
    blackHoleHint: zh ? '更醒目的动态提示' : 'A more noticeable animated reminder',
    appearanceSaved: (appearance: PetAppearance) => {
      const appearanceName = appearance === 'black-hole'
        ? (zh ? '黑洞' : 'Black hole')
        : (zh ? '柔光' : 'Soft glow')
      return zh
        ? `休息提醒已设置为${appearanceName}样式`
        : `Break reminder set to ${appearanceName}.`
    },
    previewAppearance: (appearance: PetAppearance) => {
      const appearanceName = appearance === 'black-hole'
        ? (zh ? '黑洞' : 'black hole')
        : (zh ? '柔光' : 'soft glow')
      return zh ? `预览${appearanceName}效果` : `Preview ${appearanceName}`
    },
    dueTitle: zh ? '休息提醒' : 'Break reminder',
    dueAnnouncement: zh
      ? '休息提醒已出现。仅在你选择开始休息后才会进入休息。'
      : 'Break reminder shown. A break starts only when you choose to start it.',
    dueBody: (intervalSeconds: number) => {
      const breakMinutes = restReminderBreakMinutes(intervalSeconds)
      return zh
        ? <>已连续操作 Farming {formatActivityInterval(language, intervalSeconds)}。可在合适时开始 {breakMinutes} 分钟休息，也可以继续工作。</>
        : <>Farming has been active for {formatActivityInterval(language, intervalSeconds)}. Start a {breakMinutes} min break when ready, or keep working.</>
    },
    startBreak: zh ? '开始休息' : 'Start break',
    snooze: zh ? `${REST_REMINDER_SNOOZE_MINUTES} 分钟后` : `In ${REST_REMINDER_SNOOZE_MINUTES} min`,
    restingTitle: zh ? '休息一下' : 'Take a break',
    restingBody: zh ? '让眼睛和注意力暂停片刻。' : 'Pause for a moment and rest your eyes and attention.',
    restingStatus: zh ? '休息中' : 'Resting',
    blackHoleError: zh ? '黑洞显示失败' : 'Black hole unavailable',
    restStartedAnnouncement: (intervalSeconds: number) => {
      const breakMinutes = restReminderBreakMinutes(intervalSeconds)
      return zh
        ? `${breakMinutes} 分钟休息已经开始。可随时选择结束休息。`
        : `Your ${breakMinutes}-minute break has started. You can end it at any time.`
    },
    endBreak: zh ? '结束休息' : 'End break',
    settingsSaveFailed: zh ? '无法保存 Pet 设置，请重试。' : 'Could not save Pet settings. Try again.',
    runtimeSaveTitle: zh ? 'Pet 计时无法保存' : 'Pet timer cannot be saved',
    runtimeSaveBody: zh
      ? '本次提醒仍可使用，但刷新页面后计时会重新开始。'
      : 'The reminder still works, but its timer will restart after a page reload.',
    acknowledge: zh ? '知道了' : 'Got it',
    closeStartup: zh ? '关闭' : 'Close',
    closeAppearance: (appearance: PetAppearance) => {
      const appearanceName = appearance === 'black-hole'
        ? (zh ? '黑洞' : 'Black hole')
        : (zh ? '柔光' : 'Soft glow')
      return zh ? `关闭并使用${appearanceName}` : `Close and use ${appearanceName}`
    },
    closeDue: zh ? '取消本次休息' : 'Cancel this break',
    starInvite: zh ? '了解 Farming' : 'About Farming',
    starNever: zh ? '不再提示' : 'No thanks',
    starClose: zh ? '稍后再说' : 'Ask me later',
  }
}

function FarmingPetController({
  availableUpdate,
  onOpenUpdates,
  language,
  appearancePreference,
  restReminderEntryBlocked = false,
  onOpenAbout,
}: FarmingPetProps) {
  const copy = useMemo(() => petCopy(language), [language])
  const defaultAppearance = usePetDefaultAppearance(appearancePreference)
  const [intervalSeconds, setIntervalSeconds] = useState<number | null>(
    readRestReminderIntervalSeconds,
  )
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [appearance, setAppearance] = useState<PetAppearance>(() => (
    readPetAppearance(undefined, defaultAppearance)
  ))
  const [appearancePreview, setAppearancePreview] = useState<{
    appearance: PetAppearance
    restUntil: number
  } | null>(null)
  const appearancePreviewEndRef = useRef<(() => void) | null>(null)
  const setupSaveRef = useRef<Promise<boolean> | null>(null)
  const [startupInvitationDismissed, setStartupInvitationDismissed] = useState(false)
  const [restReminderSetupOption, setRestReminderSetupOption] = useState<'appearance' | null>(null)
  const [setupConfirmation, setSetupConfirmation] = useState<PetAppearance | null>(null)
  const [settingsError, setSettingsError] = useState('')
  const [persistenceNoticeDismissed, setPersistenceNoticeDismissed] = useState(false)
  const [starStatus, setStarStatus] = useState<StarPromptStatus | null>(null)
  const [starTypingQuiet, setStarTypingQuiet] = useState(false)
  const lastTypingAtRef = useRef(0)
  const mountedRef = useRef(true)
  const invitationReady = useRestReminderInvitationReady(
    settingsLoaded && intervalSeconds === null,
  )
  const {
    state: restReminder,
    pageVisible,
    persistenceFailed,
    dismiss: dismissRestReminder,
    start: startRestReminder,
    snooze: snoozeRestReminder,
  } = useRestReminderCapability(intervalSeconds, restReminderEntryBlocked)

  useEffect(() => {
    let cancelled = false
    loadRestReminderIntervalSeconds(defaultAppearance).then(nextInterval => {
      if (cancelled) return
      setIntervalSeconds(nextInterval)
      setSettingsLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [defaultAppearance])

  useEffect(() => {
    const syncSetting = (
      intervalValue: unknown,
      appearanceValue?: PetAppearance,
      clearSaveError = false,
    ) => {
      const nextInterval = normalizeRestReminderIntervalSeconds(intervalValue)
      setIntervalSeconds(nextInterval)
      setSettingsLoaded(true)
      setAppearance(appearanceValue ?? readPetAppearance(undefined, defaultAppearance))
      setRestReminderSetupOption(null)
      if (clearSaveError) setSettingsError('')
    }
    const onSetting = (event: Event) => {
      const detail = (event as CustomEvent<{
        intervalSeconds?: number | null
        appearance?: PetAppearance
      }>).detail
      syncSetting(detail?.intervalSeconds, detail?.appearance, true)
    }
    const onStorage = (event: StorageEvent) => {
      if (isPetSettingsStorageKey(event.key)) {
        syncSetting(
          readRestReminderIntervalSeconds(),
          readPetAppearance(undefined, defaultAppearance),
        )
      }
    }
    window.addEventListener(PET_SETTINGS_EVENT, onSetting)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(PET_SETTINGS_EVENT, onSetting)
      window.removeEventListener('storage', onStorage)
    }
  }, [defaultAppearance])

  useEffect(() => {
    setAppearance(readPetAppearance(undefined, defaultAppearance))
  }, [defaultAppearance])

  useEffect(() => {
    const onPreview = (event: Event) => {
      const detail = (event as CustomEvent<{
        appearance?: unknown
        onEnd?: unknown
      }>).detail
      const nextAppearance = detail?.appearance
      if (nextAppearance !== 'glass' && nextAppearance !== 'black-hole') return
      appearancePreviewEndRef.current = typeof detail?.onEnd === 'function'
        ? detail.onEnd as () => void
        : null
      const previewIntervalSeconds = readRestReminderIntervalSeconds()
        ?? REST_REMINDER_DEFAULT_INTERVAL_SECONDS
      setAppearancePreview({
        appearance: nextAppearance,
        restUntil: Date.now()
          + restReminderBreakMinutes(previewIntervalSeconds) * 60_000,
      })
    }
    window.addEventListener(PET_APPEARANCE_PREVIEW_EVENT, onPreview)
    return () => window.removeEventListener(PET_APPEARANCE_PREVIEW_EVENT, onPreview)
  }, [])

  const endAppearancePreview = useCallback(() => {
    setAppearancePreview(null)
    const onEnd = appearancePreviewEndRef.current
    appearancePreviewEndRef.current = null
    onEnd?.()
  }, [])

  useEffect(() => () => {
    const onEnd = appearancePreviewEndRef.current
    appearancePreviewEndRef.current = null
    onEnd?.()
  }, [])

  useEffect(() => {
    if (!appearancePreview) return undefined
    const timeout = window.setTimeout(
      endAppearancePreview,
      Math.max(0, appearancePreview.restUntil - Date.now()),
    )
    return () => window.clearTimeout(timeout)
  }, [appearancePreview, endAppearancePreview])

  useEffect(() => {
    mountedRef.current = true
    void fetchStarPromptStatus({ probe: false }).then((status) => {
      if (!mountedRef.current || !status) return
      setStarStatus(status)
    })
    const onEligible = () => {
      void fetchStarPromptStatus({ probe: true }).then((status) => {
        if (!mountedRef.current || !status) return
        setStarStatus(status)
      })
    }
    const onUpdated = (event: Event) => {
      const update = readStarPromptUpdate(event)
      if (!update || !mountedRef.current) return
      setStarStatus(update.status)
    }
    const markTyping = (event: Event) => {
      if (event instanceof KeyboardEvent && NON_TYPING_MODIFIER_KEYS.has(event.key)) return
      lastTypingAtRef.current = Date.now()
    }
    window.addEventListener(STAR_PROMPT_ELIGIBLE_EVENT, onEligible)
    window.addEventListener(STAR_PROMPT_UPDATED_EVENT, onUpdated)
    window.addEventListener('keydown', markTyping, true)
    window.addEventListener('input', markTyping, true)
    return () => {
      mountedRef.current = false
      window.removeEventListener(STAR_PROMPT_ELIGIBLE_EVENT, onEligible)
      window.removeEventListener(STAR_PROMPT_UPDATED_EVENT, onUpdated)
      window.removeEventListener('keydown', markTyping, true)
      window.removeEventListener('input', markTyping, true)
    }
  }, [])

  const starCandidateReady = Boolean(starStatus?.eligible && !starStatus.readOnly)
  const updateCandidate = onOpenUpdates ? availableUpdate : undefined
  useEffect(() => {
    if (!starCandidateReady && !updateCandidate) {
      setStarTypingQuiet(false)
      return undefined
    }
    let timer: number | null = null
    const evaluateQuiet = () => {
      const elapsed = Date.now() - lastTypingAtRef.current
      if (elapsed >= STAR_PROMPT_TYPING_QUIET_MS) {
        setStarTypingQuiet(true)
        return
      }
      setStarTypingQuiet(false)
      timer = window.setTimeout(evaluateQuiet, Math.max(50, STAR_PROMPT_TYPING_QUIET_MS - elapsed))
    }
    evaluateQuiet()
    return () => {
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [starCandidateReady, updateCandidate])

  useEffect(() => {
    if (!setupConfirmation) return undefined
    const timeout = window.setTimeout(() => setSetupConfirmation(null), 3000)
    return () => window.clearTimeout(timeout)
  }, [setupConfirmation])

  const tryRestReminder = useCallback(async () => {
    setRestReminderSetupOption('appearance')
    const save = persistRestReminderIntervalSeconds(
      REST_REMINDER_DEFAULT_INTERVAL_SECONDS,
      defaultAppearance,
    )
    setupSaveRef.current = save
    const saved = await save
    if (setupSaveRef.current === save) setupSaveRef.current = null
    if (saved) {
      setSettingsError('')
      setRestReminderSetupOption('appearance')
    } else {
      setRestReminderSetupOption(null)
      setSettingsError(copy.settingsSaveFailed)
    }
  }, [copy.settingsSaveFailed, defaultAppearance])
  const disableRestReminder = useCallback(async () => {
    if (await persistRestReminderIntervalSeconds(0, defaultAppearance)) {
      setSettingsError('')
    } else {
      setSettingsError(copy.settingsSaveFailed)
    }
  }, [copy.settingsSaveFailed, defaultAppearance])
  const chooseAppearance = useCallback(async (nextAppearance: PetAppearance) => {
    setAppearance(nextAppearance)
    if (setupSaveRef.current && !await setupSaveRef.current) return
    if (!savePetAppearance(nextAppearance)) {
      setSettingsError(copy.settingsSaveFailed)
      return
    }
    setSettingsError('')
    setRestReminderSetupOption(null)
    setSetupConfirmation(nextAppearance)
  }, [copy.settingsSaveFailed])

  // The invitation only opens About, exactly like clicking the Farming Code mark;
  // the daisy and the bee there do the rest.
  const handleOpenAbout = useCallback(() => {
    setStarStatus(prev => (prev ? { ...prev, eligible: false } : prev))
    onOpenAbout?.()
    void acceptStarInvitation()
  }, [onOpenAbout])

  const handleDeferStar = useCallback(() => {
    setStarStatus(prev => (prev ? { ...prev, eligible: false } : prev))
    void deferStarPrompt()
  }, [])

  const handleDismissStarForever = useCallback(() => {
    setStarStatus(prev => (prev ? { ...prev, eligible: false, outcome: 'dismissed_forever' } : prev))
    void dismissStarPromptForever()
  }, [])

  const restIntent = useMemo<PetIntent | null>(() => {
    if (!settingsLoaded) return null
    if (restReminderEntryBlocked && restReminder?.phase !== 'resting') return null
    if (restReminder?.phase === 'resting' && restReminder.restUntil !== null) {
      return {
        kind: 'capability',
        capability: 'rest-reminder',
        phase: 'resting',
        restUntil: restReminder.restUntil,
      }
    }
    const restNotification = resolvePetNotificationIntent(
      intervalSeconds,
      restReminderSetupOption,
      false,
    )
    const restNotificationActive = Boolean(
      restNotification
      && (restNotification.notification !== 'rest-reminder-setup'
        || restNotification.option !== 'invitation'
        || (invitationReady && !startupInvitationDismissed)),
    )
    if (restNotificationActive && restNotification) return restNotification
    if (restReminder?.phase === 'due') {
      return {
        kind: 'capability',
        capability: 'rest-reminder',
        phase: 'due',
      }
    }
    return null
  }, [
    intervalSeconds,
    invitationReady,
    restReminder,
    restReminderEntryBlocked,
    restReminderSetupOption,
    settingsLoaded,
    startupInvitationDismissed,
  ])
  const canNotify = settingsLoaded && !restReminderEntryBlocked && !restIntent
    && !appearancePreview && !setupConfirmation && starTypingQuiet
  const update = useUpdateReminder(canNotify && pageVisible ? updateCandidate : undefined)
  const intent: PetIntent | null = restIntent ?? (
    update.visible && updateCandidate ? { kind: 'notification', notification: 'farming-update', version: updateCandidate }
      : canNotify && starCandidateReady ? { kind: 'notification', notification: 'github-star' } : null
  )

  if (appearancePreview) {
    if (appearancePreview.appearance === 'black-hole') {
      return (
        <BlackHolePetRestScene
          statusLabel={copy.restingStatus}
          errorLabel={copy.blackHoleError}
          endLabel={copy.endBreak}
          restUntil={appearancePreview.restUntil}
          active={pageVisible}
          onEnd={endAppearancePreview}
        />
      )
    }
    return (
      <GlassPetRestScene
        title={copy.restingTitle}
        body={copy.restingBody}
        endLabel={copy.endBreak}
        restUntil={appearancePreview.restUntil}
        active={pageVisible}
        onEnd={endAppearancePreview}
      />
    )
  }

  if (setupConfirmation) {
    return (
      <section
        className="code-pet-bubble code-pet-setup-success"
        data-pet-ui
        data-testid="pet-setup-success"
        role="status"
      >
        <span className="code-pet-setup-success-icon" aria-hidden="true">
          <CheckGlyph />
        </span>
        <strong>{copy.appearanceSaved(setupConfirmation)}</strong>
      </section>
    )
  }

  if (!intent) {
    if (!persistenceFailed || persistenceNoticeDismissed) return null
    return (
      <PetBubble
        title={copy.runtimeSaveTitle}
        body={copy.runtimeSaveBody}
        closeLabel={copy.acknowledge}
        testId="pet-runtime-save-warning"
        onClose={() => setPersistenceNoticeDismissed(true)}
        actions={[
          { label: copy.acknowledge, onClick: () => setPersistenceNoticeDismissed(true) },
        ]}
      />
    )
  }

  if (
    intent.kind === 'capability'
    && intent.capability === 'rest-reminder'
    && intent.phase === 'resting'
  ) {
    if (appearance === 'black-hole') {
      return (
        <>
          <span className="code-visually-hidden" role="status" aria-live="polite">
            {copy.restStartedAnnouncement(
              restReminder?.intervalSeconds ?? REST_REMINDER_DEFAULT_INTERVAL_SECONDS,
            )}
          </span>
          <BlackHolePetRestScene
            statusLabel={copy.restingStatus}
            errorLabel={copy.blackHoleError}
            endLabel={copy.endBreak}
            restUntil={intent.restUntil}
            active={pageVisible}
            onEnd={dismissRestReminder}
          />
        </>
      )
    }
    return (
      <GlassPetRestScene
        title={copy.restingTitle}
        body={copy.restingBody}
        endLabel={copy.endBreak}
        restUntil={intent.restUntil}
        active={pageVisible}
        onEnd={dismissRestReminder}
      />
    )
  }

  if (
    intent.kind === 'capability'
    && intent.capability === 'rest-reminder'
    && intent.phase === 'due'
  ) {
    return (
      <PetBubble
        title={copy.dueTitle}
        body={copy.dueBody(
          restReminder?.intervalSeconds ?? REST_REMINDER_DEFAULT_INTERVAL_SECONDS,
        )}
        closeLabel={copy.closeDue}
        testId="pet-rest-reminder"
        announcement={copy.dueAnnouncement}
        error={settingsError || undefined}
        onClose={dismissRestReminder}
        actions={[
          { label: copy.startBreak, primary: true, onClick: startRestReminder },
          ...(!restReminder?.snoozeUsed
            ? [{ label: copy.snooze, onClick: snoozeRestReminder }]
            : []),
        ]}
      />
    )
  }

  if (
    intent.kind === 'notification'
    && intent.notification === 'rest-reminder-setup'
    && intent.option === 'appearance'
  ) {
    return (
      <PetBubble
        title={copy.appearanceTitle}
        body={copy.appearanceBody}
        closeLabel={copy.closeAppearance(appearance)}
        testId="pet-appearance-choice"
        error={settingsError || undefined}
        onClose={() => chooseAppearance(appearance)}
        actions={[]}
      >
        <div className="code-pet-appearance-options" role="group" aria-label={copy.appearanceTitle}>
          {(['glass', 'black-hole'] as const).map(option => (
            <div className="code-pet-appearance-option" key={option}>
              <button
                type="button"
                className={`code-pet-appearance-select${appearance === option ? ' selected' : ''}`}
                aria-pressed={appearance === option}
                onClick={() => chooseAppearance(option)}
              >
                <span className={`code-pet-appearance-icon ${option}`} aria-hidden="true" />
                <span>
                  <strong>{option === 'glass' ? copy.softGlow : copy.blackHole}</strong>
                  <small>{option === 'glass' ? copy.softGlowHint : copy.blackHoleHint}</small>
                </span>
                {defaultAppearance === option && <em>{copy.defaultAppearance}</em>}
              </button>
              <button
                type="button"
                className="code-pet-appearance-preview"
                aria-label={copy.previewAppearance(option)}
                title={copy.previewAppearance(option)}
                onClick={() => requestPetAppearancePreview(option)}
              >
                <PlayGlyph />
              </button>
            </div>
          ))}
        </div>
      </PetBubble>
    )
  }

  if (intent.kind === 'notification' && intent.notification === 'farming-update') {
    const zh = language === 'zh'
    const label = zh ? `发现新版本 v${intent.version}` : `Update available · v${intent.version}`
    return (
      <section className="code-pet-bubble code-pet-about-invite" data-pet-ui
        data-testid="pet-update-invitation" role="dialog" aria-modal="false" aria-label={label}>
        <button type="button" className="code-pet-close"
          aria-label={zh ? '24 小时内不再提醒' : 'Remind me in 24 hours'}
          onClick={() => update.dismiss(false)}>×</button>
        <button type="button" className="code-pet-about-invite-link"
          onClick={event => {
            update.dismiss(true)
            onOpenUpdates?.(event)
          }}>
          {label}
          <span className="code-pet-update-action">{zh ? '查看更新' : 'View update'} →</span>
        </button>
      </section>
    )
  }

  if (
    intent.kind === 'notification'
    && intent.notification === 'github-star'
  ) {
    return (
      <section
        className="code-pet-bubble code-pet-about-invite"
        data-pet-ui
        data-testid="pet-star-invitation"
        role="dialog"
        aria-modal="false"
        aria-label={copy.starInvite}
      >
        <button
          type="button"
          className="code-pet-close"
          aria-label={copy.starClose}
          onClick={handleDeferStar}
        >×</button>
        <button
          type="button"
          className="code-pet-about-invite-link"
          data-testid="pet-star-open-about"
          onClick={handleOpenAbout}
        >
          {copy.starInvite}
        </button>
        {starStatus?.canDecline ? (
          <button
            type="button"
            className="code-pet-about-invite-dismiss"
            data-testid="pet-star-dismiss"
            onClick={handleDismissStarForever}
          >
            {copy.starNever}
          </button>
        ) : null}
      </section>
    )
  }

  return (
    <PetBubble
      title={copy.startupTitle}
      body={copy.startupBody}
      closeLabel={copy.closeStartup}
      testId="pet-rest-invitation"
      error={settingsError || undefined}
      onClose={() => setStartupInvitationDismissed(true)}
      actions={[
        { label: copy.tryReminder, primary: true, onClick: tryRestReminder },
        { label: copy.disable, onClick: disableRestReminder },
      ]}
    />
  )
}
