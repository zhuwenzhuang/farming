import { useInteractionLayer } from '@/hooks/useInteractionLayer'
import { useModalFocusScope } from '@/hooks/useModalFocusScope'
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useKeyboard } from '@/hooks/useKeyboard'
import { appPath } from '@/lib/base-path'
import { agentDisplayName, formatRelativeAge } from '@/lib/format'
import { isTouchInputViewport as isMobileViewport } from '@/lib/responsive-mode'
import type { CodeCopy } from '@/components/code/copy'
import { CodeSelect } from '@/components/CodeSelect'
import { AgentLaunchIcon } from '@/components/code/AgentLaunchIcon'
import { normalizeAgentLaunchOptions } from '@/components/code/agent-launch-options'
import { ArrowDownGlyph, ArrowUpGlyph, CheckGlyph, ChevronDownGlyph, CloseGlyph, ErrorGlyph, FolderGlyph, PlusGlyph } from '@/components/IconGlyphs'
import { WorkspaceDirectoryBrowser } from '@/components/WorkspaceDirectoryBrowser'
import { mergeTaskWithWorkflow, WORKFLOW_TEMPLATE_OPTIONS } from '@/lib/workflow-templates'
import { prepareWorkspaceDirectory } from '@/lib/workspace-directory'
import { LatestRequestFence } from '@/components/code/latest-request-fence'
import {
  buildWorkspaceHistory,
  buildWorkspaceOptions,
  formatWorkspaceForDisplay,
  getMainWorkspaceDefault,
  isFarmingInternalWorkspace,
  normalizeWorkspaceValue,
  resolveWorkspaceToStart,
  shouldRememberWorkspace,
} from '@/lib/workspace-options'

function normalizeDefaultLaunchAgent(agentName: string | undefined) {
  return typeof agentName === 'string' && agentName.trim() ? agentName.trim() : 'codex'
}

type RuntimeChoice = 'terminal' | 'chat'

const HANDOFF_RUNTIME_KEY = `farming.code.handoffRuntime.v1:${appPath('/')}`

function loadHandoffRuntimeChoice(): RuntimeChoice {
  try {
    return window.localStorage.getItem(HANDOFF_RUNTIME_KEY) === 'terminal' ? 'terminal' : 'chat'
  } catch {
    return 'chat'
  }
}

function runtimeChoiceForAgent(agent: CliAgent, preferred: RuntimeChoice | null): RuntimeChoice {
  if (agent.capabilities?.supportsChat === true && agent.capabilities?.supportsTerminal === false) {
    return 'chat'
  }
  return agent.capabilities?.supportsChat === true
    ? preferred || agent.launchDefaults?.runtimeMode || 'chat'
    : 'terminal'
}

interface CliAgent {
  name: string
  command?: string
  description: string
  category: string
  capabilities?: {
    supportsChat?: boolean
    supportsTerminal?: boolean
  }
  launchDefaults?: {
    homeId: string
    runtimeMode: 'terminal' | 'chat'
  }
  launchOrder?: number
}

interface DiscoveredWorkspace {
  path: string
}

interface WorkspacePathSuggestion {
  name: string
  path: string
}

interface AgentHomeOption {
  id: string
  path: string
  order?: number
}

interface MainAgentResumeSession {
  provider: string
  providerHomeId?: string
  providerName?: string
  id: string
  title: string
  cwd: string
  workspace?: string
  updatedAt?: string
  archived?: boolean
  capabilities?: string[]
}

export interface StartAgentOptions {
  providerHomeId?: string
  agentRuntimeMode?: 'terminal' | 'chat' | 'acp'
  resumeSession?: {
    provider: string
    id: string
    providerHomeId?: string
  }
  task?: string
  workflowTemplate?: string
  customTitle?: string
}

export type NewAgentPreset = {
  initialCustomTitle?: string
  initialHomeId?: string
  initialRuntimeMode?: RuntimeChoice
}

interface InputDialogProps extends NewAgentPreset {
  open: boolean
  mustStartMain: boolean
  initialWorkspace?: string
  initialCommand?: string
  showWorkflowTaskFields?: boolean
  handoff?: boolean
  handoffSourceName?: string
  submitting?: boolean
  startError?: string
  copy: CodeCopy
  onStart: (command: string, workspace: string, options?: StartAgentOptions) => void
  onClose: () => void
}

type DialogStep = 'agent-list' | 'workspace'

type WorkspacePreparation = {
  kind: 'confirm' | 'creating' | 'error'
  workspace: string
  code?: string
}

const WORKSPACE_HISTORY_SAVE_TIMEOUT_MS = 10_000

function agentSessionUpdatedAt(session: MainAgentResumeSession) {
  const parsed = Date.parse(session.updatedAt || '')
  return Number.isFinite(parsed) ? parsed : 0
}

function canResumeMainAgentSession(session: MainAgentResumeSession) {
  return Boolean(session.provider)
    && session.archived !== true
    && Array.isArray(session.capabilities)
    && session.capabilities.includes('resume')
    && (
      isFarmingInternalWorkspace(session.cwd)
      || isFarmingInternalWorkspace(session.workspace)
    )
}

function mainAgentResumeLabel(session: MainAgentResumeSession, copy: CodeCopy) {
  const provider = session.providerName || agentDisplayName(session.provider)
  const age = formatRelativeAge(agentSessionUpdatedAt(session))
  return [
    session.title || copy.sessionFallbackTitle(provider),
    provider,
    age,
  ].filter(Boolean).join(' · ')
}

export function InputDialog({
  open,
  mustStartMain,
  initialWorkspace,
  initialCommand,
  initialHomeId,
  initialRuntimeMode,
  initialCustomTitle,
  showWorkflowTaskFields = true,
  handoff = false,
  handoffSourceName,
  submitting = false,
  startError = '',
  copy,
  onStart,
  onClose,
}: InputDialogProps) {
  const [step, setStep] = useState<DialogStep>('agent-list')
  const [agents, setAgents] = useState<CliAgent[]>([])
  const [agentsLoaded, setAgentsLoaded] = useState(false)
  const [agentLoadFailed, setAgentLoadFailed] = useState(false)
  const [selectedAgent, setSelectedAgent] = useState<CliAgent | null>(null)
  const [workspaceRequired, setWorkspaceRequired] = useState(false)
  const [workspace, setWorkspace] = useState('')
  const [taskText, setTaskText] = useState('')
  const [workflowId, setWorkflowId] = useState('')
  const [workspaceHistory, setWorkspaceHistory] = useState<string[]>([])
  const [agentHomes, setAgentHomes] = useState<Record<string, AgentHomeOption[]>>({})
  const [selectedHomeId, setSelectedHomeId] = useState('default')
  const [agentRuntimeMode, setAgentRuntimeMode] = useState<'terminal' | 'chat'>('chat')
  const preferredRuntimeRef = useRef<RuntimeChoice | null>(null)
  const chooseRuntimeMode = (mode: RuntimeChoice) => {
    preferredRuntimeRef.current = mode
    setAgentRuntimeMode(mode)
    if (handoff) {
      try {
        window.localStorage.setItem(HANDOFF_RUNTIME_KEY, mode)
      } catch {
        // Storage restrictions must not prevent the current explicit choice.
      }
    }
  }
  const [homeMenuOpen, setHomeMenuOpen] = useState(false)
  const [discoveredWorkspaces, setDiscoveredWorkspaces] = useState<string[]>([])
  const [workspacePathSuggestions, setWorkspacePathSuggestions] = useState<WorkspacePathSuggestion[]>([])
  const [workspacePathSelection, setWorkspacePathSelection] = useState(-1)
  const [mainAgentResumeSession, setMainAgentResumeSession] = useState<MainAgentResumeSession | null>(null)
  const [resumeMainAgent, setResumeMainAgent] = useState(true)
  const [mainWorkspaceDefault, setMainWorkspaceDefault] = useState('~/.farming')
  const [defaultLaunchAgent, setDefaultLaunchAgent] = useState('codex')
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [historySelection, setHistorySelection] = useState(-1)
  const [startClickLocked, setStartClickLocked] = useState(false)
  const [workspacePreparation, setWorkspacePreparation] = useState<WorkspacePreparation | null>(null)
  const [workspaceDirectoryBrowserOpen, setWorkspaceDirectoryBrowserOpen] = useState(false)
  const [workspaceDirectoryBrowserInitialPath, setWorkspaceDirectoryBrowserInitialPath] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const homeMenuRef = useRef<HTMLDivElement>(null)
  const homeMenuTriggerRef = useRef<HTMLButtonElement>(null)
  const workspacePathSuggestionsRef = useRef<HTMLDivElement>(null)
  const workspacePromptPrimaryRef = useRef<HTMLButtonElement>(null)
  const workspaceTouchedRef = useRef(false)
  const workspaceHistoryRef = useRef<string[]>([])
  const workspaceHistorySaveTailRef = useRef<Promise<void>>(Promise.resolve())
  const workspaceHistorySaveFenceRef = useRef(new LatestRequestFence())
  const workspaceHistorySaveSettledGenerationRef = useRef(0)
  const startClickLockedRef = useRef(false)
  const startClickUnlockTimerRef = useRef<number | null>(null)
  const workspaceOptions = useMemo(
    () => mustStartMain || handoff ? [] : buildWorkspaceOptions(workspaceHistory, discoveredWorkspaces),
    [workspaceHistory, discoveredWorkspaces, mustStartMain, handoff]
  )
  const resumableMainAgentSession = useMemo(() => {
    if (!mainAgentResumeSession) return null
    return agents.some(agent => agent.name === mainAgentResumeSession.provider)
      ? mainAgentResumeSession
      : null
  }, [agents, mainAgentResumeSession])
  const effectiveDefaultLaunchAgent = resumeMainAgent && resumableMainAgentSession
    ? resumableMainAgentSession.provider
    : defaultLaunchAgent

  useLayoutEffect(() => {
    if (!open) return
    let cancelled = false
    setWorkspaceRequired(false)
    setStep('agent-list')
    setSelectedAgent(null)
    setWorkspace(mustStartMain ? '' : normalizeWorkspaceValue(initialWorkspace || ''))
    setTaskText('')
    setWorkflowId('')
    workspaceTouchedRef.current = false
    startClickLockedRef.current = false
    setStartClickLocked(false)
    setWorkspacePreparation(null)
    setWorkspaceDirectoryBrowserOpen(false)
    setWorkspaceDirectoryBrowserInitialPath('')
    if (startClickUnlockTimerRef.current !== null) {
      window.clearTimeout(startClickUnlockTimerRef.current)
      startClickUnlockTimerRef.current = null
    }
    setDiscoveredWorkspaces([])
    setWorkspacePathSuggestions([])
    setWorkspacePathSelection(-1)
    setMainAgentResumeSession(null)
    setResumeMainAgent(true)
    setDefaultLaunchAgent('codex')
    setAgentHomes({})
    setSelectedHomeId('default')
    // Handoff remembers its own choice; ordinary creation uses Provider defaults.
    preferredRuntimeRef.current = handoff ? loadHandoffRuntimeChoice() : null
    setAgentRuntimeMode('chat')
    setHomeMenuOpen(false)
    setHistorySelection(-1)
    setAgentsLoaded(false)
    setAgentLoadFailed(false)
    setSettingsLoaded(false)

    fetch(appPath('/api/executables'), { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
      .then(r => {
        if (!r.ok) throw new Error(`Failed to load executables: ${r.status}`)
        return r.json()
      })
      .then((data: { agents: CliAgent[] } | CliAgent[]) => {
        if (cancelled) return
        const nextAgents = Array.isArray(data) ? data : data.agents ?? []
        const normalizedAgents = normalizeAgentLaunchOptions(nextAgents).filter(agent => !handoff || agent.category === 'coding').map(agent => ({
          ...agent,
          description: agent.description ?? '',
          category: agent.category ?? 'coding',
        }))
        const initialAgent = !mustStartMain && initialCommand
          ? normalizedAgents.find(agent => agent.name === initialCommand)
          : null
        setAgents(normalizedAgents)
        setAgentLoadFailed(false)
        const nextSelectedAgent = !mustStartMain ? initialAgent : null
        if (nextSelectedAgent) {
          setSelectedAgent(nextSelectedAgent)
          setSelectedHomeId(initialHomeId || nextSelectedAgent.launchDefaults?.homeId || 'default')
          setAgentRuntimeMode(runtimeChoiceForAgent(nextSelectedAgent, initialRuntimeMode ?? preferredRuntimeRef.current))
          setStep('workspace')
        }
      })
      .catch(() => {
        if (cancelled) return
        setAgentLoadFailed(true)
      })
      .finally(() => {
        if (!cancelled) setAgentsLoaded(true)
      })

    fetch(appPath('/api/settings'), { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
      .then(r => r.json())
      .then((data: { settings?: { workspace?: string; lastMainWorkspace?: string; workspaceHistory?: string[]; defaultLaunchAgent?: string; agentHomes?: Record<string, AgentHomeOption[]> } }) => {
        if (cancelled) return
        const settings = data.settings ?? {}
        const nextMainWorkspaceDefault = getMainWorkspaceDefault(settings)
        const history = buildWorkspaceHistory(null, settings.workspaceHistory ?? [])
        setMainWorkspaceDefault(nextMainWorkspaceDefault)
        setDefaultLaunchAgent(normalizeDefaultLaunchAgent(settings.defaultLaunchAgent))
        if (workspaceHistorySaveSettledGenerationRef.current === workspaceHistorySaveFenceRef.current.currentGeneration) {
          workspaceHistoryRef.current = history
          setWorkspaceHistory(history)
        }
        setAgentHomes(settings.agentHomes ?? {})
        if (mustStartMain && !workspaceTouchedRef.current) {
          setWorkspace(nextMainWorkspaceDefault)
        }
        setSettingsLoaded(true)
      })
      .catch(() => {
        if (cancelled) return
        if (workspaceHistorySaveSettledGenerationRef.current === workspaceHistorySaveFenceRef.current.currentGeneration) {
          workspaceHistoryRef.current = []
          setWorkspaceHistory([])
        }
        setMainWorkspaceDefault('~/.farming')
        if (mustStartMain && !workspaceTouchedRef.current) {
          setWorkspace('~/.farming')
        }
        setSettingsLoaded(true)
      })

    return () => {
      cancelled = true
    }
  }, [open, mustStartMain, initialWorkspace, initialCommand, initialHomeId, initialRuntimeMode, handoff])

  useEffect(() => {
    if (!open || !mustStartMain) return

    let active = true
    setMainAgentResumeSession(null)
    setResumeMainAgent(true)

    fetch(appPath('/api/agent-sessions?limit=100&fresh=1'), { cache: 'no-store' })
      .then(response => response.json())
      .then((data: { sessions?: MainAgentResumeSession[] }) => {
        if (!active) return
        const session = (data.sessions ?? [])
          .filter(canResumeMainAgentSession)
          .sort((a, b) => agentSessionUpdatedAt(b) - agentSessionUpdatedAt(a))[0] ?? null
        setMainAgentResumeSession(session)
      })
      .catch(() => {
        if (active) setMainAgentResumeSession(null)
      })

    return () => {
      active = false
    }
  }, [open, mustStartMain])

  useEffect(() => () => {
    if (startClickUnlockTimerRef.current !== null) {
      window.clearTimeout(startClickUnlockTimerRef.current)
      startClickUnlockTimerRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (!workspacePreparation || workspacePreparation.kind === 'creating') return
    workspacePromptPrimaryRef.current?.focus()
  }, [workspacePreparation])

  useLayoutEffect(() => {
    if (!open || step !== 'workspace' || isMobileViewport()) return
    // The workspace DOM is committed now. Complete its initial focus before
    // the next user action, without a delayed callback that can steal focus
    // from a Home menu, keyboard navigation, or another interaction layer.
    inputRef.current?.focus({ preventScroll: true })
  }, [open, step])

  useLayoutEffect(() => {
    if (!open || step !== 'agent-list' || !agentsLoaded || agentLoadFailed) return
    if (mustStartMain && !settingsLoaded) return

    const dialog = dialogRef.current
    if (!dialog) return
    const activeElement = document.activeElement
    if (
      activeElement instanceof HTMLElement
      && dialog.contains(activeElement)
      && (
        activeElement.matches('.agent-item')
        || activeElement.matches('input, textarea, select')
      )
    ) {
      return
    }

    const focusDefaultAgent = () => {
      const agentButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.agent-item:not(:disabled)'))
      const defaultAgentButton = agentButtons.find(button => button.dataset.testid === `agent-option-${effectiveDefaultLaunchAgent}`)
      ;(defaultAgentButton ?? agentButtons[0])?.focus()
    }
    focusDefaultAgent()
    const frame = requestAnimationFrame(focusDefaultAgent)
    const timer = window.setTimeout(focusDefaultAgent, 0)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [agentLoadFailed, agentsLoaded, effectiveDefaultLaunchAgent, mustStartMain, open, settingsLoaded, step])

  const lockStartClick = useCallback(() => {
    if (startClickLockedRef.current) return false
    startClickLockedRef.current = true
    setStartClickLocked(true)
    startClickUnlockTimerRef.current = window.setTimeout(() => {
      startClickLockedRef.current = false
      setStartClickLocked(false)
      startClickUnlockTimerRef.current = null
    }, 1200)
    return true
  }, [])

  useEffect(() => {
    if (!open || mustStartMain || !selectedAgent) return

    let active = true
    setDiscoveredWorkspaces([])
    const params = new URLSearchParams({
      limit: '12',
      agent: selectedAgent.name,
    })

    fetch(appPath(`/api/workspaces/discovered?${params.toString()}`))
      .then(r => r.json())
      .then((data: { workspaces?: DiscoveredWorkspace[] }) => {
        if (!active) return
        const discovered = (data.workspaces ?? [])
          .map(item => normalizeWorkspaceValue(item.path))
          .filter(entry => shouldRememberWorkspace(entry))
        setDiscoveredWorkspaces(discovered)
      })
      .catch(() => {
        if (active) setDiscoveredWorkspaces([])
      })

    return () => {
      active = false
    }
  }, [open, mustStartMain, selectedAgent])

  useEffect(() => {
    if (!open || step !== 'workspace') {
      setWorkspacePathSuggestions([])
      setWorkspacePathSelection(-1)
      return
    }

    const value = workspace.trim()
    if (!value || (!value.includes('/') && !value.startsWith('~'))) {
      setWorkspacePathSuggestions([])
      setWorkspacePathSelection(-1)
      return
    }

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        path: value,
        limit: '50',
      })
      fetch(appPath(`/api/workspaces/complete?${params.toString()}`), { signal: controller.signal })
        .then(response => response.json())
        .then((data: { suggestions?: WorkspacePathSuggestion[] }) => {
          const suggestions = (data.suggestions ?? [])
            .filter(item => typeof item.path === 'string' && item.path)
          setWorkspacePathSuggestions(suggestions)
          setWorkspacePathSelection(current => suggestions.length === 0 ? -1 : Math.min(current, suggestions.length - 1))
        })
        .catch(error => {
          if (error?.name === 'AbortError') return
          setWorkspacePathSuggestions([])
          setWorkspacePathSelection(-1)
        })
    }, 120)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, step, workspace])

  useEffect(() => {
    if (workspacePathSelection < 0) return
    const container = workspacePathSuggestionsRef.current
    if (!container) return
    const activeItem = container.querySelector<HTMLElement>('[aria-selected="true"]')
    activeItem?.scrollIntoView({ block: 'nearest' })
  }, [workspacePathSelection, workspacePathSuggestions.length])

  const resumeStartOptions = useCallback((agent: CliAgent): StartAgentOptions | undefined => {
    if (!mustStartMain || !resumeMainAgent || !resumableMainAgentSession) return undefined
    if (agent.name !== resumableMainAgentSession.provider) return undefined
    return {
      resumeSession: {
        provider: resumableMainAgentSession.provider,
        id: resumableMainAgentSession.id,
        providerHomeId: resumableMainAgentSession.providerHomeId,
      },
      providerHomeId: resumableMainAgentSession.providerHomeId,
    }
  }, [mustStartMain, resumableMainAgentSession, resumeMainAgent])

  const selectAgent = useCallback((agent: CliAgent) => {
    if (!agentsLoaded || agentLoadFailed || !settingsLoaded) return
    if (mustStartMain) {
      if (!settingsLoaded) return
      if (!lockStartClick()) return
      const resolvedWorkspace = resolveWorkspaceToStart(workspace, true, mainWorkspaceDefault)
      const resumeOptions = resumeStartOptions(agent)
      if (resolvedWorkspace) onStart(agent.command || agent.name, resolvedWorkspace, {
        ...(resumeOptions || {}),
        providerHomeId: resumeOptions?.providerHomeId || agent.launchDefaults?.homeId || 'default',
        ...(!resumeOptions && agent.capabilities?.supportsChat === true ? {
          agentRuntimeMode: runtimeChoiceForAgent(agent, preferredRuntimeRef.current),
        } : {}),
      })
      return
    }

    setSelectedAgent(agent)
    const configuredHomes = agentHomes[agent.name]
    const nextHomes = (Array.isArray(configuredHomes) ? configuredHomes : [])
      .slice()
      .sort((left, right) => (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER))
    const defaultHomeId = agent.launchDefaults?.homeId || 'default'
    setSelectedHomeId(nextHomes.some(home => home.id === defaultHomeId)
      ? defaultHomeId
      : (nextHomes[0]?.id || 'default'))
    setAgentRuntimeMode(runtimeChoiceForAgent(agent, preferredRuntimeRef.current))
    setHomeMenuOpen(false)
    workspaceTouchedRef.current = false
    setWorkspace(normalizeWorkspaceValue(initialWorkspace || ''))
    setDiscoveredWorkspaces([])
    setHistorySelection(-1)
    setStep('workspace')
  }, [agentHomes, agentsLoaded, agentLoadFailed, initialWorkspace, lockStartClick, mainWorkspaceDefault, mustStartMain, onStart, resumeStartOptions, settingsLoaded, workspace])

  const persistWorkspaceHistory = useCallback((nextWorkspace: string) => {
    const currentHistory = workspaceHistoryRef.current
    const nextHistory = buildWorkspaceHistory(nextWorkspace, currentHistory)
    if (
      nextHistory.length === currentHistory.length
      && nextHistory.every((entry, index) => entry === currentHistory[index])
    ) return

    workspaceHistoryRef.current = nextHistory
    setWorkspaceHistory(nextHistory)
    const lease = workspaceHistorySaveFenceRef.current.begin()
    const save = workspaceHistorySaveTailRef.current
      .catch(() => {})
      .then(async () => {
        const controller = new AbortController()
        const timeout = window.setTimeout(() => controller.abort(), WORKSPACE_HISTORY_SAVE_TIMEOUT_MS)
        const response = await fetch(appPath('/api/workspaces/recent'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace: nextWorkspace }),
          signal: controller.signal,
        }).catch(() => null).finally(() => window.clearTimeout(timeout))
        const data = response?.ok
          ? await response.json().catch(() => null) as { workspaceHistory?: string[] } | null
          : null
        workspaceHistorySaveSettledGenerationRef.current = lease.generation
        if (!lease.isCurrent()) return
        let savedHistory = data?.workspaceHistory
        if (!savedHistory) {
          const reconcileController = new AbortController()
          const reconcileTimeout = window.setTimeout(
            () => reconcileController.abort(),
            WORKSPACE_HISTORY_SAVE_TIMEOUT_MS,
          )
          const settingsResponse = await fetch(appPath('/api/settings'), {
            cache: 'no-store',
            signal: reconcileController.signal,
          }).catch(() => null).finally(() => window.clearTimeout(reconcileTimeout))
          const settingsData = settingsResponse?.ok
            ? await settingsResponse.json().catch(() => null) as { settings?: { workspaceHistory?: string[] } } | null
            : null
          if (!lease.isCurrent()) return
          savedHistory = settingsData?.settings?.workspaceHistory
        }
        if (!savedHistory) return
        const normalizedHistory = buildWorkspaceHistory(null, savedHistory)
        workspaceHistoryRef.current = normalizedHistory
        setWorkspaceHistory(normalizedHistory)
      })
    workspaceHistorySaveTailRef.current = save
  }, [])

  const startPreparedAgent = useCallback((resolvedWorkspace: string) => {
    if (!selectedAgent) return
    const rememberWorkspace = () => {
      if (!mustStartMain && shouldRememberWorkspace(resolvedWorkspace)) {
        persistWorkspaceHistory(resolvedWorkspace)
      }
    }

    const options = resumeStartOptions(selectedAgent)
    if (options) {
      onStart(selectedAgent.command || selectedAgent.name, resolvedWorkspace, { ...options, providerHomeId: selectedHomeId })
      rememberWorkspace()
      return
    }

    if (mustStartMain) {
      onStart(selectedAgent.command || selectedAgent.name, resolvedWorkspace, { providerHomeId: selectedHomeId })
      return
    }

    const merged = showWorkflowTaskFields
      ? mergeTaskWithWorkflow(taskText, workflowId)
      : { task: '', workflowTemplate: '' }
    onStart(selectedAgent.command || selectedAgent.name, resolvedWorkspace, {
      task: merged.task,
      workflowTemplate: merged.workflowTemplate,
      ...(initialCustomTitle ? { customTitle: initialCustomTitle } : {}),
      providerHomeId: selectedHomeId,
      ...(selectedAgent.capabilities?.supportsChat === true ? {
        agentRuntimeMode,
      } : {}),
    })
    rememberWorkspace()
  }, [
    selectedAgent,
    mustStartMain,
    persistWorkspaceHistory,
    resumeStartOptions,
    onStart,
    selectedHomeId,
    showWorkflowTaskFields,
    taskText,
    workflowId,
    initialCustomTitle,
    agentRuntimeMode,
  ])

  const confirm = useCallback(async () => {
    if (!selectedAgent || submitting) return

    const currentWorkspace = normalizeWorkspaceValue(inputRef.current?.value ?? workspace)
    const resolvedWorkspace = resolveWorkspaceToStart(currentWorkspace, mustStartMain, mainWorkspaceDefault)
    if (!resolvedWorkspace) {
      setWorkspaceRequired(true)
      inputRef.current?.focus()
      return
    }
    setWorkspaceRequired(false)
    if (!lockStartClick()) return

    if (mustStartMain || handoff) {
      await startPreparedAgent(resolvedWorkspace)
      return
    }

    try {
      const result = await prepareWorkspaceDirectory(resolvedWorkspace)
      if (result.status === 'ready') {
        await startPreparedAgent(result.workspace)
        return
      }
      setWorkspacePreparation({
        kind: result.status === 'missing' ? 'confirm' : 'error',
        workspace: result.workspace || resolvedWorkspace,
        code: result.code,
      })
    } catch {
      setWorkspacePreparation({ kind: 'error', workspace: resolvedWorkspace })
    }
  }, [
    selectedAgent,
    workspace,
    mustStartMain,
    mainWorkspaceDefault,
    lockStartClick,
    startPreparedAgent,
    handoff,
    submitting,
  ])

  const createWorkspaceAndStart = useCallback(async () => {
    if (!workspacePreparation || workspacePreparation.kind === 'creating') return
    const target = workspacePreparation.workspace
    setWorkspacePreparation({ kind: 'creating', workspace: target })
    try {
      const result = await prepareWorkspaceDirectory(target, true)
      if (result.status === 'created' || result.status === 'ready') {
        await startPreparedAgent(result.workspace)
        return
      }
      setWorkspacePreparation({ kind: 'error', workspace: result.workspace || target, code: result.code })
    } catch {
      setWorkspacePreparation({ kind: 'error', workspace: target })
    }
  }, [startPreparedAgent, workspacePreparation])

  const syncSelectionWithValue = useCallback((value: string) => {
    const normalizedValue = normalizeWorkspaceValue(value)
    setHistorySelection(workspaceOptions.findIndex(entry => entry === normalizedValue))
  }, [workspaceOptions])

  const selectWorkspaceHistory = useCallback((index: number) => {
    if (!workspaceOptions.length) return
    const normalizedIndex = ((index % workspaceOptions.length) + workspaceOptions.length) % workspaceOptions.length
    const nextValue = workspaceOptions[normalizedIndex] ?? ''

    workspaceTouchedRef.current = true
    setWorkspace(nextValue)
    setHistorySelection(normalizedIndex)
    requestAnimationFrame(() => {
      if (!inputRef.current) return
      if (isMobileViewport()) {
        inputRef.current.blur()
        return
      }
      inputRef.current.focus()
      inputRef.current.setSelectionRange(nextValue.length, nextValue.length)
    })
  }, [workspaceOptions])


  const homesForSelectedAgent = useMemo(() => {
    if (!selectedAgent) return []
    const configuredHomes = agentHomes[selectedAgent.name]
    const homes = (Array.isArray(configuredHomes) ? configuredHomes : [])
      .slice()
      .sort((left, right) => (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER))
    if (homes.length > 0) return homes
    return [{ id: 'default', path: `~/.${selectedAgent.name}` }]
  }, [agentHomes, selectedAgent])

  const selectedHome = useMemo(
    () => homesForSelectedAgent.find(home => home.id === selectedHomeId) ?? homesForSelectedAgent[0],
    [homesForSelectedAgent, selectedHomeId]
  )

  useEffect(() => {
    if (!settingsLoaded) return
    const current = homesForSelectedAgent || []
    if (current.length === 0) {
      setSelectedHomeId('default')
      return
    }
    if (!current.some(home => home.id === selectedHomeId)) {
      setSelectedHomeId(current[0]?.id || 'default')
    }
  }, [homesForSelectedAgent, selectedHomeId, settingsLoaded])

  useInteractionLayer({
    enabled: open && homeMenuOpen,
    elements: () => [homeMenuRef.current],
    onDismiss: () => setHomeMenuOpen(false),
    returnFocus: () => homeMenuTriggerRef.current,
  })

  const selectHome = useCallback((id: string) => {
    setSelectedHomeId(id)
    setHomeMenuOpen(false)
    requestAnimationFrame(() => homeMenuTriggerRef.current?.focus())
  }, [])

  const acceptWorkspacePathSuggestion = useCallback((index: number) => {
    const suggestion = workspacePathSuggestions[index]
    if (!suggestion) return false

    workspaceTouchedRef.current = true
    setWorkspace(suggestion.path)
    setHistorySelection(-1)
    setWorkspacePathSelection(-1)
    requestAnimationFrame(() => {
      if (!inputRef.current) return
      if (isMobileViewport()) {
        inputRef.current.blur()
        return
      }
      inputRef.current.focus()
      inputRef.current.setSelectionRange(suggestion.path.length, suggestion.path.length)
    })
    return true
  }, [workspacePathSuggestions])

  const moveWorkspacePathSelection = useCallback((direction: number) => {
    if (workspacePathSuggestions.length === 0) return false
    const nextIndex = workspacePathSelection === -1
      ? (direction > 0 ? 0 : workspacePathSuggestions.length - 1)
      : workspacePathSelection + direction
    const normalizedIndex = ((nextIndex % workspacePathSuggestions.length) + workspacePathSuggestions.length) % workspacePathSuggestions.length
    setWorkspacePathSelection(normalizedIndex)
    setHistorySelection(-1)
    return true
  }, [workspacePathSelection, workspacePathSuggestions])

  const moveWorkspaceHistorySelection = useCallback((direction: number) => {
    if (!workspaceOptions.length) return false

    const nextIndex = historySelection === -1
      ? (direction > 0 ? 0 : workspaceOptions.length - 1)
      : historySelection + direction
    selectWorkspaceHistory(nextIndex)
    return true
  }, [workspaceOptions, historySelection, selectWorkspaceHistory])

  const moveAgentListFocus = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const dialog = dialogRef.current
    if (!dialog) return

    const agentButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.agent-item:not(:disabled)'))
      .filter(element => element.offsetParent !== null)
    if (agentButtons.length === 0) return

    const activeIndex = agentButtons.indexOf(document.activeElement as HTMLButtonElement)
    const lastIndex = agentButtons.length - 1
    let nextIndex = activeIndex

    if (event.key === 'ArrowDown') {
      nextIndex = activeIndex === -1 ? 0 : (activeIndex + 1) % agentButtons.length
    } else if (event.key === 'ArrowUp') {
      nextIndex = activeIndex === -1 ? lastIndex : (activeIndex - 1 + agentButtons.length) % agentButtons.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = lastIndex
    } else {
      return
    }

    event.preventDefault()
    agentButtons[nextIndex]?.focus()
  }, [])

  const handleDialogKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (step === 'agent-list') moveAgentListFocus(event)
  }, [moveAgentListFocus, step])

  // Keyboard shortcuts for agent list
  const agentListShortcuts = agents.slice(0, 10).map((agent, i) => ({
    key: String(i < 9 ? i + 1 : 0),
    allowInOverlay: true,
    handler: () => selectAgent(agent),
  }))

  useKeyboard(
    agentListShortcuts,
    open && step === 'agent-list'
  )

  useModalFocusScope({
    open,
    dialogRef,
    dismissOnPointerOutside: false,
    escapeEnabled: step === 'agent-list' ? !mustStartMain : workspacePreparation?.kind !== 'creating',
    onEscape: () => {
      if (step === 'agent-list') {
        onClose()
      } else if (workspaceDirectoryBrowserOpen) {
        setWorkspaceDirectoryBrowserOpen(false)
        inputRef.current?.focus({ preventScroll: true })
      } else if (workspacePreparation) {
        setWorkspacePreparation(null)
        inputRef.current?.focus({ preventScroll: true })
      } else {
        setStep('agent-list')
      }
    },
  })

  if (!open) return null

  const codingAgents = agents.filter(a => a.category === 'coding')
  const otherAgents = agents.filter(a => a.category !== 'coding')

  return (
    <div className="dialog-overlay" data-testid="dialog-overlay">
      <div
        className="input-dialog fx-crt-panel"
        data-testid="input-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="input-dialog-title"
        ref={dialogRef}
        onKeyDown={handleDialogKeyDown}
      >
        <div className="dialog-header fx-crt-panel-compact">
          <div className="dialog-header-copy">
            <h3 id="input-dialog-title" className="dialog-header-title">
              {handoff ? copy.handoffAgent : mustStartMain ? copy.startMainAgent : copy.startNewAgent}
            </h3>
          </div>
          {!mustStartMain && (
            <button
              type="button"
              className="close-btn"
              data-testid="input-dialog-close"
              aria-label={copy.close}
              onClick={onClose}
            >
              <CloseGlyph />
            </button>
          )}
        </div>

        {handoff && (
          <div className="dialog-context" role="note">
            {handoffSourceName && <p data-testid="handoff-source-name">{copy.handoffFrom(handoffSourceName)}</p>}
            <p>{copy.handoffReadFirst}</p>
          </div>
        )}

        {workspaceDirectoryBrowserOpen && (
          <WorkspaceDirectoryBrowser
            copy={copy}
            initialPath={workspaceDirectoryBrowserInitialPath || workspace || workspaceOptions[0] || '~'}
            onCancel={() => {
              setWorkspaceDirectoryBrowserOpen(false)
              requestAnimationFrame(() => inputRef.current?.focus())
            }}
            onSelect={nextWorkspace => {
              workspaceTouchedRef.current = true
              setWorkspace(nextWorkspace)
              setHistorySelection(-1)
              setWorkspacePathSelection(-1)
              setWorkspaceDirectoryBrowserOpen(false)
              requestAnimationFrame(() => {
                inputRef.current?.focus()
                inputRef.current?.setSelectionRange(nextWorkspace.length, nextWorkspace.length)
              })
            }}
          />
        )}

        {!workspaceDirectoryBrowserOpen && step === 'agent-list' && (
          <div className="agent-list">
            {!agentsLoaded && (
              <div className="agent-list-status fx-crt-panel" data-testid="agent-list-status">
                <span className="agent-list-spinner" aria-hidden="true" />
                <span>{copy.loadingAgents}</span>
              </div>
            )}
            {agentsLoaded && agentLoadFailed && (
              <div className="agent-list-status fx-crt-panel" data-testid="agent-list-status">
                {copy.agentListUnavailable}
              </div>
            )}
            {agentsLoaded && !agentLoadFailed && codingAgents.length === 0 && otherAgents.length === 0 && (
              <div className="agent-list-status fx-crt-panel" data-testid="agent-list-status">
                {copy.noSupportedAgentsFound}
              </div>
            )}
            {mustStartMain && resumableMainAgentSession && (
              <label className="main-agent-resume-option fx-crt-panel" data-testid="main-agent-resume-option">
                <input
                  type="checkbox"
                  data-testid="main-agent-resume-toggle"
                  checked={resumeMainAgent}
                  onChange={event => setResumeMainAgent(event.target.checked)}
                />
                <span className="main-agent-resume-copy">
                  <span className="main-agent-resume-title">{copy.resumePreviousMainAgent}</span>
                  <span className="main-agent-resume-detail">{mainAgentResumeLabel(resumableMainAgentSession, copy)}</span>
                </span>
              </label>
            )}
            {codingAgents.length > 0 && (
              <div className="agent-group">
                <div className="group-label">{copy.codingAgents}</div>
                {codingAgents.map((agent, i) => (
                  <button
                    key={agent.name}
                    className="agent-item fx-crt-panel"
                    data-testid={`agent-option-${agent.name}`}
                    disabled={!agentsLoaded || agentLoadFailed || !settingsLoaded || (mustStartMain && startClickLocked)}
                    onClick={() => selectAgent(agent)}
                  >
                    <AgentLaunchIcon name={agent.name} />
                    <span className="key-hint-badge">{i < 9 ? i + 1 : 0}</span>
                    <span className="agent-item-copy">
                      <span className="agent-item-name">{agentDisplayName(agent.name)}</span>
                      <span className="agent-item-desc">{agent.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {otherAgents.length > 0 && (
              <div className="agent-group">
                <div className="group-label">{copy.otherAgents}</div>
                {otherAgents.map((agent, i) => {
                  const globalIndex = codingAgents.length + i
                  return (
                    <button
                      key={agent.name}
                      className="agent-item fx-crt-panel"
                      data-testid={`agent-option-${agent.name}`}
                      disabled={!agentsLoaded || agentLoadFailed || !settingsLoaded || (mustStartMain && startClickLocked)}
                      onClick={() => selectAgent(agent)}
                    >
                      <AgentLaunchIcon name={agent.name} />
                      <span className="key-hint-badge">
                        {globalIndex < 9 ? globalIndex + 1 : 0}
                      </span>
                      <span className="agent-item-copy">
                        <span className="agent-item-name">{agentDisplayName(agent.name)}</span>
                        <span className="agent-item-desc">{agent.description}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {!workspaceDirectoryBrowserOpen && step === 'workspace' && selectedAgent && (
          <div className="workspace-input" data-testid="workspace-step">
            {(homesForSelectedAgent?.length ?? 0) > 1 && (
              <div className="workspace-home-field" ref={homeMenuRef}>
                <p className="workspace-field-copy">{agentDisplayName(selectedAgent.name)} Home</p>
                <button
                  ref={homeMenuTriggerRef}
                  type="button"
                  className="workspace-home-trigger"
                  data-testid="agent-home-select"
                  aria-label={`${agentDisplayName(selectedAgent.name)} home`}
                  aria-expanded={homeMenuOpen}
                  aria-controls="agent-home-options"
                  disabled={submitting}
                  onClick={() => setHomeMenuOpen(open => !open)}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                    event.preventDefault()
                    setHomeMenuOpen(true)
                    requestAnimationFrame(() => {
                      const selector = event.key === 'ArrowDown'
                        ? '[data-home-option]:first-child'
                        : '[data-home-option]:last-child'
                      homeMenuRef.current?.querySelector<HTMLButtonElement>(selector)?.focus()
                    })
                  }}
                >
                  <span className="workspace-home-trigger-copy">
                    <strong>{selectedHome?.id || 'default'}</strong>
                    <span>{formatWorkspaceForDisplay(selectedHome?.path || '')}</span>
                  </span>
                  <ChevronDownGlyph />
                </button>
                {homeMenuOpen && (
                  <div
                    className="workspace-home-menu"
                    id="agent-home-options"
                    data-testid="agent-home-menu"
                    role="listbox"
                    aria-label={`${agentDisplayName(selectedAgent.name)} home`}
                  >
                    {homesForSelectedAgent.map(home => {
                      const selected = home.id === selectedHomeId
                      return (
                        <button
                          key={home.id}
                          type="button"
                          className={`workspace-home-option ${selected ? 'selected' : ''}`}
                          data-testid="agent-home-option"
                          data-home-option
                          role="option"
                          aria-selected={selected}
                          onClick={() => selectHome(home.id)}
                        >
                          <CheckGlyph className="workspace-home-option-check" />
                          <span className="workspace-home-option-copy">
                            <strong>{home.id}</strong>
                            <span>{formatWorkspaceForDisplay(home.path)}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {selectedAgent.capabilities?.supportsChat === true && selectedAgent.capabilities?.supportsTerminal !== false && (
              <div className="workspace-runtime-field" data-testid="agent-runtime-mode">
                <p className="workspace-field-copy">{copy.agentRuntimeLabel(agentDisplayName(selectedAgent.name))}</p>
                <div className="workspace-runtime-options" role="group" aria-label={copy.agentRuntimeLabel(agentDisplayName(selectedAgent.name))}>
                  <button type="button" disabled={submitting} className={agentRuntimeMode === 'chat' ? 'active' : ''} aria-pressed={agentRuntimeMode === 'chat'} onClick={() => chooseRuntimeMode('chat')}>Chat</button>
                  <button type="button" disabled={submitting} className={agentRuntimeMode === 'terminal' ? 'active' : ''} aria-pressed={agentRuntimeMode === 'terminal'} onClick={() => chooseRuntimeMode('terminal')}>Terminal</button>
                </div>
              </div>
            )}
            <p className="workspace-field-copy">{handoff ? copy.handoffWorkspace : copy.workspace}</p>
            <div className="workspace-path-field">
              <input
                ref={inputRef}
                data-testid="workspace-input"
                type="text"
                aria-invalid={workspaceRequired || undefined}
                aria-describedby={workspaceRequired ? "workspace-required-error" : undefined}
                value={workspace}
                onFocus={() => syncSelectionWithValue(workspace)}
                onChange={e => {
                  setWorkspaceRequired(false)
                  const nextValue = e.target.value
                  workspaceTouchedRef.current = true
                  setWorkspacePreparation(null)
                  setWorkspace(nextValue)
                  syncSelectionWithValue(nextValue)
                }}
                onKeyDown={e => {
                  if (handoff) return
                  if (e.key === 'ArrowDown') {
                    if (workspacePathSuggestions.length > 0 && moveWorkspacePathSelection(1)) {
                      e.preventDefault()
                      return
                    }
                    if (moveWorkspaceHistorySelection(1)) {
                      e.preventDefault()
                    }
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    if (workspacePathSuggestions.length > 0 && moveWorkspacePathSelection(-1)) {
                      e.preventDefault()
                      return
                    }
                    if (moveWorkspaceHistorySelection(-1)) {
                      e.preventDefault()
                    }
                    return
                  }
                  if (e.key === 'Tab' && workspacePathSuggestions.length > 0) {
                    if (acceptWorkspacePathSuggestion(workspacePathSelection === -1 ? 0 : workspacePathSelection)) {
                      e.preventDefault()
                    }
                    return
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (workspacePathSelection !== -1 && acceptWorkspacePathSuggestion(workspacePathSelection)) {
                      return
                    }
                    void confirm()
                  }
                }}
                placeholder={copy.workspacePathPlaceholder}
                name="workspace-path"
                inputMode="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="go"
                data-lpignore="true"
                data-1p-ignore="true"
                data-bwignore="true"
                data-form-type="other"
                readOnly={handoff}
                disabled={workspacePreparation !== null}
              />
              {!handoff && <button
                type="button"
                className="workspace-directory-picker"
                data-testid="workspace-directory-picker"
                aria-label={copy.chooseWorkspaceDirectory}
                title={copy.chooseWorkspaceDirectory}
                disabled={workspacePreparation !== null}
                onClick={() => {
                  setWorkspaceDirectoryBrowserInitialPath(
                    normalizeWorkspaceValue(inputRef.current?.value || workspace || workspaceOptions[0] || '~'),
                  )
                  setWorkspaceDirectoryBrowserOpen(true)
                }}
              >
                <FolderGlyph />
              </button>}
            </div>
            {workspacePreparation ? (
              <div
                className={`workspace-directory-prompt ${workspacePreparation.kind === 'error' ? 'error' : ''}`}
                data-testid="workspace-directory-prompt"
                role="alertdialog"
                aria-labelledby="workspace-directory-prompt-title"
                aria-describedby="workspace-directory-prompt-description"
              >
                <div className="workspace-directory-prompt-icon" aria-hidden="true">
                  {workspacePreparation.kind === 'error' ? <ErrorGlyph /> : <PlusGlyph />}
                </div>
                <div className="workspace-directory-prompt-copy">
                  <h4 id="workspace-directory-prompt-title">
                    {workspacePreparation.kind === 'error' ? copy.workspaceCreateFailedTitle : copy.workspaceMissingTitle}
                  </h4>
                  <p id="workspace-directory-prompt-description">
                    {workspacePreparation.kind === 'error'
                      ? workspacePreparation.code === 'workspace-create-forbidden'
                        ? copy.workspaceCreateForbiddenDescription
                        : copy.workspaceCreateFailedDescription
                      : copy.workspaceMissingDescription}
                  </p>
                  <code>{formatWorkspaceForDisplay(workspacePreparation.workspace)}</code>
                </div>
                <div className="workspace-directory-prompt-actions">
                  {workspacePreparation.kind === 'error' ? (
                    <button
                      ref={workspacePromptPrimaryRef}
                      type="button"
                      data-testid="workspace-directory-back"
                      onClick={() => {
                        setWorkspacePreparation(null)
                        requestAnimationFrame(() => inputRef.current?.focus())
                      }}
                    >
                      {copy.returnToWorkspace}
                    </button>
                  ) : (
                    <>
                      <button
                        ref={workspacePromptPrimaryRef}
                        type="button"
                        data-testid="workspace-directory-create"
                        disabled={workspacePreparation.kind === 'creating'}
                        onClick={() => void createWorkspaceAndStart()}
                      >
                        {workspacePreparation.kind === 'creating' ? copy.workspaceCreating : copy.workspaceCreateAndStart}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        data-testid="workspace-directory-cancel"
                        disabled={workspacePreparation.kind === 'creating'}
                        onClick={() => {
                          setWorkspacePreparation(null)
                          requestAnimationFrame(() => inputRef.current?.focus())
                        }}
                      >
                        {copy.back}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : !handoff && workspacePathSuggestions.length > 0 && (
              <div
                ref={workspacePathSuggestionsRef}
                className="workspace-path-suggestions fx-crt-panel"
                data-testid="workspace-path-suggestions"
                role="listbox"
              >
                {workspacePathSuggestions.map((suggestion, index) => (
                  <button
                    key={suggestion.path}
                    type="button"
                    className={`workspace-path-suggestion ${index === workspacePathSelection ? 'active' : ''}`}
                    data-testid="workspace-path-suggestion"
                    role="option"
                    aria-selected={index === workspacePathSelection}
                    onMouseDown={(event) => {
                      event.preventDefault()
                      acceptWorkspacePathSuggestion(index)
                    }}
                  >
                    <span className="workspace-path-suggestion-name">{suggestion.name}</span>
                    <span className="workspace-path-suggestion-path">{formatWorkspaceForDisplay(suggestion.path)}</span>
                  </button>
                ))}
              </div>
            )}
            {!mustStartMain && showWorkflowTaskFields && (
              <>
                <p className="workspace-field-copy">Workflow:</p>
                <CodeSelect
                  ariaLabel="Workflow template"
                  className="workflow-select"
                  triggerClassName="fx-crt-panel"
                  testId="workflow-template-select"
                  value={workflowId}
                  options={WORKFLOW_TEMPLATE_OPTIONS.map(option => ({
                    value: option.id,
                    label: option.label,
                  }))}
                  onChange={setWorkflowId}
                />
                <p className="workspace-field-copy">Task (optional):</p>
                <textarea
                  className="task-input fx-crt-panel"
                  data-testid="task-input"
                  value={taskText}
                  onChange={e => setTaskText(e.target.value)}
                  placeholder="Describe what this agent should focus on"
                  rows={4}
                  name="agent-task"
                  inputMode="text"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                />
              </>
            )}
            {!workspacePreparation && workspaceOptions.length > 0 && (
              <div
                className="workspace-history fx-crt-panel"
                data-testid="workspace-history"
              >
                <div className="workspace-history-header">
                  <span>{copy.recentWorkspacesLower}</span>
                  <span className="hint" aria-hidden="true">
                    <ArrowUpGlyph />
                    <ArrowDownGlyph />
                  </span>
                </div>
                <div className="workspace-history-list">
                  {workspaceOptions.map((entry, index) => (
                    <button
                      key={entry}
                      type="button"
                      className={`workspace-history-item ${index === historySelection ? 'active' : ''}`}
                      data-testid="workspace-history-item"
                      onMouseDown={(event) => {
                        event.preventDefault()
                        selectWorkspaceHistory(index)
                      }}
                    >
                      <span className="workspace-history-index">{index + 1}</span>
                      <span className="workspace-history-path">{formatWorkspaceForDisplay(entry)}</span>
                      {index === 0 && entry === workspaceHistory[0] && <span className="workspace-history-badge">{copy.latest}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {workspaceRequired && <div id="workspace-required-error" className="input-dialog-start-error" role="alert">{copy.workspaceRequired}</div>}
            {!workspacePreparation && startError ? (
              <div className="input-dialog-start-error" data-testid="input-dialog-start-error" role="alert">
                <ErrorGlyph aria-hidden="true" />
                <span>{startError}</span>
              </div>
            ) : null}
            {!workspacePreparation && <div className="workspace-actions">
              <button
                type="button"
                data-testid="workspace-start"
                aria-label={handoff ? copy.handoffAgent : copy.start}
                disabled={startClickLocked || submitting}
                onClick={() => void confirm()}
              >
                {handoff ? submitting ? copy.handingOff : copy.handoffAgent : submitting ? copy.starting : copy.start}
              </button>
              <button
                type="button"
                data-testid="workspace-back"
                disabled={submitting}
                aria-label={copy.back}
                onClick={() => setStep('agent-list')}
              >
                {copy.back}
              </button>
            </div>}
          </div>
        )}
      </div>
    </div>
  )
}
