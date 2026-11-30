"""Version-checked card edits, revisions and lease transitions for PostgreSQL hosts."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from .cards import PostgresCardCreator
from .postgres import _record_event, write_card_fields


@dataclass
class CardEdit:
    fields: dict
    changes: dict
    change_note: str
    content_changed: bool
    status_notes: list[str]
    link_notes: list[str]
    detail_context: Any = None


@dataclass(frozen=True)
class PostgresCardEditor:
    cards: PostgresCardCreator
    columns: tuple[str, ...]
    check_channel: Callable
    prepare: Callable
    apply_policy: Callable
    enrich_detail: Callable
    resource_label: Callable

    @property
    def repository(self):
        return self.cards.repository

    def core_fields(self, previous, body):
        old_title, old_col, old_prio, old_val_score, old_impact_metric, old_val_reason, old_outcome = (
            previous[key] for key in ('title', 'column_key', 'priority', 'value_score', 'impact_metric', 'value_reason', 'outcome')
        )
        new_title = old_title
        if 'title' in body and body['title'] is not None:
            new_title = str(body['title']).strip()
            if not new_title or len(new_title) > 240:
                raise self.repository.error(422, 'invalid_title', '标题不能为空且长度不超过 240 字符')

        new_col = old_col
        if 'column' in body and body['column'] is not None:
            new_col = str(body['column']).strip().lower()
            if new_col not in self.cards.labels.columns:
                raise self.repository.error(422, 'invalid_column', f"非法列 {new_col!r}，可选: {', '.join(self.cards.labels.columns)}")

        has_prio_patch = 'priority' in body and body['priority'] is not None
        has_val_patch = ('value_score' in body and body['value_score'] is not None) or ('value' in body and body['value'] is not None)
        raw_val_patch = body.get('value_score') if ('value_score' in body and body['value_score'] is not None) else body.get('value')

        new_val_score = int(old_val_score) if old_val_score is not None else self.cards.default_score(old_prio)
        if has_prio_patch:
            prio_arg = str(body['priority']).strip().lower()
            if prio_arg not in self.cards.labels.priorities:
                raise self.repository.error(422, 'invalid_priority', f"非法优先级 {prio_arg!r}，可选: {', '.join(self.cards.labels.priorities)}")
            if has_val_patch:
                new_val_score = self.cards.parse_score(raw_val_patch, new_val_score)
            elif self.cards.priority_for_score(new_val_score) != prio_arg:
                new_val_score = self.cards.default_score(prio_arg)
        elif has_val_patch:
            new_val_score = self.cards.parse_score(raw_val_patch, new_val_score)
        new_prio = self.cards.priority_for_score(new_val_score)

        if 'impact_metric' in body and body['impact_metric'] is not None:
            new_impact_metric = str(body['impact_metric']).strip()
        elif 'metric' in body and body['metric'] is not None:
            new_impact_metric = str(body['metric']).strip()
        else:
            new_impact_metric = old_impact_metric or ''

        if 'value_reason' in body and body['value_reason'] is not None:
            new_val_reason = str(body['value_reason']).strip()
        elif 'impact' in body and body['impact'] is not None:
            new_val_reason = str(body['impact']).strip()
        else:
            new_val_reason = old_val_reason or ''

        new_outcome = old_outcome
        if new_col != 'done':
            if body.get('outcome') not in (None, ''):
                raise self.repository.error(422, 'invalid_outcome', '仅当 column=done 时才允许设置 outcome')
            new_outcome = None
        else:
            if 'outcome' in body and body['outcome'] is not None:
                cand = str(body['outcome']).strip().lower()
                if cand not in self.cards.labels.outcomes:
                    raise self.repository.error(422, 'invalid_outcome', f"非法 outcome {cand!r}，可选: {', '.join(self.cards.labels.outcomes)}")
                new_outcome = cand
            elif not new_outcome:
                raise self.repository.error(422, 'missing_outcome', '移入已结束（done）必须指定 outcome（resolved/invalid/parked/duplicate）')

        return new_title, new_col, new_prio, new_val_score, new_impact_metric, new_val_reason, new_outcome

    def patched_tags(self, old_tags, body):
        # Tag operations: replace via `tags`, or incremental `add_tags` / `remove_tags`
        curr_tags = list(old_tags) if isinstance(old_tags, list) else []
        if 'tags' in body and body['tags'] is not None:
            curr_tags = self.cards.clean_tags(body['tags'])
        if body.get('add_tags'):
            curr_tags = self.cards.clean_tags([*curr_tags, *self.cards.clean_tags(body['add_tags'])])
        if body.get('remove_tags'):
            rm_set = {t.lower() for t in self.cards.clean_tags(body['remove_tags'])}
            curr_tags = [t for t in curr_tags if t.lower() not in rm_set]

        return curr_tags

    def patch_kanban_item(self, idx, item_id, body, user, *, if_match=None, res_facade=None, can_write_fn=None):
        from psycopg2 import sql

        repo = self.repository
        actor = repo.require_write(user, can_write_fn)
        cid = repo.normalize_id(item_id)
        if not isinstance(body, dict):
            raise repo.error(400, 'invalid_request', '请求体必须为 JSON 对象')
        self.check_channel(body, action='状态流转/更新')

        if any(k in body for k in ('agent', 'context_md', 'review_md', 'append_context_md')):
            raise repo.error(410, 'append_only', '历史正文保留只读；请 append 追加记录或 summarize 整理摘要')

        expected_version = repo._parse_expected_version(if_match, body.get('expected_version'))
        now_ts = repo.now()
        actor_override = str(body.get('actor') or body.get('agent_id') or '').strip()
        eff_actor = f"{actor_override} ({actor})" if actor_override and actor_override != actor else actor

        prepared = self.prepare(idx, cid, body, user, eff_actor, now_ts)
        with repo.transaction(idx, read_only=False) as conn:
            repo.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute(sql.SQL('SELECT {} FROM kanban_items WHERE id = %s FOR UPDATE').format(
                    sql.SQL(', ').join(map(sql.Identifier, self.columns))), (cid,))
                row = cur.fetchone()
                if not row:
                    raise repo.error(404, 'not_found', f'未找到看板条目: {cid}')
                previous = dict(zip(self.columns, row, strict=True))
                repo._check_version_match(int(previous['version']), int(previous['rev_no']), expected_version, cid)
                core = self.core_fields(previous, body)
                edit = self.apply_policy(cur, cid, previous, core, body, user, eff_actor, now_ts, prepared)
                fields = edit.fields
                old_col, new_col = previous['column_key'], fields['column_key']
                if new_col == 'done' or fields['archived'] or (new_col == 'backlog' and (old_col != 'backlog' or 'column' in body)):
                    self._release_leases(cur, cid, now_ts)
                if edit.changes:
                    self._persist(cur, cid, edit, previous, eff_actor, now_ts)
                detail = repo.detail_in_tx(cur, cid, res_facade=res_facade, viewer=user)
                if edit.changes and edit.detail_context is not None:
                    self.enrich_detail(cur, user, detail, edit.detail_context)
                return detail

    def _release_leases(self, cur, cid, now_ts):
        cur.execute("UPDATE kanban_agent_status SET active = false, updated_at = NOW() WHERE item_id = %s AND active = true", (cid,))
        cur.execute("UPDATE kanban_resource_leases SET active = false, updated_at = NOW() WHERE item_id = %s AND active = true RETURNING resource_type, resource_id, agent_id, COALESCE(purpose, '')", (cid,))
        for kind, key, agent, purpose in cur.fetchall():
            _record_event(cur, cid, 'resource_released', f'agent-{int(agent)}', f'释放 {self.resource_label(kind)} {key}',
                          {'resource': {'type': kind, 'id': key, 'purpose': str(purpose)[:80], 'action': 'released'}}, now_ts)

    def _persist(self, cur, cid, edit, previous, actor, now_ts):
        fields, changes = edit.fields, edit.changes
        rev = int(previous['rev_no']) + int(edit.content_changed)
        write_card_fields(cur, cid, {**fields, 'rev_no': rev, 'version': int(previous['version']) + 1, 'updated_at': now_ts})
        if edit.content_changed:
            cur.execute("""
                INSERT INTO kanban_revisions (item_id, rev_no, author, change_note, title, summary, review_md, context_md, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """, (cid, rev, actor, edit.change_note or '更新内容', fields['title'], fields['summary'],
                  fields['review_md'], fields['context_md'], now_ts))
        parts = []
        labels = self.cards.labels
        if 'column' in changes:
            old, new = previous['column_key'], fields['column_key']
            reason = fields['transition_reason']
            tail = f'（{reason}）' if reason else ''
            parts.append(f'状态 {labels.columns.get(old, old)} → {labels.columns.get(new, new)}{tail}')
        if 'priority' in changes:
            old, new = previous['priority'], fields['priority']
            parts.append(f'优先级 {labels.priorities.get(old, old)} → {labels.priorities.get(new, new)}')
        if 'assignee' in changes:
            parts.append(f"负责人 {previous['assignee'] or '未指派'} → {fields['assignee'] or '未指派'}")
        if 'archived' in changes:
            parts.append('归档条目' if fields['archived'] else '取消归档')
        parts.extend(edit.status_notes)
        if edit.content_changed:
            parts.append(f"上下文 rev {rev}" + (f"（{edit.change_note}）" if edit.change_note else ''))
        parts.extend(edit.link_notes)
        if not parts:
            parts.append("更新字段: " + ", ".join(sorted(changes)))
        kind = 'moved' if 'column' in changes else ('archived' if 'archived' in changes else 'updated')
        _record_event(cur, cid, kind, actor, '；'.join(parts), changes, now_ts)
