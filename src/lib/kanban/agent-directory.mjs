import { fmtShortTime, renderBeeRoleBadge } from './card-bees.mjs';
import { agentModelShort, providerLabel, beeBadgeAvatar, beeStatusBadge, shortWorktree } from './agent-bee.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function directoryContents({ agents, selected: a, next, zh = true, formatModel = agentModelShort, renderBeeResourceBadges = () => '' }) {
  const heading = `<h2>${a ? esc(a.agent_id) : 'Agents'}</h2><div style="display:flex;gap:6px">${a ? `<button class="kb-btn sm" data-open-agents>${zh ? '返回列表' : 'Back to agents'}</button>` : ''}<button class="kb-btn sm" data-close-agents>${zh ? '关闭' : 'Close'}</button></div>`;
  const body = a ? (() => {
          const mdl = formatModel(a);
          const effRole = a.alive !== false ? (a.role || (a.active_issues || [])[0]?.role || 'author') : 'author';
          const roleTag = renderBeeRoleBadge(effRole, zh);
          const resTags = renderBeeResourceBadges(a.active_resources);
          return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">${beeBadgeAvatar(a.bee_color, a.mode === 'working' ? 'working' : 'resting', a.provider)}<div><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong>${esc(a.display_name || a.agent_id)}</strong>${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}${roleTag}${resTags}${a.alive ? beeStatusBadge(a.mode === 'resting' ? 'resting' : 'working', zh) : `<span class="kb-badge kb-prio-low">${zh ? '历史推进' : 'Previously active'}</span>`}</div><div style="font-size:12.5px;color:var(--kb-text-secondary);margin-top:2px">${esc(providerLabel(a.provider))}${a.model ? ` (${esc(a.model)})` : ''}${a.owner ? ' · ' + esc(a.owner) : ''}${a.alive && a.focus ? ` · ${esc(a.focus)}` : ''}</div></div></div>
          <div class="kb-coord-row" style="margin-bottom:8px">
            ${a.provider_session_id ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.provider_session_id)}" title="${zh ? '点击复制原生 session_id' : 'Copy session ID'}">session_id: ${esc(a.provider_session_id)}</button>` : ''}
            ${a.worktree ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.worktree)}" title="${zh ? '点击复制 worktree 路径' : 'Copy worktree path'}">worktree: ${esc(a.worktree)}</button>` : ''}
          </div>
          <p style="font-size:12.5px;color:var(--kb-text-secondary)">${zh ? '最近追加：' : 'Latest contribution: '}${esc(fmtShortTime(a.last_contribution_at)) || '—'} · ${Number(a.record_count) || 0}${zh ? ' 条记录' : ' records'}</p><p>${(a.issue_ids || []).map(id => `<a class="kb-link" href="?id=${encodeURIComponent(id)}" data-open-item="${esc(id)}">${esc(id)}</a>`).join(' · ')}</p>`;
        })() :
        `<div class="kb-agent-directory">${(agents || []).map(v => {
          const mdl = formatModel(v);
          const effRole = v.alive !== false ? (v.role || (v.active_issues || [])[0]?.role || 'author') : 'author';
          const roleTag = renderBeeRoleBadge(effRole, zh);
          const resTags = renderBeeResourceBadges(v.active_resources, {useButton: true});
          return `<button class="kb-agent-row" data-agent-id="${esc(v.agent_id)}"><div style="display:flex;align-items:center;gap:10px">${beeBadgeAvatar(v.bee_color, v.mode === 'working' ? 'working' : 'resting', v.provider)}<div style="min-width:0;flex:1"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong>${esc(v.agent_id)}${v.display_name ? ' · ' + esc(v.display_name) : ''}</strong>${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}${roleTag}${resTags}${v.alive ? beeStatusBadge(v.mode === 'resting' ? 'resting' : 'working', zh) : `<span class="kb-badge kb-prio-low">${zh ? '历史推进' : 'Previously active'}</span>`}</div><div style="font-size:12px;color:var(--kb-text-secondary);margin-top:2px">${esc(providerLabel(v.provider))}${v.worktree ? ` · ${esc(shortWorktree(v.worktree))}` : ''}${v.alive && v.focus ? ' · ' + esc(v.focus) : ''}</div><div style="font-size:11.5px;color:var(--kb-text-muted);margin-top:1px">${Number(v.record_count) || 0}${zh ? ' 条记录' : ' records'} · ${zh ? '最近追加' : 'Last updated'} ${esc(fmtShortTime(v.last_contribution_at)) || '—'}</div></div></div></button>`;
        }).join('') || (zh ? '<p>暂无登记的 Agent</p>' : '<p>No agents yet</p>')}</div>${next ? `<button class="kb-btn" data-more-agents="${esc(next)}">${zh ? '更多 Agents' : 'More agents'}</button>` : ''}`;
  return { heading, body };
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
