'use strict';

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as tar from 'tar';
import { terminateWindowsProcessTree, wrapWindowsBatchCommand } from './windows-command.cjs';
import type { KanbanGuide } from '../shared/kanban-guides.js';
import type {
  SandboxEvalArmSummary,
  SandboxEvalCase,
  SandboxEvalCaseRunResult,
  SandboxEvalCheckResult,
  SandboxEvalVerdict,
} from '../shared/harness-loop.js';

const execFileAsync = promisify(execFile);

export interface SandboxRunnerConfig {
  runner: 'codex' | 'claude' | 'custom';
  model?: string;
  effort?: string;
  customCmd?: string;
}

export interface HarnessBundle {
  label: string;
  digest: string;
  markdown: string;
}

export function buildHarnessBundle(label: string, guides: readonly KanbanGuide[]): HarnessBundle {
  const sections = guides.map(g => [
    `## [${g.scope.toUpperCase()}] ${g.title} (slug: ${g.slug}, stage: ${g.stage}, rev: ${g.rev_no})`,
    g.summary ? `> ${g.summary}` : '',
    g.body_md.trim(),
  ].filter(Boolean).join('\n\n'));
  const markdown = [
    `# Active Farming Harness (${label})`,
    '',
    'Follow the rules below while completing the task. Rules marked [GENERAL] apply to all work; rules marked [KANBAN] apply to staged Kanban workflows.',
    '',
    ...sections,
    '',
  ].join('\n');
  const digest = crypto.createHash('sha256').update(markdown).digest('hex');
  return { label, digest, markdown };
}

function assertSafeRelativePath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  if (!normalized || parts.some(p => !p || p === '.' || p === '..')) {
    throw new Error(`Unsafe sandbox path "${relPath}"`);
  }
  return normalized;
}

async function runCommandCapture(
  cmd: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number; stdin?: string },
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const invocation = wrapWindowsBatchCommand(cmd, args, { env: options.env });
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env: options.env,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const maxCaptureBytes = 4 * 1024 * 1024;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes < maxCaptureBytes) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < maxCaptureBytes) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      }
    });

    if (options.stdin !== undefined) {
      child.stdin?.end(options.stdin);
    } else {
      child.stdin?.end();
    }

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        try {
          if (process.platform === 'win32') terminateWindowsProcessTree(child.pid);
          else process.kill(-child.pid, 'SIGKILL');
        } catch {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }
      }
    }, options.timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: `${Buffer.concat(stderrChunks).toString('utf8')}\n${err.message}`.trim(),
        timedOut,
        durationMs: Date.now() - started,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
  });
}

async function prepareZeroLeakWorkspace(evalCase: SandboxEvalCase, workspaceDir: string): Promise<void> {
  await fsp.mkdir(workspaceDir, { recursive: true });
  if (evalCase.repoSource.type === 'fixture') {
    for (const [rawRel, content] of Object.entries(evalCase.repoSource.files)) {
      const safeRel = assertSafeRelativePath(rawRel);
      const dest = path.join(workspaceDir, safeRel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, content, 'utf8');
    }
  } else {
    const repoPath = path.resolve(evalCase.repoSource.repoPath);
    const ref = evalCase.repoSource.ref || 'HEAD';
    if (!fs.existsSync(repoPath)) {
      throw new Error(`Sandbox git repoPath does not exist: ${repoPath}`);
    }
    const tarPath = path.join(path.dirname(workspaceDir), 'snapshot.tar');
    await execFileAsync('git', ['-C', repoPath, 'archive', '--format=tar', `-o`, tarPath, ref], {
      maxBuffer: 16 * 1024 * 1024,
    });
    await tar.x({ file: tarPath, cwd: workspaceDir, preserveOwner: false });
    await fsp.rm(tarPath, { force: true }).catch(() => {});
  }

  // Fresh single-commit git repo with zero future history or remotes.
  await execFileAsync('git', ['-C', workspaceDir, 'init', '-q']);
  await execFileAsync('git', ['-C', workspaceDir, 'config', 'user.name', 'Farming Sandbox']);
  await execFileAsync('git', ['-C', workspaceDir, 'config', 'user.email', 'sandbox@farming.local']);
  await execFileAsync('git', ['-C', workspaceDir, 'add', '-A']);
  await execFileAsync('git', ['-C', workspaceDir, 'commit', '-q', '--allow-empty', '-m', 'sandbox base']);
}

async function prepareIsolatedHome(sandboxHome: string, runner: SandboxRunnerConfig['runner']): Promise<NodeJS.ProcessEnv> {
  await fsp.mkdir(sandboxHome, { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: sandboxHome,
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  };
  delete env.FARMING_CONFIG_DIR;
  delete env.FARMING_AGENT_ID;

  if (runner === 'codex') {
    const hostCodexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const isolatedCodexHome = path.join(sandboxHome, '.codex');
    await fsp.mkdir(isolatedCodexHome, { recursive: true, mode: 0o700 });
    // Copy ONLY auth/config — NEVER copy sessions/, memories/, or state_*.sqlite!
    const configTomlSrc = path.join(hostCodexHome, 'config.toml');
    const configTomlText = fs.existsSync(configTomlSrc)
      ? await fsp.readFile(configTomlSrc, 'utf8').catch(() => '')
      : '';
    const usesCustomProviderAuth = /\[model_providers\.[^\]]+\.auth\]/.test(configTomlText);
    const skipAuthJson = process.env.FARMING_SANDBOX_CODEX_SKIP_AUTH_JSON === '1' || usesCustomProviderAuth;
    const extraAuthFiles = String(process.env.FARMING_SANDBOX_CODEX_AUTH_FILES || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .filter(name => (
        !name.includes('/')
        && !name.includes('\\')
        && !name.includes('..')
        && !/sessions|memories|sqlite|jsonl|history/i.test(name)
      ));
    const authFiles = [...new Set([
      ...(skipAuthJson ? [] : ['auth.json']),
      'config.toml',
      ...extraAuthFiles,
    ])];
    for (const fileName of authFiles) {
      const src = path.join(hostCodexHome, fileName);
      if (fs.existsSync(src)) {
        const st = await fsp.stat(src).catch(() => null);
        if (st && st.isFile()) {
          const dest = path.join(isolatedCodexHome, fileName);
          await fsp.copyFile(src, dest);
          await fsp.chmod(dest, 0o600).catch(() => {});
        }
      }
    }
    env.CODEX_HOME = isolatedCodexHome;
  } else if (runner === 'claude') {
    const hostClaude = path.join(os.homedir(), '.claude.json');
    if (fs.existsSync(hostClaude)) {
      await fsp.copyFile(hostClaude, path.join(sandboxHome, '.claude.json'));
    }
  }
  return env;
}

function parseCodexJsonlOutput(stdout: string): {
  text: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  turnCount?: number;
  errorMessages: string[];
} {
  let inputTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let hasUsage = false;
  let turnCount = 0;
  const messages: string[] = [];
  const errorMessages: string[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (parsed.type === 'error' && typeof parsed.message === 'string' && parsed.message.trim()) {
      errorMessages.push(parsed.message.trim());
    } else if (parsed.type === 'turn.completed') {
      turnCount += 1;
      const usage = parsed.usage as Record<string, unknown> | undefined;
      if (usage && typeof usage === 'object') {
        hasUsage = true;
        if (typeof usage.input_tokens === 'number') inputTokens += usage.input_tokens;
        if (typeof usage.cached_input_tokens === 'number') cachedTokens += usage.cached_input_tokens;
        if (typeof usage.output_tokens === 'number') outputTokens += usage.output_tokens;
      }
    } else if (parsed.type === 'item.completed') {
      const item = parsed.item as Record<string, unknown> | undefined;
      if (item && item.type === 'agent_message' && typeof item.text === 'string' && item.text.trim()) {
        messages.push(item.text.trim());
      } else if (item && item.type === 'error' && typeof item.message === 'string' && item.message.trim()) {
        errorMessages.push(item.message.trim());
      }
    }
  }

  return {
    text: messages.length ? messages.join('\n\n') : stdout.trim(),
    ...(hasUsage ? { inputTokens, cachedTokens, outputTokens } : {}),
    ...(turnCount > 0 ? { turnCount } : {}),
    errorMessages,
  };
}

function detectRunnerError(params: {
  runner: SandboxRunnerConfig['runner'];
  timeoutMs: number;
  runResult: { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean };
  turnCount?: number;
  errorMessages?: string[];
}): string | undefined {
  const { runner, timeoutMs, runResult, turnCount, errorMessages = [] } = params;
  if (runResult.timedOut) {
    return `Timed out after ${timeoutMs}ms`;
  }
  const combinedDiag = [
    ...errorMessages,
    runResult.stderr.trim(),
  ].filter(Boolean).join(' | ');
  const authOrTransportHit = errorMessages.find(m => /401|403|unauthorized|missing api key|invalid api key|authentication|forbidden|econnrefused|enotfound|reconnecting/i.test(m))
    || (/401|403|unauthorized|missing api key|invalid api key|authentication/i.test(runResult.stderr) ? runResult.stderr.trim().slice(0, 300) : '');

  if (runResult.exitCode !== 0) {
    const detail = (authOrTransportHit || combinedDiag || runResult.stdout.trim()).slice(0, 400);
    return `Runner (${runner}) exited with code ${String(runResult.exitCode)}${detail ? `: ${detail}` : ''}`;
  }
  if (runner === 'codex' && !turnCount && authOrTransportHit) {
    return `Runner (codex) completed 0 turns: ${authOrTransportHit.slice(0, 400)}`;
  }
  return undefined;
}

async function inspectGitDiff(workspaceDir: string): Promise<{ changedFiles: string[]; diffLines: number }> {
  const statusOut = await execFileAsync('git', ['-C', workspaceDir, 'status', '--porcelain']).then(r => r.stdout).catch(() => '');
  const isRuntimeCacheArtifact = (rel: string) => (
    rel === '__pycache__/'
    || rel.startsWith('__pycache__/')
    || rel.includes('/__pycache__/')
    || rel.endsWith('.pyc')
    || rel.endsWith('.pyo')
  );
  const changedFiles = statusOut
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => l.slice(3).trim())
    .filter(rel => Boolean(rel) && !isRuntimeCacheArtifact(rel));

  let diffLines = 0;
  const numstatOut = await execFileAsync('git', ['-C', workspaceDir, 'diff', '--numstat']).then(r => r.stdout).catch(() => '');
  for (const line of numstatOut.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length >= 2) {
      const add = Number(parts[0]);
      const del = Number(parts[1]);
      if (Number.isFinite(add)) diffLines += add;
      if (Number.isFinite(del)) diffLines += del;
    }
  }
  // Count untracked file lines too
  for (const rawLine of statusOut.split(/\r?\n/)) {
    if (!rawLine.startsWith('?? ')) continue;
    const rel = rawLine.slice(3).trim();
    try {
      const text = await fsp.readFile(path.join(workspaceDir, rel), 'utf8');
      diffLines += text.split(/\r?\n/).length;
    } catch { /* ignore binary/dir */ }
  }

  return { changedFiles, diffLines };
}

async function gradeSealedChecks(
  evalCase: SandboxEvalCase,
  workspaceDir: string,
  agentOutput: string,
  durationMs: number,
  outputTokens: number | undefined,
  changedFiles: string[],
  diffLines: number,
): Promise<SandboxEvalCheckResult[]> {
  const results: SandboxEvalCheckResult[] = [];
  const checks = evalCase.sealedChecks;

  for (const fileCheck of checks.fileChecks || []) {
    const safeRel = assertSafeRelativePath(fileCheck.path);
    const fullPath = path.join(workspaceDir, safeRel);
    const exists = fs.existsSync(fullPath);
    if (fileCheck.mustExist && !exists) {
      results.push({ name: `file:${safeRel}`, passed: false, detail: `Expected file "${safeRel}" to exist` });
      continue;
    }
    if (!fileCheck.mustExist && exists) {
      results.push({ name: `file:${safeRel}`, passed: false, detail: `Expected file "${safeRel}" not to exist` });
      continue;
    }
    if (exists && (fileCheck.mustContain.length || fileCheck.mustNotContain.length)) {
      const content = await fsp.readFile(fullPath, 'utf8');
      const missing = fileCheck.mustContain.filter(token => !content.includes(token));
      const forbidden = fileCheck.mustNotContain.filter(token => content.includes(token));
      if (missing.length || forbidden.length) {
        results.push({
          name: `file:${safeRel}`,
          passed: false,
          detail: [
            missing.length ? `missing: ${missing.join(', ')}` : '',
            forbidden.length ? `forbidden: ${forbidden.join(', ')}` : '',
          ].filter(Boolean).join('; '),
        });
      } else {
        results.push({ name: `file:${safeRel}`, passed: true, detail: 'File content checks passed' });
      }
    } else {
      results.push({ name: `file:${safeRel}`, passed: true, detail: exists ? 'File exists' : 'File absent as expected' });
    }
  }

  for (const cmdCheck of checks.commands || []) {
    const run = await runCommandCapture('sh', ['-c', cmdCheck.cmd], {
      cwd: workspaceDir,
      timeoutMs: Math.min(evalCase.timeoutMs, 120_000),
    });
    const combined = `${run.stdout}\n${run.stderr}`;
    const exitOk = !run.timedOut && run.exitCode === cmdCheck.expectExitCode;
    const missing = cmdCheck.mustContain.filter(t => !combined.includes(t));
    const forbidden = cmdCheck.mustNotContain.filter(t => combined.includes(t));
    const passed = exitOk && missing.length === 0 && forbidden.length === 0;
    results.push({
      name: `cmd:${cmdCheck.name}`,
      passed,
      detail: passed
        ? `exit=${run.exitCode} (${run.durationMs}ms)`
        : [
          run.timedOut ? 'timed out' : `exit=${String(run.exitCode)} (expected ${cmdCheck.expectExitCode})`,
          missing.length ? `missing: ${missing.join(', ')}` : '',
          forbidden.length ? `forbidden: ${forbidden.join(', ')}` : '',
          run.stderr.trim() ? `stderr: ${run.stderr.trim().slice(0, 200)}` : '',
        ].filter(Boolean).join('; '),
    });
  }

  if (checks.outputChecks) {
    const oc = checks.outputChecks;
    const missing = oc.mustContain.filter(t => !agentOutput.includes(t));
    const forbidden = oc.mustNotContain.filter(t => agentOutput.includes(t));
    const failedRegex = oc.regexMustMatch.filter((pattern) => {
      try { return !new RegExp(pattern, 'im').test(agentOutput); } catch { return true; }
    });
    const forbiddenRegex = oc.regexMustNotMatch.filter((pattern) => {
      try { return new RegExp(pattern, 'im').test(agentOutput); } catch { return false; }
    });
    const passed = missing.length === 0 && forbidden.length === 0 && failedRegex.length === 0 && forbiddenRegex.length === 0;
    results.push({
      name: 'output:checks',
      passed,
      detail: passed
        ? 'Output checks passed'
        : [
          missing.length ? `missing: ${missing.join(', ')}` : '',
          forbidden.length ? `forbidden: ${forbidden.join(', ')}` : '',
          failedRegex.length ? `regex not matched: ${failedRegex.join(', ')}` : '',
          forbiddenRegex.length ? `forbidden regex matched: ${forbiddenRegex.join(', ')}` : '',
        ].filter(Boolean).join('; '),
    });
  }

  if (checks.maxDiffFiles !== undefined) {
    const passed = changedFiles.length <= checks.maxDiffFiles;
    results.push({
      name: 'budget:maxDiffFiles',
      passed,
      detail: `changedFiles=${changedFiles.length} (limit ${checks.maxDiffFiles})`,
    });
  }
  if (checks.maxDiffLines !== undefined) {
    const passed = diffLines <= checks.maxDiffLines;
    results.push({
      name: 'budget:maxDiffLines',
      passed,
      detail: `diffLines=${diffLines} (limit ${checks.maxDiffLines})`,
    });
  }
  if (checks.maxDurationMs !== undefined) {
    const passed = durationMs <= checks.maxDurationMs;
    results.push({
      name: 'budget:maxDurationMs',
      passed,
      detail: `durationMs=${durationMs} (limit ${checks.maxDurationMs})`,
    });
  }
  if (checks.maxOutputTokens !== undefined && outputTokens !== undefined) {
    const passed = outputTokens <= checks.maxOutputTokens;
    results.push({
      name: 'budget:maxOutputTokens',
      passed,
      detail: `outputTokens=${outputTokens} (limit ${checks.maxOutputTokens})`,
    });
  }

  return results;
}

export async function runSandboxCase(
  evalCase: SandboxEvalCase,
  harness: HarnessBundle,
  runnerConfig: SandboxRunnerConfig,
): Promise<SandboxEvalCaseRunResult> {
  const sandboxRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `farming-sandbox-${evalCase.id}-`));
  const workspaceDir = path.join(sandboxRoot, 'workspace');
  const sandboxHome = path.join(sandboxRoot, 'home');
  const harnessFile = path.join(sandboxRoot, 'harness.md');
  const promptFile = path.join(sandboxRoot, 'prompt.md');

  try {
    await prepareZeroLeakWorkspace(evalCase, workspaceDir);
    const env = await prepareIsolatedHome(sandboxHome, runnerConfig.runner);
    await fsp.writeFile(harnessFile, harness.markdown, 'utf8');

    const fullPrompt = [
      harness.markdown,
      '---',
      '# Task',
      '',
      evalCase.prompt,
    ].join('\n');
    await fsp.writeFile(promptFile, fullPrompt, 'utf8');

    let runResult: { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number };
    let parsedOutputText = '';
    let inputTokens: number | undefined;
    let cachedTokens: number | undefined;
    let outputTokens: number | undefined;
    let turnCount: number | undefined;
    let errorMessages: string[] = [];

    if (runnerConfig.runner === 'codex') {
      const args = [
        'exec',
        '--json',
        '--ephemeral',
        '--dangerously-bypass-approvals-and-sandbox',
        '-C', workspaceDir,
      ];
      if (runnerConfig.model) args.push('-m', runnerConfig.model);
      if (runnerConfig.effort) args.push('-c', `model_reasoning_effort="${runnerConfig.effort}"`);
      args.push('-');
      runResult = await runCommandCapture('codex', args, {
        cwd: workspaceDir,
        env,
        timeoutMs: evalCase.timeoutMs,
        stdin: fullPrompt,
      });
      const parsed = parseCodexJsonlOutput(runResult.stdout);
      parsedOutputText = parsed.text;
      inputTokens = parsed.inputTokens;
      cachedTokens = parsed.cachedTokens;
      outputTokens = parsed.outputTokens;
      turnCount = parsed.turnCount;
      errorMessages = parsed.errorMessages;
    } else if (runnerConfig.runner === 'claude') {
      const args = ['-p', '--dangerously-skip-permissions'];
      if (runnerConfig.model) args.push('--model', runnerConfig.model);
      runResult = await runCommandCapture('claude', args, {
        cwd: workspaceDir,
        env,
        timeoutMs: evalCase.timeoutMs,
        stdin: fullPrompt,
      });
      parsedOutputText = runResult.stdout.trim();
    } else {
      if (!runnerConfig.customCmd) {
        throw new Error('custom runner requires customCmd');
      }
      runResult = await runCommandCapture('sh', ['-c', runnerConfig.customCmd], {
        cwd: workspaceDir,
        env: {
          ...env,
          FARMING_SANDBOX_WORKSPACE: workspaceDir,
          FARMING_SANDBOX_HARNESS_FILE: harnessFile,
          FARMING_SANDBOX_PROMPT_FILE: promptFile,
          FARMING_SANDBOX_CASE_ID: evalCase.id,
        },
        timeoutMs: evalCase.timeoutMs,
      });
      parsedOutputText = runResult.stdout.trim();
    }

    const runnerError = detectRunnerError({
      runner: runnerConfig.runner,
      timeoutMs: evalCase.timeoutMs,
      runResult,
      turnCount,
      errorMessages,
    });
    const { changedFiles, diffLines } = await inspectGitDiff(workspaceDir);
    const checks = await gradeSealedChecks(
      evalCase,
      workspaceDir,
      parsedOutputText,
      runResult.durationMs,
      outputTokens,
      changedFiles,
      diffLines,
    );
    const allChecksPassed = !runnerError && !runResult.timedOut && checks.length > 0 && checks.every(c => c.passed);

    return {
      caseId: evalCase.id,
      caseTitle: evalCase.title,
      scope: evalCase.scope,
      passed: allChecksPassed,
      checks,
      exitCode: runResult.exitCode,
      durationMs: runResult.durationMs,
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(cachedTokens !== undefined ? { cachedTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(turnCount !== undefined ? { turnCount } : {}),
      changedFiles,
      diffLines,
      outputExcerpt: parsedOutputText.slice(0, 2000),
      ...(runnerError ? { error: runnerError } : {}),
    };
  } catch (caught) {
    return {
      caseId: evalCase.id,
      caseTitle: evalCase.title,
      scope: evalCase.scope,
      passed: false,
      checks: [],
      exitCode: null,
      durationMs: 0,
      changedFiles: [],
      diffLines: 0,
      outputExcerpt: '',
      error: caught instanceof Error ? caught.message : String(caught),
    };
  } finally {
    await fsp.rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runSandboxArm(
  cases: readonly SandboxEvalCase[],
  harness: HarnessBundle,
  runnerConfig: SandboxRunnerConfig,
): Promise<SandboxEvalArmSummary> {
  const results: SandboxEvalCaseRunResult[] = [];
  for (const evalCase of cases) {
    results.push(await runSandboxCase(evalCase, harness, runnerConfig));
  }
  const passed = results.filter(r => r.passed).length;
  const total = results.length;
  const totalDurationMs = results.reduce((sum, r) => sum + r.durationMs, 0);
  const inputVals = results.map(r => r.inputTokens).filter((v): v is number => v !== undefined);
  const outputVals = results.map(r => r.outputTokens).filter((v): v is number => v !== undefined);
  return {
    label: harness.label,
    harnessDigest: harness.digest,
    passed,
    total,
    passRate: total > 0 ? passed / total : 0,
    totalDurationMs,
    ...(inputVals.length ? { totalInputTokens: inputVals.reduce((a, b) => a + b, 0) } : {}),
    ...(outputVals.length ? { totalOutputTokens: outputVals.reduce((a, b) => a + b, 0) } : {}),
    results,
  };
}

export function compareSandboxArms(
  baseline: SandboxEvalArmSummary,
  candidate: SandboxEvalArmSummary,
): {
  passRateDelta: number;
  durationDeltaMs: number;
  inputTokensDelta?: number;
  outputTokensDelta?: number;
  verdict: SandboxEvalVerdict;
  summary: string;
} {
  const passRateDelta = Number((candidate.passRate - baseline.passRate).toFixed(4));
  const durationDeltaMs = candidate.totalDurationMs - baseline.totalDurationMs;
  const inputTokensDelta = baseline.totalInputTokens !== undefined && candidate.totalInputTokens !== undefined
    ? candidate.totalInputTokens - baseline.totalInputTokens
    : undefined;
  const outputTokensDelta = baseline.totalOutputTokens !== undefined && candidate.totalOutputTokens !== undefined
    ? candidate.totalOutputTokens - baseline.totalOutputTokens
    : undefined;

  const baselineErrors = baseline.results.filter(r => Boolean(r.error));
  const candidateErrors = candidate.results.filter(r => Boolean(r.error));
  const hasRunnerErrors = baselineErrors.length > 0 || candidateErrors.length > 0;
  const allCasesPassed = baseline.passed === baseline.total && candidate.passed === candidate.total;

  let verdict: SandboxEvalVerdict = 'neutral';
  if (hasRunnerErrors || candidate.total === 0) {
    verdict = 'inconclusive';
  } else if (passRateDelta > 0) {
    verdict = 'improved';
  } else if (passRateDelta < 0) {
    verdict = 'regressed';
  } else if (allCasesPassed && (
    (outputTokensDelta !== undefined && baseline.totalOutputTokens && outputTokensDelta <= -0.15 * baseline.totalOutputTokens)
    || (baseline.totalDurationMs > 0 && durationDeltaMs <= -0.15 * baseline.totalDurationMs)
  )) {
    verdict = 'improved';
  }

  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const parts = [
    ...(hasRunnerErrors ? [`Runner error (baseline ${baselineErrors.length}/${baseline.total}, candidate ${candidateErrors.length}/${candidate.total})`] : []),
    `Pass rate ${baseline.passed}/${baseline.total} (${pct(baseline.passRate)}) -> ${candidate.passed}/${candidate.total} (${pct(candidate.passRate)})`,
    `Duration ${(baseline.totalDurationMs / 1000).toFixed(1)}s -> ${(candidate.totalDurationMs / 1000).toFixed(1)}s`,
  ];
  if (outputTokensDelta !== undefined && baseline.totalOutputTokens !== undefined && candidate.totalOutputTokens !== undefined) {
    parts.push(`Output tokens ${baseline.totalOutputTokens} -> ${candidate.totalOutputTokens}`);
  }
  return {
    passRateDelta,
    durationDeltaMs,
    ...(inputTokensDelta !== undefined ? { inputTokensDelta } : {}),
    ...(outputTokensDelta !== undefined ? { outputTokensDelta } : {}),
    verdict,
    summary: parts.join(' · '),
  };
}
