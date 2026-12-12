import { Layout } from "@vibest/schema/layout"
import { Text } from "@vibest/schema/text"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { paneTail, readHint, type Runtime, type Terminal } from "../runtime/registry.ts"
import { Spill } from "../spill.ts"

export * as Screen from "./screen.ts"

export const SHOWN_LINES = 10
const LINE_CHARS = 200
const READ_LINES = 500

export const shownTail = (text: string, lines = SHOWN_LINES) => {
  const all = text.split("\n")

  return all
    .slice(Math.max(0, all.length - lines))
    .map((line) => Text.cut(line, LINE_CHARS))
    .join("\n")
}

export interface Owner {
  readonly id: string
  readonly projectId: string
}

export const make = Effect.gen(function* () {
  const spill = yield* Spill.Service
  const layout = yield* Layout

  const lastLines = Effect.fn("Screen.lastLines")(function* (h: Runtime, terminal: Terminal | undefined, owner: Owner) {
    const screen = yield* paneTail(h, terminal, READ_LINES)

    if (screen === "") return ""
    const shown = shownTail(screen)

    if (shown === screen) return `\n\nIts terminal shows:\n\n${shown}`

    const { file, failure } = yield* spill.save({
      directory: layout.scratchpadDir(owner.projectId),
      label: `${owner.id}_terminal`,
      extension: ".txt",
      content: screen,
    })

    const kept = failure === undefined ? `; the ${screen.split("\n").length} lines read are saved to ${file}` : ""

    return `\n\nIts terminal shows (its last lines, each cut to ${LINE_CHARS} characters${kept}):\n\n${shown}`
  })

  const lastLinesOrHint = (h: Runtime, terminal: Terminal | undefined, owner: Owner) =>
    Effect.map(lastLines(h, terminal, owner), (shows) => (shows === "" ? `; ${readHint(owner.id)}` : shows))

  return { lastLines, lastLinesOrHint }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Screen") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Spill.node, PlatformNode.layout],
})
