#!/usr/bin/env -S npx tsx
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const projectRoot = path.join(__dirname, '..');
const expectedVersion = '0.119.2';
const expectedSdkVersion = '0.3.355';
const expectedBundleSha256 = 'bc4d52eacf6e5a0dfcf8c03cc09a2e72f40ecae626f20d1bed46919c31bb29e1';
const packageRoot = path.dirname(require.resolve('@agentclientprotocol/claude-agent-acp/package.json'));
const packageJsonPath = path.join(packageRoot, 'package.json');
// Pinned ACP SDK 2 resolves its stable entry under dist/v1/stable.
// Its unstable and shared schemas must use the same reviewed validator.
const protocolSdkDist = path.resolve(path.dirname(require.resolve('@agentclientprotocol/sdk', { paths: [packageRoot] })), '../..');
const protocolZodPackageJsonPath = require.resolve('zod/package.json', { paths: [projectRoot] });
const sdkEntry = require.resolve('@anthropic-ai/claude-agent-sdk', {
  paths: [packageRoot],
});
const sdkPackageJsonPath = path.join(path.dirname(sdkEntry), 'package.json');
const acpAgentEntry = path.join(packageRoot, 'dist', 'v1', 'acp-agent.js');
const claudeCliEntry = path.join(packageRoot, 'dist', 'claude-cli.js');
const sourceLicense = path.join(packageRoot, 'LICENSE');
const sdkLicense = path.join(path.dirname(sdkPackageJsonPath), 'LICENSE.md');
const targetDirectory = path.join(projectRoot, 'dist', 'acp');
const targetEntry = path.join(targetDirectory, `claude-agent-acp-${expectedVersion}.mjs`);
const targetLicense = path.join(targetDirectory, 'LICENSE.claude-agent-acp');
const targetSdkLicense = path.join(targetDirectory, 'LICENSE.claude-agent-sdk');
const executableFunctionStart = 'export async function claudeCliPath() {';
const executableFunctionEnd = '/** Whether the client\'s `extraArgs` name `sdk-url`: a remote session. */';
const upstreamDeleteMethod = [
  '    async deleteSession(params) {',
  '        return this.sessionReads.transition(params.sessionId, "close", () => this.inLifecycleQueue(params.sessionId, () => this.sessionIndex.deleteSession(params)));',
  '    }',
].join('\n');

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function assertPackageVersion(packageJsonPathValue: string, expected: string, label: string): void {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPathValue, 'utf8'));
  if (packageJson.version !== expected) {
    throw new Error(`Expected ${label} ${expected}, found ${packageJson.version}`);
  }
}

function farmingClaudePlugin(): esbuild.Plugin {
  return {
    name: 'farming-claude-executable',
    setup(build) {
      // Keep the reviewed SDK validator when npm nests the SDK under the adapter.
      // The adapter's own newer Zod remains independent of its protocol runtime.
      build.onResolve({ filter: /^zod(?:\/|$)/ }, args => {
        if (!args.importer.startsWith(`${protocolSdkDist}${path.sep}`)) return;
        return build.resolve(args.path, { kind: args.kind, resolveDir: projectRoot });
      });
      build.onLoad({ filter: /.*/ }, args => {
        if (path.resolve(args.path) === path.resolve(claudeCliEntry)) {
          const source = fs.readFileSync(args.path, 'utf8');
          const start = source.indexOf(executableFunctionStart);
          const end = source.indexOf(executableFunctionEnd);
          if (start < 0 || end <= start || source.indexOf(executableFunctionStart, start + 1) >= 0) {
            throw new Error('Expected one reviewed Claude executable resolver');
          }
          return {
            contents: source.slice(0, start)
              + [
                'export async function claudeCliPath() {',
                '    if (process.env.CLAUDE_CODE_EXECUTABLE) {',
                '        return process.env.CLAUDE_CODE_EXECUTABLE;',
                '    }',
                '    throw new Error("CLAUDE_CODE_EXECUTABLE is required by Farming packaged Claude ACP");',
                '}',
                '',
              ].join('\n')
              + source.slice(end),
            loader: 'js',
          };
        }
        if (path.resolve(args.path) === path.resolve(acpAgentEntry)) {
          let executableSource = fs.readFileSync(args.path, 'utf8');
          const liveAnchor = '                    case "assistant": {\n';
          const replayAnchor = '            if (pending?.stopped || isReplayHiddenMetaMessage(message)) {\n';
          if (executableSource.split(liveAnchor).length !== 2 || executableSource.split(replayAnchor).length !== 2) {
            throw new Error('Expected reviewed Claude live and replay message boundaries');
          }
          executableSource = executableSource.replace(liveAnchor, liveAnchor + [
            '                        const peerUpdate = farmingClaudePeerUpdate(message);',
            '                        if (peerUpdate) {',
            '                            await sendUpdate({ sessionId: params.sessionId, update: peerUpdate });',
            '                            break;',
            '                        }',
            '',
          ].join('\n')).replace(replayAnchor, [
            '            if (pending?.stopped) return;',
            '            const peerUpdate = farmingClaudePeerUpdate(message);',
            '            if (peerUpdate) {',
            '                const parent = parentToolUseIdOf(message);',
            '                if (rfdReplay && !child && parent) return;',
            '                const target = child?.sessionId ?? (nativeReplayEnabled && parent ? await announceReplayChild(parent) : sessionId);',
            '                await publish({ sessionId: target, update: peerUpdate });',
            '                return;',
            '            }',
            replayAnchor,
          ].join('\n'));
          // Farming uses explicit session/delete for owned failed-Fork cleanup.
          // AIR's new archive-instead-of-delete compatibility behavior would
          // retain the failed session while reporting successful deletion.
          if (executableSource.split(upstreamDeleteMethod).length !== 2) {
            throw new Error('Expected one reviewed Claude session/delete implementation');
          }
          return {
            contents: 'import { deleteSession as farmingDeleteSession } from "@anthropic-ai/claude-agent-sdk";\n'
              + `import { farmingClaudePeerUpdate } from ${JSON.stringify(path.join(projectRoot, 'scripts/vendor/claude-peer-messages.mjs'))};\n`
              + executableSource.replace(upstreamDeleteMethod, [
                '    async deleteSession(params) {',
                '        return this.sessionReads.transition(params.sessionId, "close", () => this.inLifecycleQueue(params.sessionId, async () => {',
                '            if (this.sessions[params.sessionId]) {',
                '                await this.teardownSession(params.sessionId);',
                '            }',
                '            await farmingDeleteSession(params.sessionId);',
                '            return {};',
                '        }));',
                '    }',
              ].join('\n')),
            loader: 'js',
          };
        }
        return null;
      });
    },
  };
}

async function prepareClaudeAcpVendor({ copy = false } = {}): Promise<void> {
  assertPackageVersion(packageJsonPath, expectedVersion, '@agentclientprotocol/claude-agent-acp');
  assertPackageVersion(sdkPackageJsonPath, expectedSdkVersion, '@anthropic-ai/claude-agent-sdk');
  assertPackageVersion(protocolZodPackageJsonPath, '4.6.7', 'Claude ACP protocol Zod');
  if (!copy) return;

  fs.mkdirSync(targetDirectory, { recursive: true });
  const temporaryEntry = `${targetEntry}.${process.pid}.${Date.now()}.tmp`;
  try {
    await esbuild.build({
      absWorkingDir: packageRoot,
      entryPoints: ['dist/index.js'],
      outfile: temporaryEntry,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      minify: false,
      legalComments: 'none',
      sourcemap: false,
      plugins: [farmingClaudePlugin()],
    });
    const actualSha256 = sha256(temporaryEntry);
    if (actualSha256 !== expectedBundleSha256) {
      throw new Error(
        `Refusing unreviewed Claude ACP bundle bytes: expected ${expectedBundleSha256}, found ${actualSha256}`,
      );
    }
    fs.renameSync(temporaryEntry, targetEntry);
  } finally {
    fs.rmSync(temporaryEntry, { force: true });
  }
  fs.copyFileSync(sourceLicense, targetLicense);
  fs.copyFileSync(sdkLicense, targetSdkLicense);
  console.log(`Prepared version-locked Claude ACP runtime at ${targetEntry}`);
}

prepareClaudeAcpVendor({ copy: process.argv.includes('--copy') }).catch(error => {
  console.error((error as Error).message || error);
  process.exitCode = 1;
});
