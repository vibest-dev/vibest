import { Schema } from "effect"

import { Id, Name } from "./environment-id.ts"
import { GuidedError } from "./error.ts"
import { ephemeral, SessionActor } from "./event.ts"
import { RequestId } from "./id.ts"
import { Runtime } from "./runtime.ts"
import { Id as SessionId } from "./session-id.ts"

export * as Environment from "./environment.ts"

export { Id, Name }

export class EnvironmentFailed extends GuidedError<EnvironmentFailed>()(
  "EnvironmentFailed",
  { message: Schema.String },
  502,
  () => ({
    action:
      "The call may have run on the other environment: check its effect there before retrying a write; `vibest ls` shows each environment's status.",
  }),
) {}

export class EnvironmentNotFound extends GuidedError<EnvironmentNotFound>()(
  "EnvironmentNotFound",
  {
    environmentId: Id,
    known: Schema.Array(Id),
    message: Schema.String,
  },
  404,
  (e) =>
    e.known.length === 0
      ? { action: "Add the environment (`vibest environment add --help` shows how)." }
      : { action: "Use one of the listed environment IDs." },
) {
  static of(environmentId: Id, known: ReadonlyArray<Id>) {
    return new EnvironmentNotFound({
      environmentId,
      known,
      message: `unknown environment ${environmentId}; ${known.length === 0 ? "none added" : "known: " + known.join(", ")}`,
    })
  }
}

export const EnvironmentStatus = Schema.Literals([
  "connecting",
  "connected",
  "needs_login",
  "needs_upgrade",
  "unreachable",
])

export type EnvironmentStatus = typeof EnvironmentStatus.Type

const TargetType = Schema.Literals(["ssh", "iroh"])

export const loginAction = (environment: string) =>
  `Ask the user to sign in on ${environment} (\`vibest environment login ${environment}\`).`

export const upgradeAction = (environment: string) =>
  `Update the side the message names (\`vibest upgrade\` here, \`vibest environment upgrade ${environment}\` there).`

export class EnvironmentUnavailable extends GuidedError<EnvironmentUnavailable>()(
  "EnvironmentUnavailable",
  {
    environmentId: Schema.optional(Id),
    status: EnvironmentStatus,
    targetType: Schema.optional(TargetType),
    message: Schema.String,
  },
  503,
  (e) => {
    if (e.environmentId === undefined)
      return e.status === "needs_login"
        ? { action: "Ask the user to set up SSH login, then add the environment again.", actionBy: "user" }
        : e.targetType === "iroh"
          ? {
              action:
                "Do what the message says and add the environment again; for a new code, ask the user to run `vibest environment invite` there.",
            }
          : { action: "Check the SSH destination and try adding the environment again." }

    switch (e.status) {
      case "needs_login":
        return { action: loginAction(e.environmentId), actionBy: "user" }
      case "needs_upgrade":
        return { action: `Update ${e.environmentId} (\`vibest environment upgrade ${e.environmentId}\`).` }
      case "connecting":
        return {
          action: `Retry in a few seconds; ${e.environmentId} is connecting. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
        }
      case "unreachable":
        return {
          action: `Retry once ${e.environmentId} is reachable. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
        }
      case "connected":
        return {
          action: `The call may already have reached ${e.environmentId}. Check its effect there before retrying a write; \`vibest ls\` shows each environment's status.`,
        }
    }
  },
) {}

export class EnvironmentIncompatible extends GuidedError<EnvironmentIncompatible>()(
  "EnvironmentIncompatible",
  {
    environmentId: Schema.optional(Id),
    targetType: Schema.optional(TargetType),
    message: Schema.String,
  },
  409,
  (e) => ({
    action:
      e.environmentId !== undefined
        ? upgradeAction(e.environmentId)
        : e.targetType === "iroh"
          ? "Install the same version on both machines (`vibest upgrade`), then use the code again."
          : "Install the same version on the SSH destination and add the environment again.",
  }),
) {}

export class EnvironmentAlreadyAdded extends GuidedError<EnvironmentAlreadyAdded>()(
  "EnvironmentAlreadyAdded",
  {
    name: Name,
    environmentId: Id,
  },
  409,
  (e) => ({
    message: `this is the vibestd already added as ${e.name} (${e.environmentId})`,
    action: `Use environment ID ${e.environmentId}.`,
  }),
) {}

export class EnvironmentInviteFailed extends GuidedError<EnvironmentInviteFailed>()(
  "EnvironmentInviteFailed",
  { message: Schema.String },
  503,
  () => ({
    action: "Check this machine's internet connection, then run `vibest environment invite` again.",
    actionBy: "user",
  }),
) {}

export class EnvironmentUpgradeFailed extends GuidedError<EnvironmentUpgradeFailed>()(
  "EnvironmentUpgradeFailed",
  { message: Schema.String },
  409,
  () => ({ action: "Fix what the message names, then run `vibest environment upgrade` again." }),
) {}

export class GuestNotFound extends GuidedError<GuestNotFound>()(
  "GuestNotFound",
  { environmentId: Id, known: Schema.Array(Id), message: Schema.String },
  404,
  () => ({ action: "Use the ID of one that `vibest environment ls` lists under guests or phones.", actionBy: "user" }),
) {
  static of(environmentId: Id, known: ReadonlyArray<Id>) {
    return new GuestNotFound({
      environmentId,
      known,
      message: `${environmentId} has no access here; ${known.length === 0 ? "there are none" : "guests: " + known.join(", ")}`,
    })
  }
}

export const ENVIRONMENT_KINDS = ["server", "cloud", "linux", "desktop", "laptop", "mac-mini", "mac-studio"] as const

export const EnvironmentKind = Schema.Literals(ENVIRONMENT_KINDS)

export type EnvironmentKind = typeof EnvironmentKind.Type

export const EnvironmentNote = Schema.Struct({
  plugin: Schema.optional(Schema.String),
  message: Schema.String,
  fix: Schema.optional(Schema.String),
})

export type EnvironmentNote = typeof EnvironmentNote.Type

export const EnvironmentLoad = Schema.Struct({
  sampledAt: Schema.Number,
  cpu: Schema.Struct({ count: Schema.Number, utilization: Schema.NullOr(Schema.Number) }),
  memory: Schema.Struct({ total: Schema.Number, available: Schema.Number }),
  executions: Schema.Struct({ working: Schema.Number }),
})

export type EnvironmentLoad = typeof EnvironmentLoad.Type

export const Shown = Schema.Struct({
  runtime: Schema.String,
  visible: Schema.Boolean,
  as: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
}).annotate({ identifier: "EnvironmentShown" })

export type Shown = typeof Shown.Type

export const SshTarget = Schema.Struct({
  type: Schema.Literal("ssh"),
  destination: Schema.NonEmptyString.annotate({
    description: "An ssh destination: user@host, user@host:port, or a Host from the ssh config",
  }),
}).annotate({ identifier: "EnvironmentSshTarget" })

export const Target = Schema.Union([
  SshTarget,
  Schema.Struct({ type: Schema.Literal("iroh") }).annotate({
    identifier: "EnvironmentIrohTarget",
    description: "Added with an invite code; reached over iroh by its public key",
  }),
]).annotate({ identifier: "EnvironmentTarget", description: "How this vibestd reaches the environment" })

export type Target = typeof Target.Type

export const Address = Schema.Union([
  SshTarget,
  Schema.Struct({
    type: Schema.Literal("iroh"),
    publicKey: Schema.NonEmptyString,
    relay: Schema.NonEmptyString,
  }),
])

export type Address = typeof Address.Type

export const Info = Schema.Struct({
  name: Name,
  environmentId: Id,
  target: Target,
  status: EnvironmentStatus,
  why: Schema.optional(Schema.String),
  kind: Schema.optional(EnvironmentKind),
  version: Schema.optional(Schema.String),
  runtimes: Schema.optional(Schema.Array(Runtime.Status)),
  here: Schema.optional(Schema.Array(Shown)),
  notes: Schema.optional(Schema.Array(Schema.Struct({ ...EnvironmentNote.fields, at: Schema.Number }))),
}).annotate({ identifier: "EnvironmentInfo" })

export type Info = typeof Info.Type

export const Event = {
  Updated: ephemeral({ type: "environment.updated", schema: { environment: Info } }),
}

export const Report = Schema.Struct({
  environmentId: Id,
  name: Schema.String,
  version: Schema.String,
  kind: Schema.optional(EnvironmentKind),
  runtimes: Schema.optional(Schema.Array(Runtime.Status)),
}).annotate({ identifier: "EnvironmentReport" })

export type Report = typeof Report.Type

export const Added = Schema.Struct({ environment: Info, notes: Schema.Array(EnvironmentNote) }).annotate({
  identifier: "EnvironmentAdded",
})

export type Added = typeof Added.Type

export const Removed = Schema.Struct({ environmentId: Id, name: Name, notes: Schema.Array(EnvironmentNote) }).annotate({
  identifier: "EnvironmentRemoved",
})

export type Removed = typeof Removed.Type

export const Destination = Schema.Union([
  SshTarget,
  Schema.Struct({
    type: Schema.Literal("iroh"),
    code: Schema.NonEmptyString.annotate({
      description: "An invite code that vibest environment invite printed on the other machine",
    }),
  }).annotate({ identifier: "EnvironmentInviteTarget" }),
]).annotate({ identifier: "EnvironmentDestination" })

export type Destination = typeof Destination.Type

export const AddInput = Schema.Struct({ name: Name, target: Destination }).annotate({
  identifier: "EnvironmentAddInput",
})

export const UpgradeInput = Schema.Struct({
  restartAgents: Schema.Boolean.annotate({ description: "Also restart the agents running there on the new version" }),
}).annotate({ identifier: "EnvironmentUpgradeInput" })

export type UpgradeInput = typeof UpgradeInput.Type

export const Invited = Schema.Struct({
  code: Schema.String,
  name: Name.annotateKey({ description: "This environment's name, to add it under on the other machine" }),
  expiresAt: Schema.Number,
  url: Schema.optionalKey(Schema.String).annotateKey({
    description: "The link for the Vibest app on a phone, to show as a QR code. When it or code is used, both end",
  }),
}).annotate({ identifier: "EnvironmentInvited" })

export type Invited = typeof Invited.Type

export const Guest = Schema.Struct({
  environmentId: Id,
  name: Schema.String,
  connected: Schema.Boolean,
  createdAt: Schema.Number,
}).annotate({ identifier: "EnvironmentGuest", description: "An environment that may connect to this one" })

export type Guest = typeof Guest.Type

export const Phone = Schema.Struct({
  phoneId: Id,
  name: Schema.String,
  connected: Schema.Boolean,
  createdAt: Schema.Number,
  usedAt: Schema.Number.annotate({ description: "When it last connected, to the day; 30 days later its access ends" }),
}).annotate({ identifier: "EnvironmentPhone", description: "A phone that may connect to this environment" })

export type Phone = typeof Phone.Type

export const Revoked = Schema.Struct({
  environmentId: Id,
  name: Schema.String,
}).annotate({
  identifier: "EnvironmentRevoked",
})

export type Revoked = typeof Revoked.Type

export const HelloInput = Schema.Struct({
  environmentId: Id,
  name: Schema.String,
  callsMe: Name,
}).annotate({ identifier: "EnvironmentHelloInput" })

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
    message: `the prompt is ${e.bytes} bytes; another environment takes at most ${PROMPT_MAX} bytes (1 MiB)`,
    action: "Shorten the prompt: put the long content in a file in the repository and name the file; nothing was sent.",
  }),
) {}

export const OutboxItem = Schema.Struct({
  itemId: Schema.String,
  requestId: Schema.optional(RequestId),
  sessionId: SessionId,
  recipientSessionId: SessionId,
  type: Schema.Literals(["send", "notice"]),
  text: Schema.String,
  actor: Schema.optional(SessionActor),
})

export type OutboxItem = typeof OutboxItem.Type

export const OutboxAck = Schema.Struct({ itemIds: Schema.Array(Schema.String) }).annotate({ identifier: "OutboxAck" })

export type OutboxAck = typeof OutboxAck.Type
