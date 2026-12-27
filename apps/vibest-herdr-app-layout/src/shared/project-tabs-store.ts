import type { ProjectGroup } from "@vibest/state/project-groups"
import type { HeldConversation, StartRequest } from "@vibest/state/project-page"
import {
  activateProjectTab,
  closeProjectTab,
  type CloseProjectTabResult,
  entryTabKey,
  type LiveProjectSession,
  type ProjectTabEntry,
  projectTabList,
  projectTabsEqual,
  type ProjectTabsState,
  pruneProjectTabs,
  type SessionTabEntry,
} from "@vibest/state/project-tabs"
import { runningInHc, sameSession, type VibestSession } from "@vibest/state/vibest-model"
import { focused, type PaneInfo, setShared, shared, spaces } from "herdr"

import {
  type FocusedVibestSession,
  type FocusInfo,
  resolveActiveFocus,
  resolveFocusedVibestSession,
  resolveSessionInFront,
} from "./focus-target.ts"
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
  environmentId: session.session.environmentId,
  sessionId: session.session.sessionId,
  title: session.session.title,
  topLevel: session.parent === null,
  running: runningInHc(session),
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

export type { FocusedVibestSession, FocusInfo }

export const activeFocus = (): FocusInfo | null => resolveActiveFocus(focused(), spaces())

export const mainPage = (): StartRequest | HeldConversation | null => {
  const value = shared(SIGNAL.starting)

  if (!value) return null

  const page: StartRequest | HeldConversation = JSON.parse(String(value))

  return page
}

export const heldConversation = (): HeldConversation | null => {
  const page = mainPage()

  return page && "session" in page ? page : null
}

export const heldSession = (groups: readonly ProjectGroup[]): FocusedVibestSession | null => {
  const held = heldConversation()
  const group = groups.find((g) => g.key === held?.key)
  const session = group?.tops.find((s) => held && sameSession(s.session, held.session))

  return group && session ? { kind: "session", group, session } : null
}

export const focusedVibestSession = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedVibestSession | null =>
  heldSession(groups) ?? resolveFocusedVibestSession(groups, sessions, allPanes, activeFocus())

export const sessionInFront = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly PaneInfo[],
): FocusedVibestSession | null =>
  heldSession(groups) ?? resolveSessionInFront(groups, sessions, allPanes, activeFocus())

export interface LiveProjectTabsInput {
  readonly groups: readonly ProjectGroup[]
  readonly pendingEnvironments: ReadonlySet<string> | null
  readonly downEnvironments: ReadonlySet<string>
}

export interface SyncProjectTabsInput extends LiveProjectTabsInput {
  readonly sessions: readonly VibestSession[]
  readonly panes: readonly PaneInfo[]
  readonly pageActive: boolean
}

export interface SyncedProjectTabs {
  readonly tabs: ProjectTabsState
  readonly focused: FocusedVibestSession | null
}

const sameSync = (a: SyncState, b: SyncState): boolean =>
  a.pendingFullKey === b.pendingFullKey && a.pendingUntil === b.pendingUntil && a.observedFullKey === b.observedFullKey

export const liveProjectTabs = (input: LiveProjectTabsInput): ProjectTabsState => {
  const liveSessions: LiveProjectSession[] = []

  for (const group of input.groups) {
    for (const session of group.sessions) {
      liveSessions.push({
        projectKey: group.key,
        environmentId: session.session.environmentId,
        sessionId: session.session.sessionId,
        title: session.session.title,
        isTop: session.parent === null,
        running: runningInHc(session),
        parentId: session.parent,
        parentEnvironmentId: session.parentEnvironmentId,
      })
    }
  }

  const { pendingEnvironments, downEnvironments } = input

  return pruneProjectTabs(readProjectTabs(), { sessions: liveSessions, pendingEnvironments, downEnvironments })
}

export const syncProjectTabs = (input: SyncProjectTabsInput): SyncedProjectTabs => {
  const now = Date.now()
  const before = readProjectTabs()

  let next = liveProjectTabs(input)

  const syncBefore = readSyncState()
  let syncNext = syncBefore
  const liveFocus = focusedVibestSession(input.groups, input.sessions, input.panes)

  const ownedFocus = liveFocus !== null && liveFocus.session.parent !== null

  if (!input.pageActive && liveFocus !== null && !ownedFocus) {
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
