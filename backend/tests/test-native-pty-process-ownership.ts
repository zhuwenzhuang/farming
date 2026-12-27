const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { hardStopConfigProcesses, registerTerminalProcessGroup } = require('../config-process-ownership.cjs');
const { NativePtyHost } = require('../native-pty-host.cjs');
const { LocalSessionEngine, terminalExitCode } = require('../local-session-engine.cjs');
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

async function run() {
  if (process.platform === 'win32') {
    console.log('native PTY process ownership test skipped on Windows');
    return;
  }

  await checkReapedBeforeAdmission(NativePtyHost);
  await checkReapedBeforeAdmission(LocalSessionEngine);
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
