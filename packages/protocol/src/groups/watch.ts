import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden, WatchLagged } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { WatchEvent } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.watch").add(
  HttpApiEndpoint.get("watch.subscribe", "/api/watch", {
    success: HttpApiSchema.StreamSse({ data: WatchEvent, error: WatchLagged, keepAlive: "15 seconds" }),
    error: [Forbidden, WatchLagged],
  }).pipe(described("Subscribe to live watch stream", ["user", "remote"])),
)

export type WatchEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WatchGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "watch" }))
