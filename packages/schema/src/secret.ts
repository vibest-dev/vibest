import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

export const Name = Schema.String.check(Schema.isPattern(NAME_PATTERN)).annotate({ identifier: "SecretName" })

export const Entry = Schema.Struct({
  name: Name,
  description: Schema.optional(Schema.String),
  value: Schema.String,
  updatedAt: Schema.Number,
}).annotate({ identifier: "SecretEntry" })

export type Entry = typeof Entry.Type

export const Info = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.Number),
}).annotate({ identifier: "SecretInfo" })

export type Info = typeof Info.Type

export class SecretNotFound extends GuidedError<SecretNotFound>()(
  "SecretNotFound",
  { name: Schema.String, message: Schema.String },
  404,
  (e) => ({
    action: `Run \`vibest secret list\` for the names; if ${e.name} should exist, ask the user to set it (\`vibest secret set ${e.name}\`).`,
  }),
) {}
