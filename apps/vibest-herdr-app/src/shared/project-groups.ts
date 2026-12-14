import { local } from "./project-space.ts"
import {
  type Activity,
  LOCAL,
  loudest,
  type VibestProject,
  type VibestSession,
  type VibestState,
} from "./vibest-model.ts"

export interface MachineMember {
  readonly machine: string
  readonly project: VibestProject
}

export interface ProjectGroup {
  readonly key: string
  readonly label: string
  readonly members: readonly MachineMember[]
  readonly tops: readonly VibestSession[]
  readonly sessions: readonly VibestSession[]
  readonly activity: Activity
}

const physicalKey = (p: VibestProject): string => `${p.machine}:${p.project.directory}`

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

const labelOf = (key: string, p: VibestProject): string => {
  const single = singleIdentity(key, p)

  const folder = lastSegment(p.project.directory)

  if (!single) return folder

  const name = lastSegment(single)

  return folder.toLowerCase() === name.toLowerCase() ? folder : name
}

const ownerAndName = (key: string, p: VibestProject): string => {
  const single = singleIdentity(key, p)

  return single ? single.split("/").filter(Boolean).slice(-2).join("/") : p.project.directory
}

const distinct = (groups: ProjectGroup[]): ProjectGroup[] => {
  const count = new Map<string, number>()

  for (const g of groups) count.set(g.label, (count.get(g.label) ?? 0) + 1)

  return groups.map((g) =>
    (count.get(g.label) ?? 0) > 1 ? { ...g, label: ownerAndName(g.key, g.members[0]!.project) } : g,
  )
}

const machineOrder = (a: string, b: string): number =>
  a === b ? 0 : a === LOCAL ? -1 : b === LOCAL ? 1 : a.localeCompare(b)

const recent = (a: VibestSession, b: VibestSession): number => (b.session.activeAt ?? 0) - (a.session.activeAt ?? 0)

const shown = (s: VibestSession): number => (s.address === null ? 0 : 1)

export const mainSession = (sessions: readonly VibestSession[]): VibestSession | null =>
  sessions
    .filter((s) => s.parent === null)
    .sort((a, b) => shown(b) - shown(a) || machineOrder(a.machine, b.machine) || recent(a, b))[0] ?? null

const steady = (a: VibestSession, b: VibestSession): number =>
  machineOrder(a.machine, b.machine) ||
  a.session.title.localeCompare(b.session.title) ||
  a.session.sessionId.localeCompare(b.session.sessionId)

interface Gathered {
  readonly members: MachineMember[]
  readonly sessions: VibestSession[]
}

export const projectGroups = (state: VibestState): ProjectGroup[] => {
  const sessionsOf = new Map<string, VibestSession[]>()

  for (const s of state.sessions) {
    const key = `${s.machine}:${s.session.projectId}`
    const list = sessionsOf.get(key)

    if (list) list.push(s)
    else sessionsOf.set(key, [s])
  }

  const groups = new Map<string, Gathered>()

  for (const project of state.projects) {
    const key = groupKey(project)
    const group = groups.get(key) ?? { members: [], sessions: [] }

    group.members.push({ machine: project.machine, project })
    group.sessions.push(...(sessionsOf.get(`${project.machine}:${project.project.projectId}`) ?? []))
    groups.set(key, group)
  }

  return distinct(
    [...groups].map(([key, { members, sessions }]) => {
      const sorted = members.sort((a, b) => machineOrder(a.machine, b.machine))

      return {
        key,
        label: labelOf(key, sorted[0]!.project),
        members: sorted,
        tops: sessions.filter((s) => s.parent === null && s.address !== null).sort(steady),
        sessions: sessions.sort(recent),
        activity: loudest(sessions.map((s) => s.status)),
      }
    }),
  )
}

export const otherMachines = (g: ProjectGroup): string[] =>
  g.members.flatMap((m) => (m.machine === LOCAL ? [] : [m.machine]))

export interface AgentRow {
  readonly session: VibestSession
  readonly depth: number
}

const MAX_DEPTH = 3

export const agentTree = (sessions: readonly VibestSession[], parentId: string, depth = 0): AgentRow[] =>
  sessions
    .filter((s) => s.parent === parentId)
    .flatMap((s) => [
      { session: s, depth: Math.min(depth, MAX_DEPTH) },
      ...agentTree(sessions, s.session.sessionId, depth + 1),
    ])

export const groupAgents = (group: ProjectGroup, top: VibestSession | null): AgentRow[] =>
  top ? agentTree(group.sessions, top.session.sessionId) : []

export const extraLinks = (session: VibestSession, sessions: readonly VibestSession[]): string[] => {
  const tree = new Set(sessions.flatMap((s) => (s.parent === session.session.sessionId ? [s.session.sessionId] : [])))

  if (session.parent !== null) tree.add(session.parent)

  const names = new Map(sessions.map((s) => [s.session.sessionId, s.session.title]))

  return session.session.to.flatMap(({ sessionId: id }) =>
    tree.has(id) ? [] : [names.get(id) ?? local(id).slice(0, 8)],
  )
}
