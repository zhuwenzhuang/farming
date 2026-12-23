import assert from 'node:assert/strict'
import test from 'node:test'
import { applyComposerSelection, historyControls, selectForDraft } from '../src/components/code/history-composer-controls'

const controller = new AbortController()
const defaults = { model: 'default-model', effort: 'low', mode: 'default', modes: ['default', 'acceptEdits'] }
const target = { provider: 'provider-a', providerHomeId: 'work', sessionId: 'thread' }
const item = { ...target, id: 'thread', title: '', cwd: '/app', model: 'previous-model', effort: 'high', updatedAt: '' }

test('history model and effort take precedence and choices stay within the provider and Home', () => {
  const controls = historyControls('handle', { ...target, session: item }, defaults, undefined, [], [
    item, { ...item, provider: 'provider-b', model: 'wrong-provider' },
    { ...item, providerHomeId: 'other', model: 'wrong-home' },
  ], [], false)
  assert.equal(controls.currentModeId, 'default')
  assert.deepEqual(controls.configOptions.map(option => option.currentValue), ['previous-model', 'high'])
  assert.doesNotMatch(JSON.stringify(controls), /wrong-/)
  const pick = selectForDraft(undefined, [
    { configId: 'mode', value: 'acceptEdits' },
    { configId: 'model', value: 'new-model' }, { configId: 'effort', value: 'medium' },
  ], defaults)
  assert.equal(pick.mode, 'acceptEdits')
  assert.equal(pick.effort, 'medium')
  assert.equal(selectForDraft(pick, [{ configId: 'model', value: 'next' }], defaults).effort, undefined)
})

const options = [
  { type: 'select', id: 'model_id', name: 'Model', currentValue: 'old' },
  { type: 'select', id: 'thinking', category: 'thought_level', currentValue: 'low' },
  { type: 'select', id: 'allow_all', name: 'Permissions', currentValue: 'off', options: [{ value: 'on' }, { value: 'off' }] },
]
const session = { sessionId: 'thread', configOptions: options }

test('explicit settings resolve native option IDs and require exact confirmation', async t => {
  const configOptions = [
    { configId: 'model_id', value: 'new' }, { configId: 'thinking', value: 'high' }, { configId: 'allow_all', value: 'on' },
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    if (!init?.method) return Response.json({ session })
    assert.deepEqual(JSON.parse(String(init.body)), { expectedSessionId: 'thread', configOptions })
    return Response.json({ sessionId: 'thread', configOptions: options.map((option, i) =>
      ({ ...option, currentValue: configOptions[i].value })) })
  })
  await applyComposerSelection('agent', 'thread', { model: 'new', effort: 'high', mode: 'on', modeConfigId: 'allow_all' }, controller.signal, false)
  assert.equal(fetch.mock.callCount(), 2)
})

for (const failure of ['wrong session', 'missing mode', 'rejected', 'deferred', 'unconfirmed', 'timeout']) {
  test('blocks queue admission on ' + failure + ' without replay', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
      if (!init?.method) return Response.json({ session: failure === 'wrong session' ? { ...session, sessionId: 'other' } : session })
      if (failure === 'timeout') throw new Error('timed out')
      if (failure === 'rejected') return Response.json({ error: 'denied' }, { status: 409 })
      return Response.json({ ...session, deferred: failure === 'deferred' })
    })
    await assert.rejects(applyComposerSelection('agent', 'thread', {
      model: 'new', mode: failure === 'missing mode' ? 'unsupported' : undefined,
    }, controller.signal, false))
    assert.equal(fetch.mock.callCount(), ['wrong session', 'missing mode'].includes(failure) ? 1 : 2)
  })
}

test('a restored permission override is surfaced before other changes without applying cached defaults', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ session: {
    ...session, currentModeId: 'agent-full-access',
  } }))
  const mismatch = await applyComposerSelection('agent', 'thread', { model: 'new' }, controller.signal, false, { mode: 'agent' })
  assert.deepEqual(mismatch, { changedMode: 'agent-full-access' })
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(await applyComposerSelection('agent', 'thread', {}, controller.signal, false, { mode: 'agent-full-access' }), undefined)
  assert.equal(fetch.mock.callCount(), 2)
})

test('provider permission options take precedence over unrelated build modes', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ session: { ...session, currentModeId: 'build' } }))
  const result = await applyComposerSelection('agent', 'thread', {}, controller.signal, false, { mode: 'on', modeConfigId: 'allow_all' })
  assert.deepEqual(result, { changedMode: 'off' })
})
