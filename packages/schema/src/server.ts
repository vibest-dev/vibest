import { Schema } from "effect"

import { MachineKind } from "./machine.ts"
import { Status as RuntimeStatus } from "./runtime.ts"

export * as Server from "./server.ts"

export const Identity = Schema.Struct({
  pid: Schema.optional(Schema.Number),
  instance: Schema.optional(Schema.String),
  command: Schema.optional(Schema.Array(Schema.String)),
  startedAt: Schema.optional(Schema.Number),
})

export type Identity = typeof Identity.Type

export const Update = Schema.Struct({
  checked: Schema.NullOr(Schema.Number),
  latest: Schema.NullOr(Schema.String),
  checking: Schema.Boolean,
}).annotate({ identifier: "ServerUpdate" })

export type Update = typeof Update.Type

export const NOT_CHECKED: Update = { checked: null, latest: null, checking: false }

export const Info = Schema.Struct({
  protocol: Schema.optional(Schema.Number),
  version: Schema.String,
  machineKind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(RuntimeStatus)),
  update: Schema.optional(Update),
  ...Identity.fields,
  capabilities: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  generation: Schema.optional(Schema.Number),
  remote: Schema.optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "ServerInfo" })

export type Info = typeof Info.Type

export const Concurrency = Schema.Struct({
  max: Schema.NullOr(Schema.Number),
  problems: Schema.Array(Schema.String),
  unsupported: Schema.Array(Schema.String),
}).annotate({ identifier: "ServerConcurrency" })

export const RequestCount = Schema.Struct({
  method: Schema.String,
  route: Schema.String,
  status: Schema.Number,
  count: Schema.Number,
}).annotate({ identifier: "ServerRequestCount" })

export const StopInput = Schema.Struct({ instance: Schema.String }).annotate({ identifier: "ServerStopInput" })

export const Stopped = Schema.Struct({ instance: Schema.String }).annotate({ identifier: "ServerStopped" })
