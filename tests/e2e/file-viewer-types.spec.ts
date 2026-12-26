import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import {
  expect,
  openFarming,
  PLAYWRIGHT_WORKSPACE_ROOT,
  test,
} from './fixtures'

test('plays and seeks workspace video and releases it on tab change', async ({ page, workspaceRoot }, info) => {
  // Two seconds of silent solid-color VP8, independent of OS codecs and local tools.
  const sample = Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIsEU2bdLpNu4tTq4QVSalmU6yBoU27i1Or'
    + 'hBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggIW7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrX'
    + 'sYMPQkBNgIRMYXZmV0GETGF2ZkSJiECfQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCG'
    + 'hVZfVlA4g4EBI+ODhB3NZQDgkLCBoLqBWpqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSH'
    + 'i0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMi4wMDAwMDAwMDAAH0O2dUCo54EAo9WBAACA8AUAnQEqoABa'
    + 'AABHCIWFiIWEiAICAnWqA/gCBpoWpOevRl4jnr0ZeI569GXiOevRl4jnr0ZeI5QA/vtol/89M15g/yc//bkf7cj/bkf/tsIA'
    + 'o5iBAfQAEQIABRCsABgAGFgv9AAIgIEAAACjmIED6AARAgAFEKwAGAAYWC/0AAiAgQAAAKOYgQXcABECAAUQrAAYABhYL/QA'
    + 'CICBAAAAHFO7a5G7j7OBALeK94EB8YIBaPCBAw==', 'base64',
  )
  const source = process.env.FARMING_TEST_VIDEO_PATH
  const movie = source ? path.basename(source) : '访花 01.webm'
  if (source) fs.copyFileSync(source, path.join(workspaceRoot, movie))
  else fs.writeFileSync(path.join(workspaceRoot, movie), sample)
  fs.writeFileSync(path.join(workspaceRoot, 'broken.mp4'), 'invalid movie')
  const mount = await page.request.post('/farming/api/projects/mount', { data: { workspace: workspaceRoot } })
  expect(mount.ok()).toBe(true)
  await openFarming(page)
  const files = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) }).getByTestId('code-files-section')
  const toggle = files.locator('.code-files-title').first()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  const response = page.waitForResponse(r => r.request().resourceType() === 'media'
    && new URL(r.url()).searchParams.get('path') === movie)
  await files.locator(`[data-file-path="${movie}"]`).dblclick()
  expect((await response).status()).toBe(206)
  const player = page.getByTestId('code-file-video-preview')
  await expect(player).toHaveJSProperty('controls', true)
  await expect(player).toHaveJSProperty('paused', true)
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2)
  await expect(player).toBeInViewport({ ratio: 1 })
  const media = await player.evaluateHandle((v: HTMLVideoElement) => v)
  await media.evaluate(async video => {
    video.muted = true
    video.currentTime = video.duration / 2
    await video.play()
  })
  await expect.poll(() => media.evaluate(video => video.currentTime / video.duration)).toBeGreaterThan(.5)
  if (source) {
    await media.evaluate(video => video.pause())
    for (const [appearance, width] of [['paper', 1440], ['dark', 960], ['light', 390]] as const) {
      await page.setViewportSize({ width, height: 820 })
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await expect(player).toBeInViewport({ ratio: 1 })
      await player.hover()
      await page.getByTestId('code-file-editor').screenshot({ path: info.outputPath('video-' + appearance + '.png'), animations: 'disabled' })
    }
    await page.setViewportSize({ width: 1440, height: 820 })
    await media.evaluate(video => video.play())
  }
  await files.locator('[data-file-path="broken.mp4"]').dblclick()
  await expect(page.getByTestId('code-file-preview-panel').getByRole('alert')).toBeVisible()
  const retry = page.waitForResponse(r => r.request().resourceType() === 'media'
    && new URL(r.url()).searchParams.get('path') === 'broken.mp4')
  await page.getByTestId('code-file-preview-panel').getByRole('button', { name: 'Retry' }).click()
  await retry
  await expect(page.getByTestId('code-file-preview-panel').getByRole('alert')).toBeVisible()
  await expect.poll(() => media.evaluate(video => video.paused && !video.hasAttribute('src'))).toBe(true)
  await media.dispose()
})

test('opens image, PDF, spreadsheet, and binary files through their bounded viewers', async ({ page }, testInfo) => {
  const workspaceRoot = path.join(PLAYWRIGHT_WORKSPACE_ROOT, 'file-viewer-types')
  fs.rmSync(workspaceRoot, { recursive: true, force: true })
  fs.mkdirSync(workspaceRoot, { recursive: true })
  fs.writeFileSync(path.join(workspaceRoot, 'preview.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgF/2l2fLwAAAABJRU5ErkJggg==',
    'base64',
  ))
  fs.writeFileSync(path.join(workspaceRoot, 'preview.pdf'), Buffer.from(
    '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n',
  ))
  fs.writeFileSync(path.join(workspaceRoot, 'binary.bin'), Buffer.from([0, 1, 2, 3, 0]))
  fs.writeFileSync(path.join(workspaceRoot, 'table.csv'), 'id,value\n001,12\n002,34\n')
  const workbook = XLSX.utils.book_new()
  const dataSheet = XLSX.utils.aoa_to_sheet([
    ['id', 'value', 'formula'],
    ...Array.from({ length: 12_000 }, (_, index) => [
      String(index + 1).padStart(5, '0'),
      (index + 1) * 42,
      null,
    ]),
  ])
  dataSheet.C2 = { t: 'n', f: 'B2*2', v: 84 }
  dataSheet['!merges'] = [XLSX.utils.decode_range('A1:B1')]
  XLSX.utils.book_append_sheet(workbook, dataSheet, 'Data')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['status'], ['ready']]), 'Summary')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['check'], ['passed']]), 'Diagnostics')
  XLSX.writeFile(workbook, path.join(workspaceRoot, 'workbook.xlsx'))

  const rawPaths: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/api/files/raw')) rawPaths.push(url.searchParams.get('path') ?? '')
  })

  const mount = await page.request.post('/farming/api/projects/mount', { data: { workspace: workspaceRoot } })
  expect(mount.ok()).toBe(true)
  await openFarming(page)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) })
  await expect(project).toBeVisible({ timeout: 30_000 })
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.locator('.code-files-title').first()
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const activeTab = page.getByTestId('code-file-editor').getByRole('tab', { selected: true })

  const imageResponse = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/api/files/raw') && url.searchParams.get('path') === 'preview.png'
  })
  await files.locator('[data-file-path="preview.png"]').dblclick()
  expect((await imageResponse).headers()['content-type']).toContain('image/png')
  await expect(activeTab).toHaveAttribute('title', 'preview.png')
  await expect(page.getByTestId('code-file-image-preview')).toHaveJSProperty('naturalWidth', 1)

  const pdfResponse = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith('/api/files/raw') && url.searchParams.get('path') === 'preview.pdf'
  })
  await files.locator('[data-file-path="preview.pdf"]').dblclick()
  const loadedPdf = await pdfResponse
  expect(loadedPdf.ok()).toBe(true)
  expect(loadedPdf.headers()['content-type']).toContain('application/pdf')
  await expect(activeTab).toHaveAttribute('title', 'preview.pdf')
  const pdfViewer = page.getByTestId('code-file-pdf-preview')
  await expect(pdfViewer).toBeVisible()
  const pdfSource = await pdfViewer.getAttribute('src')
  if (!pdfSource) throw new Error('PDF viewer source is missing')
  const pdfBytes = await page.request.get(pdfSource)
  expect(pdfBytes.ok()).toBe(true)
  expect(pdfBytes.headers()['content-type']).toContain('application/pdf')
  expect((await pdfBytes.body()).subarray(0, 5).toString('ascii')).toBe('%PDF-')
  await pdfViewer.evaluate(element => {
    element.dataset.retentionProbe = 'same-viewer'
    element.dataset.loadCountAfterProbe = '0'
    element.addEventListener('load', () => {
      element.dataset.loadCountAfterProbe = String(Number(element.dataset.loadCountAfterProbe || '0') + 1)
    })
  })

  await files.locator('[data-file-path="binary.bin"]').dblclick()
  await expect(activeTab).toHaveAttribute('title', 'binary.bin')
  await expect(page.getByTestId('code-file-metadata-preview-icon')).toBeVisible()
  const retainedPdfViewer = page.locator('iframe.code-file-pdf-preview[title*="preview.pdf"]')
  await expect(retainedPdfViewer).toHaveCount(1)
  expect(await retainedPdfViewer.evaluate(element => ({
    connected: element.isConnected,
    hidden: element.parentElement?.classList.contains('hidden'),
    probe: element.dataset.retentionProbe,
  }))).toEqual({ connected: true, hidden: true, probe: 'same-viewer' })

  await page.getByTestId('code-file-editor').locator('.code-file-editor-tab').filter({ hasText: 'preview.pdf' }).click()
  await expect(activeTab).toHaveAttribute('title', 'preview.pdf')
  await expect(page.getByTestId('code-file-pdf-preview')).toHaveAttribute('data-retention-probe', 'same-viewer')
  await expect(page.getByTestId('code-file-pdf-preview')).toHaveAttribute('data-load-count-after-probe', '0')

  await files.locator('[data-file-path="binary.bin"]').dblclick()
  await expect(activeTab).toHaveAttribute('title', 'binary.bin')
  await expect(page.getByTestId('code-file-metadata-preview-icon')).toBeVisible()
  expect(rawPaths).not.toContain('binary.bin')
  await expect(files.getByTestId('code-file-open-error')).toHaveCount(0)

  await files.locator('[data-file-path="workbook.xlsx"]').dblclick()
  await expect(activeTab).toHaveAttribute('title', 'workbook.xlsx')
  const spreadsheet = page.getByTestId('code-spreadsheet-preview')
  await expect(spreadsheet).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('code-spreadsheet-grid').locator('canvas')).toBeVisible()
  const address = spreadsheet.getByRole('textbox', { name: 'Cell address' })
  await address.fill('B2')
  await address.press('Enter')
  await expect(spreadsheet.locator('.code-spreadsheet-inspector strong')).toHaveText('B2')
  await expect(spreadsheet.locator('.code-spreadsheet-inspector span')).toHaveText('42')
  await spreadsheet.getByRole('button', { name: 'Copy selection' }).click()
  await expect(spreadsheet.getByRole('button', { name: 'Copied' })).toBeVisible()
  const find = spreadsheet.getByRole('textbox', { name: 'Find' })
  await find.fill('002')
  await find.press('Enter')
  await expect(spreadsheet.locator('.code-spreadsheet-inspector strong')).toHaveText('A3')
  await page.getByTestId('code-spreadsheet-sheet-select').selectOption({ label: 'Summary' })
  await expect(spreadsheet.locator('.code-spreadsheet-inspector span')).toHaveText('status')

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    await expect(page.getByTestId('code-spreadsheet-grid').locator('canvas')).toBeVisible()
    await find.focus()
    await expect(find).toHaveCSS('outline-style', 'none')
    await expect(find).toHaveCSS('box-shadow', 'none')
    await expect(address).toHaveClass('code-field')
    await spreadsheet.screenshot({ path: testInfo.outputPath(`spreadsheet-${appearance}.png`) })
  }

  await files.locator('[data-file-path="table.csv"]').dblclick()
  await expect(activeTab).toHaveAttribute('title', 'table.csv')
  await expect(page.getByTestId('code-spreadsheet-preview')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('code-spreadsheet-preview').locator('.code-spreadsheet-inspector span')).toHaveText('id')
})

test('Blender preview rotates a local mesh, releases the canvas and recovers from invalid data', async ({ page, workspaceRoot }, info) => {
  // The small test library contains a single Blender 5 icosahedron and a diffuse material.
  const source = process.env.FARMING_TEST_BLEND_PATH
  fs.copyFileSync(source || path.resolve('tests/e2e/fixtures/icosahedron.blend'), path.join(workspaceRoot, '模型.blend'))
  fs.writeFileSync(path.join(workspaceRoot, 'invalid.blend'), 'not a scene')
  const large = path.join(workspaceRoot, 'large.blend')
  fs.writeFileSync(large, 'BLENDER')
  fs.truncateSync(large, 140 * 1024 * 1024)
  const mount = await page.request.post('/farming/api/projects/mount', { data: { workspace: workspaceRoot } })
  expect(mount.ok()).toBe(true)
  await openFarming(page)
  const files = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) }).getByTestId('code-files-section')
  const toggle = files.locator('.code-files-title').first()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  const file = (name: string) => files.locator('[data-file-path="' + name + '.blend"]')
  await file('模型').dblclick()
  const panel = page.getByTestId('code-file-preview-panel')
  const canvas = panel.getByTestId('code-blend-preview')
  const wire = panel.getByRole('button', { name: 'Wireframe' })
  await expect(wire).toBeVisible()
  await expect(canvas).toBeInViewport()
  const original = await canvas.screenshot()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .65, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
  await expect.poll(async () => original.equals(await canvas.screenshot())).toBe(false)
  await wire.click()
  await expect(wire).toHaveAttribute('aria-pressed', 'true')
  await wire.click()
  await panel.getByRole('button', { name: 'Reset view' }).click()
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(theme => { document.body.dataset.appearance = theme }, appearance)
    await panel.screenshot({ path: info.outputPath('blend-' + appearance + '.png'), animations: 'disabled' })
  }
  const previous = await canvas.elementHandle()
  await file('invalid').dblclick()
  await expect(panel.getByRole('alert')).toContainText('No readable geometry')
  expect(await previous!.evaluate(el => el.isConnected)).toBe(false)
  const raw = page.waitForResponse(r => r.url().includes('/files/raw?') && new URL(r.url()).searchParams.get('path') === 'large.blend')
  await file('large').dblclick()
  expect((await raw).headers()['content-length']).toBe(String(1024 * 1024))
  await expect(panel.getByRole('alert')).toContainText('interactive preview limit')
})
