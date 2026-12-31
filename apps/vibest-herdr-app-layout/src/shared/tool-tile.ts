import type { PullState } from "@vibest/state/github-pull"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

import { markPath, thingForFile, THINGS, type ThingId, type ThingTile } from "./icons.ts"

const RADIUS_RATIO = 0.28
const GLYPH_RATIO = 0.6

export const TILE_XS = 14
export const TILE_SM = 18
export const TILE_LG = 36

const PULL_THINGS: Readonly<Record<PullState, ThingId>> = {
  open: "pull-request-open",
  draft: "pull-request-draft",
  merged: "pull-request-merged",
  closed: "pull-request-closed",
}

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

export const thingTile = (id: ThingId, size: number, picture?: string): Element => {
  if (picture === undefined) return renderThing(THINGS[id], markPath(id), size)

  const glyph = Math.round(size * GLYPH_RATIO)

  if (!picture.endsWith(".svg")) return tile(size, "#ffffff", image(picture).size(glyph))

  return tile(size, THINGS[id].tile, svg(picture).size(glyph).text_color(THINGS[id].ink))
}

export const fileTile = (path: string, size: number): Element => thingTile(thingForFile(path), size)

export const pullTile = (state: PullState, size: number): Element => thingTile(PULL_THINGS[state], size)
