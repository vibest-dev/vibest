import { h_flex } from "gpui-base"
import { div, type Element, View } from "gpui-kit"

import { iconButton } from "../../shared/icon-button.ts"
import { findNode, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-metrics.ts"
import {
  askRefresh,
  type PanelBadges,
  panelBadges,
  type PanelTab,
  showPanelTab,
  shownPanelTab,
} from "../../shared/panel-tabs.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"

const CLEAR = "#00000000"

const TABS: readonly (readonly [PanelTab, string])[] = [
  ["agents", "Agents"],
  ["tasks", "Tasks"],
  ["notes", "Notes"],
  ["files", "Files"],
  ["changes", "Changes"],
]

const count = (tab: PanelTab, badges: PanelBadges): number => {
  if (tab === "agents") return badges.agents

  if (tab === "tasks") return badges.attention || badges.tasks

  return tab === "notes" ? badges.notes : 0
}

const tabView = (t: Theme, tab: PanelTab, label: string, shown: PanelTab, badges: PanelBadges): Element => {
  const on = tab === shown
  const n = count(tab, badges)
  const urgent = tab === "tasks" && badges.attention > 0

  return h_flex()
    .id(`panel-tab-${tab}`)
    .h_full()
    .flex_none()
    .gap(4)
    .items_center()
    .border_b(2)
    .border_color(on ? t.foreground : CLEAR)
    .text_size(TEXT())
    .text_color(on ? t.foreground : t.muted)
    .when(on, (el) => el.font_medium())
    .when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
    .cursor_pointer()
    .on_click(() => showPanelTab(tab))
    .child(label)
    .when(n > 0, (el) =>
      el.child(
        div()
          .text_size(SMALL())
          .text_color(urgent ? t.blocked : t.dim)
          .child(String(n)),
      ),
    )
}

export default class PanelTabs extends View {
  render(): Element {
    const t = themeColors()
    const shown = shownPanelTab(findNode(liveLayout(), RIGHT_STACK)?.active)
    const badges = panelBadges()

    return h_flex()
      .size_full()
      .min_w(0)
      .px(8)
      .gap(16)
      .items_center()
      .bg(t.chrome)
      .children(TABS.map(([tab, label]) => tabView(t, tab, label, shown, badges)))
      .child(div().flex_1().min_w(0))
      .when(shown === "agents" || shown === "tasks" || shown === "notes", (el) =>
        el.child(iconButton(t, "panel-refresh", "mods/vibest-agents/refresh-cw.svg", () => askRefresh())),
      )
  }
}
