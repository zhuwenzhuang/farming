#!/usr/bin/env -S npx tsx
import { spawn } from 'node:child_process';
import path from 'node:path';
import { agentCommunicationTestCases } from './agent-communication-test-cases';

interface FastScreenTask {
  name: string;
  command?: string;
  args: string[];
  managedUpgrade?: boolean;
}

const projectRoot = path.resolve(__dirname, '..');
const packageVersion = require(path.join(projectRoot, 'package.json')).version;
const tasks: FastScreenTask[] = [
  {
    name: 'optional agent-reported task progress CLI, lifecycle and wire contracts',
    args: ['--import', 'tsx', 'backend/tests/test-agent-task-progress.ts'],
  },
  {
    name: 'main-page session index ownership and membership reconciliation',
    args: ['--import', 'tsx', 'backend/tests/test-agent-main-page-session-index.ts'],
  },
  {
    name: 'main-page session membership reducer and controller race safety',
    args: ['--import', 'tsx', 'backend/tests/test-main-page-session-race.ts'],
  },
  {
    name: 'live Antigravity background execution verification and task handles',
    args: ['--import', 'tsx', 'backend/tests/test-agy-background-task-ids.ts'],
  },
  {
    name: 'atomic fixture gate publication and exact failure cleanup',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-atomic-test-gate.ts'],
  },
  {
    name: 'autonomous Codex goal completion, cancellation and failure',
    args: ['--import', 'tsx', 'backend/tests/test-codex-acp-goal-lifecycle.ts'],
  },
  {
    name: 'negotiated ACP Chat goal control, concurrency and recovery',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-acp-goal-control.ts'],
  },
  {
    name: 'streaming large Codex rollouts for live peer receipts',
    args: ['--import', 'tsx', 'backend/tests/test-codex-live-peer-receipts.ts'],
  },
  {
    name: 'terminal resize read-only access guard',
    args: ['--import', 'tsx', '--test', 'tests/terminal-session-replication.test.ts'],
  },
  {
    name: 'idle background task indicator and sidebar row display state',
    args: ['--import', 'tsx', 'backend/tests/test-code-agent-row-state.ts'],
  },
  {
    name: 'inline media playback and workspace media refresh contracts',
    args: ['--import', 'tsx', '--test', 'tests/transcript-video-media.test.ts', 'tests/workspace-media.test.ts'],
  },
  {
    name: 'HTML replay preview and passive asset scoping contracts',
    args: ['--import', 'tsx', 'backend/tests/test-workspace-html-preview.ts'],
  },
  {
    name: 'ACP Host fixture selected Node and configured loader ownership',
    args: ['--import', 'tsx', 'backend/tests/test-acp-runtime-host-process.ts'],
  },
  {
    name: 'shared transcript runway, trailing input and reading-anchor geometry',
    args: ['--import', 'tsx', '--test', 'tests/transcript-reading-anchor.test.ts'],
  },
  {
    name: 'Chat delegation, turn receipts, recovery and child cleanup',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-agent-delegation.ts', 'backend/tests/test-agent-delegation-integration.ts'],
  },
  {
    name: 'native Kanban concurrent claims, handoff, archived reopen and hard-loss recovery',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-kanban-concurrency.ts'],
  },
  {
    name: 'native Kanban CLI revision and immutable-record boundaries',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-kanban-cli.ts'],
  },
  {
    name: 'native Kanban product CLI, card API and Harness interoperability',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-kanban-cli-integration.ts', 'backend/tests/test-kanban-board-workflow.ts',
      'backend/tests/test-kanban-project-boards.ts'],
  },
  {
    name: 'native Harness revision, profile and reference isolation',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-kanban-guides.ts'],
  },
  {
    name: 'native Kanban personal mute, reader isolation and read-only authorization',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-kanban-viewer-preferences.ts'],
  },
  {
    name: 'isolated browser copies preserve working-tree additions and deletions',
    args: ['--test', 'scripts/run-playwright-isolated-lanes.test.mjs'],
  },
  {
    name: 'broken submodule diagnostics across supported Git versions',
    args: ['--import', 'tsx', 'backend/tests/test-workspace-submodules.ts'],
  },
  {
    name: 'read-only Composer denial settles correlated delivery',
    args: ['--import', 'tsx', 'backend/tests/test-read-only-access.ts'],
  },
  ...agentCommunicationTestCases.map(({ domain, pattern }) => ({
    name: `A2A process ownership and correlated reply: ${domain}`,
    args: ['--import', 'tsx', '--test', '--test-name-pattern', pattern, 'backend/tests/test-agent-communication-integration.ts'],
  })),
  {
    name: 'production dependency security advisories',
    command: 'npm',
    args: ['audit', '--omit=dev'],
  },
  {
    name: 'bounded automatic WebSocket pong responses',
    args: ['--import', 'tsx', '--test', 'tests/websocket-auto-pong.test.ts'],
  },
  {
    name: 'Project unread counts follow Agent lifecycle and attention state',
    args: ['--import', 'tsx', '--test', 'tests/project-agent-live-summary.test.ts'],
  },
  {
    name: 'ACP streamed answer and Steer chronology',
    args: ['--import', 'tsx', 'backend/tests/test-acp-answer-continuation.ts'],
  },
  {
    name: 'CRT transcript projection preserves consecutive messages in sessions and cards',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-crt-runtime-switch-helpers.ts', 'backend/tests/test-crt-agent-cards.ts'],
  },
  {
    name: 'related-session trailing history turn',
    args: ['--import', 'tsx', 'backend/tests/test-related-session-pagination.ts'],
  },
  {
    name: 'ACP adapter launch, required input and runtime lifecycle ownership',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-acp-runtime.ts'],
  },
  {
    name: 'completed permission fixture history survives exact-session process replacement',
    args: ['--import', 'tsx', 'backend/tests/test-acp-fixture-permission-history.ts'],
  },
  {
    name: 'cold Codex ACP patch-package installation',
    managedUpgrade: true,
    args: ['--import', 'tsx', '--test', 'tests/codex-acp-cold-install.test.ts'],
  },
  {
    name: 'Codex ACP upstream upgrade user input and session writer compatibility',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-codex-acp-upgrade.ts'],
  },
  {
    name: 'Codex ACP descendant archive and historical child reads',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-codex-acp-archive.ts'],
  },
  {
    name: 'Claude ACP exact transcript and subagent cleanup',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'scripts/smoke-claude-acp-process.ts', '--package-root', '.'],
  },
  {
    name: 'fresh Codex startup precedes model-control acceptance',
    args: ['--import', 'tsx', '--test', 'tests/codex-startup-readiness.test.ts', 'tests/codex-model-status.test.ts', 'tests/release-model-profile.test.ts'],
  },
  {
    name: 'Browser component provenance and candidate assembly fences',
    args: ['--import', 'tsx', '--test', 'tests/agent-browser-reuse.test.ts'],
  },
  {
    name: 'native Browser transfer identity and immutable compilation provenance',
    args: ['--import', 'tsx', 'backend/tests/test-release-component-transfer.ts'],
  },
  {
    name: 'Agent attention background persistence and lifecycle recovery',
    args: ['--import', 'tsx', '--test', 'backend/tests/test-acp-agent-scoped-scale.ts', 'backend/tests/test-agent-create-update-recovery-journal.ts'],
  },
  {
    name: 'provider-neutral ACP protocol compatibility',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-acp-protocol-compatibility.ts'],
  },
  {
    name: 'ACP permission defaults and restricted-mode recovery across all providers',
    managedUpgrade: true,
    args: ['--import', 'tsx', '--test', 'backend/tests/test-agent-permission-matrix.ts'],
  },
  {
    name: 'source-inspection contract registration',
    args: ['--import', 'tsx', 'scripts/check-source-inspection-contracts.ts'],
  },
  {
    name: 'Browser production build recipe and failed-test publication fence',
    args: ['--import', 'tsx', '--test', 'tests/agent-browser-build-recipe.test.ts'],
  },
  {
    name: 'persistent workflow observations and transport recovery',
    args: ['--import', 'tsx', '--test', 'tests/release-workflow-monitor.test.ts'],
  },
  {
    name: 'source and packaged Terminal Worker resolution',
    args: ['--import', 'tsx', 'backend/tests/test-terminal-screen-worker.ts'],
  },
  {
    name: 'bounded npm publication evidence and recovery',
    args: ['--import', 'tsx', '--test', 'tests/npm-release-evidence.test.ts', 'tests/npm-runtime-preflight.test.ts', 'tests/npm-mirror-sync.test.ts'],
  },
  {
    name: 'authoritative release lineage',
    args: ['--import', 'tsx', '--test', 'tests/release-lineage.test.ts'],
  },
  {
    name: 'Review patchset state and explicit unreviewed overrides',
    args: ['--import', 'tsx', 'backend/tests/test-review-state-store.ts'],
  },
  {
    name: 'API route registration and access ordering',
    args: ['--import', 'tsx', 'backend/tests/test-server-route-manifest.ts'],
  },
  {
    name: 'shared UI design ownership',
    args: ['--import', 'tsx', 'backend/tests/test-ui-design-ownership.ts'],
  },
  {
    name: 'appearance semantic palette and transcript style ownership',
    args: ['--import', 'tsx', 'backend/tests/test-code-appearance-css-contract.ts'],
  },
  {
    name: 'Agent pane and origin toolbar style ownership',
    args: ['--import', 'tsx', 'backend/tests/test-agent-list-style-ownership.ts'],
  },
  {
    name: 'transcript stylesheet semantic palette ownership',
    args: ['--import', 'tsx', 'backend/tests/test-transcript-style-ownership.ts'],
  },
  {
    name: 'sidebar styles and shared workbench splitter ownership',
    args: ['--import', 'tsx', 'backend/tests/test-sidebar-style-ownership.ts'],
  },
  {
    name: 'native PTY socket publication ownership',
    args: ['--import', 'tsx', 'backend/tests/test-native-pty-publication.ts'],
  },
  {
    name: 'native PTY controller registration admission',
    args: ['--import', 'tsx', 'backend/tests/test-native-pty-connection-admission.ts'],
  },
  {
    name: 'native PTY backpressure and split UTF-8 requests and events',
    args: ['--import', 'tsx', 'backend/tests/test-native-pty-host-backpressure.ts'],
  },
  {
    name: 'concurrent PTY generation allocation and process ownership',
    args: ['--import', 'tsx', 'backend/tests/test-native-pty-generation-lock.ts'],
  },
  {
    name: 'terminal output ordering, reading position and jump to latest',
    args: ['--import', 'tsx', '--test', 'tests/terminal-output-lifecycle.test.ts', 'tests/terminal-checkpoint-write-ordering.test.ts'],
  },
  {
    name: 'shell environment discovery and command argument isolation',
    args: ['--import', 'tsx', 'backend/tests/test-agent-env.ts'],
  },
  {
    name: 'PTY ownership, early process exit and descendant cleanup',
    args: ['--import', 'tsx', 'backend/tests/test-native-pty-process-ownership.ts'],
  },
  {
    name: 'terminal checkpoint native and alternate buffer state',
    args: ['--import', 'tsx', 'backend/tests/test-terminal-screen-state.ts'],
  },
  {
    name: 'Codex Terminal model menu transaction',
    args: ['--import', 'tsx', 'backend/tests/test-codex-terminal-profile.ts'],
  },
  {
    name: 'Terminal uncertain input admission fence',
    args: ['--import', 'tsx', 'backend/tests/test-terminal-uncertain-input-fence.ts'],
  },
  {
    name: 'bounded Desktop command and download lifecycle',
    args: [
      '--import', 'tsx', '--test',
      '--test-name-pattern=local command completion cannot revive|remote bootstrap TERM cleans|desktop release download reports progress',
      'tests/desktop-backend.test.ts',
    ],
  },
  {
    name: 'managed dependency registry policy',
    args: ['scripts/check-release-managed-dependency-updates.mjs'],
  },
  {
    name: 'current bilingual release notes',
    args: ['scripts/verify-release-notes.mjs', packageVersion],
  },
  {
    name: 'CI runtime ownership and immutable Browser launch fixture',
    args: ['--import', 'tsx', 'backend/tests/test-ci-node-version-gate.ts'],
  },
  {
    name: 'release workflow artifact reuse',
    args: ['--import', 'tsx', 'backend/tests/test-release-workflow.ts'],
  },
  {
    name: 'script and fake-Agent harness type boundaries',
    args: ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.scripts-harness.json'],
  },
  {
    name: 'backend test type boundaries',
    args: ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.tests.json'],
  },
  {
    name: 'release package identity',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-cli-release-packaging.ts'],
  },
  {
    name: 'packaged runtime discovery and startup downloads',
    args: ['--import', 'tsx', 'backend/tests/test-runtime-dependency-manager.ts'],
  },
  {
    name: 'Chat turn completion and durable review receipts',
    args: ['--import', 'tsx', 'backend/tests/test-acp-turn-finalization-coordinator.ts'],
  },
  {
    name: 'control API and delegated review',
    args: ['--import', 'tsx', 'backend/tests/test-control-api.ts'],
  },
  {
    name: 'shared session inventory and abandoned readers',
    args: ['--import', 'tsx', 'backend/tests/test-agent-inventories.ts'],
  },
  {
    name: 'session history requests and disconnects',
    args: ['--import', 'tsx', 'backend/tests/test-agent-session-router.ts'],
  },
  {
    name: 'ACP SDK production exports and optional peers',
    args: ['--import', 'tsx', 'backend/tests/test-npm-image-sdk-exports.ts'],
  },
  {
    name: 'Pi ACP fragmented UTF-8 record ownership',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-pi-acp-vendor.ts'],
  },
  {
    name: 'app CLI and third-party dependency notices',
    args: ['--import', 'tsx', 'backend/tests/test-farming-app-cli.ts'],
  },
  {
    name: 'managed dependency policy tests',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-release-managed-dependency-updates.ts'],
  },
  {
    name: 'release note format tests',
    args: ['--import', 'tsx', 'backend/tests/test-release-notes-format.ts'],
  },
  {
    name: 'Scoped Chrome automation and focus isolation',
    args: ['--import', 'tsx', 'backend/tests/test-browser-chrome-extension.ts'],
  },
  {
    name: 'Browser page ownership and cleanup',
    args: ['--import', 'tsx', 'backend/tests/test-agent-browser-runtime.ts'],
  },
  {
    name: 'Browser lifecycle regression',
    args: ['--import', 'tsx', 'backend/tests/test-browser-extension.ts'],
  },
  {
    name: 'Computer Browser lease admission during stop and delete',
    args: ['--import', 'tsx', 'backend/tests/test-computer-extension.ts'],
  },
  {
    name: 'Computer Driver immutable installation and bounded download',
    args: ['--import', 'tsx', 'backend/tests/test-computer-driver-runtime.ts'],
  },
  {
    name: 'Computer Driver rejection and uncertain transport evidence',
    args: ['--import', 'tsx', 'backend/tests/test-computer-driver-errors.ts'],
  },
  {
    name: 'First-run Browser and Computer prerequisite classification',
    args: ['--import', 'tsx', 'backend/tests/test-installation-first-run.ts'],
  },
  {
    name: 'Computer Driver raw manifest provenance and safety metadata',
    args: ['--test', 'scripts/test-generate-computer-tool-manifest.mjs'],
  },
  {
    name: 'Agent update protocol field ownership',
    args: ['--import', 'tsx', 'backend/tests/test-browser-protocol.ts'],
  },
  {
    name: 'Agent broadcast rejects inherited protocol fields',
    args: ['--import', 'tsx', 'backend/tests/test-websocket-agent-change-broadcasts.ts'],
  },
  {
    name: 'Computer Browser relay concurrent clients',
    args: ['--import', 'tsx', 'backend/tests/test-computer-browser-relay.ts'],
  },
  {
    name: 'native hard-stop ownership regression',
    args: ['--import', 'tsx', 'backend/tests/test-config-process-hard-stop.ts'],
  },
  {
    name: 'shared Codex ACP replacement',
    managedUpgrade: true,
    args: ['--import', 'tsx', 'backend/tests/test-acp-shared-codex-adapter.ts'],
  },
  {
    name: 'AIR metadata provider boundary',
    args: ['--import', 'tsx', 'backend/tests/test-acp-session-provider-policy.ts'],
  },
  {
    name: 'Codex paginated image and steering history',
    args: ['--import', 'tsx', 'backend/tests/test-codex-acp-history-images.ts'],
  },
  {
    name: 'Codex large fragmented history transport',
    args: ['--import', 'tsx', 'backend/tests/test-codex-acp-large-history.ts'],
  },
  {
    name: 'ACP live Host controller reconnection',
    args: ['--import', 'tsx', 'backend/tests/test-acp-runtime-host-restart.ts'],
  },
  {
    name: 'Composer admission ordering and completed Turn fence',
    args: ['--import', 'tsx', 'backend/tests/test-composer-follow-up-controller.ts'],
  },
  {
    name: 'Workspace restoration admission and cancellation',
    args: ['--import', 'tsx', '--test', 'tests/workspace-request-admission.test.ts', 'tests/workspace-tree-pages.test.ts'],
  },
  {
    name: 'Workspace view persistence and bounded Transcript reads',
    args: ['--import', 'tsx', '--test', 'tests/workspace-view-state.test.ts', 'tests/acp-transcript-session-pool.test.ts'],
  },
];

async function runTask(task: FastScreenTask): Promise<{ name: string; code: number }> {
  return new Promise((resolve, reject) => {
    const taskEnv = task.args.includes('tests/desktop-backend.test.ts')
      ? { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: path.join(projectRoot, 'node_modules', 'electron', 'dist') }
      : process.env;
    const child = spawn(task.command ?? process.execPath, task.args, {
      cwd: projectRoot,
      env: taskEnv,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) {
        console.error(`${task.name} ended from signal ${signal}`);
        resolve({ name: task.name, code: 1 });
        return;
      }
      resolve({ name: task.name, code: code ?? 1 });
    });
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--managed-upgrade')) {
    throw new Error('Usage: run-release-fast-screen.ts [--managed-upgrade]');
  }
  const selected = args.length === 0 ? tasks : tasks.filter(task => task.managedUpgrade);
  const label = args.length === 0 ? 'Release fast screen' : 'Managed upgrade screen';
  const startedAt = Date.now();
  // Bound process startup pressure just like the full repository test runner.
  // Each task keeps its own deadline; a failed task does not cancel its peers.
  const pending = selected.values();
  const results: Awaited<ReturnType<typeof runTask>>[] = [];
  await Promise.all(Array.from({ length: Math.min(4, selected.length) }, async () => {
    for (const task of pending) results.push(await runTask(task));
  }));
  const failures = results.filter(result => result.code !== 0);
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(2);
  if (failures.length > 0) {
    throw new Error(
      `${label} failed after ${elapsedSeconds}s: ${failures.map(result => result.name).join(', ')}`,
    );
  }
  console.log(`${label} passed ${selected.length} gates in ${elapsedSeconds}s.`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
