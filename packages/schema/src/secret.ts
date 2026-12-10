import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { LocalPath } from "./local-path.ts"

export * as Secret from "./secret.ts"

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

export const SetInput = Schema.Struct({ value: Schema.String, description: Schema.optional(Schema.String) }).annotate({
  identifier: "SecretSetInput",
})

export const Revealed = Schema.Struct({ value: Schema.String }).annotate({ identifier: "SecretRevealed" })

export const FileReadInput = Schema.Struct({ path: LocalPath }).annotate({ identifier: "SecretFileReadInput" })

export const FileRead = Schema.Struct({ content: Schema.String }).annotate({ identifier: "SecretFileRead" })

export const FileWriteInput = Schema.Struct({ path: LocalPath, content: Schema.String }).annotate({
  identifier: "SecretFileWriteInput",
})

export const FileWritten = Schema.Struct({ restored: Schema.Number }).annotate({ identifier: "SecretFileWritten" })

export class SecretNotFound extends GuidedError<SecretNotFound>()(
  "SecretNotFound",
  { secret: Schema.String, message: Schema.String },
  404,
  (e) => ({
    action: `Run \`vibest secret ls\` for the names; if ${e.secret} should exist, ask the user to set it.`,
  }),
) {}
