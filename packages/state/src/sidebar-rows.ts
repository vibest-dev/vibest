import { agentTree, type ProjectGroup } from "./project-groups.ts"
import { groupOfSpace } from "./project-space.ts"
import { projectStatus } from "./project-status.ts"
import {
  entryTabKey,
  isClosableEntry,
  projectTabList,
  type ProjectTabsState,
  type SessionTabEntry,
  sessionTabKey,
} from "./project-tabs.ts"
import type { ProjectTerminal } from "./space-tabs.ts"
import {
  type Activity,
  environmentDown,
  environmentPlace,
  loudest,
  type SessionRef,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

interface RowBase {
  readonly key: string
  readonly projectKey: string
  readonly projectLabel: string
  readonly environmentId: string
  readonly title: string
  readonly label: string | null
  readonly status: Activity
  readonly active: boolean
  readonly pinned: boolean
  readonly down: string | null
}

export interface SessionRow extends RowBase, SessionRef {
  readonly kind: "session"
  readonly harness: string | null
  readonly closable: boolean
  readonly entry: SessionTabEntry
}

export interface TerminalRow extends RowBase {
  readonly kind: "terminal"
  readonly shell: ProjectTerminal
}

export type MemberRow = SessionRow | TerminalRow

export interface ProjectRow {
  readonly kind: "project"
  readonly key: string
  readonly group: ProjectGroup
  readonly index: number
  readonly fold: "open" | "folded" | null
  readonly framed: boolean
  readonly status: Activity
  readonly active: boolean
  readonly loneAgent: SessionRow | null
  readonly folded: readonly MemberRow[]
}

export type SidebarRow = ProjectRow | MemberRow

export interface SidebarRows {
  readonly pinned: readonly SidebarRow[]
  readonly projects: readonly SidebarRow[]
}

export interface SidebarRowsInput {
  readonly state: VibestState
  readonly groups: readonly ProjectGroup[]
  readonly tabs: ProjectTabsState
  readonly openProjects: readonly string[]
  readonly terminals: readonly ProjectTerminal[]
  readonly pinnedTerminals: ReadonlySet<string>
  readonly selected: { readonly group: ProjectGroup; readonly top: VibestSession | null } | null
}

const withHelpers = (group: ProjectGroup, session: VibestSession): VibestSession[] => [
  session,
  ...agentTree(group.sessions, session.session).map((row) => row.session),
]

const sessionRows = (
  { state, tabs, selected, pinnedTerminals }: SidebarRowsInput,
  group: ProjectGroup,
): SessionRow[] => {
  const liveByKey = new Map(group.sessions.map((s) => [sessionTabKey(s.session), s]))
  const shown = selected?.group.key === group.key ? selected.top : null
  const shownKey = shown === null ? null : sessionTabKey(shown.session)

  return projectTabList(tabs, group.key).entries.flatMap((entry): SessionRow[] => {
    const key = entryTabKey(entry)
    const live = liveByKey.get(key)

    if (live ? live.parent !== null : !entry.topLevel) return []

    return [
      {
        kind: "session",
        key,
        projectKey: group.key,
        projectLabel: group.label,
        environmentId: entry.environmentId,
        sessionId: entry.sessionId,
        title: live?.session.title || entry.title || entry.sessionId,
        label: environmentPlace(state, entry.environmentId).label,
        harness: live?.session.harness ?? null,
        status: live ? projectStatus(withHelpers(group, live), 0) : "idle",
        active: key === shownKey,
        pinned: live !== undefined && live.address !== null && pinnedTerminals.has(live.address),
        closable: isClosableEntry(entry),
        down: environmentDown(state, entry.environmentId),
        entry,
      },
    ]
  })
}

const terminalRows = ({ groups, terminals, pinnedTerminals }: SidebarRowsInput, group: ProjectGroup): TerminalRow[] =>
  terminals.flatMap((shell): TerminalRow[] => {
    const place = group.members.find((member) => member.machine === shell.space.machine)

    if (place === undefined || groupOfSpace(groups, shell.space) !== group) return []

    return [
      {
        kind: "terminal",
        key: `terminal:${shell.tabId}`,
        projectKey: group.key,
        projectLabel: group.label,
        environmentId: place.environmentId,
        title: shell.title,
        label: place.label,
        status: shell.status,
        active: shell.active,
        pinned: pinnedTerminals.has(shell.terminal),
        down: null,
        shell,
      },
    ]
  })

const projectRows = (input: SidebarRowsInput, group: ProjectGroup, index: number): SidebarRows => {
  const agents = sessionRows(input, group)
  const shells = terminalRows(input, group)
  const rows = [...agents, ...shells]
  const selected = input.selected?.group.key === group.key
  const project = { kind: "project", key: `project:${group.key}`, group, index } as const

  if (agents.length < 2 && shells.length === 0) {
    const loneAgent = agents[0] ?? null

    const line: ProjectRow = {
      ...project,
      fold: null,
      framed: false,
      status: projectStatus(group.sessions, 0),
      active: selected,
      loneAgent,
      folded: [],
    }

    return loneAgent?.pinned ? { pinned: [line], projects: [] } : { pinned: [], projects: [line] }
  }

  const pinned = rows.filter((row) => row.pinned)
  const own = rows.filter((row) => !row.pinned)
  const open = input.openProjects.includes(group.key)
  const below = open ? own : own.filter((row) => row.active)
  const hidden = own.filter((row) => !below.includes(row))

  return {
    pinned,
    projects: [
      {
        ...project,
        fold: own.length === 0 ? null : open ? "open" : "folded",
        framed: below.length > 0,
        status: loudest(hidden.map((row) => row.status)),
        active: selected && !rows.some((row) => row.active),
        loneAgent: null,
        folded: open ? [] : own,
      },
      ...below,
    ],
  }
}

export const sidebarRows = (input: SidebarRowsInput): SidebarRows => {
  const groups = input.groups.map((group, index) => projectRows(input, group, index))

  return { pinned: groups.flatMap((g) => g.pinned), projects: groups.flatMap((g) => g.projects) }
}
