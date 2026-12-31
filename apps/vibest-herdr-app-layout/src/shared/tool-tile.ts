import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

import { THINGS, type ThingTile } from "./icons.ts"

const RADIUS_RATIO = 0.28
const GLYPH_RATIO = 0.6

const THING_TILES = new Map<string, ThingTile>(Object.entries(THINGS))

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

export const toolTile = (path: string, size: number): Element => {
  const glyph = Math.round(size * GLYPH_RATIO)

  if (!path.endsWith(".svg")) return tile(size, "#ffffff", image(path).size(glyph))

  const thing = THING_TILES.get(toolName(path))

  return tile(
    size,
    thing?.tile ?? THINGS.agent.tile,
    svg(path)
      .size(glyph)
      .text_color(thing?.ink ?? THINGS.agent.ink),
  )
}
