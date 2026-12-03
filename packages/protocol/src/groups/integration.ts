import { InvalidRequestError } from "@vibest/schema/error"
import {
  Integration,
  IntegrationAttemptNotFoundError,
  IntegrationMethodNotFoundError,
  IntegrationNotFoundError,
  ServiceUnavailableError,
} from "@vibest/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const attemptParams = { integrationID: Integration.ID, attemptID: Integration.AttemptID }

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
  .add(
    HttpApiEndpoint.post("integration.oauthConnect", "/api/integration/:integrationID/connect/oauth", {
      params: { integrationID: Integration.ID },
      success: Integration.Attempt,
      error: [
        Forbidden,
        IntegrationNotFoundError,
        IntegrationMethodNotFoundError,
        InvalidRequestError,
        ServiceUnavailableError,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.oauthConnect",
        summary: "Begin OAuth connection",
        description: "Start an OAuth attempt and return the authorization details.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("integration.oauthStatus", "/api/integration/:integrationID/connect/oauth/:attemptID", {
      params: attemptParams,
      success: Integration.AttemptStatus,
      error: [Forbidden, IntegrationAttemptNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.oauthStatus",
        summary: "Get OAuth attempt status",
        description: "Poll the current status of an OAuth attempt.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post(
      "integration.oauthComplete",
      "/api/integration/:integrationID/connect/oauth/:attemptID/complete",
      {
        params: attemptParams,
        payload: Schema.Struct({ code: Schema.optional(Schema.String) }),
        success: HttpApiSchema.NoContent,
        error: [Forbidden, IntegrationAttemptNotFoundError, InvalidRequestError],
      },
    ).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.oauthComplete",
        summary: "Complete OAuth connection",
        description:
          "Hand an OAuth attempt the redirect URL copied from the browser; the result arrives through the attempt status.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("integration.oauthCancel", "/api/integration/:integrationID/connect/oauth/:attemptID", {
      params: attemptParams,
      success: HttpApiSchema.NoContent,
      error: [Forbidden],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "integration.oauthCancel",
        summary: "Cancel OAuth connection",
        description: "Cancel an OAuth attempt and release its resources.",
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "integration" }))
