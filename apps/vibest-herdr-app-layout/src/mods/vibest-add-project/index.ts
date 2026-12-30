import {
  type ChooserAction,
  chooserHosts,
  type ChooserList,
  type ChooserRow,
  ChooserState,
  cloneErrorLine,
  type DirState,
  type HostOption,
  isHostConnected,
  isLeafAction,
  normalizePath,
  parentDir,
  projectParents,
  rowPath,
  treeKey,
} from "@vibest/state/folder-chooser"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { InputState, ScrollHandle } from "gpui-base"
import { type AsyncContext, type Context, type Element, type FocusHandle, type KeyEvent, View } from "gpui-kit"
import { checking, closeOverlay, home, props, setShared, window } from "herdr"

import { projectGroups } from "../../shared/hc-tabs.ts"
import { panelProject } from "../../shared/project-selection.ts"
import { ProjectTiles } from "../../shared/project-tile.ts"
import { openProjectOn } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import {
  addProject,
  cloneProject,
  listDirectory,
  listProjectSuggestions,
  SharedVibestState,
  unknownTo,
  VibestdError,
} from "../../shared/vibest-source.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { HostMenu } from "./host-menu.ts"
import { orderHosts } from "./hosts.ts"
import {
  edgeKey,
  enterOutcome,
  leftOutcome,
  pageKey,
  rightOutcome,
  stepDownKey,
  stepUpKey,
  typeaheadKey,
} from "./keys.ts"
import { addProjectView, buildBody, type CloningState, SLOW_DIR_MS } from "./view.ts"

interface AddProjectProps {
  readonly overlay?: string
}

interface HostProjects {
  readonly dirs: ReadonlySet<string>
  readonly parents: readonly string[]
  readonly lastDir: string | null
}

interface CurrentList {
  readonly hostId: string
  readonly hp: HostProjects
  readonly listed: ChooserList
}

const TYPEAHEAD_MS = 800
const DEFAULT_PLACEHOLDER = "Search, or enter a path or Git URL"
const URL_PLACEHOLDER = "Git URL"
const UNSUPPORTED_PLACEHOLDER = "Enter a path or Git URL"

const given = (): AddProjectProps => props() ?? {}

const classifyDirError = (error: Error): DirState => {
  if (error instanceof VibestdError) {
    if (error.tag === "DirectoryUnreadable" || error.status === 403) return { kind: "unreadable" }

    if (error.tag === "DirectoryNotFound" || error.status === 404) return { kind: "not_found" }
  }

  return { kind: "failed", message: error.message }
}

export default class AddProject extends View {
  isMac = false
  chooser: ChooserState
  feed: SharedVibestState
  tiles: ProjectTiles
  field: InputState
  fieldPlaceholder = DEFAULT_PLACEHOLDER
  inputFocused = true
  listHandle: FocusHandle
  scroll: ScrollHandle
  hostMenu: HostMenu
  cx: AsyncContext
  closed = false

  homeInFlight = new Set<string>()
  suggestInFlight = new Set<string>()
  dirInFlight = new Set<string>()

  adding = false
  cloning: CloningState | null = null
  cloneError: string | null = null
  homeError: string | null = null
  pendingScrollKey: string | null = null

  typeahead = ""
  typeaheadAt = 0

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.isMac = window()?.platform === "macos"
    this.chooser = new ChooserState(this.isMac)
    this.feed = new SharedVibestState()
    this.tiles = new ProjectTiles(cx)
    this.listHandle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
    this.hostMenu = new HostMenu(cx)

    if (!checking()) this.hostMenu.bindKeys(cx)
    this.field = this.makeField(DEFAULT_PLACEHOLDER, "")

    if (!checking()) {
      this.pickInitialHost()
      this.field.focus()
    }
  }

  close(): void {
    this.closed = true
    this.field.release()
    this.listHandle.release()
    this.scroll.release()
    this.hostMenu.release()
  }

  private makeField(placeholder: string, value: string): InputState {
    const input = InputState.new({ placeholder, value })
    this.fieldPlaceholder = placeholder
    input.on("focus", (_e, focused) => {
      this.inputFocused = true
      focused.notify()
    })
    input.on("blur", (_e, blurred) => {
      this.inputFocused = false
      blurred.notify()
    })
    input.on("change", (_e, changed) => this.onFieldChange(changed))
    input.on("submit", (event, submitted) => {
      if (event.secondary) this.submit(submitted)
      else this.handleEnter(submitted)
    })

    return input
  }

  private syncPlaceholder(keepFocus: boolean): void {
    const text = this.field.value()
    const kind = this.chooser.kind(text)

    const wanted =
      kind === "url"
        ? URL_PLACEHOLDER
        : this.chooser.browseUnsupported() !== null
          ? UNSUPPORTED_PLACEHOLDER
          : DEFAULT_PLACEHOLDER

    if (wanted === this.fieldPlaceholder) return

    const wasFocused = keepFocus || this.inputFocused
    this.field.release()
    this.field = this.makeField(wanted, text)

    if (wasFocused) this.field.focus()
  }

  private dismiss(): void {
    const { overlay } = given()

    if (overlay) closeOverlay(overlay)
  }

  private hosts(): HostOption[] {
    return orderHosts(chooserHosts(this.feed.state, this.isMac))
  }

  private hostProjects(hostId: string, activeGroup?: ProjectGroup): HostProjects {
    const { state } = this.feed

    const onHost = state.projects.filter((p) => p.environmentId === hostId).sort((a, b) => b.changedAt - a.changedAt)

    const ordered = onHost.map((p) => normalizePath(p.project.directory))
    const chosenGroup = activeGroup === undefined ? panelProject(state).chosen?.group : activeGroup
    const current = chosenGroup?.members.find((m) => m.environmentId === hostId)
    const currentDir = current ? normalizePath(current.project.project.directory) : null

    if (currentDir !== null) {
      const at = ordered.indexOf(currentDir)

      if (at > 0) {
        ordered.splice(at, 1)
        ordered.unshift(currentDir)
      }
    }

    return {
      lastDir: currentDir ?? ordered[0] ?? null,
      parents: projectParents(ordered),
      dirs: new Set(ordered),
    }
  }

  private groupsByDir(groups: readonly ProjectGroup[], hostId: string): Map<string, ProjectGroup> {
    const byDir = new Map<string, ProjectGroup>()

    for (const group of groups) {
      for (const member of group.members) {
        if (member.environmentId === hostId) byDir.set(normalizePath(member.project.project.directory), group)
      }
    }

    return byDir
  }

  private currentList(activeGroup?: ProjectGroup): CurrentList {
    const { hostId } = this.chooser
    const hp = this.hostProjects(hostId, activeGroup)
    const listed = this.chooser.list(this.field.value(), hp.dirs, hp.parents)

    return { hostId, hp, listed }
  }

  private opensAtKey(lastDir: string | null): string | null {
    const userHome = this.chooser.home()

    if (userHome === null) return null

    const target = lastDir ? parentDir(lastDir) : userHome

    return treeKey(target, userHome)
  }

  private pickInitialHost(activeEnv?: string): void {
    const { state } = this.feed
    const all = this.hosts()
    const envId = activeEnv ?? panelProject(state).member?.environmentId

    const preferred =
      envId && isHostConnected(state, envId)
        ? all.find((h) => h.environmentId === envId && h.offline === null)
        : undefined

    const chosen = preferred ?? all.find((h) => h.isLocal && h.offline === null) ?? all.find((h) => h.offline === null)

    if (chosen) this.beginHost(chosen)
  }

  private beginHost(host: HostOption): void {
    const hp = this.hostProjects(host.environmentId)
    this.cloneError = null
    this.homeError = null
    const text = this.field.value()
    const plan = this.chooser.beginHost(host, hp.lastDir)

    if (plan.suggestions) this.startSuggestions(host.environmentId)

    if (plan.home) this.startHome(host.environmentId)

    if (plan.dirs.length > 0) this.startDirs(host.environmentId, plan.dirs)

    if (this.chooser.kind(text) === "dir") {
      this.field.set_value("")
    } else {
      const fetch = this.chooser.onTextChanged(text, hp.dirs, hp.parents)

      if (fetch.length > 0) this.startDirs(host.environmentId, fetch)
    }

    this.syncPlaceholder(false)
  }

  private takeBrowseUnsupported(hostId: string, error: Error): boolean {
    const older = unknownTo(error)

    if (older === null) return false

    const isLocal = this.feed.state.localEnvironmentId === hostId

    if (this.chooser.hostId === hostId) this.homeError = null

    this.chooser.onBrowseUnsupported(hostId, older, isLocal ? home() : null)

    if (this.chooser.hostId === hostId) {
      const hp = this.hostProjects(hostId)
      this.chooser.onTextChanged(this.field.value(), hp.dirs, hp.parents)
      this.syncPlaceholder(false)
    }

    return true
  }

  private startHome(hostId: string): void {
    if (this.homeInFlight.has(hostId)) return

    this.homeInFlight.add(hostId)
    this.cx.spawn(async (task) => {
      try {
        const page = await listDirectory(hostId)

        if (this.closed) return

        this.homeInFlight.delete(hostId)

        if (page === null) return

        if (this.chooser.hostId === hostId) this.homeError = null

        const hp = this.hostProjects(hostId)
        const text = this.field.value()
        const fetch = this.chooser.onHomeLoaded(hostId, page, hp.lastDir, hp.dirs, text)

        if (fetch.length > 0) this.startDirs(hostId, fetch)

        if (this.chooser.hostId === hostId && this.chooser.kind(text) === "dir" && this.chooser.mark !== null) {
          this.pendingScrollKey = this.chooser.mark
        }

        this.syncPlaceholder(false)
      } catch (err) {
        if (this.closed) return

        this.homeInFlight.delete(hostId)
        const error = err instanceof Error ? err : new Error(String(err))

        if (!this.takeBrowseUnsupported(hostId, error) && this.chooser.hostId === hostId) {
          this.homeError = error.message
        }
      }

      task.notify()
    })
  }

  private startSuggestions(hostId: string): void {
    if (this.suggestInFlight.has(hostId)) return

    this.suggestInFlight.add(hostId)
    this.cx.spawn(async (task) => {
      try {
        const items = await listProjectSuggestions(hostId)

        if (this.closed) return

        this.suggestInFlight.delete(hostId)
        this.chooser.onSuggestions(hostId, { kind: "loaded", dirs: items.map((s) => s.directory) })
      } catch {
        if (this.closed) return

        this.suggestInFlight.delete(hostId)
        this.chooser.onSuggestions(hostId, { kind: "unsupported" })
      }

      task.notify()
    })
  }

  private startDirs(hostId: string, dirs: readonly string[]): void {
    for (const rawDir of dirs) {
      const dir = normalizePath(rawDir)
      const jobKey = `${hostId}:${dir}`

      if (this.dirInFlight.has(jobKey)) continue

      this.dirInFlight.add(jobKey)
      this.cx.timer.after(SLOW_DIR_MS, (later) => {
        if (this.closed || !this.dirInFlight.has(jobKey)) return

        if (this.chooser.markLoadingSlow(hostId, dir)) later.notify()
      })

      this.cx.spawn(async (task) => {
        try {
          const page = await listDirectory(hostId, dir)

          if (this.closed) return

          this.dirInFlight.delete(jobKey)
          const state: DirState = page ? { kind: "loaded", entries: page.data } : { kind: "not_found" }
          this.finishDir(hostId, dir, state)
        } catch (err) {
          if (this.closed) return

          this.dirInFlight.delete(jobKey)
          const error = err instanceof Error ? err : new Error(String(err))

          if (!this.takeBrowseUnsupported(hostId, error)) {
            this.finishDir(hostId, dir, classifyDirError(error))
          }
        }

        task.notify()
      })
    }
  }

  private finishDir(hostId: string, dir: string, state: DirState): void {
    const hp = this.hostProjects(hostId)
    const text = this.field.value()
    const beforeMark = this.chooser.mark
    const fetch = this.chooser.onDirLoaded(hostId, dir, state, hp.dirs, text)

    if (fetch.length > 0) this.startDirs(hostId, fetch)

    if (this.chooser.hostId !== hostId) return

    if (this.chooser.mark !== beforeMark && this.chooser.mark !== null) {
      this.pendingScrollKey = this.chooser.mark

      return
    }

    const hasNote =
      state.kind === "unreadable" ||
      state.kind === "not_found" ||
      state.kind === "failed" ||
      (state.kind === "loaded" && state.entries.length === 0)

    if (hasNote && this.chooser.mark !== null && normalizePath(rowPath(this.chooser.mark)) === normalizePath(dir)) {
      this.pendingScrollKey = `note:n:${this.chooser.mark}`
    }
  }

  private selectHost(host: HostOption, cx: Context): void {
    this.hostMenu.reset()

    if (host.offline !== null || this.cloning !== null) {
      cx.notify()

      return
    }

    if (this.chooser.hostId !== host.environmentId) this.beginHost(host)

    cx.notify()
  }

  private onFieldChange(cx: Context): void {
    const { hostId } = this.chooser

    if (hostId === "") return

    const text = this.field.value()
    const hp = this.hostProjects(hostId)
    this.cloneError = null
    const fetch = this.chooser.onTextChanged(text, hp.dirs, hp.parents)

    if (fetch.length > 0) this.startDirs(hostId, fetch)

    if (this.chooser.kind(text) === "dir" && this.chooser.mark !== null) {
      this.pendingScrollKey = this.chooser.mark
    }

    this.syncPlaceholder(true)
    cx.notify()
  }

  private enterUrlMode(cx: Context): void {
    this.chooser.forceUrl = true
    this.field.set_value("")
    this.cloneError = null
    this.syncPlaceholder(true)
    this.onFieldChange(cx)
    this.field.focus()
  }

  private leaveUrlMode(cx: Context): void {
    this.chooser.forceUrl = false
    this.field.set_value("")
    this.cloneError = null
    this.syncPlaceholder(true)
    this.onFieldChange(cx)
    this.field.focus()
  }

  private markKey(key: string, cx: Context): void {
    this.chooser.mark = key
    this.chooser.say = null
    this.cloneError = null
    this.pendingScrollKey = key
    cx.notify()
  }

  private revealMatch(path: string, cx: Context): void {
    const { hostId } = this.chooser

    if (hostId === "") return

    this.field.set_value("")
    this.cloneError = null
    const { key, fetch } = this.chooser.revealFolder(path)

    if (fetch.length > 0) this.startDirs(hostId, fetch)

    this.pendingScrollKey = key
    this.listHandle.focus()
    cx.notify()
  }

  private pressRow(row: ChooserRow, doubleClick: boolean, cx: Context): void {
    if (this.cloning !== null || this.adding) return

    const { hostId, hp, listed } = this.currentList()

    if (doubleClick) {
      if (isLeafAction(row)) {
        this.chooser.mark = row.key
        this.chooser.say = null
        this.cloneError = null
        const action = this.chooser.actionForRow(this.field.value(), listed.kind, row)

        if (action !== null) this.submitAction(hostId, action, cx)

        return
      }

      if (listed.kind === "find") this.revealMatch(row.path, cx)

      return
    }

    if (listed.kind === "dir") this.field.set_value("")

    this.chooser.say = null
    this.cloneError = null
    this.chooser.mark = row.key

    if (!isLeafAction(row) && listed.kind !== "find") {
      const fetch = this.chooser.toggleTreeRow(row.key, hp.dirs)

      if (fetch.length > 0) this.startDirs(hostId, fetch)
    }

    this.listHandle.focus()
    cx.notify()
  }

  private handleEnter(cx: Context): void {
    const { hostId, hp, listed } = this.currentList()
    const outcome = enterOutcome(listed, this.chooser.mark)

    if (outcome.kind === "submit") return this.submitAction(hostId, outcome.action, cx)

    if (outcome.kind === "reveal") return this.revealMatch(outcome.path, cx)

    if (outcome.kind === "open") {
      const fetch = this.chooser.openTreeRow(outcome.key, hp.dirs)

      if (fetch.length > 0) this.startDirs(hostId, fetch)

      this.listHandle.focus()
      cx.notify()
    }
  }

  private handleTabComplete(cx: Context): boolean {
    const { hostId, hp } = this.currentList()
    const text = this.field.value()

    if (this.chooser.kind(text) !== "dir") return false

    const completed = this.chooser.tabComplete(text, hp.dirs, hp.parents)

    if (completed === null) return false

    this.field.set_value(completed.next)

    if (completed.fetch.length > 0) this.startDirs(hostId, completed.fetch)

    if (this.chooser.mark !== null) this.pendingScrollKey = this.chooser.mark

    this.field.focus()
    cx.notify()

    return true
  }

  private onKeyDown(event: KeyEvent, cx: Context): void {
    if (this.hostMenu.open) {
      if (event.key === "escape") {
        cx.stop_propagation()
        this.hostMenu.close(cx)
        this.hostMenu.buttonHandle.focus()
      }

      return
    }

    if (event.key === "escape") {
      cx.stop_propagation()
      this.dismiss()

      return
    }

    if (this.hostMenu.buttonHandle.is_focused()) return

    if (this.cloning !== null || this.adding) return

    const inField = this.inputFocused
    const { modifiers } = event
    const cmdOrCtrl = modifiers.platform || modifiers.control

    if (event.key === "enter") {
      cx.stop_propagation()

      if (cmdOrCtrl) this.submit(cx)
      else this.handleEnter(cx)

      return
    }

    if (inField && event.key === "tab" && !modifiers.shift && !cmdOrCtrl && !modifiers.alt) {
      if (this.handleTabComplete(cx)) cx.stop_propagation()

      return
    }

    if (inField && event.key === "backspace" && this.field.value() === "" && this.chooser.forceUrl) {
      cx.stop_propagation()
      this.leaveUrlMode(cx)

      return
    }

    if (event.key === "down") {
      cx.stop_propagation()
      const { hp, listed } = this.currentList()
      const next = stepDownKey(listed, this.chooser.mark, this.opensAtKey(hp.lastDir))

      if (next !== null) this.markKey(next, cx)
      this.listHandle.focus()

      return
    }

    if (inField) return

    const { hostId, hp, listed } = this.currentList()

    if (event.key === "up") {
      cx.stop_propagation()
      const prev = stepUpKey(listed, this.chooser.mark)

      if (prev === "field") {
        this.chooser.mark = null
        this.field.focus()
        cx.notify()
      } else {
        this.markKey(prev, cx)
      }

      return
    }

    if (event.key === "home" || event.key === "end") {
      cx.stop_propagation()
      const target = edgeKey(listed, event.key === "home")

      if (target !== null) this.markKey(target, cx)

      return
    }

    if (event.key === "pageup" || event.key === "pagedown") {
      cx.stop_propagation()
      const target = pageKey(listed, this.chooser.mark, event.key === "pagedown")

      if (target !== null) this.markKey(target, cx)

      return
    }

    if (event.key === "right") {
      const out = rightOutcome(listed, this.chooser.mark)

      if (out.kind === "none") return

      cx.stop_propagation()

      if (out.kind === "mark") {
        this.markKey(out.key, cx)
      } else {
        const fetch = this.chooser.openTreeRow(out.key, hp.dirs)

        if (fetch.length > 0) this.startDirs(hostId, fetch)
        cx.notify()
      }

      return
    }

    if (event.key === "left") {
      const out = leftOutcome(listed, this.chooser.mark)

      if (out.kind === "none") return

      cx.stop_propagation()

      if (out.kind === "close") {
        this.chooser.closeTreeRow(out.key)
        cx.notify()
      } else {
        this.markKey(out.key, cx)
      }

      return
    }

    const ch = event.key_char

    if (ch && [...ch].length === 1 && !cmdOrCtrl && !modifiers.alt && ch.trim() !== "") {
      cx.stop_propagation()
      const now = Date.now()
      this.typeahead = now - this.typeaheadAt < TYPEAHEAD_MS ? this.typeahead + ch : ch
      this.typeaheadAt = now
      const hit = typeaheadKey(listed, this.chooser.mark, this.typeahead.toLowerCase())

      if (hit !== null) this.markKey(hit, cx)
    }
  }

  private submit(cx: Context): void {
    const { hostId, listed } = this.currentList()

    if (listed.action !== null) this.submitAction(hostId, listed.action, cx)
  }

  private finishAdded(hostId: string, projectId: string): void {
    setShared(SIGNAL.addedProject, JSON.stringify({ environmentId: hostId, projectId }))
    this.dismiss()
  }

  private submitAction(hostId: string, action: ChooserAction, cx: Context): void {
    if (action.target === null || this.adding || this.cloning !== null) return

    const url = this.field.value().trim()

    if (action.verb === "Open" && action.target.kind === "dir") {
      const group =
        this.groupsByDir(projectGroups(this.feed.state), hostId).get(normalizePath(action.target.path)) ?? null

      if (group !== null) {
        this.dismiss()
        openProjectOn(group, hostId, cx)

        return
      }

      this.startProjectAdd(hostId, action.target.path, cx)

      return
    }

    if (action.verb === "Add" && action.target.kind === "dir") {
      this.startProjectAdd(hostId, action.target.path, cx)

      return
    }

    if (action.verb === "Clone") {
      const targetDir = action.target.kind === "dir" ? action.target.path : null
      this.startProjectClone(hostId, url, targetDir, cx)
    }
  }

  private startProjectAdd(hostId: string, directory: string, cx: Context): void {
    this.adding = true
    this.chooser.say = null
    cx.notify()

    this.cx.spawn(async (task) => {
      try {
        const projectId = await addProject(directory, hostId)

        if (this.closed) return

        this.adding = false

        if (projectId !== null) {
          this.finishAdded(hostId, projectId)
        } else {
          this.chooser.say = "Couldn't add the project"
          task.notify()
        }
      } catch (err) {
        if (this.closed) return

        this.adding = false
        this.chooser.say = err instanceof Error ? err.message : String(err)
        task.notify()
      }
    })
  }

  private startProjectClone(hostId: string, url: string, targetDir: string | null, cx: Context): void {
    this.hostMenu.reset()
    this.cloneError = null
    this.cloning = { hostId, url, targetDir, progress: "Starting git clone…" }
    cx.notify()

    this.cx.spawn(async (task) => {
      try {
        const payload = targetDir !== null ? { url, directory: targetDir } : { url }

        const cloned = await cloneProject(
          hostId,
          payload,
          (line) => {
            if (this.closed || this.cloning === null) return

            this.cloning = { ...this.cloning, progress: line }
            task.notify()
          },
          () => this.closed,
        )

        if (this.closed) return

        this.cloning = null
        this.finishAdded(hostId, cloned.projectId)
      } catch (err) {
        if (this.closed) return

        const message = err instanceof Error ? err.message : String(err)
        this.cloning = null
        this.cloneError = cloneErrorLine(message, url)
        task.notify()
      }
    })
  }

  render(_cx: Context): Element {
    const t = themeColors()
    const { state } = this.feed
    const { chosen, member, groups } = panelProject(state)

    if (!checking() && this.chooser.hostId === "") this.pickInitialHost(member?.environmentId)

    if (!checking()) this.tiles.find(groups)

    const { hostId, listed } = this.currentList(chosen?.group)
    const hosts = this.hosts()
    const cache = this.chooser.cache()
    const byDir = this.groupsByDir(groups, hostId)

    this.hostMenu.sync(hosts)

    const ui = {
      isMac: this.isMac,
      hosts,
      hostId,
      hostMenuOpen: this.hostMenu.open,
      hostMenuMark: this.hostMenu.mark,
      hostButtonHandle: this.hostMenu.buttonHandle,
      hostMenuHandle: this.hostMenu.menuHandle,
      hostMenuScroll: this.hostMenu.scroll,
      there: this.chooser.there(),
      isLocalMac: this.chooser.isLocalMac(),
      home: this.chooser.home(),
      forceUrl: this.chooser.forceUrl,
      field: this.field,
      fieldText: this.field.value(),
      fieldPlaceholder: this.fieldPlaceholder,
      listed,
      mark: this.chooser.mark,
      say: this.chooser.say,
      suggestions: cache?.suggestions ?? null,
      browseUnsupportedNote: this.chooser.browseUnsupportedNote(),
      homeError: this.homeError,
      cloning: this.cloning,
      cloneError: this.cloneError,
      adding: this.adding,
      listHandle: this.listHandle,
      scroll: this.scroll,
      tiles: this.tiles,
      projectGroupAt: (path: string) => byDir.get(normalizePath(path)) ?? null,
      onHostMenuOpenChange: (open: boolean, cx: Context) => {
        if (open) this.hostMenu.openWith(hosts, hostId, this.cloning !== null, cx)
        else this.hostMenu.close(cx)
      },
      onHostMenuClose: (cx: Context) => this.hostMenu.close(cx),
      onHostButtonKeyDown: (event: KeyEvent, cx: Context) =>
        this.hostMenu.onButtonKeyDown(event, hosts, hostId, this.cloning !== null, cx),
      onHostMenuKeyDown: (event: KeyEvent, cx: Context) =>
        this.hostMenu.onMenuKeyDown(event, hosts, (host, nextCx) => this.selectHost(host, nextCx), cx),
      onHoverHost: (hovered: string | null, cx: Context) => this.hostMenu.hover(hovered, cx),
      onSelectHost: (host: HostOption, cx: Context) => this.selectHost(host, cx),
      onLeaveUrl: (cx: Context) => this.leaveUrlMode(cx),
      onEnterUrl: (cx: Context) => this.enterUrlMode(cx),
      onPressRow: (row: ChooserRow, doubleClick: boolean, cx: Context) => this.pressRow(row, doubleClick, cx),
      onClose: () => this.dismiss(),
      onSubmit: (cx: Context) => this.submit(cx),
      onKeyDown: (event: KeyEvent, cx: Context) => this.onKeyDown(event, cx),
    }

    const body = buildBody(t, ui)

    if (this.pendingScrollKey !== null) {
      const idx = body.childIndex.get(this.pendingScrollKey)

      if (idx !== undefined) this.scroll.scroll_to_item(idx)

      this.pendingScrollKey = null
    }

    return addProjectView(t, ui, body)
  }
}
