import {
  diffOf,
  diffRows,
  type FileGroup,
  fileGroups,
  filesToCommit,
  type GroupKind,
  newFileLines,
  nextTarget,
  type RepositoryBranches,
  repositoryOptions,
  type Selection,
  shownBranch,
  shownLines,
  type Target,
} from "@vibest/state/changes"
import {
  type Comment,
  diffVersions,
  type FileDiff,
  newFileVersion,
  reviewed,
  reviewKey,
  type Seen,
  unsentComments,
} from "@vibest/state/comments"
import { baseName, type BranchPull, type ChangesNext, changesNext } from "@vibest/state/finish"
import { BASE_REFS, compareBase } from "@vibest/state/git-refs"
import { githubRepositories } from "@vibest/state/github-pull"
import { branchTask } from "@vibest/state/start"
import { sessionKey, type VibestSession } from "@vibest/state/vibest-model"
import { type OwnerSession, parseWorktrees, type Place } from "@vibest/state/worktrees"
import { TextareaState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, exec, type FolderWatch, notify, panes, readTextFile, watchFolder } from "herdr"

import { applyChangesSignal, type ChangesTarget, resolveChangesPlace } from "../../shared/changes-target.ts"
import { type CommentsUi, diffLinesUi } from "../../shared/comments-ui.ts"
import { ASKED, type ErrandPlace, Errands, workerAt } from "../../shared/errands.ts"
import { commitRange, git, readChanged } from "../../shared/git-read.ts"
import { GitHub, type GitHubPlace } from "../../shared/github.ts"
import { LATE_MS } from "../../shared/page-turn.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { panelShows, readPanel, showPanelPull, takeChangesTarget, updatePanel } from "../../shared/panel-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { RowList } from "../../shared/row-list.ts"
import { showSession, startWithTask } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { requestProjectsRefresh, sendMessage, SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { Commenting, seenIn } from "./commenting.ts"
import { commitRefusal } from "./commit.ts"
import { ListFold, listRoom } from "./list-room.ts"
import {
  type ChangeRow,
  changeRowKey,
  changeRows,
  type DiffPage,
  type FileRow,
  keptFile,
  type RowText,
  rowText,
} from "./rows.ts"
import { sendRefusal } from "./send-comments.ts"
import { changesView } from "./view.ts"

const CHILD = "changes"
const REFRESH_MS = 10_000
const TICK_MS = 1000
const WATCH_MS = 2000
const PULL_MS = 60_000
const MESSAGE_ROWS = 8

const PATCH = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--full-index",
  "--no-renames",
  "--src-prefix=a/",
  "--dst-prefix=b/",
]

interface Watched {
  readonly path: string
  pending: FolderWatch | null
}

interface Where {
  readonly path: string
  readonly on: string | null
}

interface Shown extends Where {
  readonly key: string
  readonly commits: readonly [string, string] | null
  readonly unpushed: boolean
}

interface Asked {
  readonly key: string
  at: number
  answered: boolean
  failed: boolean
  pull: BranchPull | null
}

const selection = ({ kind, file }: FileRow): Selection => ({ group: kind, path: file.path })

export default class Changes extends View {
  cx: AsyncContext
  feed: SharedVibestState
  target: Target | null = null
  picks = new Map<string, string>()
  requested = new Map<string, ChangesTarget>()
  pickerOpen = false
  fold = new ListFold()
  history: { key: string; project: string; owners: readonly OwnerSession[] } | null = null
  lists: RepositoryBranches[] = []
  shown: Shown | null = null
  groups: FileGroup[] = []
  rows: readonly ChangeRow[] = []
  rowList: RowList<ChangeRow>
  writing = false
  open: FileRow | null = null
  base: string | null = null
  page: DiffPage | null = null
  late = false
  commenting: Commenting
  folded = new Set<GroupKind>()
  loading = false
  error: string | null = null
  at = 0
  touched = false
  watched: Watched | null = null
  message: TextareaState
  committing = false
  refused: string | null = null
  github = new GitHub(exec)
  asked: Asked | null = null
  checkedRemote: string | null = null
  errands = new Errands()

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.rowList = new RowList(cx.focus_handle(), changeRowKey)
    this.feed = new SharedVibestState()
    this.message = TextareaState.new({ placeholder: "Commit message", rows: 1 })
    this.message.set_auto_grow(1, MESSAGE_ROWS)
    this.message.on("change", (_e, changed) => changed.notify())
    this.message.on("submit", (e, submitted) => {
      if (!e.shift) this.commit(submitted)
    })
    this.message.on("focus", () => this.typing(true))
    this.message.on("blur", () => this.typing(false))
    this.commenting = new Commenting(TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }), (on) =>
      this.typing(on),
    )

    if (checking()) return

    cx.timer.every(TICK_MS, (tick) => {
      if (this.target !== null && panelShows(CHILD) && !this.loading && this.due()) tick.notify()
    })
  }

  typing(on: boolean): void {
    this.writing = on
    setPanelFocus(CHILD, on || this.rowList.focused)
  }

  close(): void {
    this.unwatch()
    this.message.release()
    this.commenting.release()
    this.rowList.close()
    setPanelFocus(CHILD, false)
  }

  due(): boolean {
    return this.at === 0 || Date.now() - this.at > (this.touched ? WATCH_MS : REFRESH_MS)
  }

  follow(place: Place | null): void {
    const before = this.target
    const owners = new Set(before?.place.owners.map((o) => o.directory))
    const next = nextTarget(before, place, this.picks)

    this.target = next

    if (next !== null && next === before) {
      if (next.place.owners.some((o) => !owners.has(o.directory))) this.at = 0

      return
    }

    this.unwatch()
    this.lists = []
    this.shown = null
    this.commenting.show(null)
    this.setGroups([])
    this.open = null
    this.show(null)
    this.loading = false
    this.error = null
    this.refused = null
    this.at = 0
    this.checkedRemote = null
  }

  setGroups(groups: FileGroup[]): void {
    this.groups = groups
    this.rows = changeRows(groups, this.folded)
  }

  refresh(): void {
    const target = this.target

    if (target === null || this.loading) return

    this.loading = true
    this.at = Date.now()
    this.touched = false

    this.cx.spawn(async (task) => {
      try {
        const { place, picked } = target

        const lists = await Promise.all(
          place.repositories.map(async ({ path, label }) => {
            const [porcelain, heads] = await Promise.all([
              git(path, place.on, ["worktree", "list", "--porcelain"]),
              git(path, place.on, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]),
            ])

            return { path, label, worktrees: parseWorktrees(porcelain), branches: heads.split("\n").filter(Boolean) }
          }),
        )

        const branch = shownBranch(
          lists.flatMap((list) => repositoryOptions(list, [])),
          place.wanted,
          picked,
        )

        if (branch === null) throw new Error("no worktree")

        const where = { path: branch.path, on: place.on }

        const base = compareBase(
          await git(branch.path, place.on, ["for-each-ref", "--format=%(refname)%09%(symref)", ...BASE_REFS]),
        )

        const commits = base === null ? null : await commitRange(where.path, where.on, base, branch.ref ?? "HEAD")
        const working = branch.ref === null

        const [staged, unstaged, committed, unpushed] = await Promise.all([
          working ? readChanged(where.path, where.on, ["--cached"], false) : [],
          working ? readChanged(where.path, where.on, [], true) : [],
          commits === null ? [] : readChanged(where.path, where.on, commits.range, false),
          working && commits !== null
            ? git(where.path, where.on, ["rev-list", "--count", "HEAD", "--not", "--remotes"])
            : "0",
        ])

        const groups = fileGroups(
          staged,
          unstaged,
          commits === null || base === null ? null : { count: commits.count, base, files: committed },
        )

        const shown = { key: branch.key, ...where, commits: commits?.range ?? null, unpushed: unpushed.trim() !== "0" }

        const judged = seenIn(reviewKey(place.environmentId, lists, branch.key)).filter(
          ({ file }) => working || file.group === "commits",
        )

        const now = await this.versions(shown, groups, judged)

        if (this.target !== target) return

        this.lists = lists
        this.shown = shown
        this.commenting.show(this.reviewKey())
        this.commenting.followSeen(judged, now)
        this.commenting.forgetSentGone(
          new Set(groups.flatMap((group) => group.files.map((file) => file.path))),
          working,
        )
        this.setGroups(groups)
        this.base = base

        const here = this.worktree()

        if (
          here !== null &&
          base?.startsWith("origin/") &&
          this.remote(here.place, here.path) === null &&
          this.checkedRemote !== here.path
        ) {
          this.checkedRemote = here.path
          requestProjectsRefresh(here.place.environmentId)
        }

        this.findPull()
        this.open = keptFile(this.groups, this.open)

        if (this.open === null) this.show(null)
        else await this.load(this.open, target)

        this.error = null
        this.watch(branch.path, place.on)
      } catch {
        if (this.target === target) this.error = "Can't read this branch's changes"
      } finally {
        if (this.target === target) this.loading = false
        task.notify()
      }
    })
  }

  readDiff({ path, on, commits }: Shown, group: GroupKind, files: readonly string[]): Promise<string> {
    const byGroup: Readonly<Record<GroupKind, readonly string[]>> = {
      staged: ["--cached"],
      unstaged: [],
      commits: commits ?? [],
    }

    return git(path, on, ["-c", "core.quotepath=false", "diff", ...byGroup[group], ...PATCH, "--", ...files])
  }

  readText(shown: Shown, row: FileRow): Promise<RowText> {
    const { path, on } = shown

    return rowText(row, {
      file: () => readTextFile(`${path}/${row.file.path}`, { on }),
      hash: () => git(path, on, ["hash-object", "--", row.file.path]),
      diff: () => this.readDiff(shown, row.kind, [row.file.path]),
    })
  }

  async versions(shown: Shown, groups: readonly FileGroup[], seen: readonly Seen[]): Promise<Seen[]> {
    const paths = new Set(seen.map(({ file }) => file.path))

    const read = groups.map(async ({ kind, files }) => {
      const asked = files.filter((file) => paths.has(file.path))
      const fresh = asked.filter((file) => file.fresh).map((file) => file.path)
      const changed = asked.filter((file) => !file.fresh).map((file) => file.path)

      const [hashes, diff] = await Promise.all([
        fresh.length === 0 ? "" : git(shown.path, shown.on, ["hash-object", "--", ...fresh]),
        changed.length === 0 ? "" : this.readDiff(shown, kind, changed),
      ])

      const lines = hashes.split("\n")

      return [
        ...fresh.flatMap((path, i) => {
          const hash = lines[i]?.trim() ?? ""

          return hash === "" ? [] : [{ file: { group: kind, path }, version: newFileVersion(hash) }]
        }),
        ...diffVersions(diff, kind, changed),
      ]
    })

    return (await Promise.all(read)).flat()
  }

  fileDiffs(shown: Shown, path: string): Promise<FileDiff[]> {
    const rows = this.groups.flatMap(({ kind, files }) =>
      files.filter((file) => file.path === path).map((file) => ({ kind, file })),
    )

    return Promise.all(rows.map(async (row) => ({ group: row.kind, lines: (await this.readText(shown, row)).lines })))
  }

  async load(open: FileRow, target: Target): Promise<void> {
    if (this.shown === null) return

    const text = await this.readText(this.shown, open).catch((error): RowText => {
      if (open.file.fresh) return { lines: shownLines(newFileLines(null)), version: null }

      throw error
    })

    if (this.target === target && this.open === open) this.show(open, text)
  }

  watch(path: string, on: string | null): void {
    if (on !== null || this.watched?.path === path) return

    this.unwatch()

    const watched: Watched = { path, pending: null }

    this.watched = watched

    this.cx.spawn(async () => {
      try {
        while (this.watched === watched) {
          watched.pending = watchFolder(path)
          const changed = await watched.pending

          if (changed.length > 0) this.touched = true
        }
      } catch {
        if (this.watched === watched) this.watched = null
      }
    })
  }

  unwatch(): void {
    this.watched?.pending?.cancel()
    this.watched = null
  }

  show(row: FileRow | null, { lines, version }: RowText = { lines: [], version: null }): void {
    this.late = false
    this.page = row && { row, diff: diffOf(diffRows(lines)), version }
    this.commenting.look(row && { file: selection(row), lines })
  }

  toggleSeen(cx: Context): void {
    const { page } = this

    if (page === null || page.version === null) return

    this.commenting.toggleSeen(selection(page.row), page.version)
    cx.notify()
  }

  loadOwners(place: Place): void {
    const detached = this.lists.flatMap(({ worktrees }) =>
      worktrees.filter((w) => w.branch === null).map((w) => w.path),
    )

    const key = JSON.stringify([place.project, ...detached])

    if (detached.length === 0 || this.history?.key === key) return
    this.history = { project: place.project, key, owners: [] }
    this.cx.spawn(async (task) => {
      const owners = await worktreeOwners(place.projectId, place.environmentId).catch((): OwnerSession[] => [])

      if (this.history?.key === key) this.history.owners = owners
      task.notify()
    })
  }

  startAgent(branch: string, cx: Context): void {
    const place = this.target?.place
    const { chosen } = panelProject(this.feed.state)

    if (!place || !chosen) return

    this.pickerOpen = false
    startWithTask(chosen.group, branchTask(branch), place.environmentId)
    cx.notify()
  }

  pickBranch(key: string, cx: Context): void {
    const target = this.target

    this.pickerOpen = false

    if (target !== null) this.picks.set(target.place.project, key)

    cx.notify()
  }

  pickFile(open: FileRow, cx: Context): void {
    const target = this.target

    if (target === null || (this.open !== null && changeRowKey(this.open) === changeRowKey(open))) return

    this.open = open
    this.cx.timer.after(LATE_MS, (later) => {
      if (this.open !== open || this.page?.row === open) return

      this.late = true
      later.notify()
    })
    this.cx.spawn(async (task) => {
      await this.load(open, target).catch(() => {
        if (this.target === target && this.open === open)
          this.show(open, { lines: ["Cannot preview this diff (too large or unreadable)"], version: null })
      })
      task.notify()
    })

    cx.notify()
  }

  readAgain(): void {
    this.at = 0

    if (this.asked !== null) this.asked.at = 0
  }

  worktree() {
    const { target, shown } = this

    if (target === null || shown === null) return null

    for (const list of this.lists) {
      const tree = list.worktrees.find((each) => each.path === shown.key)

      if (tree) return { place: target.place, shown, tree, path: list.path }
    }

    return null
  }

  remote({ projectId, environmentId }: Place, path: string): { readonly github: string | null } | null {
    const project = this.feed.state.projects.find(
      (each) => each.environmentId === environmentId && each.project.projectId === projectId,
    )

    const repository = project?.project.repositories.find((each) => each.path === path)

    return repository?.identity ? { github: githubRepositories([repository])[0]?.name ?? null } : null
  }

  pullPlace() {
    const here = this.worktree()
    const github = here && this.remote(here.place, here.path)?.github
    const branch = here?.tree.branch

    if (!here || !github || !branch || (this.base !== null && baseName(this.base) === branch)) return null

    return {
      key: JSON.stringify([here.place.on, here.path, branch]),
      on: here.place.on,
      cwd: here.path,
      github,
      branch,
    }
  }

  findPull(): void {
    if (!panelShows(CHILD)) return

    const where = this.pullPlace()

    if (where === null) return

    if (this.asked?.key !== where.key)
      this.asked = { key: where.key, at: 0, answered: false, failed: false, pull: null }

    const asked = this.asked

    if (Date.now() - asked.at < PULL_MS) return

    asked.at = Date.now()
    this.cx.spawn(async (task) => {
      try {
        const place: GitHubPlace = { on: where.on, cwd: where.cwd, owners: [], repositories: [] }

        asked.pull = await this.github.branchPull(place, where.github, where.branch)
        asked.failed = false
      } catch {
        asked.failed = true
      }

      asked.answered = true
      task.notify()
    })
  }

  next(): ChangesNext | null {
    const here = this.worktree()
    const remote = here && this.remote(here.place, here.path)

    if (!here || !remote) return null

    const where = this.pullPlace()
    const asked = where === null ? null : this.asked

    if (where !== null && (asked?.key !== where.key || !asked.answered)) return null

    return changesNext({
      machine: here.place.environmentId,
      folder: here.tree.path,
      hasOthers: this.lists.length > 1,
      branch: here.tree.branch,
      tip: here.tree.head,
      base: this.base,
      hasChanges: this.groups.some((group) => group.kind !== "commits"),
      hasCommits: this.groups.some((group) => group.kind === "commits"),
      unpushed: here.shown.unpushed,
      canOpen: remote.github !== null && !asked?.failed,
      pull: asked?.pull ?? null,
    })
  }

  activePlace() {
    const { chosen } = panelProject(this.feed.state)

    return resolveChangesPlace(this.feed.state, chosen?.group ?? null, this.requested, () =>
      worktreePlace(this.feed.state),
    )
  }

  goOn(cx: Context): void {
    const next = this.next()
    const place = this.activePlace()

    if (next === null || place === null) return

    if (next.kind === "show") showPanelPull(next.pull.url, place.on)
    else this.errands.ask(next.errand, this.feed.state, this.errandPlace(place), this.cx)

    cx.notify()
  }

  errandPlace(place: ErrandPlace["place"]): ErrandPlace {
    return {
      place,
      worktrees: this.lists.flatMap((list) => list.worktrees.map((tree) => tree.path)),
      folder: this.worktree()?.tree.path ?? null,
    }
  }

  reviewKey(): string | null {
    const { target, shown } = this

    return target && shown && reviewKey(target.place.environmentId, this.lists, shown.key)
  }

  worker(): VibestSession | null {
    const place = this.activePlace()

    return place && workerAt(this.feed.state, this.errandPlace(place))
  }

  openCommentFile(comment: Comment, cx: Context): void {
    if (comment.anchor.kind !== "line" || comment.anchor.group === null) return

    const row = keptFile(this.groups, { kind: comment.anchor.group, file: { path: comment.anchor.path } })

    if (row?.file.path === comment.anchor.path) this.pickFile(row, cx)
  }

  commentsUi(): CommentsUi {
    const state = this.feed.state
    const { chosen, groups, sessions } = panelProject(state)
    const worker = this.worker()
    const focus = focusedVibestSession(groups, sessions, panes())
    const openSession = focus !== null && chosen !== null && focus.group.key === chosen.group.key ? focus.session : null
    const openSessionKey = focus === null ? null : sessionKey(focus.session.session)

    return this.commenting.ui({
      state,
      sessions: chosen?.group.sessions ?? [],
      fallbackAgent: worker ?? openSession,
      openSessionKey,
      placeOf: (comment) => this.commenting.place(comment).place,
      onOpen: (comment, cx) => {
        this.openCommentFile(comment, cx)
        cx.notify()
      },
      onEdit: (id, cx) => {
        const found = this.commenting.review.comments.find((each) => each.id === id)

        if (found) this.openCommentFile(found, cx)
        this.commenting.edit(id)
        cx.notify()
      },
      onSend: (agent, cx) => this.sendComments(agent, cx),
    })
  }

  sendComments(agent: VibestSession, cx: Context): void {
    const { commenting, shown } = this
    const key = this.reviewKey()
    const { chosen } = panelProject(this.feed.state)

    if (shown === null || key === null || chosen === null || commenting.sending || commenting.review.writing !== null) {
      return
    }

    const went = unsentComments(commenting.review)

    if (went.length === 0) return

    const { name } = reviewed(this.lists, shown.key)

    commenting.sending = true
    this.cx.spawn(async (task) => {
      const refused = await sendRefusal(
        name,
        shown.path,
        went,
        (path) => this.fileDiffs(shown, path),
        async (message) => {
          await sendMessage(agent.session, message)
          commenting.sent(key, went)
          showSession(agent, chosen.group)
        },
      )

      if (refused !== null) notify({ title: refused, level: "error" })

      commenting.sending = false
      task.notify()
    })
    cx.notify()
  }

  nextButton(): { readonly label: string; readonly disabled: boolean } | null {
    const next = this.next()

    if (next === null) return null

    if (next.kind === "show") return { label: `Pull request #${next.pull.number}`, disabled: false }

    const disabled = this.errands.isUnderWay(next.errand)

    return { label: disabled ? ASKED : next.errand.label, disabled }
  }

  commit(cx: Context): void {
    const { shown, groups } = this
    const files = filesToCommit(groups)
    const message = this.message.value()

    if (shown === null || files === null || this.committing || message.trim() === "") return

    const conflicted = groups.some((group) => group.files.some((file) => file.status === "U"))

    this.committing = true
    this.refused = null
    this.cx.spawn(async (task) => {
      const refused = await commitRefusal(exec, shown, !files.staged && !conflicted, message.trim()).catch(String)

      this.committing = false
      this.readAgain()

      if (refused === null) {
        if (this.message.value() === message) this.message.set_value("")
        notify({ title: "Committed", level: "success" })
      } else if (this.shown?.path === shown.path) this.refused = refused

      task.notify()
    })
    cx.notify()
  }

  render(): Element {
    if (!checking()) {
      const { chosen } = panelProject(this.feed.state)
      const signal = panelShows(CHILD) ? takeChangesTarget() : null

      applyChangesSignal(this.requested, chosen?.group.key ?? null, signal)

      const place = this.activePlace()

      if (signal !== null && place !== null) this.picks.delete(place.project)

      this.follow(place)
      setPanelFocus(CHILD, this.rowList.focused || this.writing)

      if (this.errands.someEnded(this.feed.state)) this.readAgain()

      if (panelShows(CHILD)) {
        if (this.target !== null && this.due()) this.refresh()

        const where = this.pullPlace()

        if (where !== null && (this.asked?.key !== where.key || (!this.asked.answered && this.asked.at === 0))) {
          this.findPull()
        }
      } else {
        this.checkedRemote = null
      }
    }

    const place = this.target?.place

    if (this.pickerOpen && place) this.loadOwners(place)
    const owners = place?.owners ?? []
    const known = this.history && this.history.project === place?.project ? [...owners, ...this.history.owners] : owners
    const options = this.lists.flatMap((list) => repositoryOptions(list, known))

    const t = themeColors()
    const comments = this.commentsUi()

    const lines = diffLinesUi(t, this.commenting.marks(), (index, cx) => {
      if (this.commenting.press(index)) cx.notify()
    })

    return changesView(t, {
      list: listRoom(this.fold.width),
      resize: (width, cx) => {
        this.fold.resize(width)
        cx.notify()
      },
      hasProject: this.target !== null,
      options,
      shown: options.find((o) => o.key === this.shown?.key) ?? null,
      rows: this.rows,
      rowList: this.rowList,
      noBase: this.shown !== null && this.base === null,
      open: this.open,
      page: this.page,
      late: this.late,
      isSeen: (row) => this.commenting.isSeen(selection(row)),
      toggleSeen: (cx) => this.toggleSeen(cx),
      lines,
      comments,
      folded: this.folded,
      listShown: this.fold.shown(readPanel().changesListHidden !== true),
      toCommit: filesToCommit(this.groups),
      message: this.message,
      committing: this.committing,
      refused: this.refused,
      commit: (cx) => this.commit(cx),
      next: this.nextButton(),
      goOn: (cx) => this.goOn(cx),
      loading: this.loading,
      error: this.error,
      pickerOpen: this.pickerOpen,
      setPickerOpen: (open, cx) => {
        this.pickerOpen = open
        cx.notify()
      },
      pickBranch: (key, cx) => this.pickBranch(key, cx),
      startAgent: (branch, cx) => this.startAgent(branch, cx),
      pickFile: (open, cx) => this.pickFile(open, cx),
      toggleGroup: (kind, cx) => {
        if (!this.folded.delete(kind)) this.folded.add(kind)
        this.setGroups(this.groups)
        cx.notify()
      },
      showList: (listShown, cx) => {
        this.fold.show(listShown, (shown) => updatePanel({ changesListHidden: !shown }))
        cx.notify()
      },
      refresh: (cx) => {
        if (this.target !== null) requestProjectsRefresh(this.target.place.environmentId)
        this.readAgain()
        this.refresh()
        cx.notify()
      },
    })
  }
}
