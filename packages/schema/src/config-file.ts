import { Schema } from "effect"

import { ConfigProvider } from "./provider.ts"

export const PluginEntry = Schema.Union([
  Schema.String,
  Schema.Struct({ package: Schema.String, options: Schema.optional(Schema.Record(Schema.String, Schema.Json)) }),
])

export const ConfigFile = Schema.Struct({
  plugins: Schema.optional(Schema.Array(PluginEntry)),
  concurrency: Schema.optional(Schema.Json),
  defaultHarness: Schema.optional(Schema.String),
  providers: Schema.optional(Schema.Record(Schema.String, ConfigProvider.Info)),
  codemode: Schema.optional(
    Schema.Struct({ vibest: Schema.optional(Schema.Union([Schema.Literal(false), Schema.Array(Schema.Json)])) }),
  ),
})

export type ConfigFile = typeof ConfigFile.Type
