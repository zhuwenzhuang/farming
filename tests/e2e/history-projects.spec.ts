import { expect, openFarming, test } from './fixtures'

test('History groups recent projects, previews without a writer and keeps the transcript on conflict', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const settings = await page.request.post('/farming/api/settings', { data: { language: 'zh', instanceName: 'Farming demo' } })
  expect(settings.ok()).toBeTruthy()
  const sessions = [
    ['farming', '优化终端滚动体验', 3],
    ['atlas', '排查首页加载缓慢的问题', 18],
    ['farming', '适配移动端的会话列表', 42],
    ['farming', '恢复编辑器上次打开的文件', 126],
    ['atlas', '拆分地图组件的资源包', 245],
    ['atlas', '调整深色模式下的地图标注', 480],
    ['farming', '修复分屏切换时的焦点丢失', 820],
    ['notebook', '支持 Markdown 表格', 1500],
    ['tools/atlas', '检查构建脚本', 3000],
  ].map(([project, title, minutes], i) => ({
    provider: i === 2 || i === 4 ? 'claude' : 'codex',
    providerName: i === 2 || i === 4 ? 'Claude Code' : 'Codex',
    providerHomeId: 'default', capabilities: ['resume'],
    model: i === 2 || i === 4 ? 'sonnet' : 'gpt-5.5', effort: 'high',
    id: `019b04ab-fd51-7101-8550-50ec198fa1b${i}`, title,
    workspace: `/workspace/${project}`, updatedAt: new Date(Date.now() - Number(minutes) * 60000).toISOString(),
  }))
  await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({ json: { sessions, total: sessions.length } }))
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/transcript\?/, route => route.fulfill({ json: {
    ...sessions[0], sessionId: sessions[0].id, format: 'turns', transcript: { turns: [
      { id: '1', userMessage: '终端持续输出的时候，我往上翻日志，为什么总是跳回底部？',
        finalMessage: '新日志到达时，终端会自动滚到底部，打断你正在看的内容。可以让自动跟随只在视图已经停在底部时生效。' },
      { id: '2', userMessage: '可以。再加一个回到底部的按钮。', finalMessage: '向上滚动时保留当前阅读位置。点击 **回到底部** 后，终端会继续跟随最新输出。' },
    ] },
  } }))
  let resumes = 0
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, route => {
    resumes++
    return route.fulfill({ status: 400, json: { sessionIssue: 'session_external_writer', canPreview: true, error: 'writer conflict' } })
  })
  await openFarming(page)
  await page.getByTestId('code-nav-history').click()
  // Persisted task runs can sort ahead of the fixture's provider sessions.
  const projects = page.getByTestId('code-history-project')
  const groups = projects.filter({ has: page.locator('.code-history-project-path', { hasText: /^\/workspace\// }) })
  await expect(groups.locator('.code-history-project-heading strong')).toHaveText(['farming', 'atlas', 'notebook', 'atlas'])
  await expect(projects.locator('.code-history-project-heading[aria-expanded=true]')).toHaveCount(2)
  const first = groups.first()
  const toggle = first.locator('.code-history-project-heading')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await expect(first.getByTestId('code-session-history-primary')).toHaveCount(3)
  await expect(first).toContainText('Claude Code')
  await expect(groups.nth(2).getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  const capture = async (name: string) => {
    await page.mouse.move(1, 1)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.body.dataset.appearance = value
        document.documentElement.dataset.appearance = value
      }, theme)
      await page.evaluate(() => document.fonts.ready)
      const shot = await page.screenshot({ path: testInfo.outputPath(`${name}-${theme}.png`), animations: 'disabled' })
      expect([shot.readUInt32BE(16), shot.readUInt32BE(20)]).toEqual([1360, 860])
    }
  }
  await capture('projects')
  await first.getByTestId('code-history-project-more').click()
  await expect(first.getByTestId('code-session-history-primary')).toHaveCount(4)
  await first.getByTestId('code-session-history-primary').first().click()
  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('继续跟随最新输出')
  await expect(preview.getByTestId('code-history-preview-readonly-badge')).toHaveCount(0)
  await expect(preview.getByTestId('code-agent-transcript-scroll')).toBeVisible()
  await expect(preview.locator('header')).toHaveCount(0)
  await expect(preview.getByTestId('code-session-curation')).toHaveCount(0)
  await expect(preview.getByTestId('code-history-preview-share')).toHaveCount(0)
  const mode = preview.getByTestId('code-acp-mode')
  const model = preview.getByTestId('code-acp-model-picker')
  await expect(mode).toHaveAttribute('data-acp-value', 'agent')
  await expect(model).toHaveAttribute('data-agent-model-preset', 'gpt-5.5:high')
  await preview.getByTestId('code-acp-composer-add').click()
  await expect(preview.getByTestId('code-acp-composer-attach-file')).toBeVisible()
  await page.keyboard.press('Escape')
  const input = preview.getByTestId('code-acp-composer-input')
  const send = preview.getByTestId('code-acp-composer-send')
  await expect(input).toBeEditable()
  await expect(send).toBeDisabled()
  await input.fill('   ')
  await input.press('Enter')
  await expect(send).toBeDisabled()
  await input.fill('再检查一下移动端的表现。')
  await expect(send).toBeInViewport()
  await capture('draft')
  await mode.click()
  await preview.getByTestId('code-acp-mode-menu').getByText('只读', { exact: true }).click()
  expect(resumes).toBe(0)
  await preview.getByTestId('code-history-preview-back').click()
  await expect(first.getByTestId('code-session-history-primary')).toHaveCount(4)
  await first.getByTestId('code-session-history-primary').first().click()
  await expect(mode).toHaveAttribute('data-acp-value', 'read-only')
  await expect(input).toContainText('再检查一下移动端的表现。')
  expect(resumes).toBe(0)
  await input.press('Enter')
  await expect(preview.getByTestId('code-history-occupied')).toContainText('其他客户端正在使用此会话')
  await expect(input).toContainText('再检查一下移动端的表现。')
  await expect(input).toBeEditable()
  await expect(preview).toContainText('继续跟随最新输出')
  await expect(send).toBeEnabled()
  expect(resumes).toBe(1)
  await capture('occupied')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(send).toBeInViewport()
  await expect(preview.getByTestId('code-history-occupied')).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('occupied-mobile.png'), animations: 'disabled' })
  await page.getByTestId('code-mobile-more').click()
  await expect(preview.getByTestId('code-session-curation')).toBeVisible()
  await page.getByTestId('code-mobile-more').click()
  await expect(preview.getByTestId('code-session-curation')).toHaveCount(0)
  await page.getByTestId('code-mobile-back').click()
  await expect(first).toBeVisible()
  await groups.nth(3).locator('.code-history-project-heading').click()
  await expect(groups.nth(3)).toContainText('检查构建脚本')
})

test('History uses each provider’s own model and permission settings without starting it', async ({ page }) => {
  const providers = ['claude', 'pi', 'opencode', 'qoder', 'qwen', 'agy', 'dsh', 'copilot']
  const sessions = providers.map((provider, i) => ({
    provider, providerHomeId: 'default', id: 'saved-' + provider, title: 'Session ' + provider,
    cwd: '/workspace/project', workspace: '/workspace/project', model: provider + '-model', effort: 'high',
    updatedAt: new Date(Date.now() - i * 60000).toISOString(), capabilities: ['resume'],
  }))
  await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({ json: { sessions, total: sessions.length } }))
  await page.route(/\/api\/agent-sessions\/[^/]+\/saved-[^/]+\/transcript\?/, route => {
    const provider = new URL(route.request().url()).pathname.split('/').at(-3)
    return route.fulfill({ json: { provider, providerHomeId: 'default', sessionId: 'saved-' + provider,
      format: 'turns', transcript: { turns: [{ id: '1', userMessage: 'Hello', finalMessage: 'Saved answer' }] } } })
  })
  await page.route(/\/api\/claude\/models\?/, route => route.fulfill({ json: { catalog: [
    { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' },
  ] } }))
  let mutations = 0
  page.on('request', request => {
    if (request.method() !== 'GET' && /\/(resume|acp-session)$/.test(request.url())) mutations++
  })
  await openFarming(page)
  await page.getByTestId('code-nav-history').click()
  const group = page.getByTestId('code-history-project').filter({ hasText: '/workspace/project' })
  const heading = group.locator('.code-history-project-heading')
  await expect(heading).toBeVisible()
  if (await heading.getAttribute('aria-expanded') === 'false') await heading.click()
  await group.getByTestId('code-history-project-more').click()
  for (const provider of providers) {
    const config = page.waitForResponse(response => response.url().includes('/api/history-composer?provider=' + provider + '&'))
    await group.getByTestId('code-session-history-primary').filter({ hasText: 'Session ' + provider }).click()
    const response = await config
    expect(response.ok(), provider).toBeTruthy()
    const defaults = await response.json()
    const preview = page.getByTestId('code-history-session-preview')
    const model = preview.getByTestId('code-acp-model-picker')
    const mode = preview.getByTestId('code-acp-mode')
    await expect(model).toHaveAttribute('data-agent-model-preset', provider + '-model:high')
    await expect(mode).toHaveAttribute('data-acp-value', defaults.mode || 'inherit')
    if (provider === 'claude') {
      await mode.click()
      await preview.getByTestId('code-acp-mode-menu').getByRole('menuitemradio').filter({ hasText: /接受编辑|Accept edits/i }).click()
      await expect(mode).toHaveAttribute('data-acp-value', 'acceptEdits')
      await model.click()
      await preview.getByTestId('code-acp-model-submenu-trigger').click()
      await preview.getByTestId('code-acp-model-submenu').getByText('Opus').click()
      await expect(model).toHaveAttribute('data-agent-model-preset', 'opus:')
    }
    await preview.getByTestId('code-history-preview-back').click()
  }
  expect(mutations).toBe(0)
})
