import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Page, Route } from '@playwright/test'
import { encodeResumedProviderSessionSource } from '../../shared/provider-session-identity'
import { expect, interceptWorkspaceRequests, openFarming, test } from './fixtures'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(accept => { resolve = accept })
  return { promise, resolve }
}
type Entry = 'search' | 'history'
async function setup(page: Page, workspaceRoot: string, count = 30, provider = 'codex') {
  const root = path.join(workspaceRoot, 'example-project')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'prior.md'), '# Previous file\nPRIOR_FILE_CONTENT\n')
  const sessions = Array.from({ length: count }, (_, i) => ({
    provider, providerName: provider === 'codex' ? 'Codex' : provider, providerHomeId: 'default', capabilities: ['resume'],
    id: `opening-session-${i}`, title: `Session example ${String(i).padStart(2, '0')}`,
    cwd: root, workspace: root, updatedAt: new Date(Date.UTC(2026, 0, 1) - i * 60000).toISOString(),
  }))
  await page.route(/\/api\/agent-sessions\?(.*)$/, route => route.fulfill({ json: { sessions, total: sessions.length } }))
  await page.route(/\/api\/agent-sessions\/search(?:\?.*)?$/, route => route.fulfill({ json: { sessions } }))
  await page.route(/\/api\/agent-sessions\/codex\/opening-session-\d+\/transcript\?/, route => route.fulfill({ json: {
    provider, providerHomeId: 'default', sessionId: new URL(route.request().url()).pathname.split('/').at(-2),
    format: 'turns', transcript: { turns: [{ id: '1', userMessage: 'Saved question', finalMessage: 'Saved answer' }] },
  } }))
  const agents: string[] = []
  const createAgent = async (command = 'bash', chat = false) => {
    const response = await page.request.post('/farming/api/control/agents', { data: { command, workspace: root, ...(chat ? { agentRuntimeMode: 'chat' } : {}) } })
    if (!response.ok()) {
      const body = await response.text().catch(() => '(unreadable body)')
      throw new Error(`Agent creation failed (${response.status()}): ${body}`)
    }
    const body = await response.json() as { agentId: string }
    agents.push(body.agentId)
    return body.agentId
  }
  await openFarming(page)
  expect((await page.request.post('/farming/api/projects/mount', { data: { workspace: root } })).ok()).toBeTruthy()
  return { root, sessions, createAgent, cleanup: async () => {
    await page.unrouteAll({ behavior: 'wait' })
    for (const id of agents) await page.request.delete(`/farming/api/control/agents/${encodeURIComponent(id)}`)
  } }
}
async function openSource(page: Page, entry: Entry) {
  if (await page.getByTestId('code-mobile-menu').isVisible()) await page.getByTestId('code-mobile-menu').click()
  await page.getByTestId(entry === 'search' ? 'code-nav-search' : 'code-nav-history').click()
  if (entry === 'search') {
    await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).fill('example')
    await page.getByTestId('code-search-filter-sessions').click()
    await expect(page.getByTestId('code-session-search-result')).toHaveCount(30)
  } else {
    await page.getByRole('searchbox', { name: 'Search history' }).fill('example')
    await expect(page.getByTestId('code-session-history-primary')).toHaveCount(12)
    await page.getByRole('button', { name: 'Next page', exact: true }).click()
    await expect(page.getByTestId('code-history-page-status')).toContainText('2 / 3')
  }
}
function row(page: Page, entry: Entry, index: number) {
  return page.getByTestId(entry === 'search' ? 'code-session-search-result' : 'code-session-history-primary').nth(index)
}
async function assertSource(page: Page, entry: Entry) {
  const input = entry === 'search' ? page.getByRole('combobox', { name: 'Search projects, agents, or files' }) : page.getByRole('searchbox', { name: 'Search history' })
  await expect(input).toHaveValue('example')
  if (entry === 'search') await expect(page.getByTestId('code-search-filter-sessions')).toHaveAttribute('aria-pressed', 'true')
  else await expect(page.getByTestId('code-history-page-status')).toContainText('2 / 3')
}

for (const automatic of [false, true]) {
  test(`Codex writer rejection in History preserves the draft and sends once after release through the server (${automatic ? 'wait' : 'manual'})`, async ({ page }, testInfo) => {
    await verifyWriterRelease(page, testInfo.outputPath(), automatic)
  })
}

async function verifyWriterRelease(page: Page, output: string, automatic: boolean) {
  test.skip(process.env.FARMING_E2E_REAL_CODEX === '1' || process.env.FARMING_E2E_REAL_AGY === '1', 'Requires the test ACP adapter')
  const sessionId = randomUUID()
  const home = path.join(output, 'writer-home')
  const cwd = path.join(output, 'example-project')
  const marker = path.join(cwd, '.fake-acp-active-writer')
  const homeId = automatic ? 'writer-wait' : 'writer-test'
  const url = `/farming/api/agent-sessions/codex/${sessionId}`
  const { settings } = await (await page.request.get('/farming/api/settings')).json()
  const { language, agentHomes } = settings
  let agentId = ''
  try {
    fs.mkdirSync(cwd, { recursive: true })
    fs.writeFileSync(marker, '')
    fs.writeFileSync(path.join(cwd, '.fake-acp-permission-modes'), '')
    fs.writeFileSync(path.join(cwd, '.fake-acp-model-matrix'), '')
    const reasoningLevels = ['medium', 'high'].map(value => ({ value, label: value }))
    await page.route(/\/api\/codex\/models\?/, route => route.fulfill({ json: { catalog: [
      { value: 'gpt-5.5', label: 'GPT-5.5', reasoningLevels },
      { value: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', reasoningLevels },
    ] } }))
    fs.mkdirSync(path.join(home, 'sessions'), { recursive: true })
    const timestamp = new Date().toISOString()
    fs.writeFileSync(path.join(home, 'sessions', `rollout-${sessionId}.jsonl`), [
      { type: 'session_meta', payload: { id: sessionId, cwd, timestamp } },
      { type: 'turn_context', payload: { model: 'gpt-5.5', effort: 'high' } },
      { type: 'event_msg', payload: { type: 'user_message', message: '检查历史会话' } },
      { type: 'event_msg', payload: { type: 'agent_message', message: '上次保存的回答' } },
    ].map(row => JSON.stringify({ timestamp, ...row })).join('\n') + '\n')
    const configured = await page.request.post('/farming/api/settings', { data: {
      language: 'zh', agentHomes: { ...agentHomes, codex: [...agentHomes.codex, { id: homeId, path: home }] },
    } })
    expect(configured.ok(), await configured.text()).toBeTruthy()
    // The inventory refresh is asynchronous across Home changes. Pin only the
    // listing for the second case. Reads, resume and sends use the real server.
    if (automatic) await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({ json: {
      sessions: [{ provider: 'codex', providerName: 'Codex', providerHomeId: homeId, capabilities: ['resume'],
        id: sessionId, title: '检查历史会话', model: 'gpt-5.5', effort: 'high', cwd, workspace: cwd, updatedAt: timestamp }], total: 1,
    } }))
    const prompts: Array<{ agentId: string; message: string }> = []
    page.on('websocket', socket => socket.on('framesent', frame => {
      const data = JSON.parse(String(frame.payload))
      if (data.type === 'composer-input') prompts.push(data)
    }))
    let attempts = 0
    page.on('request', request => { if (request.url().endsWith(url + '/resume')) attempts++ })
    await openFarming(page)
    await page.getByTestId('code-nav-history').click()
    const card = page.locator(`[data-testid="code-session-history-card"][data-session-handle*="${sessionId}"]`)
    await expect(card).toBeVisible({ timeout: 10000 })
    await card.getByTestId('code-session-history-primary').click({ timeout: 10000 })
    const preview = page.getByTestId('code-history-session-preview')
    await expect(preview).toContainText('上次保存的回答')
    const input = preview.getByTestId('code-acp-composer-input')
    const send = preview.getByTestId('code-acp-composer-send')
    const mode = preview.getByTestId('code-acp-mode')
    const model = preview.getByTestId('code-acp-model-picker')
    await expect(mode).toHaveAttribute('data-acp-value', 'agent')
    await mode.click()
    await preview.getByTestId('code-acp-mode-menu').getByText('只读', { exact: true }).click()
    await model.click()
    await preview.getByTestId('code-model-matrix-cell-luna-medium').click({ timeout: 5000 })
    await input.fill('请继续检查')
    if (automatic) {
      const append = (rows: unknown[]) => fs.appendFileSync(path.join(home, 'sessions', `rollout-${sessionId}.jsonl`),
        rows.map(payload => JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload })).join('\n') + '\n')
      append([
        { type: 'task_complete' },
        { type: 'task_started', turn_id: 'next' },
        { type: 'user_message', message: '来自外部的请求' },
        { type: 'agent_message', phase: 'commentary', message: '外部进度一' },
      ])
      await expect(preview.getByText('外部进度一', { exact: true })).toBeVisible()
      append([{ type: 'agent_message', phase: 'commentary', message: '外部进度二' }])
      await expect(preview.getByText('外部进度二', { exact: true })).toBeVisible()
      await expect(preview.getByText('外部进度一', { exact: true })).toHaveCount(1)
      await expect(input).toContainText('请继续检查')
    }
    expect(attempts).toBe(0)
    await input.press('Enter')
    await expect(preview.getByTestId('code-history-occupied')).toContainText('其他客户端正在使用此会话')
    await expect(page.getByTestId('code-history-new-task')).toHaveCount(0)
    await expect(input).toContainText('请继续检查')
    await expect(mode).toHaveAttribute('data-acp-value', 'read-only')
    await expect(model).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-luna:medium')
    expect(prompts).toHaveLength(0)
    await input.fill('继续检查移动端')
    const status = await page.request.get(`${url}/resume-status?providerHomeId=${homeId}`)
    expect(await status.json()).toMatchObject({ state: 'failed', sessionIssue: 'session_external_writer', canPreview: true })
    await expect(preview).toContainText('上次保存的回答')
    if (automatic) {
      await preview.getByText('释放后自动发送').click()
      await preview.getByText('取消等待').click()
      await expect(input).toContainText('继续检查移动端')
      await input.press('Enter')
      await expect(preview.getByTestId('code-history-occupied')).toBeVisible()
      await preview.getByText('释放后自动发送').click()
      await expect(preview.getByText('取消等待')).toBeVisible()
      expect(prompts).toHaveLength(0)
    }
    fs.unlinkSync(marker)
    const [resumed] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith(url + '/resume')),
      automatic ? Promise.resolve() : send.click(),
    ])
    expect(resumed.ok(), await resumed.text()).toBeTruthy()
    agentId = (await resumed.json()).agentId
    expect(agentId).toBeTruthy()
    await expect(page.getByTestId('code-acp-composer-input')).toBeVisible()
    await expect(preview).toHaveCount(0)
    await expect(page.getByTestId('code-acp-mode')).toHaveAttribute('data-acp-value', 'read-only')
    await expect(page.getByTestId('code-acp-model-picker')).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-luna:medium')
    await expect(page.getByTestId('code-acp-permission-request')).toHaveCount(0)
    await expect(page.getByText('ACP reply', { exact: true })).toBeVisible()
    await expect.poll(() => prompts.length).toBe(1)
    expect(prompts[0]).toMatchObject({ agentId, message: '继续检查移动端' })
    expect(attempts).toBe(automatic ? 3 : 2)

    // Returning to History and clicking the already-open Session jumps directly
    // to the live read-only Agent without opening a stale offline preview.
    await page.getByTestId('code-nav-history').click()
    await expect(card).toBeVisible({ timeout: 10000 })
    await card.getByTestId('code-session-history-primary').click({ timeout: 10000 })
    await expect(preview).toHaveCount(0)
    await expect(page.getByTestId('code-acp-mode')).toHaveAttribute('data-acp-value', 'read-only')
    await page.getByTestId('code-acp-composer-input').fill('再次检查')
    await page.getByTestId('code-acp-composer-send').click()
    await expect.poll(() => prompts.length).toBe(2)
    expect(prompts[1]).toMatchObject({ agentId, message: '再次检查' })
    expect(attempts).toBe(automatic ? 3 : 2)
  } finally {
    if (agentId) await page.request.delete(`/farming/api/control/agents/${encodeURIComponent(agentId)}`)
    await page.request.post('/farming/api/settings', { data: { language, agentHomes } })
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`writer conflict offers read-only history and explicit reconnect in ${appearance}`, async ({ page, workspaceRoot }) => {
    await page.setViewportSize(appearance === 'paper' ? { width: 390, height: 844 } : { width: 1360, height: 800 })
    const f = await setup(page, workspaceRoot)
    const agentId = await f.createAgent()
    let posts = 0
    let reads = 0
    let target = ''
    const late = deferred<void>()
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
      const url = route.request().url()
      expect(route.request().method()).toBe('POST')
      if (!target) target = url.slice(0, -'/resume'.length)
      expect(url).toBe(target + '/resume')
      posts++
      if (posts === 1) await route.fulfill({ status: 400, json: {
        sessionIssue: 'session_external_writer', canPreview: true, error: 'Technical writer diagnostic',
      } })
      else await route.fulfill({ json: { agentId, projectWorkspaces: [f.root] } })
    })
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/transcript\?/, async route => {
      expect(route.request().method()).toBe('GET')
      expect(route.request().url().split('?')[0]).toBe(target + '/transcript')
      const attempt = ++reads
      if (attempt === 1) await late.promise
      await route.fulfill({ json: {
        provider: 'codex', providerHomeId: 'default', sessionId: target.split('/').at(-1),
        followRevision: String(attempt), format: 'turns', transcript: { turns: [{
          id: '1', userMessage: attempt === 1 ? 'Late read' : 'Saved question',
          finalMessage: attempt >= 3 ? 'Updated answer' : 'Saved answer',
        }] },
      } })
    })
    try {
      await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
      await page.evaluate(value => { document.documentElement.dataset.appearance = value; document.body.dataset.appearance = value }, appearance)
      await openSource(page, 'search')
      await row(page, 'search', 0).click()
      const opening = page.getByTestId('code-agent-opening')
      await expect(opening.getByRole('alert')).toContainText('Another client is using this session')
      await expect(opening.getByText('Technical writer diagnostic')).not.toBeVisible()
      const view = opening.getByRole('button', { name: 'View read-only history' })
      await expect(view).toBeInViewport()
      await expect(opening.getByRole('button', { name: 'Reconnect' })).toBeInViewport()
      await test.info().attach(`writer-conflict-${appearance}`, {
        body: await opening.screenshot({ mask: [opening.locator('.code-agent-opening-identity').first()] }), contentType: 'image/png',
      })
      await view.click()
      await expect.poll(() => reads).toBe(1)
      await page.keyboard.press('Escape')
      await expect(view).toBeVisible()
      await view.click()
      const preview = page.getByTestId('code-history-session-preview')
      await expect(preview).toContainText('Saved question')
      late.resolve()
      await expect(preview).not.toContainText('Late read')
      await expect(preview.getByTestId('code-history-preview-readonly-badge')).toBeVisible()
      await expect(preview).toContainText('Updated answer')
      await expect(preview.getByTestId('code-acp-composer-input')).toHaveCount(0)
      expect(posts).toBe(1)
      await preview.getByRole('button', { name: 'Reconnect' }).click()
      await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
      expect(posts).toBe(2)
    } finally { late.resolve(); await f.cleanup() }
  })

  for (const entry of ['search', 'history'] as const) {
    test(`${entry} opens from a file, deduplicates return/reopen and restores context in ${appearance}`, async ({ page, workspaceRoot }) => {
      await page.setViewportSize({ width: 1360, height: 800 })
      const f = await setup(page, workspaceRoot)
      const gate = deferred<void>()
      let requests = 0
      const agentId = await f.createAgent()
      await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
        requests++
        await gate.promise
        await route.fulfill({ json: { agentId, projectWorkspaces: [f.root] } })
      })
      try {
        await page.getByTestId('code-nav-search').click()
        await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).fill('prior.md')
        await page.getByTestId('code-global-file-search-result').click()
        await expect(page.getByTestId('code-file-markdown-preview')).toContainText('PRIOR_FILE_CONTENT')
        await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
        await page.evaluate(value => { document.documentElement.dataset.appearance = value; document.body.dataset.appearance = value }, appearance)
        await openSource(page, entry)
        const index = entry === 'search' ? 18 : 8
        const selected = row(page, entry, index)
        await selected.scrollIntoViewIfNeeded()
        const title = entry === 'search' ? await selected.locator('strong').textContent()
          : await page.getByTestId('code-session-history-card').nth(index).locator('.code-history-card-title').textContent()
        const scroll = await page.getByTestId('code-side-view-panel').evaluate(element => element.scrollTop)
        // Search Enter uses the combobox selection; History Enter activates its native button.
        if (entry === 'history') {
          await selected.focus()
          await selected.press('Enter')
          const preview = page.getByTestId('code-history-session-preview')
          await expect(preview.getByTestId('code-agent-work-pane')).toHaveAttribute('aria-label', title || '')
          await expect(preview).toContainText('Saved answer')
          const draft = preview.getByTestId('code-acp-composer-input')
          const send = preview.getByTestId('code-acp-composer-send')
          await draft.fill('Continue work')
          expect(requests).toBe(0)
          await send.click()
          await expect(send).toBeDisabled()
          await expect.poll(() => requests).toBe(1)
          await expect(page.getByTestId('code-file-editor')).toBeHidden()
          await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
          await test.info().attach(`history-resuming-${appearance}`, { body: await preview.screenshot(), contentType: 'image/png' })
          await page.getByTestId('code-nav-history').click()
          await assertSource(page, entry)
          await expect.poll(() => page.getByTestId('code-side-view-panel').evaluate(element => element.scrollTop)).toBe(scroll)
          await selected.click()
          await expect(draft).toContainText('Continue work')
          await send.click()
          await expect(send).toBeDisabled()
          gate.resolve()
          // The unrelated Bash Agent in this response must never receive the draft.
          await expect(preview.getByRole('alert')).toContainText('Could not verify the original session')
          await expect(draft).toContainText('Continue work')
          expect(requests).toBe(1)
          return
        }
        await selected.click()
        const opening = page.getByTestId('code-agent-opening')
        await expect(opening).toHaveAttribute('data-phase', 'resuming')
        await expect(opening).toContainText(title || '')
        await expect(page.getByTestId('code-file-editor')).toBeHidden()
        await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
        await expect(page.getByTestId('code-main')).toHaveScreenshot(`agent-opening-${entry}-${appearance}.png`, { maxDiffPixelRatio: 0, mask: [page.locator('.code-agent-opening-identity').first()] })
        await page.getByTestId('code-agent-opening-back').click()
        await assertSource(page, entry)
        if (entry === 'search') await expect(row(page, entry, index)).toHaveAttribute('aria-selected', 'true')
        await expect.poll(() => page.getByTestId('code-side-view-panel').evaluate(element => element.scrollTop)).toBe(scroll)
        await row(page, entry, index).click()
        await expect.poll(() => requests).toBe(1)
        gate.resolve()
        await expect(opening).toHaveCount(0)
        await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
        await expect(page.getByTestId('code-agent-opening-back')).toHaveCount(0)
        await expect(page.getByTestId('code-side-view-panel')).toHaveCount(0)
        await test.info().attach(`agent-opened-${entry}-${appearance}`, {
          body: await page.getByTestId('code-main').screenshot(),
          contentType: 'image/png',
        })
        await expect(page.getByTestId('code-file-editor')).toBeHidden()
        expect(requests).toBe(1)
      } finally { gate.resolve(); await f.cleanup() }
    })
  }

  test(`known and uncertain failures stay visible and only status checks reconcile in ${appearance}`, async ({ page, workspaceRoot }) => {
    await page.setViewportSize({ width: 1360, height: 800 })
    const f = await setup(page, workspaceRoot)
    const agentId = await f.createAgent()
    let posts = 0
    let checks = 0
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
      posts++
      if (posts === 1) await route.fulfill({ status: 404, json: { error: 'Example session is unavailable' } })
      else if (posts === 2) await route.abort('connectionreset')
      else await route.fulfill({ json: { agentId, projectWorkspaces: [f.root] } })
    })
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume-status(?:\?.*)?$/, async route => {
      checks++
      await route.fulfill({ json: checks === 1 ? { state: 'pending' } : checks === 2 ? { state: 'absent' }
        : checks === 3 ? { state: 'blocked', error: 'The previous archive could not stop this Agent. Resolve it before resuming.' }
          : { state: 'failed', error: 'ACP session/load timed out after 120000ms' } })
    })
    try {
      await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
      await page.evaluate(value => { document.documentElement.dataset.appearance = value; document.body.dataset.appearance = value }, appearance)
      await openSource(page, 'search')
      await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).press('Enter')
      const opening = page.getByTestId('code-agent-opening')
      await expect(opening).toHaveAttribute('data-phase', 'failed')
      await expect(opening.getByRole('alert')).toContainText('Example session is unavailable')
      await page.clock.install()
      await page.clock.fastForward(3000)
      await expect(opening.getByRole('alert')).toBeVisible()
      await expect(page.getByTestId('code-main')).toHaveScreenshot(`agent-opening-error-${appearance}.png`, { maxDiffPixelRatio: 0, mask: [page.locator('.code-agent-opening-identity').first()] })
      await opening.getByRole('button', { name: 'Retry', exact: true }).click()
      await expect(opening.getByRole('button', { name: 'Check status' })).toBeVisible()
      await expect(opening.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0)
      for (let i = 1; i <= 4; i++) {
        await opening.getByRole('button', { name: 'Check status' }).click()
        await expect.poll(() => checks).toBe(i)
        await expect(opening).toHaveAttribute('data-phase', 'failed')
        if (i === 3) {
          await expect(opening.getByRole('alert')).toContainText('The previous archive could not stop this Agent')
          await test.info().attach(`agent-opening-blocked-${appearance}`, {
            body: await page.getByTestId('code-main').screenshot({ mask: [page.locator('.code-agent-opening-identity').first()] }),
            contentType: 'image/png',
          })
        }
      }
      expect(posts).toBe(2)
      await expect(opening.getByRole('alert')).toContainText('ACP session/load timed out after 120000ms')
      await expect(opening.getByRole('button', { name: 'Check status' })).toHaveCount(0)
      await expect(opening.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
      await test.info().attach(`agent-opening-confirmed-failure-${appearance}`, {
        body: await page.getByTestId('code-main').screenshot({ mask: [page.locator('.code-agent-opening-identity').first()] }),
        contentType: 'image/png',
      })
      await opening.getByRole('button', { name: 'Retry', exact: true }).click()
      await expect(opening).toHaveCount(0)
      expect(posts).toBe(3)
      await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    } finally { await f.cleanup() }
  })
}

test('A then B with B completing first never jumps back; leaving a request protects another page', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const a = await f.createAgent()
  const b = await f.createAgent()
  const routes: Route[] = []
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, route => { routes.push(route) })
  try {
    await openSource(page, 'search')
    await row(page, 'search', 0).click()
    await expect.poll(() => routes.length).toBe(1)
    await page.getByTestId('code-agent-opening-back').click()
    await row(page, 'search', 1).click()
    await expect.poll(() => routes.length).toBe(2)
    await routes[1].fulfill({ json: { agentId: b } })
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
    await routes[0].fulfill({ json: { agentId: a } })
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${b}"]`)).toBeVisible()
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${a}"]`)).toBeHidden()
    await page.getByTestId('code-nav-search').click()
    await row(page, 'search', 2).click()
    await expect.poll(() => routes.length).toBe(3)
    await page.getByTestId('code-nav-history').click()
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    await routes[2].fulfill({ json: { agentId: a } })
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
  } finally { for (const route of routes) await route.abort().catch(() => {}); await f.cleanup() }
})

test('HTTP before live state has a bounded wait; checking recovers without another POST', async ({ page, workspaceRoot }) => {
  let holdState = false
  const release: Array<() => void> = []
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    server.onMessage(payload => {
      const message = JSON.parse(String(payload)) as { type?: string }
      if (holdState && (message.type === 'state' || message.type === 'state-delta')) release.push(() => socket.send(payload))
      else socket.send(payload)
    })
  })
  const f = await setup(page, workspaceRoot)
  let posts = 0
  let agentId = ''
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
    posts++
    holdState = true
    agentId = await f.createAgent()
    await route.fulfill({ json: { agentId } })
  })
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume-status(?:\?.*)?$/, async route => {
    holdState = false
    for (const send of release.splice(0)) send()
    await route.fulfill({ json: { state: 'ready', agentId } })
  })
  try {
    await openSource(page, 'search')
    await page.clock.install()
    await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).press('Enter')
    const opening = page.getByTestId('code-agent-opening')
    await expect(opening).toHaveAttribute('data-phase', 'waiting')
    await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
    await page.clock.fastForward(31_000)
    await expect(opening).toHaveAttribute('data-phase', 'failed')
    await opening.getByRole('button', { name: 'Check status' }).click()
    await expect(opening).toHaveCount(0)
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    expect(posts).toBe(1)
  } finally { holdState = false; for (const send of release.splice(0)) send(); await f.cleanup() }
})

for (const entry of ['search', 'history'] as const) {
  test(`compact ${entry} activation closes navigation and Back retains the query`, async ({ page, workspaceRoot }) => {
    const f = await setup(page, workspaceRoot)
    await page.setViewportSize({ width: 900, height: 700 })
    const gate = deferred<void>()
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => { await gate.promise; await route.fulfill({ status: 404, json: { error: 'Unavailable' } }) })
    try {
      await openSource(page, entry)
      await row(page, entry, 1).click()
      if (entry === 'history') {
        await page.getByTestId('code-acp-composer-input').fill('Continue')
        await page.getByTestId('code-acp-composer-send').click()
        await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
        await page.keyboard.press('Escape')
      } else {
        await expect(page.getByTestId('code-agent-opening')).toHaveAttribute('data-phase', 'resuming')
        const back = page.getByTestId('code-agent-opening-back')
        await expect(back).toBeInViewport()
        await back.click()
      }
      await assertSource(page, entry)
    } finally { gate.resolve(); await f.cleanup() }
  })
}

test('running Agent opens from Search with mouse or Enter without a resume mutation', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const agentId = await f.createAgent()
  let posts = 0
  await page.route(/\/api\/agent-sessions\/[^/]+\/[^/]+\/resume$/, async route => { posts++; await route.abort() })
  try {
    await openSource(page, 'search')
    await page.getByTestId('code-search-filter-agents').click()
    await page.getByTestId('code-search-result').click()
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
    await page.getByTestId('code-nav-search').click()
    await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).press('Enter')
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    expect(posts).toBe(0)
  } finally { await f.cleanup() }
})

for (const issue of ['session_missing', 'session_internal']) {
  test('History keeps the draft when opening a new task after ' + issue, async ({ page, workspaceRoot }, testInfo) => {
    const f = await setup(page, workspaceRoot)
    let attempts = 0
    await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, route => {
      attempts++
      return route.fulfill({ status: 400, json: { error: 'Cannot open the saved session', sessionIssue: issue } })
    })
    try {
      await openSource(page, 'history')
      await row(page, 'history', 2).click()
      const input = page.getByTestId('code-acp-composer-input')
      await input.fill('Keep this only in the original session')
      await page.getByTestId('code-acp-composer-send').click()
      const notice = page.getByTestId('code-history-send-error')
      await expect(notice).toContainText(issue === 'session_missing' ? 'Session history was not found' : 'The provider could not restore this session')
      await notice.getByText('Error details', { exact: true }).click()
      await expect(notice.getByText('Cannot open the saved session')).toBeVisible()
      await testInfo.attach(issue, { body: await notice.screenshot(), contentType: 'image/png' })
      await notice.getByTestId('code-history-new-task').click()
      await page.getByTestId('agent-option-codex').click()
      await expect(page.getByTestId('workspace-input')).toHaveValue(f.root)
      await page.getByTestId('input-dialog-close').click()
      await expect(input).toContainText('Keep this only in the original session')
      await expect(notice).toBeVisible()
      expect(attempts).toBe(1)
    } finally { await f.cleanup() }
  })
}

test('History checks an uncertain resume without replaying a draft or reporting a writer', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const agentId = await f.createAgent()
  let posts = 0
  let checks = 0
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, route => {
    posts++
    return route.abort('connectionreset')
  })
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume-status\?/, route => {
    checks++
    return route.fulfill({ json: { state: 'ready', agentId, projectWorkspaces: [f.root] } })
  })
  try {
    await openSource(page, 'history')
    await row(page, 'history', 2).click()
    const input = page.getByTestId('code-acp-composer-input')
    const send = page.getByTestId('code-acp-composer-send')
    await input.fill('Wait for confirmation')
    await send.click()
    const notice = page.getByTestId('code-history-send-error')
    await expect(notice).toBeVisible()
    await expect(page.getByTestId('code-history-occupied')).toHaveCount(0)
    await expect(page.getByTestId('code-history-new-task')).toHaveCount(0)
    await expect(send).toBeDisabled()
    await input.fill('Edited while uncertain')
    await notice.getByRole('button').click()
    await expect(notice).toHaveCount(0)
    await expect(send).toBeEnabled()
    await expect(input).toContainText('Edited while uncertain')
    expect({ posts, checks }).toEqual({ posts: 1, checks: 1 })
  } finally { await f.cleanup() }
})

test('Escape returns from pending History and late completion cannot steal focus', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const agentId = await f.createAgent()
  const gate = deferred<void>()
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => { await gate.promise; await route.fulfill({ json: { agentId } }) })
  try {
    await openSource(page, 'history')
    const selected = row(page, 'history', 3)
    await selected.focus()
    await selected.press('Enter')
    await page.getByTestId('code-acp-composer-input').fill('Do not submit after leaving')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.getByTestId('code-acp-composer-send')).toBeDisabled()
    await page.keyboard.press('Escape')
    await assertSource(page, 'history')
    await expect(selected).toBeFocused()
    // A membership refresh can remove a historical row. A later user focus
    // decision must still win over the completed operation.
    const search = page.getByRole('searchbox', { name: 'Search history' })
    await search.focus()
    gate.resolve()
    await expect(page.getByTestId('code-history-panel')).toBeVisible()
    await expect(search).toBeFocused()
  } finally { gate.resolve(); await f.cleanup() }
})

for (const provider of ['codex', 'claude', 'opencode', 'pi', 'qwen']) {
  test(`${provider} Chat loading stays in the target pane and uses the existing transcript error/retry flow`, async ({ page, workspaceRoot }) => {
    if (provider === 'pi') {
      const availabilityResponse = await page.request.get('/farming/api/agent-extensions')
      if (!availabilityResponse.ok()) {
        throw new Error(`Provider availability read failed (${availabilityResponse.status()}): ${await availabilityResponse.text()}`)
      }
      const availability = await availabilityResponse.json() as {
        agents?: Array<{ available?: boolean; id?: string; supportsChat?: boolean }>
      }
      const pi = availability.agents?.find(agent => agent.id === 'pi')
      if (!pi) throw new Error('Provider availability did not include pi')
      if (typeof pi.available !== 'boolean' || typeof pi.supportsChat !== 'boolean') {
        throw new Error('Provider availability for pi is incomplete')
      }
      test.skip(!pi.available, 'Pi provider executable is unavailable in this environment')
      test.skip(!pi.supportsChat, 'Pi provider does not support Chat in this environment')
    }
    let sourceOverrides = 0
    // A historical Chat expects a checkpoint. A newly created empty Chat
    // deliberately suppresses checkpoint errors, so model the durable source.
    await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
      const server = socket.connectToServer()
      server.onMessage(payload => {
        const message = JSON.parse(String(payload)) as { type: string; state?: { agents?: Array<{ source?: string }> }; upserts?: Array<{ source?: string }> }
        const agents = message.type === 'state' ? message.state?.agents : message.type === 'state-delta' ? message.upserts : undefined
        for (const agent of agents || []) {
          if (agent.source === 'control-cli') {
            sourceOverrides++
            agent.source = encodeResumedProviderSessionSource(provider, 'recorded-transcript-fixture', 'default')
          }
        }
        socket.send(JSON.stringify(message))
      })
    })
    const f = await setup(page, workspaceRoot, 30, provider)
    const transcript = deferred<void>()
    let reads = 0
    let failTranscript = true
    // Install before creating the first Agent: automatic initial selection can
    // otherwise populate the transcript cache before the route exists.
    await page.route(/\/api\/agents\/[^/]+\/acp-transcript(?:\?.*)?$/, async route => {
      reads++
      await transcript.promise
      if (failTranscript) await route.fulfill({ status: 503, json: { error: 'Example transcript unavailable' } })
      else await route.continue()
    })
    const agentId = await f.createAgent(provider, true)
    await page.route(new RegExp(`/api/agent-sessions/${provider}/[^/]+/resume$`), route => route.fulfill({ json: { agentId } }))
    try {
      await openSource(page, 'search')
      await page.getByRole('combobox', { name: 'Search projects, agents, or files' }).press('Enter')
      await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
      expect(sourceOverrides).toBeGreaterThan(0)
      await expect.poll(() => reads).toBeGreaterThan(0)
      await expect(page.getByTestId('code-file-editor')).toBeHidden()
      transcript.resolve()
      const alert = page.getByTestId('code-agent-transcript-load-error')
      await expect(alert).toBeVisible()
      failTranscript = false
      await alert.getByRole('button', { name: /Retry/i }).click()
      await expect.poll(() => reads).toBeGreaterThan(1)
      await expect(alert).toBeHidden()
      await expect(page.getByTestId('code-agent-opening-back')).toHaveCount(0)
    } finally { transcript.resolve(); await f.cleanup() }
  })
}

test('pending target does not mark the hidden previous Agent as read', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const old = await f.createAgent()
  const gate = deferred<void>()
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => { await gate.promise; await route.fulfill({ status: 404, json: { error: 'Unavailable' } }) })
  try {
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${old}"]`).click()
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${old}"]`)).toBeVisible()
    await openSource(page, 'search')
    expect((await page.request.patch(`/farming/api/agents/${old}`, { data: { unread: true } })).ok()).toBeTruthy()
    const readOldUnread = async () => {
      const response = await page.request.get('/farming/api/control/agents')
      const { agents } = await response.json() as { agents: Array<{ id: string; unread?: boolean }> }
      return agents.find(agent => agent.id === old)?.unread
    }
    await expect.poll(readOldUnread).toBe(true)
    await row(page, 'search', 1).click()
    await expect(page.getByTestId('code-agent-opening')).toHaveAttribute('data-phase', 'resuming')
    await page.clock.install()
    await page.clock.fastForward(1500)
    expect(await readOldUnread()).toBe(true)
    await expect(page.getByTestId('code-terminal-grid')).toBeHidden()
  } finally { gate.resolve(); await f.cleanup() }
})

test('resume status HTTP endpoint reads exact live provider identity and never launches an Agent', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const id = await f.createAgent('claude', true)
  type Live = { id: string; providerSessionProvider?: string; providerSessionId?: string; providerHomeId?: string }
  const inventory = async () => {
    const response = await page.request.get('/farming/api/control/agents')
    return (await response.json() as { agents: Live[] }).agents
  }
  try {
    await expect.poll(async () => (await inventory()).find(agent => agent.id === id)?.providerSessionId).toBeTruthy()
    const before = await inventory()
    const agent = before.find(candidate => candidate.id === id)!
    const url = `/farming/api/agent-sessions/${agent.providerSessionProvider}/${encodeURIComponent(agent.providerSessionId!)}/resume-status`
    const exact = await page.request.get(`${url}?providerHomeId=${agent.providerHomeId || 'default'}`)
    expect(exact.ok()).toBeTruthy()
    expect(exact.headers()['cache-control']).toBe('no-store')
    expect(await exact.json()).toMatchObject({ state: 'ready', agentId: id })
    expect(await (await page.request.get(`${url}?providerHomeId=other`)).json()).toEqual({ state: 'absent' })
    expect((await page.request.get(`${url}?providerHomeId=..%2Fbad`)).status()).toBe(400)
    expect((await inventory()).map(candidate => candidate.id).sort()).toEqual(before.map(candidate => candidate.id).sort())
  } finally { await f.cleanup() }
})

test('a newer sidebar file intent wins before its delayed read completes', async ({ page, workspaceRoot }) => {
  const file = deferred<void>()
  let reading = false
  await interceptWorkspaceRequests(page, request => request.operation === 'read-file' && request.path === 'prior.md'
    ? { onResult: async message => { reading = true; await file.promise; return message } } : undefined)
  const f = await setup(page, workspaceRoot)
  const agentId = await f.createAgent()
  const resume = deferred<void>()
  let delivered = false
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => {
    await resume.promise
    await route.fulfill({ json: { agentId } })
    delivered = true
  })
  try {
    const files = page.getByTestId('code-files-section').filter({ has: page.locator('.code-files-title') }).first()
    const filesTitle = files.locator('.code-files-title')
    await expect(filesTitle).toBeVisible()
    if (await filesTitle.getAttribute('aria-expanded') === 'false') await filesTitle.click()
    await expect(files.getByTestId('code-file-row').filter({ hasText: 'prior.md' })).toBeVisible()
    await openSource(page, 'search')
    await row(page, 'search', 0).click()
    await expect(page.getByTestId('code-agent-opening')).toHaveAttribute('data-phase', 'resuming')
    await files.getByTestId('code-file-row').filter({ hasText: 'prior.md' }).click()
    await expect.poll(() => reading).toBe(true)
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
    resume.resolve()
    await expect.poll(() => delivered).toBe(true)
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
    file.resolve()
    await expect(page.getByTestId('code-file-markdown-preview')).toContainText('PRIOR_FILE_CONTENT')
  } finally { file.resolve(); resume.resolve(); await f.cleanup() }
})

test('a new Agent dialog revokes the old resume before it can close the dialog', async ({ page, workspaceRoot }) => {
  const f = await setup(page, workspaceRoot)
  const agentId = await f.createAgent()
  const gate = deferred<void>()
  let delivered = false
  await page.route(/\/api\/agent-sessions\/codex\/[^/]+\/resume$/, async route => { await gate.promise; await route.fulfill({ json: { agentId } }); delivered = true })
  try {
    await openSource(page, 'search')
    await row(page, 'search', 0).click()
    await expect(page.getByTestId('code-agent-opening')).toHaveAttribute('data-phase', 'resuming')
    await page.getByTestId('code-new-agent').click()
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    gate.resolve()
    await expect.poll(() => delivered).toBe(true)
    await expect(page.getByTestId('input-dialog')).toBeVisible()
    await expect(page.getByTestId('code-agent-opening')).toHaveCount(0)
    await page.keyboard.press('Escape')
  } finally { gate.resolve(); await f.cleanup() }
})
