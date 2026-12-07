<script setup lang="ts">
const agents = [
  { name: "tidepool", harness: "Claude Code", depth: 0, working: true },
  { name: "rate-limits", harness: "Pi", depth: 1, working: true },
  { name: "limiter-tests", harness: "OpenCode", depth: 1, working: false },
  { name: "station-search", harness: "Grok Build", depth: 1, working: true },
  { name: "search-index", harness: "Pi", depth: 2, working: true },
  { name: "search-review", harness: "Claude Code", depth: 2, working: false },
  { name: "api-docs", harness: "Antigravity", depth: 1, working: true },
]

const tabs = ["1 tidepool", "Rate limits", "Station search", "API docs"]
</script>

<template>
  <div class="runtimes">
    <figure class="runtime app">
      <div class="window" aria-hidden="true">
        <div class="window-bar">
          <span class="window-dots"><i /><i /><i /></span>
          <span><strong>herdr-app</strong> tidepool</span>
        </div>
        <div class="app-body">
          <div class="app-agents">
            <p class="app-heading">Agents</p>
            <ul>
              <li
                v-for="agent in agents"
                :key="agent.name"
                :class="{ first: agent.depth === 0 }"
                :style="{ paddingLeft: `${14 + agent.depth * 16}px` }"
              >
                <span class="app-name">{{ agent.name }}</span>
                <span class="app-harness">{{ agent.harness }}</span>
                <span class="app-ring" :class="{ working: agent.working }" />
              </li>
            </ul>
          </div>
          <div class="app-pane">
            <p class="you">
              › Add per-key rate limits, tide predictions and station search. Split it up and have it reviewed.
            </p>
            <p class="tool">⏺ Bash(vibest run pi --title "Rate limits" -- '…')</p>
            <p class="out">&nbsp;&nbsp;⎿ {"id":"ses_db07c3f95ffeT2hLq9ZsW4cNxA"}</p>
            <p class="message">Message from @General · Station search (ses_db07c3d4affe…)</p>
            <p class="message">Search is in; both helpers reported and the review passed.</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>herdr-app on herdr-core.</strong> New agents appear in herdr-app's own Agents panel, under the agent
        that started them. Click one to step in.
      </figcaption>
    </figure>

    <figure class="runtime tui">
      <div class="window terminal" aria-hidden="true">
        <div class="tui-tabs">
          <span v-for="(tab, index) in tabs" :key="tab" :class="{ active: index === 1 }">{{ tab }}</span>
        </div>
        <div class="tui-body">
          <div class="tui-side">
            <p>tidepool · Rate limits</p>
            <p class="dim">general · pi <span class="dot working" /></p>
            <p>tidepool · Station search</p>
            <p class="dim">general · grok <span class="dot working" /></p>
            <p>tidepool · API docs</p>
            <p class="dim">general · agy <span class="dot" /></p>
          </div>
          <div class="tui-pane">
            <p class="you">&gt; Add per-key rate limits to the API.</p>
            <p class="dim">write src/api/limit.ts</p>
            <p class="tool">$ bun test api/limit</p>
            <p class="out">&nbsp;&nbsp;14 pass, 0 fail</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>herdr.</strong> Each agent opens as a tab in the same workspace, and herdr's sidebar lists them with
        their state. A helper can also open as a split beside the agent that started it.
      </figcaption>
    </figure>

    <figure class="runtime rex">
      <div class="window" aria-hidden="true">
        <div class="window-bar">
          <span class="window-dots"><i /><i /><i /></span>
          <span><strong>Rex</strong> Station search</span>
        </div>
        <div class="rex-body">
          <div class="rex-block">
            <p class="rex-command">grok</p>
            <p class="you">Own station search: split the work, then review what comes back.</p>
            <p class="tool">$ vibest run pi --title "Search index" -- '…'</p>
            <p class="out">&nbsp;&nbsp;{"id":"ses_db07c3b2…"}</p>
          </div>
        </div>
      </div>
      <figcaption>
        <strong>Rex.</strong> Each agent opens as a window of the same Rex session, or as a split in the window of the
        agent that started it.
      </figcaption>
    </figure>
  </div>
</template>
