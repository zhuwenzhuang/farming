import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
  COMPUTER_DRIVER_ARTIFACTS,
  computerDriverPlatform,
  extractComputerDriverArchive,
  prepareComputerDriverRuntime,
  verifyComputerDriverRuntime,
} from '../../extensions/computer/backend/computer-driver-runtime.cjs';

const digest = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');

function archive(entries: { name: string; bytes?: Buffer; type?: string; declaredSize?: number }[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const bytes = entry.bytes || Buffer.alloc(0);
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100);
    header.write('0000755\0', 100, 8);
    header.write('0000000\0', 108, 8);
    header.write('0000000\0', 116, 8);
    header.write((entry.declaredSize ?? bytes.length).toString(8).padStart(11, '0') + '\0', 124, 12);
    header.write('00000000000\0', 136, 12);
    header.fill(32, 148, 156);
    header.write(entry.type || '0', 156, 1);
    if (entry.type === '2') header.write('outside', 157, 100);
    header.write('ustar\0', 257, 6);
    header.write('00', 263, 2);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 0 });
}

function fixture(archiveEntries?: Parameters<typeof archive>[0]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-computer-driver-test-'));
  const bytes = Buffer.from('exact immutable driver fixture\n');
  const packed = archive(archiveEntries || [{ name: 'cua-driver', bytes }, { name: 'unused-library', bytes: Buffer.from('not installed') }]);
  const artifact = { archiveName: COMPUTER_DRIVER_ARTIFACTS['linux-x64'].archiveName,
    archiveSha256: digest(packed), sha256: digest(bytes), size: bytes.length };
  let downloads = 0;
  const dependencies = {
    artifacts: { 'linux-x64': artifact, 'linux-arm64': artifact },
    fetch: async (_url: string | URL | Request, options?: RequestInit) => {
      downloads++;
      assert(options?.signal instanceof AbortSignal);
      return new Response(Uint8Array.from(packed));
    },
  };
  return { root, bytes, packed, artifact, dependencies, downloads: () => downloads,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('Computer Driver platform follows the Docker target rather than host architecture', async () => {
  assert.deepEqual(computerDriverPlatform('amd64'), { platformKey: 'linux-x64', architecture: 'amd64' });
  assert.deepEqual(computerDriverPlatform('aarch64'), { platformKey: 'linux-arm64', architecture: 'arm64' });
  assert.throws(() => computerDriverPlatform('riscv64'), /does not provide/);
  assert.equal(COMPUTER_DRIVER_ARTIFACTS['linux-arm64'].sha256, 'ae3fe9bac780abf09a7728c7d9e53ad84c10353309cc160f178538a6fe9e2b6f');
});

test('official default Driver pins admit both Docker architectures and keep download integrity mandatory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-computer-driver-pins-'));
  try {
    for (const architecture of ['amd64', 'arm64']) {
      const runtimeRoot = path.join(root, architecture);
      assert.equal(await verifyComputerDriverRuntime(runtimeRoot, architecture), null);
      const artifact = COMPUTER_DRIVER_ARTIFACTS[computerDriverPlatform(architecture).platformKey];
      let downloads = 0;
      await assert.rejects(prepareComputerDriverRuntime(runtimeRoot, architecture, {
        fetch: async url => {
          downloads++;
          assert.equal(String(url), `https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.36.0/${artifact.archiveName}`);
          return new Response('wrong artifact');
        },
      }), /archive checksum mismatch/);
      assert.equal(downloads, 1);
      assert.deepEqual(fs.readdirSync(path.join(runtimeRoot, '0.36.0')), []);
      assert.equal(await verifyComputerDriverRuntime(runtimeRoot, architecture), null);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('read-only verification does not download and preparation atomically installs only the pinned executable', async () => {
  const fixtureState = fixture();
  try {
    assert.equal(await verifyComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), null);
    assert.equal(fixtureState.downloads(), 0);
    const runtime = await prepareComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies);
    assert.equal(runtime.version, '0.36.0');
    assert.deepEqual(fs.readdirSync(runtime.directory).sort(), ['cua-driver', 'identity.json']);
    assert.equal(fs.readFileSync(runtime.executable, 'utf8'), fixtureState.bytes.toString());
    assert.equal(fs.statSync(runtime.executable).mode & 0o777, 0o555);
    assert.equal(fs.statSync(runtime.directory).mode & 0o777, 0o755);
    assert.deepEqual(await prepareComputerDriverRuntime(fixtureState.root, 'x64', fixtureState.dependencies), runtime);
    assert.equal(fixtureState.downloads(), 1);
    assert.deepEqual(await verifyComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), runtime);
  } finally { fixtureState.cleanup(); }
});

test('concurrent preparation coalesces one installation and failed download leaves no stage', async () => {
  const fixtureState = fixture();
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => prepareComputerDriverRuntime(fixtureState.root, 'arm64', fixtureState.dependencies)));
    assert(results.every(result => result.executable === results[0].executable));
    assert.equal(fixtureState.downloads(), 1);
    const failedRoot = path.join(fixtureState.root, 'failed');
    await assert.rejects(prepareComputerDriverRuntime(failedRoot, 'amd64', {
      ...fixtureState.dependencies,
      fetch: async () => new Response('wrong artifact'),
    }), /checksum mismatch/);
    assert.deepEqual(fs.readdirSync(path.join(failedRoot, '0.36.0')), []);
    assert.equal(await verifyComputerDriverRuntime(failedRoot, 'amd64', fixtureState.dependencies), null);
  } finally { fixtureState.cleanup(); }
});

test('fresh verification rejects changed bytes, incomplete identity and symlinks without replacing them', async () => {
  const fixtureState = fixture();
  try {
    const runtime = await prepareComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies);
    fs.chmodSync(runtime.executable, 0o755);
    fs.writeFileSync(runtime.executable, Buffer.alloc(fixtureState.bytes.length, 97));
    await assert.rejects(verifyComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), /bytes do not match/);
    await assert.rejects(prepareComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), /bytes do not match/);
    assert.equal(fixtureState.downloads(), 1);
    fs.unlinkSync(runtime.executable);
    fs.symlinkSync(path.join(fixtureState.root, 'outside'), runtime.executable);
    await assert.rejects(verifyComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), /invalid regular file/);
    fs.unlinkSync(path.join(runtime.directory, 'identity.json'));
    await assert.rejects(prepareComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), { code: 'ENOENT' });
    assert.equal(fixtureState.downloads(), 1);
  } finally { fixtureState.cleanup(); }
});

test('archive validation rejects duplicate executable, link, traversal and size mismatch before extraction', async () => {
  const bytes = Buffer.from('exact immutable driver fixture\n');
  const cases = [
    [{ name: 'cua-driver', bytes }, { name: 'cua-driver', bytes }],
    [{ name: 'cua-driver', type: '2' }],
    [{ name: 'cua-driver', bytes }, { name: '../escape', bytes }],
    [{ name: 'cua-driver', bytes: Buffer.from('wrong size') }],
  ];
  for (const entries of cases) {
    const fixtureState = fixture(entries);
    try {
      await assert.rejects(prepareComputerDriverRuntime(fixtureState.root, 'amd64', fixtureState.dependencies), /safe regular root executable/);
      assert.deepEqual(fs.readdirSync(path.join(fixtureState.root, '0.36.0')), []);
    } finally { fixtureState.cleanup(); }
  }
});

test('archive checksum, download status and declared download limit fail closed', async () => {
  const fixtureState = fixture();
  try {
    const filename = path.join(fixtureState.root, 'wrong.tar.gz');
    fs.writeFileSync(filename, fixtureState.packed);
    await assert.rejects(extractComputerDriverArchive(filename, fixtureState.root, { ...fixtureState.artifact, archiveSha256: '0'.repeat(64) }), /checksum mismatch/);
    await assert.rejects(prepareComputerDriverRuntime(path.join(fixtureState.root, 'status'), 'amd64', {
      ...fixtureState.dependencies, fetch: async () => new Response('', { status: 503 }),
    }), /HTTP 503/);
    await assert.rejects(prepareComputerDriverRuntime(path.join(fixtureState.root, 'size'), 'amd64', {
      ...fixtureState.dependencies, fetch: async () => new Response(Uint8Array.from(fixtureState.packed), { headers: { 'content-length': String(51 * 1024 * 1024) } }),
    }), /size limit/);
  } finally { fixtureState.cleanup(); }
});

test('stalled and failed body streams terminate within the deadline and clean exact staging state', async () => {
  const fixtureState = fixture();
  try {
    let cancelled = false;
    await assert.rejects(prepareComputerDriverRuntime(path.join(fixtureState.root, 'stalled'), 'amd64', {
      ...fixtureState.dependencies, downloadTimeoutMs: 25,
      fetch: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })),
    }), /timed out|aborted/i);
    assert(cancelled);
    assert.deepEqual(fs.readdirSync(path.join(fixtureState.root, 'stalled', '0.36.0')), []);
    await assert.rejects(prepareComputerDriverRuntime(path.join(fixtureState.root, 'failed-stream'), 'amd64', {
      ...fixtureState.dependencies,
      fetch: async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('fixture stream failure')); } })),
    }), /fixture stream failure/);
    assert.deepEqual(fs.readdirSync(path.join(fixtureState.root, 'failed-stream', '0.36.0')), []);
    const truncated = fixtureState.packed.subarray(0, fixtureState.packed.length - 600);
    await assert.rejects(prepareComputerDriverRuntime(path.join(fixtureState.root, 'truncated'), 'amd64', {
      ...fixtureState.dependencies,
      artifacts: { 'linux-x64': { ...fixtureState.artifact, archiveSha256: digest(truncated) } },
      fetch: async () => new Response(Uint8Array.from(truncated)),
    }));
    assert.deepEqual(fs.readdirSync(path.join(fixtureState.root, 'truncated', '0.36.0')), []);
  } finally { fixtureState.cleanup(); }
});

test('Driver download deadline keeps an otherwise idle process alive through rejection and cleanup', () => {
  const fixtureState = fixture();
  try {
    const result = execFileSync(process.execPath, ['-e', `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepareComputerDriverRuntime } = require(process.argv[1]);
const root = process.argv[2];
const artifact = JSON.parse(process.argv[3]);
let cancelled = false;
prepareComputerDriverRuntime(root, 'amd64', {
  artifacts: { 'linux-x64': artifact }, downloadTimeoutMs: 25,
  fetch: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })),
}).then(() => { throw new Error('Stalled download unexpectedly succeeded'); }).catch(error => {
  assert.match(error.message, /timed out/);
  assert(cancelled);
  assert.deepEqual(fs.readdirSync(path.join(root, '0.36.0')), []);
  console.log('deadline-rejected-and-cleaned');
}).catch(error => { console.error(error); process.exitCode = 1; });
`, path.resolve('extensions/computer/backend/computer-driver-runtime.cjs'), fixtureState.root, JSON.stringify(fixtureState.artifact)],
    { timeout: 5000, encoding: 'utf8' });
    assert.equal(result.trim(), 'deadline-rejected-and-cleaned');
  } finally { fixtureState.cleanup(); }
});

test('an independently published immutable cache wins without overwrite and a corrupt winner fails closed', async () => {
  for (const corrupt of [false, true]) {
    const fixtureState = fixture();
    try {
      const directory = path.join(fixtureState.root, '0.36.0', 'linux-x64');
      const identity = { version: '0.36.0', platformKey: 'linux-x64', archiveSha256: fixtureState.artifact.archiveSha256,
        sha256: fixtureState.artifact.sha256, size: fixtureState.artifact.size };
      const dependencies = {
        ...fixtureState.dependencies,
        fetch: async () => {
          execFileSync(process.execPath, ['-e', `
const fs = require('node:fs');
const path = require('node:path');
const [directory, identity, binary] = process.argv.slice(1);
fs.mkdirSync(directory, { mode: 0o755 });
fs.writeFileSync(path.join(directory, 'identity.json'), identity, { mode: 0o444 });
fs.writeFileSync(path.join(directory, 'cua-driver'), Buffer.from(binary, 'base64'), { mode: 0o555 });
`, directory, JSON.stringify(identity), (corrupt ? Buffer.alloc(fixtureState.bytes.length, 97) : fixtureState.bytes).toString('base64')],
          { timeout: 5000 });
          return new Response(Uint8Array.from(fixtureState.packed));
        },
      };
      if (corrupt) {
        await assert.rejects(prepareComputerDriverRuntime(fixtureState.root, 'amd64', dependencies), /bytes do not match/);
        assert.equal(fs.readFileSync(path.join(directory, 'cua-driver')).toString(), 'a'.repeat(fixtureState.bytes.length));
      } else {
        const runtime = await prepareComputerDriverRuntime(fixtureState.root, 'amd64', dependencies);
        assert.equal(fs.readFileSync(runtime.executable).toString(), fixtureState.bytes.toString());
      }
      assert.deepEqual(fs.readdirSync(path.join(fixtureState.root, '0.36.0')), ['linux-x64']);
    } finally { fixtureState.cleanup(); }
  }
});
