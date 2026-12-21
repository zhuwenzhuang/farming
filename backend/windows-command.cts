'use strict';

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const WINDOWS_BATCH_EXTENSION_RE = /\.(?:cmd|bat)$/i;
const WINDOWS_EXECUTABLE_EXTENSION_RE = /\.(?:exe|cmd|bat|com)$/i;
const WINDOWS_DEFAULT_PATHEXT = ['.EXE', '.CMD', '.BAT', '.COM'];

interface WindowsCommandInvocation {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

interface TerminateWindowsProcessTreeOptions {
  execFileSync?: typeof execFileSync;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

interface PtyKillable {
  kill(signal?: string): void;
}

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code || '')
    : '';
}

function errorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('status' in error)) return null;
  const status = Number((error as { status?: unknown }).status);
  return Number.isInteger(status) ? status : null;
}

function errorStderr(error: unknown): string {
  if (!error || typeof error !== 'object' || !('stderr' in error)) return '';
  const stderr = (error as { stderr?: unknown }).stderr;
  return Buffer.isBuffer(stderr) ? stderr.toString('utf8') : String(stderr || '');
}

function getEnvKeyCaseInsensitive(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(env, name)) return name;
  const target = name.toLowerCase();
  return Object.keys(env).find(key => key.toLowerCase() === target);
}

function getEnvValueCaseInsensitive(env: NodeJS.ProcessEnv, name: string): string {
  const key = getEnvKeyCaseInsensitive(env, name);
  return key ? String(env[key] || '') : '';
}

function setEnvValueCaseInsensitive(env: NodeJS.ProcessEnv, name: string, value: string): void {
  const existingKey = getEnvKeyCaseInsensitive(env, name);
  if (existingKey && existingKey !== name) {
    delete env[existingKey];
  }
  env[existingKey || name] = value;
}

function windowsSystemRoot(env: NodeJS.ProcessEnv = process.env): string {
  return getEnvValueCaseInsensitive(env, 'SystemRoot')
    || getEnvValueCaseInsensitive(env, 'WINDIR')
    || 'C:\\Windows';
}

function windowsSystemExecutable(
  kind: 'cmd' | 'netstat' | 'powershell' | 'taskkill',
  env: NodeJS.ProcessEnv = process.env,
): string {
  const root = windowsSystemRoot(env);
  if (kind === 'cmd') {
    const comspec = getEnvValueCaseInsensitive(env, 'ComSpec').trim();
    if (comspec) return comspec;
    return path.win32.join(root, 'System32', 'cmd.exe');
  }
  if (kind === 'powershell') {
    return path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  }
  if (kind === 'taskkill') {
    return path.win32.join(root, 'System32', 'taskkill.exe');
  }
  return path.win32.join(root, 'System32', 'netstat.exe');
}

function windowsPathExtensions(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = getEnvValueCaseInsensitive(env, 'PATHEXT');
  const parsed = raw
    .split(';')
    .map(entry => entry.trim().toUpperCase())
    .filter(entry => /^\.[A-Z0-9]+$/.test(entry));
  const preferred = ['.EXE', '.CMD', '.BAT', '.COM'];
  const ordered: string[] = [];
  for (const ext of [...preferred, ...parsed]) {
    if (!ordered.includes(ext)) ordered.push(ext);
  }
  return ordered.length > 0 ? ordered : [...WINDOWS_DEFAULT_PATHEXT];
}

function hasWindowsExecutableExtension(filePath: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const ext = path.extname(String(filePath || '')).toUpperCase();
  if (!ext) return false;
  return windowsPathExtensions(env).includes(ext);
}

function isWindowsBatchExecutable(
  command: string,
  platform: NodeJS.Platform | string = process.platform,
): boolean {
  if (platform !== 'win32') return false;
  const trimmed = String(command || '').trim();
  if (!trimmed) return false;
  if (WINDOWS_BATCH_EXTENSION_RE.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  return lower === 'npm' || lower === 'npx';
}

function quoteWindowsCmdToken(value: string): string {
  const text = String(value);
  if (/[\0\r\n]/.test(text)) {
    throw new Error('Windows batch command arguments cannot contain NUL or newline characters');
  }
  if (text.length === 0) return '""';
  // Follow Win32 CommandLineToArgvW escaping inside double quotes so spaces and
  // cmd.exe metacharacters (& | < > ^ ( ) ;) stay inside one literal argument.
  const escaped = text
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1');
  if (!/[\s"&|<>^()!;=%]/.test(text)) return escaped;
  return `"${escaped}"`;
}

function wrapWindowsBatchCommand(
  command: string,
  args: readonly string[] = [],
  options: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform | string;
  } = {},
): WindowsCommandInvocation {
  const platform = options.platform ?? process.platform;
  if (!isWindowsBatchExecutable(command, platform)) {
    return { command, args: [...args] };
  }
  const normalizedCommand = /^(?:npm|npx)$/i.test(command.trim())
    ? `${command.trim()}.cmd`
    : command;
  const comspec = windowsSystemExecutable('cmd', options.env || process.env);
  const commandLine = [
    quoteWindowsCmdToken(normalizedCommand),
    ...args.map(arg => quoteWindowsCmdToken(String(arg))),
  ].join(' ');
  return {
    command: comspec,
    args: ['/d', '/s', '/c', `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

function normalizeExecutableBasename(
  program: string,
  platform: NodeJS.Platform | string = process.platform,
): string {
  const trimmed = String(program || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  const rawBase = parts[parts.length - 1] || trimmed;
  if (platform === 'win32' || WINDOWS_EXECUTABLE_EXTENSION_RE.test(rawBase)) {
    return rawBase.replace(WINDOWS_EXECUTABLE_EXTENSION_RE, '').toLowerCase();
  }
  return rawBase;
}

function npmGlobalNodeModulesDir(
  prefix: string,
  platform: NodeJS.Platform | string = process.platform,
): string {
  return platform === 'win32'
    ? path.join(prefix, 'node_modules')
    : path.join(prefix, 'lib', 'node_modules');
}

function parseWindowsNetstatListeningPort(
  stdout: string,
  pid: number,
  port: number,
): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isInteger(port) || port <= 0) {
    return false;
  }
  const pidText = String(pid);
  const portSuffix = `:${port}`;
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/^TCP\s+/i.test(line)) continue;
    const fields = line.split(/\s+/);
    if (fields.length < 5) continue;
    const localAddress = fields[1] || '';
    const foreignAddress = fields[2] || '';
    const state = (fields[3] || '').toUpperCase();
    const rowPid = fields[4] || '';
    if (rowPid !== pidText) continue;
    if (!localAddress.endsWith(portSuffix)) continue;
    const isListening = state === 'LISTENING'
      || foreignAddress === '0.0.0.0:0'
      || foreignAddress === '[::]:0';
    if (isListening) return true;
  }
  return false;
}

function windowsProcessOwnsListeningPort(
  pid: number,
  port: number,
  options: {
    execFileSync?: typeof execFileSync;
    env?: NodeJS.ProcessEnv;
  } = {},
): boolean {
  const run = options.execFileSync || execFileSync;
  const netstat = windowsSystemExecutable('netstat', options.env || process.env);
  try {
    const stdout = run(netstat, ['-ano'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return parseWindowsNetstatListeningPort(String(stdout || ''), pid, port);
  } catch {
    return false;
  }
}

function windowsProcessExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ESRCH') return false;
    if (code === 'EPERM' || code === 'EACCES') return true;
    throw error;
  }
}

function terminateWindowsProcessTree(
  pid: number,
  options: TerminateWindowsProcessTreeOptions = {},
): void {
  const processId = Number(pid);
  if (!Number.isSafeInteger(processId) || processId <= 0) {
    throw Object.assign(new Error(`Invalid Windows PID: ${String(pid)}`), { code: 'EINVAL' });
  }
  const run = options.execFileSync || execFileSync;
  const taskkill = windowsSystemExecutable('taskkill', options.env || process.env);
  try {
    run(taskkill, ['/PID', String(processId), '/T', '/F'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: options.timeoutMs ?? 10_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    return;
  } catch (error) {
    const status = errorStatus(error);
    const stderr = errorStderr(error);
    // taskkill exits 128 when the PID (or tree) has already exited.
    if (status === 128 || /not found|no running instance/i.test(stderr)) {
      if (!windowsProcessExists(processId)) {
        throw Object.assign(new Error(`Process ${processId} already exited`), { code: 'ESRCH', cause: error });
      }
    }
    if (/access is denied/i.test(stderr)) {
      throw Object.assign(new Error(`Access denied terminating process tree ${processId}`), { code: 'EPERM', cause: error });
    }
    // If taskkill failed for another reason (e.g. ENOENT), attempt direct kernel termination.
    try {
      process.kill(processId, 'SIGKILL');
    } catch (killError) {
      if (errorCode(killError) === 'ESRCH') {
        throw Object.assign(new Error(`Process ${processId} already exited`), { code: 'ESRCH', cause: killError });
      }
      throw killError;
    }
  }
}

function killPtyProcess(
  ptyProcess: PtyKillable | null | undefined,
  signal: NodeJS.Signals = 'SIGKILL',
  platform: NodeJS.Platform | string = process.platform,
): void {
  if (!ptyProcess) return;
  if (platform === 'win32') {
    // node-pty's WindowsTerminal.kill throws when any signal string is passed.
    ptyProcess.kill();
    return;
  }
  ptyProcess.kill(signal);
}

function isRegularFileSync(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export {
  WINDOWS_BATCH_EXTENSION_RE,
  WINDOWS_EXECUTABLE_EXTENSION_RE,
  getEnvKeyCaseInsensitive,
  getEnvValueCaseInsensitive,
  hasWindowsExecutableExtension,
  isRegularFileSync,
  isWindowsBatchExecutable,
  killPtyProcess,
  normalizeExecutableBasename,
  npmGlobalNodeModulesDir,
  parseWindowsNetstatListeningPort,
  quoteWindowsCmdToken,
  setEnvValueCaseInsensitive,
  terminateWindowsProcessTree,
  windowsPathExtensions,
  windowsProcessOwnsListeningPort,
  windowsSystemExecutable,
  wrapWindowsBatchCommand,
};
export type {
  PtyKillable,
  TerminateWindowsProcessTreeOptions,
  WindowsCommandInvocation,
};
