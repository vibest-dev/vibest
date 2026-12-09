import { Credential } from "@opencode/schema/credential"
import { Schema, Struct } from "effect"

export { ConfigProvider } from "@opencode/schema/config/provider"

export { Connection } from "@opencode/schema/connection"

export { Credential }

export const CredentialSummary = Credential.Entry.mapFields(Struct.omit(["value"])).annotate({
  identifier: "Credential.Summary",
})

export type CredentialSummary = typeof CredentialSummary.Type

export { Generate } from "@opencode/schema/generate"

export { Integration } from "@opencode/schema/integration"

export { Model } from "@opencode/schema/model"

export { Money } from "@opencode/schema/money"

export class IntegrationNotFound extends Schema.TaggedError<IntegrationNotFound>()(
  "IntegrationNotFound",
  { integrationID: Schema.String, message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class IntegrationAttemptNotFound extends Schema.TaggedError<IntegrationAttemptNotFound>()(
  "IntegrationAttemptNotFound",
  { integrationID: Schema.String, attemptID: Schema.String, message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class IntegrationMethodNotFound extends Schema.TaggedError<IntegrationMethodNotFound>()(
  "IntegrationMethodNotFound",
  { integrationID: Schema.String, methodID: Schema.String, message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class ServiceUnavailableError extends Schema.TaggedError<ServiceUnavailableError>()(
  "ServiceUnavailableError",
  { message: Schema.String, service: Schema.optional(Schema.String) },
  { httpApiStatus: 503 },
) {}

export class ModelNotFound extends Schema.TaggedError<ModelNotFound>()(
  "ModelNotFound",
  { providerID: Schema.String, modelID: Schema.String, message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class UnsupportedModelError extends Schema.TaggedError<UnsupportedModelError>()(
  "UnsupportedModelError",
  { providerID: Schema.String, modelID: Schema.String, capability: Schema.String, message: Schema.String },
  { httpApiStatus: 422 },
) {}

export const ProviderFailure = Schema.Literals([
  "authentication",
  "rate_limit",
  "content_filter",
  "invalid_request",
  "overloaded",
  "provider",
])

export class ProviderRequestError extends Schema.TaggedError<ProviderRequestError>()(
  "ProviderRequestError",
  {
    providerID: Schema.String,
    reason: ProviderFailure,
    message: Schema.String,
    status: Schema.optional(Schema.Int),
    retryAfterMs: Schema.optional(Schema.Int),
  },
  { httpApiStatus: 502 },
) {}
