<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  showTitle?: boolean
}>(), {
  showTitle: true,
})

const { lang } = useData()
const sectionRef = ref<HTMLElement | null>(null)
const viewportRef = ref<HTMLElement | null>(null)
const expandBtnRef = ref<HTMLButtonElement | null>(null)
const closeExpandedBtnRef = ref<HTMLButtonElement | null>(null)
const iframeRef = ref<HTMLIFrameElement | null>(null)
const iframeLoaded = ref(false)
const hasBecomeVisible = ref(false)
const measured = ref(false)
const expanded = ref(false)
const viewportWidth = ref(1200)
const viewportHeight = ref(720)
let visibilityObserver: IntersectionObserver | undefined
let resizeObserver: ResizeObserver | undefined
let previousBodyOverflow = ''

const isZh = computed(() => !lang.value || lang.value.startsWith('zh') || lang.value.startsWith('cn'))
const isCompactMobile = computed(() => !expanded.value && measured.value && viewportWidth.value < 560)

const demoSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-crt/index.html?lang=${l}&waitVisible=1`)
})

const fullscreenSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-crt/index.html?lang=${l}`)
})

const embeddedScale = computed(() => {
  const w = viewportWidth.value > 0 ? viewportWidth.value : 1200
  const h = viewportHeight.value > 0 ? viewportHeight.value : 720
  return Math.min(w / 1200, h / 720)
})

const iframeStyle = computed(() => {
  if (expanded.value) {
    return {
      width: '100%',
      height: '100%',
      maxWidth: 'none',
      maxHeight: 'none',
      transform: 'none',
      transformOrigin: 'top left',
      opacity: measured.value ? '1' : '0',
    }
  }
  return {
    width: '1200px',
    height: '720px',
    maxWidth: 'none',
    maxHeight: 'none',
    transform: `scale(${embeddedScale.value})`,
    transformOrigin: 'top left',
    opacity: measured.value ? '1' : '0',
  }
})

function updateViewportMetrics() {
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    viewportWidth.value = rect.width
    viewportHeight.value = rect.height
    measured.value = true
  }
}

function postToDemo(message: Record<string, unknown>) {
  const targetOrigin = typeof window !== 'undefined' ? window.location.origin : '*'
  iframeRef.value?.contentWindow?.postMessage(message, targetOrigin)
}

function replay() {
  postToDemo({ type: 'farming-demo-action', action: 'replay' })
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
  nextTick(() => {
    updateViewportMetrics()
    if (target) {
      closeExpandedBtnRef.value?.focus()
    } else {
      expandBtnRef.value?.focus()
    }
  })
}

function notifyDemoVisibleIfReady() {
  if (iframeLoaded.value && hasBecomeVisible.value) {
    postToDemo({ type: 'farming-demo-visible' })
  }
}

function onIframeLoad() {
  iframeLoaded.value = true
  notifyDemoVisibleIfReady()
}

function onWindowKeydown(event: KeyboardEvent) {
  if (expanded.value && event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault()
    toggleExpanded(false)
  }
}

watch(expanded, () => {
  nextTick(updateViewportMetrics)
})

onMounted(() => {
  updateViewportMetrics()
  window.addEventListener('keydown', onWindowKeydown)
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    resizeObserver = new ResizeObserver(updateViewportMetrics)
    resizeObserver.observe(viewportRef.value)
  }
  if (typeof IntersectionObserver !== 'undefined' && sectionRef.value) {
    visibilityObserver = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        hasBecomeVisible.value = true
        notifyDemoVisibleIfReady()
        visibilityObserver?.disconnect()
        visibilityObserver = undefined
      }
    }, { threshold: 0.15 })
    visibilityObserver.observe(sectionRef.value)
  } else {
    hasBecomeVisible.value = true
  }
})

onBeforeUnmount(() => {
  if (expanded.value && typeof document !== 'undefined') {
    document.body.style.overflow = previousBodyOverflow
  }
  window.removeEventListener('keydown', onWindowKeydown)
  visibilityObserver?.disconnect()
  visibilityObserver = undefined
  resizeObserver?.disconnect()
  resizeObserver = undefined
})
</script>

<template>
  <section id="crt-demo" ref="sectionRef" class="farming-crt-showcase">
    <div class="farming-crt-showcase-header">
      <h2 v-if="props.showTitle">{{ isZh ? 'Farming CRT：Main Agent 派单，多终端并行运行' : 'Farming CRT: One Main Agent, many live terminals' }}</h2>
      <div class="farming-crt-showcase-actions">
        <button
          type="button"
          class="farming-crt-showcase-btn"
          data-crt-control="replay"
          @click="replay()"
        >
          {{ isZh ? '重播' : 'Replay' }}
        </button>
        <button
          ref="expandBtnRef"
          type="button"
          class="farming-crt-showcase-btn"
          data-crt-control="expand"
          :aria-expanded="expanded"
          @click="toggleExpanded(true)"
        >
          {{ isZh ? '放大 ⤢' : 'Expand ⤢' }}
        </button>
        <a
          class="farming-crt-showcase-btn"
          data-crt-control="open-standalone"
          :href="fullscreenSrc"
          target="_blank"
          rel="noopener"
        >
          {{ isZh ? '独立打开 ↗' : 'New tab ↗' }}
        </a>
      </div>
    </div>

    <!-- Keep the exact same iframe mounted when expanding so live session state & progress are preserved -->
    <div
      class="farming-crt-showcase-stage"
      :class="{ 'is-expanded': expanded }"
      :role="expanded ? 'dialog' : undefined"
      :aria-modal="expanded ? 'true' : undefined"
      :aria-label="expanded ? (isZh ? 'Farming CRT 全屏演示' : 'Farming CRT expanded showcase') : undefined"
    >
      <div v-if="expanded" class="farming-crt-expanded-bar">
        <span class="farming-crt-expanded-title">
          {{ isZh ? 'Farming CRT 交互控制室 · 点击任意卡片或按 [0]–[6] / Alt+M / $ / F / H 体验' : 'Farming CRT Live Control Room · Click any card or press [0]–[6] / Alt+M / $ / F / H' }}
        </span>
        <div class="farming-crt-expanded-actions">
          <button type="button" class="farming-crt-expanded-btn" @click="replay()">
            {{ isZh ? '重播' : 'Replay' }}
          </button>
          <a
            class="farming-crt-expanded-btn"
            :href="fullscreenSrc"
            target="_blank"
            rel="noopener"
          >
            {{ isZh ? '独立打开 ↗' : 'New tab ↗' }}
          </a>
          <button
            ref="closeExpandedBtnRef"
            type="button"
            class="farming-crt-expanded-btn is-primary"
            data-crt-control="collapse"
            @click="toggleExpanded(false)"
          >
            {{ isZh ? '收起 ✕' : 'Close ✕' }}
          </button>
        </div>
      </div>

      <div class="farming-crt-showcase-frame-shell" :class="{ 'is-expanded': expanded }">
        <div ref="viewportRef" class="farming-crt-showcase-viewport">
          <iframe
            ref="iframeRef"
            class="farming-crt-showcase-iframe"
            :style="iframeStyle"
            :src="demoSrc"
            :title="isZh ? 'Farming CRT 多 Agent 并行排查演示' : 'Farming CRT parallel multi-agent audit'"
            loading="lazy"
            @load="onIframeLoad"
          />
        </div>
      </div>
    </div>

    <div v-if="isCompactMobile" class="farming-crt-mobile-note">
      <span>{{ isZh ? 'CRT 控制室面向桌面宽屏与键盘操作，建议横屏或独立窗口体验完整交互。' : 'CRT is built for desktop screens and keyboards. Open in a full tab for crisp interactive control.' }}</span>
      <a :href="fullscreenSrc" target="_blank" rel="noopener">
        {{ isZh ? '全屏打开 ↗' : 'Open full screen ↗' }}
      </a>
    </div>
  </section>
</template>

<style scoped>
.farming-crt-showcase {
  margin: 16px 0 32px;
  scroll-margin-top: 90px;
}

.farming-crt-showcase-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}

.farming-crt-showcase-header h2 {
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  font-size: 20px !important;
  line-height: 1.35 !important;
  color: var(--vp-c-text-1);
}

.farming-crt-showcase-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-left: auto;
}

.farming-crt-showcase-btn {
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

.farming-crt-showcase-btn:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1) !important;
}

.farming-crt-showcase-stage.is-expanded {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 18px 18px;
  background: rgba(1, 10, 5, 0.92);
  backdrop-filter: blur(8px);
}

.farming-crt-expanded-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  color: #b7f5cf;
  font-size: 13px;
}

.farming-crt-expanded-title {
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  letter-spacing: 0.01em;
  color: #8ee8b3;
}

.farming-crt-expanded-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.farming-crt-expanded-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(85, 245, 155, 0.36);
  background: rgba(8, 28, 17, 0.85);
  color: #c5f8d9 !important;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  text-decoration: none !important;
  white-space: nowrap;
}

.farming-crt-expanded-btn:hover {
  border-color: rgba(85, 245, 155, 0.78);
  background: rgba(12, 52, 31, 0.95);
}

.farming-crt-expanded-btn.is-primary {
  border-color: rgba(85, 245, 155, 0.72);
  background: rgba(12, 204, 104, 0.22);
  color: #e2ffed !important;
}

.farming-crt-showcase-frame-shell {
  width: 100%;
  border-radius: 14px;
  border: 1px solid rgba(12, 204, 104, 0.30);
  background: #000d06;
  box-shadow: 0 12px 32px rgba(0, 12, 6, 0.20);
  overflow: hidden;
}

.farming-crt-showcase-frame-shell.is-expanded {
  flex: 1 1 auto;
  min-height: 0;
  border-radius: 10px;
  border-color: rgba(85, 245, 155, 0.45);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
}

.farming-crt-showcase-viewport {
  position: relative;
  width: 100%;
  aspect-ratio: 1200 / 720;
  overflow: hidden;
  background: #000d06;
}

.farming-crt-showcase-frame-shell.is-expanded .farming-crt-showcase-viewport {
  aspect-ratio: auto;
  height: 100%;
}

.farming-crt-showcase-iframe {
  position: absolute;
  top: 0;
  left: 0;
  border: 0;
  display: block;
  transition: opacity 120ms ease;
}

.farming-crt-mobile-note {
  margin-top: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
  font-size: 12px;
  line-height: 1.5;
}

.farming-crt-mobile-note a {
  font-weight: 600;
  color: var(--vp-c-brand-1);
  text-decoration: none;
  white-space: nowrap;
}
</style>
