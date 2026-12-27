import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'path'
import { preserveFrontendAssets } from './scripts/preserve-frontend-assets'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const basePath = process.env.FARMING_BASE_PATH || env.FARMING_BASE_PATH || '/'
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`
  const outDir = (process.env.FARMING_VITE_OUT_DIR || env.FARMING_VITE_OUT_DIR || 'dist').trim() || 'dist'
  const packageJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version?: string }

  return {
    base: normalizedBase,
    experimental: {
      renderBuiltUrl(filename, { hostType }) {
        if (hostType !== 'js') return undefined
        const assetPath = `/${filename.replace(/^\/+/, '')}`
        return {
          runtime: `(globalThis.__FARMING_BASE_PATH__||"")+${JSON.stringify(assetPath)}`,
        }
      },
    },
    plugins: [react(), {
      name: 'preserve-frontend-assets',
      apply: 'build',
      async buildStart() {
        if (outDir === 'dist') await preserveFrontendAssets(__dirname)
      },
    }],
    define: {
      __FARMING_PACKAGE_VERSION__: JSON.stringify(packageJson.version || ''),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': 'http://127.0.0.1:3000',
        '/farming/api': 'http://127.0.0.1:3000',
        '/ws': {
          target: 'ws://127.0.0.1:3000',
          ws: true,
        },
        '/farming/ws': {
          target: 'ws://127.0.0.1:3000',
          ws: true,
        },
        '/vendor': 'http://127.0.0.1:3000',
        '/farming/vendor': 'http://127.0.0.1:3000',
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      chunkSizeWarningLimit: 7500,
    },
  }
})
