import test from 'node:test';
import assert from 'node:assert/strict';
import { kanbanDirectory } from '../kanban-directory.cjs';
import type { KanbanDetail } from '../../shared/kanban.js';

function card(id: string, overrides: Partial<KanbanDetail> = {}): KanbanDetail {
  return {
    id,
    title: `Card ${id}`,
    column: 'doing',
    priority: 'medium',
    version: 1,
    ...overrides,
  };
}

test('kanbanDirectory orders online working, online resting, then recent historical with counts and filters', () => {
  const items: KanbanDetail[] = [
    card('OPT-1', {
      historical_agents: [
        { agent_id: 'agent-1', display_name: 'oldest-worker', provider: 'codex', model: 'gpt-5.4' },
        { agent_id: 'agent-200', display_name: 'recent-worker', provider: 'antigravity', model: 'gemini-4', worktree: '/tmp/wt/recent' },
      ],
      records: [
        { record_id: 'record-1', item_id: 'OPT-1', agent_id: 'agent-1', kind: 'note', body_md: 'early', references: [], created_at: '2026-11-16T05:00:00Z', version: 1 },
        { record_id: 'record-2', item_id: 'OPT-1', agent_id: 'agent-200', kind: 'note', body_md: 'newer', references: [], created_at: '2026-12-02T12:00:00Z', version: 2 },
      ],
    }),
    card('RT-69', {
      active_agents: [
        {
          agent_id: 'agent-719',
          display_name: 'resting-bee',
          provider: 'codex',
          model: 'gpt-6.1-sol',
          role: 'author',
          mode: 'resting',
          alive: true,
          focus: 'Waiting on benchmark output',
          updated_at: '2026-12-03T07:56:00Z',
        },
      ],
    }),
    card('OPT-137', {
      active_agents: [
        {
          agent_id: 'agent-850',
          display_name: 'working-bee',
          provider: 'codex',
          model: 'gpt-6.2-astra',
          role: 'reviewer',
          mode: 'working',
          alive: true,
          focus: 'Auditing bucket shuffle plan',
          updated_at: '2026-12-03T08:01:00Z',
        },
      ],
    }),
  ];

  const all = kanbanDirectory(items) as { agents: Array<{ agent_id: string; active_issues?: Array<{ issue_id: string }> }>; counts: Record<string, number>; next_after: string | null };
  assert.deepEqual(all.agents.map(a => a.agent_id), ['agent-850', 'agent-719', 'agent-200', 'agent-1']);
  assert.deepEqual(all.counts, { total: 4, online: 2, working: 1, resting: 1, matched: 4 });
  assert.equal(all.next_after, null);
  assert.deepEqual(all.agents[0].active_issues?.map(x => x.issue_id), ['OPT-137']);

  const online = kanbanDirectory(items, undefined, { status: 'online' }) as { agents: Array<{ agent_id: string }>; counts: Record<string, number> };
  assert.deepEqual(online.agents.map(a => a.agent_id), ['agent-850', 'agent-719']);
  assert.deepEqual(online.counts, { total: 4, online: 2, working: 1, resting: 1, matched: 2 });

  const byIssue = kanbanDirectory(items, undefined, { q: 'RT-69' }) as { agents: Array<{ agent_id: string }>; counts: Record<string, number> };
  assert.deepEqual(byIssue.agents.map(a => a.agent_id), ['agent-719']);
  assert.equal(byIssue.counts.total, 1);

  const byWorktree = kanbanDirectory(items, undefined, { q: 'wt/recent' }) as { agents: Array<{ agent_id: string }> };
  assert.deepEqual(byWorktree.agents.map(a => a.agent_id), ['agent-200']);

  const page1 = kanbanDirectory(items, undefined, { limit: 2 }) as { agents: Array<{ agent_id: string }>; next_after: string | null };
  assert.deepEqual(page1.agents.map(a => a.agent_id), ['agent-850', 'agent-719']);
  assert.equal(page1.next_after, 'offset:2');
  const page2 = kanbanDirectory(items, undefined, { limit: 2, after: page1.next_after! }) as { agents: Array<{ agent_id: string }>; next_after: string | null };
  assert.deepEqual(page2.agents.map(a => a.agent_id), ['agent-200', 'agent-1']);
  assert.equal(page2.next_after, null);
});
