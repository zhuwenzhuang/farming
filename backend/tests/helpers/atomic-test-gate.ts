import fs from 'node:fs';

export function publishTestGate(filename: string, body: string): void {
  const staging = `${filename}.staging-${process.pid}`;
  try {
    fs.writeFileSync(staging, body, { mode: 0o600 });
    fs.renameSync(staging, filename);
  } finally {
    fs.rmSync(staging, { force: true });
  }
}
