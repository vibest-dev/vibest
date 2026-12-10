import type { EventStream } from "@vibest/protocol/event-stream"
import type { ProjectRow, WatchSession } from "@vibest/protocol/schemas"
import type { ActionBy } from "@vibest/schema/guided-error"
import type { Issue } from "@vibest/schema/issue"

import { harnessChanged, harnessesConnected, withoutHarnessList } from "./harness-list.ts"
import { turnReplyOf } from "./turn-replies.ts"
import {
  type HarnessList,
  LOCAL,
  type SessionReply,
  type VibestMachine,
  type VibestProject,
  type VibestSession,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"
import type { MachineKinds } from "./view-state-slots.ts"

type Item = EventStream.Item

type Type = Item["type"]

type EventOf = { readonly [T in Type]: Extract<Item, { readonly type: T }> }

type WireMachine = EventOf["machine.updated"]["data"]["machine"]

type WireTerminal = WatchSession["terminal"]

type Handlers = { readonly [T in Type]?: (state: WatchedState, event: EventOf[T]) => WatchedState }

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

const project = (p: ProjectRow): VibestProject => ({
  id: p.projectId,
  machine: p.machine ?? LOCAL,
  directory: p.directory ?? "",
  activity: p.status,
  repositories: p.repositories,
  openAttention: p.openAttentionCount,
})

const herdrAddress = (t: WireTerminal, sessionMachine: string | undefined): string | null => {
  const address = t?.runtime === "hc" ? t.target.address : undefined
  const machine = t?.machine ?? sessionMachine

  if (address === undefined) return null

  return machine === undefined || address.includes("/") ? address : `${machine}/${address}`
}

const branchOf = (git: WatchSession["git"]): string =>
  (git?.branch ?? "")
    .split("\n")
    .map((line) => line.split("=").at(-1) ?? "")
    .filter((branch) => branch !== "")
    .join(", ")

const session = (s: WatchSession): VibestSession => ({
  id: s.sessionId,
  projectId: s.projectId,
  machine: s.machine ?? LOCAL,
  parentId: s.parentSessionId,
  name: s.title,
  agent: s.agent,
  harness: s.harness,
  status: s.status,
  branch: branchOf(s.git),
  terminal: herdrAddress(s.terminal, s.machine),
  lastActive: s.lastActiveAt,
  finished: s.finishedTurns ?? null,
  to: (s.to ?? []).map((ref) => ref.sessionId),
})

const machine = (m: WireMachine): VibestMachine => ({
  name: m.name,
  state: m.status,
  why: m.why ?? "",
  kind: m.kind ?? null,
})

const same =
  (id: string, where: string) =>
  (item: { readonly id: string; readonly machine: string }): boolean =>
    item.id === id && item.machine === where

const upsert = <T extends { readonly id: string; readonly machine: string }>(list: readonly T[], next: T): T[] =>
  list.some(same(next.id, next.machine))
    ? list.map((item) => (same(next.id, next.machine)(item) ? next : item))
    : [...list, next]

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

const apply: Handlers = {
  "server.connected": (state, event) => {
    const where = event.machine ?? LOCAL
    const base = where === LOCAL ? { ...emptyState(""), issues: state.issues, replies: state.replies } : state
    const kept = withoutMachine(base, where)

    return harnessesConnected(
      {
        ...kept,
        projects: [...kept.projects, ...event.data.projects.map(project)],
        sessions: [...kept.sessions, ...event.data.sessions.map(session)],
        ...(where === LOCAL && {
          machines: event.data.machines.map(machine),
          machineKind: event.data.machineKind ?? null,
        }),
        note: "",
      },
      where,
      event.data.harnesses,
    )
  },
  "project.updated": (state, event) => ({
    ...state,
    projects: upsert(state.projects, project(event.data.project)),
  }),
  "session.updated": (state, event) => ({ ...state, sessions: upsert(state.sessions, session(event.data.session)) }),
  "session.removed": (state, event) => ({
    ...state,
    sessions: state.sessions.filter((s) => !same(event.data.sessionId, event.machine ?? LOCAL)(s)),
  }),
  "project.removed": (state, event) => {
    const where = event.machine ?? LOCAL

    return {
      ...state,
      projects: state.projects.filter((p) => !same(event.data.projectId, where)(p)),
      sessions: state.sessions.filter((s) => !(s.projectId === event.data.projectId && s.machine === where)),
    }
  },
  "machine.updated": (state, event) => {
    const next = machine(event.data.machine)
    const before = state.machines.find((m) => m.name === next.name)

    return {
      ...(before?.state === next.state ? state : withoutHarnessList(state, next.name)),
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

const dispatch = <T extends Type>(state: WatchedState, type: T, event: EventOf[T]): WatchedState =>
  apply[type]?.(state, event) ?? state

export const applyEvent = (state: WatchedState, event: Item): WatchedState => dispatch(state, event.type, event)

export const applyFrame = (state: WatchedState, frame: WatchFrame): WatchedState => {
  if (frame.error) return { ...state, note: RECONNECTING }

  return (frame.result ?? []).reduce(applyEvent, state)
}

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
    ...state.machines.flatMap((m) => (m.kind === null ? [] : [[m.name, m.kind]])),
  ])

export const published = (state: WatchedState): Published => {
  const { harnesses, issues, replies, ...view } = state

  return {
    view: JSON.stringify(view),
    harnesses: JSON.stringify(harnesses),
    kinds: JSON.stringify(kindsOf(state)),
    issues: JSON.stringify(issues),
    replies: JSON.stringify(replies),
  }
}

export const viewOf = (raw: string, note: string): VibestState => (raw === "" ? emptyState(note) : JSON.parse(raw))

export const harnessListsOf = (raw: string): readonly HarnessList[] => (raw === "" ? [] : JSON.parse(raw))

export const issuesOf = (raw: string): readonly Issue.Info[] => (raw === "" ? [] : JSON.parse(raw))

export const repliesOf = (raw: string): readonly SessionReply[] => (raw === "" ? [] : JSON.parse(raw))
