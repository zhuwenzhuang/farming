// Run after the docs-site build. Captures the REAL Farming CRT showcase
// into compact animated WebP (merging static holds) + 2x PNG cover.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const sourceDir = fileURLToPath(new URL('../docs-site/.vitepress/dist/interactive-crt/', import.meta.url))
const assets = fileURLToPath(new URL('../docs/products/crt/assets/', import.meta.url))
const scratch = await mkdtemp(join(tmpdir(), 'farming-docs-crt-'))
const viewport = { width: 1200, height: 720 }
const sampleMs = 140

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
}

async function capture(browser, lang) {
  const dir = join(scratch, lang)
  await mkdir(dir)
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, locale: lang })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    const basePrefix = '/farming/interactive-crt/'
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'http://localhost' || !url.pathname.startsWith(basePrefix)) {
        return route.abort()
      }
      const rel = url.pathname.slice(basePrefix.length) || 'index.html'
      const fullPath = resolve(sourceDir, rel)
      if (!fullPath.startsWith(resolve(sourceDir) + sep)) return route.abort()
      return route.fulfill({
        path: fullPath,
        contentType: MIME[extname(fullPath)] || 'application/octet-stream',
      })
    })

    const time = new Date(2026, 11, 13, 9, 41)
    await page.clock.install({ time })
    await page.clock.pauseAt(new Date(time.getTime() + 500))
    await page.goto(`http://localhost${basePrefix}index.html?autoplay=0&lang=${lang}`)
    await page.evaluate(() => document.fonts.ready)
    // Allow mock WebSocket initial handshake + real app.js bootstrap
    await page.clock.runFor(250)
    await page.evaluate(() => window.__crtDemo.start())
    await page.clock.runFor(150)

    const entries = []
    const views = new Set()
    const modes = new Set()
    const stem = '01-crt-walkthrough' + (lang === 'zh' ? '-zh' : '')
    let coverSaved = false
    let coverFramePath = ''
    let prevBytes = null

    let maxWorkerTtyCols = 0
    for (let i = 0; i < 220; i++) {
      const state = await page.evaluate(() => window.__crtDemo.getState())
      views.add(state.view)
      if (state.view === 'worker') {
        modes.add(state.workerMode)
        if (state.workerMode === 'tty') {
          const wideCols = await page.evaluate(() => {
            const rows = Array.from(document.querySelectorAll('#terminal-output .xterm-rows > div'))
            return rows.reduce((best, el) => Math.max(best, (el.textContent || '').trimEnd().length), 0)
          })
          maxWorkerTtyCols = Math.max(maxWorkerTtyCols, wideCols)
        }
      }

      const framePath = join(dir, String(i).padStart(3, '0') + '.png')
      await page.screenshot({ path: framePath, scale: 'css' })
      const bytes = await readFile(framePath)

      // Save 2x lossless cover during peak 6-agent live scrolling storm (~10.5s)
      if (!coverSaved && state.view === 'dashboard' && state.spawned === 6 && i >= 74) {
        await page.screenshot({ path: join(scratch, stem + '.png') })
        coverFramePath = framePath
        coverSaved = true
      }

      if (prevBytes && Buffer.compare(prevBytes, bytes) === 0 && entries.length > 0) {
        entries[entries.length - 1].durationMs += sampleMs
      } else {
        entries.push({ path: framePath, durationMs: sampleMs })
        prevBytes = bytes
      }

      if (state.doneCount >= 1) {
        entries[entries.length - 1].durationMs += 1400
        break
      }
      await page.clock.runFor(sampleMs)
    }

    assert.deepEqual([...views], ['dashboard', 'main-agent', 'worker'])
    assert.deepEqual([...modes].sort(), ['chat', 'tty'])
    assert.ok(maxWorkerTtyCols >= 90, `worker TTY must use wide terminal layout (got ${maxWorkerTtyCols} cols)`)
    assert.ok(coverSaved && coverFramePath, 'cover PNG must be captured')
    assert.deepEqual(errors, [])

    const args = ['-loop', '0', '-lossy', '-q', '83', '-m', '4']
    args.push('-d', '600', coverFramePath)
    for (const entry of entries) {
      args.push('-d', String(entry.durationMs), entry.path)
    }
    args.push('-o', join(scratch, stem + '.webp'))
    execFileSync('img2webp', args)
    const totalMs = 600 + entries.reduce((sum, e) => sum + e.durationMs, 0)
    console.log(`${stem}: ${entries.length} unique frames, ${(totalMs / 1000).toFixed(1)}s loop`)
    return stem
  } finally {
    await page.close()
  }
}

let browser
try {
  await access(join(sourceDir, 'index.html'))
  await access(join(sourceDir, 'app.js'))
  await access(join(sourceDir, 'departure-mono-crt.woff2'))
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
