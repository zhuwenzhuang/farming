"""Transactional closing and reopening for PostgreSQL Kanban hosts."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Mapping

from .postgres import PostgresKanban, _record_event


@dataclass(frozen=True)
class PostgresLifecycle:
    repository: PostgresKanban
    column_labels: Mapping[str, str]
    outcome_labels: Mapping[str, str]
    check_channel: Callable
    validate_outcome: Callable
    close_fields: Callable
    prepare_reopen: Callable
    reopen_fields: Callable

    @staticmethod
    def _write(cur, item_id, fields, extra):
        from psycopg2 import sql

        if fields.keys() & extra.keys():
            raise ValueError("Host fields overlap a Kanban lifecycle field")
        updates = {**fields, **extra}
        assignments = sql.SQL(', ').join(
            sql.SQL('{} = %s').format(sql.Identifier(name)) for name in updates
        )
        cur.execute(sql.SQL('UPDATE kanban_items SET {} WHERE id = %s').format(assignments),
                    (*updates.values(), item_id))

    def close_kanban_item(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        actor = self.repository.require_write(user, can_write_fn)
        cid = self.repository.normalize_id(item_id)
        body = body or {}
        self.check_channel(body, action='结束条目')
        outcome = str(body.get('outcome') or '').strip().lower()
        if outcome not in self.outcome_labels:
            raise self.repository.error(
                422,
                'invalid_outcome',
                f"结束条目必须指定合法 outcome ({', '.join(self.outcome_labels)})",
            )
        self.validate_outcome(cid, outcome, body)
        reason = str(body.get('reason') or body.get('close_reason') or '').strip()
        if not reason:
            raise self.repository.error(422, 'missing_close_reason', '结束条目必须填写简明结论说明 reason（例如合入 commit、证伪依据或搁置条件）')

        duplicate_of = body.get('duplicate_of')
        if outcome == 'duplicate' and duplicate_of:
            dup_target = self.repository.normalize_id(duplicate_of)
        else:
            dup_target = None

        actor_override = str(body.get('actor') or body.get('agent_id') or '').strip()
        eff_actor = f"{actor_override} ({actor})" if actor_override and actor_override != actor else actor
        now_ts = self.repository.now()

        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute("SELECT column_key, outcome, summary, external_links, version FROM kanban_items WHERE id = %s FOR UPDATE", (cid,))
                row = cur.fetchone()
                if not row:
                    raise self.repository.error(404, 'not_found', f'未找到看板条目: {cid}')
                old_col, old_outcome, old_summary, old_ext, old_version = row
                extra = self.close_fields(cur, cid, outcome, body, old_ext)
                if dup_target:
                    if dup_target == cid:
                        raise self.repository.error(422, 'invalid_link', 'duplicate_of 不能指向自身')
                    cur.execute("SELECT 1 FROM kanban_items WHERE id = %s", (dup_target,))
                    if not cur.fetchone():
                        raise self.repository.error(404, 'not_found', f'重复目标条目不存在: {dup_target}')
                    cur.execute(
                        """
                        INSERT INTO kanban_links (src_id, rel, dst_id, note, created_by, created_at)
                        VALUES (%s, 'duplicates', %s, %s, %s, %s)
                        ON CONFLICT (src_id, rel, dst_id) DO UPDATE SET note = EXCLUDED.note
                        """,
                        (cid, dup_target, reason, eff_actor, now_ts),
                    )

                new_summary = str(body.get('summary') or '').strip() or old_summary or reason
                new_version = int(old_version) + 1
                self._write(cur, cid, {
                    'column_key': 'done', 'outcome': outcome, 'close_reason': reason,
                    'transition_reason': reason[:240], 'summary': new_summary,
                    'version': new_version, 'updated_at': now_ts,
                }, extra)
                cur.execute(
                    "UPDATE kanban_agent_status SET active = false, updated_at = NOW() WHERE item_id = %s AND active = true",
                    (cid,),
                )
                cur.execute(
                    "UPDATE kanban_resource_leases SET active = false, updated_at = NOW() WHERE item_id = %s AND active = true",
                    (cid,),
                )
                _record_event(
                    cur,
                    cid,
                    'closed',
                    eff_actor,
                    f"结束条目（{self.outcome_labels[outcome]}）：{reason}",
                    {'column': {'from': old_col, 'to': 'done'}, 'outcome': {'from': old_outcome, 'to': outcome}, 'reason': reason},
                    now_ts,
                )
                return self.repository.detail_in_tx(cur, cid, res_facade=res_facade, viewer=user)

    def reopen_kanban_item(
        self,
        idx: object,
        item_id: str,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> dict[str, Any]:
        actor = self.repository.require_write(user, can_write_fn)
        cid = self.repository.normalize_id(item_id)
        body = body or {}
        self.check_channel(body, action='重新打开条目')
        target_col = str(body.get('column') or 'backlog').strip().lower()
        if target_col not in ('backlog', 'doing', 'review'):
            raise self.repository.error(422, 'invalid_column', 'reopen 目标列必须为 backlog、doing 或 review')
        reason = str(body.get('reason') or body.get('transition_reason') or '').strip()[:240]
        if not reason and not bool(body.get('force')):
            raise self.repository.error(422, 'missing_transition_reason', f'{cid} 重新打开必须通过 reason 填写重新打开原因')
        actor_override = str(body.get('actor') or body.get('agent_id') or '').strip()
        eff_actor = f"{actor_override} ({actor})" if actor_override and actor_override != actor else actor
        now_ts = self.repository.now()

        prepared = self.prepare_reopen(idx, cid, target_col, body, user)

        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT column_key, outcome, version FROM kanban_items WHERE id = %s FOR UPDATE",
                    (cid,),
                )
                row = cur.fetchone()
                if not row:
                    raise self.repository.error(404, 'not_found', f'未找到看板条目: {cid}')
                old_col, old_outcome, old_version = row
                stage, extra = self.reopen_fields(cur, cid, old_col, target_col, body, reason, user, prepared)
                self._write(cur, cid, {
                    'column_key': target_col, 'stage': stage, 'outcome': None, 'transition_reason': reason,
                    'archived': False, 'version': int(old_version) + 1, 'updated_at': now_ts,
                }, extra)
                _record_event(
                    cur,
                    cid,
                    'reopened',
                    eff_actor,
                    f"重新打开条目至 {self.column_labels[target_col]}" + (f"：{reason}" if reason else ''),
                    {'column': {'from': old_col, 'to': target_col}, 'outcome': {'from': old_outcome, 'to': None}},
                    now_ts,
                )
                return self.repository.detail_in_tx(cur, cid, res_facade=res_facade, viewer=user)
