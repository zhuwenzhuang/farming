"""Agent identities, append-only contributions and revisioned Kanban documents."""
from __future__ import annotations

from dataclasses import dataclass
import json
import re
from typing import Callable

from .postgres import PostgresKanban


DDL = '''
CREATE TABLE IF NOT EXISTS kanban_agents (
    id bigserial PRIMARY KEY,
    owner text NOT NULL,
    provider text NOT NULL,
    session_id text NOT NULL,
    display_name text NOT NULL DEFAULT '',
    model text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE(owner, provider, session_id)
);
CREATE TABLE IF NOT EXISTS kanban_records (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id),
    agent_id bigint NOT NULL REFERENCES kanban_agents(id),
    kind text NOT NULL DEFAULT 'note',
    body_md text NOT NULL,
    references_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
    request_key text,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE(agent_id, request_key)
);
CREATE TABLE IF NOT EXISTS kanban_summaries (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id),
    agent_id bigint NOT NULL REFERENCES kanban_agents(id),
    through_id bigint NOT NULL REFERENCES kanban_records(id),
    version bigint NOT NULL,
    body_md text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE(item_id, version)
);
CREATE TABLE IF NOT EXISTS kanban_agent_status (
    agent_id bigint NOT NULL REFERENCES kanban_agents(id) ON DELETE CASCADE,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    role text NOT NULL DEFAULT 'author',
    focus text NOT NULL DEFAULT '',
    mode text NOT NULL DEFAULT 'working',
    worktree text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (agent_id, item_id)
);
CREATE TABLE IF NOT EXISTS kanban_docs (
    id bigserial PRIMARY KEY,
    item_id text NOT NULL REFERENCES kanban_items(id) ON DELETE CASCADE,
    doc_type text NOT NULL,
    version integer NOT NULL,
    agent_id bigint REFERENCES kanban_agents(id),
    author text NOT NULL DEFAULT '',
    body_md text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT NOW(),
    UNIQUE(item_id, doc_type, version)
);
CREATE TABLE IF NOT EXISTS kanban_resource_leases (
    resource_type text NOT NULL,
    resource_id text NOT NULL,
    agent_id bigint NOT NULL REFERENCES kanban_agents(id) ON DELETE CASCADE,
    item_id text REFERENCES kanban_items(id) ON DELETE SET NULL,
    purpose text NOT NULL DEFAULT '',
    active boolean NOT NULL DEFAULT true,
    acquired_at timestamptz NOT NULL DEFAULT NOW(),
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    expires_at timestamptz NOT NULL DEFAULT (NOW() + INTERVAL '3600 seconds'),
    PRIMARY KEY (resource_type, resource_id)
);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_agents'::regclass AND attname = 'model' AND NOT attisdropped) THEN
        ALTER TABLE kanban_agents ADD COLUMN model text NOT NULL DEFAULT '';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_records'::regclass AND attname = 'kind' AND NOT attisdropped) THEN
        ALTER TABLE kanban_records ADD COLUMN kind text NOT NULL DEFAULT 'note';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_agent_status'::regclass AND attname = 'role' AND NOT attisdropped) THEN
        ALTER TABLE kanban_agent_status ADD COLUMN role text NOT NULL DEFAULT 'author';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_agent_status'::regclass AND attname = 'mode' AND NOT attisdropped) THEN
        ALTER TABLE kanban_agent_status ADD COLUMN mode text NOT NULL DEFAULT 'working';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'kanban_agent_status'::regclass AND attname = 'worktree' AND NOT attisdropped) THEN
        ALTER TABLE kanban_agent_status ADD COLUMN worktree text NOT NULL DEFAULT '';
    END IF;
    IF to_regclass('kanban_records_item_idx') IS NULL THEN
        CREATE INDEX kanban_records_item_idx ON kanban_records(item_id, id);
    END IF;
    IF to_regclass('kanban_records_agent_idx') IS NULL THEN
        CREATE INDEX kanban_records_agent_idx ON kanban_records(agent_id, id);
    END IF;
    IF to_regclass('kanban_agent_status_item_idx') IS NULL THEN
        CREATE INDEX kanban_agent_status_item_idx ON kanban_agent_status(item_id, updated_at DESC);
    END IF;
    IF to_regclass('kanban_docs_item_idx') IS NULL THEN
        CREATE INDEX kanban_docs_item_idx ON kanban_docs(item_id, doc_type, version DESC);
    END IF;
    IF to_regclass('kanban_resource_leases_agent_idx') IS NULL THEN
        CREATE INDEX kanban_resource_leases_agent_idx ON kanban_resource_leases(agent_id, active);
    END IF;
END $$;
'''


WORKING_TTL_SECONDS = 1200  # <= 20 minutes since last working update => flapping wings ("working")


ACTIVE_TTL_SECONDS = 1800   # 20..30 minutes (or explicit resting) => folded wings ("resting"); >30m => lease expired


VALID_AGENT_ROLES = ('author', 'refine', 'reviewer')


DOC_TYPE_ALIASES = {
    'design': 'design',
    'walkthrough': 'walkthrough',
    'code_walkthrough': 'walkthrough',
    'refine': 'walkthrough',
    'test': 'test_report',
    'test_report': 'test_report',
    'report': 'test_report',
}


def bee_color(aid: int) -> int:
    return (int(aid) - 1) % 6


def _extract_short_focus(markdown: str) -> str:
    for line in (markdown or '').splitlines():
        s = re.sub(r'^[#>*\-\d.\s`]+', '', line)
        s = s.replace('`', '').replace('**', '').strip()
        if s:
            return s[:48]
    return ''


def _touch_status(cur, aid: int, item_id: str, focus: str | None = None, *, active: bool = True, mode: str = 'working') -> None:
    eff_mode = 'resting' if str(mode or '').strip().lower() == 'resting' else 'working'
    if active:
        cur.execute('SELECT column_key, archived FROM kanban_items WHERE id = %s', (item_id,))
        item_row = cur.fetchone()
        if not item_row or item_row[1] or item_row[0] == 'done':
            return
        cur.execute(
            """
            SELECT 1
            FROM kanban_agent_status
            WHERE item_id = %s
              AND agent_id <> %s
              AND active = true
              AND updated_at >= NOW() - (%s * INTERVAL '1 second')
            LIMIT 1
            """,
            (item_id, aid, ACTIVE_TTL_SECONDS),
        )
        if cur.fetchone():
            return
        cur.execute(
            'UPDATE kanban_agent_status SET active = false, updated_at = NOW() WHERE agent_id = %s AND item_id <> %s AND active = true',
            (aid, item_id),
        )
    if focus is None:
        cur.execute(
            """
            INSERT INTO kanban_agent_status(agent_id, item_id, focus, mode, active, updated_at)
            VALUES (%s, %s, '', %s, %s, NOW())
            ON CONFLICT (agent_id, item_id) DO UPDATE SET
                mode = EXCLUDED.mode,
                active = EXCLUDED.active,
                updated_at = NOW()
            """,
            (aid, item_id, eff_mode, active),
        )
    else:
        clean_focus = str(focus).replace('`', '').strip()[:80]
        cur.execute(
            """
            INSERT INTO kanban_agent_status(agent_id, item_id, focus, mode, active, updated_at)
            VALUES (%s, %s, %s, %s, %s, NOW())
            ON CONFLICT (agent_id, item_id) DO UPDATE SET
                focus = CASE WHEN %s <> '' THEN %s ELSE kanban_agent_status.focus END,
                mode = EXCLUDED.mode,
                active = EXCLUDED.active,
                updated_at = NOW()
            """,
            (aid, item_id, clean_focus, eff_mode, active, clean_focus, clean_focus),
        )


@dataclass(frozen=True)
class PostgresContributions:
    repository: PostgresKanban
    record_kinds: tuple[str, ...]
    model_required_message: str
    check_channel: Callable
    parse_usage: Callable
    apply_usage: Callable
    parse_record_usage: Callable
    apply_record_usage: Callable
    before_append: Callable
    lock_record_item: Callable
    after_append: Callable
    before_design: Callable

    def short_id(self, value, prefix):
        if not re.fullmatch(prefix + r'-[1-9][0-9]*', str(value or '')):
            raise self.repository.error(422, 'invalid_id', f'需要 {prefix}-正整数 格式的 ID')
        number = int(value.split('-')[1])
        if number > 9223372036854775807:
            raise self.repository.error(422, 'invalid_id', 'ID 超出范围')
        return number

    def _session(self, body):
        provider = str(body.get('provider') or '').strip().lower()
        session = str(body.get('session_id') or '').strip()
        if not re.fullmatch(r'[a-z][a-z0-9_-]{0,39}', provider) or not session or len(session) > 512:
            raise self.repository.error(422, 'invalid_session', '需要 provider 和原生 session_id（最长 512 字符）')
        return provider, session

    def _agent(self, row, *, worktree: str = ''):
        mdl = (row[6] if len(row) > 6 else '') or ''
        out = dict(agent_id=f'agent-{row[0]}', bee_color=bee_color(row[0]), owner=row[1], provider=row[2],
                   provider_session_id=row[3], display_name=row[4], model=mdl, created_at=self.repository.format_time(row[5]))
        if worktree:
            out['worktree'] = worktree
        return out

    def require_agent(self, cur, agent_id, owner):
        aid = self.short_id(agent_id, 'agent')
        cur.execute('SELECT id, owner, provider, session_id, display_name, created_at, model FROM kanban_agents WHERE id=%s', (aid,))
        row = cur.fetchone()
        if not row:
            raise self.repository.error(404, 'agent_not_found', 'Agent 未登记，请先 agents register 或 resolve')
        if row[1] != owner:
            raise self.repository.error(403, 'agent_owner_mismatch', '不能使用其他账号登记的 Agent 身份')
        return aid

    def session_identity(self, idx, body, user, *, register=False, can_write_fn=None):
        owner = self.repository.require_write(user, can_write_fn)
        provider, session = self._session(body)
        name = str(body.get('display_name') or '').strip()
        model = str(body.get('model') or '').strip()
        if len(name) > 160:
            raise self.repository.error(422, 'invalid_name', '名称最长 160 字符')
        if register and not model:
            raise self.repository.error(422, 'invalid_model', self.model_required_message)
        if len(model) > 120:
            raise self.repository.error(422, 'invalid_model', '模型名最长 120 字符')
        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                if register:
                    cur.execute(
                        """
                        INSERT INTO kanban_agents(owner,provider,session_id,display_name,model)
                        VALUES(%s,%s,%s,%s,%s)
                        ON CONFLICT(owner,provider,session_id) DO UPDATE SET
                            display_name = CASE WHEN EXCLUDED.display_name <> '' THEN EXCLUDED.display_name ELSE kanban_agents.display_name END,
                            model = CASE WHEN EXCLUDED.model <> '' THEN EXCLUDED.model ELSE kanban_agents.model END
                        """,
                        (owner, provider, session, name, model),
                    )
                elif model:
                    cur.execute(
                        'UPDATE kanban_agents SET model=%s WHERE owner=%s AND provider=%s AND session_id=%s',
                        (model, owner, provider, session),
                    )
                cur.execute('SELECT id,owner,provider,session_id,display_name,created_at,model FROM kanban_agents WHERE owner=%s AND provider=%s AND session_id=%s', (owner, provider, session))
                row = cur.fetchone()
                if not row:
                    raise self.repository.error(404, 'agent_not_found', '原生会话未登记，请先 agents register')
                return self._agent(row)

    def _record(self, row):
        raw_kind = (row[7] if len(row) > 7 else '') or 'note'
        prov = (row[8] if len(row) > 8 else '') or ''
        mdl = (row[9] if len(row) > 9 else '') or ''
        return dict(record_id=f'record-{row[0]}', id_num=int(row[0]), issue_id=row[1], agent_id=f'agent-{row[2]}',
                    kind=raw_kind, body_md=row[3], references=row[4], created_at=self.repository.format_time(row[5]),
                    display_name=row[6], provider=prov, model=mdl)

    def _records(self, cur, *, item_id=None, agent_id=None, after=0, limit=100, kind=None):
        cur.execute('''SELECT r.id,r.item_id,r.agent_id,r.body_md,r.references_ids,r.created_at,a.display_name,r.kind,a.provider,a.model
            FROM kanban_records r JOIN kanban_agents a ON a.id=r.agent_id
            WHERE (%s::text IS NULL OR r.item_id=%s)
              AND (%s::bigint IS NULL OR r.agent_id=%s)
              AND (%s::text IS NULL OR r.kind=%s)
              AND r.id>%s
            ORDER BY r.id LIMIT %s''', (item_id, item_id, agent_id, agent_id, kind, kind, after, limit + 1))
        rows = cur.fetchall()
        records = [self._record(row) for row in rows[:limit]]
        return {'records': records, 'next_after': records[-1]['record_id'] if len(rows) > limit else None}

    def list_records(self, idx, item_id, *, after=None, limit=100, kind=None):
        cid = self.repository.normalize_id(item_id)
        cursor = self.short_id(after, 'record') if after else 0
        k_clean = str(kind).strip().lower() if kind else None
        if k_clean and k_clean not in self.record_kinds:
            raise self.repository.error(422, 'invalid_record_kind', f"非法记录类型 {kind!r}，可选: {', '.join(self.record_kinds)}")
        with self.repository.transaction(idx, read_only=True) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute('SELECT id FROM kanban_items WHERE id=%s', (cid,))
                if not cur.fetchone():
                    raise self.repository.error(404, 'not_found', '未找到工作项')
                if cursor:
                    self._check_record(cur, cursor, cid)
                return self._records(cur, item_id=cid, after=cursor, limit=max(1, min(int(limit), 500)), kind=k_clean)

    def _check_record(self, cur, rid, cid):
        cur.execute('SELECT item_id FROM kanban_records WHERE id=%s', (rid,))
        row = cur.fetchone()
        if not row or row[0] != cid:
            raise self.repository.error(422, 'invalid_record_reference', '记录不存在或不属于当前工作项')

    def append_record(self, idx, item_id, body, user, *, can_write_fn=None, request_key=None):
        owner = self.repository.require_write(user, can_write_fn)
        cid = self.repository.normalize_id(item_id)
        content = str(body.get('body_md') or '').strip()
        refs = body.get('references') or []
        rec_kind = str(body.get('kind') or 'note').strip().lower()
        if rec_kind not in self.record_kinds:
            raise self.repository.error(422, 'invalid_record_kind', f"非法记录类型 {rec_kind!r}，可选: {', '.join(self.record_kinds)}")
        if not content or len(content) > 100000 or not isinstance(refs, list) or len(refs) > 50:
            raise self.repository.error(422, 'invalid_record', '正文需为 1–100000 字符，引用最多 50 条')
        refs = list(dict.fromkeys(f'record-{self.short_id(r, "record")}' for r in refs))
        if request_key and len(request_key) > 200:
            raise self.repository.error(422, 'invalid_request_key', '幂等键最长 200 字符')
        usage = self.parse_record_usage(body, rec_kind)
        self.check_channel(body, action='追加记录')
        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.require_agent(cur, body.get('agent_id'), owner)
                if request_key:
                    cur.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))', (f'kanban-record:{aid}:{request_key}',))
                # Serialize appends per issue before allocating IDs: an incremental cursor cannot skip a late commit.
                item_meta = self.lock_record_item(cur, cid)
                if not item_meta:
                    raise self.repository.error(404, 'not_found', '未找到工作项')
                for ref in refs:
                    self._check_record(cur, self.short_id(ref, 'record'), cid)
                if request_key:
                    cur.execute('SELECT id,item_id,body_md,references_ids,kind FROM kanban_records WHERE agent_id=%s AND request_key=%s', (aid, request_key))
                    old = cur.fetchone()
                    if old:
                        if (old[1], old[2], old[3]) != (cid, content, refs):
                            raise self.repository.error(409, 'idempotency_key_conflict', '相同幂等键对应不同内容')
                        return {'record_id': f'record-{old[0]}', 'issue_id': cid, 'agent_id': f'agent-{aid}', 'kind': old[4], 'replayed': True}
                self.before_append(cur, cid, aid, rec_kind, item_meta, body)
                updated_usage = self.apply_record_usage(cur, cid, usage, rec_kind, body)
                cur.execute('INSERT INTO kanban_records(item_id,agent_id,kind,body_md,references_ids,request_key) VALUES(%s,%s,%s,%s,%s::jsonb,%s) RETURNING id', (cid, aid, rec_kind, content, json.dumps(refs), request_key))
                rid = cur.fetchone()[0]
                _touch_status(cur, aid, cid, _extract_short_focus(content), active=True)
                return self.after_append(cur, cid, aid, rid, rec_kind, item_meta, content, updated_usage)

    def summarize(self, idx, item_id, body, user, *, can_write_fn=None):
        owner = self.repository.require_write(user, can_write_fn)
        cid = self.repository.normalize_id(item_id)
        content = str(body.get('body_md') or '').strip()
        through = self.short_id(body.get('through'), 'record')
        version = body.get('expected_version')
        if type(version) is not int or version < 1 or not content or len(content) > 100000:
            raise self.repository.error(422, 'invalid_summary', '需要正文及正整数 expected_version')
        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.require_agent(cur, body.get('agent_id'), owner)
                cur.execute('SELECT version FROM kanban_items WHERE id=%s FOR UPDATE', (cid,))
                row = cur.fetchone()
                if not row:
                    raise self.repository.error(404, 'not_found', '未找到工作项')
                if row[0] != version:
                    raise self.repository.error(409, 'version_conflict', '摘要基线版本已变化，请重新读取合并')
                self._check_record(cur, through, cid)
                cur.execute('SELECT max(id) FROM kanban_records WHERE item_id=%s', (cid,))
                if cur.fetchone()[0] != through:
                    raise self.repository.error(409, 'new_records', '有新记录尚未纳入，请重新读取后整理')
                cur.execute('INSERT INTO kanban_summaries(item_id,agent_id,through_id,version,body_md) VALUES(%s,%s,%s,%s,%s)', (cid, aid, through, version + 1, content))
                cur.execute('UPDATE kanban_items SET version=version+1,updated_at=%s WHERE id=%s', (self.repository.now(), cid))
                _touch_status(cur, aid, cid, None, active=True)
                return {'issue_id': cid, 'version': version + 1, 'through': f'record-{through}', 'agent_id': f'agent-{aid}', 'body_md': content}

    def normalize_doc_type(self, raw: str) -> str:
        clean = str(raw or '').strip().lower()
        mapped = DOC_TYPE_ALIASES.get(clean)
        if not mapped:
            raise self.repository.error(422, 'invalid_doc_type', f"非法文档类型 {raw!r}，可选: design（设计说明）、walkthrough（代码导读，别名 refine）、test_report（测试报告）")
        return mapped

    def list_docs(self, idx, item_id: str, *, doc_type: str | None = None):
        cid = self.repository.normalize_id(item_id)
        dtype = self.normalize_doc_type(doc_type) if doc_type else None
        with self.repository.transaction(idx, read_only=True) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                cur.execute('SELECT id FROM kanban_items WHERE id=%s', (cid,))
                if not cur.fetchone():
                    raise self.repository.error(404, 'not_found', '未找到工作项')
                cur.execute(
                    """
                    SELECT d.doc_type, d.version, d.agent_id, a.display_name, d.author, d.body_md, d.created_at
                    FROM kanban_docs d
                    LEFT JOIN kanban_agents a ON a.id = d.agent_id
                    WHERE d.item_id = %s AND (%s::text IS NULL OR d.doc_type = %s)
                    ORDER BY d.doc_type ASC, d.version DESC
                    LIMIT 50
                    """,
                    (cid, dtype, dtype),
                )
                revs = [
                    {
                        'doc_type': r[0],
                        'version': int(r[1]),
                        'agent_id': f'agent-{r[2]}' if r[2] else None,
                        'display_name': r[3] or '',
                        'author': r[4] or (f'agent-{r[2]}' if r[2] else 'user'),
                        'body_md': r[5],
                        'created_at': self.repository.format_time(r[6]),
                    }
                    for r in cur.fetchall()
                ]
                return {'item_id': cid, 'revisions': revs}

    def put_doc(self, idx, item_id: str, doc_type: str, body: dict, user, *, can_write_fn=None):
        owner = self.repository.require_write(user, can_write_fn)
        cid = self.repository.normalize_id(item_id)
        dtype = self.normalize_doc_type(doc_type)
        content = str((body or {}).get('body_md') or '').strip()
        if not content or len(content) > 200000:
            raise self.repository.error(422, 'invalid_doc', '文档正文需为 1–200000 字符')
        exp_ver = (body or {}).get('expected_version')
        if exp_ver is not None and (type(exp_ver) is not int or exp_ver < 0):
            raise self.repository.error(422, 'invalid_version', 'expected_version 需为非负整数')
        raw_agent = (body or {}).get('agent_id')
        self.check_channel(body, action='提交文档')
        turns_delta, tokens_delta, _, progress_val = self.parse_usage(body)
        with self.repository.transaction(idx, read_only=False) as conn:
            self.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.require_agent(cur, raw_agent, owner) if raw_agent else None
                cur.execute('SELECT domain, stage_usage, external_links FROM kanban_items WHERE id=%s FOR UPDATE', (cid,))
                item_row = cur.fetchone()
                if not item_row:
                    raise self.repository.error(404, 'not_found', '未找到工作项')
                item_domain, item_usage, item_ext_links = item_row[0], item_row[1], item_row[2]
                cur.execute('SELECT COALESCE(MAX(version), 0) FROM kanban_docs WHERE item_id=%s AND doc_type=%s', (cid, dtype))
                cur_ver = int(cur.fetchone()[0])
                if dtype == 'design':
                    self.before_design(
                        cid,
                        str(item_domain or ''),
                        item_usage if isinstance(item_usage, dict) else {},
                        item_ext_links if isinstance(item_ext_links, list) else [],
                        existing_design_version=cur_ver,
                        force=bool((body or {}).get('force')),
                    )
                self.apply_usage(
                    cur,
                    cid,
                    turns_delta=turns_delta,
                    tokens_delta=tokens_delta,
                    progress=progress_val,
                    block_on_paused=True,
                    force=bool((body or {}).get('force')),
                )
                if exp_ver is not None and cur_ver != exp_ver:
                    raise self.repository.error(409, 'version_conflict', f'{cid} {dtype} 文档版本已变化（当前 v{cur_ver}，请求预期 v{exp_ver}）')
                new_ver = cur_ver + 1
                author_label = f'agent-{aid}' if aid else owner
                cur.execute(
                    """
                    INSERT INTO kanban_docs(item_id, doc_type, version, agent_id, author, body_md)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    RETURNING created_at
                    """,
                    (cid, dtype, new_ver, aid, author_label, content),
                )
                c_at = cur.fetchone()[0]
                cur.execute('UPDATE kanban_items SET version=version+1, updated_at=%s WHERE id=%s', (self.repository.now(), cid))
                if aid:
                    _touch_status(cur, aid, cid, None, active=True)
                return {
                    'issue_id': cid,
                    'doc_type': dtype,
                    'version': new_ver,
                    'agent_id': f'agent-{aid}' if aid else None,
                    'author': author_label,
                    'body_md': content,
                    'created_at': self.repository.format_time(c_at),
                }
