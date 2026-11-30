import { REPLAY_SPEEDS, REPLAY_TIME_MODES, REPLAY_ZOOM_MODES } from './replay-element.mjs';
import { createReplayView } from './replay-view.mjs';
import { fmtShortTime, renderBeeRoleBadge } from './card-bees.mjs';
import { agentModelShort, providerLabel, providerIconSvg, beeBadgeAvatar, beeStatusBadge, shortWorktree } from './agent-bee.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const REPLAY_HOUR_OPTIONS = [[6, '6h'], [24, '24h'], [72, '3天'], [168, '7天']];

/** Browser interactions for an embedded board, using its host transport and Markdown renderer. */
export function createKanbanBoardElement({ kbApi, renderMarkdown, replayWorkflow, viewHeaders = () => undefined, formatModel = agentModelShort, resourceFacets = () => [], renderBeeResourceBadges = () => '', guide, recordStyles = {}, assigneeHint = '输入负责人（留空清除）' }) {
  return class KanbanBoardElement extends createReplayView(kbApi, replayWorkflow) {
    renderAgentsModal() {
      if (!this.agentsModalOpen) return '';
      const a = this.selectedAgent;
      return `<div class="kb-modal-backdrop"><div class="kb-modal" role="dialog" aria-label="Agent 贡献" style="width:min(880px,100%)"><div class="kb-modal-head"><h2>${a ? esc(a.agent_id) : 'Agents'}</h2><div style="display:flex;gap:6px">${a ? '<button class="kb-btn sm" data-open-agents>返回列表</button>' : ''}<button class="kb-btn sm" data-close-agents>关闭</button></div></div>
        ${a ? (() => {
          const mdl = formatModel(a);
          const effRole = a.alive !== false ? (a.role || (a.active_issues || [])[0]?.role || 'author') : 'author';
          const roleTag = renderBeeRoleBadge(effRole);
          const resTags = renderBeeResourceBadges(a.active_resources);
          return `<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">${beeBadgeAvatar(a.bee_color, a.mode === 'working' ? 'working' : 'resting', a.provider)}<div><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong>${esc(a.display_name || a.agent_id)}</strong>${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}${roleTag}${resTags}${a.alive ? beeStatusBadge(a.mode === 'resting' ? 'resting' : 'working') : '<span class="kb-badge kb-prio-low">历史推进</span>'}</div><div style="font-size:12.5px;color:var(--kb-text-secondary);margin-top:2px">${esc(providerLabel(a.provider))}${a.model ? ` (${esc(a.model)})` : ''} · ${esc(a.owner)}${a.alive && a.focus ? ` · ${esc(a.focus)}` : ''}</div></div></div>
          <div class="kb-coord-row" style="margin-bottom:8px">
            ${a.provider_session_id ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.provider_session_id)}" title="点击复制原生 session_id">session_id: ${esc(a.provider_session_id)}</button>` : ''}
            ${a.worktree ? `<button type="button" class="kb-coord-chip" data-copy-text="${esc(a.worktree)}" title="点击复制 worktree 路径">worktree: ${esc(a.worktree)}</button>` : ''}
          </div>
          <p style="font-size:12.5px;color:var(--kb-text-secondary)">最近追加：${esc(fmtShortTime(a.last_contribution_at)) || '—'} · ${a.record_count} 条记录</p><p>${(a.issue_ids || []).map(id => `<a class="kb-link" href="?id=${encodeURIComponent(id)}" data-open-item="${esc(id)}">${esc(id)}</a>`).join(' · ')}</p>${(a.records || []).map(r => this.renderRecord(r)).join('')}`;
        })() :
        `<div class="kb-agent-directory">${(this.agents || []).map(v => {
          const mdl = formatModel(v);
          const effRole = v.alive !== false ? (v.role || (v.active_issues || [])[0]?.role || 'author') : 'author';
          const roleTag = renderBeeRoleBadge(effRole);
          const resTags = renderBeeResourceBadges(v.active_resources, {useButton: true});
          return `<button class="kb-agent-row" data-agent-id="${esc(v.agent_id)}"><div style="display:flex;align-items:center;gap:10px">${beeBadgeAvatar(v.bee_color, v.mode === 'working' ? 'working' : 'resting', v.provider)}<div style="min-width:0;flex:1"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong>${esc(v.agent_id)}${v.display_name ? ' · ' + esc(v.display_name) : ''}</strong>${mdl ? `<span class="kb-bee-model">${esc(mdl)}</span>` : ''}${roleTag}${resTags}${v.alive ? beeStatusBadge(v.mode === 'resting' ? 'resting' : 'working') : '<span class="kb-badge kb-prio-low">历史推进</span>'}</div><div style="font-size:12px;color:var(--kb-text-secondary);margin-top:2px">${esc(providerLabel(v.provider))}${v.worktree ? ` · ${esc(shortWorktree(v.worktree))}` : ''}${v.alive && v.focus ? ' · ' + esc(v.focus) : ''}</div><div style="font-size:11.5px;color:var(--kb-text-muted);margin-top:1px">${v.record_count} 条记录 · 最近追加 ${esc(fmtShortTime(v.last_contribution_at)) || '—'}</div></div></div></button>`;
        }).join('') || '<p>暂无登记的 Agent</p>'}</div>${this.agentsNext ? `<button class="kb-btn" data-more-agents="${esc(this.agentsNext)}">更多 Agents</button>` : ''}`}
      </div></div>`;
    }

    get selectedGuideSlug() {
      return this.guides?.find(guide => guide.slug === location.hash.slice(1))?.slug || this.guides?.[0]?.slug;
    }

    renderGuidePage() {
      if (!guide) return '';
      const guides = this.guides || [];
      const active = guides.find(g => g.slug === this.selectedGuideSlug);
      const ownerTag = active?.owner ? `@${active.owner}` : '@default';
      return `<main class="kb-guide">
        <header class="kb-guide-header"><a href="${esc(guide.boardUrl())}">Agent 看板</a><span aria-hidden="true">/</span><h1>研发规范</h1></header>
        <div class="kb-guide-layout">
          <nav aria-label="规范目录"><h2>目录</h2>${guides.map(guide => `
            <a href="${esc(guide.pageUrl())}#${encodeURIComponent(guide.slug)}" data-select-guide="${esc(guide.slug)}"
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
              <span>CLI <code>${esc(guide.cli)} ${esc(active.slug)}</code></span>
            </footer>
          `}
          </section>
        </div></main>`;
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

    async refreshAll(quiet = false) {
      try {
        const q = this.filters.includeArchived ? '?include_archived=1' : '';
        const viewHdr = quiet ? viewHeaders('poll') : undefined;
        const board = await kbApi(`/board${q}`, {headers: viewHdr});
        this._ingestLiveMilestones(board, {isInitial: !this._liveBoardBootstrapped});
        this._liveBoardBootstrapped = true;
        this.board = board;
        if (this.activeItemId) {
          this.detail = await kbApi(`/items/${encodeURIComponent(this.activeItemId)}`, {headers: viewHdr});
        }
        if (!quiet) this.error = '';
        this.render();
      } catch (e) {
        if (!quiet) {
          this.error = e.message;
          this.render();
        }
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

    _renderReplayPulseWaveform(events) {
      const bucketCount = 48;
      const buckets = Array.from({length: bucketCount}, () => ({count: 0, priority: 0, tone: 'updated'}));
      const {sinceMs, spanMs} = this._replayWindowBounds();
      const onlyMs = Boolean(this.replay?.milestonesOnly);
      const kindWeight = {
        moved: [5, 'moved'], stage: [4, 'stage'], cr: [4, 'cr'],
        doc: [3, 'doc'], resource: [3, 'resource'], review: [3, 'review'],
        evidence: [2, 'evidence'], created: [2, 'created'], locked: [2, 'locked'],
      };
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i];
        if (onlyMs && !this._isReplayMilestone(ev)) continue;
        const evMs = this._parseReplayMs(ev.ts);
        const bIdx = evMs != null
          ? Math.min(bucketCount - 1, Math.max(0, Math.floor(((evMs - sinceMs) / spanMs) * bucketCount)))
          : Math.min(bucketCount - 1, Math.floor((i / Math.max(1, events.length)) * bucketCount));
        const b = buckets[bIdx];
        b.count += 1;
        const [w, tone] = kindWeight[ev.kind] || [1, 'updated'];
        if (w >= b.priority) {
          b.priority = w;
          b.tone = tone;
        }
      }
      const maxCount = Math.max(1, ...buckets.map(b => b.count));
      return `<div class="kb-wave-bars" aria-hidden="true">${buckets.map(b => {
        if (!b.count) return `<span class="kb-wb is-empty"></span>`;
        const h = Math.max(20, Math.round((b.count / maxCount) * 100));
        return `<span class="kb-wb kb-ev-${esc(b.tone)}" style="height:${h}%"></span>`;
      }).join('')}</div>`;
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
      if (e.source === 'event') {
        return `<div class="kb-tl-sys-row" id="${esc(e.uid)}">
          <span><strong>${esc(e.author)}</strong> · ${esc(e.body_md)}</span>
          <span style="white-space:nowrap;color:var(--kb-text-muted)">${esc(fmtShortTime(e.created_at))}</span>
        </div>`;
      }
      const rawBody = String(e.body_md || '').trim();
      const lineCount = rawBody ? rawBody.split('\n').length : 0;
      const isLong = rawBody.length > 280 || lineCount > 6;
      const expanded = !isLong || this.expandedTl.has(e.uid);
      let kindCls = 'kb-prio-medium';
      if (e.kind === 'evidence') kindCls = 'kb-link-ok';
      else if (e.kind === 'review') kindCls = 'kb-link-open';
      else if (Object.hasOwn(recordStyles, e.kind)) kindCls = esc(recordStyles[e.kind]);
      else if (e.kind === 'correction' || e.kind === 'constraint') kindCls = 'kb-constraint-pill';

      let verdictBadge = '';
      if (e.category === 'review') {
        if (/^(\*\*PASS|PASS\b)/i.test(rawBody)) verdictBadge = `<span class="kb-badge kb-out-resolved">复审通过</span>`;
        else if (/^(\*\*REJECT|REJECT\b)/i.test(rawBody)) verdictBadge = `<span class="kb-badge kb-link-err">待修改</span>`;
      }

      const tlProvIcon = e.provider ? `<span class="kb-inline-provider-icon" title="${esc(providerLabel(e.provider))}">${providerIconSvg(e.provider, 12)}</span>` : '';
      const tlMdl = formatModel(e);
      const tlMdlHtml = tlMdl ? `<span class="kb-bee-model">${esc(tlMdl)}</span>` : '';
      const authorHtml = e.agent_id
        ? `<button type="button" class="kb-agent-link" data-agent-id="${esc(e.agent_id)}" style="display:inline-flex;align-items:center;gap:4px">${tlProvIcon}<strong>${esc(e.author)}</strong>${tlMdlHtml}</button>`
        : `<strong>${esc(e.author)}</strong>`;
      const uidTag = e.source === 'record' ? `<span class="kb-mono" style="color:var(--kb-text-muted)">${esc(e.uid)}</span>` : '';
      const unsummarizedTag = e.is_unsummarized ? `<span class="kb-badge kb-stalled-pill" title="该记录尚未合并进上方当前说明">最新</span>` : '';
      const refsHtml = (e.references && e.references.length)
        ? `<span style="color:var(--kb-text-muted)">引用 ${e.references.map(esc).join('、')}</span>`
        : '';

      return `<div class="kb-tl-card" id="${esc(e.uid)}">
        <div class="kb-comment-meta">
          <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="kb-badge ${kindCls}">${esc(e.kind_label || '记录')}</span>
            ${verdictBadge}${unsummarizedTag}
            ${authorHtml}
            ${uidTag}
            ${refsHtml}
          </span>
          <span style="white-space:nowrap">${esc(fmtShortTime(e.created_at))}</span>
        </div>
        <div class="kb-md kb-tl-body ${expanded ? '' : 'is-collapsed'}" style="font-size:13px">${renderMarkdown(rawBody)}</div>
        ${isLong ? `<button type="button" class="kb-tl-expand" data-toggle-tl="${esc(e.uid)}">${expanded ? '收起' : `展开全文 (${lineCount} 行)`}</button>` : ''}
      </div>`;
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

    renderRecord(r) {
      return `<div class="kb-comment-card" id="${esc(r.record_id)}"><div class="kb-comment-meta"><span><strong>${esc(r.record_id)}</strong> · <button class="kb-agent-link" data-agent-id="${esc(r.agent_id)}">${esc(r.agent_id)}${r.display_name ? ' · ' + esc(r.display_name) : ''}</button></span><span>${esc(fmtShortTime(r.created_at))}</span></div>${r.references?.length ? `<div class="kb-contribution-meta">引用 ${r.references.map(esc).join('、')}</div>` : ''}<div class="kb-md">${renderMarkdown(r.body_md)}</div></div>`;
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
