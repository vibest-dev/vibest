import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, machines, nextCommand, panes, run, spaces, window } from "herdr"

import { findNode } from "../../shared/layout-tree.ts"
import { applyLayout, lightsShown, liveLayout, liveMetrics } from "../../shared/live-metrics.ts"
import { CONTENT, LEFT_GUTTER, LIGHTS_INSET } from "../../shared/metrics.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { projectFavicons, projectMarks } from "../../shared/project-marks-store.ts"
import {
  closeActiveTab,
  closeWorkingTab,
  focusWorkingEntry,
  inVibest,
  selectWorkingTabIndex,
  showTabs,
  startRequest,
  switchRecentWorkingEntry,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { everywhere, VibestFeed } from "../../shared/vibest-source.ts"
import { hydrateWorkingSet, readWorkingSet, syncWorkingSet } from "../../shared/working-set-store.ts"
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

    hydrateWorkingSet()
    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    if (name === "recent") return switchRecentWorkingEntry(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectWorkingTabIndex(index, groups, state.sessions, cx)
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
    const vibest = inVibest()
    const start = startRequest()
    const allSpaces = spaces()
    const allPanes = panes()
    const live = everywhere(this.feed.state)
    const groups = projectGroups(live)

    const workingSet = checking()
      ? readWorkingSet()
      : (() => {
          applyLayout()
          this.followPanel(vibest)

          return syncWorkingSet({
            groups,
            sessions: live.sessions,
            vibestMachines: live.machines,
            spaces: allSpaces,
            panes: allPanes,
            herdrMachines: machines(),
            localLoaded: this.feed.loaded && this.feed.state.note === "",
            localSettled: this.feed.settled,
            startActive: start !== null,
          })
        })()

    const state = topbarState({
      layout: tree,
      workingSet,
      spaces: allSpaces,
      panes: allPanes,
      groups,
      sessions: live.sessions,
      marks: projectMarks(),
      favicons: projectFavicons(),
      start: start ? { key: start.key, label: start.label } : null,
    })

    const gutter = findNode(tree, LEFT_GUTTER)
    const gutterWidth = gutter && !gutter.hidden ? CONTENT : 0

    const ui: TopbarUi = {
      hovered: this.hovered,
      hover: (key) => this.hover(key),
      select: (tab: TopbarTab, cx: Context) => {
        if (tab.kind !== "start") focusWorkingEntry(tab.entry, groups, live.sessions, cx)
      },
      close: (tab: TopbarTab, cx: Context) => {
        if (tab.kind === "start") {
          showTabs()

          return
        }

        closeWorkingTab(tab.key, groups, live.sessions, cx)
      },
    }

    return topbarView(
      themeColors(),
      state,
      {
        inset: lightsShown() && state.sidebarHidden ? LIGHTS_INSET - gutterWidth : 0,
        buttons: Boolean(window()?.buttons),
        pad: m.pad,
        panels: vibest,
      },
      ui,
    )
  }
}
