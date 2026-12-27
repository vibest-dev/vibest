import { archiveFailure, archiveOffer } from "@vibest/state/archive-failure"
import { confirmTitle } from "@vibest/state/confirm-text"
import { machineLinkRows, upgradeSpace } from "@vibest/state/machine-links"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { type MemberRow, sidebarRows } from "@vibest/state/sidebar-rows"
import { downEnvironments, hiddenTerminalNote, sameSession } from "@vibest/state/vibest-model"
import { pendingEnvironments } from "@vibest/state/watch-state"
import { type AsyncContext, type Context } from "gpui-kit"
import { checking, focused, notify, openOverlay, pickFolder, run, spaces, terminals } from "herdr"

import { confirmSessionArchive, confirmStop } from "../../shared/context-menu.ts"
import { firstStartNow, inTheMiddle, lastUsedProject } from "../../shared/first-start-now.ts"
import { noteLeadsToPage, pageSaysNote } from "../../shared/first-start.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { pinnedTerminals } from "../../shared/pinned-terminals.ts"
import { liveProjectTabs } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import {
  closeActiveTab,
  focusProjectTab,
  openProject,
  openTerminal,
  openTerminals,
  type Selected,
  selected,
  selectTabIndex,
  showBelowHub,
  showProjectHome,
  showTabs,
  projectPageKey,
  switchRecentTab,
  viewMode,
} from "../../shared/session-ui.ts"
import { addProject, archiveProject, SharedVibestState, VibestdError } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import type { ProjectsUi } from "./projects-view.ts"
import { cardClosed, NO_CARD, type RowCard, rowEntered, sidebarLeft } from "./row-card.ts"

const HINT_MS = 2000

export class Projects implements ProjectsUi {
  hovered: string | null
  card: RowCard
  hints: boolean
  ctrlAt: number | null
  selected: Selected | null
  feed: SharedVibestState
  cx: AsyncContext
  tiles: ProjectTiles
  pendingArchiveKey: string | null = null
  addedProjectId: string | null = null
  copiedLogin: string | null = null

  init(cx: AsyncContext): void {
    this.hovered = null
    this.card = NO_CARD
    this.hints = false
    this.ctrlAt = null
    this.tiles = new ProjectTiles(cx)
    this.pendingArchiveKey = null
    this.addedProjectId = null
    this.copiedLogin = null
    this.feed = new SharedVibestState()
    this.cx = cx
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

  showPage(): void {
    const group = inTheMiddle() === "terminal" ? lastUsedProject(projectGroups(this.feed.state)) : undefined

    if (group) showProjectHome(group)
    showBelowHub()
  }

  copyLogin(command: string, cx: Context): void {
    cx.write_to_clipboard(command)
    this.copiedLogin = command
    cx.notify()
  }

  upgrade(argv: readonly string[]): void {
    showTabs()
    const space = upgradeSpace(spaces())
    const name = argv.join(" ")

    if (space === null) run("space.new", { machine: "", tab: name, argv: [...argv] })
    else run("tab.new", { space, name, argv: [...argv] })
  }

  fold(projectKey: string, folded: boolean): void {
    const others = viewState.openProjects.get().filter((key) => key !== projectKey)

    viewState.openProjects.set(folded ? others : [...others, projectKey])
  }

  openRow(row: MemberRow, cx: Context): void {
    if (row.kind === "terminal") return openTerminal(row.shell)

    const state = this.feed.state

    if (focusProjectTab(row.projectKey, row.entry, projectGroups(state), state.sessions, cx)) return

    const live = state.sessions.find((s) => sameSession(s.session, row))
    const note = row.down ?? (live ? hiddenTerminalNote(state, live.session) : null)

    if (note) notify({ title: note, level: "warning" })
  }

  followAdded(groups: readonly ProjectGroup[]): void {
    if (this.addedProjectId === null) return

    const group = groups.find((g) =>
      g.members.some(
        (m) =>
          m.environmentId === this.feed.state.localEnvironmentId && m.project.project.projectId === this.addedProjectId,
      ),
    )

    if (!group) return

    this.addedProjectId = null

    openProject(group, this.cx)
  }

  archiveGroup(group: ProjectGroup, force = false): void {
    this.cx.spawn(async (task) => {
      for (const member of group.members) {
        const refused = await archiveProject(member.project.project.projectId, member.environmentId, force).then(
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
              title: confirmTitle("Archive", group.label),
              detail: "It still has live sessions. Archive them too?",
              command: { name: "vibest-sidebar.confirm-archive" },
            },
          })
        } else {
          notify({ title: archiveFailure(member.label), level: "error" })
        }

        break
      }

      if (projectPageKey() === group.key) showTabs()

      task.notify()
    })
  }

  command(name: string, cx: Context): void {
    const state = this.feed.state
    const groups = projectGroups(state)

    if (name.startsWith("archive:")) {
      const key = name.slice("archive:".length)
      const target = groups.find((g) => g.key === key)

      if (target) this.archiveGroup(target)

      return
    }

    if (name === "confirm-archive") {
      const key = this.pendingArchiveKey

      this.pendingArchiveKey = null
      const target = key ? groups.find((g) => g.key === key) : undefined

      if (target) this.archiveGroup(target, true)

      return
    }

    if (name === "add-project") return this.addProject()

    if (name === "confirm-stop") return confirmStop(this.cx)

    if (name === "confirm-session-archive") return confirmSessionArchive(this.cx)

    if (name === "recent") return switchRecentTab(groups, state.sessions, cx)

    if (name === "close_start_panel_or_space_tab" || name === "close-tab")
      return closeActiveTab(groups, state.sessions, cx)

    if (name === "close-pane") {
      if (viewMode() === "hub") return

      const terminal = focused()?.terminal ?? null

      if (viewMode() === "space" || !state.sessions.some((s) => s.address === terminal)) run("pane.close")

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

  hover(id: string) {
    return (on: boolean, cx: Context): void => {
      if (on) {
        this.hovered = id
        this.card = rowEntered(this.card, id)
      } else if (this.hovered === id) this.hovered = null

      cx.notify()
    }
  }

  get lastHovered(): string | null {
    return this.card.open
  }

  closeCard(cx: Context): void {
    this.card = cardClosed(this.card)
    cx.notify()
  }

  hoverSidebar(on: boolean): void {
    if (!on) this.card = sidebarLeft(this.card)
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

  sync() {
    const state = this.feed.state
    const groups = projectGroups(state)

    const watching = state.note === "" && !checking()
    this.selected = viewMode() === "project" ? selected(groups) : null

    if (!checking()) {
      this.tiles.find(groups)

      this.followAdded(groups)

      const page = projectPageKey()

      if (page !== null && state.note === "" && !groups.some((g) => g.key === page)) showTabs()
    }

    const linkRows = watching ? machineLinkRows(state.environments) : []

    const rows = sidebarRows({
      state,
      groups,
      tabs: liveProjectTabs({
        groups,
        pendingEnvironments: pendingEnvironments(state, this.feed.harnesses),
        downEnvironments: downEnvironments(state),
      }),
      openProjects: viewState.openProjects.get(),
      terminals: checking() ? [] : openTerminals(groups),
      pinnedTerminals: pinnedTerminals(terminals()),
      selected: this.selected,
    })

    const connected = state.note === ""
    const start = connected || checking() ? null : firstStartNow(state, inTheMiddle())

    return {
      rows,
      linkRows,
      note: start && pageSaysNote(start) ? "" : state.note,
      connected,
      noteLeadsToPage: start !== null && noteLeadsToPage(start),
    }
  }
}
