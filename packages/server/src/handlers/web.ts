import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { WebLogin } from "../web-login.ts"

export const WebHandler = HttpApiBuilder.group(VibestApi, "server.web", (handlers) =>
  Effect.gen(function* () {
    const login = yield* WebLogin.Service

    return handlers.handle("web.open", ({ payload }) =>
      Effect.gen(function* () {
        if (yield* WebLogin.FromDevice)
          return yield* new Forbidden({
            method: "web.open",
            message: "the web UI opens only on the computer it runs on: run vibest web there",
          })

        return { url: yield* login.open(payload.next) }
      }),
    )
  }),
)
