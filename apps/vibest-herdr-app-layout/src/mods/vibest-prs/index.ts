import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, type Task, View } from "gpui-kit"
import { checking, exec } from "herdr"

import { githubPull, type PullState } from "../../shared/github-pull.ts"
import { findNode, WORKSPACE } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { visibleDoc } from "../../shared/panel-state.ts"
import { panelShows, readPanel, showPanelFile } from "../../shared/panel-tabs.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { GitHub, GitHubNotice, type GitHubPlace } from "./github.ts"
import { pullAgents, type PullDetail, pullGroups, type PullRow } from "./prs-data.ts"
import { type PullSection, pullView } from "./pull-view.ts"
import { type FilterMenu, pullListView } from "./view.ts"

const REFRESH = 60_000

const visible = () => !checking() && panelShows("prs") && findNode(liveLayout(), WORKSPACE)?.active === "project-view"

class Feed<T> {
  value: T | null = null
  loading = false
  next = 0
  notice = ""

  load(cx: AsyncContext, read: () => Promise<T>, loaded: () => void): void {
    if (this.loading || Date.now() < this.next) return
    this.loading = true
    this.next = Date.now() + REFRESH
    cx.spawn(async (task) => {
      try {
        this.value = await read()
        this.notice = ""
      } catch (error) {
        this.notice = error instanceof GitHubNotice ? error.message : "Unable to read pull requests"
      }

      this.loading = false
      loaded()
      task.notify()
    })
  }

  refresh(cx: Context): void {
    this.next = 0
    cx.notify()
  }
}

class ProjectPulls {
  readonly list = new Feed<PullRow[]>()
  readonly expanded = new Set<PullState>()
  readonly states = new Set<string>()
  readonly blockers = new Set<string>()
  readonly agents = new Set<string>()
}

class PullPage {
  readonly feed = new Feed<PullDetail>()
  section: PullSection = "description"
}

const toggle = <T>(set: Set<T>, value: T): void => {
  if (!set.delete(value)) set.add(value)
}

export default class PullRequests extends View {
  cx: AsyncContext
  feed = new SharedVibestState()
  github = new GitHub(exec)
  projects = new Map<string, ProjectPulls>()
  pages = new Map<string, PullPage>()
  search = InputState.new({ placeholder: "Search pull requests" })
  menu: FilterMenu = ""
  timer?: Task

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.search.on("change", (_, changed) => changed.notify())
  }

  close(): void {
    this.timer?.cancel()
    this.search.release()
  }

  schedule(): void {
    this.timer?.cancel()
    this.timer = this.cx.timer.after(REFRESH, (tick) => {
      if (visible()) tick.notify()
    })
  }

  setMenu(menu: FilterMenu, cx: Context): void {
    this.menu = menu
    cx.notify()
  }

  render(): Element {
    const t = themeColors()
    const now = Date.now()
    const place = visible() ? worktreePlace(this.feed.state) : null

    if (!place?.github.length)
      return pullListView(t, {
        ...this.listUi(new ProjectPulls(), [], now),
        notice: "Select a GitHub project to see pull requests",
      })

    const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
    const doc = visibleDoc(readPanel())
    const ref = doc?.pull ? githubPull(doc.path) : null

    if (doc?.pull && ref) {
      const page = this.pages.get(doc.path) ?? new PullPage()

      this.pages.set(doc.path, page)
      page.feed.load(
        this.cx,
        () => this.github.detail(github, ref.repository, doc.pull!.number),
        () => this.schedule(),
      )

      return pullView(t, {
        now,
        url: doc.path,
        number: doc.pull.number,
        state: doc.pull.state,
        detail: page.feed.value,
        notice: page.feed.notice,
        section: page.section,
        select: (section, cx) => {
          page.section = section
          cx.notify()
        },
        refresh: (cx) => page.feed.refresh(cx),
      })
    }

    const project = this.projects.get(place.project) ?? new ProjectPulls()

    this.projects.set(place.project, project)
    project.list.load(
      this.cx,
      () => this.github.list(github),
      () => this.schedule(),
    )

    return pullListView(t, {
      ...this.listUi(project, project.list.value ?? [], now),
      manyRepositories: place.github.length > 1,
      open: (row, keep) =>
        showPanelFile({ path: row.url, on: place.on, pull: { number: row.number, state: row.state } }, keep),
    })
  }

  listUi(project: ProjectPulls, rows: readonly PullRow[], now: number) {
    const filter = {
      query: this.search.value(),
      states: project.states,
      blockers: project.blockers,
      agents: project.agents,
    }

    return {
      now,
      groups: pullGroups(rows, filter, project.expanded),
      total: rows.length,
      notice: project.list.notice,
      loading: project.list.loading,
      manyRepositories: false,
      search: this.search,
      menu: this.menu,
      states: project.states,
      blockers: project.blockers,
      agents: project.agents,
      agentNames: pullAgents(rows),
      setMenu: (menu: FilterMenu, cx: Context) => this.setMenu(menu, cx),
      toggleFilter: (kind: "states" | "blockers" | "agents", value: string, cx: Context) => {
        toggle(project[kind], value)
        cx.notify()
      },
      toggleGroup: (state: PullState, cx: Context) => {
        toggle(project.expanded, state)
        cx.notify()
      },
      open: () => {},
    }
  }
}
