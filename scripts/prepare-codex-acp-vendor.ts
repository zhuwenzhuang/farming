#!/usr/bin/env -S npx tsx
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { integrateCodexPeerMessages } from './vendor/codex-peer-integration';
import { integrateCodexRelatedHistory } from './vendor/codex-related-integration';
import { integrateCodexSubagentTurns } from './vendor/codex-subagent-integration';
import { integrateCodexModelConfig } from './vendor/codex-model-config-integration';
import { integrateCodexNotices } from './vendor/codex-notice-integration';
import { integrateCodexQuestions } from './vendor/codex-question-integration';

const projectRoot = path.join(__dirname, '..');
const expectedVersion = '2.16.1';
const expectedUpstreamSha256 = 'a9ba016bbf8fff2ff4f070bd9937d143660838f0612133dfb73793cc47291df3';
const expectedBundleSha256 = 'e7c38ec14aca054b1c9cdfbc99074dfd3dca15784c13447e354b249112491d81';
const expectedPatchedSha256 = '722cea55b402379b4dcf69dd57fefc553289aca03c771b99b14064ee71598278';
const packageRoot = path.dirname(require.resolve('@agentclientprotocol/codex-acp/package.json'));
const packageJsonPath = path.join(packageRoot, 'package.json');
const sourceEntry = path.join(packageRoot, 'dist', 'index.js');
const sourceLicense = path.join(packageRoot, 'LICENSE');
const targetDirectory = path.join(projectRoot, 'dist', 'acp');
const targetEntry = path.join(targetDirectory, `codex-acp-${expectedVersion}.mjs`);
const targetLicense = path.join(targetDirectory, 'LICENSE.codex-acp');

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function applyReviewedPatch(): void {
  const patchPackageEntry = require.resolve('patch-package');
  const result = spawnSync(
    process.execPath,
    [patchPackageEntry, '--error-on-fail'],
    { cwd: projectRoot, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`patch-package exited with status ${result.status}`);
  }
}

async function prepareCodexAcpVendor({ copy = false } = {}): Promise<void> {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  if (packageJson.version !== expectedVersion) {
    throw new Error(
      `Expected @agentclientprotocol/codex-acp ${expectedVersion}, found ${packageJson.version}`,
    );
  }

  let currentSha256 = sha256(sourceEntry);
  if (currentSha256 === expectedUpstreamSha256) {
    applyReviewedPatch();
    currentSha256 = sha256(sourceEntry);
  }
  if (currentSha256 !== expectedPatchedSha256) {
    throw new Error(
      `Refusing unreviewed codex-acp bytes: expected ${expectedPatchedSha256}, found ${currentSha256}`,
    );
  }

  if (copy) {
    fs.mkdirSync(targetDirectory, { recursive: true });
    const temporaryEntry = `${targetEntry}.${process.pid}.${Date.now()}.tmp`;
    try {
      await esbuild.build({
        absWorkingDir: projectRoot, bundle: true, platform: 'node', format: 'esm',
        target: 'node22', legalComments: 'none', outfile: temporaryEntry,
        stdin: {
          contents: `import { farmingCodexPeerUpdate, farmingCodexPeerHistory, farmingMergePeerHistory, farmingSyncCodexPeerReceipts } from './scripts/vendor/codex-peer-messages.mjs';\n`
            + `import { farmingReadRelatedHistory } from './scripts/vendor/codex-related-history.mjs';\n`
            + `import { watchCodexQuotaRetry } from './scripts/vendor/codex-retry-observation.mjs';\n`
            + integrateCodexNotices(integrateCodexQuestions(integrateCodexModelConfig(integrateCodexSubagentTurns(integrateCodexRelatedHistory(integrateCodexPeerMessages(fs.readFileSync(sourceEntry, 'utf8'))))))),
          resolveDir: projectRoot, sourcefile: 'farming-codex-acp.js', loader: 'js',
        },
      });
      if (sha256(temporaryEntry) !== expectedBundleSha256) {
        throw new Error(`Prepared Codex ACP bundle failed its reviewed SHA-256 verification: ${sha256(temporaryEntry)}`);
      }
      // The target can be the entry file of a live ACP adapter. Replace its
      // directory entry atomically instead of truncating the running file.
      fs.renameSync(temporaryEntry, targetEntry);
    } finally {
      fs.rmSync(temporaryEntry, { force: true });
    }
    fs.copyFileSync(sourceLicense, targetLicense);
    console.log(`Prepared version-locked Codex ACP runtime at ${targetEntry}`);
  }
}

prepareCodexAcpVendor({ copy: process.argv.includes('--copy') }).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
