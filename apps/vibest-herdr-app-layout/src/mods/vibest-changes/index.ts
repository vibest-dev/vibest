import { projectGroups } from "@vibest/view-model/project-groups"
import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, exec, type FolderWatch, panes, readTextFile, watchFolder } from "herdr"

import { panelShows } from "../../shared/panel-tabs.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { selected } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import {
  type ChangedFile,
  changedFiles,
  BASE_REFS,
  compareBase,
  type FileGroup,
  fileGroups,
  type GroupKind,
  keptSelection,
  type Selection,
  diffRows,
  type DiffRow,
  displayColumns,
  hunkLines,
  newFileLines,
  newFileStat,
  nextTarget,
  type OwnerSession,
  parseWorktrees,
  type Place,
  repositoriesOf,
  type RepositoryBranches,
  repositoryOptions,
  shownBranch,
  shownLines,
  type Target,
} from "./changes-data.ts"
import { changesView } from "./view.ts"

const CHILD = "changes"
const REFRESH_MS = 10_000
const TICK_MS = 1000

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"]

const git = async (cwd: string, on: string | null, args: readonly string[]): Promise<string> => {
  const r = await exec("git", [...READ, ...args], { cwd, on })

  if (r.code !== 0) throw new Error(r.stderr)

  return r.stdout
}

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
  rows: DiffRow[] = []
  longest = 0
  gutterChars = 4
  loading = false
  error: string | null = null
  at = 0
  watched: Watched | null = null
  diffX: ScrollHandle

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.feed = new SharedVibestState()
    this.diffX = ScrollHandle.new()

    if (checking()) return

    cx.timer.every(TICK_MS, (tick) => {
      if (this.target !== null && panelShows(CHILD) && !this.loading && this.due()) tick.notify()
    })
  }

  close(): void {
    this.unwatch()
  }

  due(): boolean {
    return this.at === 0 || Date.now() - this.at > REFRESH_MS
  }

  locate(): Place | null {
    const state = this.feed.state
    const groups = projectGroups(state)
    const chosen = selected(groups)

    if (chosen === null) return null

    const focus = focusedVibestSession(groups, state.sessions, panes())
    const session = focus?.group.key === chosen.group.key ? focus.session : chosen.top

    const member =
      chosen.group.members.find(
        (m) =>
          session !== null &&
          m.environmentId === session.session.environmentId &&
          m.project.project.projectId === session.session.projectId,
      ) ?? chosen.group.members[0]

    if (member === undefined || member.machine === undefined) return null

    const { directory: root, repositories } = member.project.project
    const wanted = session?.session.directory ?? root

    const owners = chosen.group.sessions
      .filter(
        (s) =>
          s.session.environmentId === member.environmentId && s.session.projectId === member.project.project.projectId,
      )
      .map((s) => ({ directory: s.session.directory, title: s.session.title }))

    const project = JSON.stringify([member.environmentId, root, member.machine])

    return {
      projectId: member.project.project.projectId,
      environmentId: member.environmentId,
      project,
      key: JSON.stringify([project, wanted]),
      repositories: repositoriesOf(repositories.map((r) => r.path)),
      on: member.machine,
      wanted,
      owners,
    }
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
    this.at = 0
  }

  refresh(): void {
    const target = this.target

    if (target === null || this.loading) return

    this.loading = true
    this.at = Date.now()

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
          working ? this.changed(where, ["--cached"], false) : [],
          working ? this.changed(where, [], true) : [],
          commits === null ? [] : this.changed(where, commits.range, false),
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

  async changed({ path, on }: Where, against: readonly string[], untracked: boolean): Promise<ChangedFile[]> {
    const [names, stats, others] = await Promise.all([
      git(path, on, ["diff", ...against, "--name-status", "-z", "--no-renames", "--"]),
      git(path, on, ["diff", ...against, "--numstat", "-z", "--no-renames", "--"]),
      untracked ? git(path, on, ["ls-files", "--others", "--exclude-standard", "-z"]) : "",
    ])

    const fresh = await Promise.all(
      others
        .split("\0")
        .filter(Boolean)
        .map(async (file) => {
          const stat = await exec("git", [...READ, "diff", "--no-index", "--numstat", "--", "/dev/null", file], {
            cwd: path,
            on,
          })

          return { path: file, stat: newFileStat(stat.stdout) }
        }),
    )

    return changedFiles(names, stats, fresh)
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

          if (changed.length > 0 && this.watched === watched && panelShows(CHILD)) this.refresh()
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
    this.rows = diffRows(lines)
    this.longest = Math.max(0, ...this.rows.map((row) => displayColumns(row.text)))
    this.gutterChars = Math.max(
      3,
      String(Math.max(0, ...this.rows.map((row) => Math.max(row.before ?? 0, row.after ?? 0)))).length,
    )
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

  render(): Element {
    if (!checking()) {
      this.follow(this.locate())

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
      rows: this.rows,
      longest: this.longest,
      gutterChars: this.gutterChars,
      diffX: this.diffX,
      loading: this.loading,
      error: this.error,
      pickerOpen: this.pickerOpen,
      setPickerOpen: (open, cx) => {
        this.pickerOpen = open
        cx.notify()
      },
      pickBranch: (key, cx) => this.pickBranch(key, cx),
      pickFile: (open, cx) => this.pickFile(open, cx),
      refresh: (cx) => {
        this.refresh()
        cx.notify()
      },
    })
  }
}
