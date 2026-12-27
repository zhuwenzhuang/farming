import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import {
  openFileSearch,
  expect,
  loadFileTreePages,
  openFarming,
  openNewAgentDialog,
  startAgentFromOpenDialog,
  test,
} from './fixtures'
import { createAcceptanceEvidence } from './acceptance-evidence'

const TARGET_FILE = [
  'odps-sql',
  'odps-optimizer',
  'odps-optimizer-cbo',
  'src',
  'main',
  'java',
  'com',
  'aliyun',
  'odps',
  'lot',
  'cbo',
  'plan',
  'splitting',
  'impl',
  'meta',
  'AbstractVectorIndexDataClient.java',
].join('/')
const FILE_OPERATION_AUDIT_DIR = path.resolve(
  process.env.FARMING_FILE_OPERATION_AUDIT_DIR || '.tmp/file-operation-visual-audit',
)

function observeWorkspaceOperations(page: Page, onOperation: (operation: string, filePath: string) => void) {
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      try {
        const message = JSON.parse(String(payload)) as {
          type?: string
          request?: { operation?: string; path?: string }
        }
        if (message.type === 'workspace-request' && message.request?.operation) {
          onOperation(message.request.operation, message.request.path || '')
        }
      } catch {
        // Ignore terminal and other non-JSON websocket frames.
      }
    })
  })
}

async function installWorkspaceRequestGate(page: Page) {
  let nextRule: {
    operation: string
    path: string
    started(): void
    wait: Promise<void>
  } | null = null
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    socket.onMessage(async payload => {
      let message: { type?: string; request?: { operation?: string; path?: string } } | null = null
      try {
        message = JSON.parse(String(payload))
      } catch {
        // Non-JSON frames are forwarded unchanged.
      }
      const rule = nextRule
      if (
        rule
        && message?.type === 'workspace-request'
        && message.request?.operation === rule.operation
        && (message.request.path || '') === rule.path
      ) {
        nextRule = null
        rule.started()
        await rule.wait
      }
      server.send(payload)
    })
  })
  return {
    blockNext(operation: string, filePath: string) {
      if (nextRule) throw new Error('a Workspace request gate is already armed')
      let started!: () => void
      let release!: () => void
      const startedPromise = new Promise<void>(resolve => { started = resolve })
      const wait = new Promise<void>(resolve => { release = resolve })
      nextRule = { operation, path: filePath, started, wait }
      return { started: startedPromise, release }
    },
  }
}

async function captureFileOperationAudit(
  evidence: ReturnType<typeof createAcceptanceEvidence>,
  page: Page,
  testInfo: TestInfo,
  name: string,
  theme: string,
  scenario: string,
  proofLocator: Locator,
  expectedTestId: string,
  captureOptions: {
    target?: Locator
  } = {},
) {
  await evidence.capture({
    page,
    testInfo,
    screenshotName: name,
    scenario,
    settledAssertion: `${expectedTestId} is visible after the file operation reached its asserted interaction state`,
    theme,
    proofLocator,
    expectedTestId,
    ...captureOptions,
  })
}

async function scrollFileRowIntoProjectRange(row: Locator) {
  await row.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (!scroller) return
    const desiredTop = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.55
    scroller.scrollTop += element.getBoundingClientRect().top - desiredTop
  })
}

async function settleLayout(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

async function measureFileRowLayoutReadsDuringScroll(section: Locator) {
  return section.evaluate(async element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (!scroller) throw new Error('Files section must have a project-list scroller')
    const originalGetBoundingClientRect = Element.prototype.getBoundingClientRect
    let fileRowLayoutReads = 0
    Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (
        this instanceof HTMLElement
        && element.contains(this)
        && this.matches('[data-file-path]')
      ) {
        fileRowLayoutReads += 1
      }
      return originalGetBoundingClientRect.call(this)
    }

    const startedAt = performance.now()
    try {
      const maximumScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      for (const progress of [0.15, 0.5, 0.85, 0.35]) {
        scroller.scrollTop = maximumScrollTop * progress
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        await new Promise<void>(resolve => window.setTimeout(resolve, 100))
      }
      return {
        durationMs: performance.now() - startedAt,
        fileRowLayoutReads,
        maximumScrollTop,
      }
    } finally {
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect
    }
  })
}

function createProductionShapedJavaTree(workspace: string) {
  const cbo = path.join(
    workspace,
    'odps-sql',
    'odps-optimizer',
    'odps-optimizer-cbo',
    'src',
    'main',
    'java',
    'com',
    'aliyun',
    'odps',
    'lot',
    'cbo',
  )
  const plan = path.join(cbo, 'plan')
  const splitting = path.join(plan, 'splitting')
  const impl = path.join(splitting, 'impl')
  const meta = path.join(impl, 'meta')

  fs.mkdirSync(meta, { recursive: true })
  for (const sibling of ['pangu', 'vpc']) {
    fs.mkdirSync(path.join(impl, sibling), { recursive: true })
  }
  for (const sibling of [
    'converter',
    'cost',
    'exec',
    'expr',
    'freeride',
    'hint',
    'irc',
    'log',
    'planner',
    'profiling',
    'progressive',
    'provenance',
    'rel',
    'rex',
    'rules',
    'spool',
    'trait',
    'type',
    'udf',
    'utils',
    'validator',
    'visitor',
  ]) {
    fs.mkdirSync(path.join(cbo, sibling), { recursive: true })
  }
  for (const sibling of ['cache', 'resultcache']) {
    fs.mkdirSync(path.join(plan, sibling), { recursive: true })
  }
  fs.mkdirSync(path.join(workspace, 'odps-sql', 'odps-optimizer', 'odps-optimizer-rule'), { recursive: true })
  fs.mkdirSync(path.join(workspace, 'odps-sql', 'odps-optimizer', 'odps-optimizer-cbo', 'src', 'test'), { recursive: true })
  fs.mkdirSync(path.join(workspace, 'odps-sql', 'odps-optimizer', 'odps-optimizer-cbo', 'src', 'main', 'resources'), { recursive: true })
  fs.mkdirSync(path.join(workspace, 'odps-sql', 'odps-optimizer', 'odps-optimizer-cbo', 'src', 'main', 'java', 'org'), { recursive: true })

  fs.writeFileSync(path.join(workspace, 'README.md'), '# file tree hierarchy fixture\n')
  fs.writeFileSync(path.join(cbo, 'CboOptimizer.java'), 'class CboOptimizer {}\n')
  fs.writeFileSync(path.join(plan, 'NativeCommonTableReader.java'), 'class NativeCommonTableReader {}\n')
  fs.writeFileSync(path.join(splitting, 'SplittingUtils.java'), 'class SplittingUtils {}\n')
  for (const fileName of [
    'AbstractVectorIndexDataClient.java',
    'AnnIndexScanDataClient.java',
    'ExpandingMetaClient.java',
    'MetaCacheClient.java',
    'MetaClient.java',
    'VectorIndexRebuildDataClient.java',
  ]) {
    fs.writeFileSync(path.join(meta, fileName), `class ${fileName.replace(/\.java$/, '')} {}\n`)
  }
}

test('keeps a restored production-sized file projection responsive offscreen', async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'large-file-tree-projection')
  const bulkDirectory = path.join(workspace, 'bulk')
  const fileCount = 1_400
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.mkdirSync(bulkDirectory, { recursive: true })
  for (let index = 0; index < fileCount; index += 1) {
    const fileName = `entry-${String(index).padStart(4, '0')}.cpp`
    fs.writeFileSync(path.join(bulkDirectory, fileName), `int entry_${index} = ${index};\n`)
  }

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  const agentVisibility = project.getByTestId('code-project-agent-visibility')
  if (await agentVisibility.getAttribute('data-collapsed') !== 'true') {
    await project.getByTestId('code-project-title').hover({ position: { x: 40, y: 10 } })
    await agentVisibility.click({ force: true })
  }
  await expect(agentVisibility).toHaveAttribute('data-collapsed', 'true')
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const bulk = files.locator('[data-testid="code-file-row"][data-file-path="bulk"]')
  await bulk.click()
  await expect(bulk).toHaveAttribute('aria-expanded', 'true')

  const fileRows = files.locator('[data-testid="code-file-row"][data-file-type="file"]')
  await loadFileTreePages(files, fileCount + 1)
  await expect.poll(() => fileRows.count()).toBeLessThan(100)
  const treeWindow = files.locator('.code-file-tree-window')
  await expect(treeWindow).toHaveCSS('position', 'absolute')
  const containment = await files.locator('.code-file-tree-row-frame').evaluateAll(frames => (
    [frames[0], frames[Math.floor(frames.length / 2)], frames.at(-1)].map(frame => ({
      contentVisibility: frame ? getComputedStyle(frame).contentVisibility : '',
      intrinsicBlockSize: frame ? getComputedStyle(frame).containIntrinsicBlockSize : '',
    }))
  ))
  expect(containment.every(sample => sample.contentVisibility === 'auto')).toBe(true)
  expect(containment.every(sample => sample.intrinsicBlockSize !== 'none')).toBe(true)

  const scrollWork = await measureFileRowLayoutReadsDuringScroll(files)
  await testInfo.attach('large-file-tree-scroll-work', {
    body: Buffer.from(JSON.stringify(scrollWork, null, 2)),
    contentType: 'application/json',
  })
  expect(scrollWork.maximumScrollTop).toBeGreaterThan(0)
  expect(scrollWork.fileRowLayoutReads).toBe(0)
  const scrollOwnership = await files.evaluate(section => {
    const scroller = section.closest<HTMLElement>('.code-project-list')!
    const viewport = section.querySelector<HTMLElement>('.code-file-tree-viewport')!
    const treeWindow = section.querySelector<HTMLElement>('.code-file-tree-window')!
    const tree = section.querySelector<HTMLElement>('.code-file-tree')!
    const rowHeight = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--code-sidebar-file-row-height'),
    )
    const rows = [...section.querySelectorAll<HTMLElement>('[data-testid="code-file-row"]')]
    const mountedIndexes = rows.map(row => {
      if (row.dataset.filePath === 'bulk') return 0
      const match = row.dataset.filePath?.match(/entry-(\d+)\.cpp$/)
      return match ? Number(match[1]) + 1 : -1
    }).filter(index => index >= 0)
    const outerTreeOffset = Math.max(0, scroller.getBoundingClientRect().top - viewport.getBoundingClientRect().top)
    const visibleStartIndex = Math.floor(outerTreeOffset / rowHeight)
    const sample = rows.find(row => row.dataset.filePath?.includes('entry-'))
    const sampleMatch = sample?.dataset.filePath?.match(/entry-(\d+)\.cpp$/)
    const sampleIndex = sampleMatch ? Number(sampleMatch[1]) + 1 : -1
    const physicalOffsetError = sample && sampleIndex >= 0
      ? Math.abs(sample.getBoundingClientRect().top - (viewport.getBoundingClientRect().top + sampleIndex * rowHeight))
      : Number.POSITIVE_INFINITY
    // The outer Project scroller is the only scroll surface on the path from a
    // mounted row upward; the virtualizer DOM must not add a second one.
    const scrollSurfaces: string[] = []
    for (let ancestor = sample?.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const overflowY = getComputedStyle(ancestor).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') {
        scrollSurfaces.push(ancestor.className)
      }
      if (ancestor === scroller) break
    }
    const scrollerBounds = scroller.getBoundingClientRect()
    const headerBottom = section.querySelector<HTMLElement>('.code-files-header')!.getBoundingClientRect().bottom
    return {
      mountedIncludesVisibleStart: mountedIndexes.length > 0
        && Math.min(...mountedIndexes) <= visibleStartIndex
        && Math.max(...mountedIndexes) >= visibleStartIndex,
      hasVisibleMountedTarget: rows.some(row => {
        const bounds = row.getBoundingClientRect()
        return bounds.top >= headerBottom && bounds.bottom <= scrollerBounds.bottom
      }),
      physicalOffsetError,
      treeOverflowY: getComputedStyle(tree).overflowY,
      treeScrollTop: tree.scrollTop,
      treeTransform: getComputedStyle(treeWindow).transform,
      scrollSurfaces,
    }
  })
  expect(scrollOwnership.mountedIncludesVisibleStart).toBe(true)
  expect(scrollOwnership.hasVisibleMountedTarget).toBe(true)
  expect(scrollOwnership.physicalOffsetError).toBeLessThanOrEqual(1)
  expect(scrollOwnership.treeOverflowY).toBe('visible')
  expect(scrollOwnership.treeScrollTop).toBe(0)
  expect(scrollOwnership.treeTransform).toBe('none')
  expect(scrollOwnership.scrollSurfaces).toHaveLength(1)
  expect(scrollOwnership.scrollSurfaces[0]).toContain('code-project-list')
  await expect(files.getByTestId('code-file-sticky-stack')).toHaveCount(0)

  const editor = page.getByTestId('code-file-editor')
  const firstPath = 'bulk/entry-0000.cpp'
  const lastPath = `bulk/entry-${String(fileCount - 1).padStart(4, '0')}.cpp`
  const interactionPaths = [firstPath, lastPath, firstPath, lastPath, firstPath, lastPath]
  const tree = files.locator('[role="tree"]')
  for (let index = 0; index < interactionPaths.length; index += 1) {
    const filePath = interactionPaths[index]!
    await tree.focus()
    if (filePath === firstPath) {
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowDown')
    } else {
      await page.keyboard.press('End')
    }
    const row = files.locator(`[data-testid="code-file-row"][data-file-path="${filePath}"]`)
    await expect(row).toHaveClass(/selected/)
    if (index === 0) await row.dblclick({ timeout: 3_000 })
    else await row.click({ timeout: 3_000 })
    await expect(editor.getByRole('tab', { selected: true })).toHaveAttribute('title', filePath)
    await expect(page.getByTestId('code-file-editor-alert')).toHaveCount(0)
  }
  await expect(editor.locator(`.code-file-editor-tab[title="${firstPath}"]`)).not.toHaveAttribute('data-preview', 'true')
  await expect(files.locator('[data-testid="code-file-row"].selected[data-file-type="file"]')).toHaveCount(1)
  await expect(agentVisibility).toHaveAttribute('data-collapsed', 'true')

  const screenshotPath = testInfo.outputPath('large-file-tree-projection.png')
  await page.screenshot({ path: screenshotPath, fullPage: false })
  await testInfo.attach('large-file-tree-projection', { path: screenshotPath, contentType: 'image/png' })
})

test('keeps deep file names visible without a scroll-linked ancestor row', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'deep-file-name-space')
  createProductionShapedJavaTree(workspace)

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const search = files.getByPlaceholder('Search or path:line')
  await openFileSearch(files)
  await search.fill(`${TARGET_FILE}:1`)
  await search.press('Enter')

  const target = files.locator(`[data-testid="code-file-row"][data-file-path="${TARGET_FILE}"]`)
  const readFileNameGeometry = () => target.evaluate(element => {
    const name = element.querySelector<HTMLElement>('.code-file-name')
    if (!name) throw new Error('deep file row must render a file name')
    const rowRect = element.getBoundingClientRect()
    return {
      name: name.textContent ?? '',
      nameWidth: name.getBoundingClientRect().width,
      paddingLeft: Number.parseFloat(getComputedStyle(element).paddingLeft),
      rowWidth: rowRect.width,
    }
  })
  const expectVisibleFileName = async () => {
    await expect(target).toBeVisible()
    const geometry = await readFileNameGeometry()
    expect(geometry.name).toBe('AbstractVectorIndexDataClient.java')
    expect(geometry.nameWidth).toBeGreaterThanOrEqual(48)
    expect(geometry.paddingLeft).toBeLessThanOrEqual(geometry.rowWidth * 0.25 + 1)
  }

  await expect(files.getByTestId('code-file-sticky-stack')).toHaveCount(0)
  await expectVisibleFileName()

  const sidebarResizer = page.getByTestId('code-sidebar-resizer')
  const resizerBox = await sidebarResizer.boundingBox()
  if (!resizerBox) throw new Error('Sidebar resizer must be measurable')
  const resizeX = resizerBox.x + resizerBox.width / 2
  const resizeY = resizerBox.y + Math.min(160, resizerBox.height / 2)
  await page.mouse.move(resizeX, resizeY)
  await page.mouse.down()
  for (const delta of [-80, -40, 0, 48, 96, 32, -48, 0]) {
    await page.mouse.move(resizeX + delta, resizeY)
    await settleLayout(page)
    await expectVisibleFileName()
    await expect(files.getByTestId('code-file-sticky-stack')).toHaveCount(0)
  }
  await page.mouse.up()

  await scrollFileRowIntoProjectRange(target)
  await expectVisibleFileName()
  const projectList = page.getByTestId('code-project-list')
  await projectList.evaluate(async element => {
    const start = element.scrollTop
    const end = Math.min(element.scrollHeight - element.clientHeight, start + element.clientHeight * 0.7)
    for (let step = 1; step <= 60; step += 1) {
      element.scrollTop = start + (end - start) * step / 60
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
  })
  await expect(files.getByTestId('code-file-sticky-stack')).toHaveCount(0)

  await openFileSearch(files)
  await search.fill(`${TARGET_FILE}:1`)
  await search.press('Enter')
  await expectVisibleFileName()

  await page.reload({ waitUntil: 'domcontentloaded' })
  const restoredFiles = page.getByTestId('code-files-section')
  const restoredTarget = restoredFiles.locator(`[data-testid="code-file-row"][data-file-path="${TARGET_FILE}"]`)
  await expect(restoredTarget).toBeVisible()
  await expect(restoredTarget.locator('.code-file-name')).toHaveText('AbstractVectorIndexDataClient.java')
  await expect(restoredFiles.getByTestId('code-file-sticky-stack')).toHaveCount(0)
})

test('restores the open editor set, preview state, and Open Editors disclosure', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'remembered-open-editors')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'pinned.ts'), 'export const pinned = true\n')
  fs.writeFileSync(path.join(workspace, 'preview.ts'), 'export const preview = true\n')

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const pinned = files.locator('[data-testid="code-file-row"][data-file-path="pinned.ts"]')
  const preview = files.locator('[data-testid="code-file-row"][data-file-path="preview.ts"]')
  await pinned.dblclick()
  await preview.click()

  const openEditors = project.getByTestId('code-open-editors')
  const openEditorsTitle = openEditors.locator('.code-open-editors-title')
  if (await openEditorsTitle.getAttribute('aria-expanded') !== 'true') await openEditorsTitle.click()
  await expect(openEditors.getByTestId('code-open-editor-row')).toHaveCount(2)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(openEditors).toHaveAttribute('data-open-editor-count', '2')
  await expect(openEditorsTitle).toHaveAttribute('aria-expanded', 'true')
  await expect(openEditors.locator('[data-file-path="pinned.ts"]')).toBeVisible()
  await expect(openEditors.locator('[data-file-path="preview.ts"]')).toBeVisible()
  await expect(page.locator('.code-file-editor-tab[title="preview.ts"]')).toHaveAttribute('data-preview', 'true')
})

test('keeps explicit user collapses when tabs change or a reveal is still loading', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'user-owned-file-tree-disclosure')
  fs.mkdirSync(path.join(workspace, 'workflow'), { recursive: true })
  fs.mkdirSync(path.join(workspace, 'pending'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'workflow', 'nested.ts'), 'export const nested = true\n')
  fs.writeFileSync(path.join(workspace, 'pending', 'nested.ts'), 'export const pending = true\n')
  fs.writeFileSync(path.join(workspace, 'root.ts'), 'export const root = true\n')

  const gate = await installWorkspaceRequestGate(page)
  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const workflow = files.locator('[data-testid="code-file-row"][data-file-path="workflow"]')
  await workflow.click()
  await files.locator('[data-testid="code-file-row"][data-file-path="workflow/nested.ts"]').dblclick()
  await files.locator('[data-testid="code-file-row"][data-file-path="root.ts"]').dblclick()
  await workflow.click()
  await expect(workflow).toHaveAttribute('aria-expanded', 'false')

  await page.locator('.code-file-editor-tab[title="workflow/nested.ts"]').click()
  await page.waitForTimeout(1_300)
  await expect(workflow).toHaveAttribute('aria-expanded', 'false')

  const pendingLoad = gate.blockNext('tree', 'pending')
  await openFileSearch(files)
  const search = files.getByPlaceholder('Search or path:line')
  await search.fill('pending/nested.ts:1')
  await search.press('Enter')
  await pendingLoad.started
  await filesTitle.click()
  pendingLoad.release()
  await expect(filesTitle).toHaveAttribute('aria-expanded', 'false')
  await filesTitle.click()

  const pending = files.locator('[data-testid="code-file-row"][data-file-path="pending"]')
  await expect(pending).toHaveAttribute('aria-expanded', 'false')
})

test('keeps the Files header seam opaque over scrolled file rows', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'opaque-files-sticky-seam')
  fs.mkdirSync(workspace, { recursive: true })
  for (let index = 0; index < 40; index += 1) {
    fs.writeFileSync(path.join(workspace, `file-${String(index).padStart(2, '0')}.ts`), `export const value = ${index}\n`)
  }

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const project = page.getByTestId('code-project-group').filter({
    has: page.locator('[data-agent-id]'),
  }).first()
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  await openFileSearch(files)
  const search = files.getByPlaceholder('Search or path:line')
  await search.fill('file-39.ts:1')
  await search.press('Enter')

  const openEditorsTitle = project.locator('.code-open-editors-title')
  await expect(openEditorsTitle).toBeVisible()
  if (await openEditorsTitle.getAttribute('aria-expanded') !== 'false') await openEditorsTitle.click()

  await project.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  })
  await settleLayout(page)

  // The opaque seam is decorative: it must not intercept drag/pointer targets
  // below it. Prove paint coverage separately from hit testing by changing the
  // underlying file row's paint while capturing the same seam pixels.
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.body.dataset.appearance = value
      document.documentElement.dataset.appearance = value
    }, appearance)
    const seam = await project.evaluate(element => {
      const filesHeader = element.querySelector<HTMLElement>('.code-files-header')!
      const headerBox = filesHeader.getBoundingClientRect()
      const underlay = document.elementFromPoint(headerBox.left + 40, headerBox.top - 1)
        ?.closest<HTMLElement>('[data-testid="code-file-row"]')
      if (!underlay) throw new Error('The seam fixture must have a file row directly underneath')
      underlay.dataset.seamUnderlay = 'true'
      underlay.style.backgroundColor = 'rgb(255, 0, 255)'
      return {
        pointerEvents: getComputedStyle(filesHeader, '::before').pointerEvents,
        clip: { x: headerBox.left + 2, y: headerBox.top - 2, width: headerBox.width - 4, height: 2 },
      }
    })
    expect(seam.pointerEvents).toBe('none')
    await settleLayout(page)
    const paintedUnderlay = await page.screenshot({ clip: seam.clip, animations: 'disabled' })
    const underlay = project.locator('[data-seam-underlay="true"]')
    await underlay.evaluate(element => { element.style.visibility = 'hidden' })
    await settleLayout(page)
    const hiddenUnderlay = await page.screenshot({ clip: seam.clip, animations: 'disabled' })
    expect(paintedUnderlay.equals(hiddenUnderlay), `${appearance} seam must fully cover file-row paint`).toBe(true)
    await underlay.evaluate(element => {
      element.style.removeProperty('visibility')
      element.style.removeProperty('background-color')
      delete element.dataset.seamUnderlay
    })
  }
})

test('does not pin a collapsed root sibling above root files', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'collapsed-root-sibling')
  fs.mkdirSync(path.join(workspace, 'tests'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'tests', 'fixture.ts'), 'export const fixture = true\n')
  for (let index = 0; index < 30; index += 1) {
    fs.writeFileSync(path.join(workspace, `root-${String(index).padStart(2, '0')}.ts`), `export const value${index} = ${index}\n`)
  }

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()

  const testsDirectory = files.locator('[data-testid="code-file-row"][data-file-path="tests"]')
  await expect(testsDirectory).toHaveAttribute('aria-expanded', 'false')
  const tree = files.locator('[role="tree"]')
  await tree.focus()
  await page.keyboard.press('End')
  const lastRootFile = files.locator('[data-testid="code-file-row"][data-file-path="root-29.ts"]')
  await expect(lastRootFile).toHaveClass(/selected/)
  await scrollFileRowIntoProjectRange(lastRootFile)
  await tree.focus()
  await page.keyboard.press('Home')
  await expect(testsDirectory).toHaveAttribute('aria-expanded', 'false')
})

test('keeps a deeply scrolled directory anchored while pointer expansion loads its children', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'stable-pointer-directory-expansion')
  for (let index = 0; index < 120; index += 1) {
    fs.mkdirSync(path.join(workspace, `module-${String(index).padStart(3, '0')}`), { recursive: true })
  }
  for (let index = 0; index < 40; index += 1) {
    fs.mkdirSync(path.join(workspace, `zz-tail-${String(index).padStart(2, '0')}`), { recursive: true })
  }
  for (let index = 0; index < 13; index += 1) {
    fs.mkdirSync(path.join(workspace, 'velox', `child-${String(index).padStart(2, '0')}`), { recursive: true })
  }
  for (let index = 0; index < 12; index += 1) {
    fs.writeFileSync(path.join(workspace, 'velox', 'child-12', `nested-${String(index).padStart(2, '0')}.ts`), `export const nested${index} = true\n`)
  }
  fs.writeFileSync(path.join(workspace, 'velox', 'fixture.ts'), 'export const fixture = true\n')

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()

  await expect(files.locator('[data-file-path="module-000"]')).toBeVisible()
  const tree = files.locator('[role="tree"]')
  await tree.focus()
  await page.keyboard.press('End')
  await expect(files.locator('[data-file-path="zz-tail-39"]')).toHaveClass(/selected/)
  for (let index = 0; index < 40; index += 1) await page.keyboard.press('ArrowUp')
  const velox = files.locator('[data-testid="code-file-row"][data-file-path="velox"]')
  await expect(velox).toHaveClass(/selected/)
  await scrollFileRowIntoProjectRange(velox)
  await page.evaluate(() => {
    const testWindow = window as Window & { __fileTreeScrollIntoViewPaths?: string[] }
    testWindow.__fileTreeScrollIntoViewPaths = []
    const originalScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (...args) {
      if (this instanceof HTMLElement && this.dataset.filePath) {
        testWindow.__fileTreeScrollIntoViewPaths?.push(this.dataset.filePath)
      }
      return originalScrollIntoView.apply(this, args)
    }
  })
  const readAnchor = () => velox.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    return {
      rowTop: element.getBoundingClientRect().top,
      scrollTop: scroller?.scrollTop ?? -1,
    }
  })

  await velox.click()
  await expect(velox).toHaveAttribute('aria-expanded', 'true')
  await expect(files.locator('[data-file-path="velox/child-00"] .code-file-name')).toBeVisible()
  await expect(files.locator('[data-file-path="velox/fixture.ts"] .code-file-name')).toBeVisible()
  const readSameDepthLabelLeft = () => files.evaluate(element => {
    const directoryName = element.querySelector<HTMLElement>('[data-file-path="velox/child-00"] .code-file-name')
    const fileName = element.querySelector<HTMLElement>('[data-file-path="velox/fixture.ts"] .code-file-name')
    if (!directoryName || !fileName) throw new Error('Same-depth file tree labels are missing')
    return [directoryName.getBoundingClientRect().left, fileName.getBoundingClientRect().left]
  })
  const sameDepthLabelLeft = await readSameDepthLabelLeft()
  expect(Math.abs(sameDepthLabelLeft[0] - sameDepthLabelLeft[1])).toBeLessThanOrEqual(1)
  const desktopViewport = page.viewportSize()
  await page.setViewportSize({ width: 720, height: 900 })
  await expect(page.locator('body')).toHaveClass(/code-compact-layout/)
  await page.getByTestId('code-mobile-menu').click()
  await expect(page.getByTestId('code-mobile-sidebar-backdrop')).toBeVisible()
  const compactFileName = files.locator('[data-file-path="velox/fixture.ts"] .code-file-name')
  await expect(compactFileName).toBeVisible()
  await expect.poll(() => files.locator('[data-file-path="velox/fixture.ts"] .code-file-label')
    .evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(100)
  expect(await compactFileName.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  const compactSameDepthLabelLeft = await readSameDepthLabelLeft()
  expect(Math.abs(compactSameDepthLabelLeft[0] - compactSameDepthLabelLeft[1])).toBeLessThanOrEqual(1)
  if (desktopViewport) await page.setViewportSize(desktopViewport)
  await expect(page.locator('body')).not.toHaveClass(/code-compact-layout/)
  await settleLayout(page)
  const intentionalScrollTop = await velox.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (!scroller) return -1
    scroller.scrollTop = Math.max(0, scroller.scrollTop - 48)
    return scroller.scrollTop
  })
  await expect.poll(async () => Math.abs((await readAnchor()).scrollTop - intentionalScrollTop))
    .toBeLessThanOrEqual(1)

  await scrollFileRowIntoProjectRange(velox)
  let previousAnchor = await readAnchor()
  for (const expanded of ['false', 'true']) {
    await velox.click()
    await expect(velox).toHaveAttribute('aria-expanded', expanded)
    await settleLayout(page)
    const nextAnchor = await readAnchor()
    expect(Math.abs(nextAnchor.scrollTop - previousAnchor.scrollTop)).toBeLessThanOrEqual(1)
    expect(Math.abs(nextAnchor.rowTop - previousAnchor.rowTop)).toBeLessThanOrEqual(1)
    previousAnchor = nextAnchor
  }
  for (const expanded of ['false', 'true']) {
    await page.keyboard.press('Enter')
    await expect(velox).toHaveAttribute('aria-expanded', expanded)
    await settleLayout(page)
    const nextAnchor = await readAnchor()
    expect(Math.abs(nextAnchor.scrollTop - previousAnchor.scrollTop)).toBeLessThanOrEqual(1)
    expect(Math.abs(nextAnchor.rowTop - previousAnchor.rowTop)).toBeLessThanOrEqual(1)
    previousAnchor = nextAnchor
  }
  for (const expanded of ['false', 'true']) {
    await page.keyboard.press('Space')
    await expect(velox).toHaveAttribute('aria-expanded', expanded)
    await settleLayout(page)
    const nextAnchor = await readAnchor()
    expect(Math.abs(nextAnchor.scrollTop - previousAnchor.scrollTop)).toBeLessThanOrEqual(1)
    expect(Math.abs(nextAnchor.rowTop - previousAnchor.rowTop)).toBeLessThanOrEqual(1)
    previousAnchor = nextAnchor
  }
  await page.keyboard.press('ArrowLeft')
  await expect(velox).toHaveAttribute('aria-expanded', 'false')
  let nextAnchor = await readAnchor()
  expect(Math.abs(nextAnchor.scrollTop - previousAnchor.scrollTop)).toBeLessThanOrEqual(1)
  expect(Math.abs(nextAnchor.rowTop - previousAnchor.rowTop)).toBeLessThanOrEqual(1)
  previousAnchor = nextAnchor
  await page.keyboard.press('ArrowRight')
  await expect(velox).toHaveAttribute('aria-expanded', 'true')
  await settleLayout(page)
  nextAnchor = await readAnchor()
  expect(Math.abs(nextAnchor.scrollTop - previousAnchor.scrollTop)).toBeLessThanOrEqual(1)
  expect(Math.abs(nextAnchor.rowTop - previousAnchor.rowTop)).toBeLessThanOrEqual(1)
  const nestedDirectory = files.locator('[data-testid="code-file-row"][data-file-path="velox/child-12"]')
  await scrollFileRowIntoProjectRange(nestedDirectory)
  await settleLayout(page)
  const nestedAnchor = await nestedDirectory.evaluate(element => ({
    rowTop: element.getBoundingClientRect().top,
    scrollTop: element.closest<HTMLElement>('.code-project-list')?.scrollTop ?? -1,
  }))
  await nestedDirectory.click()
  await expect(nestedDirectory).toHaveAttribute('aria-expanded', 'true')
  await settleLayout(page)
  const expandedNestedAnchor = await nestedDirectory.evaluate(element => ({
    rowTop: element.getBoundingClientRect().top,
    scrollTop: element.closest<HTMLElement>('.code-project-list')?.scrollTop ?? -1,
  }))
  expect(Math.abs(expandedNestedAnchor.scrollTop - nestedAnchor.scrollTop)).toBeLessThanOrEqual(1)
  expect(Math.abs(expandedNestedAnchor.rowTop - nestedAnchor.rowTop)).toBeLessThanOrEqual(1)
  const revealedPaths = await page.evaluate(() => (
    (window as Window & { __fileTreeScrollIntoViewPaths?: string[] }).__fileTreeScrollIntoViewPaths ?? []
  ))
  expect(revealedPaths).not.toContain('velox')
  expect(revealedPaths).not.toContain('velox/child-12')
})

test('continues first expansion through a bounded compact directory chain', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'compact-directory-first-expansion')
  const terminalDirectory = path.join(workspace, 'chain', 'level-one', 'level-two')
  fs.mkdirSync(terminalDirectory, { recursive: true })
  fs.writeFileSync(path.join(terminalDirectory, 'first.ts'), 'export const first = true\n')
  fs.writeFileSync(path.join(terminalDirectory, 'second.ts'), 'export const second = true\n')
  fs.writeFileSync(path.join(workspace, 'README.md'), '# compact directory fixture\n')
  fs.symlinkSync('chain', path.join(workspace, 'linked-chain'))
  const boundedDirectoryPaths = ['bounded']
  let boundedDirectory = path.join(workspace, boundedDirectoryPaths[0])
  for (let depth = 0; depth < 14; depth += 1) {
    boundedDirectoryPaths.push(`${boundedDirectoryPaths[boundedDirectoryPaths.length - 1]}/level-${depth}`)
    boundedDirectory = path.join(boundedDirectory, `level-${depth}`)
  }
  fs.mkdirSync(boundedDirectory, { recursive: true })
  fs.writeFileSync(path.join(boundedDirectory, 'terminal.ts'), 'export const terminal = true\n')

  const loadedDirectoryPaths: string[] = []
  observeWorkspaceOperations(page, (operation, filePath) => {
    if (operation === 'tree') loadedDirectoryPaths.push(filePath)
  })

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()

  await files.locator('[data-testid="code-file-row"][data-file-path="chain"]').click()
  const compactedDirectory = files.locator(
    '[data-testid="code-file-row"][data-file-path="chain/level-one/level-two"]'
  )
  await expect(compactedDirectory).toBeVisible()
  await expect(compactedDirectory.locator('.code-file-name')).toHaveText('chain/level-one/level-two')
  await expect(compactedDirectory).toHaveAttribute('aria-expanded', 'true')
  await expect(files.locator('[data-file-path="chain/level-one/level-two/first.ts"]')).toBeVisible()
  await expect(files.locator('[data-file-path="chain/level-one/level-two/second.ts"]')).toBeVisible()
  await expect.poll(() => Array.from(new Set(
    loadedDirectoryPaths.filter(directoryPath => directoryPath.startsWith('chain'))
  ))).toEqual(['chain', 'chain/level-one', 'chain/level-one/level-two'])

  await compactedDirectory.click()
  await expect(compactedDirectory).toHaveAttribute('aria-expanded', 'false')
  await expect(files.locator('[data-file-path="chain/level-one/level-two/first.ts"]')).toHaveCount(0)
  await expect(compactedDirectory).toHaveAttribute('aria-expanded', 'false')

  const linkedDirectory = files.locator('[data-testid="code-file-row"][data-file-path="linked-chain"]')
  await linkedDirectory.click()
  await expect(linkedDirectory).toHaveAttribute('aria-expanded', 'true')
  await expect(files.locator('[data-file-path="linked-chain/level-one"]')).toBeVisible()
  await expect.poll(() => loadedDirectoryPaths.includes('linked-chain')).toBe(true)
  expect(loadedDirectoryPaths.some(directoryPath => directoryPath.startsWith('linked-chain/'))).toBe(false)

  await files.locator('[data-testid="code-file-row"][data-file-path="bounded"]').click()
  await expect.poll(() => new Set(
    loadedDirectoryPaths.filter(directoryPath => directoryPath === 'bounded' || directoryPath.startsWith('bounded/'))
  ).size).toBe(12)
  const deepestVisiblePath = boundedDirectoryPaths[12]
  const boundedCompactedDirectory = files.locator(
    `[data-testid="code-file-row"][data-file-path="${deepestVisiblePath}"]`
  )
  await expect(boundedCompactedDirectory).toBeVisible()
  await expect(boundedCompactedDirectory).toHaveAttribute('aria-expanded', 'false')
  expect(loadedDirectoryPaths).not.toContain(deepestVisiblePath)
  await expect(files.locator(`[data-file-path="${boundedDirectoryPaths[14]}/terminal.ts"]`)).toHaveCount(0)
})

test('keeps file row slots stable for rename, links, statuses, loading, and compact layout', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'stable-file-row-slots')
  const externalSharedDir = path.join(workspaceRoot, 'shared-external-project')
  fs.mkdirSync(path.join(workspace, 'folder'), { recursive: true })
  fs.mkdirSync(externalSharedDir, { recursive: true })
  fs.writeFileSync(path.join(externalSharedDir, 'config.toml'), 'model = "gpt-5"\n')
  fs.writeFileSync(path.join(workspace, 'folder', 'child.ts'), 'export const child = true\n')
  fs.writeFileSync(path.join(workspace, 'regular.ts'), 'export const regular = true\n')
  fs.writeFileSync(path.join(workspace, 'target-a.ts'), 'export const target = "a"\n')
  fs.writeFileSync(path.join(workspace, 'target-b.ts'), 'export const target = "b"\n')
  fs.symlinkSync('target-a.ts', path.join(workspace, 'linked.ts'))
  execFileSync('git', ['init', '-q'], { cwd: workspace })
  execFileSync('git', ['config', 'user.email', 'farming@example.test'], { cwd: workspace })
  execFileSync('git', ['config', 'user.name', 'Farming Test'], { cwd: workspace })
  execFileSync('git', ['add', '.'], { cwd: workspace })
  execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: workspace })
  fs.unlinkSync(path.join(workspace, 'linked.ts'))
  fs.symlinkSync('target-b.ts', path.join(workspace, 'linked.ts'))
  fs.symlinkSync(path.join(externalSharedDir, 'config.toml'), path.join(workspace, 'external-config.toml'))

  const workspaceGate = await installWorkspaceRequestGate(page)
  const externalAgentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace: externalSharedDir },
  })
  const { agentId: externalAgentId } = await externalAgentResponse.json() as { agentId: string }

  await openFarming(page)
  await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${externalAgentId}"]`)).toBeVisible()
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-project-group').filter({ hasText: 'stable-file-row-slots' }).getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()

  const folderRow = files.locator('[data-testid="code-file-row"][data-file-path="folder"]')
  const folderLoad = workspaceGate.blockNext('tree', 'folder')
  await folderRow.click()
  await folderLoad.started
  await expect(folderRow).toHaveClass(/loading/)
  const loadingChevron = folderRow.locator('.code-file-chevron')
  await expect(loadingChevron).toHaveClass(/loading/)
  await expect.poll(() => loadingChevron.evaluate(element => (
    getComputedStyle(element, '::before').content
  ))).toBe('""')
  await folderRow.click()
  await expect(folderRow).toHaveAttribute('aria-expanded', 'false')
  await expect(folderRow).not.toHaveClass(/loading/)
  await expect(folderRow).toHaveAttribute('aria-expanded', 'false')
  folderLoad.release()

  const linkedRow = files.locator('[data-testid="code-file-row"][data-file-path="linked.ts"]')
  await expect(linkedRow.locator('.code-file-git-status')).toHaveText('M')
  await expect(linkedRow).toHaveAttribute('title', /Symbolic link → .*target-b\.ts$/)
  await expect(linkedRow.locator('.code-file-symbolic-link-arrow')).toBeVisible()
  await expect(linkedRow.locator('.code-file-symbolic-link-lock')).toHaveCount(0)

  const externalLinkedRow = files.locator('[data-testid="code-file-row"][data-file-path="external-config.toml"]')
  await expect(externalLinkedRow).toHaveClass(/symbolic-link/)
  await expect(externalLinkedRow).toHaveClass(/external-link/)
  await expect(externalLinkedRow).toHaveClass(/read-only/)
  await expect(externalLinkedRow.locator('.code-file-symbolic-link-arrow')).toBeVisible()
  await expect(externalLinkedRow.locator('.code-file-symbolic-link-lock')).toBeVisible()
  await expect(externalLinkedRow).toHaveAttribute(
    'title',
    /Symbolic link → .*config\.toml\nRead-only: link target is outside the current project/,
  )

  const assertStableSlots = async () => {
    const geometry = await linkedRow.evaluate(element => {
      const rowRect = element.getBoundingClientRect()
      const frameRect = element.closest<HTMLElement>('.code-file-tree-row-frame')?.getBoundingClientRect()
      const label = element.querySelector('.code-file-label')
      const trailing = element.querySelector('.code-file-trailing')
      return {
        childCount: element.children.length,
        frameHeight: frameRect?.height ?? 0,
        rowHeight: rowRect.height,
        childrenInsideRow: Array.from(element.children).every(child => {
          const rect = child.getBoundingClientRect()
          return rect.top >= rowRect.top - 1 && rect.bottom <= rowRect.bottom + 1
        }),
        symbolicLinkInLabel: Boolean(label?.querySelector('.code-file-symbolic-link')),
        gitStatusInTrailing: Boolean(trailing?.querySelector('.code-file-git-status')),
      }
    })
    expect(geometry.childCount).toBe(3)
    expect(Math.abs(geometry.rowHeight - geometry.frameHeight)).toBeLessThanOrEqual(1)
    expect(geometry.childrenInsideRow).toBe(true)
    expect(geometry.symbolicLinkInLabel).toBe(true)
    expect(geometry.gitStatusInTrailing).toBe(true)
  }
  await assertStableSlots()

  const assertRenameKeepsLabelOrigin = async (row: Locator) => {
    const actions = row.locator('.code-file-row-actions')
    if (await actions.isVisible()) await actions.click()
    else await row.click({ button: 'right' })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Rename' }).click()
    const renameInput = row.getByTestId('code-file-operation-input')
    await expect(renameInput).toBeFocused()
    const renameGeometry = await row.evaluate(element => {
      const leading = element.querySelector<HTMLElement>('.code-file-chevron, .code-file-type-icon')
      const input = element.querySelector<HTMLElement>('[data-testid="code-file-operation-input"]')
      const rowStyle = getComputedStyle(element)
      const rowRect = element.getBoundingClientRect()
      const inputRect = input?.getBoundingClientRect()
      const gap = Number.parseFloat(rowStyle.columnGap) || 0
      return {
        expected: (leading?.getBoundingClientRect().right ?? 0) + gap,
        expectedRight: rowRect.right - (Number.parseFloat(rowStyle.paddingRight) || 0),
        input: inputRect?.left ?? -1,
        inputRight: inputRect?.right ?? -1,
        inputWidth: inputRect?.width ?? 0,
        rowWidth: rowRect.width,
        verticallyCentered: inputRect
          ? Math.abs((inputRect.top + inputRect.bottom) / 2 - (rowRect.top + rowRect.bottom) / 2) <= 1
          : false,
      }
    })
    expect(Math.abs(renameGeometry.input - renameGeometry.expected)).toBeLessThanOrEqual(1)
    expect(Math.abs(renameGeometry.inputRight - renameGeometry.expectedRight)).toBeLessThanOrEqual(1)
    expect(renameGeometry.inputWidth).toBeGreaterThan(renameGeometry.rowWidth * 0.6)
    expect(renameGeometry.verticallyCentered).toBe(true)
    await renameInput.press('Escape')
    await expect(renameInput).toHaveCount(0)
  }
  const regularRow = files.locator('[data-testid="code-file-row"][data-file-path="regular.ts"]')
  await assertRenameKeepsLabelOrigin(regularRow)
  await assertRenameKeepsLabelOrigin(folderRow)

  await expect(folderRow).toHaveAttribute('aria-expanded', 'false')
  await folderRow.click()
  await expect(folderRow).toHaveAttribute('aria-expanded', 'true')
  const deepFileRow = files.locator('[data-testid="code-file-row"][data-file-path="folder/child.ts"]')
  await expect(deepFileRow).toBeVisible()
  await expect.poll(() => deepFileRow.evaluate(element => (
    Number.parseFloat(getComputedStyle(element).getPropertyValue('--file-depth'))
  ))).toBeGreaterThan(0)

  await page.evaluate(() => {
    const testWindow = window as Window & {
      __fileTreeHorizontalSamples?: Array<{
        documentLeft: number
        projectLeft: number
        projectScrollLeft: number
        treeLeft: number
      }>
      __fileTreeHorizontalSamplingDone?: boolean
      __fileTreeScrollIntoViewPaths?: string[]
    }
    testWindow.__fileTreeHorizontalSamples = []
    testWindow.__fileTreeHorizontalSamplingDone = false
    testWindow.__fileTreeScrollIntoViewPaths = []
    const originalScrollIntoView = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (...args) {
      if (this instanceof HTMLElement && this.dataset.filePath) {
        testWindow.__fileTreeScrollIntoViewPaths?.push(this.dataset.filePath)
      }
      return originalScrollIntoView.apply(this, args)
    }
    let frames = 0
    const sample = () => {
      const project = document.querySelector<HTMLElement>('.code-project-list')
      const tree = document.querySelector<HTMLElement>('.code-file-tree')
      if (project && tree) {
        testWindow.__fileTreeHorizontalSamples?.push({
          documentLeft: document.scrollingElement?.scrollLeft ?? 0,
          projectLeft: project.getBoundingClientRect().left,
          projectScrollLeft: project.scrollLeft,
          treeLeft: tree.getBoundingClientRect().left,
        })
      }
      frames += 1
      if (frames < 48) requestAnimationFrame(sample)
      else testWindow.__fileTreeHorizontalSamplingDone = true
    }
    requestAnimationFrame(sample)
  })
  await deepFileRow.click()
  await expect.poll(() => page.evaluate(() => (
    window.__farmingFileEditorTest?.getFocusEditorRequestId() ?? null
  ))).toBeGreaterThan(0)
  await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
  await expect.poll(() => page.evaluate(() => (
    (window as typeof window & { __fileTreeHorizontalSamplingDone?: boolean })
      .__fileTreeHorizontalSamplingDone === true
  ))).toBe(true)
  const pointerOpenStability = await page.evaluate(() => {
    const testWindow = window as Window & {
      __fileTreeHorizontalSamples?: Array<{
        documentLeft: number
        projectLeft: number
        projectScrollLeft: number
        treeLeft: number
      }>
      __fileTreeScrollIntoViewPaths?: string[]
    }
    const samples = testWindow.__fileTreeHorizontalSamples ?? []
    const spread = (values: number[]) => values.length > 0 ? Math.max(...values) - Math.min(...values) : Infinity
    return {
      calls: testWindow.__fileTreeScrollIntoViewPaths ?? [],
      documentLeft: spread(samples.map(sample => sample.documentLeft)),
      projectLeft: spread(samples.map(sample => sample.projectLeft)),
      projectScrollLeft: spread(samples.map(sample => sample.projectScrollLeft)),
      treeLeft: spread(samples.map(sample => sample.treeLeft)),
    }
  })
  expect(pointerOpenStability.calls).toEqual([])
  expect(pointerOpenStability.documentLeft).toBeLessThanOrEqual(0.5)
  expect(pointerOpenStability.projectLeft).toBeLessThanOrEqual(0.5)
  expect(pointerOpenStability.projectScrollLeft).toBeLessThanOrEqual(0.5)
  expect(pointerOpenStability.treeLeft).toBeLessThanOrEqual(0.5)
  await page.keyboard.insertText('replacement from editor focus')
  await expect.poll(() => page.evaluate(() => window.__farmingFileEditorTest?.getValue()))
    .toContain('replacement from editor focus')

  const slowRead = workspaceGate.blockNext('read-file', 'target-a.ts')
  const slowFileRow = files.locator('[data-testid="code-file-row"][data-file-path="target-a.ts"]')
  const latestFileRow = files.locator('[data-testid="code-file-row"][data-file-path="target-b.ts"]')
  await slowFileRow.click()
  await slowRead.started
  await latestFileRow.click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { name: /target-b\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
  const latestFocusRequestId = await page.evaluate(() => window.__farmingFileEditorTest?.getFocusEditorRequestId() ?? null)
  expect(latestFocusRequestId).not.toBeNull()
  await expect.poll(() => page.getByTestId('code-file-editor').getByRole('tab', { name: /target-b\.ts/ })
    .getAttribute('aria-selected')).toBe('true')
  await expect.poll(() => page.evaluate(() => window.__farmingFileEditorTest?.getFocusEditorRequestId() ?? null))
    .toBe(latestFocusRequestId)
  await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
  slowRead.release()

  let repeatedProjectMounts = 0
  const countRepeatedProjectMounts = (request: { url(): string }) => {
    if (new URL(request.url()).pathname.endsWith('/api/projects/mount')) repeatedProjectMounts += 1
  }
  page.on('request', countRepeatedProjectMounts)
  await slowFileRow.click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { name: /target-a\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await latestFileRow.click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { name: /target-b\.ts/ })).toHaveAttribute('aria-selected', 'true')
  expect(repeatedProjectMounts).toBe(0)
  await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
  page.off('request', countRepeatedProjectMounts)

  await page.setViewportSize({ width: 720, height: 900 })
  await expect(page.locator('body')).toHaveClass(/code-compact-layout/)
  await page.getByTestId('code-mobile-back').click()
  await page.getByTestId('code-mobile-menu').click()
  await expect(page.getByTestId('code-mobile-sidebar-backdrop')).toBeVisible()
  await expect(linkedRow).toBeVisible()
  await assertStableSlots()
  await assertRenameKeepsLabelOrigin(regularRow)

  await page.setViewportSize({ width: 1280, height: 900 })
  await externalLinkedRow.click()
  await expect(page.getByTestId('code-file-editor-readonly-badge')).toHaveText(
    'Read-only: link target is outside the current project',
  )
})

test('keeps directory mutations and keyboard file operations authoritative', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'file-operation-authority')
  fs.mkdirSync(path.join(workspace, 'rename-parent', 'child'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'rename-parent', 'root.ts'), 'export const root = true\n')
  fs.writeFileSync(path.join(workspace, 'rename-parent', 'child', 'one.ts'), 'export const one = true\n')
  fs.mkdirSync(path.join(workspace, 'delete-parent', 'deep'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'delete-parent', 'keep.ts'), 'export const keep = true\n')
  fs.writeFileSync(path.join(workspace, 'delete-parent', 'deep', 'remove.ts'), 'export const remove = true\n')
  fs.mkdirSync(path.join(workspace, 'keyboard'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'keyboard', 'alpha.ts'), 'export const alpha = true\n')
  fs.writeFileSync(path.join(workspace, 'keyboard', 'beta.ts'), 'export const beta = true\n')

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const tree = files.locator('[role="tree"]')

  const renameParent = files.locator('[data-testid="code-file-row"][data-file-path="rename-parent"]')
  await renameParent.click()
  const renameChild = files.locator('[data-testid="code-file-row"][data-file-path="rename-parent/child"]')
  await renameChild.click()
  const renamedOpenFile = files.locator('[data-testid="code-file-row"][data-file-path="rename-parent/child/one.ts"]')
  await renamedOpenFile.click()
  await expect(page.locator('.code-file-editor-tab[title="rename-parent/child/one.ts"]')).toHaveAttribute('aria-selected', 'true')
  await renameParent.click({ button: 'right' })
  await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Rename' }).click()
  const directoryRenameInput = renameParent.getByTestId('code-file-operation-input')
  await directoryRenameInput.fill('moved-parent')
  await directoryRenameInput.press('Enter')
  const movedParent = files.locator('[data-testid="code-file-row"][data-file-path="moved-parent"]')
  await expect(movedParent).toBeVisible()
  await expect(files.locator('[data-testid="code-file-row"][data-file-path="moved-parent/child/one.ts"]')).toBeVisible()
  await expect(page.locator('.code-file-editor-tab[title="moved-parent/child/one.ts"]')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => fs.existsSync(path.join(workspace, 'moved-parent', 'child', 'one.ts'))).toBe(true)
  expect(fs.existsSync(path.join(workspace, 'rename-parent'))).toBe(false)

  const deleteParent = files.locator('[data-testid="code-file-row"][data-file-path="delete-parent"]')
  await deleteParent.click()
  const deleteDeep = files.locator('[data-testid="code-file-row"][data-file-path="delete-parent/deep"]')
  await deleteDeep.click()
  const deleteOpenFile = files.locator('[data-testid="code-file-row"][data-file-path="delete-parent/deep/remove.ts"]')
  await deleteOpenFile.click()
  await expect(page.locator('.code-file-editor-tab[title="delete-parent/deep/remove.ts"]')).toHaveAttribute('aria-selected', 'true')
  await deleteParent.scrollIntoViewIfNeeded()
  await deleteParent.click({ button: 'right' })
  await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByTestId('code-file-operation-dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(deleteParent).toHaveCount(0)
  await expect(page.locator('.code-file-editor-tab[title="delete-parent/deep/remove.ts"]')).toHaveCount(0)
  await expect.poll(() => fs.existsSync(path.join(workspace, 'delete-parent'))).toBe(false)

  const keyboardDirectory = files.locator('[data-testid="code-file-row"][data-file-path="keyboard"]')
  await tree.focus()
  await expect(tree).toBeFocused()
  await page.keyboard.press('Home')
  await expect(keyboardDirectory).toHaveClass(/selected/)
  await page.keyboard.press('ArrowRight')
  await expect(keyboardDirectory).toHaveAttribute('aria-expanded', 'true')
  const alphaRow = files.locator('[data-testid="code-file-row"][data-file-path="keyboard/alpha.ts"]')
  await expect(alphaRow).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(alphaRow).toHaveClass(/selected/)
  await page.keyboard.press('Enter')
  await expect(page.locator('.code-file-editor-tab[title="keyboard/alpha.ts"]')).toHaveAttribute('aria-selected', 'true')
  await expect(tree).toBeFocused()

  await page.keyboard.press('Shift+F10')
  const keyboardMenu = page.getByTestId('code-file-context-menu')
  await expect(keyboardMenu).toBeVisible()
  await expect(keyboardMenu.getByRole('menuitem', { name: 'New File' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tree).toBeFocused()
  await page.keyboard.press('F2')
  const keyboardRenameInput = alphaRow.getByTestId('code-file-operation-input')
  await expect(keyboardRenameInput).toBeFocused()
  await keyboardRenameInput.fill('gamma.ts')
  await keyboardRenameInput.press('Enter')
  const gammaRow = files.locator('[data-testid="code-file-row"][data-file-path="keyboard/gamma.ts"]')
  await expect(gammaRow).toBeVisible()
  await expect(page.locator('.code-file-editor-tab[title="keyboard/gamma.ts"]')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => fs.existsSync(path.join(workspace, 'keyboard', 'gamma.ts'))).toBe(true)

  await expect(gammaRow).toHaveClass(/selected/)
  await expect(tree).toBeFocused()
  await page.keyboard.press('Delete')
  const keyboardDeleteDialog = page.getByTestId('code-file-operation-dialog')
  await expect(keyboardDeleteDialog).toContainText('keyboard/gamma.ts')
  const keyboardCancelDelete = keyboardDeleteDialog.getByRole('button', { name: 'Cancel' })
  await expect(keyboardCancelDelete).toBeFocused()
  await keyboardCancelDelete.press('Enter')
  await expect(gammaRow).toBeVisible()
  await expect(tree).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(keyboardCancelDelete).toBeFocused()
  await page.keyboard.press('Tab')
  const keyboardConfirmDelete = keyboardDeleteDialog.getByRole('button', { name: 'Delete' })
  await expect(keyboardConfirmDelete).toBeFocused()
  await keyboardConfirmDelete.press('Enter')
  await expect(gammaRow).toHaveCount(0)
  await expect(page.locator('.code-file-editor-tab[title="keyboard/gamma.ts"]')).toHaveCount(0)
  await expect.poll(() => fs.existsSync(path.join(workspace, 'keyboard', 'gamma.ts'))).toBe(false)
})

test('keeps file operation states distinguishable across light, dark, and paper', async ({ page, workspaceRoot }, testInfo) => {
  const evidence = createAcceptanceEvidence(FILE_OPERATION_AUDIT_DIR, {
    manifestFileName: 'manifest-file-operation-visual-audit.json',
  })
  const workspace = path.join(workspaceRoot, 'file-operation-appearance')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, '.gitignore'), '*.ignored\n')
  fs.writeFileSync(path.join(workspace, 'normal.txt'), 'normal file\n')
  fs.writeFileSync(path.join(workspace, 'hidden.ignored'), 'ignored file\n')
  execFileSync('git', ['init', '-q'], { cwd: workspace })
  execFileSync('git', ['config', 'user.email', 'farming@example.test'], { cwd: workspace })
  execFileSync('git', ['config', 'user.name', 'Farming Test'], { cwd: workspace })
  execFileSync('git', ['add', '.'], { cwd: workspace })
  execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: workspace })

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const normalRow = files.locator('[data-testid="code-file-row"][data-file-path="normal.txt"]')
  const ignoredRow = files.locator('[data-testid="code-file-row"][data-file-path="hidden.ignored"]')
  await expect(ignoredRow).toHaveClass(/ignored/)

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.locator('body').evaluate((body, value) => {
      body.dataset.appearance = value
    }, appearance)
    await normalRow.click({ button: 'right' })
    const menu = page.getByTestId('code-file-context-menu')
    const refreshItem = menu.getByRole('menuitem', { name: 'Refresh' })
    const restingMenuItemBackground = await refreshItem.evaluate(element => getComputedStyle(element).backgroundColor)
    await refreshItem.hover()
    const hoveredMenuItemBackground = await refreshItem.evaluate(element => getComputedStyle(element).backgroundColor)
    expect(hoveredMenuItemBackground).not.toBe(restingMenuItemBackground)
    const menuBounds = await menu.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }
    })
    expect(menuBounds.left).toBeGreaterThanOrEqual(0)
    expect(menuBounds.top).toBeGreaterThanOrEqual(0)
    expect(menuBounds.right).toBeLessThanOrEqual(menuBounds.viewportWidth)
    expect(menuBounds.bottom).toBeLessThanOrEqual(menuBounds.viewportHeight)
    await captureFileOperationAudit(
      evidence,
      page,
      testInfo,
      `${appearance}-file-menu.png`,
      appearance,
      'Files context menu on a selected file',
      menu,
      'code-file-context-menu',
      { target: menu },
    )

    await menu.getByRole('menuitem', { name: 'Rename' }).click()
    const renameInput = normalRow.getByTestId('code-file-operation-input')
    await expect(renameInput).toBeFocused()
    const palette = await files.evaluate(element => {
      const normal = element.querySelector<HTMLElement>('[data-file-path="normal.txt"]')
      const ignored = element.querySelector<HTMLElement>('[data-file-path="hidden.ignored"]')
      const input = normal?.querySelector<HTMLInputElement>('[data-testid="code-file-operation-input"]')
      if (!normal || !ignored || !input) return null
      return {
        normalColor: getComputedStyle(normal).color,
        ignoredColor: getComputedStyle(ignored).color,
        rowBackground: getComputedStyle(normal).backgroundColor,
        inputBackground: getComputedStyle(input).backgroundColor,
      }
    })
    expect(palette).not.toBeNull()
    expect(palette?.ignoredColor).not.toBe(palette?.normalColor)
    expect(palette?.inputBackground).not.toBe(palette?.rowBackground)
    await captureFileOperationAudit(
      evidence,
      page,
      testInfo,
      `${appearance}-file-rename.png`,
      appearance,
      'Files inline rename input',
      renameInput,
      'code-file-operation-input',
      { target: page.locator('.code-sidebar') },
    )
    await renameInput.press('Escape')
    await expect(renameInput).toHaveCount(0)
  }
})

test('copies relative and absolute file and directory paths when the Clipboard API is unavailable', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'copy-relative-path')
  fs.mkdirSync(path.join(workspace, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'root-file.txt'), 'copy me\n')

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    })
    document.execCommand = command => {
      if (command !== 'copy') return false
      const activeElement = document.activeElement
      ;(window as Window & { __farmingFallbackCopyText?: string }).__farmingFallbackCopyText =
        activeElement instanceof HTMLTextAreaElement ? activeElement.value : ''
      return true
    }
  })

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const menu = page.getByTestId('code-file-context-menu')
  const copyPath = async (filePath: string, kind: 'Relative' | 'Absolute') => {
    const row = files.locator(`[data-testid="code-file-row"][data-file-path="${filePath}"]`)
    await row.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: `Copy ${kind} Path` }).click()
    await expect(menu).toHaveCount(0)
    await expect(files.getByTestId('code-file-open-error')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => (
      window as Window & { __farmingFallbackCopyText?: string }
    ).__farmingFallbackCopyText)).toBe(kind === 'Absolute' ? path.join(workspace, filePath) : filePath)
  }

  for (const target of ['root-file.txt', 'nested']) {
    await copyPath(target, 'Relative')
    await copyPath(target, 'Absolute')
  }
})

test('completes file-menu copy, share, and refresh actions with focus recovery', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'file-menu-utility-actions')
  fs.mkdirSync(path.join(workspace, 'nested'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'nested', 'fixture.txt'), 'file menu fixture\n')
  const shareTargets: Array<{
    kind?: string
    filePath?: string
    folderPath?: string
    absolutePath?: string
    projectLabel?: string
  }> = []
  let failShare = false
  await page.route('**/api/share/qr-ticket', async route => {
    const body = route.request().postDataJSON() as { target?: typeof shareTargets[number] }
    const target = body.target ?? {}
    shareTargets.push(target)
    if (failShare) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'simulated share failure' }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: `FILE-${String(target.kind ?? 'unknown').toUpperCase()}`,
        expiresAt: Date.now() + 5 * 60 * 1000,
        ttlMs: 5 * 60 * 1000,
        shortPath: `/j/FILE-${String(target.kind ?? 'unknown').toUpperCase()}`,
        shortUrl: `https://share.example.test/j/FILE-${String(target.kind ?? 'unknown').toUpperCase()}`,
        longUrl: `https://share.example.test/${target.kind ?? 'unknown'}`,
        fullAccessUrl: `https://share.example.test/${target.kind ?? 'unknown'}?mode=owner`,
        shortUrlAccessMode: 'owner',
        longUrlAccessMode: 'read-only',
        tokenLabel: 'file-tree-owner-token',
      }),
    })
  })

  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspace)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })

  const files = page.getByTestId('code-files-section')
  const filesTitle = files.getByRole('button', { name: 'Files', exact: true })
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') await filesTitle.click()
  const tree = files.locator('[role="tree"]')
  const directoryRow = files.locator('[data-testid="code-file-row"][data-file-path="nested"]')
  await directoryRow.click()
  const fileRow = files.locator('[data-testid="code-file-row"][data-file-path="nested/fixture.txt"]')
  await expect(fileRow).toBeVisible()
  const menu = page.getByTestId('code-file-context-menu')

  await fileRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy Relative Path' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('nested/fixture.txt')
  await expect(tree).toBeFocused()
  const composer = page.getByTestId('code-composer-input')
  await composer.click()
  await composer.press('ControlOrMeta+v')
  await expect(composer).toHaveValue('nested/fixture.txt')

  await fileRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy Absolute Path' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(path.join(workspace, 'nested', 'fixture.txt'))
  await expect(tree).toBeFocused()

  await fileRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy Share URL' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://share.example.test/file')
  await expect(tree).toBeFocused()
  expect(shareTargets[0]).toMatchObject({
    kind: 'file',
    filePath: 'nested/fixture.txt',
    absolutePath: path.join(workspace, 'nested', 'fixture.txt'),
    projectLabel: path.basename(workspace),
  })

  await directoryRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy Share URL' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://share.example.test/folder')
  await expect(tree).toBeFocused()
  expect(shareTargets[1]).toMatchObject({
    kind: 'folder',
    folderPath: 'nested',
    absolutePath: path.join(workspace, 'nested'),
    projectLabel: path.basename(workspace),
  })

  failShare = true
  await fileRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Copy Share URL' }).click()
  await expect(files.getByTestId('code-file-open-error')).toContainText('simulated share failure')
  await expect(tree).toBeFocused()
  failShare = false
  await fileRow.click({ button: 'right' })
  await expect(files.getByTestId('code-file-open-error')).toHaveCount(0)
  await menu.getByRole('menuitem', { name: 'Copy Share URL' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://share.example.test/file')
  await expect(files.getByTestId('code-file-open-error')).toHaveCount(0)
  await expect(tree).toBeFocused()

  fs.writeFileSync(path.join(workspace, 'nested', 'refreshed.txt'), 'appears after refresh\n')
  const refreshedRow = files.locator('[data-testid="code-file-row"][data-file-path="nested/refreshed.txt"]')
  await expect(refreshedRow).toHaveCount(0)
  await fileRow.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Refresh' }).click()
  await expect(refreshedRow).toBeVisible()
  await expect(tree).toBeFocused()
})
