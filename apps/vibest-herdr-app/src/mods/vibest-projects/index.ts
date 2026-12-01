import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { appHome, checking, exec, focused, machines, nextCommand, run } from "herdr"

import { machineKinds, probeMachine, publishKinds } from "../../shared/machine-icons.ts"
import { type ProjectGroup, projectGroups } from "../../shared/project-groups.ts"
import { FAVICONS, type MarkChoice } from "../../shared/project-mark.ts"
import { isProjectTab } from "../../shared/project-space.ts"
import { hydrateProjectTabs } from "../../shared/project-tabs-store.ts"
import { publishSessionTerminals } from "../../shared/session-terminals.ts"
import {
  closeActiveTab,
  followProjects,
  openProject,
  seeFinished,
  type Selected,
  selected,
  selectTabIndex,
  switchRecentTab,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import {
  everywhere,
  keepKnown,
  machineViews,
  publishMachines,
  readMachine,
  VibestFeed,
} from "../../shared/vibest-source.ts"
import type { MachineView } from "../../shared/watch-state.ts"
import { type ProjectsUi, ProjectsView } from "./view.ts"

const MACHINES_MS = 30_000
const HINT_MS = 2000
const MARKS = "vibest.project-marks"
const KINDS = "vibest.machine-kinds"

const savedMarks = (): Record<string, MarkChoice> => {
  const marks: Record<string, MarkChoice> = JSON.parse(localStorage.getItem(MARKS) ?? "{}")

  return marks
}

const ICONS = "cache/vibest-icons"

const COPY_FIRST =
  'to=$1; shift; for f in "$@"; do [ -f "$f" ] || continue; ext=${f##*.}; mkdir -p "${to%/*}"; cmp -s "$f" "$to.$ext" || cp "$f" "$to.$ext"; printf %s "$ext"; exit 0; done'

const favicon = async (directory: string): Promise<string | null> => {
  const name = `${ICONS}/${directory.replaceAll(/[^A-Za-z0-9]+/g, "_")}`
  const candidates = FAVICONS.map((file) => `${directory}/${file}`)
  const copied = await exec("sh", ["-c", COPY_FIRST, "favicon", `${appHome()}/${name}`, ...candidates])

  return copied.stdout ? `${name}.${copied.stdout}` : null
}

const localDirectory = (g: ProjectGroup): string | null =>
  g.members.find((m) => m.machine === LOCAL)?.project.directory ?? null

export default class Projects extends View implements ProjectsUi {
  hovered: string | null
  hints: boolean
  ctrlAt: number | null
  selected: Selected | null
  feed: VibestFeed
  cx: AsyncContext
  marks: Record<string, MarkChoice>
  favicons: Map<string, string | null>
  views: Record<string, MachineView>
  reading: Set<string>
  probed: Set<string>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.hints = false
    this.ctrlAt = null
    this.marks = savedMarks()
    this.favicons = new Map()
    this.views = machineViews()
    this.reading = new Set()
    this.probed = new Set()
    this.feed = new VibestFeed()
    this.cx = cx

    if (checking()) return

    hydrateProjectTabs()
    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })

    publishKinds(JSON.parse(localStorage.getItem(KINDS) ?? "{}"))
    this.readMachines()
    cx.timer.every(MACHINES_MS, () => this.readMachines())
  }

  command(name: string, cx: Context): void {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name === "close-pane") {
      if (!isProjectTab(focused()?.tab)) run("pane.close")

      return
    }

    if (name.startsWith("project:")) {
      const group = groups[Number(name.slice("project:".length)) - 1]

      if (group) openProject(group, cx)

      return
    }

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectTabIndex(index, groups, state.sessions, cx)
    }
  }

  probeKinds(names: readonly string[]): void {
    for (const name of [LOCAL, ...names]) {
      if (this.probed.has(name)) continue

      this.probed.add(name)
      this.cx.spawn(async () => {
        const kind = await probeMachine(name)

        if (kind === null) return

        const kinds = { ...machineKinds(), [name]: kind }

        publishKinds(kinds)
        localStorage.setItem(KINDS, JSON.stringify(kinds))
      })
    }
  }

  readMachines(): void {
    const all = machines()
    const names = all.flatMap((m) => (m.name === null ? [] : [m.name]))
    const reachable = all.flatMap((m) => (m.name === null || m.layout === "unavailable" ? [] : [m.name]))

    this.probeKinds(names)
    const known = Object.keys(this.views)

    if (names.length > 0 && known.some((name) => !names.includes(name))) {
      this.views = Object.fromEntries(Object.entries(this.views).filter(([name]) => names.includes(name)))
      publishMachines(this.views)
    }

    for (const name of reachable) {
      if (this.reading.has(name)) continue

      this.reading.add(name)
      this.cx.spawn(async () => {
        const view = await readMachine(name)

        this.reading.delete(name)
        this.views = { ...this.views, [name]: keepKnown(this.views[name], view) }
        publishMachines(this.views)
      })
    }
  }

  favicon(g: ProjectGroup): string | null {
    const directory = localDirectory(g)

    return directory === null ? null : (this.favicons.get(directory) ?? null)
  }

  findFavicons(groups: readonly ProjectGroup[]): void {
    for (const g of groups) {
      const directory = localDirectory(g)

      if (directory === null || this.favicons.has(directory)) continue

      this.favicons.set(directory, null)
      this.cx.spawn(async (task) => {
        const found = await favicon(directory).catch((): null => null)

        if (found === null) return

        this.favicons.set(directory, found)
        task.notify()
      })
    }
  }

  hover(id: string) {
    return (on: boolean, cx: Context): void => {
      if (on) this.hovered = id
      else if (this.hovered === id) this.hovered = null

      cx.notify()
    }
  }

  watchCtrl(held: boolean, cx: Context): void {
    if (!held) {
      this.ctrlAt = null

      if (this.hints) {
        this.hints = false
        cx.notify()
      }

      return
    }

    if (this.ctrlAt !== null) return

    const at = Date.now()

    this.ctrlAt = at
    this.cx.timer.after(HINT_MS, (later) => {
      if (this.ctrlAt !== at) return

      this.hints = true
      later.notify()
    })
  }

  render(): Element {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    this.selected = selected(groups)

    if (!checking()) {
      publishSessionTerminals(state.sessions)
      followProjects(groups, this.cx)
      this.findFavicons(groups)
      seeFinished(state.sessions)
    }

    return new ProjectsView(themeColors(), this).render(groups, state.note)
  }
}
