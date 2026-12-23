import type { Agent } from '@/types/agent'
import { appPath } from '@/lib/base-path'
import { getAcpSessionStateSnapshot } from './acp/acp-session-state-pool'
import { findSelectOptionIn, selectOptions, type ComposerControls } from './acp/AcpSessionControls'
import type { AcpSessionConfigSelect, AcpSessionSnapshot } from './acp/types'
import type { ComposerSelection } from './composer-state'
import type { HistorySessionPreviewTarget } from './HistorySessionPreviewPane'
import type { AgentSessionHistoryItem, CodexModelOption } from './types'

export interface ComposerDefaults {
  model: string
  effort: string
  mode: string
  modeConfigId?: string
  modes: string[]
}

const modelPattern = /(^|[\s_-])model([\s_-]|$)/i
const reasoningPattern = /(reasoning|thought|effort)/i

export function historyControls(
  handle: string, target: HistorySessionPreviewTarget, defaults: ComposerDefaults | null,
  selection: ComposerSelection | undefined, catalog: CodexModelOption[],
  history: readonly AgentSessionHistoryItem[], agents: readonly Agent[], zh: boolean,
): ComposerControls {
  const home = target.providerHomeId || 'default'
  const models = new Map(catalog.map(item => [item.value, item]))
  // Use only advertised choices, never another session's selected values.
  const modes = new Set(defaults?.modes)
  for (const agent of agents) {
    if (agent.providerSessionProvider !== target.provider || (agent.providerHomeId || 'default') !== home
      || agent.cwd !== (target.session?.cwd || target.workspace) || agent.runtimeBinding?.kind !== 'acp') continue
    const { session, confirmedConfigOptions } = getAcpSessionStateSnapshot(agent.id)
    if (!confirmedConfigOptions) continue
    const model = findSelectOptionIn(confirmedConfigOptions, modelPattern)
    const reasoning = findSelectOptionIn(confirmedConfigOptions, reasoningPattern)
    if (model && !catalog.length) for (const item of selectOptions(model)) {
      const entry = models.get(item.value) ?? { value: item.value, label: item.name }
      if (item.value === model.currentValue && reasoning) {
        entry.reasoningLevels = selectOptions(reasoning).map(level => ({ value: level.value, label: level.name }))
      }
      models.set(item.value, entry)
    }
    if (!defaults) continue
    const modeOption = confirmedConfigOptions.find(option => option.id === defaults.modeConfigId
      || (!defaults.modeConfigId && (option.category === 'mode' || option.id === 'mode')))
    if (modeOption?.type === 'select') for (const option of selectOptions(modeOption)) modes.add(option.value)
    if (!defaults.modeConfigId) for (const option of session?.modes?.availableModes || []) modes.add(option.id)
  }
  const currentModel = selection?.model || target.session?.model || defaults?.model || ''
  const previousEffort = target.session?.effort || (!target.session?.model ? defaults?.effort : '')
  const currentEffort = selection?.effort || (selection?.model ? '' : previousEffort) || ''
  if (!models.size) {
    for (const item of history) {
      if (item.provider !== target.provider || (item.providerHomeId || 'default') !== home || !item.model) continue
      const entry = models.get(item.model) ?? { value: item.model, label: item.model, reasoningLevels: [] }
      if (item.effort && !entry.reasoningLevels?.some(level => level.value === item.effort)) {
        entry.reasoningLevels?.push({ value: item.effort, label: item.effort })
      }
      models.set(item.model, entry)
    }
  }
  if (!models.has(currentModel)) models.set(currentModel, { value: currentModel, label: currentModel || (zh ? '默认模型' : 'Default model') })
  const configOptions: AcpSessionConfigSelect[] = [{
    id: 'model', name: 'Model', type: 'select', currentValue: currentModel,
    options: [...models.values()].map(item => ({
      value: item.value, name: item.label,
      _meta: { farming: { modelConfig: { version: 1, reasoningOptions:
        (item.reasoningLevels ?? []).map(level => ({ value: level.value, name: level.label })),
      } } },
    })),
  }]
  const efforts = new Map(models.get(currentModel)?.reasoningLevels?.map(level => [level.value, level.label]))
  if (currentEffort && !efforts.has(currentEffort)) efforts.set(currentEffort, currentEffort)
  if (efforts.size || [...models.values()].some(item => item.reasoningLevels?.length)) {
    configOptions.push({ id: 'effort', name: 'Reasoning', type: 'select', currentValue: currentEffort,
      options: [...efforts].map(([value, name]) => ({ value, name })) })
  }
  const currentModeId = selection?.mode || defaults?.mode || 'inherit'
  if (!defaults?.mode) modes.add('inherit')
  modes.add(currentModeId)
  const labels: Record<string, string> = {
    inherit: zh ? '默认权限' : 'Default permissions', on: zh ? '完全访问' : 'Full access',
    off: zh ? '手动批准' : 'Manual approval', yolo: zh ? '完全访问' : 'Full access',
  }
  return {
    sessionId: 'draft:' + handle, state: 'draft', configOptions, currentModeId,
    modes: { currentModeId, availableModes: [...modes].map(id => ({ id, name: labels[id] || id })) },
  }
}

export function selectForDraft(previous: ComposerSelection | undefined,
  changes: Array<{ configId: string; value: string | boolean }>, defaults: ComposerDefaults | null) {
  const next = { ...previous }
  for (const { configId, value } of changes) {
    if (typeof value !== 'string') continue
    if (configId === 'mode') {
      next.mode = value === 'inherit' ? undefined : value
      next.modeConfigId = defaults?.modeConfigId
    } else if (configId === 'model') {
      next.model = value || undefined
      next.effort = undefined
    } else if (configId === 'effort') next.effort = value || undefined
  }
  return next
}

// Resolve intent against the actual session's config IDs. Never send a prompt
// after a rejected, deferred, unconfirmed or stale mutation.
export async function applyComposerSelection(agentId: string, sessionId: string, selection: ComposerSelection,
  signal: AbortSignal, zh: boolean, displayed?: Pick<ComposerDefaults, 'mode' | 'modeConfigId'>) {
  const url = appPath('/api/agents/' + encodeURIComponent(agentId) + '/acp-session')
  const failure = zh ? '会话未确认所选配置，消息未发送。请重新选择。' : 'Session did not confirm the selection. Message not sent. Choose again.'
  const read = await fetch(url + '?includeEntries=0', { signal })
  const { session } = await read.json() as { session?: AcpSessionSnapshot }
  if (!read.ok || session?.sessionId !== sessionId || !Array.isArray(session.configOptions)) throw new Error(failure)
  const patch = async (changes: object) => {
    const response = await fetch(url, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...changes, expectedSessionId: sessionId }), signal,
    })
    const data = await response.json() as { sessionId?: string; modeId?: string; deferred?: boolean; configOptions?: AcpSessionSnapshot['configOptions']; error?: string; homeDefaultsWarning?: string }
    if (!response.ok || data.deferred || data.sessionId !== sessionId || data.homeDefaultsWarning) {
      throw new Error(data.error || data.homeDefaultsWarning || failure)
    }
    return data
  }
  const changes: Array<{ configId: string; value: string }> = []
  const model = findSelectOptionIn(session.configOptions, modelPattern)
  const effort = findSelectOptionIn(session.configOptions, reasoningPattern)
  const mode = selection.mode
  const permissionId = selection.modeConfigId || displayed?.modeConfigId
  const modeOption = session.configOptions.find(option => permissionId
    ? option.id === permissionId
    : !session.modes?.availableModes.length && (option.id === 'mode' || option.category === 'mode'))
  const modeId = modeOption?.id
  // A restored override or an already running Agent can differ from the launch
  // default. Never convert that displayed default into a permission mutation.
  const actualMode = permissionId ? modeOption?.currentValue
    : session.currentModeId || session.modes?.currentModeId || modeOption?.currentValue
  if (!mode && displayed?.mode && typeof actualMode === 'string' && actualMode && actualMode !== displayed.mode) {
    return { changedMode: actualMode }
  }
  if (mode && (modeOption?.type === 'select'
    ? !selectOptions(modeOption).some(option => option.value === mode)
    : permissionId || !session.modes?.availableModes.some(item => item.id === mode))) {
    throw new Error(failure)
  }
  if (selection.model && !model) throw new Error(failure)
  if (selection.model && model && model.currentValue !== selection.model) {
    changes.push({ configId: model.id, value: selection.model })
  }
  if (selection.effort && (changes.length || effort?.currentValue !== selection.effort)) {
    changes.push({ configId: effort?.id || 'thought_level', value: selection.effort })
  }
  if (mode && modeId && modeOption.currentValue !== mode) changes.push({ configId: modeId, value: mode })
  const changeMode = mode && !modeId && actualMode !== mode
  if (session.deferredModeId || session.deferredConfigOptions?.length) throw new Error(failure)
  if (changes.length) {
    const { configOptions } = await patch({ configOptions: changes })
    if (!configOptions
      || (selection.model && findSelectOptionIn(configOptions, modelPattern)?.currentValue !== selection.model)
      || (selection.effort && findSelectOptionIn(configOptions, reasoningPattern)?.currentValue !== selection.effort)
      || (mode && modeId && configOptions.find(option => option.id === modeId)?.currentValue !== mode)) {
      throw new Error(failure)
    }
  }
  if (changeMode) {
    if ((await patch({ modeId: mode })).modeId !== mode) throw new Error(failure)
  }
}
