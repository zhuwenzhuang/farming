#!/usr/bin/env -S npx tsx
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const useRealAgy = process.env.FARMING_E2E_REAL_AGY === '1';
const agyAuthSource = process.env.FARMING_E2E_AGY_AUTH_SOURCE;
if (useRealAgy && (!agyAuthSource || !fs.statSync(agyAuthSource, { throwIfNoEntry: false })?.isDirectory())) {
  throw new Error('Set FARMING_E2E_AGY_AUTH_SOURCE to the signed-in Antigravity home for the live browser test.');
}
if (useRealAgy && process.env.FARMING_E2E_REAL_CODEX === '1') {
  throw new Error('Run the real Antigravity and Codex cases in separate Playwright instances.');
}

const inheritedPlaywrightConfigDir = process.env.FARMING_PLAYWRIGHT_CONFIG_DIR;
const configDir = inheritedPlaywrightConfigDir
  ? path.resolve(inheritedPlaywrightConfigDir)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'farming-playwright-config-'));
const ownsConfigDir = !inheritedPlaywrightConfigDir;
let agyTestHome: string | undefined;
let cleanedUp = false;
process.on('exit', cleanup);
fs.mkdirSync(configDir, { recursive: true });
const fixtureBinDir = path.join(__dirname, '..', 'tests', 'e2e', 'fixtures');
const useRealCodex = process.env.FARMING_E2E_REAL_CODEX === '1';
fs.writeFileSync(path.join(configDir, 'server.json'), `${JSON.stringify({
  pid: process.pid,
  port: process.env.PORT || process.env.FARMING_PLAYWRIGHT_PORT || '4173',
}, null, 2)}\n`);

process.env.PORT = process.env.PORT || process.env.FARMING_PLAYWRIGHT_PORT || '4173';
process.env.FARMING_BASE_PATH = process.env.FARMING_BASE_PATH || '/farming';
// A Playwright server can be launched from inside a running Farming Agent and
// therefore inherit that server's generic config root. Ignore it and use only the
// isolated lane override or a config root created and owned by this process.
process.env.FARMING_CONFIG_DIR = configDir;
process.env.FARMING_DISABLE_AUTH = process.env.FARMING_DISABLE_AUTH || '1';
if (useRealAgy && agyAuthSource) {
  const loginHome = os.homedir();
  const agyExecutable = execFileSync('/bin/sh', ['-c', 'command -v agy'], { encoding: 'utf8' }).trim();
  const isolatedHome = fs.mkdtempSync(path.join(configDir, 'agy-test-home-'));
  agyTestHome = isolatedHome;
  const agentHome = path.join(isolatedHome, '.gemini', 'antigravity');
  const binDir = path.join(isolatedHome, 'bin');
  fs.mkdirSync(agentHome, { recursive: true, mode: 0o700 });
  for (const name of ['antigravity_state.pbtxt', 'jetski_state.pbtxt', 'installation_id', 'antigravity-oauth-token']) {
    const source = path.join(agyAuthSource, name);
    if (fs.statSync(source, { throwIfNoEntry: false })?.isFile()) {
      fs.writeFileSync(path.join(agentHome, name), fs.readFileSync(source), { mode: 0o600, flag: 'wx' });
    }
  }
  fs.mkdirSync(binDir, { mode: 0o700 });
  // agy needs the OS login home to resolve its local credential. Farming's
  // explicit --gemini_dir and --app_data_dir still select the isolated store.
  fs.writeFileSync(path.join(binDir, 'agy'), [
    '#!/bin/sh',
    'HOME="$FARMING_E2E_AGY_LOGIN_HOME" exec "$FARMING_E2E_AGY_EXECUTABLE" "$@"',
    '',
  ].join('\n'), { mode: 0o700, flag: 'wx' });
  process.env.FARMING_E2E_AGY_LOGIN_HOME = loginHome;
  process.env.FARMING_E2E_AGY_EXECUTABLE = agyExecutable;
  process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ''}`;
  process.env.HOME = isolatedHome;
  process.env.XDG_CONFIG_HOME = path.join(isolatedHome, '.config');
  process.env.XDG_DATA_HOME = path.join(isolatedHome, '.local', 'share');
  process.env.XDG_STATE_HOME = path.join(isolatedHome, '.local', 'state');
  process.env.XDG_CACHE_HOME = path.join(isolatedHome, '.cache');
  delete process.env.AGY_HOME;
  delete process.env.FARMING_E2E_AGY_AUTH_SOURCE;
} else if (!useRealCodex) {
  process.env.FARMING_E2E_FAKE_EXECUTABLES = process.env.FARMING_E2E_FAKE_EXECUTABLES || '1';
  if (process.platform === 'win32') {
    const winBinDir = path.join(configDir, 'e2e-win-bin');
    fs.mkdirSync(winBinDir, { recursive: true });
    const fakeCodexJs = path.join(winBinDir, 'fake-codex.cjs');
    fs.writeFileSync(fakeCodexJs, [
      'const args = process.argv.slice(2);',
      'if (args.includes("--version")) { console.log("codex-cli 0.142.3"); process.exit(0); }',
      'if (args[0] === "login" && args[1] === "status") { console.log("Logged in using fixture"); process.exit(0); }',
      'console.log("Fake Codex 0.142.3 ready");',
      'process.stdin.resume();',
      '',
    ].join('\n'));
    const fakeCodexCmd = path.join(winBinDir, 'codex.cmd');
    fs.writeFileSync(fakeCodexCmd, `@echo off\r\n"${process.execPath}" "${fakeCodexJs}" %*\r\n`);
    process.env.FARMING_CODEX_BIN = fakeCodexCmd;
    const currentPath = process.env.PATH || process.env.Path || '';
    process.env.PATH = `${winBinDir}${path.delimiter}${currentPath}`;
  } else {
    process.env.FARMING_CODEX_BIN = path.join(fixtureBinDir, 'fake-codex');
    process.env.PATH = `${fixtureBinDir}${path.delimiter}${process.env.PATH || ''}`;
  }
}
process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const { server } = require('../backend/server.cjs') as { server: import('node:http').Server };

function sleepSync(ms: number): void {
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, ms);
}

function removeDirSync(dir: string): void {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error as Error;
      sleepSync(100);
    }
  }
  if (lastError) {
    console.warn(`Failed to remove Playwright config dir ${dir}: ${lastError.message}`);
  }
}

function cleanup(): void {
  if (cleanedUp) return;
  cleanedUp = true;
  if (ownsConfigDir) removeDirSync(configDir);
  else if (agyTestHome) removeDirSync(agyTestHome);
}

function shutdown(): void {
  cleanup();
  process.exit(0);
}

server.listen(Number(process.env.PORT), () => {
  console.log(`Farming Playwright server running at http://127.0.0.1:${process.env.PORT}${process.env.FARMING_BASE_PATH}/`);
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
