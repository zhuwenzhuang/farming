import type { DirectoryAgent, KanbanDetail } from '../shared/kanban.js';

// Project the directory from the same persisted claims and contributions as card detail.
export function kanbanDirectory(items: KanbanDetail[], selected?: string, after = '') {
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
      const entry: DirectoryAgent = existing || { ...participant, issue_ids: [], alive: false, record_count: 0, mode: 'resting' };
      if (active) Object.assign(entry, active, { alive: active.alive !== false });
      entry.issue_ids.push(item.id);
      agents.set(id, entry);
    }
  }
  for (const item of items) {
    for (const record of item.records || []) {
      const entry = agents.get(record.agent_id);
      if (!entry) continue;
      entry.record_count++;
      if (record.created_at > (entry.last_contribution_at || '')) entry.last_contribution_at = record.created_at;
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
  const ordered = Array.from(agents.keys()).sort().filter(id => id > after);
  const page = ordered.slice(0, 100);
  return { agents: page.map(id => agents.get(id)!), next_after: ordered.length > page.length ? page.at(-1) : null };
}
