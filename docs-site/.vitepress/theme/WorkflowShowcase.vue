<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  showTitle?: boolean
  initialTab?: 'board' | 'issue' | 'harness' | 'review'
}>(), {
  showTitle: true,
  initialTab: 'board',
})

const { lang } = useData()
const iframeRef = ref<HTMLIFrameElement | null>(null)
const expandBtnRef = ref<HTMLButtonElement | null>(null)
const closeBtnRef = ref<HTMLButtonElement | null>(null)
const currentTheme = ref<'paper' | 'dark' | 'light'>('paper')
const expanded = ref(false)
const frameHeight = ref(props.initialTab === 'review' ? 860 : 940)
let previousBodyOverflow = ''

const isZh = computed(() => !lang.value || lang.value.startsWith('zh') || lang.value.startsWith('cn'))

const demoSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-workflow/index.html?lang=${l}&theme=${currentTheme.value}&tab=${props.initialTab}&embed=1`)
})

const standaloneSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-workflow/index.html?lang=${l}&theme=${currentTheme.value}&tab=${props.initialTab}`)
})

function syncAppearanceFromDoc() {
  if (typeof document === 'undefined') return
  const docTheme = document.documentElement.dataset.appearance
  const resolved: 'paper' | 'dark' | 'light' = docTheme === 'dark' || docTheme === 'light' || docTheme === 'paper'
    ? docTheme
    : (document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  currentTheme.value = resolved
  const targetOrigin = typeof window !== 'undefined' ? window.location.origin : '*'
  iframeRef.value?.contentWindow?.postMessage({ type: 'farming-theme', theme: resolved }, targetOrigin)
}

function toggleExpanded(next?: boolean) {
  const target = typeof next === 'boolean' ? next : !expanded.value
  if (target === expanded.value) return
  expanded.value = target
  if (typeof document !== 'undefined') {
    if (target) {
      previousBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = previousBodyOverflow
    }
  }
  const targetOrigin = typeof window !== 'undefined' ? window.location.origin : '*'
  iframeRef.value?.contentWindow?.postMessage({ type: 'farming-workflow-embed', embed: !target }, targetOrigin)
  nextTick(() => {
    if (target) closeBtnRef.value?.focus()
    else expandBtnRef.value?.focus()
  })
}

function onWindowMessage(event: MessageEvent) {
  if (event.source !== iframeRef.value?.contentWindow) return
  if (!event.data || typeof event.data !== 'object') return
  if (event.data.type === 'farming-workflow-height') {
    const h = Number(event.data.height)
    if (Number.isFinite(h) && h >= 420 && h <= 4800) {
      frameHeight.value = Math.ceil(h) + 2
    }
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  if (expanded.value && event.key === 'Escape') {
    event.preventDefault()
    toggleExpanded(false)
  }
}

onMounted(() => {
  syncAppearanceFromDoc()
  window.addEventListener('farming-docs-appearance-change', syncAppearanceFromDoc)
  window.addEventListener('message', onWindowMessage)
  window.addEventListener('keydown', onWindowKeydown)
})

onBeforeUnmount(() => {
  if (expanded.value && typeof document !== 'undefined') {
    document.body.style.overflow = previousBodyOverflow
  }
  window.removeEventListener('farming-docs-appearance-change', syncAppearanceFromDoc)
  window.removeEventListener('message', onWindowMessage)
  window.removeEventListener('keydown', onWindowKeydown)
})
</script>

<template>
  <section id="workflow-demo" class="farming-workflow-showcase">
    <div class="farming-workflow-showcase-header">
      <div v-if="props.showTitle" class="farming-workflow-heading">
        <h2>{{ isZh ? '严肃软件开发：看板追溯 Issue、Harness 演进与带 Note 的增量 Review' : 'Serious software engineering: Kanban tracing, Harness evolution & Review with Notes' }}</h2>
        <p>{{ isZh ? '关键系统不能盲目 vibecoding。用看板串联多 Agent 与证据，从返工轨迹提炼并 A/B 验证 Harness，最后在带行内导读 Note 的增量 Review 中由人终审拍板。' : 'Critical systems need more than blind vibecoding. Trace issues across stages, distill and A/B-verify Harness guardrails from real traces, and sign off via incremental diffs with inline AI walkthrough Notes.' }}</p>
      </div>
      <div class="farming-workflow-actions">
        <button
          ref="expandBtnRef"
          type="button"
          class="farming-workflow-btn"
          data-workflow-control="expand"
          :aria-expanded="expanded"
          @click="toggleExpanded(true)"
        >
          {{ isZh ? '放大 ⤢' : 'Expand ⤢' }}
        </button>
        <a
          class="farming-workflow-btn"
          data-workflow-control="open-standalone"
          :href="standaloneSrc"
          target="_blank"
          rel="noopener"
        >
          {{ isZh ? '独立打开 ↗' : 'New tab ↗' }}
        </a>
      </div>
    </div>

    <div
      class="farming-workflow-stage"
      :class="{ 'is-expanded': expanded }"
      :role="expanded ? 'dialog' : undefined"
      :aria-modal="expanded ? 'true' : undefined"
      :aria-label="expanded ? (isZh ? 'Farming 看板、Harness 与 Review 互动体验' : 'Farming Kanban, Harness, and Review interactive showcase') : undefined"
    >
      <div v-if="expanded" class="farming-workflow-expanded-bar">
        <span class="farming-workflow-expanded-title">
          {{ isZh ? '真实 Farming 组件实时渲染 · 可自由点击卡片、切换 Harness 沙箱验证与带 Note 的增量 Review' : 'Live Farming components · Click cards, inspect Harness A/B evals, toggle Review Notes & comment inline' }}
        </span>
        <div class="farming-workflow-expanded-actions">
          <a class="farming-workflow-expanded-btn" :href="standaloneSrc" target="_blank" rel="noopener">
            {{ isZh ? '独立打开 ↗' : 'New tab ↗' }}
          </a>
          <button
            ref="closeBtnRef"
            type="button"
            class="farming-workflow-expanded-btn is-primary"
            data-workflow-control="collapse"
            @click="toggleExpanded(false)"
          >
            {{ isZh ? '收起 ✕' : 'Close ✕' }}
          </button>
        </div>
      </div>

      <div
        class="farming-workflow-frame-wrap"
        :class="{ 'is-expanded': expanded }"
        :style="expanded ? undefined : { height: `${frameHeight}px` }"
      >
        <iframe
          ref="iframeRef"
          class="farming-workflow-iframe"
          :src="demoSrc"
          :scrolling="expanded ? 'yes' : 'no'"
          :title="isZh ? 'Farming 看板、Harness 与带 Note 的增量 Review 交互体验' : 'Farming Kanban, Harness, and Review with Notes interactive demo'"
          loading="lazy"
          @load="syncAppearanceFromDoc"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.farming-workflow-showcase {
  margin: 24px 0 36px;
  scroll-margin-top: 90px;
}

.farming-workflow-showcase-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.farming-workflow-heading {
  flex: 1 1 520px;
  min-width: 0;
}

.farming-workflow-heading h2 {
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  font-size: 20px !important;
  line-height: 1.35 !important;
  color: var(--vp-c-text-1);
}

.farming-workflow-heading p {
  margin: 6px 0 0 !important;
  font-size: 14px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.farming-workflow-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;
}

.farming-workflow-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--vp-c-divider);
  background: transparent;
  color: var(--vp-c-text-2) !important;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none !important;
  white-space: nowrap;
  transition: border-color 150ms ease, color 150ms ease;
}

.farming-workflow-btn:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1) !important;
}

.farming-workflow-stage.is-expanded {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 18px;
  background: rgba(15, 23, 20, 0.78);
  backdrop-filter: blur(8px);
}

.farming-workflow-expanded-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  color: #f4f6f4;
  font-size: 13px;
}

.farming-workflow-expanded-title {
  font-size: 12.5px;
  color: #e2e8e4;
}

.farming-workflow-expanded-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.farming-workflow-expanded-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff !important;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none !important;
}

.farming-workflow-expanded-btn.is-primary {
  background: rgba(255, 255, 255, 0.22);
  border-color: rgba(255, 255, 255, 0.42);
}

.farming-workflow-frame-wrap {
  width: 100%;
  min-height: 520px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  box-shadow: 0 12px 32px rgba(22, 35, 27, 0.08);
}

.farming-workflow-frame-wrap.is-expanded {
  flex: 1 1 auto;
  height: auto;
  min-height: 0;
  border-radius: 10px;
}

.farming-workflow-iframe {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
</style>
