import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import {
  appHome,
  checking,
  exec,
  focused,
  machines,
  nextCommand,
  notify,
  openOverlay,
  run,
  setShared,
  shared,
} from "herdr"

import {
  type ArchivedProjectItem,
  daemonArchivedItem,
  mergeArchivedItems,
  parseArchivedKeys,
  partitionProjectGroups,
  projectArchivePlan,
  serializeArchivedKeys,
} from "../../shared/archived-projects.ts"
import { consumeProjectArchiveAction } from "../../shared/context-menu.ts"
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
  showTabs,
  startRequest,
  switchRecentTab,
} from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import {
  archiveProject,
  everywhere,
  isUnsupportedRouteError,
  keepKnown,
  listArchivedProjects,
  machineViews,
  publishMachines,
  readMachine,
  unarchiveProject,
  VibestFeed,
} from "../../shared/vibest-source.ts"
import { type MachineView, pruneMachineViews } from "../../shared/watch-state.ts"
import { type ProjectsUi, ProjectsView } from "./view.ts"

const MACHINES_MS = 30_000
const HINT_MS = 2000
const MARKS = "vibest.project-marks"
const KINDS = "vibest.machine-kinds"
const ARCHIVED_KEY = "vibest.archived-projects"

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
  localArchived: Set<string>
  daemonArchived: Map<string, ArchivedProjectItem[]>
  readingArchived: Set<string>
  archivedOpen = false
  pendingArchiveKey: string | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.hints = false
    this.ctrlAt = null
    this.marks = savedMarks()
    this.favicons = new Map()
    this.views = machineViews()
    this.reading = new Set()
    this.probed = new Set()
    this.localArchived = parseArchivedKeys(String(localStorage.getItem(ARCHIVED_KEY) ?? shared(ARCHIVED_KEY) ?? ""))
    this.daemonArchived = new Map()
    this.readingArchived = new Set()
    this.archivedOpen = false
    this.pendingArchiveKey = null
    this.feed = new VibestFeed()
    this.cx = cx

    if (checking()) return

    setShared(ARCHIVED_KEY, serializeArchivedKeys(this.localArchived))
    hydrateProjectTabs()
    this.feed.start(cx)

    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })

    publishKinds(JSON.parse(localStorage.getItem(KINDS) ?? "{}"))
    this.readMachines()
    this.refreshDaemonArchived()
    cx.timer.every(MACHINES_MS, () => this.readMachines())
  }

  saveLocalArchived(): void {
    const raw = serializeArchivedKeys(this.localArchived)

    localStorage.setItem(ARCHIVED_KEY, raw)
    setShared(ARCHIVED_KEY, raw)
  }

  reachableMachines(): string[] {
    const remote = machines().flatMap((m) => (m.name === null || m.layout === "unavailable" ? [] : [m.name]))

    return [LOCAL, ...remote]
  }

  refreshDaemonArchived(machineNames?: readonly string[]): void {
    if (checking()) return

    const targets = machineNames ?? this.reachableMachines()

    for (const machine of targets) {
      if (this.readingArchived.has(machine)) continue

      this.readingArchived.add(machine)
      this.cx.spawn(async (task) => {
        try {
          const rows = await listArchivedProjects(machine)

          this.daemonArchived.set(
            machine,
            rows.map((row) => daemonArchivedItem(row, machine)),
          )
          task.notify()
        } catch {
          return
        } finally {
          this.readingArchived.delete(machine)
        }
      })
    }
  }

  toggleArchived(cx: Context): void {
    this.archivedOpen = !this.archivedOpen

    if (this.archivedOpen) this.refreshDaemonArchived()

    cx.notify()
  }

  archiveGroup(group: ProjectGroup, confirmed = false): void {
    const plan = projectArchivePlan(group)

    if (plan.kind === "confirm" && !confirmed) {
      this.pendingArchiveKey = group.key
      openOverlay({
        mod: "confirm",
        kind: "dialog",
        width: 420,
        height: 185,
        props: {
          title: `Archive ${group.label}?`,
          detail: `This will archive ${plan.liveCount} active ${plan.liveCount === 1 ? "session" : "sessions"} in ${group.label} and move the project to Archived.`,
          command: { name: "vibest-projects.confirm-archive" },
        },
      })

      return
    }

    this.cx.spawn(async (task) => {
      let usedLocalFallback = false
      let daemonSucceeded = false
      let hasRemote = false
      let errorMsg = ""

      for (const member of group.members) {
        if (member.machine !== LOCAL) hasRemote = true

        try {
          await archiveProject(member.project.id, member.machine, true)
          daemonSucceeded = true
        } catch (err) {
          if (err instanceof Error && isUnsupportedRouteError(err)) {
            usedLocalFallback = true
          } else {
            errorMsg = err instanceof Error ? err.message : String(err)
          }
        }
      }

      if (errorMsg !== "" && !daemonSucceeded && !usedLocalFallback) {
        notify({ title: "Could not archive project", body: errorMsg, level: "error" })

        return
      }

      if (usedLocalFallback) {
        this.localArchived.add(group.key)
        this.saveLocalArchived()
      }

      if (errorMsg !== "") {
        notify({ title: "Could not archive project", body: errorMsg, level: "error" })
      }

      if (startRequest()?.key === group.key) showTabs()

      if (daemonSucceeded) {
        this.refreshDaemonArchived()

        if (hasRemote) this.readMachines()
      }

      task.notify()
    })
  }

  restoreArchived(item: ArchivedProjectItem, cx: Context): void {
    if (this.localArchived.delete(item.key)) this.saveLocalArchived()

    if (item.source === "daemon") {
      this.cx.spawn(async (task) => {
        try {
          await unarchiveProject(item.projectId, item.machine)
          this.refreshDaemonArchived([item.machine])

          if (item.machine !== LOCAL) this.readMachines()
        } catch (err) {
          if (!(err instanceof Error && isUnsupportedRouteError(err))) {
            notify({
              title: "Could not restore project",
              body: err instanceof Error ? err.message : String(err),
              level: "error",
            })
          }
        } finally {
          task.notify()
        }
      })
    }

    cx.notify()
  }

  command(name: string, cx: Context): void {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)
    const { visible } = partitionProjectGroups(groups, this.localArchived)

    if (name === "confirm-archive") {
      const key = this.pendingArchiveKey

      this.pendingArchiveKey = null
      const target = key ? groups.find((g) => g.key === key) : undefined

      if (target) this.archiveGroup(target, true)

      return
    }

    if (name === "recent") return switchRecentTab(visible, state.sessions, cx)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name === "close-pane") {
      if (!isProjectTab(focused()?.tab)) run("pane.close")

      return
    }

    if (name.startsWith("project:")) {
      const group = visible[Number(name.slice("project:".length)) - 1]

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
    const pruned = pruneMachineViews(this.views, all)

    if (Object.keys(pruned).length !== Object.keys(this.views).length) {
      this.views = pruned
      publishMachines(this.views)
    }

    for (const name of reachable) {
      if (this.reading.has(name)) continue

      this.reading.add(name)
      this.cx.spawn(async () => {
        const view = await readMachine(name)

        this.reading.delete(name)
        this.views = pruneMachineViews({ ...this.views, [name]: keepKnown(this.views[name], view) }, machines())
        publishMachines(this.views)
      })
    }

    this.refreshDaemonArchived([LOCAL, ...reachable])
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

  render(cx: Context): Element {
    const state = everywhere(this.feed.state)
    const groups = projectGroups(state)
    const { visible, localArchived } = partitionProjectGroups(groups, this.localArchived)
    const archived = mergeArchivedItems(localArchived, [...this.daemonArchived.values()].flat())

    this.selected = selected(groups)

    if (!checking()) {
      publishSessionTerminals(state.sessions)
      followProjects(groups, this.cx)
      this.findFavicons(visible)
      seeFinished(state.sessions)

      const action = consumeProjectArchiveAction()

      if (action?.kind === "archive-project") {
        const target = groups.find((g) => g.key === action.projectKey)

        if (target) this.archiveGroup(target)
      } else if (action?.kind === "unarchive-project") {
        this.restoreArchived(action.item, cx)
      }
    }

    return new ProjectsView(themeColors(), this).render(visible, archived, state.note)
  }
}
