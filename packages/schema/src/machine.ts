import { Schema, Struct } from "effect"

import { AgentFrom } from "./event.ts"

export class MachineFailed extends Schema.TaggedError<MachineFailed>()(
  "MachineFailed",
  { message: Schema.String },
  { httpApiStatus: 502 },
) {}

export class MachineNotFound extends Schema.TaggedError<MachineNotFound>()(
  "MachineNotFound",
  {
    machine: Schema.String,
    machines: Schema.Array(Schema.String),
    message: Schema.String,
  },
  { httpApiStatus: 404 },
) {
  static of({ machine, machines }: { readonly machine: string; readonly machines: ReadonlyArray<string> }) {
    const known = machines.length === 0 ? "none is added (vibest machine add)" : `machines: ${machines.join(", ")}`

    return new MachineNotFound({ machine, machines, message: `unknown machine ${JSON.stringify(machine)}; ${known}` })
  }
}

export const MachineState = Schema.Literals(["connecting", "connected", "needs_login", "needs_update", "unreachable"])

export type MachineState = typeof MachineState.Type

export class MachineUnavailable extends Schema.TaggedError<MachineUnavailable>()(
  "MachineUnavailable",
  {
    machine: Schema.String,
    state: MachineState,
    message: Schema.String,
  },
  { httpApiStatus: 503 },
) {}

export class MachineIncompatible extends Schema.TaggedError<MachineIncompatible>()(
  "MachineIncompatible",
  {
    machine: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 409 },
) {}

export class AlreadyAdded extends Schema.TaggedError<AlreadyAdded>()(
  "AlreadyAdded",
  {
    machine: Schema.String,
    id: Schema.String,
  },
  { httpApiStatus: 409 },
) {
  override get message() {
    return `this is the vibestd already added as ${this.machine} (${this.id.slice(0, 8)}); use that name`
  }
}

export const MACHINE_KINDS = ["server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"] as const

export const MachineKind = Schema.Literals(MACHINE_KINDS)

export type MachineKind = typeof MachineKind.Type

export const MachineNote = Schema.Struct({
  plugin: Schema.optional(Schema.String),
  message: Schema.String,
  fix: Schema.optional(Schema.String),
})

export type MachineNote = typeof MachineNote.Type

export const RuntimeThere = Schema.Struct({
  kind: Schema.String,
  status: Schema.Literals(["online", "offline", "blocked"]),
  reason: Schema.optional(Schema.String),
  link: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})

export type RuntimeThere = typeof RuntimeThere.Type

export const RuntimeView = Schema.Struct({
  kind: Schema.String,
  status: RuntimeThere.fields.status,
  reason: Schema.optional(Schema.String),
  here: Schema.Struct({
    visible: Schema.Boolean,
    as: Schema.optional(Schema.String),
    note: Schema.optional(Schema.String),
  }),
})

export type RuntimeView = typeof RuntimeView.Type

export const MachineLoad = Schema.Struct({
  sampledAt: Schema.Number,
  cpu: Schema.Struct({ count: Schema.Number, utilization: Schema.NullOr(Schema.Number) }),
  memory: Schema.Struct({ total: Schema.Number, available: Schema.Number }),
  executions: Schema.Struct({ working: Schema.Number }),
})

export type MachineLoad = typeof MachineLoad.Type

export const MachineInfo = Schema.Struct({
  name: Schema.String,
  target: Schema.String,
  id: Schema.String,
  state: MachineState,
  since: Schema.Number,
  why: Schema.optional(Schema.String),
  connectedAt: Schema.Number,
  vibestd: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  kind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(RuntimeView)),
  runtimesAt: Schema.optional(Schema.Number),
  notes: Schema.optional(Schema.Array(Schema.Struct({ ...MachineNote.fields, at: Schema.Number }))),
})

export type MachineInfo = typeof MachineInfo.Type

export const ListedMachine = MachineInfo.mapFields(Struct.pick(["name", "state", "since", "why", "kind"]))

export type ListedMachine = typeof ListedMachine.Type

export class NoProject extends Schema.TaggedError<NoProject>()(
  "NoProject",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

export class NoCommit extends Schema.TaggedError<NoCommit>()(
  "NoCommit",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}

export const OUTBOX_ITEM_MAX = 1024 * 1024

export const PROMPT_MAX = 1024 * 1024

export class PromptTooLarge extends Schema.TaggedError<PromptTooLarge>()(
  "PromptTooLarge",
  { bytes: Schema.Number },
  { httpApiStatus: 422 },
) {
  override get message() {
    return `the prompt is ${this.bytes} bytes; another machine takes at most ${PROMPT_MAX} bytes (1 MiB)`
  }
}

export const OutboxItem = Schema.Struct({
  id: Schema.String,
  sessionId: Schema.String,
  recipient: Schema.String,
  kind: Schema.Literals(["send", "notice"]),
  content: Schema.String,
  actor: Schema.optional(AgentFrom),
  cut: Schema.optional(Schema.Boolean),
})

export type OutboxItem = typeof OutboxItem.Type
