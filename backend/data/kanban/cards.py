"""Atomic card creation, revision history and idempotent graph setup in PostgreSQL."""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Callable

from .board import WorkflowLabels
from .postgres import PostgresKanban, _record_event


@dataclass(frozen=True)
class PostgresCardCreator:
    repository: PostgresKanban
    labels: WorkflowLabels
    check_channel: Callable
    parse_assignee: Callable
    resolve_assignee: Callable
    normalize_links: Callable
    prepare_fields: Callable
    initial_stage: Callable
    require_agent: Callable
    request_hash: Callable
    advisory_key: Callable

    def clean_tags(self, raw: Any) -> list[str]:
        if raw is None:
            return []
        if isinstance(raw, str):
            parts = [p.strip() for p in raw.split(',')]
        elif isinstance(raw, (list, tuple, set)):
            parts = [str(p).strip() for p in raw if p is not None]
        else:
            raise self.repository.error(422, 'invalid_tags', 'tags 必须为字符串列表')
        seen: set[str] = set()
        out: list[str] = []
        for p in parts:
            if not p:
                continue
            if len(p) > 64:
                raise self.repository.error(422, 'invalid_tags', f'单个标签长度不能超过 64 字符: {p[:24]}...')
            low = p.lower()
            if low not in seen:
                seen.add(low)
                out.append(p)
        return out

    @staticmethod
    def default_score(prio: str) -> int:
        return {'high': 90, 'medium': 70, 'low': 35}.get(prio, 70)

    @staticmethod
    def priority_for_score(score: int) -> str:
        if score >= 85:
            return 'high'
        if score >= 60:
            return 'medium'
        return 'low'

    def parse_score(self, raw: Any, fallback: int = 70) -> int:
        if raw is None or raw == '':
            return fallback
        try:
            val = int(raw)
        except (TypeError, ValueError):
            raise self.repository.error(422, 'invalid_value_score', f'value_score 必须为 0–100 的整数，收到: {raw!r}') from None
        if val < 0 or val > 100:
            raise self.repository.error(422, 'invalid_value_score', f'value_score 取值范围为 0–100，收到: {val}')
        return val

    def create_kanban_item(
        self,
        idx: object,
        body: dict[str, Any],
        user: Any,
        *,
        res_facade: object | None = None,
        idempotency_key: str | None = None,
        can_write_fn: Callable[[Any], bool] | None = None,
    ) -> tuple[dict[str, Any], bool]:
        from psycopg2 import sql

        actor = self.repository.require_write(user, can_write_fn)
        if not isinstance(body, dict):
            raise self.repository.error(400, 'invalid_request', '请求体必须为 JSON 对象')
        self.check_channel(body, action='创建条目')

        domain = str(body.get('domain') or '').strip().upper()
        if domain not in self.labels.domains:
            raise self.repository.error(
                422,
                'invalid_domain',
                f"创建条目必须指定合法模块前缀 domain ({', '.join(self.labels.domains)})，收到: {body.get('domain')!r}",
            )

        title = str(body.get('title') or '').strip()
        if not title or len(title) > 240:
            raise self.repository.error(422, 'invalid_title', '标题不能为空且长度不超过 240 字符')

        column_key = str(body.get('column') or 'backlog').strip().lower()
        if column_key not in self.labels.columns:
            raise self.repository.error(422, 'invalid_column', f"非法列 {column_key!r}，可选: {', '.join(self.labels.columns)}")

        has_prio = body.get('priority') not in (None, '')
        has_val = body.get('value_score') not in (None, '') or body.get('value') not in (None, '')
        raw_val = body.get('value_score') if body.get('value_score') not in (None, '') else body.get('value')

        if has_prio:
            prio_arg = str(body.get('priority')).strip().lower()
            if prio_arg not in self.labels.priorities:
                raise self.repository.error(422, 'invalid_priority', f"非法优先级 {prio_arg!r}，可选: {', '.join(self.labels.priorities)}")
            value_score = self.parse_score(raw_val, self.default_score(prio_arg)) if has_val else self.default_score(prio_arg)
            priority = self.priority_for_score(value_score)
        elif has_val:
            value_score = self.parse_score(raw_val, 70)
            priority = self.priority_for_score(value_score)
        else:
            value_score = 70
            priority = 'medium'

        impact_metric = str(body.get('impact_metric') or body.get('metric') or '').strip()
        value_reason = str(body.get('value_reason') or body.get('impact') or '').strip()

        outcome_raw = body.get('outcome')
        outcome: str | None = None
        if column_key == 'done':
            outcome = str(outcome_raw or 'resolved').strip().lower()
            if outcome not in self.labels.outcomes:
                raise self.repository.error(422, 'invalid_outcome', f"已结束条目必须指定合法 outcome ({', '.join(self.labels.outcomes)})")
        elif outcome_raw not in (None, ''):
            raise self.repository.error(422, 'invalid_outcome', '仅当 column=done 时才允许设置 outcome')

        agent = str(body.get('agent_id') or '').strip()
        assignee, assignee_id = self.parse_assignee(body.get('assignee'), body.get('assignee_id'))
        tags = self.clean_tags(body.get('tags'))
        flag = str(body.get('flag') or '').strip()
        branch = str(body.get('branch') or '').strip()
        summary = str(body.get('summary') or '').strip()
        review_md = str(body.get('review_md') or body.get('review') or '').rstrip()
        context_md = str(body.get('context_md') or body.get('context') or '').rstrip()
        close_reason = str(body.get('close_reason') or '').strip()
        now_ts = self.repository.now()

        raw_ext = body.get('external_links') or []
        if not isinstance(raw_ext, list):
            raise self.repository.error(422, 'invalid_external_link', 'external_links 必须为数组')
        ext_links = self.normalize_links(raw_ext, actor, now_ts)

        extras = self.prepare_fields(body, actor, now_ts)

        discovered_from = body.get('discovered_from')
        blocked_by = body.get('blocked_by')
        subtask_of = body.get('subtask_of') or body.get('parent_id') or body.get('parent')
        req_hash = self.request_hash(body)

        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                if body.get('agent_id'):
                    self.require_agent(cur, body['agent_id'], actor)
                if idempotency_key:
                    ik = idempotency_key.strip()
                    lock_id = self.advisory_key(['kanban.create', actor, ik])
                    cur.execute("SELECT pg_advisory_xact_lock(%s)", (lock_id,))
                    cur.execute(
                        """
                        SELECT request_sha256, response_body
                        FROM management_idempotency_keys
                        WHERE actor_id = %s AND action = 'kanban.create' AND idempotency_key = %s
                        """,
                        (actor, ik),
                    )
                    existing = cur.fetchone()
                    if existing:
                        if existing[0] != req_hash:
                            raise self.repository.error(409, 'idempotency_key_conflict', '相同 Idempotency-Key 不能用于不同请求体')
                        return existing[1], True

                cur.execute(
                    """
                    INSERT INTO kanban_counters (domain, last_seq)
                    VALUES (%s, 1)
                    ON CONFLICT (domain) DO UPDATE SET last_seq = kanban_counters.last_seq + 1
                    RETURNING last_seq
                    """,
                    (domain,),
                )
                seq = int(cur.fetchone()[0])
                item_id = f"{domain}-{seq}"
                assignee, assignee_id = self.resolve_assignee(cur, assignee, assignee_id)

                init_transition_reason = str(
                    body.get('transition_reason') or body.get('reason') or body.get('change_note') or ''
                ).strip()[:240]
                init_review_scope = str(body.get('review_scope') or '').strip().lower()
                if init_review_scope not in ('', 'full', 'code_only'):
                    raise self.repository.error(422, 'invalid_review_scope', "review_scope 仅支持 'full' 或 'code_only'")
                init_stage = self.initial_stage(cur, item_id, domain, column_key, body, user, ext_links,
                                                impact_metric, init_review_scope, init_transition_reason)
                fields = dict(
                    id=item_id, domain=domain, seq=seq, title=title, column_key=column_key, stage=init_stage,
                    outcome=outcome, priority=priority, value_score=value_score, impact_metric=impact_metric,
                    value_reason=value_reason, agent=agent, owner=actor, assignee=assignee, assignee_id=assignee_id,
                    tags=json.dumps(tags, ensure_ascii=False), flag=flag, branch=branch, summary=summary,
                    review_md=review_md, context_md=context_md, close_reason=close_reason,
                    transition_reason=init_transition_reason, review_scope=init_review_scope,
                    external_links=json.dumps(ext_links, ensure_ascii=False), archived=False, rev_no=1, version=1,
                    created_at=now_ts, updated_at=now_ts,
                )
                if fields.keys() & extras.keys():
                    raise ValueError("Host fields overlap a Kanban creation field")
                fields.update(extras)
                cur.execute(sql.SQL('INSERT INTO kanban_items ({}) VALUES ({})').format(
                    sql.SQL(', ').join(map(sql.Identifier, fields)),
                    sql.SQL(', ').join(sql.Placeholder() for _ in fields),
                ), tuple(fields.values()))
                cur.execute(
                    """
                    INSERT INTO kanban_revisions (item_id, rev_no, author, change_note, title, summary, review_md, context_md, created_at)
                    VALUES (%s, 1, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (item_id, actor, str(body.get('change_note') or '创建条目').strip(), title, summary, review_md, context_md, now_ts),
                )

                for rel, targets, missing_message in (
                    ('discovered_from', discovered_from, '关联源条目不存在'),
                    ('subtask_of', subtask_of, '父条目不存在'),
                    ('blocked_by', blocked_by, '阻塞依赖条目不存在'),
                ):
                    if not targets:
                        continue
                    refs = [targets] if isinstance(targets, str) else targets
                    for ref in refs:
                        dst = self.repository.normalize_id(ref)
                        cur.execute("SELECT 1 FROM kanban_items WHERE id = %s", (dst,))
                        if not cur.fetchone():
                            raise self.repository.error(404, 'not_found', f'{missing_message}: {dst}')
                        cur.execute("""
                            INSERT INTO kanban_links (src_id, rel, dst_id, note, created_by, created_at)
                            VALUES (%s, %s, %s, '', %s, %s) ON CONFLICT DO NOTHING
                        """, (item_id, rel, dst, actor, now_ts))

                init_constraint = str(body.get('human_constraint') or '').strip()
                if init_constraint:
                    cur.execute(
                        """
                        INSERT INTO kanban_comments (item_id, kind, author, body_md, pinned, resolved, archived, created_at, updated_at)
                        VALUES (%s, 'human_constraint', %s, %s, true, false, false, NOW(), NOW())
                        """,
                        (item_id, actor, init_constraint),
                    )

                eff_create_actor = f"{agent} ({actor})" if agent and agent != actor else actor
                _record_event(
                    cur,
                    item_id,
                    'created',
                    eff_create_actor,
                    f"创建 {item_id}（优先级:{self.labels.priorities[priority]}，状态:{self.labels.columns[column_key]}）",
                    {'column': column_key, 'priority': priority, 'outcome': outcome},
                    now_ts,
                )
                detail = self.repository.detail_in_tx(cur, item_id, res_facade=res_facade)

                if idempotency_key:
                    cur.execute(
                        """
                        INSERT INTO management_idempotency_keys (
                            actor_id, action, idempotency_key, request_sha256,
                            status, status_code, resource_id, response_body, created_at, updated_at
                        )
                        VALUES (%s, 'kanban.create', %s, %s, 'completed', 200, %s, %s::jsonb, %s, %s)
                        """,
                        (actor, idempotency_key.strip(), req_hash, item_id, json.dumps(detail, ensure_ascii=False), now_ts, now_ts),
                    )
                return detail, False
