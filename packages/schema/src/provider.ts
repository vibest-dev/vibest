import { Credential } from "@opencode/schema/credential"
import { Generate } from "@opencode/schema/generate"
import { Integration } from "@opencode/schema/integration"
import { Schema, Struct } from "effect"

import { GuidedError } from "./error.ts"

export { ConfigProvider } from "@opencode/schema/config/provider"

export { Connection } from "@opencode/schema/connection"

export { Credential }

export const CredentialSummary = Credential.Entry.mapFields(Struct.omit(["value"])).annotate({
  identifier: "Credential.Summary",
})

export type CredentialSummary = typeof CredentialSummary.Type

export { Generate }

export const DecisionRequest = Generate.DecisionRequest.mapFields((fields) => ({
  ...fields,
  questions: fields.questions.annotate({
    description: "Question names must be unique; duplicates fail with InvalidRequest",
  }),
})).annotate({ identifier: "Generate.DecisionRequest" })

export { Integration }

export const ConnectKeyInput = Schema.Struct({ key: Schema.String, label: Schema.optional(Schema.String) }).annotate({
  identifier: "IntegrationConnectKeyInput",
})

export const OAuthCompleteInput = Schema.Struct({ code: Schema.optional(Schema.String) }).annotate({
  identifier: "IntegrationOAuthCompleteInput",
})

export { Model } from "@opencode/schema/model"

export { Money } from "@opencode/schema/money"

export class IntegrationNotFound extends GuidedError<IntegrationNotFound>()(
  "IntegrationNotFound",
  { integrationId: Schema.String, message: Schema.String },
  404,
  () => ({ action: "Run `vibest auth ls` and use a listed integration." }),
) {}

export class IntegrationAttemptNotFound extends GuidedError<IntegrationAttemptNotFound>()(
  "IntegrationAttemptNotFound",
  { integrationId: Schema.String, attemptId: Schema.String, message: Schema.String },
  404,
  (e) => ({
    action: `The sign-in attempt ended or never existed; start it again with \`vibest auth login ${e.integrationId}\`.`,
    actionBy: "user",
  }),
) {}

export class IntegrationMethodNotFound extends GuidedError<IntegrationMethodNotFound>()(
  "IntegrationMethodNotFound",
  { integrationId: Schema.String, methodId: Schema.String, message: Schema.String },
  404,
  () => ({ action: "Run `vibest auth ls` and choose a sign-in method the integration offers.", actionBy: "user" }),
) {}

export class ServiceUnavailable extends GuidedError<ServiceUnavailable>()(
  "ServiceUnavailable",
  { message: Schema.String, service: Schema.optional(Schema.String) },
  503,
  () => ({ action: "Retry once the service answers; nothing was done." }),
) {}

export class ModelNotFound extends GuidedError<ModelNotFound>()(
  "ModelNotFound",
  { providerId: Schema.String, modelId: Schema.String, message: Schema.String },
  404,
  () => ({ action: "Run `vibest harness models <harness>` and use a listed model id." }),
) {}

export class ModelUnsupported extends GuidedError<ModelUnsupported>()(
  "ModelUnsupported",
  { providerId: Schema.String, modelId: Schema.String, capability: Schema.String, message: Schema.String },
  422,
  (e) => ({ action: `Choose a model that supports ${e.capability} (\`vibest harness models <harness>\`).` }),
) {}

export const ProviderFailure = Schema.Literals([
  "authentication",
  "rate_limit",
  "content_filter",
  "invalid_request",
  "overloaded",
  "provider",
])

export class ProviderRequestFailed extends GuidedError<ProviderRequestFailed>()(
  "ProviderRequestFailed",
  {
    providerId: Schema.String,
    reason: ProviderFailure,
    message: Schema.String,
    status: Schema.optional(Schema.Int),
    retryAfterMs: Schema.optional(Schema.Int),
  },
  502,
  (e) => {
    switch (e.reason) {
      case "authentication":
        return {
          action: `Ask the user to sign in to ${e.providerId} again (\`vibest auth login ${e.providerId}\`).`,
          actionBy: "user",
        }
      case "rate_limit":
        return {
          action:
            e.retryAfterMs === undefined
              ? "Wait a minute, then retry."
              : `Wait ${Math.ceil(e.retryAfterMs / 1000)} s, then retry.`,
        }
      case "content_filter":
        return { action: "Change the content the provider refused, then retry." }
      case "invalid_request":
        return { action: "Fix the request as the message says, then retry." }
      case "overloaded":
        return { action: "The provider is overloaded; retry in a minute." }
      case "provider":
        return { action: "The provider failed; retry later." }
    }
  },
) {}
