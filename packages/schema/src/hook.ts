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
