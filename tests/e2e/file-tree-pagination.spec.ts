import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, interceptWorkspaceRequests, openFarming, test } from './fixtures'

async function mount(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/projects/mount', { data: { workspace } })
  expect(response.ok()).toBeTruthy()
}

async function firstPage(page: Page, root: string) {
  fs.mkdirSync(root)
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(root, `file-${i + 1000}.txt`), String(i))
  await mount(page, root)
  await openFarming(page)
  const sidebar = page.getByTestId('code-sidebar')
  if (await sidebar.evaluate(element => element.classList.contains('collapsed'))) await page.getByTestId('code-mobile-menu').click()
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(root) })
  const files = project.getByTestId('code-files-section')
  const title = files.locator('.code-files-title').first()
  if (await title.getAttribute('aria-expanded') !== 'true') await title.click()
  const tree = files.locator('.code-file-tree-viewport')
  await expect(tree).toHaveAttribute('data-visible-row-count', '257')
  await expect(files.locator('[data-file-path="file-1000.txt"]')).toBeVisible()
  return { files, tree }
}

function scroll(files: Locator, end: boolean) {
  return files.evaluate((section, bottom) => {
    const scroller = section.closest<HTMLElement>('.code-project-list')!
    scroller.scrollTop = bottom ? scroller.scrollHeight : 0
  }, end)
}

test('directory pagination rebuilds the visible prefix after a Project mount without mixing snapshots @native-file-scroll', async ({ page, workspaceRoot }, testInfo) => {
  const root = path.join(workspaceRoot, 'paged-files')
  const { files, tree } = await firstPage(page, root)
  fs.renameSync(path.join(root, 'file-1000.txt'), path.join(root, 'added.txt'))
  const other = path.join(workspaceRoot, 'other-work')
  fs.mkdirSync(other)
  await mount(page, other)
  await scroll(files, true)
  await expect(tree).toHaveAttribute('data-visible-row-count', '513')
  await scroll(files, false)
  await expect(files.locator('[data-file-path="added.txt"]')).toBeVisible()
  await expect(files.locator('[data-file-path="file-1000.txt"]')).toHaveCount(0)
  await scroll(files, true)
  await expect(tree).toHaveAttribute('data-visible-row-count', '600')
  await scroll(files, true)
  await expect(files.locator('[data-file-path="file-1599.txt"]')).toBeVisible()
  await expect(files.getByTestId('code-file-next-page')).toHaveCount(0)
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.body.dataset.appearance = value
      document.documentElement.dataset.appearance = value
    }, appearance)
    await page.screenshot({ path: testInfo.outputPath(`${appearance}-recovered-tree.png`), animations: 'disabled' })
  }
})

test('directory pagination stops after one failed rebuild and preserves a manual retry @native-file-scroll', async ({ page, workspaceRoot }) => {
  let firstPages = 0
  let continuations = 0
  let expired = true
  await interceptWorkspaceRequests(page, request => {
    if (request.operation !== 'tree' || request.release) return
    if (!request.cursor) { firstPages++; return }
    continuations++
    if (expired) return { response: { ok: false, error: {
      code: 'CONFLICT', status: 409, message: 'Directory listing expired', details: { reason: 'snapshot-stale' },
    } } }
  })
  const { files, tree } = await firstPage(page, path.join(workspaceRoot, 'retry-tree'))
  const initialReads = firstPages
  await scroll(files, true)
  const nextPage = files.getByTestId('code-file-next-page')
  await expect(nextPage).toHaveText('Retry')
  await expect(tree).toHaveAttribute('data-visible-row-count', '257')
  expect(firstPages).toBe(initialReads + 1)
  expect(continuations).toBe(2)
  expired = false
  await nextPage.click()
  await expect(tree).toHaveAttribute('data-visible-row-count', '513')
  await scroll(files, true)
  await expect(tree).toHaveAttribute('data-visible-row-count', '600')
})
