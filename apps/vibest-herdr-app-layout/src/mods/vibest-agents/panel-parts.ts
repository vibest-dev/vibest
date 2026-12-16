import { h_flex } from "gpui-base"
import { type Context, div, type Element, svg } from "gpui-kit"

import { icon, CHROME_ICON, INLINE_ICON } from "../../shared/icon-button.ts"
import { BODY, META } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP_TIGHT, PANEL_INSET, RADIUS, TAG_HEIGHT, TAG_INSET_X } from "../../shared/tokens.ts"
import type { VibestIssueStatus } from "../../shared/vibest-source.ts"
import { issueTone, NO_PROJECT } from "./panel-data.ts"

const CHIP_LABEL_WIDTH = 220

export const statusIcon = (t: Theme, status: VibestIssueStatus): Element =>
  svg(`mods/vibest-agents/status-${status}.svg`)
    .size(CHROME_ICON)
    .flex_none()
    .text_color(t[issueTone(status)] ?? t.muted)

export const chipButton = (
  t: Theme,
  id: string,
  label: string,
  leadIcon: string | null,
  onClick: ((cx: Context) => void) | null,
): Element =>
  h_flex()
    .id(id)
    .h(TAG_HEIGHT)
    .px(TAG_INSET_X)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .rounded(RADIUS)
    .flex_none()
    .border(1)
    .border_color(t.border)
    .bg(t.hover)
    .text_size(META)
    .text_color(onClick === null ? t.dim : t.muted)
    .when(onClick !== null, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(t.selected).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          onClick!(cx)
        }),
    )
    .when(leadIcon !== null, (el) => el.child(svg(icon(leadIcon!)).size(INLINE_ICON).flex_none().text_color(t.dim)))
    .child(div().max_w(CHIP_LABEL_WIDTH).truncate().child(label))

export const paneText = (t: Theme, text: string): Element =>
  div().p(PANEL_INSET).text_size(BODY).text_color(t.muted).child(text)

export const noProject = (t: Theme): Element => paneText(t, NO_PROJECT)
