export type BoardElement<T> = (tag: 'div' | 'header' | 'section' | 'span', attrs: Record<string, string>, ...children: T[]) => T

export function boardHeader<T>(element: BoardElement<T>, title: T, controls: T) {
  return element('header', { class: 'kb-topbar' },
    element('div', { class: 'kb-title-group' }, title), element('div', { class: 'kb-controls' }, controls))
}

export function boardGrid<T>(element: BoardElement<T>, columns: T, zh: boolean) {
  return element('div', { class: 'kb-board-scroll' }, element('section', {
    class: 'kb-board', 'aria-label': zh ? 'Agent 研发看板四列视图' : 'Agent Kanban board',
  }, columns))
}

export function boardColumn<T>(element: BoardElement<T>, key: string, label: T, count: T, cards: T) {
  return element('div', { class: 'kb-col', 'data-column': key },
    element('div', { class: 'kb-col-head' }, element('span', { class: 'kb-col-name' }, label),
      element('span', { class: 'kb-col-count' }, count)), cards)
}

/** Child markup comes from the caller's card and control renderers. */
export const embeddedBoardElement: BoardElement<string> = (tag, attrs, ...children) => {
  const attributes = Object.entries(attrs).map(([k, v]) =>
    `${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`)
  return `<${tag} ${attributes.join(' ')}>${children.join('')}</${tag}>`
}
