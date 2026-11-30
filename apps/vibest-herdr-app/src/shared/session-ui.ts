import { h_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"
import { focused, hc, type PaneInfo, panes, run, setShared, shared } from "herdr"

import { mainSession, type ProjectGroup } from "./project-groups.ts"
import { isProjectTab, local, PROJECT_SPACE, TAB_PREFIX } from "./project-space.ts"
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

export const selected = (groups: readonly ProjectGroup[]): Selected | null => {
  const start = startRequest()

  if (start) {
    const group = groups.find((g) => g.key === start.key)

    return group ? { group, top: null } : null
  }

  const tab = focused()?.tab
  const drawn = new Set(panes().flatMap((p) => (p.tab === tab && p.terminal ? [p.terminal] : [])))

  for (const group of groups) {
    const top = group.tops.find((s) => s.terminal !== null && drawn.has(s.terminal))

    if (top) return { group, top }
  }

  return null
}

export const showSession = (s: VibestSession): boolean => {
  const terminal = s.terminal

  if (terminal === null) return false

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
  const tab = focused()?.tab

  return Boolean(terminal) && panes().some((p) => p.tab === tab && p.terminal === String(terminal))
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

const showMain = (terminal: string, label: string, s: VibestSession, cx: Context): void => {
  showStart(null)
  setShared(OPENED, terminal)
  adopt(terminal, s)
  focusWhenShown(terminal, label, cx)
}

const remember = (key: string): void =>
  setShared(RECENT, [key, ...recentProjects().filter((k) => k !== key)].slice(0, RECENT_KEEP))

export const openTop = (group: ProjectGroup, top: VibestSession, cx: Context): void => {
  remember(group.key)

  if (top.terminal) showMain(top.terminal, group.label, top, cx)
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

    if (wanted?.terminal) showMain(wanted.terminal, group.label, wanted, cx)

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
