import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, interceptWorkspaceRequests, openFarming, test } from './fixtures'

async function createControlAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  expect(response.ok()).toBeTruthy()
  const body = await response.json() as { agentId?: string }
  expect(body.agentId).toBeTruthy()
  return body.agentId as string
}

async function openProjectFile(page: Page, projectName: string, filePath: string) {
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
  await file.dblclick()
}

function writePreviewWorkspace(workspace: string) {
  fs.mkdirSync(path.join(workspace, 'site', 'assets'), { recursive: true })
  fs.writeFileSync(path.join(workspace, 'root.css'), '.root-style { color: rgb(7, 8, 9); }\n')
  fs.writeFileSync(
    path.join(workspace, 'root-pixel.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="blue"/></svg>\n',
  )
  fs.writeFileSync(
    path.join(workspace, 'site', 'assets', 'site.css'),
    [
      '@import url("https://preview-external.invalid/import.css");',
      '.relative-style { color: rgb(4, 5, 6); background-image: url("https://preview-external.invalid/background.png"); }',
      '',
    ].join('\n'),
  )
  fs.writeFileSync(
    path.join(workspace, 'site', 'assets', 'pixel.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>\n',
  )
  fs.writeFileSync(
    path.join(workspace, 'site', 'index.html'),
    [
      '<!doctype html>',
      '<html><head>',
      '<link rel="stylesheet" href="assets/site.css">',
      '<link rel="stylesheet" href="/root.css">',
      '</head><body>',
      '<h1 class="relative-style">Relative CSS</h1>',
      '<p class="root-style">Root CSS</p>',
      '<img id="relative-image" src="assets/pixel.svg">',
      '<img id="root-image" src="/root-pixel.svg">',
      '<img id="missing-image" src="assets/missing.svg">',
      '<img id="external-image" src="https://preview-external.invalid/pixel.svg">',
      '<img id="data-image" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'2\' height=\'2\'%3E%3C/svg%3E">',
      '<iframe id="nested-frame" src="https://preview-external.invalid/frame.html"></iframe>',
      '<form id="external-form" action="https://preview-external.invalid/submit"><button type="submit">Submit</button></form>',
      '<button id="inline-handler" onclick="document.body.dataset.inlineHandler = \'ran\'">Click</button>',
      '<a id="next-page" href="pages/second.html">Next page</a>',
      '<script>document.body.dataset.script = "ran"</script>',
      '</body></html>',
      '',
    ].join('\n'),
  )
  fs.mkdirSync(path.join(workspace, 'site', 'pages'), { recursive: true })
  fs.writeFileSync(
    path.join(workspace, 'site', 'pages', 'second.html'),
    [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="../assets/site.css">',
      '<link rel="stylesheet" href="/root.css">',
      '</head><body>',
      '<h2 class="relative-style">Second page</h2>',
      '<p class="root-style">Second root style</p>',
      '<script>document.body.dataset.script = "ran"</script>',
      '</body></html>',
    ].join('\n'),
  )
  fs.writeFileSync(
    path.join(workspace, 'site', 'fragment.HTML'),
    '<main><h2 id="fragment-title">你好，Farming</h2><img src="/root-pixel.svg"></main>\n',
  )
  fs.writeFileSync(path.join(workspace, 'site', 'error.html'), '<h1>Error retry</h1>\n')
}

async function openChatLinks(page: Page, workspace: string, text: string) {
  const created = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'chat' },
  })
  expect(created.ok()).toBeTruthy()
  const { agentId } = await created.json() as { agentId: string }
  const response = await page.request.get(`/farming/api/agents/${agentId}/acp-transcript?maxTurns=5&media=external-v1`)
  const { sessionId, runtimeEpoch, toRevision } = await response.json() as {
    sessionId: string; runtimeEpoch: string; toRevision: number
  }
  const revision = Number(toRevision) + 1_000_000
  await page.route(`**/api/agents/${agentId}/acp-transcript**`, route => route.fulfill({
    json: {
      version: 1, agentId, sessionId, runtimeEpoch, fromRevision: null, toRevision: revision,
      replace: true, settled: true, hasMoreBefore: false,
      transcript: { sessionId, provider: 'codex', revision, state: 'idle', entries: [
        { id: 'question', type: 'message', role: 'user', content: [{ type: 'text', text: 'Show the replay.' }] },
        { id: 'answer', type: 'message', role: 'assistant', _meta: { codex: { phase: 'final_answer' } }, content: [{ type: 'text', text }] },
      ] },
    },
  }))
  await openFarming(page)
  const agent = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await agent.click()
  return { agent, links: page.locator('.code-agent-transcript-answer .code-agent-transcript-markdown-file-link') }
}

test('plays embedded audio in Chat and opens a large narration link on demand', async ({ page, workspaceRoot }, info) => {
  const workspace = path.join(workspaceRoot, 'audio-review')
  fs.mkdirSync(workspace, { recursive: true })
  // 100 seconds of mono PCM silence, above the buffered preview limit.
  const dataBytes = 100 * 48000 * 2
  const wav = Buffer.alloc(44)
  wav.write('RIFF')
  wav.writeUInt32LE(dataBytes + 36, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(48000, 24)
  wav.writeUInt32LE(96000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(dataBytes, 40)
  const file = path.join(workspace, '旁白 01.wav')
  fs.writeFileSync(file, wav)
  fs.truncateSync(file, dataBytes + 44)
  const { links } = await openChatLinks(page, workspace, [
    '![中文旁白](./旁白%2001.wav)',
    '',
    '[原版 WAV](./旁白%2001.wav) · [MP3](./voice.mp3)',
  ].join('\n'))
  const answer = page.locator('.code-agent-transcript-answer')
  const audio = answer.locator('audio[aria-label="中文旁白"]')
  await expect(audio).toHaveJSProperty('duration', 100)
  await expect(audio).toHaveJSProperty('controls', false)
  await expect(audio).toHaveJSProperty('paused', true)
  await expect(answer.locator('img, video, p figure, [role="alert"]')).toHaveCount(0)
  await expect(links).toHaveCount(2)
  const card = answer.getByTestId('code-agent-transcript-audio')
  await expect(card).toContainText('旁白 01.wav')
  await expect(card).toContainText('WAV audio')
  await expect(card).toContainText('0:00 / 1:40')
  expect(await card.evaluate(el => el.clientWidth)).toBeGreaterThanOrEqual(500)
  const more = card.getByRole('button', { name: /File actions/ })
  const menu = page.getByRole('menu', { name: /File actions/ })
  const play = card.getByRole('button', { name: 'Play', exact: true })
  const slider = card.getByRole('slider')
  const copied: string[] = []
  await page.exposeFunction('captureAudioCopy', (text: string) => copied.push(text))
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: Reflect.get(window, 'captureAudioCopy') },
    })
  })
  for (const theme of ['light', 'dark', 'paper'] as const) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, theme)
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await card.screenshot({ path: info.outputPath(`narration-${theme}.png`), animations: 'disabled' })
    await more.click()
    await expect(menu).toBeInViewport({ ratio: 1 })
    await page.mouse.move(0, 0)
    const bounds = await card.boundingBox()
    if (!bounds) throw new Error('Audio card missing')
    await page.screenshot({ path: info.outputPath(`narration-menu-${theme}.png`), animations: 'disabled',
      clip: { ...bounds, height: bounds.height + 34 } })
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
  }
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(card).toBeVisible()
  expect(await answer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await card.screenshot({ path: info.outputPath('narration-mobile.png'), animations: 'disabled' })
  await more.click()
  await expect(menu).toBeInViewport({ ratio: 1 })
  await menu.getByRole('menuitem', { name: 'Copy path' }).click()
  await expect.poll(() => copied).toEqual([file])
  await page.setViewportSize({ width: 1440, height: 900 })
  await more.click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    menu.getByRole('menuitem', { name: /Save a copy/ }).click(),
  ])
  expect(download.suggestedFilename()).toBe('旁白 01.wav')
  expect(fs.readFileSync(await download.path()).equals(fs.readFileSync(file))).toBe(true)
  const player = await audio.evaluateHandle((el: HTMLAudioElement) => el)
  await player.evaluate(el => { el.muted = true })
  await slider.click()
  await expect.poll(() => player.evaluate(el => el.currentTime)).toBeCloseTo(50, 0)
  await play.click()
  await expect.poll(() => player.evaluate(el => el.currentTime)).toBeGreaterThan(50.5)
  await card.getByRole('button', { name: 'Pause' }).click()
  await expect(audio).toHaveJSProperty('paused', true)
  await play.click()
  await expect(audio).toHaveJSProperty('paused', false)
  await links.first().click()
  const tab = page.getByTestId('code-file-audio-preview').locator('audio')
  await expect(tab).toHaveJSProperty('duration', 100)
  await expect(tab).toHaveAttribute('src', /sha1=/)
  await expect(tab).toHaveJSProperty('paused', true)
  await expect.poll(() => player.evaluate(el => el.paused)).toBe(true)
  await player.dispose()
})

test('retains unchanged media after reconnect and refreshes a replacement', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'media-reconnect')
  fs.mkdirSync(workspace, { recursive: true })
  const cut = path.join(workspace, 'cut.png')
  fs.copyFileSync('public/farming-2/logo-16.png', cut)
  fs.copyFileSync('public/farming-2/logo-32.png', path.join(workspace, 'frame.png'))
  const requests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/api/files/raw')) requests.push(url.searchParams.get('path') ?? '')
  })
  let disconnect: (() => Promise<void>) | undefined
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    server.onMessage(data => {
      if (typeof data === 'string' && data.includes('workspace-file-watch')) {
        const { type, mediaVersions } = JSON.parse(data)
        if (type === 'workspace-file-watch' && mediaVersions?.['cut.png'] && mediaVersions?.['frame.png']) {
          disconnect = async () => { await Promise.all([server.close(), socket.close()]) }
        }
      }
      socket.send(data)
    })
  })
  await openChatLinks(page, workspace, '![Cut](./cut.png)\n\n![Ref](./frame.png)')
  const changed = page.locator('.code-agent-transcript-answer img[alt=Cut]')
  const kept = page.locator('.code-agent-transcript-answer img[alt=Ref]')
  await expect(changed).toHaveJSProperty('naturalWidth', 16)
  await expect(kept).toHaveJSProperty('naturalWidth', 32)
  await expect.poll(() => Boolean(disconnect)).toBe(true)
  await kept.evaluate(el => el.setAttribute('data-retained', 'yes'))
  requests.length = 0
  await disconnect!()
  fs.copyFileSync('public/farming-2/logo-64.png', cut)
  await expect(changed).toHaveJSProperty('naturalWidth', 64, { timeout: 15_000 })
  await expect(kept).toHaveAttribute('data-retained', 'yes')
  expect(requests).toContain('cut.png')
  expect(requests).not.toContain('frame.png')
})

test.describe('HTML Preview', () => {
  test('keeps fragments in the sandbox and opens nested Project pages on user clicks', async ({ page, workspaceRoot, isMobile }) => {
    const workspace = path.join(workspaceRoot, 'review-navigations')
    fs.mkdirSync(path.join(workspace, 'show', 'details'), { recursive: true })
    fs.writeFileSync(path.join(workspace, 'index.html'), [
      '<a href="show/details/view.html#review">Details</a>',
      '<script>document.body.dataset.start = location.hash;',
      'history.replaceState(null, "", "#ready"); document.body.dataset.current = location.hash;</script>',
    ].join(''))
    fs.writeFileSync(path.join(workspace, 'show', 'details', 'view.html'), [
      '<img src="../poster.svg"><a href="#second">Second</a><video controls></video>',
      '<button onclick="document.querySelector(\'video\').requestFullscreen()">Full screen</button>',
      '<script>document.body.dataset.start = location.hash;',
      'window.onhashchange = () => document.body.dataset.current = location.hash;</script>',
    ].join(''))
    fs.writeFileSync(path.join(workspace, 'show', 'poster.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"/>')
    const { links } = await openChatLinks(page, workspace, '[Watch](index.html#wide)')
    await links.first().click()
    const iframe = page.getByTestId('code-file-html-preview')
    const frame = iframe.contentFrame()
    await expect(frame.locator('body')).toHaveAttribute('data-start', '#wide')
    await expect(frame.locator('body')).toHaveAttribute('data-current', '#ready')
    await frame.getByRole('link', { name: 'Details' }).click()
    await expect(frame.locator('body')).toHaveAttribute('data-start', '#review')
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
    await expect(frame.locator('img')).toHaveJSProperty('naturalWidth', 8)
    expect(await frame.locator('body').evaluate(() => window.origin)).toBe('null')
    expect(await frame.locator('video').evaluate(() => document.fullscreenEnabled)).toBe(true)
    await frame.getByRole('link', { name: 'Second' }).click()
    await expect(frame.locator('body')).toHaveAttribute('data-current', '#second')
    if (!isMobile) {
      await frame.getByRole('button', { name: 'Full screen' }).click()
      await expect.poll(() => frame.locator('video').evaluate(video => document.fullscreenElement === video)).toBe(true)
      await frame.locator('video').evaluate(() => document.exitFullscreen())
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true)
    }
  })

  test('downloads a versioned Project ZIP only on demand', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'review-archive')
    fs.mkdirSync(workspace, { recursive: true })
    const file = '放映 02.zip'
    const zip = Buffer.concat([Buffer.from('PK\x05\x06'), Buffer.alloc(18)])
    fs.writeFileSync(path.join(workspace, file), zip)
    const downloads: string[] = []
    page.on('request', request => {
      if (new URL(request.url()).searchParams.get('download') === '1') downloads.push(request.url())
    })
    const { links } = await openChatLinks(page, workspace, '[Archive](./放映%2002.zip)')
    await links.first().click()
    const link = page.getByRole('link', { name: 'Download original' })
    await expect(link).toBeVisible()
    await expect(page.getByTestId('code-file-preview-panel')).toContainText(file)
    await expect(page.getByTestId('code-file-preview-panel')).toContainText('22 B')
    expect(downloads).toHaveLength(0)
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
    expect(download.suggestedFilename()).toBe(file)
    expect(fs.readFileSync(await download.path())).toEqual(zip)
  })

  test('opens an oversized reference image from Chat, an HTML review and the file tree', async ({ page, workspaceRoot }) => {
    await page.setViewportSize({ width: 1180, height: 580 })
    const workspace = path.join(workspaceRoot, 'photo-review')
    fs.mkdirSync(workspace, { recursive: true })
    const photo = path.join(workspace, '高清原图.png')
    fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), photo)
    // Sparse padding after IEND crosses the buffered 8 MiB limit without a large fixture.
    fs.truncateSync(photo, 10 * 1024 * 1024)
    fs.writeFileSync(path.join(workspace, 'index.html'), '<img alt="Reference" src="高清原图.png">')
    const { links } = await openChatLinks(page, workspace, '[Full photo](./高清原图.png) · [Review](./index.html)')
    const answer = page.locator('.code-agent-transcript-answer')
    await expect(answer.getByRole('img', { name: 'Full photo' })).toHaveJSProperty('naturalWidth', 1280)
    await answer.locator('.code-agent-transcript-image-reference').click()
    const overlay = page.getByTestId('code-agent-transcript-image-overlay')
    const image = overlay.locator('img')
    await expect(image).toHaveJSProperty('naturalHeight', 640)
    await expect(image).toBeInViewport({ ratio: 1 })
    const scale = overlay.getByRole('button', { name: '100%' })
    await scale.click()
    await expect(scale).toHaveAttribute('aria-pressed', 'true')
    await expect(image).toHaveJSProperty('clientWidth', 1280)
    const frameBox = overlay.locator('.code-content-viewer-image')
    await expect.poll(() => frameBox.evaluate(e => e.scrollLeft > 0 && e.scrollTop > 0)).toBe(true)
    await scale.click()
    await expect(image).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await links.first().click()
    const frame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(frame.getByRole('img', { name: 'Reference' })).toHaveJSProperty('naturalWidth', 1280)
    await openProjectFile(page, 'photo-review', '高清原图.png')
    await expect(page.getByTestId('code-file-image-preview')).toHaveJSProperty('naturalWidth', 1280)
    await expect(page.getByTestId('code-file-image-preview')).toBeInViewport({ ratio: 1 })
  })

  test('opens a complete interactive replay only on explicit Chat navigation', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'html-replay')
    fs.mkdirSync(workspace, { recursive: true })
    const file = path.join(workspace, 'replay.HTM')
    fs.writeFileSync(path.join(workspace, 'thumb.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="10"/>')
    fs.writeFileSync(file, [
      '<!doctype html><html><head><title>Replay</title></head><body>',
      '<!--' + 'x'.repeat(10 * 1024 * 1024) + '-->',
      '<img src="thumb.svg" alt="Replay thumbnail">',
      '<button onclick="this.textContent = \'Paused\'">Pause</button>',
      '<script>document.body.dataset.running = "yes";',
      'fetch("https://preview-external.invalid/check").catch(() => document.body.dataset.blocked = "yes")</script>',
      '</body></html>',
    ].join(''))
    let leaks = 0
    await page.route('https://preview-external.invalid/**', route => { leaks++; return route.abort() })
    const { links, agent } = await openChatLinks(page, workspace, `[View replay](${file})`)
    await links.first().click()
    const iframe = page.getByTestId('code-file-html-preview')
    const frame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
    await expect(frame.locator('body')).toHaveAttribute('data-running', 'yes')
    await expect(frame.locator('body')).toHaveAttribute('data-blocked', 'yes')
    expect(await frame.locator('body').evaluate(() => window.origin)).toBe('null')
    expect(await frame.locator('body').evaluate(() => document.baseURI)).toMatch(/\/api\/files\/previews\/[^/]+\/base\/$/)
    await expect.poll(() => frame.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(12)
    await frame.getByRole('button', { name: 'Pause' }).click()
    await expect(frame.getByRole('button', { name: 'Paused' })).toBeVisible()
    await expect(page.getByTestId('code-file-large-text-alert')).toHaveCount(0)
    await page.getByRole('button', { name: 'Show source' }).click()
    await expect(page.getByTestId('code-file-large-text-alert')).toBeVisible()
    await expect(iframe).toHaveCount(0)
    await agent.click()
    await links.first().click()
    await expect(frame.locator('body')).toHaveAttribute('data-running', 'yes')
    await openProjectFile(page, 'html-replay', 'replay.HTM')
    await expect(iframe).toHaveAttribute('sandbox', '')
    await expect(frame.getByRole('button', { name: 'Pause' })).toBeVisible()
    await expect(frame.locator('body')).not.toHaveAttribute('data-running', 'yes')
    expect(leaks).toBe(0)
  })

  test('refuses a partial document, retries the same version and disarms scripts on file change', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'replay-version')
    fs.mkdirSync(workspace, { recursive: true })
    const file = path.join(workspace, 'index.html')
    const script = '<script>document.body.dataset.running = "yes"</script>'
    fs.writeFileSync(file, '<p>Original</p>' + script + ' '.repeat(10 * 1024 * 1024))
    await page.route('**/api/files/raw?*htmlPreview=1', route => {
      const version = new URL(route.request().url()).searchParams.get('sha1')
      return route.fulfill({
        headers: { 'X-Workspace-File-Sha1': version || '' },
        body: '<p>Incomplete</p>' + script,
      })
    }, { times: 1 })
    const { links } = await openChatLinks(page, workspace, '[View](index.html)')
    await links.first().click()
    const iframe = page.getByTestId('code-file-html-preview')
    const panel = page.getByTestId('code-file-html-preview-panel')
    await expect(panel.getByRole('alert')).toContainText('Could not load')
    await expect(iframe).toHaveCount(0)
    await panel.getByRole('button', { name: 'Retry' }).click()
    const frame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(frame.locator('body')).toHaveAttribute('data-running', 'yes')
    fs.writeFileSync(file, '<p>Changed</p>' + script)
    await expect(iframe).toHaveAttribute('sandbox', '')
    await expect(frame.locator('p')).toHaveText('Changed')
    await expect(frame.locator('body')).not.toHaveAttribute('data-running', 'yes')
  })

  test('renders relative and root assets while keeping active content sandboxed', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'html-preview-matrix')
    writePreviewWorkspace(workspace)
    await createControlAgent(page, workspace)
    const deletedPreviewIds: string[] = []
    await interceptWorkspaceRequests(page, request => {
      if (request.operation === 'delete-preview') deletedPreviewIds.push(request.previewId)
    })

    const externalResponses: string[] = []
    let externalRouteHits = 0
    await page.route('https://preview-external.invalid/**', async route => {
      externalRouteHits += 1
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'unexpected external response' })
    })
    page.on('response', response => {
      if (response.url().startsWith('https://preview-external.invalid/')) externalResponses.push(response.url())
    })

    await openFarming(page)
    await openProjectFile(page, 'html-preview-matrix', 'site/index.html')

    const iframe = page.getByTestId('code-file-html-preview')
    await expect(iframe).toBeVisible()
    await expect(iframe).toHaveAttribute('sandbox', '')
    await expect(page.getByTestId('code-file-editor').locator('.code-file-editor-bar')).toHaveCount(0)

    await page.getByTestId('code-file-editor').locator('.code-file-editor-action.source-preview').click()
    await expect(page.getByTestId('code-file-editor').locator('.code-file-editor-bar')).toBeVisible()
    await page.getByTestId('code-file-editor').locator('.code-file-editor-action.source-preview').click()
    await expect(iframe).toBeVisible()
    await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer')
    const frame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(frame.locator('h1')).toHaveText('Relative CSS')
    await expect.poll(() => frame.locator('h1').evaluate(element => getComputedStyle(element).color)).toBe('rgb(4, 5, 6)')
    await expect.poll(() => frame.locator('.root-style').evaluate(element => getComputedStyle(element).color)).toBe('rgb(7, 8, 9)')
    await expect.poll(() => frame.locator('#relative-image').evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await expect.poll(() => frame.locator('#root-image').evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await expect.poll(() => frame.locator('#missing-image').evaluate((element: HTMLImageElement) => element.complete)).toBe(true)
    await expect.poll(() => frame.locator('#external-image').evaluate((element: HTMLImageElement) => element.complete)).toBe(true)
    await expect.poll(() => frame.locator('#external-image').evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(0)
    await expect.poll(() => frame.locator('#data-image').evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0)
    await expect(frame.locator('#nested-frame')).toHaveJSProperty('contentDocument', null)
    await expect(frame.locator('body')).not.toHaveAttribute('data-script', 'ran')
    await frame.locator('#inline-handler').click()
    await expect(frame.locator('body')).not.toHaveAttribute('data-inline-handler', 'ran')
    await frame.locator('#external-form button').click()
    expect(externalResponses).toEqual([])
    expect(externalRouteHits).toBe(0)
    await frame.locator('#next-page').click()
    await expect(frame.locator('h2')).toHaveText('Second page')
    await expect.poll(() => frame.locator('h2').evaluate(element => getComputedStyle(element).color)).toBe('rgb(4, 5, 6)')
    await expect.poll(() => frame.locator('.root-style').evaluate(element => getComputedStyle(element).color)).toBe('rgb(7, 8, 9)')
    await expect(frame.locator('body')).not.toHaveAttribute('data-script', 'ran')

    await page.getByRole('button', { name: 'Show source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await page.evaluate(() => {
      if (!window.__farmingFileEditorTest?.insertText('<p id="draft-update">Unsaved draft</p>')) {
        throw new Error('Failed to update HTML draft')
      }
    })
    await page.getByRole('button', { name: 'Open preview' }).click()
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('#draft-update')).toHaveText('Unsaved draft')
    await expect.poll(() => deletedPreviewIds.length).toBeGreaterThan(0)

    await openProjectFile(page, 'html-preview-matrix', 'site/fragment.HTML')
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('#fragment-title')).toHaveText('你好，Farming')
    await expect.poll(() => deletedPreviewIds.length).toBeGreaterThan(1)
  })

  test('cleans a delayed creation and recovers from a visible creation failure', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'html-preview-lifecycle')
    writePreviewWorkspace(workspace)
    await createControlAgent(page, workspace)

    let createdPreviewId = ''
    let releaseResponse = () => {}
    const responseGate = new Promise<void>(resolve => { releaseResponse = resolve })
    const deletedPreviewIds: string[] = []
    let delayNextCreation = true
    let forceNextCreationFailure = false
    await interceptWorkspaceRequests(page, request => {
      if (request.operation === 'delete-preview') {
        deletedPreviewIds.push(request.previewId)
        return
      }
      if (request.operation !== 'create-preview') return
      if (forceNextCreationFailure) {
        forceNextCreationFailure = false
        return {
          response: {
            ok: false,
            error: {
              code: 'FORCED_PREVIEW_CREATION_FAILURE',
              message: 'Forced preview creation failure',
              status: 503,
            },
          },
        }
      }
      if (!delayNextCreation) return
      delayNextCreation = false
      return {
        onResult: async response => {
          const preview = response.result as { id?: string } | undefined
          createdPreviewId = preview?.id ?? ''
          await responseGate
          return response
        },
      }
    })

    await openFarming(page)
    await openProjectFile(page, 'html-preview-lifecycle', 'site/index.html')
    await expect.poll(() => createdPreviewId).not.toBe('')
    await page.getByRole('button', { name: 'Show source' }).click()
    releaseResponse()
    await expect.poll(() => deletedPreviewIds).toContain(createdPreviewId)
    const deletedSessionResponse = await page.request.get(`/farming/api/files/previews/${createdPreviewId}/base/index.html`)
    expect(deletedSessionResponse.status()).toBe(404)

    forceNextCreationFailure = true
    await openProjectFile(page, 'html-preview-lifecycle', 'site/error.html')
    await expect(page.getByTestId('code-file-html-preview-panel')).toContainText('Forced preview creation failure')
    await page.getByRole('button', { name: 'Show source' }).click()
    await page.getByRole('button', { name: 'Open preview' }).click()
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('h1')).toHaveText('Error retry')
  })

  test('opens an exact external HTML path from a shared URL with only its local assets', async ({ page }) => {
    const externalWorkspace = fs.mkdtempSync('/tmp/farming-external-html-preview-')
    fs.mkdirSync(path.join(externalWorkspace, 'assets'), { recursive: true })
    const externalHtml = path.join(externalWorkspace, 'index.html')
    fs.writeFileSync(
      externalHtml,
      '<link rel="stylesheet" href="assets/site.css"><h1>External HTML</h1><script>document.body.dataset.script = "ran"</script>\n',
    )
    fs.writeFileSync(path.join(externalWorkspace, 'assets', 'site.css'), 'h1 { color: rgb(10, 11, 12); }\n')

    const workspaceRequests: Array<{ operation: string; exactExternal?: boolean; path?: string }> = []
    await interceptWorkspaceRequests(page, request => {
      if (request.operation !== 'read-file' && request.operation !== 'create-preview') return
      workspaceRequests.push({
        operation: request.operation,
        path: request.path,
        ...(request.exactExternal ? { exactExternal: true } : {}),
      })
    })
    const params = new URLSearchParams({
      ftarget: 'file',
      path: externalHtml,
      view: 'editor',
    })
    await page.goto(`/farming/?${params.toString()}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('code-file-html-preview')).toBeVisible({ timeout: 30_000 })

    const frame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(frame.locator('h1')).toHaveText('External HTML')
    await expect.poll(() => frame.locator('h1').evaluate(element => getComputedStyle(element).color)).toBe('rgb(10, 11, 12)')
    await expect(frame.locator('body')).not.toHaveAttribute('data-script', 'ran')
    expect(workspaceRequests).toEqual(expect.arrayContaining([
      expect.objectContaining({ operation: 'read-file', exactExternal: true }),
      expect.objectContaining({ operation: 'create-preview', exactExternal: true }),
    ]))
    expect(workspaceRequests.find(request => request.operation === 'create-preview')?.path)
      .toBe(fs.realpathSync(externalHtml).replace(/^\/+/, ''))
  })

  test('renews an expiring session without losing the rendered draft', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'html-preview-renewal')
    writePreviewWorkspace(workspace)
    await createControlAgent(page, workspace)

    const createdPreviewIds: string[] = []
    const deletedPreviewIds: string[] = []
    await interceptWorkspaceRequests(page, request => {
      if (request.operation === 'delete-preview') {
        deletedPreviewIds.push(request.previewId)
        return
      }
      if (request.operation !== 'create-preview') return
      return {
        onResult: response => {
          const preview = response.result as { id: string; expiresAt: number }
          createdPreviewIds.push(preview.id)
          return createdPreviewIds.length === 1
            ? { ...response, result: { ...preview, expiresAt: Date.now() + 1_200 } }
            : response
        },
      }
    })

    await openFarming(page)
    await openProjectFile(page, 'html-preview-renewal', 'site/index.html')
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('h1')).toHaveText('Relative CSS')
    await expect.poll(() => createdPreviewIds.length).toBeGreaterThan(1)
    await expect.poll(() => deletedPreviewIds).toContain(createdPreviewIds[0])
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('h1')).toHaveText('Relative CSS')
  })
})
