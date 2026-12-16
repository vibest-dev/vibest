import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, panes, run, spaces, window } from "herdr"

import { openTopbarTabContextMenu } from "../../shared/context-menu.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { lightsShown, liveLayout } from "../../shared/live-layout.ts"
import { BAR_TOP, CARD_BORDER, EDGE, LIGHTS_INSET } from "../../shared/metrics.ts"
import { followView, openSpaceNewMenu, showTabs } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { WatchOwner } from "../../shared/vibest-source.ts"
import { spaceTabsState } from "./space-tabs-state.ts"
import { type SpaceTabsUi, spaceTabsView } from "./view.ts"

export default class SpaceTabs extends View {
  hovered: string | null = null
  scroll: ScrollHandle
  selectedIndex = -1
  watch: WatchOwner

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.scroll = ScrollHandle.new()
    this.selectedIndex = -1
    this.watch = new WatchOwner()

    if (!checking()) this.watch.start(cx)
  }

  close(): void {
    this.watch.release()
  }

  render(): Element {
    if (!checking()) {
      followView()
    }

    const tree = liveLayout()
    const state = spaceTabsState(spaces(), panes())
    const active = state.tabs.findIndex((tab) => tab.active)

    if (active !== this.selectedIndex) {
      this.selectedIndex = active

      if (active >= 0) this.scroll.scroll_to_item(active)
    }

    const sidebarHidden = Boolean(findNode(tree, "sidebar")?.hidden)

    const ui: SpaceTabsUi = {
      hovered: this.hovered,
      scroll: this.scroll,
      reveal: (cx: Context) => {
        if (this.selectedIndex >= 0) {
          this.scroll.scroll_to_item(this.selectedIndex)
          cx.notify()
        }
      },
      hover: (key) => (on: boolean, cx: Context) => {
        if (on) this.hovered = key
        else if (this.hovered === key) this.hovered = null

        cx.notify()
      },
      select: (tab) => {
        showTabs()
        run("tab.select", { id: tab.tabId })
      },
      close: (tab) => run("tab.close", { id: tab.tabId }),
      menu: (tab) =>
        openTopbarTabContextMenu(
          { kind: "space-tab", tabId: tab.tabId, spaceId: state.spaceId ?? "" },
          tab.controlName,
          state.tabs.length,
        ),
      add: () => openSpaceNewMenu("pointer"),
    }

    return spaceTabsView(
      themeColors(),
      state,
      {
        inset: lightsShown() && sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0,
        buttons: Boolean(window()?.buttons),
        pad: BAR_TOP - EDGE - CARD_BORDER,
        sidebarHidden,
      },
      ui,
    )
  }
}
