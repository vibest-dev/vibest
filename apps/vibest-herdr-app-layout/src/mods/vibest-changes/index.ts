import {
  type Diff,
  diffOf,
  diffRows,
  type FileGroup,
  fileGroups,
  filesToCommit,
  type GroupKind,
  hunkLines,
  newFileLines,
  nextTarget,
  type RepositoryBranches,
  repositoryOptions,
  shownBranch,
  shownLines,
  type Target,
} from "@vibest/state/changes"
import { type Comment, commentPlace, commentsMessage, type FileDiff, lineLabel } from "@vibest/state/comments"
import { baseName, type BranchPull, type ChangesNext, changesNext, type Errand } from "@vibest/state/finish"
import { BASE_REFS, compareBase } from "@vibest/state/git-refs"
import { githubRepositories } from "@vibest/state/github-pull"
import { branchTask } from "@vibest/state/start"
import { type OwnerSession, parseWorktrees, type Place } from "@vibest/state/worktrees"
import { TextareaState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, exec, type FolderWatch, notify, readTextFile, watchFolder } from "herdr"

import { ASKED, type ErrandPlace, Errands } from "../../shared/errands.ts"
import { git, READ, readChanged } from "../../shared/git-read.ts"
import { GitHub, type GitHubPlace } from "../../shared/github.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { panelShows, readPanel, showPanelPull, updatePanel } from "../../shared/panel-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { RowList } from "../../shared/row-list.ts"
import { startWithTask } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { Commenting, type ShownFile } from "./commenting.ts"
import type { CommentsUi } from "./comments-view.ts"
import { commitRefusal } from "./commit.ts"
import { ListFold, listRoom } from "./list-room.ts"
import { type ChangeRow, changeRowKey, changeRows, type FileRow, keptFile } from "./rows.ts"
import { changesView } from "./view.ts"

const CHILD = "changes"
const REFRESH_MS = 10_000
const TICK_MS = 1000
const WATCH_MS = 2000
const PULL_MS = 60_000
const MESSAGE_ROWS = 8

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

export default class Changes extends View {
  cx: AsyncContext
  feed: SharedVibestState
  target: Target | null = null
  picks = new Map<string, string>()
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
  diff: Diff = diffOf([])
  lines: readonly string[] = []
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
    this.commenting = new Commenting((on) => this.typing(on))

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
    this.commenting.words.release()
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
    this.setLines([])
    this.loading = false
    this.error = null
    this.refused = null
    this.at = 0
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

        const commits = base === null ? null : await this.commitRange(where, base, branch.ref ?? "HEAD")
        const working = branch.ref === null

        const [staged, unstaged, committed, unpushed] = await Promise.all([
          working ? readChanged(where.path, where.on, ["--cached"], false) : [],
          working ? readChanged(where.path, where.on, [], true) : [],
          commits === null ? [] : readChanged(where.path, where.on, commits.range, false),
          working && commits !== null
            ? git(where.path, where.on, ["rev-list", "--count", "HEAD", "--not", "--remotes"])
            : "0",
        ])

        if (this.target !== target) return

        this.lists = lists
        this.shown = { key: branch.key, ...where, commits: commits?.range ?? null, unpushed: unpushed.trim() !== "0" }
        this.commenting.show(this.reviewKey())
        this.setGroups(
          fileGroups(
            staged,
            unstaged,
            commits === null || base === null ? null : { count: commits.count, base, files: committed },
          ),
        )
        this.base = base
        this.findPull()
        this.open = keptFile(this.groups, this.open)

        if (this.open === null) this.setLines([])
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

  async commitRange(
    { path, on }: Where,
    compared: string,
    tip: string,
  ): Promise<{ readonly count: number; readonly range: readonly [string, string] } | null> {
    const merged = await exec("git", [...READ, "merge-base", compared, tip], { cwd: path, on })

    if (merged.code !== 0) return null

    const base = merged.stdout.trim()
    const count = Number(await git(path, on, ["rev-list", "--count", `${base}..${tip}`, "--"]))

    return count > 0 ? { count, range: [base, tip] } : null
  }

  against(group: GroupKind): readonly string[] {
    if (group === "staged") return ["--cached"]

    return group === "commits" ? (this.shown?.commits ?? []) : []
  }

  async readLines(shown: Shown, { kind, file }: FileRow): Promise<string[]> {
    const lines = file.fresh
      ? newFileLines(await readTextFile(`${shown.path}/${file.path}`, { on: shown.on }).catch((): null => null))
      : hunkLines(
          await git(shown.path, shown.on, [
            "diff",
            ...this.against(kind),
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--",
            file.path,
          ]),
          file.binary,
        )

    return shownLines(lines)
  }

  fileDiffs(shown: Shown, path: string): Promise<FileDiff[]> {
    const rows = this.groups.flatMap(({ kind, files }) =>
      files.filter((file) => file.path === path).map((file) => ({ kind, file })),
    )

    return Promise.all(
      rows.map(async (row) => ({ group: row.kind, lines: await this.readLines(shown, row).catch((): string[] => []) })),
    )
  }

  async load(open: FileRow, target: Target): Promise<void> {
    if (this.shown === null) return

    const lines = await this.readLines(this.shown, open)

    if (this.target === target && this.open === open) this.setLines(lines)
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

  setLines(lines: readonly string[]): void {
    this.lines = lines
    this.diff = diffOf(diffRows(lines))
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
    this.setLines([])
    this.cx.spawn(async (task) => {
      await this.load(open, target).catch(() => {
        if (this.target === target && this.open === open)
          this.setLines(["Cannot preview this diff (too large or unreadable)"])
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

  goOn(cx: Context): void {
    const next = this.next()
    const place = worktreePlace(this.feed.state)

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
    return this.target && this.shown && JSON.stringify([this.target.place.environmentId, this.shown.key])
  }

  shownFile(): ShownFile | null {
    return this.open && { file: { group: this.open.kind, path: this.open.file.path }, lines: this.lines }
  }

  commentsUi(): CommentsUi {
    const { commenting } = this
    const place = worktreePlace(this.feed.state)
    const worker = place && this.errands.worker(this.feed.state, this.errandPlace(place))
    const { handed } = commenting

    if (worker && handed !== null && handed.key === this.reviewKey()) {
      commenting.went(handed.key, handed.comments)
      commenting.handed = null
    }

    const { comments, writing } = commenting.review
    const file = this.shownFile()

    const label = (comment: Comment): string =>
      `${comment.file.path}, ${lineLabel(commenting.place(comment, file).line)}`

    return {
      comments: comments.map((comment) => ({ comment, label: label(comment) })),
      writing: writing && label(writing.comment),
      words: commenting.words,
      unfolded: commenting.unfolded,
      agent: worker ? `Send to ${worker.session.title || worker.session.sessionId}` : "Send to a new agent",
      sending: commenting.sending,
      unfold: (cx) => {
        commenting.unfolded = !commenting.unfolded
        cx.notify()
      },
      edit: (comment, cx) => {
        const row = keptFile(this.groups, { kind: comment.file.group, file: comment.file })

        if (row?.file.path === comment.file.path) this.pickFile(row, cx)
        commenting.write(comment)
        cx.notify()
      },
      keep: (cx) => {
        commenting.keep()
        cx.notify()
      },
      cancel: (cx) => {
        commenting.cancel()
        cx.notify()
      },
      send: (cx) => this.sendComments(cx),
    }
  }

  sendComments(cx: Context): void {
    const { commenting, shown, feed } = this
    const key = this.reviewKey()
    const place = worktreePlace(feed.state)

    if (shown === null || key === null || place === null || commenting.sending) return

    const comments = commenting.keep()

    if (comments.length === 0) return

    const where = this.errandPlace(place)

    const branch =
      this.lists.flatMap((list) => repositoryOptions(list, [])).find((o) => o.key === shown.key)?.name ?? ""

    commenting.sending = true
    commenting.handed = this.errands.worker(feed.state, where) === null ? { key, comments } : null
    this.cx.spawn(async (task) => {
      const placed = await Promise.all(
        comments.map(async (comment) => ({
          comment,
          line: commentPlace(comment, await this.fileDiffs(shown, comment.file.path))?.line ?? null,
        })),
      )

      const words = commentsMessage(branch, shown.path, placed)

      const errand: Errand = {
        label: "Send",
        about: `comments ${key}`,
        branch: null,
        words,
        task: words,
        name: `Comments on ${branch}`,
      }

      this.errands.ask(errand, feed.state, where, this.cx, (went) => {
        commenting.sending = false

        if (went) commenting.went(key, comments)
      })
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
      this.follow(worktreePlace(this.feed.state))
      setPanelFocus(CHILD, this.rowList.focused || this.writing)

      if (this.errands.someEnded(this.feed.state)) this.readAgain()

      if (this.target !== null && panelShows(CHILD) && this.due()) this.refresh()
    }

    const place = this.target?.place

    if (this.pickerOpen && place) this.loadOwners(place)
    const owners = place?.owners ?? []
    const known = this.history && this.history.project === place?.project ? [...owners, ...this.history.owners] : owners
    const options = this.lists.flatMap((list) => repositoryOptions(list, known))
    const file = this.shownFile()

    return changesView(themeColors(), {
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
      diff: this.diff,
      lines: {
        ...this.commenting.marks(file),
        press: (index, cx) => {
          if (file) this.commenting.press(file, index)
          cx.notify()
        },
      },
      comments: this.commentsUi(),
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
        this.readAgain()
        this.refresh()
        cx.notify()
      },
    })
  }
}
