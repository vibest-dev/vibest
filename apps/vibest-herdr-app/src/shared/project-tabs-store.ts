import { focused, type PaneInfo, setShared, shared, spaces } from "herdr"

import {
  type FocusedProjectTarget,
  type FocusedVibestSession,
  type FocusInfo,
  resolveActiveFocus,
  resolveFocusedVibestSession,
} from "./focus-target.ts"
import type { ProjectGroup } from "./project-groups.ts"
import {
  activateProjectTab,
  closeProjectTab,
  type CloseProjectTabResult,
  entryTabKey,
  type LiveProjectSession,
  type ProjectTabEntry,
  projectTabList,
  type ProjectTabsState,
  projectTabsEqual,
  pruneProjectTabs,
  type SessionTabEntry,
} from "./project-tabs.ts"
import { LOCAL, type VibestMachine, type VibestSession } from "./vibest-model.ts"
import { SIGNAL } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

const SYNC_KEY = SIGNAL.projectTabsSync
const PENDING_MS = 1000

interface SyncState {
  readonly pendingFullKey: string | null
  readonly pendingUntil: number
  readonly observedFullKey: string | null
}

const EMPTY_SYNC: SyncState = { pendingFullKey: null, pendingUntil: 0, observedFullKey: null }

const fullKeyOf = (projectKey: string, tabKey: string): string => `${projectKey}\0${tabKey}`

const readSyncState = (): SyncState => {
  const raw = String(shared(SYNC_KEY) ?? "")

  if (raw === "") return EMPTY_SYNC

  const parsed: Partial<SyncState> = JSON.parse(raw)

  return {
    pendingFullKey: parsed.pendingFullKey ? String(parsed.pendingFullKey) : null,
    pendingUntil: Number(parsed.pendingUntil ?? 0),
    observedFullKey: parsed.observedFullKey ? String(parsed.observedFullKey) : null,
  }
}

const writeSyncState = (next: SyncState): void => {
  const raw = JSON.stringify(next)

  if (String(shared(SYNC_KEY) ?? "") !== raw) setShared(SYNC_KEY, raw)
}

export const readProjectTabs = (): ProjectTabsState => viewState.projectTabs.get()

const writeProjectTabs = (next: ProjectTabsState): void => {
  viewState.projectTabs.setIfChanged(next)
}

export const sessionTabEntryFrom = (session: VibestSession): SessionTabEntry => ({
  kind: "session",
  machine: session.machine,
  sessionId: session.id,
  title: session.name,
  topLevel: session.parentId === null,
})

export const recordActivatedProjectTab = (projectKey: string, entry: ProjectTabEntry): ProjectTabsState => {
  if (!projectKey || !entry.topLevel) return readProjectTabs()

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

export type { FocusedProjectTarget, FocusedVibestSession, FocusInfo }

export const activeFocus = (): FocusInfo | null => resolveActiveFocus(focused(), spaces())

export const focusedVibestSession = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedVibestSession | null => resolveFocusedVibestSession(groups, sessions, allPanes, activeFocus())

export const focusedProjectTarget = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedProjectTarget | null => focusedVibestSession(groups, sessions, allPanes)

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
  readonly focused: FocusedProjectTarget | null
}

const sameSync = (a: SyncState, b: SyncState): boolean =>
  a.pendingFullKey === b.pendingFullKey && a.pendingUntil === b.pendingUntil && a.observedFullKey === b.observedFullKey

export const syncProjectTabs = (input: SyncProjectTabsInput): SyncedProjectTabs => {
  const liveSessions: LiveProjectSession[] = []

  for (const group of input.groups) {
    const topIds = new Set(group.tops.map((s) => `${s.machine}:${s.id}`))

    for (const session of group.sessions) {
      if (session.terminal === null) continue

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

  const now = Date.now()
  const before = readProjectTabs()

  let next = pruneProjectTabs(before, { sessions: liveSessions, loadedSessionMachines })

  const syncBefore = readSyncState()
  let syncNext = syncBefore
  const liveFocus = focusedProjectTarget(input.groups, input.sessions, input.panes)

  const ownedFocus = liveFocus !== null && liveFocus.session.parentId !== null

  if (!input.startActive && liveFocus !== null && !ownedFocus) {
    const projectKey = liveFocus.group.key
    const entry: ProjectTabEntry = sessionTabEntryFrom(liveFocus.session)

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
