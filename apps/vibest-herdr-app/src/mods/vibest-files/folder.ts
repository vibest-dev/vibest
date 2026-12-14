import type { Context } from "gpui-kit"
import { focused, panes, spaces, watchFolder } from "herdr"

import { FILE_CHILD, panelShows } from "../../shared/panel-tabs.ts"
import { startPlace, startRequest, stoppedSession } from "../../shared/session-ui.ts"
import { environmentPlace } from "../../shared/vibest-model.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { directory, type Entry, gitMarks, PER_FOLDER, repoFiles, TOTAL } from "./tree.ts"

interface Where {
  readonly key: string
  readonly cwd: string | null
  readonly on: string | null
}

const WATCH_MS = 2000

const terminalMachine = (address: string | null | undefined): string | null | undefined => {
  if (!address) return undefined

  const slash = address.indexOf("/")

  return slash === -1 ? null : address.slice(0, slash)
}

export class Folder {
  feed = new SharedVibestState()
  where: Where = { key: "", cwd: null, on: null }
  saved = new Map<string, Set<string>>()
  entries = new Map<string, Entry[]>()
  open = new Set<string>()
  pending = new Set<string>()
  marks: Record<string, string> = {}
  marksMore = 0
  allFiles: string[] = []
  allFilesMore = 0
  allFilesLoaded = false
  allFilesLoading = false
  watched: string | null = null
  loading = false
  limited = false
  error: string | null = null
  at = 0

  locate(): Where {
    const start = startRequest()

    const place = start ? startPlace(start) : undefined

    if (place) {
      const on = place.machine

      return {
        key: JSON.stringify([place.environmentId, place.directory, on, place.projectId]),
        cwd: on === undefined ? null : place.directory || null,
        on: on ?? null,
      }
    }

    const stopped = stoppedSession(this.feed.state.sessions)

    if (stopped) {
      const on = environmentPlace(this.feed.state, stopped.session.environmentId).machine
      const cwd = on === undefined ? null : stopped.session.directory || null

      return {
        key: JSON.stringify([stopped.session.environmentId, cwd, on, stopped.session.projectId]),
        cwd,
        on: on ?? null,
      }
    }

    const f = focused()
    const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null

    if (pane?.mod) return this.where
    const space = spaces().find((s) => s.active)
    const fromTerminal = terminalMachine(f?.shown) ?? terminalMachine(f?.terminal) ?? terminalMachine(pane?.terminal)
    const on = fromTerminal !== undefined ? fromTerminal : (space?.machine ?? null)
    const cwd = f?.shown ? f.cwd || pane?.cwd || space?.folder || null : pane?.cwd || f?.cwd || space?.folder || null

    return { key: JSON.stringify([cwd, on, space?.id]), cwd, on }
  }

  stale(ms: number): boolean {
    return Date.now() - this.at > ms
  }

  moved(): boolean {
    return this.locate().key !== this.where.key
  }

  current(where: Where): boolean {
    return this.where === where && this.locate().key === where.key
  }

  async loadFolder(path: string, where: Where): Promise<void> {
    const entries = await directory(path ? `${where.cwd}/${path}` : where.cwd, where.on)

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

          if (this.current(where) && this.stale(WATCH_MS) && panelShows(FILE_CHILD)) this.refresh(spawned)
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
      this.entries = new Map()
      this.open = new Set(this.saved.get(next.key))
      this.pending = new Set()
      this.marks = {}
      this.marksMore = 0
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
    this.loading = true
    this.limited = false
    const reloadIndex = this.allFilesLoaded

    cx.spawn(async (spawned) => {
      try {
        for (const path of ["", ...this.open]) {
          if (!this.current(where)) return
          await this.loadFolder(path, where)
        }

        const { marks, more } = await gitMarks(where.cwd, where.on)

        if (!this.current(where)) return
        this.marks = marks
        this.marksMore = more

        if (reloadIndex) {
          const { files, more: filesMore } = await repoFiles(where.cwd, where.on)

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
        const { files, more } = await repoFiles(where.cwd, where.on)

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

  revealFolder(relFolder: string, cx: Context, notify = true): void {
    const where = this.where

    if (!where.cwd || !relFolder) return

    const parts = relFolder.split("/").filter(Boolean)
    const missing: string[] = []

    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/")

      this.open.add(folder)

      if (!this.entries.has(folder) && !this.pending.has(folder)) missing.push(folder)
    }

    if (missing.length === 0) {
      if (notify) cx.notify()

      return
    }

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

        spawned.notify()
      }
    })

    if (notify) cx.notify()
  }

  reveal(filePath: string, cx: Context, notify = true): void {
    const cwd = this.where.cwd

    if (!cwd) return

    const root = cwd.length > 1 ? cwd.replace(/\/+$/, "") : cwd

    if (!filePath.startsWith(`${root}/`)) return

    const parts = filePath
      .slice(root.length + 1)
      .split("/")
      .filter(Boolean)

    if (parts.length < 2) return

    this.revealFolder(parts.slice(0, -1).join("/"), cx, notify)
  }

  collapseAll(cx: Context): void {
    for (const folder of this.open) this.entries.delete(folder)

    this.open.clear()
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
            spawned.notify()
          }
        })
      }
    }

    cx.notify()
  }
}
