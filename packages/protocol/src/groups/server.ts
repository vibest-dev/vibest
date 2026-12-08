import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { DaemonBusy, DaemonStopping, Forbidden, WrongInstance } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, RemoteCallsMiddleware } from "../middleware.ts"
import { PingResult } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.server").add(
  HttpApiEndpoint.get("daemon.ping", "/api/daemon/ping", {
    success: PingResult,
  }).pipe(described("Ping server", ["open", "remote"], { codemode: "offered" })),
  HttpApiEndpoint.get("server.concurrency", "/api/server/concurrency", {
    success: Schema.Struct({
      max: Schema.NullOr(Schema.Number),
      problems: Schema.Array(Schema.String),
      unsupported: Schema.Array(Schema.String),
    }),
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .pipe(described("Concurrency rules", "open", { codemode: "offered" })),
  HttpApiEndpoint.get("server.requests", "/api/server/requests", {
    success: Schema.Array(
      Schema.Struct({ method: Schema.String, route: Schema.String, status: Schema.Number, count: Schema.Number }),
    ),
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .pipe(described("Requests answered since vibestd started", "open")),
  HttpApiEndpoint.post("daemon.stop", "/api/daemon/stop", {
    payload: Schema.Struct({ instance: Schema.String }),
    success: Schema.Struct({ instance: Schema.String }),
    error: [Forbidden, WrongInstance, DaemonBusy, DaemonStopping],
  })
    .middleware(CallerMiddleware)
    .pipe(described("Stop server", "cli")),
)

export type ServerEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const ServerGroup = endpoints.annotateMerge(OpenApi.annotations({ title: "server" }))
