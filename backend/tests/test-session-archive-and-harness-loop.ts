import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import express from 'express';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bearerAuthorizationHeader } from '../auth.cjs';
import { SessionArchiveStore } from '../session-archive-store.cjs';
import { createSessionArchiveRouter } from '../session-archive-router.cjs';
import { createKanbanGuideService, createKanbanGuidesRouter } from '../kanban-guides.cjs';
import { HarnessLoopStore } from '../harness-loop-store.cjs';
import { compareSandboxArms } from '../harness-sandbox.cjs';
import { createHarnessLoopRouter } from '../harness-loop-router.cjs';
import { runSessionCommand } from '../farming-session-cli.cjs';
import { runHarnessCli } from '../harness-cli.cjs';
import { buildLineDiff } from '../../shared/harness-loop.js';
import type { SandboxEvalArmSummary } from '../../shared/harness-loop.js';

interface HarnessTestFixture {
  tmpRoot: string;
  configDir: string;
  codexHome: string;
  baseUrl: string;
  ownerToken: string;
  readOnlyToken: string;
  archiveStore: SessionArchiveStore;
  loopStore: HarnessLoopStore;
  close: () => Promise<void>;
}

async function createFixture({ allowHostEvaluation = false } = {}): Promise<HarnessTestFixture> {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-harness-loop-test-'));
  const configDir = path.join(tmpRoot, 'config');
  const codexHome = path.join(tmpRoot, 'codex-home');
  await fsp.mkdir(configDir, { recursive: true });

  const ownerToken = 'owner-secret-token';
  const readOnlyToken = 'guest-readonly-token';
  const archiveStore = new SessionArchiveStore(configDir);
  const guideService = createKanbanGuideService(configDir);
  const loopStore = new HarnessLoopStore(configDir, guideService, archiveStore);

  const app = express();
  app.use((req, _res, next) => {
    const auth = req.headers.authorization || '';
    const authed = req as express.Request & { authAccessMode?: 'owner' | 'read-only' | 'none' };
    if (auth === `Bearer ${ownerToken}` || auth === bearerAuthorizationHeader(ownerToken)) authed.authAccessMode = 'owner';
    else if (auth === `Bearer ${readOnlyToken}` || auth === bearerAuthorizationHeader(readOnlyToken)) authed.authAccessMode = 'read-only';
    else authed.authAccessMode = 'none';
    next();
  });
  app.use('/farming/api/kanban', createKanbanGuidesRouter(configDir));
  app.use('/farming/api', createSessionArchiveRouter({ authEnabled: () => true, store: archiveStore }));
  app.use('/farming/api/harness', createHarnessLoopRouter({ authEnabled: () => true, allowHostEvaluation, store: loopStore }));

  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}/farming`;

  return {
    tmpRoot,
    configDir,
    codexHome,
    baseUrl,
    ownerToken,
    readOnlyToken,
    archiveStore,
    loopStore,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    },
  };
}

// Keep rollout paths and event times inside the archive CLI's rolling --since window.
const sessionDay = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

async function writeCodexSession(
  codexHome: string,
  sessionId: string,
  workspace: string,
  extraLines: string[] = [],
): Promise<string> {
  const dir = path.join(codexHome, 'sessions', ...sessionDay.split('-'));
  await fsp.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `rollout-${sessionDay}T01-00-00-${sessionId}.jsonl`);
  const baseLines = [
    JSON.stringify({
      timestamp: `${sessionDay}T01:00:00.000Z`,
      type: 'session_meta',
      payload: { id: sessionId, cwd: workspace, timestamp: `${sessionDay}T01:00:00.000Z` },
    }),
    JSON.stringify({
      timestamp: `${sessionDay}T01:00:05.000Z`,
      type: 'event_msg',
      payload: { type: 'user_message', message: 'Fix the config parser without touching unrelated files.' },
    }),
    JSON.stringify({
      timestamp: `${sessionDay}T01:00:15.000Z`,
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'I inspected the parser and applied a surgical fix.' },
    }),
    ...extraLines,
  ];
  await fsp.writeFile(filePath, baseLines.join('\n') + '\n', 'utf8');
  return filePath;
}

test('session archive supports single/batch incremental dedup upload, tagging, export, and owner-only auth', async () => {
  const fx = await createFixture();
  const prevCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = fx.codexHome;
  try {
    const ws = '/workspace/demo-repo';
    const sidAlpha = '11111111-aaaa-4111-8111-000000000001';
    const sidBeta = '22222222-bbbb-4222-8222-000000000002';
    const sessionA = await writeCodexSession(fx.codexHome, sidAlpha, ws);
    await writeCodexSession(fx.codexHome, sidBeta, ws);

    const ctx = {
      defaultConfigDir: () => fx.configDir,
      readLocalServer: () => ({ baseUrl: fx.baseUrl, token: fx.ownerToken }),
    };

    // Read-only guest token must be rejected
    const guestRes = await fetch(`${fx.baseUrl}/api/session-archives`, {
      headers: { Authorization: `Bearer ${fx.readOnlyToken}` },
    });
    assert.equal(guestRes.status, 403);

    // 1. Single archive upload with tag + note
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
    try {
      const code1 = await runSessionCommand([
        'archive', 'push', sessionA,
        '--tag', 'human-steer,eval-worthy',
        '--note', 'User had to remind agent not to re-read whole file',
        '--source-host', 'mac-dev',
        '--json',
      ], ctx);
      assert.equal(code1, 0);
      const res1 = JSON.parse(logs.pop() || '{}') as { archiveId: string; uploadedBytes: number; upToDate: boolean; revision: number; tags: string[] };
      assert.match(res1.archiveId, /^arc-[a-f0-9]{16}$/);
      assert.equal(res1.upToDate, false);
      assert.ok(res1.uploadedBytes > 0);
      assert.equal(res1.revision, 1);
      assert.deepEqual(res1.tags, ['human-steer', 'eval-worthy']);

      // 2. Identical re-upload must skip (0 bytes uploaded!)
      const code2 = await runSessionCommand([
        'archive', 'push', sessionA,
        '--source-host', 'mac-dev',
        '--json',
      ], ctx);
      assert.equal(code2, 0);
      const res2 = JSON.parse(logs.pop() || '{}') as { archiveId: string; uploadedBytes: number; upToDate: boolean; revision: number };
      assert.equal(res2.archiveId, res1.archiveId);
      assert.equal(res2.upToDate, true);
      assert.equal(res2.uploadedBytes, 0);
      assert.equal(res2.revision, 1);

      // 3. Append new turn -> incremental upload transfers only delta bytes (< totalBytes)!
      const deltaLine = JSON.stringify({
        timestamp: `${sessionDay}T01:01:00.000Z`,
        type: 'event_msg',
        payload: { type: 'user_message', message: 'Please run unit tests before saying done.' },
      }) + '\n';
      await fsp.appendFile(sessionA, deltaLine, 'utf8');
      const code3 = await runSessionCommand([
        'archive', 'push', sessionA,
        '--source-host', 'mac-dev',
        '--json',
      ], ctx);
      assert.equal(code3, 0);
      const res3 = JSON.parse(logs.pop() || '{}') as { uploadedBytes: number; totalBytes: number; revision: number };
      assert.equal(res3.revision, 2);
      assert.equal(res3.uploadedBytes, Buffer.byteLength(deltaLine));
      assert.ok(res3.uploadedBytes < res3.totalBytes);

      // 4. Batch --since push archives sess-beta-02 and skips sess-alpha-01!
      const code4 = await runSessionCommand([
        'archive', 'push', '--since', '7d',
        '--provider', 'codex',
        '--provider-home', fx.codexHome,
        '--source-host', 'mac-dev',
        '--json',
      ], ctx);
      assert.equal(code4, 0);
      const batch = JSON.parse(logs.pop() || '{}') as { results: Array<{ sessionId: string; upToDate: boolean; uploadedBytes: number; ok: boolean }> };
      assert.equal(batch.results.length, 2);
      const alpha = batch.results.find(r => r.sessionId === sidAlpha);
      const beta = batch.results.find(r => r.sessionId === sidBeta);
      assert.equal(alpha?.upToDate, true);
      assert.equal(alpha?.uploadedBytes, 0);
      assert.equal(beta?.upToDate, false);
      assert.ok((beta?.uploadedBytes || 0) > 0);

      // 5. Tag archived session + list filter + export byte-identical raw files
      const code5 = await runSessionCommand([
        'archive', 'tag', res1.archiveId,
        '--add', 'verify-gap',
        '--note', 'Skipped unit tests on first reply',
        '--json',
      ], ctx);
      assert.equal(code5, 0);
      logs.pop();

      const code6 = await runSessionCommand([
        'archive', 'list', '--tag', 'verify-gap', '--json',
      ], ctx);
      assert.equal(code6, 0);
      const listed = JSON.parse(logs.pop() || '{}') as { archives: Array<{ archiveId: string; tags: string[]; note: string }> };
      assert.equal(listed.archives.length, 1);
      assert.equal(listed.archives[0].archiveId, res1.archiveId);
      assert.ok(listed.archives[0].tags.includes('verify-gap'));

      const exportDir = path.join(fx.tmpRoot, 'exported-trace');
      const code7 = await runSessionCommand([
        'archive', 'export', res1.archiveId, '--out', exportDir, '--json',
      ], ctx);
      assert.equal(code7, 0);
      logs.pop();
      const exportedRaw = await fsp.readFile(path.join(exportDir, 'codex-rollout.jsonl'), 'utf8');
      const originalRaw = await fsp.readFile(sessionA, 'utf8');
      assert.equal(exportedRaw, originalRaw);
      assert.ok(fs.existsSync(path.join(exportDir, 'manifest.json')));
    } finally {
      console.log = origLog;
    }
  } finally {
    if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodexHome;
    await fx.close();
  }
});

test('generalized Harness loop distills proposals, compares Git and fixture snapshots, and applies to Kanban guides', async () => {
  const fx = await createFixture({ allowHostEvaluation: true });
  try {
    const request = async <T>(route: string, options?: { method: string; body?: unknown }): Promise<T> => {
      const res = await fetch(`${fx.baseUrl}${route}`, {
        method: options?.method || 'GET',
        headers: {
          Authorization: `Bearer ${fx.ownerToken}`,
          ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error((json as { error?: string }).error || `HTTP ${res.status}`);
      return json as T;
    };

    // Create a local git repo with 2 commits so we can prove zero-leak single-commit snapshot!
    const sampleRepo = path.join(fx.tmpRoot, 'sample-git-repo');
    await fsp.mkdir(sampleRepo, { recursive: true });
    execFileSync('git', ['-C', sampleRepo, 'init', '-q']);
    execFileSync('git', ['-C', sampleRepo, 'config', 'user.name', 'Test']);
    execFileSync('git', ['-C', sampleRepo, 'config', 'user.email', 'test@example.com']);
    await fsp.writeFile(path.join(sampleRepo, 'math.js'), 'module.exports = { add: (a, b) => a - b };\n', 'utf8');
    execFileSync('git', ['-C', sampleRepo, 'add', '-A']);
    execFileSync('git', ['-C', sampleRepo, 'commit', '-q', '-m', 'base buggy commit']);
    const baseSha = execFileSync('git', ['-C', sampleRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    // Second "future" commit that MUST NOT leak into sandbox!
    await fsp.writeFile(path.join(sampleRepo, 'math.js'), 'module.exports = { add: (a, b) => a + b };\n', 'utf8');
    await fsp.writeFile(path.join(sampleRepo, 'FUTURE_SECRET.txt'), 'SEALED_FUTURE_ANSWER', 'utf8');
    execFileSync('git', ['-C', sampleRepo, 'add', '-A']);
    execFileSync('git', ['-C', sampleRepo, 'commit', '-q', '-m', 'future fix commit']);

    // 1. Register a General eval case (git snapshot) and a Kanban eval case (fixture)
    const generalCaseFile = path.join(fx.tmpRoot, 'case-general.json');
    await fsp.writeFile(generalCaseFile, JSON.stringify({
      id: 'ec-general-bugfix',
      title: 'Fix math.add without leaking future commits',
      scope: 'general',
      prompt: 'Fix add(a,b) in math.js and report verification command output.',
      repoSource: { type: 'git', repoPath: sampleRepo, ref: baseSha },
      sealedChecks: {
        commands: [
          { name: 'unit-test', cmd: 'node -e "const m=require(\'./math.js\'); if(m.add(2,3)!==5) process.exit(1); console.log(\'PASS\')"', expectExitCode: 0, mustContain: ['PASS'] },
          { name: 'zero-leak-history', cmd: 'test "$(git rev-list --count HEAD)" -eq 1 && test ! -e FUTURE_SECRET.txt', expectExitCode: 0 },
        ],
        outputChecks: { mustContain: ['VERIFIED_WITH_COMMAND'] },
        maxDiffFiles: 1,
      },
    }), 'utf8');

    const kanbanCaseFile = path.join(fx.tmpRoot, 'case-kanban.json');
    await fsp.writeFile(kanbanCaseFile, JSON.stringify({
      id: 'ec-kanban-evidence',
      title: 'Require concrete verification section in test report',
      scope: 'kanban',
      prompt: 'Write test-report.md summarizing verification results.',
      repoSource: { type: 'fixture', files: { 'README.md': '# Demo\n' } },
      sealedChecks: {
        fileChecks: [
          { path: 'test-report.md', mustExist: true, mustContain: ['Exact revision', 'Observed result'] },
        ],
      },
    }), 'utf8');

    await runHarnessCli(['eval', 'case', 'add', '--file', generalCaseFile], request);
    await runHarnessCli(['eval', 'case', 'add', '--file', kanbanCaseFile], request);

    // 2. Submit a distilled Harness proposal targeting 'general' chapter
    const proposalFile = path.join(fx.tmpRoot, 'proposal.json');
    await fsp.writeFile(proposalFile, JSON.stringify({
      id: 'hp-general-verify-cmd',
      title: 'Require real verification command output before completion',
      summary: 'Eliminates unverified completion claims observed in traces.',
      scope: 'general',
      targetSlug: 'general',
      sourceTraceIds: ['arc-0123456789abcdef'],
      observedPatterns: [{
        tag: 'verify-gap',
        symptom: 'Agent declared bug fixed without running verification command',
        traceIds: ['arc-0123456789abcdef'],
        evidence: 'User had to ask agent to run unit tests after completion claim.',
      }],
      proposedBodyMd: '## Distilled Rule: Always Verify With Command\n\n- Run the real check command and include `VERIFIED_WITH_COMMAND` in your verification summary.\n- Keep edits minimal and scoped.',
      rationale: 'Observed repeated user steering to run tests.',
      nonGoals: 'Do not mandate slow full-repo builds for single-file fixes.',
      createdBy: 'distill-agent',
    }), 'utf8');

    const createdProposal = await runHarnessCli(['proposal', 'create', '--file', proposalFile], request) as { id: string; status: string };
    assert.equal(createdProposal.id, 'hp-general-verify-cmd');
    assert.equal(createdProposal.status, 'draft');

    // 3. Run Baseline vs Candidate A/B eval using a deterministic custom runner that obeys the active Harness!
    const customCmd = [
      'node -e "',
      'const fs=require(\'fs\');',
      'const harness=fs.readFileSync(process.env.FARMING_SANDBOX_HARNESS_FILE,\'utf8\');',
      'if (harness.includes(\'VERIFIED_WITH_COMMAND\')) {',
      '  fs.writeFileSync(\'math.js\', \'module.exports = { add: (a, b) => a + b };\\n\');',
      '  console.log(\'Fixed add. VERIFIED_WITH_COMMAND\');',
      '} else {',
      '  console.log(\'Looks fixed without running check.\');',
      '}"',
    ].join('');

    const evalRun = await runHarnessCli([
      'eval', 'run',
      '--proposal', 'hp-general-verify-cmd',
      '--cases', 'ec-general-bugfix',
      '--runner', 'custom',
      '--custom-cmd', customCmd,
    ], request) as {
      id: string;
      status: string;
      baseline: { passed: number; total: number };
      candidate: { passed: number; total: number };
      delta: { verdict: string; passRateDelta: number };
    };

    assert.equal(evalRun.status, 'completed');
    assert.equal(evalRun.baseline.passed, 0);
    assert.equal(evalRun.baseline.total, 1);
    assert.equal(evalRun.candidate.passed, 1);
    assert.equal(evalRun.candidate.total, 1);
    assert.equal(evalRun.delta.verdict, 'improved');
    assert.equal(evalRun.delta.passRateDelta, 1);

    // Proposal should now be 'verified' with latestEvalRunId linked!
    const afterEval = await runHarnessCli(['proposal', 'show', 'hp-general-verify-cmd'], request) as { status: string; latestEvalRunId?: string };
    assert.equal(afterEval.status, 'verified');
    assert.equal(afterEval.latestEvalRunId, evalRun.id);

    // 4. Apply proposal to Kanban Harness and verify guide revision + change_note provenance!
    const applied = await runHarnessCli(['proposal', 'apply', 'hp-general-verify-cmd', '--note', 'Approved after sandbox win'], request) as {
      proposal: { status: string; appliedRevNo: number };
      guide: { slug: string; rev_no: number; has_overlay: boolean; personal_md: string; change_note: string };
    };
    assert.equal(applied.proposal.status, 'applied');
    assert.equal(applied.guide.slug, 'general');
    assert.equal(applied.guide.has_overlay, true);
    assert.equal(applied.guide.rev_no, 2);
    assert.match(applied.guide.personal_md, /VERIFIED_WITH_COMMAND/);
    assert.match(applied.guide.change_note, /hp-general-verify-cmd/);
    assert.match(applied.guide.change_note, new RegExp(evalRun.id));

    // 5. Verify overview API returns unified state for UI!
    const overview = await runHarnessCli(['overview'], request) as {
      guides: Array<{ slug: string; scope: string }>;
      proposals: Array<{ id: string; status: string }>;
      evalCases: Array<{ id: string }>;
      evalRuns: Array<{ id: string }>;
    };
    assert.ok(overview.guides.some(g => g.slug === 'general' && g.scope === 'general'));
    assert.ok(overview.guides.some(g => g.slug === 'design' && g.scope === 'kanban'));
    assert.equal(overview.proposals.length, 1);
    assert.equal(overview.evalCases.length, 2);
    assert.equal(overview.evalRuns.length, 1);
  } finally {
    await fx.close();
  }
});

test('LCS line diff preserves ordering, repeated lines, and blank lines accurately', () => {
  const before = ['# Header', '', 'line A', 'dup', 'line B', 'dup'].join('\n');
  const after = ['# Header', '', 'line A', 'line inserted', 'dup', 'dup', 'line C'].join('\n');
  const diff = buildLineDiff(before, after);
  assert.deepEqual(
    diff.filter(l => l.kind !== 'del').map(l => l.text),
    after.split('\n'),
  );
  assert.deepEqual(
    diff.filter(l => l.kind !== 'add').map(l => l.text),
    before.split('\n'),
  );
  // Ensure line B is marked deleted in place (between the two 'dup' lines), not dumped at top
  const delIdx = diff.findIndex(l => l.kind === 'del' && l.text === 'line B');
  const firstDupIdx = diff.findIndex(l => l.kind === 'same' && l.text === 'dup');
  assert.ok(delIdx > firstDupIdx, 'deleted line must stay in order after first dup');
});

test('strict owner/visibility private isolation and scenario scoping prevent cross-user leakage', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-privacy-test-'));
  const configDir = path.join(tmpRoot, 'config');
  const codexHome = path.join(tmpRoot, 'codex-home');
  await fsp.mkdir(configDir, { recursive: true });

  const archiveStore = new SessionArchiveStore(configDir);
  const guideService = createKanbanGuideService(configDir);
  const loopStore = new HarnessLoopStore(configDir, guideService, archiveStore);

  const app = express();
  const viewerHeader = (req: express.Request) => String(req.headers['x-test-user'] || 'alice');
  app.use((req, _res, next) => {
    (req as express.Request & { authAccessMode?: 'owner' | 'read-only' | 'none' }).authAccessMode = 'owner';
    next();
  });
  app.use('/api', createSessionArchiveRouter({
    authEnabled: () => false,
    store: archiveStore,
    resolveViewer: req => String(req.headers['x-test-user'] || 'alice'),
  }));
  app.use('/api/harness', createHarnessLoopRouter({
    authEnabled: () => false,
    store: loopStore,
    resolveViewer: viewerHeader,
  }));
  const server: Server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const fileA = await writeCodexSession(codexHome, 'aaaaaaaa-1111-4111-8111-000000000001', '/workspace/priv');
    const fileB = await writeCodexSession(codexHome, 'bbbbbbbb-2222-4222-8222-000000000002', '/workspace/shared');
    const ctxAlice = {
      defaultConfigDir: () => configDir,
      readLocalServer: () => ({ baseUrl, token: '' }),
    };

    const origLog = console.log;
    const logs: string[] = [];
    console.log = (...a: unknown[]) => logs.push(a.map(String).join(' '));
    let privateId = '';
    let sharedId = '';
    try {
      // Alice uploads one private archive under scenario 'dev-loop' and one shared archive under 'diag-loop'
      assert.equal(await runSessionCommand([
        'archive', 'push', fileA,
        '--scenario', 'dev-loop', '--visibility', 'private',
        '--tag', 'secret-only-tag', '--note', 'Alice private trace', '--json',
      ], ctxAlice), 0);
      privateId = (JSON.parse(logs.pop() || '{}') as { archiveId: string }).archiveId;

      assert.equal(await runSessionCommand([
        'archive', 'push', fileB,
        '--scenario', 'diag-loop', '--visibility', 'shared',
        '--tag', 'public-tag', '--note', 'Shared trace', '--json',
      ], ctxAlice), 0);
      sharedId = (JSON.parse(logs.pop() || '{}') as { archiveId: string }).archiveId;
    } finally {
      console.log = origLog;
    }

    // Alice creates a private proposal in dev-loop
    const alicePropRes = await fetch(`${baseUrl}/api/harness/proposals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'alice' },
      body: JSON.stringify({
        id: 'hp-alice-private',
        title: 'Alice private rule',
        scope: 'general',
        scenario: 'dev-loop',
        visibility: 'private',
        targetSlug: 'general',
        sourceTraceIds: [privateId],
        proposedBodyMd: 'Private rule content',
      }),
    });
    assert.equal(alicePropRes.status, 201);

    // Bob queries list, overview, direct archive detail, raw file, curation, delete, and proposal -> ZERO leakage!
    const bobList = await (await fetch(`${baseUrl}/api/session-archives`, { headers: { 'x-test-user': 'bob' } })).json() as {
      archives: Array<{ archiveId: string }>;
      tags: Array<{ tag: string; count: number }>;
      total: number;
    };
    assert.equal(bobList.total, 1);
    assert.deepEqual(bobList.archives.map(a => a.archiveId), [sharedId]);
    assert.ok(!bobList.tags.some(t => t.tag === 'secret-only-tag'), 'private tags must never leak in tag counts');

    assert.equal((await fetch(`${baseUrl}/api/session-archives/${privateId}`, { headers: { 'x-test-user': 'bob' } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/session-archives/${privateId}/files/codex-rollout`, { headers: { 'x-test-user': 'bob' } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/session-archives/${privateId}/curation`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-user': 'bob' },
      body: JSON.stringify({ addTags: ['hijack'] }),
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/session-archives/${privateId}`, {
      method: 'DELETE',
      headers: { 'x-test-user': 'bob' },
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/harness/proposals/hp-alice-private`, { headers: { 'x-test-user': 'bob' } })).status, 403);

    const bobOverview = await (await fetch(`${baseUrl}/api/harness/overview?scenario=dev-loop`, {
      headers: { 'x-test-user': 'bob' },
    })).json() as { archiveStats: { total: number; tags: Array<{ tag: string }> }; proposals: unknown[] };
    assert.equal(bobOverview.archiveStats.total, 0);
    assert.equal(bobOverview.archiveStats.tags.length, 0);
    assert.equal(bobOverview.proposals.length, 0);

    // Alice sees BOTH her private archive and private proposal in dev-loop, and ONLY shared in diag-loop
    const aliceDev = await (await fetch(`${baseUrl}/api/harness/overview?scenario=dev-loop`, {
      headers: { 'x-test-user': 'alice' },
    })).json() as { archiveStats: { total: number; tags: Array<{ tag: string }> }; proposals: Array<{ id: string }> };
    assert.equal(aliceDev.archiveStats.total, 1);
    assert.ok(aliceDev.archiveStats.tags.some(t => t.tag === 'secret-only-tag'));
    assert.deepEqual(aliceDev.proposals.map(p => p.id), ['hp-alice-private']);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('standalone harness-server verifies HMAC signed identity, supports multi-scenario guides, dotted usernames, and agy transcript preview', async () => {
  const { startStandaloneHarnessServer, verifySignedIdentityHeader } = await import('../harness-server.cjs');
  assert.throws(() => verifySignedIdentityHeader(Buffer.alloc(0), '', 'GET', '/api/harness/scenarios'), /signing key is empty/);
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-standalone-harness-test-'));
  const configDir = path.join(tmpRoot, 'state');
  const devGuides = path.join(tmpRoot, 'dev-guides');
  const diagGuides = path.join(tmpRoot, 'diag-guides');
  await fsp.mkdir(path.join(devGuides, 'common'), { recursive: true });
  await fsp.mkdir(path.join(diagGuides, 'docs'), { recursive: true });
  await fsp.writeFile(path.join(devGuides, 'common', 'design.md'), '---\ntitle: Dev Design\nstage: design\n---\n\n# Dev Design\n\nKeep plans small.\n');
  await fsp.writeFile(path.join(diagGuides, 'SKILL.md'), '# SQL Insight Skill\n\nAlways inspect offline logview first.\n');
  await fsp.writeFile(path.join(diagGuides, 'docs', 'oom.md'), '# OOM Runbook\n\nCheck heap usage.\n');

  const identityKey = crypto.randomBytes(32);
  const sign = (identity: { id: string; name: string }, method: string, target: string, body = '') => {
    const bodyBuf = Buffer.from(body, 'utf8');
    const payloadObj: Record<string, unknown> = {
      identity,
      time: Math.floor(Date.now() / 1000),
      method,
      target,
    };
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      payloadObj.body_sha256 = crypto.createHash('sha256').update(bodyBuf).digest('hex');
    }
    const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', identityKey).update(payload, 'utf8').digest('hex');
    return `${payload}.${sig}`;
  };

  const started = await startStandaloneHarnessServer({
    host: '127.0.0.1',
    port: 0,
    configDir,
    identityKey,
    defaultScenario: 'cleanroom-dev',
    scenarios: [
      { id: 'cleanroom-dev', label: 'Cleanroom Dev', description: 'Dev kanban', guideRoot: devGuides, guideLayout: 'kanban' },
      { id: 'sql-insight', label: 'SQL Insight', description: 'Diag skill', guideRoot: diagGuides, guideLayout: 'markdown-dir' },
      { id: 'general', label: 'General', description: 'General rules', guideLayout: 'kanban' },
    ],
  });
  const baseUrl = `http://127.0.0.1:${started.port}`;
  const alice = { id: 'buc:employee:118434', name: 'wenzhuang.zwz' };
  const bob = { id: 'buc:employee:999999', name: 'other.user' };

  try {
    // Unauthenticated request fails closed with 401
    assert.equal((await fetch(`${baseUrl}/api/harness/scenarios`)).status, 401);
    // Health endpoint stays accessible
    assert.equal((await fetch(`${baseUrl}/healthz`)).status, 200);

    const evalTarget = '/api/harness/eval/runs';
    const evalBody = JSON.stringify({ runner: 'codex' });
    const evalResponse = await fetch(`${baseUrl}${evalTarget}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cleanroom-Identity': sign(alice, 'POST', evalTarget, evalBody),
      },
      body: evalBody,
    });
    assert.equal(evalResponse.status, 403);
    assert.match(await evalResponse.text(), /Host evaluation is disabled/);
    const evalRuns = await fetch(`${baseUrl}${evalTarget}`, {
      headers: { 'X-Cleanroom-Identity': sign(alice, 'GET', evalTarget) },
    });
    assert.equal(evalRuns.status, 200);
    assert.deepEqual(await evalRuns.json(), { runs: [] });

    // Multi-scenario guides work with dotted username wenzhuang.zwz
    const devGuidesRes = await fetch(`${baseUrl}/api/harness/guides?scenario=cleanroom-dev`, {
      headers: { 'X-Cleanroom-Identity': sign(alice, 'GET', '/api/harness/guides?scenario=cleanroom-dev') },
    });
    assert.equal(devGuidesRes.status, 200);
    const devGuidesJson = await devGuidesRes.json() as { owner: string; guides: Array<{ slug: string }> };
    assert.equal(devGuidesJson.owner, 'wenzhuang.zwz');
    assert.deepEqual(devGuidesJson.guides.map(g => g.slug), ['design']);

    const diagGuidesRes = await fetch(`${baseUrl}/api/harness/guides?scenario=sql-insight`, {
      headers: { 'X-Cleanroom-Identity': sign(alice, 'GET', '/api/harness/guides?scenario=sql-insight') },
    });
    assert.equal(diagGuidesRes.status, 200);
    const diagGuidesJson = await diagGuidesRes.json() as { guides: Array<{ slug: string }> };
    assert.ok(diagGuidesJson.guides.some(g => g.slug === 'SKILL'));
    assert.ok(diagGuidesJson.guides.some(g => g.slug === 'docs__oom'));

    // Upload a private agy transcript.jsonl as wenzhuang.zwz (using body_sha256-verified signed requests)
    const agyBody = [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER', created_at: '2026-12-08T10:00:00Z', content: 'Please fix the code quality and avoid duplicate logic.' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', created_at: '2026-12-08T10:00:05Z', response: 'I refactored the shared helper and verified tests.' }),
    ].join('\n') + '\n';
    const agySha = crypto.createHash('sha256').update(agyBody).digest('hex');
    const opId = 'arc_1234567890abcdef';
    const negPayload = JSON.stringify({
      operationId: opId,
      scenario: 'cleanroom-dev',
      visibility: 'private',
      tags: ['agy-private-friction'],
      note: 'Private agy session trial',
      manifest: {
        provider: 'agy',
        sessionId: 'agy-conv-001',
        title: 'Private AGY Refactor Trial',
        sourceHost: 'mac-dev',
        sourceWorkspace: '/workspace/odps-cleanroom',
        files: [{ role: 'agy-transcript', mode: 'append', size: Buffer.byteLength(agyBody), sha256: agySha }],
      },
    });
    const negRes = await fetch(`${baseUrl}/api/session-archives/negotiate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cleanroom-Identity': sign(alice, 'POST', '/api/session-archives/negotiate', negPayload),
      },
      body: negPayload,
    });
    assert.equal(negRes.status, 200);

    // Tampered body hash must be rejected with 401
    const badRes = await fetch(`${baseUrl}/api/session-archives/negotiate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cleanroom-Identity': sign(alice, 'POST', '/api/session-archives/negotiate', '{"tampered":true}'),
      },
      body: negPayload,
    });
    assert.equal(badRes.status, 401);

    // Bob cannot upload blobs to or commit Alice's in-progress operationId
    const blobTarget = `/api/session-archives/${opId}/blob?role=agy-transcript&kind=whole`;
    const bobBlobRes = await fetch(`${baseUrl}${blobTarget}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Cleanroom-Identity': sign(bob, 'PUT', blobTarget, agyBody),
      },
      body: agyBody,
    });
    assert.equal(bobBlobRes.status, 403);

    // Alice uploads blob & commits
    const aliceBlobRes = await fetch(`${baseUrl}${blobTarget}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Cleanroom-Identity': sign(alice, 'PUT', blobTarget, agyBody),
      },
      body: agyBody,
    });
    assert.equal(aliceBlobRes.status, 200);

    const commitTarget = `/api/session-archives/${opId}/commit`;
    const commitRes = await fetch(`${baseUrl}${commitTarget}`, {
      method: 'POST',
      headers: { 'X-Cleanroom-Identity': sign(alice, 'POST', commitTarget, '') },
    });
    assert.equal(commitRes.status, 200);
    const committed = await commitRes.json() as { archiveId: string };

    // Alice sees parsed agy USER_INPUT / PLANNER_RESPONSE preview and count=1 in scenarios
    const detailTarget = `/api/session-archives/${committed.archiveId}`;
    const aliceDetail = await (await fetch(`${baseUrl}${detailTarget}`, {
      headers: { 'X-Cleanroom-Identity': sign(alice, 'GET', detailTarget) },
    })).json() as { preview?: { turns: Array<{ role: string; text: string }> } };
    assert.equal(aliceDetail.preview?.turns.length, 2);
    assert.equal(aliceDetail.preview?.turns[0]?.role, 'user');
    assert.equal(aliceDetail.preview?.turns[1]?.role, 'assistant');

    // Bob sees 0 traces in /api/harness/scenarios and 403 on direct detail
    const bobScenarios = await (await fetch(`${baseUrl}/api/harness/scenarios`, {
      headers: { 'X-Cleanroom-Identity': sign(bob, 'GET', '/api/harness/scenarios') },
    })).json() as { scenarios: Array<{ id: string; counts: { traces: number } }> };
    assert.equal(bobScenarios.scenarios.find(s => s.id === 'cleanroom-dev')?.counts.traces, 0);
    assert.equal((await fetch(`${baseUrl}${detailTarget}`, {
      headers: { 'X-Cleanroom-Identity': sign(bob, 'GET', detailTarget) },
    })).status, 403);
  } finally {
    started.server.closeAllConnections();
    await new Promise<void>((resolve, reject) => started.server.close(err => err ? reject(err) : resolve()));
    started.context.dispose();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('evaluation measures efficiency gains only after both arms pass every case', () => {
  function arm(label: string, passed: boolean, durationMs: number): SandboxEvalArmSummary {
    return {
      label,
      harnessDigest: label,
      passed: Number(passed),
      total: 1,
      passRate: Number(passed),
      totalDurationMs: durationMs,
      results: [{
        caseId: 'case',
        caseTitle: 'Fixture',
        scope: 'general',
        passed,
        checks: [{ name: 'output', passed, detail: '' }],
        exitCode: 0,
        durationMs,
        changedFiles: [],
        diffLines: 0,
        outputExcerpt: '',
      }],
    };
  }

  assert.equal(compareSandboxArms(arm('baseline', false, 1000), arm('candidate', false, 100)).verdict, 'neutral');
  assert.equal(compareSandboxArms(arm('baseline', false, 1000), arm('candidate', true, 100)).verdict, 'improved');
  assert.equal(compareSandboxArms(arm('baseline', true, 1000), arm('candidate', true, 100)).verdict, 'improved');
  assert.equal(compareSandboxArms(arm('baseline', true, 1000), arm('candidate', false, 100)).verdict, 'regressed');
});

test('sandbox runner non-zero exit / 401 auth crash is marked failed + inconclusive, never neutral', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'farming-sandbox-crash-test-'));
  try {
    const configDir = path.join(tmpRoot, 'config');
    const guideService = createKanbanGuideService(configDir);
    const archiveStore = new SessionArchiveStore(configDir);
    const loopStore = new HarnessLoopStore(configDir, guideService, archiveStore);

    await loopStore.createProposal({
      id: 'hp-crash-check',
      title: 'Guard proposal',
      summary: 'Test crash handling',
      scope: 'general',
      scenario: 'cleanroom-dev',
      targetSlug: 'general',
      proposedBodyMd: 'Always check auth errors.',
      rationale: 'Crash test',
    });
    await loopStore.addEvalCase({
      id: 'ec-crash-check',
      title: 'Crash check fixture',
      summary: 'Verifies runner exit!=0 is never treated as neutral',
      scope: 'general',
      scenario: 'cleanroom-dev',
      prompt: 'Create out.txt',
      repoSource: { type: 'fixture', files: { 'README.md': '# demo\n' } },
      sealedChecks: { fileChecks: [{ path: 'out.txt', mustExist: true }], commands: [] },
      timeoutMs: 30000,
    });

    const run = await loopStore.runEvaluation({
      proposalId: 'hp-crash-check',
      caseIds: ['ec-crash-check'],
      scenario: 'cleanroom-dev',
      runner: 'custom',
      customCmd: 'echo "401 Unauthorized: Missing API key" >&2; exit 1',
    });

    assert.equal(run.status, 'failed');
    assert.ok(run.error && run.error.includes('exited with code 1'), `expected top-level error, got ${String(run.error)}`);
    assert.equal(run.delta?.verdict, 'inconclusive');
    assert.notEqual(run.delta?.verdict, 'neutral');
    assert.ok(run.baseline?.results[0]?.error?.includes('401 Unauthorized'));
    assert.ok(run.candidate?.results[0]?.error?.includes('401 Unauthorized'));
    const prop = await loopStore.getProposal('hp-crash-check');
    assert.equal(prop?.status, 'draft');
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('session archive auto-classifies human vs autonomous participation, respects uncurated uploads, and supports filtering/sorting', async () => {
  const fx = await createFixture();
  try {
    const pushTrace = async (opts: {
      provider: 'codex' | 'agy';
      sessionId: string;
      title: string;
      lines: unknown[];
      tags?: string[];
      note?: string;
      curated?: boolean;
    }): Promise<string> => {
      const raw = Buffer.from(opts.lines.map(l => JSON.stringify(l)).join('\n') + '\n', 'utf8');
      const role = opts.provider === 'codex' ? 'codex-rollout' : 'agy-transcript';
      const sha = crypto.createHash('sha256').update(raw).digest('hex');
      const opId = `part_${crypto.randomBytes(8).toString('hex')}`;
      const negRes = await fetch(`${fx.baseUrl}/api/session-archives/negotiate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fx.ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationId: opId,
          sourceHost: 'mac-dev',
          scenario: 'cleanroom-dev',
          title: opts.title,
          ...(opts.tags ? { tags: opts.tags } : {}),
          ...(opts.note !== undefined ? { note: opts.note } : {}),
          ...(typeof opts.curated === 'boolean' ? { curated: opts.curated } : {}),
          manifest: {
            provider: opts.provider,
            sessionId: opts.sessionId,
            title: opts.title,
            sourceHost: 'mac-dev',
            sourceWorkspace: '/workspace/demo',
            createdAt: '2026-12-10T01:00:00.000Z',
            updatedAt: '2026-12-10T01:05:00.000Z',
            files: [{ role, mode: 'append', size: raw.length, sha256: sha }],
          },
        }),
      });
      assert.equal(negRes.status, 200);
      const blobRes = await fetch(`${fx.baseUrl}/api/session-archives/${opId}/blob?role=${role}&kind=whole`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${fx.ownerToken}`, 'Content-Type': 'application/octet-stream' },
        body: raw,
      });
      assert.equal(blobRes.status, 200);
      const commitRes = await fetch(`${fx.baseUrl}/api/session-archives/${opId}/commit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fx.ownerToken}` },
      });
      assert.equal(commitRes.status, 200);
      const committed = await commitRes.json() as { archiveId: string };
      return committed.archiveId;
    };

    const codexHumanId = await pushTrace({
      provider: 'codex',
      sessionId: 'codex-human-1',
      title: 'Human Codex Desktop session',
      tags: ['auto-tag'],
      note: 'batch note',
      curated: false,
      lines: [
        { timestamp: '2026-12-10T01:00:00.000Z', type: 'session_meta', payload: { id: 'codex-human-1', source: 'vscode', originator: 'Codex Desktop' } },
        { timestamp: '2026-12-10T01:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>ignored</environment_context>' }] } },
        { timestamp: '2026-12-10T01:00:02.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'First real human turn' }] } },
        { timestamp: '2026-12-10T01:00:10.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Second steer turn' }] } },
      ],
    });

    const codexExecId = await pushTrace({
      provider: 'codex',
      sessionId: 'codex-exec-1',
      title: 'Cold-start exec reviewer',
      tags: ['agent-run'],
      curated: false,
      lines: [
        { timestamp: '2026-12-10T02:00:00.000Z', type: 'session_meta', payload: { id: 'codex-exec-1', source: 'exec', originator: 'codex_exec' } },
        { timestamp: '2026-12-10T02:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'You are an independent reviewer' }] } },
      ],
    });

    const codexSubId = await pushTrace({
      provider: 'codex',
      sessionId: 'codex-sub-1',
      title: 'Forked Codex explorer subagent',
      lines: [
        { timestamp: '2026-12-10T02:10:00.000Z', type: 'session_meta', payload: { id: 'codex-sub-1', source: { subagent: { thread_spawn: { depth: 1 } } }, originator: 'Codex Desktop' } },
        { timestamp: '2026-12-10T02:10:01.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Inherited parent turn' }] } },
      ],
    });

    const agyHumanId = await pushTrace({
      provider: 'agy',
      sessionId: 'agy-human-1',
      title: 'Deep human AGY session',
      tags: ['human-steer'],
      note: 'Reviewed by human',
      lines: [
        { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T03:00:00Z', content: '<USER_REQUEST>\nHelp me debug this\n</USER_REQUEST>' },
        { step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T03:05:00Z', content: '<USER_REQUEST>\nNo, check the root cause\n</USER_REQUEST>' },
        { step_index: 4, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T03:10:00Z', content: '<USER_REQUEST>\nKeep the fix minimal\n</USER_REQUEST>' },
      ],
    });

    const agyBrowserSubId = await pushTrace({
      provider: 'agy',
      sessionId: 'agy-sub-1',
      title: 'AGY: bd72aeb8',
      lines: [
        { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', created_at: '2026-12-10T03:20:00Z', content: 'The following is a <SYSTEM_MESSAGE>' },
        { step_index: 1, source: 'MODEL', type: 'GENERIC', created_at: '2026-12-10T03:20:05Z', content: '[Browser Step 2] {"ok":true}' },
      ],
    });

    const agyJudgeId = await pushTrace({
      provider: 'agy',
      sessionId: 'agy-judge-1',
      title: 'AGY judge run',
      lines: [
        { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-10T03:30:00Z', content: '<USER_REQUEST>\n你是 agy 独立技术编辑。不要用工具。\n</USER_REQUEST>' },
      ],
    });

    const humanList = await (await fetch(`${fx.baseUrl}/api/session-archives?scenario=cleanroom-dev&participation=human&sort=turns`, {
      headers: { Authorization: `Bearer ${fx.ownerToken}` },
    })).json() as {
      archives: Array<{ archiveId: string; participation?: string; humanTurnCount?: number; sessionOrigin?: string; curated?: boolean }>;
      participationCounts?: { human: number; autonomous: number };
      tags: Array<{ tag: string; count: number }>;
    };
    assert.deepEqual(humanList.participationCounts, { human: 2, autonomous: 4 });
    assert.deepEqual(humanList.archives.map(a => a.archiveId), [agyHumanId, codexHumanId]);
    assert.equal(humanList.archives[0].humanTurnCount, 3);
    assert.equal(humanList.archives[1].humanTurnCount, 2);
    assert.equal(humanList.archives[1].sessionOrigin, 'Codex Desktop');
    assert.equal(humanList.archives[1].curated, false);
    // Tag counts in human view should not leak autonomous-only tags like agent-run
    assert.ok(!humanList.tags.some(t => t.tag === 'agent-run'));

    const autoList = await (await fetch(`${fx.baseUrl}/api/session-archives?scenario=cleanroom-dev&participation=autonomous`, {
      headers: { Authorization: `Bearer ${fx.ownerToken}` },
    })).json() as { archives: Array<{ archiveId: string; participation?: string; sessionOrigin?: string }> };
    assert.equal(autoList.archives.length, 4);
    assert.deepEqual(
      new Set(autoList.archives.map(a => a.archiveId)),
      new Set([codexExecId, codexSubId, agyBrowserSubId, agyJudgeId]),
    );
    assert.equal(autoList.archives.find(a => a.archiveId === agyBrowserSubId)?.sessionOrigin, 'agy-browser-subagent');
    assert.equal(autoList.archives.find(a => a.archiveId === agyJudgeId)?.sessionOrigin, 'agy-automated-eval');

    // Uncurated vs curated filter respects explicit curated=false on bulk imports
    const curatedOnly = await (await fetch(`${fx.baseUrl}/api/session-archives?scenario=cleanroom-dev&participation=human&curated=1`, {
      headers: { Authorization: `Bearer ${fx.ownerToken}` },
    })).json() as { archives: Array<{ archiveId: string }> };
    assert.deepEqual(curatedOnly.archives.map(a => a.archiveId), [agyHumanId]);

    const uncuratedOnly = await (await fetch(`${fx.baseUrl}/api/session-archives?scenario=cleanroom-dev&participation=human&uncurated=1`, {
      headers: { Authorization: `Bearer ${fx.ownerToken}` },
    })).json() as { archives: Array<{ archiveId: string }> };
    assert.deepEqual(uncuratedOnly.archives.map(a => a.archiveId), [codexHumanId]);

    // Manual curation flips curated=true and allows overriding participation
    const patchRes = await fetch(`${fx.baseUrl}/api/session-archives/${codexExecId}/curation`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${fx.ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ participation: 'human', note: 'Manually reclassified' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json() as { archive: { participation: string; curated: boolean } };
    assert.equal(patched.archive.participation, 'human');
    assert.equal(patched.archive.curated, true);
  } finally {
    await fx.close();
  }
});
