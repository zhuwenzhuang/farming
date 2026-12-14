import { render } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import '../../src/styles/tokens.css'
import '../../src/styles/ui-design.css'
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
  return 'issue'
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
  const [theme, setTheme] = useState<Appearance>(() => normalizeAppearance(params.get('theme')))
  const [tab, setTab] = useState<ShowcaseTab>(() => normalizeTab(params.get('tab')))
  const [cardId, setCardId] = useState<string | null>(() => (normalizeTab(params.get('tab')) === 'issue' ? 'OPT-14' : null))
  const [agentBanner, setAgentBanner] = useState<string>('')

  const demo = useMemo(() => createWorkflowDemoData(zh), [zh])

  useEffect(() => {
    applyAppearance(theme)
  }, [theme])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return
      if (event.data.type === 'farming-theme') {
        setTheme(normalizeAppearance(String(event.data.theme || '')))
      } else if (event.data.type === 'farming-workflow-tab') {
        const next = normalizeTab(String(event.data.tab || ''))
        setTab(next)
        if (next === 'board') setCardId(null)
        else if (next === 'issue') setCardId('OPT-14')
      }
    }
    const onHashClick = (event: MouseEvent) => {
      const link = (event.target as HTMLElement | null)?.closest?.('a') as HTMLAnchorElement | null
      const href = link?.getAttribute('href') || ''
      if (href.startsWith('#demo-review:')) {
        event.preventDefault()
        setTab('review')
      } else if (href.startsWith('#demo-harness:')) {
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
    else if (next === 'issue') setCardId(cardId || 'OPT-14')
  }

  const tabs: Array<{ id: ShowcaseTab; step: string; label: string; hint: string }> = [
    {
      id: 'board',
      step: '01',
      label: zh ? '看板总览' : 'Kanban Board',
      hint: zh ? '按阶段追踪多 Agent Issue' : 'Track multi-agent issues by stage',
    },
    {
      id: 'issue',
      step: '02',
      label: zh ? 'Issue 追溯 · OPT-14' : 'Issue Trace · OPT-14',
      hint: zh ? '约束、四栏文档、阶段与证据' : 'Constraints, versioned docs & evidence',
    },
    {
      id: 'harness',
      step: '03',
      label: zh ? 'Harness 演进' : 'Harness Loop',
      hint: zh ? '轨迹提炼 → 沙箱 A/B → 晋升' : 'Traces → A/B eval → promote rule',
    },
    {
      id: 'review',
      step: '04',
      label: zh ? '带 Note 的增量 Review' : 'Review with Notes',
      hint: zh ? '行内导读 Notes + Patchset 增量' : 'Inline walkthrough notes + incremental diff',
    },
  ]

  const storyline: Record<ShowcaseTab, { text: string; nextTab: ShowcaseTab; nextLabel: string }> = {
    board: {
      text: zh
        ? '同一条案例闭环：OPT-14 经看板推进至待评审；OPT-11 凭反例证伪关闭。点开 OPT-14 查看人工约束与四栏证据。'
        : 'One connected story: OPT-14 advances to Review; OPT-11 closed as Disproved with a counterexample. Open OPT-14 for constraints & docs.',
      nextTab: 'issue',
      nextLabel: zh ? '02 打开 OPT-14 →' : '02 Open OPT-14 →',
    },
    issue: {
      text: zh
        ? 'OPT-14 第 1 轮返工已归档进 Harness（03）并经 1/3 → 3/3 沙箱 A/B 验证；补齐约束与 6 条导读 Note 后进入终审（04）。'
        : 'OPT-14 Round 1 rework was archived into Harness (03), verified via 1/3 → 3/3 sandbox A/B, and now awaits Patchset 2 human review (04).',
      nextTab: 'harness',
      nextLabel: zh ? '03 查看返工提炼与 A/B →' : '03 View Harness & A/B →',
    },
    harness: {
      text: zh
        ? '从 OPT-14 第 1 轮返工轨迹提炼新规范 → 沙箱 A/B（1/3 → 3/3，补丁 -32%）验证 → 晋升为团队 Harness 规则。'
        : 'Distilled from OPT-14 Round 1 rework trace → verified in sandbox A/B (1/3 → 3/3, -32% LOC) → promoted into team Harness guides.',
      nextTab: 'review',
      nextLabel: zh ? '04 审阅 OPT-14（6 Notes）→' : '04 Review OPT-14 (6 Notes) →',
    },
    review: {
      text: zh
        ? 'OPT-14 Patchset 2 挂载 6 条只读导读 Note 并回应 PS1 人工评论；可切换「上次评审后的修复」仅看 4 行增量，或点代码行评论。'
        : 'OPT-14 Patchset 2 carries 6 read-only walkthrough Notes + resolved PS1 thread; switch to "Fixes since review" for the 4-line delta.',
      nextTab: 'board',
      nextLabel: zh ? '← 回到 01 看板总览' : '← Back to 01 Board',
    },
  }
  const activeStory = storyline[tab]

  return (
    <div className="wf-shell" data-tab={tab}>
      <header className="wf-topbar">
        <div className="wf-tabs" role="tablist" aria-label={zh ? '严肃软件开发闭环视图' : 'Serious software engineering workflow views'}>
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
                <span className="wf-tab-step">{item.step}</span>
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
        <div className="wf-topbar-right">
          {tab !== 'review' ? (
            <button type="button" className="wf-cta" onClick={() => handleSelectTab('review')}>
              {zh ? '进入 OPT-14 终审（6 Notes）→' : 'Inspect OPT-14 Review (6 Notes) →'}
            </button>
          ) : (
            <button type="button" className="wf-cta" onClick={() => handleSelectTab('issue')}>
              {zh ? '← 回到 OPT-14 看板卡片' : '← Back to OPT-14 Issue Card'}
            </button>
          )}
        </div>
      </header>

      <div className="wf-storyline">
        <span className="wf-storyline-text">{activeStory.text}</span>
        <span className="wf-storyline-mobile-hint">
          {zh ? '建议点右上方「放大」查看完整视图' : 'Tip: tap Expand above for full view'}
        </span>
        <button type="button" className="wf-storyline-next" onClick={() => handleSelectTab(activeStory.nextTab)}>
          {activeStory.nextLabel}
        </button>
      </div>

      {agentBanner ? (
        <div className="wf-agent-toast" role="status">
          <span>{agentBanner}</span>
          <div className="wf-agent-toast-actions">
            <button type="button" onClick={() => handleSelectTab('harness')}>
              {zh ? '查看归档轨迹' : 'View Trace'}
            </button>
            <button type="button" onClick={() => handleSelectTab('review')}>
              {zh ? '查看 Review Notes' : 'Open Review'}
            </button>
            <button type="button" onClick={() => setAgentBanner('')} aria-label="Close">✕</button>
          </div>
        </div>
      ) : null}

      <main className="wf-stage">
        {tab === 'board' || tab === 'issue' ? (
          <KanbanSurface
            adapter={demo.kanbanAdapter}
            id={tab === 'board' ? null : (cardId || 'OPT-14')}
            zh={zh}
            open={openKanbanCard}
            storageKey="farming.docs.workflow.kanban"
            openAgent={(agentId, fromCard) => {
              setAgentBanner(
                zh
                  ? `已定位关联 Agent「${agentId}」（来自 ${fromCard || 'OPT-14'}）— 在真实 Farming 中点击即直达其完整 Chat / Terminal 会话。`
                  : `Located linked Agent "${agentId}" (from ${fromCard || 'OPT-14'}) — in live Farming, clicking jumps straight to its Chat / Terminal session.`,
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
              initialComparisonLabel={zh ? 'OPT-14 · Patchset 2（含 6 条导读 Note）' : 'OPT-14 · Patchset 2 (6 walkthrough Notes)'}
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
