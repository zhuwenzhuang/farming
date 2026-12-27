import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpRuntime } from '../acp-runtime.cts';
import {
  farmingCodexPeerHistory,
  farmingCodexPeerUpdate,
  farmingMergePeerHistory,
  farmingSyncCodexPeerReceipts,
} from '../../scripts/vendor/codex-peer-messages.mjs';
import { integrateCodexPeerMessages } from '../../scripts/vendor/codex-peer-integration';

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'farming-peer-live-'));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = root;
  try {
    const directory = path.join(root, 'sessions');
    await fs.mkdir(directory);
    const file = path.join(directory, 'receiver.jsonl');
    const header = JSON.stringify({ type: 'session_meta', payload: { id: 'receiver', agent_path: '/root' } }) + '\n';
    const receipt = (id: string, recipient = '/root') => JSON.stringify({
      timestamp: '2026-01-01T00:00:00Z', type: 'response_item', payload: {
        id, type: 'agent_message', author: '/root/child', recipient,
        content: [{ type: 'input_text', text: `Message Type: MESSAGE\nTask name: ${recipient}\nSender: /root/child\nPayload:\n子会话进展：${id}` }],
      },
    }) + '\n';
    await fs.writeFile(file, header + receipt('first') + receipt('inherited', '/root/other'));
    let reads = 0;
    const client = { async threadRead() { reads++; return { thread: { id: 'receiver', path: file } }; } };
    const session = { sessionId: 'receiver', subagents: { isKnownChild: () => false } };
    const event = { method: 'item/completed', params: { threadId: 'receiver', turnId: 'turn' } };
    const received: ReturnType<typeof farmingCodexPeerUpdate>[] = [];
    const publish = async (notification: { params: { item: unknown; farmingReceiptTimestamp: string } }) => {
      received.push(farmingCodexPeerUpdate(notification.params.item, notification.params.farmingReceiptTimestamp));
    };
    await farmingSyncCodexPeerReceipts(session, event, client, publish);
    assert.equal(received.length, 1);
    assert.equal(received[0].messageId, 'first');
    await farmingSyncCodexPeerReceipts(session, event, client, publish);
    assert.equal(received.length, 1, 'unchanged files never replay the same batch');
    const second = Buffer.from(receipt('second'));
    const split = second.indexOf(Buffer.from('子')) + 1;
    await fs.appendFile(file, second.subarray(0, split));
    await farmingSyncCodexPeerReceipts(session, event, client, publish);
    assert.equal(received.length, 1, 'incomplete rows are retained until their newline');
    await fs.appendFile(file, second.subarray(split));
    await farmingSyncCodexPeerReceipts(session, { ...event, method: 'turn/completed' }, client, publish);
    assert.equal(received[1].content[0].text, '子会话进展：second');
    assert.equal(received[1]._meta.peerMessage.timestamp, '2026-01-01T00:00:00Z');
    assert.equal(reads, 1, 'metadata is resolved once per exact live session');
    await farmingSyncCodexPeerReceipts(session, { ...event, params: { ...event.params, threadId: 'unknown' } }, client, publish);
    assert.equal(reads, 1, 'unannounced sessions cannot open arbitrary provider history');
    await fs.writeFile(file, header);
    await assert.rejects(farmingSyncCodexPeerReceipts(session, event, client, publish), /changed during live reading/);

    // Rollouts larger than 256 MiB with >16 MiB non-peer records (e.g. compacted
    // history) must keep streaming live updates without failing turns.
    const hugeFile = path.join(directory, 'huge-receiver.jsonl');
    const hugeHandle = await fs.open(hugeFile, 'w');
    try {
      const prefix = Buffer.from(
        JSON.stringify({ type: 'session_meta', payload: { id: 'huge', agent_path: '/root' } }) + '\n'
        + '{"timestamp":"2026-01-01T00:00:00Z","type":"compacted","payload":{"message":"',
      );
      await hugeHandle.write(prefix, 0, prefix.length, 0);
      const tailPayload = Buffer.from('"}}\n' + receipt('past-256m'));
      await hugeHandle.write(tailPayload, 0, tailPayload.length, 260 * 1024 * 1024);
    } finally {
      await hugeHandle.close();
    }
    const hugeSession = { sessionId: 'huge', subagents: { isKnownChild: () => false } };
    const hugeReceived: ReturnType<typeof farmingCodexPeerUpdate>[] = [];
    const hugePublish = async (notification: { params: { item: unknown; farmingReceiptTimestamp: string } }) => {
      hugeReceived.push(farmingCodexPeerUpdate(notification.params.item, notification.params.farmingReceiptTimestamp));
    };
    const hugeClient = { async threadRead() { return { thread: { id: 'huge', path: hugeFile } }; } };
    await farmingSyncCodexPeerReceipts(
      hugeSession,
      { method: 'item/completed', params: { threadId: 'huge', turnId: 'turn-huge' } },
      hugeClient,
      hugePublish,
    );
    assert.deepEqual(hugeReceived.map(item => item.messageId), ['past-256m']);

    // An oversized (>16 MiB) non-peer record split across appends stays in
    // skipping mode across polls and resumes cleanly on the next newline.
    const splitCompactedPrefix = Buffer.from('{"timestamp":"2026-01-01T00:00:01Z","type":"compacted","payload":{"message":"');
    const appendHandle = await fs.open(hugeFile, 'r+');
    let nextPos: number;
    try {
      const stat = await appendHandle.stat();
      await appendHandle.write(splitCompactedPrefix, 0, splitCompactedPrefix.length, stat.size);
      nextPos = stat.size + 17 * 1024 * 1024;
      await appendHandle.truncate(nextPos);
    } finally {
      await appendHandle.close();
    }
    await farmingSyncCodexPeerReceipts(
      hugeSession,
      { method: 'item/started', params: { threadId: 'huge', turnId: 'turn-huge' } },
      hugeClient,
      hugePublish,
    );
    assert.deepEqual(hugeReceived.map(item => item.messageId), ['past-256m']);
    await fs.appendFile(hugeFile, '"}}\n' + receipt('after-split-compacted'));
    await farmingSyncCodexPeerReceipts(
      hugeSession,
      { method: 'item/completed', params: { threadId: 'huge', turnId: 'turn-huge' } },
      hugeClient,
      hugePublish,
    );
    assert.deepEqual(hugeReceived.map(item => item.messageId), ['past-256m', 'after-split-compacted']);

    // Oversized non-peer response_item (e.g. custom_tool_call_output quoting
    // "type":"agent_message" inside its output) must be skipped, not rejected.
    const quotedToolFile = path.join(directory, 'quoted-tool.jsonl');
    const quotedToolHandle = await fs.open(quotedToolFile, 'w');
    try {
      const start = Buffer.from(
        JSON.stringify({ type: 'session_meta', payload: { id: 'quoted-tool', agent_path: '/root' } }) + '\n'
        + '{"timestamp":"2026-01-01T00:00:00Z","type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c1","output":"grep matched \\"type\\":\\"agent_message\\" ',
      );
      await quotedToolHandle.write(start, 0, start.length, 0);
      const end = Buffer.from('"}}\n' + receipt('after-quoted-tool'));
      await quotedToolHandle.write(end, 0, end.length, 17 * 1024 * 1024);
    } finally {
      await quotedToolHandle.close();
    }
    const quotedReceived: string[] = [];
    await farmingSyncCodexPeerReceipts(
      { sessionId: 'quoted-tool', subagents: { isKnownChild: () => false } },
      { method: 'item/completed', params: { threadId: 'quoted-tool', turnId: 't' } },
      { async threadRead() { return { thread: { id: 'quoted-tool', path: quotedToolFile } }; } },
      async n => { quotedReceived.push(farmingCodexPeerUpdate(n.params.item, n.params.farmingReceiptTimestamp).messageId); },
    );
    assert.deepEqual(quotedReceived, ['after-quoted-tool']);

    // Oversized session_meta and oversized peer agent_message records still fail explicitly.
    const badMetaFile = path.join(directory, 'bad-meta.jsonl');
    const badMetaHandle = await fs.open(badMetaFile, 'w');
    try {
      const start = Buffer.from('{"type":"session_meta","payload":{"id":"bad-meta","pad":"');
      await badMetaHandle.write(start, 0, start.length, 0);
      const end = Buffer.from('"}}\n');
      await badMetaHandle.write(end, 0, end.length, 17 * 1024 * 1024);
    } finally {
      await badMetaHandle.close();
    }
    await assert.rejects(
      farmingSyncCodexPeerReceipts(
        { sessionId: 'bad-meta', subagents: { isKnownChild: () => false } },
        { method: 'item/completed', params: { threadId: 'bad-meta', turnId: 't' } },
        { async threadRead() { return { thread: { id: 'bad-meta', path: badMetaFile } }; } },
        async () => {},
      ),
      /record is too large/,
    );

    const badPeerFile = path.join(directory, 'bad-peer.jsonl');
    const badPeerHandle = await fs.open(badPeerFile, 'w');
    try {
      const start = Buffer.from(
        JSON.stringify({ type: 'session_meta', payload: { id: 'bad-peer', agent_path: '/root' } }) + '\n'
        + '{"timestamp":"2026-01-01T00:00:00Z","type":"response_item","payload":{"type":"agent_message","id":"oversized","author":"/root/c","recipient":"/root","content":[{"type":"input_text","text":"',
      );
      await badPeerHandle.write(start, 0, start.length, 0);
      const end = Buffer.from('"}]}}\n');
      await badPeerHandle.write(end, 0, end.length, 17 * 1024 * 1024);
    } finally {
      await badPeerHandle.close();
    }
    await assert.rejects(
      farmingSyncCodexPeerReceipts(
        { sessionId: 'bad-peer', subagents: { isKnownChild: () => false } },
        { method: 'item/completed', params: { threadId: 'bad-peer', turnId: 't' } },
        { async threadRead() { return { thread: { id: 'bad-peer', path: badPeerFile } }; } },
        async () => {},
      ),
      /record is too large/,
    );

    // History replay seeds liveReaders at the exact committed offset so resumed
    // turns avoid rescanning the rollout or duplicating already-replayed peers.
    const resumedFile = path.join(directory, 'resumed.jsonl');
    const resumedAnchor = JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { id: 'item-1' } } }) + '\n';
    await fs.writeFile(
      resumedFile,
      JSON.stringify({ type: 'session_meta', payload: { id: 'resumed', agent_path: '/root' } }) + '\n'
      + receipt('hist-1')
      + resumedAnchor,
    );
    const resumedSession = { sessionId: 'resumed', subagents: { isKnownChild: () => false } };
    const histPeers = await farmingCodexPeerHistory({ id: 'resumed', path: resumedFile });
    assert.equal(histPeers.length, 1);
    const mergedPages: unknown[] = [];
    for await (const page of farmingMergePeerHistory(
      (async function* () { yield [{ item: { id: 'item-1' }, turnId: 't0', startedAtMs: null, completedAtMs: null }]; })(),
      histPeers,
      true,
      resumedSession,
    )) {
      mergedPages.push(...page);
    }
    assert.equal(mergedPages.length, 2);
    let resumedReads = 0;
    const resumedLive: ReturnType<typeof farmingCodexPeerUpdate>[] = [];
    const resumedClient = { async threadRead() { resumedReads++; return { thread: { id: 'resumed', path: resumedFile } }; } };
    await farmingSyncCodexPeerReceipts(
      resumedSession,
      { method: 'item/started', params: { threadId: 'resumed', turnId: 't1' } },
      resumedClient,
      async n => { resumedLive.push(farmingCodexPeerUpdate(n.params.item, n.params.farmingReceiptTimestamp)); },
    );
    assert.equal(resumedReads, 0, 'seeded live reader must not re-query threadRead');
    assert.equal(resumedLive.length, 0, 'already-replayed peer messages must not duplicate on live turns');
    await fs.appendFile(resumedFile, receipt('live-after-resume'));
    await farmingSyncCodexPeerReceipts(
      resumedSession,
      { method: 'item/completed', params: { threadId: 'resumed', turnId: 't1' } },
      resumedClient,
      async n => { resumedLive.push(farmingCodexPeerUpdate(n.params.item, n.params.farmingReceiptTimestamp)); },
    );
    assert.deepEqual(resumedLive.map(item => item.messageId), ['live-after-resume']);

    // If a concurrent anchored peer arrived after the history cursor, seeding
    // rewinds to that unmatched peer's offset so it is not lost.
    const concurrentSession = { sessionId: 'resumed', subagents: { isKnownChild: () => false } };
    const concurrentPeers = await farmingCodexPeerHistory({ id: 'resumed', path: resumedFile });
    for await (const _ of farmingMergePeerHistory(
      (async function* () { yield [{ item: { id: 'item-1' }, turnId: 't0', startedAtMs: null, completedAtMs: null }]; })(),
      concurrentPeers,
      true,
      concurrentSession,
    )) { /* exhaust */ }
    await fs.appendFile(resumedFile, JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { id: 'future-item' } } }) + '\n');
    const unmatchedSession = { sessionId: 'resumed', subagents: { isKnownChild: () => false } };
    const unmatchedPeers = await farmingCodexPeerHistory({ id: 'resumed', path: resumedFile });
    for await (const _ of farmingMergePeerHistory(
      (async function* () { yield [{ item: { id: 'item-1' }, turnId: 't0', startedAtMs: null, completedAtMs: null }]; })(),
      unmatchedPeers,
      true,
      unmatchedSession,
    )) { /* exhaust */ }
    const recovered: string[] = [];
    await farmingSyncCodexPeerReceipts(
      unmatchedSession,
      { method: 'item/completed', params: { threadId: 'resumed', turnId: 't2' } },
      resumedClient,
      async n => { recovered.push(farmingCodexPeerUpdate(n.params.item, n.params.farmingReceiptTimestamp).messageId); },
    );
    assert.deepEqual(recovered, ['live-after-resume'], 'unmatched anchored peer is recovered without replaying matched earlier peers');

    // An old unmatched anchor BEFORE a later matched peer must NOT rewind the
    // live reader across the rollout and duplicate already-replayed peers.
    const oldMissingFile = path.join(directory, 'old-missing-anchor.jsonl');
    await fs.writeFile(
      oldMissingFile,
      JSON.stringify({ type: 'session_meta', payload: { id: 'old-missing', agent_path: '/root' } }) + '\n'
      + receipt('old-unmatched')
      + JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { id: 'dropped-old-item' } } }) + '\n'
      + receipt('matched-newer')
      + JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { id: 'present-item' } } }) + '\n',
    );
    const oldMissingSession = { sessionId: 'old-missing', subagents: { isKnownChild: () => false } };
    const oldMissingPeers = await farmingCodexPeerHistory({ id: 'old-missing', path: oldMissingFile });
    for await (const _ of farmingMergePeerHistory(
      (async function* () { yield [{ item: { id: 'present-item' }, turnId: 't0', startedAtMs: null, completedAtMs: null }]; })(),
      oldMissingPeers,
      true,
      oldMissingSession,
    )) { /* exhaust */ }
    const oldMissingLive: string[] = [];
    await farmingSyncCodexPeerReceipts(
      oldMissingSession,
      { method: 'item/completed', params: { threadId: 'old-missing', turnId: 't1' } },
      { async threadRead() { return { thread: { id: 'old-missing', path: oldMissingFile } }; } },
      async n => { oldMissingLive.push(farmingCodexPeerUpdate(n.params.item, n.params.farmingReceiptTimestamp).messageId); },
    );
    assert.deepEqual(oldMissingLive, [], 'old unmatched anchor before matched peers must not rewind the live reader');

    // Long-running sessions with >512 subagents evict inactive child readers
    // instead of failing, while keeping the root reader pinned.
    const rootFile = path.join(directory, 'root-lru.jsonl');
    await fs.writeFile(rootFile, JSON.stringify({ type: 'session_meta', payload: { id: 'root-lru', agent_path: '/root' } }) + '\n');
    const childFile = path.join(directory, 'child-lru.jsonl');
    await fs.writeFile(childFile, JSON.stringify({ type: 'session_meta', payload: { id: 'child-520', agent_path: '/root/c' } }) + '\n');
    let rootReads = 0;
    const lruSession = { sessionId: 'root-lru', subagents: { isKnownChild: (childId: string) => childId.startsWith('child-') } };
    const lruClient = {
      async threadRead({ threadId }: { threadId: string }) {
        if (threadId === 'root-lru') { rootReads++; return { thread: { id: threadId, path: rootFile } }; }
        if (threadId === 'child-520') return { thread: { id: threadId, path: childFile } };
        const p = path.join(directory, `${threadId}.jsonl`);
        await fs.writeFile(p, JSON.stringify({ type: 'session_meta', payload: { id: threadId, agent_path: '/root/c' } }) + '\n');
        return { thread: { id: threadId, path: p } };
      },
    };
    await farmingSyncCodexPeerReceipts(lruSession, { method: 'item/completed', params: { threadId: 'root-lru', turnId: 't' } }, lruClient, async () => {});
    for (let i = 0; i < 521; i++) {
      await farmingSyncCodexPeerReceipts(lruSession, { method: 'item/completed', params: { threadId: `child-${i}`, turnId: 't' } }, lruClient, async () => {});
    }
    await farmingSyncCodexPeerReceipts(lruSession, { method: 'item/completed', params: { threadId: 'root-lru', turnId: 't' } }, lruClient, async () => {});
    assert.equal(rootReads, 1, 'root session reader remains pinned across child LRU evictions');

    // Verify peer-integration isolates peer receipt errors so primary Codex
    // notifications and async questions still run before rethrowing.
    const integrated = integrateCodexPeerMessages(fsSync.readFileSync(require.resolve('@agentclientprotocol/codex-acp'), 'utf8'));
    assert(
      integrated.includes('let peerReceiptError = null;')
      && integrated.includes('this.handleAsyncQuestion(sessionState, event);\n            if (peerReceiptError) throw peerReceiptError;'),
      'peer receipt failures must not drop primary Codex turn notifications',
    );

    // End-to-end packaged Codex ACP bundle verification:
    // 1. session/load + live prompt succeed on a >256 MiB rollout containing >16 MiB compacted lines.
    // 2. A genuine rollout truncation mid-session still delivers primary item/completed
    //    updates before surfacing the explicit lost-updates turn failure.
    const e2eThreadId = '019f0000-0000-7000-8000-000000000260';
    const e2eRollout = path.join(directory, 'e2e-huge.jsonl');
    const e2eHeader = JSON.stringify({ type: 'session_meta', payload: { id: e2eThreadId, agent_path: '/root' } }) + '\n';
    const e2eHandle = await fs.open(e2eRollout, 'w');
    try {
      const start = Buffer.from(
        e2eHeader + '{"timestamp":"2026-01-01T00:00:00Z","type":"compacted","payload":{"message":"',
      );
      await e2eHandle.write(start, 0, start.length, 0);
      const tail = Buffer.from('"}}\n' + receipt('e2e-hist'));
      await e2eHandle.write(tail, 0, tail.length, 260 * 1024 * 1024);
    } finally {
      await e2eHandle.close();
    }
    const runtime = new AcpRuntime({
      resolveLaunch: () => ({
        command: process.execPath,
        args: [path.resolve('dist/acp/codex-acp-2.18.0.mjs')],
        version: 'test',
      }),
    });
    try {
      await runtime.prepareAgent({
        agentId: 'e2e-huge',
        provider: 'codex',
        cwd: root,
        projectWorkspace: root,
        sessionId: e2eThreadId,
        providerHomeId: 'e2e-huge-home',
        providerHomePath: root,
        env: {
          ...process.env,
          CODEX_HOME: root,
          CODEX_PATH: path.resolve('backend/tests/fixtures/fake-codex-app-server.ts'),
          FARMING_TEST_INCOMING_INPUTS: '1',
          FARMING_TEST_ROLLOUT_PATH: e2eRollout,
        },
      });
      const loaded = runtime.getSession('e2e-huge');
      assert(loaded, 'packaged adapter must load a >256 MiB rollout');
      assert(
        loaded.entries.some(entry => entry.messageId === 'e2e-hist'),
        'history replay must include peer receipts past 256 MiB',
      );
      await fs.appendFile(e2eRollout, receipt('e2e-live'));
      const firstTurn = await runtime.submitMessage('e2e-huge', [{ type: 'text', text: 'Continue' }], { delivery: 'prompt' });
      assert.equal(firstTurn.stopReason, 'end_turn');
      const afterFirst = runtime.getSession('e2e-huge');
      assert(afterFirst);
      assert.equal(
        afterFirst.entries.filter(entry => entry.messageId === 'e2e-hist').length,
        1,
        'seeded live reader must not duplicate already-replayed peer messages',
      );
      assert(
        afterFirst.entries.some(entry => entry.messageId === 'e2e-live'),
        'live turn must receive peer receipts appended past 256 MiB',
      );

      // Truncate a loaded session's rollout so farmingSyncCodexPeerReceipts throws on
      // its first live turn, and verify primary item/completed updates still arrive
      // before the explicit lost-updates failure.
    } finally {
      await runtime.dispose();
    }

    const truncatedThreadId = '019f0000-0000-7000-8000-000000000261';
    const truncatedRollout = path.join(directory, 'e2e-truncated.jsonl');
    const truncatedHeader = JSON.stringify({ type: 'session_meta', payload: { id: truncatedThreadId, agent_path: '/root' } }) + '\n';
    await fs.writeFile(truncatedRollout, truncatedHeader + receipt('trunc-hist'));
    const truncatedRuntime = new AcpRuntime({
      resolveLaunch: () => ({
        command: process.execPath,
        args: [path.resolve('dist/acp/codex-acp-2.18.0.mjs')],
        version: 'test',
      }),
    });
    try {
      await truncatedRuntime.prepareAgent({
        agentId: 'e2e-truncated',
        provider: 'codex',
        cwd: root,
        projectWorkspace: root,
        sessionId: truncatedThreadId,
        providerHomeId: 'e2e-truncated-home',
        providerHomePath: root,
        env: {
          ...process.env,
          CODEX_HOME: root,
          CODEX_PATH: path.resolve('backend/tests/fixtures/fake-codex-app-server.ts'),
          FARMING_TEST_INCOMING_INPUTS: '1',
          FARMING_TEST_ROLLOUT_PATH: truncatedRollout,
        },
      });
      await fs.writeFile(truncatedRollout, truncatedHeader);
      await assert.rejects(
        truncatedRuntime.submitMessage('e2e-truncated', [{ type: 'text', text: 'After truncation' }], { delivery: 'prompt' }),
        /Some Codex updates were lost/,
      );
      const afterFailure = truncatedRuntime.getSession('e2e-truncated');
      assert(afterFailure);
      assert(
        afterFailure.entries.some(entry => entry.messageId === 'remote-input')
        && afterFailure.entries.some(entry => entry.messageId === 'remote-input-two'),
        'primary item/completed updates must still be delivered even when peer receipt sync fails',
      );
    } finally {
      await truncatedRuntime.dispose();
    }

    console.log('Codex live peer receipt tests passed');
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
}
void run().catch(error => { console.error(error); process.exitCode = 1; });
