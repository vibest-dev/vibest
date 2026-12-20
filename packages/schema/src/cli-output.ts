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
  kind: Schema.NullOr(EnvironmentKind),
  update: Schema.NullOr(Update),
  socket: Schema.String,
  log: Schema.String,
  recordedPid: Schema.NullOr(Schema.Number).annotate({ description: "The pid the vibest home records for vibestd" }),
  load: Schema.optionalKey(EnvironmentLoad),
})

export const ServerStatus = Schema.Union([Stopped, Running])

const DoctorIssue = Schema.Struct({
  subject: Schema.String,
  message: Schema.String,
  fix: Schema.optionalKey(Schema.String),
})

export const Doctor = Schema.Struct({
  ok: Schema.Boolean.annotate({ description: "No issues; vibest doctor exits 1 otherwise" }),
  version: Schema.String,
  vibestd: Schema.Struct({
    state: Schema.Literals(["running", "started", "incompatible", "not running"]),
    version: Schema.optionalKey(Schema.String),
    pid: Schema.optionalKey(Schema.Number),
  }),
  defaults: Schema.Struct({
    agent: Schema.NullOr(Schema.String),
    harness: Schema.NullOr(Schema.String),
    runtime: Schema.NullOr(Schema.String),
  }).annotate({ description: "defaultVibestAgent, defaultVibestHarness and defaultVibestRuntime; null when unset" }),
  harnesses: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      state: Schema.Literals(["ready", "failed", "outdated", "missing", "setup", "plugin"]),
      models: Schema.optionalKey(Schema.Number),
      defaultModel: Schema.optionalKey(Schema.String),
      fix: Schema.optionalKey(Schema.String),
    }),
  ),
  runtimes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      version: Schema.optionalKey(Schema.String),
      state: Schema.String,
      optional: Schema.Boolean.annotate({
        description: "Not running while another runtime works, so not an issue",
      }),
      fix: Schema.optionalKey(Schema.String),
      hooks: Schema.optionalKey(Schema.Array(Schema.Struct({ harness: Schema.String, state: Schema.String }))),
    }),
  ),
  agents: Schema.Array(Schema.String),
  plugins: Schema.Struct({ yours: Schema.Array(Schema.String), builtin: Schema.Number }),
  issues: Schema.Array(DoctorIssue),
})

export const CLI_OUTPUTS = {
  Doctor,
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
