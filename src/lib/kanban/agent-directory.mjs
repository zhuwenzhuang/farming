import { cardQuery } from './board-card.mjs';
import { fmtShortTime, renderBeeRoleBadge } from './card-bees.mjs';
import { agentModelShort, providerLabel, beeBadgeAvatar, beeStatusBadge, shortWorktree } from './agent-bee.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function issueLink(id, active = false) {
  return `<a class="kb-agent-issue-pill${active ? ' is-active' : ''}" href="${esc(cardQuery(id))}" data-open-item="${esc(id)}" title="${esc(id)}">${esc(id)}</a>`;
}

function renderRowIssuesAndFocus(v, zh) {
  const activeIssues = Array.isArray(v.active_issues) ? v.active_issues : [];
  const activeSet = new Set(activeIssues.map(x => x.issue_id).filter(Boolean));
  const historicalIds = (Array.isArray(v.issue_ids) ? v.issue_ids : []).filter(id => id && !activeSet.has(id));
  const pills = [];
  for (const act of activeIssues) {
    if (act?.issue_id) pills.push(issueLink(act.issue_id, true));
  }
  const maxHist = activeIssues.length ? 2 : 4;
  for (const id of historicalIds.slice(0, maxHist)) {
    pills.push(issueLink(id, false));
  }
  const extraCount = historicalIds.length - maxHist;
  if (extraCount > 0) {
    pills.push(`<span class="kb-agent-issue-more">+${extraCount}</span>`);
  }
  const focusText = v.alive && v.focus ? String(v.focus).trim() : '';
  if (!pills.length && !focusText) return '';
  return `<div class="kb-agent-row-work">
    ${pills.length ? `<div class="kb-agent-issue-list">${pills.join('')}</div>` : ''}
    ${focusText ? `<div class="kb-agent-row-focus" title="${esc(focusText)}">${esc(focusText)}</div>` : ''}
  </div>`;
}

function renderAgentRow(v, { zh, formatModel, renderBeeResourceBadges }) {
  const mdl = formatModel(v);
  const effRole = v.alive !== false ? (v.role || (v.active_issues || [])[0]?.role || 'author') : 'author';
  const roleTag = v.alive || effRole !== 'author' ? renderBeeRoleBadge(effRole, zh) : '';
  const resTags = renderBeeResourceBadges(v.active_resources, { useButton: true });
  const hasDisplayName = Boolean(v.display_name && v.display_name !== v.agent_id);
  const primaryTitle = hasDisplayName ? v.display_name : v.agent_id;
  const timeIso = v.last_activity_at || (v.active_issues || [])[0]?.updated_at || v.last_contribution_at || v.created_at;
  const timeText = fmtShortTime(timeIso);
  const workHtml = renderRowIssuesAndFocus(v, zh);
  const wtShort = v.worktree ? shortWorktree(v.worktree) : '';
  const metaParts = [
    `<span>${esc(providerLabel(v.provider))}</span>`,
    `<span>${Number(v.record_count) || 0}${zh ? ' 条记录' : ' records'}</span>`,
    wtShort ? `<span class="kb-agent-row-wt" title="${esc(v.worktree)}">${esc(wtShort)}</span>` : '',
  ].filter(Boolean);

  return `<div class="kb-agent-row${v.alive ? ' is-online' : ''}" role="button" tabindex="0" data-agent-id="${esc(v.agent_id)}">
    <div class="kb-agent-row-avatar">${beeBadgeAvatar(v.bee_color, v.mode === 'working' ? 'working' : 'resting', v.provider)}</div>
    <div class="kb-agent-row-main">
      <div class="kb-agent-row-top">
        <div class="kb-agent-row-ident">
          <strong class="kb-agent-row-name">${esc(primaryTitle)}</strong>
          ${hasDisplayName ? `<span class="kb-agent-row-id">${esc(v.agent_id)}</span>` : ''}
          ${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}
          ${roleTag}
          ${resTags}
        </div>
        <div class="kb-agent-row-state">
          ${v.alive ? beeStatusBadge(v.mode === 'resting' ? 'resting' : 'working', zh) : `<span class="kb-badge kb-prio-low">${zh ? '历史' : 'History'}</span>`}
          ${timeText ? `<span class="kb-agent-row-time">${esc(timeText)}</span>` : ''}
        </div>
      </div>
      ${workHtml}
      <div class="kb-agent-row-meta">${metaParts.join('<span class="kb-agent-meta-sep">·</span>')}</div>
    </div>
  </div>`;
}

// A profile opened from a card is scoped to that card only when the Agent has actually worked on it.
export function agentRecordView(agent, context = '', scope = null) {
  const records = Array.isArray(agent?.records) ? agent.records : [];
  const involved = Boolean(context) && (
    (agent?.active_issues || []).some(x => x.issue_id === context)
    || (agent?.issue_ids || []).includes(context)
    || records.some(r => (r.item_id || r.issue_id) === context));
  const ctx = involved ? context : '';
  const itemRecords = ctx ? records.filter(r => (r.item_id || r.issue_id) === ctx) : [];
  const effScope = ctx && (scope === 'item' || (scope !== 'all' && itemRecords.length)) ? 'item' : 'all';
  return { context: ctx, scope: effScope, records: effScope === 'item' ? itemRecords : records, itemCount: itemRecords.length, allCount: records.length };
}

function renderContextActivity(act, ctx, a, zh) {
  if (!act) {
    const last = fmtShortTime(a.last_contribution_at || a.last_activity_at);
    return `<div class="kb-agent-context is-idle">
      <div class="kb-agent-context-head">${issueLink(ctx)}<span>${zh ? '当前未在此卡上跟进' : 'Not currently working on this card'}</span>${last ? `<span class="kb-agent-row-time">${zh ? '最近活跃' : 'Last active'} ${esc(last)}</span>` : ''}</div>
    </div>`;
  }
  const mode = act.mode === 'resting' ? 'resting' : 'working';
  return `<div class="kb-agent-context">
    <div class="kb-agent-context-head">${issueLink(ctx, true)}${renderBeeRoleBadge(act.role || 'author', zh)}${beeStatusBadge(mode, zh)}${act.updated_at ? `<span class="kb-agent-row-time">${zh ? '心跳' : 'Heartbeat'} ${esc(fmtShortTime(act.updated_at))}</span>` : ''}</div>
    ${act.focus ? `<div class="kb-agent-context-focus">${esc(act.focus)}</div>` : ''}
  </div>`;
}

export function directoryContents({
  agents,
  selected: a,
  next,
  counts = null,
  filter = 'all',
  query = '',
  loading = false,
  zh = true,
  formatModel = agentModelShort,
  renderBeeResourceBadges = () => '',
  context = '',
  recordScope = null,
}) {
  if (a) {
    const mdl = formatModel(a);
    const effRole = a.alive !== false ? (a.role || (a.active_issues || [])[0]?.role || 'author') : 'author';
    const roleTag = a.alive || effRole !== 'author' ? renderBeeRoleBadge(effRole, zh) : '';
    const resTags = renderBeeResourceBadges(a.active_resources, { useButton: true });
    const hasDisplayName = Boolean(a.display_name && a.display_name !== a.agent_id);
    const activeIssues = Array.isArray(a.active_issues) ? a.active_issues : [];
    const activeIds = new Set(activeIssues.map(x => x.issue_id).filter(Boolean));
    const allIssueIds = Array.from(new Set([...activeIds, ...(Array.isArray(a.issue_ids) ? a.issue_ids : [])].filter(Boolean)));
    const recCount = Number(a.record_count) || 0;
    const shownRecs = Array.isArray(a.records) ? a.records.length : 0;
    const lastTime = fmtShortTime(a.last_activity_at || a.last_contribution_at || a.created_at) || '—';
    const view = agentRecordView(a, context, recordScope);
    const ctx = view.context;
    const ctxAct = ctx ? activeIssues.find(x => x.issue_id === ctx) : null;
    const otherIssues = ctx ? activeIssues.filter(x => x.issue_id !== ctx) : activeIssues;
    const showFocus = a.alive && a.focus && !(ctxAct && ctxAct.focus === a.focus);
    const scopeTab = (key, label, count) => `<button type="button" role="tab" aria-selected="${view.scope === key}" class="kb-agent-tab${view.scope === key ? ' is-active' : ''}" data-agent-record-scope="${key}">${label} <span class="kb-agent-tab-count">${count}</span></button>`;
    const recordsHead = ctx
      ? `<div class="kb-agent-section-head"><span>${zh ? '最近贡献' : 'Recent records'}</span><div class="kb-agent-tabs" role="tablist" aria-label="${zh ? '贡献范围' : 'Record scope'}">${scopeTab('item', zh ? '本卡' : 'This card', view.itemCount)}${scopeTab('all', zh ? '全部' : 'All', view.allCount)}</div></div>${view.records.length ? '' : `<div class="kb-agent-empty-inline">${view.scope === 'item' ? (zh ? '本卡暂无贡献记录' : 'No records on this card yet') : (zh ? '暂无贡献记录' : 'No contribution records yet')}</div>`}`
      : shownRecs > 0 ? `<div class="kb-agent-section-head"><span>${zh ? '最近贡献' : 'Recent records'}</span><span class="kb-agent-section-count">${shownRecs}${recCount > shownRecs ? ` / ${recCount}` : ''}${zh ? ' 条' : ''}</span></div>` : `<div class="kb-agent-empty-inline">${zh ? '暂无贡献记录' : 'No contribution records yet'}</div>`;

    const heading = `<div class="kb-agent-head-main">
      <button type="button" class="kb-btn sm ghost" data-back-agents>${zh ? '← 返回列表' : '← Back'}</button>
      <h2>${esc(hasDisplayName ? a.display_name : a.agent_id)}</h2>
      ${hasDisplayName ? `<span class="kb-agent-row-id">${esc(a.agent_id)}</span>` : ''}
    </div>
    <div class="kb-agent-head-actions">
      <button type="button" class="kb-btn sm" data-close-agents>${zh ? '关闭' : 'Close'}</button>
    </div>`;

    const body = `<div class="kb-agent-profile">
      <div class="kb-agent-profile-top">
        ${beeBadgeAvatar(a.bee_color, a.mode === 'working' ? 'working' : 'resting', a.provider)}
        <div class="kb-agent-profile-info">
          <div class="kb-agent-row-ident">
            <strong>${esc(a.display_name || a.agent_id)}</strong>
            ${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}
            ${roleTag}
            ${resTags}
            ${a.alive ? beeStatusBadge(a.mode === 'resting' ? 'resting' : 'working', zh) : `<span class="kb-badge kb-prio-low">${zh ? '历史推进' : 'Previously active'}</span>`}
          </div>
          <div class="kb-agent-profile-sub">
            ${esc(providerLabel(a.provider))}${a.model ? ` (${esc(a.model)})` : ''}${a.owner ? ` · ${esc(a.owner)}` : ''} · ${zh ? '最近活跃' : 'Last active'} ${esc(lastTime)} · ${recCount}${zh ? ' 条记录' : ' records'}
          </div>
        </div>
      </div>
      ${ctx ? renderContextActivity(ctxAct, ctx, a, zh) : ''}
      ${showFocus ? `<div class="kb-agent-focus-box"><strong>${zh ? '当前焦点' : 'Current focus'}</strong><span>${esc(a.focus)}</span></div>` : ''}
      ${(a.provider_session_id || a.worktree) ? `<div class="kb-coord-row">
        ${a.provider_session_id ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.provider_session_id)}" title="${zh ? '点击复制原生 session_id' : 'Copy session ID'}">session_id: ${esc(a.provider_session_id)}</button>` : ''}
        ${a.worktree ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.worktree)}" title="${zh ? '点击复制 worktree 路径' : 'Copy worktree path'}">worktree: ${esc(a.worktree)}</button>` : ''}
      </div>` : ''}
      ${otherIssues.length ? `<div class="kb-agent-profile-section">
        <div class="kb-agent-profile-label">${ctx ? (zh ? '同时跟进' : 'Also working on') : (zh ? '正在跟进' : 'Active issues')}</div>
        <div class="kb-agent-active-issues">${otherIssues.map(act => `<div class="kb-agent-active-issue-item">
          ${issueLink(act.issue_id, true)}
          ${renderBeeRoleBadge(act.role || 'author', zh)}
          ${act.focus ? `<span class="kb-agent-active-issue-focus">${esc(act.focus)}</span>` : ''}
          ${act.updated_at ? `<span class="kb-agent-row-time">${esc(fmtShortTime(act.updated_at))}</span>` : ''}
        </div>`).join('')}</div>
      </div>` : ''}
      ${allIssueIds.length ? `<div class="kb-agent-profile-section">
        <div class="kb-agent-profile-label">${zh ? `参与条目 (${allIssueIds.length})` : `Issues (${allIssueIds.length})`}</div>
        <div class="kb-agent-issue-list">${allIssueIds.map(id => issueLink(id, activeIds.has(id))).join('')}</div>
      </div>` : ''}
    </div>
    ${recordsHead}`;

    return { heading, toolbar: '', body };
  }

  const list = Array.isArray(agents) ? agents : [];
  const onlineInList = list.filter(v => v.alive);
  const historyInList = list.filter(v => !v.alive);
  const effFilter = filter === 'online' ? 'online' : 'all';
  const onlineCount = counts ? Number(counts.online || 0) : onlineInList.length;
  const totalCount = counts ? Number(counts.total || 0) : list.length;
  const matchedCount = counts ? Number(counts.matched ?? list.length) : list.length;
  const trimmedQ = String(query || '').trim();

  const heading = `<div class="kb-agent-head-main">
    <h2>Agents</h2>
    <span class="kb-agent-head-stat">${zh ? `在线 <strong>${onlineCount}</strong> · 共 ${totalCount}` : `<strong>${onlineCount}</strong> online · ${totalCount} total`}</span>
  </div>
  <div class="kb-agent-head-actions">
    <button type="button" class="kb-btn sm ghost" data-refresh-agents ${loading ? 'disabled' : ''}>${zh ? '刷新' : 'Refresh'}</button>
    <button type="button" class="kb-btn sm" data-close-agents>${zh ? '关闭' : 'Close'}</button>
  </div>`;

  const toolbar = `<div class="kb-agent-toolbar">
    <div class="kb-agent-tabs" role="tablist" aria-label="${zh ? 'Agent 状态筛选' : 'Agent status filter'}">
      <button type="button" role="tab" aria-selected="${effFilter === 'online' ? 'true' : 'false'}" class="kb-agent-tab${effFilter === 'online' ? ' is-active' : ''}" data-agents-filter="online">${zh ? '在线' : 'Online'} <span class="kb-agent-tab-count">${onlineCount}</span></button>
      <button type="button" role="tab" aria-selected="${effFilter === 'all' ? 'true' : 'false'}" class="kb-agent-tab${effFilter === 'all' ? ' is-active' : ''}" data-agents-filter="all">${zh ? '全部' : 'All'} <span class="kb-agent-tab-count">${totalCount}</span></button>
    </div>
    <div class="kb-agent-search-wrap">
      <input type="search" class="kb-input kb-agent-search-input" data-agents-search value="${esc(query || '')}" placeholder="${zh ? '搜索 Agent、名称、模型、条目 ID 或 worktree…' : 'Search agent, name, model, issue ID, or worktree…'}" autocomplete="off">
      ${trimmedQ ? `<button type="button" class="kb-agent-search-clear" data-clear-agents-search aria-label="${zh ? '清空搜索' : 'Clear search'}" title="${zh ? '清空搜索' : 'Clear search'}">×</button>` : ''}
    </div>
  </div>`;

  const rowOpts = { zh, formatModel, renderBeeResourceBadges };
  let body = '';
  if (loading && !list.length) {
    body = `<div class="kb-agent-empty"><p>${zh ? '正在加载 Agent…' : 'Loading agents…'}</p></div>`;
  } else if (!list.length) {
    if (trimmedQ) {
      body = `<div class="kb-agent-empty"><p>${zh ? `未找到匹配「${esc(trimmedQ)}」的 Agent` : `No agents matching "${esc(trimmedQ)}"`}</p><button type="button" class="kb-btn sm" data-clear-agents-search>${zh ? '清空搜索' : 'Clear search'}</button></div>`;
    } else if (effFilter === 'online') {
      body = `<div class="kb-agent-empty"><p>${zh ? '当前没有在线跟进的 Agent' : 'No agents are currently online'}</p>${totalCount > 0 ? `<button type="button" class="kb-btn sm" data-agents-filter="all">${zh ? `查看全部 (${totalCount})` : `View all (${totalCount})`}</button>` : ''}</div>`;
    } else {
      body = `<div class="kb-agent-empty"><p>${zh ? '暂无登记的 Agent' : 'No agents yet'}</p></div>`;
    }
  } else {
    const sections = [];
    if (effFilter === 'all' && onlineInList.length && historyInList.length) {
      sections.push(`<div class="kb-agent-section-head is-online"><span>${zh ? '当前在线' : 'Online now'}</span><span class="kb-agent-section-count">${onlineInList.length}</span></div>`);
      sections.push(`<div class="kb-agent-directory">${onlineInList.map(v => renderAgentRow(v, rowOpts)).join('')}</div>`);
      const histTotal = counts ? Math.max(historyInList.length, totalCount - onlineCount) : historyInList.length;
      sections.push(`<div class="kb-agent-section-head"><span>${zh ? '最近活跃' : 'Recently active'}</span><span class="kb-agent-section-count">${histTotal}</span></div>`);
      sections.push(`<div class="kb-agent-directory">${historyInList.map(v => renderAgentRow(v, rowOpts)).join('')}</div>`);
    } else {
      sections.push(`<div class="kb-agent-directory">${list.map(v => renderAgentRow(v, rowOpts)).join('')}</div>`);
    }
    const footer = `<div class="kb-agent-footer">
      <span class="kb-agent-footer-stat">${zh ? `已显示 ${list.length} / ${matchedCount}` : `Showing ${list.length} of ${matchedCount}`}</span>
      ${next ? `<button type="button" class="kb-btn sm" data-more-agents="${esc(next)}" ${loading ? 'disabled' : ''}>${zh ? '加载更多' : 'Load more'}</button>` : ''}
    </div>`;
    body = `<div class="kb-agent-list-wrap${loading ? ' is-loading' : ''}">${sections.join('')}${footer}</div>`;
  }

  return { heading, toolbar, body };
}

export async function copyCoordinate(button, zh = true) {
  const text = button.dataset.copyText;
  if (!text) return;
  const previous = button.getAttribute('data-copy-label') || button.textContent;
  button.setAttribute('data-copy-label', previous);
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = zh ? '已复制' : 'Copied';
  } catch {
    button.textContent = zh ? '复制失败' : 'Copy failed';
  }
  setTimeout(() => { if (button.isConnected) button.textContent = previous; }, 1100);
}
