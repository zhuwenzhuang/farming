"""Row-locked card selection and agent assignment for PostgreSQL boards."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Collection

from .activity import PostgresActivity
from .contributions import ACTIVE_TTL_SECONDS, VALID_AGENT_ROLES


@dataclass(frozen=True)
class PostgresClaims:
    activity: PostgresActivity
    domains: Collection[str]
    viewer_tokens: Callable
    matches_viewer: Callable
    read_target: Callable
    # A trusted host supplies a SQL predicate and separate bind parameters.
    eligibility: Callable
    after_claim: Callable
    parent_message: Callable

    def claim_kanban_item(self, idx, body, user, *, can_write_fn=None):
        owner = self.activity.repository.require_write(user, can_write_fn)
        body = body or {}
        role = str(body.get('role') or 'author').strip().lower()
        if role not in VALID_AGENT_ROLES:
            raise self.activity.repository.error(422, 'invalid_role', "role 仅支持 'author'、'refine' 或 'reviewer'")
        focus = str(body.get('focus') or '').replace('`', '').strip()[:80]
        worktree = str(body.get('worktree') or '').strip()[:400]
        force = bool(body.get('force'))
        keep_others = bool(body.get('keep_others'))
        use_next = bool(body.get('next')) or not str(body.get('item_id') or '').strip()

        if not use_next:
            target_cid = self.activity.repository.normalize_id(body['item_id'])
            target_col = ''
            prefer_repair_review = False
            dom = ''
            viewer_tokens: set[str] = set()
        else:
            target_cid = ''
            explicit_col = str(body.get('column') or '').strip().lower()
            target_col = explicit_col or ('doing' if role == 'reviewer' else 'backlog')
            if target_col not in ('backlog', 'doing'):
                raise self.activity.repository.error(422, 'invalid_column', "claim --next 仅支持 'backlog' 或 'doing' 列")
            prefer_repair_review = (not explicit_col and role == 'author')
            dom = str(body.get('domain') or '').strip().upper()
            if dom and dom not in self.domains:
                raise self.activity.repository.error(422, 'invalid_domain', f"非法模块前缀 {dom!r}，可选: {', '.join(self.domains)}")
            viewer_tokens = set() if bool(body.get('all_assignees')) else self.viewer_tokens(user)

        with self.activity.repository.transaction(idx, read_only=False) as conn:
            self.activity.repository.ensure_schema(conn)
            with conn.cursor() as cur:
                aid = self.activity.contributions.require_agent(cur, body.get('agent_id'), owner)
                if not use_next:
                    cid = target_cid
                    cur.execute(
                        """
                        SELECT array_agg(s.id ORDER BY s.seq)
                        FROM kanban_links l
                        JOIN kanban_items s ON s.id = l.src_id
                        WHERE l.rel = 'subtask_of' AND s.archived = false AND l.dst_id = %s
                        """,
                        (cid,),
                    )
                    children = (cur.fetchone() or [None])[0] or []
                    if children:
                        raise self.activity.repository.error(
                            422,
                            'parent_has_subtasks',
                            self.parent_message(cid, children),
                            details={'item_id': cid, 'children': children},
                        )
                    col_key = self.activity._check_exclusive_lease(cur, cid, aid, force=force)
                    title, col_key, val_score = self.read_target(cur, cid, role, force)
                else:
                    bypass_assignee = bool(body.get('all_assignees')) or not viewer_tokens
                    viewer_pref_key = '' if bool(body.get('all_assignees')) else self.activity.repository.viewer_key(user)
                    token_list = sorted(viewer_tokens)
                    excluded_ids: list[str] = []
                    chosen = None
                    scan_phases: list[tuple[str, bool]] = []
                    if prefer_repair_review:
                        scan_phases.append(('review', True))
                    scan_phases.append((target_col, False))
                    for phase_col, repair_only in scan_phases:
                        if chosen is not None:
                            break
                        eligible, parameters = self.eligibility(role, repair_only)
                        for _ in range(16):
                            cur.execute(
                                f"""
                                SELECT i.id, i.title, i.column_key, i.value_score, i.assignee, i.assignee_id
                                FROM kanban_items i
                                WHERE i.column_key = %s
                                  AND i.archived = false
                                  AND ({eligible})
                                  AND (%s = '' OR i.domain = %s)
                                  AND NOT (i.id = ANY(%s::text[]))
                                  AND (
                                      %s = ''
                                      OR NOT EXISTS (
                                          SELECT 1
                                          FROM kanban_user_item_prefs p
                                          WHERE p.user_key = %s
                                            AND p.item_id = i.id
                                            AND p.muted = true
                                      )
                                  )
                                  AND (
                                      %s
                                      OR (
                                          BTRIM(COALESCE(i.assignee, ''), E' \t\n\r') = ''
                                          AND BTRIM(COALESCE(i.assignee_id, ''), E' \t\n\r') = ''
                                      )
                                      OR LOWER(BTRIM(COALESCE(i.assignee, ''), E' \t\n\r')) = ANY(%s::text[])
                                      OR LOWER(BTRIM(COALESCE(i.assignee_id, ''), E' \t\n\r')) = ANY(%s::text[])
                                  )
                                  AND NOT EXISTS (
                                      SELECT 1
                                      FROM kanban_links ls
                                      JOIN kanban_items sub ON sub.id = ls.src_id
                                      WHERE ls.rel = 'subtask_of'
                                        AND ls.dst_id = i.id
                                        AND sub.archived = false
                                  )
                                  AND NOT EXISTS (
                                      SELECT 1
                                      FROM kanban_links lb
                                      JOIN kanban_items blk ON blk.id = lb.dst_id
                                      WHERE lb.rel = 'blocked_by'
                                        AND lb.src_id = i.id
                                        AND blk.archived = false
                                        AND blk.column_key <> 'done'
                                  )
                                  AND NOT EXISTS (
                                      SELECT 1
                                      FROM kanban_agent_status s
                                      WHERE s.item_id = i.id
                                        AND s.active = true
                                        AND s.updated_at >= NOW() - (%s * INTERVAL '1 second')
                                  )
                                ORDER BY i.value_score DESC, i.seq ASC, i.id ASC
                                FOR UPDATE OF i SKIP LOCKED
                                LIMIT 1
                                """,
                                (
                                    phase_col,
                                    *parameters,
                                    dom,
                                    dom,
                                    excluded_ids,
                                    viewer_pref_key,
                                    viewer_pref_key,
                                    bypass_assignee,
                                    token_list,
                                    token_list,
                                    ACTIVE_TTL_SECONDS,
                                ),
                            )
                            cand = cur.fetchone()
                            if not cand:
                                break
                            r_id, r_title, r_col, r_score, r_asg, r_asg_id = cand
                            if not bypass_assignee and not self.matches_viewer(
                                {'assignee': r_asg, 'assignee_id': r_asg_id},
                                viewer_tokens,
                            ):
                                excluded_ids.append(r_id)
                                continue
                            cur.execute(
                                """
                                SELECT 1
                                FROM kanban_agent_status
                                WHERE item_id = %s
                                  AND active = true
                                  AND updated_at >= NOW() - (%s * INTERVAL '1 second')
                                LIMIT 1
                                """,
                                (r_id, ACTIVE_TTL_SECONDS),
                            )
                            if cur.fetchone():
                                excluded_ids.append(r_id)
                                continue
                            chosen = (r_id, r_title, r_col, r_score)
                            break
                    if not chosen:
                        raise self.activity.repository.error(
                            404,
                            'no_unclaimed_item',
                            f'当前 {target_col} 列没有符合条件且未被其他 Agent 独占的可认领条目',
                        )
                    cid, title, col_key, val_score = chosen

                if not keep_others:
                    cur.execute(
                        'UPDATE kanban_agent_status SET active = false, updated_at = NOW() WHERE agent_id = %s AND item_id <> %s AND active = true',
                        (aid, cid),
                    )
                eff_focus = focus or ('独立评审中' if role == 'reviewer' else '已独占认领推进中')
                cur.execute(
                    """
                    INSERT INTO kanban_agent_status(agent_id, item_id, role, focus, mode, worktree, active, updated_at)
                    VALUES (%s, %s, %s, %s, 'working', %s, true, NOW())
                    ON CONFLICT (agent_id, item_id) DO UPDATE SET
                        role = EXCLUDED.role,
                        focus = EXCLUDED.focus,
                        mode = 'working',
                        worktree = CASE WHEN EXCLUDED.worktree <> '' THEN EXCLUDED.worktree ELSE kanban_agent_status.worktree END,
                        active = true,
                        updated_at = NOW()
                    RETURNING worktree
                    """,
                    (aid, cid, role, eff_focus, worktree),
                )
                eff_wt = (cur.fetchone() or [''])[0] or ''
                out_claim = {
                    'claimed': True,
                    'item_id': cid,
                    'title': title,
                    'column': col_key,
                    'value_score': int(val_score) if val_score is not None else 50,
                    'agent_id': f'agent-{aid}',
                    'role': role,
                    'focus': eff_focus,
                    'worktree': eff_wt,
                }
                out_claim.update(self.after_claim(cur, cid, col_key, role, aid, user))
                return out_claim
