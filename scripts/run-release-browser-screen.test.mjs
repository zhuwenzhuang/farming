import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { selectBrowserScreen, readChanges, runBrowserScreen, laneCommand } from './run-release-browser-screen.mjs';
import { run as runIsolated } from './run-playwright-isolated-lanes.mjs';

const changed = ['src/components/files/FileEditorTouchSource.tsx',
  'src/components/code/CodeComposer.tsx', 'tests/e2e/acp-human-cases.spec.ts'];
test('Terminal launch and PTY changes select Code and CRT terminal checks', () => {
  for (const source of ['backend/native-pty-host.cts', 'backend/local-session-engine.cts',
    'backend/native-pty-host-client.cts', 'backend/tests/test-native-pty-host-backpressure.ts',
    'backend/config-process-ownership.cts', 'backend/tests/test-native-pty-process-ownership.ts',
    'backend/tests/test-native-pty-generation-lock.ts',
    'backend/agent-manager.cts', 'backend/tests/test-agent-env.ts',
    'src/lib/terminal-output.ts', 'tests/terminal-output-lifecycle.test.ts']) {
    assert.deepEqual(selectBrowserScreen([source]).lanes.map(lane => lane.name), ['interaction', 'crt-markdown']);
  }
});

test('shared History requests select curation and project browsing', () => {
  for (const source of ['backend/agent-session-inventory.cts', 'backend/agent-session-router.cts']) {
    assert.deepEqual(selectBrowserScreen([source]).lanes.map(lane => lane.name), ['session-curation', 'history-projects']);
  }
});

test('Computer Driver installation and schema changes select the owned Desktop browser lane', () => {
  const plan = selectBrowserScreen([
    'extensions/computer/backend/computer-constants.cts',
    'extensions/computer/backend/computer-driver-runtime.cts',
    'extensions/computer/backend/cua-tools.json',
    'extensions/computer/backend/isolated-browser-provider.cts',
    'extensions/computer/bin/farming-computer',
  ]);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['computer-resource']);
});

test('2.2.86 native Files/Composer/disclosure changes select owning bounded lanes', () => {
  const plan = selectBrowserScreen(changed);
  assert.deepEqual(plan.lanes.map(lane => lane.name),
    ['touch-files', 'mobile-files', 'mobile-auth', 'composer', 'interaction', 'conversation-images']);
  assert.equal(plan.maxParallel, 2);
  assert.equal(plan.laneTimeoutMs, 180_000);
  assert(plan.timingRisk);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(selectBrowserScreen(['src/lib/workspace-file-links.ts', 'src/lib/composer-paste.ts',
    'backend/acp-runtime.cts', 'shared/acp-messages.ts']).lanes.map(lane => lane.name),
  ['touch-files', 'mobile-files', 'mobile-auth', 'composer', 'interaction']);
  assert.deepEqual(selectBrowserScreen(['backend/control-api.cts', 'tests/e2e/agent-handoff.spec.ts', 'tests/e2e/related-history-recovery.spec.ts'])
    .lanes.map(lane => lane.name), ['interaction']);
  assert.equal(selectBrowserScreen(['package.json', 'backend/provider.cts', 'release-notes/v2.2.86.md']).lanes.length, 0);
  assert.deepEqual(selectBrowserScreen(['src/new-widget.tsx']).unmapped, ['src/new-widget.tsx']);
  assert(laneCommand('release:fast-screen:mobile').args.includes('--global-timeout=300000'));
});
test('unexpected worker rejection leaves unexecuted lanes failed instead of accepting a sparse result array', async () => {
  const fake = runnerDependencies();
  let started = 0;
  const code = await runIsolated(['--project', 'chromium', '--lanes', '5'], {
    ...fake.dependencies.isolated, laneConcurrency: 4,
    executeLane: () => { started++; throw Error('synchronous runner failure before result assignment'); },
  });
  assert.equal(code, 1);
  assert.equal(started, 4, 'the fifth queued lane was never executed and must remain failed');
});
test('restored directory changes execute their owning workspace refresh scenario', async () => {
  const plan = selectBrowserScreen(['tests/e2e/file-auto-refresh.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  const lane = plan.lanes.find(candidate => candidate.name === 'workspace');
  assert(lane);
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert(scripts[lane.script].includes('tests/e2e/file-auto-refresh.spec.ts'));
  assert(scripts[lane.script].includes('one hundred expanded'));
  for (const file of ['src/hooks/useWorkspaceFiles.ts', 'src/lib/workspace-files.ts', 'src/components/files/ProjectFilesSection.tsx',
    'backend/workspace-file-service.cts', 'tests/e2e/file-tree-pagination.spec.ts', 'tests/e2e/project-files-performance.spec.ts']) {
    const input = selectBrowserScreen([file]);
    assert.deepEqual(input.unmapped, []);
    assert(input.lanes.some(candidate => candidate.name === 'workspace'), file);
  }
  assert(scripts[lane.script].includes('tests/e2e/file-tree-pagination.spec.ts'));
  assert(scripts[lane.script].includes('directory pagination'));
  assert(scripts[lane.script].includes('tests/e2e/project-files-performance.spec.ts'));
  assert(scripts[lane.script].includes('keeps large expanded file trees'));
});
test('explicit Git base includes staged/unstaged tracked changes and new untracked product/test files', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'farming-screen-diff-'));
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  try {
    git(['init', '-q']);
    await writeFile(path.join(root, 'package.json'), '{}');
    git(['add', '.']);
    git(['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', 'commit', '-qm', 'base']);
    const base = git(['rev-parse', 'HEAD']).trim();
    await writeFile(path.join(root, 'package.json'), '{"changed":true}');
    await mkdir(path.join(root, 'src'), { recursive: true });
    await mkdir(path.join(root, 'tests/e2e'), { recursive: true });
    await writeFile(path.join(root, 'src/new-widget.tsx'), '');
    await writeFile(path.join(root, 'tests/e2e/new-case.spec.ts'), '');
    assert.deepEqual(readChanges(base, root).files, ['package.json', 'src/new-widget.tsx', 'tests/e2e/new-case.spec.ts']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
function runnerDependencies({ buildFails = false, failLane = false } = {}) {
  const writes = [];
  const calls = [];
  const environment = [];
  let builds = 0;
  let active = 0;
  let maximum = 0;
  let completed = 0;
  return {
    writes, calls, environment,
    counts: () => ({ builds, maximum, completed }),
    dependencies: {
      readChanges: () => ({ resolvedBase: 'a'.repeat(40), files: changed }),
      write: value => writes.push(value), isTcpPortAvailable: async () => true,
      isolated: {
        isTcpPortAvailable: async () => true,
        mkdtemp: async () => '/temporary-owned-screen', mkdir: async () => {},
        prepareLaneExecutionCopy: async () => {}, rm: async () => {},
        writeStderr: () => {}, writeStdout: () => {}, signalSource: new EventEmitter(),
        executeBuild: async () => { builds++; if (buildFails) throw Error('build failed'); },
      },
      executeLane: async ({ lane }) => {
        calls.push(lane);
        environment.push(lane.env);
        active++; maximum = Math.max(maximum, active);
        await new Promise(resolve => setTimeout(resolve, lane.laneIndex === 1 ? 20 : 5));
        active--; completed++;
        if (failLane && lane.laneIndex === 1) throw Error('first lane signature');
        return 0;
      },
    },
  };
}
test('one shared build, isolated ports/Config/evidence and all-settled failure', async () => {
  const fake = runnerDependencies({ failLane: true });
  const code = await runBrowserScreen(['--base', 'HEAD'], fake.dependencies);
  assert.equal(code, 1);
  const laneCount = selectBrowserScreen(changed).lanes.length;
  assert.deepEqual(fake.counts(), { builds: 1, maximum: 2, completed: laneCount });
  assert.equal(fake.writes.at(-1).receipts.length, laneCount);
  for (const key of ['FARMING_PLAYWRIGHT_PORT', 'FARMING_PLAYWRIGHT_CONFIG_DIR', 'FARMING_PLAYWRIGHT_OUTPUT_DIR']) {
    assert.equal(new Set(fake.environment.map(env => env[key])).size, laneCount);
  }
  for (const lane of fake.calls) {
    assert.equal(lane.env.FARMING_PLAYWRIGHT_SKIP_BUILD, '1');
    assert.equal(lane.env.FARMING_E2E_REAL_CODEX, '0');
    assert(lane.args.includes(lane.args.includes('release:fast-screen:mobile')
      ? '--global-timeout=300000' : '--global-timeout=180000'));
    assert(lane.args.includes('--workers=1'));
    assert(lane.args.includes('--retries=0'));
    assert(lane.args.includes('--max-failures=1'));
    assert.equal(lane.command, process.platform === 'win32' ? 'npm.cmd' : 'npm');
  }
});
test('changed-area screen caps shared Servers at two concurrent lanes', async () => {
  const fake = runnerDependencies();
  let laneConcurrency;
  fake.dependencies.runIsolated = async (_args, options) => { laneConcurrency = options.laneConcurrency; return 0; };
  assert.equal(await runBrowserScreen(['--base', 'HEAD'], fake.dependencies), 0);
  assert.equal(laneConcurrency, 2);
});
test('build failure starts zero browser lanes, plan is mutation-free and unknown product changes block', async () => {
  const fake = runnerDependencies({ buildFails: true });
  assert.equal(await runBrowserScreen(['--base', 'HEAD'], fake.dependencies), 1);
  assert.deepEqual(fake.counts(), { builds: 1, maximum: 0, completed: 0 });
  const planned = runnerDependencies();
  assert.equal(await runBrowserScreen(['--base', 'HEAD', '--plan'], planned.dependencies), 0);
  assert.deepEqual(planned.counts(), { builds: 0, maximum: 0, completed: 0 });
  const unknown = runnerDependencies();
  unknown.dependencies.readChanges = () => ({ resolvedBase: 'a'.repeat(40), files: ['src/new-widget.tsx'] });
  assert.equal(await runBrowserScreen(['--base', 'HEAD'], unknown.dependencies), 1);
  assert.deepEqual(unknown.counts(), { builds: 0, maximum: 0, completed: 0 });
});

test('semantic transport changes select the actual LSP browser scenarios', () => {
  const plan = selectBrowserScreen(['shared/workspace-request-scheduling.ts', 'shared/workspace-request-scheduling.js',
    'extensions/language-server/backend/managed-language-server-client.cts', 'tests/e2e/lsp-file-isolation.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.script), ['release:fast-screen:language-server']);
});

test('explicit live-release model profiles retain deterministic interaction and wire coverage', () => {
  const plan = selectBrowserScreen(['tests/e2e/internal/release-model-profile.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['interaction', 'wire-state']);
});

test('A2A plugin and attributed messages select the complete communication story', () => {
  const plan = selectBrowserScreen(['extensions/a2a/frontend/A2aPluginCard.tsx',
    'extensions/a2a/backend/a2a-router.cts', 'shared/agent-communication.ts',
    'src/components/code/PluginsPanel.tsx', 'src/components/code/CodeMainArea.tsx',
    'src/components/code/copy.ts', 'src/components/code/related-session-navigation.ts',
    'src/styles/plugin.css', 'tests/e2e/a2a-plugin.spec.ts',
    'tests/e2e/acp-peer-messages.spec.ts', 'tests/e2e/shared-config-plugin.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['interaction', 'communication']);
});


test('convergence changes select focused UI, wire and Computer owners without ignoring generated inputs', () => {
  const plan = selectBrowserScreen(['src/components/code/MobileShareSheet.tsx',
    'src/components/code/MobileUnreadNavigation.tsx', 'src/styles/main.css',
    'tests/e2e/project-subdirectory-scope.spec.ts', 'tests/e2e/transcript-file-links.spec.ts',
    'shared/browser-protocol.ts', 'shared/browser-protocol.js', 'frontend/agent-state-bridge.js',
    'extensions/computer/backend/computer-resource-manager.cts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name),
    ['ui-boundaries', 'mobile-viewport', 'identity-files', 'wire-state', 'computer-resource']);
  assert.equal(plan.maxParallel, 2);
});

// Shared reading owners affect both parked Terminals and mobile unread Chat.
test('read acknowledgement owners select interaction and mobile unread screens', () => {
  const plan = selectBrowserScreen(['src/components/CodeWorkspace.tsx',
    'src/components/code/AgentTranscriptPane.tsx', 'tests/e2e/terminal-state-protocol.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['interaction', 'sticky-runway', 'mobile-viewport', 'conversation-images']);
});

test('structured documents, quoted child preparation and attention pinning retain owning scenarios', () => {
  const plan = selectBrowserScreen(['shared/composer-document.ts', 'shared/composer-document.js',
    'src/components/code/QuotedContextCard.tsx', 'src/components/code/SubagentBody.tsx',
    'src/components/code/SubagentPreparation.tsx', 'src/components/code/useSubagentOpening.ts',
    'src/hooks/useWebSocket.ts', 'src/types/messages.ts', 'src/lib/dynamic-pinning.ts',
    'tests/e2e/dynamic-pinning.spec.ts', 'tests/e2e/quoted-side-flow.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name),
    ['interaction', 'wire-state', 'structured-composer', 'quoted-side', 'dynamic-pinning']);
});

test('rich editor selection and responsive input specs belong to the Composer owner', () => {
  const plan = selectBrowserScreen(['tests/e2e/desktop-responsive-input.spec.ts', 'tests/e2e/text-selection.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['composer']);
});

test('provider launch policies and permission defaults select the seven-provider regression', () => {
  const plan = selectBrowserScreen(['backend/provider-adapters.cts', 'tests/e2e/default-agent-permissions.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.script), ['release:fast-screen:permissions']);
});

test('shared menu surfaces and native Antigravity children retain their focused owners', () => {
  const plan = selectBrowserScreen(['shared/appearance-themes.json', 'src/styles/tokens.css',
    'src/components/code/CodeOverlays.tsx', 'src/components/code/menu-model.ts',
    'src/components/code/useWorkspaceContextMenu.ts', 'backend/agy-related-sessions.cts',
    'tests/e2e/agy-related-sessions.spec.ts']);
  assert.deepEqual(plan.unmapped, []);
  assert.deepEqual(plan.lanes.map(lane => lane.name), ['mobile-menus', 'agy-children', 'kanban', 'review-responsive']);
});

test('CRT transcript projection, Pi launch fixture and menu contract regressions retain focused owners', () => {
  for (const filename of ['frontend/skins/crt/app.ts', 'frontend/skins/crt/app.js', 'tests/e2e/crt-markdown.spec.ts',
    'tests/e2e/skin-switching.spec.ts']) {
    const plan = selectBrowserScreen([filename]);
    assert.deepEqual(plan.unmapped, []);
    assert.deepEqual(plan.lanes.map(lane => lane.script), ['release:fast-screen:crt-markdown']);
  }
  assert.deepEqual(selectBrowserScreen(['tests/e2e/fixtures/pi']).lanes.map(lane => lane.name), ['permissions']);
  for (const filename of ['tests/e2e/additional-user-scenarios.spec.ts', 'tests/e2e/dark-mode-skin.spec.ts',
    'tests/e2e/mobile-human-story.spec.ts']) {
    const plan = selectBrowserScreen([filename]);
    assert.deepEqual(plan.unmapped, []);
    assert(plan.lanes.some(lane => lane.script === 'release:fast-screen:ui-contract-oracles'));
  }
});

test('opening, native child state, rich content, paths and model isolation select their actual browser scenarios', async () => {
  const owners = [
    ['browser-activity', 'browser-resources.spec.ts', ['extensions/browser/backend/agent-browser-runtime.cts',
      'extensions/browser/backend/openclaw-relay/relay-bridge.cts', 'extensions/browser/bin/farming-browser',
      'tests/e2e/internal/real-browser-agent-use.spec.ts']],
    ['dynamic-pinning', 'dynamic-pinning.spec.ts', ['shared/agent-state-semantics.ts',
      'shared/agent-state-semantics.js', 'src/lib/agent-live-state.ts', 'src/components/code/CodeSidebar.tsx']],
    ['communication', 'agent-read-state.spec.ts', ['shared/agent-state-semantics.ts',
      'shared/agent-state-semantics.js', 'tests/e2e/agent-read-state.spec.ts']],
    ['conversation-images', 'acp-human-cases.spec.ts', ['src/components/code/AgentTranscriptPane.tsx',
      'src/lib/remark-chinese-strong.ts', 'src/styles/markdown.css', 'src/styles/transcript.css',
      'tests/e2e/acp-human-cases.spec.ts', 'src/components/code/transcript-images.ts']],
    ['delegation', 'agent-delegation.spec.ts', ['backend/agent-delegation.cts', 'backend/agent-delegation-store.cts',
      'backend/agent-delegation-runtime.cts', 'src/components/code/CollaborationAgentIcon.tsx',
      'src/components/code/agent-selection.ts', 'tests/e2e/agent-delegation.spec.ts']],
    ['model-isolation', 'agent-home-defaults.spec.ts', ['src/components/InputDialog.tsx',
      'tests/e2e/agent-home-defaults.spec.ts-snapshots/home-defaults-paper-chromium-darwin.png']],
    ['file-viewers', 'file-viewer-types.spec.ts', ['src/components/files/FileEditorBlendPreview.tsx',
      'src/workers/blend-preview.worker.ts', 'tests/e2e/fixtures/icosahedron.blend', 'tests/e2e/file-viewer-types.spec.ts']],
    ['onboarding', 'onboarding-report-fixes.spec.ts', ['shared/agent-state-wire.ts', 'tests/e2e/fixtures.ts', 'tests/e2e/onboarding-report-fixes.spec.ts']],
    ['pet-reminders', 'pet-rest-reminder.spec.ts', ['tests/e2e/pet-rest-reminder.spec.ts']],
    ['math', 'markdown-math-layout.spec.ts', ['src/lib/remark-latex-delimiters.ts', 'tests/e2e/markdown-math-layout.spec.ts']],
    ['agent-opening', 'agent-opening-flow.spec.ts', [
      'src/components/code/AgentOpeningPane.tsx', 'src/components/code/useAgentOpeningController.ts',
      'tests/e2e/agent-opening-flow.spec.ts']],
    ['agy-children', 'agy-related-sessions.spec.ts', [
      'src/components/code/NativeRelatedRows.tsx', 'src/components/code/RelatedSessionPanel.tsx',
      'src/components/code/related-session-status.ts']],
    ['crt-markdown', 'crt-markdown.spec.ts', ['src/crt-markdown-renderer.tsx']],
    ['markdown-preview', 'file-markdown-preview.spec.ts', [
      'src/components/files/FileEditorMarkdownPreview.tsx', 'src/components/files/MarkdownOutline.tsx',
      'src/lib/large-markdown-sections.ts', 'src/lib/reading-anchor.ts', 'src/styles/markdown-outline.css']],
    ['rich-content', 'mermaid-streaming-stability.spec.ts', [
      'src/components/files/FileEditorMarkdownPreview.tsx', 'tests/e2e/mermaid-streaming-stability.spec.ts',
      'tests/e2e/rich-content-viewer.spec.ts']],
    ['path-navigation', 'path-link-navigation.spec.ts', [
      'src/lib/transcript-file-links.ts', 'src/lib/workspace-open-files.ts', 'tests/e2e/path-link-navigation.spec.ts']],
    ['path-navigation', 'terminal-regression-matrix.spec.ts', ['tests/e2e/terminal-regression-matrix.spec.ts']],
    ['path-navigation', 'file-editor-reveal.spec.ts', [
      'src/components/code/CodeSidebar.tsx', 'src/components/code/workspace-derived.ts', 'tests/e2e/file-editor-reveal.spec.ts']],
    ['path-navigation', 'external-file-project.spec.ts', ['tests/e2e/external-file-project.spec.ts']],
    ['model-isolation', 'model-matrix.spec.ts', ['tests/e2e/model-matrix.spec.ts']],
    ['model-isolation', 'agent-home-defaults.spec.ts', ['backend/tests/fixtures/fake-acp-agent.mts', 'tests/e2e/agent-home-defaults.spec.ts']],
  ];
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (const [name, scenario, files] of owners) {
    for (const file of files) {
      const plan = selectBrowserScreen([file]);
      assert.deepEqual(plan.unmapped, [], file);
      const lane = plan.lanes.find(lane => lane.name === name);
      assert(lane, `${file} must run its ${name} owner`);
      assert(scripts[lane.script].includes(`tests/e2e/${scenario}`), `${name} must execute ${scenario}`);
    }
  }
  assert(scripts['release:fast-screen:rich-content'].includes('tests/e2e/rich-content-viewer.spec.ts'));
  assert(scripts['release:fast-screen:model-isolation'].includes('changing a Chat model preserves'));
  assert(scripts['release:fast-screen:model-isolation'].includes('Composer remembers model and Fast'));
  assert(scripts['release:fast-screen:path-navigation'].includes('desktop terminal handles copy, links, and editor integration'));
  assert(scripts['release:fast-screen:path-navigation'].includes('exact external files'));
  assert(scripts['release:fast-screen:path-navigation'].includes('nearest Git Project'));
  assert(scripts['release:fast-screen:interaction'].includes('captures Chinese handoff walkthrough'));
  assert(scripts['release:fast-screen:agent-opening'].includes('a newer sidebar file intent'));
  assert(scripts['release:fast-screen:agent-opening'].includes('a new Agent dialog'));
  assert.deepEqual(selectBrowserScreen(['src/components/code/UnknownOpeningPane.tsx']).unmapped,
    ['src/components/code/UnknownOpeningPane.tsx']);
  const highlightAndAuthPlan = selectBrowserScreen([
    'extensions/browser/frontend/BrowserSidebarPortals.tsx',
    'extensions/computer/frontend/ComputerSection.tsx',
    'frontend/runtime-paths.ts',
    'src/components/code/navigation-highlight.ts',
    'src/hooks/useInteractionLayer.ts',
    'tests/e2e/navigation-highlight.spec.ts',
    'tests/e2e/share-short-link.spec.ts',
  ]);
  assert.deepEqual(highlightAndAuthPlan.unmapped, []);
  assert.deepEqual(highlightAndAuthPlan.lanes.map(lane => lane.name),
    ['mobile-auth', 'interaction', 'ui-contract-oracles', 'sidebar', 'ui-boundaries', 'computer-resource']);
});

test('Kanban, Review, background commands and timeline outbox select their owning product scenarios', async () => {
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const owners = [
    ['kanban', 'kanban.spec.ts', ['shared/kanban-boards.ts', 'shared/kanban.ts', 'shared/kanban.js', 'shared/kanban-guides.ts', 'backend/data/kanban/harness/profiles/default/verify.md', 'backend/kanban-router.cts',
      'src/components/kanban/KanbanSurface.tsx', 'src/lib/kanban/board-element.mjs',
      'src/lib/kanban/stage-rail.d.mts', 'src/lib/kanban/replay-transport.css', 'src/styles/kanban.css',
      'src/App.tsx', 'src/components/IconGlyphs.tsx', 'src/components/markdown/MarkdownSurface.tsx', 'tests/e2e/kanban.spec.ts']],
    ['kanban-auth', 'kanban.spec.ts', ['shared/kanban-boards.js', 'shared/kanban.ts', 'backend/kanban-router.cts', 'src/lib/kanban/adapter.ts', 'tests/e2e/kanban.spec.ts']],
    ['review', 'review.spec.ts', ['src/components/review/ReviewPage.tsx',
      'src/components/review/ReviewEndpointPicker.tsx', 'src/lib/review/adapter.ts',
      'src/lib/review/file-info.ts', 'src/styles/review.css', 'tests/e2e/review-selection.spec.ts', 'tests/e2e/review-isolation.spec.ts']],
    ['review-responsive', 'review-responsive.spec.ts', ['src/components/review/ReviewEndpointPicker.tsx',
      'src/lib/review/labels.ts', 'src/styles/review.css', 'src/styles/tokens.css', 'src/styles/ui-design.css',
      'tests/e2e/review-responsive.spec.ts-snapshots/review-compact-dark-chromium-linux.png']],
    ['mobile-audit', 'mobile-visual-acceptance.spec.ts', ['src/components/code/CodeSidebar.tsx',
      'src/styles/sidebar.css', 'tests/e2e/mobile-visual-acceptance.spec.ts', 'tests/e2e/agent-row-responsive.spec.ts']],
    ['sticky-runway', 'acp-sticky-turn-prompt.spec.ts', ['src/components/code/AgentTranscriptPane.tsx',
      'src/lib/transcript-reading-anchor.ts', 'src/styles/transcript.css', 'tests/e2e/acp-sticky-turn-prompt.spec.ts']],
    ['background-work', 'acp-command-activity.spec.ts', ['shared/chat-turn-state.ts', 'shared/chat-turn-state.js',
      'src/types/agent.ts', 'backend/acp-background-commands.cts', 'backend/agy-background-task-control.cts',
      'tests/e2e/internal/real-agy-background-stop.spec.ts', 'tests/e2e/agent-completion-notifications.spec.ts']],
    ['outbox', 'composer-outbox.spec.ts', ['src/components/code/acp/TranscriptOutbox.tsx',
      'src/components/code/useComposerFollowUpController.ts', 'tests/e2e/composer-outbox.spec.ts', 'tests/e2e/visual-regression.spec.ts']],
  ];
  for (const [name, scenario, files] of owners) {
    for (const file of files) {
      const plan = selectBrowserScreen([file]);
      assert.deepEqual(plan.unmapped, [], file);
      const lane = plan.lanes.find(lane => lane.name === name);
      assert(lane, `${file} must run its ${name} owner`);
      assert(scripts[lane.script].includes(`tests/e2e/${scenario}`), `${name} must execute ${scenario}`);
    }
  }
  assert(scripts['release:fast-screen:review-responsive'].includes('--project=iphone-webkit'));
  assert(scripts['release:fast-screen:conversation-images'].includes('one review strip'));
  assert.deepEqual(selectBrowserScreen(['shared/agent-state-wire.js']).lanes.map(lane => lane.name), ['wire-state']);
  assert(scripts['release:fast-screen:review'].includes('retains the selected Review file after collapse'));
  assert(scripts['release:fast-screen:review'].includes('protects and recovers review drafts'));
  assert(scripts['release:fast-screen:mobile-audit'].includes('New Agent stays on one line'));
  assert(scripts['release:fast-screen:background-work'].includes('notifies once'));
  assert(scripts['release:fast-screen:outbox'].includes('tests/e2e/visual-regression.spec.ts'));
  assert(scripts['release:fast-screen:outbox'].includes('FARMING_PLAYWRIGHT_OUTPUT_DIR'));
  assert.deepEqual(selectBrowserScreen(['src/components/unknown/IssueBoard.tsx']).unmapped,
    ['src/components/unknown/IssueBoard.tsx']);

  const historyUsagePlan = selectBrowserScreen([
    'shared/provider-session-identity.ts',
    'shared/provider-session-identity.js',
    'src/components/code/QuotaStrip.tsx',
    'src/components/code/agent-row-state.ts',
    'src/lib/shared-now.ts',
    'tests/e2e/history-projects.spec.ts',
  ]);
  assert.deepEqual(historyUsagePlan.unmapped, []);
  assert.deepEqual(historyUsagePlan.lanes.map(lane => lane.name),
    ['sidebar', 'history-projects', 'usage', 'background-work']);

  const v22118Plan = selectBrowserScreen([
    'extensions/browser/frontend/BrowserViewer.tsx',
    'shared/agent-goal.ts',
    'shared/agent-goal.js',
    'shared/desktop-contract.ts',
    'shared/playable-media.ts',
    'shared/playable-media.js',
    'src/components/AgentTerminalPane.tsx',
    'src/components/AudioFileCard.tsx',
    'src/components/DesktopConnectionsPanel.tsx',
    'src/components/MediaPlayer.tsx',
    'src/components/code/AgentActivityDock.tsx',
    'src/components/code/AgentGoalDialog.tsx',
    'src/components/code/AgentStatusIndicator.tsx',
    'src/components/code/useAgentReorder.ts',
    'src/hooks/useAgentCompletionNotifications.ts',
    'src/hooks/useWorkspaceMedia.ts',
    'src/lib/terminal-session-client.ts',
    'src/lib/terminal-session-replication.ts',
    'tests/e2e/agent-ordering.spec.ts',
    'tests/e2e/html-preview.spec.ts',
  ]);
  assert.deepEqual(v22118Plan.unmapped, []);
  for (const lane of ['browser-activity', 'structured-composer', 'media-html-preview', 'agent-ordering', 'desktop-app-mode', 'background-work', 'mobile-auth', 'interaction']) {
    assert(v22118Plan.lanes.some(candidate => candidate.name === lane), `missing lane ${lane}`);
  }

  const v22119Plan = selectBrowserScreen([
    'shared/model-proxy.js',
    'shared/model-proxy.ts',
    'src/components/code/DelegatedAgentIcon.tsx',
    'src/components/code/agent-launch-options.ts',
    'src/components/code/project-removal.ts',
    'src/components/code/useMainPageSessionMembershipController.ts',
    'src/lib/main-page-session-mutations.ts',
    'src/lib/pet/star-prompt.ts',
    'tests/e2e/agent-follow-up.spec.ts',
    'tests/e2e/agent-removal-selection.spec.ts',
    'tests/e2e/agent-task-progress.spec.ts',
    'tests/e2e/pet-star-prompt.spec.ts',
  ]);
  assert.deepEqual(v22119Plan.unmapped, []);
  for (const lane of ['delegation', 'task-progress', 'agent-lifecycle-ui', 'launch-homes', 'pet-star-prompt']) {
    assert(v22119Plan.lanes.some(candidate => candidate.name === lane), `missing lane ${lane}`);
  }
});
