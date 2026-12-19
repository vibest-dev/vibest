import { NotReady, type Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Duration, Effect, Layer, Ref, Schedule } from "effect"

import { Bus } from "../bus.ts"
import { type SessionRow, harnessIdOf } from "../database/rows.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import * as Reactor from "../reactor.ts"
import { nextBatch } from "../runtime/batch.ts"
import { agentState, atRest, type Runtime, RuntimeError, type Terminal } from "../runtime/registry.ts"
import { SessionLive } from "./live.ts"
import { SessionStore } from "./store.ts"

export * as Typed from "./typed.ts"

export const HANDOFF_UNPROVED = "unproved"

export const READY_TIMEOUT = Duration.seconds(60)
export const CONFIRM_TIMEOUT = Duration.seconds(8)
export const STARTUP_DIALOG_POLL = Schedule.spaced("500 millis")

export const confirmLeft = (since: number, now: number) => Duration.toMillis(CONFIRM_TIMEOUT) - (now - since)

export const notReadyMessage = (definition: HarnessDefinition) =>
  `did not become ready in ${Duration.format(READY_TIMEOUT)} (${definition.binary} may be signed out: sign in with ${definition.binary}; or a startup dialog vibest could not answer: open ${definition.binary} once in the repository and accept it)`

export type Into<E> = (text: string, onHandover: Effect.Effect<void>) => Effect.Effect<string | undefined, E>

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const { track } = yield* SessionLive.Service
  const reactor = yield* Reactor.make
  const typedByVibest = new Map<string, number>()

  yield* reactor.on(
    [
      SessionEvent.ExecutionCompleted,
      SessionEvent.ExecutionFailed,
      SessionEvent.ExecutionInterrupted,
      SessionEvent.ExecutionUnresolved,
    ],
    (event) =>
      Effect.sync(() => {
        if (typedByVibest.get(event.data.sessionId) === event.data.executionId)
          typedByVibest.delete(event.data.sessionId)
      }),
  )

  const awaitReady = Effect.fn("Typed.awaitReady")(
    (h: Runtime, terminal: Terminal, adapter: HarnessDefinition, id: Session.Id, candidate?: number) =>
      Effect.gen(function* () {
        const reports = pulls(adapter)
        const step = adapter.startup ? yield* adapter.startup : undefined
        const screen = h.read(terminal, 0).pipe(Effect.orElseSucceed(() => ""))

        const look = Effect.gen(function* () {
          const seen = yield* agentState(h, terminal)

          const turned =
            candidate === undefined && ((yield* sessionStore.getSession(id))?.lastExecution ?? null) !== null

          const ready =
            (yield* sessionStore.readyAt(id, candidate)) !== undefined ||
            (!reports && (atRest(seen) || (seen === "unknown" && turned)))

          return { seen, ready }
        })

        return yield* look.pipe(
          Effect.flatMap((now) => {
            if (now.ready || step === undefined) return Effect.succeed(now)

            return step({
              screen,
              sendKeys: (keys) => h.send(terminal, { keys: [...keys] }).pipe(Effect.ignore),
            }).pipe(Effect.as(now))
          }),
          Effect.repeat({ until: (now) => now.ready, schedule: STARTUP_DIALOG_POLL }),
          Effect.timeoutOrElse({
            duration: READY_TIMEOUT,
            orElse: () => Effect.fail(new NotReady({ sessionId: id, message: notReadyMessage(adapter) })),
          }),
          Effect.asVoid,
        )
      }),
  )

  const prompt = Effect.fn("Typed.prompt")(function* (
    h: Runtime,
    session: SessionRow,
    terminal: Terminal,
    text: string,
    onHandover: Effect.Effect<void> = Effect.void,
  ) {
    const kept = yield* sessionStore.openExecution(session.id)
    const adapter = yield* harnesses.get(harnessIdOf(session))
    yield* awaitReady(h, terminal, adapter, session.id)
    const open = yield* sessionStore.openExecution(session.id)

    if (open !== undefined && open !== kept) return undefined

    const begun =
      open === undefined
        ? yield* Effect.flatMap(Clock.currentTimeMillis, (at) => sessionStore.startExecution(session.id, at))
        : { execution: open, opened: true }

    if (!begun.opened) return undefined
    const execution = begun.execution
    const already = yield* sessionStore.executionWasAccepted(session.id, execution)

    const standing = Effect.map(sessionStore.openExecution(session.id), (now) =>
      now === execution ? ("mine" as const) : now === undefined ? ("closed" as const) : ("busy" as const),
    )

    yield* onHandover
    const r = yield* track(session.id)

    const missed = sessionStore.closeExecution(session.id, execution, "not_started")

    typedByVibest.set(session.id, execution)

    const send = Ref.set(r.prompting, true).pipe(
      Effect.andThen(h.send(terminal, { text })),
      Effect.ensuring(Ref.set(r.prompting, false)),
    )

    yield* send.pipe(
      Effect.catchTag("RuntimeError", (error) =>
        Effect.gen(function* () {
          if (already) return

          const after = yield* standing

          if (after === "closed" || error.code === "unreachable" || after === "busy") return yield* Effect.fail(error)
          yield* missed

          return yield* error
        }),
      ),
    )

    return HANDOFF_UNPROVED
  }, Effect.scoped)

  const openFirst = Effect.fn("Typed.openFirst")(function* (id: string, onHandover: Effect.Effect<void>) {
    const { execution } = yield* Effect.flatMap(Clock.currentTimeMillis, (at) => sessionStore.startExecution(id, at))
    typedByVibest.set(id, execution)
    yield* onHandover

    return execution
  })

  const clearAfterInterrupt = (h: Runtime, session: SessionRow, terminal: Terminal, open: number | undefined) =>
    Effect.sync(() => {
      const keys = harnesses.find(harnessIdOf(session))?.clearKeys

      if (keys === undefined || open === undefined || typedByVibest.get(session.id) !== open) return Effect.void

      return h
        .send(terminal, { keys: [...keys] })
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("clear keys not sent after the interrupt", { "session.id": session.id, error }),
          ),
        )
    })

  const hand = <E>(session: SessionRow, into: Into<E>) =>
    Effect.gen(function* () {
      const pending = yield* inboxStore.pendingInbox(session.id)

      if (pending.length === 0) return
      const batch = nextBatch(pending)
      const ids = batch.map((r) => r.id)
      const claimed: Array<number> = []
      let handedInto: number | undefined
      const claimedRows = () => batch.filter((r) => claimed.includes(r.id))

      yield* into(
        yield* inbox.render(session, batch),
        Effect.flatMap(sessionStore.openExecution(session.id), (execution) =>
          inboxStore.claim(session.id, ids, execution).pipe(
            Effect.tap((got) =>
              Effect.sync(() => {
                claimed.push(...got)
                handedInto = execution
              }),
            ),
          ),
        ),
      ).pipe(
        Effect.flatMap((notStarted) => {
          if (claimedRows().length === 0 || handedInto === undefined) return Effect.void

          if (notStarted === HANDOFF_UNPROVED) return inboxStore.settleEnded(session.id, handedInto)

          if (notStarted) return Effect.void

          return inboxStore.setInboxStatus(session.id, claimed, "delivered", "delivering", handedInto)
        }),
        Effect.catch((e: E) => {
          if (e instanceof RuntimeError) {
            if (claimed.length === 0) return Effect.fail(e)

            if (e.code === "unreachable")
              return inboxStore
                .pendingInbox(session.id)
                .pipe(
                  Effect.flatMap((pending) =>
                    pending.some((r) => claimed.includes(r.id)) ? Effect.fail(e) : Effect.void,
                  ),
                )

            if (handedInto === undefined) return inbox.undelivered(session, claimedRows(), e.message)

            return sessionStore
              .executionWasAccepted(session.id, handedInto)
              .pipe(
                Effect.flatMap((accepted) =>
                  accepted ? Effect.void : inbox.undelivered(session, claimedRows(), e.message),
                ),
              )
          }

          if (e instanceof NotReady) {
            if (claimedRows().length > 0) return inbox.undelivered(session, claimedRows(), e.message)

            return inboxStore
              .pendingInbox(session.id)
              .pipe(
                Effect.flatMap((pending) =>
                  ids.some((id) => pending.some((r) => r.id === id)) ? Effect.fail(e) : Effect.void,
                ),
              )
          }

          return Effect.fail(e)
        }),
      )
    })

  const steer = Effect.fn("Typed.steer")(function* (h: Runtime, session: SessionRow, terminal: Terminal) {
    const execution = yield* sessionStore.openExecution(session.id)

    if (execution === undefined || !(yield* sessionStore.executionTaken(session.id))) return
    const steers = (yield* inboxStore.pendingInbox(session.id)).filter((r) => r.delivery === "steer")

    const claimed = yield* inboxStore.claim(
      session.id,
      steers.map((r) => r.id),
      execution,
    )

    const rows = steers.filter((r) => claimed.includes(r.id))

    if (rows.length === 0) return

    yield* h.send(terminal, { text: yield* inbox.render(session, rows, "turn") }).pipe(
      Effect.andThen(inboxStore.setInboxStatus(session.id, claimed, "delivered", "delivering", execution)),
      Effect.catchTag("RuntimeError", (e) => inbox.undelivered(session, rows, e.message)),
    )
  })

  return { awaitReady, prompt, openFirst, clearAfterInterrupt, hand, steer }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Typed") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, InboxStore.node, Harnesses.node, Inbox.node, SessionLive.node],
})
