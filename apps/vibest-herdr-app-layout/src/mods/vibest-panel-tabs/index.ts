import { relativeFilePath } from "@vibest/state/file-meta"
import { fileName, sameFile } from "@vibest/state/panel-file"
import { isPanelTab, type PanelItem, type PanelState, visibleDoc } from "@vibest/state/panel-state"
import {
  activePanelTab,
  ALL_TABS,
  moveTab,
  PANEL_LABELS,
  PANEL_TAB_GAP as GAP,
  isPinnedTab,
  type PanelTab,
  PINNED_TAB,
  tabClosable,
} from "@vibest/state/panel-tabs"
import { fullName, groupAgents, hasRepositories } from "@vibest/state/project-groups"
import { h_flex, Popup, ScrollHandle, Tabs } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, type FocusHandle, svg, type Task, View } from "gpui-kit"
import { checking, run, settings } from "herdr"

import { openPanelTabContextMenu } from "../../shared/context-menu.ts"
import { controlName } from "../../shared/control-name.ts"
import { button, readable, tabItem } from "../../shared/controls.ts"
import { BADGE_ICON, CHROME_ICON, icon, iconButton, INLINE_ICON } from "../../shared/icon-button.ts"
import { findNode, panelMode } from "../../shared/layout-tree.ts"
import { lightsShown, liveLayout } from "../../shared/live-layout.ts"
import { openMenu } from "../../shared/menu-overlay.ts"
import { EDGE, LIGHTS_INSET } from "../../shared/metrics.ts"
import { pressedBelow } from "../../shared/panel-focus-state.ts"
import { clearPanelFocus, markPanelClosedNow, setPanelFocus } from "../../shared/panel-focus.ts"
import { PANEL_ICONS } from "../../shared/panel-icons.ts"
import {
  clickPanelTab,
  closeActivePanelTab,
  closePanelItem,
  readPanel,
  selectPanelFile,
  setPanelMode,
  showPanelFile,
  showPanelTab,
  updatePanel,
} from "../../shared/panel-tabs.ts"
import { memberKeyOf, panelProject } from "../../shared/project-selection.ts"
import { BAR_PAD } from "../../shared/sidebar-toggle.ts"
import { countPlace, tabSeen } from "../../shared/tab-sight.ts"
import { BODY, META } from "../../shared/text-size.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import {
  cardTab,
  INLINE_GAP_TIGHT,
  MENU_PAD,
  MENU_ROW_H,
  RADIUS_SMALL,
  TAB_CLOSE_SIZE,
  TAB_HEIGHT,
} from "../../shared/tokens.ts"
import { fileTile, pullTile, thingTile, TILE_SM } from "../../shared/tool-tile.ts"
import { viewState } from "../../shared/view-state.ts"

const TAB_MAX_WIDTH = 200

const tabBody = (t: Theme, selected: boolean, room: number) =>
  h_flex()
    .h(TAB_HEIGHT)
    .max_w(Math.min(room, TAB_MAX_WIDTH))
    .flex_none()
    .px(8)
    .gap(6)
    .items_center()
    .text_size(BODY)
    .font_medium()
    .map((el) => cardTab(t, el, selected))
    .cursor_pointer()

export default class PanelTabs extends View {
  dragged: PanelTab | null = null
  swapped: PanelTab | null = null
  hovered: string | null = null
  tip = false
  delay?: Task
  handle: FocusHandle
  scroll: ScrollHandle
  selection = ""
  stripWidth = Number.POSITIVE_INFINITY
  revealedWidth = Number.POSITIVE_INFINITY
  scrolledAway = false
  cx: AsyncContext
  widths: number[] = []
  attentionAt = -1
  attentionOut = false
  looking?: Task

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.handle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
  }

  close(): void {
    this.delay?.cancel()
    this.looking?.cancel()
    this.scroll.release()
    setPanelFocus("panel-tabs", false)
    this.handle.release()
  }

  look(): void {
    if (checking()) return

    this.looking?.cancel()
    this.looking = this.cx.timer.after(16, (first) => {
      this.measure(first)
      this.looking = first.timer.after(100, (second) => this.measure(second))
    })
  }

  measure(cx: AsyncContext): void {
    const out = !tabSeen(this.widths, this.attentionAt, GAP, this.scroll.offset().x, this.scroll.viewport_size().width)

    if (out === this.attentionOut) return

    this.attentionOut = out
    cx.notify()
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

  hover(id: string, over: boolean, cx: Context): void {
    if (over ? id === this.hovered : id !== this.hovered) return
    this.hovered = over ? id : null
    this.delay?.cancel()
    this.tip = false

    if (over) {
      this.delay = cx.timer.after(500, (later) => {
        this.tip = true
        later.notify()
      })
    }

    cx.notify()
  }

  hint(t: Theme, id: string, tab: Element, label: string): Element {
    const popup = Popup.new(id + "-hint", tab).anchor("top_left")

    if (this.hovered !== id || !this.tip) return popup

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
    relativePath?: string | null,
    panelVisible = true,
    countAway = false,
  ): Element {
    const builtIn = isPanelTab(item)
    const pull = builtIn ? undefined : item.pull
    const issue = builtIn ? undefined : item.issue

    const title = builtIn
      ? PANEL_LABELS[item]
      : pull
        ? `#${pull.number}`
        : issue
          ? `I-${issue.number}`
          : fileName(item.path)

    const label = badge > 0 ? title + " " + badge : title
    const id = builtIn ? `panel-tab-${item}` : `panel-file-${item.on ?? ""}:${item.path}`

    const name = builtIn
      ? title
      : pull
        ? `Pull request ${title}`
        : issue
          ? `Issue ${title}`
          : controlName(relativePath ?? title, undefined, item.on)

    const closable = !builtIn || tabClosable(item, state.open)
    const preview = !builtIn && sameFile(item, state.preview)
    const showsClose = this.hovered === id && this.dragged === null

    const tooltip = builtIn
      ? item === "attention" && badge > 0
        ? `${title} · ${badge} waiting for you`
        : label
      : issue
        ? title
        : item.path + (preview ? " · Double-click to keep" : "")

    const count =
      badge > 0
        ? readable("badge", String(badge))
            .flex_none()
            .text_size(META)
            .text_color(item === "attention" ? t.blocked : t.muted)
            .when(countAway || (closable && (on || showsClose)), (el) => el.opacity(0))
        : null

    const close = () =>
      button(`${id}-x`, controlName(builtIn ? "Close tab" : "Close file", name))
        .size(TAB_CLOSE_SIZE)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(RADIUS_SMALL)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation()
          closePanelItem(item)
        })
        .child(svg(icon("x")).size(BADGE_ICON))

    return tabBody(t, on, this.stripWidth)
      .when(closable, (el) => el.pr(4))
      .id(`${id}-body`)
      .on_hover((over, cx) => this.hover(id, over, cx))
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
          ? svg(icon(PANEL_ICONS[item])).size(CHROME_ICON).flex_none()
          : pull
            ? pullTile(pull.state, TILE_SM)
            : issue
              ? thingTile("issue", TILE_SM)
              : fileTile(item.path, TILE_SM),
      )
      .child(
        div()
          .flex_initial()
          .min_w(0)
          .truncate()
          .when(preview, (el) => el.italic())
          .child(title),
      )
      .when(!closable && count !== null, (el) => el.child(count!))
      .when(closable, (el) =>
        el.child(
          h_flex()
            .relative()
            .flex_none()
            .h(TAB_CLOSE_SIZE)
            .min_w(TAB_CLOSE_SIZE)
            .items_center()
            .justify_center()
            .when(count !== null, (slot) => slot.child(count!))
            .when(on || showsClose, (slot) => slot.child(div().absolute().top(0).right(0).child(close()))),
        ),
      )
      .map((body) =>
        tabItem(id, preview ? name + ", preview" : name, on)
          .flex_none()
          .on_click((event) =>
            builtIn
              ? clickPanelTab(item, panelVisible)
              : event.click_count === 2
                ? showPanelFile(item, true)
                : selectPanelFile(item),
          )
          .child(body),
      )
      .map((tab) => this.hint(t, id, tab, tooltip))
  }

  pinnedTab(t: Theme, tab: PanelTab, on: boolean, badge: number): Element {
    const title = PANEL_LABELS[tab]
    const label = badge > 0 ? `${title} ${badge}` : title
    const tip = badge > 0 ? `${title} · ${badge} waiting for you` : title

    return tabItem(`panel-tab-${tab}`, label, on)
      .flex_none()
      .on_click(() => showPanelTab(tab))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation()
        openPanelTabContextMenu({ kind: "tab", tab })
      })
      .child(
        h_flex()
          .h(TAB_HEIGHT)
          .min_w(TAB_HEIGHT)
          .justify_center()
          .items_center()
          .map((el) => cardTab(t, el, on))
          .cursor_pointer()
          .child(svg(icon(PANEL_ICONS[tab])).size(CHROME_ICON).flex_none())
          .when(badge > 0, (el) =>
            el
              .px(INLINE_GAP_TIGHT)
              .gap(3)
              .child(readable("badge", String(badge)).flex_none().text_size(META).text_color(t.blocked)),
          ),
      )
      .map((el) => h_flex().id(`panel-tab-wrap-${tab}`).flex_none().tooltip(tip).child(el))
  }

  strip(tabs: readonly Element[]): Element {
    return h_flex()
      .id("panel-tab-space")
      .on_scroll_wheel(() => {
        this.scrolledAway = true
        this.look()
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
          .children(
            tabs.map((tab, index) =>
              h_flex()
                .id(`panel-tab-slot-${index}`)
                .flex_none()
                .on_size_change((size) => {
                  this.widths[index] = size.width / Number(settings().zoom ?? 1)
                  this.look()
                })
                .child(tab),
            ),
          )
          .map((el) => Tabs.new("panel-tab-list").h_flex().flex_1().min_w(0).child(el)),
      )
  }

  render(): Element {
    const t = themeColors()
    const layout = liveLayout()
    const mode = panelMode(layout)
    const chat = mode === "chat"
    const full = chat || mode === "panel"

    const { chosen, member, key } = panelProject()
    const state = readPanel(key, member)
    const { files, badges } = state

    const { projects } = viewState.hubCounts.get()
    const waiting = (chosen?.group.members ?? []).reduce((sum, each) => sum + (projects[memberKeyOf(each)] ?? 0), 0)
    const attentionOpen = state.open.includes("attention")
    const countAt = countPlace(attentionOpen, !this.attentionOut)

    const counts = new Map<PanelTab, number>([
      ["agents", chosen ? groupAgents(chosen.group, chosen.top).length : 0],
      ["issues", badges.issues],
      ["attention", waiting],
    ])

    const git = hasRepositories(member)
    const offered = (tab: PanelTab) => git || (tab !== "changes" && tab !== "prs")
    const open = state.open.filter((tab) => !isPinnedTab(tab) && offered(tab))
    const closed = ALL_TABS.filter((tab) => !isPinnedTab(tab) && !state.open.includes(tab) && offered(tab))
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

    if (!checking()) setPanelFocus("panel-tabs", this.handle.is_focused())

    this.attentionAt = attentionOpen ? Number(full) + open.indexOf("attention") : -1
    this.look()

    const noSidebar = full && Boolean(findNode(layout, "sidebar")?.hidden)
    const project = chosen ? fullName(chosen.group) : "Chat"
    const fullLabel = full ? "Exit full screen" : "Enter full screen"

    const tabs = open.map((tab) =>
      this.tab(
        t,
        state,
        tab,
        !chat && state.active === tab,
        counts.get(tab) ?? 0,
        undefined,
        !chat,
        tab === "attention" && countAt !== "attention",
      ),
    )

    if (full) {
      tabs.unshift(
        tabItem("panel-chat", controlName("Chat:", project), chat)
          .flex_none()
          .on_click(() => setPanelMode("chat"))
          .child(
            tabBody(t, chat, this.stripWidth)
              .id("panel-chat-body")
              .on_hover((over, cx) => this.hover("panel-chat", over, cx))
              .child(svg(icon("terminal")).size(INLINE_ICON).flex_none())
              .child(div().flex_initial().min_w(0).truncate().child(project)),
          )
          .map((tab) => this.hint(t, "panel-chat", tab, project)),
      )
    }

    for (const file of files) {
      const path =
        relativeFilePath(file, member?.project.project.directory) ??
        relativeFilePath(file, chosen?.top?.session.directory)

      tabs.push(this.tab(t, state, file, !chat && sameFile(file, visibleDoc(state)), 0, path))
    }

    return h_flex()
      .size_full()
      .min_w(0)
      .pl(noSidebar && lightsShown() ? LIGHTS_INSET : EDGE)
      .pr(EDGE)
      .py(BAR_PAD)
      .gap(GAP)
      .items_center()
      .overflow_hidden()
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
          iconButton(t, "panel-sidebar", "panel-left", "Show sidebar", () => run("layout.show", { id: "sidebar" })),
        ),
      )
      .child(this.pinnedTab(t, PINNED_TAB, !chat && state.active === PINNED_TAB, countAt === "overview" ? waiting : 0))
      .child(this.strip(tabs))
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
        iconButton(t, "panel-full-screen", full ? "minimize" : "maximize", fullLabel, () =>
          setPanelMode(full ? "split" : "panel"),
        ).tooltip(fullLabel),
      )
      .child(
        iconButton(t, "panel-right", "panel-right-shown", "Hide panel", () => setPanelMode("hidden")).tooltip(
          "Hide panel",
        ),
      )
  }
}
