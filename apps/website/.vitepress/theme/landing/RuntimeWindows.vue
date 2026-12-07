<script setup lang="ts">
import HarnessMark from "./HarnessMark.vue"
import type { Harness } from "./scene"

interface Agent {
  readonly name: string
  readonly harness: Harness
  readonly depth: number
  readonly working: boolean
}

const agents: readonly Agent[] = [
  { name: "tidepool", harness: "claude", depth: 0, working: true },
  { name: "push-plan-kbpl", harness: "pi", depth: 1, working: false },
  { name: "push-build-wmab", harness: "claude", depth: 1, working: true },
  { name: "push-review-0kx1", harness: "opencode", depth: 1, working: true },
  { name: "alerts-page-yutj", harness: "grok", depth: 1, working: false },
  { name: "alerts-review-6suy", harness: "claude", depth: 1, working: false },
  { name: "map-tiles-s6yy", harness: "grok", depth: 1, working: true },
  { name: "station-markers-gn3y", harness: "agy", depth: 1, working: true },
  { name: "map-search-zfhu", harness: "pi", depth: 1, working: false },
  { name: "docs-q81t", harness: "pi", depth: 1, working: true },
  { name: "alerts-guide-2hcd", harness: "claude", depth: 2, working: true },
  { name: "api-reference-mm4e", harness: "agy", depth: 2, working: false },
]

const transcript = [
  { text: "› Prompt from the vibest plugin", kind: "dim" },
  { text: "❯ Message from @General · Map tests (ses_daeac62f0ffekuDNyfV6H8OYJS)", kind: "msg" },
  { text: "  The station map works: tiles, markers, search, offline. 14 tests pass.", kind: "msg" },
  { text: "⏺ Three of seven teams reported: station map.", kind: "text" },
  { text: "› Prompt from the vibest plugin", kind: "dim" },
  { text: "❯ Message from @General · Docs (ses_daeac6787ffeL34vIzq6KR1XFF)", kind: "msg" },
  { text: "  Docs: 6 pages reviewed, links checked. Ready to merge.", kind: "msg" },
  { text: "⏺ Four of seven teams reported: docs.", kind: "text" },
  { text: "› Prompt from the vibest plugin", kind: "dim" },
  { text: "❯ Message from @General · Release check (ses_daeac85c8ffeqTF3jixo4alG54)", kind: "msg" },
  { text: "  Release 2.4.0 installs cleanly on a fresh machine.", kind: "msg" },
  {
    text: "⏺ All seven teams reported and reviewed. Ready to merge: push notices, alerts page, station map, docs, surge forecast, data import, release 2.4.0.",
    kind: "text",
  },
]

const tabs = ["1", "Push plan", "Push build", "Push review", "Alerts page", "Alerts review"]

const sidebar = [
  { title: "tidepool · 1", agent: "general · claude", working: true },
  { title: "tidepool · Push plan", agent: "general · pi", working: false },
  { title: "tidepool · Push build", agent: "general · claude", working: true },
  { title: "tidepool · Push review", agent: "general · opencode", working: true },
  { title: "tidepool · Alerts page", agent: "general · grok", working: false },
  { title: "tidepool · Map tiles", agent: "general · grok", working: true },
  { title: "tidepool · Station markers", agent: "general · agy", working: true },
]

const windows: readonly { title: string; harness: Harness; active?: boolean }[] = [
  { title: "Vibest/tidepool", harness: "claude", active: true },
  { title: "Push plan", harness: "pi" },
  { title: "Push build", harness: "claude" },
  { title: "Push review", harness: "opencode" },
  { title: "Alerts page", harness: "grok" },
  { title: "Alerts review", harness: "claude" },
  { title: "Map tiles", harness: "grok" },
  { title: "Station markers", harness: "agy" },
  { title: "Map search", harness: "pi" },
  { title: "Docs", harness: "pi" },
]
</script>

<template>
  <div class="runtimes">
    <figure class="runtime runtime-app">
      <div class="app" aria-hidden="true">
        <div class="app-side">
          <div class="app-lights"><i /><i /><i /></div>
          <p class="app-project">tidepool</p>
          <p class="app-heading">Agents</p>
          <ul>
            <li
              v-for="agent in agents"
              :key="agent.name"
              :class="{ first: agent.depth === 0 }"
              :style="{ '--depth': agent.depth }"
            >
              <span v-if="agent.depth > 0" class="app-guide" />
              <HarnessMark :harness="agent.harness" />
              <span class="app-name">{{ agent.name }}</span>
              <span class="app-ring" :class="{ working: agent.working }" />
            </li>
          </ul>
          <p class="app-machine">This computer</p>
        </div>
        <div class="app-main">
          <div class="app-tabs"><span class="on">tidepool</span><span>push-build-wmab</span><span>docs-q81t</span></div>
          <div class="screen claude-screen">
            <p class="banner"><span class="claude-logo">▐▛███▜▌</span> <strong>Claude Code</strong></p>
            <p v-for="(line, index) in transcript" :key="index" :class="line.kind">{{ line.text }}</p>
            <p class="prompt-box">❯</p>
            <p class="dim">⏸ manual mode on · ? for shortcuts</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>herdr-app on herdr-core.</strong> Every agent of the project sits in herdr-app's own Agents list, under
        the agent that started it, with its harness and its state. Click one to step in and type.
      </figcaption>
    </figure>

    <figure class="runtime runtime-tui">
      <div class="tui" aria-hidden="true">
        <p class="tui-tabs">
          <span class="tui-spaces">spaces</span>
          <span v-for="(tab, index) in tabs" :key="tab" :class="{ on: index === 0 }">{{ tab }}</span>
          <span>+</span>
        </p>
        <div class="tui-body">
          <div class="tui-side">
            <p class="tui-head"><span>agents</span><span>grouped</span></p>
            <template v-for="(item, index) in sidebar" :key="item.title">
              <p class="tui-title" :class="{ on: index === 0 }">
                <span :class="{ working: item.working }">o</span> {{ item.title }}
              </p>
              <p class="tui-agent">{{ item.agent }}</p>
            </template>
          </div>
          <div class="screen tui-screen">
            <p class="text">
              ⏺ Linked the teams that share work: push notices with the alerts page and the surge forecast.
            </p>
            <p class="dim">› Prompt from the vibest plugin</p>
            <p class="msg">❯ Message from @General · Alerts review (ses_daeac556cffeA1JdJdPIfbZcpc)</p>
            <p class="msg">The alerts page is reviewed and fixed. Ready to merge.</p>
            <p class="text">⏺ Two of seven teams reported: alerts page.</p>
            <p class="prompt-box">❯</p>
            <p class="dim">⏸ manual mode on · ? for shortcuts</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>herdr.</strong> Every agent is a tab of the same workspace, and herdr's sidebar lists them with their
        state.
      </figcaption>
    </figure>

    <figure class="runtime runtime-rex">
      <div class="rex" aria-hidden="true">
        <div class="rex-side">
          <div class="app-lights"><i /><i /><i /></div>
          <p class="rex-machine">This Mac</p>
          <p class="rex-session">tidepool</p>
          <p v-for="item in windows" :key="item.title" class="rex-window" :class="{ on: item.active }">
            <HarnessMark :harness="item.harness" />
            {{ item.title }}
          </p>
        </div>
        <div class="rex-main">
          <p class="rex-title"><strong>Claude Code</strong> ~/src/tidepool</p>
          <div class="screen rex-screen">
            <p class="dim">› Prompt from the vibest plugin</p>
            <p class="msg">❯ Message from @General · Map tests (ses_daeac62f0ffekuDNyfV6H8OYJS)</p>
            <p class="msg">The station map works: tiles, markers, search, offline. 14 tests pass.</p>
            <p class="text">⏺ Three of seven teams reported: station map.</p>
            <p class="prompt-box">❯</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>Rex.</strong> Every agent is a window of the same Rex session, listed in its sidebar.
      </figcaption>
    </figure>
  </div>
</template>
