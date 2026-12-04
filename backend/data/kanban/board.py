"""Board projection and per-viewer caching for the PostgreSQL Kanban provider."""
from __future__ import annotations

from dataclasses import dataclass, field
from threading import Lock
import time
from typing import Any, Callable

from .postgres import PostgresKanban
from .timeline import build_timeline


@dataclass(frozen=True)
class WorkflowLabels:
    columns: dict[str, str]
    priorities: dict[str, str]
    stages: dict[str, str]
    domains: dict[str, str]
    outcomes: dict[str, str]
    budgets: dict[str, int]
    extra_facets: dict[str, str] = field(default_factory=dict)


def board_view(items, archived_total, labels: WorkflowLabels):
    columns: dict[str, list[dict[str, Any]]] = {c: [] for c in labels.columns}
    domain_counts: dict[str, int] = {}
    priority_counts: dict[str, int] = {}
    tag_counts: dict[str, int] = {}
    extra_counts: dict[str, dict[str, int]] = {name: {} for name in labels.extra_facets}
    outcome_counts: dict[str, int] = {}
    agent_counts: dict[str, int] = {}
    assignee_counts: dict[str, int] = {}
    stage_counts: dict[str, int] = {}
    unassigned_count = 0

    for it in items:
        col = it['column']
        if col in columns:
            columns[col].append(it)
        if col == 'doing' and it.get('stage'):
            st_k = it['stage']
            stage_counts[st_k] = stage_counts.get(st_k, 0) + 1
        dom = it['domain']
        domain_counts[dom] = domain_counts.get(dom, 0) + 1
        prio = it['priority']
        priority_counts[prio] = priority_counts.get(prio, 0) + 1
        for t in it['tags']:
            tag_counts[t] = tag_counts.get(t, 0) + 1
        for name, key in labels.extra_facets.items():
            value = it.get(key)
            if value:
                extra_counts[name][value] = extra_counts[name].get(value, 0) + 1
        if it['outcome']:
            outcome_counts[it['outcome']] = outcome_counts.get(it['outcome'], 0) + 1
        asg_label = str(it.get('assignee') or it.get('assignee_id') or '').strip()
        if asg_label:
            assignee_counts[asg_label] = assignee_counts.get(asg_label, 0) + 1
        else:
            unassigned_count += 1
        for aid in set(
            it.get('participant_ids', [])
            + [a['agent_id'] for a in it.get('active_agents', [])]
            + ([it['agent']] if it['agent'] else [])
        ):
            agent_counts[aid] = agent_counts.get(aid, 0) + 1

    assignee_facets = [
        {'value': a, 'label': a, 'count': cnt}
        for a, cnt in sorted(assignee_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    if unassigned_count > 0 and assignee_facets:
        assignee_facets.append({'value': 'unassigned', 'label': '未指派', 'count': unassigned_count})

    # Dynamic filter facets: ONLY include values that actually exist on the board (count > 0)
    facets = {
        'assignees': assignee_facets,
        'stages': [
            {'value': st, 'label': labels.stages[st], 'count': stage_counts[st]}
            for st in labels.stages
            if stage_counts.get(st, 0) > 0
        ],
        'domains': [
            {'value': d, 'label': f"{d} · {labels.domains[d]}", 'count': domain_counts[d]}
            for d in labels.domains
            if domain_counts.get(d, 0) > 0
        ],
        'priorities': [
            {'value': p, 'label': f"优先级:{labels.priorities[p]}", 'count': priority_counts[p]}
            for p in labels.priorities
            if priority_counts.get(p, 0) > 0
        ],
        'tags': [
            {'value': t, 'label': t, 'count': cnt}
            for t, cnt in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        **{name: [{'value': value, 'label': value, 'count': count}
                  for value, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))]
           for name, counts in extra_counts.items()},
        'outcomes': [
            {'value': o, 'label': labels.outcomes[o], 'count': outcome_counts[o]}
            for o in labels.outcomes
            if outcome_counts.get(o, 0) > 0
        ],
        'agents': [
            {'value': a, 'label': a, 'count': cnt}
            for a, cnt in sorted(agent_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
    }

    ready_high = sum(
        1 for it in columns['backlog'] if it['priority'] == 'high' and not it['is_blocked']
    )
    ready_total = sum(
        1 for it in columns['backlog'] if not it['is_blocked']
    )
    mismatch_total = sum(
        1 for it in items if it.get('link_mismatch_count', 0) > 0 and not it.get('archived') and not it.get('muted')
    )
    muted_total = sum(
        1 for it in items if it.get('muted') and not it.get('archived')
    )

    return {
        'positioning': 'Agent 自治流转 · 人工观测与补充上下文',
        'counts': {
            'total': len(items),
            'backlog': len(columns['backlog']),
            'doing': len(columns['doing']),
            'review': len(columns['review']),
            'done': len(columns['done']),
            'ready': ready_total,
            'ready_high': ready_high,
            'mismatches': mismatch_total,
            'muted': muted_total,
            'archived': archived_total,
        },
        'columns': [
            {
                'key': col,
                'label': labels.columns[col],
                'count': len(columns[col]),
                'items': columns[col],
            }
            for col in labels.columns
        ],
        'facets': facets,
        'meta': {
            'domains': [{'key': d, 'label': labels.domains[d]} for d in labels.domains],
            'priorities': [{'key': p, 'label': labels.priorities[p]} for p in labels.priorities],
            'outcomes': [{'key': o, 'label': labels.outcomes[o]} for o in labels.outcomes],
            'columns': [{'key': c, 'label': labels.columns[c]} for c in labels.columns],
            'stages': [
                {'key': st, 'index': index, 'label': labels.stages[st], 'budget_turns': labels.budgets[st]}
                for index, st in enumerate(labels.stages, 1)
            ],
        },
    }

@dataclass
class PostgresBoard:
    repository: PostgresKanban
    labels: WorkflowLabels
    list_items: Callable
    resource_signature: Callable
    watermark_query: str
    priority_rank: dict[str, int]
    parse_time: Callable
    cache_key: Callable[[object], Any] | None = None
    has_viewer_prefs: Callable[[tuple[Any, ...]], bool] | None = None
    cache: dict = field(default_factory=dict, init=False)
    lock: Lock = field(default_factory=Lock, init=False)
    _rebuild_locks: dict = field(default_factory=dict, init=False)

    def enrich_detail_in_tx(self, cur, item, *, viewer, contributions, kind_labels, include_events=True, include_revisions=True):
        item_id = item['id']
        # Comments: separated into pinned human_constraints vs discussion comments
        cur.execute(
            """
            SELECT id, kind, author, body_md, pinned, resolved, created_at, updated_at
            FROM kanban_comments
            WHERE item_id = %s AND archived = false
            ORDER BY pinned DESC, created_at ASC, id ASC
            """,
            (item_id,),
        )
        comments: list[dict[str, Any]] = []
        constraints: list[dict[str, Any]] = []
        for cid, kind, author, body_md, pinned, resolved, c_at, u_at in cur.fetchall():
            c_obj = {
                'id': int(cid),
                'kind': kind,
                'author': author,
                'body_md': body_md,
                'pinned': bool(pinned),
                'resolved': bool(resolved),
                'created_at': self.repository.format_time(c_at),
                'updated_at': self.repository.format_time(u_at),
            }
            comments.append(c_obj)
            if kind == 'human_constraint' and not resolved:
                constraints.append(c_obj)
        item['comments'] = comments
        item['human_constraints'] = constraints

        # Outgoing & incoming inter-item links
        cur.execute(
            """
            SELECT l.src_id, l.rel, l.dst_id, l.note, l.created_by, l.created_at,
                   other.id, other.title, other.column_key, other.outcome, other.priority, other.agent
            FROM kanban_links l
            JOIN kanban_items other
              ON other.id = CASE WHEN l.src_id = %s THEN l.dst_id ELSE l.src_id END
            WHERE (l.src_id = %s OR l.dst_id = %s) AND other.archived = false
            ORDER BY l.created_at ASC
            """,
            (item_id, item_id, item_id),
        )
        outgoing: list[dict[str, Any]] = []
        incoming: list[dict[str, Any]] = []
        for src_id, rel, dst_id, note, c_by, c_at, oid, otitle, ocol, oout, oprio, oagent in cur.fetchall():
            target = {
                'id': oid,
                'title': otitle,
                'column': ocol,
                'column_label': self.labels.columns.get(ocol, ocol),
                'outcome': oout,
                'outcome_label': self.labels.outcomes.get(oout, '') if oout else None,
                'priority': oprio,
                'agent': oagent or '',
            }
            entry = {
                'src_id': src_id,
                'rel': rel,
                'dst_id': dst_id,
                'note': note or '',
                'created_by': c_by,
                'created_at': self.repository.format_time(c_at),
                'peer': target,
            }
            if src_id == item_id:
                outgoing.append(entry)
            else:
                incoming.append(entry)
        item['links'] = {'outgoing': outgoing, 'incoming': incoming}

        if include_revisions:
            cur.execute(
                """
                SELECT rev_no, author, change_note, title, summary, LENGTH(review_md)::int, LENGTH(context_md)::int, created_at
                FROM kanban_revisions
                WHERE item_id = %s
                ORDER BY rev_no DESC
                LIMIT 50
                """,
                (item_id,),
            )
            item['revisions'] = [
                {
                    'rev_no': int(r[0]),
                    'author': r[1],
                    'change_note': r[2] or '',
                    'title': r[3],
                    'summary': r[4] or '',
                    'review_chars': int(r[5] or 0),
                    'context_chars': int(r[6] or 0),
                    'created_at': self.repository.format_time(r[7]),
                }
                for r in cur.fetchall()
            ]

        if include_events:
            cur.execute(
                """
                SELECT id, event_type, actor, summary, diff, created_at
                FROM kanban_events
                WHERE item_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 60
                """,
                (item_id,),
            )
            item['events'] = [
                {
                    'id': int(r[0]),
                    'event_type': r[1],
                    'actor': r[2],
                    'summary': r[3],
                    'diff': r[4] if isinstance(r[4], dict) else {},
                    'created_at': self.repository.format_time(r[5]),
                }
                for r in cur.fetchall()
            ]
        item.update(contributions(cur, item_id))
        prefs_map = self.repository._fetch_user_prefs_map(cur, self.repository.viewer_key(viewer), [item_id])
        pref = prefs_map.get(item_id) or {}
        item['muted'] = bool(pref.get('muted'))
        item['mute_reason'] = str(pref.get('mute_reason') or '')
        item['pinned'] = bool(pref.get('pinned'))
        item['pinned_at'] = pref.get('pinned_at')
        item['timeline'] = build_timeline(item, kind_labels)
        return item

    def _bee_sort_rank(self, item: dict[str, Any]) -> int:
        active = item.get('active_agents') or []
        if any(a.get('mode') == 'working' for a in active):
            return 0
        if active:
            return 1
        return 2

    def _pinned_sort_ts(self, item: dict[str, Any]) -> float:
        if not item.get('pinned'):
            return 0.0
        dt = self.parse_time(item.get('pinned_at'))
        return -dt.timestamp() if dt is not None else 0.0

    def _sort_compact_items(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        def _key(x: dict[str, Any]):
            is_not_pinned = not bool(x.get('pinned', False))
            pin_order = self._pinned_sort_ts(x)
            if x.get('column') == 'done':
                out_rank = {'resolved': 0, 'parked': 1, 'invalid': 2, 'duplicate': 3}.get(x.get('outcome') or '', 4)
                return (1, out_rank, is_not_pinned, pin_order, False, -int(x.get('value_score', 50)), 0, self.priority_rank.get(x['priority'], 1), x['domain'], int(x['seq']))
            done_cnt = int((x.get('stage_budget') or {}).get('done_count') or 0)
            return (
                0,
                is_not_pinned,
                pin_order,
                self._bee_sort_rank(x),
                bool(x.get('is_blocked', False)),
                -int(x.get('value_score', 50)),
                -done_cnt,
                self.priority_rank.get(x['priority'], 1),
                x['domain'],
                int(x['seq']),
            )

        return sorted(items, key=_key)

    def _apply_board_viewer_prefs(
        self,
        base_items: list[dict[str, Any]],
        prefs_map: dict[str, dict[str, Any]],
    ) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for raw in base_items:
            it = dict(raw)
            pref = prefs_map.get(it['id']) or {}
            it['muted'] = bool(pref.get('muted'))
            it['mute_reason'] = str(pref.get('mute_reason') or '')
            it['pinned'] = bool(pref.get('pinned'))
            it['pinned_at'] = pref.get('pinned_at')
            items.append(it)
        return self._sort_compact_items(items)

    def resolve_cache_key(self, idx: object, *, include_archived: bool = False) -> tuple[Any, bool] | None:
        ns = self.cache_key(idx) if self.cache_key is not None else (getattr(idx, 'dsn', None) or getattr(idx, 'db_dsn', None))
        if ns is None:
            return None
        return (ns, bool(include_archived))

    def _get_rebuild_lock(self, full_key: Any) -> Lock:
        with self.lock:
            lock = self._rebuild_locks.get(full_key)
            if lock is None:
                lock = Lock()
                self._rebuild_locks[full_key] = lock
            return lock

    def read_base(
        self,
        idx: object,
        *,
        include_archived: bool = False,
        use_cache: bool,
    ) -> tuple[list[dict[str, Any]], int, bool]:
        if use_cache:
            full_key = self.resolve_cache_key(idx, include_archived=include_archived)
            if full_key is not None:
                # Elect builder before sampling watermark so an older waiter can never overwrite a newer generation.
                with self._get_rebuild_lock(full_key):
                    resource_state = self.resource_signature(idx)
                    time_bucket = int(time.time() // 30)
                    wm_row = None
                    with self.repository.transaction(idx, read_only=True) as conn:
                        self.repository.ensure_schema(conn)
                        with conn.cursor() as cur:
                            cur.execute("SET LOCAL statement_timeout = '15s'")
                            cur.execute(self.watermark_query)
                            wm_row = cur.fetchone()
                    if wm_row is not None:
                        archived_total = int(wm_row[0] or 0)
                        watermark = (wm_row, resource_state, time_bucket)
                        may_have_prefs = bool(self.has_viewer_prefs(wm_row)) if self.has_viewer_prefs is not None else True
                        with self.lock:
                            cached = self.cache.get(full_key)
                        if cached is not None and cached[0] == watermark:
                            return cached[1], cached[2], may_have_prefs
                        listing = self.list_items(
                            idx,
                            include_archived=include_archived,
                            viewer=None,
                            include_muted=True,
                            limit=500,
                        )
                        base_items = listing['items']
                        if include_archived:
                            archived_total = sum(1 for it in base_items if it.get('archived'))
                        with self.lock:
                            if len(self.cache) >= 8 and full_key not in self.cache:
                                self.cache.pop(next(iter(self.cache)))
                            self.cache[full_key] = (watermark, base_items, archived_total)
                        return base_items, archived_total, may_have_prefs

        listing = self.list_items(
            idx,
            include_archived=include_archived,
            viewer=None,
            include_muted=True,
            limit=500,
        )
        base_items = listing['items']
        if include_archived:
            archived_total = sum(1 for it in base_items if it.get('archived'))
        else:
            with self.repository.transaction(idx, read_only=True) as conn:
                self.repository.ensure_schema(conn)
                with conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*)::int FROM kanban_items WHERE archived = true")
                    archived_total = int((cur.fetchone() or [0])[0])
        return base_items, archived_total, True

    def apply_viewer(
        self,
        idx: object,
        base_items: list[dict[str, Any]],
        archived_total: int,
        *,
        viewer: Any = None,
        may_have_prefs: bool = True,
    ) -> dict[str, Any]:
        viewer_pref_key = self.repository.viewer_key(viewer)
        prefs_map: dict[str, dict[str, Any]] = {}
        if viewer_pref_key and base_items and may_have_prefs:
            with self.repository.transaction(idx, read_only=True) as conn:
                self.repository.ensure_schema(conn)
                with conn.cursor() as cur:
                    prefs_map = self.repository._fetch_user_prefs_map(cur, viewer_pref_key, [it['id'] for it in base_items])
        items = self._apply_board_viewer_prefs(base_items, prefs_map)
        return board_view(items, archived_total, self.labels)

    def read(
        self,
        idx: object,
        *,
        include_archived: bool = False,
        viewer: Any = None,
        use_cache: bool,
    ) -> dict[str, Any]:
        if use_cache:
            base_items, archived_total, may_have_prefs = self.read_base(
                idx,
                include_archived=include_archived,
                use_cache=True,
            )
            return self.apply_viewer(
                idx,
                base_items,
                archived_total,
                viewer=viewer,
                may_have_prefs=may_have_prefs,
            )

        listing = self.list_items(
            idx,
            include_archived=include_archived,
            viewer=viewer,
            include_muted=True,
            limit=500,
        )
        items = listing['items']
        if include_archived:
            archived_total = sum(1 for it in items if it.get('archived'))
        else:
            with self.repository.transaction(idx, read_only=True) as conn:
                self.repository.ensure_schema(conn)
                with conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*)::int FROM kanban_items WHERE archived = true")
                    archived_total = int((cur.fetchone() or [0])[0])
        return board_view(items, archived_total, self.labels)
