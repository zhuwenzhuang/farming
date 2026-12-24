const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitFor<T>(fn: () => Promise<T>, label: string, timeoutMs = 15000): Promise<T> {
  const start = Date.now();
  let lastError: unknown = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw lastError || new Error(`Timed out waiting for ${label}`);
}

function startServerProcess({ port, configDir }: { port: number; configDir: string }) {
  const fixtureBinDir = path.join(__dirname, '..', '..', 'tests', 'e2e', 'fixtures');
  const child = spawn(process.execPath, ['backend/farming-app-cli.cjs'], {
    cwd: path.join(__dirname, '..', '..'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port),
      FARMING_BASE_PATH: '/farming',
      FARMING_CONFIG_DIR: configDir,
      FARMING_DISABLE_AUTH: '1',
      FARMING_RUN_SERVER: '1',
      FARMING_E2E_FAKE_EXECUTABLES: '1',
      FARMING_TELEMETRY_DISABLED: '1',
      NODE_ENV: 'test',
      PATH: `${fixtureBinDir}${path.delimiter}${process.env.PATH || ''}`,
    },
  });

  let output = '';
  child.stdout.on('data', chunk => {
    output += chunk.toString('utf8');
  });
  child.stderr.on('data', chunk => {
    output += chunk.toString('utf8');
  });
  return { child, outputText: () => output };
}

async function stopServer(configDir: string, child: ReturnType<typeof spawn> | null) {
  try {
    execFileSync(process.execPath, ['backend/farming-app-cli.cjs', 'stop', '--config-dir', configDir], {
      cwd: path.join(__dirname, '..', '..'),
      stdio: 'pipe',
      timeout: 15000,
    });
  } catch {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
  if (child && child.exitCode === null && child.signalCode === null) {
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      delay(5000),
    ]);
  }
}

async function fetchJson(baseUrl: string, pathname: string, options: Parameters<typeof fetch>[1] = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

async function listProjects(baseUrl: string): Promise<string[]> {
  const { response, body } = await fetchJson(baseUrl, '/api/settings');
  assert.strictEqual(response.status, 200);
  return body.settings?.projectWorkspaces || [];
}

async function deleteAgentAndWait(baseUrl: string, agentId: string, query = 'recordHistory=0') {
  const result = await fetchJson(baseUrl, `/api/control/agents/${encodeURIComponent(agentId)}?${query}`, {
    method: 'DELETE',
  });
  assert([200, 202].includes(result.response.status), `expected 200/202, got ${result.response.status}: ${JSON.stringify(result.body)}`);
  await waitFor(async () => {
    const listed = await fetchJson(baseUrl, '/api/control/agents');
    return listed.response.status === 200
      && Array.isArray(listed.body.agents)
      && !listed.body.agents.some((agent: { id: string }) => agent.id === agentId);
  }, `agent ${agentId} deletion`);
  return result;
}

async function run() {
  const canonicalTmp = fs.realpathSync(os.tmpdir());
  const testRoot = fs.mkdtempSync(path.join(canonicalTmp, 'farming-ephemeral-cleanup-'));
  const homeRoot = fs.mkdtempSync(path.join(os.homedir(), '.farming-ephemeral-cleanup-home-'));
  const configDir = path.join(testRoot, 'config');
  const ephemeralLane = path.join(testRoot, 'lane-ephemeral');
  const sharedLane = path.join(testRoot, 'lane-shared');
  const promotedLane = path.join(testRoot, 'lane-promoted');
  const explicitRemoveLane = path.join(homeRoot, 'lane-explicit-remove');
  const permanentProject = path.join(homeRoot, 'permanent-project');
  const missingTempProject = path.join(testRoot, 'lane-missing-temp');
  const missingPermanentProject = path.join(homeRoot, 'missing-permanent-project');

  for (const dir of [configDir, ephemeralLane, sharedLane, promotedLane, explicitRemoveLane, permanentProject, missingTempProject]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let serverHandle: ReturnType<typeof startServerProcess> | null = null;
  try {
    let port = await freePort();
    let baseUrl = `http://127.0.0.1:${port}/farming`;
    serverHandle = startServerProcess({ port, configDir });
    await waitFor(
      () => fetch(`${baseUrl}/api/control/agents`).then(res => res.ok).catch(() => false),
      'initial server readiness',
    );

    // 1. Pre-mount permanent Project; ephemeral Agent must not remove it.
    const mountPerm = await fetchJson(baseUrl, '/api/projects/mount', {
      method: 'POST',
      body: JSON.stringify({ workspace: permanentProject }),
    });
    assert.strictEqual(mountPerm.response.status, 200);
    const permAgent = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: permanentProject, ephemeralProject: true }),
    });
    assert.strictEqual(permAgent.response.status, 201);
    await deleteAgentAndWait(baseUrl, permAgent.body.agentId);
    assert((await listProjects(baseUrl)).includes(permanentProject), 'pre-existing permanent Project must remain mounted');

    // 2. Fresh ephemeral Project auto-removes when its sole Agent is deleted.
    const ephAgent = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: ephemeralLane, ephemeralProject: true }),
    });
    assert.strictEqual(ephAgent.response.status, 201);
    assert((await listProjects(baseUrl)).includes(ephemeralLane));
    await deleteAgentAndWait(baseUrl, ephAgent.body.agentId);
    await waitFor(async () => !(await listProjects(baseUrl)).includes(ephemeralLane), 'ephemeral Project auto-removal');

    // 3. Shared ephemeral Project stays mounted until its last active Agent exits.
    const shared1 = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: sharedLane, ephemeralProject: true }),
    });
    const shared2 = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: sharedLane, ephemeralProject: true }),
    });
    assert.strictEqual(shared1.response.status, 201);
    assert.strictEqual(shared2.response.status, 201);
    await deleteAgentAndWait(baseUrl, shared1.body.agentId);
    assert((await listProjects(baseUrl)).includes(sharedLane), 'shared ephemeral Project must remain while a sibling Agent is active');
    await deleteAgentAndWait(baseUrl, shared2.body.agentId);
    await waitFor(async () => !(await listProjects(baseUrl)).includes(sharedLane), 'shared ephemeral Project auto-removal');

    // 4. Pinning promotes an ephemeral Project so archiving/deleting its Agent retains it.
    const promotedAgent = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: promotedLane, ephemeralProject: true }),
    });
    assert.strictEqual(promotedAgent.response.status, 201);
    const pinRes = await fetchJson(baseUrl, '/api/projects/pin', {
      method: 'POST',
      body: JSON.stringify({ workspace: promotedLane, pinned: true }),
    });
    assert.strictEqual(pinRes.response.status, 200);
    const invalidRemove = await fetchJson(baseUrl, `/api/control/agents/${encodeURIComponent(promotedAgent.body.agentId)}?removeProject=banana`, {
      method: 'DELETE',
    });
    assert.strictEqual(invalidRemove.response.status, 400);
    await deleteAgentAndWait(baseUrl, promotedAgent.body.agentId, 'recordHistory=0&removeProject=1');
    assert((await listProjects(baseUrl)).includes(promotedLane), 'pinned Project must not remove even with explicit removeProject=1');

    // 5. Explicit ?removeProject=1 removes a non-ephemeral Project once its last Agent exits.
    const exp1 = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: explicitRemoveLane }),
    });
    const exp2 = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: explicitRemoveLane }),
    });
    assert.strictEqual(exp1.response.status, 201);
    assert.strictEqual(exp2.response.status, 201);
    // Atomic server-side requireIdle check rejects removal while an Agent is active, including via symlink alias.
    const aliasPath = path.join(testRoot, 'explicit-remove-symlink');
    fs.symlinkSync(explicitRemoveLane, aliasPath);
    const busyRemove = await fetchJson(baseUrl, '/api/projects/remove', {
      method: 'POST',
      body: JSON.stringify({ workspace: aliasPath, requireIdle: true }),
    });
    assert.strictEqual(busyRemove.response.status, 409, `expected 409 for active project removal, got ${busyRemove.response.status}`);
    assert((await listProjects(baseUrl)).includes(explicitRemoveLane), 'active Project must remain mounted after 409');
    await deleteAgentAndWait(baseUrl, exp1.body.agentId, 'recordHistory=0&removeProject=1');
    assert((await listProjects(baseUrl)).includes(explicitRemoveLane), 'explicit removeProject must not remove while another Agent is active');
    await deleteAgentAndWait(baseUrl, exp2.body.agentId, 'recordHistory=0&removeProject=1');
    await waitFor(async () => !(await listProjects(baseUrl)).includes(explicitRemoveLane), 'explicit removeProject removal');

    // 6. Deleted temporary Project (even without ephemeralProject) is pruned on restart,
    //    while a missing non-temporary Project is preserved.
    const missingTempAgent = await fetchJson(baseUrl, '/api/control/agents', {
      method: 'POST',
      body: JSON.stringify({ command: 'bash', workspace: missingTempProject }),
    });
    assert.strictEqual(missingTempAgent.response.status, 201);
    await deleteAgentAndWait(baseUrl, missingTempAgent.body.agentId);
    assert((await listProjects(baseUrl)).includes(missingTempProject), 'existing temp Project without ephemeral flag stays while directory exists');

    await stopServer(configDir, serverHandle.child);
    serverHandle = null;

    // Delete the temporary directory and inject a missing non-temp project into settings.json.
    fs.rmSync(missingTempProject, { recursive: true, force: true });
    const settingsPath = path.join(configDir, 'settings.json');
    const persisted = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    persisted.projectWorkspaces = [missingPermanentProject, ...(persisted.projectWorkspaces || [])];
    fs.writeFileSync(settingsPath, `${JSON.stringify(persisted, null, 2)}\n`);

    port = await freePort();
    baseUrl = `http://127.0.0.1:${port}/farming`;
    serverHandle = startServerProcess({ port, configDir });
    await waitFor(
      () => fetch(`${baseUrl}/api/control/agents`).then(res => res.ok).catch(() => false),
      'restarted server readiness',
    );
    await waitFor(async () => {
      const projects = await listProjects(baseUrl);
      return !projects.includes(missingTempProject);
    }, 'startup pruning of missing temporary Project');
    const projectsAfterRestart = await listProjects(baseUrl);
    assert.strictEqual(projectsAfterRestart.includes(missingTempProject), false, 'deleted temporary Project should be pruned on startup recovery');
    assert.strictEqual(projectsAfterRestart.includes(missingPermanentProject), true, 'missing non-temporary Project must be preserved');
    assert.strictEqual(projectsAfterRestart.includes(permanentProject), true);

    console.log('✓ Ephemeral and deleted temporary Projects auto-clean while preserving permanent Projects');
  } finally {
    await stopServer(configDir, serverHandle ? serverHandle.child : null);
    fs.rmSync(testRoot, { recursive: true, force: true });
    fs.rmSync(homeRoot, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
