import { FarmingSessionStore } from '../farming-session-store.cjs';
import { runCommunicationCommand } from '../agent-communication-cli.cts';
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { AcpRuntimeHostClient } = require('../acp-runtime-host-client.cjs');
const { acpRuntimeHostSocketPath } = require('../acp-runtime-host-path.cjs');

const projectRoot = path.resolve(__dirname, '../..');
type UnknownRecord = Record<string, unknown>;
let currentPhase = 'initializing';

function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function recordArray(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function entryText(entry?: UnknownRecord): string {
  return recordArray(entry?.content).map(part => String(part.text || '')).join('');
}

function agentById(body: UnknownRecord, agentId: string): UnknownRecord | null {
  return recordArray(body.agents).find(agent => String(agent.id || '') === agentId) || null;
}

function runtimeState(agent: UnknownRecord | null): string {
  return isRecord(agent?.runtimeBinding) ? String(agent.runtimeBinding.state || '') : '';
}

function structuredRuntimeProcess(record: UnknownRecord | null): UnknownRecord | null {
  return isRecord(record?.structuredRuntimeProcess) ? record.structuredRuntimeProcess : null;
}

function errorCode(error: unknown): string {
  return isRecord(error) ? String(error.code || '') : '';
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate a TCP port')));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

async function waitFor<T>(
  operation: () => T | Promise<T>,
  label: string,
  timeoutMs = 20_000,
): Promise<NonNullable<T>> {
  const startedAt = Date.now();
  let lastError: unknown = null;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const value = await operation();
      if (value) return value as NonNullable<T>;
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  if (lastError) throw lastError;
  throw new Error(`Timed out waiting for ${label}`);
}

function startServerProcess(options: { capabilityEnvFile: string; configDir: string; port: number }) {
  const inheritedEnvironment = { ...process.env };
  delete inheritedEnvironment.FARMING_FORCE_ACP_HOST_RESTART;
  const child = spawn(process.execPath, ['backend/farming-app-cli.cjs'], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...inheritedEnvironment,
      PORT: String(options.port),
      FARMING_BASE_PATH: '/farming',
      FARMING_CONFIG_DIR: options.configDir,
      FARMING_DISABLE_AUTH: '1',
      FARMING_E2E_FAKE_ACP_AGENT: '1',
      FARMING_E2E_FAKE_EXECUTABLES: '1',
      FARMING_TEST_ACP_CAPABILITY_ENV_FILE: options.capabilityEnvFile,
      FARMING_RUN_SERVER: '1',
      NODE_ENV: 'test',
    },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  return Object.assign(child, { outputText: () => output });
}

async function stopServerProcess(child: ReturnType<typeof startServerProcess> | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGKILL');
  await Promise.race([
    new Promise<void>(resolve => child.once('exit', () => resolve())),
    delay(5_000).then(() => {
      throw new Error(`Farming Server did not exit after SIGKILL:\n${child.outputText()}`);
    }),
  ]);
}

async function fetchJson(
  baseUrl: string,
  pathname: string,
  options: RequestInit & { timeoutMs?: number } = {},
): Promise<{ body: UnknownRecord; response: Response }> {
  const { timeoutMs = 5_000, ...requestOptions } = options;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${pathname}`, {
      ...requestOptions,
      signal: requestOptions.signal || AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        ...(requestOptions.headers || {}),
      },
    });
  } catch (error) {
    throw new Error(`${String(requestOptions.method || 'GET')} ${pathname} failed during ${currentPhase}`, { cause: error });
  }
  const body: unknown = await response.json().catch(() => ({}));
  return { response, body: isRecord(body) ? body : {} };
}

async function waitForServer(baseUrl: string, child: ReturnType<typeof startServerProcess>, label: string) {
  return waitFor(async () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`${label} exited during startup:\n${child.outputText()}`);
    }
    const response = await fetch(`${baseUrl}/api/control/agents`, {
      signal: AbortSignal.timeout(2_000),
    }).catch(() => null);
    return response?.ok === true;
  }, label);
}

function pingHost(socketPath: string): Promise<UnknownRecord> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = '';
    const finish = (error?: Error, value?: UnknownRecord) => {
      socket.destroy();
      if (error) reject(error);
      else resolve(value || {});
    };
    socket.once('error', error => finish(error));
    socket.once('connect', () => {
      socket.write(`${JSON.stringify({ id: 1, method: 'ping', params: {} })}\n`);
    });
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const parsed: unknown = JSON.parse(buffer.slice(0, newline));
      const message = isRecord(parsed) ? parsed : {};
      if (message.ok !== true) finish(new Error(String(message.error || 'Host ping failed')));
      else finish(undefined, isRecord(message.result) ? message.result : {});
    });
  });
}

function persistedAgentRecord(configDir: string, agentId: string): UnknownRecord | null {
  const sessionsDir = path.join(configDir, 'sessions');
  if (!fs.existsSync(sessionsDir)) return null;
  for (const entry of fs.readdirSync(sessionsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^agent_[A-Za-z0-9_-]+\.json$/.test(entry.name)) continue;
    const parsed: unknown = new FarmingSessionStore(configDir).readRecord(entry.name.slice(0, -5));
    const record = isRecord(parsed) ? parsed : {};
    if (String(record.runtimeAgentId || '') === agentId) return record;
  }
  return null;
}

function processAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return errorCode(error) !== 'ESRCH';
  }
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!processAlive(pid)) return true;
    await delay(50);
  }
  return !processAlive(pid);
}

async function stopExactProcess(pid: number): Promise<void> {
  if (!processAlive(pid)) return;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Best-effort cleanup; the process may have exited after the liveness check.
  }
  if (await waitForProcessExit(pid, 2_000)) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Best-effort cleanup; the process may have exited after the liveness check.
  }
  assert(await waitForProcessExit(pid, 5_000), `exact process ${pid} did not exit after SIGKILL`);
}

async function removeExactDirectory(directory: string): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
      return;
    } catch (error: unknown) {
      lastError = error;
      if (errorCode(error) !== 'ENOTEMPTY') throw error;
      await delay(50);
    }
  }
  throw lastError;
}

function countOccurrences(value: string, expected: string): number {
  return value.split(expected).length - 1;
}

async function shutdownHost(configDir: string): Promise<void> {
  const client = new AcpRuntimeHostClient({ configDir, connectRetries: 20, connectRetryMs: 25 });
  try {
    await client.ensureConnected();
    await client.request('shutdownHost', {}, { timeoutMs: 5_000 });
  } catch (error: unknown) {
    if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes(errorCode(error))) {
      throw error;
    }
  } finally {
    client.disconnect();
  }
}

async function run(): Promise<void> {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-server-acp-host-restart-'));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-server-acp-host-workspace-'));
  fs.writeFileSync(
    path.join(configDir, 'settings.json'),
    JSON.stringify({ browserExtensionEnabled: true }),
    { mode: 0o600 },
  );
  const socketPath = acpRuntimeHostSocketPath(configDir);
  const firstPort = await freePort();
  const secondPort = await freePort();
  const thirdPort = await freePort();
  const firstBaseUrl = `http://127.0.0.1:${firstPort}/farming`;
  const secondBaseUrl = `http://127.0.0.1:${secondPort}/farming`;
  const thirdBaseUrl = `http://127.0.0.1:${thirdPort}/farming`;
  const createRequestId = `create-acp-restart-${Date.now()}`;
  const promptRequestId = `prompt-acp-restart-${Date.now()}`;
  const prompt = `live progress across production Server restart ${promptRequestId}`;
  let serverA: ReturnType<typeof startServerProcess> | null = null;
  let serverB: ReturnType<typeof startServerProcess> | null = null;
  let serverC: ReturnType<typeof startServerProcess> | null = null;
  let adapterPid = 0;
  let streamAdapterPid = 0;
  let hostPid = 0;
  let agentId = '';
  let streamAgentId = '';
  const streamWorkspace = path.join(workspace, 'streaming-reply');
  const streamGate = path.join(streamWorkspace, '.table-link-stage');
  const streamPrompt = 'streaming table links';
  const capabilityEnvFile = path.join(configDir, 'test-acp-capability-env.json');
  const streamTranscript = async (baseUrl: string, sinceRevision?: number) => {
    const query = sinceRevision === undefined ? '' : `?sinceRevision=${sinceRevision}`;
    const result = await fetchJson(baseUrl, `/api/agents/${streamAgentId}/acp-transcript${query}`);
    if (result.response.status !== 200 || !isRecord(result.body.transcript)) return null;
    const { transcript } = result.body;
    return { checkpoint: result.body, transcript, entries: recordArray(transcript.entries) };
  };

  try {
    currentPhase = 'starting Server A';
    serverA = startServerProcess({ capabilityEnvFile, configDir, port: firstPort });
    await waitForServer(firstBaseUrl, serverA, 'Farming Server A startup');

    currentPhase = 'creating ACP Agent';
    const created = await fetchJson(firstBaseUrl, '/api/control/agents', {
      method: 'POST',
      timeoutMs: 15_000,
      body: JSON.stringify({
        command: 'codex',
        workspace,
        agentRuntimeMode: 'chat',
        requestId: createRequestId,
      }),
    });
    assert.strictEqual(created.response.status, 201, JSON.stringify(created.body));
    agentId = String(created.body.agentId || '');
    assert(agentId, 'control API must return the created ACP Agent id');

    await waitFor(async () => {
      const listed = await fetchJson(firstBaseUrl, '/api/control/agents');
      const agent = agentById(listed.body, agentId);
      return listed.response.ok && runtimeState(agent) === 'idle' ? agent : null;
    }, 'new ACP Agent idle state');

    const capabilityEnv = await waitFor(() => {
      if (!fs.existsSync(capabilityEnvFile)) return null;
      const parsed: unknown = JSON.parse(fs.readFileSync(capabilityEnvFile, 'utf8'));
      return isRecord(parsed) ? parsed : null;
    }, 'captured ACP capability environment');
    assert.strictEqual(capabilityEnv.agentId, agentId);
    assert.strictEqual(capabilityEnv.workspace, fs.realpathSync(workspace));
    const capabilityHeaders = {
      'X-Farming-Agent-Id': agentId,
    };
    const browserBeforeRestart = await fetchJson(firstBaseUrl, '/api/browsers', {
      headers: capabilityHeaders,
    });
    assert.strictEqual(browserBeforeRestart.response.status, 200, JSON.stringify(browserBeforeRestart.body));

    const pluginState = await fetchJson(firstBaseUrl, '/api/extensions/a2a');
    const enabledPlugin = await fetchJson(firstBaseUrl, '/api/extensions/a2a', {
      method: 'PUT', body: JSON.stringify({ enabled: true, expectedRevision: pluginState.body.revision }),
    });
    assert.strictEqual(enabledPlugin.response.status, 200, JSON.stringify(enabledPlugin.body));
    const peerGrant = await fetchJson(firstBaseUrl, '/api/communication/grants', {
      method: 'POST', body: JSON.stringify({ peerId: 'restart-peer', name: 'Restart peer', targets: [agentId], expiresAt: Date.now() + 120000 }),
    });
    assert.strictEqual(peerGrant.response.status, 201, JSON.stringify(peerGrant.body));
    let peerToken = String(peerGrant.body.token || '');
    assert(peerToken);
    const originalPeerToken = peerToken;
    const peerRequest = { operation: 'send' as const, agentId, messageId: 'peer-server-restart', text: 'farming peer integration across Server restart peer-delay=3000' };
    const peerCommand = async (baseUrl: string, command: Parameters<typeof runCommunicationCommand>[0], token = peerToken): Promise<UnknownRecord> => {
      let output = '';
      await runCommunicationCommand(command, { baseUrl, token, write: text => { output += text; } });
      const result: unknown = JSON.parse(output);
      assert(isRecord(result));
      return result as UnknownRecord;
    };

    currentPhase = 'opening a reply held mid-message';
    fs.mkdirSync(streamWorkspace);
    const streamCreated = await fetchJson(firstBaseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'codex', workspace: streamWorkspace, agentRuntimeMode: 'chat' }),
    });
    assert.strictEqual(streamCreated.response.status, 201, JSON.stringify(streamCreated.body));
    streamAgentId = String(streamCreated.body.agentId || '');
    assert(streamAgentId);
    const streamProcess = await waitFor(
      () => structuredRuntimeProcess(persistedAgentRecord(configDir, streamAgentId)),
      'streaming ACP adapter identity',
    );
    streamAdapterPid = Number(streamProcess.pid || 0);
    assert(processAlive(streamAdapterPid));
    const streamSubmitted = await fetchJson(firstBaseUrl, `/api/control/agents/${streamAgentId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message: streamPrompt, requestId: `${promptRequestId}-stream`, delivery: 'prompt' }),
    });
    assert.strictEqual(streamSubmitted.response.status, 202, JSON.stringify(streamSubmitted.body));
    const beforeReconnect = await waitFor(async () => {
      const snapshot = await streamTranscript(firstBaseUrl);
      const reply = snapshot?.entries.find(entry => entry.role === 'assistant' && entryText(entry).endsWith('query='));
      return snapshot && reply ? { ...snapshot, reply } : null;
    }, 'first part of the reply before Server loss');
    assert.strictEqual(beforeReconnect.transcript.state, 'working');
    const beforeRevision = Number(beforeReconnect.checkpoint.toRevision);
    assert(Number.isSafeInteger(beforeRevision) && beforeRevision > 0);
    assert(beforeReconnect.reply.id);

    currentPhase = 'submitting active Turn';
    const submitted = await fetchJson(firstBaseUrl, `/api/control/agents/${agentId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message: prompt, requestId: promptRequestId, delivery: 'prompt' }),
    });
    assert.strictEqual(submitted.response.status, 202, JSON.stringify(submitted.body));

    await waitFor(async () => {
      const listed = await fetchJson(firstBaseUrl, '/api/control/agents');
      const agent = agentById(listed.body, agentId);
      return runtimeState(agent) === 'working' ? agent : null;
    }, 'Server A working ACP Turn');

    const persisted = await waitFor(
      () => structuredRuntimeProcess(persistedAgentRecord(configDir, agentId)),
      'persisted ACP adapter identity',
    );
    adapterPid = Number(persisted.pid || 0);
    assert(processAlive(adapterPid), 'the exact ACP adapter process must be alive before restart');

    const hostA = await waitFor(() => pingHost(socketPath), 'ACP Runtime Host A ping');
    hostPid = Number(hostA.pid || 0);
    assert(processAlive(hostPid), 'the ACP Runtime Host must be alive before Server restart');
    assert(hostA.hostEpoch, 'the ACP Runtime Host must expose a hostEpoch');

    const peerSent = await peerCommand(firstBaseUrl, peerRequest);
    const peerTaskId = String(peerSent.id || '');
    assert(peerTaskId, 'A2A must durably accept the queued request before Server loss');

    await waitFor(async () => {
      const result = await fetchJson(firstBaseUrl, `/api/agents/${agentId}/acp-transcript?maxTurns=20`);
      return JSON.stringify(result.body).includes(peerRequest.text);
    }, 'peer prompt dispatched to Host before Server loss');

    currentPhase = 'stopping Server A';
    await stopServerProcess(serverA);
    serverA = null;

    const hostAfterServerA = await waitFor(() => pingHost(socketPath), 'Host survival after Server A exit');
    assert.strictEqual(hostAfterServerA.pid, hostA.pid, 'Server exit must not replace the ACP Runtime Host');
    assert.strictEqual(hostAfterServerA.hostEpoch, hostA.hostEpoch, 'Server exit must preserve hostEpoch');
    assert(processAlive(adapterPid), 'Server exit must not stop the Host-owned ACP adapter');
    assert(processAlive(streamAdapterPid), 'Server exit must not stop the streaming ACP adapter');
    fs.writeFileSync(streamGate, '1');
    await waitFor(() => fs.readFileSync(`${streamGate}.ack`, 'utf8') === '1', 'provider emitted the second chunk while Server was down');

    currentPhase = 'starting Server B';
    serverB = startServerProcess({ capabilityEnvFile, configDir, port: secondPort });
    await waitForServer(secondBaseUrl, serverB, 'Farming Server B startup');

    let recovered: UnknownRecord;
    let lastRecoveredAgent: UnknownRecord | null = null;
    try {
      recovered = await waitFor(async () => {
        const listed = await fetchJson(secondBaseUrl, '/api/control/agents');
        const matches = recordArray(listed.body.agents)
          .filter(agent => String(agent.id || '') === agentId);
        lastRecoveredAgent = matches.length === 1 ? matches[0] : null;
        return matches.length === 1
          && matches[0].status === 'running'
          && ['working', 'idle'].includes(runtimeState(matches[0]))
          ? matches[0]
          : null;
      }, 'same healthy ACP Agent after Server B recovery');
    } catch (error) {
      throw new Error(`Server B did not recover the active ACP Agent. Last state: ${JSON.stringify(lastRecoveredAgent)}\n${serverB.outputText()}`, {
        cause: error,
      });
    }
    assert.strictEqual(recovered.id, agentId);
    assert(
      processAlive(adapterPid),
      'Server B recovery must retain the original exact ACP adapter process',
    );
    const persistedAfterRecovery = await waitFor(
      () => structuredRuntimeProcess(persistedAgentRecord(configDir, agentId)),
      'persisted ACP adapter identity after Server B recovery',
    );
    assert.strictEqual(
      Number(persistedAfterRecovery.pid || 0),
      adapterPid,
      'Server B must not kill the old adapter and silently persist a replacement process',
    );

    const hostB = await pingHost(socketPath);
    assert.strictEqual(hostB.pid, hostA.pid, 'Server B must attach the existing Host process');
    assert.strictEqual(hostB.hostEpoch, hostA.hostEpoch, 'Server B must recover the existing hostEpoch');

    currentPhase = 'continuing the original streaming reply';
    const continuedText = `${entryText(beforeReconnect.reply)}${'x'.repeat(240)}`;
    const reconnectedDelta = await waitFor(async () => {
      const snapshot = await streamTranscript(secondBaseUrl, beforeRevision);
      const reply = snapshot?.entries.find(entry => entry.id === beforeReconnect.reply.id);
      return snapshot && reply && Number(snapshot.checkpoint.toRevision) > beforeRevision ? { ...snapshot, reply } : null;
    }, 'same reply with its continuation after Server recovery');
    assert.strictEqual(reconnectedDelta.checkpoint.sessionId, beforeReconnect.checkpoint.sessionId);
    assert.strictEqual(reconnectedDelta.checkpoint.runtimeEpoch, beforeReconnect.checkpoint.runtimeEpoch);
    assert.strictEqual(reconnectedDelta.checkpoint.replace, false);
    assert.strictEqual(reconnectedDelta.checkpoint.fromRevision, beforeRevision);
    assert(Number(reconnectedDelta.checkpoint.toRevision) > beforeRevision);
    assert.strictEqual(reconnectedDelta.transcript.state, 'working');
    assert.strictEqual(entryText(reconnectedDelta.reply), continuedText);
    assert.strictEqual(Number(structuredRuntimeProcess(persistedAgentRecord(configDir, streamAgentId))?.pid), streamAdapterPid);
    assert(processAlive(streamAdapterPid));

    fs.writeFileSync(streamGate, '2');
    const settledStream = await waitFor(async () => {
      const snapshot = await streamTranscript(secondBaseUrl);
      return snapshot?.transcript.state === 'idle' && snapshot.transcript.stopReason === 'end_turn' ? snapshot : null;
    }, 'streaming reply and subsequent provider output settled without resubmission');
    assert.deepStrictEqual(
      settledStream.entries.filter(entry => entry.role === 'assistant').map(entry => [entry.id, entryText(entry)]),
      [[beforeReconnect.reply.id, `${continuedText}) | 9.36 s |`]],
    );
    assert.strictEqual(settledStream.entries.filter(entry => entry.role === 'user' && entryText(entry) === streamPrompt).length, 1);
    const deletedStream = await fetchJson(secondBaseUrl, `/api/control/agents/${streamAgentId}?recordHistory=0`, { method: 'DELETE' });
    assert([200, 202].includes(deletedStream.response.status), JSON.stringify(deletedStream.body));
    await waitFor(() => !processAlive(streamAdapterPid), 'streaming ACP adapter exit after Agent deletion');
    streamAdapterPid = 0;

    const browserAfterRestart = await fetchJson(secondBaseUrl, '/api/browsers', {
      headers: capabilityHeaders,
    });
    assert.strictEqual(
      browserAfterRestart.response.status,
      200,
      `the surviving ACP Agent resource route must remain valid after Server restart: ${JSON.stringify(browserAfterRestart.body)}`,
    );
    const unknownAgent = await fetchJson(secondBaseUrl, '/api/browsers', {
      headers: {
        'X-Farming-Agent-Id': 'missing-agent',
      },
    });
    assert.strictEqual(unknownAgent.response.status, 404);
    assert.strictEqual(unknownAgent.body.code, 'BROWSER_AGENT_NOT_FOUND');

    currentPhase = 'joining duplicate prompt';
    const duplicate = await fetchJson(secondBaseUrl, `/api/control/agents/${agentId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message: prompt, requestId: promptRequestId, delivery: 'prompt' }),
    });
    assert.strictEqual(duplicate.response.status, 202, JSON.stringify(duplicate.body));

    const transcript = await waitFor(async () => {
      const result = await fetchJson(secondBaseUrl, `/api/agents/${agentId}/acp-transcript?maxTurns=20`);
      const serialized = JSON.stringify(result.body);
      return result.response.ok && serialized.includes('Live progress complete.')
        ? result.body
        : null;
    }, 'continued ACP Turn final transcript', 15_000);
    const serializedTranscript = JSON.stringify(transcript);
    assert.strictEqual(
      countOccurrences(serializedTranscript, 'Live progress complete.'),
      1,
      'the provider prompt must execute exactly once across Server restart and duplicate submission',
    );
    assert.strictEqual(
      countOccurrences(serializedTranscript, prompt),
      1,
      'the recovered transcript must contain one exact user prompt',
    );

    currentPhase = 'reconciling queued A2A message after Server loss';
    const peerTask = await waitFor(async () => {
      await delay(500);
      const task = await peerCommand(secondBaseUrl, { operation: 'get', agentId, taskId: peerTaskId });
      return isRecord(task.status) && task.status.state === 'TASK_STATE_COMPLETED' ? task : null;
    }, 'original A2A result recovered from Host receipt', 15000);
    assert(JSON.stringify(peerTask.artifacts).includes('Full result '));
    const peerDuplicate = await peerCommand(secondBaseUrl, peerRequest);
    assert.strictEqual(peerDuplicate.id, peerTaskId);
    const peerTranscript = await fetchJson(secondBaseUrl, `/api/agents/${agentId}/acp-transcript?maxTurns=20`);
    // The fake reply quotes its request; count only the authoritative user entry.
    assert(isRecord(peerTranscript.body.transcript));
    const peerEntries = recordArray((peerTranscript.body.transcript as UnknownRecord).entries);
    assert.strictEqual(peerEntries.filter(entry => entry.role === 'user'
      && recordArray(entry.content).some(part => part.text === peerRequest.text)).length, 1,
      'A2A reconciliation must not re-execute the accepted peer request');

    const providerSessionId = String(recovered.providerSessionId || '');
    assert(providerSessionId, 'Server recovery must retain the exact provider Session id');
    currentPhase = 'switching recovered Chat to Terminal';
    const switchedToTerminal = await fetchJson(secondBaseUrl, `/api/agents/${agentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ agentRuntimeMode: 'terminal' }),
    });
    assert.strictEqual(
      switchedToTerminal.response.status,
      200,
      JSON.stringify(switchedToTerminal.body),
    );
    const terminalAgentId = String(switchedToTerminal.body.restartedAgentId || '');
    assert(terminalAgentId, 'Chat to Terminal switch must return the replacement Agent id');
    await waitFor(async () => {
      const listed = await fetchJson(secondBaseUrl, '/api/control/agents');
      const agent = agentById(listed.body, terminalAgentId);
      const binding = isRecord(agent?.runtimeBinding) ? agent.runtimeBinding : null;
      return binding?.kind === 'terminal'
        && String(agent.providerSessionId || '') === providerSessionId
        ? agent
        : null;
    }, 'recovered Terminal replacement');
    await waitFor(() => !processAlive(adapterPid), 'Chat adapter exit after Terminal switch');
    const terminalRecord = persistedAgentRecord(configDir, terminalAgentId);
    assert.strictEqual(
      String(terminalRecord?.acpRuntimeExecutable || ''),
      '',
      'Terminal records must not pretend to own an ACP executable selection',
    );

    currentPhase = 'switching recovered Terminal back to Chat';
    const switchedBackToChat = await fetchJson(secondBaseUrl, `/api/agents/${terminalAgentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ agentRuntimeMode: 'chat' }),
    });
    assert.strictEqual(
      switchedBackToChat.response.status,
      200,
      JSON.stringify(switchedBackToChat.body),
    );
    assert.strictEqual(
      switchedBackToChat.body.warning,
      undefined,
      'Terminal to Chat must not roll back because the Terminal record has no ACP executable',
    );
    agentId = String(switchedBackToChat.body.restartedAgentId || '');
    assert(agentId, 'Terminal to Chat switch must return the replacement Agent id');
    const restoredChat = await waitFor(async () => {
      const listed = await fetchJson(secondBaseUrl, '/api/control/agents');
      const agent = agentById(listed.body, agentId);
      const binding = isRecord(agent?.runtimeBinding) ? agent.runtimeBinding : null;
      return binding?.kind === 'acp'
        && runtimeState(agent) === 'idle'
        && String(agent.providerSessionId || '') === providerSessionId
        ? agent
        : null;
    }, 'same provider Session restored as Chat');
    assert.strictEqual(
      isRecord(restoredChat.runtimeBinding) ? restoredChat.runtimeBinding.kind : '',
      'acp',
    );
    const restoredProcess = await waitFor(
      () => structuredRuntimeProcess(persistedAgentRecord(configDir, agentId)),
      'restored Chat adapter identity',
    );
    adapterPid = Number(restoredProcess.pid || 0);
    assert(processAlive(adapterPid), 'restored Chat must own a live adapter process');
    assert(
      String(persistedAgentRecord(configDir, agentId)?.acpRuntimeExecutable || ''),
      'restored Chat must persist the newly selected managed ACP executable',
    );

    const persistedExecutable = String(
      persistedAgentRecord(configDir, agentId)?.acpRuntimeExecutable || '',
    );
    const coldGrant = await fetchJson(secondBaseUrl, '/api/communication/grants', {
      method: 'POST', body: JSON.stringify({ peerId: 'restart-peer', name: 'Restart peer', targets: [agentId], expiresAt: Date.now() + 120000 }),
    });
    assert.strictEqual(coldGrant.response.status, 201);
    peerToken = String(coldGrant.body.token || '');
    const coldPeerRequest = { ...peerRequest, agentId, messageId: 'peer-hard-loss', text: 'farming peer integration full hard loss peer-delay=3000' };
    const coldSent = await peerCommand(secondBaseUrl, coldPeerRequest);
    await waitFor(async () => {
      const result = await fetchJson(secondBaseUrl, `/api/agents/${agentId}/acp-transcript?maxTurns=20`);
      return JSON.stringify(result.body).includes(coldPeerRequest.text);
    }, 'peer request started before complete hard stop');

    const preColdRestartHostPid = hostPid;
    const preColdRestartAdapterPid = adapterPid;
    currentPhase = 'hard-stopping complete Farming runtime';
    await stopServerProcess(serverB);
    serverB = null;
    process.kill(preColdRestartHostPid, 'SIGKILL');
    await waitFor(
      () => !processAlive(preColdRestartHostPid),
      'old Host exit during full cold restart',
    );
    if (processAlive(preColdRestartAdapterPid)) {
      process.kill(preColdRestartAdapterPid, 'SIGKILL');
    }
    await waitFor(
      () => !processAlive(preColdRestartAdapterPid),
      'old adapter exit during full cold restart',
    );

    currentPhase = 'starting Server C after complete hard stop';
    serverC = startServerProcess({ capabilityEnvFile, configDir, port: thirdPort });
    await waitForServer(thirdBaseUrl, serverC, 'Farming Server C cold startup');
    const coldRecoveredChat = await waitFor(async () => {
      const listed = await fetchJson(thirdBaseUrl, '/api/control/agents');
      const agent = agentById(listed.body, agentId);
      const binding = isRecord(agent?.runtimeBinding) ? agent.runtimeBinding : null;
      return binding?.kind === 'acp'
        && runtimeState(agent) === 'idle'
        && String(agent.providerSessionId || '') === providerSessionId
        ? agent
        : null;
    }, 'same Chat after complete Farming hard restart', 30_000);
    assert.strictEqual(
      isRecord(coldRecoveredChat.runtimeBinding) ? coldRecoveredChat.runtimeBinding.kind : '',
      'acp',
      'cold restart must not restore a persisted Chat as Terminal',
    );
    assert.strictEqual(
      String(persistedAgentRecord(configDir, agentId)?.acpRuntimeExecutable || ''),
      persistedExecutable,
      'cold restart must reuse the exact persisted ACP executable',
    );
    const coldProcess = await waitFor(
      () => structuredRuntimeProcess(persistedAgentRecord(configDir, agentId)),
      'cold-restored Chat adapter identity',
    );
    adapterPid = Number(coldProcess.pid || 0);
    assert.notStrictEqual(adapterPid, preColdRestartAdapterPid);
    assert(processAlive(adapterPid));
    const coldHost = await waitFor(() => pingHost(socketPath), 'cold-restored Host');
    hostPid = Number(coldHost.pid || 0);
    assert.notStrictEqual(hostPid, preColdRestartHostPid);
    assert(processAlive(hostPid));
    const finalHostEpoch = String(coldHost.hostEpoch || '');
    assert(finalHostEpoch);

    const savedPeerTask = await peerCommand(thirdBaseUrl, { operation: 'get', agentId: peerRequest.agentId, taskId: peerTaskId }, originalPeerToken);
    assert.deepStrictEqual(savedPeerTask.artifacts, peerTask.artifacts, 'Completed results survive loss of Server, Host and adapter');
    const uncertainPeerTask = await peerCommand(thirdBaseUrl, { operation: 'get', agentId, taskId: String(coldSent.id) });
    assert(isRecord(uncertainPeerTask.status));
    assert.strictEqual((uncertainPeerTask.status as UnknownRecord).state, 'TASK_STATE_INPUT_REQUIRED');
    const coldDuplicate = await peerCommand(thirdBaseUrl, coldPeerRequest);
    assert.strictEqual(coldDuplicate.id, coldSent.id);
    assert.deepStrictEqual(coldDuplicate.status, uncertainPeerTask.status, 'No automatic replay when original Host evidence was lost');

    currentPhase = 'deleting recovered Agent';
    const deleted = await fetchJson(thirdBaseUrl, `/api/control/agents/${agentId}?recordHistory=0`, {
      method: 'DELETE',
    });
    assert([200, 202].includes(deleted.response.status), JSON.stringify(deleted.body));
    await waitFor(async () => {
      const listed = await fetchJson(thirdBaseUrl, '/api/control/agents');
      return listed.response.ok && !agentById(listed.body, agentId);
    }, 'explicit Agent deletion');
    await waitFor(() => !processAlive(adapterPid), 'exact ACP adapter exit after Agent deletion');

    const hostAfterDelete = await pingHost(socketPath);
    assert.strictEqual(hostAfterDelete.pid, hostPid, 'deleting one Agent must not replace its Runtime Host');
    assert.strictEqual(hostAfterDelete.hostEpoch, finalHostEpoch);

    currentPhase = 'stopping Server C';
    await stopServerProcess(serverC);
    serverC = null;

    currentPhase = 'connecting deleted-binding inspector';
    const inspector = new AcpRuntimeHostClient({
      configDir,
      connectRetries: 5,
      connectRetryMs: 25,
      requestTimeoutMs: 5_000,
    });
    try {
      await Promise.race([
        inspector.ensureConnected(),
        delay(10_000).then(() => {
          throw new Error('Timed out connecting the deleted-binding Host inspector');
        }),
      ]);
      currentPhase = 'checking deleted Host binding';
      assert.strictEqual(inspector.hostEpoch, finalHostEpoch, 'inspection must attach the same Host');
      assert.strictEqual(
        inspector.bindings.has(agentId),
        false,
        'explicit Agent deletion must remove the exact Host binding',
      );
      currentPhase = 'shutting down inspected Host';
      await inspector.request('shutdownHost', {}, { timeoutMs: 5_000 });
    } finally {
      inspector.disconnect();
    }
    currentPhase = 'waiting for inspected Host shutdown';
    if (!(await waitForProcessExit(hostPid, 3_000))) {
      await stopExactProcess(hostPid);
    }

    currentPhase = 'complete';
    console.log('Server restart and full hard restart preserve Chat, provider Session, and exact runtime ownership');
  } finally {
    await stopServerProcess(serverA).catch(() => {});
    await stopServerProcess(serverB).catch(() => {});
    await stopServerProcess(serverC).catch(() => {});
    await shutdownHost(configDir).catch(() => {});
    await stopExactProcess(adapterPid).catch(() => {});
    await stopExactProcess(streamAdapterPid).catch(() => {});
    await stopExactProcess(hostPid).catch(() => {});
    await removeExactDirectory(configDir);
    await removeExactDirectory(workspace);
    await removeExactDirectory(path.dirname(socketPath));
  }
}

const watchdog = setTimeout(() => {
  console.error(`Server ACP Runtime Host restart test exceeded 90 seconds during ${currentPhase}`);
  process.exitCode = 1;
}, 90_000);

run().then(() => {
  clearTimeout(watchdog);
}).catch(error => {
  clearTimeout(watchdog);
  console.error(error);
  process.exitCode = 1;
});
