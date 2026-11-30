import { InputState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { appHome, checking, exec, focused, machines, nextCommand, run } from "herdr"

import { machineKinds, probeMachine, publishKinds } from "../../shared/machine-icons.ts"
import { type ProjectGroup, projectGroups } from "../../shared/project-groups.ts"
import { chosenText, FAVICONS, type Hex, type MarkChoice } from "../../shared/project-mark.ts"
import { publishFavicons, publishMarks, savedMarks } from "../../shared/project-marks-store.ts"
import { isProjectTab } from "../../shared/project-space.ts"
import {
  closeActiveTab,
  followProjects,
  seeFinished,
  type Selected,
  selected,
  selectWorkingTabIndex,
  switchRecentWorkingEntry,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { everywhere, publishMachines, readMachine, VibestFeed } from "../../shared/vibest-source.ts"
import type { MachineView } from "../../shared/watch-state.ts"
import { hydrateWorkingSet } from "../../shared/working-set-store.ts"
import { type ProjectsUi, ProjectsView } from "./view.ts"

const CLOCK_MS = 30_000
const MACHINES_MS = 15_000
const FOLDED = "vibest.project-folded"
const KINDS = "vibest.machine-kinds"

const savedFolded = (): Set<string> => {
  const keys: string[] = JSON.parse(localStorage.getItem(FOLDED) ?? "[]")

  return new Set(keys)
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
  selected: Selected | null
  now: number
  feed: VibestFeed
  cx: AsyncContext
  marks: Record<string, MarkChoice>
  favicons: Map<string, string | null>
  editing: string | null
  input: InputState
  foldedKeys: Set<string>
  views: Record<string, MachineView>
  reading: Set<string>
  probed: Set<string>
  allKeys: Set<string>

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.marks = savedMarks()
    this.favicons = new Map()
    this.editing = null
    this.foldedKeys = savedFolded()
    this.views = {}
    this.reading = new Set()
    this.probed = new Set()
    this.allKeys = new Set()
    this.input = InputState.new({ placeholder: "Aa" })
    this.input.on("change", (_e, changed) => {
      if (this.editing !== null) this.choose(this.editing, { text: chosenText(this.input.value()) }, changed)
    })
    this.input.on("submit", (_e, done) => {
      this.editing = null
      done.notify()
    })
    this.now = Date.now()
    this.feed = new VibestFeed()
    this.cx = cx

    if (checking()) return

    publishMarks(this.marks)
    hydrateWorkingSet()
    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })

    publishKinds(JSON.parse(localStorage.getItem(KINDS) ?? "{}"))
    this.readMachines()
    cx.timer.every(MACHINES_MS, () => this.readMachines())

    cx.timer.every(CLOCK_MS, (ticked) => {
      this.now = Date.now()
      ticked.notify()
    })
  }

  command(name: string, cx: Context): void {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    if (name === "recent") return switchRecentWorkingEntry(groups, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name === "close-pane") {
      if (!isProjectTab(focused()?.tab)) run("pane.close")

      return
    }

    if (name.startsWith("tab:")) {
      const index = Number(name.slice("tab:".length))

      if (Number.isInteger(index)) selectWorkingTabIndex(index, groups, state.sessions, cx)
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
    const names = machines().flatMap((m) => (m.name === null ? [] : [m.name]))

    this.probeKinds(names)
    const known = Object.keys(this.views)

    if (known.some((name) => !names.includes(name))) {
      this.views = Object.fromEntries(Object.entries(this.views).filter(([name]) => names.includes(name)))
      publishMachines(this.views)
    }

    for (const name of names) {
      if (this.reading.has(name)) continue

      this.reading.add(name)
      this.cx.spawn(async () => {
        const view = await readMachine(name)

        this.reading.delete(name)
        this.views = { ...this.views, [name]: view }
        publishMachines(this.views)
      })
    }
  }

  folded(key: string): boolean {
    return this.foldedKeys.has(key)
  }

  fold(key: string, cx: Context): void {
    if (!this.foldedKeys.delete(key)) this.foldedKeys.add(key)

    localStorage.setItem(FOLDED, JSON.stringify([...this.foldedKeys]))
    cx.notify()
  }

  allShown(key: string): boolean {
    return this.allKeys.has(key)
  }

  showAll(key: string, cx: Context): void {
    if (!this.allKeys.delete(key)) this.allKeys.add(key)

    cx.notify()
  }

  favicon(g: ProjectGroup): string | null {
    const directory = localDirectory(g)

    return directory === null ? null : (this.favicons.get(directory) ?? null)
  }

  syncFavicons(groups: readonly ProjectGroup[]): void {
    const entries: [string, string][] = []

    for (const g of groups) {
      const found = this.favicon(g)

      if (found !== null) entries.push([g.key, found])
    }

    publishFavicons(Object.fromEntries(entries))
  }

  findFavicons(groups: readonly ProjectGroup[]): void {
    this.syncFavicons(groups)

    for (const g of groups) {
      const directory = localDirectory(g)

      if (directory === null || this.favicons.has(directory)) continue

      this.favicons.set(directory, null)
      this.cx.spawn(async (task) => {
        const found = await favicon(directory).catch((): null => null)

        if (found === null) return

        this.favicons.set(directory, found)
        this.syncFavicons(projectGroups(everywhere(this.feed.state)))
        task.notify()
      })
    }
  }

  choose(key: string, choice: MarkChoice | null, cx: Context): void {
    const { [key]: before, ...others } = this.marks

    const { text, color } = { ...before, ...choice }
    const kept: MarkChoice = { text: text || undefined, color }

    this.marks = choice && (text || color) ? { ...others, [key]: kept } : others
    publishMarks(this.marks)
    cx.notify()
  }

  colour(key: string, color: Hex | null, cx: Context): void {
    if (color !== null) return this.choose(key, { color }, cx)

    this.editing = null
    this.choose(key, null, cx)
  }

  edit(key: string, cx: Context): void {
    this.editing = this.editing === key ? null : key
    this.input.set_value(this.marks[key]?.text ?? "")

    if (this.editing !== null) this.input.focus()

    cx.notify()
  }

  hover(id: string) {
    return (on: boolean, cx: Context): void => {
      if (on) this.hovered = id
      else if (this.hovered === id) this.hovered = null

      cx.notify()
    }
  }

  render(): Element {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)

    this.selected = selected(groups)

    if (!checking()) {
      followProjects(groups, this.cx)
      this.findFavicons(groups)
      seeFinished(state.sessions)
    }

    return new ProjectsView(themeColors(), this).render(groups, state.note)
  }
}
