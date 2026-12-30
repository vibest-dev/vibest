import {
  type Comment,
  commentOnDiff,
  commentPlaceInDiff,
  type LinePlace,
  pullAgent,
  pullDiffLayout,
  type PullFilePatch,
  pullLineAt,
  pullReviewKey,
  unsentComments,
} from "@vibest/state/comments"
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
import { environmentDown, sessionKey, type VibestSession, type VibestState } from "@vibest/state/vibest-model"
import { InputState, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, type Element, type MouseButtonEvent, type Task, View } from "gpui-kit"
import { checking, exec, nextCommand, notify, openOverlay, panes, settings } from "herdr"

import {
  besideLayout,
  isNarrowList,
  LIST_DEFAULT,
  listBounds,
  type PageEdge,
  RecentListOpen,
  WIDE_LIST_ROWS,
} from "../../shared/beside.ts"
import { type CommentsUi, diffLinesUi } from "../../shared/comments-ui.ts"
import type { DiffLines } from "../../shared/diff-view.ts"
import { ASKED, Errands, workerAt } from "../../shared/errands.ts"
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
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { type PullPatch, type PullSection, type PullStep, pullView } from "../../shared/pull-view.ts"
import { ReviewController } from "../../shared/review-controller.ts"
import { sendPullComments } from "../../shared/send-comments.ts"
import { showSession, startWithTask } from "../../shared/session-ui.ts"
import { type Theme, themeColors } from "../../shared/theme-colors.ts"
import { DIALOG_WIDTH } from "../../shared/tokens.ts"
import { sendMessage, SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { memberWorktreePlace, worktreePlace } from "../../shared/worktree-place.ts"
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

interface LoadedPullPatch extends PullPatch {
  readonly files: readonly PullFilePatch[]
}

interface PullCommentsResult {
  readonly comments: CommentsUi | null
  readonly lines: DiffLines | undefined
}

const READING: LoadedPullPatch = { reading: true, diff: null, files: [] }

class PullPage {
  readonly feed = new Feed<PullNow>()
  section: PullSection = "description"
  patch: LoadedPullPatch | null = null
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
  reviews!: ReviewController
  searchFocused = false
  commentFocused = false

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.reviews = new ReviewController(TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }), (on) => {
      this.commentFocused = on
      setPanelFocus("prs", on || this.searchFocused)
    })
    this.search.on("change", (_, changed) => {
      this.searchFolds.clear()
      changed.notify()
    })
    this.search.on("focus", () => {
      this.searchFocused = true
      setPanelFocus("prs", true)
    })
    this.search.on("blur", () => {
      this.searchFocused = false
      setPanelFocus("prs", this.commentFocused)
    })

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
    this.reviews.release()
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

  private placeInFiles(comment: Comment, files: readonly PullFilePatch[], loaded: boolean): LinePlace | null {
    if (comment.anchor.kind !== "line") return null

    const { path, line } = comment.anchor

    if (!loaded) return { kind: "line", group: null, line, row: -1 }

    const file = files.find((each) => each.path === path)

    return file ? commentPlaceInDiff(comment, file.lines) : null
  }

  private flatRowOf(
    comment: Comment,
    files: readonly PullFilePatch[],
  ): { readonly row: number; readonly place: LinePlace } | null {
    if (comment.anchor.kind !== "line") return null

    const { path } = comment.anchor
    const file = files.find((each) => each.path === path)

    if (!file) return null

    const place = commentPlaceInDiff(comment, file.lines)

    return place === null ? null : { row: file.startRow + place.row, place }
  }

  private sendPullComments(
    reviewKey: string,
    page: PullPage,
    detail: PullDetail,
    github: GitHubPlace,
    repository: string,
    agent: VibestSession,
    cx: Context,
  ): void {
    const { chosen } = panelProject(this.feed.state)

    if (!chosen || this.reviews.sending || this.reviews.review.writing !== null) return

    const went = unsentComments(this.reviews.review)

    if (went.length === 0) return

    const fallback = page.patch && !page.patch.reading ? page.patch.files : []

    this.reviews.sending = true
    this.cx.spawn(async (task) => {
      const refused = await sendPullComments(
        { number: detail.number, title: detail.title, head: detail.head },
        went,
        () => this.github.diff(github, repository, detail.number),
        fallback,
        async (message, fresh) => {
          if (fresh !== null) {
            page.patch = {
              reading: false,
              diff: fresh.diff.rows.length > 0 ? fresh.diff : null,
              files: fresh.files,
            }
          }

          await sendMessage(agent.session, message)
          this.reviews.sent(reviewKey, went)
          showSession(agent, chosen.group)
        },
      )

      if (refused !== null) notify({ title: refused, level: "error" })

      this.reviews.sending = false
      task.notify()
    })
    cx.notify()
  }

  private pullComments(
    t: Theme,
    now: number,
    page: PullPage,
    place: Place,
    github: GitHubPlace,
    repository: string,
    url: string,
  ): PullCommentsResult {
    const detail = page.feed.value?.detail ?? null

    if (detail === null) return { comments: null, lines: undefined }

    const state = this.feed.state
    const { chosen, groups, sessions } = panelProject(state)
    const reviewKey = pullReviewKey(url)

    this.reviews.show(reviewKey)
    const branch = page.feed.value?.isCrossRepository ? "" : detail.head
    const worktrees = page.feed.value?.worktrees ?? []
    const tree = branch === "" ? undefined : worktrees.find((each) => each.branch === branch)

    const worker = tree
      ? workerAt(state, { place, worktrees: worktrees.map((each) => each.path), folder: tree.path })
      : null

    const fallbackAgent = chosen ? pullAgent(chosen.group, branch, worker) : null
    const focus = focusedVibestSession(groups, sessions, panes())
    const openSessionKey = focus === null ? null : sessionKey(focus.session.session)
    const loaded = page.patch !== null && !page.patch.reading
    const files = loaded ? page.patch!.files : []

    const comments = this.reviews.ui({
      state,
      sessions: chosen?.group.sessions ?? [],
      fallbackAgent,
      openSessionKey,
      placeOf: (comment) => this.placeInFiles(comment, files, loaded),
      showEditorInBar: true,
      onOpen: (_comment, cx) => {
        page.section = "changes"
        cx.notify()
      },
      onEdit: (id, cx) => {
        page.section = "changes"
        this.reviews.edit(id)
        cx.notify()
      },
      onSend: (agent, cx) => this.sendPullComments(reviewKey, page, detail, github, repository, agent, cx),
      now,
    })

    if (page.section !== "changes" || !loaded || page.patch?.diff === null) {
      return { comments, lines: undefined }
    }

    const rowOf = (comment: Comment) => this.flatRowOf(comment, files)

    const createAt = (index: number): Comment | null => {
      const at = pullLineAt(files, index)

      return at === null ? null : commentOnDiff(at.file.path, at.file.lines, at.lineIndex)
    }

    const lines = diffLinesUi(t, this.reviews.lineMarks(rowOf), (index, cx) => {
      if (this.reviews.pressLine(index, { rowOf, createAt })) cx.notify()
    })

    return { comments, lines }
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

    const { comments, lines } = this.pullComments(t, now, page, place, github, ref.repository, doc.path)

    const width =
      this.width === Infinity && this.pageWidth > 0
        ? edge?.kind === "toggle" && edge.shown
          ? this.pageWidth - listBounds(this.pageWidth, this.listWidth).size
          : this.pageWidth
        : this.width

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
      lines,
      comments,
      width,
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

  private pullTargetPlace(
    fallback: Place | null,
    file: PanelFile,
  ): { readonly place: Place; readonly github: GitHubPlace } | null {
    const envId = file.pull?.environmentId
    const projId = file.pull?.projectId

    if (envId !== undefined && projId !== undefined) {
      const group = panelProject(this.feed.state).chosen?.group
      const exact = group ? memberWorktreePlace(group, envId, projId) : null

      if (exact && exact.github.length > 0) {
        return {
          place: exact,
          github: { on: exact.on, cwd: exact.root, owners: exact.owners, repositories: exact.github },
        }
      }
    }

    if (!fallback?.github.length) return null

    return {
      place: fallback,
      github: { on: fallback.on, cwd: fallback.root, owners: fallback.owners, repositories: fallback.github },
    }
  }

  render(): Element {
    const t = themeColors()
    const now = Date.now()
    const place = panelOpen(CHILD) ? worktreePlace(this.feed.state) : null
    const panel = readPanel()
    const keptDoc = visibleDoc(panel)

    if (keptDoc?.pull) {
      const target = this.pullTargetPlace(place, keptDoc)

      if (target !== null) {
        if (this.errands.someEnded(this.feed.state)) for (const page of this.pages.values()) page.feed.next = 0

        const shown = this.renderPull(t, now, target.place, target.github, keptDoc, null)

        if (shown !== null) return this.wrap(t, shown)
      }
    }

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

    const openTarget = this.pullTargetPlace(place, openPull) ?? { place, github }

    if (isNarrowList(this.pageWidth)) {
      const narrow = this.renderPull(t, now, openTarget.place, openTarget.github, openPull, {
        kind: "back",
        onBack: (cx) => {
          listBackPanel("prs")
          cx.notify()
        },
      })

      return this.wrap(t, narrow ?? makeList(null, false), true)
    }

    const shownList = listShown(panel, "prs")

    const detail = this.renderPull(t, now, openTarget.place, openTarget.github, openPull, {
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
            width: DIALOG_WIDTH,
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
      const raw = await this.github.diff(github, repository, number).catch(() => "")
      const layout = pullDiffLayout(raw)

      page.patch = {
        reading: false,
        diff: layout.diff.rows.length > 0 ? layout.diff : null,
        files: layout.files,
      }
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
