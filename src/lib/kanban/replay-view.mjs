import { replayFlowBoard, replayPipeCard } from './replay-stations.mjs';
import { replayTransport } from './replay-transport.mjs';
import { KanbanReplayElement, fmtReplayClock, REPLAY_SPEEDS, REPLAY_TIME_MODES } from './replay-element.mjs';
import { agentShortName, beeSvg, honeyPotSvg, humanIconSvg } from './agent-bee.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// Replay applies source facts in event order. The host supplies its stage catalog and actor presentation.
export function createReplayView(kbApi, {
  stages: workflowStages = [], stageLabels = {}, stageSteps = {}, refineSteps: refineFlow = [],
  columnLabels = {}, outcomeLabels = {},
  columns: boardColumns = [], stations = [], stationIndex = Object.fromEntries(stations.map((s, i) => [s.key, i])), kindLabels = {}, formatTitleText = esc, humanAvatarHtml = () => humanIconSvg(14),
  formatResourcePillLabel = r => String(r.label || r.resource_id || ''), formatResourcePillTitle = formatResourcePillLabel,
  substepsFor = () => null, formatRibbonTitle = String, highPriority,
  formatAgentName = agentShortName, humanFields = () => ({}),
} = {}, Playback = KanbanReplayElement) {
  const stageOrder = workflowStages.map(([key]) => key);
  const firstStage = stageOrder[0] || '';
  return class KanbanReplayView extends Playback {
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
    async _copyWeeklyReportMd() {
      const rp = this.replay;
      const md = rp?.lastReportMd || '';
      if (!rp?.active || !md) return;
      let copied = false;
      try {
        if (globalThis.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(md);
          copied = true;
        }
      } catch {}
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = md;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      rp.reportCopied = copied ? 'copied' : 'ready';
      clearTimeout(this._reportCopyTimer);
      this.render();
      this._reportCopyTimer = setTimeout(() => {
        if (this.replay) {
          this.replay.reportCopied = '';
          this.render();
        }
      }, 2400);
    }

    _replayShortFocus(text) {
      const s = String(text || '').replace(/\s+/g, ' ').trim();
      return s.length > 48 ? `${s.slice(0, 47)}…` : s;
    }

    _replayBadgeLabel(ev) {
      if (ev.pop?.title) return ev.pop.title;
      if (ev.kind === 'created') return '+ 新建条目';
      if (ev.kind === 'moved') {
        const from = columnLabels[ev.from_column] || ev.from_column || '—';
        const to = columnLabels[ev.to_column] || ev.to_column || '—';
        return `${from} → ${to}`;
      }
      if (ev.kind === 'stage') {
        const from = stageLabels[ev.from_stage] || '';
        const to = stageLabels[ev.to_stage] || '阶段推进';
        return from ? `完成${from}` : to;
      }
      if (ev.kind === 'locked') return ev.patch?.cr_locked?.to ? '锁定 CR' : '解除锁定';
      return kindLabels[ev.kind] || '更新';
    }

    _focusReplayCard(itemId) {
      const id = String(itemId || '').trim().toUpperCase();
      if (!id || !this.replay?.active) return;
      const rp = this.replay;
      rp.focusedItemId = id;
      if (rp.activeOnly) {
        for (const st of stations) rp.expandedIdleCols.add(st.key);
        for (const col of boardColumns) rp.expandedIdleCols.add(col.key);
      }
      // If card hasn't been created yet at current replay frame, jump right-side reference to its latest event cleanly.
      const curSnap = this._replaySnapshot();
      const existsNow = (curSnap.items || []).some(it => it.id === id);
      if (!existsNow) {
        const events = this._replayEvents();
        let lastIdx = -1;
        for (let i = events.length - 1; i >= 0; i -= 1) {
          if (events[i]?.item_id === id) { lastIdx = i; break; }
        }
        if (lastIdx >= 0) {
          rp.playing = false;
          clearTimeout(this._replayTimer);
          this._replayTimer = null;
          rp.frame = lastIdx + 1;
          rp.clockMs = this._parseReplayMs(events[lastIdx].ts) ?? rp.clockMs;
          rp.skipNote = '';
          rp._warping = false;
        }
      }
      this.render();
      const card = this.shadowRoot?.querySelector(`[data-open-item="${CSS.escape(id)}"]`);
      if (!card) return;
      const bay = card.closest('.kb-st-cards, .kb-cards');
      if (bay && bay.scrollHeight > bay.clientHeight + 4) {
        const targetTop = Math.max(0, card.offsetTop - bay.offsetTop - 4);
        bay.scrollTop = targetTop;
      } else if (!this.replay.reportOpen) {
        card.scrollIntoView({behavior: 'smooth', block: 'nearest', inline: 'center'});
      }
      card.classList.remove('kb-replay-pulse-once');
      void card.offsetWidth;
      card.classList.add('kb-replay-pulse-once');
    }

    renderReplayCompanionPanel(snap, {bumps = null, stageHtml = ''} = {}) {
      const d = bumps?.deltas || {};
      const activeBees = snap?.activeBeeCount || 0;
      const c = snap?.counters || {};
      return `<aside class="kb-rp-companion" aria-label="看板状态回放">
        <div class="kb-rp-comp-head">
          <span class="kb-rp-comp-title">看板状态回放</span>
          <div class="kb-comp-kpis">
            <span class="kb-comp-kpi${d.bees ? ' is-bump is-bump-honey' : ''}" title="当前活跃 Agent">${beeSvg(0, activeBees ? 'working' : 'resting')}<span>Agent</span><strong class="kb-rc-num">${activeBees}</strong>${d.bees ? `<em class="kb-bump-delta">+${d.bees}</em>` : ''}</span>
            <span class="kb-comp-kpi is-rev${d.to_review ? ' is-bump is-bump-rev' : ''}" title="累计送审（待人工评审）"><span class="kb-rc-rev-ico">${humanIconSvg(13)}</span><span>送审</span><strong class="kb-rc-num">${c.to_review || 0}</strong>${d.to_review ? `<em class="kb-bump-delta">+${d.to_review}</em>` : ''}</span>
            <span class="kb-comp-kpi is-honey${d.resolved ? ' is-bump is-bump-honey' : ''}" title="已解决产出">${honeyPotSvg(13)}<span>产出</span><strong class="kb-rc-num">${c.resolved || 0}</strong>${d.resolved ? `<em class="kb-bump-delta">+${d.resolved}</em>` : ''}</span>
          </div>
        </div>
        ${stageHtml}
      </aside>`;
    }

    renderReplayDetailBoard(snap, {companion = false, bumps = null} = {}) {
      const rp = this.replay;
      const zoom = rp.zoom || 'detail';
      const focusedId = rp.focusedItemId || '';
      const columns = {backlog: [], doing: [], review: [], done: []};
      for (const it of snap.items) {
        (columns[it.column] || columns.backlog).push(it);
      }
      for (const key of Object.keys(columns)) {
        const doneOutcomeRank = it => (key === 'done' && it.outcome && it.outcome !== 'resolved') ? 1 : 0;
        columns[key].sort((a, b) =>
          ((a.id === focusedId ? -1 : 0) - (b.id === focusedId ? -1 : 0))
          || (a._replayFloatRank - b._replayFloatRank)
          || (doneOutcomeRank(a) - doneOutcomeRank(b))
          || (Boolean(a.is_blocked) - Boolean(b.is_blocked))
          || ((Number(b.value_score) || 0) - (Number(a.value_score) || 0))
          || String(a.id).localeCompare(String(b.id))
        );
      }
      const renderReplayItem = it => this.renderCard(it);
      const renderReplayColItems = (colKey) => {
        const list = columns[colKey] || [];
        if (!list.length) return '<div class="kb-empty">暂无条目</div>';
        const activeList = [];
        const idleList = [];
        for (const it of list) {
          if (it.id === focusedId || it._replayTouched || it._replayFloatRank <= 1) activeList.push(it);
          else idleList.push(it);
        }
        const shouldFold = Boolean(
          rp.activeOnly
          && colKey !== 'done'
          && !(rp.expandedIdleCols && rp.expandedIdleCols.has(colKey))
          && idleList.length > 4
        );
        if (!shouldFold) return list.map(renderReplayItem).join('');
        const head = activeList.length
          ? activeList.map(renderReplayItem).join('')
          : '<div class="kb-empty kb-empty-compact">本窗口内暂无活跃变动</div>';
        return `${head}<button type="button" class="kb-replay-idle-fold" data-replay-expand-idle="${esc(colKey)}">+ ${idleList.length} 张未变动卡片（点击展开）</button>`;
      };
      const colsHtml = boardColumns.map(col => {
        const list = columns[col.key] || [];
        const activeCnt = list.filter(it => it.id === focusedId || it._replayTouched || it._replayFloatRank <= 1).length;
        const isExpandedIdle = Boolean(rp.expandedIdleCols && rp.expandedIdleCols.has(col.key));
        const cntHint = (rp.activeOnly && col.key !== 'done' && !isExpandedIdle && activeCnt < list.length && (list.length - activeCnt) > 4)
          ? `${activeCnt}/${list.length}`
          : String(list.length);
        return `
        <div class="kb-col" data-column="${esc(col.key)}">
          <div class="kb-col-head">
            <span class="kb-col-name">${esc(col.label)}</span>
            <span class="kb-col-count" title="活跃 / 总数">${esc(cntHint)}</span>
          </div>
          <div class="kb-cards">${renderReplayColItems(col.key)}</div>
        </div>`;
      }).join('');
      if (companion) {
        return this.renderReplayCompanionPanel(snap, {
          bumps,
          stageHtml: `<div class="kb-replay-stage is-companion">
            <section class="kb-board is-zoom-${esc(zoom)} is-companion" aria-label="看板状态 · 卡片细节">
              ${colsHtml}
            </section>
            <svg class="kb-flow-arcs" aria-hidden="true"></svg>
          </div>`,
        });
      }
      return `<div class="kb-replay-stage">
        <div class="kb-board-scroll is-replay is-zoom-${esc(zoom)}">
          <section class="kb-board is-zoom-${esc(zoom)}" aria-label="看板回放四列视图">
            ${colsHtml}
          </section>
        </div>
        <svg class="kb-flow-arcs" aria-hidden="true"></svg>
      </div>`;
    }

    renderReplayPipeCard(it, { minimal = false } = {}) {
      return replayPipeCard(it, { minimal, focusedId: this.replay?.focusedItemId, hit: this._replayHitForItem(it.id),
        effort: this.replay?.data?.item_effort?.[it.id], formatResourcePillLabel, formatResourcePillTitle, formatAgentName,
        humanAvatarHtml, formatTitleText, substeps: substepsFor(it), formatRibbonTitle });
    }

    renderReplayFlowBoard(snap, options) {
      return replayFlowBoard(snap, { ...options, rp: this.replay, stations, highPriority, renderCard: it => this.renderReplayPipeCard(it),
        renderCompanion: (snapshot, parts) => this.renderReplayCompanionPanel(snapshot, parts) });
    }

    enrichReplay(data) { return data; }

    _replayItemStation(it) {
      if (!it) return 'backlog';
      if (it.column === 'doing') {
        return stageOrder.includes(it.stage) ? it.stage : firstStage;
      }
      if (it.column === 'review') return 'review';
      if (it.column === 'done') return 'done';
      return 'backlog';
    }

    async _loadReplay(hours, {autoExtend = false, since = '', until = '', startAt = '', startFrame = null, autoPlay = true} = {}) {
      const rp = this.replay;
      if (!rp?.active) return;
      rp.hours = hours;
      rp.since = since || '';
      rp.until = until || '';
      rp.loading = true;
      rp.error = '';
      rp.rangePopOpen = false;
      rp.tagPopOpen = false;
      rp.rangeError = '';
      rp.skipNote = '';
      rp._warping = false;
      rp.recentHits = new Map();
      rp.lastMilestoneEv = null;
      rp.pulseStations = new Set();
      rp.expandedIdleCols = new Set();
      rp._reportPrevHashes = new Map();
      rp._reportUserScrolled = false;
      rp.expandedReportGroups = new Set();
      rp.focusedItemId = '';
      rp.inspectItemId = '';
      rp._resumeAfterDetail = false;
      rp._endSnap = null;
      rp._staticReport = null;
      rp._prevBumpState = null;
      rp._counterBumps = null;
      rp.autoExtended = Boolean(autoExtend);
      this._syncReplayUrl();
      this.render();
      try {
        const spanHours = (rp.since && rp.until)
          ? Math.max(0, (Date.parse(rp.until) - Date.parse(rp.since)) / 3600_000)
          : Number(hours || 24);
        const maxEvents = spanHours >= 60 ? '5000' : '1500';
        const qs = new URLSearchParams({max_events: maxEvents});
        if (rp.since) {
          qs.set('since', rp.since);
          if (rp.until) qs.set('until', rp.until);
        } else {
          qs.set('hours', String(hours));
        }
        if (rp.tag) qs.set('tag', rp.tag);
        const rawData = await kbApi(`/replay?${qs.toString()}`);
        if (!this.replay?.active) return;
        const data = await this.enrichReplay(rawData);
        if (!this.replay?.active) return;
        const events = data?.events || [];
        const total = events.length;
        if (!rp.since && hours === 24 && total === 0 && !autoExtend) {
          await this._loadReplay(72, {autoExtend: true, autoPlay});
          return;
        }
        this.replay.data = data;
        this.replay._agentItemTimes = null;
        this.replay._endSnap = null;
        this.replay.loading = false;
        const {sinceMs, untilMs} = this._replayWindowBounds();
        let initClockMs = sinceMs;
        let initFrame = 0;
        if (startAt) {
          const atMs = this._parseReplayMs(startAt);
          if (atMs !== null) {
            initClockMs = Math.max(sinceMs, Math.min(untilMs, atMs));
            initFrame = this._replayFrameForClock(initClockMs);
          }
        } else if (startFrame !== null && Number.isFinite(Number(startFrame))) {
          initFrame = Math.max(0, Math.min(total, Math.trunc(Number(startFrame))));
          initClockMs = initFrame > 0 ? (this._parseReplayMs(events[initFrame - 1]?.ts) ?? sinceMs) : sinceMs;
        }
        this.replay.clockMs = initClockMs;
        this.replay.frame = initFrame;
        if (initFrame > 0) {
          for (let i = initFrame - 1; i >= 0; i -= 1) {
            if (!this.replay.milestonesOnly || this._isReplayMilestone(events[i])) {
              this._recordReplayBurstHits([events[i]], {replace: true});
              break;
            }
          }
        }
        this.replay.playing = Boolean(autoPlay && total > 0 && initFrame < total);
        this.render();
        this._scheduleReplay();
      } catch (err) {
        if (!this.replay?.active) return;
        this.replay.loading = false;
        this.replay.error = err.message || '回放加载失败';
        this.render();
      }
    }

    _normalizeReplayItem(it) {
      const column = columnLabels[it.column] ? it.column : 'backlog';
      it.column = column;
      it.column_label = columnLabels[column];
      const stage = String(it.stage || '');
      it.stage = stage;
      it.stage_label = stage ? (stageLabels[stage] || '') : null;
      it.outcome = it.outcome || null;
      it.outcome_label = it.outcome ? (outcomeLabels[it.outcome] || '') : null;
      const score = Number(it.value_score);
      if (Number.isFinite(score)) {
        it.value_score = score;
        it.priority = score >= 85 ? 'high' : (score >= 60 ? 'medium' : 'low');
        it.priority_label = {high: '高', medium: '中', low: '低'}[it.priority];
      }
      it.cr_locked = Boolean(it.cr_locked);
      it.archived = Boolean(it.archived);
    }

    _applyReplayEvent(map, ev) {
      if (!ev) return;
      if (ev.kind === 'created') {
        if (ev.item_snapshot) {
          const snap = {...ev.item_snapshot, active_agents: []};
          this._normalizeReplayItem(snap);
          map.set(ev.item_id, snap);
        }
        return;
      }
      const it = map.get(ev.item_id);
      if (!it) return;
      for (const [key, change] of Object.entries(ev.patch || {})) {
        if (change && typeof change === 'object' && 'to' in change) it[key] = change.to;
      }
      this._normalizeReplayItem(it);
    }

    _buildReplayStageBudget(it, stState, justDoneStage) {
      const stageIdx = stageOrder.indexOf(it.stage);
      const doneSet = stState.doneStages;
      const stages = workflowStages.map(([key, fullLabel], idx) => {
        const label = stageLabels[key] || fullLabel;
        let status = 'pending';
        if (it.column === 'doing' && key === it.stage) {
          status = 'current';
        } else if (doneSet.has(key)) {
          status = 'done';
        } else if (it.column === 'doing' && stageIdx > idx) {
          status = 'done';
        } else if ((it.column === 'review' || (it.column === 'done' && it.outcome === 'resolved')) && (stageIdx < 0 || idx <= stageIdx)) {
          status = 'done';
        }
        return {
          index: idx + 1,
          key,
          label,
          status,
          turns: null,
          budget_turns: null,
          tokens: null,
          progress: null,
          rewinds: stState.stageRewinds.get(key) || 0,
          exceeded: false,
          just_done: key === justDoneStage,
          ...(stageSteps[key]?.length ? { substeps: stageSteps[key].map(step => ({
            ...step, status: (stState.steps.get(key)?.get(step.key) || stState.refineSteps[step.key])?.status || 'pending',
            note: (stState.steps.get(key)?.get(step.key) || stState.refineSteps[step.key])?.note || '',
          })) } : {}),
        };
      });
      const doneCount = stages.filter(s => s.status === 'done').length;
      const refineMap = stState.refineSteps || {};
      const refineSteps = refineFlow.map(([rk, rLabel], idx) => {
        const entry = refineMap[rk];
        return {
          index: idx + 1,
          key: rk,
          label: rLabel,
          status: entry?.status || 'pending',
          note: entry?.note || '',
        };
      });
      const hasAnyRefine = refineSteps.some(s => s.status && s.status !== 'pending');
      const allRefineDone = hasAnyRefine && refineSteps.every(s => s.status === 'done');
      const hasRefineGap = refineSteps.some(s => s.status === 'gap');
      return {
        stages,
        done_count: doneCount,
        total_turns: null,
        total_tokens: null,
        current_stage: it.stage || '',
        current_label: it.stage ? (stageLabels[it.stage] || '') : '',
        current_turns: null,
        budget_turns: null,
        current_progress: null,
        exceeded: false,
        refine_detail: hasAnyRefine ? {
          steps: refineSteps,
          has_any: hasAnyRefine,
          all_done: allRefineDone,
          has_gap: hasRefineGap,
        } : null,
      };
    }

    _replayHumanActionLabel(ev) {
      if (!ev) return '';
      if (ev.event_type === 'human_view') return '查阅';
      if (ev.event_type === 'board_view') return '巡检';
      if (ev.kind === 'instruction') return ev.event_type === 'human_constraint' ? '指令' : '批注';
      if (ev.kind === 'review') return '评审';
      if (ev.kind === 'created') return '建卡';
      if (ev.kind === 'locked') return '锁定';
      if (ev.kind === 'moved' && ev.to_column === 'done') return '结项';
      if (ev.kind === 'moved' && ev.from_column === 'review' && ev.to_column === 'doing') return '打回';
      if (ev.kind === 'moved') return '调度';
      return '';
    }

    _replaySnapshot({frameOverride = null, clockMsOverride = null} = {}) {
      const data = this.replay?.data || {};
      const agentsCatalog = data.agents || {};
      const humansCatalog = data.humans || {};
      const workingTtlMs = Math.max(60, Number(data.ttl?.working_seconds) || 1200) * 1000;
      const activeTtlMs = Math.max(workingTtlMs / 1000, Number(data.ttl?.active_seconds) || 1800) * 1000;
      const replayActiveTtlMs = Math.max(activeTtlMs, 60 * 60_000);
      const bridgeMaxSpanMs = 150 * 60_000; // Bridge continuous work by the same agent on the same card.
      const bridgeWorkingEdgeMs = Math.max(workingTtlMs, 35 * 60_000);
      const doneBeeTtlMs = 600 * 1000;
      const humanTtlMs = 45 * 60_000;
      const doneHumanTtlMs = 15 * 60_000;

      const events = this._replayEvents();
      const agentItemTimes = this._replayAgentItemTimes();
      const frame = frameOverride !== null ? frameOverride : (this.replay?.frame || 0);
      const {sinceMs} = this._replayWindowBounds();

      const touchedIds = new Set();
      for (const ev of events) {
        if (ev?.item_id) touchedIds.add(ev.item_id);
      }
      for (const lease of (data.initial_leases || [])) {
        if (lease?.item_id) touchedIds.add(lease.item_id);
      }

      const map = new Map();
      const itemBees = new Map();
      const itemHumans = new Map();
      const agentLatest = new Map();
      const itemStates = new Map();

      const initItemState = (it, atMs, {known = false} = {}) => {
        const doneStages = new Set();
        const idx = stageOrder.indexOf(it.stage);
        if (it.column === 'review' || (it.column === 'done' && it.outcome === 'resolved')) {
          for (const k of stageOrder) doneStages.add(k);
        } else if (idx > 0) {
          for (let j = 0; j < idx; j += 1) doneStages.add(stageOrder[j]);
        }
        return {
          doneStages,
          stageRewinds: new Map(),
          stageEnteredMs: atMs,
          columnEnteredMs: atMs,
          stageEnteredKnown: known,
          columnEnteredKnown: known,
          rewinds: 0,
          refineSteps: {},
          steps: new Map(),
        };
      };

      const seedBee = (itemId, bee, fallbackMs) => {
        if (!bee?.agent_id) return;
        const aid = String(bee.agent_id);
        const lastMs = this._parseReplayMs(bee.updated_at) ?? fallbackMs;
        if (lastMs == null) return;
        touchedIds.add(itemId);
        let per = itemBees.get(itemId);
        if (!per) { per = new Map(); itemBees.set(itemId, per); }
        per.set(aid, {
          agent_id: aid,
          display_name: bee.display_name || '',
          provider: bee.provider || '',
          model: bee.model || '',
          bee_color: Number.isFinite(Number(bee.bee_color)) ? Number(bee.bee_color) : this._replayBeeColor(aid),
          role: bee.role || 'author',
          focus: this._replayShortFocus(bee.focus || ''),
          worktree: bee.worktree || '',
          updated_at: bee.updated_at || '',
          lastMs,
          isClose: false,
        });
        const prev = agentLatest.get(aid);
        if (!prev || lastMs >= prev.lastMs) agentLatest.set(aid, {itemId, lastMs});
      };

      const itemWindowMeta = new Map();
      const ensureWindowMeta = (id, initLinks = []) => {
        let m = itemWindowMeta.get(id);
        if (!m) {
          const linksMap = new Map();
          for (const lk of (initLinks || [])) {
            if (lk && lk.url) linksMap.set(lk.url, lk);
          }
          m = {
            createdInWindow: false,
            touchedUpToFrame: false,
            linksMap,
            docs: new Map(),
            resourcesUsed: new Set(),
            enteredReview: false,
            closedInWindow: false,
            lastPop: null,
            lastActionMs: null,
          };
          itemWindowMeta.set(id, m);
        }
        return m;
      };

      for (const raw of (data.initial_items || [])) {
        const it = {...raw, active_agents: []};
        this._normalizeReplayItem(it);
        it._replayLastTouchMs = null;
        map.set(it.id, it);
        itemStates.set(it.id, initItemState(it, sinceMs));
        ensureWindowMeta(it.id, raw.links || []);
        for (const bee of (raw.active_agents || [])) {
          seedBee(it.id, bee, sinceMs);
        }
      }

      const allResources = new Map();
      const roomCounts = new Map();
      const heldLeases = new Map();
      const resourceBusyMs = new Map();
      const resourceHoldCount = new Map();

      for (const r of (data.resources_seen || [])) {
        if (!r?.resource_type || !r?.resource_id) continue;
        const rk = `${r.resource_type}:${r.resource_id}`;
        const mc = Number(r.machine_count);
        if (Number.isFinite(mc) && mc > 0) roomCounts.set(rk, mc);
        allResources.set(rk, {resource_type: r.resource_type, resource_id: r.resource_id, machine_count: roomCounts.get(rk) || null});
      }
      for (const lease of (data.initial_leases || [])) {
        if (!lease?.resource_type || !lease?.resource_id) continue;
        const rk = `${lease.resource_type}:${lease.resource_id}`;
        const mc = Number(lease.machine_count);
        if (Number.isFinite(mc) && mc > 0) roomCounts.set(rk, mc);
        allResources.set(rk, {resource_type: lease.resource_type, resource_id: lease.resource_id, machine_count: roomCounts.get(rk) || null});
        heldLeases.set(rk, {
          resource_type: lease.resource_type,
          resource_id: lease.resource_id,
          machine_count: roomCounts.get(rk) || null,
          item_id: lease.item_id || '',
          agent_id: lease.agent_id || '',
          purpose: lease.purpose || '',
          acquiredMs: sinceMs,
        });
        resourceHoldCount.set(rk, (resourceHoldCount.get(rk) || 0) + 1);
      }

      const counters = {
        created: 0, moved: 0, stage: 0, review: 0, instruction: 0, human: 0,
        evidence: 0, locked: 0, cr: 0, doc: 0, resource: 0,
        to_review: 0, resolved: 0, stopped: 0,
      };
      const stageStats = Object.fromEntries(
        stageOrder.map(k => [k, {passed: 0, stopped: 0, dwellSamples: []}])
      );

      let clockMs = clockMsOverride !== null ? clockMsOverride : (this.replay?.clockMs ?? sinceMs);
      let curEv = null;
      const justDoneByItem = new Map();

      for (let i = 0; i < frame && i < events.length; i += 1) {
        const ev = events[i];
        const isRecent = i >= Math.max(0, frame - 4);
        const evMs = this._parseReplayMs(ev.ts) ?? clockMs;
        if (evMs > clockMs) clockMs = evMs;
        const prevItem = map.get(ev.item_id);
        const prevCol = prevItem ? prevItem.column : null;
        const prevStage = prevItem ? prevItem.stage : '';

        this._applyReplayEvent(map, ev);
        curEv = ev;

        const it = map.get(ev.item_id);
        if (it) {
          it._replayLastTouchMs = evMs;
          if (!itemStates.has(it.id)) {
            itemStates.set(it.id, initItemState(it, evMs, {known: true}));
          }
          const stState = itemStates.get(it.id);
          const wm = ensureWindowMeta(it.id, ev.kind === 'created' ? (ev.item_snapshot?.links || []) : []);
          wm.touchedUpToFrame = true;
          wm.lastActionMs = evMs;
          if (ev.kind === 'created') wm.createdInWindow = true;
          if (ev.pop && ev.pop.title && ev.pop.title !== '更新进展') wm.lastPop = ev.pop;
          if (ev.kind === 'doc' && ev.doc_type) {
            const prevV = wm.docs.get(ev.doc_type) || 0;
            wm.docs.set(ev.doc_type, Math.max(prevV, Number(ev.doc_version) || 1));
          }
          if (Array.isArray(ev.added_links)) {
            for (const lk of ev.added_links) {
              if (lk && lk.url) wm.linksMap.set(lk.url, lk);
            }
          }
          if (ev.kind === 'moved' && ev.to_column === 'review') wm.enteredReview = true;
          if (ev.kind === 'moved' && ev.to_column === 'done') wm.closedInWindow = true;

          const nextCol = it.column;
          const nextStage = it.stage || '';
          if (prevCol && prevCol !== nextCol) {
            if (prevCol === 'doing' && prevStage && stageStats[prevStage]) {
              const dwell = stState.stageEnteredKnown ? Math.max(0, evMs - stState.stageEnteredMs) : null;
              if (nextCol === 'review' || (nextCol === 'done' && it.outcome === 'resolved')) {
                stageStats[prevStage].passed += 1;
                if (dwell !== null) stageStats[prevStage].dwellSamples.push(dwell);
                stState.doneStages.add(prevStage);
                if (isRecent) justDoneByItem.set(it.id, prevStage);
              } else if (nextCol === 'done' || nextCol === 'backlog') {
                stageStats[prevStage].stopped += 1;
                if (dwell !== null) stageStats[prevStage].dwellSamples.push(dwell);
                if (nextCol === 'backlog') stState.rewinds += 1;
              }
            }
            if (prevCol === 'review' && nextCol === 'doing') {
              stState.rewinds += 1;
            }
            if (nextCol === 'doing') {
              stState.stageEnteredMs = evMs;
              stState.stageEnteredKnown = true;
            }
            stState.columnEnteredMs = evMs;
            stState.columnEnteredKnown = true;
          } else if (prevStage !== nextStage && nextStage) {
            const prevIdx = stageOrder.indexOf(prevStage);
            const nextIdx = stageOrder.indexOf(nextStage);
            if (prevStage && stageStats[prevStage]) {
              const dwell = stState.stageEnteredKnown ? Math.max(0, evMs - stState.stageEnteredMs) : null;
              if (nextIdx > prevIdx) {
                for (let j = Math.max(0, prevIdx); j < nextIdx; j += 1) {
                  const dk = stageOrder[j];
                  stState.doneStages.add(dk);
                  stageStats[dk].passed += 1;
                }
                if (dwell !== null) stageStats[prevStage].dwellSamples.push(dwell);
                if (isRecent) justDoneByItem.set(it.id, prevStage);
              } else if (nextIdx >= 0 && prevIdx >= 0 && nextIdx < prevIdx) {
                stState.rewinds += 1;
                stState.stageRewinds.set(nextStage, (stState.stageRewinds.get(nextStage) || 0) + 1);
              }
            }
            stState.stageEnteredMs = evMs;
            stState.stageEnteredKnown = true;
          }

          for (const change of ev.substeps || []) {
            if (!stState.steps.has(change.stage)) stState.steps.set(change.stage, new Map());
            stState.steps.get(change.stage).set(change.step, change);
          }
          if (ev.refine_patch && typeof ev.refine_patch === 'object') {
            const changes = Array.isArray(ev.refine_patch)
              ? ev.refine_patch.map(change => [change.step, change])
              : Object.entries(ev.refine_patch);
            for (const [rk, rv] of changes) {
              if (!rk) continue;
              if (rv && typeof rv === 'object') {
                stState.refineSteps[rk] = {status: rv.status || 'done', note: rv.note || ''};
              } else if (typeof rv === 'string') {
                stState.refineSteps[rk] = {status: rv, note: ''};
              }
            }
          }
        }

        const evRes = (ev.resource && typeof ev.resource === 'object') ? ev.resource : null;
        const rType = ev.resource_type || evRes?.resource_type || '';
        const rId = ev.resource_id || evRes?.resource_id || '';
        const rAction = ev.resource_action || evRes?.action || '';
        const rPurpose = ev.purpose || evRes?.purpose || '';

        if (ev.kind === 'resource') {
          if (rAction === 'acquired') counters.resource += 1;
        } else if (ev.kind in counters) {
          counters[ev.kind] += 1;
        }
        if (ev.kind === 'moved' && ev.to_column === 'review') {
          counters.to_review += 1;
        }
        if (ev.kind === 'moved' && ev.to_column === 'done') {
          const out = ev.patch?.outcome?.to || it?.outcome || 'resolved';
          if (out === 'resolved') {
            counters.resolved += 1;
          } else {
            counters.stopped += 1;
          }
        }

        if (ev.kind === 'resource' && rType && rId) {
          const rk = `${rType}:${rId}`;
          const rawMc = Number(ev.machine_count ?? evRes?.machine_count);
          if (Number.isFinite(rawMc) && rawMc > 0) roomCounts.set(rk, rawMc);
          const effMc = roomCounts.get(rk) || null;
          allResources.set(rk, {resource_type: rType, resource_id: rId, machine_count: effMc});
          const existing = heldLeases.get(rk);
          if (rAction === 'acquired') {
            if (existing) {
              resourceBusyMs.set(rk, (resourceBusyMs.get(rk) || 0) + Math.max(0, evMs - existing.acquiredMs));
            }
            heldLeases.set(rk, {
              resource_type: rType,
              resource_id: rId,
              machine_count: effMc,
              item_id: ev.item_id || '',
              agent_id: ev.agent_id || '',
              purpose: rPurpose,
              acquiredMs: evMs,
            });
            resourceHoldCount.set(rk, (resourceHoldCount.get(rk) || 0) + 1);
            if (ev.item_id) {
              ensureWindowMeta(ev.item_id).resourcesUsed.add(this._replayShortResourceLabel(rType, rId));
            }
          } else if (rAction === 'released') {
            if (existing) {
              resourceBusyMs.set(rk, (resourceBusyMs.get(rk) || 0) + Math.max(0, evMs - existing.acquiredMs));
              heldLeases.delete(rk);
            }
          }
        }

        if (ev.agent_id && ev.item_id) {
          const aid = String(ev.agent_id);
          const meta = agentsCatalog[aid] || {};
          const isClose = ev.event_type === 'closed' || (ev.kind === 'moved' && ev.to_column === 'done');
          let per = itemBees.get(ev.item_id);
          if (!per) { per = new Map(); itemBees.set(ev.item_id, per); }
          const prevBee = per.get(aid);
          const nextFocus = ev.kind === 'resource'
            ? (prevBee?.focus || '')
            : this._replayShortFocus(ev.summary || '');
          per.set(aid, {
            agent_id: aid,
            display_name: meta.display_name || ev.display_name || '',
            provider: meta.provider || '',
            model: meta.model || '',
            bee_color: Number.isFinite(Number(meta.bee_color)) ? Number(meta.bee_color) : this._replayBeeColor(aid),
            role: ev.agent_role || meta.roles?.[ev.item_id] || 'author',
            focus: nextFocus,
            worktree: meta.worktrees?.[ev.item_id] || '',
            updated_at: ev.ts || '',
            lastMs: evMs,
            isClose,
          });
          agentLatest.set(aid, {itemId: ev.item_id, lastMs: evMs});
        }

        if (ev.actor_kind === 'human') {
          counters.human += 1;
          if (ev.item_id) {
            const hMeta = (ev.human && typeof ev.human === 'object')
              ? ev.human
              : (ev.human_id ? humansCatalog[String(ev.human_id)] : null);
            const hid = String(hMeta?.id || ev.human_id || ev.actor || 'human');
            const isClose = ev.event_type === 'closed' || (ev.kind === 'moved' && ev.to_column === 'done');
            const hLabel = String(hMeta?.login || hMeta?.name || ev.actor || '人工');
            let perH = itemHumans.get(ev.item_id);
            if (!perH) { perH = new Map(); itemHumans.set(ev.item_id, perH); }
            perH.set(hid, {
              id: hid,
              ...humanFields(hMeta),
              name: hLabel,
              login: String(hMeta?.login || hLabel),
              avatar_url: String(hMeta?.avatar_url || ''),
              action: this._replayHumanActionLabel(ev),
              summary: this._replayShortFocus(ev.summary || ''),
              updated_at: ev.ts || '',
              lastMs: evMs,
              isClose,
            });
          }
        }
      }

      const itemLeases = new Map();
      for (const lease of heldLeases.values()) {
        if (!lease.item_id) continue;
        if (!itemLeases.has(lease.item_id)) itemLeases.set(lease.item_id, []);
        itemLeases.get(lease.item_id).push(lease);
      }

      const activeBeeIds = new Set();
      const activeHumanIds = new Set();
      const items = [];
      const stageWip = Object.fromEntries(stageOrder.map(k => [k, 0]));
      const stageActiveDwell = Object.fromEntries(stageOrder.map(k => [k, []]));

      for (const it of map.values()) {
        const stState = itemStates.get(it.id) || initItemState(it, sinceMs);
        const leasesForItem = itemLeases.get(it.id) || [];
        const per = itemBees.get(it.id);
        const bees = [];
        const assignedLeaseKeys = new Set();
        if (per) {
          for (const entry of per.values()) {
            const isCurrentBee = Boolean(curEv && curEv.item_id === it.id && curEv.agent_id === entry.agent_id);
            const ownLeases = leasesForItem.filter(l => l.agent_id === entry.agent_id);
            const age = clockMs - entry.lastMs;
            const isDoneCard = entry.isClose || it.column === 'done';
            const nextTouchMs = !isDoneCard
              ? this._replayNextTouchAfter(agentItemTimes, it.id, entry.agent_id, entry.lastMs)
              : null;
            const isBridged = Boolean(
              !isDoneCard
              && nextTouchMs != null
              && nextTouchMs >= clockMs
              && (nextTouchMs - entry.lastMs) <= bridgeMaxSpanMs
            );
            const maxAge = isDoneCard ? doneBeeTtlMs : replayActiveTtlMs;
            if (!isCurrentBee && !ownLeases.length && !isBridged && (age < 0 || age > maxAge)) continue;
            const nearBridgeEdge = isBridged
              && Math.min(Math.max(0, age), Math.max(0, nextTouchMs - clockMs)) <= bridgeWorkingEdgeMs;
            const latest = agentLatest.get(entry.agent_id);
            const movedElsewhere = !isCurrentBee
              && !ownLeases.length
              && !nearBridgeEdge
              && latest
              && latest.itemId !== it.id
              && (latest.lastMs - entry.lastMs) > 120_000;
            const mode = (movedElsewhere || (!isCurrentBee && !ownLeases.length && !nearBridgeEdge && age > workingTtlMs)) ? 'resting' : 'working';
            for (const l of ownLeases) assignedLeaseKeys.add(`${l.resource_type}:${l.resource_id}`);
            bees.push({
              agent_id: entry.agent_id,
              display_name: entry.display_name,
              provider: entry.provider,
              model: entry.model,
              bee_color: entry.bee_color,
              role: entry.role,
              focus: entry.focus,
              mode,
              worktree: entry.worktree,
              resources: ownLeases.map(l => ({
                resource_type: l.resource_type,
                resource_id: l.resource_id,
                machine_count: l.machine_count || roomCounts.get(`${l.resource_type}:${l.resource_id}`) || null,
                purpose: l.purpose,
              })),
              updated_at: entry.updated_at,
              _lastMs: entry.lastMs,
            });
            activeBeeIds.add(entry.agent_id);
          }
        }
        for (const l of leasesForItem) {
          const rk = `${l.resource_type}:${l.resource_id}`;
          if (assignedLeaseKeys.has(rk)) continue;
          const lRes = {
            resource_type: l.resource_type,
            resource_id: l.resource_id,
            machine_count: l.machine_count || roomCounts.get(rk) || null,
            purpose: l.purpose,
          };
          if (bees.length) {
            bees[0].resources.push(lRes);
          } else if (l.agent_id) {
            const meta = agentsCatalog[l.agent_id] || {};
            bees.push({
              agent_id: l.agent_id,
              display_name: meta.display_name || '',
              provider: meta.provider || '',
              model: meta.model || '',
              bee_color: Number.isFinite(Number(meta.bee_color)) ? Number(meta.bee_color) : this._replayBeeColor(l.agent_id),
              role: meta.roles?.[it.id] || 'author',
              focus: '',
              mode: 'working',
              worktree: meta.worktrees?.[it.id] || '',
              resources: [lRes],
              updated_at: '',
              _lastMs: l.acquiredMs,
            });
            activeBeeIds.add(l.agent_id);
          }
        }
        bees.sort((a, b) => ((a.mode === 'working' ? 0 : 1) - (b.mode === 'working' ? 0 : 1)) || (b._lastMs - a._lastMs));
        it.active_agents = bees;

        const perH = itemHumans.get(it.id);
        const humans = [];
        const itemHit = this._replayHitForItem(it.id);
        const isHumanHit = Boolean(itemHit?.ev?.actor_kind === 'human');
        if (perH) {
          for (const h of perH.values()) {
            const isCurH = Boolean(curEv && curEv.item_id === it.id && curEv.actor_kind === 'human' && String(curEv.human_id || curEv.actor || 'human') === h.id);
            const hAge = clockMs - h.lastMs;
            const hMaxAge = (h.isClose || it.column === 'done') ? doneHumanTtlMs : humanTtlMs;
            if (!isCurH && !isHumanHit && (hAge < 0 || hAge > hMaxAge)) continue;
            humans.push(h);
            activeHumanIds.add(h.id);
          }
        }
        humans.sort((a, b) => b.lastMs - a.lastMs);
        it._replayHumans = humans;

        it._replayResources = leasesForItem;
        const dwellKnown = it.column === 'doing' ? stState.stageEnteredKnown : stState.columnEnteredKnown;
        it._replayDwellMs = dwellKnown
          ? Math.max(0, clockMs - (it.column === 'doing' ? stState.stageEnteredMs : stState.columnEnteredMs))
          : 0;
        it._replayRewinds = stState.rewinds;
        it._replayTouched = touchedIds.has(it.id);
        it._replayStation = this._replayItemStation(it);
        const wm = itemWindowMeta.get(it.id);
        it._replayMeta = wm ? {
          createdInWindow: wm.createdInWindow,
          touchedUpToFrame: wm.touchedUpToFrame,
          links: Array.from(wm.linksMap.values()),
          docs: Array.from(wm.docs.entries()),
          resourcesUsed: Array.from(wm.resourcesUsed),
          enteredReview: wm.enteredReview,
          closedInWindow: wm.closedInWindow,
          lastPop: wm.lastPop,
          lastActionMs: wm.lastActionMs,
        } : {
          createdInWindow: false,
          touchedUpToFrame: false,
          links: [],
          docs: [],
          resourcesUsed: [],
          enteredReview: false,
          closedInWindow: false,
          lastPop: null,
          lastActionMs: null,
        };
        it.stage_budget = this._buildReplayStageBudget(it, stState, justDoneByItem.get(it.id) || '');

        if (it.column === 'doing' && stageOrder.length) {
          const stKey = stageOrder.includes(it.stage) ? it.stage : firstStage;
          stageWip[stKey] += 1;
          if (stState.stageEnteredKnown) {
            stageActiveDwell[stKey].push(Math.max(0, clockMs - stState.stageEnteredMs));
          }
        }

        const hasWorkingBee = bees.some(b => b.mode === 'working');
        const hasAnyBee = bees.length > 0;
        const hasActiveHuman = humans.length > 0;
        const hasRecentHit = Boolean(itemHit);
        const touchAge = it._replayLastTouchMs != null ? (clockMs - it._replayLastTouchMs) : Infinity;
        const touchWorking = touchAge >= 0 && touchAge <= workingTtlMs;
        const touchResting = touchAge >= 0 && touchAge <= activeTtlMs;
        if (hasWorkingBee || hasActiveHuman || hasRecentHit || touchWorking || leasesForItem.length > 0) it._replayFloatRank = 0;
        else if (hasAnyBee || touchResting) it._replayFloatRank = 1;
        else if (!it.archived) it._replayFloatRank = 2;
        else it._replayFloatRank = 3;
        items.push(it);
      }

      let bottleneckKey = '';
      let maxPressure = 0;
      const stageFlow = workflowStages.map(([key, fullLabel]) => {
        const st = stageStats[key];
        const wip = stageWip[key] || 0;
        const samples = st.dwellSamples.length ? st.dwellSamples : stageActiveDwell[key];
        const avgDwellMs = samples.length
          ? Math.round(samples.reduce((acc, v) => acc + v, 0) / samples.length)
          : null;
        const pressure = wip > 0 ? (wip * 3600_000 + (avgDwellMs || 0)) : 0;
        if (wip >= 2 && pressure > maxPressure) {
          maxPressure = pressure;
          bottleneckKey = key;
        }
        return {
          key,
          label: stageLabels[key] || fullLabel,
          fullLabel,
          wip,
          passed: st.passed,
          stopped: st.stopped,
          avgDwellMs,
          isBottleneck: false,
        };
      });
      if (bottleneckKey) {
        const hit = stageFlow.find(s => s.key === bottleneckKey);
        if (hit) hit.isBottleneck = true;
      }

      const resourceMachines = Array.from(allResources.entries()).map(([rk, info]) => {
        const activeLease = heldLeases.get(rk) || null;
        const liveBusy = activeLease ? Math.max(0, clockMs - activeLease.acquiredMs) : 0;
        const totalBusy = (resourceBusyMs.get(rk) || 0) + liveBusy;
        const aid = activeLease?.agent_id || '';
        const meta = aid ? (agentsCatalog[aid] || {}) : {};
        const beeColor = Number.isFinite(Number(meta.bee_color)) ? Number(meta.bee_color) : this._replayBeeColor(aid);
        return {
          key: rk,
          resource_type: info.resource_type,
          resource_id: info.resource_id,
          label: this._replayShortResourceLabel(info.resource_type, info.resource_id),
          active: Boolean(activeLease),
          item_id: activeLease?.item_id || '',
          agent_id: aid,
          agent_short: aid ? formatAgentName({agent_id: aid, display_name: meta.display_name || ''}) : '',
          bee_color: beeColor,
          purpose: activeLease?.purpose || '',
          liveBusyMs: liveBusy,
          totalBusyMs: totalBusy,
          holdCount: resourceHoldCount.get(rk) || 0,
        };
      });
      resourceMachines.sort((a, b) =>
        (Number(b.active) - Number(a.active))
        || ((a.resource_type === 'environment' ? 0 : 1) - (b.resource_type === 'environment' ? 0 : 1))
        || (b.holdCount - a.holdCount)
        || (b.totalBusyMs - a.totalBusyMs)
        || String(a.resource_id).localeCompare(String(b.resource_id))
      );

      const primaryHuman = Object.values(humansCatalog)[0] || null;
      return {
        items,
        clockMs,
        activeBeeCount: activeBeeIds.size,
        activeHumanCount: activeHumanIds.size,
        primaryHuman,
        activeResourceCount: heldLeases.size,
        counters,
        stageFlow,
        stageFlowMap: Object.fromEntries(stageFlow.map(s => [s.key, s])),
        resourceMachines,
      };
    }

    _prepareReplayTransition(firedEvents) {
      this._replayPrevRects = this._captureReplayCardRects();
      this._replayPrevStations = this._captureReplayCardStations();
      const arcs = [];
      const pulseStations = new Set();
      for (const ev of firedEvents) {
        if (!ev?.item_id) continue;
        if (this.replay?.milestonesOnly && !this._isReplayMilestone(ev)) continue;
        const itemId = String(ev.item_id);
        if (ev.kind === 'stage' && ev.from_stage && ev.to_stage && ev.from_stage !== ev.to_stage) {
          const fi = stationIndex[ev.from_stage] ?? -1;
          const ti = stationIndex[ev.to_stage] ?? -1;
          const isFwd = ti > fi;
          arcs.push({type: isFwd ? 'forward' : 'rework', itemId, fromStation: ev.from_stage, toStation: ev.to_stage});
          if (isFwd) pulseStations.add(ev.from_stage);
        } else if (ev.kind === 'moved' && ev.from_column && ev.to_column && ev.from_column !== ev.to_column) {
          const fromSt = ev.from_column === 'doing' ? (ev.from_stage || firstStage) : ev.from_column;
          const toSt = ev.to_column === 'doing' ? (ev.to_stage || firstStage) : ev.to_column;
          const fi = stationIndex[fromSt] ?? -1;
          const ti = stationIndex[toSt] ?? -1;
          const isRework = ti < fi;
          arcs.push({
            type: isRework ? 'rework' : (ev.to_column === 'done' ? 'done' : 'forward'),
            itemId,
            fromStation: fromSt,
            toStation: toSt,
          });
          if (!isRework && ev.from_column === 'doing' && ev.from_stage) pulseStations.add(ev.from_stage);
          if (ev.to_column === 'review' || ev.to_column === 'done') pulseStations.add(ev.to_column);
        }
      }
      this._replayPendingArcs = arcs;
      if (this.replay) this.replay.pulseStations = pulseStations;
    }

    renderReplayStatus(snap, bumps, zh = true) {
      const rp = this.replay;
      const events = this._replayEvents();
      const stats = rp.data?.stats || {};
      const c = snap?.counters || {};
      const d = bumps?.deltas || {};
      const curEv = this._currentReplayEvent();
      const curEvActorHtml = (() => {
        if (!curEv) return '';
        if (curEv.actor_kind === 'human') {
          return `<span class="kb-dt-actor is-human" title="${zh ? '人工操作' : 'Human activity'}">${humanIconSvg(13)}</span>`;
        }
        if (curEv.agent_id) {
          const meta = rp.data?.agents?.[curEv.agent_id] || {};
          const color = Number.isFinite(Number(meta.bee_color)) ? Number(meta.bee_color) : this._replayBeeColor(curEv.agent_id);
          return `<span class="kb-dt-actor is-bee" title="Agent"><span class="kb-dt-bee-ico">${beeSvg(color, 'working')}</span></span>`;
        }
        return '';
      })();
      const tickerMsg = curEv
        ? ((curEv.pop?.title && curEv.pop.title !== '更新进展') ? `${curEv.pop.title}${curEv.pop.detail ? ' · ' + curEv.pop.detail : ''}` : (curEv.summary || curEv.action || curEv.kind || ''))
        : '';
      const tickerHtml = curEv
        ? (curEv.item_id
          ? `<button type="button" class="kb-deck-ticker is-calm" data-replay-ticker-item="${esc(curEv.item_id)}" title="${zh ? '定位' : 'Locate'} ${esc(curEv.item_id)}">
              ${curEvActorHtml}
              <span class="kb-dt-id">${esc(curEv.item_id)}</span>
              <span class="kb-dt-msg">${esc(tickerMsg)}</span>
            </button>`
          : `<span class="kb-deck-ticker is-calm is-static">
              ${curEvActorHtml}
              <span class="kb-dt-msg">${esc(tickerMsg)}</span>
            </span>`)
        : `<span class="kb-deck-hint">${events.length ? (zh ? '空格播放/暂停 · ←/→ 单步' : 'Space to play/pause · ←/→ to step') : ''}</span>`;

      const quietStat = (key, label, curVal, totVal, {iconHtml = '', tone = 'stage'} = {}) => {
        if (!curVal && !totVal) return '';
        const delta = d[key] || 0;
        const bumpCls = delta ? ` is-bump is-bump-${tone}` : '';
        return `<span class="kb-rc-quiet${bumpCls}" data-stat-key="${esc(key)}">${iconHtml}${esc(label)} <strong class="kb-rc-num">${curVal}</strong>${totVal ? `<span class="kb-rs-tot">/${totVal}</span>` : ''}${delta ? `<em class="kb-bump-delta">+${delta}</em>` : ''}</span>`;
      };
      const activeBees = snap?.activeBeeCount || 0;
      const beeDelta = d.bees || 0;
      const humanStatHtml = (c.human || stats.human)
        ? quietStat('human', (zh ? '人工' : 'Human'), c.human || 0, stats.human || 0, {
            iconHtml: `<span class="kb-rc-human-ico">${humanIconSvg(14)}</span>`,
            tone: 'human',
          })
        : '';

      return `<div class="kb-deck-sub">
          <div class="kb-deck-counters">
            <span class="kb-rc-quiet kb-rc-bee-stat${beeDelta ? ' is-bump is-bump-honey' : ''}" title="${zh ? '当前时刻活跃 Agent' : 'Active agents'}">
              <span class="kb-rc-bee-ico">${beeSvg(0, activeBees ? 'working' : 'resting')}</span>
              Agent <strong class="kb-rc-num">${activeBees}</strong>${beeDelta ? `<em class="kb-bump-delta">+${beeDelta}</em>` : ''}
            </span>
            ${humanStatHtml}
            ${quietStat('stage', (zh ? '阶段' : 'Stages'), c.stage || 0, stats.stage || 0, {tone: 'stage'})}
            ${quietStat('doc', (zh ? '文档' : 'Docs'), c.doc || 0, stats.doc || 0, {tone: 'doc'})}
            ${quietStat('cr', 'CR', c.cr || 0, stats.cr || 0, {tone: 'cr'})}
            ${quietStat('to_review', (zh ? '送审' : 'Review'), c.to_review || 0, stats.to_review || 0, {iconHtml: `<span class="kb-rc-rev-ico">${humanIconSvg(14)}</span>`, tone: 'rev'})}
            ${(c.resolved || stats.resolved) ? quietStat('resolved', (zh ? '产出' : 'Resolved'), c.resolved || 0, stats.resolved || 0, {iconHtml: `<span class="kb-rc-honey-ico">${honeyPotSvg(14)}</span>`, tone: 'honey'}) : ''}
            ${(c.stopped || stats.stopped) ? quietStat('stopped', (zh ? '止损' : 'Stopped'), c.stopped || 0, stats.stopped || 0, {tone: 'stop'}) : ''}
          </div>
          ${tickerHtml}
        </div>`;
    }

    renderReplayDeck(snap, bumps = null) {
      const rp = this.replay;
      const events = this._replayEvents();
      const {sinceMs, spanMs} = this._replayWindowBounds();
      const clockMs = rp.clockMs ?? sinceMs;
      const pct = Math.max(0, Math.min(100, ((clockMs - sinceMs) / spanMs) * 100));
      const clockText = fmtReplayClock(new Date(clockMs).toISOString());
      const disabled = (rp.loading || !rp.data) ? 'disabled' : '';
      const speedBtns = REPLAY_SPEEDS.map(s =>
        `<button type="button" class="kb-rp-spd ${rp.speed === s ? 'active' : ''}" data-replay-speed="${s}">${s}x</button>`
      ).join('');

      if (rp.reportOpen) {
        return `<section class="kb-rp-deck is-calm-deck ${rp.loading ? 'is-loading' : ''}" aria-label="右侧看板时间轴">
          <div class="kb-deck-main">
            <div class="kb-deck-transport">
              <button type="button" class="kb-replay-play is-subtle ${rp.playing ? 'is-playing' : ''}" data-replay-toggle title="播放 / 暂停右侧状态（空格）" ${disabled}>${rp.playing ? '⏸ 暂停' : '▶ 播放'}</button>
              <div class="kb-rp-spds" role="group" aria-label="倍速">${speedBtns}</div>
            </div>
            <div class="kb-wave-scrub" title="拖动查看该时刻右侧看板状态 · 柱高=该时段事件密度 · 绿=流转/阶段 蓝=CR/建卡 紫=文档 橙=评审/资源">
              ${this._renderReplayPulseWaveform(events)}
              <span class="kb-wave-prog" style="width:${pct.toFixed(2)}%"></span>
              <span class="kb-wave-needle" style="left:${pct.toFixed(2)}%"></span>
              <input type="range" class="kb-wave-range" min="0" max="1000" step="1" value="${Math.round(pct * 10)}" data-replay-range ${disabled} aria-label="时间轴">
            </div>
            <div class="kb-deck-clock">
              <span class="kb-replay-clock">${esc(clockText)}</span>
              ${rp.skipNote ? `<span class="kb-warp-pill">${esc(rp.skipNote)}</span>` : ''}
            </div>
          </div>
        </section>`;
      }

      const timeBtns = REPLAY_TIME_MODES.map(([k, label]) =>
        `<button type="button" class="kb-rp-segbtn ${rp.timeMode === k ? 'active' : ''}" data-replay-time-mode="${k}" title="${k === 'clock' ? '按真实时间连续推进并自动快进空窗' : '按里程碑逐事件步进'}">${label}</button>`
      ).join('');

      const visIndices = this._replayVisibleIndices();
      const visTotal = visIndices.length;
      const visPos = rp.milestonesOnly ? visIndices.filter(idx => idx < rp.frame).length : rp.frame;
      const stepLabel = rp.milestonesOnly ? `${visPos}/${visTotal}` : `${rp.frame}/${events.length}`;
      const stepTitle = rp.milestonesOnly
        ? `关键节点 ${visPos}/${visTotal}（全部事件 ${rp.frame}/${events.length}）`
        : `全部 ${events.length} 条事件`;
      return `<section class="kb-rp-deck ${rp.loading ? 'is-loading' : ''}" aria-label="回放控制台与真实时间轴">
        <div class="kb-deck-main">
          <div class="kb-deck-transport">
            ${replayTransport(rp.playing, Boolean(disabled))}
            <div class="kb-rp-spds" role="group" aria-label="倍速">${speedBtns}</div>
            <div class="kb-rp-seg" role="group" aria-label="播放节奏">${timeBtns}</div>
          </div>
          <div class="kb-wave-scrub" title="拖动或点击定位任意时刻 · 柱高=该时段事件密度 · 绿=流转/阶段 蓝=CR/建卡 紫=文档 橙=评审/资源">
            ${this._renderReplayPulseWaveform(events)}
            <span class="kb-wave-prog" style="width:${pct.toFixed(2)}%"></span>
            <span class="kb-wave-needle" style="left:${pct.toFixed(2)}%"></span>
            <input type="range" class="kb-wave-range" min="0" max="1000" step="1" value="${Math.round(pct * 10)}" data-replay-range ${disabled} aria-label="回放时间轴">
          </div>
          <div class="kb-deck-clock">
            <span class="kb-replay-clock">${esc(clockText)}</span>
            ${rp.skipNote
              ? `<span class="kb-warp-pill">${esc(rp.skipNote)}</span>`
              : `<span class="kb-replay-step" title="${esc(stepTitle)}">${stepLabel}</span>`}
          </div>
        </div>
        ${this.renderReplayStatus(snap, bumps)}
      </section>`;
    }
  };
}
