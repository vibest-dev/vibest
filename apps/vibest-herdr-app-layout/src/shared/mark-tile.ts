import type { ProjectMark } from "@vibest/state/project-mark"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image } from "gpui-kit"

import { tile, tileRadius } from "./tool-tile.ts"

const TILE = 18
const LETTERS = 0.46
const BADGE = 10
const DOT = 9
const DOT_BOX = 14

export const badged = (size: number, body: Element, badge: Color | null, ring: Color, name?: string): Element =>
  div()
    .relative()
    .size(size)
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
      : tile(
          size,
          "#ffffff",
          image(picture)
            .size(size - 2)
            .rounded(tileRadius(size) - 1),
        ),
    badge,
    ring,
    name,
  )

export const spaceTile = (color: Color, text: string): Element =>
  h_flex()
    .size(TILE)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(tileRadius(TILE))
    .bg(`${color}29`)
    .text_size(TILE * LETTERS)
    .font_semibold()
    .text_color(color)
    .child(text)

export const markDot = (color: Color, badge: Color | null, ring: Color, name?: string): Element =>
  badged(
    DOT_BOX,
    h_flex().size_full().items_center().justify_center().child(div().size(DOT).rounded(3).bg(color)),
    badge,
    ring,
    name,
  )
