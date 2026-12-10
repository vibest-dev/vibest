import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export class SessionRefused extends GuidedError<SessionRefused>()(
  "SessionRefused",
  {
    plugin: Schema.String,
    reason: Schema.String,
  },
  403,
  (e) => ({
    message: `refused by ${e.plugin}: ${e.reason}`,
    action: `Change the request as ${e.plugin}'s reason says; the plugin decides, so retrying unchanged is refused again.`,
  }),
) {}

export class PluginsNotActive extends GuidedError<PluginsNotActive>()(
  "PluginsNotActive",
  {
    plugins: Schema.Array(Schema.String),
  },
  503,
  (e) => ({
    message: e.plugins.length === 0 ? "plugins still loading" : `plugins still loading: ${e.plugins.join(", ")}`,
    action: "Retry in a few seconds; nothing was done.",
  }),
) {}

export const Change = Schema.Struct({
  field: Schema.String,
  from: Schema.optional(Schema.Unknown),
  to: Schema.optional(Schema.Unknown),
  overwrote: Schema.optional(Schema.String),
})

export const TraceEntry = Schema.Struct({
  plugin: Schema.String,
  hook: Schema.String,
  outcome: Schema.Literals(["ok", "refused", "crashed", "timeout"]),
  durationMs: Schema.Number,
  changes: Schema.Array(Change),
  reason: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})

export type TraceEntry = typeof TraceEntry.Type

export const Routing = Schema.Struct({
  decisions: Schema.Record(Schema.String, Schema.String),
  trace: Schema.Array(TraceEntry),
})

export type Routing = typeof Routing.Type

export const StoredRouting = Schema.Struct({
  decisions: Routing.fields.decisions,
  trace: Schema.Array(TraceEntry.pipe(Schema.encodeKeys({ durationMs: "ms" }))),
}).pipe(Schema.encodeKeys({ decisions: "decidedBy" }))

export const PluginInfo = Schema.Struct({
  pluginId: Schema.String,
  source: Schema.String,
  revision: Schema.String,
  loadedAt: Schema.Number,
  status: Schema.Literals(["active", "failed"]),
  error: Schema.optional(Schema.String),
  calls: Schema.Number,
  changed: Schema.Number,
  crashed: Schema.Number,
  timedOut: Schema.Number,
  refused: Schema.Number,
  lastError: Schema.optional(Schema.String),
})

export type PluginInfo = typeof PluginInfo.Type
