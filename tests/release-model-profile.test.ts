import assert from 'node:assert/strict'
import test from 'node:test'
import { releaseModelProfile } from './e2e/internal/release-model-profile'

test('release model selection retains the fixed default without an explicit profile', () => {
  assert.deepEqual(releaseModelProfile({}), {
    primaryModel: 'gpt-6-luna', primaryEffort: 'low', launchModel: 'gpt-6-sol',
  })
})

test('release model selection accepts an explicitly reviewed same-account routing identity', () => {
  assert.deepEqual(releaseModelProfile({
    FARMING_RELEASE_CODEX_MODEL: 'group/gpt-6.1-sol',
    FARMING_RELEASE_CODEX_EFFORT: 'low',
    FARMING_RELEASE_CODEX_LAUNCH_MODEL: 'codex/gpt-6-sol',
  }), { primaryModel: 'group/gpt-6.1-sol', primaryEffort: 'low', launchModel: 'codex/gpt-6-sol' })
})

test('release model selection rejects incomplete, invalid, or identical profiles before prompting', () => {
  const valid = {
    FARMING_RELEASE_CODEX_MODEL: 'group/gpt-6.1-sol',
    FARMING_RELEASE_CODEX_EFFORT: 'low',
    FARMING_RELEASE_CODEX_LAUNCH_MODEL: 'codex/gpt-6-sol',
  }
  for (const key of Object.keys(valid)) {
    const incomplete: Record<string, string> = { ...valid }
    delete incomplete[key]
    assert.throws(() => releaseModelProfile(incomplete), /explicit release profile/)
    assert.throws(() => releaseModelProfile({ ...valid, [key]: '' }), /explicit release profile/)
  }
  assert.throws(() => releaseModelProfile({ ...valid, FARMING_RELEASE_CODEX_MODEL: 'group/model"' }), /explicit release profile/)
  assert.throws(() => releaseModelProfile({ ...valid, FARMING_RELEASE_CODEX_EFFORT: 'automatic' }), /explicit release profile/)
  assert.throws(() => releaseModelProfile({ ...valid, FARMING_RELEASE_CODEX_LAUNCH_MODEL: valid.FARMING_RELEASE_CODEX_MODEL }), /explicit release profile/)
})
