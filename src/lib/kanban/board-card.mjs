const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// Card anchors must also work when copied or opened in a new tab. Only carry
// the board identity, never credentials or the source view's replay position.
export function cardQuery(id) {
  const params = new URLSearchParams(globalThis.location?.search);
  const identity = new URLSearchParams();
  if (params.has('board')) identity.set('board', params.get('board'));
  else if (params.has('kanbanSource')) identity.set('kanbanSource', params.get('kanbanSource'));
  identity.set('id', id);
  return '?' + identity;
}

export function renderBoardCard(it, options) {
  const zh = options.zh !== false;
  const badge = (text, cls) => `<span class="kb-badge ${cls}">${esc(text)}</span>`;
  const badges = options.badges ?? [
    (it.issue_type_name || it.issue_type) && badge(it.issue_type_name || it.issue_type, 'kb-prio-medium'),
    it.priority === 'high' && badge(zh ? '高优' : 'High', 'kb-prio-high'),
    ...(it.badges || []).map(b => badge(b.label, b.measured ? 'kb-out-resolved' : 'kb-prio-medium')),
    it.is_blocked && badge(zh ? '阻塞' : 'Blocked', 'kb-blocked'),
    it.parent_id && badge('↳ ' + it.parent_id, 'kb-subtask-pill'),
    it.link_mismatch_count && badge(zh ? '状态冲突' : 'Mismatch', 'kb-mismatch-pill'),
  ].filter(Boolean).join('');
  const ribbonHtml = options.ribbon || '';
  const cardCls = `kb-card${options.pinned ?? it.pinned ? ' is-pinned-card' : ''}${it.muted ? ' is-muted-card' : ''}${it.archived ? ' is-archived-card' : ''}`;
  const showMetric = Boolean(it.impact_metric) && !(it.column === 'done' && it.outcome && it.outcome !== 'resolved');
  const metricTip = showMetric ? options.metricTip || it.impact_metric : '';
  const trText = (it.column !== 'done' && it.transition_reason) ? String(it.transition_reason).trim() : '';
  const isRework = /^(退回|打回|回退|阻断|缺)/.test(trText);
  const rawStatusLine = it.column === 'done'
    ? String(it.close_reason || it.summary || '').trim()
    : String(trText || it.summary || '').trim();
  const showStatusLine = Boolean(rawStatusLine) && (!it.active_agents?.length || isRework) && rawStatusLine !== it.title;

  return `<a class="${cardCls}${options.effectClass || ''}${ribbonHtml ? ' has-live-toast' : ''}" href="${esc(options.path || location.pathname)}${esc(cardQuery(it.id))}" aria-label="${esc(it.id + ' · ' + it.title)}" data-open-item="${esc(it.id)}">
    <div class="kb-card-top">
      <div class="kb-card-id-row">
        <span class="kb-id" title="${esc(it.id)}">${esc(it.id)}</span>
        ${badges}
      </div>
      <div class="kb-card-top-right">${options.actions || ''}</div>
    </div>
    <div class="kb-card-title">${options.titleHtml ?? esc(it.title)}</div>
    ${showMetric ? `<div class="kb-card-metric ${it.priority === 'high' ? 'high' : ''}" title="${esc(metricTip)}">${esc(it.impact_metric)}</div>` : ''}
    ${options.rail}
    ${showStatusLine ? `<div class="kb-card-status ${isRework ? 'is-rework' : ''}" title="${esc(rawStatusLine)}">${esc(rawStatusLine)}</div>` : ''}
    ${options.bees}
    ${options.people || ''}
    ${options.resource || ''}
    ${ribbonHtml}
  </a>`;
}
