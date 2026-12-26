import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runKanbanCli } from '../kanban-cli.cts';

interface Call { path: string; options?: { method: string; body: unknown } }
const digest = 'a'.repeat(64);
function client(response: unknown = { version: 7 }) {
  const calls: Call[] = [];
  const request = async <Result>(pathname: string, options?: Call['options']): Promise<Result> => {
    calls.push({ path: pathname, options });
    return (pathname.startsWith('/api/kanban/guides?')
      ? { guides: [{ slug: 'design', rev_no: 3, sha256: digest }] } : response) as Result;
  };
  return { calls, run: (args: string[]) => runKanbanCli(args, request) };
}
const actor = ['--agent-id', 'agent-1'];
const version = ['--if-version', '7'];

test('native Kanban list and readiness carry encoded filters to authoritative reads', async () => {
  const fixture = client();
  for (const command of ['board', 'list', 'ls', 'ready']) {
    await fixture.run([command, '--domain', 'runtime', '--column', 'backlog', '--stage', 'design', '--priority', 'high',
      '--outcome', 'deferred', '--tag', 'C++', '--agent', 'agent-2', '--assignee', 'Review team', '--q', 'two words',
      '--limit', '12', '--include-archived']);
    const last = fixture.calls.at(-1)!;
    const url = new URL(last.path, 'http://fixture.invalid');
    assert.equal(url.pathname, '/api/kanban/' + (command === 'list' || command === 'ls' ? 'items' : command));
    assert.equal(url.searchParams.get('tag'), 'C++');
    assert.equal(url.searchParams.get('assignee'), 'Review team');
    assert.equal(url.searchParams.get('q'), 'two words');
    assert.equal(url.searchParams.get('limit'), '12');
    assert.equal(url.searchParams.get('include_archived'), 'true');
    assert.equal(last.options, undefined);
  }
});

test('claim next preserves filters in one atomic allocation instead of a read-claim sequence', async () => {
  const fixture = client();
  await fixture.run(['claim', '--next', '--domain', 'runtime', '--tag', 'reconnect', '--priority', 'high',
    '--focus', 'Verify restart', ...actor]);
  assert.deepEqual(fixture.calls, [{ path: '/api/kanban/claim', options: { method: 'POST', body: {
    op: 'claim', actor: 'agent-1', role: 'author', focus: 'Verify restart',
    filters: { domain: 'runtime', priority: 'high', tag: 'reconnect' },
  } } }]);
});

test('record pagination and immutable document, summary and card revisions use dedicated reads', async () => {
  const fixture = client();
  await fixture.run(['log', 'ISSUE-1', '--after', 'record-2', '--limit', '20', '--kind', 'correction']);
  await fixture.run(['doc', 'ISSUE-1', '--type', 'test', '--version', '2']);
  await fixture.run(['doc', 'ISSUE-1', '--type', 'design']);
  await fixture.run(['summaries', 'ISSUE-1', '--version', '3']);
  await fixture.run(['revisions', 'ISSUE-1']);
  assert.deepEqual(fixture.calls.map(call => call.path), [
    '/api/kanban/items/ISSUE-1/records?after=record-2&limit=20&kind=correction',
    '/api/kanban/items/ISSUE-1/docs/test_report?version=2', '/api/kanban/items/ISSUE-1/docs/design',
    '/api/kanban/items/ISSUE-1/summaries?version=3', '/api/kanban/items/ISSUE-1/revisions',
  ]);
  assert(fixture.calls.every(call => call.options === undefined));
});

test('log preserves activity timeline alongside immutable record pagination in one authoritative response', async () => {
  const response = { records: [{ record_id: 'record-1', body_md: 'Verified evidence' }], next_after: 'record-1',
    timeline: [{ kind_label: 'move', body_md: 'Ready for review' }] };
  const fixture = client(response);
  assert.deepEqual(await fixture.run(['log', 'ISSUE-1', '--limit', '1']), response);
  assert.deepEqual(fixture.calls, [{ path: '/api/kanban/items/ISSUE-1/records?limit=1', options: undefined }]);
});

test('append preserves record identity, references and usage with a caller supplied CAS version', async () => {
  const fixture = client({ record_id: 'record-8', version: 8 });
  const result = await fixture.run(['append', 'ISSUE-1', '--body', 'Corrected evidence', '--references', 'record-1, record-3',
    '--kind', 'correction', '--idempotency-key', 'correction-1', '--turns', '2', '--tokens', '80', ...actor, ...version]);
  assert.deepEqual(result, { record_id: 'record-8', version: 8 });
  assert.deepEqual(fixture.calls, [{ path: '/api/kanban/items/ISSUE-1/records', options: { method: 'POST', body: {
    actor: 'agent-1', body: 'Corrected evidence', references: ['record-1', 'record-3'], kind: 'correction',
    idempotency_key: 'correction-1', turns: 2, tokens: 80, expected_version: 7,
  } } }]);
});

test('summary requires explicit card and latest-record boundaries and sends one CAS action', async () => {
  const fixture = client();
  await fixture.run(['summary', 'ISSUE-1', '--through', 'record-8', '--body', 'Consolidated evidence', ...actor, ...version]);
  assert.deepEqual(fixture.calls, [{ path: '/api/kanban/items/ISSUE-1/actions', options: { method: 'POST', body: {
    expected_version: 7, action: { op: 'summarize', actor: 'agent-1', body: 'Consolidated evidence', through: 'record-8' },
  } } }]);
  const invalid = client();
  await assert.rejects(invalid.run(['summarize', 'ISSUE-1', '--through', 'record-8', '--body', 'Missing version', ...actor]), /--if-version/);
  await assert.rejects(invalid.run(['summarize', 'ISSUE-1', '--body', 'Missing through', ...actor, ...version]), /--through/);
  assert.deepEqual(invalid.calls, []);
});

test('metadata flags preserve false values and column edits remain one legal transition', async () => {
  const fixture = client();
  await fixture.run(['update', 'ISSUE-1', '--title', 'New title', '--summary', '', '--priority', 'low', '--assignee', '',
    '--tags', 'one,two', '--metric', 'Measured 20 ms', '--unblocked', '--unarchive', '--branch', 'main', '--flag', 'checked', ...actor, ...version]);
  assert.deepEqual(fixture.calls[0].options?.body, { expected_version: 7, action: {
    op: 'update', actor: 'agent-1', reason: 'Updated from Kanban CLI', patch: {
      title: 'New title', summary: '', priority: 'low', assignee: '', tags: ['one', 'two'], impact_metric: 'Measured 20 ms',
      is_blocked: false, archived: false, branch: 'main', flag: 'checked',
    },
  } });
  await fixture.run(['update', 'ISSUE-1', '--column', 'review', '--reason', 'Verification passed', ...actor, ...version]);
  assert.deepEqual(fixture.calls[1].options?.body, { expected_version: 7, action: {
    op: 'move', actor: 'agent-1', column: 'review', reason: 'Verification passed',
  } });
  await assert.rejects(fixture.run(['update', 'ISSUE-1', '--column', 'review', '--title', 'Cannot split writes', ...actor]), /separately/);
  assert.equal(fixture.calls.length, 2);
});

test('artifact and item links remain separate typed mutations', async () => {
  const fixture = client();
  const commands = [
    ['link', '--kind', 'cr', '--ref', 'CR-8', '--url', 'https://example.org/review/8'],
    ['unlink', '--ref', 'CR-8'],
    ['link', '--rel', 'blocked_by', '--target', 'ISSUE-2', '--note', 'Needs prerequisite'],
    ['unlink', '--rel', 'blocked_by', '--target', 'ISSUE-2'],
  ];
  for (const [command, ...flags] of commands) await fixture.run([command, 'ISSUE-1', ...flags, ...actor, ...version]);
  assert.deepEqual(fixture.calls.map(call => call.options?.body), [
    { expected_version: 7, action: { op: 'link', actor: 'agent-1', kind: 'cr', ref: 'CR-8', url: 'https://example.org/review/8' } },
    { expected_version: 7, action: { op: 'unlink', actor: 'agent-1', ref: 'CR-8' } },
    { expected_version: 7, action: { op: 'link', actor: 'agent-1', rel: 'blocked_by', target: 'ISSUE-2', note: 'Needs prerequisite' } },
    { expected_version: 7, action: { op: 'unlink', actor: 'agent-1', rel: 'blocked_by', target: 'ISSUE-2' } },
  ]);
});

test('outcomes, reopening and shared pins use the matching card actions', async () => {
  const fixture = client();
  await fixture.run(['close', 'ISSUE-1', '--outcome', 'duplicate', '--duplicate-of', 'ISSUE-2', '--reason', 'Same issue', ...actor, ...version]);
  await fixture.run(['close', 'ISSUE-1', '--reason', 'Approved', ...actor, ...version]);
  await fixture.run(['reopen', 'ISSUE-1', '--column', 'doing', '--reason', 'New evidence', ...actor, ...version]);
  for (const command of ['pin', 'unpin']) await fixture.run([command, 'ISSUE-1', ...actor, ...version]);
  assert.deepEqual(fixture.calls[0].options?.body, { expected_version: 7, action: {
    op: 'close', actor: 'agent-1', outcome: 'duplicate', duplicate_of: 'ISSUE-2', reason: 'Same issue',
  } });
  assert.deepEqual(fixture.calls[1].options?.body, { expected_version: 7, action: {
    op: 'close', actor: 'agent-1', outcome: 'resolved', reason: 'Approved',
  } });
  assert.deepEqual(fixture.calls[2].options?.body, { expected_version: 7, action: {
    op: 'reopen', actor: 'agent-1', column: 'doing', reason: 'New evidence',
  } });
  assert.deepEqual(fixture.calls.slice(3).map(call => call.options?.body), [
    { expected_version: 7, action: { op: 'update', actor: 'agent-1', reason: 'Updated from Kanban CLI', patch: { pinned: true } } },
    { expected_version: 7, action: { op: 'update', actor: 'agent-1', reason: 'Updated from Kanban CLI', patch: { pinned: false } } },
  ]);
});

test('personal mute uses the authenticated preference scope and its own zero-based CAS version', async () => {
  const fixture = client({ muted: false, version: 0 });
  await fixture.run(['mute', 'ISSUE-1', ...actor]);
  assert.deepEqual(fixture.calls, [
    { path: '/api/kanban/preferences/ISSUE-1', options: undefined },
    { path: '/api/kanban/preferences/ISSUE-1', options: { method: 'PUT', body: { muted: true, expected_version: 0 } } },
  ]);
  const explicit = client();
  await explicit.run(['unmute', 'ISSUE-1', '--if-version', '0', ...actor]);
  assert.deepEqual(explicit.calls, [{ path: '/api/kanban/preferences/ISSUE-1', options: {
    method: 'PUT', body: { muted: false, expected_version: 0 },
  } }]);
  for (const invalidVersion of [-1, 0.5, '0', undefined]) {
    const invalid = client({ muted: false, version: invalidVersion });
    await assert.rejects(invalid.run(['mute', 'ISSUE-1']), /preference version/);
    assert.equal(invalid.calls.length, 1);
    assert.equal(invalid.calls[0].options, undefined);
  }
});

test('reviewer record requests retain review kind and immutable caller identity', async () => {
  const fixture = client();
  await fixture.run(['append', 'ISSUE-1', '--body', 'Independent review evidence', '--kind', 'review',
    '--references', 'record-1', '--idempotency-key', 'review-1', ...actor, ...version]);
  assert.deepEqual(fixture.calls, [{ path: '/api/kanban/items/ISSUE-1/records', options: { method: 'POST', body: {
    actor: 'agent-1', body: 'Independent review evidence', references: ['record-1'], kind: 'review',
    idempotency_key: 'review-1', expected_version: 7,
  } } }]);
});

test('body files and JSON patches are explicit inputs and clean up their exact fixture', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'farming-kanban-cli-'));
  try {
    const markdown = path.join(root, 'evidence.md');
    const patch = path.join(root, 'patch.json');
    await writeFile(markdown, '# Evidence\n\n中文确认');
    await writeFile(patch, JSON.stringify({ title: 'Updated from file', tags: ['verified'] }));
    const fixture = client();
    await fixture.run(['doc', 'ISSUE-1', '--type', 'refine', '--body-file', markdown, ...actor, ...version]);
    assert.deepEqual(fixture.calls[0].options?.body, { expected_version: 7, action: {
      op: 'doc', actor: 'agent-1', type: 'walkthrough', body: '# Evidence\n\n中文确认',
    } });
    await fixture.run(['update', 'ISSUE-1', '--file', patch, ...actor, ...version]);
    assert.deepEqual(fixture.calls[1].options?.body, { expected_version: 7, action: {
      op: 'update', actor: 'agent-1', reason: 'Updated from Kanban CLI', patch: { title: 'Updated from file', tags: ['verified'] },
    } });
    await assert.rejects(fixture.run(['comment', 'ISSUE-1', '--body', 'Two sources', '--body-file', markdown, ...actor]), /not both/);
    await writeFile(patch, JSON.stringify({ muted: true }));
    await assert.rejects(fixture.run(['update', 'ISSUE-1', '--file', patch, ...actor, ...version]), /muted/);
    await writeFile(patch, '[]');
    await assert.rejects(fixture.run(['create', 'ISSUE-1', '--title', 'Invalid', '--file', patch]), /JSON object/);
    assert.equal(fixture.calls.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('generic guide and reference reads encode targets and guide edits preserve observed revision and digest', async () => {
  const fixture = client();
  await fixture.run(['prime', '--owner', 'default']);
  await fixture.run(['guide', 'design', '--owner', 'default', '--stage', 'doing']);
  await fixture.run(['reference', 'profiles/default/references/review.md']);
  await fixture.run(['guide-update', 'design', '--owner', 'default', '--body', 'New guide', '--note', 'Verified edit']);
  assert.deepEqual(fixture.calls.map(call => call.path), [
    '/api/kanban/prime?owner=default', '/api/kanban/guides?owner=default&slug=design&stage=doing',
    '/api/kanban/harness-reference?path=profiles%2Fdefault%2Freferences%2Freview.md',
    '/api/kanban/guides?owner=default&slug=design', '/api/kanban/guides/design',
  ]);
  const mutation = fixture.calls.at(-1)!;
  assert.equal(mutation.options?.method, 'PUT');
  assert.deepEqual(JSON.parse(JSON.stringify(mutation.options?.body)), {
    owner: 'default', body_md: 'New guide', change_note: 'Verified edit', expected_rev: 3, expected_sha256: digest,
  });
  const explicit = client();
  await explicit.run(['guide-update', 'design', '--reset', '--if-rev', '1', '--if-sha256', digest]);
  assert.equal(explicit.calls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(explicit.calls[0].options?.body)), { reset: true, expected_rev: 1, expected_sha256: digest });
});

test('invalid positional arguments, numbers, conflicting modes and unsupported flags fail before any request', async () => {
  const fixture = client();
  const invalid = [
    ['board', 'unexpected'], ['show', '../ISSUE'], ['show', 'ISSUE-1', '--limit', '10'],
    ['ready', '--limit', '0'], ['log', 'ISSUE-1', '--limit', '501'], ['log', 'ISSUE-1', '--limit', 'NaN'],
    ['claim', 'ISSUE-1', '--next', ...actor], ['claim', '--next', ...version, ...actor],
    ['stage', 'ISSUE-1', 'design', '--turns', '-1', '--reason', 'Invalid', ...actor],
    ['comment', 'ISSUE-1', '--body', 'Test', '--if-version', '', ...actor],
    ['doc', 'ISSUE-1', '--type', 'unknown'], ['doc', 'ISSUE-1', '--type', 'custom', '--body', 'Text', ...actor],
    ['doc', 'ISSUE-1', '--type', 'constructor', '--board', 'studio'], ['summaries', 'ISSUE-1', '--version', '0'],
    ['update', 'ISSUE-1', '--blocked', '--unblocked', ...actor],
    ['link', 'ISSUE-1', '--rel', 'related', '--ref', 'CR-1', ...actor],
    ['link', 'ISSUE-1', '--kind', 'cr', '--ref', 'CR-1', '--url', 'javascript:alert(1)', ...actor],
    ['reference', '../secrets'], ['guide-update', 'design', '--if-rev', '2', '--body', 'Missing digest'],
    ['guide-update', 'design', '--if-rev', '2', '--if-sha256', 'bad', '--body', 'Invalid digest'],
    ['guide-update', 'design', '--reset', '--body', 'Contradiction'],
    ['guide-update', 'design', '--reset', '--if-rev', '0', '--if-sha256', digest],
    ['guide-update', 'design', '--ordinal', '10001'],
    ['mute', 'ISSUE-1', '--if-version', '-1'], ['mute', 'ISSUE-1', '--if-version', '0.5'],
    ['mute', 'ISSUE-1', '--if-version', ''], ['unmute', 'ISSUE-1', '--body', 'Not shared metadata'],
  ];
  for (const args of invalid) await assert.rejects(fixture.run(args), error => error instanceof Error, args.join(' '));
  assert.deepEqual(fixture.calls, []);
});

test('version conflicts and ambiguous mutation outcomes never cause automatic replay', async () => {
  for (const message of ['409: Kanban version conflict', 'Transport timed out; outcome is uncertain']) {
    for (const args of [['comment', 'ISSUE-1', '--body', 'One intent', ...actor], ['mute', 'ISSUE-1', ...actor]]) {
      const calls: Call[] = [];
      const request = async <Result>(pathname: string, options?: Call['options']): Promise<Result> => {
        calls.push({ path: pathname, options });
        if (!options) return { version: 7 } as Result;
        throw new Error(message);
      };
      await assert.rejects(runKanbanCli(args, request), error => error instanceof Error && error.message === message);
      assert.equal(calls.filter(call => call.options).length, 1);
      assert.equal(calls.length, 2);
    }
  }
});
