import assert from 'node:assert';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface RpcMessage {
  error?: { code?: number; message?: string; data?: unknown };
  id?: number;
  method?: string;
  params?: { update?: Record<string, unknown> };
  result?: {
    sessionId?: string;
    sessions?: unknown[];
    outcome?: string;
    reason?: string;
    _meta?: { steering?: { supported?: boolean } };
  };
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise<void>(resolve => child.once('exit', () => resolve())),
    new Promise<void>(resolve => setTimeout(resolve, 2_000)),
  ]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

async function run(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-pi-acp-vendor-'));
  const agentHome = path.join(root, 'agent-home');
  const adapterState = path.join(root, 'adapter-state');
  const globalHome = path.join(root, 'global-home');
  const fakePi = path.join(root, 'fake-pi.cjs');
  const launchLog = path.join(root, 'pi-launch.json');
  const vendorEntry = path.resolve(__dirname, '..', '..', 'dist', 'acp', 'pi-acp-0.0.35.mjs');
  let child: ChildProcess | null = null;
  try {
    fs.mkdirSync(agentHome, { recursive: true });
    fs.mkdirSync(globalHome, { recursive: true });
    const defaultSessionDirectory = path.join(agentHome, 'sessions', '--default--');
    fs.mkdirSync(defaultSessionDirectory, { recursive: true });
    fs.writeFileSync(
      path.join(defaultSessionDirectory, 'default-session.jsonl'),
      `${JSON.stringify({
        type: 'session',
        version: 3,
        id: 'must-not-leak-from-default',
        timestamp: '2026-08-13T00:00:00.000Z',
        cwd: root,
      })}\n`,
    );
    fs.writeFileSync(
      path.join(agentHome, 'settings.json'),
      `${JSON.stringify({ sessionDir: 'relative-sessions' })}\n`,
    );
    fs.writeFileSync(fakePi, `#!${process.execPath}
const fs = require('fs');
const path = require('path');
const readline = require('readline');
if (process.argv.includes('--mode')) {
  fs.writeFileSync(process.env.FARMING_FAKE_PI_LOG, JSON.stringify({
    argv: process.argv.slice(2),
    agentHome: process.env.PI_CODING_AGENT_DIR,
  }));
}
const sessionFile = path.join(process.env.PI_CODING_AGENT_DIR, 'sessions', '--fake--', 'fake.jsonl');
// Each NDJSON record owns stdout until its final byte, even when split across ticks.
let output = Promise.resolve();
const write = value => {
  output = output.then(() => new Promise(resolve => process.stdout.write(value, resolve)));
};
const writeSplit = (value, splitAt) => {
  output = output.then(() => new Promise(resolve => {
    process.stdout.write(value.subarray(0, splitAt));
    setImmediate(() => process.stdout.write(value.subarray(splitAt), resolve));
  }));
};
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  let data = {};
  if (request.type === 'get_state') data = {
    sessionId: 'pi-farming-smoke',
    sessionFile,
    thinkingLevel: 'medium',
    model: { provider: 'fake', id: 'model' },
  };
  else if (request.type === 'get_available_models') data = {
    models: [{ provider: 'fake', id: 'model', name: 'Smoke Model' }],
  };
  else if (request.type === 'get_available_thinking_levels') data = {
    levels: ['off', 'low', 'medium', 'high'],
  };
  else if (request.type === 'get_commands') data = { commands: [] };
  else if (request.type === 'get_session_stats') data = {
    cost: 0.25,
    contextUsage: { tokens: 2048, contextWindow: 131072, percent: 1.5625 },
  };
  write(JSON.stringify({
    type: 'response', id: request.id, command: request.type, success: true, data,
  }) + '\\n');
  if (request.type === 'prompt' && request.message === 'steer-turn') {
    write(JSON.stringify({ type: 'agent_start' }) + '\\n');
    write(JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'initial-chunk ' },
    }) + '\\n');
  } else if (request.type === 'steer') {
    write(JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'steered:' + request.message },
    }) + '\\n');
    write(JSON.stringify({
      type: 'message_end',
      message: { role: 'assistant', stopReason: 'stop' },
    }) + '\\n');
    write(JSON.stringify({ type: 'agent_end', willRetry: false }) + '\\n');
    write(JSON.stringify({ type: 'agent_settled' }) + '\\n');
  } else if (request.type === 'prompt' && request.message === 'retry-recover') {
    write(JSON.stringify({ type: 'agent_start' }) + '\\n');
    write(JSON.stringify({
      type: 'message_end',
      message: { role: 'assistant', stopReason: 'error', errorMessage: 'transient stream disconnect' },
    }) + '\\n');
    write(JSON.stringify({ type: 'agent_end', willRetry: true }) + '\\n');
    write(JSON.stringify({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 1000 }) + '\\n');
    write(JSON.stringify({ type: 'agent_start' }) + '\\n');
    write(JSON.stringify({ type: 'auto_retry_end', success: true, attempt: 1 }) + '\\n');
    write(JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: 'recovered-after-retry' },
    }) + '\\n');
    write(JSON.stringify({
      type: 'message_end',
      message: { role: 'assistant', stopReason: 'stop' },
    }) + '\\n');
    write(JSON.stringify({ type: 'agent_end', willRetry: false }) + '\\n');
    write(JSON.stringify({ type: 'agent_settled' }) + '\\n');
  } else if (request.type === 'prompt' && request.message === 'retry-fail') {
    write(JSON.stringify({ type: 'agent_start' }) + '\\n');
    write(JSON.stringify({
      type: 'message_end',
      message: { role: 'assistant', stopReason: 'error', errorMessage: 'Stream terminated' },
    }) + '\\n');
    write(JSON.stringify({ type: 'agent_end', willRetry: false }) + '\\n');
    write(JSON.stringify({
      type: 'auto_retry_end',
      success: false,
      attempt: 3,
      finalError: 'Stream terminated after 3 attempts',
    }) + '\\n');
    write(JSON.stringify({ type: 'agent_settled' }) + '\\n');
  } else if (request.type === 'prompt') {
    write(JSON.stringify({ type: 'agent_start' }) + '\\n');
    const update = Buffer.from(JSON.stringify({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: '分割中文\\u2028仍是同一条\\u2029结束' },
    }) + '\\n');
    const splitAt = update.indexOf(Buffer.from('中')) + 1;
    writeSplit(update, splitAt);
    write(JSON.stringify({ type: 'agent_settled' }) + '\\n');
    if (request.message === 'usage smoke') setTimeout(() => {
      write(JSON.stringify({ type: 'agent_start' }) + '\\n');
      write(JSON.stringify({ type: 'agent_settled' }) + '\\n');
    }, 100);
  }
});
`);
    fs.chmodSync(fakePi, 0o755);

    child = spawn(process.execPath, [
      vendorEntry,
      '--farming-pi-command', fakePi,
      '--farming-pi-acp-state-dir', adapterState,
      '--farming-append-system-prompt', 'Farming bootstrap smoke',
    ], {
      cwd: root,
      env: {
        ...process.env,
        HOME: globalHome,
        FARMING_FAKE_PI_LOG: launchLog,
        PI_CODING_AGENT_DIR: agentHome,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const pending = new Map<number, (message: RpcMessage) => void>();
    const updates: Array<Record<string, unknown>> = [];
    child.stderr!.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-16_000); });
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', chunk => {
      stdout += chunk;
      for (;;) {
        const newline = stdout.indexOf('\n');
        if (newline < 0) break;
        const line = stdout.slice(0, newline).trim();
        stdout = stdout.slice(newline + 1);
        if (!line) continue;
        const message = JSON.parse(line) as RpcMessage;
        if (typeof message.id === 'number') pending.get(message.id)?.(message);
        else if (message.method === 'session/update' && message.params?.update) {
          updates.push(message.params.update);
        }
      }
    });
    const request = (id: number, method: string, params: Record<string, unknown>) => (
      new Promise<RpcMessage>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method} timed out: ${stderr}`)), 10_000);
        pending.set(id, message => {
          clearTimeout(timer);
          pending.delete(id);
          resolve(message);
        });
        child!.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      })
    );

    const initialized = await request(1, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'farming-test', version: '1' },
    });
    assert.strictEqual(initialized.error, undefined);
    assert.strictEqual(
      initialized.result?._meta?.steering?.supported,
      true,
      'Pi ACP adapter must advertise _session/steering support in initialize',
    );
    const listed = await request(2, 'session/list', {});
    assert.strictEqual(listed.error, undefined);
    assert.deepStrictEqual(
      listed.result?.sessions,
      [],
      'a relative Pi sessionDir must not silently fall back to the default Agent Home directory',
    );
    const opened = await request(3, 'session/new', { cwd: root, mcpServers: [] });
    assert.strictEqual(opened.error, undefined);
    assert.strictEqual(opened.result?.sessionId, 'pi-farming-smoke');

    const idleSteer = await request(30, '_session/steering', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'idle steer' }],
      _meta: { steering: { idleBehavior: 'promptRequired' } },
    });
    assert.strictEqual(idleSteer.error, undefined);
    assert.deepStrictEqual(idleSteer.result, {
      outcome: 'promptRequired',
      reason: 'noRunningTurn',
    });

    const steerTurnPromise = request(31, 'session/prompt', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'steer-turn' }],
    });
    for (let i = 0; i < 100; i += 1) {
      if (updates.some(u => (u.content as Record<string, unknown>)?.text === 'initial-chunk ')) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const activeSteer = await request(32, '_session/steering', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'steer-follow-up' }],
      _meta: { steering: { idleBehavior: 'promptRequired' } },
    });
    assert.strictEqual(activeSteer.error, undefined);
    assert.deepStrictEqual(activeSteer.result, { outcome: 'injected' });
    const steerTurnDone = await steerTurnPromise;
    assert.strictEqual(steerTurnDone.error, undefined);
    assert(
      updates.some(u => (u.content as Record<string, unknown>)?.text === 'steered:steer-follow-up'),
      'Pi ACP _session/steering must forward live steer to pi RPC within the active turn',
    );

    const retryRecovered = await request(33, 'session/prompt', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'retry-recover' }],
    });
    assert.strictEqual(retryRecovered.error, undefined);
    assert(
      updates.some(u => (u.content as Record<string, unknown>)?.text === 'recovered-after-retry'),
      'recovered mid-turn retry must complete the turn without error',
    );

    const updatesBeforeFailedRetry = updates.length;
    const retryFailed = await request(34, 'session/prompt', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'retry-fail' }],
    });
    assert(
      String(retryFailed.error?.message || '').includes('Stream terminated after 3 attempts'),
      `expected unrecovered retry failure to reject session/prompt, got ${JSON.stringify(retryFailed)}`,
    );
    assert(
      !updates.slice(updatesBeforeFailedRetry).some(
        u => (u.content as Record<string, unknown>)?.text === 'Retry finished, resuming.',
      ),
      'failed auto_retry_end must not emit "Retry finished, resuming."',
    );

    const prompted = await request(4, 'session/prompt', {
      sessionId: 'pi-farming-smoke',
      prompt: [{ type: 'text', text: 'usage smoke' }],
    });
    assert.strictEqual(prompted.error, undefined);
    const wakeEvents = () => updates.map(update => (update._meta as { farmingTurn?: { status: string; turnId: string } })?.farmingTurn)
      .filter(event => event !== undefined);
    const wakeDeadline = Date.now() + 5000;
    while (!wakeEvents().some(event => event.status === 'completed')) {
      assert(Date.now() < wakeDeadline, 'Pi autonomous execution must close the native turn');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(wakeEvents().map(event => event.status), ['started', 'completed']);
    assert.equal(wakeEvents()[0].turnId, wakeEvents()[1].turnId);
    const expectedPiText = '分割中文\u2028仍是同一条\u2029结束';
    assert.deepStrictEqual(
      updates.find(update => (
        update.sessionUpdate === 'agent_message_chunk'
        && (update.content as Record<string, unknown>)?.text === expectedPiText
      )),
      {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: expectedPiText },
      },
      'Pi Chat must preserve split UTF-8 and only treat LF as an RPC record boundary',
    );
    assert(!JSON.stringify(updates).includes('\uFFFD'));
    assert.deepStrictEqual(
      updates.find(update => update.sessionUpdate === 'usage_update'),
      {
        sessionUpdate: 'usage_update',
        used: 2048,
        size: 131072,
        cost: { amount: 0.25, currency: 'USD' },
      },
      'Pi Chat must publish its live context window and session cost after each settled turn',
    );

    const launch = JSON.parse(fs.readFileSync(launchLog, 'utf8')) as {
      argv: string[];
      agentHome: string;
    };
    assert.deepStrictEqual(launch.argv.slice(0, 3), ['--mode', 'rpc', '--no-themes']);
    const promptIndex = launch.argv.indexOf('--append-system-prompt');
    assert(promptIndex >= 0, 'the Farming bootstrap must be passed to the Pi child');
    assert.strictEqual(launch.argv[promptIndex + 1], 'Farming bootstrap smoke');
    assert.strictEqual(launch.agentHome, agentHome);
    const sessionMap = JSON.parse(fs.readFileSync(path.join(adapterState, 'session-map.json'), 'utf8'));
    assert(sessionMap.sessions['pi-farming-smoke'], 'the Pi ACP map must live in its scoped state directory');
    assert.strictEqual(
      fs.existsSync(path.join(globalHome, '.pi', 'pi-acp', 'session-map.json')),
      false,
      'the vendored adapter must not write its upstream global state path',
    );
    console.log('Pi ACP vendor session, usage, bootstrap, and Agent Home isolation tests passed');
  } finally {
    if (child) await stopChild(child);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
