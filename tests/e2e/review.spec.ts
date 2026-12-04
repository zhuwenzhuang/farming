import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { selectCodeOption } from './code-select'

const appearanceExpectations = {
  light: { canvas: 'rgb(255, 255, 255)', text: 'rgb(36, 41, 47)', added: 'rgb(26, 127, 55)' },
  dark: { canvas: 'rgb(24, 24, 24)', text: 'rgb(255, 255, 255)', added: 'rgb(64, 201, 119)' },
  paper: { canvas: 'rgb(249, 248, 244)', text: 'rgb(40, 41, 34)', added: 'rgb(58, 110, 74)' },
} as const

function git(root: string, ...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

test('keeps Gerrit-style review controls and independent inline diffs working', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  await expect(review.getByRole('button', { name: 'Files', exact: true })).toBeVisible()
  await expect(review.getByLabel('Patch set', { exact: true })).toHaveAttribute('data-value', 'Patchset 20')
  await expect(review.getByRole('button', { name: 'DOWNLOAD' })).toHaveCount(0)
  await expect(review.getByRole('button', { name: 'Expand all' })).toBeVisible()

  const firstFile = review.locator('[data-file-path="clis/dataflow.py"]')
  await expect(firstFile.locator('.review-file-status')).toHaveText('M')
  await expect(firstFile.locator('.review-file-status')).not.toHaveText('PY')
  await expect(review.locator('.review-files-toolbar')).toHaveCSS('position', 'relative')
  await expect(firstFile.getByText('Reviewed', { exact: true })).toBeVisible()
  const firstFileReviewedSwitch = firstFile.getByRole('switch', { name: 'Reviewed' })
  await expect(firstFileReviewedSwitch).toHaveAttribute('data-action-visibility', 'always')
  await expect(firstFileReviewedSwitch).toHaveCSS('opacity', '1')
  await expect(firstFile.locator('.review-file-stats .removed')).toHaveCSS('font-style', 'normal')
  await expect(firstFile.locator('.review-file-stats .added')).toHaveCSS('color', 'rgb(26, 127, 55)')
  await expect(firstFile.locator('.review-file-stats .removed')).toHaveCSS('color', 'rgb(180, 35, 45)')
  const initialStatWeight = await firstFile.locator('.review-file-stats .added').evaluate(element => getComputedStyle(element).fontWeight)
  await expect(firstFile.locator('.review-file-stats .removed')).toHaveCSS('font-weight', initialStatWeight)
  const initialColumns = await firstFile.evaluate(element => {
    const stats = element.querySelector('.review-file-stats')?.getBoundingClientRect()
    const action = element.querySelector('.review-review-status button')?.getBoundingClientRect()
    return { actionLeft: action?.left, statsLeft: stats?.left }
  })
  await firstFile.hover()
  await expect(firstFileReviewedSwitch).toHaveCSS('opacity', '1')
  await expect(firstFileReviewedSwitch).toHaveText('Reviewed')
  await expect(firstFileReviewedSwitch).toHaveAttribute('title', 'Mark as unreviewed')
  await firstFile.locator('.review-file-select').click()
  await expect(firstFileReviewedSwitch).toHaveAttribute('aria-checked', 'true')
  await firstFileReviewedSwitch.click()
  await expect(firstFile.getByText('Reviewed', { exact: true })).toHaveCount(0)
  await expect(firstFileReviewedSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(firstFileReviewedSwitch).toContainText('MARK REVIEWED')
  const toggledColumns = await firstFile.evaluate(element => {
    const stats = element.querySelector('.review-file-stats')?.getBoundingClientRect()
    const action = element.querySelector('.review-review-status button')?.getBoundingClientRect()
    return { actionLeft: action?.left, statsLeft: stats?.left }
  })
  expect(toggledColumns).toEqual(initialColumns)
  const dataflowDiff = review.getByLabel('Diff for clis/dataflow.py')
  await expect(dataflowDiff).toBeVisible()
  await expect(dataflowDiff.locator('.hljs-keyword').first()).toBeVisible()
  await expect(review.getByLabel('Diff for clis/diagnose.py')).toBeVisible()

  await dataflowDiff.getByRole('button', { name: 'Show 10 lines below' }).click()
  await expect(dataflowDiff.getByRole('button', { name: 'Show all 109 common lines' })).toBeVisible()
  const firstDiffRow = dataflowDiff.locator('.review-diff-row').first()
  await expect(firstDiffRow).toContainText('unchanged review context 82')

  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await page.getByLabel('Syntax highlighting').uncheck()
  await page.getByRole('button', { name: 'SAVE' }).click()
  await expect(dataflowDiff.locator('.hljs-keyword')).toHaveCount(0)

})

test('renders Review from the complete Light, Dark, and Paper appearance registry', async ({ page }) => {
  for (const [appearance, colors] of Object.entries(appearanceExpectations)) {
    const response = await page.request.post('/farming/api/settings', { data: { appearance } })
    expect(response.ok()).toBeTruthy()
    await page.goto('/farming/review?fixture=1')
    await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
    await expect(page.locator('.review-root')).toHaveCSS('background-color', colors.canvas)
    await expect(page.locator('.review-body')).toHaveCSS('color', colors.text)
    await expect(page.locator('.review-file-stats .added').first()).toHaveCSS('color', colors.added)
    await expect(page.locator('.review-diff-row.added').first()).toHaveCSS('color', colors.text)
  }
})

test('keeps the current expanded file header and review action visible while scrolling its diff', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const diagnoseRow = review.locator('[data-file-path="clis/diagnose.py"]')
  const reviewSwitch = diagnoseRow.getByRole('switch', { name: 'Reviewed' })
  await expect(review.getByLabel('Diff for clis/diagnose.py')).toBeVisible()
  await expect(reviewSwitch).toHaveCSS('opacity', '0')

  await page.evaluate(() => { window.scrollTo(0, 223) })
  await expect(diagnoseRow).toHaveClass(/reviewing/)
  await expect(diagnoseRow.locator('.review-file-change-header')).toHaveCSS('position', 'sticky')
  await expect(reviewSwitch).toHaveCSS('opacity', '1')
})

test('shows both paths for a renamed file', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')
  const renamedFile = page.locator('[data-file-path="tests/review/change-set.spec.ts"]')
  await expect(renamedFile.locator('.review-file-name')).toHaveText('tests/review/change-set.spec.ts')
  await expect(renamedFile.locator('.review-file-previous-path')).toHaveText('tests/changes/change-summary.spec.ts')
})

test('creates and persists a comment for a selected code range', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')
  const review = page.getByTestId('review-page')
  const file = review.locator('[data-file-path="clis/dataflow.py"]')
  await expect(file).toBeVisible()
  if (!(await file.getAttribute('class'))?.includes('expanded')) await file.locator('.review-file-select').click()
  const diff = review.getByLabel('Diff for clis/dataflow.py')
  await expect(diff).toBeVisible()
  const rightCells = diff.locator('code[data-review-side="right"][data-review-line]')
  await expect(rightCells.nth(1)).toBeVisible()
  await rightCells.nth(0).evaluate((first, second) => {
    if (!(second instanceof HTMLElement)) throw new Error('second code cell missing')
    const selection = window.getSelection()
    const range = document.createRange()
    range.setStart(first, 0)
    range.setEnd(second, second.childNodes.length)
    selection?.removeAllRanges()
    selection?.addRange(range)
    first.closest('.review-diff-code')?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }, await rightCells.nth(1).elementHandle())

  await expect(diff.locator('.review-comment-editor')).toHaveCount(0)
  await diff.getByRole('button', { name: 'Comment on selection' }).click()
  const editor = diff.locator('.review-comment-editor')
  await expect(editor.locator('header')).toContainText(/Patchset lines \d+–\d+/)
  await editor.getByLabel('Review comment').fill('Review the selected range as one unit.')
  await editor.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(diff.getByText('Review the selected range as one unit.')).toBeVisible()
  await expect(diff.locator('.review-comment-thread header').filter({ hasText: /Patchset lines \d+–\d+/ })).toBeVisible()
})

test('persists reviewed files and diff preferences across a refresh', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const diagnoseRow = review.locator('[data-file-path="clis/diagnose.py"]')
  const diagnoseSwitch = diagnoseRow.getByRole('switch', { name: 'Reviewed' })
  await expect(diagnoseSwitch).toHaveAttribute('aria-checked', 'false')
  await diagnoseRow.hover()
  await diagnoseSwitch.click()
  await expect(diagnoseSwitch).toHaveAttribute('aria-checked', 'true')

  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await selectCodeOption(page.getByLabel('Context', { exact: true }), '25')
  await page.getByRole('button', { name: 'CANCEL' }).click()
  await expect(review.getByLabel('Diff for clis/diagnose.py').getByRole('button', { name: 'Show all 119 common lines' })).toBeVisible()

  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await selectCodeOption(page.getByLabel('Context', { exact: true }), '3')
  await page.getByRole('button', { name: 'SAVE' }).click()

  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')
  await diagnoseDiff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  await page.getByLabel('Review comment').fill('Discard this draft.')
  await page.getByRole('button', { name: 'DISCARD' }).click()
  await expect(diagnoseDiff.getByText('Discard this draft.', { exact: true })).toHaveCount(0)

  await diagnoseDiff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  const changedLine = diagnoseDiff.locator('.review-diff-row.added:has(code[data-review-line="130"][data-review-side="right"])')
  const attachment = changedLine.locator('.review-line-attachment')
  await expect(attachment).toBeVisible()
  await attachment.getByLabel('Review comment').fill('Keep the base range explicit.')
  await attachment.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(attachment.getByText('Keep the base range explicit.', { exact: true })).toBeVisible()

  await page.reload()
  await expect(diagnoseRow.getByText('Reviewed', { exact: true })).toBeVisible()
  await expect(review.getByLabel('Diff for clis/diagnose.py').getByRole('button', { name: 'Show all 126 common lines' })).toBeVisible()
  const persistedDiff = review.getByLabel('Diff for clis/diagnose.py')
  await expect(persistedDiff.getByText('Keep the base range explicit.', { exact: true })).toBeVisible()
  await persistedDiff.getByRole('button', { name: 'Delete comment on line 130' }).click()
  await expect(persistedDiff.getByText('Keep the base range explicit.', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(review.getByLabel('Diff for clis/diagnose.py').getByText('Keep the base range explicit.', { exact: true })).toHaveCount(0)
})

test('keeps existing toolbar controls reflected in the rendered review', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')

  await review.getByRole('button', { name: '34a15ae' }).click()
  await expect(review.getByRole('button', { name: 'Copied' })).toBeVisible()

  await review.getByRole('button', { name: 'Unified diff' }).click()
  await expect(diagnoseDiff).toHaveClass(/unified/)
  await review.getByRole('button', { name: 'Side-by-side diff' }).click()
  await expect(diagnoseDiff).toHaveClass(/split/)

  await review.getByRole('button', { name: 'Expand all' }).click()
  await expect(review.getByRole('button', { name: 'Collapse all' })).toBeVisible()
  await expect(review.locator('[aria-label^="Diff for "]')).toHaveCount(12)
  await review.getByRole('button', { name: 'Collapse all' }).click()
  await expect(review.locator('[aria-label^="Diff for "]')).toHaveCount(0)
})

test('keeps keyboard focus inside Diff Preferences and restores its trigger', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const trigger = page.getByRole('button', { name: 'Diff preferences' })
  await trigger.focus()
  await page.keyboard.press('Enter')

  const dialog = page.getByRole('dialog', { name: 'Diff Preferences' })
  const cancel = dialog.getByRole('button', { name: 'CANCEL' })
  const save = dialog.getByRole('button', { name: 'SAVE' })
  await expect(cancel).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await save.focus()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Context', { exact: true })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('applies whitespace presentation preferences to the rendered diff', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')
  await diagnoseDiff.getByRole('button', { name: 'Show 10 lines below' }).click()
  await expect(diagnoseDiff.locator('.review-tab-marker')).toHaveCount(2)
  await expect(diagnoseDiff.locator('.review-trailing-whitespace')).toHaveCount(1)
  await expect(diagnoseDiff.locator('code[data-review-line="139"]')).toHaveCount(2)

  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await page.getByLabel('Show tabs').uncheck()
  await page.getByLabel('Show trailing whitespace').uncheck()
  await selectCodeOption(page.getByLabel('Ignore Whitespace'), 'TRAILING')
  await page.getByRole('button', { name: 'SAVE' }).click()

  await expect(diagnoseDiff.locator('.review-tab-marker')).toHaveCount(0)
  await expect(diagnoseDiff.locator('.review-trailing-whitespace')).toHaveCount(0)
  await expect(diagnoseDiff.locator('code[data-review-line="139"]')).toHaveCount(0)
})

test('renders the full selected common context instead of silently truncating it', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await selectCodeOption(page.getByLabel('Context', { exact: true }), '100')
  await page.getByRole('button', { name: 'SAVE' }).click()

  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')
  await expect(diagnoseDiff.getByRole('button', { name: 'Show all 29 common lines' })).toBeVisible()
  await expect(diagnoseDiff.locator('code[data-review-line="30"][data-review-side="right"]')).toBeVisible()
})

test('marks a single opened file reviewed while expand-all does not mark every file', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const fetchLogview = review.locator('[data-file-path="clis/fetch_logview.py"]')
  const querySls = review.locator('[data-file-path="clis/query_sls.py"]')

  const header = fetchLogview.locator('.review-file-change-header')
  const gapPosition = await header.evaluate(element => {
    const row = element.getBoundingClientRect()
    const stats = element.querySelector('.review-file-stats')!.getBoundingClientRect()
    const action = element.querySelector('button[role="switch"]')!.getBoundingClientRect()
    return { x: (stats.right + action.left) / 2 - row.left, y: row.height / 2 }
  })
  await header.click({ position: gapPosition })
  await expect(fetchLogview.locator('.review-inline-diff')).toBeVisible()
  await header.click({ position: gapPosition })
  await expect(fetchLogview.locator('.review-inline-diff')).toHaveCount(0)
  await expect(fetchLogview.getByText('Reviewed', { exact: true })).toBeVisible()
  await expect(fetchLogview.getByRole('switch')).toBeEnabled()
  await page.reload()
  await expect(fetchLogview.getByRole('switch')).toHaveAttribute('aria-checked', 'true')

  await review.getByRole('button', { name: 'Expand all' }).click()
  await expect(querySls.getByText('Reviewed', { exact: true })).toHaveCount(0)
})

test('keeps files, review state, comments, and expanded diffs scoped to each patchset', async ({ page }) => {
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const patchsetSelect = review.getByLabel('Patch set', { exact: true })
  await selectCodeOption(patchsetSelect, 'Patchset 19')
  await expect(patchsetSelect).toHaveAttribute('data-value', 'Patchset 19')
  await expect(review.locator('[data-file-path="clis/fetch_quota_snapshot.py"]')).toHaveCount(0)

  const dataflow19 = review.locator('[data-file-path="clis/dataflow.py"]')
  await dataflow19.locator('.review-file-select').click()
  await expect(review.getByLabel('Diff for clis/dataflow.py')).toBeVisible()

  const diagnose19 = review.locator('[data-file-path="clis/diagnose.py"]')
  const diagnose19Switch = diagnose19.getByRole('switch', { name: 'Reviewed' })
  await expect(diagnose19Switch).toHaveAttribute('aria-checked', 'false')
  await diagnose19Switch.click()
  await expect(diagnose19Switch).toHaveAttribute('aria-checked', 'true')
  const diagnose19Diff = review.getByLabel('Diff for clis/diagnose.py')
  await diagnose19Diff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  await page.getByLabel('Review comment').fill('Patchset 19 needs an explicit range.')
  await page.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(diagnose19.getByText('Reviewed', { exact: true })).toBeVisible()

  await selectCodeOption(patchsetSelect, 'Patchset 20')
  await expect(review.getByText('Patchset 19 needs an explicit range.', { exact: true })).toHaveCount(0)
  await expect(review.getByLabel('Diff for clis/dataflow.py')).toHaveCount(0)

  await selectCodeOption(patchsetSelect, 'Patchset 19')
  await expect(review.getByLabel('Diff for clis/dataflow.py')).toBeVisible()
  await expect(review.getByLabel('Diff for clis/diagnose.py')).toBeVisible()
  await expect(review.getByText('Patchset 19 needs an explicit range.', { exact: true })).toBeVisible()
  await expect(diagnose19.getByText('Reviewed', { exact: true })).toBeVisible()
})

test('captures an agent working copy as an isolated immutable review session', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('farming.review.diff-preferences', JSON.stringify({ autoMarkReviewed: false })))
  let reviewedFiles: string[] = []
  let loadedFileDiff = false
  const base = '1111111111111111111111111111111111111111'
  const head = '2222222222222222222222222222222222222222'
  const reviewId = 'review-11111111111111111111111111111111'
  await page.route('**/api/review-sessions', async route => {
    expect(route.request().method()).toBe('POST')
    expect(await route.request().postDataJSON()).toEqual({ agentId: 'fsess-demo', base: 'HEAD' })
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        base,
        createdAt: '2026-07-11T00:00:00.000Z',
        fixesBase: base,
        head,
        number: 1,
        reviewId,
        root: '/workspace/demo',
      }),
    })
  })
  await page.route('**/api/reviews/**', async route => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/git-range/files/src%2Freview.cpp/diff')) {
      loadedFileDiff = true
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 1,
          diff: {
            hunks: [{
              header: '@@ -8,1 +8,1 @@',
              oldStart: 8,
              oldLines: 1,
              newStart: 8,
              newLines: 1,
              rows: [
                { kind: 'deleted', left: { intraline: [{ start: 7, end: 18 }], line: 8, text: 'return staleReview;' } },
                { kind: 'added', right: { intraline: [{ start: 7, end: 19 }], line: 8, text: 'return activeReview;' } },
              ],
            }, {
              header: '@@ -839,1 +840,1 @@',
              oldStart: 839,
              oldLines: 1,
              newStart: 840,
              newLines: 1,
              rows: [{
                kind: 'changed',
                left: { line: 839, missingNewlineAtEnd: true, text: ';' },
                right: { line: 840, text: ';' },
              }],
            }],
            truncated: false,
          },
          diffLoaded: true,
          kind: 'modified',
          path: 'src/review.cpp',
          removed: 1,
          status: 'M',
        }),
      })
      return
    }
    if (url.includes('/git-range/files/src%2Ffail.cpp/diff')) {
      await route.fulfill({
        contentType: 'application/json',
        status: 500,
        body: JSON.stringify({ error: 'diff backend unavailable' }),
      })
      return
    }
    if (url.includes('/git-range?root=%2Fworkspace%2Fdemo')) {
      expect(url).toContain('metadataOnly=1')
      expect(url).toContain(`base=${base}`)
      expect(url).toContain(`head=${head}`)
      expect(url).toContain(`reviewId=${reviewId}`)
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          files: [{
            added: 1,
            diff: { hunks: [] },
            diffLoaded: false,
            kind: 'modified',
            path: 'src/review.cpp',
            removed: 1,
          }, {
            added: 0,
            binary: true,
            diff: { hunks: [] },
            kind: 'modified',
            path: 'assets/logo.png',
            removed: 0,
            size: 2048,
            sizeDelta: 512,
            status: 'M',
          }, {
            added: 0,
            diff: { hunks: [], truncated: true },
            diffLoaded: false,
            diffTooExpensive: true,
            kind: 'modified',
            path: 'src/huge.cpp',
            removed: 0,
            status: 'M',
          }, {
            added: 1,
            diff: { hunks: [] },
            diffLoaded: false,
            kind: 'modified',
            path: 'src/fail.cpp',
            removed: 1,
            status: 'M',
          }],
          isGitRepo: true,
          basePatchset: base,
          patchset: head,
          reviewId,
          root: '/workspace/demo',
          source: 'git-range',
          truncated: false,
        }),
      })
      return
    }
    if (url.includes('/files?reviewed')) {
      await route.fulfill({
        body: JSON.stringify(reviewedFiles),
        contentType: 'application/json',
        headers: { 'X-Farming-Review-Revision': String(reviewedFiles.length) },
      })
      return
    }
    if (url.includes('/files/src%2Freview.cpp/reviewed')) {
      reviewedFiles = request.method() === 'PUT' ? ['src/review.cpp'] : []
      await route.fulfill({
        headers: { 'X-Farming-Review-Revision': String(reviewedFiles.length) },
        status: 204,
      })
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ comments: [] }),
    })
  })

  await page.goto('/farming/review?agentId=fsess-demo')
  const review = page.getByTestId('review-page')
  const workingFile = review.locator('[data-file-path="src/review.cpp"]')
  const binaryFile = review.locator('[data-file-path="assets/logo.png"]')
  const hugeFile = review.locator('[data-file-path="src/huge.cpp"]')
  const failFile = review.locator('[data-file-path="src/fail.cpp"]')
  await expect(review.getByText('Revision 1', { exact: true })).toBeVisible()
  await expect(review.getByRole('button', { name: 'FINAL CHANGE' })).toHaveCount(0)
  await expect(review.getByRole('button', { name: 'DOWNLOAD' })).toHaveCount(0)
  await expect(review.getByText('Workspace changes', { exact: true })).toBeVisible()
  await review.locator('.review-commit-message summary').click()
  await expect(review.getByText('Uncommitted workspace changes do not have a commit author or commit message yet.', { exact: true })).toBeVisible()
  await expect(review.getByLabel('Patch set', { exact: true })).toHaveCount(0)
  await expect(review.getByRole('button', { name: 'Working copy', exact: true })).toBeVisible()
  await expect(workingFile).toBeVisible()
  await expect(binaryFile).toContainText('512 B')
  await expect(review.locator('[data-file-path="clis/dataflow.py"]')).toHaveCount(0)

  await workingFile.locator('.review-file-select').click()
  const workingDiff = review.getByLabel('Diff for src/review.cpp')
  await expect(workingDiff).toBeVisible()
  await expect(workingDiff.locator('.review-intraline')).toHaveCount(2)
  await expect(workingDiff.getByText('No newline at end of left file.', { exact: true })).toBeVisible()
  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await page.getByLabel('Intraline differences').uncheck()
  await page.getByRole('button', { name: 'SAVE' }).click()
  await expect(workingDiff.locator('.review-intraline')).toHaveCount(0)
  expect(loadedFileDiff).toBe(true)
  const workingReviewedSwitch = workingFile.getByRole('switch', { name: 'Reviewed' })
  await expect(workingReviewedSwitch).toHaveAttribute('aria-checked', 'false')
  await workingReviewedSwitch.click()
  await expect(workingReviewedSwitch).toHaveAttribute('aria-checked', 'true')
  await workingFile.hover()
  await workingReviewedSwitch.click()
  await expect(workingReviewedSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(workingFile.getByText('Reviewed', { exact: true })).toHaveCount(0)

  await binaryFile.locator('.review-file-select').click()
  await expect(review.getByLabel('Diff for assets/logo.png').getByText('Binary file changed', { exact: true })).toBeVisible()
  await hugeFile.locator('.review-file-select').click()
  await expect(review.getByLabel('Diff for src/huge.cpp').getByText('Diff too large to render', { exact: true })).toBeVisible()
  await failFile.locator('.review-file-select').click()
  await expect(review.getByLabel('Diff for src/fail.cpp').getByRole('alert')).toContainText('Could not load diff: diff backend unavailable')

  await page.setViewportSize({ width: 390, height: 844 })
  expect(page.viewportSize()?.width).toBe(390)
  const documentWidth = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
  expect(documentWidth.scrollWidth).toBeLessThanOrEqual(documentWidth.clientWidth)
})

test('captures recent untracked files as an immutable single-column review', async ({ page }) => {
  const base = '1111111111111111111111111111111111111111'
  const head = '2222222222222222222222222222222222222222'
  const reviewId = 'review-33333333333333333333333333333333'
  const filePath = 'notes/new-plan.md'

  await page.route('**/api/review-sessions', async route => {
    expect(route.request().postDataJSON()).toMatchObject({
      agentId: 'fsess-demo',
      base: 'HEAD',
      modifiedWithinDays: 3,
      scope: 'untracked',
    })
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        base,
        createdAt: '2026-07-11T00:00:00.000Z',
        fixesBase: base,
        head,
        modifiedWithinDays: 3,
        number: 1,
        reviewId,
        root: '/workspace/demo',
        scope: 'untracked',
      }),
    })
  })
  await page.route('**/api/reviews/**', async route => {
    const url = route.request().url()
    if (url.includes(`/git-range/files/${encodeURIComponent(filePath)}/diff`)) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 2,
          diff: {
            hunks: [{
              header: '@@ -0,0 +1,2 @@',
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: 2,
              rows: [
                { kind: 'added', right: { line: 1, text: '# New plan' } },
                { kind: 'added', right: { line: 2, text: 'Review this file.' } },
              ],
            }],
          },
          diffLoaded: true,
          kind: 'added',
          path: filePath,
          removed: 0,
          status: 'A',
        }),
      })
      return
    }
    if (url.includes('/git-range?')) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          basePatchset: base,
          files: [{ added: 2, diff: { hunks: [] }, diffLoaded: false, kind: 'added', path: filePath, removed: 0, status: 'A' }],
          isGitRepo: true,
          patchset: head,
          reviewId,
          root: '/workspace/demo',
          source: 'git-range',
          truncated: false,
        }),
      })
      return
    }
    if (url.includes('/files?reviewed')) {
      await route.fulfill({ body: '[]', contentType: 'application/json', headers: { 'X-Farming-Review-Revision': '0' } })
      return
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })

  await page.goto('/farming/review?agentId=fsess-demo&scope=untracked&modifiedWithinDays=3')
  const review = page.getByTestId('review-page')
  await expect(review.getByRole('button', { name: 'Untracked', exact: true })).toBeVisible()
  await expect(review.getByRole('button', { name: 'Side-by-side diff' })).toHaveCount(0)
  const row = review.locator(`[data-file-path="${filePath}"]`)
  await row.locator('.review-file-select').click()
  const diff = review.getByLabel(`Diff for ${filePath}`)
  await expect(diff).toHaveClass(/unified/)
  await expect(diff.locator('.review-diff-columns')).toHaveCount(0)
  await expect(diff.locator('.review-diff-row.unified .review-line-number')).not.toHaveCount(0)
  await expect(diff.getByText('@@')).toHaveCount(0)
  await expect(diff.getByText('Review this file.', { exact: true })).toBeVisible()
})

test('refreshes a review revision without losing inherited state or attaching outdated comments to new lines', async ({ page }) => {
  const base = '1111111111111111111111111111111111111111'
  const firstHead = '2222222222222222222222222222222222222222'
  const secondHead = '3333333333333333333333333333333333333333'
  const reviewId = 'review-22222222222222222222222222222222'
  const path = 'src/review.ts'
  let refreshed = false
  let loadedFileDiff = false

  await page.route('**/api/review-sessions**', async route => {
    const isRefresh = route.request().url().endsWith(`/${reviewId}/revisions`)
    if (isRefresh) refreshed = true
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        base,
        changedPaths: isRefresh ? [path] : undefined,
        createdAt: '2026-07-11T00:00:00.000Z',
        fixesBase: isRefresh ? firstHead : base,
        head: isRefresh ? secondHead : firstHead,
        number: isRefresh ? 2 : 1,
        reviewId,
        root: '/workspace/demo',
      }),
    })
  })

  await page.route('**/api/reviews/**', async route => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/git-range/files/src%2Freview.ts/diff')) {
      loadedFileDiff = true
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 1,
          diff: {
            hunks: [{
              header: '@@ -4,1 +4,1 @@',
              oldStart: 4,
              oldLines: 1,
              newStart: 4,
              newLines: 1,
              rows: [
                { kind: 'deleted', left: { line: 4, text: 'return oldReview' } },
                { kind: 'added', right: { line: 4, text: refreshed ? 'return fixedReview' : 'return newReview' } },
              ],
            }],
          },
          diffLoaded: true,
          kind: 'modified',
          path,
          removed: 1,
          status: 'M',
        }),
      })
      return
    }
    if (url.includes('/git-range?')) {
      expect(url).toContain('metadataOnly=1')
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          basePatchset: refreshed ? firstHead : base,
          files: [{ added: 1, diff: { hunks: [] }, diffLoaded: false, kind: 'modified', path, removed: 1, status: 'M' }],
          isGitRepo: true,
          patchset: refreshed ? secondHead : firstHead,
          reviewId,
          root: '/workspace/demo',
          source: 'git-range',
          truncated: false,
        }),
      })
      return
    }
    if (url.includes('/files?reviewed')) {
      await route.fulfill({
        body: JSON.stringify(refreshed ? [] : [path]),
        contentType: 'application/json',
        headers: { 'X-Farming-Review-Revision': refreshed ? '0' : '1' },
      })
      return
    }
    if (url.endsWith('/comments') && request.method() === 'GET') {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          comments: [{
            body: 'Check the previous implementation.',
            id: 'comment-1',
            line: 4,
            patchset: refreshed ? secondHead : firstHead,
            path,
            side: 'right',
            ...(refreshed ? { sourcePatchset: firstHead, status: 'outdated' } : {}),
          }],
        }),
      })
      return
    }
    await route.fulfill({ status: request.method() === 'PUT' ? 201 : 204 })
  })

  await page.goto('/farming/review?agentId=fsess-demo')
  const review = page.getByTestId('review-page')
  const row = review.locator(`[data-file-path="${path}"]`)
  await expect(review.getByText('Revision 1', { exact: true })).toBeVisible()
  await expect(row.getByText('Reviewed', { exact: true })).toBeVisible()
  expect(loadedFileDiff).toBe(false)

  await review.getByRole('button', { name: 'Refresh' }).click()
  await expect(review.getByText('Revision 2', { exact: true })).toBeVisible()
  await expect(review.getByRole('combobox', { name: 'Comparison view' })).toContainText('Fixes since review')
  await expect(row.getByText('Reviewed', { exact: true })).toHaveCount(0)
  await expect(row.getByRole('switch', { name: 'Reviewed' })).toHaveAttribute('aria-checked', 'false')
  expect(loadedFileDiff).toBe(false)

  await row.locator('.review-file-select').click()
  await expect(review.getByLabel(`Diff for ${path}`)).toBeVisible()
  await expect(review.getByText('Check the previous implementation.', { exact: true })).toBeVisible()
  await expect(review.locator('.review-outdated-comments')).toBeVisible()
  await expect(review.getByText('Outdated · Patchset line 4', { exact: true })).toBeVisible()
  expect(loadedFileDiff).toBe(true)
})

test('uses the git-range endpoint when base and head are selected in the review URL', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('farming.review.diff-preferences', JSON.stringify({ autoMarkReviewed: false })))
  const base = '1'.repeat(40)
  const head = '2'.repeat(40)
  let loadedRangeFileDiff = 0
  const loadedContexts: string[] = []
  const contextRanges: Array<{ lines: number; newStart: number; oldStart: number }> = []
  let reviewedFiles: string[] = []
  await page.route('**/api/reviews/**', async route => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/working-copy')) {
      await route.fulfill({
        contentType: 'application/json',
        status: 500,
        body: JSON.stringify({ error: 'unexpected working-copy request' }),
      })
      return
    }
    if (url.includes('/git-range/files/src%2Frange.cpp/context')) {
      const params = new URL(url).searchParams
      const range = {
        lines: Number(params.get('lines')),
        newStart: Number(params.get('newStart')),
        oldStart: Number(params.get('oldStart')),
      }
      contextRanges.push(range)
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          leftLines: 55,
          rightLines: 55,
          rows: Array.from({ length: range.lines }, (_, index) => ({
            kind: 'context',
            left: { line: range.oldStart + index, text: `context ${range.oldStart + index}` },
            right: { line: range.newStart + index, text: `context ${range.newStart + index}` },
          })),
        }),
      })
      return
    }
    if (url.includes('/git-range/files/src%2Frange.cpp/diff')) {
      loadedRangeFileDiff += 1
      const context = new URL(url).searchParams.get('context') ?? ''
      loadedContexts.push(context)
      const contextLines = Number(context || 10)
      const fullContext = contextLines >= 50
      const common = (line: number) => ({ kind: 'context', left: { line, text: `context ${line}` }, right: { line, text: `context ${line}` } })
      const change = (line: number, suffix: string) => ({
        kind: 'changed',
        left: { line, text: `return old${suffix};` },
        right: { line, text: `return new${suffix};` },
      })
      const hunks = fullContext ? [{
        header: '@@ -4,52 +4,52 @@',
        oldStart: 4,
        oldLines: 52,
        newStart: 4,
        newLines: 52,
        rows: [change(4, 'Range'), ...Array.from({ length: 50 }, (_, index) => common(index + 5)), change(55, 'Tail')],
      }] : [{
        header: `@@ -4,${contextLines + 1} +4,${contextLines + 1} @@`,
        oldStart: 4,
        oldLines: contextLines + 1,
        newStart: 4,
        newLines: contextLines + 1,
        rows: [change(4, 'Range'), ...Array.from({ length: contextLines }, (_, index) => common(index + 5))],
      }, {
        header: `@@ -${55 - contextLines},${contextLines + 1} +${55 - contextLines},${contextLines + 1} @@`,
        oldStart: 55 - contextLines,
        oldLines: contextLines + 1,
        newStart: 55 - contextLines,
        newLines: contextLines + 1,
        rows: [...Array.from({ length: contextLines }, (_, index) => common(55 - contextLines + index)), change(55, 'Tail')],
      }]
      expect(new URL(url).searchParams.get('root')).toBe('/workspace/demo')
      expect(new URL(url).searchParams.get('base')).toBe(base)
      expect(new URL(url).searchParams.get('head')).toBe(head)
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 1,
          diff: {
            hunks,
            leftMeta: { contentType: 'text/plain', lines: 55, name: 'src/range.cpp' },
            rightMeta: { contentType: 'text/plain', lines: 55, name: 'src/range.cpp' },
          },
          diffLoaded: true,
          kind: 'modified',
          path: 'src/range.cpp',
          removed: 1,
          status: 'M',
        }),
      })
      return
    }
    if (new URL(url).pathname.endsWith('/git-range')) {
      expect(url).toContain('metadataOnly=1')
      const params = new URL(url).searchParams
      expect(params.get('base')).toBe(params.has('agentId') ? 'HEAD~3' : base)
      expect(params.get('head')).toBe(params.has('agentId') ? 'HEAD' : head)
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          basePatchset: base,
          comparison: {
            base: { authoredAt: '2026-07-09T08:00:00.000Z', authorEmail: 'base@example.com', authorName: 'Base Author', id: '1111111111111111111111111111111111111111', message: 'Base commit' },
            head: { authoredAt: '2026-07-11T09:30:00.000Z', authorEmail: 'reviewer@example.com', authorName: 'Review Author', id: '2222222222222222222222222222222222222222', message: 'Make review context interactive\n\nKeep the diff focused.' },
            workingTree: false,
          },
          files: [{
            added: 1,
            diff: { hunks: [] },
            diffLoaded: false,
            kind: 'modified',
            path: 'src/range.cpp',
            removed: 1,
            status: 'M',
          }],
          isGitRepo: true,
          patchset: head,
          reviewId: 'git-range-test-review',
          root: '/workspace/demo',
          source: 'git-range',
          truncated: false,
        }),
      })
      return
    }
    if (url.includes('/files?reviewed')) {
      await route.fulfill({
        body: JSON.stringify(reviewedFiles),
        contentType: 'application/json',
        headers: { 'X-Farming-Review-Revision': String(reviewedFiles.length) },
      })
      return
    }
    if (url.includes('/files/src%2Frange.cpp/reviewed')) {
      expect(url).toContain(`/api/reviews/git-range-test-review/revisions/${head}/files/src%2Frange.cpp/reviewed`)
      reviewedFiles = request.method() === 'PUT' ? ['src/range.cpp'] : []
      await route.fulfill({
        headers: { 'X-Farming-Review-Revision': String(reviewedFiles.length) },
        status: 201,
      })
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ comments: [] }),
    })
  })

  await page.goto('/farming/review?agentId=fsess-demo&base=HEAD~3&head=HEAD')
  const review = page.getByTestId('review-page')
  const rangeFile = review.locator('[data-file-path="src/range.cpp"]')
  await expect(review.getByRole('button', { name: 'Changes', exact: true })).toBeVisible()
  await expect(review.getByText('Working copy', { exact: true })).toHaveCount(0)
  await expect(review.getByLabel('Patch set', { exact: true })).toHaveCount(0)
  await expect(rangeFile).toBeVisible()
  const commitMessage = review.locator('.review-commit-message')
  await expect(commitMessage.getByText('Make review context interactive', { exact: true })).toBeVisible()
  await commitMessage.locator('summary').click()
  await expect(commitMessage.getByText(/Review Author <reviewer@example.com>/)).toBeVisible()
  await expect(commitMessage.locator('pre')).toContainText('Keep the diff focused.')

  await rangeFile.locator('.review-file-select').click()
  const rangeDiff = review.getByLabel('Diff for src/range.cpp')
  await expect(rangeDiff).toContainText('return newRange;')
  expect(loadedRangeFileDiff).toBe(1)
  await expect(rangeDiff.getByRole('button', { name: 'Show 10 lines above' })).toBeVisible()
  await expect(rangeDiff.getByRole('button', { name: 'Show 10 lines below' })).toBeVisible()
  await rangeDiff.getByRole('button', { name: 'Show 10 lines above' }).click()
  await expect(rangeDiff.getByText('context 15', { exact: true }).first()).toBeVisible()
  await expect(rangeDiff.getByRole('button', { name: 'Show all 20 common lines' })).toBeVisible()
  await rangeDiff.getByRole('button', { name: 'Show 10 lines below' }).click()
  await expect(rangeDiff.getByText('context 44', { exact: true }).first()).toBeVisible()
  await expect(rangeDiff.getByRole('button', { name: 'Show all 10 common lines' })).toBeVisible()
  await rangeDiff.getByRole('button', { name: 'Show all 10 common lines' }).click()
  await expect(rangeDiff.getByText('context 25', { exact: true }).first()).toBeVisible()
  await expect(rangeDiff.getByRole('group', { name: /hidden common lines/ })).toHaveCount(0)
  expect(loadedRangeFileDiff).toBe(1)
  expect(contextRanges).toEqual(expect.arrayContaining([
    { lines: 10, newStart: 15, oldStart: 15 },
    { lines: 10, newStart: 35, oldStart: 35 },
    { lines: 10, newStart: 25, oldStart: 25 },
  ]))
  const rangeReviewedSwitch = rangeFile.getByRole('switch', { name: 'Reviewed' })
  await expect(rangeReviewedSwitch).toHaveAttribute('aria-checked', 'false')
  await rangeReviewedSwitch.click()
  await expect(rangeReviewedSwitch).toHaveAttribute('aria-checked', 'true')
  await rangeFile.hover()
  await rangeReviewedSwitch.click()
  await expect(rangeReviewedSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(rangeFile.getByText('Reviewed', { exact: true })).toHaveCount(0)

  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await selectCodeOption(page.getByLabel('Context', { exact: true }), '25')
  await page.getByRole('button', { name: 'SAVE' }).click()
  await expect.poll(() => loadedRangeFileDiff).toBe(2)
  expect(loadedContexts).toEqual(['10', '25'])

  await expect(review.getByRole('button', { name: 'DOWNLOAD' })).toHaveCount(0)
})

test('matches Gerrit context controls at file boundaries and auto-expands tiny gaps', async ({ page }) => {
  const contextRequests: Array<{ lines: number; newStart: number; oldStart: number; path: string }> = []
  let failedMiddleOnce = false
  const common = (line: number) => ({ kind: 'context', left: { line, text: `context ${line}` }, right: { line, text: `context ${line}` } })
  const change = (line: number) => ({ kind: 'changed', left: { line, text: `old ${line}` }, right: { line, text: `new ${line}` } })
  await page.route('**/api/reviews/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const contextMatch = url.pathname.match(/\/git-range\/files\/(boundaries\.cpp|offset\.cpp|small\.cpp)\/context$/)
    if (contextMatch) {
      const range = {
        lines: Number(url.searchParams.get('lines')),
        newStart: Number(url.searchParams.get('newStart')),
        oldStart: Number(url.searchParams.get('oldStart')),
        path: contextMatch[1],
      }
      contextRequests.push(range)
      if (range.path === 'boundaries.cpp' && range.oldStart === 41 && !failedMiddleOnce) {
        failedMiddleOnce = true
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'temporary context failure' }) })
        return
      }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          leftLines: range.path === 'offset.cpp' ? 839 : range.path === 'boundaries.cpp' ? 100 : 44,
          rightLines: range.path === 'offset.cpp' ? 840 : range.path === 'boundaries.cpp' ? 100 : 44,
          rows: Array.from({ length: range.lines }, (_, index) => ({
            kind: 'context',
            left: { line: range.oldStart + index, text: `context ${range.oldStart + index}` },
            right: { line: range.newStart + index, text: `context ${range.newStart + index}` },
          })),
        }),
      })
      return
    }
    if (url.pathname.endsWith('/git-range/files/boundaries.cpp/diff')) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 2,
          diff: {
            hunks: [
              { header: '@@ -20,21 +20,21 @@', oldStart: 20, oldLines: 21, newStart: 20, newLines: 21, rows: [...Array.from({ length: 10 }, (_, index) => common(20 + index)), change(30), ...Array.from({ length: 10 }, (_, index) => common(31 + index))] },
              { header: '@@ -60,21 +60,21 @@', oldStart: 60, oldLines: 21, newStart: 60, newLines: 21, rows: [...Array.from({ length: 10 }, (_, index) => common(60 + index)), change(70), ...Array.from({ length: 10 }, (_, index) => common(71 + index))] },
            ],
            leftMeta: { contentType: 'text/plain', lines: 100, name: 'boundaries.cpp' },
            rightMeta: { contentType: 'text/plain', lines: 100, name: 'boundaries.cpp' },
          },
          diffLoaded: true,
          kind: 'modified',
          path: 'boundaries.cpp',
          removed: 2,
          status: 'M',
        }),
      })
      return
    }
    if (url.pathname.endsWith('/git-range/files/small.cpp/diff')) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 2,
          diff: {
            hunks: [
              { header: '@@ -1,20 +1,20 @@', oldStart: 1, oldLines: 20, newStart: 1, newLines: 20, rows: [...Array.from({ length: 9 }, (_, index) => common(1 + index)), change(10), ...Array.from({ length: 10 }, (_, index) => common(11 + index))] },
              { header: '@@ -24,21 +24,21 @@', oldStart: 24, oldLines: 21, newStart: 24, newLines: 21, rows: [...Array.from({ length: 10 }, (_, index) => common(24 + index)), change(34), ...Array.from({ length: 10 }, (_, index) => common(35 + index))] },
            ],
            leftMeta: { contentType: 'text/plain', lines: 44, name: 'small.cpp' },
            rightMeta: { contentType: 'text/plain', lines: 44, name: 'small.cpp' },
          },
          diffLoaded: true,
          kind: 'modified',
          path: 'small.cpp',
          removed: 2,
          status: 'M',
        }),
      })
      return
    }
    if (url.pathname.endsWith('/git-range/files/offset.cpp/diff')) {
      const paired = (oldLine: number, newLine: number) => ({
        kind: 'context',
        left: { line: oldLine, text: `context ${oldLine}` },
        right: { line: newLine, text: `context ${newLine}` },
      })
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          added: 2,
          diff: {
            hunks: [
              {
                header: '@@ -371,20 +371,21 @@', oldStart: 371, oldLines: 20, newStart: 371, newLines: 21,
                rows: [
                  ...Array.from({ length: 10 }, (_, index) => paired(371 + index, 371 + index)),
                  { kind: 'added', right: { line: 381, text: 'inserted' } },
                  ...Array.from({ length: 10 }, (_, index) => paired(381 + index, 382 + index)),
                ],
              },
              {
                header: '@@ -829,11 +830,11 @@', oldStart: 829, oldLines: 11, newStart: 830, newLines: 11,
                rows: [
                  ...Array.from({ length: 10 }, (_, index) => paired(829 + index, 830 + index)),
                  { kind: 'changed', left: { line: 839, text: 'old' }, right: { line: 840, text: 'new' } },
                ],
              },
            ],
            leftMeta: { contentType: 'text/plain', lines: 839, name: 'offset.cpp' },
            rightMeta: { contentType: 'text/plain', lines: 840, name: 'offset.cpp' },
          },
          diffLoaded: true,
          kind: 'modified',
          path: 'offset.cpp',
          removed: 1,
          status: 'M',
        }),
      })
      return
    }
    if (url.pathname.endsWith('/git-range')) {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          basePatchset: 'HEAD~1',
          files: ['boundaries.cpp', 'small.cpp', 'offset.cpp'].map(path => ({ added: 2, diff: { hunks: [] }, diffLoaded: false, kind: 'modified', path, removed: 2, status: 'M' })),
          isGitRepo: true,
          patchset: 'HEAD',
          reviewId: 'git-range-context-boundaries',
          root: '/workspace/demo',
          source: 'git-range',
          truncated: false,
        }),
      })
      return
    }
    if (url.searchParams.has('reviewed')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]', headers: { 'X-Farming-Review-Revision': '0' } })
      return
    }
    if (url.pathname.includes('/reviewed')) {
      await route.fulfill({ status: request.method() === 'GET' ? 200 : 201, contentType: 'application/json', body: request.method() === 'GET' ? '[]' : '' })
      return
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })

  await page.goto('/farming/review?agentId=fsess-demo&base=HEAD~1&head=HEAD')
  const review = page.getByTestId('review-page')
  await review.locator('[data-file-path="boundaries.cpp"] .review-file-select').click()
  const boundaryDiff = review.getByLabel('Diff for boundaries.cpp')
  const topGap = boundaryDiff.getByRole('group', { name: '19 hidden common lines', exact: true }).nth(0)
  const middleGap = boundaryDiff.getByRole('group', { name: '19 hidden common lines', exact: true }).nth(1)
  const bottomGap = boundaryDiff.getByRole('group', { name: '20 hidden common lines', exact: true })
  await expect(topGap.getByRole('button', { name: 'Show 10 lines above' })).toHaveCount(0)
  await expect(topGap.getByRole('button', { name: 'Show 10 lines below' })).toBeVisible()
  await expect(middleGap.getByRole('button', { name: 'Show 10 lines above' })).toBeVisible()
  await expect(middleGap.getByRole('button', { name: 'Show 10 lines below' })).toBeVisible()
  await expect(bottomGap.getByRole('button', { name: 'Show 10 lines above' })).toBeVisible()
  await expect(bottomGap.getByRole('button', { name: 'Show 10 lines below' })).toHaveCount(0)

  await middleGap.getByRole('button', { name: 'Show 10 lines above' }).click()
  await expect(middleGap.getByRole('alert')).toHaveText('temporary context failure')
  await expect(boundaryDiff.getByText('context 41', { exact: true })).toHaveCount(0)
  await expect(boundaryDiff.getByRole('group', { name: '19 hidden common lines', exact: true })).toHaveCount(2)
  await middleGap.getByRole('button', { name: 'Show 10 lines above' }).click()
  await expect(boundaryDiff.getByText('context 41', { exact: true }).first()).toBeVisible()

  await topGap.getByRole('button', { name: 'Show 10 lines below' }).click()
  const remainingTopGap = boundaryDiff.getByRole('group', { name: '9 hidden common lines', exact: true }).first()
  await expect(remainingTopGap.getByRole('button', { name: 'Show 10 lines above' })).toHaveCount(0)
  await expect(remainingTopGap.getByRole('button', { name: 'Show 10 lines below' })).toHaveCount(0)
  await expect(remainingTopGap.getByRole('button', { name: 'Show all 9 common lines' })).toBeVisible()

  await bottomGap.getByRole('button', { name: 'Show 10 lines above' }).click()
  await expect(boundaryDiff.getByText('context 81', { exact: true }).first()).toBeVisible()
  expect(contextRequests).toEqual(expect.arrayContaining([
    { lines: 10, newStart: 10, oldStart: 10, path: 'boundaries.cpp' },
    { lines: 10, newStart: 81, oldStart: 81, path: 'boundaries.cpp' },
  ]))

  await review.locator('[data-file-path="small.cpp"] .review-file-select').click()
  const smallDiff = review.getByLabel('Diff for small.cpp')
  await expect(smallDiff.getByText('context 22', { exact: true }).first()).toBeVisible()
  await expect(smallDiff.getByRole('group', { name: /hidden common lines/ })).toHaveCount(0)
  expect(contextRequests).toContainEqual({ lines: 3, newStart: 21, oldStart: 21, path: 'small.cpp' })

  await review.locator('[data-file-path="offset.cpp"] .review-file-select').click()
  const offsetDiff = review.getByLabel('Diff for offset.cpp')
  await offsetDiff.getByRole('button', { name: 'Show 10 lines above' }).click()
  expect(contextRequests).toContainEqual({ lines: 10, newStart: 392, oldStart: 391, path: 'offset.cpp' })
  await expect(offsetDiff.locator('code[data-review-line="391"][data-review-side="left"]')).toContainText('context 391')
  await expect(offsetDiff.locator('code[data-review-line="392"][data-review-side="right"]')).toContainText('context 392')
})

test('does not silently fall back to working copy when a range URL is invalid', async ({ page }) => {
  let reviewApiRequests = 0
  await page.route('**/api/reviews/**', async route => {
    reviewApiRequests += 1
    await route.fulfill({
      contentType: 'application/json',
      status: 500,
      body: JSON.stringify({ error: 'review API should not be called for an invalid range target' }),
    })
  })

  await page.goto('/farming/review?agentId=fsess-demo&base=HEAD~3')
  const review = page.getByTestId('review-page')
  await expect(review.getByRole('alert')).toHaveText('Could not load review target: base and head revisions are invalid')
  await expect(review.locator('[data-testid="review-file-row"]')).toHaveCount(0)
  await expect(review.getByText('Working copy', { exact: true })).toHaveCount(0)
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
  await expect.poll(() => reviewApiRequests).toBe(0)
})

test('restores an optimistic comment when the review API rejects it', async ({ page }) => {
  await page.route('**/api/reviews/**/comments', async route => {
    if (route.request().method() !== 'POST') {
      await route.continue()
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      status: 500,
      body: JSON.stringify({ error: 'comment store unavailable' }),
    })
  })
  await page.goto('/farming/review?fixture=1')

  const review = page.getByTestId('review-page')
  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')
  await diagnoseDiff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  await page.getByLabel('Review comment').fill('This must not remain local only.')
  await page.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(review.getByText('Could not save comment: comment store unavailable', { exact: true })).toBeVisible()
  await expect(diagnoseDiff.locator('.review-comment-thread').getByText('This must not remain local only.', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Review comment')).toHaveValue('This must not remain local only.')
})

test('switches every comparison source against a real Git repository', async ({ page }) => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-sources-'))
  try {
    git(temporaryRoot, 'init', '-b', 'main')
    git(temporaryRoot, 'config', 'user.email', 'review-sources@example.com')
    git(temporaryRoot, 'config', 'user.name', 'Review Sources')
    git(temporaryRoot, 'config', 'core.hooksPath', '/dev/null')
    fs.writeFileSync(path.join(temporaryRoot, 'alpha.txt'), 'alpha base\n')
    git(temporaryRoot, 'add', '.')
    git(temporaryRoot, 'commit', '-m', 'Source base')
    fs.writeFileSync(path.join(temporaryRoot, 'alpha.txt'), 'alpha improved\n')
    git(temporaryRoot, 'add', 'alpha.txt')
    git(temporaryRoot, 'commit', '-m', 'Improve alpha')
    fs.writeFileSync(path.join(temporaryRoot, 'beta.txt'), 'beta introduced\n')
    git(temporaryRoot, 'add', 'beta.txt')
    git(temporaryRoot, 'commit', '-m', 'Add beta')
    const headShort = git(temporaryRoot, 'rev-parse', '--short', 'HEAD')
    git(temporaryRoot, 'branch', 'comparison-baseline', 'HEAD~1')
    fs.writeFileSync(path.join(temporaryRoot, 'alpha.txt'), 'alpha staged\n')
    git(temporaryRoot, 'add', 'alpha.txt')
    fs.writeFileSync(path.join(temporaryRoot, 'alpha.txt'), 'alpha unstaged\n')
    fs.writeFileSync(path.join(temporaryRoot, 'loose.txt'), 'loose\n')

    await page.goto(`/farming/review?root=${encodeURIComponent(temporaryRoot)}`)
    const review = page.getByTestId('review-page')
    const sourceTrigger = review.locator('.review-source-trigger')
    await expect(sourceTrigger).toHaveText('Working copy')
    await expect(review.getByText('Change summary', { exact: true })).toBeVisible()
    await expect(review.locator('[data-file-path="alpha.txt"]')).toBeVisible()
    await expect(review.locator('[data-file-path="loose.txt"]')).toBeVisible()

    await sourceTrigger.click()
    await review.getByRole('menuitemradio', { name: 'Unstaged', exact: true }).click()
    await expect(sourceTrigger).toHaveText(/Unstaged/)
    await expect(review.getByText('Change summary', { exact: true })).toBeVisible()
    await expect(review.locator('[data-file-path="alpha.txt"]')).toBeVisible()
    await expect(review.locator('[data-file-path="loose.txt"]')).toBeVisible()
    const capturedText = fs.readFileSync(path.join(temporaryRoot, 'alpha.txt'), 'utf8')
    fs.writeFileSync(path.join(temporaryRoot, 'alpha.txt'), 'later edit must not leak into this review\n')
    await review.locator('[data-file-path="alpha.txt"] .review-file-select').click()
    await expect(review.getByLabel('Diff for alpha.txt')).toContainText(capturedText.trim())
    await expect(review.getByLabel('Diff for alpha.txt')).not.toContainText('later edit must not leak')

    await sourceTrigger.click()
    await review.getByRole('menuitemradio', { name: 'Staged', exact: true }).click()
    await expect(sourceTrigger).toHaveText(/Staged/)
    await expect(review.locator('[data-file-path="alpha.txt"]')).toBeVisible()
    await expect(review.locator('[data-file-path="loose.txt"]')).toHaveCount(0)
    await expect(review.getByText('Staged changes', { exact: true })).toBeVisible()
    await expect(review.getByText('Index summary', { exact: true })).toBeVisible()
    await expect(review.locator('.review-navigator')).toHaveCount(0)

    await sourceTrigger.click()
    const commitSources = review.locator('details.review-source-submenu').filter({ hasText: 'Commit' })
    await commitSources.locator('summary').click()
    await review.getByRole('menuitemradio', { name: `${headShort} Add beta`, exact: true }).click()
    await expect(sourceTrigger).toHaveText(`Commit · ${headShort} Add beta`)
    await expect(review.getByText('Commit message', { exact: true })).toBeVisible()
    await expect(review.locator('[data-file-path="beta.txt"]')).toBeVisible()

    await sourceTrigger.click()
    const branchSources = review.locator('details.review-source-submenu').filter({ hasText: 'Branch' })
    await branchSources.locator('summary').click()
    await review.getByRole('menuitemradio', { name: 'comparison-baseline', exact: true }).click()
    await expect(sourceTrigger).toHaveText('Branch · comparison-baseline')
    await expect(review.getByText('Commit message', { exact: true })).toBeVisible()
    await expect(review.locator('[data-file-path="beta.txt"]')).toBeVisible()

    await sourceTrigger.click()
    await review.getByRole('menuitemradio', { name: 'Captured · Unstaged', exact: true }).click()
    await expect(sourceTrigger).toHaveText('Unstaged')
    await expect(review.getByText('Change summary', { exact: true })).toBeVisible()
    await expect(review.locator('.review-workspace')).toHaveCount(0)
    await expect(review.locator('.review-review-scroll')).toHaveCount(0)
    await expect(review.locator('[data-file-path="alpha.txt"]')).toBeVisible()
  } finally {
    fs.rmSync(temporaryRoot, { force: true, recursive: true })
  }
})

test('pins a linked worktree range and literal file diffs in every appearance', async ({ page }, testInfo) => {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-pinned-')))
  const root = path.join(temporary, 'repo')
  const linked = path.join(temporary, 'linked')
  fs.mkdirSync(root)
  try {
    git(root, 'init', '-b', 'main')
    git(root, 'config', 'user.email', 'review@example.com')
    git(root, 'config', 'user.name', 'Review Fixture')
    git(root, 'config', 'core.hooksPath', '/dev/null')
    fs.mkdirSync(path.join(root, 'inside'))
    fs.writeFileSync(path.join(root, 'inside', 'keep.txt'), 'keep\n')
    for (const file of ['[a].txt', 'a.txt']) fs.writeFileSync(path.join(root, file), 'base\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'Base')
    const base = git(root, 'rev-parse', 'HEAD')
    fs.writeFileSync(path.join(root, '[a].txt'), 'captured bracket\n')
    fs.writeFileSync(path.join(root, 'a.txt'), 'sibling must stay separate\n')
    git(root, 'commit', '-am', 'Changes')
    const head = git(root, 'rev-parse', 'HEAD')
    git(root, 'worktree', 'add', '--detach', linked, 'HEAD')
    let pinnedUrl = ''
    for (const appearance of Object.keys(appearanceExpectations)) {
      expect((await page.request.post('/farming/api/settings', { data: { appearance } })).ok()).toBeTruthy()
      await page.goto(pinnedUrl || `/farming/review?${new URLSearchParams({ root: path.join(linked, 'inside'), base: 'HEAD~1', head: 'HEAD' })}`)
      await expect(page).toHaveURL(new RegExp(`base=${base}&head=${head}`))
      expect(new URL(page.url()).searchParams.get('root')).toBe(linked)
      pinnedUrl = page.url()
      if (appearance === 'light') {
        // Ref movement after admission must not affect lazy file loads or reopening.
        fs.writeFileSync(path.join(linked, '[a].txt'), 'later commit must not appear\n')
        git(linked, 'commit', '-am', 'Later changes')
      }
      const row = page.locator('[data-file-path="[a].txt"]')
      await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
      const diff = page.getByLabel('Diff for [a].txt', { exact: true })
      await expect(diff).toContainText('captured bracket')
      await expect(diff).not.toContainText('sibling must stay separate')
      await expect(diff).not.toContainText('later commit must not appear')
      await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
      await page.screenshot({ path: testInfo.outputPath(`pinned-worktree-${appearance}.png`) })
    }
  } finally {
    await page.goto('about:blank')
    fs.rmSync(temporary, { recursive: true, force: true })
  }
})

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`loads Review sources and gitlink diffs with a large untracked inventory in ${appearance}`, async ({ page }, testInfo) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-large-inventory-'))
    const oldCommit = '1'.repeat(40)
    const newCommit = '2'.repeat(40)
    try {
      git(root, 'init', '-b', 'main')
      git(root, 'config', 'user.email', 'review@example.com')
      git(root, 'config', 'user.name', 'Review Fixture')
      git(root, 'config', 'core.hooksPath', '/dev/null')
      for (let i = 0; i < 63; i += 1) fs.writeFileSync(path.join(root, `source-${i}.txt`), 'before\n')
      git(root, 'add', '.')
      // Gitlinks reference commits in a separate repository, absent from this object database.
      git(root, 'update-index', '--add', '--cacheinfo', `160000,${oldCommit},dependency`)
      git(root, 'commit', '-m', 'Base source and dependency')
      const base = git(root, 'rev-parse', 'HEAD')
      for (let i = 0; i < 63; i += 1) fs.writeFileSync(path.join(root, `source-${i}.txt`), 'after\n')
      git(root, 'add', '--', ...Array.from({ length: 63 }, (_, i) => `source-${i}.txt`))
      git(root, 'update-index', '--cacheinfo', `160000,${newCommit},dependency`)
      git(root, 'commit', '-m', 'Update source and dependency')
      const head = git(root, 'rev-parse', 'HEAD')
      const embedded = path.join(root, 'embedded')
      fs.mkdirSync(embedded)
      git(embedded, 'init', '-b', 'main')
      fs.writeFileSync(path.join(embedded, 'child.txt'), 'nested repository\n')
      git(embedded, 'add', '.')
      git(embedded, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Review Fixture', '-c', 'user.email=review@example.com', 'commit', '-m', 'Nested repository')
      fs.mkdirSync(path.join(root, 'generated'))
      for (let i = 0; i < 2100; i += 1) {
        fs.writeFileSync(path.join(root, 'generated', `${String(i).padStart(4, '0')}-${'x'.repeat(150)}.txt`), '')
      }
      const indexBefore = fs.readFileSync(path.join(root, '.git', 'index'))
      const settings = await page.request.post('/farming/api/settings', { data: { appearance } })
      expect(settings.ok()).toBeTruthy()
      await page.goto(`/farming/review?${new URLSearchParams({ root, base, head })}`)
      const review = page.getByTestId('review-page')
      await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
      await expect(review.getByTestId('review-file-row')).toHaveCount(64)
      const dependency = review.locator('[data-file-path="dependency"]')
      await dependency.locator('.review-file-select').click()
      const diff = review.getByLabel('Diff for dependency')
      await expect(diff).toContainText(`Subproject commit ${oldCommit}`)
      await expect(diff).toContainText(`Subproject commit ${newCommit}`)
      await expect(dependency).not.toContainText('Could not load diff')
      await dependency.screenshot({ path: testInfo.outputPath(`review-gitlink-${appearance}.png`), animations: 'disabled' })
      const sourcesResponse = page.waitForResponse(response => response.url().includes('/api/reviews/comparison-sources'))
      await review.locator('.review-source-trigger').click()
      const response = await sourcesResponse
      expect(response.ok()).toBeTruthy()
      const sources = await response.json()
      expect(sources.uncommittedPathsTruncated).toBe(true)
      expect(sources.unstaged.available).toBe(true)
      await expect(review.getByRole('menuitemradio', { name: 'Unstaged', exact: true })).toBeVisible()
      await expect(review).not.toContainText('maxBuffer')
      await page.screenshot({ path: testInfo.outputPath(`review-gitlink-sources-${appearance}.png`), animations: 'disabled' })
      await review.getByRole('menuitemradio', { name: 'Unstaged', exact: true }).click()
      await expect(review.locator('.review-working-copy-message')).toContainText('too many workspace files to capture this review')
      // A failed capture must leave the previously loaded comparison usable.
      await expect(review.getByTestId('review-file-row')).toHaveCount(64)
      await expect(diff).toContainText(`Subproject commit ${newCommit}`)
      await expect(page).toHaveURL(new RegExp(`head=${head}`))
      await review.locator('.review-source-trigger').click()
      await review.locator('details.review-source-submenu').filter({ hasText: 'Commit' }).locator('summary').click()
      await review.getByRole('menuitemradio', { name: `${git(root, 'rev-parse', '--short', head)} Update source and dependency`, exact: true }).click()
      await expect(review.locator('.review-source-trigger')).toHaveText(/Commit · .*Update source and dependency/)
      await expect(review.getByTestId('review-file-row')).toHaveCount(64)
      expect(fs.readFileSync(path.join(root, '.git', 'index'))).toEqual(indexBefore)
    } finally {
      await page.goto('about:blank')
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`reviews exact submodule files and captured child edits in ${appearance}`, async ({ page }, testInfo) => {
    const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-submodule-')))
    const root = path.join(temp, 'project')
    const source = path.join(temp, 'source')
    try {
      for (const directory of [root, source]) {
        fs.mkdirSync(directory)
        git(directory, 'init', '-b', 'main')
        git(directory, 'config', 'core.hooksPath', '/dev/null')
        git(directory, 'config', 'user.name', 'Review Fixture')
        git(directory, 'config', 'user.email', 'review@example.test')
      }
      fs.writeFileSync(path.join(source, 'engine.ts'), 'export const capacity = 1\n')
      git(source, 'add', '.'); git(source, 'commit', '-m', 'Initial engine')
      git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', source, 'engine')
      git(root, 'commit', '-am', 'Add engine')
      const base = git(root, 'rev-parse', 'HEAD')
      const child = path.join(root, 'engine')
      git(child, 'config', 'core.hooksPath', '/dev/null')
      git(child, 'config', 'user.name', 'Review Fixture'); git(child, 'config', 'user.email', 'review@example.test')
      fs.writeFileSync(path.join(child, 'engine.ts'), 'export const capacity = 2\n')
      git(child, 'commit', '-am', 'Increase capacity')
      git(root, 'commit', '-am', 'Update engine')
      const head = git(root, 'rev-parse', 'HEAD')
      fs.writeFileSync(path.join(child, 'engine.ts'), 'export const capacity = 3\n')
      expect((await page.request.post('/farming/api/settings', { data: { appearance } })).ok()).toBeTruthy()
      await page.goto(`/farming/review?${new URLSearchParams({ root, base, head })}`)
      await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
      const row = page.getByTestId('review-file-row').filter({ has: page.locator('.review-file-name').filter({ hasText: 'engine/engine.ts' }) })
      await expect(row).toHaveCount(1)
      await row.locator('.review-file-select').click()
      const diff = page.getByLabel('Diff for engine/engine.ts', { exact: true })
      await expect(diff).toContainText('capacity = 1')
      await expect(diff).toContainText('capacity = 2')
      await expect(diff).not.toContainText('capacity = 3')
      await page.screenshot({ path: testInfo.outputPath(`submodule-range-${appearance}.png`), animations: 'disabled' })
      await page.goto(`/farming/review?${new URLSearchParams({ root: child, scope: 'tracked' })}`)
      const childRow = page.getByTestId('review-file-row').filter({ hasText: 'engine.ts' })
      await expect(childRow).toHaveCount(1)
      await childRow.locator('.review-file-select').click()
      const childDiff = page.getByLabel('Diff for engine.ts', { exact: true })
      await expect(childDiff).toContainText('capacity = 2')
      await expect(childDiff).toContainText('capacity = 3')
      fs.writeFileSync(path.join(child, 'engine.ts'), 'export const capacity = 4\n')
      await page.reload()
      await childRow.locator('.review-file-select').click()
      await expect(childDiff).toContainText('capacity = 3')
      await expect(childDiff).not.toContainText('capacity = 4')
      await page.screenshot({ path: testInfo.outputPath(`submodule-capture-${appearance}.png`), animations: 'disabled' })
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`preserves captured Unstaged identity and readable paths in ${appearance}`, async ({ page, context }, testInfo) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-paths-'))
    const directory = 'modules/distributed-worker/distributed-worker-scheduler/src/main/java/org/example/workspace/scheduler/metadata'
    const filePath = `${directory}/LocalWorker.java`
    const previousPath = `${directory}/PreviousWorker.java`
    const renamedPath = `${directory}/RenamedWorker.java`
    try {
      git(root, 'init', '-b', 'main')
      git(root, 'config', 'user.email', 'review@example.com')
      git(root, 'config', 'user.name', 'Review Example')
      git(root, 'config', 'core.hooksPath', '/dev/null')
      fs.mkdirSync(path.join(root, directory), { recursive: true })
      fs.writeFileSync(path.join(root, filePath), 'class LocalWorker {\n\tint slots = 1;  \n}\n')
      fs.writeFileSync(path.join(root, previousPath), 'class PreviousWorker {\n  int tasks = 3;\n}\n')
      fs.writeFileSync(path.join(root, 'staged.txt'), 'before\n')
      git(root, 'add', '.')
      git(root, 'commit', '-m', 'Base workers')
      fs.writeFileSync(path.join(root, 'staged.txt'), 'staged only\n')
      git(root, 'add', 'staged.txt')
      const index = git(root, 'write-tree')
      fs.writeFileSync(path.join(root, filePath), 'class LocalWorker {\n\tint slots = 2;  \n}\n')
      fs.renameSync(path.join(root, previousPath), path.join(root, renamedPath))
      expect((await page.request.post('/farming/api/settings', { data: { appearance } })).ok()).toBeTruthy()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`/farming/review?root=${encodeURIComponent(root)}&base=${index}&head=now&comparison=unstaged`)
      const review = page.getByTestId('review-page')
      const source = review.locator('.review-source-trigger')
      const row = review.locator(`[data-file-path="${filePath}"]`)
      await expect(source).toHaveText('Unstaged')
      await expect(review.getByText('Revision 1', { exact: true })).toBeVisible()
      await expect(review.locator('[data-file-path="staged.txt"]')).toHaveCount(0)
      await expect(row.locator('.review-file-name')).toHaveAttribute('title', filePath)
      await expect(review.locator(`[data-file-path="${renamedPath}"] .review-file-previous-path`)).toHaveAttribute('title', `Previous path: ${previousPath}`)
      expect(new URL(page.url()).searchParams.get('comparison')).toBe('unstaged')
      await source.click()
      await expect(review.getByRole('menuitemradio', { name: 'Captured · Unstaged', exact: true })).toHaveAttribute('aria-checked', 'true')
      await expect(review.getByRole('menuitemradio', { name: 'Unstaged', exact: true })).toHaveAttribute('aria-checked', 'false')
      await page.keyboard.press('Escape')
      const copy = row.getByRole('button', { name: `Copy path ${filePath}`, exact: true })
      for (const width of [390, 800, 980, 1600]) {
        await page.setViewportSize({ width, height: 844 })
        await row.hover()
        const directoryLabel = row.locator('.review-path-directory')
        const clipped = await directoryLabel.evaluate(el => el.clientWidth < el.scrollWidth)
        expect(clipped).toBe(width !== 1600)
        const tail = row.locator('.review-path-tail')
        expect(await tail.evaluate(el => el.clientWidth >= el.scrollWidth)).toBe(true)
        const nameBox = await tail.boundingBox()
        const copyBox = await copy.boundingBox()
        if (!nameBox || !copyBox) throw new Error('Expected filename and copy button')
        expect(copyBox.x - (nameBox.x + nameBox.width)).toBeCloseTo(4, 0)
        expect(copyBox.y + copyBox.height / 2).toBeCloseTo(nameBox.y + nameBox.height / 2, 0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
        const headerText = review.locator([
          '.review-source-trigger strong', '.review-patch-info .code-select-value', '.review-total-stats',
          '.review-files-actions > button:first-child', '.review-comparison-endpoints .code-select-label',
          '.review-comparison-endpoints .code-select-value', '.review-commit-message summary',
          '.review-progress > span', '.review-navigation > button', '.review-file-list-header .review-file-col-path',
        ].join(', '))
        const sizes = await headerText.evaluateAll(elements => [...new Set(elements
          .filter(el => el.getClientRects().length > 0)
          .map(el => getComputedStyle(el).fontSize))])
        expect(sizes).toEqual([await source.evaluate(el => getComputedStyle(el).getPropertyValue('--code-menu-font-size').trim())])
        const totals = await review.locator('.review-files-totals').boundingBox()
        if (!totals) throw new Error('Expected the file list totals below the header')
        await page.screenshot({
          path: testInfo.outputPath(`review-paths-${appearance}-${width}.png`),
          clip: { x: 0, y: 0, width, height: Math.ceil(totals.y + totals.height) },
          animations: 'disabled',
        })
        if (width === 390) {
          await copy.click()
          expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(filePath)
          await expect(row).not.toHaveClass(/expanded/)
          await review.getByRole('button', { name: `Copy path ${previousPath}`, exact: true }).click()
          expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(previousPath)
        }
      }
      // Drag the actual visible filename, then copy without opening the diff.
      const name = row.locator('.review-path-basename')
      const box = await name.boundingBox()
      if (!box) throw new Error('filename missing')
      await page.mouse.move(box.x + 1, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 12 })
      await page.mouse.up()
      await expect(row).not.toHaveClass(/expanded/)
      const selectedName = await page.evaluate(() => window.getSelection()?.toString())
      expect(selectedName).toContain('LocalWorker.java')
      await page.keyboard.press('ControlOrMeta+c')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(selectedName)
      // The abbreviated directory remains real text, available for full-path selection.
      await row.locator('.review-file-name').evaluate(element => {
        const range = document.createRange()
        range.selectNodeContents(element)
        window.getSelection()?.removeAllRanges()
        window.getSelection()?.addRange(range)
      })
      await page.keyboard.press('ControlOrMeta+c')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(filePath)
      await page.reload()
      await expect(source).toHaveText('Unstaged')
      await expect(review.getByText('Revision 1', { exact: true })).toBeVisible()
      const firstCapturedHead = new URL(page.url()).searchParams.get('head')!
      fs.writeFileSync(path.join(root, filePath), 'class LocalWorker {\n\tint slots = 4;  \n}\n')
      await review.getByRole('button', { name: 'Refresh', exact: true }).click()
      await expect(review.getByText('Revision 2', { exact: true })).toBeVisible()
      await expect(source).toHaveText('Unstaged')
      expect(new URL(page.url()).searchParams.get('comparison')).toBe('unstaged')
      await page.reload()
      await expect(source).toHaveText('Unstaged')
      await expect(review.getByText('Revision 2', { exact: true })).toBeVisible()
      await selectCodeOption(review.getByRole('combobox', { name: 'Comparison view' }), 'final')
      await expect(row).toBeVisible()
      await selectCodeOption(review.getByRole('combobox', { name: 'Revision', exact: true }), firstCapturedHead)
      await row.locator('.review-file-select').click()
      await expect(review.getByLabel(`Diff for ${filePath}`)).toContainText('slots = 2')
      await expect(review.getByLabel(`Diff for ${filePath}`)).not.toContainText('slots = 4')
    } finally {
      await page.goto('about:blank')
      fs.rmSync(root, { force: true, recursive: true })
    }
  })

  test(`selects and copies original diff text without opening comments in ${appearance}`, async ({ page, context }, testInfo) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    expect((await page.request.post('/farming/api/settings', { data: { appearance } })).ok()).toBeTruthy()
    await page.goto('/farming/review?fixture=1')
    const diff = page.getByLabel('Diff for clis/diagnose.py')
    const code = diff.locator('.review-diff-code')
    for (const side of ['left', 'right']) {
      const cell = diff.locator(`code[data-review-line="130"][data-review-side="${side}"]`)
      const box = await cell.boundingBox()
      if (!box) throw new Error('code cell missing')
      await page.mouse.move(box.x + 9, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + Math.min(210, box.width - 10), box.y + box.height / 2, { steps: 15 })
      await page.mouse.up()
      await expect(diff.locator('.review-comment-editor')).toHaveCount(0)
      expect(await page.evaluate(() => window.getSelection()?.isCollapsed)).toBe(false)
      await expect(diff.getByRole('button', { name: 'Comment on selection' })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+c')
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      expect(copied.length).toBeGreaterThan(5)
      expect(await cell.getAttribute('data-review-text')).toContain(copied)
      await diff.screenshot({ path: testInfo.outputPath(`review-selection-${appearance}-${side}.png`), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await expect(diff.getByRole('button', { name: 'Comment on selection' })).toHaveCount(0)
    }
    // Native double-click selects a word instead of focusing a comment editor.
    await diff.locator('code[data-review-line="130"][data-review-side="right"]').dblclick({ position: { x: 85, y: 8 } })
    await expect(diff.locator('.review-comment-editor')).toHaveCount(0)
    expect(await page.evaluate(() => window.getSelection()?.toString().trim().length)).toBeGreaterThan(0)
    for (const mode of ['split', 'unified']) {
      if (mode === 'unified') await page.getByRole('button', { name: 'Unified diff', exact: true }).click()
      const cells = diff.locator('code[data-review-side="right"][data-review-line]')
      const expected = await cells.evaluateAll(elements => elements.map(element => (element as HTMLElement).dataset.reviewText).join('\n'))
      await code.focus()
      await cells.first().evaluate((first, last) => {
        if (!(last instanceof HTMLElement)) throw new Error('last cell missing')
        const range = document.createRange()
        range.setStart(first, 0)
        range.setEnd(last, last.childNodes.length)
        window.getSelection()?.removeAllRanges()
        window.getSelection()?.addRange(range)
      }, await cells.last().elementHandle())
      await page.keyboard.press('ControlOrMeta+c')
      const copied = await page.evaluate(() => navigator.clipboard.readText())
      if (mode === 'split') expect(copied).toBe(expected)
      else {
        expect(copied).toContain('normalize_changes')
        expect(copied).toContain('create_review_entries')
      }
      expect(copied).not.toContain('⇥')
      expect(copied).not.toContain('·')
      await expect(diff.locator('.review-comment-editor')).toHaveCount(0)
    }
  })
}


for (const appearance of ['light', 'dark', 'paper']) {
  test(`protects and recovers review drafts with manual Reviewed in ${appearance}`, async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('farming.review.diff-preferences', JSON.stringify({ autoMarkReviewed: false })))
    await page.request.post('/farming/api/settings', { data: { appearance } })
    let failSave = true
    let savedCommentId = ''
    const draftText = `Keep this ${appearance} draft across navigation and failure`
    try {
    await page.route('**/api/reviews/**/comments', async route => {
      if (route.request().method() === 'POST' && failSave) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'temporary save failure' }) })
      } else {
        if (route.request().method() === 'POST') savedCommentId = route.request().postDataJSON().id
        await route.continue()
      }
    })
    await page.goto('/farming/review?fixture=1')
    const row = page.locator('[data-file-path="clis/dataflow.py"]')
    await row.locator('.review-file-select').click()
    await row.locator('button.review-line-number[data-review-side="right"]').nth(0).click()
    const editor = row.locator('.review-comment-editor textarea')
    await editor.fill(draftText)
    await row.locator('button.review-line-number[data-review-side="right"]').nth(1).click()
    await expect(editor).toHaveValue(draftText)
    await page.reload()
    await expect(editor).toHaveValue(draftText)
    await row.getByRole('button', { name: 'SAVE COMMENT' }).click()
    await expect(editor).toBeEnabled()
    await expect(editor).toHaveValue(draftText)
    await expect(page.getByText(/Could not save comment:/)).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`review-recovery-${appearance}.png`), fullPage: true })
    failSave = false
    await row.getByRole('button', { name: 'SAVE COMMENT' }).click()
    await expect(row.locator('.review-comment-editor')).toHaveCount(0)
    await expect(row.locator('.review-comment-thread').filter({ hasText: draftText })).toHaveCount(1)
    await expect(row.locator('.review-file-metadata')).toContainText('unresolved')
    await page.getByRole('button', { name: 'Next file', exact: true }).click()
    await expect(page.locator('[data-file-path="clis/diagnose.py"]')).toHaveClass(/expanded/)
    } finally {
      if (savedCommentId) expect((await page.request.delete(`/farming/api/reviews/review-fixture-553987/patchsets/Patchset%2020/comments/${savedCommentId}`)).ok()).toBeTruthy()
    }
  })
}


test('shows unavailable review state and recovers it with an explicit reload', async ({ page }) => {
  let unavailable = true
  await page.route('**/api/reviews/**', async route => {
    if (unavailable && route.request().method() === 'GET') await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'state unavailable' }) })
    else await route.continue()
  })
  await page.goto('/farming/review?fixture=1')
  await expect(page.getByText(/Comments unavailable/)).toBeVisible()
  unavailable = false
  await page.getByRole('button', { name: 'RELOAD REVIEW STATE' }).click()
  await expect(page.locator('.review-progress > span')).toContainText('unresolved')
  await expect(page.getByText(/Could not load/)).toHaveCount(0)
})


test('does not reconcile an in-flight comment save with an older read', async ({ page }) => {
  let releaseRead!: () => void
  let releaseSave!: () => void
  const readGate = new Promise<void>(resolve => { releaseRead = resolve })
  const saveGate = new Promise<void>(resolve => { releaseSave = resolve })
  await page.route('**/api/reviews/**/comments', async route => {
    if (route.request().method() === 'POST') {
      await saveGate
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(route.request().postDataJSON()) })
    } else {
      await readGate
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
    }
  })
  try {
    await page.goto('/farming/review?fixture=1')
    const diff = page.getByLabel('Diff for clis/diagnose.py')
    await diff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
    await page.getByLabel('Review comment').fill('Concurrent save keeps its own state')
    await page.getByRole('button', { name: 'SAVE COMMENT' }).click()
    releaseRead()
    await expect(page.locator('.review-progress > span')).toContainText('unresolved')
    await expect(page.getByLabel('Review comment')).toBeDisabled()
    releaseSave()
    await expect(page.getByLabel('Review comment')).toHaveCount(0)
    await expect(diff.locator('.review-comment-thread')).toContainText('Concurrent save keeps its own state')
  } finally { releaseRead(); releaseSave() }
})

test('reconciles uncertain comment saves before retrying the same identity', async ({ page }) => {
  const ids: string[] = []
  let reconcileFails = false
  await page.route('**/api/reviews/**/comments', async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      ids.push(body.id)
      if (ids.length === 1) { reconcileFails = true; await route.abort('failed') }
      else await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
    } else if (reconcileFails) await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
    else await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ comments: [] }) })
  })
  await page.goto('/farming/review?fixture=1')
  const diff = page.getByLabel('Diff for clis/diagnose.py')
  await diff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  await page.getByLabel('Review comment').fill('Retain the uncertain save')
  await page.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(page.getByText(/Comment save outcome is unknown/)).toBeVisible()
  await expect(page.getByLabel('Review comment')).toBeDisabled()
  reconcileFails = false
  await page.getByRole('button', { name: 'RELOAD REVIEW STATE' }).click()
  await expect(page.getByLabel('Review comment')).toBeEnabled()
  await expect(page.getByLabel('Review comment')).toHaveValue('Retain the uncertain save')
  await page.getByRole('button', { name: 'SAVE COMMENT' }).click()
  await expect(page.getByLabel('Review comment')).toHaveCount(0)
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBe(ids[1])
})


test('keeps commit comparisons usable during conflicts and recovers a stale source read once', async ({ page }, testInfo) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-conflict-'))
  try {
    git(root, 'init', '-b', 'main')
    git(root, 'config', 'user.name', 'Review Fixture')
    git(root, 'config', 'user.email', 'review@example.test')
    git(root, 'config', 'core.hooksPath', '/dev/null')
    fs.writeFileSync(path.join(root, 'file.txt'), 'base\n')
    git(root, 'add', '.'); git(root, 'commit', '-m', 'Base')
    git(root, 'checkout', '-b', 'other')
    fs.writeFileSync(path.join(root, 'file.txt'), 'other\n'); git(root, 'commit', '-am', 'Other')
    git(root, 'checkout', 'main')
    fs.writeFileSync(path.join(root, 'file.txt'), 'main\n'); git(root, 'commit', '-am', 'Main')
    expect(() => git(root, 'merge', 'other')).toThrow()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.request.post('/farming/api/settings', { data: { appearance } })
      let requests = 0
      await page.route('**/api/reviews/comparison-sources?**', async route => {
        requests++
        if (requests === 1) await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Repository changed while loading comparisons', details: { reason: 'snapshot-stale' } }) })
        else await route.continue()
      })
      await page.goto(`/farming/review?${new URLSearchParams({ root, base: 'HEAD~1', head: 'HEAD' })}`)
      await expect(page.locator('[data-file-path="file.txt"]')).toBeVisible()
      await page.locator('.review-source-trigger').click()
      await expect(page.getByRole('menu', { name: 'Compare changes from' }).getByRole('status')).toContainText('conflict')
      expect(requests).toBe(2)
      expect(await page.getByRole('menu', { name: 'Compare changes from' }).getByRole('status').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
      await expect(page.getByRole('menuitemradio', { name: 'Staged', exact: true })).toBeDisabled()
      await expect(page.getByRole('menuitemradio', { name: 'Unstaged', exact: true })).toBeDisabled()
      await page.screenshot({ path: testInfo.outputPath(`conflicted-sources-${appearance}.png`), animations: 'disabled' })
      await page.locator('details.review-source-submenu').filter({ hasText: 'Commit' }).locator('summary').click()
      await page.getByRole('menuitemradio', { name: `${git(root, 'rev-parse', '--short', 'HEAD')} Main`, exact: true }).click()
      await expect(page.locator('.review-source-trigger')).toContainText('Commit')
      await page.unroute('**/api/reviews/comparison-sources?**')
    }
  } finally { await page.goto('about:blank'); fs.rmSync(root, { recursive: true, force: true }) }
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`resumes real Review progress and preserves outdated resolution in ${appearance}`, async ({ page }, testInfo) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'farming-review-resume-')))
    const filePath = 'src/TypeChecker.java'
    const originalUrl = `/farming/review?root=${encodeURIComponent(root)}&scope=tracked`
    const largeSource = Array.from({ length: 35000 }, (_, i) => `// Ordinary unchanged source line ${i} for review context`).join('\n')
    try {
      git(root, 'init', '-b', 'main')
      git(root, 'config', 'user.name', 'Review Example')
      git(root, 'config', 'user.email', 'review@example.com')
      git(root, 'config', 'core.hooksPath', '/dev/null')
      fs.mkdirSync(path.join(root, 'src'))
      fs.writeFileSync(path.join(root, filePath), `${largeSource}\n`)
      for (let i = 0; i < 22; i++) fs.writeFileSync(path.join(root, `src/file-${i}.java`), 'class Example {}\n')
      git(root, 'add', '.'); git(root, 'commit', '-m', 'Initial implementation')
      fs.appendFileSync(path.join(root, filePath), '// First candidate\n')
      for (let i = 0; i < 22; i++) fs.appendFileSync(path.join(root, `src/file-${i}.java`), '// Reviewed change\n')
      await page.request.post('/farming/api/settings', { data: { appearance } })
      await page.goto(originalUrl)
      await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
      await expect(page.locator('.review-file-change')).toHaveCount(23)
      const firstUrl = new URL(page.url()), reviewId = firstUrl.searchParams.get('reviewId')!, firstHead = firstUrl.searchParams.get('head')!
      const row = page.locator(`[data-file-path="${filePath}"]`)
      await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
      await expect(row.getByText('// First candidate', { exact: true })).toBeVisible()
      await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
      await row.locator('button.review-line-number[data-review-side="right"]').last().click()
      await row.getByLabel('Review comment').fill('Please check this implementation.')
      await row.getByRole('button', { name: 'SAVE COMMENT', exact: true }).click()
      await expect(row.locator('.review-comment-thread')).toContainText('Please check this implementation.')
      const peer = page.locator('[data-file-path="src/file-0.java"]')
      await peer.getByRole('button', { name: 'Expand file diff', exact: true }).click()
      await expect(peer.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
      await page.goto(originalUrl)
      await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
      expect(new URL(page.url()).searchParams.get('reviewId')).toBe(reviewId)
      expect(new URL(page.url()).searchParams.get('head')).toBe(firstHead)
      fs.writeFileSync(path.join(root, filePath), `${largeSource}\n// Second candidate\n`)
      await page.goto(originalUrl)
      await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).not.toBeChecked()
      await expect(peer.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
      expect(new URL(page.url()).searchParams.get('reviewId')).toBe(reviewId)
      expect(new URL(page.url()).searchParams.get('head')).not.toBe(firstHead)
      await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
      const outdated = row.locator('.review-outdated-comments .review-comment-thread')
      await expect(outdated).toContainText('Outdated')
      await expect(row.locator('.review-line-attachment .review-comment-thread')).toHaveCount(0)
      await outdated.getByRole('button', { name: 'RESOLVE', exact: true }).click()
      await expect(outdated).toHaveClass(/resolved/)
      await expect(outdated).toHaveClass(/outdated/)
      await page.reload()
      await row.getByRole('button', { name: 'Expand file diff', exact: true }).click()
      await expect(outdated.getByRole('button', { name: 'REOPEN', exact: true })).toBeVisible()
      await outdated.getByRole('button', { name: 'REOPEN', exact: true }).click()
      await expect(outdated).toHaveClass(/open/)
      await expect(outdated).toContainText('Outdated')
      await expect(page.locator('.review-navigation')).toContainText('1 unresolved')
      await expect(row.locator('.review-line-attachment .review-comment-thread')).toHaveCount(0)
      const currentHead = new URL(page.url()).searchParams.get('head')!
      const response = await page.request.get(`/farming/api/reviews/${reviewId}/patchsets/${currentHead}/comments`)
      const saved = (await response.json()).comments[0]
      expect(saved).toMatchObject({ status: 'open', outdated: true, sourcePatchset: firstHead })
      await expect(row.getByText('// Second candidate', { exact: true })).toBeVisible()
      await expect(row.getByRole('switch', { name: 'Reviewed', exact: true })).toBeChecked()
      await expect(row).not.toContainText('Loading diff...')
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: testInfo.outputPath(`review-resume-outdated-${appearance}.png`), fullPage: true })
    } finally {
      await page.goto('about:blank')
      await page.request.post('/farming/api/settings', { data: { appearance: 'light' } })
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
}

test('matches Gerrit selection tooltip placement, legacy preference migration, copy action, shortcuts, and split column comments', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('seed-legacy-prefs')) return
    window.sessionStorage.setItem('seed-legacy-prefs', '1')
    window.localStorage.setItem('farming.review.diff-preferences', JSON.stringify({
      autoMarkReviewed: false,
      context: 10,
      fitToScreen: true,
      fontSize: 12,
      ignoreWhitespace: 'NONE',
      intralineDifference: true,
      lineLength: 120,
      showTabs: true,
      showTrailingWhitespace: true,
      syntaxHighlighting: true,
      tabSize: 8,
    }))
  })

  await page.goto('/farming/review?fixture=1')
  const review = page.getByTestId('review-page')

  // Legacy 11-key autoMarkReviewed: false dump is migrated back to auto-mark on load.
  const fetchRow = review.locator('[data-file-path="clis/fetch_logview.py"]')
  await fetchRow.locator('.review-file-select').click()
  await expect(fetchRow.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await fetchRow.locator('.review-file-select').click()

  // Inline copy-path button sits immediately after the filename and copies path without expanding the row.
  const copyBtn = fetchRow.getByRole('button', { name: 'Copy path clis/fetch_logview.py' })
  await fetchRow.hover()
  const fetchNameBox = await fetchRow.locator('.review-file-name').boundingBox()
  const copyBtnBox = await copyBtn.boundingBox()
  if (!fetchNameBox || !copyBtnBox) throw new Error('Expected file path and inline copy button boxes')
  expect(copyBtnBox.x - (fetchNameBox.x + fetchNameBox.width)).toBeLessThanOrEqual(16)
  await copyBtn.click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('clis/fetch_logview.py')
  await expect(fetchRow).not.toHaveClass(/expanded/)

  // Dragging across the full path (even overshooting past the filename) selects and copies only the path without expanding.
  const parseRow = review.locator('[data-file-path="clis/parse_logview.py"]')
  const parseNameBox = await parseRow.locator('.review-file-name').boundingBox()
  if (!parseNameBox) throw new Error('Expected parse_logview.py path box')
  await page.mouse.move(parseNameBox.x + 1, parseNameBox.y + parseNameBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(parseNameBox.x + parseNameBox.width + 30, parseNameBox.y + parseNameBox.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(parseRow).not.toHaveClass(/expanded/)
  await page.keyboard.press('ControlOrMeta+c')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('clis/parse_logview.py')
  await page.evaluate(() => window.getSelection()?.removeAllRanges())

  // Explicit manual SAVE persists manualReview: true across reloads.
  await review.getByRole('button', { name: 'Diff preferences' }).click()
  await page.getByLabel('Automatically mark opened files reviewed').uncheck()
  await page.getByRole('button', { name: 'SAVE' }).click()
  expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('farming.review.diff-preferences') || '{}').manualReview)).toBe(true)

  await page.reload()
  const queryRow = review.locator('[data-file-path="clis/query_sls.py"]')
  await queryRow.locator('.review-file-select').click()
  await expect(queryRow.getByRole('switch')).toHaveAttribute('aria-checked', 'false')

  // Keyboard shortcuts: r toggles Reviewed, o collapses expanded selected row.
  await page.keyboard.press('r')
  await expect(queryRow.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('o')
  await expect(queryRow).not.toHaveClass(/expanded/)

  // Split-view comment stays contained inside its half column, and selection tooltip centers above/below selection.
  const diagnoseRow = review.locator('[data-file-path="clis/diagnose.py"]')
  const diagnoseDiff = review.getByLabel('Diff for clis/diagnose.py')
  await expect(diagnoseDiff.locator('.review-diff-columns')).toHaveCount(0)
  await expect(diagnoseDiff.getByText('@@')).toHaveCount(0)

  const rowWithComment = diagnoseDiff.locator('.review-diff-row:has(code[data-review-line="130"][data-review-side="right"])')
  await diagnoseDiff.getByRole('button', { name: 'Comment on patchset line 130', exact: true }).click()
  const rowBox = await rowWithComment.boundingBox()
  const attachmentBox = await rowWithComment.locator('.review-diff-cell.right .review-line-attachment').boundingBox()
  if (!rowBox || !attachmentBox) throw new Error('Expected split attachment inside right cell')
  expect(attachmentBox.x).toBeGreaterThanOrEqual(rowBox.x + rowBox.width * 0.45)
  expect(attachmentBox.width).toBeLessThanOrEqual(rowBox.width * 0.55)
  await diagnoseDiff.getByLabel('Review comment').fill('Submit with shortcut')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(diagnoseDiff.getByText('Submit with shortcut', { exact: true })).toBeVisible()

  // Select text on line 130 (away from top edge) -> tooltip renders centered above selection.
  const line130Code = diagnoseDiff.locator('code[data-review-line="130"][data-review-side="right"]')
  const line130Box = await line130Code.boundingBox()
  if (!line130Box) throw new Error('Line 130 code cell missing')
  await line130Code.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const node = walker.nextNode()
    if (!node) throw new Error('Text node missing')
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, Math.min(8, node.textContent?.length ?? 0))
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  const tooltip = diagnoseDiff.getByRole('button', { name: 'Comment on selection' })
  await expect(tooltip).toHaveText('Press c to comment')
  await expect(tooltip).toHaveAttribute('data-placement', 'above')
  const tooltipBox = await tooltip.boundingBox()
  if (!tooltipBox) throw new Error('Selection tooltip box missing')
  expect(tooltipBox.y + tooltipBox.height).toBeLessThanOrEqual(line130Box.y)
  expect(tooltipBox.x).toBeLessThan(line130Box.x + line130Box.width * 0.5)

  // Selecting line 1 flips placement below so the tooltip does not collide with sticky header.
  await diagnoseDiff.getByRole('button', { name: /Show all \d+ common lines/ }).first().click()
  const firstCode = diagnoseDiff.locator('code[data-review-line="1"][data-review-side="right"]')
  await expect(firstCode).toBeVisible()
  await firstCode.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const node = walker.nextNode()
    if (!node) throw new Error('Line 1 text node missing')
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, Math.min(6, node.textContent?.length ?? 0))
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
  await expect(tooltip).toHaveAttribute('data-placement', 'below')
})
