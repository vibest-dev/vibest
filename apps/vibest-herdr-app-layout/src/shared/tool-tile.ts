import type { PullState } from "@vibest/state/github-pull"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

import { markPath, thingForFile, THINGS, type ThingId, type ThingTile } from "./icons.ts"

const RADIUS_RATIO = 0.28
const GLYPH_RATIO = 0.6

export const TILE_XS = 14
export const TILE_SM = 18
export const TILE_LG = 36

const THING_TILES = new Map<string, ThingTile>(Object.entries(THINGS))

const THING_BY_PATH = new Map<string, ThingTile>()

for (const thing of Object.values(THINGS)) THING_BY_PATH.set(`mods/vibest-sidebar/${thing.mark}`, thing)

const PULL_THINGS: Readonly<Record<PullState, ThingId>> = {
  open: "pull-request-open",
  draft: "pull-request-draft",
  merged: "pull-request-merged",
  closed: "pull-request-closed",
}

const toolName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.svg$/, "")

export const tileRadius = (size: number): number => Math.round(size * RADIUS_RATIO)

export const tile = (size: number, fill: Color, content: Element): Element => {
  const radius = tileRadius(size)

  return h_flex()
    .relative()
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(radius)
    .bg(fill)
    .border(1)
    .border_color("#0000001f")
    .shadow_xs()
    .child(content)
    .child(
      div()
        .absolute()
        .top(0)
        .left(0)
        .right(0)
        .h(size / 2)
        .rounded_t(radius - 1)
        .bg("#ffffff2e"),
    )
}

const renderThing = (thing: ThingTile, path: string, size: number): Element => {
  if (thing.full) {
    const inner = Math.max(1, size - 2)
    const radius = Math.max(0, tileRadius(size) - 1)

    return tile(
      size,
      thing.tile,
      div().size(inner).rounded(radius).overflow_hidden().child(svg(path).size(inner).text_color(thing.ink)),
    )
  }

  const glyph = Math.round(size * GLYPH_RATIO)

  return tile(size, thing.tile, svg(path).size(glyph).text_color(thing.ink))
}

export const thingTile = (id: ThingId, size: number): Element => renderThing(THINGS[id], markPath(id), size)

export const fileTile = (path: string, size: number): Element => thingTile(thingForFile(path), size)

export const pullTile = (state: PullState, size: number): Element => thingTile(PULL_THINGS[state], size)

export const toolTile = (path: string, size: number): Element => {
  const glyph = Math.round(size * GLYPH_RATIO)

  if (!path.endsWith(".svg")) return tile(size, "#ffffff", image(path).size(glyph))

  const thing = THING_BY_PATH.get(path) ?? THING_TILES.get(toolName(path)) ?? THINGS.agent

  return renderThing(thing, path, size)
}
