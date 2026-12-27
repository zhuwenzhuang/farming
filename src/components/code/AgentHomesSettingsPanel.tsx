import { createPortal } from 'react-dom'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CheckGlyph, ChevronLeftGlyph, CloseGlyph, ColorModeGlyph, PlayGlyph } from '@/components/IconGlyphs'
import { CodeSelect } from '@/components/CodeSelect'
import { appNavigationPath, appPath } from '@/lib/base-path'
import {
  PET_SETTINGS_EVENT,
  REST_REMINDER_CUSTOM_MINUTES_MAX,
  REST_REMINDER_CUSTOM_MINUTES_MIN,
  REST_REMINDER_SLIDER_MAX_POSITION,
  REST_REMINDER_TEST_INTERVAL_SECONDS,
  isPetSettingsStorageKey,
  loadRestReminderIntervalSeconds,
  markRestReminderInvitationReady,
  normalizeRestReminderIntervalSeconds,
  persistRestReminderIntervalSeconds,
  readPetAppearance,
  readRestReminderIntervalSeconds,
  savePetAppearance,
  restReminderSliderIntervalSeconds,
  restReminderSliderPosition,
  type PetAppearance,
} from '@/lib/pet/rest-reminder'
import {
  normalizeComposerFollowUpBehavior,
  normalizeStickyTurnPromptEnabled,
  type ComposerFollowUpBehavior,
  type UiPreferences,
} from '@/lib/ui-preferences'
import { MAX_CONTENT_FONT_SIZE, MIN_CONTENT_FONT_SIZE } from '@/lib/content-font-size'
import {
  AGENT_COMPLETION_NOTIFICATIONS_EVENT,
  AGENT_COMPLETION_NOTIFICATIONS_STORAGE_KEY,
  agentNotificationPermission,
  readAgentCompletionNotificationsEnabled,
  saveAgentCompletionNotificationsEnabled,
  type AgentNotificationPermission,
} from '@/lib/agent-completion-notifications'
import { usePetDefaultAppearance } from './pet/usePetDefaultAppearance'
import type { GlobalSettings } from './types'
import { APPEARANCE_THEMES, type ResolvedAppearance } from '../../../shared/appearance-themes'
import type { TelemetryStatusSnapshot } from '../../../shared/telemetry'
import { fetchTelemetryStatus } from '@/lib/telemetry-client'

function appearanceSwatchStyle(appearance: 'system' | ResolvedAppearance): CSSProperties {
  const background = appearance === 'system'
    ? `linear-gradient(135deg, ${APPEARANCE_THEMES.light.metadata.themeColor} 0 48%, ${APPEARANCE_THEMES.dark.metadata.themeColor} 52% 100%)`
    : APPEARANCE_THEMES[appearance].metadata.themeColor
  return { background }
}

type UpdateStatus = {
  method?: string
  runtime?: { platform?: string; arch?: string }
  current?: { releaseVersion?: string; packageVersion?: string; type?: string }
  latest?: {
    version?: string
    assetName?: string
    blockedReason?: string
    source?: string
  }
  selected?: {
    version?: string
    assetName?: string
    blockedReason?: string
  }
  versions?: Array<{
    version?: string
    assetName?: string
    assetSize?: number
    blockedReason?: string
    installable?: boolean
    available?: boolean
  }>
  available?: boolean
  installable?: boolean
  state?: {
    phase?: string
    error?: string
    version?: string
    previousVersion?: string
    receivedBytes?: number
    totalBytes?: number
    startedAt?: string
    preparedAt?: string
    completedAt?: string
  }
  checkedAt?: string
}

interface AgentHomesSettingsPanelProps {
  open: boolean
  onUpdateAvailable?: (version: string) => void
  revealUpdates?: boolean
  activeAgentId?: string | null
  language: UiPreferences['language']
  uiPreferences: UiPreferences
  onClose: () => void
  onPreviewPetAppearance: (appearance: PetAppearance) => void
  onSyncUiPreferences: (preferences: Partial<UiPreferences>) => void
  onUpdateUiPreferences: (preferences: Partial<UiPreferences>) => void
}

const SEARCH_TIMEOUT_OPTIONS_SECONDS = [3, 5, 10, 15, 30, 60, 180]

function nearestSearchTimeoutSeconds(timeoutMs: number) {
  const seconds = timeoutMs / 1000
  return SEARCH_TIMEOUT_OPTIONS_SECONDS.reduce((closest, option) => (
    Math.abs(option - seconds) < Math.abs(closest - seconds) ? option : closest
  ))
}

function updateDownloadPercent(state: UpdateStatus['state']) {
  const receivedBytes = Number(state?.receivedBytes)
  const totalBytes = Number(state?.totalBytes)
  if (!Number.isFinite(receivedBytes) || !Number.isFinite(totalBytes) || totalBytes <= 0) return null
  return Math.max(0, Math.min(100, Math.floor((receivedBytes / totalBytes) * 100)))
}

function updateElapsedSeconds(state: UpdateStatus['state'], now = Date.now()) {
  const startedAt = Date.parse(String(state?.startedAt || ''))
  const completedAt = state?.completedAt
    ? Date.parse(state.completedAt)
    : (state?.preparedAt ? Date.parse(state.preparedAt) : now)
  if (!Number.isFinite(startedAt) || !Number.isFinite(completedAt) || completedAt < startedAt) return null
  return Math.floor((completedAt - startedAt) / 1000)
}

function panelCopy(language: UiPreferences['language']) {
  const zh = language === 'zh'
  return {
    title: zh ? '设置' : 'Settings',
    subtitle: zh ? '管理 Farming 的本地元数据。' : 'Manage local Farming metadata.',
    close: zh ? '关闭' : 'Close',
    back: zh ? '返回导航' : 'Back to navigation',
    general: zh ? '通用' : 'General',
    appearance: zh ? '外观' : 'Appearance',
    system: zh ? '跟随系统' : 'System',
    light: zh ? '浅色' : 'Light',
    dark: zh ? '深色' : 'Dark',
    paper: zh ? '纸张' : 'Paper',
    interface: zh ? '界面' : 'Interface',
    interfaceSkin: zh ? '界面皮肤' : 'Interface skin',
    contentTextSize: zh ? '正文字号' : 'Content text size',
    stickyTurnPrompt: zh ? '轮次吸顶' : 'Sticky turn prompt',
    stickyTurnPromptHint: zh
      ? '发送消息时将新轮次推至视口顶部，并在滚动时吸顶显示当前轮次的用户消息摘要。'
      : 'Push new turns to the top of the viewport on send and pin a compact prompt summary while scrolling.',
    farmingCode: 'Farming Code',
    farmingCrt: 'Farming CRT',
    farmingPet: 'Farming Pet',
    petAppearance: zh ? '提醒样式' : 'Reminder style',
    softGlow: zh ? '柔光' : 'Soft glow',
    blackHole: zh ? '黑洞' : 'Black hole',
    previewAppearance: (appearance: PetAppearance) => {
      const appearanceName = appearance === 'black-hole'
        ? (zh ? '黑洞' : 'black hole')
        : (zh ? '柔光' : 'soft glow')
      return zh ? `预览${appearanceName}效果` : `Preview ${appearanceName}`
    },
    breakReminder: zh ? '休息提醒' : 'Break reminder',
    breakReminderValue: (seconds: number | null) => {
      if (seconds === null) return zh ? '待定' : 'Pending'
      if (seconds <= 0) return zh ? '关闭' : 'Off'
      if (seconds === REST_REMINDER_TEST_INTERVAL_SECONDS) {
        return zh ? '5 秒（仅用于观察效果）' : '5 sec (preview only)'
      }
      const minutes = seconds / 60
      if (minutes % 60 === 0) {
        const hours = minutes / 60
        return zh ? `每 ${hours} 小时` : `Every ${hours} hr`
      }
      return zh ? `每 ${minutes} 分钟` : `Every ${minutes} min`
    },
    customBreakReminderMinutes: zh ? '自定义提醒间隔（分钟）' : 'Custom reminder interval in minutes',
    language: zh ? '语言' : 'Language',
    english: 'English',
    chinese: '中文',
    search: zh ? '搜索' : 'Search',
    agent: 'Agent',
    agentCompletionNotifications: zh ? '允许消息通知' : 'Allow message notifications',
    agentCompletionNotificationsHint: zh
      ? 'Farming 在后台时，Agent 完成或请求提醒时发送系统通知。'
      : 'Notify when an Agent finishes or requests attention while Farming is in the background.',
    agentCompletionNotificationsRequest: zh
      ? '开启后将申请浏览器通知权限。'
      : 'Enable to request browser notification permission.',
    agentCompletionNotificationsBlocked: zh
      ? '浏览器已阻止通知。请在站点或浏览器设置中允许后重新检查。'
      : 'Blocked by the browser. Allow notifications in site or browser settings, then check again.',
    agentCompletionNotificationsRecheck: zh ? '重新检查' : 'Check again',
    agentCompletionNotificationsPending: zh ? '请在浏览器提示中允许通知…' : 'Allow notifications in the browser prompt…',
    agentCompletionNotificationsDismissed: zh
      ? '未获得通知权限。请重试，或在浏览器设置中允许通知。'
      : 'Permission was not granted. Try again, or allow notifications in browser settings.',
    agentCompletionNotificationsFailed: zh
      ? '未能开启通知，请检查权限后重试。'
      : 'Could not enable notifications. Check browser permission and try again.',
    agentCompletionNotificationsTest: zh ? '发送测试通知' : 'Send test notification',
    agentCompletionNotificationsTestSent: zh
      ? '已发送测试通知。若未看到，请检查系统通知权限与勿扰／专注模式。'
      : 'Test notification sent. If unseen, check system notification permissions and Focus / Do Not Disturb.',
    agentCompletionNotificationsTestFailed: zh
      ? '测试通知发送失败，请检查浏览器与系统通知权限。'
      : 'The test notification failed. Check browser and system notification permissions.',
    agentCompletionNotificationsTestBody: zh ? 'Farming 消息通知测试。' : 'Farming message notification test.',
    agentCompletionNotificationsUnsupported: zh
      ? '需要支持通知的浏览器和 HTTPS 地址。'
      : 'Requires a supported browser and HTTPS.',
    followUpBehavior: zh ? '后续消息行为' : 'Follow-up behavior',
    queue: 'Queue',
    steer: 'Steer',
    dangerousSkipLabel: zh ? '默认跳过所有 agent 权限检查' : 'Skip all agent permission checks by default',
    dangerousSkipHint: zh
      ? '开启后，新启动的 Codex、Claude、OpenCode、Qoder、Qwen、Aider、GitHub Copilot CLI、Amazon Q 等会使用各自的危险跳过权限 flag。只在可信沙箱中使用。'
      : 'When enabled, new Codex, Claude, OpenCode, Qoder, Qwen, Aider, GitHub Copilot CLI, Amazon Q, and similar agents launch with their provider-specific dangerous skip flags. Use only in trusted sandboxes.',
    sharePage: zh ? '分享' : 'Sharing',
    readOnlyShareDuration: zh ? '只读链接有效期' : 'Read-only link validity',
    readOnlyShareDurationHint: zh ? '新链接有效期 1 小时～7 天；二维码为 5 分钟。' : 'New links: 1h–7d. QR codes: 5 min.',
    readOnlyShareDurationValue: (hours: number) => hours % 24 === 0
      ? (zh ? `${hours / 24} 天` : `${hours / 24} day${hours === 24 ? '' : 's'}`)
      : (zh ? `${hours} 小时` : `${hours} h`),
    searchTimeout: zh ? '搜索超时' : 'Search timeout',
    searchTimeoutValue: (seconds: number) => zh
      ? (seconds >= 60 ? `${seconds / 60} 分钟` : `${seconds} 秒`)
      : (seconds >= 60 ? `${seconds / 60} min` : `${seconds} sec`),
    privacy: zh ? '隐私' : 'Privacy',
    telemetryTitle: zh ? '匿名使用统计' : 'Anonymous usage telemetry',
    telemetryStatement: zh
      ? 'Farming 重视用户隐私，仅收集匿名使用计数，绝不收集代码、提示词、路径或个人信息。'
      : 'Farming cares about user privacy. Collects anonymous counts only—never code, prompts, paths, or personal info.',
    telemetryStatusEnvOverride: zh
      ? '已由环境变量禁用（DO_NOT_TRACK / FARMING_TELEMETRY_DISABLED）'
      : 'Disabled by environment (DO_NOT_TRACK / FARMING_TELEMETRY_DISABLED)',
    telemetryStatusNoBuildKey: zh
      ? '源码或私有构建默认关闭'
      : 'Inactive in source or private builds',
    updates: zh ? '更新' : 'Updates',
    refreshUpdates: zh ? '刷新' : 'Refresh',
    updateAction: zh ? '准备更新' : 'Prepare update',
    updateToVersion: (version: string) => zh ? `准备 ${version}` : `Prepare ${version}`,
    updating: zh ? '准备中…' : 'Preparing…',
    restartToUpdate: zh ? '重启并应用' : 'Restart to update',
    checkingUpdates: zh ? '正在检查更新…' : 'Checking for updates…',
    currentVersion: zh ? '当前版本' : 'Current',
    latestVersion: zh ? '最新版本' : 'Latest',
    targetVersion: zh ? '升级版本' : 'Target',
    updateMethodLabel: (method: string) => ({
      npm: 'npm',
      'app-bundle': zh ? '兼容包' : 'App bundle',
      'source-deploy': zh ? '源码部署' : 'Source deployment',
      source: zh ? '源码检出' : 'Source checkout',
      'standalone-cli': zh ? '单文件 CLI' : 'Standalone CLI',
    }[method] || method || '-'),
    upToDate: zh ? '已是最新版本' : 'Up to date',
    updateAvailable: zh ? '有新版本可用' : 'Update available',
    updateNotInstallable: zh ? '当前更新不可安装' : 'Update is not installable',
    updateDownloading: (percent: number | null) => percent === null
      ? (zh ? '正在下载更新包…' : 'Downloading update package…')
      : (zh ? `正在下载更新包 ${percent}%` : `Downloading update package ${percent}%`),
    updateExtracting: zh ? '正在解压更新包…' : 'Extracting update package…',
    updateInstalling: zh ? '正在准备更新…' : 'Preparing update…',
    updateReady: zh ? '更新已准备好，重启后应用。' : 'Update ready. Restart to apply it.',
    updateRestarting: zh ? '新版本已安装，正在重启 Farming。' : 'The new version is installed. Restarting Farming.',
    updateRollingBack: zh ? '正在回退到旧版本…' : 'Rolling back to the previous version…',
    updateSucceeded: zh ? '更新成功。' : 'Update completed.',
    updateRolledBack: zh ? '新版本启动失败，已回退到旧版本。' : 'The new version failed to start and Farming rolled back.',
    updateElapsed: (seconds: number) => {
      const minutes = Math.floor(seconds / 60)
      const remainingSeconds = seconds % 60
      if (zh) return `已用时 ${minutes > 0 ? `${minutes} 分 ` : ''}${remainingSeconds} 秒`
      return `Elapsed ${minutes > 0 ? `${minutes}m ` : ''}${remainingSeconds}s`
    },
    loading: zh ? '加载中…' : 'Loading…',
    saving: zh ? '保存中…' : 'Saving…',
    saved: zh ? '已保存' : 'Saved',
    loadFailed: zh ? '加载设置失败' : 'Failed to load settings',
    saveFailed: zh ? '保存失败' : 'Failed to save',
    changesRestored: zh ? '未保存，已恢复原设置' : 'Not saved. Previous setting restored.',
    changesUnconfirmed: zh ? '保存尚未确认，连接恢复后请再核对' : 'Save not confirmed. Check again when connected.',
  }
}

export function AgentHomesSettingsPanel({
  open,
  onUpdateAvailable,
  revealUpdates,
  activeAgentId = null,
  language,
  uiPreferences,
  onClose,
  onPreviewPetAppearance,
  onSyncUiPreferences,
  onUpdateUiPreferences,
}: AgentHomesSettingsPanelProps) {
  const copy = useMemo(() => panelCopy(language), [language])
  const defaultPetAppearance = usePetDefaultAppearance(uiPreferences.appearance)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const backButtonRef = useRef<HTMLButtonElement | null>(null)
  const initialFocusRef = useRef<HTMLElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    initialFocusRef.current = backButtonRef.current?.getClientRects().length
      ? backButtonRef.current
      : closeButtonRef.current
  }, [open])
  const dialogRef = useModalFocusScope<HTMLElement>({
    open,
    initialFocusRef,
    returnFocusRef,
    onEscape: onClose,
    dismissOnPointerOutside: true,
  })
  const searchTimeoutSaveTimerRef = useRef<number | null>(null)
  const searchTimeoutSaveRevisionRef = useRef(0)
  const searchTimeoutSaveTailRef = useRef<Promise<void>>(Promise.resolve())
  const restReminderSaveRequestRef = useRef(0)
  const upgradeTargetVersionRef = useRef('')
  const panelScopeRef = useRef({ open, generation: 0 })
  const settingsLoadRequestRef = useRef(0)
  const toggleId = useId()
  const [dangerouslySkipPermissions, setDangerouslySkipPermissions] = useState(false)
  const [composerFollowUpBehavior, setComposerFollowUpBehavior] = useState<ComposerFollowUpBehavior | null>(null)
  const [shareHours, setShareHours] = useState(24)
  const [shareHoursDraft, setShareHoursDraft] = useState<number | null>(null)
  const [shareHoursSaving, setShareHoursSaving] = useState(false)
  const shareHoursSaveRef = useRef(false)
  const [searchTimeoutSeconds, setSearchTimeoutSeconds] = useState(15)
  const confirmedSearchTimeoutRef = useRef(15)
  const [searchTimeoutDraftSeconds, setSearchTimeoutDraftSeconds] = useState<number | null>(null)
  const [contentFontSizeDraft, setContentFontSizeDraft] = useState<number | null>(null)
  const [completionNotificationsEnabled, setCompletionNotificationsEnabled] = useState(false)
  const [completionNotificationPermission, setCompletionNotificationPermission] = useState<AgentNotificationPermission>(
    agentNotificationPermission,
  )
  const [completionNotificationPending, setCompletionNotificationPending] = useState(false)
  const [completionNotificationFeedback, setCompletionNotificationFeedback] = useState<'dismissed' | 'failed' | 'test-sent' | 'test-failed' | null>(null)
  const completionNotificationRequestRef = useRef(false)
  const testNotificationRef = useRef<Notification | null>(null)
  const [restReminderIntervalSeconds, setRestReminderIntervalSecondsState] = useState<number | null>(
    readRestReminderIntervalSeconds,
  )
  const [restReminderSliderDraftPosition, setRestReminderSliderDraftPosition] = useState<number | null>(null)
  const [petAppearance, setPetAppearanceState] = useState<PetAppearance>(() => (
    readPetAppearance(undefined, defaultPetAppearance)
  ))
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const updateCardRef = useRef<HTMLDivElement>(null)
  const lastUpdateCheck = useRef(0)
  const updateRequest = useRef<AbortController | null>(null)
  const [selectedUpdateAsset, setSelectedUpdateAsset] = useState('')
  const [updateChecking, setUpdateChecking] = useState(false)
  const [updateError, setUpdateError] = useState('')
  const [telemetryStatus, setTelemetryStatus] = useState<TelemetryStatusSnapshot | null>(null)
  const [telemetrySaving, setTelemetrySaving] = useState(false)
  const [telemetryError, setTelemetryError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const initialSettingsLoading = loading && composerFollowUpBehavior === null
  if (panelScopeRef.current.open !== open) {
    panelScopeRef.current = {
      open,
      generation: panelScopeRef.current.generation + 1,
    }
  }

  const loadSettings = useCallback(() => {
    if (!panelScopeRef.current.open) return
    const generation = panelScopeRef.current.generation
    const requestId = settingsLoadRequestRef.current + 1
    settingsLoadRequestRef.current = requestId
    setLoading(true)
    setError('')
    fetch(appPath('/api/settings'))
      .then(async settingsResponse => {
        if (!settingsResponse.ok) throw new Error(copy.loadFailed)
        const data = await settingsResponse.json() as { settings?: GlobalSettings }
        if (
          settingsLoadRequestRef.current !== requestId
          || panelScopeRef.current.generation !== generation
          || !panelScopeRef.current.open
        ) return
        setDangerouslySkipPermissions(data.settings?.dangerouslySkipAgentPermissionsByDefault === true)
        const nextFollowUpBehavior = normalizeComposerFollowUpBehavior(
          data.settings?.composerFollowUpBehavior,
        )
        const nextStickyTurnPromptEnabled = normalizeStickyTurnPromptEnabled(
          data.settings?.stickyTurnPromptEnabled,
        )
        setComposerFollowUpBehavior(nextFollowUpBehavior)
        onSyncUiPreferences({
          composerFollowUpBehavior: nextFollowUpBehavior,
          stickyTurnPromptEnabled: nextStickyTurnPromptEnabled,
        })
        setShareHours(Number(data.settings?.readOnlyShareHours ?? 24))
        confirmedSearchTimeoutRef.current = nearestSearchTimeoutSeconds(Number(data.settings?.searchTimeoutMs ?? 15000))
        setSearchTimeoutSeconds(confirmedSearchTimeoutRef.current)
      })
      .catch(() => {
        if (
          settingsLoadRequestRef.current === requestId
          && panelScopeRef.current.generation === generation
          && panelScopeRef.current.open
        ) setError(copy.loadFailed)
      })
      .finally(() => {
        if (
          settingsLoadRequestRef.current === requestId
          && panelScopeRef.current.generation === generation
          && panelScopeRef.current.open
        ) setLoading(false)
      })
  }, [copy.loadFailed, onSyncUiPreferences])

  // Unmount-only teardown; `panelScopeRef.current.open` is already kept in sync
  // during render above.
  useEffect(() => () => {
    panelScopeRef.current = {
      open: false,
      generation: panelScopeRef.current.generation + 1,
    }
    settingsLoadRequestRef.current += 1
    if (searchTimeoutSaveTimerRef.current !== null) window.clearTimeout(searchTimeoutSaveTimerRef.current)
  }, [])

  useEffect(() => {
    if (!open) return
    setSaving(false)
    const permission = agentNotificationPermission()
    setCompletionNotificationPermission(permission)
    setCompletionNotificationsEnabled(
      permission === 'granted' && readAgentCompletionNotificationsEnabled(),
    )
    const reminderRevision = restReminderSaveRequestRef.current
    const generation = panelScopeRef.current.generation
    loadRestReminderIntervalSeconds(defaultPetAppearance).then(value => {
      if (restReminderSaveRequestRef.current === reminderRevision
        && panelScopeRef.current.generation === generation && panelScopeRef.current.open) {
        setRestReminderIntervalSecondsState(value)
      }
    })
    setTelemetryError('')
    void fetchTelemetryStatus().then(status => {
      if (panelScopeRef.current.generation === generation && panelScopeRef.current.open) {
        setTelemetryStatus(status)
      }
    })
    loadSettings()
  }, [defaultPetAppearance, loadSettings, open])

  const refreshCompletionNotificationPermission = useCallback(() => {
    const permission = agentNotificationPermission()
    setCompletionNotificationPermission(permission)
    setCompletionNotificationsEnabled(permission === 'granted' && readAgentCompletionNotificationsEnabled())
  }, [])

  useEffect(() => {
    if (!open) return
    let disposed = false
    let permissionStatus: PermissionStatus | undefined
    const refresh = () => refreshCompletionNotificationPermission()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    // Some notification-capable browsers do not implement this Permissions query.
    void navigator.permissions?.query({ name: 'notifications' }).then(status => {
      if (disposed) return
      permissionStatus = status
      status.addEventListener('change', refresh)
      refresh()
    }).catch(() => {})
    setCompletionNotificationFeedback(null)
    return () => {
      disposed = true
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
      permissionStatus?.removeEventListener('change', refresh)
      testNotificationRef.current?.close()
      testNotificationRef.current = null
    }
  }, [open, refreshCompletionNotificationPermission])

  useEffect(() => {
    setPetAppearanceState(readPetAppearance(undefined, defaultPetAppearance))
  }, [defaultPetAppearance, open])

  useEffect(() => {
    if (!open || composerFollowUpBehavior === null) return
    setComposerFollowUpBehavior(uiPreferences.composerFollowUpBehavior)
  }, [composerFollowUpBehavior, open, uiPreferences.composerFollowUpBehavior])

  useEffect(() => {
    const onSetting = (event: Event) => {
      const detail = (event as CustomEvent<{
        intervalSeconds?: number | null
        appearance?: PetAppearance
      }>).detail
      setRestReminderIntervalSecondsState(normalizeRestReminderIntervalSeconds(
        detail?.intervalSeconds,
      ))
      setPetAppearanceState(
        detail?.appearance ?? readPetAppearance(undefined, defaultPetAppearance),
      )
    }
    const onStorage = (event: StorageEvent) => {
      if (isPetSettingsStorageKey(event.key)) {
        setRestReminderIntervalSecondsState(readRestReminderIntervalSeconds())
        setPetAppearanceState(readPetAppearance(undefined, defaultPetAppearance))
      }
      if (event.key === AGENT_COMPLETION_NOTIFICATIONS_STORAGE_KEY) {
        const permission = agentNotificationPermission()
        setCompletionNotificationPermission(permission)
        setCompletionNotificationsEnabled(
          permission === 'granted' && readAgentCompletionNotificationsEnabled(),
        )
      }
    }
    const onCompletionNotificationSetting = () => {
      const permission = agentNotificationPermission()
      setCompletionNotificationPermission(permission)
      setCompletionNotificationsEnabled(
        permission === 'granted' && readAgentCompletionNotificationsEnabled(),
      )
    }
    window.addEventListener(PET_SETTINGS_EVENT, onSetting)
    window.addEventListener(AGENT_COMPLETION_NOTIFICATIONS_EVENT, onCompletionNotificationSetting)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(PET_SETTINGS_EVENT, onSetting)
      window.removeEventListener(AGENT_COMPLETION_NOTIFICATIONS_EVENT, onCompletionNotificationSetting)
      window.removeEventListener('storage', onStorage)
    }
  }, [defaultPetAppearance])

  const toggleCompletionNotifications = useCallback(async () => {
    if (completionNotificationRequestRef.current) return
    setCompletionNotificationFeedback(null)
    if (completionNotificationsEnabled) {
      if (saveAgentCompletionNotificationsEnabled(false)) setCompletionNotificationsEnabled(false)
      return
    }

    let permission = agentNotificationPermission()
    if (permission === 'default') {
      const generation = panelScopeRef.current.generation
      completionNotificationRequestRef.current = true
      setCompletionNotificationPending(true)
      let timeout: number | undefined
      try {
        // Keep the request in the click's user activation, before any await.
        permission = await Promise.race([
          window.Notification.requestPermission(),
          new Promise<AgentNotificationPermission>(resolve => {
            timeout = window.setTimeout(() => resolve(agentNotificationPermission()), 30_000)
          }),
        ])
      } catch {
        permission = agentNotificationPermission()
        if (panelScopeRef.current.open && panelScopeRef.current.generation === generation) {
          setCompletionNotificationFeedback('failed')
        }
      } finally {
        window.clearTimeout(timeout)
        completionNotificationRequestRef.current = false
        setCompletionNotificationPending(false)
      }
      if (!panelScopeRef.current.open || panelScopeRef.current.generation !== generation) return
    }
    setCompletionNotificationPermission(permission)
    if (permission !== 'granted') {
      saveAgentCompletionNotificationsEnabled(false)
      setCompletionNotificationsEnabled(false)
      if (permission === 'default') setCompletionNotificationFeedback(current => current ?? 'dismissed')
      return
    }
    if (saveAgentCompletionNotificationsEnabled(true)) setCompletionNotificationsEnabled(true)
    else setCompletionNotificationFeedback('failed')
  }, [completionNotificationsEnabled])

  const testCompletionNotification = useCallback(() => {
    refreshCompletionNotificationPermission()
    if (agentNotificationPermission() !== 'granted') return
    if (window.farmingDesktop) {
      void window.farmingDesktop.showNotification({
        agentId: '',
        title: 'Farming',
        body: copy.agentCompletionNotificationsTestBody,
      }).then(() => {
        setCompletionNotificationFeedback('test-sent')
      }).catch(() => {
        setCompletionNotificationFeedback('test-failed')
      })
      return
    }
    try {
      testNotificationRef.current?.close()
      const notification = new Notification('Farming', { body: copy.agentCompletionNotificationsTestBody })
      testNotificationRef.current = notification
      notification.onerror = () => {
        if (testNotificationRef.current === notification) setCompletionNotificationFeedback('test-failed')
      }
      setCompletionNotificationFeedback('test-sent')
    } catch {
      setCompletionNotificationFeedback('test-failed')
    }
  }, [copy.agentCompletionNotificationsTestBody, refreshCompletionNotificationPermission])

  const refreshUpdateStatus = useCallback((force = true, quiet = false) => {
    if (quiet && updateRequest.current) return
    updateRequest.current?.abort()
    const request = new AbortController()
    updateRequest.current = request
    lastUpdateCheck.current = Date.now()
    if (!quiet) {
      setUpdateChecking(true)
      setUpdateError('')
    }
    fetch(appPath(`/api/update${force ? '?force=1' : ''}`), {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
    })
      .then(async response => {
        const data = await response.json().catch(() => null) as { update?: UpdateStatus; error?: string } | null
        if (request.signal.aborted) return
        if (!response.ok) throw new Error(data?.error || copy.loadFailed)
        const nextUpdate = data?.update ?? null
        setUpdateStatus(nextUpdate)
        const versions = nextUpdate?.versions ?? []
        setSelectedUpdateAsset(current => {
          if (nextUpdate?.state?.phase === 'ready-to-restart') {
            const preparedVersion = nextUpdate.state.version
            const prepared = versions.find(version => version.version === preparedVersion)
            if (prepared?.assetName) return prepared.assetName
          }
          if (current && versions.some(version => version.assetName === current)) return current
          return versions[0]?.assetName || ''
        })
      })
      .catch(error => {
        if (!request.signal.aborted && !quiet) setUpdateError(error instanceof Error ? error.message : copy.loadFailed)
      })
      .finally(() => {
        if (updateRequest.current === request) updateRequest.current = null
        if (!request.signal.aborted && !quiet) setUpdateChecking(false)
      })
  }, [copy.loadFailed])

  const setSearchTimeout = useCallback((seconds: number) => {
    const revision = ++searchTimeoutSaveRevisionRef.current
    const generation = panelScopeRef.current.generation
    const current = () => panelScopeRef.current.open && panelScopeRef.current.generation === generation
      && searchTimeoutSaveRevisionRef.current === revision
    setSearchTimeoutSeconds(seconds)
    setError('')
    setNotice('')
    if (searchTimeoutSaveTimerRef.current !== null) window.clearTimeout(searchTimeoutSaveTimerRef.current)
    searchTimeoutSaveTimerRef.current = window.setTimeout(() => {
      let rejected = false
      const save = searchTimeoutSaveTailRef.current.catch(() => {}).then(() => fetch(appPath('/api/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchTimeoutMs: seconds * 1000 }),
        signal: AbortSignal.timeout(10_000),
      }))
        .then(async response => {
          rejected = !response.ok && response.status < 500
          const data = await response.json().catch(() => null) as { settings?: GlobalSettings; error?: string } | null
          if (!response.ok) throw new Error(data?.error || copy.saveFailed)
          confirmedSearchTimeoutRef.current = nearestSearchTimeoutSeconds(Number(data?.settings?.searchTimeoutMs ?? seconds * 1000))
          if (current()) setSearchTimeoutSeconds(confirmedSearchTimeoutRef.current)
        })
        .catch(async () => {
          if (!current()) return
          if (rejected) {
            setSearchTimeoutSeconds(confirmedSearchTimeoutRef.current)
            setNotice(copy.changesRestored)
            return
          }
          try {
            const response = await fetch(appPath('/api/settings'), { signal: AbortSignal.timeout(5_000) })
            const data = await response.json() as { settings?: GlobalSettings }
            if (!response.ok || !data.settings) throw new Error('Settings unavailable')
            if (!current()) return
            const saved = nearestSearchTimeoutSeconds(Number(data.settings.searchTimeoutMs))
            confirmedSearchTimeoutRef.current = saved
            setSearchTimeoutSeconds(saved)
            if (saved !== seconds) setNotice(copy.changesRestored)
          } catch {
            if (current()) setNotice(copy.changesUnconfirmed)
          }
        })
      searchTimeoutSaveTailRef.current = save
    }, 120)
  }, [copy.changesRestored, copy.changesUnconfirmed, copy.saveFailed])

  const commitShareHours = async () => {
    if (shareHoursDraft === null || shareHoursSaveRef.current) return
    const hours = shareHoursDraft
    const previousHours = shareHours
    const generation = panelScopeRef.current.generation
    const current = () => panelScopeRef.current.open && panelScopeRef.current.generation === generation
    setShareHoursDraft(null)
    if (hours === shareHours) return
    setShareHours(hours)
    shareHoursSaveRef.current = true
    setShareHoursSaving(true)
    setError('')
    setNotice('')
    let rejected = false
    try {
      const response = await fetch(appPath('/api/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ readOnlyShareHours: hours }),
        signal: AbortSignal.timeout(10_000),
      })
      rejected = !response.ok && response.status < 500
      const data = await response.json() as { settings?: GlobalSettings; error?: string }
      if (!response.ok) throw new Error(data.error || copy.saveFailed)
      if (current()) setShareHours(Number(data.settings?.readOnlyShareHours ?? hours))
    } catch {
      if (!current()) return
      if (rejected) {
        setShareHours(previousHours)
        setNotice(copy.changesRestored)
        return
      }
      // A lost response does not prove the write failed. Reconcile once, without replaying it.
      try {
        const response = await fetch(appPath('/api/settings'), { signal: AbortSignal.timeout(10_000) })
        const data = await response.json() as { settings?: GlobalSettings }
        if (!current()) return
        if (response.ok && data.settings?.readOnlyShareHours !== undefined) {
          setShareHours(data.settings.readOnlyShareHours)
          if (data.settings.readOnlyShareHours !== hours) setNotice(copy.changesRestored)
        } else {
          setNotice(copy.changesUnconfirmed)
        }
      } catch { if (current()) setNotice(copy.changesUnconfirmed) }
    } finally {
      shareHoursSaveRef.current = false
      setShareHoursSaving(false)
    }
  }

  const commitSearchTimeout = useCallback(() => {
    if (searchTimeoutDraftSeconds === null) return
    const seconds = searchTimeoutDraftSeconds
    setSearchTimeoutDraftSeconds(null)
    setSearchTimeout(seconds)
  }, [searchTimeoutDraftSeconds, setSearchTimeout])

  const commitContentFontSize = useCallback(() => {
    if (contentFontSizeDraft === null) return
    const contentFontSize = contentFontSizeDraft
    setContentFontSizeDraft(null)
    onUpdateUiPreferences({ codeContentFontSize: contentFontSize })
  }, [contentFontSizeDraft, onUpdateUiPreferences])

  const toggleTelemetryEnabled = useCallback(async () => {
    if (!telemetryStatus || telemetrySaving || telemetryStatus.overriddenByEnv || !telemetryStatus.hasBuildKey) return
    const nextEnabled = !telemetryStatus.preference
    const generation = panelScopeRef.current.generation
    const current = () => panelScopeRef.current.open && panelScopeRef.current.generation === generation
    setTelemetrySaving(true)
    setTelemetryError('')
    try {
      const response = await fetch(appPath('/api/settings'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telemetryEnabled: nextEnabled }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(copy.saveFailed)
      const fresh = await fetchTelemetryStatus()
      if (current() && fresh) setTelemetryStatus(fresh)
    } catch {
      const fresh = await fetchTelemetryStatus()
      if (!current()) return
      if (fresh) {
        setTelemetryStatus(fresh)
        if (fresh.preference !== nextEnabled) setTelemetryError(copy.saveFailed)
      } else {
        setTelemetryError(copy.saveFailed)
      }
    } finally {
      if (current()) setTelemetrySaving(false)
    }
  }, [copy.saveFailed, telemetrySaving, telemetryStatus])

  const setRestReminderIntervalSeconds = useCallback(async (seconds: number | null) => {
    const requestId = restReminderSaveRequestRef.current + 1
    restReminderSaveRequestRef.current = requestId
    const previousSeconds = restReminderIntervalSeconds
    setRestReminderIntervalSecondsState(seconds)
    if (!await persistRestReminderIntervalSeconds(seconds, defaultPetAppearance)) {
      if (restReminderSaveRequestRef.current === requestId) {
        setRestReminderIntervalSecondsState(previousSeconds)
        setError(copy.saveFailed)
      }
      return false
    }
    if (seconds === null) markRestReminderInvitationReady()
    if (restReminderSaveRequestRef.current === requestId) setError('')
    return true
  }, [copy.saveFailed, defaultPetAppearance, restReminderIntervalSeconds])

  const setPetAppearance = useCallback((appearance: PetAppearance) => {
    if (!savePetAppearance(appearance)) {
      setError(copy.saveFailed)
      return
    }
    setError('')
    setPetAppearanceState(appearance)
  }, [copy.saveFailed])

  const restReminderSliderValue = restReminderSliderDraftPosition
    ?? restReminderSliderPosition(restReminderIntervalSeconds)
  const displayedRestReminderIntervalSeconds = restReminderSliderDraftPosition === null
    ? restReminderIntervalSeconds
    : restReminderSliderIntervalSeconds(restReminderSliderDraftPosition)

  const setRestReminderSliderValue = useCallback((value: number) => {
    setRestReminderSliderDraftPosition(value)
  }, [])

  const commitRestReminderSliderValue = useCallback((position: number) => {
    const seconds = restReminderSliderIntervalSeconds(position)
    setRestReminderSliderDraftPosition(null)
    void setRestReminderIntervalSeconds(seconds)
  }, [setRestReminderIntervalSeconds])

  const setCustomRestReminderMinutes = useCallback((value: string) => {
    if (value === '') {
      setRestReminderIntervalSeconds(0)
      return
    }
    const minutes = Number(value)
    if (
      Number.isInteger(minutes)
      && minutes >= REST_REMINDER_CUSTOM_MINUTES_MIN
      && minutes <= REST_REMINDER_CUSTOM_MINUTES_MAX
    ) setRestReminderIntervalSeconds(minutes * 60)
  }, [setRestReminderIntervalSeconds])

  const startUpgrade = useCallback(() => {
    const restartPreparedUpdate = updateStatus?.state?.phase === 'ready-to-restart'
    const selectedVersion = updateStatus?.versions?.find(version => version.assetName === selectedUpdateAsset)
    if (!restartPreparedUpdate && !selectedVersion?.available) {
      refreshUpdateStatus(true)
      return
    }

    setUpdateChecking(true)
    setUpdateError('')
    setNotice('')
    upgradeTargetVersionRef.current = restartPreparedUpdate
      ? (updateStatus?.state?.version || '')
      : (selectedVersion?.version || selectedVersion?.assetName || '')
    fetch(appPath(restartPreparedUpdate ? '/api/update/restart' : '/api/update/install'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(restartPreparedUpdate ? {} : { assetName: selectedUpdateAsset }),
    })
      .then(async response => {
        const data = await response.json().catch(() => null) as { update?: { state?: UpdateStatus['state'] }; error?: string } | null
        if (!response.ok) {
          throw new Error(data?.error || copy.saveFailed)
        }
        setUpdateStatus(current => ({
          ...(current ?? {}),
          state: data?.update?.state ?? current?.state,
        }))
      })
      .catch(error => {
        upgradeTargetVersionRef.current = ''
        setUpdateError(error instanceof Error ? error.message : copy.saveFailed)
      })
      .finally(() => setUpdateChecking(false))
  }, [copy, refreshUpdateStatus, selectedUpdateAsset, updateStatus])

  useEffect(() => {
    if (open) {
      refreshUpdateStatus(false)
      return
    }
    if (!onUpdateAvailable) return
    const interval = 6 * 60 * 60 * 1000
    const check = () => {
      if (!document.hidden && Date.now() - lastUpdateCheck.current >= interval) refreshUpdateStatus(false, true)
    }
    check()
    const timer = window.setInterval(check, interval)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [open, onUpdateAvailable, refreshUpdateStatus])

  useEffect(() => () => {
    updateRequest.current?.abort()
    updateRequest.current = null
    lastUpdateCheck.current = 0
  }, [])

  const saveDangerouslySkipPermissions = useCallback((enabled: boolean) => {
    settingsLoadRequestRef.current += 1
    setLoading(false)
    setDangerouslySkipPermissions(enabled)
    setSaving(true)
    setError('')
    setNotice('')
    fetch(appPath('/api/settings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dangerouslySkipAgentPermissionsByDefault: enabled }),
    })
      .then(async response => {
        const data = await response.json().catch(() => null) as { settings?: GlobalSettings; error?: string } | null
        if (!response.ok) throw new Error(data?.error || copy.saveFailed)
        setDangerouslySkipPermissions(data?.settings?.dangerouslySkipAgentPermissionsByDefault === true)
        setNotice(copy.saved)
      })
      .catch(error => {
        setDangerouslySkipPermissions(!enabled)
        setError(error instanceof Error ? error.message : copy.saveFailed)
      })
      .finally(() => setSaving(false))
  }, [copy.saveFailed, copy.saved])

  const saveComposerFollowUpBehavior = useCallback((behavior: ComposerFollowUpBehavior) => {
    settingsLoadRequestRef.current += 1
    setLoading(false)
    setComposerFollowUpBehavior(behavior)
    onUpdateUiPreferences({ composerFollowUpBehavior: behavior })
  }, [onUpdateUiPreferences])

  const updatePhase = updateStatus?.state?.phase || ''
  const availableVersion = updateStatus?.method === 'npm' && updateStatus.installable && updateStatus.available
    ? (updatePhase === 'ready-to-restart' ? updateStatus.state?.version : updateStatus.selected?.version) || '' : ''
  useEffect(() => {
    onUpdateAvailable?.(availableVersion)
  }, [availableVersion, onUpdateAvailable])

  useLayoutEffect(() => {
    if (open && revealUpdates) updateCardRef.current?.scrollIntoView({ block: 'center' })
  }, [open, revealUpdates])
  useEffect(() => {
    if (!open || !['downloading', 'extracting', 'installing', 'restarting', 'rolling-back'].includes(updatePhase)) return
    const timer = window.setInterval(() => refreshUpdateStatus(false, true), 1500)
    return () => window.clearInterval(timer)
  }, [open, refreshUpdateStatus, updatePhase])

  useEffect(() => {
    if (!open || updatePhase !== 'succeeded' || !upgradeTargetVersionRef.current) return undefined
    const installedVersion = updateStatus?.state?.version
      || updateStatus?.current?.releaseVersion
      || updateStatus?.current?.packageVersion
      || ''
    if (installedVersion !== upgradeTargetVersionRef.current) return undefined
    upgradeTargetVersionRef.current = ''
    window.location.reload()
    return undefined
  }, [open, updatePhase, updateStatus])

  if (!open) return null

  const updateVersions = updateStatus?.versions ?? []
  const selectedVersion = updateVersions.find(version => version.assetName === selectedUpdateAsset)
  const updateInstallBusy = ['downloading', 'extracting', 'installing', 'restarting', 'rolling-back'].includes(updatePhase)
  const updateReadyToRestart = updatePhase === 'ready-to-restart'
  const updateBusy = updateChecking || updateInstallBusy
  const updateMethod = updateStatus?.method || updateStatus?.current?.type || ''
  const updateMethodLabel = copy.updateMethodLabel(updateMethod)
  const currentUpdateVersion = updateStatus?.current?.releaseVersion
    || updateStatus?.current?.packageVersion
    || updateStatus?.state?.previousVersion
    || '-'
  const latestUpdateVersion = updateStatus?.latest?.version || '-'
  const targetUpdateVersion = updateReadyToRestart
    ? (updateStatus?.state?.version || selectedVersion?.version || updateStatus?.selected?.version || latestUpdateVersion)
    : (selectedVersion?.version || updateStatus?.selected?.version || latestUpdateVersion)
  const showUpdateTransition = currentUpdateVersion !== '-'
    && targetUpdateVersion !== '-'
    && currentUpdateVersion !== targetUpdateVersion
    && (updateStatus?.available === true || updateBusy || updateReadyToRestart)
  const downloadPercent = updateDownloadPercent(updateStatus?.state)
  const updateSummary = !updateStatus
    ? copy.checkingUpdates
    : updatePhase === 'rolled-back'
      ? copy.updateRolledBack
      : updatePhase === 'failed' && updateStatus?.state?.error
        ? updateStatus.state.error
        : updatePhase === 'downloading'
          ? copy.updateDownloading(downloadPercent)
          : updateReadyToRestart
            ? copy.updateReady
            : updatePhase === 'extracting'
              ? copy.updateExtracting
              : updatePhase === 'installing'
                ? copy.updateInstalling
                : updatePhase === 'restarting'
                  ? copy.updateRestarting
                  : updatePhase === 'rolling-back'
                    ? copy.updateRollingBack
                    : updateStatus.available
                      ? copy.updateAvailable
                      : updatePhase === 'succeeded'
                        ? copy.updateSucceeded
                        : updateStatus.latest?.blockedReason || copy.upToDate
  const elapsedSeconds = (updateInstallBusy || updateReadyToRestart || ['succeeded', 'failed', 'rolled-back'].includes(updatePhase))
    ? updateElapsedSeconds(updateStatus?.state)
    : null
  const updateElapsed = elapsedSeconds === null ? '' : copy.updateElapsed(elapsedSeconds)
  const updateActionLabel = updateInstallBusy
    ? copy.updating
    : updateReadyToRestart
      ? copy.restartToUpdate
      : selectedVersion?.available && targetUpdateVersion !== '-'
        ? copy.updateToVersion(targetUpdateVersion)
        : copy.updateAction
  return createPortal(
    <div
      className="code-settings-panel-overlay"
      data-testid="code-settings-panel"
      data-pet-snapshot-exclude
    >
      <aside ref={dialogRef} className="code-settings-panel" aria-modal="true" role="dialog" aria-labelledby="code-settings-panel-title">
        <header className="code-settings-panel-header">
          <button ref={backButtonRef} type="button" className="code-settings-panel-back code-touch-target" onClick={onClose} aria-label={copy.back}><ChevronLeftGlyph /></button>
          <div>
            <h2 id="code-settings-panel-title">{copy.title}</h2>
          </div>
          <button ref={closeButtonRef} type="button" className="code-settings-panel-close code-dialog-close" onClick={onClose} aria-label={copy.close}><CloseGlyph /></button>
        </header>

        <div className="code-settings-panel-body">
          <section className="code-settings-section code-settings-group" data-testid="code-settings-interface-section">
            <div className="code-settings-section-heading">
              <div><h3>{copy.interface}</h3></div>
            </div>
            <div className="code-settings-card">
              <div className="code-settings-inline-choice">
                <span className="code-settings-inline-label">
                  <ColorModeGlyph aria-hidden="true" />
                  <strong>{copy.appearance}</strong>
                </span>
                <div className="code-settings-segmented" role="group" aria-label={copy.appearance}>
                  {(['system', 'light', 'dark', 'paper'] as const).map(appearance => (
                    <button
                      key={appearance}
                      type="button"
                      className={uiPreferences.appearance === appearance ? 'active' : ''}
                      data-theme-choice={appearance}
                      aria-pressed={uiPreferences.appearance === appearance}
                      onClick={() => onUpdateUiPreferences({ appearance })}
                    >
                      <span
                        className="code-settings-appearance-swatch"
                        style={appearanceSwatchStyle(appearance)}
                        aria-hidden="true"
                      />
                      <span>{appearance === 'system'
                        ? copy.system
                        : appearance === 'light'
                          ? copy.light
                          : appearance === 'dark'
                            ? copy.dark
                            : copy.paper}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="code-settings-inline-choice code-settings-language-choice">
                <span className="code-settings-inline-label"><strong>{copy.language}</strong></span>
                <div className="code-settings-segmented" role="group" aria-label={copy.language}>
                  <button type="button" className={uiPreferences.language === 'en' ? 'active' : ''} aria-pressed={uiPreferences.language === 'en'} onClick={() => onUpdateUiPreferences({ language: 'en' })}>{copy.english}</button>
                  <button type="button" className={uiPreferences.language === 'zh' ? 'active' : ''} aria-pressed={uiPreferences.language === 'zh'} onClick={() => onUpdateUiPreferences({ language: 'zh' })}>{copy.chinese}</button>
                </div>
              </div>
              <div className="code-settings-choice-row code-settings-runtime-row">
                <div className="code-settings-row-copy">
                  <strong>{copy.interfaceSkin}</strong>
                </div>
                <div className="code-settings-segmented" role="group" aria-label={copy.interfaceSkin}>
                  <button
                    type="button"
                    className="active"
                    data-testid="code-settings-skin-code"
                    aria-pressed="true"
                  >{copy.farmingCode}</button>
                  <button
                    type="button"
                    data-testid="code-settings-skin-crt"
                    aria-pressed="false"
                    onClick={() => window.location.assign(
                      appNavigationPath(`/crt/${activeAgentId ? `?agent=${encodeURIComponent(activeAgentId)}` : ''}`),
                    )}
                  >{copy.farmingCrt}</button>
                </div>
              </div>
              <div className="code-settings-choice-row code-settings-content-font-size-row">
                <div className="code-settings-row-copy">
                  <strong>{copy.contentTextSize}</strong>
                </div>
                <input
                  type="range"
                  min={String(MIN_CONTENT_FONT_SIZE)}
                  max={String(MAX_CONTENT_FONT_SIZE)}
                  step="1"
                  value={contentFontSizeDraft ?? uiPreferences.codeContentFontSize}
                  aria-label={copy.contentTextSize}
                  onChange={event => setContentFontSizeDraft(Number(event.target.value))}
                  onPointerUp={commitContentFontSize}
                  onPointerCancel={commitContentFontSize}
                  onKeyUp={commitContentFontSize}
                  onBlur={commitContentFontSize}
                />
                <output>{contentFontSizeDraft ?? uiPreferences.codeContentFontSize} px</output>
              </div>
              <div className="code-settings-choice-row" data-testid="code-settings-sticky-turn-prompt">
                <label htmlFor={`${toggleId}-sticky`} className="code-settings-row-copy">
                  <strong>{copy.stickyTurnPrompt}</strong>
                  <small>{copy.stickyTurnPromptHint}</small>
                </label>
                <button
                  id={`${toggleId}-sticky`}
                  type="button"
                  className={`code-settings-permission-toggle ${uiPreferences.stickyTurnPromptEnabled ? 'active' : ''}`}
                  role="switch"
                  aria-label={copy.stickyTurnPrompt}
                  aria-checked={uiPreferences.stickyTurnPromptEnabled}
                  onClick={() => onUpdateUiPreferences({ stickyTurnPromptEnabled: !uiPreferences.stickyTurnPromptEnabled })}
                ><CheckGlyph /></button>
              </div>
            </div>
          </section>

          <section className="code-settings-section code-settings-group">
            <div className="code-settings-section-heading">
              <div><h3>{copy.agent}</h3></div>
              {(initialSettingsLoading || saving || notice) && (
                <span className="code-settings-status">{initialSettingsLoading ? copy.loading : saving ? copy.saving : notice}</span>
              )}
            </div>
            <div className="code-settings-card">
              <div className="code-settings-choice-row" data-testid="code-settings-follow-up-behavior">
                <div className="code-settings-row-copy">
                  <strong>{copy.followUpBehavior}</strong>
                </div>
                <div className="code-settings-segmented" role="group" aria-label={copy.followUpBehavior}>
                  {(['queue', 'steer'] as const).map(behavior => (
                    <button
                      key={behavior}
                      type="button"
                      className={composerFollowUpBehavior === behavior ? 'active' : ''}
                      aria-pressed={composerFollowUpBehavior === behavior}
                      disabled={composerFollowUpBehavior === null}
                      onClick={() => saveComposerFollowUpBehavior(behavior)}
                    >
                      {behavior === 'queue' ? copy.queue : copy.steer}
                    </button>
                  ))}
                </div>
              </div>
              <div className="code-settings-choice-row" data-testid="code-settings-agent-completion-notifications">
                <div className="code-settings-row-copy multiline">
                  <label htmlFor={`${toggleId}-notifications`}><strong>{copy.agentCompletionNotifications}</strong></label>
                  <small>{completionNotificationPermission === 'unsupported'
                    ? copy.agentCompletionNotificationsUnsupported
                    : completionNotificationPermission === 'denied'
                      ? copy.agentCompletionNotificationsBlocked
                      : completionNotificationPermission === 'default'
                        ? copy.agentCompletionNotificationsRequest
                        : copy.agentCompletionNotificationsHint}</small>
                  {completionNotificationPending && <small role="status">{copy.agentCompletionNotificationsPending}</small>}
                  {completionNotificationFeedback && <small role="status">{{
                    dismissed: copy.agentCompletionNotificationsDismissed,
                    failed: copy.agentCompletionNotificationsFailed,
                    'test-sent': copy.agentCompletionNotificationsTestSent,
                    'test-failed': copy.agentCompletionNotificationsTestFailed,
                  }[completionNotificationFeedback]}</small>}
                  {completionNotificationPermission === 'denied' && (
                    <div className="code-settings-update-actions">
                      <button type="button" onClick={refreshCompletionNotificationPermission}>{copy.agentCompletionNotificationsRecheck}</button>
                    </div>
                  )}
                  {completionNotificationsEnabled && (
                    <div className="code-settings-update-actions">
                      <button type="button" onClick={testCompletionNotification}>{copy.agentCompletionNotificationsTest}</button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`code-settings-permission-toggle ${completionNotificationsEnabled ? 'active' : ''}`}
                  id={`${toggleId}-notifications`}
                  role="switch"
                  aria-label={copy.agentCompletionNotifications}
                  aria-checked={completionNotificationsEnabled}
                  disabled={completionNotificationPending || completionNotificationPermission === 'unsupported' || completionNotificationPermission === 'denied'}
                  aria-busy={completionNotificationPending}
                  onClick={() => void toggleCompletionNotifications()}
                ><CheckGlyph /></button>
              </div>
              <div className="code-settings-choice-row">
                <label htmlFor={`${toggleId}-permissions`}>{copy.dangerousSkipLabel}</label>
                <button
                  type="button"
                  className={`code-settings-permission-toggle ${dangerouslySkipPermissions ? 'active' : ''}`}
                  id={`${toggleId}-permissions`}
                  role="checkbox"
                  aria-label={copy.dangerousSkipLabel}
                  aria-checked={dangerouslySkipPermissions}
                  disabled={saving}
                  onClick={() => saveDangerouslySkipPermissions(!dangerouslySkipPermissions)}
                ><CheckGlyph /></button>
              </div>
            </div>
            {error && <div className="code-settings-error" role="alert">{error}</div>}
          </section>

          <section className="code-settings-section code-settings-group">
            <div className="code-settings-section-heading">
              <div><h3>{copy.sharePage}</h3></div>
            </div>
            <div className="code-settings-card">
              <div className="code-settings-choice-row code-settings-duration-row">
                <div className="code-settings-row-copy"><strong>{copy.readOnlyShareDuration}</strong></div>
                <input
                  type="range" min="1" max="168" step="1"
                  data-testid="code-settings-read-only-share-duration"
                  value={shareHoursDraft ?? shareHours}
                  aria-label={copy.readOnlyShareDuration}
                  disabled={loading || shareHoursSaving}
                  onChange={event => setShareHoursDraft(Number(event.target.value))}
                  onPointerUp={() => void commitShareHours()}
                  onPointerCancel={() => void commitShareHours()}
                  onKeyUp={() => void commitShareHours()}
                  onBlur={() => void commitShareHours()}
                />
                <output>{copy.readOnlyShareDurationValue(shareHoursDraft ?? shareHours)}</output>
              </div>
              <div className="code-settings-choice-row"><div className="code-settings-row-copy"><small>{copy.readOnlyShareDurationHint}</small></div></div>
            </div>
          </section>

          <section className="code-settings-section code-settings-group">
            <div className="code-settings-section-heading">
              <div><h3>{copy.search}</h3></div>
            </div>
            <div className="code-settings-card">
              <div className="code-settings-choice-row code-settings-duration-row">
                <div className="code-settings-row-copy">
                  <strong>{copy.searchTimeout}</strong>
                </div>
                <input
                  type="range"
                  min="0"
                  max={String(SEARCH_TIMEOUT_OPTIONS_SECONDS.length - 1)}
                  step="1"
                  value={SEARCH_TIMEOUT_OPTIONS_SECONDS.indexOf(
                    searchTimeoutDraftSeconds ?? searchTimeoutSeconds,
                  )}
                  aria-label={copy.searchTimeout}
                  onChange={event => setSearchTimeoutDraftSeconds(
                    SEARCH_TIMEOUT_OPTIONS_SECONDS[Number(event.target.value)] ?? 15,
                  )}
                  onPointerUp={commitSearchTimeout}
                  onPointerCancel={commitSearchTimeout}
                  onKeyUp={commitSearchTimeout}
                  onBlur={commitSearchTimeout}
                />
                <output>{copy.searchTimeoutValue(searchTimeoutDraftSeconds ?? searchTimeoutSeconds)}</output>
              </div>
            </div>
          </section>

          <section className="code-settings-section code-settings-group">
            <div className="code-settings-section-heading">
              <div><h3>{copy.farmingPet}</h3></div>
            </div>
            <div className="code-settings-card">
              <div className="code-settings-choice-row code-settings-pet-appearance-row">
                <div className="code-settings-row-copy">
                  <strong>{copy.petAppearance}</strong>
                </div>
                <div className="code-settings-pet-appearance-options" role="group" aria-label={copy.petAppearance}>
                  {(['glass', 'black-hole'] as const).map(option => (
                    <div className="code-settings-pet-appearance-option" key={option}>
                      <button
                        type="button"
                        className={`code-settings-pet-appearance-select${petAppearance === option ? ' selected' : ''}`}
                        aria-pressed={petAppearance === option}
                        onClick={() => setPetAppearance(option)}
                      >
                        <span className={`code-pet-appearance-icon ${option}`} aria-hidden="true" />
                        <span>{option === 'glass' ? copy.softGlow : copy.blackHole}</span>
                      </button>
                      <button
                        type="button"
                        className="code-settings-pet-appearance-preview"
                        aria-label={copy.previewAppearance(option)}
                        title={copy.previewAppearance(option)}
                        onClick={() => onPreviewPetAppearance(option)}
                      >
                        <PlayGlyph />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="code-settings-choice-row code-settings-pet-rest-row">
                <div className="code-settings-row-copy">
                  <strong>{copy.breakReminder}</strong>
                </div>
                <div className="code-settings-pet-rest-control">
                  <input
                    type="range"
                    min="0"
                    max={String(REST_REMINDER_SLIDER_MAX_POSITION)}
                    step="any"
                    value={restReminderSliderValue}
                    aria-label={copy.breakReminder}
                    aria-valuetext={copy.breakReminderValue(displayedRestReminderIntervalSeconds)}
                    onChange={event => setRestReminderSliderValue(Number(event.target.value))}
                    onPointerUp={event => commitRestReminderSliderValue(Number(event.currentTarget.value))}
                    onPointerCancel={event => commitRestReminderSliderValue(Number(event.currentTarget.value))}
                    onKeyUp={event => commitRestReminderSliderValue(Number(event.currentTarget.value))}
                    onBlur={event => commitRestReminderSliderValue(Number(event.currentTarget.value))}
                  />
                  <div className="code-settings-pet-rest-markers" aria-hidden="true">
                    {Array.from({ length: 5 }, (_, index) => <span key={index} />)}
                  </div>
                </div>
                <div className="code-settings-pet-rest-value">
                  <label className="code-settings-pet-rest-custom">
                    <input
                      type="number"
                      min={REST_REMINDER_CUSTOM_MINUTES_MIN}
                      max={REST_REMINDER_CUSTOM_MINUTES_MAX}
                      step="1"
                      value={displayedRestReminderIntervalSeconds
                        && displayedRestReminderIntervalSeconds >= 60
                        ? displayedRestReminderIntervalSeconds / 60
                        : ''}
                      placeholder={copy.breakReminderValue(displayedRestReminderIntervalSeconds)}
                      aria-label={copy.customBreakReminderMinutes}
                      title={copy.breakReminderValue(displayedRestReminderIntervalSeconds)}
                      onChange={event => setCustomRestReminderMinutes(event.currentTarget.value)}
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          <section className="code-settings-section code-settings-group" data-testid="code-settings-privacy-section">
            <div className="code-settings-section-heading">
              <div><h3>{copy.privacy}</h3></div>
            </div>
            <div className="code-settings-card">
              <div className="code-settings-choice-row" data-testid="code-settings-telemetry-row">
                <div className="code-settings-row-copy multiline">
                  <label htmlFor={`${toggleId}-telemetry`}><strong>{copy.telemetryTitle}</strong></label>
                  <small>{copy.telemetryStatement}</small>
                  {(!telemetryStatus || !telemetryStatus.hasBuildKey || telemetryStatus.overriddenByEnv) && (
                    <small role="status" data-testid="code-settings-telemetry-status">
                      {!telemetryStatus
                        ? copy.loading
                        : !telemetryStatus.hasBuildKey
                          ? copy.telemetryStatusNoBuildKey
                          : copy.telemetryStatusEnvOverride}
                    </small>
                  )}
                </div>
                <button
                  type="button"
                  id={`${toggleId}-telemetry`}
                  data-testid="code-settings-telemetry-toggle"
                  className={`code-settings-permission-toggle ${telemetryStatus?.enabled ? 'active' : ''}`}
                  role="switch"
                  aria-label={copy.telemetryTitle}
                  aria-checked={telemetryStatus?.enabled === true}
                  disabled={!telemetryStatus || telemetrySaving || telemetryStatus.overriddenByEnv || !telemetryStatus.hasBuildKey}
                  aria-busy={telemetrySaving}
                  onClick={() => void toggleTelemetryEnabled()}
                ><CheckGlyph /></button>
              </div>
            </div>
            {telemetryError && <div className="code-settings-error" role="alert">{telemetryError}</div>}
          </section>

          <section className="code-settings-section">
            <div className="code-settings-section-heading">
              <div>
                <h3>{copy.updates}</h3>
              </div>
            </div>
            <div ref={updateCardRef} className={`code-settings-update-card ${updateStatus?.available ? 'available' : ''}`} data-testid="code-settings-update-card">
              <div className="code-settings-update-overview">
                <div className="code-settings-update-versions" aria-label={`${copy.currentVersion} ${currentUpdateVersion}; ${copy.latestVersion} ${latestUpdateVersion}`}>
                  <span>{currentUpdateVersion}</span>
                  {showUpdateTransition && <>
                    <span className="code-settings-update-arrow" aria-hidden="true">→</span>
                    <strong>{targetUpdateVersion}</strong>
                  </>}
                </div>
                <div
                  className={`code-settings-update-summary ${updateStatus?.available ? 'available' : ''} ${updatePhase ? `phase-${updatePhase}` : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  <span className="code-settings-update-summary-text">
                    {updateMethod && <><span>{updateMethodLabel}</span><span aria-hidden="true"> · </span></>}
                    <span>{updateSummary}</span>
                  </span>
                  {updateElapsed && <span className="code-settings-update-elapsed" aria-hidden="true">{updateElapsed}</span>}
                </div>
              </div>
              <div className="code-settings-update-actions">
                <button
                  type="button"
                  className="code-settings-update-refresh"
                  onClick={() => refreshUpdateStatus(true)}
                  disabled={updateBusy}
                  aria-label={copy.refreshUpdates}
                  title={copy.refreshUpdates}
                >↻</button>
                {(!updateStatus || updateMethod === 'npm') && <button
                  type="button"
                  className="primary"
                  data-testid="code-settings-update-action"
                  onClick={startUpgrade}
                  disabled={updateBusy || (!updateReadyToRestart && !selectedVersion?.available)}
                >{updateActionLabel}</button>}
              </div>
              {updateVersions.length > 1 && <CodeSelect
                className="code-settings-update-version"
                ariaLabel={copy.targetVersion}
                  value={selectedUpdateAsset}
                  disabled={updateBusy || updateReadyToRestart || updateVersions.length === 0}
                options={updateVersions.map(version => ({
                  value: version.assetName || '',
                  label: `${version.version || version.assetName || '-'}${version.assetName && version.assetName !== version.version ? ` · ${version.assetName}` : ''}`,
                }))}
                onChange={setSelectedUpdateAsset}
              />}
              {updateError && <div className="code-settings-error" role="alert">{updateError}</div>}
            </div>
          </section>

        </div>
      </aside>
    </div>,
    document.body,
  )
}
