import { InvalidRequestError } from "@vibest/schema/error"
import {
  Integration,
  IntegrationAttemptNotFound,
  IntegrationMethodNotFound,
  IntegrationNotFound,
  ServiceUnavailableError,
} from "@vibest/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const attemptParams = { integrationId: Integration.ID, attemptId: Integration.AttemptID }

const endpoints = HttpApiGroup.make("server.integration").add(
  HttpApiEndpoint.get("integration.list", "/api/integration", {
    success: Page("IntegrationPage", Integration.Info),
    error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
  }).pipe(
    described("List integrations", "agent", {
      description: "Retrieve available integrations and their authentication methods.",
    }),
  ),
  HttpApiEndpoint.post("integration.connectKey", "/api/integration/:integrationId/connect/key", {
    params: { integrationId: Integration.ID },
    payload: Schema.Struct({ key: Schema.String, label: Schema.optional(Schema.String) }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, IntegrationNotFound, InvalidRequestError, ServiceUnavailableError],
  }).pipe(
    described("Connect with key", "user", {
      description: "Run a key authentication method and store the resulting credential.",
    }),
  ),
  HttpApiEndpoint.post("integration.oauthConnect", "/api/integration/:integrationId/connect/oauth", {
    params: { integrationId: Integration.ID },
    success: Integration.Attempt,
    error: [Forbidden, IntegrationNotFound, IntegrationMethodNotFound, InvalidRequestError, ServiceUnavailableError],
  }).pipe(
    described("Begin OAuth connection", "user", {
      description: "Start an OAuth attempt and return the authorization details.",
    }),
  ),
  HttpApiEndpoint.get("integration.oauthStatus", "/api/integration/:integrationId/connect/oauth/:attemptId", {
    params: attemptParams,
    success: Integration.AttemptStatus,
    error: [Forbidden, IntegrationAttemptNotFound],
  }).pipe(
    described("Get OAuth attempt status", "user", { description: "Poll the current status of an OAuth attempt." }),
  ),
  HttpApiEndpoint.post(
    "integration.oauthComplete",
    "/api/integration/:integrationId/connect/oauth/:attemptId/complete",
    {
      params: attemptParams,
      payload: Schema.Struct({ code: Schema.optional(Schema.String) }),
      success: HttpApiSchema.NoContent,
      error: [Forbidden, IntegrationAttemptNotFound, InvalidRequestError],
    },
  ).pipe(
    described("Complete OAuth connection", "user", {
      description:
        "Hand an OAuth attempt the redirect URL copied from the browser; the result arrives through the attempt status.",
    }),
  ),
  HttpApiEndpoint.delete("integration.oauthCancel", "/api/integration/:integrationId/connect/oauth/:attemptId", {
    params: attemptParams,
    success: HttpApiSchema.NoContent,
    error: [Forbidden],
  }).pipe(
    described("Cancel OAuth connection", "user", { description: "Cancel an OAuth attempt and release its resources." }),
  ),
)

export type IntegrationEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const IntegrationGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "integration",
      description: "Integrations and signing in to them with a key or OAuth",
    }),
  )
