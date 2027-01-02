import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

test('delegated work stays under one conversation and collects itself without changing the draft', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  const hold = path.join(workspaceRoot, '.fake-hold-delegation')
  fs.writeFileSync(hold, '')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: 'codex', workspace: workspaceRoot, customTitle: '复古片头的字标与动效', agentRuntimeMode: 'chat' },
    })
    expect(response.ok(), await response.text()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    const parent = page.locator('[data-testid="code-agent-row"][data-agent-id="' + agentId + '"]')
    await parent.click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable()
    await input.fill('farming delegate sample with progress')
    await page.getByTestId('code-acp-composer-send').click()
    const section = page.getByTestId('code-agent-delegation')
    const toggle = section.locator('header button').first()
    await expect(toggle).toHaveAccessibleName('Subagents 2 项进行中')
    await expect(section).toContainText('2 项进行中')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    const capture = async (name: string) => {
      const image = await page.screenshot({ path: testInfo.outputPath(name + '.png'), animations: 'disabled' })
      expect(image.readUInt32BE(16)).toBe(1360)
      expect(image.readUInt32BE(20)).toBe(840)
    }
    await expect(page.getByText('I split the typography and motion tests between two workers.', { exact: true }).first()).toBeVisible()
    // The parent's CLI estimate spans the idle gap between two turns, independently of child counts.
    const progress = parent.locator('[role="progressbar"]')
    await expect(progress).toHaveAttribute('aria-valuenow', '45')
    await expect(page.getByTestId('code-agent-chat-view')).not.toContainText('等待动效样片')
    await page.reload()
    await expect(progress).toHaveAttribute('aria-valuenow', '45')
    await expect(toggle).toHaveAccessibleName('Subagents 2 项进行中')
    await page.mouse.move(790, 460)
    await capture('01-overview')
    await toggle.click()
    await expect(section.getByTestId('code-agent-row')).toHaveCount(2)
    await expect(section).toContainText('Typography')
    await expect(section).toContainText('Motion')
    const icons = section.locator('.code-collaboration-agent-icon')
    const variants = await icons.evaluateAll(nodes => nodes.map(node => [getComputedStyle(node).color, node.innerHTML]))
    expect(new Set(variants.map(([color]) => color)).size).toBe(2)
    expect(new Set(variants.map(([, glyph]) => glyph)).size).toBe(2)
    await expect(page.locator('.code-agent-row .code-agent-unread')).toHaveCount(0)
    await page.mouse.move(790, 460)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await capture('02-expanded-' + appearance)
    }
    const child = section.getByTestId('code-agent-row').filter({ hasText: 'Typography' })
    const childId = await child.getAttribute('data-agent-id')
    await child.click()
    const source = page.getByTestId('code-agent-message-source')
    await expect(source).toHaveText('复古片头的字标与动效')
    const renamed = await page.request.patch(`/farming/api/agents/${agentId}`, { data: { customTitle: '片头制作' } })
    expect(renamed.ok()).toBeTruthy()
    await expect(source).toHaveText('片头制作')
    const saved = await page.request.get(`/farming/api/agents/${childId}/acp-transcript`)
    expect((await saved.json()).transcript.entries).toContainEqual(expect.objectContaining({
      _meta: expect.objectContaining({ peerMessage: expect.objectContaining({
        senderAgentId: agentId, senderSessionTitle: '复古片头的字标与动效',
      }) }),
    }))
    await source.click()
    await expect(page.getByTestId('code-agent-chat-view')).toContainText('I split the typography')
    await toggle.click()
    await input.fill('最后一镜多停留半秒')
    const original = await input.boundingBox()
    fs.unlinkSync(hold)
    await expect(page.getByTestId('delegation-report')).toHaveText('2 个子 Agent 已回报')
    await expect(page.getByText('Both studies passed review.', { exact: true }).first()).toBeVisible()
    await expect(progress).toHaveCount(0)
    await expect(section).toHaveCount(0)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    await expect(input).toHaveText('最后一镜多停留半秒')
    await expect(input).toBeFocused()
    expect((await input.boundingBox())?.y).toBeCloseTo(original!.y, 0)
    await capture('03-delivery')
  } finally {
    fs.rmSync(hold, { force: true })
  }
})

test('stopped delegated children stay nested under their parent instead of jumping to top level', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  const hold = path.join(workspaceRoot, '.fake-hold-delegation')
  fs.writeFileSync(hold, '')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: 'codex', workspace: workspaceRoot, customTitle: '草和植物真实性-me', agentRuntimeMode: 'chat' },
    })
    expect(response.ok(), await response.text()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    const parent = page.locator('[data-testid="code-agent-row"][data-agent-id="' + agentId + '"]')
    await parent.click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable()
    await input.fill('farming delegate sample')
    await page.getByTestId('code-acp-composer-send').click()

    const activeSection = page.getByTestId('code-agent-delegation')
    await expect(activeSection).toContainText('2 项进行中')
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    type ControlAgentState = {
      id: string
      customTitle?: string
      followUp?: boolean
      status?: string
      chatTurn?: { status?: string }
      runtimeBinding?: { kind?: string; state?: string }
      delegation?: { parentId?: string; stoppedParentId?: string; takenOver?: boolean }
    }
    const fetchAgents = async (): Promise<ControlAgentState[]> => {
      const stateResponse = await page.request.get('/farming/api/control/agents')
      expect(stateResponse.ok()).toBeTruthy()
      return ((await stateResponse.json()) as { agents: ControlAgentState[] }).agents
    }
    // Wait for both delegated child Agents to actually start running their delegated prompts before interrupting.
    let typographyId = ''
    let motionId = ''
    await expect.poll(async () => {
      const children = (await fetchAgents()).filter(agent => agent.delegation?.parentId === agentId)
      const typography = children.find(agent => agent.customTitle === 'Typography')
      const motion = children.find(agent => agent.customTitle === 'Motion')
      if (typography) typographyId = typography.id
      if (motion) motionId = motion.id
      return Boolean(
        typography
        && motion
        && (typography.runtimeBinding?.state === 'working' || typography.chatTurn?.status === 'active')
        && (motion.runtimeBinding?.state === 'working' || motion.chatTurn?.status === 'active'),
      )
    }, { timeout: 15_000 }).toBe(true)
    await activeSection.locator('header button').first().click()
    await expect(activeSection.getByTestId('code-agent-row')).toHaveCount(2)
    await expect(activeSection).toContainText('Typography')
    await expect(activeSection).toContainText('Motion')

    // Stop one child while its sibling continues. Both groups share one parent toggle.
    const interruptButton = page.getByRole('button', { name: '中止 Agent' })
    const workToggle = activeSection.locator('> header > button[aria-expanded]')
    const finished = activeSection.getByTestId('code-delegation-finished')
    const finishedToggle = finished.locator('> header > button[aria-expanded]')
    await activeSection.getByTestId('code-agent-row').filter({ hasText: 'Motion' }).click()
    await interruptButton.click()
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'true')
    await parent.click()
    await finishedToggle.click()
    await expect(workToggle).toContainText('1 项进行中')
    await expect(finishedToggle).toHaveAccessibleName('已结束 1')
    await expect(activeSection.getByTestId('code-agent-row')).toHaveCount(1)
    await workToggle.click()
    await expect(finished).toBeHidden()
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    await workToggle.press('Enter')
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'false')
    await parent.focus()
    await page.mouse.move(790, 460)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      const styles = await activeSection.locator('header > button[aria-expanded]').evaluateAll(buttons =>
        buttons.map(button => {
          const style = getComputedStyle(button)
          const icon = button.querySelector('svg')!.getBoundingClientRect()
          const label = button.querySelector('span:nth-child(2)')!.getBoundingClientRect()
          return [style.color, style.fontSize, style.fontWeight, button.clientHeight, icon.width, icon.height, icon.left, label.left]
        }))
      expect(styles).toHaveLength(2)
      expect(styles[0]).toEqual(styles[1])
      await activeSection.screenshot({
        path: testInfo.outputPath(`mixed-children-${appearance}.png`), animations: 'disabled',
      })
    }

    // Interrupt the parent to stop the remaining child without archiving either.
    await expect(interruptButton).toBeVisible()
    await interruptButton.click()
    fs.unlinkSync(hold)

    await expect(workToggle).not.toContainText('进行中')
    // Poll authoritative backend state until both stopped children settle to idle with stoppedParentId.
    await expect.poll(async () => {
      const agents = await fetchAgents()
      const typography = agents.find(agent => agent.id === typographyId)
      const motion = agents.find(agent => agent.id === motionId)
      const settled = (agent: ControlAgentState | undefined) => Boolean(
        agent
        && agent.delegation?.stoppedParentId === agentId
        && agent.delegation?.parentId === undefined
        && agent.delegation?.takenOver === undefined
        && agent.runtimeBinding?.state === 'idle'
        && agent.chatTurn?.status !== 'active'
        && agent.chatTurn?.status !== 'cancelling',
      )
      return settled(typography) && settled(motion)
    }, { timeout: 15_000 }).toBe(true)

    await expect(finished).toBeVisible()
    await expect(finishedToggle).toHaveAccessibleName('已结束 2')
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'false')
    await workToggle.click()
    await expect(workToggle).toHaveAccessibleName('Subagents 2 项已结束')
    await workToggle.click()
    // Only the parent remains at the top level of the Project; stopped children stay nested.
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)

    await finishedToggle.press('Space')
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(finished.getByTestId('code-agent-row')).toHaveCount(2)
    await expect(finished).toContainText('Typography')
    await expect(finished).toContainText('Motion')
    await expect(finished.locator('.code-collaboration-agent-icon')).toHaveCount(2)
    await expect(finished.locator('.code-agent-dot.turn-active')).toHaveCount(0)

    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      const shotPath = testInfo.outputPath(`stopped-children-${appearance}.png`)
      await testInfo.attach(`stopped-children-${appearance}.png`, {
        body: await page.getByTestId('code-sidebar').screenshot({ path: shotPath, animations: 'disabled' }),
        contentType: 'image/png',
      })
    }

    // Selecting a stopped child opens it and keeps it nested under its parent across reload.
    const typographyRow = finished.getByTestId('code-agent-row').filter({ hasText: 'Typography' })
    await typographyRow.click()
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'true')
    await page.reload()
    await expect(page.getByTestId('code-delegation-finished')).toBeVisible()
    await expect(workToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId('code-delegation-finished').getByTestId('code-agent-row')).toHaveCount(2)
    await expect(page.locator('[data-testid="code-project-group"] > .code-project-expanded [data-testid="code-agent-row"]')).toHaveCount(3)

    // Flagging one stopped child protects it from bulk Archive (both frontend filtering and backend 409 guard),
    // while archiving the remaining idle stopped child cleanly with { archived: true, requireIdle: true }.
    expect((await page.request.patch(`/farming/api/agents/${typographyId}`, { data: { followUp: true } })).ok()).toBeTruthy()
    const reloadedFinished = page.getByTestId('code-delegation-finished')
    await expect(reloadedFinished.getByTestId('code-agent-row').filter({ hasText: 'Typography' }).getByTestId('code-agent-follow-up')).toBeVisible()
    const motionArchiveResponse = page.waitForResponse(res => (
      res.request().method() === 'PATCH'
      && res.url().endsWith(`/farming/api/agents/${motionId}`)
    ))
    await finishedToggle.hover()
    await reloadedFinished.getByTestId('code-delegation-finished-archive').click()
    const archivedMotion = await motionArchiveResponse
    expect(archivedMotion.status()).toBe(200)
    expect(archivedMotion.request().postDataJSON()).toEqual({ archived: true, requireIdle: true })
    await page.mouse.move(790, 460)
    await expect(finishedToggle).toHaveAccessibleName('已结束 1')
    await expect(reloadedFinished.getByTestId('code-agent-row')).toHaveCount(1)
    await expect(reloadedFinished).toContainText('Typography')

    // Simulate a race where a stale bulk-archive request hits a newly flagged child: backend must reject with 409.
    const racedFlaggedArchive = await page.request.patch(`/farming/api/agents/${typographyId}`, {
      data: { archived: true, requireIdle: true },
    })
    expect(racedFlaggedArchive.status()).toBe(409)
    await page.reload()
    const persistedAfterBulk = await fetchAgents()
    expect(persistedAfterBulk.some(agent => agent.id === motionId)).toBe(false)
    expect(persistedAfterBulk.some(agent => agent.id === typographyId && agent.delegation?.stoppedParentId === agentId)).toBe(true)

    // Unflagging restores bulk-archive eligibility until a human takes over the conversation.
    expect((await page.request.patch(`/farming/api/agents/${typographyId}`, { data: { followUp: false } })).ok()).toBeTruthy()
    const postReloadFinished = page.getByTestId('code-delegation-finished')
    await expect(postReloadFinished.getByTestId('code-agent-row').filter({ hasText: 'Typography' }).getByTestId('code-agent-follow-up')).toHaveCount(0)
    await expect(postReloadFinished.getByTestId('code-delegation-finished-archive')).toHaveCount(1)

    // Human takeover: sending a follow-up prompt on the stopped child permanently excludes it from bulk Archive
    // even after the human turn settles back to idle and across reload.
    await postReloadFinished.getByTestId('code-agent-row').filter({ hasText: 'Typography' }).click()
    const childInput = page.getByTestId('code-acp-composer-input')
    await expect(childInput).toBeEditable()
    await childInput.fill('Continue locally after stop')
    await page.getByTestId('code-acp-composer-send').click()
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect.poll(async () => {
      const typography = (await fetchAgents()).find(agent => agent.id === typographyId)
      return Boolean(
        typography
        && typography.delegation?.stoppedParentId === agentId
        && typography.delegation?.takenOver === true
        && typography.runtimeBinding?.state === 'idle'
        && typography.chatTurn?.status === 'completed',
      )
    }, { timeout: 15_000 }).toBe(true)
    await expect(postReloadFinished.getByTestId('code-delegation-finished-archive')).toHaveCount(0)
    const takenOverBulkReject = await page.request.patch(`/farming/api/agents/${typographyId}`, {
      data: { archived: true, requireIdle: true },
    })
    expect(takenOverBulkReject.status()).toBe(409)

    // Reload and verify takenOver protection persists durably, while a background Side Chat
    // transitioning from working -> waiting under a collapsed Finished group auto-expands the group live.
    await page.reload()
    await expect(page.getByTestId('code-delegation-finished').getByTestId('code-delegation-finished-archive')).toHaveCount(0)
    expect((await page.request.patch(`/farming/api/agents/${typographyId}`, {
      data: { archived: true, requireIdle: true },
    })).status()).toBe(409)

    // Create a Side Chat owned by the stopped child, select the root parent, collapse both groups,
    // then trigger a live working -> waiting permission request in the background Side Chat.
    const openedSideChat = await page.request.post(`/farming/api/agents/${typographyId}/subagent`, { data: {} })
    expect(openedSideChat.ok(), await openedSideChat.text()).toBeTruthy()
    const openedSideChatBody = await openedSideChat.json() as { agentId?: string; error?: string }
    expect(openedSideChatBody.error).toBeFalsy()
    const sideChatId = openedSideChatBody.agentId || ''
    expect(sideChatId).toBeTruthy()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const finishedBeforeWaiting = page.getByTestId('code-delegation-finished')
    await finishedToggle.click()
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'false')
    await workToggle.click()
    await expect(finishedBeforeWaiting).toBeHidden()

    // Send a prompt to the background Side Chat; fake-acp-agent enters working then requests permission (waiting).
    const sideChatPrompt = await page.request.post(`/farming/api/control/agents/${sideChatId}/messages`, {
      data: {
        message: 'Need permission while parent Finished group is collapsed',
        requestId: 'sidechat-waiting-1',
      },
    })
    expect(sideChatPrompt.ok(), await sideChatPrompt.text()).toBeTruthy()
    await expect(workToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(finishedBeforeWaiting.locator(`[data-testid="code-agent-row"][data-agent-id="${sideChatId}"]`)).toBeVisible()

    // Explicit individual Archive still cleans up the Side Chat and taken-over child cleanly.
    expect((await page.request.patch(`/farming/api/agents/${sideChatId}`, {
      data: { archived: true },
    })).status()).toBe(200)
    expect((await page.request.patch(`/farming/api/agents/${typographyId}`, {
      data: { archived: true },
    })).status()).toBe(200)
    await expect(page.getByTestId('code-delegation-finished')).toHaveCount(0)
    await expect(activeSection).toHaveCount(0)
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
  } finally {
    fs.rmSync(hold, { force: true })
  }
})

test('delegated spawn --icon renders provider, single emoji, and auto icons consistently across sidebar, reports, themes, and reload', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  const hold = path.join(workspaceRoot, '.fake-hold-delegation')
  fs.writeFileSync(hold, '')
  try {
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: 'codex', workspace: workspaceRoot, customTitle: '图标委派父会话', agentRuntimeMode: 'chat' },
    })
    expect(response.ok(), await response.text()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    const parent = page.locator('[data-testid="code-agent-row"][data-agent-id="' + agentId + '"]')
    await parent.click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable()
    await input.fill('farming delegate icons')
    await page.getByTestId('code-acp-composer-send').click()

    const section = page.getByTestId('code-agent-delegation')
    const toggle = section.locator('> header > button[aria-expanded]')
    await expect(toggle).toContainText('3 项进行中')
    await toggle.click()
    await expect(section.getByTestId('code-agent-row')).toHaveCount(3)

    const providerRow = section.getByTestId('code-agent-row').filter({ hasText: 'Provider Audit' })
    const emojiRow = section.getByTestId('code-agent-row').filter({ hasText: 'Emoji Review' })
    const autoRow = section.getByTestId('code-agent-row').filter({ hasText: 'Default Slot' })

    // Titles remain clean and unpolluted by icons.
    await expect(providerRow.locator('.code-agent-name')).toHaveText('Provider Audit')
    await expect(emojiRow.locator('.code-agent-name')).toHaveText('Emoji Review')
    await expect(autoRow.locator('.code-agent-name')).toHaveText('Default Slot')

    // Provider icon reuses AgentLaunchIcon with theme adaptation.
    const providerIcon = providerRow.locator('.code-collaboration-agent-icon')
    await expect(providerIcon).toHaveAttribute('data-delegation-icon', 'provider')
    await expect(providerIcon.locator('svg.agent-launch-icon-codex')).toBeVisible()

    // Emoji icon renders native 16px color emoji with no shadow, border, or background plate.
    const emojiIcon = emojiRow.locator('.code-collaboration-agent-icon')
    await expect(emojiIcon).toHaveAttribute('data-delegation-icon', 'emoji')
    await expect(emojiIcon).toHaveText('👩🏽‍💻')
    const emojiStyle = await emojiIcon.evaluate(node => {
      const style = getComputedStyle(node)
      return {
        fontSize: style.fontSize,
        backgroundColor: style.backgroundColor,
        borderWidth: style.borderTopWidth,
        boxShadow: style.boxShadow,
        textShadow: style.textShadow,
      }
    })
    expect(emojiStyle).toEqual({
      fontSize: '16px',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      borderWidth: '0px',
      boxShadow: 'none',
      textShadow: 'none',
    })

    // Explicit auto keeps the existing slot glyph and collaboration tone.
    const autoIcon = autoRow.locator('.code-collaboration-agent-icon')
    await expect(autoIcon).not.toHaveAttribute('data-delegation-icon', /.+/)
    await expect(autoIcon.locator('svg')).toBeVisible()

    // Child progress report in parent transcript reuses the exact emoji icon with no avatar background plate.
    const reportMessage = page.locator('.code-agent-transcript-peer-message', { hasText: 'Progress from emoji worker' })
    await expect(reportMessage).toBeVisible({ timeout: 15_000 })
    const reportIcon = reportMessage.locator('.code-collaboration-agent-icon')
    await expect(reportIcon).toHaveAttribute('data-delegation-icon', 'emoji')
    await expect(reportIcon).toHaveText('👩🏽‍💻')
    const reportAvatarBg = await reportMessage.locator('.code-agent-transcript-peer-avatar')
      .evaluate(node => getComputedStyle(node).backgroundColor)
    expect(reportAvatarBg).toBe('rgba(0, 0, 0, 0)')

    // Hover preview for the emoji child matches its emoji icon.
    await emojiRow.hover()
    const hoverPreview = page.getByTestId('code-agent-hover-preview')
    await expect(hoverPreview).toBeVisible()
    await expect(hoverPreview.locator('.code-collaboration-agent-icon')).toHaveText('👩🏽‍💻')
    await page.mouse.move(790, 460)

    // Verify Light, Dark, and Paper appearance adaptation (including provider icon color contrast).
    const providerColors = new Set<string>()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      providerColors.add(await providerIcon.locator('svg.agent-launch-icon-codex')
        .evaluate(node => getComputedStyle(node).color))
      await section.screenshot({
        path: testInfo.outputPath(`delegated-icons-${appearance}.png`),
        animations: 'disabled',
      })
    }
    expect(providerColors.size).toBeGreaterThanOrEqual(2)

    // Interrupt parent so children move to Finished, reload page, and verify icons persist durably.
    await page.getByRole('button', { name: '中止 Agent' }).click()
    fs.unlinkSync(hold)
    const finished = section.getByTestId('code-delegation-finished')
    await expect(finished).toBeVisible({ timeout: 15_000 })
    await page.reload()
    const reloadedSection = page.getByTestId('code-agent-delegation')
    await reloadedSection.locator('> header > button[aria-expanded]').click()
    const reloadedFinished = reloadedSection.getByTestId('code-delegation-finished')
    await reloadedFinished.locator('> header > button[aria-expanded]').click()
    await expect(reloadedFinished.getByTestId('code-agent-row').filter({ hasText: 'Provider Audit' })
      .locator('.code-collaboration-agent-icon')).toHaveAttribute('data-delegation-icon', 'provider')
    await expect(reloadedFinished.getByTestId('code-agent-row').filter({ hasText: 'Emoji Review' })
      .locator('.code-collaboration-agent-icon')).toHaveText('👩🏽‍💻')
    await expect(reloadedFinished.getByTestId('code-agent-row').filter({ hasText: 'Default Slot' })
      .locator('.code-collaboration-agent-icon')).not.toHaveAttribute('data-delegation-icon', /.+/)
  } finally {
    fs.rmSync(hold, { force: true })
  }
})
