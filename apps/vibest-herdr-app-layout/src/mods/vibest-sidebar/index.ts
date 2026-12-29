import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, nextCommand } from "herdr"

import { processContextAction } from "../../shared/context-menu.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { isKeyCopy } from "../../shared/key-copy.ts"
import { ProjectPage } from "../../shared/project-page.ts"
import { followNavigation, followPendingLaunch, followProjects, followSpace, hubPage } from "../../shared/session-ui.ts"
import { openSwitcher, stepSwitcher, SWITCHER_CLOSED } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { viewState } from "../../shared/view-state.ts"
import { FirstStartFollower } from "./first-start.ts"
import { ProjectsView } from "./projects-view.ts"
import { Projects } from "./projects.ts"
import { listReveal, openPlace, type Reveal, revealed, type SidebarScroll, SidebarView } from "./sidebar.ts"
import Spaces from "./spaces.js"
import { VibestUpdateFollower } from "./vibest-update.ts"

export default class Sidebar extends View {
  projects: Projects
  spaces: Spaces
  firstStart: FirstStartFollower
  vibestUpdate: VibestUpdateFollower
  scroll: SidebarScroll
  revealedKey: string | null
  listHeight: number
  cx: AsyncContext
  moving = new Set<string>()
  page = new ProjectPage()
  switcherOpen = false

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.projects = new Projects()
    this.projects.init(cx)
    this.scroll = { pinned: ScrollHandle.new(), lists: ScrollHandle.new() }
    this.revealedKey = null
    this.listHeight = 0
    this.cx = cx
    this.firstStart = new FirstStartFollower(cx)

    if (!isKeyCopy()) {
      this.spaces = new Spaces()
      this.spaces.init(undefined, cx)

      return
    }

    this.vibestUpdate = new VibestUpdateFollower()

    if (!checking()) viewState.attentionDrafts.set({})

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  command(name: string, cx: Context): void {
    if (name === "switch" || name === "switch-back") {
      const by = name === "switch" ? 1 : -1

      if (this.switcherOpen) stepSwitcher(by)
      else openSwitcher(by)

      this.switcherOpen = true

      return
    }

    if (name.startsWith(SWITCHER_CLOSED)) {
      this.switcherOpen = false
      openPlace(name.slice(SWITCHER_CLOSED.length), projectGroups(this.projects.feed.state), cx)

      return
    }

    if (name === "open-update") {
      this.vibestUpdate.openNow(this.projects.feed.state.note, viewState.vibestdVersion.get())

      return
    }

    this.projects.command(name, cx)
  }

  render(): Element {
    if (isKeyCopy()) {
      const state = this.projects.feed.state
      const groups = projectGroups(state)

      processContextAction(groups, state.sessions, this.cx)
      followPendingLaunch(groups, this.cx)
      followNavigation(groups, state, this.page)
      followProjects(groups, this.moving, this.cx)
      followSpace()

      if (!checking()) {
        this.projects.followAdded(groups)
        this.vibestUpdate.follow(state.note, viewState.vibestdVersion.get())

        if (this.vibestUpdate.active) this.firstStart.suspend()
        else this.firstStart.follow(groups, state)
      }

      return div()
    }

    const frame = this.projects.sync()
    const spaceList = this.spaces.render()

    const reveal = listReveal(frame.rows, frame.linkRows.length, spaceList.activeAt)

    this.revealedKey = revealed(this.scroll, this.revealedKey, reveal)

    const theme = themeColors()
    const projectsView = new ProjectsView(theme, this.projects)

    const counts = viewState.hubCounts.get()
    const page = hubPage()

    const hubRows = [
      projectsView.hubRow("attention", "Attention", page === "attention", counts.attention, true),
      projectsView.hubRow("automation", "Automation", page === "automation", counts.automation, false),
    ]

    return new SidebarView(theme).render(
      hubRows,
      projectsView.list(frame.rows, frame.linkRows, frame.note, frame.connected, frame.noteLeadsToPage),
      spaceList,
      this.scroll,
      (height, cx) => this.resized(height, reveal, cx),
      (held, cx) => this.projects.watchCtrl(held, cx),
      (on) => this.projects.hoverSidebar(on),
    )
  }

  resized(height: number, reveal: Reveal, cx: Context): void {
    if (height === this.listHeight) return

    this.listHeight = height

    if (reveal.index < 0 || reveal.pinned) return

    this.scroll.lists.scroll_to_item(reveal.index)
    cx.notify()
  }
}
