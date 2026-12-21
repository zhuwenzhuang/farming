import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';
import { AcpRuntime } from '../acp-runtime.cjs';
import { AgentManager } from '../agent-manager.cjs';
import { ConfigManager } from '../config-manager.cjs';
import { OfflineTranscriptError, readOfflineSessionTranscript } from '../session-offline-transcript.cjs';
import { createTestAgentManager } from './helpers/test-acp-runtime.ts';
import { extractMessagesFromTranscript } from '../agent-session-search-index.cjs';
import {
  extractDshTranscriptMessages,
  findDshSessionFileSync,
  listDshSessionFilesAsync,
  listDshSessionFilesSync,
  readDshSessionHeaderAsync,
  readDshSessionMetadataAsync,
  readDshSessionMetadataSync,
  readDshSessionReplayUpdates,
  resolveDshAcpLaunch,
  scanZstdFrames,
} from '../dsh-session-store.cjs';
import { exactCurationSessionExists } from '../session-curation-inventory.cjs';

function compressMultiFrameZstd(frames: string[]): Buffer {
  const zstdCompressSync = (zlib as unknown as {
    zstdCompressSync?: (input: Buffer) => Buffer;
  }).zstdCompressSync;
  assert.equal(typeof zstdCompressSync, 'function', 'Node runtime must expose zlib.zstdCompressSync');
  return Buffer.concat(frames.map(frame => zstdCompressSync!(Buffer.from(frame, 'utf8'))));
}

function writeFakeDshAcpAgentScript(scriptPath: string): void {
  fs.writeFileSync(scriptPath, `
const fs = require('fs');
const path = require('path');
const readline = require('readline');

let sessionCounter = 0;
let activeSessionId = '';
let currentModel = '["deepseek-official","deepseek-v4-flash"]';
let currentEffort = 'low';

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\\n');
}

function configOptions() {
  return [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: currentModel,
      options: [
        {
          group: 'deepseek-official',
          name: 'DeepSeek Official',
          options: [
            { value: '["deepseek-official","deepseek-v4-flash"]', name: 'DeepSeek V4 Flash' },
            { value: '["deepseek-official","deepseek-reasoner"]', name: 'DeepSeek Reasoner' },
          ],
        },
      ],
    },
    {
      id: 'reasoning_effort',
      name: 'Reasoning Effort',
      category: 'thought_level',
      type: 'select',
      currentValue: currentEffort,
      options: [
        { value: 'off', name: 'Off' },
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' },
        { value: 'max', name: 'Max' },
      ],
    },
  ];
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try { req = JSON.parse(trimmed); } catch { return; }
  const { id, method, params = {} } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'deepseek-harness-acp', version: '0.0.1' },
        agentCapabilities: {
          loadSession: false,
          mcpCapabilities: { http: true },
          promptCapabilities: { image: false, audio: false, embeddedContext: false },
          sessionCapabilities: { close: {}, list: {}, resume: {} },
        },
      },
    });
    return;
  }

  if (method === 'session/new') {
    if (Array.isArray(params.additionalDirectories) && params.additionalDirectories.length > 0) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'additionalDirectories is not supported' } });
      return;
    }
    sessionCounter += 1;
    activeSessionId = 'dsh-acp-session-' + sessionCounter;
    send({
      jsonrpc: '2.0',
      id,
      result: {
        sessionId: activeSessionId,
        configOptions: configOptions(),
      },
    });
    return;
  }

  if (method === 'session/resume') {
    activeSessionId = String(params.sessionId || '');
    send({
      jsonrpc: '2.0',
      id,
      result: {
        configOptions: configOptions(),
      },
    });
    return;
  }

  if (method === 'session/set_config_option') {
    if (params.configId === 'model') currentModel = String(params.value || currentModel);
    if (params.configId === 'reasoning_effort') currentEffort = String(params.value || currentEffort);
    send({ jsonrpc: '2.0', id, result: { configOptions: configOptions() } });
    return;
  }

  if (method === 'session/prompt') {
    const sid = String(params.sessionId || activeSessionId);
    const text = Array.isArray(params.prompt)
      ? params.prompt.filter(p => p && p.type === 'text').map(p => p.text).join('\\n')
      : '';
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking about: ' + text } },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'call-1',
          title: 'bash',
          kind: 'execute',
          status: 'in_progress',
          rawInput: { command: 'echo ok' },
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'call-1',
          status: 'completed',
          rawOutput: 'ok\\n',
        },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reply(' + currentEffort + '): ' + text } },
      },
    });
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: sid,
        update: { sessionUpdate: 'usage_update', size: 128000, used: 1234 },
      },
    });
    send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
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

test('dsh-session-store reads multi-frame zstd logs, skips torn tails, selects latest generation, and projects replay updates', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-dsh-store-'));
  try {
    const dshHome = path.join(root, '.dsh');
    const sessionId = 'dsh-multi-frame-1';
    const sessionDir = path.join(dshHome, 'sessions', '--workspace-demo--', sessionId);
    fs.mkdirSync(sessionDir, { recursive: true });

    // Older generation file must lose to v4.
    fs.writeFileSync(path.join(sessionDir, 'session.v2.jsonl'), JSON.stringify({
      type: 'session', version: 2, id: sessionId, cwd: '/workspace/old', createdAt: 1700000000000,
    }) + '\n');

    const frame0 = JSON.stringify({
      type: 'session', version: 4, id: sessionId, cwd: '/workspace/demo', createdAt: 1782642500000,
    }) + '\n';
    const frame1 = [
      JSON.stringify({ type: 'user/message', id: 'sys-1', time: 1782642500500, data: { source: { kind: 'system' }, content: [{ type: 'text', text: '<system-reminder>ignore</system-reminder>' }] } }),
      JSON.stringify({ type: 'user/message', id: 'u-1', time: 1782642501000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Check the database query plan' }] } }),
      JSON.stringify({ type: 'tool/call', id: 'tc-1', time: 1782642502000, data: { callId: 'call-42', name: 'bash', arguments: '{"command":"ls"}' } }),
    ].join('\n') + '\n';
    const frame2 = [
      JSON.stringify({ type: 'tool/result', id: 'tr-1', time: 1782642503000, data: { message: { toolCallId: 'call-42', isError: false, content: [{ type: 'text', text: 'README.md' }] } } }),
      JSON.stringify({ type: 'assistant/message', id: 'a-1', time: 1782642504000, data: { message: { id: 'msg-a1', content: [{ type: 'reasoning', text: 'Inspecting files' }, { type: 'text', text: 'Found README.md in the workspace.' }] } } }),
      JSON.stringify({ type: 'session/title', id: 'title-1', time: 1782642505000, data: { title: 'Database Query Plan' } }),
    ].join('\n') + '\n';

    const multiFrame = compressMultiFrameZstd([frame0, frame1, frame2]);
    // Append a torn trailing partial frame to verify crash tolerance.
    const withTornTail = Buffer.concat([multiFrame, Buffer.from([0x28, 0xB5, 0x2F, 0xFD, 0x00])]);
    const v4Path = path.join(sessionDir, 'session.v4.jsonl.zstd');
    fs.writeFileSync(v4Path, withTornTail);

    const frames = scanZstdFrames(withTornTail);
    assert.equal(frames.length, 3, 'scanner should recover all 3 complete Zstd frames and ignore torn tail');

    const syncFiles = listDshSessionFilesSync(dshHome);
    const asyncFiles = await listDshSessionFilesAsync(dshHome);
    assert.equal(syncFiles.length, 1);
    assert.equal(asyncFiles.length, 1);
    assert.equal(syncFiles[0].filePath, v4Path);
    assert.equal(syncFiles[0].generation, 4);
    assert.equal(syncFiles[0].compressed, true);
    assert.equal(findDshSessionFileSync(dshHome, sessionId)?.filePath, v4Path);
    assert.equal(await exactCurationSessionExists('dsh', sessionId, dshHome), true);
    assert.equal(await exactCurationSessionExists('dsh', 'missing-session', dshHome), false);

    const header = await readDshSessionHeaderAsync(v4Path);
    assert.deepEqual(header, { id: sessionId, cwd: '/workspace/demo', origin: '' });

    const metaSync = readDshSessionMetadataSync(syncFiles[0]);
    const metaAsync = await readDshSessionMetadataAsync(syncFiles[0]);
    assert.deepEqual(metaSync, metaAsync);
    assert.equal(metaSync?.id, sessionId);
    assert.equal(metaSync?.cwd, '/workspace/demo');
    assert.equal(metaSync?.title, 'Database Query Plan');
    assert.equal(metaSync?.firstPrompt, 'Check the database query plan');

    const extracted = await extractDshTranscriptMessages(v4Path);
    assert.deepEqual(extracted, [
      { role: 'user', text: 'Check the database query plan' },
      { role: 'assistant', text: 'Found README.md in the workspace.' },
    ]);
    const searchExtracted = await extractMessagesFromTranscript('dsh', v4Path, withTornTail.length);
    assert.deepEqual(searchExtracted, [
      { ordinal: 0, role: 'user', text: 'Check the database query plan' },
      { ordinal: 1, role: 'assistant', text: 'Found README.md in the workspace.' },
    ]);

    const replayUpdates = readDshSessionReplayUpdates(dshHome, sessionId);
    assert.deepEqual(
      replayUpdates.map(item => item.sessionUpdate),
      ['user_message_chunk', 'tool_call', 'tool_call_update', 'agent_thought_chunk', 'agent_message_chunk', 'session_info_update'],
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveDshAcpLaunch writes safe system-prompt patches and respects template/user guards', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-dsh-launch-'));
  try {
    const configDir = path.join(root, 'config');
    const dshHome = path.join(root, 'dsh-home');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(dshHome, { recursive: true });

    const plain = resolveDshAcpLaunch({ executable: '/usr/local/bin/dsh', cwd: root, configDir, providerHomePath: dshHome });
    assert.deepEqual(plain.args, ['--profile', 'acp']);
    assert.equal(plain.command, '/usr/local/bin/dsh');

    const withPrompt = resolveDshAcpLaunch({
      executable: '/usr/local/bin/dsh',
      cwd: root,
      configDir,
      providerHomePath: dshHome,
      farmingSystemPrompt: 'Always run tests before finishing.',
    });
    assert.equal(withPrompt.args[0], '--profile');
    assert.equal(withPrompt.args[1], 'acp');
    assert.equal(withPrompt.args[2], '--patch');
    const patchPath = withPrompt.args[3];
    assert.ok(patchPath && fs.existsSync(patchPath));
    const patchContents = fs.readFileSync(patchPath, 'utf8');
    assert.match(patchContents, /id: system-prompt/);
    assert.match(patchContents, /Always run tests before finishing\./);

    const withMustache = resolveDshAcpLaunch({
      executable: '/usr/local/bin/dsh',
      cwd: root,
      configDir,
      providerHomePath: dshHome,
      farmingSystemPrompt: 'Avoid {{unknown_var}} interpolation errors.',
    });
    assert.deepEqual(withMustache.args, ['--profile', 'acp']);

    fs.writeFileSync(path.join(dshHome, 'cordis.patch.yml'), '- id: system-prompt\n  config:\n    personaSuffix: custom\n');
    const withUserOverride = resolveDshAcpLaunch({
      executable: '/usr/local/bin/dsh',
      cwd: root,
      configDir,
      providerHomePath: dshHome,
      farmingSystemPrompt: 'Should not override user patch.',
    });
    assert.deepEqual(withUserOverride.args, ['--profile', 'acp']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AcpRuntime supports dsh session/new, config changes, session/resume with checkpoint and external replay', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-dsh-acp-'));
  const runtimes: AcpRuntime[] = [];
  try {
    const configDir = path.join(root, 'config');
    const dshHome = path.join(root, 'dsh-home');
    const workspace = path.join(root, 'workspace');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(dshHome, { recursive: true });
    fs.mkdirSync(workspace, { recursive: true });
    const fakeAgentScript = path.join(root, 'fake-dsh-acp.cjs');
    writeFakeDshAcpAgentScript(fakeAgentScript);

    const makeRuntime = () => {
      const rt = new AcpRuntime({
        configDir,
        checkpointOptions: { writeDelayMs: 0 },
        resolveLaunch: () => ({ command: process.execPath, args: [fakeAgentScript], version: '0.3.0-rc.4' }),
      });
      runtimes.push(rt);
      return rt;
    };

    const rt1 = makeRuntime();
    const opened = await rt1.prepareAgent({
      agentId: 'dsh-1',
      provider: 'dsh',
      cwd: workspace,
      providerHomePath: dshHome,
      env: process.env,
      approvalMode: 'approve',
    });
    assert.equal(opened.sessionId, 'dsh-acp-session-1');
    assert.equal(opened.historyMode, 'new');
    const snap1 = rt1.getSession('dsh-1');
    const configOptions = Array.isArray(snap1.configOptions)
      ? snap1.configOptions as Array<{ id?: string }>
      : [];
    assert.ok(configOptions.some(option => option.id === 'model'));
    assert.ok(configOptions.some(option => option.id === 'reasoning_effort'));

    await rt1.setSessionConfigOption('dsh-1', 'reasoning_effort', 'high');
    await rt1.prompt('dsh-1', [{ type: 'text', text: 'Hello DeepSeek' }]);
    const afterPrompt = rt1.getSession('dsh-1');
    assert.ok(afterPrompt.entries.some(entry => entry.type === 'thought'));
    assert.ok(afterPrompt.entries.some(entry => entry.type === 'tool' && entry.status === 'completed'));
    assert.ok(afterPrompt.entries.some(entry => JSON.stringify(entry).includes('Reply(high): Hello DeepSeek')));
    const usage = afterPrompt.usage && typeof afterPrompt.usage === 'object'
      ? afterPrompt.usage as { used?: number; size?: number }
      : null;
    assert.equal(usage?.used, 1234);
    assert.equal(usage?.size, 128000);

    // Retain writes full bindingCheckpoint (non-metadataOnly); re-opening restores it.
    const released = await rt1.retainAgent('dsh-1');
    assert.equal(released.retained, true);
    await rt1.dispose();

    const rt2 = makeRuntime();
    const recoveredFromFull = await rt2.prepareAgent({
      agentId: 'dsh-2',
      provider: 'dsh',
      cwd: workspace,
      providerHomePath: dshHome,
      env: process.env,
      sessionId: 'dsh-acp-session-1',
      historyMode: 'checkpoint',
      approvalMode: 'approve',
    });
    assert.equal(recoveredFromFull.historyMode, 'checkpoint');
    assert.ok(
      rt2.getSession('dsh-2').entries.some(entry => JSON.stringify(entry).includes('Reply(high): Hello DeepSeek')),
      'full checkpoint must survive session/resume on resume-only providers',
    );
    await rt2.dispose();

    // External DSH session created outside Farming (no local checkpoint): replay from session.v4.jsonl.zstd.
    const externalId = 'dsh-external-99';
    const extDir = path.join(dshHome, 'sessions', '--workspace--', externalId);
    fs.mkdirSync(extDir, { recursive: true });
    fs.writeFileSync(
      path.join(extDir, 'session.v4.jsonl.zstd'),
      compressMultiFrameZstd([
        JSON.stringify({ type: 'session', version: 4, id: externalId, cwd: workspace, createdAt: 1782642500000 }) + '\n',
        JSON.stringify({ type: 'user/message', id: 'eu1', time: 1782642501000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'External question' }] } }) + '\n',
        JSON.stringify({ type: 'assistant/message', id: 'ea1', time: 1782642502000, data: { message: { id: 'em1', content: [{ type: 'text', text: 'External answer' }] } } }) + '\n',
      ]),
    );

    const rt3 = makeRuntime();
    const externalResumed = await rt3.prepareAgent({
      agentId: 'dsh-ext',
      provider: 'dsh',
      cwd: workspace,
      providerHomePath: dshHome,
      env: process.env,
      sessionId: externalId,
      historyMode: 'load',
      approvalMode: 'approve',
    });
    assert.equal(externalResumed.historyMode, 'resume');
    const extEntries = rt3.getSession('dsh-ext').entries;
    assert.ok(extEntries.some(entry => JSON.stringify(entry).includes('External question')));
    assert.ok(extEntries.some(entry => JSON.stringify(entry).includes('External answer')));

    await rt3.unregisterAgentAndWait('dsh-ext');

    // Bare resume skips disk replay.
    const bareResumed = await rt3.prepareAgent({
      agentId: 'dsh-bare',
      provider: 'dsh',
      cwd: workspace,
      providerHomePath: dshHome,
      env: process.env,
      sessionId: externalId,
      historyMode: 'resume',
      approvalMode: 'approve',
    });
    assert.equal(bareResumed.historyMode, 'resume');
    assert.equal(rt3.getSession('dsh-bare').entries.length, 0);
    await rt3.dispose();
  } finally {
    await Promise.allSettled(runtimes.map(rt => rt.dispose()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AgentManager enforces ACP-only runtime for DeepSeek Harness', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-dsh-manager-'));
  const config = new ConfigManager({ configDir: path.join(root, 'cfg') });
  config.init();
  config.getWorkspace = () => root;
  const manager = createTestAgentManager(AgentManager, config, {
    agentShellEnvProvider: () => ({ PATH: process.env.PATH || '' }),
  });
  try {
    const resolved = manager.resolveAgentStartDefaults('dsh', {});
    assert.equal(resolved.agentRuntimeMode, 'chat');

    let startError = '';
    const agentId = await manager.startAgent(
      'dsh',
      root,
      (_id, error) => { startError = String(error || ''); },
      { agentRuntimeMode: 'terminal' },
    );
    assert.equal(agentId, null);
    assert.match(startError, /DeepSeek Harness does not support Terminal runtime/i);
  } finally {
    await manager.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readOfflineSessionTranscript supports DeepSeek Harness multi-turn pagination and 404 errors', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-dsh-offline-'));
  try {
    const dshHome = path.join(root, '.dsh');
    const sid = 'dsh-offline-preview-1';
    const sessionDir = path.join(dshHome, 'sessions', '--proj--', sid);
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, 'session.v4.jsonl.zstd'),
      compressMultiFrameZstd([
        JSON.stringify({ type: 'session', version: 4, id: sid, cwd: '/repo/dsh-preview', createdAt: 1782642500000 }) + '\n',
        JSON.stringify({ type: 'session/title', id: 't1', time: 1782642500500, data: { title: 'DeepSeek Preview Session' } }) + '\n',
        JSON.stringify({ type: 'user/message', id: 'u1', time: 1782642501000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Turn one question' }] } }) + '\n',
        JSON.stringify({ type: 'assistant/message', id: 'a1', time: 1782642502000, data: { message: { id: 'm1', content: [{ type: 'reasoning', text: 'Thinking one' }, { type: 'text', text: 'Turn one answer' }] } } }) + '\n',
        JSON.stringify({ type: 'user/message', id: 'u2', time: 1782642503000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Turn two question' }] } }) + '\n',
        JSON.stringify({ type: 'assistant/message', id: 'a2', time: 1782642504000, data: { message: { id: 'm2', content: [{ type: 'text', text: 'Turn two answer' }] } } }) + '\n',
      ]),
    );

    const page1 = await readOfflineSessionTranscript({
      provider: 'dsh',
      sessionId: sid,
      providerHomeId: 'default',
      providerHomePath: dshHome,
      maxTurns: 1,
    });
    assert.equal(page1.provider, 'dsh');
    assert.equal(page1.providerName, 'DeepSeek Harness');
    assert.equal(page1.title, 'DeepSeek Preview Session');
    assert.equal(page1.workspace, '/repo/dsh-preview');
    assert.equal(page1.format, 'acp');
    assert.equal(page1.hasMore, true);
    assert.ok(page1.nextCursor);
    assert.ok(JSON.stringify(page1.session?.entries || []).includes('Turn two answer'));
    assert.ok(!JSON.stringify(page1.session?.entries || []).includes('Turn one answer'));

    const page2 = await readOfflineSessionTranscript({
      provider: 'dsh',
      sessionId: sid,
      providerHomeId: 'default',
      providerHomePath: dshHome,
      maxTurns: 1,
      cursor: page1.nextCursor,
    });
    assert.equal(page2.hasMore, false);
    assert.equal(page2.nextCursor, null);
    assert.ok(JSON.stringify(page2.session?.entries || []).includes('Turn one answer'));

    await assert.rejects(
      () => readOfflineSessionTranscript({
        provider: 'dsh',
        sessionId: 'missing-session-id',
        providerHomeId: 'default',
        providerHomePath: dshHome,
      }),
      (err: unknown) => err instanceof OfflineTranscriptError && err.status === 404 && err.code === 'session_not_found',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
