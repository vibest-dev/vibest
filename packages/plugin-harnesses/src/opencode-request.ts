import type { Harness } from "@vibest/plugin/builtin"
import { Option, Schema } from "effect"

const decodeForm = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    subagent: Schema.optional(Schema.String),
    fields: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        type: Schema.Literals(["string", "multiselect"]),
        title: Schema.optional(Schema.String),
        description: Schema.optional(Schema.String),
        options: Schema.optional(
          Schema.Array(
            Schema.Struct({
              value: Schema.String,
              label: Schema.String,
              description: Schema.optional(Schema.String),
            }),
          ),
        ),
        custom: Schema.optional(Schema.Boolean),
        when: Schema.optionalKey(Schema.Never),
      }),
    ),
  }),
)

export const opencodeRequest: NonNullable<Harness.HarnessDefinition["request"]> = (event) => {
  const form = Option.getOrUndefined(decodeForm(event))

  if (form === undefined) return undefined

  return {
    call: form.id,
    asks: {
      ...(form.subagent !== undefined && { subagent: form.subagent }),
      asked: {
        type: "question",
        questions: form.fields.map(({ type, title = form.title, description, options = [], custom }) => ({
          question: description ?? title,
          header: title,
          options: options.map((option) => ({
            label: option.label,
            ...(option.description !== undefined && { description: option.description }),
          })),
          multiple: type === "multiselect",
          ...(options.length > 0 && custom !== true && { ownWords: false }),
        })),
      },
      answer: (answer) =>
        Object.fromEntries(
          form.fields.flatMap(({ key, type, options = [] }, n) => {
            const chosen = (answer.type === "choices" ? (answer.choices[n] ?? []) : []).map(
              (choice) => options.find(({ label }) => label === choice)?.value ?? choice,
            )

            return chosen.length === 0 ? [] : [[key, type === "multiselect" ? chosen : chosen.join(", ")]]
          }),
        ),
    },
  }
}
