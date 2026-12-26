import {
  type Diff,
  diffOf,
  diffRows,
  type FileGroup,
  fileGroups,
  filesToCommit,
  type GroupKind,
  hunkLines,
  keptSelection,
  newFileLines,
  nextTarget,
  type RepositoryBranches,
  repositoryOptions,
  type Selection,
  shownBranch,
  shownLines,
  type Target,
} from "@vibest/state/changes"
import { BASE_REFS, compareBase } from "@vibest/state/git-refs"
import { type OwnerSession, parseWorktrees, type Place } from "@vibest/state/worktrees"
import { TextareaState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, exec, type FolderWatch, notify, readTextFile, watchFolder } from "herdr"

import { git, READ, readChanged } from "../../shared/git-read.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import { panelShows, readPanel, updatePanel } from "../../shared/panel-tabs.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import { worktreePlace } from "../../shared/worktree-place.ts"
import { commitRefusal } from "./commit.ts"
import { changesView } from "./view.ts"

const CHILD = "changes"
const REFRESH_MS = 10_000
const TICK_MS = 1000
const WATCH_MS = 2000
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
}

export default class Changes extends View {
  cx: AsyncContext
  feed: SharedVibestState
  target: Target | null = null
  picks = new Map<string, string>()
  pickerOpen = false
  history: { key: string; project: string; owners: readonly OwnerSession[] } | null = null
  lists: RepositoryBranches[] = []
  shown: Shown | null = null
  groups: FileGroup[] = []
  open: Selection | null = null
  base: string | null = null
  diff: Diff = diffOf([])
  folded = new Set<GroupKind>()
  loading = false
  error: string | null = null
  at = 0
  touched = false
  watched: Watched | null = null
  message: TextareaState
  committing = false
  refused: string | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.feed = new SharedVibestState()
    this.message = TextareaState.new({ placeholder: "Commit message", rows: 1 })
    this.message.set_auto_grow(1, MESSAGE_ROWS)
    this.message.on("change", (_e, changed) => changed.notify())
    this.message.on("submit", (e, submitted) => {
      if (!e.shift) this.commit(submitted)
    })
    this.message.on("focus", () => setPanelFocus(CHILD, true))
    this.message.on("blur", () => setPanelFocus(CHILD, false))

    if (checking()) return

    cx.timer.every(TICK_MS, (tick) => {
      if (this.target !== null && panelShows(CHILD) && !this.loading && this.due()) tick.notify()
    })
  }

  close(): void {
    this.unwatch()
    this.message.release()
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
    this.groups = []
    this.open = null
    this.setLines([])
    this.loading = false
    this.error = null
    this.refused = null
    this.at = 0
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

        const [staged, unstaged, committed] = await Promise.all([
          working ? readChanged(where.path, where.on, ["--cached"], false) : [],
          working ? readChanged(where.path, where.on, [], true) : [],
          commits === null ? [] : readChanged(where.path, where.on, commits.range, false),
        ])

        if (this.target !== target) return

        this.lists = lists
        this.shown = { key: branch.key, ...where, commits: commits?.range ?? null }
        this.groups = fileGroups(
          staged,
          unstaged,
          commits === null || base === null ? null : { count: commits.count, base, files: committed },
        )
        this.base = base
        this.open = keptSelection(this.groups, this.open)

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

  async load(open: Selection, target: Target): Promise<void> {
    const shown = this.shown
    const file = this.groups.find((g) => g.kind === open.group)?.files.find((f) => f.path === open.path)

    if (shown === null || file === undefined) return

    const lines = file.fresh
      ? newFileLines(await readTextFile(`${shown.path}/${file.path}`, { on: shown.on }).catch((): null => null))
      : hunkLines(
          await git(shown.path, shown.on, [
            "diff",
            ...this.against(open.group),
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--",
            file.path,
          ]),
          file.binary,
        )

    if (this.target === target && this.open === open) this.setLines(shownLines(lines))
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

  pickBranch(key: string, cx: Context): void {
    const target = this.target

    this.pickerOpen = false

    if (target !== null) this.picks.set(target.place.project, key)

    cx.notify()
  }

  pickFile(open: Selection, cx: Context): void {
    const target = this.target

    if (target === null || (this.open?.group === open.group && this.open.path === open.path)) return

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
      this.at = 0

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

      if (this.target !== null && panelShows(CHILD) && this.due()) this.refresh()
    }

    const place = this.target?.place

    if (this.pickerOpen && place) this.loadOwners(place)
    const owners = place?.owners ?? []
    const known = this.history && this.history.project === place?.project ? [...owners, ...this.history.owners] : owners
    const options = this.lists.flatMap((list) => repositoryOptions(list, known))

    return changesView(themeColors(), {
      hasProject: this.target !== null,
      options,
      shown: options.find((o) => o.key === this.shown?.key) ?? null,
      groups: this.groups,
      noBase: this.shown !== null && this.base === null,
      open: this.open,
      diff: this.diff,
      folded: this.folded,
      listShown: readPanel().changesListHidden !== true,
      toCommit: filesToCommit(this.groups),
      message: this.message,
      committing: this.committing,
      refused: this.refused,
      commit: (cx) => this.commit(cx),
      loading: this.loading,
      error: this.error,
      pickerOpen: this.pickerOpen,
      setPickerOpen: (open, cx) => {
        this.pickerOpen = open
        cx.notify()
      },
      pickBranch: (key, cx) => this.pickBranch(key, cx),
      pickFile: (open, cx) => this.pickFile(open, cx),
      toggleGroup: (kind, cx) => {
        if (!this.folded.delete(kind)) this.folded.add(kind)
        cx.notify()
      },
      showList: (listShown, cx) => {
        updatePanel({ changesListHidden: !listShown })
        cx.notify()
      },
      refresh: (cx) => {
        this.refresh()
        cx.notify()
      },
    })
  }
}
