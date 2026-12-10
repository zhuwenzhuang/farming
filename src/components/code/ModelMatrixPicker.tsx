import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { CheckGlyph, ChevronDownGlyph, SpeedGlyph } from '@/components/IconGlyphs'
import {
  groupOrchestratorMatrixRows,
  isQuantumElementCatalog,
  ModelMatrixQuantumScope,
  resolveQuantumScopeState,
} from './ModelMatrixQuantumScope'

export interface ModelMatrixReasoningOption {
  value: string
  label: string
}

export interface ModelMatrixModelOption {
  value: string
  label: string
  reasoning: ModelMatrixReasoningOption[]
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
      model.reasoning.some(option => option.value !== 'ultra')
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
  const reasoningRowCount = rows.filter(model => model.reasoning.some(option => option.value !== 'ultra')).length
  return reasoningRowCount >= 2 && rows.some(model => model.value === currentModel) ? rows : null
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
  const hasAnyUltra = Boolean(family?.some(model => model.reasoning.some(option => option.value === 'ultra')))
  const showBoostControls = !hasQuantumScope || hasAnyUltra || fastAvailable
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
  const [advancedOpen, setAdvancedOpen] = useState(!matrixSupportsCurrent)
  const [dragSelection, setDragSelection] = useState<MatrixSelection | null>(null)
  const [hoverSelection, setHoverSelection] = useState<MatrixSelection | null>(null)
  const [pendingProfile, setPendingProfile] = useState<{ model: string; reasoning: string } | null>(null)
  const [pendingFast, setPendingFast] = useState<boolean | null>(null)
  const familyAvailableRef = useRef(Boolean(family))
  const lastStandardReasoningRef = useRef(new Map<string, string>())
  const pointerGestureRef = useRef<MatrixPointerGesture | null>(null)
  const queuedDragSelectionRef = useRef<MatrixSelection | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const matrixStageRef = useRef<HTMLDivElement | null>(null)
  const matrixPanelRef = useRef<HTMLDivElement | null>(null)
  const advancedPanelRef = useRef<HTMLDivElement | null>(null)
  const previousStageHeightRef = useRef<number | null>(null)
  const stageAnimationFrameRef = useRef<number | null>(null)
  const stageAnimationTimerRef = useRef<number | null>(null)

  useEffect(() => {
    const becameAvailable = !familyAvailableRef.current && Boolean(family)
    familyAvailableRef.current = Boolean(family)
    if (becameAvailable && matrixSupportsCurrent) {
      previousStageHeightRef.current = matrixStageRef.current?.getBoundingClientRect().height ?? null
      setAdvancedOpen(false)
    }
  }, [family, matrixSupportsCurrent])

  useEffect(() => {
    if (!pendingProfile) return undefined
    const settledModel = family?.find(model => model.value === currentModel)
    const pendingReasoningUnsupported = Boolean(
      settledModel
      && pendingProfile.reasoning
      && !settledModel.reasoning.some(option => option.value === pendingProfile.reasoning)
    )
    if (
      currentModel === pendingProfile.model
      && (
        currentReasoning === pendingProfile.reasoning
        || !pendingProfile.reasoning
        || pendingReasoningUnsupported
      )
    ) {
      setPendingProfile(null)
      return undefined
    }
    const timeout = window.setTimeout(() => setPendingProfile(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [currentModel, currentReasoning, family, pendingProfile])

  useEffect(() => {
    if (pendingFast === null) return undefined
    if (!fastAvailable || fast === pendingFast) {
      setPendingFast(null)
      return undefined
    }
    const timeout = window.setTimeout(() => setPendingFast(null), 5000)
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

    const toHeight = activePanel.getBoundingClientRect().height
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (fromHeight === null || reducedMotion || Math.abs(fromHeight - toHeight) < 1) {
      stage.style.height = `${toHeight}px`
      stage.style.overflow = advancedOpen ? 'visible' : 'clip'
      window.addEventListener('resize', syncStageHeight)
      return () => window.removeEventListener('resize', syncStageHeight)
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
    return () => window.removeEventListener('resize', syncStageHeight)
  }, [advancedOpen, groupedCatalog?.rows.length, serviceTierCount, hasQuantumScope, showBoostControls, hasOrchestrator])

  if (!family || !groupedCatalog) return advanced

  const current = family.find(model => model.value === currentModel) ?? family[0]!
  const reasoning = current.reasoning.filter(option => option.value !== 'ultra')
  if (currentReasoning !== 'ultra' && reasoning.some(option => option.value === currentReasoning)) {
    lastStandardReasoningRef.current.set(current.value, currentReasoning)
  }
  const baseReasoning = lastStandardReasoningRef.current.get(current.value)
    || reasoning[reasoning.length - 1]?.value
    || currentReasoning
  const effectiveReasoning = currentReasoning === 'ultra' ? baseReasoning : currentReasoning
  const currentReasoningIndex = Math.max(0, reasoning.findIndex(option => option.value === effectiveReasoning))
  const currentReasoningLabel = current.reasoning.find(option => option.value === currentReasoning)?.label || currentReasoning

  function selectCell(model: MatrixFamilyModel, effort: string) {
    if (disabled) return
    setPendingProfile({ model: model.value, reasoning: effort })
    if (effort) lastStandardReasoningRef.current.set(model.value, effort)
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
      reasoning: model.reasoning.filter(option => option.value !== 'ultra'),
    }
  })
  const headerReasoning = matrixRows.reduce<ModelMatrixReasoningOption[]>((widest, row) => (
    row.reasoning.length > widest.length ? row.reasoning : widest
  ), [])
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
  const visibleSelection: MatrixSelection = dragSelection ?? pendingSelection ?? { row: selectedRow, column: selectedColumn }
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
    )
    : null
  const scopeState = hasQuantumScope
    ? (isHoverPreview
      ? resolveQuantumScopeState(
        scopeRow.model,
        scopeReasoning?.value || '',
        scopeColumn,
        scopeRow.reasoning.length,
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
  const controlStandardReasoning = controlModel.reasoning.filter(option => option.value !== 'ultra')
  const ultraOption = controlModel.reasoning.find(option => option.value === 'ultra')
  const controlBaseReasoning = lastStandardReasoningRef.current.get(controlModel.value)
    || controlStandardReasoning[controlStandardReasoning.length - 1]?.value
    || controlReasoning
  const controlReasoningLabel = controlModel.reasoning.find(option => option.value === controlReasoning)?.label
    || controlReasoning
  const ultraActive = Boolean(ultraOption) && controlReasoning === 'ultra'
  const visibleFast = pendingFast ?? fast
  const activeNeonGlow = Boolean(activeScopeState?.neonGlow && !ultraActive)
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

  function selectionFromPointer(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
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
    setPendingFast(value)
    onFastChange(value)
  }

  function changeUltra(value: boolean) {
    if (disabled || !ultraOption || ultraActive === value) return
    const reasoningValue = value ? ultraOption.value : controlBaseReasoning
    setPendingProfile({ model: controlModel.value, reasoning: reasoningValue })
    if (!value) lastStandardReasoningRef.current.set(controlModel.value, reasoningValue)
    onSelect(controlModel.value, reasoningValue)
  }

  function changeOrchestrator(enabled: boolean) {
    if (disabled || !hasOrchestrator || orchestratorActive === enabled) return
    const targetModel = enabled ? activeGroup.orchestrator : activeGroup.base
    if (!targetModel) return
    const targetOptions = targetModel.reasoning.filter(option => option.value !== 'ultra')
    if (targetOptions.length === 0) {
      selectCell(targetModel, '')
      return
    }
    const remembered = lastStandardReasoningRef.current.get(targetModel.value)
    const desiredEffort = remembered || (controlReasoning === 'ultra' ? controlBaseReasoning : controlReasoning)
    if (!desiredEffort) {
      selectCell(targetModel, '')
      return
    }
    const resolvedEffort = targetOptions.some(option => option.value === desiredEffort)
      ? desiredEffort
      : (targetOptions[Math.min(visibleColumn, Math.max(0, targetOptions.length - 1))]?.value
        || targetOptions[targetOptions.length - 1]?.value
        || '')
    selectCell(targetModel, resolvedEffort)
  }

  function queueDragSelection(selection: MatrixSelection) {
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
    const selection = selectionFromPointer(event)
    pointerGestureRef.current = null
    clearQueuedDragSelection()
    if (commit) commitSelection(selection)
    setDragSelection(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function toggleAdvanced() {
    previousStageHeightRef.current = matrixStageRef.current?.getBoundingClientRect().height ?? null
    setAdvancedOpen(value => !value)
  }

  return (
    <div
      className={`code-model-matrix-shell is-${visibleRow.model.variant}`}
      data-testid="code-model-matrix-picker"
      data-advanced={advancedOpen ? 'open' : 'closed'}
      data-fast={visibleFast ? 'on' : 'off'}
      data-ultra={ultraActive ? 'on' : 'off'}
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
              aria-hidden="true"
              onPointerLeave={() => { if (hasQuantumScope) setHoverSelection(null) }}
            >
              {matrixRows.map(({ id, shortLabel, model, reasoning: rowReasoning }, rowIndex) => {
                const isSelectedRow = rowIndex === visibleSelection.row
                const isHoveredRow = isHoverPreview && hoverSelection?.row === rowIndex
                return (
                  <span
                    key={id}
                    className={`${isSelectedRow ? 'selected' : ''} ${isHoveredRow ? 'is-hovered' : ''}`.trim()}
                    data-variant={model.variant}
                    title={hasQuantumScope ? undefined : model.label}
                    onPointerEnter={event => {
                      if (!hasQuantumScope || disabled || event.pointerType !== 'mouse') return
                      setHoverSelection({ row: rowIndex, column: rowReasoning.length === 0 ? 0 : Math.min(visibleColumn, Math.max(0, rowReasoning.length - 1)) })
                    }}
                    onClick={() => {
                      if (!hasQuantumScope || disabled) return
                      if (rowReasoning.length === 0) {
                        selectCell(model, '')
                        return
                      }
                      if (visibleRowAuto) {
                        const remembered = lastStandardReasoningRef.current.get(model.value)
                        selectCell(model, remembered && rowReasoning.some(opt => opt.value === remembered) ? remembered : '')
                        return
                      }
                      const option = rowReasoning[Math.min(visibleColumn, Math.max(0, rowReasoning.length - 1))]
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
              onPointerDown={event => {
                if (disabled) return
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
                    return [(
                      <button
                        key={`${model.value}:auto`}
                        type="button"
                        className={`code-model-matrix-auto-cell ${positioned ? 'selected' : ''}`.trim()}
                        role="radio"
                        data-matrix-cell
                        data-testid={`code-model-matrix-cell-${model.value}-auto`}
                        data-model={model.value}
                        aria-label={model.label}
                        aria-checked={positioned}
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
                    const selected = positioned && !ultraActive
                    return (
                      <button
                        key={`${model.value}:${option.value}`}
                        type="button"
                        className={positioned ? 'selected' : ''}
                        role="radio"
                        data-matrix-cell
                        data-testid={`code-model-matrix-cell-${model.variant === 'neutral' ? model.value : model.variant}-${option.value}`}
                        data-model={model.value}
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
              <span className="code-model-matrix-thumb" data-variant={visibleRow.model.variant} aria-hidden="true" />
            </div>
            {showBoostControls && (
              <div className="code-model-matrix-rockers">
                <MatrixRocker
                  label={ultraOption?.label || 'Ultra'}
                  active={ultraActive}
                  disabled={disabled}
                  unavailable={!ultraOption}
                  unavailableReason="Ultra is not offered for this model by the active Codex CLI."
                  onChange={changeUltra}
                />
              </div>
            )}
            {showBoostControls && !serviceTiers && <FastBoost
              active={fastAvailable && visibleFast}
              available={fastAvailable}
              disabled={disabled}
              unavailableReason="Fast is not offered for this model by the active Codex CLI."
              onChange={changeFast}
            />}
            {hasOrchestrator && (
              <button
                type="button"
                className={`code-model-matrix-orchestrator ${orchestratorActive ? 'is-active' : ''} ${orchestratorUnavailable ? 'is-disabled' : ''} ${orchestratorLocked ? 'is-locked' : ''}`.trim()}
                data-testid="code-model-matrix-orchestrator"
                aria-pressed={orchestratorActive}
                disabled={disabled || orchestratorUnavailable || orchestratorLocked}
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
            <span className="code-model-matrix-current" aria-live="polite">
              {dragSelection
                ? formatCurrentCaption(visibleRow.model.label, visibleReasoning?.label || '')
                : isHoverPreview
                  ? formatCurrentCaption(scopeRow.model.label, scopeReasoning?.label || '')
                : pendingProfile
                  ? formatCurrentCaption(controlModel.label, controlReasoningLabel)
                : formatCurrentCaption(current.label, currentReasoningLabel || reasoning[currentReasoningIndex]?.label || '')}
            </span>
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
