import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  requestWorkspace, requestLanguageServerTransport, setWorkspaceRequestTransport,
  setWorkspaceRequestTransportReady, settleWorkspaceRequest, settleLanguageServerRequest, WorkspaceTransportError,
} from '../src/lib/workspace-request-client'
import type { WorkspaceCancelMessage, WorkspaceRequestMessage } from '../shared/browser-protocol'
import { createWebSocketWorkspaceRequestHandlers } from '../backend/websocket-workspace-request-handlers.cjs'
import { rejectReadOnlyClientMutation } from '../backend/read-only-access.cjs'

test('read-only LSP rejection settles pending requests and releases their admission', { timeout: 5_000 }, async t => {
  const frames: string[] = []
  let dispatched = 0
  const controller = new AbortController()
  const viewer = { accessMode: 'read-only', send(body: string) {
    const message = JSON.parse(body)
    frames.push(message.type)
    if (message.type === 'language-server-result') queueMicrotask(() => settleLanguageServerRequest(message))
  } }
  t.after(() => { controller.abort(); setWorkspaceRequestTransport(null) })
  setWorkspaceRequestTransport(message => {
    if (!rejectReadOnlyClientMutation(viewer, message)) dispatched++
    return true
  })
  setWorkspaceRequestTransportReady(true)
  const requests = Array.from({ length: 6 }, () => assert.rejects(
    requestLanguageServerTransport({ operation: 'capability', rootId: 'root' }, {
      signal: controller.signal, timeoutMs: 1000,
    }),
    (error: unknown) => error instanceof WorkspaceTransportError && error.code === 'FORBIDDEN' && error.status === 403,
  ))
  await Promise.all(requests)
  assert.equal(dispatched, 0, 'denial must precede every language-server side effect')
  assert.deepEqual(frames, Array(6).fill('language-server-result'), 'no unrelated global error or timeout')
})

test('ignored LSP cancellation retains admission until completion without flooding the server', { timeout: 5_000 }, async t => {
  const releases: Array<() => void> = []
  const errors: string[] = []
  const client = { readyState: 1, send: (raw: string) => {
    const message = JSON.parse(raw)
    if (message.error && message.error.code !== 'CANCELLED') errors.push(message.error.code)
    queueMicrotask(() => settleLanguageServerRequest(message))
  } }
  const handlers = createWebSocketWorkspaceRequestHandlers({
    openState: 1, maxMessageBytes: 1024 * 1024,
    executeWorkspace: async () => ({}),
    executeLanguageServer: async () => { await new Promise<void>(resolve => releases.push(resolve)); return { result: 'done' } },
    error: () => ({ code: 'FAILED', message: 'failed' }),
  })
  t.after(() => { handlers.close(client); setWorkspaceRequestTransport(null); releases.forEach(resolve => resolve()) })
  setWorkspaceRequestTransport(message => {
    if (message.type === 'language-server-request') handlers.languageServerRequest(client, message)
    else if (message.type === 'workspace-cancel') handlers.cancel(client, message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  for (let i = 0; i < 30; i++) {
    const controller = new AbortController()
    const request = requestLanguageServerTransport({ operation: 'capability', rootId: 'root' }, { signal: controller.signal })
    controller.abort()
    await assert.rejects(request, { name: 'AbortError' })
  }
  assert.equal(releases.length, 1, 'only the running request may reach a cancellation-ignoring server')
  const last = requestLanguageServerTransport({ operation: 'capability', rootId: 'root' })
  releases[0]()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(releases.length, 2, 'completion must release admission for the next live request')
  releases[1]()
  assert.deepEqual(await last, { result: 'done', supported: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, [])
})

test('restored directory bursts stay bounded and background work cannot block navigation', { timeout: 5_000 }, async t => {
  const sent: WorkspaceRequestMessage[] = []
  const controller = new AbortController()
  t.after(() => controller.abort())
  const pending: Promise<unknown>[] = []
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request') sent.push(message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  try {
    for (let i = 0; i < 100; i++) {
      pending.push(requestWorkspace({ operation: 'tree-decorations', rootId: 'root', path: `dir-${i}`, entryPaths: [] },
        { signal: controller.signal }).catch(error => error))
    }
    assert.equal(sent.length, 2, 'background restoration must have bounded delivery')
    for (let i = 0; i < 100; i++) {
      pending.push(requestWorkspace({ operation: 'tree', rootId: 'root', path: `dir-${i}` },
        { signal: controller.signal }).catch(error => error))
    }
    assert.equal(sent.length, 6, 'navigation retains its own four delivery slots')
    setWorkspaceRequestTransportReady(true)
    assert.equal(sent.length, 6, 'repeated readiness must neither replay sent work nor bypass admission')
    for (let i = 0; i < 200; i++) {
      const message = sent[i]
      assert(message, 'settlement must admit the next queued request')
      settleWorkspaceRequest({ type: 'workspace-result', requestId: message.requestId, ok: true, result: { path: message.request.operation } })
      assert(sent.length - i - 1 <= 6, 'the entire burst must respect delivery capacity')
    }
    assert.equal(sent.length, 200)
    assert((await Promise.all(pending)).every(value => !(value instanceof Error)))
  } finally {
    controller.abort()
    await Promise.all(pending)
    setWorkspaceRequestTransport(null)
  }
})

test('decoration supersession consumes only its explicitly cancelled acknowledgement', { timeout: 5_000 }, async context => {
  const sent: Array<WorkspaceRequestMessage | WorkspaceCancelMessage> = []
  const controller = new AbortController()
  context.after(() => { controller.abort(); setWorkspaceRequestTransport(null) })
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request' || message.type === 'workspace-cancel') sent.push(message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  const decoration = requestWorkspace({ operation: 'tree-decorations', rootId: 'root', path: 'directory', entryPaths: ['directory/file.md'] },
    { signal: controller.signal })
  const decorationRequest = sent.at(-1) as WorkspaceRequestMessage
  controller.abort()
  await assert.rejects(decoration, { name: 'AbortError' })
  assert.deepEqual(sent.at(-1), { type: 'workspace-cancel', requestId: decorationRequest.requestId })
  const cancellation = {
    type: 'workspace-result' as const, requestId: decorationRequest.requestId, ok: false,
    error: { code: 'CANCELLED', message: 'Workspace request was cancelled', status: 499 },
  }
  assert.equal(settleWorkspaceRequest(cancellation), true)
  assert.equal(settleWorkspaceRequest(cancellation), false, 'the cancelled admission is consumed exactly once')

  const tree = requestWorkspace<{ items: string[] }>({ operation: 'tree', rootId: 'root', path: 'directory' })
  const treeRequest = sent.at(-1) as WorkspaceRequestMessage
  assert.equal(settleWorkspaceRequest({ type: 'workspace-result', requestId: treeRequest.requestId, ok: true,
    result: { items: ['file.md'] } }), true)
  assert.deepEqual(await tree, { items: ['file.md'] })

  const liveDecoration = requestWorkspace({ operation: 'tree-decorations', rootId: 'root', path: 'directory', entryPaths: ['directory/file.md'] })
  const liveRequest = sent.at(-1) as WorkspaceRequestMessage
  const rejected = assert.rejects(liveDecoration, error => error instanceof WorkspaceTransportError && error.code === 'CANCELLED')
  assert.equal(settleWorkspaceRequest({ ...cancellation, requestId: liveRequest.requestId }), true)
  await rejected
})

test('queued cancellation and deadline never send mutations or claim an uncertain outcome', { timeout: 5_000 }, async t => {
  const sent: WorkspaceRequestMessage[] = []
  const controller = new AbortController()
  t.after(() => controller.abort())
  const pending: Promise<unknown>[] = []
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request') sent.push(message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  try {
    for (let i = 0; i < 4; i++) pending.push(requestWorkspace({ operation: 'tree', rootId: 'root', path: `${i}` },
      { signal: controller.signal }).catch(error => error))
    const queuedController = new AbortController()
    const cancelled = requestWorkspace({ operation: 'save-file', rootId: 'root', path: 'cancelled', content: '', baseSha1: 'v1' },
      { mutation: true, signal: queuedController.signal })
    queuedController.abort()
    await assert.rejects(cancelled, { name: 'AbortError' })
    await assert.rejects(requestWorkspace({ operation: 'save-file', rootId: 'root', path: 'expired', content: '', baseSha1: 'v1' },
      { mutation: true, timeoutMs: 10 }), error => error instanceof WorkspaceTransportError && error.code === 'TIMEOUT' && !error.uncertain)
    assert.equal(sent.length, 4)
    const last = requestWorkspace({ operation: 'tree', rootId: 'root', path: 'last' }, { signal: controller.signal })
    pending.push(last.catch(error => error))
    settleWorkspaceRequest({ type: 'workspace-result', requestId: sent[0].requestId, ok: true, result: {} })
    assert.equal(sent.at(-1)?.request.operation, 'tree')
    assert.equal(sent.length, 5, 'cancelled and timed-out work cannot hold or consume later admission')
  } finally {
    controller.abort()
    await Promise.all(pending)
    setWorkspaceRequestTransport(null)
  }
})

test('disconnected Files and LSP queues retain independent bounded capacity', { timeout: 5_000 }, async t => {
  setWorkspaceRequestTransport(null)
  const controller = new AbortController()
  t.after(() => controller.abort())
  const pending: Promise<unknown>[] = []
  try {
    for (let i = 0; i < 512; i++) pending.push(requestWorkspace({ operation: 'tree', rootId: 'root', path: `${i}` },
      { signal: controller.signal }).catch(error => error))
    for (let i = 0; i < 32; i++) pending.push(requestLanguageServerTransport({ operation: 'capability', rootId: 'root' },
      { signal: controller.signal }).catch(error => error))
    await assert.rejects(requestLanguageServerTransport({ operation: 'capability', rootId: 'root' }, { signal: controller.signal }),
      error => error instanceof WorkspaceTransportError && error.code === 'BUSY' && !error.uncertain)
  } finally {
    controller.abort()
    await Promise.all(pending)
  }
})

test('a full background backlog leaves admission capacity for interactive navigation', { timeout: 5_000 }, async t => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const pending: Promise<unknown>[] = []
  const sent: WorkspaceRequestMessage[] = []
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request') sent.push(message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  try {
    for (let i = 0; i < 512; i++) pending.push(requestWorkspace({ operation: 'tree-decorations', rootId: 'root', path: `${i}`, entryPaths: [] },
      { signal: controller.signal }).catch(error => error))
    const navigation = requestWorkspace({ operation: 'read-file', rootId: 'root', path: 'visible.md' }, { signal: controller.signal })
    pending.push(navigation.catch(error => error))
    const message = sent.at(-1)!
    assert.equal(message.request.operation, 'read-file', 'background queue saturation cannot reject navigation')
    settleWorkspaceRequest({ type: 'workspace-result', requestId: message.requestId, ok: true, result: { content: 'visible' } })
    assert.deepEqual(await navigation, { content: 'visible' })
  } finally {
    controller.abort()
    await Promise.all(pending)
    setWorkspaceRequestTransport(null)
  }
})

test('stalled foreground and background LSP requests cannot consume file admission', { timeout: 5_000 }, async t => {
  const sent: WorkspaceRequestMessage[] = []
  const controller = new AbortController()
  t.after(() => controller.abort())
  const pending: Promise<unknown>[] = []
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request') sent.push(message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  try {
    for (let i = 0; i < 520; i++) {
      pending.push(requestLanguageServerTransport({
        operation: 'request', rootId: 'root', filePath: 'Demo.java',
        method: i % 2 ? 'hover' : 'semanticTokens',
        ...(i % 2 ? {} : { priority: 'background' as const }),
      }, { signal: controller.signal }).catch(error => error))
    }
    for (const request of [
      { operation: 'read-file' as const, rootId: 'root', path: 'Demo.java' },
      { operation: 'tree-decorations' as const, rootId: 'root', path: '', entryPaths: [] },
    ]) {
      const read = requestWorkspace(request, { signal: controller.signal }).catch(error => error)
      pending.push(read)
      const message = sent.at(-1)
      assert.equal(message?.request.operation, request.operation, 'LSP saturation must leave both file lanes usable')
      settleWorkspaceRequest({ type: 'workspace-result', requestId: message!.requestId, ok: true, result: 'available' })
      assert.equal(await read, 'available')
    }
  } finally {
    controller.abort()
    await Promise.all(pending)
    setWorkspaceRequestTransport(null)
  }
})

test('background LSP saturation leaves an immediate interactive semantic slot', { timeout: 5_000 }, async () => {
  const controller = new AbortController()
  const methods: string[] = []
  const pending: Promise<unknown>[] = []
  setWorkspaceRequestTransport(message => {
    if (message.type === 'language-server-request') methods.push(message.request.operation === 'request' ? String(message.request.method) : 'capability')
    return true
  })
  setWorkspaceRequestTransportReady(true)
  try {
    for (let i = 0; i < 64; i++) pending.push(requestLanguageServerTransport({
      operation: 'request', rootId: 'root', filePath: 'Demo.java', method: 'diagnostics', priority: 'background',
    }, { signal: controller.signal }).catch(error => error))
    pending.push(requestLanguageServerTransport({ operation: 'request', rootId: 'root', filePath: 'Demo.java', method: 'hover' },
      { signal: controller.signal }).catch(error => error))
    assert.deepEqual(methods, ['diagnostics', 'hover'])
  } finally {
    controller.abort()
    await Promise.all(pending)
    setWorkspaceRequestTransport(null)
  }
})

test('Files cancellation retains physical admission and exact metadata bypasses expensive work', { timeout: 5_000 }, async t => {
  const releases: Array<() => void> = []
  const client = { readyState: 1, send(raw: string) { queueMicrotask(() => settleWorkspaceRequest(JSON.parse(raw))) } }
  const handlers = createWebSocketWorkspaceRequestHandlers({
    openState: 1, maxMessageBytes: 1024 * 1024,
    executeWorkspace: async request => {
      if (request.operation === 'resolve-path') return { path: 'nested/file.md', kind: 'file' }
      await new Promise<void>(resolve => releases.push(resolve))
      return { items: [] }
    },
    executeLanguageServer: async () => ({ result: null }),
    error: () => ({ code: 'FAILED', message: 'failed' }),
  })
  t.after(() => { handlers.close(client); setWorkspaceRequestTransport(null); releases.forEach(resolve => resolve()) })
  setWorkspaceRequestTransport(message => {
    if (message.type === 'workspace-request') handlers.workspaceRequest(client, message)
    else if (message.type === 'workspace-cancel') handlers.cancel(client, message)
    return true
  })
  setWorkspaceRequestTransportReady(true)
  for (let index = 0; index < 30; index++) {
    const controller = new AbortController()
    const pending = requestWorkspace({ operation: 'changes', rootId: 'root' }, { signal: controller.signal })
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
  }
  assert.equal(releases.length, 2, 'cancelled work cannot create a hidden server backlog')
  const result = await requestWorkspace({ operation: 'resolve-path', rootId: 'root', path: 'nested/file.md' })
  assert.deepEqual(result, { path: 'nested/file.md', kind: 'file' })
  const live = requestWorkspace({ operation: 'changes', rootId: 'root' })
  releases[0]()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(releases.length, 3)
  releases[2]()
  await live
})

test('snapshot retry shares the original budget and mutations never replay', async t => {
  const sent: WorkspaceRequestMessage[] = []
  t.after(() => setWorkspaceRequestTransport(null))
  setWorkspaceRequestTransport(message => { if (message.type === 'workspace-request') sent.push({ ...message }); return true })
  setWorkspaceRequestTransportReady(true)
  const read = requestWorkspace({ operation: 'changes', rootId: 'root', inventory: true }, { timeoutMs: 1000 })
  const error = { code: 'CONFLICT', status: 409, message: 'stale', details: { reason: 'snapshot-stale' } }
  settleWorkspaceRequest({ type: 'workspace-result', requestId: sent[0].requestId, ok: false, error })
  assert.equal(sent.length, 2)
  assert((sent[1].budgetMs ?? 0) <= (sent[0].budgetMs ?? 0))
  settleWorkspaceRequest({ type: 'workspace-result', requestId: sent[1].requestId, ok: false, error })
  await assert.rejects(read)
  assert.equal(sent.length, 2)
  const mutation = requestWorkspace({ operation: 'save-file', rootId: 'root', path: 'a', content: 'text', baseSha1: 'base' }, { mutation: true })
  settleWorkspaceRequest({ type: 'workspace-result', requestId: sent[2].requestId, ok: false, error })
  await assert.rejects(mutation)
  assert.equal(sent.length, 3)
})
