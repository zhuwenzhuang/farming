import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import type { TerminalOutputRecord } from '../src/lib/terminal-output'

Object.assign(globalThis, { self: globalThis })
const runtimeRequire = createRequire(import.meta.url)
runtimeRequire.extensions['.css'] = () => {}
let output!: typeof import('../src/lib/terminal-output')

test.before(async () => {
  output = await import('../src/lib/terminal-output')
})

function outputRecord() {
  const writes: Array<{ data: string; complete: () => void }> = []
  let resets = 0
  const record = {
    terminal: {
      buffer: { active: { viewportY: 0, baseY: 0, length: 24 } },
      cols: 80,
      rows: 24,
      viewportY: 0,
      reset: () => { resets += 1 },
      scrollToBottom: () => {},
      write: (data: string, complete: () => void) => { writes.push({ data, complete }) },
    },
    hostEl: { querySelector: () => null },
    disposed: false,
    replication: {
      terminalWriteQueue: Promise.resolve(),
      terminalWriteResolvers: new Set<(cancelled?: boolean) => boolean>(),
      terminalWriteBatchCount: 0,
    },
    followOutput: true,
    hasUnreadOutput: false,
    preserveUnreadOutputUntilJump: false,
    followOutputHandler: null,
  } as unknown as TerminalOutputRecord
  return {
    record,
    writes,
    resets: () => resets,
  }
}

async function startQueuedWrite() {
  await Promise.resolve()
  await Promise.resolve()
}

test('destroy cleanup cancels one pending write and completes its callback exactly once', async () => {
  const state = outputRecord()
  let callbacks = 0
  output.writeTerminalOutput(state.record, 'pending', () => { callbacks += 1 }, { quiet: true })
  await startQueuedWrite()

  assert.equal(state.record.replication.terminalWriteResolvers.size, 1)
  output.flushPendingTerminalWrites(state.record)
  await state.record.replication.terminalWriteQueue
  assert.equal(callbacks, 1)
  assert.equal(state.record.replication.terminalWriteResolvers.size, 0)

  state.writes[0]?.complete()
  assert.equal(callbacks, 1)
})

test('terminal writes remain serialized behind renderer callbacks', async () => {
  const state = outputRecord()
  output.writeTerminalOutput(state.record, 'first')
  output.writeTerminalOutput(state.record, 'second')
  await startQueuedWrite()
  assert.deepEqual(state.writes.map(write => write.data), ['first'])

  state.writes[0]?.complete()
  await startQueuedWrite()
  assert.deepEqual(state.writes.map(write => write.data), ['first', 'second'])
  state.writes[1]?.complete()
  await state.record.replication.terminalWriteQueue
})

for (const when of ['during write', 'before next paint']) {
  test(`jump to latest ${when} supersedes the previous reading position`, async (t) => {
    const { record, writes } = outputRecord()
    const frames: FrameRequestCallback[] = []
    const raf = globalThis.requestAnimationFrame
    globalThis.requestAnimationFrame = callback => frames.push(callback)
    t.after(() => { globalThis.requestAnimationFrame = raf })
    record.terminal.getScrollbackLength = () => 120
    record.terminal.scrollToBottom = () => { record.terminal.viewportY = 0 }
    record.terminal.viewportY = 50
    record.followOutput = false
    record.hasUnreadOutput = true
    record.preserveUnreadOutputUntilJump = true
    output.writeTerminalOutput(record, 'more output')
    await startQueuedWrite()
    if (when === 'during write') output.scrollRecordToBottom(record, { allowClearUnread: true })
    writes[0].complete()
    if (when === 'before next paint') {
      assert.equal(record.terminal.viewportY, 50)
      assert.equal(record.hasUnreadOutput, true)
      output.scrollRecordToBottom(record, { allowClearUnread: true })
    }
    frames.forEach(frame => frame(0))
    assert.equal(record.terminal.viewportY, 0)
    assert.equal(record.followOutput, true)
    assert.equal(record.hasUnreadOutput, false)
    assert.equal(record.preserveUnreadOutputUntilJump, false)
  })
}

test('scrolling back during a pending write keeps the newer position and unread state', async () => {
  const { record, writes } = outputRecord()
  record.terminal.getScrollbackLength = () => 120
  record.terminal.scrollToBottom = () => { record.terminal.viewportY = 0 }
  output.writeTerminalOutput(record, 'more output', undefined, { quiet: true })
  await startQueuedWrite()
  record.followOutput = false
  record.terminal.viewportY = 12
  writes[0].complete()
  assert.equal(record.terminal.viewportY, 12)
  assert.equal(record.followOutput, false)
  assert.equal(record.hasUnreadOutput, true)
})

test('checkpoint admission is revalidated before reset mutates the terminal', async () => {
  const state = outputRecord()
  let admitted = false
  let callbacks = 0
  output.replaceTerminalOutput(state.record, 'checkpoint', () => { callbacks += 1 }, {
    beforeReplace: () => admitted,
  })
  await state.record.replication.terminalWriteQueue

  assert.equal(state.resets(), 0)
  assert.equal(state.writes.length, 0)
  assert.equal(callbacks, 1)
})
