import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

async function openPreviewOwner(page: import('@playwright/test').Page) {
  if (process.env.FARMING_PLAYWRIGHT_AUTH === '1') {
    await page.goto('/farming/?token=mobile-auth-owner-fixture-token', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('app-shell')).toBeVisible()
  } else {
    await openFarming(page)
  }
}

function pillMetrics(element: Element) {
  const style = getComputedStyle(element)
  return { fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor, color: style.color }
}

const TINY_PNG_DATA_URLS = [
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#2d6a4f"/><circle cx="90" cy="100" r="36" fill="#f4d35e"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#1d3557"/><circle cx="160" cy="100" r="36" fill="#a8dadc"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#6d597a"/><circle cx="220" cy="100" r="36" fill="#eaac8b"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#354f52"/><rect x="80" y="60" width="160" height="80" rx="12" fill="#cad2c5"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#7f4f24"/><circle cx="160" cy="100" r="42" fill="#ddb892"/></svg>'),
  'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#005f73"/><circle cx="160" cy="100" r="42" fill="#94d2bd"/></svg>'),
]

test('transferred session Agent-authored tags and note render read-only in History and shares while Preview matches regular Chat across Light, Dark, and Paper', async ({ page, browser, workspaceRoot }, testInfo) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPreviewOwner(page)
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

    // Author tags and note via the owner API (the same path Agents/CLI use).
    const note = 'Cross-machine review case: tags and notes are Agent-authored.\n只读分享保留标签与备注，不启动 Agent。'
    const curatedResp = await page.request.patch(`/farming/api/agent-sessions/codex/${sessionId}`, {
      data: { providerHomeId: homeId, addTags: ['Review Case', '中文/案例'], note },
    })
    expect(curatedResp.ok(), await curatedResp.text()).toBeTruthy()
    await openPreviewOwner(page)

    await page.getByTestId('code-nav-history').click()
    const card = page.locator(`[data-testid="code-session-history-card"][data-session-handle*="${sessionId}"]`)
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByTestId('code-session-tags')).toContainText('review-case')
    await expect(card.getByTestId('code-session-tags')).toContainText('中文/案例')
    await expect(card.getByTestId('code-history-note-excerpt')).toHaveAttribute('title', note)

    const historyPillMetrics = new Map<string, ReturnType<typeof pillMetrics>>()
    await page.getByTestId('code-history-tag-filter').getByRole('button', { name: /review-case/ }).click()
    await expect(card).toBeVisible()
    await expect(page.getByTestId('code-history-tag-filter').getByRole('button', { name: /review-case/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('code-session-tag-filter-loading')).toHaveCount(0)
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
      await page.evaluate(() => document.fonts.ready)
      const metrics = await card.locator('.code-metadata-pill').first().evaluate(pillMetrics)
      expect(metrics).toMatchObject({ fontSize: '11px', lineHeight: '18px', borderRadius: '6px' })
      historyPillMetrics.set(appearance, metrics)
      const capture = await page.screenshot({ path: testInfo.outputPath(`history-session-tags-note-${appearance}.png`), animations: 'disabled' })
      expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
    }

    // Opening a History session matches a regular Chat: no extra top bar, no manual tagging UI, only width toggle.
    await card.getByTestId('code-session-history-primary').click()
    const preview = page.getByTestId('code-history-session-preview')
    await expect(preview).toBeVisible({ timeout: 15_000 })
    await expect(preview.getByTestId('code-history-preview-readonly-badge')).toHaveCount(0)
    await expect(preview.getByTestId('code-history-preview-context')).toHaveCount(0)
    await expect(preview.getByTestId('code-session-details')).toHaveCount(0)
    await expect(preview.getByTestId('code-session-curation')).toHaveCount(0)
    await expect(preview.getByTestId('code-session-add-tag')).toHaveCount(0)
    await expect(preview.getByTestId('code-session-note-edit')).toHaveCount(0)
    await expect(preview.getByTestId('code-history-preview-back')).toHaveCount(0)
    await expect(preview.getByTestId('code-terminal-mode-toggle').locator('button')).toHaveCount(1)
    await expect(preview.getByTestId('code-chat-width-toggle')).toBeVisible()
    await expect(preview).toContainText('Check cross-machine session transfer preview')
    await expect(preview).toContainText('Offline read-only preview renders cleanly without launching an agent process.')
    await expect(preview.getByTestId('code-acp-composer-input')).toBeEditable()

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

    // Direct session link opens stored conversation without starting a runtime.
    await page.goto(`/farming/?ftarget=session&provider=codex&session=${encodeURIComponent(sessionId)}&home=${homeId}`)
    await expect(page.getByTestId('code-history-session-preview')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('code-history-session-preview')).toContainText('Offline read-only preview renders cleanly')

    // Clicking History in the sidebar returns cleanly to the History list.
    await page.getByTestId('code-nav-history').click()
    await expect(card).toBeVisible()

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
        await expect(sharedPreview.getByTestId('code-session-tags')).toContainText('review-case')
        await expect(sharedPreview.getByTestId('code-session-note')).toContainText(note)
        await expect(sharedPreview.getByTestId('code-session-add-tag')).toHaveCount(0)
        await expect(sharedPreview.getByTestId('code-session-note-edit')).toHaveCount(0)
        await expect(sharedPreview.getByRole('button', { name: /移除标签|Remove tag/ })).toHaveCount(0)
        for (const appearance of ['light', 'dark', 'paper'] as const) {
          await guest.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
          await guest.evaluate(() => document.fonts.ready)
          expect(await sharedPreview.locator('.code-metadata-pill').first().evaluate(pillMetrics)).toEqual(historyPillMetrics.get(appearance))
          const capture = await guest.screenshot({ path: testInfo.outputPath(`history-session-share-${appearance}.png`), animations: 'disabled' })
          expect([capture.readUInt32BE(16), capture.readUInt32BE(20)]).toEqual([1280, 800])
        }
      } finally { await recipient.close() }
    }
  } finally {
    await page.request.patch(`/farming/api/agent-sessions/codex/${sessionId}`, { data: { providerHomeId: homeId, clearCuration: true } })
    await page.request.post('/farming/api/settings', { data: { language: originalSettings.language, instanceName: originalSettings.instanceName, agentHomes: originalHomes } })
    await fs.rm(homePath, { recursive: true, force: true })
  }
})

test('History session loads earlier turns automatically on scroll-up and renders multi-image filmstrip with lightbox navigation across themes', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.request.post('/farming/api/settings', { data: { language: 'zh', appearance: 'light' } })
  const sessionId = '01999999-aaaa-7bbb-8ccc-filmstrip001'
  const olderTurns = Array.from({ length: 4 }, (_, idx) => ({
    id: `older-${idx}`,
    userMessage: `更早轮次问题 ${idx + 1}`,
    finalMessage: `更早轮次回答 ${idx + 1}：` + '详细上下文说明 '.repeat(12),
    status: 'completed',
    processItems: [],
  }))
  const latestTurns = [
    ...Array.from({ length: 5 }, (_, idx) => ({
      id: `recent-${idx}`,
      userMessage: `近期轮次问题 ${idx + 1}`,
      finalMessage: `近期轮次回答 ${idx + 1}：` + '检查微距景深与光影过渡 '.repeat(14),
      status: 'completed',
      processItems: [],
    })),
    {
      id: 'recent-single-image',
      userMessage: '发一张单图检查构图',
      finalMessage: '这是单张结果图，保持清晰可读。',
      status: 'completed',
      resultImages: [{ id: 'single-1', url: TINY_PNG_DATA_URLS[0], alt: 'Single frame' }],
      processItems: [],
    },
    {
      id: 'recent-filmstrip',
      userMessage: '连续渲染 6 张微距对比帧',
      finalMessage: '已经渲染了 6 张连续微距帧，点击任意缩略图可进灯箱左右翻页。',
      status: 'completed',
      resultImages: TINY_PNG_DATA_URLS.map((url, idx) => ({ id: `frame-${idx + 1}`, url, alt: `Frame ${idx + 1}` })),
      processItems: [],
    },
  ]
  const transcriptRequests: string[] = []
  await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({
    json: {
      sessions: [{
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', id: sessionId,
        title: '蜂蜜微距镜头连续渲染', workspace: '/repo/honey', cwd: '/repo/honey',
        updatedAt: new Date().toISOString(), capabilities: ['resume'],
      }],
      total: 1,
    },
  }))
  await page.route(new RegExp(`/api/agent-sessions/codex/${sessionId}/transcript`), route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    transcriptRequests.push(cursor || 'initial')
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId,
          title: '蜂蜜微距镜头连续渲染', workspace: '/repo/honey', updatedAt: new Date().toISOString(),
          format: 'turns', transcript: { turns: latestTurns }, hasMore: true, nextCursor: 'page-older-1',
        },
      })
    }
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId,
        title: '蜂蜜微距镜头连续渲染', workspace: '/repo/honey', updatedAt: new Date().toISOString(),
        format: 'turns', transcript: { turns: olderTurns }, hasMore: false, nextCursor: null,
      },
    })
  })

  await openPreviewOwner(page)
  // Seed a stale out-of-window reading anchor under the exact V2 session identity
  // (previously deadlocked storedTranscript behind "Syncing chat history...").
  await page.evaluate(sid => {
    const anchors = (window as unknown as {
      FarmingReadingAnchors?: {
        agentKey: (id: string, surface: 'chat' | 'terminal') => string
        save: (anchor: unknown) => unknown
        read: (key: string) => unknown
      }
    }).FarmingReadingAnchors
    if (!anchors) throw new Error('FarmingReadingAnchors runtime is missing')
    const v2Id = `agent-session:~2~codex~default~${sid}`
    anchors.save({
      version: 1,
      surface: 'chat',
      resource: { kind: 'agent', id: v2Id },
      locator: { kind: 'message', id: 'turn-stale-out-of-window', childId: 'proc-missing' },
      position: { unit: 'pixel', value: 160 },
    })
    if (!anchors.read(anchors.agentKey(v2Id, 'chat'))) {
      throw new Error('Failed to persist stale reading anchor under exact V2 key')
    }
  }, sessionId)
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '蜂蜜微距镜头连续渲染' }).click()

  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('已经渲染了 6 张连续微距帧')
  await expect(preview.locator('.code-agent-transcript-restoring')).toHaveCount(0)
  // No manual load-earlier button and no extra top header bar.
  await expect(preview.getByTestId('code-history-preview-load-more')).toHaveCount(0)
  await expect(preview.getByTestId('code-history-preview-context')).toHaveCount(0)

  // Verify single image uses standalone layout and 6 images use collapsible horizontal filmstrip.
  const singleGallery = preview.locator('[data-testid="code-agent-transcript-result-images"][data-gallery-layout="single"]')
  await expect(singleGallery).toHaveCount(1)
  const filmstripGroup = preview.getByTestId('code-agent-transcript-image-group')
  await expect(filmstripGroup).toContainText(/6 (?:张图片|images)/)
  const filmstrip = filmstripGroup.locator('[data-testid="code-agent-transcript-result-images"][data-gallery-layout="strip"]')
  await expect(filmstrip).toHaveCount(1)
  await expect(filmstrip.locator('.code-agent-transcript-image-trigger')).toHaveCount(6)
  const filmstripBox = await filmstrip.boundingBox()
  expect(filmstripBox && filmstripBox.height <= 140).toBe(true)

  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await page.evaluate(value => {
      document.body.dataset.appearance = value
      document.documentElement.dataset.appearance = value
    }, appearance)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: testInfo.outputPath(`history-filmstrip-${appearance}.png`), animations: 'disabled' })
  }

  // Click second frame to open gallery lightbox, step with button and keyboard arrows.
  await filmstrip.locator('.code-agent-transcript-image-trigger').nth(1).click()
  const overlay = page.getByTestId('code-agent-transcript-image-overlay')
  await expect(overlay).toBeVisible()
  await expect(overlay.getByTestId('code-agent-transcript-image-counter')).toHaveText('2 / 6')
  await overlay.getByTestId('code-agent-transcript-image-next').click()
  await expect(overlay.getByTestId('code-agent-transcript-image-counter')).toHaveText('3 / 6')
  await page.keyboard.press('ArrowLeft')
  await expect(overlay.getByTestId('code-agent-transcript-image-counter')).toHaveText('2 / 6')
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)

  // Scrolling to the top automatically fetches earlier turns without any manual button.
  const scroller = preview.getByTestId('code-agent-transcript-scroll')
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await scroller.hover()
  await page.mouse.wheel(0, -180)
  await expect.poll(() => transcriptRequests).toContain('page-older-1')
  await expect(preview).toContainText('更早轮次回答 1')
})

test('history preview merges a large turn split across byte windows and skips empty windows', async ({ page }) => {
  const sessionId = 'split-turn-0000-0000-0000-000000000001'
  const svgA = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#2e6b3e"/></svg>')}`
  const svgB = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#3a7ca5"/></svg>')}`
  const cursors: string[] = []

  await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({
    json: {
      sessions: [{
        id: sessionId,
        provider: 'codex',
        providerName: 'Codex',
        providerHomeId: 'default',
        title: '跨分页大轮次合并',
        workspace: '/repo/honey',
        cwd: '/repo/honey',
        updatedAt: new Date().toISOString(),
        capabilities: ['resume'],
      }],
      total: 1,
    },
  }))
  await page.route(`**/api/agent-sessions/codex/${sessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    cursors.push(cursor || 'initial')
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId,
          title: '跨分页大轮次合并', workspace: '/repo/honey', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: {
            turns: [{
              id: 'turn-giant',
              userMessage: '',
              finalMessage: '最终阶段完成',
              status: 'completed',
              startedAt: null,
              completedAt: Date.now(),
              durationMs: 2000,
              processItems: [
                { id: 'turn-giant-process-1', type: 'reasoning', title: 'Late reasoning step', detail: 'late reasoning detail', status: 'completed' },
                { id: 'proc-late', type: 'tool', title: 'Used exec', detail: 'late step', status: 'completed' },
              ],
              resultImages: [{ id: 'result-image-1', alt: 'Late frame', url: svgB }],
            }],
          },
          hasMore: true,
          nextCursor: 'empty-window',
        },
      })
    }
    if (cursor === 'empty-window') {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId,
          title: '跨分页大轮次合并', workspace: '/repo/honey', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: { turns: [] },
          hasMore: true,
          nextCursor: 'earlier-half',
        },
      })
    }
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId,
        title: '跨分页大轮次合并', workspace: '/repo/honey', updatedAt: new Date().toISOString(),
        format: 'turns',
        transcript: {
          turns: [{
            id: 'turn-giant',
            userMessage: '请帮我继续渲染蜂蜜花丛',
            finalMessage: '',
            status: 'completed',
            startedAt: Date.now() - 5000,
            completedAt: null,
            durationMs: null,
            processItems: [
              { id: 'turn-giant-process-1', type: 'reasoning', title: 'Early reasoning step', detail: 'early reasoning detail', status: 'completed' },
              { id: 'proc-early', type: 'tool', title: 'Used exec', detail: 'early step', status: 'completed' },
            ],
            resultImages: [{ id: 'result-image-1', alt: 'Early frame', url: svgA }],
          }],
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await openPreviewOwner(page)
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '跨分页大轮次合并' }).click()

  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('最终阶段完成')
  const scroller = preview.getByTestId('code-agent-transcript-scroll')
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await scroller.hover()
  await page.mouse.wheel(0, -180)
  await expect.poll(() => cursors).toEqual(['initial', 'empty-window', 'earlier-half'])
  await expect(preview).toContainText('请帮我继续渲染蜂蜜花丛')
  await expect(preview.locator('.code-agent-transcript-image-trigger')).toHaveCount(2)
  // Both synthetic reasoning steps with colliding "-process-1" IDs are preserved across split windows.
  await preview.getByTestId('code-agent-transcript-process-summary').first().click()
  const groupToggles = preview.getByTestId('code-agent-transcript-process-group-toggle')
  if (await groupToggles.count() > 0) await groupToggles.first().click()
  await expect(preview).toContainText('Early reasoning step')
  await expect(preview).toContainText('Late reasoning step')
})

test('history ACP preview merges raw entries across pages without colliding synthetic turn IDs', async ({ page }) => {
  const sessionId = 'acp-split-0000-0000-0000-000000000001'
  await page.route(/\/api\/agent-sessions\?/, route => route.fulfill({
    json: {
      sessions: [{
        id: sessionId,
        provider: 'claude',
        providerName: 'Claude',
        providerHomeId: 'default',
        title: 'ACP 跨页条目合并',
        workspace: '/repo/acp-merge',
        cwd: '/repo/acp-merge',
        updatedAt: new Date().toISOString(),
        capabilities: ['resume'],
      }],
      total: 1,
    },
  }))
  await page.route(`**/api/agent-sessions/claude/${sessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'claude', providerName: 'Claude', providerHomeId: 'default', sessionId,
          title: 'ACP 跨页条目合并', workspace: '/repo/acp-merge', updatedAt: new Date().toISOString(),
          format: 'acp',
          session: {
            sessionId,
            state: 'idle',
            includesLatest: true,
            truncated: true,
            entries: [
              { id: 'entry-b-ans', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'B 的完整回答' }] },
            ],
          },
          hasMore: true,
          nextCursor: 'acp-page-older',
        },
      })
    }
    return route.fulfill({
      json: {
        provider: 'claude', providerName: 'Claude', providerHomeId: 'default', sessionId,
        title: 'ACP 跨页条目合并', workspace: '/repo/acp-merge', updatedAt: new Date().toISOString(),
        format: 'acp',
        session: {
          sessionId,
          state: 'idle',
          includesLatest: false,
          truncated: false,
          entries: [
            { id: 'entry-a-ans', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'A 的尾部回答' }] },
            { id: 'entry-b-user', type: 'message', role: 'user', content: [{ type: 'text', text: '问题 B 提示词' }] },
          ],
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await openPreviewOwner(page)
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: 'ACP 跨页条目合并' }).click()

  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('B 的完整回答')
  const scroller = preview.getByTestId('code-agent-transcript-scroll')
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await scroller.hover()
  await page.mouse.wheel(0, -180)
  await expect(preview).toContainText('A 的尾部回答')
  await expect(preview).toContainText('问题 B 提示词')
  const text = await preview.innerText()
  expect(text.indexOf('A 的尾部回答')).toBeLessThan(text.indexOf('问题 B 提示词'))
  expect(text.indexOf('问题 B 提示词')).toBeLessThan(text.indexOf('B 的完整回答'))
})

test('preserves in-page reading anchor across reopen, merges split tool calls, and shows empty-window errors', async ({ page }) => {
  const anchorSessionId = 'codex-anchor-and-split-tool'
  const acpToolSessionId = 'claude-split-tool-call'
  const errorWindowSessionId = 'codex-empty-window-error'
  const retryPrependSessionId = 'codex-retry-prepend-anchor'
  let codexPage2Loaded = false
  let retryAttempts = 0

  await page.route('**/api/agent-sessions*', route => {
    if (route.request().url().includes('/transcript')) return route.fallback()
    return route.fulfill({
      json: {
        sessions: [
          {
            provider: 'codex', providerName: 'Codex', providerHomeId: 'default', id: anchorSessionId,
            title: '锚点与拆分工具验证', cwd: '/repo/anchor', updatedAt: new Date().toISOString(),
            canResume: true,
          },
          {
            provider: 'claude', providerName: 'Claude', providerHomeId: 'default', id: acpToolSessionId,
            title: 'ACP 拆分工具调用合并', cwd: '/repo/acp-tool', updatedAt: new Date().toISOString(),
            canResume: true,
          },
          {
            provider: 'codex', providerName: 'Codex', providerHomeId: 'default', id: errorWindowSessionId,
            title: '空页续传报错恢复', cwd: '/repo/empty-err', updatedAt: new Date().toISOString(),
            canResume: true,
          },
          {
            provider: 'codex', providerName: 'Codex', providerHomeId: 'default', id: retryPrependSessionId,
            title: '失败重试保持滚动锚点', cwd: '/repo/retry-anchor', updatedAt: new Date().toISOString(),
            canResume: true,
          },
        ],
        total: 4,
      },
    })
  })

  await page.route(`**/api/agent-sessions/codex/${anchorSessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (!cursor) {
      const fillerTurns = Array.from({ length: 12 }, (_, idx) => ({
        id: `turn-anchor-${idx + 2}`,
        userMessage: `锚点验证问题 ${idx + 2}`,
        finalMessage: `锚点验证回答 ${idx + 2}\n\n${'长段落内容用于制造足够高度以验证滚动锚点恢复。'.repeat(12)}`,
        startedAt: 1000 + idx,
        completedAt: 1500 + idx,
        durationMs: 500,
        status: 'completed',
        processItems: [],
      }))
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: anchorSessionId,
          title: '锚点与拆分工具验证', workspace: '/repo/anchor', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: {
            available: true, sessionId: anchorSessionId, state: 'idle', truncated: true,
            turns: [
              {
                id: 'turn-split-tool',
                userMessage: '',
                finalMessage: '工具拆分回答完成',
                startedAt: 900, completedAt: 950, durationMs: 50, status: 'completed',
                processItems: [
                  { id: 'call_split_1', type: 'tool', title: 'Used tool', detail: 'RESPONSE_PAYLOAD_OK', status: 'completed' },
                  { id: 'call_cmd_b', type: 'tool-output', title: 'Tool output', detail: 'OUT_B', status: 'completed' },
                  { id: 'call_cmd_a', type: 'tool-output', title: 'Tool output', detail: 'OUT_A', status: 'completed' },
                ],
              },
              ...fillerTurns,
            ],
          },
          hasMore: true,
          nextCursor: 'codex-split-older',
        },
      })
    }
    codexPage2Loaded = true
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: anchorSessionId,
        title: '锚点与拆分工具验证', workspace: '/repo/anchor', updatedAt: new Date().toISOString(),
        format: 'turns',
        transcript: {
          available: true, sessionId: anchorSessionId, state: 'idle', truncated: false,
          turns: [
            {
              id: 'turn-split-tool',
              userMessage: '请调用工具检查配置',
              finalMessage: '',
              startedAt: 850, completedAt: null, durationMs: null, status: 'inProgress',
              processItems: [
                { id: 'call_split_1', type: 'tool', title: 'Used inspect_config', detail: 'REQUEST_ARGS_42', status: 'running' },
                { id: 'call_cmd_a', type: 'command', title: 'Ran echo a', detail: 'echo a', status: 'running' },
                { id: 'call_cmd_b', type: 'command', title: 'Ran echo b', detail: 'echo b', status: 'running' },
              ],
            },
          ],
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await page.route(`**/api/agent-sessions/claude/${acpToolSessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'claude', providerName: 'Claude', providerHomeId: 'default', sessionId: acpToolSessionId,
          title: 'ACP 拆分工具调用合并', workspace: '/repo/acp-tool', updatedAt: new Date().toISOString(),
          format: 'acp',
          session: {
            sessionId: acpToolSessionId, state: 'idle', includesLatest: true, truncated: true,
            entries: [
              { id: 'toolu_split_9', type: 'tool', title: '', kind: 'other', status: 'completed', transcriptDetail: 'ACP_TOOL_OUTPUT_OK', content: [] },
              { id: 'ans-after-tool', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ACP 最终总结' }] },
            ],
          },
          hasMore: true,
          nextCursor: 'acp-tool-older',
        },
      })
    }
    return route.fulfill({
      json: {
        provider: 'claude', providerName: 'Claude', providerHomeId: 'default', sessionId: acpToolSessionId,
        title: 'ACP 拆分工具调用合并', workspace: '/repo/acp-tool', updatedAt: new Date().toISOString(),
        format: 'acp',
        session: {
          sessionId: acpToolSessionId, state: 'idle', includesLatest: false, truncated: false,
          entries: [
            { id: 'usr-tool-1', type: 'message', role: 'user', content: [{ type: 'text', text: '帮我读 config.json' }] },
            { id: 'toolu_split_9', type: 'tool', title: 'Bash ls -a', kind: 'execute', status: 'pending', transcriptDetail: 'command: "ls -a"', content: [] },
          ],
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await page.route(`**/api/agent-sessions/codex/${errorWindowSessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (cursor === 'empty-hop-5') {
      return route.fulfill({ status: 409, json: { error: 'Transcript cursor is stale; reload from latest.' } })
    }
    const hop = cursor.startsWith('empty-hop-') ? Number(cursor.slice('empty-hop-'.length)) : 0
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: errorWindowSessionId,
        title: '空页续传报错恢复', workspace: '/repo/empty-err', updatedAt: new Date().toISOString(),
        format: 'turns',
        transcript: { available: true, sessionId: errorWindowSessionId, state: 'idle', truncated: true, turns: [] },
        hasMore: true,
        nextCursor: `empty-hop-${hop + 1}`,
      },
    })
  })

  await page.route(`**/api/agent-sessions/codex/${retryPrependSessionId}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: retryPrependSessionId,
          title: '失败重试保持滚动锚点', workspace: '/repo/retry-anchor', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: {
            available: true, sessionId: retryPrependSessionId, state: 'idle', truncated: true,
            turns: Array.from({ length: 10 }, (_, idx) => ({
              id: `retry-new-${idx + 1}`,
              userMessage: `当前页提问 ${idx + 1}`,
              finalMessage: `当前页正文 ${idx + 1}：` + '足够长度用于验证重试后锚点位置不变。'.repeat(14),
              status: 'completed',
              processItems: [],
            })),
          },
          hasMore: true,
          nextCursor: 'retry-page-older',
        },
      })
    }
    retryAttempts += 1
    if (retryAttempts === 1) {
      return route.fulfill({ status: 500, json: { error: 'Temporary read failure' } })
    }
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: retryPrependSessionId,
        title: '失败重试保持滚动锚点', workspace: '/repo/retry-anchor', updatedAt: new Date().toISOString(),
        format: 'turns',
        transcript: {
          available: true, sessionId: retryPrependSessionId, state: 'idle', truncated: false,
          turns: Array.from({ length: 6 }, (_, idx) => ({
            id: `retry-old-${idx + 1}`,
            userMessage: `更早重试提问 ${idx + 1}`,
            finalMessage: `更早重试正文 ${idx + 1}：` + '更早轮次历史正文插入在上方。'.repeat(14),
            status: 'completed',
            processItems: [],
          })),
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await openPreviewOwner(page)
  await page.getByTestId('code-nav-history').click()

  // 1. Scroll mid-page, leave History preview, reopen -> reading anchor must be restored (not snapped to bottom).
  await page.getByTestId('code-session-history-primary').filter({ hasText: '锚点与拆分工具验证' }).click()
  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('锚点验证回答 13')
  const scroller = preview.getByTestId('code-agent-transcript-scroll')
  await scroller.hover()
  await page.mouse.wheel(0, -1400)
  await page.waitForTimeout(250)
  const savedScrollTop = await scroller.evaluate(el => el.scrollTop)
  const maxScroll = await scroller.evaluate(el => el.scrollHeight - el.clientHeight)
  expect(savedScrollTop).toBeLessThan(maxScroll - 200)

  await page.getByTestId('code-nav-history').click()
  await expect(page.getByTestId('code-session-history-primary').filter({ hasText: '锚点与拆分工具验证' })).toBeVisible()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '锚点与拆分工具验证' }).click()
  await expect(preview).toContainText('锚点验证回答 13')
  await expect.poll(async () => scroller.evaluate(el => el.scrollTop)).toBeLessThan(maxScroll - 150)

  // Scroll to top to trigger Codex split dynamic_tool_call merge and verify both request args & response survive.
  await scroller.evaluate(el => { el.scrollTop = 0 })
  await scroller.hover()
  await page.mouse.wheel(0, -180)
  await expect.poll(() => codexPage2Loaded).toBe(true)
  await expect(preview).toContainText('请调用工具检查配置')
  const firstTurn = preview.locator('.code-agent-transcript-turn').first()
  await firstTurn.locator('.code-agent-transcript-process-summary').click()
  const codexGroupToggles = firstTurn.getByTestId('code-agent-transcript-process-group-toggle')
  const codexGroupCount = await codexGroupToggles.count()
  for (let i = 0; i < codexGroupCount; i += 1) await codexGroupToggles.nth(i).click()
  await expect(firstTurn).toContainText('Used inspect_config')
  await expect(firstTurn).toContainText('Ran echo a')
  await expect(firstTurn).toContainText('Ran echo b')
  const firstTurnText = await firstTurn.innerText()
  expect(firstTurnText.indexOf('Ran echo a')).toBeLessThan(firstTurnText.indexOf('Ran echo b'))
  expect(firstTurnText).not.toContain('Tool output')
  await firstTurn.getByTestId('code-agent-transcript-process-item-toggle').first().click()
  await expect(firstTurn).toContainText('REQUEST_ARGS_42')
  await expect(firstTurn).toContainText('RESPONSE_PAYLOAD_OK')

  // 2. ACP split tool_use + tool_result merge retains real transcriptDetail input and output in one entry.
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: 'ACP 拆分工具调用合并' }).click()
  await expect(preview).toContainText('ACP 最终总结')
  const acpScroller = preview.getByTestId('code-agent-transcript-scroll')
  await acpScroller.evaluate(el => { el.scrollTop = 0 })
  await acpScroller.hover()
  await page.mouse.wheel(0, -180)
  await expect(preview).toContainText('帮我读 config.json')
  const acpFirstTurn = preview.locator('.code-agent-transcript-turn').first()
  await acpFirstTurn.locator('.code-agent-transcript-process-summary').click()
  const acpGroupToggle = acpFirstTurn.getByTestId('code-agent-transcript-process-group-toggle')
  if (await acpGroupToggle.count()) await acpGroupToggle.first().click()
  await expect(acpFirstTurn).toContainText('Bash ls -a')
  await acpFirstTurn.getByTestId('code-agent-transcript-process-item-toggle').first().click()
  await expect(acpFirstTurn).toContainText('command: "ls -a"')
  await expect(acpFirstTurn).toContainText('ACP_TOOL_OUTPUT_OK')

  // 3. Empty-window continuation branch surfaces 409 stale_cursor inline error with retry & reload-latest actions.
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '空页续传报错恢复' }).click()
  const continueEarlier = preview.getByTestId('code-history-preview-continue-earlier')
  await expect(continueEarlier).toBeVisible()
  await continueEarlier.getByRole('button').click()
  await expect(continueEarlier.getByTestId('code-history-preview-inline-error')).toContainText('stale')

  // 4. Retrying a failed prepend preserves the reader's visible turn, and reopening restores an older-page anchor.
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '失败重试保持滚动锚点' }).click()
  await expect(preview).toContainText('当前页正文 10')
  const retryScroller = preview.getByTestId('code-agent-transcript-scroll')
  await retryScroller.evaluate(el => { el.scrollTop = 0 })
  await retryScroller.hover()
  await page.mouse.wheel(0, -180)
  const inlineError = preview.getByTestId('code-history-preview-inline-error')
  await expect(inlineError).toContainText('Temporary read failure')
  await page.waitForTimeout(500)
  const retryNew1TopBefore = await retryScroller.locator('[data-turn-id="retry-new-1"]').evaluate(el => el.getBoundingClientRect().top)
  await inlineError.getByRole('button', { name: /重试|Retry/ }).click()
  await expect(preview).toContainText('更早重试正文 1')
  const retryNew1TopAfter = await retryScroller.locator('[data-turn-id="retry-new-1"]').evaluate(el => el.getBoundingClientRect().top)
  expect(Math.abs(retryNew1TopAfter - retryNew1TopBefore)).toBeLessThanOrEqual(4)

  // Scroll to an older-page turn, leave History preview, reopen -> auto-fetches older page and restores it!
  await retryScroller.evaluate(el => {
    const olderTurn = el.querySelector<HTMLElement>('[data-turn-id="retry-old-3"]')
    if (olderTurn) olderTurn.scrollIntoView({ block: 'start' })
  })
  await retryScroller.hover()
  await page.mouse.wheel(0, -10)
  await page.waitForTimeout(150)
  await page.getByTestId('code-nav-history').click()
  await expect(page.getByTestId('code-session-history-primary').filter({ hasText: '失败重试保持滚动锚点' })).toBeVisible()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '失败重试保持滚动锚点' }).click()
  await expect(preview).toContainText('更早重试正文 3')
  await expect.poll(async () => retryScroller.evaluate(el => {
    const top = el.getBoundingClientRect().top
    const node = Array.from(el.querySelectorAll('[data-turn-id]')).find(item => item.getBoundingClientRect().bottom > top + 16)
    return node?.getAttribute('data-turn-id') || ''
  })).toBe('retry-old-3')
})

test('stitches 3-page Codex turn with synthetic middle fragment without dropping prompt', async ({ page }) => {
  const sid = 'codex-three-page-turn'
  await page.route('**/api/agent-sessions*', route => {
    if (route.request().url().includes('/transcript')) return route.fallback()
    return route.fulfill({
      json: {
        sessions: [{
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', id: sid,
          title: '三页拆分轮次缝合', cwd: '/repo/three-page', updatedAt: new Date().toISOString(),
          canResume: true,
        }],
        total: 1,
      },
    })
  })
  await page.route(`**/api/agent-sessions/codex/${sid}/transcript*`, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor') || ''
    if (!cursor) {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: sid,
          title: '三页拆分轮次缝合', workspace: '/repo/three-page', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: {
            available: true, sessionId: sid, state: 'idle', truncated: true,
            turns: [{
              id: 'turn-triple-42',
              userMessage: '',
              finalMessage: '三页轮次最终回答',
              status: 'completed',
              processItems: [
                { id: 'call_mid_1', type: 'tool-output', title: 'Tool output', detail: 'MID_OUTPUT_OK', status: 'completed' },
              ],
            }],
          },
          hasMore: true,
          nextCursor: 'page-middle',
        },
      })
    }
    if (cursor === 'page-middle') {
      return route.fulfill({
        json: {
          provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: sid,
          title: '三页拆分轮次缝合', workspace: '/repo/three-page', updatedAt: new Date().toISOString(),
          format: 'turns',
          transcript: {
            available: true, sessionId: sid, state: 'idle', truncated: true,
            turns: [{
              id: 'turn-1798090000000-abc123',
              userMessage: '',
              finalMessage: '',
              status: 'inProgress',
              processItems: [
                { id: 'call_mid_1', type: 'command', title: 'Ran echo middle', detail: 'echo middle', status: 'running' },
              ],
            }],
          },
          hasMore: true,
          nextCursor: 'page-oldest',
        },
      })
    }
    return route.fulfill({
      json: {
        provider: 'codex', providerName: 'Codex', providerHomeId: 'default', sessionId: sid,
        title: '三页拆分轮次缝合', workspace: '/repo/three-page', updatedAt: new Date().toISOString(),
        format: 'turns',
        transcript: {
          available: true, sessionId: sid, state: 'idle', truncated: false,
          turns: [{
            id: 'turn-triple-42',
            userMessage: '三页轮次最开始的提示词',
            finalMessage: '',
            status: 'inProgress',
            processItems: [],
          }],
        },
        hasMore: false,
        nextCursor: null,
      },
    })
  })

  await openPreviewOwner(page)
  await page.getByTestId('code-nav-history').click()
  await page.getByTestId('code-session-history-primary').filter({ hasText: '三页拆分轮次缝合' }).click()
  const preview = page.getByTestId('code-history-session-preview')
  await expect(preview).toContainText('三页轮次最终回答')
  const scroller = preview.getByTestId('code-agent-transcript-scroll')
  await scroller.hover()
  await page.mouse.wheel(0, -180)
  await page.waitForTimeout(200)
  await page.mouse.wheel(0, -180)
  await expect(preview).toContainText('三页轮次最开始的提示词')
  await expect(preview.locator('.code-agent-transcript-turn')).toHaveCount(1)
  const turn = preview.locator('.code-agent-transcript-turn').first()
  await turn.locator('.code-agent-transcript-process-summary').click()
  const groupToggle = turn.getByTestId('code-agent-transcript-process-group-toggle')
  if (await groupToggle.count()) await groupToggle.first().click()
  await expect(turn).toContainText('Ran echo middle')
  expect(await turn.innerText()).not.toContain('Tool output')
})
