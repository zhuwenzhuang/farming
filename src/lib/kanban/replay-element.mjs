export const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function fmtReplayClock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${WEEKDAY_ZH[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const REPLAY_SPEEDS = [1, 2, 5, 10];

export const REPLAY_SPEED_DELAY = {1: 1500, 2: 850, 5: 380, 10: 180};

export const REPLAY_CLOCK_READ_DWELL = {1: 1350, 2: 760, 5: 360, 10: 180};

export const REPLAY_ZOOM_MODES = [
  ['flow', '产线流量'],
  ['detail', '卡片细节'],
];

export const REPLAY_TIME_MODES = [
  ['clock', '时间流'],
  ['frame', '逐事件'],
];

export function fmtCompactDuration(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (sec < 60) return '<1m';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hrs = sec / 3600;
  if (hrs < 10) return `${hrs.toFixed(1)}h`;
  return `${Math.round(hrs)}h`;
}

// Hosts supply event loading, snapshot projection, rendering and navigation.
export const replayPlayback = Base => class extends Base {
  _replayEvents() {
    return this.replay?.data?.events || [];
  }

  _replayEventAt(index) {
    const events = this._replayEvents();
    return index >= 0 && index < events.length ? events[index] : null;
  }

  _parseReplayMs(ts) {
    if (!ts) return null;
    const ms = Date.parse(String(ts));
    return Number.isFinite(ms) ? ms : null;
  }

  _isReplayMilestone(ev) {
    if (!ev) return false;
    if (typeof ev.milestone === 'boolean') return ev.milestone;
    return ev.kind === 'created'
      || ev.kind === 'moved'
      || ev.kind === 'stage'
      || ev.kind === 'cr'
      || ev.kind === 'doc'
      || ev.kind === 'resource'
      || ev.kind === 'locked'
      || ev.kind === 'instruction'
      || (ev.kind === 'review' && ev.actor_kind === 'human');
  }

  _replayVisibleIndices() {
    const events = this._replayEvents();
    const onlyMs = Boolean(this.replay?.milestonesOnly);
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      if (!onlyMs || this._isReplayMilestone(events[i])) out.push(i);
    }
    return out;
  }

  _replayWindowBounds() {
    const data = this.replay?.data || {};
    const events = this._replayEvents();
    let sinceMs = this._parseReplayMs(data.window?.since);
    let untilMs = this._parseReplayMs(data.window?.until);
    const firstEvMs = events.length ? this._parseReplayMs(events[0].ts) : null;
    const lastEvMs = events.length ? this._parseReplayMs(events[events.length - 1].ts) : null;
    if (sinceMs == null) sinceMs = firstEvMs ?? (Date.now() - 86400_000);
    if (untilMs == null) untilMs = lastEvMs ?? Date.now();
    if (firstEvMs != null && firstEvMs < sinceMs) sinceMs = firstEvMs;
    if (lastEvMs != null && lastEvMs > untilMs) untilMs = lastEvMs;
    const spanMs = Math.max(60_000, untilMs - sinceMs);
    return {sinceMs, untilMs, spanMs};
  }

  _replayFrameForClock(clockMs) {
    const events = this._replayEvents();
    let count = 0;
    for (let i = 0; i < events.length; i += 1) {
      const ms = this._parseReplayMs(events[i].ts);
      if (ms != null && ms > clockMs) break;
      count = i + 1;
    }
    return count;
  }

  _replayDelay() {
    const speed = Number(this.replay?.speed) || 1;
    return REPLAY_SPEED_DELAY[speed] || 1500;
  }

  _replayFlipDuration() {
    if (this.replay?.timeMode === 'clock') {
      const speed = Number(this.replay?.speed) || 1;
      return Math.max(260, Math.round(520 / Math.sqrt(speed)));
    }
    return Math.min(540, Math.max(220, Math.round(this._replayDelay() * 0.45)));
  }

  _replayHitForItem(itemId) {
    const hits = this.replay?.recentHits;
    if (!hits || !itemId) return null;
    const ent = hits.get(String(itemId));
    if (!ent) return null;
    if (this.replay.timeMode === 'clock' && this.replay.playing && (Date.now() - ent.shownAt) > 4200) {
      return null;
    }
    return ent;
  }

  _recordReplayBurstHits(firedEvents, {replace = false} = {}) {
    const rp = this.replay;
    if (!rp) return;
    if (!rp.recentHits || replace) rp.recentHits = new Map();
    const now = Date.now();
    // Prune stale hits in continuous flow mode
    if (!replace) {
      for (const [k, v] of rp.recentHits.entries()) {
        if ((now - v.shownAt) > 4200) rp.recentHits.delete(k);
      }
    }
    for (const ev of firedEvents) {
      if (!ev) continue;
      if (rp.milestonesOnly && !this._isReplayMilestone(ev)) continue;
      rp.lastMilestoneEv = ev;
      if (!ev.item_id) continue;
      const pop = (ev.pop && ev.pop.title)
        ? ev.pop
        : {tone: ev.kind || 'updated', title: this._replayBadgeLabel(ev), detail: ''};
      rp.recentHits.set(String(ev.item_id), {
        ev,
        pop,
        kind: ev.kind || 'updated',
        tone: pop.tone || ev.kind || 'updated',
        shownAt: now,
      });
    }
    // Keep at most 4 simultaneous card ribbons so the factory stays calm and legible
    if (rp.recentHits.size > 4) {
      const sorted = Array.from(rp.recentHits.entries()).sort((a, b) => b[1].shownAt - a[1].shownAt);
      rp.recentHits = new Map(sorted.slice(0, 4));
    }
  }

  _exitReplay({skipUrlSync = false} = {}) {
    clearTimeout(this._replayTimer);
    clearTimeout(this._shareCopyTimer);
    this._replayTimer = null;
    this.replay = null;
    this._replayPrevRects = null;
    this._replayPrevStations = null;
    this._replayPendingArcs = [];
    if (!skipUrlSync) this._clearReplayUrl();
    this.render();
    this.refreshAll(true);
  }

  _setReplayZoom(zoom) {
    const rp = this.replay;
    if (!rp?.active) return;
    if (!REPLAY_ZOOM_MODES.some(([k]) => k === zoom) || rp.zoom === zoom) return;
    this._replayPrevRects = null;
    this._replayPendingArcs = [];
    rp.zoom = zoom;
    this._syncReplayUrl();
    this.render();
  }

  _stepReplayZoom(delta) {
    const rp = this.replay;
    if (!rp?.active) return;
    const keys = REPLAY_ZOOM_MODES.map(([k]) => k);
    const idx = Math.max(0, keys.indexOf(rp.zoom || 'flow'));
    const next = Math.max(0, Math.min(keys.length - 1, idx + delta));
    if (next !== idx) this._setReplayZoom(keys[next]);
  }

  _setReplayTimeMode(mode) {
    const rp = this.replay;
    if (!rp?.active) return;
    if (!REPLAY_TIME_MODES.some(([k]) => k === mode) || rp.timeMode === mode) return;
    rp.timeMode = mode;
    rp.skipNote = '';
    rp._warping = false;
    this._syncReplayUrl();
    this.render();
    this._scheduleReplay();
  }

  _toggleReplayMilestonesOnly() {
    const rp = this.replay;
    if (!rp?.active) return;
    rp.milestonesOnly = !rp.milestonesOnly;
    rp.recentHits = new Map();
    rp.skipNote = '';
    this._syncReplayUrl();
    this.render();
    this._scheduleReplay();
  }

  _toggleReplayActiveOnly() {
    const rp = this.replay;
    if (!rp?.active) return;
    rp.activeOnly = !rp.activeOnly;
    rp.expandedIdleCols = new Set();
    this._syncReplayUrl();
    this.render();
  }

  _toggleReplayReport() {
    const rp = this.replay;
    if (!rp?.active) return;
    rp.reportOpen = !rp.reportOpen;
    rp._reportUserScrolled = false;
    this._replayPrevRects = null;
    this._replayPendingArcs = [];
    this._syncReplayUrl();
    this.render();
  }

  _jumpReplayToEnd() {
    const rp = this.replay;
    if (!rp?.active || !rp.data) return;
    clearTimeout(this._replayTimer);
    rp.playing = false;
    rp.skipNote = '';
    rp._warping = false;
    const events = this._replayEvents();
    const {untilMs} = this._replayWindowBounds();
    rp.frame = events.length;
    rp.clockMs = untilMs;
    rp.pulseStations = new Set();
    this._replayPrevRects = null;
    this._replayPendingArcs = [];
    if (events.length) {
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (!rp.milestonesOnly || this._isReplayMilestone(events[i])) {
          this._recordReplayBurstHits([events[i]], {replace: true});
          break;
        }
      }
    }
    this.render();
  }

  _expandReplayIdle(colKey) {
    const rp = this.replay;
    if (!rp?.active || !colKey) return;
    if (!rp.expandedIdleCols) rp.expandedIdleCols = new Set();
    rp.expandedIdleCols.add(colKey);
    this.render();
  }

  _toggleReportGroup(groupKey) {
    const rp = this.replay;
    if (!rp?.active || !groupKey) return;
    if (!rp.expandedReportGroups) rp.expandedReportGroups = new Set();
    if (rp.expandedReportGroups.has(groupKey)) rp.expandedReportGroups.delete(groupKey);
    else rp.expandedReportGroups.add(groupKey);
    this.render();
  }

  _openReplayDetail(itemId) {
    const clean = String(itemId || '').trim().toUpperCase();
    if (!clean) return;
    const rp = this.replay;
    if (!rp?.active) {
      this.navigateItem(clean);
      return;
    }
    if (!rp.inspectItemId) {
      rp._resumeAfterDetail = Boolean(rp.playing);
    }
    rp.playing = false;
    clearTimeout(this._replayTimer);
    this._replayTimer = null;
    rp.inspectItemId = clean;
    rp.focusedItemId = clean;
    this.activeItemId = clean;
    this.detail = null;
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
    this.render();
    this.loadDetail(clean);
  }

  _closeReplayDetail({resume = this.replay?._resumeAfterDetail} = {}) {
    const rp = this.replay;
    if (!rp?.active) {
      this.navigateItem('');
      return;
    }
    const events = this._replayEvents();
    const shouldResume = Boolean(resume && rp.frame < events.length);
    rp.inspectItemId = '';
    rp._resumeAfterDetail = false;
    this.activeItemId = '';
    this.detail = null;
    this.error = '';
    if (shouldResume) {
      rp.playing = true;
      this.render();
      this._scheduleReplay();
    } else {
      this.render();
    }
  }

  _replayBeeColor(agentId) {
    const m = String(agentId || '').match(/(\d+)/);
    return m ? (Math.max(1, Number(m[1])) - 1) % 6 : 0;
  }

  _replayEndSnapshot() {
    const rp = this.replay;
    if (!rp?.data) return this._replaySnapshot();
    if (!rp._endSnap) {
      const events = this._replayEvents();
      const {untilMs} = this._replayWindowBounds();
      rp._endSnap = this._replaySnapshot({frameOverride: events.length, clockMsOverride: untilMs});
    }
    return rp._endSnap;
  }

  _replayParallelismStats() {
    const events = this._replayEvents();
    const data = this.replay?.data || {};
    const workingTtlMs = Math.max(60, Number(data.ttl?.working_seconds) || 1200) * 1000;
    const {sinceMs, untilMs} = this._replayWindowBounds();
    const intervals = [];
    const lastByAgent = new Map();
    for (const ev of events) {
      const aid = ev?.agent_id ? String(ev.agent_id) : '';
      const ts = this._parseReplayMs(ev?.ts);
      if (!aid || ts == null) continue;
      const prev = lastByAgent.get(aid);
      if (prev && ts <= prev.end) {
        prev.end = Math.min(untilMs, ts + workingTtlMs);
      } else {
        const seg = {aid, start: Math.max(sinceMs, ts), end: Math.min(untilMs, ts + workingTtlMs)};
        intervals.push(seg);
        lastByAgent.set(aid, seg);
      }
    }
    const pts = [];
    for (const seg of intervals) {
      if (seg.end <= seg.start) continue;
      pts.push([seg.start, 1], [seg.end, -1]);
    }
    pts.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    let cur = 0;
    let peakAgents = 0;
    let peakAt = null;
    let activeMs = 0;
    let weightedAgentMs = 0;
    for (let i = 0; i < pts.length; i += 1) {
      if (i > 0 && cur > 0) {
        const dt = Math.max(0, pts[i][0] - pts[i - 1][0]);
        activeMs += dt;
        weightedAgentMs += dt * cur;
      }
      cur += pts[i][1];
      if (cur > peakAgents) { peakAgents = cur; peakAt = pts[i][0]; }
    }
    const avgActiveAgents = activeMs > 0 ? (weightedAgentMs / activeMs) : 0;
    return {
      uniqueAgents: lastByAgent.size,
      peakAgents,
      peakAt,
      avgActiveAgents,
      activeMs,
    };
  }

  _replayAgentItemTimes() {
    const rp = this.replay;
    if (!rp?.data) return new Map();
    if (rp._agentItemTimes) return rp._agentItemTimes;
    const index = new Map();
    const events = this._replayEvents();
    for (const ev of events) {
      if (!ev?.agent_id || !ev?.item_id) continue;
      const ms = this._parseReplayMs(ev.ts);
      if (ms == null) continue;
      const key = `${ev.item_id}|${ev.agent_id}`;
      let arr = index.get(key);
      if (!arr) { arr = []; index.set(key, arr); }
      if (!arr.length || ms >= arr[arr.length - 1]) arr.push(ms);
    }
    rp._agentItemTimes = index;
    return index;
  }

  _replayNextTouchAfter(timesMap, itemId, agentId, afterMs) {
    const arr = timesMap.get(`${itemId}|${agentId}`);
    if (!arr || !arr.length) return null;
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] <= afterMs) lo = mid + 1;
      else hi = mid;
    }
    return lo < arr.length ? arr[lo] : null;
  }

  _replayItems() {
    return this._replaySnapshot().items;
  }

  _currentReplayEvent() {
    const rp = this.replay;
    if (!rp) return null;
    if (rp.lastMilestoneEv && rp.frame > 0) return rp.lastMilestoneEv;
    const frame = rp.frame || 0;
    return frame > 0 ? this._replayEventAt(frame - 1) : null;
  }

  _updatePlayheadDomOnly() {
    const rp = this.replay;
    if (!rp?.active || !this.shadowRoot) return;
    const {sinceMs, spanMs} = this._replayWindowBounds();
    const pct = Math.max(0, Math.min(100, ((rp.clockMs - sinceMs) / spanMs) * 100));
    const needle = this.shadowRoot.querySelector('.kb-wave-needle');
    const prog = this.shadowRoot.querySelector('.kb-wave-prog');
    const range = this.shadowRoot.querySelector('[data-replay-range]');
    const clockEl = this.shadowRoot.querySelector('.kb-replay-clock');
    if (needle) needle.style.left = `${pct.toFixed(2)}%`;
    if (prog) prog.style.width = `${pct.toFixed(2)}%`;
    if (range) range.value = String(Math.round(pct * 10));
    if (clockEl) clockEl.textContent = fmtReplayClock(new Date(rp.clockMs).toISOString());
  }

  _scheduleReplay() {
    clearTimeout(this._replayTimer);
    this._replayTimer = null;
    const rp = this.replay;
    if (!rp?.active || !rp.playing || rp.loading) return;
    const events = this._replayEvents();
    if (!events.length) {
      rp.playing = false;
      return;
    }

    if (rp.timeMode === 'clock') {
      const {untilMs} = this._replayWindowBounds();
      if (rp.frame >= events.length && (rp.clockMs ?? 0) >= untilMs) {
        rp.playing = false;
        rp.skipNote = '';
        this.render();
        return;
      }
      const speed = Number(rp.speed) || 1;
      const tickMs = rp._lastTickFired
        ? (REPLAY_CLOCK_READ_DWELL[speed] || 1350)
        : (rp._warping ? 340 : 260);
      this._replayTimer = setTimeout(() => this._advanceClockTick(), tickMs);
      return;
    }

    const vis = this._replayVisibleIndices();
    const nextIdx = vis.find(idx => idx >= rp.frame);
    if (nextIdx === undefined) {
      rp.playing = false;
      rp.skipNote = '';
      this.render();
      return;
    }
    this._replayTimer = setTimeout(() => {
      if (!this.replay?.active || !this.replay.playing) return;
      this._stepReplayMilestone(1);
      this._scheduleReplay();
    }, this._replayDelay());
  }

  _advanceClockTick() {
    const rp = this.replay;
    if (!rp?.active || !rp.playing) return;
    const events = this._replayEvents();
    const {sinceMs, untilMs} = this._replayWindowBounds();
    const curClock = rp.clockMs ?? sinceMs;
    const speed = Number(rp.speed) || 1;

    // Locate next visible milestone after current frame
    let nextVisIdx = -1;
    for (let i = rp.frame; i < events.length; i += 1) {
      if (!rp.milestonesOnly || this._isReplayMilestone(events[i])) {
        nextVisIdx = i;
        break;
      }
    }
    if (nextVisIdx < 0) {
      // No more visible milestones — finish cleanly at end of window
      rp.frame = events.length;
      rp.clockMs = untilMs;
      rp.playing = false;
      rp.skipNote = '';
      rp._warping = false;
      this.render();
      return;
    }

    const nextMs = this._parseReplayMs(events[nextVisIdx].ts) ?? curClock;
    const gapToNext = nextMs - curClock;

    // Auto-warp silent gaps > 22 minutes so there is never boring dead air
    if (rp.compressIdle !== false && gapToNext > 22 * 60_000 && !rp._warping) {
      rp._warping = true;
      rp.skipNote = `跳过 ${fmtCompactDuration(gapToNext)} 空窗`;
      rp.clockMs = Math.max(curClock, nextMs - 20_000);
      rp.frame = this._replayFrameForClock(rp.clockMs);
      if (rp.recentHits?.size) {
        for (const [hitId, hitEntry] of Array.from(rp.recentHits.entries())) {
          const hitMs = this._parseReplayMs(hitEntry?.ev?.ts);
          if (hitMs != null && (rp.clockMs - hitMs) > 30 * 60_000) {
            rp.recentHits.delete(hitId);
          }
        }
      }
      this.render();
      this._scheduleReplay();
      return;
    }

    rp._warping = false;
    rp._lastTickFired = false;
    rp.skipNote = '';
    const stepMs = Math.round(2.0 * 60_000 * speed);
    const targetClock = Math.min(untilMs, Math.max(curClock + stepMs, gapToNext <= 30_000 ? nextMs : curClock + stepMs));
    const prevFrame = rp.frame;
    const nextFrame = this._replayFrameForClock(targetClock);
    rp.clockMs = targetClock;

    if (nextFrame > prevFrame) {
      const fired = events.slice(prevFrame, nextFrame);
      const hasVisible = fired.some(ev => !rp.milestonesOnly || this._isReplayMilestone(ev));
      if (hasVisible) {
        this._prepareReplayTransition(fired);
        rp.frame = nextFrame;
        rp._lastTickFired = true;
        this._recordReplayBurstHits(fired, {replace: false});
        this.render();
        this._scheduleReplay();
        return;
      }
      // Silent background events only (bee focus / non-milestone updates)
      rp.frame = nextFrame;
    }

    // Smooth playhead glide without full DOM rebuild between milestones
    this._updatePlayheadDomOnly();
    this._scheduleReplay();
  }

  _stepReplayMilestone(dir) {
    const rp = this.replay;
    if (!rp?.active) return;
    const events = this._replayEvents();
    const vis = this._replayVisibleIndices();
    const {sinceMs, untilMs} = this._replayWindowBounds();
    rp.skipNote = '';
    rp._warping = false;

    if (dir > 0) {
      const nextIdx = vis.find(idx => idx >= rp.frame);
      if (nextIdx === undefined) {
        rp.frame = events.length;
        rp.clockMs = untilMs;
        rp.playing = false;
        this.render();
        return;
      }
      const fired = events.slice(rp.frame, nextIdx + 1);
      this._prepareReplayTransition(fired);
      rp.frame = nextIdx + 1;
      rp.clockMs = this._parseReplayMs(events[nextIdx].ts) ?? rp.clockMs ?? sinceMs;
      this._recordReplayBurstHits([events[nextIdx]], {replace: true});
      if (rp.frame >= events.length) rp.playing = false;
      this.render();
      return;
    }

    // Step backward to previous visible milestone
    const prevIndices = vis.filter(idx => idx < Math.max(0, rp.frame - 1));
    this._replayPrevRects = this._captureReplayCardRects();
    this._replayPendingArcs = [];
    rp.pulseStations = new Set();
    if (!prevIndices.length) {
      rp.frame = 0;
      rp.clockMs = sinceMs;
      rp.recentHits = new Map();
      rp.lastMilestoneEv = null;
      this.render();
      return;
    }
    const targetIdx = prevIndices[prevIndices.length - 1];
    rp.frame = targetIdx + 1;
    rp.clockMs = this._parseReplayMs(events[targetIdx].ts) ?? sinceMs;
    this._recordReplayBurstHits([events[targetIdx]], {replace: true});
    this.render();
  }

  _goReplayFrame(frame) {
    const rp = this.replay;
    if (!rp?.active) return;
    const events = this._replayEvents();
    const {sinceMs} = this._replayWindowBounds();
    const next = Math.max(0, Math.min(events.length, Math.trunc(Number(frame) || 0)));
    const prev = rp.frame;
    if (next > prev && (next - prev) <= 8) {
      const fired = events.slice(prev, next);
      this._prepareReplayTransition(fired);
      rp.frame = next;
      rp.clockMs = next > 0 ? (this._parseReplayMs(events[next - 1].ts) ?? sinceMs) : sinceMs;
      this._recordReplayBurstHits(fired, {replace: true});
    } else {
      // A distant seek replaces the frame. Animating intervening card positions
      // here would give the next single-step transition a false starting point.
      this._replayPrevRects = null;
      this._replayPendingArcs = [];
      rp.pulseStations = new Set();
      rp.frame = next;
      rp.clockMs = next > 0 ? (this._parseReplayMs(events[next - 1].ts) ?? sinceMs) : sinceMs;
      if (next > 0) {
        const lastEv = events[next - 1];
        this._recordReplayBurstHits([lastEv], {replace: true});
      } else {
        rp.recentHits = new Map();
        rp.lastMilestoneEv = null;
      }
    }
    rp.skipNote = '';
    rp._warping = false;
    if (next >= events.length) rp.playing = false;
    this.render();
  }

  _seekReplayTimePct(pct1000) {
    const rp = this.replay;
    if (!rp?.active) return;
    const clamped = Math.max(0, Math.min(1000, Number(pct1000) || 0));
    const events = this._replayEvents();
    const {sinceMs, spanMs} = this._replayWindowBounds();
    const targetMs = sinceMs + (clamped / 1000) * spanMs;
    const nextFrame = this._replayFrameForClock(targetMs);
    this._replayPrevRects = this._captureReplayCardRects();
    this._replayPendingArcs = [];
    rp.pulseStations = new Set();
    rp.clockMs = targetMs;
    rp.frame = nextFrame;
    rp.skipNote = '';
    rp._warping = false;
    rp.recentHits = new Map();
    rp.lastMilestoneEv = null;
    // Highlight the most recent visible milestone at or before targetMs
    for (let i = nextFrame - 1; i >= 0; i -= 1) {
      if (!rp.milestonesOnly || this._isReplayMilestone(events[i])) {
        this._recordReplayBurstHits([events[i]], {replace: true});
        break;
      }
    }
    if (nextFrame >= events.length) rp.playing = false;
    this.render();
  }

  _toggleReplayPlay() {
    const rp = this.replay;
    if (!rp?.data) return;
    if (rp.playing) {
      rp.playing = false;
      rp.skipNote = '';
      rp._warping = false;
      this.render();
      this._scheduleReplay();
      return;
    }
    const {sinceMs, untilMs} = this._replayWindowBounds();
    if (rp.frame >= this._replayEvents().length && (rp.clockMs ?? 0) >= untilMs) {
      rp.frame = 0;
      rp.clockMs = sinceMs;
      rp.recentHits = new Map();
      rp.lastMilestoneEv = null;
    }
    rp.playing = true;
    this.render();
    this._scheduleReplay();
  }

  _setReplaySpeed(speed) {
    const rp = this.replay;
    const val = Number(speed);
    if (!rp || !REPLAY_SPEEDS.includes(val)) return;
    rp.speed = val;
    this._syncReplayUrl();
    this.render();
    this._scheduleReplay();
  }

  _captureReplayCardRects() {
    const rects = new Map();
    const stage = this.shadowRoot?.querySelector('.kb-replay-stage') || this.shadowRoot?.querySelector('.kb-board');
    if (!stage) return rects;
    const stageRect = stage.getBoundingClientRect();
    this.shadowRoot?.querySelectorAll('[data-open-item]').forEach(el => {
      const id = el.getAttribute('data-open-item');
      if (!id) return;
      const r = el.getBoundingClientRect();
      rects.set(id, {
        left: r.left - stageRect.left,
        top: r.top - stageRect.top,
        width: r.width,
        height: r.height,
        cx: r.left - stageRect.left + r.width / 2,
        cy: r.top - stageRect.top + r.height / 2,
      });
    });
    return rects;
  }

  _captureReplayCardStations() {
    const map = new Map();
    this.shadowRoot?.querySelectorAll('[data-open-item]').forEach(el => {
      const id = el.getAttribute('data-open-item');
      const st = el.closest('[data-station]')?.getAttribute('data-station')
        || el.closest('[data-column]')?.getAttribute('data-column')
        || '';
      if (id && st) map.set(id, st);
    });
    return map;
  }

  _applyReplayFlip(prevRects) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const stage = this.shadowRoot?.querySelector('.kb-replay-stage') || this.shadowRoot?.querySelector('.kb-board');
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const duration = this._replayFlipDuration();
    const moved = [];
    this.shadowRoot?.querySelectorAll('[data-open-item]').forEach(el => {
      const id = el.getAttribute('data-open-item');
      const before = prevRects.get(id);
      if (!before) return;
      const r = el.getBoundingClientRect();
      const dx = before.left - (r.left - stageRect.left);
      const rawDy = before.top - (r.top - stageRect.top);
      if (Math.abs(dx) < 4 && Math.abs(rawDy) < 4) return;
      const dy = Math.max(-340, Math.min(340, rawDy));
      const isHit = Boolean(this._replayHitForItem(id));
      const isRising = rawDy > 20 || Math.abs(dx) > 20;
      moved.push({el, dx, dy, isHit, isRising});
    });
    if (!moved.length) return;
    for (const {el, dx, dy, isHit, isRising} of moved) {
      el.style.transition = 'none';
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      el.style.zIndex = isHit ? '8' : (isRising ? '5' : '2');
      if (isHit || isRising) el.classList.add('kb-replay-rising');
    }
    void stage.offsetHeight;
    requestAnimationFrame(() => {
      for (const {el} of moved) {
        el.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = 'translate(0, 0)';
      }
      setTimeout(() => {
        for (const {el} of moved) {
          el.style.transition = '';
          el.style.transform = '';
          el.style.zIndex = '';
          el.classList.remove('kb-replay-rising');
        }
      }, duration + 60);
    });
  }

  _drawReplayArcs(prevRects) {
    const arcs = this._replayPendingArcs || [];
    this._replayPendingArcs = [];
    if (!arcs.length) return;
    const stage = this.shadowRoot?.querySelector('.kb-replay-stage');
    if (!stage) return;
    const svg = stage.querySelector('.kb-flow-arcs');
    if (!svg) return;
    const sr = stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    svg.setAttribute('viewBox', `0 0 ${Math.round(sr.width)} ${Math.round(sr.height)}`);

    const ns = 'http://www.w3.org/2000/svg';
    const created = [];

    for (const arc of arcs.slice(0, 6)) {
      const cardEl = stage.querySelector(`[data-open-item="${CSS.escape(arc.itemId)}"]`);
      if (!cardEl) continue;
      const cr = cardEl.getBoundingClientRect();
      const x2 = cr.left - sr.left + cr.width / 2;
      const y2 = cr.top - sr.top + 5;

      let x1, y1;
      if (arc.type === 'resource') {
        const mEl = stage.querySelector(`[data-machine-key="${arc.machineKey}"]`);
        if (!mEl) continue;
        const mr = mEl.getBoundingClientRect();
        x1 = mr.left - sr.left + mr.width / 2;
        y1 = mr.bottom - sr.top;
      } else {
        const prev = prevRects?.get(arc.itemId);
        if (prev) {
          x1 = prev.cx;
          y1 = prev.top + 5;
        } else if (arc.fromStation) {
          const key = CSS.escape(arc.fromStation);
          const colEl = stage.querySelector(`[data-station="${key}"], [data-column="${key}"]`);
          if (!colEl) continue;
          const colR = colEl.getBoundingClientRect();
          x1 = colR.left - sr.left + colR.width / 2;
          y1 = colR.top - sr.top + 48;
        } else {
          continue;
        }
      }

      const dist = Math.hypot(x2 - x1, y2 - y1);
      if (dist < 18) continue;
      const midX = (x1 + x2) / 2;
      const lift = Math.min(96, Math.max(36, dist * 0.34));
      const midY = arc.type === 'rework'
        ? Math.max(y1, y2) + lift * 0.65
        : Math.min(y1, y2) - lift;
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;

      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', `kb-arc-path is-${arc.type}${arc.isRoom ? ' is-room' : ''}`);
      svg.appendChild(path);
      created.push(path);

      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('r', arc.type === 'resource' ? '3.5' : '4');
      dot.setAttribute('class', `kb-arc-spark is-${arc.type}${arc.isRoom ? ' is-room' : ''}`);
      const anim = document.createElementNS(ns, 'animateMotion');
      anim.setAttribute('dur', arc.type === 'resource' ? '0.95s' : '0.78s');
      anim.setAttribute('repeatCount', '1');
      anim.setAttribute('fill', 'freeze');
      anim.setAttribute('path', d);
      dot.appendChild(anim);
      svg.appendChild(dot);
      created.push(dot);
    }

    if (created.length) {
      setTimeout(() => {
        for (const el of created) el.remove();
      }, 1100);
    }
  }

  _afterReplayRender() {
    const prev = this._replayPrevRects;
    this._replayPrevRects = null;
    this._replayPrevStations = null;
    if (!this.replay?.active || this.replay.inspectItemId) return;
    // Draw arcs BEFORE FLIP transforms mutate element rects, so targets use final layout coordinates.
    this._drawReplayArcs(prev);
    if (prev) this._applyReplayFlip(prev);
  }

  _formatLocalDatetimeInput(ms) {
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  _formatLocalIsoWithOffset(localStr, {endOfMinute = false} = {}) {
    const m = String(localStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return '';
    const [, yy, mm, dd, hh, mi, ssRaw] = m;
    const d = new Date(Number(yy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), ssRaw ? Number(ssRaw) : 0);
    if (!Number.isFinite(d.getTime())) return '';
    const offMin = -d.getTimezoneOffset();
    const sign = offMin >= 0 ? '+' : '-';
    const absOff = Math.abs(offMin);
    const pad = n => String(n).padStart(2, '0');
    const sec = ssRaw || (endOfMinute && mi === '59' ? '59' : '00');
    return `${yy}-${mm}-${dd}T${hh}:${mi}:${sec}${sign}${pad(Math.floor(absOff / 60))}:${pad(absOff % 60)}`;
  }

  _toggleReplayRangePopover() {
    const rp = this.replay;
    if (!rp?.active) return;
    rp.rangePopOpen = !rp.rangePopOpen;
    rp.rangeError = '';
    if (rp.rangePopOpen) {
      const {sinceMs, untilMs} = this._replayWindowBounds();
      rp.rangeSinceDraft = this._formatLocalDatetimeInput(sinceMs);
      rp.rangeUntilDraft = this._formatLocalDatetimeInput(untilMs);
    }
    this.render();
  }

  _applyReplayCustomRange(sinceIso, untilIso) {
    const rp = this.replay;
    if (!rp?.active) return;
    const sMs = Date.parse(sinceIso);
    const uMs = Date.parse(untilIso);
    if (!Number.isFinite(sMs) || !Number.isFinite(uMs)) {
      rp.rangeError = '请选择完整的开始与结束时间';
      this.render();
      return;
    }
    if (sMs >= uMs) {
      rp.rangeError = '开始时间必须早于结束时间';
      this.render();
      return;
    }
    const spanHours = (uMs - sMs) / 3600_000;
    if (spanHours > 31 * 24) {
      rp.rangeError = '单次固定区间最长支持 31 天';
      this.render();
      return;
    }
    rp.rangePopOpen = false;
    rp.tagPopOpen = false;
    rp.rangeError = '';
    clearTimeout(this._replayTimer);
    this._loadReplay(Math.max(1, Math.round(spanHours)), {
      since: sinceIso,
      until: untilIso,
      autoPlay: !rp.reportOpen,
    });
  }

  _applyReplayRangePreset(presetKey) {
    const rp = this.replay;
    if (!rp?.active) return;
    const now = new Date();
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
    const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 0);
    const mondayOffset = (now.getDay() + 6) % 7; // Mon=0 .. Sun=6
    let sMs;
    let uMs;
    let endOfMin = true;
    if (presetKey === 'this_week') {
      const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset);
      sMs = startOfDay(mon).getTime();
      uMs = now.getTime();
      endOfMin = false;
    } else if (presetKey === 'last_week') {
      const lastMon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset - 7);
      const lastSun = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset - 1);
      sMs = startOfDay(lastMon).getTime();
      uMs = endOfDay(lastSun).getTime();
    } else if (presetKey === 'last_7_days') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      sMs = startOfDay(start).getTime();
      uMs = endOfDay(now).getTime();
    } else if (presetKey === 'pin_current') {
      const b = this._replayWindowBounds();
      sMs = b.sinceMs;
      uMs = b.untilMs;
      endOfMin = false;
    } else {
      return;
    }
    const sStr = this._formatLocalDatetimeInput(sMs);
    const uStr = this._formatLocalDatetimeInput(uMs);
    const sinceIso = this._formatLocalIsoWithOffset(sStr, {endOfMinute: false});
    const untilIso = this._formatLocalIsoWithOffset(uStr, {endOfMinute: endOfMin});
    this._applyReplayCustomRange(sinceIso, untilIso);
  }

  _computeReplayCounterBumps(snap) {
    const rp = this.replay;
    if (!rp?.active || !snap) return {};
    const c = snap.counters || {};
    const stagePassed = {};
    for (const s of (snap.stageFlow || [])) stagePassed[s.key] = s.passed || 0;
    const cur = {
      frame: rp.frame || 0,
      bees: snap.activeBeeCount || 0,
      human: c.human || 0,
      stage: c.stage || 0,
      doc: c.doc || 0,
      cr: c.cr || 0,
      to_review: c.to_review || 0,
      resolved: c.resolved || 0,
      stopped: c.stopped || 0,
      stagePassed,
    };
    const prev = rp._prevBumpState;
    if (!prev || cur.frame < prev.frame) {
      rp._prevBumpState = cur;
      rp._counterBumps = {ts: 0, deltas: {}, stagePassed: {}};
      return rp._counterBumps;
    }
    if (cur.frame === prev.frame) {
      // Keep recent bump visible across immediate UI re-renders (e.g. within 950ms)
      if (rp._counterBumps && (Date.now() - rp._counterBumps.ts) < 950) return rp._counterBumps;
      return {ts: 0, deltas: {}, stagePassed: {}};
    }
    const deltas = {};
    for (const k of ['bees', 'human', 'stage', 'doc', 'cr', 'to_review', 'resolved', 'stopped']) {
      const diff = cur[k] - (prev[k] || 0);
      if (diff > 0) deltas[k] = diff;
    }
    const stDeltas = {};
    for (const k of Object.keys(stagePassed)) {
      const diff = stagePassed[k] - (prev.stagePassed?.[k] || 0);
      if (diff > 0) stDeltas[k] = diff;
    }
    rp._prevBumpState = cur;
    rp._counterBumps = {ts: Date.now(), deltas, stagePassed: stDeltas};
    return rp._counterBumps;
  }
};

export class KanbanReplayElement extends replayPlayback(HTMLElement) {}
