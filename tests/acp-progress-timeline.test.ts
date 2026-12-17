import assert from 'node:assert/strict'
import test from 'node:test'
import { projectAcpTranscript } from '../src/components/code/acp/acp-entry-projection'
import { acpProgressFlowEntries } from '../src/components/code/acp/acp-progress-timeline'

test('flattens reasoning-only ACP evidence instead of nesting Reasoning under Reasoning', () => {
  const entries = acpProgressFlowEntries([
    { id: 'thought-1', type: 'thought' },
    { id: 'thought-2', type: 'thought' },
  ])

  assert.deepEqual(entries.map(entry => entry.kind), ['item', 'item'])
  assert.deepEqual(entries.map(entry => entry.kind === 'item' ? entry.item.id : ''), [
    'thought-1',
    'thought-2',
  ])
})

test('keeps mixed reasoning and tool evidence in original ACP order with useful thought labels', () => {
  const transcript = projectAcpTranscript({
    sessionId: 'reasoning-label-session',
    state: 'idle',
    revision: 1,
    entries: [
      {
        id: 'user-1',
        type: 'message',
        role: 'user',
        content: [{ type: 'text', text: 'Inspect the sequence' }],
      },
      {
        id: 'thought-1',
        type: 'thought',
        content: [{ type: 'text', text: '**Preparing the verification boundary**' }],
      },
      {
        id: 'tool-1',
        type: 'tool',
        title: 'Run verification',
        kind: 'execute',
        status: 'completed',
      },
      {
        id: 'thought-2',
        type: 'thought',
        content: [{ type: 'text', text: 'Checking the restored viewport.' }],
      },
      {
        id: 'answer-1',
        type: 'message',
        role: 'assistant',
        _meta: { codex: { phase: 'final_answer' } },
        content: [{ type: 'text', text: 'Done.' }],
      },
    ],
  })
  const items = transcript.turns[0]?.processItems || []

  assert.deepEqual(items.map(item => item.id), ['thought-1', 'tool-1', 'thought-2'])
  assert.deepEqual(items.map(item => item.title), [
    'Preparing the verification boundary',
    'Run verification',
    'Checking the restored viewport.',
  ])
  const flow = acpProgressFlowEntries(items)
  assert.equal(flow.length, 1)
  assert.equal(flow[0]?.kind, 'group')
  assert.deepEqual(flow[0]?.kind === 'group' ? flow[0].items.map(item => item.id) : [], [
    'thought-1',
    'tool-1',
    'thought-2',
  ])
})

test('projects a settled ACP turn with process evidence and no final reply as missing its final reply', () => {
  const transcript = projectAcpTranscript({
    sessionId: 'missing-final-reply-session',
    state: 'idle',
    stopReason: 'end_turn',
    entries: [
      {
        id: 'user-1',
        type: 'message',
        role: 'user',
        content: [{ type: 'text', text: 'Run the checks' }],
      },
      {
        id: 'thought-1',
        type: 'thought',
        content: [{ type: 'text', text: 'Inspecting the failure boundary.' }],
      },
      {
        id: 'tool-1',
        type: 'tool',
        title: 'Run checks',
        kind: 'execute',
        status: 'completed',
      },
    ],
  })

  assert.equal(transcript.turns[0]?.status, 'missingFinalReply')
  assert.equal(transcript.turns[0]?.finalMessage, '')
})

for (const stopReason of ['end_turn', 'error', 'cancelled'] as const) {
  test(`preserves the authoritative ${stopReason} outcome alongside a final assistant result`, () => {
    const transcript = projectAcpTranscript({
      sessionId: 'completed-final-reply-session',
      state: 'idle',
      stopReason,
      entries: [
        {
          id: 'user-1',
          type: 'message',
          role: 'user',
          content: [{ type: 'text', text: 'Run the checks' }],
        },
        {
          id: 'tool-1',
          type: 'tool',
          title: 'Run checks',
          kind: 'execute',
          status: 'completed',
        },
        {
          id: 'answer-1',
          type: 'message',
          role: 'assistant',
          _meta: { codex: { phase: 'final_answer' } },
          content: [{ type: 'text', text: 'Checks completed.' }],
        },
      ],
    })

    assert.equal(transcript.turns[0]?.status, stopReason === 'end_turn' ? 'completed' : 'interrupted')
    assert.equal(transcript.turns[0]?.finalMessage, 'Checks completed.')
  })
}

test('keeps an active ACP turn with process evidence in progress', () => {
  const transcript = projectAcpTranscript({
    sessionId: 'active-process-session',
    state: 'working',
    entries: [
      {
        id: 'user-1',
        type: 'message',
        role: 'user',
        content: [{ type: 'text', text: 'Run the checks' }],
      },
      {
        id: 'thought-1',
        type: 'thought',
        content: [{ type: 'text', text: 'Still checking.' }],
      },
      {
        id: 'tool-1',
        type: 'tool',
        title: 'Run checks',
        kind: 'execute',
        status: 'in_progress',
        lastActivityAt: 1_725_000_000_000,
      },
    ],
  })

  assert.equal(transcript.turns[0]?.status, 'inProgress')
  assert.equal(transcript.turns[0]?.processItems.at(-1)?.lastActivityAt, 1_725_000_000_000)
})

test('surfaces the first and latest thoughts after a steer when no commentary follows', () => {
  const transcript = projectAcpTranscript({
    sessionId: 'steer-thought-only-session',
    state: 'working',
    entries: [
      {
        id: 'user-1',
        type: 'message',
        role: 'user',
        content: [{ type: 'text', text: 'Advance the optimization CR' }],
      },
      {
        id: 'thought-0',
        type: 'thought',
        content: [{ type: 'text', text: 'Inspecting the current diff and gates.' }],
      },
      {
        id: 'tool-0',
        type: 'tool',
        title: 'Run gate check',
        kind: 'execute',
        status: 'completed',
      },
      {
        id: 'steer-1',
        type: 'message',
        role: 'user',
        _meta: { farming: { steer: true } },
        content: [{ type: 'text', text: 'Inject the switch externally instead of fuxiTask.cpp' }],
      },
      {
        id: 'tool-inflight',
        type: 'tool',
        title: 'Read fuxiTask.cpp',
        kind: 'read',
        status: 'completed',
      },
      {
        id: 'thought-1',
        type: 'thought',
        content: [{ type: 'text', text: 'Feature flag configuration belongs externally rather than hardcoded locally. Tracing JobSettings.java next.' }],
      },
      {
        id: 'tool-1',
        type: 'tool',
        title: 'Read JobSettings.java',
        kind: 'read',
        status: 'completed',
      },
      {
        id: 'thought-mid',
        type: 'thought',
        content: [{ type: 'text', text: 'Tracing remaining reader call sites.' }],
      },
      {
        id: 'tool-mid',
        type: 'tool',
        title: 'Read storage_reader_factory.cpp',
        kind: 'read',
        status: 'completed',
      },
      {
        id: 'thought-2',
        type: 'thought',
        content: [{ type: 'text', text: 'Removing the redundant snapshot wrapper.' }],
      },
      {
        id: 'tool-2',
        type: 'tool',
        title: 'Edit reader_options.h',
        kind: 'edit',
        status: 'in_progress',
      },
    ],
  })

  const flow = acpProgressFlowEntries(transcript.turns[0]?.processItems || [])
  assert.equal(
    transcript.turns[0]?.processItems.find(item => item.id === 'thought-1')?.title,
    'Feature flag configuration belongs externally rather than hardcoded locally.',
  )
  assert.deepEqual(
    flow.map(entry => (
      entry.kind === 'group'
        ? { kind: entry.kind, ids: entry.items.map(item => item.id) }
        : { kind: entry.kind, id: entry.item.id, type: entry.item.type }
    )),
    [
      { kind: 'group', ids: ['thought-0', 'tool-0'] },
      { kind: 'item', id: 'acp-steer-steer-1', type: 'user-steer' },
      { kind: 'group', ids: ['tool-inflight'] },
      { kind: 'item', id: 'thought-1', type: 'thought' },
      { kind: 'group', ids: ['tool-1', 'thought-mid', 'tool-mid'] },
      { kind: 'item', id: 'thought-2', type: 'thought' },
      { kind: 'group', ids: ['tool-2'] },
    ],
  )
})
