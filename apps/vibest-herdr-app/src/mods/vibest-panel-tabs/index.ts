import { h_flex, ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { checking, openOverlay, run } from "herdr"

import { openPanelTabContextMenu } from "../../shared/context-menu.ts"
import { fileBadge } from "../../shared/file-badge.ts"
import {
  fileName,
  OPEN_FILES,
  openFiles,
  openFilesRaw,
  type PanelFile,
  sameFile,
  setOpenFiles,
  shownFile,
} from "../../shared/file-view.ts"
import { icon, iconButton, SMALL_ICON } from "../../shared/icon-button.ts"
import { findNode, RIGHT_PANEL, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-metrics.ts"
import { EDGE } from "../../shared/metrics.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import {
  activePanelTab,
  ALL_TABS,
  closeTab,
  moveTab,
  PANEL_ICONS,
  PANEL_LABELS,
  type PanelTab,
} from "../../shared/panel-tab-list.ts"
import {
  closeActivePanelTab,
  closePanelFile,
  FILE_CHILD,
  OPEN_TABS,
  openPanelTabs,
  openTabsRaw,
  type PanelBadges,
  panelBadges,
  setOpenPanelTabs,
  shownPanelTab,
  showPanelFile,
  showPanelTab,
} from "../../shared/panel-tabs.ts"
import { SMALL, TEXT } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"

const CLEAR = "#00000000"
const CLOSE = 16
const TAB_HEIGHT = 28
const TAB_WIDTH = 112
const GAP = 4

const count = (tab: PanelTab, badges: PanelBadges): number => {
  if (tab === "agents") return badges.agents

  return tab === "issues" ? badges.attention || badges.issues : 0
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

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.handle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
    this.selectedKey = null
    this.selectedIndex = -1

    const saved = localStorage.getItem(OPEN_TABS) ?? ""

    if (saved !== "" && openTabsRaw() === "") setOpenPanelTabs(JSON.parse(saved))

    const files = localStorage.getItem(OPEN_FILES) ?? ""

    if (files !== "" && openFilesRaw() === "") setOpenFiles(JSON.parse(files))
  }

  close(): void {
    setPanelFocus("panel-tabs", false)
    this.handle.release()
  }

  remember(): void {
    const raw = openTabsRaw()

    if (raw !== "" && raw !== localStorage.getItem(OPEN_TABS)) localStorage.setItem(OPEN_TABS, raw)

    const files = openFilesRaw()

    if (files !== "" && files !== localStorage.getItem(OPEN_FILES)) localStorage.setItem(OPEN_FILES, files)
  }

  fileTab(t: Theme, file: PanelFile, on: boolean, index: number): Element {
    const id = `panel-file-${index}`

    return h_flex()
      .id(id)
      .h(TAB_HEIGHT)
      .w(TAB_WIDTH)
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
      .cursor_pointer()
      .tooltip(file.path)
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
      .child(div().flex_1().min_w(0).truncate().child(fileName(file.path)))
      .child(
        on || this.hoveredFile === id
          ? div()
              .id(`${id}-x`)
              .size(CLOSE)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .text_color(t.dim)
              .hover((s) => s.bg(t.border).text_color(t.foreground))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation()
                closePanelFile(file, on)
                cx.notify()
              })
              .child(svg(icon("x")).size(SMALL_ICON))
          : div().size(CLOSE).flex_none(),
      )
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

  closeSlot(t: Theme, tab: PanelTab, shown: PanelTab | null, closable: boolean): Element {
    if (!closable) return div().size(CLOSE).flex_none()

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

  tab(t: Theme, tab: PanelTab, shown: PanelTab | null, badges: PanelBadges, closable: boolean): Element {
    const on = tab === shown
    const n = count(tab, badges)
    const urgent = tab === "issues" && badges.attention > 0

    return h_flex()
      .id(`panel-tab-${tab}`)
      .h(TAB_HEIGHT)
      .w(TAB_WIDTH)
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
      .on_mouse_move((_e, cx) => this.dragOver(tab, cx))
      .on_mouse_up("left", (_e, cx) => this.drop(cx))
      .on_click(() => showPanelTab(tab))
      .child(
        svg(icon(PANEL_ICONS[tab]))
          .size(SMALL_ICON)
          .flex_none()
          .text_color(on ? t.muted : t.dim),
      )
      .child(div().flex_1().min_w(0).truncate().child(PANEL_LABELS[tab]))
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
    const child = findNode(liveLayout(), RIGHT_STACK)?.active
    const file = child === FILE_CHILD ? shownFile() : null
    const files = openFiles()
    const shown = shownPanelTab(child)
    const badges = panelBadges()
    const saved = openPanelTabs()
    const open = saved.includes(shown) || file !== null ? saved : [...saved, shown]
    const closed = ALL_TABS.filter((tab) => !open.includes(tab))
    const active = activePanelTab(open, files, file === null ? shown : null, file)

    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key
      this.selectedIndex = active.index

      if (active.index >= 0) this.scroll.scroll_to_item(active.index)
    }

    this.remember()

    if (!checking()) setPanelFocus("panel-tabs", this.handle.is_focused())

    return h_flex()
      .size_full()
      .min_w(0)
      .pl(GAP)
      .pr(4)
      .pt(EDGE)
      .gap(GAP)
      .items_center()
      .overflow_hidden()
      .bg(t.chrome)
      .id("panel-tabs")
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
          .gap(4)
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
          .children(open.map((tab) => this.tab(t, tab, file === null ? shown : null, badges, open.length > 1)))
          .children(files.map((f, i) => this.fileTab(t, f, sameFile(f, file), i))),
      )
      .when(closed.length > 0, (el) =>
        el.child(
          iconButton(
            t,
            "panel-tab-add",
            "plus",
            () =>
              openOverlay({
                mod: "vibest-panel-menu",
                kind: "popup",
                width: 160,
                height: 136,
                props: { tabs: closed },
              }),
            { size: TAB_HEIGHT },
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
            iconButton(t, "panel-right", "panel-right", () => run("layout.hide", { id: RIGHT_PANEL }), {
              size: TAB_HEIGHT,
              on: true,
            }),
          ),
      )
  }
}
