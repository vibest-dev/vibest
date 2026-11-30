import { focused, type PaneInfo, setShared, shared, type SpaceInfo } from "herdr"

import type { ProjectGroup } from "./project-groups.ts"
import { isProjectSpace, isProjectTab } from "./project-space.ts"
import { regularTabTitle } from "./thread-title.ts"
import { LOCAL, type VibestMachine, type VibestSession } from "./vibest-model.ts"
import {
  activateEntry,
  closeEntry,
  type CloseEntryResult,
  EMPTY_WORKING_SET,
  entryKey,
  type LiveSessionMeta,
  type LiveTabMeta,
  parseWorkingSet,
  pruneWorkingSet,
  serializeWorkingSet,
  type SessionWorkingEntry,
  type WorkingEntry,
  type WorkingSet,
  workingSetsEqual,
} from "./working-set.ts"

const WORKING_SET_KEY = "vibest.working-set"
const SYNC_KEY = "vibest.working-set-sync"
const PENDING_MS = 1000

interface SyncState {
  readonly pendingKey: string | null
  readonly pendingUntil: number
  readonly observedKey: string | null
}

const EMPTY_SYNC: SyncState = { pendingKey: null, pendingUntil: 0, observedKey: null }
const setCache = { raw: "", value: EMPTY_WORKING_SET }
const syncCache = { raw: "", value: EMPTY_SYNC }

const readSyncState = (): SyncState => {
  const raw = String(shared(SYNC_KEY) ?? "")

  if (raw !== syncCache.raw) {
    syncCache.raw = raw

    try {
      const parsed: Partial<SyncState> | null = raw === "" ? null : JSON.parse(raw)

      syncCache.value = parsed
        ? {
            pendingKey: parsed.pendingKey ? String(parsed.pendingKey) : null,
            pendingUntil: Number(parsed.pendingUntil ?? 0),
            observedKey: parsed.observedKey ? String(parsed.observedKey) : null,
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

export const readWorkingSet = (): WorkingSet => {
  const fromShared = shared(WORKING_SET_KEY)
  const raw = fromShared ? String(fromShared) : (localStorage.getItem(WORKING_SET_KEY) ?? "")

  if (raw !== setCache.raw) {
    setCache.raw = raw
    setCache.value = parseWorkingSet(raw)
  }

  return setCache.value
}

export const writeWorkingSet = (next: WorkingSet): void => {
  const raw = serializeWorkingSet(next)

  localStorage.setItem(WORKING_SET_KEY, raw)

  if (String(shared(WORKING_SET_KEY) ?? "") !== raw) setShared(WORKING_SET_KEY, raw)
}

export const hydrateWorkingSet = (): void => {
  if (shared(WORKING_SET_KEY)) return

  const stored = localStorage.getItem(WORKING_SET_KEY)

  if (!stored) return

  const parsed = parseWorkingSet(stored)

  if (parsed.entries.length > 0) setShared(WORKING_SET_KEY, serializeWorkingSet(parsed))
}

export interface ProjectMeta {
  readonly key: string
  readonly label: string
}

export const sessionEntryFrom = (session: VibestSession, project?: ProjectMeta | null): SessionWorkingEntry => ({
  kind: "session",
  machine: session.machine,
  sessionId: session.id,
  title: session.name,
  projectKey: project?.key ?? "",
  projectLabel: project?.label ?? "",
})

export const recordActivatedEntry = (entry: WorkingEntry): WorkingSet => {
  const before = readWorkingSet()
  const next = activateEntry(before, entry)
  const key = entryKey(entry)

  if (!workingSetsEqual(before, next)) writeWorkingSet(next)

  writeSyncState({ pendingKey: key, pendingUntil: Date.now() + PENDING_MS, observedKey: key })

  return next
}

export const removeWorkingEntry = (key: string): CloseEntryResult => {
  const before = readWorkingSet()
  const result = closeEntry(before, key)

  if (!workingSetsEqual(before, result.next)) writeWorkingSet(result.next)

  if (result.focus !== null) {
    const focusKey = entryKey(result.focus)

    writeSyncState({ pendingKey: focusKey, pendingUntil: Date.now() + PENDING_MS, observedKey: focusKey })
  } else if (before.activeKey === key) {
    writeSyncState({ pendingKey: null, pendingUntil: 0, observedKey: key })
  }

  return result
}

const groupLookup = (groups: readonly ProjectGroup[]): Map<string, ProjectGroup> => {
  const map = new Map<string, ProjectGroup>()

  for (const group of groups) {
    for (const session of group.sessions) map.set(`${session.machine}:${session.id}`, group)
  }

  return map
}

export const focusedWorkingEntry = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allSpaces: readonly SpaceInfo[],
  allPanes: readonly PaneInfo[],
): WorkingEntry | null => {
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

    if (match) return sessionEntryFrom(match, bySession.get(`${match.machine}:${match.id}`))
  }

  for (const pane of allPanes) {
    if (pane.tab !== f.tab || pane.terminal === null) continue

    const match = byTerminal.get(pane.terminal)

    if (match) return sessionEntryFrom(match, bySession.get(`${match.machine}:${match.id}`))
  }

  if (!f.tab || isProjectSpace(f.space) || isProjectTab(f.tab)) return null

  for (const space of allSpaces) {
    if (isProjectSpace(space.id)) continue

    const tab = space.tabs.find((t) => t.id === f.tab)

    if (!tab) continue

    const tabPanes = allPanes.filter((p) => p.tab === tab.id)

    return {
      kind: "tab",
      tabId: tab.id,
      spaceId: space.id,
      title: regularTabTitle(space, tab, tabPanes),
    }
  }

  return null
}

export interface HerdrMachineLayout {
  readonly name: string | null
  readonly layout: "loading" | "ready" | "unavailable"
}

export interface SyncWorkingSetInput {
  readonly groups: readonly ProjectGroup[]
  readonly sessions: readonly VibestSession[]
  readonly vibestMachines: readonly VibestMachine[]
  readonly spaces: readonly SpaceInfo[]
  readonly panes: readonly PaneInfo[]
  readonly herdrMachines: readonly HerdrMachineLayout[]
  readonly localLoaded: boolean
  readonly startActive: boolean
}

const sameSync = (a: SyncState, b: SyncState): boolean =>
  a.pendingKey === b.pendingKey && a.pendingUntil === b.pendingUntil && a.observedKey === b.observedKey

export const syncWorkingSet = (input: SyncWorkingSetInput): WorkingSet => {
  const bySession = groupLookup(input.groups)

  const liveSessions: LiveSessionMeta[] = input.sessions.map((session) => {
    const group = bySession.get(`${session.machine}:${session.id}`)

    return {
      machine: session.machine,
      sessionId: session.id,
      title: session.name,
      projectKey: group?.key ?? "",
      projectLabel: group?.label ?? "",
    }
  })

  const loadedSessionMachines = new Set<string>()

  if (input.localLoaded) loadedSessionMachines.add(LOCAL)

  for (const machine of input.vibestMachines) {
    if (machine.state === "connected") loadedSessionMachines.add(machine.name)
  }

  const liveTabs: LiveTabMeta[] = []

  for (const space of input.spaces) {
    if (isProjectSpace(space.id)) continue

    for (const tab of space.tabs) {
      if (isProjectTab(tab.id)) continue

      const tabPanes = input.panes.filter((p) => p.tab === tab.id)

      liveTabs.push({
        tabId: tab.id,
        spaceId: space.id,
        title: regularTabTitle(space, tab, tabPanes),
      })
    }
  }

  const loadedTabMachines = new Set<string>()

  for (const machine of input.herdrMachines) {
    if (machine.layout === "ready") loadedTabMachines.add(machine.name ?? LOCAL)
  }

  if (loadedTabMachines.size === 0 && input.spaces.length > 0 && input.herdrMachines.length === 0) {
    loadedTabMachines.add(LOCAL)
  }

  const before = readWorkingSet()

  let next = pruneWorkingSet(before, {
    sessions: liveSessions,
    loadedSessionMachines,
    tabs: liveTabs,
    loadedTabMachines,
    localMachine: LOCAL,
  })

  const syncBefore = readSyncState()
  let syncNext = syncBefore

  if (!input.startActive) {
    const liveFocus = focusedWorkingEntry(input.groups, input.sessions, input.spaces, input.panes)
    const liveKey = liveFocus ? entryKey(liveFocus) : null
    const now = Date.now()

    if (syncBefore.pendingKey !== null) {
      if (liveKey === syncBefore.pendingKey && liveFocus !== null) {
        next = activateEntry(next, liveFocus)
        syncNext = { pendingKey: null, pendingUntil: 0, observedKey: liveKey }
      } else if (now >= syncBefore.pendingUntil) {
        if (liveFocus !== null && liveKey !== syncBefore.observedKey) {
          next = activateEntry(next, liveFocus)
          syncNext = { pendingKey: null, pendingUntil: 0, observedKey: liveKey }
        } else {
          syncNext = { pendingKey: null, pendingUntil: 0, observedKey: syncBefore.observedKey }
        }
      }
    } else if (liveFocus !== null && liveKey !== syncBefore.observedKey) {
      next = activateEntry(next, liveFocus)
      syncNext = { pendingKey: null, pendingUntil: 0, observedKey: liveKey }
    } else if (
      liveFocus !== null &&
      liveKey !== null &&
      next.activeKey !== liveKey &&
      next.entries.some((entry) => entryKey(entry) === liveKey)
    ) {
      next = activateEntry(next, liveFocus)
    }
  }

  if (!workingSetsEqual(before, next)) writeWorkingSet(next)

  if (!sameSync(syncBefore, syncNext)) writeSyncState(syncNext)

  return next
}
