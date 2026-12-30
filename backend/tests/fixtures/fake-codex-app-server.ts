#!/bin/sh
':' //; script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"; repo_dir="$script_dir"; while [ ! -x "$repo_dir/node_modules/.bin/tsx" ] && [ "$repo_dir" != "/" ]; do repo_dir="$(dirname -- "$repo_dir")"; done; if [ ! -x "$repo_dir/node_modules/.bin/tsx" ]; then echo "Pinned tsx runtime not found above $script_dir" >&2; exit 127; fi; exec "$repo_dir/node_modules/.bin/tsx" "$0" "$@"

const readline = require('readline');
const fs = require('fs');

const sessionId = '019f0000-0000-7000-8000-000000000999';
const imagePath = process.env.FARMING_TEST_HISTORY_IMAGE_PATH || '';
const dataUrl = process.env.FARMING_TEST_HISTORY_IMAGE_DATA_URL || '';
const userInputResultFile = process.env.FARMING_TEST_USER_INPUT_RESULT_FILE || '';
const asyncQuestion = process.env.FARMING_TEST_ASYNC_QUESTION === '1';
const incomingInputs = process.env.FARMING_TEST_INCOMING_INPUTS === '1';
const stallPrompt = process.env.FARMING_TEST_STALL_PROMPT === '1';
const multiSession = process.env.FARMING_TEST_MULTI_SESSION === '1';
const splitUtf8 = process.env.FARMING_TEST_SPLIT_UTF8 === '1';
const requestLogFile = process.env.FARMING_TEST_REQUEST_LOG_FILE || '';
const closeGatePrefix = process.env.FARMING_TEST_CLOSE_GATE_PREFIX || '';
if (process.env.FARMING_TEST_STARTUP_ARGS_FILE) {
  fs.writeFileSync(process.env.FARMING_TEST_STARTUP_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
}
const providerResumeGatePrefix = process.env.FARMING_TEST_PROVIDER_RESUME_GATE_PREFIX || '';
const emitSubagentAfterResume = process.env.FARMING_TEST_EMIT_SUBAGENT_AFTER_RESUME === '1';
const backgroundChild = process.env.FARMING_TEST_BACKGROUND_CHILD === '1';
const childCompletionGate = process.env.FARMING_TEST_CHILD_COMPLETION_GATE || '';
const goalCompletionGate = process.env.FARMING_TEST_GOAL_COMPLETION_GATE || '';
const goalControl = process.env.FARMING_TEST_GOAL_CONTROL === '1';
let currentGoal: { objective: string; status: string } | null = null;
let nextTurn = 1;
let nextThread = 1;
const archivedThreads = new Set<string>();
const loadedEnvironments = new Map<string, Record<string, string>>();
const subscribedThreads = new Set<string>();
const loadedThreads = new Set<string>();

function loadEnvironment(id, params) {
  // A subscribed app-server thread keeps its running config on resume. An
  // unsubscribed idle thread can be cold-resumed with the new owner's config.
  if (!subscribedThreads.has(id)) {
    loadedEnvironments.set(id, { ...params.config?.shell_environment_policy?.set });
  }
  subscribedThreads.add(id);
  loadedThreads.add(id);
}

function thread(id = sessionId) {
  return {
    id,
    sessionId: id,
    historyMode: 'paginated',
    forkedFromId: null,
    preview: 'ACP history image test',
    ephemeral: false,
    modelProvider: 'openai',
    createdAt: 1,
    updatedAt: 2,
    recencyAt: 2,
    status: { type: 'idle' },
    path: process.env.FARMING_TEST_ROLLOUT_PATH || null,
    cwd: process.cwd(),
    cliVersion: '0.0.0-test',
    parentThreadId: id.endsWith('-child') ? id.slice(0, -6) : null,
    source: 'appServer',
    threadSource: null,
    agentNickname: null,
    agentRole: null,
    gitInfo: null,
    name: null,
    turns: [{
      id: 'turn-history-image',
      items: [{
        id: 'user-history-image',
        type: 'userMessage',
        content: [
          { type: 'text', text: splitUtf8 ? '通用谓词解析器' : '请检查历史图片', text_elements: [] },
          { type: 'localImage', path: imagePath },
          { type: 'image', url: dataUrl },
          { type: 'localImage', path: `${imagePath}.missing` },
        ],
      }, {
        id: 'user-history-steer',
        clientId: 'client-history-steer',
        type: 'userMessage',
        content: [
          { type: 'text', text: '重点检查恢复后的图片', text_elements: [] },
        ],
      }],
      itemsView: { type: 'full' },
      status: 'completed',
      error: null,
      startedAt: 1,
      completedAt: 2,
      durationMs: 1000,
    }],
  };
}

async function waitForProviderResumeGate() {
  if (!providerResumeGatePrefix) return;
  const gateFile = `${providerResumeGatePrefix}.${process.pid}`;
  const deadline = Date.now() + 10_000;
  while (!fs.existsSync(gateFile)) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for provider resume gate ${gateFile}`);
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function resultFor(method, params) {
  if (method === 'initialize') {
    return { userAgent: 'fake-codex-app-server/0.0.0',
      ...(process.env.FARMING_TEST_RETRY_DIAGNOSTIC ? { codexHome: process.env.CODEX_HOME } : {}) };
  }
  if (method === 'account/read') {
    const gateFile = process.env.FARMING_TEST_ACCOUNT_READ_GATE_FILE;
    const deadline = Date.now() + 10_000;
    while (gateFile && fs.existsSync(gateFile)) {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for account read gate');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return { account: null, requiresOpenaiAuth: false };
  }
  if (method === 'config/read') {
    return { config: {}, layers: [] };
  }
  if (method === 'permissionProfile/list' || method === 'thread/backgroundTerminals/list') {
    return { data: [], nextCursor: null };
  }
  if (method === 'skills/extraRoots/set') {
    return {};
  }
  if (method === 'skills/list') {
    return { data: [] };
  }
  if (method === 'thread/resume') {
    await waitForProviderResumeGate();
    if (process.env.FARMING_TEST_ACTIVE_WRITER === '1') throw new Error(`thread ${params.threadId} already has an active writer`);
    loadEnvironment(params.threadId, params);
    return {
      thread: { ...thread(params.threadId), turns: [] },
      itemsBackwardsCursor: 'history-start',
      model: 'gpt-5.6',
      modelProvider: 'openai',
      reasoningEffort: 'medium',
      serviceTier: null,
    };
  }
  if (method === 'thread/start' && (stallPrompt || multiSession || backgroundChild || userInputResultFile || goalCompletionGate || goalControl)) {
    const id = multiSession || backgroundChild
      ? `019f0000-0000-7000-8000-${String(nextThread++).padStart(12, '0')}`
      : sessionId;
    loadEnvironment(id, params);
    return {
      thread: { ...thread(id), turns: [] },
      model: 'gpt-5.6',
      modelProvider: 'openai',
      reasoningEffort: 'medium',
      serviceTier: null,
    };
  }
  if (method === 'thread/fork') {
    const id = `019f0000-0000-7000-8001-${String(nextThread++).padStart(12, '0')}`;
    loadEnvironment(id, params);
    return { thread: { ...thread(id), forkedFromId: params.threadId, turns: [] } };
  }
  if (method === 'turn/start' && (incomingInputs || stallPrompt || backgroundChild || userInputResultFile || goalCompletionGate)) {
    return {
      turn: {
        id: backgroundChild ? params.outputSchema ? 'turn-title' : `turn-parent-${nextTurn++}` : 'turn-stalled-title',
        items: [],
        status: 'inProgress',
        error: null,
      },
    };
  }
  if (method === 'thread/read') {
    return { thread: { ...thread(params.threadId), turns: [],
      ...(backgroundChild && params.threadId.endsWith('-child') ? {
        agentNickname: 'Background reviewer', status: { type: childCompletionGate && fs.existsSync(childCompletionGate) ? 'idle' : 'active' },
      } : {}),
    } };
  }
  if (method === 'thread/items/list') {
    if (process.env.FARMING_TEST_LONG_CHILD_HISTORY_FILE && fs.existsSync(process.env.FARMING_TEST_LONG_CHILD_HISTORY_FILE)
      && String(params.threadId).endsWith('-child')) {
      const huge = fs.readFileSync(process.env.FARMING_TEST_LONG_CHILD_HISTORY_FILE, 'utf8') === 'oversized';
      const entries = [
        { turnId: 'long-turn', item: { id: 'long-user', type: 'userMessage', content: [{ type: 'text', text: 'Review long command outputs', text_elements: [] }] } },
        ...Array.from({ length: huge ? 1 : 153 }, (_, i) => ({
          turnId: 'long-turn', item: { id: `long-tool-${i}`, type: 'commandExecution', command: `inspect fixture ${i}`,
            cwd: '/example', status: 'completed', exitCode: 0, durationMs: 10,
            aggregatedOutput: '中文🌱'.repeat(huge ? 250_000 : 4000), commandActions: [] },
        })),
        { turnId: 'long-turn', item: { id: 'long-answer', type: 'agentMessage', text: 'Long review completed.', phase: 'final_answer' } },
      ].reverse();
      const start = params.cursor ? Number(params.cursor) : 0;
      const end = Math.min(entries.length, start + Number(params.limit));
      return { data: entries.slice(start, end), nextCursor: end < entries.length ? String(end) : null };
    }
    if (process.env.FARMING_TEST_PAGED_CHILD_HISTORY === '1' && String(params.threadId).endsWith('-child') && !params.turnId) {
      const entries = Array.from({ length: 260 }, (_, i) => [
        { turnId: `turn-${i}`, item: { id: `user-${i}`, type: 'userMessage', content: [{ type: 'text', text: `Question ${i}`, text_elements: [] }] } },
        { turnId: `turn-${i}`, item: { id: `answer-${i}`, type: 'agentMessage', text: `Answer ${i}`, phase: 'final_answer' } },
      ]).flat().reverse();
      const start = params.cursor ? Number(params.cursor) : 0;
      const end = Math.min(entries.length, start + Number(params.limit));
      return { data: entries.slice(start, end), nextCursor: end < entries.length ? String(end) : null };
    }
    if (process.env.FARMING_TEST_PAGED_CHILD_HISTORY === '1' && /^turn-\d+$/.test(String(params.turnId))) {
      const i = Number(String(params.turnId).slice(5));
      return { data: [
        { turnId: params.turnId, item: { id: `user-${i}`, type: 'userMessage', content: [{ type: 'text', text: `Question ${i}`, text_elements: [] }] } },
        { turnId: params.turnId, item: { id: `answer-${i}`, type: 'agentMessage', text: `Answer ${i}`, phase: 'final_answer' } },
      ], nextCursor: null };
    }

    const entries = String(params.threadId).endsWith('-child')
      ? [{ turnId: 'child-turn', item: { id: 'child-question', type: 'userMessage', content: [{ type: 'text', text: 'Inspect the parser', text_elements: [] }] } },
        { turnId: 'child-turn', item: { id: 'child-answer', type: 'agentMessage', text: 'Live child history read without resume.', phase: 'final_answer' } }]
      : thread(params.threadId).turns.flatMap(turn => turn.items.map(item => ({ turnId: turn.id, item })));
    const appended = process.env.FARMING_TEST_APPENDED_HISTORY_FILE;
    const paginated = (process.env.FARMING_TEST_PAGINATED_HISTORY === '1' || Boolean(appended && fs.existsSync(appended)))
      && !String(params.threadId).endsWith('-child');
    const newest = { turnId: 'turn-history-newest', item: { id: 'user-history-newest', type: 'userMessage', content: [{ type: 'text', text: 'Newest paginated turn', text_elements: [] }] } };
    let data;
    let nextCursor: string | null = null;
    if (params.sortDirection === 'desc') data = paginated ? [newest] : [...entries].reverse();
    else if (paginated && params.cursor === 'items-newer') data = [newest];
    else { data = entries; nextCursor = paginated ? 'items-newer' : null; }
    // Keep a 64 MiB transport response outside the emitted ACP transcript.
    const fixturePadding = process.env.FARMING_TEST_LARGE_HISTORY === '1' && params.sortDirection === 'asc'
      ? `${'x'.repeat(1020)}恢复🌱`.repeat(65536) : undefined;
    return { data: data.map(entry => ({ ...entry, startedAtMs: null, completedAtMs: null })), nextCursor,
      ...(fixturePadding ? { fixturePadding } : {}) };
  }
  if (method === 'thread/turns/list') {
    if (process.env.FARMING_TEST_PAGED_CHILD_HISTORY === '1' && String(params.threadId).endsWith('-child')) {
      const end = params.cursor == null ? 260 : Number(params.cursor);
      const start = Math.max(0, end - Number(params.limit));
      return { data: Array.from({ length: end - start }, (_, offset) => {
        const i = end - offset - 1;
        if (i % 2) return { id: `turn-${i}`, status: 'completed', items: [], itemsView: 'notLoaded' };
        return { id: `turn-${i}`, status: 'completed', items: [
          { id: `user-${i}`, type: 'userMessage', content: [{ type: 'text', text: `Question ${i}`, text_elements: [] }] },
          { id: `answer-${i}`, type: 'agentMessage', text: `Answer ${i}`, phase: 'final_answer' },
        ] };
      }), nextCursor: start > 0 ? String(start) : null };
    }
    if (String(params.threadId).endsWith('-child')) return { data: [{ id: 'child-turn', items: [], itemsView: { type: 'summary' },
      status: backgroundChild && childCompletionGate && fs.existsSync(childCompletionGate) ? 'completed' : 'inProgress',
    }], nextCursor: null };

    const turns = thread(params.threadId).turns;
    if (process.env.FARMING_TEST_PAGINATED_HISTORY === '1' && params.cursor !== 'history-older') {
      return {
        data: [{
          ...turns[0],
          id: 'turn-history-newest',
          items: [{
            id: 'user-history-newest',
            type: 'userMessage',
            content: [{ type: 'text', text: 'Newest paginated turn', text_elements: [] }],
          }],
        }],
        nextCursor: 'history-older',
      };
    }
    return { data: [...turns].reverse(), nextCursor: null };
  }
  if (method === 'thread/archive') {
    if (process.env.FARMING_TEST_ARCHIVE_FAILURE_FILE && fs.existsSync(process.env.FARMING_TEST_ARCHIVE_FAILURE_FILE) && String(params.threadId).endsWith('-child-child')) throw new Error('Simulated descendant archive failure');
    archivedThreads.add(params.threadId);
    return {};
  }
  if (method === 'thread/unsubscribe' || method === 'thread/delete') {
    if (method === 'thread/unsubscribe' && process.env.FARMING_TEST_UNSUBSCRIBE_FAILURE_FILE
      && fs.existsSync(process.env.FARMING_TEST_UNSUBSCRIBE_FAILURE_FILE)) {
      throw new Error('Simulated fork ownership release failure');
    }
    const subscribed = subscribedThreads.delete(params.threadId);
    if (method === 'thread/delete') { loadedThreads.delete(params.threadId); return {}; }
    return { status: !loadedThreads.has(params.threadId) ? 'notLoaded' : subscribed ? 'unsubscribed' : 'notSubscribed' };
  }
  if (method === 'thread/list') {
    // App-server's default source filter excludes native children even when
    // ancestorThreadId is set. Exercise the real filter, not a permissive fake.
    if (params.ancestorThreadId && !params.sourceKinds?.includes('subAgent')) return { data: [], nextCursor: null };
    if ((backgroundChild || process.env.FARMING_TEST_CHILD_INVENTORY === '1') && params.ancestorThreadId) {
      const child = (await resultFor('thread/read', { threadId: `${params.ancestorThreadId}-child` })).thread;
      return { data: [child], nextCursor: null };
    }
    if (process.env.FARMING_TEST_ARCHIVE_CHILDREN === '1' && params.ancestorThreadId) {
      return { data: [`${params.ancestorThreadId}-child`, `${params.ancestorThreadId}-child-child`]
        .filter(id => !archivedThreads.has(id)).map(id => thread(id)), nextCursor: null };
    }
    return { data: [], nextCursor: null };
  }
  if (method === 'model/list') {
    return {
      data: (process.env.FARMING_TEST_MODEL_MATRIX === '1' ? ['gpt-5.6', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-6.3-astra'] : ['gpt-5.6']).map(model => ({
        id: model,
        model,
        upgrade: null,
        upgradeInfo: null,
        availabilityNux: null,
        displayName: model.toUpperCase(),
        description: 'test model',
        hidden: false,
        supportedReasoningEfforts: (process.env.FARMING_TEST_MODEL_MATRIX === '1' && model === 'gpt-5.6'
          ? ['medium', 'high'] : model === 'gpt-6.3-astra' ? ['medium', 'high', 'ultra', 'persistent'] : ['medium'])
          .map(reasoningEffort => ({ reasoningEffort, description: reasoningEffort })),
        defaultReasoningEffort: 'medium',
        inputModalities: ['text', 'image'],
        supportsPersonality: false,
        additionalSpeedTiers: [],
        serviceTiers: model === 'gpt-6.2-sol' ? [
          { id: 'priority', name: 'Fast', description: 'Faster responses' },
          { id: 'ultrafast', name: 'Ultrafast', description: 'Fastest responses' },
        ] : [],
        defaultServiceTier: null,
        isDefault: model === 'gpt-5.6',
      })),
      nextCursor: null,
    };
  }
  if (goalControl && method === 'thread/settings/update') return {};
  if (goalControl && method === 'thread/goal/set') {
    const goal = { threadId: params.threadId, objective: params.objective ?? currentGoal?.objective,
      status: params.status, tokensUsed: 3, timeUsedSeconds: 5, createdAt: 1, updatedAt: 2, tokenBudget: null };
    currentGoal = goal;
    return { goal };
  }
  if (goalControl && method === 'thread/goal/clear') {
    currentGoal = null;
    return { cleared: true };
  }
  if (method === 'thread/goal/get') {
    if (goalControl) return { goal: currentGoal };
    if (goalCompletionGate) return { goal: {
      threadId: params.threadId, objective: 'Continue the goal', status: 'active',
      tokensUsed: fs.existsSync(goalCompletionGate) ? 42 : 0,
      timeUsedSeconds: fs.existsSync(goalCompletionGate) ? 12 : 0,
      createdAt: 1, updatedAt: fs.existsSync(goalCompletionGate) ? 2 : 1,
    } };
    return { goal: null, revision: 0 };
  }
  if ((incomingInputs || asyncQuestion) && method === 'turn/steer') return { turnId: params.expectedTurnId };
  if (goalCompletionGate && method === 'turn/steer') {
    if (params.expectedTurnId !== 'goal-continuation') throw new Error('Steer targeted the wrong turn');
    return { turnId: 'goal-continuation' };
  }
  if (goalCompletionGate && method === 'turn/interrupt') {
    if (params.turnId !== 'goal-continuation') throw new Error('Interrupt targeted the wrong turn');
    fs.writeFileSync(goalCompletionGate, 'interrupted');
    return {};
  }
  throw new Error(`Unexpected fake Codex app-server request: ${method} ${JSON.stringify(params)}`);
}

async function writeResponse(message) {
  const bytes = Buffer.from(`${JSON.stringify(message)}\n`);
  if (process.env.FARMING_TEST_LARGE_HISTORY === '1') {
    // Odd-sized chunks also split multi-byte characters and JSON delimiters.
    for (let offset = 0; offset < bytes.length; offset += 32749) {
      if (!process.stdout.write(bytes.subarray(offset, offset + 32749))) {
        await new Promise<void>(resolve => process.stdout.once('drain', resolve));
      }
    }
    return;
  }
  if (!splitUtf8) {
    process.stdout.write(bytes);
    return;
  }

  const splitCharacter = Buffer.from('析');
  const splitAt = bytes.indexOf(splitCharacter);
  if (splitAt < 0) {
    process.stdout.write(bytes);
    return;
  }

  process.stdout.write(bytes.subarray(0, splitAt));
  for (const byte of splitCharacter) {
    await new Promise(resolve => setTimeout(resolve, 10));
    process.stdout.write(Buffer.from([byte]));
  }
  await new Promise(resolve => setTimeout(resolve, 10));
  process.stdout.write(bytes.subarray(splitAt + splitCharacter.length));
}

async function run() {
  const lines = readline.createInterface({ input: process.stdin });
  const pending = new Set();
  let outputQueue = Promise.resolve();
  const enqueueResponse = message => {
    const response = outputQueue.then(() => writeResponse(message));
    outputQueue = response.catch(() => {});
    return response;
  };
  const handleRequest = async request => {
    try {
      if (requestLogFile) {
        fs.appendFileSync(requestLogFile, `${JSON.stringify({
          pid: process.pid,
          method: request.method,
          params: request.params,
        })}\n`);
      }
      const result = await resultFor(request.method, request.params);
      if ((request.method === 'thread/resume' || request.method === 'thread/fork')
        && result?.thread?.historyMode === 'paginated' && request.params?.excludeTurns !== true) {
        await enqueueResponse({
          method: 'deprecationNotice',
          params: {
            summary: 'Full-history hydration is deprecated for paginated threads; use `excludeTurns: true`, then page with `thread/turns/list` and `thread/items/list`.',
            details: null,
          },
        });
      }
      if (request.method === 'thread/read' && result?.thread?.historyMode === 'paginated'
        && request.params?.includeTurns === true) {
        await enqueueResponse({
          method: 'deprecationNotice',
          params: {
            summary: 'Full-history hydration is deprecated for paginated threads; omit `includeTurns` or set it to `false`, then page with `thread/turns/list` and `thread/items/list`.',
            details: null,
          },
        });
      }
      if (process.env.FARMING_TEST_SHARED_DIAGNOSTIC_ISOLATION === '1') {
        const agentId = request.params?.config?.shell_environment_policy?.set?.FARMING_AGENT_ID;
        if (request.method === 'skills/list' || (request.method === 'thread/start' && request.params?.ephemeral === true)) {
          await enqueueResponse({
            method: 'configWarning',
            params: { summary: `Unscoped shared ${request.method} diagnostic`, details: null },
          });
        } else if (request.method === 'thread/fork') {
          await enqueueResponse({
            method: 'deprecationNotice',
            params: { summary: 'Unscoped fork creation diagnostic', details: null },
          });
        } else if ((request.method === 'thread/start' || request.method === 'thread/resume')
          && (agentId === 'shared-codex-b' || agentId === 'shared-codex-fork')) {
          await enqueueResponse({
            method: 'configWarning',
            params: { summary: `Scoped config advisory for ${agentId}`, details: null },
          });
        }
      }
      if (requestLogFile && process.env.FARMING_TEST_SESSION_ENVIRONMENT === '1'
        && ['thread/start', 'thread/resume', 'thread/fork'].includes(request.method)) {
        fs.appendFileSync(requestLogFile, `${JSON.stringify({
          pid: process.pid,
          method: 'fixture/session-environment',
          params: { threadId: result.thread.id, environment: loadedEnvironments.get(result.thread.id) },
        })}\n`);
      }
      const earlyClose = request.method === 'thread/unsubscribe' && result.status === 'unsubscribed'
        && closeGatePrefix && fs.existsSync(`${closeGatePrefix}.${request.params.threadId}`)
        && fs.readFileSync(`${closeGatePrefix}.${request.params.threadId}`, 'utf8') === 'early';
      if (earlyClose) {
        loadedThreads.delete(request.params.threadId);
        await enqueueResponse({ method: 'thread/closed', params: { threadId: request.params.threadId } });
      }
      const steerEchoOrder = process.env.FARMING_TEST_STEER_ECHO_ORDER;
      const emitSteerEcho = async () => {
        const { threadId, expectedTurnId: turnId, clientUserMessageId: clientId, input: content } = request.params;
        const item = { type: 'userMessage', id: `native:${clientId}`, clientId, content };
        for (let repeat = 0; repeat < 2; repeat++) {
          await enqueueResponse({ method: 'item/completed', params: { threadId, turnId, item } });
        }
        await enqueueResponse({ method: 'item/completed', params: { threadId, turnId,
          item: { type: 'userMessage', id: `receipt:${clientId}`, clientId: null,
            content: [{ type: 'text', text: 'Independent native input', text_elements: [] }] } } });
      };
      if (request.method === 'turn/steer' && steerEchoOrder === 'before') await emitSteerEcho();
      await enqueueResponse({
        id: request.id,
        result,
      });
      if (request.method === 'turn/steer' && steerEchoOrder === 'after') await emitSteerEcho();
      if (goalControl && request.method === 'thread/goal/set') {
        await enqueueResponse({ method: 'thread/goal/updated', params: { threadId: request.params.threadId, goal: result.goal } });
      }
      if (goalControl && request.method === 'thread/goal/clear') {
        await enqueueResponse({ method: 'thread/goal/cleared', params: { threadId: request.params.threadId } });
      }
      if (asyncQuestion && request.method === 'turn/steer') {
        const { threadId, expectedTurnId: turnId, clientUserMessageId: clientId, input: content } = request.params;
        fs.writeFileSync(userInputResultFile, JSON.stringify(request.params));
        await enqueueResponse({ method: 'item/completed', params: { threadId, turnId,
          item: { type: 'userMessage', id: 'async-native-receipt', clientId, content } } });
        await enqueueResponse({ method: 'turn/completed', params: { threadId,
          turn: { id: turnId, items: [], status: 'completed', error: null } } });
      }
      if (request.method === 'thread/unsubscribe' && result.status === 'unsubscribed' && !earlyClose) {
        // Unsubscribe responds before the owning app-server releases its writer.
        if (closeGatePrefix) {
          await enqueueResponse({ method: 'thread/closed', params: { threadId: `${request.params.threadId}-unrelated` } });
          const deadline = Date.now() + 10_000;
          while (!fs.existsSync(`${closeGatePrefix}.${request.params.threadId}`) && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          if (!fs.existsSync(`${closeGatePrefix}.${request.params.threadId}`)) return;
        }
        loadedThreads.delete(request.params.threadId);
        await enqueueResponse({ method: 'thread/closed', params: { threadId: request.params.threadId } });
      }
      if (incomingInputs && request.method === 'turn/start') {
        const threadId = request.params.threadId, turnId = result.turn.id;
        await enqueueResponse({ method: 'turn/started', params: { threadId, turn: result.turn } });
        for (const item of [
          { id: 'local-input', type: 'userMessage', content: request.params.input },
          { id: 'remote-input', type: 'userMessage', content: [{ type: 'text', text: 'Receiver-owned coordination message', text_elements: [] }] },
          { id: 'remote-input', type: 'userMessage', content: [{ type: 'text', text: 'Receiver-owned coordination message', text_elements: [] }] },
          { id: 'remote-input-two', type: 'userMessage', content: [{ type: 'text', text: 'Receiver-owned coordination message', text_elements: [] }] },
        ]) await enqueueResponse({ method: 'item/completed', params: { threadId, turnId, item } });
        const inputGate = process.env.FARMING_TEST_INPUT_COMPLETION_GATE;
        if (inputGate && !request.params.outputSchema) {
          const deadline = Date.now() + (process.env.FARMING_TEST_RETRY_DIAGNOSTIC ? 45_000 : 10_000);
          while (!fs.existsSync(inputGate)) {
            if (Date.now() >= deadline) throw new Error('Input completion gate timed out');
            await new Promise(resolve => setTimeout(resolve, 10));
          }
        }
        await enqueueResponse({ method: 'turn/completed', params: { threadId, turn: { ...result.turn, status: 'completed' } } });
      }
      if ((backgroundChild || userInputResultFile || goalCompletionGate) && request.method === 'turn/start' && request.params.outputSchema) {
        await enqueueResponse({ method: 'turn/completed', params: { threadId: request.params.threadId,
          turn: { ...result.turn, status: 'completed' } } });
      }
      const controlStartsTurn = goalControl && request.method === 'thread/goal/set'
        && request.params.objective === 'First objective';
      if (goalCompletionGate && (controlStartsTurn || (request.method === 'turn/start' && !request.params.outputSchema))) {
        const threadId = request.params.threadId;
        const emitTurn = (turn, status) => enqueueResponse({ method: status === 'inProgress' ? 'turn/started' : 'turn/completed',
          params: { threadId, turn: { ...turn, status } } });
        if (!controlStartsTurn) {
          await emitTurn(result.turn, 'inProgress');
          await emitTurn(result.turn, 'completed');
        }
        const autonomous = { items: [], error: null, ...result.turn, id: 'goal-continuation' };
        await emitTurn(autonomous, 'inProgress');
        await enqueueResponse({ method: 'item/agentMessage/delta', params: {
          threadId, turnId: autonomous.id, itemId: 'goal-answer', delta: 'Autonomous goal work is visible.',
        } });
        const completion = (async () => {
          const deadline = Date.now() + 10000;
          while (!fs.existsSync(goalCompletionGate)) {
            if (Date.now() >= deadline) throw new Error('Goal completion gate timed out');
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          await emitTurn(autonomous, fs.readFileSync(goalCompletionGate, 'utf8'));
        })();
        pending.add(completion);
        void completion.finally(() => pending.delete(completion));
      }
      if (userInputResultFile && request.method === 'turn/start' && !request.params.outputSchema) {
        await enqueueResponse({ method: 'turn/started', params: { threadId: request.params.threadId, turn: result.turn } });
        if (asyncQuestion) {
          await enqueueResponse({ method: 'item/completed', params: { threadId: request.params.threadId, turnId: result.turn.id,
            item: { id: 'async-question', type: 'agentMessage', text: 'Sign in to continue', phase: 'commentary',
              delivery: 'async', questions: [{ title: 'Ready to continue?', options: [] }] } } });
          return;
        }
        await enqueueResponse({ id: 'fixture-user-input', method: 'item/tool/requestUserInput', params: {
          threadId: request.params.threadId, turnId: result.turn.id, itemId: 'question', autoResolutionMs: null,
          questions: [{ id: 'choice', header: 'Choice', question: 'Choose a target', isOther: true, isSecret: false,
            options: [{ label: 'Local', description: 'This machine' }, { label: 'Remote', description: 'Another machine' }] }],
        } });
      }
      if (backgroundChild && request.method === 'turn/start' && !request.params.outputSchema) {
        const parentId = request.params.threadId;
        const childId = `${parentId}-child`;
        await enqueueResponse({ method: 'turn/started', params: { threadId: parentId, turn: result.turn } });
        await enqueueResponse({ method: 'item/started', params: { threadId: parentId, turnId: result.turn.id,
          item: { type: 'subAgentActivity', id: `activity-${result.turn.id}`, kind: 'message',
            agentThreadId: childId, agentPath: '/root/reviewer', text: 'Child working independently' } } });
        await enqueueResponse({ method: 'item/agentMessage/delta', params: {
          threadId: childId, turnId: 'child-turn', itemId: 'child-answer', delta: `Child update during ${result.turn.id}.`,
        } });
        await enqueueResponse({ method: 'turn/completed', params: { threadId: parentId,
          turn: { ...result.turn, status: request.params.input?.some(item => item.text === 'Cancel parent only') ? 'interrupted' : 'completed' } } });
      }
      if (backgroundChild && request.method === 'thread/list' && childCompletionGate && fs.existsSync(childCompletionGate)) {
        const childId = `${request.params.ancestorThreadId}-child`;
        await enqueueResponse({ method: 'item/agentMessage/delta', params: {
          threadId: childId, turnId: 'child-turn', itemId: 'child-answer', delta: 'Child finished after parent prompt returned.',
        } });
        await enqueueResponse({ method: 'turn/completed', params: { threadId: childId,
          turn: { id: 'child-turn', items: [], status: 'completed', error: null } } });
      }
      if (request.method === 'thread/resume' && emitSubagentAfterResume) {
        const childId = `${request.params.threadId}-child`;
        await enqueueResponse({
          method: 'thread/started',
          params: {
            thread: {
              ...thread(childId),
              parentThreadId: request.params.threadId,
              agentNickname: 'provider-restart-child',
            },
          },
        });
      }
    } catch (error) {
      await enqueueResponse({
        id: request.id,
        error: { code: -32601, message: error.message },
      });
    }
  };
  for await (const line of lines) {
    if (!line.trim()) continue;
    const request = JSON.parse(line);
    if (request.id === 'fixture-user-input' && !request.method) {
      fs.writeFileSync(userInputResultFile, JSON.stringify(request));
      await enqueueResponse({ method: 'turn/completed', params: { threadId: sessionId,
        turn: { id: 'turn-stalled-title', items: [], status: 'completed', error: null } } });
      continue;
    }
    if (request.id === undefined) continue;
    if (!providerResumeGatePrefix && !closeGatePrefix && !process.env.FARMING_TEST_INPUT_COMPLETION_GATE) {
      await handleRequest(request);
      continue;
    }
    const operation = handleRequest(request);
    pending.add(operation);
    void operation.finally(() => pending.delete(operation));
  }
  await Promise.allSettled([...pending]);
  await outputQueue;
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
