#!/usr/bin/env node
// After preparing the pinned ACP vendor and runtime, run with --preflight or
// FARMING_REAL_CODEX_BACKGROUND=1 to submit one billed Luna turn. macOS only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { AcpRuntime } = require('../backend/acp-runtime.cjs');
const { farmingConfigDir } = require('../backend/storage-layout.cjs');
const { MANIFEST, dependencyCacheDir, dependencyPlatformKey, runtimePlatformKey, verifyExecutable } =
  require('../backend/runtime-dependency-manager.cjs');

const [option, ...extraOptions] = process.argv.slice(2);
const preflight = option === '--preflight';
assert(!extraOptions.length && (preflight || option === undefined), 'Expected --preflight or no arguments');
assert(preflight || process.env.FARMING_REAL_CODEX_BACKGROUND === '1', 'Set FARMING_REAL_CODEX_BACKGROUND=1 to submit one billed turn');
assert.equal(process.platform, 'darwin', 'This smoke uses the macOS sandbox to reference an existing login read-only');

const hostHome = os.homedir();
const originalAuth = fs.realpathSync(path.join(process.env.CODEX_HOME || path.join(hostHome, '.codex'), 'auth.json'));
const authDigest = () => createHash('sha256').update(fs.readFileSync(originalAuth)).digest('hex');
const originalDigest = authDigest();
const dependency = MANIFEST.dependencies.codex;
const platform = dependencyPlatformKey('codex', runtimePlatformKey(), process.env);
const binary = fs.realpathSync(process.env.FARMING_CODEX_BIN || path.join(
  dependencyCacheDir(farmingConfigDir(), 'codex', dependency.version, platform), dependency.artifacts[platform].entry,
));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-codex-background-'));
const home = path.join(root, 'home');
const codexHome = path.join(root, 'codex');
const configDir = path.join(root, 'config');
const cwd = path.join(root, 'workspace');
const runtime = new AcpRuntime({ initializeTimeoutMs: 18000, sessionSetupTimeoutMs: 18000, requestTimeoutMs: 15000 });
const model = 'gpt-5.6-luna';
const reasoningEffort = 'low';
const agentId = 'codex-background-smoke';
let timeout;

try {
  for (const dir of [home, codexHome, configDir, cwd]) fs.mkdirSync(dir, { mode: 0o700 });
  fs.symlinkSync(originalAuth, path.join(codexHome, 'auth.json'));
  fs.writeFileSync(path.join(codexHome, 'config.toml'), `cli_auth_credentials_store = "file"\nmodel = "${model}"\nmodel_reasoning_effort = "${reasoningEffort}"\n`);
  const profile = path.join(root, 'read-only-auth.sb');
  fs.writeFileSync(profile, `(version 1)\n(allow default)\n(deny file-write* (literal ${JSON.stringify(originalAuth)}))\n`);
  const executable = path.join(root, 'codex-read-only-auth');
  const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
  fs.writeFileSync(executable, `#!/bin/sh\nexec /usr/bin/sandbox-exec -f ${shellQuote(profile)} ${shellQuote(binary)} "$@"\n`, { mode: 0o700 });
  const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: codexHome, TMPDIR: root };
  const verified = await verifyExecutable(executable, dependency.version, { env });
  assert(verified.valid, `Expected runnable Codex ${dependency.version}`);
  execFileSync(executable, ['login', 'status'], { cwd, env, stdio: 'ignore', timeout: 12000 });

  const prepared = await runtime.prepareAgent({ agentId, provider: 'codex', executable, configDir, cwd,
    projectWorkspace: cwd, providerHomePath: codexHome, approvalMode: 'full', model, reasoningEffort, env });
  assert(prepared.sessionId, 'Codex did not open an authenticated session');
  const options = () => runtime.getSession(agentId).configOptions;
  const modelOption = () => options().find(option => option.category === 'model' || option.id === 'model');
  const effortOption = () => options().find(option => /reasoning|effort/.test(`${option.category} ${option.id}`));
  const selectedModel = modelOption();
  const selectedEffort = effortOption();
  assert(selectedModel && selectedEffort, 'Codex did not report the model and reasoning options');
  if (selectedModel.currentValue !== model) await runtime.setSessionConfigOption(agentId, selectedModel.id, model);
  if (selectedEffort.currentValue !== reasoningEffort) {
    await runtime.setSessionConfigOption(agentId, selectedEffort.id, reasoningEffort);
  }
  assert.equal(modelOption()?.currentValue, model);
  assert.equal(effortOption()?.currentValue, reasoningEffort);

  if (preflight) {
    console.log(`Codex ${verified.version} is authenticated and reports ${model} with ${reasoningEffort} reasoning.`);
  } else {
    const marker = randomUUID();
    const filename = 'background-proof.txt';
    const proof = path.join(cwd, filename);
    let detachedBeforeProof = false;
    let settledBeforeProof = false;
    runtime.on('agent-runtime', event => {
      if (fs.existsSync(proof)) return;
      if (event.state === 'working' && event.detachedCommands > 0) detachedBeforeProof = true;
      if (event.state === 'idle') settledBeforeProof = true;
    });

    const command = `sleep 7; printf '%s' '${marker}' > ${filename}`;
    const result = await Promise.race([
      runtime.prompt(agentId, [{ type: 'text', text:
        `Use the shell tool in this temporary workspace to run exactly ${JSON.stringify(command)}. Set its initial wait to 1000 ms so it returns a running session. Poll that session until the command exits, then reply DONE. Do not use subagents, access the network, or touch any other files.` }]),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Background proof deadline exceeded')), 60000);
      }),
    ]);
    const session = runtime.getSession(agentId);
    assert(detachedBeforeProof, 'Farming did not report a running detached command before it wrote the proof');
    assert(!settledBeforeProof, 'Farming reported idle before the command wrote the proof');
    assert.equal(fs.readFileSync(proof, 'utf8'), marker);
    assert.equal(result.stopReason, 'end_turn');
    assert.equal(session.state, 'idle');
    assert.equal(session.chatTurn?.status, 'completed');
    assert.equal(session.detachedCommands, 0);
    console.log(`Codex ${verified.version} reported the detached command, wrote the expected proof, and then completed the turn.`);
  }
} finally {
  clearTimeout(timeout);
  try {
    await runtime.dispose();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    assert.equal(authDigest(), originalDigest, 'The original Codex login changed during the smoke');
  }
}
