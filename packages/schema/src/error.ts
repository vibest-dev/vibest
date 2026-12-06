import { Schema } from "effect"

export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export class InvalidRequestError extends Schema.TaggedError<InvalidRequestError>()(
  "InvalidRequestError",
  {
    message: Schema.String,
    kind: Schema.optional(Schema.String),
    field: Schema.optional(Schema.String),
  },
  { httpApiStatus: 400 },
) {}
