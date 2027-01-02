import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { AcpBackgroundCommands } from '../acp-background-commands.cjs';
import { AgyBackgroundTaskControl } from '../agy-background-task-control.cjs';
import { checkAgyDestinationWritable } from '../session-transfer-adapters.cjs';
import {
  ensureAgyConversationDatabase,
  hasAgyActiveWork,
  hasAgyPendingWake,
  readAgyBackgroundTaskIds,
  readAgyLiveScheduledTasks,
} from '../agy-conversation-store.cjs';

const live = 'live-native-session';
const stale = 'stale-native-session';

function field(tag: number, value: Buffer | string): Buffer {
  const bytes = Buffer.from(value);
  assert.ok(bytes.length < 128);
  return Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
}

function encodeVarint(value: number): Buffer {
  const out: number[] = [];
  let remaining = value;
  while (remaining >= 0x80) {
    out.push((remaining & 0x7f) | 0x80);
    remaining = Math.floor(remaining / 128);
  }
  out.push(remaining);
  return Buffer.from(out);
}

function timestampField(seconds: number): Buffer {
  return field(0x0a, Buffer.concat([Buffer.from([0x08]), encodeVarint(seconds)]));
}

function fixture(t: TestContext, sessionId = live) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-agy-native-tasks-'));
  let connection: DatabaseSync | undefined;
  t.after(() => {
    connection?.close();
    fs.rmSync(home, { force: true, recursive: true });
  });
  assert.equal(ensureAgyConversationDatabase(home, sessionId), true);
  const db = new DatabaseSync(path.join(home, 'conversations', `${sessionId}.db`));
  connection = db;
  function insert(idx: number, call: string, taskId: string, status = 2, name = 'run_command') {
    const args = '{"CommandLine":"same command","WaitMsBeforeAsync":1}';
    const metadata = field(0x22, Buffer.concat([field(0x0a, call), field(0x12, name), field(0x1a, args)]));
    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (?, 132, ?, ?, ?)')
      .run(idx, status, metadata, field(0x0a, taskId));
  }
  return { home, db, insert };
}

test('joins exact tool call ids in the same owning live WAL, independent of command text', async t => {
  const { home, db, insert } = fixture(t);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  insert(2, 'call_10', `${live}/task-3`);
  insert(3, 'call_1', `${live}/task-2`);
  insert(4, 'call_23', `${live}/task-4`, 3);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1', 'call_10', 'call_23', 'call_2']), new Map([
    ['call_10', `${live}/task-3`],
    ['call_1', `${live}/task-2`],
  ]));
  db.exec('UPDATE steps SET status = 3 WHERE idx = 3');
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
});

test('rejects duplicate live call ids and duplicate task handles', async t => {
  const { home, insert } = fixture(t);
  insert(2, 'call_1', `${live}/task-2`);
  insert(3, 'call_1', `${live}/task-3`);
  insert(4, 'call_2', `${live}/task-4`);
  insert(5, 'call_3', `${live}/task-4`);
  insert(6, 'call_4', `${live}/task-6`);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1', 'call_2', 'call_3', 'call_4']), new Map([
    ['call_4', `${live}/task-6`],
  ]));
});

test('opens only the selected provider conversation and confirms database ownership', async t => {
  const { home, db, insert } = fixture(t, stale);
  insert(2, 'call_1', `${stale}/task-2`);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
  assert.deepEqual(await readAgyBackgroundTaskIds(home, `../conversations/${stale}`, ['call_1']), new Map());
  assert.deepEqual(await readAgyBackgroundTaskIds(home, ` ${stale}`, ['call_1']), new Map());
  assert.deepEqual(await readAgyBackgroundTaskIds(home, stale, [' call_1', 'call_1\n']), new Map());
  assert.deepEqual(await readAgyBackgroundTaskIds(home, stale, ['call_1']), new Map([['call_1', `${stale}/task-2`]]));
  db.prepare('UPDATE trajectory_meta SET cascade_id = ?').run(live);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, stale, ['call_1']), new Map());
});

test('fails closed for unsupported schema, malformed blobs and foreign task handles', async t => {
  const { home, db, insert } = fixture(t);
  insert(2, 'call_1', `${stale}/task-2`);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
  db.prepare('UPDATE steps SET task_details = ?').run(Buffer.from([0x0a, 0x7f]));
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
  db.exec('DROP TABLE steps; CREATE TABLE steps (idx INTEGER PRIMARY KEY)');
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
});

test('withholds all handles if the live rows exceed the bounded lookup', async t => {
  const { home, insert } = fixture(t);
  for (let index = 1; index <= 129; index++) insert(index, `call_${index}`, `${live}/task-${index}`);
  assert.deepEqual(await readAgyBackgroundTaskIds(home, live, ['call_1']), new Map());
});

test('hasAgyActiveWork detects live commands and generating planner steps while excluding detached daemons and schedule timers', async t => {
  const { home, db, insert } = fixture(t);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  assert.equal(await hasAgyActiveWork(home, live), false);

  // Detached daemon and passive schedule timer do not count as active foreground work.
  insert(2, 'call_daemon', `${live}/task-2`, 2, 'run_command');
  insert(3, 'call_timer', `${live}/task-3`, 2, 'schedule');
  assert.equal(await hasAgyActiveWork(home, live, new Set(['call_daemon'])), false);
  assert.equal(await hasAgyActiveWork(home, live), true, 'without detached exclusion, running run_command is active');

  // Generating PLANNER_RESPONSE (step_type=15, status=8) keeps both active-work and pending-wake true.
  db.prepare('INSERT INTO steps (idx, step_type, status) VALUES (4, 15, 8)').run();
  assert.equal(await hasAgyActiveWork(home, live, new Set(['call_daemon'])), true);
  assert.equal(await hasAgyPendingWake(home, live), true);

  // Settling the planner step to DONE (status=3) clears active foreground work.
  db.exec('UPDATE steps SET status = 3 WHERE idx = 4');
  assert.equal(await hasAgyActiveWork(home, live, new Set(['call_daemon'])), false);
  assert.equal(await hasAgyPendingWake(home, live), false);
});

test('an undelivered result is pending for its turn and protected on transfer, but is not running work', async t => {
  const { home, insert } = fixture(t);
  insert(90, 'call_done', `${live}/task-90`, 3);
  const directory = path.join(home, 'brain', live, '.system_generated');
  const inbox = path.join(directory, 'messages');
  fs.mkdirSync(path.join(inbox, 'undelivered'), { recursive: true });
  fs.writeFileSync(path.join(inbox, 'undelivered', 'result'), '');
  const timestamp = '2027-01-02T12:26:22.728150Z';
  const before = Date.parse(timestamp) - 1000;
  const after = Date.parse(timestamp) + 1000;
  fs.writeFileSync(path.join(inbox, 'result.json'), JSON.stringify({
    id: 'result', priority: 'MESSAGE_PRIORITY_HIGH', timestamp,
  }));
  assert.equal(await hasAgyActiveWork(home, live), false);
  assert.equal(await hasAgyPendingWake(home, live, before), true);
  assert.equal(await hasAgyPendingWake(home, live, Date.parse(timestamp) + 1), false);
  assert.equal(await hasAgyPendingWake(home, live, after), false);
  assert.equal((await checkAgyDestinationWritable(home, live)).reason, 'active_session');

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const work = new AcpBackgroundCommands([], true, () => false,
    () => hasAgyPendingWake(home, live, before), () => hasAgyActiveWork(home, live));
  try {
    assert.equal(await work.needsHold(), true, 'the owning turn awaits the new notification');
    const unconfirmed = assert.rejects(work.completion, /without a confirmed follow-up/);
    t.mock.timers.tick(120_000);
    await unconfirmed;
  } finally { work.close(); t.mock.timers.reset(); }

  const file = path.join(inbox, 'result.json');
  fs.writeFileSync(file, JSON.stringify({ id: 'result', priority: 'MESSAGE_PRIORITY_HIGH' }));
  fs.utimesSync(file, new Date(timestamp), new Date(timestamp));
  assert.equal(await hasAgyPendingWake(home, live, before), true);
  assert.equal(await hasAgyPendingWake(home, live, after), false);
  fs.writeFileSync(path.join(inbox, 'read.json'), JSON.stringify({ result: true }));
  const logs = path.join(directory, 'logs');
  fs.mkdirSync(logs);
  fs.writeFileSync(path.join(logs, 'transcript.jsonl'), JSON.stringify({
    type: 'SYSTEM_MESSAGE', content: 'MESSAGE_PRIORITY_HIGH', created_at: timestamp,
  }));
  assert.equal(await hasAgyActiveWork(home, live), false);
  assert.equal(await hasAgyPendingWake(home, live, before), true);
  assert.equal(await hasAgyPendingWake(home, live, after), false);
});

test('readAgyBackgroundTaskIds resolves schedule and run_workflow handles alongside run_command', async t => {
  const { home, insert } = fixture(t);
  insert(2, 'call_cmd', `${live}/task-2`, 2, 'run_command');
  insert(3, 'call_sched', `${live}/task-3`, 2, 'schedule');
  insert(4, 'call_wf', `${live}/task-4`, 2, 'run_workflow');
  insert(5, 'call_read', `${live}/task-5`, 2, 'read_file');
  assert.deepEqual(
    await readAgyBackgroundTaskIds(home, live, ['call_cmd', 'call_sched', 'call_wf', 'call_read']),
    new Map([
      ['call_cmd', `${live}/task-2`],
      ['call_sched', `${live}/task-3`],
      ['call_wf', `${live}/task-4`],
    ]),
  );
});

test('readAgyLiveScheduledTasks decodes live schedule steps, rejects overflow varints, and flags partial snapshots', async t => {
  const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-agy-missing-sched-'));
  t.after(() => fs.rmSync(missingHome, { force: true, recursive: true }));
  assert.equal(await readAgyLiveScheduledTasks(missingHome, live), null);

  const { home, db } = fixture(t);
  assert.deepEqual(await readAgyLiveScheduledTasks(home, live), { tasks: [], complete: true });

  const createdSec = 1_798_000_000;
  const insertSchedule = (
    idx: number,
    call: string,
    args: Record<string, unknown>,
    taskDetails: Buffer | null,
    status = 2,
    name = 'schedule',
  ) => {
    const metadata = Buffer.concat([
      timestampField(createdSec),
      field(0x22, Buffer.concat([field(0x0a, call), field(0x12, name), field(0x1a, JSON.stringify(args))])),
    ]);
    db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (?, 132, ?, ?, ?)')
      .run(idx, status, metadata, taskDetails);
  };
  insertSchedule(2, 'call_timer', { DurationSeconds: 180, Prompt: 'Poll job status', TimerCondition: 'never' }, field(0x0a, `${live}/task-7`), 2);
  insertSchedule(3, 'call_cron', { CronExpression: '*/5 * * * *', Prompt: 'Check cluster', IsDaemon: true }, field(0x0a, `${live}/task-8`), 1);
  insertSchedule(4, 'call_done', { DurationSeconds: 60, Prompt: 'Already fired' }, field(0x0a, `${live}/task-9`), 3);
  insertSchedule(5, 'call_cmd', { CommandLine: 'sleep 10' }, field(0x0a, `${live}/task-10`), 2, 'run_command');
  // Malformed optional task_details must NOT discard a valid live schedule row.
  insertSchedule(6, 'call_bad_details', { DurationSeconds: 90, Prompt: 'Survive bad details' }, Buffer.from([0x0a, 0xff]), 2);

  assert.deepEqual(await readAgyLiveScheduledTasks(home, live), {
    complete: true,
    tasks: [
      {
        callId: 'call_timer',
        taskId: `${live}/task-7`,
        createdAtMs: createdSec * 1000,
        wakeAt: (createdSec + 180) * 1000,
        prompt: 'Poll job status',
      },
      {
        callId: 'call_cron',
        taskId: `${live}/task-8`,
        createdAtMs: createdSec * 1000,
        cronExpression: '*/5 * * * *',
        prompt: 'Check cluster',
        isDaemon: true,
      },
      {
        callId: 'call_bad_details',
        createdAtMs: createdSec * 1000,
        wakeAt: (createdSec + 90) * 1000,
        prompt: 'Survive bad details',
      },
    ],
  });

  // Overflowing 10-byte varint in timestamp must be rejected (no unsafe float createdAtMs/wakeAt), keeping the schedule live.
  const overflowVarint = Buffer.from([0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02]);
  const overflowMeta = Buffer.concat([
    field(0x0a, overflowVarint),
    field(0x22, Buffer.concat([field(0x0a, 'call_overflow'), field(0x12, 'schedule'), field(0x1a, JSON.stringify({ DurationSeconds: 60 }))])),
  ]);
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (7, 132, 2, ?, NULL)')
    .run(overflowMeta);
  const withOverflow = await readAgyLiveScheduledTasks(home, live);
  assert.equal(withOverflow?.complete, true);
  const overflowTask = withOverflow?.tasks.find(item => item.callId === 'call_overflow');
  assert.ok(overflowTask);
  assert.equal(overflowTask?.createdAtMs, undefined);
  assert.equal(overflowTask?.wakeAt, undefined);

  // Oversized metadata (>32 KiB) must mark the snapshot incomplete so tracked tasks are not destructively pruned.
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (8, 132, 2, ?, NULL)')
    .run(Buffer.alloc(40_000, 0x41));
  const withOversized = await readAgyLiveScheduledTasks(home, live);
  assert.equal(withOversized?.complete, false);
  assert.equal(withOversized?.tasks.some(item => item.callId === 'call_timer'), true);

  // Missing or empty metadata on an active step_type=132 row, or decodable metadata lacking a tool name/callId,
  // must also mark the snapshot incomplete so tracked schedules are never pruned.
  db.exec('DELETE FROM steps WHERE idx = 8');
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (9, 132, 2, NULL, NULL)').run();
  assert.equal((await readAgyLiveScheduledTasks(home, live))?.complete, false);
  db.exec('DELETE FROM steps WHERE idx = 9');
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (10, 132, 2, ?, NULL)')
    .run(field(0x22, field(0x0a, 'call_nameless')));
  assert.equal((await readAgyLiveScheduledTasks(home, live))?.complete, false);
  db.exec('DELETE FROM steps WHERE idx = 10');

  // Positively identified non-schedule active tool (e.g. bash) keeps complete: true.
  db.prepare('INSERT INTO steps (idx, step_type, status, metadata, task_details) VALUES (11, 132, 2, ?, NULL)')
    .run(field(0x22, Buffer.concat([field(0x0a, 'call_bash'), field(0x12, 'bash')])));
  assert.equal((await readAgyLiveScheduledTasks(home, live))?.complete, true);

  db.exec('DELETE FROM steps WHERE idx IN (6, 7, 11)');
  db.exec('UPDATE steps SET status = 3 WHERE idx IN (2, 3)');
  assert.deepEqual(await readAgyLiveScheduledTasks(home, live), { tasks: [], complete: true });
});

test('AgyBackgroundTaskControl preserves Stop handles across entry rebind and does not fail Stop on forget()', async () => {
  let changed = 0;
  const control = new AgyBackgroundTaskControl(
    () => ({ home: '/tmp/home', sessionId: live, open: true }),
    () => { changed += 1; },
    async () => new Map([['call_rebind', `${live}/task-42`]]),
  );
  const hydratedEntry = { id: 'call_rebind', type: 'tool', status: 'in_progress' };
  control.observe(hydratedEntry, true);
  await new Promise(resolve => setTimeout(resolve, 140));
  assert.equal(control.descriptor(hydratedEntry)?.id, `native-task:${live}/task-42`);
  assert.ok(changed >= 1);

  // Real ACP tool notification supersedes synthetic hydrated object.
  const realEntry = { id: 'call_rebind', type: 'tool', status: 'in_progress', title: 'Run schedule' };
  control.observe(realEntry, true);
  assert.equal(control.descriptor(realEntry)?.id, `native-task:${live}/task-42`);
  assert.equal(control.descriptor(realEntry)?.canStop, true);

  // SQLite disappearance calls forget() while Stop is pending; real kill receipt + failed exit still confirm cleanly.
  const stopPromise = control.stop(realEntry, async (_text, beforeDispatch) => {
    beforeDispatch();
    control.observe({ id: 'kill-1', type: 'tool', status: 'completed', rawInput: { Action: 'kill', TaskId: `${live}/task-42` } }, false);
    control.forget('call_rebind');
    control.observe({ ...realEntry, status: 'failed' }, false);
  }, 2000);
  assert.deepEqual(await stopPromise, { stopped: true });
  control.close();
});
