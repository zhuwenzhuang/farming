import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import {
  AgentDelegationCoordinator, type DelegationAgent, type DelegationPorts, type DeliveryResult,
} from '../agent-delegation.cts';
import { DelegationStore, type DelegationDelivery } from '../agent-delegation-store.cts';

function agent(id: string): DelegationAgent {
  return { id, sessionKey: 'session-' + id, recordId: 'record-' + id, busy: false,
    through: 0, turnHandle: '', attention: false };
}
async function until(check: () => boolean, note: string) {
  const limit = Date.now() + 7000;
  while (!check()) {
    if (Date.now() > limit) assert.fail(note);
    await pause(10);
  }
}
function gate<T>() {
  let release!: (result: T) => void;
  const pending = new Promise<T>(resolve => { release = resolve; });
  return { release, pending };
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'farm-delegate-'));
  const root = agent('director');
  const agents = new Map([[root.id, root], ['outsider', agent('outsider')]]);
  const calls: DelegationDelivery[] = [];
  const canceled: string[] = [];
  const archived: string[] = [];
  const abandoned: string[] = [];
  const errors: unknown[] = [];
  const pending = new Map<string, (result: DeliveryResult) => void>();
  const ports: DelegationPorts = {
    agent: id => agents.get(id) || null,
    senderName: id => 'Original ' + id,
    launch: async job => {
      const child = agent(job.id);
      agents.set(job.id, child);
      return child;
    },
    execute: async (run, current) => {
      assert.ok(current());
      assert.ok(!calls.some(prev => prev.requestId === run.requestId), 'one execution per request');
      calls.push(run);
      const live = agents.get(run.target.id)!;
      live.busy = true;
      const outcome = gate<DeliveryResult>();
      pending.set(live.id, outcome.release);
      const result = await outcome.pending;
      pending.delete(live.id);
      live.busy = false;
      live.through = result.through || 0;
      live.turnHandle = result.turnHandle || '';
      return result;
    },
    archived: job => archived.includes(job.id),
    reconcile: async () => null,
    cancel: async run => {
      canceled.push(run.target.id);
      pending.get(run.target.id)?.({ outcome: 'canceled', text: '' });
    },
    abandon: async child => { abandoned.push(child.id); },
    accept: async job => {
      const current = agents.get(job.id)!;
      if (current.attention || current.through !== job.through) throw new Error('Changed');
      archived.push(job.id);
      agents.delete(job.id);
    },
    changed: () => {},
    error: error => { errors.push(error); },
  };
  let service = new AgentDelegationCoordinator(dir, ports, Promise.resolve());
  async function restart() {
    service.dispose();
    await service.whenReady();
    service = new AgentDelegationCoordinator(dir, ports, Promise.resolve());
    await service.whenReady();
  }
  t.after(async () => {
    service.dispose();
    await service.whenReady();
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  async function start(key: string, parent = root.id, task = key) {
    const result = await service.command(parent, { action: 'spawn', command: 'codex', task, title: key, requestId: key });
    assert('agentId' in result);
    return result.agentId;
  }
  async function list(parent = root.id) {
    const result = await service.command(parent, { action: 'list' });
    assert('children' in result);
    return result.children;
  }
  const accept = (agentId: string, through = 1, revision = 1, parent = root.id) =>
    service.command(parent, { action: 'accept', agentId, through, revision });
  const send = (agentId: string, task: string, revision = 1) =>
    service.command(root.id, { action: 'send', agentId, task, revision });
  function end(id: string, text = 'delivered', through = 1) {
    assert.ok(pending.has(id));
    pending.get(id)!({ outcome: 'completed', text, turnHandle: id + '-' + through, through });
  }
  return { get service() { return service; }, dir, root, agents, ports, calls, pending, archived, canceled, abandoned, errors,
    start, list, accept, send, end, restart };
}

test('sibling slots, retries, strict review and recovery keep the exact child and revision', async t => {
  const h = await setup(t);
  h.root.busy = true;
  const [a, b, c, dup] = await Promise.all(['titles', 'motion', 'music', 'titles'].map(key => h.start(key)));
  assert.equal(dup, a);
  await until(() => h.calls.length === 3, 'all three children must start');
  assert.ok(h.calls.every(run => run.senderName === 'Original director'));
  h.ports.senderName = () => 'Renamed director';
  const slots = () => [a, b, c].map(id => h.service.projection(id)?.slot);
  const initial = slots();
  assert.equal(new Set(initial).size, 3);
  assert.ok(initial.every(slot => slot !== undefined));
  await assert.rejects(h.start('titles', h.root.id, 'other'), /already used/);
  await assert.rejects(h.accept(a, 1, 1, 'outsider'), /direct parent/);
  await assert.rejects(h.accept(a), /Review/);
  h.end(a);
  h.end(b);
  h.end(c, 'x'.repeat(4500));
  await until(() => h.service.projection(h.root.id)?.review === 3, 'three receipts');
  assert.equal((await h.list()).find(job => job.agentId === c)?.resultTruncated, true);
  await assert.rejects(h.accept(a, 2), /Review/);
  await h.accept(a);
  await h.accept(a);
  assert.deepEqual(h.archived, [a]);
  await h.restart();
  assert.deepEqual(slots(), [undefined, initial[1], initial[2]]);
  await h.send(c, 'adjust the music');
  await until(() => h.pending.has(c), 'revision runs on same child');
  assert.equal(h.calls.at(-1)?.senderName, 'Renamed director');
  await assert.rejects(h.accept(c), /Work changed/);
  assert.deepEqual(slots(), [undefined, initial[1], initial[2]]);
  h.end(c, 'revised', 2);
  await until(() => h.service.projection(h.root.id)?.review === 2, 'revised result');
  h.agents.get(b)!.attention = true;
  await assert.rejects(h.accept(b), /Changed/);
  assert.ok(h.service.projection(h.root.id)?.needsAttention);
  h.agents.get(b)!.attention = false;
  await h.accept(b);
  await h.accept(c, 2, 2);
  assert.equal(h.service.projection(h.root.id), undefined);
  assert.equal(h.calls.length, 4);
});

test('nested workers yield capacity, receive one grouped continuation and return only to their parent', async t => {
  const h = await setup(t);
  const leads = await Promise.all(Array.from({ length: 5 }, (_, i) => h.start('lead-' + i)));
  await until(() => h.pending.size === 5, 'fill the five slots');
  const lead = leads[0]!;
  const tasks = await Promise.all([h.start('type', lead), h.start('motion', lead)]);
  assert.equal(h.service.projection(lead)?.queued, 2);
  h.end(lead);
  await until(() => h.pending.has(tasks[0]!), 'sleeping parent frees one slot');
  await assert.rejects(h.start('too-deep', tasks[0]), /depth/);
  assert.equal(h.pending.size, 5);
  h.end(tasks[0]!);
  // Another worker finishes in the same burst. Release it to make room for task two.
  h.end(leads[1]!);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'independent work returned');
  await h.accept(leads[1]!);
  await until(() => h.pending.has(tasks[1]!), 'next queued child runs');
  h.end(tasks[1]!);
  await until(() => h.pending.has(lead), 'review wakes the immediate parent');
  const wake = h.calls.find(run => run.reviews)!;
  assert.equal(wake.target.id, lead);
  assert.deepEqual(wake.reviews?.map(item => item.agentId), tasks);
  assert.equal(h.calls.filter(run => run.target.id === h.root.id).length, 0);
  await assert.rejects(h.accept(lead), /Review/);
  for (const id of tasks) await h.accept(id, 1, 1, lead);
  h.end(lead, 'both checked', 2);
  await until(() => h.pending.has(h.root.id), 'director receives the checked work');
  assert.deepEqual(h.calls.at(-1)?.reviews, [{ agentId: lead, revision: 1 }]);
  await h.accept(lead, 2);
  h.end(h.root.id);
  await h.service.stop(h.root.id);
  assert.deepEqual(h.canceled.sort(), leads.slice(2).sort());
  assert.equal(h.service.projection(h.root.id), undefined);
});


test('stop fences queued work and retires never-used simultaneous launches without canceling unrelated input', async t => {
  const h = await setup(t);
  const barrier = gate<void>();
  const started: string[] = [];
  const launch = h.ports.launch;
  h.ports.launch = async job => {
    started.push(job.id);
    await barrier.pending;
    return launch(job);
  };
  const jobs = await Promise.all(Array.from({ length: 8 }, (_, index) => h.start('clip' + index)));
  await until(() => started.length === 5, 'first batch admitted');
  const summary = h.service.projection(h.root.id)!;
  assert.equal(summary.queued, 3);
  assert.equal(summary.running, 5);
  await Promise.all([h.service.stop(h.root.id), h.service.stop(h.root.id)]);
  barrier.release();
  await until(() => h.abandoned.length === 5, 'empty launches retired');
  assert.deepEqual(h.abandoned.sort(), jobs.slice(0, 5).sort());
  assert.equal(h.calls.length, 0);
  assert.deepEqual((await h.list()).map(item => item.status), jobs.map(() => 'stopped'));
  await h.restart();
  assert.equal(h.service.projection(h.root.id), undefined);
  assert.equal(await h.start('clip0'), jobs[0]);
  const id = await h.start('newwork');
  await until(() => h.pending.has(id), 'new tree starts after stop');
  await h.service.stop(id);
  h.end(id, 'late');
  await until(() => !h.pending.has(id), 'old callback settled');
  assert.equal(h.canceled.length, 0);
  assert.equal((await h.list()).at(-1)?.status, 'stopped');
  assert.equal(h.service.projection(h.root.id), undefined);
});

test('stale edits and late receipts cannot replace a new request or a newer human session', async t => {
  const h = await setup(t);
  h.root.busy = true;
  const id = await h.start('cover');
  await until(() => h.pending.has(id), 'start');
  await h.send(id, 'obsolete correction');
  await assert.rejects(h.send(id, 'stale'), /Work changed/);
  h.pending.get(id)!({ outcome: 'failed', text: 'decoder failed' });
  await until(() => h.service.projection(h.root.id)?.blocked === 1, 'failed original attempt');
  await h.send(id, 'use new clip', 2);
  await until(() => h.pending.has(id), 'replacement dispatched');
  h.end(id, 'success', 3);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'no obsolete correction');
  assert.deepEqual(h.calls.map(run => run.text), ['cover', 'use new clip']);
  h.root.sessionKey = 'replacement';
  assert.deepEqual(await h.list(), []);
  await assert.rejects(h.accept(id, 3, 3), /direct parent/);
  assert.deepEqual(h.archived, []);
});

test('restart recovers from a correlated receipt without repeating work and retries only unfinished claim cleanup', async t => {
  const h = await setup(t);
  h.root.busy = true;
  const id = await h.start('compose');
  await until(() => h.pending.has(id), 'first operation');
  const request = h.calls[0]!.requestId;
  h.ports.senderName = () => 'Renamed during delivery';
  let reads = 0;
  h.ports.reconcile = async run => {
    assert.equal(run.requestId, request);
    assert.equal(run.senderName, 'Original director');
    return ++reads === 1 ? 'pending' : { text: 'recovered', through: 6, outcome: 'completed', turnHandle: 'receipt' };
  };
  const releases: string[] = [];
  h.ports.release = async job => {
    releases.push(job.id);
    if (releases.length === 1) throw new Error('board writer unavailable');
  };
  await h.restart();
  await until(() => reads === 1, 'reconcile submitted operation');
  h.end(id, 'do not publish this late callback', 6);
  h.service.settled(id);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'recover receipt');
  assert.equal((await h.list())[0]?.result, 'recovered');
  assert.equal(h.calls.length, 1);
  const accepted = await h.accept(id, 6);
  assert.ok('error' in accepted && accepted.error?.includes('Repeat accept'));
  assert.match(String(h.errors.shift()), /board writer unavailable/);
  await h.restart();
  await h.accept(id, 6);
  assert.deepEqual(h.archived, [id]);
  assert.deepEqual(releases, [id, id]);
  assert.equal((await h.list())[0]?.error, undefined);
});

test('an interrupted launch never replays and an unhandled result requests attention once', async t => {
  const h = await setup(t);
  const ready = gate<void>();
  h.ports.launch = async job => { await ready.pending; return agent(job.id); };
  const id = await h.start('start-then-crash');
  await until(() => h.service.projection(h.root.id)?.running === 1, 'launch journaled');
  await h.restart();
  ready.release();
  const list = await h.list();
  assert.equal(list[0]?.status, 'blocked');
  await until(() => h.pending.has(h.root.id), 'notify parent');
  assert.deepEqual(h.calls.map(call => call.target.id), [h.root.id]);
  h.end(h.root.id);
  await until(() => Boolean(h.service.projection(h.root.id)?.needsAttention), 'no endless reviews');
  await h.restart();
  assert.ok(h.service.projection(h.root.id)?.needsAttention);
  await h.service.command(h.root.id, { action: 'stop', agentId: id, revision: 1 });
  assert.equal(h.service.projection(h.root.id), undefined);
});

test('a waiting child does not silently strand a tree when its last worker is taken over', async t => {
  const h = await setup(t);
  h.root.busy = true;
  const lead = await h.start('lead');
  await until(() => h.pending.has(lead), 'lead started');
  const worker = await h.start('worker', lead);
  await until(() => h.pending.has(worker), 'worker started');
  h.end(lead);
  const journal = new DelegationStore(h.dir, () => {});
  await until(() => !h.pending.has(lead), 'lead yielded');
  await h.service.whenReady();
  await journal.load();
  assert.equal(journal.current.jobs[0]?.phase, 'waiting');
  await h.service.stop(worker);
  assert.equal((await h.list())[0]?.status, 'blocked');
  await h.send(lead, 'finish independently');
  await until(() => h.pending.has(lead), 'parent can redirect a blocked lead');
  await h.service.stop(h.root.id);
  assert.deepEqual(h.canceled, [lead]);
});
