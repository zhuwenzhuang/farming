"""Compatibility client for hosts exposing the PostgreSQL Kanban HTTP API."""
from urllib.parse import quote


def execute_command(args, client, *, check_checkout, read_text, split_csv, error, default_agent='',
                    load_json=None, fields=lambda op, args: {}, after=lambda op, args, client, body, result: result,
                    before_close=None):
    act = args.action
    item_id = quote(str(getattr(args, 'id', '') or ''), safe='')
    cli_agent_id = str(getattr(args, 'agent_id', '') or '').strip() or default_agent
    def file_payload(path):
        if not path:
            return {}
        if load_json:
            return load_json(path)
        import json
        parsed = json.loads(read_text(None, path, label='--file'))
        if not isinstance(parsed, dict):
            raise error('--file 内容必须为 JSON 对象', exit_code=2)
        return parsed

    if act == 'prime':
        sync_info = check_checkout()
        res = client.request_v1('GET', '/kanban/prime')
        if isinstance(res, dict):
            res['_local_checkout'] = sync_info
        return res
    if act == 'board':
        check_checkout()
        return client.request_v1('GET', '/kanban/board')
    if act == 'guide':
        sync_info = check_checkout()
        target = getattr(args, 'target', None)
        params = {}
        if target in ('backlog', 'doing', 'done', 'all'):
            params['stage'] = target
        elif target:
            params['slug'] = target
        if args.stage:
            params['stage'] = args.stage
        if getattr(args, 'owner', None):
            params['owner'] = args.owner
        res = client.request_v1('GET', '/kanban/guides', params=params)
        if isinstance(res, dict):
            res['_cli_index_only'] = bool(not target and not args.stage and not getattr(args, 'all', False))
            res['_local_checkout'] = sync_info
        return res
    if act == 'guide-update':
        body = {}
        if getattr(args, 'reset', False):
            body['reset'] = True
        if getattr(args, 'if_rev', None) is not None:
            body['expected_rev'] = args.if_rev
        if args.title is not None:
            body['title'] = args.title
        if args.summary is not None:
            body['summary'] = args.summary
        if args.stage is not None:
            body['stage'] = args.stage
        if args.ordinal is not None:
            body['ordinal'] = args.ordinal
        txt = read_text(args.body, args.body_file, label='--body-file')
        if txt is not None:
            body['body_md'] = txt
        if args.note:
            body['change_note'] = args.note
        return client.request_v1('PUT', f"/kanban/guides/{quote(args.slug, safe='')}", data=body)
    if act == 'ready':
        check_checkout()
        ready_params = {
            'domain': args.domain,
            'priority': args.priority,
            'tag': args.tag,
            'assignee': args.assignee,
            'q': args.q,
            'limit': args.limit,
        }
        if getattr(args, 'all', False):
            ready_params['all_assignees'] = 'true'
        return client.request_v1('GET', '/kanban/ready', params=ready_params)
    if act == 'claim':
        check_checkout()
        if not args.id and not args.claim_next:
            raise error('请指定要认领的条目 ID，或传 --next 自动领取未锁定条目', exit_code=2)
        if args.id and args.claim_next:
            raise error('条目 ID 与 --next 不能同时指定', exit_code=2)
        return client.request_v1(
            'POST',
            '/kanban/claim',
            data={
                'agent_id': args.agent_id,
                'item_id': args.id,
                'next': bool(args.claim_next or not args.id),
                'role': args.role,
                'column': args.column,
                'domain': args.domain,
                'worktree': args.worktree,
                'focus': args.focus,
                'keep_others': bool(args.keep_others),
                'all_assignees': bool(args.all_assignees),
                'force': bool(args.force),
            },
        )
    if act == 'log' and not args.id:
        return client.request_v1('GET', '/kanban/events', params={'limit': args.limit})
    if act == 'show':
        view_arg = getattr(args, 'view', 'agent')
        if view_arg == 'refine':
            view_arg = 'walkthrough'
        full_mode = bool(getattr(args, 'full', False) or args.events or view_arg in ('all', 'design', 'walkthrough', 'test'))
        res = client.request_v1(
            'GET',
            f'/kanban/items/{item_id}',
            params={'include_events': 'true' if args.events else 'false'},
        )
        res['_cli_show_events'] = bool(args.events)
        res['_cli_full'] = full_mode
        res['_cli_view'] = view_arg
        return res
    if act == 'doc':
        if args.doc_type in ('test', 'test_report'):
            dtype = 'test_report'
        elif args.doc_type in ('walkthrough', 'refine'):
            dtype = 'walkthrough'
        else:
            dtype = 'design'
        body = {'body_md': read_text(args.body, args.body_file, label='文档正文')}
        if cli_agent_id:
            body['agent_id'] = cli_agent_id
        if args.if_version is not None:
            body['expected_version'] = args.if_version
        if getattr(args, 'turns', None) is not None:
            body['turns'] = args.turns
        if getattr(args, 'tokens', None) is not None:
            body['tokens'] = args.tokens
        if getattr(args, 'progress', None) is not None:
            body['progress'] = args.progress
        return client.request_v1('PUT', f'/kanban/items/{item_id}/docs/{dtype}', data=body)
    if act == 'stage':
        body = {
            'column': 'doing',
            'stage': args.stage,
            'turns': args.turns,
            'transition_reason': args.reason,
        }
        if args.tokens is not None:
            body['tokens'] = args.tokens
        if getattr(args, 'progress', None) is not None:
            body['progress'] = args.progress
        if getattr(args, 'metric', None) is not None:
            body['impact_metric'] = args.metric
        if getattr(args, 'review_scope', None) is not None:
            body['review_scope'] = args.review_scope
        if getattr(args, 'actor', None) is not None:
            body['actor'] = args.actor
        elif cli_agent_id:
            body['agent_id'] = cli_agent_id
        if getattr(args, 'force', False):
            body['force'] = True
        res = client.request_v1('PATCH', f'/kanban/items/{item_id}', data=body)
        if isinstance(res, dict):
            res['_cli_stage_transition'] = True
        return res
    if act in ('append', 'summarize'):
        body = {'agent_id': args.agent_id, 'body_md': read_text(args.body, args.body_file, label='正文')}
        if act == 'append':
            body['kind'] = getattr(args, 'kind', None) or 'note'
            body['references'] = split_csv(args.references)
            if getattr(args, 'turns', None) is not None:
                body['turns'] = args.turns
            if getattr(args, 'tokens', None) is not None:
                body['tokens'] = args.tokens
            if getattr(args, 'progress', None) is not None:
                body['progress'] = args.progress
            if getattr(args, 'extend_turns', None) is not None:
                body['extend_turns'] = args.extend_turns
            if getattr(args, 'force', False):
                body['force'] = True
            headers = {'Idempotency-Key': args.idempotency_key} if args.idempotency_key else None
            return client.request_v1('POST', f'/kanban/items/{item_id}/records', data=body, headers=headers)
        body.update(through=args.through, expected_version=args.if_version)
        return client.request_v1('POST', f'/kanban/items/{item_id}/summaries', data=body)
    if act == 'comment':
        txt = read_text(args.body if args.body is not None else args.text, args.body_file, label='--body-file')
        if not txt:
            raise error('请提供评论正文（位置参数、--body 或 --body-file）', exit_code=2)
        body = {'kind': args.kind, 'body_md': txt}
        if args.author:
            body['author'] = args.author
        elif cli_agent_id and args.kind != 'human_constraint':
            body['agent_id'] = cli_agent_id
        if args.pin:
            body['pinned'] = True
        return client.request_v1('POST', f'/kanban/items/{item_id}/comments', data=body)
    if act == 'unlink':
        body = {}
        if args.target:
            body['target_id'] = args.target
            if args.rel:
                body['rel'] = args.rel
        elif args.ref:
            body['ref'] = args.ref
        else:
            raise error('unlink 需要指定 --target（条目关系）或 --ref（外部产物）', exit_code=2)
        if getattr(args, 'actor', None):
            body['actor'] = args.actor
        elif cli_agent_id:
            body['agent_id'] = cli_agent_id
        return client.request_v1('POST', f'/kanban/items/{item_id}/unlink', data=body)
    if act == 'reopen':
        body = {'column': args.column, 'reason': args.reason or ''}
        if getattr(args, 'actor', None):
            body['actor'] = args.actor
        elif cli_agent_id:
            body['agent_id'] = cli_agent_id
        if args.column == 'review':
            return client.request_v1('POST', f'/kanban/items/{item_id}/reopen', data=body, timeout=95)
        return client.request_v1('POST', f'/kanban/items/{item_id}/reopen', data=body)
    if act == 'revisions':
        return client.request_v1('GET', f'/kanban/items/{item_id}/revisions', params={'rev': args.rev, 'diff': args.diff})
    if act == 'log':
        return client.request_v1(
            'GET',
            f'/kanban/items/{item_id}/records',
            params={'limit': args.limit, 'after': args.after, 'kind': getattr(args, 'kind', None)},
        )
    if act in ('ls', 'list'):
        return client.request_v1(
            'GET',
            '/kanban/items',
            params={
                'domain': args.domain,
                'column': args.column,
                'stage': getattr(args, 'stage', None),
                'priority': args.priority,
                'outcome': args.outcome,
                'tag': args.tag,
                'agent': args.agent,
                'assignee': args.assignee,
                **fields('list', args),
                'q': args.q,
                'mismatch_only': 'true' if getattr(args, 'mismatches', False) else None,
                'include_archived': 'true' if args.include_archived else None,
                'limit': args.limit,
            },
        )
    if act in ('add', 'create'):
        body = file_payload(args.file)
        if args.domain:
            body['domain'] = args.domain
        if args.title:
            body['title'] = args.title
        if args.priority:
            body['priority'] = args.priority
        if args.value is not None:
            body['value_score'] = args.value
        if args.metric is not None:
            body['impact_metric'] = args.metric
        if args.impact is not None:
            body['value_reason'] = args.impact
        if args.column:
            body['column'] = args.column
        if args.outcome:
            body['outcome'] = args.outcome
        if args.agent_id:
            body['agent_id'] = args.agent_id
        if args.assignee is not None:
            body['assignee'] = args.assignee
        body.update(fields('create', args))
        if args.flag:
            body['flag'] = args.flag
        if args.branch:
            body['branch'] = args.branch
        if args.tag:
            tags = list(body.get('tags') or [])
            for t in args.tag:
                tags.extend([p.strip() for p in t.split(',') if p.strip()])
            body['tags'] = tags
        if args.summary is not None:
            body['summary'] = args.summary
        rev_txt = read_text(args.review, args.review_file, label='--review-file')
        if rev_txt is not None:
            body['review_md'] = rev_txt
        ctx = read_text(args.context, args.context_file, label='--context-file')
        if ctx is not None:
            body['context_md'] = ctx
        if args.discovered_from:
            body['discovered_from'] = args.discovered_from
        if getattr(args, 'subtask_of', None):
            body['subtask_of'] = args.subtask_of
        if args.blocked_by:
            body['blocked_by'] = args.blocked_by
        if args.constraint:
            body['human_constraint'] = args.constraint
        if args.note:
            body['change_note'] = args.note
        hdrs = {'Idempotency-Key': args.idempotency_key} if args.idempotency_key else None
        created = client.request_v1('POST', '/kanban/items', data=body, headers=hdrs)
        return after('create', args, client, body, created)
    if act == 'update':
        body = file_payload(args.file)
        for k, val in (
            ('title', args.title),
            ('summary', args.summary),
            ('priority', args.priority),
            ('value_score', args.value),
            ('impact_metric', args.metric),
            ('value_reason', args.impact),
            ('column', args.column),
            ('stage', getattr(args, 'stage', None)),
            ('turns', getattr(args, 'turns', None)),
            ('tokens', getattr(args, 'tokens', None)),
            ('progress', getattr(args, 'progress', None)),
            ('outcome', args.outcome),
            ('assignee', args.assignee),
            ('flag', args.flag),
            ('branch', args.branch),
            ('close_reason', args.close_reason),
            ('transition_reason', args.reason),
            ('review_scope', args.review_scope),
            ('change_note', args.note or args.reason),
            ('actor', args.actor),
        ):
            if val is not None:
                body[k] = val
        if 'actor' not in body and cli_agent_id:
            body['agent_id'] = cli_agent_id
        if args.tags is not None:
            body['tags'] = [p.strip() for p in args.tags.split(',') if p.strip()]
        if args.add_tag:
            body['add_tags'] = split_csv(args.add_tag)
        if args.rm_tag:
            body['remove_tags'] = split_csv(args.rm_tag)
        if args.archive:
            body['archived'] = True
        elif args.unarchive:
            body['archived'] = False
        body.update(fields('update', args))
        hdrs = {'If-Match': str(args.if_version)} if args.if_version is not None else None
        if body.get('column') == 'review':
            return client.request_v1('PATCH', f'/kanban/items/{item_id}', data=body, headers=hdrs, timeout=95)
        return client.request_v1('PATCH', f'/kanban/items/{item_id}', data=body, headers=hdrs)
    if act == 'link':
        if args.rel or args.target:
            if not (args.rel and args.target):
                raise error('条目关系关联需同时指定 --rel 与 --target', exit_code=2)
            body = {'rel': args.rel, 'target_id': args.target, 'note': args.note or ''}
        else:
            if not (args.kind and (args.ref or args.url)):
                raise error('外部产物关联需指定 --kind 以及 --ref 或 --url', exit_code=2)
            body = {
                'kind': args.kind,
                'ref': args.ref or '',
                'url': args.url or '',
                'label': args.label or '',
                'note': args.note or '',
            }
        if args.actor:
            body['actor'] = args.actor
        elif cli_agent_id:
            body['agent_id'] = cli_agent_id
        res = client.request_v1('POST', f'/kanban/items/{item_id}/links', data=body)
        return after('link', args, client, body, res)
    if act == 'close':
        if before_close:
            before_close(args, client, item_id)
        body = {'outcome': args.outcome, 'reason': args.reason}
        if args.duplicate_of:
            body['duplicate_of'] = args.duplicate_of
        if args.summary:
            body['summary'] = args.summary
        if args.actor:
            body['actor'] = args.actor
        elif cli_agent_id:
            body['agent_id'] = cli_agent_id
        if getattr(args, 'force', False):
            body['force'] = True
        return client.request_v1('POST', f'/kanban/items/{item_id}/close', data=body)
    return NotImplemented
