import { h_flex, ScrollHandle, Tabs } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, View } from "gpui-kit"
import { checking, run, settings, spaces } from "herdr"

import { openPanelTabContextMenu, processContextAction } from "../../shared/context-menu.ts"
import { controlName } from "../../shared/control-name.ts"
import { readable, tabItem } from "../../shared/controls.ts"
import { fileBadge } from "../../shared/file-badge.ts"
import { relativeFilePath } from "../../shared/file-meta.ts"
import { fileName, sameFile } from "../../shared/file-view.ts"
import { icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { findNode, panelMode, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { lightsShown, liveLayout } from "../../shared/live-layout.ts"
import { openMenu } from "../../shared/menu-overlay.ts"
import { EDGE, LIGHTS_INSET } from "../../shared/metrics.ts"
import { markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { isPanelTab, panelChild, type PanelItem, type PanelState, visibleFile } from "../../shared/panel-state.ts"
import {
  activePanelTab,
  ALL_TABS,
  panelTabControls,
  panelTabWindow,
  tabClosable,
  moveTab,
  PANEL_ICONS,
  PANEL_LABELS,
  type PanelTab,
} from "../../shared/panel-tab-list.ts"
import {
  closeActivePanelTab,
  closePanelItem,
  readPanel,
  setPanelMode,
  showPanelFile,
  showPanelTab,
  updatePanel,
} from "../../shared/panel-tabs.ts"
import { ProjectPage } from "../../shared/project-page.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { followMain, followView, syncProjectPage } from "../../shared/session-ui.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { cardTab } from "../../shared/tokens.ts"
import { WatchOwner } from "../../shared/vibest-source.ts"

const TAB_HEIGHT = 32
const GAP = 4

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  hovered: string | null = null
  handle: FocusHandle
  scroll: ScrollHandle
  selection = ""
  stripWidth = Number.POSITIVE_INFINITY
  width: number
  fileWidth: number
  watch?: WatchOwner
  page = new ProjectPage()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.handle = cx.focus_handle()
    this.scroll = ScrollHandle.new()

    if (!checking() && panelMode(liveLayout()) === "panel") {
      this.watch = new WatchOwner()
      this.watch.start(cx)
    }
  }

  close(): void {
    this.watch?.release()
    this.scroll.release()
    setPanelFocus("panel-tabs", false)
    this.handle.release()
  }

  focusPanel(): void {
    this.handle.focus()
    setPanelFocus("panel-tabs", true)
  }

  dragOver(tab: PanelTab, cx: Context): void {
    if (this.dragged === null) return

    if (tab === this.dragged) {
      this.swapped = null

      return
    }

    if (tab === this.swapped) return
    this.swapped = tab
    updatePanel({ open: moveTab(readPanel().open, this.dragged, tab) })
    cx.notify()
  }

  drop(cx: Context): void {
    if (this.dragged === null) return
    this.dragged = null
    this.swapped = null
    cx.notify()
  }

  tab(t: Theme, state: PanelState, item: PanelItem, on: boolean, badge: number, relativePath?: string | null): Element {
    const builtIn = isPanelTab(item)
    const title = builtIn ? PANEL_LABELS[item] : fileName(item.path)
    const label = badge > 0 ? title + " " + badge : title
    const id = builtIn ? `panel-tab-${item}` : `panel-file-${item.on ?? ""}:${item.path}`
    const name = builtIn ? title : controlName(relativePath ?? title, undefined, item.on)
    const closable = !builtIn || tabClosable(item, state.open)
    const preview = !builtIn && sameFile(item, state.preview)
    const width = builtIn ? this.width : this.fileWidth
    const hovered = this.hovered === id && this.dragged === null
    const controls = panelTabControls(width, badge, closable && on, closable && hovered)

    return h_flex()
      .id(`${id}-body`)
      .h(TAB_HEIGHT)
      .w(width)
      .flex_none()
      .pl(controls.left)
      .pr(controls.right)
      .gap(controls.gap)
      .items_center()
      .text_size(BODY)
      .map((el) => cardTab(t, el, on))
      .when(this.dragged === item, (el) => el.opacity(0.6))
      .cursor_pointer()
      .tooltip(builtIn ? label : item.path + (preview ? " · Double-click to keep" : ""))
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = id
        else if (this.hovered === id) this.hovered = null
        cx.notify()
      })
      .on_mouse_down("left", () => {
        this.focusPanel()

        if (builtIn) this.dragged = item
        this.swapped = null
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openPanelTabContextMenu(builtIn ? { kind: "tab", tab: item } : { kind: "file", file: item })
      })
      .when(builtIn, (el) =>
        el
          .on_mouse_move((_e, cx) => {
            if (builtIn) this.dragOver(item, cx)
          })
          .on_mouse_up("left", (_e, cx) => this.drop(cx)),
      )
      .child(builtIn ? svg(icon(PANEL_ICONS[item])).size(INLINE_ICON).flex_none() : fileBadge(t, item.path, true))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .items_center()
          .gap(controls.gap)
          .child(
            div()
              .min_w(0)
              .truncate()
              .when(preview, (el) => el.italic())
              .child(title),
          )
          .when(controls.badge > 0, (el) =>
            el.child(readable("badge", String(controls.badge)).flex_none().text_size(META).text_color(t.dim)),
          )
          .when(preview, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child("Preview"))),
      )
      .when(controls.close, (el) =>
        el.child(
          iconButton(t, `${id}-x`, "x", controlName(builtIn ? "Close tab" : "Close file", name), () =>
            closePanelItem(item),
          ),
        ),
      )
      .map((body) =>
        tabItem(id, preview ? name + ", preview" : name, on)
          .flex_none()
          .on_click((event) => (builtIn ? showPanelTab(item) : showPanelFile(item, event.click_count === 2)))
          .child(body),
      )
  }

  render(cx: Context): Element {
    const t = themeColors()
    const layout = liveLayout()
    const mode = panelMode(layout)
    const chat = mode === "chat"
    const full = chat || mode === "panel"

    if (!checking() && mode === "panel") {
      const page = syncProjectPage(this.page, spaces())

      if (!followView()) followMain(page?.child ?? "terminals")
    }

    const { chosen, member, key, groups, sessions } = panelProject()

    if (!checking() && mode === "panel") processContextAction(groups, sessions, cx)

    const state = readPanel(key)
    const { open, files, badges } = state
    const child = panelChild(state.active)
    const closed = ALL_TABS.filter((tab) => !open.includes(tab))
    const active = activePanelTab(open, files, isPanelTab(state.active) ? state.active : null, visibleFile(state))
    const selectedIndex = chat ? 0 : active.index + Number(full)
    const selectedKey = chat ? "chat" : active.key

    const count = open.length + Number(full)
    const strip = panelTabWindow(this.stripWidth, count, files.length, selectedIndex, GAP)
    this.width = strip.tabWidth
    this.fileWidth = strip.fileWidth
    const selection = [key, selectedKey, selectedIndex, count, files.length, this.stripWidth].join(":")

    if (selection !== this.selection) {
      this.selection = selection
      this.scroll.scroll_to_item(this.scroll.offset().x > strip.left ? strip.first : strip.last)
    }

    if (!checking()) {
      setPanelFocus("panel-tabs", this.handle.is_focused())

      if (!chat && findNode(layout, RIGHT_STACK)?.active !== child) run("layout.select", { stack: RIGHT_STACK, child })
    }

    const noSidebar = full && Boolean(findNode(layout, "sidebar")?.hidden)
    const project = chosen?.group.label ?? "Chat"
    const fullLabel = full ? "Exit full screen" : "Enter full screen"

    return h_flex()
      .size_full()
      .min_w(0)
      .pl(noSidebar && lightsShown() ? LIGHTS_INSET : EDGE)
      .pr(EDGE)
      .gap(GAP)
      .items_center()
      .overflow_hidden()
      .bg(t.background)
      .id("panel-tabs")
      .track_focus(this.handle)
      .on_mouse_down("left", (_e, cx) => {
        this.focusPanel()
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
      .when(noSidebar, (el) =>
        el.child(
          iconButton(t, "panel-sidebar", "panel-left", "Show sidebar", () => run("layout.show", { id: "sidebar" })),
        ),
      )
      .child(
        h_flex()
          .id("panel-tab-space")
          .flex_1()
          .min_w(0)
          .on_size_change((size, cx) => {
            const width = size.width / Number(settings().zoom ?? 1)

            if (width === this.stripWidth) return
            this.stripWidth = width
            cx.notify()
          })
          .child(
            h_flex()
              .w(strip.width)
              .min_w(0)
              .h(TAB_HEIGHT)
              .gap(GAP)
              .items_center()
              .id("panel-tab-strip")
              .overflow_x_scroll()
              .track_scroll(this.scroll)
              .when(full, (el) =>
                el.child(
                  tabItem("panel-chat", controlName("Chat:", project), chat)
                    .w(this.width)
                    .flex_none()
                    .h(TAB_HEIGHT)
                    .items_center()
                    .px(8)
                    .gap(GAP)
                    .map((row) => cardTab(t, row, chat))
                    .text_size(BODY)
                    .cursor_pointer()
                    .on_click(() => setPanelMode("chat"))
                    .child(svg(icon("terminal")).size(INLINE_ICON).flex_none())
                    .child(div().flex_1().min_w(0).truncate().child(project)),
                ),
              )
              .children(
                open.map((tab) =>
                  this.tab(
                    t,
                    state,
                    tab,
                    !chat && state.active === tab,
                    tab === "issues" || tab === "agents" ? badges[tab] : 0,
                  ),
                ),
              )
              .children(
                files.map((file) => {
                  const path =
                    relativeFilePath(file, member?.project.project.directory) ??
                    relativeFilePath(file, chosen?.top?.session.directory)

                  return this.tab(t, state, file, !chat && sameFile(file, visibleFile(state)), 0, path)
                }),
              )
              .map((el) => Tabs.new("panel-tab-list").h_flex().flex_initial().min_w(0).child(el)),
          ),
      )
      .when(closed.length > 0, (el) =>
        el.child(
          iconButton(t, "panel-tab-add", "plus", "Add panel tab", () =>
            openMenu({
              mod: "vibest-panel-menu",
              kind: "popup",
              width: 160,
              height: 8 + 32 * closed.length,
              props: { tabs: closed },
            }),
          ).tooltip("Add panel tab"),
        ),
      )
      .child(
        iconButton(
          t,
          "panel-full-screen",
          full ? "mods/vibest-panel-tabs/minimize.svg" : "mods/vibest-panel-tabs/maximize.svg",
          fullLabel,
          () => setPanelMode(full ? "split" : "panel"),
        ).tooltip(fullLabel),
      )
      .child(
        iconButton(t, "panel-right", "panel-right", "Hide panel", () => setPanelMode("hidden")).tooltip("Hide panel"),
      )
  }
}
