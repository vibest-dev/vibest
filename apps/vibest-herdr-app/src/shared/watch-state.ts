import type { ProjectRow, WatchEvent, WatchSession } from "@vibest/protocol/schemas"

import { LOCAL, type VibestMachine, type VibestProject, type VibestSession, type VibestState } from "./vibest-model.ts"

type WireProject = ProjectRow

type WireSession = WatchSession

type Tag = WatchEvent["_tag"]

type EventOf = { readonly [T in Tag]: Extract<WatchEvent, { readonly _tag: T }> }

type WireMachine = EventOf["Machine"]["machine"]

type WireTerminal = WatchSession["terminal"]

type Handlers = { readonly [T in Tag]: (state: VibestState, event: EventOf[T], now: number) => VibestState }

export interface WatchFrame {
  readonly result?: readonly WatchEvent[]
  readonly error?: { readonly _tag?: string; readonly message?: string }
  readonly exit?: object
}

export const emptyState = (note: string): VibestState => ({ projects: [], sessions: [], machines: [], note })

const project = (p: WireProject, now: number): VibestProject => ({
  id: p.id,
  machine: p.machine ?? LOCAL,
  directory: p.directory ?? "",
  activity: p.activity,
  repositories: p.repositories,
  changedAt: now,
})

const herdrAddress = (t: WireTerminal, sessionMachine: string | undefined): string | null => {
  const address = t?.runtime === "hc" ? t.target.address : undefined
  const machine = t?.machine ?? sessionMachine

  if (address === undefined) return null

  return machine === undefined || address.includes("/") ? address : `${machine}/${address}`
}

const branchOf = (git: WireSession["git"]): string =>
  (git?.branch ?? "")
    .split("\n")
    .map((line) => line.split("=").at(-1) ?? "")
    .filter((branch) => branch !== "")
    .join(", ")

const session = (s: WireSession): VibestSession => ({
  id: s.id,
  projectId: s.projectId,
  machine: s.machine ?? LOCAL,
  parentId: s.parentId,
  name: s.name,
  agent: s.agent,
  harness: s.harness,
  status: s.status,
  branch: branchOf(s.git),
  terminal: herdrAddress(s.terminal, s.machine),
  lastActive: s.lastActive,
  finished: s.finished ?? null,
  to: (s.to ?? []).map((ref) => ref.id),
})

const machine = (m: WireMachine): VibestMachine => ({ name: m.name, state: m.state, reason: m.reason ?? "" })

const same =
  (id: string, where: string) =>
  (item: { readonly id: string; readonly machine: string }): boolean =>
    item.id === id && item.machine === where

const upsert = <T extends { readonly id: string; readonly machine: string }>(list: readonly T[], next: T): T[] =>
  list.some(same(next.id, next.machine))
    ? list.map((item) => (same(next.id, next.machine)(item) ? next : item))
    : [...list, next]

const apply: Handlers = {
  Snapshot: (_state, event, now) => ({
    projects: event.projects.map((p) => project(p, now)),
    sessions: event.sessions.map(session),
    machines: event.machines.map(machine),
    note: "",
  }),
  Project: (state, event, now) => ({ ...state, projects: upsert(state.projects, project(event.project, now)) }),
  Session: (state, event) => ({ ...state, sessions: upsert(state.sessions, session(event.session)) }),
  SessionEnded: (state, event) => ({
    ...state,
    sessions: state.sessions.filter((s) => !same(event.id, event.machine ?? LOCAL)(s)),
  }),
  ProjectRemoved: (state, event) => {
    const where = event.machine ?? LOCAL

    return {
      ...state,
      projects: state.projects.filter((p) => !same(event.id, where)(p)),
      sessions: state.sessions.filter((s) => !(s.projectId === event.id && s.machine === where)),
    }
  },
  Machine: (state, event) => ({
    ...state,
    machines: [...state.machines.filter((m) => m.name !== event.machine.name), machine(event.machine)],
  }),
  MachineRemoved: (state, event) => ({ ...state, machines: state.machines.filter((m) => m.name !== event.name) }),
}

const dispatch = <T extends Tag>(state: VibestState, tag: T, event: EventOf[T], now: number): VibestState =>
  apply[tag](state, event, now)

export const applyEvent = (state: VibestState, event: WatchEvent, now: number): VibestState =>
  dispatch(state, event._tag, event, now)

export const applyFrame = (state: VibestState, frame: WatchFrame, now: number): VibestState => {
  if (frame.error) return { ...state, note: `vibestd ended the watch (${frame.error._tag ?? "error"}), reconnecting…` }

  return (frame.result ?? []).reduce((next, event) => applyEvent(next, event, now), state)
}
