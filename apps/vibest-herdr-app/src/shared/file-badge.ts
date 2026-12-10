import { h_flex } from "gpui-base"
import { type Color, type Element, svg } from "gpui-kit"

import { fileVisual } from "./file-meta.ts"
import { SMALL_ICON } from "./icon-button.ts"
import { SMALL } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { RADIUS_SMALL } from "./tokens.ts"

export const tint = (hex: Color, alpha: string): Color => (hex.length === 7 ? `${hex}${alpha}` : hex)

export const fileBadge = (t: Theme, nameOrPath: string, compact = false): Element => {
  const visual = fileVisual(nameOrPath)
  const color = t[visual.color] ?? t.muted

  if (visual.kind === "badge" && visual.badge !== null) {
    return h_flex()
      .min_w(compact ? 26 : 28)
      .h(compact ? 18 : 20)
      .px(3)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(RADIUS_SMALL)
      .bg(tint(color, "1f"))
      .text_color(color)
      .text_size(SMALL())
      .font_bold()
      .child(visual.badge)
  }

  if (visual.kind === "image") {
    return h_flex()
      .min_w(compact ? 26 : 28)
      .h(compact ? 18 : 20)
      .px(3)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(RADIUS_SMALL)
      .bg(tint(color, "1f"))
      .text_color(color)
      .text_size(SMALL())
      .font_bold()
      .child("IMG")
  }

  return h_flex()
    .w(compact ? 26 : 28)
    .h(compact ? 18 : 20)
    .flex_none()
    .items_center()
    .justify_center()
    .child(
      svg("mods/files/file.svg")
        .size(compact ? SMALL_ICON : 14)
        .flex_none()
        .text_color(color),
    )
}
