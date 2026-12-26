import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

async function createControlAgent(page: import('@playwright/test').Page, workspace: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'bash', workspace },
  })
  expect(response.ok()).toBeTruthy()
  const data = await response.json() as { agentId?: string }
  expect(data.agentId).toBeTruthy()
  return data.agentId as string
}

test('keeps Agent messages unread while browsing associated files', async ({ page, workspaceRoot }) => {
  const projectDir = path.join(workspaceRoot, 'agent-read-state')
  fs.mkdirSync(projectDir, { recursive: true })
  fs.writeFileSync(path.join(projectDir, 'one.txt'), 'one\n')
  fs.writeFileSync(path.join(projectDir, 'two.txt'), 'two\n')

  await openFarming(page)
  const agentId = await createControlAgent(page, projectDir)
  const agentRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await expect(agentRow).toBeVisible()

  const project = page.getByTestId('code-project-group').filter({ has: agentRow })
  const files = project.getByTestId('code-files-section')
  const filesTitle = files.locator('.code-files-title').first()
  if (await filesTitle.getAttribute('aria-expanded') !== 'true') {
    await filesTitle.click()
  }
  await files.locator('[data-testid="code-file-row"][data-file-path="one.txt"]').click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { selected: true })).toContainText('one.txt')

  const unreadResponse = await page.request.patch(`/farming/api/agents/${agentId}`, {
    data: { unread: true },
  })
  expect(unreadResponse.ok()).toBeTruthy()
  await expect(agentRow).toHaveClass(/unread/)

  await files.locator('[data-testid="code-file-row"][data-file-path="two.txt"]').click()
  await expect(page.getByTestId('code-file-editor').getByRole('tab', { selected: true })).toContainText('two.txt')
  await expect(agentRow).toHaveClass(/unread/)
})

test('a parent reviews a delegated Chat without showing working unread dots', async ({ page, workspaceRoot }, info) => {
  const workspace = path.join(workspaceRoot, 'delegated-results')
  fs.mkdirSync(workspace)
  const parentAgentId = await createControlAgent(page, workspace)
  await openFarming(page)
  const row = (id: string) => page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`)
  await row(parentAgentId).click()
  const created = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', agentRuntimeMode: 'chat', workspace, parentAgentId, task: 'Review sample', initialInput: '' },
  })
  expect(created.ok(), await created.text()).toBeTruthy()
  const { agentId } = await created.json()
  const base = `/farming/api/control/agents/${agentId}`
  const child = row(agentId)
  const state = async () => (await (await page.request.get('/farming/api/control/agents')).json())
    .agents.find((agent: { id: string }) => agent.id === agentId)
  const act = (action: string, through?: number) =>
    page.request.post(base + '/' + action, { data: { parentAgentId, through } })
  const prompt = page.request.post(base + '/messages', {
    data: { message: 'progress arrival motion', requestId: 'review-progress' },
  })
  const gate = path.join(workspace, '.progress-arrival-stage')
  try {
    await expect.poll(async () => (await state())?.runtimeObservation.phase).toBe('working')
    expect((await page.request.patch('/farming/api/agents/' + agentId, { data: { unread: true } })).ok()).toBeTruthy()
    expect((await state()).unread).toBe(true)
    await expect(child).toBeVisible()
    await expect(child.locator('.code-agent-unread')).toHaveCount(0)
    await page.mouse.move(500, 8)
    await expect(child.locator('.code-agent-dot')).toBeVisible()
    expect((await act('archive', (await state()).attentionSeq)).status()).toBe(409)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await child.screenshot({ path: info.outputPath('delegated-' + appearance + '.png'), animations: 'disabled' })
    }
  } finally {
    fs.writeFileSync(gate, '9')
  }
  expect((await prompt).ok()).toBeTruthy()
  await expect.poll(async () => (await state())?.chatTurn?.status).toBe('completed')
  await expect(child.locator('.code-agent-unread')).toBeVisible()
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const cli = async (...args: string[]) => (await promisify(execFile)(process.execPath, ['bin/farming', ...args], {
    env: {
      ...process.env, FARMING_CONTROL_URL: new URL('/farming', page.url()).href,
      FARMING_AGENT_ID: parentAgentId, FARMING_DISABLE_AUTH: '1', FARMING_CONFIG_DIR: info.outputPath('cli-config'),
    },
  })).stdout
  const children = JSON.parse(await cli('list', '--parent', parentAgentId, '--json'))
  expect(children.agents.map((agent: { id: string }) => agent.id)).toEqual([agentId])
  const { output, attentionSeq } = JSON.parse(await cli('output', agentId, '--json'))
  expect(output).toContain('Arrival stage 9')
  expect((await act('archive', attentionSeq)).status()).toBe(409)
  expect((await act('mark-read', attentionSeq - 1)).status()).toBe(409)
  await cli('mark-read', agentId, '--through', String(attentionSeq))
  await expect(child.locator('.code-agent-unread')).toHaveCount(0)
  await cli('archive', agentId, '--through', String(attentionSeq))
  await expect(child).toBeHidden()
  await expect(row(parentAgentId)).toBeVisible()
})
