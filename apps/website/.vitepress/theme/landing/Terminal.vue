<script setup lang="ts">
import { onMounted, onUpdated, ref } from "vue"

import { banners, footers, harnessName, type Pane, type Row } from "./scene"

defineProps<{ pane: Pane; rows: readonly Row[] }>()

const screen = ref<HTMLElement | null>(null)
const lines = ref<HTMLElement | null>(null)
const full = ref(false)

const measure = () => {
  if (screen.value && lines.value) full.value = lines.value.offsetHeight > screen.value.clientHeight
}

onMounted(measure)

onUpdated(measure)
</script>

<template>
  <div class="term" :class="[`term-${pane.size}`, `h-${pane.harness}`]">
    <div class="term-bar">
      <span class="term-title">{{ pane.title }}</span>
      <span class="term-harness">{{ harnessName[pane.harness] }}</span>
    </div>
    <div class="term-screen">
      <div ref="screen" class="term-rows" :class="{ full }">
        <div ref="lines" class="term-lines">
          <div v-if="pane.size === 'lead'" class="term-banner">
            <p v-for="line in banners[pane.harness]" :key="line">{{ line }}</p>
          </div>
          <p
            v-for="row in rows"
            :key="row.text"
            v-text="row.text"
            :class="row.kind"
            :style="{ '--d': `${row.delay}s` }"
          />
        </div>
      </div>
      <p v-if="pane.size !== 'tile'" class="term-foot">{{ footers[pane.harness] }}</p>
    </div>
  </div>
</template>
