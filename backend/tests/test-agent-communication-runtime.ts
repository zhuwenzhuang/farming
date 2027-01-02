import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SendMessageRequest, TaskState } from '@a2a-js/sdk';
import { AgentCommunicationRuntime } from '../agent-communication-runtime.cts';

test('runtime derives source from credentials and binds execution to exact recipient session', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-peer-runtime-'));
  let live = true;
  const calls: unknown[] = [];
  const runtime = new AgentCommunicationRuntime(root, () => ({
    async reconcilePeerMessage() { return null; },
    resolveCommunicationAgent(agentId: string) {
      if (!live) throw new Error('stopped');
      return { agentId, sessionKey: `provider:home:${agentId}`, name: `${agentId} display` };
    },
    async executePeerMessage(request) { calls.push(request); return { text: 'final answer' }; },
  }));
  try {
    const [first, second] = await Promise.all([runtime.tokenForLaunch('sender'), runtime.tokenForLaunch('sender')]);
    assert.equal(first, second);
    assert.equal((await runtime.credentials.list()).length, 1);
    const grant = await runtime.credentials.authenticate(first); assert.ok(grant);
    const task = await runtime.service.send(grant, 'recipient', SendMessageRequest.fromJSON({ message: {
      messageId: 'request-1', role: 'ROLE_USER', parts: [{ text: 'Review this' }],
      metadata: { senderName: 'spoofed human' },
    } }));
    await runtime.service.waitForSettledOperations();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      agentId: 'recipient', sessionKey: 'provider:home:recipient',
      requestId: (calls[0] as { requestId: string }).requestId, text: 'Review this',
      source: { version: 1, direction: 'incoming', senderAddress: 'agent:sender', senderName: 'sender display', senderAgentId: 'sender', senderSessionKey: 'provider:home:sender', senderTaskId: task.id },
    });
    live = false;
    assert.equal((await runtime.service.get(grant, 'recipient', task.id)).status?.state, TaskState.TASK_STATE_COMPLETED);
    await assert.rejects(runtime.resolveTarget(grant, 'recipient'), /stopped/);
    await runtime.credentials.revoke(grant.id);
    assert.notEqual(await runtime.tokenForLaunch('sender'), first);
    const external = await runtime.credentials.issue({ kind: 'external', peerId: 'other', name: 'Other' }, ['allowed'], Date.now() + 10000);
    await assert.rejects(runtime.resolveTarget(external.grant, 'recipient'), /not available/);
  } finally {
    runtime.dispose();
    await runtime.service.waitForSettledOperations();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('runtime wires target availability wakeups and disposes subscriptions cleanly', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-peer-runtime-wake-'));
  let busy = true;
  let listener: ((agentId?: string) => void) | null = null;
  let unsubscribed = false;
  const executed: string[] = [];
  const runtime = new AgentCommunicationRuntime(root, () => ({
    async reconcilePeerMessage() { return null; },
    resolveCommunicationAgent(agentId: string) {
      return { agentId, sessionKey: `provider:home:${agentId}`, name: `${agentId} display` };
    },
    peerMessageTargetAvailability() {
      return busy
        ? { status: 'busy', reason: 'Queued while recipient finishes active turn.' }
        : { status: 'ready' };
    },
    onPeerTargetAvailabilityChange(_agentId, next) {
      listener = next;
      return () => { unsubscribed = true; listener = null; };
    },
    async executePeerMessage(request) {
      executed.push(request.text);
      return { text: `replied:${request.text}` };
    },
  }));
  try {
    const token = await runtime.tokenForLaunch('sender');
    const grant = await runtime.credentials.authenticate(token);
    assert.ok(grant);
    const task = await runtime.service.send(grant, 'recipient', SendMessageRequest.fromJSON({
      message: { messageId: 'wake-1', role: 'ROLE_USER', parts: [{ text: 'hello when free' }] },
    }));
    await runtime.service.waitForSettledOperations();
    assert.equal(executed.length, 0);
    assert.equal((await runtime.service.get(grant, 'recipient', task.id)).status?.state, TaskState.TASK_STATE_SUBMITTED);
    assert.ok(listener, 'runtime must subscribe to availability updates');

    busy = false;
    listener!('recipient');
    await runtime.service.waitForSettledOperations();
    assert.deepEqual(executed, ['hello when free']);
    const done = await runtime.service.get(grant, 'recipient', task.id);
    assert.equal(done.status?.state, TaskState.TASK_STATE_COMPLETED);
    assert.equal(done.artifacts[0].parts[0].content?.value, 'replied:hello when free');

    busy = true;
    const queued = await runtime.service.send(grant, 'recipient', SendMessageRequest.fromJSON({
      message: { messageId: 'wake-2', role: 'ROLE_USER', parts: [{ text: 'after restart' }] },
    }));
    await runtime.service.waitForSettledOperations();
    busy = false;
    listener!(); // Manager shutdown, before the HTTP server closes.
    await runtime.service.waitForSettledOperations();
    assert.equal(unsubscribed, true);
    assert.deepEqual(executed, ['hello when free']);
    assert.equal((await runtime.service.get(grant, 'recipient', queued.id)).status?.state, TaskState.TASK_STATE_SUBMITTED);
  } finally {
    runtime.dispose();
    await runtime.service.waitForSettledOperations();
    await fs.rm(root, { recursive: true, force: true });
  }
});
