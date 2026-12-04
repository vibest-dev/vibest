import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { DaemonBusy, DaemonStopping, Forbidden, WrongInstance } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { PingResult } from "../schemas.ts"

export const ServerGroup = HttpApiGroup.make("server.server")
  .add(
    HttpApiEndpoint.get("daemon.ping", "/api/daemon/ping", {
      success: PingResult,
    }).pipe(described("Ping server")),
  )
  .add(
    HttpApiEndpoint.get("server.concurrency", "/api/server/concurrency", {
      success: Schema.Struct({
        max: Schema.NullOr(Schema.Number),
        problems: Schema.Array(Schema.String),
        unsupported: Schema.Array(Schema.String),
      }),
    })
      .middleware(ProtocolMiddleware)
      .pipe(described("Concurrency rules")),
  )
  .add(
    HttpApiEndpoint.post("daemon.stop", "/api/daemon/stop", {
      payload: Schema.Struct({ instance: Schema.String }),
      success: Schema.Struct({ instance: Schema.String }),
      error: [Forbidden, WrongInstance, DaemonBusy, DaemonStopping],
    })
      .middleware(CallerMiddleware)
      .pipe(described("Stop server")),
  )
  .annotateMerge(OpenApi.annotations({ title: "server" }))
