import {
  Bus,
  type BusEvent,
  AutomationChanged,
  HarnessChanged,
  ProjectChanged,
  RuntimeChanged,
  SessionChanged,
  SessionGitChanged,
  SessionReported,
} from "@vibest/core/bus"
import { PlatformNode } from "@vibest/core/effect/platform"
import { identifierSequence } from "@vibest/core/identifier"
import { Identity } from "@vibest/core/identity"
import { RunCoordinator } from "@vibest/core/session/run-coordinator"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { SessionWriting } from "@vibest/core/session/writing"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { type PublicDurableEvent, PublicEvents, toPublic } from "@vibest/schema/durable-event-manifest"
import { EventStream } from "@vibest/schema/event-stream"
import { Form } from "@vibest/schema/form"
import { Permission } from "@vibest/schema/permission"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Clock, Context, Effect, Layer, PubSub, Queue, Schema, type Scope, Stream } from "effect"
import { Digest } from "effect/crypto"

import * as Listing from "./listing.ts"
import { sseFrame } from "./sse.ts"

export * as EventFeed from "./event-feed.ts"

export const SUBSCRIBER_BUDGET = 2 * 1024 * 1024

const followed = [
  SessionChanged,
  SessionGitChanged,
  SessionReported,
  ProjectChanged,
  HarnessChanged,
  RuntimeChanged,
  ...EventStream.ConversationEvents,
  ProjectEvent.IssueCreated,
  ProjectEvent.IssueUpdated,
  ProjectEvent.AttentionOpened,
  ProjectEvent.AttentionUpdated,
  ProjectEvent.AttentionResolved,
  AutomationChanged,
  ...PublicEvents,
] as const

const encodeItem = Schema.encodeUnknownSync(Schema.toCodecJson(EventStream.Item))

export const frame = (item: EventStream.Item) => sseFrame(JSON.stringify(encodeItem(item)))

const factOf = (event: BusEvent) => ("durable" in event ? toPublic(event) : undefined)

const aggregateOf: ReadonlyMap<string, string> = new Map(
  PublicEvents.map((definition) => [definition.type, definition.durable.aggregate]),
)

interface Subscriber {
  readonly queue: Queue.Queue<string, EventDeliveryFailed>
  readonly types: ReadonlySet<string> | undefined
  readonly project: string | undefined
  readonly sessionId: string | undefined
  readonly relayed: boolean
  readonly lastRows: Map<string, string>
  queued: number
}

const SESSION_ROWS: ReadonlyArray<string> = [Session.Event.Updated.type, Session.Event.Status.type]

const sessionRowKey = (type: string, sessionId: string) => `${type} ${sessionId}`

const PERSONS: ReadonlySet<string> = new Set([
  Permission.Event.Asked.type,
  Form.Event.Created.type,
  Form.Event.Replied.type,
])

const WRITING = [
  Session.Event.TextStarted.type,
  Session.Event.TextDelta.type,
  Session.Event.TextEnded.type,
  Session.Event.ReasoningStarted.type,
  Session.Event.ReasoningEnded.type,
]

const selected = (subscriber: Subscriber, type: string) => subscriber.types === undefined || subscriber.types.has(type)

const receives = (subscriber: Subscriber, item: EventStream.Item) =>
  selected(subscriber, item.type) &&
  (subscriber.project === undefined || !PERSONS.has(item.type)) &&
  (subscriber.sessionId === undefined || subscriber.sessionId === EventStream.sessionOf(item))

export interface SubscribeInput {
  readonly types?: ReadonlyArray<string> | undefined
  readonly project?: string | undefined
  readonly sessionId?: Session.Id | undefined
  readonly relayed?: boolean
}

export interface Interface {
  readonly subscribe: (
    input: SubscribeInput,
  ) => Effect.Effect<Stream.Stream<string, EventDeliveryFailed>, never, Scope.Scope>
  readonly item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/server/EventFeed") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const self = yield* Identity.Service
    const listing = yield* Listing.Service
    const sessionStore = yield* SessionStore.Service
    const writing = yield* SessionWriting.Service
    const transcript = yield* Transcript.Service
    const digest = yield* Digest.Digest
    const subscribers = new Set<Subscriber>()
    const nextId = yield* identifierSequence("ascending")

    const item = Effect.fn("EventFeed.item")(function* (change: EventStream.Change) {
      const createdAt = yield* Clock.currentTimeMillis

      return EventStream.stamped(change, `evt_${yield* nextId(createdAt)}`, createdAt, self.id)
    })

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
      if (EventStream.isConversation(row)) return ofSession(row.data.sessionId)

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
        case "attention.updated":
          return Effect.succeed(row.data.attention.projectId)
        case "automation.updated":
          return Effect.succeed(row.data.automation.projectId)
        case "automation.removed":
          return Effect.succeed(row.data.projectId)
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

    const sessionRow = (row: EventStream.Item) => {
      const sessionId = SESSION_ROWS.includes(row.type) ? EventStream.sessionOf(row) : undefined

      return sessionId === undefined
        ? Effect.succeed(undefined)
        : digest
            .digestHex(Digest.sha256, new TextEncoder().encode(JSON.stringify(row.data)))
            .pipe(Effect.map((content) => ({ key: sessionRowKey(row.type, sessionId), content })))
    }

    const forgetSession = (sessionId: string) => {
      for (const { lastRows } of subscribers)
        for (const type of SESSION_ROWS) lastRows.delete(sessionRowKey(type, sessionId))
    }

    const deliver = (row: EventStream.Item, project: Effect.Effect<string | null>) =>
      Effect.gen(function* () {
        if (row.type === "session.removed") forgetSession(row.data.sessionId)
        const receivers = Array.from(subscribers).filter((subscriber) => receives(subscriber, row))

        if (receivers.length === 0) return
        const owner = receivers.some((subscriber) => subscriber.project !== undefined) ? yield* project : null
        const current = yield* sessionRow(row)

        const uninformed = receivers.filter(
          (subscriber) =>
            (subscriber.project === undefined || owner === null || owner === subscriber.project) &&
            (current === undefined ||
              (subscriber.relayed && row.type === "session.updated") ||
              subscriber.lastRows.get(current.key) !== current.content),
        )

        if (uninformed.length === 0) return
        const text = frame(row)

        for (const subscriber of uninformed) {
          if (current !== undefined) subscriber.lastRows.set(current.key, current.content)
          offer(subscriber, text)
        }
      })

    const publish = (row: EventStream.Item) => deliver(row, projectOfItem(row))

    const publishFact = (event: PublicDurableEvent) => deliver(EventStream.fact(event, self.id), projectOfFact(event))

    const failAll = (message: string) =>
      Effect.sync(() => {
        for (const subscriber of Array.from(subscribers)) fail(subscriber, "unreadable", message)
      })

    const orFailAll = <E>(read: Effect.Effect<void, E>) =>
      read.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logError("The event feed could not read a change", cause).pipe(
                Effect.andThen(failAll("vibestd could not read a change")),
              ),
        ),
      )

    const publishRows = (changes: ReadonlyArray<EventStream.Change>) =>
      Effect.forEach(changes, (change) => Effect.flatMap(item(change), publish), { discard: true })

    const wanted = (types: ReadonlyArray<string>) =>
      Array.from(subscribers).some((subscriber) => types.some((type) => selected(subscriber, type)))

    const slowReads = yield* RunCoordinator.make<string, Listing.SlowRead>({
      drain: (_, { types, read }) => (wanted(types) ? orFailAll(Effect.flatMap(read, publishRows)) : Effect.void),
      merge: (_, next) => next,
    })

    const publishBatch = (batch: ReadonlyArray<BusEvent>) =>
      Effect.gen(function* () {
        if (subscribers.size === 0) return

        yield* Effect.forEach(
          batch.flatMap((event) => factOf(event) ?? []),
          publishFact,
          { discard: true },
        )

        const { rows, slow } = yield* listing.watchDeltas(
          batch.filter((event) => event.type !== "runtime.changed" || event.data.environmentId === self.id),
        )

        yield* publishRows(rows)
        yield* Effect.forEach(slow, ([id, read]) => slowReads.wake(id, read), { discard: true })
      }).pipe(orFailAll)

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
            sessionId: input.sessionId,
            relayed: input.relayed ?? false,
            lastRows: new Map(),
            queued: 0,
          })),
          (subscriber) =>
            Effect.sync(() => subscribers.delete(subscriber)).pipe(Effect.andThen(Queue.shutdown(subscriber.queue))),
        )

        const now = yield* Clock.currentTimeMillis
        const connected = yield* item({ type: "server.connected", data: { stream: yield* nextId(now) } })

        yield* Effect.sync(() => {
          offer(subscriber, frame(connected))
          subscribers.add(subscriber)
        })

        if (input.sessionId !== undefined && input.project === undefined)
          yield* Stream.merge(
            WRITING.some((type) => selected(subscriber, type)) ? writing.watch(input.sessionId) : Stream.empty,
            selected(subscriber, Session.Event.MessageUpdated.type) ? transcript.watch(input.sessionId) : Stream.empty,
          ).pipe(
            Stream.filter(({ type }) => selected(subscriber, type)),
            Stream.mapEffect(item),
            Stream.runForEach((row) => Effect.sync(() => offer(subscriber, frame(row)))),
            Effect.forkScoped,
          )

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
  deps: [
    Bus.node,
    Identity.node,
    Listing.node,
    SessionStore.node,
    SessionWriting.node,
    Transcript.node,
    PlatformNode.digest,
    PlatformNode.secureRandom,
  ],
})
