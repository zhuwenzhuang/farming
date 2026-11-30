import { cardDocuments, type DocumentTab } from './document-tabs'
import type { KanbanDetail } from '../../../shared/kanban'

export const docTabs = { design: 'agent', walkthrough: 'walkthrough', test_report: 'test' } as const satisfies Record<string, DocumentTab>
export type DocumentKind = keyof typeof docTabs

function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function renderDocumentEditor(item: KanbanDetail, kind: DocumentKind, zh: boolean, busy = false, evidence = '', hint?: string) {
  const label = hint ?? ({
    design: zh ? '设计说明（Markdown）' : 'Design (Markdown)',
    walkthrough: zh ? '代码导读（Markdown）' : 'Walkthrough (Markdown)',
    test_report: zh ? '测试报告（Markdown）' : 'Test report (Markdown)',
  }[kind])
  const html = escape(cardDocuments(item, evidence)[docTabs[kind]])
  return `<form data-doc-form style="margin-bottom:16px">
    <div class="kb-field">
      <label>${escape(label)}<textarea class="kb-textarea tall" name="body_md" required>${html}</textarea></label>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
      <button type="button" class="kb-btn sm" data-cancel-doc-edit>${zh ? '取消' : 'Cancel'}</button>
      <button type="submit" class="kb-btn primary sm" ${busy ? 'disabled' : ''}>${zh ? '保存新版本' : 'Save new version'}</button>
    </div>
  </form>`
}
