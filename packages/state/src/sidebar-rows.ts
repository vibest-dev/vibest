import { agentTree, type ProjectGroup } from "./project-groups.ts"
import { projectStatus } from "./project-status.ts"
import {
  entryTabKey,
  isClosableEntry,
  projectTabList,
  type ProjectTabsState,
  type SessionTabEntry,
  sessionTabKey,
} from "./project-tabs.ts"
import {
  type Activity,
  environmentDown,
  environmentPlace,
  loudest,
  sameSession,
  type SessionRef,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

export interface SessionRow extends SessionRef {
  readonly kind: "session"
  readonly key: string
  readonly projectKey: string
  readonly projectLabel: string
  readonly title: string
  readonly label: string | null
  readonly harness: string | null
  readonly status: Activity
  readonly active: boolean
  readonly closable: boolean
  readonly down: string | null
  readonly entry: SessionTabEntry
}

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
  readonly folded: readonly SessionRow[]
}

export type SidebarRow = ProjectRow | SessionRow

export interface SidebarRows {
  readonly pinned: readonly SidebarRow[]
  readonly projects: readonly SidebarRow[]
}

export interface SidebarRowsInput {
  readonly state: VibestState
  readonly groups: readonly ProjectGroup[]
  readonly tabs: ProjectTabsState
  readonly openProjects: readonly string[]
  readonly pinnedTerminals: ReadonlySet<string>
  readonly selected: { readonly group: ProjectGroup; readonly top: VibestSession | null } | null
}

const withHelpers = (group: ProjectGroup, session: VibestSession): VibestSession[] => [
  session,
  ...agentTree(group.sessions, session.session).map((row) => row.session),
]

const isPinned = ({ pinnedTerminals }: SidebarRowsInput, group: ProjectGroup, row: SessionRow): boolean => {
  const address = group.sessions.find((s) => sameSession(s.session, row))?.address ?? null

  return address !== null && pinnedTerminals.has(address)
}

const sessionRows = ({ state, tabs, selected }: SidebarRowsInput, group: ProjectGroup): SessionRow[] => {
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
        closable: isClosableEntry(entry),
        down: environmentDown(state, entry.environmentId),
        entry,
      },
    ]
  })
}

const projectRows = (input: SidebarRowsInput, group: ProjectGroup, index: number): SidebarRows => {
  const rows = sessionRows(input, group)
  const selected = input.selected?.group.key === group.key
  const project = { kind: "project", key: `project:${group.key}`, group, index } as const

  if (rows.length < 2) {
    const loneAgent = rows[0] ?? null

    const line: ProjectRow = {
      ...project,
      fold: null,
      framed: false,
      status: projectStatus(group.sessions, 0),
      active: selected,
      loneAgent,
      folded: [],
    }

    return loneAgent !== null && isPinned(input, group, loneAgent)
      ? { pinned: [line], projects: [] }
      : { pinned: [], projects: [line] }
  }

  const pinned = rows.filter((row) => isPinned(input, group, row))
  const own = rows.filter((row) => !pinned.includes(row))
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
