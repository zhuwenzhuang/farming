import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { publishTestGate } from './helpers/atomic-test-gate';

function fixture(context: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-atomic-test-gate-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, gate: path.join(root, 'completed') };
}

test('atomic gate publication rejects the prior open-before-write visibility gap', context => {
  const { root, gate } = fixture(context);
  const observations: Array<string | null> = [];
  const write = fs.writeFileSync;
  context.mock.method(fs, 'writeFileSync', (filename: fs.PathOrFileDescriptor,
    body: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) => {
    write(filename, '', options);
    observations.push(fs.existsSync(gate) ? fs.readFileSync(gate, 'utf8') : null);
    write(filename, body, options);
  });

  fs.writeFileSync(gate, 'completed');
  assert.deepEqual(observations, ['']);
  assert.equal(fs.readFileSync(gate, 'utf8'), 'completed');
  fs.rmSync(gate);
  observations.length = 0;

  publishTestGate(gate, 'completed');
  assert.deepEqual(observations, [null]);
  assert.equal(fs.readFileSync(gate, 'utf8'), 'completed');
  assert.deepEqual(fs.readdirSync(root), ['completed']);
});

test('rename failure preserves the prior gate and cleans the exact unpublished stage', context => {
  const { root, gate } = fixture(context);
  fs.writeFileSync(gate, 'completed');
  const failure = new Error('Fixture rename failed');
  context.mock.method(fs, 'renameSync', () => { throw failure; });
  assert.throws(() => publishTestGate(gate, 'failed'), error => error === failure);
  assert.equal(fs.readFileSync(gate, 'utf8'), 'completed');
  assert.deepEqual(fs.readdirSync(root), ['completed']);
});

test('write failure never publishes a gate or leaves its stage', context => {
  const { root, gate } = fixture(context);
  const failure = new Error('Fixture write failed');
  const write = fs.writeFileSync;
  context.mock.method(fs, 'writeFileSync', (filename: fs.PathOrFileDescriptor) => {
    write(filename, 'partial');
    throw failure;
  });
  assert.throws(() => publishTestGate(gate, 'completed'), error => error === failure);
  assert.equal(fs.existsSync(gate), false);
  assert.deepEqual(fs.readdirSync(root), []);
});
