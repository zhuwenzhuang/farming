import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { AcpRuntime } from '../acp-runtime.cts';
import { readCodexQuotaRetry } from '../../scripts/vendor/codex-retry-observation.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-quota-retry-'));
try {
  assert.equal(readCodexQuotaRetry(home, 'a', 'turn', 1), null);
  const db = new DatabaseSync(path.join(home, 'logs_2.sqlite'));
  try {
    db.exec('CREATE TABLE logs (id INTEGER PRIMARY KEY, ts INTEGER, ts_nanos INTEGER, target TEXT, thread_id TEXT, feedback_log_body TEXT)');
    db.exec('CREATE INDEX idx_logs_thread_id_ts ON logs (thread_id, ts DESC, ts_nanos DESC, id DESC)');
    const insert = db.prepare('INSERT INTO logs VALUES(NULL, 10, 500000000, ?, ?, ?)');
    const detail = 'stream disconnected - retrying sampling request (1/5 in 45.5s)... turn_id=turn retries=1 max_retries=5 sampling_error=HTTP 429 Too Many Requests';
    insert.run('codex_core::responses_retry', 'a', detail);
    insert.run('other_target', 'b', detail);
    insert.run('codex_core::responses_retry', 'c', detail.replace('429 Too Many Requests', '503 Service Unavailable'));
  } finally {
    db.close();
  }
  assert.deepEqual(readCodexQuotaRetry(home, 'a', 'turn', 11_000), {
    observedAt: 10_500, retryAt: 56_000, attempt: '1', maxAttempts: '5',
  });
  for (const [thread, turn] of [['a', 'old-turn'], ['b', 'turn'], ['c', 'turn']]) {
    assert.equal(readCodexQuotaRetry(home, thread, turn, 11_000), null);
  }
  assert.equal(readCodexQuotaRetry(home, 'a', 'turn', 56_000), null);
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}

test('packaged Codex adapter surfaces a silent native 429 on the active turn', { timeout: 55_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-silent-quota-'));
  const gate = path.join(root, 'complete');
  const runtime = new AcpRuntime({ resolveLaunch: () => ({ command: process.execPath,
    args: [path.resolve('dist/acp/codex-acp-2.13.0.mjs')], version: 'test' }) });
  const waitFor = async (predicate: () => boolean, timeout: number) => {
    const until = Date.now() + timeout;
    while (!predicate()) {
      assert.ok(Date.now() < until, 'expected native observation did not arrive');
      await delay(50);
    }
  };
  try {
    const prepared = await runtime.prepareAgent({ agentId: 'quota', provider: 'codex', cwd: root,
      projectWorkspace: root, providerHomeId: 'quota-home', providerHomePath: root,
      env: { ...process.env, CODEX_HOME: root, CODEX_PATH: path.resolve('backend/tests/fixtures/fake-codex-app-server.ts'),
        FARMING_TEST_MULTI_SESSION: '1', FARMING_TEST_INCOMING_INPUTS: '1', FARMING_TEST_RETRY_DIAGNOSTIC: '1',
        FARMING_TEST_INPUT_COMPLETION_GATE: gate } });
    const running = runtime.submitMessage('quota', [{ type: 'text', text: 'Work' }], { delivery: 'prompt' });
    void running.catch(() => {});
    const entries = () => runtime.getSession('quota').entries;
    await waitFor(() => entries().some(entry => entry.messageId === 'remote-input-two'), 5000);
    const db = new DatabaseSync(path.join(root, 'logs_2.sqlite'));
    try {
      db.exec('CREATE TABLE logs (id INTEGER PRIMARY KEY, thread_id TEXT, ts INTEGER, ts_nanos INTEGER, target TEXT, feedback_log_body TEXT)');
      db.exec('CREATE INDEX idx_logs_thread_id_ts ON logs (thread_id, ts DESC, ts_nanos DESC, id DESC)');
      const now = Date.now();
      db.prepare('INSERT INTO logs VALUES(NULL, ?, ?, ?, ?, ?)').run(prepared.sessionId, Math.floor(now / 1000),
        now % 1000 * 1e6, 'codex_core::responses_retry',
        'stream disconnected - retrying sampling request (1/5 in 501679s)... turn_id=turn-stalled-title retries=1 max_retries=5 sampling_error=429 Too Many Requests');
    } finally { db.close(); }
    await waitFor(() => entries().some(entry => entry.type === 'status' && typeof entry.title === 'string' && entry.title.includes('HTTP 429')), 36_000);
    fs.writeFileSync(gate, '');
    await running;
    assert.equal(entries().find(entry => entry.type === 'status')?.status, 'completed');
  } finally {
    fs.writeFileSync(gate, '');
    await runtime.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
