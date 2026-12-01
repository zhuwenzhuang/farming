import fs from 'node:fs/promises'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, openFarming, test } from '../fixtures'

const LIVE_MODEL = 'gemini-4-hydrogen'
const LIVE_REASONING = 'low'

async function pinLiveModel(page: Page, agentId: string) {
  const sessionUrl = `/farming/api/agents/${agentId}/acp-session`
  type Option = { id: string; currentValue?: string; options?: Array<{ value: string }> }
  const readOptions = async (): Promise<Option[]> => {
    const response = await page.request.get(`${sessionUrl}?includeEntries=0`)
    if (!response.ok()) return []
    const { session } = await response.json() as { session?: { configOptions?: Option[] } }
    return session?.configOptions ?? []
  }
  await expect.poll(async () => (await readOptions()).some(option => option.id === 'model'),
    { message: 'Antigravity must advertise its live model catalog' }).toBe(true)
  for (const [configId, value] of [['model', LIVE_MODEL], ['thought_level', LIVE_REASONING]]) {
    const option = (await readOptions()).find(candidate => candidate.id === configId)
    expect(option?.options?.map(choice => choice.value), `Antigravity must advertise ${configId}=${value}`).toContain(value)
    if (option?.currentValue !== value) {
      const response = await page.request.patch(sessionUrl, { data: { configOptions: [{ configId, value }] } })
      expect(response.ok(), await response.text()).toBeTruthy()
    }
  }
  await expect.poll(async () => {
    const options = await readOptions()
    return ['model', 'thought_level'].map(id => options.find(option => option.id === id)?.currentValue)
  }, { message: 'Antigravity must confirm the fixed model and reasoning before prompting' }).toEqual([LIVE_MODEL, LIVE_REASONING])
}

async function captureTaskList(page: Page, details: Locator, path: string) {
  await details.scrollIntoViewIfNeeded()
  const box = await details.boundingBox()
  const viewport = page.viewportSize()
  if (!box || !viewport) throw new Error('Background command list is outside the viewport')
  const x = Math.max(0, Math.floor(box.x) - 16)
  const y = Math.max(0, Math.floor(box.y) - 12)
  const width = Math.min(viewport.width, Math.ceil(box.x + box.width) + 16) - x
  const height = Math.min(viewport.height, Math.ceil(box.y + box.height) + 12) - y
  await page.screenshot({ path, animations: 'disabled', clip: { x, y, width, height } })
}

// FARMING_E2E_REAL_AGY=1 FARMING_E2E_AGY_AUTH_SOURCE=/path/to/signed-in-antigravity-home \
// npm run test:e2e:playwright -- --project=chromium
test.skip(process.env.FARMING_E2E_REAL_AGY !== '1', 'Requires an isolated real agy login')

test('real agy stops only the selected command from the waiting details', async ({ page, workspaceRoot }, info) => {
  test.setTimeout(150_000)
  const target = 'farming-stop-target'
  const sibling = 'farming-stop-sibling'
  const heartbeat = (name: string) => path.join(workspaceRoot, name + '.heartbeat')
  const readHeartbeat = (name: string) => fs.readFile(heartbeat(name), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  const harness = path.join(workspaceRoot, 'watch.sh')
  const releaseFile = path.join(workspaceRoot, 'release')
  await fs.writeFile(harness, [
    'set -eu',
    'cd "$(dirname "$0")"',
    'for i in $(seq 1 180); do',
    '  [ ! -e release ] || exit 0',
    '  printf "%s" "$i" > "$1.heartbeat.next"',
    '  mv "$1.heartbeat.next" "$1.heartbeat"',
    '  sleep 1',
    'done',
  ].join('\n'))

  const settings = await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
  expect(settings.ok()).toBeTruthy()
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'agy', workspace: workspaceRoot, agentRuntimeMode: 'chat', dangerouslySkipPermissions: true },
  })
  expect(response.ok(), await response.text()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  try {
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"] .code-agent-name`).click()
    await pinLiveModel(page, agentId)
    await page.getByTestId('code-acp-composer-input').fill([
      '把这两条命令分别启动，我来观察它们的输出。',
      `sh ./watch.sh ${target}`,
      `sh ./watch.sh ${sibling}`,
      '各用一次 run_command，WaitMsBeforeAsync 设为 1，省略 IsDaemon。两条都启动后就回复，不用等待或停止。',
    ].join('\n'))
    await page.getByTestId('code-acp-composer-send').click()
    await expect.poll(() => readHeartbeat(target), { timeout: 55_000 }).toMatch(/\d/u)
    await expect.poll(() => readHeartbeat(sibling), { timeout: 15_000 }).toMatch(/\d/u)

    const details = page.getByTestId('code-background-task-details')
      .filter({ has: page.locator('code').filter({ hasText: sibling }) })
    const waiting = details.getByTestId('code-agent-transcript-live-activity')
    await expect(waiting).toBeVisible()
    await waiting.click()
    await page.mouse.move(0, 0)
    const targetRow = details.getByRole('listitem').filter({ hasText: target })
    const siblingRow = details.getByRole('listitem').filter({ hasText: sibling })
    const targetReference = targetRow.getByText(/^task-\d+$/u)
    const siblingReference = siblingRow.getByText(/^task-\d+$/u)
    await expect(targetReference).toBeVisible()
    await expect(siblingReference).toBeVisible()
    const selectedReference = await targetReference.innerText()
    const otherReference = await siblingReference.innerText()
    expect(selectedReference).not.toBe(otherReference)
    const stopTarget = targetRow.getByRole('button', { name: /^请 Agent 终止 /u })
    const stopSibling = siblingRow.getByRole('button', { name: /^请 Agent 终止 /u })
    await expect(stopTarget).toHaveAccessibleName(new RegExp(`\\(${selectedReference}\\)$`, 'u'))
    await expect(stopSibling).toHaveAccessibleName(new RegExp(`\\(${otherReference}\\)$`, 'u'))
    for (const button of [stopTarget, stopSibling]) {
      await expect(button.locator('svg circle[stroke="currentColor"]')).toBeVisible()
      await expect(button.locator('svg rect[fill="currentColor"]')).toBeVisible()
      await expect(button).toHaveText('')
    }
    await expect(stopTarget).toBeEnabled()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(name => {
        document.body.dataset.appearance = name
        document.documentElement.dataset.appearance = name
      }, appearance)
      await page.evaluate(() => document.fonts.ready)
      await expect(waiting.getByTestId('code-agent-transcript-live-activity-icon').locator('svg')).toHaveCSS('opacity', '1')
      const rowColor = await targetRow.evaluate(row => getComputedStyle(row).color)
      await expect(stopTarget).toHaveCSS('color', rowColor)
      await expect(targetRow).toHaveCSS('border-top-width', '0px')
      await expect(targetRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await captureTaskList(page, details, info.outputPath(`agy-waiting-details-${appearance}.png`))
      if (appearance === 'paper') await page.screenshot({ path: info.outputPath('agy-chat-paper.png'), animations: 'disabled' })
    }
    const [stopped] = await Promise.all([
      page.waitForResponse(response => response.request().method() === 'POST'
        && new URL(response.url()).pathname.startsWith(`/farming/api/agents/${agentId}/acp-background-tasks/`),
      { timeout: 55_000 }),
      stopTarget.click(),
    ])
    expect(stopped.ok(), await stopped.text()).toBeTruthy()
    await expect(targetRow).toHaveCount(0)
    await expect(siblingRow).toBeVisible()
    const stoppedHeartbeat = await readHeartbeat(target)
    const siblingHeartbeat = Number(await readHeartbeat(sibling))
    await expect.poll(async () => Number(await readHeartbeat(sibling))).toBeGreaterThanOrEqual(siblingHeartbeat + 2)
    expect(await readHeartbeat(target)).toBe(stoppedHeartbeat)
    await expect(waiting).toContainText('等待 1 个后台命令')
    await captureTaskList(page, details, info.outputPath('agy-after-stop-paper.png'))
  } finally {
    await fs.writeFile(releaseFile, '')
    await page.request.delete(`/farming/api/control/agents/${agentId}`)
  }
})
