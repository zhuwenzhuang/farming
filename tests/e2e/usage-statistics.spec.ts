import { expect, openFarming, openNewAgentDialog, startAgentFromOpenDialog, test } from './fixtures'

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`quota strip keeps idle providers visible (${appearance})`, async ({ page }, testInfo) => {
    const { usage } = fixture()
    const { sampledAt } = usage
    const meter = (usedPercent: number, minutes: number, left: number) =>
      ({ usedPercent, windowMinutes: minutes, resetsAt: sampledAt + left * 60_000 })
    const home = (homeId: string, used: number) => {
      const primary = meter(42, 300, 135)
      const secondary = meter(used, 10080, 3060)
      return { homeId, homeLabel: homeId, source: 'fixture', sampledAt, available: true, primary, secondary,
        resetCreditsAvailable: homeId === 'default' ? 2 : 0,
        resetCreditsExpireAt: homeId === 'default' ? sampledAt + 7 * 86400000 : undefined,
        resetOffer: homeId === 'default' ? 'fake-offer' : undefined,
        headline: used > 42 ? secondary : primary }
    }
    const agyHome = (homeId: string, resetMinutes = 57) => {
      const limits = [
        { ...meter(29, 10080, 365), label: 'Gemini Models · weekly' },
        { ...meter(38, 300, resetMinutes), label: 'Gemini Models · 5h' },
        { ...meter(13, 10080, 3360), label: 'Claude and GPT models · weekly' },
        { ...meter(0, 300, 0), label: 'Claude and GPT models · 5h', resetsAt: null },
      ]
      return { homeId, homeLabel: homeId, available: true, source: 'fixture', sampledAt, limits, headline: limits[1] }
    }
    const providers = [['codex', 'Codex', 95], ['claude', 'Claude Code', 62],
      ['agy', 'Antigravity', 38], ['copilot', 'GitHub Copilot', 0]] as const
    const rows = providers.map(([provider, providerName, used]) => {
      const limit = { ...meter(used, provider === 'copilot' ? 43200 : 10080, 3060),
        label: provider === 'copilot' ? 'AI Credits' : 'Weekly' }
      const accounts = provider === 'codex'
        ? [home('default', 95), home('work', 27),
          { homeId: 'api-key', available: false, source: 'fixture', reasonCode: 'authentication', reason: 'ChatGPT account login required' },
          { homeId: 'offline', available: false, source: 'fixture', reasonCode: 'timeout', reason: 'Quota request timed out' }]
        : provider === 'agy'
          ? [agyHome('antigravity-cli'), agyHome('default'), ...(appearance === 'paper' ? [agyHome('other', 90)] : [])]
          : [{ available: true, source: 'fixture', sampledAt, homeId: 'default', limits: [limit], headline: limit }]
      return { provider, providerName, auth: { available: true, status: 'Logged in', source: 'fixture' },
        quota: { available: true, source: 'fixture', accounts },
        tokenUsage: { ...usage.providers[0]!.tokenUsage, available: provider !== 'copilot',
          tokensPerMinute: provider === 'claude' ? 60 : provider === 'copilot' ? null : 0 } }
    })
    const submissions: unknown[] = []
    await page.route(/\/api\/usage\/codex\/reset$/, route => {
      submissions.push(route.request().postDataJSON())
      Object.assign(rows[0]!.quota.accounts[0]!, { resetCreditsAvailable: 1, resetOffer: 'next-offer' })
      return route.fulfill({ json: { outcome: 'reset' } })
    })
    await page.route(/\/api\/usage(?:\?|$)/, route => route.fulfill({ json: { usage: { ...usage, providers: rows } } }))
    const loaded = page.waitForResponse(/\/api\/usage(?:\?|$)/)
    await openFarming(page)
    await loaded
    await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
    await page.evaluate(value => { document.documentElement.dataset.appearance = value; document.body.dataset.appearance = value }, appearance)
    const toggle = page.getByTestId('code-usage-toggle')
    const footer = page.locator('.code-sidebar-footer:visible').first()
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    await expect(footer).toContainText('5% left')
    await expect(footer.getByText('5% left', { exact: true })).toHaveCSS('font-weight', '500')
    const stripBox = await page.getByTestId('code-quota-strip').boundingBox()
    const expandedBox = await footer.locator('.code-usage-expanded').boundingBox()
    expect(stripBox && expandedBox && expandedBox.y >= stripBox.y + stripBox.height - 1).toBe(true)
    await page.mouse.move(640, 450)
    await footer.screenshot({ path: testInfo.outputPath(`detail-${appearance}.png`) })
    await toggle.click()
    await page.mouse.move(640, 450)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await footer.screenshot({ path: testInfo.outputPath(`footer-${appearance}.png`) })
    await page.screenshot({ path: testInfo.outputPath(`context-${appearance}.png`), clip: { x: 0, y: 600, width: 640, height: 300 } })
    const strip = page.getByTestId('code-quota-strip')
    const codex = page.getByTestId('code-quota-codex')
    const card = page.getByTestId('code-quota-preview')
    await expect(strip).toContainText('Usage')
    await expect(strip.locator('.code-quota-reading:visible')).toHaveText(['5%', '38%', '62%', '100%'])
    const normalColor = await strip.getByText('100%', { exact: true }).evaluate(node => getComputedStyle(node).color)
    await expect(strip.getByText('62%', { exact: true })).toHaveCSS('color', normalColor)
    await expect(codex.getByText('5%', { exact: true })).not.toHaveCSS('color', normalColor)
    await expect(codex.getByText('5%', { exact: true })).toHaveCSS('font-weight', '500')
    const lowContrast = await codex.evaluate(button => {
      const parse = (color: string) => {
        const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/)
        return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : [0, 0, 0, 1]
      }
      const lum = ([r, g, b]: number[]) => {
        const lin = [r, g, b].map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
      }
      const fg = parse(getComputedStyle(button).color)
      let bg = [255, 255, 255]
      for (let el: HTMLElement | null = button; el; el = el.parentElement) {
        const c = parse(getComputedStyle(el).backgroundColor)
        if (c[3] >= 0.99) { bg = [c[0], c[1], c[2]]; break }
      }
      const l1 = lum(fg), l2 = lum(bg)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    })
    expect(lowContrast).toBeGreaterThanOrEqual(4.5)
    await expect(strip.locator('.agent-launch-icon')).toHaveCount(4)
    const tops = await strip.locator('.code-quota-reading').evaluateAll(buttons =>
      buttons.map(button => button.getBoundingClientRect().top))
    expect(new Set(tops).size).toBe(1)
    await expect(strip).not.toContainText('tok/min')
    await codex.hover()
    await expect(card).toContainText('reset 2d 3h')
    await expect(card).toContainText('work')
    await expect(card).not.toContainText('api-key')
    await expect(card).not.toContainText('ChatGPT account login')
    await expect(card).toContainText('Quota request timed out')
    await expect(card).toContainText('2 resets left')
    await expect(card.getByText('5%', { exact: true })).toHaveCSS('font-weight', '500')
    await expect(card.getByText('5%', { exact: true })).not.toHaveCSS('color', normalColor)
    const bars = await card.locator('.code-quota-track > span').evaluateAll(nodes =>
      nodes.map(node => getComputedStyle(node).backgroundColor))
    expect(new Set(bars).size).toBe(2)
    await expect(card).toContainText('0 resets left')
    await expect(card.getByRole('button', { name: 'Reset' })).toHaveCount(1)
    await page.screenshot({ path: testInfo.outputPath(`preview-${appearance}.png`), clip: { x: 0, y: page.viewportSize()!.height - 490, width: 355, height: 490 } })
    await card.hover()
    await expect(card).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    await codex.click()
    await page.mouse.move(680, 440)
    await expect(codex).toHaveAttribute('aria-pressed', 'true')
    await page.mouse.click(190, 180)
    await expect(card).toHaveCount(0)
    await strip.getByTestId('code-quota-claude').focus()
    await page.keyboard.press('Shift+Tab')
    await expect(codex).toBeFocused()
    await expect(card).toContainText('Left')
    await expect(card).toContainText('5%')
    await page.keyboard.press('Tab')
    const reset = card.getByRole('button', { name: 'Reset' })
    await expect(reset).toBeFocused()
    await reset.click()
    const dialog = page.getByRole('dialog', { name: 'Reset Codex limits?' })
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await expect(dialog).toContainText('Home · default')
    await dialog.screenshot({ path: testInfo.outputPath(`reset-${appearance}.png`) })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(submissions).toHaveLength(0)
    await codex.click()
    await reset.click()
    await dialog.getByRole('button', { name: 'Use 1 reset' }).click()
    await expect(page.getByRole('dialog', { name: 'Codex reset' })).toContainText('One reset credit was used')
    expect(submissions).toEqual([{ homeId: 'default', offer: 'fake-offer', confirm: true }])
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await codex.hover()
    await expect(card).toContainText('1 reset left')
    await page.keyboard.press('Escape')
    await strip.getByTestId('code-quota-agy').hover()
    await expect(card).toContainText('default · antigravity-cli')
    await expect(card.locator('.code-quota-window')).toHaveCount(appearance === 'paper' ? 8 : 4)
    if (appearance === 'paper') await expect(card.getByText('other', { exact: true })).toBeVisible()
    await card.screenshot({ path: testInfo.outputPath(`agy-preview-${appearance}.png`) })
    await page.keyboard.press('Escape')
    await strip.evaluate(node => { node.style.width = '168px' })
    const more = strip.getByRole('button', { name: /Show all quotas/ })
    await expect(more).toBeVisible()
    expect(await strip.evaluate(node => node.scrollWidth <= node.clientWidth)).toBeTruthy()
    await strip.screenshot({ path: testInfo.outputPath(`narrow-${appearance}.png`) })
    await more.click()
    await expect(page.getByTestId('code-usage-mobile-quota').locator('.code-usage-provider')).toHaveCount(4)
  })
}

function fixture() {
  const sampledAt = Date.now()
  const date = new Date(sampledAt)
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const breakdown = (totalTokens: number) => ({ totalTokens, inputTokens: totalTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, unattributedTokens: 0 })
  const days = Array.from({ length: 364 }, (_, index) => {
    const cursor = new Date(sampledAt)
    cursor.setDate(cursor.getDate() - 363 + index)
    const date = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
    const tokens = index === 363 ? 100 : index % 5 * 1500
    return { date, ...breakdown(tokens), providers: { codex: breakdown(tokens) } }
  })
  const points = Array.from({ length: 24 }, (_, index) => ({ startedAt: sampledAt - (24 - index) * 3600000,
    endedAt: sampledAt - (23 - index) * 3600000, totalTokens: index === 23 ? 100 : 0,
    tokensPerMinute: index === 23 ? 100 / 60 : 0, providers: { codex: index === 23 ? 100 : 0 } }))
  return {
    day,
    usage: {
      sampledAt, windowMs: 300000, agentUsage: null, systemStats: null,
      timeline: { source: 'fixture', sampledAt, startAt: points[0]!.startedAt, endAt: sampledAt, windowMs: 86400000,
        bucketMs: 3600000, bucketCount: 24, totalTokens: 100, averageTokensPerMinute: 100 / 1440,
        peakTokensPerMinute: 100 / 60, activeBucketCount: 1, points },
      daily: { source: 'fixture', sampledAt, timeZone: 'Asia/Shanghai', days: days.length, startDate: days[0]!.date, endDate: day,
        summary: { todayTokens: 100, sevenDayTokens: days.slice(-7).reduce((sum, day) => sum + day.totalTokens, 0),
          thirtyDayTokens: days.slice(-30).reduce((sum, day) => sum + day.totalTokens, 0),
          periodTokens: days.reduce((sum, day) => sum + day.totalTokens, 0), peakDate: days[4]!.date, peakTokens: 6000 },
        points: days },
      providers: [{ provider: 'codex', providerName: 'Codex', auth: { available: true, status: '7/9 Homes logged in', source: 'fixture' },
        quota: { available: true, source: 'Agent Home account quota', accounts: [
          { available: true, source: 'account/rateLimits/read', homeId: 'default', homeLabel: 'default', sampledAt,
            primary: { usedPercent: 49, windowMinutes: 10080, resetsAt: sampledAt + 86400000 } },
          { available: false, source: 'account/rateLimits/read', homeId: 'alternate', homeLabel: 'alternate', reasonCode: 'timeout', reason: 'Account quota read timed out. Check the server’s account API network access.', sampledAt },
          { available: false, source: 'account/rateLimits/read', homeId: 'api-key', homeLabel: 'api-key', reasonCode: 'authentication', reason: 'An API key login does not provide ChatGPT subscription quota.', sampledAt },
          ...Array.from({ length: 6 }, (_, index) => ({ available: false, source: 'account/rateLimits/read',
            homeId: `account-${index + 1}`, homeLabel: `account-${index + 1}`, reasonCode: 'authentication',
            reason: 'An API key login does not provide ChatGPT subscription quota.', sampledAt })),
        ] }, tokenUsage: { available: true, totalTokens: 100, tokensPerMinute: 20, windowMs: 300000, eventCount: 1, sampledAt, source: 'fixture' } },
      { provider: 'agy', providerName: 'Antigravity', auth: { available: true, status: 'Logged in', source: 'fixture' },
        quota: { available: true, source: 'Agent Home account quota', accounts: [
          { available: true, source: 'agy usage --json', homeId: 'demo', sampledAt,
            limits: [{ label: 'Gemini Models · weekly', usedPercent: 25, windowMinutes: 10080, resetsAt: sampledAt + 86400000 }] },
        ] }, tokenUsage: { available: false, totalTokens: null, tokensPerMinute: null, reason: 'Unavailable', source: 'fixture' } },
      { provider: 'claude', providerName: 'Claude Code', auth: { available: true, status: 'Logged in', source: 'fixture' },
        quota: { available: false, source: 'fixture', reasonCode: 'unsupported', reason: 'The provider does not expose account quota.' },
        tokenUsage: { available: false, totalTokens: null, tokensPerMinute: null, reason: 'History scan failed', source: 'fixture' } },
      { provider: 'copilot', providerName: 'GitHub Copilot', auth: { available: true, status: 'Logged in', source: 'fixture' },
        quota: { available: false, source: 'GitHub Copilot usage', accounts: [
          { available: false, source: 'GitHub Copilot usage', homeId: 'default', homeLabel: 'default', reasonCode: 'timeout', reason: 'Copilot quota read timed out.', sampledAt },
        ] }, tokenUsage: { available: false, totalTokens: null, tokensPerMinute: null, reason: 'Unavailable', source: 'fixture' } }],
    },
    detail: (tokens: number) => ({ date: day, timeZone: 'Asia/Shanghai', available: true, sampledAt, total: breakdown(tokens),
      agents: [{ key: 'codex:demo', provider: 'codex', sessionId: 'demo', label: 'Demo Agent', ...breakdown(tokens) }],
      hours: Array.from({ length: 24 }, (_, hour) => ({ hour, label: String(hour).padStart(2, '0'), ...breakdown(hour === 10 ? tokens : 0),
        agents: hour === 10 ? { 'codex:demo': breakdown(tokens) } : {} })),
    }),
  }
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`account quotas, unavailable values and live day detail remain truthful (${appearance})`, async ({ page }, testInfo) => {
    const data = fixture()
    let dayReads = 0
    let fail = false
    await page.route(/\/api\/usage(?:\?|$)/, route => route.fulfill({ json: { usage: data.usage } }))
    await page.route(/\/api\/usage\/day(?:\?|$)/, route => {
      dayReads += 1
      return route.fulfill(fail ? { status: 503, json: { error: 'History temporarily unavailable' } }
        : { json: { detail: data.detail(dayReads > 1 ? 200 : 100) } })
    })
    await openFarming(page)
    await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce' })
    await page.evaluate(value => { document.documentElement.dataset.appearance = value; document.body.dataset.appearance = value }, appearance)
    const toggle = page.getByTestId('code-usage-toggle')
    const strip = page.getByTestId('code-quota-strip')
    await expect(strip.getByTestId('code-quota-codex')).toHaveText('51%')
    await expect(strip.getByTestId('code-quota-agy')).toHaveText('75%')
    await expect(strip.getByTestId('code-quota-claude')).toHaveCount(0)
    await expect(strip.getByTestId('code-quota-copilot')).toHaveCount(0)
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    const panel = page.getByTestId('code-usage-panel')
    await expect(panel).toContainText('51% left')
    await expect(panel).toContainText('Gemini Models · weekly')
    await expect(panel).toContainText('75% left')
    await expect(panel).toContainText('Copilot quota read timed out.')
    const restart = panel.getByTestId('code-main-agent-restart')
    const restartMenu = panel.getByTestId('code-main-agent-restart-menu')
    await restart.click()
    await restart.press('Escape')
    await expect(restartMenu).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(restart).toBeFocused()
    await restart.click()
    await toggle.click()
    await toggle.click()
    await expect(restartMenu).toHaveCount(0)
    await expect(panel).toContainText('alternate · Quota')
    await expect(panel).toContainText('Unavailable')
    await expect(panel).toContainText('Timed out')
    await expect(panel).toContainText('Check the server’s account API network access')
    await expect(panel).toContainText('Login required')
    await expect(panel).toContainText('Not provided')
    await expect(panel.getByText('An API key login does not provide ChatGPT subscription quota.', { exact: true })).toHaveCount(1)
    await expect(panel).not.toContainText('100% left')
    await expect(panel).not.toContainText('8% left')
    await expect(panel.getByText('Total local tokens', { exact: true })).toHaveCount(0)
    await panel.screenshot({ path: testInfo.outputPath(`usage-${appearance}.png`) })
    await page.getByTestId('code-usage-open-year').click()
    const dialog = page.getByTestId('code-usage-detail-dialog')
    const readout = page.getByTestId('code-usage-day-histogram-readout')
    await expect(readout).toContainText('100 tokens')
    await expect(dialog).toContainText('Day boundary: Asia/Shanghai')
    await dialog.screenshot({ path: testInfo.outputPath(`usage-day-${appearance}.png`) })
    await page.setViewportSize({ width: 1100, height: 680 })
    await expect.poll(() => dialog.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      return bounds.top >= 0 && bounds.bottom <= innerHeight && element.scrollWidth <= element.clientWidth
    })).toBe(true)
    await dialog.screenshot({ path: testInfo.outputPath(`usage-day-compact-${appearance}.png`) })
    await page.setViewportSize({ width: 1440, height: 900 })
    if (appearance === 'light') {
      await expect(readout).toContainText('200 tokens', { timeout: 20000 })
      fail = true
      await expect(page.getByTestId('code-usage-day-histogram-error')).toContainText('History temporarily unavailable', { timeout: 20000 })
      fail = false
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      await expect(readout).toContainText('200 tokens')
    }
    await page.getByRole('button', { name: 'Close usage activity', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  })
}

test('CRT reads the same account quotas and does not convert missing percentages to 100', async ({ page, workspaceRoot }, testInfo) => {
  const data = fixture()
  await page.route(/\/api\/usage(?:\?|$)/, route => route.fulfill({ json: { usage: data.usage } }))
  await page.route(/\/api\/usage\/day(?:\?|$)/, route => route.fulfill({ json: { detail: data.detail(100) } }))
  await openFarming(page)
  await openNewAgentDialog(page)
  await startAgentFromOpenDialog(page, 'bash', workspaceRoot)
  await page.goto('/farming/crt/', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '[$] BILLING', exact: true }).click()
  const quotas = page.locator('#billing-quota-list')
  await expect(quotas.getByRole('meter')).toHaveCount(2)
  await expect(quotas.getByRole('meter', { name: /CODEX/ })).toHaveAttribute('aria-valuenow', '51')
  await expect(quotas.getByRole('meter', { name: /ANTIGRAVITY Gemini Models/ })).toHaveAttribute('aria-valuenow', '75')
  await expect(quotas).toContainText('alternate: QUOTA UNAVAILABLE')
  await expect(quotas).toContainText('Check the server’s account API network access')
  await expect(quotas).toContainText('An API key login does not provide ChatGPT subscription quota')
  await expect(quotas).toContainText('The provider does not expose account quota')
  await quotas.screenshot({ path: testInfo.outputPath('crt-account-quota.png') })
})

test('summary transport failure is visible and a new read recovers', async ({ page }) => {
  await page.route(/\/api\/usage(?:\?|$)/, route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }))
  await openFarming(page)
  await expect(page.getByTestId('code-usage-panel')).toContainText('Usage unavailable')
  const data = fixture()
  await page.route(/\/api\/usage(?:\?|$)/, route => route.fulfill({ json: { usage: data.usage } }))
  await page.reload()
  const toggle = page.getByTestId('code-usage-toggle')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await expect(page.getByTestId('code-usage-panel')).toContainText('51%')
  await expect(page.getByTestId('code-usage-panel')).not.toContainText('Usage unavailable')
})
