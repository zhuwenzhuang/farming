type ElementFactory<T> = (tag: 'div' | 'main' | 'aside', className: string, label: string | null, ...children: T[]) => T

/** Lay out the navigation, document and properties in both DOM renderers. */
export function detailFrame<T>(element: ElementFactory<T>, options: {
  reviewing: boolean; zh: boolean; navigation: T; article: T; properties: T
}) {
  return element('div', 'kb-detail-wrap' + (options.reviewing ? ' kb-review-detail' : ''), null,
    options.navigation,
    element('div', 'kb-detail-grid', null,
      element('main', 'kb-main-card', null, options.article),
      element('aside', 'kb-side-stack', options.zh ? '条目结构化属性与关联产物' : 'Properties and artifacts', options.properties)))
}

/** Regions have already been rendered by the host. Tags, classes and labels come from the frame above. */
export function embeddedDetailFrame(options: Parameters<typeof detailFrame<string>>[1]) {
  return detailFrame((tag, className, label, ...children) =>
    `<${tag} class="${className}"${label ? ` aria-label="${label}"` : ''}>${children.join('')}</${tag}>`, options)
}
