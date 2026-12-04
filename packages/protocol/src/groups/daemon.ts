import { LaunchFailed } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { DaemonBusy, DaemonStopping, Forbidden, WrongInstance } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { PingResult } from "../schemas.ts"

export const DaemonGroup = HttpApiGroup.make("server.daemon")
  .add(
    HttpApiEndpoint.get("daemon.ping", "/api/daemon/ping", {
      success: PingResult,
    }).annotateMerge(OpenApi.annotations({ identifier: "daemon.ping", summary: "Ping daemon" })),
  )
  .add(
    HttpApiEndpoint.get("daemon.concurrency", "/api/daemon/concurrency", {
      success: Schema.Struct({
        max: Schema.NullOr(Schema.Number),
        problems: Schema.Array(Schema.String),
        unsupported: Schema.Array(Schema.String),
      }),
    })
      .middleware(ProtocolMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "daemon.concurrency", summary: "Concurrency rules" })),
  )
  .add(
    HttpApiEndpoint.get("daemon.requests", "/api/daemon/requests", {
      success: Schema.Array(
        Schema.Struct({ method: Schema.String, route: Schema.String, status: Schema.Number, count: Schema.Number }),
      ),
    })
      .middleware(ProtocolMiddleware)
      .annotateMerge(
        OpenApi.annotations({ identifier: "daemon.requests", summary: "Requests answered since vibestd started" }),
      ),
  )
  .add(
    HttpApiEndpoint.post("daemon.stop", "/api/daemon/stop", {
      payload: Schema.Struct({ instance: Schema.String }),
      success: Schema.Struct({ instance: Schema.String }),
      error: [Forbidden, WrongInstance, DaemonBusy, DaemonStopping],
    })
      .middleware(CallerMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "daemon.stop", summary: "Stop daemon" })),
  )
  .add(
    HttpApiEndpoint.post("daemon.handoff", "/api/daemon/handoff", {
      payload: Schema.Struct({ instance: Schema.String, command: Schema.Array(Schema.String) }),
      success: Schema.Struct({ instance: Schema.String }),
      error: [Forbidden, WrongInstance, DaemonBusy, DaemonStopping, LaunchFailed],
    })
      .middleware(UserMiddleware)
      .middleware(CallerMiddleware)
      .annotateMerge(OpenApi.annotations({ identifier: "daemon.handoff", summary: "Hand off daemon" })),
  )
  .annotateMerge(OpenApi.annotations({ title: "daemon" }))
