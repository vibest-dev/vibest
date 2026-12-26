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

export {
  ModelNotFound,
  ModelUnsupported,
  ProviderFailure,
  ProviderRequestFailed,
  ServiceUnavailable,
} from "./provider-error.ts"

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
