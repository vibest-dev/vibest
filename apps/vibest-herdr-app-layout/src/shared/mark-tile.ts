import { h_flex } from "gpui-base"
import type { Element } from "gpui-kit"

import type { ProjectMark } from "./project-mark.ts"
import { META } from "./text-size.ts"
import { RADIUS_SMALL } from "./tokens.ts"

export const MARK = 20
const MARK_WIDE = 26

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
