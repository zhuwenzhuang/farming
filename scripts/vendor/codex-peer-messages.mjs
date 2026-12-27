import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const READ_CHUNK_BYTES = 512 * 1024;
const MAX_RECORD_BYTES = 16 * 1024 * 1024;
const MAX_LIVE_READERS = 512;
const MAX_PEER_MESSAGES = 10_000;
const MAX_PEER_BYTES = 8 * 1024 * 1024;
const SCAN_TIMEOUT_MS = 30_000;
const AGENT_MESSAGE_NEEDLE = Buffer.from('"agent_message"');
const ITEM_COMPLETED_NEEDLE = Buffer.from('"item_completed"');

const bounded = value => typeof value === 'string' && value.length > 0 && value.length <= 512;
const liveReaders = new WeakMap();
const historyReadMeta = new WeakMap();
const peerLineOffsets = new WeakMap();

async function resolveRolloutFile(rolloutPath) {
  const home = await fs.realpath(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
  const file = await fs.realpath(rolloutPath);
  const relative = path.relative(home, file);
  if (!['sessions', 'archived_sessions'].includes(relative.split(path.sep)[0]) || !file.endsWith('.jsonl')) {
    throw new Error('Codex incoming message history is outside its provider home');
  }
  return file;
}

function prefixUtf8(chunks, slice, limit = 512) {
  const parts = [];
  let remaining = limit;
  for (const chunk of chunks) {
    if (remaining <= 0) break;
    parts.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
    remaining -= Math.min(chunk.length, remaining);
  }
  if (remaining > 0 && slice.length > 0) {
    parts.push(slice.length > remaining ? slice.subarray(0, remaining) : slice);
  }
  return Buffer.concat(parts).toString('utf8');
}

function isOversizedPeerRecord(chunks, slice) {
  const head = prefixUtf8(chunks, slice, 512);
  const outer = head.match(/(?<!\\)"type"\s*:\s*"([^"\\]+)"/);
  if (!outer || outer[1] !== 'response_item') return false;
  const payloadIndex = head.search(/(?<!\\)"payload"\s*:\s*\{/);
  if (payloadIndex < 0) return false;
  const inner = head.slice(payloadIndex).match(/(?<!\\)"type"\s*:\s*"([^"\\]+)"/);
  return inner?.[1] === 'agent_message';
}

function touchReader(readers, id, reader, rootSessionId) {
  if (readers.has(id)) {
    readers.delete(id);
    readers.set(id, reader);
    return;
  }
  while (readers.size >= MAX_LIVE_READERS) {
    let evicted = false;
    for (const key of readers.keys()) {
      if (key === rootSessionId) continue;
      readers.delete(key);
      evicted = true;
      break;
    }
    if (!evicted) break;
  }
  readers.set(id, reader);
}

function seedLiveReader(session, meta, seedOffset) {
  let readers = liveReaders.get(session);
  if (!readers) { readers = new Map(); liveReaders.set(session, readers); }
  touchReader(readers, meta.id, {
    file: meta.file,
    offset: seedOffset,
    chunks: [],
    chunkBytes: 0,
    skipping: false,
    address: meta.address,
    identity: meta.identity,
  }, session.sessionId);
}

// Stream JSONL lines in fixed-size chunks with O(1) steady-state memory.
// Oversized non-peer records (e.g. >16 MiB compacted history snapshots) are
// skipped until their newline instead of failing long-running sessions.
async function scanRolloutLines(handle, state, endOffset, deadline, timeoutMessage, requireProgress, hasIdentity, onLine) {
  let { offset, chunks, chunkBytes, skipping, lineStartOffset } = state;
  let committedOffset = lineStartOffset;
  if (offset < endOffset) {
    const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, endOffset - offset));
    while (offset < endOffset) {
      if (Date.now() >= deadline) throw new Error(timeoutMessage);
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, endOffset - offset), offset);
      if (!bytesRead) {
        if (requireProgress) throw new Error('Codex incoming message history changed during live reading');
        break;
      }
      offset += bytesRead;
      const view = buffer.subarray(0, bytesRead);
      let start = 0;
      while (start < bytesRead) {
        const nl = view.indexOf(10, start);
        const hasNewline = nl >= 0;
        const end = hasNewline ? nl : bytesRead;
        const slice = view.subarray(start, end);
        if (hasNewline) {
          const lineEndOffset = offset - bytesRead + nl + 1;
          if (skipping) {
            skipping = false;
            chunks = [];
            chunkBytes = 0;
          } else if (chunks.length === 0) {
            if (slice.length > 0) await onLine(slice, lineStartOffset, lineEndOffset);
          } else if (chunkBytes + slice.length > MAX_RECORD_BYTES) {
            if (!hasIdentity() || isOversizedPeerRecord(chunks, slice)) {
              throw new Error('Codex incoming message history record is too large');
            }
            chunks = [];
            chunkBytes = 0;
          } else {
            if (slice.length > 0) {
              chunks.push(Buffer.from(slice));
              chunkBytes += slice.length;
            }
            const lineBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, chunkBytes);
            chunks = [];
            chunkBytes = 0;
            await onLine(lineBuf, lineStartOffset, lineEndOffset);
          }
          committedOffset = lineEndOffset;
          lineStartOffset = lineEndOffset;
          start = nl + 1;
        } else {
          if (!skipping) {
            if (chunkBytes + slice.length > MAX_RECORD_BYTES) {
              if (!hasIdentity() || isOversizedPeerRecord(chunks, slice)) {
                throw new Error('Codex incoming message history record is too large');
              }
              skipping = true;
              chunks = [];
              chunkBytes = 0;
            } else if (slice.length > 0) {
              chunks.push(Buffer.from(slice));
              chunkBytes += slice.length;
            }
          }
          start = bytesRead;
        }
      }
    }
  }
  return { offset, chunks, chunkBytes, skipping, lineStartOffset, committedOffset };
}

// thread/resume has no raw-event opt-in. Drain the receiver's own append-only
// rollout at native item/turn boundaries, including after resume. The same native
// IDs upsert with raw notifications and replay; sender-side guesses never qualify.
export async function farmingSyncCodexPeerReceipts(session, event, client, publish) {
  if (!['item/started', 'item/completed', 'turn/completed'].includes(event.method)) return;
  const id = event.params?.threadId;
  if (!bounded(id) || (id !== session.sessionId && !session.subagents.isKnownChild(id))) return;
  let readers = liveReaders.get(session);
  if (!readers) { readers = new Map(); liveReaders.set(session, readers); }
  let reader = readers.get(id);
  if (!reader) {
    const { thread } = await client.threadRead({ threadId: id });
    if (thread.id !== id) throw new Error('Codex peer receipt session identity changed');
    if (!thread.path) return; // A newly created thread may not have materialized yet.
    const file = await resolveRolloutFile(thread.path);
    reader = { file, offset: 0, chunks: [], chunkBytes: 0, skipping: false, address: null, identity: null };
    touchReader(readers, id, reader, session.sessionId);
  } else {
    touchReader(readers, id, reader, session.sessionId);
  }
  const handle = await fs.open(reader.file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Codex incoming message history is outside its provider home');
    const identity = `${stat.dev}:${stat.ino}`;
    if ((reader.identity && reader.identity !== identity) || stat.size < reader.offset) {
      throw new Error('Codex incoming message history changed during live reading');
    }
    let address = reader.address, count = 0, bytes = 0;
    const result = await scanRolloutLines(
      handle,
      {
        offset: reader.offset,
        chunks: [...reader.chunks],
        chunkBytes: reader.chunkBytes,
        skipping: reader.skipping,
        lineStartOffset: reader.offset - reader.chunkBytes,
      },
      stat.size,
      Date.now() + SCAN_TIMEOUT_MS,
      'Codex live incoming message read timed out',
      true,
      () => address !== null,
      async lineBuf => {
        if (address === null) {
          const line = lineBuf.toString('utf8');
          if (!line.trim()) return;
          const row = JSON.parse(line);
          if (row?.type !== 'session_meta' || row.payload?.id !== id) {
            throw new Error('Codex incoming message history identity mismatch');
          }
          address = row.payload.agent_path || '/root';
          return;
        }
        if (lineBuf.indexOf(AGENT_MESSAGE_NEEDLE) < 0) return;
        const row = JSON.parse(lineBuf.toString('utf8'));
        if (row?.type !== 'response_item' || row.payload?.type !== 'agent_message' || row.payload.recipient !== address) return;
        const update = farmingCodexPeerUpdate(row.payload, row.timestamp);
        if (!update) return;
        if (++count > MAX_PEER_MESSAGES || (bytes += Buffer.byteLength(JSON.stringify(update))) > MAX_PEER_BYTES) {
          throw new Error('Codex live incoming message batch exceeds the supported limit');
        }
        await publish({ method: 'rawResponseItem/completed', params: {
          threadId: id, turnId: event.params.turnId || event.params.turn?.id,
          item: row.payload, farmingReceiptTimestamp: row.timestamp,
        } });
      },
    );
    Object.assign(reader, {
      offset: result.offset,
      chunks: result.chunks,
      chunkBytes: result.chunkBytes,
      skipping: result.skipping,
      address,
      identity,
    });
  } finally { await handle.close(); }
}

// Only native receive-side response items qualify. Never parse human/tool text as provenance.
export function farmingCodexPeerUpdate(item, timestamp) {
  if (item?.type !== 'agent_message' || !bounded(item.id) || !bounded(item.author)
      || !bounded(item.recipient) || !Array.isArray(item.content)) return null;
  const encrypted = item.content.some(block => block?.type === 'encrypted_content');
  let text = item.content.filter(block => block?.type === 'input_text' && typeof block.text === 'string')
    .map(block => block.text).join('');
  const envelope = `Task name: ${item.recipient}\nSender: ${item.author}\nPayload:\n`;
  if (/^Message Type: (?:MESSAGE|FINAL_ANSWER|NEW_TASK)\n/.test(text)) {
    const offset = text.indexOf(envelope);
    if (offset === text.indexOf('\n') + 1) text = text.slice(offset + envelope.length);
  }
  // The raw API sometimes exposes only an envelope and ciphertext. Do not leak either.
  if (encrypted) text = '';
  return {
    sessionUpdate: 'session_message', messageId: item.id,
    content: [{ type: 'text', text }],
    _meta: { peerMessage: {
      version: 1, direction: 'incoming', senderAddress: item.author,
      ...(typeof timestamp === 'string' && timestamp.length > 0 && timestamp.length <= 80
        && Number.isFinite(Date.parse(timestamp)) ? { timestamp } : {}),
      ...(encrypted ? { bodyUnavailable: 'encrypted' } : {}),
    } },
  };
}

// Codex's typed history omits agent_message. Read only the recipient's authoritative
// rollout, at a fixed byte boundary; retain compact peer records, never the full history.
export async function farmingCodexPeerHistory(thread, turnIds) {
  if (!thread.path) return [];
  const file = await resolveRolloutFile(thread.path);
  const handle = await fs.open(file, 'r');
  const peers = [];
  let pending = [], bytes = 0, first = true, ownAddress = null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Codex incoming message history is outside its provider home');
    const identity = `${stat.dev}:${stat.ino}`;
    const result = await scanRolloutLines(
      handle,
      { offset: 0, chunks: [], chunkBytes: 0, skipping: false, lineStartOffset: 0 },
      stat.size,
      Date.now() + SCAN_TIMEOUT_MS,
      'Codex incoming message history timed out',
      false,
      () => !first,
      (lineBuf, lineStartOffset) => {
        if (first) {
          const line = lineBuf.toString('utf8');
          if (!line.trim()) return;
          first = false;
          const row = JSON.parse(line);
          if (row?.type !== 'session_meta' || row.payload?.id !== thread.id) {
            throw new Error('Codex incoming message history identity mismatch');
          }
          ownAddress = row.payload.agent_path || '/root';
          return;
        }
        const maybePeer = lineBuf.indexOf(AGENT_MESSAGE_NEEDLE) >= 0;
        const maybeAnchor = pending.length > 0 && lineBuf.indexOf(ITEM_COMPLETED_NEEDLE) >= 0;
        if (!maybePeer && !maybeAnchor) return;
        const row = JSON.parse(lineBuf.toString('utf8'));
        if (maybePeer && row?.type === 'response_item' && row.payload?.type === 'agent_message') {
          const item = row.payload;
          // A fork can contain inherited parent records. Only its own inbound messages belong here.
          if (item.recipient !== ownAddress) return;
          const turnId = item.internal_chat_message_metadata_passthrough?.turn_id;
          if (turnIds && !turnIds.has(turnId)) return;
          const update = farmingCodexPeerUpdate(item, row.timestamp);
          if (!update) return;
          bytes += Buffer.byteLength(JSON.stringify(update));
          if (peers.length >= MAX_PEER_MESSAGES || bytes > MAX_PEER_BYTES) {
            throw new Error('Codex incoming message history exceeds its message limit');
          }
          const peer = { type: 'farmingPeerMessage', id: item.id, update, turnId, beforeId: null };
          peerLineOffsets.set(peer, lineStartOffset);
          peers.push(peer);
          pending.push(peer);
          return;
        }
        if (maybeAnchor && row?.type === 'event_msg' && row.payload?.type === 'item_completed') {
          for (const peer of pending) peer.beforeId = row.payload.item?.id || null;
          pending = [];
        }
      },
    );
    // A partial final record may be an in-flight append; replay only committed lines.
    if (first) throw new Error('Codex incoming message history has no session identity');
    historyReadMeta.set(peers, {
      id: thread.id,
      file,
      identity,
      address: ownAddress,
      committedOffset: result.committedOffset,
    });
    return peers;
  } finally { await handle.close(); }
}

export async function* farmingMergePeerHistory(pages, peers, wrapEntries = false, liveSession) {
  const byAnchor = new Map();
  let lastMatchedOffset = -1;
  const recordMatched = group => {
    for (const entry of group) {
      const peer = wrapEntries ? entry.item : entry;
      const peerOffset = peerLineOffsets.get(peer);
      if (typeof peerOffset === 'number' && peerOffset > lastMatchedOffset) {
        lastMatchedOffset = peerOffset;
      }
    }
  };
  for (const peer of peers) {
    const group = byAnchor.get(peer.beforeId) || [];
    group.push(wrapEntries ? { item: peer, turnId: peer.turnId, startedAtMs: null, completedAtMs: null } : peer);
    byAnchor.set(peer.beforeId, group);
  }
  for await (const page of pages) {
    const result = [];
    for (const item of page) {
      const id = wrapEntries ? item.item.id : item.id;
      const incoming = byAnchor.get(id);
      if (incoming) {
        result.push(...incoming);
        byAnchor.delete(id);
        recordMatched(incoming);
      }
      result.push(item);
    }
    yield result;
  }
  // Only unanchored tail messages may follow the typed snapshot. Anchors absent from
  // a bounded history page belong outside that page, never to its end.
  if (byAnchor.has(null)) {
    const tailPeers = byAnchor.get(null);
    byAnchor.delete(null);
    recordMatched(tailPeers);
    yield tailPeers;
  }
  if (liveSession) {
    const meta = historyReadMeta.get(peers);
    if (meta) {
      let seedOffset = meta.committedOffset;
      for (const group of byAnchor.values()) {
        for (const entry of group) {
          const peer = wrapEntries ? entry.item : entry;
          const peerOffset = peerLineOffsets.get(peer);
          if (typeof peerOffset === 'number' && peerOffset > lastMatchedOffset && peerOffset < seedOffset) {
            seedOffset = peerOffset;
          }
        }
      }
      seedLiveReader(liveSession, meta, seedOffset);
    }
  }
}
