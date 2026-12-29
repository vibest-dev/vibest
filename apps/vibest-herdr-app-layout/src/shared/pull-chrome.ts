import { pullColor, type PullState } from "@vibest/state/github-pull"
import { h_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { icon, INLINE_ICON } from "./icon-button.ts"
import { PULL_ICONS } from "./panel-icons.ts"
import { META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"

export const pullIcon = (t: Theme, state: PullState) =>
  svg(icon(PULL_ICONS[state])).size(INLINE_ICON).flex_none().text_color(pullColor(t, state))

export const lineCounts = (t: Theme, additions: number, deletions: number): Element =>
  h_flex()
    .flex_none()
    .gap(INLINE_GAP)
    .text_size(META)
    .child(div().text_color(t.done).child(`+${additions}`))
    .child(div().text_color(t.ansi1).child(`−${deletions}`))
