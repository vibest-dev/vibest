import { dirtyFolderMarks, type FolderMarks, libraryRoots, treeRoot, type TreeRoot } from "@vibest/state/file-meta"
import { type Entry, type Marks, PER_FOLDER, TOTAL } from "@vibest/state/file-tree"
import { type PanelFile, sameFile } from "@vibest/state/panel-file"
import { visibleFile } from "@vibest/state/panel-state"
import type { Context } from "gpui-kit"
import { exec, focused, panes, spaces, watchFolder } from "herdr"

import { projectGroups } from "../../shared/hc-tabs.ts"
import { FILE_CHILD, panelShows, readPanel } from "../../shared/panel-tabs.ts"
import { pagePlace } from "../../shared/project-selection.ts"
import { heldConversation } from "../../shared/project-tabs-store.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { fileIndex } from "./file-index.ts"
import { type ChangedMarks, changedMarks, type TreeRow, treeRows } from "./rows.ts"
import { directory, gitMarks } from "./tree.ts"

type Where = TreeRoot

export const REFRESH_MS = 10_000
const WATCH_MS = 2000

export class Folder {
  readonly feed = new SharedVibestState()
  where: Where = { key: "", cwd: null, on: null }
  repo: Where = this.where
  saved = new Map<string, Set<string>>()
  entries = new Map<string, Entry[]>()
  open = new Set<string>()
  pending = new Set<string>()
  marks: Record<string, string> = {}
  marksMore = 0
  folderMarks: FolderMarks = {}
  changed: ChangedMarks = { shown: [], more: 0 }
  rows: readonly TreeRow[] = []
  allFiles: string[] = []
  allFilesMore = 0
  allFilesLoaded = false
  allFilesLoading = false
  watched: string | null = null
  loading = false
  limited = false
  error: string | null = null
  at = 0
  touched = false
  changes = 0

  locate(): Where {
    return treeRoot(visibleFile(readPanel()), () => this.locateRepo())
  }

  file(path: string): PanelFile {
    const { on, project } = this.where

    return project ? { path, on, project } : { path, on }
  }

  standing(path: string): PanelFile {
    const shown = visibleFile(readPanel())
    const file = this.file(path)

    return shown && sameFile(shown, file) ? shown : file
  }

  private locateRepo(): Where {
    const place = pagePlace(() => projectGroups(this.feed.state))

    if (place) {
      const on = place.machine

      return {
        key: JSON.stringify([place.environmentId, place.directory, on, place.projectId]),
        cwd: on === undefined ? null : place.directory || null,
        on: on ?? null,
      }
    }

    const f = focused()
    const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null

    if (pane?.mod || heldConversation()) return this.repo
    const space = spaces().find((s) => s.active)
    const on = space?.machine ?? null
    const cwd = pane?.cwd || f?.cwd || space?.folder || null

    return { key: JSON.stringify([cwd, on, space?.id]), cwd, on }
  }

  private index(where: Where & { readonly cwd: string }) {
    return fileIndex(exec, where.cwd, where.on, where.project ? libraryRoots : undefined)
  }

  private arrange(): void {
    this.rows = treeRows(this.entries, this.open)
  }

  private mark({ marks, more }: Marks): void {
    this.marks = marks
    this.marksMore = more
    this.folderMarks = dirtyFolderMarks(marks, this.where.cwd)
    this.changed = changedMarks(marks, this.where.cwd)
  }

  due(): boolean {
    return Date.now() - this.at > (this.touched ? WATCH_MS : REFRESH_MS)
  }

  moved(): boolean {
    return this.locate().key !== this.where.key
  }

  current(where: Where): boolean {
    return this.where === where && this.locate().key === where.key
  }

  async loadFolder(path: string, where: Where): Promise<void> {
    const listed = await directory(path ? `${where.cwd}/${path}` : where.cwd, where.on)
    const entries = where.project && !path ? listed.filter((e) => libraryRoots.includes(e.name)) : listed

    if (!this.current(where) || (path && !this.open.has(path))) return
    const used = [...this.entries].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0)
    this.entries.set(
      path,
      entries
        .slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used)))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)),
    )

    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true
  }

  watch(where: Where, cx: Context): void {
    if (where.on || this.watched === where.cwd) return
    this.watched = where.cwd
    cx.spawn(async (spawned) => {
      try {
        while (this.where === where) {
          await watchFolder(where.cwd)
          this.touched = true
          this.changes += 1

          if (this.current(where) && this.due() && panelShows(FILE_CHILD)) this.refresh(spawned)
        }
      } catch {
        if (this.where === where) this.watched = null
      }
    })
  }

  refresh(cx: Context): void {
    const next = this.locate()

    if (next.key !== this.where.key) {
      if (this.where.key) this.saved.set(this.where.key, this.open)
      this.where = next

      if (!next.project) this.repo = next
      this.entries = new Map()
      this.open = new Set(this.saved.get(next.key))
      this.pending = new Set()
      this.mark({ marks: {}, more: 0 })
      this.arrange()
      this.allFiles = []
      this.allFilesMore = 0
      this.allFilesLoaded = false
      this.allFilesLoading = false
      this.watched = null
      this.error = null
      this.limited = false
      this.loading = false
    }

    const where = this.where

    if (!where.cwd || this.loading) return
    this.at = Date.now()
    this.touched = false
    this.loading = true
    this.limited = false
    const reloadIndex = this.allFilesLoaded

    cx.spawn(async (spawned) => {
      try {
        for (const path of ["", ...this.open]) {
          if (!this.current(where)) return
          await this.loadFolder(path, where)
        }

        const marks = await gitMarks(where.cwd, where.on)

        if (!this.current(where)) return
        this.mark(marks)

        if (reloadIndex) {
          const { files, more: filesMore } = await this.index(where)

          if (!this.current(where)) return
          this.allFiles = files
          this.allFilesMore = filesMore
          this.allFilesLoaded = true
        }

        this.error = null
        this.watch(where, spawned)
      } catch {
        if (this.current(where)) this.error = "Can't read this folder"
      } finally {
        if (this.where === where) this.loading = false
        this.arrange()
        spawned.notify()
      }
    })
  }

  ensureAllFiles(cx: Context): void {
    const where = this.where

    if (!where.cwd || this.allFilesLoaded || this.allFilesLoading) return

    this.allFilesLoading = true
    cx.spawn(async (spawned) => {
      try {
        const { files, more } = await this.index(where)

        if (!this.current(where)) return
        this.allFiles = files
        this.allFilesMore = more
        this.allFilesLoaded = true
      } finally {
        if (this.where === where) this.allFilesLoading = false
        spawned.notify()
      }
    })
  }

  revealFolder(relFolder: string, cx: Pick<Context, "spawn">): void {
    const where = this.where

    if (!where.cwd || !relFolder) return

    const parts = relFolder.split("/").filter(Boolean)
    const missing: string[] = []
    const before = this.open.size

    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/")

      this.open.add(folder)

      if (!this.entries.has(folder) && !this.pending.has(folder)) missing.push(folder)
    }

    if (this.open.size > before) this.arrange()

    if (missing.length === 0) return

    for (const folder of missing) this.pending.add(folder)

    cx.spawn(async (spawned) => {
      try {
        for (const folder of missing) {
          if (!this.current(where)) return
          await this.loadFolder(folder, where)
        }
      } catch {
        if (this.current(where)) this.error = "Can't read this folder"
      } finally {
        if (this.where === where) {
          for (const folder of missing) this.pending.delete(folder)
        }

        this.arrange()
        spawned.notify()
      }
    })
  }

  reveal(filePath: string, cx: Pick<Context, "spawn">): void {
    const cwd = this.where.cwd

    if (!cwd) return

    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

    if (!filePath.startsWith(`${root}/`)) return

    const parts = filePath
      .slice(root.length + 1)
      .split("/")
      .filter(Boolean)

    if (parts.length < 2) return

    this.revealFolder(parts.slice(0, -1).join("/"), cx)
  }

  collapseAll(cx: Context): void {
    for (const folder of this.open) this.entries.delete(folder)

    this.open.clear()
    this.arrange()
    cx.notify()
  }

  toggle(path: string, cx: Context): void {
    if (this.open.has(path)) {
      for (const folder of this.open)
        if (folder === path || folder.startsWith(`${path}/`)) {
          this.open.delete(folder)
          this.entries.delete(folder)
        }
    } else {
      this.open.add(path)

      if (!this.entries.has(path) && !this.pending.has(path)) {
        const where = this.where
        this.pending.add(path)
        cx.spawn(async (spawned) => {
          try {
            await this.loadFolder(path, where)
          } catch {
            if (this.current(where)) this.error = "Can't read this folder"
          } finally {
            if (this.where === where) this.pending.delete(path)
            this.arrange()
            spawned.notify()
          }
        })
      }
    }

    this.arrange()
    cx.notify()
  }
}
