import { Provider } from "@vibest/core/provider/provider"
import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const IntegrationHandler = HttpApiBuilder.group(VibestApi, "server.integration", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const provider = yield* Provider.Service

    return handlers
      .handle("integration.list", () =>
        userOnly("integration.list").pipe(
          Effect.andThen(provider.integrations),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("integration.connectKey", ({ params, payload }) =>
        userOnly("integration.connectKey").pipe(
          Effect.andThen(provider.connectKey(params.integrationID, payload.key, payload.label)),
        ),
      )
  }),
)
