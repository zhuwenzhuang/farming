import assert from 'node:assert/strict'
import test from 'node:test'
import {
  desktopVisualizationPath,
  normalizeAppBasePath,
  resolveAppBasePath,
  resolveAppPath,
} from '../src/lib/base-path'

test('desktop visualization registration and deletion use the gateway root', () => {
  assert.equal(desktopVisualizationPath(), '/__desktop_visualization')
  assert.equal(desktopVisualizationPath('clip 1/2'), '/__desktop_visualization/clip%201%2F2')
})

test('runtime base path overrides a mismatched build-time base path', () => {
  const basePath = resolveAppBasePath('/farming', '/')

  assert.equal(basePath, '/farming')
  assert.equal(resolveAppPath(basePath, '/api/attachments/image'), '/farming/api/attachments/image')
  assert.equal(resolveAppPath(basePath, 'ws'), '/farming/ws')
})

test('an explicit runtime root overrides a non-root build-time base path', () => {
  assert.equal(resolveAppBasePath('', '/farming/'), '')
  assert.equal(resolveAppPath(resolveAppBasePath('', '/farming/'), '/api/settings'), '/api/settings')
})

test('build-time base path remains the bounded fallback when runtime config is absent', () => {
  assert.equal(resolveAppBasePath(undefined, '/preview/'), '/preview')
  assert.equal(resolveAppBasePath(undefined, '/'), '')
  assert.equal(normalizeAppBasePath('/nested/'), '/nested')
  assert.equal(resolveAppPath('', '/api/settings'), '/api/settings')
})
