import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { hc, notify, openOverlay, type PaneInfo, panes, run, setShared, shared, type SpaceInfo, spaces } from "herdr"

import { watchRoot, type WatchedRoot } from "./focus-target.ts"
import { findNode, WORKSPACE } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { clearPanelFocus, isPanelFocused, markPanelClosedNow, recentlyClosedPanel } from "./panel-focus.ts"
import { closeActivePanelTab } from "./panel-tabs.ts"
import { mainSession, type ProjectGroup } from "./project-groups.ts"
import {
  isProjectSpace,
  isProjectTab,
  local,
  opensByPeek,
  projectSpace,
  spaceUpkeep,
  TAB_PREFIX,
} from "./project-space.ts"
import {
  activeFocus,
  focusedVibestSession,
  readProjectTabs,
  recordActivatedProjectTab,
  removeProjectTab,
  sessionTabEntryFrom,
} from "./project-tabs-store.ts"
import {
  entryTabKey,
  findProjectForSessionId,
  lastActiveProjectTab,
  previousProjectTab,
  projectTabAtIndex,
  type ProjectTabEntry,
  projectTabList,
  sessionTabKey,
} from "./project-tabs.ts"
import { SMALL } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { LOCAL, type VibestSession } from "./vibest-model.ts"
import { launch, markSeen } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const relativeTime = (at: number | null, now: number): string => {
  if (at === null) return ""

  const minutes = Math.floor(Math.max(0, now - at) / 60_000)

  if (minutes < 1) return "now"

  if (minutes < 60) return `${minutes}m`

  const hours = Math.floor(minutes / 60)

  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

const labelOf = (status: string): string | null => {
  switch (status) {
    case "working":
      return "Working"
    case "blocked":
      return "Needs you"
    case "done":
      return "Done"
    default:
      return null
  }
}

export const statusText = (t: Theme, status: string): Element | null => {
  const label = labelOf(status)

  return label === null
    ? null
    : div()
        .flex_none()
        .text_size(SMALL())
        .text_color(t[status] ?? t.foreground)
        .child(label)
}

export const statusLabel = (status: string): string => labelOf(status) ?? "Idle"

const RECENT_KEEP = 8
const FOCUS_TRIES = 30
const FOCUS_MS = 100
const PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch
const PENDING_LAUNCH_MS = 30_000
const NEW_ACTION_KEY = SIGNAL.newAction

const sessionTab = (s: VibestSession): string => `${TAB_PREFIX}${s.session.sessionId}`

export interface Selected {
  readonly group: ProjectGroup
  readonly top: VibestSession | null
}

const rootTop = (group: ProjectGroup, session: VibestSession): VibestSession | null => {
  const byId = new Map(group.sessions.map((s) => [`${s.machine}:${s.session.sessionId}`, s]))
  let current: VibestSession | undefined = session
  const seen = new Set<string>()

  while (current && current.parent !== null) {
    const key = `${current.machine}:${current.session.sessionId}`

    if (seen.has(key)) break

    seen.add(key)
    current = byId.get(`${current.machine}:${current.parent}`)
  }

  return current && group.tops.includes(current) ? current : null
}

export const selected = (groups: readonly ProjectGroup[]): Selected | null => {
  const start = startRequest()

  if (start) {
    const group = groups.find((g) => g.key === start.key)

    return group ? { group, top: null } : null
  }

  const f = activeFocus()
  const tab = f?.tab

  const drawn = new Set([
    ...panes().flatMap((p) => (p.tab === tab && p.terminal ? [p.terminal] : [])),
    ...[f?.terminal, f?.shown].filter((t): t is string => Boolean(t)),
  ])

  for (const group of groups) {
    const top = group.tops.find((s) => s.address !== null && drawn.has(s.address))

    if (top) return { group, top }
  }

  for (const group of groups) {
    const child = group.sessions.find((s) => s.address !== null && drawn.has(s.address))

    if (child) return { group, top: rootTop(group, child) }
  }

  return null
}

export interface ProjectRef {
  readonly key: string
}

export const showSession = (s: VibestSession, project?: ProjectRef | null): boolean => {
  const terminal = s.address

  if (terminal === null) return false

  clearPanelFocus()
  showStart(null)

  if (project?.key) {
    remember(project.key)
    recordActivatedProjectTab(project.key, sessionTabEntryFrom(s))
  }

  const pane = paneOf(terminal)

  const peek = opensByPeek(pane, pane === undefined ? undefined : spaceOfTab(pane.tab)?.id, {
    sessionId: s.session.sessionId,
    projectId: s.session.projectId,
    parent: s.parent,
  })

  run(peek ? "terminal.peek" : "pane.focus", { terminal })

  return true
}

const recentProjects = (): readonly string[] => viewState.recentProjects.get()

export const previousProject = (): string | null => recentProjects()[1] ?? null

const START = SIGNAL.starting
const MAIN = "main"

export interface StartPlace {
  readonly machine: string
  readonly projectId: string
  readonly directory: string
}

export interface StartRequest {
  readonly key: string
  readonly label: string
  readonly fresh: boolean
  readonly places: readonly StartPlace[]
  readonly machine: string
  readonly sessionId: string | null
  readonly originSpace?: string | null
}

export const startRequest = (): StartRequest | null => {
  const value = shared(START)

  if (!value) return null

  const request: StartRequest = JSON.parse(String(value))

  return request
}

export const syncStartRequest = (allSpaces: readonly SpaceInfo[] = spaces()): StartRequest | null => {
  const start = startRequest()

  if (!start || start.originSpace === undefined) return start

  const activeSpace = allSpaces.find((s) => s.active)

  if (activeSpace && activeSpace.id !== start.originSpace && !isProjectSpace(activeSpace.id)) {
    showTabs()

    return null
  }

  return start
}

export type ViewMode = "project" | "space"

const VIEW_CHILD: Record<ViewMode, string> = { project: "project-view", space: "space-view" }

export const viewMode = (): ViewMode => {
  if (startRequest() !== null) return "project"

  const active = spaces().find((s) => s.active)

  return active !== undefined && isProjectSpace(active.id) ? "project" : "space"
}

export const followView = (): boolean => {
  const child = VIEW_CHILD[viewMode()]

  if (findNode(liveLayout(), WORKSPACE)?.active === child) return false

  run("layout.select", { stack: WORKSPACE, child })

  return true
}

export type MainChild = "terminals" | "start" | "feed"

export const followMain = (child: MainChild): void => {
  if (findNode(liveLayout(), MAIN)?.active !== child) run("layout.select", { stack: MAIN, child })
}

export const startPlace = (request: StartRequest): StartPlace | undefined =>
  request.places.find((p) => p.machine === request.machine) ?? request.places[0]

const setStart = (request: StartRequest | null): void => setShared(START, request ? JSON.stringify(request) : null)

export interface StoppedRef {
  readonly projectKey: string
  readonly machine: string
  readonly sessionId: string
}

const STOPPED = SIGNAL.stoppedShown

export const stoppedRef = (): StoppedRef | null => {
  const value = shared(STOPPED)

  if (!value) return null

  const ref: StoppedRef = JSON.parse(String(value))

  return ref
}

const setStopped = (ref: StoppedRef | null): void => {
  if (ref !== null || shared(STOPPED)) setShared(STOPPED, ref ? JSON.stringify(ref) : null)
}

export const stoppedSession = (sessions: readonly VibestSession[]): VibestSession | null => {
  const ref = stoppedRef()

  return ref === null
    ? null
    : (sessions.find((s) => s.machine === ref.machine && s.session.sessionId === ref.sessionId) ?? null)
}

const showStart = (request: StartRequest | null): void => {
  setStopped(null)
  setStart(request)
  run("layout.select", { stack: MAIN, child: request ? "start" : "terminals" })
}

export const showTabs = (): void => {
  clearPanelFocus()
  showStart(null)
}

export const selectSpace = (id: string): void => {
  showTabs()
  run("space.select", { id })
}

export const chooseMachine = (machine: string): void => {
  const request = startRequest()

  if (request) setStart({ ...request, machine })
}

export const startTop = async (request: StartRequest, harness: string): Promise<void> => {
  const place = startPlace(request)

  if (!place) return

  const sessionId = await launch(
    place.projectId,
    { harness, runtime: "hc", focus: false, harnessSession: "new" },
    place.machine,
  )

  if (sessionId !== null && startRequest()?.key === request.key) setStart({ ...request, sessionId })
}

const paneOf = (terminal: string): PaneInfo | undefined => panes().find((p) => p.terminal === terminal)

const spaceOfTab = (tab: string): SpaceInfo | undefined => spaces().find((s) => s.tabs.some((t) => t.id === tab))

const placed = (pane: PaneInfo, s: VibestSession): boolean =>
  local(spaceOfTab(pane.tab)?.id ?? "") === projectSpace(s.session.projectId) && local(pane.tab) === sessionTab(s)

const place = (terminal: string, s: VibestSession): void => {
  hc(["label", terminal, `herdr.space=${projectSpace(s.session.projectId)}`, `herdr.tab=${sessionTab(s)}`]).catch(
    (): undefined => undefined,
  )
}

const adopt = (terminal: string, s: VibestSession): void => {
  if (!paneOf(terminal)) place(terminal, s)
}

const moveIntoProject = (terminal: string, s: VibestSession, cx: Context, tries = FOCUS_TRIES): void => {
  const pane = paneOf(terminal)

  if (pane === undefined) return place(terminal, s)

  if (placed(pane, s)) return

  if (tries === FOCUS_TRIES) run("terminal.park", { terminal })

  if (tries > 0) cx.timer.after(FOCUS_MS, (next) => moveIntoProject(terminal, s, next, tries - 1))
}

const focusWhenShown = (terminal: string, s: VibestSession, cx: Context, tries = FOCUS_TRIES): void => {
  const pane = paneOf(terminal)

  if (pane && placed(pane, s)) {
    run("pane.focus", { terminal })

    return
  }

  if (tries > 0) cx.timer.after(FOCUS_MS, (next) => focusWhenShown(terminal, s, next, tries - 1))
}

const showMain = (terminal: string, group: ProjectGroup, s: VibestSession, cx: Context): void => {
  showStart(null)
  recordActivatedProjectTab(group.key, sessionTabEntryFrom(s))
  moveIntoProject(terminal, s, cx)
  focusWhenShown(terminal, s, cx)
}

const rememberPlace = (key: string): void => {
  const places = viewState.recentPlaces.get()

  if (places[0] !== key) viewState.recentPlaces.set([key, ...places.filter((k) => k !== key)].slice(0, RECENT_KEEP))
}

const remember = (key: string): void => {
  viewState.recentProjects.set([key, ...recentProjects().filter((k) => k !== key)].slice(0, RECENT_KEEP))
  rememberPlace(key)
}

const shownSpace = (): string | null => spaces().find((s) => s.active && !isProjectSpace(s.id))?.id ?? null

export const currentPlace = (): string | null =>
  viewMode() === "project" ? (startRequest()?.key ?? recentProjects()[0] ?? null) : shownSpace()

export const followSpace = (): void => {
  const space = viewMode() === "space" ? shownSpace() : null

  if (space !== null) rememberPlace(space)
}

const showStopped = (projectKey: string, s: VibestSession): void => {
  setStart(null)
  remember(projectKey)
  recordActivatedProjectTab(projectKey, sessionTabEntryFrom(s))
  setStopped({ projectKey, machine: s.machine, sessionId: s.session.sessionId })
  followMain("feed")
}

export const followStopped = (groups: readonly ProjectGroup[], cx: Context): StoppedRef | null => {
  const ref = stoppedRef()

  if (ref === null) return null

  const group = groups.find((g) => g.key === ref.projectKey)
  const s = group?.sessions.find((x) => x.machine === ref.machine && x.session.sessionId === ref.sessionId)
  const key = sessionTabKey(ref.machine, ref.sessionId)
  const tabbed = projectTabList(readProjectTabs(), ref.projectKey).entries.some((e) => entryTabKey(e) === key)

  if (!group || !s || !tabbed) {
    setStopped(null)

    return null
  }

  if (s.address !== null) {
    showMain(s.address, group, s, cx)

    return null
  }

  return ref
}

export const openTop = (group: ProjectGroup, top: VibestSession, cx: Context): void => {
  remember(group.key)

  if (top.address) showMain(top.address, group, top, cx)
}

export const newTop = (group: ProjectGroup, fresh: boolean): void => {
  remember(group.key)
  showStart({
    key: group.key,
    label: group.label,
    fresh,
    places: group.members.map((m) => ({
      machine: m.machine,
      projectId: m.project.project.projectId,
      directory: m.project.project.directory,
    })),
    machine: group.members[0]?.machine ?? LOCAL,
    sessionId: null,
    originSpace: spaces().find((s) => s.active)?.id ?? null,
  })
}

export type MenuAnchor = "pointer" | { readonly x: number; readonly y: number }

export const openProjectNewMenu = (
  group: ProjectGroup,
  defaultMachine?: string | null,
  at: MenuAnchor = "pointer",
): void => {
  const places: StartPlace[] = group.members.map((m) => ({
    machine: m.machine,
    projectId: m.project.project.projectId,
    directory: m.project.project.directory,
  }))

  const machine =
    defaultMachine && places.some((p) => p.machine === defaultMachine) ? defaultMachine : (places[0]?.machine ?? LOCAL)

  openOverlay({
    mod: "vibest-new-menu",
    kind: "popup",
    width: 260,
    height: 560,
    at,
    props: {
      projectKey: group.key,
      label: group.label,
      places,
      machine,
    },
  })
}

export const openSpaceNewMenu = (at: MenuAnchor = "pointer"): void => {
  openOverlay({
    mod: "vibest-new-menu",
    kind: "popup",
    width: 260,
    height: 560,
    at,
    props: {
      mode: "space",
    },
  })
}

interface NewAction {
  readonly kind: "agent"
  readonly projectKey: string
  readonly place: StartPlace
  readonly harness: string
}

export const requestNewAgent = (projectKey: string, place: StartPlace, harness: string): void => {
  const action: NewAction = { kind: "agent", projectKey, place, harness }

  setShared(NEW_ACTION_KEY, JSON.stringify(action))
}

interface PendingLaunch {
  readonly projectKey: string
  readonly sessionId: string
  readonly until: number
}

const pendingLaunch = (): PendingLaunch | null => {
  const raw = shared(PENDING_LAUNCH_KEY)

  if (!raw) return null

  try {
    const parsed: PendingLaunch = JSON.parse(String(raw))

    return parsed?.projectKey && parsed?.sessionId ? parsed : null
  } catch {
    return null
  }
}

const launchProjectAgent = async (projectKey: string, place: StartPlace, harness: string): Promise<void> => {
  remember(projectKey)

  const sessionId = await launch(
    place.projectId,
    { harness, runtime: "hc", focus: false, harnessSession: "new" },
    place.machine,
  )

  if (sessionId !== null) {
    const next: PendingLaunch = { projectKey, sessionId, until: Date.now() + PENDING_LAUNCH_MS }

    setShared(PENDING_LAUNCH_KEY, JSON.stringify(next))
  }
}

export const processNewAction = (cx: AsyncContext): void => {
  const raw = shared(NEW_ACTION_KEY)

  if (!raw) return

  setShared(NEW_ACTION_KEY, null)

  let action: NewAction | null = null

  try {
    action = JSON.parse(String(raw))
  } catch {
    return
  }

  if (!action) return

  const { projectKey, place, harness } = action

  cx.spawn(async () => {
    await launchProjectAgent(projectKey, place, harness).catch(() => {
      notify({ title: `Couldn't start ${harness}`, level: "error" })
    })
  })
}

export const followPendingLaunch = (groups: readonly ProjectGroup[], cx: Context): void => {
  const pending = pendingLaunch()

  if (!pending) return

  if (Date.now() > pending.until) {
    setShared(PENDING_LAUNCH_KEY, null)

    return
  }

  const group = groups.find((g) => g.key === pending.projectKey)
  const wanted = group?.tops.find((s) => s.session.sessionId === pending.sessionId)

  if (group && wanted?.address) {
    setShared(PENDING_LAUNCH_KEY, null)
    showMain(wanted.address, group, wanted, cx)
  }
}

export const focusProjectTab = (
  projectKey: string,
  entry: ProjectTabEntry,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): boolean => {
  clearPanelFocus()

  const live = sessions.find((s) => s.machine === entry.machine && s.session.sessionId === entry.sessionId)

  const group =
    groups.find((g) => g.key === projectKey) ??
    groups.find((g) => g.sessions.some((s) => s.machine === entry.machine && s.session.sessionId === entry.sessionId))

  if (!live) return false

  if (live.address === null) {
    if (live.parent !== null) return false

    showStopped(group?.key ?? projectKey, live)

    return true
  }

  if (live.parent === null && group && group.tops.includes(live)) {
    openTop(group, live, cx)

    return true
  }

  return showSession(live, group ?? { key: projectKey })
}

export const openProject = (group: ProjectGroup, cx: Context): void => {
  clearPanelFocus()
  const saved = lastActiveProjectTab(readProjectTabs(), group.key)

  const restored = saved
    ? group.sessions.find(
        (s) => s.machine === saved.machine && s.session.sessionId === saved.sessionId && s.address !== null,
      )
    : undefined

  if (restored) {
    if (restored.parent === null && group.tops.includes(restored)) {
      openTop(group, restored, cx)

      return
    }

    showSession(restored, group)

    return
  }

  const top = mainSession(group.tops)

  if (top) openTop(group, top, cx)
  else newTop(group, false)
}

export const closeCurrentProjectTab = (
  projectKey: string,
  key: string,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const { next, focus } = removeProjectTab(projectKey, key)

  if (focus !== null) {
    focusProjectTab(projectKey, focus, groups, sessions, cx)

    return
  }

  const group = groups.find((g) => g.key === projectKey)

  if (group && projectTabList(next, projectKey).entries.length === 0) newTop(group, true)
}

export const followWatched = (
  watched: WatchedRoot | null,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
): WatchedRoot | null => {
  if (startRequest() !== null || stoppedRef() !== null || viewMode() !== "project") return null

  const allPanes = panes()
  const terminals = new Set(allPanes.flatMap((p) => (p.terminal ? [p.terminal] : [])))
  const step = watchRoot(watched, sessions, terminals, focusedVibestSession(groups, sessions, allPanes))

  if (step.exited) showStopped(step.exited.projectKey, step.exited.session)

  return step.watched
}

const activeProjectKey = (groups: readonly ProjectGroup[], sessions: readonly VibestSession[]): string | null => {
  const start = startRequest()

  if (start) return start.key

  const stopped = stoppedRef()

  if (stopped) return stopped.projectKey

  if (viewMode() === "space") return null

  const tabs = readProjectTabs()
  const target = focusedVibestSession(groups, sessions, panes())

  if (target !== null) return target.group.key

  const tab = activeFocus()?.tab

  if (isProjectTab(tab)) {
    return findProjectForSessionId(tabs, local(tab ?? "").slice(TAB_PREFIX.length))
  }

  return null
}

export const switchRecentTab = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const projectKey = activeProjectKey(groups, sessions)

  if (projectKey !== null) {
    const prev = previousProjectTab(readProjectTabs(), projectKey)

    if (prev !== null) {
      focusProjectTab(projectKey, prev, groups, sessions, cx)

      return
    }
  }

  const key = viewMode() === "space" ? (recentProjects()[0] ?? null) : previousProject()
  const g = groups.find((group) => group.key === key)

  if (g) openProject(g, cx)
}

export const selectTabIndex = (
  index: number,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const projectKey = activeProjectKey(groups, sessions)

  if (projectKey !== null) {
    const entry = projectTabAtIndex(readProjectTabs(), projectKey, index)

    if (entry !== null) focusProjectTab(projectKey, entry, groups, sessions, cx)

    return
  }

  const space = spaces().find((s) => s.active && !isProjectSpace(s.id))
  const tab = space?.tabs[index - 1]

  if (tab) {
    showTabs()
    run("tab.select", { id: tab.id })
  }
}

export const closeActiveTab = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  if (viewMode() === "space") {
    run("tab.close")

    return
  }

  if (recentlyClosedPanel()) return

  if (isPanelFocused() && closeActivePanelTab()) {
    markPanelClosedNow()

    return
  }

  if (startRequest() !== null) {
    showTabs()

    return
  }

  const stopped = stoppedRef()

  if (stopped !== null) {
    closeCurrentProjectTab(stopped.projectKey, sessionTabKey(stopped.machine, stopped.sessionId), groups, sessions, cx)

    return
  }

  const tabs = readProjectTabs()
  const target = focusedVibestSession(groups, sessions, panes())

  if (target !== null) {
    const entry = sessionTabEntryFrom(target.session)

    if (entry.topLevel) return

    const key = entryTabKey(entry)
    const list = projectTabList(tabs, target.group.key)

    if (list.entries.some((item) => entryTabKey(item) === key)) {
      closeCurrentProjectTab(target.group.key, key, groups, sessions, cx)
    }

    return
  }

  const projectKey = activeProjectKey(groups, sessions)

  if (projectKey !== null) {
    const list = projectTabList(tabs, projectKey)

    if (list.activeKey !== null) closeCurrentProjectTab(projectKey, list.activeKey, groups, sessions, cx)
  }
}

const awaited = (group: ProjectGroup, start: StartRequest | null): VibestSession | null => {
  if (start?.key !== group.key) return null

  if (start.sessionId !== null) return group.tops.find((s) => s.session.sessionId === start.sessionId) ?? null

  return start.fresh ? null : mainSession(group.tops)
}

const keepSpaces = (groups: readonly ProjectGroup[], moving: Set<string>, cx: Context): void => {
  const placedSessions = groups.flatMap((g) =>
    g.sessions.flatMap((s) =>
      s.address === null
        ? []
        : [
            {
              terminal: s.address,
              projectId: s.session.projectId,
              title: s.session.title,
              projectLabel: g.label,
              session: s,
            },
          ],
    ),
  )

  for (const step of spaceUpkeep(spaces(), panes(), placedSessions)) {
    if (step.kind === "rename-space") run("space.rename", { id: step.id, name: step.name })
    else if (step.kind === "rename-tab") run("tab.rename", { id: step.id, name: step.name })
    else if (step.kind === "close-space") run("space.close", { id: step.id })
    else if (!moving.has(step.terminal)) {
      const s = placedSessions.find((p) => p.terminal === step.terminal)?.session

      if (s === undefined) continue

      const shown = activeFocus()?.terminal === step.terminal

      moving.add(step.terminal)
      moveIntoProject(step.terminal, s, cx)

      if (shown) focusWhenShown(step.terminal, s, cx)
      cx.timer.after(FOCUS_MS * FOCUS_TRIES, () => moving.delete(step.terminal))
    }
  }
}

export const followProjects = (groups: readonly ProjectGroup[], moving: Set<string>, cx: Context): void => {
  followPendingLaunch(groups, cx)
  keepSpaces(groups, moving, cx)

  const tabs = new Set(panes().map((p) => local(p.tab)))
  const start = startRequest()

  for (const group of groups) {
    const wanted = awaited(group, start)

    if (wanted?.address) showMain(wanted.address, group, wanted, cx)

    for (const s of group.tops) {
      if (s !== wanted && s.address && tabs.has(sessionTab(s))) adopt(s.address, s)
    }
  }
}

const drawnTerminals = (): Set<string> => {
  const f = activeFocus()

  if (!f || !window.is_window_active()) return new Set()

  const inTab = panes().flatMap((p) => (p.tab === f.tab && p.terminal ? [p.terminal] : []))

  return new Set([...inTab, ...[f.shown].filter((t): t is string => t !== null)])
}

export const seeFinished = (sessions: readonly VibestSession[], seenSent: Set<string>): void => {
  const drawn = drawnTerminals()

  for (const s of sessions) {
    if (s.machine !== LOCAL || s.status !== "done" || s.finishedTurns === null) continue

    const key = `${s.session.sessionId}:${s.finishedTurns}`

    if (s.address === null || !drawn.has(s.address) || seenSent.has(key)) continue

    seenSent.add(key)
    markSeen(s.session.sessionId, s.machine, s.finishedTurns).catch(() => seenSent.delete(key))
  }
}
