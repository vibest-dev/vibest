<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"

import { curve, type Box } from "./graph"
import Install from "./Install.vue"
import { cameras, edges, floors, hands, machine, panes, world, type Edge, type Moment, type Pane } from "./scene"
import Terminal from "./Terminal.vue"

const stage = ref<HTMLElement | null>(null)
const steps = ref<HTMLElement[]>([])
const beat = ref(0)
const view = reactive({ width: 1440, height: 836 })
const clock = reactive({ seconds: 0, hand: -1, moving: false })
const timers = reactive({ seconds: 0, hand: 0 })

interface Observers {
  observer?: IntersectionObserver
  stage?: IntersectionObserver
  resize?: ResizeObserver
}

const watchers: Observers = {}

const narrow = computed(() => view.width < 720)

const progress = computed(() => [clock.seconds, clock.hand, Number.POSITIVE_INFINITY])

const shown = (moment: Moment) =>
  beat.value > moment.beat || (beat.value === moment.beat && (progress.value[moment.beat] ?? 0) >= moment.at)

const box = (id: string): Box => {
  const pane = panes.find((candidate) => candidate.id === id)!

  return narrow.value && beat.value < 2 && pane.narrow ? pane.narrow : pane.wide
}

const path = (edge: Edge) => curve(box(edge.from), box(edge.to), edge.sides)

const camera = computed(() => {
  const target = cameras[narrow.value ? "narrow" : "wide"][beat.value]!

  const area = narrow.value
    ? { x: 0, y: 0, w: view.width, h: view.height * 0.54 }
    : beat.value === 2
      ? { x: 0, y: 0, w: view.width, h: view.height * 0.74 }
      : { x: view.width * 0.38, y: 0, w: view.width * 0.62, h: view.height }

  const scale = Math.min(area.w / target.w, area.h / target.h, 1.25)
  const x = area.x + (area.w - target.w * scale) / 2 - target.x * scale
  const y = area.y + (area.h - target.h * scale) / 2 - target.y * scale

  return { transform: `translate(${x}px, ${y}px) scale(${scale})`, width: `${world.w}px`, height: `${world.h}px` }
})

const place = (pane: Pane) => {
  const { x, y, w, h } = box(pane.id)

  return { transform: `translate(${x}px, ${y}px)`, width: `${w}px`, height: `${h}px` }
}

const visiblePanes = computed(() => panes.filter(shown))

const visibleFloors = computed(() => {
  const target = cameras[narrow.value ? "narrow" : "wide"][beat.value]!

  return floors.filter((floor) => shown(floor) && floor.x > target.x + 150 && floor.x < target.x + target.w - 150)
})

const visibleEdges = computed(() => edges.filter(shown))

const idle = computed(() =>
  clock.moving && beat.value !== 1 ? visibleEdges.value.filter((edge) => edge.pulse !== "none") : [],
)

const hand = computed(() => {
  const current = hands[clock.hand]

  if (!clock.moving || beat.value !== 1 || !current) return undefined

  const edge = edges.find(
    (candidate) =>
      (candidate.from === current.from && candidate.to === current.to) ||
      (candidate.from === current.to && candidate.to === current.from),
  )!

  return { key: clock.hand, path: path(edge), back: edge.from !== current.from }
})

watch(
  () => hand.value?.key,
  (key) => {
    const element = stage.value?.querySelector(".carried animateMotion")

    if (key === undefined || !(element instanceof SVGAnimationElement)) return

    window.setTimeout(() => {
      element.parentElement?.setAttribute("opacity", "1")
      element.beginElement()
    }, 1100)
  },
  { flush: "post" },
)

const rows = (pane: Pane) => pane.rows.filter(shown)

const runHands = () => {
  if (clock.hand >= hands.length) return

  clock.hand = 0
  window.clearInterval(timers.hand)
  timers.hand = window.setInterval(() => {
    clock.hand += 1

    if (clock.hand >= hands.length) window.clearInterval(timers.hand)
  }, 3000)
}

watch(beat, (next) => {
  if (next === 1 && clock.moving) runHands()
})

onMounted(() => {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches

  if (stage.value) {
    watchers.resize = new ResizeObserver(([entry]) => {
      view.width = entry?.contentRect.width ?? view.width
      view.height = entry?.contentRect.height ?? view.height
    })
    watchers.resize.observe(stage.value)
  }

  watchers.observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) beat.value = Number(entry.target.getAttribute("data-beat"))
      }
    },
    { rootMargin: "-50% 0px -50% 0px" },
  )

  for (const step of steps.value) watchers.observer.observe(step)

  if (reduced) {
    clock.seconds = Number.POSITIVE_INFINITY
    clock.hand = hands.length

    return
  }

  clock.moving = true
  timers.seconds = window.setInterval(() => {
    clock.seconds += 0.1

    if (clock.seconds > 7) window.clearInterval(timers.seconds)
  }, 100)

  watchers.stage = new IntersectionObserver(([entry]) => {
    const svg = stage.value?.querySelector("svg")

    if (entry?.isIntersecting) svg?.unpauseAnimations()
    else svg?.pauseAnimations()
  })

  if (stage.value) watchers.stage.observe(stage.value)
})

onBeforeUnmount(() => {
  window.clearInterval(timers.seconds)
  window.clearInterval(timers.hand)
  watchers.observer?.disconnect()
  watchers.stage?.disconnect()
  watchers.resize?.disconnect()
})
</script>

<template>
  <section class="story" :class="{ narrow }">
    <div ref="stage" class="stage" :class="{ far: beat === 2 }" :data-beat="beat">
      <div class="world" :style="camera" aria-hidden="true">
        <div
          class="machine"
          :class="{ on: beat === 2 }"
          :style="{
            transform: `translate(${machine.x}px, ${machine.y}px)`,
            width: `${machine.w}px`,
            height: `${machine.h}px`,
          }"
        >
          <p><strong>{{ machine.name }}</strong> {{ machine.note }}</p>
        </div>
        <svg class="links" :viewBox="`0 0 ${world.w} ${world.h}`" :width="world.w" :height="world.h">
          <path
            v-for="edge in visibleEdges"
            :key="`${edge.from}-${edge.to}`"
            class="link"
            :class="[edge.kind, { quiet: beat === 1 && edge.beat === 2 }]"
            :d="path(edge)"
            pathLength="1"
          />
          <template v-for="(edge, index) in idle" :key="`idle-${edge.from}-${edge.to}`">
            <circle v-if="edge.pulse !== 'back'" class="pulse" r="5">
              <animateMotion
                :path="path(edge)"
                dur="2.8s"
                :begin="`-${(index * 0.37) % 2.8}s`"
                repeatCount="indefinite"
              />
            </circle>
            <circle v-if="edge.pulse !== 'forward'" class="pulse" r="5">
              <animateMotion
                :path="path(edge)"
                dur="2.8s"
                :begin="`-${(index * 0.37 + 1.4) % 2.8}s`"
                repeatCount="indefinite"
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
              />
            </circle>
          </template>
          <circle v-if="hand" :key="`hand-${hand.key}`" class="pulse carried" r="8" opacity="0">
            <animateMotion
              :path="hand.path"
              dur="1.5s"
              begin="indefinite"
              fill="freeze"
              :keyPoints="hand.back ? '1;0' : '0;1'"
              keyTimes="0;1"
              calcMode="linear"
            />
          </circle>
        </svg>
        <p
          v-for="floor in visibleFloors"
          :key="floor.name"
          class="floor"
          :style="{ transform: `translate(${floor.x}px, ${floor.y}px)` }"
        >
          <strong>{{ floor.name }}</strong> {{ floor.role }}
        </p>
        <div
          v-for="pane in visiblePanes"
          :key="pane.id"
          class="slot"
          :class="{ lead: pane.id === 'lead', dim: beat === 1 && pane.beat === 2 }"
          :style="place(pane)"
        >
          <Terminal :pane="pane" :rows="rows(pane)" />
        </div>
      </div>
      <div class="captions">
        <div class="caption hero-caption" :class="{ on: beat === 0 }" :inert="beat !== 0">
          <h1>Type vibest. Your agent brings the&nbsp;others.</h1>
          <p class="lede">
            You talk to one coding agent. It starts the others on Claude Code, Pi, OpenCode, Grok Build and Antigravity,
            each in its own terminal of the runtime you already use, and they report back.
          </p>
          <div class="actions">
            <Install />
            <a class="docs-link" href="/features/entry">Read the docs</a>
          </div>
        </div>
        <div class="caption" :class="{ on: beat === 1 }" :inert="beat !== 1">
          <h2>One team, start to finish.</h2>
          <p>
            The plan goes to the build, the build to the review, and the review reports to the agent you talked to. Each
            hand-off is a message along a link the agents made themselves.
          </p>
        </div>
        <div class="caption wide-caption" :class="{ on: beat === 2 }" :inert="beat !== 2">
          <h2>Then every team at once.</h2>
          <p>
            A pair, a swarm, a hub with its own helpers, a release pipeline, and two teams on a second machine. Links
            run between teams too, so peers settle details without going through you.
          </p>
        </div>
      </div>
    </div>
    <div class="steps">
      <div v-for="index in 3" :key="index" ref="steps" class="step" :data-beat="index - 1" />
    </div>
  </section>
</template>
