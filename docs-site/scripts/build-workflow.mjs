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
  <title>Farming · Serious Software Engineering (Kanban + Harness + Review with Notes)</title>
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
    .wf-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      background: var(--code-bg-canvas, #f9f8f4);
      color: var(--code-text, #24292f);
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
    .wf-tab-step {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      opacity: 0.65;
    }
    .wf-topbar-right {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .wf-cta {
      display: inline-flex;
      align-items: center;
      height: 28px;
      padding: 0 11px;
      border-radius: 7px;
      border: 1px solid var(--code-border, rgba(31, 35, 40, 0.16));
      background: var(--code-accent-soft, rgba(9, 105, 218, 0.08));
      color: var(--code-accent, #0969da);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 120ms ease;
    }
    [data-appearance="paper"] .wf-cta {
      border-color: rgba(82, 75, 60, 0.22);
      background: var(--code-bg-inset, #efede7);
      color: #2c4f82;
    }
    .wf-cta:hover {
      background: var(--code-bg-hover-strong, rgba(31, 35, 40, 0.1));
    }
    .wf-storyline {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 6px 14px;
      border-bottom: 1px solid var(--code-border-subtle, rgba(31, 35, 40, 0.08));
      background: var(--code-bg-inset, #f0f2ef);
      color: var(--code-text-muted, #57606a);
      font-size: 12px;
      line-height: 1.45;
    }
    [data-appearance="paper"] .wf-storyline {
      border-bottom-color: rgba(82, 75, 60, 0.12);
    }
    .wf-storyline-text {
      min-width: 0;
      flex: 1 1 auto;
    }
    .wf-storyline-mobile-hint {
      display: none;
      font-size: 11px;
      opacity: 0.8;
    }
    .wf-storyline-next {
      flex: 0 0 auto;
      height: 24px;
      padding: 0 9px;
      border-radius: 6px;
      border: 1px solid var(--code-border, rgba(31, 35, 40, 0.16));
      background: var(--code-bg-raised, #ffffff);
      color: var(--code-text, #24292f);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    [data-appearance="paper"] .wf-storyline-next {
      border-color: rgba(82, 75, 60, 0.2);
    }
    .wf-storyline-next:hover {
      background: var(--code-bg-hover, rgba(31, 35, 40, 0.06));
    }
    /* Preserve readable interactive button surfaces in Paper borderless mode inside the demo */
    [data-appearance="paper"] .kanban-detail button:not(.kb-doc-tab):not(.kb-link-btn),
    [data-appearance="paper"] .kanban-surface input[type="search"],
    [data-appearance="paper"] .kanban-surface select {
      box-shadow: inset 0 0 0 1px rgba(82, 75, 60, 0.16);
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
    .wf-harness-host {
      padding: 14px 18px 24px;
    }
    .wf-review-host {
      background: var(--code-bg-canvas, #f9f8f4);
    }
    @media (max-width: 720px) {
      .wf-topbar-right { display: none; }
      .wf-tab { padding: 0 8px; font-size: 11.5px; }
      .wf-storyline { padding: 6px 10px; gap: 6px; flex-wrap: wrap; }
      .wf-storyline-text { display: none; }
      .wf-storyline-mobile-hint { display: inline; }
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
