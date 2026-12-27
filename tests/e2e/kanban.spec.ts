import { expect, openFarming, test } from './fixtures'
import type { Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { kanbanDetail, type KanbanDetail } from '../../shared/kanban'

async function nativeCard(page: Page, id: string) {
  const response = await page.request.get('/farming/api/kanban/items/' + id)
  expect(response.ok()).toBe(true)
  return kanbanDetail.parse(await response.json())
}

async function nativeAction(page: Page, id: string, action: Record<string, unknown>) {
  const observed = await nativeCard(page, id)
  const response = await page.request.post('/farming/api/kanban/items/' + id + '/actions', { data: { expected_version: observed.version, action } })
  expect(response.ok(), await response.text()).toBe(true)
  return kanbanDetail.parse(await response.json())
}

async function createNativeCard(page: Page, item: KanbanDetail) {
  const response = await page.request.put('/farming/api/kanban/items/' + item.id, { data: { expected_version: 0, item } })
  expect(response.ok(), await response.text()).toBe(true)
  return kanbanDetail.parse(await response.json())
}

function boardTrigger(page: Page) {
  return page.locator('.kb-title-group button[aria-haspopup="menu"]')
}

async function openBoardSettings(page: Page) {
  await boardTrigger(page).click()
  await page.getByRole('menuitem', { name: 'Kanban settings' }).click()
}

async function connectSource(page: Page, path: string) {
  await openBoardSettings(page)
  await page.getByLabel('Same-origin Kanban API path').fill(path)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
}

for (const layout of ['desktop', 'compact'] as const) {
  test(`opens Kanban from the ${layout} workspace home`, async ({ page }, info) => {
    const compact = layout === 'compact'
    await page.setViewportSize(compact ? { width: 393, height: 852 } : { width: 1440, height: 900 })
    await openFarming(page)
    const button = page.getByTestId(compact ? 'code-empty-compact-kanban' : 'code-empty-home-kanban')
    await expect(button).toBeVisible()
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await page.getByTestId('code-empty-workspace').screenshot({ path: info.outputPath(`home-${layout}-${theme}.png`), animations: 'disabled' })
    }
    await button.click()
    await expect(page.getByRole('heading', { name: 'Global board', exact: true })).toBeVisible()
  })
}

test('Kanban opens sourced cards, keeps the filter on return and recovers from a failed read', async ({ page }, info) => {
  const stages = [
    { key: 'design', label: 'Design', status: 'done', substeps: [{ key: 'spec', label: 'Specification', status: 'done' }] },
    { key: 'build', label: 'Implementation', status: 'current', progress: 45, turns: 9, budget_turns: 20,
      substeps: [
        { key: 'runtime', label: 'Runtime', status: 'done', join: '∥', owner_label: 'Author' },
        { key: 'client', label: 'Client', status: 'gap', owner_label: 'Reviewer', note: 'Recheck reconnect behavior' },
      ] },
    { key: 'verify', label: 'Verification', status: 'pending' },
    { key: 'load', label: 'Load test', status: 'revisit' },
    { key: 'approval', label: 'Approval', status: 'pending' },
    { key: 'handoff', label: 'Handoff', status: 'pending' },
  ]
  const longId = 'PERFORMANCE-INVESTIGATION-' + 'manifest'.repeat(10)
  const buildName = 'Workspace manifest build coordinator'
  const item = { id: 'PERF-14', title: 'Reduce startup latency', assignee: 'Alex', impact_metric: 'Goal: 200 ms',
    priority: 'high', priority_label: 'High', stage_budget: { stages: stages.map(s => ({ ...s, status: 'done' })) } }
  const items = [
    [{ id: 'PERF-19', title: 'Measure the cost of workspace indexing', priority_label: 'Medium', summary: 'Compare cold and warm checkouts.' }],
    [{ id: longId, title: 'Reuse parsed manifests across builds', stage_label: 'Implementation',
      stage_budget: { stages, current_stage: 'build', active_substage_stage: 'design', total_turns: 14 }, priority: 'high', priority_label: 'High',
      active_agents: [
        { agent_id: 'a1', display_name: buildName, mode: 'working', provider: 'codex', model: 'gpt-6.2-sol', bee_color: 4, focus: 'Checking cache invalidation' },
        { agent_id: 'a2', display_name: 'Review agent', role: 'reviewer', mode: 'resting', bee_color: 2 },
      ] }],
    [item],
    [{ id: 'PERF-11', title: 'Batch writes to the build cache', outcome_label: 'Resolved', impact_metric: 'Elapsed time −18%' },
      { id: 'PERF-10', title: 'Muted archived card', archived: true, muted: true }],
  ]
  const columns = ['Backlog', 'Doing', 'Review', 'Done'].map((label, i) => ({
    key: label.toLowerCase(), label, items: items[i],
  }))
  let fail = false
  let reportRevision = 1
  await page.route('**/service/api/v1/kanban/**', route => {
    const req = route.request()
    expect(req.method()).toBe('GET')
    expect(req.headers().referer).toBeUndefined()
    expect(req.headers().authorization).toBeUndefined()
    const url = new URL(req.url())
    expect(url.search).toBe('')
    if (fail) return route.fulfill({ status: 503 })
    if (url.pathname.endsWith('/board')) return route.fulfill({ json: { columns } })
    expect(url.pathname).toBe('/service/api/v1/kanban/items/PERF-14')
    return route.fulfill({ json: {
      ...item, column: 'review', stage_budget: { ...item.stage_budget, total_turns: 21 }, summary: 'Run the startup benchmark', docs: { test_report: { body_md: `| Run | Time |\n| --- | --- |\n| Q29/1 | -2.16s |\n\nReport revision ${reportRevision}` } },
      link_warnings: [{ code: 'review_pending', severity: 'warning', message: 'Source verification requires another review.' }],
      timeline: [{ uid: 'review-note', category: 'review', kind: 'review', source: 'record', author: 'Reviewer',
        body_md: Array.from({ length: 9 }, (_, i) => `Review note ${i + 1}`).join('\n') }],
      external_links: [{ kind: 'CR', ref: 'main 18', url: 'https://example.org/main/18', check: { status: 'open', status_label: 'Open for review', checked_at: '2026-12-01T10:00:00.000Z', checked_by: 'source-validator', detail: 'Review is pending.' } },
        { kind: 'CR', ref: 'tests 9', url: 'https://example.org/tests/9' }],
    } })
  })
  await openFarming(page)
  const kanbanButton = page.getByTestId('code-nav-kanban')
  const bee = kanbanButton.locator('svg')
  const history = page.getByTestId('code-nav-history').locator('svg')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
    await expect(bee).toHaveCSS('width', '16px')
    await expect(bee).toHaveCSS('height', '16px')
    await expect(bee).toHaveCSS('color', await history.evaluate(svg => getComputedStyle(svg).color))
    await expect(bee.locator('[stroke="currentColor"]')).toHaveCount(1)
    expect(await bee.evaluate(svg => svg.getAnimations({ subtree: true }).length)).toBe(0)
    await page.locator('.code-nav-top-row').screenshot({ path: info.outputPath(`kanban-toolbar-${theme}.png`) })
  }
  await page.getByTestId('code-new-agent').press('Tab')
  await expect(kanbanButton).toBeFocused()
  await kanbanButton.press('Tab')
  await expect(page.getByTestId('code-share-button')).toBeFocused()
  await kanbanButton.click()
  await expect(kanbanButton).toHaveAttribute('aria-pressed', 'true')
  await connectSource(page, '/service/api/v1/kanban')
  const card = page.getByRole('link', { name: /PERF-14/ })
  await expect(card).toBeVisible()
  const building = page.getByRole('link', { name: longId + ' · Reuse parsed manifests across builds', exact: true })
  await expect(building.locator('.kb-id')).toHaveAttribute('title', longId)
  await expect(building.locator('.kb-mini-readout')).toContainText('Impl 45%')
  await expect(building.locator('.kb-mini-readout')).toHaveAttribute('title', /Implementation 45%/)
  await expect(building.locator('.kb-node-dot')).toHaveCount(6)
  await expect(building.locator('.kb-node-dot.is-revisit')).toHaveCount(1)
  await expect(building.locator('.kb-rstep-inline')).toHaveText('✓Spec')
  await expect(building.locator('.kb-rstep-inline')).toHaveAttribute('title', 'Specification')
  await expect(building.locator('.kb-node-line.is-done')).toHaveCount(1)
  expect(await building.locator('.kb-node-line-fill').evaluate(el => (el as HTMLElement).style.width)).toBe('45%')
  await expect(building.locator('.kb-mini-readout')).toContainText('9/20')
  await building.getByRole('button', { name: /Implementation · current/ }).click()
  await expect(building.locator('.kb-refine-tray')).toContainText('∥')
  await expect(page).toHaveURL(/\/kanban\?kanbanSource=%2Fservice%2Fapi%2Fv1%2Fkanban$/)
  await building.getByRole('button', { name: 'Close substeps' }).click()
  await expect(building.locator('.kb-rstep-inline')).toHaveText('✓Spec')
  await expect(building.locator('.kb-rstep-inline')).toHaveAttribute('title', 'Specification')
  const initialViewport = page.viewportSize()!
  const design = building.getByRole('button', { name: /Design · done/ })
  await design.focus()
  await page.keyboard.press('Enter')
  await expect(building.locator('.kb-refine-tray')).toHaveCount(0)
  await expect(design).toBeFocused()
  await page.keyboard.press('Space')
  await building.getByRole('button', { name: 'Close substeps' }).click()
  await expect(design).toHaveAttribute('aria-expanded', 'false')
  await expect(design).toBeFocused()
  await expect(building.locator('.kb-refine-tray')).toHaveCount(0)
  await building.locator('.kb-node-line').first().click()
  await expect(page).toHaveURL(/\/kanban\?kanbanSource=%2Fservice%2Fapi%2Fv1%2Fkanban$/)
  const board = page.getByRole('region', { name: 'Agent Kanban board' })
  for (const [width, columns] of [[1512, 4], [1090, 2], [620, 1]]) {
    await page.setViewportSize({ width, height: initialViewport.height })
    await expect.poll(() => board.evaluate(el => {
      const container = el.parentElement!
      const lanes = Array.from(el.children, lane => lane.getBoundingClientRect())
      return {
        fitsWidth: container.clientWidth > 0 && container.scrollWidth === container.clientWidth,
        firstRow: lanes.filter(lane => lane.top === lanes[0].top).length,
        fitsRightEdge: lanes.every(lane => lane.right <= container.getBoundingClientRect().right + 1),
      }
    })).toEqual({ firstRow: columns, fitsWidth: true, fitsRightEdge: true })
  }
  await page.setViewportSize(initialViewport)
  await expect(building.locator('.kb-bee-head').first()).toHaveCSS('flex-direction', 'column')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(building.locator('.kb-bee-4 .kb-wing-front')).toHaveCSS('animation-duration', '0.105s')
    await expect(building.locator('.kb-bee-2 .kb-zzz-1')).toHaveCSS('animation-name', 'kb-zzz-float')
    await expect(building.locator('.kb-bee-provider-badge')).toHaveAttribute('title', 'Codex')
    const working = building.locator('.kb-bee-status.is-working')
    const resting = building.locator('.kb-bee-status.is-resting')
    await expect(resting).toHaveCSS('color', await working.evaluate(el => getComputedStyle(el).color))
    await expect(resting).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(working.locator('.kb-bee-dot')).toBeVisible()
    await expect(building.locator('.kb-node-line').last()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await building.locator('.kb-bee-list').screenshot({ path: info.outputPath('bees-' + theme + '.png') })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(building.locator('.kb-wing-front')).toHaveCSS('animation-name', 'none')
    await page.screenshot({ path: info.outputPath('kanban-' + theme + '.png'), animations: 'disabled' })
    await card.click()
    await expect(page.locator('.kanban-stage-fold')).not.toHaveAttribute('open')
    await expect(page.locator('.kanban-stage-fold > summary')).toContainText('6/6')
    await page.locator('.kanban-stage-fold > summary').click()
    await expect(page.locator('.kb-step-node').filter({ hasText: 'Verification' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Verification · done/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Implementation · done/ })).toContainText('Implementation')
    await page.getByRole('button', { name: /Implementation · done/ }).click()
    await expect(page.locator('.kb-refine-grid')).toContainText('Recheck reconnect behavior')
    await expect(page.locator('.kb-refine-grid')).toContainText('Reviewer')
    await page.getByRole('button', { name: 'Close substeps' }).click()
    await expect(page.locator('.kb-refine-expand')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Implementation · done/ })).toBeFocused()
    await page.getByRole('tab', { name: 'Test report' }).click()
    await expect(page.getByRole('tab', { name: 'Test report' })).toBeFocused()
    const reviewFilter = page.getByRole('tab', { name: 'Reviews (1)', exact: true })
    await reviewFilter.click()
    await expect(reviewFilter).toBeFocused()
    await page.getByRole('button', { name: 'Expand (9 lines)' }).press('Space')
    await expect(page.getByRole('button', { name: 'Collapse', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Expand (9 lines)' })).toBeFocused()
    if (theme === 'light') {
      reportRevision++
      await page.getByRole('button', { name: 'Refresh', exact: true }).click()
      await expect(page.getByText('Report revision 2', { exact: true })).toBeVisible()
      await expect(reviewFilter).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.kanban-stage-fold')).toHaveAttribute('open')
    }
    await expect(page.getByRole('cell', { name: '-2.16s' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Artifacts (2)' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'CR · tests 9' })).toHaveAttribute('href', 'https://example.org/tests/9')
    await expect(page.getByRole('region', { name: 'Artifact verification warnings', exact: true })).toContainText('Source verification requires another review.')
    await expect(page.locator('.kanban-properties').filter({ hasText: 'Artifacts (2)' })).toContainText('Checked at 2026-12-01T10:00:00.000Z · source-validator')
    await page.screenshot({ path: info.outputPath('kanban-detail-' + theme + '.png') })
    await page.goBack()
    await expect(card).toBeVisible()
  }
  await page.getByRole('combobox', { name: 'Filter cards' }).selectOption('active')
  await expect(page.locator('.kb-card')).toHaveCount(1)
  await expect(page.locator('.kb-bee-name')).toHaveText(['@' + buildName, '@Review agent'])
  await expect(page.locator('.kb-bee-status')).toHaveText(['Working', 'Resting'])
  await expect(board.getByText('No cards', { exact: true }).first()).toBeVisible()
  await page.setViewportSize({ width: 360, height: 920 })
  await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
  const emptyLanes = board.locator('.kb-col').filter({ hasText: 'No cards' })
  await expect(emptyLanes).toHaveCount(3)
  for (const lane of await emptyLanes.all()) {
    await expect(lane.getByText('No cards', { exact: true })).toBeHidden()
    await expect(lane.locator('.kb-col-count')).toHaveText('0')
    expect((await lane.boundingBox())!.height).toBeLessThan(52)
  }
  await expect(building.locator('.kb-bee-subrow.is-default-focus')).toBeHidden()
  await expect(building.getByText('Checking cache invalidation')).toBeVisible()
  await expect(building.getByText('Reviewer', { exact: true })).toBeVisible()
  await expect(building.locator('.kb-node-dot')).toHaveCount(6)
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    const id = building.locator('.kb-id')
    await expect(id).toHaveCSS('text-overflow', 'ellipsis')
    expect(await id.evaluate(el => el.scrollWidth > el.clientWidth && el.clientHeight < 24)).toBe(true)
    for (const label of await building.locator('.kb-bee-name').all()) {
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await page.screenshot({ path: info.outputPath('kanban-narrow-' + theme + '.png'), animations: 'disabled' })
    await page.getByRole('searchbox').fill('no-such-card')
    await expect(page.getByText('No matching cards', { exact: true })).toBeVisible()
    await expect(page.locator('.kb-col')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('kanban-no-match-narrow-' + theme + '.png') })
    await page.getByRole('searchbox').fill(longId)
    await expect(building).toBeVisible()
    await page.getByRole('searchbox').fill('')
    await page.getByRole('searchbox').blur()
  }
  await page.setViewportSize(initialViewport)
  await page.getByRole('searchbox').fill('no-such-card')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await expect(page.getByText('No matching cards', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('kanban-no-match-' + theme + '.png') })
  }
  await page.getByRole('searchbox').fill('')
  await page.getByRole('combobox', { name: 'Filter cards' }).selectOption('muted')
  await expect(page.getByRole('link', { name: /PERF-10/ })).toBeVisible()
  await page.getByRole('combobox', { name: 'Filter cards' }).selectOption('all')
  await expect(page.getByRole('link', { name: /PERF-10/ })).toHaveCount(0)
  await page.getByRole('searchbox').fill('Alex')
  await card.click()
  await expect(page).toHaveURL(/\/farming\/kanban\?kanbanSource=%2Fservice%2Fapi%2Fv1%2Fkanban&id=PERF-14$/)
  await page.goBack()
  await expect(page.getByRole('searchbox')).toHaveValue('Alex')
  await card.click()
  fail = true
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: '503' })).toBeVisible()
  await expect(page.getByText(item.title)).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(page.getByRole('heading', { name: item.title })).toBeVisible()
  expect((await page.request.post('/farming/api/settings', { data: { language: 'zh' } })).ok()).toBe(true)
  await page.goto('/farming/kanban')
  await page.getByRole('searchbox', { name: '搜索卡片' }).fill('no-such-card')
  await expect(page.getByRole('status').filter({ hasText: /^未找到匹配的卡片$/ })).toHaveCount(1)
})

test('Farming Kanban CLI and browser read the same versioned stages', async ({ page }, info) => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { writeFile, mkdir } = await import('node:fs/promises')
  await openFarming(page)
  const root = new URL('/farming', page.url()).href
  const run = (args: string[]) => promisify(execFile)(process.execPath, ['bin/farming', 'kanban', ...args], {
    env: { ...process.env, FARMING_CONTROL_URL: root, FARMING_DISABLE_AUTH: '1', FARMING_CONFIG_DIR: info.outputPath('cli-config') },
  })
  const id = 'DEMO-' + crypto.randomUUID()
  const item = { id, title: 'Verify the shared stage model', column: 'doing', stage_budget: { stages: [
    { key: 'design', label: 'Design', status: 'done', turns: 2 },
    { key: 'verify', label: 'Verify', status: 'current', progress: 45, turns: 3, budget_turns: 8,
      substeps: [{ key: 'check', label: 'Independent check', status: 'gap' }] },
  ] } }
  const input = info.outputPath('item.json')
  await mkdir(info.outputDir, { recursive: true })
  await writeFile(input, JSON.stringify(item))
  const created = JSON.parse((await run(['create', id, '--file', input])).stdout)
  expect(created.version).toBe(1)
  expect(created.stage_budget).toMatchObject({ done_count: 1, total_turns: 5, active_substage_stage: 'verify' })
  const attempts = await Promise.allSettled([run(['claim', id, '--agent-id', 'builder', '--if-version', '1']), run(['claim', id, '--agent-id', 'builder', '--if-version', '1'])])
  expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1)
  expect(attempts.find(a => a.status === 'rejected')?.reason.message).toContain('version conflict')
  const shown = JSON.parse((await run(['show', id])).stdout)
  expect(shown.version).toBe(2)
  expect((await run(['board'])).stdout).toContain(id)
  await page.getByTestId('code-nav-kanban').click()
  const card = page.getByRole('link', { name: id + ' · ' + item.title })
  await expect(card.locator('..').locator('.kb-mini-readout')).toContainText('Verify 45% · 3/8')
  await expect(card.locator('..').locator('.kb-refine-tray-steps')).toContainText('Independent check')
  const response = page.waitForResponse(root + '/api/kanban/items/' + id)
  await card.click()
  expect(await (await response).json()).toEqual(shown)
  // Review keeps the completed stage as its cursor after the last active step closes.
  await run(['substep', id, 'verify', 'check', '--agent-id', 'builder', '--status', 'done', '--reason', 'Verified'])
  await run(['move', id, 'review', '--reason', 'Ready for review', '--agent-id', 'builder'])
  const reviewed = JSON.parse((await run(['show', id])).stdout)
  expect(reviewed.stage_budget).toMatchObject({ current_stage: 'verify', current_turns: 3, current_progress: 100, done_count: 2 })
  expect((await run(['log', id])).stdout).toContain('Ready for review')
  await run(['move', id, 'doing', '--reason', 'Requested follow-up', '--agent-id', 'builder'])
  const returned = JSON.parse((await run(['show', id])).stdout)
  expect(returned.stage_budget.stages.at(-1).status).toBe('current')
  await run(['append', id, '--body', 'Ran the follow-up', '--turns', '2', '--tokens', '120', '--agent-id', 'builder'])
  await run(['move', id, 'review', '--reason', 'Verified again', '--agent-id', 'builder'])
  const closed = JSON.parse((await run(['close', id, '--reason', 'Approved', '--agent-id', 'builder'])).stdout)
  expect(closed.active_agents).toEqual([])
  expect(closed.historical_agents).toEqual(expect.arrayContaining([expect.objectContaining({ agent_id: 'builder' })]))
  expect(closed.stage_budget).toMatchObject({ total_turns: 7, total_tokens: 120 })
  const reopened = JSON.parse((await run(['reopen', id, '--reason', 'New evidence', '--agent-id', 'builder'])).stdout)
  expect(reopened.close_reason).toBeNull()

  await page.goBack()
  await page.getByRole('button', { name: 'New card', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New card' })
  const fromUI = 'UI-' + crypto.randomUUID()
  const writer = 'w-' + fromUI.slice(-12)
  await dialog.getByLabel('Card ID').fill(fromUI)
  await dialog.getByLabel('Title', { exact: true }).fill('Created in the browser')
  await dialog.getByRole('button', { name: 'Create card' }).click()
  await expect(page.getByRole('heading', { name: 'Created in the browser' })).toBeVisible()
  expect(JSON.parse((await run(['show', fromUI])).stdout).stage_budget.stages.map((s: { key: string }) => s.key)).toEqual(['design', 'implement', 'verify'])
  // Move the reopened card out of the ready queue before asking for the next one.
  await run(['claim', id, '--agent-id', 'builder'])
  const archivedId = 'ARCHIVED-' + crypto.randomUUID()
  await writeFile(input, JSON.stringify({ title: 'Archived card', archived: true }))
  await run(['create', archivedId, '--file', input])
  await expect(run(['claim', archivedId, '--agent-id', writer])).rejects.toThrow('Reopen the item')
  const next = JSON.parse((await run(['claim', '--next', '--agent-id', writer])).stdout)
  expect(next.id).toBe(fromUI)
  expect(JSON.parse((await run(['ready'])).stdout)).toEqual([])
  await run(['doc', fromUI, '--type', 'design', '--body', 'First design', '--agent-id', writer])
  await run(['doc', fromUI, '--type', 'design', '--body', 'Refined design', '--agent-id', writer])
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('tab', { name: 'Design (v2)', exact: true }).click()
  await expect(page.getByText('Refined design', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Update Design' }).click()
  const draft = page.getByRole('textbox', { name: 'Design (Markdown)' })
  await expect(draft).toHaveValue('Refined design')
  await draft.fill('Design saved in the browser')
  await run(['doc', fromUI, '--type', 'design', '--body', 'Concurrent writer design', '--agent-id', writer])
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('alert')).toContainText('version conflict')
  await expect(draft).toHaveValue('Design saved in the browser')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('tab', { name: 'Design (v3)' }).click()
  await page.getByRole('button', { name: 'Update Design' }).click()
  await draft.fill('Design saved in the browser')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('tab', { name: 'Design (v4)' })).toHaveAttribute('aria-selected', 'true')
  expect(JSON.parse((await run(['show', fromUI])).stdout).docs.design).toMatchObject({ version: 4, author: 'user', body_md: 'Design saved in the browser' })
  await expect(page.getByRole('table', { name: 'Stage progress, turns and tokens' })).toBeVisible()
  await page.getByRole('tab', { name: /System changes/ }).click()
  await expect(page.locator('.kb-tl-sys-row')).not.toHaveCount(0)
  await run(['claim', fromUI, '--agent-id', 'reviewer', '--role', 'reviewer'])
  await expect(run(['stage', fromUI, 'implement', '--agent-id', 'reviewer', '--reason', 'Start implementation'])).rejects.toThrow('claimed by another agent')
  const advanced = JSON.parse((await run(['stage', fromUI, 'implement', '--reason', 'Design approved', '--agent-id', writer])).stdout)
  expect(advanced.stage_budget).toMatchObject({ current_stage: 'implement', done_count: 1 })

  await page.getByRole('button', { name: /← Kanban/ }).click()
  const directoryPage = JSON.parse((await run(['agents'])).stdout)
  expect(directoryPage.agents).toEqual(expect.arrayContaining([expect.objectContaining({ agent_id: 'reviewer', role: 'reviewer' })]))
  const profile = JSON.parse((await run(['agents', writer])).stdout)
  expect(profile).toMatchObject({ agent_id: writer, record_count: 3, issue_ids: [fromUI] })
  await page.getByRole('button', { name: 'Agents', exact: true }).click()
  const directory = page.getByRole('dialog', { name: 'Agent directory and contributions', exact: true })
  await directory.getByRole('button', { name: new RegExp(writer) }).click()
  await expect(directory.getByRole('heading', { name: writer, exact: true })).toBeVisible()
  await expect(directory).toContainText('3 records')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await directory.screenshot({ path: info.outputPath('kanban-agent-' + theme + '.png') })
  }
  const recordLinks = directory.locator('.kb-agent-records').getByRole('link', { name: fromUI, exact: true })
  await expect(recordLinks).toHaveCount(3)
  await recordLinks.first().click()
  await expect(page.getByRole('heading', { name: 'Created in the browser' })).toBeVisible()
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await page.getByRole('button', { name: /▶ Replay/ }).click()
  const recorded = JSON.parse((await run(['replay'])).stdout)
  expect(recorded.events.at(-1)).toMatchObject({ id: fromUI, action: 'stage', actor: writer })
  expect(JSON.stringify(recorded)).not.toContain('Refined design')
  const playback = page.getByRole('region', { name: 'Replay timeline' })
  const slider = playback.getByRole('slider')
  await expect(slider).toHaveValue('0')
  await playback.getByTitle('Next frame').click()
  await expect(slider).toHaveValue('1')
  await playback.getByTitle('Play / Pause (Space)').click()
  await expect(playback.getByRole('button', { name: /Pause/ })).toBeVisible()
  await expect.poll(() => slider.inputValue()).not.toBe('1')
  await expect(playback.getByRole('button', { name: 'Pause', exact: true })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(playback.getByRole('button', { name: 'Play', exact: true })).toBeFocused()
  const pausedFrame = await slider.inputValue()
  const refreshedReplay = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/kanban/replay') && response.ok())
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await refreshedReplay
  await expect(slider).toHaveValue(pausedFrame)
  await slider.focus()
  await slider.press('End')
  await slider.blur()
  const flow = playback.getByRole('region', { name: 'Stage flow' })
  await expect(flow.locator('.kb-st-name')).toHaveText(['Backlog', 'Design', 'Impl', 'Verify', 'Review', 'Done'])
  const station = flow.locator('[data-station="stage:implement"]')
  await expect(station.locator('.kb-st-head')).toHaveAttribute('title', 'Implementation')
  const flowCard = station.getByRole('link', { name: fromUI + ' · Created in the browser', exact: true })
  await expect(flowCard).toContainText(writer)
  await expect(flowCard.locator('.kb-pc-id')).toHaveAttribute('title', fromUI)
  await expect(flowCard.locator('.kb-pc-id')).toHaveCSS('text-overflow', 'ellipsis')
  const desktop = page.viewportSize()!
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await playback.screenshot({ path: info.outputPath('kanban-flow-' + theme + '.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 360, height: 860 })
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expect.poll(() => flowCard.locator('.kb-pc-id').evaluate(el =>
      el.scrollWidth > el.clientWidth && el.getBoundingClientRect().right <= el.closest('.kb-card')!.getBoundingClientRect().right)).toBe(true)
    await flowCard.evaluate(card => {
      const scroll = card.closest('.kb-board-scroll')!
      scroll.scrollLeft += card.getBoundingClientRect().left - scroll.getBoundingClientRect().left
    })
    await expect(flowCard).toBeInViewport({ ratio: 0.95 })
    await expect(playback.getByRole('button', { name: 'Card detail', exact: true })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('kanban-flow-narrow-' + theme + '.png'), animations: 'disabled' })
    await page.setViewportSize(desktop)
  }
  await playback.getByRole('button', { name: 'Card detail', exact: true }).click()
  const latest = playback.getByRole('link', { name: new RegExp(fromUI) })
  await expect(latest.locator('.kb-mini-readout')).toContainText('Impl')
  await expect(latest.locator('.kb-mini-readout')).toHaveAttribute('title', /Implementation/)
  await expect(latest.locator('.kb-id')).toHaveAttribute('title', fromUI)
  const replayBacklog = playback.locator('[data-column="backlog"]')
  await expect(replayBacklog.getByText('No cards', { exact: true })).toBeVisible()
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await page.screenshot({ path: info.outputPath('kanban-replay-' + theme + '.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 360, height: 860 })
    await expect(page.getByTestId('code-workspace')).toHaveClass(/sidebar-collapsed/)
    await expect(replayBacklog.getByText('No cards', { exact: true })).toBeHidden()
    await expect(replayBacklog.locator('.kb-col-count')).toHaveText('0')
    expect((await replayBacklog.boundingBox())!.height).toBeLessThan(52)
    await latest.scrollIntoViewIfNeeded()
    await expect(latest.locator('.kb-id')).toHaveCSS('white-space', 'nowrap')
    expect(await latest.locator('.kb-id').evaluate(el =>
      el.getBoundingClientRect().right <= el.closest('.kb-card')!.getBoundingClientRect().right)).toBe(true)
    await page.screenshot({ path: info.outputPath('kanban-replay-narrow-' + theme + '.png'), animations: 'disabled' })
    await page.setViewportSize(desktop)
  }
  await playback.getByTitle('First frame').click()
  await expect(latest).toHaveCount(0)
  await page.getByRole('button', { name: 'Live board' }).click()
  await expect(page.getByRole('link', { name: new RegExp(fromUI) })).toBeVisible()

})

test('native Kanban reconciles concurrent Agents without losing human drafts or navigation', async ({ page, workspaceRoot }, info) => {
  test.setTimeout(90_000)
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  await openFarming(page)
  const agentIds: string[] = []
  try {
    for (let index = 0; index < 2; index += 1) {
      const response = await page.request.post('/farming/api/control/agents', { data: { command: 'codex', workspace: workspaceRoot, agentRuntimeMode: 'chat' } })
      expect(response.ok()).toBe(true)
      agentIds.push((await response.json() as { agentId: string }).agentId)
    }
    const id = 'CONCURRENT-' + crypto.randomUUID()
    await createNativeCard(page, { id, title: 'Concurrent Agent investigation', column: 'doing', tags: ['release-dogfood'], stage_budget: { stages: [
      { key: 'design', label: 'Design', status: 'current', substeps: [{ key: 'spec', label: 'Specification', status: 'current' }] },
      { key: 'verify', label: 'Verification', status: 'pending' },
    ] } })
    const attempts = await Promise.all(agentIds.map(actor => page.request.post('/farming/api/kanban/items/' + id + '/actions', {
      data: { expected_version: 1, action: { op: 'claim', actor, focus: 'Investigate the issue', role: 'author' } },
    })))
    expect(attempts.map(response => response.status()).sort()).toEqual([200, 409])
    const claimed = await nativeCard(page, id)
    const writer = claimed.active_agents![0]!.agent_id
    const reviewer = agentIds.find(actor => actor !== writer)!
    await nativeAction(page, id, { op: 'claim', actor: reviewer, role: 'reviewer', focus: 'Independent verification' })
    await nativeAction(page, id, { op: 'append', actor: writer, body: 'Measured the initial behavior', kind: 'evidence', references: [], turns: 2, tokens: 120 })
    await nativeAction(page, id, { op: 'append', actor: reviewer, body: 'Independent review evidence', kind: 'review', references: [] })
    await page.clock.install()
    await page.getByTestId('code-nav-kanban').click()
    // The pre-existing investigation was explicitly created on the global board.
    await boardTrigger(page).click()
    await page.getByRole('menuitemradio', { name: 'Global board', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Search cards' }).fill(id)
    const card = page.getByRole('link', { name: id + ' · Concurrent Agent investigation', exact: true })
    await expect(card.locator('.kb-bee-head')).toHaveCount(2)
    await card.locator('.kb-card-title').click()
    await page.getByRole('button', { name: 'Edit card', exact: true }).click()
    const edit = page.getByRole('dialog', { name: 'Edit card', exact: true })
    await edit.getByLabel('Title', { exact: true }).fill('Human draft retained after concurrent review')
    await edit.getByLabel('Reason', { exact: true }).fill('Preserve the investigated result')
    const concurrent = await nativeAction(page, id, { op: 'comment', actor: reviewer, body: 'Reviewer comment while the human edits', kind: 'review' })
    await page.clock.runFor(16000)
    await expect(edit.getByLabel('Title', { exact: true })).toHaveValue('Human draft retained after concurrent review')
    await edit.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(edit.getByRole('alert')).toContainText('version conflict')
    expect((await nativeCard(page, id)).version).toBe(concurrent.version)
    await edit.getByRole('button', { name: 'Reload current revision (keep draft)', exact: true }).click()
    await expect(edit.getByLabel('Title', { exact: true })).toHaveValue('Human draft retained after concurrent review')
    await edit.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(edit).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Human draft retained after concurrent review', exact: true })).toBeVisible()
    const participation = page.locator('.kanban-properties').filter({ has: page.getByRole('heading', { name: 'Agent participation', exact: true }) })
    await expect(participation).not.toContainText('Reported presence')
    await participation.getByRole('button', { name: writer, exact: true }).click()
    await expect(page.getByTestId('code-agent-chat-view')).toBeVisible()
    const origin = page.getByRole('navigation', { name: 'Kanban origin', exact: true })
    await expect(origin).toBeVisible()
    const desktop = page.viewportSize()!
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, appearance) => { body.dataset.appearance = appearance }, theme)
      for (const [layout, viewport] of [['desktop', desktop], ['compact', { width: 393, height: 852 }]] as const) {
        await page.setViewportSize(viewport)
        await expect.poll(() => origin.evaluate(element => {
          const pane = element.closest('[data-testid="code-agent-work-pane"]')!
          const view = pane.querySelector('[data-testid="code-agent-chat-view"]')!
          const originBounds = element.getBoundingClientRect()
          const viewBounds = view.getBoundingClientRect()
          const paneBounds = pane.getBoundingClientRect()
          return { originFits: originBounds.right <= paneBounds.right + 1, noOverlap: originBounds.bottom <= viewBounds.top + 1, viewHeight: viewBounds.height > 200 }
        })).toEqual({ originFits: true, noOverlap: true, viewHeight: true })
        const screenshot = await page.getByTestId('code-agent-work-pane').filter({ has: origin }).screenshot({ path: info.outputPath(`origin-${layout}-${theme}.png`), animations: 'disabled' })
        expect(screenshot.readUInt32BE(16)).toBeGreaterThan(300)
        expect(screenshot.readUInt32BE(20)).toBeGreaterThan(300)
      }
    }
    await page.setViewportSize(desktop)
    // A later connection must not redirect the original Agent's return link.
    await page.route('**/service/api/v1/kanban/board', route => route.fulfill({ json: { columns: [] } }))
    await page.getByTestId('code-nav-kanban').click()
    await connectSource(page, '/service/api/v1/kanban')
    await expect(page.getByRole('button', { name: 'New card', exact: true })).toHaveCount(0)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${writer}"]`).first().click()
    await page.getByRole('button', { name: 'Card ' + id, exact: true }).click()
    await expect(page).toHaveURL(url => url.searchParams.get('kanbanSource') === 'native')
    await expect(page.getByRole('heading', { name: 'Human draft retained after concurrent review', exact: true })).toBeVisible()
    await page.getByRole('button', { name: /← Kanban/ }).click()
    await expect(page.getByRole('searchbox', { name: 'Search cards' })).toHaveValue(id)
    await nativeAction(page, id, { op: 'update', actor: writer, patch: { title: 'Separate Agent update reaches the live board' }, reason: 'Live refresh verification' })
    await page.mouse.move(1, 1)
    await page.getByRole('searchbox', { name: 'Search cards' }).blur()
    await page.clock.runFor(16000)
    await expect(page.getByRole('link', { name: id + ' · Separate Agent update reaches the live board', exact: true })).toBeVisible()
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, appearance) => { body.dataset.appearance = appearance }, theme)
      const screenshot = await page.locator('.kanban-surface').screenshot({ path: info.outputPath('concurrent-live-' + theme + '.png'), animations: 'disabled' })
      expect(screenshot.readUInt32BE(16)).toBeGreaterThan(300)
      expect(screenshot.readUInt32BE(20)).toBeGreaterThan(300)
    }
  } finally {
    for (const agentId of agentIds) {
      const response = await page.request.delete('/farming/api/control/agents/' + agentId)
      expect(response.ok()).toBe(true)
    }
  }
})

test('native Kanban metadata, evidence, links, lifecycle and revision controls round-trip', async ({ page }, info) => {
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  await openFarming(page)
  const id = 'WORKFLOW-' + crypto.randomUUID()
  const target = 'RELATION-' + crypto.randomUUID()
  await createNativeCard(page, { id: target, title: 'Related verification', column: 'backlog' })
  await createNativeCard(page, { id, title: 'Full native collaboration workflow', column: 'doing', stage_budget: { stages: [
    { key: 'verify', label: 'Verification', status: 'current', substeps: [{ key: 'check', label: 'Independent check', status: 'current' }] },
  ] } })
  await page.goto('/farming/kanban?id=' + id)
  const adjacent = page.getByRole('navigation', { name: 'Adjacent cards', exact: true })
  await expect(adjacent).toBeVisible()
  const previousCard = adjacent.getByRole('button', { name: 'Previous card', exact: true })
  const nextCard = adjacent.getByRole('button', { name: 'Next card', exact: true })
  const navigation = await previousCard.isEnabled() ? previousCard : nextCard
  await expect(navigation).toBeEnabled()
  const adjacentId = await navigation.getAttribute('title')
  await navigation.click()
  await expect.poll(() => new URL(page.url()).searchParams.get('id')).toBe(adjacentId)
  await expect(page.getByRole('heading', { name: (await nativeCard(page, adjacentId!)).title, exact: true })).toBeVisible()
  await page.goto('/farming/kanban?id=' + id)
  await page.getByRole('button', { name: 'Edit card', exact: true }).click()
  let dialog = page.getByRole('dialog', { name: 'Edit card', exact: true })
  await dialog.getByLabel('Assignee', { exact: true }).fill('Release reviewer')
  const prioritySelect = dialog.getByRole('combobox', { name: 'Priority', exact: true })
  await expect(prioritySelect).toHaveAccessibleName('Priority')
  await prioritySelect.selectOption('high')
  await dialog.getByLabel('Tags (comma separated)', { exact: true }).fill('dogfood, shared-native')
  await dialog.getByLabel('Reason', { exact: true }).fill('Set the collaboration metadata')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Add constraint', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Add constraint', exact: true })
  await dialog.getByLabel('Body (Markdown)').fill('Do not publish before verifying concurrent writes.')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.kanban-constraints')).toContainText('Do not publish before verifying concurrent writes.')
  await page.getByRole('button', { name: 'Append work record', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Append work record', exact: true })
  await dialog.getByRole('combobox', { name: 'Record kind', exact: true }).selectOption('evidence')
  await dialog.getByLabel('Body (Markdown)').fill('The human acceptance evidence is reproducible.')
  await dialog.getByLabel('Turns', { exact: true }).fill('2')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Publish summary', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Publish summary', exact: true })
  await expect(dialog.getByLabel('Through latest record')).not.toHaveValue('')
  await dialog.getByLabel('Body (Markdown)').fill('Native evidence and human constraints were verified.')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Native evidence and human constraints were verified.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Card links', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Card links', exact: true })
  await dialog.getByLabel('Reference', { exact: true }).fill('verification-evidence')
  await dialog.getByLabel('URL', { exact: true }).fill('https://example.org/verification')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('link', { name: 'CR · verification-evidence', exact: true })).toHaveAttribute('href', 'https://example.org/verification')
  await page.getByRole('button', { name: 'Card links', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Card links', exact: true })
  await dialog.getByRole('combobox', { name: 'Link type', exact: true }).selectOption('card')
  await dialog.getByRole('combobox', { name: 'Relation', exact: true }).selectOption('related')
  await dialog.getByLabel('Target card').fill(target)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: target, exact: true })).toBeVisible()
  expect((await nativeCard(page, target)).incoming_relations).toEqual(expect.arrayContaining([expect.objectContaining({ source: id, rel: 'related' })]))
  await page.getByRole('button', { name: 'Update stage or substep', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Update stage or substep', exact: true })
  await dialog.getByRole('combobox', { name: 'Workflow substep', exact: true }).selectOption('check')
  await dialog.getByRole('combobox', { name: 'Substep status', exact: true }).selectOption('done')
  await dialog.getByLabel('Reason', { exact: true }).fill('Acceptance check complete')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('button', { name: 'Pin', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unpin', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const beforeMute = await nativeCard(page, id)
  await page.getByRole('button', { name: 'Mute for me', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unmute for me', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect((await nativeCard(page, id)).version).toBe(beforeMute.version)
  await page.getByRole('button', { name: 'Unmute for me', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Mute for me', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Card revisions', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Card revisions', exact: true })
  await expect(dialog.getByRole('combobox', { name: 'Card revision', exact: true }).locator('option')).not.toHaveCount(1)
  await dialog.getByRole('button', { name: 'Compare previous' }).click()
  await expect(dialog.locator('.kanban-revision-snapshot')).toContainText('Previous v')
  await dialog.getByText(/Summary revisions/).click()
  await expect(dialog).toContainText('Native evidence and human constraints were verified.')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, appearance) => { body.dataset.appearance = appearance }, theme)
    await dialog.screenshot({ path: info.outputPath('native-revisions-' + theme + '.png'), animations: 'disabled' })
  }
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Change status', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Change status', exact: true })
  await dialog.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('done')
  await dialog.getByRole('combobox', { name: 'Outcome', exact: true }).selectOption('deferred')
  await dialog.getByLabel('Reason', { exact: true }).fill('Retain evidence for the follow-up')
  const closeResponse = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/kanban/items/' + id + '/actions'))
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const earlyRead = await nativeCard(page, id)
  const closeReceipt = await closeResponse
  expect(closeReceipt.status()).toBe(200)
  const closed = kanbanDetail.parse(await closeReceipt.json())
  expect(closed.outcome).toBe('deferred')
  await expect(dialog).toHaveCount(0)
  const closedRead = await nativeCard(page, id)
  expect(closedRead).toMatchObject({ version: closed.version, outcome: 'deferred' })
  const closeReadOrder = info.outputPath('close-receipt-read-order.json')
  await writeFile(closeReadOrder, JSON.stringify({ earlyRead: { version: earlyRead.version, outcome: earlyRead.outcome }, receipt: { version: closed.version, outcome: closed.outcome }, afterReceipt: { version: closedRead.version, outcome: closedRead.outcome } }))
  await info.attach('close-receipt-read-order', { path: closeReadOrder, contentType: 'application/json' })
  const properties = page.locator('.kanban-properties').filter({ has: page.getByRole('heading', { name: 'Properties', exact: true }) })
  await expect(properties.getByText('Deferred', { exact: true })).toBeVisible()
  await expect(properties.getByText('Retain evidence for the follow-up', { exact: true })).toBeVisible()
  for (const layout of ['desktop', 'narrow', 'compact']) {
    await page.setViewportSize(layout === 'compact' ? { width: 393, height: 852 } : layout === 'narrow' ? { width: 620, height: 820 } : { width: 1440, height: 900 })
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, appearance) => { body.dataset.appearance = appearance }, theme)
      await expect.poll(() => page.locator('.kanban-surface').evaluate(element => {
        const bounds = element.getBoundingClientRect()
        const controls = Array.from(element.querySelectorAll('.kanban-action-row button, .kb-tl-tab'))
        return {
          fitsWidth: element.scrollWidth <= element.clientWidth,
          controlsFit: controls.every(control => {
            const controlBounds = control.getBoundingClientRect()
            return controlBounds.left >= bounds.left - 1 && controlBounds.right <= bounds.right + 1
          }),
        }
      })).toEqual({ fitsWidth: true, controlsFit: true })
      await properties.scrollIntoViewIfNeeded()
      await expect(properties.getByText('Deferred', { exact: true })).toBeVisible()
      await properties.screenshot({ path: info.outputPath('native-outcome-' + layout + '-' + theme + '.png'), animations: 'disabled' })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Change status', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Change status', exact: true })
  await dialog.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('backlog')
  await dialog.getByLabel('Reason', { exact: true }).fill('Continue the verified workflow')
  const reopenResponse = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/kanban/items/' + id + '/actions'))
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const reopenReceipt = await reopenResponse
  expect(reopenReceipt.status()).toBe(200)
  expect(kanbanDetail.parse(await reopenReceipt.json()).outcome).toBeNull()
  await expect(dialog).toHaveCount(0)
  expect((await nativeCard(page, id)).outcome).toBeNull()
  await expect(properties.locator('dt').filter({ hasText: /^Outcome$|^Close reason$|^Duplicate of$/ })).toHaveCount(0)
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await page.getByRole('button', { name: 'New card', exact: true }).click()
  const create = page.getByRole('dialog', { name: 'New card', exact: true })
  const createdId = 'INITIAL-LINK-' + crypto.randomUUID()
  await create.getByLabel('Card ID').fill(createdId)
  await create.getByLabel('Title', { exact: true }).fill('Initial relation and constraint')
  await create.getByLabel('Assignee', { exact: true }).fill('user')
  await create.getByLabel('Initial constraint (Markdown)').fill('Preserve the evidence before scheduling Agents.')
  await create.getByRole('combobox', { name: 'Initial relation', exact: true }).selectOption('related')
  await create.getByLabel('Target card').fill(target)
  await create.getByLabel('Relation note').fill('Created atomically with its dependency context')
  await create.getByRole('button', { name: 'Create card', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Initial relation and constraint', exact: true })).toBeVisible()
  const initial = await nativeCard(page, createdId)
  expect(initial.relations).toEqual(expect.arrayContaining([expect.objectContaining({ rel: 'related', target })]))
  expect(initial.human_constraints).toEqual([{ author: 'user', body_md: 'Preserve the evidence before scheduling Agents.' }])
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await page.getByRole('searchbox', { name: 'Search cards' }).fill(id)
  await page.reload()
  await expect(page.getByRole('searchbox', { name: 'Search cards' })).toHaveValue(id)
  await expect(page.getByRole('link', { name: id + ' · Full native collaboration workflow', exact: true })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search cards' }).fill(createdId)
  await expect(page.getByRole('link', { name: createdId + ' · Initial relation and constraint', exact: true })).toBeVisible()
  const groupedId = 'GROUPED-' + crypto.randomUUID()
  await createNativeCard(page, { id: groupedId, title: 'Persist this outcome group', column: 'done', outcome: 'cancelled', outcome_label: 'Cancelled' })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Search cards' }).fill(groupedId)
  const group = page.locator('.kb-done-group').filter({ hasText: 'Cancelled' })
  await group.locator('summary').click()
  await expect(group).not.toHaveAttribute('open')
  await page.reload()
  await expect(group).not.toHaveAttribute('open')
  await page.goto('/farming/kanban?id=' + id)
  await page.getByRole('button', { name: 'Change status', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'Change status', exact: true })
  await dialog.getByRole('combobox', { name: 'Destination', exact: true }).selectOption('done')
  await dialog.getByRole('combobox', { name: 'Outcome', exact: true }).selectOption('duplicate')
  await dialog.getByLabel('Duplicate card (required for duplicate)', { exact: true }).fill(target)
  await dialog.getByLabel('Reason', { exact: true }).fill('Follow the existing verified issue')
  const duplicateResponse = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/kanban/items/' + id + '/actions'))
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  const duplicateReceipt = await duplicateResponse
  expect(duplicateReceipt.status()).toBe(200)
  expect(kanbanDetail.parse(await duplicateReceipt.json()).outcome).toBe('duplicate')
  await expect(dialog).toHaveCount(0)
  await expect(properties.getByText('Duplicate', { exact: true })).toBeVisible()
  await expect(properties.getByText('Follow the existing verified issue', { exact: true })).toBeVisible()
  await properties.getByRole('button', { name: target, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Related verification', exact: true })).toBeVisible()
})

test('read-only Kanban shares keep their target when a legacy card finishes loading after the share button', async ({ page }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires the authenticated Kanban acceptance lane')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  const id = 'LINK-' + crypto.randomUUID()
  const created = await createNativeCard(page, { id, title: 'Share before the board mounts', column: 'backlog' })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let waiting = false
  await page.route('**/KanbanPage-*.js', async route => {
    waiting = true
    await gate
    await route.continue()
  })
  const ticketUrl = page.getByTestId('code-share-read-only-url')
  let issued: string
  let query: URLSearchParams
  try {
    await page.goto('/farming/kanban?id=' + id, { waitUntil: 'domcontentloaded' })
    await expect.poll(() => waiting).toBe(true)
    const request = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/share/qr-ticket'))
    await page.getByTestId('code-share-button').click()
    query = new URLSearchParams((await request).postDataJSON().target.query)
    await expect(ticketUrl).not.toHaveValue('')
    issued = await ticketUrl.inputValue()
  } finally {
    release()
  }
  await expect(page.getByRole('heading', { name: created.title, exact: true })).toBeVisible()
  expect(query.get('id')).toBe(id)
  expect(query.get('kanbanSource')).toBe('native')
  await page.setViewportSize({ width: 1080, height: 800 })
  await expect(ticketUrl).toHaveValue(issued)
})

test('read-only Kanban shares can mute only their own view without modifying shared cards', async ({ page, browser }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires the authenticated Kanban acceptance lane')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  const id = 'READONLY-' + crypto.randomUUID()
  const created = await createNativeCard(page, { id, title: 'Shared card with private reader preference', column: 'backlog', assignee: 'user', tags: ['share-replay'] })
  await page.goto('/farming/kanban?id=' + id)
  await page.getByTestId('code-share-button').click()
  await expect(page.getByTestId('code-share-popover')).toBeVisible()
  const share = await page.getByTestId('code-share-read-only-url').inputValue()
  await page.keyboard.press('Escape')
  const recipient = await browser.newContext()
  try {
    const guest = await recipient.newPage()
    await guest.goto(share)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    await expect(guest.getByRole('heading', { name: created.title, exact: true })).toBeVisible()
    for (const name of ['Edit card', 'Change status', 'Append work record', 'Add comment', 'Pin', 'Archive']) {
      await expect(guest.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expect(guest.getByRole('button', { name: 'Update Design', exact: true })).toHaveCount(0)
    await guest.getByRole('button', { name: 'Mute for me', exact: true }).click()
    await expect(guest.getByRole('button', { name: 'Unmute for me', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await guest.reload()
    await expect(guest.getByRole('button', { name: 'Unmute for me', exact: true })).toBeVisible()
    expect((await nativeCard(guest, id)).muted).toBe(true)
    const owner = await nativeCard(page, id)
    expect(owner.version).toBe(created.version)
    expect(owner.muted).not.toBe(true)
    const denied = await guest.request.post('/farming/api/kanban/items/' + id + '/actions', { data: {
      expected_version: created.version, action: { op: 'comment', actor: 'user', body: 'Unauthorized shared write' },
    } })
    expect(denied.status()).toBe(403)
    await guest.getByTestId('code-share-button').click()
    await expect(guest.getByTestId('code-share-read-only-url')).not.toHaveValue('')
    const resharedCard = await guest.getByTestId('code-share-read-only-url').inputValue()
    await guest.keyboard.press('Escape')
    const secondRecipient = await browser.newContext()
    try {
      const secondGuest = await secondRecipient.newPage()
      await secondGuest.goto(resharedCard)
      await expect(secondGuest.getByTestId('code-read-only-share-banner')).toBeVisible()
      await expect(secondGuest.getByRole('heading', { name: created.title, exact: true })).toBeVisible()
      expect((await secondGuest.request.post('/farming/api/settings', { data: { language: 'zh' } })).status()).toBe(403)
      await guest.getByRole('button', { name: /← Kanban/ }).click()
      await expect(guest.getByRole('button', { name: 'New card', exact: true })).toHaveCount(0)
      await guest.getByRole('combobox', { name: 'Filter cards', exact: true }).selectOption('muted')
      await expect(guest.getByRole('link', { name: id + ' · ' + created.title, exact: true })).toBeVisible()
      await guest.getByRole('button', { name: /▶ Replay/ }).click()
      const playback = guest.getByRole('region', { name: 'Replay timeline', exact: true })
      await playback.getByRole('button', { name: '2×', exact: true }).click()
      await playback.getByRole('button', { name: 'Card detail', exact: true }).click()
      await playback.getByRole('button', { name: 'Custom range' }).click()
      await playback.getByLabel('Replay tag').selectOption('share-replay')
      await guest.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await playback.getByRole('button', { name: 'Copy replay link', exact: true }).click()
      await expect(playback.getByRole('status').filter({ hasText: 'Replay link copied' })).toBeVisible()
      await guest.getByTestId('code-share-button').click()
      await expect(guest.getByTestId('code-share-read-only-url')).not.toHaveValue('')
      const resharedReplay = await guest.getByTestId('code-share-read-only-url').inputValue()
      await guest.keyboard.press('Escape')
      await secondGuest.goto(resharedReplay)
      const restored = secondGuest.getByRole('region', { name: 'Replay timeline', exact: true })
      await expect(restored.getByRole('button', { name: '2×', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await restored.getByRole('button', { name: 'Custom range' }).click()
      await expect(restored.getByLabel('Replay tag')).toHaveValue('share-replay')
      await expect(restored.getByRole('button', { name: 'Card detail', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(secondGuest.getByTestId('code-read-only-share-banner')).toBeVisible()
    } finally { await secondRecipient.close() }
    const ready = await page.request.get('/farming/api/kanban/ready')
    expect(await ready.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id })]))
  } finally { await recipient.close() }
})

test('read-only Kanban shares retain a ready replay link after delayed Agent inventory refresh', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires the authenticated Kanban acceptance lane')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  const id = 'SHARE-TARGET-' + crypto.randomUUID()
  const created = await createNativeCard(page, { id, title: 'Retain the current replay share', column: 'backlog', tags: ['target-refresh'] })
  await page.goto('/farming/kanban?id=' + id)
  await page.getByTestId('code-share-button').click()
  const share = await page.getByTestId('code-share-read-only-url').inputValue()
  await page.keyboard.press('Escape')
  const recipient = await browser.newContext()
  let agentId: string | undefined
  try {
    const guest = await recipient.newPage()
    await guest.goto(share)
    await expect(guest.getByRole('heading', { name: created.title, exact: true })).toBeVisible()
    await guest.getByRole('button', { name: /← Kanban/ }).click()
    await guest.getByRole('button', { name: /▶ Replay/ }).click()
    const playback = guest.getByRole('region', { name: 'Replay timeline', exact: true })
    await playback.getByRole('button', { name: '2×', exact: true }).click()
    await guest.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await playback.getByRole('button', { name: 'Copy replay link', exact: true }).click()
    await expect(playback.getByRole('status').filter({ hasText: 'Replay link copied' })).toBeVisible()
    const ticketResponse = guest.waitForResponse(response => response.request().method() === 'POST'
      && response.url().endsWith('/api/share/qr-ticket'))
    await guest.getByTestId('code-share-button').click()
    const ticket = await (await ticketResponse).json() as { code: string; readOnlyUrl: string }
    const url = guest.getByTestId('code-share-read-only-url')
    await expect(url).toHaveValue(ticket.readOnlyUrl)
    const revoked: string[] = []
    guest.on('request', request => {
      if (request.method() === 'DELETE' && request.url().endsWith('/api/share/qr-ticket/' + ticket.code)) revoked.push(ticket.code)
    })
    const response = await page.request.post('/farming/api/control/agents', { data: {
      command: 'bash', workspace: workspaceRoot, agentRuntimeMode: 'terminal',
    } })
    expect(response.ok()).toBe(true)
    const agent = await response.json() as { agentId: string }
    agentId = agent.agentId
    await expect(guest.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)).toBeVisible()
    await expect(url).toHaveValue(ticket.readOnlyUrl)
    expect(revoked).toEqual([])
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
  } finally {
    await recipient.close()
    if (agentId) {
      const removed = await page.request.delete('/farming/api/control/agents/' + agentId + '?recordHistory=0')
      expect(removed.ok()).toBe(true)
    }
  }
})

test('native adjacent navigation retains search and ignores obsolete saved filters', async ({ page }) => {
  const views: string[] = []
  page.on('request', request => {
    if (!request.url().endsWith('/api/telemetry/client-event') || request.method() !== 'POST') return
    const body = request.postDataJSON()
    if (body.kind === 'kanban_view') views.push(body.action)
  })
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  await openFarming(page)
  const prefix = 'NEIGHBOR-' + crypto.randomUUID()
  const first = prefix + '-A'
  const second = prefix + '-B'
  const tag = 'focus-' + prefix
  const fixtures = [
    { id: first, title: 'First scoped card', assignee: 'user', tags: [tag] },
    { id: second, title: 'Second scoped card', assignee: 'other', tags: [tag] },
    { id: prefix + '-OTHER', title: 'A different tag', tags: ['another-tag'] },
  ]
  for (const item of fixtures) await createNativeCard(page, { ...item, column: 'backlog' })
  await page.evaluate(query => localStorage.setItem('farming.kanban.view:/farming/api/kanban',
    JSON.stringify({ query, filter: 'all', facets: { tag: 'obsolete' }, scopes: { mineOnly: true }, top: 0 })), tag)
  await page.addInitScript(() => {
    if (!location.search && location.pathname.endsWith('/kanban')) {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    }
  })
  await page.goto('/farming/kanban')
  await expect(page.getByRole('searchbox', { name: 'Search cards', exact: true })).toHaveValue(tag)
  await expect(page.locator('.kanban-surface').getByRole('combobox')).toHaveCount(1)
  await expect(page.locator('.kanban-surface').getByRole('checkbox')).toHaveCount(0)
  await expect(page.locator('.kb-card')).toHaveCount(2)
  expect(views).toEqual([])
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => views).toEqual(['board_opened'])
  await page.getByRole('link', { name: first + ' · First scoped card', exact: true }).click()
  const previous = page.getByRole('button', { name: 'Previous card', exact: true })
  const next = page.getByRole('button', { name: 'Next card', exact: true })
  await expect(previous).toBeDisabled()
  await expect(next).toHaveAttribute('title', second)
  await next.click()
  await expect(page.getByRole('heading', { name: 'Second scoped card', exact: true })).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(previous).toHaveAttribute('title', first)
  await previous.click()
  await expect(page.getByRole('heading', { name: 'First scoped card', exact: true })).toBeVisible()
  await page.reload()
  await expect(next).toHaveAttribute('title', second)
  await nativeAction(page, second, { op: 'update', actor: 'user', patch: { tags: [] }, reason: 'Remove the adjacent card from the search results' })
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(next).toBeDisabled()
  await expect(previous).toBeDisabled()
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await expect(page.getByRole('searchbox', { name: 'Search cards', exact: true })).toHaveValue(tag)
  await expect(page.locator('.kb-card')).toHaveCount(1)
  await expect.poll(() => views).toEqual(['board_opened', 'card_viewed', 'card_viewed', 'card_viewed', 'card_viewed', 'board_opened'])
})

test('an imported replay opens the exact same-second event and returns to the inspected frame', async ({ page }) => {
  await openFarming(page)
  const item = { id: 'HISTORY', title: 'Recorded work', column: 'review' }
  const ts = '2026-01-01T00:20:00Z'
  const recording = {
    window: { since: '2026-01-01T00:00:00Z', until: '2026-01-01T01:00:00Z' },
    workflow: [{ key: 'design', label: 'Design' }], initial_items: [item],
    events: [
      { id: 'rewind', ts, kind: 'moved', item_id: item.id, from_column: 'review', to_column: 'doing', to_stage: 'design',
        patch: { column: { from: 'review', to: 'doing' }, stage: { to: 'design' } } },
      { id: 'edit', ts, kind: 'updated', item_id: item.id, patch: { title: { to: 'Edited after rewind' } } },
    ],
  }
  await page.route('**/api/kanban/replay', route => route.fulfill({ json: { baseline: [item], events: [], recording } }))
  await page.goto('/farming/kanban?replay=1&recording=imported&event=rewind')
  const replay = page.locator('.kb-playback')
  const slider = replay.getByRole('slider')
  await expect(slider).toHaveValue('1')
  const historicalCard = replay.locator('[data-station="stage:design"] [data-open-item="HISTORY"]')
  await expect(historicalCard).toContainText('Recorded work')
  await replay.locator('[data-replay-ticker-item="HISTORY"]').click()
  await expect(historicalCard).toHaveClass(/kb-replay-focus/)
  await historicalCard.press('+')
  await expect(replay.locator('.kb-col [data-open-item="HISTORY"]')).toBeVisible()
  await replay.focus()
  await page.keyboard.press('-')
  await expect(historicalCard).toBeVisible()
  await historicalCard.click()
  await expect(page.getByRole('dialog')).toContainText('Recorded work')
  await page.keyboard.press('Escape')
  await expect(slider).toHaveValue('1')
  await slider.fill('2')
  await expect(historicalCard).toContainText('Edited after rewind')
  await expect(replay.getByText(/回放报告|Replay report/)).toHaveCount(0)
  await page.goto('/farming/kanban?replay=1&recording=native')
  await expect(replay.locator('.kb-replay-empty')).toBeVisible()
  await expect(replay.getByRole('slider')).toHaveCount(0)
  await replay.locator('.kb-recording-source select').selectOption('imported')
  await expect(replay.getByRole('slider')).toBeEnabled()
})

test('native guides, reference reads and replay windows retain source and reader intent', async ({ page }, info) => {
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  await openFarming(page)
  await page.goto('/farming/kanban')
  await page.getByRole('button', { name: 'Harness', exact: true }).click()
  const guides = page.getByRole('region', { name: 'Harness Workbench', exact: true })
  await guides.getByRole('tab', { name: /Guides/ }).click()
  await guides.getByRole('navigation', { name: 'Guide chapters' }).getByRole('button', { name: 'Verification', exact: true }).click()
  await guides.getByRole('button', { name: 'verification reference', exact: true }).click()
  await expect(guides.getByRole('region', { name: 'Reference document' })).toContainText('Verification')
  await guides.getByRole('button', { name: 'Edit overlay', exact: true }).click()
  await guides.getByLabel('Personal guide (Markdown)').fill('Keep this temporary native acceptance note separate from Git.')
  await guides.getByLabel('Change note').fill('Dogfood overlay')
  await guides.getByRole('button', { name: 'Save overlay', exact: true }).click()
  await expect(guides).toContainText('Temporary overlay')
  await expect(guides).toContainText('Keep this temporary native acceptance note separate from Git.')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, appearance) => { body.dataset.appearance = appearance }, theme)
    await guides.screenshot({ path: info.outputPath('native-guides-' + theme + '.png'), animations: 'disabled' })
  }
  await guides.getByRole('button', { name: 'Reset to source', exact: true }).click()
  await expect(guides).not.toContainText('Keep this temporary native acceptance note separate from Git.')
  await guides.getByLabel('Reference path').fill('profiles/default/references/../../../../outside.md')
  await guides.getByRole('button', { name: 'Open reference', exact: true }).click()
  await expect(guides.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '← Kanban', exact: true }).click()
  const id = 'REPLAY-WINDOW-' + crypto.randomUUID()
  await createNativeCard(page, { id, title: 'Replay window evidence', column: 'backlog', tags: ['replay-window'] })
  await nativeAction(page, id, { op: 'comment', actor: 'user', body: 'A recorded human observation' })
  await page.getByRole('button', { name: /▶ Replay/ }).click()
  const playback = page.getByRole('region', { name: 'Replay timeline', exact: true })
  await playback.getByRole('button', { name: '5×', exact: true }).click()
  await playback.getByRole('button', { name: 'Custom range' }).click()
  await playback.getByRole('button', { name: 'Active cards only' }).click()
  await playback.getByRole('button', { name: 'Milestones only' }).click()
  await playback.getByRole('button', { name: 'Card detail', exact: true }).click()
  await playback.getByLabel('Since', { exact: true }).fill('2099-01-01T00:00')
  await expect(playback.getByText('No matching events in the selected window.', { exact: true })).toBeVisible()
  await expect(playback.getByRole('slider')).toBeDisabled()
  await playback.getByLabel('Until', { exact: true }).fill('2098-01-01T00:00')
  await expect(playback.getByRole('alert')).toContainText('Until must not precede Since.')
  await playback.getByLabel('Since', { exact: true }).fill('')
  await playback.getByLabel('Until', { exact: true }).fill('')
  await playback.getByRole('button', { name: 'Active cards only' }).click()
  await playback.getByRole('button', { name: 'Milestones only' }).click()
  await playback.getByLabel('Replay tag').selectOption('replay-window')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await playback.getByRole('button', { name: 'Copy replay link', exact: true }).click()
  await expect(playback.getByRole('status').filter({ hasText: 'Replay link copied' })).toBeVisible()
  const shared = await page.evaluate(() => navigator.clipboard.readText())
  expect(new URL(shared).searchParams.get('active')).toBe('0')
  await page.evaluate(() => localStorage.setItem('farming.kanban.view:/farming/api/kanban:replay', JSON.stringify({ activeOnly: true, milestonesOnly: true })))
  await page.goto(shared)
  await playback.getByRole('button', { name: 'Custom range' }).click()
  await expect(playback.getByRole('button', { name: 'Active cards only' })).toHaveAttribute('aria-pressed', 'false')
  await expect(playback.getByRole('button', { name: 'Milestones only' })).toHaveAttribute('aria-pressed', 'false')
  await expect(playback.getByRole('button', { name: '5×', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(playback.getByRole('button', { name: 'Card detail', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(playback.getByText(/Replay report/)).toHaveCount(0)
})

test('Kanban links isolate native and external cards across tabs without authorizing new sources', async ({ page }, info) => {
  await openFarming(page)
  const id = 'SOURCE-' + crypto.randomUUID()
  const item = await createNativeCard(page, { id, title: 'Native card', column: 'backlog' })
  const external = { ...item, title: 'External card' }
  const context = page.context()
  await context.route('**/service/api/v1/kanban/**', route => {
    expect(route.request().method()).toBe('GET')
    if (route.request().url().endsWith('/board')) return route.fulfill({ json: {
      columns: [{ key: 'backlog', label: 'Backlog', items: [external] }],
    } })
    return route.fulfill({ json: external })
  })
  await page.goto('/farming/kanban')
  const nativeLink = await page.getByRole('link', { name: id + ' · Native card' }).getAttribute('href')
  await connectSource(page, '/service/api/v1/kanban')
  const link = page.getByRole('link', { name: id + ' · External card' })
  const externalLink = await link.getAttribute('href')
  expect(nativeLink).not.toEqual(externalLink)
  const other = await context.newPage()
  try {
    await other.goto(nativeLink!)
    await expect(other.getByRole('heading', { name: 'Native card' })).toBeVisible()
    // An older bookmark still resolves to the configured external service.
    await other.goto('/farming/kanban?id=' + id)
    await expect(other.getByRole('heading', { name: 'External card' })).toBeVisible()
    await expect(other.getByRole('button', { name: 'Edit card', exact: true })).toHaveCount(0)
    await connectSource(other, '/farming/api/kanban')
    await expect(other.getByRole('button', { name: 'New card', exact: true })).toBeVisible()
    const mismatch = other.getByRole('alert').filter({ hasText: 'different source' })
    await other.goto(externalLink!)
    await expect(mismatch).toBeVisible()
    await expect(other.getByRole('heading', { name: 'Native card' })).toHaveCount(0)
    for (const theme of ['light', 'dark', 'paper']) {
      await other.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await other.locator('.kanban-surface').screenshot({ path: info.outputPath('source-mismatch-' + theme + '.png'), animations: 'disabled' })
    }
    const unknown: string[] = []
    await other.route('**/unconfigured/kanban/**', route => {
      unknown.push(route.request().url())
      return route.abort()
    })
    await other.goto('/farming/kanban?kanbanSource=%2Funconfigured%2Fkanban&id=' + id)
    await expect(mismatch).toBeVisible()
    expect(unknown).toEqual([])
    await other.getByRole('button', { name: 'Open global board' }).click()
    await expect(other.getByRole('link', { name: id + ' · Native card' })).toBeVisible()
    await link.click()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'External card' })).toBeVisible()
  } finally {
    await other.close()
  }
})

test('Chinese board title and menu render before the settings request resolves', async ({ page, workspaceRoot }, info) => {
  await openFarming(page)
  const project = workspaceRoot + '/garden'
  await mountBoardProject(page, project)
  await writeBoardHarness(project)
  const board = await page.request.put('/farming/api/kanban/boards/garden', {
    data: { expected_version: 0, projects: [project], harness: 'harness' },
  })
  expect(board.ok(), await board.text()).toBeTruthy()
  const settings = await page.request.post('/farming/api/settings', { data: { language: 'zh', appearance: 'paper' } })
  expect(settings.ok()).toBeTruthy()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/settings', async route => { await pending; await route.continue() })
  try {
    await page.goto('/farming/kanban?board=garden')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh')
    await expect(boardTrigger(page)).toHaveAccessibleName('garden 看板')
    await expect(page.getByRole('button', { name: '新建条目' })).toBeVisible()
    for (const width of [1440, 393]) {
      await page.setViewportSize({ width, height: 852 })
      expect(await boardTrigger(page).locator('.kanban-board-name').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await boardTrigger(page).click()
      await expect(page.getByRole('menuitem', { name: '看板设置' })).toBeVisible()
      await expect(page.getByRole('menuitemradio', { name: 'garden', exact: true })).toBeChecked()
      await expect(page.getByRole('menuitemradio', { name: 'garden · 项目', exact: true })).not.toBeChecked()
      await expect(page.getByRole('menu', { name: '选择看板' })).not.toContainText('project-')
      await page.screenshot({ path: info.outputPath('garden-' + width + '.png'), animations: 'disabled' })
      await page.getByRole('searchbox', { name: '搜索卡片' }).click()
      await expect(boardTrigger(page)).toHaveAttribute('aria-expanded', 'false')
    }
  } finally {
    release()
  }
})

test('Project boards isolate same-ID issues across selection and history', async ({ page, workspaceRoot }, info) => {
  await openFarming(page)
  const mount = await page.request.post('/farming/api/projects/mount', { data: { workspace: workspaceRoot } })
  expect(mount.ok(), await mount.text()).toBeTruthy()
  for (const key of ['studio', 'analytics']) {
    const root = workspaceRoot + '/' + key
    await mkdir(root)
    await writeFile(root + '/workflow.yaml', 'stages: [{ id: inspect, name: Inspect }]')
    await writeFile(root + '/prime.md', '# Welcome')
    await writeFile(root + '/inspect.md', '# Inspect')
    const endpoint = '/farming/api/kanban/boards/' + key
    const board = await page.request.put(endpoint, { data: { expected_version: 0, projects: [workspaceRoot], harness: key } })
    expect(board.ok(), await board.text()).toBeTruthy()
    const item = await page.request.put(endpoint + '/items/shot', { data: {
      expected_version: 0, item: { id: 'shot', title: key + ' sample', column: 'backlog' },
    } })
    expect(item.ok(), await item.text()).toBeTruthy()
  }
  await page.goto('/farming/kanban?board=studio')
  const picker = boardTrigger(page)
  await expect(picker).toHaveAccessibleName('studio board')
  await expect(page.getByRole('heading', { name: 'studio board' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Select board' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Source', exact: true })).toHaveCount(0)
  await expect(page.getByText('studio sample', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'shot · studio sample' })).toHaveAttribute('href', '/farming/kanban?board=studio&id=shot')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
    await page.screenshot({ path: info.outputPath('boards-' + theme + '.png'), animations: 'disabled' })
  }
  await picker.press('ArrowDown')
  await expect(page.getByRole('menuitemradio', { name: 'studio' })).toBeChecked()
  await expect(page.getByRole('menuitemradio', { name: 'studio' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitem', { name: 'Kanban settings' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  await picker.click()
  const analytics = page.getByRole('menuitemradio', { name: 'analytics' })
  await expect(analytics).toBeVisible()
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
    await page.screenshot({ path: info.outputPath('board-menu-' + theme + '.png'), animations: 'disabled' })
  }
  await analytics.click()
  await expect(picker).toHaveAccessibleName('analytics board')
  await expect(page.getByText('analytics sample', { exact: true })).toBeVisible()
  await expect(page.getByText('studio sample', { exact: true })).toHaveCount(0)
  await page.goBack()
  await expect(picker).toHaveAccessibleName('studio board')
  await expect(page.getByText('studio sample', { exact: true })).toBeVisible()

  // Desktop Back may bypass a busy modal. A successful late PUT must not open
  // the other board's same-ID card or add a new history entry.
  const existing = await page.request.put('/farming/api/kanban/boards/studio/items/late', {
    data: { expected_version: 0, item: { id: 'late', title: 'Original studio card', column: 'backlog' } },
  })
  expect(existing.ok(), await existing.text()).toBeTruthy()
  await picker.click()
  await analytics.click()
  const endpoint = '/farming/api/kanban/boards/analytics/items/late'
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let committed!: () => void
  const ready = new Promise<void>(resolve => { committed = resolve })
  await page.route('**' + endpoint, async route => {
    const response = await route.fetch()
    committed()
    await gate
    await route.fulfill({ response })
  })
  const completed = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'PUT')
  try {
    await page.getByRole('button', { name: 'New card', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'New card' })
    await dialog.getByLabel('Card ID').fill('late')
    await dialog.getByLabel('Title', { exact: true }).fill('Analytics card')
    await dialog.getByRole('button', { name: 'Create card' }).click()
    await ready
    await page.goBack()
    await expect(picker).toHaveAccessibleName('studio board')
    await expect(page.getByRole('link', { name: 'late · Original studio card' })).toBeVisible()
  } finally {
    release()
  }
  const response = await completed
  expect(response.ok(), await response.text()).toBeTruthy()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(page).toHaveURL(/\/kanban\?board=studio$/)
  await page.goForward()
  await expect(picker).toHaveAccessibleName('analytics board')
  await expect(page.getByRole('link', { name: 'late · Analytics card' })).toBeVisible()
})

async function mountBoardProject(page: Page, path: string) {
  await mkdir(path, { recursive: true })
  const mount = await page.request.post('/farming/api/projects/mount', { data: { workspace: path } })
  expect(mount.ok(), await mount.text()).toBeTruthy()
}

async function writeBoardHarness(project: string) {
  const root = project + '/harness'
  await mkdir(root)
  await writeFile(root + '/workflow.yaml', 'stages: [{ id: inspect, name: Inspect, reviews: [continuity, lighting] }]')
  await writeFile(root + '/prime.md', '# Film')
  await writeFile(root + '/inspect.md', '# Inspect')
}

test('Project boards bind a Harness and reconcile membership writes without replay', async ({ page, workspaceRoot }, info) => {
  await openFarming(page)
  const project = workspaceRoot + '/film'
  const other = workspaceRoot + '/assets'
  await mountBoardProject(page, project)
  await mountBoardProject(page, other)
  await writeBoardHarness(project)
  await page.goto('/farming/kanban')
  const dialog = page.getByRole('dialog')
  await openBoardSettings(page)
  await dialog.getByRole('button', { name: 'New board' }).click()
  await dialog.getByLabel('Harness project').selectOption(other)
  await expect(dialog.getByLabel('Board ID')).toHaveValue('assets')
  await expect(dialog.getByLabel('Board name')).toHaveValue('assets')
  await dialog.getByLabel('Harness project').selectOption(project)
  await expect(dialog.getByLabel('Board ID')).toHaveValue('film')
  const member = dialog.getByRole('checkbox', { name: other })
  await member.check()
  await dialog.getByLabel('Harness directory').fill('missing')
  await dialog.getByRole('button', { name: 'Create board' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(member).toBeChecked()
  await dialog.getByLabel('Harness directory').fill('harness')
  await dialog.getByRole('button', { name: 'Create board' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(boardTrigger(page)).toHaveAccessibleName('film board')
  const endpoint = '/farming/api/kanban/boards/film'
  await openBoardSettings(page)
  await expect(dialog).toContainText(project)
  await expect(dialog).toContainText(other)
  await dialog.getByRole('button', { name: 'Edit projects' }).click()
  await member.uncheck()
  const changed = await page.request.put(endpoint, { data: { projects: [project], harness: 'harness', expected_version: 1 } })
  expect(changed.ok(), await changed.text()).toBeTruthy()
  const save = dialog.getByRole('button', { name: 'Save projects' })
  await save.click()
  await expect(save).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('Board changed')
  await dialog.getByRole('button', { name: 'Reload boards' }).click()
  await dialog.getByRole('button', { name: 'Edit projects' }).click()
  await expect(member).not.toBeChecked()
  await member.check()
  let writes = 0
  await page.route('**/api/kanban/boards/film', async route => {
    writes++
    const response = await route.fetch()
    expect(response.ok()).toBeTruthy()
    await route.abort('failed')
  })
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('Save result unknown')
  await expect(save).toBeDisabled()
  await dialog.getByRole('button', { name: 'Reload boards' }).click()
  await expect(dialog).toContainText(other)
  expect(writes).toBe(1)
  await page.keyboard.press('Escape')
  await expect(boardTrigger(page)).toBeFocused()

  await openBoardSettings(page)
  await dialog.getByRole('button', { name: 'New board' }).click()
  await dialog.getByLabel('Board name').fill('短片 Trailer')
  await dialog.getByLabel('Board ID').fill('trailer')
  await dialog.getByLabel('Harness project').selectOption(project)
  await expect(dialog.getByLabel('Board ID')).toHaveValue('trailer')
  await expect(dialog.getByLabel('Board name')).toHaveValue('短片 Trailer')
  await expect(dialog.getByText(project, { exact: true })).toBeVisible()
  await member.check()
  for (const [width, height] of [[1440, 900], [393, 852]] as const) {
    await page.setViewportSize({ width, height })
    await expect(dialog).toBeVisible()
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await dialog.screenshot({ path: info.outputPath('project-settings-' + theme + '-' + width + '.png'), animations: 'disabled' })
    }
  }
})

test('read-only Kanban shares retain a project board, its selected issue and private preferences', async ({ page, browser, workspaceRoot }) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1', 'Requires the authenticated Kanban acceptance lane')
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  const project = workspaceRoot + '/film'
  await mountBoardProject(page, project)
  await writeBoardHarness(project)
  const endpoint = '/farming/api/kanban/boards/guest'
  const binding = { expected_version: 0, projects: [project], harness: 'harness' }
  const board = await page.request.put(endpoint, { data: binding })
  expect(board.ok(), await board.text()).toBeTruthy()
  const item = await page.request.put(endpoint + '/items/trailer', { data: {
    expected_version: 0, item: { id: 'trailer', title: 'Review the trailer', column: 'backlog' },
  } })
  expect(item.ok(), await item.text()).toBeTruthy()
  await page.goto('/farming/kanban?board=guest&id=trailer')
  await expect(page.getByRole('heading', { name: 'Review the trailer' })).toBeVisible()
  await page.getByTestId('code-share-button').click()
  await expect(page.getByTestId('code-share-read-only-url')).not.toHaveValue('')
  const share = await page.getByTestId('code-share-read-only-url').inputValue()
  const reader = await browser.newContext()
  try {
    const guest = await reader.newPage()
    await guest.goto(share)
    await expect(guest.getByTestId('code-read-only-share-banner')).toBeVisible()
    await expect(guest.getByRole('heading', { name: 'Review the trailer' })).toBeVisible()
    await expect(boardTrigger(guest)).toHaveAccessibleName('guest board')
    const result = await guest.request.get('/farming/api/kanban/boards')
    expect(await result.text()).not.toContain(workspaceRoot)
    await openBoardSettings(guest)
    await expect(guest.getByRole('dialog')).toBeVisible()
    await expect(guest.getByRole('button', { name: 'New board' })).toHaveCount(0)
    await expect(guest.getByRole('button', { name: 'Edit projects' })).toHaveCount(0)
    await guest.keyboard.press('Escape')
    const denied = await guest.request.put(endpoint, { data: { ...binding, expected_version: 1 } })
    expect(denied.status()).toBe(403)
    await guest.getByRole('button', { name: 'Mute for me', exact: true }).click()
    await guest.getByRole('button', { name: 'Unmute for me', exact: true }).waitFor()
    await guest.reload()
    await expect(guest.getByRole('button', { name: 'Unmute for me', exact: true })).toBeVisible()
    const owner = await page.request.get(endpoint + '/items/trailer')
    expect(kanbanDetail.parse(await owner.json()).muted).not.toBe(true)
  } finally {
    await reader.close()
  }
})

test('Project boards use manual Issue prefixes, project documents and optional author steps', async ({ page, workspaceRoot }, info) => {
  // Keep the entire modal and article inside the scrolling workspace for captures.
  await page.setViewportSize({ width: 1440, height: 1200 })
  await openFarming(page)
  const project = workspaceRoot + '/studio'
  await mountBoardProject(page, project)
  await writeBoardHarness(project)
  await writeFile(project + '/harness/publish.md', '# Publish')
  await writeFile(project + '/harness/motion.md', '# Motion')
  await writeFile(project + '/harness/workflow.yaml', `issue_types:
  - id: asset
    name: Core asset
    prefix: ASSET
    stages:
      - id: inspect
        name: Research
        substeps:
          - {id: notes, name: 'Light & texture', document: reference_notes}
          - {id: extra, name: Extra angles, required: false}
      - {id: publish, name: Publish}
  - id: shot
    name: Camera shot
    prefix: SHOT
    stages:
      - id: motion
        name: Motion
        substeps: [{id: timing, name: Timing sheet, document: timing_sheet}]
`)
  const endpoint = '/farming/api/kanban/boards/production'
  const binding = await page.request.put(endpoint, { data: { expected_version: 0, projects: [project], harness: 'harness' } })
  expect(binding.ok(), await binding.text()).toBeTruthy()
  await page.goto('/farming/kanban?board=production')
  const dialog = page.getByRole('dialog')
  const create = page.getByRole('button', { name: 'New card', exact: true })
  const id = dialog.getByLabel('Card ID')
  const title = dialog.getByLabel('Title', { exact: true })
  async function capture(name: string, target: ReturnType<typeof page.locator>) {
    await expect(target).toBeInViewport({ ratio: 0.99 })
    expect(await target.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true)
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await target.screenshot({ path: info.outputPath('issue-types-' + name + '-' + theme + '.png'), animations: 'disabled' })
    }
  }
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  await page.route('**' + endpoint + '/prime', async route => { await ready; await route.continue() }, { times: 1 })
  try {
    await create.click()
    await expect(id).toHaveValue('')
    await id.fill('ASSET-7')
    await title.fill('Pollen basket')
  } finally { release() }
  await expect(id).toHaveAccessibleDescription(/Core asset \(ASSET-.*Camera shot \(SHOT-/)
  await expect(id).toHaveValue('ASSET-7')
  await expect(title).toHaveValue('Pollen basket')
  await capture('create', dialog)
  await dialog.getByRole('button', { name: 'Create card' }).click()
  await expect(page.getByRole('heading', { name: 'Pollen basket' })).toBeVisible()
  await expect(page.getByText('Core asset', { exact: true })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Timing sheet' })).toHaveCount(0)
  const claim = await page.request.post(endpoint + '/items/ASSET-7/actions', { data: {
    expected_version: 1, action: { op: 'claim', actor: 'artist', role: 'author' },
  } })
  expect(claim.ok(), await claim.text()).toBeTruthy()
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  const stage = page.getByRole('button', { name: 'Research · current', exact: true })
  await expect(stage).toBeVisible()
  const update = page.getByRole('button', { name: 'Update stage or substep', exact: true })
  await update.click()
  const step = dialog.getByLabel('Workflow substep')
  await expect(step.locator('[value="extra"]')).toContainText('Optional')
  await step.selectOption('extra')
  await expect(dialog.getByLabel('Substep status').locator('option')).toHaveText(['pending', 'current', 'done', 'gap'])
  await step.selectOption('notes')
  await dialog.getByRole('button', { name: 'Edit Light & texture' }).click()
  const editor = page.getByLabel('Light & texture (Markdown)')
  await editor.fill('Soft highlights')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('tab', { name: 'Light & texture (v1)' })).toBeVisible()
  await page.getByRole('button', { name: 'Update Light & texture' }).click()
  await expect(editor).toHaveValue('Soft highlights')
  await editor.fill('Soft highlights with pollen grains')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('tab', { name: 'Light & texture (v2)' })).toHaveAttribute('aria-selected', 'true')
  if (await stage.getAttribute('aria-expanded') === 'false') await stage.click()
  await expect(page.locator('.kb-refine-head-tag')).toContainText('1/1 required steps complete')
  await expect(page.locator('.kb-refine-dim').filter({ hasText: 'Extra angles' })).toContainText('Optional')
  await capture('documents', page.locator('.kanban-detail'))
  await page.getByRole('button', { name: 'Card revisions', exact: true }).click()
  await dialog.getByText('Light & texture · 2 revisions').click()
  await dialog.getByRole('button', { name: 'Compare previous document' }).click()
  await expect(dialog.locator('details .kanban-revision-snapshot')).toContainText('+Soft highlights with pollen grains')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await update.click()
  await dialog.getByLabel('Workflow stage').selectOption('publish')
  await dialog.getByLabel('Reason').fill('Research complete')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Research · done', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Update Light & texture' })).toHaveCount(0)
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await create.click()
  await id.fill('SHOT-7')
  await title.fill('Takeoff')
  await dialog.getByRole('button', { name: 'Create card' }).click()
  await expect(page.getByRole('tab', { name: 'Timing sheet' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Light & texture' })).toHaveCount(0)
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await expect(page.getByRole('link', { name: 'SHOT-7 · Takeoff' })).toContainText('Camera shot')
  await expect(page.getByRole('link', { name: 'ASSET-7 · Pollen basket' })).toContainText('Core asset')
  await page.setViewportSize({ width: 1440, height: 800 })
  await capture('board', page.locator('.kanban-surface'))
})

test('Project boards show a submitted revision and the independent reviews still due', async ({ page, workspaceRoot }, info) => {
  await openFarming(page)
  const project = workspaceRoot + '/review'
  await mountBoardProject(page, project)
  await writeBoardHarness(project)
  await writeFile(project + '/harness/workflow.yaml',
    'stages: [{ id: inspect, name: Inspect, substeps: [{ id: brief, name: Brief, document: design }], reviews: [continuity, lighting] }]')
  const endpoint = '/farming/api/kanban/boards/screening'
  const bind = await page.request.put(endpoint, { data: { expected_version: 0, projects: [project], harness: 'harness' } })
  expect(bind.ok(), await bind.text()).toBeTruthy()
  const card = endpoint + '/items/trailer'
  const result = await page.request.put(card, { data: { expected_version: 0, item: {
    id: 'trailer', title: 'Studio review', column: 'backlog',
  } } })
  expect(result.ok(), await result.text()).toBeTruthy()
  const claimed = await page.request.post(card + '/actions', { data: {
    expected_version: 1, action: { op: 'claim', actor: 'editor', role: 'author' },
  } })
  expect(claimed.ok(), await claimed.text()).toBeTruthy()
  await page.goto('/farming/kanban?board=screening&id=trailer')
  await page.getByRole('button', { name: 'Update stage or substep', exact: true }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Workflow substep').selectOption('brief')
  await expect(form.getByLabel('Substep status').locator('option')).toHaveText(['pending', 'current', 'gap'])
  await expect(form.getByLabel('Workflow substep').locator('[value="continuity"]')).toHaveJSProperty('disabled', true)
  await form.getByRole('button', { name: 'Edit Design' }).click()
  await page.getByLabel('Design (Markdown)').fill('Respect the lighting of the previous shot.')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('tab', { name: 'Design (v1)' })).toBeVisible()
  const operations = [
    { op: 'submit', actor: 'editor', ref: 'edit-v4' },
    { op: 'claim', actor: 'reviewer-a', role: 'reviewer', focus: 'continuity' },
    { op: 'review', actor: 'reviewer-a', slot: 'continuity', ref: 'edit-v4', verdict: 'pass', reason: 'Matches previous shot' },
  ]
  for (const [i, action] of operations.entries()) {
    const saved = await page.request.post(card + '/actions', { data: { expected_version: i + 3, action } })
    expect(saved.ok(), await saved.text()).toBeTruthy()
  }
  await page.goto('/farming/kanban?board=screening&id=trailer')
  const stage = page.getByRole('button', { name: 'Inspect · current', exact: true })
  await expect(stage).toBeVisible()
  if (await stage.getAttribute('aria-expanded') === 'false') await stage.click()
  const details = page.locator('.kb-stage-zone')
  await expect(details).toContainText('Revision edit-v4')
  await expect(details.locator('.kb-refine-dim.is-done').filter({ hasText: 'continuity' })).toContainText('reviewer-a · Matches previous shot')
  await expect(details.locator('.kb-refine-dim.is-pending')).toContainText('lighting')
  await expect(page.getByRole('tab', { name: 'Reviews (1)', exact: true })).toBeVisible()
  for (const [width, height] of [[1440, 900], [393, 852]] as const) {
    await page.setViewportSize({ width, height })
    await expect(details).toBeVisible()
    for (const theme of ['light', 'dark', 'paper']) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
      await details.locator('..').screenshot({ path: info.outputPath('stage-' + theme + '-' + width + '.png'), animations: 'disabled' })
    }
    expect(await details.locator('.kb-refine-dim').evaluateAll(cards =>
      cards.every(card => card.scrollWidth <= card.clientWidth + 1))).toBe(true)
    expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
})

test.describe('Touch project boards', () => {
  test.use({ hasTouch: true, viewport: { width: 393, height: 852 } })

  test('Back during binding keeps the form until the server confirms the board', async ({ page, workspaceRoot }) => {
    await openFarming(page)
    const project = workspaceRoot + '/花园'
    await mountBoardProject(page, project)
    await writeBoardHarness(project)
    await page.goto('/farming/kanban')
    const armed = () => page.evaluate(() => Boolean(history.state?.__farmingInteractionGuard))
    await openBoardSettings(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'New board' }).click()
    await dialog.getByLabel('Harness project').selectOption(project)
    await expect(dialog.getByLabel('Board name')).toHaveValue('花园')
    await expect(dialog.getByLabel('Board ID')).toHaveValue(/^board-[a-z0-9-]+$/)
    await dialog.getByLabel('Board ID').fill('shorts')
    await expect.poll(armed).toBe(true)
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/kanban/boards/shorts', async route => {
      await pending
      await route.continue()
    })
    try {
      await dialog.getByRole('button', { name: 'Create board' }).click()
      await expect(dialog).toHaveAttribute('aria-busy', 'true')
      await page.goBack()
      await expect.poll(armed).toBe(true)
      await expect(dialog).toHaveAttribute('aria-busy', 'true')
    } finally {
      release()
    }
    await expect(dialog).toHaveCount(0)
    await expect.poll(armed).toBe(false)
    await expect(boardTrigger(page)).toHaveAccessibleName('花园 board')
    await expect(page).toHaveURL(/\/kanban\?board=shorts$/)
  })
})

test('the board button follows the selected Project, even after explicitly opening the global board', async ({ page, workspaceRoot }, info) => {
  await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
  const workspaces = [workspaceRoot + '/动画工作室', workspaceRoot + '/声音工作室']
  const agents: string[] = []
  const ids: string[] = []
  const issue = 'test-' + crypto.randomUUID()
  try {
    for (const workspace of workspaces) {
      await mountBoardProject(page, workspace)
      const response = await page.request.post('/farming/api/control/agents', { data: {
        command: 'codex', workspace, agentRuntimeMode: 'chat', customTitle: '制作复古片头',
      } })
      expect(response.ok(), await response.text()).toBeTruthy()
      const { agentId } = await response.json() as { agentId: string }
      agents.push(agentId)
      const registry = await page.request.get('/farming/api/kanban/boards?agent=' + agentId)
      const { projectBoards } = await registry.json() as { projectBoards: { id: string; name: string }[] }
      expect(projectBoards).toHaveLength(1)
      const { id, name } = projectBoards[0]!
      ids.push(id)
      const item = await page.request.put('/farming/api/kanban/boards/' + id + '/items/' + issue, { data: {
        expected_version: 0, item: { id: issue, title: name + '交付', column: 'backlog' },
      } })
      expect(item.status(), await item.text()).toBe(201)
    }
    expect(ids[0]).not.toBe(ids[1])
    await createNativeCard(page, { id: issue, title: '全局跟进', column: 'backlog' })
    await openFarming(page)
    const read: string[] = []
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.endsWith('/board')) read.push(path)
    })
    const open = async (index: number, name: string) => {
      await page.locator('[data-testid="code-agent-row"][data-agent-id="' + agents[index] + '"]').click()
      await page.getByTestId('code-nav-kanban').click()
      await expect(boardTrigger(page)).toHaveAccessibleName(name + ' 看板')
      await expect(page).toHaveURL(url => url.searchParams.get('board') === ids[index])
      await expect(page.getByRole('link', { name: issue + ' · ' + name + '交付' })).toBeVisible()
      await expect(page.getByText('全局跟进', { exact: true })).toHaveCount(0)
    }
    await open(0, '动画工作室')
    expect(read).not.toContain('/farming/api/kanban/board')
    await boardTrigger(page).click()
    await page.getByRole('menuitemradio', { name: '全局看板' }).click()
    await expect(page.getByText('全局跟进', { exact: true })).toBeVisible()
    read.length = 0
    await open(1, '声音工作室')
    await expect(page.getByText('动画工作室交付', { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(boardTrigger(page)).toHaveAccessibleName('声音工作室 看板')
    await open(0, '动画工作室')
    expect(read).not.toContain('/farming/api/kanban/board')
    await page.screenshot({ path: info.outputPath('project-board.png') })

    // A display name is independent of the directory and board identity.
    const title = page.getByTestId('code-project-title').filter({ hasText: '动画工作室' })
    await title.click({ button: 'right' })
    await page.getByTestId('code-project-context-menu').getByRole('menuitem', { name: '重命名项目' }).click()
    const input = page.getByTestId('code-rename-input')
    await input.fill('片头设计')
    await input.press('Enter')
    await expect(page.getByTestId('code-project-title').filter({ hasText: '片头设计' })).toBeVisible()
    await page.reload()
    await expect(boardTrigger(page)).toHaveAccessibleName('片头设计 看板')
    await expect(page).toHaveURL(url => url.searchParams.get('board') === ids[0])
    await expect(page.getByRole('link', { name: issue + ' · 动画工作室交付' })).toBeVisible()
    await boardTrigger(page).click()
    await page.getByRole('menuitem', { name: '看板设置' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '新建看板' }).click()
    await expect(dialog.getByLabel('看板名称')).toHaveValue('片头设计')
  } finally {
    for (const id of agents) await page.request.delete('/farming/api/control/agents/' + id + '?recordHistory=0')
  }
})
