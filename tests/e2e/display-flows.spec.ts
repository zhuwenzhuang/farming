import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import type { Locator, Page } from '@playwright/test'
import {
  openFileSearch,
  expect,
  expectTerminalCanvasToHaveInk,
  fileEditorPosition,
  getAgentIdFromRow,
  interceptWorkspaceRequests,
  openFarming,
  openNewAgentDialog,
  scrollTerminalToLine,
  startAgentFromOpenDialog,
  terminalRows,
  terminalViewport,
  test,
  writeTerminalFixture,
  writeTerminalRaw,
  writeTerminalRawAndSampleViewport,
} from './fixtures'
import {
  WORKSPACE_FILE_TREE_INDENT,
  WORKSPACE_FILE_TREE_ROOT_INDENT,
} from '../../src/lib/workspace-file-tree-row'

type MockAgentSession = {
  provider?: string
  providerName?: string
  capabilities?: string[]
  [key: string]: unknown
}

const packageVersion = (JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as { version: string }).version

function activeFileTabName(page: Page) {
  return page.getByTestId('code-file-editor').getByRole('tab', { selected: true }).locator('.code-file-editor-tab-name')
}

async function modifierClick(page: Page, agentId: string, x: number, y: number) {
  const target = page.locator(
    `[data-testid="code-terminal-pane"][data-agent-id="${agentId}"] .terminal-session-host`,
  )
  await expect(target).toHaveCount(1)
  await target.evaluate((element, { clientX, clientY }) => {
    const eventOptions = {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: 0,
      clientX,
      clientY,
      ctrlKey: true,
    }
    element.dispatchEvent(new MouseEvent('mouseup', eventOptions))
  }, { clientX: x, clientY: y })
}

async function createControlAgent(
  page: Page,
  command: string,
  workspace: string,
) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command, workspace },
  })
  expect(response.ok()).toBeTruthy()
  const data = await response.json() as { agentId?: string }
  expect(data.agentId).toBeTruthy()
  return data.agentId as string
}

async function terminalCheckpointOutput(page: Page, agentId: string) {
  return page.evaluate(id => (
    window.__farmingTerminalTest?.requestCheckpoint(id).then(checkpoint => checkpoint.output) ?? ''
  ), agentId)
}

async function openComposerSubmenu(
  page: Page,
  triggerTestId: string,
  submenuTestId: string,
) {
  const picker = page.getByTestId('code-composer-model-picker')
  const menu = page.getByTestId('code-model-menu')
  const trigger = page.getByTestId(triggerTestId)
  const submenu = page.getByTestId(submenuTestId)
  await expect(async () => {
    if (!(await menu.isVisible())) await picker.click()
    await expect(menu).toBeVisible({ timeout: 1_000 })
    const advancedToggle = page.getByTestId('code-model-matrix-advanced-toggle')
    if (!(await trigger.isVisible()) && await advancedToggle.isVisible()) {
      if ((await advancedToggle.getAttribute('aria-expanded')) !== 'true') await advancedToggle.click()
    }
    await expect(trigger).toBeVisible({ timeout: 1_000 })
    await expect(trigger).toBeEnabled({ timeout: 1_000 })
    await trigger.click({ timeout: 2_000 })
    await expect(submenu).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
}

async function expectCompactVersionLabel(productMark: Locator, mode: 'light' | 'dark') {
  const productMarkBadge = productMark.locator('.code-product-mark-badge')
  await expect(productMark).toHaveCSS('border-top-width', '0px')
  await expect(productMarkBadge).toHaveCSS('border-top-width', '0px')
  const metrics = await productMark.evaluate(element => {
    const main = Array.from(element.querySelectorAll<HTMLElement>('.code-product-mark-main'))
      .find(candidate => getComputedStyle(candidate).display !== 'none') ?? null
    const badge = element.querySelector('.code-product-mark-badge') as HTMLElement | null
    if (!main || !badge) {
      return null
    }
    const markStyle = getComputedStyle(element)
    const badgeStyle = getComputedStyle(badge)
    const mainRect = main.getBoundingClientRect()
    const badgeRect = badge.getBoundingClientRect()
    return {
      markBackground: markStyle.backgroundColor,
      badgeBackground: badgeStyle.backgroundColor,
      badgeBorderRadius: Number.parseFloat(badgeStyle.borderTopLeftRadius),
      badgeHeight: badgeRect.height,
      badgeDisplay: badgeStyle.display,
      mainRight: mainRect.x + mainRect.width,
      badgeX: badgeRect.x,
      verticalCenterDelta: Math.abs(
        (mainRect.y + mainRect.height / 2) - (badgeRect.y + badgeRect.height / 2),
      ),
    }
  })
  if (!metrics) {
    throw new Error(`Product mark metrics are missing in ${mode} mode`)
  }
  expect(metrics.markBackground, `${mode} product mark should not draw the outer ring`).toBe('rgba(0, 0, 0, 0)')
  expect(metrics.badgeBackground, `${mode} version should stay borderless`).toBe('rgba(0, 0, 0, 0)')
  expect(metrics.badgeBorderRadius, `${mode} version should not use a pill`).toBe(0)
  expect(metrics.badgeHeight, `${mode} version should stay compact`).toBeLessThanOrEqual(16)
  expect(metrics.badgeDisplay, `${mode} version should be visible`).not.toBe('none')
  expect(metrics.badgeX, `${mode} version should sit to the right of the title`).toBeGreaterThan(metrics.mainRight - 1)
  expect(metrics.verticalCenterDelta, `${mode} title and version should stay vertically aligned`).toBeLessThanOrEqual(3)
}

async function expectCollapsedProductMarkIsIconOnly(productMark: Locator) {
  const metrics = await productMark.evaluate(element => {
    const main = element.querySelector('.code-product-mark-main') as HTMLElement | null
    const badge = element.querySelector('.code-product-mark-badge') as HTMLElement | null
    const logo = element.querySelector('.code-product-logo') as HTMLElement | null
    const markStyle = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return {
      width: rect.width,
      markBorderWidth: markStyle.borderTopWidth,
      markBackground: markStyle.backgroundColor,
      mainDisplay: main ? getComputedStyle(main).display : null,
      badgeDisplay: badge ? getComputedStyle(badge).display : null,
      logoDisplay: logo ? getComputedStyle(logo).display : null,
      logoWidth: logo?.getBoundingClientRect().width ?? 0,
    }
  })
  expect(metrics.width).toBeLessThanOrEqual(56)
  expect(metrics.markBorderWidth).toBe('0px')
  expect(metrics.markBackground).toBe('rgba(0, 0, 0, 0)')
  expect(metrics.mainDisplay).toBe('none')
  expect(metrics.badgeDisplay).toBe('none')
  expect(metrics.logoDisplay).not.toBe('none')
  expect(metrics.logoWidth).toBeGreaterThanOrEqual(24)
}

async function mockCodexSessions(page: Page, sessions: MockAgentSession[] = []) {
  const agentSessions = sessions.map(session => {
    const provider = typeof session.provider === 'string' ? session.provider : 'codex'
    return {
      ...session,
      provider,
      providerName: typeof session.providerName === 'string'
        ? session.providerName
        : (provider === 'claude' ? 'Claude' : 'Codex'),
      capabilities: Array.isArray(session.capabilities)
        ? session.capabilities
        : (provider === 'claude' ? ['resume', 'fork'] : ['resume']),
    }
  })
  const codexSessions = agentSessions
    .filter(session => session.provider === 'codex')
    .map(({ provider: _provider, providerName: _providerName, capabilities: _capabilities, ...session }) => session)
  await page.route(/\/farming\/api\/codex\/sessions(?:\?.*)?$/, async route => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ sessions: codexSessions }),
    })
  })
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, async route => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ sessions: agentSessions, total: agentSessions.length }),
    })
  })
  await page.route(/\/farming\/api\/agent-sessions\/search(?:\?.*)?$/, async route => {
    const query = new URL(route.request().url()).searchParams.get('q')?.trim().toLowerCase() ?? ''
    const sessions = query
      ? agentSessions.filter(session => [session.id, session.title, session.workspace, session.cwd]
          .some(value => String(value ?? '').toLowerCase().includes(query)))
      : []
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ sessions, total: sessions.length }),
    })
  })
}

async function prepareEmptyWorkspaceHistory(page: Page, workspaceRoot: string) {
  const sessionId = '019f0000-0000-7000-8000-000000000221'
  await mockCodexSessions(page, [{
    provider: 'codex',
    providerName: 'Codex',
    capabilities: ['resume'],
    id: sessionId,
    title: 'Resume from the whole row',
    cwd: workspaceRoot,
    workspace: workspaceRoot,
    updatedAt: new Date().toISOString(),
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    model: 'gpt-5.5',
    effort: 'medium',
  }])
  const resume = { requests: 0 }
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/resume`, async route => {
    resume.requests += 1
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ agentId: 'agent-resumed-from-history-row' }),
    })
  })
  await openFarming(page)
  return { resume, sessionId }
}

type RenderedSurfaceFixture = {
  mainWorkspace: string
  childWorkspace: string
  deepCodexCwd: string
  resume: {
    codexSessionId: string
    claudeSessionId: string
    agentId: string
  }
}

type RenderedSurfaceAgents = RenderedSurfaceFixture & {
  primaryAgentId: string
  childAgentId: string
  primaryRow: Locator
  childRow: Locator
  primaryProjectGroup: Locator
  childProjectGroup: Locator
  mainSearchTerm: string
}

async function prepareRenderedSurfaceFixture(page: Page, workspaceRoot: string): Promise<RenderedSurfaceFixture> {
  const mainWorkspace = path.join(workspaceRoot, 'farming-playwright-main')
  const childWorkspace = path.join(workspaceRoot, 'farming-playwright-child')
  const deepCodexCwd = path.join(childWorkspace, 'deep', 'task')
  fs.rmSync(mainWorkspace, { recursive: true, force: true })
  fs.rmSync(childWorkspace, { recursive: true, force: true })
  fs.mkdirSync(mainWorkspace, { recursive: true })
  fs.mkdirSync(childWorkspace, { recursive: true })
  fs.mkdirSync(deepCodexCwd, { recursive: true })
  fs.writeFileSync(path.join(childWorkspace, 'README.md'), '# Farming Playwright child workspace\n')
  execFileSync('git', ['init'], { cwd: childWorkspace, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'farming-e2e@example.test'], { cwd: childWorkspace })
  execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: childWorkspace })
  execFileSync('git', ['add', 'README.md'], { cwd: childWorkspace, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'seed child workspace'], { cwd: childWorkspace, stdio: 'ignore' })
  await page.addInitScript(() => {
    class MockSpeechRecognition extends EventTarget {
      continuous = false
      interimResults = false
      lang = 'en-US'
      onresult: ((event: unknown) => void) | null = null
      onerror: (() => void) | null = null
      onend: (() => void) | null = null

      start() {
        ;(window as unknown as { __mockSpeechRecognition?: MockSpeechRecognition }).__mockSpeechRecognition = this
      }

      stop() {
        this.onend?.()
      }
    }

    ;(window as unknown as { SpeechRecognition?: typeof MockSpeechRecognition }).SpeechRecognition = MockSpeechRecognition
  })

  const now = Date.now()
  const codexSession = (
    id: string,
    title: string,
    updatedMinutesAgo: number,
    options: Partial<MockAgentSession> = {},
  ): MockAgentSession => ({
    id,
    title,
    cwd: deepCodexCwd,
    workspace: childWorkspace,
    updatedAt: new Date(now - updatedMinutesAgo * 60 * 1000).toISOString(),
    createdAt: new Date(now - (updatedMinutesAgo + 60) * 60 * 1000).toISOString(),
    archived: false,
    pinned: false,
    unread: false,
    projectless: false,
    model: 'gpt-5.5',
    effort: 'xhigh',
    source: 'codex',
    ...options,
  })
  await mockCodexSessions(page, [
    codexSession('019f0000-0000-7000-8000-000000000099', 'Deep Codex Session', 0, {
      createdAt: new Date(now).toISOString(),
      pinned: true,
    }),
    codexSession('11111111-2222-4333-8444-555555555555', 'Pinned Claude Session', 2, {
      provider: 'claude',
      providerName: 'Claude',
      capabilities: ['resume', 'fork'],
      model: 'sonnet',
      effort: '',
      source: 'claude',
      pinned: true,
    }),
    codexSession('019f0000-0000-7000-8000-000000000102', 'Visible Codex Session 1', 5),
    codexSession('019f0000-0000-7000-8000-000000000103', 'Visible Codex Session 2', 10),
    codexSession('019f0000-0000-7000-8000-000000000104', 'Visible Codex Session 3', 15),
    codexSession('019f0000-0000-7000-8000-000000000105', 'Hidden Codex Session', 20),
    codexSession('019f0000-0000-7000-8000-000000000101', 'Plain Codex Session', 30),
    codexSession('11111111-2222-4333-8444-666666666666', 'Plain Claude Session', 35, {
      provider: 'claude',
      providerName: 'Claude',
      capabilities: ['resume', 'fork'],
      model: 'sonnet',
      effort: '',
      source: 'claude',
    }),
    codexSession('019f0000-0000-7000-8000-000000000100', 'Archived Codex Session', 0, {
      createdAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      archived: true,
    }),
  ])
  await page.route('**/api/agent-sessions/search?**', async route => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ sessions: [] }),
    })
  })
  const resume = {
    codexSessionId: '',
    claudeSessionId: '',
    agentId: 'resumed-code-agent',
  }
  await page.route(/\/farming\/api\/(?:codex\/sessions|agent-sessions\/codex)\/[^/]+\/resume$/, async route => {
    const match = route.request().url().match(/\/(?:codex\/sessions|agent-sessions\/codex)\/([^/]+)\/resume$/)
    resume.codexSessionId = match ? decodeURIComponent(match[1]) : ''
    await route.fulfill({
      contentType: 'application/json',
      status: 201,
      body: JSON.stringify({ agentId: resume.agentId }),
    })
  })
  await page.route(/\/farming\/api\/agent-sessions\/claude\/[^/]+\/resume$/, async route => {
    const match = route.request().url().match(/\/agent-sessions\/claude\/([^/]+)\/resume$/)
    resume.claudeSessionId = match ? decodeURIComponent(match[1]) : ''
    await route.fulfill({
      contentType: 'application/json',
      status: 201,
      body: JSON.stringify({ agentId: resume.agentId }),
    })
  })
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: {
      operation: 'add',
      sessionKeys: ['agent-session:codex:019f0000-0000-7000-8000-000000000099'],
    },
  })
  expect(membershipResponse.ok()).toBeTruthy()
  return { mainWorkspace, childWorkspace, deepCodexCwd, resume }
}

async function startRenderedSurfaceAgents(
  page: Page,
  fixture: RenderedSurfaceFixture,
  commands: { primary?: string; child?: string } = {},
): Promise<RenderedSurfaceAgents> {
  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, commands.primary ?? 'bash', fixture.mainWorkspace)
  await expect(page.getByTestId('code-agent-row')).toHaveCount(1, { timeout: 30_000 })
  const { agentId: primaryAgentId } = await getAgentIdFromRow(page)
  await expectTerminalCanvasToHaveInk(page, primaryAgentId)
  const primaryProjectGroup = page.getByTestId('code-project-group')
    .filter({ has: page.locator(`[data-agent-id="${primaryAgentId}"]`) })
  const firstProjectTitle = primaryProjectGroup.getByTestId('code-project-title')
  const mainSearchTerm = ((await firstProjectTitle.locator('span').last().textContent()) ?? '').trim()
  expect(mainSearchTerm).toBeTruthy()

  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, commands.child ?? 'bash', fixture.childWorkspace)
  await expect(page.getByTestId('code-agent-row')).toHaveCount(2, { timeout: 30_000 })
  const activeRows = page.locator('[data-testid="code-agent-row"].active')
  await expect(activeRows).toHaveCount(1)
  const childAgentId = await activeRows.first().getAttribute('data-agent-id')
  if (!childAgentId) throw new Error('Child agent row is missing data-agent-id')
  expect(childAgentId).not.toBe(primaryAgentId)
  fixture.resume.agentId = childAgentId
  const primaryRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${primaryAgentId}"]`)
  const childRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${childAgentId}"]`)
  const childProjectGroup = page.getByTestId('code-project-group')
    .filter({ has: page.locator(`[data-agent-id="${childAgentId}"]`) })
  return {
    ...fixture,
    primaryAgentId,
    childAgentId,
    primaryRow,
    childRow,
    primaryProjectGroup,
    childProjectGroup,
    mainSearchTerm,
  }
}

test.describe('display-backed agent flows', () => {
  test('keeps an active Agent manually unread until it is opened again', async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, 'manual-unread-active-agent')
    fs.mkdirSync(workspace, { recursive: true })
    const firstAgentId = await createControlAgent(page, 'bash', workspace)
    const targetAgentId = await createControlAgent(page, 'bash', workspace)

    await openFarming(page)
    const firstRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`)
    const targetRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${targetAgentId}"]`)
    await targetRow.click()
    await expect(targetRow).toHaveClass(/active/)

    await targetRow.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Mark as unread' }).click()
    await expect(targetRow).toHaveClass(/unread/)

    await firstRow.click()
    await expect(firstRow).toHaveClass(/active/)
    await targetRow.click()
    await expect(targetRow).toHaveClass(/active/)
    await expect(targetRow).not.toHaveClass(/unread/)
  })

  test('shows a compact product version without raw git suffixes', async ({ page }) => {
    await mockCodexSessions(page)

    await openFarming(page)
    const productMark = page.getByTestId('code-product-mark')
    const instanceName = page.getByTestId('code-instance-name-edit')
    await expect(productMark).toContainText('Farming Code')
    await expect(productMark).not.toContainText('farming-e2e-host')
    await expect(productMark).toContainText(`v${packageVersion}`)
    await expect(productMark).not.toContainText('DOGFOOD')
    await expect(productMark).not.toContainText('g25c4faf4')
    await expect(productMark).not.toContainText('dirty')
    await expect(productMark).toHaveAttribute('title', 'Farming Code')
    await expect(productMark).not.toContainText('UPGRADE')
    await expect(productMark).not.toHaveClass(/upgrade/)
    await expect(instanceName).toContainText('farming-e2e-host')
    await expect(instanceName).toHaveAttribute('title', 'farming-e2e-host')
    const footerMetrics = await productMark.evaluate(element => {
      const instance = document.querySelector<HTMLElement>('[data-testid="code-instance-name-edit"]')
      const productTitle = element.querySelector<HTMLElement>('.code-product-mark-main-full')
      if (!instance || !productTitle) return null
      const instanceRect = instance.getBoundingClientRect()
      const productRect = element.getBoundingClientRect()
      return {
        instanceBottom: instanceRect.bottom,
        productTop: productRect.top,
        instanceFontSize: Number.parseFloat(getComputedStyle(instance).fontSize),
        productFontSize: Number.parseFloat(getComputedStyle(productTitle).fontSize),
        instanceFits: instance.scrollWidth <= instance.clientWidth,
      }
    })
    expect(footerMetrics).not.toBeNull()
    expect(footerMetrics?.instanceBottom ?? Infinity).toBeLessThanOrEqual(footerMetrics?.productTop ?? 0)
    expect(footerMetrics?.instanceFontSize ?? Infinity).toBeLessThan(footerMetrics?.productFontSize ?? 0)
    expect(footerMetrics?.instanceFits).toBe(true)
    await instanceName.click()
    await expect(page.getByTestId('code-instance-name-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-instance-name-dialog')).toHaveCount(0)
    await expect(instanceName).toBeFocused()
    await expectCompactVersionLabel(productMark, 'light')

    await productMark.click()
    const brandDialog = page.getByTestId('code-brand-dialog')
    await expect(brandDialog).toBeVisible()
    await expect(brandDialog.getByRole('heading', { name: 'Farming Code' })).toBeVisible()
    await expect(brandDialog).toContainText(`v${packageVersion}`)
    await expect(brandDialog).toContainText('Farming Code began with a simple idea')
    const documentationLink = brandDialog.getByRole('link', { name: 'Documentation' })
    await expect(documentationLink).toHaveAttribute('href', 'https://zhuwenzhuang.github.io/farming/en/')
    await expect(documentationLink).toHaveCSS('color', 'rgb(63, 76, 104)')
    await expect(brandDialog.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute('href', 'https://github.com/zhuwenzhuang/farming')
    await expect(brandDialog).not.toContainText('https://github.com/zhuwenzhuang/farming')
    await page.evaluate(() => document.body.setAttribute('data-appearance', 'dark'))
    await expect(page.locator('body')).toHaveAttribute('data-appearance', 'dark')
    await expect(brandDialog.locator('.code-brand-dialog')).toHaveCSS('color', 'rgb(255, 255, 255)')
    await expect(documentationLink).toHaveCSS('color', 'rgb(140, 188, 255)')
    await brandDialog.getByRole('button', { name: 'Close' }).click()
    await expect(brandDialog).toHaveCount(0)
    await page.getByTestId('code-sidebar-options').click()
    const settingsPanel = page.getByTestId('code-settings-panel')
    await settingsPanel.getByRole('group', { name: 'Language' }).getByRole('button', { name: '中文', exact: true }).click()
    await settingsPanel.getByRole('button', { name: '关闭' }).click()
    await productMark.click()
    const chineseBrandDialog = page.getByTestId('code-brand-dialog')
    await expect(chineseBrandDialog.getByRole('link', { name: '文档' })).toHaveAttribute('href', 'https://zhuwenzhuang.github.io/farming/cn/')
    await chineseBrandDialog.getByRole('button', { name: '关闭' }).click()
    await page.getByTestId('code-sidebar-options').click()
    const chineseSettingsPanel = page.getByTestId('code-settings-panel')
    await chineseSettingsPanel.getByRole('group', { name: '语言' }).getByRole('button', { name: 'English', exact: true }).click()
    await chineseSettingsPanel.getByRole('button', { name: 'Close' }).click()
    await expectCompactVersionLabel(productMark, 'dark')
    await page.getByTestId('code-sidebar-toggle').click()
    await expect(page.getByTestId('code-sidebar')).toHaveClass(/collapsed/)
    await expectCollapsedProductMarkIsIconOnly(productMark)
  })

  test('keeps the start dialog readable while agent discovery is loading', async ({ page }) => {
    await mockCodexSessions(page)
    let releaseExecutables: (() => void) | null = null
    const executablesBlocked = new Promise<void>(resolve => {
      releaseExecutables = resolve
    })

    await page.route('**/farming/api/executables', async route => {
      await executablesBlocked
      await route.continue()
    })

    await page.goto('/farming/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await page.getByTestId('code-new-agent').click()
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('agent-list-status')).toBeVisible()
    await expect(page.getByTestId('agent-option-bash')).toBeHidden()

    releaseExecutables?.()
    await expect(page.getByTestId('agent-option-codex')).toContainText('Codex')
    await expect(page.getByTestId('agent-option-codex')).toBeFocused()
    await expect(page.getByTestId('agent-list-status')).toBeHidden()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('agent-option-claude')).toBeFocused()
    await page.keyboard.press('End')
    await expect(page.getByTestId('agent-option-zsh')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByTestId('agent-option-codex')).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(page.getByTestId('agent-option-zsh')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(page.getByTestId('agent-option-codex')).toBeFocused()
    await expect(page.getByTestId('agent-option-claude')).toContainText('Claude Code')
    await expect(page.getByTestId('agent-option-bash')).toBeVisible()
    await expect(page.getByTestId('agent-option-zsh')).toContainText('zsh')
    await expect(page.getByTestId('agent-list-status')).toBeHidden()
  })

  test('keeps cached agent choices stable while discovery refreshes', async ({ page }) => {
    await mockCodexSessions(page)
    let holdRefresh = false
    let releaseRefresh: (() => void) | null = null
    const refreshBlocked = new Promise<void>(resolve => {
      releaseRefresh = resolve
    })

    await page.route('**/farming/api/executables', async route => {
      if (holdRefresh) await refreshBlocked
      await route.continue()
    })

    await openFarming(page)
    await openNewAgentDialog(page)
    await expect(page.getByTestId('agent-option-codex')).toBeVisible()
    await page.getByTestId('input-dialog-close').click()

    holdRefresh = true
    await openNewAgentDialog(page)
    await expect(page.getByTestId('agent-option-codex')).toBeVisible()
    await expect(page.getByTestId('agent-list-status')).toBeVisible()

    releaseRefresh?.()
    await expect(page.getByTestId('agent-list-status')).toBeHidden()
    await expect(page.getByTestId('agent-option-codex')).toBeFocused()
  })

  test('keeps an in-progress Search query focused when the first agent loads', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    await openFarming(page)
    await expect(page.getByTestId('code-empty-workspace')).toBeVisible()

    await page.getByTestId('code-nav-search').click()
    const searchInput = page.getByTestId('code-search-box').locator('input')
    await searchInput.fill('partially typed search')
    await expect(searchInput).toBeFocused()

    const agentId = await createControlAgent(page, 'bash', workspaceRoot)
    await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await expect(searchInput).toHaveValue('partially typed search')
    await expect(searchInput).toBeFocused()
  })

  test('keeps an in-progress History query focused when the first agent loads', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    await openFarming(page)
    await expect(page.getByTestId('code-empty-workspace')).toBeVisible()

    await page.getByTestId('code-nav-history').click()
    const historyInput = page.getByTestId('code-history-search-box').locator('input')
    await historyInput.fill('partially typed history')
    await expect(historyInput).toBeFocused()

    const agentId = await createControlAgent(page, 'bash', workspaceRoot)
    await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    await expect(historyInput).toHaveValue('partially typed history')
    await expect(historyInput).toBeFocused()
  })

  test('groups History after refresh and pages flat search results', async ({ page, workspaceRoot }) => {
    const historyTimelineStart = Date.UTC(2100, 0, 1)
    await mockCodexSessions(page, Array.from({ length: 25 }, (_, index) => ({
      id: `history-page-session-${index}`,
      title: `History page item ${String(index).padStart(2, '0')}`,
      cwd: workspaceRoot,
      workspace: workspaceRoot,
      updatedAt: new Date(historyTimelineStart - index * 60_000).toISOString(),
      createdAt: new Date(historyTimelineStart - index * 60_000).toISOString(),
      model: 'gpt-5.5',
      effort: 'medium',
    })))

    await openFarming(page)
    await page.getByTestId('code-nav-history').click()
    await expect(page.getByTestId('code-session-history-card')).toHaveCount(3)
    await page.getByTestId('code-history-project-more').first().click()
    await expect(page.getByTestId('code-session-history-card')).toHaveCount(15)
    await page.getByTestId('code-history-search-box').getByRole('searchbox').fill('History page item')
    await expect(page.getByTestId('code-session-history-card')).toHaveCount(12)
    const pageStatus = page.getByTestId('code-history-page-status')
    await expect(pageStatus).toHaveText(/^1 \/ \d+ · \d+ loaded · \d+ provider sessions found$/)
    const firstPageStatus = await pageStatus.textContent()
    if (!firstPageStatus) throw new Error('History first-page status is missing')

    await page.getByRole('button', { name: 'Next page' }).click()
    await expect(pageStatus).toHaveText(firstPageStatus.replace(/^1 /, '2 '))
    await expect(page.getByTestId('code-session-history-card')).toHaveCount(12)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'History page item 12' })).toHaveCount(1)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'History page item 00' })).toHaveCount(0)

    await page.reload()
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    await expect(pageStatus).toHaveCount(0)
    await expect(page.getByTestId('code-session-history-card')).toHaveCount(3)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'History page item 00' })).toHaveCount(1)
    const historyLayout = await page.getByTestId('code-side-view-panel').evaluate(element => {
      const header = element.querySelector('.code-history-panel-header')
      return {
        panelTop: element.getBoundingClientRect().top,
        headerTop: header?.getBoundingClientRect().top ?? Number.NEGATIVE_INFINITY,
        scrollTop: element.scrollTop,
      }
    })
    expect(historyLayout.scrollTop).toBe(0)
    expect(historyLayout.headerTop).toBeGreaterThanOrEqual(historyLayout.panelTop)
  })

  test('renders empty workspace guidance and routes its actions', async ({ page, workspaceRoot }) => {
    const globalWorktreeRequests: string[] = []
    await interceptWorkspaceRequests(page, request => {
      if (request.operation === 'worktrees' && request.rootId === 'wroot_global') {
        globalWorktreeRequests.push(request.rootId)
      }
    })
    await prepareEmptyWorkspaceHistory(page, workspaceRoot)
    const emptyWorkspace = page.getByTestId('code-empty-workspace')
    await expect(emptyWorkspace.getByTestId('code-empty-home-history')).toBeVisible()
    await expect(emptyWorkspace.getByTestId('code-empty-home-new-agent')).toBeVisible()
    await expect(emptyWorkspace.getByTestId('code-empty-home-plugins')).toBeVisible()
    await expect(page.getByTestId('code-empty-home-brace')).toBeVisible()
    await expect(page.getByTestId('code-empty-home-target-brace')).toBeVisible()
    const originalAppearance = await page.locator('body').getAttribute('data-appearance')
    await page.locator('body').evaluate(body => { body.dataset.appearance = 'paper' })
    const paperGuideStyles = await page.evaluate(() => ({
      connectorColor: getComputedStyle(document.querySelector<SVGSVGElement>('.code-empty-home-connector')!).color,
      connectorStrokeOpacity: getComputedStyle(
        document.querySelector<SVGPathElement>('.code-empty-home-connector-base')!,
      ).strokeOpacity,
      originBraceColor: getComputedStyle(
        document.querySelector<HTMLElement>('[data-testid="code-empty-home-brace"]')!,
      ).color,
      originBraceStrokeOpacity: getComputedStyle(
        document.querySelector<SVGPathElement>('.code-empty-home-brace path')!,
      ).strokeOpacity,
      targetBraceColor: getComputedStyle(
        document.querySelector<HTMLElement>('[data-testid="code-empty-home-target-brace"]')!,
      ).color,
      targetBraceStrokeOpacity: getComputedStyle(
        document.querySelector<SVGPathElement>('.code-empty-home-target-brace path')!,
      ).strokeOpacity,
    }))
    expect(paperGuideStyles).toEqual({
      connectorColor: 'rgba(142, 151, 139, 0.3)',
      connectorStrokeOpacity: '1',
      originBraceColor: 'rgba(142, 151, 139, 0.46)',
      originBraceStrokeOpacity: '1',
      targetBraceColor: 'rgba(142, 151, 139, 0.56)',
      targetBraceStrokeOpacity: '1',
    })
    await page.locator('body').evaluate((body, appearance) => {
      if (appearance) body.dataset.appearance = appearance
      else delete body.dataset.appearance
    }, originalAppearance)
    // Sample the shared base surface after theme and hover transitions settle.
    await page.mouse.move(0, 0)
    await expect.poll(() => page.evaluate(() => new Set(
      Array.from(
        document.querySelectorAll<HTMLElement>('.code-empty-home-card'),
        element => getComputedStyle(element).backgroundColor,
      ),
    ).size)).toBe(1)
    expect(globalWorktreeRequests).toEqual([])
    const guideGeometry = await page.evaluate(() => {
      const brace = document.querySelector<HTMLElement>('[data-testid="code-empty-home-brace"]')?.getBoundingClientRect()
      const guideHome = document.querySelector<HTMLElement>('.code-empty-home')?.getBoundingClientRect()
      const guideLine = document.querySelector<SVGSVGElement>('.code-empty-home-connector')?.getBoundingClientRect()
      const targetBrace = document.querySelector<HTMLElement>('[data-testid="code-empty-home-target-brace"]')?.getBoundingClientRect()
      const actionMap = document.querySelector<HTMLElement>('.code-empty-home-action-map')?.getBoundingClientRect()
      const actions = document.querySelector<HTMLElement>('.code-empty-home-actions')?.getBoundingClientRect()
      const guideHeader = document.querySelector<HTMLElement>('.code-empty-home-header')?.getBoundingClientRect()
      const guideTitle = document.querySelector<HTMLElement>('.code-empty-home-header h2')?.getBoundingClientRect()
      const main = document.querySelector<HTMLElement>('[data-testid="code-main"]')?.getBoundingClientRect()
      const toolbarButton = document.querySelector<HTMLElement>('[data-testid="code-nav-history"]')?.getBoundingClientRect()
      const resizer = document.querySelector<HTMLElement>('[data-testid="code-sidebar-resizer"]')?.getBoundingClientRect()
      const guideButtons = Array.from(document.querySelectorAll<HTMLElement>('.code-empty-home-card'))
      const guideIcons = Array.from(document.querySelectorAll<HTMLElement>('.code-empty-home-card-icon'))
      const iconPairs = [
        ['code-empty-home-new-agent', 'code-new-agent'],
        ['code-empty-home-kanban', 'code-nav-kanban'],
        ['code-empty-home-share', 'code-share-button'],
        ['code-empty-home-focus', 'code-sidebar-focus-toggle'],
        ['code-empty-home-search', 'code-nav-search'],
        ['code-empty-home-history', 'code-nav-history'],
        ['code-empty-home-plugins', 'code-nav-plugins'],
      ]
      const getPathPoint = (selector: string, fraction: number) => {
        const path = document.querySelector<SVGPathElement>(selector)
        const transform = path?.getScreenCTM()
        if (!path || !transform) return null
        const point = path.getPointAtLength(path.getTotalLength() * fraction)
        const viewportPoint = new DOMPoint(point.x, point.y).matrixTransform(transform)
        return { x: viewportPoint.x, y: viewportPoint.y }
      }
      const getPathEndpointAngle = (selector: string, endpoint: 'start' | 'end') => {
        const path = document.querySelector<SVGPathElement>(selector)
        const transform = path?.getScreenCTM()
        if (!path || !transform) return Number.POSITIVE_INFINITY
        const length = path.getTotalLength()
        const sampleLength = Math.min(0.5, length / 4)
        const first = path.getPointAtLength(endpoint === 'start' ? 0 : length - sampleLength)
        const second = path.getPointAtLength(endpoint === 'start' ? sampleLength : length)
        const viewportFirst = new DOMPoint(first.x, first.y).matrixTransform(transform)
        const viewportSecond = new DOMPoint(second.x, second.y).matrixTransform(transform)
        return Math.abs(Math.atan2(
          viewportSecond.y - viewportFirst.y,
          viewportSecond.x - viewportFirst.x,
        ) * 180 / Math.PI)
      }
      const smallBraceWaist = getPathPoint('.code-empty-home-brace path', 0.5)
      const targetBraceWaist = getPathPoint('.code-empty-home-target-brace path', 0.5)
      const connectorSelector = '.code-empty-home-connector .code-empty-home-connector-base'
      const connectorStart = getPathPoint(connectorSelector, 0)
      const connectorEnd = getPathPoint(connectorSelector, 1)
      const connectorPath = document.querySelector<SVGPathElement>(connectorSelector)
      const connectorTransform = connectorPath?.getScreenCTM()
      const connectorSamples = connectorPath && connectorTransform
        ? Array.from({ length: 101 }, (_, index) => {
            const point = connectorPath.getPointAtLength(connectorPath.getTotalLength() * index / 100)
            return new DOMPoint(point.x, point.y).matrixTransform(connectorTransform)
          })
        : []
      const connectorSpread = connectorStart && connectorEnd ? connectorEnd.x - connectorStart.x : 0
      const connectorBaseStyle = getComputedStyle(
        document.querySelector<SVGPathElement>(connectorSelector)!,
      )
      const connectorGrowthStyle = getComputedStyle(
        document.querySelector<SVGPathElement>('.code-empty-home-connector .code-empty-home-connector-growth')!,
      )
      const braceStyles = Array.from(
        document.querySelectorAll<SVGPathElement>('.code-empty-home-brace path, .code-empty-home-target-brace path'),
        path => getComputedStyle(path),
      )
      return {
        braceHeight: brace?.height ?? 0,
        toolbarButtonHeight: toolbarButton?.height ?? 0,
        braceLeft: brace?.left ?? 0,
        resizerRight: resizer?.right ?? 0,
        connectorSharesScrollRoot: Boolean(
          brace
          && guideLine
          && document.querySelector('.code-empty-home')?.contains(
            document.querySelector('[data-testid="code-empty-home-brace"]'),
          )
          && document.querySelector('.code-empty-home')?.contains(
            document.querySelector('.code-empty-home-connector'),
          )
          && document.querySelector('.code-empty-home')?.contains(
            document.querySelector('[data-testid="code-empty-home-target-brace"]'),
          )
        ),
        connectorStartGap: smallBraceWaist && connectorStart
          ? connectorStart.x - smallBraceWaist.x
          : Number.POSITIVE_INFINITY,
        connectorStartVerticalDelta: smallBraceWaist && connectorStart
          ? Math.abs(connectorStart.y - smallBraceWaist.y)
          : Number.POSITIVE_INFINITY,
        connectorTargetGap: connectorEnd && targetBraceWaist
          ? targetBraceWaist.x - connectorEnd.x
          : Number.POSITIVE_INFINITY,
        connectorTargetVerticalDelta: connectorEnd && targetBraceWaist
          ? Math.abs(connectorEnd.y - targetBraceWaist.y)
          : Number.POSITIVE_INFINITY,
        connectorStartAngle: getPathEndpointAngle(
          connectorSelector,
          'start',
        ),
        connectorTargetAngle: getPathEndpointAngle(
          connectorSelector,
          'end',
        ),
        connectorTopBulge: connectorStart && connectorSpread > 0
          ? (Math.max(...connectorSamples.slice(0, 51).map(point => point.x)) - connectorStart.x) / connectorSpread
          : Number.NEGATIVE_INFINITY,
        connectorBottomBulge: connectorStart && connectorSpread > 0
          ? (Math.min(...connectorSamples.slice(50).map(point => point.x)) - connectorStart.x) / connectorSpread
          : Number.POSITIVE_INFINITY,
        connectorCubicCommandCount: connectorPath?.getAttribute('d')?.match(/[Cc]/g)?.length ?? 0,
        connectorPathCount: document.querySelectorAll('.code-empty-home-connector > path').length,
        connectorBaseStrokeWidth: Number.parseFloat(connectorBaseStyle.strokeWidth),
        connectorGrowthStrokeWidth: Number.parseFloat(connectorGrowthStyle.strokeWidth),
        connectorStrokeDasharray: connectorBaseStyle.strokeDasharray,
        connectorGrowthMasks: Array.from(
          document.querySelectorAll<SVGPathElement>('.code-empty-home-connector-growth'),
          path => path.getAttribute('mask'),
        ),
        braceStrokeWidths: braceStyles.map(style => Number.parseFloat(style.strokeWidth)),
        braceStrokeDasharrays: braceStyles.map(style => style.strokeDasharray),
        targetBraceHeightDelta: targetBrace && actions
          ? Math.abs(targetBrace.height - actions.height)
          : Number.POSITIVE_INFINITY,
        targetBraceToActionsGap: targetBrace && actions ? actions.left - targetBrace.right : -1,
        titleCenterDelta: guideTitle && main
          ? Math.abs(guideTitle.left + guideTitle.width / 2 - (main.left + main.width / 2))
          : Number.POSITIVE_INFINITY,
        actionMapCenterDelta: actionMap && main
          ? Math.abs(actionMap.left + actionMap.width / 2 - (main.left + main.width / 2))
          : Number.POSITIVE_INFINITY,
        contentCenterDelta: guideHome && guideHeader && actionMap
          ? Math.abs((guideHeader.top + actionMap.bottom) / 2 - (guideHome.top + guideHome.height / 2))
          : Number.POSITIVE_INFINITY,
        guideBorderWidths: [...guideButtons, ...guideIcons].map(element => getComputedStyle(element).borderTopWidth),
        primaryCardCount: document.querySelectorAll('.code-empty-home-primary .code-empty-home-card').length,
        utilityCardCount: document.querySelectorAll('.code-empty-home-utilities .code-empty-home-card').length,
        pluginsIsUtility: Boolean(
          document.querySelector('[data-testid="code-empty-home-plugins"]')?.closest('.code-empty-home-utilities'),
        ),
        iconsMatchToolbar: iconPairs.every(([guideId, toolbarId]) => {
          const guideIcon = document.querySelector(`[data-testid="${guideId}"] .code-empty-home-card-icon svg`)
          const toolbarIcon = document.querySelector(`[data-testid="${toolbarId}"] svg`)
          return Boolean(guideIcon && toolbarIcon && guideIcon.innerHTML === toolbarIcon.innerHTML)
        }),
      }
    })
    expect(guideGeometry.braceHeight).toBeLessThanOrEqual(guideGeometry.toolbarButtonHeight + 5)
    expect(guideGeometry.braceLeft).toBeGreaterThan(guideGeometry.resizerRight + 4)
    expect(guideGeometry.connectorSharesScrollRoot).toBe(true)
    expect(guideGeometry.connectorStartGap).toBeGreaterThanOrEqual(2)
    expect(guideGeometry.connectorStartGap).toBeLessThanOrEqual(12)
    expect(guideGeometry.connectorStartVerticalDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.connectorTargetGap).toBeGreaterThanOrEqual(0)
    expect(guideGeometry.connectorTargetGap).toBeLessThanOrEqual(3)
    expect(guideGeometry.connectorTargetVerticalDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.connectorStartAngle).toBeLessThanOrEqual(12)
    expect(guideGeometry.connectorTargetAngle).toBeLessThanOrEqual(12)
    expect(guideGeometry.connectorTopBulge).toBeGreaterThanOrEqual(0.65)
    expect(guideGeometry.connectorTopBulge).toBeLessThanOrEqual(0.8)
    expect(guideGeometry.connectorBottomBulge).toBeGreaterThanOrEqual(0.2)
    expect(guideGeometry.connectorBottomBulge).toBeLessThanOrEqual(0.35)
    expect(guideGeometry.connectorCubicCommandCount).toBe(1)
    expect(guideGeometry.connectorPathCount).toBe(2)
    expect(guideGeometry.connectorBaseStrokeWidth).toBeLessThan(guideGeometry.connectorGrowthStrokeWidth)
    expect(guideGeometry.connectorBaseStrokeWidth).toBeCloseTo(0.85, 2)
    expect(guideGeometry.connectorGrowthStrokeWidth).toBeCloseTo(1.55, 2)
    expect(guideGeometry.connectorStrokeDasharray).not.toBe('none')
    expect(guideGeometry.connectorGrowthMasks).toEqual([
      'url(#code-empty-home-connector-mask)',
    ])
    expect(guideGeometry.braceStrokeWidths).toEqual([1.15, 1.55])
    expect(guideGeometry.braceStrokeDasharrays).toEqual(['none', 'none'])
    expect(guideGeometry.targetBraceHeightDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.targetBraceToActionsGap).toBeGreaterThanOrEqual(10)
    expect(guideGeometry.targetBraceToActionsGap).toBeLessThanOrEqual(14)
    expect(guideGeometry.titleCenterDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.actionMapCenterDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.contentCenterDelta).toBeLessThanOrEqual(1)
    expect(guideGeometry.guideBorderWidths).toEqual(
      Array.from({ length: guideGeometry.guideBorderWidths.length }, () => '0px'),
    )
    expect(guideGeometry.primaryCardCount).toBe(3)
    expect(guideGeometry.utilityCardCount).toBe(4)
    expect(guideGeometry.pluginsIsUtility).toBe(true)
    expect(guideGeometry.iconsMatchToolbar).toBe(true)

    await emptyWorkspace.getByTestId('code-empty-home-plugins').click()
    await expect(page.getByTestId('code-plugins-panel')).toBeVisible()
    await expect(page.getByTestId('code-plugin-browser')).toBeVisible()
    await expect(page.getByTestId('code-plugin-section-farming')).toBeVisible()
    await page.getByTestId('code-plugin-tab-homes').click()
    await expect(page.getByTestId('code-plugin-section-agent-codex-default')).toBeVisible()
    await expect(page.getByTestId('code-plugin-section-agent-claude-default')).toBeVisible()
    await expect(page.getByTestId('code-nav-plugins')).toHaveClass(/active/)
    await page.getByTestId('code-plugins-panel').getByRole('button', { name: /Back|返回/ }).click()
    await expect(emptyWorkspace.getByTestId('code-empty-home-plugins')).toBeVisible()
    await page.getByTestId('code-nav-plugins').click()
    await expect(page.getByTestId('code-plugins-panel')).toBeVisible()
    await page.getByTestId('code-plugins-panel').getByRole('button', { name: /Back|返回/ }).click()

    await emptyWorkspace.getByTestId('code-empty-home-share').click()
    await expect(page.getByTestId('code-share-popover')).toBeVisible()
    await page.getByTestId('code-share-button').click()
    await expect(page.getByTestId('code-share-popover')).toHaveCount(0)

    await emptyWorkspace.getByTestId('code-empty-home-focus').click()
    await expect(page.getByTestId('code-app-mode-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-app-mode-dialog')).toHaveCount(0)

    await emptyWorkspace.getByTestId('code-empty-home-search').click()
    const searchView = page.getByTestId('code-side-view-panel')
    const searchPanel = page.getByTestId('code-search-panel')
    await expect(searchPanel).toBeVisible()
    const searchGeometry = await page.evaluate(() => {
      const view = document.querySelector<HTMLElement>('[data-testid="code-side-view-panel"]')?.getBoundingClientRect()
      const panel = document.querySelector<HTMLElement>('[data-testid="code-search-panel"]')?.getBoundingClientRect()
      return {
        topGap: view && panel ? panel.top - view.top : Number.POSITIVE_INFINITY,
        centerDelta: view && panel
          ? Math.abs(panel.left + panel.width / 2 - (view.left + view.width / 2))
          : Number.POSITIVE_INFINITY,
      }
    })
    expect(searchGeometry.topGap).toBeGreaterThanOrEqual(30)
    expect(searchGeometry.topGap).toBeLessThanOrEqual(66)
    expect(searchGeometry.centerDelta).toBeLessThanOrEqual(1)
    await page.getByTestId('code-search-back').click()
    await expect(emptyWorkspace.getByTestId('code-empty-home-history')).toBeVisible()

    await emptyWorkspace.getByTestId('code-empty-home-history').click()
    await expect(page.getByTestId('code-history-back')).toBeVisible()
    await page.getByTestId('code-history-back').click()
    await expect(emptyWorkspace.getByTestId('code-empty-home-history')).toBeVisible()

  })

  test('compact History resumes only when sending a message', async ({ page, workspaceRoot }) => {
    const { resume, sessionId } = await prepareEmptyWorkspaceHistory(page, workspaceRoot)
    const emptyWorkspace = page.getByTestId('code-empty-workspace')

    await page.setViewportSize({ width: 720, height: 700 })
    const compactHistory = emptyWorkspace.getByTestId('code-empty-compact-history')
    await expect(compactHistory).toBeVisible()
    await expect(emptyWorkspace.getByTestId('code-empty-compact-new-agent')).toBeVisible()
    await expect(emptyWorkspace.getByTestId('code-empty-compact-plugins')).toBeVisible()
    await compactHistory.click()
    const historyRow = page.getByTestId('code-session-history-card').filter({ hasText: 'Resume from the whole row' })
    await expect(historyRow).toBeVisible()
    const historyPrimary = historyRow.getByTestId('code-session-history-primary')
    await expect(historyPrimary).toBeVisible()
    await expect(historyPrimary).toHaveAttribute('title', `Resume ID: ${sessionId}`)
    await expect(historyRow.locator('[role="link"]')).toHaveCount(0)
    const historyIcon = historyRow.locator('.code-history-agent-icon .agent-launch-icon-codex')
    await expect(historyIcon).toBeVisible()
    await expect(historyIcon).toHaveClass(/agent-launch-icon-color/)
    await expect(historyIcon).toHaveCSS('width', '13px')
    await expect(historyIcon).toHaveCSS('height', '13px')
    await historyPrimary.click()
    await page.getByTestId('code-acp-composer-input').fill('Continue where we left off')
    expect(resume.requests).toBe(0)
    await page.getByTestId('code-acp-composer-send').click()
    await expect.poll(() => resume.requests).toBe(1)
    await expect(page.getByTestId('code-history-panel')).toBeHidden()
  })

  test('searches older provider History and renders one clear control', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    let searchRequests = 0
    const resumeId = '019f0000-0000-7000-8000-000000000220'
    await page.route(/\/farming\/api\/agent-sessions\/search\?.*$/, async route => {
      searchRequests += 1
      const query = new URL(route.request().url()).searchParams.get('q')
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          sessions: query === '上下游联动替代表测试' || query === '000220'
            ? [{
                provider: 'codex',
                providerName: 'Codex',
                capabilities: ['resume'],
                id: resumeId,
                title: '上下游联动替代表测试',
                cwd: workspaceRoot,
                workspace: workspaceRoot,
                updatedAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(),
                createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString(),
                archived: false,
                pinned: false,
                unread: false,
                projectless: false,
                model: 'gpt-5.5',
                effort: 'high',
                source: 'codex',
              }]
            : [],
        }),
      })
    })

    await openFarming(page)
    await page.getByTestId('code-nav-history').click()
    const searchBox = page.getByTestId('code-history-search-box')
    const historyInput = searchBox.locator('input')
    await expect(historyInput).toHaveAttribute('type', 'text')
    await expect(historyInput).toHaveAttribute('role', 'searchbox')
    await expect(historyInput).toHaveAttribute('inputmode', 'search')
    await historyInput.fill('上下游联动替代表测试')

    await expect.poll(() => searchRequests).toBeGreaterThan(0)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: '上下游联动替代表测试' })).toHaveCount(1)
    await expect(searchBox.getByRole('button')).toHaveCount(1)
    await expect(searchBox.getByRole('button', { name: 'Clear search' })).toBeVisible()
    await searchBox.getByRole('button', { name: 'Clear search' }).click()
    await expect(historyInput).toHaveValue('')
    await historyInput.fill('000220')
    const resumeRow = page.getByTestId('code-session-history-card').filter({ hasText: '上下游联动替代表测试' })
    await expect(resumeRow).toHaveCount(1)
    await expect(resumeRow.getByTestId('code-history-resume-id')).toHaveAttribute('title', `Resume ID: ${resumeId}`)
  })

  test('reopens the last closed editor tab with the VS Code shortcut', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    const projectDir = path.join(workspaceRoot, 'reopen-editor-tab')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'one.txt'), 'one\n')
    const agentId = await createControlAgent(page, 'bash', projectDir)

    await openFarming(page)
    const projectGroup = page.getByTestId('code-project-group').filter({ has: page.locator(`[data-agent-id="${agentId}"]`) })
    await expect(projectGroup).toBeVisible({ timeout: 30_000 })
    const filesSection = projectGroup.getByTestId('code-files-section')
    const filesTitle = filesSection.locator('.code-files-title').first()
    if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
      await filesTitle.click()
    }
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')

    const oneRow = filesSection.locator('[data-testid="code-file-row"][data-file-path="one.txt"]')
    await expect(oneRow).toBeVisible()
    await oneRow.click()
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('one.txt')

    await page.getByRole('button', { name: 'Close one.txt' }).click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-file-editor')).toHaveCount(0)

    await page.keyboard.press('Control+Shift+T')
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('one.txt')
  })

  test('shows the global root as a collapsible read-only Project', async ({ page }) => {
    await openFarming(page)
    const mount = await page.request.post('/farming/api/projects/mount', {
      data: { workspace: '/' },
    })
    expect(mount.ok()).toBeTruthy()

    const rootProjectTitle = page.locator('[data-testid="code-project-title"][data-project-id="/"]')
    const rootProjectFiles = page.locator('[data-testid="code-files-section"][data-project-id="/"]')
    const rootProjectGroup = rootProjectTitle.locator('xpath=ancestor::section[@data-testid="code-project-group"]')
    await expect(rootProjectTitle).toHaveText('/')
    await expect(rootProjectFiles).toBeVisible()
    await expect(rootProjectGroup.getByTestId('code-project-new-agent')).toHaveCount(0)

    await rootProjectTitle.click()
    await expect(rootProjectFiles).toHaveCount(0)
    await page.mouse.move(1, 1)
    await expect(rootProjectFiles).toHaveCount(0)

    await rootProjectTitle.click()
    await expect(rootProjectFiles).toBeVisible()
  })

  test('does not select file tree labels when they are double-clicked', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    const projectDir = path.join(workspaceRoot, 'file-tree-selection')
    fs.mkdirSync(path.join(projectDir, 'folder'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'one.txt'), 'one\n')
    fs.writeFileSync(path.join(projectDir, 'folder', 'nested.txt'), 'nested\n')
    const agentId = await createControlAgent(page, 'bash', projectDir)

    await openFarming(page)
    const project = page.getByTestId('code-project-group').filter({
      has: page.locator(`[data-agent-id="${agentId}"]`),
    })
    await expect(project).toBeVisible({ timeout: 30_000 })
    const filesSection = project.getByTestId('code-files-section')
    const filesTitle = filesSection.locator('.code-files-title').first()
    if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
      await filesTitle.click()
    }

    const directoryRow = filesSection.locator('[data-testid="code-file-row"][data-file-path="folder"]')
    await expect(directoryRow).toBeVisible()
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await directoryRow.locator('.code-file-name').dblclick({ position: { x: 5, y: 5 } })
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')

    const fileRow = filesSection.locator('[data-testid="code-file-row"][data-file-path="one.txt"]')
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    await fileRow.locator('.code-file-name').dblclick({ position: { x: 5, y: 5 } })
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')
    await expect(activeFileTabName(page)).toHaveText('one.txt')
  })

  test('opens project changes into the editor diff surface', async ({ page, workspaceRoot }) => {
    const workspaceRequests: Array<{ operation: string; path: string }> = []
    let failChangesRequests = false
    await interceptWorkspaceRequests(page, request => {
      workspaceRequests.push({
        operation: request.operation,
        path: 'path' in request ? request.path ?? '' : '',
      })
      if (request.operation !== 'changes' || !failChangesRequests) return
      return {
        response: {
          ok: false,
          error: {
            code: 'CHANGES_TEMPORARILY_UNAVAILABLE',
            message: 'Changes temporarily unavailable',
            status: 503,
          },
        },
      }
    })
    await mockCodexSessions(page)
    const projectDir = path.join(workspaceRoot, 'project-changes')
    fs.mkdirSync(projectDir, { recursive: true })
    const changedFilePath = path.join(projectDir, 'review-target.txt')
    const nestedChangedFilePath = path.join(projectDir, 'tracked/deep/no-reveal.txt')
    fs.mkdirSync(path.dirname(nestedChangedFilePath), { recursive: true })
    fs.writeFileSync(changedFilePath, 'before\n')
    fs.writeFileSync(nestedChangedFilePath, 'nested before\n')
    execFileSync('git', ['init'], { cwd: projectDir })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: projectDir })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.com'], { cwd: projectDir })
    execFileSync('git', ['add', 'review-target.txt', 'tracked/deep/no-reveal.txt'], { cwd: projectDir })
    execFileSync('git', ['commit', '-m', 'seed review target'], { cwd: projectDir })
    fs.writeFileSync(changedFilePath, 'before\nafter\n')
    fs.writeFileSync(nestedChangedFilePath, 'nested before\nnested after\n')
    fs.mkdirSync(path.join(projectDir, 'scratch'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'scratch/scratch.log'), 'temporary\n')
    fs.mkdirSync(path.join(projectDir, 'delete-dir'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'delete-dir/original.txt'), 'original\n')
    const playbackDir = path.join(projectDir, 'demo-app/packages/viewer/playback_json')
    fs.mkdirSync(playbackDir, { recursive: true })
    execFileSync('git', ['init'], { cwd: playbackDir, stdio: 'ignore' })
    fs.mkdirSync(path.join(playbackDir, '.empty-hooks'), { recursive: true })
    execFileSync('git', ['config', 'core.hooksPath', '.empty-hooks'], { cwd: playbackDir })
    execFileSync('git', ['config', 'user.name', 'Nested Repo'], { cwd: playbackDir })
    execFileSync('git', ['config', 'user.email', 'nested@example.com'], { cwd: playbackDir })
    fs.writeFileSync(path.join(playbackDir, 'README.md'), 'nested repo\n')
    execFileSync('git', ['add', 'README.md'], { cwd: playbackDir })
    execFileSync('git', ['commit', '-m', 'nested repo'], { cwd: playbackDir, stdio: 'ignore' })
    const agentId = await createControlAgent(page, 'bash', projectDir)

    await openFarming(page)
    const projectGroup = page.getByTestId('code-project-group').filter({ has: page.locator(`[data-agent-id="${agentId}"]`) })
    await expect(projectGroup).toBeVisible({ timeout: 30_000 })
    const filesSection = projectGroup.getByTestId('code-files-section')
    const filesTitle = filesSection.locator('.code-files-title').first()
    if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
      await filesTitle.click()
    }
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    const changesSection = filesSection.getByTestId('code-file-changes-section')
    await expect(changesSection).toBeVisible({ timeout: 30_000 })
    const trackedGroup = changesSection.getByTestId('code-file-change-tracked-group')
    await expect(trackedGroup).toBeVisible()
    const changesTitle = trackedGroup.getByRole('button', { name: /Changes/ })
    await expect(changesTitle).toContainText('Changes')
    await expect(changesTitle).toHaveAttribute('aria-expanded', 'false')
    const untrackedGroup = changesSection.getByTestId('code-file-change-untracked-group')
    await expect(untrackedGroup).toBeVisible()
    await expect(untrackedGroup.getByRole('button', { name: /Untracked/ })).toHaveAttribute('aria-expanded', 'false')
    await expect(changesSection.getByTestId('code-file-change-row').filter({ hasText: 'scratch.log' })).toHaveCount(0)
    await expect(changesSection.getByRole('button', { name: 'Refresh changes' })).toHaveCount(0)
    const trackedReviewPromise = page.waitForEvent('popup')
    await trackedGroup.getByRole('button', { name: 'Review', exact: true }).click()
    const trackedReview = await trackedReviewPromise
    await expect.poll(() => new URL(trackedReview.url(), page.url()).searchParams.get('scope')).toBe('tracked')
    await expect(changesTitle).toHaveAttribute('aria-expanded', 'false')
    await trackedReview.close()
    await untrackedGroup.locator('.code-file-change-group-toggle').click()
    const untrackedReviewPromise = page.waitForEvent('popup')
    await untrackedGroup.getByRole('button', { name: 'Review untracked', exact: true }).click()
    const untrackedReview = await untrackedReviewPromise
    await expect.poll(() => new URL(untrackedReview.url(), page.url()).searchParams.get('scope')).toBe('untracked')
    expect(new URL(untrackedReview.url()).searchParams.has('modifiedWithinDays')).toBe(false)
    await untrackedReview.close()
    await untrackedGroup.locator('.code-file-change-group-toggle').click()
    await changesTitle.click()
    await expect(changesTitle).toHaveAttribute('aria-expanded', 'true')
    const changeRow = changesSection.getByTestId('code-file-change-row').filter({ hasText: 'review-target.txt' })
    await expect(changeRow).toBeVisible()
    await expect(changeRow.locator('.code-file-change-status')).toHaveText('M')
    await expect(changeRow).toBeVisible()
    await changeRow.click()
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('review-target.txt')
    await expect(page.getByTestId('code-file-diff-view')).toBeVisible()
    await expect(page.getByTestId('code-file-diff-monaco')).toBeVisible()
    await expect(changeRow).toHaveClass(/active/)
    const refreshedDiffFileCount = workspaceRequests.filter(request => (
      request.operation === 'read-file' && request.path === 'review-target.txt'
    )).length
    const diffRefreshButton = filesSection.getByTestId('code-files-refresh')
    await filesSection.locator('.code-files-header').hover()
    await expect(diffRefreshButton).toHaveCSS('opacity', '1')
    await diffRefreshButton.click()
    await expect.poll(() => workspaceRequests.filter(request => (
      request.operation === 'read-file' && request.path === 'review-target.txt'
    )).length).toBe(refreshedDiffFileCount + 1)
    await expect(page.getByTestId('code-file-diff-view')).toBeVisible()
    await expect(page.getByTestId('code-file-monaco').locator('..')).toHaveClass(/hidden/)
    const trackedDirectory = trackedGroup.locator(
      '[data-testid="code-file-change-directory-row"][data-file-path="tracked/deep"]',
    )
    await expect(trackedDirectory).toBeVisible()
    expect(await trackedDirectory.evaluate(element => (
      getComputedStyle(element).getPropertyValue('--change-indent').trim()
    ))).toBe(`${WORKSPACE_FILE_TREE_ROOT_INDENT + WORKSPACE_FILE_TREE_INDENT}px`)
    await trackedDirectory.click()
    const nestedChangeRow = trackedGroup.locator(
      '[data-testid="code-file-change-row"][data-file-path="tracked/deep/no-reveal.txt"]',
    )
    await expect(nestedChangeRow).toBeVisible()
    expect(await nestedChangeRow.evaluate(element => (
      getComputedStyle(element).getPropertyValue('--change-indent').trim()
    ))).toBe(`${WORKSPACE_FILE_TREE_ROOT_INDENT + 2 * WORKSPACE_FILE_TREE_INDENT}px`)
    const filesTreeRootDirectory = filesSection.locator(
      '[data-testid="code-file-row"][data-file-path="tracked"]',
    )
    await expect(filesTreeRootDirectory).toHaveAttribute('aria-expanded', 'false')
    await nestedChangeRow.click()
    await expect(activeFileTabName(page)).toHaveText('no-reveal.txt')
    await expect(page.getByTestId('code-file-diff-view')).toBeVisible()
    await expect(filesTreeRootDirectory).toHaveAttribute('aria-expanded', 'false')
    await expect(filesSection.locator(
      '[data-testid="code-file-row"][data-file-path="tracked/deep/no-reveal.txt"]',
    )).toHaveCount(0)
    const untrackedTitle = untrackedGroup.getByRole('button', { name: /Untracked/ })
    const untrackedRefreshCount = workspaceRequests.filter(request => request.operation === 'changes').length
    await untrackedTitle.click()
    await expect(untrackedTitle).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(() => workspaceRequests.filter(request => request.operation === 'changes').length)
      .toBe(untrackedRefreshCount + 1)
    fs.writeFileSync(path.join(projectDir, 'watched-later.txt'), 'created after Files opened\n')
    const filesRefreshButton = filesSection.getByTestId('code-files-refresh')
    const filesHeader = filesSection.locator('.code-files-header')
    const filesHeaderActions = filesSection.getByTestId('code-files-header-actions')
    const fileSearchBox = filesSection.locator('.code-file-search-box')
    const fileSearchInput = fileSearchBox.getByRole('combobox')
    const refreshProjectFiles = async () => {
      await filesHeader.hover()
      await expect(fileSearchBox).toHaveCount(0)
      await expect(filesHeaderActions).toHaveCSS('opacity', '1')
      await filesRefreshButton.click()
    }
    const trackedCount = trackedGroup.getByTestId('code-file-changes-tracked-count')
    const untrackedCount = untrackedGroup.getByTestId('code-file-changes-untracked-count')
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'idle')
    await expect(fileSearchBox).toHaveCount(0)
    await expect(filesHeaderActions).toHaveCSS('opacity', '1')
    await openFileSearch(filesSection)
    await fileSearchInput.focus()
    await page.mouse.move(700, 400)
    await expect(fileSearchBox).toHaveCSS('opacity', '1')
    await filesSection.getByTestId('code-files-search-toggle').click()
    await expect(fileSearchBox).toHaveCount(0)
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'refreshing')
    await expect(filesRefreshButton).toBeDisabled()
    await expect(filesRefreshButton).toHaveAccessibleName('Refreshing files…')
    await expect(trackedCount).toHaveAttribute('data-refresh-state', /refreshing|refreshed/)
    await expect(untrackedCount).toHaveAttribute('data-refresh-state', /refreshing|refreshed/)
    await expect(untrackedGroup.getByTestId('code-file-change-row').filter({ hasText: 'watched-later.txt' })).toBeVisible({ timeout: 30_000 })
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'success')
    await expect(filesRefreshButton).toBeEnabled()
    await expect(filesRefreshButton).toHaveAccessibleName('Files refreshed')
    await expect(trackedCount).toHaveAttribute('data-refresh-state', 'refreshed')
    await expect(untrackedCount).toHaveAttribute('data-refresh-state', 'refreshed')
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'idle', { timeout: 3_000 })
    failChangesRequests = true
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'refreshing')
    await expect(trackedCount).toHaveAttribute('data-refresh-state', /refreshing|stale/)
    await expect(untrackedCount).toHaveAttribute('data-refresh-state', /refreshing|stale/)
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', /success|idle/)
    await expect(filesRefreshButton).toBeEnabled()
    await expect(trackedCount).toHaveAttribute('data-refresh-state', 'stale')
    await expect(untrackedCount).toHaveAttribute('data-refresh-state', 'stale')
    await expect(trackedCount).toHaveAttribute('title', 'Changes temporarily unavailable')
    failChangesRequests = false
    await refreshProjectFiles()
    await expect(trackedCount).toHaveAttribute('data-refresh-state', 'refreshed')
    await expect(untrackedCount).toHaveAttribute('data-refresh-state', 'refreshed')
    const compactDirectory = untrackedGroup.getByTestId('code-file-change-directory-row').filter({ hasText: 'demo-app/packages/viewer' })
    await expect(compactDirectory).toBeVisible()
    await compactDirectory.click()
    const playbackDirectory = untrackedGroup.getByTestId('code-file-change-directory-row').filter({ hasText: 'playback_json' })
    await expect(playbackDirectory).toBeVisible()
    await expect(playbackDirectory).toHaveAttribute('data-file-type', 'directory')
    await expect(untrackedGroup.getByTestId('code-file-change-row').filter({ hasText: 'playback_json' })).toHaveCount(0)
    const scratchDirectory = untrackedGroup.getByTestId('code-file-change-directory-row').filter({ hasText: 'scratch' })
    await expect(scratchDirectory).toBeVisible()
    expect(await scratchDirectory.evaluate(element => (
      getComputedStyle(element).getPropertyValue('--change-indent').trim()
    ))).toBe(`${WORKSPACE_FILE_TREE_ROOT_INDENT + WORKSPACE_FILE_TREE_INDENT}px`)
    await expect(changesSection.getByTestId('code-file-change-row').filter({ hasText: 'scratch.log' })).toHaveCount(0)
    await scratchDirectory.click()
    const untrackedRow = untrackedGroup.getByTestId('code-file-change-row').filter({ hasText: 'scratch.log' })
    await expect(untrackedRow).toBeVisible()
    await untrackedRow.click()
    await expect(activeFileTabName(page)).toHaveText('scratch.log')
    // Switching files retains Diff until the user explicitly closes it.
    await expect(page.getByTestId('code-file-diff-view')).toBeVisible()
    await page.getByTestId('code-file-diff-view').getByRole('button', { name: 'Close diff', exact: true }).click()
    await expect(page.getByTestId('code-file-diff-view')).toHaveCount(0)
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toBe('temporary\n')

    fs.writeFileSync(path.join(projectDir, 'scratch/scratch.log'), 'external clean refresh\n')
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'success')
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toBe('external clean refresh\n')
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'idle', { timeout: 3_000 })

    await page.evaluate(() => window.__farmingFileEditorTest?.insertText('local draft'))
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toContain('local draft')
    fs.writeFileSync(path.join(projectDir, 'scratch/scratch.log'), 'external conflicting refresh\n')
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'success')
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toContain('local draft')
    await expect(page.getByTestId('code-file-editor').getByTitle('Changed on disk')).toBeVisible()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'idle', { timeout: 3_000 })

    const deleteDirectoryRow = filesSection.locator('[data-testid="code-file-row"][data-file-path="delete-dir"]')
    await expect(deleteDirectoryRow).toBeVisible()
    await deleteDirectoryRow.click()
    // The initial directory snapshot must settle before the external mutation.
    await expect(filesSection.locator('[data-testid="code-file-row"][data-file-path="delete-dir/original.txt"]')).toBeVisible()
    const addedDeepFileRow = filesSection.locator('[data-testid="code-file-row"][data-file-path="delete-dir/added-later.txt"]')
    fs.writeFileSync(path.join(projectDir, 'delete-dir/added-later.txt'), 'added later\n')
    await expect(addedDeepFileRow).toHaveCount(0)
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'success')
    await expect(addedDeepFileRow).toBeVisible()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'idle', { timeout: 3_000 })

    fs.rmSync(path.join(projectDir, 'delete-dir'), { recursive: true, force: true })
    await refreshProjectFiles()
    await expect(filesRefreshButton).toHaveAttribute('data-refresh-status', 'success')
    await expect(deleteDirectoryRow).toHaveCount(0)
  })

  test('keeps project agents expanded even when files crowd the sidebar', async ({ page, workspaceRoot }) => {
    await mockCodexSessions(page)
    const projectDir = path.join(workspaceRoot, 'compact-project-agents')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'README.md'), 'compact agents\n')
    const checkpointRequests: string[] = []
    const checkpointResults = new Map<string, {
      runtimeEpoch?: string
      outputSeq?: number | null
      stateRevision?: number | null
    }>()
    let legacyCheckpointHttpRequests = 0
    page.on('request', request => {
      if (/\/farming\/api\/agents\/[^/]+\/session-view$/.test(new URL(request.url()).pathname)) {
        legacyCheckpointHttpRequests += 1
      }
    })
    page.on('websocket', socket => {
      socket.on('framesent', event => {
        try {
          const message = JSON.parse(event.payload.toString()) as { type?: string; agentId?: string }
          if (message.type === 'terminal-checkpoint-request' && message.agentId) {
            checkpointRequests.push(message.agentId)
          }
        } catch {
          // Ignore non-JSON WebSocket frames from unrelated resources.
        }
      })
      socket.on('framereceived', event => {
        try {
          const message = JSON.parse(event.payload.toString()) as {
            type?: string
            agentId?: string
            session?: {
              runtimeEpoch?: string
              outputSeq?: number | null
              stateRevision?: number | null
            }
          }
          if (message.type === 'terminal-checkpoint-result' && message.agentId && message.session) {
            checkpointResults.set(message.agentId, message.session)
          }
        } catch {
          // Ignore non-JSON WebSocket frames from unrelated resources.
        }
      })
    })
    const agentIds = []
    for (let index = 0; index < 6; index += 1) {
      agentIds.push(await createControlAgent(page, 'bash', projectDir))
    }

    await openFarming(page)
    const projectGroup = page.getByTestId('code-project-group').filter({
      has: page.locator(`[data-testid="code-project-title"][data-project-id="${projectDir}"]`),
    })
    await expect(projectGroup).toBeVisible({ timeout: 30_000 })
    await expect(projectGroup.getByTestId('code-project-agent-strip')).toHaveCount(0)
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(5)
    const initiallyVisibleAgentIds = await projectGroup.getByTestId('code-agent-row').evaluateAll(rows => (
      rows.map(row => row.getAttribute('data-agent-id')).filter((id): id is string => Boolean(id))
    ))
    const initiallyHiddenAgentId = agentIds.find(agentId => !initiallyVisibleAgentIds.includes(agentId))
    expect(initiallyHiddenAgentId).toBeTruthy()
    const showMoreAgents = projectGroup.getByTestId('code-agent-show-more')
    const agentVisibility = projectGroup.getByTestId('code-project-agent-visibility')
    await expect(showMoreAgents).toBeVisible()
    await expect(showMoreAgents.locator('.code-agent-age')).toHaveText('1')
    await expect(agentVisibility).toHaveAttribute('aria-label', 'Hide agents')
    await expect(agentVisibility).toHaveAttribute('data-collapsed', 'false')
    const agentListControls = projectGroup.getByTestId('code-agent-list-controls')
    await expect(agentListControls).toBeVisible()
    await showMoreAgents.click()
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(6)
    const showLessAgents = projectGroup.getByTestId('code-agent-show-less')
    await expect(showLessAgents).toBeVisible()
    await showLessAgents.click()
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(5)
    await expect(showMoreAgents).toBeVisible()
    await projectGroup.getByTestId('code-project-title').hover()
    await agentVisibility.click()
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(0)
    await expect(showMoreAgents).toHaveCount(0)
    await expect(projectGroup.getByTestId('code-agent-list-toggle')).toHaveCount(0)
    await expect(agentVisibility).toHaveAttribute('aria-label', 'Show agents')
    await expect(agentVisibility).toHaveAttribute('data-collapsed', 'true')
    await expect(agentVisibility).toBeFocused()
    await expect(projectGroup.locator('.code-files-title').first()).toBeVisible()
    await agentVisibility.click()
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(5)
    await expect(showMoreAgents).toBeVisible()
    await expect(agentVisibility).toBeFocused()
    await showMoreAgents.click()
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(6)
    await expect(projectGroup.getByTestId('code-agent-show-less')).toBeVisible()

    const filesTitle = projectGroup.locator('.code-files-title').first()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'false')
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    await projectGroup.getByTestId('code-files-section').evaluate(node => {
      ;(node as HTMLElement).style.minHeight = '380px'
    })
    await expect(projectGroup.getByTestId('code-project-agent-strip')).toHaveCount(0)
    await expect(projectGroup.getByTestId('code-agent-row')).toHaveCount(6)
    const selectedAgentId = initiallyHiddenAgentId!
    const selectedAgentRow = projectGroup.locator(
      `[data-testid="code-agent-row"][data-agent-id="${selectedAgentId}"]`,
    )
    await selectedAgentRow.click()
    const selectedTerminalPane = page.locator(
      `[data-testid="code-terminal-pane"][data-agent-id="${selectedAgentId}"]`,
    )
    await expect(selectedAgentRow).toHaveClass(/active/)
    await expect(selectedTerminalPane).toBeVisible()
    await expect.poll(() => page.evaluate(agentId => (
      window.__farmingTerminalTest?.isReady(agentId) === true
    ), selectedAgentId), { timeout: 10_000 }).toBe(true)
    await expect(page.getByTestId('code-terminal-status-card')).toHaveCount(0)
    await expect(selectedTerminalPane.locator('.terminal-checkpoint-installing')).toHaveCount(0)
    await expect.poll(() => page.evaluate(agentId => (
      window.__farmingTerminalTest?.getHostDiagnostics().filter(host => host.agentId === agentId)
    ), selectedAgentId)).toEqual([expect.objectContaining({
      agentId: selectedAgentId,
      paneAgentId: selectedAgentId,
      inParkingLot: false,
      recordAttached: true,
      attachedMountMatchesParent: true,
      visible: true,
      hostCountInMount: 1,
    })])
    await expect.poll(() => checkpointResults.get(selectedAgentId)).toBeTruthy()
    const selectedCheckpoint = checkpointResults.get(selectedAgentId)!
    await expect.poll(() => page.evaluate(({ agentId, checkpoint }) => {
      const outputSeq = window.__farmingTerminalTest?.getLastOutputSeq(agentId)
      const stateRevision = window.__farmingTerminalTest?.getStateRevision(agentId)
      return {
        runtimeEpochMatches: window.__farmingTerminalTest?.getRuntimeEpoch(agentId) === checkpoint.runtimeEpoch,
        outputSeqCovers: typeof outputSeq === 'number'
          && typeof checkpoint.outputSeq === 'number'
          && outputSeq >= checkpoint.outputSeq,
        stateRevisionCovers: typeof stateRevision === 'number'
          && typeof checkpoint.stateRevision === 'number'
          && stateRevision >= checkpoint.stateRevision,
      }
    }, { agentId: selectedAgentId, checkpoint: selectedCheckpoint })).toEqual({
      runtimeEpochMatches: true,
      outputSeqCovers: true,
      stateRevisionCovers: true,
    })
    expect(legacyCheckpointHttpRequests).toBe(0)
    expect(checkpointRequests.filter(agentId => agentId === selectedAgentId)).toHaveLength(1)
    expect(checkpointResults.has(selectedAgentId)).toBe(true)
  })

  test('keeps previous Main Agent resume out of the normal New Agent flow', async ({ page }) => {
    const mainSessionId = '019f1111-2222-7333-8444-555555555555'
    const mainWorkspace = path.join(process.env.HOME || '/home/farming-user', '.farming')
    await mockCodexSessions(page, [{
      id: mainSessionId,
      title: 'Previous Main Agent',
      cwd: mainWorkspace,
      workspace: mainWorkspace,
      updatedAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      archived: true,
      pinned: false,
      unread: false,
      projectless: false,
      model: 'gpt-5.5',
      effort: 'xhigh',
      source: 'codex',
    }])

    let resumeRequest: { asMain?: boolean } | null = null
    let resumedSessionId = ''
    await page.route(/\/farming\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
      const match = route.request().url().match(/\/agent-sessions\/codex\/([^/]+)\/resume$/)
      resumedSessionId = match ? decodeURIComponent(match[1]) : ''
      resumeRequest = route.request().postDataJSON() as { asMain?: boolean }
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ agentId: 'resumed-main-agent' }),
      })
    })

    await openFarming(page)
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await openNewAgentDialog(page)
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('main-agent-resume-toggle')).toHaveCount(0)
    await expect(page.getByTestId('main-agent-resume-option')).toHaveCount(0)
    await expect(page.getByTestId('agent-option-codex')).toBeFocused()

    await page.getByTestId('agent-option-codex').click()
    await expect(page.getByTestId('workspace-step')).toBeVisible()
    expect(resumedSessionId).toBe('')
    expect(resumeRequest).toBeNull()
  })

  test('persists every Project until Remove and mounts sibling worktrees from the Git list', async ({ page, workspaceRoot }) => {
    const repo = path.join(workspaceRoot, 'base-repo')
    const linkedWorkspace = path.join(workspaceRoot, 'linked-project')
    const linkedSessionId = '019f2222-3333-7444-8555-666666666666'
    const linkedSessionHandle = `agent-session:codex:~2~default~${linkedSessionId}`
    fs.mkdirSync(repo, { recursive: true })
    fs.writeFileSync(path.join(repo, 'README.md'), '# linked worktree\n')
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.test'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: repo })
    execFileSync('git', ['add', 'README.md'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'seed linked worktree'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['branch', 'switch-target'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['worktree', 'add', '-b', 'feature/topic', linkedWorkspace], { cwd: repo, stdio: 'ignore' })
    const mainBranch = execFileSync('git', ['branch', '--show-current'], { cwd: repo, encoding: 'utf8' }).trim()
    const repoHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
    let returnUncertainSwitch = true
    await interceptWorkspaceRequests(page, request => {
      if (request.operation !== 'switch-branch' || !returnUncertainSwitch) return
      returnUncertainSwitch = false
      return {
        response: {
          ok: false,
          error: {
            code: 'SYNTHETIC_UNCERTAIN_SWITCH',
            message: 'Synthetic uncertain switch result',
            status: 504,
            uncertain: true,
            details: {
              isGitRepo: true,
              workspace: repo,
              mainWorkspace: repo,
              currentBranch: mainBranch,
              head: repoHead,
              dirtyCount: 0,
              canSwitch: true,
              blockedReason: '',
              blockedReasonCode: '',
              blockingAgentIds: [],
              items: [
                { name: mainBranch, head: repoHead, current: true, checkedOutWorkspace: repo },
                { name: 'feature/topic', head: repoHead, current: false, checkedOutWorkspace: linkedWorkspace },
                { name: 'switch-target', head: repoHead, current: false, checkedOutWorkspace: '' },
              ],
              truncated: false,
              switched: false,
              uncertain: true,
              requestId: request.operationId,
            },
          },
        },
      }
    })

    let revealedProjectRootId = ''
    let createdWorktreeRootId = ''
    await page.route(/\/farming\/api\/projects\/reveal$/, async route => {
      revealedProjectRootId = String((route.request().postDataJSON() as { rootId?: string }).rootId || '')
      await route.fulfill({ json: { revealed: true, workspace: linkedWorkspace } })
    })
    await page.route(/\/farming\/api\/projects\/create-worktree$/, async route => {
      createdWorktreeRootId = String((route.request().postDataJSON() as { rootId?: string }).rootId || '')
      await route.fulfill({
        status: 201,
        json: {
          workspace: path.join(workspaceRoot, 'mock-permanent-worktree'),
          branch: 'farming/worktree-test',
          projectWorkspaces: [linkedWorkspace],
        },
      })
    })

    await mockCodexSessions(page, [{
      id: linkedSessionId,
      title: 'Linked cleanup session',
      cwd: linkedWorkspace,
      workspace: linkedWorkspace,
      updatedAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - 60 * 1000).toISOString(),
      archived: false,
      pinned: false,
      unread: false,
      projectless: false,
      model: 'gpt-5.5',
      effort: 'xhigh',
      source: 'codex',
    }])
    const addSessionResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
      data: { operation: 'add', sessionKeys: [linkedSessionHandle] },
    })
    expect(addSessionResponse.ok()).toBeTruthy()

    await openFarming(page)
    const initialSettingsResponse = await page.request.get('/farming/api/settings')
    const initialSettings = (await initialSettingsResponse.json()).settings ?? {}
    const initialProjects = Array.isArray(initialSettings.projectWorkspaces)
      ? initialSettings.projectWorkspaces as string[]
      : []
    const initialPinnedProjects = Array.isArray(initialSettings.pinnedProjectWorkspaces)
      ? initialSettings.pinnedProjectWorkspaces as string[]
      : []
    const expectedProjects = [
      linkedWorkspace,
      ...initialProjects.filter(workspace => workspace !== linkedWorkspace),
    ]
    const expectedPinnedProjects = [
      ...initialPinnedProjects.filter(workspace => workspace !== linkedWorkspace),
      linkedWorkspace,
    ]
    await openNewAgentDialog(page)
    const agentId = await startAgentFromOpenDialog(page, 'bash', linkedWorkspace)
    const project = page.getByTestId('code-project-group').filter({ hasText: 'linked-project' })
    await expect(project).toHaveCount(1)
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/settings')
      const data = await response.json()
      return data.settings?.projectWorkspaces
    }).toEqual(expectedProjects)
    const projectTitle = project.getByTestId('code-project-title')
    const projectWorktree = project.getByTestId('code-project-worktree')
    const openProjectActions = async (projectGroup: Locator = project) => {
      await projectGroup.getByTestId('code-project-title').hover()
      await projectGroup.getByTestId('code-project-actions').click()
    }
    await expect(projectWorktree).toContainText('feature/topic', { timeout: 30_000 })
    await expect(project.locator('.code-project-worktree-count')).toHaveText('2')
    const projectHeading = project.locator('.code-project-heading')
    const idleProjectBackground = await projectHeading.evaluate(element => getComputedStyle(element).backgroundColor)
    await projectTitle.hover()
    await expect.poll(() => projectHeading.evaluate(element => getComputedStyle(element).backgroundColor))
      .not.toBe(idleProjectBackground)
    const projectTitleActions = project.locator('.code-project-title-actions')
    await expect(projectTitleActions).toHaveCSS('opacity', '1')
    await expect(projectHeading).toHaveCSS('border-top-left-radius', '8px')
    await expect(projectHeading).toHaveCSS('border-bottom-left-radius', '8px')
    await expect(projectTitleActions).toHaveCSS('border-top-right-radius', '8px')
    await expect(projectTitleActions).toHaveCSS('border-bottom-right-radius', '8px')
    await projectWorktree.hover()
    expect(await projectTitleActions.evaluate(element => getComputedStyle(element).opacity)).toBe('0')
    await expect.poll(() => projectHeading.evaluate(element => getComputedStyle(element).backgroundColor))
      .toBe(idleProjectBackground)
    await expect(projectTitleActions).toHaveCSS('opacity', '0')
    await projectTitle.hover()
    const projectTitleBox = await projectTitle.boundingBox()
    const projectVisibilityBox = await project.getByTestId('code-project-agent-visibility').boundingBox()
    const projectActionsBox = await project.getByTestId('code-project-actions').boundingBox()
    const projectNewAgentBox = await project.getByTestId('code-project-new-agent').boundingBox()
    expect(projectTitleBox).not.toBeNull()
    expect(projectVisibilityBox).not.toBeNull()
    expect(projectActionsBox).not.toBeNull()
    expect(projectNewAgentBox).not.toBeNull()
    const titleCenterY = projectTitleBox!.y + projectTitleBox!.height / 2
    for (const box of [projectVisibilityBox!, projectActionsBox!, projectNewAgentBox!]) {
      expect(Math.abs(box.y + box.height / 2 - titleCenterY)).toBeLessThanOrEqual(1)
    }

    await openProjectActions()
    let projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(project.getByTestId('code-project-actions')).toBeFocused()
    await expect(project.locator('.code-project-title-actions')).toHaveCSS('opacity', '1')
    await projectWorktree.focus()
    await projectWorktree.hover()
    await expect(project.locator('.code-project-title-actions')).toHaveCSS('opacity', '0')
    await openProjectActions()
    projectContextMenu = page.getByTestId('code-project-context-menu')
    for (const label of [
      'Pin project',
      'Copy path',
      'Create permanent worktree',
      'Rename project',
      'Mark all as read',
      'Archive all chats',
      'Remove Project',
    ]) {
      await expect(projectContextMenu.getByRole('menuitem', { name: label })).toBeVisible()
    }
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Mark all as read' })).toBeDisabled()
    await projectContextMenu.getByRole('menuitem', { name: 'Pin project' }).click()
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/settings')
      const data = await response.json()
      return {
        projects: data.settings?.projectWorkspaces,
        pinned: data.settings?.pinnedProjectWorkspaces,
      }
    }).toEqual({ projects: expectedProjects, pinned: expectedPinnedProjects })
    const staleSettingsResponse = await page.request.post('/farming/api/settings', {
      data: { projectWorkspaces: [], pinnedProjectWorkspaces: [] },
    })
    expect(staleSettingsResponse.ok()).toBeTruthy()
    const settingsAfterStaleWrite = await staleSettingsResponse.json()
    expect(settingsAfterStaleWrite.settings?.projectWorkspaces).toEqual(expectedProjects)
    expect(settingsAfterStaleWrite.settings?.pinnedProjectWorkspaces).toEqual(expectedPinnedProjects)
    await openProjectActions()
    projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Unpin project' })).toBeVisible()
    await projectContextMenu.getByRole('menuitem', { name: 'Unpin project' }).click()

    const otherAgentId = await createControlAgent(page, 'bash', repo)
    const otherAgentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${otherAgentId}"]`)
    await expect(otherAgentRow).toBeVisible()
    await otherAgentRow.click()
    const markUnreadResponse = await page.request.patch(`/farming/api/agents/${agentId}`, { data: { unread: true } })
    expect(markUnreadResponse.ok()).toBeTruthy()
    await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toHaveClass(/unread/)
    await openProjectActions()
    projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Mark all as read' })).toBeEnabled()
    await projectContextMenu.getByRole('menuitem', { name: 'Mark all as read' }).click()
    await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).not.toHaveClass(/unread/)
    const deleteOtherResponse = await page.request.delete(`/farming/api/control/agents/${otherAgentId}`)
    expect(deleteOtherResponse.ok()).toBeTruthy()
    await expect(otherAgentRow).toHaveCount(0)

    await openProjectActions()
    await expect(page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Reveal in Finder' })).toHaveCount(0)
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Copy path', exact: true }).click()
    await expect(page.getByTestId('code-copy-toast')).toHaveText('Copied working directory')
    expect(revealedProjectRootId).toBe('')
    await openProjectActions()
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Create permanent worktree' }).click()
    const creationDialog = page.getByTestId('code-worktree-create-dialog')
    await expect(creationDialog.getByRole('textbox', { name: 'Branch name' })).toBeEditable()
    await creationDialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect.poll(() => createdWorktreeRootId).toMatch(/^wroot_[0-9a-f]{16}$/)
    await expect(page.getByTestId('code-copy-toast')).toHaveText('Permanent worktree created')

    await project.getByTestId('code-project-worktree').click()
    const worktreeMenu = page.getByTestId('code-project-worktree-menu')
    await expect(worktreeMenu).toBeVisible()
    await expect(worktreeMenu.locator('.code-worktree-list .code-worktree-row')).toHaveCount(2)
    await expect(worktreeMenu.locator('.code-worktree-list .code-worktree-row[data-current="true"]')).toContainText('feature/topic')
    await expect(worktreeMenu.locator('.code-worktree-list .code-worktree-row[data-main="true"] .code-worktree-row-path')).toContainText('base-repo')
    await expect(worktreeMenu.getByText('Branches', { exact: true })).toBeVisible()
    await expect(worktreeMenu).toContainText('Branches can only be switched from the repository main worktree.')
    await expect(worktreeMenu.getByTestId('code-project-branch-switch-target')).toBeDisabled()
    await worktreeMenu.locator('.code-worktree-list .code-worktree-row[data-main="true"]').click()

    const mainProject = page.getByTestId('code-project-group').filter({ hasText: 'base-repo' })
    await expect(mainProject).toHaveCount(1)
    const mainProjectWorktree = mainProject.getByTestId('code-project-worktree')
    await mainProjectWorktree.click()
    const mainWorktreeMenu = page.getByTestId('code-project-worktree-menu')
    const switchTargetBranch = mainWorktreeMenu.getByTestId('code-project-branch-switch-target')
    await expect(switchTargetBranch).toBeEnabled()
    await switchTargetBranch.click()
    await expect(mainWorktreeMenu).toContainText('The switch result is uncertain.')
    await expect(mainWorktreeMenu.locator('.code-branch-row:enabled')).toHaveCount(0)
    await mainWorktreeMenu.getByRole('button', { name: 'Refresh' }).click()
    await expect(switchTargetBranch).toBeEnabled()
    await switchTargetBranch.click()
    await expect(mainProjectWorktree).toContainText('switch-target')
    await expect.poll(() => execFileSync('git', ['branch', '--show-current'], { cwd: repo, encoding: 'utf8' }).trim())
      .toBe('switch-target')
    await page.keyboard.press('Escape')
    await openProjectActions(mainProject)
    const mainProjectRemove = page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Remove Project' })
    await expect(mainProjectRemove.locator('svg')).toHaveCount(1)
    await expect(mainProjectRemove).not.toHaveClass(/danger/)
    await mainProjectRemove.click()
    await expect(mainProject).toHaveCount(0)

    const files = project.getByTestId('code-files-section')
    const filesTitle = files.locator('.code-files-title').first()
    await filesTitle.click()
    const readme = files.locator('[data-testid="code-file-row"][data-file-path="README.md"]')
    await expect(readme).toBeVisible()
    await readme.click()
    await expect(activeFileTabName(page)).toHaveText('README.md')

    await openProjectActions()
    const projectMenu = page.getByTestId('code-project-context-menu')
    await expect(projectMenu.getByRole('menuitem', { name: 'Remove Project' })).toBeEnabled()
    await projectMenu.getByRole('menuitem', { name: 'Remove Project' }).click()
    let removeDialog = page.getByTestId('code-remove-project-dialog')
    await expect(removeDialog).toBeVisible()
    await expect(removeDialog).toContainText('1 Agent will be archived')
    await expect(removeDialog).toContainText('1 Session will be archived')
    await expect(removeDialog).toContainText('1 file tab will be closed')
    await expect(removeDialog).toContainText('Linked cleanup session')
    await expect(removeDialog).toContainText('README.md')
    await removeDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(removeDialog).toBeHidden()
    await expect(project).toHaveCount(1)
    await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('README.md')
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/settings')
      const data = await response.json()
      return data.settings?.mainPageSessionKeys
    }).toContain(linkedSessionHandle)

    await openProjectActions()
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Remove Project' }).click()
    removeDialog = page.getByTestId('code-remove-project-dialog')
    await removeDialog.getByRole('button', { name: 'Archive and Remove' }).click()
    await expect(project).toHaveCount(0)
    await expect(page.getByTestId('code-file-editor')).toHaveCount(0)
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/settings')
      const data = await response.json()
      return {
        projects: data.settings?.projectWorkspaces,
        sessions: data.settings?.mainPageSessionKeys,
      }
    }).toEqual({
      projects: initialProjects.filter(workspace => workspace !== linkedWorkspace),
      sessions: expect.not.arrayContaining([linkedSessionHandle]),
    })

    const permanentWorkspace = path.join(workspaceRoot, 'base-repo-farming-fork-20260718-140000')
    execFileSync('git', ['worktree', 'add', permanentWorkspace, 'HEAD'], { cwd: repo, stdio: 'ignore' })
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', permanentWorkspace)
    const permanentProject = page.getByTestId('code-project-group').filter({ hasText: 'base-repo-farming-fork-20260718-140000' })
    await expect(permanentProject).toHaveCount(1)
    await openProjectActions(permanentProject)
    const permanentDelete = page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Permanently Delete Worktree' })
    await expect(permanentDelete).toHaveClass(/danger/)
    await expect(permanentDelete.locator('svg')).toHaveCount(1)
    await permanentDelete.click()
    await expect(page.getByTestId('code-delete-worktree-dialog')).toBeVisible()
    await page.getByTestId('code-delete-worktree-dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByTestId('code-delete-worktree-dialog')).toBeHidden()

    await openProjectActions(permanentProject)
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Permanently Delete Worktree' }).click()
    await page.getByTestId('code-delete-worktree-dialog').getByRole('button', { name: 'Permanently Delete' }).click()
    await expect(permanentProject).toHaveCount(0)
    expect(fs.existsSync(permanentWorkspace)).toBeFalsy()
  })

  test('keeps project files as a collapsible project-level section', async ({ page }) => {
    test.setTimeout(120_000)
    const workspaceRequests: Array<{ operation: string; path: string }> = []
    await interceptWorkspaceRequests(page, request => {
      workspaceRequests.push({
        operation: request.operation,
        path: 'path' in request ? request.path ?? '' : '',
      })
    })
    await mockCodexSessions(page)
    const shortWorkspaceRoot = path.join('/tmp', `farming-files-${process.pid}`)
    fs.rmSync(shortWorkspaceRoot, { recursive: true, force: true })
    const childWorkspace = path.join(shortWorkspaceRoot, 'child-files')
    const deepInnerWorkspace = path.join(childWorkspace, 'deep', 'nested', 'inner')
    const requestDedupeWorkspace = path.join(childWorkspace, 'request-dedupe')
    const directorySearchWorkspace = path.join(childWorkspace, 'poem')
    const nestedDirectorySearchWorkspace = path.join(childWorkspace, 'reference', 'poem')
    fs.mkdirSync(deepInnerWorkspace, { recursive: true })
    fs.mkdirSync(requestDedupeWorkspace, { recursive: true })
    fs.mkdirSync(directorySearchWorkspace, { recursive: true })
    fs.mkdirSync(nestedDirectorySearchWorkspace, { recursive: true })
    const readmePath = path.join(childWorkspace, 'README.md')
    fs.writeFileSync(
      readmePath,
      [
        '# Child files',
        'plain context line',
        'search-target-omega',
        'jump-target-line',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(path.join(childWorkspace, 'rename-me.txt'), 'rename me\n')
    fs.writeFileSync(path.join(childWorkspace, 'delete-me.txt'), 'delete me\n')
    fs.writeFileSync(path.join(childWorkspace, 'query.sql'), 'select 1;\n')
    fs.writeFileSync(path.join(childWorkspace, 'analysis.ipynb'), '{}\n')
    fs.writeFileSync(path.join(childWorkspace, 'binary.bin'), Buffer.from([0, 1, 2, 3, 0]))
    fs.writeFileSync(path.join(childWorkspace, 'large.log'), `${'large text line\n'.repeat(160_000)}`)
    fs.writeFileSync(path.join(requestDedupeWorkspace, 'first.txt'), 'first\n')
    fs.writeFileSync(path.join(requestDedupeWorkspace, 'second.txt'), 'second\n')
    fs.writeFileSync(path.join(directorySearchWorkspace, 'collection.zip'), 'zip payload\n')
    fs.writeFileSync(path.join(childWorkspace, 'reference', 'notes.txt'), 'reference notes\n')
    fs.writeFileSync(path.join(nestedDirectorySearchWorkspace, 'hidden.txt'), 'hidden poem\n')
    fs.writeFileSync(path.join(childWorkspace, 'preview.png'), Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgF/2l2fLwAAAABJRU5ErkJggg==',
      'base64',
    ))
    fs.writeFileSync(
      path.join(childWorkspace, 'icon.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12"/></svg>\n',
    )
    fs.mkdirSync(path.join(childWorkspace, 'site', 'assets'), { recursive: true })
    fs.writeFileSync(
      path.join(childWorkspace, 'site', 'index.html'),
      [
        '<!doctype html>',
        '<html><head><link rel="stylesheet" href="assets/site.css"></head>',
        '<body><h1>HTML preview</h1><script>document.body.dataset.scriptRan = "yes"</script></body></html>',
        '',
      ].join('\n'),
    )
    fs.writeFileSync(path.join(childWorkspace, 'site', 'assets', 'site.css'), 'h1 { color: rgb(4, 5, 6); }\n')
    execFileSync('git', ['init'], { cwd: childWorkspace, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.test'], { cwd: childWorkspace })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: childWorkspace })
    execFileSync('git', ['add', 'README.md'], { cwd: childWorkspace, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', '[to #41644075] Seed README blame'], { cwd: childWorkspace, stdio: 'ignore' })
    fs.writeFileSync(
      path.join(deepInnerWorkspace, 'blame-multi.py'),
      ['print("alpha")', 'print("beta")', ''].join('\n'),
    )
    execFileSync('git', ['add', 'deep/nested/inner/blame-multi.py'], { cwd: childWorkspace, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'Seed multi blame'], { cwd: childWorkspace, stdio: 'ignore' })
    fs.writeFileSync(
      path.join(deepInnerWorkspace, 'blame-multi.py'),
      ['print("alpha")', 'print("gamma")', ''].join('\n'),
    )
    execFileSync('git', ['add', 'deep/nested/inner/blame-multi.py'], { cwd: childWorkspace, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'Change multi blame line'], { cwd: childWorkspace, stdio: 'ignore' })
    for (let index = 0; index < 40; index += 1) {
      fs.writeFileSync(
        path.join(deepInnerWorkspace, `file-${String(index).padStart(2, '0')}.txt`),
        `deep file ${index}\n`,
      )
    }

    await openFarming(page)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(0)

    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', childWorkspace)

    const projectGroups = page.getByTestId('code-project-group')
    const mainProject = projectGroups.filter({ hasText: 'Main Agent' })
    const childProject = projectGroups.filter({ hasText: 'child-files' })
    await expect(mainProject).toHaveCount(0)
    await expect(childProject).toHaveCount(1, { timeout: 30_000 })
    const childFiles = childProject.getByTestId('code-files-section')
    await expect(childFiles).toHaveCount(1)
    const childProjectTitle = childProject.getByTestId('code-project-title')
    const childAgentRow = childProject.getByTestId('code-agent-row')
    const childAgentId = await childAgentRow.getAttribute('data-agent-id')
    if (!childAgentId) {
      throw new Error('Child agent row is missing data-agent-id')
    }
    const currentChildAgentItem = () => childProject.locator(`[data-testid="code-agent-row"][data-agent-id="${childAgentId}"], [data-testid="code-project-agent-compact"][data-agent-id="${childAgentId}"]`)
    const filesTitle = childFiles.locator('.code-files-title').first()
    const childProjectTitleText = childProjectTitle.locator('.code-project-title-name')
    const filesTitleText = filesTitle.locator('span:last-child')
    const projectTitleBox = await childProjectTitle.boundingBox()
    const projectTitleTextBox = await childProjectTitleText.boundingBox()
    const agentRowBox = await childAgentRow.boundingBox()
    const filesSectionBox = await childFiles.boundingBox()
    const filesTitleBox = await filesTitle.boundingBox()
    const filesTitleTextBox = await filesTitleText.boundingBox()
    if (!projectTitleBox || !projectTitleTextBox || !agentRowBox || !filesSectionBox || !filesTitleBox || !filesTitleTextBox) {
      throw new Error('Project files layout boxes are missing')
	    }
	    expect(filesSectionBox.x).toBeGreaterThan(projectTitleBox.x)
	    expect(filesSectionBox.x).toBeLessThanOrEqual(agentRowBox.x)
	    expect(filesTitleBox.x).toBeGreaterThan(projectTitleBox.x)
    expect(filesTitleTextBox.x).toBeGreaterThan(projectTitleTextBox.x + 4)

    await expect(filesTitle).toHaveAttribute('aria-expanded', 'false')
    await expect(childProject.getByTestId('code-open-editors')).toHaveCount(0)
    await expect(childFiles.getByPlaceholder('Search or path:line')).toHaveCount(0)
    await expect(childFiles.getByTestId('code-file-row')).toHaveCount(0)

    await writeTerminalFixture(page, childAgentId, '$ npm test\r\nREADME.md:4:1 failed\r\n$ ')
    const pathRows = await terminalRows(page, childAgentId)
    const terminalPathRow = pathRows.findIndex(row => row.includes('README.md:4:1'))
    const terminalPathCol = terminalPathRow >= 0 ? pathRows[terminalPathRow].indexOf('README.md') + 2 : -1
    if (terminalPathRow < 0 || terminalPathCol < 0) {
      throw new Error(`Terminal path fixture row is missing: ${JSON.stringify(pathRows)}`)
    }
    const terminalPathCell = await page.evaluate(({ agentId, col, row }) => {
      return window.__farmingTerminalTest?.getCellCenter(agentId, col, row) ?? null
    }, { agentId: childAgentId, col: terminalPathCol, row: terminalPathRow })
    if (!terminalPathCell) {
      throw new Error('Terminal path fixture cell is missing')
    }
    await expect.poll(async () => page.evaluate(({ agentId, col, row }) => (
      window.__farmingTerminalTest?.getPathAtCell(agentId, col, row)?.path ?? null
    ), { agentId: childAgentId, col: terminalPathCol, row: terminalPathRow })).toBe('README.md')
    await page.mouse.click(terminalPathCell.x, terminalPathCell.y)
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('README.md')
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'README.md' })).toHaveCount(1)
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 4, column: 1 })
    const openEditors = childProject.getByTestId('code-open-editors')
    await expect(openEditors).toBeVisible()
    const openEditorsTitle = openEditors.locator('.code-open-editors-title')
    await expect(openEditorsTitle).toHaveAttribute('aria-expanded', 'false')
    await expect(openEditors.getByTestId('code-open-editor-row')).toHaveCount(0)
    // Opening a file may reveal it by scrolling the shared Project list. Check
    // section order at the top, using one current layout snapshot rather than
    // comparing sticky summaries with an Agent position captured before opening.
    await childProject.evaluate(element => {
      const scroller = element.closest<HTMLElement>('.code-project-list')
      if (scroller) scroller.scrollTop = 0
    })
    await expect.poll(() => childProject.evaluate(element => {
      const agent = element.querySelector('[data-testid="code-agent-row"]')?.getBoundingClientRect()
      const editors = element.querySelector('.code-open-editors-title')?.getBoundingClientRect()
      const files = element.querySelector('.code-files-title')?.getBoundingClientRect()
      return Boolean(agent && editors && files && editors.top >= agent.bottom && files.top >= editors.bottom)
    })).toBe(true)
    await openEditorsTitle.click()
    await expect(openEditorsTitle).toHaveAttribute('aria-expanded', 'true')
    const readmeOpenEditorRow = openEditors.getByTestId('code-open-editor-row').filter({ hasText: 'README.md' })
    await expect(readmeOpenEditorRow).toBeVisible()
    const openEditorActions = readmeOpenEditorRow.locator('.code-open-editor-actions')
    const openEditorMain = readmeOpenEditorRow.locator('.code-open-editor-main')
    await expect(openEditorActions).toHaveCSS('opacity', '0')
    const openEditorMainBoxBeforeHover = await openEditorMain.boundingBox()
    await readmeOpenEditorRow.hover()
    await expect(openEditorActions).toHaveCSS('opacity', '1')
    const openEditorMainBoxAfterHover = await openEditorMain.boundingBox()
    if (!openEditorMainBoxBeforeHover || !openEditorMainBoxAfterHover) {
      throw new Error('Open Editor row must have measurable bounds')
    }
    expect(Math.abs(openEditorMainBoxAfterHover.width - openEditorMainBoxBeforeHover.width)).toBeLessThan(1)
	    await page.getByTestId('code-file-editor-back').click()
	    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
	    const projectScrollTopBeforeOpenEditorSelect = await childProject.evaluate(element => {
	      const scroller = element.closest('.code-project-list') as HTMLElement | null
	      return scroller?.scrollTop ?? 0
	    })
	    await readmeOpenEditorRow.getByRole('button').first().click()
	    await expect(page.getByTestId('code-file-editor')).toBeVisible()
	    await expect(activeFileTabName(page)).toHaveText('README.md')
	    await expect(openEditorsTitle).toHaveAttribute('aria-expanded', 'true')
	    const projectScrollTopAfterOpenEditorSelect = await childProject.evaluate(element => {
	      const scroller = element.closest('.code-project-list') as HTMLElement | null
	      return scroller?.scrollTop ?? 0
	    })
	    expect(Math.abs(projectScrollTopAfterOpenEditorSelect - projectScrollTopBeforeOpenEditorSelect)).toBeLessThanOrEqual(4)

	    await page.getByTestId('code-file-editor-back').click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    const absoluteReadmePath = path.join(childWorkspace, 'README.md')
    await writeTerminalFixture(page, childAgentId, `$ eslint\r\n${absoluteReadmePath}:3:1 failed\r\n$ `)
    const absolutePathRows = await terminalRows(page, childAgentId)
    const absolutePathHit = absolutePathRows
      .map((row, rowIndex) => {
        const match = /[A-Za-z.]*md:3:1/.exec(row)
        return match ? { row: rowIndex, col: match.index + Math.min(2, Math.max(0, match[0].length - 1)) } : null
      })
      .find((hit): hit is { row: number; col: number } => Boolean(hit))
    if (!absolutePathHit) {
      throw new Error(`Absolute terminal path fixture row is missing: ${JSON.stringify(absolutePathRows)}`)
    }
    const absolutePathCell = await page.evaluate(({ agentId, col, row }) => {
      return window.__farmingTerminalTest?.getCellCenter(agentId, col, row) ?? null
    }, { agentId: childAgentId, col: absolutePathHit.col, row: absolutePathHit.row })
    if (!absolutePathCell) {
      throw new Error('Absolute terminal path fixture cell is missing')
    }
    await expect.poll(async () => page.evaluate(({ agentId, col, row }) => (
      window.__farmingTerminalTest?.getPathAtCell(agentId, col, row)?.path ?? null
    ), { agentId: childAgentId, col: absolutePathHit.col, row: absolutePathHit.row })).toContain('README.md')
    await page.mouse.click(absolutePathCell.x, absolutePathCell.y)
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('README.md')
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'README.md' })).toHaveCount(1)
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 3, column: 1 })

    await page.getByTestId('code-file-editor-back').click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    const reviewUrl = 'https://code.example.test/maxcompute/odps_src/codereview/28643213'
    await page.evaluate(() => {
      ;(window as any).__originalOpenForTerminalUrlTest = window.open
      ;(window as any).__openedTerminalUrls = []
      window.open = ((url?: string | URL) => {
        ;(window as any).__openedTerminalUrls.push(String(url ?? ''))
        return null
      }) as typeof window.open
    })
    await writeTerminalFixture(page, childAgentId, `$ echo link\r\n(${reviewUrl})\r\n$ `)
    const findParsedReviewUrlHit = async () => {
      const reviewRows = await terminalRows(page, childAgentId)
      for (let rowIndex = 0; rowIndex < reviewRows.length; rowIndex += 1) {
        const row = reviewRows[rowIndex] || ''
        for (const fragment of ['https://', 'code.example.test', 'odps_src', 'codereview/28643213']) {
          const col = row.indexOf(fragment)
          if (col < 0) continue
          const parsed = await page.evaluate(({ id, x, y }) => {
            return window.__farmingTerminalTest?.getUrlAtCell(id, x, y) ?? null
          }, { id: childAgentId, x: col + Math.min(2, fragment.length - 1), y: rowIndex })
          if (parsed === reviewUrl) {
            return { row: rowIndex, col: col + Math.min(2, fragment.length - 1) }
          }
        }
      }
      return null
    }
    await expect.poll(async () => Boolean(await findParsedReviewUrlHit())).toBe(true)
    const reviewHit = await findParsedReviewUrlHit()
    if (!reviewHit) {
      const reviewRows = await terminalRows(page, childAgentId)
      throw new Error(`Terminal URL fixture row is missing: ${JSON.stringify(reviewRows)}`)
    }
    const reviewUrlCell = await page.evaluate(({ agentId, col, row }) => {
      return window.__farmingTerminalTest?.getCellCenter(agentId, col, row) ?? null
    }, { agentId: childAgentId, col: reviewHit.col, row: reviewHit.row })
    if (!reviewUrlCell) {
      throw new Error('Terminal URL fixture cell is missing')
    }
    await page.mouse.move(reviewUrlCell.x, reviewUrlCell.y)
    await expect.poll(() => page.evaluate(
      id => window.__farmingTerminalTest?.getBufferDiagnostics(id)?.renderer,
      childAgentId,
    )).toBe('webgl')
    await page.mouse.click(reviewUrlCell.x, reviewUrlCell.y)
    await expect.poll(async () => page.evaluate(() => (window as any).__openedTerminalUrls ?? [])).toHaveLength(0)
    await modifierClick(page, childAgentId, reviewUrlCell.x, reviewUrlCell.y)
    await expect.poll(async () => page.evaluate(() => (window as any).__openedTerminalUrls ?? [])).toContain(reviewUrl)
    await page.evaluate(() => {
      window.open = (window as any).__originalOpenForTerminalUrlTest
    })
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()

    if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
      await filesTitle.click()
    }
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    const fileSearchInput = childFiles.getByPlaceholder('Search or path:line')
    const requestDedupeRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="request-dedupe"]')
    await expect(requestDedupeRow).toBeVisible()
    await requestDedupeRow.click()
    await expect(requestDedupeRow).toHaveAttribute('aria-expanded', 'true')
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path="request-dedupe/first.txt"]')).toBeVisible()
    const directoryReads = () => workspaceRequests.filter(request => (
      request.operation === 'tree' && request.path === 'request-dedupe'
    ))
    expect(directoryReads()).toHaveLength(1)
    await requestDedupeRow.click()
    await expect(requestDedupeRow).toHaveAttribute('aria-expanded', 'false')
    expect(directoryReads()).toHaveLength(1)
    await requestDedupeRow.click()
    await expect(requestDedupeRow).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(directoryReads).toHaveLength(2)
    await openFileSearch(childFiles)
    await fileSearchInput.fill('poem')
    const folderSearchResults = page.getByTestId('code-file-search-results')
    const poemDirectoryResult = folderSearchResults.locator('.code-file-search-result[title="poem"]')
    await expect(poemDirectoryResult).toBeVisible()
    await expect(poemDirectoryResult).toContainText('Folder')
    await expect(folderSearchResults.locator('.code-file-search-result[title="poem/collection.zip:1"]')).toHaveCount(0)
    await poemDirectoryResult.click()
    await expect(fileSearchInput).toHaveCount(0)
    const poemRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="poem"]')
    await expect(poemRow).toBeVisible()
    await expect(poemRow).toHaveAttribute('aria-expanded', 'true')
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path="poem/collection.zip"]')).toBeVisible()
    await openFileSearch(childFiles)
    await fileSearchInput.fill('reference/poem')
    const nestedPoemDirectoryResult = folderSearchResults.locator('.code-file-search-result[title="reference/poem"]')
    await expect(nestedPoemDirectoryResult).toBeVisible()
    await expect(nestedPoemDirectoryResult).toContainText('Folder')
    await nestedPoemDirectoryResult.click()
    await expect(fileSearchInput).toHaveCount(0)
    const referenceRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="reference"]')
    await expect(referenceRow).toBeVisible()
    await expect(referenceRow).toHaveAttribute('aria-expanded', 'true')
    const nestedPoemRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="reference/poem"]')
    await expect(nestedPoemRow).toBeVisible()
    await expect(nestedPoemRow).toHaveAttribute('aria-expanded', 'true')
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path="reference/poem/hidden.txt"]')).toBeVisible()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'collection.zip' })).toHaveCount(0)
    await nestedPoemRow.click()
    await expect(nestedPoemRow).toHaveAttribute('aria-expanded', 'false')
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path="reference/poem/hidden.txt"]')).toHaveCount(0)
    await writeTerminalFixture(page, childAgentId, '$ ls reference/poem\r\nreference/poem\r\n$ ')
    const directoryPathRows = await terminalRows(page, childAgentId)
    const directoryPathRow = directoryPathRows.findIndex(row => row.includes('reference/poem'))
    const directoryPathCol = directoryPathRow >= 0 ? directoryPathRows[directoryPathRow].indexOf('reference/poem') + 2 : -1
    if (directoryPathRow < 0 || directoryPathCol < 0) {
      throw new Error(`Terminal directory path fixture row is missing: ${JSON.stringify(directoryPathRows)}`)
    }
    const directoryPathCell = await page.evaluate(({ agentId, col, row }) => {
      return window.__farmingTerminalTest?.getCellCenter(agentId, col, row) ?? null
    }, { agentId: childAgentId, col: directoryPathCol, row: directoryPathRow })
    if (!directoryPathCell) {
      throw new Error('Terminal directory path fixture cell is missing')
    }
    await expect.poll(async () => page.evaluate(({ agentId, col, row }) => (
      window.__farmingTerminalTest?.getPathAtCell(agentId, col, row)?.path ?? null
    ), { agentId: childAgentId, col: directoryPathCol, row: directoryPathRow })).toBe('reference/poem')
    await page.mouse.click(directoryPathCell.x, directoryPathCell.y)
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'hidden.txt' })).toHaveCount(0)
    await expect(nestedPoemRow).toBeVisible()
    await expect(nestedPoemRow).toHaveAttribute('aria-expanded', 'true')
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path="reference/poem/hidden.txt"]')).toBeVisible()
    const deepRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="deep"]')
    const fileTree = childFiles.locator('.code-file-tree')
    await expect(deepRow).toBeVisible()
    await expect(deepRow.locator('.code-file-name')).toHaveText('deep')
    const sqlIconSrc = await childFiles
      .locator('[data-testid="code-file-row"][data-file-path="query.sql"] .code-file-type-icon.file')
      .getAttribute('src')
    const notebookIconSrc = await childFiles
      .locator('[data-testid="code-file-row"][data-file-path="analysis.ipynb"] .code-file-type-icon.file')
      .getAttribute('src')
    expect(sqlIconSrc).toContain('/vendor/material-icons/database.svg')
    expect(notebookIconSrc).toContain('/vendor/material-icons/jupyter.svg')
    const previewRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="preview.png"]')
    await previewRow.dblclick()
    await expect(activeFileTabName(page)).toHaveText('preview.png')
    await expect(page.getByTestId('code-file-preview-panel')).toBeVisible()
    await expect(page.getByTestId('code-file-image-preview')).toHaveAttribute('src', /\/api\/files\/raw\?.*path=preview\.png/)
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Open File Diff' })).toHaveCount(0)
    const svgRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="icon.svg"]')
    await svgRow.dblclick()
    await expect(activeFileTabName(page)).toHaveText('icon.svg')
    await expect(page.getByTestId('code-file-preview-panel')).toBeVisible()
    await expect(page.getByTestId('code-file-image-preview')).toHaveAttribute('src', /\/api\/files\/raw\?.*path=icon\.svg/)
    await page.getByRole('button', { name: 'Show source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    await page.getByRole('button', { name: 'Open preview' }).click()
    await expect(page.getByTestId('code-file-preview-panel')).toBeVisible()
    await expect(page.getByTestId('code-file-image-preview')).toHaveAttribute('src', /\/api\/files\/raw\?.*path=icon\.svg/)
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    await page.getByRole('button', { name: 'Show source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    const siteRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="site"]')
    await siteRow.click()
    const htmlRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="site/index.html"]')
    await htmlRow.dblclick()
    await expect(activeFileTabName(page)).toHaveText('index.html')
    const htmlPreview = page.getByTestId('code-file-html-preview')
    await expect(htmlPreview).toBeVisible()
    const htmlFrame = page.frameLocator('[data-testid="code-file-html-preview"]')
    await expect(htmlFrame.locator('h1')).toHaveText('HTML preview')
    await expect.poll(() => htmlFrame.locator('h1').evaluate(element => getComputedStyle(element).color)).toBe('rgb(4, 5, 6)')
    await expect(htmlFrame.locator('body')).not.toHaveAttribute('data-script-ran', 'yes')
    await page.getByRole('button', { name: 'Show source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await expect.poll(() => workspaceRequests.filter(request => request.operation === 'delete-preview').length).toBeGreaterThan(0)
    await page.evaluate(() => {
      if (!window.__farmingFileEditorTest?.insertText('<p id="draft-preview">Draft update</p>')) {
        throw new Error('Failed to update HTML draft')
      }
    })
    await page.getByRole('button', { name: 'Open preview' }).click()
    await expect(page.getByTestId('code-file-html-preview')).toBeVisible()
    await expect(page.frameLocator('[data-testid="code-file-html-preview"]').locator('#draft-preview')).toHaveText('Draft update')
    const binaryRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="binary.bin"]')
    await binaryRow.dblclick()
    await expect(activeFileTabName(page)).toHaveText('binary.bin')
    await expect(page.getByTestId('code-file-preview-panel')).toBeVisible()
    await expect(page.getByTestId('code-file-metadata-preview-icon')).toBeVisible()
    await expect(childFiles.getByTestId('code-file-open-error')).toHaveCount(0)
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    const largeRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="large.log"]')
    await largeRow.dblclick()
    await expect(activeFileTabName(page)).toHaveText('large.log')
    await expect(page.getByTestId('code-file-preview-panel')).toHaveCount(0)
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await expect(page.getByTestId('code-file-large-text-alert')).toHaveText('This large file is shown completely in read-only mode.')
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toContain('large text line')
    await expect(childFiles.getByTestId('code-file-open-error')).toHaveCount(0)
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 1, column: 1 })
    await expect.poll(async () => childFiles.locator('.code-file-tree-viewport').evaluate(viewport => {
      const tree = viewport.querySelector<HTMLElement>('.code-file-tree')
      const treeWindow = viewport.querySelector<HTMLElement>('.code-file-tree-window')
      if (!tree || !treeWindow) return false
      const rowCount = viewport.querySelectorAll('[data-testid="code-file-row"]').length
      const visibleRowCount = Number(viewport.dataset.visibleRowCount)
      const treeStyle = getComputedStyle(tree)
      const viewportStyle = getComputedStyle(viewport)
      const maximumMountedRows = Math.ceil(treeWindow.clientHeight / 24) + 12
      const mountedRow = viewport.querySelector<HTMLElement>('[data-testid="code-file-row"]')
      // The outer Project scroller is the only scroll surface on the path from
      // a mounted row upward; the virtualizer DOM must not add a second one.
      const scrollSurfaces: string[] = []
      for (let ancestor = mountedRow?.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const overflowY = getComputedStyle(ancestor).overflowY
        if (overflowY === 'auto' || overflowY === 'scroll') {
          scrollSurfaces.push(ancestor.className)
        }
        if (ancestor.classList.contains('code-project-list')) break
      }
      return rowCount > 0 && Number.isFinite(visibleRowCount) &&
        treeStyle.overflowY === 'visible' &&
        treeStyle.transform === 'none' &&
        tree.scrollTop === 0 &&
        viewportStyle.overflowY === 'visible' &&
        viewport.scrollHeight <= viewport.clientHeight + 1 &&
        Math.abs(tree.clientHeight - treeWindow.clientHeight) <= 1 &&
        Math.abs(viewport.clientHeight - visibleRowCount * 24) <= 4 &&
        treeWindow.clientHeight <= viewport.clientHeight &&
        rowCount <= maximumMountedRows &&
        scrollSurfaces.length === 1 &&
        scrollSurfaces[0]?.includes('code-project-list') === true
    })).toBe(true)
    fs.writeFileSync(
      path.join(deepInnerWorkspace, 'file-00.txt'),
      `deep file watch ${Date.now()}\n`,
    )

    await currentChildAgentItem().focus()
    await page.keyboard.press('Control+P')
    await expect(fileSearchInput).toBeFocused()
    await openFileSearch(childFiles)
    await fileSearchInput.fill('search-target-omega')
    await page.keyboard.press('Escape')
    await expect(fileSearchInput).toHaveValue('search-target-omega')
    await page.keyboard.press('Escape')
    await expect(fileSearchInput).toHaveCount(0)
    await expect(childFiles.getByTestId('code-files-search-toggle')).toBeFocused()
    await page.keyboard.press('Control+P')
    await expect(fileSearchInput).toBeVisible()
    await fileSearchInput.click()
    await openFileSearch(childFiles)
    await fileSearchInput.fill('README.md:4')
    await expect(fileSearchInput).toHaveValue('README.md:4')
    const readmeJumpResult = page.getByTestId('code-file-search-results').locator('.code-file-search-result.jump')
    await expect(readmeJumpResult).toBeVisible()
    await readmeJumpResult.click()
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('README.md')
    await expect(page.getByRole('button', { name: 'Show Markdown source' })).toBeVisible()
    await page.getByRole('button', { name: 'Show Markdown source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 4, column: 1 })
    await page.getByTestId('code-file-monaco').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+P' : 'Control+P')
    await expect(fileSearchInput).toBeFocused()
    await expect(page.getByTestId('code-file-blame-panel')).toHaveCount(0)
    fs.mkdirSync(path.join(childWorkspace, '.idea'), { recursive: true })
    fs.writeFileSync(path.join(childWorkspace, '.idea', 'vcs.xml'), `
      <project version="4">
        <component name="IssueNavigationConfiguration">
          <option name="links"><list><IssueNavigationLink>
            <option name="issueRegexp" value="[a-z]+\\s*#(\\d+)" />
            <option name="linkRegexp" value="https://issues.example.test/workitem/$1" />
          </IssueNavigationLink></list></option>
        </component>
      </project>
    `)
    const editorContextMenu = page.getByTestId('code-editor-context-menu')
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Annotate with Blame' }).click({ timeout: 5_000 })
    const inlineBlame = page.locator('.code-file-inline-blame')
    await expect(inlineBlame).toHaveCount(4)
    await expect(inlineBlame.nth(0)).toContainText('Farming E2E')
    await inlineBlame.nth(0).click()
    const blameDetail = page.getByTestId('code-file-blame-detail')
    await expect(blameDetail).toContainText('Seed README blame')
    await expect(blameDetail.getByRole('link', { name: 'to #41644075' })).toHaveAttribute(
      'href',
      'https://issues.example.test/workitem/41644075',
    )
    fs.rmSync(path.join(childWorkspace, '.idea'), { recursive: true, force: true })
    await expect(childFiles.locator('[data-testid="code-file-row"][data-file-path=".idea"]')).toHaveCount(0)
    await expect(blameDetail.getByText('Farming E2E', { exact: true })).toBeVisible()
    await expect(blameDetail.getByRole('button', { name: 'Close blame details' })).toBeVisible()
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    await page.evaluate(() => {
      const ok = window.__farmingFileEditorTest?.insertText('\nlocal unsaved edit')
      if (!ok) throw new Error('Failed to dirty README.md before conflict save')
    })
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? ''))
      .toContain('local unsaved edit')
    fs.writeFileSync(
      path.join(childWorkspace, 'README.md'),
      [
        '# Child files',
        'plain context line',
        'search-target-omega',
        'jump-target-line',
        'blame reload refresh marker',
        '',
      ].join('\n'),
    )
    const changedTime = new Date(Date.now() + 2000)
    fs.utimesSync(readmePath, changedTime, changedTime)
    await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible()
    const saveRequestCount = workspaceRequests.filter(request => (
      request.operation === 'save-file' && request.path === 'README.md'
    )).length
    await page.getByRole('button', { name: 'Save file' }).click()
    await expect.poll(() => workspaceRequests.filter(request => (
      request.operation === 'save-file' && request.path === 'README.md'
    )).length).toBe(saveRequestCount + 1)
    await expect(page.getByTestId('code-file-editor').getByTitle('Changed on disk')).toBeVisible()
    const reloadRequestCount = workspaceRequests.filter(request => (
      request.operation === 'read-file' && request.path === 'README.md'
    )).length
    await page.getByRole('button', { name: 'Reload file' }).click()
    // A delayed watch event may issue its own authoritative read after the
    // manual reload starts; user-visible convergence, not an exact transport
    // count across those independent owners, is the contract.
    await expect.poll(() => workspaceRequests.filter(request => (
      request.operation === 'read-file' && request.path === 'README.md'
    )).length).toBeGreaterThanOrEqual(reloadRequestCount + 1)
    await expect(page.getByTestId('code-file-editor').getByTitle('Changed on disk')).toHaveCount(0)
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? ''))
      .toContain('blame reload refresh marker')
    await expect(page.locator('.code-file-inline-blame.uncommitted')).toBeVisible()
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Hide Blame' }).click()
    await expect(page.locator('.code-file-inline-blame')).toHaveCount(0)

    await openFileSearch(childFiles)
    await fileSearchInput.fill('deep/nested/inner/blame-multi.py:1')
    await fileSearchInput.press('Enter')
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('blame-multi.py')
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 1, column: 1 })
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Annotate with Blame' }).click({ timeout: 5_000 })
    const multiInlineBlame = page.locator('.code-file-inline-blame')
    await expect(multiInlineBlame).toHaveCount(2)
    await expect(multiInlineBlame.nth(0)).toContainText('Farming E2E')
    await expect(multiInlineBlame.nth(1)).toContainText('Farming E2E')
    await multiInlineBlame.nth(1).click()
    await expect(blameDetail).toContainText('Change multi blame line')
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 2, column: 1 })
    await expect(page.getByTestId('code-file-editor-statusbar')).toHaveCount(0)
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Hide Blame' }).click()
    await expect(page.locator('.code-file-inline-blame')).toHaveCount(0)

    await openFileSearch(childFiles)
    await fileSearchInput.fill('search-target-omega')
    const searchResult = page.getByTestId('code-file-search-results').locator('.code-file-search-result[title="README.md:3"]')
    await expect(searchResult).toBeVisible()
    await searchResult.click()
    await expect.poll(async () => (await fileEditorPosition(page)).lineNumber).toBe(3)
    const shortcutSaveMarker = `shortcut-save-${Date.now()}`
    await page.getByTestId('code-file-monaco').click({ position: { x: 80, y: 130 } })
    await page.evaluate((marker) => {
      const editor = window.__farmingFileEditorTest
      if (!editor?.focus() || !editor.insertText(`\n${marker}`)) {
        throw new Error('Failed to insert Monaco test text')
      }
    }, shortcutSaveMarker)
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getValue() ?? '')).toContain(shortcutSaveMarker)
    await expect(page.getByRole('button', { name: 'Open File Diff' })).toBeVisible()
    await expect(page.getByTestId('code-file-diff-view')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible()
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 220, y: 130 } })
    await expect(editorContextMenu).toBeVisible()
    await expect(editorContextMenu.getByRole('menuitem', { name: 'Cut' })).toBeVisible()
    await expect(editorContextMenu.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
    await expect(editorContextMenu.getByRole('menuitem', { name: 'Paste' })).toBeVisible()
    await expect(editorContextMenu.getByRole('menuitem', { name: 'Select All' })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Save file' }).click()
    await expect(page.getByRole('button', { name: 'Save file' })).toHaveCount(0)
    await expect.poll(() => fs.readFileSync(path.join(childWorkspace, 'README.md'), 'utf8')).toContain(shortcutSaveMarker)
    await page.evaluate(() => {
      if (!window.__farmingFileEditorTest?.undo()) {
        throw new Error('Failed to trigger Monaco undo after save')
      }
    })
    await expect.poll(async () => page.evaluate((marker) => {
      return window.__farmingFileEditorTest?.getValue().includes(marker) ?? true
    }, shortcutSaveMarker)).toBe(false)
    await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible()
    await page.getByRole('button', { name: 'Save file' }).click()
    await expect(page.getByRole('button', { name: 'Save file' })).toHaveCount(0)
    await expect.poll(() => fs.readFileSync(path.join(childWorkspace, 'README.md'), 'utf8')).not.toContain(shortcutSaveMarker)
    await page.getByRole('button', { name: 'Open File Diff' }).click()
    await page.getByRole('menuitemradio', { name: 'Inline diff', exact: true }).click()
    await expect(page.getByTestId('code-file-diff-view')).toBeVisible()
    await expect(page.getByTestId('code-file-diff-monaco')).toBeVisible()
    await page.getByTestId('code-file-diff-view').getByRole('button', { name: 'Close diff' }).click()
    await expect(page.getByTestId('code-file-diff-view')).toHaveCount(0)
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'false')
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    // Files retains the scrolled tree position across collapse. Reveal the open
    // file before asserting a root row in the virtualized viewport.
    await page.getByTestId('code-file-editor-reveal').click()
    const readmeRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="README.md"]')
    await expect(readmeRow).toBeVisible()
    await expect(readmeRow).toHaveClass(/active/)
    const queryRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="query.sql"]')
    await queryRow.click()
    await expect(activeFileTabName(page)).toHaveText('query.sql')
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'query.sql' })).toHaveCount(1)
    await page.getByTestId('code-file-editor').getByRole('button', { name: 'Close query.sql' }).click()
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'query.sql' })).toHaveCount(0)
    await page.keyboard.press('Control+Shift+T')
    await expect(activeFileTabName(page)).toHaveText('query.sql')
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'query.sql' })).toHaveCount(1)
    // Revealing the reopened query can unmount this offscreen virtual row.
    // Scroll the owning Project surface before testing single-click preview.
    await fileTree.evaluate(tree => {
      const scroller = tree.closest<HTMLElement>('.code-project-list')
      if (!scroller) throw new Error('Project file scroller is missing')
      scroller.scrollTop += tree.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    })
    await childFiles.locator('[data-testid="code-file-row"][data-file-path="deep/nested/inner/file-00.txt"]').click()
    await expect(activeFileTabName(page)).toHaveText('file-00.txt')
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'query.sql' })).toHaveCount(0)
    await expect(page.getByTestId('code-file-editor').getByRole('tab').filter({ hasText: 'README.md' })).toHaveCount(1)

    await openFileSearch(childFiles)
    await fileSearchInput.fill('')
    await fileTree.evaluate(element => {
      element.scrollTop = 0
      element.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
    const loadedDeepRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="deep/nested/inner"]')
    await expect(loadedDeepRow).toBeVisible()
    await expect(loadedDeepRow.locator('.code-file-name')).toHaveText('deep/nested/inner')
    await loadedDeepRow.dispatchEvent('contextmenu', {
      button: 2,
      buttons: 2,
      clientX: 160,
      clientY: 240,
    })
    await expect(page.getByTestId('code-file-context-menu')).toBeVisible()
    await expect(page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'New File' })).not.toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-file-context-menu')).toBeHidden()
    await loadedDeepRow.dispatchEvent('contextmenu', {
      button: 2,
      buttons: 2,
      clientX: 160,
      clientY: 240,
    })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Rename' }).dispatchEvent('click')
    await expect(page.getByTestId('code-file-operation-dialog')).toHaveCount(0)
    await expect(loadedDeepRow.getByTestId('code-file-inline-operation')).toBeVisible()
    const deepOperationInput = loadedDeepRow.getByTestId('code-file-operation-input')
    await expect(deepOperationInput).toBeFocused()
    await deepOperationInput.press('Escape')
    await expect(loadedDeepRow.getByTestId('code-file-inline-operation')).toHaveCount(0)
    await expect(loadedDeepRow).toHaveClass(/selected/)
    await expect(childFiles.locator('[role="tree"]')).toBeFocused()
    await page.keyboard.press('Control+P')
    await expect(fileSearchInput).toBeFocused()
    await openFileSearch(childFiles)
    await fileSearchInput.fill('file-')
    const readFileSearchSelection = async () => page.getByTestId('code-file-search-results').evaluate(container => {
      const rows = Array.from(container.querySelectorAll<HTMLElement>('.code-file-search-result'))
      const titles = rows.map(row => row.getAttribute('title') || row.textContent?.trim() || '')
      const activeRow = container.querySelector<HTMLElement>('.code-file-search-result.active')
      const activeTitle = activeRow?.getAttribute('title') || activeRow?.textContent?.trim() || ''
      return {
        activeIndex: titles.indexOf(activeTitle),
        titles,
      }
    })
    await expect.poll(async () => {
      const selection = await readFileSearchSelection()
      return selection.titles.length >= 3 &&
        selection.activeIndex >= 0 &&
        selection.activeIndex < selection.titles.length - 1
    }).toBe(true)
    const initialFileSearchSelection = await readFileSearchSelection()
    await fileSearchInput.press('ArrowDown')
    await expect.poll(async () => (await readFileSearchSelection()).activeIndex).toBe(initialFileSearchSelection.activeIndex + 1)
    await fileSearchInput.press('ArrowUp')
    await expect.poll(async () => (await readFileSearchSelection()).activeIndex).toBe(initialFileSearchSelection.activeIndex)
    await openFileSearch(childFiles)
    await fileSearchInput.fill('')
    await openFileSearch(childFiles)
    await fileSearchInput.fill('rename-me.txt:1')
    await expect(page.getByTestId('code-file-search-results').locator('.code-file-search-result').filter({ hasText: 'rename-me.txt' }).first()).toBeVisible()
    await fileSearchInput.press('Enter')
    await expect(activeFileTabName(page)).toHaveText('rename-me.txt')
    const renameRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="rename-me.txt"]')
    await expect(renameRow).toBeVisible()
    await renameRow.click({ button: 'right' })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Rename' }).click()
    await expect(page.getByTestId('code-file-operation-dialog')).toHaveCount(0)
    await expect(renameRow.getByTestId('code-file-inline-operation')).toBeVisible()
    const renameInput = renameRow.getByTestId('code-file-operation-input')
    await expect(renameInput).toBeFocused()
    await renameInput.fill('renamed-by-ui.txt')
    await renameInput.press('Enter')
    await expect(page.getByTestId('code-file-operation-dialog')).toHaveCount(0)
    const renamedRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="renamed-by-ui.txt"]')
    await expect(renamedRow).toBeVisible()
    await expect(renamedRow).toHaveClass(/active/)
    await renamedRow.click({ button: 'right' })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'New File' }).click()
    const newFileInput = page.getByTestId('code-file-operation-input')
    await expect(newFileInput).toHaveAttribute('autocomplete', 'off')
    await newFileInput.press('Escape')
    await expect(page.getByTestId('code-file-operation-dialog')).toHaveCount(0)
    const deleteRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="delete-me.txt"]')
    await expect(deleteRow).toBeVisible()
    await deleteRow.click({ button: 'right' })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Delete' }).click()
    const deleteDialog = page.getByTestId('code-file-operation-dialog')
    await expect(deleteDialog).toBeVisible()
    await expect(deleteDialog).toContainText('delete-me.txt')
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(deleteRow).toBeVisible()
    expect(fs.existsSync(path.join(childWorkspace, 'delete-me.txt'))).toBe(true)
    await deleteRow.click({ button: 'right' })
    await page.getByTestId('code-file-context-menu').getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByTestId('code-file-operation-dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByTestId('code-file-operation-dialog')).toHaveCount(0)
    await expect(deleteRow).toHaveCount(0)
    await expect.poll(() => fs.existsSync(path.join(childWorkspace, 'delete-me.txt'))).toBe(false)
    await openFileSearch(childFiles)
    await fileSearchInput.fill('deep/nested/inner/file-00.txt:1')
    await fileSearchInput.press('Enter')
    const compactDeepRow = childFiles.locator('[data-testid="code-file-row"][data-file-path="deep/nested/inner"]')
    await expect(compactDeepRow).toBeVisible()
    await expect(compactDeepRow.locator('.code-file-name')).toHaveText('deep/nested/inner')
    const file00Row = childFiles.locator('[data-testid="code-file-row"][data-file-path="deep/nested/inner/file-00.txt"]')
    const file01Row = childFiles.locator('[data-testid="code-file-row"][data-file-path="deep/nested/inner/file-01.txt"]')
    await expect(file00Row).toBeVisible()
    await expect(file00Row).toHaveClass(/selected/)
    await file00Row.click()
    await expect(file00Row).toHaveClass(/selected/)
    await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
    await childFiles.locator('[role="tree"]').focus()
    await expect.poll(async () => childFiles.locator('[role="tree"]').evaluate(tree => (
      tree === document.activeElement || tree.contains(document.activeElement)
    ))).toBe(true)
    await page.keyboard.press('ArrowDown')
    await expect(file01Row).toHaveClass(/selected/)
    await page.keyboard.press('F2')
    await expect(file01Row.getByTestId('code-file-inline-operation')).toBeVisible()
    await expect(file00Row.getByTestId('code-file-inline-operation')).toHaveCount(0)
    await file01Row.getByTestId('code-file-operation-input').press('Escape')
    await expect(file01Row.getByTestId('code-file-inline-operation')).toHaveCount(0)
    await expect.poll(async () => childFiles.locator('[role="tree"]').evaluate(tree => (
      tree === document.activeElement || tree.contains(document.activeElement)
    ))).toBe(true)
    const visibleFileRows = childFiles.locator('[data-testid="code-file-row"]')
    await page.keyboard.press('Home')
    await expect(visibleFileRows.first()).toHaveClass(/selected/)
    await page.keyboard.press('End')
    await expect(visibleFileRows.last()).toHaveClass(/selected/)
    await page.keyboard.press('Home')
    await expect(compactDeepRow).toHaveClass(/selected/)
    await file00Row.click()
    await expect(file00Row).toHaveClass(/selected/)
    await expect(page.locator('.monaco-editor textarea.inputarea')).toBeFocused()
    await childFiles.locator('[role="tree"]').focus()
    await expect.poll(async () => childFiles.locator('[role="tree"]').evaluate(tree => (
      tree === document.activeElement || tree.contains(document.activeElement)
    ))).toBe(true)
    await page.keyboard.press('PageDown')
    const selectedFileTreePath = () => visibleFileRows.evaluateAll(rows => (
      rows.find(row => row.classList.contains('selected'))?.getAttribute('data-file-path') ?? ''
    ))
    await expect.poll(selectedFileTreePath).toMatch(/^deep\/nested\/inner\/file-(?!00)\d\d\.txt$/)
    const pageDownSelectedPath = await selectedFileTreePath()
    expect(pageDownSelectedPath).toMatch(/^deep\/nested\/inner\/file-\d\d\.txt$/)
    await page.keyboard.press('PageUp')
    await expect(file00Row).toHaveClass(/selected/)

    if (await compactDeepRow.getAttribute('aria-expanded') !== 'true') {
      await compactDeepRow.dispatchEvent('click')
    }
    await expect(compactDeepRow).toHaveAttribute('aria-expanded', 'true')
    await compactDeepRow.dispatchEvent('click')
    await expect(compactDeepRow).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(async () => childFiles.locator('.code-file-tree-viewport').evaluate(viewport => {
      const tree = viewport.querySelector<HTMLElement>('.code-file-tree')
      const rows = Array.from(viewport.querySelectorAll<HTMLElement>('[data-testid="code-file-row"]'))
      const lastRow = rows.at(-1)
      if (!tree || !lastRow || rows.length === 0) return false
      const viewportBox = viewport.getBoundingClientRect()
      const lastRowBox = lastRow.getBoundingClientRect()
      return Math.abs(tree.clientHeight - rows.length * 24) <= 4 &&
        Math.abs(viewport.clientHeight - rows.length * 24) <= 4 &&
        Math.abs(viewportBox.bottom - lastRowBox.bottom) <= 4
    })).toBe(true)
    await compactDeepRow.dispatchEvent('click')
    await expect(compactDeepRow).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(async () => childFiles.locator('.code-file-tree-viewport').evaluate(viewport => {
      const tree = viewport.querySelector<HTMLElement>('.code-file-tree')
      const treeWindow = viewport.querySelector<HTMLElement>('.code-file-tree-window')
      if (!tree || !treeWindow) return false
      const rowCount = viewport.querySelectorAll('[data-testid="code-file-row"]').length
      const visibleRowCount = Number(viewport.dataset.visibleRowCount)
      const treeStyle = getComputedStyle(tree)
      const viewportStyle = getComputedStyle(viewport)
      const maximumMountedRows = Math.ceil(treeWindow.clientHeight / 24) + 12
      const mountedRow = viewport.querySelector<HTMLElement>('[data-testid="code-file-row"]')
      // The outer Project scroller is the only scroll surface on the path from
      // a mounted row upward; the virtualizer DOM must not add a second one.
      const scrollSurfaces: string[] = []
      for (let ancestor = mountedRow?.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const overflowY = getComputedStyle(ancestor).overflowY
        if (overflowY === 'auto' || overflowY === 'scroll') {
          scrollSurfaces.push(ancestor.className)
        }
        if (ancestor.classList.contains('code-project-list')) break
      }
      return rowCount > 0 && Number.isFinite(visibleRowCount) &&
        treeStyle.overflowY === 'visible' &&
        treeStyle.transform === 'none' &&
        tree.scrollTop === 0 &&
        viewportStyle.overflowY === 'visible' &&
        viewport.scrollHeight <= viewport.clientHeight + 1 &&
        Math.abs(tree.clientHeight - treeWindow.clientHeight) <= 1 &&
        treeWindow.clientHeight <= viewport.clientHeight &&
        Math.abs(viewport.clientHeight - visibleRowCount * 24) <= 4 &&
        rowCount <= maximumMountedRows &&
        scrollSurfaces.length === 1 &&
        scrollSurfaces[0]?.includes('code-project-list') === true
    })).toBe(true)
    await openFileSearch(childFiles)
    await fileSearchInput.fill('deep/nested/inner/file-30.txt:1')
    await expect(page.getByTestId('code-file-search-results').locator('.code-file-search-result').filter({ hasText: 'file-30.txt' }).first()).toBeVisible()
    await fileSearchInput.press('Enter')
    await expect(fileSearchInput).toHaveCount(0)
    // Opening clears Search itself. Another fill would be new user input,
    // revoking its in-flight reveal lease before the virtual row is mounted.
    // Opening from Search owns the reveal. Mutating the shared Project scroller
    // here would race the virtual tree and test a state the user cannot create.
    await expect(childFiles.locator(
      '[data-testid="code-file-row"].active[data-file-path="deep/nested/inner/file-30.txt"]',
    )).toBeVisible()
    await openFileSearch(childFiles)
    await fileSearchInput.fill('deep/nested/inner/file-35.txt:1')
    await fileSearchInput.press('Enter')
    await expect(activeFileTabName(page)).toHaveText('file-35.txt')
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 1, column: 1 })
    const deepActiveRow = childFiles.locator('[data-testid="code-file-row"].active[data-file-path="deep/nested/inner/file-35.txt"]')
    await expect(deepActiveRow).toBeVisible()
    await expect.poll(async () => page.getByTestId('code-project-list').evaluate((projectList, filePath) => {
      const activeRow = Array.from(projectList.querySelectorAll<HTMLElement>('[data-testid="code-file-row"].active'))
        .find(row => row.dataset.filePath === filePath)
      if (!activeRow) return false
      const viewportBox = projectList.getBoundingClientRect()
      const rowBox = activeRow.getBoundingClientRect()
      return rowBox.top >= viewportBox.top - 1 && rowBox.bottom <= viewportBox.bottom + 1
    }, 'deep/nested/inner/file-35.txt')).toBe(true)

    for (let index = 0; index < 9; index += 1) {
      const fileName = `file-${String(index).padStart(2, '0')}.txt`
      await openFileSearch(childFiles)
      await fileSearchInput.fill(`deep/nested/inner/${fileName}:1`)
      await fileSearchInput.press('Enter')
      await expect(activeFileTabName(page)).toHaveText(fileName)
    }
    await expect.poll(async () => childProject.getByTestId('code-open-editors').evaluate(section => {
      const list = section.querySelector<HTMLElement>('.code-open-editors-list')
      const activeRow = section.querySelector<HTMLElement>('[data-testid="code-open-editor-row"].active')
      const projectList = section.closest('.code-project-list') as HTMLElement | null
      const filesHeader = section.closest('.code-project-group')?.querySelector<HTMLElement>('.code-files-header')
      if (!list || !activeRow || !projectList || !filesHeader) return null
      const row = list.querySelector<HTMLElement>('[data-testid="code-open-editor-row"]')
      if (!row) return null
      const listBox = list.getBoundingClientRect()
      const activeBox = activeRow.getBoundingClientRect()
      const sectionBox = section.getBoundingClientRect()
      const sectionStyle = getComputedStyle(section)
      const visibleSectionBottom = sectionBox.bottom - Number.parseFloat(sectionStyle.paddingBottom || '0')
      const projectListBox = projectList.getBoundingClientRect()
      const filesHeaderBox = filesHeader.getBoundingClientRect()
      return {
        activeVisible: activeBox.top >= listBox.top - 1 && activeBox.bottom <= listBox.bottom + 1,
        filesHeaderBelowOpenEditors: filesHeaderBox.top >= visibleSectionBottom - 2,
        listIsCapped: list.clientHeight <= row.getBoundingClientRect().height * 7 + 1,
        projectKeepsOpenEditors: sectionBox.top >= projectListBox.top - 1 && sectionBox.bottom <= projectListBox.bottom + 1,
        rowCount: list.querySelectorAll('[data-testid="code-open-editor-row"]').length,
        scrollable: list.scrollHeight > list.clientHeight + 1,
        visibleCount: section.dataset.visibleEditorCount,
      }
    })).toMatchObject({
      activeVisible: true,
      filesHeaderBelowOpenEditors: true,
      listIsCapped: true,
      projectKeepsOpenEditors: true,
      scrollable: true,
      visibleCount: '7',
    })
    await expect.poll(async () => childProject.getByTestId('code-open-editors').locator('.code-open-editors-list').evaluate(list => (
      list.querySelectorAll('[data-testid="code-open-editor-row"]').length
    ))).toBeGreaterThanOrEqual(8)
  })

  test('shows incomplete state when project file search stops early', async ({ page }) => {
    await interceptWorkspaceRequests(page, request => {
      if (request.operation !== 'search' || request.query !== 'huge-no-match') return
      return {
        response: {
          ok: true,
          result: {
            query: 'huge-no-match',
            path: '.',
            matches: [],
            truncated: true,
          },
        },
      }
    })
    await mockCodexSessions(page)
    const workspaceRoot = path.join('/tmp', `farming-search-truncated-${process.pid}`)
    fs.rmSync(workspaceRoot, { recursive: true, force: true })
    fs.mkdirSync(workspaceRoot, { recursive: true })
    fs.writeFileSync(path.join(workspaceRoot, 'README.md'), '# Search truncated\n')

    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', workspaceRoot)

    const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) })
    await expect(project).toHaveCount(1, { timeout: 30_000 })
    const files = project.getByTestId('code-files-section')
    const filesTitle = files.locator('.code-files-title').first()
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')

    await openFileSearch(files)
    await files.getByPlaceholder('Search or path:line').fill('huge-no-match')
    const results = page.getByTestId('code-file-search-results')
    await expect(results).toContainText('No matches')
    await expect(results).toContainText('Search stopped early')
  })

  test('keeps editor scroll and undo stack after saving', async ({ page }) => {
    await mockCodexSessions(page)
    const workspaceRoot = path.join('/tmp', `farming-editor-save-identity-${process.pid}`)
    fs.rmSync(workspaceRoot, { recursive: true, force: true })
    fs.mkdirSync(workspaceRoot, { recursive: true })
    const readmePath = path.join(workspaceRoot, 'README.md')
    fs.writeFileSync(readmePath, Array.from({ length: 160 }, (_value, index) => `line ${String(index + 1).padStart(3, '0')}`).join('\n') + '\n')
    execFileSync('git', ['init'], { cwd: workspaceRoot, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.test'], { cwd: workspaceRoot })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: workspaceRoot })
    execFileSync('git', ['add', 'README.md'], { cwd: workspaceRoot, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'seed readme'], { cwd: workspaceRoot, stdio: 'ignore' })

    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', workspaceRoot)

    const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) })
    await expect(project).toHaveCount(1, { timeout: 30_000 })
    const files = project.getByTestId('code-files-section')
    const filesTitle = files.locator('.code-files-title').first()
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    await files.locator('[data-testid="code-file-row"][data-file-path="README.md"]').click()
    await expect(activeFileTabName(page)).toHaveText('README.md')
    await expect(page.getByRole('button', { name: 'Show Markdown source' })).toBeVisible()
    await page.getByRole('button', { name: 'Show Markdown source' }).click()
    await expect(page.getByTestId('code-file-monaco')).toBeVisible()

    const saveMarker = `save-undo-scroll-${Date.now()}`
    await page.evaluate((marker) => {
      const editor = window.__farmingFileEditorTest
      if (!editor?.revealLine(120) || !editor.insertText(`${marker}\n`)) {
        throw new Error('Failed to edit README before save identity regression')
      }
    }, saveMarker)
    const scrollBeforeSave = await page.evaluate(() => window.__farmingFileEditorTest?.getScrollTop() ?? 0)
    expect(scrollBeforeSave).toBeGreaterThan(0)
    await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible()
    await page.getByRole('button', { name: 'Save file' }).click()
    await expect(page.getByRole('button', { name: 'Save file' })).toHaveCount(0)
    await expect.poll(() => fs.readFileSync(readmePath, 'utf8')).toContain(saveMarker)
    await expect.poll(async () => page.evaluate(() => window.__farmingFileEditorTest?.getScrollTop() ?? 0)).toBeGreaterThan(0)
    await page.evaluate(() => {
      if (!window.__farmingFileEditorTest?.undo()) {
        throw new Error('Failed to undo after saving README')
      }
    })
    await expect.poll(async () => page.evaluate((marker) => (
      window.__farmingFileEditorTest?.getValue().includes(marker) ?? true
    ), saveMarker)).toBe(false)
    await expect(page.getByRole('button', { name: 'Save file' })).toBeVisible()
    await page.getByRole('button', { name: 'Save file' }).click()
    await expect(page.getByRole('button', { name: 'Save file' })).toHaveCount(0)
    await expect.poll(() => fs.readFileSync(readmePath, 'utf8')).not.toContain(saveMarker)
  })

  test('opens editor line changes from the gutter context menu', async ({ page }) => {
    await mockCodexSessions(page)
    const workspaceRoot = path.join('/tmp', `farming-line-changes-${process.pid}`)
    const srcDir = path.join(workspaceRoot, 'src')
    fs.rmSync(workspaceRoot, { recursive: true, force: true })
    fs.mkdirSync(srcDir, { recursive: true })
    const appPath = path.join(srcDir, 'App.tsx')
    fs.writeFileSync(appPath, 'first line\n')
    execFileSync('git', ['init'], { cwd: workspaceRoot, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'farming-e2e@example.test'], { cwd: workspaceRoot })
    execFileSync('git', ['config', 'user.name', 'Farming E2E'], { cwd: workspaceRoot })
    execFileSync('git', ['add', 'src/App.tsx'], { cwd: workspaceRoot, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'first app line'], { cwd: workspaceRoot, stdio: 'ignore' })
    fs.writeFileSync(appPath, 'first line\nsecond line\n')
    execFileSync('git', ['add', 'src/App.tsx'], { cwd: workspaceRoot, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'second app line'], { cwd: workspaceRoot, stdio: 'ignore' })
    fs.writeFileSync(appPath, 'working first\nsecond line\n')

    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', workspaceRoot)

    const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspaceRoot) })
    await expect(project).toHaveCount(1, { timeout: 30_000 })
    const files = project.getByTestId('code-files-section')
    const filesTitle = files.locator('.code-files-title').first()
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')

    const fileSearchInput = files.getByPlaceholder('Search or path:line')
    await openFileSearch(files)
    await fileSearchInput.fill('src/App.tsx:2')
    await page.getByTestId('code-file-search-results').locator('.code-file-search-result.jump').first().click()
    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(activeFileTabName(page)).toHaveText('App.tsx')
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 2, column: 1 })

    const editorContextMenu = page.getByTestId('code-editor-context-menu')
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Open Line Changes with Previous Revision' }).click()
    const lineChangesPanel = page.getByTestId('code-file-line-changes-panel')
    await expect(lineChangesPanel).toBeVisible()
    await expect(lineChangesPanel).toContainText('Open Line Changes with Previous Revision')
    await expect(lineChangesPanel).toContainText('second app line')
    await expect(lineChangesPanel.locator('.code-file-line-changes-patch')).toContainText('+second line')
    await lineChangesPanel.getByRole('button', { name: 'Close line changes' }).click()
    await expect(lineChangesPanel).toHaveCount(0)

    await openFileSearch(files)
    await fileSearchInput.fill('src/App.tsx:1')
    await page.getByTestId('code-file-search-results').locator('.code-file-search-result.jump').first().click()
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 1, column: 1 })
    await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 20 } })
    await expect(editorContextMenu).toBeVisible()
    await editorContextMenu.getByRole('menuitem', { name: 'Open Line Changes with Working File' }).click()
    await expect(lineChangesPanel).toBeVisible()
    await expect(lineChangesPanel).toContainText('Open Line Changes with Working File')
    await expect(lineChangesPanel.locator('.code-file-line-changes-patch')).toContainText('-first line')
    await expect(lineChangesPanel.locator('.code-file-line-changes-patch')).toContainText('+working first')
  })

  test('repaints terminal output after reloading an existing session', async ({ page }) => {
    const reloadWorkspace = path.resolve('.tmp', `farming-reload-${process.pid}`)
    fs.rmSync(reloadWorkspace, { recursive: true, force: true })
    fs.mkdirSync(reloadWorkspace, { recursive: true })

    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', reloadWorkspace)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1, { timeout: 30_000 })
    const { agentId } = await getAgentIdFromRow(page)
    await expectTerminalCanvasToHaveInk(page, agentId)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('app-shell')).toBeVisible()
    const { agentId: reloadedAgentId } = await getAgentIdFromRow(page)
    expect(reloadedAgentId).toBe(agentId)
    await expectTerminalCanvasToHaveInk(page, reloadedAgentId)
  })

  test('keeps terminal scrollback pinned while live output arrives', async ({ page }) => {
    const scrollWorkspace = path.resolve('.tmp', `farming-scroll-${process.pid}`)
    fs.rmSync(scrollWorkspace, { recursive: true, force: true })
    fs.mkdirSync(scrollWorkspace, { recursive: true })

    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', scrollWorkspace)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1, { timeout: 30_000 })
    const { agentId } = await getAgentIdFromRow(page)
    await expectTerminalCanvasToHaveInk(page, agentId)

    const scrollbackFixture = `${Array.from({ length: 120 }, (_, index) => `scroll-lock-line-${String(index).padStart(3, '0')}`).join('\r\n')}\r\n$ `
    await writeTerminalFixture(page, agentId, scrollbackFixture)
    await scrollTerminalToLine(page, agentId, 0)
    const pausedViewport = await terminalViewport(page, agentId)
    expect(pausedViewport.scrollbackLength).toBeGreaterThan(0)
    expect(pausedViewport.following).toBe(false)
    await expect(page.getByTestId('code-terminal-jump-bottom')).toBeVisible()

    const sample = await writeTerminalRawAndSampleViewport(page, agentId, '\r\nnew output while user is reading older terminal text\r\n$ ')
    expect(sample.before).toBe(pausedViewport.viewportY)
    expect(sample.during).toBeGreaterThan(0)
    expect(sample.after).toBeGreaterThanOrEqual(pausedViewport.viewportY)
    expect(sample.following).toBe(false)
    expect(sample.hasUnreadOutput).toBe(true)
    await expect(page.getByTestId('code-terminal-jump-bottom')).toBeVisible()
  })

  test('resumes an others Codex session from mouse search result click', async ({ page }) => {
    await mockCodexSessions(page, [{
      id: '019f0000-0000-7000-8000-000000000106',
      title: 'Farming others',
      cwd: '',
      workspace: '',
      updatedAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      archived: false,
      pinned: false,
      unread: false,
      projectless: true,
      model: 'gpt-5.5',
      effort: 'xhigh',
      source: 'codex',
    }])

    let resumedCodexSessionId = ''
    await page.route(/\/farming\/api\/(?:codex\/sessions|agent-sessions\/codex)\/[^/]+\/resume$/, async route => {
      const match = route.request().url().match(/\/(?:codex\/sessions|agent-sessions\/codex)\/([^/]+)\/resume$/)
      resumedCodexSessionId = match ? decodeURIComponent(match[1]) : ''
      await route.fulfill({
        contentType: 'application/json',
        status: 201,
        body: JSON.stringify({
          agentId: 'farming-others-agent',
        }),
      })
    })

    await openFarming(page)
    await page.getByTestId('code-nav-search').click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill('Farming others')
    await expect(page.getByTestId('code-session-search-result')).toHaveCount(1)
    await page.getByTestId('code-session-search-result').first().click()
    await expect.poll(async () => resumedCodexSessionId).toBe('019f0000-0000-7000-8000-000000000106')
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Farming others' })).toHaveCount(1)
  })

  test('renders launch, Project, Files, and active Session controls', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)

    const fixture = await prepareRenderedSurfaceFixture(page, workspaceRoot)
    const { childWorkspace, deepCodexCwd, mainWorkspace, resume } = fixture
    await openFarming(page)
    await openNewAgentDialog(page)
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('workspace-input')).toHaveCount(0)
    await expect(page.getByTestId('agent-option-codex')).toContainText('Codex')
    await expect(page.getByTestId('agent-option-claude')).toContainText('Claude Code')
    await expect(page.getByTestId('agent-option-bash')).toContainText('bash')
    await expect(page.getByTestId('agent-option-zsh')).toContainText('zsh')
    if (process.platform === 'darwin') {
      await expect(page.getByTestId('input-dialog')).toHaveScreenshot('desktop-main-agent-list-dialog.png')
    }
    await startAgentFromOpenDialog(page, 'bash', mainWorkspace)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1, { timeout: 30_000 })
    const { agentId: visibleMainAgentId } = await getAgentIdFromRow(page)
    await expectTerminalCanvasToHaveInk(page, visibleMainAgentId)

    await expect(page.locator('.code-project-add')).toHaveCount(0)
    const initialPrimaryProjectGroup = page.getByTestId('code-project-group').filter({ has: page.locator(`[data-agent-id="${visibleMainAgentId}"]`) })
    await expect(initialPrimaryProjectGroup).toHaveCount(1)
    const firstProjectTitle = initialPrimaryProjectGroup.getByTestId('code-project-title')
    await expect(firstProjectTitle).toContainText(path.basename(mainWorkspace))
    const mainSearchTerm = ((await firstProjectTitle.locator('span').last().textContent()) ?? '').trim()
    expect(mainSearchTerm).toBeTruthy()
    await firstProjectTitle.click({ button: 'right' })
    let projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu).toBeVisible()
    if (process.platform === 'darwin') {
      await expect(projectContextMenu).toHaveScreenshot('desktop-project-context-menu.png')
    }
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Rename project' })).toBeVisible()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Pin project' })).toBeVisible()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Mark all as read' })).toBeVisible()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Archive all chats' })).toBeVisible()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Archive all chats' })).toBeEnabled()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Open First Agent' })).toHaveCount(0)
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Collapse Project' })).toHaveCount(0)
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Pin project' })).not.toBeFocused()
    await page.keyboard.press('Escape')
    await expect(projectContextMenu).toBeHidden()
    await expect(firstProjectTitle).toBeFocused()
    await page.keyboard.press('Shift+F10')
    projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu).toBeVisible()
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Pin project' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(projectContextMenu).toBeHidden()
    await expect(firstProjectTitle).toBeFocused()
    await firstProjectTitle.click({ button: 'right' })
    projectContextMenu = page.getByTestId('code-project-context-menu')
    await expect(projectContextMenu.getByRole('menuitem', { name: 'Pin project' })).not.toBeFocused()
    await page.keyboard.press('/')
    await expect(page.getByTestId('code-search-panel')).toBeHidden()
    await expect(projectContextMenu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(projectContextMenu).toBeHidden()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    const firstProjectNewAgent = initialPrimaryProjectGroup.getByTestId('code-project-new-agent')
    await expect(firstProjectNewAgent).toBeVisible()
    await firstProjectNewAgent.click()
    await expect(page.getByTestId('code-project-new-agent-menu').getByRole('menuitem', { name: 'bash' })).toBeVisible()
    await expect(page.getByTestId('code-project-agent-launch-codex').locator('.agent-launch-icon-codex')).toBeVisible()
    await expect(page.getByTestId('code-project-agent-launch-claude').locator('.agent-launch-icon-claude')).toBeVisible()
    await expect(page.getByTestId('code-project-agent-launch-bash').locator('.agent-launch-icon-bash')).toBeVisible()
    await expect(page.getByTestId('code-project-agent-launch-zsh').locator('.agent-launch-icon-zsh')).toBeVisible()
    await page.keyboard.press('Escape')

    await openNewAgentDialog(page)
    await page.getByTestId('agent-option-bash').click()
    const invalidWorkspace = path.join(workspaceRoot, 'missing')
    await page.getByTestId('workspace-input').fill(invalidWorkspace)
    await page.getByTestId('workspace-start').click()
    await expect(page.getByTestId('workspace-directory-prompt')).toContainText('Create this workspace?')
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('workspace-input')).toHaveValue(invalidWorkspace)
    expect(fs.existsSync(invalidWorkspace)).toBe(false)
    await page.getByTestId('workspace-directory-cancel').click()
    await page.getByTestId('workspace-back').click()

    await startAgentFromOpenDialog(page, 'bash', childWorkspace)
    const rows = page.getByTestId('code-agent-row')
    await expect(rows).toHaveCount(2, { timeout: 30_000 })
    const primaryAgentId = visibleMainAgentId
    const primaryRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${primaryAgentId}"]`)
    const activeStartedRows = page.locator('[data-testid="code-agent-row"].active')
    await expect(activeStartedRows).toHaveCount(1)
    const childAgentId = await activeStartedRows.first().getAttribute('data-agent-id')
    if (!childAgentId) throw new Error('Child agent row is missing data-agent-id')
    expect(childAgentId).not.toBe(primaryAgentId)
    const childStartedRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${childAgentId}"]`)
    resume.agentId = childAgentId
    const desktopProjectGroups = page.getByTestId('code-project-group')
    const primaryProjectGroup = desktopProjectGroups.filter({ has: page.locator(`[data-agent-id="${primaryAgentId}"]`) })
    const childProjectGroup = desktopProjectGroups.filter({ has: page.locator(`[data-agent-id="${childAgentId}"]`) })
    await expect(primaryProjectGroup).toHaveCount(1)
    await expect(childProjectGroup).toHaveCount(1)
    await expect(primaryProjectGroup.getByTestId('code-files-section')).toHaveCount(1)
    await expect(childProjectGroup.getByTestId('code-files-section')).toHaveCount(1)
    const desktopChildFilesTitle = childProjectGroup.locator('.code-files-title').first()
    await expect(desktopChildFilesTitle).toHaveAttribute('aria-expanded', 'false')
    await desktopChildFilesTitle.click()
    await expect(desktopChildFilesTitle).toHaveAttribute('aria-expanded', 'true')
    await expect(childProjectGroup.getByTestId('code-file-row').filter({ hasText: 'deep' })).toBeVisible()
    const activeCodexSessionRows = page.getByTestId('code-active-session-row').filter({ hasText: 'Deep Codex Session' })
    const pinnedCodexSessionRows = page.getByTestId('code-pinned-section').getByTestId('code-active-session-row').filter({ hasText: 'Deep Codex Session' })
    await expect(activeCodexSessionRows).toHaveCount(1)
    await expect(pinnedCodexSessionRows).toHaveCount(1)
    const pinnedTitle = page.getByTestId('code-pinned-title')
    await expect(pinnedTitle).toHaveAttribute('aria-expanded', 'true')
    await pinnedTitle.click()
    await expect(pinnedTitle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('code-pinned-section').getByTestId('code-active-session-row')).toHaveCount(0)
    await pinnedTitle.click()
    await expect(pinnedTitle).toHaveAttribute('aria-expanded', 'true')
    await expect(pinnedCodexSessionRows).toHaveCount(1)
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Pinned Claude Session' })).toHaveCount(0)
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Visible Codex Session' })).toHaveCount(0)
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Plain Codex Session' })).toHaveCount(0)
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Plain Claude Session' })).toHaveCount(0)
    await expect(childProjectGroup.getByTestId('code-active-session-row')).toHaveCount(0)
    await expect(childProjectGroup.getByTestId('code-active-session-row').filter({ hasText: 'Hidden Codex Session' })).toHaveCount(0)
    const sessionShowMore = childProjectGroup.getByTestId('code-session-show-more')
    await expect(sessionShowMore).toHaveCount(0)
    await expect(childProjectGroup.getByTestId('code-session-show-less')).toHaveCount(0)
    const activeCodexSessionRow = activeCodexSessionRows.first()
    await expect(activeCodexSessionRow.locator('.code-agent-pin')).toHaveCount(0)
    await activeCodexSessionRow.hover()
    await expect(activeCodexSessionRow.getByTestId('code-agent-row-pin')).toBeVisible()
    await expect(activeCodexSessionRow.getByTestId('code-agent-row-archive')).toBeVisible()
    const agentPreview = page.getByTestId('code-agent-hover-preview')
    await expect(agentPreview).toBeVisible()
    await expect(agentPreview).toContainText('Deep Codex Session')
    await expect(agentPreview).toContainText(path.basename(childWorkspace))
    await page.mouse.move(900, 500)
    await expect(page.getByTestId('code-agent-hover-preview')).toHaveCount(0)
    await activeCodexSessionRow.focus()
    await expect(activeCodexSessionRow.getByTestId('code-agent-row-pin')).toBeVisible()
    await expect(page.getByTestId('code-agent-hover-preview')).toHaveCount(0)
    await activeCodexSessionRow.hover()
    await expect(agentPreview).toBeVisible()
    await activeCodexSessionRow.click({ button: 'right' })
    const codexSessionContextMenu = page.getByTestId('code-session-context-menu')
    await expect(codexSessionContextMenu).toBeVisible()
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Open Session' })).not.toBeFocused()
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Unpin chat' })).toBeVisible()
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Archive' })).toBeVisible()
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Copy working directory' })).toBeVisible()
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Kill Agent' })).toHaveCount(0)
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Rename Agent' })).toHaveCount(0)
    await expect(codexSessionContextMenu.getByRole('menuitem', { name: 'Pin Agent' })).toHaveCount(0)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
    await codexSessionContextMenu.getByRole('menuitem', { name: 'Copy working directory' }).click()
    await expect(codexSessionContextMenu).toBeHidden()
    await expect(page.getByTestId('code-copy-toast')).toContainText('Copied working directory')
    await expect(activeCodexSessionRow).toBeFocused()
    await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe(deepCodexCwd)
    await activeCodexSessionRow.focus()
    await page.keyboard.press('Shift+F10')
    await expect(codexSessionContextMenu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(codexSessionContextMenu).toBeHidden()
    await expect(activeCodexSessionRow).toBeFocused()
    await expect(primaryRow.locator('kbd')).toHaveCount(0)
    await expect(childStartedRow.locator('kbd')).toHaveCount(0)
    await primaryRow.click()
    await writeTerminalFixture(
      page,
      primaryAgentId,
      '\u001b[1;37m[\u001b[m\u001b[1;32mfarming\u001b[m\u001b[1;33m@\u001b[m\u001b[1;35mdevbox\u001b[m \u001b[4m/home/farming-user\u001b[m\u001b[1;37m]\u001b[m\r\n$ '
    )
    await expect.poll(async () => (await terminalRows(page, primaryAgentId)).join('\n'))
      .toContain('[farming@devbox /home/farming-user]')
    await childStartedRow.click()
    await expect(childStartedRow).toHaveClass(/active/)

    await childStartedRow.dispatchEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp' })
    await expect(primaryRow).toHaveClass(/active/)
    await expect(primaryRow).toBeFocused()
    await primaryRow.dispatchEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown' })
    await expect(childStartedRow).toHaveClass(/active/)
    resume.codexSessionId = ''
    await childStartedRow.dispatchEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown' })
    await expect.poll(async () => resume.codexSessionId).toBe('019f0000-0000-7000-8000-000000000099')
    await childStartedRow.click()

  })

  test('navigates desktop Search and History across active and historical Sessions', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const surface = await startRenderedSurfaceAgents(
      page,
      await prepareRenderedSurfaceFixture(page, workspaceRoot),
    )
    const {
      childProjectGroup,
      childRow: childStartedRow,
      childWorkspace,
      deepCodexCwd,
      mainSearchTerm,
      primaryProjectGroup,
      primaryRow,
      resume,
    } = surface
    const childWorkspaceDisplay = childWorkspace
    const deepCodexCwdDisplay = deepCodexCwd

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await expect(page.getByTestId('code-search-empty')).toHaveCount(0)
    await expect(page.getByTestId('code-search-panel').locator('.code-search-result')).toHaveCount(0)
    await page.getByTestId('code-search-box').locator('input').fill(mainSearchTerm)
    await page.getByTestId('code-new-agent').click()
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('input-dialog')).toHaveAttribute('role', 'dialog')
    await page.getByTestId('input-dialog-close').focus()
    await page.keyboard.press('Shift+Tab')
    await expect.poll(async () => page.evaluate(() => {
      const activeElement = document.activeElement
      return activeElement instanceof HTMLElement
        ? activeElement.closest('[data-testid="input-dialog"]')?.getAttribute('data-testid') ?? null
        : null
    })).toBe('input-dialog')
    await page.keyboard.press('/')
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await page.getByTestId('input-dialog-close').click()
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-nav-search')).not.toHaveClass(/active/)
    await expect(page.getByTestId('code-new-agent')).toBeFocused()

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill(mainSearchTerm)
    await page.getByTestId('code-search-box').getByRole('button', { name: 'Clear search' }).click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(childStartedRow).toBeFocused()

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill(mainSearchTerm)
    await page.getByTestId('code-search-box').getByRole('button', { name: 'Clear search' }).click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-nav-search')).not.toHaveClass(/active/)

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill('child')
    await expect(childProjectGroup).toHaveCount(1)
    await expect(primaryProjectGroup).toHaveCount(1)
    await expect(page.getByTestId('code-search-result')).toHaveCount(1)
    await expect(page.getByTestId('code-search-panel')).toContainText('child')
    await expect(page.getByTestId('code-sidebar').locator('.code-agent-row.active, .search-selected')).toHaveCount(0)
    await page.getByTestId('code-search-result').click()
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(childStartedRow).toHaveClass(/active/)
    await expect(childProjectGroup).toHaveCount(1)
    await expect(primaryProjectGroup).toHaveCount(1)

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill('Deep Codex')
    await expect(page.getByTestId('code-session-search-result')).toHaveCount(1)
    await expect(page.getByTestId('code-session-search-result').first()).toHaveClass(/active/)
    await page.getByTestId('code-search-box').locator('input').press('Enter')
    await expect.poll(async () => resume.codexSessionId).toBe('019f0000-0000-7000-8000-000000000099')
    await expect(page.getByTestId('code-search-box')).toBeHidden()

    resume.codexSessionId = ''
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill('Plain Codex')
    await expect(page.getByTestId('code-session-search-result')).toHaveCount(1)
    await expect(page.getByTestId('code-session-search-result').first()).toHaveClass(/active/)
    await page.getByTestId('code-search-box').locator('input').press('Enter')
    await expect.poll(async () => resume.codexSessionId).toBe('019f0000-0000-7000-8000-000000000101')
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Plain Codex Session' })).toHaveCount(1)

    resume.claudeSessionId = ''
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill('Plain Claude')
    await expect(page.getByTestId('code-session-search-result')).toHaveCount(1)
    await expect(page.getByTestId('code-session-search-result').first()).toHaveClass(/active/)
    await page.getByTestId('code-search-box').locator('input').press('Enter')
    await expect.poll(async () => resume.claudeSessionId).toBe('11111111-2222-4333-8444-666666666666')
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-active-session-row').filter({ hasText: 'Plain Claude Session' })).toHaveCount(1)

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.getByTestId('code-search-box').locator('input').fill(mainSearchTerm)
    await page.getByTestId('code-search-box').locator('input').dispatchEvent('keydown', {
      key: ',',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    await expect(page.getByTestId('settings-panel')).toHaveCount(0)
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await expect(page.getByTestId('code-search-box')).toBeVisible()
    await expect(page.getByTestId('code-nav-search')).toHaveClass(/active/)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()

    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByTestId('code-search-box').locator('input').fill(mainSearchTerm)
    await expect(page.getByTestId('code-search-panel')).toContainText(mainSearchTerm)
    await page.getByTestId('code-search-box').locator('input').press('Enter')
    await expect(page.getByTestId('code-search-box')).toBeHidden()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-terminal-pane')).toHaveCount(1)
    await expect(primaryRow).toHaveClass(/active/)

    await page.getByTestId('code-nav-history').click()
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    const historyHeader = page.locator('.code-history-panel-header')
    const historySearchInput = page.getByTestId('code-history-search-box').locator('input')
    await expect(historyHeader.getByTestId('code-history-search-box')).toBeVisible()
    const archivedCodexSessionCard = page.getByTestId('code-session-history-card').filter({ hasText: 'Archived Codex Session' })
    await expect(archivedCodexSessionCard).toHaveCount(1)
    const historyGroup = page.getByTestId('code-history-project').filter({ has: archivedCodexSessionCard })
    await expect(historyGroup).toContainText(childWorkspaceDisplay)
    await expect(historyGroup).not.toContainText(deepCodexCwdDisplay)
    await expect(archivedCodexSessionCard.first()).not.toContainText('resume codex:019f00...000100')
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'Deep Codex Session' })).toHaveCount(0)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'Plain Codex Session' })).toHaveCount(0)
    // Other test-created history can fill the first page; find this session by its own title.
    await historySearchInput.fill('Pinned Claude Session')
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'Pinned Claude Session' })).toHaveCount(1)
    await historySearchInput.fill('archived codex')
    await expect(archivedCodexSessionCard).toHaveCount(1)
    await expect(page.getByTestId('code-session-history-card').filter({ hasText: 'Pinned Claude Session' })).toHaveCount(0)
    await historySearchInput.fill('not-a-real-history-agent')
    await expect(page.getByTestId('code-empty-history-search')).toBeVisible()
    await page.getByTestId('code-history-search-box').getByRole('button', { name: 'Clear search' }).click()
    await expect(archivedCodexSessionCard).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(primaryRow).toBeFocused()

  })

  test('keeps desktop Composer menus, focus, and settings authoritative', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const fixture = await prepareRenderedSurfaceFixture(page, workspaceRoot)
    const primaryAgentId = await createControlAgent(
      page,
      'codex --farming-fixture-idle-profile',
      fixture.mainWorkspace,
    )
    const childAgentId = await createControlAgent(page, 'bash', fixture.childWorkspace)
    await openFarming(page)
    const primaryRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${primaryAgentId}"]`)
    const childRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${childAgentId}"]`)
    await primaryRow.click()

    await expect(page.getByTestId('code-nav-settings')).toHaveCount(0)
    await expect(page.getByTestId('settings-panel')).toHaveCount(0)
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(primaryRow).toHaveClass(/active/)
    await expect(page.getByTestId('code-composer-approval')).toBeVisible()
    await page.locator('body').evaluate(body => { body.dataset.appearance = 'light' })
    const approvalColor = await page.getByTestId('code-composer-approval').evaluate(element => getComputedStyle(element).color)
    expect(approvalColor, 'light selected permission color').toBe('rgb(9, 105, 218)')
    {
      const composerControlBoxes = await Promise.all([
        page.getByTestId('code-composer-add'),
        page.getByTestId('code-composer-approval'),
        page.getByTestId('code-composer-model-picker'),
        page.getByTestId('code-composer-mic'),
        page.getByTestId('code-composer-send'),
      ].map(async locator => {
        const box = await locator.boundingBox()
        if (!box) throw new Error('Composer control is not visible')
        return box
      }))
      const composerControlCenters = composerControlBoxes.map(box => box.y + box.height / 2)
      expect(Math.max(...composerControlCenters) - Math.min(...composerControlCenters)).toBeLessThanOrEqual(3)
      const composerToolbarBox = await page.getByTestId('code-composer-toolbar').boundingBox()
      if (!composerToolbarBox) throw new Error('Composer toolbar is not visible')
      expect(composerToolbarBox.height).toBeLessThanOrEqual(38)
      expect((await page.getByTestId('code-composer-model-picker').boundingBox())?.width ?? 999).toBeLessThanOrEqual(190)
      await page.getByTestId('code-composer-approval').click()
      const approvalMenu = page.getByTestId('code-approval-menu')
      await expect(approvalMenu).toBeVisible()
      await expect(approvalMenu.getByRole('menuitemradio')).toHaveCount(4)
      const approvalMenuBox = await approvalMenu.boundingBox()
      if (!approvalMenuBox) throw new Error('Approval menu is not visible')
      const composerBox = await page.getByTestId('code-composer').boundingBox()
      const viewport = page.viewportSize()
      if (!composerBox || !viewport) throw new Error('Composer viewport geometry is unavailable')
      expect(approvalMenuBox.width).toBeLessThanOrEqual(composerBox.width)
      expect(approvalMenuBox.width).toBeLessThanOrEqual(viewport.width - 32)
      expect(approvalMenuBox.height).toBeLessThan(viewport.height / 2)
      await expect.poll(async () => page.evaluate(() => {
        const menu = document.querySelector('[data-testid="code-approval-menu"]')
        if (!(menu instanceof HTMLElement)) return false
        const rect = menu.getBoundingClientRect()
        const topmost = document.elementFromPoint(rect.left + 24, rect.top + 24)
        return topmost instanceof Node && menu.contains(topmost)
      })).toBe(true)
      if (process.platform === 'darwin') {
        const approvalMenuImage = await page.screenshot({
          animations: 'disabled',
          clip: {
            x: approvalMenuBox.x,
            y: approvalMenuBox.y,
            width: approvalMenuBox.width,
            height: approvalMenuBox.height,
          },
        })
        expect(approvalMenuImage).toMatchSnapshot('desktop-composer-approval-menu.png')
      }
      await page.keyboard.press('Escape')
      await expect(approvalMenu).toBeHidden()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await expect(page.getByTestId('code-composer-model-picker')).toBeVisible()
      const modelsLoaded = page.waitForResponse(response => response.url().includes('/api/codex/models'))
      await page.getByTestId('code-composer-model-picker').click()
      expect((await modelsLoaded).ok()).toBeTruthy()
      await expect(page.getByTestId('code-model-menu')).toBeVisible()
      if (process.platform === 'darwin') {
        await expect(page.getByTestId('code-model-menu')).toHaveScreenshot('desktop-composer-model-menu.png')
      }
      await openComposerSubmenu(page, 'code-model-submenu-trigger', 'code-model-submenu')
      const modelTriggerBox = await page.getByTestId('code-model-submenu-trigger').boundingBox()
      if (!modelTriggerBox) throw new Error('Model submenu trigger is not visible')
      const modelSubmenuBox = await page.getByTestId('code-model-submenu').boundingBox()
      if (!modelSubmenuBox) throw new Error('Model submenu is not visible')
      expect(Math.abs((modelSubmenuBox.y + modelSubmenuBox.height) - (modelTriggerBox.y + modelTriggerBox.height))).toBeLessThanOrEqual(4)
      expect(modelSubmenuBox.y).toBeLessThan(modelTriggerBox.y)
      if (process.platform === 'darwin') {
        await expect(page.getByTestId('code-model-submenu')).toHaveScreenshot('desktop-composer-gpt-menu.png')
      }
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-model-menu')).toBeHidden()
      await openComposerSubmenu(page, 'code-speed-submenu-trigger', 'code-speed-submenu')
      if (process.platform === 'darwin') {
        await expect(page.getByTestId('code-speed-submenu')).toHaveScreenshot('desktop-composer-speed-menu.png')
      }
      const selectedSpeedOption = page.getByTestId('code-speed-submenu').getByRole('menuitemradio', { checked: true })
      await expect(selectedSpeedOption).toBeFocused()
      await selectedSpeedOption.press('ArrowDown')
      await expect(page.getByTestId('code-speed-submenu').getByRole('menuitemradio', { name: /^Fast\b/ })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-model-menu')).toBeHidden()
      await page.getByTestId('code-composer-approval').click()
      await expect(page.getByTestId('code-approval-menu')).toBeVisible()
      await page.keyboard.press('End')
      await expect(page.getByTestId('code-approval-menu').getByRole('menuitemradio', { name: /Custom/ })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('code-approval-menu')).toBeHidden()
      await expect(page.getByTestId('code-composer-model-picker')).toBeFocused()
      await page.getByTestId('code-composer-approval').click()
      await expect(page.getByTestId('code-approval-menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-approval-menu')).toBeHidden()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.keyboard.type('approval escaped')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('approval escaped')
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-model-picker').click()
      await expect(page.getByTestId('code-model-menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-model-menu')).toBeHidden()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.keyboard.type('model escaped')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('model escaped')
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.keyboard.type('array[0] / literal')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('array[0] / literal')
      await expect(page.getByTestId('code-search-panel')).toBeHidden()
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-add').click()
      await expect(page.getByTestId('code-composer-plus-menu')).toBeVisible()
      if (process.platform === 'darwin') {
        await expect(page.getByTestId('code-composer-plus-menu')).toHaveScreenshot('desktop-composer-plus-menu.png')
      }
      await expect(page.getByTestId('code-composer-attach-file')).toBeFocused()
      const fileChooserPromise = page.waitForEvent('filechooser')
      await page.getByTestId('code-composer-attach-file').click()
      const fileChooser = await fileChooserPromise
      await fileChooser.setFiles({
        name: 'note.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('attached note'),
      })
      await expect(page.getByTestId('code-composer-document')).toContainText('attached note')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('')
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer-file-input').dispatchEvent('cancel')
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-add').click()
      await expect(page.getByTestId('code-composer-attach-file')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-composer-plus-menu')).toBeHidden()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.keyboard.type('after escape')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('after escape')
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-add').click()
      await expect(page.getByTestId('code-composer-plus-menu')).toBeVisible()
      await expect(page.getByTestId('code-composer-attach-file')).toBeFocused()
      await page.keyboard.press('n')
      await expect(page.getByTestId('input-dialog')).toBeHidden()
      await expect(page.getByTestId('code-composer-plus-menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-composer-plus-menu')).toBeHidden()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer').locator('textarea').fill('single line')
      const singleLineComposerHeight = await page.getByTestId('code-composer').locator('textarea').evaluate(element => element.getBoundingClientRect().height)
      await page.getByTestId('code-composer').locator('textarea').fill('one\ntwo\nthree\nfour')
      await expect.poll(async () => (
        page.getByTestId('code-composer').locator('textarea').evaluate(element => element.getBoundingClientRect().height)
      )).toBeGreaterThan(singleLineComposerHeight + 20)
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await expect.poll(async () => (
        page.getByTestId('code-composer').locator('textarea').evaluate(element => element.getBoundingClientRect().height)
      )).toBeLessThan(singleLineComposerHeight + 10)
      await page.getByTestId('code-composer').locator('textarea').fill('modifier enter')
      await page.keyboard.press('Control+Enter')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('')
      await expect.poll(() => terminalCheckpointOutput(page, primaryAgentId)).toContain('Done · message handled')
      await page.keyboard.type('line one')
      await page.keyboard.press('Shift+Enter')
      await page.keyboard.type('line two')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('line one\nline two')
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-add').click()
      await expect(page.getByTestId('code-composer-attach-file')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId('code-composer-goal-mode')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId('code-composer-plan-mode')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('code-composer-mode-chip')).toHaveText(/Plan/)
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveAttribute('placeholder', 'Describe what should be planned first')
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.keyboard.type('plan this next')
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('plan this next')
      await page.getByTestId('code-composer').locator('textarea').fill('')
      await page.getByTestId('code-composer-mode-chip').click()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer-add').click()
      await page.getByTestId('code-composer-goal-mode').click()
      await expect(page.getByTestId('code-composer-mode-chip')).toHaveText(/Goal/)
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer-mode-chip').click()
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer-mic').click()
      await page.evaluate(() => {
        const instance = (window as unknown as {
          __mockSpeechRecognition?: {
            onresult: ((event: unknown) => void) | null
            onend: (() => void) | null
          }
        }).__mockSpeechRecognition
        instance?.onresult?.({
          resultIndex: 0,
          results: {
            length: 1,
            0: {
              isFinal: true,
              0: { transcript: 'voice message' },
            },
          },
        })
        instance?.onend?.()
      })
      await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('voice message')
      await expect(page.getByTestId('code-composer').locator('textarea')).toBeFocused()
      await page.getByTestId('code-composer').locator('textarea').fill('')

      // Permission changes restart a Terminal Agent. Exercise the mutation only
      // after the remaining Composer interactions have proved their behavior.
      await page.getByTestId('code-composer-approval').click()
      await page.getByTestId('code-approval-menu').getByRole('menuitemradio', { name: /Ask for approval/ }).click()
      await expect.poll(async () => {
        const response = await page.request.get('/farming/api/settings')
        const data = await response.json()
        return data.settings?.codexApprovalMode
      }).toBe('ask')
    }
    await childRow.click()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${childAgentId}"]`).click()
    await page.keyboard.press('Control+,')
    await expect(page.getByTestId('settings-panel')).toHaveCount(0)
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await page.getByTestId('code-nav-search').dispatchEvent('keydown', {
      key: 's',
      bubbles: true,
      cancelable: true,
    })
    await expect(page.getByTestId('settings-panel')).toBeHidden()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()

  })

  test('keeps desktop sidebar navigation and terminal command routing coherent', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const {
      childAgentId,
      childRow,
      childWorkspace,
      primaryAgentId,
      primaryRow,
    } = await startRenderedSurfaceAgents(
      page,
      await prepareRenderedSurfaceFixture(page, workspaceRoot),
    )

    const sidebarExpandedBox = await page.getByTestId('code-sidebar').boundingBox()
    if (!sidebarExpandedBox) throw new Error('Sidebar is missing before collapse')
    await page.getByTestId('code-sidebar-toggle').click()
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expect(page.getByTestId('code-project-list')).toBeHidden()
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await expect(page.getByTestId('code-nav-search')).toHaveCount(0)
    await expect(page.getByTestId('code-nav-history')).toHaveCount(0)
    await expect(page.getByTestId('code-nav-plugins')).toHaveCount(0)
    await expect.poll(async () => (await page.getByTestId('code-sidebar').boundingBox())?.width ?? 0).toBeLessThanOrEqual(52)
    const collapsedAgentRailMetrics = await page.getByTestId('code-agent-rail-item').first().evaluate(element => {
      const rect = (element as HTMLElement).getBoundingClientRect()
      const label = element.querySelector<HTMLElement>('.code-agent-rail-label')
      return { width: rect.width, height: rect.height, fontSize: label ? getComputedStyle(label).fontSize : '' }
    })
    expect(collapsedAgentRailMetrics.width).toBe(42)
    expect(collapsedAgentRailMetrics.height).toBe(42)
    expect(collapsedAgentRailMetrics.fontSize).toBe('12px')
    await page.getByTestId('code-sidebar-toggle').click()
    await expect(page.getByTestId('code-workspace')).not.toHaveClass(/sidebar-collapsed/)
    await expect(page.getByTestId('code-project-list')).toBeVisible()
    await expect.poll(async () => (await page.getByTestId('code-sidebar').boundingBox())?.width ?? 0).toBeGreaterThan(sidebarExpandedBox.width - 5)

    const childProjectTitle = page
      .getByTestId('code-project-list')
      .getByRole('button', { name: path.basename(childWorkspace), exact: true })
    await childProjectTitle.click()
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    await childProjectTitle.click()
    await expect(page.getByTestId('code-agent-row')).toHaveCount(2)
    await childProjectTitle.click({ button: 'right' })
    const childProjectMenu = page.getByTestId('code-project-context-menu')
    await expect(childProjectMenu.getByRole('menuitem')).toHaveCount(7)
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Pin project' })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Reveal in Finder' })).toHaveCount(0)
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Copy path', exact: true })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Create permanent worktree' })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Rename project' })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Mark all as read' })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Archive all chats' })).toBeVisible()
    await expect(childProjectMenu.getByRole('menuitem', { name: 'Remove Project' })).toBeEnabled()
    await childProjectMenu.getByRole('menuitem', { name: 'Remove Project' }).click()
    const removeProjectDialog = page.getByTestId('code-remove-project-dialog')
    await expect(removeProjectDialog).toBeVisible()
    await expect(removeProjectDialog).toContainText('Agent will be archived')
    await removeProjectDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(removeProjectDialog).toBeHidden()
    await expect(childProjectMenu).toBeHidden()
    await expect(childProjectTitle).toBeVisible()

    const agentId = childAgentId
    await childRow.click()
    await page.getByTestId('code-new-agent').click()
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await page.getByTestId('agent-option-bash').click()
    await expect(page.getByTestId('workspace-input')).toHaveValue(childWorkspace)
    await page.getByTestId('input-dialog-close').click()
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    const desktopClickMarker = `desktop-click-${Date.now()}`
    await page.getByTestId('code-composer').locator('textarea').fill(`echo ${desktopClickMarker}`)
    await page.getByTestId('code-composer-send').click()
    await expect(page.getByTestId('code-composer').locator('textarea')).toHaveValue('')
    await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain(desktopClickMarker)
    const desktopChildMarker = `desktop-child-${Date.now()}`
    const desktopComposerInput = page.getByTestId('code-composer').locator('textarea')
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await desktopComposerInput.click()
    await desktopComposerInput.fill(`echo ${desktopChildMarker}`)
    await desktopComposerInput.press('Enter')
    await expect(desktopComposerInput).toHaveValue('')
    await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain(desktopChildMarker)
    await primaryRow.click()
    const desktopMainMarker = `desktop-main-${Date.now()}`
    await page.getByTestId('code-composer').locator('textarea').fill(`echo ${desktopMainMarker}`)
    await page.getByTestId('code-composer').locator('textarea').press('Enter')
    await expect.poll(() => terminalCheckpointOutput(page, primaryAgentId)).toContain(desktopMainMarker)
    await childRow.click()
    const terminalHostForAgent = (id: string) => page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${id}"] .terminal-session-host[data-agent-id="${id}"]`)
    let terminalHost = terminalHostForAgent(agentId)
    await expect(terminalHost).toBeVisible({ timeout: 20_000 })
    await terminalHost.dispatchEvent('keydown', { key: '0', bubbles: true, cancelable: true })
    await expect(childRow).toHaveClass(/active/)
    await terminalHost.dispatchEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true })
    await expect(childRow).toHaveClass(/active/)
    await primaryRow.click()
    await expect(primaryRow).toHaveClass(/active/)
    terminalHost = terminalHostForAgent(primaryAgentId)
    await expect(terminalHost).toBeVisible({ timeout: 20_000 })
    await terminalHost.dispatchEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true })
    await expect(primaryRow).toHaveClass(/active/)
    await childRow.click()
    await expect(childRow).toHaveClass(/active/)
    terminalHost = terminalHostForAgent(agentId)
    await expect(terminalHost).toBeVisible({ timeout: 20_000 })
    await terminalHost.dispatchEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    await expect(page.getByTestId('code-search-panel')).toBeHidden()
    await terminalHost.dispatchEvent('keydown', { key: '[', bubbles: true, cancelable: true })
    await expect(childRow).toHaveClass(/active/)
    await page.getByTestId('code-project-list').focus()
    await page.keyboard.press('[')
    await expect(childRow).toHaveClass(/active/)
    const projectList = page.getByTestId('code-project-list')
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
      await projectList.dispatchEvent('keydown', {
        key: '/',
        [modifier]: true,
        bubbles: true,
        cancelable: true,
      })
      await expect(page.getByTestId('code-search-panel')).toBeHidden()
    }
    await projectList.dispatchEvent('keydown', { key: '/', bubbles: true, cancelable: true })
    await expect(page.getByTestId('code-search-panel')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    await terminalHost.dispatchEvent('keydown', { key: '[', metaKey: true, bubbles: true, cancelable: true })
    await expect(childRow).toHaveClass(/active/)
    await primaryRow.click()
    await expect(primaryRow).toHaveClass(/active/)
    terminalHost = terminalHostForAgent(primaryAgentId)
    await expect(terminalHost).toBeVisible({ timeout: 20_000 })
    await terminalHost.dispatchEvent('keydown', { key: ']', metaKey: true, bubbles: true, cancelable: true })
    await expect(primaryRow).toHaveClass(/active/)
    await childRow.click()
    await expect(childRow).toHaveClass(/active/)
    terminalHost = terminalHostForAgent(agentId)
    await expect(terminalHost).toBeVisible({ timeout: 20_000 })
    await terminalHost.dispatchEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true })
    await expect(page.getByTestId('code-workspace')).not.toHaveClass(/sidebar-collapsed/)
    await terminalHost.dispatchEvent('keydown', { key: ',', ctrlKey: true, bubbles: true, cancelable: true })
    await expect(page.getByTestId('settings-panel')).toHaveCount(0)
    await expect(page.getByTestId('code-terminal-grid')).toBeVisible()
    if (process.platform === 'darwin') {
      await expect(page.getByTestId('code-main')).toHaveScreenshot('desktop-shell-with-agent-card.png', {
        mask: [
          page.locator('.code-terminal-container'),
        ],
      })
    }

  })

  test('keeps desktop Files disclosure and context-menu focus coherent', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const { childProjectGroup } = await startRenderedSurfaceAgents(
      page,
      await prepareRenderedSurfaceFixture(page, workspaceRoot),
    )

    const childFileSection = childProjectGroup.getByTestId('code-files-section')
    const filesTitle = childFileSection.locator('.code-files-title').first()
    if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
      await filesTitle.click()
    }
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'false')
    await expect(childFileSection.getByPlaceholder('Search or path:line')).toHaveCount(0)
    await expect(childFileSection.getByTestId('code-file-row')).toHaveCount(0)
    await filesTitle.click()
    await expect(filesTitle).toHaveAttribute('aria-expanded', 'true')
    const childDirectoryRow = childFileSection.locator('[data-testid="code-file-row"][data-file-path="deep"]')
    await expect(childDirectoryRow).toBeVisible()
    await childDirectoryRow.click({ button: 'right' })
    const fileContextMenu = page.getByTestId('code-file-context-menu')
    await expect(fileContextMenu).toBeVisible()
    await expect(fileContextMenu.getByRole('menuitem', { name: 'New File' })).not.toBeFocused()
    await fileContextMenu.getByRole('menuitem', { name: 'New File' }).focus()
    await expect(fileContextMenu.getByRole('menuitem', { name: 'New File' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(fileContextMenu.getByRole('menuitem', { name: 'New Folder' })).toBeFocused()
    await page.keyboard.press('End')
    await expect(fileContextMenu.getByRole('menuitem', { name: 'Delete' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(fileContextMenu).toBeHidden()
    await expect(childDirectoryRow).toHaveClass(/selected/)
    await expect(childFileSection.locator('[role="tree"]')).toBeFocused()

  })

  test('keeps desktop Agent menus and terminal viewport state coherent', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const {
      childAgentId,
      childRow,
      childWorkspace,
    } = await startRenderedSurfaceAgents(
      page,
      await prepareRenderedSurfaceFixture(page, workspaceRoot),
    )
    const agentId = childAgentId
    const childProjectTitle = page
      .getByTestId('code-project-list')
      .getByRole('button', { name: path.basename(childWorkspace), exact: true })

    await expect(page.locator('.code-thread-tab')).toHaveCount(0)
    await expect(page.locator('.code-terminal-actions')).toHaveCount(0)
    await expect(page.getByTestId('code-terminal-maximize')).toHaveCount(0)
    await expect(page.getByTestId('code-terminal-pane')).toHaveCount(1)

    if (await page.getByTestId('input-dialog').isVisible().catch(() => false)) {
      await page.getByTestId('input-dialog-close').click()
      await expect(page.getByTestId('input-dialog')).toBeHidden()
    }
    if (!(await childRow.isVisible().catch(() => false))) {
      await childProjectTitle.click()
    }
    await expect(childRow).toBeVisible()
    await childRow.dispatchEvent('keydown', {
      key: 'ContextMenu',
      bubbles: true,
      cancelable: true,
    })
    const agentContextMenu = page.getByTestId('code-agent-context-menu')
    await expect(agentContextMenu).toBeVisible()
    await expect(agentContextMenu.getByRole('menuitem', { name: 'Pin Agent' })).toBeFocused()
    if (process.platform === 'darwin') {
      await expect(agentContextMenu).toHaveScreenshot('desktop-agent-context-menu.png')
    }
    const agentMenuBox = await agentContextMenu.boundingBox()
    if (!agentMenuBox) throw new Error('Agent context menu is not visible')
    expect(agentMenuBox.width).toBeLessThanOrEqual(224)
    expect(agentMenuBox.height).toBeLessThanOrEqual(340)
    await expect(page.getByRole('menuitem', { name: 'Open Terminal' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Pin Agent' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Rename Agent' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'New Agent in Project' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Copy working directory' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Copy session ID' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Copy deeplink' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Continue in new Agent' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Continue in new worktree' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Open in new window' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Close Terminal' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Kill Agent' })).toHaveCount(0)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
    await page.getByRole('menuitem', { name: 'Copy working directory' }).click()
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()
    await expect(page.getByTestId('code-copy-toast')).toContainText('Copied working directory')
    await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toBe(childWorkspace)
    await childRow.click({ button: 'right' })
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()
    await childRow.click({ button: 'right' })
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()
    await childRow.dispatchEvent('keydown', {
      key: 'ContextMenu',
      bubbles: true,
      cancelable: true,
    })
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()
    await childRow.click({ button: 'right' })
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('n')
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()

    await childRow.click()
    await expect(page.getByTestId('code-terminal-pane')).toHaveCount(1)
    await expect(childRow).toHaveClass(/active/)
    const childRowBox = await childRow.boundingBox()
    if (!childRowBox) throw new Error('Child row is not visible for context menu')
    await childRow.dispatchEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: childRowBox.x + 16,
      clientY: childRowBox.y + 16,
    })
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Close Terminal' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Kill Agent' })).toHaveCount(0)
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    await page.keyboard.press('/')
    await expect(page.getByTestId('code-agent-context-menu')).toBeVisible()
    await expect(page.getByTestId('code-search-panel')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('code-agent-context-menu')).toBeHidden()
    await expect(childRow).toBeFocused()
    await expect(childRow).toBeVisible()
    await childRow.click()
    await expect(childRow).toHaveClass(/active/)
    await expect(page.getByTestId('code-terminal-container').locator('.terminal-session-host').last()).toBeVisible({ timeout: 20_000 })
    await writeTerminalFixture(page, agentId, '$ echo farming-playwright\nfarming-playwright\n$ ')
    await expect.poll(async () => (await terminalRows(page, agentId)).join('\n')).toContain('farming-playwright')
    const desktopTerminalPane = page.getByTestId('code-terminal-pane').last()
    if (process.platform === 'darwin') {
      await expect(desktopTerminalPane).toHaveScreenshot('desktop-session-modal-terminal.png', {
        mask: [
          desktopTerminalPane.locator('.code-terminal-container'),
        ],
      })
    }

    const scrollbackFixture = `${Array.from({ length: 120 }, (_, index) => `scroll-lock-line-${String(index).padStart(3, '0')}`).join('\r\n')}\r\n$ `
    await writeTerminalFixture(page, agentId, scrollbackFixture)
    await scrollTerminalToLine(page, agentId, 0)
    const pausedViewport = await terminalViewport(page, agentId)
    expect(pausedViewport.scrollbackLength).toBeGreaterThan(0)
    expect(pausedViewport.following).toBe(false)
    await expect(page.getByTestId('code-terminal-jump-bottom')).toBeVisible()
    const pausedWriteSample = await writeTerminalRawAndSampleViewport(page, agentId, '\r\nnew output while user is reading older terminal text\r\n$ ')
    expect(pausedWriteSample.during).toBeGreaterThan(0)
    expect(pausedWriteSample.after).toBeGreaterThanOrEqual(pausedViewport.viewportY)
    const stillPausedViewport = await terminalViewport(page, agentId)
    expect(stillPausedViewport.viewportY).toBeGreaterThanOrEqual(pausedViewport.viewportY)
    expect(stillPausedViewport.following).toBe(false)
    expect(stillPausedViewport.hasUnreadOutput).toBe(true)
    await expect(page.getByTestId('code-terminal-jump-bottom')).toBeVisible()
    await page.getByTestId('code-terminal-jump-bottom').click()
    await expect(page.getByTestId('code-terminal-jump-bottom')).toBeHidden()
    await expect.poll(async () => terminalViewport(page, agentId))
      .toMatchObject({ following: true, hasUnreadOutput: false })

    const sidebarBeforeResize = await page.getByTestId('code-sidebar').boundingBox()
    const resizerBox = await page.getByTestId('code-sidebar-resizer').boundingBox()
    if (!sidebarBeforeResize || !resizerBox) throw new Error('Sidebar resize handles are missing')
    await page.mouse.move(resizerBox.x + resizerBox.width / 2, resizerBox.y + resizerBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(sidebarBeforeResize.x + sidebarBeforeResize.width + 90, resizerBox.y + resizerBox.height / 2)
    await page.mouse.up()
    await expect.poll(async () => (await page.getByTestId('code-sidebar').boundingBox())?.width ?? 0).toBeGreaterThan(sidebarBeforeResize.width + 40)

  })

  test('adapts rendered Agent and terminal controls to mobile lifecycle transitions', async ({ page, workspaceRoot }) => {
    test.setTimeout(180_000)
    const {
      childAgentId,
      childWorkspace,
      mainWorkspace,
      primaryAgentId,
      primaryRow,
    } = await startRenderedSurfaceAgents(
      page,
      await prepareRenderedSurfaceFixture(page, workspaceRoot),
      { primary: 'codex' },
    )
    const agentId = childAgentId

    const openCollapsedNavigation = async () => {
      if (!((await page.getByTestId('code-workspace').getAttribute('class'))?.includes('sidebar-collapsed'))) return
      const mobileMenu = page.getByTestId('code-mobile-menu')
      if (await mobileMenu.isVisible().catch(() => false)) {
        await mobileMenu.click()
        return
      }
      await page.getByTestId('code-sidebar-toggle').click()
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await openCollapsedNavigation()
    const mobileProjectGroups = page.getByTestId('code-project-group')
    const mobilePrimaryProjectGroup = mobileProjectGroups.filter({ has: page.locator(`[data-agent-id="${primaryAgentId}"]`) })
    const mobileChildProjectGroup = mobileProjectGroups.filter({ has: page.locator(`[data-agent-id="${childAgentId}"]`) })
    const mobilePrimaryRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${primaryAgentId}"]`)
    const mobileRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await expect(mobileRow).toBeVisible()
    await mobilePrimaryRow.click()
    await openCollapsedNavigation()
	    await expect(mobilePrimaryProjectGroup.getByTestId('code-project-title')).toContainText(path.basename(mainWorkspace))
	    await expect(mobilePrimaryProjectGroup.getByTestId('code-files-section')).toHaveCount(1)
	    await expect(mobileChildProjectGroup.getByTestId('code-files-section')).toHaveCount(1)
    await expect(page.getByTestId('code-composer-approval')).toBeVisible()
    const mobileApprovalLabelDisplay = await page.getByTestId('code-composer-approval').evaluate(element => {
      const label = element.querySelector('.code-composer-approval-label')
      return label instanceof HTMLElement ? getComputedStyle(label).display : ''
    })
    expect(mobileApprovalLabelDisplay).toBe('none')
    await expect(page.getByTestId('code-composer-model-picker')).toBeVisible()
    const mobileModelVisibleText = await page.getByTestId('code-composer-model-picker').evaluate(element => (element as HTMLElement).innerText)
    expect(mobileModelVisibleText).not.toContain('GPT-')
    const mobileModelTextFits = await page.getByTestId('code-composer-model-picker').evaluate(element => (
      Array.from(element.querySelectorAll('span:not(.code-chevron)')).every(span => span.scrollWidth <= span.clientWidth + 1)
    ))
    expect(mobileModelTextFits).toBe(true)
	    if (process.platform === 'darwin') {
	      await expect(page.getByTestId('code-sidebar')).toHaveScreenshot('mobile-shell-with-vertical-sidebar.png')
	    }
	    await expect(mobileRow).toBeVisible()
	    await mobileRow.click()
	    await writeTerminalFixture(page, agentId, '$ mobile viewport\nready\n$ ')
    if (process.platform === 'darwin') {
      await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toHaveScreenshot('mobile-session-modal-terminal.png', {
        mask: [
          page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"] .code-terminal-container`),
        ],
      })
    }
    const mobileMarker = `mobile-flow-${Date.now()}`
    const mobileComposerInput = page.getByTestId('code-composer-input')
    // A narrow desktop viewport retains the primary mouse's Enter-to-submit policy.
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false)
    await expect(mobileComposerInput).toHaveAttribute('enterkeyhint', 'send')
    await mobileComposerInput.fill(`echo ${mobileMarker}`)
    await mobileComposerInput.press('Enter')
    await expect(mobileComposerInput).toHaveValue('')
    await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain(mobileMarker)

    const revealMobileSidebar = async () => {
      if ((await page.getByTestId('code-workspace').getAttribute('class'))?.includes('sidebar-collapsed')) {
        await page.getByTestId('code-mobile-menu').click()
      }
      await expect(mobileRow).toBeVisible()
    }

    await revealMobileSidebar()
	    await mobileRow.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Rename Agent' }).click()
    await expect(page.getByTestId('code-rename-dialog')).toBeVisible()
    await expect(page.getByTestId('code-rename-input')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByTestId('code-rename-dialog').getByRole('button', { name: 'Save' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByTestId('code-rename-input')).toBeFocused()
    await page.getByTestId('code-rename-input').fill('Renamed Child Agent')
    await page.getByTestId('code-rename-input').press('Enter')
    await expect(page.getByTestId('code-rename-dialog')).toBeHidden()
	    await expect(mobileRow).toBeFocused()
	    await expect(mobileRow).toContainText('Renamed Child Agent')

    await page.evaluate(() => {
      const target = window as unknown as { __copiedText?: string }
      target.__copiedText = ''
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            target.__copiedText = text
          },
        },
      })
    })
    await revealMobileSidebar()
	    await mobileRow.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy working directory' }).click()
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __copiedText?: string }).__copiedText)).toBe(childWorkspace)
    await expect(page.getByTestId('code-copy-toast')).toHaveText('Copied working directory')
	    await expect(mobileRow).toBeFocused()

	    await revealMobileSidebar()
	    await mobileRow.click({ button: 'right' })
	    await page.getByRole('menuitem', { name: 'Mark as unread' }).click()
	    await expect(mobileRow).toBeFocused()
	    await revealMobileSidebar()
	    await mobileRow.click({ button: 'right' })
	    await expect(page.getByRole('menuitem', { name: 'Mark as read' })).toHaveCount(0)
	    await expect(page.getByRole('menuitem', { name: 'Mark as unread' })).toHaveCount(0)
	    await page.getByRole('menuitem', { name: 'Pin Agent' }).click()
	    await expect(mobileRow).toHaveClass(/pinned/)
	    await expect(mobileRow).toBeFocused()
	    await revealMobileSidebar()
	    await mobileRow.click({ button: 'right' })
	    await expect(page.getByRole('menuitem', { name: 'Unpin Agent' })).toBeVisible()
	    await page.keyboard.press('Escape')
	    await expect(mobileRow).toBeFocused()
	    await page.keyboard.press('Shift+F10')
    const mobileAgentMenu = page.getByTestId('code-agent-context-menu')
    await expect(mobileAgentMenu).toBeVisible()
    await expect(mobileAgentMenu.getByRole('menuitem', { name: 'Archive' })).toBeVisible()
    await expect(mobileAgentMenu.getByRole('menuitem', { name: 'Unpin Agent' })).toBeFocused()
    let releaseArchiveRequest = () => {}
    let markArchiveRequestStarted = () => {}
    const archiveRequestStarted = new Promise<void>(resolve => {
      markArchiveRequestStarted = resolve
    })
    await page.route(`/farming/api/agents/${agentId}`, async route => {
      if (route.request().method() !== 'PATCH') {
        await route.continue()
        return
      }
      const body = route.request().postDataJSON() as { archived?: boolean }
      if (body.archived !== true) {
        await route.continue()
        return
      }
      markArchiveRequestStarted()
      await new Promise<void>(release => {
        releaseArchiveRequest = release
      })
      await route.continue()
    })
    await mobileAgentMenu.getByRole('menuitem', { name: 'Archive' }).click()
    await archiveRequestStarted
    try {
      await expect(mobileRow).toBeHidden()
      // The removed Agent was the last one in its Project. Focus stays with
      // that Project instead of following the open-tab order into another one.
      await expect(page.getByTestId('code-project-title').filter({
        hasText: path.basename(childWorkspace),
      })).toBeFocused()
      await expect(page.locator('[data-testid="code-agent-work-pane"]:visible')).toHaveCount(0)
      await expect(primaryRow).toBeVisible()
    } finally {
      releaseArchiveRequest()
    }

	    await page.getByTestId('code-nav-history').click()
    await expect(page.getByTestId('code-history-agents')).toBeVisible()
    const archivedRunCard = page.getByTestId('code-archived-run-card').filter({ hasText: 'Renamed Child Agent' })
    await expect(archivedRunCard).toHaveCount(0)
	    await expect(mobileRow).toBeHidden()
  })
})
