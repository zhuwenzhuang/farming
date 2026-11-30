"""Human-readable board responses for the PostgreSQL-backed Kanban CLI."""


def _clip_md(text: str, max_chars: int) -> str:
    s = str(text or '').strip()
    if len(s) <= max_chars:
        return s
    return s[:max_chars].rstrip() + f'\n…（已截断，完整共 {len(s)} 字符）'


def format_collaboration(value, *, command, empty_leases, leases_heading, budget_warning):
    if value.get('acquired') is True and isinstance(value.get('lease'), dict):
        ls = value['lease']
        iss = f" · 关联 {ls['item_id']}" if ls.get('item_id') else ''
        return (
            f"# 已获取独占资源锁 {ls.get('resource_key') or (ls.get('resource_type', '') + ':' + ls.get('resource_id', ''))}\n"
            f"持有者: {ls.get('agent_id')}" + (f" ({ls['display_name']})" if ls.get('display_name') else '') + f"{iss}\n"
            f"用途: {ls.get('purpose') or '-'} · 有效期至: {ls.get('expires_at') or '-'}"
        )
    if 'released' in value and 'agent_id' in value and isinstance(value.get('released'), list):
        rel = value['released']
        return f"已释放独占锁（{value['agent_id']}）：{', '.join(rel) if rel else '无活跃锁'}"
    if 'leases' in value and isinstance(value.get('leases'), list) and 'items' not in value:
        leases = value['leases']
        if not leases:
            return empty_leases
        lines = [f"# {leases_heading}（{len(leases)}）"]
        for ls in leases:
            who = f"{ls.get('agent_id')}" + (f"({ls['display_name']})" if ls.get('display_name') else '')
            iss = f" [{ls['item_id']}]" if ls.get('item_id') else ''
            lines.append(f"- {ls.get('resource_key')} · 独占:{who}{iss} · {ls.get('purpose') or '-'} · 至 {ls.get('expires_at')}")
        return '\n'.join(lines)
    if value.get('claimed') is True and 'item_id' in value:
        sb = value.get('stage_budget') if isinstance(value.get('stage_budget'), dict) else {}
        st_part = f" · 阶段:{value['stage_label']}({sb.get('current_turns', 0)}/{sb.get('budget_turns', '-')}轮)" if value.get('stage_label') else ''
        out_s = (
            f"# 已独占认领 {value['item_id']} [{value.get('column')}{st_part}] · {value.get('title')}\n"
            f"持有者: {value.get('agent_id')} (role={value.get('role')})"
            + (f" · worktree={value['worktree']}" if value.get('worktree') else '')
            + f"\n状态: {value.get('focus') or '-'}"
        )
        sh = value.get('stage_harness')
        if isinstance(sh, dict) and sh.get('combined_md'):
            out_s += (
                f"\n\n---\n## 当前阶段 Harness（`{sh['slug']}` · `@{sh.get('owner')}` · `{sh.get('source_path')}`）\n"
                f"{sh['combined_md']}"
            )
        return out_s
    if value.get('claimed') is False and 'domain' not in value:
        return value.get('message') or '当前暂无符合条件且未被占用的可认领条目'
    if 'peer_updates' in value and 'agent_id' in value:
        name = f" ({value['display_name']})" if value.get('display_name') else ''
        mode_s = value.get('mode') or ('alive' if value.get('alive') else 'historical')
        act_i = ','.join(x.get('issue_id') or x.get('item_id', '') for x in (value.get('active_issues') or []))
        iss_s = f" · 跟进 {act_i}" if act_i else ''
        foc_s = f" · {value['focus']}" if value.get('focus') and value.get('alive') else ''
        lines = [f"心跳已更新：{value['agent_id']}{name} [{mode_s}]{iss_s}{foc_s}"]
        for cid_b, sb in (value.get('stage_budgets') or {}).items():
            if isinstance(sb, dict) and sb.get('current_label'):
                warn_s = budget_warning if sb.get('exceeded') else ''
                lines.append(f"阶段预算 [{cid_b} · {sb['current_label']}]: 本阶段 {sb.get('current_turns', 0)}/{sb.get('budget_turns', '-')} 轮（累计 {sb.get('total_turns', 0)} 轮）{warn_s}")
        updates = value.get('peer_updates') or []
        if updates:
            issues_str = ' '.join(dict.fromkeys(u['issue_id'] for u in updates))
            lines.append(f"\n# 看板有同伴新动态（上次心跳后新增 {len(updates)} 条，请运行 `{command} show {issues_str}` 查看）：")
            for u in updates:
                lines.append(f"- [{u['issue_id']} · {u['id']} · {u['kind']} · {u['author']}] {u.get('summary') or ''}")
        return '\n'.join(lines)
    if 'updated_checks' in value and 'mismatches' in value and 'checked_items' in value:
        sync_asg_s = f"，同步 {value['synced_assignees']} 项负责人" if value.get('synced_assignees') else ''
        lines = [
            f"# 外部关联状态核验完成：更新 {value['updated_checks']} 项关联状态{sync_asg_s}，扫描 {value['checked_items']} 个条目，发现 {value['mismatch_count']} 处不一致"
        ]
        for m in value.get('mismatches') or []:
            out_s = f":{m['outcome']}" if m.get('outcome') else ''
            w_s = '；'.join(w.get('message', '') for w in (m.get('warnings') or []))
            lines.append(f"- {m['id']} [{m['column']}{out_s}] {m['title']} -> {w_s}")
        return '\n'.join(lines)
    return None


def format_published(value, format_item):
    if value.get('reset') is True and 'slug' in value:
        return f"已清除 `{value['slug']}` (@{value.get('owner')}) 的盘中临时覆写，恢复读取 Git 版本。"
    if 'slug' in value and 'body_md' in value and 'stage' in value:
        src_s = f" · `{value['source_path']}`" if value.get('source_path') else ''
        body_out = value.get('combined_md') or value.get('body_md') or ''
        return f"# {value['title']} ({value['slug']} · @{value.get('owner') or 'default'} · rev {value['rev_no']}{src_s})\n> {value.get('summary') or ''}\n\n{body_out}"
    if 'doc_type' in value and 'issue_id' in value and 'body_md' in value:
        label = {'design': '设计说明', 'walkthrough': '代码导读', 'test_report': '测试报告'}.get(value['doc_type'], value['doc_type'])
        return f"# {value['issue_id']} · {label} v{value['version']}（{value.get('author') or '-'}）\n\n{value['body_md']}"
    if 'records' in value and 'domain' not in value and 'agent_id' not in value:
        recs = value.get('records') or []
        if not recs:
            return '暂无追加记录'
        lines = []
        for r in recs:
            rid = r.get('record_id') or r.get('id') or '-'
            rk = r.get('kind') or 'note'
            who = f"{r['display_name']}({r['agent_id']})" if r.get('display_name') else r.get('agent_id')
            refs = (' · 引用 ' + ', '.join(r['references'])) if r.get('references') else ''
            lines.append(f"### {rid} [{rk}] · {who} · {r.get('created_at')}{refs}\n{r.get('body_md') or ''}")
        if value.get('next_after'):
            lines.append(f"\n继续读取：--after {value['next_after']}")
        return '\n\n'.join(lines)
    if 'columns' in value and 'facets' in value and 'positioning' in value:
        c = value.get('counts') or {}
        lines = [
            f"# Agent 看板（共 {c.get('total', 0)} 项：Backlog {c.get('backlog', 0)} / 进行中 {c.get('doing', 0)} / 待评审 {c.get('review', 0)} / 已结束 {c.get('done', 0)}）"
        ]
        for col in value.get('columns') or []:
            lines.append(f"\n## {col['label']} ({col['count']})")
            if not col.get('items'):
                lines.append('（空）')
            else:
                for it in col.get('items') or []:
                    lines.append('- ' + format_item(it))
        return '\n'.join(lines)
    return None


def format_history(value):
    if 'unified_diff' in value and 'from_rev' in value:
        return value['unified_diff'].rstrip() or f"rev {value['from_rev']} 与 rev {value['to_rev']} 无文本差异"
    if 'revision' in value and 'item_id' in value:
        r = value['revision']
        return (
            f"# {value['item_id']} @ rev {r['rev_no']} · {r['title']}\n"
            f"Author: {r['author']} · {r['created_at']} · Note: {r.get('change_note') or '-'}\n"
            f"Summary: {r.get('summary') or '-'}\n\n"
            f"{r.get('context_md') or '（空）'}"
        )
    if 'revisions' in value and 'item_id' in value and 'domain' not in value:
        lines = [f"# {value['item_id']} 历史版本（当前 rev {value.get('current_rev_no')}, version {value.get('current_version')}）"]
        for r in value.get('revisions') or []:
            lines.append(f"- rev {r['rev_no']} · {r['created_at']} · {r['author']} · {r['context_chars']} chars · {r.get('change_note') or '-'}")
        return '\n'.join(lines)
    if 'events' in value and 'domain' not in value:
        header = f"# {value['item_id']} 变更动态" if value.get('item_id') else '# 全局看板变更动态'
        lines = [header]
        for ev in value.get('events') or []:
            prefix = f"{ev['item_id']} · " if not value.get('item_id') and ev.get('item_id') else ''
            lines.append(f"- [{ev['created_at']}] {prefix}{ev['actor']} · {ev['summary']}")
        return '\n'.join(lines)
    return None


def format_card_detail(value, lines, *, command, require_documents=False, missing_walkthrough=''):
    full_mode = bool(value.get('_cli_full'))
    view_mode = value.get('_cli_view') or 'agent'
    rev_md = value.get('review_md') or ''
    ctx_md = value.get('context_md') or ''
    current = value.get('current_summary')
    docs_obj = value.get('docs') or {}
    design_doc = docs_obj.get('design')
    walkthrough_doc = docs_obj.get('walkthrough')
    test_doc = docs_obj.get('test_report')
    if view_mode not in ('design', 'walkthrough', 'test') and (design_doc or walkthrough_doc or test_doc or require_documents):
        d_lbl = f"设计说明 v{design_doc['version']}" if design_doc else '设计说明 未填'
        w_lbl = f"代码导读 v{walkthrough_doc['version']}" if walkthrough_doc else '代码导读 未填'
        t_lbl = f"测试报告 v{test_doc['version']}" if test_doc else '测试报告 未填'
        lines.append(
            f"结构化文档: {d_lbl} · {w_lbl} · {t_lbl}"
            f"（查看 `--view design|walkthrough|test`；写入 `{command} doc {value['id']} --type design|walkthrough|test --body-file <md>`）"
        )
    body_cap = 100000 if full_mode else 750
    if view_mode == 'design':
        if design_doc:
            lines.append(f"\n## 设计说明 · v{design_doc['version']} · {design_doc.get('author') or '-'}\n{design_doc['body_md']}")
        else:
            lines.append(f"\n## 设计说明（回退初始上下文 rev {value.get('rev_no')}）\n{ctx_md or '（尚未编写设计说明）'}")
    elif view_mode == 'walkthrough':
        if walkthrough_doc:
            lines.append(f"\n## 代码导读 · v{walkthrough_doc['version']} · {walkthrough_doc.get('author') or '-'}\n{walkthrough_doc['body_md']}")
        else:
            lines.append('\n## 代码导读\n（尚未提交代码导读' + ('；' + missing_walkthrough if missing_walkthrough else '') + '）')
    elif view_mode == 'test':
        if test_doc:
            lines.append(f"\n## 测试报告 · v{test_doc['version']} · {test_doc.get('author') or '-'}\n{test_doc['body_md']}")
        else:
            ev_recs = [r for r in (value.get('records') or []) if r.get('kind') == 'evidence']
            if ev_recs:
                lines.append('\n## 测试报告（自动聚合实测证据记录）')
                for r in ev_recs:
                    lines.append(f"\n### {r.get('record_id')} · {r.get('agent_id')} · {r.get('created_at')}\n{r.get('body_md')}")
            else:
                lines.append('\n## 测试报告\n（尚未提交测试报告）')
    elif current and view_mode != 'all':
        stale_tag = f" · 新增 {value.get('unsummarized_count', 0)} 条待整理" if value.get('summary_stale') else ''
        lines.append(
            f"\n## 当前说明 · {current['agent_id']} · v{current['version']} · 覆盖至 {current['through']}{stale_tag}\n"
            + _clip_md(current['body_md'], body_cap)
        )
    elif view_mode == 'human':
        lines.append(f"\n## 当前说明 (rev {value.get('rev_no')})\n" + _clip_md(rev_md or ctx_md or '（尚未填写）', body_cap))
    elif view_mode == 'all':
        lines.append(f"\n## 方案说明 (rev {value.get('rev_no')})\n{rev_md or '（尚未填写方案说明）'}")
        if design_doc:
            lines.append(f"\n## 设计说明 (v{design_doc['version']})\n{design_doc['body_md']}")
        if walkthrough_doc:
            lines.append(f"\n## 代码导读 (v{walkthrough_doc['version']})\n{walkthrough_doc['body_md']}")
        if test_doc:
            lines.append(f"\n## 测试报告 (v{test_doc['version']})\n{test_doc['body_md']}")
        lines.append(f"\n## Agent 技术上下文 (rev {value.get('rev_no')})\n{ctx_md or '（尚未填写技术上下文）'}")
    else:
        lines.append(f"\n## 当前说明 (rev {value.get('rev_no')})\n" + _clip_md(ctx_md or rev_md or '（尚未填写）', body_cap))

    ext = value.get('external_links') or []
    ext_show = ext if full_mode else ext[:6]
    if ext_show:
        lines.append('\n## 工程关联产物')
        for lk in ext_show:
            chk = lk.get('check')
            live = lk.get('live')
            chk_s = f" [{chk.get('status_label')}]" if isinstance(chk, dict) and chk.get('status_label') else ''
            live_s = f" [live:{live.get('status')}]" if isinstance(live, dict) and live.get('status') else ''
            url_s = f" -> {lk['url']}" if lk.get('url') else ''
            lines.append(f"- [{lk.get('kind')}] {lk.get('label') or lk.get('ref')}{chk_s}{live_s}{url_s}")
        if len(ext) > len(ext_show):
            lines.append(f"- …另有 {len(ext) - len(ext_show)} 项关联（加 --full 查看）")
    links = value.get('links') or {}
    out_l = links.get('outgoing') or []
    in_l = links.get('incoming') or []
    if out_l or in_l:
        lines.append('\n## 条目关系')
        for lk in (out_l if full_mode else out_l[:6]):
            p = lk.get('peer') or {}
            lines.append(f"- {lk['rel']} -> {p.get('id')} [{p.get('column_label')}] {p.get('title')}")
        for lk in (in_l if full_mode else in_l[:6]):
            p = lk.get('peer') or {}
            lines.append(f"- <- {lk['rel']} 自 {p.get('id')} [{p.get('column_label')}] {p.get('title')}")

    all_recs = value.get('records') or []
    total_rec_cnt = int(value.get('record_count') or len(all_recs))
    if full_mode:
        other_cmts = [c for c in (value.get('comments') or []) if not (c.get('kind') == 'human_constraint' and not c.get('resolved'))]
        if other_cmts:
            lines.append('\n## 评论与评审记录')
            for c in other_cmts:
                lines.append(f"- [#{c['id']} {c['kind']} · {c['author']} · {c['created_at']}] {c['body_md']}")
        if all_recs:
            lines.append('\n## 追加记录')
            for r in all_recs:
                rid = r.get('record_id') or r.get('id') or '-'
                rk = r.get('kind') or 'note'
                lines.append(f"\n{rid} [{rk}] · {r['agent_id']} · {r['created_at']}" + (' · 引用 ' + ', '.join(r['references']) if r.get('references') else '') + '\n' + r['body_md'])
            if value.get('has_earlier_records'):
                lines.append(f"完整记录：{command} log {value['id']}")
        if value.get('_cli_show_events') and value.get('events'):
            lines.append('\n## 近期动态')
            for ev in (value.get('events') or [])[:15]:
                lines.append(f"- [{ev['created_at']}] {ev['actor']} · {ev['summary']}")
        return '\n'.join(lines)

    through_id = int(current.get('through_id') or 0) if isinstance(current, dict) else 0
    if current:
        new_recs = [r for r in all_recs if int(r.get('id_num') or 0) > through_id]
    else:
        new_recs = all_recs[-2:]
    if new_recs:
        hdr = f"\n## 未入摘要的新增记录（显示最近 {min(len(new_recs), 3)}/{len(new_recs)} 条）" if current else f"\n## 最近推进记录（显示最近 {len(new_recs)}/{total_rec_cnt} 条）"
        lines.append(hdr)
        for r in new_recs[-3:]:
            rid = r.get('record_id') or r.get('id') or '-'
            rk = r.get('kind') or 'note'
            lines.append(f"- {rid} [{rk}] · {r['agent_id']} · {r['created_at']}\n  " + _clip_md(r['body_md'], 220).replace('\n', '\n  '))
    hint = f"\n> 精简视图（历史记录共 {total_rec_cnt} 条；查看全文执行 `{command} show {value['id']} --full` 或 `{command} log {value['id']}`）"
    rendered = '\n'.join(lines) + hint
    if len(rendered.encode('utf-8')) > 3950:
        budget = 3950 - len(hint.encode('utf-8')) - 80
        trimmed = '\n'.join(lines).encode('utf-8')[:budget].decode('utf-8', errors='ignore').rstrip()
        rendered = trimmed + '\n…' + hint
    sh = value.get('stage_harness')
    if isinstance(sh, dict) and sh.get('combined_md'):
        rendered += (
            f"\n\n---\n## 已切入阶段 Harness（`{sh['slug']}` · `@{sh.get('owner')}` · `{sh.get('source_path')}`）\n"
            f"{sh['combined_md']}"
        )
    return rendered


def _format_tokens_short(tokens):
    if tokens is None:
        return ''
    n = int(tokens)
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}M"
    if n >= 1_000:
        return f"{n / 1_000:.0f}k"
    return str(n)


def format_card_line(it, *, extra_badges, over_budget):
    metric = (it.get('impact_metric') or '').strip()
    pl = it.get('priority_label') or it.get('priority')
    prio = f"[{pl} · {metric}]" if (pl == '高' and metric) else (f"[{metric}]" if metric else (f"[{pl}]" if pl == '高' else ''))
    state = it.get('column_label') or it.get('column')
    if it.get('column') == 'doing' and it.get('stage_label'):
        state = f"{state}:{it['stage_label']}"
    elif it.get('outcome_label'):
        state = f"{state}:{it['outcome_label']}"
    extras = []
    sb = it.get('stage_budget') if isinstance(it.get('stage_budget'), dict) else {}
    if it.get('column') == 'doing' and sb.get('budget_turns'):
        tok_s = f"/{_format_tokens_short(sb['current_tokens'])}tok" if sb.get('current_tokens') is not None else ''
        if sb.get('exceeded'):
            extras.append(f"超支熔断:{sb.get('current_turns', 0)}/{sb['budget_turns']}轮{tok_s}{over_budget}")
        elif int(sb.get('current_turns') or 0) > 0 or int(sb.get('total_turns') or 0) > 0:
            extras.append(f"轮次={sb.get('current_turns', 0)}/{sb['budget_turns']}轮{tok_s}(总{sb.get('total_turns', 0)}轮)")
    elif int(sb.get('total_turns') or 0) > 0:
        extras.append(f"总轮次={sb['total_turns']}轮")
    if it.get('link_warnings'):
        extras.append('状态冲突:' + ';'.join(w.get('message', '') for w in it['link_warnings']))
    if it.get('parent_id'):
        extras.append(f"↳{it['parent_id']}")
    extras.extend(extra_badges(it))
    if it.get('active_agents'):
        extras.append(f"独占:{it['active_agents'][0].get('agent_id')}({it['active_agents'][0].get('role') or 'author'})")
        bees = ','.join(
            f"{a.get('display_name') or a.get('agent_id')}" + (f"({a['focus']})" if a.get('focus') else '')
            for a in it['active_agents']
        )
        extras.append(f"跟进={bees}")
    if it.get('transition_reason') and it.get('column') != 'done':
        extras.append(f"状态={it['transition_reason']}")
    if it.get('cr_locked'):
        lr = f"({it['cr_lock_reason']})" if it.get('cr_lock_reason') else ''
        extras.append(f"🔒CR已锁定{lr}")
    if it.get('is_blocked'):
        b_ids = ','.join(b.get('id', '') for b in (it.get('blocked_by') or []))
        extras.append(f"BLOCKED({b_ids})")
    head = f"{it.get('id')} {prio} {state}".replace('  ', ' ').strip()
    tail = (' · ' + ' · '.join(extras)) if extras else ''
    return f"{head} · {it.get('title')}{tail}"


def format_ready(value, format_item, repair_reason):
    repair = value.get('repair_review') or []
    items = value.get('items') or []
    if not repair and not items:
        return '暂无匹配条目'
    lines = []
    if repair:
        lines.append('## 最高优先：带阻塞项的待评审卡（优先修复）')
        for it in repair:
            rsn = repair_reason(it)
            lines.append(f"[优先修] {format_item(it)} — {rsn}")
        if items:
            lines.append('\n## 可推进 Backlog')
    for it in items:
        lines.append(format_item(it))
    return '\n'.join(lines)


def format_guides(value, *, banner, title, profile_path, index_hint):
    guides = value.get('guides') or []
    owner = value.get('owner') or 'default'
    prof = value.get('profile') or {}
    if not guides:
        return f'{banner}\n\n暂无指南' if banner else '暂无指南'
    if value.get('_cli_index_only') and len(guides) > 1:
        pdir = prof.get('profile_dir') or profile_path(owner)
        lines = [f'# {title}（身份 `@{owner}` · Git 目录 `{pdir}`）']
        for g in guides:
            ov_s = f" [含临时更新 rev {g['rev_no']}]" if g.get('has_overlay') else ''
            alias_s = f" (别名: {','.join(g['aliases'])})" if g.get('aliases') else ''
            lines.append(f"- `{g['slug']}`{alias_s} [stage={g['stage']}] **{g['title']}**{ov_s}：{g.get('summary') or ''}")
        lines.append(index_hint)
        rendered = '\n'.join(lines)
        return f'{banner}\n\n{rendered}' if banner else rendered
    if len(guides) == 1:
        g = guides[0]
        src_s = f" · `{g['source_path']}`" if g.get('source_path') else ''
        body_out = g.get('combined_md') or g.get('body_md') or ''
        rendered = f"# {g['title']} ({g['slug']} · @{g.get('owner') or owner} · rev {g['rev_no']}{src_s})\n> {g.get('summary') or ''}\n\n{body_out}"
        return f'{banner}\n\n{rendered}' if banner else rendered
    out = []
    for g in guides:
        body_out = g.get('combined_md') or g.get('body_md') or ''
        out.append(f"# {g['title']} (`{g['slug']}` · stage={g['stage']} · @{g.get('owner') or owner} · rev {g['rev_no']})\n{body_out}")
    rendered = '\n\n---\n\n'.join(out)
    return f'{banner}\n\n{rendered}' if banner else rendered
