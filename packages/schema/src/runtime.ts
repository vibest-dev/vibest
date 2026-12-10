import { Schema } from "effect"

export * as Runtime from "./runtime.ts"

export const Status = Schema.Struct({
  runtime: Schema.String,
  status: Schema.Literals(["online", "offline", "blocked"]),
  reason: Schema.optional(Schema.String),
  link: Schema.optional(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "RuntimeStatus" })

export type Status = typeof Status.Type
