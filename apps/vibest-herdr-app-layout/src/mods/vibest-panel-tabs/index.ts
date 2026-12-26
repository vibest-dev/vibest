import { relativeFilePath } from "@vibest/state/file-meta"
import { githubRepositories, pullColor } from "@vibest/state/github-pull"
import { fileName, sameFile } from "@vibest/state/panel-file"
import { isPanelTab, panelChild, type PanelItem, type PanelState, visibleDoc } from "@vibest/state/panel-state"
import {
  activePanelTab,
  ALL_TABS,
  moveTab,
  PANEL_LABELS,
  PANEL_TAB_GAP as GAP,
  type PanelTab,
  panelTabControls,
  panelTabSize,
  panelTabStrip,
  PINNED_TAB,
  tabClosable,
} from "@vibest/state/panel-tabs"
import { hasRepositories } from "@vibest/state/project-groups"
import { h_flex, Popup, ScrollHandle, Tabs } from "gpui-base"
import {
  type AsyncContext,
  Background,
  type Context,
  div,
  type Element,
  type FocusHandle,
  PathBuilder,
  svg,
  type Task,
  View,
} from "gpui-kit"
import { checking, run, settings, spaces } from "herdr"

import { openPanelTabContextMenu } from "../../shared/context-menu.ts"
import { controlName } from "../../shared/control-name.ts"
import { readable, tabItem } from "../../shared/controls.ts"
import { fileBadge, fileGlyph } from "../../shared/file-badge.ts"
import { HIT_BOX, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { findNode, panelMode, RIGHT_STACK } from "../../shared/layout-tree.ts"
import { lightsShown, liveLayout } from "../../shared/live-layout.ts"
import { openMenu } from "../../shared/menu-overlay.ts"
import { EDGE, LIGHTS_INSET } from "../../shared/metrics.ts"
import { pressedBelow } from "../../shared/panel-focus-state.ts"
import { clearPanelFocus, markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { PANEL_ICONS, PULL_ICONS } from "../../shared/panel-icons.ts"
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
import { BAR_PAD } from "../../shared/sidebar-toggle.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { cardTab, MENU_PAD, MENU_ROW_H, TAB_HEIGHT } from "../../shared/tokens.ts"

const CLOSE_SLOT = 16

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
  const { width, compact } = size

  return h_flex()
    .h(TAB_HEIGHT)
    .w(width)
    .flex_none()
    .pl(compact ? 2 : 6)
    .pr(compact ? 2 : (HIT_BOX - CLOSE_SLOT) / 2)
    .gap(3)
    .items_center()
    .text_size(BODY)
    .map((el) => cardTab(t, el, selected))
    .cursor_pointer()
}

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  pointer: number | null = null
  hovered = -1
  tip = false
  delay?: Task
  handle: FocusHandle
  scroll: ScrollHandle
  selection = ""
  stripWidth = Number.POSITIVE_INFINITY
  revealedWidth = Number.POSITIVE_INFINITY
  scrolledAway = false
  page = new ProjectPage()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.handle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
  }

  close(): void {
    this.delay?.cancel()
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

  hover(index: number, cx: Context): void {
    if (index === this.hovered) return
    this.hovered = index
    this.delay?.cancel()
    this.tip = false

    if (index >= 0) {
      this.delay = cx.timer.after(500, (later) => {
        this.tip = true
        later.notify()
      })
    }
  }

  hint(t: Theme, id: string, tab: Element, label: string, hovered: boolean): Element {
    const popup = Popup.new(id + "-hint", tab).anchor("top_left")

    if (!hovered || !this.tip) return popup

    return popup.content(
      div()
        .id("panel-tab-hint")
        .role("tooltip")
        .px(8)
        .py(4)
        .rounded(4)
        .bg(t.popover)
        .shadow_md()
        .text_size(META)
        .text_color(t.foreground)
        .child(label),
    )
  }

  tab(
    t: Theme,
    state: PanelState,
    item: PanelItem,
    on: boolean,
    badge: number,
    hovered: boolean,
    relativePath?: string | null,
  ): Element {
    const builtIn = isPanelTab(item)
    const pull = builtIn ? undefined : item.pull
    const title = builtIn ? PANEL_LABELS[item] : pull ? `#${pull.number}` : fileName(item.path)
    const label = badge > 0 ? title + " " + badge : title
    const id = builtIn ? `panel-tab-${item}` : `panel-file-${item.on ?? ""}:${item.path}`

    const name = builtIn
      ? title
      : pull
        ? `Pull request ${title}`
        : controlName(relativePath ?? title, undefined, item.on)

    const closable = !builtIn || tabClosable(item, state.open)
    const preview = !builtIn && sameFile(item, state.preview)
    const size = panelTabSize(this.stripWidth)
    const controls = panelTabControls(badge, hovered && this.dragged === null)
    const tooltip = builtIn ? label : item.path + (preview ? " · Double-click to keep" : "")

    return tabBody(t, size, on)
      .id(`${id}-body`)
      .when(this.dragged === item, (el) => el.opacity(0.6))
      .on_mouse_down("left", (_e, cx) => {
        this.delay?.cancel()
        this.tip = false
        cx.notify()
        this.focusPanel()

        if (builtIn) this.dragged = item
        this.swapped = null
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()

        if (!pull) openPanelTabContextMenu(builtIn ? { kind: "tab", tab: item } : { kind: "file", file: item })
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
          : pull
            ? svg(PULL_ICONS[pull.state]).size(INLINE_ICON).flex_none().text_color(pullColor(t, pull.state))
            : size.compact
              ? fileGlyph(t, item.path)
              : fileBadge(t, item.path, true),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .when(preview, (el) => el.italic())
          .child(title),
      )
      .when(preview && !size.compact, (el) =>
        el.child(div().flex_none().text_size(META).text_color(t.muted).child("Preview")),
      )
      .when(closable && !size.compact, (el) =>
        el.child(
          h_flex()
            .min_w(CLOSE_SLOT)
            .h(HIT_BOX)
            .relative()
            .flex_none()
            .items_center()
            .when(controls.close, (slot) =>
              slot.child(
                iconButton(t, `${id}-x`, "x", controlName(builtIn ? "Close tab" : "Close file", name), () =>
                  closePanelItem(item),
                )
                  .absolute()
                  .left((CLOSE_SLOT - HIT_BOX) / 2),
              ),
            )
            .when(controls.badge > 0, (slot) =>
              slot.child(readable("badge", String(controls.badge)).flex_none().text_size(META).text_color(t.dim)),
            ),
        ),
      )
      .map((body) =>
        tabItem(id, preview ? name + ", preview" : name, on)
          .flex_none()
          .on_click((event) => (builtIn ? showPanelTab(item) : showPanelFile(item, event.click_count === 2)))
          .child(body),
      )
      .map((tab) => this.hint(t, id, tab, tooltip, hovered))
  }

  strip(t: Theme, tabs: readonly Element[], view: ReturnType<typeof panelTabStrip>): Element {
    return h_flex()
      .id("panel-tab-space")
      .on_mouse_move((event, cx) => {
        this.pointer = event.local_position.x / Number(settings().zoom ?? 1)

        const { hovered } = panelTabStrip(this.stripWidth, tabs.length, this.scroll.offset().x, null, this.pointer)

        if (hovered !== this.hovered) cx.notify()
      })
      .on_scroll_wheel((event, cx) => {
        if (event.local_position) this.pointer = event.local_position.x / Number(settings().zoom ?? 1)
        this.scrolledAway = true
        cx.notify()
      })
      .on_hover((over, cx) => {
        if (over) return
        this.pointer = null
        cx.notify()
      })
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
          .flex_1()
          .min_w(0)
          .h(TAB_HEIGHT)
          .gap(GAP)
          .items_center()
          .id("panel-tab-strip")
          .overflow_x_scroll()
          .track_scroll(this.scroll)
          .children(tabs.map((tab, index) => h_flex().id(`panel-tab-slot-${index}`).flex_none().child(tab)))
          .map((el) =>
            Tabs.new("panel-tab-list")
              .h_flex()
              .relative()
              .flex_1()
              .min_w(0)
              .child(el)
              .when(view.fadeLeft, (row) => row.child(edgeFade(t, "left")))
              .when(view.fadeRight, (row) => row.child(edgeFade(t, "right"))),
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

    const { chosen, member, key } = panelProject()
    const state = readPanel(key)
    const { files, badges } = state
    const github = githubRepositories(member?.project.project.repositories ?? []).length > 0
    const git = hasRepositories(member)
    const offered = (tab: PanelTab) => (tab === "prs" ? github : tab !== "changes" || git)
    const open = state.open.filter((tab) => tab !== PINNED_TAB && offered(tab))
    const pinned = !chat && state.active === PINNED_TAB
    const child = panelChild(state.active)
    const closed = ALL_TABS.filter((tab) => !state.open.includes(tab) && offered(tab))
    const active = activePanelTab(open, files, isPanelTab(state.active) ? state.active : null, visibleDoc(state))
    const selectedIndex = chat ? 0 : Math.max(0, active.index + Number(full))
    const selectedKey = chat ? "chat" : active.key
    const count = Number(full) + open.length + files.length
    const selection = [key, selectedKey, selectedIndex, count].join(":")
    const chosenAnew = selection !== this.selection
    const resized = this.stripWidth !== this.revealedWidth

    if (chosenAnew) this.scrolledAway = false

    const reveal = chosenAnew || (resized && !this.scrolledAway) ? selectedIndex : null

    this.revealedWidth = this.stripWidth

    if (reveal !== null) {
      this.selection = selection
      this.scroll.scroll_to_item(reveal)
    }

    const view = panelTabStrip(this.stripWidth, count, this.scroll.offset().x, reveal, this.pointer)
    this.hover(view.hovered, cx)

    if (!checking()) {
      setPanelFocus("panel-tabs", this.handle.is_focused())

      if (!chat && findNode(layout, RIGHT_STACK)?.active !== child) run("layout.select", { stack: RIGHT_STACK, child })
    }

    const noSidebar = full && Boolean(findNode(layout, "sidebar")?.hidden)
    const project = chosen?.group.label ?? "Chat"
    const fullLabel = full ? "Exit full screen" : "Enter full screen"

    const tabs = open.map((tab, i) =>
      this.tab(
        t,
        state,
        tab,
        !chat && state.active === tab,
        tab === "issues" || tab === "agents" ? badges[tab] : 0,
        this.hovered === i + Number(full),
      ),
    )

    if (full) {
      tabs.unshift(
        tabItem("panel-chat", controlName("Chat:", project), chat)
          .flex_none()
          .on_click(() => setPanelMode("chat"))
          .child(
            tabBody(t, panelTabSize(this.stripWidth), chat)
              .id("panel-chat-body")
              .child(svg(icon("terminal")).size(INLINE_ICON).flex_none())
              .child(div().flex_initial().min_w(0).truncate().child(project)),
          )
          .map((tab) => this.hint(t, "panel-chat", tab, project, this.hovered === 0)),
      )
    }

    for (const file of files) {
      const path =
        relativeFilePath(file, member?.project.project.directory) ??
        relativeFilePath(file, chosen?.top?.session.directory)

      tabs.push(
        this.tab(t, state, file, !chat && sameFile(file, visibleDoc(state)), 0, this.hovered === tabs.length, path),
      )
    }

    return h_flex()
      .size_full()
      .min_w(0)
      .pl(noSidebar && lightsShown() ? LIGHTS_INSET : EDGE)
      .pr(EDGE)
      .pt(BAR_PAD)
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
      .on_mouse_down_out((e) => {
        if (!chat && pressedBelow(e.local_position, e.bounds)) setPanelFocus("panel", true)
        else clearPanelFocus()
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
          iconButton(t, "panel-sidebar", "mods/vibest-panel-tabs/panel-left.svg", "Show sidebar", () =>
            run("layout.show", { id: "sidebar" }),
          ),
        ),
      )
      .child(
        tabItem(`panel-tab-${PINNED_TAB}`, PANEL_LABELS[PINNED_TAB], pinned)
          .flex_none()
          .on_click(() => showPanelTab(PINNED_TAB))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation()
            openPanelTabContextMenu({ kind: "tab", tab: PINNED_TAB })
          })
          .child(
            h_flex()
              .size(TAB_HEIGHT)
              .justify_center()
              .items_center()
              .map((el) => cardTab(t, el, pinned))
              .cursor_pointer()
              .child(svg(icon(PANEL_ICONS[PINNED_TAB])).size(INLINE_ICON).flex_none()),
          )
          .tooltip(PANEL_LABELS[PINNED_TAB]),
      )
      .child(this.strip(t, tabs, view))
      .when(closed.length > 0, (el) =>
        el.child(
          iconButton(t, "panel-tab-add", "plus", "Add panel tab", () =>
            openMenu({
              mod: "vibest-panel-menu",
              kind: "popup",
              width: 160,
              height: 2 * MENU_PAD + MENU_ROW_H * closed.length,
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
