import { Schema, Struct } from "effect"

import { GuidedError } from "./error.ts"
import { SessionActor } from "./event.ts"

export class MachineFailed extends GuidedError<MachineFailed>()(
  "MachineFailed",
  { message: Schema.String },
  502,
  () => ({
    action:
      "The call may have run on the other machine: check its effect there before retrying a write; `vibest ls` shows each machine's status.",
  }),
) {}

export class MachineNotFound extends GuidedError<MachineNotFound>()(
  "MachineNotFound",
  {
    machine: Schema.String,
    known: Schema.Array(Schema.String),
    message: Schema.String,
  },
  404,
  (e) =>
    e.known.length === 0
      ? { action: "Ask the user to add the machine (`vibest machine add <name> <target>`).", actionBy: "user" }
      : { action: "Use one of the listed machine names." },
) {
  static of({ machine, machines }: { readonly machine: string; readonly machines: ReadonlyArray<string> }) {
    const known = machines.length === 0 ? "none is added" : `machines: ${machines.join(", ")}`

    return new MachineNotFound({
      machine,
      known: machines,
      message: `unknown machine ${JSON.stringify(machine)}; ${known}`,
    })
  }
}

export const MachineStatus = Schema.Literals(["connecting", "connected", "needs_login", "needs_update", "unreachable"])

export type MachineStatus = typeof MachineStatus.Type

export class MachineUnavailable extends GuidedError<MachineUnavailable>()(
  "MachineUnavailable",
  {
    machine: Schema.String,
    status: MachineStatus,
    message: Schema.String,
  },
  503,
  (e) => {
    switch (e.status) {
      case "needs_login":
        return {
          action: `Ask the user to sign in on ${e.machine} (\`vibest machine login ${e.machine}\`).`,
          actionBy: "user",
        }
      case "needs_update":
        return {
          action: `Ask the user to update ${e.machine} (\`vibest machine upgrade ${e.machine}\`).`,
          actionBy: "user",
        }
      case "connecting":
        return { action: `Retry in a few seconds; ${e.machine} is connecting and nothing was sent.` }
      case "unreachable":
      case "connected":
        return {
          action: `Retry once ${e.machine} is reachable (\`vibest ls\` shows each machine's status); nothing was sent.`,
        }
    }
  },
) {}

export class MachineIncompatible extends GuidedError<MachineIncompatible>()(
  "MachineIncompatible",
  {
    machine: Schema.String,
    message: Schema.String,
  },
  409,
  (e) => ({
    action: `Ask the user to update the side the message names (\`vibest upgrade\` here, \`vibest machine upgrade ${e.machine}\` there).`,
    actionBy: "user",
  }),
) {}

export class MachineAlreadyAdded extends GuidedError<MachineAlreadyAdded>()(
  "MachineAlreadyAdded",
  {
    machine: Schema.String,
    machineId: Schema.String,
  },
  409,
  (e) => ({
    message: `this is the vibestd already added as ${e.machine} (${e.machineId.slice(0, 8)})`,
    action: `Use the name ${e.machine}.`,
  }),
) {}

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
  runtime: Schema.String,
  status: Schema.Literals(["online", "offline", "blocked"]),
  reason: Schema.optional(Schema.String),
  link: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})

export type RuntimeThere = typeof RuntimeThere.Type

export const RuntimeView = Schema.Struct({
  runtime: Schema.String,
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
  machineId: Schema.String,
  status: MachineStatus,
  statusChangedAt: Schema.Number,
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

export const ListedMachine = MachineInfo.mapFields(Struct.pick(["name", "status", "statusChangedAt", "why", "kind"]))

export type ListedMachine = typeof ListedMachine.Type

export class NoProject extends GuidedError<NoProject>()("NoProject", { message: Schema.String }, 422, () => ({
  action:
    "Name the project or repositories the message asks for (`vibest run --project <id>` or `--with`), then run again; no session was started.",
})) {}

export class NoCommit extends GuidedError<NoCommit>()("NoCommit", { message: Schema.String }, 422, () => ({
  action: "Commit in the repository the message names, then run again; no session was started.",
})) {}

export const OUTBOX_ITEM_MAX = 1024 * 1024

export const PROMPT_MAX = 1024 * 1024

export class PromptTooLarge extends GuidedError<PromptTooLarge>()(
  "PromptTooLarge",
  { bytes: Schema.Number },
  422,
  (e) => ({
    message: `the prompt is ${e.bytes} bytes; another machine takes at most ${PROMPT_MAX} bytes (1 MiB)`,
    action: "Shorten the prompt: put the long content in a file in the repository and name the file; nothing was sent.",
  }),
) {}

export const OutboxItem = Schema.Struct({
  itemId: Schema.String,
  sessionId: Schema.String,
  recipientSessionId: Schema.String,
  type: Schema.Literals(["send", "notice"]),
  content: Schema.String,
  actor: Schema.optional(SessionActor),
  truncated: Schema.optional(Schema.Boolean),
})

export type OutboxItem = typeof OutboxItem.Type
