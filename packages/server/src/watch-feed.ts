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
import { WatchLagged } from "@vibest/protocol/errors"
import { WatchEvent, type WatchSession } from "@vibest/protocol/schemas"
import { address } from "@vibest/schema/id"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Data, Deferred, Effect, Layer, Match, PubSub, Queue, Schema, type Scope, Stream } from "effect"

import * as Listing from "./listing.ts"
import { Kind } from "./machine/kind.ts"
import { ListScope } from "./machine/remote.ts"
import { sseFrame } from "./sse.ts"

export * as WatchFeed from "./watch-feed.ts"

export const SUBSCRIBER_BUDGET = 2 * 1024 * 1024

export const WATCH_BACKLOG = 10_000

const watched = [
  SessionChanged,
  ProjectChanged,
  HarnessChanged,
  TerminalState,
  TerminalExited,
  TerminalSeen,
  RuntimeReset,
] as const

type Snapshot = Extract<WatchEvent, { readonly type: "snapshot" }>

const encodeEvent = Schema.encodeSync(Schema.toCodecJson(WatchEvent))

export const frame = (event: WatchEvent) => sseFrame(JSON.stringify(encodeEvent(event)))

export const addressed = (session: WatchSession): WatchSession => ({
  ...session,
  to: session.to.map((ref) =>
    ref.machine === undefined ? ref : { ...ref, sessionId: address(ref.machine, ref.sessionId) },
  ),
})

const userForm = (event: WatchEvent): WatchEvent =>
  event.type === "session.updated" ? { ...event, session: addressed(event.session) } : event

export const watchFanout = () => {
  const watchers = new Set<Queue.Queue<WatchEvent, WatchLagged>>()

  const publish = (event: WatchEvent) =>
    Effect.sync(() => {
      for (const watcher of watchers) {
        if (Queue.offerUnsafe(watcher, event)) continue
        watchers.delete(watcher)
        Queue.failCauseUnsafe(
          watcher,
          Cause.fail(
            new WatchLagged({
              message: `Watch fell ${WATCH_BACKLOG} events behind; reconnect for a new Snapshot`,
            }),
          ),
        )
      }
    })

  const subscribe = Effect.acquireRelease(
    Queue.dropping<WatchEvent, WatchLagged>(WATCH_BACKLOG).pipe(
      Effect.tap((queue) => Effect.sync(() => watchers.add(queue))),
    ),
    (queue) => Effect.sync(() => watchers.delete(queue)).pipe(Effect.andThen(Queue.shutdown(queue))),
  ).pipe(Effect.map(Stream.fromQueue))

  return { publish, subscribe }
}

interface Subscriber {
  readonly queue: Queue.Queue<string, WatchLagged>
  readonly user: boolean
  queued: number
}

interface Connect {
  readonly subscriber: Subscriber
  readonly extend: (snapshot: Snapshot) => Snapshot
  readonly ready: Deferred.Deferred<void>
}

type Step = Data.TaggedEnum<{
  Batch: { readonly batch: ReadonlyArray<BusEvent> }
  Connect: { readonly connect: Connect }
}>

const Step = Data.taggedEnum<Step>()

export interface SubscribeInput {
  readonly user: boolean
  readonly extend?: (snapshot: Snapshot) => Snapshot
}

export interface Interface {
  readonly subscribe: (input: SubscribeInput) => Effect.Effect<Stream.Stream<string, WatchLagged>, never, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("vibest/WatchFeed") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const listing = yield* Listing.Service
    const { kind: machineKind } = yield* Kind.HostKind
    const subscribers = new Set<Subscriber>()
    const connects = yield* Queue.unbounded<Connect>()

    const fail = (subscriber: Subscriber, message: string) => {
      subscribers.delete(subscriber)
      Queue.failCauseUnsafe(subscriber.queue, Cause.fail(new WatchLagged({ message })))
    }

    const offer = (subscriber: Subscriber, text: string) => {
      if (subscriber.queued + text.length > SUBSCRIBER_BUDGET)
        return fail(subscriber, "Watch fell 2 MiB behind; reconnect for a new Snapshot")
      subscriber.queued += text.length
      Queue.offerUnsafe(subscriber.queue, text)
    }

    const publish = (event: WatchEvent) =>
      Effect.sync(() => {
        let plain: string | undefined
        let user: string | undefined

        for (const subscriber of subscribers)
          offer(subscriber, subscriber.user ? (user ??= frame(userForm(event))) : (plain ??= frame(event)))
      })

    const failAll = (message: string) =>
      Effect.sync(() => {
        for (const subscriber of Array.from(subscribers)) fail(subscriber, message)
      })

    const publishBatch = (batch: ReadonlyArray<BusEvent>) =>
      Effect.suspend(() =>
        subscribers.size === 0
          ? Effect.void
          : listing.watchDeltas(batch).pipe(
              Effect.flatMap(Effect.forEach(publish, { discard: true })),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.failCause(cause)
                  : Effect.logError("Watch could not read a change", cause).pipe(
                      Effect.andThen(failAll("Watch could not read a change; reconnect for a new Snapshot")),
                    ),
              ),
            ),
      )

    const snapshot = Effect.gen(function* () {
      const sessions = yield* listing.watched(yield* listing.listed(ListScope.All(), false, true))

      const state: Snapshot = {
        type: "snapshot",
        projects: yield* listing.snapshotProjects(sessions),
        sessions,
        machines: [],
        machineKind,
      }

      return state
    })

    const connect = ({ subscriber, extend, ready }: Connect) =>
      snapshot.pipe(
        Effect.map((state) => {
          offer(
            subscriber,
            frame(extend(subscriber.user ? { ...state, sessions: state.sessions.map(addressed) } : state)),
          )
          subscribers.add(subscriber)
        }),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logError("Watch could not read its Snapshot", cause).pipe(
                Effect.andThen(Effect.sync(() => fail(subscriber, "Watch could not read its Snapshot; reconnect"))),
              ),
        ),
        Effect.ensuring(Deferred.succeed(ready, undefined)),
      )

    const subscription = yield* bus.subscribe(watched)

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
          Effect.map(Queue.unbounded<string, WatchLagged>(), (queue): Subscriber => ({
            queue,
            user: input.user,
            queued: 0,
          })),
          (subscriber) =>
            Effect.sync(() => subscribers.delete(subscriber)).pipe(Effect.andThen(Queue.shutdown(subscriber.queue))),
        )

        const ready = yield* Deferred.make<void>()
        yield* Queue.offer(connects, { subscriber, extend: input.extend ?? ((s) => s), ready })
        yield* Deferred.await(ready)

        return Stream.fromQueue(subscriber.queue).pipe(
          Stream.tap((text) => Effect.sync(() => (subscriber.queued -= text.length))),
        )
      })

    return Service.of({ subscribe })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, Listing.node, Kind.hostKindNode],
})
