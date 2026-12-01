import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import express from 'express';
import type { KanbanDetail } from '../../shared/kanban.js';
import type { KanbanGuide } from '../../shared/kanban-guides.js';
import { createKanbanRouter } from '../kanban-router.cjs';
import { createKanbanGuidesRouter } from '../kanban-guides.cjs';

const execute = promisify(execFile);
type Item = KanbanDetail & { version: number };
type RecordReceipt = NonNullable<KanbanDetail['records']>[number];
type RecordPage = { records: RecordReceipt[]; next_after: string | null; timeline: NonNullable<KanbanDetail['timeline']> };
type GuidePage = { owner: string; guides: KanbanGuide[] };

test('product Kanban CLI uses native HTTP for evidence, concurrent reviewers, personal preferences and Harness', async () => {
  const config = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-cli-http-'));
  const app = express();
  app.use('/farming/api/kanban', createKanbanRouter(config), createKanbanGuidesRouter(config));
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/farming`;
    const env: NodeJS.ProcessEnv = {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('FARMING_'))),
      FARMING_CONFIG_DIR: config, FARMING_CONTROL_URL: base, FARMING_DISABLE_AUTH: '1', NODE_ENV: 'test',
    };
    const cli = async <Result>(args: string[]): Promise<Result> => {
      const output = await execute(process.execPath, [path.resolve(__dirname, '../../bin/farming'), 'kanban', ...args], {
        env, timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
      });
      assert.equal(output.stderr, '');
      return JSON.parse(output.stdout) as Result;
    };
    const actor = ['--agent-id', 'author-1'];
    const show = () => cli<Item>(['show', 'ISSUE-1']);
    const prime = await cli<GuidePage & { workflow: string[]; usage: string }>(['prime', '--owner', 'default']);
    assert.deepEqual(prime.workflow, ['design', 'implement', 'verify']);
    assert.equal(prime.guides.length, 3);
    assert.match(prime.usage, /Claim work exclusively/);

    const created = await cli<Item>(['create', 'ISSUE-1', '--title', 'Investigate runtime', '--domain', 'systems',
      '--priority', 'high', '--assignee', 'Review team', '--tags', 'runtime,reconnect']);
    assert.equal(created.version, 1);
    assert.equal(created.domain, 'systems');
    await cli(['create', 'ISSUE-2', '--title', 'Independent data work', '--domain', 'data']);
    const updated = await cli<Item>(['update', 'ISSUE-1', '--domain', 'runtime', '--title', 'Verify runtime recovery',
      '--summary', 'Durable evidence', '--if-version', String(created.version), ...actor]);
    assert.equal(updated.version, 2);
    assert.equal(updated.domain, 'runtime');
    const listed = await cli<{ items: Item[] }>(['list', '--domain', 'runtime', '--priority', 'high', '--tag', 'reconnect',
      '--assignee', 'Review team', '--q', 'recovery', '--limit', '1']);
    assert.deepEqual(listed.items.map(item => item.id), ['ISSUE-1']);
    assert.deepEqual((await cli<Item[]>(['ready', '--domain', 'data'])).map(item => item.id), ['ISSUE-2']);
    const claimed = await cli<Item>(['claim', '--next', '--domain', 'runtime', '--priority', 'high', '--tag', 'runtime',
      '--focus', 'Test recovery', ...actor]);
    assert.equal(claimed.id, 'ISSUE-1');
    assert.equal(claimed.stage_budget?.current_stage, 'design');
    assert.equal(claimed.active_agents?.[0].agent_id, 'author-1');
    assert.deepEqual(await cli(['ready', '--domain', 'runtime']), []);

    const evidence = path.join(config, 'evidence.md');
    await writeFile(evidence, '# Confirmed evidence\n\n中文与精确版本。');
    const append = ['append', 'ISSUE-1', '--body-file', evidence, '--kind', 'evidence', '--idempotency-key', 'evidence-1',
      '--turns', '2', '--tokens', '120', '--if-version', String(claimed.version), ...actor];
    const first = await cli<RecordReceipt>(append);
    assert.match(first.record_id, /^record-\d+$/);
    assert.equal(first.version, claimed.version + 1);
    assert.equal(first.body_md, '# Confirmed evidence\n\n中文与精确版本。');
    const second = await cli<RecordReceipt>(['append', 'ISSUE-1', '--body', 'Corrected conclusion', '--kind', 'correction',
      '--references', first.record_id, '--idempotency-key', 'correction-1', ...actor]);
    const beforeReplay = await show();
    assert.deepEqual(await cli<RecordReceipt>(append), first);
    assert.deepEqual(await show(), beforeReplay);
    await assert.rejects(cli(['append', 'ISSUE-1', '--body', 'Different intent', '--idempotency-key', 'evidence-1', ...actor]), /different record content/);
    assert.deepEqual(await show(), beforeReplay);
    const page = await cli<RecordPage>(['log', 'ISSUE-1', '--after', first.record_id, '--limit', '1']);
    assert.deepEqual(page.records.map(record => record.record_id), [second.record_id]);
    assert.deepEqual(page.records[0].references, [first.record_id]);
    assert.equal(page.next_after, null);
    const firstPage = await cli<RecordPage>(['log', 'ISSUE-1', '--limit', '1']);
    assert.equal(firstPage.next_after, first.record_id);
    assert.equal((await cli<RecordPage>(['log', 'ISSUE-1', '--kind', 'evidence'])).records[0].record_id, first.record_id);
    const summarized = await cli<Item>(['summarize', 'ISSUE-1', '--through', second.record_id, '--if-version',
      String(beforeReplay.version), '--body-file', evidence, ...actor]);
    assert.equal(summarized.current_summary?.through, second.record_id);
    assert.equal(summarized.current_summary?.author, 'author-1');
    await assert.rejects(cli(['summarize', 'ISSUE-1', '--through', second.record_id, '--if-version',
      String(beforeReplay.version), '--body', 'Stale summary', ...actor]), /version conflict/);
    const summaries = await cli<{ revisions: { through: string; body_md: string }[] }>(['summaries', 'ISSUE-1', '--version', '1']);
    assert.equal(summaries.revisions.length, 1);
    assert.equal(summaries.revisions[0].through, second.record_id);

    await cli(['doc', 'ISSUE-1', '--type', 'design', '--body-file', evidence, ...actor]);
    await cli(['doc', 'ISSUE-1', '--type', 'design', '--body', 'Revised design', ...actor]);
    const documents = await cli<{ current_version: number; revisions: { version: number; body_md: string; author: string }[] }>(
      ['doc', 'ISSUE-1', '--type', 'design']);
    assert.equal(documents.current_version, 2);
    assert.equal(documents.revisions.length, 2);
    assert.deepEqual(documents.revisions.map(document => document.author), ['author-1', 'author-1']);
    const historical = await cli<typeof documents>(['doc', 'ISSUE-1', '--type', 'design', '--version', '1']);
    assert.equal(historical.revisions[0].body_md, first.body_md);
    assert.equal(historical.revisions.length, 1);

    await cli(['link', 'ISSUE-1', '--kind', 'cr', '--ref', 'CR-8', '--url', 'https://example.org/reviews/8', ...actor]);
    assert.equal((await show()).external_links?.[0].ref, 'CR-8');
    const dependent = await cli<Item>(['link', 'ISSUE-1', '--rel', 'blocked_by', '--target', 'ISSUE-2', ...actor]);
    assert.equal(dependent.is_blocked, true);
    await cli(['unlink', 'ISSUE-1', '--rel', 'blocked_by', '--target', 'ISSUE-2', ...actor]);
    await cli(['unlink', 'ISSUE-1', '--ref', 'CR-8', ...actor]);
    assert.deepEqual((await show()).external_links, []);
    assert.deepEqual((await show()).relations, []);
    await cli(['pin', 'ISSUE-1', ...actor]);
    assert.equal((await show()).pinned, true);
    await cli(['unpin', 'ISSUE-1', ...actor]);
    const beforeMute = await show();
    const sharedMutePatch = path.join(config, 'forbidden-shared-mute.json');
    await writeFile(sharedMutePatch, JSON.stringify({ muted: true }));
    await assert.rejects(cli(['update', 'ISSUE-1', '--file', sharedMutePatch,
      '--if-version', String(beforeMute.version), ...actor]), /muted/);
    assert.deepEqual(await show(), beforeMute);
    const replayBeforeMute = await cli(['replay']);
    await cli(['mute', 'ISSUE-1', ...actor]);
    assert.equal((await show()).muted, true);
    assert.equal((await show()).version, beforeMute.version);
    assert.deepEqual(await cli(['replay']), replayBeforeMute);
    await assert.rejects(cli(['unmute', 'ISSUE-1', '--if-version', '0', ...actor]), /preference changed/);
    assert.equal((await show()).muted, true);
    assert.equal((await show()).version, beforeMute.version);
    await cli(['unmute', 'ISSUE-1', ...actor]);
    assert.equal((await show()).version, beforeMute.version);
    const closed = await cli<Item>(['close', 'ISSUE-1', '--outcome', 'deferred', '--reason', 'Await new evidence', ...actor]);
    assert.equal(closed.outcome, 'deferred');
    assert.equal(closed.column, 'done');
    assert.deepEqual(closed.active_agents, []);
    const reopened = await cli<Item>(['reopen', 'ISSUE-1', '--reason', 'Evidence arrived', ...actor]);
    assert.equal(reopened.column, 'backlog');
    assert.equal(reopened.outcome, null);
    assert.equal(reopened.muted, false);
    assert.equal(reopened.pinned, false);
    assert.equal(reopened.stage_budget?.total_turns, 2);
    assert.equal(reopened.stage_budget?.total_tokens, 120);
    await cli(['mute', 'ISSUE-1', ...actor]);
    assert.deepEqual((await cli<Item[]>(['ready', '--domain', 'runtime'])).map(item => item.id), ['ISSUE-1']);
    assert.equal((await show()).version, reopened.version);
    await cli(['unmute', 'ISSUE-1', ...actor]);
    const revisions = await cli<{ revisions: { version: number; title: string }[] }>(['revisions', 'ISSUE-1']);
    assert.equal(revisions.revisions.at(-1)?.version, reopened.version);
    const activityLog = await cli<RecordPage>(['log', 'ISSUE-1', '--limit', '1']);
    assert.deepEqual(activityLog.records.map(record => record.record_id), [first.record_id]);
    assert.equal(activityLog.next_after, first.record_id);
    assert(activityLog.timeline.some(event => event.body_md?.includes('Await new evidence')));
    assert(activityLog.timeline.some(event => event.body_md?.includes('Evidence arrived')));

    const concurrentCard = await cli<Item>(['create', 'ISSUE-3', '--title', 'Independent concurrent review', '--domain', 'collaboration']);
    const writerAttempts = await Promise.allSettled(['writer-1', 'writer-2'].map(agent => cli<Item>(['claim', 'ISSUE-3',
      '--agent-id', agent, '--if-version', String(concurrentCard.version)])));
    assert.equal(writerAttempts.filter(result => result.status === 'fulfilled').length, 1);
    const failedWriter = writerAttempts.find(result => result.status === 'rejected');
    assert(failedWriter?.status === 'rejected' && failedWriter.reason instanceof Error);
    assert.match(failedWriter.reason.message, /version conflict/);
    const writerCard = await cli<Item>(['show', 'ISSUE-3']);
    assert.equal(writerCard.active_agents?.length, 1);
    const writer = writerCard.active_agents![0].agent_id;
    for (const reviewer of ['reviewer-1', 'reviewer-2']) await cli(['claim', 'ISSUE-3', '--role', 'reviewer', '--agent-id', reviewer]);
    const beforeReviews = await cli<Item>(['show', 'ISSUE-3']);
    const reviewArgs = (reviewer: string, observedVersion: number) => ['append', 'ISSUE-3', '--kind', 'review',
      '--body', `Independent findings from ${reviewer}`, '--idempotency-key', `receipt-${reviewer}`,
      '--if-version', String(observedVersion), '--agent-id', reviewer];
    const reviewers = ['reviewer-1', 'reviewer-2'];
    const reviewAttempts = await Promise.allSettled(reviewers.map(reviewer => cli<RecordReceipt>(reviewArgs(reviewer, beforeReviews.version))));
    assert.equal(reviewAttempts.filter(result => result.status === 'fulfilled').length, 1);
    const rejectedReviewIndex = reviewAttempts.findIndex(result => result.status === 'rejected');
    const failedReview = reviewAttempts[rejectedReviewIndex];
    assert(failedReview.status === 'rejected' && failedReview.reason instanceof Error);
    assert.match(failedReview.reason.message, /version conflict/);
    const afterFirstReview = await cli<Item>(['show', 'ISSUE-3']);
    assert.equal(afterFirstReview.version, beforeReviews.version + 1);
    await cli<RecordReceipt>(reviewArgs(reviewers[rejectedReviewIndex], afterFirstReview.version));
    const reviewedCard = await cli<Item>(['show', 'ISSUE-3']);
    assert.deepEqual(reviewedCard.records?.map(record => record.agent_id).sort(), reviewers);
    assert.equal(reviewedCard.active_agents?.find(agent => agent.role === 'author')?.agent_id, writer);
    await assert.rejects(cli(['stage', 'ISSUE-3', 'implement', '--reason', 'Reviewer must not seize workflow',
      '--agent-id', 'reviewer-1']), /claimed by another agent|writer role/);
    await assert.rejects(cli(['doc', 'ISSUE-3', '--type', 'design', '--body', 'Reviewer must not overwrite design',
      '--agent-id', 'reviewer-1']), /claimed by another agent|writer role/);
    assert.deepEqual(await cli<Item>(['show', 'ISSUE-3']), reviewedCard);
    const writerReceipt = await cli<RecordReceipt>(['append', 'ISSUE-3', '--body', 'Writer acknowledged both reviews',
      '--kind', 'evidence', '--agent-id', writer]);
    assert.equal(writerReceipt.version, reviewedCard.version + 1);
    assert.equal((await cli<RecordPage>(['log', 'ISSUE-3', '--kind', 'review'])).records.length, 2);

    const harness = path.join(config, 'kanban', 'harness');
    await mkdir(path.join(harness, 'common'), { recursive: true });
    await mkdir(path.join(harness, 'profiles', 'default', 'references'), { recursive: true });
    await writeFile(path.join(harness, 'common', 'design.md'), '# Shared design\n\nUse exact evidence.');
    await writeFile(path.join(harness, 'profiles', 'default', 'design.md'), '# Native design\n\nKeep one owner.');
    await writeFile(path.join(harness, 'profiles', 'default', 'references', 'review.md'), '# Review\n\nReview independently.');
    const sourceGuide = (await cli<GuidePage>(['guide', 'design', '--owner', 'default'])).guides[0];
    assert.match(sourceGuide.body_md, /Shared design/);
    assert.match(sourceGuide.body_md, /Keep one owner/);
    const edited = await cli<KanbanGuide>(['guide-update', 'design', '--body-file', evidence, '--owner', 'default', '--note', 'Clarify evidence']);
    assert.equal(edited.rev_no, sourceGuide.rev_no + 1);
    assert.equal(edited.has_overlay, true);
    assert.match(edited.body_md, /Shared design/);
    assert.match(edited.body_md, /中文与精确版本/);
    await assert.rejects(cli(['guide-update', 'design', '--body', 'Stale edit', '--if-rev', String(sourceGuide.rev_no),
      '--if-sha256', sourceGuide.sha256]), /revision or source changed/);
    const guideBody = path.join(config, 'long-guide.md');
    await writeFile(guideBody, 'x'.repeat(100001));
    const largeGuide = await cli<KanbanGuide>(['guide-update', 'design', '--body-file', guideBody]);
    assert.equal(largeGuide.personal_md.length, 100001);
    const cleared = await cli<KanbanGuide>(['guide-update', 'design', '--body', '']);
    assert.equal(cleared.personal_md, '');
    assert.match(cleared.body_md, /Shared design/);
    const reset = await cli<KanbanGuide>(['guide-update', 'design', '--reset']);
    assert.equal(reset.has_overlay, false);
    assert.equal(reset.rev_no, cleared.rev_no + 1);
    const reference = await cli<{ title: string; body_md: string }>(['reference', 'profiles/default/references/review.md']);
    assert.equal(reference.title, 'Review');
    assert.match(reference.body_md, /Review independently/);
    const nativePrime = await cli<GuidePage>(['prime']);
    assert.equal(nativePrime.guides.length, 1);
    assert.match(nativePrime.guides[0].body_md, /Keep one owner/);
  } finally {
    server.closeAllConnections();
    try { if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
    finally { await rm(config, { recursive: true, force: true }); }
  }
});
