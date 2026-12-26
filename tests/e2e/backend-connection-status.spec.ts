import fs from 'node:fs'
import path from 'node:path'
import { PROTOCOL_VERSION } from '../../shared/browser-protocol'
import { expect, test } from './fixtures'

for (const language of ['en', 'zh'] as const) {
  test.describe(language, () => {
    test('failed reconnects show neutral connection feedback', {
      tag: ['@iphone-human', '@critical-behavior', '@behavior-CODE-BACKEND-CONNECTION-RECOVERY'],
    }, async ({ page }) => {
      const settings = await page.request.post('/farming/api/settings', { data: { language } })
      expect(settings.ok()).toBeTruthy()
      await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
        socket.onMessage(() => undefined)
        socket.close({ code: 1012, reason: 'backend unavailable' })
      })

      await page.goto('/farming/')

      const status = page.getByTestId('connection-status')
      await expect(status).toContainText(language === 'zh' ? '加载中' : 'Loading')
      await expect(status).toHaveClass(/lost/, { timeout: 12_000 })
      await expect(status).toHaveText(language === 'zh' ? '连接已中断，正在重新连接…' : 'Connection interrupted. Reconnecting...')
      await expect(status).not.toContainText(/backend|后端/i)
      await status.screenshot({ path: test.info().outputPath(`connection-feedback-${language}.png`) })
    })
  })
}

test('terminal authentication and protocol failures do not resume on recovery events', async ({ page }) => {
  const protocolPage = await page.context().newPage()
  let authenticationSocketCount = 0
  let protocolSocketCount = 0
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    authenticationSocketCount += 1
    socket.onMessage(() => undefined)
    socket.close({ code: 4001, reason: 'invalid token' })
  })
  await protocolPage.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    protocolSocketCount += 1
    socket.onMessage(() => undefined)
    socket.close({ code: 4002, reason: 'unsupported protocol' })
  })

  await Promise.all([
    page.goto('/farming/'),
    protocolPage.goto('/farming/'),
  ])

  const status = page.getByTestId('connection-status')
  const protocolStatus = protocolPage.getByTestId('connection-status')
  await expect(status).toHaveClass(/lost/, { timeout: 12_000 })
  await expect(protocolStatus).toHaveClass(/lost/, { timeout: 12_000 })
  await expect(status).toContainText('Connection unavailable')
  await expect(protocolStatus).toContainText('Connection unavailable')
  await expect(status).not.toContainText(/Retrying|Reconnecting|backend/i)
  await expect(protocolStatus).not.toContainText(/Retrying|Reconnecting|backend/i)
  await Promise.all([page, protocolPage].map(currentPage => currentPage.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('pageshow'))
  })))
  await page.waitForTimeout(1_200)
  expect(authenticationSocketCount).toBe(1)
  expect(protocolSocketCount).toBe(1)
  await protocolPage.close()
})

test('a lost mobile close event preserves protocol mismatch as a terminal failure', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeEvent = window.Event
    const NativeMessageEvent = window.MessageEvent
    class MockWebSocket extends EventTarget {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readonly CONNECTING = 0
      readonly OPEN = 1
      readonly CLOSING = 2
      readonly CLOSED = 3
      binaryType: BinaryType = 'blob'
      bufferedAmount = 0
      extensions = ''
      protocol = ''
      readyState = MockWebSocket.CONNECTING
      url: string
      onclose: ((event: CloseEvent) => void) | null = null
      onerror: ((event: Event) => void) | null = null
      onmessage: ((event: MessageEvent) => void) | null = null
      onopen: ((event: Event) => void) | null = null

      constructor(url: string | URL) {
        super()
        this.url = String(url)
        const count = Number.parseInt(sessionStorage.getItem('protocol-mismatch-socket-count') || '0', 10) + 1
        sessionStorage.setItem('protocol-mismatch-socket-count', String(count))
        window.setTimeout(() => {
          this.readyState = MockWebSocket.OPEN
          this.onopen?.(new NativeEvent('open'))
        }, 0)
      }

      close() {
        // Model a suspended mobile browser that updates readyState but drops
        // the native close event entirely.
        this.readyState = MockWebSocket.CLOSING
      }

      send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
        if (this.readyState !== MockWebSocket.OPEN || typeof data !== 'string') return
        const message = JSON.parse(data) as { type?: string }
        if (message.type !== 'protocol-hello') return
        this.onmessage?.(new NativeMessageEvent('message', {
          data: JSON.stringify({
            type: 'protocol-hello',
            protocolVersion: 14,
            minProtocolVersion: 14,
            accessMode: 'owner',
          }),
        }))
      }
    }
    Object.defineProperty(window, 'WebSocket', { configurable: true, value: MockWebSocket })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/farming/')
  await expect.poll(() => page.evaluate(() => Number.parseInt(
    sessionStorage.getItem('protocol-mismatch-socket-count') || '0',
    10,
  )), { timeout: 8_000 }).toBe(1)
  const status = page.getByTestId('connection-status')
  await expect(status).toHaveClass(/lost/, { timeout: 12_000 })
  const terminalSocketCount = await page.evaluate(() => Number.parseInt(
    sessionStorage.getItem('protocol-mismatch-socket-count') || '0',
    10,
  ))
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('pageshow'))
  })
  await page.waitForTimeout(1_500)
  expect(await page.evaluate(() => Number.parseInt(
    sessionStorage.getItem('protocol-mismatch-socket-count') || '0',
    10,
  ))).toBe(terminalSocketCount)
})

test('a stuck initial mobile WebSocket is replaced after its bounded connect deadline', {
  tag: ['@iphone-human'],
}, async ({ page }) => {
  await page.addInitScript((protocolVersion) => {
    const NativeEvent = window.Event
    const NativeCloseEvent = window.CloseEvent
    const NativeMessageEvent = window.MessageEvent
    let socketCount = 0
    let currentSocket: MockWebSocket | null = null
    class MockWebSocket extends EventTarget {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readonly CONNECTING = 0
      readonly OPEN = 1
      readonly CLOSING = 2
      readonly CLOSED = 3
      binaryType: BinaryType = 'blob'
      bufferedAmount = 0
      extensions = ''
      protocol = ''
      readyState = MockWebSocket.CONNECTING
      url: string
      onclose: ((event: CloseEvent) => void) | null = null
      onerror: ((event: Event) => void) | null = null
      onmessage: ((event: MessageEvent) => void) | null = null
      onopen: ((event: Event) => void) | null = null

      constructor(url: string | URL) {
        super()
        this.url = String(url)
        currentSocket = this
        socketCount += 1
        ;(window as typeof window & { __stuckSocketCount?: number }).__stuckSocketCount = socketCount
        if (socketCount === 1) return
        window.setTimeout(() => {
          this.readyState = MockWebSocket.OPEN
          this.onopen?.(new NativeEvent('open'))
        }, 0)
      }

      close(code = 1000, reason = '') {
        if (this.readyState === MockWebSocket.CLOSED) return
        this.readyState = MockWebSocket.CLOSING
        if (socketCount === 1) return
        this.readyState = MockWebSocket.CLOSED
        window.setTimeout(() => {
          this.onclose?.(new NativeCloseEvent('close', { code, reason, wasClean: true }))
        }, 0)
      }

      send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
        if (this.readyState !== MockWebSocket.OPEN || typeof data !== 'string') return
        const message = JSON.parse(data) as { type?: string; requestId?: string }
        const emit = (body: unknown) => {
          this.onmessage?.(new NativeMessageEvent('message', { data: JSON.stringify(body) }))
        }
        if (message.type === 'protocol-hello') {
          emit({
            type: 'protocol-hello',
            protocolVersion,
            minProtocolVersion: protocolVersion,
            accessMode: 'owner',
          })
        } else if (message.type === 'business-health-probe') {
          emit({
            type: 'business-health-result',
            requestId: message.requestId,
            status: 'ready',
            serverEpoch: 'stuck-connect-recovered',
            protocolVersion,
            agentCount: 0,
            mainAgentId: null,
          })
        }
      }
    }
    Object.defineProperty(window, 'WebSocket', { configurable: true, value: MockWebSocket })
    ;(window as typeof window & { __silentlyCloseCurrentSocket?: () => void })
      .__silentlyCloseCurrentSocket = () => {
        if (currentSocket) currentSocket.readyState = MockWebSocket.CLOSED
      }
  }, PROTOCOL_VERSION)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/farming/')
  await expect.poll(() => page.evaluate(() => (
    (window as typeof window & { __stuckSocketCount?: number }).__stuckSocketCount || 0
  )), { timeout: 12_000 }).toBeGreaterThan(1)
  await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 5_000 })

  await page.evaluate(() => {
    ;(window as typeof window & { __silentlyCloseCurrentSocket?: () => void })
      .__silentlyCloseCurrentSocket?.()
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect.poll(() => page.evaluate(() => (
    (window as typeof window & { __stuckSocketCount?: number }).__stuckSocketCount || 0
  )), { timeout: 5_000 }).toBeGreaterThan(2)
  await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 5_000 })
})

test('mobile resume probes before replacing a zombie and never replays uncertain input', {
  tag: ['@iphone-human'],
}, async ({ page, workspaceRoot }) => {
  const agentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'claude', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(agentResponse.ok()).toBeTruthy()

  let socketCount = 0
  let staleHealthSocket = 0
  let healthProbeCount = 0
  let composerInputCount = 0
  let composerStatusRequestCount = 0
  let interruptNextComposerInput = false
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    socketCount += 1
    const socketGeneration = socketCount
    const server = socket.connectToServer()
    socket.onMessage(message => {
      try {
        const parsed = JSON.parse(String(message)) as { type?: string }
        if (parsed.type === 'business-health-probe') healthProbeCount += 1
        if (parsed.type === 'composer-input-status-request') composerStatusRequestCount += 1
        if (parsed.type === 'composer-input') {
          composerInputCount += 1
          if (interruptNextComposerInput) {
            interruptNextComposerInput = false
            void socket.close({ code: 1012, reason: 'mobile route changed during submission' })
            return
          }
        }
      } catch {
        // Non-JSON frames remain part of the proxied connection.
      }
      server.send(message)
    })
    server.onMessage(message => {
      try {
        const parsed = JSON.parse(String(message)) as { type?: string }
        if (parsed.type === 'business-health-result' && socketGeneration === staleHealthSocket) return
      } catch {
        // Non-JSON frames remain part of the proxied connection.
      }
      socket.send(message)
    })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/farming/')
  const composer = page.getByTestId('code-acp-composer-input')
  await expect(composer).toBeEditable()
  await composer.fill('MOBILE_RECOVERY_SEND_ONCE')
  await expect.poll(() => socketCount).toBe(1)

  const healthyProbeBaseline = healthProbeCount
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => healthProbeCount).toBeGreaterThan(healthyProbeBaseline)
  await page.waitForTimeout(2_800)
  expect(socketCount).toBe(1)
  await expect(composer).toHaveText('MOBILE_RECOVERY_SEND_ONCE')

  staleHealthSocket = 1
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => socketCount, { timeout: 6_000 }).toBe(2)
  await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 8_000 })
  await expect(composer).toHaveText('MOBILE_RECOVERY_SEND_ONCE')

  staleHealthSocket = 2
  await page.evaluate(() => {
    const event = new Event('pageshow')
    Object.defineProperty(event, 'persisted', { value: true })
    window.dispatchEvent(event)
  })
  await expect.poll(() => socketCount, { timeout: 6_000 }).toBe(3)
  await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 8_000 })
  await expect(composer).toHaveText('MOBILE_RECOVERY_SEND_ONCE')
  expect(composerInputCount).toBe(0)

  interruptNextComposerInput = true
  await page.getByTestId('code-acp-composer-send').click()
  await expect.poll(() => composerInputCount).toBe(1)
  await expect.poll(() => socketCount, { timeout: 6_000 }).toBe(4)
  await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 8_000 })
  const outbox = page.getByTestId('code-acp-submission')
  await expect(outbox).toHaveCount(1)
  await expect(outbox).toContainText('MOBILE_RECOVERY_SEND_ONCE')
  await expect(outbox).toHaveAttribute('data-status', 'unknown')
  await expect(composer).toHaveText('')
  await composer.fill('NEW_DRAFT_AFTER_RECONNECT')
  await expect.poll(() => composerStatusRequestCount, { timeout: 8_000 }).toBeGreaterThan(0)
  expect(composerInputCount).toBe(1)

  const statusRequestsBeforeRetry = composerStatusRequestCount
  await outbox.getByTestId('code-acp-submission-retry').click()
  await expect.poll(() => composerStatusRequestCount).toBeGreaterThan(statusRequestsBeforeRetry)
  expect(composerInputCount).toBe(1)
  await expect(outbox).toHaveAttribute('data-status', 'unknown')
  await expect(outbox).toContainText('MOBILE_RECOVERY_SEND_ONCE')
  await expect(composer).toHaveText('NEW_DRAFT_AFTER_RECONNECT')
})

test('a real mobile offline transition retains draft input and requires an explicit send after recovery', {
  tag: ['@iphone-human'],
}, async ({ context, page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'mobile-real-offline')
  const markerPath = path.join(workspace, 'offline-marker.txt')
  fs.mkdirSync(workspace, { recursive: true })
  const agentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace, agentRuntimeMode: 'terminal' },
  })
  expect(agentResponse.ok()).toBeTruthy()
  const { agentId } = await agentResponse.json() as { agentId: string }

  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/farming/')
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    await page.getByTestId('code-composer-restore').click()

    const command = "printf 'ONLINE_AFTER_RECOVERY\\n' > offline-marker.txt"
    const composer = page.getByTestId('code-composer-input')
    // A visible pane can still be waiting for the first terminal snapshot.
    // This case interrupts an established session, not the initial mount.
    await page.waitForFunction(id => Boolean(window.__farmingTerminalTest?.isReady(id)), agentId)
    await expect(composer).toBeEditable()
    await context.setOffline(true)
    const disconnectResponse = await fetch(new URL('/farming/api/control/e2e/close-websockets', page.url()), {
      method: 'POST',
    })
    expect(disconnectResponse.ok).toBe(true)
    const offlineStatus = page.getByTestId('connection-status')
    await expect(offlineStatus).toBeVisible({ timeout: 12_000 })
    await expect(offlineStatus).toHaveClass(/(?:connecting|lost)/)
    await expect(offlineStatus).not.toContainText(/backend|后端/i)
    await composer.fill(command)
    const send = page.getByTestId('code-composer-send')
    if (await send.isEnabled()) await send.click()
    await expect(composer).toHaveValue(command)
    await page.waitForTimeout(800)
    expect(fs.existsSync(markerPath)).toBe(false)

    await context.setOffline(false)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.getByTestId('connection-status')).toHaveCount(0, { timeout: 12_000 })
    await page.waitForFunction(id => Boolean(window.__farmingTerminalTest?.isReady(id)), agentId)
    await expect(composer).toHaveValue(command)
    expect(fs.existsSync(markerPath)).toBe(false)
    await send.click()
    await expect.poll(() => fs.existsSync(markerPath)).toBe(true)
    await expect(composer).toHaveValue('')
    expect(fs.readFileSync(markerPath, 'utf8')).toBe('ONLINE_AFTER_RECOVERY\n')
  } finally {
    await context.setOffline(false)
  }
})

test('periodic health timeout replaces an unresponsive socket without foreground events', async ({ page, workspaceRoot }) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'claude', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  let socketCount = 0
  let dropHealth = false
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const generation = ++socketCount
    const server = socket.connectToServer()
    socket.onMessage(message => server.send(message))
    server.onMessage(message => {
      const parsed = JSON.parse(String(message)) as { type?: string }
      if (dropHealth && generation === 1 && parsed.type === 'business-health-result') return
      socket.send(message)
    })
  })
  await page.goto('/farming/')
  const composer = page.getByTestId('code-acp-composer-input')
  await expect(composer).toBeEditable()
  await composer.fill('PRESERVE_DRAFT_AFTER_HEALTH_TIMEOUT')
  await expect.poll(() => socketCount).toBe(1)
  dropHealth = true
  await expect.poll(() => socketCount, { timeout: 25_000 }).toBe(2)
  await expect(page.getByTestId('connection-status')).toHaveCount(0)
  await expect(composer).toHaveText('PRESERVE_DRAFT_AFTER_HEALTH_TIMEOUT')
})
