import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

test('transferred session appears in History, opens in read-only preview, and renders across Light, Dark, and Paper', async ({ page, workspaceRoot }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const sessionId = `01999999-aaaa-7bbb-8ccc-${crypto.randomBytes(6).toString('hex')}`
  const demoWorkspace = '/repo/e2e-transfer-demo'
  const rolloutLines = [
    JSON.stringify({
      timestamp: '2026-12-04T12:00:00Z',
      type: 'session_meta',
      payload: { id: sessionId, cwd: demoWorkspace, timestamp: '2026-12-04T12:00:00Z' },
    }),
    JSON.stringify({
      timestamp: '2026-12-04T12:00:01Z',
      type: 'event_msg',
      payload: { type: 'user_message', message: 'Check cross-machine session transfer preview' },
    }),
    JSON.stringify({
      timestamp: '2026-12-04T12:00:02Z',
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'Offline read-only preview renders cleanly without launching an agent process.' },
    }),
  ].join('\n') + '\n'
  const payloadBuf = Buffer.from(rolloutLines, 'utf8')
  const sha256 = crypto.createHash('sha256').update(payloadBuf).digest('hex')
  const operationId = `op_e2e_${crypto.randomBytes(8).toString('hex')}`

  // 1. Push the session through the live Farming transfer HTTP API
  const negResp = await page.request.post('/farming/api/agent-sessions/transfer/negotiate', {
    data: {
      operationId,
      manifest: {
        provider: 'codex',
        sessionId,
        title: 'Cross-machine transfer preview demo',
        sourceHost: 'demo-laptop',
        sourceWorkspace: demoWorkspace,
        createdAt: '2026-12-04T12:00:00Z',
        updatedAt: '2026-12-04T12:00:02Z',
        files: [{ role: 'codex-rollout', mode: 'append', size: payloadBuf.length, sha256 }],
      },
    },
  })
  expect(negResp.ok(), await negResp.text()).toBeTruthy()

  const blobResp = await page.request.put(
    `/farming/api/agent-sessions/transfer/${encodeURIComponent(operationId)}/blob?role=codex-rollout&kind=whole`,
    {
      headers: { 'Content-Type': 'application/octet-stream' },
      data: payloadBuf,
    },
  )
  expect(blobResp.ok(), await blobResp.text()).toBeTruthy()

  const commitResp = await page.request.post(
    `/farming/api/agent-sessions/transfer/${encodeURIComponent(operationId)}/commit`,
  )
  expect(commitResp.ok(), await commitResp.text()).toBeTruthy()

  try {
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    await openFarming(page)

    // 2. Open History and verify pushed session appears and opens in read-only preview
    await page.getByTestId('code-nav-history').click()
    const card = page.locator(`[data-testid="code-session-history-card"][data-session-handle*="${sessionId}"]`)
    await expect(card).toBeVisible({ timeout: 15_000 })
    await card.getByTestId('code-session-history-preview').click()

    const preview = page.getByTestId('code-history-session-preview')
    await expect(preview).toBeVisible({ timeout: 15_000 })
    await expect(preview.getByTestId('code-history-preview-readonly-badge')).toHaveText('只读预览')
    await expect(preview).toContainText('Check cross-machine session transfer preview')
    await expect(preview).toContainText('Offline read-only preview renders cleanly without launching an agent process.')
    await expect(preview.getByTestId('code-history-preview-resume')).toBeVisible()

    // 3. Visual capture across all three supported themes (Light, Dark, Paper)
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate((value) => {
        document.body.dataset.appearance = value
        document.documentElement.dataset.appearance = value
      }, appearance)
      await page.evaluate(() => document.fonts.ready)
      const shotPath = testInfo.outputPath(`history-session-preview-${appearance}.png`)
      const capture = await page.screenshot({ path: shotPath, animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
    }

    // 4. Direct deep link (?ftarget=session&provider=codex&session=<id>) lands directly in read-only preview
    await page.goto(`/farming/?ftarget=session&provider=codex&session=${encodeURIComponent(sessionId)}`)
    await expect(page.getByTestId('code-history-session-preview')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('code-history-session-preview')).toContainText('Offline read-only preview renders cleanly')

    // 5. Back returns cleanly to History list
    await page.getByTestId('code-history-preview-back').click()
    await expect(card).toBeVisible()
  } finally {
    // Clean up pushed fixture from test Codex home if located under CODEX_HOME
    const codexHome = process.env.CODEX_HOME
    if (codexHome) {
      const targetDir = path.join(codexHome, 'sessions', '2026', '12', '04')
      const entries = await fs.readdir(targetDir).catch(() => [])
      for (const name of entries) {
        if (name.includes(sessionId)) {
          await fs.rm(path.join(targetDir, name), { force: true }).catch(() => {})
        }
      }
    }
  }
})
