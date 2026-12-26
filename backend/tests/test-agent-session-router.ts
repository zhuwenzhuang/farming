const assert = require('assert');
const { encodeProviderSessionKey } = require('../../shared/provider-session-identity.js');
const express = require('express');
const { createAgentSessionRouter } = require('../agent-session-router.cjs');

type HttpServer = import('http').Server;

interface SessionRecord extends Record<string, unknown> {
  id: string;
  provider: string;
  providerHomeId?: string;
}

interface ListResponse {
  hasMore: boolean;
  nextCursor: string;
  sessions: SessionRecord[];
  total: number;
}

interface SearchResponse {
  query: string;
  scope: string;
  sessions: SessionRecord[];
  total: number;
}

function serverPort(server: HttpServer): number {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP listener');
  return address.port;
}

async function closeServer(server: HttpServer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

async function run(): Promise<void> {
  const sessions: SessionRecord[] = [
    {
      provider: 'codex',
      tags: [], note: '',
      providerHomeId: 'work',
      id: 'session-alpha',
      title: 'Alpha session',
      workspace: '/repo/alpha',
      updatedAt: '2026-08-09T03:00:00.000Z',
      pinned: false,
    },
    {
      provider: 'claude',
      tags: [], note: '',
      providerHomeId: 'default',
      id: 'session-beta',
      title: 'Beta session',
      workspace: '/repo/beta',
      updatedAt: '2026-08-09T02:00:00.000Z',
      pinned: true,
    },
    {
      provider: 'qwen',
      tags: [], note: '',
      providerHomeId: 'default',
      id: 'session-gamma',
      title: 'Gamma session',
      workspace: '/repo/gamma',
      updatedAt: '2026-08-09T01:00:00.000Z',
      pinned: false,
    },
  ];
  const displayRecords = [
    {
      providerSessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      displayPinned: true,
    },
    {
      providerSessionKey: encodeProviderSessionKey('claude', 'session-beta', 'default'),
      displayPinned: false,
    },
    {
      providerSessionKey: '',
      displayPinned: true,
    },
  ];
  const events: string[] = [];
  const loggedErrors: unknown[][] = [];
  const displayWrites: Array<{ patch: unknown; sessionKey: string }> = [];
  const archiveCalls: Array<{ provider: string; providerHomeId: string; sessionId: string }> = [];
  const unarchiveCalls: Array<{ provider: string; providerHomeId: string; sessionId: string }> = [];
  const rememberedKeys: Array<{ patch: unknown; sessionKey: string }> = [];
  const removedKeys: string[][] = [];
  const publishedMetadata: unknown[] = [];
  let mainPageSessionKeys: string[] = [encodeProviderSessionKey('codex', 'session-alpha', 'work')];
  let slowList: Promise<SessionRecord[]> | undefined;
  let observeRead: ((signal?: AbortSignal) => void) | undefined;
  let useCachedHistoryPage = false;
  let listFailure: Error | null = null;
  let listPending = false;
  let searchTimeoutMs = 50;
  let archiveResult: { error?: string; status?: number } = {};
  let archiveThrows = false;
  let unarchiveResult: { error?: string; status?: number } = {};
  let unarchiveThrows = false;
  const settings = {
    projectNames: { '/repo/beta': 'Friendly Project' },
    get searchTimeoutMs() {
      return searchTimeoutMs;
    },
  };
  const service = {
    async archiveSession(provider: string, sessionId: string, providerHomeId: string) {
      events.push('archive');
      archiveCalls.push({ provider, sessionId, providerHomeId });
      if (archiveThrows) throw new Error('archive transport failed');
      if (!archiveResult.error) {
        const archivedKey = encodeProviderSessionKey(provider, sessionId, providerHomeId);
        mainPageSessionKeys = mainPageSessionKeys.filter(key => key !== archivedKey);
      }
      return archiveResult;
    },
    async unarchiveSession(
      provider: string,
      sessionId: string,
      providerHomeId: string,
      commitMainPageMembership: () => void,
    ) {
      events.push('unarchive');
      unarchiveCalls.push({ provider, sessionId, providerHomeId });
      if (unarchiveThrows) throw new Error('unarchive transport failed');
      if (!unarchiveResult.error) commitMainPageMembership();
      return unarchiveResult;
    },
    getMainPageSessionKeys() {
      events.push('main-page-keys');
      return mainPageSessionKeys;
    },
    getSettings() {
      events.push('settings');
      return settings;
    },
    invalidate() {
      events.push('invalidate');
    },
    listDisplayRecords() {
      events.push('display');
      return displayRecords;
    },
    historyPage: () => (useCachedHistoryPage ? sessions : null),
    recentHistory: async () => sessions.slice(1),
    async listSessions(signal?: AbortSignal): Promise<SessionRecord[]> {
      events.push('list');
      observeRead?.(signal);
      if (slowList) return slowList;
      if (listFailure) throw listFailure;
      if (listPending) return new Promise<SessionRecord[]>(() => {});
      return sessions;
    },
    publishStateMetadata(state: unknown) {
      events.push('publish');
      publishedMetadata.push(state);
    },
    rememberMainPageSessionKey(sessionKey: string, patch: unknown) {
      events.push('remember');
      rememberedKeys.push({ patch, sessionKey });
      mainPageSessionKeys = [sessionKey, ...mainPageSessionKeys.filter(key => key !== sessionKey)];
    },
    removeMainPageSessionKeys(sessionKeys: readonly string[]) {
      events.push('remove');
      removedKeys.push([...sessionKeys]);
      const removed = new Set(sessionKeys);
      mainPageSessionKeys = mainPageSessionKeys.filter(key => !removed.has(key));
    },
    setProviderSessionDisplayState(sessionKey: string, patch: unknown) {
      events.push('set-display');
      displayWrites.push({ patch, sessionKey });
    },
  };

  const app = express();
  app.use((
    request: { method: string; path: string },
    response: { json: (body: unknown) => unknown; statusCode: number },
    next: () => void,
  ) => {
    if (request.method === 'POST' && request.path === '/api/main-page-agent-sessions') {
      const respond = response.json.bind(response);
      response.json = (body: unknown) => {
        if (response.statusCode === 200) events.push('response');
        return respond(body);
      };
    }
    next();
  });
  app.use('/api', createAgentSessionRouter(service));
  const server = await new Promise<HttpServer>(resolve => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const apiUrl = `http://127.0.0.1:${serverPort(server)}/api`;
  const baseUrl = `${apiUrl}/agent-sessions`;
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args);
  };

  const patchPin = (path: string, body?: string) => fetch(`${baseUrl}${path}`, {
    method: 'PATCH',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body }),
  });
  const postMembership = (body: string) => fetch(`${apiUrl}/main-page-agent-sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const postArchive = (path: string, body?: string) => fetch(`${baseUrl}${path}/archive`, {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body }),
  });
  const postUnarchive = (path: string, body?: string) => fetch(`${baseUrl}${path}/unarchive`, {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body }),
  });

  try {
    const fullList = await fetch(baseUrl);
    assert.strictEqual(fullList.status, 200);
    assert.strictEqual(fullList.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual(await fullList.json(), {
      sessions: [
        { ...sessions[0], pinned: true },
        { ...sessions[1], pinned: false },
        sessions[2],
      ],
      nextCursor: '',
      hasMore: false,
      total: 3,
      availableTags: [],
    });
    assert.deepStrictEqual(events, ['list', 'display']);

    const client = new AbortController();
    const readStarted = new Promise<AbortSignal | undefined>(resolve => { observeRead = resolve; });
    let rejectRead!: (reason: Error) => void;
    slowList = new Promise((_, reject) => { rejectRead = reject; });
    const abandoned = fetch(baseUrl, { signal: client.signal });
    const reader = await readStarted;
    assert.ok(reader);
    const closed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('reader did not detach')), 3000);
      reader.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    client.abort();
    await assert.rejects(abandoned, { name: 'AbortError' });
    await closed;
    rejectRead(new Error('obsolete scan'));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.strictEqual(loggedErrors.length, 0, 'a disconnected reader cannot receive a 500');
    observeRead = undefined;
    slowList = undefined;

    events.length = 0;
    useCachedHistoryPage = false;
    let finishScan!: (rows: SessionRecord[]) => void;
    slowList = new Promise(resolve => { finishScan = resolve; });
    const early = await (await fetch(`${baseUrl}?limit=1&history=recent`)).json() as ListResponse & { partial: boolean };
    assert.strictEqual(early.partial, true);
    assert.strictEqual(early.sessions[0].id, 'session-beta');
    const complete = fetch(`${baseUrl}?limit=1&history=complete`);
    finishScan(sessions);
    slowList = undefined;
    const final = await (await complete).json() as ListResponse & { projects: Array<{ id: string; count: number; other?: boolean }> };
    assert.strictEqual(final.sessions[0].id, 'session-alpha');
    assert.deepStrictEqual(final.projects.map(project => project.id), ['/repo/alpha', '/repo/beta', '/repo/gamma']);
    assert.deepStrictEqual(final.projects.map(project => project.count), [1, 1, 1]);
    const listCallsBeforePaging = events.filter(event => event === 'list').length;
    useCachedHistoryPage = true;
    const scoped = await (await fetch(`${baseUrl}?history=page&project=%2Frepo%2Fgamma`)).json() as ListResponse;
    assert.strictEqual(scoped.total, 1);
    assert.strictEqual(scoped.sessions[0].id, 'session-gamma');
    const more = await (await fetch(`${baseUrl}?history=page&limit=1&cursor=${encodeURIComponent(final.nextCursor)}`)).json() as ListResponse;
    assert.strictEqual(more.sessions[0].id, 'session-beta');
    const cachedSearch = await (await fetch(`${baseUrl}/search?q=gamma`)).json() as { sessions: SessionRecord[] };
    assert.strictEqual(cachedSearch.sessions.length, 1);
    // Cached historyPage is reused for both paging and unforced search without triggering listSessions again.
    assert.strictEqual(events.filter(event => event === 'list').length, listCallsBeforePaging);
    useCachedHistoryPage = false;

    events.length = 0;
    const firstPage = await fetch(`${baseUrl}?limit=1&force=1`);
    assert.strictEqual(firstPage.status, 200);
    const firstPageBody = await firstPage.json() as ListResponse;
    assert.deepStrictEqual(firstPageBody.sessions, [{ ...sessions[0], pinned: true }]);
    assert.strictEqual(firstPageBody.hasMore, true);
    assert(firstPageBody.nextCursor);
    assert.strictEqual(firstPageBody.total, 3);
    assert.deepStrictEqual(events, ['invalidate', 'list', 'display']);

    const secondPage = await fetch(`${baseUrl}?limit=1&cursor=${encodeURIComponent(firstPageBody.nextCursor)}`);
    assert.strictEqual(secondPage.status, 200);
    const secondPageBody = await secondPage.json() as ListResponse;
    assert.deepStrictEqual(secondPageBody.sessions, [{ ...sessions[1], pinned: false }]);
    assert.strictEqual(secondPageBody.hasMore, true);

    events.length = 0;
    const zeroLimit = await fetch(`${baseUrl}?limit=0`);
    assert.strictEqual(zeroLimit.status, 200);
    assert.strictEqual((await zeroLimit.json() as ListResponse).sessions.length, 1);

    events.length = 0;
    const invalidCursor = await fetch(`${baseUrl}?cursor=not-a-cursor`);
    assert.strictEqual(invalidCursor.status, 400);
    assert.strictEqual(invalidCursor.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual(await invalidCursor.json(), { error: 'Invalid Agent session cursor' });
    assert.deepStrictEqual(events, ['list', 'display'], 'display metadata is applied before filtering and pagination');

    events.length = 0;
    const search = await fetch(`${baseUrl}/search?q=%20FRIENDLY%20&force=1`);
    assert.strictEqual(search.status, 200);
    assert.strictEqual(search.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual(await search.json(), {
      sessions: [{ ...sessions[1], pinned: false }],
      total: 1,
      query: 'friendly',
      scope: 'id-title-project',
    });
    assert.deepStrictEqual(events, ['settings', 'invalidate', 'list', 'display']);

    const limitedSearch = await fetch(`${baseUrl}/search?q=session&limit=1`);
    assert.strictEqual(limitedSearch.status, 200);
    const limitedSearchBody = await limitedSearch.json() as SearchResponse;
    assert.strictEqual(limitedSearchBody.sessions.length, 1);
    assert.strictEqual(limitedSearchBody.total, 3);

    // Project-scoped search filters by canonical project BEFORE applying the limit cap.
    const scopedSearch = await fetch(`${baseUrl}/search?q=session&limit=1&project=${encodeURIComponent('/repo/gamma')}`);
    assert.strictEqual(scopedSearch.status, 200);
    const scopedSearchBody = await scopedSearch.json() as SearchResponse;
    assert.strictEqual(scopedSearchBody.sessions.length, 1);
    assert.strictEqual(scopedSearchBody.sessions[0].id, 'session-gamma');
    assert.strictEqual(scopedSearchBody.total, 1);

    listFailure = new Error('inventory unavailable');
    const failedList = await fetch(baseUrl);
    assert.strictEqual(failedList.status, 500);
    assert.strictEqual(failedList.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual(await failedList.json(), { error: 'inventory unavailable' });
    assert.strictEqual(loggedErrors.at(-1)?.[0], 'Failed to read agent sessions:');

    listFailure = new Error('search unavailable');
    const failedSearch = await fetch(`${baseUrl}/search?q=alpha`);
    assert.strictEqual(failedSearch.status, 500);
    assert.deepStrictEqual(await failedSearch.json(), { error: 'search unavailable' });
    assert.strictEqual(loggedErrors.at(-1)?.[0], 'Failed to search agent sessions:');

    listFailure = null;
    listPending = true;
    searchTimeoutMs = 5;
    const timedOutSearch = await fetch(`${baseUrl}/search?q=alpha`);
    assert.strictEqual(timedOutSearch.status, 504);
    assert.strictEqual(timedOutSearch.headers.get('cache-control'), 'no-store');
    assert.deepStrictEqual(await timedOutSearch.json(), { error: 'Agent search timed out' });

    listPending = false;
    events.length = 0;
    const pinned = await patchPin('/codex/session-alpha', JSON.stringify({ pinned: true, providerHomeId: 'work' }));
    assert.strictEqual(pinned.status, 200);
    assert.deepStrictEqual(await pinned.json(), {
      sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      pinned: true,
      tags: [], note: '',
    });
    assert.deepStrictEqual(events, ['set-display', 'display']);
    assert.deepStrictEqual(displayWrites, [{
      patch: { pinned: true },
      sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
    }]);

    const defaultHomePin = await patchPin('/CODEX/session-alpha', JSON.stringify({ pinned: false }));
    assert.strictEqual(defaultHomePin.status, 200);
    assert.deepStrictEqual(await defaultHomePin.json(), {
      sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'default'),
      pinned: false,
      tags: [], note: '',
    });
    assert.deepStrictEqual(displayWrites.at(-1), {
      patch: { pinned: false },
      sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'default'),
    });

    events.length = 0;
    const unknownProvider = await patchPin('/not-a-provider/session-alpha', JSON.stringify({ pinned: true }));
    assert.strictEqual(unknownProvider.status, 400);
    assert.deepStrictEqual(await unknownProvider.json(), { error: 'Invalid Agent session' });

    const unsafeSessionId = await patchPin('/codex/..%2Fescape', JSON.stringify({ pinned: true }));
    assert.strictEqual(unsafeSessionId.status, 400);
    assert.deepStrictEqual(await unsafeSessionId.json(), { error: 'Invalid Agent session' });

    const unsafeHomeId = await patchPin('/codex/session-alpha', JSON.stringify({ pinned: true, providerHomeId: 'bad home' }));
    assert.strictEqual(unsafeHomeId.status, 400);
    assert.deepStrictEqual(await unsafeHomeId.json(), { error: 'Invalid Agent session' });

    const nonBooleanPinned = await patchPin('/codex/session-alpha', JSON.stringify({ pinned: 'yes' }));
    assert.strictEqual(nonBooleanPinned.status, 400);
    assert.deepStrictEqual(await nonBooleanPinned.json(), { error: 'pinned must be a boolean' });

    const missingBody = await patchPin('/codex/session-alpha');
    assert.strictEqual(missingBody.status, 400);
    assert.deepStrictEqual(await missingBody.json(), { error: 'A session display or curation field is required' });

    const malformedPin = await patchPin('/codex/session-alpha', '{"pinned":');
    assert.strictEqual(malformedPin.status, 400);
    assert.deepStrictEqual(events, [], 'invalid display mutations must not reach the store');

    events.length = 0;
    mainPageSessionKeys = [
      encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      encodeProviderSessionKey('claude', 'session-beta', 'default'),
    ];
    const archived = await postArchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(archived.status, 200);
    assert.deepStrictEqual(await archived.json(), {
      success: true,
      sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      mainPageSessionKeys: [encodeProviderSessionKey('claude', 'session-beta', 'default')],
    });
    assert.deepStrictEqual(archiveCalls, [{
      provider: 'codex',
      sessionId: 'session-alpha',
      providerHomeId: 'work',
    }]);
    assert.deepStrictEqual(events, ['archive', 'main-page-keys', 'invalidate', 'publish']);

    events.length = 0;
    mainPageSessionKeys = [encodeProviderSessionKey('codex', 'session-alpha', 'work')];
    archiveResult = { error: 'session is running', status: 409 };
    const archiveConflict = await postArchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(archiveConflict.status, 409);
    assert.deepStrictEqual(await archiveConflict.json(), { error: 'session is running' });
    assert.deepStrictEqual(events, ['archive'], 'failed Archive must retain main-page membership');
    assert.deepStrictEqual(mainPageSessionKeys, [encodeProviderSessionKey('codex', 'session-alpha', 'work')]);

    archiveResult = {};
    const invalidArchive = await postArchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'bad home' }));
    assert.strictEqual(invalidArchive.status, 400);
    assert.deepStrictEqual(await invalidArchive.json(), { error: 'Invalid Agent session' });

    archiveThrows = true;
    const failedArchive = await postArchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(failedArchive.status, 500);
    assert.deepStrictEqual(await failedArchive.json(), { error: 'archive transport failed' });
    assert.strictEqual(loggedErrors.at(-1)?.[0], 'Failed to archive Agent session:');
    archiveThrows = false;

    events.length = 0;
    rememberedKeys.length = 0;
    mainPageSessionKeys = [];
    const unarchived = await postUnarchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(unarchived.status, 200);
    const restoredSessionKey = encodeProviderSessionKey('codex', 'session-alpha', 'work');
    assert.deepStrictEqual(await unarchived.json(), {
      success: true,
      sessionKey: restoredSessionKey,
      mainPageSessionKeys,
    });
    assert.deepStrictEqual(unarchiveCalls, [{
      provider: 'codex',
      sessionId: 'session-alpha',
      providerHomeId: 'work',
    }]);
    assert.deepStrictEqual(rememberedKeys, [{
      sessionKey: restoredSessionKey,
      patch: {
        provider: 'codex',
        providerSessionId: 'session-alpha',
        providerSessionKey: restoredSessionKey,
        providerHomeId: 'work',
      },
    }]);
    assert.deepStrictEqual(events, ['unarchive', 'remember', 'main-page-keys', 'invalidate', 'publish']);

    events.length = 0;
    unarchiveResult = { error: 'provider unarchive failed', status: 409 };
    const unarchiveConflict = await postUnarchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(unarchiveConflict.status, 409);
    assert.deepStrictEqual(await unarchiveConflict.json(), { error: 'provider unarchive failed' });
    assert.deepStrictEqual(events, ['unarchive'], 'failed Unarchive must not restore main-page membership');

    unarchiveResult = { error: 'Agent session not found', status: 404 };
    const unarchiveMissing = await postUnarchive('/codex/missing-session', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(unarchiveMissing.status, 404);
    assert.deepStrictEqual(await unarchiveMissing.json(), { error: 'Agent session not found' });
    assert.deepStrictEqual(events, ['unarchive', 'unarchive'], 'missing sessions must not restore main-page membership');

    unarchiveResult = {};
    const invalidUnarchive = await postUnarchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'bad home' }));
    assert.strictEqual(invalidUnarchive.status, 400);
    assert.deepStrictEqual(await invalidUnarchive.json(), { error: 'Invalid Agent session' });

    unarchiveThrows = true;
    const failedUnarchive = await postUnarchive('/codex/session-alpha', JSON.stringify({ providerHomeId: 'work' }));
    assert.strictEqual(failedUnarchive.status, 500);
    assert.deepStrictEqual(await failedUnarchive.json(), { error: 'unarchive transport failed' });
    assert.strictEqual(loggedErrors.at(-1)?.[0], 'Failed to unarchive Agent session:');
    unarchiveThrows = false;

    events.length = 0;
    publishedMetadata.length = 0;
    rememberedKeys.length = 0;
    removedKeys.length = 0;
    mainPageSessionKeys = [
      encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      encodeProviderSessionKey('claude', 'session-beta', 'default'),
    ];
    const added = await postMembership(JSON.stringify({
      operation: 'add',
      sessionKeys: [
        ' agent-session:claude:session-beta ',
        encodeProviderSessionKey('codex', 'session-alpha', 'work'),
        encodeProviderSessionKey('claude', 'session-beta', 'default'),
        '',
      ],
    }));
    assert.strictEqual(added.status, 200);
    assert.deepStrictEqual(await added.json(), { success: true, mainPageSessionKeys });
    assert.deepStrictEqual(events, ['remember', 'remember', 'main-page-keys', 'invalidate', 'response', 'publish']);
    assert.deepStrictEqual(rememberedKeys, [
      {
        patch: {
          provider: 'codex',
          providerSessionId: 'session-alpha',
          providerSessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
          providerHomeId: 'work',
        },
        sessionKey: encodeProviderSessionKey('codex', 'session-alpha', 'work'),
      },
      {
        patch: {
          provider: 'claude',
          providerSessionId: 'session-beta',
          providerSessionKey: encodeProviderSessionKey('claude', 'session-beta', 'default'),
          providerHomeId: 'default',
        },
        sessionKey: encodeProviderSessionKey('claude', 'session-beta', 'default'),
      },
    ]);
    assert.deepStrictEqual(publishedMetadata, [{ mainPageSessionKeys }]);

    events.length = 0;
    const removed = await postMembership(JSON.stringify({
      operation: 'remove',
      sessionKeys: [encodeProviderSessionKey('claude', 'session-beta', 'default'), encodeProviderSessionKey('qwen', 'session-gamma', 'default')],
    }));
    assert.strictEqual(removed.status, 200);
    assert.deepStrictEqual(await removed.json(), { success: true, mainPageSessionKeys });
    assert.deepStrictEqual(events, ['remove', 'main-page-keys', 'invalidate', 'response', 'publish']);
    assert.deepStrictEqual(removedKeys, [[
      encodeProviderSessionKey('claude', 'session-beta', 'default'),
      encodeProviderSessionKey('qwen', 'session-gamma', 'default'),
    ]]);

    events.length = 0;
    const invalidOperation = await postMembership(JSON.stringify({
      operation: 'replace',
      sessionKeys: [encodeProviderSessionKey('claude', 'session-beta', 'default')],
    }));
    assert.strictEqual(invalidOperation.status, 400);
    assert.deepStrictEqual(await invalidOperation.json(), {
      error: 'A valid main-page Agent session mutation is required',
    });

    const emptyKeys = await postMembership(JSON.stringify({ operation: 'add', sessionKeys: ['  '] }));
    assert.strictEqual(emptyKeys.status, 400);

    const unknownKey = await postMembership(JSON.stringify({
      operation: 'add',
      sessionKeys: ['agent-session:not-a-provider:session-alpha'],
    }));
    assert.strictEqual(unknownKey.status, 400);

    const tooManyKeys = await postMembership(JSON.stringify({
      operation: 'add',
      sessionKeys: Array.from({ length: 51 }, (_, index) => `agent-session:codex:session-${index}`),
    }));
    assert.strictEqual(tooManyKeys.status, 400);

    const malformedMembership = await postMembership('{"operation":');
    assert.strictEqual(malformedMembership.status, 400);
    assert.deepStrictEqual(events, [], 'invalid membership mutations must not reach the store');

    // Verify optional full-text searchSessions port delegates and preserves snippets + display pin states.
    const ftsApp = express();
    ftsApp.use('/api', createAgentSessionRouter({
      ...service,
      async searchSessions(allSessions, query) {
        assert.strictEqual(query, 'oom');
        return {
          query: 'oom',
          scope: 'id-title-project-content',
          total: 1,
          sessions: [{
            ...allSessions[0],
            searchMatchSource: 'content',
            searchSnippet: 'Investigated OOM inside columnar buffer',
            searchSnippetRanges: [{ start: 13, end: 16 }],
          }],
        };
      },
    }));
    const ftsServer = await new Promise<HttpServer>(resolve => {
      const listener = ftsApp.listen(0, () => resolve(listener));
    });
    try {
      const ftsResponse = await fetch(`http://127.0.0.1:${serverPort(ftsServer)}/api/agent-sessions/search?q=oom`);
      assert.strictEqual(ftsResponse.status, 200);
      const ftsBody = await ftsResponse.json() as SearchResponse;
      assert.strictEqual(ftsBody.scope, 'id-title-project-content');
      assert.strictEqual(ftsBody.total, 1);
      assert.strictEqual(ftsBody.sessions[0].id, 'session-alpha');
      assert.strictEqual(ftsBody.sessions[0].pinned, true);
      assert.strictEqual(ftsBody.sessions[0].searchMatchSource, 'content');
      assert.strictEqual(ftsBody.sessions[0].searchSnippet, 'Investigated OOM inside columnar buffer');
    } finally {
      await closeServer(ftsServer);
    }

    console.log('agent session router behavior passed');
  } finally {
    console.error = originalConsoleError;
    await closeServer(server);
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
