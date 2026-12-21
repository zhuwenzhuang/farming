const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { discoverAgentExtensions, discoverSlashCommands } = require('../slash-command-discovery.cjs');

interface DiscoveredCommand {
  command: string;
  description: string;
  label: string;
  scope: string;
  source: 'custom' | 'plugin' | 'skill';
}

function mkdirp(filePath) {
  fs.mkdirSync(filePath, { recursive: true });
}

async function withoutSyncFilesystem(
  action: () => Promise<DiscoveredCommand[]>,
): Promise<DiscoveredCommand[]> {
  const methods = [
    'accessSync',
    'closeSync',
    'existsSync',
    'openSync',
    'readFileSync',
    'readSync',
    'readdirSync',
    'statSync',
  ];
  const originals = new Map(methods.map(method => [method, fs[method]]));
  methods.forEach(method => {
    fs[method] = () => {
      throw new Error(`slash command discovery used synchronous filesystem method ${method}`);
    };
  });
  try {
    return await action();
  } finally {
    originals.forEach((original, method) => {
      fs[method] = original;
    });
  }
}

async function run() {
  const tmpBase = path.resolve(__dirname, '..', '..', '.tmp');
  mkdirp(tmpBase);
  const tmpRoot = fs.mkdtempSync(path.join(tmpBase, 'slash-commands-'));
  const homeDir = path.join(tmpRoot, 'home');
  const workspace = path.join(tmpRoot, 'workspace');

  try {
    mkdirp(path.join(homeDir, '.claude', 'skills', 'home-skill'));
    fs.writeFileSync(path.join(homeDir, '.claude', 'skills', 'home-skill', 'SKILL.md'), 'secret home body\n');
    mkdirp(path.join(workspace, '.claude', 'skills', 'workspace-skill'));
    fs.writeFileSync(path.join(workspace, '.claude', 'skills', 'workspace-skill', 'SKILL.md'), 'secret workspace body\n');
    mkdirp(path.join(workspace, '.claude', 'skills', 'not-a-skill'));
    mkdirp(path.join(workspace, '.claude', 'skills', '../bad'));
    mkdirp(path.join(workspace, '.claude', 'commands'));
    fs.writeFileSync(path.join(workspace, '.claude', 'commands', 'review.md'), 'secret review body\n');
    fs.writeFileSync(path.join(workspace, '.claude', 'commands', '.hidden.md'), 'hidden\n');
    fs.writeFileSync(path.join(workspace, '.claude', 'commands', 'bad name.md'), 'bad\n');
    const claudePluginPath = path.join(homeDir, '.claude', 'plugins', 'cache', 'example-market', 'review-tools', '1.0.0');
    mkdirp(path.join(claudePluginPath, '.claude-plugin'));
    mkdirp(path.join(claudePluginPath, 'skills', 'review-code'));
    fs.writeFileSync(path.join(claudePluginPath, '.claude-plugin', 'plugin.json'), JSON.stringify({
      name: 'review-tools',
      description: 'Review tools plugin',
    }));
    fs.writeFileSync(path.join(claudePluginPath, 'skills', 'review-code', 'SKILL.md'), [
      '---',
      'name: review-code',
      'description: Review code changes',
      '---',
      'secret plugin skill body',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(homeDir, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({
      version: 2,
      plugins: {
        'review-tools@example-market': [{
          scope: 'user',
          installPath: claudePluginPath,
          version: '1.0.0',
        }],
      },
    }));
    mkdirp(path.join(workspace, '.agents', 'skills', 'repo-skill'));
    fs.writeFileSync(path.join(workspace, '.agents', 'skills', 'repo-skill', 'SKILL.md'), [
      '---',
      'name: repo-skill',
      'description: |',
      '  Repo skill summary',
      '  Continued detail',
      '---',
      'secret repo body',
      '',
    ].join('\n'));
    mkdirp(path.join(homeDir, '.agents', 'skills', 'home-codex'));
    fs.writeFileSync(path.join(homeDir, '.agents', 'skills', 'home-codex', 'SKILL.md'), [
      '---',
      'name: home-codex',
      'description: Home Codex skill summary',
      '---',
      'secret home codex body',
      '',
    ].join('\n'));
    mkdirp(path.join(homeDir, '.codex', 'skills', '.system', 'skill-creator'));
    fs.writeFileSync(path.join(homeDir, '.codex', 'skills', '.system', 'skill-creator', 'SKILL.md'), [
      '---',
      'name: skill-creator',
      'description: System skill summary',
      '---',
      'secret system body',
      '',
    ].join('\n'));
    const pluginSkillDir = path.join(homeDir, '.codex', 'plugins', 'cache', 'openai-primary-runtime', 'pdf', '1.0.0', 'skills', 'pdf');
    mkdirp(pluginSkillDir);
    fs.writeFileSync(path.join(pluginSkillDir, 'SKILL.md'), [
      '---',
      'name: "pdf"',
      'description: "Read, create, render, and verify PDF files"',
      '---',
      'secret plugin body',
      '',
    ].join('\n'));

    const claudeCommands = await withoutSyncFilesystem(() => (
      discoverSlashCommands({ provider: 'claude', homeDir, workspace })
    ));
    const names = claudeCommands.map(command => command.command);
    assert(names.includes('/workspace-skill'), 'workspace Claude skills should become slash commands');
    assert(names.includes('/home-skill'), 'home Claude skills should become slash commands');
    assert(names.includes('/review'), 'workspace Claude command files should become slash commands');
    assert(!names.includes('/not-a-skill'), 'directories without SKILL.md should be ignored');
    assert(!names.includes('/.hidden'), 'hidden command files should be ignored');
    assert(!names.includes('/bad name'), 'unsafe command names should be ignored');
    assert(!JSON.stringify(claudeCommands).includes('secret'), 'slash command discovery should not expose file contents');

    const codexCommands = await withoutSyncFilesystem(() => (
      discoverSlashCommands({ provider: 'codex', homeDir, workspace })
    ));
    const codexNames = codexCommands.map(command => command.command);
    assert(codexNames.includes('$repo-skill'), 'repo Codex skills should become $skill mentions');
    assert(codexCommands.some(command => command.command === '$repo-skill' && command.description === 'Repo skill summary Continued detail'));
    assert(codexNames.includes('$home-codex'), 'home Codex skills should become $skill mentions');
    assert(codexNames.includes('$skill-creator'), 'system Codex skills should become $skill mentions');
    assert(codexNames.includes('$pdf:pdf'), 'plugin Codex skills should include the plugin namespace');
    assert(codexCommands.some(command => (
      command.command === '$pdf:pdf' && command.label === 'PDF' && command.scope === 'Plugin'
    )));
    assert(!JSON.stringify(codexCommands).includes('secret'), 'Codex skill discovery should not expose skill body text');

    const codexExtensions = await withoutSyncFilesystem(() => discoverAgentExtensions({
      provider: 'codex',
      providerHomePath: path.join(homeDir, '.codex'),
      homeDir,
    }));
    assert(codexExtensions.some(command => command.command === '$home-codex'));
    assert(codexExtensions.some(command => command.command === '$skill-creator'));
    assert(codexExtensions.some(command => (
      command.command === 'plugin:pdf' && command.source === 'plugin'
    )));
    assert(codexExtensions.some(command => command.command === '$pdf:pdf'));
    assert(!JSON.stringify(codexExtensions).includes('secret'), 'Codex extension catalog should not expose skill body text');

    const alternateCodexHome = path.join(tmpRoot, 'codex-work');
    mkdirp(path.join(alternateCodexHome, 'skills', 'work-only'));
    fs.writeFileSync(path.join(alternateCodexHome, 'skills', 'work-only', 'SKILL.md'), [
      '---',
      'name: work-only',
      'description: Work Home only',
      '---',
      '',
    ].join('\n'));
    const alternateCodexCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'codex',
      providerHomePath: alternateCodexHome,
      homeDir,
      workspace,
    }));
    assert(alternateCodexCommands.some(command => command.command === '$work-only'));
    assert(!alternateCodexCommands.some(command => command.command === '$pdf:pdf'));

    const claudeExtensions = await withoutSyncFilesystem(() => discoverAgentExtensions({
      provider: 'claude',
      providerHomePath: path.join(homeDir, '.claude'),
    }));
    assert(claudeExtensions.some(command => command.command === '/home-skill'));
    assert(claudeExtensions.some(command => (
      command.command === 'plugin:review-tools' && command.source === 'plugin'
    )));
    assert(claudeExtensions.some(command => (
      command.command === '/review-tools:review-code' && command.scope === 'Plugin'
    )));
    assert(!claudeExtensions.some(command => command.command === '/workspace-skill'));
    assert(!JSON.stringify(claudeExtensions).includes('secret'), 'Claude extension catalog should not expose skill body text');
    assert(claudeCommands.some(command => command.command === '/security-review' && command.scope === 'Built-in'));
    assert(codexCommands.some(command => command.command === '/goal' && command.scope === 'Built-in'));

    mkdirp(path.join(homeDir, '.gemini', 'antigravity', 'builtin', 'skills', 'antigravity-guide'));
    fs.writeFileSync(path.join(homeDir, '.gemini', 'antigravity', 'builtin', 'skills', 'antigravity-guide', 'SKILL.md'), [
      '---',
      'name: antigravity-guide',
      'description: Builtin Antigravity guide',
      '---',
      'secret agy body',
      '',
    ].join('\n'));
    mkdirp(path.join(workspace, '.gemini', 'commands'));
    fs.writeFileSync(path.join(workspace, '.gemini', 'commands', 'perf-audit.md'), [
      '---',
      'description: Audit performance regressions',
      '---',
      'secret agy command',
      '',
    ].join('\n'));

    const agyCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'agy',
      providerHomePath: path.join(homeDir, '.gemini', 'antigravity'),
      homeDir,
      workspace,
    }));
    const agyNames = agyCommands.map(command => command.command);
    for (const expected of ['/boost', '/teamwork', '/goal', '/plan', '/grill-me', '/schedule', '/browser', '/learn', '/antigravity-guide', '/perf-audit']) {
      assert(agyNames.includes(expected), `Antigravity discovery should include ${expected}`);
    }
    assert(!JSON.stringify(agyCommands).includes('secret'), 'Antigravity discovery should not expose file body text');

    mkdirp(path.join(workspace, '.dsh', 'skills', 'dsh-workspace-skill'));
    fs.writeFileSync(path.join(workspace, '.dsh', 'skills', 'dsh-workspace-skill', 'SKILL.md'), [
      '---',
      'name: dsh-workspace-skill',
      'description: Workspace DeepSeek Harness skill',
      '---',
      'secret dsh workspace body',
      '',
    ].join('\n'));
    mkdirp(path.join(homeDir, '.dsh', 'skills', 'dsh-home-skill'));
    fs.writeFileSync(path.join(homeDir, '.dsh', 'skills', 'dsh-home-skill', 'SKILL.md'), [
      '---',
      'name: dsh-home-skill',
      'description: Personal DeepSeek Harness skill',
      '---',
      'secret dsh home body',
      '',
    ].join('\n'));
    const dshCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'dsh',
      providerHomePath: path.join(homeDir, '.dsh'),
      homeDir,
      workspace,
    }));
    const dshNames = dshCommands.map(command => command.command);
    for (const expected of ['/compact', '/goal', '/model', '/dsh-workspace-skill', '/dsh-home-skill']) {
      assert(dshNames.includes(expected), `DeepSeek Harness discovery should include ${expected}`);
    }
    assert(!JSON.stringify(dshCommands).includes('secret'), 'DeepSeek Harness discovery should not expose file body text');

    mkdirp(path.join(workspace, '.github', 'skills', 'copilot-workspace-skill'));
    fs.writeFileSync(path.join(workspace, '.github', 'skills', 'copilot-workspace-skill', 'SKILL.md'), [
      '---',
      'name: copilot-workspace-skill',
      'description: Workspace GitHub Copilot skill',
      '---',
      'secret copilot workspace body',
      '',
    ].join('\n'));
    mkdirp(path.join(homeDir, '.copilot', 'skills', 'copilot-home-skill'));
    fs.writeFileSync(path.join(homeDir, '.copilot', 'skills', 'copilot-home-skill', 'SKILL.md'), [
      '---',
      'name: copilot-home-skill',
      'description: Personal GitHub Copilot skill',
      '---',
      'secret copilot home body',
      '',
    ].join('\n'));
    const copilotCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'copilot',
      providerHomePath: path.join(homeDir, '.copilot'),
      homeDir,
      workspace,
    }));
    const copilotNames = copilotCommands.map(command => command.command);
    for (const expected of ['/model', '/plan', '/permissions', '/allow-all', '/copilot-workspace-skill', '/copilot-home-skill']) {
      assert(copilotNames.includes(expected), `GitHub Copilot discovery should include ${expected}`);
    }
    assert(!JSON.stringify(copilotCommands).includes('secret'), 'GitHub Copilot discovery should not expose file body text');

    mkdirp(path.join(homeDir, '.pi', 'agent', 'prompts'));
    fs.writeFileSync(path.join(homeDir, '.pi', 'agent', 'prompts', 'drilldown.md'), 'secret pi prompt\n');
    const piCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'pi',
      providerHomePath: path.join(homeDir, '.pi', 'agent'),
      homeDir,
      workspace,
    }));
    assert(piCommands.some(command => command.command === '/drilldown'));
    assert(piCommands.some(command => command.command === '/settings' && command.scope === 'Built-in'));

    mkdirp(path.join(workspace, '.opencode', 'commands'));
    fs.writeFileSync(path.join(workspace, '.opencode', 'commands', 'triage.md'), 'secret opencode command\n');
    const opencodeCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'opencode',
      providerHomePath: path.join(homeDir, '.opencode'),
      homeDir,
      workspace,
    }));
    assert(opencodeCommands.some(command => command.command === '/triage'));
    assert(opencodeCommands.some(command => command.command === '/undo' && command.scope === 'Built-in'));

    mkdirp(path.join(homeDir, '.qoder', 'external-commands'));
    fs.writeFileSync(path.join(homeDir, '.qoder', 'external-commands', 'registry.json'), JSON.stringify({
      commands: [{ name: 'ext-check', description: 'Run external check' }],
    }));
    const qoderCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'qoder',
      providerHomePath: path.join(homeDir, '.qoder'),
      homeDir,
      workspace,
    }));
    assert(qoderCommands.some(command => command.command === '/ext-check' && command.description === 'Run external check'));
    assert(qoderCommands.some(command => command.command === '/Simplified-Code' && command.scope === 'Built-in'));

    mkdirp(path.join(workspace, '.qwen', 'commands'));
    fs.writeFileSync(path.join(workspace, '.qwen', 'commands', 'sql-check.toml'), 'description = "Verify SQL plan"\nprompt = "secret qwen toml"\n');
    const qwenCommands = await withoutSyncFilesystem(() => discoverSlashCommands({
      provider: 'qwen',
      providerHomePath: path.join(homeDir, '.qwen'),
      homeDir,
      workspace,
    }));
    assert(qwenCommands.some(command => command.command === '/sql-check' && command.description === 'Verify SQL plan'));
    assert(qwenCommands.some(command => command.command === '/compress' && command.scope === 'Built-in'));
    assert(!JSON.stringify(qwenCommands).includes('secret'), 'Qwen discovery should not expose TOML prompt body');

    assert.deepStrictEqual(
      await withoutSyncFilesystem(() => discoverSlashCommands({ provider: 'unknown', homeDir, workspace })),
      [],
    );

    console.log('test-slash-command-discovery passed');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
