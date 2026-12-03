"""Project a bounded history of card events, resource leases and agent presence."""
from __future__ import annotations

from datetime import datetime
from typing import Any


def fold_replay_window(rows, initial_items, pre_bee_history, pre_lease_events, *,
                       since_dt, eff_max, label_item, default_resource_type=''):
    """Fold omitted transitions into the initial snapshot before returning the bounded event window."""
    rows.sort(key=lambda row: (row['ts'], row['_sort']))
    total_available = len(rows)

    # Collapse runs of adjacent no-op events (e.g. repeated ledger notes) into one frame.
    collapsed: list[dict[str, Any]] = []
    repeat_key: tuple[str, str, str] | None = None
    repeat_last: datetime | None = None
    repeat_count = 0
    for row in rows:
        row_dt = row['_dt']
        key = (row['item_id'], row['kind'], row['summary'])
        if (
            collapsed
            and repeat_key == key
            and repeat_last is not None
            and row_dt is not None
            and (row_dt - repeat_last).total_seconds() <= 10
            and not row['patch']
            and row.get('item_snapshot') is None
            and row.get('resource') is None
            and row.get('kind') not in ('doc', 'cr', 'resource', 'instruction')
        ):
            repeat_count += 1
            repeat_last = row_dt
            collapsed[-1]['summary'] = f"{key[2]} (×{repeat_count})"
            if not collapsed[-1].get('agent_id') and row.get('agent_id'):
                collapsed[-1]['agent_id'] = row['agent_id']
                collapsed[-1]['agent_role'] = row.get('agent_role')
                collapsed[-1]['display_name'] = row.get('display_name')
                collapsed[-1]['actor_kind'] = row.get('actor_kind')
                collapsed[-1]['_aid'] = row.get('_aid')
            continue
        collapsed.append(row)
        if not row['patch'] and row.get('item_snapshot') is None and row.get('kind') not in ('doc', 'cr', 'resource', 'instruction'):
            repeat_key, repeat_last, repeat_count = key, row_dt, 1
        else:
            repeat_key, repeat_last, repeat_count = None, None, 0

    events = collapsed
    start_ref_dt = since_dt
    if len(collapsed) > eff_max:
        # Keep the newest frames and fold the dropped prefix into the initial state so the
        # final frame still matches the live board.
        positions = {it['id']: i for i, it in enumerate(initial_items)}
        for row in collapsed[:-eff_max]:
            item_id = row['item_id']
            row_dt = row.get('_dt')
            row_aid = row.get('_aid')
            if row_dt is not None and row_aid is not None:
                pre_bee_history.append((
                    row_dt,
                    item_id,
                    str(row_aid),
                    row.get('agent_role') or 'author',
                    str(row.get('summary') or ''),
                    row.get('event_type') == 'closed' or row.get('to_column') == 'done',
                ))
                if row.get('resource'):
                    r = row['resource']
                    pre_lease_events.append((
                        row_dt,
                        str(r.get('resource_type') or default_resource_type),
                        str(r.get('resource_id') or ''),
                        str(row_aid),
                        item_id,
                        str(r.get('purpose') or ''),
                        str(r.get('action') or 'acquired'),
                    ))
            pos = positions.get(item_id)
            snapshot = row.get('item_snapshot')
            if snapshot is not None:
                if pos is None:
                    positions[item_id] = len(initial_items)
                    initial_items.append(dict(snapshot))
                else:
                    initial_items[pos].clear()
                    initial_items[pos].update(snapshot)
                continue
            if pos is None:
                continue
            item = initial_items[pos]
            changed = False
            for field, ent in (row.get('patch') or {}).items():
                if isinstance(ent, dict) and 'to' in ent:
                    item[field] = ent['to']
                    changed = True
            if row.get('added_links'):
                cur_links = list(item.get('links') or [])
                seen_urls = {x.get('url') for x in cur_links if isinstance(x, dict)}
                for lk in row['added_links']:
                    if isinstance(lk, dict) and lk.get('url') not in seen_urls:
                        seen_urls.add(lk.get('url'))
                        cur_links.append(lk)
                item['links'] = cur_links
            if changed:
                label_item(item)
        events = collapsed[-eff_max:]
        if events and events[0].get('_dt') is not None:
            start_ref_dt = events[0]['_dt']
    return events, total_available, start_ref_dt


def initial_resource_leases(pre_lease_events, start_ref_dt, *, resource_label, resource_fields, format_time):
    # Reconstruct active resource leases at `start_ref_dt`.
    held_leases_map: dict[tuple[str, str], dict[str, Any]] = {}
    for ldt, r_type, r_id, aid_str, item_id, purpose, act in sorted(pre_lease_events, key=lambda x: x[0]):
        if ldt > start_ref_dt:
            continue
        k = (r_type, r_id)
        if act == 'released':
            held_leases_map.pop(k, None)
        else:
            held_leases_map[k] = {
                'resource_type': r_type,
                'resource_id': r_id,
                'label': resource_label(r_type, r_id),
                'agent_id': str(aid_str),
                'item_id': item_id,
                'purpose': str(purpose or ''),
                'acquired_at': format_time(ldt),
                **resource_fields(r_type, r_id),
            }
    return list(held_leases_map.values())


def attach_initial_bees(
    initial_items: list[dict[str, Any]],
    bee_history: list[tuple[datetime, str, str, str, str, bool]],
    ref_dt: datetime,
    agents_by_id: dict[str, dict[str, Any]],
    status_roles: dict[tuple[str, str], str],
    status_worktrees: dict[tuple[str, str], str],
    *,
    build_bee, format_time, parse_time,
    working_ttl: int,
    active_ttl: int,
) -> None:
    """Populate each initial replay item with bees actually active at `ref_dt`."""
    per_item: dict[str, dict[str, tuple[datetime, str, str, bool]]] = {}
    agent_latest: dict[str, tuple[datetime, str]] = {}
    for dt, item_id, agent_id_str, role, focus, is_close in sorted(bee_history, key=lambda x: x[0]):
        if dt > ref_dt:
            continue
        per_item.setdefault(item_id, {})[agent_id_str] = (dt, role, focus, is_close)
        agent_latest[agent_id_str] = (dt, item_id)

    for item in initial_items:
        item_id = item['id']
        touches = per_item.get(item_id) or {}
        bees: list[dict[str, Any]] = []
        for agent_id_str, (dt, role, focus, is_close) in touches.items():
            age = (ref_dt - dt).total_seconds()
            max_age = 600 if (is_close or item.get('column') == 'done') else active_ttl
            if age < 0 or age > max_age:
                continue
            latest = agent_latest.get(agent_id_str)
            moved_elsewhere = (
                latest is not None
                and latest[1] != item_id
                and (latest[0] - dt).total_seconds() > 120
            )
            mode = 'resting' if (moved_elsewhere or age > working_ttl) else 'working'
            bees.append(
                build_bee(
                    agent_id_str,
                    item_id,
                    agents_by_id,
                    status_roles,
                    status_worktrees,
                    role=role,
                    focus=focus,
                    mode=mode,
                    updated_at=format_time(dt),
                )
            )
        bees.sort(key=lambda b: (0 if b['mode'] == 'working' else 1, -(parse_time(b['updated_at']).timestamp() if parse_time(b['updated_at']) else 0.0)))
        item['active_agents'] = bees


def attach_held_resources(initial_items, initial_leases):
    # Attach any initial held resources onto matching initial bees.
    leases_by_item_agent: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for ls in initial_leases:
        leases_by_item_agent.setdefault((ls['item_id'], ls['agent_id']), []).append({
            'resource_type': ls['resource_type'],
            'resource_id': ls['resource_id'],
            'purpose': ls['purpose'],
            **({'machine_count': ls['machine_count']} if ls.get('machine_count') else {}),
        })
    for it in initial_items:
        for bee in (it.get('active_agents') or []):
            bee['resources'] = leases_by_item_agent.get((it['id'], bee['agent_id']), [])


def agent_catalog(agents_by_id, status_roles, status_worktrees):
    agents_catalog: dict[str, dict[str, Any]] = {}
    for aid_str, meta in sorted(agents_by_id.items()):
        roles_map = {st_item: r for (st_aid, st_item), r in status_roles.items() if st_aid == aid_str}
        wt_map = {st_item: wt for (st_aid, st_item), wt in status_worktrees.items() if st_aid == aid_str}
        agents_catalog[aid_str] = {
            **meta,
            'roles': roles_map,
            'worktrees': wt_map,
        }
    return agents_catalog


def finish_replay_events(events, is_review_verdict):
    milestone_kinds = {'created', 'moved', 'stage', 'cr', 'doc', 'resource', 'locked', 'instruction'}
    for row in events:
        res_info = row.get('resource')
        if isinstance(res_info, dict):
            row['resource_type'] = str(res_info.get('resource_type') or '')
            row['resource_id'] = str(res_info.get('resource_id') or '')
            row['resource_action'] = str(res_info.get('action') or '')
            row['purpose'] = str(res_info.get('purpose') or '')
            if res_info.get('machine_count'):
                row['machine_count'] = int(res_info['machine_count'])
        row['milestone'] = (
            row['kind'] in milestone_kinds
            or (
                row['kind'] == 'review'
                and (row.get('actor_kind') == 'human' or bool(is_review_verdict(row.get('summary') or '')))
            )
        )
        row.pop('_sort', None)
        row.pop('_dt', None)
        row.pop('_aid', None)

    return {
        'total_events': len(events),
        'milestones': sum(1 for e in events if e.get('milestone')),
        'created': sum(1 for e in events if e['kind'] == 'created'),
        'moved': sum(1 for e in events if e['kind'] == 'moved'),
        'stage': sum(1 for e in events if e['kind'] == 'stage'),
        'review': sum(1 for e in events if e['kind'] == 'review'),
        'instruction': sum(1 for e in events if e['kind'] == 'instruction'),
        'human': sum(1 for e in events if e.get('actor_kind') == 'human'),
        'evidence': sum(1 for e in events if e['kind'] == 'evidence'),
        'locked': sum(1 for e in events if e['kind'] == 'locked'),
        'cr': sum(1 for e in events if e['kind'] == 'cr'),
        'doc': sum(1 for e in events if e['kind'] == 'doc'),
        'resource': sum(1 for e in events if e['kind'] == 'resource' and (e.get('resource') or {}).get('action') == 'acquired'),
        'to_review': sum(1 for e in events if e['kind'] == 'moved' and e.get('to_column') == 'review'),
        'resolved': sum(1 for e in events if e['kind'] == 'moved' and e.get('to_column') == 'done' and ((e.get('patch') or {}).get('outcome', {}).get('to') or 'resolved') == 'resolved'),
        'stopped': sum(1 for e in events if e['kind'] == 'moved' and e.get('to_column') == 'done' and ((e.get('patch') or {}).get('outcome', {}).get('to') or 'resolved') != 'resolved'),
    }
