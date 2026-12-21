#!/usr/bin/env -S npx tsx
/**
 * End-to-end Windows acceptance smoke:
 * 1. CLI daemon start -> status -> HTTP API -> exact stop & port release
 * 2. Native PTY Host over Windows Named Pipe + real ConPTY PowerShell & cmd sessions
 * 3. ACP Runtime Host over Windows Named Pipe + fake ACP agent prompt turn
 * 4. Managed ripgrep (rg.exe) workspace file & content search + Git changes
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const projectRoot = path.resolve(__dirname, '..');
const cliEntry = path.join(projectRoot, 'bin', 'farming');

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address !== 'object') {
        server.close(() => reject(new Error('Could not resolve ephemeral port')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

function runCli(args: string[], env: NodeJS.ProcessEnv): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cliEntry, ...args], {
    cwd: projectRoot,
    env,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return {
    status: result.status ?? 1,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

async function smokeDaemonLifecycle(configDir: string) {
  const port = await findFreePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    FARMING_CONFIG_DIR: configDir,
    FARMING_SKIP_RUNTIME_PREPARE: '1',
    FARMING_TELEMETRY_DISABLED: '1',
    FARMING_DISABLE_AUTH: '1',
  };

  console.log(`[windows-smoke] 1/4 CLI daemon lifecycle on port ${port}...`);
  const start = runCli(['daemon', '--port', String(port), '--config-dir', configDir, '--no-auth'], env);
  assert.equal(start.status, 0, `farming daemon failed:\nSTDOUT:\n${start.stdout}\nSTDERR:\n${start.stderr}`);

  try {
    const status = runCli(['status', '--config-dir', configDir], env);
    assert.equal(status.status, 0, `farming status failed:\n${status.stdout}\n${status.stderr}`);
    assert.match(status.stdout, /Farming is running \(PID \d+\)/);

    const authResponse = await fetch(`http://127.0.0.1:${port}/farming/api/auth/status`);
    assert.equal(authResponse.status, 200);
    const authJson = await authResponse.json() as { accessMode?: string; authRequired?: boolean };
    assert.equal(authJson.accessMode, 'owner');
    assert.equal(authJson.authRequired, false);

    const executablesResponse = await fetch(`http://127.0.0.1:${port}/farming/api/executables`);
    assert.equal(executablesResponse.status, 200);
    const executablesJson = await executablesResponse.json() as { agents?: Array<{ name?: string; installed?: boolean }> };
    const installedNames = (executablesJson.agents || [])
      .filter(item => item.installed !== false)
      .map(item => item.name);
    if (process.platform === 'win32') {
      assert(
        installedNames.includes('powershell') || installedNames.includes('pwsh') || installedNames.includes('cmd'),
        `expected Windows shells in /api/executables, got: ${JSON.stringify(installedNames)} `
        + `(SHELL=${JSON.stringify(process.env.SHELL || '')}, PATH_LEN=${String(process.env.PATH || '').length})`,
      );
    } else {
      assert(
        installedNames.includes('bash') || installedNames.includes('zsh') || installedNames.includes('sh'),
        `expected POSIX shells in /api/executables, got: ${JSON.stringify(installedNames)}`,
      );
    }
  } finally {
    const stop = runCli(['stop', '--config-dir', configDir], env);
    assert.equal(stop.status, 0, `farming stop failed:\n${stop.stdout}\n${stop.stderr}`);
  }

  const afterStop = runCli(['status', '--config-dir', configDir], env);
  assert.equal(afterStop.status, 0);
  assert.match(afterStop.stdout, /Farming is not running/);
  console.log('[windows-smoke]   ✓ CLI daemon start/status/HTTP/stop passed');
}

async function runPtyShellCheck(
  client: {
    on(event: string, listener: (payload: { sessionId?: string; data?: string }) => void): void;
    off(event: string, listener: (payload: { sessionId?: string; data?: string }) => void): void;
    request<T = unknown>(method: string, params: Record<string, unknown>): Promise<T>;
  },
  sessionId: string,
  command: string,
  workspaceDir: string,
  marker: string,
) {
  const outputs: string[] = [];
  const onOutput = (event: { sessionId?: string; data?: string }) => {
    if (event?.sessionId === sessionId && event.data) outputs.push(event.data);
  };
  client.on('session-output', onOutput);
  try {
    await client.request('createSession', {
      options: {
        agentId: sessionId,
        command,
        args: [],
        category: 'other',
        cwd: workspaceDir,
        cols: 100,
        rows: 30,
        env: { ...process.env, FARMING_SHELL_CONTROLLED_PROMPT: '1' },
      },
    });

    await client.request('sendInput', {
      sessionId,
      input: `echo ${marker}\r`,
    });

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (outputs.join('').includes(marker)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(
      outputs.join('').includes(marker),
      `PTY (${command}) output did not contain ${marker}; captured:\n${outputs.join('').slice(-600)}`,
    );

    await client.request('resizeSession', {
      sessionId,
      cols: 120,
      rows: 36,
    });

    await client.request('killSession', { sessionId });
  } finally {
    client.off('session-output', onOutput);
  }
}

async function smokeNativePtyConPty(configDir: string, workspaceDir: string) {
  console.log('[windows-smoke] 2/4 Native PTY Host + ConPTY PowerShell/cmd...');
  fs.mkdirSync(configDir, { recursive: true });
  const { NativePtyHostClient } = require(path.join(projectRoot, 'backend', 'native-pty-host-client.cjs'));
  const { hardStopConfigProcesses } = require(path.join(projectRoot, 'backend', 'config-process-ownership.cjs'));

  const client = new NativePtyHostClient({
    configDir,
    preserveHostOnDisconnect: false,
  });
  try {
    await client.ensureConnected();
    if (process.platform === 'win32') {
      await runPtyShellCheck(client, 'win-smoke-powershell', 'powershell.exe', workspaceDir, 'FARMING_CONPTY_PS_OK');
      await runPtyShellCheck(client, 'win-smoke-cmd', 'cmd.exe', workspaceDir, 'FARMING_CONPTY_CMD_OK');
    } else {
      await runPtyShellCheck(client, 'posix-smoke-shell', 'bash', workspaceDir, 'FARMING_PTY_POSIX_OK');
    }
  } finally {
    client.disconnect();
    await hardStopConfigProcesses(configDir);
  }
  console.log('[windows-smoke]   ✓ Native PTY Host + ConPTY passed');
}

async function smokeAcpRuntimeHost(configDir: string, workspaceDir: string) {
  console.log('[windows-smoke] 3/4 ACP Runtime Host over Named Pipe...');
  fs.mkdirSync(configDir, { recursive: true });
  const { AcpRuntimeHostClient } = require(path.join(projectRoot, 'backend', 'acp-runtime-host-client.cjs'));
  const { promptContentHash } = require(path.join(projectRoot, 'backend', 'acp-runtime-host-service.cjs'));
  const { hardStopConfigProcesses } = require(path.join(projectRoot, 'backend', 'config-process-ownership.cjs'));

  const previousFake = process.env.FARMING_E2E_FAKE_ACP_AGENT;
  process.env.FARMING_E2E_FAKE_ACP_AGENT = '1';
  const client = new AcpRuntimeHostClient({ configDir });
  try {
    await client.ensureConnected();
    const ping = await client.request('ping', {}) as { pid?: number };
    assert(Number(ping?.pid) > 0, 'ACP runtime host ping must return a PID');

    const prepared = await client.request('prepareAgent', {
      options: {
        agentId: 'win-smoke-acp',
        provider: 'codex',
        cwd: workspaceDir,
        capabilityRuntimeEpoch: 'win-smoke-binding',
        approvalMode: 'full',
      },
    }) as { sessionId?: string };
    assert(prepared?.sessionId, 'ACP prepareAgent must return a sessionId');

    const prompt = [{ type: 'text', text: 'Ping from Windows acceptance smoke' }];
    const turn = await client.request('submitPrompt', {
      agentId: 'win-smoke-acp',
      bindingEpoch: 'win-smoke-binding',
      clientPromptId: 'win-smoke-prompt-1',
      contentHash: promptContentHash(prompt),
      prompt,
    }, { timeoutMs: 30_000 }) as { stopReason?: string };
    assert.equal(turn?.stopReason, 'end_turn', `expected ACP turn end_turn, got ${JSON.stringify(turn)}`);

    const transcript = await client.request('getTranscriptSessionForRead', {
      agentId: 'win-smoke-acp',
      options: { maxTurns: 3 },
    }) as { sessionId?: string; entries?: Array<{ role?: string }> };
    assert.equal(transcript?.sessionId, prepared.sessionId);
    assert(
      (transcript.entries || []).some(entry => entry.role === 'assistant'),
      'expected assistant entry in ACP transcript',
    );

    await client.request('closeSession', { agentId: 'win-smoke-acp' });
  } finally {
    if (previousFake === undefined) delete process.env.FARMING_E2E_FAKE_ACP_AGENT;
    else process.env.FARMING_E2E_FAKE_ACP_AGENT = previousFake;
    client.disconnect();
    await hardStopConfigProcesses(configDir);
  }
  console.log('[windows-smoke]   ✓ ACP Runtime Host passed');
}

async function smokeWorkspaceAndRipgrep(workspaceDir: string) {
  console.log('[windows-smoke] 4/4 Managed ripgrep + WorkspaceFileService + Git...');
  const { WorkspaceFileService } = require(path.join(projectRoot, 'backend', 'workspace-file-service.cjs'));
  const { assertManagedRipgrep } = require(path.join(projectRoot, 'backend', 'ripgrep-runtime.cjs'));

  const rgExecutable = assertManagedRipgrep();
  assert(fs.existsSync(rgExecutable), `managed ripgrep missing: ${rgExecutable}`);

  const nestedDir = path.join(workspaceDir, 'src', 'feature');
  fs.mkdirSync(nestedDir, { recursive: true });
  const greetingFile = path.join(nestedDir, 'greeting.ts');
  fs.writeFileSync(greetingFile, 'export const message = "WINDOWS_RIPGREP_MARKER";\n');

  execFileSync('git', ['init', '-q'], { cwd: workspaceDir, windowsHide: true });
  execFileSync('git', ['config', 'user.name', 'Windows Smoke'], { cwd: workspaceDir, windowsHide: true });
  execFileSync('git', ['config', 'user.email', 'smoke@example.com'], { cwd: workspaceDir, windowsHide: true });
  execFileSync('git', ['add', '.'], { cwd: workspaceDir, windowsHide: true });
  execFileSync('git', ['commit', '-q', '-m', 'Initial commit'], { cwd: workspaceDir, windowsHide: true });

  const service = new WorkspaceFileService({ rgPath: rgExecutable });
  try {
    const fileSearch = await service.search(workspaceDir, 'greeting.ts', {
      scope: 'file-path',
    }) as { matches?: Array<{ path: string }> };
    const filePaths = (fileSearch.matches || []).map(item => item.path);
    assert(
      filePaths.includes('src/feature/greeting.ts'),
      `expected POSIX-normalized relative path src/feature/greeting.ts, got: ${JSON.stringify(filePaths)}`,
    );

    const contentSearch = await service.search(workspaceDir, 'WINDOWS_RIPGREP_MARKER', {
      scope: 'content',
    }) as { matches?: Array<{ path: string }> };
    const matchPaths = (contentSearch.matches || []).map(item => item.path);
    assert(
      matchPaths.includes('src/feature/greeting.ts'),
      `expected content match in src/feature/greeting.ts, got: ${JSON.stringify(matchPaths)}`,
    );

    fs.appendFileSync(greetingFile, 'export const updated = true;\n');
    const changes = await service.changes(workspaceDir) as { items?: Array<{ path: string }> };
    const changedPaths = (changes.items || []).map(item => item.path);
    assert(
      changedPaths.includes('src/feature/greeting.ts'),
      `expected git change for src/feature/greeting.ts, got: ${JSON.stringify(changedPaths)}`,
    );
  } finally {
    await service.dispose();
  }
  console.log('[windows-smoke]   ✓ Managed ripgrep + WorkspaceFileService + Git passed');
}

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'farming-win-smoke-'));
  const configDir = path.join(tempRoot, 'config');
  const workspaceDir = path.join(tempRoot, 'workspace');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });
  try {
    await smokeDaemonLifecycle(configDir);
    await smokeNativePtyConPty(path.join(tempRoot, 'pty-config'), workspaceDir);
    await smokeAcpRuntimeHost(path.join(tempRoot, 'acp-config'), workspaceDir);
    await smokeWorkspaceAndRipgrep(workspaceDir);
    console.log('✓ All Windows end-to-end smoke checks passed');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
