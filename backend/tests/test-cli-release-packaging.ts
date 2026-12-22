const assert = require('assert');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function testColdBootstrapSmoke(root: string, appPackageScript: string) {
  const launcher = appPackageScript.match(/cat > "\$\{APP_DIR\}\/farming" <<'EOF'\n([\s\S]*?)\nEOF/);
  assert(launcher, 'app packaging must provide its canonical bootstrap launcher');
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-smoke-bootstrap-test-'));
  try {
    const bundle = path.join(fixture, 'bundle');
    const cli = path.join(fixture, 'cli');
    const tools = path.join(fixture, 'tools');
    const temporaryRoot = path.join(fixture, 'tmp');
    for (const directory of [path.join(bundle, 'scripts'), cli, tools, temporaryRoot]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    fs.writeFileSync(path.join(bundle, 'RELEASE.json'), '{"updateMethod":"npm"}');
    fs.writeFileSync(path.join(bundle, 'farming'), launcher[1], { mode: 0o700 });
    // Installation owns the initial daemon start; subsequent wrapper commands pass through.
    fs.writeFileSync(path.join(bundle, 'scripts/install-release.sh'), `#!/usr/bin/env bash
set -euo pipefail
mkdir -p "$FARMING_INSTALL_DIR"
printf '{}' > "$FARMING_INSTALL_DIR/package.json"
exec "$FARMING_CLI_INSTALL_DIR/farming" daemon
`, { mode: 0o700 });
    fs.writeFileSync(path.join(cli, 'farming'), `#!/usr/bin/env bash
set -euo pipefail
test "$FARMING_TELEMETRY_DISABLED" = 1 || { echo "Release smoke must disable telemetry before $1" >&2; exit 8; }
printf '%s\\t%s\\n' "$HOME" "$1" >> "$FARMING_TEST_TRACE"
case "$1" in
  daemon)
    mkdir -p "$HOME/.farming"
    test ! -f "$HOME/.farming/running"
    touch "$HOME/.farming/running" "$HOME/.farming/settings.json" "$HOME/.farming/.session-token"
    ;;
  --farming-workspace-tree-smoke)
    test -f "$HOME/.farming/running"
    if [ "$FARMING_TEST_WORKER_FAIL" = 1 ]; then exit 7; fi
    printf '{"entries":65,"pages":3,"snapshotStable":true}\\n'
    ;;
  url) printf 'http://127.0.0.1:6696/farming\\n' ;;
  stop) rm -f "$HOME/.farming/running" ;;
  *) exit 9 ;;
esac
`, { mode: 0o700 });
    fs.writeFileSync(path.join(tools, 'curl'), '#!/usr/bin/env bash\nprintf \'{"authRequired":true}\\n\'\n', { mode: 0o700 });
    for (const failWorker of [false, true]) {
      const trace = path.join(fixture, failWorker ? 'failure.tsv' : 'success.tsv');
      const result = spawnSync('bash', [path.join(root, 'scripts/smoke-cli-release.sh'), path.join(bundle, 'farming')], {
        env: {
          ...process.env,
          HOME: path.join(fixture, 'ambient-home'),
          TMPDIR: temporaryRoot,
          PATH: `${tools}${path.delimiter}${process.env.PATH}`,
          FARMING_CLI_INSTALL_DIR: cli,
          FARMING_NPM_PREFIX: '',
          FARMING_INSTALL_DIR: '',
          FARMING_SMOKE_AGENT: '0',
          FARMING_TELEMETRY_DISABLED: '0',
          FARMING_TEST_TRACE: trace,
          FARMING_TEST_WORKER_FAIL: failWorker ? '1' : '0',
        },
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, failWorker ? 7 : 0, result.stderr);
      const calls = fs.readFileSync(trace, 'utf8').trim().split('\n').map((line: string) => line.split('\t'));
      assert.deepEqual(calls.map((call: string[]) => call[1]), failWorker
        ? ['daemon', '--farming-workspace-tree-smoke', 'stop']
        : ['daemon', '--farming-workspace-tree-smoke', 'url', 'stop', 'stop']);
      const ownedHome = calls[0][0];
      assert(ownedHome.startsWith(path.join(temporaryRoot, 'farming-cli-smoke.')));
      assert.equal(path.basename(ownedHome), 'home');
      assert(calls.every((call: string[]) => call[0] === ownedHome));
      assert(!fs.existsSync(ownedHome), 'smoke must clean its exact HOME on success and Worker failure');
      assert.deepEqual(fs.readdirSync(temporaryRoot), []);
      assert(!fs.existsSync(path.join(fixture, 'ambient-home')), 'bootstrap must never touch ambient HOME');
    }
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

function run() {
  const root = path.join(__dirname, '../..');
  const configPath = path.join(root, 'pkg.config.cjs');
  const packageScript = fs.readFileSync(path.join(root, 'scripts/package-cli-release.sh'), 'utf8');
  const appPackageScript = fs.readFileSync(path.join(root, 'scripts/package-release.sh'), 'utf8');
  testColdBootstrapSmoke(root, appPackageScript);
  const npmPackageScript = fs.readFileSync(path.join(root, 'scripts/package-npm-release.sh'), 'utf8');
  const npmSmokeScript = fs.readFileSync(path.join(root, 'scripts/smoke-npm-package.sh'), 'utf8');
  const npmSourceVerificationScript = fs.readFileSync(
    path.join(root, 'scripts/verify-npm-release-source.sh'),
    'utf8',
  );
  const releaseLineageScript = fs.readFileSync(
    path.join(root, 'scripts/verify-release-lineage.sh'),
    'utf8',
  );
  const releasePreparationWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/release.yml'),
    'utf8',
  );
  const releasePublicationWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/publish-release.yml'),
    'utf8',
  );
  const releaseWorkflow = `${releasePreparationWorkflow}\n${releasePublicationWorkflow}`;
  const packageJson = require(path.join(root, 'package.json'));
  const farmingLauncher = fs.readFileSync(path.join(root, 'bin/farming'), 'utf8');
  const bundleCliScript = fs.readFileSync(path.join(root, 'scripts/bundle-cli-runtime.ts'), 'utf8');
  const capabilitySmokeScript = fs.readFileSync(
    path.join(root, 'scripts/smoke-capability-cli-process.ts'),
    'utf8',
  );
  const piAcpSmokeScript = fs.readFileSync(
    path.join(root, 'scripts/smoke-pi-acp-process.ts'),
    'utf8',
  );
  const prepareCodexAcpVendorScript = fs.readFileSync(
    path.join(root, 'scripts/prepare-codex-acp-vendor.ts'),
    'utf8',
  );
  const prepareClaudeAcpVendorScript = fs.readFileSync(
    path.join(root, 'scripts/prepare-claude-acp-vendor.ts'),
    'utf8',
  );
  const preparePiAcpVendorScript = fs.readFileSync(
    path.join(root, 'scripts/prepare-pi-acp-vendor.ts'),
    'utf8',
  );
  const packagedAcpBridge = fs.readFileSync(path.join(root, 'backend/acp/packaged-codex-acp.cts'), 'utf8');
  const packagedClaudeAcpBridge = fs.readFileSync(path.join(root, 'backend/acp/packaged-claude-acp.cts'), 'utf8');
  const packagedPiAcpBridge = fs.readFileSync(path.join(root, 'backend/acp/packaged-pi-acp.cts'), 'utf8');
  const previousEntry = process.env.FARMING_PKG_ENTRY;
  const previousWorkerEntry = process.env.FARMING_PKG_WORKER_ENTRY;
  const previousUsageWorkerEntry = process.env.FARMING_PKG_USAGE_WORKER_ENTRY;
  const previousWorkspaceWorkerEntry = process.env.FARMING_PKG_WORKSPACE_WORKER_ENTRY;
  const previousAgyTaskReaderEntry = process.env.FARMING_PKG_AGY_TASK_READER_ENTRY;

  try {
    process.env.FARMING_PKG_ENTRY = 'backend/farming-app-cli.pkg.js';
    process.env.FARMING_PKG_WORKER_ENTRY = 'backend/terminal-screen-worker-thread.pkg.js';
    process.env.FARMING_PKG_USAGE_WORKER_ENTRY = 'backend/usage-history-worker.pkg.js';
    process.env.FARMING_PKG_WORKSPACE_WORKER_ENTRY = 'backend/workspace-tree-index-worker.pkg.js';
    process.env.FARMING_PKG_AGY_TASK_READER_ENTRY = 'backend/agy-background-task-reader.pkg.js';
    delete require.cache[require.resolve(configPath)];
    const config = require(configPath);

    assert(config.pkg.scripts.includes('backend/farming-app-cli.pkg.js'));
    assert(config.pkg.scripts.includes('backend/terminal-screen-worker-thread.pkg.js'));
    assert(config.pkg.scripts.includes('backend/usage-history-worker.pkg.js'));
    assert(config.pkg.scripts.includes('backend/workspace-tree-index-worker.pkg.js'));
    assert(config.pkg.scripts.includes('backend/agy-background-task-reader.pkg.js'));
    assert(config.pkg.assets.includes('backend/cua-tools.json'));
    assert(config.pkg.assets.includes('backend/farming-agent-bootstrap.md'));
    assert(config.pkg.assets.includes('dist/**/*'));
    assert(config.pkg.assets.includes('node_modules/node-pty/lib/**/*.js'));
    assert(!config.pkg.assets.some((asset: string) => asset.includes('node_modules/ripgrep')));
    assert.strictEqual(config.pkg.fallbackToSource, false);
  } finally {
    if (previousEntry === undefined) delete process.env.FARMING_PKG_ENTRY;
    else process.env.FARMING_PKG_ENTRY = previousEntry;
    if (previousWorkerEntry === undefined) delete process.env.FARMING_PKG_WORKER_ENTRY;
    else process.env.FARMING_PKG_WORKER_ENTRY = previousWorkerEntry;
    if (previousUsageWorkerEntry === undefined) delete process.env.FARMING_PKG_USAGE_WORKER_ENTRY;
    else process.env.FARMING_PKG_USAGE_WORKER_ENTRY = previousUsageWorkerEntry;
    if (previousWorkspaceWorkerEntry === undefined) delete process.env.FARMING_PKG_WORKSPACE_WORKER_ENTRY;
    else process.env.FARMING_PKG_WORKSPACE_WORKER_ENTRY = previousWorkspaceWorkerEntry;
    if (previousAgyTaskReaderEntry === undefined) delete process.env.FARMING_PKG_AGY_TASK_READER_ENTRY;
    else process.env.FARMING_PKG_AGY_TASK_READER_ENTRY = previousAgyTaskReaderEntry;
    delete require.cache[require.resolve(configPath)];
  }

  assert(
    packageScript.includes('--public')
      && packageScript.includes('--no-bytecode')
      && packageScript.includes('--fallback-to-source')
      && packageScript.includes('npm run prepare:packaged-runtimes')
      && packageScript.includes('Failed to generate V8 bytecode.*Use --fallback-to-source')
      && packageScript.includes('refusing to publish a broken CLI'),
    'CLI packaging must avoid host-specific bytecode for cross-target binaries and reject missing code',
  );
  assert(
    releasePreparationWorkflow.includes('uses: docker/setup-qemu-action@v3')
      && releasePreparationWorkflow.includes('Smoke-test Linux arm64 CLI server and native PTY')
      && releasePreparationWorkflow.includes('docker run --rm --platform linux/arm64')
      && releasePreparationWorkflow.includes('farming_${FARMING_RELEASE_VERSION}_linux_arm64'),
    'release preparation must execute the Linux arm64 CLI and native PTY before publishing it',
  );
  assert(
    packagedAcpBridge.includes("PACKAGED_CODEX_ACP_ARG = '--farming-codex-acp'")
      && packagedAcpBridge.includes('omitted its embedded Codex ACP runtime')
      && bundleCliScript.includes("'codex-acp-2.16.1.mjs'")
      && bundleCliScript.includes('/packaged-(?:codex|claude|pi)-acp\\.(?:cjs|cts)$/'),
    'standalone CLI must bundle a hidden entry for the pinned Codex ACP runtime',
  );
  assert(
    packageScript.includes('Packaged CLI failed its native startup self-check'),
    'native CLI targets must execute before their manifest is written',
  );
  assert(
    packagedClaudeAcpBridge.includes("PACKAGED_CLAUDE_ACP_ARG = '--farming-claude-acp'")
      && packagedClaudeAcpBridge.includes('omitted its embedded Claude ACP runtime')
      && bundleCliScript.includes("'claude-agent-acp-0.118.1.mjs'"),
    'standalone CLI must bundle a hidden entry for the pinned Claude ACP runtime',
  );
  const bundleOutputRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-cli-bundle-test-'));
  try {
    execFileSync(
      path.join(root, 'node_modules/.bin/tsx'),
      [path.join(root, 'scripts/bundle-cli-runtime.ts')],
      {
        cwd: root,
        env: {
          ...process.env,
          FARMING_CLI_BUNDLE_ENTRY: path.join(bundleOutputRoot, 'farming-app-cli.pkg.js'),
          FARMING_CLI_BUNDLE_WORKER: path.join(bundleOutputRoot, 'terminal-screen-worker-thread.pkg.js'),
          FARMING_CLI_BUNDLE_USAGE_WORKER: path.join(bundleOutputRoot, 'usage-history-worker.pkg.js'),
          FARMING_CLI_BUNDLE_DOCUMENT_WORKER: path.join(bundleOutputRoot, 'document-extraction-worker.pkg.js'),
          FARMING_CLI_BUNDLE_WORKSPACE_WORKER: path.join(bundleOutputRoot, 'workspace-tree-index-worker.pkg.js'),
          FARMING_CLI_BUNDLE_AGY_TASK_READER: path.join(bundleOutputRoot, 'agy-background-task-reader.pkg.js'),
        },
        stdio: 'pipe',
      },
    );
    const filesSmoke = JSON.parse(execFileSync(process.execPath,
      [path.join(bundleOutputRoot, 'farming-app-cli.pkg.js'), '--farming-workspace-tree-smoke'],
      { cwd: bundleOutputRoot, env: { ...process.env, FARMING_PACKAGED_RUNTIME: '1' }, encoding: 'utf8', timeout: 30_000 }));
    assert.equal(filesSmoke.entries, 65);
    assert(filesSmoke.pages > 1);
    assert.equal(filesSmoke.snapshotStable, true);
    assert(fs.statSync(path.join(bundleOutputRoot, 'agy-background-task-reader.pkg.js')).size > 0);
  } finally {
    fs.rmSync(bundleOutputRoot, { recursive: true, force: true });
  }
  assert(
    packagedPiAcpBridge.includes("PACKAGED_PI_ACP_ARG = '--farming-pi-acp'")
      && packagedPiAcpBridge.includes('omitted its embedded Pi ACP runtime')
      && bundleCliScript.includes("'pi-acp-0.0.36.mjs'")
      && preparePiAcpVendorScript.includes('--farming-pi-acp-state-dir')
      && preparePiAcpVendorScript.includes('--farming-append-system-prompt')
      && preparePiAcpVendorScript.includes('--farming-pi-command')
      && preparePiAcpVendorScript.includes('PI_CODING_AGENT_SESSION_DIR')
      && preparePiAcpVendorScript.includes('farmingPiCommand || undefined')
      && preparePiAcpVendorScript.includes('state.visited >= 5000')
      && preparePiAcpVendorScript.includes('Farming keeps adapter-side history reads bounded')
      && preparePiAcpVendorScript.includes('if (settingsSessionDir === false) return null;'),
    'standalone CLI must bundle the isolated, pinned Pi ACP runtime',
  );
  assert(
    prepareCodexAcpVendorScript.includes('outfile: temporaryEntry')
      && prepareCodexAcpVendorScript.includes('fs.renameSync(temporaryEntry, targetEntry)')
      && !prepareCodexAcpVendorScript.includes('fs.copyFileSync(sourceEntry, targetEntry)'),
    'Codex ACP vendor preparation must atomically replace a potentially live adapter entry',
  );
  const preparedCodexAcpSha256 = prepareCodexAcpVendorScript.match(
    /const expectedBundleSha256 = '([a-f0-9]{64})';/,
  )?.[1];
  assert(preparedCodexAcpSha256, 'Codex vendor preparation must retain its reviewed digest');
  assert(
    npmSmokeScript.includes(`const expectedCodexVendor = '${preparedCodexAcpSha256}';`),
    'npm package smoke must verify the same reviewed Codex ACP bytes',
  );
  const preparedClaudeAcpSha256 = prepareClaudeAcpVendorScript.match(
    /const expectedBundleSha256 = '([a-f0-9]{64})';/,
  )?.[1];
  assert(preparedClaudeAcpSha256, 'Claude vendor preparation must retain its reviewed digest');
  assert(
    npmSmokeScript.includes(`const expectedClaudeVendor = '${preparedClaudeAcpSha256}';`),
    'npm package smoke must verify the same reviewed Claude ACP bytes',
  );
  assert(
    appPackageScript.includes(
      'cp "${PROJECT_ROOT}/backend/usage-history-scanner.generated.js"',
    ),
    'standard App packaging must include the generated TypeScript usage scanner',
  );
  assert(
    appPackageScript.includes('FARMING_RELEASE_STAGE_ROOT must be an absolute path.')
      && appPackageScript.includes('PRESERVE_STAGE_ROOT=true'),
    'release packaging must support a retained exact assembly directory for smoke testing without re-extraction',
  );
  assert(
    appPackageScript.includes('runtime_path="${source_path%.cts}.cjs"')
      && appPackageScript.includes('Generated backend runtime is missing: ${runtime_path}')
      && appPackageScript.includes('"${PROJECT_ROOT}/extensions/browser/backend"')
      && appPackageScript.includes('"${PROJECT_ROOT}/extensions/computer/backend"')
      && appPackageScript.includes('"${PROJECT_ROOT}/extensions/language-server/backend"')
      && appPackageScript.includes('"${PROJECT_ROOT}/extensions/shared-config/backend"')
      && appPackageScript.includes('"${PROJECT_ROOT}/extensions/a2a/backend"'),
    'standard App packaging must include every generated built-in extension runtime module',
  );
  assert(
    packageScript.includes('smoke-codex-acp-process.ts')
      && packageScript.includes('--arg --farming-codex-acp')
      && packageScript.includes('smoke-claude-acp-process.ts')
      && packageScript.includes('--arg --farming-claude-acp')
      && packageScript.includes('smoke-pi-acp-process.ts')
      && packageScript.includes('--arg --farming-pi-acp'),
    'native CLI targets must complete Codex, Claude, and Pi ACP initialize handshakes before their manifest is written',
  );
  assert(
    piAcpSmokeScript.includes("request(2, 'session/new'")
      && piAcpSmokeScript.includes('FARMING_FAKE_PI_LOG')
      && piAcpSmokeScript.includes('--farming-append-system-prompt')
      && piAcpSmokeScript.includes('--farming-pi-command')
      && !piAcpSmokeScript.includes('PI_ACP_PI_COMMAND')
      && piAcpSmokeScript.includes("path.join(adapterState, 'session-map.json')")
      && piAcpSmokeScript.includes("path.join(globalHome, '.pi', 'pi-acp', 'session-map.json')"),
    'Pi ACP package smoke must open a real adapter-to-Pi RPC session and prove bootstrap and state isolation',
  );
  assert(
    packageScript.includes('LICENSE.pi-acp LICENSE.pi-acp-sdk LICENSE.pi-acp-zod')
      && packageScript.includes('Standalone CLI release omitted required Pi ACP license'),
    'standalone CLI releases must ship every license embedded by the Pi ACP bundle',
  );
  assert(
    releaseWorkflow.includes(
      'for companion in LICENSE THIRD_PARTY_NOTICES.md LICENSE.pi-acp LICENSE.pi-acp-sdk LICENSE.pi-acp-zod',
    )
      && releaseWorkflow.includes('cp "releases/${FARMING_RELEASE_VERSION}/${companion}" release-upload/'),
    'GitHub releases must publish the standalone CLI notices and every embedded Pi ACP license',
  );
  assert(
    packageScript.includes('smoke-capability-cli-process.ts')
      && packageScript.includes('cp "${SOURCE_COMPUTER_TOOLS}" "${BUNDLE_COMPUTER_TOOLS}"')
      && npmSmokeScript.includes('smoke-capability-cli-process.ts')
      && capabilitySmokeScript.includes('runtimeExecutableInvocation(')
      && capabilitySmokeScript.includes('process.env.FARMING_NODE_BIN || process.execPath')
      && !packageScript.includes('smoke-browser-mcp-process.ts')
      && !npmSmokeScript.includes('smoke-browser-mcp-process.ts')
      && !npmSmokeScript.includes('smoke-computer-mcp-process.ts')
      && fs.existsSync(path.join(root, 'scripts/smoke-capability-cli-process.ts')),
    'native CLI and npm packages must smoke Browser and Computer through CLI-only contracts',
  );
  assert(
    packageScript.includes('--farming-usage-history-smoke')
      && packageScript.includes('Usage History worker + SQLite smoke'),
    'native CLI targets must run the packaged Usage worker through SQLite before release',
  );
  assert.deepStrictEqual(
    [...packageJson.bundledDependencies].sort(),
    Object.keys(packageJson.dependencies).sort(),
    'npm packages must bundle every direct production dependency',
  );
  assert.deepStrictEqual(
    [...packageJson.bundleDependencies].sort(),
    [...packageJson.bundledDependencies].sort(),
    'npm canonical bundleDependencies and its compatibility alias must stay aligned',
  );
  assert(
    npmSmokeScript.includes('--ignore-scripts')
      && npmSmokeScript.includes("grep -q '^npm warn allow-scripts'")
      && npmSmokeScript.includes('frontend/skins/crt/index.html')
      && npmSmokeScript.includes('/farming/crt/shared/agent-state-bridge.js')
      && npmSmokeScript.includes('/farming/crt/shared/runtime-paths.js')
      && npmSmokeScript.includes('/farming/crt/styles/monochrome-green.css')
      && npmSmokeScript.includes('managedRipgrepPath(platform, { FARMING_PACKAGED_RUNTIME_ROOT: root })')
      && npmSmokeScript.includes("grep -q '^ripgrep 15\\.2\\.0'")
      && npmSmokeScript.includes('node --import tsx "${PROJECT_ROOT}/scripts/assert-no-bundled-agent-clis.ts"')
      && !npmSmokeScript.includes('node_modules/.bin/tsx')
      && !npmSmokeScript.includes('FARMING_SKIP_INSTALL_RUNTIME_PREPARE=1'),
    'npm package smoke must disable lifecycle scripts, serve CRT assets, and keep TypeScript verification compatible with loader-aware Node',
  );
  assert(
    packageJson.scripts?.preinstall == null
      && packageJson.scripts?.install == null
      && packageJson.scripts?.postinstall == null
      && !packageJson.files.includes('scripts/prepare-installed-runtime.cjs')
      && packageJson.scripts?.['prepare:packaged-runtimes'],
    'npm install must be lifecycle-script-free and release packaging must prepare runtime artifacts',
  );
  assert(
    packageJson.scripts?.['prepare:ripgrep-runtime']
      && packageJson.scripts?.['build:assets'].split(' && ').includes('vite build')
      && packageJson.scripts?.build.split(' && ').indexOf('npm run prepare:ripgrep-runtime')
        > packageJson.scripts?.build.split(' && ').indexOf('npm run build:assets')
      && packageJson.scripts?.pretest.includes('prepare:ripgrep-runtime')
      && packageJson.scripts?.['prepare:packaged-runtimes'],
    'source builds must prepare ripgrep after Vite clears dist, while tests, npm, and target releases also prepare it',
  );
  assert(
    !packageJson.scripts.prebuild.includes('prepare:acp-vendor')
      && packageJson.scripts['build:assets'].indexOf('prepare:acp-vendor') > packageJson.scripts['build:assets'].indexOf('vite build')
      && packageJson.scripts['build:package'] === 'npm run prebuild && npm run build:assets'
      && packageJson.scripts.prepack.includes('npm run build:package && npm run prepare:packaged-runtimes')
      && packageScript.includes('npm run build:package')
      && appPackageScript.includes('npm run build:package')
      && !packageScript.includes('npm run prepare:ripgrep-runtime'),
    'builds prepare ACP only after Vite; packaging prepares target runtimes once through the packaged-runtime owner',
  );
  assert(
    farmingLauncher.includes('FARMING_PACKAGED_RUNTIME_ROOT')
      && farmingLauncher.includes("FARMING_RUNTIME_DOWNLOAD_POLICY = 'forbid'")
      && Object.keys(packageJson.optionalDependencies || {}).filter(name => name.startsWith('@openai/codex-')).length === 6
      && Object.keys(packageJson.optionalDependencies || {}).filter(name => name.startsWith('@anthropic-ai/claude-agent-sdk-')).length === 8,
    'npm launches must resolve exact declarative platform runtimes without startup downloads',
  );
  assert(
    npmPackageScript.includes('npm ci --omit=dev --omit=optional --ignore-scripts')
      && npmPackageScript.includes('delete rootManifest.overrides')
      && npmPackageScript.includes('rootManifest.gitHead = gitSha')
      && packageJson.overrides?.['@hono/node-server'] === '2.1.13'
      && !npmPackageScript.includes("['@hono/node-server', rootManifest.overrides?.['@hono/node-server']]")
      && npmPackageScript.includes("'monaco-editor', 'dompurify', 'npm'")
      && npmPackageScript.includes('package/dist/frontend-licenses.txt')
      && npmPackageScript.includes("expressManifest.version !== '5.2.1'")
      && npmPackageScript.includes("bodyParserManifest.version !== '2.4.0'")
      && npmPackageScript.includes("qsManifest.version !== '6.16.1'"),
    'npm packaging must stage the locked production tree, exclude build-only runtime trees while preserving frontend notices, and pin the reviewed Express body-parsing chain',
  );
  assert(
    npmSmokeScript.includes('PACKAGE_TARBALL="${1:-}"')
      && npmSmokeScript.includes('scripts/package-npm-release.sh')
      && npmSmokeScript.includes('npm release tarball not found')
      && releaseWorkflow.match(/npm run release:npm:pack/g)?.length === 1
      && releaseWorkflow.includes('npm run release:npm:smoke -- "${package_tarball}"')
      && releaseWorkflow.includes('name: farming-npm-${{ inputs.release_version }}')
      && releaseWorkflow.includes('npm publish "./${package_tarball}"')
      && releaseWorkflow.includes('npm-release-evidence.mjs verify'),
    'npm smoke and publication must consume the same staged tarball',
  );
  assert(
    npmSourceVerificationScript.includes('attempt <= MAX_ATTEMPTS')
      && npmSourceVerificationScript.includes('if [[ -n "${published_sha}" ]]')
      && npmSourceVerificationScript.includes('sleep "${RETRY_DELAY_SECONDS}"')
      && releaseWorkflow.match(/bash scripts\/verify-npm-release-source\.sh/g)?.length === 1
      && releaseWorkflow.includes('node scripts/npm-release-evidence.mjs verify')
      && releaseWorkflow.match(/node scripts\/npm-release-evidence\.mjs watch/g)?.length === 1,
    'release source verification must retry missing npm gitHead metadata and reject a conflicting revision',
  );
  assert(
    npmSmokeScript.includes('FARMING_NATIVE_PTY_HOST_PERSIST=0')
      && npmSmokeScript.includes('-- /bin/bash')
      && npmSmokeScript.includes("method: 'ping'")
      && npmSmokeScript.includes("message.id !== 'npm-smoke-ping'")
      && npmSmokeScript.includes('wait_for_process_exit "${SERVER_PID}" "Farming server"')
      && npmSmokeScript.includes('wait_for_process_exit "${NATIVE_HOST_PID}" "native PTY host"')
      && npmSmokeScript.includes('wait_for_process_exit "${MAIN_BASH_PID}" "Main bash"'),
    'npm package smoke must opt out of persistent PTY hosting and prove its Server, host, and Main bash all exit',
  );

  for (const scriptName of fs.readdirSync(path.join(root, 'scripts')).filter(name => name.endsWith('.sh'))) {
    execFileSync('bash', ['-n', path.join(root, 'scripts', scriptName)], { stdio: 'pipe' });
  }

  assert(
    releaseLineageScript.includes('refs/remotes/origin/main')
      && releaseLineageScript.includes('merge-base --is-ancestor')
      && releaseLineageScript.includes('FARMING_RELEASE_INTEGRATION_REF')
      && releaseLineageScript.includes('Release lineage check skipped')
      && !appPackageScript.includes('verify-release-lineage.sh')
      && !packageScript.includes('verify-release-lineage.sh')
      && !npmPackageScript.includes('verify-release-lineage.sh')
      && releasePreparationWorkflow.includes('Verify candidate is integrated into main')
      && releasePublicationWorkflow.includes('Verify candidate is integrated into main')
      && releaseWorkflow.includes('fetch-depth: 0'),
    'release lineage check must be opt-in via FARMING_RELEASE_INTEGRATION_REF and enforced only in formal GitHub workflows',
  );

  console.log('✓ CLI packaging keeps executable source fallback and fails closed on missing code');
}

run();
