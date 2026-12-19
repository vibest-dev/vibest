import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { WebLogin } from "../web-login.ts"

export const WebHandler = HttpApiBuilder.group(VibestApi, "server.web", (handlers) =>
  Effect.gen(function* () {
    const login = yield* WebLogin.Service

    return handlers.handle("web.open", ({ payload }) =>
      Effect.gen(function* () {
        const caller = yield* Caller

        if (!Predicate.isTagged(caller, "Cli") && !Predicate.isTagged(caller, "Tcp"))
          return yield* new Forbidden({
            method: "web.open",
            message:
              "web.open signs a browser in as the user, so only the user may ask for it: to show the person a page, open an attention item",
          })

        return { url: yield* login.open(payload.next) }
      }),
    )
  }),
)
