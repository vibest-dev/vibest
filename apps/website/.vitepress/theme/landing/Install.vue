<script setup lang="ts">
import { ref } from "vue"

const command = "npm i -g @vibest/cli@beta"
const copied = ref(false)

const copy = async () => {
  await navigator.clipboard.writeText(command)
  copied.value = true
}
</script>

<template>
  <div class="install-block">
    <div class="install">
      <code><span class="prompt">$</span> <span class="command">{{ command }}</span></code>
      <button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
      <span class="sr-only" aria-live="polite">{{ copied ? "Install command copied" : "" }}</span>
    </div>
    <p class="install-note">vibest is in beta: interfaces still change.</p>
  </div>
</template>
