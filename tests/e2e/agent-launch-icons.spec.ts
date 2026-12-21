import { expect, openFarming, openNewAgentDialog, startAgentFromOpenDialog, test } from './fixtures'

test.describe('agent launch icons', () => {
  test('shows provider icons and project Chat shortcuts', async ({ page, workspaceRoot }) => {
    await page.route('**/api/executables', async route => {
      const response = await route.fetch()
      const payload = await response.json() as { agents: Array<Record<string, unknown>>; total: number }
      payload.agents.splice(2, 0, {
        name: 'qoder',
        command: 'qodercli',
        description: 'Qoder coding assistant',
        category: 'coding',
        supported: true,
        interactive: true,
        capabilities: { supportsChat: true },
        launchDefaults: { homeId: 'default', runtimeMode: 'terminal' },
      })
      payload.agents.splice(3, 0, {
        name: 'qwen',
        description: 'Qwen Code coding assistant',
        category: 'coding',
        supported: true,
        interactive: true,
        capabilities: { supportsChat: true },
        launchDefaults: { homeId: 'default', runtimeMode: 'terminal' },
      })
      payload.total = payload.agents.length
      await route.fulfill({ response, json: payload })
    })
    await openFarming(page)
    await openNewAgentDialog(page)

    for (const agentName of ['codex', 'claude', 'pi', 'qoder', 'qwen', 'agy', 'dsh', 'copilot', 'bash', 'zsh']) {
      await expect(page.getByTestId(`agent-option-${agentName}`).locator(`.agent-launch-icon-${agentName}`)).toBeVisible()
    }
    const launchOrder = await page.locator('[data-testid^="agent-option-"]').evaluateAll(options => (
      options.map(option => option.getAttribute('data-testid')?.replace('agent-option-', '') || '')
    ))
    expect(launchOrder.indexOf('pi')).toBe(launchOrder.indexOf('claude') + 1)
    expect(launchOrder.indexOf('opencode')).toBe(launchOrder.indexOf('pi') + 1)
    expect(launchOrder.indexOf('qwen')).toBe(launchOrder.indexOf('qoder') + 1)
    expect(launchOrder.indexOf('agy')).toBe(launchOrder.indexOf('qwen') + 1)
    expect(launchOrder.indexOf('dsh')).toBe(launchOrder.indexOf('agy') + 1)
    expect(launchOrder.indexOf('copilot')).toBe(launchOrder.indexOf('dsh') + 1)
    expect(launchOrder.indexOf('bash')).toBe(launchOrder.indexOf('copilot') + 1)
    const agyDialogIcon = page.getByTestId('agent-option-agy').locator('.agent-launch-icon-agy')
    await expect(agyDialogIcon.locator('image')).toHaveCount(0)
    await expect(agyDialogIcon.locator('path').first()).toBeAttached()
    const dshDialogIcon = page.getByTestId('agent-option-dsh').locator('.agent-launch-icon-dsh')
    await expect(dshDialogIcon.locator('image')).toHaveCount(0)
    await expect(dshDialogIcon.locator('path').first()).toBeAttached()
    const copilotDialogIcon = page.getByTestId('agent-option-copilot').locator('.agent-launch-icon-copilot')
    await expect(copilotDialogIcon.locator('image')).toHaveCount(0)
    await expect(copilotDialogIcon.locator('path').first()).toBeAttached()
    await expect(copilotDialogIcon.locator('.agent-launch-icon-theme-light')).toBeVisible()
    await expect(copilotDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeHidden()
    const qwenDialogIcon = page.getByTestId('agent-option-qwen').locator('.agent-launch-icon-qwen')
    await expect(qwenDialogIcon.locator('image')).toHaveCount(0)
    await expect(qwenDialogIcon.locator('path')).toBeAttached()
    const piDialogIcon = page.getByTestId('agent-option-pi').locator('.agent-launch-icon-pi')
    await expect(piDialogIcon.locator('image')).toHaveCount(0)
    await expect(piDialogIcon.locator('path')).toHaveCount(2)
    const qoderDialogIcon = page.getByTestId('agent-option-qoder').locator('.agent-launch-icon-qoder')
    await expect(qoderDialogIcon.locator('image')).toHaveCount(0)
    await expect(qoderDialogIcon.locator('path').first()).toBeAttached()
    await expect(qoderDialogIcon.locator('.agent-launch-icon-theme-light')).toBeVisible()
    await expect(qoderDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeHidden()
    const zshDialogIcon = page.getByTestId('agent-option-zsh').locator('.agent-launch-icon-zsh')
    await expect(zshDialogIcon.locator('image')).toHaveCount(0)
    await expect(zshDialogIcon.locator('path').first()).toBeAttached()
    await expect(zshDialogIcon.locator('.agent-launch-icon-theme-light')).toBeVisible()
    await expect(zshDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeHidden()
    await page.evaluate(() => document.body.setAttribute('data-appearance', 'dark'))
    await expect(copilotDialogIcon.locator('.agent-launch-icon-theme-light')).toBeHidden()
    await expect(copilotDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeVisible()
    await expect(qoderDialogIcon.locator('.agent-launch-icon-theme-light')).toBeHidden()
    await expect(qoderDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeVisible()
    await expect(zshDialogIcon.locator('.agent-launch-icon-theme-light')).toBeHidden()
    await expect(zshDialogIcon.locator('.agent-launch-icon-theme-dark')).toBeVisible()
    await page.evaluate(() => document.body.setAttribute('data-appearance', 'light'))
    await page.getByTestId('agent-option-qwen').click()
    await expect(page.getByTestId('agent-runtime-mode')).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByTestId('agent-option-agy').click()
    await expect(page.getByTestId('agent-runtime-mode')).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByTestId('agent-option-dsh').click()
    await expect(page.getByTestId('agent-runtime-mode')).toHaveCount(0)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByTestId('agent-option-copilot').click()
    await expect(page.getByTestId('agent-runtime-mode')).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()

    await startAgentFromOpenDialog(page, 'bash', workspaceRoot)
    const projectGroup = page.getByTestId('code-project-group').first()
    await projectGroup.hover()
    await projectGroup.getByTestId('code-project-new-agent').click({ force: true })
    const menu = page.getByTestId('code-project-new-agent-menu')
    await expect(menu).toBeVisible()
    for (const agentName of ['codex', 'claude', 'pi', 'qoder', 'qwen', 'agy', 'dsh', 'copilot', 'bash', 'zsh']) {
      await expect(page.getByTestId(`code-project-agent-launch-${agentName}`).locator(`.agent-launch-icon-${agentName}`)).toBeVisible()
    }
    for (const agentName of ['codex', 'claude', 'pi', 'qoder', 'qwen', 'agy', 'copilot']) {
      await expect(page.getByTestId(`code-project-agent-launch-terminal-${agentName}`)).toBeVisible()
      await expect(page.getByTestId(`code-project-agent-launch-chat-${agentName}`)).toHaveCount(0)
    }
    for (const agentName of ['dsh', 'bash', 'zsh']) {
      await expect(page.getByTestId(`code-project-agent-launch-terminal-${agentName}`)).toHaveCount(0)
    }

    const beforeResponse = await page.request.get('/farming/api/control/agents')
    expect(beforeResponse.ok()).toBeTruthy()
    const beforePayload = await beforeResponse.json() as { agents?: Array<{ id: string }> }
    const beforeIds = new Set((beforePayload.agents ?? []).map(agent => agent.id))
    await page.getByTestId('code-project-agent-launch-codex').click()
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/control/agents')
      if (!response.ok()) return false
      const payload = await response.json() as {
        agents?: Array<{ id: string; command?: string; runtimeBinding?: { kind?: string } }>
      }
      return (payload.agents ?? []).some(agent => (
        !beforeIds.has(agent.id)
        && agent.command === 'codex'
        && agent.runtimeBinding?.kind === 'acp'
      ))
    }).toBe(true)
  })

  test('uses Chat as the project primary action when the saved default is Chat', async ({ page, workspaceRoot }) => {
    const settingsResponse = await page.request.post('/farming/api/settings', {
      data: {
        agentLaunchProfiles: {
          codex: { homeId: 'default', runtimeMode: 'chat' },
        },
      },
    })
    expect(settingsResponse.ok()).toBeTruthy()
    await openFarming(page)
    await openNewAgentDialog(page)
    await startAgentFromOpenDialog(page, 'bash', workspaceRoot)

    const projectGroup = page.getByTestId('code-project-group').first()
    await projectGroup.hover()
    await projectGroup.getByTestId('code-project-new-agent').click({ force: true })
    const menu = page.getByTestId('code-project-new-agent-menu')
    await expect(menu).toBeVisible()
    await expect(page.getByTestId('code-project-agent-launch-terminal-codex'))
      .toHaveAttribute('aria-label', 'Codex · Terminal')

    const beforeResponse = await page.request.get('/farming/api/control/agents')
    expect(beforeResponse.ok()).toBeTruthy()
    const beforePayload = await beforeResponse.json() as { agents?: Array<{ id: string }> }
    const beforeIds = new Set((beforePayload.agents ?? []).map(agent => agent.id))
    await page.getByTestId('code-project-agent-launch-codex').click()
    await expect.poll(async () => {
      const response = await page.request.get('/farming/api/control/agents')
      if (!response.ok()) return false
      const payload = await response.json() as {
        agents?: Array<{ id: string; command?: string; runtimeBinding?: { kind?: string } }>
      }
      return (payload.agents ?? []).some(agent => (
        !beforeIds.has(agent.id)
        && agent.command === 'codex'
        && agent.runtimeBinding?.kind === 'acp'
      ))
    }).toBe(true)
  })
})
