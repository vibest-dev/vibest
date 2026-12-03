import { Integrations } from "@vibest/core/integration/integration"
import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const IntegrationHandler = HttpApiBuilder.group(VibestApi, "server.integration", (handlers) =>
  Effect.gen(function* () {
    const { agent, userOnly } = yield* CallerChecks.Service
    const integrations = yield* Integrations.Service

    return handlers
      .handle("integration.list", () =>
        agent("integration.list").pipe(
          Effect.andThen(integrations.list),
          Effect.map((data) => ({ data })),
        ),
      )
      .handle("integration.connectKey", ({ params, payload }) =>
        userOnly("integration.connectKey").pipe(
          Effect.andThen(integrations.connectKey(params.integrationID, payload.key, payload.label)),
        ),
      )
  }),
)
