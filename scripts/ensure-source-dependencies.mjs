// This runs before even tsx is available. Keep the bootstrap Node-only.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = read('package.json');
const locked = read('package-lock.json').packages;
const installedLock = 'node_modules/.package-lock.json';

function readInstalled(file) {
  try {
    return read(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function firstMismatch() {
  const installed = readInstalled(installedLock)?.packages;
  if (!installed) return installedLock;
  for (const [directory, expected] of Object.entries(locked)) {
    if (!directory) continue;
    const actual = installed[directory];
    // npm selects optional packages for this OS, architecture and libc.
    if (!actual && expected.optional) continue;
    if (actual?.version !== expected.version || actual?.integrity !== expected.integrity) {
      return directory;
    }
    // The hidden lock can survive a partial install or a manual package edit.
    if (readInstalled(`${directory}/package.json`)?.version !== expected.version) {
      return directory;
    }
  }
  return null;
}

function runNpm(...args) {
  const isWin = process.platform === 'win32';
  const result = spawnSync(isWin ? 'npm.cmd' : 'npm', args, {
    stdio: 'inherit',
    shell: isWin,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error('Source dependency repair failed. Farming has not been stopped.');
    process.exit(result.status ?? 1);
  }
}

for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  if (!isDeepStrictEqual(manifest[section] ?? {}, locked[''][section] ?? {})) {
    throw new Error(`package.json and package-lock.json disagree on ${section}. Run npm install before restarting.`);
  }
}

const mismatch = firstMismatch();
if (mismatch) {
  console.log(`Syncing source dependencies before stopping Farming (${mismatch})…`);
  // Force npm to inspect the actual tree, including edits inside package directories.
  fs.rmSync(installedLock, { force: true });
  runNpm('install', '--no-save', '--include=dev', '--include=optional', '--prefer-offline', '--no-audit', '--no-fund');
  const remaining = firstMismatch();
  if (remaining) throw new Error(`Source dependencies still disagree with package-lock.json at ${remaining}. Restart cancelled.`);
}

// An interrupted install can leave packages intact but omit links such as .bin/tsx.
function missingLinks() {
  return Object.keys(manifest.devDependencies ?? {}).filter(name => {
    const bins = locked[`node_modules/${name}`].bin ?? {};
    return Object.keys(bins).some(bin => !fs.existsSync(`node_modules/.bin/${bin}`));
  });
}

const missing = missingLinks();
if (missing.length) {
  console.log(`Restoring executable links for ${missing.join(', ')}…`);
  runNpm('rebuild', '--ignore-scripts', '--bin-links', ...missing);
  const remaining = missingLinks();
  if (remaining.length) throw new Error(`Missing executables for ${remaining.join(', ')}. Restart cancelled.`);
}
