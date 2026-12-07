<script setup lang="ts">
import { ref } from "vue"

const command = "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"
const copied = ref(false)

const copy = async () => {
  await navigator.clipboard.writeText(command)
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
