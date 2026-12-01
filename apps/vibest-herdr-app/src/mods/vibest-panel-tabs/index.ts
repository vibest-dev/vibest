import { h_flex } from "gpui-base"
import { type Context, div, type Element, svg, View } from "gpui-kit"
import { openOverlay, run } from "herdr"

import { icon, iconButton } from "../../shared/icon-button.ts"
import { findNode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-metrics.ts"
import { EDGE } from "../../shared/metrics.ts"
import { ALL_TABS, closeTab, moveTab, PANEL_LABELS, type PanelTab } from "../../shared/panel-tab-list.ts"
import {
  askRefresh,
  OPEN_TABS,
  openPanelTabs,
  openTabsRaw,
  type PanelBadges,
  panelBadges,
  setOpenPanelTabs,
  showPanelTab,
  shownPanelTab,
} from "../../shared/panel-tabs.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"

const CLEAR = "#00000000"
const CLOSE = 16
const TAB_HEIGHT = 24
const GAP = 8

const count = (tab: PanelTab, badges: PanelBadges): number => {
  if (tab === "agents") return badges.agents

  if (tab === "tasks") return badges.attention || badges.tasks

  return tab === "notes" ? badges.notes : 0
}

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  hovered: PanelTab | null = null

  init(): void {
    const saved = localStorage.getItem(OPEN_TABS) ?? ""

    if (saved !== "" && openTabsRaw() === "") setOpenPanelTabs(JSON.parse(saved))
  }

  remember(): void {
    const raw = openTabsRaw()

    if (raw !== "" && raw !== localStorage.getItem(OPEN_TABS)) localStorage.setItem(OPEN_TABS, raw)
  }

  dragOver(tab: PanelTab, cx: Context): void {
    if (this.dragged === null) return

    if (tab === this.dragged) {
      this.swapped = null

      return
    }

    if (tab === this.swapped) return

    this.swapped = tab
    setOpenPanelTabs(moveTab(openPanelTabs(), this.dragged, tab))
    cx.notify()
  }

  drop(cx: Context): void {
    if (this.dragged === null) return

    this.dragged = null
    this.swapped = null
    cx.notify()
  }

  closeOpen(tab: PanelTab, shown: PanelTab, cx: Context): void {
    const { open, next } = closeTab(openPanelTabs(), tab)

    setOpenPanelTabs(open)

    if (tab === shown && next !== null) showPanelTab(next)

    cx.notify()
  }

  closeSlot(t: Theme, tab: PanelTab, shown: PanelTab, closable: boolean): Element {
    if (!closable) return div().w(4).flex_none()

    if (this.hovered !== tab || this.dragged !== null) return div().size(CLOSE).flex_none()

    return div()
      .id(`panel-tab-x-${tab}`)
      .size(CLOSE)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.border).text_color(t.foreground))
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation()
        this.closeOpen(tab, shown, cx)
      })
      .child(svg(icon("x")).size(12))
  }

  tab(t: Theme, tab: PanelTab, shown: PanelTab, badges: PanelBadges, closable: boolean): Element {
    const on = tab === shown
    const n = count(tab, badges)
    const urgent = tab === "tasks" && badges.attention > 0

    return h_flex()
      .id(`panel-tab-${tab}`)
      .h(TAB_HEIGHT)
      .flex_none()
      .pl(8)
      .pr(4)
      .gap(4)
      .items_center()
      .rounded(8)
      .border(1)
      .border_color(on ? t.border : CLEAR)
      .text_size(TEXT())
      .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(!on, (el) =>
        el
          .bg(t.hover)
          .text_color(t.muted)
          .hover((s) => s.bg(t.selected).border_color(t.border).text_color(t.foreground)),
      )
      .when(this.dragged === tab, (el) => el.opacity(0.6))
      .cursor_pointer()
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = tab
        else if (this.hovered === tab) this.hovered = null

        cx.notify()
      })
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation()
        this.dragged = tab
        this.swapped = null
      })
      .on_mouse_move((_e, cx) => this.dragOver(tab, cx))
      .on_mouse_up("left", (_e, cx) => this.drop(cx))
      .on_click(() => showPanelTab(tab))
      .child(PANEL_LABELS[tab])
      .when(n > 0, (el) =>
        el.child(
          div()
            .text_size(SMALL())
            .text_color(urgent ? t.blocked : t.dim)
            .child(String(n)),
        ),
      )
      .child(this.closeSlot(t, tab, shown, closable))
  }

  render(): Element {
    const t = themeColors()
    const shown = shownPanelTab(findNode(liveLayout(), RIGHT_STACK)?.active)
    const badges = panelBadges()
    const saved = openPanelTabs()
    const open = saved.includes(shown) ? saved : [...saved, shown]
    const closed = ALL_TABS.filter((tab) => !open.includes(tab))

    this.remember()

    return h_flex()
      .size_full()
      .min_w(0)
      .pr(4)
      .pt(EDGE)
      .items_center()
      .overflow_hidden()
      .bg(t.chrome)
      .id("panel-tabs")
      .on_mouse_up("left", (_e, cx) => this.drop(cx))
      .on_hover((hovered, cx) => {
        if (!hovered) this.drop(cx)
      })
      .child(h_flex().w(GAP).h_full().flex_none().justify_center().items_center().child(div().w(1).h(16).bg(t.border)))
      .child(
        h_flex()
          .flex_initial()
          .min_w(0)
          .gap(4)
          .items_center()
          .overflow_hidden()
          .children(open.map((tab) => this.tab(t, tab, shown, badges, open.length > 1)))
          .when(closed.length > 0, (el) =>
            el.child(
              iconButton(t, "panel-tab-add", "plus", () =>
                openOverlay({
                  mod: "vibest-panel-menu",
                  kind: "popup",
                  width: 160,
                  height: 136,
                  props: { tabs: closed },
                }),
              ),
            ),
          ),
      )
      .child(div().flex_1().min_w(0))
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .when(shown === "agents" || shown === "tasks" || shown === "notes", (el) =>
            el.child(iconButton(t, "panel-refresh", "mods/vibest-agents/refresh-cw.svg", () => askRefresh())),
          )
          .child(
            iconButton(t, "panel-right", "panel-right", () => run("layout.hide", { id: RIGHT_PANEL }), { on: true }),
          ),
      )
  }
}
