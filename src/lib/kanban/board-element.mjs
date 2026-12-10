import { replayReturnControls, replayShortcut } from './replay-transport.mjs';
import { replayPeople, renderMilestoneRibbonHtml } from './replay-stations.mjs';
import { createBoardControls } from './board-controls.mjs';
import { agentRecordView, directoryContents, copyCoordinate } from './agent-directory.mjs';
import { buildClientTimeline, filterTimeline, renderActivityTabs, timelineParts } from './timeline.mjs';
import { fmtReplayClock, REPLAY_SPEEDS, REPLAY_TIME_MODES, REPLAY_ZOOM_MODES } from './replay-element.mjs';
import { createReplayView } from './replay-view.mjs';
import { fmtShortTime, renderCardBees, renderBeeRoleBadge, cleanBeeFocusForCard } from './card-bees.mjs';
import { agentModelShort, agentShortName, providerLabel, providerIconSvg, beeBadgeAvatar, beeStatusBadge, shortWorktree } from './agent-bee.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const REL_LABELS = {
  subtask_of: '父问题',
  discovered_from: '派生自',
  blocked_by: '阻塞依赖',
  supersedes: '替代',
  duplicates: '重复于',
  related: '相关',
};

const INCOMING_REL_LABELS = {
  subtask_of: '子优化项',
  discovered_from: '派生出',
  blocked_by: '阻塞了',
  supersedes: '被替代为',
  duplicates: '重复项',
  related: '相关',
};

const REPLAY_HOUR_OPTIONS = [[6, '6h'], [24, '24h'], [72, '3天'], [168, '7天']];

/** Browser interactions for an embedded board, using its host transport and Markdown renderer. */
export function createKanbanBoardElement({ kbApi, renderMarkdown, replayWorkflow, viewHeaders = () => undefined, formatModel = agentModelShort, resourceFacets = () => [], renderBeeResourceBadges = () => '', guide: guidePage, filters = {}, forms = {}, itemExample = 'TASK-1', formatTitle = esc, cleanFocus = cleanBeeFocusForCard, recordStyles = {}, assigneeHint = '输入负责人（留空清除）' }) {
  const Base = createBoardControls(createReplayView(kbApi, replayWorkflow), kbApi, filters, forms);
  return class KanbanBoardElement extends Base {
    replay = null;

    restoreReplayFromUrl() {
      const params = this._readUrlReplayParams();
      if (params && !this.activeItemId) {
        this._enterReplay(params);
        return true;
      }
      if (!params && this.replay?.active) {
        this._exitReplay({skipUrlSync: true});
        return true;
      }
      return false;
    }

    disconnectedCallback() {
      clearTimeout(this._replayTimer);
      clearTimeout(this._shareCopyTimer);
      clearTimeout(this._reportCopyTimer);
      this._replayTimer = null;
    }

    dismissReplayPopovers(path) {
      const rp = this.replay;
      if (!rp) return false;
      let changed = false;
      for (const [key, selector] of [['rangePopOpen', '[data-replay-range-wrap]'], ['tagPopOpen', '[data-replay-tag-wrap]']]) {
        const wrap = this.shadowRoot?.querySelector(selector);
        if (rp[key] && (!path || (wrap && !path.includes(wrap)))) {
          rp[key] = false;
          if (key === 'rangePopOpen') rp.rangeError = '';
          changed = true;
        }
      }
      return changed;
    }

    handleReplayKey(event) {
      if (!this.replay?.active) return false;
      if (event.key === 'Escape' && this.dismissReplayPopovers()) {
        this.render();
        return true;
      }
      if (this.replay.inspectItemId) return false;
      const action = replayShortcut(event, this.shadowRoot?.activeElement || document.activeElement);
      if (!action) return false;
      event.preventDefault();
      if (action === 'toggle') this._toggleReplayPlay();
      else if (action === 'flow' || action === 'detail') this._setReplayZoom(action);
      else this.stepReplay(action === 'next' ? 1 : -1);
      return true;
    }

    stepReplay(direction) {
      if (!this.replay?.data) return;
      this.replay.playing = false;
      clearTimeout(this._replayTimer);
      this._stepReplayMilestone(direction);
    }

    renderBoardContent() {
      const inspecting = this.replay?.active ? this.replay.inspectItemId : this.activeItemId;
      if (inspecting) return this.renderDetailView();
      return this.replay?.active ? this.renderReplayBoardView() : this.renderBoardView();
    }

    renderBoardCardActivity(it) {
      const activeAgents = it.active_agents || [];
      const replayHit = this.replay?.active ? this._replayHitForItem(it.id) : null;
      const liveToastEntry = this.replay?.active ? null : this._liveToasts?.get(it.id);
      const liveActive = Boolean(liveToastEntry && (liveToastEntry.expiresAt + 420) > Date.now());
      const toast = liveActive ? liveToastEntry : null;
      const hitPop = replayHit?.pop || toast?.pop || toast;
      const isResourceHit = hitPop?.tone === 'resource';

      const hasCardResourcePill = activeAgents.slice(0, 2).some(a => a.resources?.length);
      const beesHtml = renderCardBees(activeAgents, {
        id: it.id, formatName: replayWorkflow?.formatAgentName || agentShortName, formatModel, cleanFocus,
        agentLinks: !this.replay?.active,
        renderResources: resources => renderBeeResourceBadges(resources, {useButton: true, fresh: isResourceHit}),
      });

      const fallbackResPillHtml = (!hasCardResourcePill && isResourceHit && replayHit?.ev?.resource)
        ? `<div class="kb-card-res-row">${renderBeeResourceBadges([replayHit.ev.resource], {useButton: true, fresh: true})}</div>`
        : '';
      const suppressRibbon = Boolean(isResourceHit && (hasCardResourcePill || fallbackResPillHtml));
      const ribbonHtml = suppressRibbon ? '' : renderMilestoneRibbonHtml(hitPop, {
        title: replayHit?.ev?.summary || toast?.full_summary || toast?.summary || hitPop?.title,
        live: Boolean(toast), fading: Boolean(toast?.fading),
      });
      const hitCls = replayHit ? ` kb-replay-hit kb-hit-${esc(replayHit.tone || replayHit.kind)}` : '';

      const humansHtml = replayPeople(it._replayHumans, replayWorkflow?.humanAvatarHtml, fmtShortTime);

      const focusCls = (this.replay?.active && this.replay.focusedItemId === it.id) ? ' kb-replay-focus' : '';
      return { bees: beesHtml, people: humansHtml, resource: fallbackResPillHtml, ribbon: ribbonHtml, effectClass: hitCls + focusCls };
    }

    renderBoardBackControl() {
      const rp = this.replay;
      if (!rp?.active || !rp.inspectItemId) return '<button type="button" class="kb-btn" data-back-board>← 返回看板</button>';
      const clock = fmtReplayClock(new Date(rp.clockMs ?? Date.now()).toISOString());
      return replayReturnControls(rp._resumeAfterDetail).map(({action, label}, i) =>
        `<button type="button" class="kb-btn${i === 0 ? ' is-active' : ''}" data-replay-back="${action}">${esc(label)}</button>`).join('')
        + `<span class="kb-rp-pause-pill">⏸ ${rp._resumeAfterDetail ? '回放已暂停于' : '回放暂停于'} ${esc(clock)}</span>`;
    }

    renderParticipationHistory(it) {
    const histAgents = (it.historical_agents && it.historical_agents.length)
      ? it.historical_agents
      : (it.participants || []).filter(p => !(it.active_agents || []).some(x => x.agent_id === p.agent_id));

    return (histAgents.length || it.agent) ? `<div class="kb-prop-row">
                <span class="kb-prop-key">历史推进</span>
                <div class="kb-prop-val" style="font-size:12px;display:flex;flex-direction:column;gap:4px">
                  <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">${histAgents.map(a => {
                    const pIc = providerIconSvg(a.provider, 11);
                    const mdl = formatModel(a);
                    const tip = [providerLabel(a.provider), mdl, a.display_name || a.agent_id, a.worktree ? `wt: ${a.worktree}` : ''].filter(Boolean).join(' · ');
                    return `<button type="button" class="kb-agent-link" data-agent-id="${esc(a.agent_id)}" title="${esc(tip)}" style="display:inline-flex;align-items:center;gap:3px">${pIc ? `<span class="kb-inline-provider-icon">${pIc}</span>` : ''}<span>${esc(a.display_name ? `${a.agent_id}(${agentShortName(a)})` : a.agent_id)}</span>${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}</button>`;
                  }).join(' · ')}${!histAgents.length && it.agent ? esc(it.agent) : ''}</div>
                  ${(!(it.active_agents || []).length && histAgents.some(x => x.worktree || x.provider_session_id)) ? (() => {
                    const lastWithCoord = [...histAgents].reverse().find(x => x.worktree) || histAgents[histAgents.length - 1];
                    const wt = String(lastWithCoord?.worktree || '').trim();
                    const sid = String(lastWithCoord?.provider_session_id || '').trim();
                    return (wt || sid) ? `<div class="kb-coord-row">
                      ${wt ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(wt)}" title="点击复制最近跟进 worktree：${esc(wt)}">wt: ${esc(shortWorktree(wt))}</button>` : ''}
                      ${sid ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(sid)}" title="点击复制 ${esc(lastWithCoord.agent_id)} 原生 session_id：${esc(sid)}">sid(${esc(lastWithCoord.agent_id)}): ${esc(sid.slice(0, 10))}…</button>` : ''}
                    </div>` : '';
                  })() : ''}
                </div>
              </div>` : '';
    }

    renderCurrentParticipants(it) {
      const reviewing = it.column === 'review';
      return !reviewing || (it.active_agents || []).length ? `<div class="kb-prop-row">
                <span class="kb-prop-key">当前跟进</span>
                <div class="kb-prop-val" style="display:flex;flex-direction:column;gap:6px">
                  ${(it.active_agents || []).length
                    ? (it.active_agents || []).map(a => {
                        const md = a.mode === 'resting' ? 'resting' : 'working';
                        const foc = String(a.focus || '').trim();
                        const hasRes = Array.isArray(a.resources) && a.resources.length > 0;
                        const cleanFoc = cleanFocus(foc, a, it.id);
                        const displayFoc = cleanFoc || (hasRes ? '' : (md === 'resting' ? '等待下一步结果' : '正在推进当前条目'));
                        const mdl = formatModel(a);
                        const roleTag = renderBeeRoleBadge(a.role);
                        const resTags = renderBeeResourceBadges(a.resources);
                        const wt = String(a.worktree || '').trim();
                        const sid = String(a.provider_session_id || '').trim();
                        return `<div class="kb-bee-chip is-${md}" style="margin:0;flex-direction:column;align-items:stretch;gap:4px">
                          <div style="display:flex;align-items:center;gap:8px;min-width:0">
                            ${beeBadgeAvatar(a.bee_color, md, a.provider)}
                            <div class="kb-bee-body">
                              <div class="kb-bee-head">
                                <span class="kb-bee-title-group">
                                  <button type="button" class="kb-agent-link kb-bee-name" data-agent-id="${esc(a.agent_id)}">@${esc(agentShortName(a))}</button>
                                  ${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}
                                  ${roleTag}
                                </span>
                                ${beeStatusBadge(md)}
                              </div>
                              ${displayFoc ? `<div class="kb-bee-subrow" title="${esc(foc)}"><span class="kb-bee-focus">${esc(displayFoc)}</span></div>` : ''}
                              ${resTags ? `<div class="kb-bee-res-row">${resTags}</div>` : ''}
                            </div>
                          </div>
                          ${(wt || sid) ? `<div class="kb-coord-row">
                            ${wt ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(wt)}" title="点击复制完整 worktree 路径：${esc(wt)}">wt: ${esc(shortWorktree(wt))}</button>` : ''}
                            ${sid ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(sid)}" title="点击复制原生 session_id：${esc(sid)}">sid: ${esc(sid.slice(0, 10))}…</button>` : ''}
                          </div>` : ''}
                        </div>`;
                      }).join('')
                    : '<span style="color:var(--kb-text-muted);font-size:12px">无在线跟进</span>'}
                </div>
              </div>` : '';
    }

    renderCardActivity(it, writable, kinds) {
    const timeline = buildClientTimeline(it, kinds);
    const { counts, visible: visibleTimeline } = filterTimeline(timeline, this.timelineFilter);
    const sysCount = counts.system;

      return `<section aria-label="活动与记录">
            <div class="kb-tl-head">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <span class="kb-section-title">活动与记录</span>
                ${renderActivityTabs(counts, this.timelineFilter, true)}
              </div>
              ${writable && !this.commentOpen ? `<button type="button" class="kb-btn sm" data-toggle-comment>+ 发表评论 / 评审</button>` : ''}
            </div>

            ${writable && this.commentOpen ? `
              <form data-comment-form style="margin-bottom:12px;padding:10px 12px;border:1px solid var(--kb-border);border-radius:8px;background:var(--kb-surface-muted)">
                <div style="display:flex;gap:8px;margin-bottom:6px;align-items:center">
                  <select class="kb-select" name="kind" style="width:160px">
                    <option value="review_feedback">评审意见</option>
                    <option value="human_constraint">补充约束（置顶）</option>
                    <option value="comment">普通评论</option>
                  </select>
                  <span style="font-size:12px;color:var(--kb-text-muted)">支持 Markdown 与条目引用（如 ${esc(itemExample)}）</span>
                </div>
                <textarea class="kb-textarea" name="body_md" required placeholder="输入评审反馈或补充信息…"></textarea>
                <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
                  <button type="button" class="kb-btn sm" data-cancel-comment>取消</button>
                  <button type="submit" class="kb-btn primary sm" ${this.busy ? 'disabled' : ''}>发表</button>
                </div>
              </form>
            ` : ''}

            <div class="kb-tl-list">
              ${visibleTimeline.length
                ? visibleTimeline.map(e => this.renderTimelineEntry(e)).join('')
                : `<p class="kb-contribution-meta">当前筛选下暂无记录${sysCount && this.timelineFilter !== 'system' ? `（共有 ${sysCount} 条系统变更已默认隐藏）` : ''}</p>`}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px">
              ${it.has_earlier_records ? '<button type="button" class="kb-btn sm" data-more-records="">加载更早记录</button>' : ''}
              ${it.next_after ? `<button type="button" class="kb-btn sm" data-more-records="${esc(it.next_after)}">继续加载记录</button>` : ''}
            </div></section>`;
    }

    renderConstraints(it, writable) {
      const constraints = it.human_constraints || [];
      return (constraints.length || this.addingConstraint) ? `
              <section class="kb-constraints-box" aria-label="补充约束">
                <div class="kb-constraints-head">
                  <span>补充说明与约束</span>
                  ${writable && !this.addingConstraint ? `<button type="button" class="kb-btn sm" data-toggle-constraint>+ 添加</button>` : ''}
                </div>
                ${constraints.map(c => `
                  <div class="kb-constraint-item">
                    <div class="kb-md" style="font-size:13px">${renderMarkdown(c.body_md)}<div style="font-size:11.5px;opacity:.7">${esc(c.author)} · ${esc(fmtShortTime(c.created_at))}</div></div>
                  </div>
                `).join('')}
                ${this.addingConstraint ? `
                  <form data-constraint-form style="margin-top:8px">
                    <textarea class="kb-textarea" name="body_md" required placeholder="填写需要遵守的设计边界或线上背景说明…"></textarea>
                    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
                      <button type="button" class="kb-btn sm" data-cancel-constraint>取消</button>
                      <button type="submit" class="kb-btn primary sm">保存</button>
                    </div>
                  </form>
                ` : ''}
              </section>
            ` : '';
    }

    renderItemRelations(it, writable) {
    const outLinks = it.links?.outgoing || [];
    const inLinks = it.links?.incoming || [];

      return `<div class="kb-side-card">
            <div class="kb-side-head">
              <span>条目依赖与派生 (${outLinks.length + inLinks.length})</span>
              ${writable ? `<button type="button" class="kb-btn ghost sm" data-toggle-link="item">+ 关联</button>` : ''}
            </div>
            ${this.addingLinkKind === 'item' ? `
              <form data-item-link-form style="margin-bottom:10px">
                <div class="kb-field">
                  <select class="kb-select" name="rel">
                    <option value="subtask_of">拆分子项自父问题 (subtask_of)</option>
                    <option value="discovered_from">派生自 (discovered_from)</option>
                    <option value="blocked_by">阻塞依赖 (blocked_by)</option>
                    <option value="supersedes">替代 (supersedes)</option>
                    <option value="duplicates">重复于 (duplicates)</option>
                    <option value="related">相关 (related)</option>
                  </select>
                </div>
                <div class="kb-field"><input class="kb-input" name="target_id" required placeholder="目标条目编号，如 ${esc(itemExample)}"></div>
                <div style="display:flex;gap:6px;justify-content:flex-end">
                  <button type="button" class="kb-btn sm" data-cancel-link>取消</button>
                  <button type="submit" class="kb-btn primary sm">建立关系</button>
                </div>
              </form>
            ` : ''}
            <div class="kb-artifact-list">
              ${[
                ...outLinks.map(lk => ({dir: REL_LABELS[lk.rel] || lk.rel, peer: lk.peer})),
                ...inLinks.map(lk => ({dir: INCOMING_REL_LABELS[lk.rel] || `被 ${REL_LABELS[lk.rel] || lk.rel}`, peer: lk.peer})),
              ].map(({dir, peer}) => `
                <div class="kb-artifact-item">
                  <div class="kb-artifact-main">
                    <span style="color:var(--kb-text-muted)">${esc(dir)}：</span>
                    <a href="?id=${encodeURIComponent(peer.id)}" data-jump-item="${esc(peer.id)}" class="kb-link kb-mono">${esc(peer.id)}</a>
                    <span> ${formatTitle(peer.title)}</span>
                  </div>
                  <span class="kb-badge kb-prio-medium">${esc(peer.column_label)}</span>
                </div>
              `).join('') || `<div style="font-size:12px;color:var(--kb-text-muted)">无阻塞或派生关系</div>`}
            </div>
          </div>`;
    }

    renderAgentsModal() {
      if (!this.agentsModalOpen) return '';
      const { heading, toolbar, body } = directoryContents({
        agents: this.agents,
        selected: this.selectedAgent,
        next: this.agentsNext,
        counts: this.agentsCounts || null,
        filter: this.agentsFilter || 'all',
        query: this.agentsQuery || '',
        loading: Boolean(this.agentsLoading),
        formatModel,
        renderBeeResourceBadges,
        context: this.selectedAgentContext || '',
        recordScope: this.agentRecordScope || null,
      });
      const shownRecords = this.selectedAgent ? agentRecordView(this.selectedAgent, this.selectedAgentContext || '', this.agentRecordScope || null).records : [];
      const records = shownRecords.length
        ? `<div class="kb-agent-records">${shownRecords.map(record => this.renderRecord(record, { showItem: true })).join('')}</div>`
        : '';
      return `<div class="kb-modal-backdrop" data-agents-bg><div class="kb-modal kb-agent-dialog" role="dialog" aria-modal="true" aria-label="Agent 目录与贡献">
        <div class="kb-modal-head">${heading}</div>${toolbar}<div class="kb-agent-scroll">${body}${records}</div></div></div>`;
    }

    get selectedGuideSlug() {
      return this.guides?.find(guide => guide.slug === location.hash.slice(1))?.slug || this.guides?.[0]?.slug;
    }

    renderGuidePage() {
      if (!guidePage) return '';
      const guides = this.guides || [];
      const active = guides.find(g => g.slug === this.selectedGuideSlug);
      const ownerTag = active?.owner ? `@${active.owner}` : '@default';
      return `<main class="kb-guide">
        <header class="kb-guide-header"><a href="${esc(guidePage.boardUrl())}">Agent 看板</a><span aria-hidden="true">/</span><h1>研发规范</h1></header>
        <div class="kb-guide-layout">
          <nav aria-label="规范目录"><h2>目录</h2>${guides.map(guide => `
            <a href="${esc(guidePage.pageUrl())}#${encodeURIComponent(guide.slug)}" data-select-guide="${esc(guide.slug)}"
               ${guide.slug === active?.slug ? 'aria-current="page"' : ''}>${esc(guide.title)}</a>`).join('')}</nav>
          <section class="kb-guide-content" aria-label="规范正文">
            ${this.error ? `<p role="alert">${esc(this.error)}</p>` : ''}
            ${active ? `<header class="kb-guide-section"><h2>${esc(active.title)}</h2><div>
              ${active && active.has_overlay && this.canWrite() && !this.editingGuide ? `<button type="button" class="kb-btn sm" data-reset-guide>恢复 Git 版本</button>` : ''}
              ${active && this.canWrite() && !this.editingGuide ? `<button type="button" class="kb-btn sm" data-edit-guide>临时覆盖本节</button>` : ''}
            </div></header>` : ''}
          ${!active ? (this.error ? '' : `<p>${this.guides ? '暂无规范章节' : '正在加载规范…'}</p>`) : this.editingGuide ? `
            <form data-guide-form>
              <div style="font-size:12px;color:var(--kb-text-muted);margin-bottom:10px">
                在线保存仅写入 <code>${esc(ownerTag)}</code> 本人名下的盘中临时覆写；长期演进请修改仓库 <code>${esc(active.owner_path || active.source_path || '')}</code> 并提交 Git（Git 文件更新后临时覆写自动失效）。
              </div>
              <div class="kb-field"><label>标题</label><input class="kb-input" name="title" required value="${esc(active.title)}"></div>
              <div class="kb-field"><label>摘要</label><input class="kb-input" name="summary" value="${esc(active.summary || '')}"></div>
              <div class="kb-field"><label>个人工程理念正文（Markdown）</label><textarea class="kb-textarea tall" name="body_md">${esc(active.body_md || '')}</textarea></div>
              <div style="display:flex;gap:8px;justify-content:flex-end">
                <button type="button" class="kb-btn" data-cancel-guide-edit>取消</button>
                <button type="submit" class="kb-btn primary">保存临时覆盖 (rev ${active.rev_no + 1})</button>
              </div>
            </form>
          ` : `
            ${active.common_md && active.slug !== 'overview' ? `
              <article class="kb-md">${renderMarkdown(active.common_md, {baseSourcePath: active.common_path || active.source_path})}</article>
            ` : ''}
            <article class="kb-md">${renderMarkdown(active.body_md, {baseSourcePath: active.has_overlay ? (active.owner_path || active.source_path) : active.source_path})}</article>
            <footer class="kb-guide-source"><strong>维护来源</strong>
              ${[active.slug !== 'overview' && active.common_path, active.source_path].filter(Boolean).map(path => `<code>${esc(path)}</code>`).join('')}
              ${active.has_overlay ? `<span>${esc(ownerTag)} 临时覆盖 rev ${esc(active.rev_no)} · ${esc(fmtShortTime(active.updated_at))}</span>` : ''}
              <span>CLI <code>${esc(guidePage.cli)} ${esc(active.slug)}</code></span>
            </footer>
          `}
          </section>
        </div></main>`;
    }

    bindReplayControls(q, qa) {
      qa('[data-open-replay]').forEach(b => { b.onclick = () => this._enterReplay({tag: this.filters?.tag || ''}); });
      qa('[data-exit-replay]').forEach(b => { b.onclick = () => this._exitReplay(); });
      if (q('[data-replay-report]')) q('[data-replay-report]').onclick = () => this._toggleReplayReport();
      if (q('[data-copy-replay-link]')) q('[data-copy-replay-link]').onclick = () => this._copyReplayShareLink();
      if (q('[data-copy-report-md]')) q('[data-copy-report-md]').onclick = () => this._copyWeeklyReportMd();
      if (q('[data-replay-end]')) q('[data-replay-end]').onclick = () => this._jumpReplayToEnd();
      const wrBody = q('.kb-wr-body');
      if (wrBody) {
        wrBody.onwheel = () => { if (this.replay) this.replay._reportUserScrolled = true; };
      }
      qa('[data-replay-hours]').forEach(b => { b.onclick = () => {
        const hours = Number(b.getAttribute('data-replay-hours'));
        if (hours && this.replay && (this.replay.since || hours !== Number(this.replay.hours))) {
          clearTimeout(this._replayTimer);
          this._loadReplay(hours, {since: '', until: ''});
        }
      }; });
      if (q('[data-replay-range-toggle]')) q('[data-replay-range-toggle]').onclick = e => {
        e.stopPropagation();
        if (this.replay) this.replay.tagPopOpen = false;
        this._toggleReplayRangePopover();
      };
      if (q('[data-replay-tag-toggle]')) q('[data-replay-tag-toggle]').onclick = e => {
        e.stopPropagation();
        if (!this.replay) return;
        this.replay.rangePopOpen = false;
        this.replay.rangeError = '';
        this.replay.tagPopOpen = !this.replay.tagPopOpen;
        this.render();
      };
      const tPop = q('.kb-rp-tag-pop');
      if (tPop) tPop.onclick = e => e.stopPropagation();
      qa('[data-replay-tag]').forEach(b => {
        b.onclick = e => {
          e.stopPropagation();
          if (!this.replay) return;
          const nextTag = String(b.getAttribute('data-replay-tag') || '').trim().toLowerCase();
          this.replay.tagPopOpen = false;
          if (nextTag === (this.replay.tag || '')) {
            this.render();
            return;
          }
          clearTimeout(this._replayTimer);
          this.replay.tag = nextTag;
          this._loadReplay(this.replay.hours, {since: this.replay.since, until: this.replay.until, autoPlay: true});
        };
      });
      const rPop = q('.kb-rp-range-pop');
      if (rPop) rPop.onclick = e => e.stopPropagation();
      if (q('[data-replay-range-cancel]')) q('[data-replay-range-cancel]').onclick = e => {
        e.stopPropagation();
        if (this.replay) {
          this.replay.rangePopOpen = false;
          this.replay.rangeError = '';
          this.render();
        }
      };
      const rSinceIn = q('[data-replay-range-since]');
      const rUntilIn = q('[data-replay-range-until]');
      if (rSinceIn) rSinceIn.oninput = () => { if (this.replay) { this.replay.rangeSinceDraft = rSinceIn.value; this.replay.rangeError = ''; } };
      if (rUntilIn) rUntilIn.oninput = () => { if (this.replay) { this.replay.rangeUntilDraft = rUntilIn.value; this.replay.rangeError = ''; } };
      qa('[data-replay-range-preset]').forEach(b => {
        b.onclick = e => {
          e.stopPropagation();
          this._applyReplayRangePreset(b.getAttribute('data-replay-range-preset'));
        };
      });
      if (q('[data-replay-range-apply]')) q('[data-replay-range-apply]').onclick = e => {
        e.stopPropagation();
        const sVal = rSinceIn ? rSinceIn.value : (this.replay?.rangeSinceDraft || '');
        const uVal = rUntilIn ? rUntilIn.value : (this.replay?.rangeUntilDraft || '');
        const sinceIso = this._formatLocalIsoWithOffset(sVal, {endOfMinute: false});
        const untilIso = this._formatLocalIsoWithOffset(uVal, {endOfMinute: true});
        this._applyReplayCustomRange(sinceIso, untilIso);
      };
      qa('[data-replay-speed]').forEach(b => { b.onclick = () => this._setReplaySpeed(b.getAttribute('data-replay-speed')); });
      qa('[data-replay-zoom]').forEach(b => { b.onclick = () => this._setReplayZoom(b.getAttribute('data-replay-zoom')); });
      qa('[data-replay-time-mode]').forEach(b => { b.onclick = () => this._setReplayTimeMode(b.getAttribute('data-replay-time-mode')); });
      if (q('[data-replay-milestones-only]')) q('[data-replay-milestones-only]').onclick = () => this._toggleReplayMilestonesOnly();
      if (q('[data-replay-active-only]')) q('[data-replay-active-only]').onclick = () => this._toggleReplayActiveOnly();
      qa('[data-replay-expand-idle]').forEach(b => { b.onclick = () => this._expandReplayIdle(b.getAttribute('data-replay-expand-idle')); });
      if (q('[data-replay-toggle]')) q('[data-replay-toggle]').onclick = () => this._toggleReplayPlay();
      if (q('[data-replay-first]')) q('[data-replay-first]').onclick = () => {
        if (!this.replay?.data) return;
        this.replay.playing = false;
        clearTimeout(this._replayTimer);
        this._goReplayFrame(0);
      };
      if (q('[data-replay-prev]')) q('[data-replay-prev]').onclick = () => this.stepReplay(-1);
      if (q('[data-replay-next]')) q('[data-replay-next]').onclick = () => this.stepReplay(1);
      qa('[data-replay-ticker-item]').forEach(b => { b.onclick = () => this._focusReplayCard(b.getAttribute('data-replay-ticker-item')); });
      qa('[data-report-focus]').forEach(b => { b.onclick = () => this._focusReplayCard(b.getAttribute('data-report-focus')); });
      qa('[data-report-expand]').forEach(b => { b.onclick = () => this._toggleReportGroup(b.getAttribute('data-report-expand')); });
      qa('[data-replay-back]').forEach(b => { b.onclick = () => this._closeReplayDetail({resume: b.getAttribute('data-replay-back') === 'resume'}); });
      const replayRange = q('[data-replay-range]');
      if (replayRange) {
        replayRange.oninput = () => {
          if (!this.replay?.active) return;
          const val = Number(replayRange.value) || 0;
          const pct = Math.max(0, Math.min(100, val / 10));
          const {sinceMs, spanMs} = this._replayWindowBounds();
          const targetMs = sinceMs + (pct / 100) * spanMs;
          const clockEl = this.shadowRoot.querySelector('.kb-replay-clock');
          const needle = this.shadowRoot.querySelector('.kb-wave-needle');
          const prog = this.shadowRoot.querySelector('.kb-wave-prog');
          if (clockEl) clockEl.textContent = fmtReplayClock(new Date(targetMs).toISOString());
          if (needle) needle.style.left = `${pct.toFixed(2)}%`;
          if (prog) prog.style.width = `${pct.toFixed(2)}%`;
        };
        replayRange.onchange = () => {
          if (!this.replay?.active) return;
          this.replay.playing = false;
          clearTimeout(this._replayTimer);
          this._seekReplayTimePct(Number(replayRange.value));
        };
      }

    }

    bindAgentDirectory(q, qa) {
      const closeAgents = () => {
        clearTimeout(this._agentsSearchTimer);
        this.agentsModalOpen = false;
        this.agentsLoading = false;
        try {
          const u = new URL(globalThis.location.href);
          if (u.searchParams.has('agent')) {
            u.searchParams.delete('agent');
            history.replaceState(null, '', u.pathname + (u.search ? u.search : ''));
          }
        } catch {}
        this.render();
      };
      this._closeAgentsModal = closeAgents;

      const loadAgents = async (opts = {}) => {
        const after = typeof opts === 'string' ? opts : (opts.after || '');
        const nextFilter = (typeof opts === 'object' && opts.filter !== undefined)
          ? (opts.filter === 'online' ? 'online' : 'all')
          : (this.agentsFilter || 'all');
        const nextQuery = (typeof opts === 'object' && opts.query !== undefined)
          ? String(opts.query || '')
          : (this.agentsQuery || '');
        const keepSearchFocus = Boolean(typeof opts === 'object' && opts.keepSearchFocus);
        const searchEl = q('[data-agents-search]');
        const selStart = keepSearchFocus && searchEl ? searchEl.selectionStart : null;
        const selEnd = keepSearchFocus && searchEl ? searchEl.selectionEnd : null;
        const prevScrollTop = after ? (q('.kb-agent-scroll')?.scrollTop || 0) : 0;

        this.agentsFilter = nextFilter;
        this.agentsQuery = nextQuery;
        this.selectedAgent = null;
        this.agentsModalOpen = true;
        this.agentsLoading = true;
        const reqSeq = (this._agentsReqSeq = (this._agentsReqSeq || 0) + 1);
        if (!after && !keepSearchFocus) this.render();

        try {
          const params = new URLSearchParams();
          params.set('limit', '50');
          if (after) params.set('after', after);
          if (nextFilter === 'online') params.set('status', 'online');
          if (nextQuery.trim()) params.set('q', nextQuery.trim());
          const data = await kbApi('/agents?' + params.toString());
          if (this._agentsReqSeq !== reqSeq) return;
          this.agents = after ? [...(this.agents || []), ...(data.agents || [])] : (data.agents || []);
          this.agentsNext = data.next_after || null;
          this.agentsCounts = data.counts || null;
          this.agentsLoading = false;
          this.render();
          if (prevScrollTop) {
            const sc = this.shadowRoot?.querySelector('.kb-agent-scroll');
            if (sc) sc.scrollTop = prevScrollTop;
          }
          if (keepSearchFocus) {
            const nextInp = this.shadowRoot?.querySelector('[data-agents-search]');
            if (nextInp) {
              nextInp.focus();
              if (selStart !== null && selEnd !== null) {
                try { nextInp.setSelectionRange(selStart, selEnd); } catch {}
              }
            }
          }
        } catch (err) {
          if (this._agentsReqSeq !== reqSeq) return;
          this.agentsLoading = false;
          this.error = err.message;
          this.render();
        }
      };

      const openAgentProfile = async (agentId, context = '') => {
        if (!agentId) return;
        this.selectedAgentContext = context;
        this.agentRecordScope = null;
        this.agentsLoading = true;
        try {
          this.selectedAgent = await kbApi('/agents/' + encodeURIComponent(agentId));
          this.agentsModalOpen = true;
          this.agentsLoading = false;
          this.render();
          const sc = this.shadowRoot?.querySelector('.kb-agent-scroll');
          if (sc) sc.scrollTop = 0;
        } catch (err) {
          this.agentsLoading = false;
          this.error = err.message;
          this.render();
        }
      };

      qa('[data-open-agents]').forEach(b => {
        b.onclick = () => {
          const mode = b.dataset.openAgents === 'online' ? 'online' : 'all';
          loadAgents({ filter: mode, query: '' });
        };
      });
      qa('[data-agent-record-scope]').forEach(b => {
        b.onclick = () => {
          this.agentRecordScope = b.dataset.agentRecordScope === 'item' ? 'item' : 'all';
          this.render();
        };
      });
      qa('[data-back-agents]').forEach(b => {
        b.onclick = () => {
          this.selectedAgentContext = '';
          if (Array.isArray(this.agents) && this.agents.length) {
            this.selectedAgent = null;
            this.render();
          } else {
            loadAgents({ filter: this.agentsFilter || 'all', query: this.agentsQuery || '' });
          }
        };
      });
      qa('[data-refresh-agents]').forEach(b => {
        b.onclick = () => loadAgents({ filter: this.agentsFilter || 'all', query: this.agentsQuery || '' });
      });
      qa('[data-agents-filter]').forEach(b => {
        b.onclick = () => loadAgents({ filter: b.dataset.agentsFilter || 'all', query: this.agentsQuery || '' });
      });
      qa('[data-clear-agents-search]').forEach(b => {
        b.onclick = () => loadAgents({ filter: this.agentsFilter || 'all', query: '', keepSearchFocus: true });
      });
      const searchInput = q('[data-agents-search]');
      if (searchInput) {
        searchInput.oninput = () => {
          this.agentsQuery = searchInput.value;
          clearTimeout(this._agentsSearchTimer);
          this._agentsSearchTimer = setTimeout(() => {
            loadAgents({ filter: this.agentsFilter || 'all', query: this.agentsQuery, keepSearchFocus: true });
          }, 180);
        };
        searchInput.onkeydown = e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            clearTimeout(this._agentsSearchTimer);
            loadAgents({ filter: this.agentsFilter || 'all', query: searchInput.value, keepSearchFocus: true });
          }
        };
      }
      qa('[data-more-agents]').forEach(b => { b.onclick = () => loadAgents({ after: b.dataset.moreAgents }); });
      qa('[data-close-agents]').forEach(b => { b.onclick = closeAgents; });
      const bg = q('[data-agents-bg]');
      if (bg) {
        bg.onclick = e => { if (e.target === bg) closeAgents(); };
      }
      qa('[data-nav-href]').forEach(b => { b.onclick = e => {
        e.preventDefault();
        e.stopPropagation();
        const target = b.dataset.navHref;
        if (target) globalThis.location.href = target;
      }; });
      // Agents clicked on a card or on the open detail page show their activity scoped to that card.
      const agentContext = b => b.closest('[data-open-item]')?.getAttribute('data-open-item')
        || (b.closest('.kb-agent-dialog') ? '' : this.activeItemId || '');
      qa('[data-agent-id]').forEach(b => {
        b.onclick = e => {
          const inner = e.target instanceof Element ? e.target.closest('a, button') : null;
          if (inner && inner !== b && b.contains(inner)) return;
          e.preventDefault();
          openAgentProfile(b.dataset.agentId, agentContext(b));
        };
        if (b.tagName !== 'BUTTON') {
          b.onkeydown = e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openAgentProfile(b.dataset.agentId, agentContext(b));
            }
          };
        }
      });
      qa('[data-more-records]').forEach(b => { b.onclick = async () => {
        try {
          const data = await kbApi('/items/' + encodeURIComponent(this.activeItemId) + '/records?after=' + encodeURIComponent(b.dataset.moreRecords));
          this.detail.records = b.dataset.moreRecords ? [...this.detail.records, ...data.records] : data.records;
          this.detail.next_after = data.next_after;
          this.detail.has_earlier_records = false;
          this.detail._recordsAppended = true;
          this.render();
        } catch (err) { this.error = err.message; this.render(); }
      }; });


    }

    bindBoardCardControls(q, qa) {
      qa('[data-tl-filter]').forEach(btn => {
        btn.onclick = () => {
          this.timelineFilter = btn.getAttribute('data-tl-filter') || 'core';
          this.render();
        };
      });

      qa('[data-toggle-tl]').forEach(btn => {
        btn.onclick = () => {
          const uid = btn.getAttribute('data-toggle-tl');
          if (!uid) return;
          if (this.expandedTl.has(uid)) this.expandedTl.delete(uid);
          else this.expandedTl.add(uid);
          this.render();
        };
      });

      qa('details[data-done-group]').forEach(det => {
        det.ontoggle = () => {
          const gKey = det.getAttribute('data-done-group');
          if (!gKey) return;
          const wasCollapsed = this.collapsedDoneGroups.has(gKey);
          const nowCollapsed = !det.open;
          if (wasCollapsed === nowCollapsed) return;
          if (nowCollapsed) this.collapsedDoneGroups.add(gKey);
          else this.collapsedDoneGroups.delete(gKey);
          this._saveCollapsedDoneGroups();
        };
      });

      qa('details[data-doing-stage]').forEach(det => {
        det.ontoggle = () => {
          const sKey = det.getAttribute('data-doing-stage');
          if (!sKey) return;
          const wasCollapsed = this.collapsedDoingStages.has(sKey);
          const nowCollapsed = !det.open;
          if (wasCollapsed === nowCollapsed) return;
          if (nowCollapsed) this.collapsedDoingStages.add(sKey);
          else this.collapsedDoingStages.delete(sKey);
          this._saveCollapsedDoingStages();
        };
      });

      qa('[data-copy-text]').forEach(btn => {
        btn.onclick = async e => {
          e.preventDefault();
          e.stopPropagation();
          await copyCoordinate(btn);
        };
      });

      if (q('[data-toggle-comment]')) {
        q('[data-toggle-comment]').onclick = () => { this.commentOpen = true; this.render(); };
      }
      if (q('[data-cancel-comment]')) {
        q('[data-cancel-comment]').onclick = () => { this.commentOpen = false; this.render(); };
      }

      if (q('[data-toggle-mismatch-filter]')) {
        q('[data-toggle-mismatch-filter]').onclick = () => {
          this.filters.mismatchOnly = !this.filters.mismatchOnly;
          this.render();
        };
      }

      qa('[data-toggle-muted-filter]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          this.filters.mutedOnly = !this.filters.mutedOnly;
          this.filterMenuOpen = false;
          this.render();
        };
      });

      qa('[data-toggle-archived-filter]').forEach(btn => {
        btn.onclick = e => {
          e.stopPropagation();
          this.filters.includeArchived = !this.filters.includeArchived;
          this.filterMenuOpen = false;
          this.refreshAll(false);
          this.render();
        };
      });

      qa('[data-card-pin]').forEach(btn => {
        btn.onclick = async e => {
          e.preventDefault();
          e.stopPropagation();
          const itemId = btn.getAttribute('data-card-pin');
          const nextPinned = btn.getAttribute('data-pin-next') === '1';
          if (!itemId) return;
          try {
            const res = await kbApi(`/items/${encodeURIComponent(itemId)}/pin`, {
              method: 'POST',
              body: {pinned: nextPinned},
            });
            const pinnedVal = Boolean(res?.pinned ?? nextPinned);
            const pinnedAt = pinnedVal ? (res?.pinned_at || new Date().toISOString()) : null;
            for (const col of (this.board?.columns || [])) {
              for (const it of (col.items || [])) {
                if (it.id === itemId) {
                  it.pinned = pinnedVal;
                  it.pinned_at = pinnedAt;
                }
              }
            }
            if (this.detail && this.detail.id === itemId) {
              this.detail.pinned = pinnedVal;
              this.detail.pinned_at = pinnedAt;
            }
            this.render();
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      });

      qa('[data-card-mute]').forEach(btn => {
        btn.onclick = async e => {
          e.preventDefault();
          e.stopPropagation();
          const itemId = btn.getAttribute('data-card-mute');
          const nextMuted = btn.getAttribute('data-mute-next') === '1';
          if (!itemId) return;
          try {
            await kbApi(`/items/${encodeURIComponent(itemId)}/mute`, {
              method: 'POST',
              body: {muted: nextMuted},
            });
            for (const col of (this.board?.columns || [])) {
              for (const it of (col.items || [])) {
                if (it.id === itemId) {
                  it.muted = nextMuted;
                  if (!nextMuted) it.mute_reason = '';
                }
              }
            }
            if (this.filters.mutedOnly && this._boardMutedCount() === 0) {
              this.filters.mutedOnly = false;
            }
            this.render();
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      });

      qa('[data-peek-stage]').forEach(dot => {
        dot.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          const itemId = dot.getAttribute('data-peek-item');
          const stKey = dot.getAttribute('data-peek-stage');
          if (!itemId || !stKey) return;
          const prev = this._cardPeekStage.get(itemId);
          if (prev === stKey) this._cardPeekStage.delete(itemId);
          else this._cardPeekStage.set(itemId, stKey);
          this.render();
        };
      });

      qa('[data-peek-close]').forEach(btn => {
        btn.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          const itemId = btn.getAttribute('data-peek-close');
          if (itemId) this._cardPeekStage.delete(itemId);
          this.render();
        };
      });

      const reviewFold = q('[data-review-stages-fold]');
      if (reviewFold) {
        reviewFold.ontoggle = () => {
          this._reviewStagesFoldOpen = Boolean(reviewFold.open);
        };
      }

      qa('[data-detail-stage]').forEach(btn => {
        btn.onclick = e => {
          e.preventDefault();
          const stKey = btn.getAttribute('data-detail-stage') || '';
          const sb = this.detail?.stage_budget;
          const curExpanded = this._detailSubstageStage !== null ? this._detailSubstageStage : (sb?.active_substage_stage || '');
          this._reviewStagesFoldOpen = true;
          if (!stKey || curExpanded === stKey) {
            this._detailSubstageStage = '';
          } else {
            this._detailSubstageStage = stKey;
          }
          this.render();
        };
      });

      qa('[data-open-item], [data-jump-item]').forEach(el => {
        el.onclick = e => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          // Agent chips and the stage track inside a card have their own meaning; never fall through to opening the card.
          const inert = e.target instanceof Element ? e.target.closest('[data-agent-id], .kb-node-track') : null;
          if (inert && inert !== el && el.contains(inert)) return;
          const id = el.getAttribute('data-open-item') || el.getAttribute('data-jump-item');
          if (!id) return;
          if (this.replay?.active) {
            this.agentsModalOpen = false;
            this._openReplayDetail(id);
            return;
          }
          this.navigateItem(id);
        };
      });

      if (q('[data-back-board]')) {
        q('[data-back-board]').onclick = () => {
          if (this.replay?.active && this.replay.inspectItemId) this._closeReplayDetail();
          else this.navigateItem('');
        };
      }

      qa('[data-nav-item]').forEach(btn => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-nav-item');
          if (!id) return;
          if (this.replay?.active && this.replay.inspectItemId) this._openReplayDetail(id);
          else this.navigateItem(id);
        };
      });

      if (q('[data-open-create]')) {
        q('[data-open-create]').onclick = () => { this.createModalOpen = true; this.render(); };
      }

      qa('[data-toggle-pin]').forEach(btn => {
        btn.onclick = async e => {
          e.stopPropagation();
          const nextPinned = btn.getAttribute('data-toggle-pin') === '1';
          if (!this.activeItemId) return;
          try {
            this.busy = true;
            const res = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/pin`, {
              method: 'POST',
              body: {pinned: nextPinned},
            });
            const pinnedVal = Boolean(res?.pinned ?? nextPinned);
            const pinnedAt = pinnedVal ? (res?.pinned_at || new Date().toISOString()) : null;
            if (this.detail) {
              this.detail.pinned = pinnedVal;
              this.detail.pinned_at = pinnedAt;
            }
            for (const col of (this.board?.columns || [])) {
              for (const it of (col.items || [])) {
                if (it.id === this.activeItemId) {
                  it.pinned = pinnedVal;
                  it.pinned_at = pinnedAt;
                }
              }
            }
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      });

      qa('[data-toggle-mute]').forEach(btn => {
        btn.onclick = async e => {
          e.stopPropagation();
          const nextMuted = btn.getAttribute('data-toggle-mute') === '1';
          if (!this.activeItemId) return;
          try {
            this.busy = true;
            const res = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/mute`, {
              method: 'POST',
              body: {muted: nextMuted},
            });
            if (this.detail) {
              this.detail.muted = Boolean(res.muted);
              this.detail.mute_reason = res.mute_reason || '';
            }
            this.statusPop = null;
            this.moreMenuOpen = false;
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      });


    }

    bindGuideControls(q, qa) {
      if (q('[data-edit-guide]')) {
        q('[data-edit-guide]').onclick = () => { this.editingGuide = true; this.render(); };
      }
      if (q('[data-reset-guide]')) {
        q('[data-reset-guide]').onclick = async () => {
          try {
            this.busy = true;
            const active = (this.guides || []).find(g => g.slug === this.selectedGuideSlug) || (this.guides || [])[0];
            if (active) {
              await kbApi(`/guides/${encodeURIComponent(active.slug)}`, { method: 'PUT', body: { reset: true } });
              const res = await kbApi('/guides');
              this.guides = res.guides || [];
            }
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }
      if (q('[data-cancel-guide-edit]')) {
        q('[data-cancel-guide-edit]').onclick = () => { this.editingGuide = false; this.render(); };
      }
      if (q('[data-guide-form]')) {
        q('[data-guide-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            this.busy = true;
            await kbApi(`/guides/${encodeURIComponent(this.selectedGuideSlug)}`, {
              method: 'PUT',
              body: {
                title: fd.get('title'),
                summary: fd.get('summary'),
                body_md: fd.get('body_md'),
              },
            });
            const res = await kbApi('/guides');
            this.guides = res.guides || [];
            this.editingGuide = false;
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }


    }

    bindDocumentControls(q, qa) {
      qa('[data-detail-tab]').forEach(btn => {
        btn.onclick = () => {
          this.detailTab = btn.getAttribute('data-detail-tab') || 'human';
          this.editingDocType = '';
          this.render();
        };
      });

      qa('[data-open-ref-doc]').forEach(el => {
        el.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          const refPath = el.getAttribute('data-open-ref-doc') || '';
          if (refPath) this.openRefDocModal(refPath);
        };
      });
      qa('[data-close-ref-doc]').forEach(btn => {
        btn.onclick = () => {
          this.refDocModal = null;
          this.render();
        };
      });
      qa('[data-ref-doc-bg]').forEach(bg => {
        bg.onclick = e => {
          if (e.target === bg) {
            this.refDocModal = null;
            this.render();
          }
        };
      });

      qa('[data-copy-path]').forEach(el => {
        el.onclick = async e => {
          e.stopPropagation();
          const p = el.getAttribute('data-copy-path') || '';
          if (!p || !navigator.clipboard?.writeText) return;
          try {
            await navigator.clipboard.writeText(p);
            const origTitle = el.getAttribute('title') || '';
            el.classList.add('is-copied');
            el.setAttribute('title', `已复制：${p}`);
            setTimeout(() => {
              el.classList.remove('is-copied');
              el.setAttribute('title', origTitle);
            }, 1200);
          } catch {}
        };
      });

      qa('[data-edit-doc]').forEach(btn => {
        btn.onclick = () => {
          this.editingDocType = btn.getAttribute('data-edit-doc') || '';
          this.render();
        };
      });
      if (q('[data-cancel-doc-edit]')) {
        q('[data-cancel-doc-edit]').onclick = () => {
          this.editingDocType = '';
          this.render();
        };
      }
      if (q('[data-doc-form]')) {
        q('[data-doc-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const dtype = this.editingDocType;
          try {
            this.busy = true;
            await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/docs/${encodeURIComponent(dtype)}`, {
              method: 'PUT',
              body: {body_md: fd.get('body_md')},
            });
            this.editingDocType = '';
            await this.loadDetail(this.activeItemId);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      if (q('[data-open-revs]')) {
        q('[data-open-revs]').onclick = async () => {
          try {
            const listRes = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/revisions`);
            const revs = listRes.revisions || [];
            const topRev = revs[0]?.rev_no || 1;
            const snapRes = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/revisions?rev=${topRev}`);
            this.revModal = {revisions: revs, activeRev: topRev, snapshot: snapRes.revision, diffText: ''};
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      }

      qa('[data-pick-rev]').forEach(btn => {
        btn.onclick = async () => {
          const revNo = Number(btn.getAttribute('data-pick-rev'));
          try {
            const snapRes = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/revisions?rev=${revNo}`);
            this.revModal = {...this.revModal, activeRev: revNo, snapshot: snapRes.revision, diffText: ''};
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      });

      if (q('[data-diff-prev]')) {
        q('[data-diff-prev]').onclick = async () => {
          const cur = Number(q('[data-diff-prev]').getAttribute('data-diff-prev'));
          try {
            const d = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/revisions?diff=${cur - 1}:${cur}`);
            this.revModal = {...this.revModal, diffText: d.unified_diff || '（与上一版无文本差异）'};
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      }


    }

    bindContributionControls(q, qa) {
      if (q('[data-cancel-constraint]')) {
        q('[data-cancel-constraint]').onclick = () => { this.addingConstraint = false; this.render(); };
      }
      if (q('[data-constraint-form]')) {
        q('[data-constraint-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/comments`, {
              method: 'POST',
              body: {kind: 'human_constraint', body_md: fd.get('body_md'), pinned: true},
            });
            this.addingConstraint = false;
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }

      if (q('[data-comment-form]')) {
        q('[data-comment-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/comments`, {
              method: 'POST',
              body: {kind: fd.get('kind'), body_md: fd.get('body_md')},
            });
            this.commentOpen = false;
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      }


    }

    bindRelationControls(q, qa) {
      qa('[data-toggle-archive]').forEach(btn => {
        btn.onclick = async e => {
          e.stopPropagation();
          const nextArch = btn.getAttribute('data-toggle-archive') === '1';
          if (!this.activeItemId) return;
          try {
            this.busy = true;
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
              method: 'PATCH',
              body: {archived: nextArch},
            });
            this.moreMenuOpen = false;
            this.statusPop = null;
            this.error = '';
            this.refreshAll(true);
          } catch (err) {
            this.error = err.message;
          } finally {
            this.busy = false;
            this.render();
          }
        };
      });

      qa('[data-quick-field]').forEach(sel => {
        sel.onchange = async () => {
          const field = sel.getAttribute('data-quick-field');
          const val = sel.value;
          try {
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {
              method: 'PATCH',
              body: {[field]: val},
            });
            this.refreshAll(true);
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      });

      qa('[data-toggle-link]').forEach(btn => {
        btn.onclick = () => {
          const kind = btn.getAttribute('data-toggle-link');
          this.addingLinkKind = this.addingLinkKind === kind ? '' : kind;
          this.render();
        };
      });
      qa('[data-cancel-link]').forEach(btn => {
        btn.onclick = () => { this.addingLinkKind = ''; this.render(); };
      });

      qa('[data-unlink-ext]').forEach(btn => {
        btn.onclick = async () => {
          const ref = btn.getAttribute('data-unlink-ext');
          if (!ref) return;
          try {
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/unlink`, {
              method: 'POST',
              body: {ref},
            });
            this.refreshAll(true);
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      });

      if (q('[data-item-link-form]')) {
        q('[data-item-link-form]').onsubmit = async e => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}/links`, {
              method: 'POST',
              body: {rel: fd.get('rel'), target_id: fd.get('target_id')},
            });
            this.addingLinkKind = '';
            this.refreshAll(true);
            this.render();
          } catch (err) {
            this.error = err.message;
            this.render();
          }
        };
      }


    }

    _readUrlItemId() {
      try {
        const u = new URL(globalThis.location?.href || 'http://localhost/');
        return (u.searchParams.get('id') || '').trim().toUpperCase();
      } catch {
        return '';
      }
    }

    _readUrlAgentId() {
      try {
        const u = new URL(globalThis.location?.href || 'http://localhost/');
        return (u.searchParams.get('agent') || '').trim().toLowerCase();
      } catch {
        return '';
      }
    }

    _readUrlReplayParams() {
      try {
        const u = new URL(globalThis.location?.href || 'http://localhost/');
        const sp = u.searchParams;
        const rawReplay = (sp.get('replay') || '').trim().toLowerCase();
        const rawView = (sp.get('view') || '').trim().toLowerCase();
        const wantReplay = rawReplay === '1' || rawReplay === 'true' || rawReplay === 'yes' || rawView === 'replay';
        if (!wantReplay) return null;

        const parseBool = (key, def) => {
          if (!sp.has(key)) return def;
          const v = (sp.get(key) || '').trim().toLowerCase();
          if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
          if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
          return def;
        };

        const rawHours = Number(sp.get('hours'));
        const hours = (Number.isFinite(rawHours) && rawHours > 0 && rawHours <= 336) ? rawHours : 24;
        const normDateParam = (val, isEnd) => {
          const s = String(val || '').trim();
          if (!s) return '';
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T${isEnd ? '23:59:59' : '00:00:00'}+08:00`;
          return Number.isFinite(Date.parse(s)) ? s : '';
        };
        const since = normDateParam(sp.get('since'), false);
        const until = normDateParam(sp.get('until'), true);
        const rawZoom = (sp.get('zoom') || '').trim().toLowerCase();
        const zoom = REPLAY_ZOOM_MODES.some(([k]) => k === rawZoom) ? rawZoom : 'flow';
        const rawMode = (sp.get('mode') || '').trim().toLowerCase();
        const timeMode = REPLAY_TIME_MODES.some(([k]) => k === rawMode) ? rawMode : 'clock';
        const rawSpeed = Number(sp.get('speed'));
        const speed = REPLAY_SPEEDS.includes(rawSpeed) ? rawSpeed : 1;
        const milestonesOnly = parseBool('milestones', true);
        const activeOnly = parseBool('active', true);
        const report = parseBool('report', false);
        const at = (sp.get('at') || '').trim();
        const rawFrame = sp.has('frame') ? Number(sp.get('frame')) : null;
        const frame = (rawFrame !== null && Number.isFinite(rawFrame) && rawFrame >= 0) ? Math.trunc(rawFrame) : null;
        const play = parseBool('play', !(at || frame !== null));
        const tag = (sp.get('tag') || '').trim().toLowerCase();
        return {
          hours,
          since,
          until,
          tag,
          zoom,
          timeMode,
          speed,
          milestonesOnly,
          activeOnly,
          report,
          at: (at && Number.isFinite(Date.parse(at))) ? at : '',
          frame,
          play,
        };
      } catch {
        return null;
      }
    }

    _stripReplayParamsFromUrl(u) {
      for (const k of ['replay', 'view', 'hours', 'since', 'until', 'tag', 'zoom', 'mode', 'speed', 'milestones', 'active', 'report', 'play', 'at', 'frame']) {
        u.searchParams.delete(k);
      }
    }

    _buildReplayUrl({pinWindow = false, includePosition = false} = {}) {
      const rp = this.replay;
      const u = new URL(globalThis.location?.href || 'http://localhost/');
      u.searchParams.delete('id');
      this._stripReplayParamsFromUrl(u);
      u.searchParams.set('replay', '1');
      const winSince = rp?.since || (pinWindow ? (rp?.data?.window?.since || '') : '');
      const winUntil = rp?.until || (pinWindow ? (rp?.data?.window?.until || '') : '');
      const trimIso = s => String(s || '').replace(/\.\d+(?=(Z|[+-]\d\d:\d\d)$)/, '');
      if (winSince) {
        u.searchParams.set('since', trimIso(winSince));
        if (winUntil) u.searchParams.set('until', trimIso(winUntil));
      } else if (rp?.hours && Number(rp.hours) !== 24) {
        u.searchParams.set('hours', String(rp.hours));
      }
      if (rp?.tag) u.searchParams.set('tag', rp.tag);
      if (rp?.zoom && rp.zoom !== 'flow') u.searchParams.set('zoom', rp.zoom);
      if (rp?.timeMode && rp.timeMode !== 'clock') u.searchParams.set('mode', rp.timeMode);
      if (rp?.speed && Number(rp.speed) !== 1) u.searchParams.set('speed', String(rp.speed));
      if (rp && rp.milestonesOnly === false) u.searchParams.set('milestones', '0');
      if (rp && rp.activeOnly === false) u.searchParams.set('active', '0');
      if (rp && rp.reportOpen) u.searchParams.set('report', '1');
      if (includePosition && rp?.data) {
        const {sinceMs} = this._replayWindowBounds();
        const clockMs = rp.clockMs ?? sinceMs;
        if (!rp.playing && rp.frame > 0 && clockMs > sinceMs + 60_000) {
          u.searchParams.set('at', trimIso(new Date(clockMs).toISOString()));
          u.searchParams.set('play', '0');
        } else {
          u.searchParams.set('play', '1');
        }
      }
      return u;
    }

    _syncReplayUrl() {
      if (!this.replay?.active) return;
      try {
        const u = this._buildReplayUrl({pinWindow: false, includePosition: false});
        globalThis.history?.replaceState?.(null, '', u.pathname + u.search + u.hash);
      } catch {}
    }

    _clearReplayUrl() {
      try {
        const u = new URL(globalThis.location?.href || 'http://localhost/');
        this._stripReplayParamsFromUrl(u);
        globalThis.history?.replaceState?.(null, '', u.pathname + u.search + u.hash);
      } catch {}
    }

    async _copyReplayShareLink() {
      if (!this.replay?.active) return;
      const url = this._buildReplayUrl({pinWindow: true, includePosition: true}).toString();
      let copied = false;
      try {
        if (globalThis.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(url);
          copied = true;
        }
      } catch {}
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = url;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      this.replay.shareCopied = copied ? 'copied' : 'ready';
      this.replay.lastShareUrl = url;
      clearTimeout(this._shareCopyTimer);
      this.render();
      this._shareCopyTimer = setTimeout(() => {
        if (this.replay) {
          this.replay.shareCopied = '';
          this.render();
        }
      }, 2400);
    }

    async _openUrlAgentIfPresent() {
      const aid = this._readUrlAgentId();
      if (!aid || !/^agent-\d+$/.test(aid)) return;
      if (this.agentsModalOpen && this.selectedAgent?.agent_id === aid) return;
      try {
        this.selectedAgent = await kbApi('/agents/' + encodeURIComponent(aid));
        this.agentsModalOpen = true;
        this.render();
      } catch {}
    }

    _boardMutedCount() {
      if (Array.isArray(this.board?.columns)) {
        let n = 0;
        for (const col of this.board.columns) {
          for (const it of (col.items || [])) {
            if (it.muted && !it.archived) n += 1;
          }
        }
        return n;
      }
      return Number(this.board?.counts?.muted || 0);
    }

    _ingestLiveMilestones(board, {isInitial = false} = {}) {
      if (!board || !Array.isArray(board.columns)) return;
      const now = Date.now();
      const fresh = [];
      for (const col of board.columns) {
        for (const it of (col.items || [])) {
          const m = it.recent_milestone;
          if (!m || !m.id) continue;
          if (this._seenLiveMilestones.has(m.id)) continue;
          this._seenLiveMilestones.add(m.id);
          if (isInitial) continue; // Keep initial page load completely calm with zero startup popup spam.
          const tsMs = this._parseReplayMs(m.ts);
          if (tsMs !== null && (now - tsMs) > 20 * 60 * 1000) continue;
          fresh.push({itemId: it.id, milestone: m});
        }
      }
      if (this._seenLiveMilestones.size > 400) {
        const keep = Array.from(this._seenLiveMilestones).slice(-250);
        this._seenLiveMilestones = new Set(keep);
      }
      // Cap to at most 2 new micro-toasts per poll cycle to avoid visual clutter.
      for (const {itemId, milestone} of fresh.slice(0, 2)) {
        this._liveToasts.set(itemId, {
          ...milestone,
          expiresAt: now + 3600,
          fading: false,
        });
      }
      if (this._liveToasts.size > 0) this._scheduleLiveToastSweep();
    }

    _scheduleLiveToastSweep() {
      clearTimeout(this._liveToastTimer);
      this._liveToastTimer = setTimeout(() => {
        const now = Date.now();
        let changed = false;
        let anyLeft = false;
        for (const [id, t] of this._liveToasts.entries()) {
          if (now >= t.expiresAt + 420) {
            this._liveToasts.delete(id);
            changed = true;
          } else if (now >= t.expiresAt && !t.fading) {
            t.fading = true;
            changed = true;
            anyLeft = true;
          } else {
            anyLeft = true;
          }
        }
        if (changed && !this.replay?.active && !this.activeItemId) this.render();
        if (anyLeft) this._scheduleLiveToastSweep();
      }, 380);
    }

    async refreshAll(quiet = false, opts = null) {
      const isPoll = Boolean(opts && opts.poll);
      if (isPoll && this._refreshInFlight) return;
      const seq = (this._refreshSeq || 0) + 1;
      this._refreshSeq = seq;
      this._refreshInFlight = (this._refreshInFlight || 0) + 1;
      try {
        const q = this.filters.includeArchived ? '?include_archived=1' : '';
        const viewHdr = quiet ? viewHeaders('poll') : undefined;
        const board = await kbApi(`/board${q}`, {headers: viewHdr});
        if (seq !== this._refreshSeq) return;
        this._ingestLiveMilestones(board, {isInitial: !this._liveBoardBootstrapped});
        this._liveBoardBootstrapped = true;
        this.board = board;
        if (this.activeItemId) {
          const detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {headers: viewHdr});
          if (seq !== this._refreshSeq) return;
          this.detail = detail;
        }
        if (!quiet) this.error = '';
        this.render();
      } catch (e) {
        if (seq === this._refreshSeq && !quiet) {
          this.error = e.message;
          this.render();
        }
      } finally {
        this._refreshInFlight = Math.max(0, (this._refreshInFlight || 1) - 1);
      }
    }

    async loadDetail(itemId) {
      this.error = '';
      try {
        const viewHdr = this.replay?.active ? viewHeaders('replay') : undefined;
        this.detail = await kbApi(`/items/${encodeURIComponent(itemId)}`, {headers: viewHdr});
        this.render();
      } catch (e) {
        this.error = e.message;
        this.render();
      }
    }

    async _enterReplay(opts = null) {
      clearTimeout(this._replayTimer);
      clearTimeout(this._shareCopyTimer);
      this._replayTimer = null;
      const cfg = opts || {};
      const hours = (Number.isFinite(Number(cfg.hours)) && Number(cfg.hours) > 0) ? Number(cfg.hours) : 24;
      const zoom = REPLAY_ZOOM_MODES.some(([k]) => k === cfg.zoom) ? cfg.zoom : 'flow';
      const timeMode = REPLAY_TIME_MODES.some(([k]) => k === cfg.timeMode) ? cfg.timeMode : 'clock';
      const speed = REPLAY_SPEEDS.includes(Number(cfg.speed)) ? Number(cfg.speed) : 1;
      const tag = String(cfg.tag ?? '').trim().toLowerCase();
      this.replay = {
        active: true,
        loading: true,
        data: null,
        frame: 0,
        clockMs: null,
        playing: false,
        speed,
        hours,
        since: cfg.since || '',
        until: cfg.until || '',
        tag,
        tagPopOpen: false,
        zoom,
        timeMode,
        milestonesOnly: cfg.milestonesOnly !== undefined ? Boolean(cfg.milestonesOnly) : true,
        activeOnly: cfg.activeOnly !== undefined ? Boolean(cfg.activeOnly) : true,
        reportOpen: Boolean(cfg.report),
        reportCopied: '',
        lastReportMd: '',
        _reportUserScrolled: false,
        _reportPrevHashes: new Map(),
        expandedReportGroups: new Set(),
        focusedItemId: '',
        inspectItemId: '',
        _resumeAfterDetail: false,
        expandedIdleCols: new Set(),
        recentHits: new Map(),
        lastMilestoneEv: null,
        pulseStations: new Set(),
        skipNote: '',
        _warping: false,
        shareCopied: '',
        lastShareUrl: '',
        rangePopOpen: false,
        rangeSinceDraft: '',
        rangeUntilDraft: '',
        rangeError: '',
        error: '',
        autoExtended: false,
      };
      this._syncReplayUrl();
      this.render();
      await this._loadReplay(hours, {
        since: cfg.since || '',
        until: cfg.until || '',
        startAt: cfg.at || '',
        startFrame: cfg.frame ?? null,
        autoPlay: cfg.play !== undefined ? Boolean(cfg.play) : true,
      });
    }


    renderReplayTopbar() {
      const rp = this.replay;
      const isPinned = Boolean(rp.since);
      const rangeBtns = REPLAY_HOUR_OPTIONS.map(([h, label]) =>
        `<button type="button" class="kb-rp-segbtn ${(!isPinned && Number(rp.hours) === h) ? 'active' : ''}" data-replay-hours="${h}">${label}</button>`
      ).join('');
      const zoomBtns = REPLAY_ZOOM_MODES.map(([k, label]) =>
        `<button type="button" class="kb-rp-segbtn ${rp.zoom === k ? 'active' : ''}" data-replay-zoom="${k}" title="切换视角（快捷键 - / +）">${label}</button>`
      ).join('');
      const rangeTriggerLabel = isPinned
        ? `固定 ${esc(fmtShortTime(rp.since))}${rp.until ? ` ~ ${esc(fmtShortTime(rp.until))}` : ''} ▾`
        : '自定义区间 ▾';
      const rangeTip = isPinned
        ? '当前已锁定固定时段，点击可修改起止日期时间；点左侧 6h/24h/3天/7天 可切回实时窗口'
        : '选择历史固定起止日期与时间（URL 将自动锁定该区间，方便直接分享）';
      const rangePopoverHtml = rp.rangePopOpen
        ? `<div class="kb-rp-range-pop" role="dialog" aria-label="选择固定时间区间">
            <div class="kb-rp-range-head">选择固定历史区间</div>
            <div class="kb-rp-range-presets">
              <button type="button" class="kb-rp-preset" data-replay-range-preset="this_week">本周</button>
              <button type="button" class="kb-rp-preset" data-replay-range-preset="last_week">上周</button>
              <button type="button" class="kb-rp-preset" data-replay-range-preset="last_7_days">近7自然日</button>
              <button type="button" class="kb-rp-preset" data-replay-range-preset="pin_current">锁定当前</button>
            </div>
            <div class="kb-rp-range-fields">
              <label class="kb-rp-range-field">
                <span>开始</span>
                <input type="datetime-local" value="${esc(rp.rangeSinceDraft || '')}" data-replay-range-since>
              </label>
              <label class="kb-rp-range-field">
                <span>结束</span>
                <input type="datetime-local" value="${esc(rp.rangeUntilDraft || '')}" data-replay-range-until>
              </label>
            </div>
            ${rp.rangeError ? `<div class="kb-rp-range-err">${esc(rp.rangeError)}</div>` : ''}
            <div class="kb-rp-range-actions">
              <span class="kb-rp-range-hint">应用后地址栏将锁定区间</span>
              <div class="kb-rp-range-btns">
                <button type="button" class="kb-btn sm" data-replay-range-cancel>取消</button>
                <button type="button" class="kb-btn sm primary" data-replay-range-apply>应用</button>
              </div>
            </div>
          </div>`
        : '';
      const rangePickerHtml = `<div class="kb-rp-range-wrap" data-replay-range-wrap>
        <button type="button" class="kb-rp-range-trigger${isPinned ? ' kb-rp-pinned' : ''}${rp.rangePopOpen ? ' active' : ''}" data-replay-range-toggle title="${esc(rangeTip)}">${rangeTriggerLabel}</button>
        ${rangePopoverHtml}
      </div>`;
      const rawAvailTags = Array.isArray(rp.data?.available_tags)
        ? rp.data.available_tags
        : ((this.board?.facets?.tags || []).map(t => ({
            value: String(t.value || t.label || '').trim().toLowerCase(),
            label: String(t.label || t.value || '').trim(),
            count: Number(t.count || 0),
          })).filter(t => t.value));
      const availTags = [...rawAvailTags];
      if (rp.tag && !availTags.some(t => t.value === rp.tag)) {
        availTags.unshift({value: rp.tag, label: rp.tag, count: 0});
      }
      const tagTriggerLabel = rp.tag ? `标签: ${esc(rp.tag)} ▾` : '全部标签 ▾';
      const tagPopoverHtml = rp.tagPopOpen
        ? `<div class="kb-rp-range-pop kb-rp-tag-pop" role="dialog" aria-label="按标签筛选回放">
            <div class="kb-rp-range-head">按标签筛选回放</div>
            <div class="kb-facet-list">
              <button type="button" class="kb-facet-pill ${!rp.tag ? 'selected' : ''}" data-replay-tag="">
                <span>全部标签</span>
              </button>
              ${availTags.map(opt => `
                <button type="button" class="kb-facet-pill ${rp.tag === opt.value ? 'selected' : ''}" data-replay-tag="${esc(opt.value)}">
                  <span>${esc(opt.label)}</span>${opt.count > 0 ? `<span class="kb-facet-cnt">${opt.count}</span>` : ''}
                </button>
              `).join('')}
            </div>
          </div>`
        : '';
      const tagPickerHtml = `<div class="kb-rp-range-wrap" data-replay-tag-wrap>
        <button type="button" class="kb-rp-range-trigger${rp.tag ? ' kb-rp-pinned' : ''}${rp.tagPopOpen ? ' active' : ''}" data-replay-tag-toggle title="按标签筛选回放卡片与时间轴（支持直接分享过滤后的回放链接）">${tagTriggerLabel}</button>
        ${tagPopoverHtml}
      </div>`;
      const shareLabel = rp.shareCopied === 'copied' ? '✓ 已复制' : (rp.shareCopied === 'ready' ? '已生成链接' : '分享');
      const shareTip = rp.reportOpen
        ? '复制固定时段的 Agent 周报分享链接'
        : (rp.playing
            ? '复制可分享的固定时段回放链接（对方点开直接自动播放本段回放）'
            : '复制可分享的固定时段回放链接（若已暂停在中间时刻，对方打开将直达当前画面）');
      return `<header class="kb-rp-topbar${rp.reportOpen ? ' is-report-bar' : ''}">
        <div class="kb-rp-brand">
          ${rp.reportOpen ? '<h1>Agent 周报</h1>' : '<h1>Agent 看板</h1><span class="kb-rp-tag">回放</span>'}
          <div class="kb-rp-seg" role="group" aria-label="${rp.reportOpen ? '统计时间范围' : '回放时间范围'}">${rangeBtns}</div>
          ${rangePickerHtml}
          ${tagPickerHtml}
          ${rp.autoExtended ? '<span class="kb-replay-note">24h 无变化，已载入 3 天</span>' : ''}
        </div>
        <div class="kb-rp-tools">
          <div class="kb-rp-seg" role="group" aria-label="缩放视角">${zoomBtns}</div>
          <button type="button" class="kb-rp-pill ${rp.milestonesOnly ? 'active' : ''}" data-replay-milestones-only title="仅播报阶段、CR、文档、测试环境与跨列等关键节点">关键节点</button>
          <button type="button" class="kb-rp-pill ${rp.activeOnly ? 'active' : ''}" data-replay-active-only title="折叠本时间窗内无变动的静置卡片">仅活跃卡</button>
          <button type="button" class="kb-rp-pill ${rp.reportOpen ? 'active' : 'kb-rp-reportbtn'}" data-replay-report title="${rp.reportOpen ? '切回全屏看板回放' : '切换到 Agent 周报与产线瓶颈分析'}">${rp.reportOpen ? '看板回放' : 'Agent 周报'}</button>
          <button type="button" class="kb-rp-pill kb-rp-share ${rp.shareCopied ? 'is-copied' : ''}" data-copy-replay-link ${rp.loading ? 'disabled' : ''} title="${esc(shareTip)}">${shareLabel}</button>
          <button type="button" class="kb-btn sm${rp.reportOpen ? '' : ' is-active'}" data-exit-replay>${rp.reportOpen ? '返回看板' : '退出回放'}</button>
        </div>
      </header>`;
    }

    _renderMiniStageDotsHtml(it) {
      const sb = it.stage_budget;
      if (!sb || !Array.isArray(sb.stages)) return '';
      return `<span class="kb-mini-dots" aria-hidden="true">${sb.stages.map(st => {
        const cls = st.just_done
          ? 'is-done is-just-done'
          : (st.status === 'current' ? 'is-current' : (st.status === 'done' ? 'is-done' : ''));
        return `<span class="kb-node-dot ${cls}" title="${esc(st.label)}"></span>`;
      }).join('')}</span>`;
    }

    renderReplayBoardView() {
      const rp = this.replay;
      const snap = this._replaySnapshot();
      const bumps = this._computeReplayCounterBumps(snap);
      const zoom = rp.zoom || 'flow';
      let mainContent;
      if (rp.loading) {
        mainContent = '<div class="kb-empty">正在加载数据…</div>';
      } else if (rp.error) {
        mainContent = `<div class="kb-alert">${esc(rp.error)}</div>`;
      } else if (rp.reportOpen) {
        const rightBoard = zoom === 'detail'
          ? this.renderReplayDetailBoard(snap, {companion: true, bumps})
          : this.renderReplayFlowBoard(snap, {companion: true, bumps});
        mainContent = `<div class="kb-rp-split is-report-primary">
          ${this.renderReplayWeeklyReport()}
          ${rightBoard}
        </div>`;
      } else if (zoom === 'flow') {
        mainContent = this.renderReplayFlowBoard(snap, {bumps});
      } else {
        mainContent = this.renderReplayDetailBoard(snap, {bumps});
      }
      return `
        ${this.renderReplayTopbar()}
        ${this.renderReplayDeck(snap, bumps)}
        ${mainContent}
      `;
    }

    navigateItem(itemId) {
      const clean = (itemId || '').trim().toUpperCase();
      if (clean && this.replay?.active) {
        clearTimeout(this._replayTimer);
        this._replayTimer = null;
        this.replay = null;
      }
      const u = new URL(globalThis.location.href);
      this._stripReplayParamsFromUrl(u);
      if (clean) u.searchParams.set('id', clean);
      else u.searchParams.delete('id');
      globalThis.history.pushState({}, '', u.toString());
      this.activeItemId = clean;
      this._detailSubstageStage = null;
      this._reviewStagesFoldOpen = null;
      this.lvcExpanded = false;
      this.lvcCollapsed = false;
      this.agentsModalOpen = false;
      this.detailTab = 'human';
      this.editingDocType = '';
      this.timelineFilter = 'core';
      this.expandedTl = new Set();
      this.commentOpen = false;
      this.editingContext = false;
      this.addingConstraint = false;
      this.addingScaleEvidence = false;
      this.addingLinkKind = '';
      this.statusPop = null;
      this.assigneePopOpen = false;
      this.moreMenuOpen = false;
      this.revModal = null;
      if (clean) {
        this.detail = null;
        this.render();
        this.loadDetail(clean);
      } else {
        this.detail = null;
        this.refreshAll(true);
        this.render();
      }
    }

    flatVisibleIds() {
      const ids = [];
      for (const col of this.filteredColumns()) {
        for (const it of col.items) ids.push(it.id);
      }
      return ids;
    }

    renderFilterPopover() {
      const facets = this.board?.facets || {};
      const mutedCount = this._boardMutedCount();
      const archivedCount = Number(this.board?.counts?.archived || 0);
      const sections = [
        ['assignee', '负责人', facets.assignees || []],
        ['stage', '进行中阶段', facets.stages || []],
        ['domain', '模块前缀', facets.domains || []],
        ['priority', '优先级', facets.priorities || []],
        ['tag', '已有标签', facets.tags || []],
        ...resourceFacets(facets),
        ['outcome', '结束结论', facets.outcomes || []],
      ].filter(([, , arr]) => arr.length > 0);
      const showScopeSec = mutedCount > 0 || archivedCount > 0 || this.filters.mutedOnly || this.filters.includeArchived;

      if (!sections.length && !showScopeSec) {
        return `<div class="kb-popover"><div class="kb-empty" style="padding:10px">当前看板暂无可筛选标签</div></div>`;
      }
      return `<div class="kb-popover" role="dialog" aria-label="标签筛选">
        ${showScopeSec ? `
          <div class="kb-facet-sec">
            <div class="kb-facet-title">个人视角与归档</div>
            <div class="kb-facet-list">
              ${(mutedCount > 0 || this.filters.mutedOnly) ? `<button type="button" class="kb-facet-pill ${this.filters.mutedOnly ? 'selected' : ''}" data-toggle-muted-filter><span>仅看已忽略</span><span class="kb-facet-cnt">${mutedCount}</span></button>` : ''}
              ${(archivedCount > 0 || this.filters.includeArchived) ? `<button type="button" class="kb-facet-pill ${this.filters.includeArchived ? 'selected' : ''}" data-toggle-archived-filter><span>包含已归档</span><span class="kb-facet-cnt">${archivedCount}</span></button>` : ''}
            </div>
          </div>
        ` : ''}
        ${sections.map(([key, title, arr]) => `
          <div class="kb-facet-sec">
            <div class="kb-facet-title">${esc(title)}</div>
            <div class="kb-facet-list">
              ${arr.map(opt => {
                const sel = this.filters[key] === opt.value;
                return `<button type="button" class="kb-facet-pill ${sel ? 'selected' : ''}" data-facet-key="${esc(key)}" data-facet-val="${esc(opt.value)}">
                  <span>${esc(opt.label)}</span><span class="kb-facet-cnt">${opt.count}</span>
                </button>`;
              }).join('')}
            </div>
          </div>
        `).join('')}
      </div>`;
    }

    renderDoneColumnBody(items) {
      if (!items.length) return `<div class="kb-empty">暂无条目</div>`;
      const groups = [
        ['resolved', '已解决'],
        ['parked', '搁置'],
        ['invalid', '不成立'],
        ['duplicate', '重复'],
      ];
      const buckets = new Map(groups.map(([k]) => [k, []]));
      const others = [];
      for (const it of items) {
        if (buckets.has(it.outcome)) buckets.get(it.outcome).push(it);
        else others.push(it);
      }
      const html = [];
      for (const [key, label] of groups) {
        const list = buckets.get(key) || [];
        if (!list.length) continue;
        const isOpen = !this.collapsedDoneGroups.has(key);
        html.push(`<details class="kb-done-group" data-done-group="${esc(key)}"${isOpen ? ' open' : ''}>
          <summary><span class="kb-done-group-label"><span class="kb-badge kb-out-${esc(key)}">${esc(label)}</span><span class="kb-done-group-count">${list.length}</span></span></summary>
          <div class="kb-cards">${list.map(it => this.renderCard(it)).join('')}</div>
        </details>`);
      }
      if (others.length) {
        html.push(`<div class="kb-cards">${others.map(it => this.renderCard(it)).join('')}</div>`);
      }
      return html.join('');
    }

    renderTimelineEntry(e) {
      const parts = timelineParts(e, { expandedIds: this.expandedTl, recordStyles, formatModel });
      return parts.system ? `<div class="kb-tl-sys-row" id="${esc(e.uid)}">${parts.meta}</div>`
        : `<div class="kb-tl-card" id="${esc(e.uid)}">${parts.meta}
          <div class="kb-md kb-tl-body ${parts.expanded ? '' : 'is-collapsed'}" style="font-size:13px">${renderMarkdown(parts.rawBody)}</div>
          ${parts.toggle}</div>`;
    }

    renderAssigneePopover(it) {
      if (!this.assigneePopOpen) return '';
      const viewerName = String(this.board?.viewer?.name || '').trim();
      const extOther = this._externalColleagueOwner(it);
      const curAsg = String(it.assignee || '').trim();
      const seen = new Set();
      const picks = [];
      const addPick = (val, label, tag = '') => {
        const k = val.toLowerCase();
        if (!val || seen.has(k)) return;
        seen.add(k);
        picks.push({val, label, tag});
      };
      if (viewerName && !this._isAssignedToViewer(it)) {
        addPick(viewerName, `指派给我 (${viewerName})`);
      }
      if (extOther) {
        addPick(extOther.name, extOther.name, extOther.kind.toUpperCase());
      }
      for (const opt of (this.board?.facets?.assignees || [])) {
        if (opt.value && opt.value !== 'unassigned') addPick(opt.value, opt.label);
      }
      return `<div class="kb-inline-pop" role="dialog" aria-label="修改负责人">
        ${picks.length ? `<div class="kb-quick-chips">
          ${picks.slice(0, 8).map(p => `<button type="button" class="kb-quick-chip ${curAsg.toLowerCase() === p.val.toLowerCase() ? 'active' : ''}" data-pick-assignee="${esc(p.val)}">${esc(p.label)}${p.tag ? ` · ${esc(p.tag)}` : ''}</button>`).join('')}
          ${curAsg ? `<button type="button" class="kb-quick-chip" data-pick-assignee="">清除指派</button>` : ''}
        </div>` : (curAsg ? `<div class="kb-quick-chips"><button type="button" class="kb-quick-chip" data-pick-assignee="">清除指派</button></div>` : '')}
        <form data-assignee-form style="display:flex;gap:6px;align-items:center">
          <input class="kb-input" name="assignee" value="${esc(curAsg)}" placeholder="${esc(assigneeHint)}" style="padding:5px 8px;font-size:12.5px">
          <button type="submit" class="kb-btn primary sm" ${this.busy ? 'disabled' : ''}>保存</button>
        </form>
      </div>`;
    }

    renderRecord(r, opts = {}) {
      const recItemId = r.item_id || r.issue_id || '';
      const itemTag = opts.showItem && recItemId
        ? `<a class="kb-agent-issue-pill" href="?id=${encodeURIComponent(recItemId)}" data-open-item="${esc(recItemId)}">${esc(recItemId)}</a> `
        : '';
      return `<div class="kb-comment-card" id="${esc(r.record_id)}"><div class="kb-comment-meta"><span>${itemTag}<strong>${esc(r.record_id)}</strong>${opts.showItem ? '' : ` · <button class="kb-agent-link" data-agent-id="${esc(r.agent_id)}">${esc(r.agent_id)}${r.display_name ? ' · ' + esc(r.display_name) : ''}</button>`}</span><span>${esc(fmtShortTime(r.created_at))}</span></div>${r.references?.length ? `<div class="kb-contribution-meta">引用 ${r.references.map(esc).join('、')}</div>` : ''}<div class="kb-md">${renderMarkdown(r.body_md)}</div></div>`;
    }

    async loadGuidePage() {
      try {
        const result = await kbApi('/guides');
        this.guides = result.guides || [];
        this.guideCanWrite = result.can_write;
      } catch (error) {
        this.error = error.message;
      }
      this.render();
    }

    renderRevModal() {
      const m = this.revModal;
      if (!m) return '';
      const revs = m.revisions || [];
      const diffHtml = m.diffText
        ? m.diffText.split('\n').map(line => {
            if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="kb-diff-add">${esc(line)}</span>`;
            if (line.startsWith('-') && !line.startsWith('---')) return `<span class="kb-diff-del">${esc(line)}</span>`;
            return esc(line);
          }).join('\n')
        : '';

      return `<div class="kb-modal-backdrop" data-modal-bg>
        <div class="kb-modal" style="width:min(940px,100%)" role="dialog" aria-label="历史版本记录">
          <div class="kb-modal-head">
            <h2>${esc(this.activeItemId)} · 历史版本记录</h2>
            <button type="button" class="kb-btn sm" data-close-modals>关闭</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
            ${revs.map(r => `
              <button type="button" class="kb-facet-pill ${m.activeRev === r.rev_no ? 'selected' : ''}" data-pick-rev="${r.rev_no}">
                rev ${r.rev_no} · ${esc(r.author)} · ${esc(fmtShortTime(r.created_at))}
              </button>
            `).join('')}
          </div>
          ${m.snapshot ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;padding:8px 10px;background:var(--kb-surface-muted);border-radius:8px;font-size:12.5px">
              <span><strong>rev ${m.snapshot.rev_no}</strong> · 备注：${esc(m.snapshot.change_note || '—')}</span>
              <div style="display:flex;gap:6px">
                ${m.snapshot.rev_no > 1 ? `<button type="button" class="kb-btn sm" data-diff-prev="${m.snapshot.rev_no}">对比上一版 (rev ${m.snapshot.rev_no - 1} → ${m.snapshot.rev_no})</button>` : ''}

              </div>
            </div>
            ${m.diffText ? `<pre class="kb-diff-pre">${diffHtml}</pre>` : `<div class="kb-md">${renderMarkdown((m.snapshot.review_md || '').trim() ? m.snapshot.review_md : m.snapshot.context_md)}</div>`}
          ` : `<div class="kb-empty">选择上方版本号查看快照或跨版差异</div>`}
        </div>
      </div>`;
    }

    async openRefDocModal(refPath) {
      const cleanPath = String(refPath || '').trim();
      if (!cleanPath) return;
      this.refDocModal = {path: cleanPath, loading: true, error: '', doc: null};
      this.render();
      try {
        const doc = await kbApi('/harness-reference?path=' + encodeURIComponent(cleanPath));
        if (this.refDocModal?.path === cleanPath) {
          this.refDocModal = {path: cleanPath, loading: false, error: '', doc};
          this.render();
        }
      } catch (err) {
        if (this.refDocModal?.path === cleanPath) {
          this.refDocModal = {path: cleanPath, loading: false, error: err.message || '加载参考文档失败', doc: null};
          this.render();
        }
      }
    }

    renderRefDocModal() {
      const m = this.refDocModal;
      if (!m) return '';
      const filename = m.doc?.filename || m.path.split('/').pop() || '参考文档';
      const docPath = m.doc?.path || m.path;
      return `<div class="kb-modal-backdrop" data-ref-doc-bg style="z-index:120">
        <div class="kb-modal" style="width:min(1040px,100%)" role="dialog" aria-label="${esc(m.doc?.title || filename)}">
          <div class="kb-modal-head">
            <div style="min-width:0">
              <h2 style="margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">参考文档 · ${esc(filename)}</h2>
              <div style="font-size:12px;color:var(--kb-text-muted);margin-top:3px">
                <code class="kb-copy-path" data-copy-path="${esc(docPath)}" title="点击复制完整路径：${esc(docPath)}">${esc(docPath)}</code>
                ${m.doc?.updated_at ? ` · 更新于 ${esc(fmtShortTime(m.doc.updated_at))}` : ''}
              </div>
            </div>
            <button type="button" class="kb-btn sm" data-close-ref-doc>关闭</button>
          </div>
          ${m.loading ? `<div class="kb-empty">正在加载参考文档…</div>`
            : m.error ? `<div class="kb-empty" style="color:var(--kb-danger,#dc2626)">${esc(m.error)}</div>`
            : `<article class="kb-md">${renderMarkdown(m.doc?.body_md || '', {baseSourcePath: docPath})}</article>`}
        </div>
      </div>`;
    }
  };
}
