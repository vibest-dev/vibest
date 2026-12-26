import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as HarnessState from "./harness-state.ts"

const provider = Schema.NullOr(Schema.String)

const effort = Schema.NullOr(Schema.String)

export const Switchable = Schema.Literals(["session", "default"])

export type Switchable = typeof Switchable.Type

export const Model = Schema.Struct({
  provider,
  model: Schema.NullOr(Schema.String).annotate({ description: "null while the harness has not said which it uses" }),
  effort,
  efforts: Schema.Array(Schema.String).annotate({ description: "What effort can be set to; empty when not known" }),
  switchable: Schema.NullOr(Switchable).annotate({
    description:
      "What experimental.session.switchModel changes: this session, or also the harness's default for new sessions; null when it cannot be changed from outside",
  }),
}).annotate({ identifier: "SessionModel" })

export type Model = typeof Model.Type

export const ModelChoice = Schema.Struct({
  provider,
  model: Schema.String,
  effort: effort.annotate({ description: "null leaves it to the harness" }),
}).annotate({ identifier: "SessionModelChoice" })

export type ModelChoice = typeof ModelChoice.Type

export const ContextUsage = Schema.NullOr(
  Schema.Struct({
    tokens: Schema.NullOr(Schema.Int).annotate({ description: "null right after a compaction, until the next answer" }),
    window: Schema.Int,
  }).annotate({ identifier: "SessionContextUsage" }),
)

export type ContextUsage = typeof ContextUsage.Type

export const Command = Schema.Struct({
  name: Schema.String.annotate({ description: "Without the slash" }),
  description: Schema.String,
  terminal: Schema.Boolean.annotate({ description: "It works only in the harness's terminal" }),
}).annotate({ identifier: "SessionCommand" })

export type Command = typeof Command.Type

export const SwitchModel = Schema.Struct({
  switchId: Schema.String,
  model: Schema.NullOr(Schema.Struct({ provider, model: Schema.String })).annotate({
    description: "null when the model in use stays",
  }),
  effort,
}).annotate({
  identifier: "InboxSwitchModel",
  description: "The person's choice of model and effort: make it, then report it as switched to hook.state",
})

export type SwitchModel = typeof SwitchModel.Type

export const Report = Schema.Struct({
  model: Schema.optionalKey(
    Schema.Struct({
      provider,
      model: Schema.String,
      effort,
      efforts: Schema.NullOr(Schema.Array(Schema.String)).annotate({
        description: "null when only the harness's list of models tells it",
      }),
    }),
  ),
  context: Schema.optionalKey(ContextUsage),
  commands: Schema.optionalKey(Schema.Array(Command)),
  switched: Schema.optionalKey(
    Schema.Struct({
      switchId: Schema.String,
      failure: Schema.NullOr(Schema.String).annotate({ description: "Why the harness did not change it" }),
    }),
  ),
}).annotate({ identifier: "HookState", description: "Only what changed since the last report of this process" })

export type Report = typeof Report.Type

export class ModelNotSwitched extends GuidedError<ModelNotSwitched>()(
  "ModelNotSwitched",
  { sessionId: Schema.String, message: Schema.String },
  409,
  () => ({ action: "Read the session's model again before another try.", actionBy: "user" }),
) {}

export class CommandNeedsTerminal extends GuidedError<CommandNeedsTerminal>()(
  "CommandNeedsTerminal",
  { sessionId: Schema.String, command: Schema.String },
  409,
  (e) => ({
    message: `/${e.command} works only in the terminal of ${e.sessionId}`,
    action: "Type it in the session's terminal; nothing was sent.",
    actionBy: "user",
  }),
) {}
