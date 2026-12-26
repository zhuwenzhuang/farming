const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const compactStageLabels = new Map([
  ['specification', 'Spec'],
  ['implementation', 'Impl'],
  ['verification', 'Verify'],
  ['documentation', 'Docs'],
  ['configuration', 'Config'],
]);

export function compactStageLabel(label) {
  return compactStageLabels.get(String(label ?? '').trim().toLowerCase()) ?? label;
}

export function fmtCompactTokens(tokens) {
  if (tokens === null || tokens === undefined) return '';
  const n = Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

function buildStageBudgetTooltip(sb) {
  if (!sb || typeof sb !== 'object') return '';
  const lines = [];
  const totTok = fmtCompactTokens(sb.total_tokens);
  lines.push(`累计投入：${sb.total_turns || 0} 轮${totTok ? ` · ${totTok} tokens` : ''}`);
  for (const st of (sb.stages || [])) {
    if (!st.turns && st.status === 'pending') continue;
    const tokS = fmtCompactTokens(st.tokens);
    const progS = (st.status === 'current' && st.progress !== null && st.progress !== undefined) ? ` · 进度估计 ${st.progress}%` : '';
    const mark = st.exceeded ? ' [超支待复盘]' : (st.status === 'current' ? ' [当前]' : '');
    lines.push(`${st.index}.${st.label}：${st.turns}/${st.budget_turns} 轮${tokS ? ` (${tokS} tok)` : ''}${progS}${mark}`);
  }
  return lines.join('\n');
}

export function renderStageRail(it, options = {}) {
  const sb = it.stage_budget;
  const rd = sb?.refine_detail;
  const zh = options.zh !== false;
  const unit = zh ? '轮' : ' turns';
  const isExceeded = Boolean(it.column === 'doing' && sb && sb.exceeded);
  let miniStagesHtml = '';
  let refineTrayHtml = '';
  const showMiniStages = sb && Array.isArray(sb.stages) && (
    it.column === 'backlog'
    || it.column === 'doing'
    || it.column === 'review'
    || (sb.done_count || 0) > 0
    || (sb.total_turns || 0) > 0
  );
  if (showMiniStages) {
    const stagesArr = sb.stages;
    const peekStageKey = options.peek || null;
    const autoSubstageKey = sb.active_substage_stage || null;
    const targetSubstageKey = options.peek === null ? null : peekStageKey || autoSubstageKey;
    const targetStageObj = targetSubstageKey ? stagesArr.find(s => s.key === targetSubstageKey) : null;

    const nodesHtml = stagesArr.map((st, sIdx) => {
      const progInfo = (st.status === 'current' && st.progress !== null && st.progress !== undefined) ? ` · 完成度估计 ${st.progress}%` : '';
      const revInfo = st.rewinds ? ` · 迭代回退 ${st.rewinds}次` : '';
      const subInfo = Array.isArray(st.substeps) && st.substeps.length
        ? `\n子阶段：${st.substeps.map(x => `${x.status === 'done' ? '✓' : (x.status === 'na' ? '–' : (x.status === 'current' ? '◉' : (x.status === 'gap' ? '!' : '○')))}${x.label}${x.status === 'na' ? '(免)' : ''}`).join(' / ')}\n（点击圆点展开/收起子阶段）`
        : '';
      const stepTip = `${st.index}. ${st.label}：${st.turns}/${st.budget_turns} 轮${fmtCompactTokens(st.tokens) ? ` · ${fmtCompactTokens(st.tokens)} tok` : ''}${progInfo}${revInfo}${st.exceeded ? ' (超支待复盘)' : ''}${subInfo}`;
      const dotCls = st.exceeded
        ? 'is-exceeded'
        : (st.just_done
          ? 'is-done is-just-done'
          : (st.substeps_has_gap
            ? 'is-revisit'
            : (st.status === 'current' ? 'is-current' : (st.status === 'done' ? 'is-done' : (st.status === 'revisit' ? 'is-revisit' : '')))));
      const peekCls = (peekStageKey === st.key) ? ' is-peeking' : '';
      const inspectable = Boolean(options.keyboard && st.substeps?.length);
      const tag = inspectable ? 'button' : 'span';
      const attrs = inspectable ? `type="button" aria-label="${esc(st.label + ' · ' + st.status)}" aria-expanded="${targetSubstageKey === st.key}"` : '';
      const dotHtml = `<${tag} ${attrs} class="kb-node-dot ${dotCls}${peekCls}" data-peek-item="${esc(it.id)}" data-peek-stage="${esc(st.key)}" title="${esc(stepTip)}"></${tag}>`;
      if (sIdx === stagesArr.length - 1) return dotHtml;
      const nextSt = stagesArr[sIdx + 1];
      const lineDone = st.status === 'done' && (nextSt.status === 'done' || nextSt.status === 'current');
      const lineProg = (st.status === 'current' && typeof st.progress === 'number' && st.progress > 0)
        ? Math.min(100, Math.max(0, st.progress))
        : 0;
      const lineFill = (!lineDone && lineProg > 0)
        ? `<span class="kb-node-line-fill ${st.exceeded ? 'is-exceeded' : ''}" style="width:${lineProg}%"></span>`
        : '';
      return `${dotHtml}<span class="kb-node-line ${lineDone ? 'is-done' : ''}">${lineFill}</span>`;
    }).join('');

    const showStageSubTray = Boolean(
      targetStageObj && Array.isArray(targetStageObj.substeps) && targetStageObj.substeps.length > 0
    );
    let readout = '';
    let fullReadout = '';
    let readoutTone = isExceeded ? 'is-exceeded' : '';
    const doneCnt = Number(sb.done_count || 0);
    const totalTurns = Number(sb.total_turns || 0);
    const totTok = fmtCompactTokens(sb.total_tokens);
    const turnsTxt = totalTurns > 0 ? `${zh ? '共' : ''}${totalTurns}${unit}${totTok ? ` · ${totTok}` : ''}` : '';
    const verifySt = stagesArr[0] || null;
    if (it.column === 'doing') {
      const current = stagesArr.find(s => s.key === sb.current_stage) || stagesArr.find(s => s.status === 'current');
      const fullName = sb.current_label || it.stage_label || current?.label || '';
      const shortName = current && fullName === current.label && (current.short_label || options.shortLabels?.[current.key]);
      const stName = shortName || compactStageLabel(fullName);
      const limit = sb.budget_turns ?? current?.budget_turns;
      const used = sb.current_turns ?? current?.turns ?? 0;
      const progress = sb.current_progress ?? current?.progress;
      if (limit) {
        const tokShort = fmtCompactTokens(sb.current_tokens);
        const hasProg = progress != null;
        const stHead = stName ? (hasProg ? `${stName} ${progress}% · ` : `${stName} · `) : (hasProg ? `${progress}% · ` : '');
        if (isExceeded) {
          readout = `${stHead}${zh ? '超支' : 'Over budget'} ${used}/${limit}${unit}`;
        } else {
          const totSuffix = totalTurns > used ? ` · ${zh ? '总' : 'Total '}${totalTurns}` : '';
          readout = `${stHead}${used}/${limit}${unit}${tokShort ? ` · ${tokShort}` : totSuffix}`;
        }
      } else if (stName) {
        readout = turnsTxt ? `${stName} · ${turnsTxt}` : stName;
      } else if (turnsTxt) {
        readout = turnsTxt;
      }
      if (stName && stName !== fullName) fullReadout = fullName + readout.slice(stName.length);
    } else if (it.column === 'review') {
      if (rd && rd.has_any && !rd.all_done && !showStageSubTray) {
        const base = rd.has_gap ? (zh ? '复审有缺口' : 'Review gap') : (zh ? '子阶段待补' : 'Incomplete substeps');
        readout = turnsTxt ? `${base} · ${turnsTxt}` : base;
        readoutTone = 'is-missing';
      } else if (turnsTxt) {
        readout = turnsTxt;
      }
    } else if (it.column === 'backlog') {
      const hint = options.backlogHint?.(verifySt, doneCnt) || sb.backlog_hint;
      if (hint) {
        const base = zh ? hint.zh : hint.en;
        readout = hint.tone === 'muted' ? turnsTxt || base : [base, turnsTxt].filter(Boolean).join(' · ');
        readoutTone = 'is-' + hint.tone;
      } else readout = turnsTxt;
    } else if (turnsTxt) {
      readout = turnsTxt;
    }
    miniStagesHtml = `<div class="kb-mini-stages" title="${esc(buildStageBudgetTooltip(sb))}">
      <div class="kb-node-track">${nodesHtml}</div>
      ${readout ? `<span class="kb-mini-readout ${readoutTone}"${fullReadout ? ` title="${esc(fullReadout)}"` : ''}>${esc(readout)}</span>` : ''}
    </div>`;

    if (showStageSubTray) {
      const subList = targetStageObj.substeps;
      const shortLabel = targetStageObj.short_label || options.shortLabels?.[targetStageObj.key] || compactStageLabel(targetStageObj.label);
      const trayCls = targetStageObj.substeps_has_gap
        ? 'has-gap'
        : ((it.column === 'doing' && sb.current_stage === targetStageObj.key) ? 'is-active' : '');
      const stepsInline = subList.map((rs, rIdx) => {
        const ico = rs.status === 'done' ? '✓' : (rs.status === 'na' ? '–' : (rs.status === 'current' ? '◉' : (rs.status === 'gap' ? '!' : '○')));
        const cls = rs.status === 'done' ? 'is-done' : (rs.status === 'na' ? 'is-na' : (rs.status === 'current' ? 'is-cur' : (rs.status === 'gap' ? 'is-gap' : 'is-pending')));
        const stHint = options.stepHint?.(rs) || '';
        const detail = [rs.required === false && (zh ? '可选' : 'Optional'), `${rs.owner_label || ''}${stHint}`, rs.description].filter(Boolean).join(' · ');
        const tip = `${rs.index == null ? '' : rs.index + '. '}${rs.label}${detail ? ' · ' + detail : ''}${rs.note ? '\n' + rs.note : ''}`;
        const itemHtml = `<span class="kb-rstep-inline ${cls}" title="${esc(tip)}">${ico}${esc(compactStageLabel(rs.label))}</span>`;
        if (rIdx >= subList.length - 1) return itemHtml;
        const sep = rs.join === '∥' ? '∥' : '›';
        return `${itemHtml}<span class="kb-rstep-arrow${rs.join === '∥' ? ' is-parallel' : ''}" aria-hidden="true">${sep}</span>`;
      }).join('');
      const closePeekBtn = peekStageKey
        ? `<button type="button" class="kb-subtray-close" data-peek-close="${esc(it.id)}" aria-label="${zh ? '收起子阶段' : 'Close substeps'}" title="${zh ? '收起临时预览' : 'Close substeps'}" >×</button>`
        : '';
      refineTrayHtml = `<div class="kb-refine-tray ${trayCls}" data-stage-subtray="${esc(targetStageObj.key)}" aria-label="${esc(targetStageObj.label)}${zh ? '子阶段' : ' substeps'}">
        <span class="kb-refine-tray-label" title="${esc(targetStageObj.label)}">↳ ${esc(shortLabel)}</span>
        <div class="kb-refine-tray-steps">${stepsInline}</div>
        ${closePeekBtn}
      </div>`;
    }
  }
  return miniStagesHtml + refineTrayHtml;
}
