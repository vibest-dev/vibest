import { Integrations } from "@vibest/core/integration/integration"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const IntegrationHandler = HttpApiBuilder.group(VibestApi, "server.integration", (handlers) =>
  Effect.gen(function* () {
    const integrations = yield* Integrations.Service

    return handlers
      .handle("integration.list", () => Effect.map(integrations.list, (data) => pageReply({ data })))
      .handle("integration.connectKey", ({ params, payload }) =>
        integrations.connectKey(params.integrationId, payload.key, payload.label),
      )
      .handle("integration.connectOAuth", ({ params }) => integrations.oauth.connect(params.integrationId))
      .handle("integration.oauthStatus", ({ params }) => integrations.oauth.status(params))
      .handle("integration.oauthComplete", ({ params, payload }) =>
        integrations.oauth.complete({ ...params, code: payload.code }),
      )
      .handle("integration.oauthCancel", ({ params }) => integrations.oauth.cancel(params))
  }),
)
