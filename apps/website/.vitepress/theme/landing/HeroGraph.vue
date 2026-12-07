<script setup lang="ts">
import { ref } from "vue"

import { curve, type Box, type Link } from "./graph"
import { useMotion } from "./useMotion"

interface Line {
  readonly text: string
  readonly kind?: "you" | "tool" | "out" | "message" | "dim"
}

interface Pane {
  readonly id: string
  readonly title: string
  readonly harness: string
  readonly lines: readonly Line[]
}

interface Layout {
  readonly name: "wide" | "narrow"
  readonly width: number
  readonly height: number
  readonly boxes: Readonly<Record<string, Box>>
  readonly links: readonly Link[]
}

const panes: readonly Pane[] = [
  {
    id: "lead",
    title: "tidepool",
    harness: "Claude Code",
    lines: [
      {
        text: "› Add per-key rate limits, tide predictions and station search to the API, with tests and a docs site. Split it up and have it reviewed.",
        kind: "you",
      },
      { text: "⏺ Bash(vibest run pi --title \"Rate limits\" -- '…')", kind: "tool" },
      { text: '  ⎿ {"id":"ses_db07c3f95ffeT2hLq9ZsW4cNxA"}', kind: "out" },
      { text: "⏺ Bash(vibest session link ses_db07c3f9 ses_db07c3e1 ses_db07c3d4)", kind: "tool" },
      { text: '  ⎿ {"edges":[…]}', kind: "out" },
      { text: "Message from @General · Rate limits (ses_db07c3f95ffe…)", kind: "message" },
      { text: "Limiter in place, tests pass. Ready for review.", kind: "message" },
    ],
  },
  {
    id: "pi",
    title: "Rate limits",
    harness: "Pi",
    lines: [
      { text: "> Add per-key rate limits to the API. Report back when the tests pass.", kind: "you" },
      { text: "write src/api/limit.ts", kind: "dim" },
      { text: "$ bun test api/limit", kind: "tool" },
      { text: "  14 pass, 0 fail", kind: "out" },
      { text: "$ vibest send ses_db07c41a -- 'Limiter in place…'", kind: "tool" },
      { text: '  {"queued":true}', kind: "out" },
    ],
  },
  {
    id: "opencode",
    title: "Limiter tests",
    harness: "OpenCode",
    lines: [
      { text: "Write tests for the limiter in src/api/limit.ts.", kind: "you" },
      { text: "Message from @General · Rate limits", kind: "message" },
      { text: "The burst size is final: 20.", kind: "message" },
      { text: "Bash bun test", kind: "tool" },
      { text: "  22 pass, 0 fail", kind: "out" },
    ],
  },
  {
    id: "grok",
    title: "Station search",
    harness: "Grok Build",
    lines: [
      { text: "Own station search: split the work, then review what comes back.", kind: "you" },
      { text: "$ vibest run pi --title \"Search index\" -- '…'", kind: "tool" },
      { text: '  {"id":"ses_db07c3b2…"}', kind: "out" },
      { text: "$ vibest run claude --title \"Search review\" -- '…'", kind: "tool" },
      { text: '  {"id":"ses_db07c3c1…"}', kind: "out" },
    ],
  },
  {
    id: "agy",
    title: "API docs",
    harness: "Antigravity",
    lines: [
      { text: "Document the new endpoints for the docs site.", kind: "you" },
      { text: "Created docs/api/limits.md", kind: "dim" },
      { text: "Created docs/api/stations.md", kind: "dim" },
      { text: "$ vibest send ses_db07c3c1 -- 'Endpoints documented.'", kind: "tool" },
    ],
  },
  {
    id: "review",
    title: "Search review",
    harness: "Claude Code",
    lines: [
      { text: "› Review the station search change against the API docs.", kind: "you" },
      { text: "Message from @General · API docs", kind: "message" },
      { text: "Endpoints documented. Cite them in the review.", kind: "message" },
      { text: "⏺ Read(src/api/stations.ts)", kind: "tool" },
    ],
  },
]

const layouts: readonly Layout[] = [
  {
    name: "wide",
    width: 1200,
    height: 800,
    boxes: {
      lead: { x: 350, y: 0, w: 500, h: 292 },
      pi: { x: 20, y: 350, w: 340, h: 196 },
      opencode: { x: 430, y: 400, w: 340, h: 176 },
      grok: { x: 840, y: 350, w: 340, h: 196 },
      agy: { x: 130, y: 620, w: 320, h: 160 },
      review: { x: 750, y: 620, w: 320, h: 160 },
    },
    links: [
      { from: "lead", to: "pi", sides: ["left", "top"], pulse: "both", delay: 0 },
      { from: "lead", to: "opencode", sides: ["bottom", "top"], pulse: "back", delay: 1.2 },
      { from: "lead", to: "grok", sides: ["right", "top"], pulse: "both", delay: 0.6 },
      { from: "pi", to: "opencode", sides: ["right", "left"], pulse: "forward", delay: 0.3 },
      { from: "opencode", to: "grok", sides: ["right", "left"], pulse: "both", delay: 1.8 },
      { from: "pi", to: "agy", sides: ["bottom", "top"], pulse: "none", delay: 0 },
      { from: "grok", to: "review", sides: ["bottom", "top"], pulse: "back", delay: 0.9 },
      { from: "agy", to: "review", sides: ["right", "left"], pulse: "forward", delay: 2.2 },
    ],
  },
  {
    name: "narrow",
    width: 360,
    height: 860,
    boxes: {
      lead: { x: 0, y: 0, w: 360, h: 250 },
      pi: { x: 0, y: 330, w: 170, h: 170 },
      grok: { x: 190, y: 330, w: 170, h: 170 },
      opencode: { x: 0, y: 580, w: 170, h: 150 },
      review: { x: 190, y: 640, w: 170, h: 150 },
    },
    links: [
      { from: "lead", to: "pi", sides: ["bottom", "top"], pulse: "both", delay: 0 },
      { from: "lead", to: "grok", sides: ["bottom", "top"], pulse: "back", delay: 0.6 },
      { from: "pi", to: "grok", sides: ["right", "left"], pulse: "both", delay: 1.1 },
      { from: "pi", to: "opencode", sides: ["bottom", "top"], pulse: "forward", delay: 0.4 },
      { from: "grok", to: "review", sides: ["bottom", "top"], pulse: "back", delay: 1.5 },
      { from: "opencode", to: "review", sides: ["right", "left"], pulse: "both", delay: 2 },
    ],
  },
]

const order = ["lead", "pi", "grok", "opencode", "agy", "review"]

const root = ref<HTMLElement | null>(null)
const moving = useMotion(root)

const path = (layout: Layout, link: Link) => curve(layout.boxes[link.from]!, layout.boxes[link.to]!, link.sides)

const place = (layout: Layout, id: string) => {
  const box = layout.boxes[id]!

  return {
    left: `${(box.x / layout.width) * 100}%`,
    top: `${(box.y / layout.height) * 100}%`,
    width: `${(box.w / layout.width) * 100}%`,
    height: `${(box.h / layout.height) * 100}%`,
    "--enter": `${0.15 + order.indexOf(id) * 0.12}s`,
  }
}

const shown = (layout: Layout) => panes.filter((pane) => pane.id in layout.boxes)
</script>

<template>
  <div
    ref="root"
    class="graph"
    role="img"
    aria-label="Six coding agents as panes of their own harnesses: Claude Code, Pi, OpenCode, Grok Build, Antigravity and a second Claude Code. The session you talk to sits at the top. Links join it to the agents it started and run sideways between peers, with messages travelling both ways."
  >
    <div
      v-for="layout in layouts"
      :key="layout.name"
      class="graph-layer"
      :class="layout.name"
      :style="{ aspectRatio: `${layout.width} / ${layout.height}` }"
      aria-hidden="true"
    >
      <svg class="graph-links" :viewBox="`0 0 ${layout.width} ${layout.height}`">
        <path
          v-for="(link, index) in layout.links"
          :key="`${link.from}-${link.to}`"
          class="graph-link"
          :d="path(layout, link)"
          pathLength="1"
          :style="{ '--enter': `${0.5 + index * 0.08}s` }"
        />
        <template v-if="moving">
          <template v-for="link in layout.links" :key="`pulse-${link.from}-${link.to}`">
            <circle v-if="link.pulse === 'forward' || link.pulse === 'both'" class="graph-pulse" r="3.5">
              <animateMotion
                :path="path(layout, link)"
                dur="2.6s"
                :begin="`${1.6 + link.delay}s`"
                repeatCount="indefinite"
              />
            </circle>
            <circle v-if="link.pulse === 'back' || link.pulse === 'both'" class="graph-pulse" r="3.5">
              <animateMotion
                :path="path(layout, link)"
                dur="2.6s"
                :begin="`${2.9 + link.delay}s`"
                repeatCount="indefinite"
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
              />
            </circle>
          </template>
        </template>
      </svg>
      <div
        v-for="pane in shown(layout)"
        :key="pane.id"
        class="pane"
        :class="{ lead: pane.id === 'lead' }"
        :style="place(layout, pane.id)"
      >
        <div class="pane-bar">
          <span class="pane-title">{{ pane.title }}</span>
          <span class="pane-harness">{{ pane.harness }}</span>
        </div>
        <div class="pane-body">
          <p v-for="(line, index) in pane.lines" :key="index" :class="line.kind">{{ line.text }}</p>
        </div>
      </div>
    </div>
  </div>
</template>
