<script setup lang="ts">
import type { Harness } from "./scene"

defineProps<{ harness: Harness }>()
</script>

<template>
  <svg class="mark" :class="`mark-${harness}`" viewBox="0 0 16 16" aria-hidden="true">
    <template v-if="harness === 'claude'">
      <rect x="2" y="4" width="12" height="7" rx="1" />
      <rect x="4" y="11" width="2" height="3" />
      <rect x="10" y="11" width="2" height="3" />
      <rect class="cut" x="5" y="6" width="1.6" height="1.6" />
      <rect class="cut" x="9.4" y="6" width="1.6" height="1.6" />
    </template>
    <template v-else-if="harness === 'pi'">
      <rect x="2" y="3" width="12" height="2.4" />
      <rect x="4" y="5" width="2.4" height="8" />
      <rect x="9.6" y="5" width="2.4" height="8" />
    </template>
    <template v-else-if="harness === 'opencode'">
      <rect class="line" x="3" y="2.5" width="10" height="11" rx="1" />
      <rect x="5.5" y="5" width="5" height="6" />
    </template>
    <template v-else-if="harness === 'grok'">
      <circle class="line" cx="8" cy="8" r="5.2" />
      <path class="line" d="M3.5 12.5 L12.5 3.5" />
    </template>
    <template v-else>
      <path d="M8 2 L14 14 H11 L8 7.5 L5 14 H2 Z" />
    </template>
  </svg>
</template>
