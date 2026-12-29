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
    await input.fill('farming delegate sample')
    await page.getByTestId('code-acp-composer-send').click()
    const section = page.getByTestId('code-agent-delegation')
    const toggle = section.locator('header button').first()
    await expect(section).toContainText('2 项进行中')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByTestId('code-agent-row')).toHaveCount(1)
    const capture = async (name: string) => {
      const image = await page.screenshot({ path: testInfo.outputPath(name + '.png'), animations: 'disabled' })
      expect(image.readUInt32BE(16)).toBe(1360)
      expect(image.readUInt32BE(20)).toBe(840)
    }
    await expect(page.getByText('I split the typography and motion tests between two workers.', { exact: true }).first()).toBeVisible()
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
