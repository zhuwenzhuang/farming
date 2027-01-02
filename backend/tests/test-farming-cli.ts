const assert = require('assert');
const http = require('http');
const { bearerAuthorizationHeader } = require('../auth.cjs');
const {
  farmingCapabilities,
  formatCapabilities,
  normalizeBaseUrl,
  parseArgs,
  formatAgent,
  request,
  run,
} = require('../farming-cli.cjs');

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function test() {
  const previousDisableAuth = process.env.FARMING_DISABLE_AUTH;
  delete process.env.FARMING_DISABLE_AUTH;

  process.env.FARMING_AGENT_ID = 'agent-main';
  process.env.FARMING_CONTROL_URL = 'http://127.0.0.1:3000/farming/';

  const spawn = parseArgs([
    'spawn',
    '--workspace',
    '/repo',
    '--task',
    'Inspect optimizer bugs',
    '--',
    'claude',
    '--model',
    'sonnet',
  ]);

  assert.strictEqual(spawn.command, 'spawn');
  assert.strictEqual(spawn.options.workspace, '/repo');
  assert.strictEqual(spawn.options.task, 'Inspect optimizer bugs');
  assert.strictEqual(spawn.options.parent, 'agent-main');
  assert.strictEqual(spawn.options.dangerouslySkipPermissions, undefined);
  assert.strictEqual(spawn.options.ephemeralProject, false);
  assert.strictEqual(spawn.options.childCommand, 'claude --model sonnet');

  const dangerousSpawn = parseArgs([
    'spawn',
    '--dangerously-skip-permissions',
    '--task',
    'Run full access child',
    '--',
    'agy',
  ]);
  assert.strictEqual(dangerousSpawn.command, 'spawn');
  assert.strictEqual(dangerousSpawn.options.dangerouslySkipPermissions, true);
  assert.strictEqual(dangerousSpawn.options.childCommand, 'agy');

  assert.strictEqual(
    parseArgs(['spawn', '--icon', 'provider', '--task', 'Check icon', '--', 'codex']).options.icon,
    'provider',
  );
  assert.strictEqual(
    parseArgs(['spawn', '--icon', 'auto', '--task', 'Check auto', '--', 'codex']).options.icon,
    'auto',
  );
  assert.strictEqual(
    parseArgs(['spawn', '--icon', '🔍', '--task', 'Check emoji', '--', 'codex']).options.icon,
    '🔍',
  );
  assert.strictEqual(
    parseArgs(['spawn', '--icon=👩🏽‍💻', '--task', 'Check combined emoji', '--', 'codex']).options.icon,
    '👩🏽‍💻',
  );
  assert.strictEqual(
    parseArgs(['spawn', '--icon', '🛠', '--task', 'Check bare pictograph', '--', 'codex']).options.icon,
    '🛠',
  );
  for (const invalidIcon of ['abc', '1', '<svg>', '<b>🔍</b>', '🔍🔥', '🔍a', '©', '🔍\uFE0E', '🔍\u200B', '🔍\u200D🔥', '   ']) {
    assert.throws(
      () => parseArgs(['spawn', '--icon', invalidIcon, '--task', 'Invalid', '--', 'codex']),
      /Invalid --icon/,
      `should reject invalid --icon ${JSON.stringify(invalidIcon)}`,
    );
  }

  const ephemeralSpawn = parseArgs([
    'spawn',
    '--workspace',
    '/tmp/release-lane',
    '--ephemeral-project',
    '--',
    'codex',
  ]);
  assert.strictEqual(ephemeralSpawn.command, 'spawn');
  assert.strictEqual(ephemeralSpawn.options.ephemeralProject, true);
  assert.strictEqual(ephemeralSpawn.options.workspace, '/tmp/release-lane');

  assert.deepStrictEqual(parseArgs(['kill', 'agent-1']), {
    command: 'kill',
    options: { agentId: 'agent-1', removeProject: false },
  });
  assert.deepStrictEqual(parseArgs(['kill', 'agent-1', '--remove-project']), {
    command: 'kill',
    options: { agentId: 'agent-1', removeProject: true },
  });
  assert.deepStrictEqual(parseArgs(['project', 'remove', '/tmp/release-lane', '--json']), {
    command: 'project-remove',
    options: { workspace: '/tmp/release-lane', json: true },
  });
  assert.throws(() => parseArgs(['project', 'remove']), /requires a workspace path/);
  assert.throws(() => parseArgs(['project', 'unknown']), /Unknown project subcommand/);

  assert.deepStrictEqual(parseArgs(['spawn', '--help']), { command: 'help' });
  assert.deepStrictEqual(parseArgs(['spawn', '-h']), { command: 'help' });
  assert.deepStrictEqual(
    parseArgs(['spawn', '--workspace', '/repo', '--help']),
    { command: 'help' },
  );
  const spawnChildHelp = parseArgs(['spawn', '--', 'qodercli', '--help']);
  assert.strictEqual(spawnChildHelp.command, 'spawn');
  assert.strictEqual(spawnChildHelp.options.childCommand, 'qodercli --help');

  // Arguments that carry whitespace or quotes survive the CLI → API →
  // parseCommand round trip with their boundaries intact.
  const { parseCommand } = require('../cli-agents.cjs');
  const spawnWithSpaces = parseArgs([
    'spawn', '--', 'grep', 'foo bar', 'file.txt',
  ]);
  assert.deepStrictEqual(
    parseCommand(spawnWithSpaces.options.childCommand),
    ['grep', 'foo bar', 'file.txt'],
  );
  const spawnWithQuote = parseArgs([
    'spawn', '--', 'echo', 'it\'s a "test"',
  ]);
  assert.deepStrictEqual(
    parseCommand(spawnWithQuote.options.childCommand),
    ['echo', 'it\'s a "test"'],
  );
  // Empty string arguments are preserved.
  const spawnWithEmpty = parseArgs(['spawn', '--', 'printf', '%s', '']);
  assert.deepStrictEqual(
    parseCommand(spawnWithEmpty.options.childCommand),
    ['printf', '%s', ''],
  );
  // Backslashes inside arguments are preserved literally.
  const spawnWithBackslash = parseArgs(['spawn', '--', 'printf', '%s', 'a\\b']);
  assert.deepStrictEqual(
    parseCommand(spawnWithBackslash.options.childCommand),
    ['printf', '%s', 'a\\b'],
  );
  // An empty executable is rejected at the CLI boundary.
  assert.throws(
    () => parseArgs(['spawn', '--', '']),
    /non-empty executable/,
  );
  // A whitespace-only executable is also rejected.
  assert.throws(
    () => parseArgs(['spawn', '--', '   ']),
    /non-empty executable/,
  );
  // resolveLaunchCommand also rejects an empty program server-side.
  const { resolveLaunchCommand } = require('../cli-agents.cjs');
  assert.throws(
    () => resolveLaunchCommand("''"),
    /non-empty executable/,
  );
  assert.throws(
    () => resolveLaunchCommand("'   '"),
    /non-empty executable/,
  );

  const list = parseArgs(['list', '--json', '--parent', 'agent-main']);
  assert.deepStrictEqual(list, {
    command: 'list',
    options: {
      json: true,
      parent: 'agent-main',
    },
  });

  assert.deepStrictEqual(parseArgs(['skills']), { command: 'skills' });
  assert.deepStrictEqual(parseArgs(['capabilities', '--json']), {
    command: 'capabilities',
    options: { json: true },
  });
  for (const command of ['skills', 'capabilities', 'list', 'output', 'send', 'title', 'kill', 'project', 'children', 'parent']) {
    assert.deepStrictEqual(parseArgs([command, '--help']), { command: 'help' });
  }
  assert.deepStrictEqual(parseArgs(['parent', 'report', '--help']), { command: 'help' });
  assert.deepStrictEqual(parseArgs(['parent', 'report', '--', '--flag-like', 'progress']), {
    command: 'parent',
    args: ['report', '--', '--flag-like', 'progress'],
  });
  const browserCapabilities = farmingCapabilities({
    enabled: true,
    available: true,
  });
  const formattedBrowserCapabilities = formatCapabilities(browserCapabilities);
  assert.match(formattedBrowserCapabilities, /browser: available/);
  assert.match(formattedBrowserCapabilities, /Default browser path/);
  assert.match(formattedBrowserCapabilities, /farming browser help workflow/);
  assert.throws(() => parseArgs(['memory', 'report']), /Unknown command: memory/);
  assert.throws(() => parseArgs(['memory', '--help']), /Unknown command: memory/);

  const send = parseArgs(['send', 'agent-child', 'run', 'tests']);
  assert.deepStrictEqual(send, {
    command: 'send',
    options: {
      agentId: 'agent-child',
      input: 'run tests\r',
    },
  });
  assert.deepStrictEqual(parseArgs(['title', 'Fix', 'ACP', 'titles']), {
    command: 'title',
    options: { title: 'Fix ACP titles' },
  });
  assert.throws(() => parseArgs(['title']), /requires a concise title/);

  assert.strictEqual(
    normalizeBaseUrl(),
    'http://127.0.0.1:3000/farming'
  );

  assert.strictEqual(
    formatAgent({
      id: 'agent-child',
      command: 'claude',
      status: 'running',
      cwd: '/repo',
      parentAgentId: 'agent-main',
      task: 'Inspect',
    }),
    '- agent-child | claude | running | /repo | parent: agent-main | task: Inspect'
  );

  let titleRequest = null;
  const titleServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      titleRequest = {
        method: req.method,
        path: req.url,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ adaptiveTitle: 'Fix ACP titles' }));
    });
  });
  const titlePort = await listen(titleServer);
  const previousControlUrl = process.env.FARMING_CONTROL_URL;
  const previousTitleDisableAuth = process.env.FARMING_DISABLE_AUTH;
  process.env.FARMING_CONTROL_URL = `http://127.0.0.1:${titlePort}`;
  process.env.FARMING_DISABLE_AUTH = '1';
  let titleOutput = '';
  try {
    await run(['title', 'Fix', 'ACP', 'titles'], {
      stdout: { write(chunk) { titleOutput += chunk; } },
    });
    assert.deepStrictEqual(titleRequest, {
      method: 'POST',
      path: '/api/control/agents/agent-main/title',
      body: { title: 'Fix ACP titles' },
    });
    assert.strictEqual(titleOutput, 'Title updated: Fix ACP titles\n');
  } finally {
    titleServer.close();
    if (previousControlUrl === undefined) delete process.env.FARMING_CONTROL_URL;
    else process.env.FARMING_CONTROL_URL = previousControlUrl;
    if (previousTitleDisableAuth === undefined) delete process.env.FARMING_DISABLE_AUTH;
    else process.env.FARMING_DISABLE_AUTH = previousTitleDisableAuth;
  }

  let skillsOutput = '';
  await run(['skills'], {
    stdout: {
      write(chunk) {
        skillsOutput += chunk;
      },
    },
  });
  assert(skillsOutput.includes('Farming Main Agent Skills'));
  assert(skillsOutput.includes('farming spawn'));
  assert(skillsOutput.includes('牧场除虫计划'));
  assert(skillsOutput.includes('明确模块间协议'));
  assert(!skillsOutput.includes('farming memory report'));

  let authorizationHeader = null;
  let authenticatedCookieHeader = null;
  const encodedServer = http.createServer((req, res) => {
    authorizationHeader = req.headers.authorization || '';
    authenticatedCookieHeader = req.headers.cookie || '';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  const encodedPort = await listen(encodedServer);
  try {
    assert.strictEqual(
      await request('/api/control/agents', {
        baseUrl: `http://127.0.0.1:${encodedPort}`,
        token: '春山-秋水-云月-松风-星河-春夏秋冬',
      }).then(data => data.ok),
      true
    );
    assert.strictEqual(
      authorizationHeader,
      bearerAuthorizationHeader('春山-秋水-云月-松风-星河-春夏秋冬'),
      'control calls should transport UTF-8 tokens through a standard Bearer header'
    );
    assert.strictEqual(authenticatedCookieHeader, '', 'machine control calls should not depend on legacy cookies');
  } finally {
    encodedServer.close();
  }

  process.env.FARMING_DISABLE_AUTH = '1';
  let cookieHeader = null;
  let disabledAuthorizationHeader = null;
  const server = http.createServer((req, res) => {
    cookieHeader = req.headers.cookie || '';
    disabledAuthorizationHeader = req.headers.authorization || '';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(server);
  try {
    assert.strictEqual(await request('/api/control/agents', { baseUrl: `http://127.0.0.1:${port}` }).then(data => data.ok), true);
    assert.strictEqual(cookieHeader, '', 'disabled auth control calls should not require or send a token cookie');
    assert.strictEqual(disabledAuthorizationHeader, '', 'disabled auth control calls should not send Bearer credentials');
  } finally {
    server.close();
    if (previousDisableAuth === undefined) {
      delete process.env.FARMING_DISABLE_AUTH;
    } else {
      process.env.FARMING_DISABLE_AUTH = previousDisableAuth;
    }
  }

  let lastControlRequests = [];
  let activeAgentsForRemove = [];
  const lifecycleServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      lastControlRequests.push({
        method: req.method,
        path: req.url,
        body: raw ? JSON.parse(raw) : null,
      });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/control/agents' && req.method === 'POST') {
        res.end(JSON.stringify({ agentId: 'agent-ephemeral' }));
      } else if (req.url === '/api/control/agents' && req.method === 'GET') {
        res.end(JSON.stringify({ agents: activeAgentsForRemove }));
      } else if (req.url === '/api/projects/remove') {
        res.end(JSON.stringify({ workspace: '/tmp/release-lane', removed: true, projectWorkspaces: [] }));
      } else {
        res.end(JSON.stringify({ success: true, projectRemoved: true, projectCleanup: 'removed' }));
      }
    });
  });
  const lifecyclePort = await listen(lifecycleServer);
  const prevUrl = process.env.FARMING_CONTROL_URL;
  process.env.FARMING_CONTROL_URL = `http://127.0.0.1:${lifecyclePort}`;
  process.env.FARMING_DISABLE_AUTH = '1';
  let lifecycleOut = '';
  try {
    const io = { stdout: { write(chunk) { lifecycleOut += chunk; } } };
    await run(['output', 'child', '--json'], io);
    assert.strictEqual(lastControlRequests[0].path, '/api/control/agents/child/output?tail=4000&json=1');
    for (const action of ['mark-read', 'archive']) {
      assert.throws(() => parseArgs([action, 'child', '--through', '-1']), /attentionSeq/);
      await run([action, 'child', '--through', '8'], io);
      assert.deepStrictEqual(lastControlRequests.at(-1), {
        method: 'POST', path: '/api/control/agents/child/' + action,
        body: { parentAgentId: 'agent-main', through: 8 },
      });
    }
    lastControlRequests = [];
    await run(['spawn', '--workspace', '/tmp/release-lane', '--ephemeral-project', '--', 'bash'], io);
    await run(['spawn', '--workspace', '/tmp/release-lane', '--dangerously-skip-permissions', '--independent', '--', 'agy'], io);
    await assert.rejects(
      () => run(['spawn', '--workspace', '/tmp/release-lane', '--icon', '🔍', '--independent', '--', 'agy'], io),
      /only supported for delegated Chat children/,
    );
    await run(['kill', 'agent-ephemeral', '--remove-project'], io);
    await run(['project', 'remove', '/tmp/release-lane'], io);
    assert.strictEqual(lastControlRequests[0].method, 'POST');
    assert.strictEqual(lastControlRequests[0].path, '/api/control/agents');
    assert.strictEqual(lastControlRequests[0].body.ephemeralProject, true);
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(lastControlRequests[0].body, 'dangerouslySkipPermissions'),
      false,
      'omitting --dangerously-skip-permissions must not send dangerouslySkipPermissions: false',
    );
    assert.strictEqual(lastControlRequests[1].method, 'POST');
    assert.strictEqual(lastControlRequests[1].path, '/api/control/agents');
    assert.strictEqual(lastControlRequests[1].body.dangerouslySkipPermissions, true);
    assert.strictEqual(lastControlRequests[2].method, 'DELETE');
    assert.strictEqual(lastControlRequests[2].path, '/api/control/agents/agent-ephemeral?removeProject=1');
    assert.strictEqual(lastControlRequests[3].method, 'GET');
    assert.strictEqual(lastControlRequests[3].path, '/api/control/agents');
    assert.strictEqual(lastControlRequests[4].method, 'POST');
    assert.strictEqual(lastControlRequests[4].path, '/api/projects/remove');
    assert.deepStrictEqual(lastControlRequests[4].body, { workspace: '/tmp/release-lane', requireIdle: true });
    assert(lifecycleOut.includes('Killed (project removed)'));
    assert(lifecycleOut.includes('Removed project /tmp/release-lane'));

    const prevRuntime = process.env.FARMING_AGENT_RUNTIME;
    const prevCommToken = process.env.FARMING_COMMUNICATION_TOKEN;
    process.env.FARMING_AGENT_RUNTIME = 'chat';
    process.env.FARMING_COMMUNICATION_TOKEN = 'ada_test_token';
    try {
      lastControlRequests = [];
      await run(['spawn', '--id', 'child-default', '--title', 'Check defaults', '--task', 'Run checks', '--', 'agy'], io);
      await run([
        'spawn', '--id', 'child-skip', '--title', 'Check skip', '--task', 'Run checks',
        '--dangerously-skip-permissions', '--', 'agy',
      ], io);
      await run(['spawn', '--id', 'child-provider', '--title', 'Check provider icon', '--icon', 'provider', '--task', 'Run checks'], io);
      await run(['spawn', '--id', 'child-emoji', '--title', 'Check emoji icon', '--icon', '👩🏽‍💻', '--task', 'Run checks'], io);
      await run(['spawn', '--id', 'child-auto', '--title', 'Check auto icon', '--icon', 'auto', '--task', 'Run checks'], io);
      assert.strictEqual(lastControlRequests[0].path, '/api/control/children');
      assert.strictEqual(
        Object.prototype.hasOwnProperty.call(lastControlRequests[0].body, 'dangerouslySkipPermissions'),
        false,
        'managed Chat spawn without --dangerously-skip-permissions must omit dangerouslySkipPermissions',
      );
      assert.strictEqual(
        Object.prototype.hasOwnProperty.call(lastControlRequests[0].body, 'icon'),
        false,
        'managed Chat spawn without --icon must omit icon',
      );
      assert.strictEqual(lastControlRequests[1].path, '/api/control/children');
      assert.strictEqual(lastControlRequests[1].body.dangerouslySkipPermissions, true);
      assert.strictEqual(lastControlRequests[2].body.icon, 'provider');
      assert.strictEqual(lastControlRequests[3].body.icon, '👩🏽‍💻');
      assert.strictEqual(lastControlRequests[4].body.icon, 'auto');

      lastControlRequests = [];
      await run(['parent', 'report', '--', '--step=1', 'compiled', 'ok'], io);
      assert.deepStrictEqual(lastControlRequests[0], {
        method: 'POST',
        path: '/api/control/children',
        body: { agentId: 'agent-main', action: 'report', text: '--step=1 compiled ok' },
      });
      await assert.rejects(() => run(['parent', 'report', '--'], io), /Expected report text/);
      await assert.rejects(() => run(['parent', 'ask', '--', 'hi'], io), /farming parent --help/);

      let helpOut = '';
      await run(['parent', '--help'], { stdout: { write(chunk) { helpOut += chunk; } } });
      assert(helpOut.includes('farming parent report -- <text...>'));
      assert(helpOut.includes('--icon <provider|auto|emoji>'));
    } finally {
      if (prevRuntime === undefined) delete process.env.FARMING_AGENT_RUNTIME;
      else process.env.FARMING_AGENT_RUNTIME = prevRuntime;
      if (prevCommToken === undefined) delete process.env.FARMING_COMMUNICATION_TOKEN;
      else process.env.FARMING_COMMUNICATION_TOKEN = prevCommToken;
    }

    activeAgentsForRemove = [{ id: 'agent-busy', archived: false, projectWorkspace: '/tmp/release-lane' }];
    await assert.rejects(
      () => run(['project', 'remove', '/tmp/release-lane'], io),
      /still has active Agent agent-busy/,
    );
    activeAgentsForRemove = [];

    process.env.FARMING_CONTROL_URL = 'https://remote.example.test/farming';
    await assert.rejects(
      () => run(['project', 'remove', '.'], io),
      /requires an absolute workspace path/,
    );
  } finally {
    lifecycleServer.close();
    if (prevUrl === undefined) delete process.env.FARMING_CONTROL_URL;
    else process.env.FARMING_CONTROL_URL = prevUrl;
  }

  console.log('✓ Farming CLI parses lifecycle commands');
}

test().catch((error) => {
  console.error(error);
  process.exit(1);
});
