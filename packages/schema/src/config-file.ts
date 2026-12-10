import { Effect, FileSystem, Option, Schema, Struct } from "effect"

import { Layout } from "./layout.ts"
import { MachineKind } from "./machine.ts"
import { ConfigProvider } from "./provider.ts"

export const PluginEntry = Schema.Union([
  Schema.String,
  Schema.Struct({ package: Schema.String, options: Schema.optional(Schema.Record(Schema.String, Schema.Json)) }),
])

export const ConfigFile = Schema.Struct({
  plugins: Schema.optional(Schema.Array(PluginEntry)),
  concurrency: Schema.optional(Schema.Json),
  tcpListener: Schema.optional(Schema.Boolean),
  defaultHarness: Schema.optional(Schema.String),
  cloneDirectory: Schema.optional(Schema.String),
  providers: Schema.optional(Schema.Record(Schema.String, ConfigProvider.Info)),
  modelsUrl: Schema.optional(Schema.String),
  updateCheck: Schema.optional(Schema.Boolean),
  logLevel: Schema.optional(Schema.Literals(["debug", "info", "warn", "error"])),
  machineKind: Schema.optional(MachineKind),
  codemode: Schema.optional(
    Schema.Struct({ vibest: Schema.optional(Schema.Union([Schema.Literal(false), Schema.Array(Schema.Json)])) }),
  ),
})

export type ConfigFile = typeof ConfigFile.Type

export const setting = <K extends keyof ConfigFile>(key: K, parseJsonc: (text: string) => Schema.Json) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const layout = yield* Layout
    const text = yield* fs.readFileString(layout.config).pipe(Effect.option)
    const raw = Option.flatMap(text, (value) => Option.liftThrowable(parseJsonc)(value))
    const decoded = Option.flatMap(raw, Schema.decodeUnknownOption(ConfigFile.mapFields(Struct.pick([key]))))

    const picked: Partial<ConfigFile> | undefined = Option.getOrUndefined(decoded)

    return picked?.[key]
  })
