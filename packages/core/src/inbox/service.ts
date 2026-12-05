import { type Sender } from "@vibest/schema/event"
import { sessionLabel } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import type { Taken, InboxRow } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Option, Queue, Stream } from "effect"

import { Bus } from "../bus.ts"
import { type NewInboxRow, type SessionRow, harnessIdOf, localSessionOf } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harnesses } from "../harness/registry.ts"
import * as Reactor from "../reactor.ts"
import { Drain } from "../runtime/drain.ts"
import { agentState, alive, RuntimeError, type Runtime } from "../runtime/registry.ts"
import { detailOf } from "../session/replies.ts"
import { SessionStore } from "../session/store.ts"
import { Spill } from "../spill.ts"
import { content, spillFile, spillNotice, spills } from "./spill.ts"
import { InboxStore } from "./store.ts"

export const INBOX_WAIT = Duration.seconds(25)

export type Presence = "idle" | "busy" | "gone" | "unknown"

export const terminalPresence = Effect.fn("Inbox.terminalPresence")(function* (
  h: Runtime,
  terminal: TerminalTarget,
): Effect.fn.Return<Presence, RuntimeError> {
  const seen = yield* agentState(h, terminal)

  if (seen === "unknown" || seen === "absent") return (yield* alive(h, terminal)) ? "busy" : "gone"

  return seen === "idle" ? "idle" : "busy"
})

export type Undelivered = ReadonlyArray<{
  readonly id: number
  readonly message: string
  readonly kind?: string
  readonly sender?: Sender
}>

export interface Interface {
  readonly enqueue: (row: NewInboxRow) => Effect.Effect<InboxRow | undefined>
  readonly pulls: (harnessId: string) => boolean
  readonly take: (sessionId: string, process: number | undefined) => Effect.Effect<Taken | undefined>
  readonly wait: (sessionId: string, process: number | undefined) => Effect.Effect<boolean>
  readonly render: (session: SessionRow, batch: ReadonlyArray<InboxRow>) => Effect.Effect<string>
  readonly stream: (sessionId: string) => Stream.Stream<null>
  readonly claimRetype: (sessionId: string, execution: number) => Effect.Effect<string | undefined>
  readonly retyped: (sessionId: string) => Effect.Effect<number | undefined>
  readonly undelivered: (session: SessionRow, rows: Undelivered, reason: string) => Effect.Effect<void>
  readonly dropQueue: (session: SessionRow, reason: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Inbox") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const drain = yield* Drain.Service
    const harnesses = yield* Harnesses.Service
    const reactor = yield* Reactor.make
    const spill = yield* Spill.Service
    const layout = yield* Layout

    const pulls = (harnessId: string) => harnesses.find(harnessId)?.delivery === "pull"

    const handedOver = new Map<string, string>()
    const retypedBy = new Map<string, number>()
    const handedKey = (sessionId: string | undefined, execution: number) => `${sessionId}:${execution}`
    const waiting = new Map<string, Set<Queue.Queue<null>>>()

    const wake = (id: string | undefined) =>
      Effect.sync(() => {
        for (const signal of (id === undefined ? undefined : waiting.get(id)) ?? []) Queue.offerUnsafe(signal, null)
      })

    const forgetHandover = (sessionId: string | undefined, execution: number) =>
      Effect.sync(() => {
        handedOver.delete(handedKey(sessionId, execution))

        if (sessionId !== undefined && retypedBy.get(sessionId) === execution) retypedBy.delete(sessionId)
      })

    yield* reactor.on(
      [
        SessionEvent.ExecutionSucceeded,
        SessionEvent.ExecutionFailed,
        SessionEvent.ExecutionInterrupted,
        SessionEvent.ExecutionUnresolved,
      ],
      (event) =>
        forgetHandover(event.data.sessionId, event.data.executionId).pipe(Effect.andThen(wake(event.data.sessionId))),
    )
    yield* reactor.on([SessionEvent.ExecutionStarted], (event) =>
      forgetHandover(event.data.sessionId, event.data.executionId),
    )
    yield* reactor.on([SessionEvent.InboxEnqueued], (event) => wake(event.data.sessionId))

    const stream = (sessionId: string) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const signal = yield* Queue.sliding<null>(1)
          yield* Effect.acquireRelease(
            Effect.sync(() => waiting.set(sessionId, (waiting.get(sessionId) ?? new Set()).add(signal))),
            () =>
              Effect.sync(() => {
                const open = waiting.get(sessionId)
                open?.delete(signal)

                if (open?.size === 0) waiting.delete(sessionId)
              }),
          )
          Queue.offerUnsafe(signal, null)

          return Stream.fromQueue(signal)
        }),
      )

    const render = Effect.fn("Inbox.render")(function* (session: SessionRow, batch: ReadonlyArray<InboxRow>) {
      if (!spills(batch)) return content(batch)

      const saved = yield* spill.save({
        directory: layout.scratchpadDir(session.projectId),
        label: `inbox-${session.id}`,
        extension: ".md",
        content: spillFile(batch),
      })

      return saved.failure === undefined ? spillNotice(batch, saved.file) : content(batch)
    })

    const take = Effect.fn("Inbox.take")(function* (sessionId: string, process: number | undefined) {
      if ((yield* drain.phase) !== "open") return undefined
      const session = yield* sessionStore.getSession(sessionId)

      if (session === undefined || !pulls(harnessIdOf(session))) return undefined
      const taken = yield* drain.work(`take inbox of ${sessionId}`, inboxStore.takeInbox(sessionId, process))

      if (taken === undefined) return undefined
      const content = yield* render(session, taken.rows)
      handedOver.set(handedKey(sessionId, taken.execution), content)

      return {
        execution: taken.execution,
        ids: taken.rows.map((r) => r.id),
        content,
        detail: detailOf(taken.rows),
      } satisfies Taken
    })

    const ready = (sessionId: string, process: number | undefined) =>
      Effect.gen(function* () {
        if ((yield* drain.phase) !== "open") return false
        const session = yield* sessionStore.getSession(sessionId)

        return (
          session !== undefined && pulls(harnessIdOf(session)) && (yield* inboxStore.inboxReady(sessionId, process))
        )
      })

    const wait = Effect.fn("Inbox.wait")((sessionId: string, process: number | undefined) =>
      stream(sessionId).pipe(
        Stream.mapEffect(() => ready(sessionId, process)),
        Stream.filter((isReady) => isReady),
        Stream.runHead,
        Effect.timeoutOption(INBOX_WAIT),
        Effect.map(Option.isSome),
      ),
    )

    const undelivered = Effect.fn("Inbox.undelivered")((session: SessionRow, rows: Undelivered, reason: string) =>
      inboxStore
        .setInboxStatus(
          session.id,
          rows.map((r) => r.id),
          "failed",
          undefined,
          undefined,
          reason,
        )
        .pipe(
          Effect.andThen(
            Effect.forEach(
              [...Map.groupBy(rows, (r) => (r.sender === undefined ? null : (localSessionOf(r.sender) ?? null)))],
              ([sender, group]) => {
                const message = `A message to ${sessionLabel(session)} was not delivered: ${reason}\n\n${group.map((r) => r.message).join("\n\n")}`

                return sender === null
                  ? inboxStore.insertInbox({ sessionId: session.id, message })
                  : inboxStore.insertNoticeTo(sender, message)
              },
              { discard: true },
            ),
          ),
          Effect.asVoid,
        ),
    )

    const dropQueue = Effect.fn("Inbox.dropQueue")((session: SessionRow, reason: string) =>
      Effect.gen(function* () {
        const pending = yield* inboxStore.pendingInbox(session.id)
        const task = yield* inboxStore.unsentDelegation(session.id)

        if (pending.length > 0) yield* undelivered(session, pending, reason)

        if (task.length === 0) return
        yield* inboxStore.dropUnsent(session.id, reason)

        const message = `A message to ${sessionLabel(session)} was not delivered: ${reason}\n\n${task.map((row) => row.message).join("\n\n")}`
        const sender = task[0]?.sender
        const local = sender === undefined ? undefined : localSessionOf(sender)

        if (local === undefined) yield* inboxStore.insertInbox({ sessionId: session.id, message })
        else yield* inboxStore.insertNoticeTo(local, message)
      }),
    )

    const claimRetype = Effect.fn("Inbox.claimRetype")((sessionId: string, execution: number) =>
      Effect.sync(() => {
        const key = handedKey(sessionId, execution)
        const content = handedOver.get(key)
        handedOver.delete(key)

        if (content !== undefined) retypedBy.set(sessionId, execution)

        return content
      }),
    )

    return Service.of({
      enqueue: inboxStore.insertInbox,
      pulls,
      take,
      wait,
      render,
      stream,
      claimRetype,
      retyped: (sessionId: string) => Effect.sync(() => retypedBy.get(sessionId)),
      undelivered,
      dropQueue,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, InboxStore.node, Drain.node, Harnesses.node, Spill.node, PlatformNode.layout],
})
