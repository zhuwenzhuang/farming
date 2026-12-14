<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'

const { lang } = useData()
const label = computed(() => (lang.value.startsWith('zh')
  ? '集成 Agent Browser 与 CUA Driver'
  : 'Integrates Agent Browser and CUA Driver'))
</script>

<template>
  <span class="docs-card-integration-icons" :aria-label="label">
    <img
      class="integration-icon integration-icon-agent-browser"
      :src="withBase('/integration-icons/agent-browser.svg')"
      alt="Agent Browser"
    >
    <img
      class="integration-icon integration-icon-cua-driver"
      :src="withBase('/integration-icons/cua-driver.svg')"
      alt="CUA Driver"
    >
  </span>
</template>
