const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AgentManager } = require('../agent-manager.cjs');
const {
  ensureFarmingAgentBootstrapFile,
  renderFarmingAgentBootstrap,
} = require('../farming-agent-bootstrap.cjs');

async function run() {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-control-env-'));
  const farmingDir = path.join(fixture, 'config');
  const workspace = path.join(fixture, 'workspace');
  const managers: Array<{ dispose(): Promise<void> }> = [];
  const mainWorkspace = path.join(workspace, '.farming');
  fs.mkdirSync(farmingDir, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  const canonicalWorkspace = fs.realpathSync(workspace);
  const startupPromptFile = ensureFarmingAgentBootstrapFile(farmingDir);
  const farmingSystemPrompt = renderFarmingAgentBootstrap();

  const captured = [];
  let modelProxyUrl = 'http://proxy.example:8080';
  const previousLdLibraryPath = process.env.LD_LIBRARY_PATH;
  const previousNodeOptions = process.env.NODE_OPTIONS;
  process.env.LD_LIBRARY_PATH = '/server/runtime-libraries';
  process.env.NODE_OPTIONS = '--max-old-space-size=99999';
  const manager = new AgentManager({
    farmingDir,
    getAgentHome(provider, id) {
      return provider === 'agy' && id === 'work' ? { id, path: workspace, modelProxyUrl } : null;
    },
    getWorkspace() {
      return farmingDir;
    },
    getHeartbeatInterval() {
      return 1000;
    },
    getCodingAgentEngine() {
      return 'local';
    },
    getVtBaseUrl() {
      return 'http://localhost:4020';
    },
    getDangerouslySkipAgentPermissionsByDefault() {
      return false;
    },
  }, {
    controlUrl: 'http://127.0.0.1:3000/farming',
    tokenFile: path.join(farmingDir, '.session-token'),
    cliBinDir: '/repo/bin',
    agentShellEnvProvider() {
      return {
        PATH: '/shell/bin',
        CLAUDE_CONFIG_DIR: '/other-instance/claude',
        CODEX_HOME: '/other-instance/codex',
        FARMING_AGENT_ID: 'other-agent',
        FARMING_CONFIG_DIR: '/other-instance/config',
        FARMING_DISABLE_AUTH: '1',
        FARMING_PARENT_AGENT_ID: 'other-parent',
        FARMING_TOKEN: 'other-token',
        FARMING_TOKEN_FILE: '/other-instance/token-file',
        OPENCODE_CONFIG_DIR: '/other-instance/opencode',
        OPENTUI_NOTIFICATION_PROTOCOL: 'osc0',
        QODER_CONFIG_DIR: '/other-instance/qoder',
        QWEN_HOME: '/other-instance/qwen',
      };
    },
    skipExecutablePreflight: true,
  });

  managers.push(manager);
  manager.engineBridge.resolve = () => ({
    engineName: 'local',
    engine: {
      async createSession(options) {
        captured.push(options);
      },
    },
    spec: { category: 'coding' },
  });
  manager.sendInput = async () => {};

  try {
    const agy = {
      category: 'coding', command: 'agy', providerHomeId: 'work', providerHomePath: workspace,
    };
    const other = await manager.buildAgentEnv('other-home', { ...agy, providerHomeId: 'default' });
    const terminal = await manager.buildAgentEnv('agy-terminal', agy);
    assert.strictEqual(terminal.AGY_LLM_GATEWAY_PROXY_URL, modelProxyUrl);
    modelProxyUrl = 'https://second.example:8443';
    const chat = await manager.buildAgentEnv('agy-chat', { ...agy, agentRuntimeMode: 'acp' });
    assert.strictEqual(chat.AGY_LLM_GATEWAY_PROXY_URL, modelProxyUrl);
    assert.strictEqual(terminal.AGY_LLM_GATEWAY_PROXY_URL, 'http://proxy.example:8080');
    for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy']) {
      assert.strictEqual(chat[name], other[name]);
      assert.strictEqual(terminal[name], other[name]);
    }
    assert.notStrictEqual(other.AGY_LLM_GATEWAY_PROXY_URL, modelProxyUrl);
    const stale = await manager.buildAgentEnv('stale-home', { ...agy, providerHomePath: farmingDir });
    assert.strictEqual(stale.AGY_LLM_GATEWAY_PROXY_URL, other.AGY_LLM_GATEWAY_PROXY_URL);
    modelProxyUrl = '';
    const cleared = await manager.buildAgentEnv('cleared', agy);
    assert.strictEqual(cleared.AGY_LLM_GATEWAY_PROXY_URL, other.AGY_LLM_GATEWAY_PROXY_URL);

    const parentId = await startAgent(manager, 'claude', workspace, {
      wantsMain: true,
      source: 'ui',
    });

    const childId = await startAgent(manager, 'claude', null, {
      wantsMain: false,
      parentAgentId: parentId,
      task: 'Inspect optimizer bugs',
      source: 'control-cli',
    });

    assert.strictEqual(captured[0].env.FARMING_AGENT_ID, parentId);
    assert.strictEqual(captured[0].env.FARMING_AGENT_TITLE_TOKEN, undefined);
    assert.strictEqual(captured[0].env.FARMING_BROWSER_TOKEN, undefined);
    assert.strictEqual(captured[0].env.FARMING_COMPUTER_TOKEN, undefined);
    assert.strictEqual(captured[0].env.FARMING_CLI_BIN_DIR, '/repo/bin');
    assert.strictEqual(captured[0].env.FARMING_IS_MAIN_AGENT, '1');
    assert.strictEqual(captured[0].env.FARMING_CONTROL_URL, 'http://127.0.0.1:3000/farming');
    assert.strictEqual(captured[0].env.FARMING_TOKEN_FILE, path.join(farmingDir, '.session-token'));
    assert.strictEqual(captured[0].env.FARMING_TOKEN, undefined);
    assert.strictEqual(captured[0].env.FARMING_DISABLE_AUTH, undefined);
    assert.strictEqual(captured[0].env.CLAUDE_CONFIG_DIR, undefined);
    assert.strictEqual(captured[0].env.CODEX_HOME, undefined);
    assert.strictEqual(captured[0].env.OPENCODE_CONFIG_DIR, undefined);
    assert.strictEqual(captured[0].env.QODER_CONFIG_DIR, undefined);
    assert.strictEqual(captured[0].env.QWEN_HOME, undefined);
    assert.strictEqual(captured[0].env.OPENTUI_NOTIFICATION_PROTOCOL, undefined);
    assert.strictEqual(captured[0].env.FARMING_SKILLS_COMMAND, 'farming skills');
    assert.strictEqual(captured[0].env.FARMING_CAPABILITIES_COMMAND, 'farming capabilities');
    assert.strictEqual(
      captured[0].env.FARMING_STARTUP_PROMPT_FILE,
      path.join(farmingDir, 'farming-agent-bootstrap.md'),
    );
    assert.strictEqual(captured[0].cwd, mainWorkspace);
    assert.strictEqual(captured[0].env.FARMING_MAIN_WORKSPACE, mainWorkspace);
    assert.strictEqual(captured[0].env.FARMING_PROJECT_WORKSPACE, canonicalWorkspace);
    assert.strictEqual(captured[0].env.FARMING_SKILLS_FILE, path.join(mainWorkspace, 'FARMING_MAIN_AGENT_SKILLS.md'));
    assert.strictEqual(captured[0].env.LD_LIBRARY_PATH, undefined);
    assert.strictEqual(captured[0].env.NODE_OPTIONS, undefined);
    assert(captured[0].env.PATH.startsWith(`/repo/bin${path.delimiter}`));
    assert(captured[0].args.includes('--append-system-prompt'));
    assert(captured[0].args.some(arg => String(arg).includes('You are the Farming Main Agent.')));
    assert(
      captured[0].args.some(arg => String(arg).includes(farmingSystemPrompt)),
      'Main Agents must receive the Farming bootstrap alongside their Main Agent context',
    );

    assert.strictEqual(captured[1].cwd, canonicalWorkspace, 'child should inherit canonical parent project workspace by default');
    assert.strictEqual(captured[1].env.FARMING_AGENT_ID, childId);
    assert.strictEqual(captured[1].env.FARMING_AGENT_TITLE_TOKEN, undefined);
    assert.strictEqual(captured[1].env.FARMING_BROWSER_TOKEN, undefined);
    assert.strictEqual(captured[1].env.FARMING_COMPUTER_TOKEN, undefined);
    assert.strictEqual(captured[1].env.FARMING_CLI_BIN_DIR, '/repo/bin');
    assert.deepStrictEqual(
      manager.resolveAgentResourceBinding(childId),
      {
        agentId: childId,
        workspace: canonicalWorkspace,
      },
    );
    const childRecord = manager.agents.get(childId);
    assert(childRecord, 'child Agent record must remain available');
    const originalProjectWorkspace = childRecord.projectWorkspace;
    childRecord.projectWorkspace = farmingDir;
    assert.strictEqual(
      manager.resolveAgentResourceBinding(childId).workspace,
      fs.realpathSync(farmingDir),
      'Agent-name routing must always resolve the current authoritative Project workspace',
    );
    childRecord.projectWorkspace = originalProjectWorkspace;
    assert.strictEqual(captured[1].env.FARMING_PARENT_AGENT_ID, parentId);
    assert.strictEqual(captured[1].env.FARMING_IS_MAIN_AGENT, '0');
    assert.strictEqual(captured[1].env.FARMING_PROJECT_WORKSPACE, canonicalWorkspace);
    assert(captured[1].args.includes(farmingSystemPrompt), 'child Agents must receive the Farming bootstrap too');

    const openCodeEnv = await manager.buildAgentEnv('agent-opencode', {
      wantsMain: false,
      category: 'coding',
      command: 'opencode',
      providerSessionProvider: 'opencode',
      runtimeBinding: { kind: 'terminal' },
    });
    assert.deepStrictEqual(
      JSON.parse(openCodeEnv.OPENCODE_CONFIG_CONTENT).instructions,
      [startupPromptFile],
      'OpenCode must receive the Farming bootstrap through process-local instructions',
    );
    assert.strictEqual(
      openCodeEnv.OPENTUI_NOTIFICATION_PROTOCOL,
      'osc99',
      'OpenCode Terminal should use the notification protocol Farming consumes from its PTY',
    );
    assert.strictEqual(
      fs.readFileSync(startupPromptFile, 'utf8').trim(),
      farmingSystemPrompt,
      'the OpenCode instructions file must contain the same bootstrap as other providers',
    );
    assert(
      farmingSystemPrompt.includes('farming" title "Short task title"'),
      'the shared Terminal and ACP bootstrap must require concise Agent-managed titles',
    );

    const state = manager.getState();
    const child = state.agents.find((agent) => agent.id === childId);
    assert(child, 'child agent should be present in state');
    assert.strictEqual(child.parentAgentId, parentId);
    assert.strictEqual(child.task, 'Inspect optimizer bugs');
    assert.strictEqual(child.source, 'control-cli');

    const disabledAuthManager = new AgentManager({
      farmingDir,
      getWorkspace() {
        return farmingDir;
      },
      getHeartbeatInterval() {
        return 1000;
      },
      getCodingAgentEngine() {
        return 'local';
      },
      getVtBaseUrl() {
        return 'http://localhost:4020';
      },
      getDangerouslySkipAgentPermissionsByDefault() {
        return false;
      },
    }, {
      controlUrl: 'http://127.0.0.1:3000/farming',
      authDisabled: true,
      cliBinDir: '/repo/bin',
      agentShellEnvProvider() {
        return { PATH: '/shell/bin' };
      },
    });
    managers.push(disabledAuthManager);
    const disabledEnv = await disabledAuthManager.buildAgentEnv('agent-disabled', { wantsMain: false });
    assert.strictEqual(disabledEnv.FARMING_DISABLE_AUTH, '1');
    assert.strictEqual(disabledEnv.FARMING_TOKEN_FILE, undefined);

    console.log('✓ AgentManager injects Farming CLI control env and child metadata');
  } finally {
    try {
      await Promise.all(managers.map(instance => instance.dispose()));
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
    if (previousLdLibraryPath === undefined) {
      delete process.env.LD_LIBRARY_PATH;
    } else {
      process.env.LD_LIBRARY_PATH = previousLdLibraryPath;
    }
    if (previousNodeOptions === undefined) {
      delete process.env.NODE_OPTIONS;
    } else {
      process.env.NODE_OPTIONS = previousNodeOptions;
    }
  }
}

function startAgent(manager, command, workspace, options) {
  return new Promise((resolve, reject) => {
    manager.startAgent(command, workspace, (agentId, error) => {
      if (error) {
        reject(new Error(error));
        return;
      }
      resolve(agentId);
    }, options);
  });
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
