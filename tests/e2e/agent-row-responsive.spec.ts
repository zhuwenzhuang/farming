import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, openFarming, test } from './fixtures'
import { encodeProviderSessionKey } from '../../shared/provider-session-identity'

async function resizeSidebar(page: Page, width: number) {
  const sidebar = page.getByTestId('code-sidebar')
  const sidebarBox = await sidebar.boundingBox()
  const resizerBox = await page.getByTestId('code-sidebar-resizer').boundingBox()
  if (!sidebarBox || !resizerBox) throw new Error('Sidebar resize handles are unavailable')

  const pointerY = resizerBox.y + Math.min(120, resizerBox.height / 2)
  await page.mouse.move(resizerBox.x + resizerBox.width / 2, pointerY)
  await page.mouse.down()
  await page.mouse.move(sidebarBox.x + width, pointerY)
  await page.mouse.up()
  await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(width)
}

async function toolbarProjection(page: Page) {
  return page.locator('.code-nav-top-row').evaluate(element => {
    const toolbar = element as HTMLElement
    const button = toolbar.querySelector<HTMLElement>('[data-testid="code-new-agent"]')
    if (!button) throw new Error('New Agent toolbar target is missing')
    const style = getComputedStyle(button)
    const bounds = toolbar.getBoundingClientRect()
    const targets = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].map(target => {
      const targetBounds = target.getBoundingClientRect()
      return { id: target.dataset.testid, name: target.getAttribute('aria-label'), tabIndex: target.tabIndex,
        left: targetBounds.left, right: targetBounds.right, top: targetBounds.top, bottom: targetBounds.bottom,
        width: targetBounds.width, height: targetBounds.height }
    })
    return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom,
      clientWidth: toolbar.clientWidth, scrollWidth: toolbar.scrollWidth,
      contentWidth: button.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight),
      labelThreshold: 9 * Number.parseFloat(style.fontSize), targets }
  })
}

for (const language of ['en', 'zh'] as const) {
  test(`New Agent stays on one line and becomes icon-only in a narrow sidebar (${language})`, async ({ page }, testInfo) => {
    const settings = await page.request.post('/farming/api/settings', { data: { language } })
    expect(settings.ok()).toBeTruthy()
    await openFarming(page)
    const button = page.getByTestId('code-new-agent')
    const label = button.locator('.code-nav-label')
    await expect(button).toHaveAccessibleName(language === 'zh' ? '新建 Agent' : 'New Agent')
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await resizeSidebar(page, 390)
      await expect(label).toBeVisible()
      const height = (await button.boundingBox())!.height
      const measurements = []
      for (const width of [220, 296, 360, 390]) {
        await resizeSidebar(page, width)
        const toolbar = await toolbarProjection(page)
        measurements.push({ width, ...toolbar })
        if (width < 390) {
          expect(toolbar.contentWidth).toBeLessThanOrEqual(toolbar.labelThreshold)
          await expect(label).toBeHidden()
          await expect(button.locator('kbd')).toBeHidden()
        } else {
          expect(toolbar.contentWidth).toBeGreaterThan(toolbar.labelThreshold)
          await expect(label).toBeVisible()
          expect(await label.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
        }
        expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth)
        for (const target of toolbar.targets) {
          expect(target.name).toBeTruthy()
          expect(target.tabIndex).toBeGreaterThanOrEqual(0)
          expect(target.width).toBeGreaterThanOrEqual(24)
          expect(target.height).toBeGreaterThanOrEqual(24)
          expect(target.left).toBeGreaterThanOrEqual(toolbar.left)
          expect(target.right).toBeLessThanOrEqual(toolbar.right)
          expect(target.top).toBeGreaterThanOrEqual(toolbar.top)
          expect(target.bottom).toBeLessThanOrEqual(toolbar.bottom)
        }
        for (let index = 0; index < toolbar.targets.length; index++) {
          for (const other of toolbar.targets.slice(index + 1)) {
            const target = toolbar.targets[index]
            expect(target.right <= other.left || other.right <= target.left || target.bottom <= other.top || other.bottom <= target.top).toBe(true)
          }
        }
        await expect(button.locator('.code-nav-icon')).toBeVisible()
        expect((await button.boundingBox())!.height).toBe(height)
        await page.mouse.move(600, 400)
        await page.locator('.code-nav-top-row').screenshot({
          path: testInfo.outputPath(`new-agent-${language}-${appearance}-${width}.png`),
          animations: 'disabled',
        })
      }
      fs.writeFileSync(testInfo.outputPath(`new-agent-${language}-${appearance}-geometry.json`), JSON.stringify(measurements, null, 2))
      await resizeSidebar(page, 220)
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('input-dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('input-dialog')).toBeHidden()
      await button.focus()
      const targets = page.locator('.code-nav-top-row button')
      for (let index = 1; index < await targets.count(); index++) {
        await page.keyboard.press('Tab')
        await expect(targets.nth(index)).toBeFocused()
      }
    }
  })
}

test('ends sidebar resize when a released mouse re-enters without pointerup', async ({ page }) => {
  await openFarming(page)
  const sidebar = page.getByTestId('code-sidebar')
  const resizer = page.getByTestId('code-sidebar-resizer')
  const resizerBox = await resizer.boundingBox()
  if (!resizerBox) throw new Error('Sidebar resize handle is unavailable')
  const pointerY = resizerBox.y + Math.min(120, resizerBox.height / 2)
  await resizer.evaluate(element => {
    element.addEventListener('pointerdown', event => {
      element.setAttribute('data-test-pointer-id', String(event.pointerId))
    }, { once: true })
  })
  await page.mouse.move(resizerBox.x + resizerBox.width / 2, pointerY)
  await page.mouse.down()
  const pointerId = Number(await resizer.getAttribute('data-test-pointer-id'))
  expect(await resizer.evaluate((element, id) => element.hasPointerCapture(id), pointerId)).toBe(true)

  await resizer.dispatchEvent('pointermove', {
    pointerId,
    pointerType: 'mouse',
    isPrimary: true,
    buttons: 0,
    clientX: resizerBox.x + 80,
    clientY: pointerY,
  })
  await expect(page.locator('body')).not.toHaveClass(/code-resizing-sidebar/)
  const releasedWidth = Math.round((await sidebar.boundingBox())?.width ?? 0)

  await resizer.dispatchEvent('pointermove', {
    pointerId,
    pointerType: 'mouse',
    isPrimary: true,
    buttons: 0,
    clientX: resizerBox.x - 80,
    clientY: pointerY,
  })
  await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(releasedWidth)
  await page.mouse.up()
})

async function rowProjection(row: ReturnType<Page['locator']>) {
  return row.evaluate(element => {
    const title = element.querySelector<HTMLElement>('.code-agent-name')
    const provider = element.querySelector<HTMLElement>('.code-agent-row-provider-icon')
    const age = element.querySelector<HTMLElement>('.code-agent-relative-age')
    const detail = element.querySelector<HTMLElement>('.code-agent-meta')
    const sidebar = element.closest<HTMLElement>('.code-sidebar')
    if (!title || !provider || !age || !detail) throw new Error('Responsive Agent row fields are missing')
    const titleStyle = getComputedStyle(title)
    const providerIcon = provider.querySelector<HTMLElement>('.agent-launch-icon')
    const rowRect = (element as HTMLElement).getBoundingClientRect()
    const sidebarRect = sidebar?.getBoundingClientRect()
    return {
      rowHeight: Math.round(rowRect.height),
      rowRightGap: sidebarRect ? Math.round(sidebarRect.right - rowRect.right) : Number.POSITIVE_INFINITY,
      title: title.textContent,
      titleClientWidth: Math.round(title.getBoundingClientRect().width),
      titleScrollWidth: title.scrollWidth,
      titleTextOverflow: titleStyle.textOverflow,
      titleMaskImage: titleStyle.maskImage || titleStyle.getPropertyValue('-webkit-mask-image'),
      providerDisplay: getComputedStyle(provider).display,
      providerIconSize: providerIcon ? Math.round(providerIcon.getBoundingClientRect().width) : 0,
      titleFontSize: Number.parseFloat(titleStyle.fontSize),
      ageDisplay: getComputedStyle(age).display,
      detailDisplay: getComputedStyle(detail).display,
      detail: detail.textContent,
    }
  })
}

test('reveals more Agent row information as the sidebar widens', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'responsive-agent-row')
  fs.mkdirSync(projectDir, { recursive: true })
  const longTitle = 'public static void main(String[] args) — verify adaptive Agent row information'

  await openFarming(page)
  const createResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace: projectDir },
  })
  expect(createResponse.ok()).toBeTruthy()
  const { agentId } = await createResponse.json() as { agentId: string }
  expect(agentId).toBeTruthy()

  const renameResponse = await page.request.patch(`/farming/api/agents/${agentId}`, {
    data: { customTitle: longTitle },
  })
  expect(renameResponse.ok()).toBeTruthy()

  const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  const title = row.locator('.code-agent-name')
  await expect(title).toHaveText(longTitle)
  await expect(row.getByTestId('code-agent-row-age')).toHaveCount(1)

  const compact = await rowProjection(row)
  expect(compact.titleScrollWidth).toBeGreaterThan(compact.titleClientWidth)
  expect(compact.titleTextOverflow).toBe('clip')
  expect(compact.titleMaskImage).toContain('linear-gradient')
  expect(compact.providerDisplay).toBe('none')
  expect(compact.ageDisplay).toBe('none')
  expect(compact.detailDisplay).toBe('none')

  await row.hover()
  const actionCover = await row.locator('.code-agent-row-actions').evaluate(element => {
    const style = getComputedStyle(element)
    return {
      backgroundImage: style.backgroundImage,
      maskImage: style.maskImage || style.getPropertyValue('-webkit-mask-image'),
    }
  })
  expect(actionCover.backgroundImage.match(/linear-gradient/g)).toHaveLength(1)
  expect(actionCover.maskImage).toBe('none')
  const titleCard = page.getByTestId('code-agent-hover-title-card')
  const agentPreview = page.getByTestId('code-agent-hover-preview')
  await expect(agentPreview).toBeVisible()
  await expect(titleCard).toHaveCount(0)
  await expect(agentPreview.getByTestId('code-agent-hover-preview-home')).toHaveCount(0)
  await expect(agentPreview.locator('strong')).toHaveText(longTitle)
  await expect(agentPreview.locator('strong')).toHaveCSS('white-space', 'normal')
  await expect(agentPreview.locator('strong')).toHaveCSS('font-size', '15px')
  await expect(agentPreview.locator('strong')).toHaveCSS('font-weight', '500')
  expect(await agentPreview.evaluate(element => {
    const probe = document.createElement('span')
    probe.style.color = getComputedStyle(element).getPropertyValue('--code-bg-raised')
    element.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    return getComputedStyle(element).backgroundColor === expected
  })).toBe(true)
  const previewBox = await agentPreview.boundingBox()
  expect(previewBox).not.toBeNull()
  expect(previewBox!.y + previewBox!.height).toBeLessThanOrEqual(page.viewportSize()!.height - 8)
  await page.mouse.move(1000, 100)
  await expect(agentPreview).toHaveCount(0)

  const projectGroup = page.getByTestId('code-project-group').filter({ has: row })
  const projectRow = projectGroup.locator('.code-project-row')
  await projectGroup.getByTestId('code-project-title').hover()
  await projectGroup.getByTestId('code-project-actions').click()
  const projectMenu = page.getByTestId('code-project-context-menu')
  await expect(projectMenu).toBeVisible()
  const pinProject = projectMenu.getByRole('menuitem', { name: 'Pin project' })
  await expect(pinProject).not.toBeFocused()
  await expect(pinProject.locator('svg[data-icon-kind="pin"]')).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await expect(pinProject).toBeFocused()
  await row.hover()
  // The preview must remain suppressed for the menu's full hover-suppression window.
  await page.waitForTimeout(1700)
  await expect(page.getByTestId('code-agent-hover-title-card')).toHaveCount(0)
  await expect(page.getByTestId('code-agent-hover-preview')).toHaveCount(0)
  await projectGroup.getByTestId('code-project-title').hover()
  // The project preview uses the same deliberate hover-suppression window.
  await page.waitForTimeout(1700)
  await expect(page.getByTestId('code-project-hover-preview')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const projectActions = projectGroup.getByTestId('code-project-actions')
  await expect(projectActions).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(projectMenu).toBeVisible()
  await expect(pinProject).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(projectActions).toBeFocused()
  await page.keyboard.press('Space')
  await expect(projectMenu).toBeVisible()
  await expect(pinProject).toBeFocused()
  await page.keyboard.press('Escape')
  const mountResponse = await page.request.post('/farming/api/projects/mount', {
    data: { workspace: projectDir },
  })
  expect(mountResponse.ok()).toBeTruthy()
  const pinResponse = await page.request.post('/farming/api/projects/pin', {
    data: { workspace: projectDir, pinned: true },
  })
  expect(pinResponse.ok()).toBeTruthy()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/settings')
    const data = await response.json()
    return data.settings?.pinnedProjectWorkspaces?.includes(projectDir) === true
  }).toBe(true)
  await projectGroup.getByTestId('code-project-actions').click()
  const unpinProject = page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Unpin project' })
  await expect(unpinProject).toBeVisible()
  await expect(unpinProject.locator('svg[data-icon-kind="unpin"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  const unpinResponse = await page.request.post('/farming/api/projects/pin', {
    data: { workspace: projectDir, pinned: false },
  })
  expect(unpinResponse.ok()).toBeTruthy()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/settings')
    const data = await response.json()
    return data.settings?.pinnedProjectWorkspaces?.includes(projectDir) === true
  }).toBe(false)
  await page.evaluate(id => {
    const testWindow = window as typeof window & {
      __farmingAgentActivityTest?: { update: (agentId: string, patch: unknown) => void }
    }
    testWindow.__farmingAgentActivityTest?.update(id, {
      runtimeObservation: {
        kind: 'shell',
        phase: 'working',
        confidence: 'authoritative',
        source: 'structured-runtime',
        observerVersion: 'project-hover-test',
        observedAt: Date.now(),
      },
    })
  }, agentId)
  await expect(row).not.toHaveClass(/unread/)
  await expect(row.locator('.code-agent-dot.turn-active')).toHaveCount(1)
  const activeTitlePresentation = await row.evaluate(element => {
    const title = element.querySelector<HTMLElement>('.code-agent-name')
    if (!title) throw new Error('Active Agent row presentation is missing')
    const titleStyle = getComputedStyle(title)
    return {
      textOverflow: titleStyle.textOverflow,
      maskImage: titleStyle.maskImage || titleStyle.getPropertyValue('-webkit-mask-image'),
    }
  })
  expect(activeTitlePresentation.textOverflow).toBe('clip')
  expect(activeTitlePresentation.maskImage).toContain('linear-gradient')
  await row.hover()
  const hoverActionLayers = await row.evaluate(element => {
    const dot = element.querySelector<HTMLElement>('.code-agent-dot.turn-active')
    const actions = element.querySelector<HTMLElement>('.code-agent-row-actions')
    if (!dot || !actions) throw new Error('Active Agent row actions are missing')
    return {
      actionsZIndex: getComputedStyle(actions).zIndex,
      dotOpacity: getComputedStyle(dot).opacity,
    }
  })
  expect(hoverActionLayers.actionsZIndex).toBe('3')
  expect(hoverActionLayers.dotOpacity).toBe('0')
  await page.mouse.move(1000, 100)
  await projectGroup.getByTestId('code-project-title').hover()
  const projectPreview = page.getByTestId('code-project-hover-preview')
  await expect(projectPreview).toBeVisible()
  await expect(projectPreview).toContainText(path.basename(projectDir))
  await expect(projectPreview).toContainText('1 Agent · 0 unread · 1 running')
  await expect(projectPreview).toContainText(projectDir)
  expect(await projectPreview.evaluate(element => {
    const probe = document.createElement('span')
    probe.style.color = getComputedStyle(element).getPropertyValue('--code-bg-raised')
    element.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    return getComputedStyle(element).backgroundColor === expected
  })).toBe(true)
  await expect(projectPreview.getByTestId('code-project-hover-preview-workspace')).toHaveCSS('font-size', '13px')
  await page.mouse.move(1000, 100)
  await expect(projectPreview).toHaveCount(0)
  await page.evaluate(id => {
    const testWindow = window as typeof window & {
      __farmingAgentActivityTest?: { update: (agentId: string, patch: unknown) => void }
    }
    testWindow.__farmingAgentActivityTest?.update(id, {
      unread: false,
      runtimeObservation: {
        kind: 'shell',
        phase: 'idle',
        confidence: 'authoritative',
        source: 'structured-runtime',
        observerVersion: 'project-hover-test',
        observedAt: Date.now(),
      },
    })
  }, agentId)
  await expect(row).not.toHaveClass(/unread/)
  await expect(row.getByTestId('code-agent-row-age')).toHaveCount(1)

  await resizeSidebar(page, 480)
  const roomy = await rowProjection(row)
  expect(roomy.title).toBe(longTitle)
  expect(roomy.rowHeight).toBe(compact.rowHeight)
  expect(roomy.titleClientWidth).toBeGreaterThan(compact.titleClientWidth + 100)
  expect(roomy.providerDisplay).not.toBe('none')
  expect(roomy.providerIconSize).toBe(roomy.titleFontSize)
  expect(roomy.rowRightGap).toBeLessThanOrEqual(14)
  expect(roomy.ageDisplay).not.toBe('none')
  expect(roomy.detailDisplay).toBe('none')

  await resizeSidebar(page, 700)
  const wide = await rowProjection(row)
  expect(wide.rowHeight).toBe(compact.rowHeight)
  expect(wide.providerDisplay).not.toBe('none')
  expect(wide.ageDisplay).not.toBe('none')
  expect(wide.detailDisplay).toBe('block')
  expect(wide.detail).toBe('bash')
})

test('shows only non-default Agent Homes in the Agent hover preview', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-home-hover-preview')
  const sessionId = 'agent-home-hover-session'
  fs.mkdirSync(projectDir, { recursive: true })
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      sessions: [{
        provider: 'codex',
        providerName: 'Codex',
        providerHomeId: 'review',
        id: sessionId,
        title: 'Review Home Agent',
        workspace: projectDir,
        updatedAt: new Date().toISOString(),
        archived: false,
        pinned: false,
        unread: false,
        projectless: false,
      }],
      nextCursor: '',
      hasMore: false,
      total: 1,
    }),
  }))
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: {
      operation: 'add',
      sessionKeys: [encodeProviderSessionKey('codex', sessionId, 'review')],
    },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  await openFarming(page)
  const row = page.getByTestId('code-active-session-row').filter({ hasText: 'Review Home Agent' })
  await expect(row).toBeVisible()
  await row.hover()

  const home = page.getByTestId('code-agent-hover-preview-home')
  await expect(home).toBeVisible()
  await expect(home).toHaveText('review')
})

test('resumes a detached session by clicking its ordinary sidebar row', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'sidebar-session-resume')
  const sessionId = 'sidebar-session-resume-id'
  fs.mkdirSync(projectDir, { recursive: true })
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      sessions: [{
        provider: 'codex',
        providerName: 'Codex',
        providerHomeId: 'review',
        id: sessionId,
        title: 'Resume from sidebar row',
        workspace: projectDir,
        updatedAt: new Date().toISOString(),
        archived: false,
        pinned: false,
        unread: false,
        projectless: false,
      }],
      nextCursor: '',
      hasMore: false,
      total: 1,
    }),
  }))
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: {
      operation: 'add',
      sessionKeys: [encodeProviderSessionKey('codex', sessionId, 'review')],
    },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  const resumeRequests: unknown[] = []
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/resume`, async route => {
    resumeRequests.push(route.request().postDataJSON())
    await route.fulfill({
      contentType: 'application/json',
      status: 201,
      body: JSON.stringify({ agentId: 'sidebar-session-resumed-agent', projectWorkspace: projectDir }),
    })
  })

  await openFarming(page)
  const row = page.getByTestId('code-active-session-row').filter({ hasText: 'Resume from sidebar row' })
  await expect(row).toHaveCount(1)
  await row.click()
  await expect.poll(() => resumeRequests.length).toBe(1)
  expect(resumeRequests).toEqual([expect.objectContaining({ providerHomeId: 'review' })])
  await expect(row).toHaveCount(1)
})

test('pins and unpins a session from the row actions', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'sidebar-session-pin')
  const sessionId = 'sidebar-session-pin-id'
  fs.mkdirSync(projectDir, { recursive: true })
  let pinned = false
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      sessions: [{
        provider: 'codex',
        providerName: 'Codex',
        providerHomeId: 'review',
        id: sessionId,
        title: 'Pin from sidebar row',
        workspace: projectDir,
        updatedAt: new Date().toISOString(),
        archived: false,
        pinned,
        unread: false,
        projectless: false,
      }],
      nextCursor: '',
      hasMore: false,
      total: 1,
    }),
  }))
  const sessionKey = encodeProviderSessionKey('codex', sessionId, 'review')
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: { operation: 'add', sessionKeys: [sessionKey] },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  const pinRequests: unknown[] = []
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}`, async route => {
    const body = route.request().postDataJSON() as { pinned?: boolean }
    pinRequests.push(body)
    pinned = body.pinned === true
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true }) })
  })

  await openFarming(page)
  const sessionRow = () => page.getByTestId('code-active-session-row').filter({ hasText: 'Pin from sidebar row' })
  await sessionRow().hover()
  await sessionRow().getByTestId('code-agent-row-pin').click()
  await expect.poll(() => pinRequests.length).toBe(1)
  expect(pinRequests[0]).toEqual({ pinned: true, providerHomeId: 'review' })
  const pinnedRow = page.getByTestId('code-pinned-section').getByTestId('code-active-session-row').filter({ hasText: 'Pin from sidebar row' })
  await expect(pinnedRow).toHaveCount(1)
  const bellIcon = page.getByTestId('code-pinned-dynamic-toggle').locator('svg')
  await expect(bellIcon).toHaveAttribute('viewBox', '0 0 16 16')
  await expect(bellIcon).toHaveAttribute('stroke-width', '1.25')

  await pinnedRow.hover()
  const pinnedActionColors = await pinnedRow.evaluate(element => ({
    archive: getComputedStyle(element.querySelector<HTMLElement>('[data-testid="code-agent-row-archive"]')!).color,
    pin: getComputedStyle(element.querySelector<HTMLElement>('[data-testid="code-agent-row-pin"]')!).color,
  }))
  expect(pinnedActionColors.pin).toBe(pinnedActionColors.archive)
  await pinnedRow.getByTestId('code-agent-row-pin').click()
  await expect.poll(() => pinRequests.length).toBe(2)
  expect(pinRequests[1]).toEqual({ pinned: false, providerHomeId: 'review' })
  await expect(pinnedRow).toHaveCount(0)
  await expect(sessionRow()).toHaveCount(1)
})

test('keeps a session row on Archive failure and restores it through Undo after confirmed Archive', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'sidebar-session-archive')
  const sessionId = 'sidebar-session-archive-id'
  fs.mkdirSync(projectDir, { recursive: true })
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      sessions: [{
        provider: 'codex',
        providerName: 'Codex',
        providerHomeId: 'review',
        id: sessionId,
        title: 'Archive from sidebar row',
        workspace: projectDir,
        updatedAt: new Date().toISOString(),
        archived: false,
        pinned: false,
        unread: false,
        projectless: false,
      }],
      nextCursor: '',
      hasMore: false,
      total: 1,
    }),
  }))
  const sessionKey = encodeProviderSessionKey('codex', sessionId, 'review')
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: { operation: 'add', sessionKeys: [sessionKey] },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  const archiveRequests: unknown[] = []
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/archive`, async route => {
    archiveRequests.push(route.request().postDataJSON())
    if (archiveRequests.length === 1) {
      await route.fulfill({
        contentType: 'application/json',
        status: 409,
        body: JSON.stringify({ error: 'Provider Archive failed' }),
      })
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, sessionKey, mainPageSessionKeys: [] }),
    })
  })
  const unarchiveRequests: unknown[] = []
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/unarchive`, async route => {
    unarchiveRequests.push(route.request().postDataJSON())
    if (unarchiveRequests.length === 1) {
      await route.fulfill({
        contentType: 'application/json',
        status: 409,
        body: JSON.stringify({ error: 'Provider Undo failed' }),
      })
      return
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, sessionKey, mainPageSessionKeys: [sessionKey] }),
    })
  })

  await openFarming(page)
  const row = page.getByTestId('code-active-session-row').filter({ hasText: 'Archive from sidebar row' })
  await expect(row).toHaveCount(1)
  await row.hover()
  await expect(row.getByTestId('code-agent-row-pin')).toBeVisible()
  await row.getByTestId('code-agent-row-archive').click()
  await expect(page.getByTestId('code-copy-toast')).toContainText('Provider Archive failed')
  await expect(row).toHaveCount(1)

  await row.hover()
  await row.getByTestId('code-agent-row-archive').click()
  await expect.poll(() => archiveRequests.length).toBe(2)
  expect(archiveRequests).toEqual([
    { providerHomeId: 'review' },
    { providerHomeId: 'review' },
  ])
  await expect(row).toHaveCount(0)
  const archiveToast = page.getByTestId('code-archive-toast')
  await expect(archiveToast).toContainText('Archived chat')
  await expect(archiveToast).toContainText('Codex · Archive from sidebar row')
  const archiveToastBox = await archiveToast.boundingBox()
  expect(archiveToastBox?.y).toBeLessThan(120)
  const archiveLabelBox = await archiveToast.locator('.code-archive-toast-label').boundingBox()
  const archiveSessionBox = await archiveToast.locator('.code-archive-toast-session').boundingBox()
  expect(archiveSessionBox?.y).toBeGreaterThan(archiveLabelBox?.y ?? Number.POSITIVE_INFINITY)
  const undoColors = await archiveToast.getByTestId('code-archive-toast-undo').evaluate(element => {
    const accentProbe = document.createElement('span')
    accentProbe.style.color = 'var(--code-accent)'
    document.body.append(accentProbe)
    const accent = getComputedStyle(accentProbe).color
    accentProbe.remove()
    return {
      accent,
      background: getComputedStyle(element).backgroundColor,
    }
  })
  expect(undoColors.background).not.toBe(undoColors.accent)
  await page.setViewportSize({ width: 390, height: 844 })
  const narrowArchiveToastBox = await archiveToast.boundingBox()
  expect(narrowArchiveToastBox?.x).toBeGreaterThanOrEqual(8)
  expect((narrowArchiveToastBox?.x ?? 0) + (narrowArchiveToastBox?.width ?? 0)).toBeLessThanOrEqual(382)
  await page.setViewportSize({ width: 1440, height: 900 })
  await archiveToast.getByTestId('code-archive-toast-undo').click()
  await expect.poll(() => unarchiveRequests.length).toBe(1)
  await expect(archiveToast).toContainText('Provider Undo failed')
  await expect(row).toHaveCount(0)
  await archiveToast.getByTestId('code-archive-toast-undo').click()
  await expect.poll(() => unarchiveRequests.length).toBe(2)
  expect(unarchiveRequests).toEqual([
    { providerHomeId: 'review' },
    { providerHomeId: 'review' },
  ])
  await expect(archiveToast).toHaveCount(0)
  await expect(row).toHaveCount(1)
})

test('reconciles a later successful Undo after an uncertain transport failure', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'archive-undo-reconcile')
  const sessionId = 'archive-undo-reconcile-id'
  const sessionKey = encodeProviderSessionKey('codex', sessionId, 'review')
  fs.mkdirSync(projectDir, { recursive: true })
  const session = {
    provider: 'codex',
    providerName: 'Codex',
    providerHomeId: 'review',
    id: sessionId,
    title: 'Reconcile uncertain Undo',
    workspace: projectDir,
    updatedAt: new Date().toISOString(),
    archived: false,
    pinned: false,
    unread: false,
    projectless: false,
  }
  const inventoryRequests: string[] = []
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => {
    inventoryRequests.push(route.request().url())
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ sessions: [session], nextCursor: '', hasMore: false, total: 1 }),
    })
  })
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: { operation: 'add', sessionKeys: [sessionKey] },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  let uncertainUndoStarted = false
  let reconciliationReads = 0
  await page.route('**/farming/api/settings', async route => {
    const upstream = await route.fetch()
    const data = await upstream.json() as { settings?: Record<string, unknown> }
    if (uncertainUndoStarted) reconciliationReads += 1
    await route.fulfill({
      response: upstream,
      json: {
        ...data,
        settings: {
          ...data.settings,
          mainPageSessionKeys: uncertainUndoStarted
            ? (reconciliationReads >= 2 ? [sessionKey] : [])
            : [sessionKey],
        },
      },
    })
  })
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/archive`, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ success: true, sessionKey, mainPageSessionKeys: [] }),
  }))
  await page.route(`**/farming/api/agent-sessions/codex/${sessionId}/unarchive`, async route => {
    uncertainUndoStarted = true
    await route.abort('failed')
  })

  await openFarming(page)
  const row = page.getByTestId('code-active-session-row').filter({ hasText: 'Reconcile uncertain Undo' })
  await row.hover()
  await row.getByTestId('code-agent-row-archive').click()
  await expect(row).toHaveCount(0)
  const archiveToast = page.getByTestId('code-archive-toast')
  await archiveToast.getByTestId('code-archive-toast-undo').click()
  await expect(archiveToast).toContainText('Failed to fetch')
  await expect.poll(() => reconciliationReads, { timeout: 5_000 }).toBeGreaterThanOrEqual(2)
  await expect.poll(() => inventoryRequests.some(url => new URL(url).searchParams.get('force') === '1')).toBe(true)
  await expect(row).toHaveCount(1)
})

test('closes the Archive notice and uses View to focus the archived History session', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'archive-notice-actions')
  const closeSessionId = 'archive-notice-close-id'
  const viewSessionId = 'archive-notice-view-id'
  fs.mkdirSync(projectDir, { recursive: true })
  const sessions = [
    {
      provider: 'codex',
      providerName: 'Codex',
      providerHomeId: 'review',
      id: closeSessionId,
      title: 'Close archived notice',
      workspace: projectDir,
      updatedAt: new Date().toISOString(),
      archived: false,
      pinned: false,
      unread: false,
      projectless: false,
    },
    {
      provider: 'codex',
      providerName: 'Codex',
      providerHomeId: 'review',
      id: viewSessionId,
      title: 'View archived History session',
      workspace: projectDir,
      updatedAt: new Date().toISOString(),
      archived: false,
      pinned: false,
      unread: false,
      projectless: false,
    },
  ]
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ sessions, nextCursor: '', hasMore: false, total: sessions.length }),
  }))
  await page.route(/\/farming\/api\/agent-sessions\/search(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ sessions: [{ ...sessions[1], archived: true }], total: 1 }),
  }))

  const closeSessionKey = encodeProviderSessionKey('codex', closeSessionId, 'review')
  const viewSessionKey = encodeProviderSessionKey('codex', viewSessionId, 'review')
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: { operation: 'add', sessionKeys: [closeSessionKey, viewSessionKey] },
  })
  expect(membershipResponse.ok()).toBeTruthy()

  await page.route(`**/farming/api/agent-sessions/codex/${closeSessionId}/archive`, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ success: true, sessionKey: closeSessionKey, mainPageSessionKeys: [viewSessionKey] }),
  }))
  await page.route(`**/farming/api/agent-sessions/codex/${viewSessionId}/archive`, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ success: true, sessionKey: viewSessionKey, mainPageSessionKeys: [] }),
  }))

  await openFarming(page)
  const closeRow = page.getByTestId('code-active-session-row').filter({ hasText: 'Close archived notice' })
  await closeRow.hover()
  await closeRow.getByTestId('code-agent-row-archive').click()
  const archiveToast = page.getByTestId('code-archive-toast')
  await expect(archiveToast).toBeVisible()
  await archiveToast.getByTestId('code-archive-toast-close').click()
  await expect(archiveToast).toHaveCount(0)

  const viewRow = page.getByTestId('code-active-session-row').filter({ hasText: 'View archived History session' })
  await viewRow.hover()
  await viewRow.getByTestId('code-agent-row-archive').click()
  await archiveToast.getByTestId('code-archive-toast-view').click()
  await expect(page.getByTestId('code-history-panel')).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveValue(viewSessionId)
  const historyCard = page.getByTestId('code-session-history-card').filter({ hasText: 'View archived History session' })
  await expect(historyCard).toHaveCount(1)
  await expect(historyCard.getByTestId('code-session-history-primary')).toBeFocused()
})

test('hides Agent row actions after hover and focus leave, and reveals keyboard actions', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-row-actions')
  fs.mkdirSync(projectDir, { recursive: true })

  await openFarming(page)
  const createResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace: projectDir },
  })
  expect(createResponse.ok()).toBeTruthy()
  const { agentId } = await createResponse.json() as { agentId: string }
  const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  const actions = row.locator('.code-agent-row-actions')

  await expect(row).toBeVisible()
  await row.click()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions).toHaveCSS('z-index', '3')
  const flagIcon = row.getByTestId('code-agent-row-follow-up').locator('svg')
  await expect(flagIcon).toHaveAttribute('viewBox', '0 0 16 16')
  await expect(flagIcon).toHaveAttribute('stroke-width', '1.25')
  const flagIconBox = await flagIcon.boundingBox()
  expect(flagIconBox?.width).toBe(16)
  expect(flagIconBox?.height).toBe(16)

  await page.mouse.move(1000, 100)
  await row.evaluate(element => (element as HTMLElement).blur())
  await expect(actions).toHaveCSS('opacity', '0')
  await row.evaluate(element => (element as HTMLElement).focus())
  await expect(row).toBeFocused()
  await expect(actions).toHaveCSS('opacity', '1')

  await page.keyboard.press('Tab')
  await expect(row.getByTestId('code-agent-row-follow-up')).toBeFocused()
  await expect(actions).toHaveCSS('opacity', '1')
  await page.keyboard.press('Tab')
  await expect(row.getByTestId('code-agent-row-pin')).toBeFocused()
  await expect(actions).toHaveCSS('opacity', '1')
})
