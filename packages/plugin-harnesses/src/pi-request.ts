import type { Harness } from "@vibest/plugin/builtin"
import { Option, Predicate, Schema } from "effect"

const decodeDialog = Schema.decodeUnknownOption(
  Schema.Struct({
    title: Schema.String,
    message: Schema.optional(Schema.String),
    options: Schema.Array(Schema.String),
  }),
)

export const piRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const dialog = Option.getOrUndefined(decodeDialog(event))

  if (dialog === undefined) return undefined
  const { title, message, options } = dialog

  return {
    call: title,
    asks: {
      type: "form",
      form: {
        title: "Questions",
        metadata: { kind: "question" },
        facts: [],
        fields: [
          {
            key: "q0",
            type: "string",
            ...(message && { title }),
            description: message || title,
            ...(options.length > 0 && { options: options.map((label) => ({ value: label, label })) }),
          },
        ],
      },
      answer: ({ q0 }) => ({ chosen: Predicate.isString(q0) ? q0 : null }),
      cancelled: () => ({ chosen: null }),
    },
  }
}
