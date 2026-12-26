import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'
import { expect, openFarming, test } from './fixtures'
import type { AcpSessionSnapshot } from '../../src/components/code/acp/types'

type MatrixState = {
  model: string
  reasoning: string
  fast: boolean
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(settle => {
    resolve = settle
  })
  return { promise, resolve }
}

async function composerLabelInk(labels: Locator) {
  return labels.evaluateAll(elements => elements.map(element => {
    const label = element as HTMLElement
    const style = getComputedStyle(label)
    const context = document.createElement('canvas').getContext('2d')!
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
    const ink = context.measureText(label.textContent || '')
    // Range measures the actual text's font box, including anonymous text
    // flex items in compact labels. Canvas exposes its alphabetic baseline
    // offset and actual glyph ink separately from that font box.
    const range = document.createRange()
    range.selectNodeContents(label)
    const fontBounds = range.getBoundingClientRect()
    const bounds = label.getBoundingClientRect()
    const baseline = fontBounds.bottom - ink.fontBoundingBoxDescent
    return {
      text: label.textContent,
      font: context.font,
      lineHeight: style.lineHeight,
      overflow: style.overflow,
      textOverflow: style.textOverflow,
      whiteSpace: style.whiteSpace,
      clipTop: bounds.top + Number.parseFloat(style.borderTopWidth),
      clipBottom: bounds.bottom - Number.parseFloat(style.borderBottomWidth),
      inkTop: baseline - ink.actualBoundingBoxAscent,
      inkBottom: baseline + ink.actualBoundingBoxDescent,
      inkAscent: ink.actualBoundingBoxAscent,
      inkDescent: ink.actualBoundingBoxDescent,
      fontTop: fontBounds.top,
      fontBottom: fontBounds.bottom,
      fontAscent: ink.fontBoundingBoxAscent,
      fontDescent: ink.fontBoundingBoxDescent,
      baseline,
    }
  }))
}

const MODEL_OPTIONS = [
  { value: 'gpt-5.6-sol', name: 'GPT-5.6-Sol' },
  { value: 'gpt-5.6-terra', name: 'GPT-5.6-Terra' },
  { value: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' },
]

const REASONING_OPTIONS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
  .map(value => ({ value, name: value }))

const TERMINAL_MODEL_CATALOG = [
  { value: 'gpt-6-astra', name: 'GPT 6.0 Astra' },
  ...MODEL_OPTIONS,
].map(option => ({
  value: option.value,
  model: option.value,
  label: option.name.replace(/^GPT-/i, ''),
  displayName: option.name,
  defaultEffort: 'medium',
  reasoningLevels: REASONING_OPTIONS.map(reasoning => ({
    value: reasoning.value,
    effort: reasoning.value,
    label: reasoning.name,
  })),
  serviceTiers: [
    { value: 'default', label: 'Standard', description: 'Default speed' },
    { value: 'priority', label: 'Fast', description: 'Faster responses' },
  ],
  source: 'fixture',
}))

function sessionSnapshot(state: MatrixState, runtimeState = 'ready') {
  return {
    provider: 'claude',
    sessionId: 'model-matrix-session',
    state: runtimeState,
    error: '',
    stopReason: '',
    availableCommands: [],
    currentModeId: '',
    modes: null,
    configOptions: [
      { id: 'model', name: 'Model', type: 'select', currentValue: state.model, options: MODEL_OPTIONS },
      { id: 'reasoning', name: 'Reasoning', type: 'select', currentValue: state.reasoning, options: REASONING_OPTIONS },
      { id: 'fast-mode', name: 'Fast mode', type: 'boolean', currentValue: state.fast },
    ],
    usage: null,
  }
}

async function createAcpAgent(page: Page, workspace: string, provider = 'claude') {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: provider, workspace, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const payload = await response.json() as { agentId?: string }
  expect(payload.agentId).toBeTruthy()
  return payload.agentId as string
}

test('Side Chat model changes use supported reasoning before and during a turn', async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'side-model-selection')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, '.fake-acp-model-matrix'), '')
  const parent = await createAcpAgent(page, workspace, 'codex')
  await page.route('**/api/agents/*/acp-session*', async route => {
    const response = await route.fetch()
    const body = await response.json() as { session?: AcpSessionSnapshot; configOptions?: AcpSessionSnapshot['configOptions'] }
    const options = body.session?.configOptions || body.configOptions || []
    for (const option of options) {
      if (option.id !== 'model' || option.type !== 'select') continue
      for (const candidate of option.options) {
        if ('options' in candidate) continue
        candidate._meta = { farming: { modelConfig: { version: 1,
          reasoningOptions: candidate.value === 'gpt-5.5'
            ? REASONING_OPTIONS.filter(choice => choice.value === 'high') : REASONING_OPTIONS,
        } } }
      }
    }
    await route.fulfill({ response, json: body })
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${parent}"]`).click()
  const parentInput = page.getByTestId('code-acp-composer-input')
  await expect(parentInput).toBeEditable()
  await parentInput.fill('/side')
  const opened = page.waitForResponse(response => response.url().endsWith(`/agents/${parent}/subagent`))
  await page.getByTestId('code-acp-composer-send').click()
  const child = await (await opened).json() as { agentId: string; error?: string }
  expect(child.error).toBeFalsy()
  const pane = page.getByTestId('code-subagent-panel')
  const picker = pane.getByTestId('code-acp-model-picker')
  await expect(picker).toBeEnabled()
  await picker.click()
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    await expect(pane.getByRole('radio', { name: 'gpt-5.5, max', exact: true })).toHaveCount(0)
    await expect(pane.getByRole('radio', { name: 'gpt-5.5, high', exact: true })).toBeVisible()
    await expect(pane.getByRole('radio', { name: 'gpt-6-astra, max', exact: true })).toBeVisible()
    await testInfo.attach(`side-model-capabilities-${appearance}`, { body: await page.screenshot(), contentType: 'image/png' })
  }
  await page.keyboard.press('Escape')
  const select = async (model: string, effort: string) => {
    await expect(picker).toBeEnabled()
    await picker.click()
    const changed = page.waitForResponse(response => response.request().method() === 'PATCH'
      && response.url().endsWith(`/agents/${child.agentId}/acp-session`))
    await pane.getByRole('radio', { name: `${model}, ${effort}`, exact: true }).click()
    const response = await changed
    expect(response.ok(), await response.text()).toBeTruthy()
    await expect(picker).toHaveAttribute('data-agent-model-preset', `${model}:${effort}`)
    await page.keyboard.press('Escape')
  }
  await select('gpt-6-astra', 'high')
  await pane.getByTestId('code-acp-composer-input').fill('progressive answer stream')
  await pane.getByTestId('code-acp-composer-send').click()
  await expect(pane.getByTestId('code-acp-composer-send')).toHaveAttribute('data-action', 'interrupt')
  await select('gpt-5.6-sol', 'medium')
  await expect(pane.getByTestId('code-acp-composer-send')).toHaveAttribute('data-action', 'disabled')
  const profile = await page.request.get(`/farming/api/agents/${child.agentId}/acp-session?includeEntries=0`)
  expect(await profile.json()).toMatchObject({ session: { configOptions: expect.arrayContaining([
    expect.objectContaining({ id: 'model', currentValue: 'gpt-5.6-sol' }),
    expect.objectContaining({ id: 'reasoning', currentValue: 'medium' }),
  ]) } })
})

test('changing a Chat model preserves other open Sessions and updates new Session defaults', async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'model-session-isolation')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, '.fake-acp-model-matrix'), '')
  const first = await createAcpAgent(page, workspace, 'codex')
  const second = await createAcpAgent(page, workspace, 'codex')
  const readProfile = async (id: string) => {
    const response = await page.request.get(`/farming/api/agents/${id}/acp-session?includeEntries=0`)
    expect(response.ok()).toBeTruthy()
    const body = await response.json() as { session: { configOptions: Array<{ id: string; currentValue: unknown }> } }
    return Object.fromEntries(body.session.configOptions.map(option => [option.id, option.currentValue]))
  }
  const original = await readProfile(first)
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${first}"]`).click()
  await page.getByTestId('code-acp-composer-input').fill('config recovery probe')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(page.getByText(`Using model ${original.model}`, { exact: true })).toBeVisible()
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${second}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await expect(picker).toBeEnabled()
  await picker.click()
  await page.getByRole('radio', { name: 'gpt-6-astra, high', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6-astra:high')
  await expect.poll(() => readProfile(second)).toMatchObject({ model: 'gpt-6-astra', reasoning: 'high' })
  expect(await readProfile(first)).toEqual(original)
  await page.keyboard.press('Escape')
  const third = await createAcpAgent(page, workspace, 'codex')
  expect(await readProfile(third)).toMatchObject({ model: 'gpt-6-astra', reasoning: 'high' })
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    for (const [id, model, effort] of [
      [first, original.model, original.reasoning],
      [second, 'gpt-6-astra', 'high'],
      [third, 'gpt-6-astra', 'high'],
      [first, original.model, original.reasoning],
    ]) {
      await page.locator(`[data-testid="code-agent-row"][data-agent-id="${id}"]`).click()
      await expect(picker).toBeEnabled()
      await expect(picker).toHaveAttribute('data-agent-model-preset', `${model}:${effort}`)
    }
    await testInfo.attach(`model-session-isolation-${appearance}`, { body: await page.screenshot(), contentType: 'image/png' })
  }
  await page.reload()
  await expect(picker).toHaveAttribute('data-agent-model-preset', `${original.model}:${original.reasoning}`)
  await page.getByTestId('code-acp-composer-input').fill('config recovery probe')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(page.getByText(`Using model ${original.model}`, { exact: true })).toHaveCount(2)
  expect(await readProfile(first)).toEqual(original)
})

function requestedState(route: Route, current: MatrixState) {
  const body = route.request().postDataJSON() as {
    configId?: string
    value?: string | boolean
    configOptions?: Array<{ configId?: string; value?: string | boolean }>
  }
  const changes = Array.isArray(body.configOptions)
    ? body.configOptions
    : body.configId ? [{ configId: body.configId, value: body.value }] : []
  return changes.reduce((next, change) => {
    if (change.configId === 'model' && typeof change.value === 'string') next.model = change.value
    if (change.configId === 'reasoning' && typeof change.value === 'string') next.reasoning = change.value
    if (change.configId === 'fast-mode' && typeof change.value === 'boolean') next.fast = change.value
    return next
  }, { ...current })
}

test('model matrix follows the advertised catalog across generations and appearances', async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'model-matrix-dynamic-catalog')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)
  let state: MatrixState = { model: 'gpt-5.6-sol', reasoning: 'high', fast: false }
  const models = [
    { value: 'gpt-6.1-sol', name: 'GPT 6.1 Sol' },
    { value: 'gpt-6-astra', name: 'GPT 6.0 Astra' },
    { value: 'gpt-6-sol', name: 'GPT 6 Sol' },
    { value: 'gpt-6-luna', name: 'GPT 6 Luna' },
    ...MODEL_OPTIONS,
    { value: 'gpt-5.5', name: 'GPT 5.5' },
    { value: 'gpt-5.4', name: 'GPT 5.4' },
    { value: 'gpt-5.4-mini', name: 'GPT 5.4 Mini' },
    { value: 'gpt-5.3-codex-spark', name: 'GPT 5.3 Codex Spark' },
    { value: 'future-model', name: 'Future Model With A Long Name' },
  ]
  function snapshot() {
    const session = sessionSnapshot(state)
    session.configOptions[0] = { ...session.configOptions[0]!, options: models }
    return session
  }
  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'PATCH') {
      state = requestedState(route, state)
      await route.fulfill({ json: { sessionId: 'model-matrix-session', configOptions: snapshot().configOptions } })
    } else {
      await route.fulfill({ json: { session: snapshot() } })
    }
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await picker.click()
  const matrix = page.getByTestId('code-model-matrix-picker')
  const labels = matrix.locator('.code-model-matrix-labels span')
  await expect(labels).toHaveText(['6.1 Sol', '6.0 Astra', '6 Sol', '6 Luna', '5.6-Sol', '5.6-Terra', '5.6-Luna', '5.5', '5.4', '5.4 Mini', '5.3 Codex Spark', 'Future Model With A Long Name'])
  const astra = matrix.getByRole('radio', { name: 'GPT 6.0 Astra, high', exact: true })
  await astra.focus()
  await page.keyboard.press('Space')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6-astra:high')
  await expect(astra).toHaveAttribute('aria-checked', 'true')
  await expect(matrix.locator('.code-model-matrix-fill')).toHaveCSS('color', 'rgb(66, 186, 255)')

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) await expect(page.locator('body')).toHaveClass(/code-compact-layout/)
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      const menu = page.getByTestId('code-acp-model-menu')
      await expect(menu).toBeVisible()
      const bounds = await menu.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.y).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
      const surface = await matrix.locator('.code-model-matrix-surface').boundingBox()
      await expect.poll(() => matrix.evaluate(element => {
        const surface = element.querySelector('.code-model-matrix-surface')!.getBoundingClientRect()
        return Array.from(element.querySelectorAll('.code-model-matrix-labels span')).slice(0, 7)
          .every(label => label.getBoundingClientRect().right <= surface.left && label.scrollWidth <= label.clientWidth)
      })).toBeTruthy()
      const ultra = matrix.getByRole('button', { name: 'Ultra reasoning', exact: true })
      const track = matrix.locator('.code-model-matrix-rocker-control')
      const trackBounds = await track.boundingBox()
      expect(Math.abs(trackBounds!.y - surface!.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(trackBounds!.height - surface!.height)).toBeLessThanOrEqual(1)
      await expect.poll(() => matrix.evaluate(element => {
        const track = element.querySelector('.code-model-matrix-rocker-control')!.getBoundingClientRect()
        const ultra = element.querySelector('[aria-label="Ultra reasoning"]')!.getBoundingClientRect()
        return track.x === ultra.x && track.y === ultra.y
          && track.width === ultra.width && track.height === ultra.height
      })).toBe(true)
      if (appearance === 'paper') {
        await expect(matrix.locator('.code-model-matrix-surface')).toHaveCSS('background-image', 'none')
        await expect(matrix.locator('.code-model-matrix-surface')).toHaveCSS('box-shadow', 'none')
      }
      await expect(matrix).toHaveScreenshot(`model-matrix-catalog-${width}-${appearance}.png`)
      await testInfo.attach(`matrix-${width}-${appearance}`, { body: await matrix.screenshot(), contentType: 'image/png' })
      await ultra.click()
      await expect(ultra).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(async () => {
        const knob = await matrix.locator('.code-model-matrix-rocker-knob-position').boundingBox()
        return Math.abs(trackBounds!.y + trackBounds!.height - knob!.y - knob!.height - 3)
      }).toBeLessThanOrEqual(1)
      await expect(matrix).toHaveScreenshot(`model-matrix-catalog-ultra-${width}-${appearance}.png`)
      await ultra.click()
      await expect(ultra).toHaveAttribute('aria-pressed', 'false')
    }
  }
  await matrix.getByRole('radio', { name: 'Future Model With A Long Name, high', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'future-model:high')
  await expect(matrix).toHaveAttribute('data-advanced', 'closed')
})

test('Persistent mode follows the ACP model and restores the previous effort', async ({ page, workspaceRoot }, info) => {
  const workspace = path.join(workspaceRoot, 'persistent')
  fs.mkdirSync(workspace)
  fs.writeFileSync(path.join(workspace, '.fake-acp-model-matrix'), '')
  fs.writeFileSync(path.join(workspace, '.fake-acp-persistent'), '')
  const agentId = await createAcpAgent(page, workspace, 'codex')
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await picker.click()
  const matrix = page.getByTestId('code-model-matrix-picker')
  const persistent = matrix.getByRole('button', { name: 'Persistent mode' })
  const fast = matrix.getByRole('button', { name: 'Fast mode', exact: true })
  const high = matrix.getByRole('radio', { name: 'gpt-6.3-astra, high', exact: true })
  const ultra = matrix.getByRole('button', { name: 'Ultra reasoning', exact: true })
  await expect(persistent).toHaveCount(0)
  await high.click()
  await expect(persistent).toHaveAttribute('aria-pressed', 'false')
  await expect(matrix.getByRole('radio', { name: /persistent/i })).toHaveCount(0)
  await persistent.click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6.3-astra:persistent')
  await expect(picker).toBeEnabled()
  await expect(picker).toContainText('∞ Persistent')
  await expect(high).not.toBeChecked()
  await page.keyboard.press('Escape')
  await picker.click()
  await expect(persistent).toHaveAttribute('aria-pressed', 'true')
  await fast.click()
  await expect(fast).toHaveAttribute('aria-pressed', 'true')
  await expect(picker).toBeEnabled()
  const response = await page.request.get(`/farming/api/agents/${agentId}/acp-session?includeEntries=0`)
  expect((await response.json()).session.configOptions).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'reasoning', currentValue: 'persistent' }),
    expect.objectContaining({ id: 'fast-mode', currentValue: 'priority' }),
  ]))
  const trace = persistent.locator('.code-persistent-trace')
  const fill = matrix.locator('.code-model-matrix-fill')
  const stars = () => fill.evaluate(el => getComputedStyle(el, '::after').animationName)
  await expect(matrix.locator('.code-model-matrix-thumb svg')).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(trace).toHaveCSS('animation-name', 'none')
  expect(await stars()).toBe('none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await stars()).toBe('code-persistent-stars')
  await expect(trace).toHaveCSS('animation-name', /code-persistent-loop/)
  await expect(trace).toHaveCSS('animation-iteration-count', /infinite/)
  const offsets = await trace.evaluate(el => {
    const animation = el.getAnimations()[0]!
    const duration = Number(animation.effect!.getTiming().duration)
    animation.pause()
    const samples = [0, .5, 1].map(phase => {
      animation.currentTime = phase * duration
      return getComputedStyle(el).strokeDashoffset
    })
    animation.play()
    return samples
  })
  expect(offsets[0]).not.toBe(offsets[1])
  expect(offsets[0]).toBe(offsets[2])
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.setViewportSize({ width: appearance === 'paper' ? 393 : 1440, height: 852 })
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    await expect(persistent).toBeInViewport()
    const loopBox = (await persistent.boundingBox())!
    const fastBox = (await fast.boundingBox())!
    expect(loopBox.y).toBeCloseTo(fastBox.y, 0)
    expect(loopBox.height).toEqual(fastBox.height)
    expect(fastBox.x - loopBox.x - loopBox.width).toBeGreaterThan(0)
    expect(fastBox.x - loopBox.x - loopBox.width).toBeLessThan(14)
    await page.getByTestId('code-acp-model-menu').screenshot({ path: info.outputPath('persistent-' + appearance + '.png'), animations: 'disabled' })
  }
  await persistent.click()
  await expect(trace).toHaveCount(0)
  await expect(matrix.locator('.code-model-matrix-thumb svg')).toHaveCount(0)
  await page.getByTestId('code-acp-model-menu').screenshot({ path: info.outputPath('persistent-off.png'), animations: 'disabled' })
  await expect(fast).toHaveAttribute('aria-pressed', 'true')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6.3-astra:high')
  await expect(high).toBeChecked()
  await ultra.click()
  await expect(ultra).toHaveAttribute('aria-pressed', 'true')
  await persistent.click()
  await expect(ultra).toHaveAttribute('aria-pressed', 'false')
  await expect(persistent).toHaveAttribute('aria-pressed', 'true')
  await matrix.getByRole('radio', { name: 'gpt-6-astra, high', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6-astra:high')
  await expect(persistent).toBeDisabled()
  await expect(persistent).toHaveAccessibleDescription('Persistent mode is unavailable for this model.')
  await persistent.hover()
  await expect(persistent.getByRole('tooltip')).toContainText('unavailable for this model')
})

function unsupportedPersistentSession() {
  const model = 'gpt-6.3-astra'
  const session = { ...sessionSnapshot({ model, reasoning: 'high', fast: true }), provider: 'codex' }
  const configOptions = [
    { ...session.configOptions[0], options: [
      { value: model, name: 'GPT 6.3 Astra', _meta: { farming: { modelConfig: {
        version: 1, reasoningOptions: REASONING_OPTIONS,
      } } } }, ...MODEL_OPTIONS,
    ] },
    ...session.configOptions.slice(1),
  ]
  return { ...session, configOptions }
}

test('Codex explains a missing Persistent capability without sending an unsupported effort', async ({ page, workspaceRoot }, info) => {
  const agentId = await createAcpAgent(page, workspaceRoot, 'codex')
  const model = 'gpt-6.3-astra'
  let writes = 0
  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'PATCH') writes++
    await route.fulfill({ json: { session: unsupportedPersistentSession() } })
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await picker.click()
  const matrix = page.getByTestId('code-model-matrix-picker')
  const control = matrix.getByRole('button', { name: 'Persistent mode' })
  await expect(control).toBeDisabled()
  await control.focus()
  await expect(control.getByRole('tooltip')).toContainText('This profile does not offer Persistent mode')
  await control.press('Enter')
  await expect(picker).toHaveAttribute('data-agent-model-preset', model + ':high')
  await matrix.screenshot({ path: info.outputPath('persistent-unavailable.png') })
  expect(writes).toBe(0)
})

test('Codex explains a missing Persistent option by checking the same model on the default Home', async ({ page, workspaceRoot }, info) => {
  const workspace = path.join(workspaceRoot, 'profile-check')
  const home = path.join(workspaceRoot, 'custom-home')
  fs.mkdirSync(workspace)
  fs.mkdirSync(home)
  const homeId = 'custom-' + path.basename(workspaceRoot)
  const { settings } = await (await page.request.get('/farming/api/settings')).json()
  const configured = await page.request.post('/farming/api/settings', { data: {
    language: 'zh',
    agentLaunchProfiles: { codex: { homeId, runtimeMode: 'terminal' } },
    agentHomes: { ...settings.agentHomes, codex: [...settings.agentHomes.codex, { id: homeId, path: home }] },
  } })
  expect(configured.ok(), await configured.text()).toBeTruthy()
  const created = await page.request.post('/farming/api/control/agents', { data: {
    command: 'codex', workspace, agentRuntimeMode: 'chat', providerHomeId: homeId,
  } })
  expect(created.ok(), await created.text()).toBeTruthy()
  const { agentId } = await created.json()
  const model = 'gpt-6.3-astra'
  let checks = 0
  let writes = 0
  const pending = deferred()
  await page.route('**/api/codex/models?homeId=default', async route => {
    checks++
    if (checks === 3) await pending.promise
    if (checks === 1) return route.fulfill({ status: 503, json: {} })
    const value = checks === 2 ? 'gpt-6.2-sol' : model
    await route.fulfill({ json: { catalog: [{ value, label: value, reasoningLevels: [{ value: 'persistent' }] }] } })
  })
  await page.route('**/api/agents/*/acp-session*', async route => {
    if (route.request().method() === 'PATCH') writes++
    await route.fulfill({ json: { session: unsupportedPersistentSession() } })
  })
  await page.route('**/api/control/agents', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    writes++
    await route.abort()
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await picker.click()
  const matrix = page.getByTestId('code-model-matrix-picker')
  const check = matrix.getByRole('button', { name: '持久模式' })
  const start = matrix.getByRole('button', { name: '用默认配置新建 Agent' })
  await expect(check).toBeEnabled()
  expect(checks).toBe(0)
  await check.click()
  await matrix.getByRole('button', { name: '重试' }).click()
  await expect(matrix.getByRole('status')).toContainText('均未提供')
  await expect(start).toHaveCount(0)
  await check.click()
  await check.press('Enter')
  await expect(matrix.getByRole('status')).toContainText('正在检查')
  await expect.poll(() => checks).toBe(3)
  await page.keyboard.press('Escape')
  await expect(matrix).toBeHidden()
  pending.resolve()
  await picker.click()
  await expect(check).toHaveAttribute('aria-expanded', 'false')
  await expect(start).toHaveCount(0)
  await check.click()
  await expect(start).toBeVisible()
  await expect(matrix.getByRole('status')).toContainText('6.3 Astra')
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    await matrix.screenshot({ path: info.outputPath(`persistent-profile-${appearance}.png`), animations: 'disabled' })
  }
  await start.click()
  await expect(page.getByTestId('agent-home-select').locator('strong')).toHaveText('default')
  await expect(page.getByTestId('agent-runtime-mode').getByText('Chat', { exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('workspace-input')).toHaveValue(/profile-check$/)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('workspace-step')).toBeHidden()
  await expect(picker).toHaveAttribute('data-agent-model-preset', model + ':high')
  const after = await (await page.request.get('/farming/api/settings')).json()
  expect(after.settings.agentLaunchProfiles.codex).toMatchObject({ homeId, runtimeMode: 'terminal' })
  expect(checks).toBe(4)
  expect(writes).toBe(0)
})

test('Ultrafast is selectable independently of reasoning across appearances', async ({ page, workspaceRoot }, testInfo) => {
  const agentId = await createAcpAgent(page, workspaceRoot, 'codex')
  const sol = 'gpt-6.2-sol'
  let model = MODEL_OPTIONS[0]!.value
  let reasoning = 'medium'
  let tier = 'default'
  const snapshot = () => {
    const session = sessionSnapshot({ model, reasoning, fast: false })
    return { ...session, configOptions: [
      { ...session.configOptions[0], options: [{ value: sol, name: 'GPT 6.2 Sol' }, ...MODEL_OPTIONS] },
      session.configOptions[1],
      model === sol ? { id: 'fast-mode', name: 'Service tier', type: 'select', category: 'model_config', currentValue: tier,
        options: [{ value: 'default', name: 'Standard' }, { value: 'priority', name: 'Fast' }, { value: 'ultrafast', name: 'Ultrafast' }] }
        : session.configOptions[2],
    ] }
  }
  let rejectSpeed = false
  const speedRequests: string[] = []
  await page.route(/\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'PATCH') {
      const change = route.request().postDataJSON()
      if (change.configOptions) {
        expect(change.configOptions).toEqual([
          { configId: 'model', value: sol }, { configId: 'reasoning', value: 'high' },
        ])
        model = sol
        reasoning = 'high'
      } else {
        expect(change.configId).toBe('fast-mode')
        speedRequests.push(change.value)
        if (rejectSpeed) {
          await route.fulfill({ status: 409, json: { error: 'Speed change rejected' } })
          return
        }
        tier = change.value
      }
      await route.fulfill({ json: { sessionId: snapshot().sessionId, configOptions: snapshot().configOptions } })
    } else await route.fulfill({ json: { session: snapshot() } })
  })
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.setViewportSize({ width: appearance === 'paper' ? 390 : 1440, height: 900 })
    model = MODEL_OPTIONS[0]!.value
    reasoning = 'medium'
    await page.request.post('/farming/api/settings', { data: { appearance, language: 'en' } })
    await page.goto(`/farming/?agent=${encodeURIComponent(agentId)}`, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('body')).toHaveAttribute('data-appearance', appearance)
    const picker = page.getByTestId('code-acp-model-picker')
    await picker.click()
    const matrix = page.getByTestId('code-model-matrix-picker')
    const speed = matrix.getByRole('group', { name: 'Speed' })
    await expect(speed).toHaveCount(0)
    await matrix.getByRole('radio', { name: 'GPT 6.2 Sol, high', exact: true }).click()
    const standard = speed.getByRole('menuitemradio', { name: 'Standard', exact: true })
    const fast = speed.getByRole('menuitemradio', { name: 'Fast', exact: true })
    const ultrafast = speed.getByRole('menuitemradio', { name: 'Ultrafast', exact: true })
    const badge = picker.locator('.code-composer-speed-active')
    await expect(standard).toHaveAttribute('aria-checked', 'true')
    await expect(fast).toBeVisible()
    await ultrafast.focus()
    await page.keyboard.press('Enter')
    await expect(picker).toHaveAttribute('title', /Ultrafast/)
    await expect(picker).toHaveAttribute('data-agent-model-preset', sol + ':high')
    await expect(picker).toBeEnabled()
    await expect(ultrafast).toHaveAttribute('aria-checked', 'true')
    await expect(badge).toHaveText('Ultrafast')
    await expect(matrix.getByRole('radiogroup', { name: 'Model and reasoning' })).toBeInViewport({ ratio: 1 })
    await expect.poll(() => speed.getByRole('menuitemradio').evaluateAll(buttons => buttons.every(button => {
      const label = button.firstElementChild
      return label && label.scrollWidth <= label.clientWidth
    }))).toBe(true)
    const screenshot = testInfo.outputPath(`ultrafast-${appearance}.png`)
    await page.screenshot({ path: screenshot, animations: 'disabled' })
    await testInfo.attach(appearance, { path: screenshot, contentType: 'image/png' })
    if (appearance === 'light') {
      rejectSpeed = true
      await fast.click()
      await expect(page.getByText('Speed change rejected', { exact: true })).toBeVisible()
      await expect(ultrafast).toHaveAttribute('aria-checked', 'true')
      await expect(badge).toHaveText('Ultrafast')
      rejectSpeed = false
    }
    await fast.click()
    await expect(badge).toHaveText('Fast')
    await expect(fast).toHaveAttribute('aria-checked', 'true')
    await expect(fast).toBeEnabled()
    await fast.click()
    await standard.click()
    await expect(picker).toHaveAttribute('title', /Standard/)
    await expect(badge).toHaveCount(0)
  }
  expect(speedRequests).toEqual(['ultrafast', 'priority', 'priority', 'default', 'ultrafast', 'priority', 'default', 'ultrafast', 'priority', 'default'])
})

test('ACP model controls wait for the initial session configuration to become ready', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'model-matrix-connecting')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)
  const state: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'medium', fast: false }
  let patchCount = 0

  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { session: sessionSnapshot(state, 'connecting') } })
      return
    }
    patchCount += 1
    await route.fulfill({ status: 409, json: { error: 'ACP Agent is not ready for configuration changes (connecting)' } })
  })

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  await expect(page.getByTestId('code-acp-composer')).toBeVisible()
  const picker = page.getByTestId('code-acp-model-picker')
  await expect(picker).toBeVisible()
  await expect(picker).toBeDisabled()
  await picker.evaluate(button => (button as HTMLButtonElement).click())
  expect(patchCount).toBe(0)
  await expect(page.getByText('ACP Agent is not ready for configuration changes (connecting)')).toHaveCount(0)
})

test('keeps confirmed ACP controls visible while revalidating after an Agent switch', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'model-matrix-switch-cache')
  fs.mkdirSync(workspace, { recursive: true })
  const firstAgentId = await createAcpAgent(page, workspace)
  const secondAgentId = await createAcpAgent(page, workspace)
  const firstState: MatrixState = { model: 'gpt-5.6-sol', reasoning: 'high', fast: false }
  const secondState: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'low', fast: false }
  const blockedRefresh = deferred()
  const refreshStarted = deferred()
  let blockNextFirstRefresh = false

  await page.route(/\/farming\/api\/agents\/([^/]+)\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    const match = new URL(route.request().url()).pathname.match(/\/api\/agents\/([^/]+)\/acp-session$/)
    const agentId = decodeURIComponent(match?.[1] || '')
    if (agentId === firstAgentId && blockNextFirstRefresh) {
      blockNextFirstRefresh = false
      refreshStarted.resolve()
      await blockedRefresh.promise
    }
    await route.fulfill({
      json: { session: sessionSnapshot(agentId === firstAgentId ? firstState : secondState) },
    })
  })

  await openFarming(page)
  const firstRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${firstAgentId}"]`)
  const secondRow = page.locator(`[data-testid="code-agent-row"][data-agent-id="${secondAgentId}"]`)
  const picker = page.getByTestId('code-acp-model-picker')

  await firstRow.click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:high')
  await secondRow.click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-terra:low')

  blockNextFirstRefresh = true
  await firstRow.click()
  await refreshStarted.promise
  try {
    await page.evaluate(() => new Promise<void>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    }))
    expect(await picker.isVisible()).toBe(true)
    expect(await picker.getAttribute('data-agent-model-preset')).toBe('gpt-5.6-sol:high')
    expect(await picker.isDisabled()).toBe(true)
    await picker.evaluate(button => (button as HTMLButtonElement).click())
    await expect(page.getByTestId('code-acp-model-menu')).toHaveCount(0)
  } finally {
    blockedRefresh.resolve()
  }
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:high')
  await expect(picker).toBeEnabled()
})

test('keeps an open ACP model picker usable while a Chat revision refreshes the session', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'model-matrix-live-revision')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)
  let state: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'medium', fast: false }
  const blockedRefresh = deferred()
  const refreshStarted = deferred()
  let blockNextRefresh = false

  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'GET') {
      if (blockNextRefresh) {
        blockNextRefresh = false
        refreshStarted.resolve()
        await blockedRefresh.promise
      }
      await route.fulfill({ json: { session: sessionSnapshot(state) } })
      return
    }
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    state = requestedState(route, state)
    await route.fulfill({ json: {
      sessionId: 'model-matrix-session',
      configOptions: sessionSnapshot(state).configOptions,
    } })
  })

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-acp-model-picker')
  await expect(picker).toBeEnabled()
  await picker.click()
  await expect(page.getByTestId('code-acp-model-menu')).toBeVisible()

  const controlResponse = await page.request.get('/farming/api/control/agents')
  expect(controlResponse.ok()).toBeTruthy()
  const controlBody = await controlResponse.json() as {
    agents?: Array<{ id?: string; runtimeBinding?: Record<string, unknown> }>
  }
  const runtimeBinding = controlBody.agents?.find(agent => agent.id === agentId)?.runtimeBinding
  expect(runtimeBinding?.kind).toBe('acp')

  blockNextRefresh = true
  await page.evaluate(({ id, binding }) => {
    window.__farmingAgentActivityTest?.update(id, {
      runtimeBinding: {
        ...binding,
        sessionRevision: Number(binding.sessionRevision || 0) + 1,
        sessionUpdatedAt: new Date().toISOString(),
      },
    })
  }, { id: agentId, binding: runtimeBinding as Record<string, unknown> })
  await refreshStarted.promise
  try {
    await expect(page.getByTestId('code-acp-model-menu')).toBeVisible()
    await expect(picker).toBeEnabled()
    await page.getByTestId('code-model-matrix-cell-sol-high').click()
    await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:high')
  } finally {
    blockedRefresh.resolve()
  }
})

test('keeps the ACP model picker open throughout a real streamed Chat turn', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'model-matrix-streaming-turn')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const input = page.getByTestId('code-acp-composer-input')
  await input.fill('streaming thought')
  await page.getByTestId('code-acp-composer-send').click()
  await expect(page.getByText('Comparing the likely causes', { exact: false }).first()).toBeVisible({ timeout: 10_000 })

  const picker = page.getByTestId('code-acp-model-picker')
  await expect(picker).toBeEnabled()
  await picker.click()
  const menu = page.getByTestId('code-acp-model-menu')
  await expect(menu).toBeVisible()

  await expect(page.getByText('Streaming thought complete.', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(menu).toBeVisible()
  await expect(picker).toBeEnabled()
  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await page.getByTestId('code-acp-model-submenu-trigger').click()
  await expect(page.getByTestId('code-acp-model-submenu')).toBeVisible()
})

test('ACP model matrix responds locally, settles once, and morphs Advanced without a layout jump', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'model-matrix')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'README.md'), '# Model matrix fixture\n')
  const agentId = await createAcpAgent(page, workspace)
  let state: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'medium', fast: false }
  let fastPatchCount = 0
  const patchGates: Array<ReturnType<typeof deferred>> = []

  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { session: sessionSnapshot(state) } })
      return
    }
    if (route.request().method() !== 'PATCH') {
      await route.continue()
      return
    }
    const requestBody = route.request().postDataJSON() as {
      configId?: string
      configOptions?: Array<{ configId?: string }>
    }
    if (
      requestBody.configId === 'fast-mode'
      || requestBody.configOptions?.some(change => change.configId === 'fast-mode')
    ) fastPatchCount += 1
    const nextState = requestedState(route, state)
    const gate = deferred()
    patchGates.push(gate)
    await gate.promise
    state = nextState
    await route.fulfill({ json: {
      sessionId: 'model-matrix-session',
      configOptions: sessionSnapshot(state).configOptions,
    } })
  })

  await openFarming(page)
  const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('code-acp-composer')).toBeVisible()
  const picker = page.getByTestId('code-acp-model-picker')
  await picker.click()
  const menu = page.getByTestId('code-acp-model-menu')
  await expect(menu).toBeVisible()
  await expect(menu.locator('.code-model-matrix')).toHaveCount(1)
  await expect(page.getByTestId('code-model-matrix-advanced')).toHaveCount(1)
  // A non-text control retains keyboard feedback, but no layered focus halo.
  const rockerButton = menu.locator('.code-model-matrix-rocker-button')
  const rockerControl = menu.locator('.code-model-matrix-rocker-control')
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => {
      document.documentElement.dataset.appearance = value
      document.body.dataset.appearance = value
    }, appearance)
    await rockerButton.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(rockerButton).toBeFocused()
    await expect(rockerButton).toHaveCSS('outline-style', 'none')
    await expect(rockerButton).toHaveCSS('box-shadow', 'none')
    await expect.poll(() => rockerControl.evaluate(element => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--code-focus-ring)'
      element.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return getComputedStyle(element).boxShadow === `${color} 0px 0px 0px 1px`
    })).toBe(true)
    await expect.poll(() => menu.locator('.code-model-matrix-rocker-knob').evaluate(element => (
      getComputedStyle(element, '::after').content
    ))).toBe('none')
    if (appearance === 'dark') {
      await expect(menu.locator('.code-model-matrix-surface')).toHaveCSS('background-color', 'rgb(40, 40, 40)')
      await expect(menu.locator('.code-model-matrix-surface')).toHaveCSS('border-color', 'rgb(56, 56, 56)')
      await expect(rockerControl).toHaveCSS('background-color', 'rgb(34, 34, 34)')
      await expect(rockerControl).toHaveCSS('border-color', 'rgb(56, 56, 56)')
    }
    await page.mouse.move(0, 0)
    await expect(menu.locator('.code-model-matrix-shell')).toHaveScreenshot(`model-matrix-focus-${appearance}.png`)
  }
  await page.evaluate(() => {
    document.documentElement.dataset.appearance = 'light'
    document.body.dataset.appearance = 'light'
  })
  const extraHighHeader = menu.locator('.code-model-matrix-head span').nth(3)
  await expect(extraHighHeader).toHaveCSS('white-space', 'nowrap')
  expect((await extraHighHeader.boundingBox())?.height ?? 99).toBeLessThan(12)

  const target = page.getByTestId('code-model-matrix-cell-sol-high')
  await target.click()
  await expect(page.locator('.code-model-matrix-current')).toHaveText('GPT-5.6-Sol · high')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:high')
  await expect(target).toBeDisabled()
  await expect.poll(() => patchGates.length).toBe(1)
  patchGates[0]!.resolve()
  const thumb = page.locator('.code-model-matrix-thumb')
  await thumb.evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined)))
  })
  const optimisticThumb = await thumb.boundingBox()
  expect(optimisticThumb).not.toBeNull()
  await expect(target).toBeEnabled({ timeout: 2_000 })
  const settledThumb = await thumb.boundingBox()
  expect(settledThumb?.x).toBeCloseTo(optimisticThumb?.x ?? 0, 1)
  expect(settledThumb?.y).toBeCloseTo(optimisticThumb?.y ?? 0, 1)

  await page.evaluate(() => {
    const rocker = document.querySelector('.code-model-matrix-rocker')
    const knob = document.querySelector('.code-model-matrix-rocker-knob-position')
    const mutations: string[] = []
    const observer = new MutationObserver(() => {
      mutations.push(`${rocker?.className || ''}|${knob?.getAttribute('style') || ''}`)
    })
    if (rocker) observer.observe(rocker, { attributes: true, attributeFilter: ['class', 'style'] })
    if (knob) observer.observe(knob, { attributes: true, attributeFilter: ['class', 'style'] })
    ;(window as typeof window & { __matrixRockerMotion?: { observer: MutationObserver; mutations: string[] } }).__matrixRockerMotion = {
      observer,
      mutations,
    }
  })
  const adjacentTarget = page.getByTestId('code-model-matrix-cell-sol-xhigh')
  await adjacentTarget.click()
  await expect.poll(() => patchGates.length).toBe(2)
  patchGates[1]!.resolve()
  await expect(adjacentTarget).toBeEnabled({ timeout: 2_000 })
  const rockerMutations = await page.evaluate(() => {
    const motion = (window as typeof window & { __matrixRockerMotion?: { observer: MutationObserver; mutations: string[] } }).__matrixRockerMotion
    motion?.observer.disconnect()
    return motion?.mutations || []
  })
  expect(rockerMutations).toEqual([])
  await target.click()
  await expect.poll(() => patchGates.length).toBe(3)
  patchGates[2]!.resolve()
  await expect(target).toBeEnabled({ timeout: 2_000 })

  const fill = page.locator('.code-model-matrix-fill')
  await expect(fill).toHaveCSS('color', 'rgb(242, 162, 75)')
  const ultra = page.getByRole('button', { name: 'Ultra reasoning' })
  await ultra.click()
  await expect(ultra).toHaveAttribute('aria-pressed', 'true')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:ultra')
  await expect(page.getByTestId('code-model-matrix-picker')).toHaveAttribute('data-ultra', 'on')
  await expect(page.getByTestId('code-model-matrix-cell-sol-high')).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('.code-model-matrix-current')).toHaveText('GPT-5.6-Sol · ultra')
  await expect(fill).toHaveCSS('color', 'rgb(167, 117, 242)')
  const ultraControl = page.locator('.code-model-matrix-rocker-control')
  const ultraKnob = page.locator('.code-model-matrix-rocker-knob')
  await expect(ultraControl).toHaveClass(/is-kicked/)
  await expect(ultraKnob).toHaveClass(/is-kicked/)
  await expect.poll(() => patchGates.length).toBe(4)
  patchGates[3]!.resolve()
  const ultraMotion = await page.evaluate(() => {
    const control = document.querySelector('.code-model-matrix-rocker-control')
    const knob = document.querySelector('.code-model-matrix-rocker-knob')
    const knobPosition = document.querySelector('.code-model-matrix-rocker-knob-position')
    const fillElement = document.querySelector('.code-model-matrix-fill')
    const summarize = (element: Element | null) => element?.getAnimations().map(animation => ({
      name: (animation as CSSAnimation).animationName,
      delay: Number(animation.effect?.getTiming().delay || 0),
      duration: Number(animation.effect?.getTiming().duration || 0),
    })) || []
    const milliseconds = (value: string) => value.endsWith('ms')
      ? Number.parseFloat(value)
      : Number.parseFloat(value) * 1_000
    const summarizeStyle = (element: Element | null) => {
      if (!element) return null
      const style = getComputedStyle(element)
      return {
        name: style.animationName,
        delay: milliseconds(style.animationDelay),
        duration: milliseconds(style.animationDuration),
      }
    }
    return {
      control: summarizeStyle(control),
      knob: summarizeStyle(knob),
      travelDuration: knobPosition ? milliseconds(getComputedStyle(knobPosition).transitionDuration) : 0,
      fill: summarize(fillElement),
      fillShadow: fillElement ? getComputedStyle(fillElement).boxShadow : '',
    }
  })
  expect(ultraMotion.control).toEqual({ name: 'code-model-rocker-impact', delay: 190, duration: 120 })
  expect(ultraMotion.knob).toEqual({ name: 'code-model-rocker-kick', delay: 190, duration: 120 })
  expect(Number(ultraMotion.knob?.delay) + Number(ultraMotion.knob?.duration)).toBeLessThan(ultraMotion.travelDuration)
  expect(ultraMotion.fill).toContainEqual({ name: 'code-model-ultra-charge', delay: 0, duration: 620 })
  expect(ultraMotion.fillShadow).toContain('18px')
  await expect(ultra).toBeEnabled({ timeout: 2_000 })
  await expect(ultraControl).not.toHaveClass(/is-kicked/, { timeout: 1_500 })
  await ultra.click()
  await expect(ultra).toBeDisabled()
  await expect.poll(() => patchGates.length).toBe(5)
  patchGates[4]!.resolve()
  await expect(ultra).toHaveAttribute('aria-pressed', 'false')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:high')
  await expect(page.locator('.code-model-matrix-current')).toHaveText('GPT-5.6-Sol · high')
  await expect(ultra).toBeEnabled({ timeout: 2_000 })

  const fast = page.getByRole('button', { name: 'Fast mode' })
  const fastPatchCountBeforeClick = fastPatchCount
  await fast.evaluate(button => {
    ;(button as HTMLButtonElement).click()
    ;(button as HTMLButtonElement).click()
  })
  await expect(fast).toHaveAttribute('aria-pressed', 'true')
  await expect(fast).toContainText('ON')
  await expect(picker.locator('.code-composer-speed-active')).toHaveCount(1)
  await expect.poll(() => patchGates.length).toBe(6)
  patchGates[5]!.resolve()
  await expect(fast).toBeEnabled({ timeout: 2_000 })
  expect(fastPatchCount - fastPatchCountBeforeClick).toBe(1)

  const desktopViewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await fast.hover()
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.locator('body').evaluate((body, value) => {
      body.dataset.appearance = value
    }, appearance)
    const emphasis = await page.locator('body').evaluate(body => {
      const emphasisProbe = document.createElement('span')
      emphasisProbe.style.color = 'var(--code-text-on-emphasis)'
      body.append(emphasisProbe)
      const color = getComputedStyle(emphasisProbe).color
      emphasisProbe.remove()
      return color
    })
    await expect(fast).toHaveCSS('color', emphasis)
    await expect(fast.locator(':scope > span:nth-child(2)')).toHaveCSS('color', emphasis)
    await expect.poll(() => fast.evaluate(button => getComputedStyle(button).backgroundImage))
      .toContain('linear-gradient')
  }
  await page.setViewportSize(desktopViewport)
  await expect.poll(async () => Math.round((await menu.boundingBox())?.width ?? 0))
    .toBe(350)

  await expect.poll(async () => (await menu.boundingBox())?.width).toBeCloseTo(350, 0)
  const matrixStage = page.locator('.code-model-matrix-stage')
  const matrixStageBox = await matrixStage.boundingBox()
  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect.poll(async () => {
    const box = await menu.boundingBox()
    return (box?.width ?? 0) > 280 && (box?.width ?? Number.POSITIVE_INFINITY) < 350
  }, { message: 'advanced-toggle transition should expose an observable intermediate width' }).toBe(true)
  const morphingBox = await menu.boundingBox()
  const morphingStageBox = await matrixStage.boundingBox()
  expect(morphingBox?.width ?? 0).toBeGreaterThan(280)
  expect(morphingBox?.width ?? 999).toBeLessThan(350)
  expect(morphingStageBox?.height ?? 0).toBeGreaterThan(0)
  expect(morphingStageBox?.height ?? 0).not.toBeCloseTo(matrixStageBox?.height ?? 0, 1)
  await expect.poll(async () => Math.round((await menu.boundingBox())?.width ?? 0))
    .toBe(280)
  const advancedBox = await menu.boundingBox()
  expect(advancedBox?.width).toBeCloseTo(280, 0)
  await expect(menu.locator('.code-model-matrix')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.getByTestId('code-model-matrix-advanced')).toHaveAttribute('aria-hidden', 'false')

  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect.poll(async () => Math.round((await menu.boundingBox())?.width ?? 0))
    .toBe(350)
  await expect(menu.locator('.code-model-matrix')).toHaveAttribute('aria-hidden', 'false')
  await expect(page.getByTestId('code-model-matrix-advanced')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('.code-model-matrix-current')).toHaveText('GPT-5.6-Sol · high')
  await expect(fast).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('code-model-matrix-cell-sol-high')).toHaveAttribute('aria-checked', 'true')
  if (process.env.FARMING_CAPTURE_MODEL_MATRIX) {
    await page.screenshot({ path: process.env.FARMING_CAPTURE_MODEL_MATRIX })
  }
})

test('ACP model and permission changes show one deferred warning during an active turn', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'deferred-acp-settings')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)
  const state: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'medium', fast: false }
  const deferredConfigOptions: Array<{ configId: string; value: string | boolean }> = []
  let deferredModeId = ''

  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { session: {
        ...sessionSnapshot(state),
        currentModeId: 'default',
        modes: {
          currentModeId: 'default',
          availableModes: [
            { id: 'default', name: 'Default' },
            { id: 'plan', name: 'Plan' },
          ],
        },
        deferredConfigOptions,
        deferredModeId,
      } } })
      return
    }
    const body = route.request().postDataJSON() as {
      modeId?: string
      configOptions?: Array<{ configId: string; value: string | boolean }>
    }
    if (body.modeId) deferredModeId = body.modeId
    if (body.configOptions) {
      deferredConfigOptions.splice(0, deferredConfigOptions.length, ...body.configOptions)
    }
    await route.fulfill({ json: {
      sessionId: 'model-matrix-session',
      deferred: true,
      ...(body.modeId ? { modeId: body.modeId, deferredModeId } : {}),
      configOptions: sessionSnapshot(state).configOptions,
      deferredConfigOptions,
    } })
  })

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  await page.getByTestId('code-acp-model-picker').click()
  await page.getByTestId('code-model-matrix-cell-sol-high').click()
  const warning = page.getByTestId('code-acp-config-deferred')
  await expect(warning).toContainText('Model change will apply after the current turn finishes.')
  const feedbackMetrics = await warning.evaluate(element => {
    const feedback = element.getBoundingClientRect()
    const composer = element.parentElement?.querySelector<HTMLElement>('[data-testid="code-acp-composer"]')
      ?.getBoundingClientRect()
    return {
      feedbackWidth: feedback.width,
      feedbackHeight: feedback.height,
      composerWidth: composer?.width || 0,
    }
  })
  expect(feedbackMetrics.feedbackWidth).toBeLessThan(feedbackMetrics.composerWidth * 0.75)
  expect(feedbackMetrics.feedbackHeight).toBeLessThanOrEqual(36)

  await page.getByTestId('code-acp-mode').click()
  await page.getByTestId('code-acp-mode-menu').getByRole('menuitemradio').filter({ hasText: 'Plan' }).click()
  await expect(warning).toContainText('Session setting changes will apply after the current turn finishes.')
  await expect(page.getByTestId('code-acp-mode')).toHaveAttribute('data-acp-value', 'plan')
})

test('mobile ACP keeps one compact Composer state and exposes model selection before keyboard focus', async ({ page, workspaceRoot }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
  })
  await page.setViewportSize({ width: 390, height: 844 })

  const workspace = path.join(workspaceRoot, 'mobile-acp-composer')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace)
  const state: MatrixState = { model: 'gpt-5.6-terra', reasoning: 'medium', fast: false }

  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    await route.fulfill({ json: { session: sessionSnapshot(state) } })
  })

  await page.goto(`/farming/?agent=${encodeURIComponent(agentId)}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByTestId('app-shell')).toBeVisible()
  const composer = page.getByTestId('code-acp-composer')
  const input = page.getByTestId('code-acp-composer-input')
  const picker = page.getByTestId('code-acp-model-picker')
  await expect(composer).toBeVisible()
  await input.blur()
  await expect(picker).toBeVisible()

  const compactHeight = await composer.evaluate(element => element.getBoundingClientRect().height)
  // Compact input reserves separate 44px expand and send rows, plus chrome.
  expect(compactHeight).toBeGreaterThanOrEqual(88)
  expect(compactHeight).toBeLessThanOrEqual(100)
  await picker.click()
  await expect(page.getByTestId('code-acp-model-menu')).toBeVisible()
  await page.keyboard.press('Escape')

  await input.click()
  await expect(input).toBeFocused()
  const focusedHeight = await composer.evaluate(element => element.getBoundingClientRect().height)
  expect(Math.abs(focusedHeight - compactHeight)).toBeLessThanOrEqual(2)

  await input.fill('line one\nline two\nline three\nline four')
  await expect.poll(() => composer.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(compactHeight)
  const measured = await composer.evaluate(element => {
    const main = element.closest('.code-main') as HTMLElement | null
    return {
      composerHeight: Math.ceil(element.getBoundingClientRect().height),
      publishedHeight: Number.parseFloat(main ? getComputedStyle(main).getPropertyValue('--mobile-composer-current-height') : ''),
    }
  })
  expect(measured.publishedHeight).toBe(measured.composerHeight)
})

for (const provider of ['claude', 'pi', 'agy', 'opencode', 'qoder', 'qwen']) {
  test(`${provider} ACP exposes and updates its advertised profile controls`, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, `acp-controls-${provider}`)
    fs.mkdirSync(workspace, { recursive: true })
    const agentId = await createAcpAgent(page, workspace, provider)

    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    await expect(page.getByTestId('code-acp-composer')).toBeVisible()

    const picker = page.getByTestId('code-acp-model-picker')
    await expect(picker).toBeVisible()
    await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.5:high')
    await picker.click()

    await expect(page.getByTestId('code-acp-model-menu')).toBeVisible()
    const advancedToggle = page.getByTestId('code-model-matrix-advanced-toggle')
    if (await advancedToggle.isVisible()) await advancedToggle.click()
    await expect(page.getByTestId('code-acp-model-submenu-trigger')).toContainText('gpt-5.5')
    await page.getByTestId('code-acp-speed-submenu-trigger').click()
    await page.getByTestId('code-acp-speed-submenu').getByRole('menuitemradio').last().click()
    await expect.poll(async () => {
      const sessionResponse = await page.request.get(`/farming/api/agents/${agentId}/acp-session?includeEntries=0`)
      const body = await sessionResponse.json() as { session?: ReturnType<typeof sessionSnapshot> }
      return body.session?.configOptions.find(option => option.id === 'fast-mode')?.currentValue
    }).toBe(true)
  })
}

test('Terminal Codex uses the live matrix and applies profile changes immediately', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'terminal-model-matrix')
  fs.mkdirSync(workspace, { recursive: true })
  fs.writeFileSync(path.join(workspace, 'README.md'), '# Terminal model matrix fixture\n')

  await page.route('**/farming/api/codex/models**', route => route.fulfill({
    json: { catalog: TERMINAL_MODEL_CATALOG.map(model => model.value === 'gpt-5.6-sol'
      ? { ...model, serviceTiers: [...model.serviceTiers, { value: 'ultrafast', label: 'Ultrafast', description: 'Fastest responses' }] }
      : model), source: 'fixture' },
  }))
  const terminalProfiles: Array<{ model: string; reasoning: string; serviceTier: string }> = []
  const profileGates: Array<ReturnType<typeof deferred>> = []
  await page.route(/\/farming\/api\/agents\/[^/]+\/codex-terminal-profile$/, async route => {
    const body = route.request().postDataJSON() as { model: string; effort: string; serviceTier: string }
    terminalProfiles.push({
      model: body.model,
      reasoning: body.effort,
      serviceTier: body.serviceTier,
    })
    const gate = deferred()
    profileGates.push(gate)
    await gate.promise
    await route.fulfill({ json: { profile: body } })
  })
  const settingsResponse = await page.request.post('/farming/api/settings', {
    data: {
      appearance: 'dark',
      codexModel: 'gpt-5.6-terra',
      codexReasoningEffort: 'medium',
      codexServiceTier: 'default',
      codexModelPreset: 'gpt-5.6-terra:medium',
      agentLaunchProfiles: {
        codex: {
          approvalMode: 'approve',
          model: 'gpt-5.6-terra',
          reasoningEffort: 'medium',
          serviceTier: 'default',
          modelPreset: 'gpt-5.6-terra:medium',
        },
      },
    },
  })
  expect(settingsResponse.ok()).toBeTruthy()
  const agentResponse = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex --farming-fixture-idle-profile', workspace, agentRuntimeMode: 'terminal' },
  })
  expect(agentResponse.ok()).toBeTruthy()
  const agentPayload = await agentResponse.json() as { agentId?: string }
  expect(agentPayload.agentId).toBeTruthy()
  const agentId = agentPayload.agentId as string

  await openFarming(page)
  const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.locator('body')).toHaveAttribute('data-appearance', 'dark')

  const picker = page.getByTestId('code-composer-model-picker')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-terra:medium')
  await picker.click()
  const menu = page.getByTestId('code-model-menu')
  await expect(menu).toBeVisible()
  await expect(page.getByTestId('code-model-matrix-picker')).toHaveAttribute('data-advanced', 'closed')

  const target = page.getByTestId('code-model-matrix-cell-luna-max')
  await target.click()
  await expect(target).toBeDisabled()
  await expect.poll(() => profileGates.length).toBe(1)
  profileGates[0]!.resolve()
  await expect(page.locator('.code-model-matrix-current')).toHaveText('5.6-Luna · max')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-luna:max')
  await expect(target).toBeEnabled()

  const fast = page.getByRole('button', { name: 'Fast mode' })
  await fast.click()
  await expect(fast).toBeDisabled()
  await expect(fast).toHaveAttribute('aria-pressed', 'true')
  await expect(picker.locator('.code-composer-speed-active')).toHaveCount(1)
  await expect.poll(() => profileGates.length).toBe(2)
  profileGates[1]!.resolve()
  await expect(fast).toBeEnabled()
  expect(terminalProfiles).toEqual([
    { model: 'gpt-5.6-luna', reasoning: 'max', serviceTier: 'default' },
    { model: 'gpt-5.6-luna', reasoning: 'max', serviceTier: 'priority' },
  ])

  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect(page.getByTestId('code-model-matrix-advanced')).toHaveAttribute('aria-hidden', 'false')
  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect(menu.locator('.code-model-matrix')).toHaveAttribute('aria-hidden', 'false')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-luna:max')
  const astra = page.getByTestId('code-model-matrix-cell-astra-high')
  await astra.click()
  await expect.poll(() => profileGates.length).toBe(3)
  profileGates[2]!.resolve()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6-astra:high')
  expect(terminalProfiles[2]).toEqual({ model: 'gpt-6-astra', reasoning: 'high', serviceTier: 'priority' })

  await page.getByTestId('code-model-matrix-cell-sol-high').click()
  await expect.poll(() => profileGates.length).toBe(4)
  profileGates[3]!.resolve()
  const speed = menu.getByRole('group', { name: 'Speed' })
  await expect(speed.getByRole('menuitemradio', { name: 'Fast', exact: true })).toHaveAttribute('aria-checked', 'true')
  const ultrafast = speed.getByRole('menuitemradio', { name: 'Ultrafast' })
  await ultrafast.click()
  await expect(ultrafast).toBeDisabled()
  await expect.poll(() => profileGates.length).toBe(5)
  expect(terminalProfiles[4]).toEqual({ model: 'gpt-5.6-sol', reasoning: 'high', serviceTier: 'ultrafast' })
  profileGates[4]!.resolve()
  await expect(ultrafast).toBeEnabled()
  await expect(ultrafast).toHaveAttribute('aria-checked', 'true')
  await expect(picker.locator('.code-composer-speed-active')).toHaveText('Ultrafast')
})

test('Terminal Codex keeps live profile controls disabled while a turn is active', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'terminal-model-matrix-busy')
  fs.mkdirSync(workspace, { recursive: true })
  await page.route('**/farming/api/codex/models**', route => route.fulfill({
    json: { catalog: TERMINAL_MODEL_CATALOG, source: 'fixture' },
  }))
  await page.request.post('/farming/api/settings', {
    data: {
      codexModel: 'gpt-5.6-sol',
      codexReasoningEffort: 'high',
      codexServiceTier: 'default',
      codexModelPreset: 'gpt-5.6-sol:high',
    },
  })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'terminal' },
  })
  expect(response.ok()).toBeTruthy()
  const payload = await response.json() as { agentId?: string }
  expect(payload.agentId).toBeTruthy()

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${payload.agentId}"]`).click()
  const picker = page.getByTestId('code-composer-model-picker')
  await picker.click()
  const fast = page.getByRole('button', { name: 'Fast mode' })
  await expect(fast).toBeDisabled()
  await expect(page.getByTestId('code-model-matrix-cell-sol-high')).toBeDisabled()
})

test('Terminal Codex refreshes on every opening and reports failure without stale choices', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'terminal-model-catalog-expiry')
  fs.mkdirSync(workspace, { recursive: true })


  let catalogRequests = 0
  await page.route('**/farming/api/codex/models**', route => {
    catalogRequests += 1
    if (catalogRequests === 1) {
      return route.fulfill({ json: { catalog: TERMINAL_MODEL_CATALOG, source: 'fixture' } })
    }
    return route.fulfill({
      status: 504,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'Codex model catalog timed out after 15000ms',
        code: 'CODEX_MODELS_TIMEOUT',
      }),
    })
  })

  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'terminal' },
  })
  const { agentId } = await response.json() as { agentId: string }
  await page.request.post('/farming/api/settings', {
    data: {
      codexModel: 'gpt-5.6-terra',
      codexReasoningEffort: 'medium',
      codexServiceTier: 'default',
      codexModelPreset: 'gpt-5.6-terra:medium',
      agentLaunchProfiles: {
        codex: {
          model: 'gpt-5.6-terra',
          reasoningEffort: 'medium',
          serviceTier: 'default',
          modelPreset: 'gpt-5.6-terra:medium',
        },
      },
    },
  })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()

  const picker = page.getByTestId('code-composer-model-picker')
  await picker.click()
  await expect(page.getByTestId('code-model-matrix-picker')).toBeVisible()
  await picker.click()

  await picker.click()

  await expect(page.getByTestId('code-copy-toast')).toHaveText('Codex model catalog timed out after 15000ms')
  await expect(page.getByTestId('code-model-matrix-picker')).toHaveCount(0)
  expect(catalogRequests).toBe(2)
})

test('Terminal picker follows the active footer instead of the global launch profile', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'terminal-live-model-profile')
  fs.mkdirSync(workspace, { recursive: true })
  await page.route('**/farming/api/codex/models**', route => route.fulfill({
    json: { catalog: TERMINAL_MODEL_CATALOG, source: 'fixture' },
  }))
  const terminalProfiles: MatrixState[] = []
  await page.route(/\/farming\/api\/agents\/[^/]+\/codex-terminal-profile$/, async route => {
    const body = route.request().postDataJSON() as { model: string; effort: string; serviceTier: string }
    terminalProfiles.push({
      model: body.model,
      reasoning: body.effort,
      fast: body.serviceTier === 'priority',
    })
    await route.fulfill({ json: { profile: body } })
  })
  await page.request.post('/farming/api/settings', {
    data: {
      codexModel: 'gpt-5.5',
      codexReasoningEffort: 'medium',
      codexServiceTier: 'default',
      codexModelPreset: 'gpt-5.5:medium',
      agentLaunchProfiles: {
        codex: {
          model: 'gpt-5.5',
          reasoningEffort: 'medium',
          serviceTier: 'default',
          modelPreset: 'gpt-5.5:medium',
        },
      },
    },
  })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex --farming-fixture-live-profile', workspace, agentRuntimeMode: 'terminal' },
  })
  const { agentId } = await response.json() as { agentId: string }

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const picker = page.getByTestId('code-composer-model-picker')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-5.6-sol:xhigh')
  await expect(picker.locator('.code-composer-speed-active')).toHaveCount(1)
  await picker.click()
  await expect(page.getByTestId('code-model-matrix-picker')).toBeVisible()
  await expect(page.getByTestId('code-model-matrix-cell-sol-xhigh')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('button', { name: 'Fast mode' })).toHaveAttribute('aria-pressed', 'true')

  await page.getByTestId('code-model-matrix-cell-sol-high').click()
  await expect.poll(() => terminalProfiles).toEqual([
    { model: 'gpt-5.6-sol', reasoning: 'high', fast: true },
  ])
})

for (const { provider, command } of [
  { provider: 'claude', command: 'claude' },
  { provider: 'opencode', command: 'opencode' },
  { provider: 'qoder', command: 'qodercli' },
  { provider: 'qwen', command: 'qwen' },
] as const) {
  test(`Terminal ${provider} hides model controls because it has no live profile adapter`, async ({ page, workspaceRoot }) => {
    const workspace = path.join(workspaceRoot, `terminal-model-capabilities-${provider}`)
    fs.mkdirSync(workspace, { recursive: true })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command, workspace, agentRuntimeMode: 'terminal' },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }

    await openFarming(page)
    const row = page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`)
    await expect(row).toBeVisible()
    await row.click()
    await expect(page.locator('.code-composer')).toBeVisible()
    await expect(page.getByTestId('code-composer-model-picker')).toHaveCount(0)
  })
}

test('Terminal matrix explains unavailable Fast and Ultra without changing layout', async ({ page, workspaceRoot }) => {
  const workspace = path.join(workspaceRoot, 'terminal-model-matrix-limited')
  fs.mkdirSync(workspace, { recursive: true })
  const limitedCatalog = TERMINAL_MODEL_CATALOG.map(model => ({
    ...model,
    reasoningLevels: model.reasoningLevels.filter(reasoning => reasoning.value !== 'ultra'),
    serviceTiers: model.serviceTiers.filter(tier => tier.value !== 'priority'),
  }))
  await page.route('**/farming/api/codex/models**', route => route.fulfill({
    json: { catalog: limitedCatalog, source: 'fixture' },
  }))
  await page.request.post('/farming/api/settings', {
    data: {
      codexModel: 'gpt-5.6-sol',
      codexReasoningEffort: 'xhigh',
      codexServiceTier: 'default',
      agentLaunchProfiles: {
        codex: {
          model: 'gpt-5.6-sol',
          reasoningEffort: 'xhigh',
          serviceTier: 'default',
        },
      },
    },
  })
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace, agentRuntimeMode: 'terminal' },
  })
  const { agentId } = await response.json() as { agentId: string }

  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  await page.getByTestId('code-composer-model-picker').click()

  const ultra = page.getByRole('button', { name: /Ultra reasoning unavailable/ })
  const fast = page.getByRole('button', { name: /Fast mode unavailable/ })
  await expect(ultra).toBeDisabled()
  await expect(fast).toBeDisabled()
  await expect(ultra.locator('xpath=..')).toHaveAttribute(
    'title',
    'Ultra is not offered for this model by the active Codex CLI.'
  )
  await expect(fast).toHaveAttribute(
    'title',
    'Fast is not offered for this model by the active Codex CLI.'
  )
  await expect(page.getByTestId('code-model-matrix-picker')).toHaveAttribute('data-ultra', 'off')
  await expect(page.getByTestId('code-model-matrix-picker')).toHaveAttribute('data-fast', 'off')
})

for (const runtime of ['chat', 'terminal'] as const) {
  test(`Composer ${runtime} labels preserve descenders when truncation is enabled`, async ({ page, workspaceRoot }, testInfo) => {
    const profile = { model: 'gpt-6-astra', reasoningEffort: 'high', serviceTier: 'priority', modelPreset: 'gpt-6-astra:high' }
    await page.request.post('/farming/api/settings', { data: { agentLaunchProfiles: { codex: profile } } })
    await page.route('**/farming/api/codex/models**', route => route.fulfill({
      json: { catalog: TERMINAL_MODEL_CATALOG, source: 'fixture' },
    }))
    await page.route(/\/farming\/api\/agents\/[^/]+\/codex-terminal-profile$/, route => route.fulfill({ json: { profile: route.request().postDataJSON() } }))
    const snapshot = sessionSnapshot({ model: 'gpt-6-astra', reasoning: 'high', fast: true })
    snapshot.configOptions[0] = { ...snapshot.configOptions[0]!, options: [{ value: 'gpt-6-astra', name: 'GPT 6.0 Astra' }] }
    snapshot.configOptions[1] = { ...snapshot.configOptions[1]!, options: [{ value: 'high', name: 'High' }] }
    await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, route => route.fulfill({ json: { session: snapshot } }))
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: runtime === 'chat' ? 'claude' : 'codex --farming-fixture-idle-profile', workspace: workspaceRoot, agentRuntimeMode: runtime },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const picker = page.getByTestId(runtime === 'chat' ? 'code-acp-model-picker' : 'code-composer-model-picker')
    if (runtime === 'terminal') {
      await picker.click()
      await page.getByRole('radio', { name: 'GPT 6.0 Astra, high', exact: true }).click()
      await picker.click()
    }
    await expect(picker).toHaveAttribute('data-agent-model-preset', 'gpt-6-astra:high')
    await page.evaluate(() => document.fonts.ready)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.mouse.move(10, 10)
      if (width === 390) await expect(page.locator('body')).toHaveClass(/code-compact-layout/)
      for (const appearance of ['light', 'dark', 'paper']) {
        await page.evaluate(value => {
          document.documentElement.dataset.appearance = value
          document.body.dataset.appearance = value
        }, appearance)
        const labels = picker.locator('.code-composer-model-label:visible, .code-composer-model-picker-muted:visible')
        await expect(labels).toHaveCount(2)
        const geometry = await composerLabelInk(labels)
        await testInfo.attach(`composer-label-ink-${runtime}-${width}-${appearance}`, {
          body: Buffer.from(JSON.stringify(geometry, null, 2)), contentType: 'application/json',
        })
        for (const label of geometry) {
          expect(label.overflow).toBe('hidden')
          expect(label.textOverflow).toBe('ellipsis')
          expect(label.whiteSpace).toBe('nowrap')
          expect(label.inkAscent).toBeGreaterThan(0)
          expect(label.inkTop, `${label.text}: ascender exceeds line box`).toBeGreaterThanOrEqual(label.clipTop)
          expect(label.inkBottom, `${label.text}: descender exceeds line box`).toBeLessThanOrEqual(label.clipBottom)
        }
        // Preserve paired visual evidence, but do not equate whole-control PNG
        // bytes with text clipping: overflow changes may alter rasterization.
        if (width === 1440) {
          const clipped = await picker.screenshot({ path: testInfo.outputPath(`composer-label-${runtime}-${appearance}-clipped.png`), animations: 'disabled' })
          await labels.evaluateAll(elements => elements.forEach(element => { (element as HTMLElement).style.overflow = 'visible' }))
          try {
            const unclipped = await picker.screenshot({ path: testInfo.outputPath(`composer-label-${runtime}-${appearance}-unclipped.png`), animations: 'disabled' })
            await testInfo.attach(`composer-label-raster-${runtime}-${appearance}`, {
              body: Buffer.from(JSON.stringify({ identicalControlPng: clipped.equals(unclipped) })), contentType: 'application/json',
            })
          } finally {
            await labels.evaluateAll(elements => elements.forEach(element => { (element as HTMLElement).style.removeProperty('overflow') }))
          }
          // Prove the geometry oracle rejects a genuinely clipped line box.
          await labels.evaluateAll(elements => elements.forEach(element => { (element as HTMLElement).style.lineHeight = '8px' }))
          try {
            const clippedGeometry = await composerLabelInk(labels)
            await testInfo.attach(`composer-label-negative-control-${runtime}-${appearance}`, {
              body: Buffer.from(JSON.stringify(clippedGeometry, null, 2)), contentType: 'application/json',
            })
            expect(clippedGeometry.some(label => label.inkTop < label.clipTop || label.inkBottom > label.clipBottom)).toBe(true)
          } finally {
            await labels.evaluateAll(elements => elements.forEach(element => { (element as HTMLElement).style.removeProperty('line-height') }))
          }
        }
        await picker.click({ trial: true })
        await page.mouse.move(10, 10)
        const image = await picker.screenshot({ path: testInfo.outputPath(`composer-label-${runtime}-${width}-${appearance}.png`), animations: 'disabled' })
        expect(image.length).toBeGreaterThan(100)
      }
    }
  })
}

test('Gemini element catalog shows the quantum excited-state scope without unsupported Ultra or Fast controls', async ({ page, workspaceRoot }, testInfo) => {
  const workspace = path.join(workspaceRoot, 'gemini-quantum-matrix')
  fs.mkdirSync(workspace, { recursive: true })
  const agentId = await createAcpAgent(page, workspace, 'agy')

  const geminiModels = [
    { value: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { value: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
    { value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
    { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
    { value: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
    { value: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)' },
    { value: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
    { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  ]
  const fourLevels = [
    { value: 'low', name: 'Low' },
    { value: 'medium', name: 'Medium' },
    { value: 'high', name: 'High' },
    { value: 'xhigh', name: 'Extra' },
  ]
  const threeLevels = fourLevels.slice(0, 3)
  let currentModel = 'gemini-4-neon'
  let currentThought = 'high'

  // Faithfully mirrors real agy ACP: Orchestrator models omit thought_level,
  // while Carbon/Opus/Sonnet advertise only low/medium/high.
  const levelsForModel = (model: string) => {
    if (model.includes('orchestrator')) return null
    if (model === 'gemini-4-carbon' || model === 'claude-opus-5-5' || model === 'claude-sonnet-5-5') return threeLevels
    return fourLevels
  }
  const snapshot = () => {
    const levels = levelsForModel(currentModel)
    const configOptions: Array<Record<string, unknown>> = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: currentModel, options: geminiModels },
    ]
    if (levels) {
      if (!levels.some(option => option.value === currentThought)) currentThought = 'high'
      configOptions.push({
        id: 'thought_level',
        name: 'Thinking Level',
        category: 'thought_level',
        type: 'select',
        currentValue: currentThought,
        options: levels,
      })
    }
    return {
      provider: 'agy',
      sessionId: 'gemini-quantum-session',
      state: 'ready',
      error: '',
      stopReason: '',
      availableCommands: [],
      currentModeId: '',
      modes: null,
      configOptions,
      usage: null,
    }
  }

  const patchPayloads: Array<Array<{ configId?: string; value?: string }>> = []
  let heldPatch: { release: () => void; started: Promise<void>; markStarted: () => void } | null = null
  let nextPatchDeferred = false
  let deferredConfigOptionsState: Array<{ configId: string; value: string }> = []
  const armHeldPatch = () => {
    let release!: () => void
    let markStarted!: () => void
    const started = new Promise<void>(resolve => { markStarted = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    heldPatch = { release, started, markStarted }
    return {
      started,
      release: () => { release(); heldPatch = null },
      wait: () => gate,
    }
  }
  let activeHoldGate: (() => Promise<void>) | null = null
  await page.route(/\/farming\/api\/agents\/[^/]+\/acp-session(?:\?includeEntries=0)?$/, async route => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as {
        configId?: string
        value?: string
        configOptions?: Array<{ configId?: string; value?: string }>
      }
      const changes = Array.isArray(body.configOptions)
        ? body.configOptions
        : body.configId ? [{ configId: body.configId, value: body.value }] : []
      patchPayloads.push(changes)
      if (heldPatch && activeHoldGate) {
        heldPatch.markStarted()
        await activeHoldGate()
      }
      if (nextPatchDeferred) {
        deferredConfigOptionsState = changes.flatMap(change => (
          change.configId && typeof change.value === 'string'
            ? [{ configId: change.configId, value: change.value }]
            : []
        ))
        await route.fulfill({
          json: {
            sessionId: 'gemini-quantum-session',
            deferred: true,
            configOptions: snapshot().configOptions,
            deferredConfigOptions: deferredConfigOptionsState,
          },
        })
        return
      }
      const appliedConfigOptions: Array<{
        configId: string
        appliedConfigId?: string
        value: string | null
        status: 'applied' | 'clamped' | 'omitted'
      }> = []
      for (const change of changes) {
        if (change.configId === 'model' && typeof change.value === 'string') {
          currentModel = change.value
          const nextLevels = levelsForModel(currentModel)
          if (nextLevels && !nextLevels.some(option => option.value === currentThought)) currentThought = 'high'
          appliedConfigOptions.push({ configId: 'model', value: currentModel, status: 'applied' })
        } else if (change.configId === 'thought_level' && typeof change.value === 'string') {
          const levels = levelsForModel(currentModel)
          if (!levels) {
            if (changes.some(item => item.configId === 'model')) {
              appliedConfigOptions.push({ configId: 'thought_level', value: null, status: 'omitted' })
              continue
            }
            await route.fulfill({ status: 400, json: { error: 'ACP Agent did not advertise config option thought_level' } })
            return
          }
          const clamped = !levels.some(option => option.value === change.value)
          currentThought = clamped ? 'high' : change.value
          appliedConfigOptions.push({
            configId: 'thought_level',
            appliedConfigId: 'thought_level',
            value: currentThought,
            status: clamped ? 'clamped' : 'applied',
          })
        }
      }
      await route.fulfill({
        json: {
          sessionId: 'gemini-quantum-session',
          configOptions: snapshot().configOptions,
          appliedConfigOptions,
        },
      })
      return
    }
    await route.fulfill({
      json: {
        session: {
          ...snapshot(),
          deferredConfigOptions: deferredConfigOptionsState,
        },
      },
    })
  })

  await page.request.post('/farming/api/settings', { data: { appearance: 'paper', language: 'zh' } })
  await openFarming(page)
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()

  const picker = page.getByTestId('code-acp-model-picker')
  await expect(picker).toBeEnabled()
  await picker.click()

  const menu = page.getByTestId('code-acp-model-menu')
  const matrix = page.getByTestId('code-model-matrix-picker')
  const scope = page.getByTestId('code-model-matrix-scope')
  const orchestrator = page.getByTestId('code-model-matrix-orchestrator')
  await expect(menu).toBeVisible()
  await expect(matrix).toHaveAttribute('data-quantum', 'on')
  await expect(matrix).toHaveAttribute('data-boosts', 'hidden')
  await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
  await expect(matrix).toHaveAttribute('data-neon-glow', 'on')
  await expect(scope).toBeVisible()
  await expect(scope).toHaveAttribute('data-quantum-kind', 'neon')
  await expect(scope).toHaveAttribute('data-quantum-mode', 'ne-2')
  await expect(scope.locator('.code-model-matrix-scope-status')).toHaveText('高')
  await expect(matrix.locator('.code-model-matrix-label-text')).toHaveText([
    '4 Neon',
    '4 Carbon',
    '4 Hydrogen',
    'Argon',
    'Opus 5.5',
    'Sonnet 5.5',
  ])

  // Unsupported Ultra and Fast controls are omitted for Gemini element catalogs
  await expect(matrix.locator('.code-model-matrix-rocker')).toHaveCount(0)
  await expect(matrix.locator('.code-model-matrix-fast')).toHaveCount(0)

  // Low/xhigh energy meter hits exact 0% and 100% bounds
  await matrix.getByRole('radio', { name: 'Gemini 4 Neon, 低', exact: true }).hover()
  await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*0%/)
  await matrix.getByRole('radio', { name: 'Gemini 4 Neon, 超高', exact: true }).hover()
  await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*100%/)

  // Opus uses clean step labels instead of fake percentages
  await matrix.getByRole('radio', { name: 'Claude Opus 5.5, 超高', exact: true }).hover()
  await expect(scope.locator('.code-model-matrix-scope-energy')).toHaveText('4 / 4')
  await expect(scope.locator('.code-model-matrix-scope-meter-fill')).toHaveAttribute('style', /width:\s*100%/)

  // Hovering previews Carbon valence state without mutating selection
  const carbonHigh = matrix.getByRole('radio', { name: 'Gemini 4 Carbon, 高', exact: true })
  await carbonHigh.hover()
  await expect(scope).toHaveAttribute('data-quantum-kind', 'carbon')
  await expect(scope).toHaveAttribute('data-quantum-mode', 'c-2')
  await expect(scope).toHaveAttribute('data-quantum-preview', 'true')
  await expect(scope.locator('.code-model-matrix-scope-status')).toHaveText('高')
  await expect(scope).toContainText('2s¹ 2p³')
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-neon:high')

  // Independent Orchestrator toggle ON & OFF with held PATCH:
  // Menu, matrix, switch, canvas DOM identity, 452px width, and keyboard focus must stay unbroken!
  await expect(orchestrator).toBeEnabled()
  await expect(orchestrator).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => {
    const win = window as typeof window & { __orchRefs?: Record<string, Element | null>; __orchRemoved?: boolean }
    win.__orchRefs = {
      menu: document.querySelector('[data-testid="code-acp-model-menu"]'),
      matrix: document.querySelector('[data-testid="code-model-matrix-picker"]'),
      orch: document.querySelector('[data-testid="code-model-matrix-orchestrator"]'),
      canvas: document.querySelector('.code-model-matrix-scope-canvas'),
    }
    win.__orchRemoved = false
    const mo = new MutationObserver(() => {
      if (!win.__orchRefs?.matrix?.isConnected || !win.__orchRefs?.orch?.isConnected) {
        win.__orchRemoved = true
      }
    })
    mo.observe(document.body, { childList: true, subtree: true })
  })
  const holdOn = armHeldPatch()
  activeHoldGate = holdOn.wait
  await orchestrator.focus()
  await orchestrator.click()
  await holdOn.started
  // While PATCH is in flight: IMMEDIATELY auto mode, same DOM nodes, 452px width, focus intact
  await expect(matrix).toHaveAttribute('data-orchestrator', 'on')
  await expect(matrix).toHaveAttribute('data-row-reasoning', 'auto')
  expect(Math.round((await menu.boundingBox())?.width ?? 0)).toBe(452)
  await expect(orchestrator).toBeFocused()
  holdOn.release()
  activeHoldGate = null
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-pro-orchestrator-neon:')
  expect(patchPayloads[patchPayloads.length - 1]).toEqual([
    { configId: 'model', value: 'gemini-pro-orchestrator-neon' },
  ])
  await expect(matrix).toBeVisible()
  await expect(matrix).toHaveAttribute('data-orchestrator', 'on')
  await expect(matrix).toHaveAttribute('data-row-reasoning', 'auto')
  await expect(orchestrator).toHaveAttribute('aria-pressed', 'true')
  await expect(scope).toHaveAttribute('data-quantum-kind', 'molecule')
  await expect(scope.locator('.code-model-matrix-scope-badge')).toHaveText('Mol · Ne')
  await expect(matrix.locator('.code-model-matrix-current')).toHaveText('Orchestrator (Neon)')
  await menu.screenshot({ path: testInfo.outputPath('gemini-quantum-orchestrator-paper.png'), animations: 'disabled' })

  // Toggle Orchestrator OFF with held PATCH -> zero collapse, zero unmount, focus preserved!
  const holdOff = armHeldPatch()
  activeHoldGate = holdOff.wait
  await orchestrator.click()
  await holdOff.started
  await expect(matrix).toBeVisible()
  await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
  await expect(matrix).toHaveAttribute('data-row-reasoning', 'steps')
  expect(Math.round((await menu.boundingBox())?.width ?? 0)).toBe(452)
  await expect(orchestrator).toBeFocused()
  holdOff.release()
  activeHoldGate = null
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-neon:high')

  // Verify ALL four DOM elements remained identical across the full ON -> OFF cycle!
  const identityCheck = await page.evaluate(() => {
    const win = window as typeof window & { __orchRefs?: Record<string, Element | null>; __orchRemoved?: boolean }
    return {
      removed: win.__orchRemoved,
      menuSame: win.__orchRefs?.menu === document.querySelector('[data-testid="code-acp-model-menu"]'),
      matrixSame: win.__orchRefs?.matrix === document.querySelector('[data-testid="code-model-matrix-picker"]'),
      orchSame: win.__orchRefs?.orch === document.querySelector('[data-testid="code-model-matrix-orchestrator"]'),
      canvasSame: win.__orchRefs?.canvas === document.querySelector('.code-model-matrix-scope-canvas'),
    }
  })
  expect(identityCheck).toEqual({
    removed: false,
    menuSame: true,
    matrixSame: true,
    orchSame: true,
    canvasSame: true,
  })

  // Clamped Carbon xhigh -> Carbon high must NOT show an ACP error banner or roll back!
  await matrix.getByRole('radio', { name: 'Gemini 4 Carbon, 超高', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-carbon:high')
  await expect(page.getByTestId('code-acp-error')).toHaveCount(0)
  await expect(matrix.getByRole('radio', { name: 'Gemini 4 Carbon, 超高', exact: true })).toHaveCount(0)

  // Right-click on a matrix cell must not mutate selection
  const patchCountBeforeRightClick = patchPayloads.length
  const neonLowBox = await matrix.getByRole('radio', { name: 'Gemini 4 Neon, 低', exact: true }).boundingBox()
  await page.mouse.click(neonLowBox!.x + neonLowBox!.width / 2, neonLowBox!.y + neonLowBox!.height / 2, { button: 'right' })
  await page.waitForTimeout(80)
  expect(patchPayloads.length).toBe(patchCountBeforeRightClick)

  // Busy-turn deferred Orchestrator OFF must keep matrix intact (no unmount!)
  await matrix.getByRole('radio', { name: 'Gemini 4 Neon, 高', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-neon:high')
  await orchestrator.click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-pro-orchestrator-neon:')
  nextPatchDeferred = true
  await orchestrator.click()
  await expect(page.getByTestId('code-acp-config-deferred')).toBeVisible()
  await expect(matrix).toBeVisible()
  await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
  nextPatchDeferred = false
  deferredConfigOptionsState = []
  await page.getByTestId('code-model-matrix-cell-gemini-4-neon-high').click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-neon:high')
  await orchestrator.click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-pro-orchestrator-neon:')

  await matrix.getByRole('radio', { name: 'Orchestrator (Carbon)', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-pro-orchestrator:')
  await expect(scope.locator('.code-model-matrix-scope-badge')).toHaveText('Mol · C')

  // Selecting Argon activates Orchestrator-only locked state without sending thought_level
  await matrix.getByRole('radio', { name: 'Orchestrator (Argon)', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-pro-orchestrator-argon:')
  await expect(orchestrator).toBeDisabled()
  await expect(orchestrator).toHaveAttribute('aria-pressed', 'true')
  await expect(scope.locator('.code-model-matrix-scope-badge')).toHaveText('Mol · Ar')

  // Clicking Hydrogen directly from Orchestrator cleanly exits Orchestrator and restores thought_level
  await matrix.getByRole('radio', { name: 'Gemini 4 Hydrogen, 高', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-hydrogen:high')
  await expect(orchestrator).toBeDisabled()
  await expect(orchestrator).toHaveAttribute('aria-pressed', 'false')

  // Return to Neon high and verify layout across appearances and viewports
  await matrix.getByRole('radio', { name: 'Gemini 4 Neon, 高', exact: true }).click()
  await expect(picker).toHaveAttribute('data-agent-model-preset', 'gemini-4-neon:high')
  await expect(matrix).toHaveAttribute('data-orchestrator', 'off')
  await expect(matrix).toHaveAttribute('data-neon-glow', 'on')

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => {
        document.documentElement.dataset.appearance = value
        document.body.dataset.appearance = value
      }, appearance)
      await page.mouse.move(10, 10)
      await expect(menu).toBeVisible()
      const menuBox = await menu.boundingBox()
      const scopeBox = await scope.boundingBox()
      const surfaceBox = await matrix.locator('.code-model-matrix-surface').boundingBox()
      expect(menuBox!.x).toBeGreaterThanOrEqual(0)
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(width)
      expect(scopeBox!.width).toBeGreaterThan(80)
      expect(surfaceBox!.width).toBeGreaterThan(100)
      if (width === 1440) {
        expect(scopeBox!.x + scopeBox!.width).toBeLessThanOrEqual(surfaceBox!.x)
      } else {
        expect(scopeBox!.y + scopeBox!.height).toBeLessThanOrEqual(surfaceBox!.y)
      }
      await expect.poll(() => matrix.evaluate(element => (
        Array.from(element.querySelectorAll('.code-model-matrix-label-text'))
          .every(node => node.scrollWidth <= node.clientWidth)
      ))).toBe(true)
      const capturePath = testInfo.outputPath(`gemini-quantum-${width}-${appearance}.png`)
      await menu.screenshot({ path: capturePath, animations: 'disabled' })
      await testInfo.attach(`gemini-quantum-${width}-${appearance}`, { path: capturePath, contentType: 'image/png' })
    }
  }

  // Advanced toggle still collapses to 280px and returns cleanly
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect.poll(async () => Math.round((await menu.boundingBox())?.width ?? 0)).toBe(280)
  await page.getByTestId('code-model-matrix-advanced-toggle').click()
  await expect.poll(async () => Math.round((await menu.boundingBox())?.width ?? 0)).toBe(452)
})
