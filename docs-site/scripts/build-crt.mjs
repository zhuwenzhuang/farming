// Assembles the REAL Farming CRT frontend (frontend/skins/crt/ + frontend/*.js + @xterm/*)
// into docs-site/public/interactive-crt/ with an in-browser mock protocol driver.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const docsRoot = path.resolve(import.meta.dirname, '..')
const repoRoot = path.resolve(docsRoot, '..')
const crtSource = path.join(repoRoot, 'frontend/skins/crt')
const sharedSource = path.join(repoRoot, 'frontend')
const xtermRoot = path.join(docsRoot, 'node_modules/@xterm')
const outDir = path.join(docsRoot, 'public/interactive-crt')
const demoScripts = ['crt-demo-scenarios.js', 'crt-demo-terminal.js', 'demo-driver.js']

const sharedFiles = [
  'runtime-paths.js',
  'reading-anchor.js',
  'terminal-replay.js',
  'terminal-attachment-coordinator.js',
  'terminal-bridge.js',
  'skin-bridge.js',
  'session-bridge.js',
  'session-modal-bridge.js',
  'agent-state-bridge.js',
]

const crtScripts = [
  'app.js',
  'billing-controller.js',
  'effects.js',
]

const crtStyles = [
  'billing.css',
  'effects.css',
  'history.css',
  'markdown.css',
  'monochrome-green.css',
  'search.css',
]

await mkdir(path.join(outDir, 'shared'), { recursive: true })
await mkdir(path.join(outDir, 'styles'), { recursive: true })
await mkdir(path.join(outDir, 'vendor/xterm'), { recursive: true })
await mkdir(path.join(outDir, 'assets/effects'), { recursive: true })
await mkdir(path.join(outDir, 'assets/branding'), { recursive: true })

// 1. Copy real CRT scripts and shared bridges
await Promise.all([
  ...sharedFiles.map(file => copyFile(path.join(sharedSource, file), path.join(outDir, 'shared', file))),
  ...crtScripts.map(file => copyFile(path.join(crtSource, file), path.join(outDir, file))),
  copyFile(path.join(crtSource, 'assets/effects/phosphor-noise.svg'), path.join(outDir, 'assets/effects/phosphor-noise.svg')),
  copyFile(path.join(crtSource, 'assets/branding/farming-crt-icon.svg'), path.join(outDir, 'assets/branding/farming-crt-icon.svg')),
  copyFile(path.join(xtermRoot, 'xterm/lib/xterm.js'), path.join(outDir, 'vendor/xterm/xterm.js')),
  copyFile(path.join(xtermRoot, 'xterm/css/xterm.css'), path.join(outDir, 'vendor/xterm/xterm.css')),
  copyFile(path.join(xtermRoot, 'addon-fit/lib/addon-fit.js'), path.join(outDir, 'vendor/xterm/addon-fit.js')),
  copyFile(path.join(xtermRoot, 'addon-webgl/lib/addon-webgl.js'), path.join(outDir, 'vendor/xterm/addon-webgl.js')),
  copyFile(path.join(docsRoot, 'scripts/crt-markdown-lite.js'), path.join(outDir, 'crt-markdown-renderer.js')),
  ...demoScripts.map(file => copyFile(
    path.join(docsRoot, 'scripts', file === 'demo-driver.js' ? 'crt-demo-driver.js' : file),
    path.join(outDir, file),
  )),
  writeFile(path.join(outDir, 'crt-markdown-renderer.css'), '/* Real CRT markdown styles live in styles/markdown.css */\n'),
])

// 2. Copy real CRT stylesheets (swap 2.1MB full OTF for 5.4KB subsetted woff2)
for (const file of crtStyles) {
  let css = await readFile(path.join(crtSource, 'styles', file), 'utf8')
  if (file === 'monochrome-green.css') {
    css = css.replace(
      'src: url("../assets/fonts/departure-mono/DepartureMonoNerdFontMono-Regular.otf") format("opentype");',
      'src: url("../departure-mono-crt.woff2") format("woff2");',
    )
    css = css.replace('font-display: swap;', 'font-display: block;')
  }
  await writeFile(path.join(outDir, 'styles', file), css)
}

// 3. Transform real frontend/skins/crt/index.html only to re-root local vendor/xterm and inject demo-driver.js
let html = await readFile(path.join(crtSource, 'index.html'), 'utf8')
html = html.replace(/\s*<link rel="manifest" href="\.\.\/farming-2\/site\.webmanifest">\r?\n/, '\n')
html = html.replaceAll('../vendor/xterm/', './vendor/xterm/')
const anchor = '<script src="shared/runtime-paths.js"></script>'
if (!html.includes(anchor)) throw new Error('Missing CRT script entry point')
html = html.replace(anchor, [...demoScripts.map(file => `<script src="${file}"></script>`), anchor].join('\n    '))
await writeFile(path.join(outDir, 'index.html'), html)

console.log('Assembled real Farming CRT showcase in docs-site/public/interactive-crt/')
