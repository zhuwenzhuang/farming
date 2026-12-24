import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearReadingAnchor,
  readingAnchorAgentKey,
  readReadingAnchor,
  saveReadingAnchor,
  type ReadingAnchor,
} from '../src/lib/reading-anchor'
import {
  TRANSCRIPT_BOTTOM_FOLLOW_THRESHOLD,
  captureTranscriptReadingAnchor,
  fitAppendedTranscriptTurnRunway,
  isTranscriptAtBottom,
  isTranscriptNearBottom,
  persistTranscriptReadingAnchor,
  restoreTranscriptReadingAnchor,
  transcriptBottomDistance,
  transcriptReadableTailTop,
  transcriptTurnRunwayHeight,
} from '../src/lib/transcript-reading-anchor'

// Node does not provide the platform CSS helper the module uses to build
// attribute selectors. Identity escaping is sufficient here because the fake
// DOM parses selectors lexically and every fixture id is plain text.
const globalForCss = globalThis as typeof globalThis & { CSS?: { escape(value: string): string } }
globalForCss.CSS = globalForCss.CSS ?? { escape: (value: string) => value }

function fakeRect(top: number, height: number) {
  return {
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 320,
    width: 320,
    x: 0,
    y: top,
  }
}

interface FakeProcessItemOptions {
  processItemId: string
  top: number
  height: number
}

interface FakeTurnOptions {
  turnId: string
  top: number
  height: number
  processItems?: FakeProcessItemOptions[]
}

function makeTurn(options: FakeTurnOptions) {
  const rect = fakeRect(options.top, options.height)
  const items = (options.processItems || []).map(item => ({
    dataset: { processItemId: item.processItemId },
    getBoundingClientRect: () => fakeRect(item.top, item.height),
  }))
  return {
    dataset: { turnId: options.turnId },
    getBoundingClientRect: () => rect,
    querySelectorAll: () => items,
    querySelector: (selector: string) => {
      const match = /data-process-item-id="([^"]*)"/.exec(selector)
      return items.find(item => item.dataset.processItemId === match?.[1]) ?? null
    },
  }
}

interface FakeScrollerOptions {
  scrollTop?: number
  scrollHeight: number
  clientHeight: number
  top?: number
  turns?: ReturnType<typeof makeTurn>[]
}

function makeScroller(options: FakeScrollerOptions) {
  const scrollerTop = options.top ?? 0
  return {
    scrollTop: options.scrollTop ?? 0,
    scrollHeight: options.scrollHeight,
    clientHeight: options.clientHeight,
    getBoundingClientRect: () => fakeRect(scrollerTop, options.clientHeight),
    querySelectorAll: (_selector: string) => options.turns ?? [],
    querySelector: (selector: string) => {
      const match = /data-turn-id="([^"]*)"/.exec(selector)
      return (options.turns ?? []).find(turn => turn.dataset.turnId === match?.[1]) ?? null
    },
  }
}

function asScroller(scroller: ReturnType<typeof makeScroller>) {
  return scroller as unknown as HTMLDivElement
}

interface InjectedRuntime {
  agentKey(agentId: string, surface: 'chat' | 'terminal'): string
  fileKey(workspace: string, path: string): string
  save(anchor: ReadingAnchor): ReadingAnchor | null
  read(key: string): ReadingAnchor | null
  remove(key: string): void
  fingerprint(parts: string[]): string
  encode(anchor: ReadingAnchor): string
  importEncoded(encoded: string): ReadingAnchor | null
}

type GlobalWithOptionalWindow = Omit<typeof globalThis, 'window'> & {
  window?: { FarmingReadingAnchors?: InjectedRuntime }
}

function withInjectedRuntime(runtime: InjectedRuntime, fn: () => void) {
  const globals = globalThis as GlobalWithOptionalWindow
  const previousWindow = globals.window
  globals.window = { FarmingReadingAnchors: runtime }
  try {
    fn()
  } finally {
    if (previousWindow === undefined) delete globals.window
    else globals.window = previousWindow
  }
}

test('bottom distance and near-bottom threshold keep the pinned geometry', () => {
  assert.equal(TRANSCRIPT_BOTTOM_FOLLOW_THRESHOLD, 96)
  const scroller = asScroller(makeScroller({
    scrollTop: 600,
    scrollHeight: 1000,
    clientHeight: 400,
  }))
  assert.equal(transcriptBottomDistance(scroller), 0)
  assert.equal(isTranscriptAtBottom(scroller), true)
  assert.equal(isTranscriptNearBottom(scroller), true)

  scroller.scrollTop = 598
  assert.equal(isTranscriptAtBottom(scroller), true)

  scroller.scrollTop = 597
  assert.equal(isTranscriptAtBottom(scroller), false)
  assert.equal(isTranscriptNearBottom(scroller), true)

  scroller.scrollTop = 504
  assert.equal(transcriptBottomDistance(scroller), 96)
  assert.equal(isTranscriptNearBottom(scroller), true)

  scroller.scrollTop = 503
  assert.equal(transcriptBottomDistance(scroller), 97)
  assert.equal(isTranscriptNearBottom(scroller), false)
})

test('readable tail reserves one actual line, including short and wrapped blocks', () => {
  assert.equal(transcriptReadableTailTop(88, 20, 20), 68)
  assert.equal(transcriptReadableTailTop(88, 12, 20), 76)
  assert.equal(transcriptReadableTailTop(88, 100, 20), 68)
  assert.equal(transcriptReadableTailTop(88, 0, 20), null)
  assert.equal(transcriptReadableTailTop(88, 20, 0), null)
  assert.equal(transcriptReadableTailTop(88, 20, Number.NaN), null)
})

test('appended runway accounts for sticky wrapper, readable tail and trailing outbox', () => {
  const geometry = {
    viewportTop: 8,
    viewportBottom: 530.203125,
    stickyBottom: 98,
    currentRunwayHeight: 318.203125,
    tailToTurnEndHeight: 45,
    turnGap: 26,
    trailingFlowHeight: 65,
    paddingBottom: 8,
  }
  assert.equal(transcriptTurnRunwayHeight(geometry), 288.203125)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, trailingFlowHeight: 0 }), geometry.currentRunwayHeight)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, stickyBottom: 88 }), 298.203125)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, currentRunwayHeight: 120 }), 120)
  const fitted = transcriptTurnRunwayHeight(geometry)!
  const tailTopAtBottom = geometry.viewportBottom - geometry.paddingBottom - geometry.trailingFlowHeight
    - fitted - geometry.turnGap - geometry.tailToTurnEndHeight
  assert.equal(tailTopAtBottom, geometry.stickyBottom)
})

test('appended runway remains bounded by the viewport and rejects invalid geometry', () => {
  const geometry = {
    viewportTop: 8,
    viewportBottom: 530,
    stickyBottom: 98,
    currentRunwayHeight: 318,
    tailToTurnEndHeight: 45,
    turnGap: 26,
    trailingFlowHeight: 65,
    paddingBottom: 8,
  }
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, stickyBottom: 600 }), 0)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, trailingFlowHeight: 500 }), 0)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, stickyBottom: -100 }), 318)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, viewportBottom: 8 }), null)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, paddingBottom: Number.NaN }), null)
  assert.equal(transcriptTurnRunwayHeight({ ...geometry, turnGap: -1 }), null)
})

test('appended runway measures outbox with collapsed margin and inner viewport without moving the reader', () => {
  const properties = new Map<string, string>()
  const tail = {
    getClientRects: () => [fakeRect(386, 20)],
    getBoundingClientRect: () => fakeRect(386, 20),
  }
  const previous = {
    matches: () => true,
    getBoundingClientRect: () => fakeRect(-596, 1027),
    querySelectorAll: () => [tail],
  }
  const turn = {
    previousElementSibling: previous,
    getBoundingClientRect: () => fakeRect(457, 318.203125),
  }
  const outbox = {
    getClientRects: () => [fakeRect(775.203125, 39)],
    getBoundingClientRect: () => fakeRect(775.203125, 39),
  }
  const sticky = {
    getClientRects: () => [fakeRect(8, 90)],
    getBoundingClientRect: () => fakeRect(8, 90),
  }
  let stickyVisible = true
  let lineHeight = '20px'
  const element = {
    scrollTop: 640,
    scrollHeight: 1480,
    clientTop: 0,
    clientHeight: 522,
    getBoundingClientRect: () => fakeRect(8, 522.203125),
    querySelector: () => turn,
    parentElement: { querySelector: () => stickyVisible ? sticky : null },
    lastElementChild: { getClientRects: () => [], previousElementSibling: outbox },
    style: { setProperty: (key: string, value: string) => properties.set(key, value) },
  }
  const previousComputedStyle = globalThis.getComputedStyle
  Reflect.set(globalThis, 'getComputedStyle', (target: object) => target === tail
    ? { lineHeight } : { paddingBottom: '8px' })
  try {
    fitAppendedTranscriptTurnRunway(element as unknown as HTMLElement)
    assert.equal(properties.get('--code-transcript-runway-height'), '288.203125px')
    assert.equal(element.scrollTop, 640)
    properties.clear()
    stickyVisible = false
    fitAppendedTranscriptTurnRunway(element as unknown as HTMLElement)
    assert.equal(properties.size, 0)
    stickyVisible = true
    lineHeight = 'normal'
    fitAppendedTranscriptTurnRunway(element as unknown as HTMLElement)
    assert.equal(properties.size, 0)
  } finally {
    if (previousComputedStyle) Reflect.set(globalThis, 'getComputedStyle', previousComputedStyle)
    else Reflect.deleteProperty(globalThis, 'getComputedStyle')
  }
})

test('capture clears the anchor while following the latest output', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 600,
    scrollHeight: 1000,
    clientHeight: 400,
    top: 0,
    turns: [makeTurn({ turnId: 'turn-a', top: 100, height: 200 })],
  }))
  assert.equal(captureTranscriptReadingAnchor('agent-a', scroller), null)
})

test('capture preserves a reading position within the near-bottom range', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 570,
    scrollHeight: 1000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 80, height: 200 })],
  }))
  assert.equal(isTranscriptNearBottom(scroller), true)
  assert.deepEqual(captureTranscriptReadingAnchor('agent-a', scroller), {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: 'agent-a' },
    locator: { kind: 'message', id: 'turn-a' },
    position: { unit: 'pixel', value: 20 },
  })
})

test('capture reports undefined when no turn intersects the visible top', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 0,
    turns: [makeTurn({ turnId: 'turn-a', top: -500, height: 200 })],
  }))
  assert.equal(captureTranscriptReadingAnchor('agent-a', scroller), undefined)
})

test('capture reports undefined when the scroller is detached or collapsed', () => {
  const detached = Object.assign(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 0,
    turns: [makeTurn({ turnId: 'turn-a', top: 80, height: 200 })],
  }), { isConnected: false }) as unknown as HTMLDivElement
  assert.equal(captureTranscriptReadingAnchor('agent-a', detached), undefined)

  const collapsed = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 0,
    top: 0,
    turns: [makeTurn({ turnId: 'turn-a', top: 80, height: 200 })],
  }))
  assert.equal(captureTranscriptReadingAnchor('agent-a', collapsed), undefined)
})

test('capture anchors the first visible turn with its pixel offset', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [
      makeTurn({ turnId: 'turn-hidden', top: -500, height: 200 }),
      makeTurn({ turnId: 'turn-visible', top: 80, height: 200 }),
    ],
  }))
  assert.deepEqual(captureTranscriptReadingAnchor('agent-a', scroller), {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: 'agent-a' },
    locator: { kind: 'message', id: 'turn-visible' },
    position: { unit: 'pixel', value: 20 },
  })
})

test('capture anchors the visible process item inside a turn when present', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({
      turnId: 'turn-a',
      top: 80,
      height: 500,
      processItems: [
        { processItemId: 'item-above', top: -300, height: 100 },
        { processItemId: 'item-visible', top: 50, height: 200 },
      ],
    })],
  }))
  assert.deepEqual(captureTranscriptReadingAnchor('agent-a', scroller), {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: 'agent-a' },
    locator: { kind: 'message', id: 'turn-a', childId: 'item-visible' },
    position: { unit: 'pixel', value: 50 },
  })
})

test('capture preserves gaps above visible blocks and handles zero-height targets', () => {
  const belowScroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 200, height: 300 })],
  }))
  const below = captureTranscriptReadingAnchor('agent-a', belowScroller)
  assert.equal(below && below.position.value, -100)

  const nearEdge = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: -900, height: 1001 })],
  }))
  const almostFull = captureTranscriptReadingAnchor('agent-a', nearEdge)
  assert.equal(almostFull && almostFull.position.value, 1000)

  const zeroHeight = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 150, height: 0 })],
  }))
  const flat = captureTranscriptReadingAnchor('agent-a', zeroHeight)
  assert.equal(flat && flat.position.value, -50)
})

test('capture preserves the gap before the first visible block', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({
      turnId: 'turn-a',
      top: 80,
      height: 500,
      processItems: [{ processItemId: 'item-below', top: 200, height: 100 }],
    })],
  }))
  const anchor = captureTranscriptReadingAnchor('agent-a', scroller)
  assert.ok(anchor)
  assert.deepEqual(anchor.locator, { kind: 'message', id: 'turn-a', childId: 'item-below' })
  assert.equal(anchor.position.value, -100)
})

test('capture does not skip commentary between process items', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 400,
    top: 100,
    turns: [makeTurn({
      turnId: 'turn-a',
      top: -100,
      height: 800,
      processItems: [
        { processItemId: 'item-above', top: -50, height: 100 },
        { processItemId: 'item-below', top: 300, height: 100 },
      ],
    })],
  }))
  const anchor = captureTranscriptReadingAnchor('agent-a', scroller)
  assert.ok(anchor)
  assert.deepEqual(anchor.locator, { kind: 'message', id: 'turn-a', childId: 'item-below' })
  assert.equal(anchor.position.value, -200)
})

test('persist saves chat anchors and clears them on null', () => {
  const agentId = 'agent-persist'
  const key = readingAnchorAgentKey(agentId, 'chat')
  const anchor: ReadingAnchor = {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: agentId },
    locator: { kind: 'message', id: 'turn-a' },
    position: { unit: 'fraction', value: 0.5 },
  }
  try {
    persistTranscriptReadingAnchor(agentId, anchor)
    assert.deepEqual(readReadingAnchor(key), anchor)
    persistTranscriptReadingAnchor(agentId, null)
    assert.equal(readReadingAnchor(key), null)
  } finally {
    clearReadingAnchor(key)
  }
})

test('restore reports none when nothing was persisted', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 42,
    scrollHeight: 2000,
    clientHeight: 400,
    turns: [makeTurn({ turnId: 'turn-a', top: 0, height: 200 })],
  }))
  assert.equal(restoreTranscriptReadingAnchor('agent-empty', scroller), 'none')
  assert.equal(scroller.scrollTop, 42)
})

test('restore expires anchors from another surface and clears them', () => {
  const removedKeys: string[] = []
  const terminalAnchor: ReadingAnchor = {
    version: 1,
    surface: 'terminal',
    resource: { kind: 'agent', id: 'agent-expired' },
    locator: { kind: 'terminal-lines', id: 'terminal-1', lineCount: 10 },
    position: { unit: 'row', value: 3 },
  }
  const runtime: InjectedRuntime = {
    agentKey: (agentId, surface) => `agent:${agentId}:${surface}`,
    fileKey: (workspace, path) => `file:${workspace}:${path}`,
    save: anchor => anchor,
    read: () => terminalAnchor,
    remove: key => removedKeys.push(key),
    fingerprint: () => '',
    encode: () => '',
    importEncoded: () => null,
  }
  withInjectedRuntime(runtime, () => {
    const scroller = asScroller(makeScroller({
      scrollTop: 42,
      scrollHeight: 2000,
      clientHeight: 400,
      turns: [makeTurn({ turnId: 'turn-a', top: 0, height: 200 })],
    }))
    assert.equal(restoreTranscriptReadingAnchor('agent-expired', scroller), 'expired')
    assert.equal(scroller.scrollTop, 42)
    assert.deepEqual(removedKeys, ['agent:agent-expired:chat'])
  })
})

test('restore reports missing when the anchored turn is not rendered', () => {
  const agentId = 'agent-missing'
  const key = readingAnchorAgentKey(agentId, 'chat')
  const anchor: ReadingAnchor = {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: agentId },
    locator: { kind: 'message', id: 'turn-gone' },
    position: { unit: 'fraction', value: 0.4 },
  }
  try {
    saveReadingAnchor(anchor)
    const scroller = asScroller(makeScroller({
      scrollTop: 42,
      scrollHeight: 2000,
      clientHeight: 400,
      turns: [makeTurn({ turnId: 'turn-a', top: 0, height: 200 })],
    }))
    assert.equal(restoreTranscriptReadingAnchor(agentId, scroller), 'missing')
    assert.equal(scroller.scrollTop, 42)
  } finally {
    clearReadingAnchor(key)
  }
})

test('the owning prompt does not substitute for an unloaded progress block', () => {
  const scroller = asScroller(makeScroller({
    scrollTop: 42, scrollHeight: 2000, clientHeight: 400,
    turns: [makeTurn({ turnId: 'turn-a', top: 0, height: 1500 })],
  }))
  assert.equal(restoreTranscriptReadingAnchor('agent-a', scroller, {
    version: 1, surface: 'chat', resource: { kind: 'agent', id: 'agent-a' },
    locator: { kind: 'message', id: 'turn-a', childId: 'acp-progress-older' },
    position: { unit: 'pixel', value: 50 },
  }), 'missing')
  assert.equal(scroller.scrollTop, 42)
})

test('prepending and trimming one Turn preserves the same progress block', () => {
  const before = asScroller(makeScroller({
    scrollTop: 70, scrollHeight: 4000, clientHeight: 400, top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 30, height: 3900,
      processItems: [{ processItemId: 'progress', top: 50, height: 200 }],
    })],
  }))
  const anchor = captureTranscriptReadingAnchor('agent-a', before)
  assert.ok(anchor)
  // Prepend 1000px but evict 800px from the tail. Total height alone cannot
  // recover the reading position even though the Turn ID/count are unchanged.
  const after = asScroller(makeScroller({
    scrollTop: 70, scrollHeight: 4200, clientHeight: 400, top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 30, height: 4100,
      processItems: [{ processItemId: 'progress', top: 1050, height: 200 }],
    })],
  }))
  assert.equal(restoreTranscriptReadingAnchor('agent-a', after, anchor), 'restored')
  assert.equal(after.scrollTop, 1070)
})

test('prepend anchors history after the repeated prompt and preserves a growing block offset', () => {
  const before = asScroller(makeScroller({
    scrollTop: 70, scrollHeight: 4000, clientHeight: 400, top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 30, height: 3900, processItems: [
      { processItemId: 'turn-a-user', top: 75, height: 30 },
      { processItemId: 'progress', top: 150, height: 200 },
    ] })],
  }))
  const anchor = captureTranscriptReadingAnchor('agent-a', before, true)
  assert.ok(anchor)
  assert.deepEqual(anchor.locator, { kind: 'message', id: 'turn-a', childId: 'progress' })
  const after = asScroller(makeScroller({
    scrollTop: 70, scrollHeight: 5500, clientHeight: 400, top: 100,
    turns: [makeTurn({ turnId: 'turn-a', top: 30, height: 5400, processItems: [
      { processItemId: 'turn-a-user', top: 75, height: 30 },
      { processItemId: 'progress', top: 1150, height: 700 },
    ] })],
  }))
  assert.equal(restoreTranscriptReadingAnchor('agent-a', after, anchor), 'restored')
  assert.equal(after.scrollTop, 1070)
})

test('restore scrolls the anchored turn fraction back into view', () => {
  const agentId = 'agent-restore'
  const key = readingAnchorAgentKey(agentId, 'chat')
  const anchor: ReadingAnchor = {
    version: 1,
    surface: 'chat',
    resource: { kind: 'agent', id: agentId },
    locator: { kind: 'message', id: 'turn-a', childId: 'item-a' },
    position: { unit: 'fraction', value: 0.25 },
  }
  try {
    saveReadingAnchor(anchor)
    const scroller = asScroller(makeScroller({
      scrollTop: 500,
      scrollHeight: 2000,
      clientHeight: 400,
      top: 100,
      turns: [makeTurn({
        turnId: 'turn-a',
        top: 200,
        height: 1000,
        processItems: [{ processItemId: 'item-a', top: 250, height: 200 }],
      })],
    }))
    assert.equal(restoreTranscriptReadingAnchor(agentId, scroller), 'restored')
    assert.equal(scroller.scrollTop, 500 + (250 + 200 * 0.25 - 100))
  } finally {
    clearReadingAnchor(key)
  }
})

test('capture and restore round-trip returns the scrolled-away viewport', () => {
  const agentId = 'agent-roundtrip'
  const key = readingAnchorAgentKey(agentId, 'chat')
  try {
    const atCapture = makeScroller({
      scrollTop: 620,
      scrollHeight: 2000,
      clientHeight: 400,
      top: 100,
      turns: [makeTurn({ turnId: 'turn-a', top: 30, height: 320 })],
    })
    const anchor = captureTranscriptReadingAnchor(agentId, asScroller(atCapture))
    assert.notEqual(anchor, undefined)
    assert.notEqual(anchor, null)
    if (!anchor) return
    assert.equal(anchor.position.value, 70)
    persistTranscriptReadingAnchor(agentId, anchor)

    // The user scrolls 150px down before the next render: every turn moves up
    // by the same amount while the scroller viewport stays put.
    const afterScroll = makeScroller({
      scrollTop: 770,
      scrollHeight: 2000,
      clientHeight: 400,
      top: 100,
      turns: [makeTurn({ turnId: 'turn-a', top: -120, height: 320 })],
    })
    const restored = asScroller(afterScroll)
    assert.equal(restoreTranscriptReadingAnchor(agentId, restored), 'restored')
    assert.equal(restored.scrollTop, 620)
  } finally {
    clearReadingAnchor(key)
  }
})
