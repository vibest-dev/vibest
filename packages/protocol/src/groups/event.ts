import { SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { BooleanFromQuery, NonNegativeIntFromQuery, StoredEvent } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.event").add(
  HttpApiEndpoint.get("event.subscribe", "/api/event", {
    query: Schema.Struct({
      sessionId: Schema.optional(Schema.String),
      after: Schema.optional(NonNegativeIntFromQuery),
      follow: Schema.optional(BooleanFromQuery),
    }),
    success: HttpApiSchema.StreamSse({ data: StoredEvent, keepAlive: "15 seconds" }),
    error: [Forbidden, SessionNotFound],
  })
    .middleware(UserMiddleware)
    .pipe(described("Read the stored event log, of one session or all, and optionally follow it", "user")),
)

export type EventEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const EventGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "event",
      description: "The stored event log of sessions, read or followed as a stream",
    }),
  )
