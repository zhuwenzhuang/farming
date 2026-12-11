import assert from 'node:assert/strict'
import test from 'node:test'
import { modelMatrixFamily } from '../src/components/code/ModelMatrixPicker'
import {
  groupOrchestratorMatrixRows,
  isQuantumElementCatalog,
  resolveQuantumScopeState,
} from '../src/components/code/ModelMatrixQuantumScope'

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
  assert.equal(groupOrchestratorMatrixRows(rows).hasOrchestrator, false)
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

test('quantum scope groups Orchestrator twins, normalizes 0-100% energy bounds, and classifies all rows', () => {
  const reasoning = [
    { value: 'low', label: '低' },
    { value: 'medium', label: '中' },
    { value: 'high', label: '高' },
    { value: 'xhigh', label: '超高' },
  ]
  const models = [
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon', reasoning },
    { value: 'gemini-4-carbon', label: 'Gemini 4 Carbon', reasoning: reasoning.slice(0, 3) },
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', reasoning },
    { value: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', reasoning: [] },
    { value: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', reasoning: [] },
    { value: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)', reasoning: [] },
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', reasoning: reasoning.slice(0, 3) },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', reasoning: reasoning.slice(0, 3) },
  ]
  const rows = modelMatrixFamily(models, 'gemini-pro-orchestrator-neon')!
  assert.equal(isQuantumElementCatalog(rows), true)
  assert.equal(rows.length, 8)

  const grouped = groupOrchestratorMatrixRows(rows)
  assert.equal(grouped.hasOrchestrator, true)
  assert.deepEqual(grouped.rows.map(row => row.shortLabel), [
    '4 Neon',
    '4 Carbon',
    '4 Hydrogen',
    'Argon',
    'Opus 5.5',
    'Sonnet 5.5',
  ])
  assert.equal(grouped.rows[0]?.orchestrator?.value, 'gemini-pro-orchestrator-neon')
  assert.equal(grouped.rows[1]?.orchestrator?.value, 'gemini-pro-orchestrator')
  assert.equal(grouped.rows[2]?.orchestrator, null)
  assert.equal(grouped.rows[3]?.base, null)
  assert.equal(grouped.rows[3]?.orchestrator?.value, 'gemini-pro-orchestrator-argon')

  const neonLow = resolveQuantumScopeState(rows[0]!, 'low', 0, 4)
  const neonHigh = resolveQuantumScopeState(rows[0]!, 'high', 2, 4)
  const neonXHigh = resolveQuantumScopeState(rows[0]!, 'xhigh', 3, 4)
  assert.equal(neonLow.badge, '10 Ne')
  assert.equal(neonLow.energyPercent, 0)
  assert.equal(neonLow.neonGlow, false)
  assert.equal(neonHigh.configEn, '2p⁵ 3p¹')
  assert.equal(neonHigh.neonGlow, true)
  assert.equal(neonXHigh.energyPercent, 100)

  const carbonLow = resolveQuantumScopeState(rows[1]!, 'low', 0, 3)
  const carbonHigh = resolveQuantumScopeState(rows[1]!, 'high', 2, 3)
  assert.equal(carbonLow.energyPercent, 0)
  assert.equal(carbonHigh.badge, '6 C')
  assert.equal(carbonHigh.configEn, '2s¹ 2p³')
  assert.equal(carbonHigh.energyPercent, 100)

  const hydroLow = resolveQuantumScopeState(rows[2]!, 'low', 0, 4)
  const hydroXHigh = resolveQuantumScopeState(rows[2]!, 'xhigh', 3, 4)
  assert.equal(hydroLow.energyPercent, 0)
  assert.equal(hydroXHigh.energyPercent, 100)
  assert.equal(hydroXHigh.configEn, '4f¹')

  const orchNeon = resolveQuantumScopeState(rows[3]!, '', 0, 0)
  const orchArgon = resolveQuantumScopeState(rows[5]!, '', 0, 0)
  assert.equal(orchNeon.kind, 'molecule')
  assert.equal(orchNeon.badge, 'Mol · Ne')
  assert.equal(orchNeon.neonGlow, true)
  assert.equal(orchNeon.energyLabel, '')
  assert.equal(orchNeon.energyPercent, -1)
  assert.equal(orchArgon.badge, 'Mol · Ar')
  assert.equal(orchArgon.indexBadge, '18')
  assert.equal(orchArgon.energyLabel, '')

  const opusLow = resolveQuantumScopeState(rows[6]!, 'low', 0, 3)
  const opusHigh = resolveQuantumScopeState(rows[6]!, 'high', 2, 3)
  assert.equal(opusLow.energyPercent, 0)
  assert.equal(opusLow.energyLabel, '1 / 3')
  assert.equal(opusHigh.energyPercent, 100)
  assert.equal(opusHigh.energyLabel, '3 / 3')

  // Sparse catalog [medium, xhigh] uses true max tier (xhigh=3), not effortCount-1
  const sparseNeonMed = resolveQuantumScopeState(rows[0]!, 'medium', 0, 2, 3)
  assert.ok(sparseNeonMed.energyPercent < 100, `expected <100%, got ${sparseNeonMed.energyPercent}`)

  // Version-preserving Orchestrator grouping binds to the right generation and keeps ambiguous targets standalone
  const multiGen = groupOrchestratorMatrixRows([
    { value: 'gemini-3-neon', label: 'Gemini 3 Neon', shortLabel: '3 Neon' },
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon', shortLabel: '4 Neon' },
    { value: 'orc-4-neon', label: 'Orchestrator (Gemini 4 Neon)', shortLabel: 'Orchestrator (4 Neon)' },
  ])
  assert.equal(multiGen.rows.length, 2)
  assert.equal(multiGen.rows[0]?.orchestrator, null)
  assert.equal(multiGen.rows[1]?.orchestrator?.value, 'orc-4-neon')

  const ambiguousGen = groupOrchestratorMatrixRows([
    { value: 'gemini-3-neon', label: 'Gemini 3 Neon', shortLabel: '3 Neon' },
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon', shortLabel: '4 Neon' },
    { value: 'orc-neon', label: 'Orchestrator (Neon)', shortLabel: 'Orchestrator (Neon)' },
  ])
  assert.equal(ambiguousGen.rows.length, 3)
  assert.equal(ambiguousGen.rows[0]?.orchestrator, null)
  assert.equal(ambiguousGen.rows[1]?.orchestrator, null)
  assert.equal(ambiguousGen.rows[2]?.base, null)
  assert.equal(ambiguousGen.rows[2]?.orchestrator?.value, 'orc-neon')
})
