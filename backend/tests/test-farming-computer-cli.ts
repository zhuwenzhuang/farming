const assert = require('assert');
const { execFile, spawn } = require('child_process');
const http = require('http');
const path = require('path');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const computerCli = path.join(__dirname, '..', '..', 'extensions', 'computer', 'bin', 'farming-computer');
const farmingCli = path.join(__dirname, '..', 'farming-app-cli.cjs');
const manifest = require('../../extensions/computer/backend/cua-tools.json');
const { TOOL_TOPICS, describeTool, markTransportTimeoutUncertain } = require(computerCli);

// Exact CLI transport-error envelope properties exercised below.
type TransportTimeoutError = Error & { uncertain?: boolean; actionStarted?: boolean };

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()));
  });
}

async function invoke(executable, args, env = {}) {
  return execFileAsync(process.execPath, [executable, ...args], {
    env: { ...process.env, ...env },
  });
}

function invokeWithInput(executable, args, input, env = {}): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...args], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', chunk => stdout.push(Buffer.from(chunk)));
    child.stderr.on('data', chunk => stderr.push(Buffer.from(chunk)));
    child.on('error', reject);
    child.on('close', code => {
      const result = {
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      };
      if (code === 0) resolve(result);
      else reject(Object.assign(new Error(`CLI exited ${code}`), result));
    });
    child.stdin.end(input);
  });
}

async function run() {
  const discovered = Object.values(TOOL_TOPICS).flat();
  const upstream = manifest.tools.map(tool => tool.upstreamName);
  assert.deepStrictEqual([...discovered].sort(), [...upstream].sort(), 'every pinned Computer tool must remain discoverable through CLI topics');
  assert.strictEqual(new Set(discovered).size, upstream.length, 'each Computer tool belongs to exactly one topic');
  assert(TOOL_TOPICS.apps.includes('set_window_frame'), 'native window geometry belongs to app controls');
  assert(TOOL_TOPICS.apps.includes('invoke_menu'), 'native application menus belong to app controls');
  assert(TOOL_TOPICS.observe.includes('verify_state'), 'bounded state verification belongs to observations');
  assert(TOOL_TOPICS.session.includes('set_agent_cursor_theme'), 'the pinned cursor theme operation must be discoverable');
  assert(!discovered.includes('set_agent_cursor_style'), 'a removed upstream tool must not remain advertised');
  const windowFrame = describeTool('set_window_frame');
  assert.strictEqual(windowFrame.topic, 'apps');
  assert.strictEqual(windowFrame.inputSchema.properties.width.type, 'number');
  assert.strictEqual(windowFrame.annotations.uncertainOnTransportFailure, true);
  const verifyState = describeTool('verify_state');
  assert.strictEqual(verifyState.topic, 'observe');
  assert.strictEqual(verifyState.annotations.readOnlyHint, true);
  assert.strictEqual(verifyState.annotations.uncertainOnTransportFailure, false);
  assert.strictEqual(windowFrame.annotations.available, true);
  for (const tool of ['run_steps', 'run_script']) {
    const composite = describeTool(tool);
    assert.strictEqual(composite.annotations.available, false, 'unverified composite execution must not be advertised as available');
    assert.match(composite.annotations.unavailableReason, /nested session, screenshot, deadline, and retry ownership/);
    assert(composite.description.includes('Upstream contract (unavailable)'));
    assert(composite.failures.includes('COMPUTER_COMPOSITE_NOT_SUPPORTED'));
  }
  upstream.forEach(tool => assert.strictEqual(describeTool(tool).tool, tool));

  // A transport timeout on a mutating lifecycle command has an uncertain
  // outcome and the error envelope must say to observe before any retry.
  for (const lifecycleCommand of ['open', 'stop']) {
    const timeoutError: TransportTimeoutError = new Error('Computer request timed out');
    markTransportTimeoutUncertain(timeoutError, lifecycleCommand);
    assert.strictEqual(
      timeoutError.uncertain,
      true,
      `a timed-out ${lifecycleCommand} must be marked uncertain`,
    );
  }
  for (const readOnlyCommand of ['capability', 'list', 'help', 'describe']) {
    const timeoutError: TransportTimeoutError = new Error('Computer request timed out');
    markTransportTimeoutUncertain(timeoutError, readOnlyCommand);
    assert.strictEqual(
      timeoutError.uncertain,
      undefined,
      `a timed-out read-only ${readOnlyCommand} must not be marked uncertain`,
    );
  }
  {
    const mutatingToolError: TransportTimeoutError = new Error('Computer request timed out');
    markTransportTimeoutUncertain(mutatingToolError, 'click');
    assert.strictEqual(mutatingToolError.uncertain, true, 'a timed-out mutating tool call must be marked uncertain');
    const readOnlyToolError: TransportTimeoutError = new Error('Computer request timed out');
    markTransportTimeoutUncertain(readOnlyToolError, 'get_desktop_state');
    assert.strictEqual(readOnlyToolError.uncertain, undefined, 'a timed-out bounded observation must not be marked uncertain');
    const notStartedError: TransportTimeoutError = Object.assign(new Error('Computer request timed out'), { actionStarted: false });
    markTransportTimeoutUncertain(notStartedError, 'click');
    assert.strictEqual(notStartedError.uncertain, undefined, 'a request proven not sent has no uncertain outcome');
    const unrelatedError: TransportTimeoutError = new Error('Computer is stopping');
    markTransportTimeoutUncertain(unrelatedError, 'stop');
    assert.strictEqual(unrelatedError.uncertain, undefined, 'non-timeout errors keep their own semantics');
  }

  const top = (await invoke(computerCli, ['--help'])).stdout;
  assert(top.includes('help workflow'));
  assert(top.includes('describe <tool> --json'));
  assert(top.includes('call <tool> --json -'));
  assert(!top.includes(' mcp'));

  const workflow = (await invoke(computerCli, ['help', 'workflow'])).stdout;
  assert(workflow.includes('Observe'));
  assert(workflow.includes('outcome is uncertain'));

  const observationHelp = (await invoke(computerCli, ['help', 'observe'])).stdout;
  assert(observationHelp.includes('get_desktop_state'));
  assert(!observationHelp.includes('kill_app'));
  const inputHelp = (await invoke(computerCli, ['help', 'input'])).stdout;
  assert(inputHelp.includes('run_steps (unavailable in Farming)'));
  assert(inputHelp.includes('run_script (unavailable in Farming)'));

  const description = JSON.parse((await invoke(computerCli, [
    'describe', 'computer_get_desktop_state', '--json',
  ])).stdout);
  assert.strictEqual(description.ok, true);
  assert.strictEqual(description.result.providerToolName, 'computer_get_desktop_state');
  assert.strictEqual(description.result.result.media, 'workspace-artifact');
  assert(!JSON.stringify(description).includes('MCP'));
  assert(
    describeTool('click').failures.includes('COMPUTER_SESSION_REFRESH_FAILED'),
    'Agent tool metadata must expose the managed-session recovery failure',
  );

  const globalHelp = (await invoke(farmingCli, ['--help'])).stdout;
  assert(globalHelp.includes('farming computer ...'));
  assert(!globalHelp.includes('farming computer click'));

  await assert.rejects(
    invoke(computerCli, ['mcp']),
    error => JSON.parse(error.stderr).operation === 'mcp',
  );

  const requests = [];
  let running = false;
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      requests.push({
        method: request.method,
        url: request.url,
        agentId: request.headers['x-farming-agent-id'],
        capabilityToken: request.headers['x-farming-capability-token'],
        runtimeEpoch: request.headers['x-farming-capability-runtime-epoch'],
        body,
      });
      response.setHeader('Content-Type', 'application/json');
      if (request.method === 'GET' && request.url === '/api/computers') {
        response.end(JSON.stringify({
          resources: running ? [{
            id: 'computer_test', ownerAgentId: 'agent_test', workspace: '/project', status: 'running',
          }] : [],
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers') {
        response.end(JSON.stringify({
          id: 'computer_test', ownerAgentId: body.agentId, workspace: '/project', status: 'stopped',
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers/computer_test/start') {
        running = true;
        response.end(JSON.stringify({
          id: 'computer_test', ownerAgentId: 'agent_test', workspace: '/project', status: 'running',
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers/computer_test/stop') {
        running = false;
        response.statusCode = 504;
        response.end(JSON.stringify({
          error: 'Computer stop timed out with an uncertain outcome; observe the container state before retrying',
          code: 'COMPUTER_STOP_UNCERTAIN',
          uncertain: true,
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers/computer_test/tool/get_desktop_state') {
        response.end(JSON.stringify({
          content: [{ type: 'text', text: 'desktop ready' }, {
            type: 'image', kind: 'image', path: '.tmp/farming/computer/get-desktop-state-test.png',
            mimeType: 'image/png', size: 456,
          }],
          structuredContent: { tool: 'get_desktop_state' },
          artifacts: [{
            kind: 'image', path: '.tmp/farming/computer/get-desktop-state-test.png',
            mimeType: 'image/png', size: 456,
          }],
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers/computer_test/tool/click') {
        response.statusCode = 503;
        response.end(JSON.stringify({
          error: 'Computer session could not be refreshed before click; the requested action was not sent: session refresh timed out',
          code: 'COMPUTER_SESSION_REFRESH_FAILED',
          retryable: true,
          actionStarted: false,
        }));
        return;
      }
      if (request.method === 'POST' && request.url === '/api/computers/computer_test/tool/start_session') {
        response.statusCode = 503;
        response.end(JSON.stringify({
          error: 'Computer start_session did not complete: session refresh timed out',
          code: 'COMPUTER_SESSION_REFRESH_FAILED',
          retryable: true,
          uncertain: true,
          hint: 'start_session is idempotent; retry it before sending another Computer tool.',
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: 'not found', code: 'TEST_NOT_FOUND' }));
    });
  });

  try {
    const port = await listen(server);
    const env = {
      FARMING_AGENT_ID: 'agent_test',
      FARMING_CONTROL_URL: `http://127.0.0.1:${port}`,
      FARMING_DISABLE_AUTH: '1',
      FARMING_PROJECT_WORKSPACE: '/project',
    };
    const opened = JSON.parse((await invoke(computerCli, ['open', '--name', 'Desktop'], env)).stdout);
    assert.strictEqual(opened.result.status, 'running');
    assert.strictEqual(requests.find(request => request.method === 'POST').body.name, 'Desktop');
    assert(requests.every(request => request.agentId === 'agent_test'));

    // The server-side uncertain stop envelope must survive the CLI boundary so
    // the Agent sees uncertain=true instead of a plain failure.
    await assert.rejects(
      invoke(computerCli, ['stop'], env),
      error => {
        const envelope = JSON.parse(error.stderr);
        assert.strictEqual(envelope.code, 'COMPUTER_STOP_UNCERTAIN', JSON.stringify(envelope));
        assert.strictEqual(envelope.uncertain, true, JSON.stringify(envelope));
        assert.match(envelope.hint, /observe/i);
        return true;
      },
      'an uncertain stop envelope must survive the Agent CLI boundary',
    );

    const observedProcess = await invokeWithInput(
      computerCli,
      ['call', 'computer_get_desktop_state', '--json', '-'],
      '{}',
      env,
    );
    const observed = JSON.parse(observedProcess.stdout);
    assert.strictEqual(observed.result.content[0].text, 'desktop ready');
    assert.strictEqual(observed.artifacts[0].path, '.tmp/farming/computer/get-desktop-state-test.png');
    assert(!JSON.stringify(observed).includes('base64'));
    assert(requests.some(request => request.url === '/api/computers/computer_test/tool/get_desktop_state'));
    await assert.rejects(
      invokeWithInput(computerCli, ['call', 'click', '--json', '-'], '{"x":1,"y":1}', env),
      error => {
        const envelope = JSON.parse(error.stderr);
        assert.strictEqual(
          envelope.code,
          'COMPUTER_SESSION_REFRESH_FAILED',
          JSON.stringify(envelope),
        );
        assert.strictEqual(envelope.retryable, true, JSON.stringify(envelope));
        assert.strictEqual(envelope.actionStarted, false, JSON.stringify(envelope));
        assert.strictEqual(envelope.uncertain, false, JSON.stringify(envelope));
        return true;
      },
      'HTTP session-refresh safety metadata must survive the Agent CLI boundary',
    );
    await assert.rejects(
      invokeWithInput(computerCli, ['call', 'start_session', '--json', '-'], '{}', env),
      error => {
        const envelope = JSON.parse(error.stderr);
        assert.strictEqual(envelope.code, 'COMPUTER_SESSION_REFRESH_FAILED', JSON.stringify(envelope));
        assert.strictEqual(envelope.retryable, true, JSON.stringify(envelope));
        assert.strictEqual(envelope.actionStarted, undefined, JSON.stringify(envelope));
        assert.strictEqual(envelope.uncertain, true, JSON.stringify(envelope));
        assert.match(envelope.hint, /idempotent/);
        return true;
      },
      'an explicit idempotent start_session must preserve ambiguous transport delivery',
    );
  } finally {
    await close(server);
  }
  console.log('Farming Computer CLI-only capability tests passed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
