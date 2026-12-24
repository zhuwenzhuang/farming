import { expect, openFarming, test } from './fixtures'

test('History shows a continuous timeline with expandable project filter, previews without a writer, and keeps drafts on conflict', async ({ page }, testInfo) => {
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
    ['delta', '整理部署文档', 3600],
    ['omega', '优化日志过滤', 4200],
    ['zeta', '完善测试夹具', 4800],
  ].map(([project, title, minutes], i) => ({
    provider: i === 2 || i === 4 ? 'claude' : 'codex',
    providerName: i === 2 || i === 4 ? 'Claude Code' : 'Codex',
    providerHomeId: 'default', capabilities: ['resume'],
    model: i === 2 || i === 4 ? 'sonnet' : 'gpt-5.5', effort: 'high',
    id: `019b04ab-fd51-7101-8550-50ec198fa1b${i.toString(16)}`, title,
    workspace: `/workspace/${project}`, updatedAt: new Date(Date.now() - Number(minutes) * 60000).toISOString(),
  }))
  const otherSession = {
    provider: 'codex', providerName: 'Codex', providerHomeId: 'default', capabilities: ['resume'],
    model: 'gpt-5.5', effort: 'high',
    id: '019b04ab-fd51-7101-8550-50ec198fa1ff', title: '临时验证脚本',
    workspace: '/tmp/farming-live-verify-demo', updatedAt: new Date(Date.now() - 5400 * 60000).toISOString(),
  }
  const allSessions = [...sessions, otherSession]
  const projects = [
    { id: '/workspace/farming', updatedAt: Date.parse(sessions[0]!.updatedAt), count: 4 },
    { id: '/workspace/atlas', updatedAt: Date.parse(sessions[1]!.updatedAt), count: 3 },
    { id: '/workspace/notebook', updatedAt: Date.parse(sessions[7]!.updatedAt), count: 1 },
    { id: '/workspace/tools/atlas', updatedAt: Date.parse(sessions[8]!.updatedAt), count: 1 },
    { id: '/workspace/delta', updatedAt: Date.parse(sessions[9]!.updatedAt), count: 1 },
    { id: '/workspace/omega', updatedAt: Date.parse(sessions[10]!.updatedAt), count: 1 },
    { id: '/workspace/zeta', updatedAt: Date.parse(sessions[11]!.updatedAt), count: 1 },
    { id: '/tmp/farming-live-verify-demo', updatedAt: Date.parse(otherSession.updatedAt), count: 1, other: true },
  ]
  await page.routeWebSocket(/\/ws(?:\?|$)/, ws => {
    const server = ws.connectToServer()
    server.onMessage(msg => {
      if (typeof msg === 'string') {
        try {
          const parsed = JSON.parse(msg) as {
            type?: string
            state?: { taskHistory?: unknown[] }
          }
          if ((parsed.type === 'state' || parsed.type === 'state-delta') && parsed.state && Array.isArray(parsed.state.taskHistory)) {
            ws.send(JSON.stringify({ ...parsed, state: { ...parsed.state, taskHistory: [] } }))
            return
          }
        } catch {}
      }
      ws.send(msg)
    })
    ws.onMessage(msg => server.send(msg))
  })
  await page.route(/\/api\/agent-sessions\?/, route => {
    const url = new URL(route.request().url())
    const project = url.searchParams.get('project')
    const filtered = project ? allSessions.filter(s => s.workspace === project) : allSessions
    return route.fulfill({ json: { sessions: filtered, total: filtered.length, hasMore: false, nextCursor: '', projects } })
  })
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/transcript\?/, route => route.fulfill({ json: {
    ...sessions[0], sessionId: sessions[0]!.id, format: 'turns', transcript: { turns: [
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

  // Timeline shows sessions chronologically without collapsed project accordions.
  const allBtn = page.getByTestId('code-history-all')
  await expect(allBtn).toHaveAttribute('aria-pressed', 'true')
  const cards = page.getByTestId('code-session-history-card')
  await expect(cards.first()).toContainText('优化终端滚动体验')
  await expect(cards.nth(1)).toContainText('排查首页加载缓慢的问题')
  await expect(cards.nth(2)).toContainText('Claude Code')
  // Duplicate project names disambiguate cleanly; temporary directories are tucked under Other directories.
  const filter = page.getByTestId('code-history-project-filter')
  await expect(filter.getByTestId('code-history-project')).toHaveText(['farming', 'workspace/atlas', 'notebook', 'tools/atlas', 'delta'])
  await expect(filter).not.toContainText('farming-live-verify-demo')
  // Resume UUIDs do not clutter the default timeline subtitle.
  await expect(page.getByTestId('code-history-resume-id')).toHaveCount(0)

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

  // Expanding the filter wraps remaining primary projects and exposes Other directories.
  await page.getByTestId('code-history-projects-expand').click()
  await expect(filter.getByTestId('code-history-project')).toHaveCount(7)
  const otherToggle = page.getByTestId('code-history-other-projects-toggle')
  await expect(otherToggle).toContainText('其他目录 (1)')
  await otherToggle.click()
  await expect(page.getByTestId('code-history-other-projects-list')).toContainText('farming-live-verify-demo')
  // Selecting an Other directory filters to it, auto-collapses, and pins the selected chip next to All.
  await page.getByTestId('code-history-other-projects-list').getByTestId('code-history-project').first().click()
  await expect(page.getByTestId('code-history-projects-expand')).toHaveAttribute('aria-expanded', 'false')
  await expect(filter.getByTestId('code-history-project').first()).toHaveAttribute('aria-pressed', 'true')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toContainText('临时验证脚本')

  // Filter to farming project.
  await filter.getByTestId('code-history-project').filter({ hasText: /^farming$/ }).click()
  await expect(cards).toHaveCount(4)

  // Open first session preview without resuming.
  await cards.first().getByTestId('code-session-history-primary').click()
  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('继续跟随最新输出')
  await expect(preview.getByTestId('code-history-preview-context')).toHaveCount(0)
  await expect(preview.getByTestId('code-history-preview-readonly-badge')).toHaveCount(0)
  await expect(preview.getByTestId('code-agent-transcript-scroll')).toBeVisible()
  await expect(preview.locator('header')).toHaveCount(0)
  await expect(preview.getByTestId('code-session-curation')).toHaveCount(0)
  await expect(preview.getByTestId('code-session-details')).toHaveCount(0)
  await expect(preview.getByTestId('code-history-preview-share')).toHaveCount(0)
  await expect(preview.getByTestId('code-terminal-mode-toggle').locator('button')).toHaveCount(1)
  await expect(preview.getByTestId('code-chat-width-toggle')).toBeVisible()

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
  await page.getByTestId('code-nav-history').click()
  await expect(cards).toHaveCount(4)
  await cards.first().getByTestId('code-session-history-primary').click()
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
  await preview.getByText('释放后自动发送').click()
  await expect(preview.getByText('取消等待')).toBeVisible()
  await capture('waiting')
  await preview.getByText('取消等待').click()
  await expect(input).toContainText('再检查一下移动端的表现。')
  await input.press('Enter')
  await expect(preview.getByTestId('code-history-occupied')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(send).toBeInViewport()
  await expect(preview.getByTestId('code-history-occupied')).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('occupied-mobile.png'), animations: 'disabled' })
  await page.getByTestId('code-mobile-more').click()
  await expect(page.getByTestId('code-options-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('code-options-menu')).toHaveCount(0)
  await page.getByTestId('code-mobile-back').click()
  // Mobile History hides the redundant panel heading beneath the mobile topbar.
  await expect(page.locator('.code-history-panel-header .code-side-view-heading')).toBeHidden()
  await allBtn.click()
  await expect(cards.filter({ hasText: '检查构建脚本' })).toHaveCount(1)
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
  for (const provider of providers) {
    const config = page.waitForResponse(response => response.url().includes('/api/history-composer?provider=' + provider + '&'))
    await page.getByTestId('code-session-history-primary').filter({ hasText: 'Session ' + provider }).click()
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
    await page.getByTestId('code-nav-history').click()
  }
  expect(mutations).toBe(0)
})

test('history project filter opens Other directories in one click when all primary projects already fit', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 })
  const now = Date.now()
  const sessions = [
    { id: 's-1', provider: 'codex', providerName: 'Codex', providerHomeId: 'default', workspace: '/Users/dev/git/farming', title: 'Farming 主线', updatedAt: new Date(now - 60_000).toISOString() },
    { id: 's-2', provider: 'codex', providerName: 'Codex', providerHomeId: 'default', workspace: '/Users/dev/git/odps-cleanroom', title: 'Cleanroom 排查', updatedAt: new Date(now - 120_000).toISOString() },
    { id: 's-3', provider: 'codex', providerName: 'Codex', providerHomeId: 'default', workspace: '/Users/dev/.farming-release-e2e-real-codex-52203', title: '临时发布验证', updatedAt: new Date(now - 180_000).toISOString() },
    { id: 's-4', provider: 'codex', providerName: 'Codex', providerHomeId: 'default', workspace: '/Users/dev/.orca/bots/xxx', title: '其他隐藏目录', updatedAt: new Date(now - 240_000).toISOString() },
  ]
  const projects = sessions.map(item => ({
    id: item.workspace,
    updatedAt: Date.parse(item.updatedAt),
    other: item.workspace.includes('/.'),
  }))
  await page.route(/\/api\/agent-sessions\?/, route => {
    const url = new URL(route.request().url())
    const project = url.searchParams.get('project') || ''
    const filtered = project ? sessions.filter(s => s.workspace === project) : sessions
    return route.fulfill({ json: { sessions: filtered, projects, total: filtered.length, hasMore: false, nextCursor: '' } })
  })
  await page.route(/\/api\/history(?:\?|$)/, route => route.fulfill({ json: { history: [] } }))

  await openFarming(page)
  await page.getByTestId('code-nav-history').click()

  const filter = page.getByTestId('code-history-project-filter')
  await expect(filter.getByTestId('code-history-projects-expand')).toHaveCount(0)
  const otherToggle = filter.getByTestId('code-history-other-projects-toggle')
  await expect(otherToggle).toContainText(/其他目录 \(\d+\)|Other directories \(\d+\)/)
  await otherToggle.click()
  await expect(filter.getByTestId('code-history-other-projects-list')).toContainText('.farming-release-e2e-real-codex-52203')
  await expect(filter.getByTestId('code-history-other-projects-list')).toContainText('xxx')
})
