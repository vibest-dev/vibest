import { mainSession, type ProjectGroup, type ProjectMember } from "@vibest/state/project-groups"
import { projectTabList, type ProjectTabsState, sessionTabKey } from "@vibest/state/project-tabs"
import { sessionKey, starterOf, type VibestSession } from "@vibest/state/vibest-model"
import type { focused, PaneInfo, SpaceInfo } from "herdr"

import type { PanelMode } from "./layout-tree.ts"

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

const overTab = (focus: FocusInfo | null): string | null => (focus?.pane === null ? focus.terminal : null)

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
  const direct = focus.pane === null ? [] : [focus.terminal, focus.shown].filter((t): t is string => t !== null)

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

export const resolveSessionInFront = (
  groups: readonly ProjectGroup[],
  sessions: readonly VibestSession[],
  allPanes: readonly Pick<PaneInfo, "tab" | "terminal">[],
  focus: FocusInfo | null,
): FocusedVibestSession | null => {
  const over = overTab(focus)
  const session = over === null ? undefined : sessions.find((s) => s.address === over)
  const group = session && groups.find((g) => g.sessions.includes(session))

  return group ? { kind: "session", group, session } : resolveFocusedVibestSession(groups, sessions, allPanes, focus)
}

export const tabInFront = (focus: FocusInfo | null, mode: PanelMode): boolean =>
  mode !== "panel" && overTab(focus) === null

export interface Selected {
  readonly group: ProjectGroup
  readonly top: VibestSession | null
  readonly member?: ProjectMember
}

const rootTop = (group: ProjectGroup, session: VibestSession): VibestSession | null => {
  const byId = new Map(group.sessions.map((s) => [sessionKey(s.session), s]))
  let current: VibestSession | undefined = session
  const seen = new Set<string>()

  while (current && current.parent !== null) {
    const key = sessionKey(current.session)

    if (seen.has(key)) break

    seen.add(key)
    current = byId.get(sessionKey(starterOf(current)!))
  }

  return current && group.tops.includes(current) ? current : null
}

export const resolveSelection = (groups: readonly ProjectGroup[], drawn: ReadonlySet<string>): Selected | null => {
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

export const lastSelection = (
  groups: readonly ProjectGroup[],
  recent: readonly string[],
  tabs: ProjectTabsState,
): Selected | null => {
  const lastKey = recent.find((key) => groups.some((g) => g.key === key))
  const group = groups.find((g) => g.key === lastKey) ?? groups[0]

  if (!group) return null

  const { activeKey } = projectTabList(tabs, group.key)

  return { group, top: group.tops.find((s) => sessionTabKey(s.session) === activeKey) ?? mainSession(group.tops) }
}
