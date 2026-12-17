import { createReplayView } from './replay-view.mjs';
import { replayPlayback } from './replay-element.mjs';

const laneLabels = { backlog: 'Backlog', doing: 'Doing', review: 'Review', done: 'Done' };
const nativeKinds = { move: 'moved', close: 'moved', reopen: 'moved', append: 'evidence' };
const eventTime = event => Date.parse(event.ts);

// Native mutations carry exact post-write cards. Embedded recordings carry ordered patches.
function nativeWindow(history) {
  const cards = new Map(history.baseline.map(card => [card.id, card]));
  const workflow = new Map();
  const decorate = card => {
    for (const stage of card.stage_budget?.stages || []) workflow.set(stage.key, stage);
    return { ...card, stage: card.stage_budget?.current_stage || '' };
  };
  const initial_items = history.baseline.map(decorate);
  const occurrences = new Map();
  const events = history.events.map(event => {
    const old = cards.get(event.id);
    const next = event.card || old;
    const kind = nativeKinds[event.action] || event.action;
    const card = next && decorate(next);
    const patch = {};
    if (event.card) {
      for (const key of ['column', 'title', 'priority', 'tags', 'archived', 'stage']) {
        const from = key === 'stage' ? old?.stage_budget?.current_stage : old?.[key];
        if (from !== card[key]) patch[key] = { from, to: card[key] };
      }
      cards.set(event.id, event.card);
    }
    const key = [event.at, event.id, event.action].join('/');
    const ordinal = occurrences.get(key) || 0;
    occurrences.set(key, ordinal + 1);
    return { id: key + '/' + ordinal, ts: event.at, item_id: event.id, kind, action: event.action, actor: event.actor, pop: event.pop,
      agent_id: event.actor && event.actor !== 'user' ? event.actor : undefined,
      actor_kind: event.actor === 'user' ? 'human' : 'agent', patch,
      from_column: old?.column, to_column: next?.column, from_stage: old?.stage_budget?.current_stage,
      to_stage: card?.stage, item_snapshot: kind === 'created' ? card : null, native_card: event.card,
      milestone: ['created', 'stage', 'move', 'close', 'reopen', 'doc'].includes(event.action) };
  });
  return { initial_items, events, workflow: [...workflow.values()],
    window: { since: events[0]?.ts, until: events.at(-1)?.ts } };
}

// The React surface hosts the same clock, seek, waveform, transition and snapshot
// implementation that the embedded board inherits. Only DOM ownership differs.
export function createReplaySession(history, preferences, root, notify) {
  const imported = history.recording && preferences.source !== 'native';
  const data = imported ? history.recording : nativeWindow(history);
  const catalog = data.workflow;
  const labels = Object.fromEntries(catalog.map(s => [s.key, s.short_label || s.label]));
  const positions = Object.fromEntries(['backlog', ...catalog.map(s => s.key), 'review', 'done'].map((key, i) => [key, i]));
  const outcomes = Object.fromEntries([...data.initial_items, ...data.events.flatMap(e => e.item_snapshot ? [e.item_snapshot] : [])]
    .filter(card => card.outcome && card.outcome_label).map(card => [card.outcome, card.outcome_label]));
  const View = createReplayView(null, { stages: catalog.map(s => [s.key, s.label]), stageLabels: labels, outcomeLabels: outcomes,
    stageSteps: Object.fromEntries(catalog.map(s => [s.key, s.substeps])),
    columnLabels: laneLabels, stationIndex: positions }, replayPlayback(class {}));
  class Session extends View {
    get shadowRoot() { return root(); }
    render() { notify(); }
    _updatePlayheadDomOnly() { notify(); }
    _replayShortResourceLabel(type, id) { return data.resources_seen?.find(r => r.resource_type === type && r.resource_id === id)?.label || id; }
  }
  const projector = new Session();
  projector.replay = { data, active: true, frame: 0 };
  const full = data.events;
  const start = Math.max(Date.parse(data.window.since) || 0, Date.parse(preferences.since) || 0);
  const end = Math.min(Date.parse(data.window.until) || start, Date.parse(preferences.until) || Infinity);
  const tag = preferences.tag;
  const state = new Map(data.initial_items.map(card => [card.id, card]));
  let initialFrame = 0;
  const events = [];
  for (const [index, event] of full.entries()) {
    const time = eventTime(event);
    if (time < start) initialFrame = index + 1;
    if (time > end) break;
    const before = state.get(event.item_id);
    const after = { ...(event.item_snapshot || before) };
    for (const [field, change] of Object.entries(event.patch || {})) after[field] = change.to;
    if (event.item_id) state.set(event.item_id, after);
    const includedBefore = !tag || !!before?.tags?.includes(tag);
    const includedAfter = !tag || !!after.tags?.includes(tag);
    if (time >= start && (includedBefore || includedAfter)) events.push({ ...event, index });
  }
  const player = new Session();
  player.replay = { active: true, data: { ...data, window: { since: new Date(start).toISOString(), until: new Date(Math.max(start, end)).toISOString() }, events },
    frame: 0, clockMs: start, recentHits: new Map(), speed: preferences.speed, timeMode: preferences.mode,
    compressIdle: preferences.compressIdle, milestonesOnly: preferences.milestonesOnly };
  const frameCounts = [{}];
  for (const event of events) {
    const counts = { ...frameCounts.at(-1) };
    const increment = key => { counts[key] = (counts[key] || 0) + 1; };
    increment(event.kind);
    if (event.actor_kind === 'human') increment('human');
    if (event.kind === 'moved' && event.to_column === 'review') increment('to_review');
    if (event.kind === 'moved' && event.to_column === 'done') increment((event.patch?.outcome?.to || event.native_card?.outcome || 'resolved') === 'resolved' ? 'resolved' : 'stopped');
    frameCounts.push(counts);
  }
  player.replay.data.stats = frameCounts.at(-1);
  const visible = () => player._replayVisibleIndices();
  const exactCards = frame => {
    const cards = new Map(history.baseline.map(card => [card.id, card]));
    for (let i = 0; i < frame; i++) {
      const card = history.events[i].card;
      if (card) cards.set(card.id, card);
    }
    return [...cards.values()];
  };
  const snapshot = (frame, time) => {
    const snap = projector._replaySnapshot({ frameOverride: frame, clockMsOverride: time });
    if (!imported) {
      const projected = new Map(snap.items.map(card => [card.id, card]));
      snap.items = exactCards(frame).map(card => {
        const state = projected.get(card.id);
        return { ...state, ...card, active_agents: card.active_agents || [], _replayFloatRank: card.active_agents?.length ? 0 : state?._replayFloatRank };
      });
      snap.activeBeeCount = new Set(snap.items.flatMap(card => (card.active_agents || []).filter(a => a.alive !== false).map(a => a.agent_id))).size;
    }
    else for (const item of snap.items) {
      for (const r of item._replayResources) r.label = projector._replayShortResourceLabel(r.resource_type, r.resource_id);
      for (const stage of item.stage_budget.stages) {
        const spec = catalog.find(s => s.key === stage.key);
        stage.label = spec?.label || stage.label;
        stage.short_label = labels[stage.key];
      }
    }
    return snap;
  };
  const frameAt = frame => frame ? events[frame - 1].index + 1 : initialFrame;
  const allTags = new Set(data.initial_items.flatMap(card => card.tags || []));
  for (const event of full) for (const value of event.item_snapshot?.tags || event.patch?.tags?.to || []) allTags.add(value);
  const pause = () => { player.replay.playing = false; clearTimeout(player._replayTimer); };
  function seek(frame) { pause(); player._goReplayFrame(frame); }
  return {
    events, tags: [...allTags].sort(), start, end, imported: !!imported, window: data.window,
    get skipNote() { return player.replay.skipNote; },
    get frame() { return player.replay.frame; }, get playing() { return !!player.replay.playing; },
    get clock() { return player.replay.clockMs; }, visible,
    snapshot() { return snapshot(frameAt(player.replay.frame), player.replay.clockMs); },
    status(snap, zh) {
      const selected = { ...snap, counters: frameCounts[player.replay.frame] };
      return player.renderReplayStatus(selected, player._computeReplayCounterBumps(selected), zh);
    },
    waveform() { return player._renderReplayPulseWaveform(events); },
    finishTransition() {
      // Native stations namespace stage keys separately from lanes.
      for (const arc of player._replayPendingArcs || []) {
        for (const key of ['fromStation', 'toStation']) if (Object.hasOwn(labels, arc[key])) arc[key] = 'stage:' + arc[key];
      }
      player._afterReplayRender();
    },
    activate() { player.replay.active = true; },
    seek, seekTime(time) {
      const bounded = Math.max(start, Math.min(end, time));
      seek(player._replayFrameForClock(bounded));
      player.replay.clockMs = bounded;
    },
    step(direction) { pause(); player._stepReplayMilestone(direction); },
    toggle() {
      const last = visible().at(-1);
      if (last === undefined) return;
      if (!player.replay.playing && player.replay.frame > last) player._goReplayFrame(0);
      player._toggleReplayPlay();
    },
    pause, dispose() { pause(); player.replay.active = false; },
  };
}
