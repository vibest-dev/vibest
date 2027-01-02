import { Schema } from "effect"

import { Environment, EnvironmentNote } from "./environment.ts"
import { GuidedError } from "./error.ts"
import { Actor, ephemeral, ExecutionOutcome, SessionActor } from "./event.ts"
import { ProjectId, RequestId } from "./id.ts"
import { Routing } from "./plugin.ts"
import { Id, Ref, Selector } from "./session-id.ts"
import { ContextUsage, InUse, Switch } from "./session-model.ts"
import { Terminal } from "./terminal.ts"
import { Text } from "./text.ts"

export * as Session from "./session.ts"

export { Id, Ref, Selector }

export const AgentStatus = Schema.Literals(["idle", "working", "blocked", "done", "error", "unknown"])

export type AgentStatus = typeof AgentStatus.Type

export const State = Schema.Literals(["queued", "running", "open", "stopped", "archived"]).annotate({
  identifier: "SessionState",
})

export type State = typeof State.Type

export const Execution = Schema.Struct({
  executionId: Schema.Number,
  outcome: Schema.NullOr(ExecutionOutcome),
  summary: Schema.String,
  endedAt: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "SessionExecution" })

export type Execution = typeof Execution.Type

export const Needs = Schema.Literals(["answer", "look"]).annotate({ identifier: "SessionNeeds" })

export type Needs = typeof Needs.Type

export const Info = Schema.Struct({
  ...Ref.fields,
  projectId: ProjectId,
  parentSessionId: Schema.NullOr(Id),
  remoteParent: Schema.optional(Ref).annotateKey({
    description:
      "The session on another environment that started this one, whose `parentSessionId` is then null. Left out when no session of another environment did, and by a vibestd that does not say it",
  }),
  title: Schema.String,
  agent: Schema.String,
  harness: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  variant: Schema.optional(Schema.NullOr(Schema.String)).annotateKey({
    description: "The effort in use; null when the harness does not say",
  }),
  runtime: Schema.String,
  routing: Schema.optional(Routing),
  directory: Schema.String,
  terminal: Schema.NullOr(Terminal),
  to: Schema.Array(Ref),
  task: Schema.NullOr(Schema.String),
  execution: Schema.NullOr(Execution),
  state: State,
  needs: Schema.optional(Schema.NullOr(Needs)).annotateKey({
    description:
      "What the session needs from the user: an answer (a permission prompt or an open attention item), a look (it finished and nobody has looked yet) or, when null, nothing. A vibestd that does not keep it leaves it out",
  }),
  createdAt: Schema.Number,
  activeAt: Schema.Number,
  turnStartedAt: Schema.optional(Schema.NullOr(Schema.Number)).annotateKey({
    description: "When the turn that runs now began; null when none does. A vibestd that does not say it leaves it out",
  }),
}).annotate({ identifier: "SessionInfo" })

export type Info = typeof Info.Type

export const Git = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("known"),
    branch: Schema.String,
    pushed: Schema.Boolean,
    saved: Schema.Boolean,
    why: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("unknown"), error: Schema.String }),
]).annotate({ identifier: "SessionGit" })

export type Git = typeof Git.Type

export const Status = Schema.Struct({
  ...Ref.fields,
  status: AgentStatus,
  git: Schema.NullOr(Git),
}).annotate({ identifier: "SessionStatus" })

export type Status = typeof Status.Type

export const Statuses = Schema.Record(Id, Status).annotate({ identifier: "SessionStatuses" })

export type Statuses = typeof Statuses.Type

export const Reply = Schema.Struct({
  executionId: Schema.Number,
  outcome: ExecutionOutcome,
  text: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.String),
  endedAt: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "SessionReply" })

export type Reply = typeof Reply.Type

export const Result = Schema.Struct({
  session: Info,
  reply: Schema.NullOr(Reply),
}).annotate({ identifier: "SessionResult" })

export type Result = typeof Result.Type

const written = {
  sessionId: Id,
  ordinal: Schema.Int.annotate({
    description: "Numbers the texts and the reasoning of a turn, from 0 for the first that a client followed",
  }),
}

export const Event = {
  Updated: ephemeral({ type: "session.updated", schema: { session: Info } }),
  Removed: ephemeral({ type: "session.removed", schema: { sessionId: Id, projectId: ProjectId } }),
  Status: ephemeral({ type: "session.status", schema: { status: Status } }),
  MessageUpdated: ephemeral({ type: "session.message.updated", schema: { sessionId: Id } }),
  TextStarted: ephemeral({ type: "session.text.started", schema: written }),
  TextDelta: ephemeral({ type: "session.text.delta", schema: { ...written, delta: Schema.String } }),
  TextEnded: ephemeral({ type: "session.text.ended", schema: written }),
  ReasoningStarted: ephemeral({ type: "session.reasoning.started", schema: written }),
  ReasoningEnded: ephemeral({ type: "session.reasoning.ended", schema: written }),
  ModelSelected: ephemeral({ type: "session.model.selected", schema: { sessionId: Id, model: InUse } }),
  UsageUpdated: ephemeral({
    type: "session.usage.updated",
    schema: { sessionId: Id, usage: Schema.NullOr(ContextUsage) },
  }),
}

export const ExecutionState = Schema.Literals([
  "none",
  "open",
  "completed",
  "failed",
  "interrupted",
  "lost",
  "not_started",
])

export type ExecutionState = typeof ExecutionState.Type

export const InboxStatus = Schema.Literals(["pending", "delivering", "delivered", "failed", "dropped"])

export type InboxStatus = typeof InboxStatus.Type

export { canonicalTarget, formatTerminalTarget, Terminal, TerminalTarget } from "./terminal.ts"

export const RuntimeLocation = Schema.Union([
  Schema.Struct({ socketPath: Schema.String }),
  Schema.Struct({ session: Schema.String }),
])

export type RuntimeLocation = typeof RuntimeLocation.Type

export const Delivery = Schema.Literals(["steer", "queue"])

export type Delivery = typeof Delivery.Type

export const InboxActor = Schema.Union([
  Actor,
  Schema.Struct({
    type: Schema.Literal("unresolved"),
    sessionId: Schema.String,
    environmentName: Schema.optionalKey(Schema.String),
    agent: Schema.optionalKey(Schema.String),
    title: Schema.optionalKey(Schema.String),
  }),
])

export const InboxRow = Schema.Struct({
  id: Schema.Number,
  sender: InboxActor,
  recipient: Schema.NullOr(Schema.String),
  text: Schema.String,
  status: InboxStatus,
  delivery: Delivery,
})

export type InboxRow = typeof InboxRow.Type

export const Detail = Schema.Struct({
  sender: InboxActor,
  text: Schema.String,
  written: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "The person wrote these words themselves: neither an answer to an attention item nor an automation's",
  }),
})

export type Detail = typeof Detail.Type

const PREVIEW = 120

const titledSender = (agent: string) => (agent === "" ? "" : `${agent.charAt(0).toUpperCase()}${agent.slice(1)}`)

const sessionHead = (sender: SessionActor) => {
  const label = [sender.agent ? `@${titledSender(sender.agent)}` : "", sender.title].filter(Boolean).join(" · ")

  return label ? `Message from ${label} (${sender.sessionId})` : `Message from ${sender.sessionId}`
}

export const senderHead = (sender: Detail["sender"]) => {
  switch (sender.type) {
    case "vibest":
      return "Message from Vibest"
    case "user":
      return "Message from User"
    case "plugin":
      return `Message from Vibest · ${sender.plugin}`
    case "unresolved":
      return `Message from ${sender.sessionId} (unresolved)`
    case "session":
      return sessionHead(sender)
  }
}

export const QueuedEntry = Schema.Struct({ sender: Schema.String, excerpt: Schema.String })

export type QueuedEntry = typeof QueuedEntry.Type

const firstLineOf = (entry: Detail) => Text.firstLine(entry.text.trim())

export const queuedEntry = (entry: Detail): QueuedEntry => ({
  sender: senderHead(entry.sender),
  excerpt: Text.cut(firstLineOf(entry), PREVIEW),
})

const formatQueued = (entries: ReadonlyArray<QueuedEntry>) =>
  entries.map((entry) => `${entry.sender}\n${entry.excerpt}`).join("\n\n")

const deliveredEntry = (entry: Detail) => {
  switch (entry.sender.type) {
    case "session":
    case "unresolved":
      return senderHead(entry.sender)
    case "vibest":
      return `${senderHead(entry.sender)}\n${firstLineOf(entry)}`
    case "user":
    case "plugin":
      return formatQueued([queuedEntry(entry)])
  }
}

export const formatDelivery = (detail: ReadonlyArray<Detail>) => detail.map(deliveredEntry).join("\n\n")

export const Taken = Schema.Struct({
  messageIds: Schema.Array(Schema.Number),
  content: Schema.String,
  detail: Schema.Array(Detail),
  command: Schema.optionalKey(Schema.Struct({ name: Schema.String, text: Schema.String })).annotateKey({
    description: "The message is this command of the harness: run it in place of a prompt",
  }),
})

export type Taken = typeof Taken.Type

export const Accepted = Schema.Struct({ executionId: Schema.Number })

export const Rewind = Schema.Struct({
  rewindId: Schema.String,
  anchor: Schema.String.annotate({ description: "The harness's own id of the person's message to go back before" }),
}).annotate({
  identifier: "InboxRewind",
  description:
    "Leave this message and everything after it out of the conversation, files as they are, then tell hook.state that it is rewound",
})

export type Rewind = typeof Rewind.Type

export const InboxSignal = Schema.Union([
  Schema.Struct({
    type: Schema.tag("wake"),
    switchModel: Schema.optionalKey(Switch).annotateKey({ description: "To do before the next take" }),
    rewind: Schema.optionalKey(Rewind).annotateKey({ description: "To do before the next take" }),
  }),
  Schema.Struct({ type: Schema.tag("interrupt"), executionId: Schema.Number }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "Inbox.Signal" }))

export type InboxSignal = typeof InboxSignal.Type

export const InboxTakeInput = Schema.Struct({
  turn: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Take while a turn runs: only steered messages, for the open execution",
  }),
  wake: Schema.optionalKey(Schema.String).annotate({
    description:
      "The id in the wake line vibestd typed after a refused submit: take the next batch for the turn it starts",
  }),
})

export const InboxWaited = Schema.Struct({
  ready: Schema.Boolean,
  interruptExecutionId: Schema.optionalKey(Schema.Number),
  switchModel: Schema.optionalKey(Switch),
  rewind: Schema.optionalKey(Rewind),
})

export type HarnessId = string

export const addPluginHint =
  "a harness comes from a plugin: add one that provides it to `plugins` in vibest.json in the vibest home"

export class RuntimeUnreachable extends GuidedError<RuntimeUnreachable>()(
  "RuntimeUnreachable",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  503,
  () => ({ action: "Retry once the session's terminal runtime answers; `vibest doctor` shows the runtimes it sees." }),
) {}

export class NoRuntime extends GuidedError<NoRuntime>()("NoRuntime", { message: Schema.String }, 503, () => ({
  action:
    "Ask the user to start vibest inside a terminal runtime (herdr, hc or Rex); `vibest doctor` shows what is detected.",
  actionBy: "user",
})) {}

export class RuntimeIncompatible extends GuidedError<RuntimeIncompatible>()(
  "RuntimeIncompatible",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  409,
  () => ({
    action: "Ask the user to update the runtime the message names; `vibest doctor` shows its version.",
    actionBy: "user",
  }),
) {}

export class SessionNotFound extends GuidedError<SessionNotFound>()(
  "SessionNotFound",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  404,
  () => ({
    action: "Run vibest ls --stopped and use a listed session id; for another computer add --environment <name>.",
  }),
) {}

export class AmbiguousSession extends GuidedError<AmbiguousSession>()(
  "AmbiguousSession",
  {
    prefix: Schema.String,
    matches: Schema.Array(Schema.String),
  },
  409,
  (e) => ({
    message: `${e.prefix} matches ${e.matches.join(", ")}`,
    action: "Retry with more characters of the session id.",
  }),
) {}

export class ProjectMoveRefused extends GuidedError<ProjectMoveRefused>()(
  "ProjectMoveRefused",
  {
    message: Schema.String,
  },
  403,
  () => ({ action: "" }),
) {}

export class RequestConflict extends GuidedError<RequestConflict>()(
  "RequestConflict",
  { message: Schema.String },
  409,
  () => ({ action: "Check the original request and its sender before submitting another request." }),
) {}

export class ExecutionAllocationFailed extends GuidedError<ExecutionAllocationFailed>()(
  "ExecutionAllocationFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({
    action:
      "Check `vibest ls` before retrying: the session may exist without a running execution; `vibest doctor` shows the runtime.",
  }),
) {}

export class SessionArchiveRefused extends GuidedError<SessionArchiveRefused>()(
  "SessionArchiveRefused",
  {
    sessionId: Schema.String,
    queued: Schema.Array(QueuedEntry),
  },
  409,
  (e) => ({
    message: `${e.sessionId} has ${e.queued.length} queued message${e.queued.length === 1 ? "" : "s"} it has not taken; archiving drops them:\n\n${formatQueued(e.queued)}`,
    action: `Pass --yes (\`vibest archive --yes ${e.sessionId}\`) to archive it and drop them without telling their senders, or let ${e.sessionId} take them first.`,
  }),
) {}

export class SessionBusy extends GuidedError<SessionBusy>()(
  "SessionBusy",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  409,
  (e) => ({
    action: `Wait for ${e.sessionId} to end its turn, or interrupt it (\`vibest interrupt ${e.sessionId}\`), then retry.`,
  }),
) {}

export class HandoffRefused extends GuidedError<HandoffRefused>()(
  "HandoffRefused",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  422,
  () => ({ action: "" }),
) {}

export class NotReady extends GuidedError<NotReady>()(
  "NotReady",
  {
    sessionId: Schema.String,
    message: Schema.String,
  },
  503,
  () => ({ action: "Retry in a few seconds; the harness is still starting." }),
) {}

export class NoCallingSession extends GuidedError<NoCallingSession>()("NoCallingSession", {}, 422, () => ({
  message: "vibest run is run by an agent in a session, and this caller is not one",
  action: "To start working, run `vibest` in a terminal.",
  actionBy: "user",
})) {}

export class AgentNotFound extends GuidedError<AgentNotFound>()(
  "AgentNotFound",
  {
    agent: Schema.String,
    known: Schema.Array(Schema.Struct({ agentId: Schema.String, description: Schema.String })),
    invalid: Schema.optional(Schema.String),
  },
  404,
  (e) =>
    e.invalid !== undefined
      ? {
          message: `agent definition ${e.agent} is invalid: ${e.invalid}`,
          action: `Fix the definition file of ${e.agent} as the message says, or use another agent (\`vibest agent ls\`).`,
        }
      : {
          message: `no agent definition ${e.agent}; registered: ${e.known.map((d) => `${d.agentId} (${d.description})`).join("; ") || "none"}`,
          action: "Use one of the registered agents.",
        },
) {}

export const runnableNote = (runnable: ReadonlyArray<string>) =>
  runnable.length === 0 ? "" : `; this environment can run: ${runnable.join(", ")}`

export class NoHarnessChosen extends GuidedError<NoHarnessChosen>()(
  "NoHarnessChosen",
  {
    known: Schema.Array(Schema.String),
  },
  422,
  (e) => ({
    message: `no harness to inherit${runnableNote(e.known)}`,
    action:
      "Name a harness: `vibest run --harness <harness> -- <prompt>` for a new session, or `vibest handoff <sessionId> --harness <harness>` for a handoff.",
  }),
) {}

export const NO_RUNTIME_DETECTED = "no runtime was detected in this environment"

export class SessionLaunchFailed extends GuidedError<SessionLaunchFailed>()(
  "SessionLaunchFailed",
  {
    message: Schema.String,
  },
  500,
  () => ({
    action: "Fix the cause the message names and start it again; `vibest ls` shows whether a session was kept.",
  }),
) {}

export class NotInRepository extends GuidedError<NotInRepository>()(
  "NotInRepository",
  { path: Schema.String },
  422,
  (e) => ({
    message: `${e.path} is not inside a git repository`,
    action: "Run it from a git repository's folder; nothing was done.",
  }),
) {}

export const routedBy = (decisions: Readonly<Record<string, string>>) =>
  [...new Set(Object.values(decisions))].filter((by) => by !== "flag" && by !== "stored")

export const describeRun = (s: {
  harness: string
  provider?: string | undefined
  model?: string | undefined
  decisions: Readonly<Record<string, string>>
}) => {
  const deciders = routedBy(s.decisions)
  const by = deciders.length === 0 ? "" : ` (chosen by ${deciders.join(", ")})`

  return [s.harness, s.provider, s.model].filter(Boolean).join(" / ") + by
}

export const HarnessModel = Schema.Struct({
  modelId: Schema.String,
  name: Schema.String,
  default: Schema.Boolean,
  provider: Schema.optionalKey(Schema.String),
  variants: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String }).annotate({ identifier: "Harness.Variant" })),
  ).annotate({ description: "The efforts it can run with, for experimental.session.switchModel" }),
}).annotate({ identifier: "Harness.Model" })

export type HarnessModel = typeof HarnessModel.Type

const FIX_ARGV = "The vibest command that fixes this; a client may run it in a terminal"

export const HarnessStatus = Schema.Union([
  Schema.Struct({ type: Schema.tag("available") }),
  Schema.Struct({ type: Schema.tag("missing"), message: Schema.String }),
  Schema.Struct({
    type: Schema.tag("outdated"),
    message: Schema.String,
    update: Schema.Array(Schema.String).annotate({ description: FIX_ARGV }),
  }),
  Schema.Struct({
    type: Schema.tag("setup"),
    message: Schema.String,
    setup: Schema.Array(Schema.String).annotate({ description: FIX_ARGV }),
  }),
  Schema.Struct({ type: Schema.tag("plugin"), message: Schema.String }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "Harness.Status" }))

export type HarnessStatus = typeof HarnessStatus.Type

export class HarnessUnavailable extends GuidedError<HarnessUnavailable>()(
  "HarnessUnavailable",
  {
    harness: Schema.String,
    message: Schema.String,
    status: Schema.optionalKey(HarnessStatus),
  },
  422,
  (e) => {
    switch (e.status?.type) {
      case "missing":
        return {
          action: `Ask the user to install ${e.harness}, or choose another harness (\`vibest harness ls\`).`,
          actionBy: "user",
        }
      case "outdated":
        return {
          action: `Ask the user to run \`vibest harness upgrade ${e.harness}\`, or choose another harness (\`vibest harness ls\`).`,
          actionBy: "user",
        }
      case "setup":
        return { action: `Ask the user to run \`vibest harness setup ${e.harness}\`.`, actionBy: "user" }
      default:
        return { action: "Choose another harness (`vibest harness ls`), or fix what the message names." }
    }
  },
) {}

export const HarnessListingReason = Schema.Literals(["timeout", "no_list", "failed"]).annotate({
  identifier: "Harness.ListingReason",
})

export type HarnessListingReason = typeof HarnessListingReason.Type

export const HarnessListing = Schema.Union([
  Schema.Struct({ type: Schema.tag("pending") }),
  Schema.Struct({ type: Schema.tag("listed"), listedAt: Schema.Int }),
  Schema.Struct({
    type: Schema.tag("failed"),
    reason: HarnessListingReason,
    message: Schema.String,
    listedAt: Schema.Int,
    retryAt: Schema.Int,
  }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "Harness.Listing" }))

export type HarnessListing = typeof HarnessListing.Type

export const HarnessUpgradeMethod = Schema.Literals(["mise", "bun", "pnpm", "npm", "brew", "self"]).annotate({
  identifier: "Harness.UpgradeMethod",
})

export type HarnessUpgradeMethod = typeof HarnessUpgradeMethod.Type

export const HarnessUpgradePlan = Schema.Union([
  Schema.Struct({
    type: Schema.tag("run"),
    method: HarnessUpgradeMethod,
    path: Schema.String.annotate({ description: "The file vibestd runs, after links" }),
    argv: Schema.Array(Schema.String).annotate({ description: "Program first; run as given" }),
    env: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })).annotate({
      description: "Added to the client's environment for this run",
    }),
    directory: Schema.String.annotate({ description: "The directory to run it in: the vibest home" }),
  }),
  Schema.Struct({
    type: Schema.tag("unknown"),
    path: Schema.String.annotate({ description: "The file vibestd runs, after links" }),
    fix: Schema.String.annotate({ description: "What to print: a command to run, or what to do" }),
  }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "Harness.UpgradePlan" }))

export type HarnessUpgradePlan = typeof HarnessUpgradePlan.Type

export const SwitchModel = Schema.Literals(["session", "default"]).annotate({ identifier: "Harness.SwitchModel" })

export type SwitchModel = typeof SwitchModel.Type

export const HarnessInfo = Schema.Struct({
  harnessId: Schema.String,
  binary: Schema.String,
  version: Schema.optionalKey(Schema.String),
  minVersion: Schema.optionalKey(Schema.String),
  status: HarnessStatus,
  listing: HarnessListing,
  upgrade: Schema.optionalKey(HarnessUpgradePlan).annotate({
    description: "How vibest harness upgrade upgrades it; absent when the harness is missing",
  }),
  switchModel: Schema.optionalKey(Schema.NullOr(SwitchModel)).annotate({
    description:
      "What experimental.session.switchModel changes: the session, or also the harness's default for new sessions; null when only its terminal can switch",
  }),
  editMessages: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Whether experimental.session.message.resend works with it",
  }),
}).annotate({ identifier: "Harness.Info" })

export type HarnessInfo = typeof HarnessInfo.Type

export const HarnessEvent = {
  Updated: ephemeral({ type: "harness.updated", schema: { harness: HarnessInfo } }),
}

export class HarnessNotFound extends GuidedError<HarnessNotFound>()(
  "HarnessNotFound",
  {
    harness: Schema.String,
    known: Schema.Array(Schema.String),
    message: Schema.String,
  },
  404,
  (e) => ({
    action: e.known.length === 0 ? addPluginHint : `Use one of: ${e.known.join(", ")}.`,
    ...(e.known.length === 0 && { actionBy: "user" as const }),
  }),
) {}

export class HarnessListingFailed extends GuidedError<HarnessListingFailed>()(
  "HarnessListingFailed",
  {
    harness: Schema.String,
    reason: HarnessListingReason,
    message: Schema.String,
    listedAt: Schema.Int,
    retryAt: Schema.Int,
  },
  502,
  (e) => ({ action: `Retry after ${new Date(e.retryAt).toISOString()}, when ${e.harness} is listed again.` }),
) {}

export const HarnessSetup = Schema.Struct({
  harness: Schema.String,
  description: Schema.String,
  file: Schema.String,
  before: Schema.NullOr(Schema.String),
  after: Schema.String,
})

export type HarnessSetup = typeof HarnessSetup.Type

export const AgentEntry = Schema.Struct({
  agentId: Schema.String,
  description: Schema.String,
  plugin: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  mcpServers: Schema.optional(Schema.Array(Schema.String)),
  warnings: Schema.optional(Schema.Array(Schema.String)),
})

export type AgentEntry = typeof AgentEntry.Type

export const InvalidAgent = Schema.Struct({
  agentId: Schema.optional(Schema.String),
  source: Schema.String,
  error: Schema.String,
  plugin: Schema.String,
})

export type InvalidAgent = typeof InvalidAgent.Type

const Attachment = Schema.Struct({ name: Schema.String, content: Schema.Uint8ArrayFromBase64 })

export const Attachments = Schema.optional(Schema.Array(Attachment))

export const SEND_FILES_LIMIT_MIB = 25

export const SEND_FILES_LIMIT = SEND_FILES_LIMIT_MIB * 1024 * 1024

export const PersonsFiles = Attachments.annotate({
  description: `Files and pictures of the person, their content whole as base64, ${SEND_FILES_LIMIT_MIB} MiB together: vibest puts them into the session's files folder and names their paths after the text`,
})

export const RunInput = Schema.Struct({
  environmentId: Schema.optional(Environment.Id),
  title: Schema.optional(Schema.String),
  prompt: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  agent: Schema.optional(Schema.String),
  callerEnv: Schema.Record(Schema.String, Schema.String),
  runtimeSessionId: Schema.optional(Schema.String),
  worktreeBase: Schema.optional(Schema.NonEmptyString),
  worktreeSessionId: Schema.optional(Schema.String),
  splitSessionId: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  requestId: Schema.optional(RequestId),
  projectId: Schema.optional(Schema.String),
  files: Attachments,
  from: Schema.optional(Schema.Array(Ref)),
  to: Schema.optional(Schema.Array(Ref)),
  with: Schema.optional(Schema.Array(Ref)),
  issueId: Schema.optional(Schema.String),
}).annotate({ identifier: "SessionRunInput" })

export type RunInput = typeof RunInput.Type

export const SendInput = Schema.Struct({
  text: Schema.String.annotate({ description: "The message text, taken literally" }),
  requestId: Schema.optional(RequestId),
  actor: Schema.optional(SessionActor),
  delivery: Schema.optional(Delivery),
  files: PersonsFiles,
}).annotate({ identifier: "SessionSendInput" })

export type SendInput = typeof SendInput.Type

export class FilesTooLarge extends GuidedError<FilesTooLarge>()(
  "FilesTooLarge",
  { size: Schema.Int, limit: Schema.Int },
  413,
  (e) => ({
    message: `the files are ${(e.size / 1024 / 1024).toFixed(1)} MiB together; a message takes ${SEND_FILES_LIMIT_MIB} MiB`,
    action: "Send fewer or smaller files; nothing was sent.",
    actionBy: "user",
  }),
) {}

export const HandoffInput = Schema.Struct({
  harness: Schema.optional(
    Schema.String.annotate({
      description:
        "The harness to run the session on. Leave it out to keep the current one; then --provider and --model change only what you pass",
    }),
  ),
  provider: Schema.optional(
    Schema.String.annotate({
      description: "The provider. With --harness, leave it out for that harness's default",
    }),
  ),
  model: Schema.optional(
    Schema.String.annotate({
      description:
        "The model. With --harness or --provider, leave it out for the default. See vibest api harness.models",
    }),
  ),
}).annotate({ identifier: "SessionHandoffInput" })

export const ArchiveInput = Schema.Struct({
  keepWorktree: Schema.optional(Schema.Boolean),
  yes: Schema.optional(Schema.Boolean),
}).annotate({
  identifier: "SessionArchiveInput",
})

export const EdgeMutual = Schema.Struct({ type: Schema.tag("mutual"), sessions: Schema.Array(Ref) })

export const EdgeDirected = Schema.Struct({
  type: Schema.tag("directed"),
  from: Schema.Array(Ref),
  to: Schema.Array(Ref),
})

export const EdgeChain = Schema.Struct({ type: Schema.tag("chain"), sessions: Schema.Array(Ref) })

export const EdgeSpec = Schema.Union([EdgeMutual, EdgeDirected, EdgeChain]).pipe(Schema.toTaggedUnion("type"))

export type EdgeSpec = typeof EdgeSpec.Type

export const LinkInput = Schema.Struct({ spec: EdgeSpec }).annotate({ identifier: "SessionLinkInput" })

export const Ack = Schema.Struct({
  sessionId: Id,
  environmentId: Schema.optional(Environment.Id),
  message: Schema.optional(Schema.String),
  notes: Schema.optional(Schema.Array(EnvironmentNote)),
}).annotate({ identifier: "SessionAck" })

export type Ack = typeof Ack.Type

export const Edge = Schema.Struct({ from: Ref, to: Ref }).annotate({ identifier: "SessionEdge" })

export type Edge = typeof Edge.Type

export const Edges = Schema.Struct({ edges: Schema.Array(Edge) }).annotate({ identifier: "SessionEdges" })

export type Edges = typeof Edges.Type

export const Screen = Schema.Struct({
  text: Schema.String,
  terminal: Schema.optional(Terminal),
  view: Schema.optional(Schema.String),
}).annotate({ identifier: "SessionScreen" })

export type Screen = typeof Screen.Type
