import type { AcpRuntimeHostClient as HostClient } from '../acp-runtime-host-client.cts';
import type { AcpTranscriptSession } from '../agent-manager-provider-types.js';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { AcpRuntimeHostClient } = require('../acp-runtime-host-client.cts');
const { promptContentHash } = require('../acp-runtime-host-service.cts');

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise((_, reject) => setTimeout(() => reject(new Error('runtime host did not exit')), timeoutMs)),
  ]);
}

async function waitFor<T>(read: () => T | null | Promise<T | null>, label: string): Promise<T> {
  const deadline = Date.now() + 5_000;
  do {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 20));
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

async function main() {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-acp-runtime-host-restart-'));
  const socketPath = path.join(configDir, 'host.sock');
  const workspace = path.join(configDir, 'workspace');
  const holdReply = path.join(workspace, '.hold-background-reply');
  let hostChild;
  let first;
  let second;
  try {
    // This case tests controller reconnection to a live Host. Cold tsx startup
    // is a fixture prerequisite, not part of the client's connection budget.
    let hostOutput = '';
    const spawnHost = () => {
      if (hostChild) return;
      hostChild = spawn(process.execPath, [
        '--import',
        require.resolve('tsx'),
        '--eval',
        `require(${JSON.stringify(path.join(__dirname, '..', 'acp-runtime-host-process.cts'))})`
          + '.startAcpRuntimeHostProcess().then(() => process.send({ ready: true }))'
          + '.catch(error => { console.error(error); process.exit(1); });',
      ], {
        detached: process.platform !== 'win32',
        env: {
          ...process.env,
          FARMING_CONFIG_DIR: configDir,
          FARMING_ACP_RUNTIME_HOST_SOCKET: socketPath,
          FARMING_E2E_FAKE_ACP_AGENT: '1',
        },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      });
      hostChild.stderr.on('data', chunk => { hostOutput = (hostOutput + chunk).slice(-65536); });
    };

    spawnHost();
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        hostChild.off('message', onMessage);
        hostChild.off('exit', onExit);
        hostChild.off('error', onError);
        if (error) reject(error);
        else resolve();
      };
      const onMessage = message => { if (message?.ready === true) finish(); };
      const onExit = (code, signal) => finish(new Error(`Host fixture exited before ready (${code}, ${signal}): ${hostOutput}`));
      const onError = error => finish(error);
      const timer = setTimeout(() => finish(new Error(`Host fixture did not become ready: ${hostOutput}`)), 15000);
      hostChild.on('message', onMessage);
      hostChild.once('exit', onExit);
      hostChild.once('error', onError);
    });

    first = new AcpRuntimeHostClient({
      configDir,
      socketPath,
      spawnHost,
      connectRetries: 200,
      connectRetryMs: 20,
    });
    await first.ensureConnected();
    fs.mkdirSync(workspace);
    fs.writeFileSync(holdReply, '');
    const prepared = await first.request('prepareAgent', {
      options: {
        agentId: 'agent-restart',
        provider: 'codex',
        cwd: workspace,
        capabilityRuntimeEpoch: 'binding-restart',
        approvalMode: 'full',
      },
    });
    const sessionId = prepared.sessionId;
    assert(sessionId);

    const prompt = [{ type: 'text', text: 'Verify background command lifecycle' }];
    const request = {
      agentId: 'agent-restart',
      bindingEpoch: 'binding-restart',
      clientPromptId: 'prompt-restart',
      contentHash: promptContentHash(prompt),
      prompt,
    };
    const readTranscript = (client: HostClient) => client.request<AcpTranscriptSession>('getTranscriptSessionForRead', {
      agentId: request.agentId,
      options: { maxTurns: 3 },
    });
    const commandStatuses = (transcript: AcpTranscriptSession) => Object.fromEntries(transcript.entries
      .filter(entry => entry.type === 'tool')
      .map(entry => [String(entry.id), entry.status]));
    const original = first.request('submitPrompt', request, { timeoutMs: 0 });
    const originalDisconnect = assert.rejects(original, /disconnected|closed/);
    void originalDisconnect.catch(() => {});

    const started = await waitFor(async () => {
      const snapshot = await readTranscript(first);
      return commandStatuses(snapshot)['dev-server'] === 'in_progress' ? snapshot : null;
    }, 'running background commands and detached daemon');
    assert.deepStrictEqual(commandStatuses(started), {
      build: 'in_progress', tests: 'in_progress', 'dev-server': 'in_progress',
    });
    first.disconnect();
    await originalDisconnect;
    fs.writeFileSync(path.join(workspace, '.finish-background-checks'), '');

    second = new AcpRuntimeHostClient({
      configDir,
      socketPath,
      spawnHost,
      connectRetries: 20,
      connectRetryMs: 20,
    });
    await second.ensureConnected();
    assert.strictEqual(second.hostEpoch, first.hostEpoch, 'Server restart must attach the same runtime Host');
    assert.strictEqual(second.bindings.get('agent-restart')?.state, 'working');
    assert.strictEqual(
      second.promptOperations.get('agent-restart\0prompt-restart')?.status,
      'provider-owned',
    );

    const recovered = await waitFor(async () => {
      const snapshot = await readTranscript(second);
      return commandStatuses(snapshot).tests === 'completed' ? snapshot : null;
    }, 'provider command completions around controller reconnection');
    assert.strictEqual(recovered.sessionId, sessionId);
    assert.strictEqual(recovered.state, 'working', 'command completion must leave the follow-up open');
    assert.strictEqual(recovered.detachedCommands, 1);
    assert.deepStrictEqual(commandStatuses(recovered), {
      build: 'completed', tests: 'completed', 'dev-server': 'in_progress',
    });
    const joined = second.request('submitPrompt', request, { timeoutMs: 10_000 });
    fs.rmSync(holdReply);
    assert.strictEqual((await joined).stopReason, 'end_turn');
    const settled = await readTranscript(second);
    assert.strictEqual(settled.state, 'idle');
    assert.strictEqual(settled.detachedCommands, 1, 'the unrelated daemon survives the completed Turn');
    assert.strictEqual(settled.entries.filter(entry => entry.role === 'assistant'
      && entry.content?.some(part => part.text === 'Build and tests passed.')).length, 1);

    const nextPrompt = [{ type: 'text', text: 'Finish the previous daemon during this turn' }];
    const next = await second.request('submitPrompt', {
      ...request,
      clientPromptId: 'prompt-after-restart',
      contentHash: promptContentHash(nextPrompt),
      prompt: nextPrompt,
    });
    assert.strictEqual(next.stopReason, 'end_turn');
    const afterNextTurn = await readTranscript(second);
    assert.strictEqual(afterNextTurn.detachedCommands, 0, 'late in-progress events must not revive the completed daemon');
    assert.strictEqual(commandStatuses(afterNextTurn)['dev-server'], 'completed');

    await second.request('shutdownHost');
    await waitForExit(hostChild);
  } finally {
    first?.disconnect();
    second?.disconnect();
    if (hostChild && hostChild.exitCode === null && hostChild.signalCode === null) {
      hostChild.kill('SIGTERM');
      await waitForExit(hostChild).catch(() => {});
    }
    fs.rmSync(configDir, { recursive: true, force: true });
  }

  console.log('ACP runtime host restart continuity tests passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
