import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';

test('automatic pong responses terminate a peer at the default pending-response bound', { timeout: 5_000 }, async context => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  let client: WebSocket | undefined;
  try {
    await once(server, 'listening', { signal: context.signal });
    const address = server.address();
    assert(address && typeof address !== 'string');
    const connected = once(server, 'connection', { signal: context.signal });
    client = new WebSocket(`ws://127.0.0.1:${address.port}`);
    const [peer] = await connected as [WebSocket];
    const socketPeer = peer as WebSocket & { _socket: Socket; _pendingAutoPongs: number };
    socketPeer._socket.cork();
    let pendingAtTermination = 0;
    const terminate = peer.terminate;
    peer.terminate = function () {
      pendingAtTermination = socketPeer._pendingAutoPongs;
      terminate.call(this);
    };
    const closed = once(client, 'close', { signal: context.signal });
    if (client.readyState !== WebSocket.OPEN) await once(client, 'open', { signal: context.signal });
    for (let index = 0; index < 61; index += 1) client.ping('bounded');
    const [code] = await closed;
    assert.equal(pendingAtTermination, 60);
    assert.equal(code, 1006);
  } finally {
    client?.terminate();
    for (const peer of server.clients) peer.terminate();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
