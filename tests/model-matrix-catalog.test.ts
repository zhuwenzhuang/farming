import assert from 'node:assert/strict'
import test from 'node:test'
import { modelMatrixFamily } from '../src/components/code/ModelMatrixPicker'
import { isQuantumElementCatalog, resolveQuantumScopeState } from '../src/components/code/ModelMatrixQuantumScope'

test('matrix inventory preserves provider ordering, unfamiliar identities and model-specific efforts', () => {
  const models = [
    { value: 'future-model', label: 'Future', reasoning: [{ value: 'high', label: 'High' }] },
    { value: 'gpt-6-astra', label: 'GPT 6.0 Astra', reasoning: [
      { value: 'high', label: 'High' }, { value: 'ultra', label: 'Ultra' },
    ] },
    { value: 'gpt-5.6-sol', label: 'Sol', reasoning: [{ value: 'medium', label: 'Medium' }] },
  ]
  const rows = modelMatrixFamily(models, 'gpt-5.6-sol')!
  assert.deepEqual(rows.map(row => row.value), models.map(model => model.value))
  assert.equal(rows[0]?.variant, 'neutral')
  assert.equal(rows[1]?.variant, 'astra')
  assert.deepEqual(rows.map(row => row.reasoning), models.map(model => model.reasoning))
  assert.deepEqual(modelMatrixFamily(models, 'gpt-6-astra'), rows)
  assert.equal(isQuantumElementCatalog(rows), false)
})

test('matrix does not invent cells for missing reasoning capabilities or a missing current model', () => {
  const models = [
    { value: 'plain', label: 'Plain', reasoning: [] },
    { value: 'ultra-only', label: 'Ultra only', reasoning: [{ value: 'ultra', label: 'Ultra' }] },
    { value: 'gpt-6-astra', label: 'Astra', reasoning: [{ value: 'high', label: 'High' }] },
    { value: 'future', label: 'Future', reasoning: [{ value: 'medium', label: 'Medium' }] },
  ]
  assert.deepEqual(modelMatrixFamily(models, 'gpt-6-astra')?.map(row => row.value), ['gpt-6-astra', 'future'])
  assert.equal(modelMatrixFamily(models, 'missing'), null)
  assert.equal(modelMatrixFamily(models, 'plain'), null)
})

test('quantum scope classifies Gemini element excited states, orchestrator molecules, and external models', () => {
  const reasoning = [
    { value: 'low', label: '低' },
    { value: 'medium', label: '中' },
    { value: 'high', label: '高' },
    { value: 'xhigh', label: '超高' },
  ]
  const models = [
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon', reasoning },
    { value: 'gemini-4-carbon', label: 'Gemini 4 Carbon', reasoning },
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', reasoning },
    { value: 'orch-1', label: 'Orchestrator (Fast)', reasoning },
    { value: 'orch-2', label: 'Orchestrator (Balanced)', reasoning },
    { value: 'orch-3', label: 'Orchestrator (Deep)', reasoning },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', reasoning },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', reasoning },
  ]
  const rows = modelMatrixFamily(models, 'gemini-4-neon')!
  assert.equal(isQuantumElementCatalog(rows), true)
  assert.deepEqual(rows.slice(3, 6).map(row => row.shortLabel), [
    'Orchestrator (Fast)',
    'Orchestrator (Balanced)',
    'Orchestrator (Deep)',
  ])

  const neonLow = resolveQuantumScopeState(rows[0]!, 0, rows, 'low', 0, 4)
  const neonHigh = resolveQuantumScopeState(rows[0]!, 0, rows, 'high', 2, 4)
  assert.equal(neonLow.badge, '10 Ne')
  assert.equal(neonLow.configEn, '2s² 2p⁶')
  assert.equal(neonLow.neonGlow, false)
  assert.equal(neonHigh.configEn, '2p⁵ 3p¹')
  assert.equal(neonHigh.neonGlow, true)

  const carbonHigh = resolveQuantumScopeState(rows[1]!, 1, rows, 'high', 2, 4)
  assert.equal(carbonHigh.badge, '6 C')
  assert.equal(carbonHigh.configEn, '2s¹ 2p³')
  assert.equal(carbonHigh.visualMode, 'c-2')

  const hydroXHigh = resolveQuantumScopeState(rows[2]!, 2, rows, 'xhigh', 3, 4)
  assert.equal(hydroXHigh.badge, '1 H')
  assert.equal(hydroXHigh.configEn, '4f¹')
  assert.equal(hydroXHigh.visualMode, 'h-3')

  assert.deepEqual(
    [3, 4, 5].map(idx => resolveQuantumScopeState(rows[idx]!, idx, rows, 'high', 2, 4).badge),
    ['Mol-2', 'Mol-3', 'Mol-4'],
  )
  assert.equal(resolveQuantumScopeState(rows[6]!, 6, rows, 'high', 2, 4).kind, 'opus')
  assert.equal(resolveQuantumScopeState(rows[7]!, 7, rows, 'medium', 1, 4).kind, 'sonnet')
})
