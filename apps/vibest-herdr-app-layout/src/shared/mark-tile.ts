import type { ProjectMark } from "@vibest/state/project-mark"
import { h_flex } from "gpui-base"
import { type Color, div, type Element, image } from "gpui-kit"

import { META } from "./text-size.ts"
import { tile, tileRadius } from "./tool-tile.ts"

const TILE = 22
const BADGE = 10

export const appTile = (mark: ProjectMark, picture: string | null, badge: Color | null, ring: Color): Element =>
  div()
    .relative()
    .size(TILE)
    .flex_none()
    .child(
      picture === null
        ? tile(TILE, mark.color, div().text_size(META).font_bold().text_color("#ffffff").child(mark.text))
        : tile(
            TILE,
            "#ffffff",
            image(picture)
              .size(TILE - 2)
              .rounded(tileRadius(TILE) - 1),
          ),
    )
    .when(badge !== null, (el) =>
      el.child(
        div().absolute().right(-3).bottom(-3).size(BADGE).rounded_full().bg(badge!).border(2).border_color(ring),
      ),
    )

export const spaceTile = (color: Color, text: string): Element =>
  h_flex()
    .size(TILE)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(tileRadius(TILE))
    .bg(`${color}29`)
    .text_size(META)
    .font_bold()
    .text_color(color)
    .child(text)
