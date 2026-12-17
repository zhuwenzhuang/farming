import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const docsSiteDir = path.resolve(scriptDir, '..')
const repoRoot = path.resolve(docsSiteDir, '..')
const outDir = path.join(docsSiteDir, 'public', 'interactive-workflow')

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })

const markdownShim = path.join(scriptDir, 'demo-shims', 'markdown-surface.tsx')
const adapterShim = path.join(scriptDir, 'demo-shims', 'kanban-adapter.ts')
const zodShim = path.join(scriptDir, 'demo-shims', 'zod-stub.ts')

const docsNodeModules = path.join(docsSiteDir, 'node_modules')

const result = await build({
  entryPoints: [path.join(scriptDir, 'workflow-demo.tsx')],
  bundle: true,
  minify: true,
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  outfile: path.join(outDir, 'app.js'),
  nodePaths: [docsNodeModules],
  plugins: [
    {
      name: 'workflow-demo-shims',
      setup(buildApi) {
        buildApi.onResolve({ filter: /MarkdownSurface$/ }, () => ({ path: markdownShim }))
        buildApi.onResolve({ filter: /^@\/lib\/kanban\/adapter$/ }, () => ({ path: adapterShim }))
        buildApi.onResolve({ filter: /^zod$/ }, () => ({ path: zodShim }))
        buildApi.onResolve({ filter: /^katex(\/|$)/ }, () => ({
          path: 'katex-stub',
          namespace: 'workflow-demo-stub',
        }))
        buildApi.onLoad({ filter: /.*/, namespace: 'workflow-demo-stub' }, () => ({
          contents: 'export default { renderToString: s => String(s ?? "") }; export function renderToString(s) { return String(s ?? ""); }',
          loader: 'js',
        }))
        buildApi.onResolve({ filter: /^(diff|highlight\.js)(\/|$)/ }, args => {
          if (args.pluginData?.fromDocs) return null
          return buildApi.resolve(args.path, { resolveDir: docsSiteDir, kind: args.kind, pluginData: { fromDocs: true } })
        })
      },
    },
  ],
  alias: {
    react: 'preact/compat',
    'react-dom': 'preact/compat',
    'react-dom/client': 'preact/compat',
    'react/jsx-runtime': 'preact/jsx-runtime',
    '@': path.join(repoRoot, 'src'),
  },
  loader: {
    '.webp': 'dataurl',
    '.png': 'dataurl',
    '.svg': 'dataurl',
    '.woff2': 'dataurl',
  },
  metafile: true,
})

const leakedRootDeps = Object.keys(result.metafile.inputs).filter(input => input.startsWith('../node_modules/'))
if (leakedRootDeps.length > 0) {
  throw new Error(`Workflow demo must resolve all npm packages from docs-site/node_modules (leaked: ${leakedRootDeps.slice(0, 5).join(', ')})`)
}

const html = `<!doctype html>
<html lang="zh-CN" data-appearance="paper">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Farming · Kanban, Harness & Review with Notes</title>
  <link rel="icon" href="data:," />
  <link rel="stylesheet" href="./app.css" />
  <style>
    html, body, #app {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: var(--code-bg-canvas, #f9f8f4);
      color: var(--code-text, #24292f);
      font-family: var(--code-ui-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      overflow: hidden;
    }
    html.wf-embed,
    html.wf-embed body,
    html.wf-embed #app {
      height: auto;
      overflow: visible;
      overscroll-behavior: auto;
    }
    .wf-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      background: var(--code-bg-canvas, #f9f8f4);
      color: var(--code-text, #24292f);
    }
    html.wf-embed .wf-shell {
      height: auto;
    }
    .wf-topbar {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--code-border, rgba(31, 35, 40, 0.14));
      background: var(--code-bg-chrome, var(--code-bg-canvas, #f9f8f4));
      flex-wrap: wrap;
    }
    [data-appearance="paper"] .wf-topbar {
      border-bottom-color: rgba(82, 75, 60, 0.12);
    }
    .wf-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .wf-tab {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 11px;
      border-radius: 7px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--code-text-muted, #57606a);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease;
    }
    .wf-tab:hover,
    .wf-tab.is-active {
      background: var(--code-bg-hover, rgba(31, 35, 40, 0.06));
      color: var(--code-text, #24292f);
    }
    .wf-tab.is-active {
      font-weight: 600;
      border-color: var(--code-border, rgba(31, 35, 40, 0.14));
    }
    [data-appearance="paper"] .wf-tab.is-active {
      background: var(--code-bg-inset, #efede7);
      border-color: rgba(82, 75, 60, 0.18);
    }
    .wf-topbar-meta {
      margin-left: auto;
      font-size: 12px;
      color: var(--code-text-subtle, #6e7781);
      white-space: nowrap;
    }
    [data-appearance="paper"] .hw-search-input,
    [data-appearance="paper"] .hw-select {
      box-shadow: inset 0 0 0 1px rgba(82, 75, 60, 0.18);
    }
    .wf-agent-toast {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 14px;
      font-size: 12px;
      background: var(--code-accent-soft, rgba(9, 105, 218, 0.1));
      border-bottom: 1px solid var(--code-border, rgba(31, 35, 40, 0.12));
      color: var(--code-text, #24292f);
    }
    .wf-agent-toast-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .wf-agent-toast-actions button {
      height: 24px;
      padding: 0 8px;
      border-radius: 5px;
      border: 1px solid var(--code-border, rgba(31, 35, 40, 0.18));
      background: var(--code-bg-raised, var(--code-bg-canvas, #fff));
      color: var(--code-text, #24292f);
      font-size: 11.5px;
      cursor: pointer;
    }
    .wf-stage {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .wf-stage > .kanban-surface,
    .wf-harness-host,
    .wf-review-host {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }
    html.wf-embed .wf-stage,
    html.wf-embed .wf-stage > .kanban-surface,
    html.wf-embed .wf-harness-host,
    html.wf-embed .wf-review-host {
      flex: 0 0 auto;
      overflow: visible;
    }
    /* Keep the sample's five-card stack and each station's track even when
       a station empties. The product sets per-frame track weights inline. */
    .wf-shell[data-tab="board"] .kb-playback .kb-pipeline:not(.is-companion) {
      grid-template-columns: none !important;
      grid-auto-flow: column;
      grid-auto-columns: minmax(var(--kb-station-min, 112px), 1fr);
      min-height: 340px;
      align-items: stretch;
    }
    /* Keep transport groups from overlapping on narrow embeds. */
    @container (max-width: 420px) {
      .wf-shell .kb-playback .kb-deck-main {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
      }
      .wf-shell .kb-playback .kb-wave-scrub { flex-basis: min(120px, 50%); }
    }
    /* Reserve the same space for the keyboard hint, event and counter deltas. */
    .wf-shell .kb-deck-sub :is(.kb-deck-hint, .kb-deck-ticker) {
      min-height: 22px;
      width: min(100%, 184px);
    }
    .wf-shell .kb-deck-sub .kb-rc-quiet {
      padding-inline-end: 26px;
    }
    .wf-shell .kb-deck-sub .kb-bump-delta {
      position: absolute;
      inset-inline-end: 7px;
    }
    /* Reserve each live lane's busiest stack so the native 4/2/1-column
       layout can reflow on resize without moving the next row on each poll. */
    .wf-shell[data-tab="board"] .kb-board-scroll:not(.is-replay) > .kb-board {
      align-items: stretch;
      --lane-height: 650px;
      --doing-height: 800px;
    }
    @container kanban-lanes (width < 266px) or (880px < width < 1100px) {
      .wf-shell[data-tab="board"] .kb-board-scroll:not(.is-replay) > .kb-board {
        --lane-height: 700px;
        --doing-height: 920px;
      }
    }
    .wf-shell[data-tab="board"] .kb-board-scroll:not(.is-replay) .kb-col {
      min-height: var(--lane-height);
    }
    .wf-shell[data-tab="board"] .kb-board-scroll:not(.is-replay) .kb-col[data-column="doing"] {
      min-height: var(--doing-height);
    }
    html.wf-embed .review-root,
    html.wf-embed .review-files,
    html.wf-embed .hw-shell,
    html.wf-embed .hw-shell.kanban-surface {
      min-height: 0 !important;
    }
    .wf-harness-host {
      padding: 14px 18px 24px;
    }
    .wf-review-host {
      background: var(--code-bg-canvas, #f9f8f4);
    }
    @media (max-width: 720px) {
      .wf-tab { padding: 0 8px; font-size: 11.5px; }
    }
  </style>
</head>
<body class="code-mode" data-appearance="paper">
  <div id="app"></div>
  <script type="module" src="./app.js"></script>
</body>
</html>
`

await writeFile(path.join(outDir, 'index.html'), html)

const outputs = Object.entries(result.metafile.outputs).map(
  ([file, info]) => `${path.basename(file)} ${(info.bytes / 1024).toFixed(1)}kb`,
)
console.log(`Built real Farming Kanban + Harness + Review-with-Notes showcase (${outputs.join(', ')})`)
