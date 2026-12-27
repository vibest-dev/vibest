import { folderEnd } from "./project-card.ts"
import {
  environmentPlace,
  type EnvironmentPlace,
  sameSession,
  sessionKey,
  type SessionRef,
  starterOf,
  type VibestProject,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

export interface ProjectMember extends EnvironmentPlace {
  readonly project: VibestProject
}

export interface ProjectGroup {
  readonly key: string
  readonly label: string
  readonly name: string
  readonly machine: string | null
  readonly members: readonly ProjectMember[]
  readonly tops: readonly VibestSession[]
  readonly sessions: readonly VibestSession[]
}

export const fullName = ({ label, machine }: Pick<ProjectGroup, "label" | "machine">): string =>
  machine === null ? label : `${label} · ${machine}`

const physicalKey = (p: VibestProject): string => `environment:${p.environmentId}:${p.project.directory}`

export const groupKey = (p: VibestProject): string => {
  const identities = p.project.repositories.flatMap((r) => (r.identity === null ? [] : [r.identity]))

  if (identities.length === 0 || identities.length < p.project.repositories.length) return physicalKey(p)

  return [...new Set(identities)].sort().join("+")
}

const lastSegment = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? path

const singleIdentity = (key: string, p: VibestProject): string | null => {
  const single = p.project.repositories.length === 1 ? (p.project.repositories[0]?.identity ?? null) : null

  return single === key ? single : null
}

const nameOf = (key: string, p: VibestProject): string => {
  const single = singleIdentity(key, p)

  const folder = lastSegment(p.project.directory)

  if (!single) return folder

  const name = lastSegment(single)

  return folder.toLowerCase() === name.toLowerCase() ? folder : name
}

const ownerAndName = (identity: string): string => identity.split("/").filter(Boolean).slice(-2).join("/")

const sharesMachine = (a: ProjectGroup, b: ProjectGroup): boolean =>
  a.members.some((m) => b.members.some((other) => other.environmentId === m.environmentId))

const distinct = (groups: readonly ProjectGroup[]): ProjectGroup[] => {
  const named = new Map<string, ProjectGroup[]>()

  for (const g of groups) named.set(g.name, [...(named.get(g.name) ?? []), g])

  return groups.map((g) => {
    const others = named.get(g.name)!.filter((other) => other !== g)
    const near = others.some((other) => sharesMachine(g, other))
    const far = others.some((other) => !sharesMachine(g, other))
    const { project, label: machine } = g.members[0]!
    const identity = singleIdentity(g.key, project)
    const name = near && identity ? ownerAndName(identity) : g.name
    const label = near && !identity ? folderEnd(project.project.directory) : name

    return { ...g, name, label, machine: far ? machine : null }
  })
}

const sessionOrder = (a: VibestSession, b: VibestSession): number =>
  Number(b.local) - Number(a.local) || a.session.environmentId.localeCompare(b.session.environmentId)

const recent = (a: VibestSession, b: VibestSession): number => (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0)

const shown = (s: VibestSession): number => (s.address === null ? 0 : 1)

export const mainSession = (sessions: readonly VibestSession[]): VibestSession | null =>
  sessions
    .filter((s) => s.parent === null)
    .sort((a, b) => shown(b) - shown(a) || sessionOrder(a, b) || recent(a, b))[0] ?? null

const steady = (a: VibestSession, b: VibestSession): number =>
  sessionOrder(a, b) ||
  a.session.title.localeCompare(b.session.title) ||
  a.session.sessionId.localeCompare(b.session.sessionId)

interface Gathered {
  readonly members: ProjectMember[]
  readonly sessions: VibestSession[]
}

export const withRemoteHelpers = (state: VibestState): VibestState => {
  const groupOf = new Map(
    state.projects.map((p) => [`${p.environmentId}:${p.project.projectId}`, groupKey(p)] as const),
  )

  const groupOfSession = ({ session }: VibestSession) => groupOf.get(`${session.environmentId}:${session.projectId}`)
  const listed = new Map(state.sessions.map((s) => [sessionKey(s.session), s]))

  return {
    ...state,
    sessions: state.sessions.map((s) => {
      const by = s.session.remoteParent
      const starter = by && listed.get(sessionKey(by))

      return starter && groupOfSession(starter) === groupOfSession(s)
        ? { ...s, parent: by.sessionId, parentEnvironmentId: by.environmentId }
        : s
    }),
  }
}

export const projectGroups = (state: VibestState): ProjectGroup[] => {
  const listed = new Set(state.sessions.map((s) => sessionKey(s.session)))

  const startedByListed = (s: VibestSession): boolean => {
    const starter = starterOf(s)

    return starter !== null && listed.has(sessionKey(starter))
  }

  const sessionsOf = new Map<string, VibestSession[]>()

  for (const s of state.sessions) {
    const key = `${s.session.environmentId}:${s.session.projectId}`
    const list = sessionsOf.get(key)

    if (list) list.push(s)
    else sessionsOf.set(key, [s])
  }

  const groups = new Map<string, Gathered>()

  for (const project of state.projects) {
    const key = groupKey(project)
    const group = groups.get(key) ?? { members: [], sessions: [] }

    group.members.push({ ...environmentPlace(state, project.environmentId), project })
    group.sessions.push(...(sessionsOf.get(`${project.environmentId}:${project.project.projectId}`) ?? []))
    groups.set(key, group)
  }

  return distinct(
    [...groups].map(([key, { members, sessions }]): ProjectGroup => {
      const sorted = members.sort(
        (a, b) =>
          Number(b.environmentId === state.localEnvironmentId) - Number(a.environmentId === state.localEnvironmentId) ||
          a.environmentId.localeCompare(b.environmentId),
      )

      const name = nameOf(key, sorted[0]!.project)

      return {
        key,
        label: name,
        name,
        machine: null,
        members: sorted,
        tops: sessions.filter((s) => !startedByListed(s)).sort(steady),
        sessions: sessions.sort(recent),
      }
    }),
  )
}

export const activeProjectMember = (
  group: ProjectGroup | null | undefined,
  selectedSession: VibestSession | null,
  fallbackEnvironmentId?: string | null,
): ProjectMember | null => {
  if (!group || group.members.length === 0) return null

  if (selectedSession) {
    const matched = group.members.find(
      (m) =>
        m.environmentId === selectedSession.session.environmentId &&
        m.project.project.projectId === selectedSession.session.projectId,
    )

    if (matched) return matched
  }

  if (fallbackEnvironmentId) {
    const matched = group.members.find((m) => m.environmentId === fallbackEnvironmentId)

    if (matched) return matched
  }

  return group.members[0] ?? null
}

export const hasRepositories = (member: ProjectMember | null): boolean =>
  member === null || member.project.project.repositories.length > 0

export const memberAt = (
  groups: readonly ProjectGroup[],
  machine: string | null,
  folder: string,
): ProjectMember | null =>
  groups
    .flatMap((g) => g.members)
    .filter((m) => m.machine === machine && `${folder}/`.startsWith(`${m.project.project.directory}/`))
    .sort((a, b) => b.project.project.directory.length - a.project.project.directory.length)[0] ?? null

export const otherEnvironments = (g: ProjectGroup): ProjectMember[] => g.members.filter((m) => m.label !== null)

export interface AgentRow {
  readonly session: VibestSession
  readonly depth: number
}

const MAX_DEPTH = 3

export type AgentsByStarter = ReadonlyMap<string, readonly VibestSession[]>

export const agentsByStarter = (sessions: readonly VibestSession[]): AgentsByStarter => {
  const started = new Map<string, VibestSession[]>()

  for (const session of sessions) {
    const starter = starterOf(session)

    if (starter === null) continue
    const key = sessionKey(starter)
    const siblings = started.get(key)

    if (siblings) siblings.push(session)
    else started.set(key, [session])
  }

  return started
}

export const agentsUnder = (started: AgentsByStarter, parent: SessionRef, depth = 0): AgentRow[] =>
  (started.get(sessionKey(parent)) ?? []).flatMap((s) => [
    { session: s, depth: Math.min(depth, MAX_DEPTH) },
    ...agentsUnder(started, s.session, depth + 1),
  ])

export const agentTree = (sessions: readonly VibestSession[], parent: SessionRef): AgentRow[] =>
  agentsUnder(agentsByStarter(sessions), parent)

export const groupAgents = (group: ProjectGroup, top: VibestSession | null): AgentRow[] =>
  top ? agentTree(group.sessions, top.session) : []

export const extraLinks = (session: VibestSession, sessions: readonly VibestSession[]): string[] => {
  const names = new Map(sessions.map((s) => [sessionKey(s.session), s.session.title]))

  const startedBy = (helper: VibestSession, starter: VibestSession): boolean => {
    const ref = starterOf(helper)

    return ref !== null && sameSession(ref, starter.session)
  }

  const relatives = sessions.filter((s) => startedBy(s, session) || startedBy(session, s))

  return session.session.to.flatMap((ref) =>
    relatives.some((s) => sameSession(s.session, ref)) ? [] : [names.get(sessionKey(ref)) ?? ref.sessionId.slice(0, 8)],
  )
}
