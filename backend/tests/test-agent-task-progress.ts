import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH,
  isAgentStateWire,
  isAgentTaskProgressWire,
  normalizeTaskProgressMessage,
} from '../../shared/agent-state-wire.js';
import {
  advanceAgentStateBroadcast,
  advanceAgentStateMutation,
  agentStateBroadcastSnapshotForScope,
  createAgentStateBroadcastTracker,
} from '../agent-state-broadcast-protocol.cjs';
import { AgentCommunicationRuntime } from '../agent-communication-runtime.cjs';
import { attachAgentDelegation } from '../agent-delegation-runtime.cjs';
import { AgentManager } from '../agent-manager.cjs';
import { AcpRuntime } from '../acp-runtime.cjs';
import { AcpRuntimeHostProcess } from '../acp-runtime-host-process.cjs';
import { AcpRuntimeHostRuntime } from '../acp-runtime-host-runtime.cjs';
import { ConfigManager } from '../config-manager.cjs';
import { createControlRouter } from '../control-api.cjs';
import { parseArgs, run as runFarmingCli } from '../farming-cli.cjs';
import { renderFarmingAgentBootstrap } from '../farming-agent-bootstrap.cjs';

const require = createRequire(import.meta.url);

function baseAgentWire(overrides: Record<string, unknown> = {}) {
  return {
    id: 'agent-1',
    command: 'codex',
    cwd: '/tmp/work',
    output: '',
    status: 'running',
    isMain: false,
    activityLevel: 'warm',
    lastActivity: 1_700_000_000_000,
    attentionScore: 0,
    isZombie: false,
    providerCapabilities: {
      supportedRuntimes: ['terminal', 'acp'],
      runtimeSwitch: true,
      terminalProfile: true,
      terminalComposerInput: 'bracketed-paste',
      slashCommandDiscovery: true,
      goals: true,
      goalSubmission: { terminal: { kind: 'prompt' }, acp: { kind: 'prompt' } },
      terminalSessionFork: false,
      sessionFork: true,
      chatRuntime: 'acp',
      supportsChat: true,
      supportsSteer: true,
    },
    runtimeBinding: { kind: 'acp', state: 'working' },
    runtimeObservation: {
      kind: 'codex',
      phase: 'working',
      confidence: 'authoritative',
      source: 'structured-runtime',
      observerVersion: '1',
      observedAt: 1_700_000_000_000,
    },
    ...overrides,
  };
}

async function fetchJson(
  baseUrl: string,
  pathname: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = await response.json() as Record<string, unknown>;
  return { status: response.status, body };
}

test('shared AgentStateWire validates taskProgress boundaries strictly', () => {
  assert.equal(normalizeTaskProgressMessage(undefined), undefined);
  assert.equal(normalizeTaskProgressMessage('   '), undefined);
  assert.equal(normalizeTaskProgressMessage('  等待  动效样片  '), '等待 动效样片');
  assert.equal(normalizeTaskProgressMessage('line1\nline2'), null);
  assert.equal(normalizeTaskProgressMessage('line1\rline2'), null);
  assert.equal(normalizeTaskProgressMessage('bad\tcontrol'), null);
  assert.equal(normalizeTaskProgressMessage('a'.repeat(AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH)), 'a'.repeat(AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH));
  assert.equal(normalizeTaskProgressMessage('a'.repeat(AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH + 1)), null);

  assert.equal(isAgentTaskProgressWire({ percent: 0, updatedAt: 1 }), true);
  assert.equal(isAgentTaskProgressWire({ percent: 100, message: '核验构建', updatedAt: Date.now() }), true);
  assert.equal(isAgentTaskProgressWire({ percent: -1, updatedAt: 1 }), false);
  assert.equal(isAgentTaskProgressWire({ percent: 101, updatedAt: 1 }), false);
  assert.equal(isAgentTaskProgressWire({ percent: 45.5, updatedAt: 1 }), false);
  assert.equal(isAgentTaskProgressWire({ percent: 45, message: '', updatedAt: 1 }), false);
  assert.equal(isAgentTaskProgressWire({ percent: 45, message: 'a\nb', updatedAt: 1 }), false);
  assert.equal(isAgentTaskProgressWire({ percent: 45, updatedAt: 0 }), false);

  assert.equal(isAgentStateWire(baseAgentWire()), true);
  assert.equal(isAgentStateWire(baseAgentWire({ taskProgress: { percent: 45, message: '等待动效样片', updatedAt: 1_700_000_000_000 } })), true);
  assert.equal(isAgentStateWire(baseAgentWire({ taskProgress: { percent: 45, updatedAt: 1_700_000_000_000 } })), true);
  assert.equal(isAgentStateWire(baseAgentWire({ taskProgress: { percent: 105, updatedAt: 1_700_000_000_000 } })), false);
});

test('CLI parses, validates, and dispatches farming progress using trusted self identity only', async () => {
  assert.deepEqual(parseArgs(['progress', '0']), { command: 'progress', options: { clear: false, percent: 0 } });
  assert.deepEqual(parseArgs(['progress', '45', '等待动效样片']), {
    command: 'progress',
    options: { clear: false, percent: 45, message: '等待动效样片' },
  });
  assert.deepEqual(parseArgs(['progress', '100', '  完成', '回归  ']), {
    command: 'progress',
    options: { clear: false, percent: 100, message: '完成 回归' },
  });
  assert.deepEqual(parseArgs(['progress', '50', '   ']), {
    command: 'progress',
    options: { clear: false, percent: 50 },
  });
  assert.deepEqual(parseArgs(['progress', 'clear']), { command: 'progress', options: { clear: true } });
  assert.deepEqual(parseArgs(['progress', '--help']), { command: 'help' });

  assert.throws(() => parseArgs(['progress']), /percentage.*clear/i);
  assert.throws(() => parseArgs(['progress', '-5']), /Unknown option/);
  assert.throws(() => parseArgs(['progress', '101']), /0 and 100/);
  assert.throws(() => parseArgs(['progress', '45.5']), /integer percentage/);
  assert.throws(() => parseArgs(['progress', '45%']), /integer percentage/);
  assert.throws(() => parseArgs(['progress', 'clear', 'extra']), /additional arguments/);
  assert.throws(() => parseArgs(['progress', '45', '--agent', 'other']), /Unknown option: --agent/);
  assert.throws(() => parseArgs(['progress', '45', '-a', 'other']), /Unknown option: -a/);
  assert.throws(() => parseArgs(['progress', '45', '第一行\n第二行']), /single line/);
  assert.throws(() => parseArgs(['progress', '45', 'bad\ttext']), /control characters/);
  assert.throws(
    () => parseArgs(['progress', '45', '字'.repeat(AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH + 1)]),
    new RegExp(`at most ${AGENT_TASK_PROGRESS_MAX_MESSAGE_LENGTH} characters`),
  );

  // Verify app-cli exposes progress help and rejects invalid usage cleanly.
  const helpOutput = execFileSync(process.execPath, ['backend/farming-app-cli.cjs', '--help'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.match(helpOutput, /farming progress <0\.\.100>/);
  assert.match(helpOutput, /farming progress clear/);
  const invalidRun = spawnSync(process.execPath, ['backend/farming-app-cli.cjs', 'progress', '150'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.equal(invalidRun.status, 1);
  assert.match(invalidRun.stderr, /0 and 100/);

  // Verify bootstrap guidance includes milestone self-estimation, short phrase, no timer polling, clear, and optionality.
  const bootstrap = renderFarmingAgentBootstrap();
  assert.match(bootstrap, /farming" progress <0\.\.100>/);
  assert.match(bootstrap, /farming" progress clear/);
  assert.match(bootstrap, /4 to 8 Chinese characters/);
  assert.match(bootstrap, /not be polled or updated on a timer/i);
  assert.match(bootstrap, /not required for ordinary tasks/i);

  const requests: Array<{ method?: string; url?: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(body.clear
        ? { agentId: 'agent-self', taskProgress: null }
        : {
            agentId: 'agent-self',
            taskProgress: {
              percent: body.percent,
              ...(body.message ? { message: body.message } : {}),
              updatedAt: 1_700_000_000_000,
            },
          }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  const envKeys = [
    'FARMING_CONTROL_URL',
    'FARMING_DISABLE_AUTH',
    'FARMING_AGENT_ID',
    'FARMING_COMMUNICATION_TOKEN',
    'FARMING_PROGRESS_EPOCH',
  ] as const;
  const savedEnv = new Map(envKeys.map(key => [key, process.env[key]]));
  try {
    process.env.FARMING_CONTROL_URL = `http://127.0.0.1:${address.port}`;
    process.env.FARMING_DISABLE_AUTH = '1';
    delete process.env.FARMING_COMMUNICATION_TOKEN;
    delete process.env.FARMING_AGENT_ID;
    delete process.env.FARMING_PROGRESS_EPOCH;

    await assert.rejects(
      runFarmingCli(['progress', '20', '分析中'], { stdout: { write() {} } }),
      /inside the current Farming Agent session/,
    );

    process.env.FARMING_AGENT_ID = 'agent-self';
    process.env.FARMING_COMMUNICATION_TOKEN = 'farming-peer-v1.testtoken';
    process.env.FARMING_PROGRESS_EPOCH = 'epoch-self-1';

    let output = '';
    await runFarmingCli(['progress', '45', '等待动效样片'], {
      stdout: { write(chunk) { output += chunk; } },
    });
    assert.equal(output, 'Progress updated: 45% 等待动效样片\n');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'POST');
    assert.equal(requests[0].url, '/api/control/progress');
    assert.equal(requests[0].headers['x-farming-agent-token'], 'farming-peer-v1.testtoken');
    assert.equal(requests[0].headers['x-farming-agent-id'], 'agent-self');
    assert.equal(requests[0].headers['x-farming-progress-epoch'], 'epoch-self-1');
    assert.deepEqual(requests[0].body, { percent: 45, message: '等待动效样片' });

    output = '';
    await runFarmingCli(['progress', '60'], {
      stdout: { write(chunk) { output += chunk; } },
    });
    assert.equal(output, 'Progress updated: 60%\n');
    assert.deepEqual(requests[1].body, { percent: 60 });

    output = '';
    await runFarmingCli(['progress', 'clear'], {
      stdout: { write(chunk) { output += chunk; } },
    });
    assert.equal(output, 'Progress cleared\n');
    assert.deepEqual(requests[2].body, { clear: true });
  } finally {
    server.close();
    for (const key of envKeys) {
      const value = savedEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

async function withProgressRuntime(run: (ctx: {
  manager: AgentManager;
  communication: AgentCommunicationRuntime;
  root: string;
  baseUrl: string;
  delegate: ReturnType<typeof attachAgentDelegation>;
}) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farm-progress-life-'));
  const config = new ConfigManager({ configDir: root });
  config.init();
  const socketPath = path.join(root, 'host.sock');
  const engine = new AcpRuntime({
    configDir: root,
    resolveLaunch: () => ({
      command: process.execPath,
      args: ['--import', require.resolve('tsx'), path.resolve('backend/tests/fixtures/fake-acp-agent.mts')],
      version: 'test',
    }),
  });
  const host = new AcpRuntimeHostProcess({ configDir: root, socketPath, runtime: engine, exitOnShutdown: false });
  const facade = new AcpRuntimeHostRuntime({ configDir: root, socketPath, connectRetries: 5 });
  const app = express();
  const server = app.listen(0, '127.0.0.1');
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const communication: AgentCommunicationRuntime = new AgentCommunicationRuntime(root, () => manager);
  const manager = new AgentManager(config, {
    acpRuntime: facade,
    skipExecutablePreflight: true,
    authDisabled: true,
    agentShellEnvProvider: () => ({ ...process.env, FARMING_E2E_FAKE_EXECUTABLES: '1' }),
    controlUrl: baseUrl,
    communicationToken: id => communication.tokenForLaunch(id),
  });
  const delegate = attachAgentDelegation(root, manager, communication.credentials);
  const router = createControlRouter(manager, {
    authenticateAgentToken: async token => {
      const grant = await communication.credentials.authenticate(token);
      return grant && grant.principal.kind === 'agent' ? { agentId: grant.principal.agentId } : null;
    },
    delegate,
    mountProjectWorkspace: () => {},
  });
  app.use('/api/control', router as unknown as express.RequestHandler);

  try {
    await host.start();
    await manager.recoveryGate.wait();
    await run({ manager, communication, root, baseUrl, delegate });
  } finally {
    communication.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    try { await manager.dispose(); }
    finally {
      facade.disconnect();
      try { await host.dispose(); }
      finally {
        try { await manager.sessionPersistence.flushState(); }
        finally { await fs.rm(root, { recursive: true, force: true }); }
      }
    }
  }
}

test('control API enforces self-identity, fences other Agents and replaced sessions, updates delta+reconnect snapshots, and stays passive', { timeout: 40_000 }, () =>
  withProgressRuntime(async ({ manager, communication, root, baseUrl }) => {
    const agentA = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    const agentB = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(agentA && agentB);

    const recordA = manager.agents.get(agentA)!;
    const recordB = manager.agents.get(agentB)!;
    const tokenA = await communication.tokenForLaunch(agentA);
    const epochA = String(recordA.progressEpoch || '');
    assert.ok(epochA, 'fresh launch must mint a progress epoch');
    const externalGrant = await communication.credentials.issue(
      { kind: 'external', peerId: 'ext-peer', name: 'External' },
      [agentA],
      Date.now() + 60_000,
    );

    // Initialize state broadcast tracker to verify live state-delta and reconnect snapshot delivery.
    const tracker = createAgentStateBroadcastTracker();
    advanceAgentStateBroadcast(tracker, { agents: manager.getState().agents });
    const updates: Array<{ agentIds?: string[] }> = [];
    manager.on('update', (change: { agentIds?: string[] }) => updates.push(change));

    // Auth & input boundary rejections.
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', { method: 'POST', body: { percent: 10 } })).status, 403);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': 'invalid-token' },
      body: { percent: 10 },
    })).status, 403);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': externalGrant.token },
      body: { percent: 10 },
    })).status, 403);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentB, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 10 },
    })).status, 403);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 10, agentId: agentB },
    })).status, 400);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 101 },
    })).status, 400);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 50, message: '第一行\n第二行' },
    })).status, 400);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Progress-Epoch': epochA },
      body: { clear: true, percent: 50 },
    })).status, 400);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Progress-Epoch': 'stale-epoch' },
      body: { percent: 25 },
    })).status, 409);

    // Passive baseline before reporting.
    const beforeStateA = manager.getAgentState(agentA)!;
    assert.equal(beforeStateA.taskProgress, undefined);
    const beforeTranscript = await manager.getAcpSessionForRead(agentA);
    const beforeEntryCount = Array.isArray(beforeTranscript?.entries) ? beforeTranscript.entries.length : 0;

    // Report progress with phrase.
    const beforeNow = Date.now();
    const setRes = await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 75, message: '跑后端单测' },
    });
    const afterNow = Date.now();
    assert.equal(setRes.status, 200);
    const afterStateA = manager.getAgentState(agentA)!;
    assert.equal(isAgentStateWire(afterStateA), true);
    assert.equal(afterStateA.taskProgress?.percent, 75);
    assert.equal(afterStateA.taskProgress?.message, '跑后端单测');
    assert.ok(afterStateA.taskProgress!.updatedAt >= beforeNow && afterStateA.taskProgress!.updatedAt <= afterNow);
    assert.equal(manager.getAgentState(agentB)?.taskProgress, undefined, 'must not bleed to other Agent');

    // Passive invariants: no unread, no attention increment, no lastActivity bump, no transcript message.
    assert.equal(afterStateA.unread, beforeStateA.unread);
    assert.equal(afterStateA.attentionSeq, beforeStateA.attentionSeq);
    assert.equal(afterStateA.lastActivity, beforeStateA.lastActivity);
    const afterTranscript = await manager.getAcpSessionForRead(agentA);
    assert.equal(Array.isArray(afterTranscript?.entries) ? afterTranscript.entries.length : 0, beforeEntryCount);
    assert.ok(updates.some(change => change.agentIds?.includes(agentA)));

    // Verify state-delta and reconnect snapshot carry taskProgress.
    const delta1 = advanceAgentStateMutation(tracker, { upserts: [afterStateA] });
    assert.ok(delta1 && delta1.upserts.length === 1);
    assert.deepEqual(delta1.upserts[0].taskProgress, afterStateA.taskProgress);
    const reconnectSnap1 = agentStateBroadcastSnapshotForScope(tracker, 'all', null);
    assert.deepEqual(reconnectSnap1?.agents.find(a => a.id === agentA)?.taskProgress, afterStateA.taskProgress);

    // Backward regression allowed, and omitting message clears prior message.
    const regressRes = await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 40 },
    });
    assert.equal(regressRes.status, 200);
    const regressedStateA = manager.getAgentState(agentA)!;
    assert.equal(regressedStateA.taskProgress?.percent, 40);
    assert.equal(regressedStateA.taskProgress?.message, undefined, 'omitting message must clear old message');

    // Replaced-session fence: advancing progressEpoch rejects old epoch without mutating state.
    recordA.progressEpoch = 'replacement-epoch-2';
    const staleEpochRes = await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': epochA },
      body: { percent: 99, message: '旧会话串写' },
    });
    assert.equal(staleEpochRes.status, 409);
    assert.equal(manager.getAgentState(agentA)?.taskProgress?.percent, 40);

    // Clear progress with current epoch updates delta and reconnect snapshot.
    const clearRes = await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': 'replacement-epoch-2' },
      body: { clear: true },
    });
    assert.equal(clearRes.status, 200);
    const clearedStateA = manager.getAgentState(agentA)!;
    assert.equal(clearedStateA.taskProgress, undefined);
    const delta2 = advanceAgentStateMutation(tracker, { upserts: [clearedStateA] });
    assert.ok(delta2 && delta2.upserts.length === 1);
    assert.equal(delta2.upserts[0].taskProgress, undefined);
    const reconnectSnap2 = agentStateBroadcastSnapshotForScope(tracker, 'all', null);
    assert.equal(reconnectSnap2?.agents.find(a => a.id === agentA)?.taskProgress, undefined);

    // Archive clears progress and rejects late reports from archived/stopped Agent.
    await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': 'replacement-epoch-2' },
      body: { percent: 55, message: '准备归档' },
    });
    assert.equal(manager.getAgentState(agentA)?.taskProgress?.percent, 55);
    const archived = await manager.archiveAgent(agentA, { recordHistory: false, scheduleProviderArchive: false });
    assert.equal(archived.archived, true);
    assert.equal(manager.getAgentState(agentA)?.taskProgress, undefined, 'archive must clear taskProgress');
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenA, 'X-Farming-Agent-Id': agentA, 'X-Farming-Progress-Epoch': 'replacement-epoch-2' },
      body: { percent: 80 },
    })).status, 404);

    // Stop/kill clears progress and rejects late reports.
    const tokenB = await communication.tokenForLaunch(agentB);
    const epochB = String(recordB.progressEpoch || '');
    await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenB, 'X-Farming-Agent-Id': agentB, 'X-Farming-Progress-Epoch': epochB },
      body: { percent: 30, message: '待停止' },
    });
    assert.equal(manager.getAgentState(agentB)?.taskProgress?.percent, 30);
    const killed = await manager.killAgent(agentB, { recordHistory: false });
    assert.equal(killed.killed, true);
    assert.equal((await fetchJson(baseUrl, '/api/control/progress', {
      method: 'POST',
      headers: { 'X-Farming-Agent-Token': tokenB, 'X-Farming-Agent-Id': agentB, 'X-Farming-Progress-Epoch': epochB },
      body: { percent: 90 },
    })).status, 404);
  }));

test('taskProgress spans parent delegation wait and auto-continue, clears on task finish, and never pollutes new tasks', { timeout: 45_000 }, () =>
  withProgressRuntime(async ({ manager, communication, root, delegate }) => {
    // 1. Ordinary prompt with no progress report leaves taskProgress omitted.
    const ordinary = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(ordinary);
    await manager.sendComposerMessage(ordinary, 'farming peer integration ordinary task');
    await manager.waitForAgentReview(ordinary);
    assert.equal(manager.getAgentState(ordinary)?.taskProgress, undefined);

    // 2. Scheduled auto-continue retains progress across turns.
    const autoAgent = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(autoAgent);
    const autoRecord = manager.agents.get(autoAgent)!;
    const autoEpoch = String(autoRecord.progressEpoch || '');
    const setAuto = manager.setAgentTaskProgress(autoAgent, { percent: 35, message: '等待定时续跑' }, { progressEpoch: autoEpoch });
    assert.ok(!('error' in setAuto));
    if (autoRecord.runtimeBinding && autoRecord.runtimeBinding.kind === 'acp') {
      autoRecord.runtimeBinding.scheduledTasks = 1;
    }
    manager.reconcileTurnSettledTaskProgress(autoRecord);
    assert.equal(manager.getAgentState(autoAgent)?.taskProgress?.percent, 35, 'scheduled auto-continue must retain taskProgress');

    // Once scheduled auto-continue clears, settling the turn clears taskProgress.
    if (autoRecord.runtimeBinding && autoRecord.runtimeBinding.kind === 'acp') {
      delete autoRecord.runtimeBinding.scheduledTasks;
    }
    manager.reconcileTurnSettledTaskProgress(autoRecord);
    assert.equal(manager.getAgentState(autoAgent)?.taskProgress, undefined, 'settled turn without continuation must clear taskProgress');

    // Finished/stale progress on an idle Agent cannot pollute a newly submitted user prompt.
    const setStale = manager.setAgentTaskProgress(autoAgent, { percent: 88, message: '旧任务残留' }, { progressEpoch: autoEpoch });
    assert.ok(!('error' in setStale));
    assert.equal(manager.getAgentState(autoAgent)?.taskProgress?.percent, 88);
    await manager.sendComposerMessage(autoAgent, 'farming peer integration start a brand new task');
    await manager.waitForAgentReview(autoAgent);
    assert.equal(manager.getAgentState(autoAgent)?.taskProgress, undefined, 'new user task must not inherit finished taskProgress');

    // 3. Real parent-child delegation flow using fake-acp-agent CLI progress report:
    //    Parent reports "45 等待动效样片" and finishes Turn 1 while 2 children are running -> retained across idle gap
    //    and delegation wake -> cleared once all children are accepted and Turn 2 settles.
    const parent = await manager.startAgent('codex', root, null, { agentRuntimeMode: 'chat', wantsMain: false });
    assert.ok(parent);
    const parentToken = await communication.tokenForLaunch(parent);
    const hold = path.join(root, '.fake-hold-delegation');
    await fs.writeFile(hold, '');
    await manager.sendComposerMessage(parent, 'farming delegate sample with progress');
    await manager.waitForAgentReview(parent);

    // Parent turn 1 settled, now idle waiting on 2 active children: progress must remain!
    const waitingState = manager.getAgentState(parent)!;
    assert.equal(waitingState.delegation?.total, 2);
    assert.equal(waitingState.taskProgress?.percent, 45);
    assert.equal(waitingState.taskProgress?.message, '等待动效样片');

    // Release children so delegation auto-continues parent, accepts both children, and finishes Turn 2.
    await fs.unlink(hold);
    const deadline = Date.now() + 25_000;
    for (;;) {
      const listed = await delegate(parentToken, { action: 'list', parentAgentId: parent }) as {
        children: Array<{ status: string }>;
      };
      const currentParent = manager.getAgentState(parent);
      if (
        listed.children.length === 2
        && listed.children.every(child => child.status === 'accepted')
        && currentParent?.delegation === undefined
        && currentParent?.taskProgress === undefined
      ) {
        break;
      }
      assert.ok(Date.now() < deadline, 'parent did not accept both children and clear progress in time');
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }));
