import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { CheckGlyph, ChevronDownGlyph, SpeedGlyph } from '@/components/IconGlyphs'
import {
  groupOrchestratorMatrixRows,
  isQuantumElementCatalog,
  ModelMatrixQuantumScope,
  resolveEffortTier,
  resolveQuantumScopeState,
} from './ModelMatrixQuantumScope'

const REASONING_ORDER_RANK: Record<string, number> = {
  none: 0,
  off: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  med: 3,
  default: 3,
  high: 4,
  xhigh: 5,
  extra: 5,
  max: 6,
  ultra: 7,
}

function reasoningRank(value: string): number {
  const rank = REASONING_ORDER_RANK[value.trim().toLowerCase()]
  return rank === undefined ? Number.POSITIVE_INFINITY : rank
}

function buildHeaderReasoning(rows: Array<{ reasoning: ModelMatrixReasoningOption[] }>): ModelMatrixReasoningOption[] {
  const seen = new Map<string, { option: ModelMatrixReasoningOption; order: number }>()
  let order = 0
  for (const row of rows) {
    for (const option of row.reasoning) {
      if (!seen.has(option.value)) {
        seen.set(option.value, { option, order: order++ })
      }
    }
  }
  return [...seen.values()]
    .sort((a, b) => {
      const rankDiff = reasoningRank(a.option.value) - reasoningRank(b.option.value)
      return rankDiff !== 0 ? rankDiff : a.order - b.order
    })
    .map(entry => entry.option)
}

function pickNearestReasoningOption(
  options: ModelMatrixReasoningOption[],
  desiredValue: string,
): ModelMatrixReasoningOption | undefined {
  if (options.length === 0) return undefined
  const exact = options.find(option => option.value === desiredValue)
  if (exact) return exact
  const desiredRank = reasoningRank(desiredValue)
  if (Number.isFinite(desiredRank)) {
    let best = options[0]
    let bestDistance = Number.POSITIVE_INFINITY
    for (const option of options) {
      const rank = reasoningRank(option.value)
      if (!Number.isFinite(rank)) continue
      const distance = Math.abs(rank - desiredRank)
      if (distance < bestDistance) {
        bestDistance = distance
        best = option
      }
    }
    return best
  }
  return options[options.length - 1]
}

function maxTierForRow(options: ModelMatrixReasoningOption[]): 0 | 1 | 2 | 3 | undefined {
  if (options.length === 0) return undefined
  let maxTier: 0 | 1 | 2 | 3 = 0
  options.forEach((option, index) => {
    const tier = resolveEffortTier(option.value, index, options.length)
    if (tier > maxTier) maxTier = tier
  })
  return maxTier
}

export interface ModelMatrixReasoningOption {
  value: string
  label: string
}

// These are explicit choices, never candidates for the nearest ordinary effort.
export function isSpecialEffort(value: string) {
  return value === 'ultra' || value === 'persistent'
}

function isMatrixStep(option: ModelMatrixReasoningOption) {
  return !isSpecialEffort(option.value)
}

export interface ModelMatrixModelOption {
  value: string
  label: string
  reasoning: ModelMatrixReasoningOption[]
  hasModelConfig?: boolean
}

interface MatrixFamilyModel extends ModelMatrixModelOption {
  variant: 'astra' | 'sol' | 'terra' | 'luna' | 'neutral'
  shortLabel: string
}

interface MatrixSelection {
  row: number
  column: number
  x?: number
  y?: number
}

interface MatrixPointerGesture {
  pointerId: number
  startX: number
  startY: number
  dragged: boolean
}

const MATRIX_DRAG_THRESHOLD = 4
const MATRIX_STAGE_TRANSITION_MS = 240

const INFINITY_PATH = 'M3 7A4.5 4.5 0 0 1 7.5 2.5C12.5 2.5 17.5 11.5 22.5 11.5'
  + 'A4.5 4.5 0 0 0 27 7A4.5 4.5 0 0 0 22.5 2.5C17.5 2.5 12.5 11.5 7.5 11.5A4.5 4.5 0 0 1 3 7Z'

// Overlapping strokes feather the ink along the curve, including the crossover.
const inkBands = Array.from({ length: 12 }, (_, i) => {
  const inset = i * 2.5
  return `0 ${inset} ${60 - 2 * inset} ${40 + inset}`
})

function PersistentLoop({ active = false }: { active?: boolean }) {
  return (
    <svg viewBox="0 0 30 14" width="20" height="10" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d={INFINITY_PATH} strokeOpacity={active ? .42 : 1} />
      {active && (
        <g className="code-persistent-trace" strokeOpacity=".19">
          {inkBands.map(dash => <path key={dash} d={INFINITY_PATH} pathLength="100" strokeDasharray={dash} />)}
        </g>
      )}
    </svg>
  )
}

export function ComposerSpeedIndicator({ label }: { label?: string }) {
  return (
    <span className={`code-composer-speed-active ${label ? 'has-label' : ''}`} aria-hidden="true">
      <SpeedGlyph />
      {label}
    </span>
  )
}

function compactMatrixModelLabel(label: string, keepParenthetical = false) {
  const trimmed = label.trim()
  const normalized = keepParenthetical
    ? trimmed.replace(/\(\s*(?:gemini|gpt|claude)[-\s]+(?:\d+(?:\.\d+)?[-\s]+)?/i, '(')
    : trimmed.replace(/\s*\([^)]*\)$/, '')
  return normalized
    .replace(/^(?:gpt|gemini|claude)[-\s]+/i, '')
    .trim()
}

export function modelMatrixFamily(models: ModelMatrixModelOption[], currentModel: string) {
  // Inventory and ordering belong to the provider. Identity colors must never
  // become an allowlist or restrict the picker to the current model generation.
  const rows: MatrixFamilyModel[] = models
    .filter(model => (
      model.reasoning.some(isMatrixStep)
      || /\borchestrator\b/i.test(model.label)
    ))
    .map(model => {
      const suffix = model.value.match(/[-\s](astra|sol|terra|luna)$/i)?.[1]?.toLowerCase()
      const variant = suffix === 'astra' || suffix === 'sol' || suffix === 'terra' || suffix === 'luna'
        ? suffix : 'neutral'
      return {
        ...model,
        variant,
        shortLabel: compactMatrixModelLabel(model.label) || model.value,
      }
    })
  const labelCounts = new Map<string, number>()
  for (const row of rows) {
    labelCounts.set(row.shortLabel, (labelCounts.get(row.shortLabel) ?? 0) + 1)
  }
  for (const row of rows) {
    if ((labelCounts.get(row.shortLabel) ?? 0) > 1) {
      row.shortLabel = compactMatrixModelLabel(row.label, true) || row.value
    }
  }
  const reasoningRowCount = rows.filter(model => model.reasoning.some(isMatrixStep)).length
  const active = rows.find(model => model.value === currentModel)
  return active && (reasoningRowCount >= 2 || active.reasoning.some(option => option.value === 'persistent')) ? rows : null
}

function MatrixRocker({
  label,
  active,
  disabled,
  unavailable,
  unavailableReason,
  onChange,
}: {
  label: string
  active: boolean
  disabled?: boolean
  unavailable?: boolean
  unavailableReason?: string
  onChange: (active: boolean) => void
}) {
  const [kicking, setKicking] = useState(false)
  const kickTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (kickTimerRef.current !== null) window.clearTimeout(kickTimerRef.current)
  }, [])

  function startLandingKick() {
    if (kickTimerRef.current !== null) window.clearTimeout(kickTimerRef.current)
    setKicking(true)
    // Reduced-motion disables the CSS animation, so keep a timeout fallback
    // that always clears the transient impact class.
    kickTimerRef.current = window.setTimeout(() => {
      kickTimerRef.current = null
      setKicking(false)
    }, 650)
  }

  return (
    <div
      className={`code-model-matrix-rocker is-ultra ${active ? 'is-active' : ''} ${unavailable ? 'is-disabled' : ''}`}
      title={unavailable ? unavailableReason : undefined}
    >
      <span>{label}</span>
      <button
        type="button"
        className="code-model-matrix-rocker-button"
        disabled={disabled || unavailable}
        aria-label={unavailable && unavailableReason ? `Ultra reasoning unavailable: ${unavailableReason}` : 'Ultra reasoning'}
        aria-pressed={active}
        onClick={() => {
          if (!active) startLandingKick()
          onChange(!active)
        }}
      >
        <span className={`code-model-matrix-rocker-control ${kicking ? 'is-kicked' : ''}`} aria-hidden="true">
          <span className="code-model-matrix-rocker-slot">
            <span className="code-model-matrix-rocker-energy" />
          </span>
          <span className="code-model-matrix-rocker-knob-position">
            <span className={`code-model-matrix-rocker-knob ${kicking ? 'is-kicked' : ''}`} />
          </span>
        </span>
      </button>
    </div>
  )
}

function FastBoost({
  active,
  available,
  disabled,
  unavailableReason,
  onChange,
}: {
  active: boolean
  available: boolean
  disabled?: boolean
  unavailableReason?: string
  onChange: (active: boolean) => void
}) {
  const [kicking, setKicking] = useState(false)
  const unavailable = !available
  const interactionDisabled = disabled || unavailable
  return (
    <button
      type="button"
      className={`code-model-matrix-fast ${active ? 'is-active' : ''} ${unavailable ? 'is-disabled' : ''}`}
      aria-label={unavailable && unavailableReason ? `Fast mode unavailable: ${unavailableReason}` : 'Fast mode'}
      title={unavailable ? unavailableReason : undefined}
      aria-pressed={active}
      aria-disabled={interactionDisabled}
      disabled={interactionDisabled}
      onClick={() => {
        setKicking(true)
        onChange(!active)
      }}
    >
      <span
        className={`code-model-matrix-fast-bolt ${kicking ? 'is-kicked' : ''}`}
        aria-hidden="true"
        onAnimationEnd={() => setKicking(false)}
      >
        <SpeedGlyph />
      </span>
      <span>Fast</span>
      <small>{available ? (active ? 'ON' : 'OFF') : '—'}</small>
    </button>
  )
}

export function ModelMatrixPicker({
  models,
  currentModel,
  currentReasoning,
  rememberedReasoning,
  persistentHelp,
  updating,
  fastAvailable,
  fast,
  disabled,
  language,
  onSelect,
  onFastChange,
  serviceTiers,
  advanced,
}: {
  models: ModelMatrixModelOption[]
  currentModel: string
  currentReasoning: string
  rememberedReasoning?: Map<string, string>
  persistentHelp?: (model: ModelMatrixModelOption) => ReactNode
  updating?: boolean
  fastAvailable: boolean
  fast: boolean
  disabled?: boolean
  language?: 'en' | 'zh'
  onSelect: (model: string, reasoning: string) => void
  onFastChange: (fast: boolean) => void
  serviceTiers?: {
    label: string
    value: string
    options: Array<{ value: string; label: string }>
    onChange: (value: string) => void
  }
  advanced: ReactNode
}) {
  const family = modelMatrixFamily(models, currentModel)
  const groupedCatalog = family ? groupOrchestratorMatrixRows(family) : null
  const hasOrchestrator = Boolean(groupedCatalog?.hasOrchestrator)
  const hasQuantumScope = Boolean(family && isQuantumElementCatalog(family))
  const hasSpecialEffort = family?.some(model => model.reasoning.some(option => isSpecialEffort(option.value)))
  const supportsPersistent = family?.some(model => model.reasoning.some(option => option.value === 'persistent'))
  const showBoostControls = !hasQuantumScope || hasSpecialEffort || fastAvailable
  const resolvedLanguage: 'en' | 'zh' = language
    ?? (family?.some(model => model.reasoning.some(option => /[\u4e00-\u9fff]/.test(option.label))) ? 'zh' : 'en')
  const serviceTierCount = serviceTiers?.options.length ?? 0
  const currentFamilyModel = family?.find(model => model.value === currentModel)
  const matrixSupportsCurrent = Boolean(
    currentFamilyModel
    && (
      currentFamilyModel.reasoning.length === 0
      || currentFamilyModel.reasoning.some(option => option.value === currentReasoning)
    )
  )
  const [helpModel, setHelpModel] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(!matrixSupportsCurrent)
  const [dragSelection, setDragSelection] = useState<MatrixSelection | null>(null)
  const [hoverSelection, setHoverSelection] = useState<MatrixSelection | null>(null)
  const [pendingProfile, setPendingProfile] = useState<{ model: string; reasoning: string; startedAt: number } | null>(null)
  const [pendingFast, setPendingFast] = useState<{ value: boolean; startedAt: number } | null>(null)
  const familyAvailableRef = useRef(Boolean(family))
  const localRememberedReasoningRef = useRef(new Map<string, string>())
  const rememberedMap = rememberedReasoning ?? localRememberedReasoningRef.current
  const previousUpdatingRef = useRef(Boolean(updating))
  const pointerGestureRef = useRef<MatrixPointerGesture | null>(null)
  const queuedDragSelectionRef = useRef<MatrixSelection | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const matrixStageRef = useRef<HTMLDivElement | null>(null)
  const matrixPanelRef = useRef<HTMLDivElement | null>(null)
  const advancedPanelRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const pendingKeyboardFocusRef = useRef<string | null>(null)
  const previousStageHeightRef = useRef<number | null>(null)
  const stageAnimationFrameRef = useRef<number | null>(null)
  const stageAnimationTimerRef = useRef<number | null>(null)

  const hasFamily = Boolean(family)
  useEffect(() => {
    const becameAvailable = !familyAvailableRef.current && hasFamily
    familyAvailableRef.current = hasFamily
    if (becameAvailable && matrixSupportsCurrent) {
      previousStageHeightRef.current = matrixStageRef.current?.getBoundingClientRect().height ?? null
      setAdvancedOpen(false)
    }
  }, [hasFamily, matrixSupportsCurrent])

  const pendingReasoningUnsupported = Boolean(
    pendingProfile
    && currentFamilyModel
    && pendingProfile.reasoning
    && !currentFamilyModel.reasoning.some(option => option.value === pendingProfile.reasoning)
  )

  useEffect(() => {
    const settledUpdating = previousUpdatingRef.current && !updating
    previousUpdatingRef.current = Boolean(updating)
    if (settledUpdating && pendingKeyboardFocusRef.current) {
      const selector = pendingKeyboardFocusRef.current
      pendingKeyboardFocusRef.current = null
      window.requestAnimationFrame(() => {
        const button = surfaceRef.current?.querySelector<HTMLButtonElement>(selector)
        if (button && !button.disabled) button.focus({ preventScroll: true })
      })
    }
    if (!pendingProfile) return undefined
    if (
      settledUpdating
      || (
        currentModel === pendingProfile.model
        && (
          currentReasoning === pendingProfile.reasoning
          || !pendingProfile.reasoning
          || pendingReasoningUnsupported
        )
      )
    ) {
      setPendingProfile(null)
      return undefined
    }
    const remaining = Math.max(0, pendingProfile.startedAt + 5000 - Date.now())
    const timeout = window.setTimeout(() => setPendingProfile(null), remaining)
    return () => window.clearTimeout(timeout)
  }, [currentModel, currentReasoning, pendingProfile, pendingReasoningUnsupported, updating])

  useEffect(() => {
    if (pendingFast === null) return undefined
    if (!fastAvailable || fast === pendingFast.value) {
      setPendingFast(null)
      return undefined
    }
    const remaining = Math.max(0, pendingFast.startedAt + 5000 - Date.now())
    const timeout = window.setTimeout(() => setPendingFast(null), remaining)
    return () => window.clearTimeout(timeout)
  }, [fast, fastAvailable, pendingFast])

  useEffect(() => () => {
    if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current)
    if (stageAnimationFrameRef.current !== null) window.cancelAnimationFrame(stageAnimationFrameRef.current)
    if (stageAnimationTimerRef.current !== null) window.clearTimeout(stageAnimationTimerRef.current)
  }, [])

  useEffect(() => {
    if (advancedOpen || disabled || !hasQuantumScope) setHoverSelection(null)
  }, [advancedOpen, disabled, hasQuantumScope])

  useLayoutEffect(() => {
    const stage = matrixStageRef.current
    const activePanel = advancedOpen ? advancedPanelRef.current : matrixPanelRef.current
    const fromHeight = previousStageHeightRef.current
    previousStageHeightRef.current = null
    if (!stage || !activePanel) return

    if (stageAnimationFrameRef.current !== null) window.cancelAnimationFrame(stageAnimationFrameRef.current)
    if (stageAnimationTimerRef.current !== null) window.clearTimeout(stageAnimationTimerRef.current)
    stageAnimationFrameRef.current = null
    stageAnimationTimerRef.current = null

    const syncStageHeight = () => {
      if (stageAnimationTimerRef.current !== null) return
      const nextHeight = activePanel.getBoundingClientRect().height
      if (nextHeight > 0) stage.style.height = `${nextHeight}px`
    }

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(syncStageHeight)
      : null
    resizeObserver?.observe(activePanel)

    const toHeight = activePanel.getBoundingClientRect().height
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (fromHeight === null || reducedMotion || Math.abs(fromHeight - toHeight) < 1) {
      stage.style.height = `${toHeight}px`
      stage.style.overflow = advancedOpen ? 'visible' : 'clip'
      window.addEventListener('resize', syncStageHeight)
      return () => {
        resizeObserver?.disconnect()
        window.removeEventListener('resize', syncStageHeight)
      }
    }

    stage.style.height = `${fromHeight}px`
    stage.style.overflow = 'hidden'
    // Force the captured height to become the transition's starting frame.
    void stage.offsetHeight
    stageAnimationFrameRef.current = window.requestAnimationFrame(() => {
      stage.style.height = `${toHeight}px`
      stageAnimationFrameRef.current = null
    })
    stageAnimationTimerRef.current = window.setTimeout(() => {
      stage.style.height = `${toHeight}px`
      stage.style.overflow = advancedOpen ? 'visible' : 'clip'
      stageAnimationTimerRef.current = null
    }, MATRIX_STAGE_TRANSITION_MS + 40)
    window.addEventListener('resize', syncStageHeight)
    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', syncStageHeight)
    }
  }, [advancedOpen, groupedCatalog?.rows.length, serviceTierCount, hasQuantumScope, showBoostControls, hasOrchestrator])

  if (!family || !groupedCatalog) return advanced

  const current = family.find(model => model.value === currentModel) ?? family[0]!
  const reasoning = current.reasoning.filter(isMatrixStep)
  if (reasoning.some(option => option.value === currentReasoning)) {
    rememberedMap.set(current.value, currentReasoning)
  }
  function baseEffort(model: MatrixFamilyModel) {
    const steps = model.reasoning.filter(isMatrixStep)
    return steps.find(option => option.value === rememberedMap.get(model.value))?.value
      ?? steps[steps.length - 1]?.value ?? ''
  }
  const effectiveReasoning = isSpecialEffort(currentReasoning) ? baseEffort(current) : currentReasoning
  const currentReasoningIndex = Math.max(0, reasoning.findIndex(option => option.value === effectiveReasoning))
  const currentReasoningLabel = current.reasoning.find(option => option.value === currentReasoning)?.label || currentReasoning

  function selectCell(model: MatrixFamilyModel, effort: string) {
    if (disabled) return
    setHelpModel(null)
    setPendingProfile({ model: model.value, reasoning: effort, startedAt: Date.now() })
    if (effort && !isSpecialEffort(effort)) rememberedMap.set(model.value, effort)
    onSelect(model.value, effort)
  }

  function formatCurrentCaption(label: string, effortLabel: string) {
    return effortLabel ? `${label} · ${effortLabel}` : label
  }

  const activeModelValue = pendingProfile?.model ?? currentModel
  const activeGroup = groupedCatalog.rows.find(group => (
    group.base?.value === activeModelValue || group.orchestrator?.value === activeModelValue
  )) ?? groupedCatalog.rows[0]!
  const orchestratorActive = Boolean(hasOrchestrator && activeGroup.orchestrator?.value === activeModelValue)

  const matrixRows = groupedCatalog.rows.map(group => {
    const model = (orchestratorActive && group.orchestrator)
      ? group.orchestrator
      : (group.base ?? group.orchestrator!)
    return {
      id: group.id,
      shortLabel: group.shortLabel,
      base: group.base,
      orchestrator: group.orchestrator,
      model,
      reasoning: model.reasoning.filter(isMatrixStep),
    }
  })
  const headerReasoning = buildHeaderReasoning(matrixRows)
  const headerColumnCount = Math.max(1, headerReasoning.length)
  const headerColumnIndex = (option: ModelMatrixReasoningOption, fallbackIndex: number) => {
    const idx = headerReasoning.findIndex(candidate => candidate.value === option.value)
    return idx >= 0 ? idx : fallbackIndex
  }
  const selectedRow = Math.max(0, matrixRows.findIndex(row => (
    row.base?.value === currentModel || row.orchestrator?.value === currentModel
  )))
  const selectedColumn = Math.max(0, matrixRows[selectedRow]?.reasoning.findIndex(option => option.value === effectiveReasoning) ?? 0)
  const pendingRow = pendingProfile
    ? matrixRows.findIndex(row => row.base?.value === pendingProfile.model || row.orchestrator?.value === pendingProfile.model)
    : -1
  const pendingColumn = pendingRow >= 0
    ? (matrixRows[pendingRow]?.reasoning.length === 0
      ? 0
      : matrixRows[pendingRow]?.reasoning.findIndex(option => option.value === pendingProfile?.reasoning) ?? -1)
    : -1
  const pendingSelection: MatrixSelection | null = pendingRow >= 0 && pendingColumn >= 0
    ? { row: pendingRow, column: pendingColumn }
    : null
  const committedSelection: MatrixSelection = pendingSelection ?? { row: selectedRow, column: selectedColumn }
  const visibleSelection: MatrixSelection = dragSelection ?? committedSelection
  const visibleRow = matrixRows[visibleSelection.row] ?? matrixRows[0]!
  const visibleRowAuto = visibleRow.reasoning.length === 0
  const visibleColumn = visibleRowAuto ? 0 : Math.min(visibleSelection.column, Math.max(0, visibleRow.reasoning.length - 1))
  const visibleReasoning = visibleRowAuto ? undefined : visibleRow.reasoning[visibleColumn]
  const visibleHeaderColumn = visibleReasoning ? headerColumnIndex(visibleReasoning, visibleColumn) : 0
  const isHoverPreview = Boolean(
    hasQuantumScope
    && !dragSelection
    && hoverSelection
    && (
      hoverSelection.row !== visibleSelection.row
      || (!visibleRowAuto && hoverSelection.column !== visibleColumn)
    )
  )
  const scopeSelection = isHoverPreview && hoverSelection ? hoverSelection : visibleSelection
  const scopeRow = matrixRows[scopeSelection.row] ?? matrixRows[0]!
  const scopeRowAuto = scopeRow.reasoning.length === 0
  const scopeColumn = scopeRowAuto ? 0 : Math.min(scopeSelection.column, Math.max(0, scopeRow.reasoning.length - 1))
  const scopeReasoning = scopeRowAuto ? undefined : scopeRow.reasoning[scopeColumn]
  const activeScopeState = hasQuantumScope
    ? resolveQuantumScopeState(
      visibleRow.model,
      visibleReasoning?.value || '',
      visibleColumn,
      visibleRow.reasoning.length,
      maxTierForRow(visibleRow.reasoning),
    )
    : null
  const scopeState = hasQuantumScope
    ? (isHoverPreview
      ? resolveQuantumScopeState(
        scopeRow.model,
        scopeReasoning?.value || '',
        scopeColumn,
        scopeRow.reasoning.length,
        maxTierForRow(scopeRow.reasoning),
      )
      : activeScopeState)
    : null
  const rowIndexBadges = hasQuantumScope
    ? matrixRows.map(row => resolveQuantumScopeState(row.base ?? row.model, '', 0, 1).indexBadge)
    : null
  const controlModel = pendingProfile
    ? family.find(model => model.value === pendingProfile.model) ?? current
    : current
  const controlReasoning = pendingProfile?.reasoning ?? currentReasoning
  const ultraOption = controlModel.reasoning.find(option => option.value === 'ultra')
  const persistentOption = controlModel.reasoning.find(option => option.value === 'persistent')
  const persistentActive = Boolean(persistentOption) && controlReasoning === 'persistent'
  const showPersistentTrack = persistentActive && !dragSelection
  const persistentLabel = resolvedLanguage === 'zh' ? '持久模式' : 'Persistent mode'
  const showPersistent = supportsPersistent || (controlModel.hasModelConfig && Boolean(ultraOption))
  const canCheckProfile = Boolean(showPersistent && !supportsPersistent && !disabled && persistentHelp)
  const helpOpen = Boolean(canCheckProfile && !advancedOpen && helpModel === controlModel.value)
  const persistentHint = persistentOption
    ? (resolvedLanguage === 'zh' ? '持久模式，允许模型更长时间处理同一任务' : 'Persistent mode gives the model more time to work on one task')
    : canCheckProfile
      ? (resolvedLanguage === 'zh' ? '当前配置不支持持久模式。点击检查默认配置。'
        : 'This profile does not offer Persistent mode. Click to check the default profile.')
      : supportsPersistent
        ? (resolvedLanguage === 'zh' ? '当前模型不支持持久模式' : 'Persistent mode is unavailable for this model.')
        : (resolvedLanguage === 'zh' ? '当前配置未提供持久模式。请用支持此模式的 Codex 配置新建 Agent。'
          : 'This profile does not offer Persistent mode. Start a new Agent with a Codex profile that supports it.')
  const controlReasoningLabel = controlModel.reasoning.find(option => option.value === controlReasoning)?.label
    || controlReasoning
  const ultraActive = Boolean(ultraOption) && controlReasoning === 'ultra'
  const visibleFast = pendingFast ? pendingFast.value : fast
  const activeNeonGlow = Boolean(activeScopeState?.neonGlow && !ultraActive && !persistentActive)
  const orchestratorUnavailable = hasOrchestrator && !activeGroup.orchestrator
  const orchestratorLocked = hasOrchestrator && Boolean(activeGroup.orchestrator) && !activeGroup.base
  const orchestratorTitle = orchestratorUnavailable
    ? (resolvedLanguage === 'zh' ? '当前模型不支持 Orchestrator 模式' : 'Orchestrator is not offered for this model.')
    : orchestratorLocked
      ? (resolvedLanguage === 'zh' ? '该模型仅支持 Orchestrator 模式' : 'This model runs in Orchestrator mode only.')
      : undefined
  const hoverRowObj = isHoverPreview && hoverSelection ? matrixRows[hoverSelection.row] : null
  const hoverRowAuto = Boolean(hoverRowObj && hoverRowObj.reasoning.length === 0)
  const hoverColumn = hoverRowObj && hoverSelection && !hoverRowAuto
    ? Math.min(hoverSelection.column, Math.max(0, hoverRowObj.reasoning.length - 1))
    : 0
  const hoverOption = hoverRowObj && !hoverRowAuto ? hoverRowObj.reasoning[hoverColumn] : undefined
  const hoverHeaderCol = hoverOption ? headerColumnIndex(hoverOption, hoverColumn) : 0
  const hoverX = hoverRowObj
    ? (hoverRowAuto ? '100%' : `${((hoverHeaderCol + .5) / headerColumnCount) * 100}%`)
    : '0%'
  const hoverRowTop = hoverRowObj && hoverSelection
    ? `${(hoverSelection.row / Math.max(1, matrixRows.length)) * 100}%`
    : '0%'
  const selectionX = `${(
    typeof visibleSelection.x === 'number'
      ? visibleSelection.x
      : (visibleRowAuto ? 0.5 : (visibleHeaderColumn + .5) / headerColumnCount)
  ) * 100}%`
  const selectionYValue = typeof visibleSelection.y === 'number'
    ? visibleSelection.y
    : (visibleSelection.row + .5) / Math.max(1, matrixRows.length)
  const selectionY = `${selectionYValue * 100}%`
  const selectionRowTop = `${Math.max(0, Math.min(
    1 - (1 / Math.max(1, matrixRows.length)),
    selectionYValue - (.5 / Math.max(1, matrixRows.length))
  )) * 100}%`
  const selectionRowHeight = `${100 / Math.max(1, matrixRows.length)}%`

  function selectionFromPointer(
    event: PointerEvent<HTMLDivElement>,
    options: { exactColumnOnly?: boolean } = {},
  ): MatrixSelection | null {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (options.exactColumnOnly && (
      event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom
    )) {
      return null
    }
    const rawX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)))
    const rawY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / Math.max(1, bounds.height)))
    const row = Math.max(0, Math.min(matrixRows.length - 1, Math.floor(
      rawY * matrixRows.length
    )))
    const rowReasoning = matrixRows[row]?.reasoning || []
    if (rowReasoning.length === 0) {
      return {
        row,
        column: 0,
        x: 0.5,
        y: Math.max(.5 / matrixRows.length, Math.min(1 - (.5 / matrixRows.length), rawY)),
      }
    }
    const targetHeaderColumn = Math.max(0, Math.min(headerColumnCount - 1, Math.floor(rawX * headerColumnCount)))
    if (options.exactColumnOnly) {
      const exactColumn = rowReasoning.findIndex((option, optionIdx) => headerColumnIndex(option, optionIdx) === targetHeaderColumn)
      if (exactColumn < 0) return null
      return {
        row,
        column: exactColumn,
        x: (targetHeaderColumn + .5) / headerColumnCount,
        y: (row + .5) / Math.max(1, matrixRows.length),
      }
    }
    let column = 0
    let bestDistance = Number.POSITIVE_INFINITY
    rowReasoning.forEach((option, optionIdx) => {
      const dist = Math.abs(headerColumnIndex(option, optionIdx) - targetHeaderColumn)
      if (dist < bestDistance) {
        bestDistance = dist
        column = optionIdx
      }
    })
    const maxHeaderCol = rowReasoning.reduce((max, option, idx) => Math.max(max, headerColumnIndex(option, idx)), 0)
    const minHeaderCol = rowReasoning.reduce((min, option, idx) => Math.min(min, headerColumnIndex(option, idx)), headerColumnCount - 1)
    return {
      row,
      column,
      x: Math.max((minHeaderCol + .5) / headerColumnCount, Math.min((maxHeaderCol + .5) / headerColumnCount, rawX)),
      y: Math.max(.5 / matrixRows.length, Math.min(1 - (.5 / matrixRows.length), rawY)),
    }
  }

  function commitSelection(selection: MatrixSelection) {
    const row = matrixRows[selection.row]
    if (!row) return
    if (row.reasoning.length === 0) {
      selectCell(row.model, '')
      return
    }
    const option = row.reasoning[selection.column]
    if (option) selectCell(row.model, option.value)
  }

  function changeFast(value: boolean) {
    if (disabled || !fastAvailable || visibleFast === value) return
    setPendingFast({ value, startedAt: Date.now() })
    onFastChange(value)
  }

  function changeOrchestrator(enabled: boolean) {
    if (disabled || !hasOrchestrator || orchestratorActive === enabled) return
    const targetModel = enabled ? activeGroup.orchestrator : activeGroup.base
    if (!targetModel) return
    const targetOptions = targetModel.reasoning.filter(isMatrixStep)
    if (targetOptions.length === 0) {
      selectCell(targetModel, '')
      return
    }
    const remembered = rememberedMap.get(targetModel.value)
    const desiredEffort = remembered || baseEffort(controlModel)
    if (!desiredEffort) {
      selectCell(targetModel, '')
      return
    }
    const resolvedEffort = pickNearestReasoningOption(targetOptions, desiredEffort)?.value || ''
    selectCell(targetModel, resolvedEffort)
  }

  function queueDragSelection(selection: MatrixSelection | null) {
    if (!selection) return
    queuedDragSelectionRef.current = selection
    if (dragFrameRef.current !== null) return
    dragFrameRef.current = window.requestAnimationFrame(() => {
      dragFrameRef.current = null
      const nextSelection = queuedDragSelectionRef.current
      queuedDragSelectionRef.current = null
      if (nextSelection) setDragSelection(nextSelection)
    })
  }

  function clearQueuedDragSelection() {
    queuedDragSelectionRef.current = null
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current)
      dragFrameRef.current = null
    }
  }

  function finishPointerGesture(event: PointerEvent<HTMLDivElement>, commit = true) {
    const gesture = pointerGestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const selection = selectionFromPointer(event, { exactColumnOnly: !gesture.dragged })
    pointerGestureRef.current = null
    clearQueuedDragSelection()
    if (commit && selection) commitSelection(selection)
    setDragSelection(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function handleSurfaceKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    const key = event.key
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return
    event.preventDefault()
    event.stopPropagation()
    const currentRowIdx = committedSelection.row
    const currentRowObj = matrixRows[currentRowIdx] ?? matrixRows[0]
    if (!currentRowObj) return
    const currentColIdx = currentRowObj.reasoning.length === 0
      ? 0
      : Math.min(committedSelection.column, Math.max(0, currentRowObj.reasoning.length - 1))
    let nextRowIdx = currentRowIdx
    let nextColIdx = currentColIdx
    if (key === 'ArrowLeft' && currentRowObj.reasoning.length > 0) {
      nextColIdx = Math.max(0, currentColIdx - 1)
    } else if (key === 'ArrowRight' && currentRowObj.reasoning.length > 0) {
      nextColIdx = Math.min(currentRowObj.reasoning.length - 1, currentColIdx + 1)
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      nextRowIdx = Math.max(0, Math.min(matrixRows.length - 1, currentRowIdx + (key === 'ArrowUp' ? -1 : 1)))
      const targetRow = matrixRows[nextRowIdx]!
      if (targetRow.reasoning.length === 0) {
        nextColIdx = 0
      } else {
        const currentValue = currentRowObj.reasoning[currentColIdx]?.value || ''
        const picked = currentValue ? pickNearestReasoningOption(targetRow.reasoning, currentValue) : undefined
        nextColIdx = picked ? Math.max(0, targetRow.reasoning.indexOf(picked)) : Math.min(currentColIdx, targetRow.reasoning.length - 1)
      }
    }
    const targetRow = matrixRows[nextRowIdx]!
    const targetEffort = targetRow.reasoning.length === 0 ? '' : (targetRow.reasoning[nextColIdx]?.value || '')
    const selector = targetRow.reasoning.length === 0
      ? `button[data-matrix-cell][data-model="${CSS.escape(targetRow.model.value)}"]`
      : `button[data-matrix-cell][data-model="${CSS.escape(targetRow.model.value)}"][data-effort="${CSS.escape(targetEffort)}"]`
    pendingKeyboardFocusRef.current = selector
    selectCell(targetRow.model, targetEffort)
    const targetButton = surfaceRef.current?.querySelector<HTMLButtonElement>(selector)
    targetButton?.focus({ preventScroll: true })
  }

  function toggleAdvanced() {
    previousStageHeightRef.current = matrixStageRef.current?.getBoundingClientRect().height ?? null
    setHelpModel(null)
    setAdvancedOpen(value => !value)
  }

  return (
    <div
      className={`code-model-matrix-shell is-${visibleRow.model.variant}`}
      data-testid="code-model-matrix-picker"
      data-advanced={advancedOpen ? 'open' : 'closed'}
      data-fast={visibleFast ? 'on' : 'off'}
      data-ultra={ultraActive ? 'on' : 'off'}
      data-persistent={showPersistent ? (showPersistentTrack ? 'on' : 'off') : undefined}
      data-quantum={hasQuantumScope ? 'on' : 'off'}
      data-boosts={showBoostControls ? 'shown' : 'hidden'}
      data-orchestrator={hasOrchestrator ? (orchestratorActive ? 'on' : 'off') : 'none'}
      data-row-reasoning={visibleRowAuto ? 'auto' : 'steps'}
      data-neon-glow={activeNeonGlow ? 'on' : 'off'}
      style={{ '--matrix-rows': matrixRows.length } as CSSProperties}
    >
      <div className="code-model-matrix-stage" ref={matrixStageRef}>
        <div
          ref={matrixPanelRef}
          className="code-model-matrix"
          aria-hidden={advancedOpen}
          inert={advancedOpen ? true : undefined}
        >
            {scopeState && (
              <ModelMatrixQuantumScope
                scope={scopeState}
                effortLabel={scopeRowAuto ? '' : (scopeReasoning?.label || '')}
                preview={isHoverPreview}
                paused={advancedOpen}
                language={resolvedLanguage}
              />
            )}
            <div
              className="code-model-matrix-head"
              style={{ '--matrix-columns': headerColumnCount } as CSSProperties}
              aria-hidden="true"
            >
              {headerReasoning.map(option => <span key={option.value}>{option.label}</span>)}
            </div>
            <div
              className="code-model-matrix-labels"
              aria-hidden={hasQuantumScope ? undefined : true}
              onPointerLeave={() => { if (hasQuantumScope) setHoverSelection(null) }}
            >
              {matrixRows.map(({ id, shortLabel, model, reasoning: rowReasoning }, rowIndex) => {
                const isSelectedRow = rowIndex === visibleSelection.row
                const isHoveredRow = isHoverPreview && hoverSelection?.row === rowIndex
                const preferredOption = !visibleRowAuto && visibleReasoning
                  ? pickNearestReasoningOption(rowReasoning, visibleReasoning.value)
                  : undefined
                const preferredColumn = preferredOption
                  ? Math.max(0, rowReasoning.indexOf(preferredOption))
                  : Math.min(visibleColumn, Math.max(0, rowReasoning.length - 1))
                return (
                  <span
                    key={id}
                    role={hasQuantumScope ? 'button' : undefined}
                    tabIndex={hasQuantumScope ? -1 : undefined}
                    className={`${isSelectedRow ? 'selected' : ''} ${isHoveredRow ? 'is-hovered' : ''}`.trim()}
                    data-variant={model.variant}
                    title={hasQuantumScope ? undefined : model.label}
                    onPointerEnter={event => {
                      if (!hasQuantumScope || disabled || event.pointerType !== 'mouse') return
                      setHoverSelection({ row: rowIndex, column: rowReasoning.length === 0 ? 0 : preferredColumn })
                    }}
                    onClick={() => {
                      if (!hasQuantumScope || disabled) return
                      if (rowReasoning.length === 0) {
                        selectCell(model, '')
                        return
                      }
                      if (visibleRowAuto) {
                        const remembered = rememberedMap.get(model.value)
                        selectCell(model, remembered && rowReasoning.some(opt => opt.value === remembered) ? remembered : '')
                        return
                      }
                      const option = preferredOption ?? rowReasoning[preferredColumn]
                      if (option) selectCell(model, option.value)
                    }}
                  >
                    {rowIndexBadges && <em className="code-model-matrix-index">{rowIndexBadges[rowIndex]}</em>}
                    {hasQuantumScope
                      ? <span className="code-model-matrix-label-text">{shortLabel}</span>
                      : shortLabel}
                  </span>
                )
              })}
            </div>
            <div
              ref={surfaceRef}
              className={`code-model-matrix-surface ${dragSelection ? 'is-dragging' : ''}`}
              role="radiogroup"
              aria-label="Model and reasoning"
              style={{
                '--matrix-columns': headerColumnCount,
                '--matrix-rows': matrixRows.length,
                '--matrix-selection-x': selectionX,
                '--matrix-selection-y': selectionY,
                '--matrix-selection-row-top': selectionRowTop,
                '--matrix-selection-row-height': selectionRowHeight,
                '--matrix-hover-x': hoverX,
                '--matrix-hover-row-top': hoverRowTop,
              } as CSSProperties}
              onKeyDown={handleSurfaceKeyDown}
              onPointerDown={event => {
                if (
                  disabled
                  || !event.isPrimary
                  || (event.pointerType === 'mouse' && event.button !== 0)
                  || pointerGestureRef.current
                ) return
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                pointerGestureRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  dragged: false,
                }
              }}
              onPointerMove={event => {
                const gesture = pointerGestureRef.current
                if (!gesture || gesture.pointerId !== event.pointerId) return
                if (event.pointerType === 'mouse' && event.buttons === 0) {
                  finishPointerGesture(event)
                  return
                }
                const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY)
                if (!gesture.dragged && distance >= MATRIX_DRAG_THRESHOLD) gesture.dragged = true
                if (gesture.dragged) queueDragSelection(selectionFromPointer(event))
              }}
              onPointerUp={event => finishPointerGesture(event)}
              onPointerCancel={event => finishPointerGesture(event, false)}
              onPointerLeave={() => { if (hasQuantumScope) setHoverSelection(null) }}
              onLostPointerCapture={event => {
                if (pointerGestureRef.current?.pointerId !== event.pointerId) return
                pointerGestureRef.current = null
                clearQueuedDragSelection()
                setDragSelection(null)
              }}
            >
              {isHoverPreview && (
                <span className={`code-model-matrix-hover-fill ${hoverRowAuto ? 'is-full-row' : ''}`.trim()} aria-hidden="true" />
              )}
              <span className="code-model-matrix-fill" data-variant={visibleRow.model.variant} aria-hidden="true" />
              <div className="code-model-matrix-cells">
                {matrixRows.flatMap(({ model, reasoning: rowReasoning }, row) => {
                  if (rowReasoning.length === 0) {
                    const positioned = row === visibleSelection.row
                    const committed = row === committedSelection.row
                    return [(
                      <button
                        key={`${model.value}:auto`}
                        type="button"
                        className={`code-model-matrix-auto-cell ${positioned ? 'selected' : ''}`.trim()}
                        role="radio"
                        tabIndex={committed ? 0 : -1}
                        data-matrix-cell
                        data-testid={`code-model-matrix-cell-${model.value}-auto`}
                        data-model={model.value}
                        aria-label={model.label}
                        aria-checked={committed}
                        disabled={disabled}
                        style={{
                          '--matrix-cell-left': '0%',
                          '--matrix-cell-top': `${(row / Math.max(1, matrixRows.length)) * 100}%`,
                          '--matrix-cell-width': '100%',
                          '--matrix-cell-height': `${100 / Math.max(1, matrixRows.length)}%`,
                        } as CSSProperties}
                        onPointerEnter={event => {
                          if (hasQuantumScope && !disabled && event.pointerType === 'mouse') {
                            setHoverSelection({ row, column: 0 })
                          }
                        }}
                        onFocus={() => {
                          if (hasQuantumScope && !disabled) setHoverSelection({ row, column: 0 })
                        }}
                        onBlur={() => {
                          if (hasQuantumScope) setHoverSelection(null)
                        }}
                        onClick={event => {
                          if (event.detail === 0) selectCell(model, '')
                        }}
                      />
                    )]
                  }
                  return rowReasoning.map((option, column) => {
                    const headerCol = headerColumnIndex(option, column)
                    const positioned = row === visibleSelection.row && column === visibleColumn
                    const committed = row === committedSelection.row
                      && column === Math.min(committedSelection.column, Math.max(0, rowReasoning.length - 1))
                    const selected = committed && !ultraActive && !persistentActive
                    return (
                      <button
                        key={`${model.value}:${option.value}`}
                        type="button"
                        className={positioned ? 'selected' : ''}
                        role="radio"
                        tabIndex={committed ? 0 : -1}
                        data-matrix-cell
                        data-testid={`code-model-matrix-cell-${model.variant === 'neutral' ? model.value : model.variant}-${option.value}`}
                        data-model={model.value}
                        data-effort={option.value}
                        data-persistent-row={showPersistentTrack && row === visibleSelection.row ? true : undefined}
                        aria-label={`${model.label}, ${option.label}`}
                        aria-checked={selected}
                        disabled={disabled}
                        style={{
                          '--matrix-cell-left': `${(headerCol / headerColumnCount) * 100}%`,
                          '--matrix-cell-top': `${(row / Math.max(1, matrixRows.length)) * 100}%`,
                          '--matrix-cell-width': `${100 / headerColumnCount}%`,
                          '--matrix-cell-height': `${100 / Math.max(1, matrixRows.length)}%`,
                        } as CSSProperties}
                        onPointerEnter={event => {
                          if (hasQuantumScope && !disabled && event.pointerType === 'mouse') {
                            setHoverSelection({ row, column })
                          }
                        }}
                        onFocus={() => {
                          if (hasQuantumScope && !disabled) setHoverSelection({ row, column })
                        }}
                        onBlur={() => {
                          if (hasQuantumScope) setHoverSelection(null)
                        }}
                        onClick={event => {
                          if (event.detail === 0) selectCell(model, option.value)
                        }}
                      />
                    )
                  })
                })}
              </div>
              <span className="code-model-matrix-thumb" data-variant={visibleRow.model.variant} aria-hidden="true">
                {showPersistentTrack && <PersistentLoop />}
              </span>
            </div>
            {showBoostControls && (
              <div className="code-model-matrix-rockers">
                <MatrixRocker
                  label={ultraOption?.label || 'Ultra'}
                  active={ultraActive}
                  disabled={disabled}
                  unavailable={!ultraOption}
                  unavailableReason="Ultra is not offered for this model by the active Codex CLI."
                  onChange={enabled => selectCell(controlModel, enabled ? 'ultra' : baseEffort(controlModel))}
                />
              </div>
            )}
            {hasOrchestrator && (
              <button
                type="button"
                className={`code-model-matrix-orchestrator ${orchestratorActive ? 'is-active' : ''} ${orchestratorUnavailable ? 'is-disabled' : ''} ${orchestratorLocked ? 'is-locked' : ''}`.trim()}
                data-testid="code-model-matrix-orchestrator"
                aria-pressed={orchestratorActive}
                aria-disabled={disabled || orchestratorUnavailable || orchestratorLocked}
                disabled={Boolean((disabled && !updating) || orchestratorUnavailable || orchestratorLocked)}
                title={orchestratorTitle}
                onClick={() => changeOrchestrator(!orchestratorActive)}
              >
                <span className="code-model-matrix-orchestrator-label">
                  <span className="code-model-matrix-orchestrator-glyph" aria-hidden="true">◈</span>
                  <span>Orchestrator</span>
                </span>
                <span className="code-model-matrix-orchestrator-switch" aria-hidden="true">
                  <span className="code-model-matrix-orchestrator-thumb" />
                </span>
              </button>
            )}
            <div className="code-model-matrix-current">
              <span aria-live="polite">
                {dragSelection
                  ? formatCurrentCaption(visibleRow.model.label, visibleReasoning?.label || '')
                  : isHoverPreview
                    ? formatCurrentCaption(scopeRow.model.label, scopeReasoning?.label || '')
                  : persistentActive
                    ? <>{controlModel.label} · <span className="code-persistent-caption">{resolvedLanguage === 'zh' ? '持久' : 'Persistent'}</span></>
                  : pendingProfile
                    ? formatCurrentCaption(controlModel.label, controlReasoningLabel)
                  : formatCurrentCaption(current.label, currentReasoningLabel || reasoning[currentReasoningIndex]?.label || '')}
              </span>
              {showPersistent && <button type="button" className="code-model-matrix-persistent"
                aria-label={persistentLabel} aria-pressed={canCheckProfile ? undefined : persistentActive} disabled={disabled}
                aria-expanded={canCheckProfile ? helpOpen : undefined}
                aria-disabled={(!persistentOption && !canCheckProfile) || disabled} aria-description={persistentHint}
                title={persistentOption ? persistentHint : undefined}
                onClick={event => {
                  if (!persistentOption) {
                    if (canCheckProfile) setHelpModel(helpOpen ? null : controlModel.value)
                    event.currentTarget.focus({ preventScroll: true })
                    return
                  }
                  selectCell(controlModel, persistentActive ? baseEffort(controlModel) : persistentOption.value)
                }}>
                <PersistentLoop active={persistentActive} />
                {!persistentOption && !helpOpen && <span role="tooltip">{persistentHint}</span>}
              </button>}
            </div>
            {showBoostControls && !serviceTiers && <FastBoost
              active={fastAvailable && visibleFast}
              available={fastAvailable}
              disabled={disabled}
              unavailableReason="Fast is not offered for this model by the active Codex CLI."
              onChange={changeFast}
            />}
            {serviceTiers && (
              <div className="code-model-matrix-tiers" role="group" aria-label={serviceTiers.label}>
                <div className="code-model-menu-header" aria-hidden="true">{serviceTiers.label}</div>
                <div className="code-model-matrix-tier-options" style={{ '--matrix-tier-columns': Math.min(3, serviceTierCount) } as CSSProperties}>
                  {serviceTiers.options.map(option => {
                    const checked = option.value === serviceTiers.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={checked}
                        title={option.label}
                        className={`code-menu-item code-model-option ${checked ? 'selected' : ''}`}
                        disabled={disabled}
                        onClick={() => { if (!checked) serviceTiers.onChange(option.value) }}
                      >
                        <span>{option.label}</span>
                        <span className="code-menu-check" aria-hidden="true">{checked && <CheckGlyph />}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
        </div>
        <div
          ref={advancedPanelRef}
          className="code-model-matrix-advanced"
          data-testid="code-model-matrix-advanced"
          aria-hidden={!advancedOpen}
          inert={advancedOpen ? undefined : true}
        >
          {advanced}
        </div>
      </div>
      {helpOpen && persistentHelp?.(controlModel)}
      <button
        type="button"
        className="code-model-matrix-advanced-toggle"
        data-testid="code-model-matrix-advanced-toggle"
        aria-expanded={advancedOpen}
        onClick={toggleAdvanced}
      >
        <span>Advanced</span>
        <ChevronDownGlyph className={advancedOpen ? 'expanded' : ''} />
      </button>
    </div>
  )
}
