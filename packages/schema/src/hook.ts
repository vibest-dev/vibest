import { Schema } from "effect"

export * as Hook from "./hook.ts"

export const ReadyInput = Schema.Struct({
  pid: Schema.optional(Schema.Int),
  harnessSessionId: Schema.optional(Schema.String),
}).annotate({ identifier: "HookReadyInput" })

export const Ready = Schema.Struct({
  processId: Schema.optional(Schema.Number),
  executionId: Schema.optional(Schema.Number),
}).annotate({ identifier: "HookReady" })

export type Ready = typeof Ready.Type

export const Report = Schema.String.annotate({ description: "The harness hook's own input, as the harness wrote it" })

export const GuardAnswer = Schema.Unknown.annotate({ description: "The guard answer in the harness's own hook format" })

export const LiveInput = Schema.Struct({
  parts: Schema.Array(Schema.Struct({ type: Schema.Literals(["text", "reasoning"]), text: Schema.String })),
}).annotate({ identifier: "HookLiveInput", description: "All of the text the agent is writing now" })

export type LiveInput = typeof LiveInput.Type

export const LiveAnswer = Schema.Struct({ watched: Schema.Boolean }).annotate({ identifier: "HookLive" })

export const RequestAnswer = Schema.Unknown.annotate({
  description: "The person's answer in the harness's own hook format",
})
