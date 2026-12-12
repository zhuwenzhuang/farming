import type { Page } from '@playwright/test'
import { FARMING_GITHUB_URL, type StarPromptStatus } from '../../shared/star-prompt'
import { expect, openFarming, test } from './fixtures'

const pending: StarPromptStatus = {
  canDecline: false,
  completedTurns: 5,
  deferredUntil: null,
  dismissCount: 0,
  eligible: true,
  mode: 'gh',
  nextThreshold: 5,
  outcome: 'pending',
  probed: true,
  readOnly: false,
  repoUrl: FARMING_GITHUB_URL,
}
const starred: StarPromptStatus = { ...pending, eligible: false, outcome: 'starred', mode: 'web' }

async function openStarredAbout(page: Page) {
  const writes: string[] = []
  await page.route('**/api/star-prompt**', async route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url())
    await route.fulfill({ json: { starPrompt: starred } })
  })
  await openFarming(page)
  await page.getByTestId('code-product-mark').click()
  const flower = page.getByTestId('brand-about-flower')
  await expect(flower).toHaveAttribute('data-state', 'starred')
  // The star probe can finish before the browser has decoded the artwork.
  // Establish the full composition before sampling any individual frame.
  await flower.locator('img').evaluateAll(images =>
    Promise.all(images.map(image => (image as HTMLImageElement).decode())),
  )
  return {
    bee: flower.locator('.code-flower-bee-orbit'),
    hit: flower.getByTestId('brand-about-flower-hit'),
    pollen: flower.locator('.code-flower-pollen circle:not([opacity="0"])'),
    writes,
  }
}

test('the About bee follows the pointer in both directions and a starred flower replays locally', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const { bee, hit, pollen, writes } = await openStarredAbout(page)
  const petals = page.getByTestId('brand-about-flower').locator('.code-flower-petal')
  await expect(petals).toHaveCount(10)
  await expect.poll(() => petals.evaluateAll(images =>
    images.every(image => image instanceof HTMLImageElement && image.naturalWidth > 0),
  )).toBe(true)
  const restingPetal = await petals.first().evaluate(el => getComputedStyle(el).transform)
  const center = await hit.evaluate(el => {
    const box = el.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  const beeX = () => bee.evaluate(el => {
    const box = el.getBoundingClientRect()
    return box.x + box.width / 2
  })
  await page.mouse.move(center.x - 108, center.y - 16, { steps: 12 })
  await expect(bee).toHaveAttribute('data-flight', 'follow', { timeout: 1500 })
  await expect.poll(beeX).toBeLessThan(center.x - 32)
  await page.mouse.move(center.x + 108, center.y - 16, { steps: 24 })
  await expect.poll(beeX).toBeGreaterThan(center.x + 32)
  const wings = bee.locator('.code-flower-wing-front')
  const firstBeat = await wings.evaluate(el => getComputedStyle(el).transform)
  await expect.poll(() => wings.evaluate(el => getComputedStyle(el).transform)).not.toBe(firstBeat)
  await expect(pollen).toHaveCount(0)
  await hit.click()
  await expect(bee).toHaveAttribute('data-flight', 'collect')
  await expect(pollen.first()).toBeVisible()
  await expect(bee).toHaveAttribute('data-flight', 'orbit')
  await expect.poll(() => petals.first().evaluate(el => getComputedStyle(el).transform)).not.toBe(restingPetal)
  // Lead the bee away during the first lap. Leaving the dialog must release
  // it immediately, even if the pointer is now stationary outside.
  await page.mouse.move(center.x + 110, center.y - 60)
  await expect(bee).toHaveAttribute('data-flight', 'follow', { timeout: 900 })
  await page.mouse.move(4, 4)
  await expect(bee).toHaveAttribute('data-flight', 'orbit', { timeout: 800 })
  await expect(pollen).toHaveCount(0)
  // Observe continued travel on both sides beyond one whole revolution.
  for (const direction of [-1, 1, -1, 1]) {
    await expect.poll(async () => direction * (await beeX() - center.x), {
      intervals: [100, 200], timeout: 7000,
    }).toBeGreaterThan(28)
    await expect(bee).toHaveAttribute('data-flight', 'orbit')
  }
  await page.mouse.move(center.x - 108, center.y)
  await expect(bee).toHaveAttribute('data-flight', 'follow')
  await expect.poll(beeX).toBeLessThan(center.x - 64)
  await expect(bee).toHaveAttribute('data-flight', 'orbit', { timeout: 2500 })
  await expect(pollen).toHaveCount(0)
  await hit.click()
  await expect(pollen.first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('code-product-mark')).toBeFocused()
  await page.getByTestId('code-product-mark').press('Enter')
  await expect(bee).toHaveAttribute('data-flight', 'rest')
  expect(writes).toEqual([])
})

async function trackBee(page: Page) {
  await page.clock.install()
  const { bee, hit, pollen, writes } = await openStarredAbout(page)
  const box = (await hit.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  const pose = () => bee.evaluate(el => {
    const { x, y } = el.getBoundingClientRect()
    const facing = getComputedStyle(el.querySelector('.code-flower-bee-facing')!)
    const matrix = new DOMMatrixReadOnly(facing.transform)
    const bodies = Array.from(el.querySelectorAll<HTMLElement>('.code-flower-bee-body'))
      .filter(node => Number(getComputedStyle(node).opacity) > 0)
    const layers = Array.from(bodies[0]!.querySelectorAll('img'))
    const joint = (name: string) => getComputedStyle(el.querySelector('.code-flower-bee-' + name)!).transform
    return {
      x, y, side: Math.sign(matrix.a), width: Math.hypot(matrix.a, matrix.b), lift: Math.hypot(matrix.c, matrix.d),
      body: bodies[0]?.dataset.pose,
      singleBody: bodies.length === 1 && getComputedStyle(bodies[0]!).opacity === '1'
        && layers.length > 0 && layers.every(img => img.naturalWidth > 0),
      face: joint('face'), tail: joint('tail'), feelers: joint('feelers'),
      flight: el.getAttribute('data-flight'), pitch: Math.atan(matrix.b / matrix.a) * 180 / Math.PI,
    }
  })
  let last = await pose()
  const fly = async (frames: number) => {
    const samples = []
    for (let i = 0; i < frames; i++) {
      await page.clock.runFor(16)
      const next = await pose()
      const dx = next.x - last.x
      samples.push({
        ...next,
        pitchDelta: Math.abs(next.pitch - last.pitch),
        speed: Math.hypot(dx, next.y - last.y) / 0.016,
        forward: dx * next.side,
      })
      last = next
    }
    expect(Math.max(...samples.map(p => p.speed))).toBeLessThan(151)
    expect(Math.min(...samples.map(p => p.forward))).toBeGreaterThanOrEqual(-0.01)
    expect(Math.max(...samples.map(p => p.pitchDelta))).toBeLessThan(2.01)
    expect(Math.min(...samples.map(p => p.width))).toBeGreaterThan(0.99)
    expect(samples.every(p => p.singleBody)).toBe(true)
    return samples
  }
  return { fly, x, y, pose: () => last, pollen, writes }
}

test('the bee visits each buttercup without activating the daisy and releases its stem', async ({ page }) => {
  const { fly, pollen, writes } = await trackBee(page)
  const sprigs = page.locator('.code-flower-buttercup')
  await expect(sprigs).toHaveCount(2)
  const leaves = page.locator('.code-flower-leaves')
  await expect(leaves).toBeVisible()
  const garden = (await leaves.boundingBox())!
  const bends = () => sprigs.evaluateAll(els => els.map(el =>
    Math.asin(new DOMMatrixReadOnly(getComputedStyle(el).transform).b) * 180 / Math.PI,
  ))
  // Aim at the painted yellow centers in the garden, not the center of
  // either image element. Each layer spans the entire painting.
  for (const [index, u, v] of [[0, 0.16, 0.41], [1, 0.87, 0.59]] as const) {
    const cx = garden.x + garden.width * u
    const cy = garden.y + garden.height * v
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.code-flower-hit') === null,
      { x: cx, y: cy })).toBe(true)
    await page.mouse.move(cx, cy)
    const samples = await fly(125)
    expect(samples.every(p => p.flight === 'follow')).toBe(true)
    expect(samples.some(p => p.body === 'dip' && Math.hypot(p.x - cx, p.y + 13 - cy) < 6)).toBe(true)
    await page.mouse.click(cx, cy)
    await expect(pollen).toHaveCount(0)
    await expect(page.locator('.code-flower-bee-orbit')).toHaveAttribute('data-flight', 'follow')
    let pressed = false
    for (let i = 0; i < 20 && !pressed; i++) {
      await fly(6)
      const angles = await bends()
      pressed = Math.abs(angles[index]!) > 3.5
      expect(Math.abs(angles[1 - index]!)).toBeLessThan(3)
    }
    expect(pressed).toBe(true)
  }
  await page.mouse.move(4, 4)
  expect((await fly(80)).every(p => p.flight === 'rest')).toBe(true)
  expect((await bends()).every(angle => Math.abs(angle) < 3)).toBe(true)
  await expect(pollen).toHaveCount(0)
  expect(writes).toEqual([])
  await page.clock.resume()
})

test('the bee moves its head, feelers and abdomen independently at the perch', async ({ page }) => {
  const { fly } = await trackBee(page)
  const hover = await fly(90)
  expect(hover.every(p => p.body === 'side' && p.flight === 'rest')).toBe(true)
  for (const joint of ['face', 'tail', 'feelers'] as const) {
    expect(new Set(hover.map(p => p[joint])).size).toBeGreaterThan(30)
  }
  expect(hover.some(p => p.tail !== p.face && p.face !== p.feelers && p.feelers !== p.tail)).toBe(true)
  await page.clock.resume()
})

test('the bee brakes and turns before flying back from the left', async ({ page }) => {
  const { x, y, fly, pose } = await trackBee(page)
  await page.mouse.move(x - 174, y - 70)
  await fly(68)
  expect(pose().x).toBeLessThan(x - 70)
  await page.mouse.move(4, 4)
  const returning = await fly(65)
  const bank = returning.filter(p => p.body !== 'side')
  expect(bank.map(p => p.body).filter((body, i) => body !== bank[i - 1]?.body))
    .toEqual(['turn', 'quarter', 'front', 'quarter', 'turn'])
  expect(bank.length * 16).toBeLessThanOrEqual(250)
  expect(bank.filter(p => p.body === 'front').length * 16).toBeLessThanOrEqual(120)
  expect(bank.some(p => p.body === 'front' && p.speed < 50)).toBe(true)
  expect(bank.every(p => Math.abs(p.lift - 1) < 0.001)).toBe(true)
  expect(pose().side).toBe(1)
  expect(pose().x).toBeGreaterThan(returning[0]!.x + 45)
  await page.mouse.move(x - 174, y)
  const reversing = await fly(36)
  expect(reversing.slice(0, 24).every(p => p.side === 1 && p.body === 'side')).toBe(true)
  expect(pose().side).toBe(-1)
  await page.clock.resume()
})

test('the bee ignores jitter, faces the blossom and banks twice per lap', async ({ page }) => {
  const { x, y, fly, pose } = await trackBee(page)
  await page.mouse.move(x - 120, y - 70)
  await fly(100)
  for (let i = 0; i < 16; i++) {
    await page.mouse.move(x - 120 + (i % 2 ? 10 : -10), y - 70)
    expect((await fly(i < 2 ? 30 : 10)).every(p => p.side === -1 && p.body === 'side')).toBe(true)
  }
  await page.mouse.move(x, y)
  await fly(100)
  expect((await fly(125)).every(p => (x - p.x) * p.side > 0 && p.body === 'dip')).toBe(true)

  await page.mouse.click(x, y)
  const landing = await fly(100)
  const collecting = landing.filter(p => p.flight === 'collect')
  expect(collecting.every(p => p.body === 'dip' || p.body === 'down')).toBe(true)
  expect(collecting.some(p => p.body === 'down')).toBe(true)
  expect(landing[50]!.flight).toBe('orbit')
  const orbit = await fly(500)
  const crossings = orbit.flatMap((p, i) => i && (orbit[i - 1]!.x < x) !== (p.x < x) ? [i] : [])
  expect(crossings.length).toBeGreaterThanOrEqual(3)
  const lap = orbit.slice(crossings[0], crossings[2])
  const turns = lap.filter((p, i) => i && lap[i - 1]!.side !== p.side)
  expect(turns).toHaveLength(2)
  expect(lap.every(p => ['side', 'turn', 'quarter', 'front'].includes(p.body!))).toBe(true)
  for (const turn of turns) {
    const before = lap[lap.indexOf(turn) - 4]!
    expect(turn.body).toBe('front')
    expect(Math.abs(turn.x - x)).toBeGreaterThan(36)
    expect(Math.abs(turn.y - before.y)).toBeGreaterThan(Math.abs(turn.x - before.x))
  }

  // Freeze the next mid-bank frame so the three themes show the same pose.
  for (let i = 0; i < 450 && pose().body !== 'front'; i++) await fly(1)
  expect(pose().body).toBe('front')
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(theme => {
      document.body.dataset.appearance = theme
      document.documentElement.dataset.appearance = theme
    }, appearance)
    await page.getByRole('dialog').screenshot({ path: test.info().outputPath(`bank-${appearance}.png`) })
  }
  await page.clock.resume()
})

test('a late Pet acceptance cannot replace the fresh About result or trigger another star', async ({ page }) => {
  const writes: string[] = []
  let release!: () => void
  const waitForProbe = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/star-prompt**', async route => {
    const url = new URL(route.request().url())
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { starPrompt: url.searchParams.has('probe') ? starred : pending } })
      return
    }
    writes.push(url.pathname.split('/').pop()!)
    if (url.pathname.endsWith('/accept')) await waitForProbe
    await route.fulfill({ json: { starPrompt: { ...pending, eligible: false } } })
  })
  await openFarming(page)
  const accepted = page.waitForResponse('**/api/star-prompt/accept')
  const flower = page.getByTestId('brand-about-flower')
  try {
    await page.getByTestId('pet-star-open-about').press('Enter')
    await expect(flower).toHaveAttribute('data-state', 'starred')
  } finally {
    release()
  }
  await (await accepted).finished()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('brand-about-flower-hit')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(flower.locator('.code-flower-bee-orbit')).toHaveAttribute('data-flight', 'orbit')
  await expect(flower).toHaveAttribute('data-state', 'starred')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('code-brand-dialog')).toBeHidden()
  await expect(page.getByTestId('pet-star-invitation')).toBeHidden()
  expect(writes).toEqual(['accept'])
})

test('reduced motion prevents both pointer pursuit and pollen on keyboard activation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { bee, hit, pollen, writes } = await openStarredAbout(page)
  await expect(bee).toHaveAttribute('data-flight', 'rest')
  const resting = await bee.boundingBox()
  await page.locator('.code-brand-story').hover()
  await hit.press('Enter')
  await expect(bee).toHaveAttribute('data-flight', 'rest')
  await expect(pollen).toHaveCount(0)
  expect(await bee.boundingBox()).toEqual(resting)
  for (const sprig of await page.locator('.code-flower-buttercup').all()) {
    await expect(sprig).toHaveCSS('transform', 'none')
  }
  for (const joint of ['face', 'tail', 'feelers']) {
    await expect(bee.locator('.code-flower-bee-' + joint)).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  }
  expect(writes).toEqual([])
})

for (const appearance of ['light', 'dark', 'paper'] as const) {
  test(`About checks GitHub silently without shifting the flower in ${appearance}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    let release!: () => void
    const waitForProbe = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/star-prompt**', async route => {
      if (new URL(route.request().url()).searchParams.has('probe')) await waitForProbe
      await route.fulfill({ json: { starPrompt: starred } })
    })
    await openFarming(page)
    await page.evaluate(theme => {
      document.body.dataset.appearance = theme
      document.documentElement.dataset.appearance = theme
    }, appearance)
    await page.getByTestId('code-product-mark').click()
    const hit = page.getByTestId('brand-about-flower-hit')
    const caption = page.getByTestId('brand-about-star-caption')
    let before
    try {
      await expect(hit).toBeDisabled()
      await hit.hover()
      await expect(hit).toHaveCSS('cursor', 'default')
      await expect(caption).toBeEmpty()
      await expect(page.getByRole('dialog').getByRole('progressbar')).toHaveCount(0)
      await page.mouse.move(4, 4)
      before = await hit.boundingBox()
      await page.getByRole('dialog').screenshot({ path: test.info().outputPath('silent-check.png') })
    } finally {
      release()
    }
    await expect(caption.locator('svg')).toBeVisible()
    await expect(caption).toHaveText('')
    const github = page.getByRole('dialog').getByRole('link', { name: 'GitHub', exact: true })
    const link = (await github.boundingBox())!
    const star = (await caption.locator('svg').boundingBox())!
    expect(star.x - link.x - link.width).toBeCloseTo(6)
    expect(star.y + star.height / 2).toBeCloseTo(link.y + link.height / 2, 0)
    await page.getByRole('dialog').screenshot({ path: test.info().outputPath('starred.png') })
    expect(await hit.boundingBox()).toEqual(before)
  })
}

test.describe('touch input', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('the flower names the action before a tap and stays disabled during the probe', async ({ page }) => {
    let release!: () => void
    const waitForProbe = new Promise<void>(resolve => { release = resolve })
    const writes: string[] = []
    await page.route('**/api/star-prompt**', async route => {
      const request = route.request()
      if (request.method() !== 'GET') writes.push(request.url())
      if (new URL(request.url()).searchParams.has('probe')) await waitForProbe
      await route.fulfill({ json: { starPrompt: { ...pending, eligible: false } } })
    })
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').tap()
    await page.getByTestId('code-product-mark').tap()
    const hit = page.getByTestId('brand-about-flower-hit')
    const caption = page.getByTestId('brand-about-star-caption')
    try {
      await expect(hit).toBeDisabled()
      await expect(caption).toBeEmpty()
    } finally {
      release()
    }
    await expect(hit).toBeEnabled()
    await expect(caption).toBeVisible()
    await expect(caption).toHaveText(/Star Farming on GitHub/)
    expect(writes).toEqual([])
  })
})
