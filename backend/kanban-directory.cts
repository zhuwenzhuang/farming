import type { DirectoryAgent, KanbanDetail } from '../shared/kanban.js';

export type KanbanDirectoryQuery = {
  after?: string;
  status?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

function agentLiveRank(entry: DirectoryAgent): number {
  if (!entry.alive) return 2;
  return entry.mode === 'resting' ? 1 : 0;
}

function compareAgentIdsDesc(a: string, b: string): number {
  const ma = /^agent-(\d+)$/.exec(a);
  const mb = /^agent-(\d+)$/.exec(b);
  if (ma && mb) return Number(mb[1]) - Number(ma[1]);
  return b.localeCompare(a);
}

function matchesSearch(entry: DirectoryAgent, qLower: string): boolean {
  if (!qLower) return true;
  const haystacks = [
    entry.agent_id,
    entry.display_name || '',
    entry.provider || '',
    entry.model || '',
    entry.owner || '',
    entry.provider_session_id || '',
    entry.worktree || '',
    entry.focus || '',
    ...(entry.issue_ids || []),
    ...(entry.active_issues || []).map(item => `${item.issue_id} ${item.focus || ''}`),
  ];
  return haystacks.some(value => value.toLowerCase().includes(qLower));
}

function matchesStatus(entry: DirectoryAgent, status: string): boolean {
  const rank = agentLiveRank(entry);
  if (status === 'online' || status === 'alive' || status === 'active') return rank < 2;
  if (status === 'working') return rank === 0;
  if (status === 'resting') return rank === 1;
  if (status === 'historical' || status === 'offline') return rank === 2;
  return true;
}

// Project the directory from the same persisted claims and contributions as card detail.
export function kanbanDirectory(
  items: KanbanDetail[],
  selected?: string,
  afterOrQuery: string | KanbanDirectoryQuery = '',
) {
  const query: KanbanDirectoryQuery = typeof afterOrQuery === 'string'
    ? { after: afterOrQuery }
    : (afterOrQuery || {});
  const agents = new Map<string, DirectoryAgent>();
  for (const item of items) {
    const contributors = [...(item.records || []).map(record => record.agent_id),
      ...(item.timeline || []).filter(event => ['append', 'doc', 'comment', 'summarize'].includes(event.kind_label || ''))
        .map(event => event.agent_id || event.author || '')].filter(id => id && id !== 'user');
    const participants = [...(item.historical_agents || []), ...(item.active_agents || []), ...contributors.map(agent_id => ({ agent_id }))];
    const seen = new Set<string>();
    for (const participant of participants) {
      const id = participant.agent_id;
      const active = item.active_agents?.find(agent => agent.agent_id === id);
      const existing = agents.get(id);
      if (seen.has(id)) continue;
      seen.add(id);
      const entry: DirectoryAgent = existing || {
        ...participant,
        issue_ids: [],
        active_issues: [],
        alive: false,
        record_count: 0,
        mode: 'resting',
      };
      if (active) {
        const isAlive = active.alive !== false;
        const nextMode = active.mode === 'resting' ? 'resting' : 'working';
        const mergedMode = entry.alive && entry.mode === 'working' ? 'working' : (isAlive ? nextMode : entry.mode);
        Object.assign(entry, active, { alive: entry.alive || isAlive, mode: mergedMode });
        if (isAlive) {
          (entry.active_issues ??= []).push({
            issue_id: item.id,
            role: active.role || 'author',
            mode: nextMode,
            focus: active.focus || '',
            worktree: active.worktree || '',
            updated_at: active.updated_at || null,
          });
        }
        if (active.updated_at && active.updated_at > (entry.last_activity_at || '')) {
          entry.last_activity_at = active.updated_at;
        }
      }
      if (!entry.issue_ids.includes(item.id)) entry.issue_ids.push(item.id);
      agents.set(id, entry);
    }
  }
  for (const item of items) {
    for (const record of item.records || []) {
      const entry = agents.get(record.agent_id);
      if (!entry) continue;
      entry.record_count++;
      if (record.created_at > (entry.last_contribution_at || '')) entry.last_contribution_at = record.created_at;
      if (record.created_at > (entry.last_activity_at || '')) entry.last_activity_at = record.created_at;
      if (selected === record.agent_id) {
        (entry.records ??= []).push({ record_id: record.record_id, item_id: item.id, body_md: record.body_md, created_at: record.created_at });
      }
    }
    for (const event of item.timeline || []) {
      if (!['append', 'doc', 'comment', 'summarize'].includes(event.kind_label || '') && !event.agent_id) continue;
      const id = event.agent_id || event.author || '';
      const entry = agents.get(id);
      if (!entry) continue;
      entry.record_count++;
      if (event.created_at && event.created_at > (entry.last_contribution_at || '')) entry.last_contribution_at = event.created_at;
      if (event.created_at && event.created_at > (entry.last_activity_at || '')) entry.last_activity_at = event.created_at;
      if (selected === id) {
        (entry.records ??= []).push({ record_id: event.uid, item_id: item.id, body_md: event.body_md || '', created_at: event.created_at });
      }
    }
  }
  if (selected !== undefined) {
    const entry = agents.get(selected);
    if (entry?.records) entry.records = entry.records.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 100);
    return entry;
  }

  const limit = Math.max(1, Math.min(500, Number(query.limit) || 100));
  const status = String(query.status || 'all').trim().toLowerCase() || 'all';
  const qLower = String(query.q || '').trim().toLowerCase();
  const rawAfter = String(query.after || '').trim();
  let offset = Math.max(0, Number(query.offset) || 0);
  let legacyAfter = '';
  if (rawAfter) {
    if (rawAfter.startsWith('offset:') && /^\d+$/.test(rawAfter.slice(7))) {
      offset = Math.max(0, Number(rawAfter.slice(7)));
    } else if (/^\d+$/.test(rawAfter)) {
      offset = Math.max(0, Number(rawAfter));
    } else {
      legacyAfter = rawAfter;
    }
  }

  const allEntries = Array.from(agents.values());
  const searched = allEntries.filter(entry => matchesSearch(entry, qLower));
  const filtered = searched.filter(entry => matchesStatus(entry, status));
  const counts = {
    total: searched.length,
    online: searched.filter(entry => agentLiveRank(entry) < 2).length,
    working: searched.filter(entry => agentLiveRank(entry) === 0).length,
    resting: searched.filter(entry => agentLiveRank(entry) === 1).length,
    matched: filtered.length,
  };

  if (legacyAfter && status === 'all' && !qLower) {
    const ordered = filtered.map(entry => entry.agent_id).sort().filter(id => id > legacyAfter);
    const page = ordered.slice(0, limit);
    return {
      agents: page.map(id => agents.get(id)!),
      next_after: ordered.length > page.length ? page.at(-1) : null,
      counts,
    };
  }

  const ordered = filtered.sort((a, b) => {
    const rankDiff = agentLiveRank(a) - agentLiveRank(b);
    if (rankDiff !== 0) return rankDiff;
    const activityDiff = (b.last_activity_at || b.last_contribution_at || '').localeCompare(a.last_activity_at || a.last_contribution_at || '');
    if (activityDiff !== 0) return activityDiff;
    return compareAgentIdsDesc(a.agent_id, b.agent_id);
  });
  const page = ordered.slice(offset, offset + limit);
  const nextAfter = ordered.length > offset + page.length ? `offset:${offset + limit}` : null;
  return { agents: page, next_after: nextAfter, counts };
}
