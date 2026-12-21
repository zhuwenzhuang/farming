'use strict';

import { execFileSync } from 'child_process';
import * as path from 'path';

function windowsPowerShellExecutable(): string {
  const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows';
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

const POSIX_SERVER_PROCESS_IDENTITY_FORMAT = 'ps-lstart-c-utc-v1';
const WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT = 'win32-start-utc-v1';
const SERVER_PROCESS_IDENTITY_FORMAT = process.platform === 'win32'
  ? WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT
  : POSIX_SERVER_PROCESS_IDENTITY_FORMAT;

type ServerProcessIdentityFormat =
  | typeof POSIX_SERVER_PROCESS_IDENTITY_FORMAT
  | typeof WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT;

interface ServerProcessIdentity {
  pid: number;
  processGroupId: number;
  startedAt: string;
  format: ServerProcessIdentityFormat;
}

interface ExpectedServerProcessIdentity {
  pid?: unknown;
  processGroupId?: unknown;
  startedAt?: unknown;
}

let cachedSelfWindowsIdentity: { pid: number; identity: ServerProcessIdentity } | null = null;

function processLookupError(error: unknown): error is { status?: unknown; code?: unknown } {
  return typeof error === 'object' && error !== null;
}

function parseWindowsProcessIdentityOutput(
  stdout: string,
  expectedPid: number,
): ServerProcessIdentity | null {
  const match = String(stdout || '').trim().match(/^(\d+)\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)$/);
  if (!match || Number(match[1]) !== expectedPid) return null;
  return {
    pid: expectedPid,
    processGroupId: expectedPid,
    startedAt: match[2],
    format: WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
  };
}

function readWindowsProcessIdentity(processId: number): ServerProcessIdentity | null {
  if (processId === process.pid && cachedSelfWindowsIdentity?.pid === process.pid) {
    return cachedSelfWindowsIdentity.identity;
  }
  try {
    process.kill(processId, 0);
  } catch (error) {
    if (processLookupError(error) && error.code === 'ESRCH') return null;
    if (processLookupError(error) && (error.code === 'EPERM' || error.code === 'EACCES')) {
      return null;
    }
    throw error;
  }
  const script = [
    `try {`,
    `  $p = [System.Diagnostics.Process]::GetProcessById(${processId});`,
    `  if ($p.HasExited) { exit 1 }`,
    `  Write-Output ($p.Id.ToString() + ' ' + $p.StartTime.ToUniversalTime().ToString('o'))`,
    `} catch [System.ArgumentException] { exit 1 }`,
    `catch [System.InvalidOperationException] { exit 1 }`,
    `catch [System.ComponentModel.Win32Exception] { exit 2 }`,
  ].join(' ');
  const powershell = windowsPowerShellExecutable();
  let stdout: string;
  try {
    stdout = execFileSync(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', script],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15_000,
        maxBuffer: 16_384,
        windowsHide: true,
      },
    );
  } catch (error) {
    if (processLookupError(error) && (error.status === 1 || error.status === 2 || error.code === 'ESRCH')) {
      return null;
    }
    if (processLookupError(error) && error.code === 'ENOENT') {
      throw new Error(
        'Farming requires Windows PowerShell (powershell.exe) to verify process ownership.',
        { cause: error },
      );
    }
    throw error;
  }
  const identity = parseWindowsProcessIdentityOutput(stdout, processId);
  if (identity && processId === process.pid) {
    cachedSelfWindowsIdentity = { pid: process.pid, identity };
  }
  return identity;
}

function readProcessIdentity(pid: unknown, includeExited: boolean): ServerProcessIdentity | null {
  const processId = Number(pid);
  if (!Number.isSafeInteger(processId) || processId <= 0) return null;
  if (process.platform === 'win32') {
    return readWindowsProcessIdentity(processId);
  }
  let stdout;
  try {
    stdout = execFileSync(
      '/bin/ps',
      ['-p', String(processId), '-o', 'pid=', '-o', 'pgid=', '-o', 'lstart=', '-o', 'stat='],
      {
        encoding: 'utf8',
        timeout: 1_000,
        maxBuffer: 16_384,
        env: { ...process.env, LANG: 'C', LC_ALL: 'C', TZ: 'UTC' },
      },
    );
  } catch (error) {
    if (processLookupError(error) && (error.status === 1 || error.code === 'ESRCH')) return null;
    if (processLookupError(error) && error.code === 'ENOENT') {
      throw new Error('Farming requires /bin/ps to verify process ownership. Install procps (Debian/Ubuntu) or procps-ng (RHEL/Rocky/CentOS), then retry.', { cause: error });
    }
    throw error;
  }
  const match = String(stdout || '').trim().match(/^(\d+)\s+(\d+)\s+(.+?)\s+(\S+)$/);
  if (!match || Number(match[1]) !== processId) return null;
  if (!includeExited && /^[ZXx]/.test(match[4])) return null;
  return {
    pid: processId,
    processGroupId: Number(match[2]),
    startedAt: match[3].trim(),
    format: POSIX_SERVER_PROCESS_IDENTITY_FORMAT,
  };
}

// Group cleanup still needs an exited leader's identity to prove ownership of
// live descendants. Server liveness is a separate observation of the same ps row.
function readServerProcessIdentity(pid: unknown): ServerProcessIdentity | null {
  return readProcessIdentity(pid, true);
}

function readLiveServerProcessIdentity(pid: unknown): ServerProcessIdentity | null {
  return readProcessIdentity(pid, false);
}

function matchingProcessIdentity(
  expected: ExpectedServerProcessIdentity | null | undefined,
  current: ServerProcessIdentity | null | undefined,
): boolean {
  return Boolean(
    current
    && current.pid === Number(expected?.pid)
    && current.processGroupId === Number(expected?.processGroupId)
    && current.startedAt === String(expected?.startedAt || '')
  );
}

export {
  POSIX_SERVER_PROCESS_IDENTITY_FORMAT,
  SERVER_PROCESS_IDENTITY_FORMAT,
  WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
  matchingProcessIdentity,
  parseWindowsProcessIdentityOutput,
  readServerProcessIdentity,
  readLiveServerProcessIdentity,
};
export type {
  ExpectedServerProcessIdentity,
  ServerProcessIdentity,
  ServerProcessIdentityFormat,
};
