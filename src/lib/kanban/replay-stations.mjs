import { cardQuery } from './board-card.mjs';
import { agentShortName, beeSvg, honeyPotSvg, humanIconSvg } from './agent-bee.mjs';
import { compactStageLabel } from './stage-rail.mjs';
import { fmtCompactDuration } from './replay-element.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function replayPeople(humans, avatar = (_, size) => humanIconSvg(size), formatTime = value => new Date(value).toLocaleString()) {
  return humans?.length
      ? `<div class="kb-human-list">${humans.slice(0, 2).map(h => {
          const tip = [h.name, h.action, h.summary, h.updated_at ? formatTime(h.updated_at) : ''].filter(Boolean).join(' · ');
          return `<div class="kb-human-chip" title="${esc(tip)}">
            ${avatar(h, 22)}
            <div class="kb-human-body">
              <div class="kb-human-head">
                <span class="kb-human-name">${esc(h.name)}</span>
                ${h.action ? `<span class="kb-human-role">${esc(h.action)}</span>` : ''}
              </div>
              ${h.summary ? `<div class="kb-human-sub">${esc(h.summary)}</div>` : ''}
            </div>
          </div>`;
        }).join('')}</div>`
      : '';
}

export function renderMilestoneRibbonHtml(pop, {live = false, fading = false, title = '', compact = false} = {}) {
  if (!pop || !pop.title) return '';
  const tone = pop.tone || 'updated';
  const icons = {
    stage: '✓',
    done: '✓',
    moved: '→',
    rework: '↺',
    stop: '×',
    resource: '⚡',
    resource_release: '○',
    cr: '↗',
    doc: '✦',
    evidence: '◆',
    review: '◎',
    human: humanIconSvg(12),
    locked: '🔒',
    created: '+',
    muted: '·',
    updated: '·',
  };
  const icon = icons[tone] || '·';
  const detail = (!compact && pop.detail) ? `<span class="kb-rb-detail">${esc(pop.detail)}</span>` : '';
  return `<div class="kb-card-ribbon kb-pt-${esc(tone)}${live ? ' is-live' : ''}${fading ? ' is-fading' : ''}" title="${esc(title || pop.title)}"><span class="kb-rb-ico" aria-hidden="true">${icon}</span><span class="kb-rb-title">${esc(pop.title)}</span>${detail}</div>`;
}

export function replayPipeCard(it, {minimal = false, focusedId, hit, effort, formatResourcePillLabel = r => r.label || r.resource_id, formatResourcePillTitle = r => r.purpose || formatResourcePillLabel(r), formatTitleText = esc, humanAvatarHtml = () => humanIconSvg(14), formatAgentName = agentShortName, substeps, formatRibbonTitle = String, zh = true} = {}) {
  const prio = it.priority || 'medium';
  const score = Number.isFinite(Number(it.value_score)) ? Math.round(Number(it.value_score)) : null;
  const bees = it.active_agents || [];
  const primaryBee = bees[0] || null;
  const extraBees = Math.max(0, bees.length - 1);
  const humans = it._replayHumans || [];
  const primaryHuman = humans[0] || null;
  const resList = it._replayResources || [];
  const isFocused = Boolean(focusedId && focusedId === it.id);

  if (minimal) {
    const hasWorking = bees.some(b => b.mode === 'working');
    const isResolved = it.column === 'done' && (it.outcome === 'resolved' || !it.outcome);
    const resLabel = resList.length ? formatResourcePillLabel(resList[0]) : '';
    const resTitle = resList.length ? formatResourcePillTitle(resList[0]) : '';
    const eff = effort;
    const turnsTxt = eff?.total_turns ? `${eff.total_turns}轮` : '';
    const minBeeHtml = primaryBee
      ? `<span class="kb-min-bee" title="@${esc(formatAgentName(primaryBee))}">${beeSvg(primaryBee.bee_color, primaryBee.mode)}</span>`
      : '';
    const minHumanHtml = primaryHuman
      ? `<span class="kb-min-human" title="${esc(`${primaryHuman.name}${primaryHuman.action ? ' · ' + primaryHuman.action : ''}`)}">${humanAvatarHtml(primaryHuman, 14)}</span>`
      : '';
    const minHoneyHtml = isResolved
      ? `<span class="kb-min-honey" title="${zh ? '已解决交付' : 'Delivered'}">${honeyPotSvg(13)}</span>`
      : '';
    const cls = `kb-card kb-pipe-card is-minimal${hasWorking ? ' is-working-quiet' : ''}${isResolved ? ' is-honey-done' : ''}${isFocused ? ' kb-replay-focus' : ''}`;
    return `<a class="${cls}" href="${esc(location.pathname)}${esc(cardQuery(it.id))}" data-open-item="${esc(it.id)}" aria-label="${esc(it.id + ' · ' + it.title)}" title="${esc(`${zh ? '点击暂停并查看' : 'Pause and open'} ${it.id}\n${it.title}`)}">
      <div class="kb-pc-head">
        <span class="kb-pc-id" title="${esc(it.id)}">${esc(it.id)}</span>
        ${minBeeHtml}${minHumanHtml}${minHoneyHtml}
        ${turnsTxt ? `<span class="kb-pc-dwell">${esc(turnsTxt)}</span>` : ''}
      </div>
      <div class="kb-pc-title">${formatTitleText(it.title)}</div>
      ${resLabel ? `<div class="kb-pc-res-row"><span class="kb-pc-res is-quiet" title="${esc(resTitle)}">${esc(resLabel)}</span></div>` : ''}
    </a>`;
  }

  const dwellTxt = it._replayDwellMs >= 60_000 ? fmtCompactDuration(it._replayDwellMs) : '';

  const hitCls = hit ? ` kb-replay-hit kb-hit-${esc(hit.tone || hit.kind)}` : '';

  const isResHit = Boolean(hit?.pop?.tone === 'resource');
  const resPillsHtml = resList.length
    ? `<div class="kb-pc-res-row">${resList.slice(0, 2).map(r => `<span class="kb-pc-res ${r.resource_type === 'environment' ? 'is-env' : 'is-room'}${isResHit ? ' is-fresh' : ''}" title="${esc(formatResourcePillTitle(r))}">${esc(formatResourcePillLabel(r))}</span>`).join('')}</div>`
    : '';
  const beeHtml = primaryBee
    ? `<span class="kb-pc-bee is-${primaryBee.mode === 'resting' ? 'resting' : 'working'}" title="@${esc(formatAgentName(primaryBee))}${primaryBee.focus ? ' · ' + esc(primaryBee.focus) : ''}"><span class="kb-pc-bee-svg">${beeSvg(primaryBee.bee_color, primaryBee.mode)}</span><span class="kb-pc-bname">${esc(formatAgentName(primaryBee))}</span>${extraBees ? `<span class="kb-pc-bmore">+${extraBees}</span>` : ''}</span>`
    : '';
  const humanHtml = primaryHuman
    ? `<span class="kb-pc-human" title="${esc(`${primaryHuman.name}${primaryHuman.action ? ' · ' + primaryHuman.action : ''}${primaryHuman.summary ? '\n' + primaryHuman.summary : ''}`)}">${humanAvatarHtml(primaryHuman, 16)}<span class="kb-pc-hname">${esc(primaryHuman.name)}</span>${primaryHuman.action ? `<span class="kb-pc-hact">${esc(primaryHuman.action)}</span>` : ''}</span>`
    : '';

  const refinePips = substeps?.steps?.length ? `<span class="kb-pc-rpips" title="${esc(substeps.label)}">${substeps.steps.map(s =>
    `<span class="kb-rpip is-${esc(s.status || 'pending')}" title="${esc(s.label)}"></span>`).join('')}</span>` : '';
  const isResolvedDone = it.column === 'done' && (it.outcome === 'resolved' || !it.outcome);
  const showScore = score != null && !(it.column === 'done' && !isResolvedDone);
  const outPill = (it.column === 'done' && it.outcome_label)
    ? `<span class="kb-pc-out is-${esc(it.outcome || 'resolved')}">${isResolvedDone ? `<span class="kb-out-honey">${honeyPotSvg(11)}</span>` : ''}${esc(it.outcome_label)}</span>`
    : '';
  const suppressResRibbon = Boolean(isResHit && resList.length > 0);
  const pipePop = (hit?.pop && !suppressResRibbon)
    ? {...hit.pop, title: formatRibbonTitle(hit.pop.title || '')}
    : null;
  const ribbonHtml = pipePop
    ? renderMilestoneRibbonHtml(pipePop, {title: hit.ev?.summary || hit.pop?.title || '', compact: true})
    : '';

  const cls = `kb-card kb-pipe-card kb-val-${esc(prio)}${it.archived ? ' is-archived-card' : ''}${bees.some(b => b.mode === 'working') ? ' has-working-bee' : ''}${primaryHuman ? ' has-human-actor' : ''}${hitCls}${isFocused ? ' kb-replay-focus' : ''}`;
  return `<a class="${cls}" href="${esc(location.pathname)}${esc(cardQuery(it.id))}" data-open-item="${esc(it.id)}" aria-label="${esc(it.id + ' · ' + it.title)}" title="${esc(`${zh ? '点击暂停回放并查看' : 'Pause and open'} ${it.id}\n${it.id}${showScore ? ` (${score}${zh ? '分' : ' points'})` : ''} · ${it.title}${it.impact_metric ? '\n' + it.impact_metric : ''}`)}">
    <div class="kb-pc-head">
      <span class="kb-pc-id" title="${esc(it.id)}">${esc(it.id)}</span>
      ${showScore ? `<span class="kb-pc-score kb-prio-${esc(prio)}">${score}</span>` : ''}
      ${outPill}
      ${(!outPill && it._replayRewinds) ? `<span class="kb-ft-rewind" title="${zh ? '回退返工' : 'Rewinds'} ${Number(it._replayRewinds)}">↺${it._replayRewinds}</span>` : ''}
      ${(!outPill && dwellTxt) ? `<span class="kb-pc-dwell">${esc(dwellTxt)}</span>` : ''}
    </div>
    <div class="kb-pc-title">${formatTitleText(it.title)}</div>
    ${(beeHtml || humanHtml || refinePips) ? `<div class="kb-pc-foot">${beeHtml}${humanHtml}${refinePips}</div>` : ''}
    ${resPillsHtml}
    ${ribbonHtml}
  </a>`;
}

export function replayFlowBoard(snap, {stations, rp, renderCard, renderCompanion, companion = false, bumps = null, zh = true, highPriority = item => item.priority === 'high'}) {
  const focusedId = rp.focusedItemId || '';
  const d = bumps?.deltas || {};
  const stBumps = bumps?.stagePassed || {};
  const buckets = Object.fromEntries(stations.map(s => [s.key, []]));
  for (const it of snap.items) {
    (buckets[it._replayStation] || buckets.backlog).push(it);
  }
  for (const key of Object.keys(buckets)) {
    const doneOutcomeRank = it => (key === 'done' && it.outcome && it.outcome !== 'resolved') ? 1 : 0;
    buckets[key].sort((a, b) =>
      ((a.id === focusedId ? -1 : 0) - (b.id === focusedId ? -1 : 0))
      || (a._replayFloatRank - b._replayFloatRank)
      || (doneOutcomeRank(a) - doneOutcomeRank(b))
      || (Boolean(a.is_blocked) - Boolean(b.is_blocked))
      || ((Number(b.value_score) || 0) - (Number(a.value_score) || 0))
      || String(a.id).localeCompare(String(b.id))
    );
  }
  const pulseSet = rp.pulseStations || new Set();
  const renderStationCards = (stKey) => {
    const list = buckets[stKey] || [];
    if (!list.length) return '<div class="kb-st-empty">—</div>';
    const activeList = [];
    const idleList = [];
    for (const it of list) {
      if (it.id === focusedId || it._replayTouched || it._replayFloatRank <= 1) activeList.push(it);
      else idleList.push(it);
    }
    const shouldFold = Boolean(
      rp.activeOnly
      && stKey === 'backlog'
      && !(rp.expandedIdleCols && rp.expandedIdleCols.has(stKey))
      && idleList.length > 4
    );
    if (!shouldFold) return list.map(it => renderCard(it)).join('');
    const head = activeList.length
      ? activeList.map(it => renderCard(it)).join('')
      : '<div class="kb-st-empty">' + (zh ? '无变动' : 'No changes') + '</div>';
    return `${head}<button type="button" class="kb-replay-idle-fold is-slim" data-replay-expand-idle="${esc(stKey)}">+${idleList.length} ${zh ? '静置' : 'inactive'}</button>`;
  };

  const stationCols = stations.map(st => {
    const list = buckets[st.key] || [];
    const sf = snap.stageFlowMap?.[st.key] || null;
    const isBottleneck = Boolean(sf?.isBottleneck);
    const isPulsed = pulseSet.has(st.key);
    const hasFocused = Boolean(focusedId && list.some(it => it.id === focusedId));
    let metaHtml = '';
    if (sf) {
      const dwellTxt = sf.avgDwellMs != null ? fmtCompactDuration(sf.avgDwellMs) : '—';
      const passBump = stBumps[st.key] || 0;
      metaHtml = `<div class="kb-st-meta">
        <span class="kb-fd-pass ${sf.passed ? '' : 'is-zero'}${(isPulsed || passBump) ? ' is-pop' : ''}">✓${sf.passed}${passBump ? `<em class="kb-bump-delta is-tiny">+${passBump}</em>` : ''}</span>
        ${sf.stopped ? `<span class="kb-fd-stop">×${sf.stopped}</span>` : ''}
        <span class="kb-st-dwell" title="${zh ? '平均停留时间' : 'Average dwell time'}">${esc(dwellTxt)}</span>
      </div>`;
    } else if (st.key === 'backlog' && snap.counters) {
      const hiCnt = list.filter(highPriority).length;
      metaHtml = `<div class="kb-st-meta"><span class="kb-st-hi">${zh ? '高优' : 'High'} ${hiCnt}</span><span class="kb-st-dwell">+${snap.counters.created || 0} ${zh ? '新建' : 'new'}</span></div>`;
    } else if (st.key === 'review' && snap.counters) {
      metaHtml = `<div class="kb-st-meta"><span class="kb-fd-pass ${snap.counters.to_review ? '' : 'is-zero'}${(isPulsed || d.to_review) ? ' is-pop' : ''}">+${snap.counters.to_review || 0} ${zh ? '送审' : 'submitted'}${d.to_review ? `<em class="kb-bump-delta is-tiny">+${d.to_review}</em>` : ''}</span></div>`;
    } else if (st.key === 'done' && snap.counters) {
      const resN = snap.counters.resolved || 0;
      const stopN = snap.counters.stopped || 0;
      metaHtml = `<div class="kb-st-meta"><span class="kb-fd-pass is-honey-pass ${resN ? '' : 'is-zero'}${d.resolved ? ' is-pop' : ''}" title="${zh ? '本窗口新增已解决产出' : 'Resolved in window'}">${honeyPotSvg(11)}${resN}${d.resolved ? `<em class="kb-bump-delta is-tiny">+${d.resolved}</em>` : ''}</span>${stopN ? `<span class="kb-fd-stop" title="${zh ? '本窗口新增止损（不成立 / 重复 / 暂缓）' : 'Stopped in window'}">×${stopN}</span>` : ''}</div>`;
    }

    const activeCnt = list.filter(it => it.id === focusedId || it._replayTouched || it._replayFloatRank <= 1).length;
    const isExpandedIdle = Boolean(rp.expandedIdleCols && rp.expandedIdleCols.has(st.key));
    const wipLabel = (rp.activeOnly && st.key === 'backlog' && !isExpandedIdle && activeCnt < list.length && (list.length - activeCnt) > 4)
      ? `${activeCnt}/${list.length}`
      : String(list.length);

    const isEmpty = list.length === 0;
    const cleanName = st.key === 'review' ? st.label.replace(/^◎\s*/u, '') : st.label;
    const nameHtml = st.key === 'done'
      ? `<span class="kb-st-honey-ico">${honeyPotSvg(15)}</span><span>${esc(cleanName)}</span>`
      : (st.key === 'review'
        ? `<span class="kb-st-rev-ico">${humanIconSvg(14)}</span><span>${esc(cleanName)}</span>`
        : esc(st.group === 'pipe' && st.label === st.fullLabel ? compactStageLabel(cleanName) : cleanName));
    return `<div class="kb-station is-${esc(st.group)}${st.key === 'done' ? ' is-honey-station' : ''}${st.key === 'review' ? ' is-review-station' : ''}${isBottleneck ? ' is-bottleneck' : ''}${isEmpty ? ' is-empty-st' : ' has-items'}${hasFocused ? ' has-focused-card' : ''}" data-station="${esc(st.key)}">
      <div class="kb-st-head" title="${esc(st.fullLabel)}">
        <div class="kb-st-top">
          <span class="kb-st-name">${nameHtml}</span>
          <span class="kb-st-wip">${esc(wipLabel)}</span>
        </div>
        ${metaHtml}
      </div>
      <div class="kb-st-cards">${renderStationCards(st.key)}</div>
    </div>`;
  }).join('');

  if (companion) {
    return renderCompanion(snap, {
      bumps,
      stageHtml: `<div class="kb-replay-stage is-companion">
        <section class="kb-pipeline is-companion" aria-label="看板状态 · 产线流量">
          ${stationCols}
        </section>
        <svg class="kb-flow-arcs" aria-hidden="true"></svg>
      </div>`,
    });
  }

  // Give occupied stations more room while keeping empty stations visible.
  const gridTracks = stations.map(st =>
    (buckets[st.key] && buckets[st.key].length > 0) ? 'minmax(var(--kb-station-min, 112px), 1.4fr)' : 'minmax(64px, 0.54fr)'
  ).join(' ');

  return `<div class="kb-replay-stage">
    <div class="kb-board-scroll is-replay is-zoom-flow">
      <section class="kb-pipeline" style="grid-template-columns:${gridTracks}" aria-label="${zh ? '看板产线流量图' : 'Stage flow'}">
        ${stationCols}
      </section>
    </div>
    <svg class="kb-flow-arcs" aria-hidden="true"></svg>
  </div>`;
}
