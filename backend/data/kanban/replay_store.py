"""PostgreSQL history shared by board replay projections."""
from dataclasses import dataclass
from datetime import timedelta


def scope_replay_cards(items, eff_tag):
    tag_counts: dict[str, int] = {}
    for it in items:
        if it.get('archived'):
            continue
        seen_tags: set[str] = set()
        for raw_t in (it.get('tags') or []):
            low_t = str(raw_t or '').strip().lower()
            if low_t and low_t not in seen_tags:
                seen_tags.add(low_t)
                tag_counts[low_t] = tag_counts.get(low_t, 0) + 1
    available_tags = [
        {'value': k, 'label': k, 'count': cnt}
        for k, cnt in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    allowed_ids: set[str] | None = None
    if eff_tag:
        allowed_ids = {
            it['id']
            for it in items
            if any(str(t or '').strip().lower() == eff_tag for t in (it.get('tags') or []))
        }
    scoped_items = [it for it in items if allowed_ids is None or it['id'] in allowed_ids]
    return available_tags, allowed_ids, scoped_items


@dataclass
class ReplayRows:
    record_counts: dict[str, int]
    reverse_events: list[tuple]
    window_events: list[tuple]
    window_records: list[tuple]
    pre_records: list[tuple]
    pre_events: list[tuple]
    window_comments: list[tuple]
    all_docs: list[tuple]
    lease_rows: list[tuple]


def read_replay_rows(cur, since_dt, until_dt, pre_since_dt, allowed_ids):
    """Read reversible edits and the agent, document and lease facts for this time window."""
    lease_pre_dt = since_dt - timedelta(hours=6)
    doc_until_dt = until_dt + timedelta(seconds=120)
    record_counts: dict[str, int] = {}
    cur.execute(
        """
        SELECT kind, COUNT(*)
        FROM kanban_records
        WHERE created_at >= %s AND created_at <= %s
        GROUP BY kind
        """,
        (since_dt, until_dt),
    )
    for rk, rcnt in cur.fetchall():
        if rk:
            record_counts[str(rk)] = int(rcnt or 0)
    cur.execute(
        """
        SELECT id, item_id, event_type, actor, summary, diff, created_at
        FROM kanban_events
        WHERE created_at > %s
        ORDER BY created_at DESC, id DESC
        """,
        (since_dt,),
    )
    reverse_events = cur.fetchall()
    cur.execute(
        """
        SELECT id, item_id, event_type, actor, summary, diff, created_at
        FROM kanban_events
        WHERE created_at >= %s AND created_at <= %s
        ORDER BY created_at ASC, id ASC
        """,
        (since_dt, until_dt),
    )
    window_events = cur.fetchall()
    cur.execute(
        """
        SELECT r.id, r.item_id, r.kind, r.body_md, r.created_at,
               COALESCE(a.display_name, ''), r.agent_id
        FROM kanban_records r
        JOIN kanban_agents a ON a.id = r.agent_id
        WHERE r.created_at >= %s AND r.created_at <= %s
        ORDER BY r.created_at ASC, r.id ASC
        """,
        (since_dt, until_dt),
    )
    window_records = cur.fetchall()
    cur.execute(
        """
        SELECT r.item_id, r.kind, r.body_md, r.created_at, r.agent_id
        FROM kanban_records r
        WHERE r.created_at >= %s AND r.created_at < %s
        ORDER BY r.created_at ASC, r.id ASC
        """,
        (pre_since_dt, since_dt),
    )
    pre_records = cur.fetchall()
    cur.execute(
        """
        SELECT item_id, event_type, actor, summary, created_at
        FROM kanban_events
        WHERE created_at >= %s AND created_at < %s
        ORDER BY created_at ASC, id ASC
        """,
        (pre_since_dt, since_dt),
    )
    pre_events = cur.fetchall()
    cur.execute(
        """
        SELECT id, item_id, kind, COALESCE(author, ''), body_md, pinned, created_at
        FROM kanban_comments
        WHERE NOT archived AND created_at >= %s AND created_at <= %s
        ORDER BY created_at ASC, id ASC
        """,
        (since_dt, until_dt),
    )
    window_comments = cur.fetchall()
    cur.execute(
        """
        SELECT d.id, d.item_id, d.agent_id, d.doc_type, d.version,
               COALESCE(d.author, ''), d.body_md, d.created_at
        FROM kanban_docs d
        WHERE d.created_at >= %s AND d.created_at <= %s
        ORDER BY d.created_at ASC, d.id ASC
        """,
        (pre_since_dt, doc_until_dt),
    )
    all_docs = cur.fetchall()
    cur.execute(
        """
        SELECT l.resource_type, l.resource_id, l.agent_id, l.item_id,
               COALESCE(l.purpose, ''), l.active, l.acquired_at, l.updated_at, l.expires_at
        FROM kanban_resource_leases l
        WHERE l.item_id IS NOT NULL
          AND (l.updated_at >= %s OR l.acquired_at >= %s OR l.active = true)
        ORDER BY l.acquired_at ASC
        """,
        (lease_pre_dt, lease_pre_dt),
    )
    lease_rows = cur.fetchall()
    if allowed_ids is not None:
        reverse_events = [r for r in reverse_events if r[1] in allowed_ids]
        window_events = [r for r in window_events if r[1] in allowed_ids]
        window_records = [r for r in window_records if r[1] in allowed_ids]
        pre_records = [r for r in pre_records if r[0] in allowed_ids]
        pre_events = [r for r in pre_events if r[0] in allowed_ids]
        window_comments = [r for r in window_comments if r[1] in allowed_ids]
        all_docs = [r for r in all_docs if r[1] in allowed_ids]
        lease_rows = [r for r in lease_rows if r[3] in allowed_ids]
        record_counts = {}
        for r in window_records:
            rk = str(r[2] or '')
            if rk:
                record_counts[rk] = record_counts.get(rk, 0) + 1
    return ReplayRows(record_counts, reverse_events, window_events, window_records, pre_records,
                      pre_events, window_comments, all_docs, lease_rows)


def rewind_cards(state, reverse_events, fields, label_item):
    """Reconstruct card state at the start of the window, retaining later creation snapshots."""
    created_snapshots = {}
    for ev_id, item_id, event_type, _actor, _summary, raw_diff, _created_at in reverse_events:
        diff = raw_diff if isinstance(raw_diff, dict) else {}
        item = state.get(item_id)
        if event_type == 'created':
            if item is not None:
                snapshot = dict(item)
                snapshot['active_agents'] = []
                snapshot['link_warnings'] = []
                snapshot['link_mismatch_count'] = 0
                snapshot['stage_budget'] = None
                snapshot['recent_milestone'] = None
                label_item(snapshot)
                created_snapshots[int(ev_id)] = snapshot
                state.pop(item_id, None)
            continue
        if item is None:
            continue
        for field in fields:
            ent = diff.get(field)
            if isinstance(ent, dict) and 'from' in ent:
                item[field] = ent['from']
        label_item(item)
    return created_snapshots
