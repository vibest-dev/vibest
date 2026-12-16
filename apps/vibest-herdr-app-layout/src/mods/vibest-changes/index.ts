import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, exec, type FolderWatch, panes, readTextFile, watchFolder } from "herdr"

import { panelShows } from "../../shared/panel-tabs.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { selected } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState, worktreeOwners } from "../../shared/vibest-source.ts"
import {
  type ChangedFile,
  changedFiles,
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
const BASE_BRANCH = "main"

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

interface Shown {
  readonly key: string
  readonly path: string
  readonly against: readonly string[]
  readonly on: string | null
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
  files: ChangedFile[] = []
  open: string | null = null
  rows: DiffRow[] = []
  longest = 0
  gutterChars = 4
  loading = false
  error: string | null = null
  at = 0
  watched: Watched | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.feed = new SharedVibestState()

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
    this.files = []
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

        const against = await this.against(branch.path, place.on, branch.ref)

        const [names, stats, others] = await Promise.all([
          git(branch.path, place.on, ["diff", ...against, "--name-status", "-z", "--no-renames"]),
          git(branch.path, place.on, ["diff", ...against, "--numstat", "-z", "--no-renames"]),
          branch.ref === null ? git(branch.path, place.on, ["ls-files", "--others", "--exclude-standard", "-z"]) : "",
        ])

        const untracked = await Promise.all(
          others
            .split("\0")
            .filter(Boolean)
            .map(async (path) => {
              const stat = await exec("git", [...READ, "diff", "--no-index", "--numstat", "--", "/dev/null", path], {
                cwd: branch.path,
                on: place.on,
              })

              return { path, stat: newFileStat(stat.stdout) }
            }),
        )

        if (this.target !== target) return

        this.lists = lists
        this.shown = { key: branch.key, path: branch.path, against, on: place.on }
        this.files = changedFiles(names, stats, untracked)

        if (this.open !== null && !this.files.some((f) => f.path === this.open)) this.open = null

        this.open ??= this.files[0]?.path ?? null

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

  async against(path: string, on: string | null, ref: string | null): Promise<readonly string[]> {
    if (ref !== null) {
      const base = await git(path, on, ["merge-base", BASE_BRANCH, ref]).catch(() => ref)

      return [base.trim(), ref]
    }

    const head = await exec("git", [...READ, "rev-parse", "--verify", "--quiet", "HEAD"], { cwd: path, on })

    if (head.code !== 0) return ["--cached"]

    const merged = await exec("git", [...READ, "merge-base", BASE_BRANCH, "HEAD"], { cwd: path, on })

    return [merged.code === 0 ? merged.stdout.trim() : "HEAD"]
  }

  async load(path: string, target: Target): Promise<void> {
    const shown = this.shown
    const file = this.files.find((f) => f.path === path)

    if (shown === null || file === undefined) return

    const where = shown.path

    const lines = file.fresh
      ? newFileLines(await readTextFile(`${where}/${path}`, { on: shown.on }).catch((): null => null))
      : hunkLines(
          await git(where, shown.on, [
            "diff",
            ...shown.against,
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--",
            path,
          ]),
          file.binary,
        )

    if (this.target === target && this.open === path) this.setLines(shownLines(lines))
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
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map((row) => row.number ?? 0))).length)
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

  pickFile(path: string, cx: Context): void {
    const target = this.target

    if (target === null || this.open === path) return

    this.open = path
    this.setLines([])
    this.cx.spawn(async (task) => {
      await this.load(path, target).catch(() => {
        if (this.target === target && this.open === path)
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
      files: this.files,
      open: this.open,
      rows: this.rows,
      longest: this.longest,
      gutterChars: this.gutterChars,
      loading: this.loading,
      error: this.error,
      pickerOpen: this.pickerOpen,
      setPickerOpen: (open, cx) => {
        this.pickerOpen = open
        cx.notify()
      },
      pickBranch: (key, cx) => this.pickBranch(key, cx),
      pickFile: (path, cx) => this.pickFile(path, cx),
    })
  }
}
