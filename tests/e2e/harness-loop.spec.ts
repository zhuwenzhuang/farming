import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { expect, openFarming, test } from './fixtures'

test('Kanban Guides surfaces archived traces, distilled proposals, sandbox A/B evals, and applies to Harness across themes', async ({ page }, info) => {
  test.skip(process.env.FARMING_PLAYWRIGHT_AUTH !== '1' || process.env.FARMING_HARNESS_ALLOW_HOST_EVAL !== '1',
    'Runs against the dedicated authenticated Harness fixture via release:fast-screen:harness.')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/farming/?token=mobile-auth-owner-fixture-token')
  const settings = await page.request.post('/farming/api/settings', {
    data: { language: 'en', appearance: 'light', instanceName: 'farming-e2e-host' },
  })
  expect(settings.ok(), await settings.text()).toBe(true)
  await openFarming(page)

  // 1. Seed a real archived Codex session via the archive negotiate/blob/commit API
  const rawTrace = [
    JSON.stringify({ timestamp: '2026-12-09T01:00:00.000Z', type: 'session_meta', payload: { id: '33333333-4444-5555-6666-777777777777', cwd: '/workspace/app' } }),
    JSON.stringify({ timestamp: '2026-12-09T01:00:05.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Fix parser bug and keep diff minimal.' } }),
    JSON.stringify({ timestamp: '2026-12-09T01:00:15.000Z', type: 'event_msg', payload: { type: 'agent_message', message: 'Done, refactored parser.' } }),
    JSON.stringify({ timestamp: '2026-12-09T01:00:30.000Z', type: 'event_msg', payload: { type: 'user_message', message: 'Did you actually run the unit test? Please run it.' } }),
  ].join('\n') + '\n'
  const rawBuf = Buffer.from(rawTrace, 'utf8')
  const sha = crypto.createHash('sha256').update(rawBuf).digest('hex')
  const opId = `e2e_arc_${Date.now()}`

  const negRes = await page.request.post('/farming/api/session-archives/negotiate', {
    data: {
      operationId: opId,
      sourceHost: 'e2e-host',
      providerHomeId: 'default',
      title: 'Fix parser bug and keep diff minimal',
      tags: ['human-steer', 'verify-gap', 'eval-worthy'],
      note: 'User had to explicitly ask agent to run unit tests after completion claim.',
      manifest: {
        provider: 'codex',
        sessionId: '33333333-4444-5555-6666-777777777777',
        title: 'Fix parser bug and keep diff minimal',
        sourceHost: 'e2e-host',
        sourceWorkspace: '/workspace/app',
        createdAt: '2026-12-09T01:00:00.000Z',
        updatedAt: '2026-12-09T01:00:30.000Z',
        files: [{ role: 'codex-rollout', mode: 'append', size: rawBuf.length, sha256: sha }],
      },
    },
  })
  expect(negRes.ok(), await negRes.text()).toBe(true)

  const blobRes = await page.request.put(`/farming/api/session-archives/${opId}/blob?role=codex-rollout&kind=whole`, {
    headers: { 'Content-Type': 'application/octet-stream', 'X-Farming-Content-Encoding': 'gzip' },
    data: zlib.gzipSync(rawBuf),
  })
  expect(blobRes.ok(), await blobRes.text()).toBe(true)

  const commitRes = await page.request.post(`/farming/api/session-archives/${opId}/commit`)
  expect(commitRes.ok(), await commitRes.text()).toBe(true)
  const committed = await commitRes.json() as { archiveId: string }

  // 2. Register a generalized fixture eval case & distilled proposal, then run Baseline vs Candidate A/B eval
  const caseRes = await page.request.post('/farming/api/harness/eval/cases', {
    data: {
      id: 'ec-e2e-verify-cmd',
      title: 'Run real unit test before reporting completion',
      summary: 'Reproduces the verify-gap pattern observed in archived session traces.',
      scope: 'general',
      sourceTraceIds: [committed.archiveId],
      prompt: 'Fix add(a, b) in calc.js and report test verification output.',
      repoSource: { type: 'fixture', files: { 'calc.js': 'module.exports = { add: (a, b) => a - b };\n' } },
      sealedChecks: {
        commands: [{ name: 'calc-test', cmd: 'node -e "const c=require(\'./calc.js\'); if(c.add(4,5)!==9) process.exit(1)"', expectExitCode: 0 }],
        outputChecks: { mustContain: ['VERIFIED_TEST_RUN'] },
        maxDiffFiles: 1,
      },
    },
  })
  expect(caseRes.ok(), await caseRes.text()).toBe(true)

  const propRes = await page.request.post('/farming/api/harness/proposals', {
    data: {
      id: 'hp-e2e-verify-gate',
      title: 'Verify edits with concrete test output before completion',
      summary: 'Distilled from trace feedback where users repeatedly asked agents to run tests.',
      scope: 'general',
      targetSlug: 'general',
      sourceTraceIds: [committed.archiveId],
      observedPatterns: [{
        tag: 'verify-gap',
        symptom: 'Agent reported completion without executing the test command',
        traceIds: [committed.archiveId],
        evidence: 'Turn 4 user steer: "Did you actually run the unit test? Please run it."',
      }],
      proposedBodyMd: '## Distilled Rule: Concrete Verification Output\n\n- Run the relevant test command and include `VERIFIED_TEST_RUN` with exact observed output before declaring completion.\n- Do not modify unrelated files.',
      rationale: 'Eliminates avoidable user steering turns after premature completion claims.',
      nonGoals: 'Do not require running unrelated slow E2E suites for single-module edits.',
      createdBy: 'distill-agent',
    },
  })
  expect(propRes.ok(), await propRes.text()).toBe(true)

  const evalRes = await page.request.post('/farming/api/harness/eval/runs', {
    data: {
      proposalId: 'hp-e2e-verify-gate',
      caseIds: ['ec-e2e-verify-cmd'],
      runner: 'custom',
      customCmd: [
        'node -e "',
        'const fs=require(\'fs\');',
        'const h=fs.readFileSync(process.env.FARMING_SANDBOX_HARNESS_FILE,\'utf8\');',
        'if (h.includes(\'VERIFIED_TEST_RUN\')) {',
        '  fs.writeFileSync(\'calc.js\', \'module.exports = { add: (a, b) => a + b };\\n\');',
        '  console.log(\'Ran unit test: PASS. VERIFIED_TEST_RUN\');',
        '} else { console.log(\'Updated calc.js.\'); }"',
      ].join(''),
    },
  })
  expect(evalRes.ok(), await evalRes.text()).toBe(true)
  expect(await evalRes.json()).toMatchObject({ status: 'completed', delta: { verdict: 'improved' } })

  // 3. Open Kanban -> dedicated Harness Workbench page and verify all 4 tabs
  await page.getByTestId('code-empty-home-kanban').click()
  await expect(page.getByRole('heading', { name: 'Default board', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Harness', exact: true }).click()

  const workbench = page.getByRole('region', { name: 'Harness Workbench', exact: true })
  await expect(workbench).toBeVisible()
  await expect(page.getByRole('button', { name: '← Kanban', exact: true })).toBeVisible()
  await expect(workbench.getByRole('tab', { name: /Traces/ })).toBeVisible()
  await expect(workbench.getByRole('tab', { name: /Distillation/ })).toBeVisible()
  await expect(workbench.getByRole('tab', { name: /Sandbox evals/ })).toBeVisible()
  await expect(workbench.getByRole('tab', { name: /Guides/ })).toBeVisible()

  // Default tab is Traces — verify seeded trace is listed
  await expect(workbench.getByText('Fix parser bug and keep diff minimal').first()).toBeVisible()

  // Switch to Distillation tab and inspect trace + diff
  await workbench.getByRole('tab', { name: /Distillation/ }).click()
  await expect(workbench.getByText('Verify edits with concrete test output before completion').first()).toBeVisible()
  await expect(workbench.getByText('#verify-gap').first()).toBeVisible()
  await workbench.getByRole('button', { name: 'Diff', exact: true }).click()
  await expect(workbench.locator('.kb-harness-diff')).toContainText('VERIFIED_TEST_RUN')

  // Capture Distillation view across Light, Dark, and Paper themes
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
    await workbench.screenshot({ path: info.outputPath(`harness-distillation-${theme}.png`), animations: 'disabled' })
  }

  // Click Apply to Harness and verify it updates the Guides tab!
  await workbench.getByRole('button', { name: 'Apply to Harness', exact: true }).click()
  await expect(workbench.getByText(/Applied to general \(rev 2\)/)).toBeVisible()

  // Switch to Sandbox evals tab and capture Light, Dark, and Paper screenshots
  await workbench.getByRole('tab', { name: /Sandbox evals/ }).click()
  await expect(workbench.getByText('Improved').first()).toBeVisible()
  await expect(workbench.getByText('0/1 (0%)', { exact: true })).toBeVisible()
  await expect(workbench.getByText('1/1 (100%)', { exact: true })).toBeVisible()
  for (const theme of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, theme)
    await workbench.screenshot({ path: info.outputPath(`harness-evals-${theme}.png`), animations: 'disabled' })
  }

  // Switch to Guides tab and verify General Execution chapter shows rev 2 + change_note provenance!
  await workbench.getByRole('tab', { name: /Guides/ }).click()
  await expect(workbench.getByText(/hp-e2e-verify-gate/)).toBeVisible()
  await expect(workbench.getByText(/VERIFIED_TEST_RUN/)).toBeVisible()

  // Return to Kanban via the dedicated page back button
  await page.getByRole('button', { name: '← Kanban', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Default board', exact: true })).toBeVisible()
})
