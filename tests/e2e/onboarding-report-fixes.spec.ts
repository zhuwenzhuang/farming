import fs from 'node:fs'
import path from 'node:path'
import { expect, hideArchivedRuns, openFarming, openNewAgentDialog, test } from './fixtures'

test('empty History offers a new task only outside search and returns there on cancel', async ({ page }, testInfo) => {
  await hideArchivedRuns(page)
  await page.route(/\/api\/agent-sessions(?:\/search)?\?/, route => route.fulfill({ json: { sessions: [], total: 0 } }))
  await openFarming(page)
  await expect(page.locator('.code-empty-home-primary button').first()).toHaveAttribute('data-testid', 'code-empty-home-new-agent')
  await page.getByTestId('code-empty-home-history').click()
  const start = page.getByTestId('code-history-new-agent')
  await expect(start).toBeVisible()
  await testInfo.attach('empty-history', { body: await start.locator('..').screenshot(), contentType: 'image/png' })
  const search = page.getByRole('searchbox', { name: 'Search history' })
  await search.fill('no match')
  await expect(page.getByTestId('code-empty-history-search')).toBeVisible()
  await expect(start).toHaveCount(0)
  await search.clear()
  await start.click()
  await expect(page.getByTestId('agent-option-codex')).toBeVisible()
  await page.getByTestId('input-dialog-close').click()
  await expect(start).toBeFocused()
})

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test('first sign-in explains where each method runs in ' + appearance, async ({ page, workspaceRoot, browser, baseURL }, testInfo) => {
    const zh = appearance !== 'light'
    await page.request.post('/farming/api/settings', { data: { appearance, language: zh ? 'zh' : 'en' } })
    const workspace = path.join(workspaceRoot, 'acp-login-required-options-' + appearance)
    fs.mkdirSync(workspace, { recursive: true })
    if (zh) await page.setViewportSize({ width: 375, height: 740 })
    await openFarming(page)
    const home = page.getByTestId('code-empty-workspace')
    const start = home.getByTestId(zh ? 'code-empty-compact-new-agent' : 'code-empty-home-new-agent')
    await expect(start).toBeVisible()
    await testInfo.attach('home-' + appearance, { body: await home.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    await start.click()
    await page.getByTestId('agent-option-codex').click()
    await page.getByTestId('agent-runtime-mode').getByRole('button', { name: 'Chat', exact: true }).click()
    await page.getByTestId('workspace-input').fill(workspace)
    const create = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/control/agents'))
    await page.getByTestId('workspace-start').click()
    const { agentId } = await (await create).json() as { agentId: string }
    const auth = page.getByTestId('code-acp-authentication')
    const buttons = auth.getByRole('button')
    await expect(buttons.first()).toHaveText(zh ? '获取设备码' : 'Get code')
    await expect(buttons.nth(1)).toHaveText(zh ? '在主机上打开' : 'Open on host')
    const key = auth.locator('.code-acp-authentication-method').filter({ hasText: 'API Key' })
    if (await key.getByRole('button').count()) {
      await expect(key.getByRole('button')).toHaveText(zh ? '使用主机密钥' : 'Use host key')
    } else {
      await expect(key.getByText(zh ? '未配置' : 'Not configured')).toHaveAttribute('title', 'CODEX_API_KEY / OPENAI_API_KEY')
    }
    await expect(auth).toBeInViewport()
    expect(await auth.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    await testInfo.attach('options-' + appearance, { body: await auth.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    const request = page.waitForRequest(req => req.url().endsWith('/acp-session/authenticate'))
    await buttons.first().click()
    expect((await request).postDataJSON()).toEqual({ methodId: 'chat-gpt-device-code' })
    const verification = page.getByTestId('code-acp-elicitation')
    await expect(verification).toContainText('TEST-ONLY')
    await expect(verification.getByRole('link')).toHaveAttribute('href', 'https://example.invalid/verify')
    await testInfo.attach('verify-' + appearance, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
    if (appearance === 'dark') {
      await verification.getByRole('button', { name: '取消', exact: true }).click()
      await expect(buttons.first()).toBeEnabled()
      await buttons.first().click()
      await expect(verification).toContainText('TEST-ONLY')
    }
    await verification.getByRole('button', { name: zh ? '继续' : 'Continue', exact: true }).click()
    await expect(verification).toHaveCount(0)
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/agents/' + agentId + '/acp-session')
      const { session } = await response.json()
      return [session.state, session.sessionId, JSON.stringify(session.entries).includes('TEST-ONLY')]
    }).toEqual(['idle', expect.stringMatching(/\S/), false])
    await expect(auth).toHaveCount(0)
    await page.getByTestId('code-acp-composer-input').fill('检查项目配置，看看有没有遗漏。')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.getByText(/已检查项目配置，发现示例环境文件/)).toBeVisible()
    await expect(page.getByText('Use code TEST-ONLY')).toHaveCount(0)
    if (appearance === 'light') {
      // Open the same running Agent from a second client with no browser state.
      const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true })
      try {
        const phone = await mobile.newPage()
        await openFarming(phone)
        await phone.getByTestId('code-mobile-menu').click()
        await phone.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
        await expect(phone.getByText(/已检查项目配置，发现示例环境文件/)).toBeVisible()
        await expect(phone.getByTestId('code-acp-authentication')).toHaveCount(0)
        await phone.getByTestId('code-acp-composer-input').fill('继续检查错误处理')
        await phone.getByTestId('code-acp-composer-send').click()
        for (const client of [phone, page]) {
          await expect(client.getByText('已继续检查：继续检查错误处理', { exact: true })).toBeVisible()
        }
        await testInfo.attach('continued-on-mobile', { body: await phone.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
      } finally {
        await mobile.close()
      }
    }
  })

  test(`onboarding retains sign-in and explains invalid input and inventory failure in ${appearance}`, async ({ page, workspaceRoot }, testInfo) => {
    await page.request.post('/farming/api/settings', { data: { appearance } })
    await openFarming(page)
    await openNewAgentDialog(page)
    await page.getByTestId('agent-option-bash').click()
    const input = page.getByTestId('workspace-input')
    await input.fill('   ')
    await page.getByTestId('workspace-start').click()
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(input).toBeFocused()
    await expect(page.getByRole('alert')).toContainText('Enter a workspace path')
    await testInfo.attach(`workspace-validation-${appearance}`, { body: await page.getByTestId('input-dialog').screenshot(), contentType: 'image/png' })
    await input.fill(workspaceRoot)
    await expect(input).not.toHaveAttribute('aria-invalid', 'true')
    await page.getByTestId('input-dialog-close').click()

    const workspace = path.join(workspaceRoot, `acp-login-required-${appearance}`)
    fs.mkdirSync(workspace, { recursive: true })
    const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
    expect(created.ok(), await created.text()).toBe(true)
    const { agentId } = await created.json() as { agentId: string }
    await page.reload()
    await page.locator(`[data-agent-id="${agentId}"]`).first().click()
    const auth = page.getByTestId('code-acp-authentication')
    await expect(auth).toBeVisible()
    await testInfo.attach(`first-login-${appearance}`, { body: await auth.screenshot(), contentType: 'image/png' })
    await auth.locator('.code-acp-authentication-method').filter({ hasText: 'Sign in to fake Agent' }).getByRole('button', { name: 'Authenticate' }).click()
    await expect(auth).toHaveCount(0)
    await expect.poll(async () => {
      const response = await page.request.get(`/farming/api/agents/${agentId}/acp-session?includeEntries=0`)
      return (await response.json()).session?.state
    }).toBe('idle')

    await page.route('**/api/agent-extensions', route => route.fulfill({ status: 503, json: { error: 'Home inventory is temporarily unavailable' } }))
    await page.getByTestId('code-nav-plugins').click()
    await page.getByTestId('code-plugin-tab-homes').click()
    const error = page.locator('.code-plugin-error').first()
    await expect(error).toBeVisible()
    await expect(error).toHaveCSS('border-radius', '10px')
    await expect(error).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await testInfo.attach(`inventory-error-${appearance}`, { body: await page.getByTestId('code-plugins-panel').screenshot({ mask: [page.locator('.code-plugin-agent-section')] }), contentType: 'image/png' })
    await page.unroute('**/api/agent-extensions')
    await page.getByTestId('code-plugins-panel').getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(page.locator('.code-plugin-error')).toHaveCount(0)
  })
}
