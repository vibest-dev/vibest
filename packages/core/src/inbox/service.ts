import { sessionLabel, SessionId } from "@vibest/schema/id"
import type { InboxRow, InboxSignal, Taken } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Option, Predicate, Queue, Scope, Stream } from "effect"

import { Bus } from "../bus.ts"
import { type NewInboxRow, type SessionRow, harnessIdOf, localSessionOf } from "../database/rows.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import * as Reactor from "../reactor.ts"
import { Drain } from "../runtime/drain.ts"
import { agentState, alive, RuntimeError, type Runtime } from "../runtime/registry.ts"
import { detailOf } from "../session/replies.ts"
import { SessionStore } from "../session/store.ts"
import { Spill } from "../spill.ts"
import { content, spillFile, spillNotice, spills } from "./spill.ts"
import { InboxStore } from "./store.ts"

export const INBOX_WAIT = Duration.seconds(25)

export type Waited = "ready" | { readonly interrupt: number } | undefined

interface Subscriber {
  readonly process: number | undefined
  readonly wakes: Queue.Queue<InboxSignal>
  readonly interrupts: Queue.Queue<InboxSignal>
}

interface Interrupting {
  readonly execution: number
  readonly told: Set<number | undefined>
}

const WAKE: InboxSignal = { type: "wake" }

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
  readonly text: string
  readonly kind?: string
  readonly sender?: InboxRow["sender"]
}>

export interface Interface {
  readonly enqueue: (row: NewInboxRow) => Effect.Effect<InboxRow | undefined>
  readonly pulls: (harnessId: string) => boolean
  readonly take: (sessionId: SessionId, process: number | undefined) => Effect.Effect<Taken | undefined>
  readonly wait: (sessionId: SessionId, process: number | undefined) => Effect.Effect<Waited>
  readonly render: (session: SessionRow, batch: ReadonlyArray<InboxRow>) => Effect.Effect<string>
  readonly stream: (sessionId: string, process: number | undefined) => Stream.Stream<InboxSignal>
  readonly interrupt: (sessionId: string, execution: number) => Effect.Effect<void, never, Scope.Scope>
  readonly claimRetype: (sessionId: string) => Effect.Effect<string | undefined>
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

    const pullsId = (harnessId: string) => pulls(harnesses.find(harnessId))

    const handedOver = new Map<string, string>()
    const waiting = new Map<string, Set<Subscriber>>()
    const interrupting = new Map<string, Interrupting>()

    const wake = (id: string | undefined) =>
      Effect.sync(() => {
        for (const subscriber of (id === undefined ? undefined : waiting.get(id)) ?? [])
          Queue.offerUnsafe(subscriber.wakes, WAKE)
      })

    const tell = (subscriber: Subscriber, entry: Interrupting) => {
      if (entry.told.has(subscriber.process)) return
      entry.told.add(subscriber.process)
      Queue.offerUnsafe(subscriber.interrupts, { type: "interrupt", executionId: entry.execution })
    }

    const interrupt = (sessionId: string, execution: number) =>
      Effect.asVoid(
        Effect.acquireRelease(
          Effect.sync(() => {
            const entry: Interrupting = { execution, told: new Set() }
            interrupting.set(sessionId, entry)

            for (const subscriber of waiting.get(sessionId) ?? []) tell(subscriber, entry)

            return entry
          }),
          (entry) =>
            Effect.sync(() => {
              if (interrupting.get(sessionId) === entry) interrupting.delete(sessionId)
            }),
        ),
      )

    yield* reactor.on(
      [
        SessionEvent.ExecutionSucceeded,
        SessionEvent.ExecutionFailed,
        SessionEvent.ExecutionInterrupted,
        SessionEvent.ExecutionUnresolved,
      ],
      (event) => wake(event.data.sessionId),
    )
    yield* reactor.on([SessionEvent.InboxEnqueued], (event) => wake(event.data.sessionId))
    yield* reactor.on([SessionEvent.InboxDelivered], (event) =>
      Effect.sync(() => handedOver.delete(event.data.sessionId)),
    )
    yield* reactor.on([SessionEvent.InboxDeliveryStarted], (event) =>
      Effect.sync(() => {
        if (event.data.executionId !== undefined) handedOver.delete(event.data.sessionId)
      }),
    )

    const stream = (sessionId: string, process: number | undefined) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscriber: Subscriber = {
            process,
            wakes: yield* Queue.sliding<InboxSignal>(1),
            interrupts: yield* Queue.sliding<InboxSignal>(1),
          }

          yield* Effect.acquireRelease(
            Effect.sync(() => waiting.set(sessionId, (waiting.get(sessionId) ?? new Set()).add(subscriber))),
            () =>
              Effect.sync(() => {
                const open = waiting.get(sessionId)
                open?.delete(subscriber)

                if (open?.size === 0) waiting.delete(sessionId)
              }),
          )
          Queue.offerUnsafe(subscriber.wakes, WAKE)

          const entry = interrupting.get(sessionId)

          if (entry !== undefined && (yield* sessionStore.openExecution(sessionId)) === entry.execution)
            tell(subscriber, entry)

          return Stream.merge(Stream.fromQueue(subscriber.interrupts), Stream.fromQueue(subscriber.wakes))
        }),
      )

    const render = Effect.fn("Inbox.render")(function* (session: SessionRow, batch: ReadonlyArray<InboxRow>) {
      if (!spills(batch)) return content(batch)

      const saved = yield* spill.save({
        projectId: session.projectId,
        label: `inbox-${session.id}`,
        extension: ".md",
        content: spillFile(batch),
      })

      return saved.failure === undefined ? spillNotice(batch, saved.file) : content(batch)
    })

    const take = Effect.fn("Inbox.take")(function* (sessionId: SessionId, process: number | undefined) {
      if ((yield* drain.phase) !== "open") return undefined
      const session = yield* sessionStore.getSession(sessionId)

      if (session === undefined || !pullsId(harnessIdOf(session))) return undefined
      const rows = yield* drain.work(`take inbox of ${sessionId}`, inboxStore.takeInbox(sessionId, process))

      if (rows === undefined) return undefined
      const content = yield* render(session, rows)
      handedOver.set(sessionId, content)

      return { messageIds: rows.map((r) => r.id), content, detail: detailOf(rows) } satisfies Taken
    })

    const ready = (sessionId: SessionId, process: number | undefined) =>
      Effect.gen(function* () {
        if ((yield* drain.phase) !== "open") return false
        const session = yield* sessionStore.getSession(sessionId)

        return (
          session !== undefined && pullsId(harnessIdOf(session)) && (yield* inboxStore.inboxReady(sessionId, process))
        )
      })

    const wait = Effect.fn("Inbox.wait")((sessionId: SessionId, process: number | undefined) =>
      stream(sessionId, process).pipe(
        Stream.mapEffect((signal) =>
          signal.type === "interrupt"
            ? Effect.succeed<Waited>({ interrupt: signal.executionId })
            : Effect.map(ready(sessionId, process), (isReady): Waited => (isReady ? "ready" : undefined)),
        ),
        Stream.filter(Predicate.isNotUndefined),
        Stream.runHead,
        Effect.timeoutOption(INBOX_WAIT),
        Effect.map((found) => Option.getOrUndefined(Option.flatten(found))),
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
              [
                ...Map.groupBy(rows, (r) =>
                  r.sender === undefined ? null : (localSessionOf(r.sender, sessionStore.environmentId) ?? null),
                ),
              ],
              ([sender, group]) => {
                const message = `A message to ${sessionLabel(session)} was not delivered: ${reason}\n\n${group.map((r) => r.text).join("\n\n")}`

                return sender === null
                  ? inboxStore.insertInbox({ sessionId: session.id, text: message })
                  : inboxStore.insertNoticeTo(sender, message)
              },
              { discard: true },
            ),
          ),
          Effect.asVoid,
        ),
    )

    const failTaken = (sessionId: string, execution: number, ended: string) =>
      Effect.gen(function* () {
        const taken = yield* inboxStore.takenBy(sessionId, execution)

        if (taken.length === 0) return
        const session = yield* sessionStore.getSession(SessionId.make(sessionId))

        if (session !== undefined)
          yield* undelivered(session, taken, `the execution it was delivered into ${ended} before it finished`)
      })

    yield* reactor.on([SessionEvent.ExecutionFailed], (event) =>
      failTaken(event.data.sessionId, event.data.executionId, "failed"),
    )
    yield* reactor.on([SessionEvent.ExecutionInterrupted], (event) =>
      failTaken(event.data.sessionId, event.data.executionId, "was interrupted"),
    )
    yield* reactor.on([SessionEvent.ExecutionUnresolved], (event) =>
      failTaken(event.data.sessionId, event.data.executionId, "was lost"),
    )

    const dropQueue = Effect.fn("Inbox.dropQueue")((session: SessionRow, reason: string) =>
      Effect.gen(function* () {
        const pending = yield* inboxStore.pendingInbox(session.id)
        const task = yield* inboxStore.unsentDelegation(session.id)

        if (pending.length > 0) yield* undelivered(session, pending, reason)

        if (task.length === 0) return
        yield* inboxStore.dropUnsent(session.id, reason)

        const message = `A message to ${sessionLabel(session)} was not delivered: ${reason}\n\n${task.map((row) => row.text).join("\n\n")}`
        const sender = task[0]?.sender
        const local = sender === undefined ? undefined : localSessionOf(sender, sessionStore.environmentId)

        if (local === undefined) yield* inboxStore.insertInbox({ sessionId: session.id, text: message })
        else yield* inboxStore.insertNoticeTo(local, message)
      }),
    )

    const claimRetype = Effect.fn("Inbox.claimRetype")((sessionId: string) =>
      Effect.sync(() => {
        const content = handedOver.get(sessionId)
        handedOver.delete(sessionId)

        return content
      }),
    )

    return Service.of({
      enqueue: inboxStore.insertInbox,
      pulls: pullsId,
      take,
      wait,
      render,
      stream,
      interrupt,
      claimRetype,
      undelivered,
      dropQueue,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, InboxStore.node, Drain.node, Harnesses.node, Spill.node],
})
