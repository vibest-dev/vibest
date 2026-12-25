import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Devices } from "../devices.ts"

export const WebHandler = HttpApiBuilder.group(VibestApi, "server.web", (handlers) =>
  Effect.gen(function* () {
    const devices = yield* Devices.Service

    return handlers.handle("web.open", ({ payload }) => Effect.map(devices.openLocal(payload.next), (url) => ({ url })))
  }),
)
