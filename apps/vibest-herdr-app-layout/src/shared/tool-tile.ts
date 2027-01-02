import type { PullState } from "@vibest/state/github-pull"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image, svg } from "gpui-kit"

import { markPath, thingForFile, THINGS, type ThingId, type ThingTile } from "./icons.ts"
import { isLight, themeColors } from "./theme-colors.ts"

const HEIGHT_RATIO = 0.8
const RADIUS_RATIO = 0.2
const GLYPH_RATIO = 0.55

export const TILE_XS = 15
export const TILE_SM = 20
export const TILE_LG = 40

const PULL_THINGS: Readonly<Record<PullState, ThingId>> = {
  open: "pull-request-open",
  draft: "pull-request-draft",
  merged: "pull-request-merged",
  closed: "pull-request-closed",
}

export const tileRadius = (size: number): number => Math.round(size * RADIUS_RATIO)

export const tileHeight = (size: number): number => Math.round(size * HEIGHT_RATIO)

const turnsLight = (fill: Color): boolean =>
  (fill === "#000000" || fill === "#1c1d21") && !isLight(themeColors().background)

export const tile = (size: number, fill: Color, content: Element): Element => {
  const radius = tileRadius(size)

  return h_flex()
    .relative()
    .w(size)
    .h(tileHeight(size))
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(radius)
    .bg(turnsLight(fill) ? "#ebe9e7" : fill)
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
        .h(tileHeight(size) / 2)
        .rounded_t(radius - 1)
        .bg("#ffffff2e"),
    )
}

const inkOn = (thing: ThingTile): Color => (turnsLight(thing.tile) ? "#000000" : thing.ink)

const renderThing = (thing: ThingTile, path: string, size: number): Element => {
  const glyph = thing.full ? tileHeight(size) : Math.round(size * GLYPH_RATIO)

  return tile(size, thing.tile, svg(path).size(glyph).text_color(inkOn(thing)))
}

export const thingTile = (id: ThingId, size: number, picture?: string): Element => {
  if (picture === undefined) return renderThing(THINGS[id], markPath(id), size)

  const glyph = Math.round(size * GLYPH_RATIO)

  if (!picture.endsWith(".svg")) return tile(size, "#ffffff", image(picture).size(glyph))

  return tile(size, THINGS[id].tile, svg(picture).size(glyph).text_color(inkOn(THINGS[id])))
}

export const fileTile = (path: string, size: number): Element => thingTile(thingForFile(path), size)

export const pullTile = (state: PullState, size: number): Element => thingTile(PULL_THINGS[state], size)
