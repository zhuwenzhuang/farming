import { render } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import '../../src/styles/tokens.css'
import '../../src/styles/ui-design.css'
import '../../src/styles/scrollbars.css'
import '../../src/styles/main.css'
import '../../src/styles/markdown.css'
import '../../src/styles/kanban.css'
import '../../src/styles/harness-workbench.css'
import '../../src/styles/review.css'
import { KanbanSurface } from '../../src/components/kanban/KanbanSurface'
import { KanbanGuides } from '../../src/components/kanban/KanbanGuides'
import { ReviewSurface } from '../../src/components/review/ReviewPage'
import { createWorkflowDemoData } from './workflow-demo-adapters'

type Appearance = 'paper' | 'light' | 'dark'
type ShowcaseTab = 'board' | 'issue' | 'harness' | 'review'

function normalizeAppearance(raw: string | null): Appearance {
  if (raw === 'dark' || raw === 'light' || raw === 'paper') return raw
  return 'paper'
}

function normalizeTab(raw: string | null): ShowcaseTab {
  if (raw === 'board' || raw === 'issue' || raw === 'harness' || raw === 'review') return raw
  return 'board'
}

function applyAppearance(theme: Appearance) {
  const root = document.documentElement
  root.dataset.appearance = theme
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme === 'dark' ? 'dark' : 'light'
  if (document.body) {
    document.body.classList.add('code-mode')
    document.body.dataset.appearance = theme
  }
}

function WorkflowDemoApp() {
  const params = useMemo(() => new URLSearchParams(location.search), [])
  const zh = params.get('lang') !== 'en'
  const startInReplay = params.get('tab') === 'replay' && !params.has('replay')
  const [embed, setEmbed] = useState<boolean>(() => params.get('embed') === '1')
  const [theme, setTheme] = useState<Appearance>(() => normalizeAppearance(params.get('theme')))
  const [tab, setTab] = useState<ShowcaseTab>(() => normalizeTab(params.get('tab')))
  const [cardId, setCardId] = useState<string | null>(() => (normalizeTab(params.get('tab')) === 'issue' ? 'PTY-14' : null))
  const [agentBanner, setAgentBanner] = useState<string>('')
  const shellRef = useRef<HTMLDivElement | null>(null)

  const boardVisible = useRef(false)
  const demo = useMemo(() => createWorkflowDemoData(zh, () => boardVisible.current), [zh])
  useEffect(() => {
    if (tab !== 'board' || !shellRef.current) return
    const observer = new IntersectionObserver(([entry]) => {
      boardVisible.current = !!entry?.isIntersecting
    })
    observer.observe(shellRef.current)
    return () => {
      observer.disconnect()
      boardVisible.current = false
    }
  }, [tab])
  const boardAdapter = useMemo(() => {
    const { guides: _g, harnessOverview: _h, ...rest } = demo.kanbanAdapter
    return rest
  }, [demo])

  useEffect(() => {
    applyAppearance(theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.classList.toggle('wf-embed', embed)
  }, [embed])

  useEffect(() => {
    if (!embed || window.parent === window) return
    const el = shellRef.current
    if (!el) return
    let lastHeight = 0
    let rafId = 0

    const report = () => {
      rafId = 0
      const target = shellRef.current
      if (!target) return
      const next = Math.max(420, Math.ceil(target.getBoundingClientRect().height))
      if (Math.abs(next - lastHeight) > 2) {
        lastHeight = next
        window.parent.postMessage({ type: 'farming-workflow-height', height: next }, '*')
      }
    }

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(report)
    }

    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    window.addEventListener('resize', schedule)
    schedule()
    const timer = window.setTimeout(schedule, 180)

    return () => {
      ro.disconnect()
      window.removeEventListener('resize', schedule)
      window.clearTimeout(timer)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [embed, tab, cardId])

  // Listen before the host's iframe load event sends the initial appearance.
  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== location.origin) return
      if (!event.data || typeof event.data !== 'object') return
      if (event.data.type === 'farming-theme') {
        setTheme(normalizeAppearance(String(event.data.theme || '')))
      } else if (event.data.type === 'farming-workflow-embed') {
        setEmbed(Boolean(event.data.embed))
      } else if (event.data.type === 'farming-workflow-tab') {
        const next = normalizeTab(String(event.data.tab || ''))
        setTab(next)
        if (next === 'board') setCardId(null)
        else if (next === 'issue') setCardId('PTY-14')
      }
    }
    const onHashClick = (event: MouseEvent) => {
      const link = (event.target as HTMLElement | null)?.closest?.('a') as HTMLAnchorElement | null
      const href = link?.getAttribute('href') || ''
      if (href.includes('#demo-review:')) {
        event.preventDefault()
        setTab('review')
      } else if (href.includes('#demo-harness:')) {
        event.preventDefault()
        setTab('harness')
      }
    }
    window.addEventListener('message', onMessage)
    document.addEventListener('click', onHashClick, true)
    return () => {
      window.removeEventListener('message', onMessage)
      document.removeEventListener('click', onHashClick, true)
    }
  }, [])

  function openKanbanCard(nextId: string | null) {
    setCardId(nextId)
    setTab(nextId ? 'issue' : 'board')
  }

  function handleSelectTab(next: ShowcaseTab) {
    setAgentBanner('')
    setTab(next)
    if (next === 'board') setCardId(null)
    else if (next === 'issue') setCardId(cardId || 'PTY-14')
  }

  const tabs: Array<{ id: ShowcaseTab; label: string; hint: string }> = [
    {
      id: 'board',
      label: zh ? '看板产线（12）' : 'Kanban Pipeline (12)',
      hint: zh ? '多 Agent 并行推进与多事项追溯' : 'Multiple Agents tracing issues in parallel',
    },
    {
      id: 'issue',
      label: zh ? `Issue 详情 · ${cardId || 'PTY-14'}` : `Issue Detail · ${cardId || 'PTY-14'}`,
      hint: zh ? '人工约束、四栏文档与阶段证据' : 'Constraints, versioned docs & evidence',
    },
    {
      id: 'harness',
      label: zh ? 'Harness 演进' : 'Harness Loop',
      hint: zh ? '返工轨迹 → 提炼提案 → 沙箱 A/B → 晋升' : 'Traces → A/B eval → promote rule',
    },
    {
      id: 'review',
      label: zh ? '带 Note 的增量 Review' : 'Review with Notes',
      hint: zh ? '只读行内导读注释 + Patchset 增量核验' : 'Inline walkthrough notes + incremental diff',
    },
  ]

  return (
    <div ref={shellRef} className="wf-shell" data-tab={tab}>
      <header className="wf-topbar">
        <div className="wf-tabs" role="tablist" aria-label={zh ? '看板、Harness 与 Review 视图' : 'Kanban, Harness, and Review views'}>
          {tabs.map(item => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-wf-tab={item.id}
                className={`wf-tab ${active ? 'is-active' : ''}`}
                title={item.hint}
                onClick={() => handleSelectTab(item.id)}
              >
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
        <span className="wf-topbar-meta">
          {zh ? '示例数据' : 'Sample data'}
        </span>
      </header>

      {agentBanner ? (
        <div className="wf-agent-toast" role="status">
          <span>{agentBanner}</span>
          <div className="wf-agent-toast-actions">
            <button type="button" onClick={() => handleSelectTab('harness')}>
              {zh ? '查看 Harness' : 'View Harness'}
            </button>
            <button type="button" onClick={() => handleSelectTab('review')}>
              {zh ? '打开 Review' : 'Open Review'}
            </button>
            <button type="button" onClick={() => setAgentBanner('')} aria-label="Close">✕</button>
          </div>
        </div>
      ) : null}

      <main className="wf-stage">
        {tab === 'board' || tab === 'issue' ? (
          <KanbanSurface
            adapter={boardAdapter}
            autoPlayReplay={startInReplay}
            id={tab === 'board' ? null : (cardId || 'PTY-14')}
            zh={zh}
            open={openKanbanCard}
            storageKey="farming.docs.workflow.kanban.v3"
            openAgent={(agentId, fromCard) => {
              setAgentBanner(
                zh
                  ? `已定位关联 Agent「${agentId}」（来自 ${fromCard || 'PTY-14'}）— 在真实 Farming 中点击即直达其完整 Chat / Terminal 会话。`
                  : `Located linked Agent "${agentId}" (from ${fromCard || 'PTY-14'}) — in live Farming, clicking jumps straight to its Chat / Terminal session.`,
              )
            }}
          />
        ) : null}

        {tab === 'harness' ? (
          <div className="kanban-surface wf-harness-host">
            <KanbanGuides
              adapter={demo.kanbanAdapter}
              zh={zh}
              revision={0}
            />
          </div>
        ) : null}

        {tab === 'review' ? (
          <div className="wf-review-host">
            <ReviewSurface
              embedded
              syncUrl={false}
              appearance={theme}
              locale={zh ? 'zh-CN' : 'en'}
              adapter={demo.reviewAdapter}
              initialRequest={demo.initialReviewRequest}
              comparisonPresets={demo.comparisonPresets}
              endpointOptions={demo.endpointOptions}
              initialComparisonId="final-ps2"
              initialComparisonLabel={zh ? 'PTY-14 · Patchset 2（含 6 条导读 Note）' : 'PTY-14 · Patchset 2 (6 walkthrough Notes)'}
              autoExpandMaxFiles={3}
              draftNamespace="docs-workflow-demo"
            />
          </div>
        ) : null}
      </main>
    </div>
  )
}

const rootEl = document.getElementById('app')
if (rootEl) render(<WorkflowDemoApp />, rootEl)
