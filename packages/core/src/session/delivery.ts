import type { Actor } from "@vibest/schema/event"
import { Session, SessionNotFound, RuntimeUnreachable } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Duration, Effect, Layer, Option, Predicate, Ref, type Schema } from "effect"

import { Bus, InboxDue } from "../bus.ts"
import {
  type SessionRow,
  harnessIdOf,
  runtimeOf,
  terminalOf,
  exitedAt,
  executionStateOf,
  archived,
} from "../database/rows.ts"
import { Harnesses } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { errorMessage } from "../plugin.ts"
import * as Reactor from "../reactor.ts"
import { alive, busy, type Runtime, Runtimes, RuntimeError, stateOf, type Terminal } from "../runtime/registry.ts"
import { Executions, STOP_WAIT } from "./executions.ts"
import { Exits } from "./exits.ts"
import { Launcher } from "./launcher.ts"
import { SessionLive } from "./live.ts"
import { SessionLocks } from "./locks.ts"
import { RunCoordinator } from "./run-coordinator.ts"
import { Sends } from "./sends.ts"
import { SessionStore, requireSession } from "./store.ts"
import { type Into, Typed } from "./typed.ts"

export * as Delivery from "./delivery.ts"

export const unreachable = (session: SessionRow) => (e: { readonly message: string }) =>
  Effect.fail(new RuntimeUnreachable({ sessionId: runtimeOf(session), message: e.message }))

const words = (text: string) => text.replace(/\s+/g, " ").trim()

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const runtimes = yield* Runtimes.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const sessionLive = yield* SessionLive.Service
  const locks = yield* SessionLocks.Service
  const { interruptAgent } = yield* Executions.Service
  const sends = yield* Sends.Service
  const typed = yield* Typed.Service
  const exits = yield* Exits.Service
  const { taskInput } = yield* Launcher.Service
  const reactor = yield* Reactor.make
  const { locked } = locks

  const deliverQueued = Effect.fn("Delivery.deliverQueued")(function* <E = never>(
    h: Runtime,
    session: SessionRow,
    terminal: Terminal | undefined,
    hand?: Into<E>,
  ) {
    const task = yield* inboxStore.untakenTask(session.id)

    if (task === undefined && hand === undefined && inbox.pulls(harnessIdOf(session))) return

    if (hand !== undefined) {
      if (task !== undefined) {
        const first = yield* taskInput(session, task.text)
        yield* hand(first.text, first.onHandover)

        return
      }

      yield* typed.hand(session, hand)

      return
    }

    const prepare =
      terminal === undefined
        ? Effect.die("deliverQueued called without a terminal")
        : typed.prepare(h, session, terminal)

    if (task !== undefined) {
      const first = yield* taskInput(session, task.text)
      yield* (yield* prepare)(first.text, first.onHandover)

      return
    }

    yield* typed.hand(session, prepare)
  })

  const deliver = Effect.fn("Delivery.deliver")(function* (id: Session.Id) {
    const session = yield* requireSession(sessionStore, id)

    if (archived(session))
      return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived; run a new session` })

    const definition = harnesses.find(harnessIdOf(session))
    const blocked = session.status === "blocked" && SessionLive.blockedByFailure(definition, session) === undefined

    if (
      ((yield* sessionStore.isRoot(id)) && exitedAt(session) === null && inbox.pulls(harnessIdOf(session))) ||
      executionStateOf(session) === "open" ||
      (blocked && definition?.planWaits === undefined) ||
      session.process === null ||
      session.process.placedAt === null ||
      exitedAt(session) !== null
    )
      return
    const h = yield* runtimes.route(runtimeOf(session))
    const terminal = terminalOf(session)?.target
    const seen = terminal === undefined ? ("absent" as const) : yield* typed.agentSeen(h, terminal, session)
    const state = stateOf(seen) === "unknown" ? undefined : stateOf(seen)

    const planHeld = definition?.planWaits !== undefined && (yield* sessionStore.unattended(id)) !== undefined

    if ((blocked || planHeld) && state === "blocked" && terminal !== undefined)
      return yield* typed.answerPlan(h, session, terminal)

    if (blocked || (state !== undefined && busy(state))) return

    if (state === undefined && (terminal === undefined || !(yield* alive(h, terminal))))
      return yield* exits.settle(h, id, session.process.id)

    const fresh = (yield* sessionStore.getSession(id)) ?? session
    const freshTerminal = terminalOf(fresh)?.target

    if (freshTerminal !== undefined) yield* deliverQueued(h, fresh, freshTerminal)
  })

  const undeliverable = (id: Session.Id, rows: ReadonlySet<number>) => (cause: Cause.Cause<unknown>) =>
    Effect.gen(function* () {
      if (rows.size === 0) return yield* Effect.failCause(cause)

      const transient = Cause.findErrorOption(cause).pipe(
        Option.exists(
          (e) =>
            Predicate.isTagged(e, "RuntimeUnreachable") ||
            (e instanceof RuntimeError && (e.code === "unreachable" || e.code === "busy")),
        ),
      )

      if (Cause.hasInterruptsOnly(cause) || transient) return
      const stuck = (yield* inboxStore.pendingInbox(id)).filter((r) => rows.has(r.id))
      const session = yield* sessionStore.getSession(id)

      if (stuck.length > 0 && session !== undefined) yield* inbox.undelivered(session, stuck, errorMessage(cause))
    })

  type Wake = { readonly rows: ReadonlySet<number>; readonly queued: boolean }

  const due = (id: Session.Id, wake: Wake) =>
    Effect.gen(function* () {
      if (wake.queued && (yield* inboxStore.hasQueued(id))) return true

      return wake.rows.size > 0 && (yield* inboxStore.hasPendingSend(id, [...wake.rows]))
    })

  const deliverWoken = (id: Session.Id, wake: Wake) =>
    locked(id)(
      due(id, wake).pipe(
        Effect.flatMap((ready) => (ready ? deliver(id) : Effect.void)),
        Effect.catchCause(undeliverable(id, wake.rows)),
      ),
    ).pipe(Reactor.logFailure(`deliver ${id}`))

  const wakes = yield* RunCoordinator.make<string, Wake>({
    drain: (id, wake) => deliverWoken(Session.Id.make(id), wake),
    merge: (pending, next) => ({
      rows: new Set([...pending.rows, ...next.rows]),
      queued: pending.queued || next.queued,
    }),
  })

  const wake = (id: string) => wakes.wake(id, { rows: new Set(), queued: true })

  const stop = Effect.fnUntraced(function* (
    id: Session.Id,
    only?: number,
    actor?: Actor,
    question?: Executions.Question,
    reply?: Schema.Json,
  ) {
    const known = yield* requireSession(sessionStore, id)

    return yield* locked(id)(
      Effect.gen(function* () {
        const session = yield* requireSession(sessionStore, id)
        const h = yield* runtimes.route(runtimeOf(session))
        const terminal = terminalOf(session)?.target
        const execution = yield* sessionStore.openExecution(id)

        if (execution === undefined || (only !== undefined && execution !== only))
          return `${id} is not working; its execution had already finished and its reply is recorded`

        if (terminal === undefined || !(yield* sessionStore.executionTaken(id)))
          return `${id} is not working; nothing to interrupt`

        if (!(yield* interruptAgent(h, session, terminal, actor, question)))
          return `${id} did not confirm the interrupt within ${Duration.format(STOP_WAIT)}; its execution is unchanged and it may still be working`
        const last = yield* sessionStore.latestReply(id)

        if (
          last?.executionId !== execution ||
          last.outcome !== "interrupted" ||
          (question !== undefined && (yield* sessionStore.openExecution(id)) !== undefined)
        )
          return `${id} finished its execution before the interrupt took effect; its reply is recorded`

        if (Predicate.isString(reply))
          yield* sends
            .send(id, reply, { type: "user" }, undefined, "steer")
            .pipe(Effect.catchTag("RequestConflict", Effect.die))
      }),
    ).pipe(Effect.catchTags({ RuntimeError: unreachable(known) }))
  })

  const interrupt = Effect.fn("Delivery.interrupt")((id: Session.Id, only?: number, actor?: Actor) =>
    Effect.map(stop(id, only, actor), (message) => ({
      message: message ?? `${id} interrupted; its terminal, worktree and session are kept`,
    })),
  )

  const answerQuestion = Effect.fn("Delivery.answerQuestion")(
    (id: Session.Id, execution: number, question: Executions.Question, reply: Schema.Json) =>
      stop(id, execution, { type: "user" }, question, reply).pipe(
        Effect.catch((error) => Effect.succeed(error.message)),
      ),
  )

  const userPrompt = Effect.fn("Delivery.userPrompt")(function* (
    id: string,
    text: string | undefined,
    at?: number,
    process?: number,
    newTurn?: boolean,
  ) {
    const now = at ?? (yield* Clock.currentTimeMillis)
    const typing = yield* Ref.get((yield* sessionLive.track(id)).typing)

    if (text?.trim() === "" || (typing !== undefined && text !== undefined && !words(text).includes(words(typing))))
      return undefined

    return yield* sessionStore.startObserved(id, text, now, process, newTurn)
  })

  const refused = Effect.fn("Delivery.refused")(function* (id: Session.Id, ids: ReadonlyArray<number>, draft = false) {
    yield* locks.withLock(id)(
      Effect.gen(function* () {
        const session = yield* sessionStore.getSession(id)

        if (session === undefined || (yield* inboxStore.returnClaimed(id, ids)).length === 0) return

        if (draft) return
        const h = yield* runtimes.route(runtimeOf(session))
        const terminal = terminalOf(session)?.target

        if (terminal !== undefined) yield* h.send(terminal, { text: yield* inbox.wakeLine(id) }).pipe(Effect.ignore)
      }).pipe(Effect.catchTag("NoRuntime", () => Effect.void)),
    )
  })

  yield* reactor.on(
    [SessionEvent.ExecutionCompleted, SessionEvent.ExecutionInterrupted, SessionEvent.ExecutionUnresolved, InboxDue],
    (event) => wake(event.data.sessionId),
  )
  yield* reactor.on([SessionEvent.InboxEnqueued, SessionEvent.InboxDeliveryChanged], (event) =>
    wakes.wake(event.data.sessionId, { rows: new Set([event.data.messageId]), queued: false }),
  )

  return { deliverQueued, wake, interrupt, answerQuestion, userPrompt, refused }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Delivery") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Executions.node,
    Exits.node,
    Harnesses.node,
    Inbox.node,
    Launcher.node,
    Runtimes.node,
    SessionLive.node,
    SessionLocks.node,
    Typed.node,
    Sends.node,
  ],
})
