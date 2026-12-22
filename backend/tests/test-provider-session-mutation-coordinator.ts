import assert from 'assert';
import { ProviderSessionMutationCoordinator } from '../provider-session-mutation-coordinator.cjs';

async function testFailedArchiveAndHomeIsolation() {
  const coordinator = new ProviderSessionMutationCoordinator();
  const identity = { provider: 'codex', sessionId: 'session-a' };
  const failure = new Error('archive failed');
  const events: string[] = [];
  let rejectArchive!: (error: Error) => void;
  const archiveGate = new Promise<void>((_, reject) => {
    rejectArchive = reject;
  });
  const archive = coordinator.run({
    ...identity,
    type: 'archive',
    operation: () => {
      events.push('archive');
      return archiveGate;
    },
  });
  const joined = coordinator.run({
    ...identity,
    homeId: '   ',
    type: 'archive',
    joinSameType: true,
    operation: () => assert.fail('duplicate archive'),
  });
  assert.strictEqual(joined, archive);

  let releaseResume!: () => void;
  const resumeGate = new Promise<void>(resolve => {
    releaseResume = resolve;
  });
  const resumeRequest = { ...identity, homeId: 'default', type: 'resume' };
  const resume = coordinator.run({
    ...resumeRequest,
    operation: async () => {
      events.push('resume');
      await resumeGate;
      return 'resumed';
    },
  });
  const otherHome = coordinator.run({
    ...identity,
    homeId: 'work',
    type: 'archive',
    joinSameType: true,
    operation: () => events.push('work'),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(events, ['archive', 'work']);
  await otherHome;

  rejectArchive(failure);
  await assert.rejects(joined, error => error === failure);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(events, ['archive', 'work', 'resume']);

  // Cleanup of the failed archive must leave the active resume visible and joinable.
  const pending = coordinator.pendingOperations();
  assert.strictEqual(pending.length, 1);
  assert.strictEqual(pending[0], resume);
  const joinedResume = coordinator.run({
    ...resumeRequest,
    joinSameType: true,
    operation: () => assert.fail('duplicate resume'),
  });
  assert.strictEqual(joinedResume, resume);
  releaseResume();
  assert.strictEqual(await resume, 'resumed');
  assert.deepStrictEqual(coordinator.pendingOperations(), []);
}

async function testArchiveCannotJoinAcrossResume() {
  const coordinator = new ProviderSessionMutationCoordinator();
  const identity = { provider: 'codex', sessionId: 'session-a' };
  const archive = { ...identity, type: 'archive', joinSameType: true };
  const events: string[] = [];
  const first = coordinator.run({ ...archive, operation: () => events.push('archive') });
  const resume = coordinator.run({
    ...identity,
    type: 'resume',
    operation: async () => {
      await new Promise(resolve => setImmediate(resolve));
      return events.push('resume');
    },
  });
  const last = coordinator.run({ ...archive, operation: () => events.push('archive-again') });
  const joined = coordinator.run({ ...archive, operation: () => assert.fail('duplicate archive') });
  assert.notStrictEqual(last, first);
  assert.strictEqual(joined, last);
  assert.deepStrictEqual(await Promise.all([first, resume, last, joined]), [1, 2, 3, 3]);
  assert.deepStrictEqual(events, ['archive', 'resume', 'archive-again']);
  assert.deepStrictEqual(coordinator.pendingOperations(), []);
}

async function main() {
  const coordinator = new ProviderSessionMutationCoordinator();
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const order: string[] = [];
  const archive = coordinator.run({
    provider: 'codex',
    homeId: 'default',
    sessionId: 'session-a',
    type: 'archive',
    operation: async () => {
      order.push('archive:start');
      await gate;
      order.push('archive:end');
      return 'archived';
    },
  });
  const joinedArchive = coordinator.run({
    provider: 'codex',
    homeId: 'default',
    sessionId: 'session-a',
    type: 'archive',
    joinSameType: true,
    operation: async () => 'duplicate',
  });
  assert.strictEqual(archive, joinedArchive);
  const unarchive = coordinator.run({
    provider: 'codex',
    homeId: 'default',
    sessionId: 'session-a',
    type: 'unarchive',
    operation: async () => {
      order.push('unarchive');
      return 'unarchived';
    },
  });
  const otherProvider = coordinator.run({
    provider: 'claude',
    homeId: 'default',
    sessionId: 'session-a',
    type: 'archive',
    operation: async () => {
      order.push('claude');
      return 'isolated';
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(order, ['archive:start', 'claude']);
  release();
  assert.strictEqual(await archive, 'archived');
  assert.strictEqual(await unarchive, 'unarchived');
  assert.strictEqual(await otherProvider, 'isolated');
  assert.deepStrictEqual(order, ['archive:start', 'claude', 'archive:end', 'unarchive']);
  assert.deepStrictEqual(coordinator.pendingOperations(), []);

  await testFailedArchiveAndHomeIsolation();
  await testArchiveCannotJoinAcrossResume();
  console.log('Provider session mutation coordinator tests passed');
}

// A pending Promise alone cannot keep Node alive if the queue stalls.
const timeout = setTimeout(() => {
  assert.fail('Provider session mutation tests stalled');
}, 10_000);
main().finally(() => clearTimeout(timeout)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
