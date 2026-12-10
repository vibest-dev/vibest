import type { WatchEvent } from "@vibest/protocol/schemas"
import type { ActionBy } from "@vibest/schema/guided-error"
import type { Project } from "@vibest/schema/project"
import type { Session } from "@vibest/schema/session"

import { harnessChanged, withoutHarnessList } from "./harness-list.ts"
import {
  type HarnessList,
  LOCAL,
  type VibestMachine,
  type VibestProject,
  type VibestSession,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"

type Type = WatchEvent["type"]

type EventOf = { readonly [T in Type]: Extract<WatchEvent, { readonly type: T }> }

type WireMachine = EventOf["machine.updated"]["machine"]

type WireTerminal = Session.Info["terminal"]

type Handlers = { readonly [T in Type]: (state: WatchedState, event: EventOf[T], now: number) => WatchedState }

export interface Failure {
  readonly _tag?: string
  readonly message?: string
  readonly action?: string
  readonly actionBy?: ActionBy
}

export interface WatchFrame {
  readonly result?: readonly WatchEvent[]
  readonly error?: Failure
  readonly exit?: object
}

export const RECONNECTING = "Reconnecting to vibest…"

export const emptyState = (note: string): WatchedState => ({
  projects: [],
  sessions: [],
  machines: [],
  harnesses: [],
  note,
})

const project = (p: Project.Info, now: number): VibestProject => ({
  id: p.projectId,
  machine: p.machine ?? LOCAL,
  directory: p.directory,
  repositories: p.repositories,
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

const UNOBSERVED: Pick<VibestSession, "status" | "branch" | "finished"> = {
  status: "unknown",
  branch: "",
  finished: null,
}

const session = (s: Session.Info, before: VibestSession | undefined): VibestSession => ({
  id: s.sessionId,
  projectId: s.projectId,
  machine: s.machine ?? LOCAL,
  parentId: s.parentSessionId,
  name: s.title,
  agent: s.agent,
  harness: s.harness,
  status: before?.status ?? UNOBSERVED.status,
  branch: before?.branch ?? UNOBSERVED.branch,
  terminal: herdrAddress(s.terminal, s.machine),
  lastActive: s.activeAt,
  finished: before?.finished ?? UNOBSERVED.finished,
  to: s.to.map((ref) => ref.sessionId),
})

const observed = (s: VibestSession, status: Session.Status): VibestSession => ({
  ...s,
  status: status.status,
  branch: branchOf(status.git),
  finished: status.finishedTurns,
})

const withStatus = (sessions: readonly VibestSession[], status: Session.Status): VibestSession[] =>
  sessions.map((s) => (same(status.sessionId, status.machine ?? LOCAL)(s) ? observed(s, status) : s))

const machine = (m: WireMachine): VibestMachine => ({ name: m.name, state: m.status, why: m.why ?? "" })

const same =
  (id: string, where: string) =>
  (item: { readonly id: string; readonly machine: string }): boolean =>
    item.id === id && item.machine === where

const upsert = <T extends { readonly id: string; readonly machine: string }>(list: readonly T[], next: T): T[] =>
  list.some(same(next.id, next.machine))
    ? list.map((item) => (same(next.id, next.machine)(item) ? next : item))
    : [...list, next]

const touched = (projects: readonly VibestProject[], id: string, where: string, now: number): VibestProject[] =>
  projects.map((p) => (same(id, where)(p) ? { ...p, changedAt: now } : p))

const apply: Handlers = {
  snapshot: (_state, event, now) => ({
    projects: event.projects.map((p) => project(p, now)),
    sessions: event.statuses.reduce(
      withStatus,
      event.sessions.map((s) => session(s, undefined)),
    ),
    machines: event.machines.map(machine),
    harnesses: [],
    note: "",
  }),
  "project.updated": (state, event, now) => ({
    ...state,
    projects: upsert(state.projects, project(event.project, now)),
  }),
  "session.updated": (state, event, now) => ({
    ...state,
    projects: touched(state.projects, event.session.projectId, event.session.machine ?? LOCAL, now),
    sessions: upsert(
      state.sessions,
      session(event.session, state.sessions.find(same(event.session.sessionId, event.session.machine ?? LOCAL))),
    ),
  }),
  "session.status": (state, event) => ({ ...state, sessions: withStatus(state.sessions, event.status) }),
  "session.removed": (state, event, now) => ({
    ...state,
    projects: touched(state.projects, event.projectId, event.machine ?? LOCAL, now),
    sessions: state.sessions.filter((s) => !same(event.sessionId, event.machine ?? LOCAL)(s)),
  }),
  "project.removed": (state, event) => {
    const where = event.machine ?? LOCAL

    return {
      ...state,
      projects: state.projects.filter((p) => !same(event.projectId, where)(p)),
      sessions: state.sessions.filter((s) => !(s.projectId === event.projectId && s.machine === where)),
    }
  },
  "machine.updated": (state, event) => {
    const next = machine(event.machine)
    const before = state.machines.find((m) => m.name === next.name)

    return {
      ...(before?.state === next.state ? state : withoutHarnessList(state, next.name)),
      machines: [...state.machines.filter((m) => m.name !== next.name), next],
    }
  },
  "machine.removed": (state, event) => ({
    ...withoutHarnessList(state, event.machine),
    machines: state.machines.filter((m) => m.name !== event.machine),
  }),
  "harness.updated": (state, event) => harnessChanged(state, event.machine ?? LOCAL, event.harness),
}

const dispatch = <T extends Type>(state: WatchedState, type: T, event: EventOf[T], now: number): WatchedState =>
  apply[type](state, event, now)

export const applyEvent = (state: WatchedState, event: WatchEvent, now: number): WatchedState =>
  dispatch(state, event.type, event, now)

export const applyFrame = (state: WatchedState, frame: WatchFrame, now: number): WatchedState => {
  if (frame.error) return { ...state, note: RECONNECTING }

  return (frame.result ?? []).reduce((next, event) => applyEvent(next, event, now), state)
}

export const firstDelivery = (before: WatchedState, after: WatchedState): boolean =>
  before.note !== "" && after.note === ""

export interface Published {
  readonly view: string
  readonly harnesses: string
}

export const NOTHING_PUBLISHED: Published = { view: "", harnesses: "" }

export const published = (state: WatchedState): Published => {
  const { harnesses, ...view } = state

  return { view: JSON.stringify(view), harnesses: JSON.stringify(harnesses) }
}

export const viewOf = (raw: string, note: string): VibestState => (raw === "" ? emptyState(note) : JSON.parse(raw))

export const harnessListsOf = (raw: string): readonly HarnessList[] => (raw === "" ? [] : JSON.parse(raw))
