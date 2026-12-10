import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { EventDeliveryFailed, Forbidden } from "../errors.ts"
import { EventStream } from "../event-stream.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.event").add(
  HttpApiEndpoint.get("event.subscribe", "/api/event", {
    success: HttpApiSchema.StreamSse({ data: EventStream.Item, error: EventDeliveryFailed, keepAlive: "15 seconds" }),
    error: [Forbidden, EventDeliveryFailed],
  }).pipe(
    described("Subscribe to events", "user", {
      description:
        "One live stream of every public event. The first event, server.connected, carries the current projects, sessions, machines and harnesses; then project, session, machine, harness and issue rows (*.updated, *.removed) keep that state current, and the public stored facts arrive as they commit. State comes from server.connected and the rows only; facts are for reacting and feeds, never folded into state. Each connected machine's events follow with machine set, starting with its own server.connected. Volatile: a reader that falls behind is failed with EventDeliveryFailed and nothing is replayed; subscribe again.",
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
      description: "The live event stream: current state first, then rows and facts as they happen",
    }),
  )
