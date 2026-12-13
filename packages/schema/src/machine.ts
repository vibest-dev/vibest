import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral, SessionActor } from "./event.ts"
import { MachineName, sessionSlot } from "./id.ts"
import { Name as AcceptedMachineName } from "./machine-name.ts"
import { Runtime } from "./runtime.ts"

export * as Machine from "./machine.ts"

export const Name = AcceptedMachineName

export type Name = typeof Name.Type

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
      ? { action: "Add the machine (`vibest machine add <name> <target>`)." }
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

export const MachineStatus = Schema.Literals(["connecting", "connected", "needs_login", "needs_upgrade", "unreachable"])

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
      case "needs_upgrade":
        return { action: `Update ${e.machine} (\`vibest machine upgrade ${e.machine}\`).` }
      case "connecting":
        return {
          action: `Retry in a few seconds; ${e.machine} is connecting. Check its effect there before retrying a write; \`vibest ls\` shows each machine's status.`,
        }
      case "unreachable":
        return {
          action: `Retry once ${e.machine} is reachable. Check its effect there before retrying a write; \`vibest ls\` shows each machine's status.`,
        }
      case "connected":
        return {
          action: `The call may already have reached ${e.machine}. Check its effect there before retrying a write; \`vibest ls\` shows each machine's status.`,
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
    action: `Update the side the message names (\`vibest upgrade\` here, \`vibest machine upgrade ${e.machine}\` there).`,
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

export const MachineLoad = Schema.Struct({
  sampledAt: Schema.Number,
  cpu: Schema.Struct({ count: Schema.Number, utilization: Schema.NullOr(Schema.Number) }),
  memory: Schema.Struct({ total: Schema.Number, available: Schema.Number }),
  executions: Schema.Struct({ working: Schema.Number }),
})

export type MachineLoad = typeof MachineLoad.Type

export const Shown = Schema.Struct({
  runtime: Schema.String,
  visible: Schema.Boolean,
  as: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
}).annotate({ identifier: "MachineShown" })

export type Shown = typeof Shown.Type

export const Target = Schema.Struct({
  type: Schema.Literal("ssh"),
  destination: Schema.NonEmptyString.annotate({
    description: "An ssh destination: user@host, user@host:port, or a Host from the ssh config",
  }),
}).annotate({ identifier: "MachineTarget", description: "How this vibestd reaches the machine" })

export type Target = typeof Target.Type

export const Info = Schema.Struct({
  name: Schema.String,
  machineId: Schema.String,
  target: Target,
  status: MachineStatus,
  why: Schema.optional(Schema.String),
  kind: Schema.optional(MachineKind),
  version: Schema.optional(Schema.String),
  runtimes: Schema.optional(Schema.Array(Runtime.Status)),
  here: Schema.optional(Schema.Array(Shown)),
  notes: Schema.optional(Schema.Array(Schema.Struct({ ...MachineNote.fields, at: Schema.Number }))),
}).annotate({ identifier: "MachineInfo" })

export type Info = typeof Info.Type

export const Event = {
  Updated: ephemeral({ type: "machine.updated", schema: { machine: Info } }),
}

export const Report = Schema.Struct({
  machineId: Schema.String,
  name: Schema.String,
  version: Schema.String,
  kind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(Runtime.Status)),
}).annotate({ identifier: "MachineReport" })

export type Report = typeof Report.Type

export const Added = Schema.Struct({ machine: Info, notes: Schema.Array(MachineNote) }).annotate({
  identifier: "MachineAdded",
})

export type Added = typeof Added.Type

export const Removed = Schema.Struct({ machine: MachineName, notes: Schema.Array(MachineNote) }).annotate({
  identifier: "MachineRemoved",
})

export type Removed = typeof Removed.Type

export const AddInput = Schema.Struct({ name: MachineName, target: Target }).annotate({
  identifier: "MachineAddInput",
})

export const HelloInput = Schema.Struct({
  machineId: Schema.String,
  name: Schema.String,
  callsMe: Schema.String,
}).annotate({ identifier: "MachineHelloInput" })

export class NoProject extends GuidedError<NoProject>()("NoProject", { message: Schema.String }, 422, () => ({
  action:
    "Name the project or repositories the message asks for (`vibest run --project <id>` or `--with`), then run again; no session was started.",
})) {}

export class NoCommit extends GuidedError<NoCommit>()("NoCommit", { message: Schema.String }, 422, () => ({
  action: "Commit in the repository the message names, then run again; no session was started.",
})) {}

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
  sessionId: sessionSlot(Schema.String),
  recipientSessionId: sessionSlot(Schema.String),
  type: Schema.Literals(["send", "notice"]),
  text: Schema.String,
  actor: Schema.optional(SessionActor),
})

export type OutboxItem = typeof OutboxItem.Type

export const OutboxAck = Schema.Struct({ itemIds: Schema.Array(Schema.String) }).annotate({ identifier: "OutboxAck" })

export type OutboxAck = typeof OutboxAck.Type
