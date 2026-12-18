import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronDownGlyph, ChevronRightGlyph, CloseGlyph } from '@/components/IconGlyphs'
import { appPath } from '@/lib/base-path'
import { readingAnchorFingerprint } from '@/lib/reading-anchor'
import type { LargeMarkdownSection } from '@/lib/large-markdown-sections'
import type { CodeCopy } from '../code/copy'

type Props = {
  copy: CodeCopy
  identity: string
  filename: string
  source: string
  sections: LargeMarkdownSection[]
  panelRef: RefObject<HTMLElement | null>
  mountSectionRef: RefObject<((index: number) => void) | null>
  wide: boolean
  isRestoredPosition: (top: number) => boolean
  children: ReactNode
  onJump: (node: HTMLElement | null) => void
  endJump: () => void
}

type Heading = LargeMarkdownSection['headings'][number] & { section: number; node?: HTMLElement }
type Item = Heading & { depth: number; parent: number; key: string }
type Folds = { file: string; collapsed: boolean; branches: string[] }
const storageKey = appPath('/markdown-outline')
function readFolds(): Folds[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return Array.isArray(saved)
      ? saved.filter(
          (entry) =>
            typeof entry?.file === 'string' &&
            typeof entry.collapsed === 'boolean' &&
            Array.isArray(entry.branches),
        )
      : []
  } catch {
    return []
  }
}

function saveFolds(next: Folds) {
  try {
    const recent = readFolds().filter((entry) => entry.file !== next.file)
    if (next.collapsed || next.branches.length) recent.unshift(next)
    localStorage.setItem(storageKey, JSON.stringify(recent.slice(0, 50)))
  } catch {
    /* Keep folding functional when browser storage is unavailable. */
  }
}

const headingSelector = ':is(h1,h2,h3,h4,h5,h6)[id]'
function indexHeadings(panel: HTMLElement, sections: LargeMarkdownSection[], filename: string) {
  const headings: Heading[] = sections.length
    ? sections.flatMap((section, index) => section.headings.map((h) => ({ ...h, section: index })))
    : Array.from(panel.querySelectorAll<HTMLElement>('article ' + headingSelector), (node) => ({
        node,
        section: -1,
        id: node.id,
        level: Number(node.tagName.slice(1)),
        name: (node.textContent || '').replace(/#$/, '').trim(),
      }))
  const named = headings.filter((h) => h.name)
  if (named.length < 2) return { title: filename, items: [] }
  const title =
    named[0]?.level === 1 && !named.slice(1).some((h) => h.level === 1) ? named.shift()!.name : filename
  const ancestors: number[] = []
  const items: Item[] = named.map((heading, i) => {
    while (ancestors.length && named[ancestors[ancestors.length - 1]!]!.level >= heading.level)
      ancestors.pop()
    const parent = ancestors[ancestors.length - 1] ?? -1
    const depth = ancestors.length
    ancestors.push(i)
    return { ...heading, key: readingAnchorFingerprint([heading.id]), depth, parent }
  })
  return { title, items }
}

function headingNode(panel: HTMLElement, item: Item) {
  return (
    item.node ??
    panel.querySelector<HTMLElement>(`[data-section-index="${item.section}"] #${CSS.escape(item.id)}`)
  )
}

function firstAfter(length: number, after: (index: number) => boolean) {
  let low = 0,
    high = length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (after(mid)) high = mid
    else low = mid + 1
  }
  return low
}

function activeHeading(panel: HTMLElement, items: Item[]) {
  if (panel.scrollTop <= 1) return -1
  if (panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1) return items.length - 1
  const top = panel.getBoundingClientRect().top + 48
  if (items[0]?.node)
    return firstAfter(items.length, (i) => items[i]!.node!.getBoundingClientRect().top > top) - 1

  // Only the visible sections exist in the DOM. A continuation section
  // without a heading still belongs to the last heading before it.
  const mounted = panel.querySelectorAll<HTMLElement>('.code-markdown-large-section')
  const section =
    mounted[firstAfter(mounted.length, (i) => mounted[i]!.getBoundingClientRect().top > top) - 1]
  if (!section) return -1
  const sectionIndex = Number(section.dataset.sectionIndex)
  const start = firstAfter(items.length, (i) => items[i]!.section >= sectionIndex)
  const end = firstAfter(items.length, (i) => items[i]!.section > sectionIndex)
  const nodes = section.querySelectorAll<HTMLElement>(headingSelector)
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!
    if (node.getBoundingClientRect().top > top) continue
    for (let j = end - 1; j >= start; j--) if (items[j]!.id === node.id) return j
  }
  return start - 1
}

export function MarkdownOutline({
  copy,
  identity,
  filename,
  source,
  sections,
  panelRef,
  mountSectionRef,
  wide,
  children,
  isRestoredPosition,
  onJump,
  endJump,
}: Props) {
  const root = useRef<HTMLDivElement>(null)
  const picked = useRef<{ index: number; width: number; height: number } | null>(null)
  const [room, setRoom] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [reading, setReading] = useState(false)
  const [{ items, title }, setOutline] = useState<{ items: Item[]; title: string }>({ items: [], title: '' })
  const [folds, setFolds] = useState<Folds>({ file: '', collapsed: false, branches: [] })
  const folded = useMemo(() => new Set(folds.branches), [folds])
  const [active, setActive] = useState(-1)
  const toggle = useRef<HTMLButtonElement>(null)
  const side = room && !wide
  const visible = !dismissed && items.length > 0
  const open = side ? !folds.collapsed : expanded
  const compact = !side && !open
  const label = compact ? (items[active]?.name ?? title) : title
  function changeFolds(next: Folds) {
    setFolds(next)
    saveFolds(next)
  }
  function toggleRoot() {
    if (side) changeFolds({ ...folds, collapsed: !folds.collapsed })
    else setExpanded((value) => !value)
  }
  function jump(index: number) {
    const panel = panelRef.current
    if (!panel) return
    const item = items[index]
    if (item && !item.node) mountSectionRef.current?.(item.section)
    const node = item ? headingNode(panel, item) : null
    if (item && !node) return
    if (!side) {
      setExpanded(false)
      toggle.current?.focus({ preventScroll: true })
    }
    onJump(node)
    if (!item) root.current?.querySelector('.md-list')?.scrollTo(0, 0)
    picked.current = index < 0 ? null : { index, width: panel.clientWidth, height: panel.scrollHeight }
    setActive(index)
  }
  let current = active
  for (let p = items[active]?.parent ?? -1; p >= 0; p = items[p]!.parent) {
    if (folded.has(items[p]!.key)) current = p
  }
  function toggleBranch(key: string) {
    const next = new Set(folded)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    changeFolds({ ...folds, branches: [...next] })
  }
  useLayoutEffect(() => {
    const host = root.current!
    const panel = panelRef.current!
    const measure = () => {
      const gutters = panel.offsetWidth - panel.clientWidth
      setRoom(host.clientWidth - gutters >= 1080)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [panelRef, wide])
  useLayoutEffect(() => {
    setExpanded(false)
  }, [side, wide])
  useLayoutEffect(() => {
    setDismissed(false)
  }, [identity])
  useLayoutEffect(() => {
    setExpanded(false)
    setActive(-1)
    picked.current = null
    const file = readingAnchorFingerprint([identity])
    setFolds(readFolds().find((entry) => entry.file === file) ?? { file, collapsed: false, branches: [] })
    setOutline(indexHeadings(panelRef.current!, sections, filename))
  }, [identity, filename, source, sections, panelRef])
  useLayoutEffect(() => {
    if (!visible) return
    const panel = panelRef.current!
    const update = () => {
      const target = picked.current
      if (target) {
        const item = items[target.index]
        const node = item && headingNode(panel, item)
        if (node) {
          const y = node.getBoundingClientRect().top - panel.getBoundingClientRect().top
          const atEnd = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 1
          const resized = target.width !== panel.clientWidth || target.height !== panel.scrollHeight
          target.width = panel.clientWidth
          target.height = panel.scrollHeight
          if (resized || Math.abs(y - 24) <= 1 || (atEnd && y >= 23)) {
            if (resized && Math.abs(y - 24) > 1) onJump(node)
            setActive(target.index)
            return
          }
        }
        endJump()
      }
      picked.current = null
      setActive(activeHeading(panel, items))
    }
    update()
    panel.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(panel)
    const article = panel.querySelector('article')
    if (article) observer.observe(article)
    const virtual = panel.querySelector('.code-markdown-large-virtual')
    const mutation = new MutationObserver(update)
    if (virtual) mutation.observe(virtual, { childList: true })
    return () => {
      panel.removeEventListener('scroll', update)
      observer.disconnect()
      mutation.disconnect()
    }
  }, [visible, items, panelRef, onJump, endJump])
  useLayoutEffect(() => {
    setReading(false)
    if (side) return
    const panel = panelRef.current!
    const offset = () => Math.max(0, Math.min(panel.scrollTop, panel.scrollHeight - panel.clientHeight))
    let start = offset()
    let hidden = false
    const reset = () => {
      hidden = false
      start = offset()
      setReading(false)
    }
    const onScroll = () => {
      const top = offset()
      // Opening a split view and jumping to a heading also emit scroll events.
      if (top <= 4 || isRestoredPosition(top)) {
        reset()
        return
      }
      if (hidden) {
        start = Math.min(panel.scrollHeight - panel.clientHeight, Math.max(start, top))
        if (start - top >= 14) reset()
      } else {
        start = Math.min(start, top)
        if (top - start >= 12) {
          hidden = true
          start = top
          setExpanded(false)
          setReading(true)
        }
      }
    }
    panel.addEventListener('scroll', onScroll, { passive: true })
    return () => panel.removeEventListener('scroll', onScroll)
  }, [identity, side, panelRef, isRestoredPosition])
  return (
    <div
      ref={root}
      className={side ? 'md-reader side' : reading && !expanded ? 'md-reader reading' : 'md-reader'}
    >
      {visible && (
        <nav className="md-index" aria-label={copy.markdownOutline}>
          <div className={side ? 'md-row md-heading' : 'md-row md-disclosure'}>
            <button
              type="button"
              ref={toggle}
              className="md-branch"
              aria-expanded={open}
              aria-label={copy.markdownToggleHeading(copy.markdownOutline, open)}
              onClick={toggleRoot}
            >
              <span className="code-file-section-chevron" aria-hidden="true">
                {open ? <ChevronDownGlyph /> : <ChevronRightGlyph />}
              </span>
            </button>
            <button
              type="button"
              className="md-jump"
              onClick={compact ? toggleRoot : () => jump(-1)}
              aria-label={compact ? copy.markdownOpenOutline(label) : copy.markdownBackToTitle(title)}
              title={compact ? copy.markdownOpenOutline(label) : copy.markdownBackToTitle(title)}
              aria-current={!compact && active < 0 ? 'location' : undefined}
            >
              <span>{label}</span>
            </button>
            <button
              type="button"
              className="md-close"
              aria-label={copy.markdownCloseOutline}
              title={copy.markdownCloseOutline}
              onClick={() => {
                picked.current = null
                setExpanded(false)
                setDismissed(true)
                panelRef.current?.focus({ preventScroll: true })
              }}
            >
              <CloseGlyph />
            </button>
          </div>
          {open && <OutlineList {...{ items, folded, current, copy, jump, toggleBranch }} />}
        </nav>
      )}
      {children}
    </div>
  )
}

function OutlineList({
  items,
  folded,
  current,
  copy,
  jump,
  toggleBranch,
}: {
  items: Item[]
  folded: Set<string>
  current: number
  copy: CodeCopy
  jump: (index: number) => void
  toggleBranch: (key: string) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const visible = useMemo(() => {
    const result: number[] = []
    let hiddenBelow = Infinity
    items.forEach(({ depth, key }, index) => {
      if (depth > hiddenBelow) return
      result.push(index)
      hiddenBelow = folded.has(key) ? depth : Infinity
    })
    return result
  }, [items, folded])
  const [viewport, setViewport] = useState({ top: 0, height: 0, row: 30 })
  useLayoutEffect(() => {
    const nav = list.current!
    const measure = () => {
      const row = parseFloat(getComputedStyle(nav).getPropertyValue('--md-row-height'))
      setViewport({ top: nav.scrollTop, height: nav.clientHeight, row })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    measure()
    nav.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      nav.removeEventListener('scroll', measure)
    }
  }, [])
  const { row, top, height } = viewport
  const lastPosition = useRef<{ index: number; row: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const nav = list.current!
    // Folding a distant branch should not pull the list back to the reading position.
    const previous = lastPosition.current
    if (previous?.index === current && previous.row === row && previous.height === height) return
    lastPosition.current = { index: current, row, height }
    const y = visible.indexOf(current) * row
    if (y < 0) nav.scrollTop = 0
    else if (y < nav.scrollTop) nav.scrollTop = y
    else if (y + row > nav.scrollTop + nav.clientHeight) nav.scrollTop = y + row - nav.clientHeight
  }, [current, visible, row, height])
  const start = visible.length <= 100 ? 0 : Math.min(visible.length, Math.max(0, Math.floor(top / row) - 10))
  const end =
    visible.length <= 100 ? visible.length : Math.min(visible.length, Math.ceil((top + height) / row) + 10)
  return (
    <div ref={list} className="md-list">
      <div style={{ paddingBlockStart: start * row, paddingBlockEnd: (visible.length - end) * row }}>
        {visible.slice(start, end).map((i) => {
          const { key, name, depth } = items[i]!
          const branch = items[i + 1]?.parent === i
          const collapsed = folded.has(key)
          return (
            <div key={i} className="md-row" style={{ paddingInlineStart: depth * 14 }}>
              {branch && (
                <button
                  type="button"
                  className="md-branch"
                  aria-expanded={!collapsed}
                  aria-label={copy.markdownToggleHeading(name, !collapsed)}
                  onClick={() => toggleBranch(key)}
                >
                  <span className="code-file-section-chevron" aria-hidden="true">
                    {collapsed ? <ChevronRightGlyph /> : <ChevronDownGlyph />}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="md-jump"
                aria-current={i === current ? 'location' : undefined}
                title={name}
                onClick={() => jump(i)}
              >
                {name}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
