"""Transactional card operations for PostgreSQL-backed Kanban hosts."""
from __future__ import annotations

import contextlib
import contextvars
import difflib
import json
from dataclasses import dataclass
from typing import Any, Callable


_KANBAN_CLIENT_SOURCE: contextvars.ContextVar[str] = contextvars.ContextVar('kanban_client_source', default='')


@contextlib.contextmanager
def kanban_client_context(source: str | None):
    clean = str(source or '').strip().lower()
    if clean not in ('web', 'cli'):
        clean = ''
    token = _KANBAN_CLIENT_SOURCE.set(clean)
    try:
        yield
    finally:
        _KANBAN_CLIENT_SOURCE.reset(token)


def _record_event(cur, item_id: str, event_type: str, actor: str, summary: str, diff: dict[str, Any] | None, now_ts: str) -> None:
    payload = dict(diff) if isinstance(diff, dict) else {}
    client_src = _KANBAN_CLIENT_SOURCE.get()
    if client_src in ('web', 'cli') and '_client' not in payload:
        payload['_client'] = client_src
    cur.execute(
        """
        INSERT INTO kanban_events (item_id, event_type, actor, summary, diff, created_at)
        VALUES (%s, %s, %s, %s, %s::jsonb, %s)
        """,
        (item_id, event_type, actor, summary, json.dumps(payload, ensure_ascii=False), now_ts),
    )


def _fetch_blocked_map(cur, item_ids: list[str] | None = None) -> dict[str, list[dict[str, str]]]:
    if item_ids is not None and not item_ids:
        return {}
    where = "WHERE l.rel = 'blocked_by' AND dst.archived = false AND dst.column_key <> 'done'"
    params: tuple[Any, ...] = ()
    if item_ids is not None:
        where += " AND l.src_id = ANY(%s)"
        params = (item_ids,)
    cur.execute(
        f"""
        SELECT l.src_id, dst.id, dst.title, dst.column_key, dst.priority, dst.agent
        FROM kanban_links l
        JOIN kanban_items dst ON dst.id = l.dst_id
        {where}
        ORDER BY l.src_id ASC, dst.id ASC
        """,
        params,
    )
    out: dict[str, list[dict[str, str]]] = {}
    for src_id, dst_id, dst_title, dst_col, dst_prio, dst_agent in cur.fetchall():
        out.setdefault(src_id, []).append({
            'id': dst_id,
            'title': dst_title,
            'column': dst_col,
            'priority': dst_prio,
            'agent': dst_agent or '',
        })
    return out


def _fetch_comment_counts(cur, item_ids: list[str] | None = None) -> dict[str, dict[str, int]]:
    if item_ids is not None and not item_ids:
        return {}
    where = "WHERE archived = false"
    params: tuple[Any, ...] = ()
    if item_ids is not None:
        where += " AND item_id = ANY(%s)"
        params = (item_ids,)
    cur.execute(
        f"""
        SELECT item_id,
               COUNT(*)::int AS total_cnt,
               COUNT(*) FILTER (WHERE kind = 'human_constraint' AND resolved = false)::int AS constraint_cnt
        FROM kanban_comments
        {where}
        GROUP BY item_id
        """,
        params,
    )
    return {
        row[0]: {'comments': int(row[1]), 'constraints': int(row[2])}
        for row in cur.fetchall()
    }


@dataclass(frozen=True)
class PostgresKanban:
    """The host supplies its connection, identity, schema and detail-enrichment boundaries."""

    error: Callable
    transaction: Callable
    ensure_schema: Callable
    format_time: Callable
    normalize_id: Callable
    now: Callable
    viewer_key: Callable
    authenticated: Callable
    detail_in_tx: Callable
    require_write: Callable
    patch_item: Callable
    comment_kinds: tuple[str, ...]
    link_relations: tuple[str, ...]

    def _parse_expected_version(self, if_match: str | None, body_version: Any) -> int | None:
        raw = body_version if body_version is not None else if_match
        if raw is None or raw == '':
            return None
        s = str(raw).strip()
        if s.startswith('W/'):
            s = s[2:].strip()
        if len(s) >= 2 and s.startswith('"') and s.endswith('"'):
            s = s[1:-1].strip()
        if s.startswith('v') and s[1:].isdigit():
            s = s[1:]
        try:
            v = int(s)
        except ValueError:
            raise self.error(422, 'invalid_version', f'版本号必须为正整数，收到: {raw!r}') from None
        if v < 1:
            raise self.error(422, 'invalid_version', '版本号必须 >= 1')
        return v

    def _check_version_match(self, actual_version: int, actual_rev_no: int, expected_version: int | None, item_id: str) -> None:
        if expected_version is not None and actual_version != expected_version:
            raise self.error(
                409,
                'version_conflict',
                f'{item_id} 已被其他会话更新（当前 version={actual_version}, rev={actual_rev_no}；请求预期 version={expected_version}）。请先执行 kanban show {item_id} 获取最新内容后再合并提交。',
                details={'item_id': item_id, 'current_version': actual_version, 'current_rev_no': actual_rev_no, 'expected_version': expected_version},
            )

    def _validate_no_blocked_cycle(self, cur, src_id: str, dst_id: str, rel: str = 'blocked_by') -> None:
        """Reject blocked_by / subtask_of links that would create a dependency or hierarchy cycle."""
        visited: set[str] = set()
        frontier: list[str] = [dst_id]
        while frontier:
            curr = frontier.pop()
            if curr == src_id:
                raise self.error(
                    422,
                    'dependency_cycle',
                    f'不能添加 {src_id} {rel} {dst_id}：会形成循环依赖',
                )
            if curr in visited:
                continue
            visited.add(curr)
            cur.execute("SELECT dst_id FROM kanban_links WHERE src_id = %s AND rel = %s", (curr, rel))
            for (nxt,) in cur.fetchall():
                if nxt not in visited:
                    frontier.append(nxt)

    def _fetch_user_prefs_map(self, cur, user_key: str, item_ids: list[str]) -> dict[str, dict[str, Any]]:
        if not user_key or not item_ids:
            return {}
        cur.execute(
            """
            SELECT item_id, muted, reason, pinned, pinned_at
            FROM kanban_user_item_prefs
            WHERE user_key = %s AND (muted = true OR pinned = true) AND item_id = ANY(%s)
            """,
            (user_key, item_ids),
        )
        out: dict[str, dict[str, Any]] = {}
        for r in cur.fetchall():
            out[str(r[0])] = {
                'muted': bool(r[1]),
                'mute_reason': str(r[2] or '') if r[1] else '',
                'pinned': bool(r[3]),
                'pinned_at': self.format_time(r[4]) if r[3] and r[4] is not None else None,
            }
        return out

    def _fetch_user_muted_map(self, cur, user_key: str, item_ids: list[str]) -> dict[str, str]:
        prefs = self._fetch_user_prefs_map(cur, user_key, item_ids)
        return {iid: str(p.get('mute_reason') or '') for iid, p in prefs.items() if p.get('muted')}

    def get_kanban_item(
        self,
        idx: object,
        item_id: str,
        *,
        res_facade: object | None = None,
        include_events: bool = True,
        include_revisions: bool = True,
        viewer: Any = None,
    ) -> dict[str, Any]:
        cid = self.normalize_id(item_id)
        with self.transaction(idx, read_only=True) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                return self.detail_in_tx(
                    cur,
                    cid,
                    res_facade=res_facade,
                    include_events=include_events,
                    include_revisions=include_revisions,
                    viewer=viewer,
                )

    def set_kanban_item_mute(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
    ) -> dict[str, Any]:
        """Toggle per-user mute/unfollow for a Kanban item without changing global card status."""
        if not self.authenticated(user):
            raise self.error(401, 'unauthenticated', '需要登录后设置个人关注状态')
        user_key = self.viewer_key(user)
        if not user_key:
            raise self.error(401, 'unauthenticated', '无法识别当前登录用户身份')
        cid = self.normalize_id(item_id)
        body = body or {}
        muted = bool(body.get('muted', True))
        reason = str(body.get('reason') or '').strip()[:240]
        now_ts = self.now()

        with self.transaction(idx, read_only=False) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SELECT 1 FROM kanban_items WHERE id = %s", (cid,))
                if not cur.fetchone():
                    raise self.error(404, 'not_found', f'未找到看板条目: {cid}')
                if muted:
                    cur.execute(
                        """
                        INSERT INTO kanban_user_item_prefs (user_key, item_id, muted, reason, updated_at)
                        VALUES (%s, %s, true, %s, %s)
                        ON CONFLICT (user_key, item_id)
                        DO UPDATE SET muted = true, reason = EXCLUDED.reason, updated_at = EXCLUDED.updated_at
                        """,
                        (user_key, cid, reason, now_ts),
                    )
                else:
                    cur.execute(
                        """
                        UPDATE kanban_user_item_prefs
                        SET muted = false, reason = '', updated_at = %s
                        WHERE user_key = %s AND item_id = %s
                        """,
                        (now_ts, user_key, cid),
                    )
                    cur.execute(
                        """
                        DELETE FROM kanban_user_item_prefs
                        WHERE user_key = %s AND item_id = %s AND muted = false AND pinned = false
                        """,
                        (user_key, cid),
                    )
        return {
            'item_id': cid,
            'muted': muted,
            'mute_reason': reason if muted else '',
            'updated_at': now_ts,
        }

    def set_kanban_item_pin(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
    ) -> dict[str, Any]:
        """Toggle per-user pin-to-top for a Kanban item without changing global card status."""
        if not self.authenticated(user):
            raise self.error(401, 'unauthenticated', '需要登录后设置个人置顶状态')
        user_key = self.viewer_key(user)
        if not user_key:
            raise self.error(401, 'unauthenticated', '无法识别当前登录用户身份')
        cid = self.normalize_id(item_id)
        body = body or {}
        pinned = bool(body.get('pinned', True))
        now_ts = self.now()

        with self.transaction(idx, read_only=False) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SELECT 1 FROM kanban_items WHERE id = %s", (cid,))
                if not cur.fetchone():
                    raise self.error(404, 'not_found', f'未找到看板条目: {cid}')
                if pinned:
                    cur.execute(
                        """
                        INSERT INTO kanban_user_item_prefs (user_key, item_id, pinned, pinned_at, updated_at)
                        VALUES (%s, %s, true, %s, %s)
                        ON CONFLICT (user_key, item_id)
                        DO UPDATE SET pinned = true, pinned_at = EXCLUDED.pinned_at, updated_at = EXCLUDED.updated_at
                        """,
                        (user_key, cid, now_ts, now_ts),
                    )
                else:
                    cur.execute(
                        """
                        UPDATE kanban_user_item_prefs
                        SET pinned = false, pinned_at = NULL, updated_at = %s
                        WHERE user_key = %s AND item_id = %s
                        """,
                        (now_ts, user_key, cid),
                    )
                    cur.execute(
                        """
                        DELETE FROM kanban_user_item_prefs
                        WHERE user_key = %s AND item_id = %s AND muted = false AND pinned = false
                        """,
                        (user_key, cid),
                    )
        return {
            'item_id': cid,
            'pinned': pinned,
            'pinned_at': now_ts if pinned else None,
            'updated_at': now_ts,
        }

    def get_kanban_revisions(
        self,
        idx: object,
        item_id: str,
        *,
        rev_no: int | None = None,
        diff_spec: str | None = None,
    ) -> dict[str, Any]:
        cid = self.normalize_id(item_id)
        with self.transaction(idx, read_only=True) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SELECT id, rev_no, version FROM kanban_items WHERE id = %s", (cid,))
                head = cur.fetchone()
                if not head:
                    raise self.error(404, 'not_found', f'未找到看板条目: {cid}')

                if diff_spec:
                    parts = str(diff_spec).split(':', 1)
                    if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
                        raise self.error(422, 'invalid_diff_spec', 'diff 格式应为 <from_rev>:<to_rev>，例如 1:2')
                    r_from, r_to = int(parts[0]), int(parts[1])
                    cur.execute(
                        "SELECT rev_no, title, summary, review_md, context_md, author, change_note, created_at FROM kanban_revisions WHERE item_id = %s AND rev_no IN (%s, %s)",
                        (cid, r_from, r_to),
                    )
                    by_rev = {int(r[0]): r for r in cur.fetchall()}
                    if r_from not in by_rev or r_to not in by_rev:
                        raise self.error(404, 'revision_not_found', f'未找到版本 rev {r_from} 或 rev {r_to}')
                    a = by_rev[r_from]
                    b = by_rev[r_to]
                    a_body = f"## [方案说明]\n{a[3]}\n\n## [Agent 工作记录]\n{a[4] or ''}" if (a[3] or b[3]) else (a[4] or '')
                    b_body = f"## [方案说明]\n{b[3]}\n\n## [Agent 工作记录]\n{b[4] or ''}" if (a[3] or b[3]) else (b[4] or '')
                    a_text = f"# {a[1]}\nSummary: {a[2] or ''}\n\n{a_body}\n".splitlines(keepends=True)
                    b_text = f"# {b[1]}\nSummary: {b[2] or ''}\n\n{b_body}\n".splitlines(keepends=True)
                    patch_lines = list(
                        difflib.unified_diff(a_text, b_text, fromfile=f'{cid}@rev{r_from}', tofile=f'{cid}@rev{r_to}')
                    )
                    return {
                        'item_id': cid,
                        'from_rev': r_from,
                        'to_rev': r_to,
                        'unified_diff': ''.join(patch_lines),
                    }

                if rev_no is not None:
                    cur.execute(
                        """
                        SELECT rev_no, author, change_note, title, summary, review_md, context_md, created_at
                        FROM kanban_revisions
                        WHERE item_id = %s AND rev_no = %s
                        """,
                        (cid, int(rev_no)),
                    )
                    r = cur.fetchone()
                    if not r:
                        raise self.error(404, 'revision_not_found', f'未找到 {cid} 的历史版本 rev {rev_no}')
                    return {
                        'item_id': cid,
                        'revision': {
                            'rev_no': int(r[0]),
                            'author': r[1],
                            'change_note': r[2] or '',
                            'title': r[3],
                            'summary': r[4] or '',
                            'review_md': r[5] or '',
                            'context_md': r[6] or '',
                            'created_at': self.format_time(r[7]),
                        },
                    }

                cur.execute(
                    """
                    SELECT rev_no, author, change_note, title, summary, LENGTH(review_md)::int, LENGTH(context_md)::int, created_at
                    FROM kanban_revisions
                    WHERE item_id = %s
                    ORDER BY rev_no DESC
                    """,
                    (cid,),
                )
                return {
                    'item_id': cid,
                    'current_rev_no': int(head[1]),
                    'current_version': int(head[2]),
                    'revisions': [
                        {
                            'rev_no': int(r[0]),
                            'author': r[1],
                            'change_note': r[2] or '',
                            'title': r[3],
                            'summary': r[4] or '',
                            'review_chars': int(r[5] or 0),
                            'context_chars': int(r[6] or 0),
                            'created_at': self.format_time(r[7]),
                        }
                        for r in cur.fetchall()
                    ],
                }

    def list_kanban_events(self, idx: object, item_id: str | None = None, *, limit: int = 100) -> dict[str, Any]:
        cid = self.normalize_id(item_id) if item_id else None
        eff_limit = max(1, min(int(limit or 100), 300))
        with self.transaction(idx, read_only=True) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                if cid:
                    cur.execute("SELECT 1 FROM kanban_items WHERE id = %s", (cid,))
                    if not cur.fetchone():
                        raise self.error(404, 'not_found', f'未找到看板条目: {cid}')
                    cur.execute(
                        """
                        SELECT id, item_id, event_type, actor, summary, diff, created_at
                        FROM kanban_events
                        WHERE item_id = %s
                        ORDER BY created_at DESC, id DESC
                        LIMIT %s
                        """,
                        (cid, eff_limit),
                    )
                else:
                    cur.execute(
                        """
                        SELECT id, item_id, event_type, actor, summary, diff, created_at
                        FROM kanban_events
                        ORDER BY created_at DESC, id DESC
                        LIMIT %s
                        """,
                        (eff_limit,),
                    )
                events = [
                    {
                        'id': int(r[0]),
                        'item_id': r[1],
                        'event_type': r[2],
                        'actor': r[3],
                        'summary': r[4],
                        'diff': r[5] if isinstance(r[5], dict) else {},
                        'created_at': self.format_time(r[6]),
                    }
                    for r in cur.fetchall()
                ]
        return {'item_id': cid, 'events': events} if cid else {'events': events}

    def add_kanban_comment(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        actor = self.require_write(user, can_write_fn)
        cid = self.normalize_id(item_id)
        if not isinstance(body, dict):
            raise self.error(400, 'invalid_request', '请求体必须为 JSON 对象')
        kind = str(body.get('kind') or 'comment').strip().lower()
        if kind not in self.comment_kinds:
            raise self.error(422, 'invalid_comment_kind', f"非法评论类型 {kind!r}，可选: {', '.join(self.comment_kinds)}")
        body_md = str(body.get('body_md') or body.get('body') or '').strip()
        if not body_md:
            raise self.error(422, 'empty_comment', '评论或补充约束正文不能为空')
        pinned = bool(body['pinned']) if 'pinned' in body and body['pinned'] is not None else (kind == 'human_constraint')
        author_override = str(body.get('author') or body.get('agent_id') or '').strip()
        eff_author = f"{author_override} ({actor})" if author_override and author_override != actor else actor
        now_ts = self.now()

        with self.transaction(idx, read_only=False) as conn:
            self.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SELECT version FROM kanban_items WHERE id = %s FOR UPDATE", (cid,))
                row = cur.fetchone()
                if not row:
                    raise self.error(404, 'not_found', f'未找到看板条目: {cid}')
                new_version = int(row[0]) + 1
                cur.execute(
                    """
                    INSERT INTO kanban_comments (item_id, kind, author, body_md, pinned, resolved, archived, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, false, false, NOW(), NOW())
                    RETURNING id
                    """,
                    (cid, kind, eff_author, body_md, pinned),
                )
                comment_id = int(cur.fetchone()[0])
                cur.execute("UPDATE kanban_items SET version = %s, updated_at = %s WHERE id = %s", (new_version, now_ts, cid))
                label = '补充约束' if kind == 'human_constraint' else ('评审意见' if kind == 'review_feedback' else '评论')
                _record_event(
                    cur,
                    cid,
                    'commented',
                    eff_author,
                    f"新增{label} #{comment_id}",
                    {'comment_id': comment_id, 'kind': kind, 'pinned': pinned},
                    now_ts,
                )
                return self.detail_in_tx(cur, cid, res_facade=res_facade)

    def patch_kanban_comment(
        self,
        idx: object,
        item_id: str,
        comment_id: int,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        self.require_write(user, can_write_fn)
        raise self.error(410, 'append_only', '不再认领或修改历史记录，请使用 kanban append 追加推进')

    def restore_kanban_revision(
        self,
        idx: object,
        item_id: str,
        target_rev_no: int,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        self.require_write(user, can_write_fn)
        raise self.error(410, 'append_only', '历史正文保留只读；请追加更正记录并整理摘要')

    def upsert_kanban_link(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        """Add either an inter-item graph link (`rel` + `target_id`) or an external artifact link (`kind` + `ref`/`url`)."""
        actor = self.require_write(user, can_write_fn)
        cid = self.normalize_id(item_id)
        if not isinstance(body, dict):
            raise self.error(400, 'invalid_request', '请求体必须为 JSON 对象')

        actor_override = str(body.get('actor') or body.get('agent_id') or '').strip()
        eff_actor = f"{actor_override} ({actor})" if actor_override and actor_override != actor else actor

        if body.get('rel') or body.get('target_id'):
            rel = str(body.get('rel') or 'related').strip().lower()
            if rel not in self.link_relations:
                raise self.error(422, 'invalid_link_rel', f"非法条目关系 {rel!r}，可选: {', '.join(self.link_relations)}")
            dst = self.normalize_id(str(body.get('target_id') or body.get('dst_id') or ''))
            if dst == cid:
                raise self.error(422, 'invalid_link', '不能关联条目自身')
            note = str(body.get('note') or '').strip()
            now_ts = self.now()
            with self.transaction(idx, read_only=False) as conn:
                self.ensure_schema(conn)
                with conn.cursor() as cur:
                    cur.execute("SELECT id FROM kanban_items WHERE id IN (%s, %s)", (cid, dst))
                    found = {r[0] for r in cur.fetchall()}
                    for req_id in (cid, dst):
                        if req_id not in found:
                            raise self.error(404, 'not_found', f'未找到看板条目: {req_id}')
                    if rel in ('blocked_by', 'subtask_of'):
                        self._validate_no_blocked_cycle(cur, cid, dst, rel)
                    cur.execute(
                        """
                        INSERT INTO kanban_links (src_id, rel, dst_id, note, created_by, created_at)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        ON CONFLICT (src_id, rel, dst_id) DO UPDATE SET note = EXCLUDED.note
                        """,
                        (cid, rel, dst, note, eff_actor, now_ts),
                    )
                    cur.execute("UPDATE kanban_items SET version = version + 1, updated_at = %s WHERE id = %s", (now_ts, cid))
                    _record_event(cur, cid, 'linked', eff_actor, f"关联条目 {rel} → {dst}", {'rel': rel, 'dst_id': dst, 'note': note}, now_ts)
                    return self.detail_in_tx(cur, cid, res_facade=res_facade)

        return self.patch_item(
            idx,
            cid,
            {'add_external_links': [body], 'actor': actor_override or None},
            user,
            res_facade=res_facade,
            can_write_fn=can_write_fn,
        )

    def remove_kanban_link(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        actor = self.require_write(user, can_write_fn)
        cid = self.normalize_id(item_id)
        body = body or {}
        actor_override = str(body.get('actor') or body.get('agent_id') or '').strip()
        eff_actor = f"{actor_override} ({actor})" if actor_override and actor_override != actor else actor
        if body.get('rel') or body.get('target_id'):
            rel = str(body.get('rel') or '').strip().lower()
            dst = self.normalize_id(str(body.get('target_id') or body.get('dst_id') or ''))
            now_ts = self.now()
            with self.transaction(idx, read_only=False) as conn:
                self.ensure_schema(conn)
                with conn.cursor() as cur:
                    if rel:
                        cur.execute("DELETE FROM kanban_links WHERE src_id = %s AND rel = %s AND dst_id = %s", (cid, rel, dst))
                    else:
                        cur.execute("DELETE FROM kanban_links WHERE src_id = %s AND dst_id = %s", (cid, dst))
                    cur.execute("UPDATE kanban_items SET version = version + 1, updated_at = %s WHERE id = %s", (now_ts, cid))
                    _record_event(cur, cid, 'unlinked', eff_actor, f"移除关联 {rel or '*'} → {dst}", {'rel': rel, 'dst_id': dst}, now_ts)
                    return self.detail_in_tx(cur, cid, res_facade=res_facade)

        ref = str(body.get('ref') or body.get('id') or body.get('url') or '').strip()
        if not ref:
            raise self.error(422, 'invalid_link', '移除关联需指定 target_id（条目关系）或 ref/id/url（外部链接）')
        return self.patch_item(
            idx,
            cid,
            {'remove_external_links': [ref], 'actor': actor_override or None},
            user,
            res_facade=res_facade,
            can_write_fn=can_write_fn,
        )


def write_card_fields(cur, item_id, fields):
    from psycopg2 import sql
    assignments = sql.SQL(', ').join(
        sql.SQL('{} = %s').format(sql.Identifier(name)) for name in fields
    )
    cur.execute(sql.SQL('UPDATE kanban_items SET {} WHERE id = %s').format(assignments),
                (*fields.values(), item_id))
