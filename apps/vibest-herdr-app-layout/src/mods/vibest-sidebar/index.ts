import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { nextCommand } from "herdr"

import { processContextAction } from "../../shared/context-menu.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { isKeyCopy } from "../../shared/key-copy.ts"
import { followPendingLaunch, followProjects, followSpace, hubPage } from "../../shared/session-ui.ts"
import { switcherClosed } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { viewState } from "../../shared/view-state.ts"
import { EdgeSidebar } from "./edge.ts"
import { ProjectsView } from "./projects-view.ts"
import { Projects } from "./projects.ts"
import { followSwitch, listRevealIndex, revealed, SidebarView, sidebarCommand } from "./sidebar.ts"
import Spaces from "./spaces.js"

export default class Sidebar extends View {
  projects: Projects
  spaces: Spaces
  edge: EdgeSidebar
  scroll: ScrollHandle
  revealedAt: number
  listHeight: number
  cx: AsyncContext
  moving = new Set<string>()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.projects = new Projects()
    this.projects.init(cx)
    this.scroll = ScrollHandle.new()
    this.revealedAt = -1
    this.listHeight = 0
    this.cx = cx

    if (!isKeyCopy()) {
      this.spaces = new Spaces()
      this.spaces.init(undefined, cx)

      return
    }

    this.edge = new EdgeSidebar(cx)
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
    if (isKeyCopy()) {
      const state = this.projects.feed.state
      const groups = projectGroups(state)

      followSwitch(groups, this.cx)
      processContextAction(groups, state.sessions, this.cx)
      followPendingLaunch(groups, this.cx)
      followProjects(groups, this.moving, this.cx)
      followSpace()

      return this.edge.watch()
    }

    const frame = this.projects.sync()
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

    const counts = viewState.hubCounts.get()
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
      (height, cx) => this.resized(height, revealIndex, cx),
      (held, cx) => this.projects.watchCtrl(held, cx),
    )
  }

  resized(height: number, revealIndex: number, cx: Context): void {
    if (height === this.listHeight) return

    this.listHeight = height

    if (revealIndex < 0) return

    this.scroll.scroll_to_item(revealIndex)
    cx.notify()
  }
}
