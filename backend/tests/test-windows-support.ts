import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  getEnvValueCaseInsensitive,
  isWindowsBatchExecutable,
  killPtyProcess,
  normalizeExecutableBasename,
  npmGlobalNodeModulesDir,
  parseWindowsNetstatListeningPort,
  quoteWindowsCmdToken,
  setEnvValueCaseInsensitive,
  windowsProcessOwnsListeningPort,
  wrapWindowsBatchCommand,
} from '../windows-command.cjs';
import {
  listAvailableAgentsAsync,
  resolveAgentExecutable,
} from '../executable-discovery.cjs';
import {
  WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
  parseWindowsProcessIdentityOutput,
  readServerProcessIdentity,
} from '../server-process-identity.cjs';
import { killOwnedProcessGroup } from '../config-process-ownership.cjs';
import {
  CLI_AGENTS,
  getAgentSpec,
  parseCommand,
  resolveLaunchCommand,
} from '../cli-agents.cjs';
import {
  applyShellBusyIntegration,
  cleanupShellBusyIntegration,
  parseShellBusyMarkers,
  shellNameForCommand,
} from '../shell-busy-integration.cjs';
import { agentKindForCommand, providerIdForCommand } from '../../src/components/code/agent-kind';
import { projectFilesWorkspaceId, normalizeProjectWorkspaces } from '../../src/lib/project-workspaces';
import { basename as uiBasename, projectNameForWorkspace } from '../../src/components/code/model';
import {
  relativePathInsideWorkspace,
  terminalTargetFilePath,
  terminalTargetGlobalFilePath,
  workspaceHomeRoot,
} from '../../src/components/code/workspace-file-view';
import {
  hasQualifiedTranscriptFileReference,
  transcriptFileTargetFromText,
} from '../../src/lib/transcript-file-links';

async function testCrossPlatformWindowsContracts() {
  // 1. Process identity parsing (Windows ISO-8601 100ns UTC StartTime)
  assert.deepEqual(
    parseWindowsProcessIdentityOutput('1234 2026-12-21T14:35:12.1234567Z\r\n', 1234),
    {
      pid: 1234,
      processGroupId: 1234,
      startedAt: '2026-12-21T14:35:12.1234567Z',
      format: WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT,
    },
  );
  assert.equal(parseWindowsProcessIdentityOutput('1235 2026-12-21T14:35:12.1234567Z\n', 1234), null);
  assert.equal(parseWindowsProcessIdentityOutput('', 1234), null);

  // 2. netstat -ano listening port verification (IPv4 + IPv6 + non-listening rejection)
  const netstatSample = [
    '',
    'Active Connections',
    '',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:6694           0.0.0.0:0              LISTENING       4100',
    '  TCP    127.0.0.1:66940        0.0.0.0:0              LISTENING       4200',
    '  TCP    127.0.0.1:6694         127.0.0.1:53211        ESTABLISHED     4300',
    '  TCP    [::1]:8080             [::]:0                 LISTENING       4400',
    '  UDP    0.0.0.0:6694           *:*                                    4500',
  ].join('\r\n');
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 4100, 6694), true);
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 4400, 8080), true);
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 4200, 6694), false, 'must not match port prefix');
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 4300, 6694), false, 'ESTABLISHED is not LISTENING');
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 4500, 6694), false, 'UDP is not TCP');
  assert.equal(parseWindowsNetstatListeningPort(netstatSample, 9999, 6694), false);

  // 3. Windows batch (.cmd/.bat/npm/npx) wrapping and cmd.exe quoting
  assert.equal(isWindowsBatchExecutable('C:\\Program Files\\nodejs\\npm.cmd', 'win32'), true);
  assert.equal(isWindowsBatchExecutable('codex.BAT', 'win32'), true);
  assert.equal(isWindowsBatchExecutable('npm', 'win32'), true);
  assert.equal(isWindowsBatchExecutable('codex.exe', 'win32'), false);
  assert.equal(isWindowsBatchExecutable('npm.cmd', 'linux'), false);

  assert.equal(quoteWindowsCmdToken('plain'), 'plain');
  assert.equal(quoteWindowsCmdToken(''), '""');
  assert.equal(quoteWindowsCmdToken('a b&c'), '"a b&c"');
  assert.equal(quoteWindowsCmdToken('say "hi"'), '"say \\"hi\\""');
  assert.throws(() => quoteWindowsCmdToken('bad\nline'), /NUL or newline/);

  const wrapped = wrapWindowsBatchCommand('C:\\Program Files\\nodejs\\npm.cmd', ['install', '--prefix', 'C:\\My Dir'], {
    platform: 'win32',
    env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
  });
  assert.equal(wrapped.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(wrapped.windowsVerbatimArguments, true);
  assert.deepEqual(wrapped.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(
    wrapped.args[3],
    '""C:\\Program Files\\nodejs\\npm.cmd" install --prefix "C:\\My Dir""',
  );

  const passthrough = wrapWindowsBatchCommand('C:\\Tools\\codex.exe', ['--version'], { platform: 'win32' });
  assert.equal(passthrough.command, 'C:\\Tools\\codex.exe');
  assert.equal(passthrough.windowsVerbatimArguments, undefined);

  // 4. Executable basename normalization, CLI agent specs, and Windows command parsing
  assert.equal(normalizeExecutableBasename('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'win32'), 'pwsh');
  assert.equal(normalizeExecutableBasename('C:\\Users\\Alice\\AppData\\Roaming\\npm\\codex.CMD', 'win32'), 'codex');
  assert.equal(normalizeExecutableBasename('/usr/local/bin/claude', 'darwin'), 'claude');

  assert.deepEqual(
    parseCommand('C:\\Users\\Alice\\codex.cmd --model gpt-5', 'win32'),
    ['C:\\Users\\Alice\\codex.cmd', '--model', 'gpt-5'],
  );
  assert.deepEqual(
    parseCommand('"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo', 'win32'),
    ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', '-NoLogo'],
  );
  assert.deepEqual(
    parseCommand("printf '%s' 'a\\b' 'it'\\''s'", 'win32'),
    ['printf', '%s', 'a\\b', "it's"],
  );

  const shellNames = CLI_AGENTS.filter(agent => agent.category === 'other').map(agent => agent.name);
  assert(shellNames.includes('pwsh'), 'pwsh shell spec should be registered');
  assert(shellNames.includes('powershell'), 'powershell shell spec should be registered');
  assert(shellNames.includes('cmd'), 'cmd shell spec should be registered');
  assert.equal(getAgentSpec('pwsh.exe')?.name, 'pwsh');
  assert.equal(getAgentSpec('powershell.exe')?.name, 'powershell');
  assert.equal(getAgentSpec('cmd.exe')?.name, 'cmd');
  assert.equal(resolveLaunchCommand('codex.cmd --version').spec?.name, 'codex');

  // 5. PTY kill safety (never pass a signal string to node-pty on Windows)
  const receivedSignals: Array<string | undefined> = [];
  const fakePty = {
    kill(signal?: string) {
      receivedSignals.push(signal);
    },
  };
  killPtyProcess(fakePty, 'SIGKILL', 'win32');
  killPtyProcess(fakePty, 'SIGKILL', 'darwin');
  assert.deepEqual(receivedSignals, [undefined, 'SIGKILL']);

  // 6. Global npm prefix node_modules layout
  assert.equal(npmGlobalNodeModulesDir('C:\\staging', 'win32'), path.join('C:\\staging', 'node_modules'));
  assert.equal(npmGlobalNodeModulesDir('/tmp/staging', 'linux'), path.join('/tmp/staging', 'lib', 'node_modules'));

  // 7. PowerShell shell integration & Windows OSC 7 CWD decoding
  assert.equal(shellNameForCommand('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'), 'powershell');
  assert.equal(shellNameForCommand('pwsh.exe'), 'pwsh');
  const integrated = applyShellBusyIntegration({
    command: 'pwsh.exe',
    args: [],
    category: 'other',
    env: { FARMING_SHELL_CONTROLLED_PROMPT: '1' },
  });
  try {
    assert(integrated.shellBusyIntegration?.tempDir, 'PowerShell integration should create temp init dir');
    assert(integrated.args.includes('-NoExit'));
    assert(integrated.args.includes('-NoProfile'));
    assert(integrated.args.includes('-File'));
    const scriptFile = integrated.args[integrated.args.indexOf('-File') + 1];
    assert(fs.existsSync(scriptFile), 'PowerShell init script should exist');
    const scriptText = fs.readFileSync(scriptFile, 'utf8');
    assert(scriptText.includes('FarmingShellStatus=finish'));
    assert(scriptText.includes('FarmingShellBusy=idle'));
  } finally {
    cleanupShellBusyIntegration(integrated.shellBusyIntegration);
  }
  const parsedOsc = parseShellBusyMarkers(
    '\x1b]133;FarmingShellStatus=finish;exit=0\x07\x1b]7;file://WORKSTATION/C:/Users/Alice/repo\x07\x1b]133;FarmingShellBusy=idle\x07PS C:\\Users\\Alice\\repo> ',
    true,
  );
  assert.equal(parsedOsc.terminalBusy, false);
  assert.equal(parsedOsc.lastExitCode, 0);
  assert.equal(parsedOsc.cwd, 'C:/Users/Alice/repo');

  // 8. Frontend Windows path & shell helpers
  assert.equal(agentKindForCommand('C:\\Program Files\\PowerShell\\7\\pwsh.exe'), 'shell');
  assert.equal(agentKindForCommand('powershell.exe'), 'shell');
  assert.equal(agentKindForCommand('cmd.exe'), 'shell');
  assert.equal(agentKindForCommand('C:\\Users\\Alice\\codex.cmd'), 'codex');
  assert.equal(providerIdForCommand('C:\\Users\\Alice\\claude.exe'), 'claude');

  assert.equal(uiBasename('C:\\Users\\Alice\\my-repo\\'), 'my-repo');
  assert.equal(projectNameForWorkspace('C:\\Users\\Alice\\my-repo'), 'my-repo');
  assert.equal(projectNameForWorkspace('C:\\'), 'C:\\');
  assert.deepEqual(
    normalizeProjectWorkspaces(['C:\\Users\\Alice\\repo\\', 'C:\\']),
    ['C:\\Users\\Alice\\repo', 'C:\\'],
  );
  assert(projectFilesWorkspaceId('C:\\Users\\Alice\\repo').startsWith('wroot_'));

  assert.equal(workspaceHomeRoot('C:\\Users\\Alice\\repo'), 'C:/Users/Alice');
  assert.equal(
    relativePathInsideWorkspace('c:\\users\\alice\\repo\\src\\index.ts', 'C:\\Users\\Alice\\repo'),
    'src/index.ts',
  );
  assert.equal(
    terminalTargetFilePath('C:\\Users\\Alice\\repo\\src\\app.ts', 'C:\\Users\\Alice\\repo'),
    'src/app.ts',
  );
  assert.equal(
    terminalTargetGlobalFilePath('C:\\Temp\\notes.md'),
    'C:/Temp/notes.md',
  );
  assert.equal(hasQualifiedTranscriptFileReference('C:\\Users\\Alice\\repo\\src\\app.ts:12'), true);
  const linkTarget = transcriptFileTargetFromText('C:\\Users\\Alice\\repo\\src\\app.ts:12', 'C:\\Users\\Alice\\repo');
  assert.equal(linkTarget?.filePath, 'src/app.ts');
  assert.equal(linkTarget?.target.lineNumber, 12);
}

async function testLiveWindowsOperatingSystem() {
  if (process.platform !== 'win32') return;

  // Live 1: Process identity for current process & dead PID
  const selfIdentity = readServerProcessIdentity(process.pid);
  assert(selfIdentity, 'Windows readServerProcessIdentity must resolve current process');
  assert.equal(selfIdentity.pid, process.pid);
  assert.equal(selfIdentity.processGroupId, process.pid);
  assert.equal(selfIdentity.format, WINDOWS_SERVER_PROCESS_IDENTITY_FORMAT);
  assert.equal(readServerProcessIdentity(999_999_999), null);

  // Live 2: TCP listening port ownership via netstat -ano
  const server = net.createServer();
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      assert(address && typeof address === 'object');
      resolve(address.port);
    });
  });
  try {
    assert.equal(windowsProcessOwnsListeningPort(process.pid, port), true);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  assert.equal(windowsProcessOwnsListeningPort(process.pid, port), false);

  // Live 3: Batch .cmd execution with spaces in path and cmd metacharacters in args
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'farming win batch '));
  try {
    const jsPath = path.join(tempDir, 'echo args.cjs');
    const cmdPath = path.join(tempDir, 'run tool.cmd');
    fs.writeFileSync(jsPath, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
    fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`);
    const invocation = wrapWindowsBatchCommand(cmdPath, ['hello world', 'a&b', 'quote"test']);
    const batchResult = spawnSync(invocation.command, invocation.args, {
      encoding: 'utf8',
      windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    });
    assert.equal(batchResult.error, undefined);
    assert.equal(batchResult.status, 0, String(batchResult.stderr || ''));
    const stdout = String(batchResult.stdout || '').trim();
    assert.deepEqual(JSON.parse(stdout), ['hello world', 'a&b', 'quote"test']);

    // Live 4: Process tree hard stop kills both parent and grandchild
    const childPidFile = path.join(tempDir, 'grandchild.pid');
    const parentScript = [
      'const fs = require("fs");',
      'const { spawn } = require("child_process");',
      'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
      `fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));`,
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const parent = spawn(process.execPath, ['-e', parentScript], {
      stdio: 'ignore',
      windowsHide: true,
    });
    assert(parent.pid, 'parent process must have a PID');
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(childPidFile) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert(fs.existsSync(childPidFile), 'grandchild PID file must be written');
    const grandchildPid = Number(fs.readFileSync(childPidFile, 'utf8').trim());
    assert(grandchildPid > 0, 'grandchild PID must be positive');

    const parentIdentity = readServerProcessIdentity(parent.pid);
    assert(parentIdentity, 'parent identity must be readable');
    const killResult = await killOwnedProcessGroup(parentIdentity);
    assert.equal(killResult.killed, true, 'killOwnedProcessGroup must kill Windows process tree');

    const exitDeadline = Date.now() + 5_000;
    while (Date.now() < exitDeadline) {
      const parentAlive = readServerProcessIdentity(parent.pid) !== null;
      const grandchildAlive = readServerProcessIdentity(grandchildPid) !== null;
      if (!parentAlive && !grandchildAlive) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(readServerProcessIdentity(parent.pid), null, 'parent process must exit');
    assert.equal(readServerProcessIdentity(grandchildPid), null, 'grandchild process must exit');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  // Live 5: Windows executable discovery finds built-in shells and preserves case-insensitive PATH
  const sampleEnv: NodeJS.ProcessEnv = { Path: 'C:\\Windows\\System32' };
  assert.equal(getEnvValueCaseInsensitive(sampleEnv, 'PATH'), 'C:\\Windows\\System32');
  setEnvValueCaseInsensitive(sampleEnv, 'PATH', 'C:\\Custom;C:\\Windows\\System32');
  assert.equal(getEnvValueCaseInsensitive(sampleEnv, 'PATH'), 'C:\\Custom;C:\\Windows\\System32');
  assert.equal(Object.keys(sampleEnv).filter(key => key.toLowerCase() === 'path').length, 1);

  const cmdPathResolved = resolveAgentExecutable('cmd');
  const powershellPathResolved = resolveAgentExecutable('powershell');
  assert(cmdPathResolved.toLowerCase().endsWith('cmd.exe'), `expected cmd.exe, got ${cmdPathResolved}`);
  assert(
    powershellPathResolved.toLowerCase().endsWith('powershell.exe'),
    `expected powershell.exe, got ${powershellPathResolved}`,
  );
  const available = await listAvailableAgentsAsync();
  const availableNames = available.map(agent => agent.name);
  assert(availableNames.includes('cmd'), `expected cmd in available agents, got ${JSON.stringify(availableNames)}`);
  assert(
    availableNames.includes('powershell') || availableNames.includes('pwsh'),
    `expected powershell/pwsh in available agents, got ${JSON.stringify(availableNames)}`,
  );
}

async function main() {
  await testCrossPlatformWindowsContracts();
  await testLiveWindowsOperatingSystem();
  console.log(`✓ Windows platform support contracts passed (${process.platform})`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
