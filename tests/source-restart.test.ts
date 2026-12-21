import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { create } from 'tar';
import projectPackage from '../package.json';

test('npm restart reconciles source dependencies before stopping Farming', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-restart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name: string) => path.join(root, name);
  const read = (name: string) => fs.readFileSync(file(name), 'utf8');
  const write = (name: string, data: string) => fs.writeFileSync(file(name), data);
  fs.mkdirSync(file('scripts'));
  for (const script of ['scripts/ensure-source-dependencies.mjs', 'scripts/run-with-env.mjs']) {
    fs.copyFileSync(path.join(__dirname, '..', script), file(script));
  }
  // Exercise the actual restart chain, replacing only the global stop and server.
  const scripts = {
    restart: projectPackage.scripts.restart,
    'stop:all': 'node record.cjs stop',
    start: 'node record.cjs start',
  };
  write('record.cjs', `
    const version = require('./node_modules/adapter/package.json').version;
    require('node:fs').appendFileSync('events', process.argv[2] + ' ' + version + '\\n');
  `);
  function npm(args: string[], success = true) {
    const isWin = process.platform === 'win32';
    const result = spawnSync(isWin ? 'npm.cmd' : 'npm', args, {
      cwd: root, encoding: 'utf8', timeout: 15_000, shell: isWin,
      env: { ...process.env, npm_config_cache: file('cache'), npm_config_offline: 'true',
        npm_config_audit: 'false', npm_config_fund: 'false', NODE_ENV: 'production' },
    });
    assert.ifError(result.error);
    assert.equal(result.status === 0, success, result.stdout + result.stderr);
  }
  fs.mkdirSync(file('package'));
  async function pin(version: string) {
    write('package/package.json', JSON.stringify({ name: 'adapter', version, bin: { adapter: 'cli.js' } }));
    write('package/cli.js', '#!/usr/bin/env node\n');
    await create({ cwd: root, gzip: true, file: file(`${version}.tgz`) }, ['package']);
    write('package.json', JSON.stringify({
      name: 'restart-fixture', version: '1.0.0', scripts,
      devDependencies: { adapter: `file:${version}.tgz` },
    }));
    npm(['install', '--package-lock-only', '--include=dev']);
  }
  function restartAt(version: string) {
    write('events', '');
    const manifests = ['package.json', 'package-lock.json'].map(file);
    for (const manifest of manifests) fs.utimesSync(manifest, 1, 1);
    npm(['restart']);
    assert.equal(read('events'), `stop ${version}\nstart ${version}\n`);
    for (const manifest of manifests) assert.equal(fs.statSync(manifest).mtimeMs, 1000);
  }

  await pin('2.14.1');
  restartAt('2.14.1');
  fs.mkdirSync(file('node_modules/.cache/farming'), { recursive: true });
  write('node_modules/.cache/farming/native', 'verified');
  await pin('2.16.1');
  restartAt('2.16.1');
  assert.equal(read('node_modules/.cache/farming/native'), 'verified');

  // The warm path must not even run npm install or rewrite npm's hidden lock.
  const hidden = file('node_modules/.package-lock.json');
  fs.utimesSync(hidden, 1, 1);
  restartAt('2.16.1');
  assert.equal(fs.statSync(hidden).mtimeMs, 1000);
  write('node_modules/adapter/package.json', JSON.stringify({ name: 'adapter', version: '2.14.1' }));
  restartAt('2.16.1');
  fs.rmSync(file('node_modules/adapter'), { recursive: true });
  restartAt('2.16.1');
  fs.unlinkSync(file('node_modules/.bin/adapter'));
  restartAt('2.16.1');
  assert.ok(fs.existsSync(file('node_modules/.bin/adapter')));

  await pin('2.17.0');
  fs.renameSync(file('2.17.0.tgz'), file('unavailable'));
  fs.rmSync(file('cache'), { recursive: true, force: true });
  write('events', '');
  npm(['restart'], false);
  assert.equal(read('events'), '');
  fs.renameSync(file('unavailable'), file('2.17.0.tgz'));
  restartAt('2.17.0');
});
