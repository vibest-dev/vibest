import { Schema } from "effect"

export { ConfigProvider } from "@opencode/schema/config/provider"

export { Connection } from "@opencode/schema/connection"

export { Credential } from "@opencode/schema/credential"

export { Integration } from "@opencode/schema/integration"

export { Model } from "@opencode/schema/model"

export class IntegrationNotFoundError extends Schema.TaggedError<IntegrationNotFoundError>()(
  "IntegrationNotFoundError",
  { integrationID: Schema.String, message: Schema.String },
  { httpApiStatus: 404 },
) {}

export class ConflictError extends Schema.TaggedError<ConflictError>()(
  "ConflictError",
  { message: Schema.String, resource: Schema.optional(Schema.String) },
  { httpApiStatus: 409 },
) {}

export class ServiceUnavailableError extends Schema.TaggedError<ServiceUnavailableError>()(
  "ServiceUnavailableError",
  { message: Schema.String, service: Schema.optional(Schema.String) },
  { httpApiStatus: 503 },
) {}
