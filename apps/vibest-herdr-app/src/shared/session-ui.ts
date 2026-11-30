import { h_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"
import { focused, hc, type PaneInfo, panes, run, setShared, shared, spaces } from "herdr"

import { mainSession, type ProjectGroup } from "./project-groups.ts"
import { isProjectTab, local, PROJECT_SPACE, TAB_PREFIX } from "./project-space.ts"
import { SMALL } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { LOCAL, type VibestSession } from "./vibest-model.ts"
import { launch, markSeen } from "./vibest-source.ts"
import {
  focusedWorkingEntry,
  type ProjectMeta,
  readWorkingSet,
  recordActivatedEntry,
  removeWorkingEntry,
  sessionEntryFrom,
} from "./working-set-store.ts"
import { entryAtIndex, entryKey, previousEntry, type WorkingEntry } from "./working-set.ts"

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

export const statusMark = (t: Theme, status: string, lastActive: number | null, now: number): Element => {
  const label = labelOf(status)

  if (label === null) return div().text_size(SMALL()).text_color(t.dim).child(relativeTime(lastActive, now))

  const color = t[status] ?? t.foreground
  const dot = div().size(8).flex_none().rounded_full().bg(color)

  return h_flex()
    .gap(8)
    .items_center()
    .text_size(SMALL())
    .font_medium()
    .text_color(color)
    .child(status === "working" ? dot.loop("opacity", { from: 0.5, to: 1, period: 2000 }) : dot)
    .child(label)
}

const RECENT = "vibest.recent"
const RECENT_KEEP = 8
const FOCUS_TRIES = 30
const FOCUS_MS = 100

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

  const f = focused()
  const tab = f?.tab

  const drawn = new Set([
    ...panes().flatMap((p) => (p.tab === tab && p.terminal ? [p.terminal] : [])),
    ...[f?.terminal, f?.shown, f?.agent].filter((t): t is string => Boolean(t)),
  ])

  for (const group of groups) {
    const top = group.tops.find((s) => s.terminal !== null && drawn.has(s.terminal))

    if (top) return { group, top }
  }

  for (const group of groups) {
    const child = group.sessions.find((s) => s.terminal !== null && drawn.has(s.terminal))

    if (child) return { group, top: rootTop(group, child) }
  }

  return null
}

export const showSession = (s: VibestSession, project?: ProjectMeta | null): boolean => {
  showStart(null)
  recordActivatedEntry(sessionEntryFrom(s, project))

  const terminal = s.terminal

  if (terminal === null) return false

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
}

export const startRequest = (): StartRequest | null => {
  const value = shared(START)

  if (!value) return null

  const request: StartRequest = JSON.parse(String(value))

  return request
}

const OPENED = "vibest.opened-from-project"

const openedFromProject = (): boolean => {
  const terminal = shared(OPENED)

  if (!terminal) return false

  const target = String(terminal)
  const f = focused()

  if (!f) return false

  if (f.terminal === target || f.shown === target || f.agent === target) return true

  return panes().some((p) => p.tab === f.tab && p.terminal === target)
}

export const inVibest = (): boolean => startRequest() !== null || isProjectTab(focused()?.tab) || openedFromProject()

export const startPlace = (request: StartRequest): StartPlace | undefined =>
  request.places.find((p) => p.machine === request.machine) ?? request.places[0]

const setStart = (request: StartRequest | null): void => setShared(START, request ? JSON.stringify(request) : null)

const showStart = (request: StartRequest | null): void => {
  setStart(request)
  run("layout.select", { stack: MAIN, child: request ? "start" : "terminals" })
}

export const showTabs = (): void => {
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

const focusWhenShown = (terminal: string, label: string, cx: Context, tries = FOCUS_TRIES): void => {
  const pane = paneOf(terminal)

  if (pane) {
    if (isProjectTab(pane.tab)) run("tab.rename", { id: pane.tab, name: label })

    run("pane.focus", { terminal })

    return
  }

  if (tries > 0) cx.timer.after(FOCUS_MS, (next) => focusWhenShown(terminal, label, next, tries - 1))
}

const showMain = (terminal: string, group: ProjectGroup, s: VibestSession, cx: Context): void => {
  showStart(null)
  setShared(OPENED, terminal)
  recordActivatedEntry(sessionEntryFrom(s, group))
  adopt(terminal, s)
  focusWhenShown(terminal, group.label, cx)
}

const remember = (key: string): void =>
  setShared(RECENT, [key, ...recentProjects().filter((k) => k !== key)].slice(0, RECENT_KEEP))

export const openTop = (group: ProjectGroup, top: VibestSession, cx: Context): void => {
  remember(group.key)

  if (top.terminal) showMain(top.terminal, group, top, cx)
  else recordActivatedEntry(sessionEntryFrom(top, group))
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
  })
}

export const openProject = (group: ProjectGroup, cx: Context): void => {
  const top = mainSession(group.tops)

  if (top) openTop(group, top, cx)
  else newTop(group, false)
}

export const focusWorkingEntry = (
  entry: WorkingEntry,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): boolean => {
  if (entry.kind === "session") {
    const live = sessions.find((s) => s.machine === entry.machine && s.id === entry.sessionId)

    const group =
      groups.find((g) => g.sessions.some((s) => s.machine === entry.machine && s.id === entry.sessionId)) ??
      groups.find((g) => g.key === entry.projectKey)

    if (!live) {
      recordActivatedEntry(entry)

      return false
    }

    if (live.parentId === null && group && group.tops.includes(live)) {
      openTop(group, live, cx)

      return true
    }

    return showSession(live, group ?? { key: entry.projectKey, label: entry.projectLabel })
  }

  showTabs()
  recordActivatedEntry(entry)

  const liveSpace = spaces().find((s) => s.tabs.some((t) => t.id === entry.tabId))

  if (liveSpace) run("tab.select", { id: entry.tabId })
  else if (entry.spaceId) run("space.select", { id: entry.spaceId })

  return true
}

export const closeWorkingTab = (
  key: string,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const { focus } = removeWorkingEntry(key)

  if (focus !== null) focusWorkingEntry(focus, groups, sessions, cx)
}

export const switchRecentWorkingEntry = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const prev = previousEntry(readWorkingSet())

  if (prev !== null) {
    focusWorkingEntry(prev, groups, sessions, cx)

    return
  }

  const g = groups.find((group) => group.key === previousProject())

  if (g) openProject(g, cx)
}

export const selectWorkingTabIndex = (
  index: number,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  const entry = entryAtIndex(readWorkingSet(), index)

  if (entry !== null) focusWorkingEntry(entry, groups, sessions, cx)
}

export const closeActiveTab = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  cx: Context,
): void => {
  if (startRequest() !== null) {
    showTabs()

    return
  }

  const ws = readWorkingSet()
  const liveFocus = focusedWorkingEntry(groups, sessions, spaces(), panes())

  if (liveFocus?.kind === "session") {
    const key = entryKey(liveFocus)

    if (ws.entries.some((e) => entryKey(e) === key)) closeWorkingTab(key, groups, sessions, cx)

    return
  }

  if (inVibest()) {
    if (ws.activeKey !== null) {
      const active = ws.entries.find((e) => entryKey(e) === ws.activeKey)

      if (active?.kind === "session") closeWorkingTab(ws.activeKey, groups, sessions, cx)
    }

    return
  }

  if (!isProjectTab(focused()?.tab)) run("tab.close")
}

const awaited = (group: ProjectGroup, start: StartRequest | null): VibestSession | null => {
  if (start?.key !== group.key) return null

  if (start.sessionId !== null) return group.tops.find((s) => s.id === start.sessionId) ?? null

  return start.fresh ? null : mainSession(group.tops)
}

export const followProjects = (groups: readonly ProjectGroup[], cx: Context): void => {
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
  const f = focused()

  if (!f || !window.is_window_active()) return new Set()

  const inTab = panes().flatMap((p) => (p.tab === f.tab && p.terminal ? [p.terminal] : []))

  return new Set([...inTab, ...[f.agent, f.shown].filter((t): t is string => t !== null)])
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
