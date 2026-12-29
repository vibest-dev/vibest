import type { AgentStatus } from "@vibest/schema/session"
import { panelChild } from "@vibest/state/panel-state"
import { fullName, mainSession, type ProjectGroup } from "@vibest/state/project-groups"
import {
  closeStartPage,
  type HeldConversation,
  projectTargetOn,
  type SessionOrStart,
  type StartIssue,
  type StartPlace,
  type StartRequest,
  startAmong,
  type StartTask,
} from "@vibest/state/project-page"
import { isProjectSpace, local, newWorkMember, projectSpace, TAB_PREFIX } from "@vibest/state/project-space"
import {
  findProjectForSession,
  lastActiveProjectTab,
  previousProjectTab,
  projectTabAtIndex,
  type ProjectTabEntry,
  projectTabList,
} from "@vibest/state/project-tabs"
import { type ProjectTerminal, projectTerminals } from "@vibest/state/space-tabs"
import {
  sameSession,
  type SessionRef,
  STATUS_LABEL,
  type VibestSession,
  type VibestState,
} from "@vibest/state/vibest-model"
import { type AsyncContext, type Context, type Element } from "gpui-kit"
import {
  checking,
  hc,
  notify,
  openOverlay,
  type PaneInfo,
  panes,
  run,
  setShared,
  shared,
  type SpaceInfo,
  spaces,
} from "herdr"

import { readable } from "./controls.ts"
import { firstPageNow } from "./first-start-now.ts"
import { type Selected, tabInFront } from "./focus-target.ts"
import type { HubPage } from "./hub-data.ts"
import { findNode, layoutSteps, MAIN, panelMode, PROJECT_HOME, RIGHT_PANEL, RIGHT_STACK } from "./layout-tree.ts"
import { liveLayout } from "./live-layout.ts"
import { openMenu } from "./menu-overlay.ts"
import { clearPanelFocus, isPanelFocused, markPanelClosedNow, recentlyClosedPanel } from "./panel-focus.ts"
import { closeActivePanelTab, readPanel, setPanelMode, showPanelTab, updatePanel } from "./panel-tabs.ts"
import { afterHeld, afterStart, type ProjectPage, shownAfter } from "./project-page.ts"
import {
  feed,
  hubPage,
  memberKeyOf,
  projectHomeKey,
  projectPageKey,
  selected,
  startRequest,
} from "./project-selection.ts"
import { moveCommand, nativeTabTitle, opensByPeek, spaceUpkeep, tabSessionRef, viewShown } from "./project-space.ts"
import {
  activeFocus,
  focusedVibestSession,
  heldConversation,
  mainPage,
  readProjectTabs,
  recordActivatedProjectTab,
  removeProjectTab,
  sessionTabEntryFrom,
  type SyncedProjectTabs,
} from "./project-tabs-store.ts"
import { startPlace, startPlaces } from "./start-places.ts"
import { META } from "./text-size.ts"
import { agentStatusColor, type Theme } from "./theme-colors.ts"
import { DIALOG_WIDTH } from "./tokens.ts"
import type { Payload } from "./vibest-api.ts"
import { launch, linkIssue } from "./vibest-source.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const statusText = (t: Theme, status: AgentStatus): Element | null => {
  const label = STATUS_LABEL[status]

  return label === null
    ? null
    : readable("project-status", label).flex_none().text_size(META).text_color(agentStatusColor(t, status))
}

const RECENT_KEEP = 8
const FOCUS_TRIES = 30
const FOCUS_MS = 100
const PENDING_LAUNCH_KEY = SIGNAL.pendingLaunch
const PENDING_LAUNCH_MS = 30_000

const sessionTab = (s: VibestSession): string => `${TAB_PREFIX}${s.session.sessionId}`

export { hubPage, projectHomeKey, projectPageKey, selected, type Selected, startPlace, type StartPlace, startRequest }

export interface ProjectRef {
  readonly key: string
}

const leaveFullPanel = (): void => {
  if (panelMode(liveLayout()) === "panel") setPanelMode("chat")
}

export const showSession = (s: VibestSession, project?: ProjectRef | null): boolean => {
  const terminal = s.address

  if (terminal === null) return false

  leaveFullPanel()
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

export const peekSession = (s: VibestSession): boolean => {
  if (s.address === null) return false

  clearPanelFocus()
  run("terminal.peek", { terminal: s.address })

  return true
}

const recentProjects = (groups: readonly ProjectGroup[]): readonly string[] =>
  viewState.recentProjects.get().filter((key) => groups.some((group) => group.key === key))

const START = SIGNAL.starting

const activeTab = (allSpaces: readonly SpaceInfo[]): string | null =>
  allSpaces.find((s) => s.active)?.tabs.find((t) => t.active)?.id ?? null

export type ViewMode = "project" | "space" | "hub" | "first"

const VIEW_CHILD = new Map<ViewMode, string>([
  ["project", "project-view"],
  ["space", "space-view"],
  ["hub", "hub-view"],
  ["first", "first-view"],
])

const leaveHub = (): void => {
  if (shared(SIGNAL.startAsked)) setShared(SIGNAL.startAsked, null)

  if (hubPage() !== null) setShared(SIGNAL.hubPage, null)
}

export const viewMode = (): ViewMode =>
  viewShown(hubPage() !== null, checking() ? null : firstPageNow(), projectPageKey(), spaces())

const setStart = (page: StartRequest | HeldConversation | null): void =>
  setShared(START, page ? JSON.stringify(page) : null)

const showStart = (request: StartRequest | null): void => {
  clearPanelFocus()
  leaveHub()
  setStart(request)
  run("layout.select", { stack: MAIN, child: request ? "start" : "terminals" })
}

export const showHub = (page: HubPage): void => {
  setShared(SIGNAL.startAsked, null)
  setShared(SIGNAL.hubPage, page)
}

export const showTabs = (): void => showStart(null)

export const askStartVibest = (): void => {
  setShared(SIGNAL.startAsked, "asked")
}

export const showOverviewAttention = (): void => {
  setShared(SIGNAL.hubItem, "section")
  showPanelTab("overview")

  if (findNode(liveLayout(), RIGHT_PANEL)?.hidden) setPanelMode("split")
}

export const takeOverviewAttention = (): boolean => {
  if (!shared(SIGNAL.hubItem)) return false

  setShared(SIGNAL.hubItem, null)

  return true
}

export const showProjectHome = (group: ProjectGroup, environmentId = group.members[0]!.environmentId): void => {
  remember(group.key)
  clearPanelFocus()
  setStart(null)
  setShared(SIGNAL.homeEnvironment, environmentId)
  run("layout.select", { stack: MAIN, child: PROJECT_HOME })

  if (findNode(liveLayout(), RIGHT_PANEL)?.hidden) setPanelMode("split")
}

export const openTerminals = (groups: readonly ProjectGroup[]): ProjectTerminal[] => {
  const shown = viewMode() === "project" && projectPageKey() === null

  return projectTerminals(groups, spaces(), panes()).map((t) => ({ ...t, active: t.active && shown }))
}

export const openTerminal = ({ projectKey, spaceId, tabId }: ProjectTerminal): void => {
  remember(projectKey)
  leaveFullPanel()
  showTabs()
  run("space.select", { id: spaceId })
  run("tab.select", { id: tabId })
}

export const selectSpace = (id: string): void => {
  showTabs()
  run("space.select", { id })
}

export const chooseEnvironment = (environmentId: string): void => {
  const request = startRequest()

  if (request) setStart({ ...request, environmentId, fresh: true, launched: null, attempt: undefined })
}

export const openHandoff = ({ environmentId, sessionId }: SessionRef): void => {
  openOverlay({
    mod: "vibest-handoff",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: 420,
    props: { environmentId, sessionId },
  })
}

export const takeStartTask = (request: StartRequest): void => setStart({ ...request, task: undefined })

const launchTop = async (request: StartRequest, payload: Payload<"session.launch">): Promise<SessionRef | null> => {
  const place = startPlace(request)

  if (!place) return null

  const attempt = Math.random()

  setStart({ ...request, fresh: true, launched: null, attempt })

  const launched = await launch(place.projectId, payload, place.environmentId)
  const current = startRequest()

  if (
    launched !== null &&
    current?.attempt === attempt &&
    current.key === request.key &&
    current.environmentId === launched.environmentId
  )
    setStart({ ...current, launched, attempt: undefined })

  return launched
}

export const startTop = async (
  request: StartRequest,
  chosen: { readonly harness: string; readonly agent?: string },
  prompt: string,
  issue?: StartIssue,
): Promise<void> => {
  const launched = await launchTop(request, {
    ...chosen,
    runtime: "hc",
    focus: false,
    harnessSession: "new",
    ...(prompt !== "" && { prompt }),
  })

  if (launched !== null && issue) {
    linkIssue(issue, launched).catch(() => notify({ title: "Couldn't link the session to its issue", level: "error" }))
  }
}

export const resumeTop = async (request: StartRequest, sessionId: string): Promise<void> => {
  await launchTop(request, { sessionId, runtime: "hc", focus: false })
}

const paneOf = (terminal: string): PaneInfo | undefined => panes().find((p) => p.terminal === terminal)

const spaceOfTab = (tab: string): SpaceInfo | undefined => spaces().find((s) => s.tabs.some((t) => t.id === tab))

const placed = (pane: PaneInfo, s: VibestSession, space = spaceOfTab(pane.tab)): boolean =>
  local(space?.id ?? "") === projectSpace(s.session.projectId) && local(pane.tab) === sessionTab(s)

const place = (terminal: string, s: VibestSession): void => {
  hc(["label", terminal, `herdr.space=${projectSpace(s.session.projectId)}`, `herdr.tab=${sessionTab(s)}`]).catch(
    (): undefined => undefined,
  )
}

const moveIntoProject = (
  terminal: string,
  s: VibestSession,
  cx: Context,
  tries = FOCUS_TRIES,
  sent?: ReturnType<typeof moveCommand>[0],
): void => {
  const pane = paneOf(terminal)

  if (pane === undefined) return place(terminal, s)
  const space = spaceOfTab(pane.tab)

  if (!space || placed(pane, s, space)) return
  const [command, args] = moveCommand(space, terminal)

  if (command !== sent) run(command, args)

  if (tries > 0) cx.timer.after(FOCUS_MS, (next) => moveIntoProject(terminal, s, next, tries - 1, command))
}

const focusWhenShown = (terminal: string, s: VibestSession | null, cx: Context, tries = FOCUS_TRIES): void => {
  const pane = paneOf(terminal)

  if (pane && (s === null || placed(pane, s))) {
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
  leaveHub()
  viewState.recentProjects.set([key, ...viewState.recentProjects.get().filter((k) => k !== key)].slice(0, RECENT_KEEP))
  rememberPlace(key)
}

const shownSpace = (): string | null => spaces().find((s) => s.active && !isProjectSpace(s.id))?.id ?? null

export const currentPlace = (groups: readonly ProjectGroup[]): string | null => {
  if (viewMode() === "space") return shownSpace()

  return selected(groups)?.group.key ?? recentProjects(groups)[0] ?? null
}

export const followSpace = (): void => {
  const space = viewMode() === "space" ? shownSpace() : null

  if (space !== null) rememberPlace(space)
}

export const openTop = (group: ProjectGroup, top: VibestSession, cx: Context): void => {
  remember(group.key)

  if (top.address === null) return

  leaveFullPanel()
  showMain(top.address, group, top, cx)
}

export const openAgentTerminal = (
  group: ProjectGroup,
  session: VibestSession,
  hasPlace: boolean,
  cx: Context,
): void => {
  if (session.address === null) return

  if (session.parent === null && group.tops.includes(session)) {
    openTop(group, session, cx)

    return
  }

  clearPanelFocus()
  leaveFullPanel()
  showTabs()
  remember(group.key)
  run(hasPlace ? "pane.focus" : "terminal.keep", { terminal: session.address })
}

export const newTop = (
  group: ProjectGroup,
  fresh: boolean,
  environmentId: string = group.members[0]!.environmentId,
  task?: StartTask,
  behindPopup = false,
): void => {
  const panelKey = memberKeyOf(group.members[0]!)

  if (group.sessions.length === 0 && !(panelKey in viewState.panels.get())) updatePanel({ active: "agents" }, panelKey)

  remember(group.key)
  showStart({
    key: group.key,
    label: group.label,
    fresh,
    places: startPlaces(group),
    environmentId,
    launched: null,
    originTab: activeTab(spaces()),
    task,
    opened: behindPopup ? undefined : Math.random(),
  })
}

export const startWithTask = (group: ProjectGroup, task: StartTask, environmentId?: string): void => {
  leaveFullPanel()
  newTop(group, true, environmentId, task)
}

export type MenuAnchor = "pointer" | { readonly x: number; readonly y: number }

export const openProjectNewMenu = (
  group: ProjectGroup,
  defaultEnvironmentId?: string | null,
  at: MenuAnchor = "pointer",
  agentsOnly = false,
): void => {
  const shown = projectPageKey() === null ? spaces().find((s) => s.active) : undefined

  openMenu({
    mod: "vibest-new-menu",
    kind: "popup",
    width: 260,
    height: 560,
    at,
    props: {
      projectKey: group.key,
      label: fullName(group),
      places: startPlaces(group),
      environmentId: newWorkMember(group, shown, defaultEnvironmentId).environmentId,
      agentsOnly,
    },
  })
}

export const startProjectTerminal = (cx: AsyncContext, group: ProjectGroup): void => {
  const shown = projectPageKey() === null ? spaces().find((s) => s.active) : undefined
  const member = newWorkMember(group, shown)
  const place = startPlaces(group).find((each) => each.environmentId === member.environmentId)

  if (place) requestNewTerminal(cx, group.key, place)
}

export const startProjectTask = (group: ProjectGroup, cx: Context): void => {
  const shown = projectPageKey() === null ? spaces().find((s) => s.active) : undefined
  const member = newWorkMember(group, shown)

  openSessionOrStart(group, { session: null, environmentId: member.environmentId, fresh: true }, cx)
}

export const openSpaceNewMenu = (at: MenuAnchor = "pointer"): void => {
  openMenu({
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

interface PendingLaunch extends SessionRef {
  readonly projectKey: string
  readonly until: number
}

const pendingLaunch = (): PendingLaunch | null => {
  const raw = shared(PENDING_LAUNCH_KEY)

  if (!raw) return null

  try {
    const parsed: PendingLaunch = JSON.parse(String(raw))

    return parsed?.projectKey && parsed?.environmentId && parsed?.sessionId ? parsed : null
  } catch {
    return null
  }
}

const launchProjectAgent = async (projectKey: string, place: StartPlace, harness: string): Promise<void> => {
  remember(projectKey)

  const launched = await launch(
    place.projectId,
    { harness, runtime: "hc", focus: false, harnessSession: "new" },
    place.environmentId,
  )

  if (launched !== null) {
    const next: PendingLaunch = { projectKey, ...launched, until: Date.now() + PENDING_LAUNCH_MS }

    setShared(PENDING_LAUNCH_KEY, JSON.stringify(next))
  }
}

export const requestNewAgent = (cx: AsyncContext, projectKey: string, place: StartPlace, harness: string): void => {
  cx.spawn(
    async () => {
      await launchProjectAgent(projectKey, place, harness).catch(() => {
        notify({ title: `Couldn't start ${harness}`, level: "error" })
      })
    },
    { owner: null },
  )
}

export const requestNewTerminal = (cx: AsyncContext, projectKey: string, place: StartPlace): void => {
  const { machine, directory, projectId } = place

  const labels = ["vibest.runtime=hc", `vibest.project=${projectId}`, `herdr.space=${projectSpace(projectId)}`]

  const open = async (): Promise<void> => {
    if (machine === undefined) throw new Error("no herdr-core machine")

    const opened = await hc([
      "run",
      "--bg",
      "--keep",
      "--no-parent",
      "--no-notify",
      "--json",
      ...(machine === null ? [] : ["--on", machine]),
      "--cwd",
      directory,
      ...labels.flatMap((label) => ["--label", label]),
    ])

    if (opened.code !== 0) throw new Error(opened.stderr)

    const { address }: { readonly address: string } = JSON.parse(opened.stdout)

    remember(projectKey)
    leaveFullPanel()
    showTabs()
    focusWhenShown(address, null, cx)
  }

  cx.spawn(
    async () => {
      await open().catch(() => notify({ title: "Couldn't open a terminal", level: "error" }))
    },
    { owner: null },
  )
}

export const followPendingLaunch = (groups: readonly ProjectGroup[], cx: Context): void => {
  const pending = pendingLaunch()

  if (!pending) return

  if (Date.now() > pending.until) {
    setShared(PENDING_LAUNCH_KEY, null)

    return
  }

  const group = groups.find((g) => g.key === pending.projectKey)
  const wanted = group?.tops.find((s) => sameSession(s.session, pending))

  if (group && wanted?.address) {
    setShared(PENDING_LAUNCH_KEY, null)
    leaveFullPanel()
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

  const live = sessions.find((s) => sameSession(s.session, entry))

  const group =
    groups.find((g) => g.key === projectKey) ??
    groups.find((g) => g.sessions.some((s) => sameSession(s.session, entry)))

  if (!live || live.address === null) return false

  if (live.parent === null && group && group.tops.includes(live)) {
    openTop(group, live, cx)

    return true
  }

  return showSession(live, group ?? { key: projectKey })
}

export const openProjectAt = (group: ProjectGroup, wanted: SessionRef | null, cx: Context): void => {
  const restored = wanted ? group.sessions.find((s) => sameSession(s.session, wanted) && s.address !== null) : undefined

  openSessionOrStart(
    group,
    { session: restored ?? mainSession(group.tops), environmentId: group.members[0]!.environmentId, fresh: false },
    cx,
  )
}

export const openSessionOrStart = (
  group: ProjectGroup,
  { session, environmentId, fresh }: SessionOrStart,
  cx: Context,
): void => {
  clearPanelFocus()

  if (session === null) {
    leaveFullPanel()
    newTop(group, fresh, environmentId)
  } else if (session.parent === null && group.tops.includes(session)) openTop(group, session, cx)
  else showSession(session, group)
}

export const openProject = (group: ProjectGroup, cx: Context): void =>
  openProjectAt(group, lastActiveProjectTab(readProjectTabs(), group.key), cx)

export const openProjectOn = (group: ProjectGroup, environmentId: string, cx: Context): void =>
  openSessionOrStart(
    group,
    projectTargetOn(group, lastActiveProjectTab(readProjectTabs(), group.key, environmentId), environmentId),
    cx,
  )

export const closeStartTab = (groups: readonly ProjectGroup[], cx: Context): void => {
  closeStartPage(groups, startRequest(), {
    setStart,
    restore: (group) => openProject(group, cx),
    overview: (group) => {
      updatePanel({ active: "overview" }, memberKeyOf(group.members[0]!))
      showProjectHome(group)
    },
  })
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

export const activeProjectKey = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  synced?: SyncedProjectTabs,
): string | null => {
  const pageKey = projectPageKey()

  if (pageKey !== null) return pageKey

  if (viewMode() === "space") return null

  const { tabs, focused: target } = synced ?? {
    tabs: readProjectTabs(),
    focused: focusedVibestSession(groups, sessions, panes()),
  }

  if (target !== null) return target.group.key

  const tab = activeFocus()?.tab

  return findProjectForSession(tabs, tabSessionRef(tab ?? "", groups)) ?? selected(groups)?.group.key ?? null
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

  const key = recentProjects(groups)[viewMode() === "space" ? 0 : 1]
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
  if (viewMode() === "hub" || viewMode() === "first") return

  if (viewMode() === "space") {
    run("tab.close")

    return
  }

  if (recentlyClosedPanel()) return

  if (isPanelFocused() && closeActivePanelTab()) {
    markPanelClosedNow()

    return
  }

  const mode = panelMode(liveLayout())

  if (projectPageKey() !== null && mode !== "panel") return closeStartTab(groups, cx)

  if (!tabInFront(activeFocus(), mode)) return

  if (focusedVibestSession(groups, sessions, panes()) !== null) return

  const terminal = openTerminals(groups).find((t) => t.active)

  if (terminal) {
    run("tab.close", { id: terminal.tabId })

    return
  }

  const projectKey = activeProjectKey(groups, sessions)

  if (projectKey !== null) {
    const list = projectTabList(readProjectTabs(), projectKey)

    if (list.activeKey !== null) closeCurrentProjectTab(projectKey, list.activeKey, groups, sessions, cx)
  }
}

const bring = (terminal: string, s: VibestSession, focus: boolean, moving: Set<string>, cx: Context): void => {
  moving.add(terminal)
  moveIntoProject(terminal, s, cx)

  if (focus) focusWhenShown(terminal, s, cx)
  cx.timer.after(FOCUS_MS * FOCUS_TRIES, () => moving.delete(terminal))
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
              title: nativeTabTitle(s, g.tops),
              projectLabel: fullName(g),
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

      if (s !== undefined) bring(step.terminal, s, activeFocus()?.terminal === step.terminal, moving, cx)
    }
  }
}

const followHeld = (groups: readonly ProjectGroup[], moving: Set<string>, cx: Context): void => {
  const held = heldConversation()
  const group = groups.find((g) => g.key === held?.key)

  if (!held || !group || hubPage() !== null) return

  const next = afterHeld(group, held.session, (terminal) => paneOf(terminal)?.tab, activeTab(spaces()))

  if (next === "start") newTop(group, false, held.session.environmentId)
  else if (next?.here) showMain(next.terminal, group, next.session, cx)
  else if (next && !moving.has(next.terminal)) bring(next.terminal, next.session, true, moving, cx)
}

const followStart = (groups: readonly ProjectGroup[]): StartRequest | null => {
  const start = startRequest()
  const group = groups.find((g) => g.key === start?.key)

  if (!start || !group) return start

  const next = startAmong(start, startPlaces(group))

  if (JSON.stringify(next) !== JSON.stringify(start)) setStart(next)

  return next
}

export const followProjects = (groups: readonly ProjectGroup[], moving: Set<string>, cx: Context): void => {
  keepSpaces(groups, moving, cx)

  const start = followStart(groups)

  for (const group of groups) {
    const next = afterStart(group, start, (terminal) => paneOf(terminal) !== undefined)

    if (next) showMain(next.terminal, group, next.session, cx)
  }

  followHeld(groups, moving, cx)
}

export const followNavigation = (
  groups: readonly ProjectGroup[],
  { sessions, note }: VibestState,
  page: ProjectPage,
): void => {
  if (checking()) return

  const allSpaces = spaces()
  const tab = activeTab(allSpaces)
  const covered = hubPage() !== null || Boolean(shared(SIGNAL.startAsked))

  const next = page.follow({
    tab,
    spaces: allSpaces,
    page: mainPage(),
    homeKey: projectHomeKey(),
    covered,
    groups,
    note,
  })

  if (next.page === null) showTabs()
  else if (next.page) setStart(next.page)

  if (next.start) newTop(next.start, false)

  if (shared(SIGNAL.startAsked) && feed.listed.note === "") setShared(SIGNAL.startAsked, null)

  const project = { [MAIN]: next.child, [RIGHT_STACK]: panelChild(readPanel().active) }

  for (const step of layoutSteps(liveLayout(), VIEW_CHILD.get(viewMode())!, project)) run("layout.select", step)

  if (covered) return

  const terminal = openTerminals(groups).find((t) => t.active)
  const front = terminal ? null : focusedVibestSession(groups, sessions, panes())
  const projectKey = terminal?.projectKey ?? front?.group.key
  const space = next.child === "terminals" ? allSpaces.find((s) => s.active) : undefined

  page.shown = shownAfter(page.shown, space, tab, projectKey, front?.session ?? null)

  const shownTab = page.shown?.tabId ?? null

  if ((shared(SIGNAL.shownTab) ?? null) !== shownTab) setShared(SIGNAL.shownTab, shownTab)
}
