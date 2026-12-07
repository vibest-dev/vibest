<script setup lang="ts">
import { ref } from "vue"

import { useMotion } from "./useMotion"

interface Node {
  readonly id: string
  readonly label: string
  readonly x: number
  readonly y: number
}

interface Edge {
  readonly a: string
  readonly b: string
  readonly flow: "forward" | "back" | "both" | "none"
}

interface Team {
  readonly name: string
  readonly text: string
  readonly setup: string
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
}

const teams: readonly Team[] = [
  {
    name: "Pipeline",
    text: "Plan, build, review. Each stage hands its work to the next, and only to the next.",
    setup: "vibest session link --chain plan build review",
    nodes: [
      { id: "plan", label: "Claude Code", x: 60, y: 60 },
      { id: "build", label: "Pi", x: 160, y: 150 },
      { id: "review", label: "OpenCode", x: 260, y: 60 },
    ],
    edges: [
      { a: "plan", b: "build", flow: "forward" },
      { a: "build", b: "review", flow: "forward" },
    ],
  },
  {
    name: "Pair",
    text: "Two agents on different harnesses, writing and checking each other's work.",
    setup: "vibest run pi --with ses_db07c3c1 -- '…'",
    nodes: [
      { id: "one", label: "Claude Code", x: 70, y: 105 },
      { id: "two", label: "Pi", x: 250, y: 105 },
    ],
    edges: [{ a: "one", b: "two", flow: "both" }],
  },
  {
    name: "Swarm",
    text: "Everyone linked to everyone, for work that needs the agents to talk it through.",
    setup: "vibest session link a b c d e",
    nodes: [
      { id: "a", label: "Claude Code", x: 160, y: 30 },
      { id: "b", label: "Pi", x: 272, y: 100 },
      { id: "c", label: "Grok Build", x: 225, y: 180 },
      { id: "d", label: "OpenCode", x: 95, y: 180 },
      { id: "e", label: "Antigravity", x: 48, y: 100 },
    ],
    edges: [
      { a: "a", b: "b", flow: "both" },
      { a: "a", b: "c", flow: "none" },
      { a: "a", b: "d", flow: "forward" },
      { a: "a", b: "e", flow: "none" },
      { a: "b", b: "c", flow: "back" },
      { a: "b", b: "d", flow: "none" },
      { a: "b", b: "e", flow: "both" },
      { a: "c", b: "d", flow: "forward" },
      { a: "c", b: "e", flow: "none" },
      { a: "d", b: "e", flow: "back" },
    ],
  },
  {
    name: "Hub",
    text: "One agent with helpers. The helpers report to it, and it reports to you.",
    setup: "vibest run claude --title \"Helper\" -- '…'",
    nodes: [
      { id: "hub", label: "OpenCode", x: 160, y: 105 },
      { id: "h1", label: "Claude Code", x: 55, y: 35 },
      { id: "h2", label: "Pi", x: 265, y: 35 },
      { id: "h3", label: "Grok Build", x: 55, y: 175 },
      { id: "h4", label: "Pi", x: 265, y: 175 },
    ],
    edges: [
      { a: "hub", b: "h1", flow: "both" },
      { a: "hub", b: "h2", flow: "back" },
      { a: "hub", b: "h3", flow: "back" },
      { a: "hub", b: "h4", flow: "both" },
    ],
  },
]

const root = ref<HTMLElement | null>(null)
const moving = useMotion(root)

const line = (team: Team, edge: Edge) => {
  const a = team.nodes.find((node) => node.id === edge.a)!
  const b = team.nodes.find((node) => node.id === edge.b)!

  return `M${a.x} ${a.y} L${b.x} ${b.y}`
}

const begins = (index: number) => `${(index * 0.7) % 2.4}s`
</script>

<template>
  <div ref="root" class="shapes">
    <figure v-for="team in teams" :key="team.name" class="shape">
      <svg
        viewBox="0 0 320 210"
        role="img"
        :aria-label="`${team.name}: ${team.nodes.map((node) => node.label).join(', ')}`"
      >
        <path v-for="edge in team.edges" :key="`${edge.a}-${edge.b}`" class="shape-edge" :d="line(team, edge)" />
        <template v-if="moving">
          <template v-for="(edge, index) in team.edges" :key="`p-${edge.a}-${edge.b}`">
            <circle v-if="edge.flow === 'forward' || edge.flow === 'both'" class="graph-pulse" r="3">
              <animateMotion :path="line(team, edge)" dur="2.2s" :begin="begins(index)" repeatCount="indefinite" />
            </circle>
            <circle v-if="edge.flow === 'back' || edge.flow === 'both'" class="graph-pulse" r="3">
              <animateMotion
                :path="line(team, edge)"
                dur="2.2s"
                :begin="begins(index + 2)"
                repeatCount="indefinite"
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
              />
            </circle>
          </template>
        </template>
        <g v-for="node in team.nodes" :key="node.id" class="shape-node">
          <rect :x="node.x - 44" :y="node.y - 13" width="88" height="26" rx="6" />
          <text :x="node.x" :y="node.y + 4">{{ node.label }}</text>
        </g>
      </svg>
      <figcaption>
        <h3>{{ team.name }}</h3>
        <p>{{ team.text }}</p>
        <code>{{ team.setup }}</code>
      </figcaption>
    </figure>
  </div>
</template>
