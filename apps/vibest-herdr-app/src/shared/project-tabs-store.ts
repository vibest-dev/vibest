import { focused, type PaneInfo, setShared, shared } from "herdr"

import { shownFile } from "./file-view.ts"
import type { ProjectGroup } from "./project-groups.ts"
import { local } from "./project-space.ts"
import {
  activateProjectTab,
  closeProjectTab,
  type CloseProjectTabResult,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  findProjectForTabId,
  findProjectForTerminal,
  type LiveProjectSession,
  type LiveProjectTerminal,
  parseProjectTabs,
  type ProjectTabEntry,
  projectTabList,
  type ProjectTabsState,
  projectTabsEqual,
  pruneProjectTabs,
  serializeProjectTabs,
  type SessionTabEntry,
  type TerminalTabEntry,
  terminalTabKey,
} from "./project-tabs.ts"
import { LOCAL, type VibestMachine, type VibestSession } from "./vibest-model.ts"

const PROJECT_TABS_KEY = "vibest.project-tabs"
const SYNC_KEY = "vibest.project-tabs-sync"
const PROTECTED_KEY = "vibest.project-tabs-protected"
const PENDING_MS = 1000
const SPAWN_PROTECT_MS = 6000

interface SyncState {
  readonly pendingFullKey: string | null
  readonly pendingUntil: number
  readonly observedFullKey: string | null
}

const EMPTY_SYNC: SyncState = { pendingFullKey: null, pendingUntil: 0, observedFullKey: null }
const tabsCache = { raw: "", value: EMPTY_PROJECT_TABS }
const syncCache = { raw: "", value: EMPTY_SYNC }

const fullKeyOf = (projectKey: string, tabKey: string): string => `${projectKey}\0${tabKey}`

const looksLikePath = (s: string): boolean => /^[~/]|^[A-Za-z]:\\/.test(s) || s.includes("@")

export const terminalTabTitle = (pane: PaneInfo | undefined, fallback = "Terminal"): string => {
  if (!pane) return fallback || "Terminal"

  if (pane.name) return pane.name

  const raw = (pane.title ?? "").trim()

  if (raw && raw !== pane.terminal && !looksLikePath(raw) && raw.toLowerCase() !== pane.program?.key) return raw

  return pane.program?.name || fallback || "Terminal"
}

const readSyncState = (): SyncState => {
  const raw = String(shared(SYNC_KEY) ?? "")

  if (raw !== syncCache.raw) {
    syncCache.raw = raw

    try {
      const parsed: Partial<SyncState> | null = raw === "" ? null : JSON.parse(raw)

      syncCache.value = parsed
        ? {
            pendingFullKey: parsed.pendingFullKey ? String(parsed.pendingFullKey) : null,
            pendingUntil: Number(parsed.pendingUntil ?? 0),
            observedFullKey: parsed.observedFullKey ? String(parsed.observedFullKey) : null,
          }
        : EMPTY_SYNC
    } catch {
      syncCache.value = EMPTY_SYNC
    }
  }

  return syncCache.value
}

const writeSyncState = (next: SyncState): void => {
  const raw = JSON.stringify(next)

  if (String(shared(SYNC_KEY) ?? "") !== raw) setShared(SYNC_KEY, raw)
}

const readProtectedTerminals = (now: number): Record<string, number> => {
  const raw = String(shared(PROTECTED_KEY) ?? "")

  if (!raw) return {}

  try {
    const parsed: Readonly<Record<string, number>> = JSON.parse(raw)

    return Object.fromEntries(Object.entries(parsed).filter(([, until]) => until > now))
  } catch {
    return {}
  }
}

export const protectTerminalTab = (terminal: string, durationMs = SPAWN_PROTECT_MS): void => {
  const now = Date.now()
  const next = { ...readProtectedTerminals(now), [terminalTabKey(terminal)]: now + durationMs }

  setShared(PROTECTED_KEY, JSON.stringify(next))
}

export const readProjectTabs = (): ProjectTabsState => {
  const fromShared = shared(PROJECT_TABS_KEY)
  const raw = fromShared ? String(fromShared) : (localStorage.getItem(PROJECT_TABS_KEY) ?? "")

  if (raw !== tabsCache.raw) {
    tabsCache.raw = raw
    tabsCache.value = parseProjectTabs(raw)
  }

  return tabsCache.value
}

export const writeProjectTabs = (next: ProjectTabsState): void => {
  const raw = serializeProjectTabs(next)

  localStorage.setItem(PROJECT_TABS_KEY, raw)

  if (String(shared(PROJECT_TABS_KEY) ?? "") !== raw) setShared(PROJECT_TABS_KEY, raw)
}

export const hydrateProjectTabs = (): void => {
  if (shared(PROJECT_TABS_KEY)) return

  const stored = localStorage.getItem(PROJECT_TABS_KEY)

  if (!stored) return

  const parsed = parseProjectTabs(stored)

  if (Object.keys(parsed.byProject).length > 0) setShared(PROJECT_TABS_KEY, serializeProjectTabs(parsed))
}

export const sessionTabEntryFrom = (session: VibestSession): SessionTabEntry => ({
  kind: "session",
  machine: session.machine,
  sessionId: session.id,
  title: session.name,
  topLevel: session.parentId === null,
})

export const recordActivatedProjectTab = (projectKey: string, entry: ProjectTabEntry): ProjectTabsState => {
  if (!projectKey || (entry.kind === "session" && !entry.topLevel)) return readProjectTabs()

  const before = readProjectTabs()
  const next = activateProjectTab(before, projectKey, entry)
  const fullKey = fullKeyOf(projectKey, entryTabKey(entry))

  if (!projectTabsEqual(before, next)) writeProjectTabs(next)

  writeSyncState({ pendingFullKey: fullKey, pendingUntil: Date.now() + PENDING_MS, observedFullKey: fullKey })

  return next
}

export const removeProjectTab = (projectKey: string, key: string): CloseProjectTabResult => {
  const before = readProjectTabs()
  const beforeList = projectTabList(before, projectKey)
  const result = closeProjectTab(before, projectKey, key)

  if (!projectTabsEqual(before, result.next)) writeProjectTabs(result.next)

  if (result.focus !== null) {
    const focusFullKey = fullKeyOf(projectKey, entryTabKey(result.focus))

    writeSyncState({
      pendingFullKey: focusFullKey,
      pendingUntil: Date.now() + PENDING_MS,
      observedFullKey: focusFullKey,
    })
  } else if (beforeList.activeKey === key) {
    writeSyncState({ pendingFullKey: null, pendingUntil: 0, observedFullKey: fullKeyOf(projectKey, key) })
  }

  return result
}

export interface FocusedVibestSession {
  readonly kind: "session"
  readonly group: ProjectGroup
  readonly session: VibestSession
}

export interface FocusedProjectTerminal {
  readonly kind: "terminal"
  readonly projectKey: string
  readonly group: ProjectGroup | null
  readonly entry: TerminalTabEntry
}

export type FocusedProjectTarget = FocusedVibestSession | FocusedProjectTerminal

const groupLookup = (groups: readonly ProjectGroup[]): Map<string, ProjectGroup> => {
  const map = new Map<string, ProjectGroup>()

  for (const group of groups) {
    for (const session of group.sessions) map.set(`${session.machine}:${session.id}`, group)
  }

  return map
}

export const focusedVibestSession = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedVibestSession | null => {
  const f = focused()

  if (!f) return null

  const byTerminal = new Map<string, VibestSession>()

  for (const session of sessions) {
    if (session.terminal !== null) byTerminal.set(session.terminal, session)
  }

  const bySession = groupLookup(groups)
  const direct = [f.terminal, f.shown, f.agent].filter((t): t is string => t !== null)

  for (const terminal of direct) {
    const match = byTerminal.get(terminal)

    if (!match) continue

    const group = bySession.get(`${match.machine}:${match.id}`)

    if (group) return { kind: "session", group, session: match }
  }

  for (const pane of allPanes) {
    if (pane.tab !== f.tab || pane.terminal === null) continue

    const match = byTerminal.get(pane.terminal)

    if (!match) continue

    const group = bySession.get(`${match.machine}:${match.id}`)

    if (group) return { kind: "session", group, session: match }
  }

  return null
}

export const focusedProjectTarget = (
  tabs: ProjectTabsState,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedProjectTarget | null => {
  const sessionMatch = focusedVibestSession(groups, sessions, allPanes)

  if (sessionMatch !== null) return sessionMatch

  const f = focused()

  if (!f) return null

  const terminals = [
    ...[f.terminal, f.shown, f.agent].filter((t): t is string => t !== null),
    ...allPanes.flatMap((p) => (p.tab === f.tab && p.terminal ? [p.terminal] : [])),
  ]

  for (const terminal of terminals) {
    const match = findProjectForTerminal(tabs, terminal)

    if (match) {
      return {
        kind: "terminal",
        projectKey: match.projectKey,
        group: groups.find((g) => g.key === match.projectKey) ?? null,
        entry: match.entry,
      }
    }
  }

  if (f.tab) {
    const byTab = findProjectForTabId(tabs, f.tab) ?? findProjectForTabId(tabs, local(f.tab))

    if (byTab) {
      return {
        kind: "terminal",
        projectKey: byTab.projectKey,
        group: groups.find((g) => g.key === byTab.projectKey) ?? null,
        entry: byTab.entry,
      }
    }
  }

  return null
}

export interface HerdrMachineLayout {
  readonly name: string | null
  readonly layout: "loading" | "ready" | "unavailable"
}

export interface SyncProjectTabsInput {
  readonly groups: readonly ProjectGroup[]
  readonly sessions: readonly VibestSession[]
  readonly vibestMachines: readonly VibestMachine[]
  readonly panes: readonly PaneInfo[]
  readonly herdrMachines: readonly HerdrMachineLayout[]
  readonly localLoaded: boolean
  readonly startActive: boolean
}

export interface SyncedProjectTabs {
  readonly tabs: ProjectTabsState
  readonly focused: FocusedProjectTarget | null
}

const sameSync = (a: SyncState, b: SyncState): boolean =>
  a.pendingFullKey === b.pendingFullKey && a.pendingUntil === b.pendingUntil && a.observedFullKey === b.observedFullKey

export const syncProjectTabs = (input: SyncProjectTabsInput): SyncedProjectTabs => {
  const liveSessions: LiveProjectSession[] = []
  const sessionTerminals = new Set<string>()

  for (const group of input.groups) {
    const topIds = new Set(group.tops.map((s) => `${s.machine}:${s.id}`))

    for (const session of group.sessions) {
      if (session.terminal === null) continue

      sessionTerminals.add(session.terminal)

      liveSessions.push({
        projectKey: group.key,
        machine: session.machine,
        sessionId: session.id,
        title: session.name,
        isTop: topIds.has(`${session.machine}:${session.id}`),
      })
    }
  }

  const loadedSessionMachines = new Set<string>()

  if (input.localLoaded) loadedSessionMachines.add(LOCAL)

  for (const machine of input.vibestMachines) {
    if (machine.state === "connected") loadedSessionMachines.add(machine.name)
  }

  const liveTerminals: LiveProjectTerminal[] = []

  for (const pane of input.panes) {
    if (pane.terminal === null || sessionTerminals.has(pane.terminal)) continue

    liveTerminals.push({
      terminal: pane.terminal,
      tabId: pane.tab,
      title: terminalTabTitle(pane),
    })
  }

  const loadedTerminalMachines = new Set<string>()

  for (const machine of input.herdrMachines) {
    if (machine.layout === "ready") loadedTerminalMachines.add(machine.name ?? LOCAL)
  }

  if (loadedTerminalMachines.size === 0 && input.panes.length > 0 && input.herdrMachines.length === 0) {
    loadedTerminalMachines.add(LOCAL)
  }

  const now = Date.now()
  const protectedTerminalKeys = new Set(Object.keys(readProtectedTerminals(now)))
  const before = readProjectTabs()

  let next = pruneProjectTabs(before, {
    sessions: liveSessions,
    loadedSessionMachines,
    terminals: liveTerminals,
    loadedTerminalMachines,
    protectedTerminalKeys,
  })

  const syncBefore = readSyncState()
  let syncNext = syncBefore
  const liveFocus = focusedProjectTarget(next, input.groups, input.sessions, input.panes)

  const ownedFocus = liveFocus?.kind === "session" && liveFocus.session.parentId !== null

  if (!input.startActive && liveFocus !== null && !ownedFocus && shownFile() === null) {
    const projectKey = liveFocus.kind === "session" ? liveFocus.group.key : liveFocus.projectKey

    const entry: ProjectTabEntry =
      liveFocus.kind === "session" ? sessionTabEntryFrom(liveFocus.session) : liveFocus.entry

    const tabKey = entryTabKey(entry)
    const liveFullKey = fullKeyOf(projectKey, tabKey)
    const currentList = projectTabList(next, projectKey)

    if (syncBefore.pendingFullKey !== null) {
      if (liveFullKey === syncBefore.pendingFullKey) {
        next = activateProjectTab(next, projectKey, entry)
        syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
      } else if (now >= syncBefore.pendingUntil) {
        if (liveFullKey !== syncBefore.observedFullKey) {
          next = activateProjectTab(next, projectKey, entry)
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
        } else {
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: syncBefore.observedFullKey }
        }
      }
    } else if (liveFullKey !== syncBefore.observedFullKey) {
      next = activateProjectTab(next, projectKey, entry)
      syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
    } else if (currentList.activeKey !== tabKey && currentList.entries.some((item) => entryTabKey(item) === tabKey)) {
      next = activateProjectTab(next, projectKey, entry)
    }
  }

  if (!projectTabsEqual(before, next)) writeProjectTabs(next)

  if (!sameSync(syncBefore, syncNext)) writeSyncState(syncNext)

  return { tabs: next, focused: liveFocus }
}
