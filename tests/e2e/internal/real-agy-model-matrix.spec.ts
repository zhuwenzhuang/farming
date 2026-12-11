import type { Page } from '@playwright/test'
import { expect, openFarming, test } from '../fixtures'

type ConfigOptionSnapshot = {
  id: string
  type: string
  currentValue?: string | boolean
  options?: Array<{ value: string; name?: string } | { options: Array<{ value: string; name?: string }> }>
}

async function readSessionConfig(page: Page, agentId: string): Promise<{
  state: string
  error: string
  configOptions: ConfigOptionSnapshot[]
}> {
  const response = await page.request.get(`/farming/api/agents/${agentId}/acp-session?includeEntries=0`)
  expect(response.ok(), await response.text()).toBeTruthy()
  const payload = await response.json() as {
    session?: { state?: string; error?: string; configOptions?: ConfigOptionSnapshot[] }
  }
  return {
    state: payload.session?.state || '',
    error: payload.session?.error || '',
    configOptions: payload.session?.configOptions || [],
  }
}

function optionValue(options: ConfigOptionSnapshot[], id: string): string {
  const match = options.find(option => option.id === id)
  return typeof match?.currentValue === 'string' ? match.currentValue : ''
}

async function clickAndWaitForPatch(page: Page, agentId: string, action: () => Promise<void>) {
  const patchPath = `/farming/api/agents/${agentId}/acp-session`
  const [patchResponse] = await Promise.all([
    page.waitForResponse(response => (
      response.request().method() === 'PATCH'
      && new URL(response.url()).pathname === patchPath
    ), { timeout: 30_000 }),
    action(),
  ])
  expect(patchResponse.status(), `PATCH ${patchPath} failed: ${await patchResponse.text()}`).toBe(200)
}

async function clickMatrixCell(page: Page, testId: string) {
  const cell = page.getByTestId(testId)
  await expect(cell).toBeVisible()
  await expect(cell).toBeEnabled()
  const box = await cell.boundingBox()
  expect(box, `Bounding box missing for ${testId}`).not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

// FARMING_E2E_REAL_AGY=1 FARMING_E2E_AGY_AUTH_SOURCE=/path/to/signed-in-antigravity-home \
// FARMING_PLAYWRIGHT_INTERNAL=1 npx playwright test tests/e2e/internal/real-agy-model-matrix.spec.ts --project=chromium
test.skip(process.env.FARMING_E2E_REAL_AGY !== '1', 'Requires an isolated real agy login')

test('real agy quantum model matrix switches across atoms, 3-level models, Orchestrator, drag, and reload without errors', async ({ page, workspaceRoot }, info) => {
  test.setTimeout(180_000)
  const failedPatches: Array<{ status: number; body: string }> = []
  page.on('response', async response => {
    if (
      response.request().method() === 'PATCH'
      && response.url().includes('/acp-session')
      && response.status() >= 400
    ) {
      failedPatches.push({ status: response.status(), body: await response.text().catch(() => '') })
    }
  })

  const settings = await page.request.post('/farming/api/settings', {
    data: { language: 'zh', appearance: 'paper' },
  })
  expect(settings.ok()).toBeTruthy()

  const created = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(created.ok(), await created.text()).toBeTruthy()
  const { agentId } = await created.json() as { agentId: string }

  const assertNoAcpErrorBanner = async () => {
    await expect(page.getByTestId('code-acp-error')).toHaveCount(0)
    await expect(page.getByTestId('code-acp-config-deferred-error')).toHaveCount(0)
    const snap = await readSessionConfig(page, agentId)
    expect(snap.error, `Unexpected backend session error: ${snap.error}`).toBe('')
    return snap
  }

  try {
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()

    // Wait for real agy to finish advertising its model catalog
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return snap.configOptions.some(option => option.id === 'model')
    }, { timeout: 45_000, message: 'Real agy must advertise its live model catalog' }).toBe(true)

    const pickerTrigger = page.getByTestId('code-acp-model-picker')
    await expect(pickerTrigger).toBeVisible()
    await expect(pickerTrigger).toBeEnabled()
    await pickerTrigger.click()

    const matrix = page.getByTestId('code-model-matrix-picker')
    await expect(matrix).toBeVisible()
    await expect(matrix).toHaveAttribute('data-quantum', 'on')
    await expect(matrix).toHaveAttribute('data-boosts', 'hidden')
    await expect(matrix).toHaveAttribute('data-advanced', 'closed')
    await expect(matrix.locator('.code-model-matrix-rocker')).toHaveCount(0)
    await expect(matrix.locator('.code-model-matrix-fast')).toHaveCount(0)

    const rowLabels = await matrix.locator('.code-model-matrix-label-text').allTextContents()
    expect(rowLabels).toEqual(['4 Neon', '4 Carbon', '4 Hydrogen', 'Argon', 'Opus 5.5', 'Sonnet 5.5'])

    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-01-initial-paper.png'),
      animations: 'disabled',
    })

    // 1. Switch to 4 Neon low (0% bar) and then 4 Neon xhigh (100% bar)
    const initialSnap = await assertNoAcpErrorBanner()
    if (optionValue(initialSnap.configOptions, 'model') !== 'gemini-4-neon'
      || optionValue(initialSnap.configOptions, 'thought_level') !== 'low') {
      await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-neon-low'))
    }
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:low')
    const scope = page.getByTestId('code-model-matrix-scope')
    await expect(scope).toContainText('10 Ne')
    await expect(scope).toContainText('0.00 eV')
    await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*0%/)
    await assertNoAcpErrorBanner()

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-neon-xhigh'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:xhigh')
    await expect(scope).toContainText('20.30 eV')
    await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*100%/)
    await expect(matrix).toHaveAttribute('data-neon-glow', 'on')
    await assertNoAcpErrorBanner()

    // 2. Toggle Orchestrator ON & OFF under realistic 450ms PATCH latency:
    // Assert zero DOM unmount/remount, constant 452px width, zero error, continuous focus!
    let delayPatchMs = 450
    await page.route(`/farming/api/agents/${agentId}/acp-session`, async route => {
      if (route.request().method() === 'PATCH' && delayPatchMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayPatchMs))
      }
      await route.continue()
    })
    await page.evaluate(() => {
      const win = window as typeof window & {
        __liveRefs?: Record<string, Element | null>
        __liveCollapse?: boolean
        __liveRemoved?: boolean
        __liveMinWidth?: number
      }
      win.__liveRefs = {
        menu: document.querySelector('[data-testid="code-acp-model-menu"]'),
        matrix: document.querySelector('[data-testid="code-model-matrix-picker"]'),
        orch: document.querySelector('[data-testid="code-model-matrix-orchestrator"]'),
        canvas: document.querySelector('.code-model-matrix-scope-canvas'),
      }
      win.__liveCollapse = false
      win.__liveRemoved = false
      win.__liveMinWidth = 9999
      const sample = () => {
        const m = document.querySelector('[data-testid="code-acp-model-menu"]')
        const w = m ? Math.round(m.getBoundingClientRect().width) : 0
        if (w < (win.__liveMinWidth ?? 9999)) win.__liveMinWidth = w
        if (w < 440) win.__liveCollapse = true
        if (!win.__liveRefs?.matrix?.isConnected || !win.__liveRefs?.orch?.isConnected || !win.__liveRefs?.canvas?.isConnected) {
          win.__liveRemoved = true
        }
      }
      const mo = new MutationObserver(sample)
      mo.observe(document.body, { childList: true, subtree: true, attributes: true })
      sample()
    })

    const orchToggle = page.getByTestId('code-model-matrix-orchestrator')
    await expect(orchToggle).toBeEnabled()
    await expect(orchToggle).toHaveAttribute('aria-pressed', 'false')
    await orchToggle.focus()
    await clickAndWaitForPatch(page, agentId, () => orchToggle.click())
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return {
        model: optionValue(snap.configOptions, 'model'),
        hasThought: snap.configOptions.some(option => option.id === 'thought_level'),
      }
    }).toEqual({ model: 'gemini-pro-orchestrator-neon', hasThought: false })
    await expect(matrix).toHaveAttribute('data-advanced', 'closed')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'on')
    await expect(matrix).toHaveAttribute('data-row-reasoning', 'auto')
    await expect(orchToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(orchToggle).toBeFocused()
    await expect(scope).toContainText('Mol · Ne')
    await expect(scope.locator('.code-model-matrix-scope-status')).toHaveText('自动')
    await expect(scope.locator('.code-model-matrix-scope-meter')).toHaveCount(0)
    await expect(matrix.locator('.code-model-matrix-current')).toHaveText('Orchestrator (Neon)')
    await assertNoAcpErrorBanner()

    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-02-orchestrator-neon-paper.png'),
      animations: 'disabled',
    })

    // Toggle Orchestrator OFF under 450ms latency -> zero unmount, zero collapse, focus preserved!
    await clickAndWaitForPatch(page, agentId, () => orchToggle.click())
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:xhigh')
    await expect(orchToggle).toBeFocused()
    const liveContinuity = await page.evaluate(() => {
      const win = window as typeof window & {
        __liveRefs?: Record<string, Element | null>
        __liveCollapse?: boolean
        __liveRemoved?: boolean
        __liveMinWidth?: number
      }
      return {
        collapse: win.__liveCollapse,
        removed: win.__liveRemoved,
        minWidth: win.__liveMinWidth,
        menuSame: win.__liveRefs?.menu === document.querySelector('[data-testid="code-acp-model-menu"]'),
        matrixSame: win.__liveRefs?.matrix === document.querySelector('[data-testid="code-model-matrix-picker"]'),
        orchSame: win.__liveRefs?.orch === document.querySelector('[data-testid="code-model-matrix-orchestrator"]'),
        canvasSame: win.__liveRefs?.canvas === document.querySelector('.code-model-matrix-scope-canvas'),
      }
    })
    expect(liveContinuity).toEqual({
      collapse: false,
      removed: false,
      minWidth: 452,
      menuSame: true,
      matrixSame: true,
      orchSame: true,
      canvasSame: true,
    })
    delayPatchMs = 0

    // Re-enter Orchestrator ON for multi-model Orchestrator checks
    await clickAndWaitForPatch(page, agentId, () => orchToggle.click())
    await expect(matrix).toHaveAttribute('data-orchestrator', 'on')

    // 3. While Orchestrator ON, switch to Orchestrator (Carbon), then Orchestrator (Argon) (locked), then back to Orchestrator (Neon)
    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-pro-orchestrator-auto'))
    await expect.poll(async () => optionValue((await readSessionConfig(page, agentId)).configOptions, 'model'))
      .toBe('gemini-pro-orchestrator')
    await expect(scope).toContainText('Mol · C')
    await assertNoAcpErrorBanner()

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-pro-orchestrator-argon-auto'))
    await expect.poll(async () => optionValue((await readSessionConfig(page, agentId)).configOptions, 'model'))
      .toBe('gemini-pro-orchestrator-argon')
    await expect(scope).toContainText('Mol · Ar')
    await expect(orchToggle).toBeDisabled()
    await expect(orchToggle).toHaveAttribute('aria-pressed', 'true')
    await assertNoAcpErrorBanner()

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-pro-orchestrator-neon-auto'))
    await expect.poll(async () => optionValue((await readSessionConfig(page, agentId)).configOptions, 'model'))
      .toBe('gemini-pro-orchestrator-neon')
    await expect(orchToggle).toBeEnabled()

    // 4. Toggle Orchestrator OFF -> returns to gemini-4-neon with xhigh restored cleanly
    await clickAndWaitForPatch(page, agentId, () => orchToggle.click())
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:xhigh')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
    await expect(matrix).toHaveAttribute('data-row-reasoning', 'steps')
    await assertNoAcpErrorBanner()

    // 5. Click Carbon xhigh (4th dot, before Carbon is observed as 3-level) -> clamps cleanly to high!
    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-carbon-xhigh'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-carbon:high')
    await expect(page.getByTestId('code-model-matrix-cell-gemini-4-carbon-xhigh')).toHaveCount(0)
    // Unvisited 4-level Hydrogen must keep all 4 dots while 3-level Carbon is selected
    await expect(page.getByTestId('code-model-matrix-cell-gemini-4-hydrogen-xhigh')).toHaveCount(1)
    await expect(scope).toContainText('6 C')
    await expect(scope).toContainText('4.18 eV')
    await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*100%/)
    await assertNoAcpErrorBanner()

    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-03-carbon-3dots-paper.png'),
      animations: 'disabled',
    })

    // 6. Switch directly FROM 3-level Carbon (high) TO 4-level Neon (xhigh) in one click
    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-neon-xhigh'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:xhigh')
    await assertNoAcpErrorBanner()

    // 7. Switch across Hydrogen, Opus 5.5, and Sonnet 5.5
    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-hydrogen-medium'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-hydrogen:medium')
    await expect(scope).toContainText('1 H')

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-claude-opus-5-5-high'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('claude-opus-5-5:high')
    await expect(page.getByTestId('code-model-matrix-cell-claude-opus-5-5-xhigh')).toHaveCount(0)
    await expect(scope).toContainText('Opus')
    await expect(scope).toContainText('3 / 3')
    await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*100%/)

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-claude-sonnet-5-5-low'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('claude-sonnet-5-5:low')
    await expect(scope).toContainText('Sonnet')
    await expect(scope).toContainText('1 / 3')
    await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*0%/)
    await assertNoAcpErrorBanner()

    // 8. Direct switch FROM Sonnet 5.5 (standard) TO Argon (Orchestrator-only) and FROM Argon TO Hydrogen xhigh
    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-pro-orchestrator-argon-auto'))
    await expect.poll(async () => optionValue((await readSessionConfig(page, agentId)).configOptions, 'model'))
      .toBe('gemini-pro-orchestrator-argon')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'on')

    await clickAndWaitForPatch(page, agentId, () => clickMatrixCell(page, 'code-model-matrix-cell-gemini-4-hydrogen-xhigh'))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-hydrogen:xhigh')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
    await assertNoAcpErrorBanner()

    // 9. Horizontal drag across Neon row (low -> high)
    const neonLowBox = await page.getByTestId('code-model-matrix-cell-gemini-4-neon-low').boundingBox()
    const neonHighBox = await page.getByTestId('code-model-matrix-cell-gemini-4-neon-high').boundingBox()
    expect(neonLowBox && neonHighBox).toBeTruthy()
    await clickAndWaitForPatch(page, agentId, async () => {
      await page.mouse.move(neonLowBox!.x + neonLowBox!.width / 2, neonLowBox!.y + neonLowBox!.height / 2)
      await page.mouse.down()
      await page.mouse.move(neonHighBox!.x + neonHighBox!.width / 2, neonHighBox!.y + neonHighBox!.height / 2, { steps: 6 })
      await page.mouse.up()
    })
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:high')
    await assertNoAcpErrorBanner()

    // 10. Capture Dark (Orchestrator ON) and Light (Carbon 3-dots) live screenshots
    await clickAndWaitForPatch(page, agentId, () => orchToggle.click())
    await expect(matrix).toHaveAttribute('data-orchestrator', 'on')
    await page.evaluate(() => {
      document.body.dataset.appearance = 'dark'
      document.documentElement.dataset.appearance = 'dark'
    })
    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-04-orchestrator-dark.png'),
      animations: 'disabled',
    })

    // 10b. Verify Advanced toggle works cleanly while on Orchestrator (Neon)
    await page.getByTestId('code-model-matrix-advanced-toggle').click()
    await expect(matrix).toHaveAttribute('data-advanced', 'open')
    await expect(page.getByTestId('code-acp-model-submenu-trigger')).toContainText('Orchestrator (Neon)')
    await page.getByTestId('code-model-matrix-advanced-toggle').click()
    await expect(matrix).toHaveAttribute('data-advanced', 'closed')

    // 11. Reload page while on Orchestrator (Neon) -> matrix stays intact and toggle OFF restores default (not low)
    await page.reload()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await expect(pickerTrigger).toBeVisible()
    await expect(pickerTrigger).toBeEnabled()
    await pickerTrigger.click()
    await expect(matrix).toBeVisible()
    await expect(matrix).toHaveAttribute('data-advanced', 'closed')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'on')
    await expect(matrix).toHaveAttribute('data-row-reasoning', 'auto')
    await clickAndWaitForPatch(page, agentId, () => page.getByTestId('code-model-matrix-orchestrator').click())
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-neon:high')
    await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
    await assertNoAcpErrorBanner()

    // Clicking a row label directly switches model cleanly while preserving effort
    await clickAndWaitForPatch(page, agentId, () => (
      matrix.locator('.code-model-matrix-label-text', { hasText: '4 Carbon' }).click()
    ))
    await expect.poll(async () => {
      const snap = await readSessionConfig(page, agentId)
      return `${optionValue(snap.configOptions, 'model')}:${optionValue(snap.configOptions, 'thought_level')}`
    }).toBe('gemini-4-carbon:high')
    await expect(page.getByTestId('code-model-matrix-cell-gemini-4-hydrogen-xhigh')).toHaveCount(1)

    // Capture Light appearance on Carbon 3-dot row
    await page.evaluate(() => {
      document.body.dataset.appearance = 'light'
      document.documentElement.dataset.appearance = 'light'
    })
    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-05-carbon-light.png'),
      animations: 'disabled',
    })

    // 12. Mobile 390px viewport live capture
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => {
      document.body.dataset.appearance = 'paper'
      document.documentElement.dataset.appearance = 'paper'
    })
    await page.mouse.move(0, 0)
    await page.getByTestId('code-acp-model-menu').screenshot({
      path: info.outputPath('live-agy-06-mobile-paper.png'),
      animations: 'disabled',
    })

    expect(failedPatches, `Unexpected failed PATCH requests: ${JSON.stringify(failedPatches)}`).toEqual([])
  } finally {
    await page.request.delete(`/farming/api/control/agents/${agentId}`).catch(() => {})
  }
})
