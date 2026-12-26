import { diffOf, patchRows } from "@vibest/state/changes"
import { githubPull, type PullState } from "@vibest/state/github-pull"
import { visibleDoc, withPullStates } from "@vibest/state/panel-state"
import {
  filtering,
  keepAvailable,
  pullAgents,
  type PullDetail,
  pullGroups,
  type PullList,
  searchedNote,
  toggleFold,
} from "@vibest/state/pulls"
import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, type Task, View } from "gpui-kit"
import { exec, settings } from "herdr"

import { GitHub, GitHubNotice, type GitHubPlace } from "../../shared/github.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { panelOpen, panelShows, readPanel, showPanelFile, updatePanel } from "../../shared/panel-tabs.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { type PullPatch, type PullSection, pullView } from "./pull-view.ts"
import { type FilterMenu, pullListView } from "./view.ts"

const CHILD = "prs"
const REFRESH = 60_000

const NONE = { loaded: 0, total: 0 }

const EMPTY = { open: NONE, merged: NONE, closed: NONE }

class Feed<T> {
  value: T | null = null
  loading = false
  next = 0
  notice = ""

  load(cx: AsyncContext, read: () => Promise<T>, loaded: (value: T | null) => void): void {
    if (this.loading || Date.now() < this.next || !panelShows(CHILD)) return
    this.loading = true
    this.next = Date.now() + REFRESH
    cx.spawn(async (task) => {
      let fresh: T | null = null

      try {
        fresh = await read()
        this.value = fresh
        this.notice = ""
      } catch (error) {
        this.notice = error instanceof GitHubNotice ? error.message : "Unable to read pull requests"
      }

      this.loading = false
      loaded(fresh)
      task.notify()
    })
  }

  refresh(cx: Context): void {
    this.next = 0
    cx.notify()
  }
}

class ProjectPulls {
  readonly list = new Feed<PullList>()
  readonly expanded = new Set<PullState>(["open"])
  readonly states = new Set<string>()
  readonly blockers = new Set<string>()
  readonly agents = new Set<string>()
}

const READING: PullPatch = { reading: true, diff: null }

class PullPage {
  readonly feed = new Feed<PullDetail>()
  section: PullSection = "description"
  patch: PullPatch | null = null
}

const pushed = (detail: PullDetail | null): string =>
  JSON.stringify([detail?.commitCount, detail?.commits.at(-1)?.oid, detail?.additions, detail?.deletions])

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
  searchFolds = new Set<PullState>()
  menu: FilterMenu = ""
  width = Infinity
  timer?: Task

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.search.on("change", (_, changed) => {
      this.searchFolds.clear()
      changed.notify()
    })
    this.search.on("focus", () => setPanelFocus("prs", true))
    this.search.on("blur", () => setPanelFocus("prs", false))
  }

  close(): void {
    this.timer?.cancel()
    this.search.release()
    setPanelFocus("prs", false)
  }

  schedule(): void {
    this.timer?.cancel()
    this.timer = this.cx.timer.after(REFRESH, (tick) => {
      if (panelShows(CHILD)) tick.notify()
    })
  }

  setMenu(menu: FilterMenu, cx: Context): void {
    this.menu = menu
    cx.notify()
  }

  render(): Element {
    const t = themeColors()
    const now = Date.now()
    const place = panelOpen(CHILD) ? worktreePlace(this.feed.state) : null

    if (!place?.github.length)
      return pullListView(t, {
        ...this.listUi(new ProjectPulls(), null, now),
        notice: "Select a GitHub project to see pull requests",
      })

    const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
    const doc = visibleDoc(readPanel())
    const ref = doc?.pull ? githubPull(doc.path) : null

    if (doc?.pull && ref) {
      const page = this.pages.get(doc.path) ?? new PullPage()

      this.pages.set(doc.path, page)
      const before = page.feed.value

      if (page.section === "changes" && page.patch === null)
        this.readPatch(page, github, ref.repository, doc.pull.number)

      page.feed.load(
        this.cx,
        async () => (await this.github.pull(github, ref.repository, doc.pull!.number)).detail,
        (detail) => {
          if (detail) updatePanel(withPullStates(readPanel(), new Map([[detail.url, detail.state]])))

          if (detail && before && pushed(detail) !== pushed(before)) page.patch = null
          this.schedule()
        },
      )

      return pullView(t, {
        now,
        url: doc.path,
        number: doc.pull.number,
        state: doc.pull.state,
        detail: page.feed.value,
        notice: page.feed.notice,
        section: page.section,
        patch: page.patch ?? READING,
        width: this.width,
        resize: (width, cx) => {
          const room = width / Number(settings().zoom ?? 1)

          if (room === this.width) return
          this.width = room
          cx.notify()
        },
        select: (section, cx) => {
          page.section = section
          cx.notify()
        },
        refresh: (cx) => {
          if (page.patch !== READING && page.patch?.diff === null) page.patch = null
          page.feed.refresh(cx)
        },
      })
    }

    const project = this.projects.get(place.project) ?? new ProjectPulls()

    this.projects.set(place.project, project)
    project.list.load(
      this.cx,
      () => this.github.list(github),
      (list) => {
        if (list) {
          keepAvailable(project.agents, pullAgents(list.rows))
          updatePanel(withPullStates(readPanel(), new Map(list.rows.map((row) => [row.url, row.state]))))
        }

        this.schedule()
      },
    )

    return pullListView(t, {
      ...this.listUi(project, project.list.value, now),
      manyRepositories: place.github.length > 1,
      open: (row, keep) =>
        showPanelFile({ path: row.url, on: place.on, pull: { number: row.number, state: row.state } }, keep),
    })
  }

  readPatch(page: PullPage, github: GitHubPlace, repository: string, number: number): void {
    page.patch = READING
    this.cx.spawn(async (task) => {
      const rows = patchRows(await this.github.diff(github, repository, number).catch(() => ""))

      page.patch = { reading: false, diff: rows.length ? diffOf(rows) : null }
      task.notify()
    })
  }

  listUi(project: ProjectPulls, list: PullList | null, now: number) {
    const loaded = list ?? { rows: [], totals: EMPTY }

    const filter = {
      query: this.search.value(),
      states: project.states,
      blockers: project.blockers,
      agents: project.agents,
    }

    return {
      now,
      groups: pullGroups(loaded, filter, { expanded: project.expanded, search: this.searchFolds }),
      total: loaded.rows.length,
      searched: filtering(filter) ? searchedNote(loaded.totals) : "",
      notice: project.list.notice,
      loading: project.list.loading,
      manyRepositories: false,
      search: this.search,
      menu: this.menu,
      states: project.states,
      blockers: project.blockers,
      agents: project.agents,
      agentNames: pullAgents(loaded.rows),
      setMenu: (menu: FilterMenu, cx: Context) => this.setMenu(menu, cx),
      toggleFilter: (kind: "states" | "blockers" | "agents", value: string, cx: Context) => {
        toggle(project[kind], value)
        cx.notify()
      },
      toggleGroup: (state: PullState, cx: Context) => {
        toggleFold({ expanded: project.expanded, search: this.searchFolds }, filter.query.trim() !== "", state)
        cx.notify()
      },
      open: () => {},
    }
  }
}