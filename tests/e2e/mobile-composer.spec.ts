import type { Locator, Page } from '@playwright/test'
import type { InputMessage } from '../../src/types/messages'
import type { ComposerInputElement } from '../../src/components/code/composer-input-element'
import { expectValue, selectText, selection } from './composer-test-input'
import fs from 'node:fs'
import path from 'node:path'
import { expect, openFarming, terminalCheckpointOutput, terminalRows, test } from './fixtures'

const longDraft = `你来做一个长任务
1.先clone velox到本地reference目录下，然后和我们runtime的实现比对优劣。注意这个比对必须是用实际测试比对的，有针对实际数据处理的性能数字并且和cpu与内存细化等硬件细化指标做量化分析。
2.然后请下载tpcds构造10TB数据的代码库，现在我们的10tb测试会用partitioned hash join。之前有反馈这种hash join算法会有较多随机内存访问，导致内存带宽打满。请你仔细分析并基于构造的数据复现，比如catalog sales 和returns的 partitioned hash join。复现性能问题后，再看看velox在这上面的效果，与我们的对比，找到我们的优化空间，并实际验证有效。
这个是个较长的研究和验证改进任务，请不要中途停下来，遇到问题想办法解决，直到达成目标，或证明目标无法达成。
8:57`

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

async function openTerminalComposer(page: Page, workspace: string, command: 'bash' | 'codex') {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command, workspace, agentRuntimeMode: 'terminal' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  const writes: unknown[] = []
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const message = JSON.parse(String(payload)) as InputMessage
    if (message.type === 'input' && message.agentId === agentId) writes.push(message.input ?? message.inputParts)
  }))
  await openFarming(page)
  await page.getByTestId('code-mobile-menu').tap()
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).tap()
  await page.waitForFunction(id => window.__farmingTerminalTest?.isReady(id), agentId)
  const input = page.getByTestId('code-composer-input')
  const send = page.getByTestId('code-composer-send')
  return { agentId, input, send, writes }
}

// Use the native textarea edit path. IMEs differ in when (or whether) they
// report the committed candidate through a final input event.
async function composeCandidate(input: Locator, committed: string, spelling = '', finalInput: 'before' | 'after' | 'none' = 'none') {
  await input.evaluate((element, { spelling, committed, finalInput }) => {
    const textarea = element as HTMLTextAreaElement
    const start = textarea.selectionStart
    const notify = (data: string, isComposing: boolean) => textarea.dispatchEvent(new InputEvent('input', {
      bubbles: true, inputType: isComposing ? 'insertCompositionText' : 'insertText', data, isComposing,
    }))
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (spelling) {
      textarea.setRangeText(spelling, start, textarea.selectionEnd, 'end')
      notify(spelling, true)
    }
    textarea.setRangeText(committed, start, textarea.selectionEnd, 'end')
    if (finalInput === 'before') notify(committed, true)
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: committed }))
    if (finalInput === 'after') notify(committed, false)
  }, { spelling, committed, finalInput })
}

test('mobile Terminal sends committed IME candidates once even without a final input event', async ({ page, workspaceRoot }) => {
  const { agentId, input, send, writes } = await openTerminalComposer(page, workspaceRoot, 'bash')
  const prefix = "printf 'IME:%s\\n' "
  const expected: string[] = []
  for (const scenario of [
    { initial: '', spelling: '', committed: prefix + '选词', finalInput: 'none' },
    { initial: prefix, spelling: 'tihuan', committed: '替换', finalInput: 'none' },
    { initial: prefix, spelling: 'zhongwen', committed: '中文', finalInput: 'after' },
    { initial: prefix, spelling: 'shouji', committed: '手机', finalInput: 'before' },
  ] as const) {
    await input.tap()
    if (scenario.initial) await page.keyboard.insertText(scenario.initial)
    await composeCandidate(input, scenario.committed, scenario.spelling, scenario.finalInput)
    const command = scenario.initial + scenario.committed
    await expect(send).toHaveAttribute('data-action', 'send')
    await expect(input).toHaveValue(command)
    expect(writes).toEqual(expected)
    await send.tap()
    await expect(input).toHaveValue('')
    const output = 'IME:' + command.slice(prefix.length)
    await expect.poll(async () => (await terminalRows(page, agentId, 30)).filter(row => row.trim() === output)).toHaveLength(1)
    expected.push(command + '\r')
    expect(writes).toEqual(expected)
  }
})

test('mobile Terminal keeps surrounding text through IME cancellation and consecutive selections', async ({ page, workspaceRoot }) => {
  const { agentId, input, send, writes } = await openTerminalComposer(page, workspaceRoot, 'bash')
  await input.tap()
  await composeCandidate(input, '', 'quxiao')
  await expect(input).toHaveValue('')
  await expect(send).toBeDisabled()
  await page.getByTestId('code-composer-editor-toggle').tap()
  const prefix = "printf 'IME:%s\\n' A"
  await input.fill(prefix + 'oldB')
  await selectText(input, prefix.length, prefix.length + 3)
  await composeCandidate(input, '你好', 'nihao')
  await composeCandidate(input, '', 'quxiao')
  await composeCandidate(input, '世界', 'shijie')
  const command = prefix + '你好世界B'
  await expect(input).toHaveValue(command)
  expect(writes).toEqual([])
  await send.tap()
  await expect(input).toHaveValue('')
  await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain('IME:A你好世界B')
  expect(writes).toEqual([command + '\r'])
})

test('mobile Terminal preserves the IME commit in a busy Codex follow-up', async ({ page, workspaceRoot }) => {
  const { agentId, input, send, writes } = await openTerminalComposer(page, workspaceRoot, 'codex')
  await expect(send).toHaveAttribute('data-action', 'interrupt')
  await input.tap()
  await composeCandidate(input, '选词测试', 'xuanciceshi')
  await send.tap()
  await expect(input).toHaveValue('')
  await expect(page.getByTestId('code-pending-followup-row')).toContainText('选词测试')
  expect(writes).toEqual([])
  await page.getByTestId('code-pending-followup-send-next').tap()
  await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain('选词测试')
  expect(writes).toEqual([[{ type: 'paste', text: '选词测试' }, '\r']])
})

test('mobile Terminal accepts Chromium IME commits and cancellations', async ({ page, workspaceRoot, browserName }) => {
  test.skip(browserName !== 'chromium', 'Input.imeSetComposition requires Chromium')
  const { agentId, input, send, writes } = await openTerminalComposer(page, workspaceRoot, 'bash')
  const cdp = await page.context().newCDPSession(page)
  const compose = (text: string) => cdp.send('Input.imeSetComposition', {
    text, selectionStart: text.length, selectionEnd: text.length,
  })
  try {
    await input.tap()
    await compose('pin')
    await expect(input).toHaveValue('pin')
    await compose('')
    await expect(input).toHaveValue('')
    await expect(send).toBeDisabled()
    const prefix = "printf 'IME:%s\\n' "
    await page.keyboard.insertText(prefix)
    await compose('zhong')
    await compose('zhongwen')
    await cdp.send('Input.insertText', { text: '中文' })
    await compose('shuru')
    await cdp.send('Input.insertText', { text: '输入' })
    expect(writes).toEqual([])
    await send.tap()
    await expect(input).toHaveValue('')
    await expect.poll(() => terminalCheckpointOutput(page, agentId)).toContain('IME:中文输入')
    expect(writes).toEqual([prefix + '中文输入\r'])
  } finally {
    await cdp.detach()
  }
})

for (const appearance of ['light', 'dark', 'paper']) {
  test(`mobile Chat recovers a native caret at the non-editable input boundary (${appearance})`, async ({ page, workspaceRoot }, testInfo) => {
    test.setTimeout(90_000)
    await page.request.post('/farming/api/settings', { data: { appearance, language: 'en' } })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: 'codex', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId('code-acp-composer-input')
    const modifier = await page.evaluate(() => /Mac|iP(hone|ad|od)/.test(navigator.platform) ? 'Meta' : 'Control')
    for (const expanded of [false, true]) {
      if (expanded) await page.getByTestId('code-composer-editor-toggle').click()
      for (const format of ['empty', 'paragraph', 'list', 'code']) {
        for (const edge of ['start', 'end'] as const) {
          // Prepare a committed document fixture. Native deletion is exercised
          // separately, rather than becoming part of this recovery precondition.
          await input.evaluate(element => {
            const owner = element.parentElement as ComposerInputElement
            owner.value = ''
            owner.focus({ preventScroll: true })
          })
          await expectValue(input, '')
          const text = format === 'empty' ? '' : '首🐱行\n尾🧪行'
          if (text) {
            await input.evaluate((element, { format, text }) => {
              const data = new DataTransfer()
              data.setData('text/plain', text)
              data.setData('text/html', format === 'code' ? `<pre><code>${text}</code></pre>`
                : format === 'list' ? '<ul><li><p>首🐱行</p></li><li><p>尾🧪行</p></li></ul>'
                  : '<p><strong>首🐱行</strong></p><p><em>尾🧪行</em></p>')
              element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
            }, { format, text })
            await expectValue(input, text)
          }
          // Deliberately retain a different model position. The DOM edge, not the
          // stale model caret, must determine where typing continues.
          await selectText(input, text ? 1 : 0, text ? 1 : 0)
          // Inject the native dead state, not an emulation of UIKit's gesture:
          // selection is in the shell while the editable child retains focus.
          await input.evaluate((element, edge) => {
            const shell = element.parentElement!
            window.getSelection()!.collapse(shell, edge === 'start' ? 0 : shell.childNodes.length)
          }, edge)
          await expect(input).toBeFocused()
          await page.keyboard.insertText('继续')
          const edited = edge === 'start' ? `继续${text}` : `${text}继续`
          await expectValue(input, edited)
          // Structured paste closes the history group; an empty fixture reset
          // does not, so only those cases have a separate insertion to undo.
          if (text) {
            await page.keyboard.press(`${modifier}+z`)
            await expectValue(input, text)
            if (format === 'code') await expect(input.locator('pre code')).toHaveText(text)
            if (format === 'list') await expect(input.locator('li')).toHaveCount(2)
            if (format === 'paragraph') await expect(input.locator('strong')).toHaveText('首🐱行')
            await page.keyboard.press(`${modifier}+Shift+z`)
            await expectValue(input, edited)
          }
        }
      }
      const screenshot = await page.getByTestId('code-acp-composer').screenshot({
        path: testInfo.outputPath(`caret-boundary-${appearance}-${expanded ? 'expanded' : 'compact'}.png`),
        animations: 'disabled',
      })
      expect(screenshot.readUInt32BE(16)).toBeGreaterThan(100)
      expect(screenshot.readUInt32BE(20)).toBeGreaterThan(40)
    }
  })
}

test('mobile Chat horizontal caret movement stays on visible text in a wrapped draft', async ({ page, workspaceRoot }, testInfo) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json()
  await openFarming(page)
  await page.getByTestId('code-mobile-menu').click()
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const input = page.getByTestId('code-acp-composer-input')
  const draft = '首行' + '换行文字和 emoji 🐱 '.repeat(80) + '末尾'
  for (const appearance of ['light', 'dark', 'paper']) {
    await page.evaluate(value => { document.documentElement.dataset.appearance = document.body.dataset.appearance = value }, appearance)
    await input.fill(draft)
    await expectValue(input, draft)
    for (const edge of ['end', 'start'] as const) {
      // Native movement can stop between the paragraph and its editable root,
      // or immediately beside the scrolling shell while the editor owns focus.
      for (const boundary of ['document', 'shell-parent'] as const) {
        await input.evaluate((element, { edge, boundary }) => {
          const shell = element.parentElement!
          shell.scrollTop = edge === 'start' ? shell.scrollHeight : 0
          const parent = shell.parentNode!
          const node = boundary === 'document' ? element : parent
          const index = Array.from(parent.childNodes).indexOf(shell)
          const offset = boundary === 'document' ? (edge === 'start' ? 0 : element.childNodes.length)
            : index + Number(edge === 'end')
          window.getSelection()!.collapse(node, offset)
        }, { edge, boundary })
        await expect.poll(() => input.evaluate(element => {
          const selection = window.getSelection()!
          const caret = selection.getRangeAt(0).getBoundingClientRect()
          const viewport = element.parentElement!.getBoundingClientRect()
          return element.querySelector('p')!.contains(selection.focusNode) && caret.height > 0 &&
            caret.top >= viewport.top - 1 && caret.bottom <= viewport.bottom + 1
        })).toBe(true)
        const offset = edge === 'start' ? 0 : draft.length
        expect(await selection(input)).toEqual([offset, offset])
        if (boundary === 'shell-parent') {
          const shot = await page.getByTestId('code-acp-composer').screenshot({
            path: testInfo.outputPath(`caret-wrap-${appearance}-${edge}.png`), animations: 'disabled', caret: 'initial',
          })
          expect(shot.readUInt32BE(20)).toBeGreaterThan(60)
        }
        await input.evaluate((_el, edge) => window.getSelection()!.modify('move', edge === 'start' ? 'right' : 'left', 'character'), edge)
        await page.keyboard.insertText('验')
        const i = edge === 'start' ? 1 : draft.length - 1
        await expectValue(input, draft.slice(0, i) + '验' + draft.slice(i))
        await input.fill(draft)
      }
    }
  }
})

test('mobile Chat caret repair preserves native selection and composition ownership', async ({ page, workspaceRoot }) => {
  const response = await page.request.post('/farming/api/control/agents', {
    data: { command: 'codex', workspace: workspaceRoot, agentRuntimeMode: 'chat' },
  })
  expect(response.ok()).toBeTruthy()
  const { agentId } = await response.json() as { agentId: string }
  await openFarming(page)
  await page.getByTestId('code-mobile-menu').click()
  await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
  const input = page.getByTestId('code-acp-composer-input')
  await input.fill('输入边界')
  await expectValue(input, '输入边界')
  await selectText(input, 1, 3)
  await page.keyboard.insertText('替换')
  await expectValue(input, '输替换界')

  // A native range spanning the shell is a selection for copying, not a caret.
  expect(await input.evaluate(async element => {
    const shell = element.parentElement!
    const range = document.createRange()
    range.selectNodeContents(shell)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    return { anchorIsShell: selection.anchorNode === shell, collapsed: selection.isCollapsed, text: selection.toString().trim() }
  })).toEqual({ anchorIsShell: true, collapsed: false, text: '输替换界' })

  // Even while the editor retains focus, a selection outside its own surface
  // belongs to the page and must not be pulled back into the input.
  expect(await input.evaluate(element => {
    const selection = window.getSelection()!
    selection.collapse(document.body, 0)
    document.dispatchEvent(new Event('selectionchange'))
    return { outside: selection.anchorNode === document.body, focused: document.activeElement === element }
  })).toEqual({ outside: true, focused: true })

  await selectText(input, 0, 0)
  await input.dispatchEvent('compositionstart')
  expect(await input.evaluate(element => {
    const shell = element.parentElement!
    window.getSelection()!.collapse(shell, shell.childNodes.length)
    document.dispatchEvent(new Event('selectionchange'))
    return window.getSelection()!.anchorNode === shell
  })).toBe(true)
  await input.dispatchEvent('compositionend')
  await page.keyboard.insertText('中文')
  await expectValue(input, '输替换界中文')

  // beforeinput must reconcile synchronously if selectionchange has not arrived.
  expect(await input.evaluate(element => {
    const shell = element.parentElement!
    window.getSelection()!.collapse(shell, 0)
    element.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '首', bubbles: true }))
    return element.contains(window.getSelection()!.anchorNode)
  })).toBe(true)
  await page.keyboard.insertText('首')
  await expectValue(input, '首输替换界中文')

  // Starting IME is also an admission boundary, before ProseMirror owns its DOM.
  expect(await input.evaluate(element => {
    const shell = element.parentElement!
    window.getSelection()!.collapse(shell, shell.childNodes.length)
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    return element.contains(window.getSelection()!.anchorNode)
  })).toBe(true)
  await input.dispatchEvent('compositionend')
  await page.keyboard.insertText('尾')
  await expectValue(input, '首输替换界中文尾')

  // compositionend may arrive before the DOM observer has committed its final
  // text. Repair must not redraw the stale model over that pending native edit.
  await input.fill('初')
  await expectValue(input, '初')
  await input.dispatchEvent('compositionstart')
  await input.evaluate(element => {
    const text = element.querySelector('p')!.firstChild!
    text.textContent = '初中文'
    const shell = element.parentElement!
    window.getSelection()!.collapse(shell, shell.childNodes.length)
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }))
  })
  await expectValue(input, '初中文')
  await page.keyboard.insertText('续')
  await expectValue(input, '初中文续')

  const toggle = page.getByTestId('code-composer-editor-toggle')
  await toggle.focus()
  expect(await input.evaluate(element => {
    const shell = element.parentElement!
    window.getSelection()!.collapse(shell, 0)
    document.dispatchEvent(new Event('selectionchange'))
    return window.getSelection()!.anchorNode === shell
  })).toBe(true)
  await expect(toggle).toBeFocused()
})

for (const runtime of ['chat', 'terminal'] as const) {
  test(`mobile ${runtime} cursor boundaries keep accepting input`, async ({ page, workspaceRoot }) => {
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: runtime === 'chat' ? 'codex' : 'bash', workspace: workspaceRoot, agentRuntimeMode: runtime },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId(runtime === 'chat' ? 'code-acp-composer-input' : 'code-composer-input')
    await expect(input).toBeEditable()
    const prepareDraft = async (text: string) => {
      if (runtime === 'chat') {
        // Reset through the structured document owner, as in the native-caret fixtures above.
        await input.evaluate((element, value) => {
          const owner = element.parentElement as ComposerInputElement
          owner.value = value
          owner.focus({ preventScroll: true })
        }, text)
      } else {
        await input.fill(text)
      }
      await expectValue(input, text)
    }
    for (const text of ['', '边界测试', '第一行\n最后一行']) {
      for (const direction of ['left', 'right'] as const) {
        await prepareDraft(text)
        await selectText(input, direction === 'left' ? 0 : text.length, direction === 'left' ? 0 : text.length)
        for (let i = 0; i < 4; i++) await page.keyboard.press(direction === 'left' ? 'ArrowLeft' : 'ArrowRight')
        await expect(input).toBeFocused()
        // Do not refocus the input: the next native insertion must work as-is.
        await page.keyboard.insertText('继续')
        await expectValue(input, direction === 'left' ? `继续${text}` : `${text}继续`)
        if (runtime === 'chat') {
          await prepareDraft(text)
          await selectText(input, direction === 'left' ? 0 : text.length, direction === 'left' ? 0 : text.length)
          await input.evaluate((_element, direction) => {
            for (let i = 0; i < 4; i++) window.getSelection()!.modify('move', direction, 'character')
          }, direction)
          await page.keyboard.insertText('继续')
          await expectValue(input, direction === 'left' ? `继续${text}` : `${text}继续`)
        }
        // Native selection/deletion is its own observable action, not hidden
        // inside fixture setup for the next boundary.
        await selectText(input, 0, text.length + '继续'.length)
        await page.keyboard.press('Backspace')
        await expectValue(input, '')
      }
    }
  })
}

for (const runtime of ['chat', 'terminal'] as const) {
  test(`mobile ${runtime} long input scrolls and expands without replacing its draft`, async ({ page, workspaceRoot, browserName }, testInfo) => {
    const workspace = path.join(workspaceRoot, 'join-research')
    fs.mkdirSync(workspace, { recursive: true })
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: runtime === 'chat' ? 'codex' : 'bash', workspace, agentRuntimeMode: runtime },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    await page.request.post('/farming/api/settings', { data: { language: 'zh' } })
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const prefix = runtime === 'chat' ? 'code-acp-composer' : 'code-composer'
    const input = page.getByTestId(`${prefix}-input`)
    const composer = page.getByTestId(prefix)
    const scrollInput = runtime === 'chat' ? composer.locator('.code-rich-input') : input
    const toggle = page.getByTestId('code-composer-editor-toggle')
    await expect(input).toBeEditable()
    if (runtime === 'terminal') {
      await expect.poll(() => page.evaluate(id => ({
        ready: window.__farmingTerminalTest?.isReady(id) ?? false,
        error: document.querySelector('[data-testid="code-terminal-status-card"]')?.getAttribute('title') ?? null,
      }), agentId)).toEqual({ ready: true, error: null })
      await expect(page.getByTestId('code-terminal-status-card')).toHaveCount(0)
    }
    if (runtime === 'chat') {
      // Exercise the real composer over a completed turn, including embedded HTML.
      await input.fill('workspace inline visualization')
      await page.getByTestId(`${prefix}-send`).click()
      await expect(page.getByTestId('code-agent-transcript-inline-visualization')).toBeVisible()
      await expectValue(input, '')
    }
    await input.fill('简短任务')
    const shortHeight = await scrollInput.evaluate(element => element.clientHeight)
    const textGeometry = await input.evaluate(element => {
      const style = getComputedStyle(element)
      const inputBox = element.getBoundingClientRect()
      const composerBox = element.closest('.code-composer')!.getBoundingClientRect()
      const expandBox = element.closest('.code-composer')!.querySelector('[data-testid="code-composer-editor-toggle"]')!.getBoundingClientRect()
      const lineHeight = Number.parseFloat(style.lineHeight)
      const textTop = inputBox.top + Number.parseFloat(style.paddingTop)
      return {
        fontSize: Number.parseFloat(style.fontSize),
        lineHeight,
        leftInset: inputBox.left + Number.parseFloat(style.paddingLeft) - composerBox.left,
        topInset: textTop - composerBox.top,
        expandAlignment: Math.abs(textTop + lineHeight / 2 - (expandBox.top + expandBox.height / 2)),
      }
    })
    expect(textGeometry.fontSize).toBeGreaterThanOrEqual(16)
    expect(textGeometry.lineHeight / textGeometry.fontSize).toBeGreaterThanOrEqual(1.4)
    expect(textGeometry.leftInset).toBeGreaterThanOrEqual(16)
    expect(textGeometry.topInset).toBeGreaterThanOrEqual(8)
    expect(textGeometry.expandAlignment).toBeLessThanOrEqual(4)
    await input.fill(longDraft)
    await expect.poll(() => scrollInput.evaluate(element => element.clientHeight)).toBeGreaterThan(shortHeight + 60)
    const workView = page.getByTestId(runtime === 'chat' ? 'code-agent-chat-view' : 'code-agent-terminal-view')
    const expectUnfocusedComposerClearance = async () => {
      await input.evaluate(element => element.blur())
      await expect(input).not.toBeFocused()
      await expect.poll(async () => {
        const viewBox = await workView.boundingBox()
        const composerBox = await composer.boundingBox()
        return viewBox && composerBox ? viewBox.y + viewBox.height - composerBox.y : Number.POSITIVE_INFINITY
      }).toBeLessThanOrEqual(1)
    }
    await expect(input).toHaveAttribute('enterkeyhint', 'enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await scrollInput.evaluate(element => { element.scrollTop = 0 })
    const box = await scrollInput.boundingBox()
    if (!box) throw new Error('Composer has no visible bounds')
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page)
      try {
        // Chromium can emulate a taller viewport than its native content window.
        // Native gestures must start inside both, even when DOM hit testing works.
        const window = await cdp.send('Browser.getWindowForTarget')
        await cdp.send('Browser.setWindowBounds', { windowId: window.windowId, bounds: {
          width: Math.max(window.bounds.width, 500), height: Math.max(window.bounds.height, 1000),
        } })
        const x = box.x + box.width / 2
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: box.y + box.height - 10 }] })
        for (let step = 1; step <= 6; step++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: box.y + box.height - 10 - step * 16 }] })
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await expect.poll(() => scrollInput.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
        // Stop native fling before preparing a deterministic screenshot position.
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: box.y + 20 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      } finally { await cdp.detach() }
    } else {
      await scrollInput.evaluate(element => { element.scrollTop = 100 })
      await expect.poll(() => scrollInput.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
    }
    // Keep selection in the same mounted editor through presentation changes.
    const original = await input.elementHandle()
    await selectText(input, 25, 38)
    await scrollInput.evaluate(element => { element.scrollTop = 0 })
    for (const appearance of ['light', 'dark', 'paper'] as const) {
      await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
      await expectValue(input, longDraft)
      await page.evaluate(() => document.fonts.ready)
      await expectUnfocusedComposerClearance()
      await page.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-long-blurred.png`), animations: 'disabled', caret: 'hide' })
      // Prepare the geometry fixture through the same selection owner used
      // above; host keyboard modifiers differ from an emulated phone's platform.
      await input.focus()
      await selectText(input, 0, longDraft.length)
      await expect.poll(() => selection(input)).toEqual([0, longDraft.length])
      await input.press('Backspace')
      await expectValue(input, '')
      await expect.poll(() => scrollInput.evaluate(element => element.clientHeight)).toBeLessThanOrEqual(shortHeight + 1)
      await expectUnfocusedComposerClearance()
      await page.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-empty-blurred.png`), animations: 'disabled', caret: 'hide' })
      await input.fill('简短任务')
      await expectUnfocusedComposerClearance()
      await page.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-short.png`), animations: 'disabled', caret: 'hide' })
      await composer.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-input-row.png`), scale: 'css', animations: 'disabled', caret: 'hide' })
      await input.fill(longDraft)
      await expect.poll(() => scrollInput.evaluate(element => element.clientHeight)).toBeGreaterThan(shortHeight + 60)
      await input.press('Control+Home')
      await selectText(input, 0, 0)
      await scrollInput.evaluate(element => { element.scrollTop = 0 })
      await expect.poll(() => scrollInput.evaluate(element => element.scrollTop)).toBe(0)
      await page.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-compact.png`), animations: 'disabled', caret: 'hide' })
      await selectText(input, 25, 38)
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(composer).toHaveClass(/editor-expanded/)
      expect(await original?.evaluate(element => element === document.querySelector(`[data-testid="${element.dataset.testid}"]`))).toBe(true)
      expect(await selection(input)).toEqual([25, 38])
      await expect.poll(() => scrollInput.evaluate(element => element.clientHeight)).toBeGreaterThan(500)
      await selectText(input, 0, 0)
      await scrollInput.evaluate(element => { element.scrollTop = 0 })
      await page.screenshot({ path: testInfo.outputPath(`mobile-${runtime}-${appearance}-expanded.png`), animations: 'disabled', caret: 'hide' })
      // Reduced visible height models keyboard space without drawing a fake keyboard.
      await page.setViewportSize({ width: 390, height: 480 })
      await expect.poll(async () => {
        const visible = await composer.boundingBox()
        return Boolean(visible && visible.y >= 0 && visible.y + visible.height <= 481)
      }).toBe(true)
      await expect(page.getByTestId(`${prefix}-send`)).toBeInViewport()
      await page.setViewportSize({ width: 390, height: 844 })
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expectValue(input, longDraft)
    }
    await original?.dispose()
    await toggle.click()
    if (runtime === 'chat') {
      await page.getByTestId('code-acp-composer-file-input').setInputFiles(path.resolve('public/farming-2/app-icon-v2-180.png'))
      const attachment = page.getByTestId('code-composer-attachment')
      await expect(attachment).toHaveClass(/ready/)
      await expect(attachment).toBeInViewport()
      await page.getByTestId('code-acp-composer-add').click()
      await expect(page.getByTestId('code-acp-plus-menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('code-acp-plus-menu')).toHaveCount(0)
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await toggle.click()
      await expect(attachment).toBeInViewport()
      await expect(page.getByTestId(`${prefix}-send`)).toBeInViewport()
      expect(await scrollInput.evaluate(element => element.clientHeight)).toBeLessThanOrEqual(66)
      await attachment.getByRole('button', { name: /^Remove app-icon-v2-180\.(png|webp)$/ }).click()
      await expect(attachment).toHaveCount(0)
      await expectValue(input, longDraft)
      await toggle.click()
    }
    await input.fill('可继续编辑')
    await input.press('End')
    await input.press('Enter')
    await expectValue(input, '可继续编辑\n')
    await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await input.press('Escape')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await page.setViewportSize({ width: 1280, height: 844 })
    await expect(composer).not.toHaveClass(/editor-expanded/)
    await expect(toggle).toHaveCount(0)
    await expectValue(input, '可继续编辑\n')
    if (runtime === 'chat') {
      // Expansion must yield to an authoritative permission request.
      await page.setViewportSize({ width: 390, height: 844 })
      await input.fill('request approval')
      await toggle.click()
      await page.getByTestId(`${prefix}-send`).click()
      await expect(page.getByTestId('code-acp-permission-request')).toBeVisible()
      await expect(composer).not.toHaveClass(/editor-expanded/)
      await expect(toggle).toHaveCount(0)
    }
  })
}

for (const runtime of ['chat', 'terminal'] as const) {
  test(`mobile ${runtime} send and stop stay clear of expand and accepted sends collapse`, async ({ page, workspaceRoot }, testInfo) => {
    const response = await page.request.post('/farming/api/control/agents', {
      data: { command: runtime === 'chat' ? 'codex' : 'bash', workspace: workspaceRoot, agentRuntimeMode: runtime },
    })
    expect(response.ok()).toBeTruthy()
    const { agentId } = await response.json() as { agentId: string }
    let rejected = 0
    if (runtime === 'chat') {
      await page.routeWebSocket(/\/farming\/ws(?:\?|$)/, socket => {
        const server = socket.connectToServer()
        socket.onMessage(message => {
          const parsed = JSON.parse(String(message))
          if (parsed.type === 'composer-input' && rejected === 0) {
            rejected += 1
            socket.send(JSON.stringify({
              type: 'composer-input-result', requestId: parsed.requestId,
              agentId: parsed.agentId, accepted: false, message: 'Test admission rejected',
            }))
            return
          }
          server.send(message)
        })
        server.onMessage(message => socket.send(message))
      })
    }
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const prefix = runtime === 'chat' ? 'code-acp-composer' : 'code-composer'
    const input = page.getByTestId(`${prefix}-input`)
    const send = page.getByTestId(`${prefix}-send`)
    const toggle = page.getByTestId('code-composer-editor-toggle')
    const assertSeparate = async () => {
      const a = await toggle.boundingBox(), b = await send.boundingBox()
      expect(a).not.toBeNull()
      expect(b).not.toBeNull()
      expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y)
      for (const button of [toggle, send]) {
        expect(await button.evaluate(element => {
          const r = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })).toBe(true)
      }
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 480 })
      for (const appearance of ['light', 'dark', 'paper']) {
        await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
        await input.fill('')
        await assertSeparate()
        await input.fill(runtime === 'chat' ? 'hold for steer without user echo' : "printf 'MOBILE_SENT\\n'")
        await assertSeparate()
        await page.getByTestId(prefix).screenshot({ path: testInfo.outputPath(`${runtime}-${width}-${appearance}-controls.png`), animations: 'disabled' })
      }
    }
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    if (runtime === 'chat') {
      const draft = 'hold for steer without user echo'
      await send.click()
      await expect.poll(() => rejected).toBe(1)
      await expectValue(input, draft)
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    }
    await send.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expectValue(input, '')
    await assertSeparate()
    if (runtime === 'chat') {
      await expect(send).toHaveAttribute('data-action', 'interrupt')
      for (const appearance of ['light', 'dark', 'paper']) {
        await page.locator('body').evaluate((body, value) => { body.dataset.appearance = value }, appearance)
        await assertSeparate()
        await page.getByTestId(prefix).screenshot({ path: testInfo.outputPath(`${runtime}-${appearance}-stop-controls.png`), animations: 'disabled' })
      }
      await toggle.click()
      await input.fill('Queued follow-up')
      await send.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expectValue(input, '')
      await assertSeparate()
      await send.click()
    }
  })
}

for (const runtime of ['chat', 'terminal'] as const) {
  test(`mobile ${runtime} formatted clipboard preserves the runtime input contract`, async ({ page, workspaceRoot }, testInfo) => {
    const workspace = path.join(workspaceRoot, `plain-editor-${runtime}`)
    fs.mkdirSync(workspace, { recursive: true })
    const response = await page.request.post('/farming/api/control/agents', { data: { command: runtime === 'chat' ? 'codex' : 'bash', workspace, agentRuntimeMode: runtime } })
    const { agentId } = await response.json() as { agentId: string }
    await openFarming(page)
    await page.getByTestId('code-mobile-menu').click()
    await page.locator(`[data-testid="code-agent-row"][data-agent-id="${agentId}"]`).click()
    const input = page.getByTestId(runtime === 'chat' ? 'code-acp-composer-input' : 'code-composer-input')
    await expect(input).toBeEditable()
    await input.focus()
    const source = 'public class Example {\n  String greeting = "你好";\n}\n'
    // Chat owns structured paste; Terminal leaves plain text to native insertion.
    // Desktop covers real clipboard I/O for both paths.
    expect(await input.evaluate((element, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      data.setData('text/html', `<pre data-language="java">${text}</pre>`)
      return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, source)).toBe(runtime === 'terminal')
    if (runtime === 'terminal') await page.keyboard.insertText(source)
    else await expect(input.locator('pre')).toHaveText(source)
    await expectValue(input, source)
    const original = await input.elementHandle()
    for (const appearance of ['light', 'dark', 'paper']) {
      await page.evaluate(value => { document.body.dataset.appearance = value; document.documentElement.dataset.appearance = value }, appearance)
      for (const expanded of [false, true]) {
        if (expanded) await page.getByTestId('code-composer-editor-toggle').click()
        await expect(page.getByTestId('code-composer-draft-highlight')).toHaveCount(0)
        await expect(input).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)')
        expect(await original?.evaluate(element => element === document.querySelector(`[data-testid="${element.dataset.testid}"]`))).toBe(true)
        await page.screenshot({ path: testInfo.outputPath(`plain-editor-${runtime}-${appearance}-${expanded ? 'expanded' : 'compact'}.png`), animations: 'disabled' })
        if (expanded) await page.getByTestId('code-composer-editor-toggle').click()
      }
    }
    await original?.dispose()
    await input.focus()
    await input.evaluate(element => {
      const owner = element instanceof HTMLTextAreaElement ? element : element.parentElement as ComposerInputElement
      const start = owner.value.indexOf('greeting'); owner.setSelectionRange(start, start + 8)
    })
    await page.keyboard.insertText('message')
    await expectValue(input, source.replace('greeting', 'message'))
    await input.dispatchEvent('compositionstart')
    await input.press('Enter')
    await input.dispatchEvent('compositionend')
    expect(await input.evaluate(element => element instanceof HTMLTextAreaElement ? element.value : element.textContent)).not.toBe('')
  })
}
