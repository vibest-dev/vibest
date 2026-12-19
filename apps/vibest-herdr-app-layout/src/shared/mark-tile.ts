import type { ProjectMark } from "@vibest/state/project-mark"
import { h_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"

import { INLINE_ICON } from "./icon-button.ts"
import { META } from "./text-size.ts"
import { RADIUS_SMALL } from "./tokens.ts"

export const MARK = 20
const MARK_WIDE = 26
const DOT = 9

export const markTile = (mark: ProjectMark): Element =>
  h_flex()
    .h(MARK)
    .w(MARK_WIDE)
    .flex_none()
    .rounded(RADIUS_SMALL)
    .bg(mark.fill)
    .items_center()
    .justify_center()
    .text_size(META)
    .font_bold()
    .text_color(mark.color)
    .child(mark.text)

export const markDot = (mark: ProjectMark): Element =>
  h_flex().w(INLINE_ICON).flex_none().justify_center().child(div().size(DOT).rounded(3).bg(mark.color))
