import { TextView, v_flex } from "gpui-base"
import { div, type Element } from "gpui-kit"
import { window } from "herdr"

import { alertSurface } from "./card.ts"
import { NO_AGENT_INSTALL_LINKS, noAgentTitleFor } from "./no-agent.ts"
import { BODY } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP_TIGHT } from "./tokens.ts"

export const noAgentTitle = (): string => noAgentTitleFor(window()?.platform === "macos")

export const noAgentLinks = (t: Theme, id: string): Element =>
  div()
    .w_full()
    .text_size(BODY)
    .text_color(t.muted)
    .child(
      TextView.markdown(id, NO_AGENT_INSTALL_LINKS)
        .raw_html(false)
        .selectable(true)
        .on_link_click((url, cx) => cx.open_url(url)),
    )

export const noAgentNotice = (t: Theme, id: string): Element =>
  alertSurface(t, v_flex().id(id).w_full().gap(INLINE_GAP_TIGHT), "default")
    .child(div().w_full().text_size(BODY).font_medium().text_color(t.foreground).child(noAgentTitle()))
    .child(noAgentLinks(t, `${id}-links`))

export const noAgentCenterNotice = (t: Theme, id: string): Element =>
  alertSurface(t, v_flex().id(id).w_full().max_w(420).mt(8).gap(INLINE_GAP_TIGHT), "default")
    .child(div().w_full().text_size(BODY).font_medium().text_color(t.foreground).child(noAgentTitle()))
    .child(noAgentLinks(t, `${id}-links`))
