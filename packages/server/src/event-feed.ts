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
import type { ListedMachine } from "@vibest/schema/machine"
import { ProjectEvent } from "@vibest/schema/project-event"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Clock,
  Context,
  Data,
  Deferred,
  Effect,
  Layer,
  Match,
  PubSub,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "effect"

import * as Listing from "./listing.ts"
import { Kind } from "./machine/kind.ts"
import { ListScope } from "./machine/remote.ts"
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

const userForm = (item: EventStream.Item): EventStream.Item => {
  if (item.type === "session.updated") return { ...item, data: { session: addressed(item.data.session) } }

  if (item.type === "server.connected")
    return { ...item, data: { ...item.data, sessions: item.data.sessions.map(addressed) } }

  return item
}

const isFact = (event: BusEvent): event is PublicDurableEvent => "durable" in event && isPublicEventType(event.type)

interface Subscriber {
  readonly queue: Queue.Queue<string, EventDeliveryFailed>
  readonly user: boolean
  queued: number
}

interface Connect {
  readonly subscriber: Subscriber
  readonly machines: ReadonlyArray<ListedMachine>
  readonly ready: Deferred.Deferred<void>
}

type Step = Data.TaggedEnum<{
  Batch: { readonly batch: ReadonlyArray<BusEvent> }
  Connect: { readonly connect: Connect }
}>

const Step = Data.taggedEnum<Step>()

export interface SubscribeInput {
  readonly user: boolean
  readonly machines: ReadonlyArray<ListedMachine>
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
    const { kind: machineKind } = yield* Kind.HostKind
    const subscribers = new Set<Subscriber>()
    const connects = yield* Queue.unbounded<Connect>()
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
          offer(subscriber, subscriber.user ? (user ??= frame(userForm(event))) : (plain ??= frame(event)))
      })

    const publishFact = (event: PublicDurableEvent) =>
      Effect.sync(() => {
        const text = factFrame(event)

        for (const subscriber of subscribers) offer(subscriber, text)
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

    const connected = (machines: ReadonlyArray<ListedMachine>) =>
      Effect.gen(function* () {
        const sessions = yield* listing.watched(yield* listing.listed(ListScope.All(), false, true))

        return yield* item({
          type: "server.connected",
          data: {
            machineKind,
            projects: yield* listing.snapshotProjects(sessions),
            sessions,
            machines,
            harnesses: yield* listing.harnessRows,
          },
        })
      })

    const connect = ({ subscriber, machines, ready }: Connect) =>
      connected(machines).pipe(
        Effect.map((state) => {
          offer(subscriber, frame(subscriber.user ? userForm(state) : state))
          subscribers.add(subscriber)
        }),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logError("The event feed could not read the current state", cause).pipe(
                Effect.andThen(
                  Effect.sync(() => fail(subscriber, "unreadable", "vibestd could not read the current state")),
                ),
              ),
        ),
        Effect.ensuring(Deferred.succeed(ready, undefined)),
      )

    const subscription = yield* bus.subscribe(followed)

    yield* Stream.merge(
      Stream.fromEffectRepeat(PubSub.takeAll(subscription)).pipe(Stream.map((batch) => Step.Batch({ batch }))),
      Stream.fromQueue(connects).pipe(Stream.map((connect) => Step.Connect({ connect }))),
    ).pipe(
      Stream.runForEach(
        Match.valueTags({
          Batch: ({ batch }) => publishBatch(batch),
          Connect: ({ connect: request }) => connect(request),
        }),
      ),
      Effect.forkScoped,
    )

    const subscribe = (input: SubscribeInput) =>
      Effect.gen(function* () {
        const subscriber = yield* Effect.acquireRelease(
          Effect.map(Queue.unbounded<string, EventDeliveryFailed>(), (queue): Subscriber => ({
            queue,
            user: input.user,
            queued: 0,
          })),
          (subscriber) =>
            Effect.sync(() => subscribers.delete(subscriber)).pipe(Effect.andThen(Queue.shutdown(subscriber.queue))),
        )

        const ready = yield* Deferred.make<void>()
        yield* Queue.offer(connects, { subscriber, machines: input.machines, ready })
        yield* Deferred.await(ready)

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
  deps: [Bus.node, Listing.node, Kind.hostKindNode],
})
