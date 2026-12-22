import { EnvironmentUpgradeFailed } from "@vibest/schema/environment"
import { Server } from "@vibest/schema/server"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ServerBusy, ServerStopping, Forbidden, WrongInstance } from "../errors.ts"
import {
  DefectMiddleware,
  ProtocolMiddleware,
  RemoteCallsMiddleware,
  SchemaErrorMiddleware,
  StableCallerMiddleware,
  StableSchemaErrorMiddleware,
} from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.server").add(
  HttpApiEndpoint.get("server.ping", "/api/server/ping", {
    success: Server.Info,
  })
    .middleware(StableSchemaErrorMiddleware)
    .pipe(described("Ping server", ["open", "remote"], { codemode: "offered", here: "process" })),
  HttpApiEndpoint.get("experimental.server.concurrency", "/api/experimental/server/concurrency", {
    success: Server.Concurrency,
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .middleware(DefectMiddleware)
    .middleware(SchemaErrorMiddleware)
    .pipe(
      described("How many sessions may run at once, and problems in the concurrency rules", "open", {
        codemode: "offered",
      }),
    ),
  HttpApiEndpoint.get("experimental.server.requests", "/api/experimental/server/requests", {
    success: Page("RequestCountPage", Server.RequestCount),
  })
    .middleware(ProtocolMiddleware)
    .middleware(RemoteCallsMiddleware)
    .middleware(DefectMiddleware)
    .middleware(SchemaErrorMiddleware)
    .pipe(described("Requests answered since vibestd started", "open")),
  HttpApiEndpoint.post("server.stop", "/api/server/stop", {
    payload: Server.StopInput,
    success: Server.Stopped,
    error: [Forbidden, WrongInstance, ServerBusy, ServerStopping],
  })
    .middleware(StableCallerMiddleware)
    .middleware(StableSchemaErrorMiddleware)
    .pipe(described("Stop server", "cli", { here: "process" })),
  HttpApiEndpoint.post("server.upgrade", "/api/server/upgrade", {
    payload: Server.UpgradeInput,
    success: Server.Upgraded,
    error: [Forbidden, EnvironmentUpgradeFailed],
  })
    .middleware(StableCallerMiddleware)
    .middleware(StableSchemaErrorMiddleware)
    .pipe(
      described("Upgrade this vibest to the calling environment's version", "remote", {
        here: "process",
        description:
          "The connection ends when vibestd is replaced, so a caller that loses it reads server.ping until vibestd is back.",
      }),
    ),
)

export type ServerEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const ServerGroup = endpoints.annotateMerge(
  OpenApi.annotations({
    title: "server",
    description: "vibestd itself: ping, concurrency limit, recent requests, stop, upgrade",
  }),
)
