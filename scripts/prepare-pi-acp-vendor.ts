#!/usr/bin/env -S npx tsx
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const projectRoot = path.join(__dirname, '..');
const expectedVersion = '0.0.36';
const expectedSdkVersion = '0.26.0';
const expectedZodVersion = '4.6.7';
const expectedUpstreamSha256 = '676fae42140b6e5a420e76a359f46156a9d9431c993570dbdbd7efbddbd2927c';
const expectedBundleSha256 = '75ea0692503b80acd78bbfeb459aa867035affc2d498107fa313a72a3d59c96b';
const packageRoot = path.dirname(require.resolve('pi-acp/package.json'));
const packageJsonPath = path.join(packageRoot, 'package.json');
const sourceEntry = path.join(packageRoot, 'dist', 'index.js');
const sourceLicense = path.join(packageRoot, 'LICENSE');
const sdkPackageJsonPath = require.resolve('@agentclientprotocol/sdk/package.json', { paths: [packageRoot] });
const sdkLicense = path.join(path.dirname(sdkPackageJsonPath), 'LICENSE');
const zodPackageJsonPath = require.resolve('zod/package.json', { paths: [projectRoot] });
const zodLicense = path.join(path.dirname(zodPackageJsonPath), 'LICENSE');
const targetDirectory = path.join(projectRoot, 'dist', 'acp');
const targetEntry = path.join(targetDirectory, `pi-acp-${expectedVersion}.mjs`);
const targetLicense = path.join(targetDirectory, 'LICENSE.pi-acp');
const targetSdkLicense = path.join(targetDirectory, 'LICENSE.pi-acp-sdk');
const targetZodLicense = path.join(targetDirectory, 'LICENSE.pi-acp-zod');

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertPackageVersion(packageJsonPathValue: string, expected: string, label: string): void {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPathValue, 'utf8'));
  if (packageJson.version !== expected) {
    throw new Error(`Expected ${label} ${expected}, found ${packageJson.version}`);
  }
}

function replaceExactly(source: string, before: string, after: string, label: string): string {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Expected one reviewed Pi ACP ${label} marker, found ${occurrences}`);
  }
  return source.replace(before, after);
}

function replaceCounted(
  source: string,
  before: string,
  after: string,
  expectedOccurrences: number,
  label: string,
): string {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== expectedOccurrences) {
    throw new Error(
      `Expected ${expectedOccurrences} reviewed Pi ACP ${label} markers, found ${occurrences}`,
    );
  }
  return source.split(before).join(after);
}

function farmingPiPlugin(): esbuild.Plugin {
  return {
    name: 'farming-pi-acp-isolation',
    setup(build) {
      // The protocol imports Zod v4; bind its reviewed validator independently
      // of the adapter package's legacy dependency range.
      build.onResolve({ filter: /^zod(?:\/|$)/ }, args => {
        if (!args.importer.startsWith(`${packageRoot}${path.sep}`)) return;
        return build.resolve(args.path, { kind: args.kind, resolveDir: projectRoot });
      });
      build.onLoad({ filter: /.*/ }, args => {
        if (path.resolve(args.path) !== path.resolve(sourceEntry)) return null;
        let source = fs.readFileSync(args.path, 'utf8');
        const farmingLaunchOptions = [
          'function farmingOptionValue(name) {',
          '  const index = process.argv.indexOf(name);',
          '  return index >= 0 ? String(process.argv[index + 1] || "") : "";',
          '}',
          'const farmingPiCommand = farmingOptionValue("--farming-pi-command");',
          'const farmingPiAcpStateDir = farmingOptionValue("--farming-pi-acp-state-dir");',
          'const farmingAppendSystemPrompt = farmingOptionValue("--farming-append-system-prompt");',
        ].join('\n');
        source = replaceExactly(
          source,
          '#!/usr/bin/env node\n',
          `#!/usr/bin/env node\n${farmingLaunchOptions}\n`,
          'private launch options',
        );
        source = replaceExactly(
          source,
          'const args = ["--mode", "rpc", "--no-themes"];',
          [
            'const args = ["--mode", "rpc", "--no-themes"];',
            '    const farmingSystemPrompt = farmingAppendSystemPrompt.trim();',
            '    if (farmingSystemPrompt) args.push("--append-system-prompt", farmingSystemPrompt);',
          ].join('\n'),
          'system prompt',
        );
        source = replaceExactly(
          source,
          'function getPiAcpDir() {\n  return join(homedir(), ".pi", "pi-acp");\n}',
          [
            'function getPiAcpDir() {',
            '  const configured = farmingPiAcpStateDir.trim();',
            '  return configured ? join(configured) : join(homedir(), ".pi", "pi-acp");',
            '}',
          ].join('\n'),
          'state directory',
        );
        source = replaceExactly(
          source,
          'var pkg = readNearestPackageJson(import.meta.url);',
          `var pkg = { name: "pi-acp", version: "${expectedVersion}" };`,
          'vendored package identity',
        );
        source = replaceCounted(
          source,
          'process.env.PI_ACP_PI_COMMAND',
          'farmingPiCommand || undefined',
          4,
          'Pi executable launch',
        );
        source = replaceExactly(
          source,
          [
            'function walkJsonlFiles(dir, out) {',
            '  let entries;',
            '  try {',
            '    entries = readdirSync(dir, { withFileTypes: true, encoding: "utf8" });',
            '  } catch {',
            '    return;',
            '  }',
            '  for (const e of entries) {',
            '    const name = typeof e.name === "string" ? e.name : String(e.name);',
            '    const p = join3(dir, name);',
            '    if (e.isDirectory()) walkJsonlFiles(p, out);',
            '    else if (e.isFile() && name.endsWith(".jsonl")) out.push(p);',
            '  }',
            '}',
          ].join('\n'),
          [
            'function walkJsonlFiles(dir, out, depth = 0, state = { visited: 0 }) {',
            '  if (depth > 2 || state.visited >= 5000) return;',
            '  let entries;',
            '  try {',
            '    entries = readdirSync(dir, { withFileTypes: true, encoding: "utf8" });',
            '  } catch {',
            '    return;',
            '  }',
            '  for (const e of entries) {',
            '    if (state.visited >= 5000) return;',
            '    state.visited += 1;',
            '    const name = typeof e.name === "string" ? e.name : String(e.name);',
            '    const p = join3(dir, name);',
            '    if (e.isDirectory()) walkJsonlFiles(p, out, depth + 1, state);',
            '    else if (e.isFile() && name.endsWith(".jsonl")) out.push(p);',
            '  }',
            '}',
          ].join('\n'),
          'bounded session scan',
        );
        // Farming keeps adapter-side history reads bounded on both list and restore.
        source = replaceExactly(
          source,
          'const name = pickTitleFromTail(tail) ?? scanSessionInfoNameFromFile(path);\n  return name || pickFallbackTitleFromHead(path);',
          'return pickTitleFromTail(tail);',
          'bounded session title lookup',
        );
        source = replaceExactly(
          source,
          'return isAbsolute2(dir) ? dir : resolve2(agentDir, dir);',
          'return isAbsolute2(dir) ? dir : false;',
          'relative session directory guard',
        );
        source = replaceExactly(
          source,
          'function getPiSessionsDir() {\n  const agentDir = getAgentDir();\n  return readSessionDirFromSettings(agentDir) ?? join3(agentDir, "sessions");\n}',
          [
            'function getPiSessionsDir() {',
            '  const agentDir = getAgentDir();',
            '  const configured = String(process.env.PI_CODING_AGENT_SESSION_DIR || "").trim();',
            '  if (configured) return resolve2(expandHome(configured));',
            '  const settingsSessionDir = readSessionDirFromSettings(agentDir);',
            '  if (settingsSessionDir === false) return null;',
            '  return settingsSessionDir ?? join3(agentDir, "sessions");',
            '}',
          ].join('\n'),
          'session directory',
        );
        source = replaceExactly(
          source,
          '  const sessionsDir = getPiSessionsDir();',
          [
            '  const sessionsDir = getPiSessionsDir();',
            '  if (!sessionsDir) return [];',
          ].join('\n'),
          'disabled relative session directory scan',
        );
        source = replaceExactly(
          source,
          '    child.on("exit", (code, signal) => {',
          '    child.on("close", (code, signal) => {',
          'drain final Pi events before exit',
        );
        source = replaceExactly(
          source,
          [
            '  fail(error) {',
            '    if (this.disposed || this.terminalError) return;',
          ].join('\n'),
          [
            '  emitFarmingTurn(turnId, status, error) {',
            '    this.farmingTurnSequence = (this.farmingTurnSequence || 0) + 1;',
            '    this.emit({ sessionUpdate: "session_info_update", _meta: { farmingTurn: {',
            '      version: 1, sequence: this.farmingTurnSequence, turnId, status, error',
            '    } } });',
            '  }',
            '  finishFarmingBackgroundTurn(status, error) {',
            '    const turnId = this.farmingBackgroundTurnId;',
            '    if (!turnId) return;',
            '    this.farmingBackgroundTurnId = null;',
            '    this.farmingBackgroundError = null;',
            '    this.emitFarmingTurn(turnId, status, error);',
            '  }',
            '  fail(error) {',
            '    if (this.disposed || this.terminalError) return;',
            '    this.finishFarmingBackgroundTurn("failed", error.message);',
          ].join('\n'),
          'autonomous turn identity and process exit settlement',
        );
        source = replaceExactly(
          source,
          [
            '  startTurn(t) {',
            '    this.cancelRequested = false;',
          ].join('\n'),
          [
            '  startTurn(t) {',
            '    this.cancelRequested = false;',
            '    this.farmingSteeringClosed = false;',
          ].join('\n'),
          'open steering for admitted prompt',
        );
        source = replaceExactly(
          source,
          '    if (this.cancelRequested) return false;',
          '    if (this.cancelRequested || this.farmingSteeringClosed) return false;',
          'steering window',
        );
        source = replaceExactly(
          source,
          [
            '          this.untrackedRun = true;',
            '          if (!this.pendingTurn) this.cancelRequested = false;',
          ].join('\n'),
          [
            '          this.untrackedRun = true;',
            '          if (!this.pendingTurn && !this.farmingBackgroundTurnId) {',
            '            this.cancelRequested = false;',
            '            this.farmingBackgroundError = null;',
            '            this.farmingBackgroundTurnId = crypto.randomUUID();',
            '            this.emitFarmingTurn(this.farmingBackgroundTurnId, "started");',
            '          }',
          ].join('\n'),
          'autonomous turn admission',
        );
        source = replaceExactly(
          source,
          [
            '      case "agent_start": {',
            '        if (this.pendingTurn',
          ].join('\n'),
          [
            '      case "agent_start": {',
            '        this.farmingSteeringClosed = false;',
            '        if (this.pendingTurn',
          ].join('\n'),
          'open steering at native turn start',
        );
        source = replaceExactly(
          source,
          [
            '      case "agent_end": {',
            '        break;',
          ].join('\n'),
          [
            '      case "agent_end": {',
            '        if (!ev.willRetry) this.farmingSteeringClosed = true;',
            '        break;',
          ].join('\n'),
          'close steering at native turn end',
        );
        source = replaceExactly(
          source,
          [
            '        const message = ev.message;',
            '        const customText = displayedCustomMessageText(message);',
          ].join('\n'),
          [
            '        const message = ev.message;',
            '        if (this.farmingBackgroundTurnId && message?.role === "assistant") {',
            '          this.farmingBackgroundError = message.stopReason === "error"',
            '            ? stringProp(message, "errorMessage")?.trim() || "Pi turn failed"',
            '            : null;',
            '        }',
            '        const customText = displayedCustomMessageText(message);',
          ].join('\n'),
          'autonomous message error',
        );
        source = replaceExactly(
          source,
          [
            '      case "auto_retry_end": {',
            '        if (ev.success === false) {',
          ].join('\n'),
          [
            '      case "auto_retry_end": {',
            '        if (this.farmingBackgroundTurnId) {',
            '          if (ev.success === true) this.farmingBackgroundError = null;',
            '          if (ev.success === false) this.farmingBackgroundError =',
            '            stringProp(ev, "finalError")?.trim() || this.farmingBackgroundError || "Retry failed.";',
            '        }',
            '        if (ev.success === false) {',
          ].join('\n'),
          'autonomous retry verdict',
        );
        source = replaceExactly(
          source,
          [
            '        if (this.untrackedRun) {',
            '          this.untrackedRun = false;',
          ].join('\n'),
          [
            '        if (this.untrackedRun) {',
            '          this.untrackedRun = false;',
            '          const cancelled = this.cancelRequested || ev.aborted === true;',
            '          const error = cancelled ? null : this.farmingBackgroundError;',
            '          this.finishFarmingBackgroundTurn(cancelled ? "cancelled" : error ? "failed" : "completed", error);',
          ].join('\n'),
          'autonomous turn settlement',
        );
        source = replaceExactly(
          source,
          [
            '    const session = await this.restoreSession(sessionId);',
            '    if (session.isRunning) {',
          ].join('\n'),
          [
            '    const session = this.sessions.maybeGet(sessionId);',
            '    if (session?.isRunning) {',
          ].join('\n'),
          'steering only targets a live session',
        );
        source = replaceExactly(
          source,
          [
            '    if (session.isClosed) return { outcome: "failed" };',
            '    void this.runPrompt({ sessionId, prompt }).catch(',
            '      (error) => this.conn.sessionUpdate({',
            '        sessionId,',
            '        update: {',
            '          sessionUpdate: "agent_message_chunk",',
            '          content: { type: "text", text: `Error: ${toPromptError(error).message}` }',
            '        }',
            '      }).catch(() => {',
            '      })',
            '    );',
            '    return { outcome: "startedNewTurn", detached: true };',
          ].join('\n'),
          '    throw RequestError4.invalidParams("No active Pi turn to steer");',
          'idle steering rejection',
        );
        return { contents: source, loader: 'js' };
      });
    },
  };
}

async function preparePiAcpVendor({ copy = false } = {}): Promise<void> {
  assertPackageVersion(packageJsonPath, expectedVersion, 'pi-acp');
  assertPackageVersion(sdkPackageJsonPath, expectedSdkVersion, '@agentclientprotocol/sdk');
  assertPackageVersion(zodPackageJsonPath, expectedZodVersion, 'zod');
  if (sha256(sourceEntry) !== expectedUpstreamSha256) {
    throw new Error(`Refusing unreviewed pi-acp ${expectedVersion} source bytes`);
  }
  if (!copy) return;

  fs.mkdirSync(targetDirectory, { recursive: true });
  const temporaryEntry = `${targetEntry}.${process.pid}.${Date.now()}.tmp`;
  try {
    await esbuild.build({
      absWorkingDir: packageRoot,
      entryPoints: ['dist/index.js'],
      outfile: temporaryEntry,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
      minify: false,
      legalComments: 'none',
      sourcemap: false,
      plugins: [farmingPiPlugin()],
    });
    const actualSha256 = sha256(temporaryEntry);
    if (actualSha256 !== expectedBundleSha256) {
      throw new Error(
        `Refusing unreviewed Pi ACP bundle bytes: expected ${expectedBundleSha256}, found ${actualSha256}`,
      );
    }
    fs.renameSync(temporaryEntry, targetEntry);
  } finally {
    fs.rmSync(temporaryEntry, { force: true });
  }
  fs.copyFileSync(sourceLicense, targetLicense);
  fs.copyFileSync(sdkLicense, targetSdkLicense);
  fs.copyFileSync(zodLicense, targetZodLicense);
  console.log(`Prepared version-locked Pi ACP runtime at ${targetEntry}`);
}

preparePiAcpVendor({ copy: process.argv.includes('--copy') }).catch(error => {
  console.error((error as Error).message || error);
  process.exitCode = 1;
});
