import { InvalidRequestError } from "@vibest/schema/error"
import { Integration, IntegrationNotFoundError, ServiceUnavailableError } from "@vibest/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

export const IntegrationGroup = HttpApiGroup.make("server.integration")
  .add(
    HttpApiEndpoint.get("integration.list", "/api/integration", {
      success: Schema.Struct({ data: Schema.Array(Integration.Info) }),
      error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.list",
        summary: "List integrations",
        description: "Retrieve available integrations and their authentication methods.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("integration.connectKey", "/api/integration/:integrationID/connect/key", {
      params: { integrationID: Integration.ID },
      payload: Schema.Struct({ key: Schema.String, label: Schema.optional(Schema.String) }),
      success: HttpApiSchema.NoContent,
      error: [Forbidden, IntegrationNotFoundError, InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.connectKey",
        summary: "Connect with key",
        description: "Run a key authentication method and store the resulting credential.",
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "integration" }))
