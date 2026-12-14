import type { EventStream } from "@vibest/schema/event-stream"
import type { ActionBy } from "@vibest/schema/guided-error"
import type { Issue } from "@vibest/schema/issue"
import type { Machine, MachineKind } from "@vibest/schema/machine"
import type { Project } from "@vibest/schema/project"
import type { HarnessInfo, Session } from "@vibest/schema/session"

import { harnessChanged, harnessesConnected, withoutHarnessList } from "./harness-list.ts"
import { turnReplyOf } from "./turn-replies.ts"
import {
  type HarnessList,
  LOCAL,
  type SessionReply,
  type VibestProject,
  type VibestSession,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"
import type { MachineKinds } from "./view-state-slots.ts"

export type Item = EventStream.Item

type Type = Item["type"]

type EventOf = { readonly [T in Type]: Extract<Item, { readonly type: T }> }

type WireTerminal = Session.Info["terminal"]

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
  readonly projects: readonly Project.Info[]
  readonly sessions: readonly Session.Info[]
  readonly statuses: readonly Session.Status[]
  readonly harnesses: readonly HarnessInfo[]
  readonly machines?: readonly Machine.Info[]
  readonly machineKind?: MachineKind | null
}

export const RECONNECTING = "Reconnecting to vibest…"

export const RECENT_ISSUES = 100

export const RECENT_REPLIES = 200

export const emptyState = (note: string): WatchedState => ({
  projects: [],
  sessions: [],
  machines: [],
  machineKind: null,
  harnesses: [],
  issues: [],
  replies: [],
  note,
})

const project = (p: Project.Info, now: number): VibestProject => ({
  project: p,
  machine: p.machine ?? LOCAL,
  changedAt: now,
})

const herdrAddress = (t: WireTerminal, sessionMachine: string | undefined): string | null => {
  const address = t?.runtime === "hc" ? t.target.address : undefined
  const machine = t?.machine ?? sessionMachine

  if (address === undefined) return null

  return machine === undefined || address.includes("/") ? address : `${machine}/${address}`
}

const branchOf = (git: Session.Status["git"]): string =>
  (git?.type === "known" ? git.branch : "")
    .split("\n")
    .map((line) => line.split("=").at(-1) ?? "")
    .filter((branch) => branch !== "")
    .join(", ")

const UNOBSERVED: Pick<VibestSession, "status" | "branch" | "finishedTurns"> = {
  status: "unknown",
  branch: "",
  finishedTurns: null,
}

const session = (s: Session.Info, before: VibestSession | undefined): VibestSession => ({
  session: s,
  machine: s.machine ?? LOCAL,
  parent: s.parentSessionId,
  address: herdrAddress(s.terminal, s.machine),
  status: before?.status ?? UNOBSERVED.status,
  branch: before?.branch ?? UNOBSERVED.branch,
  finishedTurns: before?.finishedTurns ?? UNOBSERVED.finishedTurns,
})

const observed = (s: VibestSession, status: Session.Status): VibestSession => ({
  ...s,
  status: status.status,
  branch: branchOf(status.git),
  finishedTurns: status.finishedTurns,
})

const sameSession =
  (sessionId: string, where: string) =>
  (s: VibestSession): boolean =>
    s.session.sessionId === sessionId && s.machine === where

const sameProject =
  (projectId: string, where: string) =>
  (p: VibestProject): boolean =>
    p.project.projectId === projectId && p.machine === where

const withStatus = (sessions: readonly VibestSession[], status: Session.Status): VibestSession[] =>
  sessions.map((s) => (sameSession(status.sessionId, status.machine ?? LOCAL)(s) ? observed(s, status) : s))

const upsert = <T>(list: readonly T[], next: T, same: (item: T) => boolean): T[] =>
  list.some(same) ? list.map((item) => (same(item) ? next : item)) : [...list, next]

const upsertSession = (list: readonly VibestSession[], next: VibestSession): VibestSession[] =>
  upsert(list, next, sameSession(next.session.sessionId, next.machine))

const upsertProject = (list: readonly VibestProject[], next: VibestProject): VibestProject[] =>
  upsert(list, next, sameProject(next.project.projectId, next.machine))

const touched = (projects: readonly VibestProject[], projectId: string, where: string, now: number): VibestProject[] =>
  projects.map((p) => (sameProject(projectId, where)(p) ? { ...p, changedAt: now } : p))

const withoutMachine = (state: WatchedState, where: string): WatchedState => ({
  ...withoutHarnessList(state, where),
  projects: state.projects.filter((p) => p.machine !== where),
  sessions: state.sessions.filter((s) => s.machine !== where),
})

const upsertIssue = (issues: readonly Issue.Info[], next: Issue.Info): Issue.Info[] =>
  [...issues.filter((issue) => issue.issueId !== next.issueId), next].slice(-RECENT_ISSUES)

const turnEnded = (state: WatchedState, event: Item): WatchedState => {
  const reply = "durable" in event ? turnReplyOf(event) : null

  if (reply === null || !("durable" in event)) return state

  const next: SessionReply = { sessionId: event.durable.aggregateId, reply }

  return { ...state, replies: [...state.replies, next].slice(-RECENT_REPLIES) }
}

export const applyLists = (state: WatchedState, where: string, lists: Lists, now: number): WatchedState => {
  const kept = withoutMachine(state, where)
  const before = (s: Session.Info) => state.sessions.find(sameSession(s.sessionId, s.machine ?? LOCAL))

  const sessions = lists.sessions
    .filter((s) => s.state !== "archived")
    .reduce((all, s) => upsertSession(all, session(s, before(s))), kept.sessions)

  return {
    ...harnessesConnected(kept, where, lists.harnesses),
    projects: lists.projects.reduce((all, p) => upsertProject(all, project(p, now)), kept.projects),
    sessions: lists.statuses.reduce(withStatus, sessions),
    ...(lists.machines !== undefined && { machines: lists.machines }),
    ...(lists.machineKind !== undefined && { machineKind: lists.machineKind }),
    ...(where === LOCAL && { note: "" }),
  }
}

const apply: Handlers = {
  "project.updated": (state, event, now) => ({
    ...state,
    projects: upsertProject(state.projects, project(event.data.project, now)),
  }),
  "session.updated": (state, event, now) => {
    const s = event.data.session
    const where = s.machine ?? LOCAL

    return {
      ...state,
      projects: touched(state.projects, s.projectId, where, now),
      sessions:
        s.state === "archived"
          ? state.sessions.filter((each) => !sameSession(s.sessionId, where)(each))
          : upsertSession(state.sessions, session(s, state.sessions.find(sameSession(s.sessionId, where)))),
    }
  },
  "session.status": (state, event) => ({ ...state, sessions: withStatus(state.sessions, event.data.status) }),
  "session.removed": (state, event, now) => ({
    ...state,
    projects: touched(state.projects, event.data.projectId, event.machine ?? LOCAL, now),
    sessions: state.sessions.filter((s) => !sameSession(event.data.sessionId, event.machine ?? LOCAL)(s)),
  }),
  "project.removed": (state, event) => {
    const where = event.machine ?? LOCAL

    return {
      ...state,
      projects: state.projects.filter((p) => !sameProject(event.data.projectId, where)(p)),
      sessions: state.sessions.filter((s) => !(s.session.projectId === event.data.projectId && s.machine === where)),
    }
  },
  "machine.updated": (state, event) => {
    const next = event.data.machine
    const before = state.machines.find((m) => m.name === next.name)

    return {
      ...(before?.status === next.status ? state : withoutHarnessList(state, next.name)),
      machines: [...state.machines.filter((m) => m.name !== next.name), next],
    }
  },
  "machine.removed": (state, event) => ({
    ...withoutMachine(state, event.data.name),
    machines: state.machines.filter((m) => m.name !== event.data.name),
  }),
  "harness.updated": (state, event) => harnessChanged(state, event.machine ?? LOCAL, event.data.harness),
  "issue.updated": (state, event) => ({ ...state, issues: upsertIssue(state.issues, event.data.issue) }),
  "session.execution.succeeded": turnEnded,
  "session.execution.failed": turnEnded,
  "session.execution.interrupted": turnEnded,
  "session.execution.unresolved": turnEnded,
}

const dispatch = <T extends Type>(state: WatchedState, type: T, event: EventOf[T], now: number): WatchedState =>
  apply[type]?.(state, event, now) ?? state

export const applyEvent = (state: WatchedState, event: Item, now: number): WatchedState =>
  dispatch(state, event.type, event, now)

export interface ListRead {
  readonly machine: string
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
    const where = event.machine ?? LOCAL

    if (event.type === "server.connected") {
      this.count += 1
      this.held.set(where, { id: this.count, events: [] })

      return { apply: [], read: { machine: where, id: this.count } }
    }

    const held = this.held.get(where)

    if (held === undefined) return { apply: [event], read: null }

    held.events.push(event)

    return { apply: [], read: null }
  }

  current(read: ListRead): boolean {
    return this.held.get(read.machine)?.id === read.id
  }

  settle(read: ListRead): readonly Item[] | null {
    const held = this.held.get(read.machine)

    if (held?.id !== read.id) return null

    this.held.delete(read.machine)

    return held.events
  }
}

export const listsRead = (state: WatchedState, read: ListRead, lists: Lists, held: readonly Item[], now: number) =>
  held.reduce((next, event) => applyEvent(next, event, now), applyLists(state, read.machine, lists, now))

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
    ...(state.machineKind === null ? [] : [[LOCAL, state.machineKind]]),
    ...state.machines.flatMap((m) => (m.kind === undefined ? [] : [[m.name, m.kind]])),
  ])

export const leading = (sessions: readonly VibestSession[]): VibestSession[] => {
  const holding = new Set(sessions.flatMap((s) => (s.address === null ? [] : [s.session.sessionId])))

  return sessions.map((s) => (s.parent === null || holding.has(s.parent) ? s : { ...s, parent: null }))
}

export const watchState = <S extends VibestState>(state: S): S => ({
  ...state,
  sessions: leading(state.sessions),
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

const currentView = (parsed: VibestState): boolean =>
  Array.isArray(parsed?.sessions) &&
  Array.isArray(parsed?.projects) &&
  parsed.sessions.every((s) => s.session?.sessionId !== undefined) &&
  parsed.projects.every((p) => p.project?.projectId !== undefined)

export const viewOf = (raw: string, note: string): VibestState => {
  if (raw === "") return emptyState(note)

  const parsed: VibestState = JSON.parse(raw)

  return currentView(parsed) ? parsed : emptyState(note)
}

export const harnessListsOf = (raw: string): readonly HarnessList[] => (raw === "" ? [] : JSON.parse(raw))

export const issuesOf = (raw: string): readonly Issue.Info[] => (raw === "" ? [] : JSON.parse(raw))

export const repliesOf = (raw: string): readonly SessionReply[] => (raw === "" ? [] : JSON.parse(raw))
