import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, machines, nextCommand, panes, run, spaces, window } from "herdr"

import { openTopbarTabContextMenu, processContextAction } from "../../shared/context-menu.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { RIGHT_PANEL } from "../../shared/layout-tree.ts"
import { applyLayout, lightsShown, liveLayout, liveMetrics } from "../../shared/live-metrics.ts"
import { CONTENT, LEFT_GUTTER, LIGHTS_INSET } from "../../shared/metrics.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { isProjectTab, local, TAB_PREFIX } from "../../shared/project-space.ts"
import { activeFocus, hydrateProjectTabs, readProjectTabs, syncProjectTabs } from "../../shared/project-tabs-store.ts"
import { findProjectForSessionId, findProjectForTabId } from "../../shared/project-tabs.ts"
import { publishSessionTerminals } from "../../shared/session-terminals.ts"
import {
  closeActiveTab,
  closeCurrentProjectTab,
  focusProjectTab,
  followPendingLaunch,
  inVibest,
  type MenuAnchor,
  openProjectNewMenu,
  openSpaceNewMenu,
  processNewAction,
  selectTabIndex,
  showTabs,
  switchRecentTab,
  syncStartRequest,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { everywhere, VibestFeed } from "../../shared/vibest-source.ts"
import { activeTopbarTab, topbarState, type TopbarTab } from "./topbar-state.ts"
import { type TopbarUi, topbarView } from "./view.ts"

export default class Topbar extends View {
  panelFollowed: boolean | null = null
  hovered: string | null = null
  scroll: ScrollHandle
  selectedKey: string | null = null
  selectedIndex = -1
  feed: VibestFeed
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.panelFollowed = null
    this.hovered = null
    this.scroll = ScrollHandle.new()
    this.selectedKey = null
    this.selectedIndex = -1
    this.feed = new VibestFeed()
    this.cx = cx

    if (checking()) return

    hydrateProjectTabs()
    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    if (name === "new" || name === "new-menu") return this.openNewMenu(true)

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectTabIndex(index, groups, state.sessions, cx)
    }
  }

  openNewMenu(fromKeyboard: boolean): void {
    const tree = liveLayout()
    const allSpaces = spaces()
    const start = syncStartRequest(allSpaces)
    const live = everywhere(this.feed.state)
    const groups = projectGroups(live)
    const tabs = readProjectTabs()
    const allPanes = panes()

    const synced = syncProjectTabs({
      groups,
      sessions: live.sessions,
      vibestMachines: live.machines,
      panes: allPanes,
      herdrMachines: machines(),
      localLoaded: this.feed.loaded && this.feed.state.note === "",
      startActive: start !== null,
    })

    const vibestMode = inVibest() || synced.focused !== null
    const focusedTab = activeFocus()?.tab

    const focusedProject = synced.focused
      ? synced.focused.kind === "session"
        ? synced.focused.group.key
        : synced.focused.projectKey
      : null

    const tabFallbackProject = isProjectTab(focusedTab)
      ? (findProjectForTabId(tabs, focusedTab ?? "")?.projectKey ??
        findProjectForTabId(tabs, local(focusedTab ?? ""))?.projectKey ??
        findProjectForSessionId(tabs, local(focusedTab ?? "").slice(TAB_PREFIX.length)))
      : null

    const activeProjectKey = start?.key ?? focusedProject ?? tabFallbackProject
    const activeGroup = activeProjectKey ? (groups.find((g) => g.key === activeProjectKey) ?? null) : null
    const sidebarHidden = Boolean(findNode(tree ?? undefined, "sidebar")?.hidden)
    const at: MenuAnchor = fromKeyboard ? { x: sidebarHidden ? 16 : 264, y: 44 } : "pointer"

    if (activeGroup !== null) {
      const defaultMachine = synced.focused
        ? synced.focused.kind === "session"
          ? synced.focused.session.machine
          : synced.focused.entry.machine
        : null

      openProjectNewMenu(activeGroup, defaultMachine, at)

      return
    }

    if (!vibestMode) {
      openSpaceNewMenu(at)
    }
  }

  followPanel(vibest: boolean): void {
    if (vibest === this.panelFollowed) return

    this.panelFollowed = vibest
    run(vibest ? "layout.show" : "layout.hide", { id: RIGHT_PANEL })
  }

  hover(key: string) {
    return (on: boolean, cx: Context): void => {
      if (on) this.hovered = key
      else if (this.hovered === key) this.hovered = null

      cx.notify()
    }
  }

  render(): Element {
    const tree = liveLayout()
    const m = liveMetrics()
    const allSpaces = spaces()
    const start = checking() ? null : syncStartRequest(allSpaces)
    const allPanes = panes()
    const live = everywhere(this.feed.state)
    const groups = projectGroups(live)

    const synced = checking()
      ? { tabs: readProjectTabs(), focused: null }
      : syncProjectTabs({
          groups,
          sessions: live.sessions,
          vibestMachines: live.machines,
          panes: allPanes,
          herdrMachines: machines(),
          localLoaded: this.feed.loaded && this.feed.state.note === "",
          startActive: start !== null,
        })

    const vibestMode = inVibest() || synced.focused !== null

    if (!checking()) {
      publishSessionTerminals(live.sessions)
      applyLayout()
      this.followPanel(vibestMode)
      processNewAction(this.cx)
      processContextAction(groups, live.sessions, this.cx)
      followPendingLaunch(groups, this.cx)
    }

    const focusedTab = activeFocus()?.tab

    const focusedProject = synced.focused
      ? synced.focused.kind === "session"
        ? synced.focused.group.key
        : synced.focused.projectKey
      : null

    const tabFallbackProject = isProjectTab(focusedTab)
      ? (findProjectForTabId(synced.tabs, focusedTab ?? "")?.projectKey ??
        findProjectForTabId(synced.tabs, local(focusedTab ?? ""))?.projectKey ??
        findProjectForSessionId(synced.tabs, local(focusedTab ?? "").slice(TAB_PREFIX.length)))
      : null

    const activeProjectKey = start?.key ?? focusedProject ?? tabFallbackProject
    const activeGroup = activeProjectKey ? (groups.find((g) => g.key === activeProjectKey) ?? null) : null

    const state = topbarState({
      layout: tree,
      projectTabs: synced.tabs,
      activeProjectKey,
      hasActiveGroup: activeGroup !== null,
      inVibest: vibestMode,
      spaces: allSpaces,
      panes: allPanes,
      sessions: live.sessions,
      start: start ? { key: start.key } : null,
    })

    const active = activeTopbarTab(state.tabs)

    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key
      this.selectedIndex = active.index

      if (active.index >= 0) this.scroll.scroll_to_item(active.index)
    }

    const gutter = findNode(tree, LEFT_GUTTER)
    const gutterWidth = gutter && !gutter.hidden ? CONTENT : 0
    const activeTab = state.tabs.find((tab) => tab.kind !== "start" && tab.active)

    const defaultMachine =
      activeTab && (activeTab.kind === "session" || activeTab.kind === "terminal") ? activeTab.machine : null

    const ui: TopbarUi = {
      hovered: this.hovered,
      scroll: this.scroll,
      reveal: (cx: Context) => {
        if (this.selectedIndex >= 0) {
          this.scroll.scroll_to_item(this.selectedIndex)
          cx.notify()
        }
      },
      hover: (key) => this.hover(key),
      select: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "session" || tab.kind === "terminal") {
          focusProjectTab(tab.projectKey, tab.entry, groups, live.sessions, cx)

          return
        }

        if (tab.kind === "space-tab") {
          showTabs()
          run("tab.select", { id: tab.tabId })
        }
      },
      close: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "start") {
          showTabs()

          return
        }

        if (tab.kind === "session" || tab.kind === "terminal") {
          closeCurrentProjectTab(tab.projectKey, tab.key, groups, live.sessions, cx)

          return
        }

        run("tab.close", { id: tab.tabId })
      },
      menu: (tab: TopbarTab) => {
        const group =
          tab.kind === "session" || tab.kind === "terminal"
            ? (groups.find((g) => g.key === tab.projectKey) ?? null)
            : null

        const spaceTabCount =
          tab.kind === "space-tab" ? (allSpaces.find((s) => s.id === tab.spaceId)?.tabs.length ?? 0) : 0

        openTopbarTabContextMenu(tab, group, spaceTabCount)
      },
      add: () => {
        if (state.mode === "project" && activeGroup !== null) {
          openProjectNewMenu(activeGroup, defaultMachine)

          return
        }

        if (state.mode === "space") {
          openSpaceNewMenu("pointer")
        }
      },
    }

    return topbarView(
      themeColors(),
      state,
      {
        inset: lightsShown() && state.sidebarHidden ? LIGHTS_INSET - gutterWidth : 0,
        buttons: Boolean(window()?.buttons),
        pad: m.pad,
        panels: vibestMode,
      },
      ui,
    )
  }
}
