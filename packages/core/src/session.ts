import type { ArchiveOutcome } from "@vibest/schema/archive"
import type { Actor } from "@vibest/schema/event"
import type { Issue } from "@vibest/schema/issue"
import type { SessionRefused, PluginsNotActive } from "@vibest/schema/plugin"
import {
  ExecutionAllocationFailed,
  type AmbiguousSession,
  type Session as SessionSchema,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  RuntimeUnreachable,
  SessionBusy,
  type AgentNotFound,
  HarnessUnavailable,
  type Delivery as SendDelivery,
} from "@vibest/schema/session"
import { canonicalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { exitedAt, terminalOf } from "./database/rows.ts"
import { type Accepted, Dispatch, type LinkRefused, type RunInput } from "./dispatch/dispatch.ts"
import type { Handoff } from "./dispatch/handoff.ts"
import { raisesSeen } from "./project/activity.ts"
import { Runtimes, RuntimeError } from "./runtime/registry.ts"
import { Archive } from "./session/archive.ts"
import { Delivery, unreachable } from "./session/delivery.ts"
import { Infos } from "./session/infos.ts"
import { SessionLive } from "./session/live.ts"
import { SessionLocks } from "./session/locks.ts"
import { Reconcile } from "./session/reconcile.ts"
import type { SendRefused } from "./session/sends.ts"
import { SessionStore, type SessionFilter, requireSession } from "./session/store.ts"
import { type Outdated, Update } from "./session/update.ts"

export * as Session from "./session.ts"

export {
  ExecutionAllocationFailed,
  SessionLaunchFailed,
  NoCallingSession,
  NoHarnessChosen,
  NoRuntime,
  SessionNotFound,
  NotReady,
  RuntimeUnreachable,
  SessionBusy,
} from "@vibest/schema/session"

export { STOP_WAIT } from "./session/executions.ts"

export { CONFIRM_TIMEOUT, READY_TIMEOUT } from "./session/typed.ts"

export { HOOK_GRACE, START_TIMEOUT } from "./session/reconcile.ts"

export { defaultSessionName, type Accepted, type RunInput } from "./dispatch/dispatch.ts"

export type { HandedOff, HandoffInput } from "./dispatch/handoff.ts"

const READ_MAX_LINES = 500

const SESSION_DEPS = [
  Archive.node,
  SessionStore.node,
  Delivery.node,
  Dispatch.node,
  Reconcile.node,
  Runtimes.node,
  SessionLive.node,
  SessionLocks.node,
  Update.node,
  Infos.node,
] as const

export interface Interface {
  readonly run: (
    input: RunInput,
  ) => Effect.Effect<
    Accepted,
    | ExecutionAllocationFailed
    | HarnessUnavailable
    | NoCallingSession
    | AgentNotFound
    | NoHarnessChosen
    | NoRuntime
    | SessionRefused
    | PluginsNotActive
    | SessionNotFound
    | AmbiguousSession
    | LinkRefused
    | Issue.IssueNotFound
    | Issue.AmbiguousIssue
  >
  readonly handoff: Handoff
  readonly send: (
    id: string,
    text: string,
    sender?: Actor,
    request?: string,
    delivery?: SendDelivery,
  ) => Effect.Effect<boolean, SessionNotFound>
  readonly admit: (
    sender: { readonly sessionId: string; readonly projectId: string },
    input: string,
    text: string,
    request?: string,
    delivery?: SendDelivery,
  ) => Effect.Effect<
    { readonly sessionId: string; readonly queued?: boolean },
    SessionNotFound | AmbiguousSession | SendRefused
  >
  readonly interrupt: (
    id: string,
    only?: number,
    actor?: Actor,
  ) => Effect.Effect<{ message: string }, NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable>
  readonly archive: (
    id: string,
    options?: Archive.ArchiveOptions,
  ) => Effect.Effect<ArchiveOutcome, NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable | RuntimeError>
  readonly stop: (
    id: string,
    actor: Actor,
    idleSince?: number,
  ) => Effect.Effect<
    { stopped: boolean; message: string },
    NoRuntime | SessionNotFound | SessionBusy | RuntimeUnreachable
  >
  readonly get: (id: string) => Effect.Effect<SessionSchema.Info, SessionNotFound>
  readonly result: (id: string) => Effect.Effect<SessionSchema.Result, SessionNotFound>
  readonly present: (rows: ReadonlyArray<SessionSchema.Info>) => Effect.Effect<ReadonlyArray<SessionSchema.Info>>
  readonly status: (id: string) => Effect.Effect<SessionSchema.Status, SessionNotFound>
  readonly statuses: (filter?: SessionFilter) => Effect.Effect<SessionSchema.Statuses>
  readonly read: (id: string, lines: number) => Effect.Effect<string, SessionNotFound | NoRuntime | RuntimeUnreachable>
  readonly seen: (id: string, finished: number) => Effect.Effect<void, SessionNotFound | RuntimeUnreachable>
  readonly list: (filter?: SessionFilter) => Effect.Effect<ReadonlyArray<SessionSchema.Info>>
  readonly check: (id: string, bound?: number) => Effect.Effect<void>
  readonly userPrompt: (id: string, text: string, at?: number, process?: number) => Effect.Effect<number | undefined>
  readonly typeTaken: (id: string, ids: ReadonlyArray<number>) => Effect.Effect<void>
  readonly inMemory: Effect.Effect<{
    readonly tracked: number
    readonly locks: number
    readonly reconciles: number
  }>
  readonly outdated: Effect.Effect<ReadonlyArray<Outdated>>
  readonly restart: (ids: ReadonlyArray<string>, after: number | undefined) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Sessions") {}

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const runtimes = yield* Runtimes.Service
  const sessionLive = yield* SessionLive.Service
  const locks = yield* SessionLocks.Service
  const { get, result, status, list, statuses, present } = yield* Infos.Service
  const { send, admit, interrupt, userPrompt, typeTaken } = yield* Delivery.Service
  const reconcile = yield* Reconcile.Service
  const { run, handoff } = yield* Dispatch.Service
  const { archive, stop } = yield* Archive.Service
  const { outdated, restart } = yield* Update.Service
  const seenLocked = yield* KeyedMutex.make<string>()

  const seen = Effect.fn("Session.seen")(function* (id: string, finished: number) {
    const identity = yield* sessionStore.sessionIdentity(id)

    if (identity === undefined) return yield* new SessionNotFound({ sessionId: id, message: `no session ${id}` })
    const at = yield* sessionStore.getSession(id)
    const terminal = at === undefined ? null : terminalOf(at)

    if (terminal === null) return
    const rt = runtimes.find(terminal.runtime)

    if (rt === undefined || rt.seen === undefined || rt.see === undefined) return
    const see = rt.see
    const readSeen = rt.seen

    const unreachableSeen = (e: { readonly message: string }) =>
      new RuntimeUnreachable({ sessionId: id, message: e.message })

    yield* Effect.gen(function* () {
      const now = yield* readSeen(terminal.target).pipe(Effect.mapError(unreachableSeen))

      if (raisesSeen(now, finished)) yield* see(terminal.target, finished).pipe(Effect.mapError(unreachableSeen))
    }).pipe(seenLocked.withLock(`${terminal.runtime}\n${canonicalTarget(terminal.target)}`))
  })

  const read = Effect.fn("Session.read")(function* (id: string, lines: number) {
    const session = yield* requireSession(sessionStore, id)
    const terminal = terminalOf(session)

    if (exitedAt(session) !== null || terminal === null)
      return yield* new SessionNotFound({
        sessionId: id,
        message: `${id} has no terminal to read (it exited or never started)`,
      })
    const h = yield* runtimes.route(terminal.runtime)

    const asked = Math.max(1, Math.floor(lines))

    const text = yield* h
      .read(terminal.target, Math.min(asked, READ_MAX_LINES))
      .pipe(Effect.catchTag("RuntimeError", unreachable(session)))

    return asked > READ_MAX_LINES
      ? `[the last ${READ_MAX_LINES} lines; a read returns at most ${READ_MAX_LINES}]\n${text.trimEnd()}`
      : text.trimEnd()
  })

  return Service.of({
    run,
    handoff,
    send,
    admit,
    interrupt,
    read,
    seen,
    archive,
    stop,
    get,
    result,
    present,
    status,
    statuses,
    list,
    check: reconcile.check,
    typeTaken,
    userPrompt,
    inMemory: Effect.gen(function* () {
      return {
        tracked: (yield* sessionLive.size).tracked,
        locks: yield* locks.size,
        reconciles: yield* reconcile.reconciles,
      }
    }),
    outdated,
    restart,
  })
})

export const layer = Layer.effect(Service, make)

export const deps = SESSION_DEPS

export const node = LayerNode.make({ service: Service, layer, deps: SESSION_DEPS })
