<script setup lang="ts">
import { ref } from "vue"

const props = defineProps<{ command: string }>()
const copied = ref(false)

const copy = async () => {
  await navigator.clipboard.writeText(props.command)
  copied.value = true
}
</script>

<template>
  <div class="install">
    <code><span class="prompt">$</span> <span class="command">{{ command }}</span></code>
    <button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
    <span class="sr-only" aria-live="polite">{{ copied ? "Install command copied" : "" }}</span>
  </div>
</template>
