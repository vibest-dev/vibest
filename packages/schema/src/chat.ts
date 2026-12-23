import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as Chat from "./chat.ts"

const model = { provider: Schema.NullOr(Schema.String), model: Schema.String }

export const Facts = Schema.Struct({
  model: Schema.NullOr(Schema.Struct(model).annotate({ identifier: "SessionChatModel" })),
  effort: Schema.NullOr(Schema.String),
  efforts: Schema.Array(Schema.String).annotate({ description: "What effort can be set to; empty when it cannot" }),
  context: Schema.NullOr(
    Schema.Struct({ tokens: Schema.NullOr(Schema.Number), window: Schema.Number }).annotate({
      identifier: "SessionChatContext",
    }),
  ),
  commands: Schema.Array(
    Schema.Struct({ name: Schema.String, description: Schema.String }).annotate({ identifier: "SessionChatCommand" }),
  ).annotate({ description: "The harness's commands and skills, without the slash" }),
}).annotate({ identifier: "SessionChatFacts" })

export type Facts = typeof Facts.Type

export const Changes = Schema.Literals(["session", "default"])

export type Changes = typeof Changes.Type

export const Info = Schema.Struct({
  ...Facts.fields,
  changes: Schema.NullOr(Changes).annotate({
    description:
      "What a change of model or effort reaches: this session, or also the harness's default for new sessions; null when neither can be changed here",
  }),
}).annotate({ identifier: "SessionChat" })

export type Info = typeof Info.Type

export const Control = Schema.Union([
  Schema.Struct({ type: Schema.tag("model"), ...model }),
  Schema.Struct({ type: Schema.tag("effort"), effort: Schema.String }),
  Schema.Struct({ type: Schema.tag("command"), name: Schema.String, args: Schema.String }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "SessionChatControl" }))

export type Control = typeof Control.Type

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
