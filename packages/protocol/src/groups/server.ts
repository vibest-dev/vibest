import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { DaemonBusy, DaemonStopping, Forbidden, WrongInstance } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { PingResult } from "../schemas.ts"

export const ServerGroup = HttpApiGroup.make("server.server")
  .add(
    HttpApiEndpoint.get("daemon.ping", "/api/daemon/ping", {
      success: PingResult,
    }).annotateMerge(OpenApi.annotations({ identifier: "daemon.ping", summary: "Ping server" })),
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
      .annotateMerge(OpenApi.annotations({ identifier: "server.concurrency", summary: "Concurrency rules" })),
  )
  .add(
    HttpApiEndpoint.get("server.requests", "/api/server/requests", {
      success: Schema.Array(
        Schema.Struct({ method: Schema.String, route: Schema.String, status: Schema.Number, count: Schema.Number }),
      ),
    })
      .middleware(ProtocolMiddleware)
      .annotateMerge(
        OpenApi.annotations({ identifier: "server.requests", summary: "Requests answered since vibestd started" }),
      ),
  )
  .add(
    HttpApiEndpoint.post("daemon.stop", "/api/daemon/stop", {
      payload: Schema.Struct({ instance: Schema.String }),
      success: Schema.Struct({ instance: Schema.String }),
      error: [Forbidden, WrongInstance, DaemonBusy, DaemonStopping],
    })
      .middleware(CallerMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "daemon.stop", summary: "Stop server" })),
  )
  .annotateMerge(OpenApi.annotations({ title: "server" }))
