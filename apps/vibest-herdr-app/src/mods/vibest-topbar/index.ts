import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, focused, nextCommand, panes, run, spaces, window } from "herdr"

import { findNode } from "../../shared/layout-tree.ts"
import { applyLayout, lightsShown, liveLayout, liveMetrics } from "../../shared/live-metrics.ts"
import { CONTENT, LEFT_GUTTER, LIGHTS_INSET } from "../../shared/metrics.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { isProjectTab, local, TAB_PREFIX } from "../../shared/project-space.ts"
import { hydrateProjectTabs, readProjectTabs, syncProjectTabs } from "../../shared/project-tabs-store.ts"
import { findProjectForSessionId } from "../../shared/project-tabs.ts"
import {
  closeActiveTab,
  closeCurrentProjectTab,
  focusProjectSessionTab,
  inVibest,
  newTop,
  selectTabIndex,
  showTabs,
  startRequest,
  switchRecentTab,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { everywhere, VibestFeed } from "../../shared/vibest-source.ts"
import { RIGHT_PANEL, topbarState, type TopbarTab } from "./topbar-state.ts"
import { type TopbarUi, topbarView } from "./view.ts"

export default class Topbar extends View {
  panelFollowed: boolean | null = null
  hovered: string | null = null
  feed: VibestFeed

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.panelFollowed = null
    this.hovered = null
    this.feed = new VibestFeed()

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

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectTabIndex(index, groups, state.sessions, cx)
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
    const start = startRequest()
    const allSpaces = spaces()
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
          localLoaded: this.feed.loaded && this.feed.state.note === "",
          startActive: start !== null,
        })

    const vibestMode = inVibest() || synced.focused !== null

    if (!checking()) {
      applyLayout()
      this.followPanel(vibestMode)
    }

    const focusedTab = focused()?.tab

    const activeProjectKey =
      start?.key ??
      synced.focused?.group.key ??
      (isProjectTab(focusedTab)
        ? findProjectForSessionId(synced.tabs, local(focusedTab ?? "").slice(TAB_PREFIX.length))
        : null)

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

    const gutter = findNode(tree, LEFT_GUTTER)
    const gutterWidth = gutter && !gutter.hidden ? CONTENT : 0

    const ui: TopbarUi = {
      hovered: this.hovered,
      hover: (key) => this.hover(key),
      select: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "session") {
          focusProjectSessionTab(tab.projectKey, tab.entry, groups, live.sessions, cx)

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

        if (tab.kind === "session") {
          closeCurrentProjectTab(tab.projectKey, tab.key, groups, live.sessions, cx)

          return
        }

        run("tab.close", { id: tab.tabId })
      },
      add: () => {
        if (state.mode === "project" && activeGroup !== null) {
          newTop(activeGroup, true)

          return
        }

        if (state.mode === "space" && state.activeSpaceId !== null) {
          run("tab.new", { space: state.activeSpaceId })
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
