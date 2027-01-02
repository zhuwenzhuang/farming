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
import { AcpSessionState } from '../acp-session-state.cts';
import { acpPeerPrompt } from '../acp-peer-prompt.cts';

function agent(id: string): DelegationAgent {
  return { id, sessionKey: 'session-' + id, recordId: 'record-' + id, busy: false,
    through: 0, turnHandle: '', attention: false, lastProgressAt: 0 };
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

test('only live replies and changed tool evidence advance the progress clock', () => {
  const state = new AcpSessionState({ sessionId: 'worker' });
  const apply = (receivedAt: number | null, sessionUpdate: string, fields = {}) =>
    state.apply({ sessionId: 'worker', update: { sessionUpdate, ...fields } }, { receivedAt });
  const content = { type: 'text', text: 'output' };
  apply(null, 'agent_message_chunk', { content });
  apply(1, 'agent_thought_chunk', { content });
  apply(2, 'usage_update');
  assert.equal(state.lastProgressAt, 0);
  apply(3, 'agent_message_chunk', { content });
  assert.equal(state.lastProgressAt, 3);
  const tool = { toolCallId: 'render', status: 'in_progress' };
  apply(4, 'tool_call', tool);
  apply(5, 'tool_call_update', tool);
  assert.equal(state.lastProgressAt, 4);
  apply(6, 'tool_call_update', { ...tool, rawOutput: { frame: 14 } });
  apply(7, 'tool_call_update', { ...tool, rawOutput: { frame: 14 } });
  assert.equal(state.lastProgressAt, 6);
  apply(8, 'tool_call_update', { ...tool, status: 'completed' });
  assert.equal(state.lastProgressAt, 8);
});

async function timedSetup(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const h = await setup(t);
  async function advance(ms: number) {
    t.mock.timers.tick(ms);
    // Drain the serialized journal, asynchronous launches and resulting dispatches.
    for (let i = 0; i < 5; i++) {
      await h.service.whenReady();
      t.mock.timers.tick(1);
    }
  }
  return { h, advance };
}

test('quiet siblings wake once per ten minutes, with fresh checks after a busy parent and normal review after a reminder', async t => {
  const { h, advance } = await timedSetup(t);
  const minute = 60_000;
  const ids = await Promise.all(['a', 'b', 'c', 'd'].map(key => h.start(key)));
  await advance(1);
  assert.equal(h.pending.size, 4);
  const [a, b, c, d] = ids;
  h.agents.get(d)!.lastProgressAt = undefined; // scheduled or awaiting input
  await advance(9 * minute);
  assert.equal(h.calls.length, 4);
  h.root.busy = true;
  await advance(minute + 1200);
  assert.equal(h.calls.length, 4);
  h.agents.get(c)!.lastProgressAt = Date.now();
  h.root.busy = false;
  await advance(3100);
  const wake = h.calls.at(-1)!;
  assert.equal(wake.target.id, h.root.id);
  assert.deepEqual(wake.reviews?.map(ref => ref.agentId), [a, b]);
  assert.match(wake.text, /10 min/);
  const prompt = acpPeerPrompt([{ type: 'text', text: wake.text }], {
    version: 1, direction: 'incoming', senderAddress: 'farming:children', senderTaskId: wake.requestId,
  });
  assert.match(prompt[0].text, /quietForMs/);
  assert.equal((await h.list()).find(job => job.agentId === a)?.status, 'running');
  h.end(h.root.id);
  await advance(9 * minute);
  assert.equal(h.calls.length, 5);
  h.agents.get(b)!.lastProgressAt = Date.now();
  h.agents.get(c)!.lastProgressAt = Date.now();
  await advance(minute + 1200);
  assert.equal(h.calls.length, 6);
  assert.deepEqual(h.calls.at(-1)?.reviews, [{ agentId: a, revision: 1 }]);
  assert.match(h.calls.at(-1)!.text, /20 min/);
  h.end(a);
  await advance(2000);
  assert.equal(h.calls.length, 6);
  h.end(h.root.id);
  await advance(2000);
  assert.match(h.calls.at(-1)!.requestId, /^review-/);
  assert.equal(h.calls.length, 7);
  assert.deepEqual(h.canceled, []);
  await h.service.stop(h.root.id);
});

test('quiet worker wakes only its waiting lead and reminder cooldown survives controller recovery', async t => {
  const { h, advance } = await timedSetup(t);
  const lead = await h.start('lead');
  await advance(1);
  const worker = await h.start('worker', lead);
  await advance(1);
  h.end(lead);
  await advance(100);
  await advance(601_500);
  assert.equal(h.calls.at(-1)?.target.id, lead);
  assert.deepEqual(h.calls.at(-1)?.reviews, [{ agentId: worker, revision: 1 }]);
  h.end(lead);
  await advance(100);
  h.ports.reconcile = async () => 'pending';
  await h.restart();
  await advance(30_000);
  assert.equal(h.calls.length, 3);
  h.agents.get(worker)!.sessionKey = 'replacement';
  await advance(601_500);
  assert.equal(h.calls.length, 3);
  await h.service.stop(h.root.id);
});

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
  assert.deepEqual(h.service.projection(id), {
    stoppedParentId: h.root.id,
    slot: 0,
    total: 0,
    done: 0,
    running: 0,
    queued: 0,
    review: 0,
    blocked: 0,
    needsAttention: false,
  }, 'a stopped unarchived delegated child must retain historical parent ownership via stoppedParentId without active parentId');
  assert.equal(h.service.projection(jobs[0]!), undefined, 'an unstarted abandoned child must not retain a stopped projection');
  await h.restart();
  assert.equal(h.service.projection(id)?.parentId, undefined);
  assert.equal(h.service.projection(id)?.stoppedParentId, h.root.id);
  // Starting a replacement batch keeps stopped children nested without polluting the new batch counts.
  const replacement = await h.start('replacement-work');
  await until(() => h.pending.has(replacement), 'replacement batch starts');
  assert.equal(h.service.projection(h.root.id)?.total, 1);
  assert.equal(h.service.projection(h.root.id)?.running, 1);
  assert.equal(h.service.projection(id)?.stoppedParentId, h.root.id);
  // Once the stopped child is archived, its stopped projection clears.
  h.archived.push(id);
  await h.service.stop(replacement);
  h.end(replacement, 'done');
  await until(() => !h.pending.has(replacement), 'replacement settled');
  await h.restart();
  assert.equal(h.service.projection(id), undefined);
  assert.equal(h.service.projection(replacement)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(replacement)?.takenOver, undefined);

  // Post-stop human takeover marks the stopped child takenOver synchronously and durably.
  await h.service.markTakenOver(replacement);
  assert.equal(h.service.isTakenOver(replacement), true);
  assert.equal(h.service.projection(replacement)?.takenOver, true);
  await h.restart();
  assert.equal(h.service.isTakenOver(replacement), true);
  assert.equal(h.service.projection(replacement)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(replacement)?.takenOver, true);

  // In-flight human takeover (stop with takenOver: true) also persists takenOver, and liveChild avoids archived() polling.
  let archivedChecks = 0;
  const origArchived = h.ports.archived;
  h.ports.archived = job => { archivedChecks++; return origArchived(job); };
  h.ports.liveChild = job => Boolean(job.child && !h.archived.includes(job.id));
  const takenInFlight = await h.start('human-takeover-in-flight');
  await until(() => h.pending.has(takenInFlight), 'in-flight child starts');
  await h.service.stop(takenInFlight, true, undefined, { takenOver: true });
  assert.equal(h.service.isTakenOver(takenInFlight), true);
  assert.equal(h.service.projection(takenInFlight)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(takenInFlight)?.takenOver, true);
  assert.equal(archivedChecks, 0, 'publish/spawn must use O(1) in-memory liveChild instead of synchronous archived() checks');
  h.service.forgetChild(takenInFlight);
  assert.equal(h.service.projection(takenInFlight), undefined);
  h.ports.archived = origArchived;
  delete h.ports.liveChild;

  // Human takeover racing with an in-flight parent accept that fails must transition the job
  // to stopped (never back to review), terminate active management, and reject subsequent parent sends.
  const racedId = await h.start('raced-accept-task');
  await until(() => h.pending.has(racedId), 'raced child starts');
  h.end(racedId, 'ready for review', 9);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'raced child reaches review');
  const acceptEntered = gate<void>();
  const acceptRelease = gate<void>();
  const origAccept = h.ports.accept;
  h.ports.accept = async () => {
    acceptEntered.release();
    await acceptRelease.pending;
    throw new Error('Child has changed or needs human attention. Inspect its latest output.');
  };
  const acceptPromise = h.accept(racedId, 9);
  await acceptEntered.pending;
  const takeoverPromise = h.service.stop(racedId, true, undefined, { takenOver: true });
  await new Promise(resolve => setImmediate(resolve));
  acceptRelease.release();
  await assert.rejects(acceptPromise, /needs human attention/);
  await takeoverPromise;
  h.ports.accept = origAccept;
  assert.equal(h.service.isManaged(racedId), false, 'takeover during failed accept must terminate active management');
  assert.equal(h.service.isTakenOver(racedId), true);
  assert.equal(h.service.projection(racedId)?.parentId, undefined);
  assert.equal(h.service.projection(racedId)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(racedId)?.takenOver, true);
  await assert.rejects(h.send(racedId, 'parent follow-up after takeover', 1), /unavailable session/i);

  // If accept's rollback persistence fails after takeover, stop() must fail closed rather than
  // returning success while the job is still in accepting / managed state.
  const unsettledId = await h.start('unsettled-rollback-task');
  await until(() => h.pending.has(unsettledId), 'unsettled child starts');
  h.end(unsettledId, 'ready for review', 10);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'unsettled child reaches review');
  const unsettledEntered = gate<void>();
  const unsettledRelease = gate<void>();
  h.ports.accept = async () => {
    unsettledEntered.release();
    await unsettledRelease.pending;
    throw new Error('archive failed');
  };
  const unsettledAccept = h.accept(unsettledId, 10);
  await unsettledEntered.pending;
  const store = (h.service as unknown as { store: DelegationStore }).store;
  const origWrite = store.write.bind(store);
  let failNextStopRollback = false;
  store.write = async edit => {
    if (failNextStopRollback) {
      failNextStopRollback = false;
      throw new Error('Delegation state was not saved');
    }
    return origWrite(edit);
  };
  const unsettledTakeover = h.service.stop(unsettledId, true, undefined, { takenOver: true });
  await until(
    () => store.current.jobs.find(item => item.id === unsettledId)?.takenOver === true,
    'takeover flag persisted during accepting',
  );
  failNextStopRollback = true;
  unsettledRelease.release();
  await assert.rejects(unsettledAccept, /Delegation state was not saved/);
  await assert.rejects(unsettledTakeover, /did not settle after takeover/);
  assert.equal(h.service.isManaged(unsettledId), true);
  store.write = origWrite;
  h.ports.accept = origAccept;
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

  // Crash recovery when the last grandchild of a waiting lead was in accepting + takenOver
  // must stop the unarchived grandchild AND unblock the waiting lead instead of stranding it.
  const lead2 = await h.start('lead-2');
  await until(() => h.pending.has(lead2), 'second lead started');
  const worker2 = await h.start('worker-2', lead2);
  await until(() => h.pending.has(worker2), 'second worker started');
  h.end(lead2);
  await until(() => !h.pending.has(lead2), 'second lead yielded');
  h.end(worker2, 'done', 5);
  await until(() => h.service.projection(lead2)?.review === 1, 'second worker reached review');
  const acceptHold = gate<void>();
  const acceptStarted = gate<void>();
  h.ports.accept = async () => {
    acceptStarted.release();
    await acceptHold.pending;
  };
  const crashAccept = h.service.command(lead2, { action: 'accept', agentId: worker2, revision: 1, through: 5 });
  await acceptStarted.pending;
  // Persist takenOver while accepting, then simulate an abrupt crash/restart before accept finishes.
  const store2 = (h.service as unknown as { store: DelegationStore }).store;
  await store2.write(state => {
    const job = state.jobs.find(item => item.id === worker2);
    if (job) job.takenOver = true;
  });
  await h.restart();
  acceptHold.release();
  await crashAccept.catch(() => {});
  assert.equal(h.service.projection(worker2)?.stoppedParentId, lead2);
  assert.equal(h.service.projection(worker2)?.takenOver, true);
  assert.equal((await h.list()).find(item => item.agentId === lead2)?.status, 'blocked');
});

test('children exposes live runtime state, executing vs queued revisions, real capabilities, queued send receipt and concise next hints', async t => {
  const h = await setup(t);
  h.root.busy = true;
  const emptyList = await h.service.command(h.root.id, { action: 'list' }) as {
    children: unknown[]; waiting: boolean; remainingDepth: number; maxParallel: number; availableSlots: number; next?: string;
  };
  assert.deepEqual(emptyList.children, []);
  assert.equal(emptyList.waiting, false);
  assert.equal(emptyList.remainingDepth, 2);
  assert.equal(emptyList.maxParallel, 5);
  assert.equal(emptyList.availableSlots, 5);
  assert.equal(emptyList.next, undefined, 'no misleading next hint when idle with no children');

  const spawned = await h.service.command(h.root.id, {
    action: 'spawn', command: 'codex', task: 'first pass', title: 'worker-a', requestId: 'worker-a',
  });
  assert.ok('agentId' in spawned && 'availableSlots' in spawned && 'remainingDepth' in spawned && 'next' in spawned);
  assert.equal(spawned.status, 'queued');
  assert.equal(spawned.revision, 1);
  assert.equal(spawned.queuedRevision, 1);
  assert.equal(spawned.executingRevision, undefined);
  assert.equal(spawned.runtime, undefined, 'unlaunched child must not fabricate runtime state');
  assert.equal(spawned.capabilities, undefined, 'unlaunched child must not fabricate capabilities');
  assert.equal(spawned.availableSlots, 5);
  assert.equal(spawned.remainingDepth, 2);
  assert.match(String(spawned.next), /without polling/);

  const childId = spawned.agentId;
  await until(() => h.pending.has(childId), 'child started');

  // Populate real live runtime signals and capabilities on the running child.
  const liveChild = h.agents.get(childId)!;
  const wakeAt = Date.now() + 90_000;
  liveChild.runtimeState = 'working';
  liveChild.backgroundCommands = 2;
  liveChild.pendingPermissions = 1;
  liveChild.pendingElicitations = 0;
  liveChild.scheduledTasks = 1;
  liveChild.nextWakeAt = wakeAt;
  liveChild.supportsSteer = true;
  liveChild.canSteer = true;

  const runningList = await h.service.command(h.root.id, { action: 'list' }) as {
    children: Array<{
      agentId: string; status: string; revision: number; executingRevision?: number; queuedRevision?: number;
      runtime?: { state?: string; backgroundCommands: number; pendingPermissions: number; pendingElicitations: number; scheduledTasks: number; nextWakeAt?: number };
      capabilities?: { supportsSteer: boolean; canSteer: boolean };
    }>;
    availableSlots: number; remainingDepth: number; maxParallel: number; next?: string;
  };
  assert.equal(runningList.availableSlots, 4);
  assert.equal(runningList.remainingDepth, 2);
  assert.equal(runningList.maxParallel, 5);
  assert.match(String(runningList.next), /human approval or reply.*without polling/i);
  const runningChild = runningList.children[0]!;
  assert.equal(runningChild.revision, 1);
  assert.equal(runningChild.executingRevision, 1);
  assert.equal(runningChild.queuedRevision, undefined);
  assert.deepEqual(runningChild.runtime, {
    state: 'working',
    backgroundCommands: 2,
    pendingPermissions: 1,
    pendingElicitations: 0,
    scheduledTasks: 1,
    nextWakeAt: wakeAt,
  });
  assert.deepEqual(runningChild.capabilities, { supportsSteer: true, canSteer: true });

  // Clear pending approval -> next hint reverts to normal non-polling wait.
  liveChild.pendingPermissions = 0;
  liveChild.pendingElicitations = 1;
  const elicitationList = await h.service.command(h.root.id, { action: 'list' }) as { next?: string };
  assert.match(String(elicitationList.next), /human approval or reply/i);
  liveChild.pendingElicitations = 0;
  const normalWaitList = await h.service.command(h.root.id, { action: 'list' }) as { next?: string };
  assert.match(String(normalWaitList.next), /without polling/i);
  assert.doesNotMatch(String(normalWaitList.next), /human approval/i);

  // Sending rework while running queues revision 2 behind executing revision 1 without claiming delivery.
  const queuedSend = await h.send(childId, 'second pass', 1) as {
    status: string; revision: number; executingRevision?: number; queuedRevision?: number;
    delivery?: string; capabilities?: { supportsSteer: boolean; canSteer: boolean }; next?: string;
  };
  assert.equal(queuedSend.status, 'running');
  assert.equal(queuedSend.revision, 2);
  assert.equal(queuedSend.executingRevision, 1);
  assert.equal(queuedSend.queuedRevision, 2);
  assert.equal(queuedSend.delivery, 'queued');
  assert.deepEqual(queuedSend.capabilities, { supportsSteer: true, canSteer: true });
  assert.match(String(queuedSend.next), /Queued revision 2 behind running revision 1; not yet dispatched/);

  // Sending again while revision 1 is still running updates queuedRevision to 3 while executingRevision stays 1.
  const queuedSend2 = await h.send(childId, 'third pass', 2) as {
    revision: number; executingRevision?: number; queuedRevision?: number; delivery?: string;
  };
  assert.equal(queuedSend2.revision, 3);
  assert.equal(queuedSend2.executingRevision, 1);
  assert.equal(queuedSend2.queuedRevision, 3);
  assert.equal(queuedSend2.delivery, 'queued');

  const duringQueuedList = await h.list() as Array<{ revision: number; executingRevision?: number; queuedRevision?: number }>;
  assert.equal(duringQueuedList[0]?.revision, 3);
  assert.equal(duringQueuedList[0]?.executingRevision, 1);
  assert.equal(duringQueuedList[0]?.queuedRevision, 3);

  // Finish revision 1 -> revision 3 dispatches automatically.
  h.end(childId, 'v1 ignored', 1);
  await until(() => h.calls.length === 2, 'revision 3 dispatched');
  assert.equal(h.calls[1]?.text, 'third pass');
  assert.equal(h.calls[1]?.revision, 3);
  const rev3List = await h.list() as Array<{ revision: number; executingRevision?: number; queuedRevision?: number }>;
  assert.equal(rev3List[0]?.revision, 3);
  assert.equal(rev3List[0]?.executingRevision, 3);
  assert.equal(rev3List[0]?.queuedRevision, undefined);

  // Finish revision 3 -> review state shows review next hint, no executing/queued revision, and review still holds a spawn slot.
  liveChild.canSteer = false;
  h.end(childId, 'v3 final', 2);
  await until(() => h.service.projection(h.root.id)?.review === 1, 'review ready');
  const reviewList = await h.service.command(h.root.id, { action: 'list' }) as {
    children: Array<{ status: string; executingRevision?: number; queuedRevision?: number; capabilities?: { supportsSteer: boolean; canSteer: boolean } }>;
    availableSlots: number; next?: string;
  };
  assert.equal(reviewList.availableSlots, 4, 'unaccepted review child still reserves a spawn slot');
  assert.equal(reviewList.children[0]?.status, 'review');
  assert.equal(reviewList.children[0]?.executingRevision, undefined);
  assert.equal(reviewList.children[0]?.queuedRevision, undefined);
  assert.deepEqual(reviewList.children[0]?.capabilities, { supportsSteer: true, canSteer: false });
  assert.match(String(reviewList.next), /accept, send, or stop/);

  // Accept frees slot and omits next when no open children remain.
  const accepted = await h.accept(childId, 2, 3) as { status: string; next?: string };
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.next, undefined);
  const postAcceptList = await h.service.command(h.root.id, { action: 'list' }) as {
    availableSlots: number; next?: string;
  };
  assert.equal(postAcceptList.availableSlots, 5);
  assert.equal(postAcceptList.next, undefined);
});

test('parent report enforces direct-parent identity, queues when busy, coexists with final delivery, and never auto-accepts', async t => {
  const h = await setup(t);
  const report = (childId: string, text: string) =>
    h.service.command(childId, { action: 'report', text });

  // Root and unrelated outsiders cannot report to a parent.
  await assert.rejects(report(h.root.id, 'no parent'), /active delegated child/);
  await assert.rejects(report('outsider', 'no parent'), /active delegated child/);

  const childId = await h.start('worker-report');
  await until(() => h.pending.has(childId), 'child running');

  // Idle parent receives a one-way progress report immediately; child continues running and cannot be accepted.
  const firstReceipt = await report(childId, 'Indexed 40% of files') as {
    parentAgentId: string; revision: number; status: string; queuedReports: number; parentBusy: boolean; next: string;
  };
  assert.equal(firstReceipt.parentAgentId, h.root.id);
  assert.equal(firstReceipt.revision, 1);
  assert.equal(firstReceipt.status, 'queued');
  assert.equal(firstReceipt.queuedReports, 1);
  assert.equal(firstReceipt.parentBusy, false);
  assert.match(firstReceipt.next, /without waiting/);

  await until(() => h.pending.has(h.root.id), 'idle parent woken by child progress report');
  const firstDelivery = h.calls.at(-1)!;
  assert.equal(firstDelivery.target.id, h.root.id);
  assert.equal(firstDelivery.sender?.id, childId);
  assert.equal(firstDelivery.report, true);
  assert.match(firstDelivery.requestId, /^child-report:/);
  assert.equal(firstDelivery.text, 'Indexed 40% of files');
  assert.equal(firstDelivery.reviews, undefined);

  // Verify the prompt envelope is explicitly a one-way child progress update, NOT ordinary peer request or human user.
  const prompt = acpPeerPrompt([{ type: 'text', text: firstDelivery.text }], {
    version: 1, direction: 'incoming', senderAddress: 'agent:' + childId,
    senderAgentId: childId, senderSessionKey: h.agents.get(childId)!.sessionKey,
    senderSessionTitle: firstDelivery.senderName, senderTaskId: firstDelivery.requestId,
  });
  assert.match(String(prompt[0]?.text), /one-way progress report from your running direct child/i);
  assert.match(String(prompt[0]?.text), /not final delivery/i);
  assert.match(String(prompt[0]?.text), /not a new instruction from the human user/i);
  assert.match(String(prompt[0]?.text), /not waiting for a reply/i);
  assert.doesNotMatch(String(prompt[0]?.text), /Your final response will be returned/i);

  // Child stays running; report does not complete or allow acceptance.
  assert.equal((await h.list())[0]?.status, 'running');
  await assert.rejects(h.accept(childId, 1, 1), /Review/);

  // While parent is busy handling the first report, additional reports queue without blocking the child and enforce max 8 bound.
  const queued1 = await report(childId, 'Indexed 70% of files') as { parentBusy: boolean; queuedReports: number };
  assert.equal(queued1.parentBusy, true);
  assert.equal(queued1.queuedReports, 1);
  for (let i = 2; i <= 8; i++) {
    const r = await report(childId, `Milestone ${i}`) as { queuedReports: number };
    assert.equal(r.queuedReports, i);
  }
  await assert.rejects(report(childId, 'Overflow report 9'), /8 queued progress reports/);

  // Parent finishes its turn -> all 8 queued reports coalesce into one delivery.
  h.end(h.root.id, 'noted');
  await until(() => h.calls.filter(run => run.report).length === 2, 'coalesced queued reports delivered');
  const secondDelivery = h.calls.at(-1)!;
  assert.equal(secondDelivery.report, true);
  assert.match(secondDelivery.text, /Indexed 70% of files[\s\S]*Milestone 8/);
  h.end(h.root.id, 'noted again');

  // Child finishes its task normally -> final review wakes parent and accepts cleanly.
  h.end(childId, 'All files indexed', 5);
  await until(() => h.calls.some(run => run.reviews?.some(ref => ref.agentId === childId)), 'final review wake delivered');
  const reviewWake = h.calls.at(-1)!;
  assert.match(reviewWake.requestId, /^review-/);
  assert.equal(reviewWake.report, undefined);
  await assert.rejects(report(childId, 'late report after review'), /active delegated child/);
  h.end(h.root.id, 'reviewing');
  await h.accept(childId, 5, 1);
  assert.deepEqual(h.archived, [childId]);
});

test('busy parent preserves same-revision queued reports on review and blocked without duplicate wakeups, and clears them on accept, stop, or new revision', async t => {
  const h = await setup(t);
  const report = (childId: string, text: string) =>
    h.service.command(childId, { action: 'report', text });
  h.root.busy = true;

  const [revChild, errChild, reworkChild] = await Promise.all([
    h.start('finish-fast'),
    h.start('fail-fast'),
    h.start('rework-fast'),
  ]);
  await until(() => h.pending.size === 3, 'all three children started');

  // Parent is busy: all three children send progress reports right before settling.
  await report(revChild, 'Passed unit tests; packaging output');
  await report(errChild, 'Hit missing dependency while building');
  await report(reworkChild, 'Halfway through draft');

  // While parent is STILL busy, children transition to review / blocked.
  h.end(revChild, 'Final package ready', 7);
  h.pending.get(errChild)!({ outcome: 'failed', text: 'Build exited 1' });
  h.end(reworkChild, 'Draft ready', 3);
  await until(() => {
    const p = h.service.projection(h.root.id);
    return p?.review === 2 && p?.blocked === 1;
  }, 'children settled to review and blocked while parent busy');

  // Parent becomes free -> receives ONLY ONE grouped review wake (no duplicate standalone report wakeups!).
  h.root.busy = false;
  await until(() => h.pending.has(h.root.id), 'single review wake delivered');
  const parentWakes = h.calls.filter(run => run.target.id === h.root.id);
  assert.equal(parentWakes.length, 1, 'must not emit duplicate report wakeups after review/blocked');
  assert.match(parentWakes[0]!.requestId, /^review-/);
  assert.equal(parentWakes[0]!.report, undefined);

  // children --json exposes the undelivered same-revision reports alongside review and blocked results.
  const listed = await h.list() as Array<{
    agentId: string; status: string; result?: string; error?: string;
    reports?: Array<{ revision: number; createdAt: number; text: string }>;
  }>;
  assert.deepEqual(listed.find(c => c.agentId === revChild)?.reports?.map(r => r.text), ['Passed unit tests; packaging output']);
  assert.deepEqual(listed.find(c => c.agentId === errChild)?.reports?.map(r => r.text), ['Hit missing dependency while building']);
  assert.deepEqual(listed.find(c => c.agentId === reworkChild)?.reports?.map(r => r.text), ['Halfway through draft']);
  h.end(h.root.id, 'inspected');

  // 1. accept clears reports on revChild.
  await h.accept(revChild, 7, 1);
  // 2. stop clears reports on errChild.
  await h.service.command(h.root.id, { action: 'stop', agentId: errChild, revision: 1 });
  // 3. send (new revision) clears old revision reports on reworkChild.
  await h.send(reworkChild, 'Revise draft', 1);
  const afterActions = await h.list() as Array<{ agentId: string; reports?: unknown[] }>;
  assert.equal(afterActions.find(c => c.agentId === revChild)?.reports, undefined);
  assert.equal(afterActions.find(c => c.agentId === errChild)?.reports, undefined);
  assert.equal(afterActions.find(c => c.agentId === reworkChild)?.reports, undefined);

  await h.service.stop(h.root.id);
});

test('nested worker reports only to direct lead, respects takeover/stale guards, failure boundaries and journal validation', async t => {
  const h = await setup(t);
  const report = (childId: string, text: string) =>
    h.service.command(childId, { action: 'report', text });

  // Depth-2 worker reports ONLY to its direct depth-1 lead (never to root); lead returns to waiting afterwards.
  const lead = await h.start('lead');
  await until(() => h.pending.has(lead), 'lead started');
  const worker = await h.start('worker', lead);
  await until(() => h.pending.has(worker), 'worker started');
  h.end(lead, 'delegated to worker', 1);
  await until(() => !h.pending.has(lead), 'lead yielded to waiting');

  await report(worker, 'Worker step 1 complete');
  await until(() => h.pending.has(lead), 'direct lead woken by worker report');
  const leadWake = h.calls.at(-1)!;
  assert.equal(leadWake.target.id, lead);
  assert.equal(leadWake.sender?.id, worker);
  assert.equal(leadWake.report, true);
  assert.equal(h.calls.filter(run => run.target.id === h.root.id).length, 0, 'worker report must never skip to root');
  h.end(lead, 'continue worker', 2);
  await until(() => !h.pending.has(lead), 'lead returned to waiting');
  assert.equal((await h.list()).find(c => c.agentId === lead)?.status, 'waiting');

  // Taken-over child cannot send reports, and pending queued reports are dropped on takeover.
  h.root.busy = true;
  const takenChild = await h.start('taken-child');
  await until(() => h.pending.has(takenChild), 'taken child started');
  await report(takenChild, 'Should be dropped after takeover');
  await h.service.stop(takenChild, true, undefined, { takenOver: true });
  await assert.rejects(report(takenChild, 'after takeover'), /active delegated child/);
  h.root.busy = false;
  await pause(80);
  assert.equal(h.calls.some(run => run.sender?.id === takenChild && run.report), false, 'taken-over report must never dispatch');

  // Failed delivery of a report to root does NOT end/fail the child or auto-retry.
  const resilient = await h.start('resilient-child');
  await until(() => h.pending.has(resilient), 'resilient child started');
  await report(resilient, 'Non-fatal progress update');
  await until(() => h.pending.has(h.root.id), 'report dispatched to root');
  const reportRunsBeforeFail = h.calls.filter(run => run.sender?.id === resilient && run.report).length;
  assert.equal(reportRunsBeforeFail, 1);
  h.pending.get(h.root.id)!({ outcome: 'failed', text: 'parent turn failed' });
  await pause(80);
  assert.equal((await h.list()).find(c => c.agentId === resilient)?.status, 'running', 'child continues running after report delivery failure');
  assert.equal(h.calls.filter(run => run.sender?.id === resilient && run.report).length, 1, 'failed report must not auto-retry');

  // Replaced parent session blocks new reports immediately.
  const savedParentSession = h.root.sessionKey;
  h.root.sessionKey = 'replaced-parent-session';
  await assert.rejects(report(resilient, 'to replaced parent'), /parent session is unavailable/i);
  h.root.sessionKey = savedParentSession;

  await h.service.stop(h.root.id);

  // DelegationStore.load() rejects forged report runs with mismatched parent or reviews.
  const badDir = await mkdtemp(path.join(os.tmpdir(), 'farm-delegate-bad-'));
  try {
    const store = new DelegationStore(badDir, () => {});
    const now = Date.now();
    const rootSession = { id: 'director', recordId: 'record-director', sessionKey: 'session-director' };
    const childSession = { id: 'child-1', recordId: 'record-child-1', sessionKey: 'session-child-1' };
    const otherSession = { id: 'outsider', recordId: 'record-outsider', sessionKey: 'session-outsider' };
    await store.write(state => {
      state.jobs.push({
        id: 'child-1', requestId: 'r1', command: 'codex', task: 'work', intent: 'a'.repeat(64),
        parent: rootSession, child: childSession, root: 'director', batch: 'b1', depth: 1,
        revision: 1, phase: 'running', updatedAt: now,
      });
      state.runs.push({
        target: otherSession, sender: childSession, senderName: 'Child', requestId: 'child-report:forged',
        report: true, createdAt: now, text: 'forged parent',
      });
    });
    const reloaded = new DelegationStore(badDir, () => {});
    await assert.rejects(reloaded.load(), /Invalid delegation journal identities/);
  } finally {
    await rm(badDir, { recursive: true, force: true });
  }
});

test('delegation icons validate, persist across restart and stop, keep legacy journals compatible, and never pollute titles or tasks', async t => {
  const h = await setup(t);
  const spawnWithIcon = async (requestId: string, icon?: string, title = requestId, task = `Task ${requestId}`) => {
    const result = await h.service.command(h.root.id, {
      action: 'spawn', command: 'codex', requestId, title, task,
      ...(icon !== undefined ? { icon } : {}),
    });
    assert('agentId' in result);
    return result;
  };

  const providerChild = await spawnWithIcon('icon-provider', 'provider', 'Provider Work');
  const emojiChild = await spawnWithIcon('icon-emoji', '👩🏽‍💻', 'Emoji Work');
  const barePictographChild = await spawnWithIcon('icon-tool', '🛠', 'Tool Work');
  const autoChild = await spawnWithIcon('icon-auto', 'auto', 'Auto Work');
  const defaultChild = await spawnWithIcon('icon-default', undefined, 'Default Work');

  assert.equal(providerChild.icon, 'provider');
  assert.equal(emojiChild.icon, '👩🏽‍💻');
  assert.equal(barePictographChild.icon, '🛠️');
  assert.equal(autoChild.icon, undefined);
  assert.equal(defaultChild.icon, undefined);

  // Explicit auto matches omitted idempotency; conflicting icon with same requestId is rejected.
  const autoRetry = await spawnWithIcon('icon-auto', undefined, 'Auto Work');
  assert.equal(autoRetry.agentId, autoChild.agentId);
  const emojiRetry = await spawnWithIcon('icon-emoji', '👩🏽‍💻', 'Emoji Work');
  assert.equal(emojiRetry.agentId, emojiChild.agentId);
  await assert.rejects(spawnWithIcon('icon-emoji', '🔥', 'Emoji Work'), /already used/);
  for (const invalid of ['text', '<b>', '🔍🔥', '1', '🔍\uFE0E', '🔍\u200B']) {
    await assert.rejects(spawnWithIcon(`bad-${invalid}`, invalid), /Invalid --icon/);
  }

  await until(() => h.calls.length === 5, 'all five icon test children must start');
  assert.equal(h.service.projection(providerChild.agentId)?.icon, 'provider');
  assert.equal(h.service.projection(emojiChild.agentId)?.icon, '👩🏽‍💻');
  assert.equal(h.service.projection(barePictographChild.agentId)?.icon, '🛠️');
  assert.equal(h.service.projection(autoChild.agentId)?.icon, undefined);
  assert.equal(h.service.projection(defaultChild.agentId)?.icon, undefined);

  // Neither titles nor dispatched task prompts contain the icon value.
  for (const run of h.calls) {
    assert.ok(!run.text.includes('👩🏽‍💻') && !run.text.includes('🛠️') && !run.text.includes('--icon'));
  }
  const listed = await h.list();
  assert.equal(listed.find(c => c.agentId === emojiChild.agentId)?.title, 'Emoji Work');
  assert.equal(listed.find(c => c.agentId === providerChild.agentId)?.title, 'Provider Work');

  // Stop the emoji child (still live/unarchived) and restart coordinator: both active and stopped icons persist.
  await h.service.stop(emojiChild.agentId, false, 1);
  assert.equal(h.service.projection(emojiChild.agentId)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(emojiChild.agentId)?.icon, '👩🏽‍💻');

  await h.restart();
  assert.equal(h.service.projection(providerChild.agentId)?.icon, 'provider');
  assert.equal(h.service.projection(emojiChild.agentId)?.icon, '👩🏽‍💻');
  assert.equal(h.service.projection(emojiChild.agentId)?.stoppedParentId, h.root.id);
  assert.equal(h.service.projection(barePictographChild.agentId)?.icon, '🛠️');
  assert.equal(h.service.projection(autoChild.agentId)?.icon, undefined);
  assert.equal(h.service.projection(defaultChild.agentId)?.icon, undefined);

  await h.service.stop(h.root.id);

  // Legacy journal without icon field loads cleanly.
  const legacyDir = await mkdtemp(path.join(os.tmpdir(), 'farm-delegate-legacy-'));
  try {
    const store = new DelegationStore(legacyDir, () => {});
    const now = Date.now();
    await store.write(state => {
      state.jobs.push({
        id: 'legacy-child', requestId: 'legacy-1', command: 'codex', task: 'legacy work', title: 'Legacy',
        intent: 'b'.repeat(64),
        parent: { id: 'director', recordId: 'record-director', sessionKey: 'session-director' },
        child: { id: 'legacy-child', recordId: 'record-legacy', sessionKey: 'session-legacy' },
        root: 'director', batch: 'batch-1', slot: 0, depth: 1, revision: 1, phase: 'running', updatedAt: now,
      });
    });
    const reloaded = new DelegationStore(legacyDir, () => {});
    await reloaded.load();
    assert.equal(reloaded.current.jobs[0]?.icon, undefined);
  } finally {
    await rm(legacyDir, { recursive: true, force: true });
  }
});
