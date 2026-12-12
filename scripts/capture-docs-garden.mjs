// Run after the docs-site build. img2webp (libwebp) encodes only the changed
// regions of the two screens and the flight, keeping the README small.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const source = new URL('../docs-site/.vitepress/dist/interactive-demo/', import.meta.url)
const assets = fileURLToPath(new URL('../docs/products/code/assets/', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'farming-docs-garden-'))
const viewport = { width: 1840, height: 896 }
const interval = 64

async function capture(browser, lang) {
  const dir = join(scratch, lang)
  await mkdir(dir)
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, locale: lang })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    // Keep the preview sandbox and its normal relative URLs, without a server.
    const base = 'http://localhost/farming/interactive-demo/'
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const name = url.pathname.split('/').pop()
      if (!url.href.startsWith(base) || !['index.html', 'garden.html', 'garden.js', 'garden.css'].includes(name)) {
        return route.abort()
      }
      return route.fulfill({ path: fileURLToPath(new URL(name, source)) })
    })
    const time = new Date(2026, 0, 1, 9, 41)
    await page.clock.install({ time })
    await page.clock.pauseAt(new Date(time.getTime() + 1000))
    await page.goto(base + 'index.html?theme=paper&chrome=0&autoplay=0&lang=' + lang)
    const desktop = page.frameLocator('#desktop-frame')
    const phone = page.frameLocator('#mobile-frame')
    const garden = desktop.frameLocator('.code-file-html-preview')
    const bee = garden.locator('.code-flower-bee-orbit')
    await page.clock.runFor(256)
    await garden.locator('html[data-appearance="paper"]').waitFor()
    await garden.locator('main').evaluate(async root => {
      await Promise.all([...root.querySelectorAll('img')].map(image => image.decode()))
    })
    await page.evaluate(() => document.getElementById('btn-play').click())
    await page.clock.runFor(768)
    const frames = []
    const flights = new Set()
    const stem = '20-code-desktop-mobile-sync' + (lang === 'zh' ? '-zh' : '')
    // Finish as the bee clears the top right petals after a full lap.
    for (let i = 0; i < 200; i++) {
      await page.clock.runFor(interval)
      const { flight, x, y } = await bee.evaluate(node => {
        const pose = new DOMMatrixReadOnly(getComputedStyle(node).transform)
        return { flight: node.dataset.flight, x: pose.m41, y: pose.m42 }
      })
      flights.add(flight)
      const frame = join(dir, i + '.png')
      await page.screenshot({ path: frame, scale: 'css' })
      frames.push(frame)
      if (flight === 'orbit' && x > 100 && y < 21) {
        await page.screenshot({ path: join(scratch, stem + '.png') })
        break
      }
    }
    assert.deepEqual([...flights], ['rest', 'collect', 'orbit'])
    assert.ok(frames.length < 200)
    const text = await phone.locator('.code-agent-transcript-turn').innerText()
    assert.equal(text, await desktop.locator('.code-agent-transcript-turn').innerText())
    assert.match(text, lang === 'zh' ? /采蜜/ : /daisy/)
    assert.match(text, /Steer/)
    assert.deepEqual(errors, [])
    // Readers that don't animate WebP still see both sides of the conversation.
    const cover = frames.at(-1)
    execFileSync('img2webp', ['-loop', '0', '-lossy', '-q', '85', '-m', '4',
      '-d', '900', cover, '-d', String(interval), ...frames.slice(0, -1),
      '-o', join(scratch, stem + '.webp')])
    console.log(stem, frames.length, 'frames')
    return stem
  } finally {
    await page.close()
  }
}

let browser
try {
  await access(new URL('garden.js', source))
  browser = await chromium.launch({ channel: 'chromium' })
  const images = []
  for (const lang of ['en', 'zh']) images.push(await capture(browser, lang))
  for (const stem of images) {
    for (const ext of ['.png', '.webp']) {
      await copyFile(join(scratch, stem + ext), join(assets, stem + ext))
    }
  }
} finally {
  await browser?.close()
  await rm(scratch, { recursive: true, force: true })
}
