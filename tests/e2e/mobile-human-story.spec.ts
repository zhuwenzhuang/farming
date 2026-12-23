import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  openFileSearch,
  expect,
  fileEditorPosition,
  openFarming,
  openNewAgentDialog,
  terminalCheckpointOutput,
  test,
} from './fixtures'
import { expectValue, selectText } from './composer-test-input'
import type { Agent } from '../../src/types/agent'

type FarmingState = {
  agents: Agent[]
  taskHistory: unknown[]
  mainPageSessionKeys: string[]
  mainAgentId: string | null
  systemStats: null
}

declare global {
  interface Window {
    __farmingEmitState?: (state: FarmingState) => void
  }
}

function git(cwd: string, args: string[]) {
  execFileSync('git', args, { cwd, stdio: 'ignore' })
}

async function expectNoPageOverflow(page: import('@playwright/test').Page) {
  await expect.poll(async () => page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))).toEqual({ innerWidth: 390, scrollWidth: 390 })
}

async function revealMobileSidebar(page: import('@playwright/test').Page) {
  const workspace = page.getByTestId('code-workspace')
  if ((await workspace.getAttribute('class'))?.includes('sidebar-collapsed')) {
    await page.getByTestId('code-mobile-menu').click()
  }
  await expect(page.getByTestId('code-sidebar')).toBeVisible()
}

async function createControlAgent(page: import('@playwright/test').Page, command: string, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command, workspace },
  })
  expect(response.ok()).toBeTruthy()
  const data = await response.json() as { agentId?: string }
  expect(data.agentId).toBeTruthy()
  return data.agentId as string
}

async function installStateSocket(page: import('@playwright/test').Page, initialState: FarmingState) {
  await page.addInitScript((state) => {
    let sequence = 0
    const sockets = new Set<{
      readyState: number
      onopen: ((event: Event) => void) | null
      onmessage: ((event: MessageEvent) => void) | null
      onclose: ((event: CloseEvent) => void) | null
      send: (data: string) => void
      close: () => void
    }>()

    class MockWebSocket {
      static CONNECTING = 0
      static OPEN = 1
      static CLOSED = 3

      readyState = MockWebSocket.CONNECTING
      onopen: ((event: Event) => void) | null = null
      onmessage: ((event: MessageEvent) => void) | null = null
      onclose: ((event: CloseEvent) => void) | null = null
      heartbeatTimer: number | null = null

      constructor() {
        sockets.add(this)
        window.setTimeout(() => {
          this.readyState = MockWebSocket.OPEN
          this.onopen?.(new Event('open'))
          this.onmessage?.({
            data: JSON.stringify({ type: 'state', generation: 'mobile-test-server', sequence: ++sequence, state }),
          } as MessageEvent)
          this.heartbeatTimer = window.setInterval(() => {
            this.onmessage?.({
              data: JSON.stringify({ type: 'state', generation: 'mobile-test-server', sequence: ++sequence, state }),
            } as MessageEvent)
          }, 2_000)
        }, 0)
      }

      send(data: string) {
        const request = JSON.parse(data) as { type: string; requestId: string; agentId: string; protocolVersion: number }
        if (request.type === 'protocol-hello') {
          this.onmessage?.(new MessageEvent('message', {
            data: JSON.stringify({ ...request, minProtocolVersion: request.protocolVersion, accessMode: 'owner' }),
          }))
          return
        }
        if (request.type !== 'terminal-checkpoint-request') return
        const agent = state.agents.find(candidate => candidate.id === request.agentId)
        if (!agent?.runtimeEpoch) return
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
          data: JSON.stringify({
            type: 'terminal-checkpoint-result', requestId: request.requestId, agentId: agent.id, ok: true,
            session: {
              runtimeEpoch: agent.runtimeEpoch, status: agent.status, output: agent.previewText,
              outputSeq: 1, stateRevision: 1, cols: 50, rows: 24,
            },
          }),
        })))
      }

      close() {
        if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer)
        this.readyState = MockWebSocket.CLOSED
        this.onclose?.(new CloseEvent('close'))
        sockets.delete(this)
      }
    }

    window.__farmingEmitState = nextState => {
      state = nextState
      for (const socket of sockets) {
        if (socket.readyState === MockWebSocket.OPEN) {
          socket.onmessage?.({
            data: JSON.stringify({
              type: 'state',
              generation: 'mobile-test-server',
              sequence: ++sequence,
              state: nextState,
            }),
          } as MessageEvent)
        }
      }
    }
    window.WebSocket = MockWebSocket as unknown as typeof WebSocket
  }, initialState)
}

async function startMobileAgentFromOpenDialog(page: import('@playwright/test').Page, name: string, workspace: string) {
  const previousPaneIds = new Set(await page.getByTestId('code-terminal-pane').evaluateAll(panes => panes
    .map(pane => pane.getAttribute('data-agent-id'))
    .filter((id): id is string => Boolean(id))))
  await expect(page.getByTestId('agent-list-status')).toBeHidden({ timeout: 30_000 })
  const agentOption = page.getByTestId(`agent-option-${name}`)
  await expect(agentOption).toBeEnabled({ timeout: 30_000 })
  await agentOption.click()
  await expect(page.getByTestId('workspace-step')).toBeVisible()
  await page.getByTestId('workspace-input').fill(workspace)
  await page.getByTestId('workspace-start').click()
  await expect(page.getByTestId('input-dialog')).toBeHidden({ timeout: 30_000 })
  await expect.poll(async () => {
    const ids = await page.getByTestId('code-terminal-pane').evaluateAll(panes => panes
      .map(pane => pane.getAttribute('data-agent-id'))
      .filter((id): id is string => Boolean(id)))
    return ids.find(id => !previousPaneIds.has(id)) ?? ''
  }, { timeout: 30_000 }).not.toBe('')
  const agentId = (await page.getByTestId('code-terminal-pane').evaluateAll(panes => panes
    .map(pane => pane.getAttribute('data-agent-id'))
    .filter((id): id is string => Boolean(id))))
    .find(id => !previousPaneIds.has(id))
  if (!agentId) throw new Error('New mobile terminal pane is missing after launch')
  await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible({ timeout: 30_000 })
  return agentId
}

function runtimeMenuAgent(agentId: string, workspace: string, mode: 'terminal' | 'chat'): Agent {
  return {
    id: agentId,
    command: 'codex',
    cwd: workspace,
    projectWorkspace: workspace,
    output: '',
    previewText: 'Mobile runtime menu fixture',
    status: 'running',
    isMain: false,
    activityLevel: 'cold',
    lastActivity: Date.now(),
    attentionScore: 0,
    isZombie: false,
    providerSessionProvider: 'codex',
    providerHomeId: 'default',
    providerSessionId: 'mobile-runtime-menu-session',
    providerSessionKey: 'agent-session:codex:mobile-runtime-menu-session',
    providerSessionTemporary: false,
    providerCapabilities: {
      supportedRuntimes: ['terminal', 'acp'],
      runtimeSwitch: true,
      terminalProfile: true,
      terminalComposerInput: 'bracketed-paste',
      slashCommandDiscovery: true,
      goals: false,
      goalSubmission: null,
      terminalSessionFork: true,
      sessionFork: true,
      chatRuntime: 'acp',
      supportsChat: true,
      supportsSteer: true,
    },
    runtimeBinding: mode === 'terminal'
      ? { kind: 'terminal' }
      : {
          kind: 'acp',
          state: 'ready',
          error: '',
          stopReason: '',
          supportsSteer: true,
          pendingPermission: null,
          pendingPermissions: [],
          pendingElicitation: null,
          pendingElicitations: [],
          activeElicitations: [],
          sessionUpdatedAt: new Date().toISOString(),
          sessionRevision: 1,
        },
    runtimeObservation: {
      kind: 'codex',
      phase: 'idle',
      confidence: 'authoritative',
      source: 'structured-runtime',
      observerVersion: 'mobile-runtime-menu-fixture',
      observedAt: Date.now(),
    },
  }
}

test.describe('mobile Farming Code user story', () => {
  test.describe('disabled menu explanations', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

    test('explains disabled Agent actions without selecting them or moving the menu', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, testInfo) => {
      const agent = runtimeMenuAgent('mobile-disabled-actions', workspaceRoot, 'terminal')
      agent.runtimeEpoch = 'menu-test-epoch'
      agent.terminalInputReceived = true
      agent.providerHomePath = workspaceRoot
      const state = (working: boolean, temporary: boolean): FarmingState => ({
        agents: [{
          ...agent,
          providerSessionTemporary: temporary,
          runtimeObservation: { ...agent.runtimeObservation, phase: working ? 'working' : 'idle' },
        }],
        taskHistory: [], mainPageSessionKeys: [], mainAgentId: null, systemStats: null,
      })
      const requests: string[] = []
      await page.route(`/farming/api/agents/${agent.id}`, async route => {
        requests.push(route.request().method())
        await route.fulfill({ json: {} })
      })
      await installStateSocket(page, state(true, true))
      await openFarming(page)
      await revealMobileSidebar(page)
      await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agent.id}"]`).tap()
      await expect(page.getByTestId('code-terminal-pane')).toBeVisible()
      await page.waitForFunction(id => window.__farmingTerminalTest?.isReady(id), agent.id, { timeout: 8000 })
      await expect(page.getByTestId('code-agent-opening')).toBeHidden()
      await page.getByTestId('code-mobile-more').tap()
      const menu = page.getByTestId('code-options-menu')
      const chat = menu.getByRole('menuitem', { name: 'Switch to Chat' })
      const handoff = menu.getByRole('menuitem', { name: 'Hand off to new Agent' })
      const hint = page.getByTestId('code-menu-hint')
      await expect(chat).toBeDisabled()
      await expect(handoff).toBeDisabled()
      await expect(hint).toBeHidden()
      for (const appearance of ['light', 'dark', 'paper'] as const) {
        await page.evaluate(value => {
          document.documentElement.dataset.appearance = value
          document.body.dataset.appearance = value
        }, appearance)
        const before = await menu.boundingBox()
        // Send a real tap even though the menu item is semantically disabled.
        await chat.tap({ force: true })
        await expect(hint).toHaveText('Wait for this turn to finish before switching.')
        expect(await menu.boundingBox()).toEqual(before)
        const box = await hint.boundingBox()
        expect(box!.y).toBeGreaterThanOrEqual(before!.y + before!.height)
        expect(box!.x + box!.width).toBeLessThanOrEqual(390)
        await page.screenshot({ path: testInfo.outputPath(`menu-hint-${appearance}.png`) })
      }
      await handoff.tap({ force: true })
      await expect(hint).toHaveText('Handoff requires a confirmed conversation.')
      await expect(page.getByTestId('input-dialog')).toBeHidden()
      await expect(hint).toBeHidden({ timeout: 3500 })
      await expect(menu).toBeVisible()
      await chat.tap({ force: true })
      await page.evaluate(next => window.__farmingEmitState?.(next), state(false, true))
      await expect(hint).toBeHidden()
      await chat.tap({ force: true })
      await expect(hint).toHaveText(/verified resumable session/)
      await chat.hover()
      await page.mouse.down()
      await page.evaluate(next => window.__farmingEmitState?.(next), state(false, false))
      await expect(chat).toBeEnabled()
      await expect(handoff).toBeEnabled()
      await page.mouse.up()
      await expect(hint).toBeHidden()
      await expect(menu).toBeVisible()
      await menu.getByRole('menuitem', { name: 'Settings' }).tap()
      await expect(page.getByTestId('code-settings-panel')).toBeVisible()
      expect(requests).toEqual([])
    })
  })

  test('switches Chat and Terminal from the Agent three-dot menu', {
    tag: ['@critical-behavior', '@behavior-CODE-RUNTIME-SWITCHING'],
  }, async ({ page, workspaceRoot }) => {
    const agentId = `agent-mobile-runtime-menu-${Date.now()}`
    const state = (mode: 'terminal' | 'chat'): FarmingState => ({
      agents: [runtimeMenuAgent(agentId, workspaceRoot, mode)],
      taskHistory: [],
      mainPageSessionKeys: ['agent-session:codex:mobile-runtime-menu-session'],
      mainAgentId: null,
      systemStats: null,
    })
    const requestedModes: string[] = []

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await installStateSocket(page, state('terminal'))
    await page.route(`/farming/api/agents/${agentId}`, async route => {
      const payload = route.request().postDataJSON() as { agentRuntimeMode?: string }
      requestedModes.push(payload.agentRuntimeMode || '')
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          restarted: true,
          restartedAgentId: agentId,
          agentRuntimeMode: payload.agentRuntimeMode,
        }),
      })
    })

    await openFarming(page)
    await revealMobileSidebar(page)
    const agentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await agentRow.getByTestId('code-agent-row-more').click()
    const menu = page.getByTestId('code-agent-context-menu')
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: /Switch to Chat|切换到对话/ }).click()
    await expect(menu).toBeHidden()
    await expect.poll(() => requestedModes).toEqual(['chat'])

    await page.evaluate(nextState => window.__farmingEmitState?.(nextState), state('chat'))
    await revealMobileSidebar(page)
    await agentRow.getByTestId('code-agent-row-more').click()
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: /Switch to Terminal|切换到终端/ }).click()
    await expect(menu).toBeHidden()
    await expect.poll(() => requestedModes).toEqual(['chat', 'terminal'])
  })

  test('keeps mobile actions compact and opens Settings from the page overflow menu', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await openFarming(page)
    await expect(page.getByTestId('code-mobile-topbar')).toBeVisible()
    await expect(page.getByTestId('code-mobile-topbar')).toContainText('Farming Code')
    await expect(page.getByTestId('code-mobile-topbar')).toContainText('Local server')
    await expectNoPageOverflow(page)

    await page.getByTestId('code-mobile-more').click()
    const mobileOptions = page.getByTestId('code-options-menu')
    await expect(mobileOptions).toBeVisible()
    await expect(mobileOptions.getByRole('menuitem', { name: 'Chat' })).toHaveCount(0)
    await expect(mobileOptions.getByRole('menuitem', { name: 'Terminal' })).toHaveCount(0)
    await expect(mobileOptions.getByRole('menuitem', { name: 'Share current page' })).toBeVisible()
    await expect(mobileOptions.getByRole('menuitem')).toHaveText(['Share current page', 'Settings'])
    await expect(page.getByTestId('code-mobile-more')).toHaveAttribute('aria-label', 'Open options')
    await mobileOptions.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await expect(mobileOptions).toHaveCount(0)
    await expect(page.getByTestId('code-settings-panel')).toBeVisible()
    await page.getByTestId('code-settings-panel').getByRole('button', { name: 'Back to navigation', exact: true }).click()
    await expect(page.getByTestId('code-settings-panel')).toBeHidden()
    await expect(page.getByTestId('code-empty-workspace')).toContainText('Start or select an agent')
    const inactiveComposerInput = page.getByTestId('code-composer-input')
    await expect(inactiveComposerInput).toHaveAttribute('placeholder', 'Open an agent terminal first')
    await expect(inactiveComposerInput).toBeDisabled()

    await page.getByTestId('code-empty-workspace').getByRole('button', { name: 'New Agent' }).click()
    await expect(page.getByTestId('input-dialog')).toContainText('Start New Agent')
    await expect(page.getByTestId('input-dialog-close')).toHaveAttribute('aria-label', 'Close')
    await expect(page.getByTestId('agent-list-status')).toBeHidden({ timeout: 30_000 })
    await expect(page.locator('.input-dialog .group-label').first()).toContainText(/coding agents|other/i)
    await page.getByTestId('input-dialog-close').click()
    await expect(page.getByTestId('input-dialog')).toBeHidden()

    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.getByTestId('code-sidebar-options')).toBeVisible()
    await page.getByTestId('code-sidebar-options').click()
    const settingsPanel = page.getByTestId('code-settings-panel')
    await expect(settingsPanel).toBeVisible()
    await settingsPanel.getByRole('button', { name: '中文' }).click()
    await expect(settingsPanel.getByRole('button', { name: '中文' })).toHaveClass(/active/)
    await settingsPanel.getByRole('button', { name: '关闭' }).click()
    await expect.poll(() => page.locator('body').getAttribute('data-appearance')).toBe('light')

    const settingsResponse = await page.request.get('/farming/api/settings')
    const settingsData = await settingsResponse.json()
    expect(settingsData.settings?.appearance).toBe('light')
    expect(settingsData.settings?.language).toBe('zh')

  })

  test('keeps long Chat lines and the running answer fully visible above the mobile composer', { tag: '@iphone-human' }, async ({ page, workspaceRoot }, testInfo) => {
    const projectDir = path.join(workspaceRoot, 'mobile-transcript-status')
    fs.mkdirSync(path.join(projectDir, 'src/components/code'), { recursive: true })
    fs.mkdirSync(path.join(projectDir, 'backend/tests'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'src/components/code/useMobileComposerHeight.ts'), 'export const mobile = true\n')
    fs.writeFileSync(path.join(projectDir, 'backend/tests/test-mobile.js'), 'console.log("mobile")\n')
    const sessionId = `019f-mobile-status-${Date.now()}`
    const agentId = `agent-mobile-status-${Date.now()}`
    const providerSessionKey = `agent-session:codex:${sessionId}`

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await installStateSocket(page, {
      agents: [{
        id: agentId,
        command: 'codex',
        cwd: projectDir,
        projectWorkspace: projectDir,
        output: '',
        previewText: 'Codex mobile transcript fixture',
        status: 'running',
        isMain: false,
        activityLevel: 'warm',
        lastActivity: Date.now(),
        attentionScore: 0,
        isZombie: false,
        providerSessionProvider: 'codex',
        providerHomeId: 'default',
        providerHomePath: '',
        providerSessionId: sessionId,
        providerSessionKey,
        providerSessionSource: 'acp-load',
        providerCapabilities: {
          supportedRuntimes: ['terminal', 'acp'],
          runtimeSwitch: true,
          terminalProfile: true,
          terminalComposerInput: 'bracketed-paste',
          slashCommandDiscovery: true,
          goals: false,
          goalSubmission: null,
          terminalSessionFork: true,
          sessionFork: true,
          chatRuntime: 'acp',
          supportsChat: true,
          supportsSteer: true,
        },
        runtimeBinding: {
          kind: 'acp',
          state: 'working',
          error: '',
          stopReason: '',
          supportsSteer: false,
          supportsFork: false,
          pendingPermission: null,
          pendingPermissions: [],
          pendingElicitation: null,
          pendingElicitations: [],
          activeElicitations: [],
          sessionUpdatedAt: new Date().toISOString(),
          sessionRevision: 1,
        },
        runtimeObservation: {
          kind: 'codex',
          phase: 'working',
          confidence: 'authoritative',
          source: 'structured-runtime',
          observerVersion: 'mobile-status-fixture',
          observedAt: Date.now(),
        },
        terminalBusy: true,
      }],
      taskHistory: [],
      mainPageSessionKeys: [providerSessionKey],
      mainAgentId: null,
      systemStats: null,
    })
    await page.route(/\/farming\/api\/agents\/[^/]+\/acp-transcript(?:\?.*)?$/, async route => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          transcript: {
            sessionId,
            state: 'working',
            revision: 1,
            entries: [
              {
                id: 'completed-user',
                type: 'message',
                role: 'user',
                content: [{ type: 'text', text: 'Keep long mobile transcript content readable without horizontal scrolling.' }],
              },
              {
                id: 'completed-answer',
                type: 'message',
                role: 'assistant',
                _meta: { codex: { phase: 'final_answer' } },
                content: [{ type: 'text', text: [
                  'Mobile chat should wrap long commands and paths:',
                  '',
                  '```bash',
                  'node backend/tests/test-mobile.js --workspace /very/long/workspace/path/that/should/wrap/instead/of/creating/a-horizontal-scrollbar --mode mobile-chat',
                  '```',
                  '',
                  'Inline paths such as `src/components/code/useMobileComposerHeight.ts` should wrap too.',
                  '',
                  'Unbroken identifier: mobile_transcript_0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz.',
                  '',
                  'Long URL: https://example.com/mobile/transcript/0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz',
                ].join('\n') }],
              },
              {
                id: 'running-user',
                type: 'message',
                role: 'user',
                content: [{ type: 'text', text: 'Continue and keep the file changes close to the composer.' }],
              },
              {
                id: 'running-answer',
                type: 'message',
                role: 'assistant',
                _meta: { codex: { phase: 'final_answer' } },
                content: [{ type: 'text', text: 'The live answer keeps growing while its final line remains fully visible above the composer.' }],
              },
            ],
          },
        }),
      })
    })
    await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?.*)?$/, async route => {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          session: {
            sessionId,
            state: 'working',
            revision: 1,
            entries: [],
            availableCommands: [],
            configOptions: [],
          },
        }),
      })
    })
    await page.route(`/farming/api/agents/${agentId}`, async route => {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true }) })
    })

    await openFarming(page)
    await expect(page.getByTestId('code-mobile-topbar')).toBeVisible()
    await revealMobileSidebar(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    await expect(page.getByTestId('code-agent-transcript')).toBeVisible()
    await expect.poll(() => page.getByTestId('code-sidebar').evaluate(element => (
      element.getBoundingClientRect().right <= 1
    ))).toBe(true)
    await page.getByTestId('code-agent-transcript-scroll').evaluate(element => {
      element.scrollTop = element.scrollHeight
    })
    const composerInput = page.getByTestId('code-acp-composer-input')
    await composerInput.click()
    await composerInput.fill('follow up\nkeep compact')
    await expect(composerInput).toBeFocused()

    const transcriptScroller = page.getByTestId('code-agent-transcript-scroll')
    const jumpToLatest = page.getByTestId('code-agent-transcript-jump-bottom')
    const expectFollowingLatest = async () => {
      // Settle layout/ResizeObserver, but do not let a later transcript refresh
      // conceal a missed viewport resize by eventually scrolling to the bottom.
      await transcriptScroller.evaluate(() => new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }))
      expect(await transcriptScroller.evaluate(element => (
        Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop)
      ))).toBeLessThanOrEqual(1)
      await expect(jumpToLatest).toBeHidden()
    }
    await expectFollowingLatest()

    const metrics = await page.evaluate(() => {
      const composer = document.querySelector('[data-testid="code-acp-composer"]') as HTMLElement | null
      const input = document.querySelector('[data-testid="code-acp-composer-input"]') as HTMLElement | null
      const scroller = document.querySelector('[data-testid="code-agent-transcript-scroll"]') as HTMLElement | null
      const progressRows = document.querySelectorAll('.code-agent-transcript-progress')
      const runningTurn = document.querySelector(
        '.code-agent-transcript-turn.running:last-child',
      ) as HTMLElement | null
      const runningStatusRow = runningTurn?.querySelector(
        '.code-agent-transcript-status-row',
      ) as HTMLElement | null
      const runningAnswer = document.querySelector(
        '.code-agent-transcript-turn.running:last-child .code-agent-transcript-answer',
      ) as HTMLElement | null
      const completedAnswer = document.querySelector(
        '.code-agent-transcript-turn:not(.running) .code-agent-transcript-answer',
      ) as HTMLElement | null
      const completedMarkdown = completedAnswer?.querySelector(
        '.code-agent-transcript-assistant.code-markdown-preview',
      ) as HTMLElement | null
      const wrappedLineCount = (prefix: string) => {
        const paragraph = Array.from(completedMarkdown?.querySelectorAll('p') ?? [])
          .find(candidate => candidate.textContent?.startsWith(prefix))
        if (!paragraph) return 0
        const range = document.createRange()
        range.selectNodeContents(paragraph)
        return range.getClientRects().length
      }
      const runningPlaceholder = document.querySelector('.code-agent-transcript-turn.running:last-child .code-agent-transcript-placeholder') as HTMLElement | null
      const runningPlaceholderStyle = runningPlaceholder ? getComputedStyle(runningPlaceholder) : null
      const inputStyle = input ? getComputedStyle(input) : null
      return {
        innerWidth: window.innerWidth,
        documentScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        transcriptPaddingLeft: scroller ? Number.parseFloat(getComputedStyle(scroller).paddingLeft) : 0,
        transcriptPaddingRight: scroller ? Number.parseFloat(getComputedStyle(scroller).paddingRight) : 0,
        composerHeight: Math.round(composer?.getBoundingClientRect().height ?? 0),
        inputHeight: Math.round(input?.getBoundingClientRect().height ?? 0),
        inputLineHeight: Number.parseFloat(inputStyle?.lineHeight ?? '0'),
        inputVerticalInsets: inputStyle
          ? Number.parseFloat(inputStyle.paddingTop) + Number.parseFloat(inputStyle.paddingBottom)
            + Number.parseFloat(inputStyle.borderTopWidth) + Number.parseFloat(inputStyle.borderBottomWidth)
          : 0,
        inputEditable: input?.getAttribute('contenteditable'),
        inputMode: input?.getAttribute('inputmode'),
        inputMultiline: input?.getAttribute('aria-multiline'),
        inputRole: input?.getAttribute('role'),
        placeholderVisible: Boolean(
          runningPlaceholderStyle
          && runningPlaceholderStyle.display !== 'none'
          && runningPlaceholderStyle.visibility !== 'hidden'
        ),
        progressRowCount: progressRows.length,
        runningStatusPosition: runningStatusRow ? getComputedStyle(runningStatusRow).position : '',
        runningTurnGapToScrollerBottom: runningTurn && scroller
          ? Math.round(scroller.getBoundingClientRect().bottom - runningTurn.getBoundingClientRect().bottom)
          : -1,
        answerHeight: Math.round(runningAnswer?.getBoundingClientRect().height ?? 0),
        completedAnswerScrollWidth: completedAnswer?.scrollWidth ?? 0,
        completedAnswerClientWidth: completedAnswer?.clientWidth ?? 0,
        completedMarkdownScrollWidth: completedMarkdown?.scrollWidth ?? 0,
        completedMarkdownClientWidth: completedMarkdown?.clientWidth ?? 0,
        completedMarkdownWordBreak: completedMarkdown ? getComputedStyle(completedMarkdown).wordBreak : '',
        longIdentifierLineCount: wrappedLineCount('Unbroken identifier:'),
        longUrlLineCount: wrappedLineCount('Long URL:'),
        scrollerGapToComposer: scroller && composer
          ? Math.round(composer.getBoundingClientRect().top - scroller.getBoundingClientRect().bottom)
          : -1,
      }
    })
    expect(metrics.documentScrollWidth).toBe(metrics.innerWidth)
    expect(metrics.bodyScrollWidth).toBe(metrics.innerWidth)
    expect(metrics.transcriptPaddingLeft).toBeGreaterThanOrEqual(10)
    expect(metrics.transcriptPaddingRight).toBeGreaterThanOrEqual(10)
    expect(metrics.composerHeight).toBeLessThanOrEqual(118)
    // The two explicit lines must remain fully readable at the touch font size,
    // without growing an extra blank row or relying on a desktop pixel bound.
    expect(metrics.inputLineHeight).toBeGreaterThan(0)
    expect(Math.abs(metrics.inputHeight - (2 * metrics.inputLineHeight + metrics.inputVerticalInsets))).toBeLessThanOrEqual(1)
    expect(metrics.inputEditable).toBe('true')
    expect(metrics.inputMode).toBe('text')
    expect(metrics.inputMultiline).toBe('true')
    expect(metrics.inputRole).toBe('textbox')
    expect(metrics.placeholderVisible).toBe(false)
    expect(metrics.progressRowCount).toBe(0)
    expect(metrics.runningStatusPosition).not.toBe('fixed')
    expect(metrics.runningTurnGapToScrollerBottom).toBeGreaterThanOrEqual(0)
    expect(metrics.answerHeight).toBeGreaterThan(40)
    expect(metrics.completedAnswerScrollWidth).toBeLessThanOrEqual(metrics.completedAnswerClientWidth)
    expect(metrics.completedMarkdownScrollWidth).toBeLessThanOrEqual(metrics.completedMarkdownClientWidth)
    expect(metrics.completedMarkdownWordBreak).toBe('break-word')
    expect(metrics.longIdentifierLineCount).toBeGreaterThan(1)
    expect(metrics.longUrlLineCount).toBeGreaterThan(1)
    expect(metrics.scrollerGapToComposer).toBeGreaterThanOrEqual(0)

    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.locator('body').evaluate((body, value) => {
        body.dataset.appearance = value
      }, appearance)
      await page.screenshot({
        path: testInfo.outputPath(`mobile-chat-long-lines-${appearance}.png`),
        fullPage: false,
      })
    }

    // A viewport-only resize must use the same follow intent as new content.
    for (const draft of ['one\ntwo\nthree\nfour', 'short']) {
      const previousHeight = await transcriptScroller.evaluate(element => element.clientHeight)
      await selectText(composerInput, 0)
      await composerInput.evaluate((element, text) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      }, draft)
      await expectValue(composerInput, draft)
      await expect.poll(() => transcriptScroller.evaluate(element => element.clientHeight)).not.toBe(previousHeight)
      await expectFollowingLatest()
    }

    // Enter reading mode through the existing touch gesture path. Wait out its
    // 420ms momentum lock so a resize cannot pass merely because of that lock.
    const readingTop = await transcriptScroller.evaluate(element => {
      element.dispatchEvent(new Event('touchstart', { bubbles: true }))
      element.scrollTop = Math.max(1, element.scrollTop - 240)
      element.dispatchEvent(new Event('scroll', { bubbles: true }))
      element.dispatchEvent(new Event('touchend', { bubbles: true }))
      return element.scrollTop
    })
    await expect(jumpToLatest).toBeVisible()
    await page.waitForTimeout(450)
    for (const draft of ['one\ntwo\nthree\nfour', 'short']) {
      const previousHeight = await transcriptScroller.evaluate(element => element.clientHeight)
      await selectText(composerInput, 0)
      await composerInput.evaluate((element, text) => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', text)
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      }, draft)
      await expectValue(composerInput, draft)
      await expect.poll(() => transcriptScroller.evaluate(element => element.clientHeight)).not.toBe(previousHeight)
      await expect.poll(() => transcriptScroller.evaluate(element => element.scrollTop)).toBeCloseTo(readingTop, 0)
      await expect(jumpToLatest).toBeVisible()
    }
    await jumpToLatest.click()
    await expectFollowingLatest()
  })

  test('returns to a remote shell, opens files, and uses touch-accessible blame', { tag: '@iphone-human' }, async ({ page, workspaceRoot, isMobile }) => {
    const projectDir = path.join(workspaceRoot, 'mobile-project')
    fs.mkdirSync(projectDir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'README.md'), [
      '# Mobile project',
      'mobile-target-line',
      'blame-target-line',
      '',
    ].join('\n'))
    git(projectDir, ['init'])
    git(projectDir, ['config', 'user.email', 'mobile-story@example.com'])
    git(projectDir, ['config', 'user.name', 'Mobile Story'])
    git(projectDir, ['add', 'README.md'])
    git(projectDir, ['commit', '-m', 'Seed mobile README'])
    fs.writeFileSync(path.join(projectDir, 'README.md'), '# Mobile project\nmobile-target-line\nchanged-blame-target-line\n')
    git(projectDir, ['-c', 'user.name=Second Mobile Story', 'commit', '-am', 'Change mobile blame target'])

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await openFarming(page)
    await expect(page.getByTestId('code-mobile-topbar')).toBeVisible()
    await expectNoPageOverflow(page)

    await revealMobileSidebar(page)
    await openNewAgentDialog(page)
    const agentId = await startMobileAgentFromOpenDialog(page, 'bash', projectDir)
    await expect(page.getByTestId('code-mobile-topbar')).toContainText(path.basename(projectDir))
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    await expectNoPageOverflow(page)

    // Chromium exposes SpeechRecognition even in a touch-sized viewport;
    // iOS Safari usually does not. The mobile composer should follow the
    // capability rather than hard-code one browser's result.
    const mobileMic = page.getByTestId('code-composer-mic')
    if (await mobileMic.count()) {
      await expect(mobileMic).toBeVisible()
    }
    await expect(page.getByTestId('code-composer-send')).toBeVisible()
    const composerInput = page.getByTestId('code-composer-input')
    expect(await composerInput.evaluate(element => element.tagName)).toBe('TEXTAREA')
    await expect(composerInput).toHaveAttribute('autocorrect', 'off')
    await expect(composerInput).toHaveAttribute('autocapitalize', 'none')
    await expect(composerInput).toHaveAttribute('spellcheck', 'false')
    await expect(composerInput).toHaveAttribute('data-lpignore', 'true')
    await expect(composerInput).toHaveAttribute('data-1p-ignore', 'true')
    await expect(composerInput).toHaveAttribute('data-bwignore', 'true')
    await expect(composerInput).toHaveAttribute('data-form-type', 'other')
    expect(await composerInput.evaluate(element => element.getAttribute('role'))).toBeNull()
    await expect(composerInput).toHaveAttribute('autocomplete', 'off')
    expect(await composerInput.evaluate(element => element.getAttribute('aria-autocomplete'))).toBeNull()
    await expect(composerInput).toHaveAttribute('inputmode', 'text')
    await expect(composerInput).toHaveAttribute('name', 'farming-chat-message')
    await composerInput.focus()
    await expect(composerInput).toBeFocused()
    await expect(page.locator('input[type="password"], input[autocomplete="new-password"]')).toHaveCount(0)
    const terminalInput = page.locator('.xterm-helper-textarea').first()
    if (await terminalInput.count()) {
      await expect(terminalInput).toHaveAttribute('autocomplete', 'off')
      await expect(terminalInput).toHaveAttribute('autocorrect', 'off')
      await expect(terminalInput).toHaveAttribute('autocapitalize', 'none')
      await expect(terminalInput).toHaveAttribute('data-form-type', 'other')
    }
    const compactComposerMetrics = await page.getByTestId('code-composer').evaluate(element => {
      const rect = element.getBoundingClientRect()
      const input = element.querySelector('[data-testid="code-composer-input"]') as HTMLElement | null
      const inputRect = input?.getBoundingClientRect()
      return { height: rect.height, inputHeight: inputRect?.height ?? 0 }
    })
    expect(compactComposerMetrics.height).toBeLessThanOrEqual(100)
    expect(compactComposerMetrics.inputHeight).toBeGreaterThanOrEqual(22)
    expect(compactComposerMetrics.inputHeight).toBeLessThanOrEqual(52)
    await composerInput.fill(['line one', 'line two', 'line three', 'line four'].join('\n'))
    await expect.poll(async () => page.getByTestId('code-composer').evaluate(element => {
      const input = element.querySelector('[data-testid="code-composer-input"]') as HTMLElement | null
      const inputRect = input?.getBoundingClientRect()
      return inputRect?.height ?? 0
    })).toBeGreaterThanOrEqual(56)
    const expandedComposerMetrics = await page.getByTestId('code-composer').evaluate(element => {
      const input = element.querySelector<HTMLTextAreaElement>('[data-testid="code-composer-input"]')!
      return { height: element.getBoundingClientRect().height, inputHeight: input.getBoundingClientRect().height }
    })
    // Growing the draft adds textarea height, while the compact controls keep
    // their geometry. Long-input bounds are covered by the Composer story.
    expect(expandedComposerMetrics.height - expandedComposerMetrics.inputHeight)
      .toBeCloseTo(compactComposerMetrics.height - compactComposerMetrics.inputHeight, 0)
    await composerInput.fill('')

    const marker = `mobile-story-${Date.now()}`
    await composerInput.click()
    await page.keyboard.insertText(`echo ${marker}`)
    await expect(composerInput).toHaveValue(`echo ${marker}`)
    await page.keyboard.press('Enter')
    if (isMobile) {
      await expect(composerInput).toHaveValue(`echo ${marker}\n`)
      await page.getByTestId('code-composer-send').click()
    }
    await expect(composerInput).toHaveValue('')
    await expect.poll(async () => {
      return terminalCheckpointOutput(page, agentId)
    }).toContain(marker)

    await revealMobileSidebar(page)
    const filesSection = page.getByTestId('code-files-section').first()
    const filesToggle = filesSection.getByRole('button', { name: /^Files$/ })
    if (await filesToggle.getAttribute('aria-expanded') === 'false') {
      await filesToggle.click()
    }
    await openFileSearch(filesSection)
    const fileSearch = filesSection.getByPlaceholder('Search or path:line')
    await expect(fileSearch).toHaveAttribute('type', 'search')
    await expect(fileSearch).toHaveAttribute('autocomplete', 'off')
    await expect(fileSearch).toHaveAttribute('autocorrect', 'off')
    await expect(fileSearch).toHaveAttribute('autocapitalize', 'none')
    await expect(fileSearch).toHaveAttribute('spellcheck', 'false')
    await expect(fileSearch).toHaveAttribute('data-form-type', 'other')
    await fileSearch.fill('README.md:2')
    await expect(page.getByTestId('code-file-search-results')).toBeVisible()
    await page.getByTestId('code-file-search-results').getByRole('option').first().click()

    await expect(page.getByTestId('code-file-editor')).toBeVisible()
    await expect(page.getByTestId('code-mobile-topbar')).toContainText('README.md')
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expect.poll(() => fileEditorPosition(page)).toEqual({ lineNumber: 2, column: 1 })
    await expectNoPageOverflow(page)

    const sourcePreviewToggle = page.getByRole('button', { name: 'Show Markdown source' })
    if (await sourcePreviewToggle.isVisible()) {
      await sourcePreviewToggle.click()
    }
    const nativeSource = page.getByTestId('code-file-touch-source')
    if (isMobile) {
      await expect(nativeSource.getByRole('textbox')).toBeVisible()
      await expect(page.getByTestId('code-file-monaco')).toBeHidden()
      await expect(nativeSource.getByTestId('code-file-touch-line-actions')).toHaveText('Line 2')
      await nativeSource.getByTestId('code-file-touch-line-actions').tap()
    } else {
      await expect(page.getByTestId('code-file-monaco')).toBeVisible()
      await page.getByTestId('code-file-monaco').click({ button: 'right', position: { x: 42, y: 38 } })
    }
    const editorContextMenu = page.getByTestId('code-editor-context-menu')
    await expect(editorContextMenu).toBeVisible()
    await expect(editorContextMenu.getByRole('menuitem').first()).not.toBeFocused()
    await editorContextMenu.getByRole('menuitem', { name: 'Annotate with Blame' }).click()
    const annotation = isMobile ? nativeSource.getByTestId('code-file-touch-blame')
      : page.locator('.code-file-inline-blame[data-line-number="2"]')
    if (!isMobile) await expect(page.locator('.code-file-inline-blame')).toHaveCount(3)
    await expect(annotation).toHaveAttribute('data-line-number', '2')
    await expect(annotation).toContainText('Mobile Story')
    await annotation.click()
    const detail = page.getByTestId('code-file-blame-detail')
    await expect(detail).toContainText('Seed mobile README')
    await page.keyboard.press('Escape')
    await expect(detail).toHaveCount(0)
    if (isMobile) {
      await nativeSource.getByRole('textbox').evaluate((element: HTMLTextAreaElement) => {
        const start = element.value.indexOf('changed-blame-target-line')
        element.setSelectionRange(start, start)
      })
      await expect(nativeSource.getByTestId('code-file-touch-line-actions')).toHaveText('Line 3')
      await expect(annotation).toHaveAttribute('data-line-number', '3')
      await expect(annotation).toContainText('Second Mobile Story')
      await annotation.tap()
      await expect(detail).toContainText('Change mobile blame target')
      await expect(detail).toContainText('Second Mobile Story')
      await page.keyboard.press('Escape')
    }
    await expectNoPageOverflow(page)

    await page.getByTestId('code-mobile-back').click()
    await expect(page.locator(`[data-testid="code-terminal-pane"][data-agent-id="${agentId}"]`)).toBeVisible()
    await revealMobileSidebar(page)
    await page.getByTestId('code-nav-search').click()
    await expect(page.getByTestId('code-mobile-topbar')).toContainText('Search')
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expectNoPageOverflow(page)

    await revealMobileSidebar(page)
    await page.getByTestId('code-nav-history').click()
    await expect(page.getByTestId('code-mobile-topbar')).toContainText('History')
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expectNoPageOverflow(page)
  })
})
