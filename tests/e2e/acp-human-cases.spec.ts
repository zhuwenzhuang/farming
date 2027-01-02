import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, openFarming, terminalRows, test } from './fixtures'

async function createAcpAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'claude', workspace, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const payload = await response.json() as { agentId?: string }
  expect(payload.agentId).toBeTruthy()
  return payload.agentId as string
}

async function createCodexAcpAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const payload = await response.json() as { agentId?: string }
  expect(payload.agentId).toBeTruthy()
  return payload.agentId as string
}

async function createQwenAcpAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'qwen', workspace, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const payload = await response.json() as { agentId?: string }
  expect(payload.agentId).toBeTruthy()
  return payload.agentId as string
}

function agentRow(page: Page, agentId: string) {
  return page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
}

async function sendAcpMessage(page: Page, text: string) {
  const input = page.getByTestId('code-acp-composer-input')
  await input.fill(text)
  await page.getByTestId('code-acp-composer-send').click()
  await expect(input).toHaveText('')
}

async function selectAssistantText(page: Page) {
  const assistant = page.locator('.code-terminal-grid .code-agent-transcript-assistant').last()
  await expect(assistant).toBeVisible()
  const text = await assistant.evaluate(element => {
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(element)
    selection?.removeAllRanges()
    selection?.addRange(range)
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    return selection?.toString().trim() || ''
  })
  expect(text).not.toBe('')
  await expect(page.getByTestId('code-agent-transcript-selection-actions')).toBeVisible()
  return text
}

type HumanCaseSection = 'transcript' | 'image-preview' | 'subagent' | 'security' | 'human-input' | 'runtime'

function createHumanCaseWorkspace(workspaceRoot: string) {
  const workspace = path.join(workspaceRoot, 'acp-human-cases')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'README.md'), '# ACP browser fixture\n')
  fs.writeFileSync(path.join(workspace, 'display-fixture.txt'), 'before\n')
  execFileSync('git', ['init'], { cwd: workspace, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: workspace })
  execFileSync('git', ['config', 'user.email', 'farming-e2e@example.com'], { cwd: workspace })
  execFileSync('git', ['add', '.'], { cwd: workspace, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'seed ACP fixture'], { cwd: workspace, stdio: 'ignore' })
  return workspace
}

async function openHumanCaseChat(page: Page, workspace: string) {
  const agentId = await createAcpAgent(page, workspace)
  await openFarming(page, { terminalComposerExpanded: false })
  const compactLayout = await page.locator('body').evaluate(element => element.classList.contains('code-compact-layout'))
  if (compactLayout) {
    await expect(page.getByTestId('code-mobile-menu')).toBeVisible()
    await page.getByTestId('code-mobile-menu').tap()
  }
  await expect(agentRow(page, agentId)).toBeVisible()
  if (compactLayout) {
    await agentRow(page, agentId).locator('.code-agent-row-copy').tap()
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
  } else {
    await agentRow(page, agentId).click()
    await expect(agentRow(page, agentId)).toHaveClass(/active/)
  }
  return { agentId, compactLayout }
}

test.describe('ACP human-like browser matrix', () => {
  test('shows immediate sending feedback during slow admission without duplicating or losing drafts', { tag: '@iphone-human' }, async ({ page, workspaceRoot, isMobile }, testInfo) => {
    const agentId = await createAcpAgent(page, workspaceRoot)
    let submitted = 0
    let release: (() => void) | undefined
    await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
      const server = socket.connectToServer()
      socket.onMessage(message => {
        const parsed = JSON.parse(String(message))
        if (parsed.type === 'composer-input') {
          submitted++
          release = () => server.send(message)
        } else server.send(message)
      })
      server.onMessage(message => socket.send(message))
    })
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    const input = page.getByTestId('code-acp-composer-input')
    const send = page.getByTestId('code-acp-composer-send')
    await input.fill('Slow admission message')
    await send.click()
    const submission = page.getByTestId('code-acp-submission')
    await expect(submission).toHaveCount(1)
    await expect(submission).toHaveAttribute('data-status', 'submitting')
    await expect(submission).toContainText('Slow admission message')
    await expect(send).toBeDisabled()
    await expect(input).toHaveText('')
    await expect(input).toBeEditable()
    await expect.poll(() => submitted).toBe(1)
    if (!isMobile) {
      await input.press('Enter')
      await input.press('Enter')
    }
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await page.getByTestId('code-acp-composer').screenshot({ path: testInfo.outputPath(`sending-${appearance}.png`), animations: 'disabled' })
    }
    expect(submitted).toBe(1)
    await input.fill('Newer draft must survive')
    release!()
    await expect(submission).toHaveCount(0)
    await expect(input).toHaveText('Newer draft must survive')
    await expect(page.locator('.code-agent-transcript-user').filter({ hasText: 'Slow admission message' })).toHaveCount(1)
  })

  test.describe('touch title and plan layout', () => {
    test.use({ hasTouch: true })
    test('mobile title uses available width and the collapsed plan stays above the composer', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      const workspace = path.join(workspaceRoot, 'mobile-title-plan')
      fs.mkdirSync(workspace, { recursive: true })
      const agentId = await createCodexAcpAgent(page, workspace)
      const title = '检查手机标题的自适应展示，并确保当前计划不会遮挡正文与输入区域'
      expect((await page.request.patch(`/farming/api/agents/${agentId}`, { data: { customTitle: title } })).ok()).toBeTruthy()
      await openFarming(page)
      await page.getByTestId('code-mobile-menu').click()
      await agentRow(page, agentId).click()
      const header = page.locator('.code-mobile-topbar-title strong')
      await expect(header).toHaveText(title)
      await expect(header).toHaveAttribute('title', title)
      await expect(header).toHaveCSS('text-overflow', 'ellipsis')
      await sendAcpMessage(page, 'hold for steer without user echo with mobile plan')
      await expect(page.getByText('Waiting for steering.', { exact: true })).toBeVisible()
      const dock = page.getByTestId('code-agent-activity-dock')
      const plan = page.getByTestId('code-agent-transcript-plan-driver')
      const toggle = plan.getByRole('button')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      const assertLayout = async () => {
        await expect.poll(() => dock.evaluate(element => {
          const dock = element.getBoundingClientRect()
          const top = document.querySelector('.code-mobile-topbar')?.getBoundingClientRect().bottom ?? 0
          const composer = document.querySelector('.code-composer')!.getBoundingClientRect()
          const transcript = document.querySelector('.code-agent-transcript-scroll')!.getBoundingClientRect()
          return dock.top >= top && dock.top >= transcript.bottom - 1
            && dock.bottom <= composer.top + 1 && composer.bottom <= innerHeight + 1
            && dock.left >= 0 && dock.right <= innerWidth
        })).toBe(true)
      }
      for (const appearance of ['light', 'dark', 'paper'] as const) {
        await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
        if (appearance === 'paper') {
          const composer = page.getByTestId('code-acp-composer')
          await expect(composer).toHaveCSS('background-color', 'rgb(255, 254, 250)')
          await expect(page.locator('.code-agent-transcript')).toHaveCSS('background-color', 'rgb(249, 248, 244)')
          await page.getByTestId('code-acp-composer-input').fill('继续检查手机界面，保留清楚的输入区边界')
          await expect(composer).toHaveCSS('background-color', 'rgb(255, 254, 250)')
          await expect(composer).toHaveCSS('box-shadow', 'none')
        }
        await assertLayout()
        expect((await plan.boundingBox())!.height).toBeLessThanOrEqual(40)
        await page.screenshot({ path: test.info().outputPath(`mobile-plan-${appearance}-collapsed.png`) })
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(plan.locator('li')).toHaveCount(12)
        await assertLayout()
        expect(await dock.evaluate(e => e.scrollHeight > e.clientHeight)).toBe(true)
        await page.screenshot({ path: test.info().outputPath(`mobile-plan-${appearance}-expanded.png`) })
        await toggle.press('Escape')
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      }
      // A reduced visual viewport (keyboard) must preserve the same flow order.
      await page.setViewportSize({ width: 390, height: 430 })
      await page.getByTestId('code-acp-composer-input').focus()
      await assertLayout()
      await page.setViewportSize({ width: 844, height: 390 })
      await assertLayout()
      await expect(header).toHaveText(title)
      await page.setViewportSize({ width: 1440, height: 900 })
      await assertLayout()
      await page.setViewportSize({ width: 390, height: 844 })
      await assertLayout()
      await sendAcpMessage(page, 'Finish the layout check')
      const pendingSteer = page.getByTestId('code-acp-pending-followup-steer')
      if (await pendingSteer.count()) await pendingSteer.click()
      await expect(page.getByText('Steer accepted: Finish the layout check', { exact: true })).toBeVisible()
    })
  })

  test('keeps ACP Session metadata bounded unless raw Entries are explicitly requested', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-session-metadata-default')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'markdown typography')
    await expect(page.getByText('Typography baseline.', { exact: true })).toBeVisible()

    const metadataResponse = await page.request.get(`/farming/api/agents/${agentId}/acp-session`)
    expect(metadataResponse.ok()).toBeTruthy()
    const metadata = await metadataResponse.json() as { session?: { entries?: unknown[] } }
    expect(metadata.session?.entries).toEqual([])

    const rawResponse = await page.request.get(`/farming/api/agents/${agentId}/acp-session?includeEntries=1`)
    expect(rawResponse.ok()).toBeTruthy()
    const raw = await rawResponse.json() as { session?: { entries?: unknown[] } }
    expect(raw.session?.entries?.length).toBeGreaterThan(0)
  })

  test('classifies ACP authentication without a duplicate session error', {
    tag: ['@critical-behavior', '@behavior-CODE-ACP-STRUCTURED-ERRORS'],
  }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-authentication-classification')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    const sessionPath = `/farming/api/agents/${agentId}/acp-session?includeEntries=0`
    let releaseInitialSessionRead = () => {}
    const initialSessionReadRelease = new Promise<void>(resolve => { releaseInitialSessionRead = resolve })
    let sessionReadCount = 0
    await page.route(sessionPath, async route => {
      sessionReadCount += 1
      if (sessionReadCount !== 1) {
        await route.continue()
        return
      }
      const idleResponse = await route.fetch()
      await initialSessionReadRelease
      await route.fulfill({ response: idleResponse })
    })

    await openFarming(page)
    await agentRow(page, agentId).click()
    await expect.poll(() => sessionReadCount).toBe(1)
    await sendAcpMessage(page, 'authentication error')
    releaseInitialSessionRead()

    await expect(page.getByTestId('code-acp-authentication')).toBeVisible({ timeout: 15_000 })
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'authentication error' })
    await expect(turn.getByTestId('code-agent-transcript-error')).toContainText('Authentication required')
    await expect(turn.getByTestId('code-agent-transcript-error')).toContainText('401 Unauthorized')
    await expect(page.getByTestId('code-acp-error')).toHaveCount(0)

    await page.unroute(sessionPath)
    await page.route(sessionPath, async route => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'ACP session refresh failed' }),
      })
    })
    const agentManagedAuth = page.getByTestId('code-acp-authentication')
      .locator('.code-acp-authentication-method')
      .filter({ hasText: 'Sign in to fake Agent' })
    await agentManagedAuth.getByRole('button', { name: 'Authenticate' }).click()
    await expect(page.getByTestId('code-acp-error')).toContainText('ACP session refresh failed')
  })

  test('shows a Qwen follow-up suggestion and copies it into the draft with Tab', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-qwen-prompt-suggestion')
    fs.mkdirSync(workspace, { recursive: true })

    const agentId = await createQwenAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable({ timeout: 20_000 })
    await sendAcpMessage(page, 'prompt suggestion')

    await expect(page.getByText('Prompt suggestion answer complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    await expect(input).toHaveAttribute('data-placeholder', 'Run the focused regression tests')
    const userMessages = page.locator('.code-agent-transcript-user')
    const userMessageCount = await userMessages.count()
    await input.focus()
    await input.press('Tab')
    await expect(input).toHaveText('Run the focused regression tests')
    await expect(input).toBeFocused()
    await expect(userMessages).toHaveCount(userMessageCount)
    await expect(agentRow(page, agentId)).not.toHaveClass(/turn-active/)
  })

  for (const location of ['session', 'workspace', 'document', 'wide']) {
    test(`renders a Codex host visualization from ${location} directly inside the Chat result`, async ({ page, workspaceRoot }) => {
      if (location === 'workspace') {
        // HTTP IP deployments expose getRandomValues but not the secure-context-only UUID API.
        await page.addInitScript(() => Reflect.deleteProperty(Crypto.prototype, 'randomUUID'))
      }
      await page.setViewportSize({ width: 1440, height: 1200 })
      const workspace = path.join(workspaceRoot, 'acp-inline-visualization')
      fs.mkdirSync(workspace, { recursive: true })

      const agentId = await createCodexAcpAgent(page, workspace)
      await openFarming(page)
      if (location === 'workspace') {
        expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('undefined')
        expect(await page.evaluate(() => typeof crypto.getRandomValues)).toBe('function')
      }
      await agentRow(page, agentId).click()
      await expect(page.getByTestId('code-acp-composer-input')).toBeEditable({ timeout: 20_000 })
      await sendAcpMessage(page, location === 'workspace' ? 'workspace inline visualization' : location === 'document' ? 'inline visualization complete document' : location === 'wide' ? 'wide inline visualization' : 'inline visualization')

      await expect(page.getByText('Inline visualization result', { exact: true })).toBeVisible({ timeout: 20_000 })
      const visualization = page.getByTestId('code-agent-transcript-inline-visualization')
      await expect(visualization).toBeVisible()
      await expect.poll(() => visualization.evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(location === 'wide' ? 1024 : 640)
      if (location === 'wide') await expect.poll(() => visualization.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(640)
      const frame = visualization.locator('iframe').contentFrame()
      await expect(frame.getByRole('heading', { name: 'Farming visualization ready' })).toBeVisible()
      await expect(frame.locator('body')).toHaveAttribute('data-visualization-ready', 'true')
      await expect(frame.getByText('Local JSON loaded / module loaded')).toBeVisible()
      await expect(frame.locator('.local-proof')).toHaveCSS('border-bottom-width', '3px')
      if (location === 'document') await expect(frame.locator('body')).toHaveCSS('font-family', 'Georgia, serif')
      else await expect(frame.locator('svg.lucide')).toBeVisible()
      await expect.poll(() => visualization.locator('iframe').evaluate(el => el.clientHeight)).toBeGreaterThan(480)
      const initialHeight = await visualization.locator('iframe').evaluate(el => el.clientHeight)
      await frame.getByRole('button', { name: 'Resize chart' }).click()
      await expect.poll(() => visualization.locator('iframe').evaluate(el => el.clientHeight)).toBeGreaterThan(initialHeight + 200)
      await frame.getByRole('button', { name: 'Resize chart' }).click()
      await expect.poll(() => visualization.locator('iframe').evaluate(el => el.clientHeight)).toBeLessThan(initialHeight + 10)
      await visualization.evaluate(el => { el.style.transform = 'translateY(5000px)' })
      await frame.locator('#chart-area').evaluate(el => { el.style.height = '700px' })
      await expect.poll(() => visualization.locator('iframe').evaluate(el => el.clientHeight)).toBeGreaterThan(initialHeight + 200)
      await frame.locator('#chart-area').evaluate(el => { el.style.height = '480px' })
      await expect.poll(() => visualization.locator('iframe').evaluate(el => el.clientHeight)).toBeLessThan(initialHeight + 10)
      await visualization.evaluate(el => { el.style.transform = '' })

      await expect(frame.getByText('Job count view active', { exact: true })).toBeVisible()
      const viewToggle = frame.getByRole('button', { name: 'Show CU view' })
      await viewToggle.click()
      await expect(frame.locator('body')).toHaveAttribute('data-view', 'cu')
      await expect(frame.getByText('CU consumption view active', { exact: true })).toBeVisible()
      await expect(viewToggle).toHaveAttribute('aria-pressed', 'true')
      await expect(visualization.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts')
      await visualization.getByRole('button', { name: 'Enlarge visualization' }).click()
      await expect(visualization.getByRole('button', { name: 'Close enlarged visualization' })).toBeVisible()
      await expect.poll(() => visualization.evaluate(el => el.getBoundingClientRect().width)).toBe(1440)
      await expect(frame.locator('body')).toHaveAttribute('data-view', 'cu')
      await visualization.getByRole('button', { name: 'Close enlarged visualization' }).click()
      await expect(frame.locator('body')).toHaveAttribute('data-view', 'cu')
      for (const appearance of ['light', 'dark', 'paper'] as const) {
        await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
        await expect.poll(() => frame.locator('body').evaluate(el => getComputedStyle(el).color)).toBe(location === 'document' ? 'rgb(52, 86, 120)' : await visualization.evaluate(el => getComputedStyle(el).color))
        await expect(frame.locator('body')).toHaveAttribute('data-view', 'cu')
        await visualization.scrollIntoViewIfNeeded()
        await visualization.screenshot({ path: test.info().outputPath(`inline-${location}-${appearance}.png`) })
      }
      await page.setViewportSize({ width: 390, height: 1200 })
      await expect.poll(() => frame.locator('body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3)
      for (const appearance of ['light', 'dark', 'paper'] as const) {
        await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
        await visualization.scrollIntoViewIfNeeded()
        await visualization.screenshot({ path: test.info().outputPath(`inline-narrow-${location}-${appearance}.png`) })
      }
      await expect.poll(() => frame.locator('body').evaluate(el => el.scrollHeight - innerHeight)).toBeLessThan(3)
      // A browser resize scheduling notification must not poison a healthy
      // preview; genuine authored exceptions still produce visible diagnostics.
      await frame.locator('body').evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.', filename: 'about:srcdoc' })))
      await expect(visualization.getByRole('status')).toHaveCount(0)
      await frame.locator('body').evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'Chart calculation failed', error: new Error('Chart calculation failed') })))
      await expect(visualization.getByRole('status')).toHaveText('Chart calculation failed')
      await page.reload()
      await expect(page.getByTestId('code-agent-transcript-inline-visualization').locator('iframe').contentFrame()
        .getByRole('heading', { name: 'Farming visualization ready' })).toBeVisible()
      await expect(page.getByText('farming-inline.html', { exact: true })).toHaveCount(0)
    })
  }

  test('renders standard Markdown images through authorized paths and preserves remote sources', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'markdown-image-confirmation')
    const imagePath = path.join(workspace, '中文 截图.png')
    const svgPath = path.join(workspace, '符号链接方案.svg')
    const externalPath = path.join(workspaceRoot, 'external markdown.png')
    fs.mkdirSync(workspace, { recursive: true })
    const image = fs.readFileSync(path.resolve('public/farming-2/github-social-preview.png'))
    const svgContent = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><rect width="120" height="60" rx="8" fill="#f8f7f3"/><circle cx="30" cy="30" r="14" fill="#526976"/></svg>\n', 'utf8')
    fs.writeFileSync(imagePath, image)
    const fileUrlPath = path.join(workspace, '文件 URL.png')
    fs.writeFileSync(fileUrlPath, image)
    fs.writeFileSync(path.join(workspace, '相对路径.png'), image)
    fs.writeFileSync(svgPath, svgContent)
    fs.writeFileSync(externalPath, image)
    const remoteUrl = 'https://images.example.test/preview.png'
    await page.route(remoteUrl, route => route.fulfill({ contentType: 'image/png', body: image }))
    const incorrectRequests: string[] = []
    page.on('request', request => {
      if (new URL(request.url()).pathname.startsWith(workspaceRoot)) incorrectRequests.push(request.url())
    })
    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (await page.locator('body').evaluate(body => body.classList.contains('code-compact-layout'))) {
      await page.getByTestId('code-mobile-menu').click()
    }
    await agentRow(page, agentId).click()
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable()
    await sendAcpMessage(page, `markdown image response\n截图确认：\n\n${[
      `![绝对路径](<${imagePath}>)`,
      '![相对路径](<./相对路径.png>)',
      `![文件 URL](<file://${fileUrlPath}>)`,
      `![SVG 示意图](<${svgPath}>)`,
      `![外部路径](<${externalPath}>)`,
      `![远程图片](${remoteUrl})`,
      `![缺失图片](<${path.join(workspace, 'missing.png')}>)`,
    ].join('\n\n')}`)
    const answer = page.locator('.code-agent-transcript-answer').last()
    for (const label of ['绝对路径', '相对路径', '文件 URL', 'SVG 示意图', '外部路径', '远程图片']) {
      const preview = answer.getByRole('img', { name: label, exact: true })
      await preview.scrollIntoViewIfNeeded()
      await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
      const source = await preview.getAttribute('src')
      if (label === '远程图片') {
        expect(source).toBe(remoteUrl)
      } else if (label === 'SVG 示意图') {
        expect(source).toContain('/farming/api/files/raw?')
        const response = await page.request.get(source!)
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('image/svg+xml')
        expect(response.headers()['content-security-policy']).toContain('sandbox')
        expect(await response.body()).toEqual(svgContent)
      } else {
        expect(source).toContain('/farming/api/files/raw?')
        const response = await page.request.get(source!)
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('image/png')
        expect(await response.body()).toEqual(image)
        if (label === '外部路径') expect(source).toMatch(/rootId=wroot_global.*exact=1/)
      }
    }
    await answer.getByText('Image unavailable: 缺失图片', { exact: true }).scrollIntoViewIfNeeded()
    await expect(answer.getByText('Image unavailable: 缺失图片', { exact: true })).toBeVisible()
    const trigger = answer.locator('.code-agent-transcript-markdown-image-link').first()
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await trigger.scrollIntoViewIfNeeded()
      await trigger.screenshot({ path: test.info().outputPath(`markdown-image-${appearance}.png`) })
      await trigger.click()
      const viewer = page.getByTestId('code-agent-transcript-image-overlay')
      await expect(viewer).toBeVisible()
      await expect.poll(() => viewer.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
      await expect(page.locator('#root')).toHaveAttribute('inert', '')
      await expect(viewer.getByRole('button', { name: 'Close image preview' })).toBeFocused()
      await page.screenshot({ path: test.info().outputPath(`image-fullscreen-${appearance}.png`) })
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      await expect(page.locator('#root')).not.toHaveAttribute('inert')
    }
    await trigger.click()
    const overlay = page.getByTestId('code-agent-transcript-image-overlay')
    await expect(overlay).toBeVisible()
    await expect.poll(() => overlay.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth > 1)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(overlay).toHaveCount(0)
    await page.reload()
    const restored = page.locator('.code-agent-transcript-answer').last().getByRole('img', { name: '绝对路径', exact: true })
    await restored.scrollIntoViewIfNeeded()
    await expect.poll(() => restored.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
    expect(incorrectRequests).toEqual([])
  })

  test('retries failed Chat images in place and keeps the active gallery position', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, info) => {
    const workspace = path.join(workspaceRoot, 'retry-images')
    fs.mkdirSync(workspace)
    const image = fs.readFileSync(path.resolve('public/farming-2/github-social-preview.png'))
    fs.writeFileSync(path.join(workspace, 'cover.png'), image)
    const url = 'https://images.example.test/study.png?version=1'
    let requests = 0
    let available = false
    await page.route(url, route => {
      requests++
      return available ? route.fulfill({ contentType: 'image/png', body: image }) : route.abort()
    })
    await openHumanCaseChat(page, workspace)
    await sendAcpMessage(page, `markdown image response\n![Cover](./cover.png)\n\n![Study](${url})`)
    const strip = page.locator('.code-agent-transcript-answer').last().locator('.code-agent-transcript-markdown-image-strip')
    const retry = strip.getByRole('button', { name: 'Retry Study' })
    await retry.scrollIntoViewIfNeeded()
    await expect(retry.getByRole('status')).toHaveText('Image unavailable: Study')
    const initial = requests
    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, theme)
      await retry.screenshot({ path: info.outputPath(`retry-${theme}.png`), animations: 'disabled' })
    }
    expect(requests).toBe(initial)
    await retry.press('Enter')
    await expect.poll(() => requests).toBe(initial + 1)
    await expect(retry).toBeVisible()
    const viewer = page.getByTestId('code-agent-transcript-image-overlay')
    await expect(viewer).toHaveCount(0)
    await strip.getByRole('button', { name: 'Open Cover' }).click()
    await page.keyboard.press('ArrowRight')
    const counter = viewer.getByTestId('code-agent-transcript-image-counter')
    await expect(counter).toHaveText('2 / 2')
    const viewerRetry = viewer.getByRole('button', { name: 'Retry Study' })
    await expect(viewerRetry).toBeVisible()
    available = true
    await viewerRetry.click()
    await expect.poll(() => viewer.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await expect(counter).toHaveText('2 / 2')
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    if (info.project.use.hasTouch) await retry.tap()
    else await retry.click()
    const restored = strip.getByRole('img', { name: 'Study' })
    await expect(restored).toHaveAttribute('src', url)
    await expect.poll(() => restored.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await expect(viewer).toHaveCount(0)
    await strip.getByRole('button', { name: 'Open Study' }).click()
    await expect(counter).toHaveText('2 / 2')
    await page.keyboard.press('Escape')
  })

  test('one review strip spans paragraphs and deduplicates a cover link and embedded file', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, info) => {
    const workspace = path.join(workspaceRoot, 'delivery-gallery')
    fs.mkdirSync(workspace)
    const names = ['cover', 'shot-a', 'shot-b', 'shot-c', 'shot-d', 'shot-e']
    for (const [index, name] of names.entries()) {
      const ratio = index % 2 ? '160 90' : '90 160'
      fs.writeFileSync(path.join(workspace, name + '.svg'),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ratio}" width="${ratio.split(' ')[0]}" height="${ratio.split(' ')[1]}"><rect width="100%" height="100%" fill="#19131e"/><circle cx="50%" cy="50%" r="30" fill="hsl(${index * 50},80%,64%)"/><text x="50%" y="50%" text-anchor="middle" fill="white">${index + 1}</text></svg>`)
    }
    const id = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (await page.locator('body').evaluate(body => body.classList.contains('code-compact-layout'))) {
      await page.getByTestId('code-mobile-menu').click()
    }
    await agentRow(page, id).click()
    await sendAcpMessage(page, [
      'markdown image response',
      '[成片](./movie.mp4) · [查看封面](./cover.svg) · [初剪](./draft.mp4) · [源码](./source.zip)',
      '',
      `![导出封面](<${path.join(workspace, 'cover.svg')}>)`,
      '',
      ...names.slice(1).flatMap(name => ['![' + name + '](./' + name + '.svg)', '']),
      '验收说明里再次提到[封面](./cover.svg)。',
    ].join('\n'))
    const answer = page.locator('.code-agent-transcript-answer').last()
    const strip = answer.locator('.code-agent-transcript-markdown-image-strip')
    await expect(strip).toHaveCount(1)
    await expect(answer.locator('img')).toHaveCount(names.length)
    await expect(answer.locator('a')).toHaveCount(3)
    await expect(answer.locator('.code-agent-transcript-image-reference')).toHaveText(['查看封面', '封面'])
    await expect.poll(() => strip.locator('img').evaluateAll(els =>
      els.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true)
    await expect.poll(() => strip.evaluate(row => row.scrollLeft)).toBeLessThanOrEqual(4)
    await strip.scrollIntoViewIfNeeded()
    const rects = await strip.locator('img').evaluateAll(els => els.map(img => img.getBoundingClientRect().toJSON()))
    const rowLeft = await strip.evaluate(row => row.getBoundingClientRect().left)
    expect(rects[0].left).toBeGreaterThanOrEqual(rowLeft - 1)
    expect(new Set(rects.map(r => Math.round(r.top))).size).toBe(1)
    expect(new Set(rects.map(r => Math.round(r.height))).size).toBe(1)
    expect(rects[0].height).toBeLessThanOrEqual(170)
    expect(await answer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await answer.screenshot({ path: info.outputPath('delivery-gallery-' + theme + '.png'), animations: 'disabled' })
    }
    await answer.locator('.code-agent-transcript-image-reference').first().click()
    const counter = page.getByTestId('code-agent-transcript-image-counter')
    await expect(counter).toHaveText('1 / 6')
    await page.keyboard.press('ArrowRight')
    await expect(counter).toHaveText('2 / 6')
    await page.keyboard.press('Escape')
    await strip.evaluate(row => { row.scrollLeft = row.scrollWidth })
    if (page.viewportSize()!.width < 700) await expect.poll(() => strip.evaluate(row => row.scrollLeft)).toBeGreaterThan(0)
    await strip.locator('button').last().click()
    await expect(counter).toHaveText('6 / 6')
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(answer.locator('img')).toHaveCount(names.length)
    await expect(strip).toHaveCount(1)
    await expect.poll(() => strip.locator('img').first().evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await expect.poll(() => strip.evaluate(row => row.scrollLeft)).toBeLessThanOrEqual(4)
  })

  test('image-only lists share a strip while mixed lists and inline code keep their meaning', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'film-stills')
    fs.mkdirSync(workspace)
    for (const name of ['a', 'b', 'c', 'd']) {
      fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), path.join(workspace, name + '.png'))
    }
    const id = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (await page.getByTestId('code-mobile-menu').isVisible()) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, id).click()
    await sendAcpMessage(page, [
      'markdown image response',
      '代表帧',
      '',
      '1. ![日出](./a.png)', '', '2. **[帆影](./b.png)**', '', '3. ![跳动](./c.png)', '', '4. [终标](./d.png)',
      '', '[日出](./a.png) · [帆影](./b.png) · [跳动](./c.png) · [终标](./d.png)',
      '', '说明', '', '- 请核对[终标](./d.png)。', '- `![代码](./a.png)`', '- [源码](./source.zip)',
    ].join('\n'))
    const answer = page.locator('.code-agent-transcript-answer').last()
    await expect(answer.locator('img')).toHaveCount(4)
    await expect(answer.locator('.code-agent-transcript-markdown-image-strip')).toHaveCount(1)
    await expect(answer.locator('.code-agent-transcript-image-caption')).toHaveText(['日出', '帆影', '跳动', '终标'])
    await expect(answer.locator('li')).toHaveCount(3)
    await expect(answer.locator('.code-agent-transcript-image-reference')).toHaveCount(1)
    await expect(answer.locator('li code')).toHaveText('![代码](./a.png)')
    await expect(answer.locator('li a')).toContainText('source.zip')
    await answer.locator('li .code-agent-transcript-image-reference').click()
    await expect(page.getByTestId('code-agent-transcript-image-counter')).toHaveText('4 / 4')
    await page.keyboard.press('Escape')
  })

  test('keeps image references in prose and groups quick previews below it', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, info) => {
    const workspace = path.join(workspaceRoot, 'image-references')
    fs.mkdirSync(workspace)
    for (const file of ['one', 'two', 'three']) {
      fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), path.join(workspace, file + '.png'))
    }
    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (await page.locator('body').evaluate(body => body.classList.contains('code-compact-layout'))) {
      await page.getByTestId('code-mobile-menu').click()
    }
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, [
      'markdown image response',
      '可以先看[直道远楼](./one.png)、**[尾随过弯](./two.png)**和![维修区](./three.png)。再看[视频](./movie.mp4)。',
      '',
      '![First](./one.png) ![Second](./two.png)',
      '',
      '- 还有[示意图](./three.png)和 `[sample](./one.png)`。',
    ].join('\n'))
    const answer = page.locator('.code-agent-transcript-answer').last()
    const paragraph = answer.locator('p').first()
    const strip = paragraph.locator('.code-agent-transcript-markdown-image-strip')
    const links = paragraph.locator('.code-agent-transcript-image-reference')
    await expect(links).toHaveText(['直道远楼', '尾随过弯', '维修区'])
    await expect(paragraph.locator('strong')).toHaveText('尾随过弯')
    await expect(paragraph.locator('a')).toContainText('movie.mp4')
    await expect(answer.locator('video')).toHaveCount(0)
    await paragraph.locator('a').click()
    const missingVideo = page.getByTestId('code-agent-transcript-video-overlay')
    await expect(missingVideo.getByRole('alert')).toBeVisible()
    await missingVideo.locator('.code-content-viewer-actions button').last().click()
    await expect(missingVideo).toHaveCount(0)
    await expect(strip.locator('img')).toHaveCount(3)
    await expect(strip.locator('.code-agent-transcript-image-caption')).toHaveText(['直道远楼', '尾随过弯', '维修区'])
    await expect(answer.locator('img')).toHaveCount(3)
    await expect(answer.locator('li img')).toHaveCount(0)
    await expect(answer.locator('li .code-agent-transcript-image-reference')).toHaveText('示意图')
    await expect(answer.locator('li code')).toHaveText('[sample](./one.png)')
    await expect.poll(() => strip.locator('img').evaluateAll(images =>
      images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBeTruthy()
    // Indicate reading intent before scrolling so the last image layout cannot pull us back to the tail.
    await paragraph.evaluate(p => {
      const scroller = p.closest('.code-agent-transcript-scroll')!
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -scroller.scrollHeight, bubbles: true }))
      scroller.scrollTo({ top: 0, behavior: 'instant' })
    })
    await expect(page.locator('.code-agent-transcript-sticky-turn:visible')).toHaveCount(0)
    await expect(links.nth(1)).toBeInViewport()
    expect(await paragraph.evaluate(p => {
      const row = p.querySelector('.code-agent-transcript-markdown-image-strip')!
      return row.getBoundingClientRect().top >= p.querySelector('a')!.getBoundingClientRect().bottom
        && p.scrollWidth <= p.clientWidth + 1
    })).toBe(true)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await paragraph.screenshot({ path: info.outputPath('image-references-' + appearance + '.png'), animations: 'disabled' })
    }
    await links.nth(1).click()
    const counter = page.getByTestId('code-agent-transcript-image-counter')
    await expect(counter).toHaveText('2 / 3')
    await page.keyboard.press('ArrowRight')
    await expect(counter).toHaveText('3 / 3')
    await page.keyboard.press('Escape')
    await expect(links.nth(1)).toBeFocused()
    await strip.locator('button').first().click()
    await expect(counter).toHaveText('1 / 3')
    await page.keyboard.press('Escape')
  })

  test('plays embedded Markdown videos inline in Chat without breaking links, galleries, focus, or reload', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, info) => {
    // Two seconds of silent solid-color VP8, independent of OS codecs and local tools.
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
    const workspace = path.join(workspaceRoot, 'markdown-inline-video')
    const otherWorkspace = path.join(workspaceRoot, 'markdown-inline-video-other')
    fs.mkdirSync(workspace, { recursive: true })
    fs.mkdirSync(otherWorkspace, { recursive: true })
    const primaryPath = path.join(workspace, '访花 01.webm')
    const relativePath = path.join(workspace, '相对路径.webm')
    const fileUrlPath = path.join(workspace, '文件 URL.webm')
    const resourceVideoPath = path.join(workspace, 'resource-clip.webm')
    const recoverablePath = path.join(workspace, 'recoverable.webm')
    const externalPath = path.join(workspaceRoot, 'external-clip.webm')
    const coverPath = path.join(workspace, 'cover.png')
    fs.writeFileSync(primaryPath, sampleVideo)
    fs.writeFileSync(relativePath, sampleVideo)
    fs.writeFileSync(fileUrlPath, sampleVideo)
    fs.writeFileSync(resourceVideoPath, sampleVideo)
    fs.writeFileSync(externalPath, sampleVideo)
    fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), coverPath)

    const remoteUrl = 'https://media.example.test/remote.webm'
    await page.route(remoteUrl, route => {
      const range = route.request().headers()['range']
      if (range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range)
        const start = match ? Number(match[1]) : 0
        const end = match && match[2] ? Math.min(sampleVideo.length - 1, Number(match[2])) : sampleVideo.length - 1
        const slice = sampleVideo.subarray(start, end + 1)
        return route.fulfill({
          status: 206,
          headers: {
            'Content-Type': 'video/webm',
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${sampleVideo.length}`,
            'Content-Length': String(slice.length),
          },
          body: slice,
        })
      }
      return route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': String(sampleVideo.length) },
        body: sampleVideo,
      })
    })

    const unauthorizedRequests: string[] = []
    const mediaResponses: Array<{ path: string | null; status: number }> = []
    page.on('request', request => {
      const pathname = new URL(request.url()).pathname
      if (pathname.startsWith(workspaceRoot) || request.url().includes('outside.webm')) {
        unauthorizedRequests.push(request.url())
      }
    })
    page.on('response', response => {
      if (response.url().includes('/api/files/raw')) {
        mediaResponses.push({
          path: new URL(response.url()).searchParams.get('path'),
          status: response.status(),
        })
      }
    })

    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    const agentId = await createCodexAcpAgent(page, workspace)
    const otherAgentId = await createCodexAcpAgent(page, otherWorkspace)
    const openAgent = async (targetId: string) => {
      const mobileBack = page.getByTestId('code-mobile-back')
      if (await mobileBack.isVisible()) {
        await mobileBack.click()
      }
      if (await page.getByTestId('code-mobile-menu').isVisible()) {
        await page.getByTestId('code-mobile-menu').click()
      }
      await agentRow(page, targetId).locator('.code-agent-name').click()
      await expect(page.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${targetId}"]`)).toBeVisible()
    }
    await openFarming(page)
    await openAgent(agentId)
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable({ timeout: 20_000 })

    await sendAcpMessage(page, [
      'markdown image response',
      '[正常速度](<./访花 01.webm>) · [四倍慢放](./相对路径.webm)',
      '',
      '请看[封面](./cover.png)和修正后的低清样片：',
      '',
      `![修正后的低清样片](<${primaryPath}>)`,
      '',
      '![相对路径](./相对路径.webm)',
      '',
      `![文件 URL](<file://${fileUrlPath}>)`,
      '',
      `![外部路径](<${externalPath}>)`,
      '',
      `![远程视频](${remoteUrl})`,
      '',
      '![恢复后可播](./recoverable.webm)',
      '',
      '![越界视频](../outside.webm)',
    ].join('\n'))

    const answer = page.locator('.code-agent-transcript-answer').last()
    // Plain video links stay links; only embedded videos render inline players.
    await expect(answer.locator('a')).toHaveCount(2)
    await expect(answer.locator('.code-agent-transcript-markdown-image-strip img')).toHaveCount(1)
    await expect(answer.locator('img')).toHaveCount(1)
    await expect(answer.locator('p figure, p video')).toHaveCount(0)

    for (const label of ['修正后的低清样片', '相对路径', '文件 URL', '外部路径', '远程视频']) {
      const video = answer.locator(`video[aria-label="${label}"]`)
      await video.scrollIntoViewIfNeeded()
      await expect(video).toHaveJSProperty('controls', true)
      await expect(video).toHaveJSProperty('playsInline', true)
      await expect(video).toHaveJSProperty('paused', true)
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1)
      const source = await video.getAttribute('src')
      if (label === '远程视频') {
        expect(source).toBe(remoteUrl)
      } else {
        expect(source).toContain('/farming/api/files/raw?')
        if (label === '外部路径') expect(source).toMatch(/rootId=wroot_global.*exact=1/)
      }
    }
    expect(mediaResponses.some(entry => entry.path === '访花 01.webm' && [200, 206].includes(entry.status))).toBe(true)

    // Play and seek directly inside the chat window.
    const primaryVideo = answer.locator('video[aria-label="修正后的低清样片"]')
    const unchanged = answer.locator('video[aria-label="相对路径"]')
    const unchangedSrc = await unchanged.getAttribute('src')
    const replacement = path.join(workspace, 'new.webm')
    fs.writeFileSync(replacement, sampleVideo)
    fs.renameSync(replacement, primaryPath)
    await expect(primaryVideo).toHaveAttribute('src', /mediaRevision=/)
    await expect.poll(() => primaryVideo.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1)
    expect(await unchanged.getAttribute('src')).toBe(unchangedSrc)
    await primaryVideo.scrollIntoViewIfNeeded()
    const primaryMedia = await primaryVideo.evaluateHandle((v: HTMLVideoElement) => v)
    await primaryMedia.evaluate(async video => {
      video.muted = true
      video.currentTime = video.duration / 2
      await video.play()
    })
    await expect(primaryVideo).toHaveJSProperty('paused', false)
    await expect.poll(() => primaryMedia.evaluate(v => v.currentTime / v.duration)).toBeGreaterThan(0.5)

    // A linked video opens on demand. Resizing must retain the playing element and position.
    const plainLink = answer.locator('a').first()
    await plainLink.scrollIntoViewIfNeeded()
    await plainLink.click()
    const viewer = page.getByTestId('code-agent-transcript-video-overlay')
    const linkedPlayer = viewer.locator('video')
    await expect(viewer).toHaveAccessibleName('访花 01.webm')
    await expect(viewer).toHaveAttribute('data-compact', 'true')
    await expect(linkedPlayer).toBeInViewport({ ratio: 0.95 })
    await expect(linkedPlayer).toHaveJSProperty('controls', true)
    await expect.poll(() => linkedPlayer.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
    await expect.poll(() => primaryMedia.evaluate(v => v.paused)).toBe(true)
    const linkedMedia = await linkedPlayer.evaluateHandle((v: HTMLVideoElement) => {
      v.pause()
      v.currentTime = v.duration / 2
      return v
    })
    const compactWidth = (await viewer.boundingBox())!.width
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await page.screenshot({ path: info.outputPath(`chat-video-preview-${appearance}.png`), animations: 'disabled' })
    }
    await viewer.getByRole('button', { name: 'Enlarge video' }).click()
    await expect.poll(async () => (await viewer.boundingBox())!.width).toBeGreaterThan(compactWidth)
    await expect(linkedPlayer).toBeInViewport({ ratio: 0.95 })
    await expect(linkedPlayer).toHaveJSProperty('paused', true)
    await viewer.getByRole('button', { name: 'Return to small player' }).click()
    await expect(viewer).toHaveAttribute('data-compact', 'true')
    expect(await linkedMedia.evaluate(v => v.isConnected && Math.abs(v.currentTime - v.duration / 2) < 0.1)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await expect(plainLink).toBeFocused()
    await expect.poll(() => linkedMedia.evaluate(v => !v.hasAttribute('src') && v.paused)).toBe(true)
    await linkedMedia.dispose()
    await plainLink.click()
    await viewer.getByRole('button', { name: 'Open video in Files' }).click()
    await expect(viewer).toHaveCount(0)
    await expect(page.getByTestId('code-file-video-preview')).toBeVisible()

    // Return to Chat, resume playback, and verify switching away to another Agent releases the media stream.
    await openAgent(agentId)
    const resumedPrimary = page.locator('.code-agent-transcript-answer').last().locator('video[aria-label="修正后的低清样片"]')
    await resumedPrimary.scrollIntoViewIfNeeded()
    const resumedMedia = await resumedPrimary.evaluateHandle((v: HTMLVideoElement) => v)
    await expect.poll(() => resumedMedia.evaluate(v => v.readyState)).toBeGreaterThanOrEqual(1)
    await resumedMedia.evaluate(async video => {
      video.muted = true
      // The 2s synthetic VP8 clip can pause near EOF before the overlay opens;
      // rewind to frame 0 so Linux WebKitGTK does not stall play() at tail.
      video.currentTime = 0
      await video.play()
    })
    await expect(resumedPrimary).toHaveJSProperty('paused', false)
    await openAgent(otherAgentId)
    await expect(page.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${otherAgentId}"]`)).toBeVisible()
    await expect.poll(() => resumedMedia.evaluate(v => v.paused && !v.hasAttribute('src'))).toBe(true)
    await primaryMedia.dispose()
    await resumedMedia.dispose()
    await openAgent(agentId)
    await expect(page.locator('.code-agent-transcript-answer').last().locator('video[aria-label="修正后的低清样片"]')).toHaveJSProperty('paused', true)

    // Missing video surfaces an explicit error with Retry and recovers once created.
    const errorCard = answer.locator('[data-testid="code-agent-transcript-video"].error')
    await errorCard.scrollIntoViewIfNeeded()
    await expect(errorCard.getByRole('alert')).toContainText('恢复后可播')
    fs.writeFileSync(recoverablePath, sampleVideo)
    await errorCard.getByRole('button', { name: 'Retry' }).click()
    const recoveredVideo = answer.locator('video[aria-label="恢复后可播"]')
    await expect.poll(() => recoveredVideo.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1)

    // Unauthorized traversal path shows explicit unavailable status without retrying or requesting.
    const unavailableCard = answer.locator('[data-testid="code-agent-transcript-video"].unavailable')
    await unavailableCard.scrollIntoViewIfNeeded()
    await expect(unavailableCard.getByRole('status')).toContainText('Video unavailable: 越界视频')
    await expect(unavailableCard.getByRole('button')).toHaveCount(0)

    // Verify bounded layout and appearance themes (Light, Dark, Paper).
    expect(await answer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    const primaryCard = answer.locator('[data-testid="code-agent-transcript-video"]').first()
    await primaryCard.scrollIntoViewIfNeeded()
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await primaryCard.scrollIntoViewIfNeeded()
      const shotPath = info.outputPath(`chat-inline-video-${appearance}.png`)
      await primaryCard.screenshot({ path: shotPath, animations: 'disabled' })
      await info.attach(`chat-inline-video-${appearance}`, { path: shotPath, contentType: 'image/png' })
    }
    await page.evaluate(() => {
      document.documentElement.dataset.appearance = 'light'
      document.body.dataset.appearance = 'light'
    })

    // Structured ACP resource_link videos also render inline.
    await sendAcpMessage(page, `local image resource ${resourceVideoPath}`)
    const resourceTurn = page.locator('.code-agent-transcript-turn').last()
    await resourceTurn.getByTestId('code-agent-transcript-process-summary').click()
    const resourceGroup = resourceTurn.getByTestId('code-agent-transcript-process-group-toggle')
    if (await resourceGroup.count()) await resourceGroup.click()
    await resourceTurn.getByTestId('code-agent-transcript-process-item-toggle').first().click()
    const resourceVideo = resourceTurn.locator('video[aria-label="resource-clip.webm"]')
    await resourceVideo.scrollIntoViewIfNeeded()
    await expect.poll(() => resourceVideo.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1)

    // Reload restores inline video players cleanly.
    await page.reload()
    const afterReload = page.locator('.code-agent-transcript-answer').first().locator('video[aria-label="修正后的低清样片"]')
    await afterReload.scrollIntoViewIfNeeded()
    await expect.poll(() => afterReload.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1)

    expect(unauthorizedRequests).toEqual([])
  })

  test('renders workspace and external local image links as bounded inline previews', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-local-image-link')
    fs.mkdirSync(workspace, { recursive: true })
    const imagePath = path.join(workspace, 'screenshot.png')
    const externalImagePath = path.join(workspaceRoot, 'external-screenshot.png')
    const image = fs.readFileSync(path.resolve('public/farming-2/app-icon-v2-180.png'))
    fs.writeFileSync(imagePath, image)
    fs.writeFileSync(externalImagePath, image)

    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    const compactLayout = await page.locator('body').evaluate(element => element.classList.contains('code-compact-layout'))
    if (compactLayout) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable({ timeout: 20_000 })
    await sendAcpMessage(page, `local image link ${imagePath}`)

    const preview = page.locator('.code-agent-transcript-markdown-image-link img')
    await expect(preview).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('screenshot.png', { exact: true })).toHaveCount(0)
    const box = await preview.boundingBox()
    expect(box?.width ?? 0).toBeLessThanOrEqual(520)
    expect(box?.height ?? 0).toBeLessThanOrEqual(320)
    const imageTrigger = page.locator('.code-agent-transcript-markdown-image-link')
    const triggerBox = await imageTrigger.boundingBox()
    expect(triggerBox?.width ?? 0).toBeGreaterThanOrEqual(44)
    expect(triggerBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    const imageOverlay = page.getByTestId('code-agent-transcript-image-overlay')
    if (compactLayout) {
      await imageTrigger.evaluate(element => {
        const touchList = (...touches: Array<{ identifier: number; clientX: number; clientY: number }>) => Object.assign(touches, {
          item: (index: number) => touches[index] || null,
        })
        const emit = (
          type: string,
          touches: ReturnType<typeof touchList>,
          changedTouches: ReturnType<typeof touchList>,
        ) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          Object.defineProperties(event, {
            touches: { value: touches },
            changedTouches: { value: changedTouches },
          })
          element.dispatchEvent(event)
        }
        const start = { identifier: 7, clientX: 20, clientY: 20 }
        const moved = { identifier: 7, clientX: 20, clientY: 40 }
        emit('touchstart', touchList(start), touchList())
        emit('touchmove', touchList(moved), touchList())
        emit('touchmove', touchList(start), touchList())
        emit('touchend', touchList(), touchList(start))
      })
      await expect(imageOverlay).toHaveCount(0)
      await imageTrigger.tap()
    } else {
      await imageTrigger.click()
    }
    const closeImage = imageOverlay.getByRole('button', { name: 'Close image preview' })
    await expect(imageOverlay).toBeVisible()
    await expect(closeImage).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(closeImage).toBeFocused()
    await expect(page.getByTestId('code-file-editor')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(imageOverlay).toHaveCount(0)
    await expect(imageTrigger).toBeFocused()

    await sendAcpMessage(page, `local image link ${externalImagePath}`)
    await expect(page.locator('.code-agent-transcript-markdown-image-link img')).toHaveCount(2, { timeout: 20_000 })
    const externalPreview = page.locator('.code-agent-transcript-markdown-image-link img').last()
    await expect(externalPreview).toHaveAttribute('src', /rootId=wroot_global.*path=[^&]*external-screenshot\.png.*exact=1/)
    await expect(page.getByText('screenshot.png', { exact: true })).toHaveCount(0)
  })

  test('keeps image resources and image steer visible after expanding long tool paths', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-image-resource')
    const nested = path.join(workspace, 'long-screenshot-directory-'.repeat(6))
    fs.mkdirSync(nested, { recursive: true })
    const imagePath = path.join(nested, '中文界面截图.png')
    fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), imagePath)
    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    const compact = await page.locator('body').evaluate(body => body.classList.contains('code-compact-layout'))
    if (compact) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable()
    await sendAcpMessage(page, `local image resource ${imagePath}\nhold for steer without user echo`)
    await expect(page.getByText('Waiting for steering.', { exact: true })).toBeVisible()
    const turn = page.locator('.code-agent-transcript-turn').last()
    const group = turn.getByTestId('code-agent-transcript-process-group-toggle').first()
    await group.click()
    const tool = turn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'View Image' })
    await tool.getByTestId('code-agent-transcript-process-item-toggle').click()
    const preview = tool.locator('.code-agent-transcript-markdown-image-link img')
    await expect(preview).toBeVisible()
    await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
    await tool.screenshot({ path: test.info().outputPath('local-tool-image-preview.png') })
    const scroll = page.locator('.code-agent-transcript-scroll')
    await expect.poll(() => scroll.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
    await preview.click()
    const overlay = page.getByTestId('code-agent-transcript-image-overlay')
    await expect(overlay).toBeVisible()
    await overlay.getByRole('button', { name: 'Close image preview' }).click()

    await page.getByTestId('code-acp-composer-file-input').setInputFiles(imagePath)
    await expect(page.getByTestId('code-composer-attachment')).toHaveClass(/ready/)
    await sendAcpMessage(page, '请检查这张中文界面截图')
    const pendingSteer = page.getByTestId('code-acp-pending-followup-steer')
    await expect(pendingSteer).toBeVisible()
    await pendingSteer.click()
    await expect(turn.locator('.code-agent-transcript-assistant')).toContainText('Steer accepted: 请检查这张中文界面截图')
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    await processSummary.click()
    const steer = turn.getByTestId('code-agent-transcript-steer')
    await expect(steer).toContainText('请检查这张中文界面截图')
    const attachment = steer.locator('img')
    await attachment.scrollIntoViewIfNeeded()
    await expect.poll(() => attachment.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await expect.poll(() => scroll.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
      expect(await attachment.evaluate(img => {
        const bounds = img.getBoundingClientRect()
        const viewport = img.closest('.code-agent-transcript-scroll')!.getBoundingClientRect()
        return bounds.width > 0 && bounds.left >= viewport.left && bounds.right <= viewport.right
      })).toBe(true)
      await steer.screenshot({ path: test.info().outputPath(`image-steer-${appearance}.png`) })
    }
    await page.reload()
    // Wait for persisted selection to restore before interacting with navigation.
    // Toggling it during hydration races the automatic Chat restoration.
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable()
    if (await processSummary.getAttribute('aria-expanded') !== 'true') await processSummary.click()
    await expect(steer).toContainText('请检查这张中文界面截图')
    await attachment.scrollIntoViewIfNeeded()
    await expect.poll(() => attachment.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
  })

  test('previews exact external image resources and reports unavailable images', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-external-image-resource')
    fs.mkdirSync(workspace, { recursive: true })
    const external = path.join(workspaceRoot, 'external-resource.png')
    fs.copyFileSync(path.resolve('public/farming-2/github-social-preview.png'), external)
    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (await page.locator('body').evaluate(body => body.classList.contains('code-compact-layout'))) {
      await page.getByTestId('code-mobile-menu').click()
    }
    await agentRow(page, agentId).click()
    await expect(page.getByTestId('code-acp-composer-input')).toBeEditable()
    for (const filePath of [external, path.join(workspace, 'missing.png'), path.join(workspace, `${'long-resource-'.repeat(12)}.txt`)]) {
      await sendAcpMessage(page, `local image resource ${filePath}`)
      const turn = page.locator('.code-agent-transcript-turn').last()
      const summary = turn.getByTestId('code-agent-transcript-process-summary')
      await expect(summary).toHaveAttribute('aria-expanded', 'false')
      await summary.click()
      const group = turn.getByTestId('code-agent-transcript-process-group-toggle')
      if (await group.count()) await group.click()
      await turn.getByTestId('code-agent-transcript-process-item-toggle').click()
      if (filePath === external) {
        const image = turn.locator('.code-agent-transcript-markdown-image-link img')
        await expect(image).toHaveAttribute('src', /rootId=wroot_global.*exact=1/)
        await image.scrollIntoViewIfNeeded()
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 1)).toBe(true)
        for (const appearance of ['light', 'dark', 'paper'] as const) {
          await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
          await image.screenshot({ path: test.info().outputPath(`resource-preview-${appearance}.png`) })
        }
      } else if (filePath.endsWith('.png')) {
        await expect(turn.getByRole('status').filter({ hasText: 'Image unavailable:' })).toBeVisible()
      } else {
        const link = turn.locator('.code-agent-transcript-resource-link > button')
        await expect(link).toHaveCSS('text-overflow', 'ellipsis')
        await expect(link).toHaveAttribute('title', filePath)
      }
      await expect.poll(() => page.locator('.code-agent-transcript-scroll').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
    }
  })

  test('opens connecting Chat without waiting for ordered workspace-history saves', async ({ page }) => {
    const firstWorkspace = path.resolve('tests')
    const secondWorkspace = path.resolve('docs')

    await openFarming(page)

    let releaseFirstSave = () => {}
    let firstSaveReleased = false
    const firstSaveGate = new Promise<void>(resolve => {
      releaseFirstSave = () => {
        if (firstSaveReleased) return
        firstSaveReleased = true
        resolve()
      }
    })
    const savedWorkspaces: string[] = []
    await page.route('**/farming/api/workspaces/recent', async route => {
      const request = route.request()
      const body = request.postDataJSON() as { workspace?: string }
      savedWorkspaces.push(body.workspace || '')
      if (savedWorkspaces.length === 1) await firstSaveGate
      await route.continue()
    })

    const startChat = async (workspace: string) => {
      await page.getByTestId('code-new-agent').click()
      await expect(page.getByTestId('agent-list-status')).toBeHidden({ timeout: 30_000 })
      await page.getByTestId('agent-option-claude').click()
      const runtime = page.getByTestId('agent-runtime-mode')
      await runtime.getByRole('button', { name: /^Chat$/ }).click()
      await page.getByTestId('workspace-input').fill(workspace)
      await page.getByTestId('workspace-start').click()
      await expect(page.getByTestId('input-dialog')).toBeHidden({ timeout: 5_000 })
      await expect(page.getByTestId('code-acp-composer-input')).toBeEditable({ timeout: 5_000 })
    }

    try {
      await startChat(firstWorkspace)
      await expect.poll(() => savedWorkspaces).toEqual([firstWorkspace])

      await startChat(secondWorkspace)
      await expect.poll(() => savedWorkspaces).toEqual([firstWorkspace])

      releaseFirstSave()
      await expect.poll(() => savedWorkspaces).toEqual([firstWorkspace, secondWorkspace])
      await expect.poll(async () => {
        const response = await page.request.get('/farming/api/settings')
        const payload = await response.json() as { settings?: { workspaceHistory?: string[] } }
        return payload.settings?.workspaceHistory?.slice(0, 2) || []
      }).toEqual([secondWorkspace, firstWorkspace])
    } finally {
      releaseFirstSave()
    }
  })

  test('recovers a read-only transcript from bounded transport failures', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-transcript-transport-retry')
    fs.mkdirSync(workspace, { recursive: true })

    const agentId = await createAcpAgent(page, workspace)
    const otherAgentResponse = await page.request.post('/farming/api/control/agents', {
      data: { command: 'bash', workspace },
    })
    expect(otherAgentResponse.ok()).toBeTruthy()
    const { agentId: otherAgentId } = await otherAgentResponse.json() as { agentId: string }
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'markdown typography')
    await expect(page.getByText('Typography baseline.', { exact: true })).toBeVisible()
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
    let attempts = 0
    let allowRecovery = false
    await page.route(
      new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`),
      async route => {
        attempts += 1
        if (!allowRecovery) {
          await route.abort('connectionreset')
          return
        }
        await route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            version: 1,
            agentId,
            sessionId: identity.sessionId,
            runtimeEpoch: identity.runtimeEpoch,
            fromRevision: null,
            toRevision: fixtureRevision,
            replace: true,
            settled: true,
            hasMoreBefore: false,
            transcript: {
              sessionId: identity.sessionId,
              state: 'idle',
              revision: fixtureRevision,
              entries: [
                {
                  id: 'retry-user',
                  type: 'message',
                  role: 'user',
                  content: [{ type: 'text', text: 'Recover the transcript' }],
                },
                {
                  id: 'retry-answer',
                  type: 'message',
                  role: 'assistant',
                  _meta: { codex: { phase: 'final_answer' } },
                  content: [{ type: 'text', text: 'Transcript transport recovered.' }],
                },
              ],
            },
          }),
        })
      },
    )

    await agentRow(page, otherAgentId).click()
    await page.reload()
    await agentRow(page, agentId).click()
    await page.evaluate(() => {
      window.dispatchEvent(new Event('farming:backend-disconnected'))
      window.dispatchEvent(new Event('farming:backend-connected'))
    })
    const loadError = page.getByTestId('code-agent-transcript-load-error')
    await expect(loadError).toContainText('This session’s Chat history could not be loaded.', {
      timeout: 10_000,
    })
    expect(attempts).toBeGreaterThanOrEqual(3)
    expect(attempts).toBeLessThanOrEqual(6)

    allowRecovery = true
    await loadError.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText('Transcript transport recovered.', { exact: true })).toBeVisible({
      timeout: 10_000,
    })
    const recoveredAtAttempt = attempts
    await expect(page.getByText('Failed to fetch', { exact: true })).toHaveCount(0)

    await agentRow(page, otherAgentId).click()
    await expect(page.locator(
      `[data-testid="code-terminal-pane"][data-agent-id="${otherAgentId}"]`,
    )).toBeVisible()
    await agentRow(page, agentId).click()
    await expect(page.getByText('Transcript transport recovered.', { exact: true })).toBeVisible()
    expect(attempts).toBe(recoveredAtAttempt)
    await expect(page.getByText('Transcript transport recovered.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('code-agent-transcript-load-error')).toHaveCount(0)
  })

  test('retries one timed-out transcript read before showing a load error', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-transcript-timeout-retry')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'markdown typography')
    await expect(page.getByText('Typography baseline.', { exact: true })).toBeVisible()

    let attempts = 0
    await page.route(new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`), async route => {
      attempts += 1
      if (attempts === 1) {
        await new Promise(resolve => setTimeout(resolve, 17_000))
        await route.abort('timedout').catch(() => {})
        return
      }
      await route.continue()
    })

    await page.reload()
    await agentRow(page, agentId).click()
    await expect.poll(() => attempts, { timeout: 25_000 }).toBeGreaterThanOrEqual(2)
    await expect(page.getByText('Typography baseline.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('code-agent-transcript-load-error')).toHaveCount(0)
  })

  test('shows a lightweight missing-final-reply line rebuilt from the ACP transcript', async ({ page, workspaceRoot }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'acp-missing-final-reply')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    const settingsResponse = await page.request.post('/farming/api/settings', {
      data: { appearance: 'light', language: 'zh' },
    })
    expect(settingsResponse.ok()).toBeTruthy()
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
    await page.route(
      new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`),
      route => route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          version: 1,
          agentId,
          sessionId: identity.sessionId,
          runtimeEpoch: identity.runtimeEpoch,
          fromRevision: null,
          toRevision: fixtureRevision,
          replace: true,
          settled: true,
          hasMoreBefore: false,
          transcript: {
            sessionId: identity.sessionId,
            state: 'idle',
            stopReason: '',
            revision: fixtureRevision,
            entries: [
              {
                id: 'missing-final-user',
                type: 'message',
                role: 'user',
                content: [{ type: 'text', text: 'Verify the interrupted recovery' }],
              },
              {
                id: 'missing-final-thought',
                type: 'thought',
                content: [{ type: 'text', text: 'Checking the recovered runtime state.' }],
              },
              {
                id: 'missing-final-tool',
                type: 'tool',
                title: 'Inspect recovered process',
                kind: 'execute',
                status: 'completed',
              },
            ],
          },
        }),
      }),
    )

    const assertMissingFinalReply = async () => {
      const turn = page.locator('.code-agent-transcript-turn')
        .filter({ hasText: 'Verify the interrupted recovery' })
      const notice = turn.getByTestId('code-agent-transcript-missing-final-reply')
      await expect(notice).toHaveText('本轮执行未产生最终回复')
      await expect(turn).not.toHaveClass(/running/)
      await expect(turn.locator('.code-agent-transcript-answer')).toHaveCount(0)
      await expect(notice.locator('button')).toHaveCount(0)
      await expect(notice).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(notice).toHaveCSS('box-shadow', 'none')
      expect(await notice.evaluate(element => (
        element.parentElement?.classList.contains('code-agent-transcript-process') === true
      ))).toBe(true)
      return turn
    }

    await openFarming(page)
    await agentRow(page, agentId).click()
    await assertMissingFinalReply()

    await page.reload()
    await expect(agentRow(page, agentId)).toBeVisible()
    await agentRow(page, agentId).click()
    const refreshedTurn = await assertMissingFinalReply()
    await refreshedTurn.screenshot({
      path: testInfo.outputPath('missing-final-reply.png'),
      animations: 'disabled',
    })
  })

  test('reconnects an exited ACP adapter without replaying the interrupted request', {
    tag: ['@critical-behavior', '@behavior-CODE-CHAT-FAILURE-MARKER'],
  }, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-adapter-reconnect')
    fs.mkdirSync(workspace, { recursive: true })

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'disconnect adapter once')
    await expect(agentRow(page, agentId).getByTestId('code-agent-chat-failure')).toBeVisible()

    const reconnect = page.getByTestId('code-acp-reconnect')
    await expect(reconnect).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('ACP reply', { exact: true })).toHaveCount(0)

    const reconnectResponsePromise = page.waitForResponse(response => (
      response.request().method() === 'POST'
      && response.url().includes(`/api/agents/${agentId}/acp-session/reconnect`)
    ))
    await reconnect.click()
    const reconnectResponse = await reconnectResponsePromise
    expect(reconnectResponse.ok()).toBeTruthy()
    await expect(reconnectResponse.json()).resolves.toMatchObject({ reconnected: true })
    await expect(page.getByTestId('code-acp-reconnect')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByTestId('code-acp-error')).toHaveCount(0)
    await expect(agentRow(page, agentId).getByTestId('code-agent-chat-failure')).toBeVisible()

    await sendAcpMessage(page, 'new explicit request after reconnect')
    await expect(agentRow(page, agentId).getByTestId('code-agent-chat-failure')).toHaveCount(0)
    await expect(page.getByText('ACP reconnect reply', { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(fs.existsSync(path.join(workspace, '.adapter-disconnect-replayed'))).toBe(false)
  })

  test('preserves a missing saved model and restores it through reconnect', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-model-catalog-recovery')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, '.fake-acp-model-matrix'), '1')
    const omittedModel = path.join(workspace, '.fake-acp-omit-model')
    const agentId = await createCodexAcpAgent(page, workspace)
    const selected = await page.request.patch(`/farming/api/agents/${agentId}/acp-session`, {
      data: { configId: 'model', value: 'gpt-6-astra' },
    })
    expect(selected.ok()).toBeTruthy()
    await openFarming(page)
    await agentRow(page, agentId).click()
    fs.writeFileSync(omittedModel, 'gpt-6-astra')
    await sendAcpMessage(page, 'disconnect adapter once')
    const reconnect = page.getByTestId('code-acp-reconnect')
    await expect(reconnect).toBeVisible()
    await reconnect.click()
    const warning = page.getByTestId('code-acp-config-recovery-warning')
    await expect(warning).toContainText('selection is preserved')
    const error = page.getByTestId('code-acp-error')
    await expect(error).toContainText('Saved ACP model "gpt-6-astra" has not been restored')
    await expect(reconnect).toBeVisible()
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.locator('body').evaluate((element, value) => { element.dataset.appearance = value }, appearance)
      await expect(error).toHaveScreenshot(`saved-model-recovery-${appearance}.png`)
    }
    fs.unlinkSync(omittedModel)
    const restoredResponse = page.waitForResponse(response => (
      response.request().method() === 'POST'
      && response.url().includes(`/api/agents/${agentId}/acp-session/reconnect`)
    ))
    await reconnect.click()
    const restored = await restoredResponse
    expect(await restored.json()).toMatchObject({ reconnected: true })
    const restoredSession = await page.request.get(`/farming/api/agents/${agentId}/acp-session`)
    expect(await restoredSession.json()).toMatchObject({ session: { state: 'idle', error: '' } })
    await expect(warning).toHaveCount(0)
    await expect(error).toHaveCount(0)
    await sendAcpMessage(page, 'config recovery probe')
    await expect(page.getByText('Using model gpt-6-astra', { exact: true })).toBeVisible()
    expect(fs.existsSync(path.join(workspace, '.adapter-disconnect-replayed'))).toBe(false)
  })

  test('paints the Terminal checkpoint and preserves the active Codex Chat profile after switching', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-chat-to-terminal')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, '.fake-acp-model-matrix'), '')

    const originalAgentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page, { terminalComposerExpanded: false })
    await agentRow(page, originalAgentId).click()
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    const config = await page.request.patch(`/farming/api/agents/${originalAgentId}/acp-session`, {
      data: { configOptions: [
        { configId: 'model', value: 'gpt-6-astra' },
        { configId: 'reasoning', value: 'xhigh' },
        { configId: 'fast-mode', value: true },
      ] },
    })
    expect(config.ok(), await config.text()).toBeTruthy()

    const switchResponsePromise = page.waitForResponse((response) => {
      if (
        response.request().method() !== 'PATCH'
        || !response.url().includes(`/api/agents/${originalAgentId}`)
      ) return false
      try {
        return (response.request().postDataJSON() as { agentRuntimeMode?: string }).agentRuntimeMode === 'terminal'
      } catch {
        return false
      }
    })
    await page.getByTestId('code-terminal-mode-toggle').getByRole('button', { name: 'Terminal' }).click()
    const switchResponse = await switchResponsePromise
    const payload = await switchResponse.json() as { error?: string, restartedAgentId?: string }
    expect(switchResponse.ok(), payload.error || 'Runtime switch request failed').toBeTruthy()
    expect(payload.restartedAgentId).toBeTruthy()

    const restartedAgentId = payload.restartedAgentId as string
    await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('code-composer-input')).toHaveCount(0)
    await expect(page.getByTestId('code-composer-restore')).toBeVisible()
    await expect.poll(
      async () => (await terminalRows(page, restartedAgentId, 10)).join('\n'),
      { timeout: 30_000 },
    ).toContain('gpt-6-astra xhigh fast')
    const terminalHost = page.getByTestId('code-agent-terminal-view').locator('.terminal-session-host')
    await expect(terminalHost).toBeVisible()
    await expect(terminalHost).not.toHaveClass(/terminal-checkpoint-installing/)
    await expect.poll(async () => terminalHost.locator('.xterm').evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return [getComputedStyle(element).opacity, bounds.width > 100, bounds.height > 100]
    })).toEqual(['1', true, true])
  })

  test('keeps a fresh OpenCode launch on ACP before the provider session id exists', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'opencode-acp-launch')
    fs.mkdirSync(workspace, { recursive: true })
    await page.route('**/farming/api/executables', route => route.fulfill({
      json: {
        agents: [
          { name: 'codex', command: 'codex', description: 'Codex', category: 'coding', supported: true, interactive: true },
          {
            name: 'opencode',
            command: 'opencode',
            description: 'OpenCode',
            category: 'coding',
            supported: true,
            interactive: true,
            capabilities: { supportsChat: true },
          },
          { name: 'bash', command: 'bash', description: 'Bash', category: 'other', supported: true, interactive: true },
        ],
      },
    }))
    await openFarming(page)

    await page.getByTestId('code-new-agent').click()
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('agent-list-status')).toBeHidden({ timeout: 30_000 })
    await page.getByTestId('agent-option-opencode').click()
    const runtime = page.getByTestId('agent-runtime-mode')
    await runtime.getByRole('button', { name: /^Chat/ }).click()
    await expect(runtime.getByRole('button', { name: /^Chat/ })).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('workspace-input').fill(workspace)
    await page.getByTestId('workspace-start').click()

    await expect(page.getByTestId('input-dialog')).toBeHidden({ timeout: 30_000 })
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('code-acp-composer')).toBeVisible()
    const stateResponse = await page.request.get('/farming/api/control/agents')
    const state = await stateResponse.json() as {
      agents?: Array<{
        command?: string
        runtimeBinding?: { kind?: string }
        providerSessionProvider?: string
      }>
    }
    const openCode = state.agents?.find(agent => agent.command === 'opencode')
    expect(openCode?.runtimeBinding?.kind).toBe('acp')
    expect(openCode?.providerSessionProvider).toBe('opencode')
  })

  test('keeps Chat reading content on one typography baseline', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-markdown-typography')
    fs.mkdirSync(workspace, { recursive: true })

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'markdown typography')

    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Typography baseline.' })
    await expect(turn).toBeVisible({ timeout: 15_000 })
    await page.evaluate(() => {
      document.body.dataset.appearance = 'dark'
    })
    const metrics = await turn.evaluate(element => {
      const answer = element.querySelector<HTMLElement>('.code-agent-transcript-assistant.code-markdown-preview')
      const pre = answer?.querySelector<HTMLElement>('pre')
      const preCode = pre?.querySelector<HTMLElement>('code')
      const table = answer?.querySelector<HTMLElement>('table')
      const header = table?.querySelector<HTMLElement>('th')
      const quote = answer?.querySelector<HTMLElement>('blockquote')
      const inlineCode = Array.from(answer?.querySelectorAll<HTMLElement>('code') ?? [])
        .find(code => !code.closest('pre'))
      if (!answer || !pre || !preCode || !table || !header || !quote || !inlineCode) {
        throw new Error('Markdown typography fixtures are incomplete')
      }
      return {
        answerFontSize: getComputedStyle(answer).fontSize,
        answerLineHeight: getComputedStyle(answer).lineHeight,
        preFontSize: getComputedStyle(pre).fontSize,
        preLineHeight: getComputedStyle(pre).lineHeight,
        preCodeFontSize: getComputedStyle(preCode).fontSize,
        preCodePaddingLeft: getComputedStyle(preCode).paddingLeft,
        tableFontSize: getComputedStyle(table).fontSize,
        headerLineHeight: getComputedStyle(header).lineHeight,
        quoteFontSize: getComputedStyle(quote).fontSize,
        inlineCodeFontSize: Number.parseFloat(getComputedStyle(inlineCode).fontSize),
        inlineCodeShadow: getComputedStyle(inlineCode).boxShadow,
      }
    })
    expect(metrics).toMatchObject({
      answerFontSize: '14px',
      answerLineHeight: '20px',
      preFontSize: '14px',
      preLineHeight: '20px',
      preCodeFontSize: '14px',
      preCodePaddingLeft: '0px',
      tableFontSize: '14px',
      headerLineHeight: '20px',
      quoteFontSize: '14px',
    })
    expect(metrics.inlineCodeFontSize).toBeGreaterThanOrEqual(12)
    expect(metrics.inlineCodeFontSize).toBeLessThan(14)
    expect(metrics.inlineCodeShadow).toBe('none')

    const safeLink = turn.getByRole('link', { name: 'Safe docs' })
    await expect(safeLink).toHaveCSS('text-decoration-line', 'underline')
    await expect(safeLink).toHaveCSS('text-underline-offset', '2px')
    await page.evaluate(() => {
      document.body.dataset.appearance = 'paper'
    })
    await expect(safeLink).toHaveCSS('text-decoration-line', 'underline')
    await expect(safeLink).toHaveCSS('text-underline-offset', '2px')
  })

  test('hides an incomplete ACP plan when its Turn ends', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-stale-ended-plan')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, 'README.md'), '# Stale ended plan\n')
    fs.writeFileSync(path.join(workspace, 'display-fixture.txt'), 'before\n')

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'rich timeline inspect active plan')

    const plan = page.getByTestId('code-agent-transcript-plan-driver')
    await expect(plan).toBeVisible()
    await expect(plan).toContainText('1/3')
    await expect(plan).toHaveCSS('position', 'relative')
    await expect(plan.locator('.code-agent-transcript-plan-driver-summary > span')).toHaveCSS('font-weight', '400')
    await expect(plan.locator('.code-agent-transcript-plan-driver-summary')).toHaveAttribute('aria-expanded', 'false')
    await plan.locator('.code-agent-transcript-plan-driver-summary').click()
    const runningPlanStep = plan.locator('.code-agent-transcript-plan-list li.running')
    await expect(runningPlanStep).toHaveAttribute('aria-current', 'step')
    await expect(runningPlanStep).toHaveCSS('font-weight', '400')
    expect(await page.getByTestId('code-agent-transcript-scroll').evaluate(element => {
      const style = getComputedStyle(element)
      return style.paddingRight === style.paddingLeft
    })).toBe(true)
    await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    await expect(plan).toHaveCount(0)
    const processSummary = page.getByTestId('code-agent-transcript-process-summary')
    const processChevron = processSummary.locator('.code-agent-transcript-chevron')
    await processSummary.hover()
    await expect(processChevron).toHaveCSS('opacity', '0.9')
    await processSummary.click()
    await page.getByTestId('code-acp-composer').hover()
    await expect(processChevron).toHaveCSS('opacity', '0')
  })

  test('isolates transcript Markdown, tool, and turn render failures', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-local-error-boundaries')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, 'README.md'), '# Local error boundaries\n')
    fs.writeFileSync(path.join(workspace, 'display-fixture.txt'), 'before\n')

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'rich timeline')

    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'rich timeline' })
    await expect(turn.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    const turnId = await turn.getAttribute('data-turn-id')
    expect(turnId).toBeTruthy()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')

    await page.evaluate((fault) => {
      window.__farmingLocalRenderFaults = [fault]
    }, `transcript-markdown:${turnId}`)
    await processSummary.click()
    const markdownError = turn.getByTestId('code-agent-transcript-markdown-render-error')
    await expect(markdownError).toBeVisible()
    await expect(turn).toContainText('Rich ACP timeline complete.')
    await expect(page.getByTestId('code-acp-composer')).toBeVisible()
    await expect(page.getByTestId('app-error-fallback')).toHaveCount(0)

    await page.evaluate(() => {
      window.__farmingLocalRenderFaults = []
    })
    await markdownError.getByRole('button', { name: 'Retry' }).click()
    await expect(turn.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible()

    if (await processSummary.getAttribute('aria-expanded') !== 'true') await processSummary.click()
    const actionGroup = turn.getByTestId('code-agent-transcript-process-group').first()
    const groupToggle = actionGroup.getByTestId('code-agent-transcript-process-group-toggle')
    if (await groupToggle.getAttribute('aria-expanded') !== 'true') await groupToggle.click()
    const readItem = actionGroup.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Read ACP display fixtures' })
    await expect(readItem).toBeVisible()
    const itemId = await readItem.getAttribute('data-process-item-id')
    expect(itemId).toBeTruthy()

    await page.evaluate((fault) => {
      window.__farmingLocalRenderFaults = [fault]
    }, `transcript-tool:${itemId}`)
    await readItem.getByTestId('code-agent-transcript-process-item-toggle').click()
    const toolError = actionGroup.getByTestId('code-agent-transcript-tool-render-error')
    await expect(toolError).toBeVisible()
    await expect(turn.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible()
    await expect(page.getByTestId('app-error-fallback')).toHaveCount(0)

    await page.evaluate(() => {
      window.__farmingLocalRenderFaults = []
    })
    await toolError.getByRole('button', { name: 'Retry' }).click()
    await expect(actionGroup.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Read ACP display fixtures' })).toBeVisible()

    await page.evaluate((fault) => {
      window.__farmingLocalRenderFaults = [fault]
    }, `transcript-turn:${turnId}`)
    await processSummary.click()
    const turnError = page.getByTestId('code-agent-transcript-turn-render-error')
    await expect(turnError).toBeVisible()
    await expect(page.getByTestId('code-acp-composer')).toBeVisible()
    await expect(agentRow(page, agentId)).toBeVisible()
    await expect(page.getByTestId('app-error-fallback')).toHaveCount(0)

    await page.evaluate(() => {
      window.__farmingLocalRenderFaults = []
    })
    await turnError.getByRole('button', { name: 'Retry' }).click()
    await expect(page.locator('.code-agent-transcript-turn').filter({ hasText: 'Rich ACP timeline complete.' })).toBeVisible()
  })

  test('keeps Farming list queries in ordinary tools without Agent activity', { tag: ['@iphone-human'] }, async ({ page, workspaceRoot, isMobile }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'ordinary-agent-query')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'native peer communication lookup only')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Agent list query complete.' })
    await expect(turn).toBeVisible()
    await expect(turn.getByTestId('code-agent-transcript-collaboration')).toHaveCount(0)
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const query = turn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'list --json' })
    await expect(query).toHaveCount(1)
    await query.getByTestId('code-agent-transcript-process-item-toggle').click()
    await expect(query).toContainText('{"agents":[]}')
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((element, value) => { element.dataset.appearance = value }, appearance)
      await query.scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`ordinary-agent-query-${appearance}.png`), animations: 'disabled' })
    }
    await page.reload()
    await expect(turn).toBeVisible()
    await expect(turn.getByTestId('code-agent-transcript-collaboration')).toHaveCount(0)
    const summary = turn.getByTestId('code-agent-transcript-process-summary')
    if (await summary.getAttribute('aria-expanded') !== 'true') await summary.click()
    const group = turn.getByTestId('code-agent-transcript-process-group-toggle')
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click()
    await expect(query).toBeVisible()
  })

  test('shows native peer messages with queries in ordinary tools without inventing child sessions', { tag: ['@iphone-human'] }, async ({ page, workspaceRoot, isMobile }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'native-peer-communication')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createCodexAcpAgent(page, workspace)
    const peerId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, peerId).click()
    await sendAcpMessage(page, 'image attachment')
    await expect(page.getByText('Received 0 image.', { exact: true })).toBeVisible()
    const inventory = await (await page.request.get('/farming/api/control/agents')).json() as { agents: Array<{ id: string; providerSessionId?: string }> }
    const peerSessionId = inventory.agents.find(agent => agent.id === peerId)?.providerSessionId
    expect(peerSessionId).toBeTruthy()
    const rename = await page.request.post(`/farming/api/control/agents/${peerId}/title`, { data: { title: 'Storage reviewer' } })
    expect(rename.ok()).toBeTruthy()
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, `native peer communication peer-session=${peerSessionId}`)
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Peer communication example complete.' })
    const feed = turn.getByTestId('code-agent-transcript-collaboration')
    await expect(feed.getByTestId('code-agent-outgoing-preview')).toHaveCount(0)
    await expect(feed.getByTestId('code-agent-outgoing-message')).toHaveCount(0)
    const events = feed.getByTestId('code-agent-transcript-collaboration-event')
    const messages = feed.getByTestId('code-agent-outgoing-message')
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    await expect(feed).toBeVisible()
    await expect(events).toHaveCount(0)
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const query = turn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'list --json' })
    await expect(query).toHaveCount(1)
    await expect(feed).not.toContainText('list --json')
    await expect(messages).toHaveCount(3)
    await expect(messages.nth(0)).toContainText('Message sent')
    await expect(messages.nth(0)).toContainText('To Storage reviewer')
    const renamedAgain = await page.request.post(`/farming/api/control/agents/${peerId}/title`, { data: { title: 'Storage teammate' } })
    expect(renamedAgain.ok()).toBeTruthy()
    await expect(messages.nth(0)).toContainText('To Storage teammate')
    await expect(messages.nth(1)).toContainText('Message sent')
    await expect(messages.nth(0).locator('strong')).toHaveText('shared transport')
    await expect(messages.nth(2)).toContainText('Failed')
    await messages.first().getByTestId('code-agent-outgoing-details').click()
    await expect(feed.getByTestId('code-collaboration-open-details')).toHaveCount(0)
    await expect(page.getByTestId('code-native-related-row')).toHaveCount(0)
    await expect(feed.getByTestId('code-collaboration-open-peer')).toBeVisible()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((element, value) => { element.dataset.appearance = value }, appearance)
      await feed.scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`peer-communication-${appearance}.png`), animations: 'disabled' })
    }
    await feed.getByTestId('code-collaboration-open-peer').click()
    await expect(page.getByText('Received 0 image.', { exact: true })).toBeVisible()
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await page.reload()
    const summary = turn.getByTestId('code-agent-transcript-process-summary')
    if (await summary.getAttribute('aria-expanded') !== 'true') await summary.click()
    await expect(page.getByTestId('code-agent-outgoing-message')).toHaveCount(3)
  })

  test('keeps expanded evidence visible when a peer activity grows and its parent is folded', async ({ page, workspaceRoot }) => {
    const workspace = fs.mkdtempSync(path.join(workspaceRoot, 'live-evidence-'))
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'codex collaboration streaming evidence')
    const summary = page.getByTestId('code-agent-transcript-process-summary')
    const activity = page.getByTestId('code-agent-transcript-collaboration-event').and(page.locator('[data-process-item-id$="collab-browser-updated-1"]'))
    const evidence = page.getByTestId('code-agent-transcript-collaboration-evidence')
    const first = evidence.locator('[data-process-item-id$="collab-browser-updated-1"]').getByTestId('code-agent-transcript-process-item-toggle')
    try {
      await summary.click()
      await activity.click()
      await first.click()
      await expect(first).toHaveAttribute('aria-expanded', 'true')
    } finally {
      fs.writeFileSync(path.join(workspace, '.release-evidence'), '')
    }
    await expect(page.getByText('Codex collaboration example complete.', { exact: true })).toBeVisible()
    await expect(first).toHaveAttribute('aria-expanded', 'true')
    await summary.click()
    await summary.click()
    await expect(first).toHaveAttribute('aria-expanded', 'true')
    await first.click()
    await expect(first).toHaveCount(0)
    await evidence.getByTestId('code-agent-transcript-collaboration-earlier').click()
    await expect(first).toHaveAttribute('aria-expanded', 'false')
  })

  test('shows chronological Agent activity without duplicating the sidebar inventory', { tag: ['@iphone-human'] }, async ({ page, workspaceRoot, isMobile }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'acp-codex-collaboration')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'codex collaboration')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Codex collaboration example complete.' })
    await expect(turn).toBeVisible()
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    const timeline = turn.getByTestId('code-agent-transcript-collaboration')
    await expect(timeline).toBeVisible()
    await expect(timeline.getByTestId('code-agent-transcript-collaboration-group')).toHaveCount(0)
    await expect(timeline.getByTestId('code-collaboration-finished')).toHaveCount(0)
    const earlier = timeline.getByTestId('code-agent-transcript-collaboration-activities-earlier')
    for (let i = 0; i < 5 && await earlier.count(); i++) await earlier.click()
    const events = timeline.getByTestId('code-agent-transcript-collaboration-event')
    expect(await events.count()).toBeGreaterThan(3)
    await expect(timeline).toContainText('Review refresh')
    await expect(timeline).toContainText('Browser guards')
    await events.first().click()
    await expect(events.first()).toHaveAttribute('aria-expanded', 'true')
    await expect(timeline.getByTestId('code-agent-transcript-collaboration-evidence')).toBeVisible()
    const detailsButton = timeline.getByTestId('code-collaboration-open-details')
    await expect(detailsButton).toBeVisible()
    expect(await detailsButton.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const detailsBounds = await detailsButton.boundingBox()
    const evidenceBounds = await timeline.locator('.code-agent-transcript-collaboration-evidence .code-agent-transcript-process-item').first().boundingBox()
    expect(detailsBounds).not.toBeNull()
    expect(evidenceBounds).not.toBeNull()
    expect(detailsBounds!.y + detailsBounds!.height).toBeLessThanOrEqual(evidenceBounds!.y)
    await detailsButton.scrollIntoViewIfNeeded()
    const originalEvents = await events.allTextContents()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((element, value) => { element.dataset.appearance = value }, appearance)
      await page.screenshot({ path: testInfo.outputPath(`chat-activity-${appearance}.png`), animations: 'disabled' })
    }
    await sendAcpMessage(page, 'collaboration follow up')
    const nextTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Cross-turn collaboration update complete.' })
    await expect(nextTurn).toBeVisible()
    await nextTurn.getByTestId('code-agent-transcript-process-summary').click()
    const nextFeed = nextTurn.getByTestId('code-agent-transcript-collaboration')
    await expect(nextFeed).toContainText('Cross turn child')
    await expect(nextFeed).not.toContainText('Browser guards')
    await expect(nextFeed.getByTestId('code-agent-transcript-collaboration-group')).toHaveCount(0)
    expect(await events.allTextContents()).toEqual(originalEvents)
    await expect(events.first()).toHaveAttribute('aria-expanded', 'true')
    await sendAcpMessage(page, 'image attachment ordinary follow up')
    const ordinary = page.locator('.code-agent-transcript-turn').filter({ hasText: 'image attachment ordinary follow up' })
    await expect(ordinary).toContainText('Received 0 image.')
    await expect(ordinary.getByTestId('code-agent-transcript-collaboration')).toHaveCount(0)
  })

  test('distinguishes same-prefix subagents in the activity feed', { tag: ['@iphone-human'] }, async ({ page, workspaceRoot, isMobile }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'acp-same-prefix-collaboration')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'same prefix collaboration')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Same-prefix collaboration example complete.' })
    await expect(turn).toBeVisible()
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    const feed = turn.getByTestId('code-agent-transcript-collaboration')
    for (const [name, task] of [['Agent 1b995a', 'Audit mobile responsive behavior'], ['Agent aef497', 'Review release notes'], ['Agent 6c0c7d', 'Inspect CI failures']]) {
      const event = feed.getByTestId('code-agent-transcript-collaboration-event').filter({ hasText: name })
      await expect(event).toContainText(task)
      await expect(event).not.toContainText(/Preparing|准备中/)
    }
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((element, value) => { element.dataset.appearance = value }, appearance)
      await page.screenshot({ path: testInfo.outputPath(`same-prefix-activity-${appearance}.png`), animations: 'disabled' })
    }
  })

  test('keeps explicitly opened event evidence stable while Agent activity streams', { tag: ['@iphone-human'] }, async ({ page, workspaceRoot, isMobile }) => {
    const workspace = path.join(workspaceRoot, 'acp-live-collaboration')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    if (isMobile) await page.getByTestId('code-mobile-menu').click()
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'live collaboration demo')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'live collaboration demo' })
    const feed = turn.getByTestId('code-agent-transcript-collaboration')
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    const started = feed.getByTestId('code-agent-transcript-collaboration-event').filter({ hasText: 'Live reviewer' }).first()
    await expect(started).toBeVisible()
    await started.click()
    const firstId = await started.getAttribute('data-process-item-id')
    const stable = feed.locator(`button[data-process-item-id="${firstId}"]`)
    await expect(stable).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Live collaboration demo complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(stable).toHaveAttribute('aria-expanded', 'true')
    await expect(feed).toContainText('Live review completed.')
    await expect(feed.getByTestId('code-collaboration-finished')).toHaveCount(0)
  })

  test('aligns every Chat turn to one shared content column', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'acp-turn-alignment')
    fs.mkdirSync(workspace, { recursive: true })

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'usage warning')
    await expect(page.getByText('Usage warning published.', { exact: true })).toBeVisible({ timeout: 15_000 })

    const shortTranscriptGeometry = await page.getByTestId('code-agent-transcript-scroll').evaluate(element => {
      const user = element.querySelector<HTMLElement>('.code-agent-transcript-user')
      if (!user) throw new Error('Short Chat turn fixture is incomplete')
      const scrollerBox = element.getBoundingClientRect()
      const userBox = user.getBoundingClientRect()
      return {
        userTopOffset: userBox.top - scrollerBox.top,
        scrollTop: element.scrollTop,
      }
    })
    expect(shortTranscriptGeometry.scrollTop).toBe(0)
    expect(shortTranscriptGeometry.userTopOffset).toBeGreaterThanOrEqual(30)
    expect(shortTranscriptGeometry.userTopOffset).toBeLessThanOrEqual(60)

    await sendAcpMessage(page, 'Please inspect the complete interaction and return a rich timeline with all relevant details.')
    await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })

    const turns = page.locator('.code-agent-transcript-turn')
    const shortTurn = turns.filter({ hasText: 'usage warning' })
    const longTurn = turns.filter({ hasText: 'Please inspect the complete interaction' })
    const metrics = await Promise.all([shortTurn, longTurn].map(turn => turn.evaluate(element => {
      const turnBox = element.getBoundingClientRect()
      const userBox = element.querySelector('.code-agent-transcript-user')?.getBoundingClientRect()
      const answerBox = element.querySelector('.code-agent-transcript-answer')?.getBoundingClientRect()
      if (!userBox || !answerBox) throw new Error('Chat alignment fixture is incomplete')
      return {
        turnLeft: turnBox.left,
        turnWidth: turnBox.width,
        userRight: userBox.right,
        answerLeft: answerBox.left,
      }
    })))

    expect(Math.abs(metrics[0].turnLeft - metrics[1].turnLeft)).toBeLessThanOrEqual(1)
    expect(Math.abs(metrics[0].turnWidth - metrics[1].turnWidth)).toBeLessThanOrEqual(1)
    expect(Math.abs(metrics[0].userRight - metrics[1].userRight)).toBeLessThanOrEqual(1)
    expect(Math.abs(metrics[0].answerLeft - metrics[1].answerLeft)).toBeLessThanOrEqual(1)
  })

  async function exerciseHumanCaseSection(page: Page, workspaceRoot: string, section: HumanCaseSection) {
    const workspace = createHumanCaseWorkspace(workspaceRoot)
    let agentId = ''
    let compactLayout = false
    await test.step('01 create a real fake-ACP runtime through the server', async () => {
      ({ agentId, compactLayout } = await openHumanCaseChat(page, workspace))
    })
    await test.step('02 open the Farming Code browser surface', async () => {
      await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    })
    await test.step('03 select the ACP Agent from the project list', async () => {
      if (compactLayout) {
        await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
        await expect(agentRow(page, agentId)).toBeHidden()
        await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
      } else {
        await expect(agentRow(page, agentId)).toBeVisible()
        await expect(agentRow(page, agentId)).toHaveClass(/active/)
      }
    })
    if (section === 'transcript') {
    await test.step('04 show Chat rather than a terminal for an ACP runtime', async () => {
      await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
      await expect(page.getByTestId('code-agent-terminal-view')).toHaveCount(0)
      const emptyState = page.locator('.code-agent-transcript-blank')
      await expect(emptyState).toHaveText('No conversation yet.')
      await expect(emptyState).toHaveAttribute('role', 'status')
    })
    await test.step('05 retain the established composer shape and toolbar', async () => {
      await expect(page.getByTestId('code-acp-composer')).toBeVisible()
      await expect(page.getByTestId('code-acp-composer-toolbar')).toBeVisible()
      await expect(page.getByTestId('code-acp-composer-add')).toBeVisible()
      await expect(page.getByTestId('code-acp-composer-send')).toBeVisible()
    })
    await test.step('06 accept ordinary text input', async () => {
      await page.getByTestId('code-acp-composer-input').fill('rich timeline inspect active plan')
      await expect(page.getByTestId('code-acp-composer-input')).toHaveText('rich timeline inspect active plan')
    })
    const transcriptMediaResponse = page.waitForResponse(response => (
      response.url().includes(`/api/agents/${agentId}/acp-media/`)
      && response.status() === 200
    ))
    await test.step('07 send a structured ACP prompt', async () => {
      await page.getByTestId('code-acp-composer-send').click()
      await expect(page.getByTestId('code-acp-composer-input')).toHaveText('')
    })
    await test.step('08 render the optimistic user message once', async () => {
      await expect(page.getByText('rich timeline inspect active plan', { exact: true })).toHaveCount(1)
    })
    await test.step('08b render the active plan on the dark appearance surface', async () => {
      await page.locator('body').evaluate(body => { body.dataset.appearance = 'dark' })
      const plan = page.getByTestId('code-agent-transcript-plan-driver')
      await expect(plan).toBeVisible()
      await expect(plan).toContainText('1/3')
      await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })
      await expect(plan).toBeVisible()
    })
    await test.step('09 render the final answer after dynamic updates', async () => {
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    })
    await test.step('10 expose ACP context usage and session cost', async () => {
      const usage = page.getByTestId('code-acp-context-window')
      await expect(usage).toBeVisible()
      await expect(usage).toHaveAttribute('aria-label', /53k \/ 200k tokens used/i)
      await expect(usage).toHaveAttribute('aria-label', /0\.045 USD/)
    })
    await test.step('10b warn when the Agent reports a nearly full context window', async () => {
      await sendAcpMessage(page, 'usage warning')
      await expect(page.getByText('Usage warning published.', { exact: true })).toBeVisible({ timeout: 15_000 })
      const usage = page.getByTestId('code-acp-context-window')
      await expect(usage).toHaveAttribute('data-level', 'warning')
      await expect(usage).toHaveAttribute('aria-label', /nearly full/i)
      await expect(usage).toHaveAttribute('aria-label', /190k \/ 200k tokens used/i)
    })
    const richTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'rich timeline' })
    await test.step('11 hide completed intermediate work behind one folded entry', async () => {
      const processSummary = richTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
      await expect(richTurn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
      await expect(richTurn.getByTestId('code-agent-transcript-process-group')).toHaveCount(0)
      await processSummary.click()
      await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
      await expect(richTurn.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'false')
    })
    await test.step('12 render full intermediate commentary in the ordered flow', async () => {
      const progress = richTurn.getByTestId('code-acp-progress-update')
      await expect(progress.getByText('I found the display boundary and am checking the typed ACP content.')).toBeVisible()
      await expect(progress).toHaveCSS('margin-left', '0px')
      await expect(progress).toHaveCSS('padding-left', '0px')
      await expect.poll(async () => {
        const progressBox = await progress.boundingBox()
        const summaryBox = await richTurn.getByTestId('code-agent-transcript-process-summary').boundingBox()
        if (!progressBox || !summaryBox) return Number.POSITIVE_INFINITY
        return Math.abs(progressBox.x - summaryBox.x)
      }).toBeLessThanOrEqual(1)
    })
    await test.step('13 remove the stale floating plan driver after the turn completes', async () => {
      const plan = page.getByTestId('code-agent-transcript-plan-driver')
      await expect(plan).toHaveCount(0)
      await expect(richTurn.getByText('Plan', { exact: true })).toHaveCount(0)
    })
    await test.step('14 group reasoning and tools into one compact reversible segment', async () => {
      const actionGroup = richTurn.getByTestId('code-agent-transcript-process-group').first()
      await expect(actionGroup).toBeVisible()
      await actionGroup.getByTestId('code-agent-transcript-process-group-toggle').click()
      await expect(richTurn.locator('.code-agent-transcript-process-dot')).toHaveCount(0)
    })
    await test.step('15 retain reasoning as an individually folded child item', async () => {
      const reasoning = richTurn.locator('[data-testid="code-agent-transcript-process-item"][data-type="thought"]')
      await expect(reasoning).toBeVisible()
      const toggle = reasoning.getByTestId('code-agent-transcript-process-item-toggle')
      const chevron = toggle.locator('.code-agent-transcript-process-item-chevron')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toContainText('The ordered stream must stay reversible.')
      const fineHover = await page.evaluate(() => window.matchMedia('(hover: hover) and (pointer: fine)').matches)
      if (fineHover) {
        await expect(chevron).toHaveCSS('opacity', '0')
        await toggle.hover()
      }
      await expect(chevron).toHaveCSS('opacity', '0.9')
      await page.mouse.move(0, 0)
      await toggle.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(toggle).toBeFocused()
      await expect(chevron).toHaveCSS('opacity', '0.9')
    })
    const readItem = richTurn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Read ACP display fixtures' })
    await test.step('17 retain the typed read-tool title and location', async () => {
      await expect(readItem).toBeVisible()
      await readItem.getByTestId('code-agent-transcript-process-item-toggle').click()
      const locations = readItem.getByTestId('code-agent-transcript-locations')
      await expect(locations).toBeVisible()
      await expect(locations.getByRole('button', { name: /README\.md:1/ })).toBeVisible()
      await expect(readItem).not.toContainText('Locations\n')
    })
    await test.step('18 render a safe HTTP resource as a real link', async () => {
      await expect(readItem.getByRole('link', { name: 'ACP reference' })).toHaveAttribute('href', 'https://agentclientprotocol.com/')
    })
    await test.step('19 render an embedded text resource without losing its content', async () => {
      const embedded = readItem.getByTestId('code-agent-transcript-user-files').locator('details').filter({ hasText: 'acp-note.txt' })
      await embedded.locator('summary').click()
      await expect(embedded.getByText('Embedded ACP note')).toBeVisible()
    })
    await test.step('20 render ACP image content inside the tool detail', async () => {
      await expect(readItem.getByTestId('code-agent-transcript-process-images').locator('img')).toHaveCount(1)
    })
    await test.step('21 render ACP audio content in the audio card', async () => {
      await expect(readItem.getByTestId('code-agent-transcript-audios').locator('audio')).toHaveCount(1)
    })
    await test.step('21b load negotiated media through an immutable authenticated response', async () => {
      const response = await transcriptMediaResponse
      expect(response.headers()['cache-control']).toContain('immutable')
      expect(response.headers()['x-content-type-options']).toBe('nosniff')
      expect(response.headers()['content-type']).toMatch(/^(?:image|audio)\//)
    })
    await test.step('22 summarize a file edit as a result card', async () => {
      await expect(richTurn.getByTestId('code-agent-transcript-result-card')).toBeVisible()
      await expect(richTurn.getByTestId('code-agent-transcript-result-card')).toContainText('1 file changed')
      await expect(richTurn.getByTestId('code-agent-transcript-result-icon')).toBeVisible()
    })
    await test.step('23 reveal the exact ACP diff on demand', async () => {
      await richTurn.getByRole('button', { name: /^Review/ }).click()
      const review = page.getByRole('dialog', { name: 'Review' }).getByTestId('code-agent-transcript-result-details')
      await expect(review).toBeVisible()
      await expect(review).toContainText('display-fixture.txt')
      await expect(review.locator('.code-agent-transcript-result-diff')).toContainText('+after')

    })
    await test.step('23b keep expanded supporting content readable but secondary', async () => {
      const progressFontSize = await richTurn.locator('.code-acp-progress-update').evaluate(element => (
        Number.parseFloat(getComputedStyle(element).fontSize)
      ))
      expect(progressFontSize).toBeGreaterThanOrEqual(13.5)
      expect(progressFontSize).toBeLessThanOrEqual(14)
      await expect(readItem.locator('.code-agent-transcript-user-file pre')).toHaveCSS('font-size', '13px')
      await expect(page.getByRole('dialog', { name: 'Review' }).locator('.code-agent-transcript-result-diff')).toHaveCSS('font-size', '13px')
      await page.getByRole('dialog', { name: 'Review' }).getByRole('button', { name: 'Close' }).click()
    })
    const terminalItem = richTurn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Run verification command' })
    await test.step('24 fetch terminal presentation only when expanded', async () => {
      await terminalItem.getByTestId('code-agent-transcript-process-item-toggle').click()
      await expect(terminalItem.getByTestId('code-agent-transcript-terminals')).toBeVisible()
    })
    await test.step('25 show terminal exit status and output', async () => {
      await expect(terminalItem).toContainText('Exit 0')
      await expect(terminalItem).toContainText('rich-terminal-output')
      await expect(terminalItem).toContainText(process.execPath)
      await expect(terminalItem).toContainText(workspace)
      await expect(terminalItem.getByRole('button', { name: 'Copy terminal output' })).toBeVisible()
    })
    await test.step('26 keep transcript search controls out of the Chat header', async () => {
      await expect(page.getByRole('button', { name: 'Search this chat' })).toHaveCount(0)
      const userMessage = page.locator('.code-agent-transcript-user').filter({ hasText: 'rich timeline' })
      await expect(userMessage).toHaveCount(1)
      if (compactLayout) {
        await expect.poll(async () => page.evaluate(() => (
          document.documentElement.scrollWidth - window.innerWidth
        ))).toBeLessThanOrEqual(0)
      } else {
        const modeToggle = page.getByTestId('code-terminal-mode-toggle')
        await expect.poll(async () => {
          const userBox = await userMessage.boundingBox()
          const toggleBox = await modeToggle.boundingBox()
          if (!userBox || !toggleBox) return -1
          return toggleBox.x - (userBox.x + userBox.width)
        }).toBeGreaterThanOrEqual(8)
      }
    })
    await test.step('27 keep the ordered transcript unchanged', async () => {
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible()
    })
    await test.step('28 expose Agent-provided slash commands', async () => {
      await page.getByTestId('code-acp-composer-input').fill('/')
      await expect(page.getByTestId('code-acp-command-review')).toBeVisible()
      await page.getByTestId('code-acp-composer-input').fill('')
    })
    await test.step('29 keep the plus menu compact and actionable', async () => {
      await page.getByTestId('code-acp-composer-add').click()
      await expect(page.getByTestId('code-acp-plus-menu')).toBeVisible()
      await expect(page.getByTestId('code-acp-composer-attach-file')).toBeVisible()
      await page.getByTestId('code-acp-composer-add').click()
    })
    }

    if (section === 'image-preview') {
    await test.step('attach an image through the established composer control', async () => {
      const imagePath = path.join(workspace, 'attachment.png')
      fs.copyFileSync(path.resolve('public/farming-2/app-icon-v2-180.png'), imagePath)
      await page.getByTestId('code-acp-composer-file-input').setInputFiles(imagePath)
      const attachment = page.getByTestId('code-composer-attachment')
      await expect(attachment).not.toContainText('attachment.png')
      await expect(attachment).toHaveClass(/ready/, { timeout: 15_000 })
    })
    await test.step('send native ACP image content and retain it in the user turn', async () => {
      await sendAcpMessage(page, 'image attachment')
      await expect(page.getByText('Received 1 image.', { exact: true })).toBeVisible({ timeout: 15_000 })
      const imageTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'image attachment' }).last()
      const image = imageTurn.getByTestId('code-agent-transcript-user-images').locator('img')
      await expect(image).toHaveCount(1)
      const imageTrigger = imageTurn.getByTestId('code-agent-transcript-user-images').getByRole('button')
      await expect(imageTrigger).toHaveAccessibleName(/^Open /)
      await imageTrigger.scrollIntoViewIfNeeded()
      await expect.poll(() => imageTrigger.evaluate(element => {
        const box = element.getBoundingClientRect()
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
      const triggerBox = await imageTrigger.boundingBox()
      expect(triggerBox?.width ?? 0).toBeGreaterThanOrEqual(44)
      expect(triggerBox?.height ?? 0).toBeGreaterThanOrEqual(44)
      if (compactLayout) {
        await imageTrigger.tap({ position: {
          x: (triggerBox?.width ?? 44) / 2,
          y: (triggerBox?.height ?? 44) / 2,
        } })
      } else {
        await imageTrigger.click({ position: {
          x: (triggerBox?.width ?? 44) / 2,
          y: (triggerBox?.height ?? 44) / 2,
        } })
      }
      await expect(page.getByTestId('code-agent-transcript-image-overlay')).toBeVisible()
      const closePreview = page.getByRole('button', { name: 'Close image preview' })
      const closeBox = await closePreview.boundingBox()
      // Shared content-viewer actions use desktop dialog density; compact
      // layouts retain the larger touch target. This case also runs on desktop.
      const minimumCloseTarget = compactLayout ? 44 : 30
      expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(minimumCloseTarget)
      expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(minimumCloseTarget)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-agent-transcript-image-overlay')).toHaveCount(0)
    })
    }

    if (section === 'subagent') {
    await test.step('30 send a subagent-producing prompt', async () => {
      await sendAcpMessage(page, 'subagent preview')
      await expect(page.getByText('Subagent inspection complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    })
    const subagentTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'subagent preview' })
    const subagentItem = subagentTurn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Inspect with subagent' })
    await test.step('31 keep the completed subagent action collapsed', async () => {
      const processSummary = subagentTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
      await processSummary.click()
      await expect(subagentTurn.getByTestId('code-agent-transcript-collaboration-event')).toHaveCount(0)
      const actionGroup = subagentTurn.getByTestId('code-agent-transcript-process-group-toggle')
      await expect(actionGroup).toHaveAttribute('aria-expanded', 'false')
      await actionGroup.click()
      await expect(subagentItem.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
      await expect(subagentItem.getByTestId('code-agent-transcript-subagent')).toHaveCount(0)
    })
    await test.step('32 lazily fetch and render the child transcript', async () => {
      await subagentItem.getByTestId('code-agent-transcript-process-item-toggle').click()
      await expect(subagentItem.getByTestId('code-agent-transcript-subagent')).toContainText('Inspect the parser')
      await expect(subagentItem.getByTestId('code-agent-transcript-subagent')).toContainText('The parser is consistent.')
      await expect(subagentItem.getByTestId('code-agent-transcript-subagent')).toContainText('Completed')
      await expect(subagentItem.getByTestId('code-agent-transcript-subagent')).toContainText('1 turn · 3 actions')
      const readAction = subagentItem.getByTestId('code-agent-transcript-subagent-action').filter({ hasText: 'Read parser fixture' })
      await readAction.locator('summary').click()
      await expect(readAction).toContainText('Parser state is valid.')
      const editAction = subagentItem.getByTestId('code-agent-transcript-subagent-action').filter({ hasText: 'Edit parser fixture' })
      await editAction.locator('summary').click()
      await expect(editAction).toContainText('parser-fixture.txt')
      await expect(editAction).toContainText('+1 -1')
    })
    await test.step('32b open the child transcript without leaving the parent chat', async () => {
      await subagentItem.getByTestId('code-acp-subagent-fullscreen').click()
      const panel = page.getByTestId('code-related-session-panel')
      await expect(panel).toContainText('The parser is consistent.')
      const closeDetails = panel.getByRole('button', { name: 'Collapse related session' })
      await expect(closeDetails).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(panel).toBeVisible()
      await closeDetails.click()
      await expect(panel).toHaveCount(0)
      await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    })
    await test.step('33 keep an intermediate failed tool out of the collapsed summary', async () => {
      await sendAcpMessage(page, 'failed tool')
      await expect(page.getByText('The check failed; no files were changed.', { exact: true })).toBeVisible({ timeout: 15_000 })
      const failedTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'failed tool' })
      const failedSummary = failedTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(failedSummary).toHaveAttribute('aria-expanded', 'false')
      await expect(failedTurn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
      await expect(failedTurn.getByText('Failed: Run failing check', { exact: true })).toHaveCount(0)
      await failedSummary.click()
      const failedGroup = failedTurn.getByTestId('code-agent-transcript-process-group')
      await expect(failedGroup.getByTestId('code-agent-transcript-process-group-toggle')).toContainText('Ran a command')
      await expect(failedGroup.getByTestId('code-agent-transcript-process-group-toggle')).not.toContainText('Action failed')
      await failedGroup.getByTestId('code-agent-transcript-process-group-toggle').click()
      const failedItem = failedTurn.getByTestId('code-agent-transcript-process-item')
        .filter({ hasText: 'Run failing check' })
      await expect(failedItem).toHaveAttribute('data-status', 'failed')
      await expect(failedItem.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
      await expect(failedItem.locator('.code-agent-transcript-process-status')).toHaveText('failed')
    })
    }

    if (section === 'security') {
    await test.step('34 block permission grants for punycode and invisible paths', async () => {
      await sendAcpMessage(page, 'unicode permission')
      const permission = page.getByTestId('code-acp-permission-request')
      await expect(permission).toBeVisible({ timeout: 15_000 })
      await expect(page.getByTestId('code-agent-transcript-live-activity')).toHaveCount(0)
      await expect(permission.getByTestId('code-acp-permission-risk')).toContainText('аpple.com')
      await expect(permission.getByRole('button', { name: /Approve|Allow/ })).toBeDisabled()
    })
    await test.step('35 explain each surprising Unicode code point', async () => {
      const risk = page.getByTestId('code-acp-permission-risk')
      await expect(risk).toContainText('U+0430')
      await expect(risk).toContainText('U+200B')
    })
    await test.step('36 require explicit acknowledgement before Allow', async () => {
      const permission = page.getByTestId('code-acp-permission-request')
      await permission.getByRole('checkbox').check()
      const allow = permission.getByRole('button', { name: /Approve|Allow/ })
      await expect(allow).toBeEnabled()
      await allow.click()
      await expect(permission).toBeHidden()
      await expect(page.getByText(/Unicode permission: selected/)).toBeVisible({ timeout: 15_000 })
    })
    await test.step('37 show restrained live progress while the Agent works', async () => {
      const sendPromise = sendAcpMessage(page, 'live progress')
      const liveTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'live progress' }).last()
      const liveSummary = liveTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(liveSummary).toHaveAttribute(
        'title',
        /run-long-command\.js --verify-mobile-composer-focus/,
        { timeout: 10_000 },
      )
      await expect(liveSummary).toHaveAttribute('aria-expanded', 'false')
      const liveActivity = liveTurn.getByTestId('code-agent-transcript-live-activity')
      await expect(liveActivity).toBeVisible()
      await expect(liveActivity.getByTestId('code-agent-transcript-live-activity-icon')).toHaveAttribute('data-kind', 'running')
      const compactList = liveTurn.getByTestId('code-agent-transcript-process-compact-list')
      const compactGroup = compactList.getByTestId('code-agent-transcript-process-group')
      await expect(compactGroup).toHaveCount(1)
      await expect(compactGroup.getByTestId('code-agent-transcript-process-group-toggle')).toContainText('Ran a command')
      await expect(compactGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'false')
      await sendPromise
      await expect(liveActivity).toHaveCount(0)
      await expect(liveSummary).toContainText(/Process|Worked for/)
      await expect(liveSummary).toHaveAttribute('aria-expanded', 'false')
      await expect(liveTurn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
      await expect(liveTurn.getByTestId('code-agent-transcript-process-group')).toHaveCount(0)
      await liveSummary.click()
      await expect(liveTurn).toContainText('Inspecting files')
      const liveGroup = liveTurn.getByTestId('code-agent-transcript-process-group')
      await liveGroup.getByTestId('code-agent-transcript-process-group-toggle').click()
      const liveAction = liveTurn.getByTestId('code-agent-transcript-process-item')
        .filter({ hasText: 'PORT=4187 FARMING_PLAYWRIGHT_PORT=4187' })
      await expect(liveAction).toBeVisible()
      await expect(liveAction.locator('.code-agent-transcript-process-status')).toHaveCount(0)
      const liveSummaryLabel = liveSummary.locator('.code-agent-transcript-process-summary-label')
      await expect(liveSummaryLabel).toHaveCSS('text-overflow', 'ellipsis')
      await expect(liveSummaryLabel).toHaveCSS('white-space', 'nowrap')
      await expect(page.getByText('Live progress complete.', { exact: true })).toBeVisible({ timeout: 10_000 })
      await expect(liveSummary).not.toHaveAttribute('title', /run-long-command\.js --verify-mobile-composer-focus/)
      await expect(liveTurn.getByText('Editing display data', { exact: true })).toBeVisible()
      await expect(liveTurn.getByText('Running checks', { exact: true })).toBeVisible()
    })
    await test.step('38 queue and discard a follow-up during active work', async () => {
      const sendPromise = sendAcpMessage(page, 'live progress')
      const activeLiveTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'live progress' }).last()
      await expect(activeLiveTurn.getByTestId('code-agent-transcript-process-summary')).toHaveAttribute(
        'title',
        /run-long-command\.js --verify-mobile-composer-focus/,
        { timeout: 10_000 },
      )
      await page.getByTestId('code-acp-composer-input').fill('queued follow-up')
      await page.getByTestId('code-acp-composer-send').click()
      await expect(page.getByTestId('code-acp-pending-followup')).toContainText('queued follow-up')
      await page.getByTestId('code-acp-pending-followup-discard').click()
      await expect(page.getByTestId('code-acp-pending-followup')).toBeHidden()
      await sendPromise
      await expect(activeLiveTurn.getByText('Live progress complete.', { exact: true })).toBeVisible({ timeout: 10_000 })
    })
    }

    if (section === 'human-input') {
    await test.step('39 expose an ACP form elicitation instead of looking stuck', async () => {
      await sendAcpMessage(page, 'exercise client services')
      const elicitation = page.getByTestId('code-acp-elicitation')
      await expect(elicitation).toBeVisible({ timeout: 15_000 })
      await expect(elicitation).toContainText('Confirm the protocol round trip')
    })
    await test.step('40 submit typed ACP input through the established composer area', async () => {
      const elicitation = page.getByTestId('code-acp-elicitation')
      await elicitation.getByRole('checkbox', { name: 'Confirmed' }).check()
      await elicitation.getByRole('button', { name: 'Submit' }).click()
    })
    await test.step('41 keep client filesystem and terminal results in the ordered turn', async () => {
      await expect(page.getByText('filesystem-ok; terminal-ok; exit=0; confirmed=true', { exact: true })).toBeVisible({ timeout: 15_000 })
      const clientTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'exercise client services' })
      const clientSummary = clientTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(clientSummary).toHaveAttribute('aria-expanded', 'false')
      await clientSummary.click()
      await expect(clientTurn.getByTestId('code-agent-transcript-process-group-toggle')).toContainText('Ran a command')
    })
    await test.step('42 retain one read-only answered question without a live elicitation', async () => {
      await expect(page.getByTestId('code-acp-elicitation')).toHaveCount(0)
      const answered = page.getByTestId('code-acp-question-history').filter({ hasText: 'Confirm the protocol round trip' })
      await expect(answered).toHaveCount(1)
      await expect(answered).toContainText('Answered')
      await expect(answered.locator('input, button, textarea')).toHaveCount(0)
    })
    }

    const modeToggle = page.getByTestId('code-terminal-mode-toggle')
    const openAgentRuntimeMenu = async () => {
      if (compactLayout) {
        await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
        await expect(page.getByTestId('code-mobile-menu')).toBeVisible()
        await page.getByTestId('code-mobile-menu').click()
      }
      const row = agentRow(page, agentId)
      await expect(row).toBeVisible()
      await row.getByTestId('code-agent-row-more').click()
      const menu = page.getByTestId('code-agent-context-menu')
      await expect(menu).toBeVisible()
      return menu
    }
    if (section === 'runtime') {
    await test.step('runtime history setup', async () => {
      await sendAcpMessage(page, 'rich timeline')
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
      await sendAcpMessage(page, 'subagent preview')
      await expect(page.getByText('Subagent inspection complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    })
    await test.step('42b keep Chat and Terminal switch icons visibly rendered', async () => {
      if (compactLayout) {
        await expect(modeToggle).toBeHidden()
        const menu = await openAgentRuntimeMenu()
        await expect(menu.getByRole('menuitem', { name: /Switch to Terminal|切换到终端/ })).toBeVisible()
        await page.keyboard.press('Escape')
        const backdrop = page.getByTestId('code-mobile-sidebar-backdrop')
        await expect(backdrop).toBeVisible()
        const backdropBox = await backdrop.boundingBox()
        expect(backdropBox).not.toBeNull()
        await page.touchscreen.tap(backdropBox!.x + backdropBox!.width - 10, backdropBox!.y + 400)
        await expect(backdrop).toHaveCount(0)
      } else {
        await expect(modeToggle).toBeVisible()
        for (const name of ['Chat', 'Terminal']) {
          const icon = modeToggle.getByRole('button', { name }).locator('svg')
          await expect(icon).toBeVisible()
          await expect(icon).toHaveCSS('fill', /rgb\(/)
        }
        await expect(modeToggle).toHaveCSS('opacity', '0.82')
      }
    })
    }

    if (section === 'human-input') {
    await test.step('authentication history setup', async () => {
      await sendAcpMessage(page, 'rich timeline')
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    })
    await test.step('43 classify a runtime failure without hiding the transcript', async () => {
      await sendAcpMessage(page, 'authentication error')
      const errorTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'authentication error' })
      const errorCard = errorTurn.getByTestId('code-agent-transcript-error')
      await expect(errorCard).toContainText('Authentication required', { timeout: 10_000 })
      await expect(errorCard).toContainText('401 Unauthorized')
      await expect(errorTurn.getByTestId('code-agent-transcript-process-item')).toHaveCount(0)
      await expect(errorTurn).toContainText('401 Unauthorized')
      await expect(page.getByTestId('code-acp-error')).toHaveCount(0)
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible()
    })
    await test.step('44 offer the Agent-advertised authentication method', async () => {
      const authentication = page.getByTestId('code-acp-authentication')
      await expect(authentication).toBeVisible()
      await expect(authentication).toContainText('Sign in to fake Agent')
    })
    await test.step('45 authenticate without discarding the failed turn', async () => {
      const agentAuthentication = page.getByTestId('code-acp-authentication')
        .locator('.code-acp-authentication-method')
        .filter({ hasText: 'Sign in to fake Agent' })
      await agentAuthentication.getByRole('button', { name: 'Authenticate' }).click()
      await expect(page.getByTestId('code-acp-authentication')).toHaveCount(0)
      await expect(page.getByTestId('code-agent-transcript-scroll').getByText('401 Unauthorized', { exact: false })).toBeVisible()
    })
    await test.step('45b keep provider-account logout out of the Agent composer menu', async () => {
      await page.getByTestId('code-acp-composer-add').click()
      await expect(page.getByTestId('code-acp-logout')).toHaveCount(0)
    })
    }

    if (section === 'runtime') {
    await test.step('46 expose a running client terminal as an ordered tool item', async () => {
      await sendAcpMessage(page, 'long terminal')
      const longTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'long terminal' }).last()
      const processSummary = longTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
      await processSummary.click()
      await longTurn.getByTestId('code-agent-transcript-process-group-toggle').click()
      const longItem = longTurn.getByTestId('code-agent-transcript-process-item')
        .filter({ hasText: 'Run long command' })
      await expect(longItem).toBeVisible({ timeout: 15_000 })
      await expect(longItem.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
      await longItem.getByTestId('code-agent-transcript-process-item-toggle').click()
      await expect(longItem).toContainText('long-terminal-ready')
      await expect(longTurn.locator('.code-agent-transcript-placeholder')).toHaveCount(0)
      await expect(longItem.locator('.code-agent-transcript-terminal > header > span')).toHaveCount(0)
      expect((await longItem.locator('.code-acp-embedded-terminal-host').boundingBox())?.height || 0).toBeLessThan(120)
    })
    await test.step('47 stop the running ACP terminal from its detail card', async () => {
      const longTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'long terminal' }).last()
      const longItem = longTurn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Run long command' })
      await expect(longItem).toBeVisible()
      await expect(longItem).toContainText('long-terminal-ready')
      await longItem.getByTestId('code-acp-terminal-stop').click()
    })
    await test.step('48 preserve terminal output and report the stopped result', async () => {
      await expect(page.getByText('Long command stopped.', { exact: true })).toBeVisible({ timeout: 15_000 })
      const longTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'long terminal' }).last()
      const processSummary = longTurn.getByTestId('code-agent-transcript-process-summary')
      await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
      const actionGroup = longTurn.getByTestId('code-agent-transcript-process-group')
      await expect(actionGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
      const longItem = longTurn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Run long command' })
      await expect(longItem.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'true')
      await expect(longTurn).toContainText('long-terminal-ready')
      await expect(longItem.getByTestId('code-acp-embedded-terminal')).toHaveCount(0)
      await expect(longItem.getByTestId('code-acp-terminal-output')).toContainText('long-terminal-ready')
    })
    await test.step('49 restart from Chat into Terminal with the same provider session', async () => {
      const stateResponse = await page.request.get('/farming/api/control/agents')
      const state = await stateResponse.json() as { agents?: Array<{ id?: string }> }
      expect(state.agents?.some(agent => agent.id === agentId)).toBeTruthy()
      const switchResponsePromise = page.waitForResponse((response) => {
        if (response.request().method() !== 'PATCH'
          || !response.url().includes(`/api/agents/${agentId}`)) {
          return false
        }
        try {
          const payload = response.request().postDataJSON() as { agentRuntimeMode?: string }
          return payload.agentRuntimeMode === 'terminal'
        } catch {
          return false
        }
      })
      if (compactLayout) {
        const menu = await openAgentRuntimeMenu()
        await menu.getByRole('menuitem', { name: /Switch to Terminal|切换到终端/ }).click()
      } else {
        await expect(modeToggle).toBeVisible()
        await modeToggle.getByRole('button', { name: 'Terminal' }).click()
      }
      await expect(page.getByTestId('code-permission-switching')).toBeVisible()
      const switchResponse = await switchResponsePromise
      const switchPayload = await switchResponse.json() as { error?: string, agentRuntimeMode?: string, restartedAgentId?: string }
      expect(switchResponse.ok(), switchPayload.error || 'Runtime switch request failed').toBeTruthy()
      expect(switchPayload.agentRuntimeMode).toBe('terminal')
      expect(switchPayload.restartedAgentId).toBeTruthy()
      agentId = switchPayload.restartedAgentId || agentId
      await expect(page.getByTestId('code-agent-terminal-view')).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('code-composer-input')).toHaveCount(0)
      await expect(page.getByTestId('code-composer-restore')).toBeVisible()
      await expect(page.getByTestId('code-acp-composer')).toHaveCount(0)
      if (compactLayout) {
        const backdrop = page.getByTestId('code-mobile-sidebar-backdrop')
        await expect(backdrop).toBeVisible()
        const backdropBox = await backdrop.boundingBox()
        expect(backdropBox).not.toBeNull()
        await page.touchscreen.tap(backdropBox!.x + backdropBox!.width - 10, backdropBox!.y + 400)
        await expect(backdrop).toHaveCount(0)
      }
    })
    await test.step('50 restart back to ACP Chat and preserve structured history', async () => {
      const currentModeToggle = page.getByTestId('code-terminal-mode-toggle')
      if (compactLayout) {
        const menu = await openAgentRuntimeMenu()
        await menu.getByRole('menuitem', { name: /Switch to Chat|切换到对话/ }).click()
      } else {
        await expect(currentModeToggle).toBeVisible()
        await currentModeToggle.getByRole('button', { name: 'Chat' }).click()
      }
      await expect(page.getByTestId('code-agent-chat-view')).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('code-acp-composer')).toBeVisible()
      await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
      await expect(page.getByText('Subagent inspection complete.', { exact: true })).toBeVisible()
    })
    }
  }

  test('renders live and completed ACP transcript history', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    test.setTimeout(150_000)
    await exerciseHumanCaseSection(page, workspaceRoot, 'transcript')
  })

  test('opens native ACP image attachments above the mobile composer', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    await exerciseHumanCaseSection(page, workspaceRoot, 'image-preview')
  })

  test('keeps subagent and failed-tool history safely folded', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    test.setTimeout(150_000)
    await exerciseHumanCaseSection(page, workspaceRoot, 'subagent')
  })

  test('keeps ACP permission and live-progress interactions safe', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    test.setTimeout(150_000)
    await exerciseHumanCaseSection(page, workspaceRoot, 'security')
  })

  test('handles ACP elicitation and authentication without losing history', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    test.setTimeout(150_000)
    await exerciseHumanCaseSection(page, workspaceRoot, 'human-input')
  })

  test('preserves structured ACP history through terminal runtime switching', { tag: '@iphone-human' }, async ({ page, workspaceRoot }) => {
    test.setTimeout(150_000)
    await exerciseHumanCaseSection(page, workspaceRoot, 'runtime')
  })

  test('opens ACP File Changes from history and falls back to the last committed Git diff', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-historical-review')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, 'README.md'), '# ACP review fixture\n')
    fs.writeFileSync(path.join(workspace, 'display-fixture.txt'), 'before\n')
    execFileSync('git', ['init'], { cwd: workspace, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: workspace })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.com'], { cwd: workspace })
    execFileSync('git', ['add', '.'], { cwd: workspace, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'seed ACP review fixture'], { cwd: workspace, stdio: 'ignore' })

    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()
    await sendAcpMessage(page, 'rich timeline')
    await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })

    const pane = page.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${agentId}"]`)
    const turn = pane.locator('.code-agent-transcript-turn').filter({ hasText: 'rich timeline' }).last()
    const summary = turn.getByTestId('code-agent-transcript-result-summary')
    await expect(summary).toHaveText('1 file changed+1-1')
    await expect(summary).not.toHaveAttribute('aria-expanded')
    await page.locator('body').evaluate(element => { element.dataset.appearance = 'dark' })
    await expect(summary).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await turn.getByRole('button', { name: /^Review:/ }).click()
    const review = page.getByRole('dialog', { name: 'Review' }).getByTestId('code-agent-transcript-result-details')
    await expect(review).toBeVisible()
    await expect(review.locator('.code-agent-transcript-result-loading')).toHaveCount(0)
    await expect(review.locator('.code-agent-transcript-result-error')).toHaveCount(0)
    await expect(review.locator('.code-agent-transcript-result-diff')).toContainText('+after')
    await page.getByRole('dialog', { name: 'Review' }).getByRole('button', { name: 'Close' }).click()

    fs.writeFileSync(path.join(workspace, 'display-fixture.txt'), 'after\n')
    await page.reload()
    await page.locator('body').evaluate(element => { element.dataset.appearance = 'paper' })
    await agentRow(page, agentId).click()
    const dirtyTurn = page.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${agentId}"]`)
      .locator('.code-agent-transcript-turn')
      .filter({ hasText: 'rich timeline' })
      .last()
    const dirtyReviewButton = dirtyTurn.getByRole('button', { name: /^Review:/ })
    const dirtyGitDiffButton = dirtyTurn.getByRole('button', { name: 'Git diff', exact: true })
    await expect(dirtyGitDiffButton).toBeVisible()
    const resultHeaderStyle = await dirtyTurn.locator('.code-agent-transcript-result-header').evaluate(element => {
      const probe = document.createElement('span')
      probe.style.background = 'var(--code-bg-inset)'
      document.body.append(probe)
      const insetBackground = getComputedStyle(probe).backgroundColor
      probe.remove()
      const style = getComputedStyle(element)
      return {
        backgroundColor: style.backgroundColor,
        borderWidth: style.borderWidth,
        insetBackground,
      }
    })
    expect(resultHeaderStyle.backgroundColor).toBe(resultHeaderStyle.insetBackground)
    expect(resultHeaderStyle.borderWidth).toBe('0px')
    const [dirtyReviewStyle, dirtyGitDiffStyle] = await Promise.all([
      dirtyReviewButton.evaluate(element => {
        const style = getComputedStyle(element)
        const probe = document.createElement('span')
        probe.style.background = 'var(--code-bg-muted)'
        document.body.append(probe)
        const mutedBackground = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          backgroundColor: style.backgroundColor,
          borderWidth: style.borderWidth,
          borderRadius: style.borderRadius,
          color: style.color,
          padding: style.padding,
          mutedBackground,
        }
      }),
      dirtyGitDiffButton.evaluate(element => {
        const style = getComputedStyle(element)
        const probe = document.createElement('span')
        probe.style.background = 'var(--code-bg-muted)'
        document.body.append(probe)
        const mutedBackground = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          backgroundColor: style.backgroundColor,
          borderWidth: style.borderWidth,
          borderRadius: style.borderRadius,
          color: style.color,
          padding: style.padding,
          mutedBackground,
        }
      }),
    ])
    expect(dirtyGitDiffStyle).toEqual(dirtyReviewStyle)
    expect(dirtyReviewStyle.backgroundColor).toBe(dirtyReviewStyle.mutedBackground)
    expect(dirtyReviewStyle.borderWidth).toBe('0px')

    execFileSync('git', ['add', 'display-fixture.txt'], { cwd: workspace, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'commit ACP file change'], { cwd: workspace, stdio: 'ignore' })
    const lastCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' }).trim()
    const lastCommitParent = execFileSync('git', ['rev-parse', 'HEAD~1'], { cwd: workspace, encoding: 'utf8' }).trim()

    await sendAcpMessage(page, 'usage warning')
    await expect(page.getByText('Usage warning published.', { exact: true })).toBeVisible({ timeout: 15_000 })
    const committedTurn = page.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${agentId}"]`)
      .locator('.code-agent-transcript-turn')
      .filter({ hasText: 'rich timeline' })
      .last()
    const lastCommitButton = committedTurn.getByRole('button', { name: 'Git diff last commit', exact: true })
    await expect(lastCommitButton).toBeVisible()
    const popupPromise = page.waitForEvent('popup')
    await lastCommitButton.click()
    const reviewPage = await popupPromise
    await expect.poll(() => {
      const reviewUrl = reviewPage.url()
      return reviewUrl ? new URL(reviewUrl).searchParams.get('base') : null
    }).toBe(lastCommitParent)
    expect(new URL(reviewPage.url()).searchParams.get('head')).toBe(lastCommit)
    await reviewPage.close()
  })

  test('accepts human input in an ACP client terminal without switching to Terminal mode', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-interactive-terminal')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'interactive terminal')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'interactive terminal' }).last()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    await processSummary.click()
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const tool = turn.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Ask in terminal' })
    await expect(tool).toBeVisible({ timeout: 15_000 })
    await expect(tool.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
    await tool.getByTestId('code-agent-transcript-process-item-toggle').click()
    await expect(tool).toContainText('name>')
    const terminal = tool.getByTestId('code-acp-embedded-terminal')
    await expect(terminal).toBeVisible()
    expect((await terminal.locator('.code-acp-embedded-terminal-host').boundingBox())?.height || 0).toBeLessThan(120)
    await terminal.locator('.code-acp-embedded-terminal-host').click()
    await page.keyboard.type('Farming', { delay: 30 })
    await page.keyboard.press('Enter')
    const answer = page.locator('.code-agent-transcript-answer').filter({ hasText: 'Interactive terminal completed:' })
    await expect(answer).toContainText('hello Farming', { timeout: 15_000 })
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    await expect(page.getByTestId('code-agent-terminal-view')).toHaveCount(0)
  })

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    test(`keeps streaming thought folded until its segment and detail are explicitly opened in ${appearance}`, async ({ page, workspaceRoot }) => {
      test.setTimeout(60_000)
      const workspace = path.join(workspaceRoot, `acp-streaming-thought-${appearance}`)
      fs.mkdirSync(workspace, { recursive: true })
      const agentId = await createAcpAgent(page, workspace)
      await openFarming(page)
      await page.evaluate(value => { document.body.dataset.appearance = value }, appearance)
      await agentRow(page, agentId).click()

      await sendAcpMessage(page, 'streaming thought')
      const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'streaming thought' }).last()
      const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
      await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
      await expect(turn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
      await expect(turn.getByText('Comparing the likely causes', { exact: false })).toHaveCount(0)
      await processSummary.click()
      await expect(turn.getByTestId('code-agent-transcript-process-group')).toHaveCount(0)
      const thought = turn.locator('[data-testid="code-agent-transcript-process-item"][data-type="thought"]')
      const thoughtToggle = thought.getByTestId('code-agent-transcript-process-item-toggle')
      const thoughtChevron = thoughtToggle.locator('.code-agent-transcript-process-item-chevron')
      await expect(thoughtToggle).toContainText('Comparing the likely causes')
      await expect(thoughtToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(thoughtChevron).toHaveCSS('opacity', '0')
      await thoughtToggle.hover()
      await expect(thoughtChevron).toHaveCSS('opacity', '0.9')
      await page.screenshot({ path: test.info().outputPath(`thought-hover-${appearance}.png`) })
      await page.mouse.move(0, 0)
      await thoughtToggle.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      await expect(thoughtToggle).toBeFocused()
      await expect(thoughtChevron).toHaveCSS('opacity', '0.9')
      await page.screenshot({ path: test.info().outputPath(`thought-focus-${appearance}.png`) })
      await thoughtToggle.click()
      const thoughtDetail = thought.locator('.code-agent-transcript-process-detail')
      await expect(thoughtDetail.locator('strong')).toHaveText('Detailing filter support in analyzers')
      await expect(thoughtDetail).not.toContainText('**Detailing filter support in analyzers**')
      await expect(thought.locator('.code-agent-transcript-process-detail')).toContainText(
        'Checking the strongest one.',
        { timeout: 10_000 },
      )
      await expect(thought.locator('.code-agent-transcript-process-detail')).not.toContainText('Comparing the likely causes')
      await expect(page.getByText('Streaming thought complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
      if (await processSummary.getAttribute('aria-expanded') === 'true') await processSummary.click()
      await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
      await processSummary.click()
      await expect(thought.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'true')
    })
  }

  test('shows one compact live command and folds completed process evidence', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-compact-live-process')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'live progress')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'live progress' }).last()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute(
      'title',
      /run-long-command\.js --verify-mobile-composer-focus/,
      { timeout: 10_000 },
    )
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    const compactList = turn.getByTestId('code-agent-transcript-process-compact-list')
    const compactGroup = compactList.getByTestId('code-agent-transcript-process-group')
    await expect(compactGroup).toHaveCount(1)
    await expect(compactGroup.getByTestId('code-agent-transcript-process-group-toggle')).toContainText('Ran a command')
    await expect(compactGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'false')
    await compactGroup.getByTestId('code-agent-transcript-process-group-toggle').click()
    await expect(compactGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(compactGroup).toContainText('PORT=4187 FARMING_PLAYWRIGHT_PORT=4187')
    const commandToggle = compactGroup.getByTestId('code-agent-transcript-process-item-toggle').last()
    await commandToggle.click()
    const groupToggle = compactGroup.getByTestId('code-agent-transcript-process-group-toggle')
    await groupToggle.click()
    await expect(groupToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(commandToggle).toHaveCount(0)
    await groupToggle.click()
    await expect(commandToggle).toHaveAttribute('aria-expanded', 'true')

    await expect(page.getByText('Live progress complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    await expect(turn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
    await expect(turn.getByTestId('code-agent-transcript-process-group')).toHaveCount(0)

    await processSummary.click()
    await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
    await expect(turn.getByTestId('code-agent-transcript-process-group')).toBeVisible()
  })

  test('preserves a manually opened process group while consecutive tools stream into it', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-grouped-streaming-tools')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'grouped streaming tools')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'grouped streaming tools' }).last()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    await processSummary.click()
    const group = turn.getByTestId('code-agent-transcript-process-group')
    await expect(group).toHaveAttribute('data-count', '1', { timeout: 10_000 })
    await group.getByTestId('code-agent-transcript-process-group-toggle').click()
    await expect(group.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(group).toHaveAttribute('data-count', '2', { timeout: 10_000 })
    await expect(group.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByText('Grouped streaming tools complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
  })

  test('keeps a manually closed terminal detail closed when the running command fails', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-failing-terminal')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    let delayedTerminalOutcomeResponses = 0
    await page.route('**/acp-tool-details/failing-terminal-tool', async route => {
      const response = await route.fetch()
      const body = await response.json() as {
        terminals?: Array<{ terminal?: { exitStatus?: unknown, released?: boolean } }>
      }
      const hasTerminalOutcome = body.terminals?.some(terminal => (
        Boolean(terminal.terminal?.exitStatus) || terminal.terminal?.released
      ))
      if (hasTerminalOutcome && delayedTerminalOutcomeResponses < 3) {
        delayedTerminalOutcomeResponses += 1
        body.terminals = body.terminals?.map(terminal => ({
          ...terminal,
          terminal: terminal.terminal ? {
            ...terminal.terminal,
            exitStatus: null,
            released: false,
          } : terminal.terminal,
        }))
      }
      await route.fulfill({ response, json: body })
    })

    await sendAcpMessage(page, 'failing terminal')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'failing terminal' }).last()
    const liveProcessSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(liveProcessSummary).toHaveAttribute('aria-expanded', 'false')
    await liveProcessSummary.click()
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const runningItem = turn.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Run failing command' })
    const toggle = runningItem.getByTestId('code-agent-transcript-process-item-toggle')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 })
    await toggle.click()
    await expect(runningItem).toContainText('failing-terminal-ready')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')

    await expect(page.getByText('Failing terminal finished.', { exact: true })).toBeVisible({ timeout: 15_000 })
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
    const failedGroup = turn.getByTestId('code-agent-transcript-process-group')
    await expect(failedGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
    const failedItem = turn.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Run failing command' })
    await expect(failedItem).toBeVisible()
    const failedToggle = failedItem.getByTestId('code-agent-transcript-process-item-toggle')
    await expect(failedToggle).toHaveAttribute('aria-expanded', 'false')
    await failedToggle.click()
    const syncError = failedItem.getByTestId('code-acp-terminal-sync-error')
    await expect(syncError).toContainText('Terminal status could not be synchronized.')
    await expect(failedItem.getByTestId('code-acp-terminal-stop')).toHaveCount(0)
    await expect(failedItem.getByTestId('code-acp-embedded-terminal')).toHaveCount(0)
    expect(delayedTerminalOutcomeResponses).toBe(3)
    await syncError.getByRole('button', { name: 'Retry' }).click()
    await expect(syncError).toHaveCount(0)
    await expect(failedItem.getByTestId('code-acp-terminal-output')).toContainText('failing-terminal-ready')
    await expect(failedItem.locator('.code-agent-transcript-terminal-meta')).toContainText('Exit 2')
    await expect(failedItem.getByText('Output', { exact: true })).toHaveCount(0)
  })

  test('shows terminal outcome recovery when no terminal snapshot could be loaded', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-unavailable-terminal-detail')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    let allowTerminalDetail = false
    await page.route('**/acp-tool-details/failing-terminal-tool', async route => {
      if (!allowTerminalDetail) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'terminal detail temporarily unavailable' }),
        })
        return
      }
      await route.continue()
    })

    await sendAcpMessage(page, 'failing terminal')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'failing terminal' }).last()
    const liveProcessSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(liveProcessSummary).toHaveAttribute('aria-expanded', 'false')
    await liveProcessSummary.click()
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const runningItem = turn.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Run failing command' })
    const toggle = runningItem.getByTestId('code-agent-transcript-process-item-toggle')
    await expect(toggle).toBeVisible({ timeout: 10_000 })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await expect(page.getByText('Failing terminal finished.', { exact: true })).toBeVisible({ timeout: 15_000 })
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
    const failedItem = turn.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Run failing command' })
    const syncError = failedItem.getByTestId('code-acp-terminal-sync-error')
    await expect(syncError).toContainText('Terminal status could not be synchronized.', { timeout: 10_000 })
    await expect(failedItem).not.toContainText('Input\n')
    await expect(failedItem.locator('.code-agent-transcript-terminal')).toHaveCount(0)
    await expect(failedItem.getByTestId('code-acp-terminal-stop')).toHaveCount(0)

    allowTerminalDetail = true
    await syncError.getByRole('button', { name: 'Retry' }).click()
    await expect(syncError).toHaveCount(0)
    await expect(failedItem.getByTestId('code-acp-terminal-output')).toContainText('failing-terminal-ready')
    await expect(failedItem.locator('.code-agent-transcript-terminal-meta')).toContainText('Exit 2')
  })

  test('keeps one compact action group across live commentary while retaining full evidence order', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-dense-multi-step-progress')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'dense multi-step progress')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'dense multi-step progress' }).last()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toContainText(/Process|Working for/, { timeout: 10_000 })
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    const collapsedProgress = turn.getByTestId('code-acp-progress-update')
    await expect(collapsedProgress).toHaveCount(2, { timeout: 10_000 })
    await expect(collapsedProgress.last()).toContainText('The second verification phase passed; final checks are running.')
    const compactGroups = turn.getByTestId('code-agent-transcript-process-group')
    await expect(compactGroups).toHaveCount(1)
    await expect(compactGroups.getByTestId('code-agent-transcript-process-group-toggle')).toContainText('Ran commands')
    expect(await turn.getByTestId('code-agent-transcript-process-compact-list').locator(
      ':scope > [data-testid="code-agent-transcript-process-group"], :scope > [data-testid="code-acp-progress-update"]',
    ).evaluateAll(elements => elements.map(element => element.getAttribute('data-testid')))).toEqual([
      'code-agent-transcript-process-group',
      'code-acp-progress-update',
      'code-acp-progress-update',
    ])
    expect(await compactGroups.getByTestId('code-agent-transcript-process-group-toggle').evaluateAll(
      toggles => toggles.map(toggle => toggle.getAttribute('aria-expanded')),
    )).toEqual(['false'])
    await processSummary.click()
    const groups = turn.getByTestId('code-agent-transcript-process-group')
    await expect(groups).toHaveCount(3)
    expect(await groups.getByTestId('code-agent-transcript-process-group-toggle').evaluateAll(
      toggles => toggles.map(toggle => toggle.getAttribute('aria-expanded')),
    )).toEqual(['false', 'false', 'false'])
    await expect(turn.getByTestId('code-agent-transcript-process-item')).toHaveCount(0)
    await expect(turn.getByTestId('code-acp-progress-update')).toHaveCount(2)
    const fullProgress = turn.getByTestId('code-acp-progress-update').last()
    expect((await fullProgress.boundingBox())?.height || 0).toBeGreaterThan(60)
    await expect(fullProgress).toContainText('The second verification phase passed; final checks are running.')
    await expect(fullProgress.getByRole('link', { name: 'Details' })).toBeVisible()
    const activeGroup = groups.nth(2)
    await activeGroup.getByTestId('code-agent-transcript-process-group-toggle').click()
    await expect(activeGroup.getByTestId('code-agent-transcript-process-group-toggle')).toHaveAttribute('aria-expanded', 'true')
    const activeAction = activeGroup.getByTestId('code-agent-transcript-process-item')
      .filter({ hasText: 'Run verification step 24' })
    const activeThought = activeGroup.locator(
      '[data-testid="code-agent-transcript-process-item"][data-type="thought"]',
    ).last()
    await expect(activeGroup.getByText('Reasoning', { exact: true })).toHaveCount(0)
    await expect(activeAction.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expect(activeThought.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
    const thoughtToggle = activeThought.getByTestId('code-agent-transcript-process-item-toggle')
    await thoughtToggle.click()
    const groupToggle = activeGroup.getByTestId('code-agent-transcript-process-group-toggle')
    await groupToggle.click()
    await expect(groupToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(activeThought).toHaveCount(0)

    await expect(page.getByText('Dense multi-step progress complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(groupToggle).toHaveAttribute('aria-expanded', 'false')
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, theme) => { body.dataset.appearance = theme }, appearance)
      await turn.screenshot({ path: test.info().outputPath(`collapsed-action-group-${appearance}.png`) })
    }
    await groupToggle.press('Enter')
    await expect(thoughtToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'true')
    await expect(turn.getByTestId('code-acp-progress-update')).toHaveCount(2)
    await expect(activeAction.getByTestId('code-agent-transcript-process-item-toggle')).toHaveAttribute('aria-expanded', 'false')
  })

  test('keeps a phase-marked rich answer visible after a trailing thought and renders encoded Mermaid source', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-phase-aware-mermaid')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'phase-aware mermaid')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'phase-aware mermaid' }).last()
    const answer = turn.locator('.code-agent-transcript-answer')
    await expect(answer).toContainText('Phase-aware rich answer.', { timeout: 15_000 })
    await expect(turn.getByTestId('code-agent-transcript-process-summary')).toHaveAttribute('aria-expanded', 'false')
    await expect(answer.locator('.code-markdown-mermaid')).toBeVisible({ timeout: 15_000 })
    await expect(answer.locator('.code-markdown-mermaid.error')).toHaveCount(0)
    await expect(turn).not.toHaveClass(/running/, { timeout: 15_000 })
    const diagram = answer.locator('.code-markdown-mermaid-canvas > svg')
    await expect(diagram).toBeVisible()
    const diagramId = await diagram.getAttribute('id')
    await page.waitForTimeout(2_500)
    await expect(diagram).toHaveAttribute('id', diagramId || '')

    const turnId = await turn.getAttribute('data-turn-id')
    expect(turnId).toBeTruthy()
    await page.evaluate((fault) => {
      window.__farmingLocalRenderFaults = [fault]
    }, `transcript-mermaid:${turnId}`)
    await turn.getByTestId('code-agent-transcript-process-summary').click()
    const mermaidError = turn.getByTestId('code-agent-transcript-mermaid-render-error')
    await expect(mermaidError).toBeVisible()
    await expect(answer).toContainText('Phase-aware rich answer.')
    await expect(page.getByTestId('app-error-fallback')).toHaveCount(0)

    await page.evaluate(() => {
      window.__farmingLocalRenderFaults = []
    })
    await mermaidError.getByRole('button', { name: 'Retry' }).click()
    await expect(answer.locator('.code-markdown-mermaid-canvas > svg')).toBeVisible({ timeout: 15_000 })
  })

  test('opens and stops a live ACP subagent without leaving the parent chat', async ({ page, workspaceRoot }, testInfo) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const workspace = path.join(workspaceRoot, 'acp-long-subagent')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    await openFarming(page)
    await agentRow(page, agentId).click()

    const themes = ['light', 'dark', 'paper'] as const
    const sendColors = new Map<string, string>()
    await page.getByTestId('code-acp-composer-input').fill('long subagent')
    const send = page.getByTestId('code-acp-composer-send')
    await expect(send).toBeEnabled()
    for (const theme of themes) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      sendColors.set(theme, await send.evaluate(el => getComputedStyle(el).backgroundColor))
    }
    await send.click()
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'long subagent' }).last()
    const processSummary = turn.getByTestId('code-agent-transcript-process-summary')
    await expect(processSummary).toHaveAttribute('aria-expanded', 'false')
    await processSummary.click()
    await expect(turn.getByTestId('code-agent-transcript-collaboration-event')).toHaveCount(0)
    await turn.getByTestId('code-agent-transcript-process-group-toggle').click()
    const item = turn.getByTestId('code-agent-transcript-process-item').filter({ hasText: 'Investigate with subagent' })
    await expect(item).toBeVisible({ timeout: 15_000 })
    await item.getByTestId('code-agent-transcript-process-item-toggle').click()
    const preview = item.getByTestId('code-agent-transcript-subagent')
    await expect(preview).toContainText('Inspect the long-running task', { timeout: 15_000 })
    await expect(preview).toContainText('进行中')
    const inlineStop = preview.getByRole('button', { name: '终止子 Agent' })
    await expect(inlineStop).toHaveAttribute('title', '终止子 Agent')
    await expect(inlineStop.locator('svg circle')).toHaveCount(1)
    await expect(inlineStop.locator('svg rect')).toHaveCount(1)
    await preview.getByTestId('code-acp-subagent-fullscreen').click()
    const panel = page.getByTestId('code-related-session-panel')
    const close = panel.getByRole('button', { name: '收起关联会话' })
    await expect(panel).toContainText('Checking the first candidate')
    await close.click()
    await expect(preview.getByTestId('code-acp-subagent-fullscreen')).toBeFocused()
    await page.getByTestId('code-native-related-row').click()
    await expect(panel).toContainText('Checking the first candidate')
    const stop = panel.getByRole('button', { name: '终止子 Agent' })
    await expect(stop).toHaveAttribute('title', '终止子 Agent')
    await expect(stop.locator('svg circle')).toHaveCount(1)
    await expect(stop.locator('svg rect')).toHaveCount(1)
    await expect(close.locator('svg circle, svg rect')).toHaveCount(0)
    for (const appearance of themes) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await page.evaluate(() => document.fonts.ready)
      const color = await close.evaluate(element => getComputedStyle(element).color)
      await expect(stop).toHaveCSS('color', color)
      await expect(page.locator('.code-composer-send.interrupt')).toHaveCSS('background-color', sendColors.get(appearance)!)
      const png = await page.screenshot({ path: testInfo.outputPath(`subagent-stop-${appearance}.png`), animations: 'disabled' })
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1440, 900])
    }
    await page.route(/\/acp-subagents\/[^/]+\/cancel\?/, route => route.fulfill({ status: 500, json: {} }), { times: 1 })
    await stop.click()
    await expect(panel.getByRole('alert')).toHaveText('无法终止子 Agent')
    await stop.click()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await close.click()
    await expect(page.getByText('Subagent stopped.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    await expect(page.getByTestId('code-agent-terminal-view')).toHaveCount(0)
  })

  test('answers an ACP elicitation from a child session in the parent conversation', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-subagent-elicitation')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'subagent elicitation')
    const elicitation = page.getByTestId('code-acp-elicitation')
    await expect(elicitation).toBeVisible({ timeout: 15_000 })
    await expect(elicitation).toContainText('Subagent')
    await expect(elicitation).toContainText('Confirm the subagent scope')
    await elicitation.getByRole('checkbox', { name: 'Confirmed for subagent' }).check()
    await elicitation.getByRole('button', { name: 'Submit' }).click()
    await expect(page.getByText('Subagent input complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(elicitation).toHaveCount(0)
  })

  test('completes terminal authentication inside ACP Chat and reconnects the same session', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-terminal-authentication')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'rich timeline')
    await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
    await sendAcpMessage(page, 'authentication error')
    const authentication = page.getByTestId('code-acp-authentication')
    await expect(authentication).toBeVisible({ timeout: 15_000 })
    const terminalMethod = authentication.locator('.code-acp-authentication-method').filter({ hasText: 'Sign in from terminal' })
    await expect(terminalMethod).toContainText('Exercises client terminal authentication.')
    await terminalMethod.getByRole('button', { name: 'Authenticate' }).click()

    const terminal = authentication.getByTestId('code-acp-auth-terminal')
    await expect(terminal).toBeVisible()
    await expect(terminal.getByTestId('code-acp-auth-terminal-output')).toContainText('fake-login>', { timeout: 15_000 })
    const input = terminal.getByRole('textbox', { name: 'Terminal sign-in input' })
    await input.fill('approved')
    await input.press('Enter')

    await expect(authentication).toHaveCount(0, { timeout: 20_000 })
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    await expect(page.getByTestId('code-agent-terminal-view')).toHaveCount(0)
    await expect(page.getByText('Rich ACP timeline complete.', { exact: true })).toBeVisible({ timeout: 20_000 })
  })

  test('deduplicates a repeated provider error without hiding a distinct partial answer', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-duplicate-provider-error')
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'duplicate provider error')
    const errorText = 'stream disconnected before completion: request to http://example.invalid/v1/responses failed'
    const errorTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'duplicate provider error' })
    await expect(errorTurn.getByTestId('code-agent-transcript-error')).toContainText('Connection problem', { timeout: 10_000 })
    await expect(errorTurn.getByTestId('code-agent-transcript-error')).toContainText(errorText)
    expect((await errorTurn.innerText()).split(errorText).length - 1).toBe(1)
    await expect(errorTurn.getByTestId('code-agent-transcript-copy-answer')).toHaveCount(0)

    const partialWorkspace = path.join(workspaceRoot, 'acp-partial-provider-error')
    fs.mkdirSync(partialWorkspace, { recursive: true })
    const partialAgentId = await createAcpAgent(page, partialWorkspace)
    await agentRow(page, partialAgentId).click()
    await sendAcpMessage(page, 'partial provider error')
    const partialTurn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'partial provider error' })
    await expect(partialTurn.locator('.code-agent-transcript-answer')).toContainText(
      'Partial result before the connection failed.',
      { timeout: 10_000 },
    )
    await expect(partialTurn.getByTestId('code-agent-transcript-error')).toContainText('Connection problem')
    await expect(partialTurn.getByTestId('code-agent-transcript-copy-answer')).toHaveCount(1)
  })

  test('reviews ACP file changes without patch decision controls', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-patch-decisions')
    fs.mkdirSync(workspace, { recursive: true })
    fs.writeFileSync(path.join(workspace, 'decision-keep.txt'), 'before keep\n')
    fs.writeFileSync(path.join(workspace, 'decision-revert.txt'), 'before revert\n')
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'applied edit')
    await expect(page.getByText('Applied edit complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(fs.readFileSync(path.join(workspace, 'decision-keep.txt'), 'utf8')).toBe('after decision-keep.txt\n')
    expect(fs.readFileSync(path.join(workspace, 'decision-revert.txt'), 'utf8')).toBe('after decision-revert.txt\n')

    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'applied edit' }).last()
    const reviewTrigger = turn.getByRole('button', { name: /^Review:/ })
    await reviewTrigger.click()
    const reviewDialog = page.getByRole('dialog', { name: 'Review' })
    const review = reviewDialog.getByTestId('code-agent-transcript-result-details')
    await expect(review).toBeVisible()
    const closeReview = reviewDialog.getByRole('button', { name: 'Close' })
    await expect(closeReview).toBeFocused()
    await expect(page.locator('#root')).toHaveAttribute('inert', '')
    await page.keyboard.press('Tab')
    await expect(closeReview).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(closeReview).toBeFocused()
    const keepFile = review.locator('.code-agent-transcript-change-review-file').filter({ hasText: 'decision-keep.txt' })
    const revertFile = review.locator('.code-agent-transcript-change-review-file').filter({ hasText: 'decision-revert.txt' })
    await expect(keepFile.getByRole('button', { name: 'Keep' })).toHaveCount(0)
    await expect(keepFile.getByRole('button', { name: 'Revert' })).toHaveCount(0)
    await expect(revertFile.getByRole('button', { name: 'Keep' })).toHaveCount(0)
    await expect(revertFile.getByRole('button', { name: 'Revert' })).toHaveCount(0)
    expect(fs.readFileSync(path.join(workspace, 'decision-keep.txt'), 'utf8')).toBe('after decision-keep.txt\n')
    expect(fs.readFileSync(path.join(workspace, 'decision-revert.txt'), 'utf8')).toBe('after decision-revert.txt\n')
    await page.keyboard.press('Escape')
    await expect(reviewDialog).toHaveCount(0)
    await expect(reviewTrigger).toBeFocused()
    await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
    await expect(turn).toBeVisible()
  })

  test('uses ACP diffs in a non-Git workspace without an intermediate file list', async ({ page, workspaceRoot }) => {
    test.setTimeout(60_000)
    const workspace = path.join(workspaceRoot, 'acp-patch-many-files')
    fs.mkdirSync(workspace, { recursive: true })
    for (let index = 1; index <= 6; index += 1) {
      const target = path.join(workspace, 'src/features/very-long-feature-name', `decision-many-${index}.txt`)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, `before ${index}\n`)
    }
    const agentId = await createAcpAgent(page, workspace)
    await openFarming(page)
    await agentRow(page, agentId).click()

    await sendAcpMessage(page, 'deep path many applied edit')
    const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'deep path many applied edit' }).last()
    await expect(turn.getByText('Applied edit complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
    await turn.getByRole('button', { name: /^Review:/ }).click()
    const review = page.getByRole('dialog', { name: 'Review' }).getByTestId('code-agent-transcript-result-details')
    await expect(review.locator('.code-agent-transcript-change-review-file')).toHaveCount(6)
    const reviewViewport = await review.evaluate(element => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    }))
    expect(reviewViewport.scrollHeight).toBeGreaterThan(reviewViewport.clientHeight)
    await expect(review.getByText('src/features/very-long-feature-name/decision-many-5.txt', { exact: true })).toBeVisible()
    await expect(review.locator('.code-agent-transcript-result-error')).toHaveCount(0)
    await expect(review.locator('.code-agent-transcript-result-diff').first()).toContainText(
      '+after src/features/very-long-feature-name/decision-many-1.txt',
    )
  })
})

test('subagent creation stays fresh while child selection preserves independent drafts', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 1000 })
  const workspace = path.join(workspaceRoot, 'subagent')
  fs.mkdirSync(workspace, { recursive: true })
  const parentId = await createCodexAcpAgent(page, workspace)
  await openFarming(page)
  await agentRow(page, parentId).click()
  await sendAcpMessage(page, 'image attachment subagent parent context')
  await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
  const parentInput = page.locator('.code-composer-shell').getByTestId('code-acp-composer-input')
  const selectedText = await selectAssistantText(page)
  await page.getByTestId('code-agent-transcript-selection-actions').getByRole('button', { name: 'Quote in chat' }).click()
  await expect(page.locator('.code-composer-shell').getByTestId('code-composer-quote')).toContainText(selectedText.split('\n')[0])
  await expect(parentInput).toHaveText('')
  await page.locator('.code-composer-shell').getByTestId('code-composer-quote').getByRole('button', { name: 'Remove Quoted text' }).click()
  await parentInput.fill('')
  await parentInput.fill('/si')
  await expect(page.getByTestId('code-acp-command-side')).toBeVisible()
  await page.getByTestId('code-acp-command-side').click()
  await expect(parentInput).toHaveText('/side ')
  const opened = page.waitForResponse(response => response.url().endsWith(`/agents/${parentId}/subagent`))
  await page.getByTestId('code-acp-composer-send').click()
  let child = await (await opened).json()
  expect(child.error).toBeFalsy()
  expect(child.agentId).not.toBe(parentId)
  const pane = page.getByTestId('code-subagent-panel')
  await expect(pane).toBeVisible()
  const parentPane = page.locator('.code-terminal-grid')
  const [parentBox, subagentBox] = await Promise.all([parentPane.boundingBox(), pane.boundingBox()])
  expect(parentBox).not.toBeNull()
  expect(subagentBox).not.toBeNull()
  expect(Math.abs((parentBox?.width || 0) - (subagentBox?.width || 0))).toBeLessThanOrEqual(2)
  await expect(parentInput).toHaveText('')
  await expect(page.locator('.code-agent-transcript-user', { hasText: '/side' })).toHaveCount(0)
  await parentInput.fill('retained parent draft')
  const childInput = pane.getByTestId('code-acp-composer-input')
  await expect(childInput).toBeVisible()
  await selectAssistantText(page)
  const quoteInSubagent = page.waitForResponse(response => response.url().endsWith(`/agents/${parentId}/subagent`))
  await page.getByTestId('code-agent-transcript-selection-actions').getByRole('button', { name: 'Ask in subagent' }).click()
  const quotedChild = await (await quoteInSubagent).json()
  expect(quotedChild.agentId).not.toBe(child.agentId)
  child = quotedChild
  await expect(pane.getByTestId('code-composer-quote')).toContainText(selectedText.split('\n')[0])
  await expect(childInput).toHaveText('')
  await childInput.fill('retained child draft')
  await expect(page.locator('.code-composer-shell').getByTestId('code-acp-composer-input')).toHaveText('retained parent draft')
  await pane.getByRole('button', { name: 'Collapse related session' }).click()
  await expect(pane).toHaveCount(0)
  await selectAssistantText(page)
  const reopened = page.waitForResponse(response => response.url().endsWith(`/agents/${parentId}/subagent`))
  await page.getByTestId('code-agent-transcript-selection-actions').getByRole('button', { name: 'Ask in subagent' }).click()
  const newChild = await (await reopened).json()
  expect(newChild.agentId).not.toBe(child.agentId)
  await expect(childInput).toHaveText('')
  await agentRow(page, child.agentId).click()
  await expect(childInput).toHaveText('retained child draft')
  await childInput.fill('image attachment subagent independent reply')
  await pane.getByTestId('code-acp-composer-send').click()
  await expect(childInput).toHaveText('')
  await expect(pane).toContainText('image attachment subagent independent reply')
  await expect(page.locator('.code-composer-shell').getByTestId('code-acp-composer-input')).toHaveText('retained parent draft')
  await pane.getByRole('button', { name: 'Collapse related session' }).click()
  await page.setViewportSize({ width: 720, height: 900 })
  await page.getByTestId('code-mobile-menu').click()
  await agentRow(page, child.agentId).click()
  await expect(pane).toBeVisible()
  await page.getByRole('button', { name: 'Parent', exact: true }).click()
  await expect(page.locator('.code-composer-shell').getByTestId('code-acp-composer-input')).toBeVisible()
  await page.getByRole('navigation', { name: 'Related sessions' }).getByRole('button', { name: 'Subagent', exact: true }).click()
  await expect(childInput).toBeVisible()
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect(pane).toContainText('Received 0 image.')
  await expect(agentRow(page, child.agentId)).toHaveClass(/related-child/)
  await expect(agentRow(page, child.agentId)).toHaveClass(/active/)
  await expect(agentRow(page, parentId)).not.toHaveClass(/active/)
  const resizer = page.getByRole('separator', { name: 'Resize related session' })
  await resizer.focus()
  const originalWidth = Number(await resizer.getAttribute('aria-valuenow'))
  await page.keyboard.press('ArrowRight')
  expect(Number(await resizer.getAttribute('aria-valuenow'))).toBeGreaterThan(originalWidth)
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    await page.screenshot({ path: testInfo.outputPath(`subagent-${appearance}.png`), animations: 'disabled' })
  }
  const stopped = await page.request.delete(`/farming/api/control/agents/${parentId}`)
  expect(stopped.ok()).toBeTruthy()
  await expect.poll(async () => {
    const response = await page.request.get(`/farming/api/agents/${child.agentId}/acp-session`)
    return response.ok() ? (await response.json()).session?.state : ''
  }).toBe('closed')
  const orphanSend = await page.request.post(`/farming/api/control/agents/${child.agentId}/messages`, {
    data: { message: 'Must not run after parent removal', requestId: 'subagent-parent-removed-test' },
  })
  expect(orphanSend.status()).toBe(409)
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`subagent row actions target the child and archive closes it in ${appearance}`, async ({ page, workspaceRoot }, testInfo) => {
    await page.setViewportSize({ width: 1600, height: 1000 })
    const workspace = path.join(workspaceRoot, 'subagent-actions')
    fs.mkdirSync(workspace, { recursive: true })
    const parentId = await createCodexAcpAgent(page, workspace)
    await openFarming(page)
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
    await agentRow(page, parentId).click()
    await sendAcpMessage(page, 'image attachment subagent parent context')
    await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
    await agentRow(page, parentId).hover()
    await expect(agentRow(page, parentId).getByRole('button', { name: 'Subagent', exact: true })).toHaveCount(0)
    await agentRow(page, parentId).screenshot({ path: testInfo.outputPath(`parent-row-hover-${appearance}.png`) })
    const opened = page.waitForResponse(response => response.url().endsWith(`/agents/${parentId}/subagent`))
    await page.getByTestId('code-acp-composer-input').fill('/side')
    await page.getByTestId('code-acp-composer-send').click()
    const child = await (await opened).json()
    expect(child.error).toBeFalsy()
    const row = agentRow(page, child.agentId)
    const pane = page.getByTestId('code-subagent-panel')
    await expect(pane.getByTestId('code-acp-composer-input')).toBeVisible()
    const parentInput = page.locator('.code-composer-shell').getByTestId('code-acp-composer-input')
    await parentInput.fill('preserve parent draft')

    await expect(row.getByTestId('code-agent-row-pin')).toHaveCount(0)
    await agentRow(page, parentId).hover()
    await expect(agentRow(page, parentId).getByTestId('code-agent-row-pin')).toBeVisible()
    for (const value of [true, false]) {
      await row.hover()
      const updated = page.waitForResponse(response => response.url().endsWith(`/agents/${child.agentId}`)
        && response.request().method() === 'PATCH')
      await row.getByTestId('code-agent-row-follow-up').click()
      const response = await updated
      expect(response.request().postDataJSON()).toEqual({ followUp: value })
      expect(response.ok()).toBeTruthy()
      await expect(row.getByTestId('code-agent-row-follow-up')).toHaveAttribute('aria-pressed', String(value))
    }
    await row.hover()
    await page.screenshot({ path: testInfo.outputPath(`subagent-actions-${appearance}.png`), animations: 'disabled' })
    await page.route(`**/api/agents/${child.agentId}`, async route => {
      if (route.request().method() === 'PATCH' && route.request().postDataJSON().archived) {
        await route.fulfill({ status: 409, json: { error: 'Archive fixture rejection' } })
      } else await route.fallback()
    })
    await row.getByTestId('code-agent-row-archive').click()
    await expect(page.getByText('Archive fixture rejection', { exact: true })).toBeVisible()
    await expect(row).toBeVisible()
    await expect(pane.getByTestId('code-acp-composer-input')).toBeVisible()
    await page.unroute(`**/api/agents/${child.agentId}`)
    await row.hover()
    const archived = page.waitForResponse(response => response.url().endsWith(`/agents/${child.agentId}`)
      && response.request().method() === 'PATCH')
    await row.getByTestId('code-agent-row-archive').click()
    const archiveResponse = await archived
    const archiveResult = await archiveResponse.json()
    // A successful Archive must reach its terminal state, not merely hide a
    // locally archived child whose Provider operation is still blocked.
    expect(archiveResponse.ok()).toBeTruthy()
    expect(archiveResult.archived).toBe(true)
    expect(archiveResult.removed).toBe(true)
    await expect(row).toHaveCount(0)
    await expect(pane).toHaveCount(0)
    await expect(agentRow(page, parentId)).toHaveClass(/active/)
    await expect(parentInput).toHaveText('preserve parent draft')
    const childSession = await page.request.get(`/farming/api/agents/${child.agentId}/acp-session`)
    expect(childSession.status()).toBe(404)
    const inventory = await page.request.get('/farming/api/control/agents')
    expect(inventory.ok()).toBeTruthy()
    expect((await inventory.json()).agents.some((agent: { id: string }) => agent.id === child.agentId)).toBe(false)
    await parentInput.fill('image attachment parent still works')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.locator('.code-terminal-grid')).toContainText('image attachment parent still works')
    await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
    await page.screenshot({ path: testInfo.outputPath(`subagent-archived-${appearance}.png`), animations: 'disabled' })
  })
}
