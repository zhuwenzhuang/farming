import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'
import type { Page } from '@playwright/test'
import {
  FARMING_GITHUB_URL,
  type StarPromptMode,
  type StarPromptOutcome,
  type StarPromptStatus,
} from '../../shared/star-prompt'

const SCREENSHOT_DIR = process.env.FARMING_STAR_PROMPT_SCREENSHOT_DIR
const INVITATION_RUNTIME_KEY = 'farmingPetRestReminderInvitationRuntime'

function makeStatus(overrides: Partial<StarPromptStatus> = {}): StarPromptStatus {
  return {
    canDecline: false,
    dismissCount: 0,
    completedTurns: 5,
    deferredUntil: null,
    eligible: true,
    mode: 'gh',
    nextThreshold: 5,
    outcome: 'pending',
    probed: true,
    readOnly: false,
    repoUrl: FARMING_GITHUB_URL,
    ...overrides,
  }
}

async function mockStarPromptApi(
  page: Page,
  options: {
    initial?: Partial<StarPromptStatus>
    starSucceeds?: boolean
  } = {},
) {
  let current = makeStatus(options.initial)
  const calls = {
    get: 0,
    star: 0,
    defer: 0,
    dismiss: 0,
    accept: 0,
  }

  await page.route('**/api/star-prompt**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const pathname = url.pathname

    if (request.method() === 'GET' && pathname.endsWith('/api/star-prompt')) {
      calls.get += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ starPrompt: current }),
      })
      return
    }

    if (request.method() === 'POST' && pathname.endsWith('/api/star-prompt/star')) {
      calls.star += 1
      if (options.starSucceeds !== false) {
        current = { ...current, outcome: 'starred', eligible: false, mode: 'gh' }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            mode: 'gh' satisfies StarPromptMode,
            starred: true,
            repoUrl: current.repoUrl,
            status: current,
          }),
        })
      } else {
        current = { ...current, mode: 'web' }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            mode: 'web' satisfies StarPromptMode,
            starred: false,
            repoUrl: current.repoUrl,
            status: current,
          }),
        })
      }
      return
    }

    if (request.method() === 'POST' && pathname.endsWith('/api/star-prompt/defer')) {
      calls.defer += 1
      current = { ...current, eligible: false, deferredUntil: Date.now() + 7 * 86_400_000, nextThreshold: 15 }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ starPrompt: current }),
      })
      return
    }

    if (request.method() === 'POST' && pathname.endsWith('/api/star-prompt/dismiss')) {
      calls.dismiss += 1
      current = { ...current, eligible: false, outcome: 'dismissed_forever' satisfies StarPromptOutcome }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ starPrompt: current }),
      })
      return
    }

    if (request.method() === 'POST' && pathname.endsWith('/api/star-prompt/accept')) {
      calls.accept += 1
      current = { ...current, eligible: false, deferredUntil: null }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ starPrompt: current }),
      })
      return
    }

    await route.continue()
  })

  return {
    calls,
    getCurrent: () => current,
  }
}

async function applyAppearance(page: Page, appearance: 'light' | 'dark' | 'paper') {
  await page.emulateMedia({
    colorScheme: appearance === 'dark' ? 'dark' : 'light',
    reducedMotion: 'reduce',
  })
  await page.evaluate((theme) => {
    document.documentElement.dataset.appearance = theme
    document.body.dataset.appearance = theme
  }, appearance)
  await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance)
}

async function stubWindowOpen(page: Page, allowed: boolean) {
  await page.addInitScript((allow) => {
    const opened: string[] = []
    ;(window as unknown as { __starOpened: string[] }).__starOpened = opened
    window.open = ((url?: string | URL) => {
      opened.push(String(url ?? ''))
      return allow ? ({ opener: window } as unknown as Window) : null
    }) as typeof window.open
  }, allowed)
}

async function preventGithubNavigation(page: Page) {
  await page.evaluate(() => {
    document.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('a.code-flower-hit')) event.preventDefault()
    }, true)
  })
}

const flower = (page: Page) => page.getByTestId('brand-about-flower')
const flowerHit = (page: Page) => page.getByTestId('brand-about-flower-hit')
const caption = (page: Page) => page.getByTestId('brand-about-star-caption')
const bee = (page: Page) => page.locator('[data-testid="brand-about-flower"] .code-flower-bee-orbit')
const visiblePollen = (page: Page) => page.locator('[data-testid="brand-about-flower"] .code-flower-pollen circle:not([opacity="0"])')

test('a live eligibility notification opens the invitation without a protocol error', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: false } })
  let notify!: () => void
  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    socket.connectToServer()
    notify = () => socket.send(JSON.stringify({ type: 'star-prompt-eligible' }))
  })
  await openFarming(page)
  await expect.poll(() => api.calls.get).toBeGreaterThan(0)
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)
  api.getCurrent().eligible = true
  notify()
  await expect(page.getByTestId('pet-star-invitation')).toBeVisible()
  await expect(page.getByText('unsupported server message: star-prompt-eligible')).toHaveCount(0)
  expect(api.calls.star).toBe(0)
})

test('the support invitation opens About and ends invitations without starring', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: true, mode: 'gh' } })
  await openFarming(page)

  const bubble = page.getByTestId('pet-star-invitation')
  await expect(bubble).toBeVisible()
  await expect(bubble.locator('.code-flower-trigger')).toHaveCount(0)
  await expect(bubble).not.toContainText(/Star/)
  await expect(page.getByTestId('pet-star-dismiss')).toHaveCount(0)

  await bubble.getByRole('button', { name: 'Support Farming', exact: true }).click()
  await expect(page.getByTestId('code-brand-dialog')).toBeVisible()
  await expect(bubble).toHaveCount(0)
  await expect.poll(() => api.calls.accept).toBe(1)
  expect(api.calls.star).toBe(0)

  await page.getByTestId('code-brand-dialog').locator('.code-brand-close').click()
  await expect(page.getByTestId('code-brand-dialog')).toHaveCount(0)
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)
})

test('opening support and closing About keeps the invitation gone after reload', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: true, canDecline: true, dismissCount: 2 } })
  await openFarming(page)
  const bubble = page.getByTestId('pet-star-invitation')
  await expect(bubble.getByRole('button')).toHaveCount(1)
  await page.getByTestId('pet-star-open-about').click()
  await page.getByTestId('code-brand-dialog').locator('.code-brand-close').click()
  await expect.poll(() => api.calls.accept).toBe(1)
  const status = page.waitForResponse('**/api/star-prompt')
  await page.reload()
  await status
  await expect(page.getByTestId('code-product-mark')).toBeVisible()
  await expect(bubble).toHaveCount(0)
  expect(api.calls).toMatchObject({ defer: 0, dismiss: 0, star: 0 })
})

test('Pet rest-reminder invitation outranks the star invitation and never stacks two bubbles', async ({ page }) => {
  await page.addInitScript(({ key }) => {
    sessionStorage.setItem(key, JSON.stringify({
      version: 1,
      foregroundMs: 30 * 60_000,
      foregroundStartedAt: null,
    }))
  }, { key: INVITATION_RUNTIME_KEY })
  await mockStarPromptApi(page, { initial: { eligible: true, mode: 'gh', canDecline: true, dismissCount: 2 } })
  await openFarming(page)

  await expect(page.getByTestId('pet-rest-invitation')).toBeVisible()
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)

  await page.getByTestId('pet-rest-invitation').locator('.code-pet-close').click()
  await expect(page.getByTestId('pet-rest-invitation')).toHaveCount(0)
  await expect(page.getByTestId('pet-star-invitation')).toBeVisible()

  await page.getByTestId('pet-star-open-about').click()
  await expect(page.getByTestId('code-brand-dialog')).toBeVisible()
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)
})

test('About invites support and names the GitHub action on hover and focus', async ({ page }) => {
  await mockStarPromptApi(page, { initial: { eligible: false, mode: 'gh' } })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()

  await expect(flower(page)).toHaveAttribute('data-state', 'pending')
  await expect(caption(page)).toHaveText('Support Farming', { useInnerText: true })

  await flowerHit(page).hover()
  await expect(caption(page)).toBeVisible()
  await expect(caption(page)).toHaveText('Star Farming on GitHub', { useInnerText: true })
  await page.mouse.move(5, 5)
  await expect(caption(page)).toHaveText('Support Farming', { useInnerText: true })

  await page.keyboard.press('Tab')
  await expect(flowerHit(page)).toBeFocused()
  await expect(caption(page)).toBeVisible()
  await expect(caption(page)).toHaveText('Star Farming on GitHub', { useInnerText: true })
  await expect(flowerHit(page)).toHaveAttribute('aria-label', /GitHub/)
})

test('the bee follows the mouse in About and comes to the blossom over the daisy', async ({ page }) => {
  await mockStarPromptApi(page, { initial: { eligible: false, mode: 'gh' } })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()
  await expect(bee(page)).toHaveAttribute('data-flight', 'rest')

  const dialogBox = await page.getByTestId('code-brand-dialog').locator('.code-brand-dialog').boundingBox()
  expect(dialogBox).not.toBeNull()
  await page.mouse.move(dialogBox!.x + 40, dialogBox!.y + 60)
  await page.mouse.move(dialogBox!.x + 60, dialogBox!.y + 70)
  await expect(bee(page)).toHaveAttribute('data-flight', 'follow')

  const beeBox = async () => (await bee(page).boundingBox())!
  await expect.poll(async () => {
    const box = await beeBox()
    return Math.hypot(box.x - (dialogBox!.x + 66), box.y - (dialogBox!.y + 54))
  }, { timeout: 4_000 }).toBeLessThan(40)

  await flowerHit(page).hover()
  const blossomBox = (await page.locator('.code-flower-heart').boundingBox())!
  await expect.poll(async () => {
    const box = await beeBox()
    return Math.hypot(box.x - (blossomBox.x + blossomBox.width / 2), box.y - (blossomBox.y + blossomBox.height / 2))
  }, { timeout: 4_000 }).toBeLessThan(48)
})

test('one-click gh star blooms the daisy and pointer movement can interrupt the orbit', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: false, mode: 'gh' }, starSucceeds: true })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()
  await expect(flower(page)).toHaveAttribute('data-bloomed', 'false')

  await flowerHit(page).click()
  await expect(visiblePollen(page).first()).toBeVisible()
  await expect(bee(page)).toHaveAttribute('data-flight', 'orbit')
  await expect(flower(page)).toHaveAttribute('data-state', 'starred')
  await expect(flower(page)).toHaveAttribute('data-bloomed', 'true')
  expect(api.calls.star).toBe(1)

  await page.locator('.code-brand-story').hover()
  await expect(bee(page)).toHaveAttribute('data-flight', 'follow', { timeout: 900 })
  await page.mouse.move(5, 5)
  await expect(bee(page)).toHaveAttribute('data-flight', 'orbit', { timeout: 800 })
  await expect(caption(page)).toHaveText('')
  await expect(caption(page).locator('svg')).toBeVisible()

  await page.getByTestId('code-brand-dialog').locator('.code-brand-close').click()
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)
})

test('an existing star opens quietly; clicking replays without any request', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: false, outcome: 'starred', mode: 'gh' } })
  await openFarming(page)
  await expect(page.getByTestId('pet-star-invitation')).toHaveCount(0)
  await page.getByTestId('code-product-mark').click()

  await expect(flower(page)).toHaveAttribute('data-state', 'starred')
  // Opening is not a click: no pollen and no forced celebration.
  await page.waitForTimeout(400)
  await expect(visiblePollen(page)).toHaveCount(0)
  await expect(caption(page)).toHaveText('')
  await expect(caption(page).locator('svg')).toHaveAttribute('fill', 'currentColor')
  await flowerHit(page).hover()
  await expect(caption(page)).toHaveText('')
  await expect(caption(page).locator('svg')).toBeVisible()
  await expect(flowerHit(page)).toHaveAccessibleName('Replay animation')

  const dialogBox = (await page.getByTestId('code-brand-dialog').locator('.code-brand-dialog').boundingBox())!
  await page.mouse.move(dialogBox.x + 50, dialogBox.y + 80)
  await page.mouse.move(dialogBox.x + 70, dialogBox.y + 90)
  await expect(bee(page)).toHaveAttribute('data-flight', 'follow')

  await flowerHit(page).click()
  await expect(visiblePollen(page).first()).toBeVisible()
  await expect(bee(page)).toHaveAttribute('data-flight', 'orbit')
  expect(api.calls.star).toBe(0)
  expect(api.calls.accept).toBe(0)
})

test('without gh the daisy is a GitHub link that blooms once and records acceptance once', async ({ page }) => {
  const api = await mockStarPromptApi(page, { initial: { eligible: false, mode: 'web' } })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()

  const hit = flowerHit(page)
  await expect(hit).toHaveAttribute('href', FARMING_GITHUB_URL)
  await expect(hit).toHaveAttribute('target', '_blank')
  await hit.hover()
  await expect(caption(page)).toHaveText('Open the Farming repository on GitHub', { useInnerText: true })
  await expect(page.getByTestId('code-brand-dialog')).not.toContainText(/\bgh\b/)

  await preventGithubNavigation(page)
  await hit.click()
  await expect(flower(page)).toHaveAttribute('data-state', 'accepted')
  await page.mouse.move(5, 5)
  await expect(caption(page)).toBeEmpty()
  await expect(visiblePollen(page).first()).toBeVisible()
  await expect.poll(() => api.calls.accept).toBe(1)

  await hit.click()
  await page.waitForTimeout(200)
  expect(api.calls.accept).toBe(1)
  expect(api.calls.star).toBe(0)
})

test('a failed gh star continues on GitHub without an error', async ({ page }) => {
  await stubWindowOpen(page, true)
  const api = await mockStarPromptApi(page, { initial: { eligible: false, mode: 'gh' }, starSucceeds: false })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()

  await flowerHit(page).click()
  await expect(flower(page)).toHaveAttribute('data-state', 'accepted')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('code-brand-dialog')).not.toContainText(/\bgh\b/)
  expect(api.calls.star).toBe(1)
  await expect.poll(() => api.calls.accept).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { __starOpened: string[] }).__starOpened)).toEqual([FARMING_GITHUB_URL])
})

test('a failed gh star with a blocked tab quietly turns the daisy into a link', async ({ page }) => {
  await stubWindowOpen(page, false)
  const api = await mockStarPromptApi(page, { initial: { eligible: false, mode: 'gh' }, starSucceeds: false })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()

  await flowerHit(page).click()
  expect(api.calls.star).toBe(1)
  await expect(flowerHit(page)).toHaveAttribute('href', FARMING_GITHUB_URL)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByTestId('code-brand-dialog')).not.toContainText(/\bgh\b/)
})

test('reduced motion keeps the bee resting, without following or pollen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const api = await mockStarPromptApi(page, { initial: { eligible: false, outcome: 'starred' } })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()

  const transform = () => bee(page).evaluate(element => (element as HTMLElement).style.transform)
  const before = await transform()
  expect(before).not.toBe('')
  const dialogBox = (await page.getByTestId('code-brand-dialog').locator('.code-brand-dialog').boundingBox())!
  await page.mouse.move(dialogBox.x + 40, dialogBox.y + 60)
  await flowerHit(page).click()
  await page.waitForTimeout(500)
  await expect(bee(page)).toHaveAttribute('data-flight', 'rest')
  expect(await transform()).toBe(before)
  await expect(visiblePollen(page)).toHaveCount(0)
  expect(api.calls.star).toBe(0)
})

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`visual verification across ${appearance} theme for the Pet invitation and About daisy`, async ({ page }) => {
    const settings = await page.request.post('/farming/api/settings', {
      data: { language: 'zh', instanceName: 'Farming demo' },
    })
    expect(settings.ok()).toBeTruthy()
    await mockStarPromptApi(page, { initial: { eligible: true, mode: 'gh' }, starSucceeds: true })
    await openFarming(page)
    await applyAppearance(page, appearance)

    const bubble = page.getByTestId('pet-star-invitation')
    await expect(bubble).toBeVisible()
    await expect(bubble.getByRole('button', { name: '支持一下 Farming', exact: true })).toBeVisible()
    await expect(bubble.locator('.code-pet-close')).toHaveCount(0)

    if (SCREENSHOT_DIR) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
      await page.locator('.code-sidebar-footer').screenshot({
        path: path.join(SCREENSHOT_DIR, `support-${appearance}.png`),
        animations: 'disabled',
      })
      const sidebarBox = await page.locator('.code-sidebar').boundingBox()
      if (sidebarBox) {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `pet-star-${appearance}.png`),
          animations: 'disabled',
          clip: sidebarBox,
        })
      }
    }

    await page.getByTestId('pet-star-open-about').click()
    const aboutDialog = page.getByTestId('code-brand-dialog')
    await expect(aboutDialog).toBeVisible()
    await expect(flowerHit(page)).toBeVisible()

    if (SCREENSHOT_DIR) {
      await aboutDialog.screenshot({
        path: path.join(SCREENSHOT_DIR, `brand-about-star-${appearance}.png`),
        animations: 'disabled',
      })
    }
  })
}
