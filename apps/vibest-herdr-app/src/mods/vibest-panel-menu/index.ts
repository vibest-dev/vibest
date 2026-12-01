import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Element, type FocusHandle, View } from "gpui-kit"
import { closeOverlay, props } from "herdr"

import { PANEL_LABELS, type PanelTab } from "../../shared/panel-tab-list.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { TEXT } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"

interface PanelMenuProps {
  readonly overlay?: string
  readonly tabs?: readonly PanelTab[]
}

export default class PanelMenu extends View {
  handle!: FocusHandle

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.handle = cx.focus_handle()
    this.handle.focus()
  }

  menuProps(): PanelMenuProps {
    const raw: PanelMenuProps | null | undefined = props()

    return raw ?? {}
  }

  close(): void {
    const overlay = this.menuProps().overlay

    if (overlay) closeOverlay(overlay)
  }

  render(): Element {
    const t = themeColors()

    return v_flex()
      .id("vibest-panel-menu")
      .w_full()
      .bg(t.popover)
      .p(4)
      .text_size(TEXT())
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") this.close()
      })
      .children(
        (this.menuProps().tabs ?? []).map((tab) =>
          h_flex()
            .id(`panel-menu-${tab}`)
            .h(32)
            .px(8)
            .rounded(8)
            .items_center()
            .flex_none()
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((s) => s.bg(t.selected))
            .on_click(() => {
              this.close()
              showPanelTab(tab)
            })
            .child(PANEL_LABELS[tab]),
        ),
      )
  }
}
