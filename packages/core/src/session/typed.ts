import { Layout } from "@vibest/schema/layout"
import { type InboxRow, NotReady, type Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Data, Duration, Effect, Layer, Predicate, Ref, Schedule } from "effect"

import { Bus } from "../bus.ts"
import { type SessionRow, harnessIdOf } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import type { HarnessDefinition } from "../plugin/domains.ts"
import * as Reactor from "../reactor.ts"
import { fromUser } from "../runtime/batch.ts"
import { agentState, atRest, type Runtime, RuntimeError, type Terminal } from "../runtime/registry.ts"
import { SessionLive } from "./live.ts"
import { SessionStore } from "./store.ts"
import { EXECUTION_ENDED } from "./transition.ts"

export * as Typed from "./typed.ts"

export type Pickup = Data.TaggedEnum<{
  Taken: {}
  Exited: {}
  Unproved: {}
  NotStarted: { readonly message: string }
}>

export const Pickup = Data.taggedEnum<Pickup>()

export const READY_TIMEOUT = Duration.seconds(60)
export const CONFIRM_TIMEOUT = Duration.seconds(8)
export const STARTUP_DIALOG_POLL = Schedule.spaced("500 millis")

const PAINT_TRIES = 5

export const shows = (h: Runtime, terminal: Terminal, mark: (screen: string) => boolean) =>
  h.read(terminal, 0).pipe(
    Effect.map(mark),
    Effect.orElseSucceed(() => false),
  )

export const oncePainted = (shown: Effect.Effect<boolean>) =>
  shown.pipe(Effect.repeat({ until: (now) => now, schedule: STARTUP_DIALOG_POLL, times: PAINT_TRIES }))

export const confirmLeft = (since: number, now: number, timeout: Duration.Duration = CONFIRM_TIMEOUT) =>
  Duration.toMillis(timeout) - (now - since)

export const notReadyMessage = (definition: HarnessDefinition) =>
  `did not become ready in ${Duration.format(READY_TIMEOUT)} (${definition.binary} may be signed out: sign in with ${definition.binary}; or a startup dialog vibest could not answer: open ${definition.binary} once in the repository and accept it)`

export const launchLog = (scratchRoot: string, id: string, process: number | undefined) =>
  `${scratchRoot}/${id}-${process}.log`

export type Into<E> = (text: string, onHandover: Effect.Effect<void>) => Effect.Effect<Pickup, E>

const INBOX_CHANGED = [
  SessionEvent.InboxEnqueued,
  SessionEvent.InboxDeliveryChanged,
  SessionEvent.InboxDeliveryStarted,
  SessionEvent.InboxDeliveryReturned,
  SessionEvent.InboxDelivered,
  SessionEvent.InboxFailed,
  SessionEvent.InboxDropped,
  SessionEvent.ExecutionAllocated,
  SessionEvent.ExecutionStarted,
] as const

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const layout = yield* Layout
  const { track } = yield* SessionLive.Service
  const reactor = yield* Reactor.make
  const typedByVibest = new Map<string, number>()

  yield* reactor.on(EXECUTION_ENDED, (event) =>
    Effect.sync(() => {
      if (typedByVibest.get(event.data.sessionId) === event.data.executionId) typedByVibest.delete(event.data.sessionId)
    }),
  )

  const agentSeen = Effect.fn("Typed.agentSeen")(function* (h: Runtime, terminal: Terminal, session: SessionRow) {
    const definition = harnesses.find(harnessIdOf(session))
    const seen = yield* agentState(h, terminal)

    return seen === "blocked" && SessionLive.blockedByFailure(definition, session) !== undefined
      ? ("error" as const)
      : SessionLive.afterTurn(definition, session, seen)
  })

  const startup = Effect.fn("Typed.startup")(function* (
    h: Runtime,
    terminal: Terminal,
    adapter: HarnessDefinition,
    id: string,
    process: number | undefined,
  ) {
    const pane = {
      screen: h.read(terminal, 0).pipe(Effect.orElseSucceed(() => "")),
      logFile: launchLog(layout.scratchRoot, id, process),
      sendKeys: (keys: ReadonlyArray<string>) => h.send(terminal, { keys: [...keys] }).pipe(Effect.ignore),
    }

    return {
      answer: adapter.startup === undefined ? Effect.void : (yield* adapter.startup)(pane),
      takesFirstMessage: adapter.takesFirstMessage === undefined ? undefined : (yield* adapter.takesFirstMessage)(pane),
    }
  })

  const pasted = (text: string) => (/(?:^|\s)[@/]\S*$/.test(text) ? `${text} ` : text)

  const type = Effect.fn("Typed.type")(function* (
    h: Runtime,
    id: string,
    terminal: Terminal,
    text: string,
    force = false,
  ) {
    const { typing } = yield* track(id)

    yield* Ref.set(typing, text).pipe(
      Effect.andThen(h.send(terminal, { text: pasted(text), ...(force && { force: true }) })),
      Effect.ensuring(Ref.set(typing, undefined)),
    )
  })

  const awaitReady = Effect.fn("Typed.awaitReady")(
    (h: Runtime, terminal: Terminal, adapter: HarnessDefinition, id: Session.Id, candidate?: number) =>
      Effect.gen(function* () {
        const reports = pulls(adapter)
        const { answer, takesFirstMessage } = yield* startup(h, terminal, adapter, id, candidate)

        const look = Effect.gen(function* () {
          if (candidate !== undefined && takesFirstMessage !== undefined) return { ready: yield* takesFirstMessage }
          const session = candidate === undefined ? yield* sessionStore.getSession(id) : undefined
          const seen = yield* session === undefined ? agentState(h, terminal) : agentSeen(h, terminal, session)
          const turned = (session?.lastExecution ?? null) !== null

          const ready =
            (yield* sessionStore.readyAt(id, candidate)) !== undefined ||
            (!reports && (atRest(seen) || (seen === "unknown" && turned)))

          return { ready }
        })

        return yield* look.pipe(
          Effect.tap((now) => (now.ready ? Effect.void : answer)),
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
    kept: number | undefined,
    text: string,
    onHandover: Effect.Effect<void>,
    force = false,
  ) {
    const open = yield* sessionStore.openExecution(session.id)

    if (open !== undefined && open !== kept) return Pickup.Unproved()

    const begun =
      open === undefined
        ? yield* Effect.flatMap(Clock.currentTimeMillis, (at) => sessionStore.startExecution(session.id, at))
        : { execution: open, opened: true }

    if (!begun.opened) return Pickup.Unproved()
    const execution = begun.execution
    const already = yield* sessionStore.executionWasAccepted(session.id, execution)

    const standing = Effect.map(sessionStore.openExecution(session.id), (now) =>
      now === execution ? ("mine" as const) : now === undefined ? ("closed" as const) : ("busy" as const),
    )

    yield* onHandover

    const missed = sessionStore.closeExecution(session.id, execution, "not_started")

    typedByVibest.set(session.id, execution)

    const restored =
      session.lastExecution?.outcome === "interrupted"
        ? harnesses.find(harnessIdOf(session))?.restoredPromptKeys
        : undefined

    const emptied = restored === undefined ? Effect.void : h.send(terminal, { keys: [...restored] })

    yield* emptied.pipe(
      Effect.andThen(type(h, session.id, terminal, text, force)),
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

    return Pickup.Unproved()
  }, Effect.scoped)

  const prepare = Effect.fn("Typed.prepare")(function* (h: Runtime, session: SessionRow, terminal: Terminal) {
    const kept = yield* sessionStore.openExecution(session.id)
    const adapter = yield* harnesses.get(harnessIdOf(session))
    yield* awaitReady(h, terminal, adapter, session.id)
    const boxIsEmpty = SessionLive.blockedByFailure(adapter, session)

    return (text: string, onHandover: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const force = boxIsEmpty !== undefined && (yield* agentState(h, terminal)) === "blocked"

        if (force && !(yield* oncePainted(shows(h, terminal, boxIsEmpty)))) return Pickup.Unproved()

        return yield* prompt(h, session, terminal, kept, text, onHandover, force)
      })
  })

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

  const hand = <E, PE = never>(
    session: SessionRow,
    into: Into<E> | Effect.Effect<Into<E>, PE>,
    only?: (row: InboxRow) => boolean,
  ) =>
    Effect.gen(function* () {
      const first = yield* inboxStore.nextPending(session.id, only)

      if (first.rows.length === 0) return
      let batch = first.rows
      let ids = batch.map((r) => r.id)
      const claimed: Array<number> = []
      let handedInto: number | undefined
      const claimedRows = () => batch.filter((r) => claimed.includes(r.id))

      yield* Effect.gen(function* () {
        let send: Into<E>
        let next = first

        if (Predicate.isFunction(into)) send = into
        else {
          const before = yield* bus.sequenceOf(session.id, INBOX_CHANGED)
          send = yield* into

          if ((yield* bus.sequenceOf(session.id, INBOX_CHANGED)) !== before)
            next = yield* inboxStore.nextPending(session.id, only)
        }

        batch = next.rows

        if (batch.length === 0) return Pickup.Taken()
        ids = batch.map((r) => r.id)

        return yield* send(
          yield* inbox.render(session, next),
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
        )
      }).pipe(
        Effect.flatMap((pickup) => {
          if (claimedRows().length === 0 || handedInto === undefined) return Effect.void

          if (Predicate.isTagged(pickup, "Unproved")) return inboxStore.settleEnded(session.id, handedInto)

          if (Predicate.isTagged(pickup, "NotStarted")) return Effect.void

          if (Predicate.isTagged(pickup, "Exited")) return inboxStore.returnClaimed(session.id, claimed, handedInto)

          return inboxStore.setInboxStatus(session.id, claimed, "delivered", "delivering", handedInto)
        }),
        Effect.catch((e: E | PE) => {
          if (session.process?.placedAt === null) return Effect.fail(e)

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

          if (e instanceof NotReady)
            return inboxStore
              .pendingInbox(session.id)
              .pipe(
                Effect.flatMap((pending) =>
                  ids.some((id) => pending.some((r) => r.id === id)) ? Effect.fail(e) : Effect.void,
                ),
              )

          return Effect.fail(e)
        }),
      )
    })

  const answerPlan = Effect.fn("Typed.answerPlan")(function* (h: Runtime, session: SessionRow, terminal: Terminal) {
    const kept = yield* sessionStore.openExecution(session.id)
    const { planWaits } = yield* harnesses.get(harnessIdOf(session))

    if (planWaits === undefined || !(yield* shows(h, terminal, planWaits))) return

    yield* hand(session, (text, onHandover) => prompt(h, session, terminal, kept, text, onHandover, true), fromUser)
  })

  return { agentSeen, startup, type, awaitReady, prepare, openFirst, clearAfterInterrupt, hand, answerPlan }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Typed") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionStore.node,
    InboxStore.node,
    Harnesses.node,
    Inbox.node,
    SessionLive.node,
    PlatformNode.layout,
  ],
})
