import { Schema } from "effect"

export * as ConfigConcurrency from "./concurrency.ts"

export const Rule = Schema.Struct({
  max: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
})
