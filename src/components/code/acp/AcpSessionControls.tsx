import { useEffect, useState, type RefObject } from 'react'
import { requestCodexModelCatalog } from '../useCodexModelCatalog'
import { CheckGlyph, ChevronDownGlyph, ChevronRightGlyph, HandGlyph, SpeedGlyph } from '@/components/IconGlyphs'
import type { CodeCopy } from '../copy'
import type {
  AcpSessionConfigBoolean,
  AcpSessionConfigOption,
  AcpSessionConfigSelect,
  AcpSessionConfigSelectOption,
  AcpSessionSnapshot,
} from './types'
import { ComposerSpeedIndicator, isSpecialEffort, ModelMatrixPicker, modelMatrixFamily } from '../ModelMatrixPicker'
import { isQuantumElementCatalog } from '../ModelMatrixQuantumScope'

export type AcpComposerMenu = 'commands' | 'mode' | 'model' | null

export type ComposerControls = Pick<AcpSessionSnapshot,
  'sessionId' | 'configOptions' | 'currentModeId' | 'modes' | 'deferredConfigOptions' | 'state'>

export function selectOptions(option: AcpSessionConfigSelect) {
  return option.options.flatMap(candidate => (
    'options' in candidate ? candidate.options : [candidate]
  ))
}

function modelExplicitReasoningOptions(model: AcpSessionConfigSelectOption) {
  const farming = model._meta?.farming
  const config = farming && typeof farming === 'object' && 'modelConfig' in farming
    ? farming.modelConfig : null
  if (config && typeof config === 'object' && 'version' in config && config.version === 1
    && 'reasoningOptions' in config && Array.isArray(config.reasoningOptions)
    && config.reasoningOptions.every((option: unknown): option is AcpSessionConfigSelectOption => (
      option !== null && typeof option === 'object'
      && 'value' in option && typeof option.value === 'string'
      && 'name' in option && typeof option.name === 'string'
    ))) return config.reasoningOptions as AcpSessionConfigSelectOption[]
  return null
}

const DEFAULT_QUANTUM_REASONING: AcpSessionConfigSelectOption[] = [
  { value: 'low', name: 'Low' },
  { value: 'medium', name: 'Medium' },
  { value: 'high', name: 'High' },
  { value: 'xhigh', name: 'Extra' },
]

interface ObservedReasoningCache {
  reasoningId: string
  widestOptions: AcpSessionConfigSelectOption[]
  byModel: Map<string, AcpSessionConfigSelectOption[]>
  rememberedEffort: Map<string, string>
}

const observedReasoningBySession = new Map<string, ObservedReasoningCache>()
const MAX_OBSERVED_SESSIONS = 32

function observedReasoningForSession(sessionId: string): ObservedReasoningCache {
  const key = sessionId || '__default__'
  const existing = observedReasoningBySession.get(key)
  if (existing) {
    observedReasoningBySession.delete(key)
    observedReasoningBySession.set(key, existing)
    return existing
  }
  const created: ObservedReasoningCache = {
    reasoningId: '',
    widestOptions: [],
    byModel: new Map(),
    rememberedEffort: new Map(),
  }
  observedReasoningBySession.set(key, created)
  while (observedReasoningBySession.size > MAX_OBSERVED_SESSIONS) {
    const oldest = observedReasoningBySession.keys().next().value
    if (oldest !== undefined) observedReasoningBySession.delete(oldest)
  }
  return created
}

function optionMatches(option: AcpSessionConfigOption, pattern: RegExp) {
  return pattern.test(`${option.id} ${option.name} ${option.category || ''}`)
}

export function findSelectOptionIn(options: AcpSessionConfigOption[], pattern: RegExp) {
  return options.find((option): option is AcpSessionConfigSelect => (
    option.type === 'select' && optionMatches(option, pattern)
  ))
}

function findBooleanOptionIn(options: AcpSessionConfigOption[], pattern: RegExp) {
  return options.find((option): option is AcpSessionConfigBoolean => (
    option.type === 'boolean' && optionMatches(option, pattern)
  ))
}

function findSelectOption(session: ComposerControls, pattern: RegExp) {
  return findSelectOptionIn(session.configOptions, pattern)
}

function findBooleanOption(session: ComposerControls, pattern: RegExp) {
  return findBooleanOptionIn(session.configOptions, pattern)
}

function currentSelectOption(option: AcpSessionConfigSelect | undefined) {
  return option ? selectOptions(option).find(candidate => candidate.value === option.currentValue) : undefined
}

function compactModelLabel(label: string) {
  const compact = label.trim().replace(/^gpt[-\s]+(?=\d)/i, '')
  return compact || label
}

function ModeIcon({ modeId }: { modeId: string }) {
  if (modeId === 'read-only' || modeId === 'plan') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3.5 12s3.1-5 8.5-5 8.5 5 8.5 5-3.1 5-8.5 5-8.5-5-8.5-5Z" />
        <circle cx="12" cy="12" r="2.4" />
      </svg>
    )
  }

  if (modeId === 'default') return <HandGlyph className="code-approval-hand-glyph" />

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.6 19 6v5.5c0 4.2-2.7 7.6-7 8.9-4.3-1.3-7-4.7-7-8.9V6l7-2.4Z" />
      {modeId === 'agent-full-access' || modeId === 'bypassPermissions' ? (
        <>
          <path d="M12 8v5" />
          <path d="M12 16.4h.01" />
        </>
      ) : modeId === 'dontAsk' ? (
        <path d="M9.5 12h5" />
      ) : ['agent', 'auto', 'acceptEdits', 'agent_decides', 'build'].includes(modeId) ? (
        <path d="m9.5 12.4 1.8 1.6 3.5-4" />
      ) : (
        <circle cx="12" cy="12" r="2.4" />
      )}
    </svg>
  )
}

function modeColor(modeId: string) {
  if (['agent', 'auto', 'acceptEdits', 'agent_decides', 'build'].includes(modeId)) return 'blue'
  if (['agent-full-access', 'bypassPermissions'].includes(modeId)) return 'orange'
  return 'muted'
}

function sessionModeConfig(session: ComposerControls) {
  return session.configOptions.find((option): option is AcpSessionConfigSelect => (
    option.type === 'select' && (option.id === 'mode' || option.category === 'mode')
  ))
}

function SelectOptions({
  option,
  currentValue,
  disabled,
  label,
  onSelect,
}: {
  option: AcpSessionConfigSelect
  currentValue: string
  disabled: boolean
  label: (candidate: AcpSessionConfigSelectOption) => string
  onSelect: (value: string) => void
}) {
  return selectOptions(option).map(candidate => (
    <button
      key={candidate.value}
      type="button"
      className={`code-menu-item code-model-option ${candidate.value === currentValue ? 'selected' : ''}`}
      role="menuitemradio"
      aria-checked={candidate.value === currentValue}
      disabled={disabled}
      onClick={() => onSelect(candidate.value)}
    >
      <span className="code-model-option-copy">
        <span>{label(candidate)}</span>
      </span>
      {candidate.value === currentValue ? <span className="code-menu-check" aria-hidden="true"><CheckGlyph /></span> : null}
    </button>
  ))
}

export function AcpModeControl({
  anchorRef,
  triggerRef,
  session,
  updatingId,
  disabled,
  copy,
  open,
  onToggle,
  onSetMode,
  onSetConfigOption,
}: {
  anchorRef?: RefObject<HTMLDivElement | null>
  triggerRef?: RefObject<HTMLButtonElement | null>
  session: ComposerControls
  updatingId: string
  disabled: boolean
  copy: CodeCopy
  open: boolean
  onToggle: () => void
  onSetMode: (modeId: string) => void
  onSetConfigOption: (configId: string, value: string) => void
}) {
  const advertisedModes = session.modes?.availableModes || []
  const modeConfig = sessionModeConfig(session)
  const usesConfigOption = advertisedModes.length === 0 && Boolean(modeConfig)
  const modes = advertisedModes.length > 0
    ? advertisedModes
    : modeConfig
      ? selectOptions(modeConfig).map(mode => ({ id: mode.value, name: mode.name, description: mode.description }))
      : []
  if (modes.length === 0) return null
  const currentModeId = session.currentModeId || session.modes?.currentModeId || modeConfig?.currentValue || ''
  const currentMode = modes.find(mode => mode.id === currentModeId) || modes[0]
  const currentModeLabel = copy.acpModeLabel(currentMode?.id || currentModeId, currentMode?.name || currentModeId)
  const currentModeDescription = currentMode?.description
    ? copy.acpModeDescription(currentMode.id, currentMode.description)
    : ''

  return (
    <div className="code-composer-menu-anchor" ref={anchorRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`code-composer-approval ${modeColor(currentModeId)}`}
        data-testid="code-acp-mode"
        data-acp-value={currentModeId}
        aria-label={copy.agentPermissionMode}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled || Boolean(updatingId) || (modes.length === 1 && session.state === 'draft')}
        onClick={onToggle}
      >
        <span className="code-tool-icon" aria-hidden="true"><ModeIcon modeId={currentModeId} /></span>
        <span className="code-composer-approval-label">{currentModeLabel}</span>
        <span className="code-chevron" aria-hidden="true"><ChevronDownGlyph /></span>
      </button>
      {open ? (
        <div className="code-menu-surface code-approval-menu code-composer-menu" role="menu" data-testid="code-acp-mode-menu">
          <div className="code-approval-menu-header">
            <span>{copy.agentPermissionMode}</span>
            {currentModeDescription ? <small>{currentModeDescription}</small> : null}
          </div>
          {modes.map(mode => (
            <button
              key={mode.id}
              type="button"
              className={`code-menu-item code-menu-item-rich code-approval-option ${mode.id === currentModeId ? 'selected' : ''}`}
              role="menuitemradio"
              aria-checked={mode.id === currentModeId}
              disabled={disabled || Boolean(updatingId)}
              onClick={() => usesConfigOption && modeConfig
                ? onSetConfigOption(modeConfig.id, mode.id)
                : onSetMode(mode.id)}
            >
              <span className={`code-approval-option-icon ${modeColor(mode.id)}`} aria-hidden="true"><ModeIcon modeId={mode.id} /></span>
              <span className="code-approval-option-copy">
                <span>{copy.acpModeLabel(mode.id, mode.name)}</span>
                {mode.description ? <small>{copy.acpModeDescription(mode.id, mode.description)}</small> : null}
              </span>
              {mode.id === currentModeId ? <span className="code-menu-check" aria-hidden="true"><CheckGlyph /></span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PersistentProfileCheck({ model, label, zh, onCreate }: {
  model: string
  label: string
  zh: boolean
  onCreate: () => void
}) {
  const [status, setStatus] = useState<'checking' | 'available' | 'missing' | 'failed'>('checking')
  useEffect(() => {
    if (status !== 'checking') return
    const controller = new AbortController()
    void requestCodexModelCatalog('default', fetch, controller.signal).then(catalog => {
      if (controller.signal.aborted) return
      const match = catalog.find(item => item.value === model)
      const supported = match?.reasoningLevels?.some(level => level.value === 'persistent')
      setStatus(!catalog.length ? 'failed' : supported ? 'available' : 'missing')
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('failed')
    })
    return () => controller.abort()
  }, [model, status])

  return (
    <div className="code-model-profile-check" role="status">
      {status === 'checking' && (zh ? '正在检查默认配置…' : 'Checking the default profile…')}
      {status === 'missing' && (zh ? '当前配置和默认配置均未提供该模型的持久模式。'
        : 'Neither the current nor the default profile offers Persistent for this model.')}
      {status === 'failed' && <>
        {zh ? '无法检查默认配置。' : 'Could not check the default profile.'}
        <button type="button" className="code-feedback-action" onClick={() => setStatus('checking')}>
          {zh ? '重试' : 'Retry'}
        </button>
      </>}
      {status === 'available' && <>
        <span>{zh ? `新建后选择 ${label}，再点 ∞ 开启持久模式。`
          : `The default profile supports Persistent. In the new Agent, select ${label} and click ∞.`}</span>
        <button type="button" className="code-feedback-action" onClick={onCreate}>
          {zh ? '用默认配置新建 Agent' : 'New Agent with default profile'}
        </button>
      </>}
    </div>
  )
}

export function AcpModelControl({
  onNewDefaultAgent,
  anchorRef,
  triggerRef,
  session,
  confirmedConfigOptions,
  pendingConfigChanges = [],
  updatingId,
  disabled: externallyDisabled,
  copy,
  open,
  pane,
  onToggle,
  onSetPane,
  onSetConfigOption,
  onSetProfile,
  onSetSpeedInline,
}: {
  onNewDefaultAgent?: () => void
  anchorRef?: RefObject<HTMLDivElement | null>
  triggerRef?: RefObject<HTMLButtonElement | null>
  session: ComposerControls
  confirmedConfigOptions?: AcpSessionSnapshot['configOptions'] | null
  pendingConfigChanges?: Array<{ configId: string; value: string | boolean }>
  updatingId: string
  disabled: boolean
  copy: CodeCopy
  open: boolean
  pane: 'model' | 'speed' | null
  onToggle: () => void
  onSetPane: (pane: 'model' | 'speed' | null) => void
  onSetConfigOption: (configId: string, value: string | boolean) => void
  onSetProfile: (modelId: string, modelValue: string, reasoningId?: string, reasoningValue?: string) => void
  onSetSpeedInline: (configId: string, value: string | boolean) => void
}) {
  const authoritativeOptions = confirmedConfigOptions ?? session.configOptions
  const confirmedModel = findSelectOptionIn(authoritativeOptions, /(^|[\s_-])model([\s_-]|$)/i)
  const confirmedReasoning = findSelectOptionIn(authoritativeOptions, /(reasoning|thought)/i)
  const model = findSelectOption(session, /(^|[\s_-])model([\s_-]|$)/i) ?? confirmedModel
  const reasoning = findSelectOption(session, /(reasoning|thought)/i) ?? confirmedReasoning
  const fastMode = findBooleanOption(session, /(fast|speed)/i) ?? findBooleanOptionIn(authoritativeOptions, /(fast|speed)/i)
  const tier = findSelectOption(session, /(^|[\s_-])(fast|speed|service[\s_-]?tier)([\s_-]|$)/i)
    ?? findSelectOptionIn(authoritativeOptions, /(^|[\s_-])(fast|speed|service[\s_-]?tier)([\s_-]|$)/i)
  const observed = observedReasoningForSession(session.sessionId)
  // Only server-confirmed snapshots may update the capability cache. Optimistic
  // and deferred overlays combine a target model with the previous model's
  // options and must never overwrite observed per-model capabilities.
  if (session.state !== 'draft' && confirmedModel?.currentValue) {
    if (confirmedReasoning) {
      const currentOptions = selectOptions(confirmedReasoning)
      observed.reasoningId = confirmedReasoning.id
      observed.byModel.set(confirmedModel.currentValue, currentOptions)
      if (currentOptions.length >= observed.widestOptions.length) {
        observed.widestOptions = currentOptions
      }
      if (confirmedReasoning.currentValue && !isSpecialEffort(confirmedReasoning.currentValue)) {
        observed.rememberedEffort.set(confirmedModel.currentValue, confirmedReasoning.currentValue)
      }
    } else {
      observed.byModel.set(confirmedModel.currentValue, [])
    }
  }
  const selectedTier = currentSelectOption(tier)
  // Codex advertises its two-speed picker as a select, not a boolean.
  const speeds = tier ? selectOptions(tier) : []
  const binarySpeed = speeds.length === 2 && speeds.some(item => item.value === 'default')
    && speeds.some(item => item.value === 'priority')
  const selectedTierLabel = selectedTier && copy.serviceTierLabel(selectedTier.value, selectedTier.name)
  const extraOptions = session.configOptions.filter(option => (
    option !== model
    && option !== reasoning
    && option !== fastMode
    && option.category !== 'mode'
    && option.id !== 'mode'
  ))
  const modelCandidates = model ? selectOptions(model) : []
  const quantumCatalog = modelCandidates.length >= 2 && isQuantumElementCatalog(
    modelCandidates.map(candidate => ({ value: candidate.value, label: candidate.name })),
  )
  // Never infer Persistent support from a different model's catalog.
  const fallbackReasoningOptions = (observed.widestOptions.length > 0
    ? observed.widestOptions
    : (confirmedReasoning ? selectOptions(confirmedReasoning) : DEFAULT_QUANTUM_REASONING))
    .filter(option => option.value !== 'persistent')
  const matrixModels = model && (confirmedReasoning || reasoning || quantumCatalog)
    ? modelCandidates.map(candidate => {
      const explicit = modelExplicitReasoningOptions(candidate)
      const cached = observed.byModel.get(candidate.value)
      const candidateOptions = explicit
        ?? cached
        ?? (quantumCatalog && /\borchestrator\b/i.test(candidate.name) ? [] : fallbackReasoningOptions)
      return {
        value: candidate.value,
        label: candidate.name,
        hasModelConfig: explicit !== null,
        reasoning: candidateOptions.map(option => ({
          value: option.value,
          label: copy.reasoningOptionLabel(option.value, option.name),
        })),
      }
    })
    : []

  const pendingOrDeferredChanges = pendingConfigChanges.length > 0
    ? pendingConfigChanges
    : (session.deferredConfigOptions || [])
  const pendingModelChange = model
    ? pendingOrDeferredChanges.find(change => change.configId === model.id && typeof change.value === 'string')
    : undefined
  const pendingReasoningChange = pendingOrDeferredChanges.find(change => (
    typeof change.value === 'string'
    && (
      (reasoning && change.configId === reasoning.id)
      || (observed.reasoningId && change.configId === observed.reasoningId)
      || /(reasoning|thought)/i.test(change.configId)
    )
  ))
  const activeModelValue = typeof pendingModelChange?.value === 'string'
    ? pendingModelChange.value
    : (model?.currentValue || '')
  const activeMatrixModel = matrixModels.find(candidate => candidate.value === activeModelValue)
  const activeReasoningValue = activeMatrixModel && activeMatrixModel.reasoning.length === 0
    ? ''
    : typeof pendingReasoningChange?.value === 'string'
      ? pendingReasoningChange.value
      : (activeModelValue === confirmedModel?.currentValue
        ? (confirmedReasoning?.currentValue || '')
        : (reasoning?.currentValue || observed.rememberedEffort.get(activeModelValue) || ''))
  const currentModel = model ? selectOptions(model).find(candidate => candidate.value === activeModelValue) : undefined
  const activeReasoningRawOptions = activeModelValue
    ? (observed.byModel.get(activeModelValue) ?? (confirmedReasoning ? selectOptions(confirmedReasoning) : fallbackReasoningOptions))
    : []
  const currentReasoningOption = activeReasoningValue
    ? (
      (reasoning ? selectOptions(reasoning).find(candidate => candidate.value === activeReasoningValue) : undefined)
      ?? activeReasoningRawOptions.find(candidate => candidate.value === activeReasoningValue)
    )
    : undefined
  const hasMatrix = Boolean(modelMatrixFamily(matrixModels, activeModelValue))
  if (!model && !reasoning && !fastMode && extraOptions.length === 0) return null
  const disabled = externallyDisabled || Boolean(updatingId) || session.state === 'connecting'

  return (
    <div className="code-composer-menu-anchor model-picker" ref={anchorRef}>
      <button
        ref={triggerRef}
        type="button"
        className="code-composer-model-picker"
        data-testid="code-acp-model-picker"
        data-agent-model-preset={`${activeModelValue}:${activeReasoningValue}`}
        aria-label={copy.modelAndReasoning}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        title={[currentModel?.name, currentReasoningOption?.name, selectedTierLabel || (fastMode?.currentValue ? fastMode.name : '')].filter(Boolean).join(' · ')}
        onClick={onToggle}
      >
        {fastMode?.currentValue || (selectedTier && !['off', 'default'].includes(selectedTier.value))
          ? <ComposerSpeedIndicator label={selectedTierLabel || undefined} /> : null}
        <span className="code-composer-model-label desktop">{compactModelLabel(currentModel?.name || activeModelValue || 'Model')}</span>
        <span className="code-composer-model-label mobile">{compactModelLabel(currentModel?.name || activeModelValue || 'Model')}</span>
        {activeReasoningValue === 'persistent'
          ? <span className="code-composer-model-picker-muted is-persistent">∞ {copy.reasoningOptionLabel('persistent', 'Persistent')}</span>
          : currentReasoningOption && <>
            <span className="code-composer-model-picker-muted desktop">{currentReasoningOption.name}</span>
            <span className="code-composer-model-picker-muted mobile">{currentReasoningOption.name}</span>
          </>}
        <span className="code-chevron" aria-hidden="true"><ChevronDownGlyph /></span>
      </button>
      {open ? (
        <div className={`code-menu-surface code-model-picker-menu code-composer-menu ${hasMatrix ? 'has-matrix' : ''}`} role="menu" data-testid="code-acp-model-menu">
          <ModelMatrixPicker
            models={matrixModels}
            persistentHelp={onNewDefaultAgent && (target => (
              <PersistentProfileCheck key={target.value} model={target.value} label={target.label}
                zh={copy.modelAndReasoning === '模型与推理'} onCreate={onNewDefaultAgent} />
            ))}
            currentModel={activeModelValue}
            currentReasoning={activeReasoningValue}
            rememberedReasoning={observed.rememberedEffort}
            updating={Boolean(updatingId)}
            fastAvailable={binarySpeed || Boolean(fastMode)}
            fast={binarySpeed ? tier?.currentValue === 'priority' : fastMode?.currentValue === true}
            language={copy.modelAndReasoning === '模型与推理' ? 'zh' : 'en'}
            serviceTiers={tier && !binarySpeed ? {
              label: copy.speed, value: tier.currentValue,
              options: speeds.map(option => ({ value: option.value, label: copy.serviceTierLabel(option.value, option.name) })),
              onChange: value => onSetSpeedInline(tier.id, value),
            } : undefined}
            disabled={disabled}
            onSelect={(modelValue, reasoningValue) => {
              if (!model) return
              if (!reasoningValue) {
                onSetProfile(model.id, modelValue)
                return
              }
              const targetReasoningId = confirmedReasoning?.id || reasoning?.id || observed.reasoningId || 'thought_level'
              onSetProfile(model.id, modelValue, targetReasoningId, reasoningValue)
            }}
            onFastChange={value => {
              if (tier && binarySpeed) onSetSpeedInline(tier.id, value ? 'priority' : 'default')
              else if (fastMode) onSetSpeedInline(fastMode.id, value)
            }}
            advanced={(
              <>
          {reasoning ? (
            <>
              <div className="code-model-menu-header">{copy.reasoning}</div>
              <SelectOptions
                option={reasoning}
                currentValue={reasoning.currentValue}
                disabled={disabled}
                label={candidate => copy.reasoningOptionLabel(candidate.value, candidate.name)}
                onSelect={value => onSetConfigOption(reasoning.id, value)}
              />
              <div className="code-context-menu-separator" role="separator" />
            </>
          ) : null}
          {model ? (
            <div className="code-model-nested-anchor">
              <button
                type="button"
                className={`code-menu-item code-model-nested-trigger ${pane === 'model' ? 'selected' : ''}`}
                role="menuitem"
                data-testid="code-acp-model-submenu-trigger"
                disabled={disabled}
                onClick={() => onSetPane(pane === 'model' ? null : 'model')}
              >
                <span>{currentModel?.name || model.currentValue}</span>
                <ChevronRightGlyph className="code-menu-chevron-right" />
              </button>
              {pane === 'model' ? (
                <div className="code-menu-surface code-menu-inline code-model-submenu code-composer-menu" role="menu" data-testid="code-acp-model-submenu">
                  <SelectOptions
                    option={model}
                    currentValue={model.currentValue}
                    disabled={disabled}
                    label={candidate => candidate.name}
                    onSelect={value => onSetConfigOption(model.id, value)}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {fastMode ? (
            <div className="code-model-nested-anchor">
              <button
                type="button"
                className={`code-menu-item code-model-nested-trigger ${pane === 'speed' ? 'selected' : ''}`}
                role="menuitem"
                data-testid="code-acp-speed-submenu-trigger"
                disabled={disabled}
                onClick={() => onSetPane(pane === 'speed' ? null : 'speed')}
              >
                <span>{copy.speed}</span>
                <ChevronRightGlyph className="code-menu-chevron-right" />
              </button>
              {pane === 'speed' ? (
                <div className="code-menu-surface code-menu-inline code-speed-submenu code-composer-menu" role="menu" data-testid="code-acp-speed-submenu">
                  {[false, true].map(value => (
                    <button
                      key={String(value)}
                      type="button"
                      className={`code-menu-item code-model-option ${fastMode.currentValue === value ? 'selected' : ''}`}
                      role="menuitemradio"
                      aria-checked={fastMode.currentValue === value}
                      disabled={disabled}
                      onClick={() => onSetConfigOption(fastMode.id, value)}
                    >
                      <span className="code-model-option-copy">
                        <span className="code-speed-option-label">
                          {value ? <span className="code-speed-option-icon" aria-hidden="true"><SpeedGlyph /></span> : null}
                          <span>{value ? fastMode.name : copy.serviceTierLabel('default', 'Standard')}</span>
                        </span>
                        <small>{value ? (fastMode.description || copy.serviceTierDescription('priority', '')) : copy.serviceTierDescription('default', '')}</small>
                      </span>
                      {fastMode.currentValue === value ? <span className="code-menu-check" aria-hidden="true"><CheckGlyph /></span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {extraOptions.map(option => option.type === 'select' ? (
            <div key={option.id}>
              <div className="code-context-menu-separator" role="separator" />
              <div className="code-model-menu-header">{option === tier ? copy.speed : option.name}</div>
              <SelectOptions
                option={option}
                currentValue={option.currentValue}
                disabled={disabled}
                label={candidate => option === tier ? copy.serviceTierLabel(candidate.value, candidate.name) : candidate.name}
                onSelect={value => onSetConfigOption(option.id, value)}
              />
            </div>
          ) : (
            <button
              key={option.id}
              type="button"
              className={`code-menu-item code-model-option ${option.currentValue ? 'selected' : ''}`}
              role="menuitemcheckbox"
              aria-checked={option.currentValue}
              disabled={disabled}
              onClick={() => onSetConfigOption(option.id, !option.currentValue)}
            >
              <span className="code-model-option-copy">
                <span>{option.name}</span>
                {option.description ? <small>{option.description}</small> : null}
              </span>
              {option.currentValue ? <span className="code-menu-check" aria-hidden="true"><CheckGlyph /></span> : null}
            </button>
          ))}
              </>
            )}
          />
        </div>
      ) : null}
    </div>
  )
}
