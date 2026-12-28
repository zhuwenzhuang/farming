import fs from 'node:fs'
import path from 'node:path'
import {
  expect,
  openFarming,
  openNewAgentDialog,
  startAgentFromOpenDialog,
  test,
} from './fixtures'

async function openProjectFile(page: Parameters<typeof openFarming>[0], projectName: string, filePath: string) {
  const project = page.getByTestId('code-project-group').filter({ hasText: projectName })
  await expect(project).toBeVisible({ timeout: 30_000 })
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.locator('.code-files-title').first()
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()

  const segments = filePath.split('/')
  for (let index = 0; index < segments.length - 1; index += 1) {
    const directoryPath = segments.slice(0, index + 1).join('/')
    const directory = files.locator(`[data-testid="code-file-row"][data-file-path="${directoryPath}"]`)
    await expect(directory).toBeVisible()
    if (await directory.getAttribute('aria-expanded') !== 'true') await directory.click()
  }

  const file = files.locator(`[data-testid="code-file-row"][data-file-path="${filePath}"]`)
  await expect(file).toBeVisible()
  await file.click()
}

test('renders Markdown files by default and keeps preview, source, and split controls coherent', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  const workspace = path.join(workspaceRoot, 'file-markdown-preview')
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(path.join(workspace, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'docs', 'next document.md'), '# Next document\n')
  fs.writeFileSync(path.join(workspace, 'docs', 'preview image.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>\n')
  fs.writeFileSync(path.join(workspace, 'docs', 'guide.md'), [
    '---',
    'title: Markdown guide',
    'draft: false',
    '---',
    '',
    '# Farming Preview',
    '',
    '| Column | Value |',
    '| --- | --- |',
    '| Preview | ready |',
    '',
    '$E = mc^2$',
    '',
    '    Step Operation',
    '  ------ ------------------------------------------------',
    '       1 $Recluster(boundaries)$',
    '       2 **if** $|\\mathcal{P}| > 0$ **then**',
    '  ------ ------------------------------------------------',
    '',
    '----  ----',
    'left  right',
    'more  cells',
    '----  ----',
    '',
    '$$\\phi(a,b) ≔ \\begin{cases}',
    '0 & a = b\\mspace{6mu}\\text{ or }a > b, \\\\',
    '1 & a \\ne b.',
    '\\end{cases}$$',
    '',
    '$$',
    'a\\mspace{6mu}b',
    '$$',
    '',
    'Inline spacing: $a\\mspace{3mu}b$.',
    '',
    '[Jump to reference](#ref-1)',
    '',
    '[]{#ref-1} [1] Rendered reference',
    '',
    '```mermaid',
    'flowchart LR',
    '  Plan --> Build',
    '```',
    '',
    '[Open next document](next%20document.md)',
    '',
    '![Preview asset](preview%20image.svg)',
    '',
    'Unmatched display fence remains readable:',
    '$$',
    'After unmatched display fence',
    '',
    '<script>window.markdownPreviewUnsafe = true</script>',
    '',
    ...Array.from({ length: 80 }, (_, index) => [
      `## Reading section ${index + 1}`,
      '',
      `Keep the reader anchored at section ${index + 1} after switching files or views.`,
      '',
    ].join('\n')),
  ].join('\n'))

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await openProjectFile(page, 'file-markdown-preview', 'docs/guide.md')

  const editor = page.getByTestId('code-file-editor')
  const preview = editor.getByTestId('code-file-markdown-preview')
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('heading', { name: 'Farming Preview' })).toBeVisible()
  await expect(preview.locator('.code-markdown-frontmatter')).toContainText('Markdown guide')
  await expect(preview.locator('table').nth(1)).toContainText('Preview')
  await expect(preview.locator('table').nth(2)).toContainText('Recluster(boundaries)')
  await expect(preview.locator('table').nth(2).locator('tr')).toHaveCount(3)
  await expect(preview.locator('table').nth(2).locator('th').nth(0)).toHaveCSS('text-align', 'right')
  await expect(preview.locator('table').nth(2).locator('th').nth(1)).toHaveCSS('text-align', 'left')
  await expect(preview.locator('table').nth(3)).toContainText('left')
  await expect(preview.locator('table').nth(3)).toContainText('cells')
  await expect(preview.locator('.katex').first()).toBeVisible()
  await expect(preview.locator('.katex-display')).toHaveCount(2)
  await expect(preview).toContainText('After unmatched display fence')
  await expect(preview).toContainText('Reading section 80')
  await expect(preview.locator('#ref-1.code-markdown-pandoc-anchor')).toHaveCount(1)
  await expect(preview).not.toContainText('[]{#ref-1}')
  await expect(preview.locator('.katex-error, .code-markdown-math-error')).toHaveCount(0)
  await expect(preview.getByText('undefined', { exact: true })).toHaveCount(0)
  await expect(preview.locator('.code-markdown-mermaid-canvas > svg')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => preview.getByRole('img', { name: 'Preview asset' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(8)
  await expect(preview.locator('script')).toHaveCount(0)
  expect(await page.evaluate(() => (window as typeof window & { markdownPreviewUnsafe?: boolean }).markdownPreviewUnsafe)).toBeUndefined()

  const article = preview.locator('.code-markdown-preview')
  const readLayout = () => preview.evaluate(element => {
    const panel = element as HTMLElement
    const article = panel.querySelector('.code-markdown-preview') as HTMLElement | null
    if (!article) throw new Error('Markdown article is missing')
    const panelRect = panel.getBoundingClientRect()
    const articleRect = article.getBoundingClientRect()
    const style = getComputedStyle(article)
    return {
      articleLeftGap: articleRect.left - panelRect.left,
      articleRightGap: panelRect.right - articleRect.right,
      articleWidth: articleRect.width,
      panelClientWidth: panel.clientWidth,
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
    }
  })
  const readableLayout = await readLayout()
  expect(readableLayout.articleWidth).toBeLessThanOrEqual(860)
  expect(Math.abs(readableLayout.articleLeftGap - readableLayout.articleRightGap)).toBeLessThanOrEqual(1)
  expect(readableLayout.paddingLeft).toBe(36)
  expect(readableLayout.paddingRight).toBe(36)

  const actions = editor.locator('.code-file-editor-actions')
  const wideLayout = editor.getByTestId('code-markdown-wide-layout')
  const wordWrap = actions.locator('.word-wrap')
  await expect(wideLayout).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await expect(wideLayout).toHaveAttribute('aria-label', 'Use wide Markdown layout')
  await expect(wideLayout).toHaveAttribute('title', 'Use wide Markdown layout')
  await expect(wideLayout.locator('svg')).toHaveAttribute('viewBox', '0 0 24 24')
  const actionOrder = await actions.locator('.code-file-editor-action').evaluateAll(elements => (
    elements.map(element => element.className)
  ))
  expect(actionOrder.findIndex(className => className.includes('markdown-split')))
    .toBeLessThan(actionOrder.findIndex(className => className.includes('markdown-wide-layout')))
  expect(actionOrder.findIndex(className => className.includes('markdown-wide-layout')))
    .toBeLessThan(actionOrder.findIndex(className => className.includes('word-wrap')))

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    const screenshot = testInfo.outputPath(`file-markdown-readable-${appearance}.png`)
    await editor.screenshot({ path: screenshot })
    await testInfo.attach(`file-markdown-readable-${appearance}`, {
      path: screenshot,
      contentType: 'image/png',
    })
  }
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })

  await article.evaluate(element => { element.dataset.layoutMountSentinel = 'retained' })
  await wideLayout.click()
  await expect(article).toHaveAttribute('data-layout', 'wide')
  await expect(article).toHaveAttribute('data-layout-mount-sentinel', 'retained')
  await expect(wideLayout).toHaveClass(/active/)
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'true')
  await expect(wideLayout).toHaveAttribute('aria-label', 'Use readable Markdown width')
  await expect(wideLayout).toHaveAttribute('title', 'Use readable Markdown width')
  const expandedLayout = await readLayout()
  expect(Math.abs(expandedLayout.articleWidth - expandedLayout.panelClientWidth)).toBeLessThanOrEqual(2)
  expect(expandedLayout.paddingLeft).toBe(36)
  expect(expandedLayout.paddingRight).toBe(36)

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    const screenshot = testInfo.outputPath(`file-markdown-wide-${appearance}.png`)
    await editor.screenshot({ path: screenshot })
    await testInfo.attach(`file-markdown-wide-${appearance}`, {
      path: screenshot,
      contentType: 'image/png',
    })
  }
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })

  const main = page.getByTestId('code-main')
  const agentToggle = editor.getByRole('button', { name: 'Show Agent beside resource' })
  await expect(agentToggle).toBeVisible()
  await agentToggle.click()
  await expect(main).toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible()
  await expect(page.getByTestId('code-terminal-mode-toggle')).toHaveCount(0)
  // Give the Viewer enough width for its distinct readable and wide layouts.
  await page.getByTestId('code-resource-agent-resizer').press('Home')
  await expect(wideLayout).toBeVisible()
  await wideLayout.click()
  await expect(main).toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await wideLayout.click()
  await expect(main).toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'true')
  const agentResizer = page.getByTestId('code-resource-agent-resizer')
  await expect(agentResizer).toBeVisible()
  const editorBox = await editor.boundingBox()
  const agentBox = await page.getByTestId('code-terminal-grid').boundingBox()
  const resizerBox = await agentResizer.boundingBox()
  if (!editorBox || !agentBox || !resizerBox) throw new Error('Resource, divider, and Agent panes must have measurable bounds')
  expect(agentBox.width).toBeGreaterThanOrEqual(360)
  expect(agentBox.width).toBeLessThanOrEqual(480)
  expect(editorBox.width).toBeGreaterThan(agentBox.width)
  expect(Math.abs(editorBox.x + editorBox.width - resizerBox.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(resizerBox.x + resizerBox.width - agentBox.x)).toBeLessThanOrEqual(1)
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'paper' })
  await expect(main).toHaveCSS('background-color', 'rgb(249, 248, 244)')
  await expect(agentResizer).toHaveCSS('background-color', 'rgb(232, 230, 220)')
  await agentResizer.hover()
  await expect(agentResizer).toHaveCSS('background-color', 'rgb(40, 41, 34)')
  await page.mouse.down()
  await page.mouse.move(resizerBox.x - 80, resizerBox.y + (resizerBox.height / 2))
  await page.mouse.up()
  const resizedAgentBox = await page.getByTestId('code-terminal-grid').boundingBox()
  if (!resizedAgentBox) throw new Error('Resized Agent pane must have measurable bounds')
  expect(resizedAgentBox.width).toBeGreaterThan(agentBox.width + 60)
  const mainBox = await main.boundingBox()
  if (!mainBox) throw new Error('Main workspace must have measurable bounds')
  await agentResizer.hover()
  await page.mouse.down()
  await page.mouse.move(mainBox.x, resizerBox.y + (resizerBox.height / 2))
  await page.mouse.up()
  const maximizedAgentBox = await page.getByTestId('code-terminal-grid').boundingBox()
  const narrowedEditorBox = await editor.boundingBox()
  if (!maximizedAgentBox || !narrowedEditorBox) throw new Error('Maximized Agent and resource panes must have measurable bounds')
  expect(maximizedAgentBox.width).toBeGreaterThanOrEqual(798)
  expect(maximizedAgentBox.width).toBeLessThanOrEqual(801)
  expect(narrowedEditorBox.width).toBeGreaterThanOrEqual(320)
  await page.mouse.move(editorBox.x + 20, editorBox.y + 20)
  await expect(agentResizer).toHaveCSS('background-color', 'rgb(232, 230, 220)')
  const composerShell = main.locator(':scope > .code-composer-shell')
  const composer = composerShell.locator('.code-composer')
  await expect(composerShell).toHaveCSS('background-color', 'rgb(249, 248, 244)')
  await expect(composer).toHaveCSS('margin-bottom', '12px')
  await expect(composer).toHaveCSS('border-bottom-right-radius', '12px')
  const paperSidePanelScreenshot = testInfo.outputPath('file-terminal-agent-side-panel-paper.png')
  await main.screenshot({ path: paperSidePanelScreenshot })
  await testInfo.attach('file-terminal-agent-side-panel-paper', {
    path: paperSidePanelScreenshot,
    contentType: 'image/png',
  })
  await editor.getByRole('button', { name: 'Hide Agent beside resource' }).click()
  await expect(main).not.toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })
  await expect.poll(
    () => preview.evaluate(element => (element as HTMLElement).style.overflowAnchor),
    { timeout: 3_000 },
  ).toBe('')

  const rememberedScrollTop = await preview.evaluate(element => {
    const panel = element as HTMLElement
    panel.scrollTop = Math.round((panel.scrollHeight - panel.clientHeight) * 0.6)
    panel.dispatchEvent(new Event('scroll'))
    return panel.scrollTop
  })
  expect(rememberedScrollTop).toBeGreaterThan(500)

  await editor.getByRole('button', { name: 'Show Markdown source' }).click()
  await expect(editor.getByTestId('code-file-markdown-preview')).toHaveCount(0)
  await expect(editor.getByTestId('code-file-monaco')).toBeVisible()
  await expect(wideLayout).toHaveCount(0)

  await editor.getByRole('button', { name: 'Open Markdown preview to side' }).click()
  await expect(editor.getByTestId('code-file-markdown-preview')).toBeVisible()
  await expect(editor.getByTestId('code-file-monaco')).toBeVisible()
  await expect(wideLayout).toHaveCount(0)
  await expect.poll(async () => Math.abs(
    await editor.getByTestId('code-file-markdown-preview').evaluate(element => (element as HTMLElement).scrollTop)
      - rememberedScrollTop,
  )).toBeLessThanOrEqual(10)

  await openProjectFile(page, 'file-markdown-preview', 'docs/next document.md')
  await expect(editor.getByRole('tab', { selected: true })).toContainText('next document.md')
  await expect(wideLayout).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await openProjectFile(page, 'file-markdown-preview', 'docs/guide.md')
  await expect(editor.getByRole('tab', { selected: true })).toContainText('guide.md')
  await expect(wideLayout).toHaveCount(0)
  await expect.poll(async () => Math.abs(
    await editor.getByTestId('code-file-markdown-preview').evaluate(element => (element as HTMLElement).scrollTop)
      - rememberedScrollTop,
  )).toBeLessThanOrEqual(10)

  await editor.getByRole('button', { name: 'Close Markdown side preview' }).click()
  await expect(wideLayout).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'true')
  await expect(article).toHaveAttribute('data-layout', 'wide')
  await page.setViewportSize({ width: 900, height: 800 })
  await expect(wideLayout).toBeHidden()
  await page.setViewportSize({ width: 1680, height: 900 })
  await expect(wideLayout).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'true')

  await preview.getByRole('link', { name: 'Open next document' }).click()
  await expect(editor.getByRole('tab', { selected: true })).toContainText('next document.md')
  await expect(editor.getByTestId('code-file-markdown-preview').getByRole('heading', { name: 'Next document' })).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')

  await editor.getByRole('button', { name: 'Show Agent beside resource' }).click()
  await expect(main).toHaveClass(/resource-agent-side-open/)
  await page.setViewportSize({ width: 760, height: 800 })
  await expect(editor.getByTestId('code-resource-agent-toggle')).toBeHidden()
  await expect(editor).toBeVisible()
  await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
})

test('does not reuse a previous file reading anchor when Markdown layouts differ', async ({ page, workspaceRoot }) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  const workspace = path.join(workspaceRoot, 'markdown-cross-file-layout-anchor')
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(workspace, { recursive: true })
  const documentSource = (label: string) => [
    `# ${label} document`,
    '',
    ...Array.from({ length: 120 }, (_, index) => [
      `## ${label} section ${index + 1}`,
      '',
      `${label} reading position ${index + 1} must remain scoped to this file.`,
      '',
    ].join('\n')),
  ].join('\n')
  fs.writeFileSync(path.join(workspace, 'alpha.md'), documentSource('Alpha'))
  fs.writeFileSync(path.join(workspace, 'beta.md'), documentSource('Beta'))

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await openProjectFile(page, 'markdown-cross-file-layout-anchor', 'alpha.md')

  const editor = page.getByTestId('code-file-editor')
  const preview = editor.getByTestId('code-file-markdown-preview')
  const article = preview.locator('.code-markdown-preview')
  const wideLayout = editor.getByTestId('code-markdown-wide-layout')
  await wideLayout.click()
  await expect(article).toHaveAttribute('data-layout', 'wide')
  await expect.poll(
    () => preview.evaluate(element => (element as HTMLElement).style.overflowAnchor),
    { timeout: 3_000 },
  ).toBe('')
  const alphaScrollTop = await preview.evaluate(async element => {
    const panel = element as HTMLElement
    panel.scrollTop = Math.round((panel.scrollHeight - panel.clientHeight) * 0.7)
    panel.dispatchEvent(new Event('scroll'))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    return panel.scrollTop
  })
  expect(alphaScrollTop).toBeGreaterThan(1_000)

  await openProjectFile(page, 'markdown-cross-file-layout-anchor', 'beta.md')
  await expect(editor.getByRole('tab', { selected: true })).toContainText('beta.md')
  await expect(article).toHaveAttribute('data-layout', 'readable')
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(
    () => preview.evaluate(element => (element as HTMLElement).style.overflowAnchor),
    { timeout: 3_000 },
  ).toBe('')
  expect(await preview.evaluate(element => (element as HTMLElement).scrollTop)).toBeLessThanOrEqual(1)
})

test('navigates the Markdown outline and remembers nested folds per file', async ({ page, workspaceRoot }) => {
  await page.setViewportSize({ width: 1512, height: 820 })
  const workspace = path.join(workspaceRoot, 'markdown-outline')
  fs.mkdirSync(workspace, { recursive: true })
  const long = 'A long heading about how to preserve reading position across multiple views'
  const gap = 'Body paragraph.\n\n'.repeat(45)
  for (const name of ['First', 'Second']) {
    fs.writeFileSync(path.join(workspace, name + '.md'), [
      '# ' + name, '## Parent', gap, '### Child', '#### ' + long, gap,
      '## Another', '### Child', gap, '~~~', '## Ignore', '~~~',
    ].join('\n\n'))
  }
  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  const outline = page.getByRole('navigation', { name: 'Document outline' })
  const preview = page.getByTestId('code-file-markdown-preview')
  const button = (name: string) => outline.getByRole('button', { name, exact: true })
  await openProjectFile(page, 'markdown-outline', 'First.md')
  await expect(button(long)).toHaveAttribute('title', long)
  await expect(button('Ignore')).toHaveCount(0)
  expect(await button(long).evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  expect(await button('Parent').evaluate(el => el.getBoundingClientRect().left)).toBeGreaterThan(
    await preview.evaluate(el => el.getBoundingClientRect().right),
  )
  await button('Child').nth(1).click()
  await expect(button('Child').nth(1)).toHaveAttribute('aria-current', 'location')
  await expect(preview.locator('h3').nth(1)).toBeInViewport()
  await page.getByRole('button', { name: 'Open Markdown preview to side' }).click()
  await expect(preview.locator('h3').nth(1)).toBeInViewport()
  await button('Expand Document outline').click({ timeout: 5000 })
  await expect(button('Child').nth(1)).toBeInViewport()
  await page.getByRole('button', { name: 'Close Markdown side preview' }).click()
  await button('Collapse Child').click()
  await button('Collapse Parent').click()
  await button('Collapse Document outline').click()
  await openProjectFile(page, 'markdown-outline', 'Second.md')
  await expect(button(long)).toBeVisible()
  await openProjectFile(page, 'markdown-outline', 'First.md')
  await button('Expand Document outline').click()
  await button('Expand Parent').click()
  await expect(button(long)).toHaveCount(0)
  await button('Expand Child').click()
  await expect(button(long)).toBeVisible()
  await button('Back to top, First').click()
  await expect.poll(() => preview.evaluate(el => el.scrollTop)).toBe(0)
  const close = button('Close document outline')
  const width = await preview.evaluate(el => el.clientWidth)
  await preview.hover()
  await expect(close).toHaveCSS('opacity', '0')
  await button('Parent').hover()
  await expect(close).toHaveCSS('opacity', '1')
  await close.click()
  await expect(outline).toHaveCount(0)
  expect(await preview.evaluate(el => el.clientWidth)).toBeGreaterThan(width)
  await openProjectFile(page, 'markdown-outline', 'Second.md')
  await expect(button('Back to top, Second')).toBeVisible()
  await openProjectFile(page, 'markdown-outline', 'First.md')
  await expect(button('Back to top, First')).toBeVisible()
  const show = outline.getByRole('button', { name: /^Show outline for / })
  // A landscape desktop can still place the outline above a narrow reading pane.
  await page.setViewportSize({ width: 1090, height: 580 })
  await expect(show).toBeInViewport()
  const withOutline = await preview.evaluate(el => el.getBoundingClientRect().top)
  await preview.hover()
  await page.mouse.wheel(0, 250)
  await expect(outline).not.toBeInViewport()
  expect(await preview.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(withOutline)
  await page.mouse.wheel(0, -80)
  await expect(show).toBeInViewport()
  await page.mouse.wheel(0, 150)
  await expect(outline).not.toBeInViewport()
  await page.setViewportSize({ width: 1512, height: 820 })
  await expect(button('Back to top, First')).toBeInViewport()
  await preview.hover()
  await page.mouse.wheel(0, 240)
  await expect.poll(() => preview.evaluate(el => el.scrollTop)).toBeGreaterThan(450)
  await expect(button('Back to top, First')).toBeInViewport()
  await button('Back to top, First').click()
  await page.setViewportSize({ width: 390, height: 844 })
  const topbar = page.getByTestId('code-mobile-topbar')
  const header = page.locator('.markdown-reading .code-file-editor-header')
  await expect(button('Show outline for First')).toBeInViewport()
  await preview.evaluate(el => el.scrollBy(0, 32))
  await expect(topbar).not.toBeInViewport()
  await expect(header).not.toBeInViewport()
  await expect(show).not.toBeInViewport()
  await preview.evaluate(el => el.scrollTo(0, 0))
  await expect(topbar).toBeInViewport()
  await button('Show outline for First').click()
  await expect(button('Parent')).toBeVisible()
  await preview.evaluate(el => el.scrollBy(0, 240))
  await expect(topbar).not.toBeInViewport()
  await expect(button('Parent')).toHaveCount(0)
  await expect(show).not.toBeInViewport()
  await preview.evaluate(el => el.scrollBy(0, -80))
  await expect(button('Show outline for Parent')).toBeInViewport()
  await expect(header).toBeInViewport()
  await show.click()
  await button('Another').click()
  await expect(button('Show outline for Another')).toBeInViewport()
  await preview.evaluate(el => el.scrollBy(0, 80))
  await expect(topbar).not.toBeInViewport()
  await preview.evaluate(el => el.scrollBy(0, -50))
  await expect(topbar).toBeInViewport()
  await show.hover()
  await close.click()
  await expect(outline).toHaveCount(0)
  await preview.evaluate(el => el.scrollBy(0, 100))
  await expect(topbar).not.toBeInViewport()
  await expect(header).not.toBeInViewport()
  await preview.evaluate(el => el.scrollBy(0, -60))
  await expect(topbar).toBeInViewport()
  await expect(header).toBeInViewport()
})

test('keeps oversized Markdown responsive with continuous virtual scrolling', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  const workspace = path.join(workspaceRoot, 'large-markdown-preview')
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(workspace, { recursive: true })
  const queryCount = 105
  const recordsPerQuery = 13
  const source = [
    '# Large report',
    '',
    '## Metric contract',
    '',
    '- Input rows use the probe-side denominator.',
    '- Filtered rows use the corresponding LocalDF counter.',
    '',
    'Step Operation',
    '---- ------------------------------------------------',
    '1    $Recluster(boundaries)$',
    '---- ------------------------------------------------',
    '',
    '$$a\\mspace{6mu}b$$',
    '',
    '[]{#large-reference} [1] Large preview reference',
    '',
    ...Array.from({ length: queryCount }, (_, queryIndex) => [
      `## Query ${queryIndex + 1}`,
      '',
      `Source directory: /workspace/tpcds/1TB/query-${queryIndex + 1}`,
      '',
      ...Array.from({ length: recordsPerQuery }, (_, recordIndex) => [
        `### LOCAL_DF_JOIN_RANGE / M${queryIndex + 1}_${recordIndex + 1} / HashJoin${recordIndex + 1}`,
        '',
        `- Producer: \`TableScan${recordIndex + 2}\``,
        `- Producer key: \`TableScan${recordIndex + 2}.dimension_key\``,
        `- Consumer: \`Filter${recordIndex + 1}\``,
        `- Target TableScan: \`TableScan${recordIndex + 1}\` (tpcds.store_sales)`,
        '- Metric: `HASH_JOIN_LOCAL_DF`',
        `- Input rows: ${2_000_000_000 + queryIndex + recordIndex}`,
        `- Output rows: ${100_000_000 + queryIndex + recordIndex}`,
        '- Description: The probe-side denominator excludes rows already removed by TableScan predicate pushdown.',
        '',
        '```sql',
        `WHERE TableScan${recordIndex + 1}.dimension_key >= DYNAMIC(HashJoin${recordIndex + 1}.Min0)`,
        `  AND TableScan${recordIndex + 1}.dimension_key <= DYNAMIC(HashJoin${recordIndex + 1}.Max0)`,
        '```',
        '',
      ].join('\n')),
    ].join('\n')),
  ].join('\n')
  expect(source.length).toBeGreaterThan(256 * 1024)
  expect(source.split('\n').length).toBeGreaterThan(20_000)
  fs.writeFileSync(path.join(workspace, 'report.md'), source)

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  const openStartedAt = await page.evaluate(() => performance.now())
  await openProjectFile(page, 'large-markdown-preview', 'report.md')

  const preview = page.getByTestId('code-file-markdown-preview')
  const article = preview.locator('.code-markdown-preview')
  await expect(article).toHaveAttribute('data-syntax-highlight', 'disabled')
  await expect(preview.getByTestId('code-markdown-large-navigation')).toHaveCount(0)
  const virtualRoot = article.locator('.code-markdown-large-virtual')
  await expect(virtualRoot).toHaveAttribute('data-section-count', /\d+/)
  const sectionCount = Number(await virtualRoot.getAttribute('data-section-count'))
  expect(sectionCount).toBeGreaterThan(100)
  await expect(article.locator('.hljs')).toHaveCount(0)
  const openSettledAt = await page.evaluate(() => performance.now())
  expect(openSettledAt - openStartedAt).toBeLessThan(3_000)

  const editor = page.getByTestId('code-file-editor')
  const wideLayout = editor.getByTestId('code-markdown-wide-layout')
  await expect(wideLayout).toBeVisible()
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await editor.getByRole('button', { name: 'Show Markdown source' }).click()
  await expect(editor.getByTestId('code-file-monaco')).toBeVisible()
  await expect(preview).toHaveCount(0)
  const reopenStartedAt = await page.evaluate(() => performance.now())
  await editor.getByRole('button', { name: 'Open Markdown preview', exact: true }).click()
  await expect(preview).toBeVisible()
  await expect(article).toHaveAttribute('data-syntax-highlight', 'disabled')
  const reopenSettledAt = await page.evaluate(() => performance.now())
  expect(reopenSettledAt - reopenStartedAt).toBeLessThan(3_000)

  const initialSections = article.locator('.code-markdown-large-section')
  await expect(initialSections.first()).toHaveAttribute('data-section-index', '0')
  const documentHeading = initialSections.getByRole('heading', { name: 'Large report' })
  await expect(documentHeading).toBeVisible()
  await expect(documentHeading).toHaveAttribute('id', 'large-report')
  await expect(initialSections.locator('table')).toContainText('Recluster(boundaries)')
  await expect(initialSections.locator('.katex-display')).toHaveCount(1)
  await expect(initialSections.locator('#large-reference.code-markdown-pandoc-anchor')).toHaveCount(1)
  await expect(initialSections.locator('.katex-error, .code-markdown-math-error')).toHaveCount(0)
  expect(await initialSections.count()).toBeLessThan(30)
  expect(await preview.locator('*').count()).toBeLessThan(1_000)

  const layout = await preview.evaluate(element => {
    const panel = element as HTMLElement
    const article = panel.querySelector('.code-markdown-preview') as HTMLElement | null
    if (!article) throw new Error('Large Markdown article is missing')
    const panelRect = panel.getBoundingClientRect()
    const articleRect = article.getBoundingClientRect()
    const style = getComputedStyle(article)
    return {
      articleLeft: articleRect.left,
      articleRight: articleRect.right,
      articleWidth: articleRect.width,
      panelLeft: panelRect.left,
      panelRight: panelRect.right,
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
      scrollable: panel.scrollHeight > panel.clientHeight * 10,
    }
  })
  expect(layout.articleLeft).toBeGreaterThanOrEqual(layout.panelLeft)
  expect(layout.articleRight).toBeLessThanOrEqual(layout.panelRight)
  expect(layout.articleWidth).toBeLessThanOrEqual(860)
  expect(layout.paddingLeft).toBe(36)
  expect(layout.paddingRight).toBe(36)
  expect(layout.scrollable).toBe(true)

  const sampleVirtualAnchor = () => preview.evaluate(element => {
    const panel = element as HTMLElement
    const article = panel.querySelector<HTMLElement>('.code-markdown-preview')
    if (!article) throw new Error('Large Markdown article is missing')
    const panelRect = panel.getBoundingClientRect()
    const viewportY = Math.min(120, Math.max(24, panel.clientHeight * 0.18))
    const probeY = panelRect.top + viewportY
    const selector = 'h1, h2, h3, h4, h5, h6, p, pre, blockquote, table, ul, ol, figure'
    const candidates = [...article.querySelectorAll<HTMLElement>(selector)]
      .map(candidate => ({ candidate, rect: candidate.getBoundingClientRect() }))
      .filter(({ rect }) => rect.height > 0 && rect.bottom > panelRect.top && rect.top < panelRect.bottom)
    const containing = candidates
      .filter(({ rect }) => rect.top <= probeY && rect.bottom >= probeY)
      .sort((left, right) => left.rect.height - right.rect.height)[0]
    const selected = containing ?? candidates
      .sort((left, right) => Math.abs(left.rect.top - probeY) - Math.abs(right.rect.top - probeY))[0]
    if (!selected) return null
    const section = selected.candidate.closest<HTMLElement>('.code-markdown-large-section')
    if (!section?.dataset.sectionIndex) throw new Error('Large Markdown anchor section is missing')
    const blocks = [...section.querySelectorAll<HTMLElement>(selector)]
    const blockIndex = blocks.indexOf(selected.candidate)
    if (blockIndex < 0) throw new Error('Large Markdown anchor block is missing')
    return {
      blockIndex,
      progress: Math.min(1, Math.max(
        0,
        (probeY - selected.rect.top) / Math.max(1, selected.rect.height),
      )),
      sectionIndex: section.dataset.sectionIndex,
      viewportY,
    }
  })
  const readVirtualAnchor = async () => {
    let anchor: Awaited<ReturnType<typeof sampleVirtualAnchor>> = null
    await expect.poll(async () => {
      anchor = await sampleVirtualAnchor()
      return anchor !== null
    }, {
      message: 'Large Markdown visible semantic anchor should become readable',
      timeout: 3_000,
    }).toBe(true)
    if (!anchor) throw new Error('Large Markdown reading anchor is missing after waiting')
    return anchor
  }
  const virtualAnchorDelta = (anchor: Awaited<ReturnType<typeof readVirtualAnchor>>) => (
    preview.evaluate((element, value) => {
      const panel = element as HTMLElement
      const selector = 'h1, h2, h3, h4, h5, h6, p, pre, blockquote, table, ul, ol, figure'
      const section = panel.querySelector<HTMLElement>(
        `.code-markdown-large-section[data-section-index="${value.sectionIndex}"]`,
      )
      const block = section?.querySelectorAll<HTMLElement>(selector)[value.blockIndex]
      if (!block) return 100_000
      const panelRect = panel.getBoundingClientRect()
      const blockRect = block.getBoundingClientRect()
      const currentY = blockRect.top + (blockRect.height * value.progress)
      return Math.abs(currentY - (panelRect.top + value.viewportY))
    }, anchor)
  )

  const scrollStartedAt = await preview.evaluate(element => {
    const panel = element as HTMLElement
    panel.scrollTop = panel.scrollHeight * 0.75
    return performance.now()
  })
  await expect.poll(async () => {
    const indices = await article.locator('.code-markdown-large-section').evaluateAll(elements => (
      elements.map(element => Number((element as HTMLElement).dataset.sectionIndex))
    ))
    return Math.max(...indices)
  }, { timeout: 3_000 }).toBeGreaterThan(sectionCount * 0.65)
  const scrollSettledAt = await page.evaluate(() => performance.now())
  expect(scrollSettledAt - scrollStartedAt).toBeLessThan(3_000)
  await expect(article.getByRole('heading', { name: 'Large report' })).toHaveCount(0)
  expect(await article.locator('.code-markdown-large-section').count()).toBeLessThan(30)
  expect(await preview.locator('*').count()).toBeLessThan(1_000)

  const anchorBeforeWideLayout = await readVirtualAnchor()
  await article.evaluate(element => { element.dataset.layoutMountSentinel = 'retained' })
  await wideLayout.click()
  await expect(article).toHaveAttribute('data-layout', 'wide')
  await expect(article).toHaveAttribute('data-layout-mount-sentinel', 'retained')
  await expect(virtualRoot).toHaveAttribute('data-layout', 'wide')
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(
    () => virtualAnchorDelta(anchorBeforeWideLayout),
    { timeout: 3_000 },
  ).toBeLessThanOrEqual(32)
  await expect.poll(
    () => preview.evaluate(element => (element as HTMLElement).style.overflowAnchor),
    { timeout: 3_000 },
  ).toBe('')
  const wideLayoutMetrics = await preview.evaluate(element => {
    const panel = element as HTMLElement
    const article = panel.querySelector<HTMLElement>('.code-markdown-preview')
    if (!article) throw new Error('Wide large Markdown article is missing')
    const style = getComputedStyle(article)
    return {
      articleWidth: article.getBoundingClientRect().width,
      panelClientWidth: panel.clientWidth,
      paddingLeft: Number.parseFloat(style.paddingLeft),
      paddingRight: Number.parseFloat(style.paddingRight),
    }
  })
  expect(Math.abs(wideLayoutMetrics.articleWidth - wideLayoutMetrics.panelClientWidth)).toBeLessThanOrEqual(2)
  expect(wideLayoutMetrics.paddingLeft).toBe(36)
  expect(wideLayoutMetrics.paddingRight).toBe(36)
  expect(await article.locator('.code-markdown-large-section').count()).toBeLessThan(30)
  expect(await preview.locator('*').count()).toBeLessThan(1_000)

  const maxSectionBeforeContinuousScroll = Math.max(...await article
    .locator('.code-markdown-large-section')
    .evaluateAll(elements => elements.map(element => Number((element as HTMLElement).dataset.sectionIndex))))
  const continuousScroll = await preview.evaluate(element => {
    const panel = element as HTMLElement
    const before = panel.scrollTop
    panel.scrollTop = panel.scrollHeight * 0.82
    return { before, clientHeight: panel.clientHeight, after: panel.scrollTop }
  })
  expect(continuousScroll.after - continuousScroll.before).toBeGreaterThan(continuousScroll.clientHeight)
  await expect.poll(async () => Math.max(...await article
    .locator('.code-markdown-large-section')
    .evaluateAll(elements => elements.map(element => Number((element as HTMLElement).dataset.sectionIndex)))))
    .toBeGreaterThan(maxSectionBeforeContinuousScroll)
  expect(await article.locator('.code-markdown-large-section').count()).toBeLessThan(30)
  expect(await preview.locator('*').count()).toBeLessThan(1_000)

  await preview.evaluate(element => {
    const panel = element as HTMLElement
    panel.scrollTop = panel.scrollHeight * 0.9
  })
  await expect.poll(async () => Math.max(...await article
    .locator('.code-markdown-large-section')
    .evaluateAll(elements => elements.map(element => Number((element as HTMLElement).dataset.sectionIndex)))))
    .toBeGreaterThan(sectionCount * 0.82)
  const anchorBeforeReadableLayout = await readVirtualAnchor()
  await wideLayout.click()
  await expect(article).toHaveAttribute('data-layout', 'readable')
  await expect(virtualRoot).toHaveAttribute('data-layout', 'readable')
  await expect(wideLayout).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(
    () => virtualAnchorDelta(anchorBeforeReadableLayout),
    { timeout: 3_000 },
  ).toBeLessThanOrEqual(32)
  await expect.poll(
    () => preview.evaluate(element => (element as HTMLElement).style.overflowAnchor),
    { timeout: 3_000 },
  ).toBe('')
  expect(await article.locator('.code-markdown-large-section').count()).toBeLessThan(30)
  expect(await preview.locator('*').count()).toBeLessThan(1_000)

  const screenshotPath = testInfo.outputPath('large-markdown-width-reflow.png')
  await preview.screenshot({ path: screenshotPath })
  await testInfo.attach('large-markdown-width-reflow', {
    path: screenshotPath,
    contentType: 'image/png',
  })

  await preview.evaluate(element => { (element as HTMLElement).scrollTop = 0 })
  await expect(article.getByRole('heading', { name: 'Large report' })).toBeVisible()
  await expect(article.getByRole('heading', { name: 'Large report' })).toHaveAttribute('id', 'large-report')
  const outline = page.getByRole('navigation', { name: 'Document outline' })
  const list = outline.locator('.md-list')
  const target = 'LOCAL_DF_JOIN_RANGE / M105_12 / HashJoin12'
  await expect(article.locator('h3').filter({ hasText: target })).toHaveCount(0)
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  await outline.getByRole('button', { name: target, exact: true }).click()
  await expect(article.locator('h3').filter({ hasText: target })).toBeInViewport()
  await expect(outline.locator('[aria-current]')).toHaveText(target)
  expect(await list.locator('.md-row').count()).toBeLessThan(100)
  expect(await initialSections.count()).toBeLessThan(30)
  await outline.getByRole('button', { name: 'Back to top, Large report' }).click()
  await expect(documentHeading).toBeInViewport()
})

test('keeps oversized non-Markdown text on Monaco virtual scrolling', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  const workspace = path.join(workspaceRoot, 'large-text-preview')
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'report.log'), 'large text line\n'.repeat(160_000))

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await openProjectFile(page, 'large-text-preview', 'report.log')

  const editor = page.getByTestId('code-file-editor')
  const monaco = editor.getByTestId('code-file-monaco')
  await expect(monaco).toBeVisible()
  await expect(editor.getByTestId('code-file-large-text-alert')).toHaveText(
    'This large file is shown completely in read-only mode.',
  )
  await expect(editor.getByTestId('code-file-markdown-preview')).toHaveCount(0)
  await expect(editor.locator('input[type="range"]')).toHaveCount(0)

  const scrollStartedAt = await page.evaluate(() => {
    if (!window.__farmingFileEditorTest?.revealLine(150_000)) {
      throw new Error('Large text editor did not accept the reveal request')
    }
    return performance.now()
  })
  await expect.poll(() => page.evaluate(
    () => window.__farmingFileEditorTest?.getPosition()?.lineNumber ?? 0,
  ), { timeout: 3_000 }).toBe(150_000)
  const scrollSettledAt = await page.evaluate(() => performance.now())
  expect(scrollSettledAt - scrollStartedAt).toBeLessThan(3_000)

  const metrics = await monaco.evaluate(element => {
    const host = element as HTMLElement
    const hostRect = host.getBoundingClientRect()
    const verticalScrollbar = host.querySelector<HTMLElement>('.scrollbar.vertical')
    const scrollbarRect = verticalScrollbar?.getBoundingClientRect()
    return {
      renderedLines: host.querySelectorAll('.view-line').length,
      hostRight: hostRect.right,
      scrollbarRight: scrollbarRect?.right ?? 0,
      scrollbarWidth: scrollbarRect?.width ?? 0,
    }
  })
  expect(metrics.renderedLines).toBeGreaterThan(0)
  expect(metrics.renderedLines).toBeLessThan(100)
  expect(metrics.scrollbarWidth).toBeGreaterThan(0)
  expect(Math.abs(metrics.hostRight - metrics.scrollbarRight)).toBeLessThanOrEqual(2)

  const screenshotPath = testInfo.outputPath('large-text-monaco-scroll.png')
  await editor.screenshot({ path: screenshotPath })
  await testInfo.attach('large-text-monaco-scroll', {
    path: screenshotPath,
    contentType: 'image/png',
  })
})

test('reuses the existing Agent Chat beside a file', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1680, height: 900 })
  const workspace = path.join(workspaceRoot, 'file-agent-chat-side-panel')
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'notes.txt'), 'Keep the resource visible while chatting.\n')

  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  // This case owns pane reuse, not startup: let the real runtime finish its
  // initial revision changes before counting reads of the settled fixture.
  await expect.poll(async () => {
    const sessionResponse = await page.request.get(
      `/farming/api/agents/${encodeURIComponent(agentId)}/acp-session?includeEntries=0`,
    )
    if (!sessionResponse.ok()) return null
    const payload = await sessionResponse.json() as { session?: { state?: string } }
    return payload.session?.state
  }).toBe('idle')
  const identityResponse = await page.request.get(
    `/farming/api/agents/${encodeURIComponent(agentId)}/acp-transcript?maxTurns=5&media=external-v1`,
  )
  expect(identityResponse.ok()).toBeTruthy()
  const identity = await identityResponse.json() as {
    sessionId?: string
    runtimeEpoch?: string
    toRevision?: number
  }
  expect(identity.sessionId).toBeTruthy()
  expect(identity.runtimeEpoch).toBeTruthy()
  const fixtureRevision = Math.max(11, Number(identity.toRevision) || 0) + 1_000_000
  let transcriptCheckpointRequests = 0
  await page.route(new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`), async route => {
    // Initial subscription may refresh the revision after the first read.
    // Pane reuse must preserve the DOM and avoid another full checkpoint;
    // a valid sinceRevision refresh is a different protocol operation.
    const sinceRevision = new URL(route.request().url()).searchParams.get('sinceRevision')
    const isDelta = sinceRevision !== null
    if (isDelta) expect(Number(sinceRevision)).toBe(fixtureRevision)
    else transcriptCheckpointRequests += 1
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        version: 1,
        agentId,
        sessionId: identity.sessionId,
        runtimeEpoch: identity.runtimeEpoch,
        fromRevision: isDelta ? fixtureRevision : null,
        toRevision: fixtureRevision,
        replace: !isDelta,
        settled: true,
        hasMoreBefore: false,
        transcript: {
          sessionId: identity.sessionId,
          state: 'idle',
          revision: fixtureRevision,
          entries: isDelta ? [] : [
            {
              id: 'file-agent-chat-user',
              type: 'message',
              role: 'user',
              content: [{ type: 'text', text: 'Keep this Chat mounted beside the file.' }],
            },
            {
              id: 'file-agent-chat-answer',
              type: 'message',
              role: 'assistant',
              _meta: { codex: { phase: 'final_answer' } },
              content: [{ type: 'text', text: 'The existing Chat is ready.' }],
            },
          ],
        },
      }),
    })
  })
  await page.route(new RegExp(`/farming/api/agents/${agentId}/acp-session(?:\\?includeEntries=0)?$`), async route => {
    await route.fulfill({ json: { session: {
      provider: 'codex',
      sessionId: identity.sessionId,
      state: 'idle',
      error: '',
      stopReason: '',
      availableCommands: [],
      currentModeId: 'full-access',
      modes: {
        currentModeId: 'full-access',
        availableModes: [{ id: 'full-access', name: 'Full access' }],
      },
      configOptions: [
        { id: 'model', name: 'Model', type: 'select', currentValue: 'gpt-5.6-sol', options: [{ value: 'gpt-5.6-sol', name: 'GPT-5.6-Sol' }] },
        { id: 'reasoning', name: 'Reasoning', type: 'select', currentValue: 'high', options: [{ value: 'high', name: 'High' }] },
      ],
      usage: null,
    } } })
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  await expect(page.getByTestId('code-agent-chat-view')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('code-terminal-mode-toggle')).toBeVisible()
  await expect(page.getByText('The existing Chat is ready.', { exact: true })).toBeVisible()
  await expect.poll(() => transcriptCheckpointRequests).toBe(1)
  await page.getByTestId('code-agent-chat-view').evaluate(element => {
    element.setAttribute('data-preserved-chat', 'true')
  })
  await openProjectFile(page, 'file-agent-chat-side-panel', 'notes.txt')
  await expect(page.getByTestId('code-agent-chat-view')).toBeHidden()

  const editor = page.getByTestId('code-file-editor')
  await editor.getByRole('button', { name: 'Show Agent beside resource' }).click()
  await expect(page.getByTestId('code-main')).toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
  await expect(page.getByTestId('code-terminal-mode-toggle')).toHaveCount(0)
  await expect(page.getByTestId('code-agent-chat-view')).toHaveAttribute('data-preserved-chat', 'true')
  await expect(page.getByText('The existing Chat is ready.', { exact: true })).toBeVisible()
  await expect(page.locator('.code-agent-transcript-state.subtle')).toHaveCount(0)
  expect(transcriptCheckpointRequests).toBe(1)
  await expect(editor).toBeVisible()
  await expect(page.getByTestId('code-acp-composer-input')).toBeVisible()
  const composerCollapseZone = page.locator('.code-composer-collapse-zone')
  await expect(composerCollapseZone).toBeVisible()
  await composerCollapseZone.hover()
  await page.getByTestId('code-composer-collapse').click()
  await expect(page.getByTestId('code-acp-composer')).toHaveCount(0)
  await page.getByTestId('code-composer-restore').click()
  await expect(page.getByTestId('code-acp-composer-input')).toBeVisible()
  const copyAnswer = page.getByTestId('code-agent-transcript-copy-answer')
  await expect(copyAnswer).not.toHaveAttribute('title')
  await copyAnswer.hover()
  const copyTooltipStyle = await copyAnswer.evaluate(element => {
    const style = getComputedStyle(element, '::after')
    return {
      bottom: style.bottom,
      content: style.content,
      left: style.left,
      opacity: style.opacity,
      transform: style.transform,
    }
  })
  expect(copyTooltipStyle).toMatchObject({
    bottom: '28px',
    content: '"Copy answer"',
    left: '0px',
  })
  await copyAnswer.focus()
  await expect.poll(() => copyAnswer.evaluate(element => (
    getComputedStyle(element, '::after').opacity
  ))).toBe('1')
  // Exercise the compact composer at an explicit pane width.
  await page.getByTestId('code-resource-agent-resizer').press('Home')
  await expect(page.locator('.code-composer-approval-label')).toBeHidden()
  await expect(page.getByTestId('code-acp-mode')).toHaveCSS('width', '34px')
  await expect(page.locator('.code-composer-model-label.desktop')).toBeHidden()
  await expect(page.locator('.code-composer-model-label.mobile')).toBeVisible()
  const main = page.getByTestId('code-main')
  const resizer = page.getByTestId('code-resource-agent-resizer')
  await resizer.focus()
  await resizer.press('End')
  await expect(page.getByTestId('code-terminal-grid')).toHaveCSS('width', '800px')
  await page.setViewportSize({ width: 1200, height: 900 })
  await expect.poll(async () => Number(await resizer.getAttribute('aria-valuemax'))).toBeLessThan(800)
  const narrowedViewportEditorBox = await editor.boundingBox()
  if (!narrowedViewportEditorBox) throw new Error('Narrowed Viewer geometry is unavailable')
  expect(narrowedViewportEditorBox.width).toBeGreaterThanOrEqual(320)
  await page.setViewportSize({ width: 1680, height: 900 })
  await expect(resizer).toHaveAttribute('aria-valuemax', '800')
  await resizer.press('Home')
  await expect(page.getByTestId('code-terminal-grid')).toHaveCSS('width', '360px')
  await resizer.press('ArrowLeft')
  await expect(page.getByTestId('code-terminal-grid')).toHaveCSS('width', '376px')
  const mainBox = await main.boundingBox()
  const resizerBox = await resizer.boundingBox()
  if (!mainBox || !resizerBox) throw new Error('Agent side-panel resize geometry is unavailable')
  await resizer.hover()
  await page.mouse.down()
  await page.mouse.move(mainBox.x, resizerBox.y + (resizerBox.height / 2))
  await page.mouse.up()
  const transcriptScroll = page.getByTestId('code-agent-transcript-scroll')
  await expect(transcriptScroll).toHaveCSS('padding-left', '12px')
  await expect(transcriptScroll).toHaveCSS('padding-right', '12px')
  const transcriptGeometry = await transcriptScroll.evaluate(element => {
    const scroller = element.getBoundingClientRect()
    const turn = element.querySelector<HTMLElement>('.code-agent-transcript-turn')?.getBoundingClientRect()
    const answer = element.querySelector<HTMLElement>('.code-agent-transcript-answer')?.getBoundingClientRect()
    if (!turn || !answer) throw new Error('Agent side-panel transcript geometry is unavailable')
    return {
      scrollerWidth: scroller.width,
      turnLeftGap: turn.left - scroller.left,
      turnRightGap: scroller.right - turn.right,
      answerLeftGap: answer.left - scroller.left,
      answerRightGap: scroller.right - answer.right,
    }
  })
  expect(transcriptGeometry.scrollerWidth).toBeGreaterThanOrEqual(760)
  expect(transcriptGeometry.turnLeftGap).toBeGreaterThanOrEqual(11)
  expect(transcriptGeometry.turnLeftGap).toBeLessThanOrEqual(13)
  expect(transcriptGeometry.turnRightGap).toBeGreaterThanOrEqual(11)
  expect(transcriptGeometry.turnRightGap).toBeLessThanOrEqual(13)
  expect(transcriptGeometry.answerLeftGap).toBeGreaterThanOrEqual(11)
  expect(transcriptGeometry.answerLeftGap).toBeLessThanOrEqual(13)
  expect(transcriptGeometry.answerRightGap).toBeGreaterThanOrEqual(11)
  expect(transcriptGeometry.answerRightGap).toBeLessThanOrEqual(13)
  const composerToolbarFits = await page.getByTestId('code-acp-composer-toolbar').evaluate(element => (
    element.scrollWidth <= element.clientWidth
  ))
  expect(composerToolbarFits).toBe(true)
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'paper' })
  const composerShell = main.locator(':scope > .code-composer-shell')
  const composer = composerShell.locator('.code-composer')
  await expect(composerShell).toHaveCSS('background-color', 'rgb(249, 248, 244)')
  await expect(composer).toHaveCSS('margin-bottom', '12px')
  await expect(composer).toHaveCSS('border-bottom-right-radius', '12px')
  const paperSidePanelScreenshot = testInfo.outputPath('file-chat-agent-side-panel-paper.png')
  await main.screenshot({ path: paperSidePanelScreenshot })
  await testInfo.attach('file-chat-agent-side-panel-paper', {
    path: paperSidePanelScreenshot,
    contentType: 'image/png',
  })

  await editor.getByRole('button', { name: 'Hide Agent beside resource' }).click()
  await expect(page.getByTestId('code-main')).not.toHaveClass(/resource-agent-side-open/)
  await expect(editor).toBeVisible()
})

test('preserves diagram inspection through file refresh, repaint and terminal render errors', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'file-diagram-inspection')
  fs.mkdirSync(workspace, { recursive: true })
  const file = path.join(workspace, 'diagram.md')
  const markdown = (label: string) => `# Diagram inspection\n\n\`\`\`mermaid\nflowchart LR\n A["Query"] --> B["${label}"]\n\`\`\`\n`
  fs.writeFileSync(file, markdown('Initial output'))
  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await openProjectFile(page, 'file-diagram-inspection', 'diagram.md')
  const preview = page.getByTestId('code-file-markdown-preview')
  const figure = preview.locator('.code-markdown-mermaid')
  await expect(figure).toHaveAttribute('data-render-state', 'ready')
  const trigger = figure.getByRole('button', { name: 'Open fullscreen diagram' })
  await trigger.click()
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram', exact: true })
  await expect(viewer).toBeVisible()
  await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const canvas = viewer.locator('.code-markdown-mermaid-gesture-content')
  const before = await canvas.evaluate(element => (element as HTMLElement).style.transform)
  fs.writeFileSync(file, markdown('Updated output'))
  await expect(viewer.locator('.code-markdown-mermaid-canvas')).toContainText('Updated output')
  expect(await canvas.evaluate(element => (element as HTMLElement).style.transform)).toBe(before)
  fs.writeFileSync(file, '# Diagram inspection\n\n```mermaid\ninvalid diagram\n```\n')
  await expect(viewer.locator('.code-markdown-mermaid')).toHaveAttribute('data-render-state', 'error')
  await expect(viewer.getByRole('button', { name: 'Close fullscreen diagram' })).toBeEnabled()
  fs.writeFileSync(file, markdown('Recovered output'))
  await expect(viewer.locator('.code-markdown-mermaid-canvas')).toContainText('Recovered output')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.locator('#root')).not.toHaveAttribute('inert')
})

test('plays embedded Markdown videos inline in file preview and releases media on tab switch', async ({ page, workspaceRoot }, info) => {
  const sampleVideo = Buffer.from(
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
  const workspace = path.join(workspaceRoot, 'file-markdown-video')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'clip.webm'), sampleVideo)
  fs.writeFileSync(path.join(workspace, 'other.md'), '# Other document\n\nNo video here.\n')
  fs.writeFileSync(path.join(workspace, 'video.md'), [
    '# Video preview',
    '',
    'See [clip link](./clip.webm).',
    '',
    '![Embedded demo](./clip.webm)',
    '',
    '![Blocked clip](../outside.webm)',
  ].join('\n'))

  const blockedRequests: string[] = []
  page.on('request', req => {
    if (req.url().includes('outside.webm')) blockedRequests.push(req.url())
  })

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await openProjectFile(page, 'file-markdown-video', 'video.md')
  const preview = page.getByTestId('code-file-markdown-preview')
  await expect(preview.locator('p figure, p video')).toHaveCount(0)
  await expect(preview.getByRole('link', { name: 'clip link' })).toBeVisible()

  const video = preview.locator('video[aria-label="Embedded demo"]')
  await expect(video).toHaveJSProperty('controls', true)
  await expect(video).toHaveJSProperty('paused', true)
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(2)
  const media = await video.evaluateHandle((el: HTMLVideoElement) => el)
  await media.evaluate(async el => {
    el.muted = true
    el.currentTime = el.duration / 2
    await el.play()
  })
  await expect.poll(() => media.evaluate(el => el.currentTime / el.duration)).toBeGreaterThan(0.5)
  await expect(preview.locator('[data-testid="code-markdown-video"].unavailable')).toContainText('Blocked clip')
  expect(blockedRequests).toEqual([])

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    const shotPath = info.outputPath(`markdown-preview-video-${appearance}.png`)
    await preview.locator('[data-testid="code-markdown-video"]').first().screenshot({
      path: shotPath,
      animations: 'disabled',
    })
    await info.attach(`markdown-preview-video-${appearance}`, { path: shotPath, contentType: 'image/png' })
  }

  await openProjectFile(page, 'file-markdown-video', 'other.md')
  await expect.poll(() => media.evaluate(el => el.paused && !el.hasAttribute('src'))).toBe(true)
  await media.dispose()
})
