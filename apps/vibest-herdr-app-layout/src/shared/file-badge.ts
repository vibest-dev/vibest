import { fileVisual } from "@vibest/state/file-meta"
import { h_flex } from "gpui-base"
import { type Element, svg } from "gpui-kit"

import { CHROME_ICON, icon, INLINE_ICON } from "./icon-button.ts"
import { META } from "./text-size.ts"
import { type Theme, tintBg } from "./theme-colors.ts"
import { MENU_ITEM_RADIUS, TAG_HEIGHT, TAG_INSET_X } from "./tokens.ts"

export const fileGlyph = (t: Theme, path: string): Element => {
  const visual = fileVisual(path)

  if (visual.kind === "file")
    return h_flex()
      .w(CHROME_ICON)
      .flex_none()
      .items_center()
      .justify_center()
      .child(svg(icon("file")).size(INLINE_ICON).flex_none().text_color(t.muted))

  const mark = visual.badge === "CFG" ? "≡" : (visual.badge ?? "▧")

  return h_flex()
    .w(CHROME_ICON)
    .flex_none()
    .items_center()
    .justify_center()
    .text_size(META)
    .font_medium()
    .text_color(t[visual.color])
    .child(mark)
}

export const fileBadge = (t: Theme, nameOrPath: string, compact = false): Element => {
  const visual = fileVisual(nameOrPath)
  const color = t[visual.color] ?? t.muted

  if (visual.kind === "badge" && visual.badge !== null) {
    return h_flex()
      .min_w(compact ? 26 : 31)
      .h(compact ? 18 : TAG_HEIGHT)
      .px(compact ? 3 : TAG_INSET_X)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(MENU_ITEM_RADIUS)
      .bg(tintBg(t, color))
      .text_color(color)
      .text_size(META)
      .font_medium()
      .child(visual.badge)
  }

  if (visual.kind === "image") {
    return h_flex()
      .min_w(compact ? 26 : 31)
      .h(compact ? 18 : TAG_HEIGHT)
      .px(compact ? 3 : TAG_INSET_X)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(MENU_ITEM_RADIUS)
      .bg(tintBg(t, color))
      .text_color(color)
      .text_size(META)
      .font_medium()
      .child("IMG")
  }

  return h_flex()
    .w(compact ? 26 : 31)
    .h(compact ? 18 : TAG_HEIGHT)
    .flex_none()
    .items_center()
    .justify_center()
    .child(svg(icon("file")).size(INLINE_ICON).flex_none().text_color(color))
}
