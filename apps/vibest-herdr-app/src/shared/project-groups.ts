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

const physicalKey = (p: VibestProject): string => `${p.machine}:${p.directory}`

export const groupKey = (p: VibestProject): string => {
  const identities = p.repositories.flatMap((r) => (r.identity === null ? [] : [r.identity]))

  if (identities.length === 0 || identities.length < p.repositories.length) return physicalKey(p)

  return [...new Set(identities)].sort().join("+")
}

const lastSegment = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? path

const singleIdentity = (key: string, p: VibestProject): string | null => {
  const single = p.repositories.length === 1 ? (p.repositories[0]?.identity ?? null) : null

  return single === key ? single : null
}

const labelOf = (key: string, p: VibestProject): string => {
  const single = singleIdentity(key, p)

  return single ? lastSegment(single) : lastSegment(p.directory)
}

const ownerAndName = (key: string, p: VibestProject): string => {
  const single = singleIdentity(key, p)

  return single ? single.split("/").filter(Boolean).slice(-2).join("/") : p.directory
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

const recent = (a: VibestSession, b: VibestSession): number => (b.lastActive ?? 0) - (a.lastActive ?? 0)

const shown = (s: VibestSession): number => (s.terminal === null ? 0 : 1)

export const mainSession = (sessions: readonly VibestSession[]): VibestSession | null =>
  sessions
    .filter((s) => s.parentId === null)
    .sort((a, b) => shown(b) - shown(a) || machineOrder(a.machine, b.machine) || recent(a, b))[0] ?? null

const steady = (a: VibestSession, b: VibestSession): number =>
  machineOrder(a.machine, b.machine) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)

interface Gathered {
  readonly members: MachineMember[]
  readonly sessions: VibestSession[]
}

export const projectGroups = (state: VibestState): ProjectGroup[] => {
  const sessionsOf = new Map<string, VibestSession[]>()

  for (const s of state.sessions) {
    const key = `${s.machine}:${s.projectId}`
    const list = sessionsOf.get(key)

    if (list) list.push(s)
    else sessionsOf.set(key, [s])
  }

  const groups = new Map<string, Gathered>()

  for (const project of state.projects) {
    const key = groupKey(project)
    const group = groups.get(key) ?? { members: [], sessions: [] }

    group.members.push({ machine: project.machine, project })
    group.sessions.push(...(sessionsOf.get(`${project.machine}:${project.id}`) ?? []))
    groups.set(key, group)
  }

  return distinct(
    [...groups].map(([key, { members, sessions }]) => {
      const sorted = members.sort((a, b) => machineOrder(a.machine, b.machine))

      return {
        key,
        label: labelOf(key, sorted[0]!.project),
        members: sorted,
        tops: sessions.filter((s) => s.parentId === null && s.terminal !== null).sort(steady),
        sessions: sessions.sort(recent),
        activity: loudest([...sorted.map((m) => m.project.activity), ...sessions.map((s) => s.status)]),
      }
    }),
  )
}

export const awayNote = (g: ProjectGroup): string | null => {
  const away = g.members.flatMap((m) => (m.machine === LOCAL ? [] : [m.machine]))

  if (away.length === 0) return null

  return `${away.length < g.members.length ? "Also on" : "On"} ${away.join(", ")}`
}

export interface AgentRow {
  readonly session: VibestSession
  readonly depth: number
}

const MAX_DEPTH = 3

export const agentTree = (sessions: readonly VibestSession[], parentId: string, depth = 0): AgentRow[] =>
  sessions
    .filter((s) => s.parentId === parentId)
    .flatMap((s) => [{ session: s, depth: Math.min(depth, MAX_DEPTH) }, ...agentTree(sessions, s.id, depth + 1)])

export const groupAgents = (group: ProjectGroup, top: VibestSession | null): AgentRow[] =>
  top ? agentTree(group.sessions, top.id) : []

export const extraLinks = (session: VibestSession, sessions: readonly VibestSession[]): string[] => {
  const tree = new Set(sessions.flatMap((s) => (s.parentId === session.id ? [s.id] : [])))

  if (session.parentId !== null) tree.add(session.parentId)

  const names = new Map(sessions.map((s) => [s.id, s.name]))

  return session.to.flatMap((id) => (tree.has(id) ? [] : [names.get(id) ?? id.slice(0, 8)]))
}
