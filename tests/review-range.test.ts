import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPatchsetComparisonPresets,
  buildPatchsetEndpointOptions,
  countCommentsByPatchsetSha,
  formatReviewEndpointForUrl,
  normalizeReviewRangeToken,
  readReviewUrlRange,
  resolveInitialReviewRange,
  resolveReviewEndpoint,
  type ReviewPatchsetSession,
} from '../src/lib/review/range.mjs'

const SESSION: ReviewPatchsetSession = {
  merge_base: '0000000000000000000000000000000000000000',
  latest_head: '3333333333333333333333333333333333333333',
  latest_patchset_number: 3,
  target_branch: 'master',
  patchsets: [
    { number: 1, head_revision: '1111111111111111111111111111111111111111', base_revision: '0000000000000000000000000000000000000000', commit_subject: 'Initial' },
    { number: 2, head_revision: '2222222222222222222222222222222222222222', base_revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', rebased: true, commit_subject: 'Initial' },
    { number: 3, head_revision: '3333333333333333333333333333333333333333', base_revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commit_subject: 'Polish', stats: { added: 12, removed: 4 } },
  ],
  user_review_state: {
    last_reviewed_ps: 1,
    last_reviewed_sha: '1111111111111111111111111111111111111111',
  },
}

test('normalizes and parses URL review ranges including aliases and shorthands', () => {
  assert.equal(normalizeReviewRangeToken('merge-base', 'base'), 'base')
  assert.equal(normalizeReviewRangeToken('patchset-9', 'head'), 'ps9')
  assert.equal(normalizeReviewRangeToken('16', 'head'), 'ps16')
  assert.equal(normalizeReviewRangeToken('HEAD', 'head'), 'latest')

  assert.deepEqual(readReviewUrlRange('?base=ps1&head=ps3'), { base: 'ps1', head: 'ps3', hasAlias: false })
  assert.deepEqual(readReviewUrlRange('?from=base&to=ps2'), { base: 'base', head: 'ps2', hasAlias: true })
  assert.deepEqual(readReviewUrlRange('?ps=1..3'), { base: '1', head: '3', hasAlias: true })
  assert.deepEqual(readReviewUrlRange('?range=ps2'), { base: '', head: 'ps2', hasAlias: true })
})

test('resolves and formats patchset endpoints and initial ranges cleanly', () => {
  assert.equal(resolveReviewEndpoint('base', SESSION, 'base'), SESSION.merge_base)
  assert.equal(resolveReviewEndpoint('ps2', SESSION, 'head'), '2222222222222222222222222222222222222222')
  assert.equal(resolveReviewEndpoint('33333333', SESSION, 'head'), '3333333333333333333333333333333333333333')
  assert.equal(resolveReviewEndpoint('ps99', SESSION, 'head'), null)

  assert.equal(formatReviewEndpointForUrl(SESSION.merge_base, SESSION, 'base'), 'base')
  assert.equal(formatReviewEndpointForUrl('2222222222222222222222222222222222222222', SESSION, 'head'), 'ps2')

  const fromUrl = resolveInitialReviewRange(SESSION, { base: 'ps2', head: 'ps3' })
  assert.equal(fromUrl.fromUrl, true)
  assert.equal(fromUrl.presetId, 'latest-step')
  assert.equal(fromUrl.warning, '')

  const fallback = resolveInitialReviewRange(SESSION, { base: 'ps99', head: 'ps3' }, 'en')
  assert.equal(fallback.fromUrl, false)
  assert.equal(fallback.presetId, 'since-last-review')
  assert.match(fallback.warning, /base=ps99/)
})

test('builds Gerrit-style patchset comparison presets and endpoint options', () => {
  const presets = buildPatchsetComparisonPresets(SESSION, { locale: 'zh-CN' })
  assert.deepEqual(presets.map(p => p.id), ['all', 'since-last-review', 'latest-step'])

  const counts = countCommentsByPatchsetSha([
    { sourcePatchsetSha: '2222222222222222222222222222222222222222', status: 'open' },
    { sourcePatchsetSha: '2222222222222222222222222222222222222222', status: 'resolved' },
    { sourcePatchsetSha: '2222222222222222222222222222222222222222', status: 'open', parentId: 'root-1' },
  ])
  const endpoints = buildPatchsetEndpointOptions(SESSION, { commentCountBySha: counts, locale: 'zh-CN' })
  assert.ok(endpoints)
  assert.equal(endpoints.head[0]?.id, 'ps-3')
  assert.equal(endpoints.head[0]?.badge, '最新')
  assert.deepEqual(endpoints.head[0]?.stats, { added: 12, removed: 4 })
  assert.equal(endpoints.head[1]?.badge, 'Rebase')
  assert.equal(endpoints.head[1]?.meta, '1 未解决')
  assert.ok(endpoints.base.some(choice => choice.id === 'merge-base' && choice.isBase))
  assert.ok(endpoints.base.some(choice => choice.id === 'base-ps-3'))
})
