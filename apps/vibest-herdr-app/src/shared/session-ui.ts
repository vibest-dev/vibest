import { h_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { hc, notify, openOverlay, type PaneInfo, panes, run, setShared, shared, type SpaceInfo, spaces } from "herdr"

import { clearPanelFocus, isPanelFocused, markPanelClosedNow, recentlyClosedPanel } from "./panel-focus.ts"
import { closeActivePanelTab } from "./panel-tabs.ts"
import { mainSession, type ProjectGroup } from "./project-groups.ts"
import { isProjectSpace, isProjectTab, local, PROJECT_SPACE, TAB_PREFIX } from "./project-space.ts"
import {
  activeFocus,
  focusedProjectTarget,
  protectTerminalTab,
  readProjectTabs,
  recordActivatedProjectTab,
  removeProjectTab,
  sessionTabEntryFrom,
} from "./project-tabs-store.ts"
import {
  entryTabKey,
  findProjectForSessionId,
  findProjectForTabId,
  findProjectForTerminal,
  lastActiveProjectTab,
  previousProjectTab,
  projectTabAtIndex,
  type ProjectTabEntry,
  projectTabList,
  type TerminalTabEntry,
} from "./project-tabs.ts"
import { SMALL } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { LOCAL, type VibestSession } from "./vibest-model.ts"
import { launch, markSeen } from "./vibest-source.ts"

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

export const statusMark = (t: Theme, status: string, lastActive: number | null, now: number): Element => {
  const label = labelOf(status)

  if (label === null) return div().text_size(SMALL()).text_color(t.dim).child(relativeTime(lastActive, now))

  const color = t[status] ?? t.foreground

  return h_flex()
    .gap(8)
    .items_center()
    .text_size(SMALL())
    .font_medium()
    .text_color(color)
    .when(status !== "working", (el) => el.child(div().size(8).flex_none().rounded_full().bg(color)))
    .child(label)
}

const RECENT = "vibest.recent"
const RECENT_KEEP = 8
const FOCUS_TRIES = 30
const FOCUS_MS = 100
const PENDING_LAUNCH_KEY = "vibest.pending-launch"
const PENDING_LAUNCH_MS = 30_000
const NEW_ACTION_KEY = "vibest.new-action"

const sessionTab = (s: VibestSession): string => `${TAB_PREFIX}${s.id}`

export interface Selected {
  readonly group: ProjectGroup
  readonly top: VibestSession | null
}

const rootTop = (group: ProjectGroup, session: VibestSession): VibestSession | null => {
  const byId = new Map(group.sessions.map((s) => [`${s.machine}:${s.id}`, s]))
  let current: VibestSession | undefined = session
  const seen = new Set<string>()

  while (current && current.parentId !== null) {
    const key = `${current.machine}:${current.id}`

    if (seen.has(key)) break

    seen.add(key)
    current = byId.get(`${current.machine}:${current.parentId}`)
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
    const top = group.tops.find((s) => s.terminal !== null && drawn.has(s.terminal))

    if (top) return { group, top }
  }

  for (const group of groups) {
    const child = group.sessions.find((s) => s.terminal !== null && drawn.has(s.terminal))

    if (child) return { group, top: rootTop(group, child) }
  }

  const tabs = readProjectTabs()

  for (const terminal of drawn) {
    const match = findProjectForTerminal(tabs, terminal)

    if (!match) continue

    const group = groups.find((g) => g.key === match.projectKey)

    if (group) return { group, top: mainSession(group.tops) }
  }

  if (tab) {
    const byTab = findProjectForTabId(tabs, tab) ?? findProjectForTabId(tabs, local(tab))

    if (byTab) {
      const group = groups.find((g) => g.key === byTab.projectKey)

      if (group) return { group, top: mainSession(group.tops) }
    }
  }

  return null
}

export interface ProjectRef {
  readonly key: string
}

export const showSession = (s: VibestSession, project?: ProjectRef | null): boolean => {
  const terminal = s.terminal

  if (terminal === null) return false

  clearPanelFocus()
  showStart(null)

  if (project?.key) {
    remember(project.key)
    recordActivatedProjectTab(project.key, sessionTabEntryFrom(s))
  }

  setShared(OPENED, terminal)

  if (panes().some((p) => p.terminal === terminal)) run("pane.focus", { terminal })
  else run("terminal.peek", { terminal })

  return true
}

const recentProjects = (): string[] => {
  const list = shared(RECENT)

  return Array.isArray(list) ? list.map(String) : []
}

export const previousProject = (): string | null => recentProjects()[1] ?? null

const START = "vibest.starting"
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

const OPENED = "vibest.opened-from-project"

const openedFromProject = (): boolean => {
  const terminal = shared(OPENED)

  if (!terminal) return false

  const target = String(terminal)
  const f = activeFocus()

  if (!f) return false

  if (f.terminal === target || f.shown === target) return true

  return panes().some((p) => p.tab === f.tab && p.terminal === target)
}

export const inVibest = (): boolean =>
  startRequest() !== null || isProjectTab(activeFocus()?.tab) || openedFromProject()

export const startPlace = (request: StartRequest): StartPlace | undefined =>
  request.places.find((p) => p.machine === request.machine) ?? request.places[0]

const setStart = (request: StartRequest | null): void => setShared(START, request ? JSON.stringify(request) : null)

const showStart = (request: StartRequest | null): void => {
  setStart(request)
  run("layout.select", { stack: MAIN, child: request ? "start" : "terminals" })
}

export const showTabs = (): void => {
  clearPanelFocus()
  showStart(null)
  setShared(OPENED, null)
}

export const chooseMachine = (machine: string): void => {
  const request = startRequest()

  if (request) setStart({ ...request, machine })
}

export const startTop = async (request: StartRequest, harness: string): Promise<void> => {
  const place = startPlace(request)

  if (!place) return

  const sessionId = await launch(
    { projectId: place.projectId, harness, runtime: "hc", focus: false, fresh: request.fresh },
    place.machine,
  )

  if (sessionId !== null && startRequest()?.key === request.key) setStart({ ...request, sessionId })
}

const paneOf = (terminal: string): PaneInfo | undefined => panes().find((p) => p.terminal === terminal)

const adopt = (terminal: string, s: VibestSession): void => {
  if (paneOf(terminal)) return

  hc(["label", terminal, `herdr.space=${PROJECT_SPACE}`, `herdr.tab=${sessionTab(s)}`]).catch(
    (): undefined => undefined,
  )
}

const focusWhenShown = (terminal: string, label: string | null, cx: Context, tries = FOCUS_TRIES): void => {
  const pane = paneOf(terminal)

  if (pane) {
    if (label !== null && isProjectTab(pane.tab)) run("tab.rename", { id: pane.tab, name: label })

    run("pane.focus", { terminal })

    return
  }

  if (tries > 0) cx.timer.after(FOCUS_MS, (next) => focusWhenShown(terminal, label, next, tries - 1))
}

const showMain = (terminal: string, group: ProjectGroup, s: VibestSession, cx: Context): void => {
  showStart(null)
  setShared(OPENED, terminal)
  recordActivatedProjectTab(group.key, sessionTabEntryFrom(s))
  adopt(terminal, s)
  focusWhenShown(terminal, group.label, cx)
}

const remember = (key: string): void =>
  setShared(RECENT, [key, ...recentProjects().filter((k) => k !== key)].slice(0, RECENT_KEEP))

export const openTop = (group: ProjectGroup, top: VibestSession, cx: Context): void => {
  remember(group.key)

  if (top.terminal) showMain(top.terminal, group, top, cx)
}

export const newTop = (group: ProjectGroup, fresh: boolean): void => {
  remember(group.key)
  showStart({
    key: group.key,
    label: group.label,
    fresh,
    places: group.members.map((m) => ({
      machine: m.machine,
      projectId: m.project.id,
      directory: m.project.directory,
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
    projectId: m.project.id,
    directory: m.project.directory,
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

type NewAction =
  | {
      readonly kind: "terminal"
      readonly projectKey: string
      readonly label: string
      readonly place: StartPlace
    }
  | {
      readonly kind: "agent"
      readonly projectKey: string
      readonly place: StartPlace
      readonly harness: string
    }

export const requestNewTerminal = (projectKey: string, label: string, place: StartPlace): void => {
  const action: NewAction = { kind: "terminal", projectKey, label, place }

  setShared(NEW_ACTION_KEY, JSON.stringify(action))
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

interface HcRunReply {
  readonly address?: string
  readonly terminal?: string
  readonly result?: { readonly address?: string }
  readonly error?: { readonly message?: string }
}

const spawnProjectTerminal = async (projectKey: string, place: StartPlace, cx: AsyncContext): Promise<void> => {
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const tabId = `${TAB_PREFIX}term-${unique}`

  const args = [
    "run",
    "--bg",
    "--json",
    "--no-parent",
    ...(place.directory ? ["--cwd", place.directory] : []),
    ...(place.machine !== LOCAL ? ["--on", place.machine] : []),
    "--label",
    `herdr.space=${PROJECT_SPACE}`,
    "--label",
    `herdr.tab=${tabId}`,
  ]

  const ran = await hc(args)

  if (ran.code !== 0) {
    let message = ran.stderr.trim() || ran.stdout.trim() || "Failed to start terminal"

    try {
      const parsed: HcRunReply | null = JSON.parse(ran.stdout || ran.stderr)

      if (parsed?.error?.message) message = parsed.error.message
    } catch {
      message = ran.stderr.trim() || ran.stdout.trim() || "Failed to start terminal"
    }

    throw new Error(message)
  }

  const parsed: HcRunReply | null = JSON.parse(ran.stdout)
  const rawAddress = parsed?.address ?? parsed?.result?.address ?? parsed?.terminal ?? ""

  if (!rawAddress) throw new Error("hc run returned no terminal address")

  const terminal = place.machine === LOCAL || rawAddress.includes("/") ? rawAddress : `${place.machine}/${rawAddress}`

  const entry: TerminalTabEntry = {
    kind: "terminal",
    machine: place.machine,
    terminal,
    tabId,
    title: "Terminal",
  }

  remember(projectKey)
  showStart(null)
  setShared(OPENED, terminal)
  protectTerminalTab(terminal)
  recordActivatedProjectTab(projectKey, entry)
  focusWhenShown(terminal, null, cx)
}

const launchProjectAgent = async (projectKey: string, place: StartPlace, harness: string): Promise<void> => {
  remember(projectKey)

  const sessionId = await launch(
    { projectId: place.projectId, harness, runtime: "hc", focus: false, fresh: true },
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

  if (action.kind === "terminal") {
    const { projectKey, place } = action

    cx.spawn(async (task) => {
      await spawnProjectTerminal(projectKey, place, task).catch((error: Error) => {
        notify({ title: "Could not open terminal", body: error.message, level: "error" })
      })
    })

    return
  }

  const { projectKey, place, harness } = action

  cx.spawn(async () => {
    await launchProjectAgent(projectKey, place, harness).catch((error: Error) => {
      notify({ title: `Could not start ${harness}`, body: error.message, level: "error" })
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
  const wanted = group?.tops.find((s) => s.id === pending.sessionId)

  if (group && wanted?.terminal) {
    setShared(PENDING_LAUNCH_KEY, null)
    showMain(wanted.terminal, group, wanted, cx)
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

  if (entry.kind === "terminal") {
    remember(projectKey)
    showStart(null)
    setShared(OPENED, entry.terminal)
    recordActivatedProjectTab(projectKey, entry)
    focusWhenShown(entry.terminal, null, cx)

    return true
  }

  const live = sessions.find((s) => s.machine === entry.machine && s.id === entry.sessionId)

  const group =
    groups.find((g) => g.key === projectKey) ??
    groups.find((g) => g.sessions.some((s) => s.machine === entry.machine && s.id === entry.sessionId))

  if (!live || live.terminal === null) return false

  if (live.parentId === null && group && group.tops.includes(live)) {
    openTop(group, live, cx)

    return true
  }

  return showSession(live, group ?? { key: projectKey })
}

export const openProject = (group: ProjectGroup, cx: Context): void => {
  clearPanelFocus()
  const saved = lastActiveProjectTab(readProjectTabs(), group.key)

  if (saved?.kind === "terminal" && panes().some((p) => p.terminal === saved.terminal)) {
    focusProjectTab(group.key, saved, [group], group.sessions, cx)

    return
  }

  const restored =
    saved?.kind === "session"
      ? group.sessions.find((s) => s.machine === saved.machine && s.id === saved.sessionId && s.terminal !== null)
      : undefined

  if (restored) {
    if (restored.parentId === null && group.tops.includes(restored)) {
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
  const list = projectTabList(readProjectTabs(), projectKey)
  const target = list.entries.find((item) => entryTabKey(item) === key)
  const { focus } = removeProjectTab(projectKey, key)

  if (target?.kind === "terminal") {
    const pane = paneOf(target.terminal)

    if (pane) run("tab.close", { id: pane.tab, confirmed: true })
    else run("terminal.kill", { terminal: target.terminal })
  }

  if (focus !== null) focusProjectTab(projectKey, focus, groups, sessions, cx)
}

const activeProjectKey = (groups: readonly ProjectGroup[], sessions: readonly VibestSession[]): string | null => {
  const start = startRequest()

  if (start) return start.key

  const tabs = readProjectTabs()
  const target = focusedProjectTarget(tabs, groups, sessions, panes())

  if (target !== null) return target.kind === "session" ? target.group.key : target.projectKey

  const tab = activeFocus()?.tab

  if (isProjectTab(tab)) {
    const localTab = local(tab ?? "")
    const byTab = findProjectForTabId(tabs, tab ?? "") ?? findProjectForTabId(tabs, localTab)

    if (byTab) return byTab.projectKey

    return findProjectForSessionId(tabs, localTab.slice(TAB_PREFIX.length))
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

  const g = groups.find((group) => group.key === previousProject())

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

  if (inVibest()) return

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
  if (recentlyClosedPanel()) return

  if (isPanelFocused() && closeActivePanelTab()) {
    markPanelClosedNow()

    return
  }

  if (startRequest() !== null) {
    showTabs()

    return
  }

  const tabs = readProjectTabs()
  const target = focusedProjectTarget(tabs, groups, sessions, panes())

  if (target !== null) {
    if (target.kind === "terminal") {
      closeCurrentProjectTab(target.projectKey, entryTabKey(target.entry), groups, sessions, cx)

      return
    }

    const entry = sessionTabEntryFrom(target.session)

    if (entry.topLevel) return

    const key = entryTabKey(entry)
    const list = projectTabList(tabs, target.group.key)

    if (list.entries.some((item) => entryTabKey(item) === key)) {
      closeCurrentProjectTab(target.group.key, key, groups, sessions, cx)
    }

    return
  }

  if (inVibest()) {
    const projectKey = activeProjectKey(groups, sessions)

    if (projectKey !== null) {
      const list = projectTabList(tabs, projectKey)

      if (list.activeKey !== null) closeCurrentProjectTab(projectKey, list.activeKey, groups, sessions, cx)
    }

    return
  }

  if (!isProjectTab(activeFocus()?.tab)) run("tab.close")
}

const awaited = (group: ProjectGroup, start: StartRequest | null): VibestSession | null => {
  if (start?.key !== group.key) return null

  if (start.sessionId !== null) return group.tops.find((s) => s.id === start.sessionId) ?? null

  return start.fresh ? null : mainSession(group.tops)
}

export const followProjects = (groups: readonly ProjectGroup[], cx: Context): void => {
  followPendingLaunch(groups, cx)

  const tabs = new Set(panes().map((p) => local(p.tab)))
  const start = startRequest()

  for (const group of groups) {
    const wanted = awaited(group, start)

    if (wanted?.terminal) showMain(wanted.terminal, group, wanted, cx)

    for (const s of group.tops) {
      if (s !== wanted && s.terminal && tabs.has(sessionTab(s))) adopt(s.terminal, s)
    }
  }
}

const seenSent = new Set<string>()

const drawnTerminals = (): Set<string> => {
  const f = activeFocus()

  if (!f || !window.is_window_active()) return new Set()

  const inTab = panes().flatMap((p) => (p.tab === f.tab && p.terminal ? [p.terminal] : []))

  return new Set([...inTab, ...[f.shown].filter((t): t is string => t !== null)])
}

export const seeFinished = (sessions: readonly VibestSession[]): void => {
  const drawn = drawnTerminals()

  for (const s of sessions) {
    if (s.machine !== LOCAL || s.status !== "done" || s.finished === null) continue

    const key = `${s.id}:${s.finished}`

    if (s.terminal === null || !drawn.has(s.terminal) || seenSent.has(key)) continue

    seenSent.add(key)
    markSeen(s.id, s.finished).catch(() => seenSent.delete(key))
  }
}
