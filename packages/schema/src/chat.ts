import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as Chat from "./chat.ts"

const model = { provider: Schema.NullOr(Schema.String), model: Schema.String }

export const Facts = Schema.Struct({
  model: Schema.NullOr(Schema.Struct(model).annotate({ identifier: "SessionChatModel" })),
  effort: Schema.NullOr(Schema.String),
  efforts: Schema.NullOr(Schema.Array(Schema.String)).annotate({
    description: "What effort can be set to; null when only the harness's list of models tells it",
  }),
  context: Schema.NullOr(
    Schema.Struct({ tokens: Schema.NullOr(Schema.Number), window: Schema.Number }).annotate({
      identifier: "SessionChatContext",
    }),
  ),
  commands: Schema.Array(
    Schema.Struct({ name: Schema.String, description: Schema.String }).annotate({ identifier: "SessionChatCommand" }),
  ).annotate({ description: "The commands and skills that can be finished in the chat, without the slash" }),
  terminalCommands: Schema.Array(Schema.String).annotate({
    description: "The names of the harness's other commands, which work in its terminal only",
  }),
}).annotate({ identifier: "SessionChatFacts" })

export type Facts = typeof Facts.Type

export const Changes = Schema.Literals(["session", "default"])

export type Changes = typeof Changes.Type

export const Control = Schema.Union([
  Schema.Struct({ type: Schema.tag("model"), ...model }),
  Schema.Struct({ type: Schema.tag("effort"), effort: Schema.String }),
  Schema.Struct({ type: Schema.tag("command"), name: Schema.String, args: Schema.String }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "SessionChatControl" }))

export type Control = typeof Control.Type

export const Order = Schema.Struct({ controlId: Schema.String, control: Control }).annotate({
  identifier: "SessionChatOrder",
})

export type Order = typeof Order.Type

const text = Schema.NullOr(Schema.String).annotate({
  description: "What the harness answered, or why it failed; null when it said nothing",
})

export const Outcome = Schema.Struct({
  controlId: Schema.String,
  status: Schema.Literals(["done", "failed"]),
  text,
}).annotate({
  identifier: "SessionChatOutcome",
  description: "What became of a change that inbox.wait or inbox.subscribe handed over",
})

export type Outcome = typeof Outcome.Type

export const Report = Schema.Union([
  Facts,
  Schema.Struct({ outcome: Outcome }).annotate({ identifier: "SessionChatEnded" }),
]).annotate({ identifier: "SessionChatReport" })

export type Report = typeof Report.Type

export const Asked = Schema.Struct({
  ...Order.fields,
  status: Schema.Literals(["waiting", "done", "failed"]),
  text,
}).annotate({ identifier: "SessionChatAsked" })

export type Asked = typeof Asked.Type

export const Info = Schema.Struct({
  ...Facts.fields,
  efforts: Schema.Array(Schema.String).annotate({ description: "What effort can be set to; empty when not known" }),
  changes: Schema.NullOr(Changes).annotate({
    description:
      "What a change of model or effort reaches: this session, or also the harness's default for new sessions; null when neither can be changed here",
  }),
  controls: Schema.Array(Asked).annotate({
    description: "What was asked of the running harness: all that waits, and what ended since the last one was asked",
  }),
}).annotate({ identifier: "SessionChat" })

export type Info = typeof Info.Type

export class ControlNotOffered extends GuidedError<ControlNotOffered>()(
  "ControlNotOffered",
  { sessionId: Schema.String },
  409,
  (e) => ({
    message: `${e.sessionId} does not run, or its harness does not offer this`,
    action: "Read what the session offers again; nothing was changed.",
    actionBy: "user",
  }),
) {}
