import type { EnvironmentKind } from "@vibest/schema/environment"
import type { EventStream } from "@vibest/schema/event-stream"
import type { ActionBy } from "@vibest/schema/guided-error"
import type { HarnessInfo, Session } from "@vibest/schema/session"

import { harnessChanged, harnessesConnected, withoutHarnessList } from "./harness-list.ts"
import { turnReplyOf } from "./turn-replies.ts"
import {
  type HarnessList,
  hcMachine,
  runningInHc,
  sameSession,
  sessionKey,
  type SessionRef,
  type SessionReply,
  type VibestEnvironment,
  type VibestProject,
  type VibestSession,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"
import type { MachineKinds } from "./view-state-slots.ts"

export type Item = typeof EventStream.Item.Encoded

type Type = Item["type"]

type EventOf = { readonly [T in Type]: Extract<Item, { readonly type: T }> }

type WireProject = VibestProject["project"]

type WireSession = VibestSession["session"]

type WireStatus = typeof Session.Status.Encoded

type WireIssue = WatchedState["issues"][number]

type WireTerminal = WireSession["terminal"]

type Handlers = { readonly [T in Type]?: (state: WatchedState, event: EventOf[T], now: number) => WatchedState }

export interface Failure {
  readonly _tag?: string
  readonly message?: string
  readonly action?: string
  readonly actionBy?: ActionBy
}

export interface WatchFrame {
  readonly result?: readonly Item[]
  readonly error?: Failure
  readonly exit?: object
}

export interface Lists {
  readonly projects: readonly WireProject[]
  readonly sessions: readonly WireSession[]
  readonly statuses: readonly WireStatus[]
  readonly harnesses: readonly HarnessInfo[]
  readonly localKind?: EnvironmentKind | null
  readonly peer?: VibestEnvironment
}

export const RECONNECTING = "Reconnecting to vibest…"

export const RECENT_ISSUES = 100

export const RECENT_REPLIES = 200

export const emptyState = (note: string): WatchedState => ({
  projects: [],
  sessions: [],
  localEnvironmentId: null,
  environments: [],
  localKind: null,
  harnesses: [],
  issues: [],
  replies: [],
  note,
})

const project = (p: WireProject, environmentId: string, now: number): VibestProject => ({
  project: p,
  environmentId,
  changedAt: now,
})

const herdrAddress = (t: WireTerminal): string | null =>
  t?.runtime === "hc" && t.environmentId === undefined ? (t.target.address ?? null) : null

const branchOf = (git: WireStatus["git"]): string =>
  (git?.type === "known" ? git.branch : "")
    .split("\n")
    .map((line) => line.split("=").at(-1) ?? "")
    .filter((branch) => branch !== "")
    .join(", ")

const UNOBSERVED: Pick<VibestSession, "status" | "branch"> = {
  status: "unknown",
  branch: "",
}

const session = (
  s: WireSession,
  localEnvironmentId: string | null,
  before: VibestSession | undefined,
): VibestSession => ({
  session: s,
  local: s.environmentId === localEnvironmentId,
  parent: s.parentSessionId,
  address: herdrAddress(s.terminal),
  status: before?.status ?? UNOBSERVED.status,
  branch: before?.branch ?? UNOBSERVED.branch,
})

const observed = (s: VibestSession, status: WireStatus): VibestSession => ({
  ...s,
  status: status.status,
  branch: branchOf(status.git),
})

const matching =
  (ref: SessionRef) =>
  (s: VibestSession): boolean =>
    sameSession(s.session, ref)

const sameProject =
  (projectId: string, where: string) =>
  (p: VibestProject): boolean =>
    p.project.projectId === projectId && p.environmentId === where

const withStatus = (sessions: readonly VibestSession[], status: WireStatus): VibestSession[] =>
  sessions.map((s) => (sameSession(s.session, status) ? observed(s, status) : s))

const upsert = <T>(list: readonly T[], next: T, same: (item: T) => boolean): T[] =>
  list.some(same) ? list.map((item) => (same(item) ? next : item)) : [...list, next]

const upsertSession = (list: readonly VibestSession[], next: VibestSession): VibestSession[] =>
  upsert(list, next, matching(next.session))

const upsertProject = (list: readonly VibestProject[], next: VibestProject): VibestProject[] =>
  upsert(list, next, sameProject(next.project.projectId, next.environmentId))

const touched = (projects: readonly VibestProject[], projectId: string, where: string, now: number): VibestProject[] =>
  projects.map((p) => (sameProject(projectId, where)(p) ? { ...p, changedAt: now } : p))

const withoutEnvironment = (state: WatchedState, where: string): WatchedState => ({
  ...withoutHarnessList(state, where),
  projects: state.projects.filter((p) => p.environmentId !== where),
  sessions: state.sessions.filter((s) => s.session.environmentId !== where),
})

const upsertIssue = (issues: readonly WireIssue[], next: WireIssue): WireIssue[] =>
  [
    ...issues.filter((issue) => issue.environmentId !== next.environmentId || issue.issueId !== next.issueId),
    next,
  ].slice(-RECENT_ISSUES)

const RECENT_PAST_SESSIONS = 100

const pastSessionEvents = (state: VibestState, ref: SessionRef, eventId: string) => {
  const key = sessionKey(ref)
  const recent = Object.entries(state.pastSessionEvents ?? {}).filter(([id]) => id !== key)

  recent.push([key, eventId])

  return Object.fromEntries(recent.slice(-RECENT_PAST_SESSIONS))
}

const turnEnded = (state: WatchedState, event: Item): WatchedState => {
  if (!("durable" in event)) return state
  const reply = turnReplyOf(event)

  if (reply === null) return state

  const next: SessionReply = { environmentId: event.environmentId, sessionId: event.durable.aggregateId, reply }

  return { ...state, replies: [...state.replies, next].slice(-RECENT_REPLIES) }
}

export const pendingEnvironments = (state: VibestState, lists: readonly HarnessList[]): ReadonlySet<string> | null => {
  if (state.note !== "" || state.localEnvironmentId === null) return null

  const pending = new Set([state.localEnvironmentId, ...state.environments.map((e) => e.environmentId)])

  for (const list of lists) pending.delete(list.environmentId)

  return pending
}

export const withInventory = (
  state: WatchedState,
  inventory: { readonly environmentId: string; readonly data: readonly VibestEnvironment[] },
): WatchedState => {
  const { environmentId: localEnvironmentId, data: environments } = inventory

  if (state.localEnvironmentId !== null && state.localEnvironmentId !== localEnvironmentId) {
    return { ...emptyState(state.note), localEnvironmentId, environments }
  }

  const known = new Set([localEnvironmentId, ...environments.map((e) => e.environmentId)])

  return {
    ...state,
    localEnvironmentId,
    environments,
    harnesses: [],
    sessions: state.sessions.filter((s) => known.has(s.session.environmentId)),
    projects: state.projects.filter((p) => known.has(p.environmentId)),
    replies: state.replies.filter((s) => known.has(s.environmentId)),
    issues: state.issues.filter((i) => known.has(i.environmentId)),
  }
}

const gone = (s: WireSession): boolean => s.state === "stopped" || s.state === "archived"

export const applyLists = (state: WatchedState, where: string, lists: Lists, now: number): WatchedState => {
  const kept = withoutEnvironment(state, where)
  const before = (s: WireSession) => state.sessions.find(matching(s))

  const sessions = lists.sessions
    .filter((s) => !gone(s))
    .reduce((all, s) => upsertSession(all, session(s, state.localEnvironmentId, before(s))), kept.sessions)

  return {
    ...harnessesConnected(kept, where, lists.harnesses),
    projects: lists.projects.reduce((all, p) => upsertProject(all, project(p, where, now)), kept.projects),
    sessions: lists.statuses.reduce(withStatus, sessions),
    ...(lists.peer && {
      environments: state.environments.map((e) => (e.environmentId === where ? { ...e, here: lists.peer.here } : e)),
    }),
    ...(where === state.localEnvironmentId && { localKind: lists.localKind ?? null, note: "" }),
  }
}

const apply: Handlers = {
  "project.updated": (state, event, now) => ({
    ...state,
    projects: upsertProject(state.projects, project(event.data.project, event.environmentId, now)),
  }),
  "session.updated": (state, event, now) => {
    const s = event.data.session
    const where = s.environmentId

    return {
      ...state,
      projects: touched(state.projects, s.projectId, where, now),
      ...(gone(s) && { pastSessionEvents: pastSessionEvents(state, s, event.eventId) }),
      sessions: gone(s)
        ? state.sessions.filter((each) => !matching(s)(each))
        : upsertSession(state.sessions, session(s, state.localEnvironmentId, state.sessions.find(matching(s)))),
    }
  },
  "session.status": (state, event) => ({ ...state, sessions: withStatus(state.sessions, event.data.status) }),
  "session.removed": (state, event, now) => {
    const ref = { sessionId: event.data.sessionId, environmentId: event.environmentId }

    return {
      ...state,
      projects: touched(state.projects, event.data.projectId, event.environmentId, now),
      pastSessionEvents: pastSessionEvents(state, ref, event.eventId),
      sessions: state.sessions.filter((s) => !sameSession(s.session, ref)),
    }
  },
  "project.removed": (state, event) => {
    const where = event.environmentId

    return {
      ...state,
      projects: state.projects.filter((p) => !sameProject(event.data.projectId, where)(p)),
      sessions: state.sessions.filter(
        (s) => !(s.session.projectId === event.data.projectId && s.session.environmentId === where),
      ),
    }
  },
  "environment.updated": (state, event) => {
    const next = event.data.environment
    const same = (e: VibestEnvironment) => e.environmentId === next.environmentId
    const before = state.environments.find(same)

    return {
      ...(next.status === "connected" ? state : withoutHarnessList(state, next.environmentId)),
      environments: upsert(
        state.environments,
        { ...next, here: next.here ?? (before?.status === next.status ? before.here : undefined) },
        same,
      ),
    }
  },
  "environment.removed": (state, event) => {
    const id = event.data.environmentId

    return {
      ...withoutEnvironment(state, id),
      environments: state.environments.filter((e) => e.environmentId !== id),
      issues: state.issues.filter((issue) => issue.environmentId !== id),
      replies: state.replies.filter((reply) => reply.environmentId !== id),
    }
  },
  "harness.updated": (state, event) => harnessChanged(state, event.environmentId, event.data.harness),
  "issue.updated": (state, event) => ({
    ...state,
    issues: upsertIssue(state.issues, { ...event.data.issue, environmentId: event.environmentId }),
  }),
  "session.execution.completed": turnEnded,
  "session.execution.failed": turnEnded,
  "session.execution.interrupted": turnEnded,
  "session.execution.unresolved": turnEnded,
}

const dispatch = <T extends Type>(state: WatchedState, type: T, event: EventOf[T], now: number): WatchedState =>
  apply[type]?.(state, event, now) ?? state

export const applyEvent = (state: WatchedState, event: Item, now: number): WatchedState =>
  dispatch(state, event.type, event, now)

export interface ListRead {
  readonly environmentId: string
  readonly id: number
}

export interface Arrival {
  readonly apply: readonly Item[]
  readonly read: ListRead | null
}

export class ListOrder {
  held = new Map<string, { readonly id: number; readonly events: Item[] }>()
  count = 0

  arrive(event: Item): Arrival {
    const where = event.environmentId

    if (!where) throw new Error("Missing event source environment ID")

    if (event.type === "server.connected") return { apply: [], read: this.reread(where) }

    if (event.type === "environment.removed" || event.type === "environment.updated") {
      if (event.type === "environment.removed") this.held.delete(event.data.environmentId)
      else if (event.data.environment.status !== "connected") this.held.delete(event.data.environment.environmentId)

      return { apply: [event], read: null }
    }

    const held = this.held.get(where)

    if (held === undefined) return { apply: [event], read: null }

    held.events.push(event)

    return { apply: [], read: null }
  }

  reread(environmentId: string): ListRead {
    this.count += 1
    this.held.set(environmentId, { id: this.count, events: [] })

    return { environmentId, id: this.count }
  }

  current(read: ListRead): boolean {
    return this.held.get(read.environmentId)?.id === read.id
  }

  settle(read: ListRead): readonly Item[] | null {
    const held = this.held.get(read.environmentId)

    if (held?.id !== read.id) return null

    this.held.delete(read.environmentId)

    return held.events
  }
}

export const unplaced = (state: VibestState, environmentId: string): boolean => {
  const here = state.environments.find((e) => e.environmentId === environmentId)?.here ?? []

  return state.sessions.some(
    ({ session: { environmentId: where, terminal } }) =>
      where === environmentId &&
      terminal?.environmentId !== undefined &&
      here.some((h) => h.runtime === terminal.runtime && h.visible),
  )
}

export const listsRead = (state: WatchedState, read: ListRead, lists: Lists, held: readonly Item[], now: number) =>
  held.reduce((next, event) => applyEvent(next, event, now), applyLists(state, read.environmentId, lists, now))

export const firstDelivery = (before: WatchedState, after: WatchedState): boolean =>
  before.note !== "" && after.note === ""

export interface Published {
  readonly view: string
  readonly harnesses: string
  readonly kinds: string
  readonly issues: string
  readonly replies: string
}

export const NOTHING_PUBLISHED: Published = { view: "", harnesses: "", kinds: "", issues: "", replies: "" }

export const kindsOf = (state: VibestState): MachineKinds =>
  Object.fromEntries([
    ...(state.localKind === null ? [] : [["local", state.localKind]]),
    ...state.environments.flatMap((e) => {
      const machine = hcMachine(e)

      return e.kind === undefined
        ? []
        : [[e.environmentId, e.kind], ...(machine === undefined ? [] : [[machine, e.kind]])]
    }),
  ])

export const leading = (sessions: readonly VibestSession[]): VibestSession[] => {
  const holding = new Set(sessions.flatMap((s) => (runningInHc(s) ? [sessionKey(s.session)] : [])))

  return sessions.map((s) =>
    s.parent === null || holding.has(sessionKey({ environmentId: s.session.environmentId, sessionId: s.parent }))
      ? s
      : { ...s, parent: null },
  )
}

const offline = (state: VibestState, s: VibestSession): boolean =>
  state.environments.some((e) => e.environmentId === s.session.environmentId && e.status !== "connected")

export const watchState = <S extends VibestState>(state: S): S => ({
  ...state,
  sessions: leading(state.sessions).map((s) => (s.address !== null && offline(state, s) ? { ...s, address: null } : s)),
})

export const published = (state: WatchedState): Published => {
  const { harnesses, issues, replies, ...view } = state

  return {
    view: JSON.stringify(watchState(view)),
    harnesses: JSON.stringify(harnesses),
    kinds: JSON.stringify(kindsOf(state)),
    issues: JSON.stringify(issues),
    replies: JSON.stringify(replies),
  }
}

export const viewOf = (raw: string, note: string): VibestState => (raw === "" ? emptyState(note) : JSON.parse(raw))

export const harnessListsOf = (raw: string): readonly HarnessList[] => (raw === "" ? [] : JSON.parse(raw))

export const issuesOf = (raw: string): readonly WireIssue[] => (raw === "" ? [] : JSON.parse(raw))

export const repliesOf = (raw: string): readonly SessionReply[] => (raw === "" ? [] : JSON.parse(raw))
