import { EnvironmentIncompatible, EnvironmentNotFound, EnvironmentUnavailable } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { Option, Schema, Stream } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { EventDeliveryFailed, Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const ERRORS = [
  Forbidden,
  EventDeliveryFailed,
  EnvironmentNotFound,
  EnvironmentUnavailable,
  EnvironmentIncompatible,
] as const

const endpoints = HttpApiGroup.make("server.event").add(
  HttpApiEndpoint.get("event.subscribe", "/api/event", {
    query: EventStream.SubscribeQuery,
    success: HttpApiSchema.StreamSse({ data: EventStream.Item, error: EventDeliveryFailed, keepAlive: "15 seconds" }),
    error: ERRORS,
  }).pipe(
    described("Subscribe to events", "agent", {
      description:
        "One live stream of every public event. Every event names its source in the top-level environmentId. The first event, server.connected, carries only this stream's id in data; then project, session, environment, harness, issue, attention and automation rows (*.updated, *.removed) and the public stored facts arrive as they commit. A client reads the current state from the list endpoints after server.connected, keeps the events that arrive while a read is in flight and applies them after its answer, in order, and skips an event type it does not know. Each connected environment's events follow, starting with its own server.connected, the signal to read that environment's lists. An agent session's stream carries its own project's rows and facts only, beside the environment and harness rows, and no other environment's events. Volatile: a reader that falls behind is failed with EventDeliveryFailed and nothing is replayed; subscribe again and read again.",
    }),
  ),
)

export type EventEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const EventGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "event",
      description: "The live event stream: rows and facts as they happen",
    }),
  )

export const EventReaderGroup = HttpApiGroup.make("server.event")
  .add(
    HttpApiEndpoint.get("event.subscribe", "/api/event", {
      query: EventStream.SubscribeQuery,
      success: HttpApiSchema.StreamSse({ data: EventStream.Unread, error: EventDeliveryFailed }),
      error: ERRORS,
    }),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)

const decodeItem = Schema.decodeUnknownOption(Schema.toCodecJson(EventStream.Item))

export const knownEvents = <E, R>(events: Stream.Stream<Schema.Json, E, R>): Stream.Stream<EventStream.Item, E, R> =>
  events.pipe(
    Stream.map((item) => decodeItem(item)),
    Stream.filter(Option.isSome),
    Stream.map((item) => item.value),
  )
