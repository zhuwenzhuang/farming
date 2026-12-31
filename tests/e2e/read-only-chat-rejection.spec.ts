import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from './fixtures'

test('A read-only guest can expand goals but cannot change them by UI or HTTP', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires isolated token authentication')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  const workspace = path.join(workspaceRoot, 'goal-native')
  fs.mkdirSync(workspace, { recursive: true })
  const created = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'chat' },
  })
  expect(created.ok()).toBe(true)
  const { agentId } = await created.json()
  const api = '/farming/api/agents/' + agentId
  const recipient = await browser.newContext()
  try {
    const read = async () => (await (await page.request.get(api + '/acp-session')).json()).session
    await expect.poll(async () => (await read())?.goalControl?.mode).toBe('native')
    const set = await page.request.post(api + '/acp-goal', {
      data: { ...(await read()).goalControl, action: 'set', objective: 'Read this shared objective' },
    })
    expect(set.ok()).toBe(true)
    const { goalControl } = await set.json()
    const share = await page.request.post('/farming/api/share/qr-ticket', { data: { target: { kind: 'agent', agentId } } })
    const { readOnlyUrl } = await share.json()
    const guest = await recipient.newPage()
    await guest.goto(readOnlyUrl)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    await guest.getByTestId('code-agent-goal-driver').getByRole('button').click()
    const dialog = guest.getByTestId('code-goal-dialog')
    await expect(dialog).toContainText('Read this shared objective')
    await expect(dialog.locator('.code-dialog-actions')).toHaveCount(0)
    const denied = await guest.request.post(new URL(api + '/acp-goal', readOnlyUrl).href, {
      data: { ...goalControl, action: 'clear' },
    })
    expect(denied.status()).toBe(403)
    expect((await read()).goal.objective).toBe('Read this shared objective')
  } finally {
    await recipient.close()
    await page.request.delete('/farming/api/control/agents/' + agentId + '?recordHistory=0')
  }
})

test('read-only language requests receive correlated permission failures after reconnect', async ({ page, browser }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires isolated token authentication')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  const share = await page.request.post('/farming/api/share/qr-ticket', { data: {} })
  expect(share.ok()).toBe(true)
  const { readOnlyUrl } = await share.json() as { readOnlyUrl: string }
  const recipient = await browser.newContext()
  try {
    const guest = await recipient.newPage()
    await guest.goto(readOnlyUrl)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    for (let round = 0; round < 2; round++) {
      const responses = await guest.evaluate(async iteration => {
        const url = new URL('/farming/ws', location.href)
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        const socket = new WebSocket(url)
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          return await new Promise<Array<{ requestId: string; ok: boolean; error: { code: string; status: number } }>>((resolve, reject) => {
            const received: Array<{ requestId: string; ok: boolean; error: { code: string; status: number } }> = []
            timer = setTimeout(() => reject(new Error('Read-only language denial did not settle')), 5000)
            socket.onerror = () => reject(new Error('Read-only WebSocket failed'))
            socket.onmessage = event => {
              const message = JSON.parse(String(event.data))
              if (message.type === 'protocol-hello') {
                if (message.accessMode !== 'read-only') { reject(new Error('Expected read-only admission')); return }
                for (let index = 0; index < 3; index++) socket.send(JSON.stringify({
                  type: 'language-server-request', requestId: `denied-${iteration}-${index}`,
                  request: { operation: 'capability', rootId: 'unresolved-root' },
                }))
              } else if (message.type === 'language-server-result') {
                received.push(message)
                if (received.length === 3) resolve(received)
              } else if (message.type === 'error' || message.type === 'protocol-error') {
                reject(new Error(`Uncorrelated rejection: ${message.message}`))
              }
            }
          })
        } finally { clearTimeout(timer); socket.close() }
      }, round)
      expect(responses).toMatchObject(Array.from({ length: 3 }, (_, index) => ({
        requestId: `denied-${round}-${index}`, ok: false, error: { code: 'FORBIDDEN', status: 403 },
      })))
    }
  } finally { await recipient.close() }
})

test('read-only Chat rejection settles delivery and preserves the draft across reload', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires isolated token authentication')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  expect((await page.request.post('/farming/api/settings', { data: { language: 'en' } })).ok()).toBe(true)
  const created = await page.request.post('/farming/api/control/agents', { data: {
    command: 'codex', workspace: workspaceRoot, agentRuntimeMode: 'acp',
  } })
  expect(created.ok()).toBe(true)
  const { agentId } = await created.json() as { agentId: string }
  const recipient = await browser.newContext()
  let primaryFailure: unknown
  try {
    const share = await page.request.post('/farming/api/share/qr-ticket', { data: { target: { kind: 'agent', agentId } } })
    expect(share.ok()).toBe(true)
    const { readOnlyUrl } = await share.json() as { readOnlyUrl: string }
    const guest = await recipient.newPage()
    const responses: Array<Record<string, unknown>> = []
    guest.on('websocket', socket => socket.on('framereceived', event => {
      try { responses.push(JSON.parse(String(event.payload))) } catch { /* Ignore non-JSON transport frames. */ }
    }))
    const selectAgent = async () => {
      const mobileMenu = guest.getByTestId('code-mobile-menu')
      if (await mobileMenu.isVisible()) await mobileMenu.click()
      await guest.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click({ timeout: 10_000 })
    }
    await guest.goto(readOnlyUrl)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    // The shared Agent target opens asynchronously and closes the mobile sidebar.
    // Wait for that navigation instead of racing it with a second selection.
    const workPane = guest.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${agentId}"]`)
    await expect(workPane).toBeVisible()
    const input = guest.getByTestId('code-acp-composer-input')
    const marker = 'READ_ONLY_CHAT_MUST_NOT_RUN'
    await expect(input).toBeEnabled()
    await input.fill(marker)
    await guest.getByTestId('code-acp-composer-send').click()
    await expect(guest.getByTestId('app-toast')).toContainText('This Farming share is read-only.')
    await expect.poll(() => responses.find(frame => frame.type === 'composer-input-result')).toMatchObject({
      agentId, accepted: false, message: 'This Farming share is read-only.',
    })
    await expect(input).toHaveText(marker)
    await expect(guest.getByText('Delivery outcome unknown', { exact: true })).toHaveCount(0)
    await expect(guest.getByText('Waiting for Agent', { exact: true })).toHaveCount(0)
    await guest.reload()
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    await selectAgent()
    await expect(input).toHaveText(marker)
    await expect(guest.getByText('Delivery outcome unknown', { exact: true })).toHaveCount(0)
    const transcript = await page.request.get(`/farming/api/agents/${encodeURIComponent(agentId)}/acp-transcript?maxTurns=5&media=external-v1`)
    expect(transcript.ok()).toBe(true)
    expect(await transcript.text()).not.toContain(marker)
  } catch (error) {
    primaryFailure = error
    throw error
  } finally {
    // Attempt both exact-owner cleanups even if the browser has already closed.
    // Teardown errors must not replace the action or assertion that failed first.
    const cleanup = await Promise.allSettled([
      recipient.close(),
      page.request.delete(`/farming/api/control/agents/${encodeURIComponent(agentId)}?recordHistory=0`, { timeout: 10_000 })
        .then(response => expect(response.ok()).toBe(true)),
    ])
    if (!primaryFailure) {
      const failed = cleanup.find(result => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    }
  }
})

test('the same HTML Chat link runs for the owner and stays static in a read-only share', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires isolated token authentication')
  const workspace = path.join(workspaceRoot, 'shared-html')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'index.html'), '<h1>Static</h1><script>document.querySelector("h1").textContent="Running"</script>')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  const created = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'acp' },
  })
  expect(created.ok()).toBe(true)
  const { agentId } = await created.json() as { agentId: string }
  const recipient = await browser.newContext()
  try {
    const mobileMenu = page.getByTestId('code-mobile-menu')
    if (await mobileMenu.isVisible()) await mobileMenu.click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable({ timeout: 20_000 })
    await input.fill('markdown image response\n[View](./index.html)')
    await page.getByTestId('code-acp-composer-send').click()
    const link = '.code-agent-transcript-answer .code-agent-transcript-markdown-file-link'
    await page.locator(link).first().click()
    const viewer = '[data-testid="code-file-html-preview"]'
    await expect(page.frameLocator(viewer).locator('h1')).toHaveText('Running')
    const share = await page.request.post('/farming/api/share/qr-ticket', { data: { target: { kind: 'agent', agentId } } })
    expect(share.ok()).toBe(true)
    const { readOnlyUrl } = await share.json() as { readOnlyUrl: string }
    const guest = await recipient.newPage()
    await guest.goto(readOnlyUrl)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    const guestLink = guest.locator(`[data-testid="code-agent-work-pane"][data-agent-id="${agentId}"]`).locator(link).first()
    await guestLink.click()
    await expect(guest.locator(viewer)).toHaveAttribute('sandbox', '')
    await expect(guest.frameLocator(viewer).locator('h1')).toHaveText('Static')
  } finally {
    await recipient.close()
  }
})

test('read-only share plays workspace inline videos while blocking external video files', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires isolated token authentication')
  const sampleVideo = Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIsEU2bdLpNu4tTq4QVSalmU6yBoU27i1Or'
    + 'hBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggIW7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    + 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrX'
    + 'sYMPQkBNgIRMYXZmV0GETGF2ZkSJiECfQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCG'
    + 'hVZfVlA4g4EBI+ODhB3NZQDgkLCBoLqBWpqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSH'
    + 'i0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMi4wMDAwMDAwMDAAH0O2dUCo54EAo9WBAACA8AUAnQEqoABa'
    + 'AABHCIWFiIWEiAICAnWqA/gCBpoWpOevRl4jnr0ZeI569GXiOevRl4jnr0ZeI5QA/vtol/89M15g/yc//bkf7cj/bkf/tsIA'
    + 'o5iBAfQAEQIABRCsABgAGFgv9AAIgIEAAACjmIED6AARAgAFEKwAGAAYWC/0AAiAgQAAAKOYgQXcABECAAUQrAAYABhYL/QA'
    + 'CICBAAAAHFO7a5G7j7OBALeK94EB8YIBaPCBAw==', 'base64',
  )
  const workspace = path.join(workspaceRoot, 'readonly-inline-video')
  fs.mkdirSync(workspace, { recursive: true })
  const workspaceVideo = path.join(workspace, 'clip.webm')
  const externalVideo = path.join(workspaceRoot, 'readonly-external.webm')
  fs.writeFileSync(workspaceVideo, sampleVideo)
  fs.writeFileSync(externalVideo, sampleVideo)
  fs.writeFileSync(path.join(workspace, 'playlist.html'), [
    '<video controls preload="metadata" muted playsinline></video>',
    '<script>const films=[{"title":"Review","src":"clip.webm"}];document.body.dataset.ran="yes";',
    'const video=document.querySelector("video");let loads=0;',
    'video.onloadedmetadata=()=>video.dataset.loads=String(++loads);video.src=films[0].src;</script>',
  ].join(''))

  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  expect((await page.request.post('/farming/api/settings', { data: { language: 'en' } })).ok()).toBe(true)
  const created = await page.request.post('/farming/api/control/agents', { data: {
    command: 'codex', workspace, agentRuntimeMode: 'acp',
  } })
  expect(created.ok()).toBe(true)
  const { agentId } = await created.json() as { agentId: string }

  const recipient = await browser.newContext()
  let primaryFailure: unknown
  try {
    const mobileMenu = page.getByTestId('code-mobile-menu')
    if (await mobileMenu.isVisible()) await mobileMenu.click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable({ timeout: 20_000 })
    await input.fill([
      'markdown image response',
      '![Workspace clip](./clip.webm)',
      '',
      `![External clip](<${externalVideo}>)`,
      '',
      '[Playlist](./playlist.html)',
    ].join('\n'))
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.locator('video[aria-label="Workspace clip"]')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('video[aria-label="External clip"]')).toBeVisible({ timeout: 20_000 })

    const share = await page.request.post('/farming/api/share/qr-ticket', { data: { target: { kind: 'agent', agentId } } })
    expect(share.ok()).toBe(true)
    const { readOnlyUrl } = await share.json() as { readOnlyUrl: string }
    const guest = await recipient.newPage()
    const guestExternalRequests: string[] = []
    guest.on('request', req => {
      if (req.url().includes('wroot_global')) guestExternalRequests.push(req.url())
    })
    await guest.goto(readOnlyUrl)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    const guestAnswer = guest.locator('.code-agent-transcript-answer').first()
    const guestVideo = guestAnswer.locator('video[aria-label="Workspace clip"]')
    await guestVideo.scrollIntoViewIfNeeded()
    await expect.poll(() => guestVideo.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThanOrEqual(1)
    await expect(guestAnswer.locator('video[aria-label="External clip"]')).toHaveCount(0)
    await expect(guestAnswer.locator('[data-testid="code-agent-transcript-video"].unavailable', { hasText: 'External clip' })).toBeVisible()
    // Observe actual HTTP responses (status > 0); Playwright WebKit emits a
    // synthetic status=0 request/response pair without sending an HTTP request
    // for `<video preload="none">`.
    const previews: string[] = []
    guest.on('response', res => {
      if (res.status() > 0 && res.url().includes('/api/files/previews/') && res.url().endsWith('.webm')) previews.push(res.url())
    })
    await guestAnswer.locator('.code-agent-transcript-markdown-file-link').first().click()
    const htmlPreview = guest.getByTestId('code-file-html-preview')
    await expect(htmlPreview).toHaveAttribute('sandbox', '')
    const playlist = htmlPreview.contentFrame()
    await expect(playlist.locator('figcaption')).toHaveText('Review')
    await expect(playlist.locator('body')).not.toHaveAttribute('data-ran', 'yes')
    const clip = playlist.locator('video')
    await expect(clip).toHaveAttribute('preload', 'none')
    await expect(clip).toHaveJSProperty('readyState', 0)
    expect(previews).toEqual([])
    await clip.evaluate(async (video: HTMLVideoElement) => { video.muted = true; await video.play() })
    await expect.poll(() => clip.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
    expect(new Set(previews).size).toBe(1)
    expect(guestExternalRequests).toEqual([])

    // An owner can review a replacement in the same interactive page. The
    // guest above never needed a script or a speculative video request.
    await page.locator('.code-agent-transcript-answer .code-agent-transcript-markdown-file-link').first().click()
    const ownerClip = page.getByTestId('code-file-html-preview').contentFrame().locator('video')
    await expect(ownerClip).toHaveAttribute('data-loads', '1')
    await ownerClip.evaluate((el: HTMLVideoElement) => { el.currentTime = 1 })
    await expect.poll(() => ownerClip.evaluate((el: HTMLVideoElement) => el.seeking)).toBe(false)
    const replacement = path.join(workspace, 'replacement.webm')
    fs.writeFileSync(replacement, sampleVideo)
    fs.renameSync(replacement, workspaceVideo)
    await expect(ownerClip).toHaveAttribute('data-loads', '2')
    await expect.poll(() => ownerClip.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(1, 1)
    await expect(ownerClip).toHaveJSProperty('paused', true)
  } catch (error) {
    primaryFailure = error
    throw error
  } finally {
    const cleanup = await Promise.allSettled([
      recipient.close(),
      page.request.delete(`/farming/api/control/agents/${encodeURIComponent(agentId)}?recordHistory=0`, { timeout: 10_000 })
        .then(response => expect(response.ok()).toBe(true)),
    ])
    if (!primaryFailure) {
      const failed = cleanup.find(result => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    }
  }
})
