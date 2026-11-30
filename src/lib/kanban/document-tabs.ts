import type { KanbanDetail } from '../../../shared/kanban'

export const documentTabs = ['human', 'agent', 'walkthrough', 'test'] as const
export type DocumentTab = typeof documentTabs[number]

const labels = {
  human: ['当前说明', 'Summary'],
  agent: ['设计说明', 'Design'],
  walkthrough: ['代码导读', 'Walkthrough'],
  test: ['测试报告', 'Test report'],
} as const

export function cardDocuments(item: KanbanDetail, evidence = '') {
  return {
    human: item.current_summary?.body_md || (item.review_md?.trim() ? item.review_md : item.context_md) || '',
    agent: item.docs?.design?.body_md || item.context_md || '',
    walkthrough: item.docs?.walkthrough?.body_md || '',
    test: item.docs?.test_report?.body_md || evidence,
  }
}

/** The embedded page and the native view bind the same four original document tabs. */
export function renderDocumentTabs(item: KanbanDetail, tab: DocumentTab, zh: boolean, evidence = '', editable = false) {
  const docs = { human: null, agent: item.docs?.design, walkthrough: item.docs?.walkthrough, test: item.docs?.test_report }
  const buttons = documentTabs.map(key => {
    const version = docs[key]?.version
    const hint = key === 'agent' && item.context_md?.trim() || key === 'test' && evidence
    const suffix = Number.isInteger(version) ? ' (v' + Number(version) + ')' : hint && !docs[key] ? ' ·' : ''
    return `<button type="button" role="tab" aria-selected="${key === tab}" class="kb-doc-tab ${key === tab ? 'active' : ''}" data-detail-tab="${key}">${labels[key][zh ? 0 : 1]}${suffix}</button>`
  }).join('')
  let edit = ''
  if (editable && tab !== 'human') {
    const type = tab === 'agent' ? 'design' : tab === 'test' ? 'test_report' : 'walkthrough'
    const prefix = docs[tab] ? (zh ? '更新' : 'Update ') : (zh ? '+ 编写' : '+ Write ')
    edit = `<button type="button" class="kb-btn sm" data-edit-doc="${type}">${prefix}${labels[tab][zh ? 0 : 1]}</button>`
  }
  return `<div class="kb-doc-toolbar"><div class="kb-doc-tabs" role="tablist" aria-label="${zh ? '阅读视角切换' : 'Card documents'}">${buttons}</div>${edit}</div>`
}
