import { Schema } from "effect"

import { MachineKind, MachineLoad } from "./machine.ts"
import { Info as SecretInfo } from "./secret.ts"
import { RuntimeRow, Update } from "./server.ts"
import { HarnessModel } from "./session.ts"

const Cursor = Schema.Struct({ next: Schema.optional(Schema.String) })

const Stopped = Schema.Struct({
  status: Schema.Literal("stopped"),
  socket: Schema.String,
  log: Schema.String,
})

const Running = Schema.Struct({
  status: Schema.Literal("running"),
  pid: Schema.NullOr(Schema.Number),
  instance: Schema.NullOr(Schema.String),
  command: Schema.NullOr(Schema.Array(Schema.String)),
  startedAt: Schema.NullOr(Schema.Number),
  version: Schema.String,
  sameVersion: Schema.Boolean.annotate({ description: "Whether vibestd runs the same version as this vibest" }),
  protocol: Schema.NullOr(Schema.Number),
  machineKind: Schema.NullOr(MachineKind),
  update: Schema.NullOr(Update),
  socket: Schema.String,
  log: Schema.String,
  recordedPid: Schema.NullOr(Schema.Number).annotate({ description: "The pid the vibest home records for vibestd" }),
  load: Schema.optionalKey(MachineLoad),
})

export const ServerStatus = Schema.Union([Stopped, Running])

export const CLI_OUTPUTS = {
  Removed: Schema.Struct({ removed: Schema.String.annotate({ description: "What was removed, as it was named" }) }),
  SkillList: Schema.Struct({
    data: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
    cursor: Cursor,
  }),
  SecretPresence: Schema.Record(Schema.String, Schema.Boolean).annotate({
    description:
      "Each name asked for, and whether a secret of that name exists; the exit status is 1 when one does not",
  }),
  SecretInfo,
  ServerStatus,
  Status: Schema.Struct({
    client: Schema.Struct({ version: Schema.String, command: Schema.Array(Schema.String) }),
    server: ServerStatus,
    runtimes: Schema.NullOr(Schema.Array(RuntimeRow)),
  }),
  AllHarnessModels: Schema.Struct({
    data: Schema.Array(
      Schema.Struct({
        harness: Schema.String,
        data: Schema.optionalKey(Schema.Array(HarnessModel)),
        error: Schema.optionalKey(
          Schema.String.annotate({ description: "Why this harness's models could not be listed" }),
        ),
      }),
    ),
    cursor: Cursor,
  }),
} as const
