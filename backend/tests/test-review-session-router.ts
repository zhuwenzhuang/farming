const assert = require('assert');
const express = require('express');
const { createReviewSessionRouter } = require('../review-session-router.cjs');

type HttpServer = import('http').Server;

function serverPort(server: HttpServer): number {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP listener');
  return address.port;
}

async function run() {
  const calls = [];
  const revision = {
    base: '1'.repeat(40),
    createdAt: '2026-07-11T00:00:00.000Z',
    fixesBase: '1'.repeat(40),
    head: '2'.repeat(40),
    number: 1,
    reviewId: `review-${'a'.repeat(32)}`,
    root: '/repo',
  };
  const service = {
    async create(input) {
      calls.push(['create', input]);
      return revision;
    },
    async createFromAcp(input) {
      calls.push(['createFromAcp', input]);
      return revision;
    },
    async previewFromAcp(input) {
      calls.push(['previewFromAcp', input]);
      return { changes: [] };
    },
    get(reviewId) {
      calls.push(['get', reviewId]);
      return { ...revision, revisions: [revision] };
    },
    async refresh(reviewId) {
      calls.push(['refresh', reviewId]);
      return { ...revision, unchanged: true };
    },
  };
  const app = express();
  app.use('/api/review-sessions', createReviewSessionRouter(service));
  const server = await new Promise<HttpServer>(resolve => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const transport = { connections: 0, closed: 0, timeouts: 0, clientErrors: 0 };
  server.on('connection', socket => {
    transport.connections += 1;
    socket.on('close', () => { transport.closed += 1; });
    socket.on('timeout', () => { transport.timeouts += 1; });
  });
  const originalEmit = server.emit;
  server.emit = function (event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'clientError') transport.clientErrors += 1;
    return Reflect.apply(originalEmit, this, [event, ...args]);
  };
  let requestStep = 'setup';
  function request(step: string, url: string, init?: RequestInit): Promise<Response> {
    requestStep = step;
    return fetch(url, init);
  }
  const baseUrl = `http://127.0.0.1:${serverPort(server)}`;
  try {
    const created = await request('create', `${baseUrl}/api/review-sessions`, {
      body: JSON.stringify({ agentId: 'agent-1', base: 'HEAD' }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    assert.strictEqual(created.status, 201);
    assert.deepStrictEqual(calls.at(-1), ['create', { agentId: 'agent-1', base: 'HEAD', root: undefined }]);

    const scoped = await request('create-scoped', `${baseUrl}/api/review-sessions`, {
      body: JSON.stringify({ agentId: 'agent-1', base: 'HEAD', modifiedWithinDays: 3, scope: 'untracked' }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    assert.strictEqual(scoped.status, 201);
    assert.deepStrictEqual(calls.at(-1), ['create', {
      agentId: 'agent-1',
      base: 'HEAD',
      modifiedWithinDays: 3,
      root: undefined,
      scope: 'untracked',
    }]);

    const acp = await request('create-acp', `${baseUrl}/api/review-sessions/acp`, {
      body: JSON.stringify({ agentId: 'agent-1', itemIds: ['tool-1', 'tool-2'] }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    assert.strictEqual(acp.status, 201);
    assert.deepStrictEqual(calls.at(-1), ['createFromAcp', {
      agentId: 'agent-1',
      itemIds: ['tool-1', 'tool-2'],
    }]);

    const preview = await request('preview-acp', `${baseUrl}/api/review-sessions/acp/preview`, {
      body: JSON.stringify({ agentId: 'agent-1', itemIds: ['tool-1', 'tool-2'] }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    assert.strictEqual(preview.status, 200);
    assert.deepStrictEqual(await preview.json(), { changes: [] });
    assert.deepStrictEqual(calls.at(-1), ['previewFromAcp', {
      agentId: 'agent-1',
      itemIds: ['tool-1', 'tool-2'],
    }]);

    const selected = await request('create-selected', `${baseUrl}/api/review-sessions`, {
      body: JSON.stringify({ root: '/repo', base: 'HEAD', paths: ['src/a.ts', 'src/b.ts'] }),
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    });
    assert.strictEqual(selected.status, 201);
    assert.deepStrictEqual(calls.at(-1), ['create', {
      agentId: undefined,
      base: 'HEAD',
      paths: ['src/a.ts', 'src/b.ts'],
      root: '/repo',
    }]);

    const loaded = await request('load', `${baseUrl}/api/review-sessions/${revision.reviewId}`);
    assert.strictEqual(loaded.status, 200);
    assert.deepStrictEqual(calls.at(-1), ['get', revision.reviewId]);

    const refreshed = await request('refresh', `${baseUrl}/api/review-sessions/${revision.reviewId}/revisions`, { method: 'POST' });
    assert.strictEqual(refreshed.status, 200);
    assert.deepStrictEqual(calls.at(-1), ['refresh', revision.reviewId]);

    console.log('test-review-session-router passed');
  } catch (error: unknown) {
    const causeCode = (error as { cause?: { code?: unknown } }).cause?.code;
    console.error(JSON.stringify({
      test: 'review-session-router',
      requestStep,
      causeCode: typeof causeCode === 'string' && /^[A-Z0-9_]{1,80}$/.test(causeCode) ? causeCode : null,
      transport,
    }));
    throw error;
  } finally {
    await new Promise(resolve => server.close(resolve));
    server.emit = originalEmit;
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
