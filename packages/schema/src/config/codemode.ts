import { Schema } from "effect"

export * as ConfigCodemode from "./codemode.ts"

export const Info = Schema.Struct({
  vibest: Schema.optional(Schema.Union([Schema.Literal(false), Schema.Array(Schema.Json)])),
})

export type Info = typeof Info.Type
