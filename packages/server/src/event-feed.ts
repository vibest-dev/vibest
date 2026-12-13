import {
  Bus,
  type BusEvent,
  HarnessChanged,
  ProjectChanged,
  RuntimeReset,
  SessionChanged,
  TerminalExited,
  TerminalSeen,
  TerminalState,
} from "@vibest/core/bus"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { type PublicDurableEvent, PublicEvents, toPublic } from "@vibest/schema/durable-event-manifest"
import { EventStream } from "@vibest/schema/event-stream"
import { Identifier } from "@vibest/schema/identifier"
import { ProjectEvent } from "@vibest/schema/project-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Effect, Layer, PubSub, Queue, Schema, type Scope, Stream } from "effect"

import * as Listing from "./listing.ts"
import { sseFrame } from "./sse.ts"

export * as EventFeed from "./event-feed.ts"

export const SUBSCRIBER_BUDGET = 2 * 1024 * 1024

const followed = [
  SessionChanged,
  ProjectChanged,
  HarnessChanged,
  TerminalState,
  TerminalExited,
  TerminalSeen,
  RuntimeReset,
  ProjectEvent.IssueCreated,
  ProjectEvent.IssueUpdated,
  ...PublicEvents,
] as const

const encodeItem = Schema.encodeUnknownSync(Schema.toCodecJson(EventStream.Item))

export const frame = (item: EventStream.Item) => sseFrame(JSON.stringify(encodeItem(item)))

const factFrame = (event: PublicDurableEvent) =>
  sseFrame(
    JSON.stringify(
      encodeItem({
        eventId: event.id,
        type: event.type,
        createdAt: event.created,
        durable: event.durable,
        data: event.data,
      }),
    ),
  )

const factOf = (event: BusEvent) => ("durable" in event ? toPublic(event) : undefined)

const aggregateOf: ReadonlyMap<string, string> = new Map(
  PublicEvents.map((definition) => [definition.type, definition.durable.aggregate]),
)

interface Subscriber {
  readonly queue: Queue.Queue<string, EventDeliveryFailed>
  readonly types: ReadonlySet<string> | undefined
  readonly project: string | undefined
  readonly present: boolean
  queued: number
}

const selected = (subscriber: Subscriber, type: string) => subscriber.types === undefined || subscriber.types.has(type)

export interface SubscribeInput {
  readonly types?: ReadonlyArray<string> | undefined
  readonly project?: string | undefined
  readonly present?: boolean | undefined
}

export interface Interface {
  readonly subscribe: (
    input: SubscribeInput,
  ) => Effect.Effect<Stream.Stream<string, EventDeliveryFailed>, never, Scope.Scope>
  readonly item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>
}

export class Service extends Context.Service<Service, Interface>()("vibest/EventFeed") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const listing = yield* Listing.Service
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    const subscribers = new Set<Subscriber>()
    const ids = Identifier.make()

    const item = (change: EventStream.Change) =>
      Effect.map(Clock.currentTimeMillis, (createdAt) =>
        EventStream.stamped(change, `evt_${ids.ascending(createdAt)}`, createdAt),
      )

    const fail = (subscriber: Subscriber, reason: EventDeliveryFailed["reason"], message: string) => {
      subscribers.delete(subscriber)
      Queue.failCauseUnsafe(subscriber.queue, Cause.fail(new EventDeliveryFailed({ reason, message })))
    }

    const offer = (subscriber: Subscriber, text: string) => {
      if (subscriber.queued + text.length > SUBSCRIBER_BUDGET)
        return fail(subscriber, "lagged", "This reader fell 2 MiB of events behind")
      subscriber.queued += text.length
      Queue.offerUnsafe(subscriber.queue, text)
    }

    const ofSession = (sessionId: string) => Effect.map(sessionStore.projectOfSession(sessionId), (p) => p ?? "")

    const projectOfItem = (row: EventStream.Item): Effect.Effect<string | null> => {
      switch (row.type) {
        case "project.updated":
          return Effect.succeed(row.data.project.projectId)
        case "project.removed":
        case "session.removed":
          return Effect.succeed(row.data.projectId)
        case "session.updated":
          return Effect.succeed(row.data.session.projectId)
        case "session.status":
          return ofSession(row.data.status.sessionId)
        case "issue.updated":
          return Effect.succeed(row.data.issue.projectId)
        default:
          return Effect.succeed(null)
      }
    }

    const projectOfFact = (event: PublicDurableEvent): Effect.Effect<string | null> => {
      switch (aggregateOf.get(event.type)) {
        case "projectId":
          return Effect.succeed(event.durable.aggregateId)
        case "sessionId":
          return ofSession(event.durable.aggregateId)
        default:
          return Effect.succeed(null)
      }
    }

    const presented = (row: EventStream.Item) =>
      row.type !== "session.updated"
        ? Effect.succeed(row)
        : sessions
            .present([row.data.session])
            .pipe(Effect.map((shown) => EventStream.withSession(row, shown[0] ?? row.data.session)))

    const deliver = (type: string, row: EventStream.Item, project: Effect.Effect<string | null>) =>
      Effect.gen(function* () {
        const receivers = Array.from(subscribers).filter((subscriber) => selected(subscriber, type))
        const owner = receivers.some((subscriber) => subscriber.project !== undefined) ? yield* project : null
        const named = receivers.some((subscriber) => subscriber.present) ? yield* presented(row) : row

        for (const subscriber of receivers)
          if (subscriber.project === undefined || owner === null || owner === subscriber.project)
            offer(subscriber, frame(subscriber.present ? named : row))
      })

    const publish = (row: EventStream.Item) => deliver(row.type, row, projectOfItem(row))

    const publishFact = (event: PublicDurableEvent) =>
      Effect.gen(function* () {
        const receivers = Array.from(subscribers).filter((subscriber) => selected(subscriber, event.type))

        const owner = receivers.some((subscriber) => subscriber.project !== undefined)
          ? yield* projectOfFact(event)
          : null

        const text = factFrame(event)

        for (const subscriber of receivers)
          if (subscriber.project === undefined || owner === null || owner === subscriber.project)
            offer(subscriber, text)
      })

    const failAll = (message: string) =>
      Effect.sync(() => {
        for (const subscriber of Array.from(subscribers)) fail(subscriber, "unreadable", message)
      })

    const publishBatch = (batch: ReadonlyArray<BusEvent>) =>
      Effect.suspend(() =>
        subscribers.size === 0
          ? Effect.void
          : listing.watchDeltas(batch).pipe(
              Effect.flatMap((changes) => Effect.forEach(changes, item)),
              Effect.tap(() =>
                Effect.forEach(
                  batch.flatMap((event) => factOf(event) ?? []),
                  publishFact,
                  { discard: true },
                ),
              ),
              Effect.flatMap((rows) => Effect.forEach(rows, publish, { discard: true })),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.failCause(cause)
                  : Effect.logError("The event feed could not read a change", cause).pipe(
                      Effect.andThen(failAll("vibestd could not read a change")),
                    ),
              ),
            ),
      )

    const subscription = yield* bus.subscribe(followed)

    yield* Stream.fromEffectRepeat(PubSub.takeAll(subscription)).pipe(
      Stream.runForEach(publishBatch),
      Effect.forkScoped,
    )

    const subscribe = (input: SubscribeInput) =>
      Effect.gen(function* () {
        const subscriber = yield* Effect.acquireRelease(
          Effect.map(Queue.unbounded<string, EventDeliveryFailed>(), (queue): Subscriber => ({
            queue,
            types: input.types === undefined || input.types.length === 0 ? undefined : new Set(input.types),
            project: input.project,
            present: input.present !== false,
            queued: 0,
          })),
          (subscriber) =>
            Effect.sync(() => subscribers.delete(subscriber)).pipe(Effect.andThen(Queue.shutdown(subscriber.queue))),
        )

        const now = yield* Clock.currentTimeMillis
        const connected = yield* item({ type: "server.connected", data: { stream: ids.ascending(now) } })

        yield* Effect.sync(() => {
          offer(subscriber, frame(connected))
          subscribers.add(subscriber)
        })

        return Stream.fromQueue(subscriber.queue).pipe(
          Stream.tap((text) => Effect.sync(() => (subscriber.queued -= text.length))),
        )
      })

    return Service.of({ subscribe, item })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, Listing.node, Session.node, SessionStore.node],
})
