const assert = require('assert');
const { spawnSync } = require('child_process');
const { PassThrough } = require('stream');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { hardStopConfigProcesses, registerTerminalProcessGroup } = require('../config-process-ownership.cjs');
const { NativePtyHost } = require('../native-pty-host.cjs');
const { LocalSessionEngine, bindTerminalOutput, terminalExitCode } = require('../local-session-engine.cjs');
const { nodePty } = require('../packaged-node-pty.cjs');
const { readLiveServerProcessIdentity, readServerProcessIdentity } = require('../server-process-identity.cjs');

async function waitFor(predicate, message, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

function checkOwnershipGuards() {
  const pid = 34567;
  const missing = () => null;
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-pty-guards.'));
  try {
    for (const survivor of [pid, -pid]) {
      assert.throws(() => registerTerminalProcessGroup(configDir, pid, {
        readProcessIdentity: missing,
        processExists: candidate => candidate === survivor,
      }), /process-group ownership/, 'a surviving leader or descendant cannot be treated as exited');
    }
    assert.throws(() => registerTerminalProcessGroup(configDir, pid, {
      readProcessIdentity: () => ({ pid, processGroupId: pid + 1, startedAt: 'other' }),
      processExists: () => false,
    }), /process-group ownership/);
    assert.throws(() => registerTerminalProcessGroup(configDir, pid, {
      readProcessIdentity: missing,
      processExists() { throw new Error('unavailable'); },
    }), /unavailable/);
    assert.deepStrictEqual(fs.readdirSync(configDir), []);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

async function checkReapedBeforeAdmission(Engine) {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-reaped-pty.'));
  const engine = new Engine({ configDir, exitOnShutdown: false, terminalExitDataFlushMs: 5 });
  const spawn = nodePty.spawn;
  const exits = [];
  let signals = 0;
  let data;
  let exit;
  try {
    if (engine instanceof NativePtyHost) {
      engine.emitSessionEvent = (event, payload) => {
        if (event === 'session-exited') exits.push(payload);
      };
    } else {
      engine.on('session-exited', payload => exits.push(payload));
    }
    // Reproduce the native wait thread winning the race against the first ps.
    // The real child has been reaped. Its PTY callbacks are still queued.
    nodePty.spawn = () => {
      const child = spawnSync('/bin/sh', ['-c', 'printf early-result; exit 7'], { detached: true });
      assert.strictEqual(child.status, 7);
      return {
        pid: child.pid,
        onData(listener) { data = () => listener(child.stdout.toString()); },
        onExit(listener) { exit = () => listener({ exitCode: child.status, signal: 0 }); },
        kill() { signals++; },
      };
    };
    const id = 'fast-command';
    await engine.createSession({ agentId: id, command: '/bin/sh', cwd: configDir });
    const session = engine.sessions.get(id);
    assert.strictEqual(session.processIdentity, null);
    await engine.killSession(id);
    assert.strictEqual(signals, 0, 'an already reaped process must never be signalled');
    data();
    exit();
    await session.exitFinalizationPromise;
    assert.strictEqual(session.status, 'exited');
    assert.match(session.output, /early-result/);
    assert.match(session.finalCheckpoint.renderOutput, /early-result/);
    assert.deepStrictEqual(exits.map(event => event.code), [7]);
  } finally {
    nodePty.spawn = spawn;
    await engine.dispose();
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

function checkLinuxCloseGuards() {
  if (process.platform !== 'linux') return;
  for (const reason of ['stop', 'error', 'replaced', 'rebound']) {
    const stream = new PassThrough();
    stream.pause();
    stream.on('error', () => {});
    const pty = {
      fd: -1, // Any attempt to read a stale master also fails this check.
      _socket: stream,
      _boundClose: reason !== 'stop',
      setEncoding: encoding => stream.setEncoding(encoding),
      onData: listener => stream.on('data', listener),
      onExit() {},
    };
    const events = [];
    bindTerminalOutput(pty, data => events.push(data), error => events.push(error));
    stream.write('stale');
    if (reason === 'replaced') pty._socket = null;
    if (reason === 'rebound') pty.fd = -2;
    stream.destroy(reason === 'error' ? new Error('fixture') : undefined);
    assert.ok(stream.destroyed);
    assert.deepStrictEqual(events, [], reason);
  }
}

async function checkBufferedLinuxExit(Engine, pauseReads = false) {
  if (process.platform !== 'linux') return;
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-buffered-pty.'));
  const engine = new Engine({ configDir, exitOnShutdown: false, terminalExitDataFlushMs: 5 });
  const spawn = nodePty.spawn;
  const exits = [];
  const id = 'buffered-command';
  // The first 4095-byte Linux TTY read cuts a multibyte character in two.
  const expected = 'x'.repeat(4094) + '橘' + '花'.repeat(1000) + '\r\nfinal-marker\r\n';
  try {
    if (engine instanceof NativePtyHost) {
      engine.emitSessionEvent = (event, payload) => {
        if (event === 'session-exited') exits.push(payload.code);
      };
    } else {
      engine.on('session-exited', payload => exits.push(payload.code));
    }
    nodePty.spawn = (...args) => {
      const child = spawn(...args);
      // Let the writer finish before libuv can service the first readable event.
      const wait = spawnSync('/bin/sh', [
        '-c', 'while kill -0 "$1" 2>/dev/null; do sleep 0.01; done', 'wait', String(child.pid),
      ], { timeout: 3000 });
      assert.strictEqual(wait.status, 0, 'PTY writer must finish without a reader');
      // Hold back reads through node-pty's post-exit close deadline. In this
      // case the stream is destroyed without emitting its usual end event.
      if (pauseReads) child.pause();
      return child;
    };
    await engine.createSession({
      agentId: id, command: '/bin/sh', cwd: configDir,
      args: ['-c', 'printf "%s" "$1"; exit 42', 'write', expected.replace(/\r/g, '')],
    });
    await waitFor(() => exits.length > 0, 'missing exit for buffered PTY');
    const session = engine.sessions.get(id);
    assert.deepStrictEqual(exits, [42]);
    // Only the native host seeds the output with the initial OSC 7 cwd.
    const output = session.output.replace(/^\x1b\]7;[^\x07]*\x07/, '');
    assert.strictEqual(output.length, expected.length,
      pauseReads ? 'lost output at the paused PTY close deadline' : 'lost the tail of a completed PTY');
    assert.strictEqual(output, expected);
    assert.match(session.finalCheckpoint.renderOutput, /final-marker/);
  } finally {
    nodePty.spawn = spawn;
    await engine.dispose();
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

async function run() {
  if (process.platform === 'win32') {
    console.log('native PTY process ownership test skipped on Windows');
    return;
  }

  await checkReapedBeforeAdmission(NativePtyHost);
  await checkReapedBeforeAdmission(LocalSessionEngine);
  checkLinuxCloseGuards();
  await checkBufferedLinuxExit(NativePtyHost);
  await checkBufferedLinuxExit(LocalSessionEngine);
  await checkBufferedLinuxExit(NativePtyHost, true);
  await checkBufferedLinuxExit(LocalSessionEngine, true);
  checkOwnershipGuards();
  assert.strictEqual(terminalExitCode({ exitCode: 0, signal: 9 }), 137);

  {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-native-pty-descendant.'));
    const pidFile = path.join(configDir, 'descendant.pid');
    const host = new NativePtyHost({ configDir, exitOnShutdown: false });
    let processGroupId = 0;
    try {
      await host.createSession({
        agentId: 'descendant-terminal',
        command: '/bin/sh',
        args: [
          '-c',
          'trap "" TERM; (trap "" HUP TERM; while :; do sleep 60; done) & child=$!; printf "%s" "$child" > "$1"; wait "$child"',
          '--',
          pidFile,
        ],
        cwd: process.cwd(),
        env: process.env,
        cols: 80,
        rows: 24,
        shellIntegrationPrepared: true,
      });
      const session = host.sessions.get('descendant-terminal');
      assert(session?.processIdentity, 'Terminal must publish its exact process-group identity');
      processGroupId = session.processIdentity.processGroupId;
      await waitFor(() => fs.existsSync(pidFile), 'Terminal descendant pid was not published');
      const descendantPid = Number(fs.readFileSync(pidFile, 'utf8'));
      const descendantIdentity = readLiveServerProcessIdentity(descendantPid);
      assert.strictEqual(
        descendantIdentity?.processGroupId,
        processGroupId,
        'the fixture descendant must belong to the Terminal process group',
      );

      await host.killSession('descendant-terminal');
      await waitFor(
        () => readLiveServerProcessIdentity(session.processIdentity.pid) === null,
        'Terminal leader did not exit after killSession',
      );
      assert.strictEqual(
        readLiveServerProcessIdentity(descendantPid),
        null,
        'killing a Terminal must stop every descendant in its owned process group',
      );
    } finally {
      if (processGroupId) {
        try {
          process.kill(-processGroupId, 'SIGKILL');
        } catch {
          // The exact Terminal process group may already have exited.
        }
      }
      await host.dispose().catch(() => {});
      fs.rmSync(configDir, { recursive: true, force: true });
    }
  }

  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-native-pty-ownership.'));
  const host = new NativePtyHost({ configDir, exitOnShutdown: false });
  let terminalPid = 0;
  try {
    await host.createSession({
      agentId: 'hard-stop-terminal',
      command: '/bin/sh',
      args: ['-c', 'while :; do sleep 60; done'],
      cwd: process.cwd(),
      env: process.env,
      cols: 80,
      rows: 24,
      shellIntegrationPrepared: true,
    });

    const session = host.sessions.get('hard-stop-terminal');
    assert(session?.processIdentity, 'creating a Terminal must publish its exact process identity');
    terminalPid = session.processIdentity.pid;

    const stopped = await hardStopConfigProcesses(configDir);
    assert.strictEqual(stopped.refused, 0);
    assert.strictEqual(stopped.stopped, 1, 'hard stop must kill the Config-owned Terminal process group');
    assert.strictEqual(
      readLiveServerProcessIdentity(terminalPid),
      null,
      'hard stop must return only after the Terminal process is gone',
    );
  } finally {
    await host.dispose().catch(() => {});
    if (terminalPid) {
      const identity = readServerProcessIdentity(terminalPid);
      if (identity) {
        try {
          process.kill(-identity.processGroupId, 'SIGKILL');
        } catch {
          // The exact test process may already have exited.
        }
      }
    }
    fs.rmSync(configDir, { recursive: true, force: true });
  }
}

run().then(() => {
  console.log('native PTY process ownership test passed');
}).catch(error => {
  console.error(error);
  process.exit(1);
});
