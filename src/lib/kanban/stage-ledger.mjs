import { fmtCompactTokens } from './stage-rail.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function renderStageLedger(it, zh = true) {
  const sb = it.stage_budget || null;
  if (it.column === 'review' || !sb || !Array.isArray(sb.stages) || (it.column !== 'doing' && !(sb.total_turns > 0))) return '';
  const hasTok = sb.total_tokens > 0;
  const rows = sb.stages.map(st => {
    const rCls = st.exceeded ? 'is-exceeded' : (st.status === 'current' ? 'is-current' : '');
    const progCell = st.status === 'done' ? '100%' : (st.status === 'current' && st.progress !== null && st.progress !== undefined ? `${st.progress}%` : '—');
    const turnCell = st.status === 'current' || st.turns > 0 ? `${st.turns ?? 0}/${st.budget_turns ?? '—'}` : `—/${st.budget_turns ?? '—'}`;
    const tokCell = hasTok ? (fmtCompactTokens(st.tokens) || '—') : '';
    return `<tr class="${rCls}"><td>${esc(st.label)}</td><td>${esc(progCell)}</td><td>${esc(turnCell)}</td>${hasTok ? `<td>${esc(tokCell)}</td>` : ''}</tr>`;
  }).join('');
  return `<div class="kb-prop-row" style="align-items:flex-start">
    <span class="kb-prop-key" style="padding-top:3px">${zh ? '阶段投入' : 'Stage usage'}</span>
    <div class="kb-prop-val" style="width:100%">
      <table class="kb-ledger-table" aria-label="${zh ? '各阶段进度、轮次与Token投入' : 'Stage progress, turns and tokens'}">
        <thead><tr><th>${zh ? '阶段' : 'Stage'}</th><th>${zh ? '进度' : 'Progress'}</th><th>${zh ? '轮次' : 'Turns'}</th>${hasTok ? '<th>Token</th>' : ''}</tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td>${zh ? '合计' : 'Total'}</td><td></td><td>${esc(sb.total_turns || 0)}${zh ? '轮' : ''}</td>${hasTok ? `<td>${esc(fmtCompactTokens(sb.total_tokens) || '0')}</td>` : ''}</tr></tfoot>
      </table>
    </div>
  </div>`;
}
