import type { PullState } from "@vibest/state/github-pull"
import { h_flex } from "gpui-base"
import { div, type Element, svg } from "gpui-kit"

import { icon, INLINE_ICON } from "./icon-button.ts"
import { PULL_ICONS } from "./panel-icons.ts"
import { META } from "./text-size.ts"
import { destructiveColor, pullToneColor, type Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"

export const pullIcon = (t: Theme, state: PullState, size = INLINE_ICON) =>
  svg(icon(PULL_ICONS[state])).size(size).flex_none().text_color(pullToneColor(t, state))

export const lineCounts = (t: Theme, additions: number, deletions: number): Element =>
  h_flex()
    .flex_none()
    .gap(INLINE_GAP)
    .text_size(META)
    .child(div().text_color(t.done).child(`+${additions}`))
    .child(div().text_color(destructiveColor(t)).child(`−${deletions}`))
