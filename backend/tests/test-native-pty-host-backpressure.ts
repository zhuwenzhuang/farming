const assert = require('assert');
const { EventEmitter } = require('events');
const { NativePtyHost } = require('../native-pty-host.cjs');
const { NativePtyHostClient } = require('../native-pty-host-client.cjs');

function fakeSocket(options: {
  writableLength?: number;
  acceptWrite?: boolean;
} = {}) {
  return Object.assign(new EventEmitter(), {
    destroyed: false,
    writableLength: options.writableLength || 0,
    writes: [],
    errors: [],
    write(message) {
      this.writes.push(message);
      this.writableLength += Buffer.byteLength(message);
      return options.acceptWrite !== false;
    },
    destroy(error) {
      this.destroyed = true;
      this.errors.push(error);
    },
  });
}

function hostForTest() {
  const host = Object.create(NativePtyHost.prototype);
  host.clients = new Set();
  host.clientMaxBufferedBytes = 100;
  host.clientMaxRequestBytes = 40;
  return host;
}

function testSplitFrames() {
  const host = hostForTest();
  host.clientMaxRequestBytes = 4096;
  const first = fakeSocket();
  const second = fakeSocket();
  const requests: unknown[] = [];
  host.handleClientMessage = (peer, line) => requests.push([peer.socket === first, JSON.parse(line)]);
  host.handleConnection(first);
  host.handleConnection(second);

  const arg = 'é雪🌱';
  const frame = Buffer.from(JSON.stringify({ args: ['-c', arg] }) + '\n');
  const boundary = frame.indexOf('雪') + 1;
  first.emit('data', frame.subarray(0, boundary));
  for (const byte of frame) second.emit('data', Buffer.from([byte]));
  first.emit('data', Buffer.concat([frame.subarray(boundary), frame]));
  assert.deepStrictEqual(requests, [false, true, true].map(owner => [owner, { args: ['-c', arg] }]),
    'each connection must preserve arguments across partial characters and coalesced frames');

  const client = Object.create(NativePtyHostClient.prototype);
  client.socketGeneration = 0;
  const deliveries: unknown[] = [];
  client.handleMessage = line => deliveries.push(JSON.parse(line));
  const replaced = fakeSocket();
  const current = fakeSocket();
  client.attachSocket(replaced);
  replaced.emit('data', frame.subarray(0, boundary));
  client.attachSocket(current);
  const event = { event: 'session-output', payload: { data: arg } };
  const reply = { id: 12, result: { output: arg } };
  const packets = Buffer.from(JSON.stringify(event) + '\n' + JSON.stringify(reply) + '\n');
  for (const byte of packets) {
    current.emit('data', Buffer.from([byte]));
    replaced.emit('data', Buffer.from([byte]));
  }
  assert.deepStrictEqual(deliveries, [event, reply],
    'output and replies must preserve split UTF-8 without inheriting bytes from a retired connection');
}

function run() {
  const host = hostForTest();
  const healthy = { socket: fakeSocket(), buffer: '' };
  const slow = { socket: fakeSocket({ writableLength: 101 }), buffer: '' };
  host.clients.add(healthy);
  host.clients.add(slow);

  host.broadcast('session-output', { data: 'hello' });
  assert.strictEqual(healthy.socket.writes.length, 1);
  assert.strictEqual(healthy.socket.destroyed, false);
  assert.strictEqual(slow.socket.writes.length, 0);
  assert.strictEqual(slow.socket.destroyed, true, 'a slow native client should be isolated');
  assert.match(slow.socket.errors[0].message, /backpressure/);

  const rejected = { socket: fakeSocket({ writableLength: 90, acceptWrite: false }), buffer: '' };
  assert.strictEqual(host.writeClientMessage(rejected, 'x'.repeat(20)), false);
  assert.strictEqual(rejected.socket.destroyed, true, 'a rejected write over the limit should disconnect');

  const incomplete = fakeSocket();
  host.handleConnection(incomplete);
  incomplete.emit('data', Buffer.from('x'.repeat(41)));
  assert.strictEqual(incomplete.destroyed, true, 'an unterminated oversized request should disconnect');

  const oversizedLine = fakeSocket();
  host.handleConnection(oversizedLine);
  oversizedLine.emit('data', Buffer.from(`${'x'.repeat(41)}\n`));
  assert.strictEqual(oversizedLine.destroyed, true, 'an oversized complete request should disconnect');

  testSplitFrames();
  console.log('native PTY host backpressure and split UTF-8 frame tests passed');
}

run();
