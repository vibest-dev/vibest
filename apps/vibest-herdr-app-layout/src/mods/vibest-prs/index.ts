import { relativeTime } from "@vibest/state/vibest-model"
import { type AsyncContext, type Element, type Task, View } from "gpui-kit"
import { checking, exec } from "herdr"

import { findNode, WORKSPACE } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { panelShows } from "../../shared/panel-tabs.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { projectIssues, SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { GitHub, GitHubNotice } from "./github.ts"
import { pullLinks, type PullList, RetainedOwners } from "./prs-data.ts"
import { pullsView } from "./view.ts"

const REFRESH = 60_000
const visible = () => !checking() && panelShows("prs") && findNode(liveLayout(), WORKSPACE)?.active === "project-view"

class ProjectPulls {
  github = new GitHub(exec)
  lists: PullList[] = []
  retained = new RetainedOwners()
  links = new Map<string, number>()
  expanded = new Set<string>()
  loading = false
  loadedFocus = ""
  updated = 0
  next = 0
  focus = ""
  ended: number | null = null
  notice = ""

  message(now: number): string {
    if (this.loading && this.loadedFocus !== this.focus) return "Loading pull requests…"

    if (this.notice !== "Offline" || !this.updated) return this.notice
    const age = relativeTime(this.updated, now)

    return age === "now" ? "Offline · updated just now" : `Offline · updated ${age} ago`
  }
}

export default class PullRequests extends View {
  cx: AsyncContext
  feed = new SharedVibestState()
  projects = new Map<string, ProjectPulls>()
  active: ProjectPulls | null = null
  timer?: Task

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
  }

  close(): void {
    this.timer?.cancel()
  }

  follow(now: number): ProjectPulls | null {
    if (!visible()) return null
    const place = worktreePlace(this.feed.state)

    if (!place) return null
    const project = this.projects.get(place.project) ?? new ProjectPulls()
    const focus = JSON.stringify([place.key, place.session?.sessionId])
    const ended = place.session?.execution?.endedAt

    if (this.active !== project || project.focus !== focus || (ended != null && project.ended !== ended)) {
      project.next = 0
      project.focus = focus
      this.projects.set(place.project, project)
      this.active = project
    }

    project.ended = ended

    if (project.loading || now < project.next) return project

    this.timer?.cancel()
    project.loading = true
    project.next = now + REFRESH
    this.cx.spawn(async (task) => {
      try {
        project.lists = await project.github.list(place)
        this.cx.spawn(async (history) => {
          if (await project.retained.load(place, project.lists, worktreeOwners).catch(() => false)) history.notify()
        })
        project.loadedFocus = focus
        project.updated = Date.now()
        project.notice = ""
      } catch (error) {
        project.notice = error instanceof GitHubNotice ? error.message : "Unable to read pull requests"

        if (project.notice !== "Offline") project.lists = []
      }

      project.loading = false

      if (this.active !== project) return

      if (project.next > 0)
        this.timer = this.cx.timer.after(Math.max(1, project.next - Date.now()), (tick) => {
          project.next = 0

          if (visible()) tick.notify()
        })
      task.notify()
    })
    this.cx.spawn(async (task) => {
      const issues = await projectIssues(place.projectId, place.environmentId).catch((): null => null)

      if (issues) project.links = pullLinks(issues)
      task.notify()
    })

    return project
  }

  render(): Element {
    const now = Date.now()
    const project = this.follow(now)

    return pullsView(themeColors(), {
      now,
      lists: project?.lists ?? [],
      showCurrent: project?.loadedFocus === project?.focus,
      session: (pull) => project.retained.title(pull),
      links: project?.links ?? new Map(),
      expanded: project?.expanded ?? new Set(),
      notice: project ? project.message(now) : "Select a project to see pull requests",
      refresh: (cx) => {
        if (!project || project.loading) return
        project.next = 0
        cx.notify()
      },
      toggle: (name, cx) => {
        if (!project.expanded.delete(name)) project.expanded.add(name)
        cx.notify()
      },
    })
  }
}
