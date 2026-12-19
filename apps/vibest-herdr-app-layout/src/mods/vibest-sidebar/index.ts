import { MODS_OUTDATED } from "@vibest/view-model/vibest-model"
import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, nextCommand } from "herdr"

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

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.projects = new Projects()
    this.projects.init(cx)
    this.spaces = new Spaces()
    this.spaces.init(undefined, cx)
    this.scroll = ScrollHandle.new()
    this.revealedAt = -1
    this.cx = cx

    if (checking()) return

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

    const list = new SidebarView(theme).render(
      parts.header,
      parts.projectRows,
      parts.links,
      spaceList,
      this.scroll,
      revealIndex,
      (held, cx) => this.projects.watchCtrl(held, cx),
    )

    if (frame.note !== MODS_OUTDATED) return list

    return div()
      .relative()
      .size_full()
      .child(list)
      .child(div().absolute().bottom(8).right(8).child(projectsView.updateMods()))
  }
}
