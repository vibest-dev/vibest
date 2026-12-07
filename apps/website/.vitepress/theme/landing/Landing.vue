<script setup lang="ts">
import { ref } from "vue"

import HeroGraph from "./HeroGraph.vue"

import "./landing.css"
import RuntimeWindows from "./RuntimeWindows.vue"
import Teams from "./Teams.vue"

const install = "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"
const copied = ref(false)

const copy = async () => {
  await navigator.clipboard.writeText(install)
  copied.value = true
}

const harnesses = [
  { name: "Claude Code", note: "Supported." },
  { name: "Pi", note: "Supported." },
  { name: "OpenCode", note: "Supported, in OpenCode's standalone mode, with the models OpenCode itself lists." },
  { name: "Grok Build", note: "Needs Grok Build 2.0 or newer." },
  { name: "Antigravity", note: "Needs a one-time setup step and your own Google sign-in." },
]
</script>

<template>
  <div class="landing">
    <section class="hero">
      <div class="hero-top">
        <h1>Type vibest. Your agent brings the&nbsp;others.</h1>
        <p class="hero-lede">
          You talk to one coding agent. When the work splits, it starts more agents on Claude Code, Pi, OpenCode, Grok
          Build and Antigravity, each in its own terminal of the runtime you already use and its own git worktree. They
          link up, message each other, and report back.
        </p>
      </div>
      <div class="hero-actions">
        <div class="install">
          <code><span class="prompt">$</span> <span class="command">{{ install }}</span></code>
          <button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
          <span class="sr-only" aria-live="polite">{{ copied ? "Install command copied" : "" }}</span>
        </div>
        <a class="docs-link" href="/features/entry">Read the docs</a>
      </div>
      <div class="stage">
        <HeroGraph />
      </div>
      <dl class="legend">
        <div>
          <dt>The agent you talk to</dt>
          <dd>
            You run <code>vibest</code> in your project and talk to it in plain words. You never type another command.
          </dd>
        </div>
        <div>
          <dt>Agents it starts</dt>
          <dd>
            Each in its own terminal and worktree, on whichever harness suits the job. Any of them can start more.
          </dd>
        </div>
        <div>
          <dt>Links between them</dt>
          <dd>Who may message whom. The agents set the links, sideways between peers as well as back to you.</dd>
        </div>
      </dl>
    </section>

    <section class="band runtime">
      <div class="band-head">
        <h2>It lives in the runtime you already use.</h2>
        <p>
          vibest has no window of its own. Every agent is a real terminal of your runtime, running its vendor's own CLI
          on your own login, and you can step into any of them and type. herdr and Rex run the terminals; vibest gives
          the agents inside them an address, an inbox and a record.
        </p>
      </div>
      <RuntimeWindows />
    </section>

    <section class="band">
      <div class="band-head">
        <h2>Teams of any shape. The agents decide.</h2>
        <p>
          vibest names no boss and fixes no chain of command. Every session is the same kind of thing, and a link
          decides who may message whom. The agent you talk to is the one you started, not necessarily a coordinator.
        </p>
      </div>
      <Teams />
    </section>

    <section class="band">
      <div class="band-head">
        <h2>Nothing is guessed.</h2>
        <p>vibest never decides that an agent is done, never acts for you, and never drops work.</p>
      </div>
      <dl class="claims">
        <div>
          <dt>Reports are messages.</dt>
          <dd>
            An agent that goes quiet is not reported as finished. Work comes back only when an agent sends it, to the
            agent that asked.
          </dd>
        </div>
        <div>
          <dt>Work waits for a slot.</dt>
          <dd>Set a limit on running agents. Anything past it waits and starts on its own; nothing is refused.</dd>
        </div>
        <div>
          <dt>Restarts keep the conversation.</dt>
          <dd>Restart or update vibest while agents work. Every conversation and every message is still there.</dd>
        </div>
      </dl>
    </section>

    <section class="band harness-band">
      <div class="band-head">
        <h2>Bring the agents you already pay for.</h2>
        <p>
          Mix vendors in one team. Each agent runs its own CLI on your own subscription, and vibest joins each one
          through that harness's own plugin or hook mechanism. Agents can also run on another machine over ssh, in the
          same graph.
        </p>
      </div>
      <dl class="harnesses">
        <div v-for="harness in harnesses" :key="harness.name">
          <dt>{{ harness.name }}</dt>
          <dd>{{ harness.note }}</dd>
        </div>
      </dl>
    </section>

    <section class="band before">
      <h2>Before you install</h2>
      <ul>
        <li>Agents run with your full shell and no sandbox. Use it where you would let an agent work alone.</li>
        <li>You need herdr, herdr-core or Rex as your terminal runtime.</li>
        <li>Builds are for macOS on Apple silicon and Linux x64.</li>
        <li>This is early software, made by one person. Interfaces still change.</li>
      </ul>
    </section>

    <section class="finale">
      <p class="finale-command">cd your-repo &amp;&amp; vibest</p>
      <div class="install">
        <code><span class="prompt">$</span> <span class="command">{{ install }}</span></code>
        <button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
      </div>
      <p class="finale-npm">Or with npm: <code>npm i -g @vibest/cli</code></p>
    </section>
  </div>
</template>
