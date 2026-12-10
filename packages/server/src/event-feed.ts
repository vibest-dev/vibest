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
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { EventStream } from "@vibest/protocol/event-stream"
import type { WatchSession } from "@vibest/protocol/schemas"
import { isPublicEventType, type PublicDurableEvent, PublicEvents } from "@vibest/schema/durable-event-manifest"
import { address } from "@vibest/schema/id"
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

export const addressed = (session: WatchSession): WatchSession => ({
  ...session,
  to: session.to.map((ref) =>
    ref.machine === undefined ? ref : { ...ref, sessionId: address(ref.machine, ref.sessionId) },
  ),
})

const userForm = (item: EventStream.Item): EventStream.Item =>
  item.type === "session.updated" ? { ...item, data: { session: addressed(item.data.session) } } : item

const isFact = (event: BusEvent): event is PublicDurableEvent => "durable" in event && isPublicEventType(event.type)

interface Subscriber {
  readonly queue: Queue.Queue<string, EventDeliveryFailed>
  readonly user: boolean
  readonly types: ReadonlySet<string> | undefined
  queued: number
}

const selected = (subscriber: Subscriber, type: string) => subscriber.types === undefined || subscriber.types.has(type)

export interface SubscribeInput {
  readonly user: boolean
  readonly types?: ReadonlyArray<string> | undefined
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
    const subscribers = new Set<Subscriber>()
    const ids = Identifier.make()

    const item = (change: EventStream.Change) =>
      Effect.map(Clock.currentTimeMillis, (createdAt): EventStream.Item => ({
        ...change,
        eventId: `evt_${ids.ascending(createdAt)}`,
        createdAt,
      }))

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

    const publish = (event: EventStream.Item) =>
      Effect.sync(() => {
        let plain: string | undefined
        let user: string | undefined

        for (const subscriber of subscribers)
          if (selected(subscriber, event.type))
            offer(subscriber, subscriber.user ? (user ??= frame(userForm(event))) : (plain ??= frame(event)))
      })

    const publishFact = (event: PublicDurableEvent) =>
      Effect.sync(() => {
        const text = factFrame(event)

        for (const subscriber of subscribers) if (selected(subscriber, event.type)) offer(subscriber, text)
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
              Effect.tap(() => Effect.forEach(batch.filter(isFact), publishFact, { discard: true })),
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
            user: input.user,
            types: input.types === undefined || input.types.length === 0 ? undefined : new Set(input.types),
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
  deps: [Bus.node, Listing.node],
})
