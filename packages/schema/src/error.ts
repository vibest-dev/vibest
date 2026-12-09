import { Schema } from "effect"

import { GuidedError } from "./guided-error.ts"

export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export class InvalidRequestError extends GuidedError<InvalidRequestError>()(
  "InvalidRequestError",
  {
    message: Schema.String,
    kind: Schema.optional(Schema.String),
    field: Schema.optional(Schema.String),
  },
  400,
  (e) => ({
    action:
      e.field === undefined
        ? "Fix the request as the message says and send it again; nothing was done."
        : `Fix ${e.field} as the message says and send the call again; nothing was done.`,
  }),
) {}

export { ActionBy, GuidedError } from "./guided-error.ts"
