import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, nextCommand, window } from "herdr"

import { hubCounts } from "../../shared/hub-data.ts"
import { HUB_REFRESH_MS, HubFeed } from "../../shared/hub-feed.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { hubPage } from "../../shared/session-ui.ts"
import { switcherClosed } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { ProjectsView } from "./projects-view.ts"
import { Projects } from "./projects.ts"
import { followSwitch, listRevealIndex, revealed, SidebarView, sidebarCommand } from "./sidebar.ts"
import Spaces from "./spaces.js"

export default class Sidebar extends View {
  projects: Projects
  spaces: Spaces
  scroll: ScrollHandle
  revealedAt: number
  cx: AsyncContext
  hub: HubFeed

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.projects = new Projects()
    this.projects.init(cx)
    this.spaces = new Spaces()
    this.spaces.init(undefined, cx)
    this.scroll = ScrollHandle.new()
    this.revealedAt = -1
    this.cx = cx
    this.hub = new HubFeed()

    if (checking()) return

    cx.timer.every(HUB_REFRESH_MS, (tick) => {
      if (window()?.visible !== false && (hubPage() !== null || !findNode(liveLayout(), "sidebar")?.hidden))
        this.hub.refresh(tick, this.projects.feed.state)
    })
    switcherClosed(null)
    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    if (sidebarCommand(name)) return

    this.projects.command(name, cx)
  }

  render(): Element {
    const frame = this.projects.sync((groups) => followSwitch(groups, this.cx))
    const spaceList = this.spaces.render()

    const revealIndex = listRevealIndex(
      frame.groups.length,
      frame.linkRows.length,
      frame.projectIndex,
      spaceList.activeAt,
    )

    this.revealedAt = revealed(this.scroll, this.revealedAt, revealIndex)

    const theme = themeColors()
    const projectsView = new ProjectsView(theme, this.projects)
    const parts = projectsView.section(frame.groups, frame.linkRows, frame.note)

    if (!checking() && this.hub.data === null) this.hub.refresh(this.cx, this.projects.feed.state)

    const counts = hubCounts(this.hub.data)
    const page = hubPage()

    const hubRows = [
      projectsView.hubRow("attention", "Attention", page === "attention", counts.attention, true),
      projectsView.hubRow("automation", "Automation", page === "automation", counts.automation, false),
    ]

    return new SidebarView(theme).render(
      hubRows,
      parts.header,
      parts.projectRows,
      parts.links,
      spaceList,
      this.scroll,
      revealIndex,
      (held, cx) => this.projects.watchCtrl(held, cx),
    )
  }
}
