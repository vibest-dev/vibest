import { diffOf, patchRows } from "@vibest/state/changes"
import { type Act, type Errand, isFollowed, LOOKS, type PullNext } from "@vibest/state/finish"
import { githubPull, type PullState } from "@vibest/state/github-pull"
import type { PanelFile } from "@vibest/state/panel-file"
import { listOpen, listShown, visibleDoc, withPullStates } from "@vibest/state/panel-state"
import {
  filtering,
  keepAvailable,
  NO_PULLS,
  pullAgents,
  type PullDetail,
  pullGroups,
  type PullList,
  searchedNote,
  toggleFold,
} from "@vibest/state/pulls"
import { pullTask } from "@vibest/state/start"
import { environmentDown, type VibestState } from "@vibest/state/vibest-model"
import { InputState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, type Element, type MouseButtonEvent, type Task, View } from "gpui-kit"
import { checking, exec, nextCommand, openOverlay, settings } from "herdr"

import {
  besideLayout,
  isNarrowList,
  LIST_DEFAULT,
  listBounds,
  type PageEdge,
  RecentListOpen,
  WIDE_LIST_ROWS,
} from "../../shared/beside.ts"
import { ASKED, Errands } from "../../shared/errands.ts"
import { GitHub, GitHubNotice, type GitHubPlace, type PullNow } from "../../shared/github.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import {
  listBackPanel,
  panelOpen,
  panelShows,
  readPanel,
  setPanel,
  showPanelFile,
  toggleListPanel,
} from "../../shared/panel-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { startWithTask } from "../../shared/session-ui.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { type PullPatch, type PullSection, type PullStep, pullView } from "./pull-view.ts"
import { type FilterMenu, type PullListUi, pullListView } from "./view.ts"

const folderUnavailable = (state: VibestState): string => {
  const id = panelProject(state).member?.environmentId
  const invited = state.environments.find((each) => each.environmentId === id && each.target.type === "iroh")

  return (
    (id && environmentDown(state, id)) ||
    (invited ? `Files are read over SSH; ${invited.name} has none` : "Folder unavailable")
  )
}

const CHILD = "prs"
const REFRESH = 60_000
const SOON = 3000

class Feed<T> {
  value: T | null = null
  loading = false
  next = 0
  notice = ""

  load(cx: AsyncContext, read: (show: (value: T) => void) => Promise<T>, loaded: (value: T | null) => void): void {
    if (this.loading || Date.now() < this.next || !panelShows(CHILD)) return
    this.loading = true
    this.next = Date.now() + REFRESH
    cx.spawn(async (task) => {
      let fresh: T | null = null

      try {
        fresh = await read((value) => {
          this.value = value
          task.notify()
        })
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
    this.notice = ""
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
  readonly feed = new Feed<PullNow>()
  section: PullSection = "description"
  patch: PullPatch | null = null
  acting = false
  refused: string | null = null
}

type Place = NonNullable<ReturnType<typeof worktreePlace>>

const waits = (now: PullNow | null): boolean => now?.next?.kind === "wait" && now.next.why === LOOKS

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
  pageWidth = 0
  listWidth = LIST_DEFAULT
  timer?: Task
  errands = new Errands()
  recentOpen = new RecentListOpen()
  merge: (() => void) | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.search.on("change", (_, changed) => {
      this.searchFolds.clear()
      changed.notify()
    })
    this.search.on("focus", () => setPanelFocus("prs", true))
    this.search.on("blur", () => setPanelFocus("prs", false))

    if (checking()) return

    cx.spawn(async (task) => {
      for (;;) {
        if ((await nextCommand()) === "confirm-merge") {
          this.merge?.()
          this.merge = null
          task.notify()
        }
      }
    })
  }

  close(): void {
    this.timer?.cancel()
    this.search.release()
    setPanelFocus("prs", false)
  }

  schedule(after = REFRESH): void {
    this.timer?.cancel()
    this.timer = this.cx.timer.after(after, (tick) => {
      if (panelShows(CHILD)) tick.notify()
    })
  }

  setMenu(menu: FilterMenu, cx: Context): void {
    this.menu = menu
    cx.notify()
  }

  private renderPull(
    t: Theme,
    now: number,
    place: Place,
    github: GitHubPlace,
    doc: PanelFile,
    edge: PageEdge | null,
  ): Element | null {
    const ref = doc.pull ? githubPull(doc.path) : null

    if (!doc.pull || !ref) return null

    const page = this.pages.get(doc.path) ?? new PullPage()

    this.pages.set(doc.path, page)
    const before = page.feed.value

    if (page.section === "changes" && page.patch === null) this.readPatch(page, github, ref.repository, doc.pull.number)

    page.feed.load(
      this.cx,
      () => this.github.pull(github, ref.repository, doc.pull!.number),
      (fresh) => {
        if (fresh) this.took(page, before, fresh)

        if (waits(page.feed.value)) page.feed.next = Date.now() + SOON
        this.schedule(waits(page.feed.value) ? SOON : REFRESH)
      },
    )

    return pullView(t, {
      now,
      url: doc.path,
      number: doc.pull.number,
      state: doc.pull.state,
      detail: page.feed.value?.detail ?? null,
      step: this.step(page, place, github, ref.repository),
      follow: this.follow(page, place),
      refused: page.refused,
      startAgent: () => this.startAgent(page, place),
      notice: page.feed.notice,
      section: page.section,
      patch: page.patch ?? READING,
      width: this.width,
      edge,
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

  private onMouseDown(activeList: boolean, e: MouseButtonEvent, cx: Context): void {
    const kept = this.recentOpen.take(activeList ? "prs" : null, e.position)

    if (kept !== null) {
      showPanelFile(kept, true)
      cx.notify()

      return
    }

    this.recentOpen.notePress(e.position)
  }

  private wrap(t: Theme, content: Element, activeList = false): Element {
    return v_flex()
      .id("prs")
      .size_full()
      .min_h(0)
      .on_mouse_down("left", (e, cx) => this.onMouseDown(activeList, e, cx))
      .on_size_change((size, cx) => {
        const room = size.width / Number(settings().zoom ?? 1)

        if (room === this.pageWidth) return
        this.pageWidth = room
        cx.notify()
      })
      .child(content)
  }

  render(): Element {
    const t = themeColors()
    const now = Date.now()
    const place = panelOpen(CHILD) ? worktreePlace(this.feed.state) : null

    if (!place?.github.length)
      return this.wrap(
        t,
        pullListView(t, {
          ...this.listUi(new ProjectPulls(), null, now),
          notice: place
            ? "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests."
            : folderUnavailable(this.feed.state),
          refresh: null,
        }),
      )

    if (this.errands.someEnded(this.feed.state)) for (const page of this.pages.values()) page.feed.next = 0

    const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
    const panel = readPanel()
    const keptDoc = visibleDoc(panel)

    if (keptDoc?.pull) {
      const shown = this.renderPull(t, now, place, github, keptDoc, null)

      if (shown !== null) return this.wrap(t, shown)
    }

    const project = this.projects.get(place.project) ?? new ProjectPulls()

    this.projects.set(place.project, project)
    project.list.load(
      this.cx,
      (show) =>
        this.github.list(github, project.list.value ?? NO_PULLS, (list, answered) => {
          setPanel(withPullStates(readPanel(), new Map(answered.map((row) => [row.url, row.state]))))
          show(list)
        }),
      (list) => {
        if (list) keepAvailable(project.agents, pullAgents(list.rows))

        this.schedule()
      },
    )

    const openPull = listOpen(panel, "prs")

    const makeList = (selectedUrl: string | null, compact: boolean) =>
      pullListView(t, {
        ...this.listUi(project, project.list.value, now),
        manyRepositories: place.github.length > 1,
        selectedUrl,
        compact,
        refresh: (cx) => project.list.refresh(cx),
        open: (row, keep) => {
          const file: PanelFile = { path: row.url, on: place.on, pull: { number: row.number, state: row.state } }

          if (keep) this.recentOpen.clear()
          else this.recentOpen.record("prs", file)

          showPanelFile(file, keep)
        },
      })

    if (!openPull?.pull) return this.wrap(t, makeList(null, false), true)

    if (isNarrowList(this.pageWidth)) {
      const narrow = this.renderPull(t, now, place, github, openPull, {
        kind: "back",
        onBack: (cx) => {
          listBackPanel("prs")
          cx.notify()
        },
      })

      return this.wrap(t, narrow ?? makeList(null, false), true)
    }

    const shownList = listShown(panel, "prs")

    const detail = this.renderPull(t, now, place, github, openPull, {
      kind: "toggle",
      shown: shownList,
      onToggle: (cx) => {
        toggleListPanel("prs")
        cx.notify()
      },
    })

    if (detail === null) return this.wrap(t, makeList(null, false), true)

    const compact = listBounds(this.pageWidth, this.listWidth).size < WIDE_LIST_ROWS
    const side = shownList ? makeList(openPull.path, compact) : null

    return this.wrap(
      t,
      besideLayout("prs-beside", detail, side, this.pageWidth, this.listWidth, (width, cx) => {
        this.listWidth = width
        cx.notify()
      }),
      true,
    )
  }

  took(page: PullPage, before: PullNow | null, now: PullNow): void {
    setPanel(withPullStates(readPanel(), new Map([[now.detail.url, now.detail.state]])))

    if (before && pushed(now.detail) !== pushed(before.detail)) page.patch = null

    if (JSON.stringify(now.next) !== JSON.stringify(before?.next)) page.refused = null
  }

  startAgent(page: PullPage, place: Place): void {
    const { chosen } = panelProject(this.feed.state)
    const detail = page.feed.value?.detail

    if (chosen && detail)
      startWithTask(chosen.group, pullTask(detail.number, detail.title, detail.head), place.environmentId)
  }

  ask(errand: Errand, page: PullPage, place: Place): void {
    const worktrees = page.feed.value?.worktrees ?? []
    const tree = errand.branch === null ? undefined : worktrees.find((each) => each.branch === errand.branch)
    const folders = worktrees.map((each) => each.path)

    this.errands.ask(errand, this.feed.state, { place, worktrees: folders, folder: tree?.path ?? null }, this.cx)
  }

  errandStep(errand: Errand, page: PullPage, place: Place): PullStep {
    if (this.errands.isUnderWay(errand)) return { label: ASKED }

    return {
      label: errand.label,
      press: (cx) => {
        this.ask(errand, page, place)
        cx.notify()
      },
    }
  }

  step(page: PullPage, place: Place, github: GitHubPlace, repository: string): PullStep | null {
    const next: PullNext | null = page.feed.value?.next ?? null

    if (next === null) return null

    if (next.kind === "wait") return { label: next.why, note: true }

    if (next.kind === "ask") return this.errandStep(next.errand, page, place)

    const { act } = next

    if (page.acting) return { label: act.doing }

    return {
      label: act.label,
      press: (cx) => {
        const go = () => this.act(page, github, repository, act)

        if (act.question === null) go()
        else {
          this.merge = go
          openOverlay({
            mod: "confirm",
            kind: "dialog",
            width: 420,
            height: 185,
            props: { ...act.question, command: { name: "vibest-prs.confirm-merge" } },
          })
        }

        cx.notify()
      },
    }
  }

  follow(page: PullPage, place: Place): PullStep | null {
    const errand = page.feed.value?.follow

    if (!errand) return null

    return isFollowed(page.feed.value!.detail.url, viewState.hub.get()?.automations ?? [])
      ? { label: "Followed until merged", note: true }
      : this.errandStep(errand, page, place)
  }

  act(page: PullPage, github: GitHubPlace, repository: string, act: Act): void {
    const before = page.feed.value

    if (page.acting || before === null) return

    page.acting = true
    page.refused = null
    this.cx.spawn(async (task) => {
      try {
        await this.github.act(github, act.mutation)

        for (const project of this.projects.values()) project.list.next = 0

        const now = await this.github.pull(github, repository, before.detail.number).catch((): null => null)

        page.feed.next = now === null || waits(now) ? 0 : Date.now() + REFRESH

        if (now) {
          page.feed.value = now
          this.took(page, before, now)
        }
      } catch (error) {
        page.refused = `${act.failed}: ${error instanceof GitHubNotice ? error.message : String(error)}`
      }

      page.acting = false
      task.notify()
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

  listUi(project: ProjectPulls, list: PullList | null, now: number): Omit<PullListUi, "refresh"> {
    const loaded = list ?? NO_PULLS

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
      selectedUrl: null,
      compact: false,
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
