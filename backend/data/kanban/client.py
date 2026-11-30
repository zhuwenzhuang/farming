"""Compatibility client for hosts exposing the PostgreSQL Kanban HTTP API."""
from urllib.parse import quote


def execute_command(args, client, *, check_checkout, read_text, split_csv, error, default_agent=''):
    act = args.action
    item_id = quote(str(getattr(args, 'id', '') or ''), safe='')
    cli_agent_id = str(getattr(args, 'agent_id', '') or '').strip() or default_agent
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
    return NotImplemented
