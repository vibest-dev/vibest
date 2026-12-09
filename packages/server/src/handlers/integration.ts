import { Integrations } from "@vibest/core/integration/integration"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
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
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("integration.connectKey", ({ params, payload }) =>
        userOnly("integration.connectKey").pipe(
          Effect.andThen(integrations.connectKey(params.integrationID, payload.key, payload.label)),
        ),
      )
      .handle("integration.oauthConnect", ({ params }) =>
        userOnly("integration.oauthConnect").pipe(Effect.andThen(integrations.oauth.connect(params.integrationID))),
      )
      .handle("integration.oauthStatus", ({ params }) =>
        userOnly("integration.oauthStatus").pipe(Effect.andThen(integrations.oauth.status(params))),
      )
      .handle("integration.oauthComplete", ({ params, payload }) =>
        userOnly("integration.oauthComplete").pipe(
          Effect.andThen(integrations.oauth.complete({ ...params, code: payload.code })),
        ),
      )
      .handle("integration.oauthCancel", ({ params }) =>
        userOnly("integration.oauthCancel").pipe(Effect.andThen(integrations.oauth.cancel(params))),
      )
  }),
)
