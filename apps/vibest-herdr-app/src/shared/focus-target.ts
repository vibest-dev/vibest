import type { focused, PaneInfo, SpaceInfo } from "herdr"

import type { ProjectGroup } from "./project-groups.ts"
import type { VibestSession } from "./vibest-model.ts"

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
    for (const session of group.sessions) map.set(`${session.machine}:${session.id}`, group)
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
    if (session.terminal !== null) byTerminal.set(session.terminal, session)
  }

  const bySession = groupLookup(groups)
  const direct = [focus.terminal, focus.shown].filter((t): t is string => t !== null)

  for (const terminal of direct) {
    const match = byTerminal.get(terminal)

    if (!match) continue

    const group = bySession.get(`${match.machine}:${match.id}`)

    if (group) return { kind: "session", group, session: match }
  }

  for (const pane of allPanes) {
    if (pane.tab !== focus.tab || pane.terminal === null) continue

    const match = byTerminal.get(pane.terminal)

    if (!match) continue

    const group = bySession.get(`${match.machine}:${match.id}`)

    if (group) return { kind: "session", group, session: match }
  }

  return null
}

export interface WatchedRoot {
  readonly projectKey: string
  readonly machine: string
  readonly sessionId: string
}

export interface WatchStep {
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
    const now = sessions.find((s) => s.machine === watched.machine && s.id === watched.sessionId)

    if (now?.terminal === null) return { watched: null, exited: { projectKey: watched.projectKey, session: now } }

    if (now?.terminal && !paneTerminals.has(now.terminal)) return { watched, exited: null }
  }

  const next =
    focus !== null && focus.session.parentId === null
      ? { projectKey: focus.group.key, machine: focus.session.machine, sessionId: focus.session.id }
      : null

  return { watched: next, exited: null }
}
