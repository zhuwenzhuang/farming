"""Python host binding for the Farming backend's ordered stage projection."""
from functools import lru_cache
import json
from pathlib import Path
import sqlite3
import threading

_local = threading.local()


@lru_cache(maxsize=1)
def _query():
    return Path(__file__).with_name('stage-projection.sql').read_text(encoding='utf-8')


def project_stages(stages, lane, cursor=None):
    if not hasattr(_local, 'connection'):
        connection = sqlite3.connect(':memory:')
        connection.row_factory = sqlite3.Row
        _local.connection = connection
    facts = [
        [s['key'], s['label'], s['status'], s.get('turns'), s.get('tokens'),
         s.get('budget_turns'), s.get('progress'), bool(s.get('exceeded')),
         [[step['status'], bool(step.get('note'))] for step in s.get('substeps') or []]]
        for s in stages
    ]
    row = dict(_local.connection.execute(_query(), {
        'stages': json.dumps(facts, ensure_ascii=False), 'lane': lane, 'cursor': cursor,
    }).fetchone())
    row['exceeded'] = bool(row['exceeded'])
    projected = []
    for stage, (done, total, all_done, gap, started) in zip(stages, json.loads(row.pop('substeps'))):
        projected.append({
            **stage, 'substeps_done': done, 'substeps_total': total,
            'substeps_all_done': bool(all_done), 'substeps_has_gap': bool(gap),
            'substeps_has_any': bool(started),
        })
    return {**row, 'stages': projected}
