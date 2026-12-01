import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

async function run() {
  const root = path.resolve(__dirname, '../..');
  await execute(process.execPath, ['--test', path.join(root, 'scripts/test-generate-computer-tool-manifest.mjs')], {
    cwd: root,
    timeout: 30_000,
    killSignal: 'SIGKILL',
    maxBuffer: 1024 * 1024,
  });
  console.log('Computer tool manifest generation tests passed.');
}

run().catch(() => {
  console.error('Computer tool manifest generation tests failed. Run node --test scripts/test-generate-computer-tool-manifest.mjs for the focused result.');
  process.exitCode = 1;
});
