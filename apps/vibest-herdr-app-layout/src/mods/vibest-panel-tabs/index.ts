import { h_flex, ScrollHandle, Tabs } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { checking, run } from "herdr"

import { openPanelTabContextMenu } from "../../shared/context-menu.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable, tabItem } from "../../shared/controls.ts"
import { fileBadge } from "../../shared/file-badge.ts"
import { fileName, openFiles, type PanelFile, sameFile, shownFile } from "../../shared/file-view.ts"
import { CHROME_ICON, HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { findNode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { openMenu } from "../../shared/menu-overlay.ts"
import { BAR_TOP, CARD_BORDER, EDGE } from "../../shared/metrics.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  activePanelTab,
  ALL_TABS,
  closeTab,
  FILE_TAB_MAX,
  labelsFit,
  tabClosable,
  tabWidth,
  moveTab,
  PANEL_ICONS,
  PANEL_LABELS,
  type PanelTab,
} from "../../shared/panel-tab-list.ts"
import {
  closeActivePanelTab,
  closePanelFile,
  FILE_CHILD,
  openPanelTabs,
  type PanelBadges,
  panelBadges,
  setOpenPanelTabs,
  shownPanelTab,
  showPanelFile,
  showPanelTab,
} from "../../shared/panel-tabs.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { cardTab, RADIUS_SMALL } from "../../shared/tokens.ts"

const TAB_HEIGHT = 28
const TAB_GAP = 8
const GAP = 4

const count = (tab: PanelTab, badges: PanelBadges): number => {
  if (tab === "agents") return badges.agents

  return tab === "issues" ? badges.issues : 0
}

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  hovered: PanelTab | null = null
  hoveredFile: string | null = null
  handle: FocusHandle
  scroll: ScrollHandle
  selectedKey: string | null = null
  selectedIndex = -1
  barWidth = Number.POSITIVE_INFINITY

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.handle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
    this.selectedKey = null
    this.selectedIndex = -1
  }

  close(): void {
    setPanelFocus("panel-tabs", false)
    this.handle.release()
  }

  fileTab(t: Theme, file: PanelFile, on: boolean, compact: boolean): Element {
    const id = `panel-file-${file.on ?? ""}:${file.path}`
    const name = controlName(file.path, undefined, file.on)
    const labelled = on || !compact

    return tabItem(id, name, on)
      .h(TAB_HEIGHT)
      .flex_none()
      .max_w(FILE_TAB_MAX)
      .pl(8)
      .pr(labelled ? 4 : 8)
      .gap(4)
      .items_center()
      .text_size(BODY)
      .map((el) => cardTab(t, el, on))
      .cursor_pointer()
      .on_hover((hovered, cx) => {
        this.hoveredFile = hovered ? id : this.hoveredFile === id ? null : this.hoveredFile
        cx.notify()
      })
      .on_mouse_down("left", (_e, cx) => {
        this.handle.focus()
        setPanelFocus("panel-tabs", true)
        cx.stop_propagation()
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openPanelTabContextMenu({ kind: "file", file })
      })
      .on_click(() => showPanelFile(file))
      .child(fileBadge(t, file.path, true))
      .when(labelled, (el) => el.child(div().flex_initial().min_w(0).truncate().child(fileName(file.path))))
      .when(labelled, (el) =>
        el.child(
          on || this.hoveredFile === id
            ? button(`${id}-x`, "Close file", name)
                .size(HIT_BOX)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(RADIUS_SMALL)
                .text_color(t.dim)
                .hover((s) => s.bg(t.border).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .cursor_pointer()
                .on_click((_e, cx) => {
                  cx.stop_propagation()
                  closePanelFile(file, on)
                  cx.notify()
                })
                .child(svg(icon("x")).size(CHROME_ICON))
            : div().size(HIT_BOX).flex_none(),
        ),
      )
      .map((el) => h_flex().id(`${id}-wrap`).flex_none().tooltip(file.path).child(el))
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

  closeOpen(tab: PanelTab, shown: PanelTab | null, cx: Context): void {
    const { open, next } = closeTab(openPanelTabs(), tab)

    setOpenPanelTabs(open)

    if (tab === shown && next !== null) showPanelTab(next)

    cx.notify()
  }

  closeButton(t: Theme, tab: PanelTab, shown: PanelTab | null): Element {
    return button(`panel-tab-x-${tab}`, "Close tab", PANEL_LABELS[tab])
      .flex_none()
      .size(HIT_BOX)
      .flex()
      .items_center()
      .justify_center()
      .rounded(RADIUS_SMALL)
      .bg(tab === shown ? t.border : t.hover)
      .text_color(t.dim)
      .hover((s) => s.text_color(t.foreground))
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation()
        this.closeOpen(tab, shown, cx)
      })
      .child(svg(icon("x")).size(CHROME_ICON))
  }

  tab(
    t: Theme,
    tab: PanelTab,
    shown: PanelTab | null,
    badges: PanelBadges,
    closable: boolean,
    compact: boolean,
  ): Element {
    const on = tab === shown
    const labelled = on || !compact
    const n = count(tab, badges)

    return tabItem(`panel-tab-${tab}`, PANEL_LABELS[tab], on)
      .h(TAB_HEIGHT)
      .flex_none()
      .px(8)
      .gap(4)
      .items_center()
      .text_size(BODY)
      .map((el) => cardTab(t, el, on))
      .when(this.dragged === tab, (el) => el.opacity(0.6))
      .cursor_pointer()
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = tab
        else if (this.hovered === tab) this.hovered = null

        cx.notify()
      })
      .on_mouse_down("left", (_e, cx) => {
        this.handle.focus()
        setPanelFocus("panel-tabs", true)
        cx.stop_propagation()
        this.dragged = tab
        this.swapped = null
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openPanelTabContextMenu({ kind: "tab", tab })
      })
      .on_mouse_up("left", (_e, cx) => this.drop(cx))
      .on_click(() => showPanelTab(tab))
      .child(svg(icon(PANEL_ICONS[tab])).size(INLINE_ICON).flex_none())
      .when(labelled, (el) => el.child(div().child(PANEL_LABELS[tab])))
      .when(n > 0, (el) => el.child(readable("badge", String(n)).flex_none().text_size(META).text_color(t.dim)))
      .when(closable && labelled, (el) =>
        el.child(
          on || (this.hovered === tab && this.dragged === null)
            ? this.closeButton(t, tab, shown)
            : div().size(HIT_BOX).flex_none(),
        ),
      )
      .map((el) =>
        h_flex()
          .id(`panel-tab-wrap-${tab}`)
          .flex_none()
          .on_mouse_move((_e, cx) => this.dragOver(tab, cx))
          .when(!labelled, (wrap) => wrap.tooltip(PANEL_LABELS[tab]))
          .child(el),
      )
  }

  render(): Element {
    const t = themeColors()
    const child = findNode(liveLayout(), RIGHT_STACK)?.active
    const file = child === FILE_CHILD ? shownFile() : null
    const files = openFiles()
    const shown = shownPanelTab(child)
    const badges = panelBadges()
    const saved = openPanelTabs()
    const open = saved.includes(shown) || file !== null ? saved : [...saved, shown]
    const closed = ALL_TABS.filter((tab) => !open.includes(tab))
    const active = activePanelTab(open, files, file === null ? shown : null, file)

    const widths = [
      ...open.map((tab) => {
        const n = count(tab, badges)

        return tabWidth(
          n > 0 ? `${PANEL_LABELS[tab]} ${n}` : PANEL_LABELS[tab],
          tabClosable(tab, open) ? HIT_BOX + GAP : 0,
        )
      }),
      ...files.map((f) => tabWidth(fileName(f.path), HIT_BOX + GAP, FILE_TAB_MAX)),
    ]

    const room = this.barWidth - 2 * EDGE - HIT_BOX - (closed.length > 0 ? HIT_BOX + GAP : 0) - 2 * GAP
    const compact = !labelsFit(widths, room, TAB_GAP)

    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key
      this.selectedIndex = active.index

      if (active.index >= 0) this.scroll.scroll_to_item(active.index)
    }

    if (!checking()) setPanelFocus("panel-tabs", this.handle.is_focused())

    return h_flex()
      .size_full()
      .min_w(0)
      .pl(EDGE)
      .pr(EDGE)
      .pt(BAR_TOP - EDGE - CARD_BORDER)
      .gap(GAP)
      .items_center()
      .overflow_hidden()
      .bg(t.background)
      .id("panel-tabs")
      .on_size_change((size, cx) => {
        if (size.width === this.barWidth) return

        this.barWidth = size.width
        cx.notify()
      })
      .track_focus(this.handle)
      .on_mouse_down("left", (_e, cx) => {
        this.handle.focus()
        setPanelFocus("panel-tabs", true)
        cx.notify()
      })
      .on_key_down((e, cx) => {
        if (e.keystroke !== "cmd-w") return

        cx.stop_propagation()

        if (closeActivePanelTab()) {
          markPanelClosedNow()
          this.handle.focus()
          cx.notify()
        }
      })
      .on_mouse_up("left", (_e, cx) => this.drop(cx))
      .on_hover((hovered, cx) => {
        if (!hovered) this.drop(cx)
      })
      .child(
        h_flex()
          .flex_initial()
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(TAB_GAP)
          .items_center()
          .id("panel-tab-strip")
          .overflow_x_scroll()
          .track_scroll(this.scroll)
          .on_size_change((_size, cx) => {
            if (this.selectedIndex >= 0) {
              this.scroll.scroll_to_item(this.selectedIndex)
              cx.notify()
            }
          })
          .children(
            open.map((tab) => this.tab(t, tab, file === null ? shown : null, badges, tabClosable(tab, open), compact)),
          )
          .children(files.map((f) => this.fileTab(t, f, sameFile(f, file), compact)))
          .map((el) => Tabs.new("panel-tab-list").h_flex().flex_initial().min_w(0).child(el)),
      )
      .when(closed.length > 0, (el) =>
        el.child(
          iconButton(t, "panel-tab-add", "plus", "Add panel tab", () =>
            openMenu({
              mod: "vibest-panel-menu",
              kind: "popup",
              width: 160,
              height: 136,
              props: { tabs: closed },
            }),
          ),
        ),
      )
      .child(div().flex_1().min_w(0))
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .child(
            iconButton(t, "panel-right", "panel-right", "Hide panel", () => run("layout.hide", { id: RIGHT_PANEL })),
          ),
      )
  }
}
