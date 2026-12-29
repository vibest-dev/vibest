import { archiveFailure, archiveOffer } from "@vibest/state/archive-failure"
import { confirmTitle } from "@vibest/state/confirm-text"
import { machineLinkRows, upgradeSpace } from "@vibest/state/machine-links"
import { fullName, type ProjectGroup } from "@vibest/state/project-groups"
import { type MemberRow, sidebarRows } from "@vibest/state/sidebar-rows"
import { downEnvironments, hiddenTerminalNote, sameSession } from "@vibest/state/vibest-model"
import { pendingEnvironments } from "@vibest/state/watch-state"
import { InputState } from "gpui-base"
import { type AsyncContext, type Context } from "gpui-kit"
import { checking, focused, notify, openOverlay, run, setShared, shared, spaces, terminals } from "herdr"

import { awayLine } from "../../shared/away-line.ts"
import { confirmSessionArchive, confirmStop } from "../../shared/context-menu.ts"
import { firstStartNow, inTheMiddle } from "../../shared/first-start-now.ts"
import { noteLeadsToPage, pageSaysNote } from "../../shared/first-start.ts"
import { projectGroups } from "../../shared/hc-tabs.ts"
import { pinnedTerminals } from "../../shared/pinned-terminals.ts"
import { liveProjectTabs, type LiveProjectTabsInput, renameSessionTab } from "../../shared/project-tabs-store.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import {
  askStartVibest,
  closeActiveTab,
  focusProjectTab,
  openProject,
  openProjectOn,
  openTerminal,
  openTerminals,
  type Selected,
  selected,
  selectTabIndex,
  showTabs,
  startProjectTask,
  startProjectTerminal,
  projectPageKey,
  switchRecentTab,
  viewMode,
} from "../../shared/session-ui.ts"
import { COMMAND_DIALOG_WIDTH, DIALOG_WIDTH } from "../../shared/tokens.ts"
import { archiveProject, SharedVibestState, VibestdError } from "../../shared/vibest-source.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { viewState } from "../../shared/view-state.ts"
import type { ProjectsUi } from "./projects-view.ts"
import {
  CARD_DELAY,
  CARD_STAY,
  CARD_SWITCH,
  cardClosed,
  cardEntered,
  cardExpired,
  cardShown,
  cardSwitch,
  NO_CARD,
  type RowCard,
  rowEntered,
  rowLeft,
  sidebarLeft,
} from "./row-card.ts"

const HINT_MS = 2000

interface EditingSession {
  readonly projectKey: string
  readonly tabKey: string
  readonly now: string
}

export class Projects implements ProjectsUi {
  hovered: string | null
  cardOver: string | null
  card: RowCard
  shownToken: number
  switchToken: number
  expireToken: number
  hints: boolean
  ctrlAt: number | null
  selected: Selected | null
  feed: SharedVibestState
  cx: AsyncContext
  tiles: ProjectTiles
  pendingArchiveKey: string | null = null
  addedProject: { readonly environmentId: string; readonly projectId: string } | null = null
  copiedLogin: string | null = null
  editing: EditingSession | null = null
  renameInput: InputState | null = null
  private renameFocused = false

  init(cx: AsyncContext): void {
    this.hovered = null
    this.cardOver = null
    this.card = NO_CARD
    this.shownToken = 0
    this.switchToken = 0
    this.expireToken = 0
    this.hints = false
    this.ctrlAt = null
    this.tiles = new ProjectTiles(cx)
    this.pendingArchiveKey = null
    this.addedProject = null
    this.copiedLogin = null
    this.editing = null
    this.renameFocused = false
    this.renameInput = InputState.new()
    this.renameInput.on("focus", () => {
      this.renameFocused = true
    })
    this.renameInput.on("submit", (_e, submitCx) => this.commitRename(submitCx))
    this.renameInput.on("blur", (_e, blurCx) => {
      if (this.renameFocused) this.cancelRename(blurCx)
    })
    this.feed = new SharedVibestState()
    this.cx = cx
  }

  release(): void {
    this.renameInput?.release()
    this.renameInput = null
    this.editing = null
    this.renameFocused = false
  }

  get editingKey(): string | null {
    return this.editing?.tabKey ?? null
  }

  startRename(projectKey: string, tabKey: string, now: string): void {
    if (viewState.foldedProjects.get().includes(projectKey)) this.fold(projectKey, false)

    this.cardOver = null
    this.card = cardClosed(this.card)
    this.renameFocused = false
    this.editing = { projectKey, tabKey, now }

    this.cx.spawn(async (task) => {
      await task.sleep(0)

      const input = this.renameInput

      if (this.editing?.tabKey !== tabKey || input === null) return

      input.set_value(now)
      input.set_selected_range({ start: 0, end: now.length })
      input.focus()
      task.notify()
    })
  }

  private liveTabsInput(groups = projectGroups(this.feed.state)): LiveProjectTabsInput {
    const state = this.feed.state

    return {
      groups,
      pendingEnvironments: pendingEnvironments(state, this.feed.harnesses),
      downEnvironments: downEnvironments(state),
    }
  }

  commitRename(cx: Context): void {
    const editing = this.editing
    const input = this.renameInput

    if (editing === null || input === null) return

    const typed = input.value().trim()

    this.editing = null
    this.renameFocused = false
    input.set_value("")
    input.blur()

    if (typed !== editing.now) {
      renameSessionTab(this.liveTabsInput(), editing.projectKey, editing.tabKey, typed === "" ? null : typed)
    }

    cx.notify()
  }

  cancelRename(cx: Context): void {
    if (this.editing === null) return

    this.editing = null
    this.renameFocused = false
    this.renameInput?.set_value("")
    this.renameInput?.blur()
    cx.notify()
  }

  private followRename(): void {
    const raw = shared(SIGNAL.renameSession)

    if (!raw) return

    setShared(SIGNAL.renameSession, null)

    let parsed: { readonly projectKey?: string; readonly tabKey?: string; readonly now?: string }

    try {
      parsed = JSON.parse(String(raw))
    } catch {
      return
    }

    if (parsed.projectKey && parsed.tabKey) {
      this.startRename(parsed.projectKey, parsed.tabKey, String(parsed.now ?? ""))
    }
  }

  addProject(): void {
    openOverlay({
      mod: "vibest-add-project",
      kind: "dialog",
      width: COMMAND_DIALOG_WIDTH,
      height: 656,
    })
  }

  showPage(): void {
    askStartVibest()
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
    const others = viewState.foldedProjects.get().filter((key) => key !== projectKey)

    viewState.foldedProjects.set(folded ? [...others, projectKey] : others)
  }

  openRow(row: MemberRow, cx: Context): void {
    if (row.kind === "terminal") return openTerminal(row.shell)

    const state = this.feed.state

    if (focusProjectTab(row.projectKey, row.entry, projectGroups(state), state.sessions, cx)) return

    const live = state.sessions.find((s) => sameSession(s.session, row))

    const note =
      awayLine(state.environments, row.environmentId) ?? (live ? hiddenTerminalNote(state, live.session) : null)

    if (note) notify({ title: note, level: "warning" })
  }

  startTerminal(group: ProjectGroup, cx: Context): void {
    this.closeCard(cx)
    startProjectTerminal(this.cx, group)
  }

  startTask(group: ProjectGroup, cx: Context): void {
    this.closeCard(cx)
    startProjectTask(group, cx)
  }

  followAdded(groups: readonly ProjectGroup[]): void {
    const raw = shared(SIGNAL.addedProject)

    if (raw) {
      setShared(SIGNAL.addedProject, null)

      try {
        const parsed: { readonly environmentId?: string; readonly projectId?: string } = JSON.parse(String(raw))

        if (parsed.environmentId && parsed.projectId) {
          this.addedProject = { environmentId: parsed.environmentId, projectId: parsed.projectId }
        }
      } catch {}
    }

    if (this.addedProject === null) return

    const { environmentId, projectId } = this.addedProject

    const group = groups.find((g) =>
      g.members.some((m) => m.environmentId === environmentId && m.project.project.projectId === projectId),
    )

    if (!group) return

    this.addedProject = null

    openProjectOn(group, environmentId, this.cx)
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
            width: DIALOG_WIDTH,
            height: 185,
            props: {
              title: confirmTitle("Archive", fullName(group)),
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
      if (viewMode() === "hub" || viewMode() === "first") return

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

  scheduleShown(id: string, delay = CARD_DELAY): void {
    const token = ++this.shownToken

    this.cx.timer.after(delay, (later) => {
      if (this.shownToken !== token || this.card.open !== id) return

      if (this.hovered !== id && this.cardOver !== id) return

      this.card = cardShown(this.card, id)
      later.notify()
    })
  }

  scheduleSwitch(id: string): void {
    const token = ++this.switchToken

    this.cx.timer.after(CARD_SWITCH, (later) => {
      if (this.switchToken !== token || this.card.pending !== id || this.hovered !== id) return

      this.card = cardSwitch(this.card, id)
      this.scheduleShown(id, CARD_DELAY - CARD_SWITCH)
      later.notify()
    })
  }

  scheduleExpire(id: string): void {
    const token = ++this.expireToken

    this.cx.timer.after(CARD_STAY, (later) => {
      if (this.expireToken !== token || this.card.open !== id) return

      if (this.hovered === id || this.cardOver === id) return

      const promoted = this.card.pending

      this.card = cardExpired(this.card, id)

      if (promoted !== null) this.scheduleShown(promoted, CARD_DELAY - CARD_STAY)

      later.notify()
    })
  }

  hover(id: string) {
    return (on: boolean, cx: Context): void => {
      if (this.editing !== null) return

      if (on) {
        this.hovered = id
        const prevOpen = this.card.open

        this.card = rowEntered(this.card, id)

        if (this.card.open === id && prevOpen !== id) this.scheduleShown(id)
        else if (this.card.pending === id) this.scheduleSwitch(id)
      } else {
        if (this.hovered === id) this.hovered = null

        const wasShown = this.card.open === id && this.card.shown

        this.card = rowLeft(this.card, id)

        if (wasShown && this.cardOver !== id) this.scheduleExpire(id)
      }

      cx.notify()
    }
  }

  hoverCard(id: string) {
    return (on: boolean, cx: Context): void => {
      if (on) {
        this.cardOver = id
        this.card = cardEntered(this.card, id)
      } else {
        if (this.cardOver === id) this.cardOver = null

        if (this.card.open === id && this.hovered !== id) this.scheduleExpire(id)
      }

      cx.notify()
    }
  }

  get lastHovered(): string | null {
    return this.card.open
  }

  closeCard(cx: Context): void {
    this.cardOver = null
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
      this.followRename()

      const page = projectPageKey()

      if (page !== null && state.note === "" && !groups.some((g) => g.key === page)) showTabs()
    }

    const linkRows = watching ? machineLinkRows(state.environments) : []

    const rows = sidebarRows({
      state,
      groups,
      tabs: liveProjectTabs(this.liveTabsInput(groups)),
      foldedProjects: viewState.foldedProjects.get(),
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
