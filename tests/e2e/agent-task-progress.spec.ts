import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { isAgentStateWire, type AgentTaskProgressWire } from '../../shared/agent-state-wire'
import { expect, openFarming, test } from './fixtures'

type WireAgentPatch = {
  taskProgress?: AgentTaskProgressWire | null
  lastActivity?: number
  unread?: boolean
  attentionSeq?: number
  readAttentionSeq?: number
  attentionReason?: string
  chatTurn?: Record<string, unknown> | null
  runtimeBinding?: Record<string, unknown>
  runtimeObservation?: Record<string, unknown>
  delegation?: Record<string, unknown> | null
}

type RawWireAgent = Record<string, unknown> & { id: string }

function applyAgentOverride(agent: RawWireAgent, override?: WireAgentPatch): RawWireAgent {
  if (!override) return agent
  const next: RawWireAgent = { ...agent }
  for (const [key, value] of Object.entries(override)) {
    if (key === 'taskProgress' || key === 'delegation') {
      if (value === null || value === undefined) delete next[key]
      else next[key] = value
      continue
    }
    if (key === 'runtimeBinding' && value && typeof value === 'object' && next.runtimeBinding && typeof next.runtimeBinding === 'object') {
      next.runtimeBinding = { ...(next.runtimeBinding as Record<string, unknown>), ...(value as Record<string, unknown>) }
      continue
    }
    if (key === 'runtimeObservation' && value && typeof value === 'object' && next.runtimeObservation && typeof next.runtimeObservation === 'object') {
      next.runtimeObservation = { ...(next.runtimeObservation as Record<string, unknown>), ...(value as Record<string, unknown>) }
      continue
    }
    if (value !== undefined) next[key] = value
  }
  return next
}

async function installStateDeltaController(page: Page) {
  const overrides = new Map<string, WireAgentPatch>()
  const baseAgents = new Map<string, RawWireAgent>()
  let generation = ''
  let clientSequence = 0
  let activeSocket: { send: (data: string) => void } | null = null

  await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
    const server = socket.connectToServer()
    activeSocket = socket
    socket.onMessage(payload => server.send(payload))
    server.onMessage(payload => {
      if (typeof payload !== 'string') {
        socket.send(payload)
        return
      }
      let message: Record<string, unknown>
      try {
        message = JSON.parse(payload) as Record<string, unknown>
      } catch {
        socket.send(payload)
        return
      }
      if (message.type === 'state' && message.state && typeof message.state === 'object') {
        const state = message.state as { agents?: RawWireAgent[] }
        if (typeof message.generation === 'string') generation = message.generation
        if (typeof message.sequence === 'number') clientSequence = Math.max(clientSequence, message.sequence)
        if (Array.isArray(state.agents)) {
          state.agents.forEach(agent => baseAgents.set(agent.id, agent))
          const patchedAgents = state.agents.map(agent => applyAgentOverride(agent, overrides.get(agent.id)))
          socket.send(JSON.stringify({
            ...message,
            sequence: clientSequence,
            state: { ...state, agents: patchedAgents },
          }))
          return
        }
      }
      if (message.type === 'state-delta' && Array.isArray(message.upserts)) {
        if (typeof message.generation === 'string') generation = message.generation
        const serverSequence = typeof message.sequence === 'number' ? message.sequence : 0
        clientSequence = Math.max(clientSequence + 1, serverSequence)
        const upserts = (message.upserts as RawWireAgent[]).map(agent => {
          baseAgents.set(agent.id, agent)
          return applyAgentOverride(agent, overrides.get(agent.id))
        })
        if (Array.isArray(message.removedAgentIds)) {
          for (const removedId of message.removedAgentIds as string[]) baseAgents.delete(removedId)
        }
        socket.send(JSON.stringify({
          ...message,
          sequence: clientSequence,
          upserts,
        }))
        return
      }
      socket.send(payload)
    })
  })

  return {
    async push(agentId: string, patch: WireAgentPatch) {
      const merged: WireAgentPatch = { ...(overrides.get(agentId) ?? {}), ...patch }
      overrides.set(agentId, merged)
      await expect.poll(() => Boolean(activeSocket && generation && baseAgents.has(agentId))).toBe(true)
      const updated = applyAgentOverride(baseAgents.get(agentId)!, merged)
      expect(isAgentStateWire(updated), `Invalid AgentStateWire for ${agentId}`).toBe(true)
      clientSequence += 1
      activeSocket!.send(JSON.stringify({
        type: 'state-delta',
        generation,
        sequence: clientSequence,
        upserts: [updated],
        removedAgentIds: [],
      }))
    },
    async pushBatch(patches: Array<{ agentId: string; patch: WireAgentPatch }>) {
      for (const { agentId, patch } of patches) {
        overrides.set(agentId, { ...(overrides.get(agentId) ?? {}), ...patch })
      }
      await expect.poll(() => Boolean(
        activeSocket && generation && patches.every(({ agentId }) => baseAgents.has(agentId)),
      )).toBe(true)
      const upserts = patches.map(({ agentId }) => {
        const updated = applyAgentOverride(baseAgents.get(agentId)!, overrides.get(agentId))
        expect(isAgentStateWire(updated), `Invalid AgentStateWire for ${agentId}`).toBe(true)
        return updated
      })
      clientSequence += 1
      activeSocket!.send(JSON.stringify({
        type: 'state-delta',
        generation,
        sequence: clientSequence,
        upserts,
        removedAgentIds: [],
      }))
    },
  }
}

async function resizeSidebar(page: Page, width: number) {
  const sidebar = page.getByTestId('code-sidebar')
  const sidebarBox = await sidebar.boundingBox()
  const resizerBox = await page.getByTestId('code-sidebar-resizer').boundingBox()
  if (!sidebarBox || !resizerBox) throw new Error('Sidebar resize handles are unavailable')

  const pointerY = resizerBox.y + Math.min(120, resizerBox.height / 2)
  await page.mouse.move(resizerBox.x + resizerBox.width / 2, pointerY)
  await page.mouse.down()
  await page.mouse.move(sidebarBox.x + width, pointerY)
  await page.mouse.up()
  await expect.poll(async () => Math.round((await sidebar.boundingBox())?.width ?? 0)).toBe(width)
}

async function setAppearance(page: Page, appearance: 'light' | 'dark' | 'paper') {
  await page.emulateMedia({ colorScheme: appearance === 'dark' ? 'dark' : 'light' })
  await page.evaluate(value => {
    document.documentElement.dataset.appearance = value
    document.body.dataset.appearance = value
  }, appearance)
}

async function createAgent(page: Page, workspace: string, customTitle: string) {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, customTitle, agentRuntimeMode: 'chat' },
  })
  expect(response.ok(), await response.text()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  expect(agentId).toBeTruthy()
  return agentId
}

test('renders native parent task progress ring, adaptive message, hover preview, clear, and three appearances', async ({ page, workspaceRoot }, testInfo) => {
  testInfo.setTimeout(120_000)
  const screenshotDir = process.env.FARMING_TASK_PROGRESS_SCREENSHOT_DIR
  if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true })
  const screenshotPath = (name: string) => (
    screenshotDir ? path.join(screenshotDir, name) : testInfo.outputPath(name)
  )

  const projectDir = path.join(workspaceRoot, 'task-progress-demo')
  fs.mkdirSync(projectDir, { recursive: true })

  await page.setViewportSize({ width: 1440, height: 900 })
  const zhSettings = await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
  expect(zhSettings.ok()).toBeTruthy()

  const controller = await installStateDeltaController(page)

  // Create representative parent & child agents in one project.
  const baselineId = await createAgent(page, projectDir, '常规无进度任务')
  const shortTitleLongMsgId = await createAgent(page, projectDir, '编译回归')
  const longTitleId = await createAgent(page, projectDir, '长标题优先展示绝不挤压：重构侧栏多项目会话布局与权限边界')
  const ringOnlyId = await createAgent(page, projectDir, '仅百分比任务')
  const idleParentId = await createAgent(page, projectDir, '等待子任务汇总')
  const childId = await createAgent(page, projectDir, '委派子任务')
  const failedId = await createAgent(page, projectDir, '失败保留图标')
  const backgroundId = await createAgent(page, projectDir, '后台终端图标')
  const unreadId = await createAgent(page, projectDir, '未读叠加进度')

  await openFarming(page)
  const showMore = page.getByTestId('code-agent-show-more')
  await expect(showMore).toBeVisible()
  await showMore.click()
  await resizeSidebar(page, 310)

  const rowFor = (id: string) => page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`)
  const baselineRow = rowFor(baselineId)
  const shortRow = rowFor(shortTitleLongMsgId)
  const longRow = rowFor(longTitleId)
  const ringOnlyRow = rowFor(ringOnlyId)
  const idleParentRow = rowFor(idleParentId)
  const failedRow = rowFor(failedId)
  const backgroundRow = rowFor(backgroundId)
  const unreadRow = rowFor(unreadId)

  await expect(baselineRow).toBeVisible()
  await expect(unreadRow).toBeVisible()
  // Focus baseline row so unreadId stays unselected and preserves its unread indicator.
  await baselineRow.click()
  await expect(baselineRow).toHaveClass(/active/)

  const now = Date.now()
  const baselineHeight = Math.round((await baselineRow.boundingBox())!.height)
  // Compare the same running row before and after the ring replaces its spinner.
  await controller.push(longTitleId, { runtimeObservation: { phase: 'working', observedAt: now } })
  await expect(longRow.locator('.code-agent-dot.turn-active')).toHaveCount(1)
  const baselineTitleWidth = Math.round((await longRow.locator('.code-agent-name').boundingBox())!.width)

  // Push protocol-valid AgentStateWire state-delta with taskProgress across all scenarios.
  await controller.pushBatch([
    {
      agentId: shortTitleLongMsgId,
      patch: {
        lastActivity: now - 30_000,
        runtimeObservation: { phase: 'working', observedAt: now },
        taskProgress: {
          percent: 65,
          message: '正在并行验证三主题侧栏布局与长短文案省略表现',
          updatedAt: now - (5 * 60_000 + 20_000),
        },
      },
    },
    {
      agentId: longTitleId,
      patch: {
        lastActivity: now - 20_000,
        runtimeObservation: { phase: 'working', observedAt: now },
        taskProgress: {
          percent: 42,
          message: '正在执行跨模块全量回归验证',
          updatedAt: now - 3 * 60_000,
        },
      },
    },
    {
      agentId: ringOnlyId,
      patch: {
        lastActivity: now - 15_000,
        runtimeObservation: { phase: 'working', observedAt: now },
        taskProgress: {
          percent: 80,
          updatedAt: now - 2 * 60_000,
        },
      },
    },
    {
      agentId: idleParentId,
      patch: {
        lastActivity: now - 45_000,
        runtimeObservation: { phase: 'idle', observedAt: now },
        delegation: {
          total: 2,
          done: 1,
          running: 1,
          queued: 0,
          review: 0,
          blocked: 0,
          needsAttention: false,
        },
        taskProgress: {
          percent: 55,
          message: '等待子任务回报',
          updatedAt: now - 4 * 60_000,
        },
      },
    },
    {
      agentId: childId,
      patch: {
        runtimeObservation: { phase: 'working', observedAt: now },
        delegation: {
          parentId: idleParentId,
          slot: 0,
          total: 0,
          done: 0,
          running: 0,
          queued: 0,
          review: 0,
          blocked: 0,
          needsAttention: false,
        },
        taskProgress: {
          percent: 90,
          message: '子任务不应显示进度',
          updatedAt: now - 60_000,
        },
      },
    },
    {
      agentId: failedId,
      patch: {
        runtimeBinding: { kind: 'acp', state: 'idle' },
        chatTurn: { turnId: 'turn-failed-1', status: 'failed', message: 'Build step failed', updatedAt: now - 30_000 },
        taskProgress: {
          percent: 30,
          message: '构建中断前阶段',
          updatedAt: now - 6 * 60_000,
        },
      },
    },
    {
      agentId: backgroundId,
      patch: {
        runtimeBinding: { kind: 'acp', state: 'idle', detachedCommands: 1 },
        runtimeObservation: { phase: 'idle', observedAt: now },
        chatTurn: { turnId: 'turn-bg-1', status: 'completed', message: '', updatedAt: now - 20_000 },
        taskProgress: {
          percent: 70,
          message: '后台编译中',
          updatedAt: now - 2 * 60_000,
        },
      },
    },
    {
      agentId: unreadId,
      patch: {
        unread: true,
        attentionSeq: 2,
        readAttentionSeq: 0,
        attentionReason: 'completed',
        runtimeObservation: { phase: 'idle', observedAt: now },
        taskProgress: {
          percent: 90,
          message: '已产出结果待查看',
          updatedAt: now - 90_000,
        },
      },
    },
  ])

  // 1. Verify ring role/aria/geometry, smooth transition, and clockwise start from top.
  const shortRing = shortRow.getByTestId('code-agent-task-progress-ring')
  await expect(shortRing).toBeVisible()
  await expect(shortRing).toHaveAttribute('role', 'progressbar')
  await expect(shortRing).toHaveAttribute('aria-valuemin', '0')
  await expect(shortRing).toHaveAttribute('aria-valuemax', '100')
  await expect(shortRing).toHaveAttribute('aria-valuenow', '65')
  const ringMetrics = await shortRing.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const arc = el.querySelector<SVGCircleElement>('.code-agent-progress-ring-arc')!
    const arcStyle = getComputedStyle(arc)
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      transform: arc.getAttribute('transform'),
      transitionProperty: arcStyle.transitionProperty,
      dashArray: Number(arc.getAttribute('stroke-dasharray')),
      dashOffset: Number(arc.getAttribute('stroke-dashoffset')),
    }
  })
  expect(ringMetrics.width).toBe(13)
  expect(ringMetrics.height).toBe(13)
  expect(ringMetrics.transform).toBe('rotate(-90 6.5 6.5)')
  expect(ringMetrics.transitionProperty).toContain('stroke-dashoffset')
  expect(ringMetrics.dashOffset).toBeCloseTo(ringMetrics.dashArray * 0.35, 1)

  // Verify rollback (regression) updates aria-valuenow and arc stroke-dashoffset smoothly.
  await controller.push(shortTitleLongMsgId, {
    taskProgress: {
      percent: 35,
      message: '正在并行验证三主题侧栏布局与长短文案省略表现',
      updatedAt: now - (5 * 60_000 + 20_000),
    },
  })
  await expect(shortRing).toHaveAttribute('aria-valuenow', '35')
  const rolledBackOffset = await shortRing.locator('.code-agent-progress-ring-arc').evaluate(arc => ({
    dashArray: Number(arc.getAttribute('stroke-dasharray')),
    dashOffset: Number(arc.getAttribute('stroke-dashoffset')),
  }))
  expect(rolledBackOffset.dashOffset).toBeCloseTo(rolledBackOffset.dashArray * 0.65, 1)
  // Restore 65% for visual inspection.
  await controller.push(shortTitleLongMsgId, {
    taskProgress: {
      percent: 65,
      message: '正在并行验证三主题侧栏布局与长短文案省略表现',
      updatedAt: now - (5 * 60_000 + 20_000),
    },
  })
  await expect(shortRing).toHaveAttribute('aria-valuenow', '65')

  // 2. Verify typography alignment with Subagents header label (13px, --code-text-subtle),
  //    right alignment, ~6px gap to ring, ellipsis on long message, and short title NOT faded.
  const delegationSection = page.getByTestId('code-agent-delegation')
  await expect(delegationSection).toBeVisible()
  const styleAlignment = await page.evaluate(({ shortId }) => {
    const row = document.querySelector<HTMLElement>(`[data-testid="code-agent-row"][data-agent-id="${shortId}"]`)!
    const title = row.querySelector<HTMLElement>('.code-agent-name')!
    const msg = row.querySelector<HTMLElement>('[data-testid="code-agent-task-progress-message"]')!
    const fade = row.querySelector<HTMLElement>('.code-agent-name-fade')!
    const ring = row.querySelector<HTMLElement>('[data-testid="code-agent-task-progress-ring"]')!
    const subagentsHeader = document.querySelector<HTMLElement>('[data-testid="code-agent-delegation"] .code-sidebar-resource-header')!
    const msgStyle = getComputedStyle(msg)
    const headerStyle = getComputedStyle(subagentsHeader)
    const titleStyle = getComputedStyle(title)
    const msgRect = msg.getBoundingClientRect()
    const ringRect = ring.getBoundingClientRect()
    const titleRect = title.getBoundingClientRect()
    return {
      msgFontSize: msgStyle.fontSize,
      headerFontSize: headerStyle.fontSize,
      msgColor: msgStyle.color,
      headerColor: headerStyle.color,
      msgTextAlign: msgStyle.textAlign,
      msgTextOverflow: msgStyle.textOverflow,
      msgClipped: msg.scrollWidth > msg.clientWidth,
      gapToRing: Math.round(ringRect.left - msgRect.right),
      titleOverflow: title.scrollWidth > title.clientWidth,
      titleMask: titleStyle.maskImage || titleStyle.getPropertyValue('-webkit-mask-image'),
      fadeDisplay: getComputedStyle(fade).display,
      titleRightBeforeMsgLeft: titleRect.right <= msgRect.left,
    }
  }, { shortId: shortTitleLongMsgId })

  expect(styleAlignment.msgFontSize).toBe(styleAlignment.headerFontSize)
  expect(styleAlignment.msgColor).toBe(styleAlignment.headerColor)
  expect(styleAlignment.msgTextAlign).toBe('right')
  expect(styleAlignment.msgTextOverflow).toBe('ellipsis')
  expect(styleAlignment.msgClipped).toBe(true)
  expect(styleAlignment.gapToRing).toBeGreaterThanOrEqual(5)
  expect(styleAlignment.gapToRing).toBeLessThanOrEqual(8)
  expect(styleAlignment.titleOverflow).toBe(false)
  expect(styleAlignment.titleMask).toBe('none')
  expect(styleAlignment.fadeDisplay).toBe('none')
  expect(styleAlignment.titleRightBeforeMsgLeft).toBe(true)

  // 3. Verify long title keeps 100% priority (never squeezed!), tail fade covers only overflowing edge, and message hides.
  await expect(longRow.getByTestId('code-agent-task-progress-ring')).toHaveAttribute('aria-valuenow', '42')
  await expect(longRow.getByTestId('code-agent-task-progress-message')).toBeHidden()
  const longTitleMetrics = await longRow.evaluate(el => {
    const title = el.querySelector<HTMLElement>('.code-agent-name')!
    const fade = el.querySelector<HTMLElement>('.code-agent-name-fade')!
    const titleRect = title.getBoundingClientRect()
    const fadeRect = fade.getBoundingClientRect()
    const fadeStyle = getComputedStyle(fade)
    return {
      width: Math.round(titleRect.width),
      fadeDisplay: fadeStyle.display,
      fadeWidth: Math.round(fadeRect.width),
      fadeBackgroundImage: fadeStyle.backgroundImage,
      fadeAlignedToTitleTail: Math.abs(fadeRect.right - titleRect.right) <= 1,
    }
  })
  expect(longTitleMetrics.width).toBe(baselineTitleWidth)
  expect(longTitleMetrics.fadeDisplay).toBe('block')
  expect(longTitleMetrics.fadeWidth).toBe(10)
  expect(longTitleMetrics.fadeBackgroundImage).toContain('linear-gradient')
  expect(longTitleMetrics.fadeAlignedToTitleTail).toBe(true)

  // 4. Verify percent-only shows ring only, no message element.
  await expect(ringOnlyRow.getByTestId('code-agent-task-progress-ring')).toHaveAttribute('aria-valuenow', '80')
  await expect(ringOnlyRow.getByTestId('code-agent-task-progress-message')).toHaveCount(0)

  // 5. Verify intermittently idle parent with Subagents still shows ring & message;
  //    expanding Subagents preserves stats/indentation and child row NEVER shows taskProgress.
  await expect(idleParentRow.getByTestId('code-agent-task-progress-ring')).toHaveAttribute('aria-valuenow', '55')
  await expect(idleParentRow.getByTestId('code-agent-task-progress-message')).toBeVisible()
  await expect(delegationSection).toContainText('Subagents')
  await expect(delegationSection).toContainText('1/2')
  await delegationSection.locator('.code-sidebar-resource-section-toggle').click()
  const childRow = rowFor(childId)
  await expect(childRow).toBeVisible()
  await expect(childRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(childRow.getByTestId('code-agent-task-progress-message')).toHaveCount(0)
  await expect(childRow.locator('.code-agent-dot.turn-active')).toHaveCount(1)

  // 6. Verify failure icon, background terminal icon, unread dot, and desktop hover actions are preserved.
  await expect(failedRow.getByTestId('code-agent-chat-failure')).toBeVisible()
  await expect(failedRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(backgroundRow.getByTestId('code-agent-background-task')).toBeVisible()
  await expect(backgroundRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(unreadRow.getByTestId('code-agent-task-progress-ring')).toHaveAttribute('aria-valuenow', '90')
  await expect(unreadRow.locator('.code-agent-unread')).toBeVisible()

  await shortRow.hover()
  await expect(shortRow.getByTestId('code-agent-row-archive')).toBeVisible()
  expect(await shortRing.evaluate(el => getComputedStyle(el).opacity)).toBe('0')

  // 7. Verify AgentHoverPreview in Chinese: full text, estimated %, progress updated time vs last active time.
  const previewCard = page.getByTestId('code-agent-hover-preview')
  await expect(previewCard).toBeVisible()
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-percent')).toHaveText('预估进度 · 65%')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-message')).toHaveText('正在并行验证三主题侧栏布局与长短文案省略表现')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-updated')).toContainText('进度更新')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-updated')).toContainText('5分钟前')
  await expect(previewCard.getByTestId('code-agent-hover-preview-last-activity')).toContainText('最后活动')
  await expect(previewCard.getByTestId('code-agent-hover-preview-last-activity')).toContainText('现在')

  // Capture hover preview and full sidebar in Chinese across Light/Dark/Paper.
  const sidebar = page.getByTestId('code-sidebar')
  for (const appearance of ['light', 'dark', 'paper'] as const) {
    await setAppearance(page, appearance)
    await shortRow.hover()
    await expect(previewCard).toBeVisible()
    await page.screenshot({
      path: screenshotPath(`hover-zh-${appearance}.png`),
      clip: { x: 0, y: 0, width: 700, height: 520 },
      animations: 'disabled',
    })
    await page.mouse.move(1000, 100)
    await expect(previewCard).toHaveCount(0)
    await sidebar.screenshot({
      path: screenshotPath(`sidebar-default-${appearance}.png`),
      animations: 'disabled',
    })
  }
  await setAppearance(page, 'light')

  // 8. Verify row heights never wrap or increase across all rows.
  for (const row of [shortRow, longRow, ringOnlyRow, idleParentRow, failedRow, backgroundRow, unreadRow]) {
    expect(Math.round((await row.boundingBox())!.height)).toBe(baselineHeight)
  }

  // 9. Verify narrowing hides progress message when remaining width < ~5 CJK chars,
  //    and widening reveals long-title progress message and clears the tail fade without wrapping or increasing height.
  await resizeSidebar(page, 220)
  await expect(longRow.getByTestId('code-agent-task-progress-message')).toBeHidden()
  await expect(idleParentRow.getByTestId('code-agent-task-progress-message')).toBeHidden()
  await expect(idleParentRow.getByTestId('code-agent-task-progress-ring')).toBeVisible()
  expect(Math.round((await shortRow.boundingBox())!.height)).toBe(baselineHeight)
  await page.mouse.move(1000, 100)
  await sidebar.screenshot({
    path: screenshotPath('sidebar-narrow-light.png'),
    animations: 'disabled',
  })

  await resizeSidebar(page, 560)
  await expect(longRow.getByTestId('code-agent-task-progress-message')).toBeVisible()
  await expect(longRow.locator('.code-agent-name-fade')).toBeHidden()
  await expect(idleParentRow.getByTestId('code-agent-task-progress-message')).toBeVisible()
  expect(Math.round((await longRow.boundingBox())!.height)).toBe(baselineHeight)
  expect(Math.round((await shortRow.boundingBox())!.height)).toBe(baselineHeight)
  await page.mouse.move(1000, 100)
  await sidebar.screenshot({
    path: screenshotPath('sidebar-wide-light.png'),
    animations: 'disabled',
  })

  // Also test >= 640px (where .code-agent-meta activates for non-progress rows) to prove no wrapping/height increase.
  await resizeSidebar(page, 680)
  expect(Math.round((await shortRow.boundingBox())!.height)).toBe(baselineHeight)
  expect(Math.round((await longRow.boundingBox())!.height)).toBe(baselineHeight)
  await resizeSidebar(page, 310)

  // 10. Switch to English and reload (also verifies initial `state` snapshot carrying taskProgress).
  const enSettings = await page.request.post('/farming/api/settings', { data: { language: 'en' } })
  expect(enSettings.ok()).toBeTruthy()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await expect(idleParentRow).toBeVisible()
  const showMoreAfterReload = page.getByTestId('code-agent-show-more')
  if (await showMoreAfterReload.isVisible()) {
    await showMoreAfterReload.click()
  }
  await expect(shortRow).toBeVisible()
  await expect(delegationSection).toContainText('1 running')
  await shortRow.hover()
  await expect(previewCard).toBeVisible()
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-percent')).toHaveText('Estimated progress · 65%')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-message')).toHaveText('正在并行验证三主题侧栏布局与长短文案省略表现')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-updated')).toContainText('Progress updated')
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress-updated')).toContainText('5m ago')
  await expect(previewCard.getByTestId('code-agent-hover-preview-last-activity')).toContainText('Last active')
  await expect(previewCard.getByTestId('code-agent-hover-preview-last-activity')).toContainText('now')
  await page.screenshot({
    path: screenshotPath('hover-en-light.png'),
    clip: { x: 0, y: 0, width: 700, height: 520 },
    animations: 'disabled',
  })
  await page.mouse.move(1000, 100)
  await expect(previewCard).toHaveCount(0)

  // 11. Verify clearing taskProgress via state-delta restores original spinner / idle state and hover preview.
  await controller.pushBatch([
    { agentId: shortTitleLongMsgId, patch: { taskProgress: null } },
    { agentId: idleParentId, patch: { taskProgress: null } },
  ])
  await expect(shortRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(shortRow.getByTestId('code-agent-task-progress-message')).toHaveCount(0)
  await expect(shortRow.locator('.code-agent-dot.turn-active')).toHaveCount(1)

  await expect(idleParentRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(idleParentRow.getByTestId('code-agent-task-progress-message')).toHaveCount(0)
  await expect(idleParentRow.locator('.code-agent-dot')).toHaveCount(0)

  await shortRow.hover()
  await expect(previewCard).toBeVisible()
  await expect(previewCard.getByTestId('code-agent-hover-preview-progress')).toHaveCount(0)
  await expect(previewCard.getByTestId('code-agent-hover-preview-last-activity')).toHaveCount(0)
  await page.mouse.move(1000, 100)

  // Ensure the baseline ordinary prompt without progress stayed completely untouched.
  await expect(baselineRow.getByTestId('code-agent-task-progress-ring')).toHaveCount(0)
  await expect(baselineRow.getByTestId('code-agent-task-progress-message')).toHaveCount(0)
  expect(testInfo.errors).toEqual([])
})
