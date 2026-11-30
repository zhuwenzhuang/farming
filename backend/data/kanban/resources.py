"""Agent heartbeats and exclusive leases on host-provided Kanban resources."""
from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Callable

from .activity import PostgresActivity
from .contributions import ACTIVE_TTL_SECONDS, VALID_AGENT_ROLES, _extract_short_focus


@dataclass(frozen=True)
class PostgresResources:
    activity: PostgresActivity
    apply_usage: Callable
    stage_budget: Callable
    normalize_resource: Callable
    prepare_target: Callable
    select_target: Callable
    default_ttl: int
    default_purpose: str
    resource_label: Callable

    @property
    def repository(self):
        return self.activity.repository

    def update_agent_status(self, idx, agent_id, body, user, *, can_write_fn=None):
        owner = self.repository.require_write(user, can_write_fn)
        body = body or {}
        role = str(body.get('role') or '').strip().lower()
        if role and role not in VALID_AGENT_ROLES:
            raise self.repository.error(422, 'invalid_role', "role 仅支持 'author'、'refine' 或 'reviewer'")
        raw_items = body.get('item_ids') or body.get('issues') or ([body['item_id']] if body.get('item_id') else [])
        if isinstance(raw_items, str):
            raw_items = [x.strip() for x in raw_items.split(',') if x.strip()]
        if not isinstance(raw_items, list) or len(raw_items) > 20:
            raise self.repository.error(422, 'invalid_issues', 'issues 需为最多 20 个条目 ID 的列表')
        cids = list(dict.fromkeys(self.repository.normalize_id(x) for x in raw_items if str(x).strip()))
        if len(cids) > 2:
            raise self.repository.error(
                422,
                'too_many_active_issues',
                '单个 Agent 同一时刻最多绑定 2 个活跃条目，禁止批量占卡刷心跳；请按一卡一会话逐项推进',
            )
        focus = str(body.get('focus') or '').replace('`', '').strip()[:80]
        active = bool(body.get('active', True))
        raw_mode = str(body.get('mode') or ('resting' if body.get('resting') else 'working')).strip().lower()
        if raw_mode not in ('working', 'resting'):
            raise self.repository.error(422, 'invalid_mode', "mode 仅支持 'working'（扇翅工作中）或 'resting'（停歇等待中）")
        name = str(body.get('display_name') or '').strip()[:160]
        model = str(body.get('model') or '').strip()[:120]
        worktree = str(body.get('worktree') or '').strip()[:400]
        force = bool(body.get('force'))
        turns_delta, tokens_delta, _, progress_val = self.activity.contributions.parse_usage(body)

        peer_updates: list[dict] = []
        stage_budgets: dict[str, dict] = {}
        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.activity.contributions.require_agent(cur, agent_id, owner)
                if name:
                    cur.execute('UPDATE kanban_agents SET display_name=%s WHERE id=%s', (name, aid))
                if model:
                    cur.execute('UPDATE kanban_agents SET model=%s WHERE id=%s', (model, aid))

                prev_ts_by_item: dict[str, object] = {}
                if active:
                    if cids:
                        cur.execute(
                            'SELECT item_id, updated_at FROM kanban_agent_status WHERE agent_id = %s AND item_id = ANY(%s)',
                            (aid, cids),
                        )
                        for it_id, u_at in cur.fetchall():
                            prev_ts_by_item[it_id] = u_at
                        missing_ts = [c for c in cids if c not in prev_ts_by_item]
                        if missing_ts:
                            cur.execute(
                                'SELECT item_id, MAX(created_at) FROM kanban_records WHERE agent_id = %s AND item_id = ANY(%s) GROUP BY item_id',
                                (aid, missing_ts),
                            )
                            for it_id, c_at in cur.fetchall():
                                if c_at is not None:
                                    prev_ts_by_item[it_id] = c_at
                    elif raw_mode == 'resting':
                        cur.execute(
                            'SELECT item_id, updated_at FROM kanban_agent_status WHERE agent_id = %s AND active = true',
                            (aid,),
                        )
                        for it_id, u_at in cur.fetchall():
                            prev_ts_by_item[it_id] = u_at

                if not active and not cids:
                    cur.execute(
                        """
                        UPDATE kanban_agent_status
                        SET active=false,
                            worktree = CASE WHEN %s <> '' THEN %s ELSE worktree END,
                            updated_at=NOW()
                        WHERE agent_id=%s AND active=true
                        """,
                        (worktree, worktree, aid),
                    )
                    cur.execute(
                        'UPDATE kanban_resource_leases SET active=false, updated_at=NOW() WHERE agent_id=%s AND active=true RETURNING resource_type, resource_id, item_id, purpose',
                        (aid,),
                    )
                    for rel_rt, rel_rid, rel_item, rel_purp in cur.fetchall():
                        self.record_event(cur, rel_item, aid, 'released', rel_rt, rel_rid, rel_purp)
                elif raw_mode == 'resting' and active and not cids:
                    cur.execute(
                        """
                        UPDATE kanban_agent_status
                        SET mode = 'resting',
                            role = CASE WHEN %s <> '' THEN %s ELSE COALESCE(NULLIF(role, ''), 'author') END,
                            focus = CASE WHEN %s <> '' THEN %s ELSE focus END,
                            worktree = CASE WHEN %s <> '' THEN %s ELSE worktree END,
                            updated_at = NOW()
                        WHERE agent_id = %s AND active = true
                        """,
                        (role, role, focus, focus, worktree, worktree, aid),
                    )
                elif not cids and bool(body.get('metadata_only')) and (name or model):
                    pass
                else:
                    if not cids:
                        raise self.repository.error(422, 'missing_issue', '更新活跃状态时请通过 --issue 指定跟进的条目 ID')
                    if active:
                        for cid in sorted(cids):
                            self.activity._check_exclusive_lease(cur, cid, aid, force=force)
                        for idx_c, cid in enumerate(cids):
                            t_del = turns_delta if idx_c == 0 else None
                            tok_del = tokens_delta if idx_c == 0 else None
                            prog_del = progress_val if idx_c == 0 else None
                            if raw_mode == 'working' or t_del is not None or tok_del is not None or prog_del is not None:
                                u_map = self.apply_usage(
                                    cur,
                                    cid,
                                    turns_delta=t_del,
                                    tokens_delta=tok_del,
                                    progress=prog_del,
                                    block_on_paused=(raw_mode == 'working'),
                                    force=force,
                                )
                                cur.execute('SELECT column_key, outcome, stage FROM kanban_items WHERE id = %s', (cid,))
                                im = cur.fetchone()
                                if im:
                                    _, stage_budgets[cid] = self.stage_budget(im[0], im[1], im[2] or '', u_map)
                        raw_replace = body.get('replace')
                        do_replace = (not bool(body.get('keep_others', False))) if raw_replace is None else bool(raw_replace)
                        if do_replace:
                            cur.execute(
                                'UPDATE kanban_agent_status SET active=false, updated_at=NOW() WHERE agent_id=%s AND NOT (item_id = ANY(%s)) AND active=true',
                                (aid, cids),
                            )
                    else:
                        cur.execute('SELECT id FROM kanban_items WHERE id = ANY(%s)', (cids,))
                        existing = {r[0] for r in cur.fetchall()}
                        missing = [c for c in cids if c not in existing]
                        if missing:
                            raise self.repository.error(404, 'not_found', f"未找到条目: {', '.join(missing)}")
                        if bool(body.get('replace')):
                            cur.execute(
                                'UPDATE kanban_agent_status SET active=false, updated_at=NOW() WHERE agent_id=%s AND NOT (item_id = ANY(%s))',
                                (aid, cids),
                            )
                    ins_role = role or 'author'
                    for cid in cids:
                        cur.execute(
                            """
                            INSERT INTO kanban_agent_status(agent_id, item_id, role, focus, mode, worktree, active, updated_at)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                            ON CONFLICT (agent_id, item_id) DO UPDATE SET
                                role = CASE WHEN %s <> '' THEN %s ELSE COALESCE(NULLIF(kanban_agent_status.role, ''), 'author') END,
                                focus = CASE WHEN %s <> '' THEN %s ELSE kanban_agent_status.focus END,
                                worktree = CASE WHEN %s <> '' THEN %s ELSE kanban_agent_status.worktree END,
                                mode = %s,
                                active = %s,
                                updated_at = NOW()
                            """,
                            (
                                aid, cid, ins_role, focus, raw_mode, worktree, active,
                                role, role, focus, focus, worktree, worktree, raw_mode, active,
                            ),
                        )

                for cid_k, since_ts in prev_ts_by_item.items():
                    cur.execute(
                        """
                        SELECT r.id, r.kind, r.agent_id, COALESCE(a.display_name, ''), r.body_md, r.created_at
                        FROM kanban_records r
                        JOIN kanban_agents a ON a.id = r.agent_id
                        WHERE r.item_id = %s AND r.agent_id <> %s AND r.created_at > %s
                        ORDER BY r.id ASC
                        LIMIT 10
                        """,
                        (cid_k, aid, since_ts),
                    )
                    for rid, rkind, raid, rdname, rbody, rc_at in cur.fetchall():
                        who = f'agent-{raid}' + (f'({rdname})' if rdname else '')
                        peer_updates.append({
                            'issue_id': cid_k,
                            'source': 'record',
                            'id': f'record-{rid}',
                            'kind': rkind or 'note',
                            'author': who,
                            'summary': _extract_short_focus(rbody),
                            'created_at': self.repository.format_time(rc_at),
                        })
                    cur.execute(
                        """
                        SELECT id, kind, author, body_md, created_at
                        FROM kanban_comments
                        WHERE item_id = %s AND archived = false AND created_at > %s
                        ORDER BY id ASC
                        LIMIT 10
                        """,
                        (cid_k, since_ts),
                    )
                    for cm_id, cm_kind, cm_author, cm_body, cm_at in cur.fetchall():
                        peer_updates.append({
                            'issue_id': cid_k,
                            'source': 'comment',
                            'id': f'comment-{cm_id}',
                            'kind': cm_kind or 'comment',
                            'author': cm_author or 'user',
                            'summary': _extract_short_focus(cm_body),
                            'created_at': self.repository.format_time(cm_at),
                        })

        res = self.activity.list_agents(idx, agent_id=f'agent-{aid}')
        res['peer_updates'] = peer_updates
        if stage_budgets:
            res['stage_budgets'] = stage_budgets
        return res


    def acquire_resource_lease(self, idx, body: dict, user, *, can_write_fn=None) -> dict:
        owner = self.repository.require_write(user, can_write_fn)
        body = body or {}
        raw_agent = body.get('agent_id')
        if not raw_agent:
            raise self.repository.error(422, 'missing_agent_id', '请通过 --agent-id 指定当前 Agent 身份')
        purpose = str(body.get('purpose') or '').replace('`', '').strip()[:120]
        if not purpose:
            purpose = self.default_purpose
        raw_ttl = body.get('ttl_seconds') if body.get('ttl_seconds') is not None else body.get('ttl')
        ttl = self.default_ttl if raw_ttl is None else int(raw_ttl)
        if ttl < 60 or ttl > 14400:
            raise self.repository.error(422, 'invalid_ttl', '独占租约有效期 ttl 须在 60–14400 秒（1 分钟至 4 小时）之间')
        force = bool(body.get('force'))
        raw_item = str(body.get('item_id') or body.get('issue') or '').strip()
        cid = self.repository.normalize_id(raw_item) if raw_item else None

        r_type, r_id = self.prepare_target(idx, body, user, owner)

        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.activity.contributions.require_agent(cur, raw_agent, owner)
                if cid is None:
                    cur.execute(
                        """
                        SELECT item_id FROM kanban_agent_status
                        WHERE agent_id = %s AND active = true
                          AND updated_at >= NOW() - (%s * INTERVAL '1 second')
                        ORDER BY updated_at DESC LIMIT 1
                        """,
                        (aid, ACTIVE_TTL_SECONDS),
                    )
                    inferred = cur.fetchone()
                    if inferred:
                        cid = inferred[0]
                else:
                    cur.execute('SELECT id, column_key FROM kanban_items WHERE id = %s AND archived = false', (cid,))
                    it_row = cur.fetchone()
                    if not it_row:
                        raise self.repository.error(404, 'not_found', f'未找到关联看板条目: {cid}')
                    if it_row[1] == 'done':
                        raise self.repository.error(409, 'item_closed', f'关联条目 {cid} 已结束归档，不能绑定新资源租约')

                r_id = self.select_target(cur, idx, body, user, owner, aid, r_type, r_id)


                cur.execute("""
                    INSERT INTO kanban_resource_leases(resource_type, resource_id, agent_id, item_id, purpose,
                                                       active, acquired_at, updated_at, expires_at)
                    VALUES (%s, %s, %s, %s, %s, false, NOW(), NOW(), NOW())
                    ON CONFLICT (resource_type, resource_id) DO NOTHING
                """, (r_type, r_id, aid, cid, purpose))
                cur.execute(
                    """
                    SELECT l.agent_id, a.owner, COALESCE(a.display_name, ''), COALESCE(a.model, ''),
                           COALESCE(l.item_id, ''), l.purpose, l.active,
                           EXTRACT(EPOCH FROM (l.expires_at - NOW()))
                    FROM kanban_resource_leases l
                    JOIN kanban_agents a ON a.id = l.agent_id
                    WHERE l.resource_type = %s AND l.resource_id = %s
                    FOR UPDATE OF l
                    """,
                    (r_type, r_id),
                )
                existing = cur.fetchone()
                same_active_holder = False
                prev_holder_item = ''
                if existing:
                    h_aid, h_owner, h_name, h_model, h_item, h_purp, h_active, rem_sec = existing
                    prev_holder_item = str(h_item or '')
                    is_live = bool(h_active) and rem_sec is not None and float(rem_sec) > 0
                    if is_live and int(h_aid) != aid:
                        rem_min = max(1, round(float(rem_sec) / 60))
                        who = f'agent-{h_aid}' + (f' ({h_name})' if h_name else '')
                        if h_owner != owner:
                            raise self.repository.error(
                                403,
                                'resource_owned_by_other',
                                f'资源 {r_type}:{r_id} 当前正由其他用户（{h_owner}）的 {who} 独占使用（剩余约 {rem_min} 分钟），跨账号禁止占用或强制接管；请等待对方释放或改用空闲资源',
                                details={
                                    'resource_type': r_type,
                                    'resource_id': r_id,
                                    'holder_owner': h_owner,
                                    'holder_agent_id': f'agent-{h_aid}',
                                    'holder_item_id': h_item or None,
                                    'remaining_seconds': int(max(1, float(rem_sec))),
                                },
                            )
                        if not force:
                            raise self.repository.error(
                                409,
                                'resource_busy',
                                f"资源 {r_type}:{r_id} 当前正由 {who} 独占使用"
                                + (f'（关联 {h_item} · ' if h_item else '（')
                                + f"用途：{h_purp or '部署与性能测试'} · 剩余约 {rem_min} 分钟）。"
                                "只读查元数据/日志无需加锁；如需部署换包或跑性能作业请改用其他空闲环境，确需接管本人已退出会话请加 --force。",
                                details={
                                    'resource_type': r_type,
                                    'resource_id': r_id,
                                    'holder_agent_id': f'agent-{h_aid}',
                                    'holder_display_name': h_name,
                                    'holder_model': h_model,
                                    'holder_item_id': h_item or None,
                                    'holder_purpose': h_purp,
                                    'remaining_seconds': int(max(1, float(rem_sec))),
                                },
                            )
                    same_active_holder = is_live and int(h_aid) == aid

                cur.execute(
                    """
                    INSERT INTO kanban_resource_leases(
                        resource_type, resource_id, agent_id, item_id, purpose,
                        active, acquired_at, updated_at, expires_at
                    )
                    VALUES (%s, %s, %s, %s, %s, true, NOW(), NOW(), NOW() + (%s * INTERVAL '1 second'))
                    ON CONFLICT (resource_type, resource_id) DO UPDATE SET
                        agent_id = EXCLUDED.agent_id,
                        item_id = COALESCE(EXCLUDED.item_id, CASE WHEN %s THEN kanban_resource_leases.item_id ELSE NULL END),
                        purpose = EXCLUDED.purpose,
                        active = true,
                        acquired_at = CASE WHEN %s THEN kanban_resource_leases.acquired_at ELSE NOW() END,
                        updated_at = NOW(),
                        expires_at = NOW() + (%s * INTERVAL '1 second')
                    """,
                    (r_type, r_id, aid, cid, purpose, ttl, same_active_holder, same_active_holder, ttl),
                )
                if cid:
                    cur.execute(
                        'UPDATE kanban_agent_status SET updated_at = NOW() WHERE agent_id = %s AND item_id = %s AND active = true',
                        (aid, cid),
                    )
                    if not same_active_holder or prev_holder_item != cid:
                        if same_active_holder and prev_holder_item and prev_holder_item != cid:
                            self.record_event(cur, prev_holder_item, aid, 'released', r_type, r_id, '')
                        self.record_event(cur, cid, aid, 'acquired', r_type, r_id, purpose)
                leases = [
                    x for x in self.activity._query_active_resource_leases(cur, resource_type=r_type)
                    if x['resource_id'] == r_id
                ]
                return {'acquired': True, 'lease': leases[0] if leases else {'resource_type': r_type, 'resource_id': r_id, 'agent_id': f'agent-{aid}'}}


    def release_resource_lease(self, idx, body: dict, user, *, can_write_fn=None) -> dict:
        owner = self.repository.require_write(user, can_write_fn)
        body = body or {}
        raw_agent = body.get('agent_id')
        if not raw_agent:
            raise self.repository.error(422, 'missing_agent_id', '请通过 --agent-id 指定当前 Agent 身份')
        release_all = bool(body.get('all'))
        force = bool(body.get('force'))
        r_type = r_id = None
        if not release_all:
            r_type, r_id = self.normalize_resource(
                body.get('resource'),
                resource_type=body.get('resource_type'),
                resource_id=body.get('resource_id'),
            )

        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.activity.contributions.require_agent(cur, raw_agent, owner)
                if release_all:
                    cur.execute(
                        """
                        UPDATE kanban_resource_leases
                        SET active = false, updated_at = NOW()
                        WHERE agent_id = %s AND active = true
                        RETURNING resource_type, resource_id, item_id, purpose
                        """,
                        (aid,),
                    )
                    rel_rows = cur.fetchall()
                    for rel_rt, rel_rid, rel_item, rel_purp in rel_rows:
                        self.record_event(cur, rel_item, aid, 'released', rel_rt, rel_rid, rel_purp)
                    released = [f'{r[0]}:{r[1]}' for r in rel_rows]
                    return {'released': released, 'agent_id': f'agent-{aid}'}

                cur.execute(
                    """
                    SELECT l.agent_id, a.owner, l.active, EXTRACT(EPOCH FROM (l.expires_at - NOW())),
                           COALESCE(l.item_id, ''), COALESCE(l.purpose, '')
                    FROM kanban_resource_leases l
                    JOIN kanban_agents a ON a.id = l.agent_id
                    WHERE l.resource_type = %s AND l.resource_id = %s
                    FOR UPDATE OF l
                    """,
                    (r_type, r_id),
                )
                row = cur.fetchone()
                if not row or not row[2] or (row[3] is not None and float(row[3]) <= 0):
                    return {'released': [], 'agent_id': f'agent-{aid}'}
                if int(row[0]) != aid:
                    if row[1] != owner:
                        raise self.repository.error(
                            403,
                            'resource_owned_by_other',
                            f'资源 {r_type}:{r_id} 当前由其他用户（{row[1]}）的 agent-{row[0]} 持有，无权跨账号释放他人锁',
                        )
                    if not force:
                        raise self.repository.error(
                            409,
                            'resource_busy',
                            f'资源 {r_type}:{r_id} 当前由本人另一会话 agent-{row[0]} 持有，不能误释放（确需清理本人旧会话锁请加 --force）',
                        )
                cur.execute(
                    'UPDATE kanban_resource_leases SET active = false, updated_at = NOW() WHERE resource_type = %s AND resource_id = %s',
                    (r_type, r_id),
                )
                self.record_event(cur, row[4], int(row[0]), 'released', r_type, r_id, row[5])
                return {'released': [f'{r_type}:{r_id}'], 'agent_id': f'agent-{aid}'}


    def record_event(
        self,
        cur,
        item_id: str | None,
        aid: int,
        action: str,
        r_type: str,
        r_id: str,
        purpose: str = '',
    ) -> None:
        cid = str(item_id or '').strip()
        if not cid:
            return
        clean_purpose = str(purpose or '').strip()
        res_prefix = self.resource_label(r_type)
        verb = '占用' if action == 'acquired' else '释放'
        tail = f'（{clean_purpose[:48]}）' if (action == 'acquired' and clean_purpose) else ''
        summary = f'{verb} {res_prefix} {r_id}{tail}'
        ev_type = 'resource_acquired' if action == 'acquired' else 'resource_released'
        diff = {
            'resource': {
                'type': r_type,
                'id': r_id,
                'purpose': clean_purpose[:80],
                'action': action,
            },
        }
        cur.execute(
            """
            INSERT INTO kanban_events (item_id, event_type, actor, summary, diff, created_at)
            VALUES (%s, %s, %s, %s, %s::jsonb, NOW())
            """,
            (cid, ev_type, f'agent-{int(aid)}', summary, json.dumps(diff, ensure_ascii=False)),
        )
