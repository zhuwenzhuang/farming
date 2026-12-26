import { cardDocumentTabs, escapeDocumentText, type DocumentKind } from './document-tabs'
import type { KanbanDetail } from '../../../shared/kanban'

export { docTabs, type DocumentKind } from './document-tabs'

export function renderDocumentEditor(item: KanbanDetail, kind: DocumentKind, zh: boolean, busy = false, evidence = '', hint?: string) {
  const tab = cardDocumentTabs(item, zh, evidence).find(value => value.kind === kind)
  if (!tab) return ''
  const label = hint ?? tab.label + (zh ? '（Markdown）' : ' (Markdown)')
  const html = escapeDocumentText(tab.body)
  return `<form data-doc-form style="margin-bottom:16px">
    <div class="kb-field">
      <label>${escapeDocumentText(label)}<textarea class="kb-textarea tall" name="body_md" required>${html}</textarea></label>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
      <button type="button" class="kb-btn sm" data-cancel-doc-edit>${zh ? '取消' : 'Cancel'}</button>
      <button type="submit" class="kb-btn primary sm" ${busy ? 'disabled' : ''}>${zh ? '保存新版本' : 'Save new version'}</button>
    </div>
  </form>`
}
