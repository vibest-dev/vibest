import { focused, type PaneInfo, setShared, shared } from "herdr"

import type { ProjectGroup } from "./project-groups.ts"
import {
  activateProjectTab,
  closeProjectTab,
  type CloseProjectTabResult,
  EMPTY_PROJECT_TABS,
  entryTabKey,
  type LiveProjectSession,
  parseProjectTabs,
  projectTabList,
  type ProjectTabsState,
  projectTabsEqual,
  pruneProjectTabs,
  serializeProjectTabs,
  type SessionTabEntry,
} from "./project-tabs.ts"
import { LOCAL, type VibestMachine, type VibestSession } from "./vibest-model.ts"

const PROJECT_TABS_KEY = "vibest.project-tabs"
const SYNC_KEY = "vibest.project-tabs-sync"
const PENDING_MS = 1000

interface SyncState {
  readonly pendingFullKey: string | null
  readonly pendingUntil: number
  readonly observedFullKey: string | null
}

const EMPTY_SYNC: SyncState = { pendingFullKey: null, pendingUntil: 0, observedFullKey: null }
const tabsCache = { raw: "", value: EMPTY_PROJECT_TABS }
const syncCache = { raw: "", value: EMPTY_SYNC }

const fullKeyOf = (projectKey: string, tabKey: string): string => `${projectKey}\0${tabKey}`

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
  machine: session.machine,
  sessionId: session.id,
  title: session.name,
  subagent: session.parentId !== null,
})

export const recordActivatedProjectTab = (projectKey: string, entry: SessionTabEntry): ProjectTabsState => {
  if (!projectKey) return readProjectTabs()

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
  readonly group: ProjectGroup
  readonly session: VibestSession
}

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

    if (group) return { group, session: match }
  }

  for (const pane of allPanes) {
    if (pane.tab !== f.tab || pane.terminal === null) continue

    const match = byTerminal.get(pane.terminal)

    if (!match) continue

    const group = bySession.get(`${match.machine}:${match.id}`)

    if (group) return { group, session: match }
  }

  return null
}

export interface SyncProjectTabsInput {
  readonly groups: readonly ProjectGroup[]
  readonly sessions: readonly VibestSession[]
  readonly vibestMachines: readonly VibestMachine[]
  readonly panes: readonly PaneInfo[]
  readonly localLoaded: boolean
  readonly startActive: boolean
}

export interface SyncedProjectTabs {
  readonly tabs: ProjectTabsState
  readonly focused: FocusedVibestSession | null
}

const sameSync = (a: SyncState, b: SyncState): boolean =>
  a.pendingFullKey === b.pendingFullKey && a.pendingUntil === b.pendingUntil && a.observedFullKey === b.observedFullKey

export const syncProjectTabs = (input: SyncProjectTabsInput): SyncedProjectTabs => {
  const liveSessions: LiveProjectSession[] = []

  for (const group of input.groups) {
    const topIds = new Set(group.tops.map((s) => `${s.machine}:${s.id}`))

    for (const session of group.sessions) {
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

  const before = readProjectTabs()
  let next = pruneProjectTabs(before, { sessions: liveSessions, loadedSessionMachines })
  const syncBefore = readSyncState()
  let syncNext = syncBefore
  const liveFocus = focusedVibestSession(input.groups, input.sessions, input.panes)

  if (!input.startActive && liveFocus !== null) {
    const entry = sessionTabEntryFrom(liveFocus.session)
    const tabKey = entryTabKey(entry)
    const liveFullKey = fullKeyOf(liveFocus.group.key, tabKey)
    const now = Date.now()
    const currentList = projectTabList(next, liveFocus.group.key)

    if (syncBefore.pendingFullKey !== null) {
      if (liveFullKey === syncBefore.pendingFullKey) {
        next = activateProjectTab(next, liveFocus.group.key, entry)
        syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
      } else if (now >= syncBefore.pendingUntil) {
        if (liveFullKey !== syncBefore.observedFullKey) {
          next = activateProjectTab(next, liveFocus.group.key, entry)
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
        } else {
          syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: syncBefore.observedFullKey }
        }
      }
    } else if (liveFullKey !== syncBefore.observedFullKey) {
      next = activateProjectTab(next, liveFocus.group.key, entry)
      syncNext = { pendingFullKey: null, pendingUntil: 0, observedFullKey: liveFullKey }
    } else if (currentList.activeKey !== tabKey && currentList.entries.some((item) => entryTabKey(item) === tabKey)) {
      next = activateProjectTab(next, liveFocus.group.key, entry)
    }
  }

  if (!projectTabsEqual(before, next)) writeProjectTabs(next)

  if (!sameSync(syncBefore, syncNext)) writeSyncState(syncNext)

  return { tabs: next, focused: liveFocus }
}
