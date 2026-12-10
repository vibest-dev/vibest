import { Schema } from "effect"

export const AttentionReplyBody = Schema.Struct({
  message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
})
