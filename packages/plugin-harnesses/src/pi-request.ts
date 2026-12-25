import type { Harness } from "@vibest/plugin/builtin"
import { Option, Schema } from "effect"

const decodeDialog = Schema.decodeUnknownOption(
  Schema.Struct({
    title: Schema.String,
    message: Schema.optional(Schema.String),
    options: Schema.Array(Schema.String),
  }),
)

export const piRequest: NonNullable<Harness.HarnessDefinition["request"]> = (event) => {
  const dialog = Option.getOrUndefined(decodeDialog(event))

  if (dialog === undefined) return undefined
  const { title, message, options } = dialog

  return {
    call: title,
    asks: {
      asked: {
        type: "question",
        questions: [
          {
            question: message || title,
            ...(message && { header: title }),
            options: options.map((label) => ({ label })),
            multiple: false,
            ...(options.length > 0 && { ownWords: false }),
          },
        ],
      },
      answer: (answer) => ({ chosen: (answer.type === "choices" ? answer.choices[0]?.[0] : undefined) ?? null }),
    },
  }
}
