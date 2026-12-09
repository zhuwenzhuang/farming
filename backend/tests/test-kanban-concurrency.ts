import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { kanbanColumn, kanbanDetail, type KanbanDetail, type KanbanReplay } from '../../shared/kanban.js';
import { runKanbanCli } from '../kanban-cli.cjs';
import type { KanbanRuntimeAgent } from '../kanban-router.cjs';

type Item = KanbanDetail & { version: number };
type Server = { child: ChildProcess; url: string };

async function startServer(config: string, initialRuntime?: Record<string, KanbanRuntimeAgent>, initialViewerScope?: string): Promise<Server> {
  const bootstrap = `
    const express = require(${JSON.stringify(require.resolve('express'))});
    const { createKanbanRouter } = require(${JSON.stringify(path.join(__dirname, '..', 'kanban-router.cjs'))});
    let runtime = ${JSON.stringify(initialRuntime || {})};
    let viewerScope = ${JSON.stringify(initialViewerScope || 'owner')};
    const counts = new Map();
    const resolve = id => { counts.set(id, (counts.get(id) || 0) + 1); return runtime[id]; };
    process.on('message', message => {
      if (message.runtime) runtime = message.runtime;
      if (message.resetCounts) counts.clear();
      if (message.viewerScope) viewerScope = message.viewerScope;
      process.send({ counts: Object.fromEntries(counts) });
    });
    const app = express();
    app.use('/api/kanban', createKanbanRouter(process.env.KANBAN_TEST_CONFIG, ${initialRuntime ? 'resolve' : 'undefined'}, () => viewerScope));
    const server = app.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
  `;
  const child = spawn(process.execPath, ['-e', bootstrap], {
    env: { ...process.env, KANBAN_TEST_CONFIG: config },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  let errors = '';
  child.stderr?.on('data', data => { errors += data.toString(); });
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Kanban test server startup timed out: ' + errors)), 5000);
      child.once('message', message => {
        clearTimeout(timer);
        if (!message || typeof message !== 'object' || !('port' in message) || typeof message.port !== 'number') {
          reject(new Error('Invalid Kanban server startup receipt'));
        } else resolve(message.port);
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Kanban server exited: ' + code + ' ' + errors)); });
      child.once('error', error => { clearTimeout(timer); reject(error); });
    });
    return { child, url: `http://127.0.0.1:${port}` };
  } catch (error) {
    await stopServer({ child, url: '' });
    throw error;
  }
}

async function stopServer(server: Server) {
  if (server.child.exitCode !== null || server.child.signalCode !== null) return;
  const exited = once(server.child, 'exit');
  server.child.kill('SIGKILL');
  await exited;
}

function client(server: Server) {
  return <Result>(pathname: string, options?: { method: string; body: unknown }): Promise<Result> =>
    fetch(server.url + pathname, {
      ...(options ? { method: options.method, body: JSON.stringify(options.body), headers: { 'Content-Type': 'application/json' } } : {}),
      signal: AbortSignal.timeout(5000),
    }).then(async response => {
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(response.status + ' ' + pathname + ': ' + (await response.text()).slice(0, 2000));
      }
      const body = await response.json();
      if (!response.ok) throw new Error(response.status + ': ' + body.error);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return body as Result;
    });
}

test('recording import validates event order, survives restart and preserves concurrent native history', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-recording-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const at = '2026-01-01T00:00:00Z';
    const recording = { window: { since: at, until: at }, workflow: [],
      initial_items: [{ id: 'CARD', title: 'Historical title', column: 'review' }],
      events: [{ id: 'review-1', ts: at, item_id: 'CARD', kind: 'review' }] };
    const filename = path.join(config, 'input.json');
    await writeFile(filename, JSON.stringify(recording));
    const importRecording = () => runKanbanCli(['import-replay', '--file', filename], request);
    const put = (body: unknown) => request('/api/kanban/replay/import', { method: 'PUT', body });
    await assert.rejects(put({ ...recording, events: [...recording.events, ...recording.events] }), /400/);
    await assert.rejects(put({ ...recording, events: [{ ...recording.events[0], item_id: 'OTHER' }] }), /400/);
    const [a, b] = await Promise.all([importRecording(), importRecording(), runKanbanCli(['create', 'LOCAL', '--title', 'Local work'], request)]);
    assert.deepEqual(a, b);
    await assert.rejects(put({ ...recording, events: [] }), /409/);
    const replayPath = '/api/kanban/replay';
    const before = await request<KanbanReplay & { recording: typeof recording }>(replayPath);
    assert.deepEqual(before.recording, recording);
    assert.deepEqual(before.events.map(event => event.id), ['LOCAL']);
    await stopServer(server);
    server = await startServer(config);
    assert.deepEqual(await client(server)(replayPath), before);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('multiple Kanban agents allocate, reject conflicts, hand off and recover one durable history after SIGKILL', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-concurrency-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    let request = client(server);
    const run = (args: string[]) => runKanbanCli(args, request);
    const show = (id: string) => request<Item>('/api/kanban/items/' + id);
    const ids = Array.from({ length: 8 }, (_, index) => 'ISSUE-' + (index + 1));
    await Promise.all(ids.map(id => run(['create', id, '--title', 'Implement and independently verify ' + id])));
    await request('/api/kanban/items/BLOCKED', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'BLOCKED', title: 'Waiting for evidence', column: 'backlog', is_blocked: true },
    } });
    await request('/api/kanban/items/MUTED', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'MUTED', title: 'Deferred investigation', column: 'backlog', muted: true },
    } });
    await request('/api/kanban/items/ARCHIVED', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'ARCHIVED', title: 'Previously resolved issue', column: 'done', archived: true },
    } });
    const actors = Array.from({ length: 10 }, (_, index) => 'agent-' + (index + 1));
    const claims = await Promise.allSettled(actors.map(actor => run(['claim', '--next', '--agent-id', actor])));
    const assigned = claims.flatMap(result => result.status === 'fulfilled' ? [result.value as Item] : []);
    assert.equal(assigned.length, ids.length);
    assert.equal(new Set(assigned.map(item => item.id)).size, ids.length);
    assert.equal(new Set(assigned.map(item => item.active_agents![0].agent_id)).size, ids.length);
    assert.deepEqual(assigned.map(item => item.id).sort(), ids);
    assert.deepEqual(await run(['ready']), []);
    for (const result of claims.filter(result => result.status === 'rejected')) {
      assert.match(result.reason.message, /409: No ready items available/);
    }
    for (const item of assigned) {
      assert.equal(item.version, 2);
      assert.equal(item.column, 'doing');
      assert.equal(item.stage_budget?.current_stage, 'design');
    }
    const card = assigned[0];
    const writer = card.active_agents![0].agent_id;
    const actorArgs = ['--agent-id', writer];
    await assert.rejects(run(['doc', card.id, '--type', 'design', '--body', 'Unauthorized replacement', '--agent-id', 'intruder']), /claimed by another agent/);
    await assert.rejects(run(['release', card.id, '--agent-id', 'intruder']), /does not hold this claim/);
    await assert.rejects(run(['stage', card.id, 'verify', '--reason', 'Skip implementation', ...actorArgs]), /Finish the current stage/);
    assert.equal((await show(card.id)).version, 2);
    await run(['claim', card.id, '--role', 'reviewer', '--agent-id', 'independent-reviewer']);
    await assert.rejects(run(['doc', card.id, '--type', 'design', '--body', 'Reviewer overwrote design', '--agent-id', 'independent-reviewer']), /claimed by another agent/);
    const observed = (await show(card.id)).version;
    const concurrentNotes = await Promise.allSettled([
      run(['append', card.id, '--body', 'Implementation evidence', '--turns', '2', '--tokens', '120', '--if-version', String(observed), ...actorArgs]),
      run(['comment', card.id, '--body', 'Independent review feedback', '--if-version', String(observed), '--agent-id', 'independent-reviewer']),
    ]);
    assert.equal(concurrentNotes.filter(result => result.status === 'fulfilled').length, 1);
    const stale = concurrentNotes.find(result => result.status === 'rejected');
    assert.ok(stale && stale.status === 'rejected');
    assert.match(stale.reason.message, /version conflict/);
    assert.equal((await show(card.id)).version, observed + 1);
    await run(['doc', card.id, '--type', 'design', '--body', 'Accepted design', ...actorArgs]);
    await run(['release', card.id, ...actorArgs]);
    const handoff = await show(card.id);
    const competition = await Promise.allSettled(['successor-a', 'successor-b'].map(actor =>
      run(['claim', card.id, '--agent-id', actor, '--if-version', String(handoff.version)])));
    assert.equal(competition.filter(result => result.status === 'fulfilled').length, 1);
    const successor = (competition.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<Item>).value.active_agents!.find(agent => agent.role !== 'reviewer')!.agent_id;
    const successorArgs = ['--agent-id', successor];
    await assert.rejects(run(['append', card.id, '--body', 'Late evidence from old owner', ...actorArgs]), /claimed by another agent/);
    await run(['stage', card.id, 'implement', '--reason', 'Design accepted', ...successorArgs]);
    await run(['append', card.id, '--body', 'Implemented and tested', '--turns', '3', '--tokens', '200', ...successorArgs]);
    await run(['stage', card.id, 'verify', '--reason', 'Implementation ready', ...successorArgs]);
    await run(['doc', card.id, '--type', 'test_report', '--body', 'Independent checks passed', ...successorArgs]);
    await run(['move', card.id, 'review', '--reason', 'All stages passed', ...successorArgs]);
    await run(['close', card.id, '--reason', 'Approved after independent review', ...successorArgs]);
    const closed = await show(card.id);
    assert.deepEqual(closed.active_agents, []);
    assert.equal(closed.stage_budget?.done_count, 3);
    assert.equal(closed.stage_budget?.total_turns, concurrentNotes[0].status === 'fulfilled' ? 5 : 3);
    assert.equal(closed.stage_budget?.total_tokens, concurrentNotes[0].status === 'fulfilled' ? 320 : 200);
    assert.deepEqual(closed.historical_agents?.map(agent => agent.agent_id).sort(), [writer, successor, 'independent-reviewer'].sort());
    const profile = await run(['agents', writer]) as { issue_ids: string[]; alive: boolean };
    assert.ok(profile.issue_ids.includes(card.id));
    assert.equal(profile.alive, false);
    await assert.rejects(run(['claim', 'ARCHIVED', '--agent-id', 'reopener']), /Reopen the item/);
    await run(['reopen', 'ARCHIVED', '--reason', 'New evidence', '--agent-id', 'reopener']);
    const reopened = await show('ARCHIVED');
    assert.equal(reopened.archived, false);
    assert.equal(reopened.close_reason, null);
    const reclaim = await run(['claim', '--next', '--agent-id', 'reopener']) as Item;
    assert.equal(reclaim.id, 'ARCHIVED');
    const boardBefore = await run(['board']);
    const historyBefore = await run(['replay']) as KanbanReplay;
    const detailBefore = await show(card.id);
    assert.equal(historyBefore.events.filter(event => event.action === 'claim' && ids.includes(event.id)).length, ids.length + 2);
    assert.ok(!JSON.stringify(historyBefore).includes('Accepted design'));
    await stopServer(server);
    server = await startServer(config);
    request = client(server);
    assert.deepEqual(await run(['board']), boardBefore);
    assert.deepEqual(await run(['replay']), historyBefore);
    assert.deepEqual(await show(card.id), detailBefore);
    await assert.rejects(run(['claim', '--next', '--agent-id', 'post-restart-agent']), /No ready items available/);
    const disk = JSON.parse(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'));
    assert.equal(disk.items.length, ids.length + 3);
    assert.equal(disk.replay.events.length, historyBefore.events.length);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('required Kanban substeps reject premature review and survive failed writes', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-substeps-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const id = 'REQUIRED-CHECKS';
    await request('/api/kanban/items/' + id, { method: 'PUT', body: {
      expected_version: 0, item: { id, title: 'Verify runtime and reconnect', column: 'doing', stage_budget: { stages: [
        { key: 'verify', label: 'Verification', status: 'current', substeps: [
          { key: 'runtime', label: 'Runtime', status: 'gap' },
          { key: 'reconnect', label: 'Reconnect', status: 'pending' },
        ] },
      ] } },
    } });
    const run = (args: string[]) => runKanbanCli(args, request);
    const actor = ['--agent-id', 'verifier'];
    await run(['claim', id, ...actor]);
    await assert.rejects(run(['move', id, 'review', '--reason', 'Still missing checks', ...actor]), /required stages and substeps/);
    await run(['substep', id, 'verify', 'runtime', '--status', 'done', '--reason', 'Runtime passed', ...actor]);
    await assert.rejects(run(['move', id, 'review', '--reason', 'Reconnect still pending', ...actor]), /required stages and substeps/);
    await run(['substep', id, 'verify', 'reconnect', '--status', 'na', '--reason', 'No persistent connection in this workflow', ...actor]);
    const detail = await run(['show', id]) as Item;
    assert.equal(detail.version, 4);
    assert.equal(detail.stage_budget?.stages?.[0].substeps_all_done, true);
    await run(['move', id, 'review', '--reason', 'Required checks resolved', ...actor]);
    const final = await run(['show', id]) as Item;
    assert.equal(final.version, 5);
    assert.equal(final.stage_budget?.done_count, 1);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban retains immutable records, idempotent receipts, CAS summaries and document history across hard restart', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-contributions-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    let request = client(server);
    const id = 'CONTRIBUTIONS';
    const other = 'OTHER-CARD';
    for (const itemId of [id, other]) {
      await request('/api/kanban/items/' + itemId, { method: 'PUT', body: {
        expected_version: 0, item: { id: itemId, title: 'Preserve evidence for ' + itemId, column: 'backlog' },
      } });
    }
    const show = (itemId: string) => request<Item>('/api/kanban/items/' + itemId);
    const act = async (itemId: string, action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + itemId + '/actions', {
      method: 'POST', body: { expected_version: (await show(itemId)).version, action },
    });
    const append = (itemId: string, input: Record<string, unknown>) => request<NonNullable<Item['records']>[number]>('/api/kanban/items/' + itemId + '/records', {
      method: 'POST', body: input,
    });
    const payload = { actor: 'analyst', body: 'Measured baseline and retained the raw evidence', idempotency_key: 'baseline-1', expected_version: 1 };
    const simultaneous = await Promise.all([append(id, payload), append(id, payload)]);
    assert.deepEqual(simultaneous[0], simultaneous[1]);
    const first = simultaneous[0];
    assert.equal(first.version, 2);
    assert.equal((await show(id)).version, 2);
    assert.equal((await show(id)).records?.length, 1);
    const replayAfterFirst = await request<KanbanReplay>('/api/kanban/replay');
    await assert.rejects(append(id, { ...payload, body: 'Different evidence' }), /idempotency key/);
    await assert.rejects(append(other, { ...payload }), /idempotency key/);
    await assert.rejects(append(id, { actor: 'analyst', body: 'References absent evidence', references: ['record-999999'] }), /referenced record/);
    assert.deepEqual(await request<KanbanReplay>('/api/kanban/replay'), replayAfterFirst);
    const otherRecord = await append(other, { actor: 'other-analyst', body: 'Another card evidence' });
    await assert.rejects(append(id, { actor: 'analyst', body: 'Cross-card reference', references: [otherRecord.record_id] }), /referenced record/);
    const correction = await append(id, { actor: 'analyst', body: 'Corrected the baseline interpretation', kind: 'correction', references: [first.record_id] });
    assert.equal(correction.version, 3);
    assert.ok(Number(correction.record_id.slice(7)) > Number(otherRecord.record_id.slice(7)));
    const page = await request<{ records: NonNullable<Item['records']>; next_after: string | null }>('/api/kanban/items/' + id + '/records?limit=1');
    assert.deepEqual(page.records, [first]);
    assert.equal(page.next_after, first.record_id);
    const secondPage = await request<typeof page>('/api/kanban/items/' + id + '/records?after=' + page.next_after + '&limit=1');
    assert.deepEqual(secondPage.records, [correction]);
    assert.equal(secondPage.next_after, null);
    await assert.rejects(request('/api/kanban/items/' + id + '/records?after=' + otherRecord.record_id), /cursor does not belong/);
    await assert.rejects(act(id, { op: 'summarize', actor: 'analyst', body: 'An outdated summary', through: first.record_id }), /latest record/);
    const summaryVersion = (await show(id)).version;
    const summaryAttempts = await Promise.allSettled(['Summary A', 'Summary B'].map(body => request('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: summaryVersion, action: { op: 'summarize', actor: 'analyst', body, through: correction.record_id } },
    })));
    assert.equal(summaryAttempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
    const summary = (await show(id)).current_summary!;
    assert.equal(summary.version, 1);
    assert.equal(summary.through, correction.record_id);
    await act(id, { op: 'summarize', actor: 'analyst', body: 'Reconciled final summary', through: correction.record_id });
    assert.equal((await show(id)).current_summary?.version, 2);
    await act(id, { op: 'doc', actor: 'analyst', type: 'design', body: 'Design v1' });
    await act(id, { op: 'doc', actor: 'analyst', type: 'design', body: 'Design v2' });
    const docs = await request<{ revisions: { body_md: string; version: number; author: string }[] }>('/api/kanban/items/' + id + '/docs/design');
    assert.deepEqual(docs.revisions.map(document => [document.version, document.body_md, document.author]), [[1, 'Design v1', 'analyst'], [2, 'Design v2', 'analyst']]);
    const combinedLog = await request<{ records: NonNullable<Item['records']>; next_after: string | null; timeline: NonNullable<Item['timeline']> }>(
      '/api/kanban/items/' + id + '/records?limit=1');
    assert.deepEqual(combinedLog.records, [first]);
    assert.equal(combinedLog.next_after, first.record_id);
    assert.ok(combinedLog.timeline.some(event => event.kind_label === 'doc' && event.body_md === 'design'));
    assert.deepEqual((await request<typeof docs>('/api/kanban/items/' + id + '/docs/design?version=1')).revisions, [docs.revisions[0]]);
    await assert.rejects(request('/api/kanban/items/' + id + '/docs/design?version=99'), /revision not found/);
    const summaries = await request<{ revisions: { body_md: string; version: number; through: string }[] }>('/api/kanban/items/' + id + '/summaries');
    assert.deepEqual(summaries.revisions.map(entry => entry.version), [2, 1]);
    assert.equal(summaries.revisions[0].body_md, 'Reconciled final summary');
    assert.equal(summaries.revisions[1].through, correction.record_id);
    const profile = await request<{ record_count: number; issue_ids: string[]; alive: boolean }>('/api/kanban/agents?id=analyst');
    assert.equal(profile.record_count, 6);
    assert.deepEqual(profile.issue_ids, [id]);
    assert.equal(profile.alive, false);
    await act(id, { op: 'claim', actor: 'new-owner', role: 'author' });
    const versionAfterClaim = (await show(id)).version;
    assert.deepEqual(await append(id, payload), first);
    assert.equal((await show(id)).version, versionAfterClaim);
    const detailBefore = await show(id);
    const replayBefore = await request<KanbanReplay>('/api/kanban/replay');
    await stopServer(server);
    server = await startServer(config);
    request = client(server);
    assert.deepEqual(await append(id, payload), first);
    assert.deepEqual(await show(id), detailBefore);
    assert.deepEqual(await request<KanbanReplay>('/api/kanban/replay'), replayBefore);
    assert.equal((await request<{ revisions: unknown[] }>('/api/kanban/items/' + id + '/revisions')).revisions.length, detailBefore.version);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban validates dependencies, metadata, terminal outcomes and archived reopening through the shared write owner', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-relations-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const show = (id: string) => request<Item>('/api/kanban/items/' + id);
    const act = async (id: string, action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: (await show(id)).version, action },
    });
    for (const id of ['TASK-A', 'TASK-B', 'PARENT']) {
      await request('/api/kanban/items/' + id, { method: 'PUT', body: {
        expected_version: 0, item: { id, title: id, column: 'backlog', domain: 'DEMO' },
      } });
    }
    await act('TASK-A', { op: 'link', actor: 'user', rel: 'blocked_by', target: 'TASK-B' });
    await assert.rejects(act('TASK-B', { op: 'link', actor: 'user', rel: 'blocked_by', target: 'TASK-A' }), /cannot form a cycle/);
    await assert.rejects(act('TASK-A', { op: 'link', actor: 'user', rel: 'related', target: 'MISSING' }), /target does not exist/);
    await assert.rejects(act('TASK-A', { op: 'link', actor: 'user', rel: 'related', target: 'TASK-A' }), /same item/);
    await assert.rejects(act('TASK-A', { op: 'claim', actor: 'writer', role: 'author' }), /blocked/);
    assert.equal((await show('TASK-A')).is_blocked, true);
    const ready = await request<Item[]>('/api/kanban/ready');
    assert.deepEqual(ready.map(item => item.id), ['TASK-B', 'PARENT']);
    await act('TASK-B', { op: 'link', actor: 'user', rel: 'subtask_of', target: 'PARENT' });
    assert.equal((await show('PARENT')).is_blocked, true);
    assert.deepEqual((await show('PARENT')).incoming_relations?.map(link => link.source), ['TASK-B']);
    await assert.rejects(act('TASK-B', { op: 'link', actor: 'user', rel: 'blocked_by', target: 'PARENT' }), /cannot form a cycle/);
    await act('TASK-B', { op: 'close', actor: 'user', outcome: 'deferred', reason: 'Evidence is not available yet' });
    assert.equal((await show('TASK-A')).is_blocked, false);
    assert.equal((await show('PARENT')).is_blocked, false);
    await act('TASK-A', { op: 'claim', actor: 'writer', role: 'author' });
    await act('TASK-A', { op: 'update', actor: 'user', reason: 'Focus the work', patch: { title: 'Investigate baseline', priority: 'high', tags: ['performance', 'performance'], pinned: true } });
    const edited = await show('TASK-A');
    assert.equal(edited.title, 'Investigate baseline');
    assert.deepEqual(edited.tags, ['performance']);
    assert.ok(edited.pinned_at);
    await assert.rejects(act('TASK-A', { op: 'update', actor: 'user', reason: 'Illegal priority', patch: { priority: 'critical' } }), /400/);
    await assert.rejects(act('TASK-A', { op: 'update', actor: 'user', reason: 'Skip lifecycle', patch: { column: 'done' } }), /400/);
    await act('TASK-A', { op: 'comment', actor: 'user', kind: 'human_constraint', body: 'Preserve baseline compatibility' });
    assert.equal((await show('TASK-A')).human_constraints?.at(-1)?.body_md, 'Preserve baseline compatibility');
    await act('TASK-A', { op: 'link', actor: 'user', kind: 'CR', ref: 'demo-change', url: 'https://example.org/review/1' });
    await assert.rejects(act('TASK-A', { op: 'link', actor: 'user', kind: 'CR', ref: 'unsafe', url: 'javascript:alert(1)' }), /HTTP\(S\)|400/);
    await act('TASK-A', { op: 'unlink', actor: 'user', ref: 'demo-change' });
    assert.deepEqual((await show('TASK-A')).external_links, []);
    await act('TASK-A', { op: 'unlink', actor: 'user', rel: 'blocked_by', target: 'TASK-B' });
    assert.deepEqual((await show('TASK-A')).relations, []);
    const listed = await request<{ items: Item[] }>('/api/kanban/items?domain=DEMO&priority=high&tag=performance&q=baseline');
    assert.deepEqual(listed.items.map(item => item.id), ['TASK-A']);
    await assert.rejects(act('TASK-A', { op: 'close', actor: 'writer', outcome: 'resolved', reason: 'Unverified resolution' }), /enter Review/);
    await act('TASK-A', { op: 'close', actor: 'writer', outcome: 'duplicate', duplicate_of: 'TASK-B', reason: 'The same investigation' });
    assert.equal((await show('TASK-A')).outcome, 'duplicate');
    assert.deepEqual((await show('TASK-A')).active_agents, []);
    await act('TASK-A', { op: 'reopen', actor: 'writer', reason: 'A distinct follow-up' });
    assert.equal((await show('TASK-A')).outcome, null);
    assert.equal((await show('TASK-A')).archived, false);
    for (const column of ['backlog', 'doing', 'review', 'done']) {
      const id = 'ARCHIVED-' + column.toUpperCase();
      await request('/api/kanban/items/' + id, { method: 'PUT', body: {
        expected_version: 0, item: { id, title: 'Archived ' + column, column, archived: true },
      } });
      await act(id, { op: 'reopen', actor: 'writer', reason: 'New evidence' });
      const reopened = await show(id);
      assert.equal(reopened.column, 'backlog');
      assert.equal(reopened.archived, false);
      await act(id, { op: 'claim', actor: 'writer', role: 'author' });
      await act(id, { op: 'update', actor: 'user', patch: { archived: true }, reason: 'Archive and release the claim' });
      assert.deepEqual((await show(id)).active_agents, []);
    }
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban preserves legacy authored documents and metadata while starting truthful revision history', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-legacy-'));
  let server: Server | undefined;
  try {
    await mkdir(path.join(config, 'kanban'));
    const legacy = { id: 'LEGACY', title: 'Legacy evidence', column: 'backlog', version: 3,
      context_md: 'Original historical context', docs: { design: { body_md: 'Original authored design' } },
      current_summary: { body_md: 'Original summary without a known coverage cursor', version: 1 },
      historical_agents: [{ agent_id: 'legacy-author', provider: 'codex', model: 'original-model', role: 'author', mode: 'working' }],
      timeline: [{ uid: 'legacy-uuid', author: 'legacy-author', kind_label: 'append', body_md: 'Original immutable evidence', created_at: '2026-01-01T00:00:00.000Z' }],
    };
    await writeFile(path.join(config, 'kanban', 'items.json'), JSON.stringify([legacy]));
    server = await startServer(config);
    const request = client(server);
    const before = await request<Item>('/api/kanban/items/LEGACY');
    assert.equal(before.context_md, legacy.context_md);
    assert.equal(before.timeline?.[0].body_md, legacy.timeline[0].body_md);
    await request('/api/kanban/items/LEGACY/actions', { method: 'POST', body: {
      expected_version: before.version, action: { op: 'doc', actor: 'user', type: 'design', body: 'New human design' },
    } });
    const after = await request<Item>('/api/kanban/items/LEGACY');
    assert.equal(after.docs?.design?.version, 2);
    assert.deepEqual(after.document_revisions?.design?.map(document => [document.version, document.body_md]), [[1, legacy.docs.design.body_md], [2, 'New human design']]);
    const record = await request<NonNullable<Item['records']>[number]>('/api/kanban/items/LEGACY/records', {
      method: 'POST', body: { actor: 'successor', body: 'New evidence with an authoritative cursor' },
    });
    await request('/api/kanban/items/LEGACY/actions', { method: 'POST', body: {
      expected_version: record.version, action: { op: 'summarize', actor: 'successor', through: record.record_id, body: 'New cursor-bound summary' },
    } });
    const summarized = await request<Item>('/api/kanban/items/LEGACY');
    assert.equal(summarized.current_summary?.version, 2);
    assert.equal(summarized.summaries?.[1].body_md, legacy.current_summary.body_md);
    assert.equal(summarized.summaries?.[1].through, '');
    assert.equal(summarized.context_md, legacy.context_md);
    assert.ok(summarized.timeline?.some(event => event.uid === 'legacy-uuid' && event.author === 'legacy-author'));
    const profile = await request<{ provider: string; model: string; role: string; mode: string; alive: boolean }>('/api/kanban/agents?id=legacy-author');
    assert.equal(profile.provider, 'codex');
    assert.equal(profile.model, 'original-model');
    assert.equal(profile.role, 'author');
    assert.equal(profile.mode, 'resting');
    assert.equal(profile.alive, false);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban separates reviewer contributions, writer authority and human supervision without fabricating a claim', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-role-ownership-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const id = 'ROLE-OWNERSHIP';
    await request('/api/kanban/items/' + id, { method: 'PUT', body: {
      expected_version: 0, item: { id, title: 'Review without writer promotion', column: 'doing', stage_budget: { stages: [
        { key: 'design', label: 'Design', status: 'current', substeps: [{ key: 'spec', label: 'Specification', status: 'pending' }] },
        { key: 'implement', label: 'Implementation', status: 'pending' },
      ] } },
    } });
    const show = () => request<Item>('/api/kanban/items/' + id);
    const act = async (action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: (await show()).version, action },
    });
    await act({ op: 'claim', actor: 'writer', role: 'author' });
    await act({ op: 'doc', actor: 'writer', type: 'design', body: 'Writer design' });
    await act({ op: 'claim', actor: 'reviewer', role: 'reviewer' });
    const claimed = (await show()).active_agents;
    const review = await request<NonNullable<Item['records']>[number]>('/api/kanban/items/' + id + '/records', {
      method: 'POST', body: { actor: 'reviewer', kind: 'review', body: 'Independent review evidence', idempotency_key: 'review-1' },
    });
    assert.equal(review.agent_id, 'reviewer');
    assert.equal(review.kind, 'review');
    assert.deepEqual((await show()).active_agents, claimed);
    await assert.rejects(request('/api/kanban/items/' + id + '/records', {
      method: 'POST', body: { actor: 'observer', kind: 'review', body: 'Unclaimed review evidence' },
    }), /reviewer|claimed by another agent/);
    const humanDesign = await act({ op: 'doc', actor: 'user', type: 'design', body: 'Human-refined design' });
    assert.equal(humanDesign.docs?.design?.author, 'user');
    assert.deepEqual(humanDesign.active_agents, claimed);
    await assert.rejects(act({ op: 'move', actor: 'user', column: 'review', reason: 'Premature submission' }), /required stages and substeps/);
    const humanVersion = (await show()).version;
    await assert.rejects(request('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: humanVersion - 1, action: { op: 'doc', actor: 'user', type: 'design', body: 'Stale human draft' } },
    }), /version conflict/);
    assert.equal((await show()).docs?.design?.body_md, 'Human-refined design');
    await act({ op: 'release', actor: 'writer' });
    const reviewerOnly = await show();
    await assert.rejects(act({ op: 'doc', actor: 'reviewer', type: 'design', body: 'Reviewer overwrote writer content' }), /claim a writer role/);
    await assert.rejects(act({ op: 'stage', actor: 'reviewer', stage: 'implement', reason: 'Implicit writer promotion' }), /claim a writer role/);
    await assert.rejects(act({ op: 'substep', actor: 'reviewer', stage: 'design', step: 'spec', status: 'done', reason: 'Implicit writer promotion' }), /claim a writer role/);
    assert.equal((await show()).version, reviewerOnly.version);
    await request('/api/kanban/items/' + id + '/records', { method: 'POST', body: {
      actor: 'reviewer', kind: 'review', body: 'Review evidence after writer handoff', idempotency_key: 'review-2',
    } });
    assert.deepEqual((await show()).active_agents, reviewerOnly.active_agents);
    await act({ op: 'release', actor: 'reviewer' });
    await act({ op: 'claim', actor: 'reviewer', role: 'author' });
    await act({ op: 'substep', actor: 'reviewer', stage: 'design', step: 'spec', status: 'done', reason: 'Addressed the review as a writer' });
    await act({ op: 'stage', actor: 'reviewer', stage: 'implement', reason: 'Explicit writer accepted design' });
    await act({ op: 'move', actor: 'user', column: 'review', reason: 'Human verified implementation evidence' });
    assert.equal((await show()).active_agents?.[0].agent_id, 'reviewer');
    const closed = await act({ op: 'close', actor: 'user', outcome: 'resolved', reason: 'Human approved the verified outcome' });
    assert.deepEqual(closed.active_agents, []);
    assert.equal(closed.column, 'done');
    const reopened = await act({ op: 'reopen', actor: 'user', reason: 'Human found a follow-up' });
    assert.equal(reopened.column, 'backlog');
    assert.deepEqual(reopened.active_agents, []);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban presents fresh runtime presence without losing reported claims or historical session coordinates', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-runtime-presence-'));
  let server: Server | undefined;
  try {
    const identity: KanbanRuntimeAgent = { display_name: 'Implementation agent', provider: 'codex', model: 'test-model',
      provider_session_id: 'native-session-1', worktree: 'example-workspace', mode: 'working', alive: true };
    server = await startServer(config, { 'native-agent': identity });
    const request = client(server);
    const send = async (message: Record<string, unknown>) => {
      const receipt = once(server!.child, 'message', { signal: AbortSignal.timeout(5000) });
      server!.child.send(message);
      return (await receipt)[0] as { counts: Record<string, number> };
    };
    const show = (id: string) => request<Item>('/api/kanban/items/' + id);
    const act = async (id: string, action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: (await show(id)).version, action },
    });
    for (const id of ['NATIVE-A', 'NATIVE-B', 'REPORTED']) {
      await request('/api/kanban/items/' + id, { method: 'PUT', body: {
        expected_version: 0, item: { id, title: id, column: 'backlog' },
      } });
      await act(id, { op: 'claim', actor: id === 'REPORTED' ? 'external-agent' : 'native-agent', role: 'author' });
    }
    const initial = (await show('NATIVE-A')).active_agents![0];
    assert.equal(initial.provider, identity.provider);
    assert.equal(initial.model, identity.model);
    assert.equal(initial.worktree, identity.worktree);
    assert.equal(initial.provider_session_id, identity.provider_session_id);
    assert.equal(initial.mode, 'working');
    assert.equal(initial.alive, true);
    assert.equal(initial.presence_source, 'runtime');
    assert.equal((await show('REPORTED')).active_agents![0].presence_source, 'reported');
    await send({ runtime: { 'native-agent': { ...identity, mode: 'resting', alive: true } }, resetCounts: true });
    const board = await request<{ columns: { items: Item[] }[] }>('/api/kanban/board');
    const cards = board.columns.flatMap(column => column.items);
    assert.equal(cards.find(card => card.id === 'NATIVE-A')?.active_agents?.[0].mode, 'resting');
    assert.equal(cards.find(card => card.id === 'NATIVE-B')?.active_agents?.[0].alive, true);
    const counts = (await send({ inspect: true })).counts;
    assert.equal(counts['native-agent'], 1);
    assert.equal(counts['external-agent'], 1);
    await send({ runtime: {} });
    const lost = (await show('NATIVE-A')).active_agents![0];
    assert.equal(lost.mode, 'resting');
    assert.equal(lost.alive, false);
    assert.equal(lost.presence_source, 'runtime');
    assert.equal(lost.provider_session_id, identity.provider_session_id);
    const profile = await request<{ alive: boolean; mode: string; issue_ids: string[] }>('/api/kanban/agents?id=native-agent');
    assert.equal(profile.alive, false);
    assert.equal(profile.mode, 'resting');
    assert.deepEqual(profile.issue_ids, ['NATIVE-A', 'NATIVE-B']);
    const persisted = JSON.parse(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'));
    assert.equal(persisted.items.find((item: Item) => item.id === 'NATIVE-A').active_agents[0].mode, 'working');
    await act('NATIVE-A', { op: 'release', actor: 'native-agent' });
    const history = (await show('NATIVE-A')).historical_agents![0];
    assert.equal(history.provider_session_id, identity.provider_session_id);
    assert.equal(history.model, identity.model);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban creates initial relations, artifacts and constraints atomically or rejects the entire new card', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-seeded-create-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const create = (id: string, fields: Record<string, unknown> = {}) => request<Item>('/api/kanban/items/' + id, {
      method: 'PUT', body: { expected_version: 0, item: { id, title: id, column: 'backlog', ...fields } },
    });
    await create('PARENT');
    await create('DEPENDENCY');
    const before = await request<KanbanReplay>('/api/kanban/replay');
    await assert.rejects(create('MISSING-TARGET', { relations: [{ rel: 'blocked_by', target: 'ABSENT' }] }), /target does not exist/);
    await assert.rejects(create('SELF-TARGET', { parent_id: 'SELF-TARGET' }), /same item/);
    await assert.rejects(create('TWO-PARENTS', { parent_id: 'PARENT', relations: [{ rel: 'subtask_of', target: 'DEPENDENCY' }] }), /current parent/);
    await assert.rejects(create('UNSAFE-ARTIFACT', { external_links: [{ kind: 'CR', ref: 'unsafe', url: 'javascript:alert(1)' }] }), /400/);
    await assert.rejects(create('EMPTY-CONSTRAINT', { human_constraints: [{ body_md: '   ' }] }), /400/);
    for (const id of ['MISSING-TARGET', 'SELF-TARGET', 'TWO-PARENTS', 'UNSAFE-ARTIFACT', 'EMPTY-CONSTRAINT']) {
      await assert.rejects(request('/api/kanban/items/' + id), /404/);
    }
    assert.deepEqual(await request<KanbanReplay>('/api/kanban/replay'), before);
    const created = await create('SEEDED', { parent_id: 'PARENT',
      relations: [{ rel: 'blocked_by', target: 'DEPENDENCY', note: 'Wait for the upstream evidence' }],
      human_constraints: [{ body_md: 'Keep baseline compatibility' }],
      external_links: [{ kind: 'CR', ref: 'demo-change', url: 'https://example.org/review/1' }],
    });
    assert.equal(created.version, 1);
    assert.equal(created.is_blocked, true);
    const detail = await request<Item>('/api/kanban/items/SEEDED');
    assert.equal(detail.version, 1);
    assert.equal(detail.parent_id, 'PARENT');
    assert.deepEqual(detail.relations?.map(link => [link.rel, link.target]), [['blocked_by', 'DEPENDENCY'], ['subtask_of', 'PARENT']]);
    assert.equal(detail.external_links?.[0].ref, 'demo-change');
    assert.deepEqual(detail.human_constraints, [{ author: 'user', body_md: 'Keep baseline compatibility' }]);
    assert.equal(detail.is_blocked, true);
    const replay = await request<KanbanReplay>('/api/kanban/replay');
    assert.equal(replay.events.length, before.events.length + 1);
    assert.equal(replay.events.at(-1)?.action, 'created');
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban scopes personal mute to the trusted reader with independent CAS and no shared history or ready-queue mutation', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-reader-preferences-'));
  let server: Server | undefined;
  try {
    server = await startServer(config, undefined, 'authenticated-reader-a');
    let request = client(server);
    assert.deepEqual(await request('/api/kanban/viewer?actor=other-user&read_only=true&scope=other-reader'), { assignee: 'user', read_only: false });
    const show = () => request<Item>('/api/kanban/items/PERSONAL');
    const preference = () => request<{ muted: boolean; version: number }>('/api/kanban/preferences/PERSONAL');
    const mute = (muted: boolean, expected_version: number, extra: Record<string, unknown> = {}) => request('/api/kanban/preferences/PERSONAL', {
      method: 'PUT', body: { muted, expected_version, ...extra },
    });
    const scope = async (viewerScope: string) => {
      const receipt = once(server!.child, 'message');
      server!.child.send({ viewerScope });
      await receipt;
    };
    await request('/api/kanban/items/PERSONAL', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'PERSONAL', title: 'Shared work with personal presentation', column: 'backlog' },
    } });
    await request('/api/kanban/items/LEGACY-MUTE', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'LEGACY-MUTE', title: 'Historically global mute', column: 'backlog', muted: true },
    } });
    const persisted = await readFile(path.join(config, 'kanban', 'items.json'), 'utf8');
    const history = await request<KanbanReplay>('/api/kanban/replay');
    const ready = await request<Item[]>('/api/kanban/ready');
    assert.deepEqual(ready.map(item => item.id), ['PERSONAL']);
    for (const actor of ['user', 'writer']) {
      await assert.rejects(request('/api/kanban/items/PERSONAL/actions', { method: 'POST', body: {
        expected_version: 1, action: { op: 'update', actor, reason: 'Attempt a shared mute bypass', patch: { title: 'Must not partially apply', muted: true } },
      } }), /400/);
    }
    await assert.rejects(request('/api/kanban/items/LEGACY-MUTE/actions', { method: 'POST', body: {
      expected_version: 1, action: { op: 'update', actor: 'user', reason: 'Attempt a legacy global unmute', patch: { muted: false } },
    } }), /400/);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    assert.deepEqual(await request('/api/kanban/replay'), history);
    assert.deepEqual(await preference(), { muted: false, version: 0 });
    await assert.rejects(mute(true, 0, { scope: 'authenticated-reader-b' }), /400/);
    await assert.rejects(mute(true, -1), /400/);
    await assert.rejects(request('/api/kanban/preferences/ABSENT', { method: 'PUT', body: { expected_version: 0, muted: true } }), /404/);
    await assert.rejects(request('/api/kanban/preferences/ABSENT'), /404/);
    const competing = await Promise.allSettled([mute(true, 0), mute(true, 0)]);
    assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
    const conflict = competing.find(result => result.status === 'rejected');
    assert.ok(conflict && conflict.status === 'rejected');
    assert.match(conflict.reason.message, /409.*preference changed/);
    assert.deepEqual(await preference(), { muted: true, version: 1 });
    assert.equal((await show()).muted, true);
    const board = await request<{ columns: { items: Item[] }[] }>('/api/kanban/board');
    assert.equal(board.columns.flatMap(column => column.items).find(item => item.id === 'PERSONAL')?.muted, true);
    const listed = await request<{ items: Item[] }>('/api/kanban/items');
    assert.equal(listed.items.find(item => item.id === 'PERSONAL')?.muted, true);
    assert.deepEqual(await request('/api/kanban/ready'), ready);
    assert.deepEqual(await request('/api/kanban/replay'), history);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    await scope('authenticated-reader-b');
    assert.deepEqual(await preference(), { muted: false, version: 0 });
    assert.equal((await show()).muted, false);
    assert.deepEqual(await mute(true, 0), { muted: true, version: 1 });
    assert.deepEqual(await mute(false, 1), { muted: false, version: 2 });
    await scope('authenticated-reader-a');
    assert.deepEqual(await preference(), { muted: true, version: 1 });
    assert.deepEqual(await request('/api/kanban/preferences/LEGACY-MUTE'), { muted: true, version: 0 });
    await request('/api/kanban/preferences/LEGACY-MUTE', { method: 'PUT', body: { expected_version: 0, muted: false } });
    assert.equal((await request<Item>('/api/kanban/items/LEGACY-MUTE')).muted, false);
    assert.deepEqual(await request('/api/kanban/ready'), ready);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    await stopServer(server);
    server = await startServer(config, undefined, 'authenticated-reader-a');
    request = client(server);
    assert.deepEqual(await preference(), { muted: true, version: 1 });
    assert.equal((await show()).muted, true);
    await scope('authenticated-reader-b');
    assert.deepEqual(await preference(), { muted: false, version: 2 });
    assert.deepEqual(await request('/api/kanban/replay'), history);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    const claimed = await request<Item>('/api/kanban/claim', { method: 'POST', body: { op: 'claim', actor: 'writer', role: 'author' } });
    assert.equal(claimed.id, 'PERSONAL');
    assert.equal(claimed.version, 2);
    assert.equal(claimed.muted, false);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban enforces completed-stage and dependency guards on every resolved and direct-reopen edge', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-terminal-guards-'));
  let server: Server | undefined;
  try {
    server = await startServer(config);
    const request = client(server);
    const create = (id: string, fields: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id, {
      method: 'PUT', body: { expected_version: 0, item: { id, title: id, ...fields } },
    });
    const show = (id: string) => request<Item>('/api/kanban/items/' + id);
    const act = async (id: string, action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: (await show(id)).version, action },
    });
    await create('IMPORTED-REVIEW', { column: 'review', stage_budget: { stages: [
      { key: 'verify', label: 'Verification', status: 'pending', substeps: [{ key: 'test', label: 'Tests', status: 'pending' }] },
    ] } });
    await create('DEPENDENCY', { column: 'backlog' });
    await create('ARCHIVED-BLOCKED', { column: 'done', archived: true, relations: [{ rel: 'blocked_by', target: 'DEPENDENCY' }] });
    const persisted = await readFile(path.join(config, 'kanban', 'items.json'), 'utf8');
    const history = await request<KanbanReplay>('/api/kanban/replay');
    await assert.rejects(act('IMPORTED-REVIEW', { op: 'move', actor: 'user', column: 'done', reason: 'Skip required tests' }), /required stages and substeps/);
    await assert.rejects(act('IMPORTED-REVIEW', { op: 'close', actor: 'user', outcome: 'resolved', reason: 'Skip required tests' }), /required stages and substeps/);
    await assert.rejects(act('ARCHIVED-BLOCKED', { op: 'reopen', actor: 'user', column: 'doing', reason: 'Skip dependency' }), /blocked/);
    await assert.rejects(act('ARCHIVED-BLOCKED', { op: 'reopen', actor: 'user', column: 'review', reason: 'Skip dependency' }), /blocked/);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    assert.deepEqual(await request('/api/kanban/replay'), history);
    await act('IMPORTED-REVIEW', { op: 'close', actor: 'user', outcome: 'deferred', reason: 'Wait for verification evidence' });
    const closed = await show('IMPORTED-REVIEW');
    await assert.rejects(act('IMPORTED-REVIEW', { op: 'reopen', actor: 'user', column: 'review', reason: 'Still missing tests' }), /required stages and substeps/);
    assert.deepEqual(await show('IMPORTED-REVIEW'), closed);
    const backlog = await act('IMPORTED-REVIEW', { op: 'reopen', actor: 'user', reason: 'Return to a legal verification path' });
    assert.equal(backlog.column, 'backlog');
    await act('IMPORTED-REVIEW', { op: 'claim', actor: 'writer', role: 'author' });
    await act('IMPORTED-REVIEW', { op: 'substep', actor: 'writer', stage: 'verify', step: 'test', status: 'done', reason: 'Tests passed' });
    await act('IMPORTED-REVIEW', { op: 'move', actor: 'writer', column: 'review', reason: 'Verification complete' });
    const resolved = await act('IMPORTED-REVIEW', { op: 'move', actor: 'user', column: 'done', reason: 'Human approved the verified outcome' });
    assert.equal(resolved.outcome, 'resolved');
    assert.deepEqual(resolved.active_agents, []);
    const log = await request<{ records: unknown[]; next_after: string | null; timeline: NonNullable<Item['timeline']> }>('/api/kanban/items/IMPORTED-REVIEW/records');
    assert.deepEqual(log.records, []);
    assert.equal(log.next_after, null);
    assert.ok(log.timeline.some(event => event.kind_label === 'move' && event.body_md?.includes('Human approved the verified outcome')));
    const reopened = await act('ARCHIVED-BLOCKED', { op: 'reopen', actor: 'user', reason: 'Track the blocked follow-up in Backlog' });
    assert.equal(reopened.column, 'backlog');
    assert.equal(reopened.is_blocked, true);
  } finally {
    if (server) await stopServer(server);
    await rm(config, { recursive: true, force: true });
  }
});

test('native Kanban preserves host artifact observations while new links stay unverified and unsafe URLs never trigger probes', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-artifact-observations-'));
  let server: Server | undefined;
  let probes = 0;
  const probe = createServer((_request, response) => { probes++; response.writeHead(503).end('A link must not be probed automatically'); });
  try {
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const address = probe.address();
    assert.ok(address && typeof address !== 'string');
    const probeUrl = `http://127.0.0.1:${address.port}/artifact`;
    const check = { kind: 'build', ref_key: 'build-1', status: 'build_pending', status_label: 'Waiting for approval',
      is_closed: false, is_merged: false, detail: 'Owner validation found an outstanding check.',
      assignee: 'Example reviewer', assignee_id: 'reviewer-1', checked_at: '2026-11-30T10:00:00.000Z', checked_by: 'host-validator' };
    const warnings = [{ code: 'artifact_pending', message: 'The linked artifact has not passed its host checks.', severity: 'warning' }];
    const artifact = { id: 'artifact-1', kind: 'build', ref: 'build-1', ref_key: 'build-1', label: 'Example build',
      url: probeUrl, note: 'Host-supplied observations', added_by: 'original-author', added_at: '2026-11-29T10:00:00.000Z', check };
    const seed = { id: 'HOST-SEED', title: 'Imported source validation', column: 'backlog', version: 1,
      external_links: [artifact, { kind: 'doc', ref: 'legacy-without-check', url: 'https://example.org/reference' }],
      link_warnings: warnings, link_mismatch_count: 1 };
    await mkdir(path.join(config, 'kanban'));
    await writeFile(path.join(config, 'kanban', 'items.json'), JSON.stringify([seed]));
    server = await startServer(config);
    let request = client(server);
    const show = async (id: string) => kanbanDetail.parse(await request('/api/kanban/items/' + id));
    const act = async (id: string, action: Record<string, unknown>) => request<Item>('/api/kanban/items/' + id + '/actions', {
      method: 'POST', body: { expected_version: (await show(id)).version, action },
    });
    const imported = await show(seed.id);
    assert.deepEqual(imported.external_links?.[0], artifact);
    assert.equal(imported.external_links?.[1].check, undefined);
    assert.deepEqual(imported.link_warnings, warnings);
    const board = await request<{ columns: unknown[] }>('/api/kanban/board');
    const cards = board.columns.flatMap(column => kanbanColumn.parse(column).items);
    assert.deepEqual(cards.find(item => item.id === seed.id)?.link_warnings, warnings);
    await act(seed.id, { op: 'doc', actor: 'user', type: 'design', body: 'Keep imported validation observations intact' });
    assert.deepEqual((await show(seed.id)).external_links?.[0], artifact);
    assert.deepEqual((await show(seed.id)).link_warnings, warnings);
    const created = await request<Item>('/api/kanban/items/NATIVE', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'NATIVE', title: 'New native links are not validated', column: 'backlog',
        external_links: [{ kind: 'build', ref: 'client-claim', url: probeUrl,
          check: { status: 'merged', is_merged: true, checked_at: check.checked_at, checked_by: 'forged-validator' },
          added_by: 'forged-validator', added_at: check.checked_at }],
      },
    } });
    assert.deepEqual(created.external_links?.[0].check, { status: 'unverified' });
    assert.equal(created.external_links?.[0].added_by, 'user');
    assert.notEqual(created.external_links?.[0].added_at, check.checked_at);
    const linked = await act('NATIVE', { op: 'link', actor: 'writer', kind: 'report', ref: 'native-report', url: probeUrl,
      check: { status: 'passed', checked_at: check.checked_at, checked_by: 'forged-validator' } });
    assert.deepEqual(linked.external_links?.[1].check, { status: 'unverified' });
    assert.equal(linked.external_links?.[1].added_by, 'writer');
    const persisted = await readFile(path.join(config, 'kanban', 'items.json'), 'utf8');
    const history = await request<KanbanReplay>('/api/kanban/replay');
    for (const url of ['javascript:alert(1)', 'data:text/html,unsafe', 'file:///tmp/unsafe', 'ftp://example.org/artifact',
      '//example.org/artifact', 'https://user:password@example.org/artifact', 'https://user@example.org/artifact',
      'https://%75ser:%70assword@example.org/artifact']) {
      await assert.rejects(act('NATIVE', { op: 'link', actor: 'writer', kind: 'report', ref: 'unsafe', url }), /400/);
    }
    await assert.rejects(request('/api/kanban/items/CREDENTIALS', { method: 'PUT', body: {
      expected_version: 0, item: { id: 'CREDENTIALS', title: 'Reject credential URLs atomically', column: 'backlog',
        external_links: [{ kind: 'report', ref: 'unsafe', url: 'https://user:password@example.org/artifact' }] },
    } }), /400/);
    assert.equal(await readFile(path.join(config, 'kanban', 'items.json'), 'utf8'), persisted);
    assert.deepEqual(await request('/api/kanban/replay'), history);
    assert.equal(probes, 0);
    await stopServer(server);
    server = await startServer(config);
    request = client(server);
    assert.deepEqual((await show(seed.id)).external_links?.[0], artifact);
    assert.deepEqual((await show(seed.id)).link_warnings, warnings);
    assert.deepEqual((await show('NATIVE')).external_links?.map(link => link.check), [{ status: 'unverified' }, { status: 'unverified' }]);
    assert.equal(probes, 0);
  } finally {
    try { if (server) await stopServer(server); }
    finally {
      probe.closeAllConnections();
      try { if (probe.listening) await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve())); }
      finally { await rm(config, { recursive: true, force: true }); }
    }
  }
});
