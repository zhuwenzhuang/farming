import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, test } from './fixtures'

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1sAAAAASUVORK5CYII='
const assistant = (id: string, phase: string, text: string, withImage = false) => ({
  id, type: 'message', role: 'assistant', _meta: { codex: { phase } },
  content: [{ type: 'text', text }, ...(withImage ? [{ type: 'image', mimeType: 'image/png', data: image }] : [])],
})

for (const appearance of ['light', 'dark', 'paper'] as const) {
  for (const width of [1440, 390]) {
    test(`keeps continued Steer answers chronological in ${appearance} at ${width}px`, async ({ page, workspaceRoot }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.request.post('/farming/api/settings', { data: { appearance } })
      const workspace = path.join(workspaceRoot, 'steer-answer-order')
      fs.mkdirSync(workspace, { recursive: true })
      const created = await page.request.post('/farming/api/control/agents', {
        data: { command: 'codex', workspace, agentRuntimeMode: 'chat' },
      })
      expect(created.ok()).toBeTruthy()
      const { agentId } = await created.json() as { agentId: string }
      const identityResponse = await page.request.get(`/farming/api/agents/${agentId}/acp-transcript?maxTurns=5&media=external-v1`)
      expect(identityResponse.ok()).toBeTruthy()
      const identity = await identityResponse.json() as { sessionId: string; runtimeEpoch: string; toRevision: number }
      let revision = Number(identity.toRevision) + 1_000_000
      let active = true
      const entries: Array<Record<string, unknown>> = [
        { id: 'question', type: 'message', role: 'user', content: [{ type: 'text', text: 'Check the streamed answer order.' }] },
        assistant('comment-before', 'commentary', 'Inspecting the source.'),
        { id: 'steer', type: 'message', role: 'user', _meta: { farming: { steer: true } }, content: [{ type: 'text', text: 'Also check ordering.' }] },
        assistant('first-answer', 'final_answer', '**First finding** with an image.', true),
      ]
      await page.route(new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`), route => route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          version: 1, agentId, sessionId: identity.sessionId, runtimeEpoch: identity.runtimeEpoch,
          fromRevision: null, toRevision: revision, replace: true, settled: true, hasMoreBefore: false,
          transcript: { sessionId: identity.sessionId, provider: 'codex', revision, state: active ? 'working' : 'idle', entries },
        }),
      }))
      const refresh = async () => {
        revision += 1
        await page.evaluate(() => {
          window.dispatchEvent(new Event('farming:backend-disconnected'))
          window.dispatchEvent(new Event('farming:backend-connected'))
        })
      }
      await openFarming(page)
      const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
      if (!await row.isVisible() && await page.getByTestId('code-mobile-menu').isVisible()) {
        await page.getByTestId('code-mobile-menu').click()
      }
      await row.click()
      const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Check the streamed answer order.' })
      await expect(turn.locator('.code-agent-transcript-answer strong')).toHaveText('First finding')
      entries.push(assistant('comment-after', 'commentary', 'Checking the next detail.'))
      entries.push({ id: 'check-tool', type: 'tool', title: 'Check ordering', kind: 'execute', status: 'in_progress' })
      await refresh()
      const earlier = turn.getByTestId('code-acp-answer-segment')
      await expect(earlier.locator('strong')).toHaveText('First finding')
      await expect(earlier.locator('img')).toHaveCount(1)
      await expect(earlier.locator('img')).toHaveJSProperty('naturalWidth', 1)
      const chronology = () => turn.evaluate(element => Array.from(element.querySelectorAll(
        '.code-agent-transcript-process-list > [data-testid="code-acp-progress-update"], '
        + '.code-agent-transcript-process-list > [data-testid="code-acp-answer-segment"], '
        + '.code-agent-transcript-process-list > [data-testid="code-agent-transcript-steer"]',
      )).map(node => node.querySelector('.code-agent-transcript-steer-content')?.textContent?.trim() || node.textContent?.trim()))
      await expect.poll(chronology).toEqual([
        'Inspecting the source.', 'Also check ordering.', 'First finding with an image.', 'Checking the next detail.',
      ])
      await expect(turn.locator('.code-agent-transcript-answer')).toHaveCount(0)
      await expect.poll(async () => {
        const answerBox = await earlier.boundingBox()
        const commentBox = await turn.getByText('Checking the next detail.', { exact: true }).boundingBox()
        return Boolean(answerBox && commentBox && answerBox.y + answerBox.height <= commentBox.y)
      }).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`active-continuation-${appearance}-${width}.png`), animations: 'disabled' })
      entries.push(assistant('latest-answer', 'final_answer', 'Final'))
      await refresh()
      await expect(turn.locator('.code-agent-transcript-answer')).toHaveText('Final')
      entries[entries.length - 1] = assistant('latest-answer', 'final_answer', 'Final result.')
      await refresh()
      await expect(turn.locator('.code-agent-transcript-answer')).toContainText('Final result.')
      await expect(earlier).toHaveCount(1)
      await page.screenshot({ path: testInfo.outputPath(`active-final-${appearance}-${width}.png`), animations: 'disabled' })
      active = false
      await refresh()
      await expect(turn).not.toHaveClass(/running/)
      await expect(turn.locator('.code-agent-transcript-answer')).toContainText('Final result.')
      await expect(earlier).toHaveCount(0)
      await page.reload()
      await expect(turn.locator('.code-agent-transcript-answer')).toContainText('Final result.')
      await expect(earlier).toHaveCount(0)
      await turn.getByTestId('code-agent-transcript-process-summary').click()
      await expect(earlier.locator('strong')).toHaveText('First finding')
      await expect(earlier.locator('img')).toHaveJSProperty('naturalWidth', 1)
      await expect.poll(chronology).toEqual([
        'Inspecting the source.', 'Also check ordering.', 'First finding with an image.', 'Checking the next detail.',
      ])
      await page.screenshot({ path: testInfo.outputPath(`settled-expanded-${appearance}-${width}.png`), animations: 'disabled' })
    })
  }
}

for (const appearance of ['light', 'dark', 'paper'] as const) {
  for (const width of [1440, 390]) {
    test(`surfaces post-steer thought feedback and plain-prose live thought activity in ${appearance} at ${width}px`, async ({ page, workspaceRoot }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.request.post('/farming/api/settings', { data: { language: 'en', appearance } })
      const workspace = path.join(workspaceRoot, `steer-thought-feedback-${appearance}-${width}`)
      fs.mkdirSync(workspace, { recursive: true })
      const created = await page.request.post('/farming/api/control/agents', {
        data: { command: 'agy', workspace, agentRuntimeMode: 'chat' },
      })
      expect(created.ok()).toBeTruthy()
      const { agentId } = await created.json() as { agentId: string }
      try {
        const identityResponse = await page.request.get(`/farming/api/agents/${agentId}/acp-transcript?maxTurns=5&media=external-v1`)
        expect(identityResponse.ok()).toBeTruthy()
        const identity = await identityResponse.json() as { sessionId: string; runtimeEpoch: string; toRevision: number }
        let revision = Number(identity.toRevision) + 1_000_000
        let active = true
        const entries: Array<Record<string, unknown>> = [
          { id: 'prompt', type: 'message', role: 'user', content: [{ type: 'text', text: 'Advance the optimization change request.' }] },
          { id: 'thought-pre', type: 'thought', role: 'assistant', content: [{ type: 'text', text: 'Checking baseline audit gates before edits.' }] },
          { id: 'tool-pre', type: 'tool', title: 'Run baseline audit', kind: 'execute', status: 'completed' },
          { id: 'steer-1', type: 'message', role: 'user', _meta: { farming: { steer: true } }, content: [{ type: 'text', text: 'Inject the switch externally instead of task/fuxiTask.cpp.' }] },
          {
            id: 'thought-s1',
            type: 'thought',
            role: 'assistant',
            content: [{
              type: 'text',
              text: 'Feature flag configuration belongs externally rather than hardcoded locally. Tracing `JobSettings.java` and `reader_options.h` to pass the switch through POT runtime parameters.',
            }],
          },
          { id: 'tool-s1', type: 'tool', title: 'Read JobSettings.java', kind: 'read', status: 'completed' },
          { id: 'steer-2', type: 'message', role: 'user', _meta: { farming: { steer: true } }, content: [{ type: 'text', text: 'Drop CopyableFlagSnapshot and simplify reader_process_chain_planner.cpp.' }] },
          { id: 'tool-inflight', type: 'tool', title: 'Inspect snapshot references', kind: 'execute', status: 'completed' },
          {
            id: 'thought-s2',
            type: 'thought',
            role: 'assistant',
            content: [{
              type: 'text',
              text: 'Removing the redundant snapshot wrapper and simplifying the planner conditionals. Reviewing `reader_process_chain_planner.cpp` next.',
            }],
          },
          { id: 'tool-s2', type: 'tool', title: 'Edit reader_options.h', kind: 'edit', status: 'completed' },
          {
            id: 'thought-live',
            type: 'thought',
            role: 'assistant',
            content: [{
              type: 'text',
              text: 'Audit execution verifies external flag injection in `JobSettings.java` with minimal diff footprint. Preparing unit test runs next.',
            }],
          },
        ]
        await page.route(new RegExp(`/farming/api/agents/${agentId}/acp-transcript(?:\\?.*)?$`), route => route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            version: 1,
            agentId,
            sessionId: identity.sessionId,
            runtimeEpoch: identity.runtimeEpoch,
            fromRevision: null,
            toRevision: revision,
            replace: true,
            settled: true,
            hasMoreBefore: false,
            transcript: {
              sessionId: identity.sessionId,
              provider: 'agy',
              revision,
              state: active ? 'working' : 'idle',
              stopReason: active ? '' : 'end_turn',
              entries,
            },
          }),
        }))
        const refresh = async () => {
          revision += 1
          await page.evaluate(() => {
            window.dispatchEvent(new Event('farming:backend-disconnected'))
            window.dispatchEvent(new Event('farming:backend-connected'))
          })
        }

        await openFarming(page)
        const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
        if (!await row.isVisible() && await page.getByTestId('code-mobile-menu').isVisible()) {
          await page.getByTestId('code-mobile-menu').click()
        }
        await row.click()

        const turn = page.locator('.code-agent-transcript-turn').filter({ hasText: 'Advance the optimization change request.' })
        const compactList = turn.getByTestId('code-agent-transcript-process-compact-list')
        await expect(compactList).toBeVisible()

        // Pre-steer thought stays inside the collapsed action group; each
        // post-steer segment without prose surfaces its first and latest
        // thoughts in chronological order.
        await expect(compactList.locator(':scope > [data-testid="code-agent-transcript-process-item"][data-type="thought"]')).toHaveCount(3)
        const thought1 = compactList.locator('[data-process-item-id="thought-s1"]')
        const thought2 = compactList.locator('[data-process-item-id="thought-s2"]')
        const thoughtLive = compactList.locator('[data-process-item-id="thought-live"]')
        await expect(thought1).toBeVisible()
        await expect(thought2).toBeVisible()
        await expect(thoughtLive).toBeVisible()
        await expect(thought1.locator('.code-agent-transcript-process-title-text')).toHaveText('Feature flag configuration belongs externally rather than hardcoded locally.')
        await expect(thought2.locator('.code-agent-transcript-process-title-text')).toHaveText('Removing the redundant snapshot wrapper and simplifying the planner conditionals.')
        await expect(thoughtLive.locator('.code-agent-transcript-process-title-text')).toHaveText('Audit execution verifies external flag injection in JobSettings.java with minimal diff footprint.')
        await expect(compactList.locator('[data-process-item-id="thought-pre"]')).toHaveCount(0)

        // Verify chronological order: pre-group -> steer-1 -> thought-s1 -> s1-group -> steer-2 -> inflight-group -> thought-s2 -> s2-group -> thought-live.
        const compactFlow = await compactList.evaluate(element => Array.from(element.children).map(child => {
          if (child.matches('[data-testid="code-agent-transcript-steer"]')) return 'steer'
          if (child.matches('[data-testid="code-agent-transcript-process-group"]')) return 'group'
          if (child.matches('[data-testid="code-agent-transcript-process-item"]')) {
            return `item:${child.getAttribute('data-process-item-id') || ''}`
          }
          return 'other'
        }))
        expect(compactFlow).toEqual([
          'group',
          'steer',
          'item:thought-s1',
          'group',
          'steer',
          'group',
          'item:thought-s2',
          'group',
          'item:thought-live',
        ])

        // Bottom live activity displays the plain-prose first sentence of the latest thought.
        const liveActivity = turn.getByTestId('code-agent-transcript-live-activity')
        await expect(liveActivity).toBeVisible()
        await expect(liveActivity).toHaveText('Audit execution verifies external flag injection in JobSettings.java with minimal diff footprint.')
        await expect(liveActivity.getByTestId('code-agent-transcript-live-activity-icon')).toHaveAttribute('data-kind', 'thinking')

        // One click expands the full thought Markdown directly under the steer.
        await thought1.getByTestId('code-agent-transcript-process-item-toggle').click()
        await expect(thought1.locator('.code-agent-transcript-process-detail')).toContainText('pass the switch through POT runtime parameters')

        const activeShot = await page.screenshot({
          path: testInfo.outputPath(`steer-thought-active-${appearance}-${width}.png`),
          animations: 'disabled',
        })
        expect([activeShot.readUInt32BE(16), activeShot.readUInt32BE(20)]).toEqual([width, 900])

        // Once settled with a final answer, everything folds cleanly; expanding
        // the settled turn restores the chronological steer -> thought flow.
        entries.push({
          id: 'final-answer',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'text', text: 'Refactored the flag to external POT injection and removed CopyableFlagSnapshot.' }],
        })
        active = false
        await refresh()

        await expect(turn.locator('.code-agent-transcript-assistant')).toHaveText('Refactored the flag to external POT injection and removed CopyableFlagSnapshot.')
        await expect(turn.getByTestId('code-agent-transcript-live-activity')).toHaveCount(0)
        await expect(turn.getByTestId('code-agent-transcript-process-compact-list')).toHaveCount(0)
        const summary = turn.getByTestId('code-agent-transcript-process-summary')
        await expect(summary).toHaveAttribute('aria-expanded', 'false')
        await summary.click()
        await expect(summary).toHaveAttribute('aria-expanded', 'true')
        await expect(turn.locator('.code-agent-transcript-process-list > [data-process-item-id="thought-s1"]')).toBeVisible()
        await expect(turn.locator('.code-agent-transcript-process-list > [data-process-item-id="thought-s2"]')).toBeVisible()
      } finally {
        await page.request.delete(`/farming/api/control/agents/${agentId}?recordHistory=0`)
      }
    })
  }
}
