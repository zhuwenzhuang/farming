import { stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('@playwright/test')

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '..')
const assetDir = path.join(repoRoot, 'docs/products/code/assets')

const baseUrl = (() => {
  const idx = process.argv.indexOf('--base-url')
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1].replace(/\/$/, '')
  return 'http://127.0.0.1:4173/farming'
})()

const targets = [
  {
    name: '23-code-kanban-pipeline.png',
    url: `${baseUrl}/interactive-workflow/index.html?lang=en&theme=paper&tab=board&embed=1`,
    readySelector: '.kb-card',
    fullPage: true,
  },
  {
    name: '23-code-kanban-pipeline-zh.png',
    url: `${baseUrl}/interactive-workflow/index.html?lang=zh&theme=paper&tab=board&embed=1`,
    readySelector: '.kb-card',
    fullPage: true,
  },
  {
    name: '24-code-review-with-notes.png',
    url: `${baseUrl}/interactive-workflow/index.html?lang=en&theme=paper&tab=review&embed=1`,
    readySelector: '.review-root',
    fullPage: false,
  },
  {
    name: '24-code-review-with-notes-zh.png',
    url: `${baseUrl}/interactive-workflow/index.html?lang=zh&theme=paper&tab=review&embed=1`,
    readySelector: '.review-root',
    fullPage: false,
  },
]

const browser = await chromium.launch({ channel: 'chromium' })
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 2,
  })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  for (const target of targets) {
    const outPath = path.join(assetDir, target.name)
    await page.goto(target.url, { waitUntil: 'networkidle' })
    await page.waitForSelector(target.readySelector)
    await page.waitForTimeout(300)
    await page.screenshot({ path: outPath, fullPage: Boolean(target.fullPage) })
    const info = await stat(outPath)
    if (info.size < 20_000) {
      throw new Error(`Captured screenshot ${target.name} unexpectedly small (${info.size} bytes)`)
    }
    console.log(`Captured ${target.name} (${(info.size / 1024).toFixed(1)} KB)`)
  }

  await ctx.close()
  if (errors.length > 0) {
    throw new Error(`Console/page errors during capture: ${errors.join('; ')}`)
  }
} finally {
  await browser.close()
}
