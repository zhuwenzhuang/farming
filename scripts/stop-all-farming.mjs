#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const args = process.argv.slice(2);

if (process.platform !== 'win32') {
  const result = spawnSync('bash', [path.join(__dirname, 'stop-all-farming.sh'), ...args], {
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

const dryRun = args.includes('--dry-run');
if (args.includes('-h') || args.includes('--help')) {
  console.log([
    'Usage: node scripts/stop-all-farming.mjs [--dry-run]',
    '',
    'Directly kills every selected Farming process owned by the current user without deleting',
    'configuration or session data. Run --dry-run first to inspect the targets.',
  ].join('\n'));
  process.exit(0);
}

const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
const powershell = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const taskkill = path.win32.join(systemRoot, 'System32', 'taskkill.exe');

function discoverWindowsFarmingProcesses() {
  const script = [
    '$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name;',
    '$rows = Get-CimInstance Win32_Process | ForEach-Object {',
    '  $cmd = [string]$_.CommandLine;',
    '  if (-not $cmd) { return }',
    '  $match = ($cmd -match "backend[\\\\/]farming-app-cli\\.cjs") -or',
    '    ($cmd -match "backend[\\\\/]command-runner-child\\.cjs") -or',
    '    ($cmd -match "backend[\\\\/]acp-runtime-host-process\\.cjs") -or',
    '    ($cmd -match "backend[\\\\/]native-pty-host\\.cjs") -or',
    '    ($cmd -match "bin[\\\\/]farming(\\s+|$)") -or',
    '    ($cmd -match "dist[\\\\/]acp[\\\\/][^\\\\/\\s]+-acp-[^\\\\/\\s]+\\.mjs");',
    '  if (-not $match) { return }',
    '  try { $ownerInfo = Invoke-CimMethod -InputObject $_ -MethodName GetOwner } catch { return }',
    '  $owner = if ($ownerInfo.Domain) { "$($ownerInfo.Domain)\\$($ownerInfo.User)" } else { "$($ownerInfo.User)" };',
    '  if ($owner.ToLowerInvariant() -ne $currentUser.ToLowerInvariant()) { return }',
    '  $started = try { [System.Diagnostics.Process]::GetProcessById([int]$_.ProcessId).StartTime.ToUniversalTime().ToString("o") } catch { "" };',
    '  if (-not $started) { return }',
    '  [PSCustomObject]@{',
    '    pid = [int]$_.ProcessId;',
    '    ppid = [int]$_.ParentProcessId;',
    '    startedAt = $started;',
    '    isServer = [bool]($cmd -match "backend[\\\\/]farming-app-cli\\.cjs" -or $cmd -match "bin[\\\\/]farming\\s+(start|daemon)");',
    '    command = $cmd;',
    '  }',
    '};',
    '@($rows) | ConvertTo-Json -Compress',
  ].join(' ');
  const stdout = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', script], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  }).trim();
  if (!stdout) return [];
  const parsed = JSON.parse(stdout);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.filter(item => item && Number.isSafeInteger(item.pid) && item.pid !== process.pid && item.pid !== process.ppid);
}

const targets = discoverWindowsFarmingProcesses();
if (targets.length === 0) {
  console.log('No Farming processes found.');
  process.exit(0);
}

// Stop server roots before worker processes.
targets.sort((a, b) => Number(Boolean(b.isServer)) - Number(Boolean(a.isServer)) || a.pid - b.pid);

for (const target of targets) {
  console.log(`${dryRun ? '[dry-run] ' : ''}${target.isServer ? 'server' : 'worker'} PID ${target.pid} (${target.startedAt}): ${target.command}`);
}

if (dryRun) {
  process.exit(0);
}

let failures = 0;
for (const target of targets) {
  const current = discoverWindowsFarmingProcesses().find(item => item.pid === target.pid);
  if (!current) continue;
  if (current.startedAt !== target.startedAt) {
    console.error(`Refusing to kill PID ${target.pid}: process identity changed`);
    failures += 1;
    continue;
  }
  try {
    execFileSync(taskkill, ['/PID', String(target.pid), '/T', '/F'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    });
  } catch (error) {
    const stillThere = discoverWindowsFarmingProcesses().some(
      item => item.pid === target.pid && item.startedAt === target.startedAt,
    );
    if (stillThere) {
      console.error(`Failed to stop PID ${target.pid}: ${error instanceof Error ? error.message : String(error)}`);
      failures += 1;
    }
  }
}

const deadline = Date.now() + 5_000;
while (Date.now() < deadline) {
  const remaining = discoverWindowsFarmingProcesses();
  if (remaining.length === 0) break;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}

const remaining = discoverWindowsFarmingProcesses();
if (failures > 0 || remaining.length > 0) {
  if (remaining.length > 0) {
    console.error(`Remaining Farming processes after stop: ${remaining.map(item => item.pid).join(', ')}`);
  }
  process.exit(1);
}
console.log(`Stopped ${targets.length} Farming process(es).`);
