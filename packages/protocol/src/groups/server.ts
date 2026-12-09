import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ServerBusy, ServerStopping, Forbidden, WrongInstance } from "../errors.ts"
import { DefectMiddleware, ProtocolMiddleware, RemoteCallsMiddleware, StableCallerMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"
import { PingResult } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.server").add(
  HttpApiEndpoint.get("server.ping", "/api/server/ping", {
    success: PingResult,
  }).pipe(described("Ping server", ["open", "remote"], { codemode: "offered", here: "process" })),
  HttpApiEndpoint.get("server.concurrency", "/api/server/concurrency", {
    success: Schema.Struct({
      max: Schema.NullOr(Schema.Number),
      problems: Schema.Array(Schema.String),
      unsupported: Schema.Array(Schema.String),
    }),
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .middleware(DefectMiddleware)
    .pipe(
      described("How many sessions may run at once, and problems in the concurrency rules", "open", {
        codemode: "offered",
      }),
    ),
  HttpApiEndpoint.get("server.requests", "/api/server/requests", {
    success: Page(
      "RequestCountPage",
      Schema.Struct({ method: Schema.String, route: Schema.String, status: Schema.Number, count: Schema.Number }),
    ),
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .middleware(DefectMiddleware)
    .pipe(described("Requests answered since vibestd started", "open")),
  HttpApiEndpoint.post("server.stop", "/api/server/stop", {
    payload: Schema.Struct({ instance: Schema.String }),
    success: Schema.Struct({ instance: Schema.String }),
    error: [Forbidden, WrongInstance, ServerBusy, ServerStopping],
  })
    .middleware(StableCallerMiddleware)
    .pipe(described("Stop server", "cli", { here: "process" })),
)

export type ServerEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const ServerGroup = endpoints.annotateMerge(
  OpenApi.annotations({
    title: "server",
    description: "vibestd itself: ping, concurrency limit, recent requests, stop",
  }),
)
