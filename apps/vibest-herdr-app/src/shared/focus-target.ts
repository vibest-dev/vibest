import type { focused, PaneInfo, SpaceInfo } from "herdr"

import type { ProjectGroup } from "./project-groups.ts"
import { local } from "./project-space.ts"
import {
  findProjectForTabId,
  findProjectForTerminal,
  type ProjectTabsState,
  type TerminalTabEntry,
} from "./project-tabs.ts"
import type { VibestSession } from "./vibest-model.ts"

export type FocusInfo = NonNullable<ReturnType<typeof focused>>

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

export const resolveFocusedProjectTarget = (
  tabs: ProjectTabsState,
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly Pick<PaneInfo, "tab" | "terminal">[],
  focus: FocusInfo | null,
): FocusedProjectTarget | null => {
  const sessionMatch = resolveFocusedVibestSession(groups, sessions, allPanes, focus)

  if (sessionMatch !== null) return sessionMatch

  if (!focus) return null

  const terminals = [
    ...[focus.terminal, focus.shown].filter((t): t is string => t !== null),
    ...allPanes.flatMap((p) => (p.tab === focus.tab && p.terminal ? [p.terminal] : [])),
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

  if (focus.tab) {
    const byTab = findProjectForTabId(tabs, focus.tab) ?? findProjectForTabId(tabs, local(focus.tab))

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
