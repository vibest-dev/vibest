import { Form as Upstream } from "@opencode/schema/form"
import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral } from "./event.ts"
import { Id as SessionId } from "./session-id.ts"

export * as Form from "./form.ts"

export const Field = Schema.Union([Upstream.StringField, Upstream.MultiselectField]).annotate({
  identifier: "SessionFormField",
})

export type Field = typeof Field.Type

export const Answer = Upstream.Answer

export type Answer = Upstream.Answer

export const Info = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.optionalKey(Schema.String).annotate({ description: "Markdown; the plan, when kind is plan" }),
  metadata: Schema.Struct({
    kind: Schema.String.annotate({
      description: "question or plan; a client draws a form of any other kind field by field",
    }),
    subagent: Schema.optionalKey(Schema.String).annotate({
      description: "The harness's own subagent that asks, by its type; absent when the session itself asks",
    }),
  }),
  facts: Schema.Array(Schema.String).annotate({
    description: "What an answer allows beyond the text shown, one plain line each: a client shows them all",
  }),
  fields: Schema.Array(Field),
}).annotate({ identifier: "SessionForm" })

export type Info = typeof Info.Type

export const Reply = Schema.Struct({
  answer: Answer.annotateKey({
    description: "For each field answered, by its key: the value of an option or the person's own words",
  }),
}).annotate({ identifier: "SessionFormReply" })

export type Reply = typeof Reply.Type

export const Event = {
  Created: ephemeral({ type: "form.created", schema: { sessionId: SessionId, form: Info } }),
  Replied: ephemeral({
    type: "form.replied",
    schema: {
      sessionId: SessionId,
      formId: Schema.String,
      answer: Schema.optionalKey(Answer).annotateKey({ description: "Absent when the harness's terminal answered" }),
    },
  }),
  Cancelled: ephemeral({ type: "form.cancelled", schema: { sessionId: SessionId, formId: Schema.String } }),
}

export class FormNotFound extends GuidedError<FormNotFound>()(
  "FormNotFound",
  { sessionId: Schema.String, formId: Schema.String },
  404,
  (e) => ({
    message: `${e.sessionId} has no open form ${e.formId}`,
    action: "List the session's forms again; nothing was answered.",
    actionBy: "user",
  }),
) {}

export class InvalidFormAnswer extends GuidedError<InvalidFormAnswer>()(
  "InvalidFormAnswer",
  { sessionId: Schema.String, formId: Schema.String, message: Schema.String },
  400,
  () => ({ action: "Answer the form's fields as it lists them; nothing was answered.", actionBy: "user" }),
) {}
