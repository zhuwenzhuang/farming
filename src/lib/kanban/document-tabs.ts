import type { KanbanDetail } from '../../../shared/kanban'

export const docTabs = { design: 'agent', walkthrough: 'walkthrough', test_report: 'test' } as const
const documentLabels = {
  design: ['设计说明', 'Design'],
  walkthrough: ['代码导读', 'Walkthrough'],
  test_report: ['测试报告', 'Test report'],
} as const
export type DocumentKind = keyof NonNullable<KanbanDetail['docs']>

export function escapeDocumentText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Native and embedded readers share the original tab IDs. Project documents
 * use their declared keys and remain readable after their stage has passed. */
export function cardDocumentTabs(item: KanbanDetail, zh: boolean, evidence = '') {
  const bindings = new Map<string, { label: string; writable: boolean }>()
  for (const stage of item.stage_budget?.stages || []) {
    for (const step of stage.substeps || []) {
      if (step.document) bindings.set(step.document, {
        label: step.label, writable: item.column === 'doing' && stage.status === 'current',
      })
    }
  }
  const kinds = new Set([
    ...(!item.issue_type ? Object.keys(docTabs) : []),
    ...bindings.keys(), ...Object.keys(item.docs || {}), ...Object.keys(item.document_revisions || {}),
  ])
  const summary = {
    key: 'human', kind: null, label: zh ? '当前说明' : 'Summary', writable: false, revision: item.current_summary,
    body: item.current_summary?.body_md || (item.review_md?.trim() ? item.review_md : item.context_md) || '',
  }
  return [summary, ...Array.from(kinds, kind => {
    const original = kind === 'design' || kind === 'walkthrough' || kind === 'test_report' ? kind : null
    const binding = bindings.get(kind)
    const revision = item.docs?.[kind]
    return {
      key: original ? docTabs[original] : kind, kind, revision,
      label: original ? documentLabels[original][zh ? 0 : 1] : binding?.label || kind,
      writable: binding ? binding.writable : !!original,
      body: revision?.body_md || (kind === 'design' ? item.context_md : kind === 'test_report' ? evidence : '') || '',
    }
  })]
}

export function cardDocuments(item: KanbanDetail, evidence = '') {
  return Object.fromEntries(cardDocumentTabs(item, true, evidence).map(tab => [tab.key, tab.body]))
}

export function renderDocumentTabs(item: KanbanDetail, tab: string, zh: boolean, evidence = '', editable = false) {
  const entries = cardDocumentTabs(item, zh, evidence)
  const buttons = entries.map(({ key, kind, label, revision, body }) => {
    const version = kind && revision?.version
    const suffix = Number.isInteger(version) ? ' (v' + version + ')' : kind && body.trim() && !revision ? ' ·' : ''
    return `<button type="button" role="tab" aria-selected="${key === tab}" class="kb-doc-tab ${key === tab ? 'active' : ''}" data-detail-tab="${escapeDocumentText(key)}">${escapeDocumentText(label)}${suffix}</button>`
  }).join('')
  const current = entries.find(entry => entry.key === tab)
  let edit = ''
  if (editable && current?.kind && current.writable) {
    const prefix = current.revision ? (zh ? '更新' : 'Update ') : (zh ? '+ 编写' : '+ Write ')
    edit = `<button type="button" class="kb-btn sm" data-edit-doc="${escapeDocumentText(current.kind)}">${prefix}${escapeDocumentText(current.label)}</button>`
  }
  return `<div class="kb-doc-toolbar"><div class="kb-doc-tabs" role="tablist" aria-label="${zh ? '阅读视角切换' : 'Card documents'}">${buttons}</div>${edit}</div>`
}
