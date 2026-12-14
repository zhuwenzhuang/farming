import { agentModelShort, providerLabel, providerIconSvg } from './agent-bee.mjs';
import { fmtShortTime } from './card-bees.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function firstLinePreview(text, maxLen = 96) {
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/^[#>*\-\s`]+/, '').trim();
    if (line) return line.length <= maxLen ? line : `${line.slice(0, maxLen - 1)}…`;
  }
  return '';
}

export function buildClientTimeline(it, recordLabels = {}) {
  if (Array.isArray(it.timeline) && !it._recordsAppended) return it.timeline;
  let throughNum = 0;
  if (it.current_summary?.through_id) {
    throughNum = Number(it.current_summary.through_id) || 0;
  } else if (it.current_summary?.through) {
    const m = String(it.current_summary.through).match(/^record-(\d+)$/);
    if (m) throughNum = Number(m[1]);
  }
  const entries = [];
  for (const r of (it.records || [])) {
    const rk = String(r.kind || 'note').toLowerCase();
    const recId = String(r.record_id || r.id || '');
    const idNum = Number(r.id_num) || (recId.startsWith('record-') ? Number(recId.slice(7)) || 0 : 0);
    const aname = String(r.display_name || r.agent_name || '').trim();
    const aid = String(r.agent_id || '').trim();
    const author = (aname && aid && aname !== aid) ? `${aname} (${aid})` : (aname || aid || 'agent');
    const body = String(r.body_md || '');
    entries.push({
      uid: recId || `record-${idNum}`,
      source: 'record',
      category: rk === 'review' ? 'review' : 'record',
      kind: rk,
      kind_label: recordLabels[rk] || '推进记录',
      author,
      agent_id: aid || null,
      references: r.references || [],
      title: firstLinePreview(body),
      body_md: body,
      is_unsummarized: Boolean(idNum && idNum > throughNum),
      created_at: String(r.created_at || ''),
      _ord: idNum,
    });
  }
  for (const c of (it.comments || [])) {
    const ck = String(c.kind || 'comment').toLowerCase();
    if (ck === 'human_constraint' && !c.resolved) continue;
    const body = String(c.body_md || '');
    entries.push({
      uid: `comment-${c.id}`,
      source: 'comment',
      category: ck === 'human_constraint' ? 'record' : 'review',
      kind: ck === 'human_constraint' ? 'constraint' : (ck === 'review_feedback' ? 'review' : 'comment'),
      kind_label: ck === 'human_constraint' ? '已处理约束' : (ck === 'review_feedback' ? '评审反馈' : '讨论评论'),
      author: String(c.author || 'user'),
      agent_id: null,
      references: [],
      title: firstLinePreview(body),
      body_md: body,
      is_unsummarized: false,
      created_at: String(c.created_at || ''),
      _ord: Number(c.id) || 0,
    });
  }
  for (const s of (it.summaries || []).slice(1)) {
    const body = String(s.body_md || '');
    entries.push({
      uid: `summary-v${s.version}`,
      source: 'summary',
      category: 'system',
      kind: 'summary',
      kind_label: `历史说明 v${s.version}`,
      author: String(s.agent_id || 'system'),
      agent_id: s.agent_id || null,
      references: s.through ? [s.through] : [],
      title: firstLinePreview(body),
      body_md: body,
      is_unsummarized: false,
      created_at: String(s.created_at || ''),
      _ord: Number(s.version) || 0,
    });
  }
  for (const ev of (it.events || [])) {
    const sum = String(ev.summary || '');
    entries.push({
      uid: `event-${ev.id}`,
      source: 'event',
      category: 'system',
      kind: String(ev.event_type || 'updated'),
      kind_label: '系统变更',
      author: String(ev.actor || 'system'),
      agent_id: null,
      references: [],
      title: sum,
      body_md: sum,
      is_unsummarized: false,
      created_at: String(ev.created_at || ''),
      _ord: Number(ev.id) || 0,
    });
  }
  entries.sort((a, b) => {
    if (a.created_at !== b.created_at) return b.created_at.localeCompare(a.created_at);
    return (b._ord || 0) - (a._ord || 0);
  });
  return entries;
}

export function timelineParts(e, { expandedIds, recordStyles = {}, formatModel = agentModelShort, zh = true, agentLinks = true }) {
  if (e.source === 'event') return { meta: `<span><strong>${esc(e.author)}</strong> · ${esc(e.body_md)}</span>
      <span style="white-space:nowrap;color:var(--kb-text-muted)">${esc(fmtShortTime(e.created_at))}</span>`, system: true };
  const rawBody = String(e.body_md || '').trim();
  const lineCount = rawBody ? rawBody.split('\n').length : 0;
  const isLong = rawBody.length > 280 || lineCount > 6;
  const expanded = !isLong || expandedIds.has(e.uid);
  let kindCls = 'kb-prio-medium';
  if (e.kind === 'evidence') kindCls = 'kb-link-ok';
  else if (e.kind === 'review') kindCls = 'kb-link-open';
  else if (Object.hasOwn(recordStyles, e.kind)) kindCls = esc(recordStyles[e.kind]);
  else if (e.kind === 'correction' || e.kind === 'constraint') kindCls = 'kb-constraint-pill';

  let verdictBadge = '';
  if (e.category === 'review') {
    if (/^(\*\*PASS|PASS\b)/i.test(rawBody)) verdictBadge = `<span class="kb-badge kb-out-resolved">${zh ? '复审通过' : 'Approved'}</span>`;
    else if (/^(\*\*REJECT|REJECT\b)/i.test(rawBody)) verdictBadge = `<span class="kb-badge kb-link-err">${zh ? '待修改' : 'Changes requested'}</span>`;
  }

  const tlProvIcon = e.provider ? `<span class="kb-inline-provider-icon" title="${esc(providerLabel(e.provider))}">${providerIconSvg(e.provider, 12)}</span>` : '';
  const tlMdl = formatModel(e);
  const tlMdlHtml = tlMdl ? `<span class="kb-bee-model">${esc(tlMdl)}</span>` : '';
  const authorHtml = agentLinks && e.agent_id
    ? `<button type="button" class="kb-agent-link" data-agent-id="${esc(e.agent_id)}" style="display:inline-flex;align-items:center;gap:4px">${tlProvIcon}<strong>${esc(e.author)}</strong>${tlMdlHtml}</button>`
    : `<strong>${esc(e.author)}</strong>`;
  const uidTag = e.source === 'record' ? `<span class="kb-mono" style="color:var(--kb-text-muted)">${esc(e.uid)}</span>` : '';
  const unsummarizedTag = e.is_unsummarized ? `<span class="kb-badge kb-stalled-pill" title="${zh ? '该记录尚未合并进上方当前说明' : 'Not yet merged into the summary above'}">${zh ? '最新' : 'New'}</span>` : '';
  const refsHtml = (e.references && e.references.length)
    ? `<span style="color:var(--kb-text-muted)">${zh ? '引用' : 'Refs'} ${e.references.map(esc).join(zh ? '、' : ', ')}</span>`
    : '';

  return { meta: `<div class="kb-comment-meta">
      <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="kb-badge ${kindCls}">${esc(e.kind_label || (zh ? '记录' : 'Record'))}</span>
        ${verdictBadge}${unsummarizedTag}
        ${authorHtml}
        ${uidTag}
        ${refsHtml}
      </span>
      <span style="white-space:nowrap">${esc(fmtShortTime(e.created_at))}</span>
    </div>`, rawBody, expanded, toggle: isLong ? `<button type="button" class="kb-tl-expand" data-toggle-tl="${esc(e.uid)}">${expanded ? (zh ? '收起' : 'Collapse') : (zh ? `展开全文 (${lineCount} 行)` : `Expand (${lineCount} lines)`)}</button>` : '' };
}

export function filterTimeline(timeline, filter) {
  const counts = { core: 0, record: 0, review: 0, system: 0 };
  const visible = [];
  for (const event of timeline) {
    const category = event.category || 'record';
    if (category !== 'system') counts.core++;
    if (category === 'record' || category === 'review' || category === 'system') counts[category]++;
    if (filter === 'core' ? category !== 'system' : filter === category) visible.push(event);
  }
  return { counts, visible };
}

export function renderActivityTabs(counts, selected, zh) {
  const labels = zh ? ['记录与评审', '推进与证据', '评审意见', '系统变更'] : ['Records and reviews', 'Progress and evidence', 'Reviews', 'System changes'];
  const buttons = ['core', 'record', 'review', 'system'].map((key, i) =>
    key === 'system' && !counts.system ? '' : `<button type="button" role="tab" aria-selected="${selected === key}" class="kb-tl-tab ${selected === key ? 'active' : ''}" data-tl-filter="${key}">${labels[i]} (${Number(counts[key])})</button>`
  );
  return `<div class="kb-tl-tabs" role="tablist" aria-label="${zh ? '活动类型过滤' : 'Filter activity'}">${buttons.join('')}</div>`;
}
