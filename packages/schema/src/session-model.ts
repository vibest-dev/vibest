import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as SessionModel from "./session-model.ts"

const variant = Schema.NullOr(Schema.String).annotate({ description: "The effort; null when the harness does not say" })

export const InUse = Schema.Struct({
  providerId: Schema.NullOr(Schema.String),
  id: Schema.String,
  variant,
}).annotate({ identifier: "SessionModel" })

export type InUse = typeof InUse.Type

export const SwitchInput = Schema.Struct({
  model: Schema.Struct({
    providerId: Schema.NullOr(Schema.String),
    id: Schema.String,
    variant: Schema.optional(Schema.NullOr(Schema.String)).annotateKey({
      description:
        "The effort, one of the model's variants in harness.models; null or left out leaves it to the harness",
    }),
  }).annotate({ identifier: "SessionModelChoice" }),
}).annotate({ identifier: "SessionSwitchModelInput" })

export type SwitchInput = typeof SwitchInput.Type

export const Switch = Schema.Struct({
  switchId: Schema.String,
  model: Schema.NullOr(Schema.Struct({ providerId: Schema.NullOr(Schema.String), id: Schema.String })).annotate({
    description: "Null when the model in use stays",
  }),
  variant: Schema.NullOr(Schema.String).annotate({ description: "The effort; null leaves it to the harness" }),
}).annotate({
  identifier: "InboxSwitchModel",
  description: "The person's choice of model and effort: make it, then tell hook.state that it is switched",
})

export type Switch = typeof Switch.Type

export const ContextUsage = Schema.Struct({
  window: Schema.Struct({
    measured: Schema.Int.annotate({ description: "The tokens in the context after the last answer" }),
    limit: Schema.Int,
  }),
  turn: Schema.optionalKey(
    Schema.Struct({
      written: Schema.Int.annotate({ description: "The tokens the last finished turn wrote" }),
      cached: Schema.Int.annotate({ description: "The tokens the last finished turn read from the cache" }),
      cost: Schema.optionalKey(Schema.Finite).annotate({
        description: "In USD; only from a harness that names a cost itself",
      }),
    }).annotate({
      identifier: "SessionTurnUsage",
      description: "Left out until a turn has finished, and where the harness does not say",
    }),
  ),
}).annotate({ identifier: "SessionContextUsage" })

export type ContextUsage = typeof ContextUsage.Type

export const ContextUsageAnswer = Schema.Struct({
  data: Schema.NullOr(ContextUsage).annotate({
    description: "Null while the harness has not measured it, as right after a compaction",
  }),
}).annotate({ identifier: "SessionContextUsageAnswer" })

export class ModelNotSwitched extends GuidedError<ModelNotSwitched>()(
  "ModelNotSwitched",
  { sessionId: Schema.String, message: Schema.String },
  409,
  () => ({ action: "Read the session's model again: it says what is in use now.", actionBy: "user" }),
) {}
