import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AcpRuntime } from '../acp-runtime.cjs';
import { ConfigManager } from '../config-manager.cjs';
import { extractMessagesFromTranscript } from '../agent-session-search-index.cjs';
import {
  extractCopilotTranscriptMessages,
  findCopilotSessionFileAsync,
  findCopilotSessionFileSync,
  listCopilotSessionFilesAsync,
  listCopilotSessionFilesSync,
  parseCopilotEventsToAcpUpdates,
  parseCopilotWorkspaceYaml,
  readCopilotSessionMetadataAsync,
  readCopilotSessionMetadataSync,
} from '../copilot-session-store.cjs';
import { inferProviderTerminalActivity, nestedProviderTerminalCommand } from '../provider-terminal-observers.cjs';
import { exactCurationSessionExists } from '../session-curation-inventory.cjs';
import { OfflineTranscriptError, readOfflineSessionTranscript } from '../session-offline-transcript.cjs';

function writeFakeCopilotAcpScript(scriptPath: string): void {
  fs.writeFileSync(scriptPath, `
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

let currentMode = 'https://agentclientprotocol.com/protocol/session-modes#agent';
let currentModel = 'gpt-4.1';
let currentAllowAll = 'off';
let currentContextTier = 'default';
let activePrompt = null;
const historyBySession = new Map();

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\\n');
}

function configOptions() {
  return [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: currentMode,
      options: [
        { value: 'https://agentclientprotocol.com/protocol/session-modes#agent', name: 'Agent' },
        { value: 'https://agentclientprotocol.com/protocol/session-modes#plan', name: 'Plan' },
        { value: 'https://agentclientprotocol.com/protocol/session-modes#autopilot', name: 'Autopilot' },
      ],
    },
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: currentModel,
      options: [
        { value: 'auto', name: 'Auto' },
        { value: 'gpt-4.1', name: 'GPT-4.1' },
        { value: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5' },
      ],
    },
    {
      id: 'allow_all',
      name: 'Permissions',
      category: 'permissions',
      type: 'select',
      currentValue: currentAllowAll,
      options: [
        { value: 'off', name: 'Manual' },
        { value: 'auto', name: 'Assisted' },
        { value: 'on', name: 'Allow All' },
      ],
    },
    {
      id: 'contextTier',
      name: 'Context Size',
      category: 'other',
      type: 'select',
      currentValue: currentContextTier,
      options: [
        { value: 'default', name: 'Default' },
        { value: 'long_context', name: 'Long Context' },
      ],
    },
  ];
}

function modesSnapshot() {
  return {
    currentModeId: currentMode,
    availableModes: [
      { id: 'https://agentclientprotocol.com/protocol/session-modes#agent', name: 'Agent' },
      { id: 'https://agentclientprotocol.com/protocol/session-modes#plan', name: 'Plan' },
      { id: 'https://agentclientprotocol.com/protocol/session-modes#autopilot', name: 'Autopilot' },
    ],
  };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try { req = JSON.parse(trimmed); } catch { return; }
  const { id, method, params = {} } = req;

  if (method === 'initialize') {
    const interactive = params?.clientCapabilities?._meta?.['github.com/copilot']?.interactive === true;
    if (!interactive) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'missing interactive capability metadata' } });
      return;
    }
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Copilot', title: 'Copilot', version: '1.0.129' },
        agentCapabilities: {
          auth: { logout: {} },
          loadSession: true,
          mcpCapabilities: { http: true, sse: true },
          promptCapabilities: { image: true, audio: false, embeddedContext: true },
          sessionCapabilities: { close: {}, list: {} },
        },
        authMethods: [{ id: 'copilot-login', name: 'Log in with Copilot CLI' }],
        _meta: {
          steering: { supported: true },
          'github.com/copilot': { approveReadOnlyShellCommands: false },
        },
      },
    });
    return;
  }

  if (method === 'session/new') {
    const sessionId = crypto.randomUUID();
    historyBySession.set(sessionId, []);
    send({
      jsonrpc: '2.0',
      id,
      result: {
        sessionId,
        modes: modesSnapshot(),
        configOptions: configOptions(),
      },
    });
    return;
  }

  if (method === 'session/load') {
    const sid = String(params.sessionId || '');
    const entries = historyBySession.get(sid) || [
      { role: 'user', text: 'Loaded user turn' },
      { role: 'assistant', text: 'Loaded assistant turn' },
    ];
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: sid, update: { sessionUpdate: 'session_info_update', title: 'Copilot session', updatedAt: new Date().toISOString() } },
    });
    for (const entry of entries) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: {
            sessionUpdate: entry.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
            content: { type: 'text', text: entry.text },
          },
        },
      });
    }
    send({
      jsonrpc: '2.0',
      id,
      result: {
        modes: modesSnapshot(),
        configOptions: configOptions(),
      },
    });
    return;
  }

  if (method === 'session/set_mode') {
    currentMode = String(params.modeId || currentMode);
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'session/set_config_option') {
    if (params.configId === 'mode') currentMode = String(params.value || currentMode);
    if (params.configId === 'model') currentModel = String(params.value || currentModel);
    if (params.configId === 'allow_all') currentAllowAll = String(params.value || currentAllowAll);
    if (params.configId === 'contextTier') currentContextTier = String(params.value || currentContextTier);
    send({ jsonrpc: '2.0', id, result: { configOptions: configOptions() } });
    return;
  }

  if (method === '_session/steering') {
    if (!activePrompt || activePrompt.sessionId !== params.sessionId) {
      send({ jsonrpc: '2.0', id, result: { outcome: 'promptRequired', reason: 'noRunningTurn' } });
      return;
    }
    const steerText = Array.isArray(params.prompt)
      ? params.prompt.filter(block => block && block.type === 'text').map(block => block.text).join('\\n')
      : '';
    activePrompt.steered.push(steerText);
    send({ jsonrpc: '2.0', id, result: { outcome: 'injected' } });
    clearTimeout(activePrompt.timer);
    activePrompt.finish();
    return;
  }

  if (method === 'session/prompt') {
    const sid = String(params.sessionId || '');
    const text = Array.isArray(params.prompt)
      ? params.prompt.filter(block => block && block.type === 'text').map(block => block.text).join('\\n')
      : '';
    const finish = () => {
      const steered = activePrompt?.steered || [];
      activePrompt = null;
      const reply = [
        'Reply(' + currentModel + ',allow=' + currentAllowAll + ',env=' + (process.env.FARMING_AGENT_ID || 'none') + '): ' + text,
        ...(steered.length > 0 ? ['Steered: ' + steered.join(' | ')] : []),
      ].join(' / ');
      const list = historyBySession.get(sid) || [];
      list.push({ role: 'user', text }, { role: 'assistant', text: reply });
      historyBySession.set(sid, list);
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } },
        },
      });
      send({
        jsonrpc: '2.0',
        id,
        result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } },
      });
    };
    if (text.includes('HOLD_FOR_STEER')) {
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: sid,
          update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Working...' } },
        },
      });
      activePrompt = { sessionId: sid, steered: [], finish, timer: setTimeout(finish, 4000) };
      return;
    }
    finish();
    return;
  }

  if (method === 'session/close') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } });
});
`, 'utf8');
}

test('copilot session store parses workspace.yaml, events.jsonl, FTS messages, curation, and offline transcript', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-copilot-store-'));
  try {
    const copilotHome = path.join(root, '.copilot');
    const sessionId = 'f926f2ab-fffd-4dea-b2bb-c5ceb2d373ea';
    const sessionDir = path.join(copilotHome, 'session-state', sessionId);
    fs.mkdirSync(sessionDir, { recursive: true });

    const yamlContent = [
      `id: ${sessionId}`,
      'cwd: "/repo/copilot-project"',
      'git_root: /repo/copilot-project',
      'branch: main',
      'name: "Fix Windows build: path quoting"',
      'created_at: 2026-12-21T16:52:45.983Z',
      'updated_at: 2026-12-21T16:55:00.000Z',
      '',
    ].join('\n');
    const parsedYaml = parseCopilotWorkspaceYaml(yamlContent);
    assert.equal(parsedYaml.id, sessionId);
    assert.equal(parsedYaml.cwd, '/repo/copilot-project');
    assert.equal(parsedYaml.name, 'Fix Windows build: path quoting');
    fs.writeFileSync(path.join(sessionDir, 'workspace.yaml'), yamlContent);

    const events = [
      JSON.stringify({
        type: 'session.start',
        id: 'ev-1',
        timestamp: '2026-12-21T16:52:45.996Z',
        data: { sessionId, copilotVersion: '1.0.129', startTime: '2026-12-21T16:52:45.983Z', context: { cwd: '/repo/copilot-project' } },
      }),
      JSON.stringify({
        type: 'session.model_change',
        id: 'ev-2',
        timestamp: '2026-12-21T16:52:46.012Z',
        data: { newModel: 'claude-sonnet-4.5', reasoningEffort: 'high' },
      }),
      JSON.stringify({
        type: 'user.message',
        id: 'ev-3',
        timestamp: '2026-12-21T16:52:46.022Z',
        data: { messageId: 'u-1', content: '<current_datetime>2026-12-22T00:52:46+08:00</current_datetime>\n\nCheck package.json scripts' },
      }),
      '{"corrupt-trailing-line',
      JSON.stringify({
        type: 'assistant.message',
        id: 'ev-4',
        timestamp: '2026-12-21T16:52:47.100Z',
        data: {
          messageId: 'a-1',
          model: 'claude-sonnet-4.5',
          reasoningText: 'Inspecting package scripts first',
          content: 'Let me check package.json.',
          toolRequests: [{ toolCallId: 'call-1', name: 'view', arguments: { path: 'package.json' } }],
        },
      }),
      JSON.stringify({
        type: 'tool.execution_complete',
        id: 'ev-5',
        timestamp: '2026-12-21T16:52:47.300Z',
        data: { toolCallId: 'call-1', toolName: 'view', success: true, result: { content: '{"name":"farming-code"}' } },
      }),
      JSON.stringify({
        type: 'user.message',
        id: 'ev-6',
        timestamp: '2026-12-21T16:53:00.000Z',
        data: { messageId: 'u-2', content: 'Run the test command' },
      }),
      JSON.stringify({
        type: 'tool.execution_start',
        id: 'ev-7',
        timestamp: '2026-12-21T16:53:01.000Z',
        data: { toolCallId: 'call-2', toolName: 'bash', arguments: { command: 'npm test' } },
      }),
      JSON.stringify({
        type: 'tool.execution_complete',
        id: 'ev-8',
        timestamp: '2026-12-21T16:53:02.000Z',
        data: { toolCallId: 'call-2', toolName: 'bash', success: false, error: { message: 'exit code 1' } },
      }),
      JSON.stringify({
        type: 'assistant.message',
        id: 'ev-9',
        timestamp: '2026-12-21T16:53:03.000Z',
        data: { messageId: 'a-2', model: 'claude-sonnet-4.5', content: 'Tests failed with exit code 1.' },
      }),
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(sessionDir, 'events.jsonl'), events);

    const syncList = listCopilotSessionFilesSync(copilotHome);
    const asyncList = await listCopilotSessionFilesAsync(copilotHome);
    assert.equal(syncList.length, 1);
    assert.equal(asyncList.length, 1);
    assert.equal(syncList[0].sessionId, sessionId);

    assert.ok(findCopilotSessionFileSync(copilotHome, sessionId));
    assert.ok(await findCopilotSessionFileAsync(copilotHome, sessionId));
    assert.equal(findCopilotSessionFileSync(copilotHome, '../escape'), null);
    assert.equal(await exactCurationSessionExists('copilot', sessionId, copilotHome), true);
    assert.equal(await exactCurationSessionExists('copilot', '00000000-0000-4000-8000-000000000000', copilotHome), false);

    const metaSync = readCopilotSessionMetadataSync(syncList[0]);
    const metaAsync = await readCopilotSessionMetadataAsync(asyncList[0]);
    assert.ok(metaSync && metaAsync);
    assert.equal(metaSync.id, sessionId);
    assert.equal(metaSync.cwd, '/repo/copilot-project');
    assert.equal(metaSync.title, 'Fix Windows build: path quoting');
    assert.equal(metaSync.firstPrompt, 'Check package.json scripts');
    assert.equal(metaSync.model, 'claude-sonnet-4.5');
    assert.equal(metaSync.effort, 'high');
    assert.equal(metaSync.cliVersion, '1.0.129');
    assert.deepEqual(metaAsync, metaSync);

    const rawMessages = await extractCopilotTranscriptMessages(syncList[0].eventsPath);
    assert.equal(rawMessages.length, 4);
    assert.equal(rawMessages[0].role, 'user');
    assert.equal(rawMessages[0].text, 'Check package.json scripts');
    assert.equal(rawMessages[3].text, 'Tests failed with exit code 1.');

    const indexed = await extractMessagesFromTranscript('copilot', syncList[0].eventsPath, syncList[0].size);
    assert.equal(indexed.length, 4);

    const updates = parseCopilotEventsToAcpUpdates(events);
    assert.ok(updates.some(u => u.sessionUpdate === 'agent_thought_chunk'));
    assert.ok(updates.some(u => u.sessionUpdate === 'tool_call' && u.toolCallId === 'call-1' && u.kind === 'read'));
    assert.ok(updates.some(u => u.sessionUpdate === 'tool_call_update' && u.toolCallId === 'call-2' && u.status === 'failed'));

    // Offline read-only transcript preview with turn-based pagination
    const latestPage = await readOfflineSessionTranscript({
      provider: 'copilot',
      sessionId,
      providerHomeId: 'default',
      providerHomePath: copilotHome,
      maxTurns: 1,
    });
    assert.equal(latestPage.provider, 'copilot');
    assert.equal(latestPage.providerName, 'GitHub Copilot');
    assert.equal(latestPage.workspace, '/repo/copilot-project');
    assert.equal(latestPage.hasMore, true);
    assert.ok(latestPage.nextCursor);
    assert.equal(latestPage.session?.includesLatest, true);
    assert.ok(JSON.stringify(latestPage.session?.entries).includes('Tests failed with exit code 1.'));

    const olderPage = await readOfflineSessionTranscript({
      provider: 'copilot',
      sessionId,
      providerHomeId: 'default',
      providerHomePath: copilotHome,
      cursor: latestPage.nextCursor,
      maxTurns: 1,
    });
    assert.equal(olderPage.hasMore, false);
    assert.equal(olderPage.nextCursor, null);
    assert.equal(olderPage.session?.includesLatest, false);
    assert.ok(JSON.stringify(olderPage.session?.entries).includes('Check package.json scripts'));

    await assert.rejects(
      readOfflineSessionTranscript({
        provider: 'copilot',
        sessionId,
        providerHomeId: 'default',
        providerHomePath: copilotHome,
        cursor: 'not-valid-cursor',
      }),
      error => error instanceof OfflineTranscriptError && error.status === 400 && error.code === 'invalid_cursor',
    );
    await assert.rejects(
      readOfflineSessionTranscript({
        provider: 'copilot',
        sessionId: '00000000-0000-4000-8000-000000000000',
        providerHomeId: 'default',
        providerHomePath: copilotHome,
      }),
      error => error instanceof OfflineTranscriptError && error.status === 404 && error.code === 'session_not_found',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copilot ACP runtime supports interactive capability, allow_all permissions, native steering, session/load, and per-Agent isolation', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-copilot-acp-'));
  const scriptPath = path.join(root, 'fake-copilot-acp.cjs');
  const homePath = path.join(root, '.copilot');
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(homePath, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  writeFakeCopilotAcpScript(scriptPath);

  const runtime = new AcpRuntime({
    requestTimeoutMs: 5000,
    resolveLaunch: () => ({
      command: process.execPath,
      args: [scriptPath],
      cwd: workspace,
      version: '1.0.129',
    }),
  });

  const optionValue = (options: unknown, id: string): unknown => (
    Array.isArray(options)
      ? (options.find(opt => opt && typeof opt === 'object' && (opt as Record<string, unknown>).id === id) as Record<string, unknown> | undefined)?.currentValue
      : undefined
  );

  try {
    const first = await runtime.prepareAgent({
      agentId: 'copilot-1',
      provider: 'copilot',
      providerHomePath: homePath,
      cwd: workspace,
      approvalMode: 'full',
      env: { ...process.env, FARMING_AGENT_ID: 'copilot-1' },
    });
    const firstSnapshot = runtime.getSession('copilot-1');
    assert.equal(firstSnapshot.supportsSteer, true, 'Copilot must advertise native _session/steering');
    assert.equal(
      optionValue(firstSnapshot.configOptions, 'allow_all'),
      'on',
      'approvalMode=full must activate allow_all=on',
    );
    assert.equal(
      firstSnapshot.currentModeId,
      'https://agentclientprotocol.com/protocol/session-modes#agent',
      'setting allow_all must keep agent mode intact',
    );

    const second = await runtime.prepareAgent({
      agentId: 'copilot-2',
      provider: 'copilot',
      providerHomePath: homePath,
      cwd: workspace,
      approvalMode: 'approve',
      env: { ...process.env, FARMING_AGENT_ID: 'copilot-2' },
    });
    assert.equal(
      optionValue(runtime.getSession('copilot-2').configOptions, 'allow_all'),
      'off',
      'second Agent keeps isolated approve mode',
    );

    await runtime.prompt('copilot-1', [{ type: 'text', text: 'Hello Copilot' }]);
    await runtime.prompt('copilot-2', [{ type: 'text', text: 'Peer check' }]);
    const reply1 = JSON.stringify(runtime.getSession('copilot-1').entries);
    const reply2 = JSON.stringify(runtime.getSession('copilot-2').entries);
    assert.ok(reply1.includes('env=copilot-1'), 'first Copilot Agent inherits its own process env');
    assert.ok(reply2.includes('env=copilot-2'), 'second Copilot Agent inherits its own process env');

    // Live native steering mid-turn
    const slowTurn = runtime.submitMessage('copilot-1', [{ type: 'text', text: 'HOLD_FOR_STEER initial' }], { delivery: 'prompt' });
    await new Promise(resolve => setTimeout(resolve, 60));
    await runtime.submitMessage('copilot-1', [{ type: 'text', text: 'Add Windows check' }], { delivery: 'steer' });
    await slowTurn;
    assert.ok(
      JSON.stringify(runtime.getSession('copilot-1').entries).includes('Steered: Add Windows check'),
      'steering message must be injected into the active Copilot turn',
    );

    // Switch mode independently of allow_all and verify session/load recovery
    await runtime.setSessionMode('copilot-1', 'https://agentclientprotocol.com/protocol/session-modes#plan');
    assert.equal(runtime.getSession('copilot-1').currentModeId, 'https://agentclientprotocol.com/protocol/session-modes#plan');
    assert.equal(optionValue(runtime.getSession('copilot-1').configOptions, 'allow_all'), 'on');

    await runtime.unregisterAgentAndWait('copilot-1');
    await runtime.prepareAgent({
      agentId: 'copilot-reloaded',
      provider: 'copilot',
      providerHomePath: homePath,
      cwd: workspace,
      sessionId: first.sessionId,
      historyMode: 'load',
      approvalMode: 'full',
      configOverrides: first.configOverrides,
      env: { ...process.env, FARMING_AGENT_ID: 'copilot-reloaded' },
    });
    const reloaded = runtime.getSession('copilot-reloaded');
    assert.equal(reloaded.sessionId, first.sessionId);
    assert.ok(JSON.stringify(reloaded.entries).includes('Loaded assistant turn'));
    assert.equal(optionValue(reloaded.configOptions, 'allow_all'), 'on');

    await runtime.unregisterAgentAndWait('copilot-2');
    await runtime.unregisterAgentAndWait('copilot-reloaded');
    assert.ok(second.sessionId);
  } finally {
    await runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('copilot ConfigManager dual-mode launch defaults and terminal activity observer', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-copilot-config-'));
  const previousConfigDir = process.env.FARMING_CONFIG_DIR;
  try {
    process.env.FARMING_CONFIG_DIR = path.join(root, '.farming');
    const manager = new ConfigManager();
    manager.init();
    assert.equal(manager.normalizeAgentLaunchDefaults('copilot', {}).runtimeMode, 'chat');
    assert.equal(manager.normalizeAgentLaunchDefaults('copilot', { runtimeMode: 'terminal' }).runtimeMode, 'terminal');
    assert.equal(manager.normalizeAgentLaunchDefaults('copilot', { runtimeMode: 'chat' }).runtimeMode, 'chat');

    assert.equal(nestedProviderTerminalCommand('GitHub Copilot — repo'), 'copilot');
    assert.equal(nestedProviderTerminalCommand('Copilot'), 'copilot');
    assert.deepEqual(
      inferProviderTerminalActivity('copilot', 'process', { title: '⠋ Copilot', previewText: 'Working' }),
      { activity: 'busy', priority: 'provider-first' },
    );
    assert.deepEqual(
      inferProviderTerminalActivity('copilot', 'process', { title: 'Copilot', previewText: 'Thinking... Esc to cancel' }),
      { activity: 'busy', priority: 'provider-first' },
    );
    assert.deepEqual(
      inferProviderTerminalActivity('copilot', 'process', { title: 'Copilot', previewText: '> Ready for prompt' }),
      { activity: 'idle', priority: 'provider-first' },
    );
  } finally {
    if (previousConfigDir === undefined) delete process.env.FARMING_CONFIG_DIR;
    else process.env.FARMING_CONFIG_DIR = previousConfigDir;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
