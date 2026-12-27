import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

test('native child associations do not duplicate activity during a mobile live turn', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    if ((await page.getByTestId('code-workspace').getAttribute('class'))?.includes('sidebar-collapsed')) {
      await page.getByTestId('code-mobile-menu').click()
    }
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await page.getByTestId('code-acp-composer-input').fill('agy registry children live')
    await page.getByTestId('code-acp-composer-send').click()
    const activities = page.getByTestId('code-agent-transcript-collaboration-event')
    const link = page.getByRole('button', { name: 'DeepCoder', exact: true })
    await expect(link).toHaveCount(1)
    await expect(activities).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Worker', exact: true })).toHaveCount(0)
    await expect(page.locator('pre [data-agent-reference]')).toHaveCount(0)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.body.dataset.appearance = value
        document.documentElement.dataset.appearance = value
      }, appearance)
      await page.evaluate(() => document.fonts.ready)
      await expect(link).toBeVisible()
      await expect(page.getByTestId('code-agent-transcript-collaboration')).toHaveCount(0)
      const capture = await page.screenshot({ path: testInfo.outputPath(`agy-live-mobile-${appearance}.png`), animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([390, 844])
    }
    await expect(link.locator('.turn-active')).toBeVisible()
    await link.click()
    const panel = page.getByTestId('code-related-session-panel')
    await expect(panel).toContainText('Analysis result 0')
    await expect(panel.locator('.code-agent-transcript-subagent-status')).toHaveText('In progress')
    await expect(panel.getByTestId('code-acp-subagent-stop')).toHaveCount(0)
    await fs.writeFile(path.join(workspaceRoot, '.finish-agy-child'), '')
    await expect(panel.locator('.code-agent-transcript-subagent-status')).toHaveText('Completed')
    await page.getByRole('button', { name: 'Collapse related session' }).click()
    await expect(link).toBeVisible()
    await expect(link.locator('.turn-active')).toHaveCount(0)
    await expect(link).toHaveAttribute('title', /Completed/)
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
  }
})

test('native children hide unavailable state and recover only from authoritative status', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  let available = false
  await page.route(`**/api/agents/${agentId}/related-sessions`, async route => {
    const response = await route.fetch()
    const inventory = await response.json()
    if (available) inventory.children = inventory.children.map((child: { sessionId: string; state: string; readable: boolean }, index: number) => ({
      ...child,
      state: index === 0 ? 'working' : index === 1 ? 'idle' : index === 2 ? 'working' : child.state,
      readable: index === 2 ? false : child.readable,
    }))
    await route.fulfill({ response, json: inventory })
  })
  await page.route(`**/api/agents/${agentId}/acp-subagents/*/transcript?*`, async route => {
    const response = await route.fetch()
    const transcript = await response.json()
    await route.fulfill({ response, json: { ...transcript, state: available ? 'working' : 'unknown' } })
  })
  await openFarming(page)
  const parent = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await parent.locator('.code-agent-name').click()
  await page.getByTestId('code-acp-composer-input').fill('agy registry children')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(page.getByTestId('code-agent-chat-view')).toContainText('Four native children discovered.')
  const link = page.getByRole('button', { name: 'DeepCoder', exact: true })
  await expect(link).toBeVisible()
  await expect(link.locator('.turn-active')).toHaveCount(0)
  await link.click()
  await expect(page.getByTestId('code-related-session-panel')).toContainText('Analysis result 0')
  await page.getByRole('button', { name: 'Collapse related session' }).click()
  const children = page.getByTestId('code-native-related-row')
  await expect(children).toHaveCount(0)
  await expect(parent.getByTestId('code-agent-children-toggle')).toHaveCount(0)
  await page.reload()
  await parent.locator('.code-agent-name').click()
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.body.dataset.appearance = value
      document.documentElement.dataset.appearance = value
    }, appearance)
    await page.evaluate(() => document.fonts.ready)
    await expect(children).toHaveCount(0)
    await expect(page.getByText('Status unavailable', { exact: true })).toHaveCount(0)
    await expect(parent.getByTestId('code-agent-children-toggle')).toHaveCount(0)
    const capture = await page.screenshot({ path: testInfo.outputPath(`agy-unavailable-hidden-${appearance}.png`), animations: 'disabled' })
    expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1440, 900])
  }

  // Registry existence is retained by the backend even when the UI hides it.
  const inventory = await page.request.get(`/farming/api/agents/${agentId}/related-sessions`)
  expect((await inventory.json()).children).toHaveLength(4)
  available = true
  await page.reload()
  await parent.locator('.code-agent-name').click()
  const finished = page.getByTestId('code-native-related-finished')
  await expect(finished).toContainText('1')
  await finished.locator('summary').click()
  await expect(children).toHaveCount(2)
  await expect(children.filter({ hasText: 'Analyzer 2' })).toHaveCount(0)
  await expect(children.filter({ hasText: 'Analyzer 3' })).toHaveCount(0)
  await children.filter({ hasText: 'Analyzer 0' }).click()
  const panel = page.getByTestId('code-related-session-panel')
  await expect(panel).toContainText('Analysis result 0')
  await expect(panel.getByTestId('code-acp-subagent-stop')).toHaveCount(0)
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.body.dataset.appearance = value
      document.documentElement.dataset.appearance = value
    }, appearance)
    await expect(panel.locator('.code-agent-transcript-subagent-status')).toHaveText('In progress')
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`agy-available-${appearance}.png`), animations: 'disabled' })
  }
  // A fresh parent revision refreshes both inventory and an already open pane.
  available = false
  await page.getByTestId('code-acp-composer-input').fill('agy registry children')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(children).toHaveCount(0)
  await expect(panel).toContainText('Analysis result 0')
  await expect(panel.locator('.code-agent-transcript-subagent-status')).toHaveText('Status unavailable')
  await expect(parent.getByTestId('code-agent-children-toggle')).toHaveCount(0)
  await expect(page.getByTestId('code-agent-chat-view')).toContainText('Four native children discovered.')
  available = true
  await page.getByTestId('code-acp-composer-input').fill('agy registry children')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(children.filter({ hasText: 'Analyzer 0' })).toBeVisible()
  await expect(panel).toBeVisible()
})

test('supervises awaited and independent background commands in the same chat', async ({ page, workspaceRoot }, info) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  const gate = path.join(workspaceRoot, '.finish-background-checks')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await page.getByTestId('code-acp-composer-input').fill('Verify background command lifecycle')
    await page.getByTestId('code-acp-composer-send').click()
    const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await expect(row.getByTestId('code-agent-row-detail')).toContainText('2 background commands')
    const foreground = row.locator('.code-agent-dot.turn-active')
    const detached = row.getByTestId('code-agent-background-task')
    await expect(foreground).toBeVisible()
    await expect(foreground).toHaveCSS('animation-name', 'code-agent-running-spin')
    await expect(detached).toHaveCount(0)
    const status = page.getByTestId('code-agent-transcript-live-activity')
    await expect(status).toContainText('2 background commands')
    const details = page.getByTestId('code-background-task-details')
    await status.focus()
    await page.keyboard.press('Enter')
    await expect(details.locator('code')).toHaveText(['build', 'tests', 'dev-server'])
    await expect(details.getByRole('button', { name: 'Stop current turn' })).toBeVisible()
    await expect(details.getByRole('button', { name: 'Stop build', exact: true })).toHaveCount(0)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(name => {
        document.body.dataset.appearance = name
        document.documentElement.dataset.appearance = name
      }, theme)
      await details.screenshot({ path: info.outputPath('background-work-' + theme + '.png'), animations: 'disabled' })
    }
    await fs.writeFile(gate, '')
    await expect(page.getByTestId('code-agent-chat-view')).toContainText('Build and tests passed.')
    await expect(details.locator('code')).toHaveText(['dev-server'])
    await expect(status).toContainText('1 independent background task running')
    await expect(row.getByTestId('code-agent-row-detail')).toContainText('1 independent background task running')
    await expect(foreground).toHaveCount(0)
    await expect(detached).toHaveAccessibleName('1 independent background task running')
    await expect(detached).toHaveCSS('animation-name', 'none')
    await row.hover()
    await expect(page.getByTestId('code-agent-hover-preview-background')).toHaveText('1 independent background task running')
    expect(await detached.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })).toBe(true)
    await page.mouse.move(0, 0)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(name => {
        document.body.dataset.appearance = name
        document.documentElement.dataset.appearance = name
      }, theme)
      await row.screenshot({ path: info.outputPath('background-agent-' + theme + '.png'), animations: 'disabled' })
    }
    await page.getByTestId('code-sidebar-toggle').click()
    const rail = page.locator(`[data-testid="code-agent-rail-item"][data-agent-id="${agentId}"]`)
    const icon = rail.getByTestId('code-agent-background-task')
    await expect(icon).toBeVisible()
    const marker = await icon.boundingBox()
    const number = await rail.locator('.code-agent-rail-label').boundingBox()
    if (!marker || !number) throw new Error('Missing background task marker or rail number')
    // The number can grow to multiple digits. Keep the entire text line below the icon.
    expect(marker.y + marker.height).toBeLessThanOrEqual(number.y)
    await page.getByTestId('code-sidebar-toggle').click()
    await page.getByTestId('code-acp-composer-input').fill('Finish the previous daemon during this turn')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.getByTestId('code-agent-chat-view')).toContainText('Second request complete.')
    await expect(detached).toHaveCount(0)
    await expect(foreground).toHaveCount(0)
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
    await fs.rm(gate, { force: true })
  }
})

test('stops one native background task without interrupting its sibling', async ({ page, workspaceRoot }) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'claude', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  const start = path.join(workspaceRoot, '.start-native-wake')
  const end = path.join(workspaceRoot, '.end-native-wake')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await page.getByTestId('code-acp-composer-input').fill('Verify native background wake')
    await page.getByTestId('code-acp-composer-send').click()
    const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    const detached = row.getByTestId('code-agent-background-task')
    await expect(detached).toHaveAccessibleName('2 independent background tasks running')
    const details = page.getByTestId('code-background-task-details')
    await details.locator('summary').click()
    await details.getByRole('button', { name: 'Stop File watcher' }).click()
    await expect(details.getByRole('button', { name: 'Stop File watcher' })).toHaveCount(0)
    await expect(details.getByRole('button', { name: 'Stop Compile' })).toBeVisible()
    await expect(detached).toHaveAccessibleName('1 independent background task running')
    await fs.writeFile(start, '')
    const foreground = row.locator('.code-agent-dot.turn-active')
    await expect(foreground).toBeVisible()
    await expect(detached).toHaveCount(0)
    await fs.writeFile(end, '')
    await expect(page.getByTestId('code-agent-chat-view')).toContainText('Native result delivered.')
    await expect(foreground).toHaveCount(0)
    await expect(detached).toHaveCount(0)
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
    await fs.rm(start, { force: true })
    await fs.rm(end, { force: true })
  }
})

test('stops a selected checkout watcher from the waiting indicator', async ({ page, workspaceRoot }) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'opencode', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await page.getByTestId('code-acp-composer-input').fill('Run checkout watchers')
    await page.getByTestId('code-acp-composer-send').click()
    const details = page.getByTestId('code-background-task-details')
    await expect(details.locator('summary')).toContainText('2 background commands')
    await details.locator('summary').click()
    await details.getByRole('button', { name: 'Stop compiler', exact: true }).click()
    await expect(details.locator('code')).toHaveText(['formatter'])
    await expect(details.locator('summary')).toContainText('1 background command')
    await details.getByRole('button', { name: 'Stop formatter', exact: true }).click()
    await expect(details).toHaveCount(0)
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
  }
})

test('interrupts the agy turn from the list of background commands', async ({ page, workspaceRoot }) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await row.locator('.code-agent-name').click()
    await page.getByTestId('code-acp-composer-input').fill('Verify background command lifecycle')
    await page.getByTestId('code-acp-composer-send').click()
    const details = page.getByTestId('code-background-task-details')
    await expect(details.locator('summary')).toContainText('2 background commands')
    await details.locator('summary').click()
    await details.getByRole('button', { name: 'Stop current turn' }).click()
    await expect(details).toHaveCount(0)
    await expect.poll(async () => {
      const session = await page.request.get(`/farming/api/agents/${agentId}/acp-session`)
      return (await session.json()).session?.chatTurn?.status
    }).toBe('cancelled')
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
  }
})

test('supervises scheduled timers and separates autonomous wake turns across appearances', async ({ page, workspaceRoot }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  const fireGate = path.join(workspaceRoot, '.fire-scheduled-wake')
  const finishGate = path.join(workspaceRoot, '.finish-scheduled-wake')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'en' } })
    await openFarming(page)
    const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await row.locator('.code-agent-name').click()
    await page.getByTestId('code-acp-composer-input').fill('Verify scheduled wake lifecycle')
    await page.getByTestId('code-acp-composer-send').click()

    // While waiting on the schedule timer, the foreground turn is settled and the schedule is visible without spinning.
    const turns = page.locator('.code-agent-transcript-turn')
    await expect(turns).toHaveCount(1)
    await expect(turns.first()).toContainText('Scheduled next pipeline check in 3 minutes.')
    await expect(page.getByTestId('code-acp-composer-send')).toHaveAttribute('data-action', 'disabled')
    await expect(row.getByTestId('code-agent-schedule-clock')).toBeVisible()
    await expect(row.getByTestId('code-agent-row-detail')).toContainText('Resumes in ~3m')

    const details = page.getByTestId('code-background-task-details')
    await expect(details.locator('summary')).toContainText('Scheduled · Resumes in ~3m')
    await expect(details.getByTestId('code-agent-transcript-live-activity-icon')).toHaveAttribute('data-kind', 'scheduled')
    await details.locator('summary').click()
    await expect(details.locator('code')).toHaveText(['Check pipeline batch 3'])
    await expect(details).toContainText('Resumes in ~3m')

    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(name => {
        document.body.dataset.appearance = name
        document.documentElement.dataset.appearance = name
      }, theme)
      const capture = await page.screenshot({ path: info.outputPath(`scheduled-waiting-${theme}.png`), animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1440, 900])
    }

    // Firing the schedule opens a separate autonomous turn without overwriting Turn 1.
    await fs.writeFile(fireGate, '')
    await expect(turns).toHaveCount(2)
    await expect(turns.first()).toContainText('Scheduled next pipeline check in 3 minutes.')
    await expect(turns.nth(1)).toHaveClass(/running/)
    await expect(turns.nth(1).locator('.code-agent-transcript-user')).toHaveCount(0)
    await expect(turns.nth(1).getByTestId('code-agent-transcript-process-summary')).toContainText(/Background run|Check pipeline batch 3/)
    await expect(row.getByTestId('code-agent-schedule-clock')).toHaveCount(0)
    await expect(page.getByTestId('code-acp-composer-send')).toHaveAttribute('data-action', 'interrupt')

    // Settling the autonomous turn records its reply in Turn 2 while Turn 1 remains intact.
    await expect(turns.nth(1).getByTestId('code-agent-transcript-process-summary')).toContainText(/\b[1-9]\d*s\b|\b\d+m\b/, { timeout: 5_000 })
    await fs.writeFile(finishGate, '')
    await expect(turns.nth(1)).toContainText('Batch 3 completed cleanly.')
    await expect(page.getByTestId('code-background-task-details')).toHaveCount(0)
    await expect(page.getByTestId('code-acp-composer-send')).toHaveAttribute('data-action', 'disabled')
    await expect(turns.nth(1)).not.toHaveClass(/running/)
    const settledSummary = turns.nth(1).getByTestId('code-agent-transcript-process-summary')
    await expect(settledSummary).toContainText(/Background run · \d+s/)
    const settledSummaryText = await settledSummary.textContent()
    await page.waitForTimeout(1_200)
    await expect(settledSummary).toHaveText(settledSummaryText || '')
    await expect(turns.first()).toContainText('Scheduled next pipeline check in 3 minutes.')

    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(name => {
        document.body.dataset.appearance = name
        document.documentElement.dataset.appearance = name
      }, theme)
      const capture = await page.screenshot({ path: info.outputPath(`autonomous-settled-${theme}.png`), animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1440, 900])
    }
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
    await fs.rm(fireGate, { force: true })
    await fs.rm(finishGate, { force: true })
  }
})
