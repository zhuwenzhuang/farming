const assert = require('assert');
const { encodeProviderSessionKey } = require('../../shared/provider-session-identity.js');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  ConfigManager,
  DEFAULT_CODE_CONTENT_FONT_SIZE,
  DEFAULT_CRT_CONTENT_FONT_SIZE,
  DEFAULT_CRT_TERMINAL_FONT_SIZE,
  DEFAULT_SEARCH_TIMEOUT_MS,
  MAX_CONTENT_FONT_SIZE,
  MAX_CRT_TERMINAL_FONT_SIZE,
  MIN_CONTENT_FONT_SIZE,
} = require('../config-manager.cjs');
const { listProviderDescriptors } = require('../provider-adapters.cjs');

function run() {
  const previousTimeZone = process.env.TZ;
  process.env.TZ = 'UTC';
  const previousConfigDir = process.env.FARMING_CONFIG_DIR;
  // Workspace history deliberately excludes paths under the operating system's
  // temporary roots. Keep the fixture under the user's home so this contract is
  // exercised identically when the repository itself is checked out in /tmp.
  const tmpRoot = fs.mkdtempSync(path.join(os.homedir(), '.farming-test-config-manager-'));
  const farmingDir = path.join(tmpRoot, '.farming');
  const projectA = path.join(tmpRoot, 'project-a');
  const projectB = path.join(tmpRoot, 'project-b');
  const projectMain = path.join(tmpRoot, 'main-workspace');
  const missingProject = path.join(tmpRoot, 'missing');

  try {
    fs.mkdirSync(projectA, { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    fs.mkdirSync(projectMain, { recursive: true });
    process.env.FARMING_CONFIG_DIR = farmingDir;

    const manager = new ConfigManager();
    manager.init();

    let settings = manager.getSettings();
    assert.strictEqual(settings.workspace, farmingDir);
    assert.strictEqual(settings.lastMainWorkspace, farmingDir);
    assert.deepStrictEqual(settings.workspaceHistory, []);
    assert.deepStrictEqual(settings.projectWorkspaces, []);
    assert.deepStrictEqual(settings.pinnedProjectWorkspaces, []);
    assert.deepStrictEqual(settings.projectNames, {});
    assert.strictEqual(settings.instanceName, os.hostname());
    assert.deepStrictEqual(settings.mainPageSessionKeys, []);
    assert.strictEqual(settings.appearance, 'system');
    assert.strictEqual(settings.language, 'en');
    assert.strictEqual(settings.crtSkinEffectsEnabled, true);
    assert.strictEqual(settings.browserExtensionEnabled, true);
    assert.strictEqual(settings.languageServerEnabled, true);
    assert.strictEqual(settings.browserSource, 'system');
    assert.strictEqual(settings.browserExecutablePath, '');
    manager.updateSettings({
      browserSource: 'external-cdp',
      browserExternalCdpUrl: 'http://127.0.0.1:9333',
    });
    assert.strictEqual(manager.getSettings().browserSource, 'system');
    assert.strictEqual('browserExternalCdpUrl' in manager.getSettings(), false);
    manager.updateSettings({ browserSource: 'invalid' });
    assert.strictEqual(manager.getSettings().browserSource, 'system');
    manager.updateSettings({ browserSource: 'managed' });
    assert.strictEqual(manager.getSettings().browserSource, 'system');
    manager.updateSettings({ browserSource: 'isolated' });
    assert.strictEqual(manager.getSettings().browserSource, 'isolated');
    manager.updateSettings({ browserExtensionEnabled: true });
    assert.strictEqual(manager.getSettings().browserExtensionEnabled, true);
    assert.strictEqual(
      manager.getSettings().computerExtensionEnabled,
      true,
      'an enabled isolated Browser must expose its owning Computer Resource',
    );
    manager.updateSettings({ computerExtensionEnabled: false });
    assert.strictEqual(
      manager.getSettings().computerExtensionEnabled,
      true,
      'the owning Computer cannot be hidden while isolated Browser is enabled',
    );
    manager.updateSettings({ browserExtensionEnabled: false });
    assert.strictEqual(manager.getSettings().browserExtensionEnabled, false);
    manager.updateSettings({ languageServerEnabled: false });
    assert.strictEqual(manager.getSettings().languageServerEnabled, false);
    manager.updateSettings({ languageServerEnabled: true });
    assert.strictEqual(manager.getSettings().languageServerEnabled, true);
    manager.updateSettings({ computerExtensionEnabled: false });
    assert.strictEqual(manager.getSettings().computerExtensionEnabled, false);
    manager.updateSettings({ browserSource: 'extension' });
    assert.strictEqual(manager.getSettings().browserSource, 'extension');
    manager.updateSettings({ browserSource: 'desktop' });
    assert.strictEqual(manager.getSettings().browserSource, 'desktop');
    assert.strictEqual(
      fs
        .readFileSync(path.join(farmingDir, 'farming-agent-bootstrap.md'), 'utf8')
        .includes('"$FARMING_CLI_BIN_DIR/farming" capabilities'),
      true,
    );
    assert.strictEqual(settings.crtDynamicHeatEnabled, false);
    assert.strictEqual(settings.stickyTurnPromptEnabled, true);
    assert.strictEqual(settings.codeContentFontSize, DEFAULT_CODE_CONTENT_FONT_SIZE);
    assert.strictEqual(settings.crtContentFontSize, DEFAULT_CRT_CONTENT_FONT_SIZE);
    assert.strictEqual(DEFAULT_CRT_TERMINAL_FONT_SIZE, 15);
    assert.strictEqual(settings.crtTerminalFontSize, DEFAULT_CRT_TERMINAL_FONT_SIZE);
    assert.strictEqual(settings.defaultLaunchAgent, 'codex');
    assert.strictEqual(settings.agentLaunchProfiles.codex.approvalMode, 'approve');
    assert.strictEqual(settings.agentLaunchProfiles.codex.homeId, 'default');
    assert.strictEqual(settings.agentLaunchProfiles.codex.runtimeMode, 'chat');
    assert.strictEqual(settings.agentLaunchProfiles.codex.modelPreset, 'config');
    assert.strictEqual(settings.agentLaunchProfiles.claude.permissionMode, 'default');
    assert.strictEqual(settings.agentLaunchProfiles.claude.homeId, 'default');
    assert.strictEqual(settings.agentLaunchProfiles.claude.runtimeMode, 'chat');
    assert.strictEqual(settings.agentLaunchProfiles.claude.model, 'config');
    assert.strictEqual(settings.agentLaunchProfiles.claude.effort, 'config');
    assert.strictEqual(settings.codexApprovalMode, 'approve');
    assert.strictEqual(settings.codexModelPreset, 'config');
    assert.strictEqual(settings.codexModel, 'config');
    assert.strictEqual(settings.codexReasoningEffort, 'config');
    assert.strictEqual(settings.codexServiceTier, 'config');
    assert.deepStrictEqual(settings.agentHomes, {
      codex: [{
        id: 'default',
        path: '~/.codex',
        order: 0,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      claude: [{
        id: 'default',
        path: '~/.claude',
        order: 1,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      pi: [{
        id: 'default',
        path: '~/.pi/agent',
        order: 2,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      opencode: [{
        id: 'default',
        path: '~/.opencode',
        order: 3,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      qoder: [{
        id: 'default',
        path: '~/.qoder',
        order: 4,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      qwen: [{
        id: 'default',
        path: '~/.qwen',
        order: 5,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      agy: [{
        id: 'default',
        path: '~/.gemini/antigravity',
        order: 6,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      dsh: [{
        id: 'default',
        path: '~/.dsh',
        order: 7,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
      copilot: [{
        id: 'default',
        path: '~/.copilot',
        order: 8,
        acpRuntime: { mode: 'managed', executable: '' },
        newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
      }],
    });
    const providerDescriptors = listProviderDescriptors();
    assert.deepStrictEqual(Object.keys(settings.agentHomes), providerDescriptors.map(provider => provider.id));
    providerDescriptors.forEach((provider, order) => {
      assert.strictEqual(settings.agentHomes[provider.id][0].path, `~/${provider.defaultHomeDirectory}`);
      assert.strictEqual(settings.agentHomes[provider.id][0].order, order);
      assert.strictEqual(settings.agentLaunchProfiles[provider.id].homeId, 'default');
      assert.strictEqual(settings.agentLaunchProfiles[provider.id].runtimeMode, provider.supportedRuntimes.includes('acp') ? 'chat' : 'terminal');
    });
    for (const provider of providerDescriptors) {
      assert.strictEqual(manager.normalizeAgentLaunchDefaults(provider.id, {}).runtimeMode,
        provider.supportedRuntimes.includes('acp') ? 'chat' : 'terminal');
      assert.strictEqual(
        manager.normalizeAgentLaunchDefaults(provider.id, { runtimeMode: 'terminal' }).runtimeMode,
        provider.supportedRuntimes.includes('terminal') ? 'terminal' : 'chat',
      );
    }
    assert.strictEqual(manager.normalizeAgentLaunchDefaults('bash', { runtimeMode: 'chat' }).runtimeMode, 'terminal');
    const proxyHome = (modelProxyUrl: unknown) => ({ id: 'work', path: projectB, modelProxyUrl });
    for (const invalid of ['ftp://proxy.example', 'http://user:pass@proxy.example', 'http://proxy.example/api',
      'http://proxy.example?token=abc', 'https://proxy.example:99999', 'bad value', 42]) {
      assert.throws(() => manager.normalizeAgentHomes({ agy: [proxyHome(invalid)] }), /Invalid model proxy/);
    }
    assert.throws(() => manager.normalizeAgentHomes({ codex: [proxyHome('http://proxy.example')] }), /Invalid model proxy/);
    const proxyHomes = manager.normalizeAgentHomes({ agy: [proxyHome('  http://[::1]:7890  ')] });
    const telemetryHomes = manager.normalizeAgentHomes({
      agy: [
        { id: 'default', path: projectA, allowAcpTelemetry: 'true' },
        { id: 'work', path: projectB, allowAcpTelemetry: true },
      ],
      codex: [{ id: 'default', path: projectA, allowAcpTelemetry: true }],
    });
    assert.strictEqual(telemetryHomes.agy[0].allowAcpTelemetry, undefined);
    assert.strictEqual(telemetryHomes.agy[1].allowAcpTelemetry, true);
    assert.strictEqual(telemetryHomes.codex[0].allowAcpTelemetry, undefined);
    assert.strictEqual(proxyHomes.agy.find(home => home.id === 'work').modelProxyUrl, 'http://[::1]:7890');
    manager.updateSettings({ agentLaunchProfiles: { codex: { runtimeMode: 'terminal' } } });
    const reloaded = new ConfigManager();
    reloaded.init();
    assert.strictEqual(reloaded.getAgentLaunchProfile('codex').runtimeMode, 'terminal', 'a saved Terminal default survives reload');
    manager.updateSettings({ agentLaunchProfiles: { codex: { runtimeMode: 'chat' } } });
    assert.strictEqual(settings.codexRuntimeMode, undefined);
    assert.strictEqual(settings.updateUrl, undefined);
    assert.strictEqual(DEFAULT_SEARCH_TIMEOUT_MS, 15000);
    assert.strictEqual(settings.searchTimeoutMs, DEFAULT_SEARCH_TIMEOUT_MS);
    assert.strictEqual(settings.removedSetting, undefined);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).mainPageSessionKeys, undefined);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).taskHistory, undefined);
    assert(fs.existsSync(path.join(farmingDir, 'FARMING_MAIN_AGENT_SKILLS.md')));
    assert(fs.existsSync(path.join(farmingDir, 'CLAUDE.md')));
    assert(fs.existsSync(path.join(farmingDir, 'AGENTS.md')));

    manager.updateSettings({
      crtSkinEffectsEnabled: false,
      crtDynamicHeatEnabled: true,
      stickyTurnPromptEnabled: false,
      crtTerminalFontSize: 16,
      removedSetting: 'legacy-value',
      workspaceHistory: [farmingDir, projectA, projectA, projectB, '/tmp', '/var/tmp/farming-e2e'],
      projectWorkspaces: [projectA, projectA, projectB, farmingDir, '/', missingProject],
      pinnedProjectWorkspaces: [projectB, projectA, projectB, missingProject],
      projectNames: {
        [projectA]: 'Project A',
        [projectB]: '',
        '': 'ignored',
      },
      instanceName: '  Build\nMachine  ',
      lastMainWorkspace: projectMain,
    });

    settings = manager.getSettings();
    assert.strictEqual(settings.crtSkinEffectsEnabled, false);
    assert.strictEqual(settings.crtDynamicHeatEnabled, true);
    assert.strictEqual(settings.stickyTurnPromptEnabled, false);
    assert.strictEqual(settings.crtContentFontSize, 15);
    assert.strictEqual(settings.crtTerminalFontSize, 16);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).crtSkinEffectsEnabled, false);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).crtDynamicHeatEnabled, true);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).stickyTurnPromptEnabled, false);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).crtTerminalFontSize, 16);
    assert.deepStrictEqual(settings.workspaceHistory, [projectA, projectB]);
    assert.deepStrictEqual(manager.rememberWorkspace(projectB), [projectB, projectA]);
    assert.deepStrictEqual(manager.rememberWorkspace(projectA), [projectA, projectB]);
    assert.throws(
      () => manager.rememberWorkspace(farmingDir),
      /Recent workspace must be an existing non-Farming directory/,
    );
    assert.deepStrictEqual(settings.projectWorkspaces, [projectA, projectB, '/', missingProject]);
    assert.deepStrictEqual(settings.pinnedProjectWorkspaces, [projectB, projectA, missingProject]);
    assert.deepStrictEqual(settings.projectNames, { [projectA]: 'Project A' });
    assert.deepStrictEqual(
      manager.setProjectName(projectB, ' Project B '),
      { workspace: projectB, name: 'Project B' },
    );
    assert.deepStrictEqual(manager.getSettings().projectNames, {
      [projectA]: 'Project A',
      [projectB]: 'Project B',
    }, 'renaming one Project should preserve other Project names');
    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).projectNames,
      { [projectA]: 'Project A', [projectB]: 'Project B' },
    );
    assert.throws(
      () => manager.setProjectName('', 'Invalid'),
      /Project workspace and name are required/,
    );
    assert.strictEqual(settings.instanceName, 'Build Machine');
    assert.strictEqual(settings.lastMainWorkspace, projectMain);
    assert.strictEqual(settings.removedSetting, undefined);

    let rootMembership = manager.removeProjectWorkspace('/');
    assert.deepStrictEqual(rootMembership.projectWorkspaces, [projectA, projectB, missingProject]);
    rootMembership = manager.mountProjectWorkspace('/');
    assert.deepStrictEqual(rootMembership.projectWorkspaces, ['/', projectA, projectB, missingProject]);
    rootMembership = manager.removeProjectWorkspace('/');
    assert.deepStrictEqual(rootMembership.projectWorkspaces, [projectA, projectB, missingProject]);

    let projectMembership = manager.removeProjectWorkspace(missingProject);
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, [projectB, projectA]);
    projectMembership = manager.mountProjectWorkspace(projectA);
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    projectMembership = manager.mountProjectWorkspace(projectB);
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    manager.updateSettings({ pinnedProjectWorkspaces: [projectA, projectB] });
    projectMembership = manager.removeProjectWorkspace(projectA);
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectB]);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, [projectB]);
    projectMembership = manager.mountProjectWorkspace(projectA);
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    projectMembership = manager.setProjectWorkspacePinned(projectA, true);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, [projectB, projectA]);
    projectMembership = manager.setProjectWorkspacePinned(projectA, false);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, [projectB]);
    projectMembership = manager.setProjectWorkspacePinned(projectB, false);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, []);
    projectMembership = manager.reorderProjectWorkspace(projectB, {
      beforeWorkspace: '',
      afterWorkspace: projectA,
    });
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectB, projectA]);
    assert.throws(
      () => manager.reorderProjectWorkspace(projectB, {
        beforeWorkspace: projectA,
        afterWorkspace: projectA,
      }),
      /Reorder neighbors are stale/,
    );
    projectMembership = manager.reorderProjectWorkspace(projectA, {
      beforeWorkspace: '',
      afterWorkspace: projectB,
    });
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    manager.setProjectWorkspacePinned(projectA, true);
    manager.setProjectWorkspacePinned(projectB, true);
    projectMembership = manager.reorderProjectWorkspace(projectB, {
      beforeWorkspace: '',
      afterWorkspace: projectA,
    });
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectB, projectA]);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, [projectB, projectA]);
    manager.setProjectWorkspacePinned(projectB, false);
    manager.setProjectWorkspacePinned(projectA, false);
    projectMembership = manager.reorderProjectWorkspace(projectA, {
      beforeWorkspace: '',
      afterWorkspace: projectB,
    });
    assert.deepStrictEqual(projectMembership.projectWorkspaces, [projectA, projectB]);
    assert.deepStrictEqual(projectMembership.pinnedProjectWorkspaces, []);
    assert.throws(
      () => manager.mountProjectWorkspace(missingProject),
      /invalid or unavailable/,
    );
    const settingsFile = path.join(farmingDir, 'settings.json');
    const settingsBeforeFailedCommit = fs.readFileSync(settingsFile, 'utf8');
    const renameSync = fs.renameSync;
    fs.renameSync = () => {
      throw new Error('simulated rename failure');
    };
    try {
      assert.throws(() => manager.mountProjectWorkspace(projectMain), /simulated rename failure/);
    } finally {
      fs.renameSync = renameSync;
    }
    assert.deepStrictEqual(manager.getSettings().projectWorkspaces, [projectA, projectB]);
    assert.strictEqual(fs.readFileSync(settingsFile, 'utf8'), settingsBeforeFailedCommit);
    assert.deepStrictEqual(
      fs.readdirSync(farmingDir).filter(name => name.startsWith('settings.json.') && name.endsWith('.tmp')),
      [],
    );

    manager.updateSettings({ instanceName: '   ' });
    assert.strictEqual(manager.getSettings().instanceName, os.hostname(), 'a blank name should restore the hostname label');

    manager.updateSettings({
      mainPageSessionKeys: [
        'agent-session:codex:abc-123',
        'bad-key',
        'agent-session:claude:chat:with-colon',
        'agent-session:claude:--resume',
        'agent-session:codex:tmp_uuid_11111111-2222-4333-8444-555555555555',
        'agent-session:codex:abc-123',
      ],
    });
    // Legacy-shaped input migrates to the canonical v2 key for the same tuple,
    // including a session id that legally contains a colon.
    assert.deepStrictEqual(manager.getSettings().mainPageSessionKeys, [
      encodeProviderSessionKey('codex', 'abc-123', 'default'),
      encodeProviderSessionKey('claude', 'chat:with-colon', 'default'),
    ]);
    const sessionIndex = JSON.parse(fs.readFileSync(path.join(farmingDir, 'sessions', 'index.json'), 'utf8'));
    assert.deepStrictEqual(sessionIndex.mainPageSessionKeys, [
      encodeProviderSessionKey('codex', 'abc-123', 'default'),
      encodeProviderSessionKey('claude', 'chat:with-colon', 'default'),
    ]);
    assert.strictEqual(sessionIndex.version, 2);
    assert.strictEqual(sessionIndex.providerSessionRecords, undefined);
    const codexSessionRecord = manager.getAgentSessionRecordForProviderSessionKey('agent-session:codex:abc-123').id;
    assert(/^agent_/.test(codexSessionRecord), 'provider session should map to a stable Agent record id');
    assert(fs.existsSync(path.join(farmingDir, 'sessions', `${codexSessionRecord}.json`)));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(farmingDir, 'settings.json'), 'utf8')).mainPageSessionKeys, undefined);

    manager.updateSettings({
      mainPageSessionKeys: Array.from({ length: 60 }, (_, index) => `agent-session:codex:bulk-${index}`),
    });
    assert.strictEqual(manager.getSettings().mainPageSessionKeys.length, 50);
    assert.strictEqual(
      manager.getSettings().mainPageSessionKeys[0],
      encodeProviderSessionKey('codex', 'bulk-0', 'default'),
    );
    assert.strictEqual(
      manager.getSettings().mainPageSessionKeys[49],
      encodeProviderSessionKey('codex', 'bulk-49', 'default'),
    );

    manager.updateSettings({ appearance: 'dark', language: 'zh' });
    assert.strictEqual(manager.getSettings().appearance, 'dark');
    assert.strictEqual(manager.getSettings().language, 'zh');
    manager.updateSettings({ appearance: 'paper' });
    assert.strictEqual(manager.getSettings().appearance, 'paper');
    manager.updateSettings({ appearance: 'system' });
    assert.strictEqual(manager.getSettings().appearance, 'system');
    manager.updateSettings({ appearance: 'sepia', language: 'jp' });
    assert.strictEqual(manager.getSettings().appearance, 'system');
    assert.strictEqual(manager.getSettings().language, 'en');
    manager.updateSettings({ restReminderIntervalSeconds: 0 });
    assert.strictEqual(manager.getSettings().restReminderIntervalSeconds, 0);
    manager.updateSettings({ restReminderIntervalSeconds: 5 });
    assert.strictEqual(manager.getSettings().restReminderIntervalSeconds, 5);
    manager.updateSettings({ restReminderIntervalSeconds: 37 * 60 });
    assert.strictEqual(manager.getSettings().restReminderIntervalSeconds, 37 * 60);
    manager.updateSettings({ restReminderIntervalSeconds: 30 });
    assert.strictEqual(manager.getSettings().restReminderIntervalSeconds, null);
    manager.updateSettings({ updateUrl: 'https://updates.example.test/farming/' });
    assert.strictEqual(manager.getSettings().updateUrl, undefined);
    manager.updateSettings({ searchTimeoutMs: 12000 });
    assert.strictEqual(manager.getSettings().searchTimeoutMs, 12000);
    manager.updateSettings({ searchTimeoutMs: 999999 });
    assert.strictEqual(manager.getSettings().searchTimeoutMs, 180000);
    manager.updateSettings({ searchTimeoutMs: 'invalid' });
    assert.strictEqual(manager.getSettings().searchTimeoutMs, DEFAULT_SEARCH_TIMEOUT_MS);
    manager.updateSettings({ codeContentFontSize: 1, crtContentFontSize: 1 });
    assert.strictEqual(manager.getSettings().codeContentFontSize, MIN_CONTENT_FONT_SIZE);
    assert.strictEqual(manager.getSettings().crtContentFontSize, MIN_CONTENT_FONT_SIZE);
    assert.strictEqual(manager.getSettings().crtTerminalFontSize, MIN_CONTENT_FONT_SIZE + 1);
    manager.updateSettings({ codeContentFontSize: 99, crtContentFontSize: 99 });
    assert.strictEqual(manager.getSettings().codeContentFontSize, MAX_CONTENT_FONT_SIZE);
    assert.strictEqual(manager.getSettings().crtContentFontSize, MAX_CONTENT_FONT_SIZE);
    assert.strictEqual(manager.getSettings().crtTerminalFontSize, MAX_CRT_TERMINAL_FONT_SIZE);
    manager.updateSettings({ crtTerminalFontSize: 16 });
    assert.strictEqual(manager.getSettings().crtContentFontSize, 15);
    assert.strictEqual(manager.getSettings().crtTerminalFontSize, 16);
    manager.updateSettings({ crtTerminalFontSize: 'invalid' });
    assert.strictEqual(manager.getSettings().crtContentFontSize, DEFAULT_CRT_CONTENT_FONT_SIZE);
    assert.strictEqual(manager.getSettings().crtTerminalFontSize, DEFAULT_CRT_TERMINAL_FONT_SIZE);

    manager.updateSettings({
      lastMainWorkspace: path.join(tmpRoot, 'missing-workspace'),
      workspaceHistory: [farmingDir, projectB],
    });

    settings = manager.getSettings();
    assert.deepStrictEqual(settings.workspaceHistory, [projectB]);
    assert.strictEqual(settings.lastMainWorkspace, projectMain);

    manager.updateSettings({ dangerouslySkipAgentPermissionsByDefault: true });
    assert.strictEqual(manager.getDangerouslySkipAgentPermissionsByDefault(), true);
    assert.strictEqual(manager.getSettings().dangerouslySkipAgentPermissionsByDefault, true);
    manager.updateSettings({ dangerouslySkipAgentPermissionsByDefault: false });
    assert.strictEqual(manager.getDangerouslySkipAgentPermissionsByDefault(), false);

    assert.strictEqual(manager.getSettings().composerFollowUpBehavior, 'queue');
    manager.updateSettings({ composerFollowUpBehavior: 'steer' });
    assert.strictEqual(manager.getSettings().composerFollowUpBehavior, 'steer');
    manager.updateSettings({ composerFollowUpBehavior: 'invalid' });
    assert.strictEqual(manager.getSettings().composerFollowUpBehavior, 'queue');

    manager.updateSettings({ codexRuntimeMode: 'not-a-runtime' });
    assert.strictEqual(manager.getSettings().codexRuntimeMode, undefined);

    manager.updateSettings({ codexApprovalMode: 'full' });
    assert.strictEqual(manager.getSettings().codexApprovalMode, 'full');
    assert.strictEqual(manager.getSettings().agentLaunchProfiles.codex.approvalMode, 'full');
    manager.updateSettings({ codexApprovalMode: 'invalid-mode' });
    assert.strictEqual(manager.getSettings().codexApprovalMode, 'approve');
    manager.updateSettings({ codexModelPreset: 'gpt-5.4-mini:medium' });
    assert.strictEqual(manager.getSettings().codexModelPreset, 'gpt-5.4-mini:medium');
    assert.strictEqual(manager.getSettings().codexModel, 'gpt-5.4-mini');
    assert.strictEqual(manager.getSettings().codexReasoningEffort, 'medium');
    assert.strictEqual(manager.getSettings().agentLaunchProfiles.codex.model, 'gpt-5.4-mini');
    assert.strictEqual(manager.getSettings().agentLaunchProfiles.codex.reasoningEffort, 'medium');
    manager.updateSettings({ codexModel: 'gpt-5.5', codexReasoningEffort: 'high', codexServiceTier: 'priority' });
    assert.strictEqual(manager.getSettings().codexModelPreset, 'gpt-5.5:high');
    assert.strictEqual(manager.getCodexServiceTier(), 'priority');
    manager.updateSettings({ codexModelPreset: 'invalid model with spaces' });
    assert.strictEqual(manager.getSettings().codexModelPreset, 'config');
    manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: [
          {
            id: 'default',
            path: '~/.codex',
            order: 3,
            newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
          },
          {
            id: 'work',
            path: '~/.codex-work',
            order: 1,
            acpRuntime: { mode: 'custom', executable: '~/bin/codex-work' },
            newAgentDefaults: { model: 'gpt-5.6-sol', reasoning: 'high', fast: 'on' },
          },
        ],
      },
    });
    assert.deepStrictEqual(manager.getAgentLaunchProfileForHome('codex', 'default'), {
      approvalMode: 'approve',
      homeId: 'default',
      model: 'config',
      reasoningEffort: 'config',
      runtimeMode: 'chat',
      serviceTier: 'config',
      modelPreset: 'config',
    });
    assert.deepStrictEqual(manager.getAgentLaunchProfileForHome('codex', 'work'), {
      approvalMode: 'approve',
      homeId: 'default',
      model: 'gpt-5.6-sol',
      reasoningEffort: 'high',
      runtimeMode: 'chat',
      serviceTier: 'priority',
      modelPreset: 'config',
    });
    const workHomePath = manager.getAgentHome('codex', 'work').path;
    manager.updateAgentHomeDefaults('codex', 'work', workHomePath, { fast: 'off' });
    assert.strictEqual(manager.getAgentLaunchProfileForHome('codex', 'work').serviceTier, 'default');
    assert.strictEqual(manager.getAgentLaunchProfileForHome('codex', 'work').model, 'gpt-5.6-sol');
    assert.strictEqual(manager.getAgentLaunchProfileForHome('codex', 'default').model, 'config');
    const reloadedDefaults = new ConfigManager();
    reloadedDefaults.init();
    assert.strictEqual(reloadedDefaults.getAgentLaunchProfileForHome('codex', 'work').serviceTier, 'default');
    assert.throws(() => manager.updateAgentHomeDefaults('codex', 'work', projectA, { fast: 'on' }), /original path/);
    const writeSettings = manager.writeSettingsFile;
    manager.writeSettingsFile = () => { throw new Error('disk unavailable'); };
    try {
      assert.throws(() => manager.updateAgentHomeDefaults('codex', 'work', workHomePath, { fast: 'on' }), /disk unavailable/);
      assert.strictEqual(manager.getAgentHome('codex', 'work').newAgentDefaults.fast, 'off');
    } finally {
      manager.writeSettingsFile = writeSettings;
    }
    assert.strictEqual(manager.getSettings().agentHomes.codex[1].order, 1);
    assert.deepStrictEqual(manager.getAgentHome('codex', 'work').acpRuntime, {
      mode: 'managed',
      executable: '',
    });
    manager.updateSettings({
      agentLaunchProfiles: {
        codex: { homeId: 'work', runtimeMode: 'chat' },
      },
    });
    assert.strictEqual(manager.getAgentLaunchProfile('codex').homeId, 'work');
    assert.strictEqual(manager.getAgentLaunchProfile('codex').runtimeMode, 'chat');
    manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: manager.getSettings().agentHomes.codex.map(home => home.id === 'work'
          ? { ...home, acpRuntime: { mode: 'custom', executable: '' } }
          : home),
      },
    });
    assert.deepStrictEqual(manager.getAgentHome('codex', 'work').acpRuntime, {
      mode: 'managed',
      executable: '',
    }, 'legacy custom Home input must normalize to the managed runtime');
    assert.throws(() => manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: [
          ...manager.getSettings().agentHomes.codex,
          {
            id: 'duplicate-default',
            path: path.join(os.homedir(), '.codex'),
            order: 2,
            newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
          },
        ],
      },
    }), /same Home path/i, 'one provider path must not be registered under two Home ids');

    manager.ensureAgentSessionRecord({
      id: 'agent-home-binding-test',
      providerSessionProvider: 'codex',
      providerHomeId: 'work',
      providerHomePath: manager.getAgentHome('codex', 'work').path,
      providerSessionId: '019f0000-0000-7000-8000-000000000901',
      providerSessionKey: 'agent-session:codex:home:work:019f0000-0000-7000-8000-000000000901',
      providerSessionTemporary: false,
    });
    assert.throws(() => manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: manager.getSettings().agentHomes.codex.map(home => home.id === 'work'
          ? { ...home, path: '~/.codex-work-moved' }
          : home),
      },
    }), /already owns persisted Agent sessions/i, 'a referenced Home id must not be rebound to another path');

    manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: manager.getSettings().agentHomes.codex.filter(home => home.id !== 'work'),
      },
    });
    assert.strictEqual(manager.getAgentHome('codex', 'work'), null, 'removed Homes must not accept fresh Agents');
    assert.strictEqual(
      manager.getAgentLaunchProfile('codex').homeId,
      'default',
      'removing the launch-default Home must atomically fall back to default',
    );
    assert.strictEqual(
      manager.getAgentLaunchProfile('codex').runtimeMode,
      'chat',
      'falling back to the default Home must preserve the Provider runtime default',
    );
    assert.strictEqual(
      manager.getKnownAgentHome('codex', 'work').path,
      path.join(os.homedir(), '.codex-work'),
      'persisted Agent bindings must retain a removed Home path for history and recovery',
    );
    assert.throws(() => manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: [
          ...manager.getSettings().agentHomes.codex,
          {
            id: 'work',
            path: '~/.codex-work-reused',
            order: 1,
            newAgentDefaults: { model: 'inherit', reasoning: 'inherit', fast: 'inherit' },
          },
        ],
      },
    }), /already owns persisted Agent sessions/i, 'a removed Home id must not be reused for another path');
    manager.updateSettings({
      agentHomes: {
        ...manager.getSettings().agentHomes,
        codex: [
          ...manager.getSettings().agentHomes.codex,
          {
            id: 'work',
            path: '~/.codex-work',
            order: 1,
            acpRuntime: { mode: 'custom', executable: '~/bin/codex-work' },
            newAgentDefaults: { model: 'gpt-5.6-sol', reasoning: 'high', fast: 'on' },
          },
        ],
      },
    });
    manager.updateSettings({
      defaultLaunchAgent: 'claude',
      agentLaunchProfiles: {
        claude: { permissionMode: 'auto', model: 'sonnet', effort: 'high' },
      },
    });
    assert.strictEqual(manager.getDefaultLaunchAgent(), 'claude');
    manager.updateSettings({ defaultLaunchAgent: 'opencode' });
    assert.strictEqual(manager.getDefaultLaunchAgent(), 'opencode');
    manager.updateSettings({ defaultLaunchAgent: 'qoder' });
    assert.strictEqual(manager.getDefaultLaunchAgent(), 'qoder');
    assert.deepStrictEqual(manager.getAgentLaunchProfile('claude'), {
      permissionMode: 'auto',
      homeId: 'default',
      model: 'sonnet',
      effort: 'high',
      runtimeMode: 'chat',
    });
    manager.updateSettings({
      agentLaunchProfiles: {
        claude: { permissionMode: 'auto', model: 'claude-opus-4-8[1m]', effort: 'high' },
      },
    });
    assert.deepStrictEqual(manager.getAgentLaunchProfile('claude'), {
      permissionMode: 'auto',
      homeId: 'default',
      model: 'claude-opus-4-8[1m]',
      effort: 'high',
      runtimeMode: 'chat',
    });
    assert.strictEqual(manager.getSettings().agentLaunchProfiles.codex.modelPreset, 'config');
    manager.updateSettings({
      defaultLaunchAgent: 'missing-agent',
      agentLaunchProfiles: {
        claude: { permissionMode: 'bad-mode', model: 'bad model', effort: 'bad effort' },
      },
    });
    assert.strictEqual(manager.getDefaultLaunchAgent(), 'codex');
    assert.deepStrictEqual(manager.getAgentLaunchProfile('claude'), {
      permissionMode: 'default',
      homeId: 'default',
      model: 'config',
      effort: 'config',
      runtimeMode: 'chat',
    });

    manager.updateSettings({ agentLaunchProfiles: { claude: { effort: 'future-effort' } } });
    assert.strictEqual(manager.getAgentLaunchProfile('claude').effort, 'future-effort');

    fs.rmSync(farmingDir, { recursive: true, force: true });
    const archivedAt = Date.now();
    manager.appendTaskHistory({
      id: 'history-after-config-dir-prune',
      agentId: 'agent-after-config-dir-prune',
      command: 'codex',
      cwd: projectA,
      projectWorkspace: projectA,
      title: 'config dir prune recovery',
      customTitle: '  Renamed archived Agent  ',
      reason: 'stopped',
      startedAt: archivedAt - 1000,
      lastActivity: archivedAt - 500,
      archivedAt,
    });
    assert.strictEqual(manager.getTaskHistory()[0].agentId, 'agent-after-config-dir-prune');
    const runHistory = JSON.parse(fs.readFileSync(path.join(farmingDir, 'history', 'runs.json'), 'utf8'));
    assert.strictEqual(runHistory[0].agentId, 'agent-after-config-dir-prune');
    assert.strictEqual(runHistory[0].customTitle, 'Renamed archived Agent');

    const legacyDir = path.join(tmpRoot, '.farming-legacy');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'settings.json'), JSON.stringify({
      dangerouslySkipAgentPermissionsByDefault: true,
      crtTerminalFontSize: 18,
      workspaceFileSearchTimeoutMs: 3000,
      taskHistory: [{
        id: 'legacy-history-entry',
        agentId: 'legacy-agent',
        command: 'codex',
        reason: 'manual-kill',
        archivedAt: Date.now(),
      }, {
        id: 'legacy-shell-history-entry',
        agentId: 'legacy-shell-agent',
        command: 'env TERM=xterm-256color /bin/bash',
        reason: 'process-exit',
        archivedAt: Date.now() + 1,
      }, {
        id: 'legacy-unsupported-history-entry',
        agentId: 'legacy-unsupported-agent',
        command: 'unknown-agent',
        reason: 'process-exit',
        archivedAt: Date.now() + 2,
      }],
    }));
    process.env.FARMING_CONFIG_DIR = legacyDir;
    const legacyManager = new ConfigManager();
    legacyManager.init();
    assert.strictEqual(legacyManager.getSettings().codexApprovalMode, 'full');
    assert.strictEqual(legacyManager.getSettings().crtContentFontSize, 17);
    assert.strictEqual(legacyManager.getSettings().crtTerminalFontSize, 18);
    assert.strictEqual(legacyManager.getSettings().searchTimeoutMs, DEFAULT_SEARCH_TIMEOUT_MS);
    assert.strictEqual(legacyManager.getTaskHistory()[0].agentId, 'legacy-agent');
    assert.strictEqual(legacyManager.getTaskHistory().length, 1, 'unsupported legacy runs should be removed during history normalization');
    assert.strictEqual(legacyManager.getTaskHistory()[0].customTitle, '');
    const migratedLegacySettings = JSON.parse(fs.readFileSync(path.join(legacyDir, 'settings.json'), 'utf8'));
    assert.strictEqual(migratedLegacySettings.taskHistory, undefined);
    assert.strictEqual(migratedLegacySettings.workspaceFileSearchTimeoutMs, undefined);
    assert.strictEqual(migratedLegacySettings.searchTimeoutMs, DEFAULT_SEARCH_TIMEOUT_MS);
    assert.strictEqual(migratedLegacySettings.crtContentFontSize, 17);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(legacyDir, 'history', 'runs.json'), 'utf8'))[0].agentId, 'legacy-agent');

    const legacyCustomTimeoutDir = path.join(tmpRoot, '.farming-legacy-custom-timeout');
    fs.mkdirSync(legacyCustomTimeoutDir, { recursive: true });
    fs.writeFileSync(path.join(legacyCustomTimeoutDir, 'settings.json'), JSON.stringify({
      workspaceFileSearchTimeoutMs: 12000,
    }));
    process.env.FARMING_CONFIG_DIR = legacyCustomTimeoutDir;
    const legacyCustomTimeoutManager = new ConfigManager();
    legacyCustomTimeoutManager.init();
    assert.strictEqual(legacyCustomTimeoutManager.getSettings().searchTimeoutMs, 12000);
    assert.strictEqual(
      JSON.parse(fs.readFileSync(path.join(legacyCustomTimeoutDir, 'settings.json'), 'utf8')).workspaceFileSearchTimeoutMs,
      undefined
    );

    const ephemeralProject = path.join(tmpRoot, 'ephemeral-project');
    const promotedByMount = path.join(tmpRoot, 'ephemeral-promoted-mount');
    const promotedByPin = path.join(tmpRoot, 'ephemeral-promoted-pin');
    const promotedByName = path.join(tmpRoot, 'ephemeral-promoted-name');
    fs.mkdirSync(ephemeralProject, { recursive: true });
    fs.mkdirSync(promotedByMount, { recursive: true });
    fs.mkdirSync(promotedByPin, { recursive: true });
    fs.mkdirSync(promotedByName, { recursive: true });
    const canonicalTempDir = fs.realpathSync(os.tmpdir());
    assert.strictEqual(manager.isTemporaryWorkspace(path.join(canonicalTempDir, 'farming-cu-lane1')), true);
    assert.strictEqual(manager.isTemporaryWorkspace(ephemeralProject), false);

    process.env.FARMING_CONFIG_DIR = farmingDir;
    const ephemeralManager = new ConfigManager();
    ephemeralManager.init();
    ephemeralManager.mountProjectWorkspace(ephemeralProject, { ephemeral: true });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(ephemeralProject), true);
    assert.strictEqual('ephemeralProjectWorkspaces' in ephemeralManager.getSettings(), false);
    // Pre-existing permanent project stays permanent when mounted with ephemeral=true.
    ephemeralManager.mountProjectWorkspace(projectA);
    ephemeralManager.mountProjectWorkspace(projectA, { ephemeral: true });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(projectA), false);
    // Public updateSettings cannot overwrite private ephemeralProjectWorkspaces.
    ephemeralManager.updateSettings({ ephemeralProjectWorkspaces: [projectA] });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(projectA), false);
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(ephemeralProject), true);
    // Explicit mount, pin, or rename promotes an ephemeral Project to permanent.
    ephemeralManager.mountProjectWorkspace(promotedByMount, { ephemeral: true });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedByMount), true);
    ephemeralManager.mountProjectWorkspace(promotedByMount);
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedByMount), false);
    ephemeralManager.mountProjectWorkspace(promotedByPin, { ephemeral: true });
    ephemeralManager.setProjectWorkspacePinned(promotedByPin, true);
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedByPin), false);
    ephemeralManager.mountProjectWorkspace(promotedByName, { ephemeral: true });
    ephemeralManager.setProjectName(`${promotedByName}/`, 'Keep Me');
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedByName), false);
    // Naming via general updateSettings also promotes an ephemeral Project.
    const promotedBySettingsName = path.join(tmpRoot, 'ephemeral-promoted-settings-name');
    fs.mkdirSync(promotedBySettingsName, { recursive: true });
    ephemeralManager.mountProjectWorkspace(promotedBySettingsName, { ephemeral: true });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedBySettingsName), true);
    ephemeralManager.updateSettings({ projectNames: { ...ephemeralManager.getSettings().projectNames, [promotedBySettingsName]: 'Settings Named' } });
    assert.strictEqual(ephemeralManager.isEphemeralProjectWorkspace(promotedBySettingsName), false);
    // Ephemeral state persists across reload and clears on removeProjectWorkspace.
    const reloadedEphemeral = new ConfigManager();
    reloadedEphemeral.init();
    assert.strictEqual(reloadedEphemeral.isEphemeralProjectWorkspace(ephemeralProject), true);
    // Symlink redirection of a deleted ephemeral directory to a permanent project must NEVER turn the permanent project ephemeral.
    const symlinkEphemeral = path.join(tmpRoot, 'ephemeral-symlink-redirect');
    fs.mkdirSync(symlinkEphemeral, { recursive: true });
    reloadedEphemeral.mountProjectWorkspace(symlinkEphemeral, { ephemeral: true });
    assert.strictEqual(reloadedEphemeral.isEphemeralProjectWorkspace(symlinkEphemeral), true);
    fs.rmSync(symlinkEphemeral, { recursive: true, force: true });
    fs.symlinkSync(projectA, symlinkEphemeral);
    const afterSymlinkReload = new ConfigManager();
    afterSymlinkReload.init();
    assert.strictEqual(afterSymlinkReload.isEphemeralProjectWorkspace(projectA), false);
    assert.strictEqual(afterSymlinkReload.getSettings().projectWorkspaces.includes(projectA), true);
    // removeExactProjectWorkspace refuses pinned Projects.
    assert.strictEqual(afterSymlinkReload.removeExactProjectWorkspace(promotedByPin), false);
    assert.strictEqual(afterSymlinkReload.getSettings().projectWorkspaces.includes(promotedByPin), true);
    afterSymlinkReload.removeProjectWorkspace(ephemeralProject);
    assert.strictEqual(afterSymlinkReload.isEphemeralProjectWorkspace(ephemeralProject), false);
    assert.strictEqual(afterSymlinkReload.getSettings().projectWorkspaces.includes(ephemeralProject), false);

    // Ephemeral admission at 200 durable capacity must never evict durable/pinned Projects.
    const capDir = path.join(tmpRoot, '.farming-cap-200');
    fs.mkdirSync(capDir, { recursive: true });
    const durable200 = Array.from({ length: 200 }, (_, i) => path.join(tmpRoot, `durable-${i}`));
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: durable200,
      pinnedProjectWorkspaces: [durable200[199]],
      ephemeralProjectWorkspaces: [],
    }));
    process.env.FARMING_CONFIG_DIR = capDir;
    const capManager = new ConfigManager();
    capManager.init();
    const extraEphemeral = path.join(tmpRoot, 'extra-ephemeral-over-cap');
    fs.mkdirSync(extraEphemeral, { recursive: true });
    capManager.mountProjectWorkspace(extraEphemeral, { ephemeral: true });
    assert.strictEqual(capManager.getSettings().projectWorkspaces.length, 200);
    assert.strictEqual(capManager.getSettings().projectWorkspaces.includes(durable200[199]), true);
    assert.strictEqual(capManager.isEphemeralProjectWorkspace(extraEphemeral), false);

    // Ephemeral admission at 200 capacity must never evict an actively running ephemeral Project,
    // preferring an idle ephemeral Project instead.
    const activeEphemeral = path.join(tmpRoot, 'active-ephemeral-at-cap');
    const idleEphemeral = path.join(tmpRoot, 'idle-ephemeral-at-cap');
    fs.mkdirSync(activeEphemeral, { recursive: true });
    fs.mkdirSync(idleEphemeral, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: [...durable200.slice(0, 198), idleEphemeral, activeEphemeral],
      pinnedProjectWorkspaces: [],
      ephemeralProjectWorkspaces: [idleEphemeral, activeEphemeral],
    }));
    const activeCapManager = new ConfigManager();
    activeCapManager.init();
    activeCapManager.mountProjectWorkspace(extraEphemeral, {
      ephemeral: true,
      activeWorkspaces: new Set([activeEphemeral]),
    });
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.length, 200);
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(activeEphemeral), true, 'active ephemeral workspace must not be evicted');
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(idleEphemeral), false, 'idle ephemeral workspace should be evicted');
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(extraEphemeral), true);

    // When all ephemeral Projects at the 200 cap are active, decline eviction instead of dropping an active Project.
    const secondExtra = path.join(tmpRoot, 'second-extra-ephemeral-at-cap');
    fs.mkdirSync(secondExtra, { recursive: true });
    activeCapManager.mountProjectWorkspace(secondExtra, {
      ephemeral: true,
      activeWorkspaces: new Set([activeEphemeral, extraEphemeral]),
    });
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(activeEphemeral), true);
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(extraEphemeral), true);
    assert.strictEqual(activeCapManager.getSettings().projectWorkspaces.includes(secondExtra), false);

    // Symlink rename on an active ephemeral Project at the 200 cap must still prevent eviction.
    const symlinkActiveA = path.join(tmpRoot, 'active-symlink-a');
    const symlinkActiveB = path.join(tmpRoot, 'active-symlink-b');
    fs.mkdirSync(symlinkActiveA, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: [...durable200.slice(0, 199), symlinkActiveA],
      pinnedProjectWorkspaces: [],
      ephemeralProjectWorkspaces: [symlinkActiveA],
    }));
    const symlinkCapManager = new ConfigManager();
    symlinkCapManager.init();
    fs.renameSync(symlinkActiveA, symlinkActiveB);
    fs.symlinkSync(symlinkActiveB, symlinkActiveA);
    symlinkCapManager.mountProjectWorkspace(secondExtra, {
      ephemeral: true,
      activeWorkspaces: new Set([symlinkActiveB]),
    });
    assert.strictEqual(symlinkCapManager.getSettings().projectWorkspaces.includes(symlinkActiveA), true, 'symlinked active ephemeral workspace must not be evicted');
    assert.strictEqual(symlinkCapManager.getSettings().projectWorkspaces.includes(secondExtra), false);

    // Removing one mounted Project after it was replaced by a symlink to a pinned Project
    // must remove ONLY the requested entry and never delete the pinned target.
    const removeTargetA = path.join(tmpRoot, 'remove-symlink-a');
    const pinnedTargetB = path.join(tmpRoot, 'remove-pinned-b');
    fs.mkdirSync(removeTargetA, { recursive: true });
    fs.mkdirSync(pinnedTargetB, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: [removeTargetA, pinnedTargetB],
      pinnedProjectWorkspaces: [pinnedTargetB],
      ephemeralProjectWorkspaces: [],
    }));
    const removeSymlinkManager = new ConfigManager();
    removeSymlinkManager.init();
    fs.rmSync(removeTargetA, { recursive: true, force: true });
    fs.symlinkSync(pinnedTargetB, removeTargetA);
    const removal = removeSymlinkManager.removeProjectWorkspace(removeTargetA);
    assert.strictEqual(removal.removed, true);
    assert.strictEqual(removal.workspace, removeTargetA);
    assert.deepStrictEqual(removeSymlinkManager.getSettings().projectWorkspaces, [pinnedTargetB]);
    assert.deepStrictEqual(removeSymlinkManager.getSettings().pinnedProjectWorkspaces, [pinnedTargetB]);

    // Removing the symlink destination B when ephemeral A was replaced with a symlink to B
    // must actually remove B (never re-resolving A back into B as ephemeral!).
    const symEphA = path.join(tmpRoot, 'sym-dest-eph-a');
    const symDurableB = path.join(tmpRoot, 'sym-dest-durable-b');
    fs.mkdirSync(symEphA, { recursive: true });
    fs.mkdirSync(symDurableB, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: [symEphA, symDurableB],
      pinnedProjectWorkspaces: [],
      ephemeralProjectWorkspaces: [symEphA],
    }));
    const removeDestManager = new ConfigManager();
    removeDestManager.init();
    fs.rmSync(symEphA, { recursive: true, force: true });
    fs.symlinkSync(symDurableB, symEphA);
    const destRemoval = removeDestManager.removeProjectWorkspace(symDurableB);
    assert.strictEqual(destRemoval.removed, true);
    assert.strictEqual(destRemoval.workspace, symDurableB);
    assert.deepStrictEqual(removeDestManager.getSettings().projectWorkspaces, [symEphA]);
    assert.strictEqual(removeDestManager.getSettings().projectWorkspaces.includes(symDurableB), false);

    // Unrelated updateSettings must NOT re-canonicalize A back into removed B.
    removeDestManager.updateSettings({ instanceName: 'Unrelated Setting Update' });
    assert.deepStrictEqual(removeDestManager.getSettings().projectWorkspaces, [symEphA]);
    assert.strictEqual(removeDestManager.getSettings().projectWorkspaces.includes(symDurableB), false);

    // Symlinking durable A to ephemeral B must NOT make durable A report as ephemeral.
    const durableSymA = path.join(tmpRoot, 'durable-sym-a');
    const ephemeralSymB = path.join(tmpRoot, 'ephemeral-sym-b');
    fs.mkdirSync(durableSymA, { recursive: true });
    fs.mkdirSync(ephemeralSymB, { recursive: true });
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: [durableSymA, ephemeralSymB],
      pinnedProjectWorkspaces: [],
      ephemeralProjectWorkspaces: [ephemeralSymB],
    }));
    const durSymManager = new ConfigManager();
    durSymManager.init();
    fs.rmSync(durableSymA, { recursive: true, force: true });
    fs.symlinkSync(ephemeralSymB, durableSymA);
    assert.strictEqual(durSymManager.isEphemeralProjectWorkspace(durableSymA), false, 'durable mounted Project must not inherit ephemeral status via symlink');
    assert.strictEqual(durSymManager.isEphemeralProjectWorkspace(ephemeralSymB), true);

    // Durable admission at 200 capacity must NOT evict an active pinned tail Project.
    fs.writeFileSync(path.join(capDir, 'settings.json'), JSON.stringify({
      projectWorkspaces: durable200,
      pinnedProjectWorkspaces: [durable200[199]],
      ephemeralProjectWorkspaces: [],
    }));
    const durableCapManager = new ConfigManager();
    durableCapManager.init();
    const newDurableOverCap = path.join(tmpRoot, 'new-durable-over-cap');
    fs.mkdirSync(newDurableOverCap, { recursive: true });
    durableCapManager.mountProjectWorkspace(newDurableOverCap, {
      activeWorkspaces: new Set([durable200[199]]),
    });
    assert.strictEqual(durableCapManager.getSettings().projectWorkspaces.length, 200);
    assert.strictEqual(durableCapManager.getSettings().projectWorkspaces.includes(newDurableOverCap), true);
    assert.strictEqual(durableCapManager.getSettings().projectWorkspaces.includes(durable200[199]), true, 'pinned active Project at tail must survive durable admission');
    assert.strictEqual(durableCapManager.getSettings().pinnedProjectWorkspaces.includes(durable200[199]), true);
    assert.strictEqual(durableCapManager.getSettings().projectWorkspaces.includes(durable200[198]), false, 'oldest idle unpinned Project should be evicted instead');

    console.log('test-config-manager-workspaces passed');
  } finally {
    if (previousTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimeZone;
    if (previousConfigDir === undefined) {
      delete process.env.FARMING_CONFIG_DIR;
    } else {
      process.env.FARMING_CONFIG_DIR = previousConfigDir;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run();
