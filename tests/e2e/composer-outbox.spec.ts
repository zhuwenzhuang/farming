import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

interface Input { type: string; requestId: string; agentId: string; message: string }

for (const appearance of ['light', 'dark', 'paper']) {
  test(`stages messages immediately and admits only the FIFO head in ${appearance}`, async ({ page, workspaceRoot }, testInfo) => {
    const workspace = path.join(workspaceRoot, `composer-outbox-${appearance}`)
    fs.mkdirSync(workspace, { recursive: true })
    await page.request.post('/farming/api/settings', { data: { appearance, language: 'en' } })
    const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
    expect(created.ok()).toBeTruthy()
    const { agentId } = await created.json() as { agentId: string }
    const sends: Input[] = []
    const forwards: Array<() => void> = []
    await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
      const server = socket.connectToServer()
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw)) as Input
        if (message.type === 'composer-input' && message.agentId === agentId) {
          sends.push(message)
          forwards.push(() => server.send(raw))
        } else server.send(raw)
      })
      server.onMessage(raw => socket.send(raw))
    })
    try {
      await openFarming(page)
      await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
      const input = page.getByTestId('code-acp-composer-input')
      const rows = page.getByTestId('code-agent-transcript-scroll').getByTestId('code-acp-submission')
      for (let i = 1; i <= 3; i++) {
        await input.fill(`image attachment outbox message ${i}`)
        await page.getByTestId('code-acp-composer-send').click()
        await expect(input).toHaveText('', { timeout: 1000 })
        await expect(rows).toHaveCount(i)
      }
      await expect(rows.nth(0)).toHaveAttribute('data-status', 'submitting')
      await expect(rows.nth(1)).toHaveAttribute('data-status', 'queued')
      expect(sends.map(item => item.message)).toEqual(['image attachment outbox message 1'])
      const firstRow = rows.first()
      const bubble = await firstRow.locator('.code-agent-transcript-user').boundingBox()
      const actions = await firstRow.locator('.code-pending-followup-actions').boundingBox()
      expect(Math.abs(bubble!.x + bubble!.width - actions!.x - actions!.width)).toBeLessThanOrEqual(1)
      await input.fill('newer draft must survive all acknowledgements')
      await page.screenshot({ path: testInfo.outputPath(`outbox-${appearance}.png`), animations: 'disabled' })
      for (let i = 0; i < 3; i++) {
        await expect.poll(() => sends.length).toBe(i + 1)
        expect(sends[i].message).toBe(`image attachment outbox message ${i + 1}`)
        forwards[i]()
        await expect(rows).toHaveCount(2 - i)
        await expect(input).toHaveText('newer draft must survive all acknowledgements')
      }
      expect(new Set(sends.map(item => item.requestId)).size).toBe(3)
    } finally {
      await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
    }
  })
}

for (const reload of [false, true]) {
test(`uncertain delivery pauses later messages and recovers through ${reload ? 'reload with same id' : 'late acknowledgement'}`,  async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'composer-uncertain')
  fs.mkdirSync(workspace, { recursive: true })
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
  const { agentId } = await created.json() as { agentId: string }
  const sends: Input[] = []
  const statusRequests: Input[] = []
  let sendUnknown: (() => void) | undefined
  let release = false
  let deliverLateAcknowledgement: (() => void) | undefined
  let firstRequestId = ''
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw)) as Input
      if (message.agentId === agentId && message.type === 'composer-input') {
        sends.push(message)
        firstRequestId ||= message.requestId
        sendUnknown = () => socket.send(JSON.stringify({ type: 'composer-input-result', agentId, requestId: firstRequestId, accepted: false, uncertain: true, message: 'Uncertain test delivery' }))
      }
      if (message.agentId === agentId && message.type === 'composer-input-status-request') statusRequests.push(message)
      server.send(raw)
    })
    server.onMessage(raw => {
      const message = JSON.parse(String(raw)) as { type: string; requestId?: string; accepted?: boolean; phase?: string }
      if (!release && message.requestId === firstRequestId && ((message.type === 'composer-input-result' && message.accepted) || (message.type === 'composer-input-status' && message.phase === 'submitted'))) {
        deliverLateAcknowledgement = () => socket.send(raw)
        return
      }
      socket.send(raw)
    })
  })
  try {
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId('code-acp-composer-input')
    await input.fill('image attachment uncertain original message')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(input).toHaveText('')
    await expect.poll(async () => (await (await page.request.get(`/farming/api/agents/${agentId}/acp-session`)).json()).session?.chatTurn?.status).toBe('completed')
    // The authoritative input can arrive before its acknowledgement.
    await expect(page.getByTestId('code-agent-transcript-scroll').getByText('image attachment uncertain original message', { exact: true })).toHaveCount(1)
    sendUnknown!()
    await expect(page.getByTestId('code-acp-submission').first()).toHaveAttribute('data-status', 'unknown')
    await input.fill('image attachment later queued message')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(page.getByTestId('code-acp-submission')).toHaveCount(2)
    expect(sends).toHaveLength(1)
    if (!reload) {
      await input.fill('new draft after uncertain delivery')
      await expect.poll(() => Boolean(deliverLateAcknowledgement)).toBe(true)
      release = true
      deliverLateAcknowledgement!()
      await expect(page.getByTestId('code-acp-submission')).toHaveCount(0)
      expect(sends).toHaveLength(2)
      await expect(input).toHaveText('new draft after uncertain delivery')
      await expect(page.locator('.code-agent-transcript-turn').filter({ hasText: 'image attachment uncertain original message' })).toHaveCount(1)
      return
    }
    await expect.poll(() => page.evaluate(() => localStorage.getItem('farming.code.agentComposerCheckpoint.v1'))).toContain('image attachment later queued message')
    await page.reload()
    await expect(page.getByTestId('code-acp-submission')).toHaveCount(2)
    expect(sends).toHaveLength(1)
    release = true
    await page.getByTestId('code-acp-submission-retry').first().click()
    await expect(page.getByTestId('code-acp-submission')).toHaveCount(1)
    expect(statusRequests[statusRequests.length - 1].requestId).toBe(firstRequestId)
    expect(sends).toHaveLength(1)
    // Missing records are not proof of zero effect: even a formerly queued item
    // is only queried after reload, never blindly admitted under an old ID.
    await expect(page.getByTestId('code-acp-submission-discard')).toHaveCount(0)
    await page.getByTestId('code-acp-submission-retry').first().click()
    await expect(page.getByTestId('code-acp-submission')).toHaveAttribute('data-status', 'unknown')
    expect(statusRequests).toHaveLength(2)
    expect(sends).toHaveLength(1)
    await expect(page.getByTestId('code-acp-submission-discard')).toHaveCount(1)
    await page.getByTestId('code-acp-submission-discard').click()
    await expect(page.getByTestId('code-acp-submission')).toHaveCount(0)
    expect(sends).toHaveLength(1)
    await input.fill('image attachment fresh message after discarding unconfirmed head')
    await page.getByTestId('code-acp-composer-send').click()
    await expect.poll(() => sends.length).toBe(2)
    expect(sends[1].message).toBe('image attachment fresh message after discarding unconfirmed head')
    await expect(page.locator('.code-agent-transcript-turn').filter({ hasText: 'image attachment uncertain original message' })).toHaveCount(1)
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
  }
})

}

test('keeps an acknowledged message visible until its transcript arrives', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'composer-before-history')
  fs.mkdirSync(workspace, { recursive: true })
  const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
  const { agentId } = await created.json() as { agentId: string }
  const pattern = `**/api/agents/${agentId}/acp-transcript?*`
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  try {
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId('code-acp-composer-input')
    await expect(input).toBeEditable()
    await page.route(pattern, async route => { await gate; await route.continue() })
    const message = 'image attachment while history is delayed'
    await input.fill(message)
    await input.press('Enter')
    const timeline = page.getByTestId('code-agent-transcript-scroll')
    const preview = timeline.getByTestId('code-acp-pending-followup')
    await expect(preview.getByText(message, { exact: true })).toBeVisible()
    await expect(timeline.getByTestId('code-acp-submission')).toHaveCount(0)
    await expect(preview.getByText(message, { exact: true })).toBeVisible()
    await input.fill('next draft')
    resume()
    await expect(timeline.locator('.code-agent-transcript-turn').getByText(message, { exact: true })).toBeVisible()
    await expect(preview).toHaveCount(0)
    await expect(timeline.getByText(message, { exact: true })).toHaveCount(1)
    await expect(input).toHaveText('next draft')
  } finally {
    resume()
    await page.unroute(pattern)
    await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
  }
})

test('only definite failure returns the submitted snapshot to an empty editor', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'composer-bounce')
  fs.mkdirSync(workspace, { recursive: true })
  const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
  const { agentId } = await created.json() as { agentId: string }
  let reject: (() => void) | undefined
  const requestIds: string[] = []
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw)) as Input
      if (message.type === 'composer-input' && message.agentId === agentId) {
        requestIds.push(message.requestId)
        reject = () => socket.send(JSON.stringify({ type: 'composer-input-result', agentId, requestId: message.requestId, accepted: false, uncertain: false, message: 'Definite test rejection before dispatch' }))
      } else server.send(raw)
    })
    server.onMessage(raw => socket.send(raw))
  })
  try {
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId('code-acp-composer-input')
    await input.fill('return this message')
    await page.getByTestId('code-acp-composer-send').click()
    await expect(input).toHaveText('')
    await expect.poll(() => Boolean(reject)).toBe(true)
    reject!()
    await expect(input).toHaveText('return this message')
    await expect(page.getByTestId('code-acp-submission')).toHaveCount(0)
    reject = undefined
    await page.getByTestId('code-acp-composer-send').click()
    await expect(input).toHaveText('')
    await input.fill('keep the new draft')
    await expect.poll(() => Boolean(reject)).toBe(true)
    reject!()
    await expect(page.getByTestId('code-acp-submission')).toHaveAttribute('data-status', 'failed')
    await expect(input).toHaveText('keep the new draft')
    const staleRejection = reject!
    await page.getByTestId('code-acp-submission-retry').click()
    await expect.poll(() => requestIds.length).toBe(3)
    expect(requestIds[2]).not.toBe(requestIds[1])
    staleRejection()
    await expect(page.getByTestId('code-acp-submission')).toHaveAttribute('data-status', 'submitting')
    await expect(input).toHaveText('keep the new draft')
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
  }
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`shows the outbox capacity at the message gutter and keeps the overflow draft in ${appearance}`, async ({ page, workspaceRoot }, testInfo) => {
    const workspace = path.join(workspaceRoot, `composer-burst-${appearance}`)
    fs.mkdirSync(workspace, { recursive: true })
    await page.request.post('/farming/api/settings', { data: { appearance, language: 'en' } })
    const created = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace, agentRuntimeMode: 'chat' } })
    const { agentId } = await created.json() as { agentId: string }
    const sends: Input[] = []
    let forwardHead: (() => void) | undefined
    await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
      const server = socket.connectToServer()
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw)) as Input
        if (message.type === 'composer-input' && message.agentId === agentId) {
          sends.push(message)
          forwardHead ??= () => server.send(raw)
        } else if (message.type === 'composer-input-status-request' && message.agentId === agentId) {
          socket.send(JSON.stringify({ type: 'composer-input-status', agentId, requestId: message.requestId, phase: 'received', updatedAt: Date.now() }))
        } else server.send(raw)
      })
      server.onMessage(raw => socket.send(raw))
    })
    try {
      await openFarming(page)
      await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
      const input = page.getByTestId('code-acp-composer-input')
      const timeline = page.getByTestId('code-agent-transcript-scroll')
      const queue = timeline.getByTestId('code-acp-pending-followup')
      const rows = queue.getByTestId('code-acp-submission')
      const status = queue.getByRole('status')
      const send = page.getByTestId('code-acp-composer-send')
      for (let i = 0; i < 32; i++) {
        await input.fill(`burst ${i}`)
        await input.press('Enter')
        await expect(input).toHaveText('', { timeout: 1000 })
      }
      await expect(rows).toHaveCount(32)
      await expect(status).toHaveText('Message queue is full. Resolve pending messages before sending more.')
      await expect(status).toBeVisible()
      await expect(rows.first().locator('.code-agent-transcript-user')).toContainText('burst 0')
      await timeline.evaluate(element => { element.scrollTop = element.scrollHeight })
      await expect(status).toBeInViewport()
      await timeline.evaluate(element => { element.scrollTop = 0 })
      await input.fill('overflow stays editable')
      await expect(send).toBeDisabled()
      await input.press('Enter')
      await expect(input).toHaveText('overflow stays editable')
      expect(sends).toHaveLength(1)
      await page.screenshot({ path: testInfo.outputPath(`bounded-outbox-${appearance}.png`), animations: 'disabled' })
      await expect.poll(() => Boolean(forwardHead)).toBe(true)
      forwardHead!()
      await expect(rows).toHaveCount(31)
      await expect(status).toBeEmpty()
      await expect(send).toBeEnabled()
      await expect(input).toHaveText('overflow stays editable')
    } finally {
      await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
    }
  })
}
