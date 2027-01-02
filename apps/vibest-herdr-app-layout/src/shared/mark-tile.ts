import type { ProjectMark } from "@vibest/state/project-mark"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image } from "gpui-kit"

import { tile, TILE_SM, tileHeight, tileRadius } from "./tool-tile.ts"

export const SIDEBAR_TILE = TILE_SM
const TILE = SIDEBAR_TILE
const LETTERS = 0.425
const BADGE = 10

export const badged = (size: number, body: Element, badge: Color | null, ring: Color, name?: string): Element =>
  div()
    .relative()
    .w(size)
    .h(tileHeight(size))
    .flex_none()
    .child(body)
    .when(badge !== null, (el) =>
      el.child(
        div()
          .absolute()
          .right(-3)
          .bottom(-3)
          .size(BADGE)
          .rounded_full()
          .bg(badge!)
          .border(2)
          .border_color(ring)
          .when(name !== undefined, (dot) => dot.id("status").role("label").accessibility_label(name!)),
      ),
    )

export const appTile = (
  mark: ProjectMark,
  picture: string | null,
  badge: Color | null,
  ring: Color,
  name?: string,
  size = TILE,
): Element =>
  badged(
    size,
    picture === null
      ? tile(
          size,
          mark.color,
          div()
            .text_size(size * LETTERS)
            .font_semibold()
            .text_color("#ffffff")
            .child(mark.text),
        )
      : h_flex()
          .w(size)
          .h(tileHeight(size))
          .flex_none()
          .items_center()
          .justify_center()
          .child(image(picture).size(tileHeight(size)).rounded(tileRadius(size))),
    badge,
    ring,
    name,
  )

export const spaceTile = (color: Color, text: string): Element =>
  h_flex()
    .w(TILE)
    .h(tileHeight(TILE))
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(tileRadius(TILE))
    .bg(`${color}29`)
    .text_size(TILE * LETTERS)
    .font_semibold()
    .text_color(color)
    .child(text)
