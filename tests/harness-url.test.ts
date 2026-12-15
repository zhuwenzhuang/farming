import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildHarnessUrl,
  buildTraceShareUrl,
  parseHarnessUrlState,
} from '../src/components/harness/harness-url'

test('parseHarnessUrlState parses trace deep-links with and without scenario', () => {
  assert.deepEqual(parseHarnessUrlState('?scenario=cleanroom-dev&trace=arc-7444ca8b2f563836'), {
    scenario: 'cleanroom-dev',
    tab: 'traces',
    traceId: 'arc-7444ca8b2f563836',
    proposalId: '',
    evalRunId: '',
  })

  assert.deepEqual(parseHarnessUrlState('?trace=arc-7444ca8b2f563836'), {
    scenario: 'all',
    tab: 'traces',
    traceId: 'arc-7444ca8b2f563836',
    proposalId: '',
    evalRunId: '',
  })
})

test('parseHarnessUrlState infers tab from proposal/eval params and respects explicit tab', () => {
  assert.deepEqual(parseHarnessUrlState('?proposal=hp-1'), {
    scenario: 'all',
    tab: 'proposals',
    traceId: '',
    proposalId: 'hp-1',
    evalRunId: '',
  })

  assert.deepEqual(parseHarnessUrlState('?eval=ev-9&scenario=general'), {
    scenario: 'general',
    tab: 'evals',
    traceId: '',
    proposalId: '',
    evalRunId: 'ev-9',
  })

  assert.deepEqual(parseHarnessUrlState('?tab=files&trace=arc-1', 'cleanroom-dev'), {
    scenario: 'cleanroom-dev',
    tab: 'files',
    traceId: 'arc-1',
    proposalId: '',
    evalRunId: '',
  })
})

test('buildHarnessUrl keeps only active tab parameters and preserves unrelated query params', () => {
  const traceUrl = buildHarnessUrl('https://ada.example.com/harness?foo=1&tab=proposals&proposal=hp-1', {
    scenario: 'cleanroom-dev',
    tab: 'traces',
    traceId: 'arc-123',
    proposalId: 'hp-1',
    evalRunId: '',
  })
  assert.equal(traceUrl, 'https://ada.example.com/harness?foo=1&scenario=cleanroom-dev&trace=arc-123')

  const clearedScenario = buildHarnessUrl(traceUrl, {
    scenario: 'all',
    tab: 'traces',
    traceId: '',
    proposalId: '',
    evalRunId: '',
  })
  assert.equal(clearedScenario, 'https://ada.example.com/harness?foo=1')

  const proposalUrl = buildHarnessUrl(traceUrl, {
    scenario: 'cleanroom-dev',
    tab: 'proposals',
    traceId: 'arc-123',
    proposalId: 'hp-9',
    evalRunId: '',
  })
  assert.equal(proposalUrl, 'https://ada.example.com/harness?foo=1&scenario=cleanroom-dev&tab=proposals&proposal=hp-9')
})

test('buildTraceShareUrl builds a canonical clean trace link', () => {
  assert.equal(
    buildTraceShareUrl('https://ada.example.com/harness?tab=proposals&foo=bar#section', 'arc-7444ca8b2f563836', 'cleanroom-dev'),
    'https://ada.example.com/harness?scenario=cleanroom-dev&trace=arc-7444ca8b2f563836',
  )
  assert.equal(
    buildTraceShareUrl('https://ada.example.com/harness?scenario=cleanroom-dev', 'arc-7444ca8b2f563836', 'all'),
    'https://ada.example.com/harness?trace=arc-7444ca8b2f563836',
  )
})
