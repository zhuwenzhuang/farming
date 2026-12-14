import { expect, test } from '@playwright/test'
import { selectCodeOption } from './code-select'

test('added files use the full width in a wrapping side-by-side diff', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')
  await page.getByRole('button', { name: 'Side-by-side diff' }).click()
  const added = page.locator('[data-file-path="devclis/README.md"]')
  await added.getByRole('button', { name: 'Expand file diff' }).click()
  const diff = added.locator('.review-inline-diff')
  await expect(diff).toHaveClass(/unified.*fit-to-screen/)
  const code = diff.locator('code[data-review-side="right"]').first()
  expect((await code.boundingBox())!.width).toBeGreaterThan((await diff.boundingBox())!.width * 0.9)
  await expect(page.locator('[data-file-path="clis/diagnose.py"] .review-inline-diff')).toHaveClass(/split/)
  await page.getByRole('button', { name: 'Diff preferences', exact: true }).click()
  await page.getByLabel('Fit to screen', { exact: true }).uncheck()
  await page.getByRole('button', { name: 'SAVE', exact: true }).click()
  await expect(diff).toHaveClass(/split/)
})

test('preserves multi-digit line numbers, note gutter labels, and long non-wrapping lines without clipping', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { __FARMING_BASE_PATH__: '/farming' }))
  const base = '1'.repeat(40), head = '2'.repeat(40), root = '/workspace/demo'
  const filePath = 'src/main/java/PotConverter.java'
  const longCjkLine = '    // 放在 RuntimeTaskRewriter 之后、ToCalc 之前，才能看到破环克隆后暴露出的独占窄分支聚合，并返回 {@code null} 时使用 {@link DefaultPlanNode}。'
  const noteBody = '挂载在 `RuntimeTaskRewriter` 之后、`ToCalc` 之前；进入前先清除 `ENHANCED_COLUMN_PRUNING_APPLIED`，防止规划重试复用同一 `OptimizerConfig` 时残留上一轮标记。'
  await page.route('**/api/review-sessions', route => route.fulfill({ status: 503, json: { error: 'Capture unavailable' } }))
  await page.route('**/api/reviews/**', async route => {
    const pathname = new URL(route.request().url()).pathname
    const source = { base, head, available: true }
    const filePayload = {
      path: filePath, added: 3, removed: 0, kind: 'modified', diffLoaded: true,
      diff: {
        hunks: [{
          header: '@@ -2875,1 +2876,4 @@', oldStart: 2875, oldLines: 1, newStart: 2876, newLines: 4,
          rows: [
            { kind: 'context', left: { line: 2875, text: '' }, right: { line: 2876, text: '' } },
            { kind: 'added', right: { line: 2877, text: '    // 规划重试复用同一 OptimizerConfig，每次进入前清零标记避免沿用上一轮结果。' } },
            { kind: 'added', right: { line: 2878, text: '    config.remove(OptimizerConfig.InternalFlags.ENHANCED_COLUMN_PRUNING_APPLIED);' } },
            { kind: 'added', right: { line: 2879, text: longCjkLine } },
          ],
        }],
      },
    }
    const body = pathname.endsWith('/comparison-sources') ? {
      root, currentBranch: 'main', uncommittedPaths: [], uncommittedPathsTruncated: false, branches: [], commits: [],
      staged: { ...source, id: 'staged', label: 'Staged' }, unstaged: { ...source, id: 'unstaged', label: 'Unstaged' },
    } : pathname.endsWith('/diff') ? filePayload
      : pathname.endsWith('/git-range') ? {
      root, basePatchset: base, patchset: head, reviewId: 'clip-review', source: 'git-range', isGitRepo: true, truncated: false,
      files: [filePayload],
    } : pathname.endsWith('/notes') ? {
      notes: [{ id: 'n1', path: filePath, line: 2877, side: 'right', placement: 'before', body: noteBody }],
    } : pathname.endsWith('/comments') ? { comments: [] } : []
    await route.fulfill({ json: body, headers: { 'X-Farming-Review-Revision': '0' } })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/farming/review?root=${root}&base=${base}&head=${head}`)
  const row = page.locator(`[data-file-path="${filePath}"]`)
  const lineBtn = row.locator('button.review-line-number[data-review-line="2877"]')
  if (!(await lineBtn.isVisible())) {
    await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
  }
  const checkNotLeftClipped = async (locator: ReturnType<typeof page.locator>) => {
    const metrics = await locator.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const textRect = range.getBoundingClientRect()
      const elRect = el.getBoundingClientRect()
      return {
        lineCount: range.getClientRects().length,
        textLeft: textRect.left,
        textRight: textRect.right,
        elLeft: elRect.left,
        elRight: elRect.right,
      }
    })
    expect(metrics.lineCount).toBe(1)
    expect(metrics.textLeft).toBeGreaterThanOrEqual(metrics.elLeft)
    expect(metrics.textRight).toBeLessThanOrEqual(metrics.elRight)
  }

  await expect(lineBtn).toBeVisible()
  await checkNotLeftClipped(lineBtn)
  const noteCode = row.locator('.review-ai-note-code').first()
  await expect(noteCode).toHaveCSS('padding-left', /^(?!8px$)/)

  await page.getByRole('button', { name: 'Diff preferences', exact: true }).click()
  await page.getByLabel('Fit to screen', { exact: true }).uncheck()
  await page.getByLabel('Font size', { exact: true }).fill('16')
  await page.getByRole('button', { name: 'SAVE', exact: true }).click()

  await checkNotLeftClipped(lineBtn)
  const longCode = row.locator('code[data-review-line="2879"]')
  const longMetrics = await longCode.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }))
  expect(longMetrics.scrollWidth).toBeLessThanOrEqual(longMetrics.clientWidth + 1)

  await page.setViewportSize({ width: 390, height: 844 })
  const unifiedRows = row.locator('.review-diff-row.unified')
  const noteGutter = unifiedRows.locator('.review-ai-note-gutter').first()
  const mobileLineBtn = unifiedRows.locator('button.review-line-number[data-review-line="2877"]')
  await expect(noteGutter).toBeVisible()
  await expect(mobileLineBtn).toBeVisible()
  await checkNotLeftClipped(noteGutter)
  await checkNotLeftClipped(mobileLineBtn)
})

test('collapsing a sticky file keeps its header in the nested scroll viewport', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')
  const review = page.getByTestId('review-page')
  await review.evaluate(element => {
    Object.assign(element.style, { height: '300px', minHeight: '0', overflowY: 'auto', marginTop: '60px' })
  })
  const row = page.locator('[data-file-path="tests/review/change-set.spec.ts"]')
  await row.getByRole('button', { name: 'Expand file diff' }).click()
  await row.getByRole('button', { name: /Show all .* common lines/ }).first().click()
  await row.evaluate(element => {
    const container = element.closest<HTMLElement>('[data-testid="review-page"]')!
    container.scrollTop += element.getBoundingClientRect().top - container.getBoundingClientRect().top + 100
  })
  const header = row.locator('header')
  const before = (await header.boundingBox())!.y
  expect(Math.abs(before - (await review.boundingBox())!.y)).toBeLessThan(2)
  await row.getByRole('button', { name: 'Collapse file diff' }).click()
  await expect(row).not.toHaveClass(/expanded/)
  await expect.poll(async () => Math.abs((await header.boundingBox())!.y - before)).toBeLessThan(2)
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`retains the selected Review file after collapse in ${appearance}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => Object.assign(window, { __FARMING_BASE_PATH__: '/farming' }))
    // Supply the same authoritative appearance bootstrap as the server, keeping
    // this interaction fixture independent of other tests' saved settings.
    await page.route('**/review?fixture=1', async route => {
      const response = await route.fetch()
      const html = (await response.text()).replace(/data-appearance-preference="[^"]*"/, `data-appearance-preference="${appearance}"`)
      await route.fulfill({ response, body: html })
    })
    await page.route('**/api/reviews/**', async route => {
      const comments = new URL(route.request().url()).pathname.endsWith('/comments')
      await route.fulfill({ json: comments ? { comments: [] } : [], headers: { 'X-Farming-Review-Revision': '0' } })
    })
    await page.goto('/farming/review?fixture=1')
    await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
    await page.locator('[data-file-path="clis/diagnose.py"]').getByRole('button', { name: 'Collapse file diff', exact: true }).click()
    const row = page.locator('[data-file-path="clis/fetch_logview.py"]')
    const next = page.locator('[data-file-path="clis/fetch_meta_timeline.py"]')
    await row.locator('.review-file-select').click()
    await expect(row).toHaveClass(/expanded/)
    await row.getByRole('button', { name: 'Collapse file diff', exact: true }).click()
    await page.getByRole('button', { name: 'Diff preferences' }).focus()
    await page.mouse.move(0, 0)
    await expect(row).toHaveClass(/selected/)
    await expect(row).not.toHaveClass(/expanded/)
    await expect(row.locator('.review-file-select')).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('.review-file-change.selected')).toHaveCount(1)
    const selectedBackground = await row.locator('header').evaluate(element => getComputedStyle(element).background)
    await next.hover()
    expect(await next.locator('header').evaluate(element => getComputedStyle(element).background)).toBe(selectedBackground)
    await page.mouse.move(0, 0)
    expect(await next.locator('header').evaluate(element => getComputedStyle(element).background)).not.toBe(selectedBackground)
    await page.evaluate(() => window.dispatchEvent(new Event('scroll')))
    await expect(row).toHaveClass(/selected/)
    await page.screenshot({ path: testInfo.outputPath(`review-selection-${appearance}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Next file', exact: true }).click()
    await expect(next).toHaveClass(/selected/)
    await expect(next).toHaveClass(/expanded/)
    await next.getByRole('button', { name: 'Collapse file diff', exact: true }).press('Enter')
    await expect(next).toHaveClass(/selected/)
    await expect(next).not.toHaveClass(/expanded/)
    await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    // The last file leaves too little content to retain this viewport position
    // without trailing space. Exercise the actual pointer control near the end.
    const last = page.locator('[data-file-path="tests/review/change-set.spec.ts"]')
    await last.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    await last.getByRole('button', { name: /Show all .* common lines/ }).first().click()
    await last.locator('header').evaluate(element => {
      window.scrollBy(0, element.getBoundingClientRect().top - 180)
    })
    const before = (await last.locator('header').boundingBox())!.y
    expect(Math.abs(before - 180)).toBeLessThan(2)
    await last.getByRole('button', { name: 'Collapse file diff', exact: true }).click()
    await expect.poll(async () => Math.abs((await last.locator('header').boundingBox())!.y - before)).toBeLessThan(2)
    expect(await page.locator('.review-scroll-tail').evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(0)
    await last.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    await expect(page.locator('.review-scroll-tail')).toHaveCSS('height', '0px')
    // The expanded header is now sticky while reading farther down the diff.
    await last.evaluate(element => window.scrollBy(0, element.getBoundingClientRect().top + 100))
    const stickyTop = (await last.locator('header').boundingBox())!.y
    expect(Math.abs(stickyTop)).toBeLessThan(2)
    await last.getByRole('button', { name: 'Collapse file diff', exact: true }).click()
    await expect.poll(async () => Math.abs((await last.locator('header').boundingBox())!.y - stickyTop)).toBeLessThan(2)
    await expect(row).toHaveClass(/expanded/)
    await page.screenshot({ path: testInfo.outputPath(`review-collapse-anchor-${appearance}.png`) })
    await selectCodeOption(page.getByLabel('Patch set', { exact: true }), 'Patchset 19')
    await expect(page.locator('.review-file-change.selected')).toHaveCount(0)
    await expect(page.locator('.review-scroll-tail')).toHaveCSS('height', '0px')
  })
}

for (const appearance of ['light', 'dark', 'paper']) {
  test(`keeps long Review comparisons readable and resizable in ${appearance}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => Object.assign(window, { __FARMING_BASE_PATH__: '/farming' }))
    await page.route(/\/review\?/, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace(/data-appearance-preference="[^"]*"/, `data-appearance-preference="${appearance}"`) })
    })
    const base = '1'.repeat(40)
    const head = '2'.repeat(40)
    const label = 'abc123456789 Support incremental compilation and preserve complete workspace comparison metadata across all review revisions'
    await page.route('**/api/reviews/**', async route => {
      const path = new URL(route.request().url()).pathname
      const source = { base, head, available: true }
      const body = path.endsWith('/comparison-sources') ? {
        root: '/workspace/demo', currentBranch: 'main', uncommittedPaths: [], uncommittedPathsTruncated: false,
        staged: { ...source, id: 'staged', label: 'Staged' }, unstaged: { ...source, id: 'unstaged', label: 'Unstaged' },
        commits: Array.from({ length: 20 }, (_, i) => ({ ...source, id: `commit:${i}`, label: `${label} ${i}` })),
        branches: [{ ...source, id: 'branch:topic', label: `topic/${'long-branch-name-'.repeat(12)}` }],
      } : path.endsWith('/git-range') ? {
        root: '/workspace/demo', basePatchset: base, patchset: head, reviewId: 'menu-review', files: [], source: 'git-range', isGitRepo: true, truncated: false,
      } : path.endsWith('/comments') ? { comments: [] } : []
      await route.fulfill({ json: body, headers: { 'X-Farming-Review-Revision': '0' } })
    })
    await page.goto(`/farming/review?root=/workspace/demo&base=${base}&head=${head}`)
    await page.locator('.review-files-toolbar .review-source-trigger').click()
    const menu = page.getByRole('menu', { name: 'Compare changes from' })
    await menu.locator('summary').filter({ hasText: 'Commit' }).click()
    const list = menu.getByLabel('Commit comparisons', { exact: true })
    await expect(menu.getByRole('menuitemradio', { name: `${label} 0`, exact: true })).toHaveAttribute('title', `${label} 0`)
    const bounds = (await menu.boundingBox())!
    expect(bounds.width).toBeGreaterThan(600)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1440)
    await expect(menu).toHaveCSS('resize', 'horizontal')
    // Exercise the browser's native resize affordance, including dragging right.
    await page.mouse.move(bounds.x + bounds.width - 3, bounds.y + bounds.height - 3)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width - 203, bounds.y + bounds.height - 3, { steps: 8 })
    await page.mouse.up()
    const narrow = (await menu.boundingBox())!
    expect(narrow.width).toBeLessThan(bounds.width - 100)
    await page.mouse.move(narrow.x + narrow.width - 3, narrow.y + narrow.height - 3)
    await page.mouse.down()
    await page.mouse.move(narrow.x + narrow.width + 97, narrow.y + narrow.height - 3, { steps: 8 })
    await page.mouse.up()
    expect((await menu.boundingBox())!.width).toBeGreaterThan(narrow.width + 50)
    await page.screenshot({ path: testInfo.outputPath(`review-comparisons-${appearance}.png`) })
    await page.setViewportSize({ width: 390, height: 844 })
    expect((await menu.boundingBox())!.x + (await menu.boundingBox())!.width).toBeLessThanOrEqual(390)
    expect(await list.evaluate(element => element.scrollWidth > element.clientWidth)).toBeTruthy()
    await list.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => list.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await list.evaluate(element => { element.scrollLeft = element.scrollWidth })
    const lastText = list.locator('button > span').first()
    expect((await lastText.boundingBox())!.x + (await lastText.boundingBox())!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: testInfo.outputPath(`review-comparisons-mobile-${appearance}.png`) })
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  })
}

for (const appearance of ['light', 'dark', 'paper']) {
  test(`compares independently chosen immutable endpoints in ${appearance}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => Object.assign(window, { __FARMING_BASE_PATH__: '/farming' }))
    await page.route(/\/review\?/, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace(/data-appearance-preference="[^"]*"/, `data-appearance-preference="${appearance}"`) })
    })
    const base = '1'.repeat(40), head = '2'.repeat(40), older = '3'.repeat(40), captured = '4'.repeat(40)
    const root = '/workspace/demo'
    let reads = 0
    let failSources = false
    let captureBody: unknown
    const revision = { root, base: older, head: captured, fixesBase: older, reviewId: 'captured-review', number: 1, createdAt: '2026-10-09T00:00:00Z' }
    await page.route('**/api/review-sessions{,/**}', async route => {
      if (route.request().method() === 'POST') captureBody = route.request().postDataJSON()
      await route.fulfill({ json: { ...revision, revisions: [revision] } })
    })
    await page.route('**/api/reviews/**', async route => {
      const url = new URL(route.request().url())
      const source = { base, head, available: true }
      if (url.pathname.endsWith('/comparison-sources')) {
        reads++
        if (failSources) { await route.fulfill({ status: 503, json: { error: 'Version lookup unavailable' } }); return }
      }
      const resolvedBase = url.searchParams.get('base') || base
      const resolvedHead = url.searchParams.get('head') || head
      const commit = (id: string) => ({ id, message: id === older ? 'Earlier implementation' : id === base ? 'Initial implementation' : 'Current implementation', authoredAt: '', authorName: 'Demo', authorEmail: '' })
      const body = url.pathname.endsWith('/comparison-sources') ? {
        root, currentBranch: 'main', uncommittedPaths: [], uncommittedPathsTruncated: false,
        staged: { ...source, head: '5'.repeat(40), id: 'staged', label: 'Staged' },
        unstaged: { ...source, head: 'now', id: 'unstaged', label: 'Unstaged' },
        commits: [{ ...source, head: older, id: `commit:${older}`, label: '333333333333 Earlier implementation' }, { ...source, id: `commit:${head}`, label: '222222222222 Current implementation' }], branches: [],
      } : url.pathname.endsWith('/git-range') ? {
        root, basePatchset: resolvedBase, patchset: resolvedHead, reviewId: url.searchParams.get('reviewId') || `range-${resolvedBase}-${resolvedHead}`, files: [], source: 'git-range', isGitRepo: true, truncated: false,
        comparison: { base: commit(resolvedBase), head: commit(resolvedHead), workingTree: false },
      } : url.pathname.endsWith('/comments') ? { comments: [] } : []
      await route.fulfill({ json: body, headers: { 'X-Farming-Review-Revision': '0' } })
    })
    await page.goto(`/farming/review?root=${root}&base=${base}&head=${head}`)
    const left = page.getByRole('button', { name: 'Change Base (left)', exact: true })
    const right = page.getByRole('button', { name: 'Change Candidate (right)', exact: true })
    await expect(left).toContainText('111111111111 · Initial implementation')
    await expect(right).toContainText('222222222222 · Current implementation')
    await left.click()
    await page.getByRole('menuitemradio', { name: '333333333333 Earlier implementation', exact: true }).click()
    await expect(left).toContainText('333333333333 · Earlier implementation')
    expect(new URL(page.url()).searchParams.get('head')).toBe(head)
    await right.click()
    await page.getByRole('menuitemradio', { name: '333333333333 Earlier implementation', exact: true }).click()
    await expect(right).toContainText('333333333333 · Earlier implementation')
    expect(new URL(page.url()).searchParams.get('base')).toBe(older)
    await page.reload()
    await expect(left).toContainText('333333333333')
    await expect(right).toContainText('333333333333')
    failSources = true
    await right.click()
    await expect(page.getByRole('alert')).toContainText('Version lookup unavailable')
    failSources = false
    await page.getByRole('button', { name: 'RETRY', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Latest working tree · capture now', exact: true }).click()
    await expect(right).toContainText('Captured working tree · Revision 1 · 444444444444')
    expect(captureBody).toEqual({ root, base: older })
    expect(new URL(page.url()).searchParams.get('base')).toBe(older)
    expect(new URL(page.url()).searchParams.get('head')).toBe(captured)
    expect(reads).toBe(4)
    await page.screenshot({ path: testInfo.outputPath(`review-endpoints-${appearance}.png`) })
    await page.setViewportSize({ width: 390, height: 844 })
    await right.click()
    const menu = page.getByRole('menu', { name: 'Choose Candidate (right)', exact: true })
    await expect(menu.getByRole('menuitemradio').first()).toBeVisible()
    expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(0)
    expect((await menu.boundingBox())!.x + (await menu.boundingBox())!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: testInfo.outputPath(`review-endpoints-mobile-${appearance}.png`) })
  })
}

test('keeps Reviewed and current diff preferences through collapse, late responses and retries', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { __FARMING_BASE_PATH__: '/farming' }))
  const base = 'a'.repeat(40), head = 'b'.repeat(40), root = '/workspace/demo'
  let reviewed = false, failed = false, hold = false
  let releaseOld: () => void = () => {}
  const oldResponse = new Promise<void>(resolve => { releaseOld = resolve })
  let finishOld: () => void = () => {}
  const oldFinished = new Promise<void>(resolve => { finishOld = resolve })
  const contexts: string[] = []
  const file = (metadata: boolean, context = '10') => ({ path: 'src/Large.java', added: 1, removed: 1, kind: 'modified', diffLoaded: !metadata,
    diff: { hunks: metadata ? [] : [{ header: '@@ -1,1 +1,1 @@', oldStart: 1, oldLines: 1, newStart: 1, newLines: 1,
      rows: [{ kind: 'changed', left: { line: 1, text: 'previous' }, right: { line: 1, text: `current_context_${context}` } }] }] } })
  await page.route('**/api/review-sessions', route => route.fulfill({ status: 503, json: { error: 'Capture unavailable' } }))
  await page.route('**/api/reviews/**', async route => {
    const url = new URL(route.request().url()), pathname = url.pathname
    if (pathname.endsWith('/diff')) {
      const context = url.searchParams.get('context') || '10'
      contexts.push(context)
      if (hold && context === '100') { await oldResponse; await route.fulfill({ json: file(false, context) }); finishOld(); return }
      if (failed) { await route.fulfill({ status: 503, json: { error: 'Diff temporarily unavailable' } }); return }
      await route.fulfill({ json: file(false, context) }); return
    }
    if (pathname.endsWith('/reviewed')) { reviewed = route.request().method() === 'PUT'; await route.fulfill({ status: 204 }); return }
    const source = { base, head, available: true }
    const body = pathname.endsWith('/comparison-sources') ? {
      root, currentBranch: 'main', uncommittedPaths: [], uncommittedPathsTruncated: false, branches: [], commits: [],
      staged: { ...source, id: 'staged', label: 'Staged' }, unstaged: { ...source, id: 'unstaged', label: 'Unstaged' },
    } : pathname.endsWith('/git-range') ? {
      root, basePatchset: base, patchset: head, reviewId: 'preference-review', files: [file(true)], isGitRepo: true, source: 'git-range', truncated: false,
    } : pathname.endsWith('/comments') ? { comments: [] } : reviewed ? ['src/Large.java'] : []
    await route.fulfill({ json: body, headers: { 'X-Farming-Review-Revision': reviewed ? '1' : '0' } })
  })
  const setContext = async (label: string) => {
    await page.getByRole('button', { name: 'Diff preferences' }).click()
    await selectCodeOption(page.getByLabel('Context', { exact: true }), label.split(' ')[0])
    await page.getByRole('button', { name: 'SAVE', exact: true }).click()
  }
  try {
    await page.goto(`/farming/review?root=${root}&base=${base}&head=${head}`)
    const row = page.locator('[data-file-path="src/Large.java"]')
    await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    await expect(row.getByText('current_context_10', { exact: true })).toBeVisible()
    await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
    await row.getByRole('button', { name: 'Collapse file diff', exact: true }).click()
    await setContext('25 lines')
    await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    await expect(row.getByText('current_context_25', { exact: true })).toBeVisible()
    hold = true
    await setContext('100 lines')
    await expect.poll(() => contexts.includes('100')).toBeTruthy()
    await setContext('3 lines')
    await expect(row.getByText('current_context_3', { exact: true })).toBeVisible()
    releaseOld()
    await oldFinished
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(row.getByText('current_context_100', { exact: true })).toHaveCount(0)
    await expect(row.getByText('current_context_3', { exact: true })).toBeVisible()
    failed = true
    await setContext('25 lines')
    await expect(row).toContainText('Diff temporarily unavailable')
    failed = false
    await row.getByRole('button', { name: 'RETRY', exact: true }).click()
    await expect(row.getByText('current_context_25', { exact: true })).toBeVisible()
    await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
    await page.getByRole('button', { name: 'Change Candidate (right)', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Latest working tree · capture now', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('Capture unavailable')
    await page.getByRole('alert').getByRole('button', { name: 'RETRY', exact: true }).click()
    await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
    await expect(page.getByText('Reviewed status unavailable')).toHaveCount(0)
    expect(new URL(page.url()).searchParams.get('head')).toBe(head)
  } finally { releaseOld() }
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`renders Markdown in inline review notes and supports isolated drag-selection and copy in ${appearance}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      Object.assign(window, { __FARMING_BASE_PATH__: '/farming' })
      let copied = ''
      Object.defineProperty(window, '__copiedNoteText__', { get: () => copied, configurable: true })
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => { copied = text },
          readText: async () => copied,
        },
        configurable: true,
      })
    })
    await page.route(/\/review\?/, async route => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        body: (await response.text()).replace(/data-appearance-preference="[^"]*"/, `data-appearance-preference="${appearance}"`),
      })
    })
    const base = '3'.repeat(40), head = '4'.repeat(40), root = '/workspace/demo'
    const filePath = 'src/main/java/ProjectPlanNode.java'
    const noteBody = [
      '**Project 不裁自身输出，只向输入传需求**：自身保持原 `RowType`/`TraitSet` 不变，避免在无聚合场景下改变既有计划。',
      '排除 2 种边界（详见 [设计文档](https://example.com/design)）：',
      '1. **`nestedColumnPaths` 非空**：结构体子字段裁剪路径依赖下标；',
      '2. **`extraFields` 非空**：`GET_OPERATOR` 命名字段引用无法仅靠 `RexInputRef` 重编。',
    ].join('\n')
    await page.route('**/api/review-sessions', route => route.fulfill({ status: 503, json: { error: 'Capture unavailable' } }))
    await page.route('**/api/reviews/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      const source = { base, head, available: true }
      const filePayload = {
        path: filePath, added: 5, removed: 0, kind: 'added', diffLoaded: true,
        diff: {
          hunks: [{
            header: '@@ -0,0 +43,5 @@', oldStart: 0, oldLines: 0, newStart: 43, newLines: 5,
            rows: [
              { kind: 'added', right: { line: 43, text: '   * @return 可安全重绑的投影节点，否则为 {@code null}' } },
              { kind: 'added', right: { line: 44, text: '   */' } },
              { kind: 'added', right: { line: 45, text: '  static ProjectPlanNode tryCreate(' } },
              { kind: 'added', right: { line: 46, text: '      OdpsPhysicalProject project, PlanNode input) {' } },
              { kind: 'added', right: { line: 47, text: '    if (project.getProjects().isEmpty()) return null;' } },
            ],
          }],
        },
      }
      const body = pathname.endsWith('/comparison-sources') ? {
        root, currentBranch: 'main', uncommittedPaths: [], uncommittedPathsTruncated: false, branches: [], commits: [],
        staged: { ...source, id: 'staged', label: 'Staged' }, unstaged: { ...source, id: 'unstaged', label: 'Unstaged' },
      } : pathname.endsWith('/diff') ? filePayload
        : pathname.endsWith('/git-range') ? {
        root, basePatchset: base, patchset: head, reviewId: 'note-md-review', source: 'git-range', isGitRepo: true, truncated: false,
        files: [filePayload],
      } : pathname.endsWith('/notes') ? {
        notes: [
          { id: 'n1', path: filePath, line: 45, side: 'right', placement: 'before', body: noteBody },
          { id: 'n2', path: filePath, line: 47, side: 'right', placement: 'eol', body: '**空投影**直接返回 `null`' },
        ],
      } : pathname.endsWith('/comments') ? { comments: [] } : []
      await route.fulfill({ json: body, headers: { 'X-Farming-Review-Revision': '0' } })
    })

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`/farming/review?root=${root}&base=${base}&head=${head}`)
    await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
    const row = page.locator(`[data-file-path="${filePath}"]`)
    const line45 = row.locator('code[data-review-line="45"]')
    if (!(await line45.isVisible())) {
      await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
    }
    await expect(line45).toBeVisible()

    // 1. Markdown elements render cleanly without raw `// ` prefixes or raw `**`/`backtick` syntax.
    const noteMd = row.locator('.review-ai-note-markdown').first()
    await expect(noteMd).toBeVisible()
    await expect(noteMd.locator('strong').first()).toHaveText('Project 不裁自身输出，只向输入传需求')
    await expect(noteMd.locator('code', { hasText: 'RowType' })).toBeVisible()
    await expect(noteMd.locator('ol li')).toHaveCount(2)
    await expect(noteMd.locator('ol li strong code').first()).toHaveText('nestedColumnPaths')
    const link = noteMd.locator('a[href="https://example.com/design"]')
    await expect(link).toHaveAttribute('target', '_blank')
    const noteFullText = await noteMd.innerText()
    expect(noteFullText).not.toContain('// ')
    expect(noteFullText).not.toContain('**')

    // EOL inline markdown also renders bold + code cleanly.
    await expect(row.locator('code[data-review-line="47"] .review-ai-eol-comment strong')).toHaveText('空投影')
    await expect(row.locator('code[data-review-line="47"] .review-ai-eol-comment code')).toHaveText('null')

    // 2. First select CODE across lines 44..46 (spanning over the note) -> note is NOT included.
    const line44Box = (await row.locator('code[data-review-line="44"]').boundingBox())!
    const line46Box = (await row.locator('code[data-review-line="46"]').boundingBox())!
    await page.mouse.move(line44Box.x + 8, line44Box.y + line44Box.height / 2)
    await page.mouse.down()
    await page.mouse.move(line46Box.x + 180, line46Box.y + line46Box.height / 2, { steps: 6 })
    await page.mouse.up()
    const codeCopied = await row.locator('.review-diff-code').evaluate(el => {
      const dt = new DataTransfer()
      el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
      return dt.getData('text/plain')
    })
    expect(codeCopied).toContain('static ProjectPlanNode tryCreate(')
    expect(codeCopied).not.toContain('Project 不裁自身输出')

    // 3. Immediately drag-select INSIDE the note right after selecting code
    //    -> note IS selectable on the very first drag & isolated from adjacent code lines.
    const firstPara = noteMd.locator('p').first()
    const listItem = noteMd.locator('ol li').last()
    const pBox = (await firstPara.boundingBox())!
    const liBox = (await listItem.boundingBox())!
    await page.mouse.move(Math.floor(pBox.x) + 100, Math.floor(pBox.y) + 8)
    await page.mouse.down()
    await page.mouse.move(Math.floor(liBox.x) + 260, Math.floor(liBox.y + liBox.height) - 4, { steps: 8 })
    await page.mouse.up()
    const noteSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    expect(noteSelection).toContain('RowType')
    expect(noteSelection).toContain('extraFields')
    expect(noteSelection).not.toContain('static ProjectPlanNode tryCreate')
    expect(noteSelection).not.toContain('note')
    // Must not falsely open code-selection comment button on a note selection.
    await expect(row.locator('.review-selection-comment')).toHaveCount(0)
    // Also verify dragging from the very start of the note captures the bold prefix cleanly.
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await page.mouse.move(Math.floor(pBox.x) + 2, Math.floor(pBox.y) + 8)
    await page.mouse.down()
    await page.mouse.move(Math.floor(pBox.x) + 260, Math.floor(pBox.y) + 8, { steps: 6 })
    await page.mouse.up()
    const boldSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    expect(boldSelection).toContain('Project 不裁自身输出')
    expect(boldSelection).not.toContain('// ')
    // Native copy inside note must not be intercepted by diff code onCopy.
    const copyPrevented = await noteMd.evaluate(el => {
      const dt = new DataTransfer()
      const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })
      el.dispatchEvent(ev)
      return ev.defaultPrevented
    })
    expect(copyPrevented).toBe(false)

    // 4. Immediately drag-select CODE again after selecting the note -> works on the first try.
    await page.mouse.move(line44Box.x + 8, line44Box.y + line44Box.height / 2)
    await page.mouse.down()
    await page.mouse.move(line46Box.x + 180, line46Box.y + line46Box.height / 2, { steps: 6 })
    await page.mouse.up()
    const codeCopiedAgain = await row.locator('.review-diff-code').evaluate(el => {
      const dt = new DataTransfer()
      el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
      return dt.getData('text/plain')
    })
    expect(codeCopiedAgain).toContain('static ProjectPlanNode tryCreate(')
    expect(codeCopiedAgain).not.toContain('Project 不裁自身输出')

    // 5. Hover & click one-click Copy button on the note -> copies exact Markdown source.
    await noteMd.hover()
    const copyBtn = row.locator('.review-ai-note-copy-btn').first()
    await expect(copyBtn).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`review-note-markdown-${appearance}.png`) })
    await copyBtn.click()
    await expect(copyBtn).toHaveClass(/copied/)
    const clipboardValue = await page.evaluate(() => (window as unknown as { __copiedNoteText__: string }).__copiedNoteText__)
    expect(clipboardValue).toBe(noteBody)
  })
}

test('file row clicks still expand with active selections elsewhere or minor filename jitter, while preserving deliberate path drag selection', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')
  const review = page.getByTestId('review-page')

  // File 1 (clis/diagnose.py) starts expanded in fixture=1; select text inside its diff code.
  const openRow = review.locator('[data-file-path="clis/diagnose.py"]')
  const codeLine = openRow.locator('code[data-review-side="right"]').first()
  await expect(codeLine).toBeVisible()
  const codeBox = (await codeLine.boundingBox())!
  await page.mouse.move(codeBox.x + 8, codeBox.y + codeBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(codeBox.x + 120, codeBox.y + codeBox.height / 2, { steps: 6 })
  await page.mouse.up()
  expect((await page.evaluate(() => window.getSelection()?.toString() ?? '')).length).toBeGreaterThan(2)

  // 1. Clicking another file's status badge, stats/row background, or filename must still expand immediately.
  const rowA = review.locator('[data-file-path="clis/fetch_logview.py"]')
  await expect(rowA).not.toHaveClass(/expanded/)
  await rowA.locator('.review-file-select').click()
  await expect(rowA).toHaveClass(/expanded/)

  // Re-select code in openRow, then click rowB over its stats column (which hits .review-file-select::before).
  await codeLine.scrollIntoViewIfNeeded()
  const codeBox2 = (await codeLine.boundingBox())!
  await page.mouse.move(codeBox2.x + 8, codeBox2.y + codeBox2.height / 2)
  await page.mouse.down()
  await page.mouse.move(codeBox2.x + 120, codeBox2.y + codeBox2.height / 2, { steps: 6 })
  await page.mouse.up()
  const rowB = review.locator('[data-file-path="clis/fetch_meta_timeline.py"]')
  await rowB.locator('header').scrollIntoViewIfNeeded()
  const statsBox = (await rowB.locator('.review-file-stats').boundingBox())!
  await page.mouse.click(statsBox.x + statsBox.width / 2, statsBox.y + statsBox.height / 2)
  await expect(rowB).toHaveClass(/expanded/)

  // 2. Small trackpad jitter (7px) while clicking a filename still expands and leaves no stale selection.
  const rowC = review.locator('[data-file-path="clis/parse_logview.py"]')
  await rowC.locator('header').scrollIntoViewIfNeeded()
  const nameCBox = (await rowC.locator('.review-file-name').boundingBox())!
  await page.mouse.move(nameCBox.x + 18, nameCBox.y + nameCBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(nameCBox.x + 25, nameCBox.y + nameCBox.height / 2, { steps: 3 })
  await page.mouse.up()
  await expect(rowC).toHaveClass(/expanded/)
  expect(await page.evaluate(() => window.getSelection()?.isCollapsed ?? true)).toBe(true)

  // 3. Click straddling the boundary between .review-file-select and .review-file-paths still toggles.
  await rowC.locator('header').scrollIntoViewIfNeeded()
  const selectCBox = (await rowC.locator('.review-file-select').boundingBox())!
  const nameCBox2 = (await rowC.locator('.review-file-name').boundingBox())!
  await page.mouse.move(selectCBox.x + selectCBox.width - 2, selectCBox.y + selectCBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(nameCBox2.x + 4, nameCBox2.y + nameCBox2.height / 2, { steps: 3 })
  await page.mouse.up()
  await expect(rowC).not.toHaveClass(/expanded/)

  // 4. Deliberate drag-selection across the filename (> 20px) still selects path text without expanding,
  //    and a subsequent click on the row still expands cleanly.
  const rowD = review.locator('[data-file-path="clis/query_sls.py"]')
  await rowD.locator('header').scrollIntoViewIfNeeded()
  const nameDBox = (await rowD.locator('.review-file-name').boundingBox())!
  await page.mouse.move(nameDBox.x + 1, nameDBox.y + nameDBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(nameDBox.x + nameDBox.width + 20, nameDBox.y + nameDBox.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect(rowD).not.toHaveClass(/expanded/)
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('query_sls.py')
  await rowD.locator('.review-file-select').click()
  await expect(rowD).toHaveClass(/expanded/)
})
