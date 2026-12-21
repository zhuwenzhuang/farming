#!/usr/bin/env node
import { spawnSync } from 'node:child_process';

const separator = process.argv.indexOf('--');
if (separator < 2 || separator >= process.argv.length - 1) {
  console.error('Usage: node scripts/run-with-env.mjs KEY=VALUE [KEY?=DEFAULT ...] -- <command> [args...]');
  process.exit(2);
}

const env = { ...process.env };
for (const assignment of process.argv.slice(2, separator)) {
  const defaultIndex = assignment.indexOf('?=');
  if (defaultIndex > 0) {
    const key = assignment.slice(0, defaultIndex);
    const fallback = assignment.slice(defaultIndex + 2);
    if (!env[key]) env[key] = fallback;
    continue;
  }
  const equalsIndex = assignment.indexOf('=');
  if (equalsIndex <= 0) {
    console.error(`Invalid environment assignment: ${assignment}`);
    process.exit(2);
  }
  env[assignment.slice(0, equalsIndex)] = assignment.slice(equalsIndex + 1);
}

const [rawCommand, ...args] = process.argv.slice(separator + 1);
const isWin = process.platform === 'win32';
const command = isWin && /^(?:npm|npx)$/i.test(rawCommand) ? `${rawCommand}.cmd` : rawCommand;
const result = spawnSync(command, args, {
  env,
  stdio: 'inherit',
  shell: isWin && /\.(?:cmd|bat)$/i.test(command),
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? (result.signal ? 1 : 0));
