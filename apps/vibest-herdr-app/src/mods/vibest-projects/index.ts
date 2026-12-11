import { ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import {
  appHome,
  checking,
  exec,
  focused,
  hc,
  machines,
  nextCommand,
  notify,
  openOverlay,
  pickFolder,
  run,
  spaces,
} from "herdr"

import { consumeProjectArchiveAction, processContextAction } from "../../shared/context-menu.ts"
import { type ProjectGroup, projectGroups } from "../../shared/project-groups.ts"
import { FAVICONS, type MarkChoice } from "../../shared/project-mark.ts"
import {
  closeActiveTab,
  followProjects,
  followSpace,
  newTop,
  openProject,
  processNewAction,
  seeFinished,
  type Selected,
  selected,
  selectTabIndex,
  selectSpace,
  showTabs,
  startRequest,
  switchRecentTab,
  viewMode,
} from "../../shared/session-ui.ts"
import { switchProjects, switcherClosed, takeProjectSwitch } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL } from "../../shared/vibest-model.ts"
import { addMachine, addProject, archiveProject, SharedVibestState, VibestdError } from "../../shared/vibest-source.ts"
import { switchChoice } from "../../shared/view-state-slots.ts"
import { viewState } from "../../shared/view-state.ts"
import { archiveFailure, archiveOffer } from "./archive-failure.ts"
import {
  type ConnectAttempts,
  type HerdrMachineRow,
  machineLinkRows,
  machineLinks,
  openAttempts,
  refusedAttempt,
  sshTarget,
} from "./machine-links.ts"
import { sidebarRevealIndex } from "./sidebar-reveal.ts"
import Spaces from "./spaces.js"
import { type ProjectsUi, ProjectsView } from "./view.ts"

const HINT_MS = 2000
const ICONS = "cache/vibest-icons"

const COPY_FIRST =
  'to=$1; shift; for f in "$@"; do [ -f "$f" ] || continue; ext=${f##*.}; mkdir -p "${to%/*}"; cmp -s "$f" "$to.$ext" || cp "$f" "$to.$ext"; printf %s "$ext"; exit 0; done'

const favicon = async (directory: string): Promise<string | null> => {
  const name = `${ICONS}/${directory.replaceAll(/[^A-Za-z0-9]+/g, "_")}`
  const candidates = FAVICONS.map((file) => `${directory}/${file}`)
  const copied = await exec("sh", ["-c", COPY_FIRST, "favicon", `${appHome()}/${name}`, ...candidates])

  return copied.stdout ? `${name}.${copied.stdout}` : null
}

interface HerdrMachineListing {
  readonly machines?: readonly HerdrMachineRow[]
}

const connectToVibest = async (name: string): Promise<void> => {
  const listed = await hc(["machine", "ls", "--json"])
  const listing: HerdrMachineListing = listed.code === 0 ? JSON.parse(listed.stdout) : {}
  const target = sshTarget(listing.machines ?? [], name)

  if (target === null) throw new Error(`herdr has no ssh target for ${name}`)

  await addMachine(name, target)
}

const herdrMachineNames = (): (string | null)[] => machines().map((m) => m.name)

const localDirectory = (g: ProjectGroup): string | null =>
  g.members.find((m) => m.machine === LOCAL)?.project.directory ?? null

export default class Projects extends View implements ProjectsUi {
  hovered: string | null
  hints: boolean
  ctrlAt: number | null
  selected: Selected | null
  feed: SharedVibestState
  spaces: Spaces
  scroll: ScrollHandle
  revealedAt: number
  cx: AsyncContext
  marks: Record<string, MarkChoice>
  favicons: Map<string, string | null>
  seenSent: Set<string>
  pendingArchiveKey: string | null = null
  addedProjectId: string | null = null
  connectAttempts: ConnectAttempts = new Map()
  copiedLogin: string | null = null

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.hovered = null
    this.hints = false
    this.ctrlAt = null
    this.marks = { ...viewState.projectMarks.get() }
    this.favicons = new Map()
    this.seenSent = new Set()
    this.pendingArchiveKey = null
    this.addedProjectId = null
    this.connectAttempts = new Map()
    this.copiedLogin = null
    this.feed = new SharedVibestState()
    this.spaces = new Spaces()
    this.spaces.init(undefined, cx)
    this.scroll = ScrollHandle.new()
    this.revealedAt = -1
    this.cx = cx

    if (checking()) return

    switcherClosed(null)
    cx.spawn(async (task) => {
      for (;;) this.command(await nextCommand(), task)
    })
  }

  addProject(): void {
    this.cx.spawn(async (task) => {
      const directory = await pickFolder({ prompt: "Add project" })

      if (directory === null) return

      const projectId = await addProject(directory).catch((): null => null)

      if (projectId === null) {
        notify({ title: "Couldn't add the project", level: "error" })

        return
      }

      this.addedProjectId = projectId
      task.notify()
    })
  }

  connectMachine(name: string, cx: Context): void {
    this.connectAttempts = new Map([...this.connectAttempts, [name, "connecting"]])
    cx.notify()
    this.cx.spawn(async (task) => {
      const refused = await connectToVibest(name).then(
        (): null => null,
        (err: Error) => refusedAttempt("tag" in err ? String(err.tag) : ""),
      )

      if (refused !== null) this.connectAttempts = new Map([...this.connectAttempts, [name, refused]])

      task.notify()
    })
  }

  copyLogin(command: string, cx: Context): void {
    cx.write_to_clipboard(command)
    this.copiedLogin = command
    cx.notify()
  }

  startAdded(groups: readonly ProjectGroup[]): void {
    const group = groups.find((g) => g.members.some((m) => m.project.id === this.addedProjectId))

    if (!group) return

    this.addedProjectId = null

    if (group.tops.length === 0) newTop(group, false)
    else openProject(group, this.cx)
  }

  archiveGroup(group: ProjectGroup, force = false): void {
    this.cx.spawn(async (task) => {
      for (const member of group.members) {
        const refused = await archiveProject(member.project.id, member.machine, force).then(
          (): null => null,
          (err: Error) => err,
        )

        if (refused === null) continue

        if (refused instanceof VibestdError && archiveOffer(force, refused) === "confirm") {
          this.pendingArchiveKey = group.key
          openOverlay({
            mod: "confirm",
            kind: "dialog",
            width: 420,
            height: 185,
            props: {
              title: `Archive ${group.label}?`,
              detail: "It still has live sessions. Archive them too?",
              command: { name: "vibest-projects.confirm-archive" },
            },
          })
        } else {
          notify({ title: archiveFailure(member.machine), level: "error" })
        }

        break
      }

      if (startRequest()?.key === group.key) showTabs()

      task.notify()
    })
  }

  command(name: string, cx: Context): void {
    const state = this.feed.state
    const groups = projectGroups(state)

    if (name === "confirm-archive") {
      const key = this.pendingArchiveKey

      this.pendingArchiveKey = null
      const target = key ? groups.find((g) => g.key === key) : undefined

      if (target) this.archiveGroup(target, true)

      return
    }

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "switch") return switchProjects(1)

    if (name === "switch-back") return switchProjects(-1)

    if (name === "close-tab") return closeActiveTab(groups, state.sessions, cx)

    if (name === "close-pane") {
      const terminal = focused()?.terminal ?? null

      if (viewMode() === "space" || !state.sessions.some((s) => s.terminal === terminal)) run("pane.close")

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

  followSwitch(groups: readonly ProjectGroup[]): void {
    const key = takeProjectSwitch()

    if (key === null) return

    const choice = switchChoice(
      key,
      groups.map((g) => g.key),
      spaces().map((s) => s.id),
    )

    if (choice === "project") {
      const group = groups.find((g) => g.key === key)

      if (group) openProject(group, this.cx)

      return
    }

    if (choice === "space") selectSpace(key)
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
    const state = this.feed.state
    const groups = projectGroups(state)

    const watching = state.note === "" && !checking()
    const links = watching ? machineLinks(herdrMachineNames(), state.machines) : []

    this.connectAttempts = openAttempts(this.connectAttempts, links)
    this.selected = viewMode() === "project" ? selected(groups) : null

    if (!checking()) {
      followProjects(groups, this.cx)
      this.followSwitch(groups)
      followSpace()
      this.findFavicons(groups)
      seeFinished(state.sessions, this.seenSent)

      if (this.addedProjectId !== null) this.startAdded(groups)

      const starting = startRequest()

      if (starting !== null && state.note === "" && !groups.some((g) => g.key === starting.key)) showTabs()
      processNewAction(this.cx)
      processContextAction(groups, state.sessions, this.cx)

      const action = consumeProjectArchiveAction()

      if (action?.kind === "archive-project") {
        const target = groups.find((g) => g.key === action.projectKey)

        if (target) this.archiveGroup(target)
      }
    }

    const linkRows = machineLinkRows(links, this.connectAttempts)
    const spaceList = this.spaces.render()
    const chosen = this.selected
    const projectIndex = chosen === null ? -1 : groups.findIndex((g) => g.key === chosen.group.key)

    const revealIndex = sidebarRevealIndex(
      groups.length,
      linkRows.length,
      projectIndex,
      viewMode() === "space" ? spaceList.activeAt : -1,
    )

    if (revealIndex !== this.revealedAt) {
      this.revealedAt = revealIndex

      if (revealIndex >= 0) this.scroll.scroll_to_item(revealIndex)
    }

    return new ProjectsView(themeColors(), this).render(
      groups,
      linkRows,
      state.note,
      spaceList,
      this.scroll,
      revealIndex,
    )
  }
}
