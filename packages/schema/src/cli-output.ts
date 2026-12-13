import { Schema } from "effect"

import { EnvironmentKind, EnvironmentLoad } from "./environment.ts"
import { PageCursor } from "./page.ts"
import { Cloned } from "./project.ts"
import { Info as ServerInfo, Update } from "./server.ts"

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
  machineKind: Schema.NullOr(EnvironmentKind),
  update: Schema.NullOr(Update),
  socket: Schema.String,
  log: Schema.String,
  recordedPid: Schema.NullOr(Schema.Number).annotate({ description: "The pid the vibest home records for vibestd" }),
  load: Schema.optionalKey(EnvironmentLoad),
})

export const ServerStatus = Schema.Union([Stopped, Running])

export const CLI_OUTPUTS = {
  ProjectCloned: Cloned,
  SkillList: Schema.Struct({
    data: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
    cursor: PageCursor,
  }),
  ServerStatus,
  Status: Schema.Struct({
    client: Schema.Struct({ version: Schema.String, command: Schema.Array(Schema.String) }),
    server: Schema.NullOr(ServerInfo).annotate({
      description: "vibestd's server.ping answer; null when it is not running",
    }),
    load: Schema.NullOr(EnvironmentLoad).annotate({
      description: "This machine's load; null when vibestd is not running",
    }),
  }),
} as const
