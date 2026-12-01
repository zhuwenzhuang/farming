import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ComputerResourceManager } from '../../extensions/computer/backend/computer-resource-manager.cjs';
import { capabilityError } from '../capability-cli-output.cjs';

test('Driver rejection retains safe code and proven non-dispatch through the Agent envelope', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-driver-error-'));
  try {
    const manager = new ComputerResourceManager({ configDir: root, dockerRunner: async () => {
      throw Object.assign(new Error('private Docker argv with input and paths'), {
        code: 1, stdout: JSON.stringify({ code: 'screenshot_context_missing', reason: 'window_never_read', pid: 400, window_id: 42 }),
      });
    } });
    const driver = manager as unknown as {
      driverCall(resource: { containerId: string; workspace: string }, tool: string, input: Record<string, unknown>): Promise<unknown>;
    };
    await assert.rejects(driver.driverCall({ containerId: 'a'.repeat(64), workspace: root }, 'click', { x: 1, y: 2 }), error => {
      const envelope = capabilityError(error, 'computer', 'click');
      assert.equal(envelope.code, 'COMPUTER_DRIVER_SCREENSHOT_CONTEXT_MISSING');
      assert.equal(envelope.actionStarted, false);
      assert.equal(envelope.retryable, false);
      assert.equal(envelope.uncertain, false);
      assert.match(envelope.message, /screenshot_context_missing \(window_never_read\)/);
      assert.match(envelope.hint, /Observe the exact target window/);
      assert(!envelope.message.includes('private'));
      return true;
    });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Driver failure never invents non-dispatch or loses an uncertain transport identity', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-driver-transport-'));
  let failure: Error = new Error('private argv');
  try {
    const manager = new ComputerResourceManager({ configDir: root, dockerRunner: async () => { throw failure; } });
    const driver = manager as unknown as {
      driverCall(resource: { containerId: string; workspace: string }, tool: string, input: Record<string, unknown>): Promise<unknown>;
    };
    for (const stdout of ['', '{}', '{malformed', JSON.stringify({ code: 'runtime_failed', reason: 'private input /secret' })]) {
      failure = Object.assign(new Error('private argv'), { code: 1, stdout });
      await assert.rejects(driver.driverCall({ containerId: 'a'.repeat(64), workspace: root }, 'type_text', { text: 'private' }), error => {
        const envelope = capabilityError(error, 'computer', 'type_text');
        assert.equal(envelope.actionStarted, undefined);
        assert.equal(envelope.retryable, false);
        assert(!envelope.message.includes('private'));
        assert(!envelope.message.includes('/secret'));
        return true;
      });
    }
    failure = Object.assign(new Error('transport timed out'), { killed: true, stdout: '{"code":"screenshot_context_missing"}' });
    await assert.rejects(driver.driverCall({ containerId: 'a'.repeat(64), workspace: root }, 'click', { x: 1, y: 2 }), error => error === failure);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
