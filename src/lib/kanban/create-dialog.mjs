const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function fieldHtml(field) {
  const name = esc(field.name);
  const id = 'kb-create-' + name;
  const attrs = ['required', 'min', 'max', 'value', 'placeholder', 'pattern'].flatMap(key => {
    if (field[key] === undefined || field[key] === false) return [];
    return [field[key] === true ? key : `${key}="${esc(field[key])}"`];
  }).join(' ');
  const hint = field.hint ? `<small id="${id}-hint" role="status" class="kb-contribution-meta">${esc(field.hint)}</small>` : '';
  const common = `id="${id}" name="${name}" ${attrs}${hint ? ` aria-describedby="${id}-hint"` : ''}`;
  let control;
  if (field.options) {
    control = `<select class="kb-select" ${common}>${field.options.map(([value, label]) =>
      `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select>`;
  } else if (field.type === 'textarea') {
    control = `<textarea class="kb-textarea${field.tall ? ' tall' : ''}" ${field.tall ? 'style="min-height:130px"' : ''} ${common}></textarea>`;
  } else {
    control = `<input class="kb-input" type="${field.type === 'number' ? 'number' : 'text'}" ${common}>`;
  }
  return `<div class="kb-field"><label for="${id}">${esc(field.label)}</label>${control}${hint}</div>`;
}

export function renderCreateDialog(groups, { busy = false, zh = true } = {}) {
  const title = zh ? '新建看板条目' : 'New card';
  return `<div class="kb-modal-backdrop" data-modal-bg>
    <div class="kb-modal" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="kb-modal-head"><h2>${title}</h2><button type="button" class="kb-btn sm" data-close-modals>${zh ? '关闭' : 'Close'}</button></div>
      <form data-create-form>
        ${groups.map(group => group.length === 1 ? fieldHtml(group[0])
          : `<div class="kb-form-row">${group.map(fieldHtml).join('')}</div>`).join('')}
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="kb-btn" data-close-modals>${zh ? '取消' : 'Cancel'}</button>
          <button type="submit" class="kb-btn primary" ${busy ? 'disabled' : ''}>${zh ? '创建条目' : 'Create card'}</button>
        </div>
      </form>
    </div>
  </div>`;
}
