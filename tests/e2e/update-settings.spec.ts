import { expect, openFarming, test } from './fixtures'

function updateStatus({
  current = '2.2.6',
  phase = 'idle',
  available = true,
  method = 'npm',
  receivedBytes,
  totalBytes,
  startedAt,
  preparedAt,
}: {
  current?: string
  phase?: string
  available?: boolean
  method?: string
  receivedBytes?: number
  totalBytes?: number
  startedAt?: string
  preparedAt?: string
} = {}) {
  return {
    method,
    current: { releaseVersion: current, packageVersion: current, type: method },
    latest: { version: '2.2.8', assetName: '2.2.8', blockedReason: '' },
    selected: { version: '2.2.8', assetName: '2.2.8', blockedReason: '' },
    versions: [{
      version: '2.2.8',
      assetName: '2.2.8',
      available,
      installable: true,
    }],
    available,
    installable: true,
    state: {
      phase,
      version: '2.2.8',
      previousVersion: '2.2.6',
      receivedBytes,
      totalBytes,
      startedAt,
      preparedAt,
    },
  }
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`a quiet update reminder opens Updates and clears on refresh in ${appearance}`, async ({ page }, testInfo) => {
    const checks: string[] = []
    await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => {
      const request = route.request()
      checks.push(request.method())
      const force = new URL(request.url()).searchParams.has('force')
      return route.fulfill({ json: { update: updateStatus({ available: !force }) } })
    })
    await page.request.post('/farming/api/settings', { data: { appearance } })
    await openFarming(page)
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance)
    const settings = page.getByTestId('code-sidebar-options')
    await expect(settings).toHaveAccessibleName('Settings')
    await expect(page.getByTestId('code-settings-panel')).toHaveCount(0)
    const invitation = page.getByTestId('pet-update-invitation')
    await expect(invitation).toContainText('2.2.8')
    await testInfo.attach('update-reminder', { body: await page.locator('.code-sidebar').screenshot(), contentType: 'image/png' })
    await invitation.getByRole('button', { name: /View update/ }).click()
    const card = page.getByTestId('code-settings-update-card')
    await expect(card).toBeInViewport({ ratio: 0.9 })
    await card.getByRole('button', { name: 'Refresh' }).click()
    await expect(card).toContainText('Up to date')
    await expect(invitation).toHaveCount(0)
    expect(checks.every(method => method === 'GET')).toBe(true)
  })
}

test('update reminders survive reload and respect a rolling day after dismissal across versions', async ({ page }) => {
  const start = Date.now()
  const hour = 3600000
  // Advancing a day would independently trigger the higher-priority break setup.
  await page.request.post('/farming/api/settings', { data: { restReminderIntervalSeconds: 0 } })
  await page.clock.setFixedTime(start)
  let version = '2.2.8'
  await page.route(/\/farming\/api\/update$/, route => {
    const update = updateStatus()
    update.selected.version = version
    return route.fulfill({ json: { update } })
  })
  await openFarming(page)
  const bubble = page.getByTestId('pet-update-invitation')
  await expect(bubble).toContainText(version)
  await page.clock.setFixedTime(start + hour)
  await bubble.getByRole('button', { name: 'Remind me in 24 hours' }).click()
  await expect(bubble).toHaveCount(0)
  const reminderState = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(item => item.startsWith('farming:pet:update:'))
    return key ? JSON.parse(localStorage.getItem(key) || '{}') : {}
  })
  expect((await reminderState()).until).toBe(start + 25 * hour)
  version = '2.2.9'
  await page.clock.setFixedTime(start + 24 * hour)
  await page.reload()
  await page.getByTestId('code-sidebar-options').click()
  await expect(page.getByTestId('code-settings-interface-section')).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('code-settings-panel')).toHaveCount(0)
  await expect(bubble).toHaveCount(0)
  expect((await reminderState()).until).toBe(start + 25 * hour)
  // Closing Settings queues a Web Lock check in the old document. End that
  // visit before advancing time so it cannot claim the next day's reminder.
  await page.goto('about:blank')
  await page.clock.setFixedTime(start + 25 * hour)
  await openFarming(page)
  await expect(bubble).toContainText(version)
  expect((await reminderState()).until).toBe(start + 49 * hour)
  await bubble.getByRole('button', { name: /View update/ }).click()
  expect((await reminderState()).viewed).toBe(version)
  await page.clock.setFixedTime(start + 50 * hour)
  const check = page.waitForResponse(/\/farming\/api\/update$/)
  await page.reload()
  await check
  await expect(page.getByTestId('code-sidebar-options')).toBeVisible()
  await expect(bubble).toHaveCount(0)
  expect((await reminderState()).viewed).toBe(version)
})

test('update settings use a compact version summary and an explicit update button', async ({ page }) => {
  await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ update: updateStatus() }),
  }))

  await openFarming(page)
  await page.getByTestId('code-sidebar-options').click()

  const card = page.getByTestId('code-settings-update-card')
  const updateButton = page.getByTestId('code-settings-update-action')
  await expect(card).toContainText('2.2.6')
  await expect(card).toContainText('2.2.8')
  await expect(card).toContainText('npm · Update available')
  await expect(updateButton).toHaveText('Prepare 2.2.8')
  await expect(updateButton).toBeEnabled()
  await expect(card.getByRole('button', { name: 'Refresh' })).toBeVisible()
  await expect(card.getByRole('combobox', { name: 'Target' })).toHaveCount(0)
  await expect(card.getByRole('textbox')).toHaveCount(0)

  const metrics = await card.evaluate(element => {
    const cardRect = element.getBoundingClientRect()
    const actionRect = element.querySelector('[data-testid="code-settings-update-action"]')?.getBoundingClientRect()
    return {
      height: cardRect.height,
      actionWidth: actionRect?.width ?? 0,
      actionHeight: actionRect?.height ?? 0,
    }
  })
  expect(metrics.height).toBeLessThan(100)
  expect(metrics.actionWidth).toBeGreaterThanOrEqual(88)
  expect(metrics.actionHeight).toBeGreaterThanOrEqual(32)
})

test('update request errors stay inside the update card', async ({ page }) => {
  const message = 'request timed out for https://registry.npmjs.org/farming-code'
  await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => route.fulfill({
    status: 504,
    contentType: 'application/json',
    body: JSON.stringify({ error: message }),
  }))

  await openFarming(page)
  await page.getByTestId('code-sidebar-options').click()

  const updateCard = page.getByTestId('code-settings-update-card')
  await expect(updateCard.getByRole('alert')).toHaveText(message)
  await expect(page.getByTestId('pet-update-invitation')).toHaveCount(0)

  const agentPermissionsSection = page.locator('.code-settings-section').filter({
    has: page.getByRole('heading', { name: 'Agent Permissions' }),
  })
  await expect(agentPermissionsSection.getByRole('alert')).toHaveCount(0)
})

test('an externally deployed newer package shows authoritative current state only', async ({ page }) => {
  await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      update: {
        method: 'npm',
        current: { releaseVersion: '2.2.34', packageVersion: '2.2.34', type: 'npm' },
        latest: { version: '2.2.34', assetName: '2.2.34', blockedReason: '' },
        selected: { version: '', assetName: '', blockedReason: '' },
        versions: [],
        available: false,
        installable: false,
        state: { phase: 'idle' },
      },
    }),
  }))

  await openFarming(page)
  await page.getByTestId('code-sidebar-options').click()

  const card = page.getByTestId('code-settings-update-card')
  await expect(card).toContainText('2.2.34')
  await expect(card).toContainText('npm · Up to date')
  await expect(card).not.toContainText('Update failed')
  await expect(card.getByRole('combobox', { name: 'Target' })).toHaveCount(0)
  await expect(page.getByTestId('code-settings-update-action')).toHaveText('Prepare update')
  await expect(page.getByTestId('code-settings-update-action')).toBeDisabled()
})

test('non-npm installations expose no update source or enabled update action', async ({ page }) => {
  await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      update: {
        method: 'app-bundle',
        current: { releaseVersion: '2.2.6', packageVersion: '2.2.6', type: 'app-bundle' },
        latest: {
          version: '',
          assetName: '',
          source: '',
          blockedReason: 'App bundles update by reinstalling a release package or switching to npm',
        },
        selected: {
          version: '',
          assetName: '',
          blockedReason: 'App bundles update by reinstalling a release package or switching to npm',
        },
        versions: [],
        available: false,
        installable: false,
        state: { phase: 'idle' },
      },
    }),
  }))

  await openFarming(page)
  await page.getByTestId('code-sidebar-options').click()

  const card = page.getByTestId('code-settings-update-card')
  await expect(card).toContainText('App bundles update by reinstalling a release package or switching to npm')
  await expect(page.getByTestId('pet-update-invitation')).toHaveCount(0)
  await expect(card.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByTestId('code-settings-update-action')).toHaveCount(0)
})

test('prepared update waits for explicit restart, then reloads the new frontend', async ({ page }) => {
  let prepareStarted = false
  let restartStarted = false
  let installRequests = 0
  let restartRequests = 0
  await page.route(/\/farming\/api\/update(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      update: restartStarted
        ? updateStatus({ current: '2.2.8', phase: 'succeeded', available: false })
        : prepareStarted
          ? updateStatus({
            phase: 'ready-to-restart',
            startedAt: new Date(Date.now() - 8_000).toISOString(),
            preparedAt: new Date().toISOString(),
          })
          : updateStatus(),
    }),
  }))
  await page.route(/\/farming\/api\/update\/install$/, route => {
    prepareStarted = true
    installRequests += 1
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        update: {
          state: { phase: 'installing', version: '2.2.8', previousVersion: '2.2.6' },
          blockingAgents: [],
        },
      }),
    })
  })
  await page.route(/\/farming\/api\/update\/restart$/, route => {
    restartStarted = true
    restartRequests += 1
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        update: {
          state: { phase: 'restarting', version: '2.2.8', previousVersion: '2.2.6' },
          blockingAgents: [],
        },
      }),
    })
  })

  await openFarming(page)
  await page.getByTestId('code-sidebar-options').click()
  const panel = page.getByTestId('code-settings-panel')
  await page.getByTestId('code-settings-update-action').click()

  await expect(panel.getByText('Preparing update…')).toHaveCount(1)
  const card = page.getByTestId('code-settings-update-card')
  await expect(card).toContainText('Update ready. Restart to apply it.')
  const restartButton = page.getByTestId('code-settings-update-action')
  await expect(restartButton).toHaveText('Restart to update')
  await expect(restartButton).toBeEnabled()

  await page.setViewportSize({ width: 320, height: 720 })
  const bounds = await card.evaluate(element => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }))
  expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.clientWidth)

  const navigation = page.waitForEvent('framenavigated', frame => frame === page.mainFrame())
  await restartButton.click()
  await expect(panel.getByText('The new version is installed. Restarting Farming.')).toHaveCount(1)
  await navigation
  await expect(page.getByTestId('app-shell')).toBeVisible()
  expect(installRequests).toBe(1)
  expect(restartRequests).toBe(1)

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByTestId('code-sidebar-options').click()
  await expect(page.getByTestId('code-settings-update-card')).toContainText('2.2.8')
  await expect(page.getByTestId('code-settings-update-action')).toHaveText('Prepare update')
  await expect(page.getByTestId('code-settings-update-action')).toBeDisabled()
})
