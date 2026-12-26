import { fmtCompactTokens } from './stage-rail.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function renderStageDetail(it, options = {}) {
  const zh = options.zh !== false;
  const sb = it.stage_budget || null;
  const showStepper = sb && Array.isArray(sb.stages) && (
    it.column === 'backlog'
    || it.column === 'doing'
    || it.column === 'review'
    || (sb.done_count || 0) > 0
    || (sb.total_turns || 0) > 0
  );
  if (!showStepper) return '';
  const activeDetailKey = options.selected === undefined ? sb.active_substage_stage : options.selected;
  const stepsHtml = sb.stages.map((st, sIdx) => {
    const cls = st.exceeded ? 'is-exceeded' : (st.status === 'current' ? 'is-current' : (st.status === 'done' ? 'is-done' : (st.status === 'revisit' ? 'is-revisit' : '')));
    const selCls = activeDetailKey === st.key ? ' is-selected-stage' : '';
    const badgeTxt = st.exceeded ? '!' : (st.status === 'done' ? '✓' : (st.status === 'revisit' ? '↺' : String(st.index ?? sIdx + 1)));
    const tokS = fmtCompactTokens(st.tokens);
    const progS = (st.status === 'current' && st.progress !== null && st.progress !== undefined) ? `${st.progress}% · ` : '';
    let turnTxt = '';
    if (st.status === 'current' && st.turns != null) turnTxt = `${progS}${st.turns}${st.budget_turns == null ? '' : '/' + st.budget_turns}${zh ? '轮' : ' turns'}${tokS ? `·${tokS}` : ''}`;
    else if (st.turns > 0) turnTxt = `${st.turns}${zh ? '轮' : ' turns'}${tokS ? `·${tokS}` : ''}`;
    const content = `<span class="kb-step-circle">${esc(badgeTxt)}</span><span>${esc(st.label)}</span>${turnTxt ? `<span class="kb-step-turns">${esc(turnTxt)}</span>` : ''}`;
    const node = st.substeps?.length
      ? `<button type="button" class="kb-step-node is-clickable ${cls}${selCls}" data-detail-stage="${esc(st.key)}" aria-label="${esc(st.label + ' · ' + st.status)}" aria-expanded="${activeDetailKey === st.key}" title="点击展开/收起「${esc(st.label)}」子阶段">${content}</button>`
      : `<span class="kb-step-node ${cls}">${content}</span>`;
    if (sIdx === sb.stages.length - 1) return node;
    const nextSt = sb.stages[sIdx + 1];
    const connDone = st.status === 'done' && (nextSt.status === 'done' || nextSt.status === 'current');
    const connProg = (st.status === 'current' && typeof st.progress === 'number' && st.progress > 0) ? st.progress : 0;
    const connFill = (!connDone && connProg > 0) ? `<span class="kb-node-line-fill ${st.exceeded ? 'is-exceeded' : ''}" style="width:${connProg}%"></span>` : '';
    return `${node}<span class="kb-step-connector ${connDone ? 'is-done' : ''}">${connFill}</span>`;
  }).join('');
  const alertHtml = sb.exceeded ? (options.budgetAlert?.(sb) ?? `<div class="kb-budget-alert">${zh ? '阶段超出预算' : 'Stage over budget'} · ${esc(sb.current_turns)}/${esc(sb.budget_turns)}</div>`) : '';
  const expandedStage = activeDetailKey ? sb.stages.find(s => s.key === activeDetailKey) : null;
  const showSubstagePanel = Boolean(expandedStage && Array.isArray(expandedStage.substeps) && expandedStage.substeps.length > 0);
  let refinePanelHtml = '';
  if (showSubstagePanel) {
    const metaParts = [...(options.stageNotes?.(expandedStage) || [])];
    const flow = expandedStage.workflow;
    if (flow?.revision) metaParts.push((zh ? '提交版本 ' : 'Revision ') + flow.revision);
    const substeps = expandedStage.substeps;
    const required = substeps.filter(step => step.required !== false);
    const total = expandedStage.substeps_total ?? required.length;
    const done = expandedStage.substeps_done ?? required.filter(s => ['done','na'].includes(s.status)).length;
    const flowPreview = substeps.map((rs, i) => `${rs.label}${i < substeps.length - 1 ? (rs.join === '∥' ? ' ∥ ' : ' › ') : ''}`).join('');
    const tagTxt = expandedStage.substeps_has_gap
      ? (zh ? '存在待修缺口' : 'Missing steps')
      : total === 0 ? (zh ? '全部可选' : 'All optional')
      : total < substeps.length ? `${done}/${total} ${zh ? '必做项已完成' : 'required steps complete'}`
      : (expandedStage.substeps_all_done ? flowPreview : `${done}/${total} ${zh ? '完成' : 'complete'}`);
    const panelCls = expandedStage.substeps_has_gap
      ? 'has-gap'
      : ((it.column === 'doing' && sb.current_stage === expandedStage.key) ? 'is-active' : '');
    const arrowLeft = ((sb.stages.indexOf(expandedStage) + 0.5) * 100 / sb.stages.length) + '%';
    const cardsHtml = substeps.map((rs, index) => {
      const sCls = rs.status === 'done' ? 'is-done' : (rs.status === 'na' ? 'is-na' : (rs.status === 'current' ? 'is-cur' : (rs.status === 'gap' ? 'is-gap' : 'is-pending')));
      const ico = rs.status === 'done' ? '✓' : (rs.status === 'na' ? '–' : (rs.status === 'current' ? '◉' : (rs.status === 'gap' ? '!' : '○')));
      const stLabel = rs.status === 'done'
        ? (zh ? '通过' : 'Passed')
        : (rs.status === 'na'
          ? (options.exemptLabel?.(rs) || (zh ? '不适用' : 'Not applicable'))
          : (rs.status === 'current' ? (zh ? '进行中' : 'In progress') : (rs.status === 'gap' ? (zh ? '待补' : 'Missing') : (zh ? '待开始' : 'Pending'))));
      const ownerCls = rs.owner === 'reviewer' ? 'is-rev' : (rs.owner === 'human' ? 'is-hum' : (rs.owner === 'machine' ? 'is-mac' : 'is-auth'));
      const approval = flow?.approvals.find(entry => entry.slot === rs.key);
      const role = !flow ? '' : rs.owner === 'reviewer' ? (zh ? '评审' : 'Review')
        : rs.owner === 'machine' ? (zh ? '检查' : 'Check') : (zh ? '作者' : 'Author');
      const desc = [rs.required === false && (zh ? '可选' : 'Optional'), approval?.actor, rs.note || rs.description].filter(Boolean).join(' · ');
      const techChipsHtml = options.stepLinks?.(rs) || '';
      return `<div class="kb-refine-dim ${sCls}">
        <div class="kb-refine-dim-top">
          <span class="kb-refine-dim-name"><span class="kb-refine-dot ${sCls}">${ico}</span>${esc(rs.index ?? index + 1)}. ${esc(rs.label)}<span class="kb-sub-owner-pill ${ownerCls}">${esc(rs.owner_label || role)}</span></span>
          <span class="kb-refine-dim-tag ${sCls}">${esc(stLabel)}</span>
        </div>
        <div class="kb-refine-dim-desc">${esc(desc)}</div>
        ${techChipsHtml}
      </div>`;
    }).join('');
    const position = sb.stages.indexOf(expandedStage);
    const stageNum = ['①', '②', '③', '④', '⑤'][position] || `${position + 1}.`;
    refinePanelHtml = `<div class="kb-refine-expand ${panelCls}" style="--kb-sub-arrow-left:${arrowLeft}">
      <div class="kb-refine-head">
        <div class="kb-refine-head-left">
          <span class="kb-refine-head-title">↳ ${stageNum} ${esc(expandedStage.label)} · ${zh ? '子阶段明细' : 'Substeps'}</span>
          <span class="kb-refine-head-tag">${esc(tagTxt)}</span>
        </div>
        <div class="kb-refine-head-right">
          ${metaParts.length ? `<span class="kb-refine-meta">${esc(metaParts.join(' · '))}</span>` : ''}
          <button type="button" class="kb-subpanel-close" data-detail-stage="" aria-label="${zh ? '收起子阶段' : 'Close substeps'}" title="${zh ? '收起子阶段明细' : 'Close substeps'}">${zh ? '收起' : 'Close'}</button>
        </div>
      </div>
      <div class="kb-refine-grid">${cardsHtml}</div>
    </div>`;
  }

  const capRight = !zh ? (sb.current_label || '') : it.column === 'doing'
    ? `当前位于第 ${sb.current_index || 1} 阶段 · ${sb.current_label || ''}${sb.budget_turns ? `（${sb.current_turns || 0}/${sb.budget_turns}轮）` : ''} · 点任意阶段查子步骤`
    : (it.column === 'review' && sb.done_count >= sb.stages.length ? `全部 ${sb.stages.length} 阶段通过 · 点击上方任意阶段查看子步骤` : '点击任意阶段查看子步骤');
  const heading = sb.stages.some(stage => stage.workflow)
    ? (zh ? '工作流程' : 'Workflow')
    : (zh ? '整体研发流程' : 'Development stages');
  return `<div class="kb-stage-zone">
    <div class="kb-stage-zone-cap"><span>${zh ? `${heading}（${sb.stages.length} 阶段）` : `${heading} (${sb.stages.length})`}</span>${capRight ? `<span>${esc(capRight)}</span>` : ''}</div>
    <div class="kb-stage-stepper" style="margin:0" role="group" aria-label="整体研发流程阶段与轮次进度">${stepsHtml}</div>
    ${refinePanelHtml}
  </div>${alertHtml}`;
}
