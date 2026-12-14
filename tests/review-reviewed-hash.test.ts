import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { reviewFileContentFingerprint, reviewFileFingerprints } from '../src/lib/review/file-info'
import { loadReviewedPatchsetState, saveReviewedFilesStatus } from '../src/lib/review/api'
import { ReviewStateStore } from '../backend/review-state-store.cjs'
import { createReviewStateRouter } from '../backend/review-state-router.cjs'
import express from 'express'
import http from 'node:http'

test('computes Gerrit-compatible content fingerprints for modified, added, renamed, and deleted files', () => {
  assert.equal(
    reviewFileContentFingerprint({ kind: 'modified', oldSha: 'a'.repeat(40), newSha: 'b'.repeat(40) }),
    `blob:${'b'.repeat(40)}`,
  )
  assert.equal(
    reviewFileContentFingerprint({ kind: 'added', newSha: 'C'.repeat(40) }),
    `blob:${'c'.repeat(40)}`,
  )
  assert.equal(
    reviewFileContentFingerprint({ kind: 'deleted', oldSha: 'd'.repeat(40), newSha: '0'.repeat(40) }),
    `deleted:${'d'.repeat(40)}`,
  )
  assert.equal(
    reviewFileContentFingerprint({ kind: 'modified', newSha: '0'.repeat(40) }),
    undefined,
  )
  assert.deepEqual(
    reviewFileFingerprints([
      { path: 'a.java', kind: 'modified', newSha: '1'.repeat(40) },
      { path: 'b.java', kind: 'deleted', oldSha: '2'.repeat(40) },
      { path: 'c.java', kind: 'modified' },
    ]),
    [
      { path: 'a.java', contentHash: `blob:${'1'.repeat(40)}` },
      { path: 'b.java', contentHash: `deleted:${'2'.repeat(40)}` },
      { path: 'c.java' },
    ],
  )
})

test('ReviewStateStore carries reviewed status across patchsets by content hash while honoring per-patchset overrides', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-hash-'))
  try {
    const store = new ReviewStateStore(dir)
    const reviewId = 'cr-maxcompute-odps_src-31949248'
    const ps18 = '968033d3e7b668801319d6109d007df1aa32eb0b'
    const ps19 = '4f846664e730ceb46e2881f2f4d6efa5f007b4e5'
    const ps20 = '099cfc94aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

    const hashA1 = `blob:${'a'.repeat(40)}`
    const hashB1 = `blob:${'b'.repeat(40)}`
    const hashB2 = `blob:${'c'.repeat(40)}`
    const hashDel = `deleted:${'d'.repeat(40)}`
    const hashE1 = `blob:${'e'.repeat(40)}`

    // Review files in PS18
    store.setFileReviewedGerrit({ reviewId, patchset: ps18, path: 'A.java', reviewed: true, contentHash: hashA1 })
    store.setFileReviewedGerrit({ reviewId, patchset: ps18, path: 'B.java', reviewed: true, contentHash: hashB1 })
    store.setFileReviewedGerrit({ reviewId, patchset: ps18, path: 'Old.java', reviewed: true, contentHash: hashDel })
    // Review then immediately unreview E.java in PS18 -> must NOT carry over to PS20
    store.setFileReviewedGerrit({ reviewId, patchset: ps18, path: 'E.java', reviewed: true, contentHash: hashE1 })
    store.setFileReviewedGerrit({ reviewId, patchset: ps18, path: 'E.java', reviewed: false, contentHash: hashE1 })

    // Touch only one file in PS19 (does NOT break carry-over from PS18 into PS20)
    store.setFileReviewedGerrit({ reviewId, patchset: ps19, path: 'B.java', reviewed: true, contentHash: hashB2 })

    const ps20Files = [
      { path: 'A.java', contentHash: hashA1 }, // unchanged since PS18 -> inherited
      { path: 'B.java', contentHash: `blob:${'f'.repeat(40)}` }, // changed again in PS20 -> unreviewed
      { path: 'Old.java', contentHash: hashDel }, // still deleted from same ancestor -> inherited
      { path: 'E.java', contentHash: hashE1 }, // unchecked in PS18 -> stays unreviewed
    ]
    const resolved = store.getReviewedPathsForPatchset(reviewId, ps20, ps20Files)
    assert.deepEqual([...resolved.reviewedPaths].sort(), ['A.java', 'Old.java'])

    // Unchecking inherited A.java in PS20 overrides PS20 ONLY, leaving PS18 intact
    const uncheck = store.setFileReviewedGerrit({ reviewId, patchset: ps20, path: 'A.java', reviewed: false, contentHash: hashA1 })
    assert.equal(uncheck.changed, true)
    assert.deepEqual(store.getReviewedPathsForPatchset(reviewId, ps20, ps20Files).reviewedPaths, ['Old.java'])
    assert.deepEqual(
      [...store.getReviewedPathsForPatchset(reviewId, ps18, [{ path: 'A.java', contentHash: hashA1 }]).reviewedPaths].sort(),
      ['A.java', 'B.java', 'Old.java'],
    )

    // Re-checking A.java in PS20 clears the unreview override
    store.setFileReviewedGerrit({ reviewId, patchset: ps20, path: 'A.java', reviewed: true, contentHash: hashA1 })
    assert.deepEqual([...store.getReviewedPathsForPatchset(reviewId, ps20, ps20Files).reviewedPaths].sort(), ['A.java', 'Old.java'])

    // Persistence across fresh store reload
    const reloaded = new ReviewStateStore(dir)
    assert.deepEqual([...reloaded.getReviewedPathsForPatchset(reviewId, ps20, ps20Files).reviewedPaths].sort(), ['A.java', 'Old.java'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('reviewed API sends contentHash query and falls back cleanly when server lacks POST /files/reviewed', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ method: string; url: string; body?: string }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method || 'GET'
    calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : undefined })
    if (method === 'POST' && url.endsWith('/files/reviewed')) {
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    }
    if (method === 'PUT') {
      return new Response(null, { status: 201, headers: { 'X-Farming-Review-Revision': '2' } })
    }
    return new Response(JSON.stringify(['A.java']), { status: 200, headers: { 'X-Farming-Review-Revision': '2' } })
  }) as typeof fetch

  try {
    const files = [{ path: 'A.java', contentHash: `blob:${'1'.repeat(40)}` }]
    const loaded = await loadReviewedPatchsetState('rev-1', 'ps20', files)
    assert.deepEqual(loaded, { reviewedPaths: ['A.java'], revision: 2 })
    assert.equal(calls[0]?.method, 'POST')
    assert.match(calls[0]!.url, /\/revisions\/ps20\/files\/reviewed$/)
    assert.equal(calls[1]?.method, 'GET')
    assert.match(calls[1]!.url, /\/revisions\/ps20\/files\?reviewed$/)

    calls.length = 0
    await saveReviewedFilesStatus({
      reviewId: 'rev-1',
      patchset: 'ps20',
      revision: 2,
      changes: [{ path: 'A.java', reviewed: true, contentHash: `blob:${'1'.repeat(40)}` }],
      files,
    })
    assert.equal(calls[0]?.method, 'PUT')
    assert.match(calls[0]!.url, /\?contentHash=blob%3A1{40}$/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('createReviewStateRouter persists and resolves cross-patchset reviewed status over real HTTP', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-router-'))
  const store = new ReviewStateStore(dir)
  const app = express()
  app.use('/api/reviews', createReviewStateRouter(store as never) as unknown as express.Router)
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('expected TCP address')
  const baseUrl = `http://127.0.0.1:${address.port}`
  const originalFetch = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(input)
    return originalFetch(raw.startsWith('/') ? `${baseUrl}${raw}` : raw, init)
  }) as typeof fetch

  try {
    const hashA = `blob:${'1'.repeat(40)}`
    const hashB1 = `blob:${'2'.repeat(40)}`
    const hashB2 = `blob:${'3'.repeat(40)}`
    await saveReviewedFilesStatus({
      reviewId: 'cr-demo-1',
      patchset: 'ps18',
      revision: 0,
      changes: [
        { path: 'A.java', reviewed: true, contentHash: hashA },
        { path: 'B.java', reviewed: true, contentHash: hashB1 },
      ],
      files: [
        { path: 'A.java', contentHash: hashA },
        { path: 'B.java', contentHash: hashB1 },
      ],
    })

    // Query PS20 where A.java has the same blob hash and B.java changed.
    const ps20Files = [
      { path: 'A.java', contentHash: hashA },
      { path: 'B.java', contentHash: hashB2 },
    ]
    const ps20Loaded = await loadReviewedPatchsetState('cr-demo-1', 'ps20', ps20Files)
    assert.deepEqual(ps20Loaded.reviewedPaths, ['A.java'])

    // Unchecking inherited A.java in PS20 clears PS20 without clearing PS18.
    const ps20AfterUncheck = await saveReviewedFilesStatus({
      reviewId: 'cr-demo-1',
      patchset: 'ps20',
      revision: ps20Loaded.revision,
      changes: [{ path: 'A.java', reviewed: false, contentHash: hashA }],
      files: ps20Files,
    })
    assert.deepEqual(ps20AfterUncheck.reviewedPaths, [])

    const ps18StillReviewed = await loadReviewedPatchsetState('cr-demo-1', 'ps18', [
      { path: 'A.java', contentHash: hashA },
      { path: 'B.java', contentHash: hashB1 },
    ])
    assert.deepEqual([...ps18StillReviewed.reviewedPaths].sort(), ['A.java', 'B.java'])
  } finally {
    globalThis.fetch = originalFetch
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
