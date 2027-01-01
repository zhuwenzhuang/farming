import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

for (const appearance of ['light', 'dark', 'paper']) {
  test(`Archive keeps selection and focus inside its Project (${appearance})`, async ({ page, workspaceRoot }, testInfo) => {
    await page.request.post('/farming/api/settings', { data: { appearance } })
    const workspace = path.join(workspaceRoot, 'selection-project')
    const otherWorkspace = path.join(workspaceRoot, 'other-project')
    const create = async (cwd: string) => {
      fs.mkdirSync(cwd, { recursive: true })
      const response = await page.request.post('/farming/api/control/agents', {
        data: { command: 'codex', workspace: cwd, agentRuntimeMode: 'chat' },
      })
      expect(response.ok()).toBeTruthy()
      return (await response.json() as { agentId: string }).agentId
    }
    const ids = [await create(workspace), await create(workspace), await create(workspace)]
    expect((await page.request.post('/farming/api/projects/mount', { data: { workspace } })).ok()).toBeTruthy()
    const other = await create(otherWorkspace)
    const background = await create(otherWorkspace)
    await page.addInitScript(() => {
      if (localStorage.getItem('farming.code.workspaceViewState.v1')) return
      localStorage.setItem('farming.code.workspaceViewState.v1', JSON.stringify({
        dynamicPinningEnabled: false, updatedAt: Date.now(),
      }))
    })
    await openFarming(page)
    const row = (id: string) => page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`)
    for (const id of [...ids, other, background]) await expect(row(id)).toBeVisible()
    const ordered = await page.getByTestId('code-agent-row').evaluateAll((rows, projectIds) => rows
      .map(element => (element as HTMLElement).dataset.agentId!)
      .filter(id => projectIds.includes(id)), ids)
    expect(ordered).toHaveLength(3)
    const pane = page.locator('[data-testid="code-agent-work-pane"]:visible')
    const open = async (id: string) => {
      await row(id).click()
      await expect(pane).toHaveAttribute('data-agent-id', id)
    }
    const archive = async (id: string) => {
      await row(id).hover()
      await row(id).getByTestId('code-agent-row-archive').click()
      await expect(row(id)).toHaveCount(0)
    }
    // Opening history deliberately differs from the sidebar's stable order.
    await open(ordered[2])
    await open(other)
    await open(ordered[0])
    await open(ordered[1])
    await archive(background)
    await expect(pane).toHaveAttribute('data-agent-id', ordered[1])
    if (appearance === 'light') {
      let rejectArchive: (() => void) | undefined
      const delayed = new Promise<void>(resolve => { rejectArchive = resolve })
      const routePath = `**/api/agents/${ordered[1]}`
      await page.route(routePath, async route => {
        if (route.request().method() !== 'PATCH' || route.request().postDataJSON()?.archived !== true) {
          await route.continue()
          return
        }
        await delayed
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Archive rejected' }) })
      })
      try {
        await archive(ordered[1])
        await open(other)
      } finally {
        rejectArchive?.()
      }
      await expect(row(ordered[1])).toBeVisible()
      await expect(pane).toHaveAttribute('data-agent-id', other)
      await page.unroute(routePath)
      await open(ordered[1])
    }
    await archive(ordered[1])
    await expect(pane).toHaveAttribute('data-agent-id', ordered[2])
    await expect(row(ordered[2])).toBeFocused()
    await archive(ordered[2])
    await expect(pane).toHaveAttribute('data-agent-id', ordered[0])
    await expect(row(ordered[0])).toBeFocused()
    await archive(ordered[0])
    await expect(pane).toHaveCount(0)
    await expect(row(other)).toBeVisible()
    const projectTitle = page.getByTestId('code-project-title').filter({ hasText: 'selection-project' })
    await expect(projectTitle).toBeFocused()
    await expect(page.getByTestId('code-empty-home-new-agent')).toBeVisible()
    await testInfo.attach(`empty-project-${appearance}`, { body: await page.screenshot({ path: testInfo.outputPath(`empty-project-${appearance}.png`) }), contentType: 'image/png' })
    // A later authoritative update must not turn the intentional empty selection into global MRU.
    await page.request.patch(`/farming/api/agents/${other}`, { data: { customTitle: 'Other Project updated' } })
    await expect(row(other)).toContainText('Other Project updated')
    await expect(pane).toHaveCount(0)
    await page.reload()
    await expect(row(other)).toBeVisible()
    await expect(pane).toHaveCount(0)
    await page.getByTestId('code-empty-home-new-agent').click()
    await page.getByTestId('agent-option-codex').click()
    await expect(page.getByTestId('workspace-input')).toHaveValue(workspace)
    await page.getByTestId('input-dialog-close').click()
    await expect(page.getByTestId('input-dialog')).toBeHidden()
    const batch = [await create(workspace), await create(workspace)]
    await open(batch[0])
    await projectTitle.click({ button: 'right' })
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: 'Archive all chats', exact: true }).click()
    for (const id of batch) await expect(row(id)).toHaveCount(0)
    await expect(pane).toHaveCount(0)
    await expect(projectTitle).toBeFocused()
    await expect(row(other)).toBeVisible()
  })
}

test('server-side Archive removes the Agent from the sidebar without leaving a resumable history row', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'server-archive-project')
  fs.mkdirSync(workspace, { recursive: true })
  expect((await page.request.post('/farming/api/projects/mount', { data: { workspace } })).ok()).toBeTruthy()

  const createAgyAgent = async (title: string) => {
    const createResponse = await page.request.post('/farming/api/control/agents', {
      data: { command: 'agy', workspace, agentRuntimeMode: 'chat', title },
    })
    expect(createResponse.ok()).toBeTruthy()
    const { agentId } = await createResponse.json() as { agentId: string }
    let providerSessionId = ''
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/control/agents')
      if (!response.ok()) return ''
      const payload = await response.json() as {
        agents?: Array<{ id?: string; providerSessionId?: string }>
      }
      providerSessionId = payload.agents?.find(agent => agent.id === agentId)?.providerSessionId || ''
      return providerSessionId
    }).not.toBe('')
    return { agentId, providerSessionId, title }
  }

  const initialWorker = await createAgyAgent('Server-archived initial agy worker')
  const trackedSessions = [initialWorker]
  let sessionInventoryLoads = 0

  await page.route('**/api/agent-sessions*', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.endsWith('/api/agent-sessions')) {
      await route.continue()
      return
    }
    const now = new Date().toISOString()
    sessionInventoryLoads += 1
    const sessions = trackedSessions.map(worker => ({
      provider: 'agy',
      providerName: 'Antigravity',
      providerHomeId: 'default',
      id: worker.providerSessionId,
      title: worker.title,
      workspace,
      cwd: workspace,
      updatedAt: now,
      createdAt: now,
      archived: false,
      pinned: false,
      unread: false,
      projectless: false,
      source: 'agy',
    }))
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        sessions,
        nextCursor: '',
        hasMore: false,
        total: sessions.length,
      }),
    })
  })

  await openFarming(page)
  const row = (id: string) => page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`)
  const ghostHistoryRow = (title: string) => page.getByTestId('code-active-session-row').filter({ hasText: title })

  await expect(row(initialWorker.agentId)).toBeVisible()
  await expect.poll(() => sessionInventoryLoads).toBeGreaterThan(0)
  await expect(ghostHistoryRow(initialWorker.title)).toHaveCount(0)

  // Archive an already-indexed Agent out-of-band (as delegation-accepted does).
  const firstArchive = await page.request.patch(`/farming/api/agents/${initialWorker.agentId}`, {
    data: { archived: true },
  })
  expect(firstArchive.ok()).toBeTruthy()
  await expect(row(initialWorker.agentId)).toHaveCount(0)
  await expect(ghostHistoryRow(initialWorker.title)).toHaveCount(0)

  // Now create a second Agent while the page is already open (live WebSocket
  // discovery + local observation), open History and verify the dynamic session
  // is loaded and rendered in browser state, then archive it out-of-band.
  const loadsBeforeDynamic = sessionInventoryLoads
  const dynamicWorker = await createAgyAgent('Server-archived delegated agy worker')
  trackedSessions.push(dynamicWorker)
  await expect(row(dynamicWorker.agentId)).toBeVisible()
  await page.getByTestId('code-nav-history').click()
  await expect.poll(() => sessionInventoryLoads).toBeGreaterThan(loadsBeforeDynamic)
  await expect(
    page.locator('[data-testid="code-history-view"], main').getByText(dynamicWorker.title).first(),
  ).toBeVisible()
  await expect(ghostHistoryRow(dynamicWorker.title)).toHaveCount(0)

  const secondArchive = await page.request.patch(`/farming/api/agents/${dynamicWorker.agentId}`, {
    data: { archived: true },
  })
  expect(secondArchive.ok()).toBeTruthy()
  await expect(row(dynamicWorker.agentId)).toHaveCount(0)
  await expect(ghostHistoryRow(dynamicWorker.title)).toHaveCount(0)

  // Verify the sidebar stays free of archived resumable rows after reload too,
  // after establishing that the mocked session inventory has loaded and rendered.
  const loadsBeforeReload = sessionInventoryLoads
  await page.reload()
  await expect(page.getByTestId('code-project-title').filter({ hasText: 'server-archive-project' })).toBeVisible()
  await page.getByTestId('code-nav-history').click()
  await expect.poll(() => sessionInventoryLoads).toBeGreaterThan(loadsBeforeReload)
  await expect(
    page.locator('[data-testid="code-history-view"], main').getByText(initialWorker.title).first(),
  ).toBeVisible()
  await expect(
    page.locator('[data-testid="code-history-view"], main').getByText(dynamicWorker.title).first(),
  ).toBeVisible()
  await expect(row(initialWorker.agentId)).toHaveCount(0)
  await expect(row(dynamicWorker.agentId)).toHaveCount(0)
  await expect(ghostHistoryRow(initialWorker.title)).toHaveCount(0)
  await expect(ghostHistoryRow(dynamicWorker.title)).toHaveCount(0)
})
