import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

function pillMetrics(element: Element) {
  const style = getComputedStyle(element)
  return { fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor, color: style.color }
}

test('transferred session tags and note persist, filter History, and render in owner Preview and read-only shares across Light, Dark, and Paper', async ({ page, browser, workspaceRoot }, testInfo) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  if (process.env.FARMING_PLAYWRIGHT_AUTH === '1') await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  else await openFarming(page)
  const sessionId = `01999999-aaaa-7bbb-8ccc-${crypto.randomBytes(6).toString('hex')}`
  const demoWorkspace = '/repo/e2e-transfer-demo'
  const homeId = 'curation-demo'
  const homePath = path.join(workspaceRoot, 'session-preview-codex-home')
  await fs.mkdir(homePath, { recursive: true })
  const settingsResponse = await page.request.get('/farming/api/settings')
  expect(settingsResponse.ok()).toBeTruthy()
  const { settings: originalSettings } = await settingsResponse.json() as { settings: { language: string; instanceName: string; agentHomes?: Record<string, Array<{ id: string; path: string }>> } }
  const originalHomes = originalSettings.agentHomes ?? {}
  try {
    // Other tests may already have persisted sessions bound to the default Home.
    const configured = await page.request.post('/farming/api/settings', {
      data: {
        language: 'zh',
        instanceName: 'Farming demo',
        agentHomes: { ...originalHomes, codex: [...(originalHomes.codex || []), { id: homeId, path: homePath }] },
      },
    })
    expect(configured.ok(), await configured.text()).toBeTruthy()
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

    const negResp = await page.request.post('/farming/api/agent-sessions/transfer/negotiate', {
      data: {
        operationId,
        providerHomeId: homeId,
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
      { headers: { 'Content-Type': 'application/octet-stream' }, data: payloadBuf },
    )
    expect(blobResp.ok(), await blobResp.text()).toBeTruthy()

    const commitResp = await page.request.post(`/farming/api/agent-sessions/transfer/${encodeURIComponent(operationId)}/commit`)
    expect(commitResp.ok(), await commitResp.text()).toBeTruthy()
    await openFarming(page)

    // 2. A transferred session can be read and drafted against without resuming.
    await page.getByTestId('code-nav-history').click()
    const card = page.locator(`[data-testid="code-session-history-card"][data-session-handle*="${sessionId}"]`)
    const revealProject = async () => {
      const project = page.locator('.code-history-project-heading').filter({ hasText: demoWorkspace })
      await expect(project).toBeVisible()
      if (await project.getAttribute('aria-expanded') === 'false') await project.click()
    }
    await revealProject()
    await expect(card).toBeVisible({ timeout: 15_000 })
    await card.getByTestId('code-session-history-primary').click()

    const preview = page.getByTestId('code-history-session-preview')
    await expect(preview).toBeVisible({ timeout: 15_000 })
    await expect(preview.getByTestId('code-history-preview-readonly-badge')).toHaveCount(0)
    await expect(preview).toContainText('Check cross-machine session transfer preview')
    await expect(preview).toContainText('Offline read-only preview renders cleanly without launching an agent process.')
    await expect(preview.getByTestId('code-acp-composer-input')).toBeEditable()

    await preview.getByTestId('code-session-details').click()
    await preview.getByTestId('code-session-add-tag').click()
    await preview.getByTestId('code-session-tag-input').fill('Review Case')
    await preview.getByTestId('code-session-tag-input').press('Enter')
    await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
    await expect(preview.getByTestId('code-session-curation')).toContainText('review-case')
    await preview.getByTestId('code-session-add-tag').click()
    await preview.getByTestId('code-session-tag-input').fill('临时')
    await preview.getByTestId('code-session-tag-input').press(',')
    await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
    await preview.getByRole('button', { name: '移除标签 临时', exact: true }).click()
    await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
    await expect(preview.getByTestId('code-session-curation')).not.toContainText('临时')
    await preview.getByTestId('code-session-add-tag').click()
    await preview.getByTestId('code-session-tag-input').fill('中文/案例')
    await preview.getByTestId('code-session-tag-input').press('Enter')
    await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
    const note = 'Cross-machine review case: tags and notes remain human-owned.\n只读分享保留标签与备注，不启动 Agent。'
    await preview.getByTestId('code-session-note-edit').click()
    await preview.getByTestId('code-session-note-input').fill(note)
    let releaseSave: () => void = () => {}
    const heldSave = new Promise<void>(resolve => { releaseSave = resolve })
    let saveRequests = 0
    const editUrl = `**/api/agent-sessions/codex/${sessionId}`
    await page.route(editUrl, async route => {
      if (route.request().method() !== 'PATCH') { await route.continue(); return }
      saveRequests++
      await route.fetch()
      await heldSave
      await route.abort('failed')
    })
    try {
      await preview.getByTestId('code-session-note-save').click()
      await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'true')
      await expect(preview.getByTestId('code-session-add-tag')).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(preview.getByTestId('code-session-note-input')).toBeVisible()
      releaseSave()
      await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
      expect(saveRequests).toBe(1)
      await expect(preview.getByTestId('code-session-curation-notice')).toHaveCount(0)
    } finally { releaseSave(); await page.unroute(editUrl) }
    await expect(preview.getByTestId('code-session-curation')).toHaveAttribute('aria-busy', 'false')
    await expect(preview.getByTestId('code-session-note-edit')).toHaveText(note)
    await preview.getByTestId('code-session-note-edit').click()
    await preview.getByTestId('code-session-note-input').fill('Cancelled draft')
    await preview.getByTestId('code-session-note-input').press('Escape')
    await expect(preview.getByTestId('code-session-note-edit')).toBeFocused()
    await expect(preview.getByTestId('code-session-note-edit')).toHaveText(note)
    await expect(preview).toBeVisible()

    await page.reload()
    await page.getByTestId('code-nav-history').click()
    await revealProject()
    await expect(card.getByTestId('code-history-note-excerpt')).toHaveAttribute('title', note)
    await card.getByTestId('code-session-history-primary').click()
    await preview.getByTestId('code-session-details').click()
    await expect(preview).toContainText(note)

    const previewPillMetrics = new Map<string, ReturnType<typeof pillMetrics>>()
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate((value) => {
        document.body.dataset.appearance = value
        document.documentElement.dataset.appearance = value
      }, appearance)
      await page.evaluate(() => document.fonts.ready)
      const metrics = await preview.locator('.code-metadata-pill').first().evaluate(pillMetrics)
      expect(metrics).toMatchObject({ fontSize: '11px', lineHeight: '18px', borderRadius: '6px' })
      previewPillMetrics.set(appearance, metrics)
      const shotPath = testInfo.outputPath(`history-session-preview-${appearance}.png`)
      const capture = await page.screenshot({ path: shotPath, animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
    }

    // 4. A session link opens the stored conversation without starting a runtime.
    await page.goto(`/farming/?ftarget=session&provider=codex&session=${encodeURIComponent(sessionId)}&home=${homeId}`)
    await expect(page.getByTestId('code-history-session-preview')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('code-history-session-preview')).toContainText('Offline read-only preview renders cleanly')

    // 5. Back returns cleanly to History list
    await page.getByTestId('code-history-preview-back').click()
    await revealProject()
    await expect(card).toBeVisible()
    await expect(card.getByTestId('code-session-tags')).toContainText('review-case')
    await expect(card.getByTestId('code-history-note-excerpt')).toHaveAttribute('title', note)
    await page.getByTestId('code-history-tag-filter').getByRole('button', { name: /review-case/ }).click()
    await expect(card).toBeVisible()
    await expect(page.getByTestId('code-history-tag-filter').getByRole('button', { name: /review-case/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('code-session-tag-filter-loading')).toHaveCount(0)
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
      await page.evaluate(() => document.fonts.ready)
      expect(await card.locator('.code-metadata-pill').first().evaluate(pillMetrics)).toEqual(previewPillMetrics.get(appearance))
      const capture = await page.screenshot({ path: testInfo.outputPath(`history-session-tags-note-${appearance}.png`), animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
    }
    const transcriptPath = `/farming/api/agent-sessions/codex/${sessionId}/transcript?providerHomeId=${homeId}`
    const ownerTranscriptResponse = await page.request.get(transcriptPath)
    expect(ownerTranscriptResponse.ok()).toBeTruthy()
    const ownerTranscript = await ownerTranscriptResponse.json() as { providerHomeId: string; tags: string[]; note: string }
    expect(ownerTranscript.providerHomeId).toBe(homeId)
    expect(ownerTranscript.tags).toEqual(['review-case', '中文/案例'])
    expect(ownerTranscript.note).toBe(note)
    if (process.env.FARMING_PLAYWRIGHT_AUTH === '1') {
      const share = await page.request.post('/farming/api/share/qr-ticket', {
        data: { target: { kind: 'session', provider: 'codex', sessionId, providerHomeId: homeId } },
      })
      expect(share.ok(), await share.text()).toBeTruthy()
      const { readOnlyUrl } = await share.json() as { readOnlyUrl: string }
      const recipient = await browser.newContext({ viewport: { width: 1280, height: 800 } })
      try {
        const guest = await recipient.newPage()
        await guest.goto(readOnlyUrl)
        const sharedPreview = guest.getByTestId('code-history-session-preview')
        await expect(sharedPreview.getByTestId('code-history-preview-readonly-badge')).toBeVisible()
        await expect(sharedPreview.getByTestId('code-acp-composer-input')).toHaveCount(0)
        await sharedPreview.getByTestId('code-session-details').click()
        await expect(sharedPreview).toContainText(note)
        const transcriptResponse = await guest.request.get(transcriptPath)
        expect(transcriptResponse.ok(), await transcriptResponse.text()).toBeTruthy()
        const sharedTranscript = await transcriptResponse.json() as { providerHomeId: string; tags: string[]; note: string }
        expect(sharedTranscript.providerHomeId).toBe(homeId)
        expect(sharedTranscript.tags).toEqual(['review-case', '中文/案例'])
        expect(sharedTranscript.note).toBe(note)
        await expect(sharedPreview.getByTestId('code-session-tags')).toContainText('review-case')
        await expect(sharedPreview.getByTestId('code-session-add-tag')).toHaveCount(0)
        await expect(sharedPreview.getByTestId('code-session-note-edit')).toHaveCount(0)
        await expect(sharedPreview.getByRole('button', { name: /移除标签|Remove tag/ })).toHaveCount(0)
        for (const appearance of ['light', 'dark', 'paper'] as const) {
          await guest.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
          await guest.evaluate(() => document.fonts.ready)
          expect(await sharedPreview.locator('.code-metadata-pill').first().evaluate(pillMetrics)).toEqual(previewPillMetrics.get(appearance))
          const capture = await guest.screenshot({ path: testInfo.outputPath(`history-session-share-${appearance}.png`), animations: 'disabled' })
          expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
        }
        await guest.goto(readOnlyUrl)
        await sharedPreview.getByTestId('code-session-details').click()
        await expect(sharedPreview).toContainText(note)
        await expect(sharedPreview.getByTestId('code-session-note-edit')).toHaveCount(0)
      } finally { await recipient.close() }
    }
  } finally {
    await page.request.patch(`/farming/api/agent-sessions/codex/${sessionId}`, { data: { providerHomeId: homeId, clearCuration: true } })
    await page.request.post('/farming/api/settings', { data: { language: originalSettings.language, instanceName: originalSettings.instanceName, agentHomes: originalHomes } })
    await fs.rm(homePath, { recursive: true, force: true })
  }
})
