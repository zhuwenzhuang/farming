import { useState, type ReactNode } from 'react'
import { updateMarkupControl } from './update-markup-control'
import type { KanbanDetail } from '@/lib/kanban/adapter'
import { filterTimeline, renderActivityTabs, timelineParts, type ActivityFilter } from '@/lib/kanban/timeline.mjs'

type Entries = NonNullable<KanbanDetail['timeline']>

export function KanbanActivity({ entries, zh, markdown }: { entries: Entries; zh: boolean; markdown: (body: string) => ReactNode }) {
  const [filter, select] = useState<ActivityFilter>('core')
  const [expanded, expand] = useState(new Set<string>())
  const [limit, more] = useState(10)
  const { counts, visible } = filterTimeline(entries, filter)
  return <section aria-label={zh ? '活动与记录' : 'Activity'}>
    <div className="kb-tl-head"><span className="kb-section-title">{zh ? '活动与记录' : 'Activity'}</span>
      <div onClick={e => {
        const key = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tl-filter]')?.dataset.tlFilter : null
        if (key === 'core' || key === 'review' || key === 'record' || key === 'system') {
          updateMarkupControl(e.currentTarget, 'data-tl-filter', key, () => { select(key); more(10) })
        }
      }} dangerouslySetInnerHTML={{ __html: renderActivityTabs(counts, filter, zh) }} />
    </div>
    <div className="kb-tl-list">{visible.slice(0, limit).map(event => {
      const parts = timelineParts(event, { zh, expandedIds: expanded, agentLinks: false })
      if (parts.system) return <div key={event.uid} className="kb-tl-sys-row" dangerouslySetInnerHTML={{ __html: parts.meta }} />
      return <div key={event.uid} className="kb-tl-card">
        <div dangerouslySetInnerHTML={{ __html: parts.meta }} />
        <div className={'kb-md kb-tl-body' + (parts.expanded ? '' : ' is-collapsed')}>{markdown(parts.rawBody)}</div>
        {parts.toggle && <div onClick={e => {
          if (e.target instanceof Element && e.target.closest('[data-toggle-tl]')) {
            const next = new Set(expanded)
            if (next.has(event.uid)) next.delete(event.uid)
            else next.add(event.uid)
            updateMarkupControl(e.currentTarget, 'data-toggle-tl', event.uid, () => expand(next))
          }
        }} dangerouslySetInnerHTML={{ __html: parts.toggle }} />}
      </div>
    })}</div>
    {!visible.length && <p className="kb-contribution-meta">{zh ? '当前筛选下暂无记录' : 'No matching activity'}</p>}
    {visible.length > limit && <button className="kb-btn sm" onClick={() => more(limit + 10)}>{zh ? '继续加载记录' : 'More activity'}</button>}
  </section>
}
