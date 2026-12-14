import { Schema } from "effect"

import { ephemeral } from "./event.ts"

export * as Runtime from "./runtime.ts"

export const Status = Schema.Struct({
  runtime: Schema.String,
  status: Schema.Literals(["online", "offline", "blocked"]),
  reason: Schema.optional(Schema.String),
  link: Schema.optional(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "RuntimeStatus" })

export type Status = typeof Status.Type

export const Event = {
  Status: ephemeral({ type: "runtime.status", schema: Status.fields }),
}

export const CheckInput = Schema.Struct({ harnesses: Schema.Array(Schema.String) }).annotate({
  identifier: "RuntimeCheckInput",
})

export const Check = Schema.Struct({
  runtime: Schema.String,
  status: Schema.String,
  reason: Schema.optional(Schema.String),
  name: Schema.String,
  checks: Schema.Array(
    Schema.Struct({
      ok: Schema.Boolean,
      subject: Schema.optional(Schema.String),
      message: Schema.String,
      fix: Schema.optional(Schema.String),
    }),
  ),
}).annotate({ identifier: "RuntimeCheck" })

export type Check = typeof Check.Type
