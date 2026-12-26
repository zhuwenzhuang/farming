import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AddressInfo, Socket } from 'node:net'
import { promisify } from 'node:util'
import { chromium, type Locator, type Page } from '@playwright/test'
import { projectFilesWorkspaceId } from '../../src/lib/project-workspaces'
import {
  expect,
  openFarming,
  openNewAgentDialog,
  startAgentFromOpenDialog,
  test,
} from './fixtures'

let targetServer: http.Server
let targetUrl = ''
const targetConnections = new Set<Socket>()
const execFileAsync = promisify(execFile)

test.beforeAll(async () => {
  targetServer = http.createServer((request, response) => {
    if (request.url?.startsWith('/vs/')) {
      const base = path.resolve('node_modules/monaco-editor/min')
      const file = path.resolve(base, `.${request.url}`)
      if (!file.startsWith(`${base}${path.sep}`)) { response.writeHead(403).end(); return }
      response.setHeader('content-type', file.endsWith('.css') ? 'text/css' : file.endsWith('.ttf') ? 'font/ttf' : 'text/javascript')
      void fs.promises.readFile(file).then(data => response.end(data)).catch(() => response.writeHead(404).end())
      return
    }
    if (request.url === '/input-lab') {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end(`<!doctype html><meta charset="utf-8"><title>Browser Input Lab</title>
        <style>body{font:18px system-ui;margin:20px;background:#f4f7fa}input,textarea{display:block;width:500px;height:42px;margin:12px 0;font:20px monospace}#rich{background:white;width:600px;min-height:60px;padding:8px}#editor{height:220px;width:750px;margin-top:20px}#drag{width:80px;height:35px;background:#7ad}</style>
        <h1>Browser Input Lab</h1><input id="name" aria-label="Name"><textarea id="multiline" aria-label="Multiline"></textarea>
        <div id="rich" contenteditable="true" role="textbox">Rich text</div><div id="drag">Drag</div><div id="editor"></div>
        <script>
          window.inputEvents=[];
          for(const type of ['keydown','keyup','input','mousedown','mouseup','mousemove','dblclick']) document.addEventListener(type,e=>{
            if(window.inputEvents.length>500)window.inputEvents.shift();
            window.inputEvents.push({type,key:e.key,code:e.code,shift:e.shiftKey,ctrl:e.ctrlKey,meta:e.metaKey,repeat:e.repeat,buttons:e.buttons,detail:e.detail});
          });
        </script>
        <script src="/vs/loader.js"></script><script>
          require.config({paths:{vs:'/vs'}});
          require(['vs/editor/editor.main'],()=>{window.editor=monaco.editor.create(document.getElementById('editor'),{value:'const value = 1;',language:'javascript',minimap:{enabled:false},automaticLayout:true});});
        </script>`)
      return
    }
    if (request.url === '/closed') {
      request.socket.destroy()
      return
    }
    if (request.url === '/frame') {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end('<button id="inside-frame">Inside frame</button>')
      return
    }
    if (request.url === '/tab-destination') {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end(`<!doctype html>
        <meta charset="utf-8">
        <title>Popup destination</title>
        <style>body { background: #7a1f5c; color: white; font: 32px system-ui; padding: 48px; }</style>
        <h1>Popup destination</h1>`)
      return
    }
    if (request.url === '/download') {
      response.setHeader('content-type', 'text/plain; charset=utf-8')
      response.setHeader('content-disposition', 'attachment; filename="browser-report.txt"')
      response.end('browser-download-body')
      return
    }
    if (request.url === '/api/status') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ ready: true }))
      return
    }
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(`<!doctype html>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width">
      <title>Browser Interaction Lab</title>
      <style>
        body { background: #eef6ff; font: 24px system-ui; margin: 0; }
        h1 { left: 180px; position: absolute; top: 70px; }
        #name { font: inherit; height: 48px; left: 180px; position: absolute; top: 180px; width: 300px; }
        button { font: inherit; height: 54px; left: 540px; position: absolute; top: 180px; width: 160px; }
        #result { color: #17663a; font-weight: 700; left: 180px; position: absolute; top: 260px; }
        #moving { background: #2d6cdf; height: 50px; position: absolute; top: 370px; width: 50px; }
        #advanced { display: grid; font-size: 16px; gap: 8px; grid-template-columns: max-content; left: 180px; position: absolute; top: 470px; }
        #advanced iframe { height: 90px; width: 220px; }
      </style>
      <h1>Browser Interaction Lab</h1>
      <label><span hidden>Name</span><input id="name" aria-label="Name"></label>
      <button id="complete">Complete</button>
      <p id="result">WAITING</p>
      <div id="moving"></div>
      <section id="advanced">
        <label><input id="agree" type="checkbox"> Agree</label>
        <select id="choice" aria-label="Choice"><option value="a">A</option><option value="b">B</option></select>
        <input id="upload" aria-label="Upload" type="file">
        <a id="download" href="/download" download>Download report</a>
        <a id="new-tab" href="/tab-destination" target="_blank">Open destination tab</a>
        <span id="async-status">ASYNC WAITING</span>
        <iframe id="embedded" title="Embedded lab" src="/frame"></iframe>
      </section>
      <script>
        console.log('browser-lab-ready')
        fetch('/api/status')
        setTimeout(() => {
          document.querySelector('#async-status').textContent = 'ASYNC READY'
        }, 100)
        document.querySelector('#complete').addEventListener('click', () => {
          const value = document.querySelector('#name').value
          document.querySelector('#result').textContent = 'COMPLETED: ' + value
          document.title = 'Done ' + value
        })
        let frame = 0
        const timer = setInterval(() => {
          frame += 1
          document.querySelector('#moving').style.left = (frame % 900) + 'px'
          if (frame >= 180) clearInterval(timer)
        }, 16)
      </script>`)
  })
  targetServer.on('connection', socket => {
    targetConnections.add(socket)
    socket.once('close', () => targetConnections.delete(socket))
  })
  await new Promise<void>((resolve, reject) => {
    targetServer.once('error', reject)
    targetServer.listen(0, '127.0.0.1', resolve)
  })
  targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/`
})

test.afterAll(async () => {
  if (!targetServer) return
  await new Promise<void>((resolve, reject) => {
    targetServer.close(error => error ? reject(error) : resolve())
    // Browser Resources can keep exact test-server sockets alive after their
    // tabs are removed. Stop accepting first, then destroy only those tracked
    // sockets so teardown remains bounded and leaves no test process behind.
    for (const socket of targetConnections) socket.destroy()
  })
})

async function clickBrowserPoint(canvas: Locator, x: number, y: number) {
  const dimensions = await canvas.evaluate(element => ({
    width: (element as HTMLCanvasElement).width,
    height: (element as HTMLCanvasElement).height,
  }))
  const box = await canvas.boundingBox()
  if (!box || dimensions.width <= 0 || dimensions.height <= 0) {
    throw new Error('Browser canvas has no rendered frame')
  }
  await canvas.click({
    position: {
      x: x * box.width / dimensions.width,
      y: y * box.height / dimensions.height,
    },
  })
}

async function completionResultPixels(canvas: Locator) {
  return canvas.evaluate(element => {
    const browserCanvas = element as HTMLCanvasElement
    const context = browserCanvas.getContext('2d')
    if (!context || browserCanvas.width < 600 || browserCanvas.height < 330) return 0
    const pixels = context.getImageData(310, 260, 290, 70).data
    let matches = 0
    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index]
      const green = pixels[index + 1]
      const blue = pixels[index + 2]
      if (red < 80 && green > 70 && blue < 120 && green > red + 20) matches += 1
    }
    return matches
  })
}

async function browserSnapshot(page: Page, browserId: string) {
  const response = await page.request.post(`/farming/api/browsers/${browserId}/action`, {
    data: { kind: 'snapshot' },
  })
  if (!response.ok()) {
    throw new Error(`Browser snapshot failed with HTTP ${response.status()}: ${await response.text()}`)
  }
  return response.json() as Promise<{
    title: string
    url: string
    accessibilityTree: string
  }>
}

async function browserInputValue(page: Page, browserId: string) {
  const response = await page.request.post(`/farming/api/browsers/${browserId}/action`, {
    data: { kind: 'eval', expression: "document.querySelector('#name')?.value || ''" },
  })
  if (!response.ok()) {
    throw new Error(`Browser input read failed with HTTP ${response.status()}: ${await response.text()}`)
  }
  const result = await response.json() as { result?: unknown }
  return String(result.result || '')
}

async function installDesktopNativeBrowserBridge(page: Page) {
  await page.addInitScript(() => {
    type NativeTab = {
      active: boolean
      controlEpoch: number
      controlOwner: 'agent' | 'user'
      resourceId: string
      tabId: string
      title: string
      url: string
      zoomFactor: number
    }
    type NativeBrowserTestState = {
      adapterRegistered: boolean
      commands: Array<{ operation: string, resourceId: string }>
      mounted: Array<{ generation: number, resourceId: string }>
      tabs: Map<string, NativeTab>
    }
    const testWindow = window as unknown as {
      __farmingNativeBrowserE2E?: NativeBrowserTestState
      farmingDesktop?: unknown
    }
    const state: NativeBrowserTestState = {
      adapterRegistered: false,
      commands: [],
      mounted: [],
      tabs: new Map(),
    }
    testWindow.__farmingNativeBrowserE2E = state
    window.addEventListener('farming:desktop-native-browser-capability-changed', () => {
      state.adapterRegistered = true
    })
    const tabs = () => [...state.tabs.values()].map(tab => ({
      active: tab.active,
      controlEpoch: tab.controlEpoch,
      controlOwner: tab.controlOwner,
      tabId: tab.tabId,
      title: tab.title,
      type: 'page',
      url: tab.url,
    }))
    const tabFor = (resourceId: string) => {
      const tab = state.tabs.get(resourceId)
      if (!tab) throw new Error(`Missing native tab for ${resourceId}`)
      return tab
    }
    const nativeBrowser = {
      adapterId: 'desktop-e2e-native-adapter',
      command: async (command: {
        generation?: unknown
        input?: Record<string, unknown>
        operation?: unknown
        resourceId?: unknown
        sessionId?: unknown
      }) => {
        const operation = String(command.operation || '')
        const resourceId = String(command.resourceId || '')
        const input = command.input || {}
        state.commands.push({ operation, resourceId })
        if (operation === 'start') {
          const url = String(input.url || 'about:blank')
          const tab: NativeTab = {
            active: true,
            controlEpoch: Number(input.controlEpoch) || 0,
            controlOwner: 'agent',
            resourceId,
            tabId: `native:${resourceId}`,
            title: 'Native Browser',
            url,
            zoomFactor: 1,
          }
          for (const existing of state.tabs.values()) existing.active = false
          state.tabs.set(resourceId, tab)
          return { result: { tabs: tabs(), title: tab.title, url: tab.url } }
        }
        if (operation === 'list-tabs' || operation === 'bind-tab') {
          return { result: { tabs: tabs() } }
        }
        if (operation === 'prepare-control') {
          return {
            result: {
              controlEpoch: Number(input.controlEpoch) || 0,
              owner: input.owner === 'user' ? 'user' : 'agent',
            },
          }
        }
        if (operation === 'commit-control') {
          const tab = tabFor(resourceId)
          tab.controlEpoch = Number(input.controlEpoch) || tab.controlEpoch
          tab.controlOwner = input.owner === 'user' ? 'user' : 'agent'
          return { result: { controlEpoch: tab.controlEpoch, owner: tab.controlOwner } }
        }
        if (operation === 'navigate') {
          const tab = tabFor(resourceId)
          tab.url = String(input.url || tab.url)
          tab.title = 'Native navigation'
          return { result: { title: tab.title, url: tab.url } }
        }
        if (operation === 'get-zoom') return { result: { zoomFactor: tabFor(resourceId).zoomFactor } }
        if (operation === 'zoom-in' || operation === 'zoom-out' || operation === 'reset-zoom') {
          const tab = tabFor(resourceId)
          tab.zoomFactor = operation === 'zoom-in'
            ? 1.1
            : operation === 'zoom-out'
              ? 0.9
              : 1
          return { result: { zoomFactor: tab.zoomFactor } }
        }
        if (operation === 'close-session' || operation === 'close-tab') {
          state.tabs.delete(resourceId)
          return { result: { ok: true, tabs: tabs() } }
        }
        return { result: { ok: true } }
      },
      focus: async () => {},
      invalidateLease: async () => {
        state.tabs.clear()
      },
      mount: async (input: { generation: number, resourceId: string }) => {
        state.mounted.push({
          generation: input.generation,
          resourceId: input.resourceId,
        })
      },
      onEvent: () => () => {},
      reconcileBackendEpoch: async () => {},
      unmount: async () => {},
    }
    testWindow.farmingDesktop = {
      activateBackend: async () => ({ activeBackendId: '', connections: [], profiles: [] }),
      disconnectBackend: async () => ({ activeBackendId: '', connections: [], profiles: [] }),
      getState: async () => ({ activeBackendId: '', connections: [], profiles: [] }),
      nativeBrowser,
      onStateChanged: () => () => {},
      removeBackend: async () => ({ activeBackendId: '', connections: [], profiles: [] }),
      saveAndActivateBackend: async () => ({ activeBackendId: '', connections: [], profiles: [] }),
      showNotification: async () => {},
    }
  })
}

async function createBrowserOwnerAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  const result = await response.json() as { agentId?: string, error?: string }
  expect(response.ok(), result.error || 'Failed to create Browser owner Agent').toBeTruthy()
  return result.agentId as string
}

async function openAgentBrowserSection(page: Page, agentId: string) {
  const agentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await expect(agentRow).toBeVisible({ timeout: 30_000 })
  const toggle = agentRow.getByTestId('code-agent-children-toggle')
  await agentRow.hover()
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  return page.locator(`[data-testid="code-agent-resource-slot"][data-agent-id="${agentId}"]`)
    .getByTestId('farming-browser-section')
}

async function runBrowserCli(args: string[]) {
  const port = Number(process.env.FARMING_PLAYWRIGHT_PORT || 4173)
  const env = { ...process.env }
  delete env.FARMING_AGENT_ID
  delete env.FARMING_CONTROL_URL
  delete env.FARMING_PROJECT_WORKSPACE
  return execFileAsync(process.execPath, [
    path.resolve('extensions/browser/bin/farming-browser'),
    ...args,
  ], {
    env: {
      ...env,
      FARMING_BROWSER_URL: `http://127.0.0.1:${port}/farming`,
    },
  })
}

async function runBrowserCliEnvelope<T>(args: string[]) {
  return JSON.parse((await runBrowserCli(args)).stdout) as {
    ok: true
    result: T
    artifacts: Array<{ path: string, mimeType: string, size: number }>
  }
}

async function runBrowserCliResult<T>(args: string[]) {
  return (await runBrowserCliEnvelope<T>(args)).result
}

test('does not show a Browser section before the first Browser is created', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'empty-browser-project')
  fs.mkdirSync(workspace, { recursive: true })
  await page.route('**/api/browsers/capability', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      enabled: true,
      available: true,
      browser: { kind: 'chrome', path: '/mock/chrome' },
      message: 'Browser is available',
    }),
  }))
  await page.route('**/api/browsers', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ collectionRevision: 1, resources: [] }),
  }))
  await page.request.post('/farming/api/projects/mount', { data: { workspace } })
  await openFarming(page)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  await expect(project.getByTestId('farming-browser-section')).toHaveCount(0)
})

test('mounts Agent-owned Browsers behind nested resource controls without layout noise', {
  tag: ['@critical-behavior', '@behavior-CODE-SIDEBAR-BROWSER-NESTING'],
}, async ({
  page,
  workspaceRoot,
}, testInfo) => {
  const workspace = path.join(workspaceRoot, 'agent-owned-browser-project')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  await openFarming(page)
  await openNewAgentDialog(page)
  const agentId = await startAgentFromOpenDialog(page, 'bash', workspace)
  const agentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  const initialResourcesToggle = agentRow.getByTestId('code-agent-children-toggle')
  await expect(initialResourcesToggle).toHaveCount(0)
  await agentRow.click({ button: 'right' })
  const createBrowserMenuItem = page.getByRole('menuitem', { name: 'Create Browser' })
  await expect(createBrowserMenuItem).toBeVisible()
  await expect(createBrowserMenuItem.locator('.code-context-menu-icon:not(.trailing) > svg')).toHaveCount(1)
  const menuScreenshot = testInfo.outputPath('agent-resource-menu.png')
  await page.locator('.code-context-menu').screenshot({ path: menuScreenshot })
  await testInfo.attach('agent-resource-menu', {
    path: menuScreenshot,
    contentType: 'image/png',
  })
  await page.keyboard.press('Escape')
  const project = page.getByTestId('code-project-group').filter({ has: agentRow }).first()
  const projectRow = project.locator('.code-project-row')
  const projectActions = project.locator('.code-project-title-actions')
  const projectTitleContent = project.locator('.code-project-title-content')
  await expect(projectActions).toHaveCSS('opacity', '0')
  const projectTitleBoxBeforeHover = await projectTitleContent.boundingBox()
  await project.getByTestId('code-project-title').hover()
  await expect(projectActions).toHaveCSS('opacity', '1')
  const projectTitleBoxAfterHover = await projectTitleContent.boundingBox()
  if (!projectTitleBoxBeforeHover || !projectTitleBoxAfterHover) {
    throw new Error('Project title must have measurable bounds')
  }
  expect(Math.abs(projectTitleBoxAfterHover.width - projectTitleBoxBeforeHover.width)).toBeLessThan(1)

  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      name: 'Agent Browser with a deliberately long title that must stay within the sidebar',
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }

  const resourcesToggle = agentRow.getByTestId('code-agent-children-toggle')
  const rowActions = agentRow.locator('.code-agent-row-actions')
  await page.mouse.move(1000, 100)
  await agentRow.evaluate(element => (element as HTMLElement).blur())
  await expect(rowActions).toHaveCSS('opacity', '0')
  await expect(resourcesToggle).toHaveAttribute('aria-expanded', 'false')
  await agentRow.hover()
  await expect(rowActions).toHaveCSS('opacity', '1')
  const resourcesToggleBox = await resourcesToggle.boundingBox()
  const pinBox = await agentRow.getByTestId('code-agent-row-pin').boundingBox()
  if (!resourcesToggleBox || !pinBox) throw new Error('Agent row actions must have measurable bounds')
  expect(resourcesToggleBox.x).toBeLessThan(pinBox.x)
  const resourceSlot = page.locator(
    `[data-testid="code-agent-resource-slot"][data-agent-id="${agentId}"]`,
  )
  await expect(resourceSlot.getByTestId('farming-browser-section')).toHaveCount(0)

  await resourcesToggle.click()
  await expect(resourcesToggle).toHaveAttribute('aria-expanded', 'true')
  const browserSection = resourceSlot.getByTestId('farming-browser-section')
  await expect(browserSection).toBeVisible()
  const agentRowBox = await agentRow.boundingBox()
  const browserSectionBox = await browserSection.boundingBox()
  if (!agentRowBox || !browserSectionBox) throw new Error('Agent Browser hierarchy must have measurable bounds')
  const agentNameBox = await agentRow.locator('.code-agent-name').boundingBox()
  const browserChevronBox = await browserSection.locator('.code-sidebar-resource-section-chevron').boundingBox()
  if (!agentNameBox || !browserChevronBox) throw new Error('Agent and resource labels must have measurable bounds')
  expect(Math.round(browserChevronBox.x - agentNameBox.x)).toBe(0)
  const browserRow = browserSection.getByTestId('farming-browser-row')
  await expect(browserRow).toBeVisible()
  await expect(browserRow).toHaveClass(/code-sidebar-resource-row/)
  await expect(browserRow).toHaveCSS('border-radius', '8px')
  await expect(browserRow).toHaveCSS('min-height', '32px')
  await expect(browserRow.locator('.farming-browser-resource-icon.stopped')).toHaveCount(1)
  expect(await browserRow.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  const browserRowActions = browserRow.locator('.farming-browser-row-actions')
  const browserRowCopy = browserRow.locator('.farming-browser-row-copy')
  await expect(browserRowActions).toHaveCSS('opacity', '0')
  const browserCopyBoxBeforeHover = await browserRowCopy.boundingBox()
  await browserRow.hover()
  await expect(browserRowActions).toHaveCSS('opacity', '1')
  const browserActionCover = await browserRowActions.evaluate(element => {
    const style = getComputedStyle(element)
    return {
      backgroundColor: style.backgroundColor,
      maskImage: style.maskImage || style.getPropertyValue('-webkit-mask-image'),
    }
  })
  expect(browserActionCover.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  expect(browserActionCover.maskImage).toContain('linear-gradient')
  await expect(browserRowActions.getByRole('button').first()).toHaveCSS('width', '22px')
  await expect(browserRowActions.getByRole('button').first()).toHaveCSS('border-radius', '6px')
  const browserCopyBoxAfterHover = await browserRowCopy.boundingBox()
  if (!browserCopyBoxBeforeHover || !browserCopyBoxAfterHover) {
    throw new Error('Browser row copy must have measurable bounds')
  }
  expect(Math.abs(browserCopyBoxAfterHover.width - browserCopyBoxBeforeHover.width)).toBeLessThan(1)
  await browserSection.locator('.farming-browser-section-toggle').hover()
  const sidebarScreenshot = testInfo.outputPath('agent-owned-browser-sidebar.png')
  await page.getByTestId('code-sidebar').screenshot({ path: sidebarScreenshot })
  await testInfo.attach('agent-owned-browser-sidebar', {
    path: sidebarScreenshot,
    contentType: 'image/png',
  })

  await browserSection.locator('.farming-browser-section-toggle').click()
  await expect(browserSection.locator('.farming-browser-section-toggle')).toHaveAttribute('aria-expanded', 'false')
  await expect(browserRow).toHaveCount(0)
  await browserSection.locator('.farming-browser-section-toggle').click()
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  await expect(viewer).toBeVisible()
  const agentToggle = viewer.getByRole('button', { name: 'Show Agent beside resource' })
  await expect(agentToggle).toBeVisible()
  await agentToggle.click()
  await expect(page.getByTestId('code-main')).toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible()
  const viewerBox = await viewer.boundingBox()
  const agentPanelBox = await page.getByTestId('code-terminal-grid').boundingBox()
  if (!viewerBox || !agentPanelBox) throw new Error('Browser and Agent panes must have measurable bounds')
  expect(agentPanelBox.width).toBeGreaterThanOrEqual(360)
  expect(agentPanelBox.width).toBeLessThanOrEqual(480)
  expect(viewerBox.width).toBeGreaterThan(agentPanelBox.width)
  const agentSideScreenshot = testInfo.outputPath('browser-agent-side-panel.png')
  await page.getByTestId('code-main').screenshot({ path: agentSideScreenshot })
  await testInfo.attach('browser-agent-side-panel', {
    path: agentSideScreenshot,
    contentType: 'image/png',
  })
  await viewer.getByRole('button', { name: 'Hide Agent beside resource' }).click()
  await expect(page.getByTestId('code-main')).not.toHaveClass(/resource-agent-side-open/)
  await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
  const appearanceSurfaces = {
    light: { canvas: 'rgb(255, 255, 255)', inset: 'rgb(240, 242, 239)', surface: 'rgb(255, 255, 255)' },
    dark: { canvas: 'rgb(24, 24, 24)', inset: 'rgb(34, 34, 34)', surface: 'rgb(24, 24, 24)' },
    paper: { canvas: 'rgb(249, 248, 244)', inset: 'rgb(239, 237, 231)', surface: 'rgb(249, 248, 244)' },
  } as const
  for (const appearance of ['light', 'dark', 'paper', 'light'] as const) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    await expect(viewer).toHaveCSS('background-color', appearanceSurfaces[appearance].canvas)
    await expect(viewer.locator('.farming-browser-toolbar')).toHaveCSS('background-color', appearanceSurfaces[appearance].surface)
    await expect(viewer.getByRole('textbox', { name: 'Browser address' })).toHaveCSS(
      'background-color',
      appearanceSurfaces[appearance].inset,
    )
  }
  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    await viewer.getByRole('button', { name: 'More', exact: true }).click()
    const menu = viewer.locator('.farming-browser-more-menu')
    await expect(menu).toHaveCSS('border-radius', '8px')
    for (const item of await menu.getByRole('menuitem').all()) {
      await expect(item).toHaveCSS('font-size', '13px')
      await expect(item).toHaveCSS('font-weight', '400')
      await expect(item).toHaveCSS('border-radius', '6px')
    }
    const screenshot = testInfo.outputPath(`${appearance}-browser-menu.png`)
    await viewer.screenshot({ path: screenshot, animations: 'disabled' })
    await testInfo.attach(`${appearance}-browser-menu`, { path: screenshot, contentType: 'image/png' })
    await viewer.getByRole('button', { name: 'More', exact: true }).click()
  }
  await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })
  const browserOwnerName = await agentRow.locator('.code-agent-name').textContent() ?? ''
  const truncatedOwner = browserOwnerName.length <= 28
    ? browserOwnerName
    : `${browserOwnerName.slice(0, 27)}…`
  await expect(viewer.getByTestId('farming-browser-controller')).toHaveText(`Shared control · ${truncatedOwner}`)
  await expect(viewer.getByTestId('farming-browser-controller'))
    .toHaveAttribute('title', `You and ${truncatedOwner} can both control this browser tab.`)
  const addressInput = viewer.getByRole('textbox', { name: 'Browser address' })
  await expect(addressInput).toBeEnabled()
  await addressInput.fill(targetUrl)
  await addressInput.press('Enter')
  await expect(viewer.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).url).toBe(targetUrl)
  const runningStatus = browserRow.locator('.farming-browser-resource-icon.running')
  await expect(runningStatus).toHaveCount(1)
  const runningRowBox = await browserRow.boundingBox()
  const runningStatusBox = await runningStatus.boundingBox()
  if (!runningRowBox || !runningStatusBox) throw new Error('Running Browser status must have measurable bounds')
  expect(runningStatusBox.x - runningRowBox.x).toBeLessThanOrEqual(8)
  await viewer.getByRole('button', { name: 'More', exact: true }).click()
  await viewer.getByRole('menuitem', { name: 'Stop', exact: true }).click()
  await expect(viewer.getByText('Tab stopped', { exact: true })).toBeVisible({ timeout: 15_000 })
  await agentRow.hover()
  await resourcesToggle.click()
  await expect(resourceSlot.getByTestId('farming-browser-section')).toHaveCount(0)
  await expect(viewer).toBeVisible()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/browsers')
    expect(response.ok()).toBeTruthy()
    const snapshot = await response.json() as {
      resources: Array<{ id: string, status: string }>
    }
    return snapshot.resources.find(resource => resource.id === createdBrowser.id)?.status
  }).toBe('stopped')
  const secondCreateResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      name: 'Second Agent Browser',
    },
  })
  expect(secondCreateResponse.ok()).toBeTruthy()
  await page.mouse.move(1000, 100)
  await agentRow.hover()
  const agentDetailResources = page.getByTestId('code-agent-hover-preview-resources')
  await expect(agentDetailResources).toBeVisible()
  await expect(agentDetailResources.getByTestId('code-agent-hover-preview-browser-count')).toHaveText('2')
  await expect(agentDetailResources.getByTestId('code-agent-hover-preview-desktop-count')).toHaveCount(0)
})

test('deletes Agent-owned Browser resources when their Agent is archived', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'agent-browser-reclaim')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  await openFarming(page)

  const agentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  const agent = await agentResponse.json() as { agentId?: string, error?: string }
  expect(agentResponse.ok(), agent.error || 'Failed to create Agent').toBeTruthy()
  const agentId = agent.agentId as string
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      name: 'Cleanup with owner',
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const browser = await createResponse.json() as { id: string }

  const archiveResponse = await page.request.patch(`/farming/api/agents/${agentId}`, {
    data: { archived: true },
  })
  expect(archiveResponse.ok()).toBeTruthy()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/browsers')
    expect(response.ok()).toBeTruthy()
    const snapshot = await response.json() as { resources: Array<{ id: string }> }
    return snapshot.resources.some(resource => resource.id === browser.id)
  }, { timeout: 30_000 }).toBe(false)
})

test('Chrome Connector keeps the active tab while two Agents borrow and create pages', async ({ page, workspaceRoot }, info) => {
  test.setTimeout(90_000)
  const workspace = path.join(workspaceRoot, 'extension-focus')
  fs.mkdirSync(workspace)
  const api = page.request
  const base = '/farming/api/browsers'
  expect((await api.post('/farming/api/settings', { data: { browserExtensionEnabled: true } })).ok()).toBeTruthy()
  const reader = await createBrowserOwnerAgent(page, workspace)
  const writer = await createBrowserOwnerAgent(page, workspace)
  const extension = path.resolve('extensions/browser/chrome-extension')
  const profile = info.outputPath('isolated-connector')
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  })
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker')
    const setup = await context.newPage()
    await setup.goto(new URL('sidepanel.html', worker.url()).href)
    const pairing = await api.get(base + '/extension')
    expect(pairing.ok()).toBeTruthy()
    const paired = await setup.evaluate(async pairingString => {
      const { chrome } = globalThis as unknown as { chrome: { runtime: { sendMessage(message: object): Promise<{ ok: boolean }> } } }
      return (await chrome.runtime.sendMessage({ type: 'pair', pairingString, accessMode: 'all' })).ok
    }, (await pairing.json()).pairingString)
    expect(paired).toBeTruthy()

    const source = targetUrl + '?borrowed'
    const borrowed = await context.newPage()
    await borrowed.goto(source)
    const personal = await context.newPage()
    await personal.goto(targetUrl + '?foreground')
    await personal.bringToFront()
    const tabs = async () => (await (await api.get(base + '/extension/tabs')).json()).tabs as { url: string; id: number }[]
    await expect.poll(async () => (await tabs()).some(t => t.url === source)).toBeTruthy()
    const id = (await tabs()).find(t => t.url === source)!.id
    const active = await worker.evaluate(async () => {
      const observer = globalThis as unknown as {
        activated: number[]
        chrome: { tabs: {
          onActivated: { addListener(callback: (event: { tabId: number }) => void): void }
          query(options: object): Promise<{ url: string }[]>
        } }
      }
      observer.activated = []
      observer.chrome.tabs.onActivated.addListener(e => observer.activated.push(e.tabId))
      return (await observer.chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url
    })
    expect(active).toBe(personal.url())
    const post = async (url: string, data = {}) => {
      const response = await api.post(url, { data })
      expect(response.ok(), response.ok() ? '' : await response.text()).toBeTruthy()
      return response.json()
    }
    const create = async (agentId: string, options: { url: string } | { existingTabId: number }) => {
      const { id } = await post(base, { agentId, rootId: projectFilesWorkspaceId(workspace), source: 'extension', ...options })
      await post(base + '/' + id + '/start')
      return id as string
    }
    const baseline = context.pages().length
    const existing = await create(reader, { existingTabId: id })
    const first = await create(writer, { url: targetUrl + '?first' })
    const second = await create(writer, { url: targetUrl + '?second' })
    await expect.poll(async () => (await tabs()).map(t => t.url))
      .toEqual(expect.arrayContaining([source, targetUrl + '?first', targetUrl + '?second']))
    expect(context.pages()).toHaveLength(baseline + 2)
    for (const resource of [first, second, existing]) await post(base + '/' + resource + '/stop')
    await expect.poll(() => context.pages().length).toBe(baseline)
    expect(borrowed.isClosed()).toBe(false)
    expect(borrowed.url()).toBe(source)
    expect(await worker.evaluate(() => (globalThis as unknown as { activated: number[] }).activated)).toEqual([])
  } finally {
    await context.close()
    fs.rmSync(profile, { recursive: true, force: true })
  }
})

test('Chat browsers share one toolbar toggle without taking transcript space', async ({ page, workspaceRoot }, info) => {
  const workspace = path.join(workspaceRoot, 'chat-browser-placement')
  fs.mkdirSync(workspace, { recursive: true })
  const enable = await page.request.post('/farming/api/settings', { data: { browserExtensionEnabled: true } })
  expect(enable.ok(), enable.ok() ? '' : await enable.text()).toBeTruthy()
  const agent = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', agentRuntimeMode: 'chat', workspace },
  })
  expect(agent.ok()).toBeTruthy()
  const { agentId } = await agent.json()
  await openFarming(page)
  const row = (id: string) => page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`)
  await row(agentId).click()
  const chat = page.getByTestId('code-agent-chat-view').filter({ visible: true })
  const input = page.getByTestId('code-acp-composer-input')
  await input.fill('markdown typography')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(chat.getByText('Typography baseline.')).toBeVisible()
  await expect(page.getByTestId('code-agent-activity-dock')).toHaveCount(0)
  const measure = () => page.getByTestId('code-main').evaluate(el => {
    const view = el.querySelector('.code-agent-work-pane.active .code-agent-transcript-scroll')!.getBoundingClientRect()
    const composer = el.querySelector(':scope > .code-composer-shell')!.getBoundingClientRect()
    return [view.top, view.bottom, composer.top, composer.height]
  })
  const before = await measure()
  const button = page.getByTestId('code-chat-browser-toggle')
  await expect(button).toHaveCount(0)
  const created = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId, url: targetUrl },
  })
  expect(created.ok()).toBeTruthy()
  const { id } = await created.json()
  const started = await page.request.post(`/farming/api/browsers/${id}/start`)
  expect(started.ok(), started.ok() ? '' : await started.text()).toBeTruthy()
  await expect(button).toHaveAccessibleName('Browsers (1)')
  const popup = await page.request.post(`/farming/api/browsers/${id}/action`, {
    data: { kind: 'click', selector: '#new-tab' },
  })
  expect(popup.ok()).toBeTruthy()
  await expect(button).toHaveAccessibleName('Browsers (2)')
  const cards = page.getByTestId('farming-browser-activity-preview-card')
  await expect(cards).toHaveCount(0)
  await expect.poll(measure).toEqual(before)
  for (const appearance of ['dark', 'light', 'paper']) {
    await page.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
    await page.getByTestId('code-main').screenshot({ animations: 'disabled', path: info.outputPath('browsers-' + appearance + '.png') })
    await button.click()
    await expect(cards).toHaveCount(2)
    await expect(cards.locator('.farming-browser-activity-frame')).toHaveCount(0)
    await cards.first().locator('.farming-browser-activity-title').click()
    await expect(cards.locator('img')).toBeVisible()
    expect(await measure()).toEqual(before)
    await page.getByTestId('code-main').screenshot({ animations: 'disabled', path: info.outputPath('preview-' + appearance + '.png') })
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await expect(cards).toHaveCount(0)
  }
  await button.click()
  await input.click()
  await expect(cards).toHaveCount(0)
  await expect(input).toBeFocused()
  const other = await createBrowserOwnerAgent(page, workspace)
  await row(agentId).click()
  await button.click()
  await row(other).click()
  await expect(button).toHaveCount(0)
  await row(agentId).click()
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await button.click()
  await cards.first().getByRole('button', { name: 'Hide browser preview' }).click()
  await expect(button).toHaveAccessibleName('Browsers (1)')
  await cards.first().getByRole('button', { name: 'Hide browser preview' }).click()
  await expect(button).toHaveCount(0)
  await expect.poll(measure).toEqual(before)
})

test('folds active-Agent Browser previews into the Terminal toolbar and opens the selected Viewer on demand', async ({
  page,
  workspaceRoot,
}, testInfo) => {
  const activePreviewSocketCounts = new Map<string, number>()
  page.on('websocket', socket => {
    const match = new URL(socket.url()).pathname.match(/\/api\/browsers\/([^/]+)\/viewer$/)
    if (!match) return
    const resourceId = decodeURIComponent(match[1])
    activePreviewSocketCounts.set(resourceId, (activePreviewSocketCounts.get(resourceId) || 0) + 1)
    socket.on('close', () => {
      const nextCount = (activePreviewSocketCounts.get(resourceId) || 1) - 1
      if (nextCount > 0) activePreviewSocketCounts.set(resourceId, nextCount)
      else activePreviewSocketCounts.delete(resourceId)
    })
  })
  const activePreviewResourceIds = () => [...activePreviewSocketCounts.keys()]
  const workspace = path.join(workspaceRoot, 'agent-browser-activity-preview')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  await openFarming(page, { terminalComposerExpanded: false })
  const agentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  const agent = await agentResponse.json() as { agentId?: string, error?: string }
  expect(agentResponse.ok(), agent.error || 'Failed to create preview Agent').toBeTruthy()
  const agentId = agent.agentId as string
  const agentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await expect(agentRow).toBeVisible({ timeout: 30_000 })
  await agentRow.click()

  const terminalHost = page.locator(`.terminal-session-host[data-agent-id="${agentId}"]`)
  const terminalSize = () => terminalHost.evaluate((el, id) => ({
    height: el.getBoundingClientRect().height,
    rows: window.__farmingTerminalTest?.getBufferDiagnostics(id)?.rows ?? 0,
  }), agentId)
  await expect.poll(async () => (await terminalSize()).rows).toBeGreaterThan(1)
  const originalSize = await terminalSize()

  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      name: 'First Browser work',
      url: targetUrl,
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()

  const popupResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/action`, {
    data: { kind: 'click', selector: '#new-tab' },
  })
  expect(popupResponse.ok()).toBeTruthy()
  let secondBrowserId = ''
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/browsers')
    const snapshot = await response.json() as {
      resources: Array<{ id: string, ownerAgentId: string, status: string }>
    }
    secondBrowserId = snapshot.resources.find(resource => (
      resource.id !== createdBrowser.id
      && resource.ownerAgentId === agentId
      && resource.status === 'running'
    ))?.id || ''
    return secondBrowserId
  }).not.toBe('')

  const preview = page.getByTestId('farming-browser-activity-preview')
  const browserMenu = page.getByTestId('code-terminal-browser-toggle')
  await expect(browserMenu).toHaveAccessibleName('Browsers (2)')
  await expect(browserMenu).toHaveAttribute('aria-expanded', 'false')
  await expect(preview).toHaveCount(0)
  await expect(page.getByTestId('code-agent-activity-dock')).toHaveCount(0)
  await expect.poll(activePreviewResourceIds).toEqual([])
  expect(await terminalSize()).toEqual(originalSize)
  await browserMenu.click()
  await expect(preview).toBeVisible({ timeout: 30_000 })
  const previewCards = preview.getByTestId('farming-browser-activity-preview-card')
  await expect(previewCards).toHaveCount(2)
  await expect(previewCards.locator('.farming-browser-activity-frame')).toHaveCount(0)
  await expect.poll(activePreviewResourceIds).toEqual([])
  const pane = await terminalHost.boundingBox()
  const folded = await browserMenu.boundingBox()
  expect(folded!.width).toBeLessThanOrEqual(32)
  expect(Math.abs(folded!.y - pane!.y)).toBeLessThan(32)
  expect(Math.abs(folded!.x + folded!.width - pane!.x - pane!.width)).toBeLessThan(32)
  expect(await terminalSize()).toEqual(originalSize)
  const resourcesToggle = agentRow.getByTestId('code-agent-children-toggle')
  await expect(resourcesToggle).toHaveAttribute('aria-expanded', 'false')
  const firstBrowserCard = preview.locator(`[data-browser-resource-id="${createdBrowser.id}"]`)
  const secondBrowserCard = preview.locator(`[data-browser-resource-id="${secondBrowserId}"]`)
  await expect(firstBrowserCard).toHaveCount(1)
  await expect(secondBrowserCard).toHaveCount(1)
  await firstBrowserCard.locator('.farming-browser-activity-title').click()
  await expect(firstBrowserCard.locator('img')).toBeVisible({ timeout: 30_000 })
  await expect(firstBrowserCard.locator('.farming-browser-activity-title')).toHaveText('Browser Interaction Lab')
  await expect(secondBrowserCard.locator('.farming-browser-activity-frame')).toHaveCount(0)
  await expect.poll(activePreviewResourceIds).toEqual([createdBrowser.id])
  await secondBrowserCard.locator('.farming-browser-activity-title').click()
  await expect(secondBrowserCard.locator('img')).toBeVisible({ timeout: 30_000 })
  await expect(secondBrowserCard.locator('.farming-browser-activity-title')).toHaveText('Popup destination')
  await expect(firstBrowserCard.locator('.farming-browser-activity-frame')).toHaveCount(0)
  await expect.poll(activePreviewResourceIds).toEqual([secondBrowserId])
  await firstBrowserCard.locator('.farming-browser-activity-title').click()
  await expect(firstBrowserCard.locator('img')).toBeVisible({ timeout: 30_000 })
  await expect.poll(activePreviewResourceIds).toEqual([createdBrowser.id])
  const previewBox = await preview.boundingBox()
  expect(previewBox?.width).toBeGreaterThanOrEqual(270)
  expect(previewBox?.width).toBeLessThanOrEqual(290)
  expect(previewBox?.height).toBeGreaterThan(190)
  expect(previewBox?.height).toBeLessThan(250)
  expect(await terminalSize()).toEqual(originalSize)
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
    await testInfo.attach(`agent-browser-activity-preview-${appearance}`, {
      body: await page.getByTestId('code-main').screenshot(), contentType: 'image/png',
    })
  }
  await firstBrowserCard.locator('.farming-browser-activity-title').press('Escape')
  await expect(preview).toHaveCount(0)
  await expect(browserMenu).toBeFocused()
  await expect.poll(activePreviewResourceIds).toEqual([])

  const titleChanged = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/action`, {
    data: { kind: 'eval', expression: 'document.title = "Reviewed result"' },
  })
  expect(titleChanged.ok()).toBeTruthy()
  await browserMenu.click()
  await firstBrowserCard.locator('.farming-browser-activity-title').click()
  await expect(firstBrowserCard.locator('.farming-browser-activity-title')).toHaveText('Reviewed result')
  await expect(secondBrowserCard.locator('.farming-browser-activity-title')).toHaveText('Popup destination')
  await firstBrowserCard.locator('.farming-browser-activity-frame').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  await expect(viewer).toBeVisible()
  await expect(resourcesToggle).toHaveAttribute('aria-expanded', 'true')
  const browserSection = page.locator(
    `[data-testid="code-agent-resource-slot"][data-agent-id="${agentId}"]`,
  ).getByTestId('farming-browser-section')
  await expect(browserSection.locator('.farming-browser-section-toggle'))
    .toHaveAttribute('aria-expanded', 'true')
  await expect(browserSection.locator(
    `[data-testid="farming-browser-row"][data-browser-id="${createdBrowser.id}"]`,
  )).toBeVisible()
  await expect(viewer.getByRole('textbox', { name: 'Browser address' })).toHaveValue(targetUrl)
  await viewer.getByRole('button', { name: 'Back to Agent' }).click()
  await expect(browserMenu).toHaveAttribute('aria-expanded', 'false')
  await browserMenu.click()
  await expect(preview).toBeVisible()
  await expect.poll(activePreviewResourceIds).toEqual([])
  await firstBrowserCard.getByRole('button', { name: 'Hide browser preview' }).click()
  await expect(previewCards).toHaveCount(1)
  const remainingBrowserId = await previewCards.getAttribute('data-browser-resource-id')
  if (!remainingBrowserId) throw new Error('Remaining Browser preview must expose its Resource identity')
  await previewCards.locator('.farming-browser-activity-title').click()
  await expect.poll(activePreviewResourceIds).toEqual([remainingBrowserId])
  await previewCards.getByRole('button', { name: 'Hide browser preview' }).click()
  await expect(preview).toHaveCount(0)

  const resourcesResponse = await page.request.get('/farming/api/browsers')
  const resourcesSnapshot = await resourcesResponse.json() as {
    resources: Array<{ id: string, status: string }>
  }
  expect(resourcesSnapshot.resources.find(resource => resource.id === createdBrowser.id)?.status)
    .toBe('running')
  expect(resourcesSnapshot.resources.find(resource => resource.id === secondBrowserId)?.status)
    .toBe('running')
})

test('removes terminated Browser activity without confusing owner, reconnect, or hide state', async ({
  page,
  workspaceRoot,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const workspace = path.join(workspaceRoot, 'browser-activity-lifecycle')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  await openFarming(page)

  const createAgent = async () => {
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: 'bash', workspace },
    })
    const result = await response.json() as { agentId?: string, error?: string }
    expect(response.ok(), result.error || 'Failed to create Browser lifecycle Agent').toBeTruthy()
    return result.agentId as string
  }
  const ownerAgentId = await createAgent()
  const otherAgentId = await createAgent()
  const ownerRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${ownerAgentId}"]`)
  const otherRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${otherAgentId}"]`)
  await expect(ownerRow).toBeVisible({ timeout: 30_000 })
  await ownerRow.click()

  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId: ownerAgentId,
      name: 'Lifecycle fixture',
      url: targetUrl,
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const resource = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${resource.id}/start`)
  expect(startResponse.ok()).toBeTruthy()

  const activityCard = page.locator(
    `[data-testid="farming-browser-activity-preview-card"][data-browser-resource-id="${resource.id}"]`,
  )
  const browserMenu = page.getByTestId('code-terminal-browser-toggle')
  await browserMenu.click()
  await expect(activityCard).toBeVisible({ timeout: 30_000 })
  await activityCard.locator('.farming-browser-activity-title').click()
  await expect(activityCard.locator('img')).toBeVisible({ timeout: 30_000 })
  const appearedScreenshot = testInfo.outputPath('browser-resource-appeared.png')
  await page.getByTestId('code-main').screenshot({ path: appearedScreenshot })
  await testInfo.attach('browser-resource-appeared', {
    path: appearedScreenshot,
    contentType: 'image/png',
  })

  await otherRow.click()
  await expect(activityCard).toHaveCount(0)
  await expect(browserMenu).toHaveCount(0)
  await ownerRow.click()
  await expect(browserMenu).toHaveAttribute('aria-expanded', 'false')
  await browserMenu.click()
  await expect(activityCard).toBeVisible()

  const resourcesToggle = ownerRow.getByTestId('code-agent-children-toggle')
  await ownerRow.hover()
  if (await resourcesToggle.getAttribute('aria-expanded') !== 'true') await resourcesToggle.click()
  const browserRow = page.locator(
    `[data-testid="farming-browser-row"][data-browser-id="${resource.id}"]`,
  )
  await expect(browserRow).toBeVisible()
  await browserRow.click()
  const viewer = page.getByTestId('farming-browser-viewer')
  await expect(viewer).toBeVisible()

  const stopResponse = await page.request.post(`/farming/api/browsers/${resource.id}/stop`)
  expect(stopResponse.ok()).toBeTruthy()
  await expect(viewer.getByText('Tab stopped', { exact: true })).toBeVisible({ timeout: 15_000 })
  const terminatedScreenshot = testInfo.outputPath('browser-resource-terminated.png')
  await page.getByTestId('code-main').screenshot({ path: terminatedScreenshot })
  await testInfo.attach('browser-resource-terminated', {
    path: terminatedScreenshot,
    contentType: 'image/png',
  })
  const repeatedStop = await page.request.post(`/farming/api/browsers/${resource.id}/stop`)
  expect(repeatedStop.ok()).toBeTruthy()

  await viewer.getByRole('button', { name: 'Back to Agent' }).click()
  await expect(activityCard).toHaveCount(0)
  await expect(browserMenu).toHaveCount(0)
  await page.reload()
  await expect(ownerRow).toBeVisible({ timeout: 30_000 })
  await ownerRow.click()
  await expect(activityCard).toHaveCount(0)

  const restartResponse = await page.request.post(`/farming/api/browsers/${resource.id}/start`)
  expect(restartResponse.ok()).toBeTruthy()
  await browserMenu.click()
  await expect(activityCard).toBeVisible({ timeout: 30_000 })
  const archiveResponse = await page.request.patch(`/farming/api/agents/${ownerAgentId}`, {
    data: { archived: true },
  })
  expect(archiveResponse.ok()).toBeTruthy()
  await expect(activityCard).toHaveCount(0)
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/browsers')
    const snapshot = await response.json() as { resources: Array<{ id: string }> }
    return snapshot.resources.some(candidate => candidate.id === resource.id)
  }, { timeout: 30_000 }).toBe(false)
})

test('deletes a Browser directly without a confirmation dialog', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-direct-delete')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  await openFarming(page)

  const browserSection = await openAgentBrowserSection(page, agentId)
  const row = browserSection.getByTestId('farming-browser-row')
  await expect(row).toBeVisible()
  const dialogs: string[] = []
  page.on('dialog', async dialog => {
    dialogs.push(dialog.message())
    await dialog.dismiss()
  })

  await row.hover()
  await row.getByRole('button', { name: 'Close Tab' }).click()
  await expect(browserSection).toHaveCount(0)
  expect(dialogs).toEqual([])
})

test('keeps retained Browser rows manageable while the runtime is unavailable', {
  tag: ['@critical-behavior', '@behavior-BROWSER-RETAINED-RESOURCE-VISIBILITY'],
}, async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-retained-without-runtime')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      name: 'Retained Browser',
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const resource = await createResponse.json() as { id: string }
  await page.route('**/api/browsers/capability', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      enabled: true,
      available: false,
      browser: null,
      message: 'Browser runtime is unavailable',
    }),
  }))
  await openFarming(page)

  const browserSection = await openAgentBrowserSection(page, agentId)
  await expect(browserSection).toBeVisible()
  await expect(browserSection.getByRole('button', { name: 'New Tab' })).toBeDisabled()
  const row = browserSection.locator(
    `[data-testid="farming-browser-row"][data-browser-id="${resource.id}"]`,
  )
  await expect(row).toBeVisible()
  await row.hover()
  await expect(row.getByRole('button', { name: 'Start Tab' })).toBeDisabled()
  await expect(row.getByRole('button', { name: 'Rename Tab' })).toBeEnabled()
  await expect(row.getByRole('button', { name: 'Close Tab' })).toBeEnabled()

  await row.getByRole('button', { name: 'Rename Tab' }).click()
  const nameInput = row.getByRole('textbox', { name: 'Tab name' })
  await nameInput.fill('Renamed retained Browser')
  await nameInput.press('Enter')
  await expect(row).toContainText('Renamed retained Browser')
  await row.hover()
  await row.getByRole('button', { name: 'Close Tab' }).click()
  await expect(browserSection).toHaveCount(0)
})

test('offers explicit isolated Browser preparation when no local browser is available', async ({
  page,
}, testInfo) => {
  let prepared = false
  const disable = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: false },
  })
  expect(disable.ok()).toBeTruthy()
  await page.route('**/api/browsers/capability', async route => {
    const response = await route.fetch()
    const { enabled } = await response.json() as { enabled: boolean }
    await route.fulfill({ json: {
      enabled,
      available: enabled && prepared,
      browser: null,
      selection: {
        source: 'system',
        executablePath: '',
      },
      sources: [
        { source: 'system', available: false, kind: '', path: '', message: 'No system browser' },
        { source: 'extension', available: false, kind: 'chrome-extension', path: '', message: 'Not connected' },
        {
          source: 'isolated',
          available: prepared,
          kind: prepared ? 'isolated-computer' : '',
          path: '',
          message: prepared ? '' : 'Not prepared',
        },
      ],
      options: [],
      isolated: {
        available: prepared,
        dockerAvailable: true,
        imageReady: prepared,
        image: 'trycua/cuabot:1.0.5@sha256:test',
      },
      installation: {
        state: 'absent',
        agentBrowserVersion: '0.32.3',
        installedVersion: '',
        updateAvailable: false,
        error: '',
      },
      message: enabled ? '' : prepared
        ? 'Browser extension is disabled'
        : 'Choose a local Chromium browser or prepare the isolated Browser runtime',
    } })
  })
  await page.route('**/api/browsers/isolated/prepare', route => {
    prepared = true
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true }),
    })
  })
  await openFarming(page)
  await expect(page.getByTestId('farming-browser-section')).toHaveCount(0)
  await page.getByTestId('code-nav-plugins').click()
  const pluginsPanel = page.getByTestId('code-plugins-panel')
  await expect(pluginsPanel.getByRole('heading', { name: 'Browser', exact: true })).toBeVisible()
  await expect(pluginsPanel.getByRole('group', { name: 'Browser options' }))
    .toContainText('New browser')
  await expect(pluginsPanel.locator('.code-plugin-status').filter({ hasText: 'Not ready' })).toBeVisible()
  const browserPlugin = pluginsPanel.getByTestId('code-plugin-browser')
  await expect(browserPlugin.getByRole('button', { name: 'Enable' })).toBeDisabled()
  await pluginsPanel.getByRole('button', { name: 'Install (about 2 GB)' }).click()
  await expect(pluginsPanel.getByRole('group', { name: 'Browser options' }))
    .toContainText('Browser in Docker (Experimental)Available')
  await expect(pluginsPanel.getByRole('button', { name: 'Install (about 2 GB)' })).toHaveCount(0)
  await expect(browserPlugin.getByRole('button', { name: 'Enable' })).toBeEnabled()
  const screenshot = testInfo.outputPath('browser-plugin-prepare-required.png')
  await pluginsPanel.screenshot({ path: screenshot })
  await testInfo.attach('browser-plugin-prepare-required', {
    path: screenshot,
    contentType: 'image/png',
  })

  const failedEnableMessage = 'No Browser source is available.'
  await page.route('**/api/settings', route => route.fulfill({
    status: 400,
    json: { error: failedEnableMessage, code: 'BROWSER_EXECUTABLE_NOT_FOUND' },
  }), { times: 1 })
  await browserPlugin.getByRole('button', { name: 'Enable' }).click()
  await expect(browserPlugin.getByRole('alert')).toHaveText(failedEnableMessage)
  await expect(browserPlugin.getByRole('button', { name: 'Enable' })).toBeEnabled()

  const save = page.waitForResponse(response => (
    response.url().endsWith('/api/settings') && response.request().method() === 'POST'
  ))
  await browserPlugin.getByRole('button', { name: 'Enable' }).click()
  const saved = await save
  expect(saved.request().postDataJSON()).toEqual({ browserExtensionEnabled: true })
  expect(saved.ok()).toBeTruthy()
  await expect(browserPlugin.getByRole('alert')).toHaveCount(0)
  await expect(browserPlugin.getByRole('button', { name: 'Disable' })).toBeEnabled()
  await expect(browserPlugin.locator('.code-plugin-status')).toHaveText('Enabled')

  await page.reload()
  await page.getByTestId('code-nav-plugins').click()
  await expect(browserPlugin.getByRole('button', { name: 'Disable' })).toBeEnabled()
})

test('keeps Isolated Browser visible but disabled without Docker', async ({ page }) => {
  await page.route('**/api/browsers/capability', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      enabled: true,
      available: false,
      browser: { kind: 'chrome', path: '/mock/chrome' },
      selection: {
        source: 'system',
        executablePath: '/mock/chrome',
      },
      options: [{ kind: 'chrome', path: '/mock/chrome' }],
      isolated: {
        available: false,
        dockerAvailable: false,
        imageReady: false,
      },
      installation: {
        state: 'ready',
        agentBrowserVersion: '0.32.3',
        installedVersion: '0.32.3',
        updateAvailable: false,
        error: '',
      },
      message: '',
    }),
  }))
  await openFarming(page)
  await page.getByTestId('code-nav-plugins').click()
  const browserPlugin = page.getByTestId('code-plugin-browser')
  await expect(browserPlugin.getByRole('group', { name: 'Browser options' }))
    .toContainText('Browser in Docker (Experimental)Docker required')
  await expect(browserPlugin.getByRole('button', { name: 'Install (about 2 GB)' })).toHaveCount(0)
  await expect(browserPlugin.getByRole('link', { name: 'Install Docker' }))
    .toHaveAttribute('href', 'https://docs.docker.com/engine/install/')
})

test('keeps extension cards compact and opens the full description on demand', async ({
  page,
}) => {
  const longDescription = [
    'A deliberately long extension description that should stay compact in the grid.',
    'It contains enough text to span several lines and prove that one verbose item cannot stretch its row.',
    'The complete text remains available in the explicit details dialog.',
  ].join(' ')
  await page.route('**/api/agent-extensions', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      agents: [{
        id: 'codex',
        name: 'codex',
        description: 'Codex CLI',
        discoverySupported: true,
        homes: [{
          id: 'default',
          extensions: [{
            id: '$short',
            command: '$short',
            name: 'Short skill',
            description: 'Short description.',
            kind: 'skill',
            scope: 'Personal',
          }, {
            id: '$long',
            command: '$long',
            name: 'Long skill',
            description: longDescription,
            kind: 'skill',
            scope: 'Personal',
            sourceFile: '/tmp/skills/long/SKILL.md',
          }, {
            id: '$long',
            command: '$long-copy',
            name: 'Long skill copy',
            description: 'A second source can legitimately expose the same extension id.',
            kind: 'skill',
            scope: 'Plugin',
            sourceFile: '/tmp/plugins/example/skills/long/SKILL.md',
          }, {
            id: 'plugin:sample',
            command: 'plugin:sample',
            name: 'Sample plugin',
            description: 'Plugin description.',
            kind: 'plugin',
            scope: 'Plugin',
          }, {
            id: '/sample',
            command: '/sample',
            name: 'Sample command',
            description: 'Command description.',
            kind: 'command',
            scope: 'Personal',
          }, {
            id: 'hook:sample',
            command: 'hook:sample',
            name: 'Sample hook',
            description: 'Hook description.',
            kind: 'hook',
            scope: 'Plugin',
          }],
        }, {
          id: 'work',
          path: '/tmp/codex-work',
          extensions: [{
            id: '$work-only',
            command: '$work-only',
            name: 'Work-only skill',
            description: 'Only available in the work Home.',
            kind: 'skill',
            scope: 'Project',
          }],
        }],
      }],
    }),
  }))
  await openFarming(page)
  await page.getByTestId('code-nav-plugins').click()
  await page.getByTestId('code-plugin-tab-extensions').click()
  await page.getByTestId('code-plugin-extension-kind-skill').click()

  const cards = page.locator('.code-plugin-extension')
  await expect(page.getByTestId('code-plugin-extension-home-codex-default')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('code-plugin-extension-kind-skill')).toHaveAttribute('aria-selected', 'true')
  await expect(cards).toHaveCount(3)
  const geometry = await cards.evaluateAll(elements => elements.map(element => {
    const description = element.querySelector('.code-plugin-extension-description')
    return {
      height: element.getBoundingClientRect().height,
      whiteSpace: description ? getComputedStyle(description).whiteSpace : '',
    }
  }))
  expect(geometry.every(item => item.height >= 78 && item.whiteSpace === 'nowrap')).toBe(true)

  await expect(page.getByTestId('code-plugin-extension-kind-mcp')).toBeDisabled()
  await expect(page.getByTestId('code-plugin-extension-kind-hook')).toContainText('Hooks')
  await expect(page.getByTestId('code-plugin-extension-kind-hook')).toContainText('1')
  await expect(page.getByTestId('code-plugin-extension-kind-plugin')).toContainText('Plugins')
  await expect(page.getByTestId('code-plugin-extension-kind-command')).toContainText('Commands')

  await page.getByTestId('code-plugin-extension-kind-plugin').click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Sample plugin')
  await page.getByTestId('code-plugin-extension-kind-skill').click()
  await expect(cards).toHaveCount(3)

  await page.getByTestId('code-plugin-extension-home-codex-work').click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Work-only skill')
  await expect(page.getByTestId('code-plugin-extension-kind-plugin')).toBeDisabled()
  await page.getByTestId('code-plugin-extension-home-codex-default').click()

  await page.getByLabel('Search extensions').fill('deliberately long extension')
  await expect(cards).toHaveCount(1)
  const longSkillCard = cards.filter({ hasText: 'Long skill' })
  await longSkillCard.click()
  const detail = page.getByTestId('code-plugin-detail-dialog')
  await expect(detail).toBeVisible()
  await expect(detail.getByText(longDescription, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(longSkillCard).toBeFocused()
})

test('loads Agent Home and extension counts when Plugins opens', async ({ page }) => {
  let extensionRequests = 0
  let releaseResponse = () => {}
  const responseGate = new Promise<void>(resolve => {
    releaseResponse = resolve
  })
  await page.route('**/api/agent-extensions', async route => {
    extensionRequests += 1
    await responseGate
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        agents: [{
          id: 'codex',
          name: 'codex',
          description: 'Codex CLI',
          discoverySupported: true,
          homes: [{
            id: 'default',
            extensions: [{
              id: '$review',
              command: '$review',
              name: 'Review',
              description: 'Review changes.',
              kind: 'skill',
              scope: 'Personal',
            }],
          }, {
            id: 'work',
            extensions: [{
              id: 'mcp:browser',
              command: 'mcp:browser',
              name: 'Browser',
              description: 'Operate a browser.',
              kind: 'mcp',
              scope: 'Personal',
            }],
          }],
        }],
      }),
    })
  })

  await openFarming(page)
  await page.getByTestId('code-nav-plugins').click()

  const homesTab = page.getByTestId('code-plugin-tab-homes')
  const extensionsTab = page.getByTestId('code-plugin-tab-extensions')
  await expect.poll(() => extensionRequests).toBe(1)
  await expect(homesTab.locator('small')).toHaveText('…')
  await expect(extensionsTab.locator('small')).toHaveText('…')

  releaseResponse()
  await expect(homesTab.locator('small')).toHaveText('2')
  await expect(extensionsTab.locator('small')).toHaveText('2')
})

test('keeps an edited browser address until Enter submits it', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-address-draft')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  await openFarming(page)

  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()

  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const addressInput = page.getByRole('textbox', { name: 'Browser address' })
  await expect(addressInput).toBeVisible({ timeout: 30_000 })
  await addressInput.fill(targetUrl)

  const competingUrl = `${targetUrl}?agent-navigation=1`
  const competingNavigation = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/navigate`, {
    data: { url: competingUrl },
  })
  expect(competingNavigation.ok()).toBeTruthy()
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).url).toBe(competingUrl)
  await expect(addressInput).toHaveValue(targetUrl)

  await addressInput.press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).url).toBe(targetUrl)
})

test('uses the registered Desktop native Browser surface and explicit control handoff', async ({
  page,
  workspaceRoot,
}) => {
  await installDesktopNativeBrowserBridge(page)
  const workspace = path.join(workspaceRoot, 'desktop-native-browser-viewer')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  await openFarming(page)

  await expect.poll(() => page.evaluate(() => {
    const state = (window as unknown as {
      __farmingNativeBrowserE2E?: { adapterRegistered: boolean }
    }).__farmingNativeBrowserE2E
    return state?.adapterRegistered === true
  })).toBeTruthy()

  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      agentId,
      desktopAdapterId: 'desktop-e2e-native-adapter',
      rootId: projectFilesWorkspaceId(workspace),
      source: 'desktop',
      url: 'https://native-browser.test/',
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()

  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  await expect(viewer.getByTestId('farming-browser-native-surface')).toBeVisible()
  await expect.poll(() => page.evaluate(id => {
    const state = (window as unknown as {
      __farmingNativeBrowserE2E?: {
        mounted: Array<{ generation: number, resourceId: string }>
      }
    }).__farmingNativeBrowserE2E
    return state?.mounted.some(mount => mount.resourceId === id) === true
  }, createdBrowser.id)).toBeTruthy()
  await expect(viewer).toContainText('Agent control')
  const takeControl = viewer.getByRole('button', { name: 'Take control' })
  await expect(takeControl).toBeVisible()
  await takeControl.click()
  await expect(viewer).toContainText('You have control')

  const address = viewer.getByRole('textbox', { name: 'Browser address' })
  await address.fill('example.test/native')
  await address.press('Enter')
  await expect(address).toHaveValue('https://example.test/native')

  await viewer.getByRole('button', { name: 'Return to Agent' }).click()
  await expect(viewer).toContainText('Agent control')
  const nativeState = await page.evaluate(() => {
    const state = (window as unknown as {
      __farmingNativeBrowserE2E?: {
        commands: Array<{ operation: string, resourceId: string }>
        mounted: Array<{ generation: number, resourceId: string }>
      }
    }).__farmingNativeBrowserE2E
    return {
      commands: state?.commands || [],
      mounted: state?.mounted || [],
    }
  })
  expect(nativeState.commands.map(command => command.operation)).toEqual(expect.arrayContaining([
    'bind-tab',
    'commit-control',
    'navigate',
    'prepare-control',
    'start',
  ]))
  expect(nativeState.mounted.some(mount => mount.resourceId === createdBrowser.id)).toBeTruthy()

  await page.request.delete(`/farming/api/browsers/${createdBrowser.id}`)
})

test('normalizes a bare address and clears a recovered navigation error', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-address-recovery')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()
  await openFarming(page)

  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  const addressInput = viewer.getByRole('textbox', { name: 'Browser address' })
  await expect(addressInput).toBeVisible({ timeout: 30_000 })

  const bareTarget = targetUrl.replace(/^http:\/\//, '')
  await addressInput.fill(bareTarget)
  await addressInput.press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).url).toBe(targetUrl)
  await expect(addressInput).toHaveValue(targetUrl)

  await addressInput.fill(`${targetUrl}closed`)
  await addressInput.press('Enter')
  await expect(viewer.getByRole('alert')).toContainText('ERR_EMPTY_RESPONSE')

  await addressInput.fill(bareTarget)
  await addressInput.press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).title)
    .toBe('Browser Interaction Lab')
  await expect(viewer.getByRole('alert')).toHaveCount(0)
  await expect(viewer.locator('form')).toHaveAttribute('aria-busy', 'false')
})

test('preserves remote Browser editing, clipboard, pointer and focus semantics', async ({ page, workspaceRoot }, testInfo) => {
  test.setTimeout(120_000)
  const workspace = path.join(workspaceRoot, 'browser-input-contract')
  fs.mkdirSync(workspace, { recursive: true })
  await page.request.post('/farming/api/settings', { data: { browserExtensionEnabled: true } })
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const create = await page.request.post('/farming/api/browsers', { data: { rootId: projectFilesWorkspaceId(workspace), agentId } })
  expect(create.ok()).toBeTruthy()
  const { id } = await create.json() as { id: string }
  const action = async (expression: string) => {
    const response = await page.request.post(`/farming/api/browsers/${id}/action`, { data: { kind: 'eval', expression } })
    expect(response.ok(), await response.text()).toBeTruthy()
    return (await response.json() as { result: unknown }).result
  }
  try {
    expect((await page.request.post(`/farming/api/browsers/${id}/start`)).ok()).toBeTruthy()
    await openFarming(page)
    const section = await openAgentBrowserSection(page, agentId)
    await section.getByTestId('farming-browser-row').click()
    const viewer = page.getByTestId('farming-browser-viewer')
    const canvas = viewer.locator('canvas')
    const proxy = viewer.getByRole('textbox', { name: 'Browser text input' })
    const address = viewer.getByRole('textbox', { name: 'Browser address' })
    await address.fill(`${targetUrl}input-lab`)
    await address.press('Enter')
    await expect.poll(() => action('Boolean(window.editor)')).toBe(true)
    const focus = async (selector: string) => {
      const point = await action(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+20,y:r.y+20}})()`) as { x: number; y: number }
      await clickBrowserPoint(canvas, point.x, point.y)
      await expect(proxy).toBeFocused()
      await expect.poll(async () => ({ active: await action('document.activeElement.id'), errors: await viewer.getByRole('alert').allTextContents() })).toEqual({active: selector.slice(1), errors: []})
    }
    await focus('#name')
    const sample = `a.b, /;:'"[]{}-=+_!?@#$%^&*()`
    await page.keyboard.type(sample)
    await expect.poll(() => action('document.querySelector("#name").value')).toBe(sample)
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('alpha beta')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('alpha beta')
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.type('!')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('alpha bet!')
    await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('alpha beta')
    await page.keyboard.press('End')
    await page.keyboard.insertText(' 中文🙂')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('alpha beta 中文🙂')

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('ControlOrMeta+C')
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('alpha beta 中文🙂')
    await page.keyboard.press('ControlOrMeta+X')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('')
    await page.keyboard.press('ControlOrMeta+V')
    await expect.poll(() => action('document.querySelector("#name").value')).toBe('alpha beta 中文🙂')

    // HTTP deployments lack navigator.clipboard; exercise their copy path too.
    const clipboard = await page.evaluateHandle(() => navigator.clipboard)
    try {
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }))
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type('HTTP.copy')
      await expect.poll(() => action('document.querySelector("#name").value')).toBe('HTTP.copy')
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.press('ControlOrMeta+C')
      await expect.poll(() => clipboard.evaluate(value => value.readText())).toBe('HTTP.copy')
    } finally {
      await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'))
      await clipboard.dispose()
    }

    await focus('#multiline')
    await page.keyboard.type('line1')
    await page.keyboard.press('Enter')
    await page.keyboard.type('line2')
    await expect.poll(() => action('document.querySelector("#multiline").value')).toBe('line1\nline2')
    await page.keyboard.down('Backspace')
    await page.keyboard.down('Backspace')
    await page.keyboard.up('Backspace')
    await expect.poll(() => action('document.querySelector("#multiline").value')).toBe('line1\nlin')
    await expect.poll(() => action('window.inputEvents.some(e=>e.type==="keydown"&&e.key==="Backspace"&&e.repeat)')).toBe(true)
    // Exercise composition commit and cancellation through the local IME proxy.
    await proxy.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })))
    await proxy.fill('intermediate')
    await proxy.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' })))
    await expect.poll(() => action('document.querySelector("#multiline").value')).toBe('line1\nlin中文')
    await proxy.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })))
    await proxy.fill('cancelled')
    await proxy.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })))
    await expect.poll(() => action('document.querySelector("#multiline").value')).toBe('line1\nlin中文')

    await page.keyboard.down('Shift')
    await address.click()
    await expect.poll(async () => (await action('window.inputEvents') as Array<{type:string;key:string}>).filter(e => e.type === 'keyup' && e.key === 'Shift').length).toBeGreaterThan(0)
    await page.keyboard.up('Shift')
    await focus('#rich')
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Rich.editor')
    await expect.poll(() => action('document.querySelector("#rich").textContent')).toBe('Rich.editor')
    await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => action('document.querySelector("#rich").textContent')).toBe('Rich text')

    await action('window.editor.focus()')
    await proxy.focus()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('const punctuation = "a.b";')
    await expect.poll(() => action('window.editor.getValue()')).toBe('const punctuation = "a.b";')
    await action('window.editor.pushUndoStop()')
    await page.keyboard.type('.')
    await expect.poll(() => action('window.editor.getValue()')).toBe('const punctuation = "a.b";.')
    await page.keyboard.press('ControlOrMeta+Z')
    await expect.poll(() => action('window.editor.getValue()')).toBe('const punctuation = "a.b";')
    await page.keyboard.press('ControlOrMeta+Shift+Z')
    await expect.poll(() => action('window.editor.getValue()')).toBe('const punctuation = "a.b";.')

    const point = await action('(()=>{const r=document.querySelector("#name").getBoundingClientRect();return {x:r.x+30,y:r.y+20}})()') as { x:number;y:number }
    const box = await canvas.boundingBox()
    const dimensions = await canvas.evaluate(c => ({ width:(c as HTMLCanvasElement).width,height:(c as HTMLCanvasElement).height }))
    if (!box) throw new Error('Viewer canvas missing')
    await canvas.dblclick({position:{x:point.x*box.width/dimensions.width,y:point.y*box.height/dimensions.height}})
    await expect.poll(async () => (await action('window.inputEvents') as Array<{type:string}>).some(e=>e.type==='dblclick')).toBe(true)
    const dragPoint = await action('(()=>{const r=document.querySelector("#drag").getBoundingClientRect();return {x:r.x+20,y:r.y+20}})()') as { x:number;y:number }
    const dragX = box.x + dragPoint.x * box.width / dimensions.width
    const dragY = box.y + dragPoint.y * box.height / dimensions.height
    await page.mouse.move(dragX, dragY)
    await page.mouse.down()
    await page.mouse.move(dragX + 40, dragY + 10, {steps:5})
    await page.mouse.up()
    await expect.poll(() => action('window.inputEvents.some(e=>e.type==="mousemove"&&e.buttons===1)')).toBe(true)
    await expect(viewer.getByRole('alert')).toHaveCount(0)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => { document.body.dataset.appearance = value }, appearance)
      await testInfo.attach(`browser-input-${appearance}`, {body:await viewer.screenshot(),contentType:'image/png'})
    }
    // A cut must not delete a new selection while local clipboard access waits.
    await focus('#name')
    await page.keyboard.press('ControlOrMeta+A')
    try {
      await page.evaluate(browserId => {
        const original = navigator.clipboard
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async (text: string) => {
            const changed = await fetch(`/farming/api/browsers/${browserId}/action`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ kind: 'eval', expression: 'document.querySelector("#name").value="changed during copy"' }),
            })
            if (!changed.ok) throw new Error('Could not change the test selection')
            await original.writeText(text)
          },
        } })
      }, id)
      await page.keyboard.press('ControlOrMeta+X')
      await expect(viewer.getByRole('alert')).toContainText('Selection changed before cut')
      await expect.poll(() => action('document.querySelector("#name").value')).toBe('changed during copy')
    } finally {
      await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'))
    }
  } finally {
    await page.request.delete(`/farming/api/browsers/${id}`)
  }
})

test('forwards Backspace and Delete from shared Browser control', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-viewer-delete-keys')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()
  await openFarming(page)

  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  const canvas = viewer.locator('canvas')
  await expect(canvas).toBeVisible({ timeout: 30_000 })
  const addressInput = viewer.getByRole('textbox', { name: 'Browser address' })
  await addressInput.fill(targetUrl)
  await addressInput.press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).title)
    .toBe('Browser Interaction Lab')

  const focusResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/action`, {
    data: { kind: 'focus', selector: '#name' },
  })
  expect(focusResponse.ok()).toBeTruthy()
  const textInput = viewer.getByRole('textbox', { name: 'Browser text input' })
  await textInput.evaluate(element => (element as HTMLTextAreaElement).focus())
  await expect(textInput).toBeFocused()
  await page.keyboard.type('abcd')
  await expect.poll(() => browserInputValue(page, createdBrowser.id)).toBe('abcd')
  await page.keyboard.press('Backspace')
  await expect.poll(() => browserInputValue(page, createdBrowser.id)).toBe('abc')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Delete')
  await expect.poll(() => browserInputValue(page, createdBrowser.id)).toBe('ab')

  await page.request.delete(`/farming/api/browsers/${createdBrowser.id}`)
})

test('promotes a website popup into a shared Browser tab Resource', async ({
  page,
  workspaceRoot,
}) => {
  const workspace = path.join(workspaceRoot, 'browser-tabs')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: {
      rootId: projectFilesWorkspaceId(workspace),
      agentId,
      url: targetUrl,
    },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()
  await openFarming(page)

  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  await expect(viewer.locator('canvas')).toBeVisible({ timeout: 30_000 })
  const popupResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/action`, {
    data: { kind: 'click', selector: '#new-tab' },
  })
  expect(popupResponse.ok()).toBeTruthy()

  await expect(browserSection.getByTestId('farming-browser-row')).toHaveCount(2)
  await expect(viewer.getByRole('textbox', { name: 'Browser address' }))
    .toHaveValue(`${targetUrl}tab-destination`)
  await expect(browserSection.locator('.farming-browser-row.active')).toContainText('Popup destination')

  const originalRow = browserSection.locator(`[data-browser-id="${createdBrowser.id}"]`)
  await originalRow.click()
  await expect(viewer.getByRole('textbox', { name: 'Browser address' })).toHaveValue(targetUrl)
})

test('keeps Browser startup, navigation, frames, and interaction within local budgets', async ({
  page,
  workspaceRoot,
}, testInfo) => {
  const workspace = path.join(workspaceRoot, 'browser-performance')
  fs.mkdirSync(workspace, { recursive: true })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }

  const startupAt = performance.now()
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()
  const startupMs = performance.now() - startupAt
  await openFarming(page)
  const browserSection = await openAgentBrowserSection(page, agentId)
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  const canvas = viewer.locator('canvas')
  await expect(canvas).toBeVisible({ timeout: 30_000 })
  await canvas.evaluate(element => {
    const context = (element as HTMLCanvasElement).getContext('2d')
    if (!context) throw new Error('Browser canvas has no 2D context')
    const originalDrawImage = context.drawImage.bind(context)
    const frameTimes: number[] = []
    ;(window as typeof window & { __farmingBrowserFrameTimes?: number[] }).__farmingBrowserFrameTimes = frameTimes
    context.drawImage = ((...args: Parameters<CanvasRenderingContext2D['drawImage']>) => {
      frameTimes.push(performance.now())
      return originalDrawImage(...args)
    }) as CanvasRenderingContext2D['drawImage']
  })

  const navigationAt = performance.now()
  const addressInput = viewer.getByRole('textbox', { name: 'Browser address' })
  await addressInput.fill(`${targetUrl}?performance=1`)
  await addressInput.press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).title)
    .toBe('Browser Interaction Lab')
  const navigationMs = performance.now() - navigationAt
  await expect.poll(async () => canvas.evaluate(() =>
    (window as typeof window & { __farmingBrowserFrameTimes?: number[] }).__farmingBrowserFrameTimes?.length || 0
  )).toBeGreaterThanOrEqual(20)
  const frameTimes = await canvas.evaluate(() =>
    (window as typeof window & { __farmingBrowserFrameTimes?: number[] }).__farmingBrowserFrameTimes || []
  )

  const interactionAt = performance.now()
  await clickBrowserPoint(canvas, 330, 207)
  const textInput = viewer.getByRole('textbox', { name: 'Browser text input' })
  await expect(textInput).toBeFocused()
  await page.keyboard.insertText('性能测试')
  await clickBrowserPoint(canvas, 620, 207)
  await expect.poll(async () => (await browserSnapshot(page, createdBrowser.id)).title)
    .toBe('Done 性能测试')
  const interactionMs = performance.now() - interactionAt
  const frameWindowMs = Math.max(1, frameTimes.at(-1)! - frameTimes[0])
  const metrics = {
    startupMs: Math.round(startupMs),
    navigationMs: Math.round(navigationMs),
    interactionMs: Math.round(interactionMs),
    frameCount: frameTimes.length,
    observedFps: Math.round(frameTimes.length * 1_000 / frameWindowMs),
  }
  console.log(`browser-performance ${JSON.stringify(metrics)}`)
  await testInfo.attach('browser-performance.json', {
    body: Buffer.from(JSON.stringify(metrics, null, 2)),
    contentType: 'application/json',
  })
  expect(metrics.startupMs).toBeLessThan(5_000)
  expect(metrics.navigationMs).toBeLessThan(2_000)
  expect(metrics.interactionMs).toBeLessThan(2_000)
  expect(metrics.observedFps).toBeGreaterThanOrEqual(20)

  await page.request.delete(`/farming/api/browsers/${createdBrowser.id}`)
})

test('uses Farming dark colors for the Browser source menu', async ({ page }) => {
  await openFarming(page)
  await page.getByTestId('code-nav-plugins').click()
  const pluginsPanel = page.getByTestId('code-plugins-panel')
  const browserSources = pluginsPanel.getByRole('group', { name: 'Browser options' })

  await page.evaluate(() => {
    document.body.dataset.appearance = 'dark'
  })
  await expect(browserSources).toBeVisible({ timeout: 30_000 })
  const firstSource = browserSources.locator('.code-plugin-browser-source').first()
  await expect(firstSource).toHaveCSS('background-color', 'rgb(34, 34, 34)')
  await expect(firstSource).toHaveCSS('border-radius', '8px')
  await expect(firstSource.locator('strong')).toHaveCSS('color', 'rgb(255, 255, 255)')
})

test('shows concurrent Browser sources and existing Chrome setup', async ({ page }, testInfo) => {
  const connectorDirectoryActions: string[] = []
  let connectorDirectoryPrepared = false
  let connectorConnected = false
  const connectorCapability = () => ({
    installed: connectorDirectoryPrepared,
    connected: connectorConnected,
    extensionPath: '/Users/farming/farming-browser-connector',
    sizeBytes: 196_608,
    integrity: connectorDirectoryPrepared ? 'valid' : 'missing',
  })
  await page.route(/\/api\/browsers\/extension(?:\?.*)?$/, async route => {
    await route.fulfill({
      contentType: 'application/json',
      status: 200,
      body: JSON.stringify(connectorCapability()),
    })
  })
  await page.route('**/api/browsers/extension/prepare', async route => {
    const method = route.request().method()
    connectorDirectoryActions.push(method)
    connectorDirectoryPrepared = method === 'POST'
    await route.fulfill({
      contentType: 'application/json',
      status: 200,
      body: JSON.stringify(connectorCapability()),
    })
  })
  await openFarming(page)
  await page.getByTestId('code-nav-plugins').click()
  const pluginsPanel = page.getByTestId('code-plugins-panel')
  const browserSources = pluginsPanel.getByRole('group', { name: 'Browser options' })

  await expect(pluginsPanel.getByRole('combobox', { name: 'Browser permissions' })).toHaveCount(0)
  await expect(browserSources).toContainText('New browser')
  await expect(browserSources).toContainText('My Chrome')
  await expect(browserSources).toContainText('Browser in Docker (Experimental)')
  await expect(browserSources.locator('.code-plugin-browser-source')).toHaveCount(3)
  await expect(pluginsPanel.getByRole('textbox', { name: 'CDP address' })).toHaveCount(0)
  await expect(pluginsPanel.getByRole('button', { name: 'Configure CDP' })).toHaveCount(0)
  await expect(pluginsPanel.getByRole('textbox', { name: 'Bundled extension directory' })).toHaveCount(0)
  await expect(pluginsPanel.getByRole('button', { name: 'Copy directory' })).toHaveCount(0)
  const myChrome = browserSources.locator('.code-plugin-browser-source').filter({ hasText: 'My Chrome' })
  const connectorDetails = myChrome.getByTestId('browser-connector-details')
  await expect(connectorDetails).toHaveCount(0)
  const prepareConnector = myChrome.getByRole('button', { name: 'Prepare Chrome extension folder' })
  await expect(prepareConnector).toBeVisible()
  await expect(myChrome.locator('.code-plugin-browser-source-actions > *')).toHaveText([
    'Prepare Chrome extension folder',
    'Installation steps',
  ])
  await page.evaluate(() => {
    Object.assign(window, { __connectorGuideOpened: 0 })
    window.open = () => {
      Object.assign(window, { __connectorGuideOpened: 1 })
      return null
    }
  })
  await prepareConnector.click()
  await expect.poll(() => connectorDirectoryActions).toEqual(['POST'])
  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { __connectorGuideOpened?: number }
  ).__connectorGuideOpened)).toBe(0)
  const removeConnector = myChrome.getByRole('button', { name: 'Remove Chrome extension folder' })
  await expect(removeConnector).toBeEnabled()
  await expect(connectorDetails).toContainText('Copy the address below into Chrome\'s address bar')
  await expect(connectorDetails).toContainText('Chrome Extensions pagechrome://extensionsCopy address')
  await expect(connectorDetails).toContainText('Chrome extension folder/Users/farming/farming-browser-connector')
  await expect(connectorDetails).toContainText('Size192.0 KiBIntegrityComplete')
  await page.evaluate(() => {
    Object.assign(window, { __copiedChromeExtensionsAddress: '' })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          Object.assign(window, { __copiedChromeExtensionsAddress: value })
        },
      },
    })
  })
  await myChrome.getByRole('button', { name: 'chrome://extensions Copy address' }).click()
  await expect(myChrome.getByRole('button', { name: 'chrome://extensions Copied' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { __copiedChromeExtensionsAddress?: string }
  ).__copiedChromeExtensionsAddress)).toBe('chrome://extensions')
  await expect(myChrome.getByRole('link', { name: 'Installation steps' })).toBeVisible()
  await expect(myChrome.locator('.code-plugin-browser-source-heading')).toContainText('Currently unavailable')
  connectorConnected = true
  await expect(myChrome.locator('.code-plugin-browser-source-heading')).toContainText('Available', { timeout: 5_000 })
  const screenshot = testInfo.outputPath('browser-sources.png')
  await pluginsPanel.screenshot({ path: screenshot })
  await testInfo.attach('browser-sources', { path: screenshot, contentType: 'image/png' })
  connectorConnected = false
  await expect(myChrome.locator('.code-plugin-browser-source-heading')).toContainText(
    'Currently unavailable',
    { timeout: 5_000 },
  )
  await expect(removeConnector).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await removeConnector.click()
  await expect.poll(() => connectorDirectoryActions).toEqual(['POST', 'DELETE'])
  await expect(prepareConnector).toBeEnabled()
  await expect(connectorDetails).toHaveCount(0)
})

test('matches the focused Viewer viewport and restores the previous Viewer on close', async ({
  browser,
  page,
  workspaceRoot,
}, testInfo) => {
  const workspace = path.join(workspaceRoot, 'release-dashboard')
  fs.mkdirSync(workspace, { recursive: true })
  await testInfo.attach('target-url', { body: targetUrl, contentType: 'text/plain' })
  const enableResponse = await page.request.post('/farming/api/settings', {
    data: { browserExtensionEnabled: true, instanceName: 'Farming Demo' },
  })
  expect(enableResponse.ok()).toBeTruthy()
  const agentId = await createBrowserOwnerAgent(page, workspace)
  await openFarming(page)

  const browserSection = page.locator(
    `[data-testid="code-agent-resource-slot"][data-agent-id="${agentId}"]`,
  ).getByTestId('farming-browser-section')
  await expect(browserSection).toHaveCount(0)
  await page.getByTestId('code-nav-plugins').click()
  const pluginsPanel = page.getByTestId('code-plugins-panel')
  await expect(pluginsPanel.getByTestId('code-plugin-section-farming')).toBeVisible()
  await pluginsPanel.getByTestId('code-plugin-tab-homes').click()
  await expect(pluginsPanel.getByTestId('code-plugin-section-agent-codex-default')).toBeVisible()
  await expect(pluginsPanel.getByTestId('code-plugin-section-agent-claude-default')).toBeVisible()
  await pluginsPanel.getByTestId('code-plugin-tab-farming').click()
  const browserPlugin = pluginsPanel.getByTestId('code-plugin-browser')
  const browserToggle = browserPlugin.getByRole('button', { name: 'Disable' })
  const browserHint = pluginsPanel.getByText(
    'Let Agents open and operate webpages.',
    { exact: true },
  )
  await expect(pluginsPanel.getByRole('heading', { name: 'Browser', exact: true })).toBeVisible()
  await expect(browserPlugin.getByText('New browser', { exact: true })).toBeVisible()
  await expect(browserHint).toBeVisible()
  expect(await browserHint.evaluate(element => ({
    horizontallyClipped: element.scrollWidth > element.clientWidth,
    verticallyClipped: element.scrollHeight > element.clientHeight,
    textOverflow: getComputedStyle(element).textOverflow,
    whiteSpace: getComputedStyle(element).whiteSpace,
  }))).toEqual({
    horizontallyClipped: false,
    verticallyClipped: false,
    textOverflow: 'clip',
    whiteSpace: 'normal',
  })
  await expect(browserToggle).toHaveAttribute('aria-pressed', 'true')
  const pluginScreenshot = testInfo.outputPath('browser-plugin-system-browser.png')
  await pluginsPanel.screenshot({ path: pluginScreenshot })
  await testInfo.attach('browser-plugin-system-browser', {
    path: pluginScreenshot,
    contentType: 'image/png',
  })
  await browserToggle.click()
  await expect(browserPlugin.getByRole('button', { name: 'Enable' })).toHaveAttribute('aria-pressed', 'false')
  await expect(browserSection).toHaveCount(0)
  await browserPlugin.getByRole('button', { name: 'Enable' }).click()
  await expect(browserPlugin.getByRole('button', { name: 'Disable' })).toHaveAttribute('aria-pressed', 'true')
  await expect(browserSection).toHaveCount(0)
  await pluginsPanel.getByRole('button', { name: 'Back', exact: true }).click()
  const createResponse = await page.request.post('/farming/api/browsers', {
    data: { rootId: projectFilesWorkspaceId(workspace), agentId },
  })
  expect(createResponse.ok()).toBeTruthy()
  const createdBrowser = await createResponse.json() as { id: string }
  const startResponse = await page.request.post(`/farming/api/browsers/${createdBrowser.id}/start`)
  expect(startResponse.ok()).toBeTruthy()
  await openAgentBrowserSection(page, agentId)
  await expect(browserSection).toBeVisible()
  await expect(browserSection.locator('.farming-browser-section-toggle small')).toHaveText('1')
  await browserSection.getByTestId('farming-browser-row').click()
  const viewer = page.getByTestId('farming-browser-viewer')
  const desktopCanvas = viewer.locator('canvas')
  await expect(desktopCanvas).toBeVisible({ timeout: 30_000 })
  await expect(viewer.getByRole('button', { name: 'Back to Agent' })).toBeVisible()

  const browserId = new URL(page.url()).searchParams.get('browser')
  expect(browserId).toMatch(/^browser_/)
  await page.getByRole('textbox', { name: 'Browser address' }).fill(targetUrl)
  await page.getByRole('textbox', { name: 'Browser address' }).press('Enter')
  await expect.poll(async () => (await browserSnapshot(page, browserId!)).title).toBe('Browser Interaction Lab')
  const readDesktopFrameSize = () => desktopCanvas.evaluate(canvas => [
    (canvas as HTMLCanvasElement).width,
    (canvas as HTMLCanvasElement).height,
  ])
  await expect.poll(async () => {
    const [width, height] = await readDesktopFrameSize()
    return width >= 320 && height >= 240
  }).toBe(true)
  await expect.poll(async () => viewer.locator('.farming-browser-viewport').evaluate(element => {
    const canvas = element.querySelector('canvas') as HTMLCanvasElement | null
    if (!canvas) {
      return false
    }
    const rect = canvas.getBoundingClientRect()
    return canvas.width === element.clientWidth
      && canvas.height === element.clientHeight
      && Math.round(rect.width) === element.clientWidth
      && Math.round(rect.height) === element.clientHeight
  })).toBe(true)
  const desktopFrameSize = await readDesktopFrameSize()

  await clickBrowserPoint(desktopCanvas, 330, 207)
  await page.keyboard.type('release-readiness')
  await clickBrowserPoint(desktopCanvas, 620, 207)
  await expect.poll(async () => (await browserSnapshot(page, browserId!)).title).toBe('Done release-readiness')
  await expect.poll(async () => (await browserSnapshot(page, browserId!)).accessibilityTree)
    .toContain('COMPLETED: release-readiness')
  await expect.poll(
    () => completionResultPixels(desktopCanvas),
    { message: 'Browser Viewer should paint the completed page before screenshot capture' },
  ).toBeGreaterThan(20)

  const desktopScreenshot = testInfo.outputPath('browser-desktop.png')
  await page.screenshot({ path: desktopScreenshot, fullPage: true })
  await testInfo.attach('browser-desktop', { path: desktopScreenshot, contentType: 'image/png' })

  const cliSnapshot = await runBrowserCliResult<{
    title: string
    accessibilityTree: string
  }>(['snapshot', browserId!])
  expect(cliSnapshot.title).toBe('Done release-readiness')
  expect(cliSnapshot.accessibilityTree).toContain('COMPLETED: release-readiness')
  await runBrowserCli(['fill', browserId!, 'css=#name', 'ssh-agent-cli'])
  await runBrowserCli(['click', browserId!, 'css=#complete'])
  await expect.poll(async () => (await browserSnapshot(page, browserId!)).title).toBe('Done ssh-agent-cli')

  const waited = await runBrowserCliResult<{ waited: string }>([
    'wait',
    browserId!,
    '--text',
    'ASYNC READY',
    '--timeout',
    '5000',
  ])
  expect(waited.waited).toBe('text')
  const exactText = await runBrowserCliResult<{ text: string }>([
    'get',
    browserId!,
    'text',
    'css=#async-status',
  ])
  expect(exactText.text).toBe('ASYNC READY')

  await runBrowserCli(['check', browserId!, 'css=#agree'])
  const checked = await runBrowserCliResult<{ checked: boolean }>([
    'is',
    browserId!,
    'checked',
    'css=#agree',
  ])
  expect(checked.checked).toBe(true)
  await runBrowserCli(['select', browserId!, 'css=#choice', 'b'])
  const evaluated = await runBrowserCliResult<{ result: { choice: string, title: string } }>([
    'eval',
    browserId!,
    '({choice:document.querySelector("#choice").value,title:document.title})',
  ])
  expect(evaluated.result).toEqual({ choice: 'b', title: 'Done ssh-agent-cli' })

  await runBrowserCli(['storage', browserId!, 'local', 'set', 'theme', 'dark'])
  const storageValue = await runBrowserCliResult<{ value: string }>([
    'storage',
    browserId!,
    'local',
    'get',
    'theme',
  ])
  expect(storageValue.value).toBe('dark')
  await runBrowserCli(['cookies', browserId!, 'set', 'browser_mode', 'test'])
  const cookies = await runBrowserCliResult<{ cookies: Array<{ name: string, value: string }> }>([
    'cookies',
    browserId!,
    'get',
  ])
  expect(cookies.cookies).toContainEqual(expect.objectContaining({
    name: 'browser_mode',
    value: 'test',
  }))

  const consoleMessages = await runBrowserCliResult<{ messages: Array<{ text: string }> }>([
    'console',
    browserId!,
  ])
  expect(consoleMessages.messages.some(message => message.text.includes('browser-lab-ready'))).toBe(true)
  const networkRequests = await runBrowserCliResult<{ requests: Array<{ url: string }> }>([
    'network',
    browserId!,
    'requests',
    '--filter',
    'api/status',
  ])
  expect(networkRequests.requests.some(request => request.url.includes('/api/status'))).toBe(true)

  const uploadPath = path.join(workspace, 'browser-upload.txt')
  fs.writeFileSync(uploadPath, 'browser-upload-body')
  await runBrowserCli(['upload', browserId!, 'css=#upload', uploadPath])
  const uploadName = await runBrowserCliResult<{ result: string }>([
    'eval',
    browserId!,
    'document.querySelector("#upload").files[0].name',
  ])
  expect(uploadName.result).toBe('browser-upload.txt')

  await runBrowserCli(['frame', browserId!, 'css=#embedded'])
  const frameText = await runBrowserCliResult<{ text: string }>([
    'get',
    browserId!,
    'text',
    'css=#inside-frame',
  ])
  expect(frameText.text).toBe('Inside frame')
  await runBrowserCli(['frame', browserId!, 'main'])

  const downloadPath = path.join(workspace, 'browser-report.txt')
  const downloaded = await runBrowserCliResult<{ path: string, size: number }>([
    'download',
    browserId!,
    'css=#download',
    downloadPath,
    '--timeout',
    '10000',
  ])
  expect(downloaded.path).toBe('browser-report.txt')
  expect(downloaded.size).toBe(Buffer.byteLength('browser-download-body'))
  expect(fs.readFileSync(downloadPath, 'utf8')).toBe('browser-download-body')

  await runBrowserCli([
    'eval',
    browserId!,
    'setTimeout(()=>{window.promptResult=prompt("Code?")},50);true',
  ])
  await expect.poll(async () => {
    const status = await runBrowserCliResult<{ hasDialog: boolean }>([
      'dialog',
      browserId!,
      'status',
    ])
    return status.hasDialog
  }).toBe(true)
  await runBrowserCli(['dialog', browserId!, 'accept', 'Farming'])
  const promptResult = await runBrowserCliResult<{ result: string }>([
    'eval',
    browserId!,
    'window.promptResult',
  ])
  expect(promptResult.result).toBe('Farming')

  const cliScreenshot = testInfo.outputPath('browser-agent-cli.png')
  const screenshotEnvelope = await runBrowserCliEnvelope<{ artifact: { path: string } }>([
    'screenshot', browserId!,
  ])
  expect(screenshotEnvelope.artifacts).toHaveLength(1)
  fs.copyFileSync(path.join(workspace, screenshotEnvelope.artifacts[0].path), cliScreenshot)
  expect(fs.readFileSync(cliScreenshot).subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  )
  await testInfo.attach('browser-agent-cli', { path: cliScreenshot, contentType: 'image/png' })

  const mobileContext = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  })
  const mobilePage = await mobileContext.newPage()
  await mobilePage.bringToFront()
  await mobilePage.goto(page.url())
  const mobileCanvas = mobilePage.getByTestId('farming-browser-viewer').locator('canvas')
  await expect(mobileCanvas).toBeVisible({ timeout: 30_000 })
  const readMobileFrameSize = () => mobileCanvas.evaluate(canvas => [
    (canvas as HTMLCanvasElement).width,
    (canvas as HTMLCanvasElement).height,
  ])
  await expect.poll(async () => mobilePage.getByTestId('farming-browser-viewer')
    .locator('.farming-browser-viewport')
    .evaluate(element => {
      const canvas = element.querySelector('canvas') as HTMLCanvasElement | null
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false
      const rect = canvas.getBoundingClientRect()
      return Math.round(rect.width) === element.clientWidth
        && Math.round(rect.height) === element.clientHeight
    })).toBe(true)
  const mobileFrameSize = await readMobileFrameSize()
  await expect.poll(async () => Promise.all([desktopCanvas, mobileCanvas].map(async canvas => [
    await canvas.evaluate(element => (element as HTMLCanvasElement).width),
    await canvas.evaluate(element => (element as HTMLCanvasElement).height),
  ]))).toEqual([mobileFrameSize, mobileFrameSize])
  const mobileScreenshot = testInfo.outputPath('browser-mobile.png')
  await mobilePage.screenshot({ path: mobileScreenshot, fullPage: true })
  await testInfo.attach('browser-mobile', { path: mobileScreenshot, contentType: 'image/png' })
  await mobileContext.close()
  await expect.poll(readDesktopFrameSize).toEqual(desktopFrameSize)

  const row = browserSection.getByTestId('farming-browser-row')
  await row.hover()
  await row.getByRole('button', { name: 'Rename Tab' }).click()
  await row.getByRole('textbox', { name: 'Tab name' }).fill('Frontend Smoke')
  await row.getByRole('textbox', { name: 'Tab name' }).press('Enter')
  await expect(row).toContainText('Frontend Smoke')

  await viewer.getByRole('button', { name: 'More', exact: true }).click()
  await viewer.getByRole('menuitem', { name: 'Stop', exact: true }).click()
  await expect(viewer.getByText('Tab stopped', { exact: true })).toBeVisible({ timeout: 15_000 })
  await viewer.getByRole('button', { name: 'Start Tab' }).click()
  await expect(viewer.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect.poll(async () => (await browserSnapshot(page, browserId!)).url).toBe(targetUrl)

  await row.hover()
  await row.getByRole('button', { name: 'Close Tab' }).click()
  await expect(browserSection).toHaveCount(0)
  await page.request.post('/farming/api/projects/remove', { data: { workspace } })
})
