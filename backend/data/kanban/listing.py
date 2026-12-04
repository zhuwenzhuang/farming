"""Filtered, viewer-aware card listings for PostgreSQL Kanban hosts."""
from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any, Callable, Collection

from .board import PostgresBoard
from .postgres import _fetch_blocked_map, _fetch_comment_counts


@dataclass(frozen=True)
class PostgresListing:
    board: PostgresBoard
    compact_select: str
    project_rows: Callable
    active_agents: Callable
    normalize_stage: Callable
    initial_stage: str
    viewer_tokens: Callable
    matches_viewer: Callable
    unassigned: Collection[str]
    extra_search_fields: tuple[str, ...] = ()
    prepare_projection: Callable | None = None
    prepare_active_agents_context: Callable[[object], Any] | None = None

    def __post_init__(self):
        columns = (*self.extra_search_fields, *self.board.labels.extra_facets.values())
        if not all(re.fullmatch(r'[a-z_][a-z0-9_]*', name) for name in columns):
            raise ValueError("Invalid host-provided Kanban column name")

    def list_kanban_items(
        self, idx: object,
        *,
        domain: str | None = None,
        column: str | None = None,
        stage: str | None = None,
        priority: str | None = None,
        outcome: str | None = None,
        tag: str | None = None,
        agent: str | None = None,
        assignee: str | None = None,
        facets: dict[str, str | None] | None = None,
        q: str | None = None,
        ready_only: bool = False,
        mismatch_only: bool = False,
        include_archived: bool = False,
        viewer: Any = None,
        all_assignees: bool = False,
        include_muted: bool | None = None,
        limit: int = 200,
    ) -> dict[str, Any]:
        clauses: list[str] = []
        params: list[Any] = []
        if not include_archived:
            clauses.append("archived = false")
        if ready_only:
            clauses.append("column_key = 'backlog'")
        elif column:
            col = column.strip().lower()
            if col not in self.board.labels.columns:
                raise self.board.repository.error(422, 'invalid_column', f"非法列 {column!r}，可选: {', '.join(self.board.labels.columns)}")
            clauses.append("column_key = %s")
            params.append(col)
        if stage:
            st_arg = self.normalize_stage(stage)
            clauses.append("column_key = 'doing' AND (stage = %s OR (%s = %s AND COALESCE(stage, '') = ''))")
            params.extend([st_arg, st_arg, self.initial_stage])
        if domain:
            dom = domain.strip().upper()
            if dom not in self.board.labels.domains:
                raise self.board.repository.error(422, 'invalid_domain', f"非法模块前缀 {domain!r}，可选: {', '.join(self.board.labels.domains)}")
            clauses.append("domain = %s")
            params.append(dom)
        if priority:
            prio = priority.strip().lower()
            if prio not in self.board.labels.priorities:
                raise self.board.repository.error(422, 'invalid_priority', f"非法优先级 {priority!r}，可选: {', '.join(self.board.labels.priorities)}")
            if prio == 'high':
                clauses.append("value_score >= 85")
            elif prio == 'medium':
                clauses.append("value_score >= 60 AND value_score < 85")
            else:
                clauses.append("value_score < 60")
        if outcome:
            outc = outcome.strip().lower()
            if outc not in self.board.labels.outcomes:
                raise self.board.repository.error(422, 'invalid_outcome', f"非法结束结论 {outcome!r}，可选: {', '.join(self.board.labels.outcomes)}")
            clauses.append("outcome = %s")
            params.append(outc)
        if agent is not None and agent != '':
            clauses.append("(LOWER(agent) = LOWER(%s) OR EXISTS (SELECT 1 FROM kanban_records r WHERE r.item_id=kanban_items.id AND 'agent-' || r.agent_id::text=%s) OR EXISTS (SELECT 1 FROM kanban_agent_status s WHERE s.item_id=kanban_items.id AND 'agent-' || s.agent_id::text=%s))")
            params.extend([agent.strip(), agent.strip(), agent.strip()])
        for facet, value in (facets or {}).items():
            if value:
                field = self.board.labels.extra_facets[facet]
                clauses.append(f"LOWER({field}) = LOWER(%s)")
                params.append(value.strip())
        if q and q.strip():
            pat = f"%{q.strip()}%"
            columns = ('id', 'title', 'summary', 'impact_metric', 'value_reason', 'review_md', 'context_md',
                       'flag', 'agent', 'assignee', *self.extra_search_fields)
            clauses.append("(" + " OR ".join(f"{col}::text ILIKE %s" for col in columns) + ")")
            params.extend([pat] * len(columns))

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        eff_limit = max(1, min(int(limit or 200), 500))
        viewer_pref_key = self.board.repository.viewer_key(viewer)
        eff_include_muted = (not ready_only) if include_muted is None else bool(include_muted)
        needs_post_filter = bool(
            ready_only
            or mismatch_only
            or (not eff_include_muted and bool(viewer_pref_key) and not all_assignees)
            or (tag and tag.strip())
            or (assignee is not None and assignee.strip() != '')
        )
        sql_limit = 500 if needs_post_filter else eff_limit
        pre_agents_ctx = (
            self.prepare_active_agents_context(idx)
            if self.prepare_active_agents_context is not None
            else None
        )
        proj_ctx: Any = None
        items: list[dict[str, Any]] | None = None

        with self.board.repository.transaction(idx, read_only=True) as conn:
            self.board.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SET LOCAL statement_timeout = '15s'")
                cur.execute(
                    f"""
                    {self.compact_select}
                    {where_sql}
                    ORDER BY
                        CASE WHEN column_key = 'done' THEN
                            CASE outcome WHEN 'resolved' THEN 0 WHEN 'parked' THEN 1 WHEN 'invalid' THEN 2 ELSE 3 END
                        ELSE 0 END ASC,
                        value_score DESC,
                        CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC,
                        domain ASC,
                        seq ASC
                    LIMIT %s
                    """,
                    (*params, sql_limit),
                )
                rows = cur.fetchall()
                ids = [r[0] for r in rows]
                blocked_map = _fetch_blocked_map(cur, ids)
                comment_counts = _fetch_comment_counts(cur, ids)
                cur.execute("SELECT item_id,max(created_at),count(*),array_agg(DISTINCT 'agent-' || agent_id::text) FROM kanban_records WHERE item_id=ANY(%s) GROUP BY item_id", (ids,))
                activity = {r[0]: {'last_contribution_at': self.board.repository.format_time(r[1]), 'record_count': r[2], 'participant_ids': r[3]} for r in cur.fetchall()}
                if self.prepare_active_agents_context is not None:
                    active_agents_map = self.active_agents(cur, idx, ids, pre_agents_ctx)
                else:
                    active_agents_map = self.active_agents(cur, idx, ids)
                subtask_counts: dict[str, int] = {}
                parent_map: dict[str, str] = {}
                if ids:
                    cur.execute(
                        """
                        SELECT l.dst_id, COUNT(*)::int
                        FROM kanban_links l
                        JOIN kanban_items s ON s.id = l.src_id
                        WHERE l.rel = 'subtask_of' AND s.archived = false AND l.dst_id = ANY(%s)
                        GROUP BY l.dst_id
                        """,
                        (ids,),
                    )
                    subtask_counts = {r[0]: int(r[1]) for r in cur.fetchall()}
                    cur.execute(
                        """
                        SELECT l.src_id, l.dst_id
                        FROM kanban_links l
                        WHERE l.rel = 'subtask_of' AND l.src_id = ANY(%s)
                        ORDER BY l.created_at ASC
                        """,
                        (ids,),
                    )
                    for src_id, dst_id in cur.fetchall():
                        parent_map.setdefault(src_id, dst_id)
                walkthrough_vers: dict[str, int] = {}
                if ids:
                    cur.execute(
                        """
                        SELECT item_id, MAX(version)::int
                        FROM kanban_docs
                        WHERE doc_type = 'walkthrough' AND length(btrim(body_md)) > 0 AND item_id = ANY(%s)
                        GROUP BY item_id
                        """,
                        (ids,),
                    )
                    walkthrough_vers = {r[0]: int(r[1]) for r in cur.fetchall()}
                prefs_map = self.board.repository._fetch_user_prefs_map(cur, viewer_pref_key, ids)
                if self.prepare_projection is not None:
                    proj_ctx = self.prepare_projection(cur, rows, ids, blocked_map, comment_counts)
                else:
                    items = self.project_rows(cur, rows, ids, blocked_map, comment_counts)

        if items is None:
            items = self.project_rows(proj_ctx, rows, ids, blocked_map, comment_counts)

        for item in items:
            item.update(activity.get(item['id'], {'last_contribution_at': None, 'record_count': 0, 'participant_ids': []}))
            item['active_agents'] = active_agents_map.get(item['id'], [])
            item['subtask_count'] = subtask_counts.get(item['id'], 0)
            item['parent_id'] = parent_map.get(item['id'])
            item['walkthrough_version'] = walkthrough_vers.get(item['id'], 0)
            pref = prefs_map.get(item['id']) or {}
            item['muted'] = bool(pref.get('muted'))
            item['mute_reason'] = str(pref.get('mute_reason') or '')
            item['pinned'] = bool(pref.get('pinned'))
            item['pinned_at'] = pref.get('pinned_at')
        if not eff_include_muted and viewer_pref_key and not all_assignees:
            items = [it for it in items if not it.get('muted')]
        if tag and tag.strip():
            wanted = tag.strip().lower()
            items = [it for it in items if any(str(t).lower() == wanted for t in it['tags'])]
        viewer_tokens = self.viewer_tokens(viewer) if viewer is not None else set()
        if assignee is not None and assignee.strip() != '':
            wanted_asg = assignee.strip().lower()
            if wanted_asg in self.unassigned:
                items = [it for it in items if not it.get('assignee') and not it.get('assignee_id')]
            elif wanted_asg in ('mine', 'me', '我的') and viewer_tokens:
                items = [it for it in items if self.matches_viewer(it, viewer_tokens)]
            elif wanted_asg != 'all':
                items = [
                    it for it in items
                    if str(it.get('assignee') or '').strip().lower() == wanted_asg
                    or str(it.get('assignee_id') or '').strip().lower() == wanted_asg
                ]
        elif ready_only and viewer_tokens and not all_assignees:
            items = [it for it in items if self.matches_viewer(it, viewer_tokens)]
        if ready_only:
            items = [
                it for it in items
                if not it['is_blocked'] and it.get('subtask_count', 0) == 0 and not it.get('active_agents')
            ]
        if mismatch_only:
            items = [it for it in items if int(it.get('link_mismatch_count') or 0) > 0]
        items = self.board._sort_compact_items(items)[:eff_limit]

        result: dict[str, Any] = {
            'items': items,
            'total': len(items),
        }
        if ready_only:
            review_listing = self.list_kanban_items(
                idx,
                domain=domain,
                column='review',
                priority=priority,
                tag=tag,
                assignee=assignee,
                q=q,
                ready_only=False,
                viewer=viewer,
                all_assignees=all_assignees,
                include_muted=False,
                limit=500,
            )
            repair_review = [
                it for it in (review_listing.get('items') or [])
                if it.get('review_needs_repair')
                and not it.get('active_agents')
                and (all_assignees or not viewer_tokens or self.matches_viewer(it, viewer_tokens))
            ]
            result['repair_review'] = repair_review
        return result
