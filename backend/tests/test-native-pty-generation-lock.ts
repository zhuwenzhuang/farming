import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  allocateNativePtyControllerGeneration,
  allocateNativePtyRuntimeGeneration,
} from '../native-pty-controller-generation.cjs';
import * as storage from '../storage-layout.cjs';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

async function verify(kind: 'controller' | 'runtime') {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'farming-generation-lock-'));
  const allocate = kind === 'controller' ? allocateNativePtyControllerGeneration : allocateNativePtyRuntimeGeneration;
  const file = kind === 'controller' ? storage.nativePtyControllerGenerationFile(root) : storage.nativePtyRuntimeGenerationFile(root);
  const lock = kind === 'controller' ? storage.nativePtyControllerGenerationLockDir(root) : storage.nativePtyRuntimeGenerationLockDir(root);
  const rename = fs.promises.rename;
  const renameSync = fs.renameSync;
  const entered = deferred();
  const resume = deferred();
  const pending: Promise<number>[] = [];
  let firstWrite = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    fs.promises.rename = async (source, target) => {
      if (target === file && firstWrite) {
        firstWrite = false;
        entered.resolve();
        await resume.promise;
      }
      return rename(source, target);
    };
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('generation lock test did not reach contention')), 3000);
    });
    const first = allocate(root);
    pending.push(first);
    await Promise.race([entered.promise, deadline]);
    const holder = await fs.promises.readFile(path.join(lock, 'owner.json'), 'utf8');
    const old = new Date(Date.now() - 31_000);
    await fs.promises.utimes(lock, old, old);
    let publications = 0;
    fs.renameSync = (source, target) => {
      if (target === lock) publications++;
      return renameSync(source, target);
    };
    for (let i = 1; i < 16; i++) pending.push(allocate(root));
    const independent = kind === 'controller' ? allocateNativePtyRuntimeGeneration : allocateNativePtyControllerGeneration;
    assert.equal(await Promise.race([independent(root), deadline]), 1, 'another counter can progress');
    assert.equal(publications, 0, 'local waiters should not contend with their own process');
    const modulePath = path.resolve(__dirname, '..', 'process-owned-file-lock.cjs');
    execFileSync(process.execPath, ['-e', `
      const { acquireProcessFileLock, UPDATE_STATE_LOCK_ERROR_CODE } = require(process.argv[1]);
      require('node:assert/strict').throws(
        () => acquireProcessFileLock(process.argv[2], { lockTimeoutMs: 0 }),
        error => error.code === UPDATE_STATE_LOCK_ERROR_CODE && error.message.includes('live PID')
      );
    `, modulePath, lock.slice(0, -'.lock'.length)], { timeout: 3000 });
    assert.equal(await fs.promises.readFile(path.join(lock, 'owner.json'), 'utf8'), holder);
    resume.resolve();
    assert.deepEqual(await Promise.all(pending), Array.from({ length: 16 }, (_, index) => index + 1));
    assert.equal(publications, 15, 'each waiter still publishes its own file claim exactly once');
    assert.equal(Number(await fs.promises.readFile(file, 'utf8')), 16);
    assert.equal(fs.existsSync(lock), false);
    clearTimeout(timer);
    fs.promises.rename = rename;
    fs.renameSync = renameSync;

    // A killed owner is recovered from its exact recorded identity, not age.
    const child = spawn(process.execPath, ['-e', `
      require(process.argv[1]).acquireProcessFileLock(process.argv[2]);
      process.stdout.write('ready');
      setInterval(() => {}, 1000);
    `, modulePath, lock.slice(0, -'.lock'.length)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(child, 'exit');
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        once(child.stdout!, 'data'),
        exited.then(() => { throw new Error('claim owner exited before readiness'); }),
        new Promise<never>((_, reject) => { readyTimer = setTimeout(() => reject(new Error('claim owner readiness timeout')), 3000); }),
      ]);
      child.kill('SIGKILL');
      await exited;
      assert.equal(await allocate(root), 17);
    } finally {
      clearTimeout(readyTimer);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
    }

    let failOnce = true;
    fs.promises.rename = async (source, target) => {
      if (failOnce && target === file) {
        failOnce = false;
        throw new Error('injected generation write failure');
      }
      return rename(source, target);
    };
    const failed = assert.rejects(allocate(root), /injected generation write failure/);
    const next = allocate(root);
    pending.push(next);
    await failed;
    assert.equal(await next, 18, 'an earlier failed write must not block the next allocation');
    fs.promises.rename = rename;
    await fs.promises.mkdir(lock);
    await fs.promises.utimes(lock, old, old);
    // These calls have separate deadlines. Hold the first empty snapshot
    // until the local waiter expires, so it cannot start its own file probe.
    const readdir = fs.promises.readdir;
    const waiterSettled = deferred();
    let reads = 0;
    fs.promises.readdir = (async (...args: unknown[]) => {
      const entries = await Reflect.apply(readdir, fs.promises, args);
      if (args[0] === lock && ++reads === 1) {
        assert.equal(entries.length, 0);
        await waiterSettled.promise;
      }
      return entries;
    }) as typeof fs.promises.readdir;
    try {
      await Promise.all([
        assert.rejects(allocate(root), /Unverifiable legacy/),
        assert.rejects(allocate(root), /Timed out allocating native PTY generation/)
          .then(() => assert.equal(reads, 1, 'a queued waiter must time out without entering discovery'))
          .finally(waiterSettled.resolve),
      ]);
    } finally {
      waiterSettled.resolve();
      fs.promises.readdir = readdir;
    }
    assert.equal(fs.existsSync(lock), true, 'legacy unknown owner is not deleted');
    assert.equal(Number(await fs.promises.readFile(file, 'utf8')), 18);
  } finally {
    clearTimeout(timer);
    resume.resolve();
    await Promise.allSettled(pending);
    fs.promises.rename = rename;
    fs.renameSync = renameSync;
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

async function verifyTransientEmptySnapshot(kind: 'controller' | 'runtime') {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'farming-generation-lock-snapshot-'));
  const allocate = kind === 'controller' ? allocateNativePtyControllerGeneration : allocateNativePtyRuntimeGeneration;
  const lock = kind === 'controller' ? storage.nativePtyControllerGenerationLockDir(root) : storage.nativePtyRuntimeGenerationLockDir(root);
  const readdir = fs.promises.readdir;
  let injected = false;
  try {
    fs.promises.readdir = (async (...args: unknown[]) => {
      if (!injected && args[0] === lock) {
        injected = true;
        return [];
      }
      return Reflect.apply(readdir, fs.promises, args);
    }) as typeof fs.promises.readdir;
    assert.equal(await allocate(root), 1, 'a stale empty directory snapshot must be retried');
    assert.equal(injected, true);
  } finally {
    fs.promises.readdir = readdir;
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

(async () => {
  await verify('controller');
  await verify('runtime');
  await verifyTransientEmptySnapshot('controller');
  await verifyTransientEmptySnapshot('runtime');
  console.log('Native PTY generation exact-owner lock tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
