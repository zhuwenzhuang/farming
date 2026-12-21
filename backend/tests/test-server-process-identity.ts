import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mock } from 'node:test';
const {
  POSIX_SERVER_PROCESS_IDENTITY_FORMAT,
  SERVER_PROCESS_IDENTITY_FORMAT,
  WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
  parseWindowsProcessIdentityOutput,
  readServerProcessIdentity,
  readLiveServerProcessIdentity,
} = require('../server-process-identity.cjs');

const selfIdentity = readServerProcessIdentity(process.pid);
assert.equal(selfIdentity?.pid, process.pid);
assert.equal(selfIdentity?.format, SERVER_PROCESS_IDENTITY_FORMAT);
assert.deepEqual(
  parseWindowsProcessIdentityOutput('4242 2026-12-21T14:35:12.1234567Z\r\n', 4242),
  {
    pid: 4242,
    processGroupId: 4242,
    startedAt: '2026-12-21T14:35:12.1234567Z',
    format: WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
  },
);
assert.equal(parseWindowsProcessIdentityOutput('9999 2026-12-21T14:35:12.1234567Z\n', 4242), null);
assert.equal(parseWindowsProcessIdentityOutput('not-valid', 4242), null);

try {
  if (process.platform === 'win32') {
    const liveSelf = readLiveServerProcessIdentity(process.pid);
    assert.deepEqual(liveSelf, selfIdentity);
    assert.equal(readServerProcessIdentity(999_999_999), null);
  } else {
    for (const state of ['S', 'R+', 'Z', 'Zs', 'X']) {
      mock.method(childProcess, 'execFileSync', () => `731 731 Thu Oct 15 10:00:00 2026 ${state}\n`);
      const identity = readLiveServerProcessIdentity(731);
      assert.equal(readServerProcessIdentity(731)?.pid, 731, 'retain exited leader identity for descendant cleanup');
      if (/^[ZX]/.test(state)) assert.equal(identity, null, `${state} cannot execute or receive a useful signal`);
      else assert.deepEqual(identity, { pid: 731, processGroupId: 731, startedAt: 'Thu Oct 15 10:00:00 2026', format: POSIX_SERVER_PROCESS_IDENTITY_FORMAT });
    }
    mock.method(childProcess, 'execFileSync', () => { throw Object.assign(new Error('missing ps'), { code: 'ENOENT' }); });
    assert.throws(() => readServerProcessIdentity(731), /Install procps.*procps-ng/);
    mock.method(childProcess, 'execFileSync', () => { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }); });
    assert.throws(() => readServerProcessIdentity(731), /permission denied/);
  }
} finally {
  mock.restoreAll();
}
console.log('Server identity distinguishes live and exited processes across POSIX and Windows and fails visibly on unknown ownership');
