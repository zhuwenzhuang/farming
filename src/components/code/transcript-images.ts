import type { Element, ElementContent, Root } from 'hast'

type Image = { url: string; label: string }
export type TranscriptImageTarget = { items: Image[]; index: number; label: string }
type Layout = { prose: boolean; items?: Image[] }

declare module 'hast' {
  interface ElementData {
    transcriptImage?: TranscriptImageTarget
    transcriptGallery?: Layout
    transcriptBlockMedia?: boolean
  }
}

export function hastContainsEmbeddedMedia(
  node: Element | undefined,
  isPlayable: (source: string) => boolean,
): boolean {
  if (!node) return false
  for (const child of node.children) {
    if (child.type !== 'element') continue
    if (child.tagName === 'img') {
      const source = child.properties?.src
      if (typeof source === 'string' && isPlayable(source)) return true
      continue
    }
    if (hastContainsEmbeddedMedia(child, isPlayable)) return true
  }
  return false
}

function text(nodes: ElementContent[]): string {
  return nodes.map(node => node.type === 'text' ? node.value
    : node.type === 'element' ? text(node.children) : '').join('')
}

// Plan the gallery on the Markdown tree before React renders any paragraph.
// A link and an embed can resolve to the same authorized workspace file.
export function rehypeTranscriptImages(options: {
  resolve: (source: string, embedded: boolean) => string
  fallback: (source: string) => string
  isPlayable?: (source: string) => boolean
}) {
  return (tree: Root) => {
    const seen = new Map<string, TranscriptImageTarget>()
    function imageLink(child: Element) {
      const embedded = child.tagName === 'img'
      const source = embedded ? child.properties.src
        : child.tagName === 'a' && !child.properties['data-agent-reference'] ? child.properties.href : null
      if (typeof source !== 'string' || !source) return
      const url = options.resolve(source, embedded)
      if (!url) return
      const label = (embedded ? String(child.properties.alt || '') : text(child.children)).trim() || options.fallback(source)
      return { url, label }
    }
    // A list made entirely of images is another common gallery syntax. Leave
    // lists with task markers, prose, code, other files or nested lists intact.
    function imageList(node: Element) {
      const entries: Element[] = []
      const onlyImages = (children: ElementContent[]): boolean => children.every(child => {
        if (child.type === 'text') return !child.value.trim()
        if (child.type !== 'element') return false
        if (['li', 'p', 'strong', 'em', 'del'].includes(child.tagName)) return onlyImages(child.children)
        if (child.tagName === 'br') return true
        if (!imageLink(child)) return false
        entries.push(child)
        return true
      })
      if (!onlyImages(node.children) || !entries.length) return
      node.tagName = 'p'
      node.properties = {}
      node.children = entries
    }
    function blocks(parent: Root | Element) {
      let group: Layout | undefined
      for (const node of parent.children) {
        if (node.type === 'text' && !node.value.trim()) continue
        if (node.type !== 'element') { group = undefined; continue }
        if (node.tagName === 'ul' || node.tagName === 'ol') imageList(node)
        if (['blockquote', 'ul', 'ol', 'li'].includes(node.tagName)) blocks(node)
        if (node.tagName !== 'p' && node.tagName !== 'li') { group = undefined; continue }
        if (node.tagName === 'p' && options.isPlayable && hastContainsEmbeddedMedia(node, options.isPlayable)) {
          node.data ??= {}
          node.data.transcriptBlockMedia = true
        }
        if (node.tagName === 'li') group = undefined
        const layout: Layout = { prose: false }
        let images = 0
        let separator = false
        const collect = (children: ElementContent[]) => {
          for (const child of children) {
            if (child.type === 'text') {
              const value = child.value.trim()
              if (value && /^[·•、,，|/]+$/.test(value)) separator = true
              else if (value) layout.prose = true
              continue
            }
            if (child.type !== 'element' || child.tagName === 'br') continue
            if (['em', 'strong', 'del'].includes(child.tagName)) {
              collect(child.children)
              continue
            }
            const image = imageLink(child)
            if (!image) { layout.prose = true; continue }
            const { url, label } = image
            images++
            const prior = seen.get(url)
            if (!prior) {
              group ??= layout
              const items = group.items ??= []
              const index = items.push({ url, label }) - 1
              seen.set(url, { items, index, label })
            }
            const reference = seen.get(url)!
            child.data ??= {}
            child.data.transcriptImage = { ...reference, label }
          }
        }
        collect(node.children)
        if (!images) { group = undefined; continue }
        // Image captions already label a gallery. A row of only image links
        // joined by separators doesn't need a second copy of every caption.
        if (separator && images < 2) layout.prose = true
        // Keep the strip after the final caption, never between sentences.
        if (layout.prose && group && group !== layout) {
          layout.items = group.items
          delete group.items
          group = layout
        }
        node.data ??= {}
        node.data.transcriptGallery = layout
        if (node.tagName === 'li') group = undefined
      }
    }
    blocks(tree)
  }
}
