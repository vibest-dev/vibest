import { h_flex, v_flex } from "gpui-base"
import { type AsyncContext, type Element, type FocusHandle, div, svg, View } from "gpui-kit"
import { closeOverlay, props } from "herdr"

import { icon, ICON } from "../../shared/icon-button.ts"
import { PANEL_LABELS, type PanelTab } from "../../shared/panel-tab-list.ts"
import { showPanelTab } from "../../shared/panel-tabs.ts"
import { TEXT } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"

const ICONS = {
  agents: "layers",
  tasks: "circle-check",
  notes: "file-text",
  files: "folder",
  changes: "git-compare",
} as const satisfies Record<PanelTab, string>

interface PanelMenuProps {
  readonly overlay?: string
  readonly tabs?: readonly PanelTab[]
}

export default class PanelMenu extends View {
  handle!: FocusHandle
  at: number | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.at = null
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

  choose(tab: PanelTab | undefined): void {
    if (tab === undefined) return

    this.close()
    showPanelTab(tab)
  }

  render(): Element {
    const t = themeColors()
    const hoverBg = t.border
    const tabs = this.menuProps().tabs ?? []

    return v_flex()
      .id("vibest-panel-menu")
      .w_full()
      .bg(t.popover)
      .p(4)
      .text_size(TEXT())
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return this.close()

        if (e.key === "enter") return this.choose(tabs[this.at ?? 0])

        if (e.key !== "down" && e.key !== "up") return

        if (tabs.length === 0) return

        if (this.at === null) {
          this.at = e.key === "down" ? 0 : tabs.length - 1
        } else {
          this.at = (this.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length
        }

        cx.notify()
      })
      .children(
        tabs.map((tab, i) =>
          h_flex()
            .id(`panel-menu-${tab}`)
            .h(32)
            .px(8)
            .gap(8)
            .rounded(8)
            .items_center()
            .flex_none()
            .text_color(t.foreground)
            .cursor_pointer()
            .when(i === this.at, (el) => el.bg(hoverBg))
            .hover((s) => s.bg(hoverBg))
            .on_hover((on, cx) => {
              if (on) {
                if (this.at === i) return

                this.at = i
                cx.notify()

                return
              }

              if (this.at !== i) return

              this.at = null
              cx.notify()
            })
            .on_click(() => this.choose(tab))
            .child(svg(icon(ICONS[tab])).size(ICON).flex_none().text_color(t.muted))
            .child(div().flex_1().min_w(0).truncate().child(PANEL_LABELS[tab])),
        ),
      )
  }
}
