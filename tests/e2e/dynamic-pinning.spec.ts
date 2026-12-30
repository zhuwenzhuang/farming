import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import type { Agent } from '../../src/types/agent'
import type { ServerMessage, StateDeltaMessage } from '../../src/types/messages'
import { expect, openFarming, test } from './fixtures'

const DYNAMIC_PIN_ACTIVITY_WINDOW_MS = 60 * 60 * 1000

async function createControlAgent(page: Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  expect(response.ok()).toBeTruthy()
  const body = await response.json() as { agentId?: string }
  if (!body.agentId) throw new Error('Control Agent creation returned no Agent ID')
  return body.agentId
}

async function renameAgent(page: Page, agentId: string, customTitle: string) {
  const response = await page.request.patch(`/farming/api/agents/${agentId}`, {
    data: { customTitle },
  })
  expect(response.ok()).toBeTruthy()
}

async function pinAgent(page: Page, agentId: string) {
  const response = await page.request.patch(`/farming/api/agents/${agentId}`, {
    data: { pinned: true },
  })
  expect(response.ok()).toBeTruthy()
}

async function updateAgentLiveState(page: Page, agentId: string, patch: Record<string, unknown>) {
  await page.evaluate(({ id, nextPatch }) => {
    if (!window.__farmingAgentActivityTest) throw new Error('Agent activity test hook is unavailable')
    window.__farmingAgentActivityTest.update(id, nextPatch)
  }, { id: agentId, nextPatch: patch })
  await page.clock.runFor(50)
}

async function agentIds(container: Locator) {
  return container.locator('[data-testid="code-agent-row"]').evaluateAll(rows => (
    rows.map(row => row.getAttribute('data-agent-id')).filter((id): id is string => Boolean(id))
  ))
}

async function saveSidebarScreenshot(page: Page, testInfo: TestInfo, name: string) {
  const screenshotPath = testInfo.outputPath('dynamic-pinning', name)
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true })
  await page.getByTestId('code-sidebar').screenshot({
    path: screenshotPath,
    animations: 'disabled',
  })
  return screenshotPath
}

test('does not render dynamic pinning controls without pinned Agents', async ({ page, workspaceRoot }, testInfo) => {
  await openFarming(page)

  await expect(page.getByText('No agents yet.')).toBeVisible()
  await expect(page.getByTestId('code-pinned-section')).toHaveCount(0)
  await expect(page.getByTestId('code-pinned-dynamic-toggle')).toHaveCount(0)
  await saveSidebarScreenshot(page, testInfo, 'light-empty-no-pinned.png')

  const workspace = path.join(workspaceRoot, 'dynamic-pinning-no-manual-pins')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createControlAgent(page, workspace)
  await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible()
  await expect(page.getByTestId('code-pinned-section')).toHaveCount(0)
  await expect(page.getByTestId('code-pinned-dynamic-toggle')).toHaveCount(0)
  await saveSidebarScreenshot(page, testInfo, 'light-agent-without-pinned-section.png')
})

test('projects recent attention into Pinned without turning it into a manual pin', async ({ page, workspaceRoot }, testInfo) => {
  await page.clock.install()
  const workspace = path.join(workspaceRoot, 'dynamic-pinning')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createControlAgent(page, workspace)
  const unreadAgentId = await createControlAgent(page, workspace)
  const anchorAgentId = await createControlAgent(page, workspace)
  await renameAgent(page, anchorAgentId, 'Manual Anchor')
  await pinAgent(page, anchorAgentId)
  await openFarming(page)

  const activeAgentId = await page.locator('[data-testid="code-agent-row"].active').getAttribute('data-agent-id')
  const unreadTargetId = activeAgentId === unreadAgentId ? agentId : unreadAgentId
  const recentTargetId = unreadTargetId === agentId ? unreadAgentId : agentId
  const pinnedSection = page.getByTestId('code-pinned-section')
  const toggle = page.getByTestId('code-pinned-dynamic-toggle')
  const pinnedRow = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${recentTargetId}"]`)
  const unreadPinnedRow = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${unreadTargetId}"]`)
  const projectGroup = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  const projectRow = projectGroup.locator(`[data-testid="code-agent-row"][data-agent-id="${recentTargetId}"]`)

  await expect(pinnedSection).toBeVisible()
  await expect(pinnedSection.getByTestId('code-pinned-dynamic-toggle')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(pinnedRow).toHaveCount(0)
  await expect(projectRow).toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(pinnedRow).toBeVisible()
  await expect(projectRow).toHaveCount(0)
  await expect(pinnedRow.getByTestId('code-agent-row-age')).toBeVisible()
  await expect(pinnedRow.getByTestId('code-agent-row-age')).toHaveText('now')
  await expect(pinnedRow.getByTestId('code-agent-row-pin')).toHaveAttribute('aria-label', 'Pin Agent')

  await page.reload()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(pinnedRow).toBeVisible()

  const observation = (phase: 'working' | 'idle') => ({
    kind: 'shell',
    phase,
    confidence: 'authoritative',
    source: 'structured-runtime',
    observerVersion: 'dynamic-pinning-test',
    observedAt: Date.now(),
  })
  await updateAgentLiveState(page, unreadTargetId, {
    attentionUpdatedAt: Date.now(),
    unread: true,
    runtimeObservation: observation('working'),
  })
  await expect(unreadPinnedRow).toBeVisible()
  await expect(unreadPinnedRow.locator('.code-agent-unread')).toHaveCount(0)
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toHaveCount(0)

  // Finishing the turn alone must reveal the same unread attention on both surfaces.
  await updateAgentLiveState(page, unreadTargetId, { runtimeObservation: observation('idle') })
  await expect(unreadPinnedRow.locator('.code-agent-unread')).toBeVisible()
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toBeVisible()
  await saveSidebarScreenshot(page, testInfo, 'light-unread-and-recent.png')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toBeVisible()
  await expect.poll(() => agentIds(pinnedSection)).toEqual([anchorAgentId])
  await expect(projectRow).toBeVisible()

  await toggle.click()
  await expect(unreadPinnedRow).toBeVisible()
  await page.evaluate(id => {
    window.__farmingAgentActivityTest?.update(id, {
      readAttentionAt: Date.now(),
      unread: false,
    })
  }, unreadTargetId)
  await page.clock.runFor(50)
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toHaveCount(0)
  await unreadPinnedRow.hover()
  await unreadPinnedRow.getByTestId('code-agent-row-pin').click()
  await expect(unreadPinnedRow.getByTestId('code-agent-row-pin')).toHaveAttribute('aria-label', 'Unpin Agent')
  await pinnedRow.click()
  await expect(pinnedRow).toBeVisible()

  await page.evaluate(ids => {
    ids.forEach(id => {
      window.__farmingAgentActivityTest?.update(id, {
        unread: false,
        runtimeObservation: {
          kind: 'shell',
          phase: 'idle',
          confidence: 'authoritative',
          source: 'structured-runtime',
          observerVersion: 'dynamic-pinning-test',
          observedAt: Date.now(),
        },
      })
    })
  }, [agentId, unreadAgentId])
  await page.clock.runFor(DYNAMIC_PIN_ACTIVITY_WINDOW_MS + 60_000)
  await expect(pinnedRow).toHaveCount(0)
  await expect(unreadPinnedRow).toBeVisible()
  await expect(projectRow).toBeVisible()
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`pending recovery stays in its Project with dynamic pinning in ${appearance}`, async ({ page, workspaceRoot }, testInfo) => {
    await page.clock.install()
    await page.request.post('/farming/api/settings', { data: { language: 'en', appearance } })
    const workspace = path.join(workspaceRoot, 'recovery')
    fs.mkdirSync(workspace, { recursive: true })
    const recent = await createControlAgent(page, workspace)
    const unread = await createControlAgent(page, workspace)
    const manual = await createControlAgent(page, workspace)
    await renameAgent(page, recent, 'Recent task recovering')
    await renameAgent(page, unread, 'Unread task recovering')
    await renameAgent(page, manual, 'Manual pin recovering')
    await pinAgent(page, manual)
    const recovering = new Set<string>()
    const timestamp = Date.now()
    let finishRecovery!: () => void
    await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
      const server = socket.connectToServer()
      socket.onMessage(message => server.send(message))
      const projectRecovery = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(projectRecovery)
        if (!value || typeof value !== 'object') return value
        const record = value as Record<string, unknown>
        if (typeof record.id === 'string' && recovering.has(record.id) && record.runtimeBinding) {
          return { ...record, status: 'pending', lastActivity: timestamp, unread: record.id === unread,
            runtimeObservation: { kind: 'shell', phase: 'idle', confidence: 'authoritative',
              source: 'structured-runtime', observerVersion: 'recovery-test', observedAt: timestamp } }
        }
        return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, projectRecovery(child)]))
      }
      let pending: Agent | undefined
      let generation: string
      let sequence: number
      server.onMessage(message => {
        const projected = projectRecovery(JSON.parse(String(message))) as ServerMessage
        if (projected.type === 'state' || projected.type === 'state-delta') {
          const agents = projected.type === 'state' ? projected.state.agents : projected.upserts
          pending = agents.find(agent => agent.id === unread) ?? pending
          generation = projected.generation
          sequence = projected.sequence
        }
        socket.send(JSON.stringify(projected))
      })
      finishRecovery = () => {
        if (pending?.status !== 'pending') throw new Error('Missing pending Agent in recovery snapshot')
        socket.send(JSON.stringify({
          type: 'state-delta', generation, sequence: sequence + 1,
          upserts: [{ ...pending, status: 'running' }], removedAgentIds: [],
        } satisfies StateDeltaMessage))
      }
    })
    await openFarming(page)
    const pinned = page.getByTestId('code-pinned-section')
    const project = page.getByTestId('code-project-group').filter({ hasText: 'recovery' })
    await pinned.getByTestId('code-pinned-dynamic-toggle').click()
    await expect.poll(() => agentIds(pinned)).toHaveLength(3)
    for (const id of [recent, unread, manual]) recovering.add(id)
    await page.reload()
    await expect.poll(() => agentIds(pinned)).toEqual([manual])
    for (const id of [recent, unread]) {
      await expect(project.locator(`[data-agent-id="${id}"][data-testid="code-agent-row"]`)).toBeVisible()
    }
    await expect(pinned.locator('.code-agent-dot.pending')).toHaveCount(1)
    await expect(project.locator('.code-agent-dot.pending:not(.turn-active)')).toHaveCount(2)
    const unreadBell = page.getByTestId('code-pinned-dynamic-unread')
    await expect(project.locator('.code-agent-unread')).toHaveCount(0)
    await expect(unreadBell).toHaveCount(0)
    await saveSidebarScreenshot(page, testInfo, `${appearance}-pending-in-project.png`)
    // Reconnect reconstructs eligibility from structural lifecycle state.
    recovering.delete(recent)
    await page.reload()
    await expect(pinned.locator(`[data-agent-id="${recent}"][data-testid="code-agent-row"]`)).toBeVisible()
    recovering.add(recent)
    await page.reload()
    await expect.poll(() => agentIds(pinned)).toEqual([manual])
    await pinned.getByTestId('code-pinned-dynamic-toggle').click()
    await pinned.getByTestId('code-pinned-dynamic-toggle').click()
    await expect.poll(() => agentIds(pinned)).toEqual([manual])
    await expect(unreadBell).toHaveCount(0)

    // Lifecycle belongs to the inventory, not the activity stream. Keep the unread receipt unchanged.
    finishRecovery()
    const recovered = pinned.locator(`[data-agent-id="${unread}"][data-testid="code-agent-row"]`)
    await expect(recovered.locator('.code-agent-unread')).toBeVisible()
    await expect(unreadBell).toBeVisible()
  })
}

test('Project Archive protects manual and dynamic pinned Agents', async ({ page, workspaceRoot }) => {
  await page.clock.install()
  const workspace = path.join(workspaceRoot, 'dynamic-pinning-project-archive')
  fs.mkdirSync(workspace, { recursive: true })
  const ordinaryId = await createControlAgent(page, workspace)
  const dynamicId = await createControlAgent(page, workspace)
  const manualId = await createControlAgent(page, workspace)
  await renameAgent(page, ordinaryId, 'Ordinary Project Agent')
  await renameAgent(page, dynamicId, 'Dynamic Pinned Agent')
  await renameAgent(page, manualId, 'Manual Pinned Agent')
  await pinAgent(page, manualId)
  await openFarming(page)

  await updateAgentLiveState(page, ordinaryId, {
    unread: false,
    runtimeObservation: {
      kind: 'shell',
      phase: 'idle',
      confidence: 'authoritative',
      source: 'structured-runtime',
      observerVersion: 'dynamic-pinning-archive-test',
      observedAt: Date.now(),
    },
  })
  const workingCommand = await page.request.post(`/farming/api/control/agents/${dynamicId}/input`, {
    data: { input: 'sleep 7200\r' },
  })
  expect(workingCommand.ok()).toBeTruthy()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/control/agents')
    const body = await response.json() as {
      agents?: Array<{ id?: string; runtimeObservation?: { phase?: string } }>
    }
    return body.agents?.find(agent => agent.id === dynamicId)?.runtimeObservation?.phase
  }).toBe('working')
  await page.clock.fastForward(DYNAMIC_PIN_ACTIVITY_WINDOW_MS + 60_000)

  const pinnedSection = page.getByTestId('code-pinned-section')
  await pinnedSection.getByTestId('code-pinned-dynamic-toggle').click()
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${manualId}"]`)).toBeVisible()
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${dynamicId}"]`)).toBeVisible()
  const project = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${ordinaryId}"]`)).toBeVisible()

  await project.getByTestId('code-project-title').hover()
  await project.getByTestId('code-project-actions').click()
  const archive = page.getByTestId('code-project-context-menu').getByRole('menuitem', {
    name: 'Archive all chats',
  })
  await expect(archive).toBeEnabled()
  await archive.click()

  await expect(project.locator(`[data-testid="code-agent-row"][data-agent-id="${ordinaryId}"]`)).toHaveCount(0)
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${manualId}"]`)).toBeVisible()
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${dynamicId}"]`)).toBeVisible()
  await expect.poll(async () => {
    const response = await page.request.get('/farming/api/control/agents')
    const body = await response.json() as { agents?: Array<{ id?: string; archived?: boolean }> }
    return Object.fromEntries(
      (body.agents ?? [])
        .filter(agent => agent.id === dynamicId || agent.id === manualId)
        .map(agent => [agent.id, agent.archived === true]),
    )
  }).toEqual({
    [dynamicId]: false,
    [manualId]: false,
  })
})

test('keeps every current attention state pinned while recent idle work expires', async ({ page, workspaceRoot }, testInfo) => {
  await page.clock.install()
  const workspace = path.join(workspaceRoot, 'dynamic-pinning-attention')
  fs.mkdirSync(workspace, { recursive: true })
  const ids = {
    working: await createControlAgent(page, workspace),
    waiting: await createControlAgent(page, workspace),
    pending: await createControlAgent(page, workspace),
    unread: await createControlAgent(page, workspace),
    completed: await createControlAgent(page, workspace),
  }
  const anchorId = await createControlAgent(page, workspace)
  await Promise.all([
    renameAgent(page, ids.working, 'Working Agent'),
    renameAgent(page, ids.waiting, 'Waiting Agent'),
    renameAgent(page, ids.pending, 'Pending Agent'),
    renameAgent(page, ids.unread, 'Unread Agent'),
    renameAgent(page, ids.completed, 'Completed Agent'),
    renameAgent(page, anchorId, 'Manual Anchor'),
  ])
  await pinAgent(page, anchorId)
  await openFarming(page)
  const anchorRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${anchorId}"]`)
  await anchorRow.click()
  await expect(anchorRow).toHaveClass(/active/)

  const oldActivityAt = Date.now() - DYNAMIC_PIN_ACTIVITY_WINDOW_MS - 1
  const idleObservation = {
    kind: 'shell',
    phase: 'idle',
    confidence: 'authoritative',
    source: 'structured-runtime',
    observerVersion: 'dynamic-pinning-matrix-test',
    observedAt: oldActivityAt,
  }
  const commonOldState = {
    attentionUpdatedAt: oldActivityAt,
    lastActivity: oldActivityAt,
    readAttentionAt: oldActivityAt,
    status: 'running',
    unread: false,
  }
  const setCurrentAttentionStates = async () => {
    await updateAgentLiveState(page, ids.working, {
      ...commonOldState,
      runtimeObservation: { ...idleObservation, phase: 'working' },
    })
    await updateAgentLiveState(page, ids.waiting, {
      ...commonOldState,
      runtimeObservation: { ...idleObservation, phase: 'waiting' },
    })
    await updateAgentLiveState(page, ids.pending, {
      ...commonOldState,
      status: 'pending',
      runtimeObservation: { ...idleObservation, phase: 'starting' },
    })
    await updateAgentLiveState(page, ids.unread, {
      ...commonOldState,
      unread: true,
      runtimeObservation: idleObservation,
    })
  }
  await setCurrentAttentionStates()
  await updateAgentLiveState(page, ids.completed, {
    ...commonOldState,
    lastActivity: Date.now(),
    runtimeObservation: { ...idleObservation, observedAt: Date.now() },
  })

  const pinnedSection = page.getByTestId('code-pinned-section')
  await pinnedSection.getByTestId('code-pinned-dynamic-toggle').click()
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${ids.pending}"]`)).toHaveCount(0)
  for (const agentId of [ids.working, ids.waiting, ids.unread, ids.completed]) {
    const row = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await expect(row).toBeVisible()
    await expect(row.getByTestId('code-agent-row-age')).toHaveText('now')
  }
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toBeVisible()
  const completedRow = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${ids.completed}"]`)
  await expect(completedRow.locator('.code-agent-dot')).toHaveCount(0)
  await saveSidebarScreenshot(page, testInfo, 'light-attention-state-matrix.png')

  await page.clock.fastForward(DYNAMIC_PIN_ACTIVITY_WINDOW_MS + 60_000)
  await setCurrentAttentionStates()
  await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${ids.completed}"]`)).toHaveCount(0)
  for (const agentId of [ids.working, ids.waiting, ids.unread]) {
    await expect(pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible()
  }

  const expiredAt = Date.now() - DYNAMIC_PIN_ACTIVITY_WINDOW_MS - 1
  for (const agentId of [ids.working, ids.waiting, ids.pending, ids.unread]) {
    await updateAgentLiveState(page, agentId, {
      attentionUpdatedAt: expiredAt,
      lastActivity: expiredAt,
      readAttentionAt: expiredAt,
      status: 'running',
      unread: false,
      runtimeObservation: { ...idleObservation, observedAt: expiredAt },
    })
  }
  await expect.poll(() => agentIds(pinnedSection)).toEqual([anchorId])
  await expect(pinnedSection).toBeVisible()
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toHaveCount(0)
})

test('keeps manual order stable, deduplicates rows, and renders the dark narrow state', async ({ page, workspaceRoot }, testInfo) => {
  await page.clock.install()
  const appearanceResponse = await page.request.post('/farming/api/settings', {
    data: { appearance: 'dark' },
  })
  expect(appearanceResponse.ok()).toBeTruthy()
  const workspace = path.join(workspaceRoot, 'dynamic-pinning-order')
  fs.mkdirSync(workspace, { recursive: true })
  const firstDynamicId = await createControlAgent(page, workspace)
  const manualId = await createControlAgent(page, workspace)
  const secondDynamicId = await createControlAgent(page, workspace)
  await Promise.all([
    renameAgent(page, firstDynamicId, 'Dynamic First'),
    renameAgent(page, manualId, 'Manual Pin'),
    renameAgent(page, secondDynamicId, 'Dynamic Second'),
  ])
  const pinResponse = await page.request.patch(`/farming/api/agents/${manualId}`, {
    data: { pinned: true },
  })
  expect(pinResponse.ok()).toBeTruthy()
  await openFarming(page)
  await expect(page.locator('body')).toHaveAttribute('data-appearance', 'dark')

  const pinnedSection = page.getByTestId('code-pinned-section')
  const projectGroup = page.getByTestId('code-project-group').filter({ hasText: path.basename(workspace) })
  const manualRow = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${manualId}"]`)
  await expect.poll(() => agentIds(projectGroup), {
    message: 'dynamic Agent rows appear after the workspace projection loads',
  }).toHaveLength(2)
  const dynamicOrder = await agentIds(projectGroup)
  expect(new Set(dynamicOrder)).toEqual(new Set([firstDynamicId, secondDynamicId]))
  await expect(manualRow).toBeVisible()
  await expect(manualRow.getByTestId('code-agent-row-age')).toBeHidden()

  const toggle = page.getByTestId('code-pinned-dynamic-toggle')
  await toggle.click()
  await expect.poll(() => agentIds(pinnedSection)).toEqual([manualId, ...dynamicOrder])
  await expect(manualRow).toHaveAttribute('draggable', 'true')
  await expect(manualRow.getByTestId('code-agent-row-age')).toBeVisible()
  for (const agentId of dynamicOrder) {
    const row = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await expect(row).not.toHaveAttribute('draggable', 'true')
  }
  for (const agentId of [manualId, ...dynamicOrder]) {
    await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toHaveCount(1)
  }

  const activeAgentId = await page.locator('[data-testid="code-agent-row"].active').getAttribute('data-agent-id')
  const unreadDynamicId = dynamicOrder.find(agentId => agentId !== activeAgentId) ?? dynamicOrder[0]
  const remainingDynamicId = dynamicOrder.find(agentId => agentId !== unreadDynamicId) ?? dynamicOrder[0]
  await updateAgentLiveState(page, unreadDynamicId, { unread: true })
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toBeVisible()
  await saveSidebarScreenshot(page, testInfo, 'dark-manual-and-dynamic-order.png')
  await manualRow.hover()
  await expect(manualRow.getByTestId('code-agent-row-age')).toBeHidden()
  await expect(manualRow.getByTestId('code-agent-row-pin')).toBeVisible()
  await saveSidebarScreenshot(page, testInfo, 'dark-hover-actions.png')

  await toggle.click()
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toBeVisible()
  await expect.poll(() => agentIds(pinnedSection)).toEqual([manualId])
  await expect.poll(() => agentIds(projectGroup)).toEqual(dynamicOrder)

  await toggle.click()
  await manualRow.hover()
  await manualRow.getByTestId('code-agent-row-pin').click()
  await expect(manualRow.getByTestId('code-agent-row-pin')).toHaveAttribute('aria-label', 'Pin Agent')
  await expect(manualRow).not.toHaveAttribute('draggable', 'true')
  await expect(manualRow).toBeVisible()

  const archivedRow = pinnedSection.locator(`[data-testid="code-agent-row"][data-agent-id="${unreadDynamicId}"]`)
  await archivedRow.hover()
  await archivedRow.getByTestId('code-agent-row-archive').click()
  await expect(page.locator(`[data-testid="code-agent-row"][data-agent-id="${unreadDynamicId}"]`)).toHaveCount(0)
  await expect(page.getByTestId('code-pinned-dynamic-unread')).toHaveCount(0)

  await toggle.click()
  await expect(pinnedSection.getByTestId('code-agent-row')).toHaveCount(0)
  await expect.poll(() => agentIds(projectGroup)).toHaveLength(2)
  expect(new Set(await agentIds(projectGroup))).toEqual(new Set([manualId, remainingDynamicId]))
})
