<script setup lang="ts">
import poster from "./film-poster.jpg"
import Install from "./Install.vue"

import "./landing.css"
import RuntimeWindows from "./RuntimeWindows.vue"
import type { Harness } from "./scene"
import Story from "./Story.vue"
import Teams from "./Teams.vue"

const curl = "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"

const film = ""

const harnesses: readonly { id: Harness; name: string; banner: readonly string[]; note: string }[] = [
  {
    id: "claude",
    name: "Claude Code",
    banner: [" ▐▛███▛█", "▝▜██████▀", " ▝▝   ▝▝"],
    note: "Supported.",
  },
  { id: "pi", name: "Pi", banner: [" ▀▀█", " █▀ █"], note: "Supported." },
  {
    id: "opencode",
    name: "OpenCode",
    banner: ["┃", "┃  Build auto", "╹▀▀▀▀▀▀▀▀▀▀▀"],
    note: "Supported, in OpenCode's standalone mode, with the models OpenCode itself lists.",
  },
  {
    id: "grok",
    name: "Grok Build",
    banner: ["╭──────────────────╮", "│ ❯                │", "╰─ always-approve ─╯"],
    note: "Needs Grok Build 2.0 or newer.",
  },
  {
    id: "agy",
    name: "Antigravity",
    banner: ["    ▄▀▀▄", "   ▀▀▀▀▀▀", "  ▀▀▀▀▀▀▀▀", " ▄▀▀    ▀▀▄", "▄▀▀      ▀▀▄"],
    note: "Needs a one-time setup step and your own Google sign-in.",
  },
]
</script>

<template>
  <div class="landing">
    <Story />

    <section class="band runtime-band">
      <div class="band-head">
        <h2>It lives in the runtime you already use.</h2>
        <p>
          vibest has no window of its own. Every agent is a real terminal of your runtime, running its vendor's own CLI
          on your own login, and you can step into any of them and type. herdr-app, herdr and Rex run the terminals;
          vibest gives the agents inside them an address, an inbox and a record.
        </p>
      </div>
      <RuntimeWindows />
    </section>

    <section class="band">
      <div class="band-head">
        <h2>Teams of any shape. The agents decide.</h2>
        <p>
          vibest names no boss and fixes no chain of command. Every session is the same kind of thing, and a link
          decides who may message whom. The agents draw the links themselves, for the work in front of them.
        </p>
      </div>
      <Teams />
    </section>

    <section v-if="film" class="band film">
      <a :href="film" class="film-link">
        <img
          :src="poster"
          width="960"
          height="540"
          alt="The end card of the launch film over its graph of agents."
          decoding="async"
        />
        <span class="film-label">Watch the film</span>
      </a>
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

    <section class="band">
      <div class="band-head">
        <h2>Bring the agents you already pay for.</h2>
        <p>
          Mix vendors in one team. Each agent runs its own CLI on your own subscription, and vibest joins each one
          through that harness's own plugin or hook mechanism. Agents can also run on another machine over ssh, in the
          same graph.
        </p>
      </div>
      <ul class="harnesses">
        <li v-for="harness in harnesses" :key="harness.id" :class="`h-${harness.id}`">
          <pre class="harness-screen" aria-hidden="true">{{ harness.banner.join("\n") }}</pre>
          <p class="harness-name">{{ harness.name }}</p>
          <p class="harness-note">{{ harness.note }}</p>
        </li>
      </ul>
    </section>

    <section class="band before">
      <h2>Before you install</h2>
      <ul>
        <li>Agents run with your full shell and no sandbox. Use it where you would let an agent work alone.</li>
        <li>You need herdr-app on herdr-core, herdr, or Rex as your terminal runtime.</li>
        <li>Builds are for macOS on Apple silicon and Linux x64.</li>
        <li>This is early software, made by one person. Interfaces still change.</li>
      </ul>
    </section>

    <section class="finale">
      <h2>Install it, then type one word.</h2>
      <Install :command="curl" />
      <p class="finale-npm">Or with npm: <code>npm i -g @vibest/cli</code></p>
      <p class="finale-command"><span class="prompt">~/your-repo %</span> vibest<span class="caret" /></p>
    </section>

    <footer class="foot">
      <p class="foot-name">vibest</p>
      <nav aria-label="Site">
        <a href="/features/entry">Docs</a>
        <a href="https://github.com/vibest-dev/vibest">GitHub</a>
        <a href="https://github.com/vibest-dev/vibest/blob/main/LICENSE">MIT License</a>
      </nav>
    </footer>
  </div>
</template>
