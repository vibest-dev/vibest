import type { focused, PaneInfo, SpaceInfo } from "herdr"

import type { ProjectGroup } from "./project-groups.ts"
import { sessionKey, sameSession, type SessionRef, type VibestSession } from "./vibest-model.ts"

export type FocusInfo = NonNullable<ReturnType<typeof focused>>

export interface FocusedVibestSession {
  readonly kind: "session"
  readonly group: ProjectGroup
  readonly session: VibestSession
}

export const resolveActiveFocus = (
  focus: FocusInfo | null,
  allSpaces: readonly Pick<SpaceInfo, "id" | "active">[],
): FocusInfo | null => {
  if (!focus) return null

  const activeSpace = allSpaces.find((s) => s.active)

  if (activeSpace && focus.space && focus.space !== activeSpace.id) return null

  return focus
}

const groupLookup = (groups: readonly ProjectGroup[]): Map<string, ProjectGroup> => {
  const map = new Map<string, ProjectGroup>()

  for (const group of groups) {
    for (const session of group.sessions) map.set(sessionKey(session.session), group)
  }

  return map
}

export const resolveFocusedVibestSession = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly Pick<PaneInfo, "tab" | "terminal">[],
  focus: FocusInfo | null,
): FocusedVibestSession | null => {
  if (!focus) return null

  const byTerminal = new Map<string, VibestSession>()

  for (const session of sessions) {
    if (session.address !== null) byTerminal.set(session.address, session)
  }

  const bySession = groupLookup(groups)
  const direct = [focus.terminal, focus.shown].filter((t): t is string => t !== null)

  for (const terminal of direct) {
    const match = byTerminal.get(terminal)

    if (!match) continue

    const group = bySession.get(sessionKey(match.session))

    if (group) return { kind: "session", group, session: match }
  }

  for (const pane of allPanes) {
    if (pane.tab !== focus.tab || pane.terminal === null) continue

    const match = byTerminal.get(pane.terminal)

    if (!match) continue

    const group = bySession.get(sessionKey(match.session))

    if (group) return { kind: "session", group, session: match }
  }

  return null
}

export interface Selected {
  readonly group: ProjectGroup
  readonly top: VibestSession | null
}

const rootTop = (group: ProjectGroup, session: VibestSession): VibestSession | null => {
  const byId = new Map(group.sessions.map((s) => [sessionKey(s.session), s]))
  let current: VibestSession | undefined = session
  const seen = new Set<string>()

  while (current && current.parent !== null) {
    const key = sessionKey(current.session)

    if (seen.has(key)) break

    seen.add(key)
    current = byId.get(sessionKey({ environmentId: current.session.environmentId, sessionId: current.parent }))
  }

  return current && group.tops.includes(current) ? current : null
}

export const resolveSelection = (
  groups: readonly ProjectGroup[],
  stopped: WatchedRoot | null,
  drawn: ReadonlySet<string>,
): Selected | null => {
  if (stopped) {
    const group = groups.find((g) => g.key === stopped.projectKey)
    const top = group?.sessions.find((s) => sameSession(s.session, stopped))

    if (group && top) return { group, top }
  }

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

export interface WatchedRoot extends SessionRef {
  readonly projectKey: string
}

interface WatchStep {
  readonly watched: WatchedRoot | null
  readonly exited: { readonly projectKey: string; readonly session: VibestSession } | null
}

export const watchRoot = (
  watched: WatchedRoot | null,
  sessions: readonly VibestSession[],
  paneTerminals: ReadonlySet<string>,
  focus: FocusedVibestSession | null,
): WatchStep => {
  if (watched !== null) {
    const now = sessions.find((s) => sameSession(s.session, watched))

    if (now?.session.terminal === null)
      return { watched: null, exited: { projectKey: watched.projectKey, session: now } }

    if (now && (now.address === null || !paneTerminals.has(now.address))) return { watched, exited: null }
  }

  const next =
    focus !== null && focus.session.parent === null
      ? {
          projectKey: focus.group.key,
          environmentId: focus.session.session.environmentId,
          sessionId: focus.session.session.sessionId,
        }
      : null

  return { watched: next, exited: null }
}
