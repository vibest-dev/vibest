import { h_flex, ScrollHandle, Tabs } from "gpui-base"
import {
  type AsyncContext,
  Background,
  type Context,
  div,
  type Element,
  type FocusHandle,
  PathBuilder,
  svg,
  View,
} from "gpui-kit"
import { checking, run, settings, spaces } from "herdr"

import { openPanelTabContextMenu, processContextAction } from "../../shared/context-menu.ts"
import { controlName } from "../../shared/control-name.ts"
import { readable, tabItem } from "../../shared/controls.ts"
import { fileBadge, fileGlyph } from "../../shared/file-badge.ts"
import { relativeFilePath } from "../../shared/file-meta.ts"
import { fileName, sameFile } from "../../shared/file-view.ts"
import { HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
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
  panelTabSize,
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

const edgeFade = (t: Theme, side: "left" | "right") => {
  const rect = PathBuilder.fill()
    .add_polygon([
      [0, 0],
      ["100%", 0],
      ["100%", "100%"],
      [0, "100%"],
    ])
    .build()

  const fade = Background.linear_gradient(side === "left" ? 270 : 90, `${t.dim}00`, `${t.dim}55`)

  return window
    .paint_path(rect, fade)
    .absolute()
    .top(0)
    .h_full()
    .w(12)
    .when(side === "left", (el) => el.left(0))
    .when(side === "right", (el) => el.right(0))
}

const tabBody = (t: Theme, size: ReturnType<typeof panelTabSize>, selected: boolean) => {
  const { min, max, compact } = size

  return h_flex()
    .h(TAB_HEIGHT)
    .min_w(min)
    .max_w(max)
    .flex_none()
    .pl(compact ? 2 : 6)
    .pr(2)
    .gap(3)
    .items_center()
    .text_size(BODY)
    .map((el) => cardTab(t, el, selected))
    .cursor_pointer()
}

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  hovered: string | null = null
  handle: FocusHandle
  scroll: ScrollHandle
  selection = ""
  stripWidth = Number.POSITIVE_INFINITY
  widths: number[] = []
  viewport: ReturnType<typeof panelTabWindow> | null = null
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
    const size = panelTabSize(this.stripWidth)
    const controls = panelTabControls(badge, this.hovered === id && this.dragged === null)

    return tabBody(t, size, on)
      .id(`${id}-body`)
      .when(this.dragged === item, (el) => el.opacity(0.6))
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
      .child(
        builtIn
          ? svg(icon(PANEL_ICONS[item])).size(INLINE_ICON).flex_none()
          : size.compact
            ? fileGlyph(t, item.path)
            : fileBadge(t, item.path, true),
      )
      .child(
        div()
          .flex_initial()
          .min_w(0)
          .truncate()
          .when(preview, (el) => el.italic())
          .child(title),
      )
      .when(preview && size.previewMark, (el) =>
        el.child(div().flex_none().text_size(META).text_color(t.muted).child("Preview")),
      )
      .when(closable && !size.compact, (el) =>
        el.child(
          h_flex()
            .min_w(HIT_BOX)
            .flex_none()
            .justify_center()
            .when(controls.close, (slot) =>
              slot.child(
                iconButton(t, `${id}-x`, "x", controlName(builtIn ? "Close tab" : "Close file", name), () =>
                  closePanelItem(item),
                ),
              ),
            )
            .when(controls.badge > 0, (slot) =>
              slot.child(readable("badge", String(controls.badge)).text_size(META).text_color(t.dim)),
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

  strip(t: Theme, tabs: readonly Element[], selectedIndex: number, key: string): Element {
    const widths = tabs.map((_, i) => this.widths[i] ?? 0)
    const selection = [key, selectedIndex, this.stripWidth, ...widths].join(":")
    let offset = this.scroll.offset().x

    if (selection !== this.selection) {
      this.selection = selection
      this.viewport = widths.includes(0) ? null : panelTabWindow(this.stripWidth, widths, selectedIndex, GAP, offset)
      const view = this.viewport

      if (view === null || offset === view.left) this.scroll.scroll_to_item(selectedIndex)
      else {
        this.scroll.scroll_to_item(offset > view.left ? view.first : view.last)
        offset = view.left
      }
    }

    const strip = this.viewport
    const total = widths.reduce((sum, width) => sum + width + GAP, -GAP)
    const overflow = strip === null ? 0 : total - strip.width

    return h_flex()
      .id("panel-tab-space")
      .on_scroll_wheel((_e, cx) => cx.notify())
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
          .map((el) => (strip === null ? el.flex_initial() : el.w(strip.width)))
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(GAP)
          .items_center()
          .id("panel-tab-strip")
          .overflow_x_scroll()
          .track_scroll(this.scroll)
          .children(
            tabs.map((tab, index) =>
              h_flex()
                .id(`panel-tab-slot-${index}`)
                .flex_none()
                .on_size_change((size, cx) => {
                  const width = size.width / Number(settings().zoom ?? 1)

                  if (this.widths[index] === width) return
                  this.widths[index] = width
                  cx.notify()
                })
                .child(tab),
            ),
          )
          .map((el) =>
            Tabs.new("panel-tab-list")
              .h_flex()
              .relative()
              .flex_initial()
              .min_w(0)
              .child(el)
              .when(overflow > 1 && offset > 1, (row) => row.child(edgeFade(t, "left")))
              .when(offset < overflow - 1, (row) => row.child(edgeFade(t, "right"))),
          ),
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
    const selectedIndex = chat ? 0 : Math.max(0, active.index + Number(full))
    const selectedKey = chat ? "chat" : active.key

    if (!checking()) {
      setPanelFocus("panel-tabs", this.handle.is_focused())

      if (!chat && findNode(layout, RIGHT_STACK)?.active !== child) run("layout.select", { stack: RIGHT_STACK, child })
    }

    const noSidebar = full && Boolean(findNode(layout, "sidebar")?.hidden)
    const project = chosen?.group.label ?? "Chat"
    const fullLabel = full ? "Exit full screen" : "Enter full screen"

    const tabs = open.map((tab) =>
      this.tab(t, state, tab, !chat && state.active === tab, tab === "issues" || tab === "agents" ? badges[tab] : 0),
    )

    if (full) {
      tabs.unshift(
        tabItem("panel-chat", controlName("Chat:", project), chat)
          .flex_none()
          .on_click(() => setPanelMode("chat"))
          .child(
            tabBody(t, panelTabSize(this.stripWidth), chat)
              .id("panel-chat-body")
              .tooltip(project)
              .child(svg(icon("terminal")).size(INLINE_ICON).flex_none())
              .child(div().flex_initial().min_w(0).truncate().child(project)),
          ),
      )
    }

    for (const file of files) {
      const path =
        relativeFilePath(file, member?.project.project.directory) ??
        relativeFilePath(file, chosen?.top?.session.directory)

      tabs.push(this.tab(t, state, file, !chat && sameFile(file, visibleFile(state)), 0, path))
    }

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
      .child(this.strip(t, tabs, selectedIndex, `${key}:${selectedKey}`))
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
