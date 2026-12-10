import { GuidedError } from "@vibest/schema/error"
import { Schema } from "effect"

export const Blocker = Schema.Struct({ id: Schema.String, reason: Schema.String })

export type Blocker = typeof Blocker.Type

export class ProtocolRejected extends GuidedError<ProtocolRejected>()(
  "ProtocolRejected",
  {
    protocol: Schema.Number,
    version: Schema.String,
    message: Schema.String,
    action: Schema.String,
    method: Schema.String,
    callerProtocol: Schema.NullOr(Schema.String),
  },
  409,
  (e) => ({
    action: `Ask the user to run \`vibest upgrade\`, which restarts vibestd and the agents on one version; ${e.method} was not run.`,
    actionBy: "user",
  }),
) {}

export { InvalidRequest } from "@vibest/schema/error"

export class Unauthorized extends GuidedError<Unauthorized>()("Unauthorized", { message: Schema.String }, 401, () => ({
  action: "Send the vibest-token vibestd wrote at its last start; read it again after vibestd restarts.",
})) {}

export class InvalidCaller extends GuidedError<InvalidCaller>()(
  "InvalidCaller",
  {
    method: Schema.String,
    message: Schema.String,
  },
  403,
  (e) => ({
    action: `Call ${e.method} through the vibest CLI or a harness integration, which send the caller headers; nothing was done.`,
  }),
) {}

const userCommand = (method: string) => (method.startsWith("vibest ") ? method : `vibest api ${method}`)

export class Forbidden extends GuidedError<Forbidden>()(
  "Forbidden",
  {
    method: Schema.String,
    message: Schema.String,
  },
  403,
  (e) =>
    e.actionBy === "user"
      ? {
          action: `Ask the user to run \`${userCommand(e.method)}\`. If you are the user, run it as \`env -u VIBEST_SESSION_ID ${userCommand(e.method)}\`, or open a terminal that was not started from an agent.`,
          actionBy: "user",
        }
      : { action: `Change the call as the message says; ${e.method} refuses it as sent and nothing was done.` },
) {}

export class ServerStopping extends GuidedError<ServerStopping>()(
  "ServerStopping",
  { method: Schema.String },
  503,
  (e) => ({
    message: `vibestd is stopping to be replaced; ${e.method} was not run and nothing was recorded`,
    action: "Run it again once vibestd is back (`vibest server status`).",
  }),
) {}

export class ServerBusy extends GuidedError<ServerBusy>()(
  "ServerBusy",
  { blockers: Schema.Array(Blocker) },
  409,
  (e) => ({
    message: ["vibestd was not stopped; still in use by:", ...e.blockers.map((b) => `  ${b.id}: ${b.reason}`)].join(
      "\n",
    ),
    action: "Let the listed work finish or stop it, then stop vibestd again.",
    actionBy: "user",
  }),
) {}

export class WrongInstance extends GuidedError<WrongInstance>()(
  "WrongInstance",
  {
    expected: Schema.String,
    actual: Schema.NullOr(Schema.String),
  },
  409,
  (e) => ({
    message: `vibestd instance ${e.actual ?? "unknown"} answers, not ${e.expected}; nothing was stopped`,
    action: "Run `vibest server status` to see which vibestd answers now, then decide again.",
  }),
) {}

export class HeapSnapshotExists extends GuidedError<HeapSnapshotExists>()(
  "HeapSnapshotExists",
  { path: Schema.String, message: Schema.String },
  409,
  () => ({ action: "Give a path that does not exist yet; the existing file was kept." }),
) {}

export class HeapSnapshotUnwritable extends GuidedError<HeapSnapshotUnwritable>()(
  "HeapSnapshotUnwritable",
  { path: Schema.String, cause: Schema.String, message: Schema.String },
  422,
  () => ({ action: "Give a path in a folder vibestd can write to." }),
) {}

export class EventDeliveryFailed extends GuidedError<EventDeliveryFailed>()(
  "EventDeliveryFailed",
  { reason: Schema.Literals(["lagged", "unreadable"]), message: Schema.String },
  503,
  () => ({
    action:
      "Subscribe again: the first event, server.connected, carries the current state; events after the failure were not sent.",
  }),
) {}

export class EndpointNotFound extends GuidedError<EndpointNotFound>()(
  "EndpointNotFound",
  { method: Schema.String, path: Schema.String },
  404,
  (e) => ({
    message: `no endpoint answers ${e.method} ${e.path}`,
    action: "Check the method and path against /openapi.json; nothing was done.",
  }),
) {}

export class UnsupportedMediaType extends GuidedError<UnsupportedMediaType>()(
  "UnsupportedMediaType",
  { contentType: Schema.String },
  415,
  (e) => ({
    message: `content type ${e.contentType} is not accepted by this endpoint`,
    action: "Send the body with the content type /openapi.json declares for the endpoint; nothing was done.",
  }),
) {}

export class Unknown extends GuidedError<Unknown>()(
  "Unknown",
  {
    message: Schema.String,
    ref: Schema.optional(Schema.String),
  },
  500,
  (e) => ({
    action: `It is unknown whether the call took effect: check its target before retrying a write${e.ref === undefined ? "" : `; the vibestd log has ${e.ref}`}.`,
  }),
) {}
