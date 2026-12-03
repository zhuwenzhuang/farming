"""Agent presence, exclusive claims and resource inventory for PostgreSQL Kanban boards."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from .contributions import (
    ACTIVE_TTL_SECONDS, WORKING_TTL_SECONDS, VALID_AGENT_ROLES, PostgresContributions, bee_color,
)


@dataclass(frozen=True)
class PostgresActivity:
    contributions: PostgresContributions
    resource_context: Callable
    enrich_resource: Callable
    resource_types: tuple[str, ...]
    claim_next_command: str

    @property
    def repository(self):
        return self.contributions.repository

    def _check_exclusive_lease(self, cur, cid: str, aid: int, *, force: bool = False) -> str:
        cur.execute('SELECT id, column_key FROM kanban_items WHERE id = %s AND archived = false FOR UPDATE', (cid,))
        row = cur.fetchone()
        if not row:
            raise self.repository.error(404, 'not_found', f'未找到条目: {cid}')
        col_key = row[1]
        if col_key == 'done':
            raise self.repository.error(409, 'item_closed', f'{cid} 已结束归档，不能挂载活跃跟进；若需继续推进请先 reopen')
        cur.execute(
            """
            SELECT s.agent_id, COALESCE(NULLIF(s.role, ''), 'author'), s.focus, s.mode,
                   a.display_name, a.provider, a.model,
                   EXTRACT(EPOCH FROM (NOW() - s.updated_at)) AS age_sec
            FROM kanban_agent_status s
            JOIN kanban_agents a ON a.id = s.agent_id
            WHERE s.item_id = %s
              AND s.agent_id <> %s
              AND s.active = true
              AND s.updated_at >= NOW() - (%s * INTERVAL '1 second')
            ORDER BY s.updated_at DESC
            LIMIT 1
            """,
            (cid, aid, ACTIVE_TTL_SECONDS),
        )
        holder = cur.fetchone()
        if holder:
            h_id, h_role, h_focus, _h_mode, h_name, h_prov, h_model, age_sec = holder
            if not force:
                age_val = float(age_sec or 0)
                raise self.repository.error(
                    409,
                    'item_claimed',
                    (
                        f"{cid} 当前正由 agent-{h_id} ({h_name or ('agent-' + str(h_id))} · "
                        f"{h_prov}{('/' + h_model) if h_model else ''} · role={h_role}) "
                        f"独占跟进中（心跳 {max(0, int(age_val // 60))}m 前：{h_focus or '推进中'}）。"
                        f"禁止多蜂群重复投入同一张卡；请执行 {self.claim_next_command} 领取其他未锁定条目，"
                        "或待对方 --done 交棒后再接手（确需强制接管请传 --force）。"
                    ),
                    details={'item_id': cid, 'holder_agent_id': f'agent-{h_id}', 'holder_role': h_role},
                )
            cur.execute(
                'UPDATE kanban_agent_status SET active = false, updated_at = NOW() WHERE item_id = %s AND agent_id <> %s AND active = true',
                (cid, aid),
            )
        return col_key

    def list_agents(self, idx, *, agent_id=None, limit=100, after=None, status=None, q=None, offset=0):
        aid = self.contributions.short_id(agent_id, 'agent') if agent_id else None
        limit = max(1, min(int(limit), 500))
        eff_offset = max(0, int(offset or 0))
        legacy_after_id = 0
        raw_after = str(after or '').strip()
        if raw_after:
            if raw_after.startswith('offset:') and raw_after[7:].isdigit():
                eff_offset = max(0, int(raw_after[7:]))
            elif raw_after.isdigit():
                eff_offset = max(0, int(raw_after))
            else:
                legacy_after_id = self.contributions.short_id(raw_after, 'agent')

        st_filter = str(status or '').strip().lower()
        if st_filter in ('', 'all'):
            st_filter = 'all'
        elif st_filter in ('online', 'alive', 'active'):
            st_filter = 'online'
        elif st_filter == 'working':
            st_filter = 'working'
        elif st_filter == 'resting':
            st_filter = 'resting'
        elif st_filter in ('historical', 'offline'):
            st_filter = 'historical'
        else:
            st_filter = 'all'

        q_text = str(q or '').strip()
        q_pattern = ''
        if q_text:
            escaped_q = q_text.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
            q_pattern = f'%{escaped_q}%'

        cte_sql = """
            WITH rec AS (
                SELECT agent_id,
                       COUNT(*)::int AS record_count,
                       MAX(created_at) AS last_contribution_at,
                       ARRAY_AGG(DISTINCT item_id ORDER BY item_id) AS rec_issue_ids
                FROM kanban_records
                WHERE (%s::bigint IS NULL OR agent_id = %s)
                GROUP BY agent_id
            ),
            st AS (
                SELECT agent_id,
                       MIN(
                           CASE
                               WHEN active = true AND updated_at >= NOW() - (%s * INTERVAL '1 second') THEN
                                   CASE WHEN mode = 'resting' OR updated_at < NOW() - (%s * INTERVAL '1 second') THEN 1 ELSE 0 END
                               ELSE 2
                           END
                       )::int AS live_rank,
                       MAX(updated_at) FILTER (
                           WHERE active = true AND updated_at >= NOW() - (%s * INTERVAL '1 second')
                       ) AS live_updated_at,
                       MAX(updated_at) AS last_status_at,
                       ARRAY_AGG(DISTINCT item_id ORDER BY item_id) AS status_issue_ids,
                       STRING_AGG(DISTINCT NULLIF(focus, ''), ' ') FILTER (
                           WHERE active = true AND updated_at >= NOW() - (%s * INTERVAL '1 second')
                       ) AS live_focus_text,
                       STRING_AGG(DISTINCT NULLIF(worktree, ''), ' ') AS worktree_text
                FROM kanban_agent_status
                WHERE (%s::bigint IS NULL OR agent_id = %s)
                GROUP BY agent_id
            ),
            base AS (
                SELECT a.id, a.owner, a.provider, a.session_id, a.display_name, a.created_at, a.model,
                       COALESCE(rec.record_count, 0) AS record_count,
                       rec.last_contribution_at,
                       ARRAY(
                           SELECT DISTINCT x FROM UNNEST(
                               COALESCE(rec.rec_issue_ids, ARRAY[]::text[]) || COALESCE(st.status_issue_ids, ARRAY[]::text[])
                           ) AS x
                           WHERE x IS NOT NULL AND x <> ''
                           ORDER BY x
                       ) AS issue_ids,
                       COALESCE(st.live_rank, 2) AS live_rank,
                       GREATEST(a.created_at, rec.last_contribution_at, st.live_updated_at, st.last_status_at) AS last_activity_at,
                       COALESCE(st.live_focus_text, '') AS live_focus_text,
                       COALESCE(st.worktree_text, '') AS worktree_text
                FROM kanban_agents a
                LEFT JOIN rec ON rec.agent_id = a.id
                LEFT JOIN st ON st.agent_id = a.id
                WHERE (%s::bigint IS NULL OR a.id = %s)
            )
        """
        cte_params = (
            aid, aid,
            ACTIVE_TTL_SECONDS, WORKING_TTL_SECONDS,
            ACTIVE_TTL_SECONDS, ACTIVE_TTL_SECONDS,
            aid, aid,
            aid, aid,
        )

        search_clause = 'TRUE'
        search_params: list = []
        if q_pattern:
            search_clause = """(
                ('agent-' || id::text) ILIKE %s ESCAPE '\\'
                OR display_name ILIKE %s ESCAPE '\\'
                OR provider ILIKE %s ESCAPE '\\'
                OR model ILIKE %s ESCAPE '\\'
                OR owner ILIKE %s ESCAPE '\\'
                OR session_id ILIKE %s ESCAPE '\\'
                OR worktree_text ILIKE %s ESCAPE '\\'
                OR live_focus_text ILIKE %s ESCAPE '\\'
                OR ARRAY_TO_STRING(issue_ids, ' ') ILIKE %s ESCAPE '\\'
            )"""
            search_params = [q_pattern] * 9

        status_clause = {
            'online': 'live_rank < 2',
            'working': 'live_rank = 0',
            'resting': 'live_rank = 1',
            'historical': 'live_rank = 2',
        }.get(st_filter, 'TRUE')

        with self.repository.transaction(idx, read_only=True) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                counts = None
                if aid is None:
                    cur.execute(
                        f"""{cte_sql}
                        SELECT COUNT(*)::int,
                               COUNT(*) FILTER (WHERE live_rank < 2)::int,
                               COUNT(*) FILTER (WHERE live_rank = 0)::int,
                               COUNT(*) FILTER (WHERE live_rank = 1)::int,
                               COUNT(*) FILTER (WHERE {status_clause})::int
                        FROM base
                        WHERE {search_clause}
                        """,
                        (*cte_params, *search_params),
                    )
                    cnt_row = cur.fetchone() or (0, 0, 0, 0, 0)
                    counts = {
                        'total': int(cnt_row[0] or 0),
                        'online': int(cnt_row[1] or 0),
                        'working': int(cnt_row[2] or 0),
                        'resting': int(cnt_row[3] or 0),
                        'matched': int(cnt_row[4] or 0),
                    }

                if legacy_after_id and aid is None and st_filter == 'all' and not q_pattern:
                    cur.execute(
                        f"""{cte_sql}
                        SELECT id, owner, provider, session_id, display_name, created_at, model,
                               record_count, last_contribution_at, issue_ids, last_activity_at
                        FROM base
                        WHERE id > %s
                        ORDER BY id ASC
                        LIMIT %s
                        """,
                        (*cte_params, legacy_after_id, limit + 1),
                    )
                else:
                    cur.execute(
                        f"""{cte_sql}
                        SELECT id, owner, provider, session_id, display_name, created_at, model,
                               record_count, last_contribution_at, issue_ids, last_activity_at
                        FROM base
                        WHERE {search_clause} AND {status_clause}
                        ORDER BY live_rank ASC, last_activity_at DESC NULLS LAST, id DESC
                        LIMIT %s OFFSET %s
                        """,
                        (*cte_params, *search_params, limit + 1, eff_offset),
                    )
                rows = cur.fetchall()
                found_ids = [r[0] for r in rows[:limit]]
                live_by_agent: dict[int, list[dict]] = {}
                latest_wt_by_agent: dict[int, str] = {}
                resources_by_agent: dict[int, list[dict]] = {}
                if found_ids:
                    resource_details = self.resource_context(idx)
                    cur.execute(
                        """
                        SELECT agent_id, resource_type, resource_id, COALESCE(item_id, ''), purpose, expires_at
                        FROM kanban_resource_leases
                        WHERE agent_id = ANY(%s) AND active = true AND expires_at > NOW()
                        ORDER BY updated_at DESC
                        """,
                        (found_ids,),
                    )
                    for ag_id, r_type, r_id, it_id, purp, exp_at in cur.fetchall():
                        resources_by_agent.setdefault(ag_id, []).append(self.enrich_resource({
                            'resource_type': r_type,
                            'resource_id': r_id,
                            'resource_key': f'{r_type}:{r_id}',
                            'item_id': it_id or None,
                            'purpose': purp or '',
                            'expires_at': self.repository.format_time(exp_at),
                        }, r_type, r_id, resource_details))
                    cur.execute(
                        """
                        SELECT agent_id, item_id, COALESCE(NULLIF(role, ''), 'author'),
                               focus, mode, worktree, active, updated_at,
                               EXTRACT(EPOCH FROM (NOW() - updated_at)) AS age_sec
                        FROM kanban_agent_status
                        WHERE agent_id = ANY(%s)
                        ORDER BY updated_at DESC
                        """,
                        (found_ids,),
                    )
                    for ag_id, it_id, ag_role, foc, md, wt, is_act, u_at, age_sec in cur.fetchall():
                        if wt and ag_id not in latest_wt_by_agent:
                            latest_wt_by_agent[ag_id] = wt
                        if is_act and float(age_sec or 0) <= ACTIVE_TTL_SECONDS:
                            eff_mode = 'resting' if (md == 'resting' or float(age_sec or 0) > WORKING_TTL_SECONDS) else 'working'
                            norm_role = ag_role if ag_role in VALID_AGENT_ROLES else 'author'
                            live_by_agent.setdefault(ag_id, []).append({
                                'issue_id': it_id,
                                'role': norm_role,
                                'mode': eff_mode,
                                'focus': foc or '',
                                'worktree': wt or '',
                                'updated_at': self.repository.format_time(u_at),
                            })
                agents = []
                for row in rows[:limit]:
                    item = self.contributions._agent(row)
                    live_items = live_by_agent.get(row[0], [])
                    eff_agent_mode = (
                        'working'
                        if any(x['mode'] == 'working' for x in live_items)
                        else ('resting' if live_items else 'historical')
                    )
                    item.update(
                        record_count=row[7],
                        last_contribution_at=self.repository.format_time(row[8]) if row[8] else None,
                        last_activity_at=self.repository.format_time(row[10]) if row[10] else None,
                        issue_ids=row[9] or [],
                        alive=bool(live_items),
                        role=live_items[0]['role'] if live_items else 'author',
                        mode=eff_agent_mode,
                        active_issues=live_items,
                        active_resources=resources_by_agent.get(row[0], []),
                        focus=live_items[0]['focus'] if live_items else '',
                        worktree=(live_items[0]['worktree'] if live_items and live_items[0].get('worktree') else latest_wt_by_agent.get(row[0], '')),
                    )
                    agents.append(item)
                if aid:
                    if not agents:
                        raise self.repository.error(404, 'agent_not_found', '未找到 Agent')
                    cur.execute('''SELECT r.id,r.item_id,r.agent_id,r.body_md,r.references_ids,r.created_at,a.display_name,r.kind,a.provider,a.model
                        FROM kanban_records r JOIN kanban_agents a ON a.id=r.agent_id WHERE r.agent_id=%s ORDER BY r.id DESC LIMIT 50''', (aid,))
                    agents[0]['records'] = [self.contributions._record(r) for r in cur.fetchall()]
                    return agents[0]
                if legacy_after_id and st_filter == 'all' and not q_pattern:
                    next_after = agents[-1]['agent_id'] if len(rows) > limit else None
                else:
                    next_after = f'offset:{eff_offset + limit}' if len(rows) > limit else None
                return {'agents': agents, 'next_after': next_after, 'counts': counts}

    def fetch_active_agents_by_item(
        self,
        cur,
        item_ids: list[str],
        *,
        resource_context: dict[str, int] | None = None,
    ) -> dict[str, list[dict]]:
        if not item_ids:
            return {}
        cur.execute(
            """
            SELECT s.item_id, a.id, a.display_name, a.provider, a.model, a.session_id,
                   COALESCE(NULLIF(s.role, ''), 'author'), s.focus, s.mode, s.worktree, s.updated_at,
                   EXTRACT(EPOCH FROM (NOW() - s.updated_at)) AS age_sec
            FROM kanban_agent_status s
            JOIN kanban_agents a ON a.id = s.agent_id
            WHERE s.item_id = ANY(%s)
              AND s.active = true
              AND s.updated_at >= NOW() - (%s * INTERVAL '1 second')
            ORDER BY
              CASE WHEN s.mode = 'resting' OR EXTRACT(EPOCH FROM (NOW() - s.updated_at)) > %s THEN 1 ELSE 0 END ASC,
              s.updated_at DESC,
              a.id ASC
            """,
            (item_ids, ACTIVE_TTL_SECONDS, WORKING_TTL_SECONDS),
        )
        out: dict[str, list[dict]] = {}
        rows = cur.fetchall()
        agent_ids = sorted({r[1] for r in rows})
        resources_by_agent: dict[int, list[dict]] = {}
        if agent_ids:
            cur.execute(
                """
                SELECT agent_id, resource_type, resource_id, COALESCE(item_id, ''), purpose, expires_at
                FROM kanban_resource_leases
                WHERE agent_id = ANY(%s) AND active = true AND expires_at > NOW()
                ORDER BY updated_at DESC
                """,
                (agent_ids,),
            )
            for ag_id, r_type, r_id, r_item, purp, exp_at in cur.fetchall():
                resources_by_agent.setdefault(ag_id, []).append(self.enrich_resource({
                    'resource_type': r_type,
                    'resource_id': r_id,
                    'resource_key': f'{r_type}:{r_id}',
                    'item_id': r_item or None,
                    'purpose': purp or '',
                    'expires_at': self.repository.format_time(exp_at),
                }, r_type, r_id, resource_context))
        for iid, aid, dname, prov, mdl, sess_id, ag_role, foc, md, wt, u_at, age_sec in rows:
            eff_mode = 'resting' if (md == 'resting' or float(age_sec or 0) > WORKING_TTL_SECONDS) else 'working'
            norm_role = ag_role if ag_role in VALID_AGENT_ROLES else 'author'
            out.setdefault(iid, []).append({
                'agent_id': f'agent-{aid}',
                'display_name': dname or '',
                'provider': prov,
                'model': mdl or '',
                'provider_session_id': sess_id or '',
                'role': norm_role,
                'worktree': wt or '',
                'bee_color': bee_color(aid),
                'alive': True,
                'mode': eff_mode,
                'focus': foc or '',
                'updated_at': self.repository.format_time(u_at),
                'resources': resources_by_agent.get(aid, []),
            })
        return out

    def contribution_detail(self, cur, cid, *, resource_context: dict[str, int] | None = None):
        cur.execute('SELECT id FROM kanban_records WHERE item_id=%s ORDER BY id DESC LIMIT 100', (cid,))
        recent = cur.fetchall()
        result = self.contributions._records(cur, item_id=cid, after=recent[-1][0] - 1 if recent else 0)
        active_list = self.fetch_active_agents_by_item(cur, [cid], resource_context=resource_context).get(cid, [])
        active_ids = {x['agent_id'] for x in active_list}
        cur.execute(
            """
            SELECT DISTINCT a.id, a.owner, a.provider, a.session_id, a.display_name, a.created_at, a.model, COALESCE(s.worktree, '')
            FROM kanban_agents a
            LEFT JOIN kanban_agent_status s ON s.agent_id = a.id AND s.item_id = %s
            WHERE EXISTS (SELECT 1 FROM kanban_records r WHERE r.agent_id=a.id AND r.item_id=%s)
               OR s.agent_id IS NOT NULL
            ORDER BY a.id
            """,
            (cid, cid),
        )
        all_participants = [self.contributions._agent(r[:7], worktree=r[7]) for r in cur.fetchall()]
        result['active_agents'] = active_list
        result['historical_agents'] = [p for p in all_participants if p['agent_id'] not in active_ids]
        result['participants'] = all_participants
        cur.execute('SELECT max(id),count(*) FROM kanban_records WHERE item_id=%s', (cid,))
        latest, count = cur.fetchone()
        result['record_count'] = count
        result['has_earlier_records'] = count > len(result['records'])
        result['latest_record_id'] = f'record-{latest}' if latest else None
        cur.execute('SELECT agent_id,through_id,version,body_md,created_at FROM kanban_summaries WHERE item_id=%s ORDER BY version DESC', (cid,))
        raw_sums = cur.fetchall()
        result['summaries'] = [dict(agent_id=f'agent-{r[0]}', through=f'record-{r[1]}', through_id=int(r[1]), version=r[2], body_md=r[3], created_at=self.repository.format_time(r[4])) for r in raw_sums]
        result['current_summary'] = result['summaries'][0] if result['summaries'] else None
        through_num = int(raw_sums[0][1]) if raw_sums else 0
        if latest and through_num < int(latest):
            cur.execute('SELECT count(*) FROM kanban_records WHERE item_id=%s AND id>%s', (cid, through_num))
            unsummarized_count = int(cur.fetchone()[0])
        else:
            unsummarized_count = 0
        result['unsummarized_count'] = unsummarized_count
        result['summary_stale'] = unsummarized_count > 0
        cur.execute(
            """
            SELECT DISTINCT ON (d.doc_type)
                   d.doc_type, d.version, d.agent_id, a.display_name, d.author, d.body_md, d.created_at
            FROM kanban_docs d
            LEFT JOIN kanban_agents a ON a.id = d.agent_id
            WHERE d.item_id = %s
            ORDER BY d.doc_type, d.version DESC
            """,
            (cid,),
        )
        docs_map: dict[str, dict | None] = {'design': None, 'walkthrough': None, 'test_report': None}
        for dtype, dver, daid, dname, dauthor, dbody, dc_at in cur.fetchall():
            if dtype in docs_map:
                docs_map[dtype] = {
                    'doc_type': dtype,
                    'version': int(dver),
                    'agent_id': f'agent-{daid}' if daid else None,
                    'display_name': dname or '',
                    'author': dauthor or (f'agent-{daid}' if daid else 'user'),
                    'body_md': dbody,
                    'created_at': self.repository.format_time(dc_at),
                }
        result['docs'] = docs_map
        return result

    def _query_active_resource_leases(
        self,
        cur,
        *,
        resource_type: str | None = None,
        resource_context: dict[str, int] | None = None,
    ) -> list[dict]:
        rt = str(resource_type or '').strip().lower() or None
        if rt and rt not in self.resource_types:
            raise self.repository.error(422, 'invalid_resource_type', f'非法资源类型: {rt!r}')
        cur.execute(
            """
            SELECT l.resource_type, l.resource_id, l.agent_id,
                   a.display_name, a.provider, a.model, a.session_id,
                   COALESCE(l.item_id, ''), COALESCE(i.title, ''),
                   l.purpose, l.acquired_at, l.updated_at, l.expires_at,
                   COALESCE(st.mode, 'working'), COALESCE(st.worktree, ''),
                   EXTRACT(EPOCH FROM (NOW() - COALESCE(st.updated_at, l.updated_at))) AS st_age_sec
            FROM kanban_resource_leases l
            JOIN kanban_agents a ON a.id = l.agent_id
            LEFT JOIN kanban_items i ON i.id = l.item_id
            LEFT JOIN LATERAL (
                SELECT s.mode, s.worktree, s.updated_at
                FROM kanban_agent_status s
                WHERE s.agent_id = l.agent_id AND s.active = true
                ORDER BY (s.item_id = l.item_id) DESC, s.updated_at DESC
                LIMIT 1
            ) st ON true
            WHERE l.active = true
              AND l.expires_at > NOW()
              AND (%s::text IS NULL OR l.resource_type = %s)
            ORDER BY l.resource_type ASC, l.resource_id ASC
            """,
            (rt, rt),
        )
        out: list[dict] = []
        for (
            r_type, r_id, aid, dname, prov, mdl, sess_id,
            it_id, it_title, purp, acq_at, upd_at, exp_at,
            st_mode, st_wt, st_age,
        ) in cur.fetchall():
            eff_state = 'resting' if (st_mode == 'resting' or float(st_age or 0) > WORKING_TTL_SECONDS) else 'working'
            c_idx = bee_color(aid)
            out.append(self.enrich_resource({
                'resource_type': r_type,
                'resource_id': r_id,
                'resource_key': f'{r_type}:{r_id}',
                'agent_id': f'agent-{aid}',
                'bee_color': c_idx,
                'color_index': c_idx,
                'display_name': dname or '',
                'provider': prov or '',
                'model': mdl or '',
                'provider_session_id': sess_id or '',
                'state': eff_state,
                'worktree': st_wt or '',
                'item_id': it_id or None,
                'item_title': it_title or '',
                'purpose': purp or '',
                'acquired_at': self.repository.format_time(acq_at),
                'updated_at': self.repository.format_time(upd_at),
                'expires_at': self.repository.format_time(exp_at),
            }, r_type, r_id, resource_context))
        return out

    def list_resource_leases(self, idx, *, resource_type: str | None = None) -> dict:
        resource_details = self.resource_context(idx)
        with self.repository.transaction(idx, read_only=True) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                return {'leases': self._query_active_resource_leases(cur, resource_type=resource_type, resource_context=resource_details)}
