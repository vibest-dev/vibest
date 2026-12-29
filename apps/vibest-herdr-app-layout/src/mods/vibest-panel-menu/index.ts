import { PANEL_LABELS, type PanelTab } from "@vibest/state/panel-tabs"
import { v_flex } from "gpui-base"
import { type AsyncContext, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { closeOverlay, props } from "herdr"

import { icon, CHROME_ICON } from "../../shared/icon-button.ts"
import { replacedMenu } from "../../shared/menu-overlay.ts"
import { menuLabel, menuRow, menuSurface } from "../../shared/menu.ts"
import { PANEL_ICONS } from "../../shared/panel-icons.ts"
import { showPanelChanges, showPanelTab } from "../../shared/panel-tabs.ts"
import { themeColors } from "../../shared/theme-colors.ts"

interface PanelMenuProps {
  readonly overlay?: string
  readonly menu?: string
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

    if (tab === "changes") showPanelChanges()
    else showPanelTab(tab)
  }

  render(): Element {
    const t = themeColors()
    const tabs = this.menuProps().tabs ?? []

    if (replacedMenu(this.menuProps().menu)) this.close()

    return menuSurface(t, v_flex().id("vibest-panel-menu").w_full())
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
          menuRow(t, `panel-menu-${tab}`, PANEL_LABELS[tab], i === this.at, true)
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
            .child(svg(icon(PANEL_ICONS[tab])).size(CHROME_ICON).flex_none().text_color(t.muted))
            .child(menuLabel(PANEL_LABELS[tab])),
        ),
      )
  }
}
