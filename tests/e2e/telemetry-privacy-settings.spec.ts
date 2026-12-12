import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'
import {
  TELEMETRY_DOCS_URL_EN,
  TELEMETRY_DOCS_URL_ZH,
  type TelemetryStatusSnapshot,
} from '../../shared/telemetry'

const SCREENSHOT_DIR = process.env.FARMING_TELEMETRY_SCREENSHOT_DIR

test('Settings Privacy section shows a compact privacy toggle across Light, Dark, and Paper', async ({ page }) => {
  let currentStatus: TelemetryStatusSnapshot = {
    enabled: true,
    preference: true,
    reason: 'default_enabled',
    overriddenByEnv: false,
    hasBuildKey: true,
    endpointRegion: 'eu',
    docsUrl: TELEMETRY_DOCS_URL_EN,
  }
  const savedTelemetryValues: boolean[] = []

  await page.route('**/api/telemetry/status', async route => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ telemetry: currentStatus }),
    })
  })

  await page.route('**/api/settings', async route => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON() as Record<string, unknown>
      if (typeof payload.telemetryEnabled === 'boolean') {
        savedTelemetryValues.push(payload.telemetryEnabled)
        currentStatus = {
          ...currentStatus,
          enabled: payload.telemetryEnabled,
          preference: payload.telemetryEnabled,
          reason: payload.telemetryEnabled ? 'user_opt_in' : 'user_opt_out',
        }
      }
      if (payload.language === 'zh' || payload.language === 'en') {
        currentStatus = {
          ...currentStatus,
          docsUrl: payload.language === 'zh' ? TELEMETRY_DOCS_URL_ZH : TELEMETRY_DOCS_URL_EN,
        }
      }
    }
    await route.continue()
  })

  await openFarming(page)

  // Open Settings panel
  await page.locator('[data-testid="code-settings-open"], button[aria-label="Settings"], button[aria-label="设置"]').first().click()
  const privacySection = page.getByTestId('code-settings-privacy-section')
  await expect(privacySection).toBeVisible()
  await privacySection.scrollIntoViewIfNeeded()

  const toggle = page.getByTestId('code-settings-telemetry-toggle')
  const statusText = page.getByTestId('code-settings-telemetry-status')

  // Verify concise privacy copy and clean toggle-only state
  await expect(privacySection).toContainText(/privacy|隐私/i)
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(toggle).toBeEnabled()
  await expect(statusText).toHaveCount(0)

  // Capture all three supported appearances (Light, Dark, Paper) when requested
  for (const theme of ['light', 'dark', 'paper'] as const) {
    await page.locator(`button[data-theme-choice="${theme}"]`).click()
    await privacySection.scrollIntoViewIfNeeded()
    await expect(privacySection).toBeVisible()
    if (SCREENSHOT_DIR) {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
      await privacySection.screenshot({
        path: path.join(SCREENSHOT_DIR, `settings-privacy-${theme}.png`),
      })
    }
  }

  // Toggle telemetry off and confirm authoritative switch state updates
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(statusText).toHaveCount(0)
  expect(savedTelemetryValues).toContain(false)

  // Environment override disables the toggle and displays clear notice
  currentStatus = {
    ...currentStatus,
    enabled: false,
    overriddenByEnv: true,
    reason: 'env_override',
  }
  await page.getByRole('button', { name: /^(Close|关闭)$/ }).first().click()
  await page.locator('[data-testid="code-settings-open"], button[aria-label="Settings"], button[aria-label="设置"]').first().click()
  await expect(privacySection).toBeVisible()
  await expect(toggle).toBeDisabled()
  await expect(statusText).toContainText(/DO_NOT_TRACK|FARMING_TELEMETRY_DISABLED/)
})
