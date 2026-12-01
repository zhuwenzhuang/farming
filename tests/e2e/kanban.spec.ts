import { expect, openFarming, test } from './fixtures'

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
    await expect(page.getByRole('heading', { name: 'Agent Kanban', exact: true })).toBeVisible()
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
    [{ id: 'PERF-11', title: 'Batch writes to the build cache', outcome_label: 'Resolved', impact_metric: 'Elapsed time −18%' }],
  ]
  const columns = ['Backlog', 'Doing', 'Review', 'Done'].map((label, i) => ({
    key: label.toLowerCase(), label, items: items[i],
  }))
  let fail = false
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
      ...item, column: 'review', stage_budget: { ...item.stage_budget, done_count: stages.length, total_turns: 21 }, summary: 'Run the startup benchmark', docs: { test_report: { body_md: '| Run | Time |\n| --- | --- |\n| Q29/1 | -2.16s |' } },
      external_links: [{ kind: 'CR', ref: 'main 18', url: 'https://example.org/main/18' },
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
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByLabel('Same-origin Kanban API path').fill('/service/api/v1/kanban')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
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
  await expect(page).toHaveURL(/\/kanban$/)
  await building.getByRole('button', { name: 'Close substeps' }).click()
  await expect(building.locator('.kb-rstep-inline')).toHaveText('✓Spec')
  await expect(building.locator('.kb-rstep-inline')).toHaveAttribute('title', 'Specification')
  const initialViewport = page.viewportSize()!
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
    await page.locator('.kanban-stage-fold > summary').click()
    await expect(page.getByRole('button', { name: /Implementation · done/ })).toContainText('Implementation')
    await page.getByRole('button', { name: /Implementation · done/ }).click()
    await expect(page.locator('.kb-refine-grid')).toContainText('Recheck reconnect behavior')
    await expect(page.locator('.kb-refine-grid')).toContainText('Reviewer')
    await page.getByRole('button', { name: 'Close substeps' }).click()
    await expect(page.locator('.kb-refine-expand')).toHaveCount(0)
    await page.getByRole('tab', { name: 'Test report' }).click()
    await expect(page.getByRole('cell', { name: '-2.16s' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Artifacts (2)' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'CR · tests 9' })).toHaveAttribute('href', 'https://example.org/tests/9')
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
  await page.getByRole('combobox', { name: 'Filter cards' }).selectOption('all')
  await page.getByRole('searchbox').fill('Alex')
  await card.click()
  await expect(page).toHaveURL(/\/farming\/kanban\?id=PERF-14$/)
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
  await expect(run(['claim', archivedId, '--agent-id', 'writer'])).rejects.toThrow('Reopen the item')
  const next = JSON.parse((await run(['claim', '--next', '--agent-id', 'writer'])).stdout)
  expect(next.id).toBe(fromUI)
  expect(JSON.parse((await run(['ready'])).stdout)).toEqual([])
  await run(['doc', fromUI, '--type', 'design', '--body', 'First design', '--agent-id', 'writer'])
  await run(['doc', fromUI, '--type', 'design', '--body', 'Refined design', '--agent-id', 'writer'])
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('tab', { name: 'Design (v2)', exact: true }).click()
  await expect(page.getByText('Refined design', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Update Design' }).click()
  const draft = page.getByRole('textbox', { name: 'Design (Markdown)' })
  await expect(draft).toHaveValue('Refined design')
  await draft.fill('Design saved in the browser')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('alert')).toContainText('claimed by another agent')
  await expect(draft).toHaveValue('Design saved in the browser')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await run(['release', fromUI, '--agent-id', 'writer'])
  await page.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.getByRole('tab', { name: 'Design (v2)' }).click()
  await page.getByRole('button', { name: 'Update Design' }).click()
  await draft.fill('Design saved in the browser')
  await page.getByRole('button', { name: 'Save new version' }).click()
  await expect(page.getByRole('tab', { name: 'Design (v3)' })).toHaveAttribute('aria-selected', 'true')
  expect(JSON.parse((await run(['show', fromUI])).stdout).docs.design).toMatchObject({ version: 3, body_md: 'Design saved in the browser' })
  await expect(page.getByRole('table', { name: 'Stage progress, turns and tokens' })).toBeVisible()
  await page.getByRole('tab', { name: /System changes/ }).click()
  await expect(page.locator('.kb-tl-sys-row')).not.toHaveCount(0)
  await run(['claim', fromUI, '--agent-id', 'writer'])
  await run(['claim', fromUI, '--agent-id', 'reviewer', '--role', 'reviewer'])
  await expect(run(['stage', fromUI, 'implement', '--agent-id', 'reviewer', '--reason', 'Start implementation'])).rejects.toThrow('claimed by another agent')
  const advanced = JSON.parse((await run(['stage', fromUI, 'implement', '--reason', 'Design approved', '--agent-id', 'writer'])).stdout)
  expect(advanced.stage_budget).toMatchObject({ current_stage: 'implement', done_count: 1 })

  await page.getByRole('button', { name: /← Kanban/ }).click()
  const directoryPage = JSON.parse((await run(['agents'])).stdout)
  expect(directoryPage.agents).toEqual(expect.arrayContaining([expect.objectContaining({ agent_id: 'reviewer', role: 'reviewer' })]))
  const profile = JSON.parse((await run(['agents', 'writer'])).stdout)
  expect(profile).toMatchObject({ agent_id: 'writer', record_count: 2, issue_ids: [fromUI] })
  await page.getByRole('button', { name: 'Agents', exact: true }).click()
  const directory = page.getByRole('dialog', { name: 'Agent contributions' })
  await directory.getByRole('button', { name: /writer/ }).click()
  await expect(directory.getByRole('heading', { name: 'writer', exact: true })).toBeVisible()
  await expect(directory).toContainText('2 records')
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((b, t) => { b.dataset.appearance = t }, theme)
    await directory.screenshot({ path: info.outputPath('kanban-agent-' + theme + '.png') })
  }
  await directory.getByRole('link', { name: fromUI, exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Created in the browser' })).toBeVisible()
  await page.getByRole('button', { name: /← Kanban/ }).click()
  await page.getByRole('button', { name: /▶ Replay/ }).click()
  const recorded = JSON.parse((await run(['replay'])).stdout)
  expect(recorded.events.at(-1)).toMatchObject({ id: fromUI, action: 'stage', actor: 'writer' })
  expect(JSON.stringify(recorded)).not.toContain('Refined design')
  const playback = page.getByRole('region', { name: 'Replay timeline' })
  const slider = playback.getByRole('slider')
  await expect(slider).toHaveValue('0')
  await playback.getByTitle('Next frame').click()
  await expect(slider).toHaveValue('1')
  await playback.getByTitle('Play / Pause (Space)').click()
  await expect(playback.getByRole('button', { name: /Pause/ })).toBeVisible()
  await expect.poll(() => slider.inputValue()).not.toBe('1')
  await playback.getByTitle('Play / Pause (Space)').click()
  await slider.focus()
  await slider.press('End')
  await slider.blur()
  const flow = playback.getByRole('region', { name: 'Stage flow' })
  await expect(flow.locator('.kb-st-name')).toHaveText(['Backlog', 'Design', 'Impl', 'Verify', 'Review', 'Done'])
  const station = flow.locator('[data-station="stage:implement"]')
  await expect(station.locator('.kb-st-head')).toHaveAttribute('title', 'Implementation')
  const flowCard = station.getByRole('link', { name: fromUI + ' · Created in the browser', exact: true })
  await expect(flowCard).toContainText('writer')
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
