<script setup lang="ts">
import { useData, withBase } from 'vitepress'
import { computed, ref } from 'vue'

const props = withDefaults(defineProps<{
  variant?: 'bar' | 'screen'
}>(), {
  variant: 'bar',
})

const { localeIndex } = useData()
const flyoutRef = ref<HTMLElement | null>(null)
const open = ref(false)
const isRoot = computed(() => localeIndex.value === 'root')
const enHref = computed(() => withBase('/en/'))

function toggle(event: MouseEvent) {
  open.value = !open.value
  if (!open.value && event.currentTarget instanceof HTMLElement) {
    event.currentTarget.blur()
  }
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (!next || !flyoutRef.value?.contains(next)) {
    open.value = false
  }
}
</script>

<template>
  <div
    v-if="isRoot && props.variant === 'bar'"
    ref="flyoutRef"
    class="root-lang-flyout"
    :class="{ 'is-open': open }"
    @mouseenter="open = true"
    @mouseleave="open = false"
    @focusin="open = true"
    @focusout="onFocusOut"
    @keydown.escape="open = false"
  >
    <button
      type="button"
      class="root-lang-button"
      aria-haspopup="true"
      :aria-expanded="open"
      aria-label="切换语言 / Switch language"
      @click="toggle"
    >
      <span class="vpi-languages option-icon" aria-hidden="true" />
      <span class="vpi-chevron-down text-icon" aria-hidden="true" />
    </button>
    <div class="root-lang-menu">
      <div class="root-lang-menu-inner">
        <p class="root-lang-title">简体中文</p>
        <a class="root-lang-link" :href="enHref" @click="open = false">English</a>
      </div>
    </div>
  </div>
  <div v-else-if="isRoot && props.variant === 'screen'" class="root-lang-screen">
    <span class="root-lang-screen-label">简体中文</span>
    <a class="root-lang-screen-link" :href="enHref">English</a>
  </div>
</template>

<style scoped>
.root-lang-flyout {
  position: relative;
  display: none;
  align-items: center;
  height: var(--vp-nav-height);
}

@media (min-width: 1280px) {
  .root-lang-flyout {
    display: flex;
  }
}

.root-lang-flyout::before {
  margin-right: 8px;
  margin-left: 8px;
  width: 1px;
  height: 24px;
  background-color: var(--vp-c-divider);
  content: "";
}

.root-lang-button {
  display: flex;
  align-items: center;
  padding: 0 12px;
  height: var(--vp-nav-height);
  color: var(--vp-c-text-1);
  background: transparent;
  border: 0;
  cursor: pointer;
  transition: color 0.25s;
}

.root-lang-button:hover {
  color: var(--vp-c-text-2);
}

.option-icon {
  font-size: 16px;
}

.text-icon {
  margin-left: 4px;
  width: 14px;
  height: 14px;
}

.root-lang-menu {
  position: absolute;
  top: calc(var(--vp-nav-height) / 2 + 20px);
  right: 0;
  opacity: 0;
  visibility: hidden;
  transition: opacity 0.25s, visibility 0.25s, transform 0.25s;
}

.root-lang-flyout.is-open .root-lang-menu {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

.root-lang-menu-inner {
  border-radius: 12px;
  padding: 12px;
  min-width: 128px;
  border: 1px solid var(--vp-c-divider);
  background-color: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
}

.root-lang-title {
  margin: 0;
  padding: 0 24px 0 12px;
  line-height: 32px;
  font-size: 14px;
  font-weight: 700;
  color: var(--vp-c-text-1);
  white-space: nowrap;
}

.root-lang-link {
  display: block;
  border-radius: 6px;
  padding: 0 12px;
  line-height: 32px;
  font-size: 14px;
  font-weight: 500;
  color: var(--vp-c-text-1);
  text-decoration: none;
  white-space: nowrap;
  transition: background-color 0.25s, color 0.25s;
}

.root-lang-link:hover {
  color: var(--vp-c-brand-1);
  background-color: var(--vp-c-default-soft);
}

.root-lang-screen {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px 12px 16px;
  border-radius: 8px;
  background-color: var(--vp-c-bg-soft);
  margin-bottom: 12px;
  font-size: 14px;
}

.root-lang-screen-label {
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.root-lang-screen-link {
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}
</style>
