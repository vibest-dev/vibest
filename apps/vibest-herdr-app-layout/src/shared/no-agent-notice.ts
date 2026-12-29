import { TextView, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"
import { window } from "herdr"

import { NO_AGENT_INSTALL_LINKS, noAgentTitleFor } from "./no-agent.ts"
import { BODY, META } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP_TIGHT } from "./tokens.ts"

export const noAgentTitle = (): string => noAgentTitleFor(window()?.platform === "macos")

export const noAgentLinks = (t: Theme, id: string, size = META): Element =>
  div()
    .w_full()
    .text_size(size)
    .text_color(t.muted)
    .child(
      TextView.markdown(id, NO_AGENT_INSTALL_LINKS)
        .raw_html(false)
        .selectable(true)
        .on_link_click((url, cx) => cx.open_url(url)),
    )

export const noAgentNotice = (t: Theme, id: string, size = META, titleSize = size): Element =>
  v_flex()
    .id(id)
    .w_full()
    .gap(INLINE_GAP_TIGHT)
    .child(div().w_full().text_size(titleSize).font_medium().text_color(t.foreground).child(noAgentTitle()))
    .child(noAgentLinks(t, `${id}-links`, size))

export const noAgentCenterNotice = (t: Theme, id: string): Element =>
  v_flex()
    .id(id)
    .max_w(420)
    .mt(8)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .child(div().text_size(BODY).font_medium().text_color(t.foreground).child(noAgentTitle()))
    .child(noAgentLinks(t, `${id}-links`, META))
