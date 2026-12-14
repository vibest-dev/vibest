import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, nextCommand, panes, spaces, window } from "herdr"

import { openTopbarTabContextMenu, processContextAction } from "../../shared/context-menu.ts"
import type { WatchedRoot } from "../../shared/focus-target.ts"
import { lightsShown, liveLayout } from "../../shared/live-layout.ts"
import { BAR_TOP, CARD_BORDER, EDGE, LIGHTS_INSET } from "../../shared/metrics.ts"
import { type ProjectGroup, projectGroups } from "../../shared/project-groups.ts"
import { tabSessionRef } from "../../shared/project-space.ts"
import {
  activeFocus,
  readProjectTabs,
  type SyncedProjectTabs,
  syncProjectTabs,
} from "../../shared/project-tabs-store.ts"
import { findProjectForSessionId } from "../../shared/project-tabs.ts"
import {
  closeActiveTab,
  closeCurrentProjectTab,
  focusProjectTab,
  followMain,
  followPendingLaunch,
  followStopped,
  followView,
  followWatched,
  openNewMenu,
  openProjectNewMenu,
  processNewAction,
  selectTabIndex,
  showTabs,
  stopProjectSession,
  switchRecentTab,
  syncStartRequest,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { WatchOwner } from "../../shared/vibest-source.ts"
import { activeTopbarTab, topbarState, type TopbarTab } from "./topbar-state.ts"
import { type TopbarUi, topbarView } from "./view.ts"

interface ActiveProject {
  readonly key: string | null
  readonly group: ProjectGroup | null
}

const activeProject = (
  startKey: string | null,
  synced: SyncedProjectTabs,
  groups: readonly ProjectGroup[],
): ActiveProject => {
  const focusedTab = activeFocus()?.tab
  const ref = focusedTab ? tabSessionRef(focusedTab) : null

  const tabFallbackProject = ref === null ? null : findProjectForSessionId(synced.tabs, ref.sessionId, ref.machine)

  const key = startKey ?? synced.focused?.group.key ?? tabFallbackProject

  return { key, group: key ? (groups.find((g) => g.key === key) ?? null) : null }
}

export default class Topbar extends View {
  hovered: string | null = null
  scroll: ScrollHandle
  selectedKey: string | null = null
  selectedIndex = -1
  feed: WatchOwner
  watched: WatchedRoot | null = null
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.scroll = ScrollHandle.new()
    this.selectedKey = null
    this.selectedIndex = -1
    this.feed = new WatchOwner()
    this.watched = null
    this.cx = cx

    if (checking()) return

    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    const state = this.feed.state
    const groups = projectGroups(state)

    if (name === "new" || name === "new-menu") return openNewMenu(state, true)

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectTabIndex(index, groups, state.sessions, cx)
    }
  }

  hover(key: string) {
    return (on: boolean, cx: Context): void => {
      if (on) this.hovered = key
      else if (this.hovered === key) this.hovered = null

      cx.notify()
    }
  }

  close(): void {
    this.feed.release()
  }

  render(): Element {
    const tree = liveLayout()
    const allSpaces = spaces()
    const start = checking() ? null : syncStartRequest(allSpaces)
    const allPanes = panes()
    const live = this.feed.state
    const groups = projectGroups(live)

    if (!checking()) this.watched = followWatched(this.watched, groups, live.sessions)

    const stopped = checking() ? null : followStopped(groups, this.cx)

    const synced = checking()
      ? { tabs: readProjectTabs(), focused: null }
      : syncProjectTabs({
          groups,
          sessions: live.sessions,
          vibestMachines: live.machines,
          panes: allPanes,
          localLoaded: this.feed.state.note === "",
          startActive: start !== null || stopped !== null,
        })

    if (!checking()) {
      if (!followView()) followMain(start !== null ? "start" : stopped !== null ? "feed" : "terminals")
      processNewAction(this.cx)
      processContextAction(groups, live.sessions, this.cx)
      followPendingLaunch(groups, this.cx)
    }

    const { key: activeProjectKey, group: activeGroup } = activeProject(
      start?.key ?? stopped?.projectKey ?? null,
      synced,
      groups,
    )

    const state = topbarState({
      layout: tree,
      projectTabs: synced.tabs,
      activeProjectKey,
      hasActiveGroup: activeGroup !== null,
      sessions: live.sessions,
      start: start ? { key: start.key } : null,
    })

    const active = activeTopbarTab(state.tabs)

    if (active.key !== this.selectedKey || active.index !== this.selectedIndex) {
      this.selectedKey = active.key
      this.selectedIndex = active.index

      if (active.index >= 0) this.scroll.scroll_to_item(active.index)
    }

    const activeTab = state.tabs.find((tab) => tab.kind !== "start" && tab.active)

    const defaultMachine = activeTab && activeTab.kind !== "start" ? activeTab.machine : null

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
        if (tab.kind !== "start") focusProjectTab(tab.projectKey, tab.entry, groups, live.sessions, cx)
      },
      close: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "start") {
          showTabs()

          return
        }

        if (tab.running) {
          stopProjectSession(tab.projectKey, tab.machine, tab.sessionId, groups, live.sessions, cx)

          return
        }

        closeCurrentProjectTab(tab.projectKey, tab.key, groups, live.sessions, cx)
      },
      menu: (tab: TopbarTab) => openTopbarTabContextMenu(tab),
      add: () => {
        if (activeGroup !== null) openProjectNewMenu(activeGroup, defaultMachine)
      },
    }

    return topbarView(
      themeColors(),
      state,
      {
        inset: lightsShown() && state.sidebarHidden ? LIGHTS_INSET - CARD_BORDER : 0,
        buttons: Boolean(window()?.buttons),
        pad: BAR_TOP - EDGE - CARD_BORDER,
      },
      ui,
    )
  }
}
