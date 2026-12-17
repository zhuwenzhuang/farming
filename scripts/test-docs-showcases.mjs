// Run against the built VitePress preview, optionally passing its base URL.
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = (process.argv[2] || 'http://127.0.0.1:4173/farming').replace(/\/$/, '')
const browser = await chromium.launch({ channel: 'chromium' })
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(base + '/cn/')
  const sections = page.locator('#interactive-demo, .docs-card-grid, #workflow-demo, #crt-demo')
  assert.deepEqual(await sections.evaluateAll(nodes => nodes.map(node => node.id || node.className)),
    ['interactive-demo', 'docs-card-grid', 'workflow-demo', 'crt-demo'])
  await expect(page.locator('#workflow-demo h2')).toHaveText('Agent 蜂群')
  assert.equal(await page.evaluate(() => window.scrollY), 0)
  await page.locator('#workflow-demo iframe').scrollIntoViewIfNeeded()
  const demo = page.frameLocator('#workflow-demo iframe')
  const track = demo.getByRole('slider')
  const layout = () => demo.locator('.wf-shell').evaluate(el => ({
    height: el.offsetHeight,
    columns: [...el.querySelectorAll('.kb-station, .kb-col')].map(col =>
      [col.offsetLeft, col.offsetTop, col.offsetWidth, col.offsetHeight]),
  }))
  async function checkReplayLayout() {
    await track.fill('0')
    const start = await layout()
    assert.ok(start.columns.length > 0)
    const end = Number(await track.getAttribute('max'))
    assert.ok(end > 0)
    for (let n = 1; n <= end; n++) {
      await track.fill(String(n))
      await expect(demo.locator('.kb-clock small')).toHaveText(`${n}/${end}`)
      assert.deepEqual(await layout(), start, `Board shifted at replay event ${n}`)
    }
  }
  const task = '[data-open-item="PTY-14"]'
  await expect(demo.locator(`[data-station="stage:design"] ${task}`)).toContainText('plan-codex')
  await expect(demo.getByText('示例数据', { exact: true })).toBeVisible()
  assert.ok(await demo.locator('.kb-playback').evaluate(el => {
    const controls = el.querySelector('.kb-rp-deck').getBoundingClientRect()
    const flow = el.querySelector('.kb-pipeline').getBoundingClientRect()
    return controls.bottom <= flow.top && el.getBoundingClientRect().bottom - flow.bottom < 20
  }), 'The replay controls belong above the pipeline, with no reserved empty space below it')
  await demo.locator('.kb-replay-play').click()
  const paused = await track.inputValue()
  await page.getByRole('button', { name: '使用深色外观' }).click()
  await expect(demo.locator('html')).toHaveAttribute('data-appearance', 'dark')
  await expect(demo.locator('.kb-replay-play')).toHaveText('播放')
  await expect(track).toHaveValue(paused)
  await checkReplayLayout()
  await demo.getByRole('button', { name: '返回实时看板' }).click()
  await page.mouse.move(0, 0)
  await expect(demo.locator(`[data-column="backlog"] ${task}`)).toBeVisible()
  const live = await layout()
  await expect(demo.locator(`[data-column="doing"] ${task}`)).toContainText('plan-codex')
  assert.deepEqual(await layout(), live, 'Live task handoff shifted the board')

  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto(base + '/en/')
  // The initial scroll starts the lazy iframe. Navigation can reset it while the demo loads.
  await expect(async () => {
    await page.locator('#workflow-demo iframe').scrollIntoViewIfNeeded()
    await expect(demo.locator('.kb-replay-play.is-playing')).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 15000 })
  await demo.locator('.kb-replay-play.is-playing').click()
  await checkReplayLayout()
  await page.setViewportSize({ width: 1440, height: 900 })

  // Leave only the top of CRT visible, with keyboard focus outside its iframe.
  await page.goto(base + '/en/')
  await expect(page.locator('#workflow-demo h2')).toHaveText('Agent Swarm')
  const section = page.locator('#crt-demo')
  await page.locator('#workflow-demo iframe').scrollIntoViewIfNeeded()
  await expect(page.frameLocator('#workflow-demo iframe').locator('.kb-pipeline')).toBeVisible()
  await section.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight + 240))
  const expand = section.locator('[data-crt-control="expand"]')
  await expand.focus()
  const y = await page.evaluate(() => scrollY)
  const state = () => section.locator('iframe').evaluate(el => el.contentWindow.__crtDemo?.getState())
  await expect.poll(state, { timeout: 35000 }).toMatchObject({ doneCount: 1, interactive: false })
  assert.equal(await page.evaluate(() => scrollY), y)
  await expect(expand).toBeFocused()
  await expand.click()
  await expect(section.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(expand).toBeFocused()
  await page.frameLocator('#crt-demo iframe').locator('#main-agent-block').click()
  await expect.poll(state).toMatchObject({ interactive: true, view: 'main-agent' })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
