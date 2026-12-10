import { agentDisplayName, agentModelShort, providerLabel, beeBadgeAvatar, beeStatusBadge } from './agent-bee.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function renderBeeRoleBadge(role, zh = true) {
  if (role === 'reviewer') return `<span class="kb-bee-role-rev">${zh ? '评审' : 'Reviewer'}</span>`;
  if (role === 'refine') return `<span class="kb-bee-role-refine">${zh ? '重构' : 'Refine'}</span>`;
  return '';
}

export function fmtShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function cleanBeeFocusForCard(rawFocus, bee, itemId = '') {
  let s = String(rawFocus || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // Strip leading ASCII worktree/branch slug tag
  const slugMatch = s.match(/^\[([a-zA-Z0-9_./:-]{4,})\]\s+(.+)$/);
  if (slugMatch) {
    s = slugMatch[2].trim();
  }

  // Strip leading bracketed self-echo matching bee display_name
  const disp = String(bee?.display_name || '').trim();
  if (disp && s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    const parts = disp.split(/\s+/).filter(Boolean);
    const aliases = [disp];
    if (parts.length >= 2) aliases.push(parts.slice(1).join(' '));
    for (const al of aliases) {
      if (al.length >= 3 && inner.toLowerCase().startsWith(al.toLowerCase())) {
        const rest = inner.slice(al.length).replace(/^[\s:：·\-—]+/, '').trim();
        if (rest) {
          s = rest;
          break;
        }
      }
    }
  }

  // Strip leading `<Agent>(<Model>) ` self-intro when it echoes bee name or provider
  const introMatch = s.match(/^@?([\w\u4e00-\u9fff#.-]{2,24})\s*[（(]([a-zA-Z0-9._\-\s/]{2,24})[)）]\s*[:：\-]?\s*(.+)$/);
  if (introMatch) {
    const who = introMatch[1].toLowerCase();
    const hay = `${disp} ${bee?.provider || ''} ${providerLabel(bee?.provider || '')}`.toLowerCase();
    if (hay.includes(who)) {
      s = introMatch[3].trim();
    }
  }

  // Strip leading card ID echo
  const cid = String(itemId || '').trim();
  if (cid && s.toUpperCase().startsWith(cid.toUpperCase())) {
    const after = s.slice(cid.length);
    const sepMatch = after.match(/^[\s:：·\-/]+(.{4,})$/);
    if (sepMatch) s = sepMatch[1].trim();
  }

  return s;
}


function resourcePills(resources, zh) {
  return (resources || []).slice(0, 2).map(resource => {
    const label = resource.label || resource.resource_id;
    return `<span class="kb-bee-res-pill" title="${esc(resource.purpose || label)}">${zh ? '占用' : 'Using'} ${esc(label)}</span>`;
  }).join('');
}

export function renderCardBees(activeAgents, { id, zh = true, agentLinks = false, cleanFocus = cleanBeeFocusForCard, renderResources = resources => resourcePills(resources, zh), formatName = agentDisplayName, formatModel = agentModelShort }) {
  const shownBees = activeAgents.slice(0, 2);
  const extraBeeCount = Math.max(0, activeAgents.length - shownBees.length);
  return shownBees.length
    ? `<div class="kb-bee-list">${shownBees.map(a => {
        const nm = formatName(a);
        const mdlRaw = formatModel(a);
        const mdl = (mdlRaw && mdlRaw.toLowerCase() !== nm.toLowerCase()) ? mdlRaw : '';
        const roleTag = renderBeeRoleBadge(a.role, zh);
        const hasRes = Array.isArray(a.resources) && a.resources.length > 0;
        const resTags = renderResources(a.resources);
        const md = a.mode === 'resting' ? 'resting' : 'working';
        const rawFoc = String(a.focus || '').trim();
        const cleanFoc = cleanFocus(rawFoc, a, id);
        const displayFoc = cleanFoc || (hasRes ? '' : (md === 'resting' ? (zh ? '等待下一步结果' : 'Waiting for the next result') : (zh ? '正在推进当前条目' : 'Working on this item')));
        const stateStr = md === 'resting' ? (zh ? '休息中' : 'Resting') : (zh ? '工作中' : 'Working');
        const roleTip = a.role === 'reviewer' ? (zh ? ' · 独立评审' : ' · Independent review') : (a.role === 'refine' ? (zh ? ' · 重构证明' : ' · Refine') : '');
        const tip = [
          `${providerLabel(a.provider)}${mdlRaw ? ' · ' + mdlRaw : ''}${roleTip}`,
          `${a.agent_id}${a.display_name ? ' (' + a.display_name + ')' : ''}`,
          stateStr,
          rawFoc,
          a.worktree ? `worktree: ${a.worktree}` : '',
          a.updated_at ? `${zh ? '心跳' : 'Heartbeat'} ${fmtShortTime(a.updated_at)}` : '',
        ].filter(Boolean).join(' · ');
        return `<div class="kb-bee-chip is-${md}${agentLinks ? ' is-linked' : ''}"${agentLinks ? ` data-agent-id="${esc(a.agent_id)}"` : ''} title="${esc(tip)}">
          ${beeBadgeAvatar(a.bee_color, md, a.provider)}
          <div class="kb-bee-body">
            <div class="kb-bee-head">
              <span class="kb-bee-title-group">
                ${agentLinks ? `<button type="button" class="kb-agent-link kb-bee-name" data-agent-id="${esc(a.agent_id)}">@${esc(nm)}</button>` : `<span class="kb-bee-name">@${esc(nm)}</span>`}
                ${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}
                ${roleTag}
              </span>
              ${beeStatusBadge(md, zh)}
            </div>
            ${displayFoc ? `<div class="kb-bee-subrow${cleanFoc ? '' : ' is-default-focus'}"><span class="kb-bee-focus">${esc(displayFoc)}</span></div>` : ''}
            ${resTags ? `<div class="kb-bee-res-row">${resTags}</div>` : ''}
          </div>
        </div>`;
      }).join('')}${extraBeeCount ? `<div class="kb-bee-more">+${extraBeeCount} ${zh ? '名 Agent 同时跟进' : 'more agents'}</div>` : ''}</div>`
    : '';
}
