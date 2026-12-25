import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { WebLogin } from "../web-login.ts"

export const WebHandler = HttpApiBuilder.group(VibestApi, "server.web", (handlers) =>
  Effect.gen(function* () {
    const login = yield* WebLogin.Service

    return handlers.handle("web.open", ({ payload }) => Effect.map(login.open(payload.next), (url) => ({ url })))
  }),
)
