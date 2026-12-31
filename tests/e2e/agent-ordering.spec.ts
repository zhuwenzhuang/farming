import fs from 'node:fs'
import path from 'node:path'
import { projectFilesWorkspaceId } from '../../src/lib/project-workspaces'
import { expect, openFarming, test } from './fixtures'

async function createControlAgent(page: import('@playwright/test').Page, workspace: string, customTitle?: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace, customTitle },
  })
  expect(response.ok()).toBeTruthy()
  const data = await response.json() as { agentId?: string }
  expect(data.agentId).toBeTruthy()
  return data.agentId as string
}

async function projectAgentIds(project: import('@playwright/test').Locator) {
  return project.getByTestId('code-agent-row').evaluateAll(rows => rows
    .map(row => row.getAttribute('data-agent-id'))
    .filter((id): id is string => Boolean(id)))
}

async function orderedProjectIds(page: import('@playwright/test').Page, projectIds: string[]) {
  return page.getByTestId('code-project-title').evaluateAll((titles, expectedIds) => {
    const expected = new Set(expectedIds)
    return titles
      .map(title => title.getAttribute('data-project-id'))
      .filter((id): id is string => Boolean(id && expected.has(id)))
  }, projectIds)
}

async function mockPaginatedProjectSessions(page: import('@playwright/test').Page, projectDir: string, count = 6) {
  const sessionIds = Array.from({ length: count }, (_, index) => `019f0000-0000-7000-8000-${String(index).padStart(12, '0')}`)
  await page.route(/\/farming\/api\/agent-sessions(?:\?.*)?$/, async route => {
    const now = Date.now()
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        sessions: sessionIds.map((id, index) => ({
          provider: 'codex',
          providerName: 'Codex',
          capabilities: ['resume'],
          id,
          title: `Pagination session ${index + 1}`,
          cwd: projectDir,
          workspace: projectDir,
          updatedAt: new Date(now - index * 60_000).toISOString(),
          createdAt: new Date(now - (index + 60) * 60_000).toISOString(),
          archived: false,
          pinned: false,
          unread: false,
          projectless: false,
          source: 'codex',
        })),
        total: sessionIds.length,
      }),
    })
  })
  const membershipResponse = await page.request.post('/farming/api/main-page-agent-sessions', {
    data: {
      operation: 'add',
      sessionKeys: sessionIds.map(id => `agent-session:codex:${id}`),
    },
  })
  expect(membershipResponse.ok()).toBeTruthy()
}

test('keeps Agent pagination controls out of arrow-key Agent navigation', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-pagination-keyboard')
  fs.mkdirSync(projectDir, { recursive: true })

  for (let index = 0; index < 6; index += 1) {
    await createControlAgent(page, projectDir)
  }
  await openFarming(page)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const showMoreAgents = project.getByTestId('code-agent-show-more')
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(showMoreAgents).toBeVisible()
  const activeAgent = page.locator('[data-testid="code-agent-row"].active')
  await expect(activeAgent).toHaveCount(1)
  const activeAgentId = await activeAgent.getAttribute('data-agent-id')

  await showMoreAgents.focus()
  await showMoreAgents.press('ArrowDown')

  await expect(showMoreAgents).toBeFocused()
  await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${activeAgentId}"]`)).toHaveClass(/active/)
})

test('shows one progressive pagination action across Agents and sessions', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-pagination-labels')
  fs.mkdirSync(projectDir, { recursive: true })
  await mockPaginatedProjectSessions(page, projectDir)

  for (let index = 0; index < 6; index += 1) {
    await createControlAgent(page, projectDir)
  }
  await openFarming(page)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const showMoreAgents = project.getByTestId('code-agent-show-more')
  const showMoreSessions = project.getByTestId('code-session-show-more')
  await expect(showMoreAgents).toBeVisible()
  await expect(showMoreSessions).toHaveCount(0)
  await expect(project.getByText('Show more', { exact: true })).toHaveCount(1)
  await expect(showMoreAgents).toHaveAttribute('aria-label', 'Show 1 more Agent')
  await expect(showMoreAgents.locator('.code-agent-name')).toHaveText('Show more')

  await showMoreAgents.click()
  await expect(showMoreAgents).toHaveCount(0)
  await expect(showMoreSessions).toBeVisible()
  await expect(project.getByText('Show more', { exact: true })).toHaveCount(1)
  await expect(showMoreSessions).toHaveAttribute('aria-label', 'Show 1 more Agent session')
  await expect(showMoreSessions.locator('.code-agent-name')).toHaveText('Show more')
})

test('reveals Project sessions in progressive batches', {
  tag: ['@critical-behavior', '@behavior-CODE-SIDEBAR-SESSION-PAGINATION'],
}, async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'session-progressive-pagination')
  fs.mkdirSync(projectDir, { recursive: true })
  await mockPaginatedProjectSessions(page, projectDir, 26)

  await openFarming(page)
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const sessionRows = project.getByTestId('code-active-session-row')
  const showMore = project.getByTestId('code-session-show-more')
  const showLess = project.getByTestId('code-session-show-less')

  await expect(sessionRows).toHaveCount(5)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 5 more Agent sessions')
  await expect(showMore.locator('.code-agent-age')).toHaveText('5')

  await showMore.click()
  await expect(sessionRows).toHaveCount(10)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 10 more Agent sessions')
  await expect(showLess).toBeVisible()

  await showMore.click()
  await expect(sessionRows).toHaveCount(20)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 6 more Agent sessions')

  await showMore.click()
  await expect(sessionRows).toHaveCount(26)
  await expect(showMore).toHaveCount(0)

  await showLess.click()
  await expect(sessionRows).toHaveCount(5)
})

test('reveals Project Agents in progressive batches', {
  tag: ['@critical-behavior', '@behavior-CODE-SIDEBAR-AGENT-PAGINATION'],
}, async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-progressive-pagination')
  fs.mkdirSync(projectDir, { recursive: true })

  for (let offset = 0; offset < 21; offset += 5) {
    await Promise.all(Array.from({ length: Math.min(5, 21 - offset) }, () => (
      createControlAgent(page, projectDir)
    )))
  }
  await openFarming(page)

  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const showMore = project.getByTestId('code-agent-show-more')
  const showLess = project.getByTestId('code-agent-show-less')

  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 5 more Agents')
  await expect(showMore.locator('.code-agent-age')).toHaveText('5')

  await showMore.click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(10)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 10 more Agents')
  await expect(showMore.locator('.code-agent-age')).toHaveText('10')
  await expect(showLess).toBeVisible()

  await showMore.click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(20)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 1 more Agent')
  await expect(showMore.locator('.code-agent-age')).toHaveText('1')

  await showMore.click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(21)
  await expect(showMore).toHaveCount(0)

  await showLess.click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(showMore).toHaveAttribute('aria-label', 'Show 5 more Agents')
})

test('keeps background turns visible across pagination, selection and completion', {
  tag: ['@critical-behavior', '@behavior-CODE-SIDEBAR-AGENT-PAGINATION'],
}, async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'garden-demo')
  fs.mkdirSync(workspace)
  const settings = await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
  expect(settings.ok()).toBeTruthy()
  for (let index = 0; index < 18; index += 1) {
    await createControlAgent(page, workspace, `花园模拟实验 ${index + 1}`)
  }
  await openFarming(page)
  const project = page.getByTestId('code-project-group').filter({ hasText: 'garden-demo' })
  const rows = project.getByTestId('code-agent-row')
  const more = project.getByTestId('code-agent-show-more')
  const less = project.getByTestId('code-agent-show-less')
  await more.click()
  await more.click()
  await expect(rows).toHaveCount(18)
  const order = await projectAgentIds(project)
  await rows.first().click()
  await less.click()
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 5))

  const send = async (id: string, input: string) => {
    const response = await page.request.post(`/farming/api/control/agents/${id}/input`, { data: { input } })
    expect(response.ok()).toBeTruthy()
  }
  // Start work behind Show more, then finish through stdin without a timer race.
  // Keep an idle gap before the workers and another six idle rows after
  // them. Only the trailing rows belong behind Show more.
  const working = order.slice(6, 12)
  await Promise.all(working.map(id => send(id, "read -r result && printf '\\033]9;Simulation complete\\007'\r")))
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 12))
  await expect(project.locator('.code-agent-dot.turn-active:visible')).toHaveCount(6)
  await expect(more).toHaveAttribute('aria-label', '再显示 5 个 Agent')
  const captureProject = async (state: string) => {
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await project.screenshot({ path: testInfo.outputPath(`${state}-${appearance}.png`), animations: 'disabled' })
    }
  }
  await captureProject('active-turns')
  await more.click()
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 17))
  await expect(more).toHaveAttribute('aria-label', '再显示 1 个 Agent')
  await rows.nth(2).click()
  await less.click()
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 12))
  await Promise.all(working.map(id => send(id, 'done\r')))
  await expect(project.locator('.code-agent-dot.turn-active')).toHaveCount(0)
  await expect(project.locator('.code-agent-unread')).toHaveCount(6)
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 12))
  await more.click()
  await less.click()
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 12))
  await captureProject('unread-results')

  // Reading keeps the selected result visible until the user switches away.
  await rows.last().click()
  await expect(project.locator('.code-agent-unread')).toHaveCount(5)
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 12))
  await rows.nth(6).click()
  await expect(project.locator('.code-agent-unread')).toHaveCount(4)
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 11))
  await expect(less).toHaveCount(0)
})

test('reveals a waiting turn even when its unread flag stays set', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'waiting-turn')
  fs.mkdirSync(workspace)
  const ids = []
  for (let index = 0; index < 6; index += 1) ids.push(await createControlAgent(page, workspace))
  // Hold server heartbeats after hydration so only the observation changes.
  let hydrate = true
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    server.onMessage(payload => { if (hydrate) socket.send(payload) })
  })
  await openFarming(page)
  const project = page.getByTestId('code-project-group').filter({ hasText: 'waiting-turn' })
  await expect(project.getByTestId('code-agent-show-more')).toBeVisible()
  const initial = await projectAgentIds(project)
  const hidden = ids.find(id => !initial.includes(id))!
  hydrate = false
  const observe = (phase: 'idle' | 'waiting', unread: boolean) => page.evaluate(({ id, phase, unread }) => {
    if (!window.__farmingAgentActivityTest) throw new Error('Agent activity fixture is unavailable')
    window.__farmingAgentActivityTest.update(id, {
      unread,
      runtimeObservation: {
        kind: 'codex', phase, confidence: 'authoritative', source: 'structured-runtime',
        observerVersion: 'waiting-test', observedAt: Date.now(),
      },
    })
  }, { id: hidden, phase, unread })
  const row = project.locator(`[data-testid="code-agent-row"][data-agent-id="${hidden}"]`)
  await observe('waiting', true)
  await expect(row.locator('.code-agent-dot.turn-active')).toBeVisible()
  await expect.poll(() => projectAgentIds(project)).toEqual([...initial, hidden])
  await expect(project.getByTestId('code-agent-show-more')).toHaveCount(0)
  await expect(project.getByTestId('code-agent-show-less')).toHaveCount(0)
  await observe('idle', true)
  await expect(row.locator('.code-agent-dot.turn-active')).toHaveCount(0)
  await expect(row.locator('.code-agent-unread')).toBeVisible()
  await expect.poll(() => projectAgentIds(project)).toEqual([...initial, hidden])
  await observe('idle', false)
  await expect.poll(() => projectAgentIds(project)).toEqual(initial)
})

test('keeps Agent pagination size stable while selecting rows', {
  tag: ['@critical-behavior', '@behavior-CODE-SIDEBAR-SELECTION-STABILITY'],
}, async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-selection-stability')
  fs.mkdirSync(projectDir, { recursive: true })

  const current = await createControlAgent(page, projectDir)
  await openFarming(page)
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const rows = project.getByTestId('code-agent-row')
  const showMore = project.getByTestId('code-agent-show-more')
  await expect(rows.first()).toHaveClass(/active/)
  const order = [current]
  for (let index = 0; index < 5; index += 1) {
    order.unshift(await createControlAgent(page, projectDir))
  }
  await expect.poll(() => projectAgentIds(project)).toEqual(order)
  await expect(rows.last()).toHaveClass(/active/)
  await expect(showMore).toHaveCount(0)
  await rows.first().click()
  await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 5))
  await expect(showMore).toHaveAttribute('aria-label', 'Show 1 more Agent')

  for (const index of [4, 2, 0, 4]) {
    await rows.nth(index).click()
    await expect.poll(() => projectAgentIds(project)).toEqual(order.slice(0, 5))
    await expect(showMore).toHaveAttribute('aria-label', 'Show 1 more Agent')
  }
})

test('reveals the active Agent in the sidebar after an Agent jump', async ({ page, workspaceRoot }) => {
  const targetProjectDir = path.join(workspaceRoot, 'agent-jump-target')
  const scrolledProjectDir = path.join(workspaceRoot, 'agent-jump-scrolled-project')
  fs.mkdirSync(targetProjectDir, { recursive: true })
  fs.mkdirSync(scrolledProjectDir, { recursive: true })
  for (let index = 0; index < 80; index += 1) {
    fs.writeFileSync(path.join(scrolledProjectDir, `file-${String(index).padStart(2, '0')}.txt`), `${index}\n`)
  }

  await openFarming(page)
  const targetAgentId = await createControlAgent(page, targetProjectDir)
  const scrolledAgentId = await createControlAgent(page, scrolledProjectDir)

  const targetRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${targetAgentId}"]`)
  const scrolledAgentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${scrolledAgentId}"]`)
  const scrolledProject = page.getByTestId('code-project-group').filter({ hasText: path.basename(scrolledProjectDir) })
  await scrolledAgentRow.click()
  await expect(scrolledAgentRow).toHaveClass(/active/)
  await scrolledProject.locator('.code-files-title').click()
  await expect(scrolledProject.getByTestId('code-file-row').last()).toBeVisible()
  await scrolledProject.getByTestId('code-file-row').last().evaluate(element => {
    element.scrollIntoView({ block: 'end' })
  })

  await expect.poll(() => targetRow.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (!scroller) return true
    const rowRect = element.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    return rowRect.bottom > scrollerRect.top && rowRect.top < scrollerRect.bottom
  })).toBe(false)

  await targetRow.evaluate(element => (element as HTMLElement).click())
  await expect(targetRow).toHaveClass(/active/)
  await expect.poll(() => targetRow.evaluate(element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    if (!scroller) return false
    const rowRect = element.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    return rowRect.bottom > scrollerRect.top && rowRect.top < scrollerRect.bottom
  })).toBe(true)
})

test('keeps the Project list anchored when selecting a visible Agent', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'visible-agent-selection')
  fs.mkdirSync(projectDir, { recursive: true })
  for (let index = 0; index < 80; index += 1) {
    fs.writeFileSync(path.join(projectDir, `file-${String(index).padStart(2, '0')}.txt`), `${index}\n`)
  }

  await openFarming(page)
  const targetAgentId = await createControlAgent(page, projectDir)
  const activeAgentId = await createControlAgent(page, projectDir)
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const targetRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${targetAgentId}"]`)
  const activeRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${activeAgentId}"]`)
  const projectList = page.getByTestId('code-project-list')

  await activeRow.click()
  await expect(activeRow).toHaveClass(/active/)
  await project.locator('.code-files-title').click()
  await expect(project.getByTestId('code-file-row').first()).toBeVisible()
  // Keep the target in the viewport while exercising a nonzero scroll offset.
  // Agent rows now scroll normally instead of sticking over the file tree.
  await projectList.evaluate(element => { element.scrollTop = 12 })
  await expect(targetRow).toBeInViewport()

  const beforeScrollTop = await projectList.evaluate(element => element.scrollTop)
  expect(beforeScrollTop).toBeGreaterThan(0)
  const targetBox = await targetRow.boundingBox()
  await page.mouse.click(targetBox!.x + 80, targetBox!.y + targetBox!.height / 2)
  await expect(targetRow).toHaveClass(/active/)
  await expect.poll(() => projectList.evaluate(element => element.scrollTop)).toBe(beforeScrollTop)
})

test('restores Project disclosure without letting late sidebar content hide the active Agent', async ({ page, workspaceRoot }) => {
  const rememberedProjectDir = path.join(workspaceRoot, 'remembered-project-view')
  const activeProjectDir = path.join(workspaceRoot, 'remembered-active-project')
  fs.mkdirSync(rememberedProjectDir, { recursive: true })
  fs.mkdirSync(activeProjectDir, { recursive: true })

  await openFarming(page)
  for (let index = 0; index < 6; index += 1) {
    await createControlAgent(page, rememberedProjectDir)
  }
  const activeAgentId = await createControlAgent(page, activeProjectDir)
  const rememberedProject = page.getByTestId('code-project-group').filter({
    has: page.getByTestId('code-project-title').filter({ hasText: path.basename(rememberedProjectDir) }),
  })
  const activeRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${activeAgentId}"]`)

  await activeRow.click()
  await expect(activeRow).toHaveClass(/active/)
  await rememberedProject.getByTestId('code-agent-show-more').click()
  await expect(rememberedProject.getByTestId('code-agent-row')).toHaveCount(6)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(rememberedProject.getByTestId('code-agent-row')).toHaveCount(6)
  await expect(activeRow).toHaveClass(/active/)
  await expect(activeRow).toBeInViewport()

  const agentVisibility = rememberedProject.getByTestId('code-project-agent-visibility')
  await rememberedProject.getByTestId('code-project-title').hover({ position: { x: 40, y: 10 } })
  await agentVisibility.click({ force: true })
  await expect(agentVisibility).toHaveAttribute('data-collapsed', 'true')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(agentVisibility).toHaveAttribute('data-collapsed', 'true')
  await expect(activeRow).toHaveClass(/active/)
  await expect(activeRow).toBeInViewport()

  await rememberedProject.getByTestId('code-project-title').click()
  await expect(rememberedProject).toHaveAttribute('data-collapsed', 'true')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(rememberedProject).toHaveAttribute('data-collapsed', 'true')
  await expect(activeRow).toHaveClass(/active/)
  await expect(activeRow).toBeInViewport()
})

test('keeps file summary headers below the Project after Agent changes without ResizeObserver', async ({ page, workspaceRoot }, testInfo) => {
  const projectDir = path.join(workspaceRoot, 'agent-sticky-height-sync')
  fs.mkdirSync(projectDir, { recursive: true })
  for (let index = 0; index < 40; index += 1) {
    fs.writeFileSync(path.join(projectDir, `file-${index}.txt`), `${index}\n`)
  }
  const followingProjectDir = path.join(workspaceRoot, 'agent-sticky-height-following-project')
  fs.mkdirSync(followingProjectDir, { recursive: true })
  for (let index = 0; index < 40; index += 1) {
    fs.writeFileSync(path.join(followingProjectDir, `file-${index}.txt`), `${index}\n`)
  }
  await createControlAgent(page, followingProjectDir)
  await createControlAgent(page, projectDir)
  await page.addInitScript(() => {
    class DisabledResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: DisabledResizeObserver,
    })
  })

  await openFarming(page)
  const projects = page.getByTestId('code-project-group')
  await expect(projects).toHaveCount(2)
  const project = projects.first()
  const followingProject = projects.nth(1)
  const filesTitle = project.locator('.code-files-title')
  await filesTitle.click()
  await expect(project.getByTestId('code-file-row').first()).toBeVisible()
  const followingFilesTitle = followingProject.locator('.code-files-title')
  await followingFilesTitle.click()
  await expect(followingProject.getByTestId('code-file-row').first()).toBeVisible()

  await createControlAgent(page, projectDir)
  await createControlAgent(page, followingProjectDir)
  await expect(project.getByTestId('code-agent-row')).toHaveCount(2)
  await project.getByTestId('code-agent-row').first().click()
  await expect(project.getByTestId('code-agent-row').first()).toHaveClass(/active/)
  const filesHeader = project.locator('.code-files-header')
  await filesHeader.evaluate(element => element.scrollIntoView({ block: 'start' }))

  const layout = await project.evaluate(element => {
    const agents = element.querySelector<HTMLElement>('[data-testid="code-agents-section"]')
    const files = element.querySelector<HTMLElement>('.code-files-header')
    if (!agents || !files) return null
    const agentsRect = agents.getBoundingClientRect()
    const filesRect = files.getBoundingClientRect()
    const agentsStyle = getComputedStyle(agents)
    const visibleAgentsHeight = agentsRect.height - Number.parseFloat(agentsStyle.paddingBottom || '0')
    return {
      agentsHeight: visibleAgentsHeight,
      agentsBottom: agentsRect.top + visibleAgentsHeight,
      filesTop: filesRect.top,
      projectBottom: element.closest('.code-project-list')!.getBoundingClientRect().top
        + Number.parseFloat(getComputedStyle(element).getPropertyValue('--code-project-sticky-height')),
    }
  })
  expect(layout).not.toBeNull()
  expect(layout!.agentsBottom).toBeLessThanOrEqual(layout!.projectBottom + 1)
  expect(Math.abs(layout!.filesTop - layout!.projectBottom)).toBeLessThanOrEqual(1)

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.locator('body').evaluate((body, value) => {
      body.dataset.appearance = value
    }, appearance)
    await project.evaluate(async element => {
      const scroller = element.closest<HTMLElement>('.code-project-list')
      const files = element.querySelector<HTMLElement>('.code-files-header')
      if (!scroller || !files) return
      const style = getComputedStyle(element)
      const stickyStackHeight = Number.parseFloat(style.getPropertyValue('--code-project-sticky-height'))
        + files.getBoundingClientRect().height
      const desiredGroupBottom = scroller.getBoundingClientRect().top + stickyStackHeight - 8
      scroller.scrollTop += element.getBoundingClientRect().bottom - desiredGroupBottom
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    await page.mouse.move(1000, 100)
    if (appearance === 'paper') {
      const rowStates = await project.evaluate(element => {
        const active = element.querySelector<HTMLElement>('.code-agent-row.active')
        const inactive = element.querySelector<HTMLElement>('.code-agent-row:not(.active)')
        const sidebar = element.closest<HTMLElement>('[data-testid="code-sidebar"]')
        if (!active || !inactive || !sidebar) return null
        return {
          active: getComputedStyle(active).backgroundColor,
          inactive: getComputedStyle(inactive).backgroundColor,
          sidebar: getComputedStyle(sidebar).backgroundColor,
        }
      })
      expect(rowStates).not.toBeNull()
      expect(rowStates!.inactive).toBe(rowStates!.sidebar)
      expect(rowStates!.active).not.toBe(rowStates!.inactive)
    }
    const screenshotPath = testInfo.outputPath(`sidebar-sticky-release-${appearance}.png`)
    await page.getByTestId('code-sidebar').screenshot({ path: screenshotPath })
    await testInfo.attach(`sidebar-sticky-release-${appearance}`, {
      path: screenshotPath,
      contentType: 'image/png',
    })
  }

  const releaseMotion = await project.evaluate(async element => {
    const scroller = element.closest<HTMLElement>('.code-project-list')
    const projectRow = element.querySelector<HTMLElement>('.code-project-row')
    const agents = element.querySelector<HTMLElement>('[data-testid="code-agents-section"]')
    const files = element.querySelector<HTMLElement>('.code-files-header')
    if (!scroller || !projectRow || !agents || !files) return null

    const projectHeight = Number.parseFloat(
      getComputedStyle(element).getPropertyValue('--code-project-sticky-height')
    )
    const stickyStackHeight = projectHeight + files.getBoundingClientRect().height
    const desiredGroupBottom = scroller.getBoundingClientRect().top + stickyStackHeight - 8
    scroller.scrollTop += element.getBoundingClientRect().bottom - desiredGroupBottom
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    const before = [projectRow, agents, files].map(row => row.getBoundingClientRect().top)
    scroller.scrollTop += 12
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const after = [projectRow, agents, files].map(row => row.getBoundingClientRect().top)
    return after.map((top, index) => Math.round(top - before[index]!))
  })
  expect(releaseMotion).toEqual([-12, -12, -12])
})

test('keeps the active Agent snapshot pseudo inert until drag insertion', async ({ page, workspaceRoot }, testInfo) => {
  const projectDir = path.join(workspaceRoot, 'active-agent-pseudo')
  fs.mkdirSync(projectDir, { recursive: true })

  await openFarming(page)
  const sourceAgentId = await createControlAgent(page, projectDir)
  const targetAgentId = await createControlAgent(page, projectDir)
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })
  const sourceRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${sourceAgentId}"]`)
  const targetRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${targetAgentId}"]`)

  await targetRow.click()
  await expect(targetRow).toHaveClass(/active/)
  await expect.poll(() => targetRow.evaluate(element => {
    const before = getComputedStyle(element, '::before')
    return {
      backgroundColor: before.backgroundColor,
      content: before.content,
    }
  })).toEqual({
    backgroundColor: 'rgba(0, 0, 0, 0)',
    content: 'none',
  })

  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    for (const position of ['before', 'after'] as const) {
      const targetBox = await targetRow.boundingBox()
      expect(targetBox).toBeTruthy()
      await sourceRow.dispatchEvent('dragstart', { dataTransfer })
      await targetRow.dispatchEvent('dragover', {
        dataTransfer,
        clientY: targetBox!.y + (position === 'before' ? 1 : targetBox!.height - 1),
      })
      await expect(targetRow).toHaveClass(new RegExp(`drop-${position}`))
      await expect.poll(() => targetRow.evaluate((element, side) => {
        const line = getComputedStyle(element, side === 'before' ? '::before' : '::after')
        return { content: line.content, height: line.height, edge: side === 'before' ? line.top : line.bottom }
      }, position)).toEqual({ content: '""', height: '2px', edge: '0px' })
      const screenshotPath = testInfo.outputPath(`agent-drag-${appearance}-${position}.png`)
      await project.screenshot({ path: screenshotPath, animations: 'disabled' })
      await testInfo.attach(`agent-drag-${appearance}-${position}`, { path: screenshotPath, contentType: 'image/png' })
      await targetRow.dispatchEvent('dragleave', { dataTransfer })
      await expect(targetRow).not.toHaveClass(/drop-before|drop-after/)
      await targetRow.dispatchEvent('drop', { dataTransfer })
      await sourceRow.dispatchEvent('dragend', { dataTransfer })
      await expect(targetRow).not.toHaveClass(/drop-before|drop-after/)
      await expect(targetRow).toHaveClass(/active/)
    }
  }
  await dataTransfer.dispose()
})

test('keeps persistent project and pinned Agent order', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-ordering')
  fs.mkdirSync(projectDir, { recursive: true })

  await openFarming(page)
  const firstAgentId = await createControlAgent(page, projectDir)
  const secondAgentId = await createControlAgent(page, projectDir)
  const thirdAgentId = await createControlAgent(page, projectDir)
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(projectDir) })

  await expect(project).toBeVisible()
  await expect.poll(() => projectAgentIds(project)).toEqual([
    thirdAgentId,
    secondAgentId,
    firstAgentId,
  ])

  const sourceRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`)
  const targetRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${thirdAgentId}"]`)
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  const targetBox = await targetRow.boundingBox()
  expect(targetBox).toBeTruthy()
  await sourceRow.dispatchEvent('dragstart', { dataTransfer })
  await targetRow.dispatchEvent('dragover', {
    dataTransfer,
    clientY: targetBox!.y + 1,
  })
  await expect.poll(() => targetRow.evaluate(element => (
    ['rgb(9, 105, 218)', 'rgb(88, 166, 255)'].includes(
      getComputedStyle(element, '::before').backgroundColor,
    )
  ))).toBe(true)
  await sourceRow.dispatchEvent('dragend', { dataTransfer })
  await targetRow.click()
  await expect(targetRow).toHaveClass(/active/)
  await sourceRow.dragTo(targetRow, { targetPosition: { x: 80, y: 2 } })
  await expect.poll(() => projectAgentIds(project)).toEqual([
    firstAgentId,
    thirdAgentId,
    secondAgentId,
  ])
  await expect(targetRow).toHaveClass(/active/)
  await expect(sourceRow).not.toHaveClass(/active/)
  const lastRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${secondAgentId}"]`)
  await sourceRow.dragTo(lastRow, { targetPosition: { x: 80, y: (await lastRow.boundingBox())!.height - 2 } })
  await expect.poll(() => projectAgentIds(project)).toEqual([thirdAgentId, secondAgentId, firstAgentId])
  await sourceRow.dragTo(targetRow, { targetPosition: { x: 80, y: 2 } })
  await expect.poll(() => projectAgentIds(project)).toEqual([firstAgentId, thirdAgentId, secondAgentId])

  await sourceRow.click()
  await expect(sourceRow).toHaveClass(/active/)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect.poll(() => projectAgentIds(project)).toEqual([
    firstAgentId,
    thirdAgentId,
    secondAgentId,
  ])

  for (const agentId of [secondAgentId, firstAgentId]) {
    const response = await page.request.patch(`/farming/api/agents/${agentId}`, {
      data: { pinned: true },
    })
    expect(response.ok()).toBeTruthy()
  }
  const pinned = page.getByTestId('code-pinned-section')
  await expect.poll(() => projectAgentIds(pinned)).toEqual([secondAgentId, firstAgentId])
  await expect(pinned).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const sidebarBackground = await page.getByTestId('code-sidebar').evaluate(el => getComputedStyle(el).backgroundColor)
  await expect(pinned.getByTestId('code-pinned-title')).toHaveCSS('background-color', sidebarBackground)
  await expect(pinned.locator('[draggable="true"]')).toHaveCount(2)
  await pinned
    .locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`)
    .dragTo(
      pinned.locator(`[data-testid="code-agent-row"][data-agent-id="${secondAgentId}"]`),
      { targetPosition: { x: 80, y: 2 } },
    )
  await expect.poll(() => projectAgentIds(pinned)).toEqual([firstAgentId, secondAgentId])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect.poll(() => projectAgentIds(pinned)).toEqual([firstAgentId, secondAgentId])

  for (const agentId of [firstAgentId, secondAgentId]) {
    const response = await page.request.patch(`/farming/api/agents/${agentId}`, {
      data: { pinned: false },
    })
    expect(response.ok()).toBeTruthy()
  }
  await expect.poll(() => projectAgentIds(project)).toEqual([
    firstAgentId,
    thirdAgentId,
    secondAgentId,
  ])

  await createControlAgent(page, projectDir)
  await createControlAgent(page, projectDir)
  const newestAgentId = await createControlAgent(page, projectDir)
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(project.getByTestId('code-agent-show-more')).toBeVisible()
  const density = await project.evaluate(element => {
    const list = element.querySelector<HTMLElement>('.code-agents-section > .code-agent-list')
    const files = element.querySelector<HTMLElement>('[data-testid="code-files-section"]')
    const rows = list
      ? Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-testid="code-agent-row"]'))
      : []
    const showMore = list?.querySelector<HTMLElement>(':scope > .code-agent-list-controls [data-testid="code-agent-show-more"]')
    if (!list || !files || rows.length < 2 || !showMore) throw new Error('Project density fixtures are incomplete')
    const rowRects = rows.map(row => row.getBoundingClientRect())
    const showMoreRect = showMore.getBoundingClientRect()
    const filesRect = files.getBoundingClientRect()
    return {
      rowHeights: rowRects.map(rect => rect.height),
      rowSteps: rowRects.slice(1).map((rect, index) => rect.top - rowRects[index].top),
      agentToControlGap: showMoreRect.top - rowRects.at(-1)!.bottom,
      controlToNextSectionGap: filesRect.top - showMoreRect.bottom,
      showMoreHeight: showMoreRect.height,
    }
  })
  expect(density.rowHeights).toEqual([28, 28, 28, 28, 28])
  expect(density.rowSteps).toEqual([28, 28, 28, 28])
  expect(density.showMoreHeight).toBe(28)
  expect(density.agentToControlGap).toBe(0)
  expect(density.controlToNextSectionGap).toBeLessThanOrEqual(2)
  await sourceRow.dragTo(
    project.locator(`[data-testid="code-agent-row"][data-agent-id="${newestAgentId}"]`),
    { targetPosition: { x: 80, y: 2 } },
  )
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(project.getByTestId('code-agent-show-more')).toBeVisible()
  await expect(project.getByTestId('code-agent-show-less')).toHaveCount(0)

  const newestRow = project.locator(`[data-testid="code-agent-row"][data-agent-id="${newestAgentId}"]`)
  await newestRow.click()
  await expect(newestRow).toHaveClass(/active/)
  const endReorderResponse = page.waitForResponse(response => (
    response.request().method() === 'POST'
    && response.url().includes(`/farming/api/agents/${firstAgentId}/reorder`)
  ))
  await sourceRow.dragTo(project.getByTestId('code-agent-show-more'))
  expect((await endReorderResponse).ok()).toBeTruthy()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await expect(project.getByTestId('code-agent-show-more')).toBeVisible()
  await expect(sourceRow).toHaveCount(0)

  const movedAgentTitle = 'Moved pagination Agent'
  const renameResponse = await page.request.patch(`/farming/api/agents/${firstAgentId}`, {
    data: { customTitle: movedAgentTitle },
  })
  expect(renameResponse.ok()).toBeTruthy()
  await page.getByTestId('code-nav-search').click()
  await page.getByTestId('code-search-box').locator('input').fill(movedAgentTitle)
  await expect(page.getByTestId('code-search-result').filter({ hasText: movedAgentTitle })).toBeVisible()
  await page.keyboard.press('Escape')

  await project.getByTestId('code-agent-show-more').click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(6)
  const expandedIds = await projectAgentIds(project)
  expect(expandedIds[expandedIds.length - 1]).toBe(firstAgentId)
})

test('same-frame Agent end drop consumes the current source and target', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'agent-fast-end-drop')
  fs.mkdirSync(workspace)
  for (let index = 0; index < 6; index += 1) await createControlAgent(page, workspace)
  await openFarming(page)
  const project = page.getByTestId('code-project-group').filter({ hasText: 'agent-fast-end-drop' })
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  const sourceId = await project.getByTestId('code-agent-row').first().getAttribute('data-agent-id')
  // Active Agents intentionally remain visible across pagination; move an
  // inactive row so the end-drop projection can be checked independently.
  await project.getByTestId('code-agent-row').nth(1).click()
  await expect(project.getByTestId('code-agent-row').nth(1)).toHaveClass(/active/)
  await project.evaluate(element => {
    const source = element.querySelector<HTMLElement>('[data-testid="code-agent-row"]')!
    const target = element.querySelector<HTMLElement>('[data-testid="code-agent-show-more"]')!
    const dataTransfer = new DataTransfer()
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }))
  })
  await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${sourceId}"]`)).toHaveCount(0)
  await expect(project.getByTestId('code-agent-row')).toHaveCount(5)
  await project.getByTestId('code-agent-show-more').click()
  await expect(project.getByTestId('code-agent-row')).toHaveCount(6)
  await expect(project.getByTestId('code-agent-row').last()).toHaveAttribute('data-agent-id', sourceId!)
})

test('reorders Projects persistently within the sidebar', async ({ page, workspaceRoot }, testInfo) => {
  const projectA = path.join(workspaceRoot, 'project-order-a')
  const projectB = path.join(workspaceRoot, 'project-order-b')
  const projectC = path.join(workspaceRoot, 'project-order-c')
  const projectIds = [projectA, projectB, projectC]
  projectIds.forEach(project => fs.mkdirSync(project, { recursive: true }))

  await openFarming(page)
  for (const project of projectIds) {
    const response = await page.request.post('/farming/api/projects/mount', {
      data: { workspace: project },
    })
    expect(response.ok()).toBeTruthy()
  }
  await createControlAgent(page, projectA)
  await createControlAgent(page, projectB)
  await createControlAgent(page, projectC)

  await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([
    projectC,
    projectB,
    projectA,
  ])

  const sourceTitle = page.locator(`[data-testid="code-project-title"][data-project-id="${projectA}"]`)
  const targetTitle = page.locator(`[data-testid="code-project-title"][data-project-id="${projectC}"]`)
  const targetRow = targetTitle.locator('..').locator('..')
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    for (const expanded of [true, false]) {
      if (await targetTitle.getAttribute('aria-expanded') !== String(expanded)) await targetTitle.click()
      for (const position of ['before', 'after'] as const) {
        await sourceTitle.dispatchEvent('dragstart', { dataTransfer })
        const visibleBox = await targetRow.locator('.code-project-title-content').boundingBox()
        expect(visibleBox).toBeTruthy()
        await targetTitle.dispatchEvent('dragover', {
          dataTransfer,
          clientY: visibleBox!.y + (position === 'before' ? 1 : visibleBox!.height - 1),
        })
        await expect(targetRow).toHaveClass(new RegExp(`drop-${position}`))
        // Verify the line actually lies inside the clip, not merely that the
        // pseudo-element has a color while being painted outside the header.
        const indicator = await targetRow.evaluate((element, side) => {
          const row = getComputedStyle(element)
          const line = getComputedStyle(element, side === 'before' ? '::before' : '::after')
          const visibleHeight = element.getBoundingClientRect().height - parseFloat(row.paddingBottom)
          const y = side === 'before' ? parseFloat(line.top)
            : element.getBoundingClientRect().height - parseFloat(line.bottom) - parseFloat(line.height)
          return { y, bottom: y + parseFloat(line.height), visibleHeight, content: line.content }
        }, position)
        expect(indicator.content).toBe('""')
        expect(indicator.y).toBeGreaterThanOrEqual(0)
        expect(indicator.bottom).toBeLessThanOrEqual(indicator.visibleHeight)
        const screenshotPath = testInfo.outputPath(`project-drag-${appearance}-${expanded ? 'expanded' : 'collapsed'}-${position}.png`)
        await page.getByTestId('code-project-list').screenshot({ path: screenshotPath, animations: 'disabled' })
        await testInfo.attach(`project-drag-${appearance}-${expanded ? 'expanded' : 'collapsed'}-${position}`, { path: screenshotPath, contentType: 'image/png' })
        await targetRow.dispatchEvent('dragleave', { dataTransfer })
        await expect(targetRow).not.toHaveClass(/drop-before|drop-after/)
        await targetTitle.dispatchEvent('drop', { dataTransfer })
        await sourceTitle.dispatchEvent('dragend', { dataTransfer })
        await expect(targetRow).not.toHaveClass(/drop-before|drop-after/)
        await expect(targetTitle).toHaveAttribute('aria-expanded', String(expanded))
        await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([projectC, projectB, projectA])
      }
    }
  }
  await dataTransfer.dispose()
  await sourceTitle.dragTo(targetTitle, { targetPosition: { x: 80, y: 2 } })
  await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([
    projectA,
    projectC,
    projectB,
  ])

  const lastTitle = page.locator(`[data-testid="code-project-title"][data-project-id="${projectB}"]`)
  await sourceTitle.dragTo(lastTitle, { targetPosition: { x: 80, y: (await lastTitle.boundingBox())!.height - 2 } })
  await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([projectC, projectB, projectA])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([projectC, projectB, projectA])

  const pinResponse = await page.request.post('/farming/api/projects/pin', { data: { workspace: projectC, pinned: true } })
  expect(pinResponse.ok()).toBeTruthy()
  const invalidDrag = await page.evaluateHandle(() => new DataTransfer())
  await sourceTitle.dispatchEvent('dragstart', { dataTransfer: invalidDrag })
  await lastTitle.dispatchEvent('dragover', { dataTransfer: invalidDrag, clientY: (await lastTitle.boundingBox())!.y + 1 })
  await expect(lastTitle.locator('..').locator('..')).toHaveClass(/drop-before/)
  await targetTitle.dispatchEvent('dragover', { dataTransfer: invalidDrag })
  await expect(lastTitle.locator('..').locator('..')).not.toHaveClass(/drop-before|drop-after/)
  await expect(targetRow).not.toHaveClass(/drop-before|drop-after/)
  await targetTitle.dispatchEvent('drop', { dataTransfer: invalidDrag })
  await sourceTitle.dispatchEvent('dragend', { dataTransfer: invalidDrag })
  await expect.poll(() => orderedProjectIds(page, projectIds)).toEqual([projectC, projectB, projectA])
  await invalidDrag.dispose()
})

test('keeps Project Files on workspace identity while its source Agent changes', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'stable-project-files')
  fs.mkdirSync(projectDir, { recursive: true })
  fs.writeFileSync(path.join(projectDir, 'one.txt'), 'one\n')
  fs.writeFileSync(path.join(projectDir, 'two.txt'), 'two\n')
  const filesRequestRootIds: string[] = []
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      try {
        const message = JSON.parse(String(payload)) as {
          type?: string
          request?: { rootId?: string }
        }
        if (message.type === 'workspace-request' && message.request?.rootId) {
          filesRequestRootIds.push(message.request.rootId)
        }
      } catch {
        // Ignore terminal and other non-JSON websocket frames.
      }
    })
  })
  const expectedFilesId = projectFilesWorkspaceId(projectDir)

  await openFarming(page)
  const firstAgentId = await createControlAgent(page, projectDir)
  const secondAgentId = await createControlAgent(page, projectDir)
  const project = page.getByTestId('code-project-group').filter({
    has: page.locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`),
  })
  await expect(project).toBeVisible()
  await expect.poll(() => projectAgentIds(project)).toEqual([secondAgentId, firstAgentId])

  const files = project.getByTestId('code-files-section')
  const filesTitle = files.locator('.code-files-title').first()
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
    await filesTitle.click()
  }
  const oneRow = page.locator('[data-testid="code-file-row"][data-file-path="one.txt"]')
  const twoRow = page.locator('[data-testid="code-file-row"][data-file-path="two.txt"]')
  await expect(oneRow).toBeVisible()
  await expect.poll(() => filesRequestRootIds.includes(expectedFilesId)).toBe(true)
  expect(filesRequestRootIds).not.toContain(firstAgentId)
  expect(filesRequestRootIds).not.toContain(secondAgentId)

  let oneRowBox: Awaited<ReturnType<typeof oneRow.boundingBox>> = null
  await expect.poll(async () => {
    oneRowBox = await oneRow.boundingBox()
    return Boolean(oneRowBox)
  }).toBe(true)
  await page.mouse.move(oneRowBox!.x + oneRowBox!.width / 2, oneRowBox!.y + oneRowBox!.height / 2)
  await page.mouse.down()

  const reorderResponse = await page.request.post(`/farming/api/agents/${firstAgentId}/reorder`, {
    data: { beforeAgentId: '', afterAgentId: secondAgentId },
  })
  expect(reorderResponse.ok()).toBeTruthy()
  await expect.poll(() => projectAgentIds(project)).toEqual([firstAgentId, secondAgentId])
  await page.mouse.up()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { selected: true })).toContainText('one.txt')

  const deleteResponse = await page.request.delete(`/farming/api/control/agents/${secondAgentId}`)
  expect(deleteResponse.ok()).toBeTruthy()
  await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${secondAgentId}"]`)).toHaveCount(0)
  await expect(twoRow).toBeVisible()
  await twoRow.click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { selected: true })).toContainText('two.txt')
  await expect.poll(() => filesRequestRootIds.includes(expectedFilesId)).toBe(true)
  expect(filesRequestRootIds).not.toContain(firstAgentId)
  expect(filesRequestRootIds).not.toContain(secondAgentId)
  await page.getByTestId('code-file-editor-back').click()
  await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`)).toHaveClass(/active/)
})
