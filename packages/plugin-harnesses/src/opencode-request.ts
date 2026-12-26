import type { Harness } from "@vibest/plugin/builtin"
import { Form } from "@vibest/schema/form"
import { Option, Schema } from "effect"

const decodeForm = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    subagent: Schema.optional(Schema.String),
    fields: Schema.Array(Form.Field),
  }),
)

export const opencodeRequest = (event: Harness.HarnessEvent): Harness.HarnessRequest | undefined => {
  const form = Option.getOrUndefined(decodeForm(event))

  if (form === undefined) return undefined
  const { id, title, subagent, fields } = form

  return {
    call: id,
    asks: {
      type: "form",
      form: {
        title,
        metadata: { kind: "question", ...(subagent !== undefined && { subagent }) },
        facts: [],
        fields,
      },
      answer: (answer) => ({ answer }),
      cancelled: (message) => ({ cancelled: { ...(message !== undefined && { message }) } }),
    },
  }
}
