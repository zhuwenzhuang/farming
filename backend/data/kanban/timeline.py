"""Merge card records, review comments, summaries and audit events into a stable timeline."""
from __future__ import annotations

import re
from typing import Any


def first_meaningful_line(text: str, max_len: int = 96) -> str:
    for raw in str(text or '').splitlines():
        line = re.sub(r'^[#>*\-\s`]+', '', raw).strip()
        if line:
            return line if len(line) <= max_len else (line[: max_len - 1] + '…')
    return ''


def build_timeline(item: dict[str, Any], kind_labels: dict[str, str]) -> list[dict[str, Any]]:
    """Assemble records, discussion comments, historical summaries, and audit events into one newest-first stream."""
    through_num = 0
    curr_sum = item.get('current_summary')
    if isinstance(curr_sum, dict):
        if curr_sum.get('through_id'):
            through_num = int(curr_sum['through_id'])
        elif curr_sum.get('through'):
            m = re.match(r'^record-(\d+)$', str(curr_sum['through']))
            if m:
                through_num = int(m.group(1))

    entries: list[dict[str, Any]] = []
    for r in item.get('records') or []:
        rk = str(r.get('kind') or 'note').lower()
        cat = 'review' if rk == 'review' else 'record'
        rec_id_str = str(r.get('record_id') or r.get('id') or '')
        id_num = int(r.get('id_num') or 0)
        if not id_num and rec_id_str.startswith('record-'):
            try:
                id_num = int(rec_id_str.split('-', 1)[1])
            except ValueError:
                id_num = 0
        aname = str(r.get('display_name') or r.get('agent_name') or '').strip()
        aid = str(r.get('agent_id') or '').strip()
        author = f'{aname} ({aid})' if (aname and aid and aname != aid) else (aname or aid or 'agent')
        body = str(r.get('body_md') or '')
        entries.append({
            'uid': rec_id_str or f'record-{id_num}',
            'source': 'record',
            'category': cat,
            'kind': rk,
            'kind_label': kind_labels.get(rk, '推进记录'),
            'author': author,
            'agent_id': aid or None,
            'provider': str(r.get('provider') or ''),
            'model': str(r.get('model') or ''),
            'references': list(r.get('references') or []),
            'title': first_meaningful_line(body),
            'body_md': body,
            'is_unsummarized': bool(id_num and id_num > through_num),
            'created_at': str(r.get('created_at') or ''),
            '_ord': (1, id_num),
        })

    for c in item.get('comments') or []:
        ck = str(c.get('kind') or 'comment').lower()
        # Unresolved human_constraints are already pinned at the top of detail view
        if ck == 'human_constraint' and not c.get('resolved'):
            continue
        cat = 'record' if ck == 'human_constraint' else 'review'
        label = '已处理约束' if ck == 'human_constraint' else ('评审反馈' if ck == 'review_feedback' else '讨论评论')
        body = str(c.get('body_md') or '')
        cid = int(c.get('id') or 0)
        entries.append({
            'uid': f'comment-{cid}',
            'source': 'comment',
            'category': cat,
            'kind': 'constraint' if ck == 'human_constraint' else ('review' if ck == 'review_feedback' else 'comment'),
            'kind_label': label,
            'author': str(c.get('author') or 'user'),
            'agent_id': None,
            'references': [],
            'title': first_meaningful_line(body),
            'body_md': body,
            'is_unsummarized': False,
            'created_at': str(c.get('created_at') or ''),
            '_ord': (2, cid),
        })

    summaries = item.get('summaries') or []
    for s in summaries[1:]:
        ver = int(s.get('version') or 0)
        body = str(s.get('body_md') or '')
        actor = str(s.get('agent_id') or s.get('actor') or 'system')
        through_ref = str(s.get('through') or s.get('through_record_id') or '')
        entries.append({
            'uid': f'summary-v{ver}',
            'source': 'summary',
            'category': 'system',
            'kind': 'summary',
            'kind_label': f'历史说明 v{ver}',
            'author': actor,
            'agent_id': s.get('agent_id'),
            'references': [through_ref] if through_ref else [],
            'title': first_meaningful_line(body),
            'body_md': body,
            'is_unsummarized': False,
            'created_at': str(s.get('created_at') or ''),
            '_ord': (3, ver),
        })

    for ev in item.get('events') or []:
        ev_id = int(ev.get('id') or 0)
        ev_sum = str(ev.get('summary') or '')
        entries.append({
            'uid': f'event-{ev_id}',
            'source': 'event',
            'category': 'system',
            'kind': str(ev.get('event_type') or 'updated'),
            'kind_label': '系统变更',
            'author': str(ev.get('actor') or 'system'),
            'agent_id': None,
            'references': [],
            'title': ev_sum,
            'body_md': ev_sum,
            'is_unsummarized': False,
            'created_at': str(ev.get('created_at') or ''),
            '_ord': (0, ev_id),
        })

    entries.sort(key=lambda e: (e.get('created_at') or '', e['_ord'][0], e['_ord'][1]), reverse=True)
    for e in entries:
        e.pop('_ord', None)
    return entries
