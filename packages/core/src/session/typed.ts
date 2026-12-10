import { NotReady } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer, Ref } from "effect"

import { type SessionRow, harnessIdOf } from "../database/rows.ts"
import { Harnesses } from "../harness/registry.ts"
import { Inbox } from "../inbox.ts"
import { InboxStore } from "../inbox/store.ts"
import { nextBatch } from "../runtime/batch.ts"
import { type Runtime, RuntimeError, sessionState, stateOf, type Terminal } from "../runtime/registry.ts"
import { Executions } from "./executions.ts"
import { SessionLive } from "./live.ts"
import { SessionStore } from "./store.ts"

export * as Typed from "./typed.ts"

export const HANDOFF_UNPROVED = "unproved"

export type Into<E> = (text: string, onHandover: Effect.Effect<void>) => Effect.Effect<string | undefined, E>

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const harnesses = yield* Harnesses.Service
  const inbox = yield* Inbox.Service
  const { track } = yield* SessionLive.Service
  const { awaitReady } = yield* Executions.Service

  const prompt = Effect.fn("Typed.prompt")(function* (
    h: Runtime,
    session: SessionRow,
    terminal: Terminal,
    text: string,
    onHandover: Effect.Effect<void> = Effect.void,
  ) {
    const kept = yield* sessionStore.openExecution(session.id)
    const adapter = yield* harnesses.get(harnessIdOf(session))
    const state = yield* awaitReady(h, terminal, adapter, session.id)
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
    yield* sessionStore.setStatus(session.id, state)

    const missed = sessionStore.closeExecution(session.id, execution, "not_started")

    yield* Ref.set(r.typedByVibest, execution)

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

    const seen = stateOf(
      yield* sessionState(h, terminal, Effect.succeed(state)).pipe(Effect.orElseSucceed(() => state)),
    )

    if (seen === "working" || seen === "blocked") yield* sessionStore.setStatus(session.id, seen)

    return HANDOFF_UNPROVED
  }, Effect.scoped)

  const openFirst = Effect.fn("Typed.openFirst")(function* (id: string, onHandover: Effect.Effect<void>) {
    const { execution } = yield* Effect.flatMap(Clock.currentTimeMillis, (at) => sessionStore.startExecution(id, at))
    yield* Ref.set((yield* track(id)).typedByVibest, execution)
    yield* onHandover

    return execution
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

          if (notStarted === HANDOFF_UNPROVED) return inboxStore.confirm(session.id, handedInto)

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

  return { prompt, openFirst, hand }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Typed") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, InboxStore.node, Harnesses.node, Inbox.node, SessionLive.node, Executions.node],
})
