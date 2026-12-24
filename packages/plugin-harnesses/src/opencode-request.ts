import type { Harness } from "@vibest/plugin/builtin"
import { Option, Schema } from "effect"

const decodeForm = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal("form"),
    fields: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        type: Schema.Literals(["string", "multiselect"]),
        title: Schema.optional(Schema.String),
        description: Schema.optional(Schema.String),
        options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optional(Schema.String) })),
      }),
    ),
  }),
)

export const opencodeRequest: NonNullable<Harness.HarnessDefinition["request"]> = (event) => {
  const form = Option.getOrUndefined(decodeForm(event))

  return (
    form && {
      toolName: "question",
      detail: "",
      asks: {
        asked: {
          type: "question",
          questions: form.fields.map(({ type, title, description, options }) => ({
            question: description ?? title ?? "",
            ...(title !== undefined && { header: title }),
            options: options.map((option) => ({
              label: option.label,
              ...(option.description !== undefined && { description: option.description }),
            })),
            multiple: type === "multiselect",
          })),
        },
        answer: (answer) =>
          Object.fromEntries(
            form.fields.map(({ key, type }, n) => {
              const chosen = answer.type === "choices" ? (answer.choices[n] ?? []) : []

              return [key, type === "multiselect" ? chosen : chosen.join(", ")]
            }),
          ),
      },
    }
  )
}
