<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  showTitle?: boolean
}>(), {
  showTitle: true,
})

const { lang } = useData()
const sectionRef = ref<HTMLElement | null>(null)
const wrapRef = ref<HTMLElement | null>(null)
const iframeRef = ref<HTMLIFrameElement | null>(null)
const iframeLoaded = ref(false)
const hasBecomeVisible = ref(false)
const scale = ref(1)
let visibilityObserver: IntersectionObserver | undefined
let resizeObserver: ResizeObserver | undefined

const isZh = computed(() => !lang.value || lang.value.startsWith('zh') || lang.value.startsWith('cn'))

const demoSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-crt/index.html?lang=${l}&waitVisible=1`)
})

const fullscreenSrc = computed(() => {
  const l = isZh.value ? 'zh' : 'en'
  return withBase(`/interactive-crt/index.html?lang=${l}`)
})

const iframeStyle = computed(() => ({
  width: '1200px',
  height: '720px',
  transform: `scale(${scale.value})`,
  transformOrigin: 'top left',
}))

function updateScale() {
  const w = wrapRef.value?.clientWidth
  if (w && w > 0) scale.value = w / 1200
}

function replay() {
  iframeRef.value?.contentWindow?.postMessage({ type: 'farming-demo-action', action: 'replay' }, '*')
}

function notifyDemoVisibleIfReady() {
  if (iframeLoaded.value && hasBecomeVisible.value) {
    iframeRef.value?.contentWindow?.postMessage({ type: 'farming-demo-visible' }, '*')
  }
}

function onIframeLoad() {
  iframeLoaded.value = true
  notifyDemoVisibleIfReady()
}

onMounted(() => {
  updateScale()
  if (typeof ResizeObserver !== 'undefined' && wrapRef.value) {
    resizeObserver = new ResizeObserver(updateScale)
    resizeObserver.observe(wrapRef.value)
  }
  if (typeof IntersectionObserver !== 'undefined' && sectionRef.value) {
    visibilityObserver = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        hasBecomeVisible.value = true
        notifyDemoVisibleIfReady()
        visibilityObserver?.disconnect()
        visibilityObserver = undefined
      }
    }, { threshold: 0.2 })
    visibilityObserver.observe(sectionRef.value)
  } else {
    hasBecomeVisible.value = true
  }
})

onBeforeUnmount(() => {
  visibilityObserver?.disconnect()
  visibilityObserver = undefined
  resizeObserver?.disconnect()
  resizeObserver = undefined
})
</script>

<template>
  <section id="crt-demo" ref="sectionRef" class="farming-crt-showcase">
    <div class="farming-crt-showcase-header">
      <h2 v-if="props.showTitle">{{ isZh ? 'Farming CRT：Main Agent 派单，多终端并行刷屏' : 'Farming CRT: One Main Agent, many live terminals' }}</h2>
      <div class="farming-crt-showcase-actions">
        <button
          type="button"
          class="farming-crt-showcase-btn"
          data-crt-control="replay"
          @click="replay()"
        >
          {{ isZh ? '重播' : 'Replay' }}
        </button>
        <a
          class="farming-crt-showcase-btn"
          :href="fullscreenSrc"
          target="_blank"
          rel="noopener"
        >
          {{ isZh ? '放大 ↗' : 'Expand ↗' }}
        </a>
      </div>
    </div>

    <div ref="wrapRef" class="farming-crt-showcase-frame-wrap">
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
  </section>
</template>

<style scoped>
.farming-crt-showcase {
  margin: 28px 0 36px;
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

.farming-crt-showcase-frame-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 1200 / 720;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid rgba(12, 204, 104, 0.30);
  background: #000d06;
  box-shadow: 0 12px 32px rgba(0, 12, 6, 0.20);
}

.farming-crt-showcase-iframe {
  position: absolute;
  top: 0;
  left: 0;
  border: 0;
  display: block;
}
</style>
